/**
 * DI21 R3-B2 — dedicated / correction / opening light-interview module.
 *
 * Pure offline functions. Reuses the existing light-interview projection,
 * field validation, and Primary adaptation. Dedicated semantics come from the
 * existing parse / authorize authorities. Does not call models, storage, or
 * production routes. Production barrels must not import this module.
 */

import type { POJUSessionState } from "@/lib/poju/types";
import {
  FACT_STATEMENT_MAX_CHARS,
  correctableFactIds,
  correctablePriorAnswers,
  extractGroundedProposedDecisionTarget,
  locateSourceQuote,
} from "./answer-interpretation";
import {
  buildConflictClarificationContextPayload,
  parseConflictClarificationResolution,
  authorizeConflictClarificationResolution,
  resolveAwaitingConflictClarificationTarget,
  type ConflictClarificationContextPayload,
  type ConflictClarificationResolution,
} from "./conflict-clarification-primary";
import {
  conflictClarificationIdempotencyKey,
  findClarifiedConflictForTurn,
} from "./conflict-clarification-turn";
import {
  applyIntakeProtection,
  inspectIntakeProtectionGate,
  readIntakeProtection,
  withIntakeProtection,
  type IntakeInputKind,
} from "./intake-protection";
import {
  isLightInterviewPlainObject,
  lightInterviewFail,
  lightInterviewFactHasBeenCorrected,
  buildLightInterviewBaseRequest,
  parseLightInterviewOutput,
  adaptLightInterviewOutput,
  restoreLightInterviewText,
  type LightInterviewBuildResult,
  type LightInterviewFailure,
  type LightInterviewOutput,
  type LightInterviewRequest,
  type LightTextRef,
} from "./light-interview";
import {
  authorizePendingAnswerResolution,
  buildPendingAnswerContextPayload,
  parsePendingAnswerResolution,
  resolveAwaitingPendingAnswerItem,
  type PendingAnswerContextPayload,
  type PendingAnswerResolutionJudgment,
} from "./pending-answer-resolution-primary";
import {
  isActivePendingAnswerResolution,
} from "./pending-answer-resolution";
import {
  authorizePendingControlResolution,
  buildPendingControlContextPayload,
  parsePendingControlResolution,
  resolveAwaitingConfirmationControl,
  type PendingControlContextPayload,
  type PendingControlResolution,
} from "./pending-control-resolution";
import { isActivePendingIntakeControl } from "./pending-intake-control";
import { createInitialAgentState } from "@/lib/poju/agent-state";
import type { UnderstandingState } from "./types";

export const LIGHT_INTERVIEW_SPECIAL_VERSION =
  "di21_r3b2_light_interview_special_v1" as const;

export type LightSpecialFlowMode =
  | "opening"
  | "ordinary"
  | "pending_answer"
  | "pending_control"
  | "conflict_clarification";

export type LightSpecialDedicatedMode =
  | "pending_answer"
  | "pending_control"
  | "conflict_clarification";

export type LightSpecialContextPayload =
  | PendingAnswerContextPayload
  | PendingControlContextPayload
  | ConflictClarificationContextPayload;

export type LightSpecialCorrectablePrior = {
  role_code: string;
  fact_ids: string[];
  text_or_ref: LightTextRef | null;
};

export type LightSpecialInterviewRequest = LightInterviewRequest & {
  special?: {
    mode: LightSpecialDedicatedMode;
    context: LightSpecialContextPayload;
  };
  correctable_prior_answers?: LightSpecialCorrectablePrior[];
};

export type LightSpecialBindingSnapshot = {
  session_id: string;
  source_turn_id: string | null;
  sent_plan_id: string | null;
  context_id: string | null;
  context_version: number | null;
  blueprint_version: number | null;
  flow_mode: LightSpecialFlowMode;
  special_target: string | null;
  proposal_revision: number | null;
};

export type LightSpecialOpeningDisposition = "usable" | "off_topic" | "unusable";

export type LightSpecialOpeningJudgment = {
  disposition: LightSpecialOpeningDisposition;
  evidence_summary: string;
};

export type LightSpecialCorrectionBinding = {
  target_fact_id: string;
  role_code: string;
};

export type LightSpecialInterviewOutput = LightInterviewOutput & {
  pending_answer_resolution: PendingAnswerResolutionJudgment | null;
  pending_control_resolution: PendingControlResolution | null;
  conflict_clarification_resolution: ConflictClarificationResolution | null;
  goal_change_target_quote: string | null;
  correction: LightSpecialCorrectionBinding | null;
  opening: LightSpecialOpeningJudgment | null;
};

export type LightSpecialBuildResult =
  | {
      ok: true;
      request: LightSpecialInterviewRequest;
      instructions: string;
      binding: LightSpecialBindingSnapshot;
      flow: LightSpecialFlowMode;
    }
  | LightInterviewFailure;

export type LightSpecialParseResult =
  | { ok: true; output: LightSpecialInterviewOutput }
  | LightInterviewFailure;

export type LightSpecialAdaptResult =
  | { ok: true; primary: Record<string, unknown> }
  | LightInterviewFailure;

export type LightSpecialOpeningCommitDecision =
  | {
      action: "accept";
      reason: "usable";
    }
  | {
      action: "discard";
      reason: "off_topic" | "unusable";
      protection_kind: Extract<IntakeInputKind, "invalid_off_topic" | "invalid_unusable">;
    }
  | {
      action: "reject";
      reason: string;
      punish: false;
    }
  | {
      action: "preblock";
      reason: "locked" | "expired" | "terminated" | "already_processed";
    };

