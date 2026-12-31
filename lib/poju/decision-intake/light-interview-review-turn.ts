/**
 * DI21 E3-B1 — request-scoped final-review edit adapter.
 *
 * Holds one real D2 freeze-handoff instance for a session. Stages writer
 * output in request memory, publishes only after the outer chat CAS, and
 * never confirms from free text. Does not create a second fact ledger,
 * corrector, or semantic call.
 */

import type { POJUMessage, POJUSessionState } from "@/lib/poju/types";
import {
  mapQaMaxOutputTokens,
  QA_LUNA_MAX_OUTPUT_TOKENS,
} from "@/lib/poju/qa-gpt-luna/call-json";
import {
  createLightInterviewFreezeHandoff,
  d2AuthoritativeEvidenceFingerprint,
  type D2SummaryBuildResult,
  type D2ConfirmClickEvent,
  type D3ReportHandoffResult,
  type LightInterviewFreezeHandoffPersist,
} from "./light-interview-freeze-handoff";
import type {
  FinalReviewInterpret,
  FinalReviewProjection,
} from "./light-interview-final-review";
import {
  buildLightSpecialInterviewInstructions,
  lightSpecialRequestJson,
  type LightSpecialInterviewRequest,
} from "./light-interview-special";
import {
  PRIMARY_QA_CALL_TYPE,
  PRIMARY_QA_TIMEOUT_MS,
  type PrimaryQaLunaCaller,
} from "./primary-qa-model";
import { locateSourceQuote } from "./answer-interpretation";
import {
  isActivePendingAnswerResolution,
  isPendingClarificationPlan,
} from "./pending-answer-resolution";
import type { AdaptiveQuestionPlan } from "./types";

export type LightInterviewReviewAuthority = {
  session_id: string;
  session_generation: number;
  start_revision: number;
  incoming_turn_id: string;
};

export type LightInterviewReviewUpdateStatus =
  | "review_ready"
  | "collecting"
  | "needs_clarification"
  | "special_flow"
  | "fail_closed";

export type LightInterviewReviewUpdateResult = {
  ok: boolean;
  status: LightInterviewReviewUpdateStatus;
  session: POJUSessionState;
  review: FinalReviewProjection | null;
  display: string;
  reason: string | null;
};

export const LIGHT_INTERVIEW_REVIEW_UPDATE_BUSY = "review_update_busy";
export const LIGHT_INTERVIEW_REVIEW_UPDATE_UNTRUSTED =
  "review_update_untrusted_inbound";

export function isLightInterviewReviewUpdateBusyError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "ReviewUpdateBusyError" ||
      err.message === LIGHT_INTERVIEW_REVIEW_UPDATE_BUSY)
  );
}

export function isLightInterviewReviewUpdateUntrustedError(
  err: unknown,
): boolean {
  return (
    err instanceof Error &&
    (err.name === "ReviewUpdateUntrustedError" ||
      err.message === LIGHT_INTERVIEW_REVIEW_UPDATE_UNTRUSTED)
  );
}

function throwReviewUpdateBusy(): never {
  const err = new Error(LIGHT_INTERVIEW_REVIEW_UPDATE_BUSY);
  err.name = "ReviewUpdateBusyError";
  throw err;
}

function throwReviewUpdateUntrusted(): never {
  const err = new Error(LIGHT_INTERVIEW_REVIEW_UPDATE_UNTRUSTED);
  err.name = "ReviewUpdateUntrustedError";
  throw err;
}

export type LightInterviewReviewUpdateHook = {
  holdDisplayedSummary: (
    session: POJUSessionState,
  ) => Promise<D2SummaryBuildResult>;
  hasAcceptedSummary: () => boolean;
  runPostStopUpdate: (input: {
    inbound: POJUSessionState;
    statement: string;
    source_turn_id: string;
    locale: string;
    lunaCaller: PrimaryQaLunaCaller;
    signal?: AbortSignal;
    authority?: LightInterviewReviewAuthority;
  }) => Promise<LightInterviewReviewUpdateResult>;
  acceptCommitted: (input: {
    session: POJUSessionState;
    revision: number;
  }) => Promise<{ ok: true } | { ok: false; reason: string }>;
  discardStaging: () => void;
  nextClickActionId: () => string | null;
  confirmLatestSummary: (args: { event: unknown }) => Promise<unknown>;
  currentReview: () => FinalReviewProjection | null;
  currentCommittedSession: () => POJUSessionState | null;
};

const REVIEW_EDIT_INSTRUCTIONS = [
  "This turn is a summary supplement or correction after the interview stopped.",
  "Classify the current user message by meaning. Do not ask an ordinary investigation question.",
  "Do not generate a report. Do not accept typed confirmation. Any text cannot authorize confirm, freeze, or report start.",
  "Use only the current legal edit references and the current summary context.",
  "A legal supplement uses classification supplement and quotes the current message.",
  "A legal correction uses classification correction, one current-message replacement, and correction.target_fact_id from the authorized prior answers.",
  "Keep next null. Do not invent facts that cannot be quoted from the current message.",
].join("\n");

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function clarificationPlanIdForItem(
  reason: string,
  sourceTurnId: string,
  itemId: string,
): string {
  const prefix =
    reason === "unclear_certainty"
      ? "qp_certainty_clarify"
      : reason === "estimated_constraint_not_persistable"
        ? "qp_constraint_clarify"
        : reason === "definition_patch_not_persistable"
          ? "qp_defpatch_clarify"
          : reason === "unlocated_role_code" ||
              reason === "unauthorized_role_code" ||
              reason === "illegal_role_code"
            ? "qp_role_clarify"
            : "qp_clarify";
  return `${prefix}_${sourceTurnId}_${itemId}`.slice(0, 120);
}

