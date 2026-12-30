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
  correctableFinalReviewFactIds,
  correctableFinalReviewPriorAnswers,
  correctablePriorAnswers,
  extractGroundedProposedDecisionTarget,
  locateSourceQuote,
  type CFinalReviewD1Capability,
} from "./answer-interpretation";
import {
  compactLightInterviewCatalogRoleMapping,
  parseLightInterviewVolunteeredEvidence,
  d1CorrectableFactIds,
  d1CorrectablePriorAnswers,
  findValidatedVolunteeredBinding,
  validateLightInterviewD1CorrectionInheritance,
} from "./light-interview-evidence";
import {
  CONFLICT_CLARIFICATION_INTENT_CERTAINTIES,
  CONFLICT_CLARIFICATION_RESOLUTIONS,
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
  lightInterviewPublicClassificationGuidance,
  lightInterviewPublicOutputStructureLines,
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
  PENDING_ANSWER_RESOLUTIONS,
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
  PENDING_CONTROL_INTENT_CERTAINTIES,
  PENDING_CONTROL_RESOLUTIONS,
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

export function createCFinalReviewD1Capability(): CFinalReviewD1Capability {
  return {
    priorAnswers: d1CorrectablePriorAnswers,
    factIds: d1CorrectableFactIds,
    factHasValidatedSource: ({ session, factId, dirId, role }) => {
      const fact = (session.decision_context?.reality_facts ?? []).find(
        (row) => row.fact_id === factId,
      );
      if (!fact) return false;
      if (
        findValidatedVolunteeredBinding({
          session,
          source_turn_id: fact.source_turn_id ?? "",
          dir_id: dirId,
          role,
          statement: fact.statement,
          fact,
        })
      ) {
        return true;
      }
      return validateLightInterviewD1CorrectionInheritance({
        session,
        fact,
        dir_id: dirId,
        role,
      }).ok;
    },
  };
}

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
  current_message_id: string | null;
  current_message_text: string;
  sent_plan_id: string | null;
  context_id: string | null;
  context_version: number | null;
  blueprint_version: number | null;
  flow_mode: LightSpecialFlowMode;
  special_target: string | null;
  proposal_revision: number | null;
  proposal_origin_item_id: string | null;
  pending_control_phase: string | null;
  pending_answer_source_turn_id: string | null;
  conflict_authorized_fact_ids: string[] | null;
};

export type LightSpecialOpeningStash = {
  session_id: string;
  rejected_turn_ids: string[];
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
  /** Derived from the bound response, never an input flag or a fact. */
  opening_direct_choices?: true;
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
      reason:
        | "locked"
        | "expired"
        | "terminated"
        | "already_processed"
        | "existing_dc"
        | "dedicated_active";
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
const DEDICATED_UNSUPPORTED_CLASSIFICATIONS = new Set<string>([
  "correction",
  "contradiction",
  "goal_change",
]);
const PENDING_ANSWER_EXPLICIT_BINDS = new Set<string>([
  "select_role",
  "explicit",
  "confirm_constraint",
  "definition_as_fact",
]);
const PENDING_ANSWER_ANY_BINDS = new Set<string>([
  "select_role",
  "explicit",
  "estimated",
  "confirm_constraint",
  "keep_estimate",
  "definition_as_fact",
]);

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
): {
  target: string | null;
  revision: number | null;
  origin: string | null;
  phase: string | null;
  pending_answer_source_turn_id: string | null;
  conflict_authorized_fact_ids: string[] | null;
} {
  if (flow === "conflict_clarification") {
    const target = resolveAwaitingConflictClarificationTarget(session);
    return {
      target: target?.conflict_id ?? null,
      revision: null,
      origin: null,
      phase: null,
      pending_answer_source_turn_id: null,
      conflict_authorized_fact_ids: target ? [...target.fact_ids] : null,
    };
  }
  if (flow === "pending_answer") {
    const item = resolveAwaitingPendingAnswerItem(session);
    return {
      target: item?.item_id ?? null,
      revision: null,
      origin: null,
      phase: null,
      pending_answer_source_turn_id: item?.source_turn_id ?? null,
      conflict_authorized_fact_ids: null,
    };
  }
  if (flow === "pending_control") {
    const context = buildPendingControlContextPayload(session);
    return {
      target: context?.item_id ?? null,
      revision: context?.proposal_revision ?? null,
      origin: context?.proposal_origin_item_id ?? null,
      phase: context?.phase ?? null,
      pending_answer_source_turn_id: null,
      conflict_authorized_fact_ids: null,
    };
  }
  return {
    target: null,
    revision: null,
    origin: null,
    phase: null,
    pending_answer_source_turn_id: null,
    conflict_authorized_fact_ids: null,
  };
}

export function latestValidLightSpecialUserMessage(
  session: POJUSessionState,
): { id: string | null; text: string } | null {
  const messages = session.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message || message.role !== "user" || message.is_rejected) continue;
    return {
      id: typeof message.client_id === "string" ? message.client_id : null,
      text: String(message.content ?? ""),
    };
  }
  return null;
}

function sameFactIdSet(
  left: readonly string[] | null,
  right: readonly string[] | null,
): boolean {
  if (left == null && right == null) return true;
  if (left == null || right == null) return false;
  if (left.length !== right.length) return false;
  const expected = new Set(left);
  return right.every((id) => expected.has(id)) && expected.size === new Set(right).size;
}

function verifyLightSpecialCurrentInput(input: {
  session: POJUSessionState;
  understanding: UnderstandingState;
  current_message: { id: string | null; text: string };
}): LightInterviewFailure | null {
  const latest = latestValidLightSpecialUserMessage(input.session);
  if (!latest) return fail("rejected", "stale_current_message");
  if (latest.id !== input.current_message.id) {
    return fail("rejected", "stale_current_message");
  }
  if (latest.text !== input.current_message.text) {
    return fail("rejected", "stale_current_text");
  }
  const sessionPlan =
    input.session.decision_understanding?.last_sent_question?.plan_id ?? null;
  const understandingPlan = input.understanding.last_sent_question?.plan_id ?? null;
  if (sessionPlan !== understandingPlan) {
    return fail("rejected", "stale_understanding_plan");
  }
  return null;
}