const ROLE_CODE_RE = /^v1\/dir\/([^/]+)\/role\/([^/]+)$/;
const DEDICATED_FORBIDDEN_KEYS = [
  "pending_answer_resolution",
  "pending_control_resolution",
  "conflict_clarification_resolution",
  "goal_change_target_quote",
  "correction",
  "opening",
] as const;

function fail(
  status: LightInterviewFailure["status"],
  reason: string,
): LightInterviewFailure {
  return lightInterviewFail(status, reason);
}

export function isPendingControlContext(
  context: LightSpecialContextPayload,
): context is PendingControlContextPayload {
  return (
    "phase" in context &&
    "control_kind" in context &&
    "requires_pending_control_resolution" in context
  );
}

function dedicatedModeOf(flow: LightSpecialFlowMode): LightSpecialDedicatedMode | null {
  if (
    flow === "pending_answer" ||
    flow === "pending_control" ||
    flow === "conflict_clarification"
  ) {
    return flow;
  }
  return null;
}

function conflictTurnClaimed(
  session: POJUSessionState,
  sourceTurnId: string | null,
): boolean {
  if (resolveAwaitingConflictClarificationTarget(session)) return true;
  const turnId = sourceTurnId?.trim() ?? "";
  if (!turnId) return false;
  if (findClarifiedConflictForTurn(session, turnId)) return true;
  const key = conflictClarificationIdempotencyKey(session.session_id, turnId);
  return (session.decision_context_idempotency_keys ?? []).includes(key);
}

export function selectLightSpecialFlow(input: {
  session: POJUSessionState;
  init_only: boolean;
  source_turn_id: string | null;
}): LightSpecialFlowMode {
  if (input.init_only) return "opening";
  if (conflictTurnClaimed(input.session, input.source_turn_id)) {
    return "conflict_clarification";
  }
  if (isActivePendingAnswerResolution(input.session.pending_answer_resolution)) {
    return "pending_answer";
  }
  if (isActivePendingIntakeControl(input.session.pending_intake_control)) {
    return "pending_control";
  }
  return "ordinary";
}

function specialTargetOf(
  session: POJUSessionState,
  flow: LightSpecialFlowMode,
): { target: string | null; revision: number | null } {
  if (flow === "conflict_clarification") {
    return {
      target: resolveAwaitingConflictClarificationTarget(session)?.conflict_id ?? null,
      revision: null,
    };
  }
  if (flow === "pending_answer") {
    return {
      target: resolveAwaitingPendingAnswerItem(session)?.item_id ?? null,
      revision: null,
    };
  }
  if (flow === "pending_control") {
    const context = buildPendingControlContextPayload(session);
    return {
      target: context?.item_id ?? null,
      revision: context?.proposal_revision ?? null,
    };
  }
  return { target: null, revision: null };
}

export function captureLightSpecialBinding(input: {
  session: POJUSessionState;
  understanding: UnderstandingState;
  source_turn_id: string | null;
  flow: LightSpecialFlowMode;
}): LightSpecialBindingSnapshot {
  void input.understanding;
  const special = specialTargetOf(input.session, input.flow);
  return {
    session_id: input.session.session_id,
    source_turn_id: input.source_turn_id,
    sent_plan_id:
      input.session.decision_understanding?.last_sent_question?.plan_id ?? null,
    context_id: input.session.decision_context?.context_id ?? null,
    context_version: input.session.decision_context?.version ?? null,
    blueprint_version: input.session.decision_blueprint?.blueprint_version ?? null,
    flow_mode: input.flow,
    special_target: special.target,
    proposal_revision: special.revision,
  };
}

export function verifyLightSpecialBinding(input: {
  binding: LightSpecialBindingSnapshot;
  session: POJUSessionState;
  understanding: UnderstandingState;
  source_turn_id: string | null;
  init_only: boolean;
}): LightInterviewFailure | null {
  void input.understanding;
  const flow = selectLightSpecialFlow({
    session: input.session,
    init_only: input.init_only,
    source_turn_id: input.source_turn_id,
  });
  const current = captureLightSpecialBinding({
    session: input.session,
    understanding: input.understanding,
    source_turn_id: input.source_turn_id,
    flow,
  });
  if (current.session_id !== input.binding.session_id) {
    return fail("rejected", "stale_session");
  }
  if (current.source_turn_id !== input.binding.source_turn_id) {
    return fail("rejected", "stale_turn");
  }
  if (current.sent_plan_id !== input.binding.sent_plan_id) {
    return fail("rejected", "stale_plan");
  }
  if (
    current.context_id !== input.binding.context_id ||
    current.context_version !== input.binding.context_version
  ) {
    return fail("rejected", "stale_dc");
  }
  if (current.blueprint_version !== input.binding.blueprint_version) {
    return fail("rejected", "stale_blueprint");
  }
  if (current.flow_mode !== input.binding.flow_mode) {
    return fail("rejected", "stale_flow");
  }
  if (current.special_target !== input.binding.special_target) {
    return fail("rejected", "stale_special_target");
  }
  if (current.proposal_revision !== input.binding.proposal_revision) {
    return fail("rejected", "stale_proposal_revision");
  }
  return null;
}

