/**
 * DI21 R3-C — final review projection and explicit click authorization.
 *
 * Independent offline module. Builds a traceable summary from committed B2
 * authority, invalidates confirmation on chat input, applies a review-scoped
 * edit through the original AnswerEvent / DC writer path, and grants a
 * single-use handoff only after a structured latest-button event.
 *
 * Does not call models, production routes, confirmUnderstandingAndFreeze,
 * Freeze, report jobs, or billing. Production barrels must not import this.
 */

import { dirDefinitionById } from "@/lib/poju/decision-context/catalog/dir-definition-catalog.v1";
import type {
  DecisionContext,
  RealityFact,
} from "@/lib/poju/decision-context/types";
import type { POJUSessionState } from "@/lib/poju/types";
import {
  FACT_STATEMENT_MAX_CHARS,
  answerEventFromFinalReviewDraft,
  answerEventFromModelDraft,
  correctableFinalReviewFactIds,
  correctableFinalReviewPriorAnswers,
  locateSourceQuote,
  type CFinalReviewD1Capability,
} from "./answer-interpretation";
import { recordAnswerInterpretation } from "./answer-source-record";
import {
  applyAnswerEventToSessionDc,
  type ApplyAnswerResult,
} from "./apply-answer-to-dc";
import { resolveDdrIdsForDir } from "./blueprint";
import {
  bumpCoreAfterMaterialWrite,
  isMaterialDcWrite,
} from "./budget-ledger";
import { sessionReadyForFinalConfirm } from "./confirm-and-freeze";
import { resolveAwaitingConflictClarificationTarget } from "./conflict-clarification-primary";
import {
  evaluateDesiredOutcomeGate,
  evaluateProblemUnderstandingGate,
} from "./intake-layer-gates";
import { inspectLightInterviewDeliveryReadiness } from "./light-interview-delivery-readiness";
import {
  inspectIntakeProtectionGate,
  readIntakeProtection,
} from "./intake-protection";
import { lightInterviewFactHasBeenCorrected } from "./light-interview";
import {
  findValidatedVolunteeredBinding,
  validateLightInterviewD1CorrectionInheritance,
} from "./light-interview-evidence";
import {
  buildLightSpecialInterviewRequest,
  createCFinalReviewD1Capability,
  latestValidLightSpecialUserMessage,
  parseLightSpecialInterviewOutputForFinalReview,
  selectLightSpecialFlow,
  type LightSpecialInterviewOutput,
  type LightSpecialInterviewRequest,
} from "./light-interview-special";
import {
  continuableUnresolvedItems,
  isActivePendingAnswerResolution,
  pendingFromAnswerEvent,
  withPendingAnswerResolution,
} from "./pending-answer-resolution";
import {
  attachIntakeControlFromEvent,
  isActivePendingIntakeControl,
} from "./pending-intake-control";
import {
  REPORT_INFORMATION_NEEDS,
  reportInformationNeedById,
} from "./report-information-needs.v1";
import { evaluatePrimaryNeedStructuralEligibility } from "./report-need-primary-contract";
import type {
  AnswerEvent,
  AnswerSourceRecord,
  FinalReviewRoleBinding,
  FinalReviewUpdateBinding,
  ModelAnswerDraft,
} from "./types";
import { refreshDecisionUnderstanding } from "./understanding-state";

const ROLE_CODE_RE = /^v1\/dir\/([^/]+)\/role\/([^/]+)$/;
let finalReviewControllerSeq = 0;

export const LIGHT_INTERVIEW_FINAL_REVIEW_VERSION =
  "di21_r3c_light_interview_final_review_v1" as const;

export type FinalReviewEvidenceStatus =
  | "user_asserted"
  | "user_confirmed"
  | "independently_verified"
  | "user_estimate"
  | "unknown"
  | "declined"
  | "not_applicable"
  | "unverified";

export type FinalReviewEvidenceRef = {
  kind: "reality_fact" | "constraint";
  id: string;
  source_turn_id: string | null;
  status: string;
  verification_level: string;
  user_confirmed: boolean;
  classification: FinalReviewEvidenceStatus;
  statement: string;
  roles: string[];
  related_dir_ids: string[];
  corrects_ids: string[];
  conflict_ids: string[];
  current: boolean;
};

export type FinalReviewKeyDetail = {
  display_text: string;
  evidence_ids: string[];
  classifications: FinalReviewEvidenceStatus[];
};

export type FinalReviewProjection = {
  session_id: string;
  context_id: string;
  context_version: number;
  blueprint_id: string;
  blueprint_version: number;
  understanding_id: string;
  review_revision: number;
  review_id: string;
  operation_id: number;
  decision_question: string | null;
  desired_outcome: string | null;
  key_details: FinalReviewKeyDetail[];
  information_boundaries: string[];
  evidence_refs: FinalReviewEvidenceRef[];
  confirmable: boolean;
};

export type FinalReviewEditReference = {
  kind: "historical_role" | "open_need" | "correction_target";
  role_code: string;
  dir_id: string;
  fact_role: string;
  fact_id?: string;
  need_id?: string;
  source_turn_id?: string | null;
};

export type FinalReviewConfirmEvent = {
  type: "confirm_and_generate_report";
  session_id: string;
  review_id: string;
  review_revision: number;
};

export type FinalReviewHandoff = {
  outcome: "confirmed_for_handoff";
  session_id: string;
  review_id: string;
  review_revision: number;
  context_id: string;
  context_version: number;
  blueprint_version: number;
  understanding_id: string;
};

export type FinalReviewFailure = {
  ok: false;
  reason: string;
  session: POJUSessionState;
};

export type FinalReviewBuildResult =
  | { ok: true; review: FinalReviewProjection; session: POJUSessionState }
  | FinalReviewFailure;

export type FinalReviewPersistExpected = {
  context_id: string;
  context_version: number;
  session_revision?: number;
  session_id?: string;
  evidence_fingerprint?: string;
};

export type FinalReviewPersist = (
  previous: POJUSessionState,
  next: POJUSessionState,
  idempotency_key: string,
  expected?: FinalReviewPersistExpected,
) => Promise<{ session: POJUSessionState; committed: boolean; error?: string }>;

export type FinalReviewInterpret = (input: {
  request: LightSpecialInterviewRequest;
  session: POJUSessionState;
  statement: string;
  source_turn_id: string;
  locale: string;
  references: FinalReviewEditReference[];
}, recordModel?: (provider: string | null, model: string | null) => void) => unknown | Promise<unknown>;

export type FinalReviewTestOnlyApply = (
  session: POJUSessionState,
  event: AnswerEvent,
  opts?: {
    now?: string;
    allow_incremental_same_turn?: boolean;
  },
) => Promise<ApplyAnswerResult>;

type ClarificationHold =
  | {
      kind: "reexpression";
      source_turn_id: string;
      context_id: string;
      context_version: number;
      snapshot: string;
      review: FinalReviewProjection;
    }
  | {
      kind: "pending_answer";
      source_turn_id: string;
      context_id: string;
      context_version: number;
      pending_item_id: string;
      pending_source_turn_id: string;
      clarification_plan_id: string;
      source_quote: string | null;
      located_start: number | null;
      located_end: number | null;
      authorized_role_codes: string[];
      authorized_dir_ids: string[];
      existing_fact_ids: string[];
      existing_constraint_ids: string[];
    }
  | {
      kind: "pending_control";
      source_turn_id: string;
      context_id: string;
      context_version: number;
      control_item_id: string;
      control_source_turn_id: string;
      clarification_plan_id: string | null;
      existing_fact_ids: string[];
      existing_constraint_ids: string[];
    };

const CONTROL_TERMINAL_STATUSES = new Set([
  "clarified",
  "confirmed",
  "declined",
  "closed_uncertain",
  "closed_budget_exhausted",
  "closed_depth_exhausted",
]);

type ControllerState = {
  session_id: string;
  review: FinalReviewProjection | null;
  snapshot: string | null;
  review_revision: number;
  operation_id: number;
  confirm_consumed: boolean;
  clarification_hold: ClarificationHold | null;
  destroyed: boolean;
  update_open: boolean;
  last_success: boolean;
  persisting: boolean;
  baseline: {
    operation_id: number;
    review_id: string;
    snapshot: string;
    review: FinalReviewProjection;
    session: POJUSessionState;
  } | null;
};

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function persistResultMatchesWorking(input: {
  working: POJUSessionState;
  persisted: POJUSessionState;
  source_turn_id: string;
  expected_context_id: string;
  session_id: string;
}): boolean {
  const { working, persisted, source_turn_id } = input;
  if (persisted.session_id !== input.session_id) return false;
  if (persisted.decision_context?.context_id !== input.expected_context_id) return false;
  if (persisted.decision_context?.version !== working.decision_context?.version) return false;
  const workingFacts = (working.decision_context?.reality_facts ?? []).filter(
    (row) => row.source_turn_id === source_turn_id,
  );
  const persistedFacts = (persisted.decision_context?.reality_facts ?? []).filter(
    (row) => row.source_turn_id === source_turn_id,
  );
  if (workingFacts.length === 0 && (working.decision_context?.constraints ?? []).every((row) => row.source_turn_id !== source_turn_id)) {
    return false;
  }
  if (workingFacts.length !== persistedFacts.length) return false;
  for (const fact of workingFacts) {
    const match = persistedFacts.find((row) => row.fact_id === fact.fact_id);
    if (!match) return false;
    if (match.statement !== fact.statement) return false;
    if (match.status !== fact.status) return false;
    if (match.verification_level !== fact.verification_level) return false;
    if (match.source_turn_id !== fact.source_turn_id) return false;
    if (match.user_confirmed !== fact.user_confirmed) return false;
    if (!sameJson(match.fact_roles ?? [], fact.fact_roles ?? [])) return false;
    if (!sameJson(match.related_dir_ids ?? [], fact.related_dir_ids ?? [])) return false;
    if (!sameJson(match.corrects_fact_ids ?? [], fact.corrects_fact_ids ?? [])) return false;
  }
  const workingConstraints = (working.decision_context?.constraints ?? []).filter(
    (row) => row.source_turn_id === source_turn_id,
  );
  const persistedConstraints = (persisted.decision_context?.constraints ?? []).filter(
    (row) => row.source_turn_id === source_turn_id,
  );
  if (workingConstraints.length !== persistedConstraints.length) return false;
  for (const constraint of workingConstraints) {
    const match = persistedConstraints.find((row) => row.constraint_id === constraint.constraint_id);
    if (!match) return false;
    if (match.statement !== constraint.statement) return false;
    if (match.verification_level !== constraint.verification_level) return false;
    if (match.source_turn_id !== constraint.source_turn_id) return false;
    if (match.user_confirmed !== constraint.user_confirmed) return false;
    if (!sameJson(match.related_dir_ids ?? [], constraint.related_dir_ids ?? [])) return false;
  }
  const workingAsr = (working.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === source_turn_id && row.turn_kind === "final_review_update",
  );
  const persistedAsr = (persisted.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === source_turn_id && row.turn_kind === "final_review_update",
  );
  if (!workingAsr || !persistedAsr) return false;
  if (persistedAsr.raw_user_statement !== workingAsr.raw_user_statement) return false;
  if (!sameJson(persistedAsr.authorized_role_codes ?? [], workingAsr.authorized_role_codes ?? [])) {
    return false;
  }
  if (!sameJson(persistedAsr.final_review_update ?? null, workingAsr.final_review_update ?? null)) {
    return false;
  }
  if (
    !sameJson(
      persistedAsr.interpretation?.writes ?? null,
      workingAsr.interpretation?.writes ?? null,
    )
  ) {
    return false;
  }
  const workingPending = working.pending_answer_resolution;
  const persistedPending = persisted.pending_answer_resolution;
  if (isActivePendingAnswerResolution(workingPending) || isActivePendingAnswerResolution(persistedPending)) {
    if (!isActivePendingAnswerResolution(workingPending) || !isActivePendingAnswerResolution(persistedPending)) {
      return false;
    }
    if (workingPending?.source_turn_id !== persistedPending?.source_turn_id) return false;
    if ((workingPending?.resolving_item_id ?? null) !== (persistedPending?.resolving_item_id ?? null)) {
      return false;
    }
    if (
      !sameJson(
        workingPending?.final_review_c_bind ?? null,
        persistedPending?.final_review_c_bind ?? null,
      )
    ) {
      return false;
    }
    if (
      !sameJson(
        workingPending?.authorized_role_codes ?? [],
        persistedPending?.authorized_role_codes ?? [],
      )
    ) {
      return false;
    }
    if (
      !sameJson(
        (workingPending?.unresolved_items ?? []).map((row) => ({
          item_id: row.item_id,
          text: row.text,
          source_turn_id: row.source_turn_id,
          source_quote: row.source_quote ?? null,
          located_start: row.located_start ?? null,
          located_end: row.located_end ?? null,
        })),
        (persistedPending?.unresolved_items ?? []).map((row) => ({
          item_id: row.item_id,
          text: row.text,
          source_turn_id: row.source_turn_id,
          source_quote: row.source_quote ?? null,
          located_start: row.located_start ?? null,
          located_end: row.located_end ?? null,
        })),
      )
    ) {
      return false;
    }
  }
  const workingControl = working.pending_intake_control;
  const persistedControl = persisted.pending_intake_control;
  if (isActivePendingIntakeControl(workingControl) || isActivePendingIntakeControl(persistedControl)) {
    if (!isActivePendingIntakeControl(workingControl) || !isActivePendingIntakeControl(persistedControl)) {
      return false;
    }
    if (
      !sameJson(
        (workingControl?.items ?? []).map((row) => ({
          item_id: row.item_id,
          kind: row.kind,
          text: row.text,
          status: row.status,
          source_turn_id: row.source_turn_id,
        })),
        (persistedControl?.items ?? []).map((row) => ({
          item_id: row.item_id,
          kind: row.kind,
          text: row.text,
          status: row.status,
          source_turn_id: row.source_turn_id,
        })),
      )
    ) {
      return false;
    }
  }
  return true;
}