/**
 * Same-D2 clarification send is allowed only when the current pending item,
 * dedicated C bind, locator, and existing plan identity all match.
 */
export function resolveFinalReviewClarificationSendPlan(input: {
  session: POJUSessionState;
  source_turn_id: string;
  statement: string;
  review_id?: string | null;
}): AdaptiveQuestionPlan | null {
  const pending = input.session.pending_answer_resolution;
  if (!isActivePendingAnswerResolution(pending) || !pending) return null;
  const bind = pending.final_review_c_bind;
  if (!bind) return null;
  const statement = input.statement.trim();
  const sourceTurnId = input.source_turn_id.trim();
  if (!statement || !sourceTurnId) return null;
  if (pending.source_turn_id !== sourceTurnId) return null;
  if (bind.source_turn_id !== sourceTurnId) return null;
  if (bind.raw_user_statement.trim() !== statement) return null;
  if (!bind.review_id.trim() || !bind.context_id.trim()) return null;
  if (input.review_id && bind.review_id !== input.review_id) return null;
  const update = bind.final_review_update;
  if (!update || update.review_id !== bind.review_id) return null;
  if (update.context_id !== bind.context_id) return null;
  if (update.context_version !== bind.context_version) return null;
  const dc = input.session.decision_context;
  if (!dc || dc.context_id !== bind.context_id || dc.version !== bind.context_version) {
    return null;
  }
  const asr = (input.session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === sourceTurnId,
  );
  if (!asr || asr.turn_kind !== "final_review_update") return null;
  if (asr.raw_user_statement.trim() !== statement) return null;
  if (!asr.final_review_update) return null;
  if (asr.final_review_update.review_id !== bind.review_id) return null;
  const item =
    pending.unresolved_items.find(
      (row) => row.item_id === pending.resolving_item_id,
    ) ?? null;
  if (!item || item.source_turn_id !== sourceTurnId) return null;
  if (!pending.resolving_item_id || pending.resolving_item_id !== item.item_id) {
    return null;
  }
  const quote = item.source_quote?.trim() ?? "";
  if (!quote) return null;
  if (
    typeof item.located_start !== "number" ||
    typeof item.located_end !== "number"
  ) {
    return null;
  }
  const located = locateSourceQuote(quote, statement, {
    source_start: item.located_start,
    source_end: item.located_end,
  });
  if (!located.ok) return null;
  const plan = pending.clarification_plan;
  if (
    !plan ||
    !isPendingClarificationPlan(plan) ||
    pending.clarification_plan_id !== plan.plan_id ||
    !plan.plan_id.trim() ||
    !plan.question_text.trim()
  ) {
    return null;
  }
  if (plan.collection_mode && plan.collection_mode !== "clarification") {
    return null;
  }
  if (
    plan.plan_id !==
    clarificationPlanIdForItem(item.reason, sourceTurnId, item.item_id)
  ) {
    return null;
  }
  const bindRoles = new Set(
    (bind.role_bindings ?? []).map((row) => row.role_code),
  );
  const bindDirs = new Set((bind.role_bindings ?? []).map((row) => row.dir_id));
  if (bindRoles.size === 0 || bindDirs.size === 0) return null;
  const itemRoles = item.authorized_role_codes ?? [];
  if (
    itemRoles.length === 0 ||
    !itemRoles.every((code) => bindRoles.has(code))
  ) {
    return null;
  }
  if (!(plan.fact_role_codes ?? []).some((code) => bindRoles.has(code))) {
    return null;
  }
  if (!(plan.dir_ids ?? []).some((dirId) => bindDirs.has(dirId))) {
    return null;
  }
  return cloneJson(plan);
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export { renderReview as formatReviewProjection } from "./interview-review-display";
import { renderReview as formatReviewProjection } from "./interview-review-display";
import { inspectLightInterviewDeliveryReadiness, reviewCoverage } from "./light-interview-delivery-readiness";

function compactReferences(
  references: Parameters<FinalReviewInterpret>[0]["references"],
) {
  return references.map((row) => ({
    kind: row.kind,
    role_code: row.role_code,
    dir_id: row.dir_id,
    fact_role: row.fact_role,
    fact_id: row.fact_id ?? null,
    need_id: row.need_id ?? null,
    source_turn_id: row.source_turn_id ?? null,
  }));
}

function asrIdentity(session: POJUSessionState) {
  return (session.intake_answer_sources ?? []).map((row) => ({
    source_turn_id: row.source_turn_id,
    raw_user_statement: row.raw_user_statement,
    turn_kind: row.turn_kind ?? null,
    authorized_role_codes: [...(row.authorized_role_codes ?? [])],
  }));
}

function dcIdentity(session: POJUSessionState) {
  const dc = session.decision_context;
  return {
    context_id: dc?.context_id ?? null,
    version: dc?.version ?? null,
    status: dc?.status ?? null,
    facts: (dc?.reality_facts ?? []).map((row) => ({
      fact_id: row.fact_id,
      statement: row.statement,
      source_turn_id: row.source_turn_id ?? null,
      corrects_fact_ids: [...(row.corrects_fact_ids ?? [])],
    })),
  };
}

type ReviewAcceptKind =
  | "summary"
  | "review_ready"
  | "no_summary"
  | "authority_reject";

function messageIdentity(message: POJUMessage) {
  return {
    role: message.role,
    client_id: typeof message.client_id === "string" ? message.client_id : null,
    content: String(message.content ?? ""),
    is_rejected: message.is_rejected === true,
  };
}

function sameMessageHistory(
  left: POJUMessage[] | undefined,
  right: POJUMessage[] | undefined,
): boolean {
  return sameJson(
    (left ?? []).map(messageIdentity),
    (right ?? []).map(messageIdentity),
  );
}

function findCurrentUserTurn(
  session: POJUSessionState,
  sourceTurnId: string,
): POJUMessage | null {
  const messages = session.messages ?? [];
  const matches = messages.filter(
    (message) =>
      message.role === "user" &&
      !message.is_rejected &&
      message.client_id === sourceTurnId,
  );
  if (matches.length !== 1) return null;
  return matches[0] ?? null;
}

type DisplayBind = {
  session_id: string;
  user_turn_id: string;
  assistant_client_id: string;
  assistant_content: string;
  expected_revision: number | null;
  evidence_fingerprint: string;
};

function latestNonRejected(
  session: POJUSessionState,
  role: "assistant" | "user",
): POJUMessage | null {
  const messages = session.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message || message.role !== role || message.is_rejected) {
      continue;
    }
    return message;
  }
  return null;
}