function historyRefForFact(
  request: LightInterviewRequest,
  factId: string,
): LightTextRef | null {
  const evidence = request.evidence.find((row) => row.id === factId);
  if (!evidence) return null;
  if (typeof evidence.text_or_ref !== "string") return evidence.text_or_ref;
  const statement = evidence.text_or_ref;
  for (let i = 0; i < request.history.length; i += 1) {
    if (request.history[i]?.text === statement) {
      return { ref: `history.${i}.text` };
    }
  }
  if (request.current_message.text === statement) {
    return { ref: "current_message.text" };
  }
  return statement;
}

function projectCorrectablePriors(input: {
  session: POJUSessionState;
  sourceTurnId: string | null;
  request: LightInterviewRequest;
}): LightSpecialCorrectablePrior[] {
  const turnId = input.sourceTurnId ?? "";
  return correctablePriorAnswers(input.session, turnId).map((row) => ({
    role_code: row.role_code,
    fact_ids: [...row.fact_ids],
    text_or_ref:
      row.fact_ids.length === 1
        ? historyRefForFact(input.request, row.fact_ids[0]!)
        : null,
  }));
}

function stripDedicatedInquiry(
  request: LightInterviewRequest,
): LightInterviewRequest {
  return {
    ...request,
    inquiry: {
      can_ask: false,
      must_ask: false,
      active_directions: [],
      material_gaps: [],
      catalog: [],
    },
  };
}

function buildDedicatedContext(
  session: POJUSessionState,
  flow: LightSpecialDedicatedMode,
): LightSpecialContextPayload | null {
  if (flow === "pending_answer") {
    return buildPendingAnswerContextPayload(session);
  }
  if (flow === "pending_control") {
    return buildPendingControlContextPayload(session);
  }
  return buildConflictClarificationContextPayload(session);
}

export function buildLightSpecialInterviewInstructions(
  language: string,
  flow: LightSpecialFlowMode,
): string {
  const base = [
    "You help the user clarify the decision they face, the result they want, and the information still needed for a reliable judgment.",
    "Read the complete effective conversation and understand what is new this turn. Do not repeat questions about information that is already clear. Distinguish user statements, estimates, unconfirmed items, and unknowns.",
    "Independently decide the next most useful thing to learn only on an ordinary interview turn. Investigate only when it may affect the decision judgment, practical feasibility, or an important report conclusion.",
    "Do not make the user's final decision. Do not generate a report. Do not analyze a birth chart. Do not treat prior assistant guesses as user facts. Do not display internal rules, fields, or investigation workflow.",
    "Quotes used as evidence must be copied from the current user message. Keep facts and constraints as separate identities. Do not invent goals, options, or facts from keyword lists.",
    "Read the whole conversation and judge this turn by meaning. Short wording, spelling mistakes, hesitation, or mixed languages are not invalid by themselves. If the user still gives substantial decision information, understand the valid content first.",
    "Do not decide semantic class from keyword lists, character frequency, or language-specific patterns.",
    "Return only one JSON object. Include the ordinary interview keys: answer, understanding, next, reply, suggestions, intake_protection, need_opinions.",
    "understanding must be a real summary of the current conversation, not a fixed placeholder. suggestions must be exactly three { label, value } items consistent with the current question.",
    `Reply language follows the user. Session language hint: ${language}.`,
  ];
  if (flow === "opening") {
    base.push(
      "This is the opening turn. answer and intake_protection stay null. next may select one eligible need when a formal question is required.",
      'Also return opening: {disposition, evidence_summary}. disposition is usable, off_topic, or unusable. usable means the opening is a real decision question or usable decision context. off_topic means the message is unrelated to any decision. unusable means noise that cannot form an opening. Do not invent a second model pass.',
    );
    return base.join("\n");
  }
  if (flow === "ordinary") {
    base.push(
      "This is an ordinary answer turn. Classify the current message. You may identify a uniquely bindable correction, a contradiction, or a goal change.",
      "A correction returns classification correction, intake_protection valid_correction, exactly one current-message replacement fact, and correction: {target_fact_id, role_code} taken from correctable_prior_answers. Do not batch-correct by role. Do not withdraw without a replacement fact. Do not overwrite a constraint directly.",
      "A contradiction keeps both statements. Do not choose which fact is true. Do not resolve a conflict on this turn.",
      "A goal change returns classification goal_change. Put the exact current-message span of the proposed new decision target in goal_change_target_quote, or null when no reliable target can be isolated. A proposal does not change the formal goal.",
      "When a formal question is needed, choose one real need_id from inquiry.catalog where formal_selection_eligible is true. Do not ask when inquiry.can_ask is false. When inquiry.must_ask is true, a formal question is required unless protection makes the reply invalid.",
    );
    return base.join("\n");
  }
  base.push(
    "A dedicated clarification flow is active. Solve only the current special context. Do not reopen a full need audit. Do not emit ordinary fact writes, invented need judgments, or an extra formal question.",
    "While the dedicated plan is still active, next must be null and need_opinions must be []. Do not hide a second formal question in the reply text.",
    "Invalid replies must not resolve the pending item, write facts, or advance the target.",
  );
  if (flow === "pending_answer") {
    base.push(
      "Return pending_answer_resolution bound to special.context.item_id and special.context.source_turn_id. Do not return pending_control_resolution, conflict_clarification_resolution, correction, goal_change_target_quote, or opening.",
    );
  } else if (flow === "pending_control") {
    base.push(
      "If special.context.phase is awaiting_confirmation, return pending_control_resolution bound to special.context.item_id. accept is valid only with intent_certainty explicit. For goal_change revise, also isolate goal_change_target_quote from the current message; leave it null when no reliable new target can be copied. If special.context.phase is awaiting_target, isolate goal_change_target_quote from the current message or leave it null. If special.context.phase is clarification, use ordinary answer interpretation against the sent clarification and do not invent facts that cannot be quoted.",
      "Do not return pending_answer_resolution, conflict_clarification_resolution, correction, or opening.",
    );
  } else {
    base.push(
      "Return conflict_clarification_resolution bound to special.context.conflict_id. Only an explicit select_fact of an authorized fact_id may resolve the conflict. uncertain, unrelated, neither_accurate, and ambiguous choices must stay non-resolving. Do not rewrite user confirmation.",
      "Do not return pending_answer_resolution, pending_control_resolution, correction, goal_change_target_quote, or opening.",
    );
  }
  return base.join("\n");
}