function fail(
  reason: string,
  session: POJUSessionState,
): FinalReviewFailure {
  return { ok: false, reason, session };
}

function classificationOf(input: {
  status: string;
  verification_level: string;
  user_confirmed: boolean;
}): FinalReviewEvidenceStatus {
  if (input.status === "unknown") return "unknown";
  if (input.status === "declined") return "declined";
  if (input.status === "not_applicable") return "not_applicable";
  if (input.verification_level === "independently_verified") {
    return "independently_verified";
  }
  if (input.verification_level === "user_estimate") return "user_estimate";
  if (input.user_confirmed || input.status === "confirmed") return "user_confirmed";
  if (input.verification_level === "user_asserted") return "user_asserted";
  return "unverified";
}

function selectedFactIdFromClarifiedConflict(
  conflict: DecisionContext["conflicts"][number],
): string | null {
  if (conflict.state !== "clarified") return null;
  if (conflict.user_confirmation !== true) return null;
  if (!conflict.resolution) return null;
  try {
    const parsed = JSON.parse(conflict.resolution) as { selected_fact_id?: unknown };
    const selected = parsed.selected_fact_id;
    if (typeof selected !== "string" || !selected) return null;
    if (!(conflict.fact_ids ?? []).includes(selected)) return null;
    return selected;
  } catch {
    return null;
  }
}

function conflictIdsForFact(dc: DecisionContext, factId: string): string[] {
  return dc.conflicts
    .filter((row) => (row.fact_ids ?? []).includes(factId))
    .map((row) => row.conflict_id);
}

function currentFact(dc: DecisionContext, fact: RealityFact): boolean {
  if (fact.status === "not_applicable") return false;
  if (lightInterviewFactHasBeenCorrected(dc, fact.fact_id)) return false;
  for (const conflict of dc.conflicts) {
    if (!(conflict.fact_ids ?? []).includes(fact.fact_id)) continue;
    if (conflict.state !== "clarified") continue;
    const selected = selectedFactIdFromClarifiedConflict(conflict);
    if (!selected || selected !== fact.fact_id) return false;
  }
  return true;
}

function desiredOutcomeText(dc: DecisionContext): string | null {
  const gate = evaluateDesiredOutcomeGate(dc);
  const defined = (dc.definition.desired_outcome ?? "").trim();
  if (defined) return defined;
  const supporting = new Set(gate.supporting_fact_ids);
  const fact = dc.reality_facts.find(
    (row) =>
      supporting.has(row.fact_id) &&
      currentFact(dc, row) &&
      row.status !== "unknown" &&
      row.status !== "declined" &&
      ((row.related_dir_ids ?? []).includes("DIR-DEF-OUTCOME") ||
        (row.fact_roles ?? []).includes("desired_outcome")),
  );
  return fact?.statement?.trim() || null;
}

function decisionQuestionText(dc: DecisionContext): string | null {
  const current = (dc.definition.decision_question ?? "").trim();
  return current || null;
}

function projectEvidence(dc: DecisionContext): FinalReviewEvidenceRef[] {
  const refs: FinalReviewEvidenceRef[] = [];
  for (const fact of dc.reality_facts) {
    refs.push({
      kind: "reality_fact",
      id: fact.fact_id,
      source_turn_id: fact.source_turn_id ?? null,
      status: fact.status,
      verification_level: fact.verification_level,
      user_confirmed: fact.user_confirmed === true,
      classification: classificationOf(fact),
      statement: fact.statement,
      roles: [...(fact.fact_roles ?? [])],
      related_dir_ids: [...(fact.related_dir_ids ?? [])],
      corrects_ids: [...(fact.corrects_fact_ids ?? [])],
      conflict_ids: conflictIdsForFact(dc, fact.fact_id),
      current: currentFact(dc, fact),
    });
  }
  for (const constraint of dc.constraints) {
    refs.push({
      kind: "constraint",
      id: constraint.constraint_id,
      source_turn_id: constraint.source_turn_id ?? null,
      status: constraint.status,
      verification_level: constraint.verification_level,
      user_confirmed: constraint.user_confirmed === true,
      classification: classificationOf(constraint),
      statement: constraint.statement,
      roles: [],
      related_dir_ids: [...(constraint.related_dir_ids ?? [])],
      corrects_ids: [],
      conflict_ids: [],
      current:
        constraint.status !== "not_applicable" && constraint.status !== "declined",
    });
  }
  return refs;
}

function projectKeyDetails(refs: FinalReviewEvidenceRef[]): FinalReviewKeyDetail[] {
  const groups = new Map<string, FinalReviewKeyDetail>();
  for (const ref of refs) {
    if (!ref.current) continue;
    const key = ref.statement;
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        display_text: ref.statement,
        evidence_ids: [ref.id],
        classifications: [ref.classification],
      });
      continue;
    }
    existing.evidence_ids.push(ref.id);
    existing.classifications.push(ref.classification);
  }
  return [...groups.values()];
}

function informationBoundaries(
  dc: DecisionContext,
  refs: FinalReviewEvidenceRef[],
): string[] {
  const out: string[] = [...(dc.information_boundaries ?? [])];
  for (const ref of refs) {
    if (!ref.current) continue;
    if (ref.classification === "unknown" || ref.classification === "declined") {
      out.push(`${ref.classification}:${ref.id}`);
    }
  }
  if (!desiredOutcomeText(dc)) out.push("desired_outcome_unspecified");
  if (!decisionQuestionText(dc)) out.push("decision_question_unspecified");
  return [...new Set(out)];
}

function validUserMessages(session: POJUSessionState): Array<{
  id: string | null;
  text: string;
}> {
  return (session.messages ?? [])
    .filter((message) => message.role === "user" && !message.is_rejected)
    .map((message) => ({
      id: typeof message.client_id === "string" ? message.client_id : null,
      text: String(message.content ?? ""),
    }));
}

function authoritySnapshot(session: POJUSessionState): string {
  const dc = session.decision_context;
  const u = session.decision_understanding;
  const payload = {
    session_id: session.session_id,
    dc_status: dc?.status ?? null,
    context_id: dc?.context_id ?? null,
    context_version: dc?.version ?? null,
    definition: dc?.definition ?? null,
    information_boundaries: [...(dc?.information_boundaries ?? [])],
    facts: (dc?.reality_facts ?? []).map((fact) => ({
      fact_id: fact.fact_id,
      statement: fact.statement,
      status: fact.status,
      verification_level: fact.verification_level,
      source_turn_id: fact.source_turn_id,
      user_confirmed: fact.user_confirmed,
      fact_roles: fact.fact_roles ?? [],
      related_dir_ids: fact.related_dir_ids ?? [],
      corrects_fact_ids: fact.corrects_fact_ids ?? [],
    })),
    constraints: (dc?.constraints ?? []).map((constraint) => ({
      constraint_id: constraint.constraint_id,
      statement: constraint.statement,
      status: constraint.status,
      verification_level: constraint.verification_level,
      source_turn_id: constraint.source_turn_id,
      user_confirmed: constraint.user_confirmed,
      related_dir_ids: constraint.related_dir_ids ?? [],
      category: constraint.category,
      rigidity: constraint.rigidity,
    })),
    conflicts: (dc?.conflicts ?? []).map((conflict) => ({
      conflict_id: conflict.conflict_id,
      state: conflict.state,
      fact_ids: conflict.fact_ids,
      resolution: conflict.resolution,
      user_confirmation: conflict.user_confirmation,
    })),
    confirmation_event_ids: (session.confirmation_events ?? []).map(
      (row) => row.event_id ?? null,
    ),
    readiness: u?.readiness ?? null,
    last_sent_plan_id: u?.last_sent_question?.plan_id ?? null,
    next_question_plan_id: u?.next_question_plan?.plan_id ?? null,
    understanding_id: u?.understanding_id ?? null,
    blueprint_id: session.decision_blueprint?.blueprint_id ?? null,
    blueprint_version: session.decision_blueprint?.blueprint_version ?? null,
    blueprint_session_id: session.decision_blueprint?.session_id ?? null,
    blueprint_context_id: session.decision_blueprint?.context_id ?? null,
    pending_answer: isActivePendingAnswerResolution(session.pending_answer_resolution),
    pending_control: isActivePendingIntakeControl(session.pending_intake_control),
    pending_conflict: Boolean(resolveAwaitingConflictClarificationTarget(session)),
    protection: readIntakeProtection(session).status,
    asr: (session.intake_answer_sources ?? []).map((row) => ({
      source_turn_id: row.source_turn_id,
      raw_user_statement: row.raw_user_statement,
      sent_question_id: row.sent_question_id,
      sent_question_text: row.sent_question_text,
      authorized_need_ids: row.authorized_need_ids ?? [],
      authorized_dir_ids: row.authorized_dir_ids,
      authorized_ddr_ids: row.authorized_ddr_ids,
      authorized_role_codes: row.authorized_role_codes,
      turn_kind: row.turn_kind,
      final_review_update: row.final_review_update ?? null,
      interpretation: row.interpretation
        ? {
            classification: row.interpretation.classification,
            writes: row.interpretation.writes,
            rejections: row.interpretation.rejections,
          }
        : null,
      volunteered_bindings: row.volunteered_bindings ?? [],
    })),
    messages: validUserMessages(session),
  };
  return JSON.stringify(payload);
}

function dcAuthoritySnapshot(session: POJUSessionState): string {
  const full = JSON.parse(authoritySnapshot(session)) as Record<string, unknown>;
  delete full.messages;
  return JSON.stringify(full);
}

function existingAuthorityIds(session: POJUSessionState): {
  existing_fact_ids: string[];
  existing_constraint_ids: string[];
} {
  return {
    existing_fact_ids: (session.decision_context?.reality_facts ?? []).map((row) => row.fact_id),
    existing_constraint_ids: (session.decision_context?.constraints ?? []).map(
      (row) => row.constraint_id,
    ),
  };
}