export function captureLightSpecialBinding(input: {
  session: POJUSessionState;
  understanding: UnderstandingState;
  source_turn_id: string | null;
  flow: LightSpecialFlowMode;
  current_message?: { id: string | null; text: string };
}): LightSpecialBindingSnapshot {
  void input.understanding;
  const special = specialTargetOf(input.session, input.flow);
  const latest = latestValidLightSpecialUserMessage(input.session);
  return {
    session_id: input.session.session_id,
    source_turn_id: input.source_turn_id,
    current_message_id: latest?.id ?? input.current_message?.id ?? null,
    current_message_text: latest?.text ?? input.current_message?.text ?? "",
    sent_plan_id:
      input.session.decision_understanding?.last_sent_question?.plan_id ?? null,
    context_id: input.session.decision_context?.context_id ?? null,
    context_version: input.session.decision_context?.version ?? null,
    blueprint_version: input.session.decision_blueprint?.blueprint_version ?? null,
    flow_mode: input.flow,
    special_target: special.target,
    proposal_revision: special.revision,
    proposal_origin_item_id: special.origin,
    pending_control_phase: special.phase,
    pending_answer_source_turn_id: special.pending_answer_source_turn_id,
    conflict_authorized_fact_ids: special.conflict_authorized_fact_ids,
  };
}