export function buildLightSpecialInterviewRequest(input: {
  session: POJUSessionState;
  understanding: UnderstandingState;
  locale: string;
  init_only: boolean;
  current_message: { id: string | null; text: string };
}): LightSpecialBuildResult {
  const flow = selectLightSpecialFlow({
    session: input.session,
    init_only: input.init_only,
    source_turn_id: input.current_message.id,
  });
  const built = buildLightInterviewBaseRequest(input);
  if (!built.ok) return built;

  const language = built.request.language;
  let request: LightSpecialInterviewRequest = { ...built.request };
  const dedicated = dedicatedModeOf(flow);
  if (dedicated) {
    const context = buildDedicatedContext(input.session, dedicated);
    if (!context) {
      return fail("rejected", `${dedicated}_context_unavailable`);
    }
    request = {
      ...stripDedicatedInquiry(built.request),
      special: { mode: dedicated, context },
    };
  } else if (flow === "ordinary") {
    const priors = projectCorrectablePriors({
      session: input.session,
      sourceTurnId: input.current_message.id,
      request: built.request,
    });
    if (priors.length > 0) {
      request = { ...built.request, correctable_prior_answers: priors };
    }
  }

  return {
    ok: true,
    request,
    instructions: buildLightSpecialInterviewInstructions(language, flow),
    binding: captureLightSpecialBinding({
      session: input.session,
      understanding: input.understanding,
      source_turn_id: input.current_message.id,
      flow,
    }),
    flow,
  };
}

function extraKeysPresent(
  value: Record<string, unknown>,
  allowed: readonly string[],
): string | null {
  const allowedSet = new Set(allowed);
  for (const key of DEDICATED_FORBIDDEN_KEYS) {
    if (key in value && value[key] != null && !allowedSet.has(key)) {
      return key;
    }
  }
  return null;
}

function stripSpecialKeys(
  value: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...value };
  for (const key of DEDICATED_FORBIDDEN_KEYS) delete next[key];
  if (isLightInterviewPlainObject(next.answer)) {
    const answer = { ...next.answer };
    delete answer.goal_change_target_quote;
    next.answer = answer;
  }
  return next;
}

function readGoalQuote(value: Record<string, unknown>): unknown {
  if ("goal_change_target_quote" in value) return value.goal_change_target_quote;
  if (isLightInterviewPlainObject(value.answer) && "goal_change_target_quote" in value.answer) {
    return value.answer.goal_change_target_quote;
  }
  return null;
}

function parseOpeningJudgment(
  raw: unknown,
): LightSpecialOpeningJudgment | LightInterviewFailure {
  if (!isLightInterviewPlainObject(raw)) {
    return fail("invalid", "opening_missing");
  }
  const disposition = typeof raw.disposition === "string" ? raw.disposition.trim() : "";
  if (
    disposition !== "usable" &&
    disposition !== "off_topic" &&
    disposition !== "unusable"
  ) {
    return fail("invalid", "opening_disposition_invalid");
  }
  const evidence_summary =
    typeof raw.evidence_summary === "string" ? raw.evidence_summary.trim() : "";
  if (evidence_summary.length < 2) {
    return fail("invalid", "opening_evidence_empty");
  }
  return { disposition, evidence_summary };
}

function parseCorrectionBinding(
  raw: unknown,
): LightSpecialCorrectionBinding | LightInterviewFailure {
  if (!isLightInterviewPlainObject(raw)) {
    return fail("invalid", "correction_missing");
  }
  const target_fact_id =
    typeof raw.target_fact_id === "string" ? raw.target_fact_id.trim() : "";
  const role_code = typeof raw.role_code === "string" ? raw.role_code.trim() : "";
  if (!target_fact_id || !role_code) {
    return fail("invalid", "correction_binding_incomplete");
  }
  return { target_fact_id, role_code };
}

function dedicatedAllowsOrdinaryWrites(
  flow: LightSpecialFlowMode,
  context: LightSpecialContextPayload | undefined,
): boolean {
  if (flow !== "pending_control" || !context || !isPendingControlContext(context)) {
    return false;
  }
  return context.phase === "clarification";
}