function roleCodeParts(code: string): { dir_id: string; role: string } | null {
  const match = ROLE_CODE_RE.exec(code);
  if (!match) return null;
  return { dir_id: match[1]!, role: match[2]! };
}

function factMatchesHoldAuthority(
  fact: { fact_roles?: string[]; related_dir_ids?: string[] },
  hold: { authorized_role_codes: string[]; authorized_dir_ids: string[] },
): boolean {
  if (hold.authorized_role_codes.length === 0 && hold.authorized_dir_ids.length === 0) {
    return true;
  }
  const roles = fact.fact_roles ?? [];
  const dirs = fact.related_dir_ids ?? [];
  if (hold.authorized_role_codes.length > 0) {
    return hold.authorized_role_codes.some((code) => {
      const parts = roleCodeParts(code);
      return Boolean(parts && dirs.includes(parts.dir_id) && roles.includes(parts.role));
    });
  }
  return hold.authorized_dir_ids.some((dirId) => dirs.includes(dirId));
}

function constraintMatchesHoldAuthority(
  constraint: { related_dir_ids?: string[] },
  hold: { authorized_dir_ids: string[] },
): boolean {
  if (hold.authorized_dir_ids.length === 0) return true;
  const dirs = constraint.related_dir_ids ?? [];
  return hold.authorized_dir_ids.some((dirId) => dirs.includes(dirId));
}

function processingAsrWriteMatches(
  asr: AnswerSourceRecord,
  input: {
    kind: "reality_fact" | "constraint";
    fact_roles?: string[];
    related_dir_ids?: string[];
  },
): boolean {
  const interpretation = asr.interpretation;
  if (!interpretation) return false;
  const roles = input.fact_roles ?? [];
  const dirs = input.related_dir_ids ?? [];
  if (input.kind === "reality_fact") {
    if (
      !factMatchesHoldAuthority(
        { fact_roles: roles, related_dir_ids: dirs },
        {
          authorized_role_codes: asr.authorized_role_codes,
          authorized_dir_ids: asr.authorized_dir_ids,
        },
      )
    ) {
      return false;
    }
  } else if (
    !constraintMatchesHoldAuthority(
      { related_dir_ids: dirs },
      { authorized_dir_ids: asr.authorized_dir_ids },
    )
  ) {
    return false;
  }
  return interpretation.writes.some((write) => {
    if (write.kind !== input.kind) return false;
    if (write.dir_id && !dirs.includes(write.dir_id)) return false;
    if (input.kind === "reality_fact" && write.fact_role && !roles.includes(write.fact_role)) {
      return false;
    }
    return true;
  });
}

function legalAppendedUserMessage(input: {
  baseline: POJUSessionState;
  session: POJUSessionState;
  source_turn_id: string;
  statement: string;
}): string | null {
  const before = validUserMessages(input.baseline);
  const after = validUserMessages(input.session);
  if (after.length !== before.length + 1) return "current_message_not_appended";
  for (let i = 0; i < before.length; i += 1) {
    if (before[i]!.id !== after[i]!.id || before[i]!.text !== after[i]!.text) {
      return "historical_message_rewritten";
    }
  }
  const added = after[after.length - 1]!;
  if (added.id !== input.source_turn_id || added.text !== input.statement) {
    return "current_message_unbound";
  }
  if (before.some((row) => row.id === input.source_turn_id)) {
    return "historical_turn_id_reused";
  }
  if (
    (input.baseline.intake_answer_sources ?? []).some(
      (row) => row.source_turn_id === input.source_turn_id,
    )
  ) {
    return "historical_asr_turn_id_reused";
  }
  return null;
}

function identityConsistent(session: POJUSessionState): string | null {
  const dc = session.decision_context;
  const blueprint = session.decision_blueprint;
  const u = session.decision_understanding;
  if (!dc || dc.status !== "draft") return "dc_not_draft";
  if (!blueprint) return "blueprint_missing";
  if (!u) return "understanding_missing";
  if (blueprint.session_id !== session.session_id) return "blueprint_session_mismatch";
  if (blueprint.context_id !== dc.context_id) return "blueprint_context_mismatch";
  if (u.session_id !== session.session_id) return "understanding_session_mismatch";
  if (u.context_id !== dc.context_id) return "understanding_context_mismatch";
  if (u.context_version !== dc.version) return "understanding_context_version_mismatch";
  if (u.blueprint_version !== blueprint.blueprint_version) {
    return "understanding_blueprint_version_mismatch";
  }
  return null;
}

function blockedByLiveState(
  session: POJUSessionState,
  nowMs: number,
): string | null {
  if (isActivePendingAnswerResolution(session.pending_answer_resolution)) {
    return "pending_answer";
  }
  if (isActivePendingIntakeControl(session.pending_intake_control)) {
    return "pending_control";
  }
  if (resolveAwaitingConflictClarificationTarget(session)) {
    return "conflict_clarification";
  }
  if (!Number.isFinite(nowMs)) return "invalid_clock";
  const gate = inspectIntakeProtectionGate(readIntakeProtection(session), nowMs);
  if (gate.block_model) return `protection_${gate.action}`;
  const u = session.decision_understanding;
  if (u?.next_question_plan) {
    return "pending_question_plan";
  }
  return null;
}

function reviewEligible(
  session: POJUSessionState,
  lastSuccess: boolean,
  nowMs: number,
): string | null {
  const identity = identityConsistent(session);
  if (identity) return identity;
  if (!lastSuccess) return "operation_incomplete";
  if (!sessionReadyForFinalConfirm(session)) return "not_ready_for_final_review";
  return blockedByLiveState(session, nowMs);
}

async function reviewEligibleD1Authenticated(
  session: POJUSessionState,
  lastSuccess: boolean,
  now: string,
  nowMs: number,
): Promise<string | null> {
  const identity = identityConsistent(session);
  if (identity) return identity;
  if (!lastSuccess) return "operation_incomplete";
  const live = blockedByLiveState(session, nowMs);
  if (live) return live;
  const dc = session.decision_context;
  if (!dc) return "dc_not_draft";
  if (!evaluateProblemUnderstandingGate(dc).passed) {
    return "problem_understanding_gate_failed";
  }
  if (!evaluateDesiredOutcomeGate(dc).passed) {
    return "desired_outcome_gate_failed";
  }
  const readiness = await inspectLightInterviewDeliveryReadiness({
    session,
    now,
    persist_ok: true,
  });
  if (readiness.disposition !== "ready_for_review") {
    return `d1_disposition_${readiness.disposition}`;
  }
  if (readiness.missing.length !== 0) return "d1_missing_roles_remain";
  return null;
}

async function d1ReadinessStillAuthorizes(
  session: POJUSessionState,
  now: string,
): Promise<boolean> {
  const dc = session.decision_context;
  if (!dc) return false;
  if (!evaluateProblemUnderstandingGate(dc).passed) return false;
  if (!evaluateDesiredOutcomeGate(dc).passed) return false;
  const readiness = await inspectLightInterviewDeliveryReadiness({
    session,
    now,
    persist_ok: true,
  });
  return readiness.disposition === "ready_for_review" && readiness.missing.length === 0;
}

function reviewEligibleD1Sync(
  session: POJUSessionState,
  lastSuccess: boolean,
  nowMs: number,
): string | null {
  const identity = identityConsistent(session);
  if (identity) return identity;
  if (!lastSuccess) return "operation_incomplete";
  const live = blockedByLiveState(session, nowMs);
  if (live) return live;
  const dc = session.decision_context;
  if (!dc) return "dc_not_draft";
  if (!evaluateProblemUnderstandingGate(dc).passed) {
    return "problem_understanding_gate_failed";
  }
  if (!evaluateDesiredOutcomeGate(dc).passed) {
    return "desired_outcome_gate_failed";
  }
  return null;
}

function needIsOpenForUser(needId: string, session: POJUSessionState): boolean {
  const need = reportInformationNeedById(needId);
  if (!need) return false;
  if (need.source_kind !== "decision_context") return false;
  if (need.ask_policy !== "ask_if_material") return false;
  const dc = session.decision_context;
  if (!dc) return false;
  if (need.dir_ids.length === 0) return true;
  return need.dir_ids.some((dirId) => {
    const dir = dc.dirs.find((row) => row.dir_id === dirId);
    if (!dir) return true;
    if (dir.id_lifecycle === "deprecated") return false;
    return dir.current_state !== "known" && dir.current_state !== "n_a";
  });
}

function catalogRoleLegal(dirId: string, role: string): boolean {
  const def = dirDefinitionById(dirId);
  return Boolean(def?.required_fact_roles.includes(role));
}