export function verifyLightSpecialBinding(input: {
  binding: LightSpecialBindingSnapshot;
  session: POJUSessionState;
  understanding: UnderstandingState;
  source_turn_id: string | null;
  current_message: { id: string | null; text: string };
  init_only: boolean;
}): LightInterviewFailure | null {
  const currentInput = verifyLightSpecialCurrentInput({
    session: input.session,
    understanding: input.understanding,
    current_message: input.current_message,
  });
  if (currentInput) return currentInput;
  if (input.binding.current_message_id !== input.current_message.id) {
    return fail("rejected", "stale_current_message");
  }
  if (input.binding.current_message_text !== input.current_message.text) {
    return fail("rejected", "stale_current_text");
  }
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
    current_message: input.current_message,
  });
  if (current.session_id !== input.binding.session_id) {
    return fail("rejected", "stale_session");
  }
  if (current.source_turn_id !== input.binding.source_turn_id) {
    return fail("rejected", "stale_turn");
  }
  if (current.current_message_id !== input.binding.current_message_id) {
    return fail("rejected", "stale_current_message");
  }
  if (current.current_message_text !== input.binding.current_message_text) {
    return fail("rejected", "stale_current_text");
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
  if (current.proposal_origin_item_id !== input.binding.proposal_origin_item_id) {
    return fail("rejected", "stale_proposal_origin");
  }
  if (current.pending_control_phase !== input.binding.pending_control_phase) {
    return fail("rejected", "stale_pending_control_phase");
  }
  if (
    current.pending_answer_source_turn_id !==
    input.binding.pending_answer_source_turn_id
  ) {
    return fail("rejected", "stale_pending_source_turn");
  }
  if (
    !sameFactIdSet(
      current.conflict_authorized_fact_ids,
      input.binding.conflict_authorized_fact_ids,
    )
  ) {
    return fail("rejected", "stale_conflict_facts");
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
  d1VolunteeredCorrection?: boolean;
  d1Capability?: CFinalReviewD1Capability | null;
}): LightSpecialCorrectablePrior[] {
  const turnId = input.sourceTurnId ?? "";
  const priors = input.d1Capability
    ? correctableFinalReviewPriorAnswers(input.session, turnId, input.d1Capability)
    : input.d1VolunteeredCorrection
      ? d1CorrectablePriorAnswers(input.session, turnId)
      : correctablePriorAnswers(input.session, turnId);
  return priors.map((row) => ({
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
  modelLed = false,
): string {
  const pendingAnswerResolutions = PENDING_ANSWER_RESOLUTIONS.join(",");
  const pendingControlResolutions = PENDING_CONTROL_RESOLUTIONS.join(",");
  const pendingControlCertainties = PENDING_CONTROL_INTENT_CERTAINTIES.join(",");
  const conflictResolutions = CONFLICT_CLARIFICATION_RESOLUTIONS.join(",");
  const conflictCertainties = CONFLICT_CLARIFICATION_INTENT_CERTAINTIES.join(",");
  const conversational = flow === "opening" || flow === "ordinary";
  const structure = lightInterviewPublicOutputStructureLines(true, conversational, modelLed && flow === "ordinary");
  const base = [
    "You help the user clarify the decision they face, the result they want, and the information still needed for a reliable judgment.",
    "Read the complete effective conversation and understand what is new this turn. Do not repeat questions about information that is already clear. Distinguish user statements, estimates, unconfirmed items, and unknowns.",
    "Independently decide the next most useful thing to learn only on an ordinary interview turn. Investigate only when it may affect the decision judgment, practical feasibility, or an important report conclusion.",
    "First consider this turn's answer and any volunteered evidence already in the conversation. Ask a next question only when a real remaining report gap still exists after that information. Do not ask a catalog need that is structurally eligible but is not a current remaining gap.",
    "Do not make the user's final decision. Do not generate a report. Do not analyze a birth chart. Do not treat prior assistant guesses as user facts. Do not display internal rules, fields, or investigation workflow.",
    "Quotes used as evidence must be copied from the current user message. Keep facts and constraints as separate identities. Do not invent goals, options, or facts from keyword lists.",
    "Read the whole conversation and judge this turn by meaning. Short wording, spelling mistakes, hesitation, or mixed languages are not invalid by themselves. If the user still gives substantial decision information, understand the valid content first.",
    lightInterviewPublicClassificationGuidance(),
    ...structure,
    `All displayed prose, answer choices and clarification questions use the current website language. Preserve verbatim source quotes. Website language: ${language}.`,
  ];
  if (conversational) {
    base.push(
      "acknowledgment: one short, warm observation connecting this user's actual circumstances or latest answer to the choice. No generic thanks, recap, questions, requests or previews. Only next.question asks anything: one focused, answerable question in the user's language.",
      "Establish the decision and desired outcome first. Extract volunteered_evidence for clear goals, options and applicable details even on opening; preserve qualifiers. Never infer a ranking, confirmation or certainty. Choose the next material gap after those facts.",
      "Give three distinct, specific, immediately usable first-person answers. Each complete_answer MUST fully answer next.question on its own, including any requested order, conditions or limit. Imagine the user submitted it unchanged. If you would call it vague or need to ask the same thing again, rewrite it now. No 'other', promises to elaborate, blanks or instructions. Before sending, check each value would be sufficient as-is. Narrow the question if necessary.",
    );
  }
  if (flow === "opening") {
    base.push(
      "Prefer a remaining need not covered by your volunteered_evidence. Background can be relevant without answering the question. Only ask for a distinct missing detail if it changes the comparison; explain that gap in next.reason. Never ask for a fact already supplied or offer the user's existing statement as a new answer.",
      "If your proposed need also has volunteered evidence, explain precisely what is still missing in next.reason. For broad aims ask only for a new success criterion, never repeat the stated aim. Prefer a different material gap when the aim is clear. If coverage is ambiguous you may include one alternative:{next:{need_id,question,reason},suggestions:[{label,complete_answer} x3]} on a different remaining material gap. Keep the acknowledgment independent. Only one question will be shown.",
      "This is the opening turn. answer and intake_protection stay null. next may select one eligible need when a formal question is required.",
      "When a formal question is needed, choose one real need_id from inquiry.catalog where formal_selection_eligible is true. Do not ask when inquiry.can_ask is false. When inquiry.must_ask is true, a formal question is required.",
      'Also return opening: {disposition, evidence_summary}. disposition is usable, off_topic, or unusable. usable means the opening is a real decision question or usable decision context. off_topic means the message is unrelated to any decision. unusable means noise that cannot form an opening. Do not invent a second model pass.',
    );
    return base.join("\n");
  }
  if (flow === "ordinary") {
    if (modelLed) base.push(
      "You own one conversation. Consider every applicable report requirement, including information offered outside the last question. In answer.changes use last_question.role_codes for direct facts and the catalog's v1/dir/<dir_id>/role/<fact_role> for additional ones. Same evidence once only. Soft limits stay soft. Do not turn internal role or binding uncertainty into a question.",
      "A partial answer can be meaningful. When a missing detail would change the decision, ask for it in next even across directions. Only unresolved meaning within this message needs an aspect clarification. In that case use next:null, ONE standalone question in answer.unresolved_aspects and its three complete answers in suggestions. Do not ask a second question. Do not guess a side. If sufficient for review, next:null.",
    );
    base.push(
      modelLed
        ? "last_question.matches_option is a direct answer. Interpret it at the scope asked, preserving conditions. Further useful detail is a new question, not a failure by the user. Assess edited choices in full."
        : "last_question.matches_option means the user supplied one of your offered answers verbatim. Assess it at the scope actually asked. Quote the full answer including conditions. Do not call it vague merely because further detail might help. Use next for another applicable missing need. Preserve every genuinely unresolved requirement in unresolved_aspects as a concise standalone follow-up question in the user language. Ask for the missing detail without blame. Keep genuine ambiguity, estimates, unknowns, refusal and conflicts intact. Write any clarification notes in the conversation language.",
      "Choose next from material_gaps AFTER accounting for all facts in this answer. Skip already answered needs and aliases. Evidence for a role is not always a complete answer. If a partial_answer provides reliable facts but leaves a material detail of this exact question open, you may select that same need for a distinct follow-up, stating the missing detail and its impact in next.reason. Do not repeat the question or reopen a complete answer. Prioritize an unclear decision or desired outcome. If this answer may close the proposed need, one optional extra root key is allowed, alternative: {next:{need_id,question,reason},suggestions:[{label,complete_answer} x3]} for a different remaining relevant gap. Same rules, one self-contained question, three direct answers. Only one set can be shown. Keep acknowledgment independent of either question.",
      ...(modelLed ? [] : ["If unresolved_aspects contains a follow-up question, add clarification:{aspect,suggestions} at the root. Copy the first question exactly into aspect. Supply three distinct {label,complete_answer} replies directly answering that question only. Never mix them with the normal next question's suggestions."]),
      "This is an ordinary answer turn. Classify the current message. You may identify a uniquely bindable correction, a contradiction, or a goal change.",
      "A correction returns classification correction, intake_protection valid_correction, exactly one current-message replacement fact, and correction: {target_fact_id, role_code} taken from correctable_prior_answers. Do not batch-correct by role. Do not withdraw without a replacement fact. Do not overwrite a constraint directly.",
      modelLed
        ? "When two parts of this message disagree with no explicit replacement, ask one neutral clarification (under 200 characters) in unresolved_aspects. Extract only independent facts. Use vague_answer with valid_uncertain and changes:[] when nothing else is safe."
        : "Treat edited choices as new input. Compare the whole current message, not just its first or last clause. If statements within it disagree and the user has not clearly replaced one, ask which applies. Put the conflict in unresolved_aspects and clarification, not in changes. Use vague_answer with valid_uncertain and changes:[] if nothing else is safe. For partial_answer only extract independent facts using unique contiguous verbatim quotes, never merge, repair punctuation, or pick a side.",
      modelLed
        ? "For a contradiction with an earlier fact, retain both statements. Do not resolve it. Quote only the new evidence in changes. Use the same three answers at root and in clarification:{aspect,suggestions} with one short neutral question asking which statement applies, and three distinct complete replies (one per alternative and uncertainty). The verified statements will be displayed with it. Use next:null."
        : "A contradiction keeps both statements. Do not choose which fact is true. Do not resolve a conflict on this turn.",
      "A goal change returns classification goal_change. Put the exact current-message span of the proposed new decision target in goal_change_target_quote, or null when no reliable target can be isolated. A proposal does not change the formal goal.",
      modelLed
        ? "Choose next from eligible material_gaps only when inquiry.can_ask. A clarification replaces the ordinary question this turn. Omit the ordinary question if the applicable report needs are satisfied. No suggestions unrelated to the presented question."
        : "When a formal question is needed, choose one real need_id from inquiry.catalog where formal_selection_eligible is true. Do not ask when inquiry.can_ask is false. When inquiry.must_ask is true, a formal question is required unless protection makes the reply invalid.",
      "A new topic revision proposal is unsupported on this light path. Return only {\"unsupported\":{\"reason\":\"topic_change\"}}. Do not invent a topic_hypothesis. Confirming an already queued topic proposal happens only on a dedicated pending-control turn.",
    );
    return base.join("\n");
  }
  base.push(
    "A dedicated clarification flow is active. Solve only the current special context. Do not reopen a full need audit. Do not emit invented need judgments or an extra formal question.",
    "While the dedicated plan is still active, next must be null and need_opinions must be []. Do not hide a second formal question in the reply text.",
    "Invalid replies must not resolve the pending item, write facts, or advance the target. invalid_off_topic and invalid_unusable must not carry pending_answer_resolution, pending_control_resolution, conflict_clarification_resolution, or goal_change_target_quote.",
    "valid_skip must not bind a pending answer, confirm or revise a pending target, or select a conflict fact. unknown, declined, and vague_answer must not pair with explicit accept, explicit fact selection, or a judgment that promotes the original answer to an explicit fact. Legal estimate, refuse, cannot-determine, and uncertain results still use the dedicated resolution fields.",
    "correction, contradiction, and goal_change are unsupported on this dedicated turn. Return only {\"unsupported\":{\"reason\":\"correction\"}}, {\"unsupported\":{\"reason\":\"contradiction\"}}, or {\"unsupported\":{\"reason\":\"goal_change\"}}. Do not write replacement facts.",
  );
  if (flow === "pending_answer") {
    base.push(
      `Return pending_answer_resolution: {item_id, source_turn_id, resolution, role_code, evidence_summary} bound to special.context.item_id and special.context.source_turn_id. resolution must be one of: ${pendingAnswerResolutions}. role_code is required only for select_role and must otherwise be null.`,
      "For estimated_constraint_not_persistable: use confirm_constraint only for a definite limit, keep_estimate to preserve an estimate, still_uncertain if the user cannot tell. For unclear_certainty: use explicit, estimated or cannot_determine respectively. The quoted original item is not itself evidence of a new confirmation.",
      "Do not return pending_control_resolution, conflict_clarification_resolution, correction, goal_change_target_quote, or opening.",
      "Do not emit ordinary fact writes on this dedicated turn.",
    );
  } else if (flow === "pending_control") {
    base.push(
      `If special.context.phase is awaiting_confirmation, return pending_control_resolution: {control_id, control_kind, resolution, intent_certainty, evidence_summary} bound to special.context.item_id. control_kind must match special.context.control_kind and must be goal_change or topic_reassessment. resolution must be one of: ${pendingControlResolutions}. intent_certainty must be one of: ${pendingControlCertainties}. accept is valid only with intent_certainty explicit. For goal_change revise, also isolate goal_change_target_quote from the current message; leave it null when no reliable new target can be copied.`,
      "If special.context.control_kind is topic_reassessment, accept, decline, uncertain, and unrelated use pending_control_resolution against the already queued proposal. A topic revise is unsupported: return only {\"unsupported\":{\"reason\":\"topic_change\"}}. Do not invent a topic_hypothesis.",
      "If special.context.phase is awaiting_target, isolate goal_change_target_quote from the current message or leave it null. Do not confirm a target that is still missing.",
      "If special.context.phase is clarification, use ordinary answer interpretation against the sent clarification and do not invent facts that cannot be quoted. next stays null and need_opinions stay [].",
      "Do not return pending_answer_resolution, conflict_clarification_resolution, correction, or opening.",
    );
  } else {
    base.push(
      `Return conflict_clarification_resolution: {conflict_id, resolution, selected_fact_id, intent_certainty, evidence_summary} bound to special.context.conflict_id. resolution must be one of: ${conflictResolutions}. intent_certainty must be one of: ${conflictCertainties}. Only an explicit select_fact of an authorized fact_id may resolve the conflict. selected_fact_id is required only for select_fact. uncertain, unrelated, neither_accurate, and ambiguous choices must stay non-resolving. Do not rewrite user confirmation.`,
      "Do not return pending_answer_resolution, pending_control_resolution, correction, goal_change_target_quote, or opening.",
      "Do not emit ordinary fact writes on this dedicated turn.",
    );
  }
  return base.join("\n");
}

export function buildLightSpecialInterviewRequest(input: {
  modelLed?: boolean;
  session: POJUSessionState;
  understanding: UnderstandingState;
  locale: string;
  init_only: boolean;
  current_message: { id: string | null; text: string };
  d1_volunteered_correction?: boolean;
  d1_authenticated_final_review?: boolean;
}): LightSpecialBuildResult {
  const currentInput = verifyLightSpecialCurrentInput({
    session: input.session,
    understanding: input.understanding,
    current_message: input.current_message,
  });
  if (currentInput) return currentInput;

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
      d1VolunteeredCorrection: input.d1_volunteered_correction === true,
      d1Capability:
        input.d1_authenticated_final_review === true
          ? createCFinalReviewD1Capability()
          : null,
    });
    if (priors.length > 0) {
      request = { ...built.request, correctable_prior_answers: priors };
    }
  }

  return {
    ok: true,
    request,
    instructions: buildLightSpecialInterviewInstructions(language, flow, input.modelLed),
    binding: captureLightSpecialBinding({
      session: input.session,
      understanding: input.understanding,
      source_turn_id: input.current_message.id,
      flow,
      current_message: input.current_message,
    }),
    flow,
  };
}