function expectedSpecialKeys(
  flow: LightSpecialFlowMode,
  context: LightSpecialContextPayload | undefined,
  classification: string | null,
): string[] {
  if (flow === "opening") return ["opening"];
  if (flow === "pending_answer") return ["pending_answer_resolution"];
  if (flow === "conflict_clarification") return ["conflict_clarification_resolution"];
  if (flow === "pending_control") {
    if (!context || !isPendingControlContext(context)) return [];
    if (context.phase === "awaiting_confirmation") {
      return ["pending_control_resolution", "goal_change_target_quote"];
    }
    if (context.phase === "awaiting_target") return ["goal_change_target_quote"];
    return [];
  }
  const keys: string[] = [];
  if (classification === "correction") keys.push("correction");
  if (classification === "goal_change") keys.push("goal_change_target_quote");
  return keys;
}

export function parseLightSpecialInterviewOutput(
  raw: unknown,
  request: LightSpecialInterviewRequest,
  session: POJUSessionState,
  binding: LightSpecialBindingSnapshot,
  understanding: UnderstandingState,
): LightSpecialParseResult {
  const stale = verifyLightSpecialBinding({
    binding,
    session,
    understanding,
    source_turn_id: request.current_message.id,
    init_only: request.init_only,
  });
  if (stale) return stale;

  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return fail("invalid", "invalid_json");
    }
  }
  if (!isLightInterviewPlainObject(value)) return fail("invalid", "root_not_object");

  const flow = binding.flow_mode;
  const ordinary = parseLightInterviewOutput(
    stripSpecialKeys(value),
    request,
    session,
    {
      dedicated_session: "allow",
      special_classifications: flow === "ordinary" || dedicatedAllowsOrdinaryWrites(flow, request.special?.context)
        ? "allow"
        : "reject",
    },
  );
  if (!ordinary.ok) return ordinary;

  const classification = ordinary.output.answer?.classification ?? null;
  const invalidTurn =
    classification === "off_topic" || classification === "invalid_input";
  const allowed = expectedSpecialKeys(flow, request.special?.context, classification);
  const smuggled = extraKeysPresent(value, allowed);
  if (smuggled && !(invalidTurn && dedicatedModeOf(flow))) {
    return fail("invalid", `inactive_special_field:${smuggled}`);
  }

  let opening: LightSpecialOpeningJudgment | null = null;
  if (flow === "opening") {
    const parsedOpening = parseOpeningJudgment(value.opening);
    if ("ok" in parsedOpening && parsedOpening.ok === false) return parsedOpening;
    opening = parsedOpening as LightSpecialOpeningJudgment;
  }

  let pending_answer_resolution: PendingAnswerResolutionJudgment | null = null;
  let pending_control_resolution: PendingControlResolution | null = null;
  let conflict_clarification_resolution: ConflictClarificationResolution | null = null;
  let goal_change_target_quote: string | null = null;
  let correction: LightSpecialCorrectionBinding | null = null;

  if (flow === "pending_answer") {
    if (!invalidTurn) {
      if (ordinary.output.next != null) {
        return fail("invalid", "dedicated_carries_next");
      }
      if (ordinary.output.need_opinions.length > 0) {
        return fail("invalid", "dedicated_carries_need_opinions");
      }
      if ((ordinary.output.answer?.changes.length ?? 0) > 0) {
        return fail("invalid", "dedicated_carries_ordinary_writes");
      }
      const parsed = parsePendingAnswerResolution(value.pending_answer_resolution);
      if (!parsed.ok) return fail("invalid", parsed.reason);
      if (!parsed.value) return fail("invalid", "pending_answer_resolution_required");
      const expected = resolveAwaitingPendingAnswerItem(session);
      if (!expected) return fail("rejected", "pending_answer_target_missing");
      const auth = authorizePendingAnswerResolution(parsed.value, expected);
      if (
        !auth.ok &&
        auth.reason !== "unclear" &&
        auth.reason !== "refused" &&
        auth.reason !== "unrelated"
      ) {
        return fail("rejected", `pending_answer_${auth.reason}`);
      }
      pending_answer_resolution = parsed.value;
    }
  }

  if (flow === "pending_control") {
    const context = request.special?.context;
    if (!context || !isPendingControlContext(context)) {
      return fail("rejected", "pending_control_context_mismatch");
    }
    const phase = context.phase;
    if (!invalidTurn && phase !== "clarification") {
      if (ordinary.output.next != null) {
        return fail("invalid", "dedicated_carries_next");
      }
      if (ordinary.output.need_opinions.length > 0) {
        return fail("invalid", "dedicated_carries_need_opinions");
      }
      if ((ordinary.output.answer?.changes.length ?? 0) > 0) {
        return fail("invalid", "dedicated_carries_ordinary_writes");
      }
    }
    if (phase === "awaiting_confirmation" && !invalidTurn) {
      const parsed = parsePendingControlResolution(value.pending_control_resolution);
      if (!parsed.ok) return fail("invalid", parsed.reason);
      if (!parsed.value) return fail("invalid", "pending_control_resolution_required");
      const expected = resolveAwaitingConfirmationControl(session);
      if (!expected) return fail("rejected", "pending_control_target_missing");
      if (
        parsed.value.control_id !== expected.item_id ||
        parsed.value.control_kind !== expected.kind
      ) {
        return fail("rejected", "pending_control_binding_mismatch");
      }
      const outcome = authorizePendingControlResolution(parsed.value, expected);
      if (
        parsed.value.resolution === "accept" &&
        outcome !== "confirm"
      ) {
        return fail("rejected", "goal_accept_not_explicit");
      }
      pending_control_resolution = parsed.value;
      const quoteRaw = readGoalQuote(value);
      const reviseQuoteAllowed =
        parsed.value.resolution === "revise" &&
        parsed.value.control_kind === "goal_change";
      if (quoteRaw != null && !reviseQuoteAllowed) {
        return fail("invalid", "inactive_special_field:goal_change_target_quote");
      }
      if (reviseQuoteAllowed) {
        if (quoteRaw != null && typeof quoteRaw !== "string") {
          return fail("invalid", "goal_change_target_quote_invalid");
        }
        goal_change_target_quote = typeof quoteRaw === "string" ? quoteRaw : null;
      }
    }
    if (phase === "awaiting_target" && !invalidTurn) {
      const quoteRaw = readGoalQuote(value);
      if (quoteRaw != null && typeof quoteRaw !== "string") {
        return fail("invalid", "goal_change_target_quote_invalid");
      }
      goal_change_target_quote = typeof quoteRaw === "string" ? quoteRaw : null;
    }
  }

  if (flow === "conflict_clarification" && !invalidTurn) {
    if (ordinary.output.next != null) {
      return fail("invalid", "dedicated_carries_next");
    }
    if (ordinary.output.need_opinions.length > 0) {
      return fail("invalid", "dedicated_carries_need_opinions");
    }
    if ((ordinary.output.answer?.changes.length ?? 0) > 0) {
      return fail("invalid", "dedicated_carries_ordinary_writes");
    }
    const parsed = parseConflictClarificationResolution(
      value.conflict_clarification_resolution,
    );
    if (!parsed.ok) return fail("invalid", parsed.reason);
    if (!parsed.value) {
      return fail("invalid", "conflict_clarification_resolution_required");
    }
    const target = resolveAwaitingConflictClarificationTarget(session);
    if (!target) return fail("rejected", "conflict_target_missing");
    const auth = authorizeConflictClarificationResolution(
      parsed.value,
      session,
      target,
    );
    if (!auth.ok) return fail("rejected", auth.reason);
    conflict_clarification_resolution = parsed.value;
  }

  if (flow === "ordinary" && classification === "correction") {
    const parsedCorrection = parseCorrectionBinding(value.correction);
    if ("ok" in parsedCorrection && parsedCorrection.ok === false) {
      return parsedCorrection;
    }
    correction = parsedCorrection as LightSpecialCorrectionBinding;
    const checked = validateCorrectionBinding({
      session,
      request,
      output: ordinary.output,
      correction,
    });
    if (checked) return checked;
  } else if (flow === "ordinary" && value.correction != null) {
    return fail("invalid", "inactive_special_field:correction");
  }

  if (flow === "ordinary" && classification === "goal_change") {
    if ((ordinary.output.answer?.changes.length ?? 0) > 0) {
      return fail("invalid", "goal_change_carries_ordinary_writes");
    }
    const quoteRaw = readGoalQuote(value);
    if (quoteRaw != null && typeof quoteRaw !== "string") {
      return fail("invalid", "goal_change_target_quote_invalid");
    }
    goal_change_target_quote = typeof quoteRaw === "string" ? quoteRaw : null;
  }

  if (flow === "ordinary" && classification === "contradiction") {
    if (value.conflict_clarification_resolution != null) {
      return fail("invalid", "contradiction_cannot_resolve_conflict");
    }
  }

  return {
    ok: true,
    output: {
      ...ordinary.output,
      pending_answer_resolution,
      pending_control_resolution,
      conflict_clarification_resolution,
      goal_change_target_quote,
      correction,
      opening,
    },
  };
}