export function buildFinalReviewEditReferences(input: {
  session: POJUSessionState;
  review: FinalReviewProjection;
  d1Authenticated?: boolean;
}): FinalReviewEditReference[] {
  const refs: FinalReviewEditReference[] = [];
  const seen = new Set<string>();
  const currentFactIds = new Set(
    input.review.evidence_refs
      .filter((row) => row.kind === "reality_fact" && row.current)
      .map((row) => row.id),
  );
  const sources = new Map(
    (input.session.intake_answer_sources ?? []).map(
      (row) => [row.source_turn_id, row] as const,
    ),
  );
  for (const fact of input.session.decision_context?.reality_facts ?? []) {
    if (!currentFactIds.has(fact.fact_id)) continue;
    const record = fact.source_turn_id ? sources.get(fact.source_turn_id) : undefined;
    if (!record) continue;
    if (record.raw_user_statement.trim().length === 0) continue;
    for (const dirId of fact.related_dir_ids ?? []) {
      for (const role of fact.fact_roles ?? []) {
        const code = `v1/dir/${dirId}/role/${role}`;
        const authorized = record.authorized_role_codes.includes(code);
        const volunteered =
          input.d1Authenticated === true &&
          Boolean(
            findValidatedVolunteeredBinding({
              session: input.session,
              source_turn_id: fact.source_turn_id ?? "",
              dir_id: dirId,
              role,
              statement: fact.statement,
              fact,
            }),
          );
        const inherited =
          input.d1Authenticated === true &&
          validateLightInterviewD1CorrectionInheritance({
            session: input.session,
            fact,
            dir_id: dirId,
            role,
          }).ok;
        if (!authorized && !volunteered && !inherited) continue;
        if (
          record.turn_kind === "final_review_update" &&
          !(record.final_review_update?.role_bindings ?? []).some(
            (row) => row.role_code === code,
          )
        ) {
          continue;
        }
        const key = `hist:${code}:${fact.fact_id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        refs.push({
          kind: "historical_role",
          role_code: code,
          dir_id: dirId,
          fact_role: role,
          fact_id: fact.fact_id,
          source_turn_id: fact.source_turn_id,
        });
        refs.push({
          kind: "correction_target",
          role_code: code,
          dir_id: dirId,
          fact_role: role,
          fact_id: fact.fact_id,
          source_turn_id: fact.source_turn_id,
        });
      }
    }
  }
  for (const need of REPORT_INFORMATION_NEEDS) {
    const eligible = evaluatePrimaryNeedStructuralEligibility({
      need_id: need.need_id,
      blueprint: input.session.decision_blueprint,
      dc: input.session.decision_context,
    });
    if (!eligible.eligible) continue;
    if (!needIsOpenForUser(need.need_id, input.session)) continue;
    for (const roleRef of need.fact_role_refs) {
      if (!need.dir_ids.includes(roleRef.dir_id)) continue;
      if (!catalogRoleLegal(roleRef.dir_id, roleRef.fact_role)) continue;
      const ddrs = resolveDdrIdsForDir(
        roleRef.dir_id,
        input.session.decision_blueprint ?? null,
      );
      if (!ddrs.length || ddrs.some((id) => id.startsWith("DDR_FOR_"))) continue;
      const code = `v1/dir/${roleRef.dir_id}/role/${roleRef.fact_role}`;
      const key = `need:${need.need_id}:${code}`;
      if (seen.has(key)) continue;
      seen.add(key);
      refs.push({
        kind: "open_need",
        role_code: code,
        dir_id: roleRef.dir_id,
        fact_role: roleRef.fact_role,
        need_id: need.need_id,
      });
    }
  }
  return refs;
}

function draftFromSpecialOutput(
  parsed: LightSpecialInterviewOutput,
): ModelAnswerDraft | null {
  if (!parsed.answer) return null;
  return {
    classification: parsed.answer.classification,
    extracted_items: parsed.answer.changes.map((change) => ({
      text: (change.text ?? change.source_quote).trim(),
      semantic_kind: change.kind,
      role_hint: null,
      role_code_hint: change.role_code_hint,
      certainty: change.certainty,
      source_quote: change.source_quote,
      source_start: change.source_start ?? null,
      source_end: change.source_end ?? null,
      constraint_category:
        (change.constraint_category as ModelAnswerDraft["extracted_items"][number]["constraint_category"]) ??
        null,
      rigidity:
        (change.rigidity as ModelAnswerDraft["extracted_items"][number]["rigidity"]) ??
        null,
    })),
    unresolved_aspects: [...(parsed.answer.unresolved_aspects ?? [])],
    explanation: parsed.understanding,
    goal_change_target_quote: parsed.goal_change_target_quote,
  };
}

function appendDedicatedAsr(
  session: POJUSessionState,
  record: AnswerSourceRecord,
): POJUSessionState {
  const existing = (session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === record.source_turn_id,
  );
  if (existing) return session;
  return {
    ...session,
    intake_answer_sources: [...(session.intake_answer_sources ?? []), record],
  };
}

function validateCorrectionForReview(input: {
  session: POJUSessionState;
  review: FinalReviewProjection;
  statement: string;
  source_turn_id: string;
  parsed: LightSpecialInterviewOutput;
  d1Capability?: CFinalReviewD1Capability | null;
}): { ok: true; target_fact_id: string; role_code: string } | { ok: false; reason: string } {
  const correction = input.parsed.correction;
  if (!correction) return { ok: false, reason: "correction_binding_missing" };
  const inReview = input.review.evidence_refs.some(
    (row) =>
      row.kind === "reality_fact" &&
      row.current &&
      row.id === correction.target_fact_id,
  );
  if (!inReview) return { ok: false, reason: "correction_target_not_in_current_review" };
  const priors = correctableFinalReviewPriorAnswers(
    input.session,
    input.source_turn_id,
    input.d1Capability,
  );
  const prior = priors.find((row) => row.role_code === correction.role_code);
  if (!prior) return { ok: false, reason: "correction_role_not_historically_authorized" };
  if (!prior.fact_ids.includes(correction.target_fact_id)) {
    return { ok: false, reason: "correction_target_not_in_session_history" };
  }
  const oldFact = (input.session.decision_context?.reality_facts ?? []).find(
    (row) => row.fact_id === correction.target_fact_id,
  );
  if (!oldFact) return { ok: false, reason: "correction_target_missing" };
  const roleMatch = ROLE_CODE_RE.exec(correction.role_code);
  if (!roleMatch) return { ok: false, reason: "correction_role_illegal" };
  if (
    !(oldFact.related_dir_ids ?? []).includes(roleMatch[1]!) ||
    !(oldFact.fact_roles ?? []).includes(roleMatch[2]!)
  ) {
    return { ok: false, reason: "correction_role_mismatch" };
  }
  if (lightInterviewFactHasBeenCorrected(input.session.decision_context, oldFact.fact_id)) {
    return { ok: false, reason: "correction_target_superseded" };
  }
  const corrected = correctableFinalReviewFactIds(
    input.session,
    input.source_turn_id,
    roleMatch[1]!,
    roleMatch[2]!,
    input.d1Capability,
  );
  if (corrected.length > 1) return { ok: false, reason: "correction_multiple_targets" };
  if (corrected.length !== 1 || corrected[0] !== correction.target_fact_id) {
    return { ok: false, reason: "correction_target_not_unique" };
  }
  const changes = input.parsed.answer?.changes ?? [];
  if (changes.length !== 1) return { ok: false, reason: "correction_requires_single_replacement" };
  const change = changes[0]!;
  if (change.kind !== "reality_fact") {
    return { ok: false, reason: "correction_constraint_overwrite_unsupported" };
  }
  if (change.role_code_hint !== correction.role_code) {
    return { ok: false, reason: "correction_role_mismatch" };
  }
  const located = locateSourceQuote(
    change.source_quote,
    input.statement.trim(),
    change.source_start != null && change.source_end != null
      ? { source_start: change.source_start, source_end: change.source_end }
      : undefined,
  );
  if (!located.ok) return { ok: false, reason: `correction_source_${located.reason}` };
  return {
    ok: true,
    target_fact_id: correction.target_fact_id,
    role_code: correction.role_code,
  };
}

function identicalSortedStrings(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const a = [...left].sort();
  const b = [...right].sort();
  return a.every((value, index) => value === b[index]);
}

function d1AuthenticatedCanonicalOpenNeedRef(input: {
  session: POJUSessionState;
  role_code: string;
  refs: FinalReviewEditReference[];
}): FinalReviewEditReference | null {
  if (input.refs.length === 0) return null;
  if (input.refs.some((ref) => ref.kind !== "open_need")) return null;
  const mappings: Array<{
    ref: FinalReviewEditReference;
    source_kind: string;
    dir_id: string;
    fact_role: string;
    role_code: string;
    dir_ids: string[];
    fact_role_keys: string[];
    related_ddr_ids: string[];
    blueprint_ddr_ids: string[];
  }> = [];
  for (const ref of input.refs) {
    if (ref.role_code !== input.role_code) return null;
    const needId = ref.need_id?.trim() ?? "";
    if (!needId) return null;
    const need = reportInformationNeedById(needId);
    if (!need) return null;
    if (need.source_kind !== "decision_context") return null;
    if (need.ask_policy !== "ask_if_material") return null;
    const eligible = evaluatePrimaryNeedStructuralEligibility({
      need_id: need.need_id,
      blueprint: input.session.decision_blueprint,
      dc: input.session.decision_context,
    });
    if (!eligible.eligible) return null;
    if (!needIsOpenForUser(need.need_id, input.session)) return null;
    if (!need.dir_ids.includes(ref.dir_id)) return null;
    if (
      !need.fact_role_refs.some(
        (row) => row.dir_id === ref.dir_id && row.fact_role === ref.fact_role,
      )
    ) {
      return null;
    }
    const blueprintDdrIds = resolveDdrIdsForDir(
      ref.dir_id,
      input.session.decision_blueprint ?? null,
    );
    if (!blueprintDdrIds.length || blueprintDdrIds.some((id) => id.startsWith("DDR_FOR_"))) {
      return null;
    }
    mappings.push({
      ref,
      source_kind: need.source_kind,
      dir_id: ref.dir_id,
      fact_role: ref.fact_role,
      role_code: ref.role_code,
      dir_ids: [...need.dir_ids],
      fact_role_keys: need.fact_role_refs.map((row) => `${row.dir_id}:${row.fact_role}`),
      related_ddr_ids: [...need.related_ddr_ids],
      blueprint_ddr_ids: blueprintDdrIds,
    });
  }
  const first = mappings[0]!;
  const identical = mappings.every(
    (row) =>
      row.source_kind === first.source_kind &&
      row.dir_id === first.dir_id &&
      row.fact_role === first.fact_role &&
      row.role_code === first.role_code &&
      identicalSortedStrings(row.dir_ids, first.dir_ids) &&
      identicalSortedStrings(row.fact_role_keys, first.fact_role_keys) &&
      identicalSortedStrings(row.related_ddr_ids, first.related_ddr_ids) &&
      identicalSortedStrings(row.blueprint_ddr_ids, first.blueprint_ddr_ids),
  );
  if (!identical) return null;
  const canonicalId = `need:dc:${first.dir_id}`;
  const canonical = mappings.find((row) => row.ref.need_id === canonicalId);
  if (!canonical) return null;
  const canonicalNeed = reportInformationNeedById(canonicalId);
  if (!canonicalNeed) return null;
  if (canonicalNeed.source_kind !== first.source_kind) return null;
  const canonicalEligible = evaluatePrimaryNeedStructuralEligibility({
    need_id: canonicalNeed.need_id,
    blueprint: input.session.decision_blueprint,
    dc: input.session.decision_context,
  });
  if (!canonicalEligible.eligible) return null;
  if (!needIsOpenForUser(canonicalNeed.need_id, input.session)) return null;
  return canonical.ref;
}

function finalReviewAuthorizationIdentityKey(input: {
  kind: FinalReviewRoleBinding["kind"];
  source_turn_id?: string | null;
  need_id?: string | null;
  target_fact_id?: string | null;
  dir_id: string;
  role_code: string;
  ddr_ids: readonly string[];
}): string {
  return JSON.stringify({
    kind: input.kind,
    source_turn_id: input.source_turn_id ?? null,
    need_id: input.need_id ?? null,
    target_fact_id: input.target_fact_id ?? null,
    dir_id: input.dir_id,
    role_code: input.role_code,
    ddr_ids: [...input.ddr_ids].sort(),
  });
}

function authorizeSupplementTargets(input: {
  session: POJUSessionState;
  review: FinalReviewProjection;
  references: FinalReviewEditReference[];
  draft: ModelAnswerDraft;
  d1Authenticated?: boolean;
}):
  | {
      ok: true;
      role_codes: string[];
      dir_ids: string[];
      ddr_ids: string[];
      need_id: string | null;
      source_kind: "historical_asr" | "open_need";
      source_turn_id: string | null;
      role_bindings: FinalReviewRoleBinding[];
    }
  | { ok: false; reason: string } {
  if (input.draft.extracted_items.length === 0) {
    return { ok: false, reason: "supplement_missing_explicit_target" };
  }
  const allowed = new Map<string, FinalReviewEditReference[]>();
  for (const ref of input.references) {
    if (ref.kind === "correction_target") continue;
    const list = allowed.get(ref.role_code) ?? [];
    list.push(ref);
    allowed.set(ref.role_code, list);
  }
  const role_codes: string[] = [];
  const dir_ids: string[] = [];
  const ddr_ids: string[] = [];
  const role_bindings: FinalReviewRoleBinding[] = [];
  const seenAuthorizationIdentities = new Set<string>();
  for (const item of input.draft.extracted_items) {
    const code = item.role_code_hint ?? null;
    if (!code) return { ok: false, reason: "supplement_role_unbound" };
    let refs = allowed.get(code) ?? [];
    if (refs.length === 0) return { ok: false, reason: `supplement_role_unauthorized:${code}` };
    const uniqueSources = new Set(
      refs.map((ref) =>
        ref.kind === "open_need"
          ? `need:${ref.need_id ?? ""}`
          : `asr:${ref.source_turn_id ?? ""}`,
      ),
    );
    if (uniqueSources.size !== 1) {
      if (!input.d1Authenticated) {
        return { ok: false, reason: "supplement_mixed_authorization_sources" };
      }
      const canonical = d1AuthenticatedCanonicalOpenNeedRef({
        session: input.session,
        role_code: code,
        refs,
      });
      if (!canonical) {
        return { ok: false, reason: "supplement_mixed_authorization_sources" };
      }
      refs = [canonical];
    }
    const ref = refs[0]!;
    const ddrs = resolveDdrIdsForDir(
      ref.dir_id,
      input.session.decision_blueprint ?? null,
    );
    if (ref.kind === "open_need") {
      const need = reportInformationNeedById(ref.need_id ?? "");
      if (!need) return { ok: false, reason: "supplement_need_not_in_ssot" };
      const eligible = evaluatePrimaryNeedStructuralEligibility({
        need_id: need.need_id,
        blueprint: input.session.decision_blueprint,
        dc: input.session.decision_context,
      });
      if (!eligible.eligible) {
        return { ok: false, reason: `supplement_need_ineligible:${eligible.reason}` };
      }
      if (!needIsOpenForUser(need.need_id, input.session)) {
        return { ok: false, reason: "supplement_need_not_open" };
      }
      const openNeedIdentity = finalReviewAuthorizationIdentityKey({
        kind: "open_need",
        source_turn_id: null,
        need_id: need.need_id,
        target_fact_id: null,
        dir_id: ref.dir_id,
        role_code: code,
        ddr_ids: ddrs,
      });
      if (!seenAuthorizationIdentities.has(openNeedIdentity)) {
        seenAuthorizationIdentities.add(openNeedIdentity);
        role_bindings.push({
          role_code: code,
          kind: "open_need",
          source_turn_id: null,
          need_id: need.need_id,
          dir_id: ref.dir_id,
          ddr_ids: ddrs,
        });
      }
    } else {
      const sourceTurnId = ref.source_turn_id ?? null;
      const record = (input.session.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === sourceTurnId,
      );
      const historicalFact = ref.fact_id
        ? (input.session.decision_context?.reality_facts ?? []).find(
            (row) => row.fact_id === ref.fact_id,
          )
        : undefined;
      const volunteeredHistorical =
        input.d1Authenticated === true &&
        Boolean(
          historicalFact &&
            findValidatedVolunteeredBinding({
              session: input.session,
              source_turn_id: sourceTurnId ?? "",
              dir_id: ref.dir_id,
              role: ref.fact_role,
              statement: historicalFact.statement,
              fact: historicalFact,
            }),
        );
      const inheritedHistorical =
        input.d1Authenticated === true &&
        Boolean(
          historicalFact &&
            validateLightInterviewD1CorrectionInheritance({
              session: input.session,
              fact: historicalFact,
              dir_id: ref.dir_id,
              role: ref.fact_role,
            }).ok,
        );
      if (
        !record ||
        (!record.authorized_role_codes.includes(code) &&
          !volunteeredHistorical &&
          !inheritedHistorical)
      ) {
        return { ok: false, reason: `supplement_historical_asr_unverified:${code}` };
      }
      const historicalIdentity = finalReviewAuthorizationIdentityKey({
        kind: "historical_asr",
        source_turn_id: sourceTurnId,
        need_id: null,
        target_fact_id: ref.fact_id ?? null,
        dir_id: ref.dir_id,
        role_code: code,
        ddr_ids: ddrs,
      });
      if (!seenAuthorizationIdentities.has(historicalIdentity)) {
        seenAuthorizationIdentities.add(historicalIdentity);
        role_bindings.push({
          role_code: code,
          kind: "historical_asr",
          source_turn_id: sourceTurnId,
          need_id: null,
          dir_id: ref.dir_id,
          ddr_ids: ddrs,
        });
      }
    }
    if (!role_codes.includes(code)) role_codes.push(code);
    if (!dir_ids.includes(ref.dir_id)) dir_ids.push(ref.dir_id);
    for (const ddr of ddrs) {
      if (!ddr_ids.includes(ddr)) ddr_ids.push(ddr);
    }
  }
  if (role_codes.length === 0) return { ok: false, reason: "supplement_missing_explicit_target" };
  const kinds = new Set(role_bindings.map((row) => row.kind));
  const sourceTurns = new Set(role_bindings.map((row) => row.source_turn_id ?? ""));
  const needIds = new Set(role_bindings.map((row) => row.need_id ?? ""));
  if (kinds.size !== 1 || (kinds.has("historical_asr") && sourceTurns.size !== 1) || (kinds.has("open_need") && needIds.size !== 1)) {
    return { ok: false, reason: "supplement_mixed_authorization_sources" };
  }
  const first = role_bindings[0]!;
  return {
    ok: true,
    role_codes,
    dir_ids,
    ddr_ids,
    need_id: first.kind === "open_need" ? first.need_id ?? null : null,
    source_kind: first.kind === "open_need" ? "open_need" : "historical_asr",
    source_turn_id: first.kind === "historical_asr" ? first.source_turn_id ?? null : null,
    role_bindings,
  };
}

function projectReview(input: {
  session: POJUSessionState;
  revision: number;
  operation_id: number;
  instance_id: string;
}): FinalReviewProjection {
  const dc = input.session.decision_context!;
  const blueprint = input.session.decision_blueprint!;
  const u = input.session.decision_understanding!;
  const evidence_refs = projectEvidence(dc);
  const review_id = `fr_${input.session.session_id}_${input.instance_id}_${input.revision}_${dc.version}`;
  return {
    session_id: input.session.session_id,
    context_id: dc.context_id,
    context_version: dc.version,
    blueprint_id: blueprint.blueprint_id,
    blueprint_version: blueprint.blueprint_version,
    understanding_id: u.understanding_id,
    review_revision: input.revision,
    review_id,
    operation_id: input.operation_id,
    decision_question: decisionQuestionText(dc),
    desired_outcome: desiredOutcomeText(dc),
    key_details: projectKeyDetails(evidence_refs),
    information_boundaries: informationBoundaries(dc, evidence_refs),
    evidence_refs,
    confirmable: true,
  };
}

export function createLightInterviewFinalReviewController(input: {
  session_id: string;
  persist: FinalReviewPersist;
  nowIso?: () => string;
  testOnlyApply?: FinalReviewTestOnlyApply;
  d1AuthenticatedReadiness?: boolean;
}) {
  const nowIso = input.nowIso ?? (() => new Date().toISOString());
  const applyEvent = input.testOnlyApply ?? applyAnswerEventToSessionDc;
  const d1Authenticated = input.d1AuthenticatedReadiness === true;
  const d1Capability = d1Authenticated ? createCFinalReviewD1Capability() : null;
  finalReviewControllerSeq += 1;
  const instanceId = `c${finalReviewControllerSeq}`;
  const state: ControllerState = {
    session_id: input.session_id,
    review: null,
    snapshot: null,
    review_revision: 0,
    operation_id: 0,
    confirm_consumed: false,
    clarification_hold: null,
    destroyed: false,
    update_open: false,
    last_success: true,
    persisting: false,
    baseline: null,
  };
  let persistChain: Promise<void> = Promise.resolve();
  // A new failed edit must not erase a previous committed re-expression hold.
  let holdBeforeUpdate: ClarificationHold | null = null;

  const enqueuePersist = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = persistChain.then(fn, fn);
    persistChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const nowMs = () => Date.parse(nowIso());

  const closeFailedUpdate = (operationId?: number) => {
    if (operationId != null && operationId !== state.operation_id) return;
    state.update_open = false;
    state.last_success = true;
    state.review = null;
    state.snapshot = null;
    state.baseline = null;
    state.persisting = false;
  };

  const enterClarificationHold = (
    operationId: number,
    baseline: POJUSessionState,
    sourceTurnId: string,
    pendingSession: POJUSessionState,
    review: FinalReviewProjection,
  ) => {
    closeFailedUpdate(operationId);
    const context_id = baseline.decision_context?.context_id ?? "";
    const context_version = baseline.decision_context?.version ?? 0;
    const pending = pendingSession.pending_answer_resolution;
    const pendingItem =
      pending && isActivePendingAnswerResolution(pending)
        ? pending.unresolved_items.find(
            (row) => row.item_id === (pending.resolving_item_id ?? pending.unresolved_items[0]?.item_id),
          ) ?? pending.unresolved_items[0]
        : null;
    if (pendingItem && pending && pendingItem.item_id && pendingItem.source_turn_id) {
      const planId = pending.clarification_plan_id ?? pending.clarification_plan?.plan_id ?? "";
      const existing = existingAuthorityIds(pendingSession);
      state.clarification_hold = {
        kind: "pending_answer",
        source_turn_id: sourceTurnId,
        context_id,
        context_version,
        pending_item_id: pendingItem.item_id,
        pending_source_turn_id: pendingItem.source_turn_id,
        clarification_plan_id: planId,
        source_quote: pendingItem.source_quote ?? null,
        located_start: pendingItem.located_start ?? null,
        located_end: pendingItem.located_end ?? null,
        authorized_role_codes: [
          ...(pendingItem.authorized_role_codes.length > 0
            ? pendingItem.authorized_role_codes
            : pending.authorized_role_codes),
        ],
        authorized_dir_ids: [
          ...((pendingItem.authorized_dir_ids ?? []).length > 0
            ? pendingItem.authorized_dir_ids ?? []
            : pending.authorized_dir_ids),
        ],
        existing_fact_ids: existing.existing_fact_ids,
        existing_constraint_ids: existing.existing_constraint_ids,
      };
      return;
    }
    const control = pendingSession.pending_intake_control;
    const controlItem =
      control && isActivePendingIntakeControl(control)
        ? control.items.find(
            (row) =>
              row.item_id === (control.resolving_item_id ?? "") &&
              (row.status === "pending" || row.status === "uncertain"),
          ) ??
          control.items.find((row) => row.status === "pending" || row.status === "uncertain") ??
          null
        : null;
    if (controlItem) {
      const existing = existingAuthorityIds(pendingSession);
      state.clarification_hold = {
        kind: "pending_control",
        source_turn_id: sourceTurnId,
        context_id,
        context_version,
        control_item_id: controlItem.item_id,
        control_source_turn_id: controlItem.source_turn_id,
        clarification_plan_id:
          control?.clarification_plan_id ?? control?.clarification_plan?.plan_id ?? null,
        existing_fact_ids: existing.existing_fact_ids,
        existing_constraint_ids: existing.existing_constraint_ids,
      };
      return;
    }
    state.clarification_hold = {
      kind: "reexpression",
      source_turn_id: sourceTurnId,
      context_id,
      context_version,
      snapshot: authoritySnapshot(pendingSession),
      review: cloneJson(review),
    };
  };

  const pendingAnswerItemCompleted = (
    session: POJUSessionState,
    hold: Extract<ClarificationHold, { kind: "pending_answer" }>,
    processingTurnId: string,
  ): boolean => {
    const rejected = (session.pending_answer_resolution?.rejected_items ?? []).some(
      (row) =>
        row.item_id === hold.pending_item_id &&
        row.source_turn_id === hold.pending_source_turn_id &&
        row.rejected_at_turn_id === processingTurnId,
    );
    if (rejected) return true;
    const quote = hold.source_quote;
    if (!quote) return false;
    const existingFacts = new Set(hold.existing_fact_ids);
    const factHit = (session.decision_context?.reality_facts ?? []).some(
      (row) =>
        !existingFacts.has(row.fact_id) &&
        row.source_turn_id === hold.pending_source_turn_id &&
        row.statement === quote &&
        factMatchesHoldAuthority(row, hold),
    );
    if (factHit) return true;
    const existingConstraints = new Set(hold.existing_constraint_ids);
    return (session.decision_context?.constraints ?? []).some(
      (row) =>
        !existingConstraints.has(row.constraint_id) &&
        row.source_turn_id === hold.pending_source_turn_id &&
        row.statement === quote &&
        constraintMatchesHoldAuthority(row, hold),
    );
  };

  const pendingControlItemCompleted = (
    session: POJUSessionState,
    hold: Extract<ClarificationHold, { kind: "pending_control" }>,
  ): boolean => {
    const controlItem = (session.pending_intake_control?.items ?? []).find(
      (row) => row.item_id === hold.control_item_id,
    );
    if (!controlItem) return false;
    if (controlItem.source_turn_id !== hold.control_source_turn_id) return false;
    if (!CONTROL_TERMINAL_STATUSES.has(controlItem.status)) return false;
    const processingTurnId = session.pending_intake_control?.last_resolved_turn_id ?? null;
    if (!processingTurnId || processingTurnId === hold.control_source_turn_id) return false;
    if (!hold.clarification_plan_id) return false;
    const followUpAsr = (session.intake_answer_sources ?? []).find(
      (row) =>
        row.source_turn_id === processingTurnId &&
        row.turn_kind === "intake_control_follow_up" &&
        row.sent_question_id === hold.clarification_plan_id,
    );
    if (!followUpAsr) return false;
    const heldAsr = (session.intake_answer_sources ?? []).find(
      (row) =>
        row.source_turn_id === hold.source_turn_id &&
        row.turn_kind === "final_review_update",
    );
    if (!heldAsr) return false;
    if (
      controlItem.status === "declined" ||
      controlItem.status === "closed_uncertain" ||
      controlItem.status === "closed_budget_exhausted" ||
      controlItem.status === "closed_depth_exhausted"
    ) {
      return true;
    }
    const existingFacts = new Set(hold.existing_fact_ids);
    const existingConstraints = new Set(hold.existing_constraint_ids);
    const newFacts = (session.decision_context?.reality_facts ?? []).filter(
      (row) => !existingFacts.has(row.fact_id),
    );
    const newConstraints = (session.decision_context?.constraints ?? []).filter(
      (row) => !existingConstraints.has(row.constraint_id),
    );
    if (newFacts.length + newConstraints.length === 0) return false;
    if (newFacts.some((row) => row.source_turn_id !== processingTurnId)) return false;
    if (newConstraints.some((row) => row.source_turn_id !== processingTurnId)) return false;
    return (
      newFacts.every((row) =>
        processingAsrWriteMatches(followUpAsr, {
          kind: "reality_fact",
          fact_roles: row.fact_roles,
          related_dir_ids: row.related_dir_ids,
        }),
      ) &&
      newConstraints.every((row) =>
        processingAsrWriteMatches(followUpAsr, {
          kind: "constraint",
          related_dir_ids: row.related_dir_ids,
        }),
      )
    );
  };

  const clarificationHoldCompleted = (session: POJUSessionState): boolean => {
    const hold = state.clarification_hold;
    if (!hold) return true;
    if (isActivePendingAnswerResolution(session.pending_answer_resolution)) return false;
    if (isActivePendingIntakeControl(session.pending_intake_control)) return false;
    if (session.decision_context?.context_id !== hold.context_id) return false;
    if ((session.decision_context?.version ?? 0) < hold.context_version) return false;
    if (hold.kind === "reexpression") return false;
    if (hold.kind === "pending_answer") {
      const heldAsr = (session.intake_answer_sources ?? []).find(
        (row) =>
          row.source_turn_id === hold.pending_source_turn_id &&
          row.turn_kind === "final_review_update",
      );
      if (!heldAsr) return false;
      const isHoldClarificationAsr = (row: AnswerSourceRecord): boolean =>
        row.turn_kind === "pending_clarification" &&
        row.source_turn_id !== hold.source_turn_id &&
        row.source_turn_id !== hold.pending_source_turn_id &&
        row.sent_question_id === hold.clarification_plan_id;
      const terminal = (session.pending_answer_resolution?.rejected_items ?? []).find(
        (row) =>
          row.item_id === hold.pending_item_id &&
          row.source_turn_id === hold.pending_source_turn_id,
      );
      if (terminal) {
        const terminalAsr = (session.intake_answer_sources ?? []).find(
          (row) =>
            isHoldClarificationAsr(row) &&
            row.source_turn_id === terminal.rejected_at_turn_id,
        );
        if (!terminalAsr) return false;
        return pendingAnswerItemCompleted(session, hold, terminal.rejected_at_turn_id);
      }
      const laterClarification = (session.intake_answer_sources ?? []).find((row) =>
        isHoldClarificationAsr(row),
      );
      if (!laterClarification) return false;
      return pendingAnswerItemCompleted(session, hold, laterClarification.source_turn_id);
    }
    return pendingControlItemCompleted(session, hold);
  };

  const clarificationHoldBlocks = (session: POJUSessionState): boolean => {
    if (!state.clarification_hold) return false;
    return !clarificationHoldCompleted(session);
  };

  const committedSessionOwnsClarificationHold = (
    session: POJUSessionState,
  ): boolean => {
    const hold = state.clarification_hold;
    if (!hold) return false;
    return (session.messages ?? []).some(
      (row) =>
        row.role === "user" &&
        !row.is_rejected &&
        row.client_id === hold.source_turn_id,
    );
  };

  const discardUncommittedClarificationHold = (
    session: POJUSessionState,
    operationId: number,
    sourceTurnId: string,
  ): void => {
    if (state.destroyed || state.persisting || state.update_open) return;
    if (state.operation_id !== operationId ||
        state.clarification_hold?.source_turn_id !== sourceTurnId) return;
    if (session.session_id !== state.session_id) return;
    if (committedSessionOwnsClarificationHold(session)) return;
    state.clarification_hold = holdBeforeUpdate;
    holdBeforeUpdate = null;
  };

  const currentSession = (session: POJUSessionState): POJUSessionState => {
    if (session.decision_understanding) return session;
    const now = nowIso();
    if (!Number.isFinite(Date.parse(now))) return session;
    return refreshDecisionUnderstanding(session, { now });
  };

  const buildFinalReview = (sessionInput: POJUSessionState): FinalReviewBuildResult => {
    if (state.destroyed) return fail("controller_destroyed", sessionInput);
    if (state.persisting) return fail("controller_busy", sessionInput);
    if (sessionInput.session_id !== state.session_id) {
      return fail("session_mismatch", sessionInput);
    }
    const session = currentSession(sessionInput);
    if (clarificationHoldBlocks(session)) {
      state.review = null;
      state.snapshot = null;
      return fail("pending_answer", session);
    }
    const blocked = reviewEligible(session, state.last_success && !state.update_open, nowMs());
    if (blocked) {
      state.review = null;
      state.snapshot = null;
      return fail(blocked, session);
    }
    const snapshot = authoritySnapshot(session);
    const releaseCompletedHold = () => {
      if (
        state.clarification_hold &&
        state.clarification_hold.kind !== "reexpression" &&
        clarificationHoldCompleted(session)
      ) {
        state.clarification_hold = null;
      }
    };
    if (state.confirm_consumed) {
      if (state.snapshot === snapshot && state.review) {
        const frozen = { ...cloneJson(state.review), confirmable: false };
        state.review = frozen;
        releaseCompletedHold();
        return { ok: true, review: cloneJson(frozen), session };
      }
      state.review_revision += 1;
      const frozenReview = {
        ...projectReview({
          session,
          revision: state.review_revision,
          operation_id: state.operation_id,
          instance_id: instanceId,
        }),
        confirmable: false,
      };
      state.review = cloneJson(frozenReview);
      state.snapshot = snapshot;
      releaseCompletedHold();
      return { ok: true, review: cloneJson(frozenReview), session };
    }
    if (state.snapshot === snapshot && state.review) {
      releaseCompletedHold();
      return { ok: true, review: cloneJson(state.review), session };
    }
    state.review_revision += 1;
    const review = projectReview({
      session,
      revision: state.review_revision,
      operation_id: state.operation_id,
      instance_id: instanceId,
    });
    state.review = cloneJson(review);
    state.snapshot = snapshot;
    releaseCompletedHold();
    return { ok: true, review: cloneJson(review), session };
  };

  const buildFinalReviewD1Authenticated = async (
    sessionInput: POJUSessionState,
  ): Promise<FinalReviewBuildResult> => {
    if (!d1Authenticated) return buildFinalReview(sessionInput);
    if (state.destroyed) return fail("controller_destroyed", sessionInput);
    if (state.persisting) return fail("controller_busy", sessionInput);
    if (sessionInput.session_id !== state.session_id) {
      return fail("session_mismatch", sessionInput);
    }
    const session = currentSession(sessionInput);
    if (clarificationHoldBlocks(session)) {
      state.review = null;
      state.snapshot = null;
      return fail("pending_answer", session);
    }
    const blocked = await reviewEligibleD1Authenticated(
      session,
      state.last_success && !state.update_open,
      nowIso(),
      nowMs(),
    );
    if (blocked) {
      state.review = null;
      state.snapshot = null;
      return fail(blocked, session);
    }
    const snapshot = authoritySnapshot(session);
    const releaseCompletedHold = () => {
      if (
        state.clarification_hold &&
        state.clarification_hold.kind !== "reexpression" &&
        clarificationHoldCompleted(session)
      ) {
        state.clarification_hold = null;
      }
    };
    if (state.confirm_consumed) {
      if (state.snapshot === snapshot && state.review) {
        const frozen = { ...cloneJson(state.review), confirmable: false };
        state.review = frozen;
        releaseCompletedHold();
        return { ok: true, review: cloneJson(frozen), session };
      }
      state.review_revision += 1;
      const frozenReview = {
        ...projectReview({
          session,
          revision: state.review_revision,
          operation_id: state.operation_id,
          instance_id: instanceId,
        }),
        confirmable: false,
      };
      state.review = cloneJson(frozenReview);
      state.snapshot = snapshot;
      releaseCompletedHold();
      return { ok: true, review: cloneJson(frozenReview), session };
    }
    if (state.snapshot === snapshot && state.review) {
      releaseCompletedHold();
      return { ok: true, review: cloneJson(state.review), session };
    }
    state.review_revision += 1;
    const review = projectReview({
      session,
      revision: state.review_revision,
      operation_id: state.operation_id,
      instance_id: instanceId,
    });
    state.review = cloneJson(review);
    state.snapshot = snapshot;
    releaseCompletedHold();
    return { ok: true, review: cloneJson(review), session };
  };

  const beginFinalReviewUpdate = (sessionInput: POJUSessionState): {
    ok: true;
    bound_review: FinalReviewProjection;
    operation_id: number;
    session: POJUSessionState;
  } | FinalReviewFailure => {
    if (state.destroyed) return fail("controller_destroyed", sessionInput);
    if (state.persisting) return fail("controller_busy", sessionInput);
    if (state.update_open) return fail("update_in_progress", sessionInput);
    if (sessionInput.session_id !== state.session_id) {
      return fail("session_mismatch", sessionInput);
    }
    const session = currentSession(sessionInput);
    if (state.confirm_consumed) {
      return fail("confirm_already_consumed", session);
    }
    const reexpressionHold =
      state.clarification_hold?.kind === "reexpression" ? state.clarification_hold : null;
    if (reexpressionHold) {
      if (isActivePendingAnswerResolution(session.pending_answer_resolution)) {
        return fail("pending_answer", session);
      }
      if (isActivePendingIntakeControl(session.pending_intake_control)) {
        return fail("pending_control", session);
      }
      if (session.decision_context?.context_id !== reexpressionHold.context_id) {
        return fail("stale_authority_snapshot", session);
      }
      if (authoritySnapshot(session) !== reexpressionHold.snapshot) {
        return fail("stale_authority_snapshot", session);
      }
      const blocked = d1Authenticated
        ? reviewEligibleD1Sync(session, state.last_success, nowMs())
        : reviewEligible(session, state.last_success, nowMs());
      if (blocked) return fail(blocked, session);
      holdBeforeUpdate = cloneJson(reexpressionHold);
      const boundReview = cloneJson(reexpressionHold.review);
      const snapshot = authoritySnapshot(session);
      state.operation_id += 1;
      state.update_open = true;
      state.review = { ...boundReview, confirmable: false };
      state.snapshot = snapshot;
      state.baseline = {
        operation_id: state.operation_id,
        review_id: boundReview.review_id,
        snapshot,
        review: boundReview,
        session: cloneJson(session),
      };
      return { ok: true, operation_id: state.operation_id, session, bound_review: cloneJson(boundReview) };
    }
    if (!state.review || !state.snapshot) {
      return fail("no_current_review", session);
    }
    if (clarificationHoldBlocks(session)) {
      return fail("pending_answer", session);
    }
    if (!state.review.confirmable) {
      return fail("review_not_confirmable", session);
    }
    const blocked = d1Authenticated
      ? reviewEligibleD1Sync(session, state.last_success, nowMs())
      : reviewEligible(session, state.last_success, nowMs());
    if (blocked) return fail(blocked, session);
    if (authoritySnapshot(session) !== state.snapshot) {
      return fail("stale_authority_snapshot", session);
    }
    holdBeforeUpdate = null;
    const boundReview = cloneJson(state.review);
    state.operation_id += 1;
    state.update_open = true;
    state.review = { ...boundReview, confirmable: false };
    state.baseline = {
      operation_id: state.operation_id,
      review_id: boundReview.review_id,
      snapshot: state.snapshot,
      review: boundReview,
      session: cloneJson(session),
    };
    return { ok: true, operation_id: state.operation_id, session, bound_review: cloneJson(boundReview) };
  };

  const completeFinalReviewUpdate = async (args: {
    session: POJUSessionState;
    statement: string;
    source_turn_id: string;
    locale: string;
    interpret: FinalReviewInterpret;
    operation_id: number;
  }): Promise<
    | {
        ok: true;
        status: "review_ready" | "collecting" | "needs_clarification" | "special_flow";
        session: POJUSessionState;
        review: FinalReviewProjection | null;
        reason?: string;
      }
    | FinalReviewFailure
  > => {
    if (state.destroyed) return fail("controller_destroyed", args.session);
    if (state.persisting) return fail("controller_busy", args.session);
    if (typeof args.operation_id !== "number") {
      return fail("missing_operation_id", args.session);
    }
    const operationId = args.operation_id;
    if (!state.baseline || state.baseline.operation_id !== operationId) {
      return fail("stale_update_operation", args.session);
    }
    if (operationId !== state.operation_id) {
      return fail("late_update_rejected", args.session);
    }
    const capturedBaseline = cloneJson(state.baseline);
    state.persisting = true;
    const stillOwns = (): boolean =>
      !state.destroyed &&
      operationId === state.operation_id &&
      state.baseline?.operation_id === operationId;
    try {
    let session = currentSession(args.session);
    const statement = args.statement.trim();
    if (!statement) {
      closeFailedUpdate(operationId);
      return fail("empty_statement", args.session);
    }
    if (session.session_id !== state.session_id) {
      closeFailedUpdate(operationId);
      return fail("session_mismatch", args.session);
    }
    const snapshotMismatch =
      dcAuthoritySnapshot(session) !== dcAuthoritySnapshot(capturedBaseline.session);
    if (snapshotMismatch && !d1Authenticated) {
      closeFailedUpdate(operationId);
      return fail("stale_authority_snapshot", args.session);
    }
    const appendIssue = legalAppendedUserMessage({
      baseline: capturedBaseline.session,
      session,
      source_turn_id: args.source_turn_id,
      statement,
    });
    if (appendIssue) {
      closeFailedUpdate(operationId);
      return fail(appendIssue, args.session);
    }
    if (
      (session.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === args.source_turn_id,
      ) ||
      (session.decision_context?.constraints ?? []).some(
        (row) => row.source_turn_id === args.source_turn_id,
      )
    ) {
      closeFailedUpdate(operationId);
      return fail("replay_rejected", args.session);
    }

    const latest = latestValidLightSpecialUserMessage(session);
    if (!latest || latest.id !== args.source_turn_id || latest.text !== statement) {
      closeFailedUpdate(operationId);
      return fail("current_message_unbound", args.session);
    }

    const flow = selectLightSpecialFlow({
      session,
      init_only: false,
      source_turn_id: args.source_turn_id,
    });
    if (flow !== "ordinary") {
      closeFailedUpdate(operationId);
      return {
        ok: true,
        status: "special_flow",
        session,
        review: null,
        reason: flow,
      };
    }

    const understanding = session.decision_understanding;
    if (!understanding) {
      closeFailedUpdate(operationId);
      return fail("understanding_missing", args.session);
    }
    const built = buildLightSpecialInterviewRequest({
      session,
      understanding,
      locale: args.locale,
      init_only: false,
      current_message: { id: args.source_turn_id, text: statement },
      d1_authenticated_final_review: d1Authenticated,
    });
    if (!built.ok) {
      closeFailedUpdate(operationId);
      return fail(`b2_${built.status}:${built.reason}`, args.session);
    }
    const reviewForRefs = capturedBaseline.review;
    if (!reviewForRefs || reviewForRefs.review_id !== capturedBaseline.review_id) {
      closeFailedUpdate(operationId);
      return fail("bound_review_missing", args.session);
    }
    const references = buildFinalReviewEditReferences({
      session: capturedBaseline.session,
      review: reviewForRefs,
      d1Authenticated,
    });
    const capturedInterpretInput = {
      request: cloneJson(built.request),
      session: cloneJson(session),
      statement,
      source_turn_id: args.source_turn_id,
      locale: args.locale,
      references: cloneJson(references),
    };
    const capturedRequest = cloneJson(built.request);
    const capturedBinding = cloneJson(built.binding);
    const capturedUnderstanding = cloneJson(understanding);
    let modelCall: { provider: string | null; model: string | null } | null = null;
    const lightOutput = await args.interpret(capturedInterpretInput, (provider, model) => {
      modelCall = { provider, model };
    });
    if (!stillOwns()) {
      return fail(state.destroyed ? "controller_destroyed" : "late_update_rejected", args.session);
    }
    const parsed = parseLightSpecialInterviewOutputForFinalReview(
      lightOutput,
      capturedRequest,
      capturedInterpretInput.session,
      capturedBinding,
      capturedUnderstanding,
      d1Capability,
    );
    if (!stillOwns()) {
      return fail(state.destroyed ? "controller_destroyed" : "late_update_rejected", args.session);
    }
    if (!parsed.ok) {
      closeFailedUpdate(operationId);
      return fail(`b2_parse_${parsed.status}:${parsed.reason}`, args.session);
    }
    if (snapshotMismatch && (parsed.output.answer?.classification ?? "") !== "correction") {
      closeFailedUpdate(operationId);
      return fail("stale_authority_snapshot", args.session);
    }

    const classification = parsed.output.answer?.classification ?? "invalid_input";
    if (classification === "goal_change" || classification === "insight_mismatch") {
      closeFailedUpdate(operationId);
      return {
        ok: true,
        status: "special_flow",
        session,
        review: null,
        reason: classification,
      };
    }
    if (classification === "off_topic" || classification === "invalid_input") {
      closeFailedUpdate(operationId);
      return fail(`update_${classification}`, args.session);
    }

    const draft = draftFromSpecialOutput(parsed.output);
    if (!draft) {
      closeFailedUpdate(operationId);
      return fail("missing_answer_draft", args.session);
    }

    if (statement.length > FACT_STATEMENT_MAX_CHARS) {
      enterClarificationHold(
        operationId,
        capturedBaseline.session,
        args.source_turn_id,
        args.session,
        capturedBaseline.review,
      );
      return {
        ok: true,
        status: "needs_clarification",
        session: args.session,
        review: null,
        reason: "source_statement_exceeds_fact_limit",
      };
    }

    let binding: FinalReviewUpdateBinding;
    if (classification === "correction") {
      const checked = validateCorrectionForReview({
        session,
        review: reviewForRefs,
        statement,
        source_turn_id: args.source_turn_id,
        parsed: parsed.output,
        d1Capability,
      });
      if (!checked.ok) {
        closeFailedUpdate(operationId);
        return fail(checked.reason, args.session);
      }
      if (snapshotMismatch) {
        closeFailedUpdate(operationId);
        return fail("stale_authority_snapshot", args.session);
      }
      const match = ROLE_CODE_RE.exec(checked.role_code)!;
      const ddrs = resolveDdrIdsForDir(
        match[1]!,
        session.decision_blueprint ?? null,
      );
      binding = {
        review_id: reviewForRefs.review_id,
        review_revision: reviewForRefs.review_revision,
        context_id: session.decision_context!.context_id,
        context_version: session.decision_context!.version,
        blueprint_version: session.decision_blueprint!.blueprint_version,
        operation: "correction",
        target_fact_id: checked.target_fact_id,
        target_need_id: null,
        authorization_source: {
          kind: "correction_target",
          source_turn_id:
            session.decision_context?.reality_facts.find(
              (row) => row.fact_id === checked.target_fact_id,
            )?.source_turn_id ?? null,
          role_codes: [checked.role_code],
          dir_ids: [match[1]!],
          ddr_ids: ddrs,
        },
        role_bindings: [
          {
            role_code: checked.role_code,
            kind: "correction_target",
            source_turn_id:
              session.decision_context?.reality_facts.find(
                (row) => row.fact_id === checked.target_fact_id,
              )?.source_turn_id ?? null,
            need_id: null,
            dir_id: match[1]!,
            ddr_ids: ddrs,
            target_fact_id: checked.target_fact_id,
          },
        ],
      };
    } else {
      if (
        (classification === "unknown" || classification === "declined") &&
        draft.extracted_items.length === 0
      ) {
        closeFailedUpdate(operationId);
        return fail("boundary_requires_explicit_target", args.session);
      }
      const authorized = authorizeSupplementTargets({
        session: capturedBaseline.session,
        review: reviewForRefs,
        references,
        draft,
        d1Authenticated,
      });
      if (!authorized.ok) {
        enterClarificationHold(
          operationId,
          capturedBaseline.session,
          args.source_turn_id,
          args.session,
          capturedBaseline.review,
        );
        return {
          ok: true,
          status: "needs_clarification",
          session: args.session,
          review: null,
          reason: authorized.reason,
        };
      }
      binding = {
        review_id: reviewForRefs.review_id,
        review_revision: reviewForRefs.review_revision,
        context_id: session.decision_context!.context_id,
        context_version: session.decision_context!.version,
        blueprint_version: session.decision_blueprint!.blueprint_version,
        operation: "supplement",
        target_fact_id: null,
        target_need_id: authorized.need_id,
        authorization_source: {
          kind: authorized.source_kind,
          source_turn_id: authorized.source_turn_id,
          need_id: authorized.need_id,
          role_codes: authorized.role_codes,
          dir_ids: authorized.dir_ids,
          ddr_ids: authorized.ddr_ids,
        },
        role_bindings: authorized.role_bindings,
      };
    }

    const record: AnswerSourceRecord = {
      source_turn_id: args.source_turn_id,
      raw_user_statement: statement,
      sent_question_id: "",
      sent_question_text: "",
      authorized_need_ids: binding.target_need_id ? [binding.target_need_id] : [],
      authorized_dir_ids: [...binding.authorization_source.dir_ids],
      authorized_ddr_ids: [...binding.authorization_source.ddr_ids],
      authorized_role_codes: [...binding.authorization_source.role_codes],
      turn_kind: "final_review_update",
      final_review_update: binding,
      received_at: nowIso(),
    };
    session = appendDedicatedAsr(session, record);
    const event = answerEventFromFinalReviewDraft({
      session,
      statement,
      source_turn_id: args.source_turn_id,
      draft,
      source_record: record,
      model_call: modelCall,
      d1Capability,
    });
    session = recordAnswerInterpretation(session, args.source_turn_id, event, nowIso());

    if (classification === "correction") {
      const links = event.proposed_writes
        .filter((row) => row.kind === "reality_fact")
        .flatMap((row) => row.corrects_fact_ids ?? []);
      if (
        links.length !== 1 ||
        links[0] !== binding.target_fact_id
      ) {
        closeFailedUpdate(operationId);
        return fail("correction_link_mismatch", args.session);
      }
    }

    const unresolved = continuableUnresolvedItems(event.unresolved_items);
    const hasUnresolvedAspects =
      event.unresolved_aspects.length > 0 ||
      event.control_items.some((row) => row.kind === "unresolved_aspect");
    if (
      event.classification === "invalid_input" ||
      (event.proposed_writes.length === 0 &&
        unresolved.length === 0 &&
        !hasUnresolvedAspects)
    ) {
      closeFailedUpdate(operationId);
      const reason =
        event.notes.find((note) => note.startsWith("missing_")) ??
        event.notes[0] ??
        "no_authorized_write";
      return fail(reason, args.session);
    }

    const attachPendingFromEvent = (current: POJUSessionState): POJUSessionState => {
      const pending = pendingFromAnswerEvent({
        session: current,
        event,
        statement,
        now: nowIso(),
      });
      if (!pending) return current;
      return withPendingAnswerResolution(current, {
        ...pending,
        authorized_role_codes:
          pending.authorized_role_codes.length > 0
            ? pending.authorized_role_codes
            : [...record.authorized_role_codes],
        authorized_dir_ids:
          pending.authorized_dir_ids.length > 0
            ? pending.authorized_dir_ids
            : [...record.authorized_dir_ids],
        final_review_c_bind: {
          source_turn_id: record.source_turn_id,
          raw_user_statement: record.raw_user_statement,
          review_id: binding.review_id,
          context_id: binding.context_id,
          context_version: binding.context_version,
          role_bindings: (binding.role_bindings ?? []).map((row) => ({
            role_code: row.role_code,
            dir_id: row.dir_id,
          })),
          final_review_update: cloneJson(binding),
        },
      });
    };

    if (unresolved.length > 0 && event.proposed_writes.length === 0) {
      session = attachPendingFromEvent(session);
      if (hasUnresolvedAspects) {
        session = attachIntakeControlFromEvent(session, event, statement, nowIso());
      }
      enterClarificationHold(
        operationId,
        capturedBaseline.session,
        args.source_turn_id,
        session,
        capturedBaseline.review,
      );
      return {
        ok: true,
        status: "needs_clarification",
        session,
        review: null,
        reason: "unresolved_supplement",
      };
    }
    if (hasUnresolvedAspects && event.proposed_writes.length === 0) {
      session = attachIntakeControlFromEvent(session, event, statement, nowIso());
      enterClarificationHold(
        operationId,
        capturedBaseline.session,
        args.source_turn_id,
        session,
        capturedBaseline.review,
      );
      return {
        ok: true,
        status: "needs_clarification",
        session,
        review: null,
        reason: "unresolved_supplement",
      };
    }

    const applied = await applyEvent(session, event, {
      now: nowIso(),
    });
    if (!stillOwns()) {
      return fail(state.destroyed ? "controller_destroyed" : "late_update_rejected", args.session);
    }
    if (!applied.applied) {
      closeFailedUpdate(operationId);
      return fail(applied.skipped_reason ?? "write_not_applied", args.session);
    }

    let working = applied.session;
    if (
      isMaterialDcWrite({
        fact_ids_written: applied.fact_ids_written,
        constraint_ids_written: applied.constraint_ids_written,
        session: working,
        answer: { classification: event.classification },
      }) &&
      working.decision_understanding
    ) {
      working = {
        ...working,
        decision_understanding: {
          ...working.decision_understanding,
          budget: bumpCoreAfterMaterialWrite(working.decision_understanding.budget, {
            source_turn_id: args.source_turn_id,
            answer_event_id: event.event_id,
          }),
        },
      };
    }
    if (unresolved.length > 0) {
      working = attachPendingFromEvent(working);
    }
    if (hasUnresolvedAspects) {
      working = attachIntakeControlFromEvent(working, event, statement, nowIso());
    }

    const expectedWorking = cloneJson(working);
    const key = `dc_final_review:${working.session_id}:${args.source_turn_id}`;
    const expectedVersion = capturedBaseline.session.decision_context?.version;
    const expectedContextId = capturedBaseline.session.decision_context?.context_id;
    if (
      expectedVersion == null ||
      !expectedContextId ||
      args.session.decision_context?.version !== expectedVersion
    ) {
      closeFailedUpdate(operationId);
      return fail("stale_persist_version", args.session);
    }
    let persistResult: {
      session: POJUSessionState;
      committed: boolean;
      error?: string;
    };
    try {
      persistResult = await enqueuePersist(async () => {
        if (state.destroyed) {
          return {
            session: args.session,
            committed: false,
            error: "controller_destroyed",
          };
        }
        if (operationId !== state.operation_id) {
          return {
            session: args.session,
            committed: false,
            error: "late_update_rejected",
          };
        }
        if (capturedBaseline.session.decision_context?.version !== expectedVersion) {
          return {
            session: args.session,
            committed: false,
            error: "stale_persist_version",
          };
        }
        return await input.persist(capturedBaseline.session, working, key, {
          context_id: expectedContextId,
          context_version: expectedVersion,
          session_revision: capturedBaseline.session.session_revision,
        });
      });
    } catch {
      closeFailedUpdate(operationId);
      return fail("persist_threw", args.session);
    }
    if (!stillOwns() || state.destroyed) {
      if (operationId === state.operation_id) closeFailedUpdate(operationId);
      return fail(state.destroyed ? "controller_destroyed" : "late_update_rejected", args.session);
    }
    if (!persistResult.committed) {
      closeFailedUpdate(operationId);
      return fail(persistResult.error ?? "persist_failed", args.session);
    }
    const persisted = persistResult.session;
    if (
      !persistResultMatchesWorking({
        working: expectedWorking,
        persisted,
        source_turn_id: args.source_turn_id,
        expected_context_id: expectedContextId,
        session_id: state.session_id,
      })
    ) {
      closeFailedUpdate(operationId);
      return fail("persist_result_incomplete", args.session);
    }

    session = refreshDecisionUnderstanding(persisted, { now: nowIso() });
    state.update_open = false;
    state.persisting = false;
    state.baseline = null;
    if (
      unresolved.length > 0 ||
      hasUnresolvedAspects ||
      isActivePendingAnswerResolution(session.pending_answer_resolution) ||
      isActivePendingIntakeControl(session.pending_intake_control)
    ) {
      enterClarificationHold(
        operationId,
        capturedBaseline.session,
        args.source_turn_id,
        session,
        capturedBaseline.review,
      );
      return {
        ok: true,
        status: "needs_clarification",
        session,
        review: null,
        reason: "unresolved_supplement",
      };
    }
    if (
      state.clarification_hold?.kind === "reexpression" &&
      args.source_turn_id !== state.clarification_hold.source_turn_id
    ) {
      state.clarification_hold = null;
    }
    const eligible = d1Authenticated
      ? await reviewEligibleD1Authenticated(session, true, nowIso(), nowMs())
      : reviewEligible(session, true, nowMs());
    if (eligible) {
      state.last_success = d1Authenticated
        ? await d1ReadinessStillAuthorizes(session, nowIso())
        : sessionReadyForFinalConfirm(session);
      state.review = null;
      state.snapshot = null;
      return {
        ok: true,
        status: eligible.startsWith("pending") || eligible.startsWith("protection")
          ? "special_flow"
          : "collecting",
        session,
        review: null,
        reason: eligible,
      };
    }
    state.last_success = true;
    const rebuilt = d1Authenticated
      ? await buildFinalReviewD1Authenticated(session)
      : buildFinalReview(session);
    if (!rebuilt.ok) {
      return {
        ok: true,
        status: "collecting",
        session,
        review: null,
        reason: rebuilt.reason,
      };
    }
    return {
      ok: true,
      status: "review_ready",
      session: rebuilt.session,
      review: rebuilt.review,
    };
    } catch {
      if (state.destroyed) {
        return fail("controller_destroyed", args.session);
      }
      if (stillOwns()) closeFailedUpdate(operationId);
      return fail("update_threw", args.session);
    }
  };

  const confirmCurrentFinalReview = async (args: {
    event: unknown;
    loadSession: () => POJUSessionState | Promise<POJUSessionState>;
  }): Promise<
    | { ok: true; handoff: FinalReviewHandoff; session: POJUSessionState }
    | FinalReviewFailure
  > => {
    const loaded = await args.loadSession();
    if (state.destroyed) return fail("controller_destroyed", loaded);
    if (state.persisting) return fail("controller_busy", loaded);
    if (state.update_open) return fail("update_in_progress", loaded);
    if (state.confirm_consumed) return fail("confirm_already_consumed", loaded);
    if (state.clarification_hold) {
      return fail("pending_answer", loaded);
    }
    if (!state.review || !state.snapshot) return fail("no_current_review", loaded);
    if (!state.last_success) return fail("operation_incomplete", loaded);
    const event = args.event;
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      return fail("confirm_event_invalid", loaded);
    }
    const typed = event as Record<string, unknown>;
    if (typed.type !== "confirm_and_generate_report") {
      return fail("confirm_event_type_invalid", loaded);
    }
    if (
      typed.session_id !== state.session_id ||
      typed.review_id !== state.review.review_id ||
      typed.review_revision !== state.review.review_revision
    ) {
      return fail("confirm_event_binding_mismatch", loaded);
    }
    const session = currentSession(loaded);
    if (session.session_id !== state.session_id) {
      return fail("session_mismatch", session);
    }
    const blocked = d1Authenticated
      ? await reviewEligibleD1Authenticated(session, state.last_success, nowIso(), nowMs())
      : reviewEligible(session, state.last_success, nowMs());
    if (blocked) return fail(blocked, session);
    const snapshot = authoritySnapshot(session);
    if (snapshot !== state.snapshot) return fail("authority_snapshot_mismatch", session);
    if (
      session.decision_context?.context_id !== state.review.context_id ||
      session.decision_context.version !== state.review.context_version ||
      session.decision_blueprint?.blueprint_id !== state.review.blueprint_id ||
      session.decision_blueprint?.blueprint_version !== state.review.blueprint_version ||
      session.decision_blueprint?.session_id !== session.session_id ||
      session.decision_blueprint?.context_id !== session.decision_context.context_id ||
      session.decision_understanding?.understanding_id !== state.review.understanding_id
    ) {
      return fail("review_identity_mismatch", session);
    }
    state.confirm_consumed = true;
    state.review = { ...cloneJson(state.review), confirmable: false };
    return {
      ok: true,
      handoff: {
        outcome: "confirmed_for_handoff",
        session_id: session.session_id,
        review_id: state.review.review_id,
        review_revision: state.review.review_revision,
        context_id: state.review.context_id,
        context_version: state.review.context_version,
        blueprint_version: state.review.blueprint_version,
        understanding_id: state.review.understanding_id,
      },
      session,
    };
  };

  return {
    buildFinalReview,
    buildFinalReviewD1Authenticated,
    beginFinalReviewUpdate,
    completeFinalReviewUpdate,
    confirmCurrentFinalReview,
    currentReview: () => (state.review ? cloneJson(state.review) : null),
    discardUncommittedClarificationHold,
    // Only round-trip through the authenticated Preview checkpoint.
    exportIdleState() {
      if (state.persisting || state.update_open || state.destroyed || state.confirm_consumed)
        throw new Error("review_not_checkpointable");
      return cloneJson(state);
    },
    restoreIdleState(saved: ControllerState) {
      if (state.review || saved.session_id !== input.session_id || saved.persisting ||
          saved.update_open || saved.destroyed || saved.confirm_consumed)
        throw new Error("review_invalid_checkpoint");
      Object.assign(state, cloneJson(saved));
    },
    destroy: () => {
      state.destroyed = true;
      state.review = null;
      state.snapshot = null;
      state.confirm_consumed = false;
      state.clarification_hold = null;
      state.update_open = false;
      state.baseline = null;
      state.persisting = false;
    },
    ordinaryAnswerEventFromModelDraft: answerEventFromModelDraft,
  };
}

export function isFinalReviewConfirmEvent(
  value: unknown,
): value is FinalReviewConfirmEvent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return (
    row.type === "confirm_and_generate_report" &&
    typeof row.session_id === "string" &&
    typeof row.review_id === "string" &&
    typeof row.review_revision === "number"
  );
}