function rawInvalidCarriesDedicatedDecision(
  value: Record<string, unknown>,
): boolean {
  if (value.pending_answer_resolution != null) return true;
  if (value.pending_control_resolution != null) return true;
  if (value.conflict_clarification_resolution != null) return true;
  if ("goal_change_target_quote" in value && value.goal_change_target_quote != null) {
    return true;
  }
  if (
    isLightInterviewPlainObject(value.answer) &&
    "goal_change_target_quote" in value.answer &&
    value.answer.goal_change_target_quote != null
  ) {
    return true;
  }
  return false;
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

function dedicatedClassificationOf(value: Record<string, unknown>): string | null {
  if (!isLightInterviewPlainObject(value.answer)) return null;
  return typeof value.answer.classification === "string"
    ? value.answer.classification.trim()
    : null;
}

function validateDedicatedJudgmentConsistency(input: {
  flow: LightSpecialFlowMode;
  classification: string | null;
  protectionKind: string | null;
  pending_answer_resolution: PendingAnswerResolutionJudgment | null;
  pending_control_resolution: PendingControlResolution | null;
  conflict_clarification_resolution: ConflictClarificationResolution | null;
  goal_change_target_quote: string | null;
  invalidTurn: boolean;
}): LightInterviewFailure | null {
  if (!dedicatedModeOf(input.flow)) return null;
  const protection = input.protectionKind;
  const classification = input.classification;
  if (input.invalidTurn) {
    if (
      input.pending_answer_resolution ||
      input.pending_control_resolution ||
      input.conflict_clarification_resolution ||
      input.goal_change_target_quote
    ) {
      return fail("invalid", "invalid_carries_dedicated_resolution");
    }
    return null;
  }
  const skip = protection === "valid_skip";
  const boundary =
    classification === "unknown" ||
    classification === "declined" ||
    classification === "vague_answer" ||
    protection === "valid_unknown" ||
    protection === "valid_declined";
  if (skip) {
    if (
      input.pending_answer_resolution &&
      PENDING_ANSWER_ANY_BINDS.has(input.pending_answer_resolution.resolution)
    ) {
      return fail("invalid", "dedicated_judgment_inconsistent");
    }
    if (
      input.pending_control_resolution &&
      (input.pending_control_resolution.resolution === "accept" ||
        input.pending_control_resolution.resolution === "revise")
    ) {
      return fail("invalid", "dedicated_judgment_inconsistent");
    }
    if (input.goal_change_target_quote) {
      return fail("invalid", "dedicated_judgment_inconsistent");
    }
    if (
      input.conflict_clarification_resolution &&
      input.conflict_clarification_resolution.resolution === "select_fact"
    ) {
      return fail("invalid", "dedicated_judgment_inconsistent");
    }
  }
  if (boundary) {
    if (
      input.pending_answer_resolution &&
      PENDING_ANSWER_EXPLICIT_BINDS.has(input.pending_answer_resolution.resolution)
    ) {
      return fail("invalid", "dedicated_judgment_inconsistent");
    }
    if (
      input.pending_control_resolution &&
      input.pending_control_resolution.resolution === "accept"
    ) {
      return fail("invalid", "dedicated_judgment_inconsistent");
    }
    if (
      input.conflict_clarification_resolution &&
      input.conflict_clarification_resolution.resolution === "select_fact" &&
      input.conflict_clarification_resolution.intent_certainty === "explicit"
    ) {
      return fail("invalid", "dedicated_judgment_inconsistent");
    }
  }
  return null;
}

export function parseLightSpecialInterviewOutputForFinalReview(
  raw: unknown,
  request: LightSpecialInterviewRequest,
  session: POJUSessionState,
  binding: LightSpecialBindingSnapshot,
  understanding: UnderstandingState,
  d1Capability?: CFinalReviewD1Capability | null,
): LightSpecialParseResult {
  return parseLightSpecialInterviewOutputCore(
    raw,
    request,
    session,
    binding,
    understanding,
    "final_review",
    false,
    d1Capability,
  );
}

export function parseLightSpecialInterviewOutput(
  raw: unknown,
  request: LightSpecialInterviewRequest,
  session: POJUSessionState,
  binding: LightSpecialBindingSnapshot,
  understanding: UnderstandingState,
  d1VolunteeredCorrection = false,
  answerOnly = false,
): LightSpecialParseResult {
  return parseLightSpecialInterviewOutputCore(
    raw,
    request,
    session,
    binding,
    understanding,
    "ordinary",
    d1VolunteeredCorrection,
    undefined,
    answerOnly,
  );
}

function parseLightSpecialInterviewOutputCore(
  raw: unknown,
  request: LightSpecialInterviewRequest,
  session: POJUSessionState,
  binding: LightSpecialBindingSnapshot,
  understanding: UnderstandingState,
  correctionMode: "ordinary" | "final_review",
  d1VolunteeredCorrection = false,
  d1Capability?: CFinalReviewD1Capability | null,
  answerOnly = false,
): LightSpecialParseResult {
  const stale = verifyLightSpecialBinding({
    binding,
    session,
    understanding,
    source_turn_id: request.current_message.id,
    current_message: request.current_message,
    init_only: request.init_only,
  });
  if (stale) return stale;

  let decoded = raw;
  if (typeof raw === "string") {
    try {
      decoded = JSON.parse(raw) as unknown;
    } catch {
      return fail("invalid", "invalid_json");
    }
  }
  if (!isLightInterviewPlainObject(decoded)) return fail("invalid", "root_not_object");

  const value = { ...decoded };
  const flow = binding.flow_mode;
  // Only translate the two presentation fields. Keep older replies readable;
  // no model choice is generated, ranked or replaced by the adapter.
  if (flow === "opening" || flow === "ordinary") {
    if ("acknowledgment" in value) {
      if ("reply" in value) return fail("invalid", "duplicate_acknowledgment");
      value.reply = value.acknowledgment;
      delete value.acknowledgment;
    }
    if (Array.isArray(value.suggestions)) {
      value.suggestions = value.suggestions.map(row => {
        if (!isLightInterviewPlainObject(row) || !("complete_answer" in row)) return row;
        if ("value" in row) return null;
        return { label: row.label, value: row.complete_answer };
      });
    }
  }
  const peekedClassification = dedicatedClassificationOf(value);
  if (
    dedicatedModeOf(flow) &&
    peekedClassification &&
    DEDICATED_UNSUPPORTED_CLASSIFICATIONS.has(peekedClassification)
  ) {
    return fail("unsupported", peekedClassification);
  }

  const input = stripSpecialKeys(value);
  // Model coordinates are not evidence. Derive spans from the bound user
  // message before validation. Never repair stored ASRs or persisted bindings.
  const source = request.current_message.text.trim();
  const locate = (item: unknown) => {
    if (!isLightInterviewPlainObject(item) || typeof item.source_quote !== "string") return item;
    const quote = item.source_quote.trim();
    const start = source.indexOf(quote);
    if (!quote || start < 0 || source.indexOf(quote, start + 1) >= 0) return undefined;
    const span = { source_start: start, source_end: start + quote.length };
    const checked = locateSourceQuote(quote, source, span);
    return checked.ok && checked.text === quote ? { ...item, source_quote: quote, ...span } : undefined;
  };
  const ordinaryAnswer = flow === "ordinary" && correctionMode === "ordinary" &&
    (peekedClassification === "clear_answer" || peekedClassification === "supplement" ||
      peekedClassification === "partial_answer");
  const usableOpening = flow === "opening" && isLightInterviewPlainObject(value.opening) &&
    value.opening.disposition === "usable";
  if ((usableOpening || ordinaryAnswer) && input.volunteered_evidence != null) {
    // Optional leads cannot reject the independently checked answer or question.
    // Unusable rows stay in user history only and cannot satisfy a gap.
    const rows = Array.isArray(input.volunteered_evidence) ? input.volunteered_evidence : [];
    const selected = isLightInterviewPlainObject(input.next) ? input.next.need_id : null;
    input.volunteered_evidence = rows.flatMap(row => {
      const parsed = parseLightInterviewVolunteeredEvidence([locate(row)], source);
      if (!parsed.ok) return [];
      const item = parsed.items[0]!;
      if (!request.inquiry.catalog.some(need => need.need_id === item.need_id)) return [];
      const matches = compactLightInterviewCatalogRoleMapping(item.need_id).filter(
        ref => ref.fact_role === item.role_code ||
          item.role_code === `v1/dir/${ref.dir_id}/role/${ref.fact_role}`,
      );
      if (matches.length !== 1) return [];
      const ref = matches[0]!;
      // A stated preference is not an established ranking while the model
      // explicitly asks the user to rank those goals. Leave that role open.
      if (ref.fact_role === "goal_priority" && selected === item.need_id) return [];
      return [item];
    });
  }
  if (isLightInterviewPlainObject(input.answer) && Array.isArray(input.answer.changes)) {
    const changes = input.answer.changes.map(locate);
    const grounded = changes.filter(row => row !== undefined);
    // Never downgrade corrections, dedicated decisions or an entire missing
    // answer to an empty change list (which could imply a whole-message write).
    if (grounded.length !== changes.length) {
      // Never let a dropped span silently choose the surviving side of
      // the same answer. Only independently bound roles can be separated.
      const role=(row:unknown)=>isLightInterviewPlainObject(row) &&
        typeof row.role_code_hint==="string" ? row.role_code_hint.trim() : "";
      const kept=new Set(grounded.map(role));
      const overlaps=input.answer.changes.some((row,i)=>changes[i]===undefined &&
        (!role(row) || kept.has("") || kept.has(role(row))));
      if (!ordinaryAnswer || !grounded.length || overlaps) {
        return fail("invalid", "change_source_quote_unlocated");
      }
    }
    input.answer.changes = grounded;
  }

  const ordinary = parseLightInterviewOutput(
    input,
    request,
    session,
    {
      dedicated_session: "allow",
      answer_only: answerOnly && ordinaryAnswer,
      special_classifications: flow === "ordinary" ? "allow" : "reject",
    },
  );
  if (!ordinary.ok) return ordinary;

  const classification = ordinary.output.answer?.classification ?? null;
  const invalidTurn =
    classification === "off_topic" || classification === "invalid_input";
  if (
    dedicatedModeOf(flow) &&
    (ordinary.output.volunteered_evidence?.length ?? 0) > 0
  ) {
    return fail("invalid", "dedicated_carries_volunteered_evidence");
  }
  if (
    dedicatedModeOf(flow) &&
    invalidTurn &&
    rawInvalidCarriesDedicatedDecision(value)
  ) {
    return fail("invalid", "invalid_carries_dedicated_resolution");
  }
  const allowed = expectedSpecialKeys(flow, request.special?.context, classification);
  const smuggled = extraKeysPresent(value, allowed);
  if (smuggled) {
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
        parsed.value.control_kind === "topic_reassessment" &&
        (parsed.value.resolution === "revise" || outcome === "revise")
      ) {
        return fail("unsupported", "topic_change");
      }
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
    const checked =
      correctionMode === "final_review"
        ? validateFinalReviewCorrectionBinding({
            session,
            request,
            output: ordinary.output,
            correction,
            d1Capability,
          })
        : validateCorrectionBinding({
            session,
            request,
            output: ordinary.output,
            correction,
            d1VolunteeredCorrection,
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

  if (dedicatedModeOf(flow) && value.correction != null) {
    return fail("unsupported", "correction");
  }

  const consistent = validateDedicatedJudgmentConsistency({
    flow,
    classification,
    protectionKind: ordinary.output.intake_protection?.kind ?? null,
    pending_answer_resolution,
    pending_control_resolution,
    conflict_clarification_resolution,
    goal_change_target_quote,
    invalidTurn,
  });
  if (consistent) return consistent;

  return {
    ok: true,
    output: {
      ...ordinary.output,
      ...(usableOpening && typeof decoded.acknowledgment === "string" &&
        decoded.acknowledgment.trim() && Array.isArray(decoded.suggestions) &&
        decoded.suggestions.length === 3 && decoded.suggestions.every((choice,index) =>
          isLightInterviewPlainObject(choice) && typeof choice.complete_answer === "string" &&
          choice.complete_answer.trim() === ordinary.output.suggestions[index]?.value
        ) ? {opening_direct_choices: true as const} : {}),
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
  d1VolunteeredCorrection?: boolean;
}): LightInterviewFailure | null {
  const sourceTurnId = input.request.current_message.id ?? "";
  const priors = input.d1VolunteeredCorrection
    ? d1CorrectablePriorAnswers(input.session, sourceTurnId)
    : correctablePriorAnswers(input.session, sourceTurnId);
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
  const corrected = input.d1VolunteeredCorrection
    ? d1CorrectableFactIds(input.session, sourceTurnId, roleMatch[1]!, roleMatch[2]!)
    : correctableFactIds(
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

function validateFinalReviewCorrectionBinding(input: {
  session: POJUSessionState;
  request: LightSpecialInterviewRequest;
  output: LightInterviewOutput;
  correction: LightSpecialCorrectionBinding;
  d1Capability?: CFinalReviewD1Capability | null;
}): LightInterviewFailure | null {
  const sourceTurnId = input.request.current_message.id ?? "";
  const priors = correctableFinalReviewPriorAnswers(
    input.session,
    sourceTurnId,
    input.d1Capability,
  );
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
  const corrected = correctableFinalReviewFactIds(
    input.session,
    sourceTurnId,
    roleMatch[1]!,
    roleMatch[2]!,
    input.d1Capability,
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
  d1VolunteeredCorrection?: boolean;
}): LightSpecialAdaptResult {
  const stale = verifyLightSpecialBinding({
    binding: input.binding,
    session: input.session,
    understanding: input.understanding,
    source_turn_id: input.request.current_message.id,
    current_message: input.request.current_message,
    init_only: input.request.init_only,
  });
  if (stale) return stale;

  const classification = input.parsed.answer?.classification ?? null;
  if (
    dedicatedModeOf(input.binding.flow_mode) &&
    classification &&
    DEDICATED_UNSUPPORTED_CLASSIFICATIONS.has(classification)
  ) {
    return fail("unsupported", classification);
  }
  if (
    input.binding.flow_mode === "pending_control" &&
    input.request.special?.context &&
    isPendingControlContext(input.request.special.context) &&
    input.request.special.context.control_kind === "topic_reassessment" &&
    classification !== "off_topic" &&
    classification !== "invalid_input" &&
    input.parsed.pending_control_resolution?.resolution === "revise"
  ) {
    return fail("unsupported", "topic_change");
  }

  if (input.parsed.correction) {
    if (input.binding.flow_mode !== "ordinary") {
      return fail("unsupported", "correction");
    }
    const checked = validateCorrectionBinding({
      session: input.session,
      request: input.request,
      output: input.parsed,
      correction: input.parsed.correction,
      d1VolunteeredCorrection: input.d1VolunteeredCorrection === true,
    });
    if (checked) return checked;
  }

  const consistent = validateDedicatedJudgmentConsistency({
    flow: input.binding.flow_mode,
    classification,
    protectionKind: input.parsed.intake_protection?.kind ?? null,
    pending_answer_resolution: input.parsed.pending_answer_resolution,
    pending_control_resolution: input.parsed.pending_control_resolution,
    conflict_clarification_resolution: input.parsed.conflict_clarification_resolution,
    goal_change_target_quote: input.parsed.goal_change_target_quote,
    invalidTurn: classification === "off_topic" || classification === "invalid_input",
  });
  if (consistent) return consistent;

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
    const corrected = input.d1VolunteeredCorrection
      ? d1CorrectableFactIds(
          input.session,
          input.request.current_message.id ?? "",
          ROLE_CODE_RE.exec(input.parsed.correction.role_code)?.[1] ?? "",
          ROLE_CODE_RE.exec(input.parsed.correction.role_code)?.[2] ?? "",
        )
      : correctableFactIds(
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
  const dcStatus = input.session.decision_context?.status ?? null;
  if (dcStatus === "draft" || dcStatus === "final") {
    return { action: "preblock", reason: "existing_dc" };
  }
  if (
    isActivePendingAnswerResolution(input.session.pending_answer_resolution) ||
    isActivePendingIntakeControl(input.session.pending_intake_control) ||
    resolveAwaitingConflictClarificationTarget(input.session)
  ) {
    return { action: "preblock", reason: "dedicated_active" };
  }
  if (state.last_processed_turn_id && state.last_processed_turn_id === input.source_turn_id) {
    return { action: "preblock", reason: "already_processed" };
  }
  return null;
}

const OPENING_COMMIT_PROOF_KEYS = [
  "bootstrap_ok",
  "primary_parse_ok",
  "persist_ok",
  "business_ok",
  "formal_question_required",
  "authorized_plan_ok",
] as const;

export function decideLightSpecialOpeningCommit(input: {
  session: POJUSessionState;
  source_turn_id: string;
  now: string;
  model_output: unknown;
  bootstrap_ok: boolean;
  primary_parse_ok: boolean;
  persist_ok: boolean;
  business_ok: boolean;
  formal_question_required: boolean;
  authorized_plan_ok: boolean;
}): LightSpecialOpeningCommitDecision {
  const pre = inspectLightSpecialOpeningEligibility(input);
  if (pre) return pre;
  const proofs = input as unknown as Record<string, unknown>;
  for (const key of OPENING_COMMIT_PROOF_KEYS) {
    if (typeof proofs[key] !== "boolean") {
      return {
        action: "reject",
        reason: `opening_proof_missing:${key}`,
        punish: false,
      };
    }
  }
  if (input.bootstrap_ok !== true) {
    return { action: "reject", reason: "bootstrap_or_parse_failed", punish: false };
  }
  if (input.primary_parse_ok !== true) {
    return { action: "reject", reason: "primary_parse_failed", punish: false };
  }
  if (input.persist_ok !== true) {
    return { action: "reject", reason: "persist_failed", punish: false };
  }
  const parsed = parseLightSpecialOpeningJudgment(input.model_output);
  if (!parsed.ok) {
    return { action: "reject", reason: parsed.reason, punish: false };
  }
  if (parsed.opening.disposition === "usable") {
    if (input.business_ok !== true) {
      return { action: "reject", reason: "business_result_illegal", punish: false };
    }
    if (input.formal_question_required === true && input.authorized_plan_ok !== true) {
      return { action: "reject", reason: "formal_question_missing", punish: false };
    }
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

export function emptyLightSpecialOpeningStash(
  sessionId: string,
): LightSpecialOpeningStash {
  return { session_id: sessionId, rejected_turn_ids: [] };
}

export function recordLightSpecialOpeningReject(
  stash: LightSpecialOpeningStash,
  sessionId: string,
  turnId: string,
): LightSpecialOpeningStash {
  const nextIds = [...stash.rejected_turn_ids];
  const trimmed = turnId.trim();
  if (stash.session_id === sessionId && trimmed && !nextIds.includes(trimmed)) {
    nextIds.push(trimmed);
  }
  return {
    session_id: sessionId,
    rejected_turn_ids: stash.session_id === sessionId ? nextIds : trimmed ? [trimmed] : [],
  };
}

export function serializeLightSpecialOpeningStash(
  stash: LightSpecialOpeningStash,
): string {
  return JSON.stringify({
    session_id: stash.session_id,
    rejected_turn_ids: [...stash.rejected_turn_ids],
  });
}

export function restoreLightSpecialOpeningStash(
  raw: unknown,
): LightSpecialOpeningStash | null {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  if (!isLightInterviewPlainObject(value)) return null;
  const session_id = typeof value.session_id === "string" ? value.session_id.trim() : "";
  if (!session_id || !Array.isArray(value.rejected_turn_ids)) return null;
  const rejected_turn_ids: string[] = [];
  for (const item of value.rejected_turn_ids) {
    if (typeof item !== "string" || !item.trim()) return null;
    rejected_turn_ids.push(item.trim());
  }
  return { session_id, rejected_turn_ids };
}

export function applyLightSpecialOpeningAcceptProtection(input: {
  session: POJUSessionState;
  source_turn_id: string;
  now: string;
}): POJUSessionState {
  const applied = applyIntakeProtection({
    state: readIntakeProtection(input.session),
    kind: "valid_answer",
    nowIso: input.now,
    turnId: input.source_turn_id,
  });
  return withIntakeProtection(input.session, applied.state);
}

export function openingResumeRequiresRejectedRecord(
  session: POJUSessionState,
): boolean {
  const dcStatus = session.decision_context?.status ?? null;
  if (dcStatus === "draft" || dcStatus === "final") return false;
  const lastProcessed = readIntakeProtection(session).last_processed_turn_id?.trim() ?? "";
  if (lastProcessed) return true;
  return (session.messages ?? []).some(
    (message) =>
      message.role === "user" &&
      message.is_rejected === true &&
      Boolean(message.client_id?.trim()),
  );
}

export function inspectLightSpecialOpeningResumeRecord(input: {
  session: POJUSessionState;
  stash: unknown;
  stash_provided: boolean;
}):
  | { ok: true; stash: LightSpecialOpeningStash }
  | { ok: false; reason: string } {
  const required = openingResumeRequiresRejectedRecord(input.session);
  if (!required && !input.stash_provided) {
    return {
      ok: true,
      stash: emptyLightSpecialOpeningStash(input.session.session_id),
    };
  }
  if (!input.stash_provided || input.stash == null) {
    return { ok: false, reason: "opening_rejected_record_missing" };
  }
  const restored = restoreLightSpecialOpeningStash(input.stash);
  if (!restored) {
    return { ok: false, reason: "opening_rejected_record_damaged" };
  }
  if (restored.session_id !== input.session.session_id) {
    return { ok: false, reason: "opening_rejected_record_cross_session" };
  }
  const reconstructed = reconstructConsecutiveRejectedOpeningTurnIds(input.session);
  if (!reconstructed.ok) {
    return { ok: false, reason: "opening_rejected_record_unproven" };
  }
  const known = new Set(reconstructed.ids);
  const recorded = new Set(restored.rejected_turn_ids);
  for (const id of known) {
    if (!recorded.has(id)) {
      return { ok: false, reason: "opening_rejected_record_omits_known_id" };
    }
  }
  return { ok: true, stash: restored };
}

export function reconstructConsecutiveRejectedOpeningTurnIds(
  session: POJUSessionState,
): { ok: true; ids: string[] } | { ok: false } {
  const ids: string[] = [];
  const seen = new Set<string>();
  const pushId = (raw: string | null | undefined) => {
    const id = raw?.trim() ?? "";
    if (!id || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };
  for (const message of session.messages ?? []) {
    if (message.role === "user" && message.is_rejected === true) {
      const turnId = message.client_id?.trim() ?? "";
      if (!turnId) return { ok: false };
      pushId(turnId);
    }
  }
  const dcStatus = session.decision_context?.status ?? null;
  if (dcStatus === "draft" || dcStatus === "final") {
    return { ok: true, ids };
  }
  const lastProcessed = readIntakeProtection(session).last_processed_turn_id?.trim() ?? "";
  if (!lastProcessed) {
    return { ok: true, ids };
  }
  let foundLast = false;
  for (const message of session.messages ?? []) {
    if (message.role !== "user") continue;
    const turnId = message.client_id?.trim() ?? "";
    if (!turnId) return { ok: false };
    pushId(turnId);
    if (turnId === lastProcessed) {
      foundLast = true;
      break;
    }
  }
  if (!foundLast) return { ok: false };
  return { ok: true, ids };
}

export function lightSpecialOpeningRejectedTurnCannotSeed(input: {
  source_turn_id: string;
  rejected_turn_ids: readonly string[];
}): boolean {
  const current = input.source_turn_id.trim();
  if (!current) return false;
  return input.rejected_turn_ids.some((id) => id.trim() === current);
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
  if (lightSpecialOpeningRejectedTurnCannotSeed({
    source_turn_id: input.source_turn_id,
    rejected_turn_ids: [...rejected],
  })) {
    throw new Error("opening_rejected_turn_cannot_seed");
  }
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