function validateCorrectionBinding(input: {
  session: POJUSessionState;
  request: LightSpecialInterviewRequest;
  output: LightInterviewOutput;
  correction: LightSpecialCorrectionBinding;
}): LightInterviewFailure | null {
  const sourceTurnId = input.request.current_message.id ?? "";
  const priors = correctablePriorAnswers(input.session, sourceTurnId);
  const prior = priors.find((row) => row.role_code === input.correction.role_code);
  if (!prior) return fail("rejected", "correction_role_not_historically_authorized");
  const oldFact = (input.session.decision_context?.reality_facts ?? []).find(
    (row) => row.fact_id === input.correction.target_fact_id,
  );
  if (!oldFact) return fail("rejected", "correction_target_missing");
  if (!prior.fact_ids.includes(input.correction.target_fact_id)) {
    return fail("rejected", "correction_target_not_in_session_history");
  }
  const roleMatch = ROLE_CODE_RE.exec(input.correction.role_code);
  if (!roleMatch) return fail("rejected", "correction_role_illegal");
  if (
    !(oldFact.related_dir_ids ?? []).includes(roleMatch[1]!) ||
    !(oldFact.fact_roles ?? []).includes(roleMatch[2]!)
  ) {
    return fail("rejected", "correction_role_mismatch");
  }
  if (oldFact.source_turn_id === sourceTurnId) {
    return fail("rejected", "correction_target_not_independent");
  }
  if (lightInterviewFactHasBeenCorrected(input.session.decision_context, input.correction.target_fact_id)) {
    return fail("rejected", "correction_target_superseded");
  }
  const corrected = correctableFactIds(
    input.session,
    sourceTurnId,
    roleMatch[1]!,
    roleMatch[2]!,
  );
  if (corrected.length > 1) {
    return fail("unsupported", "correction_multiple_targets");
  }
  if (corrected.length !== 1 || corrected[0] !== input.correction.target_fact_id) {
    return fail("rejected", "correction_target_not_in_session_history");
  }
  const changes = input.output.answer?.changes ?? [];
  if (changes.length !== 1) {
    return fail("unsupported", "correction_requires_single_replacement");
  }
  const change = changes[0]!;
  if (change.kind !== "reality_fact") {
    return fail("unsupported", "correction_constraint_overwrite_unsupported");
  }
  if (change.role_code_hint !== input.correction.role_code) {
    return fail("rejected", "correction_role_mismatch");
  }
  const located = locateSourceQuote(
    change.source_quote,
    input.request.current_message.text.trim(),
    change.source_start != null && change.source_end != null
      ? { source_start: change.source_start, source_end: change.source_end }
      : undefined,
  );
  if (!located.ok) return fail("invalid", `correction_source_${located.reason}`);
  if (oldFact.statement === located.text && oldFact.source_turn_id === sourceTurnId) {
    return fail("rejected", "correction_identity_not_independent");
  }
  return null;
}