function lastNonRejectedRole(
  session: POJUSessionState,
): "assistant" | "user" | null {
  const messages = session.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message || message.is_rejected) continue;
    if (message.role === "assistant" || message.role === "user") {
      return message.role;
    }
  }
  return null;
}

function reviewMatchesCommittedSession(
  session: POJUSessionState,
  review: FinalReviewProjection,
): boolean {
  if (!review.review_id || review.session_id !== session.session_id) {
    return false;
  }
  const dc = session.decision_context;
  if (!dc) return false;
  return (
    review.context_id === dc.context_id &&
    review.context_version === dc.version
  );
}

function sessionRevisionOf(
  session: POJUSessionState,
  fallback: number,
): number {
  return session.session_revision ?? fallback;
}

function captureDisplayBind(session: POJUSessionState): DisplayBind | null {
  if (lastNonRejectedRole(session) !== "assistant") return null;
  const assistant = latestNonRejected(session, "assistant");
  const user = latestNonRejected(session, "user");
  const assistantId =
    typeof assistant?.client_id === "string" ? assistant.client_id.trim() : "";
  const userTurnId =
    typeof user?.client_id === "string" ? user.client_id.trim() : "";
  const content = typeof assistant?.content === "string" ? assistant.content : "";
  if (!assistantId || !userTurnId || !content) return null;
  if (
    typeof session.session_revision !== "number" ||
    !Number.isFinite(session.session_revision)
  ) {
    return null;
  }
  return {
    session_id: session.session_id,
    user_turn_id: userTurnId,
    assistant_client_id: assistantId,
    assistant_content: content,
    expected_revision: session.session_revision,
    evidence_fingerprint: d2AuthoritativeEvidenceFingerprint(session),
  };
}

function receiptMatchesDisplayBind(
  session: POJUSessionState,
  revision: number,
  bind: DisplayBind,
): boolean {
  if (session.session_id !== bind.session_id) return false;
  if (bind.expected_revision == null) return false;
  const receiptRevision = sessionRevisionOf(session, revision);
  if (receiptRevision !== revision) return false;
  if (receiptRevision !== bind.expected_revision) return false;
  if (lastNonRejectedRole(session) !== "assistant") return false;
  const assistant = latestNonRejected(session, "assistant");
  const user = latestNonRejected(session, "user");
  if (
    !assistant ||
    assistant.client_id !== bind.assistant_client_id ||
    String(assistant.content ?? "") !== bind.assistant_content
  ) {
    return false;
  }
  if (!user || user.client_id !== bind.user_turn_id) return false;
  return d2AuthoritativeEvidenceFingerprint(session) === bind.evidence_fingerprint;
}

function receiptsFullyIdentical(
  left: POJUSessionState,
  right: POJUSessionState,
): boolean {
  if (left.session_id !== right.session_id) return false;
  if ((left.session_revision ?? null) !== (right.session_revision ?? null)) {
    return false;
  }
  if (
    d2AuthoritativeEvidenceFingerprint(left) !==
    d2AuthoritativeEvidenceFingerprint(right)
  ) {
    return false;
  }
  const leftAssistant = latestNonRejected(left, "assistant");
  const rightAssistant = latestNonRejected(right, "assistant");
  return (
    (leftAssistant?.client_id ?? null) === (rightAssistant?.client_id ?? null) &&
    String(leftAssistant?.content ?? "") === String(rightAssistant?.content ?? "")
  );
}

type PreviewReviewState = {
  d2: ReturnType<ReturnType<typeof createLightInterviewFreezeHandoff>["exportIdleState"]>;
  acceptedReview: FinalReviewProjection | null;
  displayedProjection: string | null;
  actionsEnabled: boolean;
};