export function adaptLightSpecialInterviewOutput(input: {
  parsed: LightSpecialInterviewOutput;
  request: LightSpecialInterviewRequest;
  session: POJUSessionState;
  understanding: UnderstandingState;
  binding: LightSpecialBindingSnapshot;
}): LightSpecialAdaptResult {
  const stale = verifyLightSpecialBinding({
    binding: input.binding,
    session: input.session,
    understanding: input.understanding,
    source_turn_id: input.request.current_message.id,
    init_only: input.request.init_only,
  });
  if (stale) return stale;

  if (input.parsed.correction) {
    const checked = validateCorrectionBinding({
      session: input.session,
      request: input.request,
      output: input.parsed,
      correction: input.parsed.correction,
    });
    if (checked) return checked;
  }

  if (input.parsed.goal_change_target_quote) {
    const grounded = extractGroundedProposedDecisionTarget(
      {
        classification: input.parsed.answer?.classification ?? "clear_answer",
        extracted_items: [],
        unresolved_aspects: [],
        explanation: input.parsed.understanding,
        goal_change_target_quote: input.parsed.goal_change_target_quote,
      },
      input.request.current_message.text.trim(),
    );
    if (!grounded.proposed_decision_target) {
      return fail("rejected", "goal_change_target_ungrounded");
    }
  }

  const adapted = adaptLightInterviewOutput({
    parsed: input.parsed,
    request: input.request,
    session: input.session,
    understanding: input.understanding,
    allow_dedicated_session: true,
  });
  if (!adapted.ok) return adapted;

  const primary = { ...adapted.primary };
  const interpretation = isLightInterviewPlainObject(primary.answer_interpretation)
    ? { ...primary.answer_interpretation }
    : primary.answer_interpretation;
  if (isLightInterviewPlainObject(interpretation)) {
    interpretation.goal_change_target_quote = input.parsed.goal_change_target_quote;
    primary.answer_interpretation = interpretation;
  }
  primary.pending_answer_resolution = input.parsed.pending_answer_resolution;
  primary.pending_control_resolution = input.parsed.pending_control_resolution;
  primary.conflict_clarification_resolution =
    input.parsed.conflict_clarification_resolution;

  if (input.parsed.correction) {
    const corrected = correctableFactIds(
      input.session,
      input.request.current_message.id ?? "",
      ROLE_CODE_RE.exec(input.parsed.correction.role_code)?.[1] ?? "",
      ROLE_CODE_RE.exec(input.parsed.correction.role_code)?.[2] ?? "",
    );
    if (corrected.length > 1) {
      return fail("unsupported", "correction_multiple_targets");
    }
    if (
      corrected.length !== 1 ||
      corrected[0] !== input.parsed.correction.target_fact_id
    ) {
      return fail("rejected", "correction_target_not_in_session_history");
    }
  }

  return { ok: true, primary };
}

export function parseLightSpecialOpeningJudgment(
  raw: unknown,
):
  | { ok: true; opening: LightSpecialOpeningJudgment }
  | LightInterviewFailure {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return fail("invalid", "invalid_json");
    }
  }
  if (!isLightInterviewPlainObject(value)) return fail("invalid", "root_not_object");
  const opening = parseOpeningJudgment(value.opening);
  if ("ok" in opening && opening.ok === false) return opening;
  return { ok: true, opening: opening as LightSpecialOpeningJudgment };
}

export function inspectLightSpecialOpeningEligibility(input: {
  session: POJUSessionState;
  source_turn_id: string;
  now: string;
}): LightSpecialOpeningCommitDecision | null {
  const state = readIntakeProtection(input.session);
  const nowMs = Number.isFinite(Date.parse(input.now))
    ? Date.parse(input.now)
    : Date.now();
  const gate = inspectIntakeProtectionGate(state, nowMs);
  if (gate.action === "reject_terminated") {
    return { action: "preblock", reason: "terminated" };
  }
  if (gate.action === "expire" || gate.expired) {
    return { action: "preblock", reason: "expired" };
  }
  if (gate.action === "reject_locked") {
    return { action: "preblock", reason: "locked" };
  }
  if (state.last_processed_turn_id && state.last_processed_turn_id === input.source_turn_id) {
    return { action: "preblock", reason: "already_processed" };
  }
  return null;
}

export function decideLightSpecialOpeningCommit(input: {
  session: POJUSessionState;
  source_turn_id: string;
  now: string;
  model_output: unknown;
  bootstrap_ok: boolean;
}): LightSpecialOpeningCommitDecision {
  const pre = inspectLightSpecialOpeningEligibility(input);
  if (pre) return pre;
  if (!input.bootstrap_ok) {
    return { action: "reject", reason: "bootstrap_or_parse_failed", punish: false };
  }
  const parsed = parseLightSpecialOpeningJudgment(input.model_output);
  if (!parsed.ok) {
    return { action: "reject", reason: parsed.reason, punish: false };
  }
  if (parsed.opening.disposition === "usable") {
    return { action: "accept", reason: "usable" };
  }
  return {
    action: "discard",
    reason: parsed.opening.disposition,
    protection_kind:
      parsed.opening.disposition === "off_topic"
        ? "invalid_off_topic"
        : "invalid_unusable",
  };
}

export function collectRejectedOpeningTurnIds(
  session: POJUSessionState,
  extra: readonly string[] = [],
): string[] {
  const ids = new Set<string>();
  for (const id of extra) {
    const trimmed = id.trim();
    if (trimmed) ids.add(trimmed);
  }
  for (const message of session.messages ?? []) {
    if (message.role === "user" && message.is_rejected) {
      const turnId = message.client_id?.trim();
      if (turnId) ids.add(turnId);
    }
  }
  return [...ids];
}

export function buildLightSpecialOpeningSeedCopy(input: {
  inbound: POJUSessionState;
  statement: string;
  source_turn_id: string;
  rejected_turn_ids: readonly string[];
}): POJUSessionState {
  const statement = input.statement.trim();
  const rejected = new Set(
    input.rejected_turn_ids.map((id) => id.trim()).filter(Boolean),
  );
  rejected.delete(input.source_turn_id.trim());
  const messages = (input.inbound.messages ?? []).map((message) => {
    const turnId = message.client_id?.trim() ?? "";
    if (message.role === "user" && turnId && rejected.has(turnId)) {
      return { ...message, is_rejected: true };
    }
    return { ...message };
  });
  const agentBase =
    input.inbound.agent_v2 ??
    createInitialAgentState({
      original_question: statement || "decision",
    });
  return {
    ...input.inbound,
    original_question: statement,
    messages,
    agent_v2: {
      ...agentBase,
      original_question: statement,
      core_dilemma: {
        concrete_event: statement.slice(0, 200) || null,
        stakes: null,
        sticking_point: null,
      },
      desired_direction: {
        wants: null,
        priority: null,
      },
    },
    decision_context: null,
    decision_context_versions: [],
    decision_context_idempotency_keys: [],
    decision_blueprint: null,
    decision_understanding: null,
    pending_answer_resolution: null,
    pending_intake_control: null,
    adaptive_ask_plan: null,
  };
}

export function restoreLightSpecialOpeningAuthoritativeMessages(input: {
  candidate: POJUSessionState;
  inbound: POJUSessionState;
}): POJUSessionState {
  const inboundMessages = [...(input.inbound.messages ?? [])];
  const inboundKeys = new Set(
    inboundMessages.map(
      (row) =>
        `${row.role}\0${row.client_id ?? ""}\0${row.timestamp}\0${row.content}`,
    ),
  );
  const extras = (input.candidate.messages ?? []).filter((row) => {
    const key = `${row.role}\0${row.client_id ?? ""}\0${row.timestamp}\0${row.content}`;
    return !inboundKeys.has(key);
  });
  return {
    ...input.candidate,
    messages: [...inboundMessages, ...extras],
  };
}

export function applyLightSpecialOpeningDiscard(input: {
  inbound: POJUSessionState;
  source_turn_id: string;
  now: string;
  protection_kind: Extract<IntakeInputKind, "invalid_off_topic" | "invalid_unusable">;
  discarded_statement?: string;
}): POJUSessionState {
  const applied = applyIntakeProtection({
    state: readIntakeProtection(input.inbound),
    kind: input.protection_kind,
    nowIso: input.now,
    turnId: input.source_turn_id,
  });
  const discarded = input.discarded_statement?.trim() ?? "";
  const original =
    discarded && input.inbound.original_question?.trim() === discarded
      ? ""
      : input.inbound.original_question;
  return withIntakeProtection(
    {
      ...input.inbound,
      original_question: original,
      decision_context: null,
      decision_context_versions: [],
      decision_context_idempotency_keys: [],
      decision_blueprint: null,
      decision_understanding: null,
      pending_answer_resolution: null,
      pending_intake_control: null,
      adaptive_ask_plan: null,
    },
    applied.state,
  );
}

export function lightSpecialRequestJson(
  request: LightSpecialInterviewRequest,
): string {
  return JSON.stringify(request);
}

export function lightSpecialRequestContainsHeavyMirror(
  request: LightSpecialInterviewRequest,
): boolean {
  const json = JSON.stringify(request);
  return (
    json.includes("\"report_information_needs\"") ||
    json.includes("\"understanding_state\"") ||
    json.includes("\"decision_blueprint\"") ||
    json.includes("\"decision_context\"") ||
    json.includes("\"needs\":[{") ||
    (request.special != null && request.inquiry.catalog.length >= 51)
  );
}

export function restoreLightSpecialText(
  request: LightSpecialInterviewRequest,
  value: LightTextRef,
): string | null {
  return restoreLightInterviewText(request, value);
}

export { FACT_STATEMENT_MAX_CHARS };
export type { LightInterviewBuildResult };