export function createLightInterviewReviewTurn(options?: {
  persistFreeze: LightInterviewFreezeHandoffPersist;
}): LightInterviewReviewUpdateHook & {
  confirmAndPrepare(event: D2ConfirmClickEvent): Promise<D3ReportHandoffResult>;
  exportPreviewState(): PreviewReviewState | null;
  restorePreviewState(session: POJUSessionState, saved: PreviewReviewState): void;
} {
  let handoff: ReturnType<typeof createLightInterviewFreezeHandoff> | null =
    null;
  let sessionId: string | null = null;
  let committed: POJUSessionState | null = null;
  let committedRevision: number | null = null;
  let held: POJUSessionState | null = null;
  let staged: POJUSessionState | null = null;
  let stagedKey: string | null = null;
  let displayedProjection: string | null = null;
  let acceptedReview: FinalReviewProjection | null = null;
  let pendingAccept = false;
  let pendingKind: ReviewAcceptKind | null = null;
  let actionsEnabled = false;
  let displayBind: DisplayBind | null = null;
  let lastBuiltSummary: D2SummaryBuildResult | null = null;
  let acceptGeneration = 0;
  let pendingAuthorityTurn: { turnId: string; statement: string } | null = null;
  let operationActive = false;
  let operationRunning = false;
  let operationTurnId: string | null = null;
  let operationGeneration = 0;
  let provisionalUpdateId: number | null = null;

  const stillOwnsOperation = (turnId: string, generation: number) =>
    operationActive &&
    operationTurnId === turnId &&
    operationGeneration === generation;

  const reserveOperation = (turnId: string) => {
    if (operationActive) {
      throwReviewUpdateBusy();
    }
    operationActive = true;
    operationRunning = true;
    operationTurnId = turnId;
    operationGeneration += 1;
    return operationGeneration;
  };

  const clearOperation = () => {
    operationActive = false;
    operationRunning = false;
    operationTurnId = null;
    provisionalUpdateId = null;
    operationGeneration += 1;
  };

  const nowIso = () => new Date().toISOString();

  const loadWorking = (): POJUSessionState => {
    if (staged) return cloneJson(staged);
    if (committed) return cloneJson(committed);
    if (held) return cloneJson(held);
    throw new Error("review_update_session_unbound");
  };

  const clearStaging = () => {
    staged = null;
    stagedKey = null;
    pendingAccept = false;
    pendingKind = null;
    actionsEnabled = false;
    displayBind = null;
    pendingAuthorityTurn = null;
    acceptGeneration += 1;
    clearOperation();
  };

  const ensureHandoff = (nextSessionId: string) => {
    if (handoff && sessionId === nextSessionId) return handoff;
    if (handoff && sessionId && sessionId !== nextSessionId) {
      throw new Error("review_update_session_mismatch");
    }
    sessionId = nextSessionId;
    handoff = createLightInterviewFreezeHandoff({
      session_id: nextSessionId,
      nowIso,
      loadSession: () => loadWorking(),
      persist: async (previous, next, idempotencyKey, expected) => {
        const baseline = committed;
        if (!baseline) {
          return {
            session: cloneJson(previous),
            committed: false,
            error: "review_update_baseline_missing",
          };
        }
        if (options && expected && next.decision_context?.status === "final" &&
            idempotencyKey.startsWith(`d2_freeze:${baseline.session_id}:`) &&
            actionsEnabled && !operationActive && !pendingAccept && !staged &&
            previous.session_id === baseline.session_id && next.session_id === baseline.session_id &&
            expected.session_revision === committedRevision &&
            expected.context_id === baseline.decision_context?.context_id &&
            expected.context_version === baseline.decision_context?.version &&
            expected.evidence_fingerprint === d2AuthoritativeEvidenceFingerprint(baseline)) {
          const result = await options.persistFreeze(
            cloneJson(previous), cloneJson(next), idempotencyKey, expected,
          );
          if (result.committed) {
            actionsEnabled = false;
            committed = cloneJson(result.session);
            committedRevision = committed.session_revision ?? null;
          }
          return result;
        }
        if (!operationActive) {
          return {
            session: cloneJson(baseline),
            committed: false,
            error: "review_update_stale_operation",
          };
        }
        if (
          previous.session_id !== baseline.session_id ||
          next.session_id !== baseline.session_id
        ) {
          return {
            session: cloneJson(baseline),
            committed: false,
            error: "review_update_session_mismatch",
          };
        }
        if (
          expected?.session_id &&
          expected.session_id !== baseline.session_id
        ) {
          return {
            session: cloneJson(baseline),
            committed: false,
            error: "cas_mismatch",
          };
        }
        if (
          expected?.session_revision != null &&
          (baseline.session_revision ?? null) !== expected.session_revision
        ) {
          return {
            session: cloneJson(baseline),
            committed: false,
            error: "cas_mismatch",
          };
        }
        if (
          expected &&
          (baseline.decision_context?.context_id !== expected.context_id ||
            baseline.decision_context?.version !== expected.context_version)
        ) {
          return {
            session: cloneJson(baseline),
            committed: false,
            error: "cas_mismatch",
          };
        }
        if (
          expected?.evidence_fingerprint &&
          d2AuthoritativeEvidenceFingerprint(baseline) !==
            expected.evidence_fingerprint
        ) {
          return {
            session: cloneJson(baseline),
            committed: false,
            error: "cas_mismatch",
          };
        }
        if (
          previous.decision_context?.context_id !==
            baseline.decision_context?.context_id ||
          previous.decision_context?.version !==
            baseline.decision_context?.version
        ) {
          return {
            session: cloneJson(baseline),
            committed: false,
            error: "stale_persist_version",
          };
        }
        if (
          d2AuthoritativeEvidenceFingerprint({
            ...previous,
            session_revision: baseline.session_revision,
          }) !== d2AuthoritativeEvidenceFingerprint(baseline)
        ) {
          return {
            session: cloneJson(baseline),
            committed: false,
            error: "review_update_baseline_fingerprint_mismatch",
          };
        }
        if (
          typeof idempotencyKey !== "string" ||
          !idempotencyKey.startsWith(`dc_final_review:${baseline.session_id}:`)
        ) {
          return {
            session: cloneJson(baseline),
            committed: false,
            error: "review_update_idempotency_rejected",
          };
        }
        if (staged && stagedKey === idempotencyKey) {
          return {
            session: cloneJson(staged),
            committed: false,
            error: "review_update_replay_rejected",
          };
        }
        if (!next.decision_context || next.decision_context.status !== "draft") {
          return {
            session: cloneJson(baseline),
            committed: false,
            error: "review_update_working_rejected",
          };
        }
        staged = cloneJson(next);
        stagedKey = idempotencyKey;
        pendingAccept = true;
        pendingKind = "no_summary";
        actionsEnabled = false;
        const readback = cloneJson(staged);
        return {
          session: readback,
          committed: true,
        };
      },
    });
    return handoff;
  };

  const failClosed = (
    session: POJUSessionState,
    reason: string,
  ): LightInterviewReviewUpdateResult => {
    staged = null;
    stagedKey = null;
    pendingAccept = true;
    pendingKind = "no_summary";
    pendingAuthorityTurn = null;
    actionsEnabled = false;
    displayBind = null;
    return {
      ok: false,
      status: "fail_closed",
      session: cloneJson(session),
      review: acceptedReview ? cloneJson(acceptedReview) : null,
      display: "",
      reason,
    };
  };

  const sanitizeAuthorityRejectSession = (
    inbound: POJUSessionState,
    sourceTurnId: string,
    statement: string,
  ): POJUSessionState => {
    if (!committed || !acceptedReview) {
      throwReviewUpdateUntrusted();
    }
    const currentUser = findCurrentUserTurn(inbound, sourceTurnId);
    if (
      !currentUser ||
      String(currentUser.content ?? "").trim() !== statement.trim()
    ) {
      throwReviewUpdateUntrusted();
    }
    const prior = cloneJson(committed.messages ?? []);
    const alreadyPresent = prior.some(
      (message) =>
        message.role === "user" &&
        !message.is_rejected &&
        message.client_id === sourceTurnId,
    );
    const sanitized = cloneJson(committed);
    sanitized.messages = alreadyPresent
      ? prior
      : [...prior, cloneJson(currentUser)];
    return sanitized;
  };

  const failClosedAuthority = (
    inbound: POJUSessionState,
    reason: string,
    sourceTurnId: string,
    statement: string,
  ): LightInterviewReviewUpdateResult => {
    const sanitized = sanitizeAuthorityRejectSession(
      inbound,
      sourceTurnId,
      statement,
    );
    staged = null;
    stagedKey = null;
    pendingAccept = true;
    pendingKind = "authority_reject";
    pendingAuthorityTurn = { turnId: sourceTurnId, statement };
    actionsEnabled = false;
    displayBind = null;
    return {
      ok: false,
      status: "fail_closed",
      session: sanitized,
      review: acceptedReview ? cloneJson(acceptedReview) : null,
      display: "",
      reason,
    };
  };

  return {
    exportPreviewState() {
      if (!handoff || !committed) return null;
      if (pendingAccept || operationActive || staged) throw new Error("preview_update_in_flight");
      return cloneJson({ d2: handoff.exportIdleState(), acceptedReview, displayedProjection, actionsEnabled });
    },
    restorePreviewState(session, saved) {
      if (handoff || committed || session.session_revision == null)
        throw new Error("preview_invalid_restore");
      ensureHandoff(session.session_id).restoreIdleState(saved.d2);
      committed = cloneJson(session);
      committedRevision = session.session_revision;
      held = cloneJson(session);
      acceptedReview = cloneJson(saved.acceptedReview);
      displayedProjection = saved.displayedProjection;
      actionsEnabled = saved.actionsEnabled;
    },
    async holdDisplayedSummary(session) {
      const incoming = cloneJson(session);
      if (
        pendingAccept &&
        (pendingKind === "no_summary" || pendingKind === "authority_reject")
      ) {
        if (lastNonRejectedRole(incoming) === "assistant") {
          const bound = captureDisplayBind(incoming);
          if (bound) displayBind = bound;
        }
        if (lastBuiltSummary) return lastBuiltSummary;
        return {
          ok: false,
          reason: "review_update_no_summary",
          session: incoming,
        };
      }
      if (!pendingAccept && committed && acceptedReview) {
        const sameEvidence =
          d2AuthoritativeEvidenceFingerprint(incoming) ===
          d2AuthoritativeEvidenceFingerprint(committed);
        if (sameEvidence) {
          if (lastBuiltSummary) return lastBuiltSummary;
          return {
            ok: false,
            reason: "review_update_accept_without_pending",
            session: incoming,
          };
        }
        if (
          isActivePendingAnswerResolution(incoming.pending_answer_resolution)
        ) {
          return {
            ok: false,
            reason: "pending_answer",
            session: incoming,
          };
        }
        // An arbitrary change to a client snapshot cannot mint a new summary.
        // Only a reply to the adapter's own committed, displayed clarification
        // may re-enter D2 here. D2 also checks the exact held item and result.
        const prior = committed.pending_answer_resolution;
        const sent = committed.decision_understanding?.last_sent_question;
        const user = latestNonRejected(incoming, "user");
        const reply = incoming.intake_answer_sources?.find(row => row.source_turn_id === user?.client_id);
        if (!prior?.final_review_c_bind || !sent?.plan_id || !user?.client_id ||
            prior.clarification_plan_id !== sent.plan_id ||
            reply?.turn_kind !== "pending_clarification" ||
            reply.sent_question_id !== sent.plan_id || reply.sent_question_text !== sent.question_text ||
            reply.raw_user_statement !== user.content.trim() ||
            incoming.session_id !== committed.session_id ||
            !sameMessageHistory(incoming.messages.slice(0, committed.messages.length), committed.messages) ||
            committed.intake_answer_sources?.some(row => row.source_turn_id === reply.source_turn_id)) {
          return { ok: false, reason: "review_update_unbound_resolution", session: incoming };
        }
        const live = ensureHandoff(incoming.session_id);
        held = cloneJson(incoming);
        const built = await live.buildSummary(cloneJson(incoming));
        lastBuiltSummary = built;
        if (built.ok) {
          displayedProjection = formatReviewProjection(built.review, incoming);
          pendingAccept = true;
          pendingKind = "summary";
          actionsEnabled = false;
          displayBind = null;
        }
        return built;
      }
      if (
        pendingAccept &&
        (pendingKind === "summary" || pendingKind === "review_ready") &&
        lastNonRejectedRole(incoming) === "assistant"
      ) {
        const bound = captureDisplayBind(incoming);
        if (bound) displayBind = bound;
        if (lastBuiltSummary) return lastBuiltSummary;
        return {
          ok: false,
          reason: "review_update_display_unbound",
          session: incoming,
        };
      }
      const live = ensureHandoff(incoming.session_id);
      held = cloneJson(incoming);
      const built = await live.buildSummary(cloneJson(incoming));
      lastBuiltSummary = built;
      if (built.ok) {
        displayedProjection = formatReviewProjection(built.review, incoming);
        pendingAccept = true;
        pendingKind = "summary";
        actionsEnabled = false;
        displayBind = null;
      }
      return built;
    },

    hasAcceptedSummary() {
      return Boolean(committed && acceptedReview && !pendingAccept);
    },

    async runPostStopUpdate(input) {
      const inbound = cloneJson(input.inbound);
      const statement = input.statement.trim();
      const turnId = input.source_turn_id;
      if (operationActive) {
        throwReviewUpdateBusy();
      }
      const generation = reserveOperation(turnId);
      const staleResult = (): LightInterviewReviewUpdateResult => ({
        ok: false,
        status: "fail_closed",
        session: cloneJson(inbound),
        review: acceptedReview ? cloneJson(acceptedReview) : null,
        display: "",
        reason: "review_update_stale_operation",
      });
      const ownedFailClosed = (
        session: POJUSessionState,
        reason: string,
      ): LightInterviewReviewUpdateResult => {
        if (!stillOwnsOperation(turnId, generation)) {
          return staleResult();
        }
        return failClosed(session, reason);
      };
      const ownedAuthorityFailClosed = (
        reason: string,
      ): LightInterviewReviewUpdateResult => {
        if (!stillOwnsOperation(turnId, generation)) {
          return staleResult();
        }
        try {
          return failClosedAuthority(inbound, reason, turnId, statement);
        } catch (err) {
          if (isLightInterviewReviewUpdateUntrustedError(err)) {
            clearOperation();
          }
          throw err;
        }
      };
      try {
      if (!committed || !acceptedReview) {
        return ownedAuthorityFailClosed("review_update_unaccepted_summary");
      }
      const authority = input.authority;
      if (!authority) {
        return ownedAuthorityFailClosed("review_update_authority_missing");
      }
      if (
        authority.session_id !== committed.session_id ||
        authority.incoming_turn_id !== input.source_turn_id ||
        authority.start_revision !== (committed.session_revision ?? authority.start_revision)
      ) {
        return ownedAuthorityFailClosed("review_update_authority_mismatch");
      }
      if (
        inbound.session_id !== committed.session_id ||
        (inbound.session_revision ?? null) !== (committed.session_revision ?? null)
      ) {
        return ownedAuthorityFailClosed("review_update_inbound_revision_mismatch");
      }
      if (
        !sameJson(dcIdentity(inbound), dcIdentity(committed)) ||
        !sameJson(asrIdentity(inbound), asrIdentity(committed))
      ) {
        return ownedAuthorityFailClosed("review_update_baseline_identity_mismatch");
      }
      if (
        acceptedReview.review_id &&
        acceptedReview.session_id !== committed.session_id
      ) {
        return ownedAuthorityFailClosed("review_update_summary_identity_mismatch");
      }
      const inboundFingerprint = d2AuthoritativeEvidenceFingerprint({
        ...inbound,
        messages: committed.messages,
        session_revision: committed.session_revision,
      });
      if (inboundFingerprint !== d2AuthoritativeEvidenceFingerprint(committed)) {
        return ownedAuthorityFailClosed("review_update_evidence_mismatch");
      }

      const live = ensureHandoff(committed.session_id);
      actionsEnabled = false;
      let began = await live.beginUpdate(cloneJson(committed));
      if (!stillOwnsOperation(turnId, generation)) {
        return staleResult();
      }
      if (!began.ok) {
        const restorable =
          began.reason === "no_current_review" ||
          began.reason === "review_not_confirmable" ||
          began.reason === "stale_authority_snapshot";
        if (!restorable) {
          return ownedFailClosed(inbound, began.reason);
        }
        const restored = await live.buildSummary(cloneJson(committed));
        if (!stillOwnsOperation(turnId, generation)) {
          return staleResult();
        }
        if (!restored.ok) {
          return ownedFailClosed(inbound, restored.reason);
        }
        began = await live.beginUpdate(cloneJson(committed));
        if (!stillOwnsOperation(turnId, generation)) {
          return staleResult();
        }
        if (!began.ok) {
          return ownedFailClosed(inbound, began.reason);
        }
      }

      // A retry can bind a newly rebuilt internal review. Only the operation's
      // own review may authorize its interpretation and its clarification.
      provisionalUpdateId = began.operation_id;
      const boundReview = began.bound_review;
      const interpret: FinalReviewInterpret = async (args, recordModel) => {
        if (input.signal?.aborted) {
          const err = new Error("aborted");
          err.name = "AbortError";
          throw err;
        }
        const request = {
          ...(args.request as LightSpecialInterviewRequest),
          review_edit: {
            references: compactReferences(args.references),
            summary: {
              review_id: boundReview.review_id ?? null,
              review_revision: boundReview.review_revision ?? null,
              desired_outcome: boundReview.desired_outcome ?? null,
              decision_question: boundReview.decision_question ?? null,
            },
          },
        };
        const instructions = [
          buildLightSpecialInterviewInstructions(args.locale, "ordinary"),
          REVIEW_EDIT_INSTRUCTIONS,
        ].join("\n");
        const luna = await input.lunaCaller({
          messages: [
            { role: "system", content: instructions },
            { role: "user", content: lightSpecialRequestJson(request) },
          ],
          max_output_tokens: mapQaMaxOutputTokens(
            QA_LUNA_MAX_OUTPUT_TOKENS,
            QA_LUNA_MAX_OUTPUT_TOKENS,
          ),
          temperature: 0.2,
          session_id: inbound.session_id,
          preferred_provider: inbound.locked_provider ?? null,
          timeout_ms: PRIMARY_QA_TIMEOUT_MS,
          signal: input.signal,
          call_type: PRIMARY_QA_CALL_TYPE,
          phase_name: "Decision Intake Primary Q&A",
        });
        recordModel?.(luna.provider ?? null, luna.model ?? null);
        return luna.content ?? "";
      };

      let completed: Awaited<ReturnType<typeof live.completeUpdate>>;
      try {
        completed = await live.completeUpdate({
          session: inbound,
          statement,
          source_turn_id: input.source_turn_id,
          locale: input.locale,
          interpret,
          operation_id: began.operation_id,
        });
      } catch (err) {
        if (!stillOwnsOperation(turnId, generation)) {
          return staleResult();
        }
        if (input.signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
          return ownedFailClosed(inbound, "aborted");
        }
        return ownedFailClosed(
          inbound,
          err instanceof Error ? err.message : "review_update_threw",
        );
      }

      if (!stillOwnsOperation(turnId, generation)) {
        return staleResult();
      }
      if (!completed.ok) {
        return ownedFailClosed(inbound, completed.reason);
      }
      if (completed.status === "collecting") {
        pendingAccept = true;
        pendingKind = "no_summary";
        actionsEnabled = false;
        return {
          ok: true,
          status: "collecting",
          session: cloneJson(staged ?? completed.session),
          review: null,
          display: "",
          reason: completed.reason ?? "collecting",
        };
      }
      if (completed.status === "needs_clarification") {
        pendingAccept = true;
        pendingKind = "no_summary";
        actionsEnabled = false;
        const clarificationSession = cloneJson(staged ?? completed.session);
        const sendPlan = resolveFinalReviewClarificationSendPlan({
          session: clarificationSession,
          source_turn_id: input.source_turn_id,
          statement,
          review_id: boundReview.review_id ?? null,
        });
        return {
          ok: true,
          status: "needs_clarification",
          session: clarificationSession,
          review: null,
          display: sendPlan?.question_text ?? "",
          reason: completed.reason ?? "needs_clarification",
        };
      }
      if (completed.status === "special_flow") {
        pendingAccept = true;
        pendingKind = "no_summary";
        actionsEnabled = false;
        return {
          ok: true,
          status: "special_flow",
          session: cloneJson(staged ?? completed.session),
          review: null,
          display: "",
          reason: completed.reason ?? "special_flow",
        };
      }

      const rebuilt = await live.buildSummary(cloneJson(staged ?? completed.session));
      if (!stillOwnsOperation(turnId, generation)) {
        return staleResult();
      }
      if (!rebuilt.ok) {
        return ownedFailClosed(inbound, rebuilt.reason);
      }
      // D2 rebuilds the understanding from the new evidence. Revalidate
      // the conditional scope against that exact snapshot, not the prior UI.
      const proof = committed?.decision_understanding?.review_decision;
      if (proof) {
        const checked = await inspectLightInterviewDeliveryReadiness({
          session:rebuilt.session, now:nowIso(), persist_ok:true,
        });
        if (!stillOwnsOperation(turnId,generation)) return staleResult();
        const refreshed = reviewCoverage(rebuilt.session, proof, checked);
        if (!refreshed || !rebuilt.session.decision_understanding) return ownedFailClosed(inbound,"review_coverage_incomplete");
        Object.assign(rebuilt.session.decision_understanding,refreshed);
      }
      displayedProjection = formatReviewProjection(rebuilt.review, rebuilt.session);
      lastBuiltSummary = rebuilt;
      pendingAccept = true;
      pendingKind = "review_ready";
      actionsEnabled = false;
      displayBind = null;
      return {
        ok: true,
        status: "review_ready",
        session: cloneJson(rebuilt.session),
        review: cloneJson(rebuilt.review),
        display: displayedProjection,
        reason: null,
      };
      } finally {
        operationRunning = false;
      }
    },

    async acceptCommitted(input) {
      const session = cloneJson(input.session);
      if (sessionRevisionOf(session, input.revision) !== input.revision) {
        return { ok: false, reason: "review_update_commit_revision_mismatch" };
      }
      if (!pendingAccept) {
        if (!committed) return { ok: true };
        if (receiptsFullyIdentical(session, committed)) {
          return { ok: true };
        }
        return { ok: false, reason: "review_update_accept_without_pending" };
      }
      const kind = pendingKind;
      const startedGeneration = acceptGeneration;
      if (kind === "authority_reject") {
        if (
          !committed ||
          !pendingAuthorityTurn ||
          !displayBind ||
          !receiptMatchesDisplayBind(session, input.revision, displayBind)
        ) {
          actionsEnabled = false;
          return { ok: false, reason: "review_update_display_mismatch" };
        }
        const prior = committed.messages ?? [];
        const receiptMessages = session.messages ?? [];
        const currentUser = findCurrentUserTurn(session, pendingAuthorityTurn.turnId);
        const assistant = latestNonRejected(session, "assistant");
        if (
          !currentUser ||
          String(currentUser.content ?? "").trim() !==
            pendingAuthorityTurn.statement.trim() ||
          !assistant ||
          receiptMessages.length !== prior.length + 2 ||
          !sameMessageHistory(receiptMessages.slice(0, prior.length), prior) ||
          receiptMessages[prior.length]?.client_id !== pendingAuthorityTurn.turnId ||
          receiptMessages[prior.length]?.role !== "user" ||
          receiptMessages[prior.length + 1]?.role !== "assistant"
        ) {
          actionsEnabled = false;
          return { ok: false, reason: "review_update_display_mismatch" };
        }
        const nextCommitted = cloneJson(committed);
        nextCommitted.messages = cloneJson(receiptMessages);
        nextCommitted.session_revision = input.revision;
        if (typeof session.expires_at === "string") {
          nextCommitted.expires_at = session.expires_at;
        }
        committed = nextCommitted;
        committedRevision = input.revision;
        held = cloneJson(nextCommitted);
        staged = null;
        stagedKey = null;
        pendingAccept = false;
        pendingKind = null;
        pendingAuthorityTurn = null;
        displayBind = null;
        actionsEnabled = false;
        clearOperation();
        return { ok: true };
      }
      if (kind === "no_summary") {
        if (
          !displayBind ||
          !receiptMatchesDisplayBind(session, input.revision, displayBind)
        ) {
          actionsEnabled = false;
          return { ok: false, reason: "review_update_display_mismatch" };
        }
        committed = session;
        committedRevision = input.revision;
        held = cloneJson(session);
        staged = null;
        stagedKey = null;
        pendingAccept = false;
        pendingKind = null;
        pendingAuthorityTurn = null;
        displayBind = null;
        actionsEnabled = false;
        clearOperation();
        return { ok: true };
      }
      if (kind === "review_ready" && !acceptedReview) {
        actionsEnabled = false;
        return { ok: false, reason: "review_update_accept_unbound_summary" };
      }
      if (!displayBind || !receiptMatchesDisplayBind(session, input.revision, displayBind)) {
        actionsEnabled = false;
        return { ok: false, reason: "review_update_display_mismatch" };
      }
      const live = ensureHandoff(session.session_id);
      const previousDisplayed = displayedProjection;
      const built = await live.buildSummary(cloneJson(session));
      if (acceptGeneration !== startedGeneration || !pendingAccept) {
        actionsEnabled = false;
        return { ok: false, reason: "review_update_accept_stale" };
      }
      if (!built.ok) {
        actionsEnabled = false;
        return { ok: false, reason: built.reason };
      }
      const projection = formatReviewProjection(built.review, session);
      if (previousDisplayed && projection !== previousDisplayed) {
        actionsEnabled = false;
        return { ok: false, reason: "review_update_projection_mismatch" };
      }
      if (!reviewMatchesCommittedSession(session, built.review)) {
        actionsEnabled = false;
        return { ok: false, reason: "review_update_display_mismatch" };
      }
      committed = session;
      committedRevision = input.revision;
      held = cloneJson(session);
      staged = null;
      stagedKey = null;
      acceptedReview = cloneJson(built.review);
      displayedProjection = projection;
      lastBuiltSummary = built;
      pendingAccept = false;
      pendingKind = null;
      displayBind = null;
      actionsEnabled = true;
      clearOperation();
      return { ok: true };
    },

    discardStaging() {
      if (operationRunning) return;
      if (handoff && committed && operationTurnId && provisionalUpdateId !== null) {
        handoff.discardUncommittedClarification(
          cloneJson(committed), provisionalUpdateId, operationTurnId,
        );
      }
      clearStaging();
    },

    nextClickActionId() {
      if (!actionsEnabled || !handoff || pendingAccept) return null;
      return handoff.nextClickActionId();
    },

    async confirmAndPrepare(event) {
      if (!options || !actionsEnabled || !handoff || pendingAccept || operationActive) {
        return { ok: false, reason: "review_update_action_unbound" };
      }
      const confirmed = await handoff.confirmLatestSummary({ event });
      if (!confirmed.ok) return { ok: false, reason: confirmed.reason };
      return handoff.prepareReportHandoff();
    },

    async confirmLatestSummary(args) {
      if (!actionsEnabled || !handoff || pendingAccept) {
        return {
          ok: false,
          reason: "review_update_action_unbound",
          session: committed ? cloneJson(committed) : null,
        };
      }
      return handoff.confirmLatestSummary(args);
    },

    currentReview() {
      if (!actionsEnabled || !acceptedReview || pendingAccept) return null;
      return cloneJson(acceptedReview);
    },

    currentCommittedSession() {
      return committed ? cloneJson(committed) : null;
    },
  };
}
