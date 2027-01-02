/**
 * M1 Production Adaptive Question Turn orchestrator.
 *
 * Order (normative, M2.3-R2):
 *   User Answer → Answer Interpretation → DC Update (persist)
 *   → Ensure Blueprint → activateNextBlueprintPriorityBand (latest DC)
 *   → Understanding + Readiness (on activated DC) → Question Planning
 *   → Scope/Depth/Budget Validation → Generate Next Question → Persist
 *   → (Agent returns assistant from plan)
 * Sole production entry used by collecting-dc-turn / handleUserMessage.
 * M2.4-R1: Answer Interpretation + Question Generation are gap-driven Phase 4 core.
 * Fresh sessions without draft DC enter via bootstrapFreshSessionMainLoop (M1-R).
 */

import type { POJUSessionState } from "@/lib/poju/types";
import type { LightInterviewReviewUpdateHook } from "./light-interview-review-turn";
import {
  buildIntakeCandidatesFromDc,
  INTAKE_ASK_SCORING_PATH,
  type IntakeAskPlanSnapshot,
} from "@/lib/poju/decision-context/production-intake-ask";
import { planNextAskFromCandidates } from "@/lib/poju/decision-context/question-plan-cycle";
import { snapshotFromDc } from "@/lib/poju/decision-context/question-planning";
import { buildProductionNaValidationContextFromSession } from "@/lib/poju/decision-context/na-validation-from-session";
import { persistDcLifecycleChange } from "@/lib/poju/decision-context/production-dc-lifecycle";
import {
  activeTargets,
  LONG_ANSWER_ASPECT_TEXT,
  answerEventFromModelDraft,
  extractGroundedProposedDecisionTarget,
  type LightInterviewD1CorrectionValidator,
} from "./answer-interpretation";
import { interviewPrerequisite, reviewCoverage, conditionalQuestionIds, canSendAnotherOrdinaryQuestion, type ReviewProposal, bindPartialAnswerRefinement, inspectLightInterviewDeliveryReadiness, type PartialAnswerRefinement, type LightInterviewAnswerAcceptResult } from "./light-interview-delivery-readiness";
import type { LightInterviewVolunteeredEvidenceItem } from "./light-interview-evidence";
import { mayBindAdditionalEvidence, modelProposal } from "./interview-orchestrator";
import { applyAnswerEventToSessionDc } from "./apply-answer-to-dc";
import {
  applyPrimaryQaToUnderstandingState,
  emptyPrimaryProfileStub,
  generatePrimaryQaTurn,
  primaryTransportFailurePartial,
  type PrimaryQaLunaCaller,
  type PrimaryQaModelOutput,
  type PrimaryQaResult,
  type PrimaryQaTestHook,
} from "./primary-qa-model";
import {
  generateLightInterviewPrimaryTurn,
  type LightInterviewPrimaryTurnResult,
  type QuestionRepair,
} from "./light-interview-primary";
import type { LightSpecialCorrectionBinding } from "./light-interview-special";
import {
  buildAdaptiveQuestionPlanFromPrimaryNeed,
  computeMustAsk,
  decideOrdinaryFormalAskAuthorization,
  emptyInvestigationPath,
  primaryNeedInternalCandidateId,
  resolvePrimarySelectedNeed,
  storeInvestigationPath,
  syncInvestigationPathToNeed,
  type InvestigationPathModelOutput,
} from "./report-need-primary-contract";
import { kickPersonalFeatureAnalysisParallel } from "./personal-feature-analysis-bridge";
import type { QaPersonalFeatureLunaCaller } from "./qa-personal-feature-analysis";
import {
  applyConflictClarificationFromPrimary,
  findClarifiedConflictForTurn,
  isConflictClarificationTurnAlreadyApplied,
} from "./conflict-clarification-turn";
import { bindConflictClarificationToPlan } from "./conflict-clarification";
import {
  ensureDecisionBlueprint,
  activateNextBlueprintPriorityBand,
  directionIdForDir,
} from "./blueprint";
import { buildAdaptiveQuestionPlan } from "./question-generation";
import {
  bumpCoreAfterMaterialWrite,
  canAskOrdinary,
  claimClarification,
  classifyCollectionMode,
  confirmClarification,
  isMaterialDcWrite,
  reconcileClarificationClaims,
  releaseClarification,
} from "./budget-ledger";
import {
  REPORT_INFORMATION_NEEDS_VERSION,
  reportInformationNeedById,
} from "./report-information-needs.v1";
import { bumpBudgetAfterAsk, refundIneffectiveQuestion } from "./scope-budget";
import {
  buildUnderstandingState,
  defaultBudget,
  refreshDecisionUnderstanding,
} from "./understanding-state";
import { bindPersonalAnalysisProfile } from "./personal-analysis-profile";
import type { UnderstandingModelTestHook } from "./understanding-response-model";
import {
  candidateHasReportPurpose,
  formatReportPurposeForPrompt,
} from "./investigation-report-map";
import type { IntakeLayerFocus } from "./types";
import {
  applyIntakeProtection,
  INTAKE_CONTINUE_TOKEN,
  inspectIntakeProtectionGate,
  intakeProtectionUserMessage,
  mapIntakeProtectionOutcome,
  readIntakeProtection,
  withIntakeProtection,
  type IntakeInputKind,
  type IntakeProtectionDecision,
} from "./intake-protection";
import {
  authorizeOrFailIntakeProtection,
  type IntakeProtectionResolution,
} from "./intake-protection-primary";
import { topicScopeFromValidatedHypothesis } from "./topic-classify";
import {
  answerSourceFor,
  recordAnswerInterpretation,
  recordAnswerSource,
} from "./answer-source-record";
import { applyConfirmedGoalChange } from "./goal-change-blueprint-update";
import {
  applyConfirmedTopicReassessment,
  queueTopicReassessmentControl,
  rejectTopicReassessment,
  reviseTopicReassessmentPending,
} from "./topic-reassessment-blueprint-update";
import type {
  ModelInterpretationResult,
} from "./answer-interpretation-model";
import type { RankedPlanningCandidate } from "@/lib/poju/decision-context/question-plan-cycle";
import type {
  AdaptiveQuestionPlan,
  AdaptiveTurnResult,
  AnswerEvent,
  AnswerVolunteeredBinding,
  FormalAskAudit,
  IntakeControlItem,
  IntakeControlResolutionRecord,
  NeedItem,
  PendingAnswerResolution,
  PendingIntakeControl,
  PrimaryPartialSubstatus,
  UnderstandingState,
} from "./types";
import {
  authorizeCatalogFallbackAskFromCurrentState,
  buildCatalogFallbackCanonicalForDir,
  isCatalogFallbackCandidateId,
  preparePlannableIntakeCandidates,
  rankedCandidateFromCatalogFallbackCanonical,
  validateCatalogFallbackPlanForInput,
} from "./plannable-intake-candidates";
import {
  answerEventFromPendingBind,
  asTerminalRejectedPending,
  buildClarificationPlan,
  continuableUnresolvedItems,
  isActivePendingAnswerResolution,
  sentAnswerControls,
  isPendingClarificationPlan,
  mergePendingResolution,
  nextResolvingItem,
  normalizePendingItems,
  pendingFromAnswerEvent,
  pendingSourceTurnIds,
  pendingWithRemainingItems,
  persistKeyForPendingBind,
  recordUnclearPendingAttempt,
  rejectPendingItem,
  withPendingAnswerResolution,
} from "./pending-answer-resolution";
import { authorizePendingAnswerResolution } from "./pending-answer-resolution-primary";
import {
  attachIntakeControlFromEvent,
  controlSourceTurnIds,
  controlWithPlan,
  hasResolvedProposedDecisionTarget,
  isActivePendingIntakeControl,
  isIntakeControlPlan,
  buildIntakeControlPlan,
  nextPendingControlItem,
  recordUncertainControlAttempt,
  reviseGoalChangePending,
  updateControlItemStatus,
  withControlSourceTurn,
  withPendingIntakeControl,
} from "./pending-intake-control";
import { authorizePendingControlResolution } from "./pending-control-resolution";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** AnswerEvent bound to the raw answer record and the provider/model actually used. */
function eventFromInterpretation(input: {
  session: POJUSessionState;
  statement: string;
  source_turn_id: string;
  interpreted: Extract<ModelInterpretationResult, { ok: true }>;
  d1CorrectionValidator?: LightInterviewD1CorrectionValidator | null;
}): AnswerEvent {
  const meta = input.interpreted.call_meta;
  return answerEventFromModelDraft({
    session: input.session,
    statement: input.statement,
    source_turn_id: input.source_turn_id,
    draft: input.interpreted.draft,
    source_record: answerSourceFor(input.session, input.source_turn_id),
    model_call: meta ? { provider: meta.provider, model: meta.model } : null,
    d1CorrectionValidator: input.d1CorrectionValidator ?? null,
  });
}

type E1VerifiedByproducts = {
  volunteered_evidence: readonly LightInterviewVolunteeredEvidenceItem[];
  correction: LightSpecialCorrectionBinding | null;
};

function d1ParsedCorrectionTarget(input: {
  hooks: AdaptiveTurnTestHooks | undefined;
  e1Correction?: LightSpecialCorrectionBinding | null;
}): { target_fact_id: string; role_code: string } | null {
  if (input.e1Correction !== undefined) {
    return input.e1Correction;
  }
  return input.hooks?.lightInterviewD1Candidate?.parsedCorrectionTarget?.() ?? null;
}

function d1CorrectionValidatorFromHooks(
  hooks: AdaptiveTurnTestHooks | undefined,
  e1Correction?: LightSpecialCorrectionBinding | null,
): LightInterviewD1CorrectionValidator | null {
  if (!hooks?.lightInterviewDeliveryPolicy || !hooks.lightInterviewD1Candidate) {
    return null;
  }
  const inner = hooks.lightInterviewD1Candidate.validateD1Correction;
  if (!inner) return null;
  return (input) => {
    const parsed = d1ParsedCorrectionTarget({ hooks, e1Correction });
    return inner({
      ...input,
      target_fact_id: parsed?.target_fact_id ?? input.target_fact_id ?? null,
      role_code_hint: parsed?.role_code ?? input.role_code_hint,
    });
  };
}

function d1NeedOutsideCurrentGaps(input: {
  selected_need_id: string | null | undefined;
  gap_need_ids: readonly string[] | null | undefined;
  dedicated: boolean;
  hooks: AdaptiveTurnTestHooks | undefined;
}): boolean {
  if (input.dedicated || !input.gap_need_ids) return false;
  const selected = input.selected_need_id?.trim() || "";
  if (!selected) return false;
  const allowed = input.hooks?.lightInterviewD1Candidate?.needAllowedByCurrentGaps;
  if (!allowed) return true;
  return !allowed(selected, input.gap_need_ids);
}

function d1RevalidateCorrectionBeforeWrite(input: {
  hooks: AdaptiveTurnTestHooks | undefined;
  session: POJUSessionState;
  source_turn_id: string;
  event: AnswerEvent;
  e1Correction?: LightSpecialCorrectionBinding | null;
}): AnswerEvent {
  if (input.event.classification !== "correction") return input.event;
  const validator = d1CorrectionValidatorFromHooks(input.hooks, input.e1Correction);
  if (!validator) return input.event;
  const parsed = d1ParsedCorrectionTarget({
    hooks: input.hooks,
    e1Correction: input.e1Correction,
  });
  const checked = validator({
    session: input.session,
    source_turn_id: input.source_turn_id,
    classification: "correction",
    role_code_hint: parsed?.role_code ?? null,
    target_fact_id: parsed?.target_fact_id ?? null,
  });
  const linked = input.event.proposed_writes.flatMap((write) => write.corrects_fact_ids ?? []);
  if (
    !checked.ok ||
    !parsed ||
    checked.target_fact_id !== parsed.target_fact_id ||
    checked.role_code !== parsed.role_code ||
    linked.length !== 1 ||
    linked[0] !== parsed.target_fact_id
  ) {
    return {
      ...input.event,
      proposed_writes: [],
      notes: [...input.event.notes, "d1_correction_revalidation_failed"].slice(0, 40),
    };
  }
  return input.event;
}

/**
 * Model failure fails closed: no DC write, no version bump, no budget charge,
 * last_sent_question untouched. Only the raw answer record is kept so the
 * turn stays auditable; the caller surfaces a recoverable error.
 */
function interpretationFailureResult(
  failureSession: POJUSessionState,
  interpreted: Extract<ModelInterpretationResult, { ok: false }>,
  extras?: {
    model_response_text?: string;
    suggested_replies?: AdaptiveTurnResult["suggested_replies"];
    primary_partial?: import("./types").PrimaryPartialSubstatus;
    formal_ask_audit?: FormalAskAudit;
  },
): AdaptiveTurnResult {
  return {
    session: failureSession,
    outcome:
      interpreted.reason === "invalid_schema" || interpreted.reason === "invalid_json"
        ? "answer_interpretation_invalid_schema"
        : "answer_interpretation_failed",
    answer_event: null,
    understanding: null,
    plan: null,
    authorized_question: null,
    ask_error: `${interpreted.reason}:${interpreted.detail}`,
    ...(extras?.model_response_text
      ? { model_response_text: extras.model_response_text }
      : {}),
    ...(extras?.suggested_replies?.length === 3
      ? { suggested_replies: extras.suggested_replies }
      : {}),
    ...(extras?.primary_partial
      ? {
          primary_partial: extras.primary_partial,
          understanding_model_status: "model_failed" as const,
        }
      : {}),
    ...(extras?.formal_ask_audit
      ? { formal_ask_audit: extras.formal_ask_audit }
      : {}),
  };
}

function formalAskAuditFromPrimaryFailure(
  primary: Extract<Awaited<ReturnType<typeof generatePrimaryQaTurn>>, { ok: false }>,
  session: POJUSessionState,
): FormalAskAudit {
  return {
    selected_need_id: primary.failure_audit?.selected_need_id ?? null,
    formal_question_present: Boolean(
      primary.failure_audit?.formal_question_present,
    ),
    stage: primary.failure_audit?.stage ?? "not_attempted",
    status: primary.failure_audit?.status ?? "not_required",
    reason: primary.reason,
    assessment_status: null,
    dc_context_version: session.decision_context?.version ?? null,
    blueprint_version: session.decision_blueprint?.blueprint_version ?? null,
  };
}

const INTAKE_INPUT_KIND_SET: ReadonlySet<string> = new Set([
  "invalid_off_topic",
  "invalid_gibberish",
  "invalid_empty",
  "invalid_unusable",
  "valid_unknown",
  "valid_declined",
  "valid_skip",
  "valid_uncertain",
  "valid_short_relevant",
  "valid_correction",
  "valid_answer",
  "continue",
]);

/** Structural placeholder when Primary must not run. Prefers the previous kind. */
function placeholderIntakeKind(
  kind: IntakeInputKind | null | undefined,
): IntakeInputKind {
  if (kind && INTAKE_INPUT_KIND_SET.has(kind)) return kind;
  return "valid_answer";
}

function intakeProtectionTurnResult(
  session: POJUSessionState,
  decision: IntakeProtectionDecision,
  locale: string,
): AdaptiveTurnResult {
  const live = liveNonClarificationPlan(session);
  const originalQuestion =
    session.decision_understanding?.last_sent_question?.question_text ??
    live?.question_text ??
    null;
  const mapped = mapIntakeProtectionOutcome(decision.action);
  const outcome = mapped ?? (decision.idempotent_replay ? "idempotent_replay" : "intake_warned");
  return {
    session,
    outcome,
    answer_event: null,
    understanding: session.decision_understanding ?? null,
    plan: live,
    authorized_question: originalQuestion,
    persist_error: mapped ?? "intake_protection_replay",
    user_visible_message: intakeProtectionUserMessage(
      decision,
      locale,
      originalQuestion,
    ),
  };
}

type IntakeProtectionCommit =
  | { status: "allow"; session: POJUSessionState }
  | { status: "blocked"; result: AdaptiveTurnResult }
  | { status: "rejected"; reason: string };

/**
 * After Primary succeeds and before any DC write.
 * Missing/invalid resolution: no streak update.
 * Valid kind: apply the streak machine; block_dc_write skips DC.
 */
function commitIntakeProtectionFromPrimary(input: {
  session: POJUSessionState;
  resolution: IntakeProtectionResolution | null | undefined;
  nowIso: string;
  turnId: string;
  locale: string;
  keepQuestionOpen?: boolean;
}): IntakeProtectionCommit {
  const nowMs = Date.parse(input.nowIso);
  const gate = inspectIntakeProtectionGate(
    readIntakeProtection(input.session),
    Number.isFinite(nowMs) ? nowMs : Date.now(),
  );
  if (gate.block_model) {
    return { status: "rejected", reason: "intake_protection_structurally_blocked" };
  }
  const auth = authorizeOrFailIntakeProtection(input.resolution);
  if (!auth.ok) {
    return { status: "rejected", reason: auth.reason };
  }
  const decision = applyIntakeProtection({
    state: readIntakeProtection(input.session),
    kind: auth.kind,
    keepQuestionOpen: input.keepQuestionOpen,
    nowIso: input.nowIso,
    turnId: input.turnId,
  });
  const session = withIntakeProtection(input.session, decision.state);
  if (decision.block_dc_write) {
    return {
      status: "blocked",
      result: intakeProtectionTurnResult(session, decision, input.locale),
    };
  }
  return { status: "allow", session };
}

const CLARIFICATION_UNCERTAIN_CLASSES: ReadonlySet<string> = new Set([
  "unknown",
  "declined",
  "vague_answer",
  "off_topic",
  "invalid_input",
]);

function clarificationReplyIsUncertain(event: AnswerEvent): boolean {
  return CLARIFICATION_UNCERTAIN_CLASSES.has(event.classification);
}

/** Drop proposed facts so an uncertain clarification cannot create DC writes. */
function stripClarificationFacts(event: AnswerEvent): AnswerEvent {
  return {
    ...event,
    proposed_writes: [],
    control_items: [],
  };
}

/** Refund the sent question when the answer was unknown / declined (idempotent). */
function refundSentQuestion(session: POJUSessionState): POJUSessionState {
  const u = session.decision_understanding;
  const last = u?.last_sent_question;
  if (!u || !last) return session;
  const sentPlan =
    session.adaptive_ask_plan?.plan_id === last.plan_id
      ? session.adaptive_ask_plan
      : u.next_question_plan?.plan_id === last.plan_id
        ? u.next_question_plan
        : null;
  const budget = refundIneffectiveQuestion(u.budget, {
    plan_id: last.plan_id,
    dir_ids: last.dir_ids,
    budget_cost: sentPlan?.budget_cost ?? 1,
  });
  if (budget === u.budget) return session;
  return { ...session, decision_understanding: { ...u, budget } };
}

function withUnderstanding(
  session: POJUSessionState,
  understanding: UnderstandingState,
  plan: AdaptiveQuestionPlan | null,
  askSnap: IntakeAskPlanSnapshot | null | undefined,
): POJUSessionState {
  return {
    ...session,
    decision_understanding: understanding,
    adaptive_ask_plan: plan,
    intake_ask_plan: askSnap ?? session.intake_ask_plan ?? null,
  };
}

type DirBasedNeed = Extract<NeedItem, { kind: "dir_based" }>;

function openBlockingReportNeeds(understanding: UnderstandingState): DirBasedNeed[] {
  return understanding.need_to_understand.items.filter(
    (n): n is DirBasedNeed => n.kind === "dir_based" && n.must_continue === true,
  );
}

function sessionWithCoreBudgetAfterMaterialWrite(
  session: POJUSessionState,
  applied: {
    applied: boolean;
    skipped_reason?: string;
    fact_ids_written: string[];
    constraint_ids_written: string[];
    session: POJUSessionState;
  },
  answer_event: AnswerEvent,
  source_turn_id: string,
): POJUSessionState {
  if (!applied.applied || applied.skipped_reason === "turn_already_mapped") {
    return session;
  }
  const dcSession = applied.session;
  if (
    !isMaterialDcWrite({
      fact_ids_written: applied.fact_ids_written,
      constraint_ids_written: applied.constraint_ids_written,
      session: dcSession,
      answer: { classification: answer_event.classification },
    })
  ) {
    return session;
  }
  const u = session.decision_understanding;
  if (!u) return session;
  const budget = bumpCoreAfterMaterialWrite(u.budget, {
    source_turn_id,
    answer_event_id: answer_event.event_id,
  });
  if (budget === u.budget) return session;
  return { ...session, decision_understanding: { ...u, budget } };
}

function outcomeFromPlanResult(planned: {
  plan: AdaptiveQuestionPlan | null;
  planner_block: { reason_code: string; detail: string } | null;
}): AdaptiveTurnResult["outcome"] {
  if (planned.plan) return "planned";
  if (planned.planner_block) return "planner_blocked";
  return "ready_no_question";
}

function sessionWithClarificationPlan(
  session: POJUSessionState,
  pending: PendingAnswerResolution,
  plan: AdaptiveQuestionPlan,
): POJUSessionState {
  const understanding = session.decision_understanding
    ? {
        ...session.decision_understanding,
        next_question_plan: plan,
      }
    : null;
  const withPending = withPendingAnswerResolution(session, pending);
  if (!understanding) {
    return { ...withPending, adaptive_ask_plan: plan };
  }
  return withUnderstanding(withPending, understanding, plan, withPending.intake_ask_plan ?? null);
}

function restoreClarificationResult(input: {
  session: POJUSessionState;
  pending: PendingAnswerResolution;
  answer_event: AnswerEvent | null;
  persist_error?: string;
  outcome: AdaptiveTurnResult["outcome"];
}): AdaptiveTurnResult {
  const plan = input.pending.clarification_plan;
  const session = plan
    ? sessionWithClarificationPlan(input.session, input.pending, plan)
    : withPendingAnswerResolution(input.session, input.pending);
  return {
    session,
    outcome: input.outcome,
    answer_event: input.answer_event,
    understanding: session.decision_understanding ?? null,
    plan,
    authorized_question: plan?.question_text ?? null,
    persist_error: input.persist_error,
    ask_error: plan
      ? undefined
      : "pending_clarification_plan_failed",
  };
}

function pendingOrchestrationResult(input: {
  session: POJUSessionState;
  pending: PendingAnswerResolution;
  answer_event: AnswerEvent | null;
  persist_error?: string;
  outcome?: AdaptiveTurnResult["outcome"];
  /**
   * Privacy-safe Primary failure stage for Pending Answer. Not an ordinary
   * formal-ask authorization rejection — status must stay not_required.
   */
  formal_ask_audit?: FormalAskAudit;
  primary_partial?: AdaptiveTurnResult["primary_partial"];
}): AdaptiveTurnResult {
  const restored = restoreClarificationResult({
    session: input.session,
    pending: input.pending,
    answer_event: input.answer_event,
    persist_error: input.persist_error,
    outcome: input.outcome ?? "planned",
  });
  const withAudit: AdaptiveTurnResult = {
    ...restored,
    ...(input.formal_ask_audit
      ? { formal_ask_audit: input.formal_ask_audit }
      : {}),
    ...(input.primary_partial
      ? { primary_partial: input.primary_partial }
      : {}),
  };
  if (!withAudit.plan) {
    return {
      ...withAudit,
      outcome: "planner_blocked",
      ask_error: withAudit.ask_error ?? "pending_clarification_plan_failed",
      authorized_question: null,
    };
  }
  return withAudit;
}

/**
 * Pending Answer owns the clarification ask surface. Primary failure here is
 * recorded for diagnostic completeness but must never be labeled as an ordinary
 * formal-ask authorization rejection (status forced to not_required).
 */
function pendingAnswerPrimaryFailureAudit(
  primary: Extract<Awaited<ReturnType<typeof generatePrimaryQaTurn>>, { ok: false }>,
  session: POJUSessionState,
): FormalAskAudit {
  const base = formalAskAuditFromPrimaryFailure(primary, session);
  return {
    ...base,
    status: "not_required",
  };
}

function sessionWithIntakeControlPlan(
  session: POJUSessionState,
  control: PendingIntakeControl,
  plan: AdaptiveQuestionPlan,
): POJUSessionState {
  const understanding = session.decision_understanding
    ? {
        ...session.decision_understanding,
        next_question_plan: plan,
      }
    : null;
  const withControl = withPendingIntakeControl(session, control);
  if (!understanding) {
    return { ...withControl, adaptive_ask_plan: plan };
  }
  return withUnderstanding(withControl, understanding, plan, withControl.intake_ask_plan ?? null);
}

function intakeControlOrchestrationResult(input: {
  session: POJUSessionState;
  control: PendingIntakeControl;
  answer_event: AnswerEvent | null;
  persist_error?: string;
  outcome?: AdaptiveTurnResult["outcome"];
}): AdaptiveTurnResult {
  const plan = input.control.clarification_plan;
  const session = plan
    ? sessionWithIntakeControlPlan(input.session, input.control, plan)
    : withPendingIntakeControl(input.session, input.control);
  if (!plan) {
    return {
      session,
      outcome: "planner_blocked",
      answer_event: input.answer_event,
      understanding: session.decision_understanding ?? null,
      plan: null,
      authorized_question: null,
      persist_error: input.persist_error,
      ask_error: "pending_intake_control_plan_failed",
    };
  }
  return {
    session,
    outcome: input.outcome ?? "planned",
    answer_event: input.answer_event,
    understanding: session.decision_understanding ?? null,
    plan,
    authorized_question: plan.question_text,
    persist_error: input.persist_error,
  };
}

function replayInactiveIntakeControl(input: {
  session: POJUSessionState;
  control: PendingIntakeControl;
}): AdaptiveTurnResult {
  const session = withPendingIntakeControl(input.session, input.control);
  const live =
    liveNonClarificationPlan(session) &&
    !isIntakeControlPlan(liveNonClarificationPlan(session))
      ? liveNonClarificationPlan(session)
      : session.adaptive_ask_plan && !isIntakeControlPlan(session.adaptive_ask_plan)
        ? session.adaptive_ask_plan
        : null;
  return {
    session,
    outcome: "idempotent_replay",
    answer_event: null,
    understanding: session.decision_understanding ?? null,
    plan: live,
    authorized_question: live?.question_text ?? null,
    persist_error: "pending_intake_control_replay",
  };
}

function liveNonClarificationPlan(
  session: POJUSessionState,
): AdaptiveQuestionPlan | null {
  const last = session.decision_understanding?.last_sent_question ?? null;
  const plan = session.adaptive_ask_plan;
  if (
    plan &&
    last &&
    last.plan_id === plan.plan_id &&
    !isPendingClarificationPlan(plan) &&
    !isIntakeControlPlan(plan)
  ) {
    return plan;
  }
  return null;
}

function replayInactivePendingResolution(input: {
  session: POJUSessionState;
  pending: PendingAnswerResolution;
}): AdaptiveTurnResult {
  const terminal = isActivePendingAnswerResolution(input.pending)
    ? input.pending
    : asTerminalRejectedPending(input.pending);
  const session = withPendingAnswerResolution(input.session, terminal);
  const live = liveNonClarificationPlan(session);
  return {
    session,
    outcome: "idempotent_replay",
    answer_event: null,
    understanding: session.decision_understanding ?? null,
    plan: live,
    authorized_question: live?.question_text ?? null,
    persist_error: "pending_answer_resolution_replay",
  };
}

async function continueInvestigationAfterTerminalRefusal(input: {
  current: POJUSessionState;
  pending: PendingAnswerResolution;
  now: string;
  answer_event: AnswerEvent | null;
  buildUnderstanding: (
    args: Parameters<typeof buildUnderstandingState>[0],
  ) => UnderstandingState;
  planFromState: typeof planFromState;
}): Promise<AdaptiveTurnResult> {
  const terminal = asTerminalRejectedPending(input.pending);
  let current = withPendingAnswerResolution(input.current, terminal);
  const bp2 = ensureDecisionBlueprint(current, { now: input.now });
  current = bp2.session;
  current = withPendingAnswerResolution(
    activateNextBlueprintPriorityBand(current, input.now),
    terminal,
  );
  const understanding = input.buildUnderstanding({
    session: current,
    blueprint: current.decision_blueprint!,
    now: input.now,
    last_answer_event_id: input.answer_event?.event_id ?? null,
  });
  if (isActivePendingIntakeControl(current.pending_intake_control)) {
    const prepared = controlWithPlan(
      current,
      current.pending_intake_control!,
      input.now,
    );
    current = withPendingIntakeControl(current, prepared);
    current = withPendingAnswerResolution(current, terminal);
    return intakeControlOrchestrationResult({
      session: current,
      control: prepared,
      answer_event: input.answer_event,
      persist_error: "pending_answer_resolution_rejected",
      outcome: "planned",
    });
  }
  const planned = await input.planFromState(current, understanding, input.now);
  const session = withPendingAnswerResolution(planned.session, terminal);
  return {
    session,
    outcome: outcomeFromPlanResult(planned),
    ask_error: planned.planner_block
      ? `${planned.planner_block.reason_code}:${planned.planner_block.detail}`
      : undefined,
    answer_event: input.answer_event,
    understanding: planned.understanding,
    plan: planned.plan,
    authorized_question: planned.authorized_question,
    persist_error: "pending_answer_resolution_rejected",
  };
}

/**
 * Deterministic Catalog-scoped fallback for open blocking report needs (DIR-based).
 * Must still pass DDR association + Blueprint scope/depth/budget/NA via
 * buildAdaptiveQuestionPlan validation — never a free-form substitute.
 * Ordinary candidates require the same SSOT need_ids binding.
 */
export function tryCatalogFallbackForOpenBlocking(input: {
  dc: NonNullable<POJUSessionState["decision_context"]>;
  blueprint: NonNullable<POJUSessionState["decision_blueprint"]>;
  understanding: UnderstandingState;
  budget: UnderstandingState["budget"];
  now: string;
  scoring_path: string;
}): { plan: AdaptiveQuestionPlan | null; last_reject: string | null } {
  const needs = openBlockingReportNeeds(input.understanding).slice().sort((a, b) => {
    const pr = (p: "P0" | "P1" | "P2") => (p === "P0" ? 0 : p === "P1" ? 1 : 2);
    const d = pr(a.priority) - pr(b.priority);
    if (d !== 0) return d;
    return a.dir_id.localeCompare(b.dir_id);
  });
  const mustContinue = new Set(needs.map((n) => n.dir_id));
  let last_reject: string | null = null;
  for (const need of needs) {
    const gap =
      need.gap_type === "unknown" ||
      need.gap_type === "partial" ||
      need.gap_type === "conflict" ||
      need.gap_type === "declined"
        ? need.gap_type
        : "unknown";
    const canonical = buildCatalogFallbackCanonicalForDir({
      dir_id: need.dir_id,
      dc: input.dc,
      blueprint: input.blueprint,
      budget: input.budget,
      must_continue_dir_ids: mustContinue,
      gap_type: gap,
      priority: need.priority,
      may_affect_p5_ranking: need.may_affect_p5_ranking,
    });
    if (!canonical.ok) {
      last_reject = canonical.reason;
      continue;
    }
    const c = canonical.canonical;
    const ranked = rankedCandidateFromCatalogFallbackCanonical(c);
    const built = buildAdaptiveQuestionPlan({
      dc: input.dc,
      blueprint: input.blueprint,
      selected: ranked,
      budget: input.budget,
      now: input.now,
      scoring_path: input.scoring_path,
      last_sent_question_text:
        input.understanding.last_sent_question?.question_text ?? null,
    });
    if (built.validation.ok) {
      return { plan: built.plan, last_reject: null };
    }
    last_reject = `fallback_reject:${built.validation.reason_code}:${need.dir_id}`;
  }
  return { plan: null, last_reject };
}

/**
 * Run one adaptive collecting turn.
 * When `statement` is empty and `init_only`, only ensures Blueprint + first plan.
 */

export type AdaptiveTurnTestHooks = {
  /** @internal Test-only. Runs immediately before each Understanding build. */
  beforeUnderstandingBuild?: () => void;
  /**
   * @internal Test-only C1 substitute for Conflict-clarification persist.
   * When omitted (production default), persistDcLifecycleChange is used.
   * Must never be set outside tests.
   */
  conflictClarifyPersist?: (
    previous: POJUSessionState,
    nextDcSession: POJUSessionState,
    idempotency_key: string,
  ) => Promise<{ session: POJUSessionState; committed: boolean; error?: string }>;
  /**
   * @internal Test-only C1 substitute for pending-bind persist.
   * When omitted (production default), persistDcLifecycleChange is used.
   * Must never be set outside tests.
   */
  pendingBindPersist?: (
    previous: POJUSessionState,
    nextDcSession: POJUSessionState,
    idempotency_key: string,
  ) => Promise<{ session: POJUSessionState; committed: boolean; error?: string }>;
  /**
   * @internal Test-only legacy Answer Interpretation substitute.
   * Ordinary / intake-control semantic paths use primaryQaModel instead (DI21-B).
   * Retained for any residual special-case hooks in older tests.
   * Must never be set outside tests.
   */
  interpretAnswerModel?: import("./answer-interpretation-model").AnswerInterpretationModelHook;
  /**
   * @internal Test-only C1 substitute for intake-control clarification persist.
   * When omitted (production default), persistDcLifecycleChange is used.
   * Must never be set outside tests. Not a production bypass.
   */
  intakeControlPersist?: (
    previous: POJUSessionState,
    nextDcSession: POJUSessionState,
    idempotency_key: string,
  ) => Promise<{ session: POJUSessionState; committed: boolean; error?: string }>;
  /**
   * @internal Test-only Understanding / response model substitute.
   * Legacy dual-call path only — ordinary DI2.1 turns use primaryQaModel.
   */
  understandingResponseModel?: UnderstandingModelTestHook;
  /**
   * @internal Test-only DI2.1 Primary Q&A substitute (joint interpretation + understanding).
   */
  primaryQaModel?: PrimaryQaTestHook;
  /**
   * @internal Test-only request-scoped substitute for callQaGptLunaJson after
   * real USER payload build. Prefer this over any module-global mock.
   */
  primaryQaLunaCaller?: PrimaryQaLunaCaller;
  /**
   * @internal Test-only request-scoped E1 light Primary dependency.
   * When present on an ordinary collecting turn, an init_only first ask, or a
   * dedicated conflict-clarification / pending-answer / pending-control turn,
   * the existing Primary call site invokes generateLightInterviewPrimaryTurn
   * with this lunaCaller. Production omits this hook; uninjected turns keep
   * generatePrimaryQaTurn. Must never be set from client params, headers, or
   * environment switches.
   */
  lightInterviewPrimaryE1?: {
    reviewProposal?: ReviewProposal;
    modelLed?: boolean;
    allowOutputCorrection?: boolean;
    lunaCaller: PrimaryQaLunaCaller;
    /**
     * @internal Test-only request-scoped PFA substitute. Forwarded only at the
     * first-round candidate and ordinary E1 kick sites. Production omits this;
     * never set from client params, headers, or environment switches.
     */
    personalFeatureLunaCaller?: QaPersonalFeatureLunaCaller;
  };
  /**
   * @internal Request-scoped opening capture written by the init_only E1
   * call. Bootstrap reads verified byproducts only after e1.ok.
   */
  lightInterviewOpeningCapture?: {
    repairPlan?: (session: POJUSessionState, gaps: string[]) => Promise<AdaptiveTurnResult | undefined>;
    light_output: unknown;
    primary_parse_ok: boolean;
    volunteered_evidence: LightInterviewVolunteeredEvidenceItem[];
    e1_ok: boolean;
  };
  /**
   * @internal Test-only C1 substitute for ordinary collect DC persist.
   * When omitted (production default), persistDcLifecycleChange is used.
   * Must never be set outside tests.
   */
  dcCollectPersist?: (
    previous: POJUSessionState,
    nextDcSession: POJUSessionState,
    idempotency_key: string,
  ) => Promise<{ session: POJUSessionState; committed: boolean; error?: string }>;
  /**
   * @internal Test-only DI21-H H2-R4/R5 — exercise real ranked-set / plan
   * validators after Need authorization. Omitted in production; never changes
   * default authorization rules when unset.
   *
   * R5: injects mutate validator *inputs/outputs* after real calls — they must
   * not short-circuit to askAuthFailed before ranked lookup / plan build.
   */
  formalAskFinalValidationInject?: {
    /**
     * After real planNextAskFromCandidates(), exclude selectedId from ranked
     * so the production find() returns null → candidate_not_in_ranked_set.
     */
    force_not_in_ranked_set?: boolean;
    /**
     * After real ranked hit, call buildAdaptiveQuestionPlan with
     * __test_force_validation_reject so validator returns ok===false.
     */
    force_scope_budget_reject?: string;
    /**
     * Code Gate Need-authorized, then run Gate candidate through the same
     * ranked + buildAdaptiveQuestionPlan path with forced validator reject.
     */
    force_code_gate_final_reject?: string;
    /**
     * Force no formal ask: clear leftover Code Gate plan before Gate decide
     * (empty Primary prefs + no Gate → ready_no_question).
     */
    force_no_formal_ask?: boolean;
    /**
     * H3-R2-FU1 test-only: replace the turn plan with a genuine current
     * cq_fallback_* plan before Primary INPUT / formal authorization so the
     * production rebuild path can be exercised without depending on L2 emptiness.
     */
    seed_catalog_fallback_plan?: AdaptiveQuestionPlan;
    /**
     * Optional mutable observer filled by continueEnrich (tests only).
     */
    __observe?: {
      need_authorized?: boolean;
      ranked_ran?: boolean;
      ranked_hit_before_filter?: boolean;
      ranked_hit?: boolean;
      plan_builder_ran?: boolean;
      plan_validation_ok?: boolean;
      plan_validation_reason?: string;
    };
  };
  /**
   * @internal Test-only request-scoped volunteered evidence from the same
   * Primary output. Production omits this hook; default writes stay unchanged.
   */
  lightInterviewVolunteeredEvidence?: () =>
    | readonly LightInterviewVolunteeredEvidenceItem[]
    | null;
  /**
   * @internal Test-only request-scoped D1 candidate handlers. Production
   * omits this hook; default interpretation stays the BASE full-raw path.
   * Volunteered writes and last-answer acceptance run only when both this
   * hook and lightInterviewDeliveryPolicy are present.
   */
  lightInterviewD1Candidate?: {
    canAcceptExistingAnswer: (input: {
      session: POJUSessionState;
      now: string;
      source_turn_id?: string | null;
    }) => LightInterviewAnswerAcceptResult;
    projectGroundedWrites: (event: AnswerEvent, rawUserStatement?: string) => AnswerEvent;
    volunteeredWritesAllowed: (input: {
      classification: string;
      unresolved_count: number;
      dedicated_active: boolean;
    }) => boolean;
    mergeVolunteeredWrites: (input: {
      event: AnswerEvent;
      session: POJUSessionState;
      source_turn_id: string;
      items: readonly LightInterviewVolunteeredEvidenceItem[];
    }) => {
      event: AnswerEvent;
      bindings: readonly AnswerVolunteeredBinding[];
      rejected: Array<{ need_id: string; role_code: string; reason: string }>;
      ok: boolean;
      reason: string | null;
    };
    attachVolunteeredBindings: (
      session: POJUSessionState,
      sourceTurnId: string,
      bindings: readonly AnswerVolunteeredBinding[],
    ) => { session: POJUSessionState; ok: boolean; reason: string | null };
    validateD1Correction?: LightInterviewD1CorrectionValidator;
    parsedCorrectionTarget?: () => { target_fact_id: string; role_code: string } | null;
    needAllowedByCurrentGaps?: (
      needId: string,
      gapNeedIds: readonly string[],
    ) => boolean;
  };
  /**
   * @internal Request-scoped light-interview review-update dependency.
   * Holds one real D2 instance for a session. Production omits this.
   * Must never be set from HTTP body, environment switches, or a global map.
   */
  lightInterviewReviewUpdate?: LightInterviewReviewUpdateHook;
  /**
   * @internal Test-only request-scoped light-interview delivery derivation.
   * May only return stage / gap / continue-ordinary-ask decisions computed
   * from the real session. Must not invent plans, ASR, facts, or authorization.
   * Omitted in production; default path is unchanged when unset.
   */
  lightInterviewDeliveryPolicy?: (input: {
    refinement?: PartialAnswerRefinement;
    session: POJUSessionState;
    understanding: UnderstandingState;
    now: string;
    phase: "pre_primary_refresh" | "post_dc_rejudge" | "pre_ask_authorization";
    persist_ok: boolean;
    answered_source_turn_id: string | null;
  }) =>
    | Promise<{
        disposition: "continue_collecting" | "ready_for_review" | "dedicated_flow" | "blocked";
        continue_ordinary_ask: boolean;
        stop_ordinary_ask: boolean;
        material_gap_need_ids: string[];
      } | null>
    | {
        disposition: "continue_collecting" | "ready_for_review" | "dedicated_flow" | "blocked";
        continue_ordinary_ask: boolean;
        stop_ordinary_ask: boolean;
        material_gap_need_ids: string[];
      }
    | null;
};

type LightInterviewDeliveryPolicyResult = NonNullable<
  Awaited<
    ReturnType<NonNullable<AdaptiveTurnTestHooks["lightInterviewDeliveryPolicy"]>>
  >
>;

type LightInterviewDeliveryPlanOpts = {
  continue_ordinary_ask: boolean;
  stop_ordinary_ask: boolean;
};

async function deriveLightInterviewDeliveryPolicy(input: {
  refinement?: PartialAnswerRefinement;
  test_hooks?: AdaptiveTurnTestHooks;
  session: POJUSessionState;
  understanding: UnderstandingState;
  now: string;
  phase: "pre_primary_refresh" | "post_dc_rejudge" | "pre_ask_authorization";
  persist_ok: boolean;
  answered_source_turn_id: string | null;
}): Promise<LightInterviewDeliveryPolicyResult | null> {
  const hook = input.test_hooks?.lightInterviewDeliveryPolicy;
  if (!hook) return null;
  const policy = (await hook({
      refinement: input.refinement,
      session: input.session,
      understanding: input.understanding,
      now: input.now,
      phase: input.phase,
      persist_ok: input.persist_ok,
      answered_source_turn_id: input.answered_source_turn_id,
    })) ?? null;
  const proposal=input.test_hooks?.lightInterviewPrimaryE1?.reviewProposal;
  if (input.test_hooks?.lightInterviewPrimaryE1?.modelLed && policy?.continue_ordinary_ask && input.persist_ok && input.phase==="pre_ask_authorization" &&
      input.answered_source_turn_id && !input.test_hooks?.lightInterviewOpeningCapture) {
    const prerequisite=interviewPrerequisite(input.session,policy.material_gap_need_ids);
    if (prerequisite) return {...policy,material_gap_need_ids:[prerequisite]};
  }
  const selected = proposal?.selected;
  if (!policy || !selected || !input.persist_ok ||
      !["continue_collecting","ready_for_review"].includes(policy.disposition) ||
      !canSendAnotherOrdinaryQuestion(input.session) ||
      !conditionalQuestionIds(input.session).includes(selected)) return policy;
  return {...policy, disposition:"continue_collecting", continue_ordinary_ask:true,
    stop_ordinary_ask:false, material_gap_need_ids:[...new Set([...policy.material_gap_need_ids,selected])]};
}

function overlayUnderstandingForDelivery(
  understanding: UnderstandingState,
  policy: LightInterviewDeliveryPolicyResult | null,
): UnderstandingState {
  if (!policy) return understanding;
  // Section coverage alone is not permission to present a final review.
  if (policy.disposition !== "ready_for_review" &&
      understanding.current_intake_layer === "final_understanding_review") {
    understanding = { ...understanding, current_intake_layer: "report_details" };
  }
  if (policy.disposition === "dedicated_flow") return understanding;
  if (policy.continue_ordinary_ask) {
    return {
      ...understanding,
      readiness: {
        ...understanding.readiness,
        verdict: "continue",
        can_ask: true,
        reasons: [
          ...understanding.readiness.reasons,
          "light_interview_delivery_continue_collecting",
        ],
      },
    };
  }
  if (policy.stop_ordinary_ask) {
    return {
      ...understanding,
      readiness: {
        ...understanding.readiness,
        verdict:
          policy.disposition === "ready_for_review"
            ? "ready_for_final_confirm"
            : understanding.readiness.verdict,
        can_ask: false,
        reasons: [
          ...understanding.readiness.reasons,
          `light_interview_delivery_${policy.disposition}`,
        ],
      },
    };
  }
  return understanding;
}

/**
 * Request-scoped Primary lifecycle for this runAdaptiveQuestionTurn() call only.
 * Never module-global: early returns / concurrent replays must not leak or cross-read.
 *
 * Distinguishes "not yet invoked" from "invoked but discarded" so enrich cannot
 * fire a second generation merely because primaryOutput was cleared.
 */
type Di21PrimaryRequestScope = {
  repairQuestion?: QuestionRepair;
  refinement?: PartialAnswerRefinement;
  primaryOutput: PrimaryQaModelOutput | null;
  continuation?: PrimaryQaModelOutput;
  committedAspectTurn?:string;
  clarificationLead?: string;
  repairConflict?: LightInterviewPrimaryTurnResult["repairConflict"];
  clarification?: LightInterviewPrimaryTurnResult["clarification"];
  alternative?: LightInterviewPrimaryTurnResult["alternative"];
  /** True after generatePrimaryQaTurn was attempted (success or failure). */
  invoked: boolean;
};

function lightInterviewCandidateHooksComplete(
  hooks: AdaptiveTurnTestHooks | undefined,
): boolean {
  return Boolean(
    hooks?.lightInterviewPrimaryE1?.lunaCaller &&
      hooks.lightInterviewDeliveryPolicy &&
      hooks.lightInterviewD1Candidate,
  );
}

type DedicatedLightInterviewFlow =
  | "conflict_clarification"
  | "pending_answer"
  | "pending_control";

function dedicatedPrimaryFailure(input: {
  reason: string;
  detail: string;
  profile?: Extract<PrimaryQaResult, { ok: false }>["profile"];
  call_meta?: Extract<PrimaryQaResult, { ok: false }>["call_meta"];
  answer_interpretation_context?: Extract<
    PrimaryQaResult,
    { ok: false }
  >["answer_interpretation_context"];
}): Extract<PrimaryQaResult, { ok: false }> {
  return {
    ok: false,
    reason: input.reason,
    detail: input.detail,
    primary_partial: primaryTransportFailurePartial(),
    profile: input.profile ?? emptyPrimaryProfileStub(),
    call_meta: input.call_meta ?? {
      source: "openrouter",
      provider: null,
      model: null,
      latency_ms: 0,
      attempt_count: 1,
      model_status: "model_failed",
    },
    answer_interpretation_context: input.answer_interpretation_context ?? null,
  };
}

function dedicatedSpecialContext(
  e1: LightInterviewPrimaryTurnResult,
): Record<string, unknown> | null {
  const special = e1.request?.special;
  if (!special || typeof special !== "object") return null;
  const context = special.context;
  if (!context || typeof context !== "object" || Array.isArray(context)) {
    return null;
  }
  return context as Record<string, unknown>;
}

function sameDedicatedIdSet(
  left: readonly string[],
  right: readonly string[],
): boolean {
  if (left.length !== right.length) return false;
  const a = [...left].sort();
  const b = [...right].sort();
  return a.every((value, index) => value === b[index]);
}

function dedicatedLightInterviewIdentityOk(input: {
  expectedFlow: DedicatedLightInterviewFlow;
  session: POJUSessionState;
  e1: LightInterviewPrimaryTurnResult;
}): { ok: true } | { ok: false; detail: string } {
  if (input.e1.flow !== input.expectedFlow) {
    return { ok: false, detail: "light_interview_dedicated_flow_mismatch" };
  }
  const special = input.e1.request?.special;
  if (!special || special.mode !== input.expectedFlow) {
    return { ok: false, detail: "light_interview_dedicated_context_missing" };
  }
  const context = dedicatedSpecialContext(input.e1);
  if (!context) {
    return { ok: false, detail: "light_interview_dedicated_context_missing" };
  }
  if (input.expectedFlow === "conflict_clarification") {
    const target =
      input.session.decision_understanding?.last_sent_question
        ?.conflict_clarification ?? null;
    const conflictId =
      typeof context.conflict_id === "string" ? context.conflict_id : "";
    const factIds = Array.isArray(context.authorized_fact_ids)
      ? context.authorized_fact_ids.filter(
          (row): row is string => typeof row === "string",
        )
      : [];
    if (
      !target ||
      conflictId !== target.conflict_id ||
      !sameDedicatedIdSet(factIds, target.fact_ids)
    ) {
      return { ok: false, detail: "light_interview_dedicated_identity_mismatch" };
    }
    return { ok: true };
  }
  if (input.expectedFlow === "pending_answer") {
    const itemId = typeof context.item_id === "string" ? context.item_id : "";
    const sourceTurnId =
      typeof context.source_turn_id === "string" ? context.source_turn_id : "";
    const item = (
      input.session.pending_answer_resolution?.unresolved_items ?? []
    ).find((row) => row.item_id === itemId);
    if (!item || item.source_turn_id !== sourceTurnId) {
      return { ok: false, detail: "light_interview_dedicated_identity_mismatch" };
    }
    return { ok: true };
  }
  const itemId = typeof context.item_id === "string" ? context.item_id : "";
  const controlKind =
    typeof context.control_kind === "string" ? context.control_kind : "";
  const item = (input.session.pending_intake_control?.items ?? []).find(
    (row) => row.item_id === itemId,
  );
  if (!item || item.kind !== controlKind) {
    return { ok: false, detail: "light_interview_dedicated_identity_mismatch" };
  }
  return { ok: true };
}

/**
 * Dedicated Primary call. Uninjected turns keep generatePrimaryQaTurn.
 * Injected but incomplete candidate deps fail closed with no E1 or old call.
 * Complete deps call E1 once and reject flow/context identity mismatch.
 * Dedicated byproducts are not consumed here.
 */
async function invokeDedicatedLightInterviewPrimary(input: {
  session: POJUSessionState;
  understanding: UnderstandingState;
  statement: string;
  source_turn_id: string;
  locale?: string;
  now: string;
  signal?: AbortSignal;
  plan: AdaptiveQuestionPlan | null;
  legal_candidates: ReturnType<typeof buildLegalCandidatesForUnderstanding>;
  test_hooks?: AdaptiveTurnTestHooks;
  expectedFlow: DedicatedLightInterviewFlow;
  scope?: Di21PrimaryRequestScope;
}): Promise<PrimaryQaResult & Pick<LightInterviewPrimaryTurnResult,"continuation">> {
  const e1Hook = input.test_hooks?.lightInterviewPrimaryE1;
  if (!e1Hook) {
    return generatePrimaryQaTurn({
      session: input.session,
      understanding: input.understanding,
      plan: input.plan,
      legal_candidate_ids: input.legal_candidates.map((row) => row.candidate_id),
      legal_candidates: input.legal_candidates,
      locale: input.locale,
      init_only: false,
      user_statement: input.statement,
      source_turn_id: input.source_turn_id,
      signal: input.signal,
      testHook: input.test_hooks?.primaryQaModel,
      testLunaCaller: input.test_hooks?.primaryQaLunaCaller,
    });
  }
  if (!lightInterviewCandidateHooksComplete(input.test_hooks)) {
    return dedicatedPrimaryFailure({
      reason: "call_failed",
      detail: "light_interview_candidate_incomplete",
    });
  }
  const e1 = await generateLightInterviewPrimaryTurn({
    session: input.session,
    understanding: input.understanding,
    user_statement: input.statement,
    source_turn_id: input.source_turn_id,
    locale:
      input.locale?.trim() || input.session.locked_output_locale || "zh",
    init_only: false,
    now: input.now,
    reviewProposal: e1Hook.reviewProposal,
    modelLed: e1Hook.modelLed,
    allowOutputCorrection: e1Hook.modelLed && e1Hook.allowOutputCorrection,
    onQuestionRepair:repair=>{if (input.scope) input.scope.repairQuestion=repair;},
    signal: input.signal,
    lunaCaller: e1Hook.lunaCaller,
  });
  if (!e1.ok) return e1;
  const identity = dedicatedLightInterviewIdentityOk({
    expectedFlow: input.expectedFlow,
    session: input.session,
    e1,
  });
  if (!identity.ok) {
    return dedicatedPrimaryFailure({
      reason: "call_failed",
      detail: identity.detail,
      profile: e1.profile,
      call_meta: e1.call_meta,
      answer_interpretation_context: e1.answer_interpretation_context,
    });
  }
  return e1;
}

function markPrimaryInvoked(scope: Di21PrimaryRequestScope): void {
  scope.invoked = true;
}

function stashPrimaryOutput(
  scope: Di21PrimaryRequestScope,
  output: PrimaryQaModelOutput,
): void {
  scope.invoked = true;
  scope.primaryOutput = output;
}

/** Clear usable output but keep invoked=true so enrich will not re-call Primary. */
function discardPrimaryOutput(scope: Di21PrimaryRequestScope): void {
  scope.invoked = true;
  scope.primaryOutput = null;
  delete scope.refinement;
  delete scope.repairQuestion;
  delete scope.alternative;
}

type AdaptiveTurnInput = {
  session: POJUSessionState;
  statement: string;
  source_turn_id: string;
  now: string;
  /** Skip answer interpretation; plan from current DC (session init / first ask). */
  init_only?: boolean;
  /** @internal Test-only fault injection. Omitted in production. */
  test_hooks?: AdaptiveTurnTestHooks;
  locale?: string;
  signal?: AbortSignal;
};

export async function runAdaptiveQuestionTurn(
  input: AdaptiveTurnInput,
): Promise<AdaptiveTurnResult> {
  const primaryScope: Di21PrimaryRequestScope = {
    primaryOutput: null,
    invoked: false,
  };
  try {
    const result = await runAdaptiveQuestionTurnInner(input, primaryScope);
    const closed = await closeBlockedClarifications(result, input);
    // Pending plans own the question. Carry the validated lead and only
    // choices bound to that exact aspect, never the discarded investigation.
    if (primaryScope.clarificationLead && closed.outcome === "planned" &&
        closed.authorized_question && closed.plan &&
        (isPendingClarificationPlan(closed.plan) || isIntakeControlPlan(closed.plan) ||
          closed.plan.conflict_clarification)) {
      const control = closed.session.pending_intake_control;
      const item = control && nextPendingControlItem(control);
      const choiceSet = primaryScope.clarification;
      const modelLed = input.test_hooks?.lightInterviewPrimaryE1?.modelLed;
      const matches = choiceSet && isIntakeControlPlan(closed.plan) &&
        control?.clarification_plan_id === closed.plan.plan_id &&
        item?.source_turn_id === input.source_turn_id &&
        ((item.kind==="unresolved_aspect" && item.text===choiceSet.aspect &&
            buildIntakeControlPlan({session:closed.session,control,item,now:closed.plan.built_at})?.plan_id===closed.plan.plan_id) ||
          (item.kind==="goal_change" && item.proposed_decision_target &&
           choiceSet.aspect.includes(item.proposed_decision_target)));
      if (modelLed && matches && control && closed.understanding) {
        // Retain the item's source, plan id, budget and claim. The same
        // question must reach the transcript, the plan and the next ASR.
        const plan = {...closed.plan,question_text:choiceSet.question ?? choiceSet.aspect};
        const session = sessionWithIntakeControlPlan(closed.session,
          {...control,clarification_plan:plan},plan);
        return {...closed,session,plan,understanding:session.decision_understanding!,
          authorized_question:plan.question_text,model_response_text:primaryScope.clarificationLead,
          suggested_replies:choiceSet.suggestions};
      }
      if (modelLed && closed.plan.conflict_clarification && closed.understanding) {
        const target = closed.plan.conflict_clarification;
        const dc = closed.session.decision_context;
        const facts = target.fact_ids.map(id=>dc?.reality_facts.find(f=>f.fact_id===id));
        // Cite the actual alternatives required by the conflict guard; never
        // splice ordinary suggestions into an unrelated conflict question.
        if (closed.answer_event?.classification==="contradiction" &&
            facts.every(f=>f?.statement.trim()) &&
            facts.some(f=>f?.source_turn_id===input.source_turn_id)) {
          const pair = choiceSet ?? await primaryScope.repairConflict?.(facts.map(f=>f!.statement));
          if (!pair || input.signal?.aborted) {
            return {...closed, ...stageModelTurn(closed.session,closed.understanding),outcome:"planner_blocked",
              model_response_text:primaryScope.clarificationLead,suggested_replies:undefined,
              ask_error:"conflict_question_unavailable"};
          }
          const question = facts.map(f=>"“"+f!.statement+"”").join("\n")+"\n\n"+pair.aspect;
          const plan = {...closed.plan,question_text:question};
          const understanding = {...closed.understanding,next_question_plan:plan};
          return {...closed,plan,understanding,authorized_question:question,
            session:withUnderstanding(closed.session,understanding,plan,null),
            model_response_text:primaryScope.clarificationLead,suggested_replies:pair.suggestions};
        }
      }
      return { ...closed, model_response_text: primaryScope.clarificationLead,
        suggested_replies: matches ? choiceSet.suggestions : undefined };
    }
    // New interviews have just one final ask owner, including after a
    // successful clarification. Only a committed resolution can release
    // the conditional pair. A retry or rejected item has no such marker.
    if (input.test_hooks?.lightInterviewPrimaryE1?.modelLed &&
        primaryScope.committedAspectTurn === input.source_turn_id && !closed.persist_error &&
        !isActivePendingAnswerResolution(closed.session.pending_answer_resolution) &&
        !isActivePendingIntakeControl(closed.session.pending_intake_control) &&
        !closed.plan?.conflict_clarification) {
      primaryScope.primaryOutput = primaryScope.continuation ?? primaryScope.primaryOutput;
      return await enrichOrdinaryTurnWithUnderstandingModel(closed,input,primaryScope);
    }
    // Older pending-bind items keep the original idempotency proof.
    const resume = primaryScope.continuation;
    if (resume && input.source_turn_id && closed.understanding &&
        (!closed.persist_error || closed.persist_error === "pending_answer_resolution_rejected") &&
        ((primaryScope.committedAspectTurn===input.source_turn_id && !closed.persist_error) ||
          closed.session.decision_context_idempotency_keys?.includes(
            pendingAnswerClarificationTurnKey(closed.session.session_id,input.source_turn_id))) &&
        !isActivePendingAnswerResolution(closed.session.pending_answer_resolution) &&
        !isActivePendingIntakeControl(closed.session.pending_intake_control) &&
        !closed.plan?.conflict_clarification && !isPendingClarificationPlan(closed.plan) &&
        !isIntakeControlPlan(closed.plan)) {
      const policy = await deriveLightInterviewDeliveryPolicy({
        test_hooks:input.test_hooks, session:closed.session, understanding:closed.understanding,
        now:input.now, phase:"pre_ask_authorization", persist_ok:true,
        answered_source_turn_id:input.source_turn_id,
      });
      if (policy?.continue_ordinary_ask &&
          policy.material_gap_need_ids.includes(resume.investigation_path.selected_need_id ?? "")) {
        const understanding = overlayUnderstandingForDelivery(closed.understanding,policy);
        const intake_layer = understanding.current_intake_layer ?? null;
        return continueEnrichAfterPrimary({
          result:{...closed,plan:null,authorized_question:null,ask_error:undefined,persist_error:undefined},
          input,understanding,primaryOutput:resume,intake_layer,must_ask:true,
          legal_candidates:buildLegalCandidatesForUnderstanding({
            session:closed.session,plan:null,intake_layer,locale:input.locale,
          }),
        });
      }
    }
    return await enrichOrdinaryTurnWithUnderstandingModel(
      closed,
      input,
      primaryScope,
    );
  } finally {
    primaryScope.primaryOutput = null;
    primaryScope.invoked = false;
  }
}

function shouldEnrichWithUnderstandingModel(result: AdaptiveTurnResult): boolean {
  if (
    result.outcome !== "planned" &&
    result.outcome !== "ready_no_question"
  ) {
    return false;
  }
  if (!result.understanding) return false;
  if (
    result.persist_error === "idempotent_skip" ||
    result.persist_error === "turn_already_mapped"
  ) {
    return false;
  }
  // Active pending bind / intake-control owns the next ask — never let a
  // pre-write Primary preference or readiness overlay replace it.
  if (isActivePendingAnswerResolution(result.session.pending_answer_resolution)) {
    return false;
  }
  if (isActivePendingIntakeControl(result.session.pending_intake_control)) {
    return false;
  }
  const plan = result.plan;
  if (plan && (isPendingClarificationPlan(plan) || isIntakeControlPlan(plan))) {
    return false;
  }
  // Conflict-clarification plans keep code wording; ordinary investigation must be model-authored.
  if (plan?.conflict_clarification) return false;
  // Off-topic / invalid: Primary may have run for classification, but must not author the next ask.
  const cls = result.answer_event?.classification;
  if (cls === "off_topic" || cls === "invalid_input") return false;
  // Goal/topic confirm/decline is deterministic in this turn — do not invent a Primary ask.
  const pe = result.persist_error ?? "";
  if (
    pe.startsWith("goal_change_") ||
    pe.startsWith("topic_reassessment_") ||
    pe === "pending_intake_control_goal_change_declined" ||
    pe === "pending_intake_control_topic_reassessment_declined"
  ) {
    return false;
  }
  return true;
}

/** True when this source_turn_id already wrote DC / was C1-committed — skip Primary. */
function ordinarySourceTurnAlreadyApplied(
  session: POJUSessionState,
  sourceTurnId: string,
): boolean {
  const turnId = sourceTurnId.trim();
  if (!turnId) return false;
  const collectKey = `dc_collect:${session.session_id}:${turnId}`;
  if ((session.decision_context_idempotency_keys ?? []).includes(collectKey)) {
    return true;
  }
  const dc = session.decision_context;
  if (!dc) return false;
  if (dc.reality_facts.some((f) => f.source_turn_id === turnId)) return true;
  if (dc.constraints.some((c) => c.source_turn_id === turnId)) return true;
  return false;
}

async function idempotentOrdinaryReplayResult(input: {
  session: POJUSessionState;
  source_turn_id: string;
  now: string;
  persist_error: string;
  buildUnderstanding: (
    args: Parameters<typeof buildUnderstandingState>[0],
  ) => UnderstandingState;
  planFromState: typeof planFromState;
}): Promise<AdaptiveTurnResult> {
  let current = activateNextBlueprintPriorityBand(input.session, input.now);
  const understanding = input.buildUnderstanding({
    session: current,
    blueprint: current.decision_blueprint!,
    now: input.now,
    last_answer_event_id:
      current.decision_understanding?.last_answer_event_id ?? null,
  });
  const planned = await input.planFromState(current, understanding, input.now);
  const lastSent =
    current.decision_understanding?.last_sent_question ??
    planned.understanding.last_sent_question ??
    null;
  const existingPlan =
    current.adaptive_ask_plan ??
    current.decision_understanding?.next_question_plan ??
    null;
  if (existingPlan && lastSent && lastSent.plan_id === existingPlan.plan_id) {
    const recovered: UnderstandingState = {
      ...planned.understanding,
      next_question_plan: existingPlan,
      last_sent_question: lastSent,
      budget: current.decision_understanding?.budget ?? planned.understanding.budget,
    };
    return {
      session: withUnderstanding(
        current,
        recovered,
        existingPlan,
        current.intake_ask_plan ?? null,
      ),
      outcome: "idempotent_replay",
      answer_event: null,
      understanding: recovered,
      plan: existingPlan,
      authorized_question: lastSent.question_text,
      persist_error: input.persist_error,
      model_response_text: undefined,
      suggested_replies: undefined,
    };
  }
  return {
    session: planned.session,
    outcome: "idempotent_replay",
    answer_event: null,
    understanding: planned.understanding,
    plan: planned.plan,
    authorized_question: planned.authorized_question,
    persist_error: input.persist_error,
    ask_error: planned.planner_block
      ? `${planned.planner_block.reason_code}:${planned.planner_block.detail}`
      : undefined,
    model_response_text: undefined,
    suggested_replies: undefined,
  };
}

/** @internal Exported for H3-R1 INPUT-8 / soft-open boundary tests. */
export function buildLegalCandidatesForUnderstanding(input: {
  session: POJUSessionState;
  plan: AdaptiveQuestionPlan | null;
  intake_layer?: IntakeLayerFocus | null;
  locale?: string;
}): Array<{
  candidate_id: string;
  direction_id: string;
  dir_ids: string[];
  ddr_ids: string[];
  need_ids: string[];
  fact_role_codes: string[];
  intake_layer: string | null;
  report_page_ids: string[];
  report_section_ids: string[];
  missing_info: string;
  decision_value: string;
  expected_info: string;
  decision_value_detail: string;
  evidence_requirements: string;
  why_it_matters: string;
  template_question: string;
}> {
  const dc = input.session.decision_context;
  const blueprint = input.session.decision_blueprint;
  const locale = input.locale ?? input.session.locked_output_locale ?? "zh";
  // H3-R1: intake_layer arg / session current_intake_layer are Gate progress
  // context only — not a hard candidate allowlist (purpose/Blueprint/Need stay).
  if (!dc || !blueprint) {
    if (!input.plan) return [];
    const purpose = formatReportPurposeForPrompt(input.plan.dir_ids, locale);
    return [
      {
        candidate_id: input.plan.candidate_id,
        direction_id: input.plan.direction_id,
        dir_ids: [...input.plan.dir_ids],
        ddr_ids: [...input.plan.ddr_ids],
        need_ids: [...(input.plan.need_ids ?? [])],
        fact_role_codes: [...(input.plan.fact_role_codes ?? [])],
        intake_layer: purpose.intake_layer,
        report_page_ids: purpose.report_pages,
        report_section_ids: purpose.report_section_ids,
        missing_info: input.plan.missing_info,
        decision_value: input.plan.decision_value,
        expected_info: input.plan.expected_info,
        decision_value_detail: input.plan.decision_value,
        evidence_requirements: purpose.required_precondition
          ? "user_evidence_required"
          : "optional_or_bounded",
        why_it_matters: purpose.report_purpose || input.plan.ask_now_reason,
        template_question: input.plan.question_text,
      },
    ];
  }
  type LegalRow = {
    candidate_id: string;
    direction_id: string;
    dir_ids: string[];
    ddr_ids: string[];
    need_ids: string[];
    fact_role_codes: string[];
    intake_layer: string | null;
    report_page_ids: string[];
    report_section_ids: string[];
    missing_info: string;
    decision_value: string;
    expected_info: string;
    decision_value_detail: string;
    evidence_requirements: string;
    why_it_matters: string;
    template_question: string;
  };

  const budget =
    input.session.decision_understanding?.budget ??
    defaultBudget(input.session, blueprint);
  // H3-R2: L2 is the only ordinary backfill / lookup source (not raw L1).
  const plannable = preparePlannableIntakeCandidates({
    dc,
    blueprint,
    budget,
  });
  const byId = new Map(plannable.map((c) => [c.candidate_id, c]));
  const rankedIds = input.session.intake_ask_plan?.ranked_candidate_ids ?? [];

  const pushOrdinary = (
    c: (typeof plannable)[number],
    template_question: string,
    whyFallback?: string,
  ): LegalRow => {
    const dirId = c.dir_ids[0] ?? "";
    const purpose = formatReportPurposeForPrompt(c.dir_ids, locale);
    return {
      candidate_id: c.candidate_id,
      direction_id: dirId
        ? directionIdForDir(blueprint, dirId)
        : "DIRN-DEFINITION",
      dir_ids: [...c.dir_ids],
      ddr_ids: [...c.ddr_ids],
      need_ids: [...(c.need_ids ?? [])],
      fact_role_codes: [...(c.fact_role_codes ?? [])],
      intake_layer: purpose.intake_layer,
      report_page_ids: purpose.report_pages,
      report_section_ids: purpose.report_section_ids,
      missing_info: c.kind,
      decision_value: c.impact.decision_critical
        ? "decision_critical"
        : c.impact.may_affect_p5_ranking
          ? "may_affect_p5"
          : "supporting",
      expected_info: dirId
        ? dc.dirs.find((d) => d.dir_id === dirId)?.need ?? dirId
        : c.fact_role_codes.join(","),
      decision_value_detail: c.impact.decision_critical
        ? "decision_critical"
        : c.impact.may_affect_p5_ranking
          ? "may_affect_p5"
          : "supporting",
      evidence_requirements: purpose.required_precondition
        ? "user_evidence_required"
        : "optional_or_bounded",
      why_it_matters: whyFallback || purpose.report_purpose || c.kind,
      template_question,
    };
  };

  const blockingNeeds = (
    input.session.decision_understanding?.need_to_understand.items ?? []
  ).filter(
    (n): n is Extract<NeedItem, { kind: "dir_based" }> =>
      n.kind === "dir_based" && n.must_continue === true,
  );

  const out: LegalRow[] = [];
  const seen = new Set<string>();
  const planId = input.plan?.candidate_id?.trim() || "";
  let validatedFallback:
    | ReturnType<typeof validateCatalogFallbackPlanForInput>
    | null = null;

  // Slot 0: current plan when currently eligible (ordinary L2 or validated fallback).
  if (input.plan && planId) {
    if (isCatalogFallbackCandidateId(planId)) {
      validatedFallback = validateCatalogFallbackPlanForInput({
        plan: input.plan,
        dc,
        blueprint,
        budget,
        blocking_needs: blockingNeeds,
      });
      if (validatedFallback.ok) {
        const c = validatedFallback.canonical;
        const purpose = formatReportPurposeForPrompt([c.dir_id], locale);
        seen.add(planId);
        // Avoid duplicating an ordinary cq_dir_* for the same DIR later.
        const ordinaryTwin = `cq_dir_${c.dir_id}`;
        seen.add(ordinaryTwin);
        out.push({
          candidate_id: c.candidate_id,
          direction_id: directionIdForDir(blueprint, c.dir_id),
          dir_ids: [c.dir_id],
          ddr_ids: [...c.ddr_ids],
          need_ids: [...c.need_ids],
          fact_role_codes: [...c.fact_role_codes],
          intake_layer: purpose.intake_layer,
          report_page_ids: purpose.report_pages,
          report_section_ids: purpose.report_section_ids,
          missing_info: input.plan.missing_info,
          decision_value: c.decision_critical
            ? "decision_critical"
            : c.may_affect_p5_ranking
              ? "may_affect_p5"
              : "supporting",
          expected_info:
            dc.dirs.find((d) => d.dir_id === c.dir_id)?.need ?? c.dir_id,
          decision_value_detail: c.decision_critical
            ? "decision_critical"
            : c.may_affect_p5_ranking
              ? "may_affect_p5"
              : "supporting",
          evidence_requirements: purpose.required_precondition
            ? "user_evidence_required"
            : "optional_or_bounded",
          why_it_matters: purpose.report_purpose || input.plan.ask_now_reason,
          template_question: input.plan.question_text,
        });
      }
    } else {
      const live = byId.get(planId);
      if (live) {
        seen.add(planId);
        out.push(
          pushOrdinary(
            live,
            input.plan.question_text,
            input.plan.ask_now_reason,
          ),
        );
      }
    }
  }

  // Walk ranked in existing order; filter against current L2 only.
  const rankedWalk =
    rankedIds.length > 0
      ? rankedIds
      : plannable.map((c) => c.candidate_id);
  for (const id of rankedWalk) {
    if (out.length >= 8) break;
    if (!id || seen.has(id)) continue;
    if (isCatalogFallbackCandidateId(id)) continue;
    const c = byId.get(id);
    if (!c) continue;
    seen.add(id);
    out.push(pushOrdinary(c, ""));
  }

  // Backfill remaining slots from L2 source order (no re-score).
  if (out.length < 8) {
    for (const c of plannable) {
      if (out.length >= 8) break;
      if (seen.has(c.candidate_id)) continue;
      seen.add(c.candidate_id);
      out.push(pushOrdinary(c, ""));
    }
  }

  return out;
}

async function enrichOrdinaryTurnWithUnderstandingModel(
  result: AdaptiveTurnResult,
  input: AdaptiveTurnInput,
  primaryScope: Di21PrimaryRequestScope,
): Promise<AdaptiveTurnResult> {
  if (!shouldEnrichWithUnderstandingModel(result)) return result;
  const seedFallback =
    input.test_hooks?.formalAskFinalValidationInject?.seed_catalog_fallback_plan ??
    null;
  if (
    seedFallback &&
    isCatalogFallbackCandidateId(seedFallback.candidate_id ?? "")
  ) {
    const u = result.understanding!;
    result = {
      ...result,
      plan: seedFallback,
      authorized_question: seedFallback.question_text,
      session: {
        ...result.session,
        adaptive_ask_plan: seedFallback,
        decision_understanding: {
          ...u,
          next_question_plan: seedFallback,
        },
      },
      understanding: {
        ...u,
        next_question_plan: seedFallback,
      },
    };
  }
  let understanding = result.understanding!;
  // Resolve a premature stop after writes, before planning. Only the
  // question slot can change. Never replay interpretation or DC persistence.
  const slot = input.test_hooks?.lightInterviewPrimaryE1?.reviewProposal;
  if (slot?.repair && !slot.selected && primaryScope.primaryOutput && !input.init_only &&
      !result.persist_error && !input.signal?.aborted && canSendAnotherOrdinaryQuestion(result.session)) {
    const snapshot = result.session;
    const inspected = await inspectLightInterviewDeliveryReadiness({
      session:snapshot, now:input.now, persist_ok:true, answered_source_turn_id:input.source_turn_id,
    });
    const incomplete = inspected.disposition === "continue_collecting" && inspected.can_send_another_ordinary_question;
    if (incomplete || (inspected.disposition === "ready_for_review" && !reviewCoverage(snapshot,slot.decision,inspected))) {
      const prerequisite=incomplete && interviewPrerequisite(snapshot,inspected.material_gap_need_ids);
      const allowed = prerequisite ? [prerequisite] : incomplete ? inspected.material_gap_need_ids : conditionalQuestionIds(snapshot);
      if (allowed.length) {
        const repair = slot.repair;
        delete slot.repair;
        slot.decision = await repair(allowed);
        const pair = slot.repairedQuestion;
        const selected = pair?.investigation_path.selected_need_id;
        if (pair && selected && allowed.includes(selected) && !input.signal?.aborted) {
          slot.selected = selected;
          primaryScope.primaryOutput = {...primaryScope.primaryOutput,...pair};
        }
      }
    }
  }
  const preAskPolicy = await deriveLightInterviewDeliveryPolicy({
    refinement: primaryScope.refinement,
    test_hooks: input.test_hooks,
    session: result.session,
    understanding,
    now: input.now,
    phase: "pre_ask_authorization",
    persist_ok: !result.persist_error,
    answered_source_turn_id: input.source_turn_id ?? null,
  });
  understanding = overlayUnderstandingForDelivery(understanding, preAskPolicy);
  if (preAskPolicy) {
    result = {
      ...result,
      understanding,
      session: withUnderstanding(
        result.session,
        understanding,
        result.plan,
        result.session.intake_ask_plan ?? null,
      ),
    };
    if (
      preAskPolicy.stop_ordinary_ask &&
      result.plan &&
      !result.plan.conflict_clarification &&
      !isPendingClarificationPlan(result.plan) &&
      !isIntakeControlPlan(result.plan)
    ) {
      const stoppedUnderstanding: UnderstandingState = {
        ...understanding,
        next_question_plan: null,
        last_sent_question:
          understanding.last_sent_question ??
          result.session.decision_understanding?.last_sent_question ??
          null,
        readiness: {
          ...understanding.readiness,
          can_ask: false,
        },
      };
      understanding = stoppedUnderstanding;
      result = {
        ...result,
        plan: null,
        authorized_question: null,
        understanding: stoppedUnderstanding,
        session: withUnderstanding(
          result.session,
          stoppedUnderstanding,
          null,
          result.session.intake_ask_plan ?? null,
        ),
      };
    }
  }
  const intake_layer = understanding.current_intake_layer ?? null;
  const legal_candidates = buildLegalCandidatesForUnderstanding({
    session: result.session,
    plan: result.plan,
    intake_layer,
    locale: input.locale,
  });
  const legal_candidate_ids = legal_candidates.map((c) => c.candidate_id);
  const legalSet = new Set(legal_candidate_ids);
  const decision_question_current =
    result.session.decision_context?.definition?.decision_question ||
    result.session.decision_blueprint?.decision_question ||
    understanding.current_understanding.decision_question ||
    result.session.original_question ||
    "";

  // DI2.1 ordinary path: Primary already ran before DC update — apply only (no 2nd LLM).
  // primaryScope is request-scoped (passed from runAdaptiveQuestionTurn), never a module Map.
  // Never invent a second Primary when this turn was an idempotent / early-exit path,
  // or when a special-path Primary was already invoked and then discarded.
  // One decision for a new signed interview: the model owns the pair,
  // the existing final validator alone can issue a plan. No ranked plan,
  // intermediate semantic vote, or fallback to legacy generation.
  const deliver = async (proposal: PrimaryQaModelOutput): Promise<AdaptiveTurnResult> => {
    const gaps = preAskPolicy?.material_gap_need_ids ?? [];
    const primary = modelProposal(proposal, gaps, primaryScope.alternative);
    const applied = applyPrimaryQaToUnderstandingState(understanding, null, {
      ...primary, question_preferences: [],
      investigation_path: syncInvestigationPathToNeed({
        path: primary.investigation_path, need_id: null, formal_question: null,
        reason: "pending_final_ask_validation",
      }),
    }, decision_question_current);
    const authorize = (output: PrimaryQaModelOutput, state = result) =>
      continueEnrichAfterPrimary({
        input, result:state, legal_candidates, intake_layer, primaryOutput:output,
        understanding:state === result ? applied.understanding : state.session.decision_understanding!,
        refinement:primaryScope.refinement,
        must_ask:state !== result || preAskPolicy?.continue_ordinary_ask === true,
      });
    const delivery = await authorize(primary);
    const repair = primaryScope.repairQuestion;
    if (!repair || result.persist_error || input.signal?.aborted) return delivery;
    const repairSlot = async (ids: readonly string[], state: AdaptiveTurnResult) => {
      const pair = await repair(ids, primary.investigation_path.selected_need_id ?
        "unavailable_need" : "missing_question");
      if (!pair || input.signal?.aborted || !state.session.decision_understanding) return;
      const fixed = await authorize({...primary,...pair},state);
      if (fixed.authorized_question) return fixed;
    };
    const opening = input.test_hooks?.lightInterviewOpeningCapture;
    if (input.init_only && opening) {
      // Bootstrap must first bind opening evidence and inspect the actual DC.
      opening.repairPlan = (session,ids) => repairSlot(ids,{...result,session});
    } else if (!delivery.authorized_question && preAskPolicy?.continue_ordinary_ask) {
      const reason = delivery.formal_ask_audit?.reason;
      if (reason === "selected_need_outside_current_report_gaps" ||
          reason === "must_ask_without_primary_selection" ||
          reason?.startsWith("formal_question_") ||
          reason?.startsWith("scope_budget_reject:dir_depth_exhausted")) {
        return await repairSlot(gaps,result) ?? delivery;
      }
    }
    return delivery;
  };
  const modelLed = input.test_hooks?.lightInterviewPrimaryE1?.modelLed;
  if (modelLed && primaryScope.primaryOutput) return deliver(primaryScope.primaryOutput);
  if (modelLed && !input.init_only) return result;
  let stashed = primaryScope.primaryOutput;
  const alternative = primaryScope.alternative;
  const alternateId = alternative?.investigation_path.selected_need_id;
  // Only reselect when the current answer closed a previously open gap.
  // This chooses a proposal, never a plan. All normal authorization still follows.
  if (stashed && alternative && alternateId && preAskPolicy?.continue_ordinary_ask &&
      !result.persist_error && !result.plan?.conflict_clarification &&
      !isPendingClarificationPlan(result.plan) && !isIntakeControlPlan(result.plan) &&
      preAskPolicy.material_gap_need_ids.includes(alternateId) &&
      d1NeedOutsideCurrentGaps({
        selected_need_id: stashed.investigation_path.selected_need_id,
        gap_need_ids: preAskPolicy.material_gap_need_ids,
        hooks: input.test_hooks, dedicated: false,
      })) {
    stashed = { ...stashed, ...alternative };
  }
  if (stashed) {
    const readinessCanAsk = understanding.readiness.can_ask !== false;
    const assessmentItems = stashed.report_need_assessment ?? [];
    const blueprintPost = result.session.decision_blueprint;
    const dcPost = result.session.decision_context ?? null;
    const unresolvedConflictPost = Boolean(
      dcPost?.conflicts?.some(
        (c) => c.state === "open" || c.state === "unresolved_in_final",
      ),
    );
    const mustAskPost = computeMustAsk({
      can_ask: readinessCanAsk,
      understanding,
      unresolved_conflict: unresolvedConflictPost,
      blueprint: blueprintPost,
      dc: dcPost,
    });
    const basePath =
      stashed.investigation_path ?? emptyInvestigationPath();
    const pathNeedId = basePath.selected_need_id?.trim() || null;
    const pathFormalQ = basePath.formal_question ?? null;
    const codeGateDedicated =
      Boolean(result.plan?.conflict_clarification) ||
      isPendingClarificationPlan(result.plan) ||
      isIntakeControlPlan(result.plan);
    let askDecisionPost:
      | ReturnType<typeof decideOrdinaryFormalAskAuthorization>
      | null = null;
    let pendingPath: InvestigationPathModelOutput;
    if (codeGateDedicated) {
      // Dedicated authority owns the ask — clear ordinary Path pair; keep must_ask.
      pendingPath = syncInvestigationPathToNeed({
        path: basePath,
        need_id: null,
        formal_question: null,
        reason: "dedicated_authority_active",
      });
    } else {
      askDecisionPost = decideOrdinaryFormalAskAuthorization({
        selected_need_id: pathNeedId,
        formal_question: pathFormalQ,
        must_ask: mustAskPost,
        assessment: assessmentItems,
        blueprint: blueprintPost,
        dc: dcPost,
      });
      if (
        askDecisionPost.authorize &&
        d1NeedOutsideCurrentGaps({
          selected_need_id: askDecisionPost.need_id,
          gap_need_ids: preAskPolicy?.material_gap_need_ids,
          dedicated: codeGateDedicated,
          hooks: input.test_hooks,
        })
      ) {
        askDecisionPost = {
          authorize: false,
          reason: "selected_need_outside_current_report_gaps",
          need_id: null,
          formal_question: null,
          candidate_id: null,
        };
      }
      pendingPath = syncInvestigationPathToNeed({
        path: basePath,
        need_id: null,
        formal_question: null,
        reason: askDecisionPost.authorize
          ? "pending_final_ask_validation"
          : askDecisionPost.reason || "post_dc_no_ask",
      });
    }
    const selectionErrorPostDc =
      !codeGateDedicated &&
      mustAskPost &&
      (!askDecisionPost?.authorize || !pathNeedId)
        ? askDecisionPost && !askDecisionPost.authorize
          ? askDecisionPost.reason
          : "must_ask_without_primary_selection"
        : undefined;
    const primaryForEnrich: PrimaryQaModelOutput = {
      ...stashed,
      report_need_assessment: assessmentItems,
      investigation_path: basePath,
      question_preferences: [],
      response: {
        ...stashed.response,
        response_text: stashed.response.response_text,
      },
    };
    const adjusted: PrimaryQaModelOutput = {
      ...primaryForEnrich,
      investigation_path: pendingPath,
    };
    const applied = applyPrimaryQaToUnderstandingState(
      understanding,
      result.plan,
      adjusted,
      decision_question_current,
    );
    const enrichStashed = await continueEnrichAfterPrimary({
      refinement: primaryScope.refinement,
      result,
      input,
      understanding: applied.understanding,
      primaryOutput: primaryForEnrich,
      legal_candidates,
      intake_layer,
      must_ask: mustAskPost,
    });
    // Only a demonstrably undeliverable proposal may spend the single
    // correction. Never replay answer interpretation, DC writes or PFA.
    const rejection = enrichStashed.formal_ask_audit?.reason;
    if (primaryScope.repairQuestion && preAskPolicy?.continue_ordinary_ask &&
        !codeGateDedicated && !result.persist_error && !enrichStashed.authorized_question &&
        (rejection === "selected_need_outside_current_report_gaps" ||
          rejection === "must_ask_without_primary_selection" ||
          rejection?.startsWith("formal_question_") ||
          rejection?.startsWith("scope_budget_reject:dir_depth_exhausted"))) {
      const pair = await primaryScope.repairQuestion(preAskPolicy.material_gap_need_ids,
        pathNeedId ? "unavailable_need" : "missing_question");
      if (pair && !input.signal?.aborted) {
        const repaired = await continueEnrichAfterPrimary({
          result, input, understanding:applied.understanding, legal_candidates, intake_layer,
          primaryOutput:{...primaryForEnrich,...pair}, must_ask:mustAskPost,
        });
        if (repaired.authorized_question) return repaired;
      }
    }
    // Stashed Primary output only exists after validatePrimaryNaturalResponse passed.
    const stashedNaturalValidated = true;
    if (selectionErrorPostDc && !enrichStashed.authorized_question) {
      const {
        buildAskAuthorizationRejectedResult,
        makePrimaryPartialSubstatus,
      } = await import(
        "@/lib/poju/decision-intake/invalidate-unauthorized-ask-plan"
      );
      const pathInvalid =
        !pathNeedId || !pathFormalQ?.trim() ? "invalid" : "valid";
      return buildAskAuthorizationRejectedResult({
        base: enrichStashed,
        session: enrichStashed.session,
        understanding: applied.understanding,
        rejected_plan: enrichStashed.plan ?? result.plan,
        model_response_text:
          enrichStashed.model_response_text || stashed.response.response_text,
        suggested_replies:
          enrichStashed.suggested_replies || stashed.response.suggested_replies,
        ask_error:
          enrichStashed.ask_error ||
          `ask_authorization_rejected:${selectionErrorPostDc}`,
        profile_hash: enrichStashed.profile_hash,
        answer_event: enrichStashed.answer_event,
        primary_partial: makePrimaryPartialSubstatus({
          model: "model_success",
          natural_response: stashedNaturalValidated
            ? "validated"
            : "unavailable",
          understanding: "validated",
          question_preferences: pathInvalid,
          post_dc_candidate_validation: "not_required",
          formal_ask: "rejected",
        }),
      });
    }
    return enrichStashed;
  }

  // Primary already attempted this request (special-path discard / failure) —
  // keep code-owned plan; never fire a second generation for the same turn.
  if (primaryScope.invoked) {
    return result;
  }

  // init_only (or paths that have not yet invoked Primary): exactly one call.
  // No legacy Understanding dual-call. E1 owns any bounded output correction.
  markPrimaryInvoked(primaryScope);
  // DI21-D: start Personal Feature Analysis in parallel with Primary (no await).
  // Forward the PFA substitute only on the same first-round E1 candidate gate.
  const e1Hook = input.test_hooks?.lightInterviewPrimaryE1;
  const openingCandidateE1 =
    Boolean(input.init_only) &&
    Boolean(e1Hook) &&
    Boolean(input.test_hooks?.lightInterviewOpeningCapture);
  kickPersonalFeatureAnalysisParallel({
    session: result.session,
    source_turn_id: input.source_turn_id,
    user_statement: input.statement,
    current_question:
      understanding.current_understanding?.decision_question ?? null,
    locale: input.locale,
    signal: input.signal,
    eligible: !e1Hook?.modelLed,
    testLunaCaller: openingCandidateE1
      ? e1Hook?.personalFeatureLunaCaller
      : undefined,
  });
  let primary: PrimaryQaResult;
  if (openingCandidateE1 && e1Hook) {
    if (!lightInterviewCandidateHooksComplete(input.test_hooks)) {
      discardPrimaryOutput(primaryScope);
      return {
        ...result,
        outcome: "understanding_model_failed",
        ask_error: "understanding_model_failed:light_interview_opening_candidate_incomplete",
        authorized_question: null,
        understanding_model_status: "model_failed",
      };
    }
    const e1 = await generateLightInterviewPrimaryTurn({
      session: result.session,
      understanding,
      user_statement: input.statement,
      source_turn_id: input.source_turn_id,
      locale:
        input.locale?.trim() ||
        result.session.locked_output_locale ||
        "zh",
      init_only: true,
      now: input.now,
      signal: input.signal,
      reviewProposal: e1Hook.reviewProposal,
      modelLed: e1Hook.modelLed,
      allowOutputCorrection: e1Hook.allowOutputCorrection,
      onQuestionRepair: repair => { primaryScope.repairQuestion = repair; },
      lunaCaller: e1Hook.lunaCaller,
    });
    const openingCapture = input.test_hooks?.lightInterviewOpeningCapture;
    if (openingCapture) {
      openingCapture.e1_ok = e1.ok;
      openingCapture.primary_parse_ok = e1.ok;
      openingCapture.light_output = e1.ok ? e1.light_output : null;
      openingCapture.volunteered_evidence = e1.ok
        ? [...(e1.volunteered_evidence ?? [])]
        : [];
    }
    primary = e1;
  } else {
    primary = await generatePrimaryQaTurn({
      session: result.session,
      understanding,
      plan: result.plan,
      legal_candidate_ids,
      legal_candidates,
      locale: input.locale,
      init_only: Boolean(input.init_only),
      user_statement: input.statement,
      source_turn_id: input.source_turn_id,
      signal: input.signal,
      testHook: input.test_hooks?.primaryQaModel,
      testLunaCaller: input.test_hooks?.primaryQaLunaCaller,
    });
  }

  if (!primary.ok) {
    discardPrimaryOutput(primaryScope);
    console.warn(
      "[di2-primary-qa] model failed; keeping DC + user answer; no code-plan ask masquerade",
      primary.reason,
      primary.call_meta.model_status ?? "model_failed",
    );
    // salvage only when validatePrimaryNaturalResponse passed (parser sets it).
    const salvage =
      primary.primary_partial.natural_response === "validated"
        ? primary.salvage_response_text?.trim() || undefined
        : undefined;
    const salvageReplies =
      salvage && primary.salvage_suggested_replies?.length === 3
        ? primary.salvage_suggested_replies
        : undefined;
    return {
      ...result,
      outcome: "understanding_model_failed",
      ask_error: `understanding_model_failed:${primary.reason}${
        primary.detail ? `:${primary.detail}` : ""
      }`,
      model_response_text: salvage,
      suggested_replies: salvageReplies,
      profile_hash: null,
      understanding_model_status: "model_failed",
      authorized_question: null,
      // Stage-accurate audit from parser / transport — do not invent rejected ask.
      primary_partial: primary.primary_partial,
      formal_ask_audit: formalAskAuditFromPrimaryFailure(primary, result.session),
    };
  }
  stashPrimaryOutput(primaryScope, primary.output);
  if (modelLed) return deliver(primary.output);

  {
    const readinessCanAskInit = understanding.readiness.can_ask !== false;
    const assessmentItemsInit = primary.output.report_need_assessment ?? [];
    const blueprintInit = result.session.decision_blueprint;
    const dcInit = result.session.decision_context ?? null;
    const unresolvedConflictInit = Boolean(
      dcInit?.conflicts?.some(
        (c) => c.state === "open" || c.state === "unresolved_in_final",
      ),
    );
    const mustAskInit = computeMustAsk({
      can_ask: readinessCanAskInit,
      understanding,
      unresolved_conflict: unresolvedConflictInit,
      blueprint: blueprintInit,
      dc: dcInit,
    });
    const basePathInit =
      primary.output.investigation_path ?? emptyInvestigationPath();
    const pathNeedIdInit = basePathInit.selected_need_id?.trim() || null;
    const pathFormalQInit = basePathInit.formal_question ?? null;
    const codeGateDedicatedInit =
      Boolean(result.plan?.conflict_clarification) ||
      isPendingClarificationPlan(result.plan) ||
      isIntakeControlPlan(result.plan);
    let askDecisionInit:
      | ReturnType<typeof decideOrdinaryFormalAskAuthorization>
      | null = null;
    let pendingPathInit: InvestigationPathModelOutput;
    if (codeGateDedicatedInit) {
      pendingPathInit = syncInvestigationPathToNeed({
        path: basePathInit,
        need_id: null,
        formal_question: null,
        reason: "dedicated_authority_active",
      });
    } else {
      askDecisionInit = decideOrdinaryFormalAskAuthorization({
        selected_need_id: pathNeedIdInit,
        formal_question: pathFormalQInit,
        must_ask: mustAskInit,
        assessment: assessmentItemsInit,
        blueprint: blueprintInit,
        dc: dcInit,
      });
      if (
        askDecisionInit.authorize &&
        d1NeedOutsideCurrentGaps({
          selected_need_id: askDecisionInit.need_id,
          gap_need_ids: preAskPolicy?.material_gap_need_ids,
          dedicated: codeGateDedicatedInit,
          hooks: input.test_hooks,
        })
      ) {
        askDecisionInit = {
          authorize: false,
          reason: "selected_need_outside_current_report_gaps",
          need_id: null,
          formal_question: null,
          candidate_id: null,
        };
      }
      pendingPathInit = syncInvestigationPathToNeed({
        path: basePathInit,
        need_id: null,
        formal_question: null,
        reason: askDecisionInit.authorize
          ? "pending_final_ask_validation"
          : askDecisionInit.reason || "post_dc_no_ask",
      });
    }
    const selectionErrorInit =
      primary.preference_error ||
      (!codeGateDedicatedInit &&
        mustAskInit &&
        (!askDecisionInit?.authorize || !pathNeedIdInit)
        ? askDecisionInit && !askDecisionInit.authorize
          ? askDecisionInit.reason
          : "must_ask_without_primary_selection"
        : undefined);
    const primaryForEnrichInit: PrimaryQaModelOutput = {
      ...primary.output,
      report_need_assessment: assessmentItemsInit,
      investigation_path: basePathInit,
      question_preferences: [],
      response: {
        ...primary.output.response,
        response_text: primary.output.response.response_text,
      },
    };
    const adjustedInit: PrimaryQaModelOutput = {
      ...primaryForEnrichInit,
      investigation_path: pendingPathInit,
    };
    const appliedInit = applyPrimaryQaToUnderstandingState(
      understanding,
      result.plan,
      adjustedInit,
      decision_question_current,
    );
    const enrichResult = await continueEnrichAfterPrimary({
      result,
      input,
      understanding: appliedInit.understanding,
      primaryOutput: primaryForEnrichInit,
      legal_candidates,
      intake_layer,
      must_ask: mustAskInit,
    });
    const capture = input.test_hooks?.lightInterviewOpeningCapture;
    const repair = primaryScope.repairQuestion;
    if (capture && repair && !codeGateDedicatedInit && !result.persist_error) {
      // Opening evidence is applied later by bootstrap. It can request a
      // replacement only after checking the actual resulting gaps.
      capture.repairPlan = async (session,gaps) => {
        const pair = await repair(gaps,pathNeedIdInit ? "unavailable_need" : "missing_question");
        if (!pair || input.signal?.aborted || !session.decision_understanding) return;
        const repaired = await continueEnrichAfterPrimary({
          result:{...result,session}, input, understanding:session.decision_understanding,
          legal_candidates, intake_layer, must_ask:true,
          primaryOutput:{...primaryForEnrichInit,...pair},
        });
        if (repaired.authorized_question) return repaired;
      };
    }
    // primary.ok ⇒ response_text already passed validatePrimaryNaturalResponse.
    const initNaturalValidated = true;
    if (selectionErrorInit && !enrichResult.authorized_question) {
      const {
        buildAskAuthorizationRejectedResult,
        makePrimaryPartialSubstatus,
      } = await import(
        "@/lib/poju/decision-intake/invalidate-unauthorized-ask-plan"
      );
      const pathInvalidInit =
        primary.preference_error ||
        !pathNeedIdInit ||
        !pathFormalQInit?.trim()
          ? "invalid"
          : "valid";
      return buildAskAuthorizationRejectedResult({
        base: enrichResult,
        session: enrichResult.session,
        understanding: appliedInit.understanding,
        rejected_plan: enrichResult.plan ?? result.plan,
        model_response_text:
          enrichResult.model_response_text ||
          primary.output.response.response_text,
        suggested_replies:
          enrichResult.suggested_replies ||
          primary.output.response.suggested_replies,
        ask_error:
          enrichResult.ask_error ||
          `ask_authorization_rejected:${selectionErrorInit}`,
        profile_hash: enrichResult.profile_hash,
        answer_event: enrichResult.answer_event,
        primary_partial: makePrimaryPartialSubstatus({
          model: "model_success",
          natural_response: initNaturalValidated
            ? "validated"
            : "unavailable",
          understanding: "validated",
          question_preferences: pathInvalidInit,
          post_dc_candidate_validation: "not_required",
          formal_ask: "rejected",
        }),
      });
    }
    return enrichResult;
  }
}

function primaryOutputToCompat(output: PrimaryQaModelOutput) {
  const path = output.investigation_path ?? emptyInvestigationPath();
  const needId = path.selected_need_id?.trim() || null;
  const formalQ = path.formal_question ?? null;
  return {
    current_understanding_narrative:
      output.understanding.current_understanding_narrative,
    understood_labels: output.understanding.understood_labels,
    need_to_understand: output.understanding.need_to_understand,
    personal_pattern_insight: { status: "none" as const, insights: [] },
    problem_understanding_assessment:
      output.understanding.problem_understanding_assessment,
    desired_outcome_assessment: output.understanding.desired_outcome_assessment,
    report_coverage_assessment: output.understanding.report_coverage_assessment,
    current_intake_layer: output.understanding.current_intake_layer,
    next_question: {
      selected_candidate_id: needId
        ? primaryNeedInternalCandidateId(needId)
        : null,
      question_text: formalQ,
      rationale: path.selection_reason ?? "",
    },
    suggested_replies: output.response.suggested_replies,
    response_text: output.response.response_text,
  };
}

async function continueEnrichAfterPrimary(args: {
  refinement?: PartialAnswerRefinement;
  result: AdaptiveTurnResult;
  input: AdaptiveTurnInput;
  understanding: import("./types").UnderstandingState;
  primaryOutput: PrimaryQaModelOutput;
  legal_candidates: ReturnType<typeof buildLegalCandidatesForUnderstanding>;
  intake_layer: IntakeLayerFocus | null;
  /** DI21-H H2: when false, empty model prefs must not fall through to Code Gate ask. */
  must_ask: boolean;
}): Promise<AdaptiveTurnResult> {
  const {
    result,
    input,
    understanding,
    primaryOutput,
    legal_candidates,
    intake_layer,
    must_ask,
  } = args;
  const inject = input.test_hooks?.formalAskFinalValidationInject;
  const modelResult = {
    output: primaryOutputToCompat(primaryOutput),
    profile: { profile_hash: null as string | null },
    call_meta: { model_status: "model_success" as const },
  };
  // H5-R5-R3: ordinary asks authorize only from Primary Path need + formal_question.
  let nextPlan = result.plan;
  if (inject?.force_no_formal_ask) {
    nextPlan = null;
  }
  const pathSel =
    primaryOutput.investigation_path ?? emptyInvestigationPath();
  const selectedNeedId = pathSel.selected_need_id?.trim() || null;
  // Do not trim formal_question — structure validation rejects surrounding whitespace.
  const formalQuestion =
    typeof pathSel.formal_question === "string" && pathSel.formal_question.length > 0
      ? pathSel.formal_question
      : null;
  const assessmentItems = primaryOutput.report_need_assessment ?? [];
  const blueprint = result.session.decision_blueprint;
  const dedicatedAuthorityPlan =
    Boolean(nextPlan?.conflict_clarification) ||
    isPendingClarificationPlan(nextPlan) ||
    isIntakeControlPlan(nextPlan);
  let ordinaryAsk:
    | ReturnType<typeof decideOrdinaryFormalAskAuthorization>
    | null = null;

  const {
    buildAskAuthorizationRejectedResult,
    makePrimaryPartialSubstatus,
  } = await import(
    "@/lib/poju/decision-intake/invalidate-unauthorized-ask-plan"
  );
  const naturalValidated = true;
  const dcForAudit = result.session.decision_context ?? null;
  const assessmentStatusForSelected =
    selectedNeedId
      ? assessmentItems.find((i) => i.need_id === selectedNeedId)?.status ?? null
      : null;
  const askAuthFailed = (
    ask_error: string,
    audit: {
      stage: FormalAskAudit["stage"];
      post_dc: PrimaryPartialSubstatus["post_dc_candidate_validation"];
    },
  ): AdaptiveTurnResult => {
    const rejected = buildAskAuthorizationRejectedResult({
      base: result,
      session: result.session,
      understanding,
      rejected_plan: result.plan,
      model_response_text: modelResult.output.response_text,
      suggested_replies: modelResult.output.suggested_replies,
      ask_error,
      profile_hash: modelResult.profile.profile_hash,
      answer_event: result.answer_event,
      primary_partial: makePrimaryPartialSubstatus({
        model: "model_success",
        natural_response: naturalValidated ? "validated" : "unavailable",
        understanding: "validated",
        question_preferences: selectedNeedId ? "valid" : "invalid",
        post_dc_candidate_validation: audit.post_dc,
        formal_ask: "rejected",
      }),
    });
    return {
      ...rejected,
      formal_ask_audit: {
        selected_need_id: selectedNeedId,
        formal_question_present: formalQuestion != null,
        stage: audit.stage,
        status: "rejected",
        reason: ask_error.replace(/^ask_authorization_rejected:/, ""),
        assessment_status: assessmentStatusForSelected,
        dc_context_version: dcForAudit?.version ?? null,
        blueprint_version: blueprint?.blueprint_version ?? null,
      },
    };
  };

  if (!dedicatedAuthorityPlan) {
    ordinaryAsk = decideOrdinaryFormalAskAuthorization({
      selected_need_id: selectedNeedId,
      formal_question: formalQuestion,
      must_ask,
      assessment: assessmentItems,
      blueprint,
      dc: result.session.decision_context,
    });
    const actualGaps = ordinaryAsk.authorize && input.test_hooks?.lightInterviewDeliveryPolicy
          ? (
              await deriveLightInterviewDeliveryPolicy({
                refinement: args.refinement,
                test_hooks: input.test_hooks,
                session: result.session,
                understanding,
                now: input.now,
                phase: "pre_ask_authorization",
                persist_ok: !result.persist_error,
                answered_source_turn_id: input.source_turn_id ?? null,
              })
            )?.material_gap_need_ids
          : null;
    if (
      ordinaryAsk.authorize &&
      d1NeedOutsideCurrentGaps({
        selected_need_id: ordinaryAsk.need_id,
        gap_need_ids: actualGaps,
        dedicated: dedicatedAuthorityPlan,
        hooks: input.test_hooks,
      })
    ) {
      ordinaryAsk = {
        authorize: false,
        reason: "selected_need_outside_current_report_gaps",
        need_id: null,
        formal_question: null,
        candidate_id: null,
      };
    }
    if (!ordinaryAsk.authorize) {
      const attemptedSelection =
        Boolean(selectedNeedId) || formalQuestion != null;
      // Case A: must_ask=false and no selection → legal no-ask (continue).
      // Case B/C: must_ask without selection, or any attempted illegal selection
      // → never silent-discard; keep natural reply + suggested_replies.
      if (!must_ask && !attemptedSelection) {
        nextPlan = null;
      } else if (must_ask && !selectedNeedId) {
        return askAuthFailed(
          "ask_authorization_rejected:must_ask_without_primary_selection",
          { stage: "need_policy", post_dc: "not_evaluated" },
        );
      } else {
        return askAuthFailed(
          `ask_authorization_rejected:${ordinaryAsk.reason}`,
          { stage: "need_policy", post_dc: "not_evaluated" },
        );
      }
    } else {
      const dc = result.session.decision_context;
      if (!dc || !blueprint) {
        return askAuthFailed(
          "ask_authorization_rejected:missing_dc_or_blueprint",
          { stage: "need_resolution", post_dc: "rejected" },
        );
      }
      // Authorize against LIVE post-DC DC/Blueprint identity — do not require
      // pre-Primary Understanding version mirrors (those go stale after DC write).
      const resolved = resolvePrimarySelectedNeed({
        refinement: args.refinement?.question === ordinaryAsk.formal_question ? args.refinement : undefined,
        selected_need_id: ordinaryAsk.need_id,
        assessment: assessmentItems,
        blueprint,
        dc,
        context_id: dc.context_id,
        context_version: dc.version,
        blueprint_version: blueprint.blueprint_version,
        report_information_needs_version: REPORT_INFORMATION_NEEDS_VERSION,
      });
      if (!resolved.ok) {
        return askAuthFailed(`ask_authorization_rejected:${resolved.reason}`, {
          stage: "need_resolution",
          post_dc: "rejected",
        });
      }
      const observe = inject?.__observe;
      if (observe) {
        observe.need_authorized = true;
        observe.ranked_ran = false;
        observe.ranked_hit_before_filter = false;
        observe.ranked_hit = false;
      }
      const forceReject =
        inject?.force_scope_budget_reject?.trim() ||
        (inject?.force_code_gate_final_reject
          ? inject.force_code_gate_final_reject
              .replace(/^ask_authorization_rejected:/, "")
              .replace(/^scope_budget_reject:/, "")
              .trim()
          : undefined);
      const built = buildAdaptiveQuestionPlanFromPrimaryNeed({
        resolved,
        formal_question: ordinaryAsk.formal_question,
        selection_reason: ordinaryAsk.selection_reason,
        blueprint,
        dc,
        budget: understanding.budget,
        now: new Date().toISOString(),
        scoring_path: `${INTAKE_ASK_SCORING_PATH}→primary_selected→buildAdaptiveQuestionPlanFromPrimaryNeed`,
        ...(forceReject
          ? { __test_force_validation_reject: forceReject }
          : {}),
      });
      if (observe) {
        observe.plan_builder_ran = true;
        observe.plan_validation_ok = built.validation.ok;
        observe.plan_validation_reason = built.validation.ok
          ? undefined
          : built.validation.reason_code;
      }
      if (!built.validation.ok) {
        return askAuthFailed(
          `ask_authorization_rejected:scope_budget_reject:${built.validation.reason_code}`,
          { stage: "scope_budget", post_dc: "rejected" },
        );
      }
      // A distinct detail in the same direction is a new ask even if the
      // timestamp/candidate id is unchanged (or truncated). A replay of the
      // same context retains the same identity.
      const detail = args.refinement;
      const previous=result.session.decision_understanding?.last_sent_question;
      const changedPair=input.test_hooks?.lightInterviewPrimaryE1?.modelLed &&
        previous?.plan_id===built.plan.plan_id && previous.question_text!==ordinaryAsk.formal_question;
      const plan = changedPair && input.source_turn_id
        ? {...built.plan,plan_id:("qp_follow_"+input.source_turn_id+"_"+built.plan.plan_id).slice(0,120)}
        : detail?.dc === dc && detail.question === ordinaryAsk.formal_question &&
          detail.need === ordinaryAsk.need_id
        ? { ...built.plan, plan_id: ("qp_detail_" + dc.version + "_" + built.plan.plan_id).slice(0,120) }
        : built.plan;
      const topic=input.test_hooks?.lightInterviewPrimaryE1?.reviewProposal?.topic;
      if (topic && topic.anchor===ordinaryAsk.need_id && topic.question===plan.question_text &&
          actualGaps && !interviewPrerequisite(result.session,actualGaps)) {
        for (const id of topic.related) {
          if (!actualGaps.includes(id)) continue;
          const permission=decideOrdinaryFormalAskAuthorization({selected_need_id:id,
            formal_question:topic.question,must_ask,assessment:assessmentItems,blueprint,dc});
          if (!permission.authorize || permission.need_id!==id) continue;
          const part=resolvePrimarySelectedNeed({selected_need_id:id,assessment:assessmentItems,
            blueprint,dc,context_id:dc.context_id,context_version:dc.version,
            blueprint_version:blueprint.blueprint_version,report_information_needs_version:REPORT_INFORMATION_NEEDS_VERSION});
          if (!part.ok) continue;
          const extra=buildAdaptiveQuestionPlanFromPrimaryNeed({resolved:part,formal_question:topic.question,
            selection_reason:ordinaryAsk.selection_reason,blueprint,dc,budget:understanding.budget,now:plan.built_at});
          if (!extra.validation.ok || !extra.plan.fact_role_codes.length || !ordinaryPlanNeedIdsValid(extra.plan)) continue;
          plan.question_shape="bundle";
          plan.need_ids=[...(plan.need_ids??[]),id];
          for (const key of ["dir_ids","ddr_ids","fact_role_codes"] as const)
            plan[key]=[...new Set([...plan[key],...extra.plan[key]])];
        }
      }
      nextPlan = bindConflictClarificationToPlan(result.session, plan);
    }
  }

  const nowIso = new Date().toISOString();
  let nextPath = understanding.investigation_path ?? null;
  const pathBase: InvestigationPathModelOutput = pathSel;
  if (dedicatedAuthorityPlan) {
    // H5-R5-R3-FU1: dedicated Pending/Control/Conflict owns the user-visible ask.
    // Keep must_ask honest upstream; clear ordinary Path pair so a second
    // formal investigation question cannot persist alongside the dedicated plan.
    // Do NOT treat must_ask + null Path as ordinary Primary failure here.
    nextPath = storeInvestigationPath({
      path: syncInvestigationPathToNeed({
        path: pathBase,
        need_id: null,
        formal_question: null,
        reason: "dedicated_authority_active",
      }),
      understanding,
      now: nowIso,
    });
  } else if (nextPlan && ordinaryAsk?.authorize) {
    nextPath = storeInvestigationPath({
      path: syncInvestigationPathToNeed({
        path: pathBase,
        need_id: ordinaryAsk.need_id,
        formal_question: ordinaryAsk.formal_question,
        reason: ordinaryAsk.selection_reason,
      }),
      understanding,
      now: nowIso,
    });
  } else if (!nextPlan) {
    nextPath = storeInvestigationPath({
      path: syncInvestigationPathToNeed({
        path: pathBase,
        need_id: null,
        formal_question: null,
        reason:
          ordinaryAsk && !ordinaryAsk.authorize
            ? ordinaryAsk.reason
            : "post_dc_no_ask",
      }),
      understanding,
      now: nowIso,
    });
  }

  // Persist code-validated intake layer (model proposal cannot advance gates).
  // H5-R5-R3-FU1: NEVER write last_sent_question here. That field means the
  // question was actually sent (agent alreadySentPlan / budget / ASR). Only
  // guardAndAttachAuthorizedQuestion may set it after attached === true.
  // Persist pending next_question_plan + investigation_path only.
  const nextUnderstanding: typeof understanding = {
    ...understanding,
    current_intake_layer: intake_layer ?? understanding.current_intake_layer,
    next_question_plan: nextPlan,
    ...(nextPath ? { investigation_path: nextPath } : {}),
  };
  const askSnap = result.session.intake_ask_plan ?? null;
  let nextSession = withUnderstanding(
    result.session,
    nextUnderstanding,
    nextPlan,
    askSnap,
  );
  // H4-R2 / H5-R1-FU4: promote Topic proposal to Pending Control only when this
  // turn has real user-answer provenance. init_only / no AnswerEvent → keep
  // Path hypothesis non-authoritative; never invent primary_* user sources.
  {
    const topicSourceTurnId = result.answer_event?.client_turn_id?.trim() ?? "";
    const topicRawStatement =
      result.answer_event?.source_record?.raw_user_statement?.trim() ||
      result.answer_event?.raw_text?.trim() ||
      (topicSourceTurnId
        ? nextSession.intake_answer_sources?.find(
            (row) => row.source_turn_id === topicSourceTurnId,
          )?.raw_user_statement?.trim()
        : "") ||
      "";
    if (topicSourceTurnId && topicRawStatement) {
      nextSession = queueTopicReassessmentControl({
        session: nextSession,
        now: nowIso,
        source_turn_id: topicSourceTurnId,
        source_statement: topicRawStatement,
      });
    }
  }
  const topicControl = nextSession.pending_intake_control;
  const topicItem = topicControl
    ? nextPendingControlItem(topicControl)
    : null;
  const topicConfirmPlan =
    topicItem?.kind === "topic_reassessment"
      ? topicControl?.clarification_plan ?? null
      : null;
  if (topicConfirmPlan) {
    nextPlan = topicConfirmPlan;
    nextSession = {
      ...nextSession,
      adaptive_ask_plan: topicConfirmPlan,
      decision_understanding: nextSession.decision_understanding
        ? {
            ...nextSession.decision_understanding,
            next_question_plan: topicConfirmPlan,
          }
        : nextSession.decision_understanding,
    };
  }

  const readinessBlocksAsk = understanding.readiness.can_ask === false;
  let primary_partial: import("./types").PrimaryPartialSubstatus;
  if (readinessBlocksAsk && !nextPlan) {
    primary_partial = makePrimaryPartialSubstatus({
      model: "model_success",
      natural_response: "validated",
      understanding: "validated",
      question_preferences: "not_required",
      post_dc_candidate_validation: "not_required",
      formal_ask: "not_required",
    });
  } else if (nextPlan && ordinaryAsk?.authorize) {
    primary_partial = makePrimaryPartialSubstatus({
      model: "model_success",
      natural_response: "validated",
      understanding: "validated",
      question_preferences: selectedNeedId ? "valid" : "not_required",
      post_dc_candidate_validation: "passed",
      // Plan ready — final send guard (agent) upgrades to authorized/sent.
      formal_ask: "pending_send",
    });
  } else if (nextPlan && dedicatedAuthorityPlan) {
    primary_partial = makePrimaryPartialSubstatus({
      model: "model_success",
      natural_response: "validated",
      understanding: "validated",
      question_preferences: "not_required",
      post_dc_candidate_validation: "not_required",
      formal_ask: "pending_send",
    });
  } else {
    primary_partial = makePrimaryPartialSubstatus({
      model: "model_success",
      natural_response: "validated",
      understanding: "validated",
      question_preferences: "not_evaluated",
      post_dc_candidate_validation: "not_evaluated",
      formal_ask: "not_required",
    });
  }

  const formal_ask_audit: FormalAskAudit =
    nextPlan && (ordinaryAsk?.authorize || dedicatedAuthorityPlan)
      ? {
          selected_need_id: ordinaryAsk?.authorize
            ? ordinaryAsk.need_id
            : selectedNeedId,
          formal_question_present: Boolean(
            ordinaryAsk?.authorize
              ? ordinaryAsk.formal_question
              : nextPlan.question_text,
          ),
          stage: "scope_budget",
          status: "pending",
          reason: null,
          assessment_status: assessmentStatusForSelected,
          dc_context_version: dcForAudit?.version ?? null,
          blueprint_version: blueprint?.blueprint_version ?? null,
        }
      : {
          selected_need_id: selectedNeedId,
          formal_question_present: formalQuestion != null,
          stage: "not_attempted",
          status: "not_required",
          reason:
            ordinaryAsk && !ordinaryAsk.authorize
              ? ordinaryAsk.reason
              : null,
          assessment_status: assessmentStatusForSelected,
          dc_context_version: dcForAudit?.version ?? null,
          blueprint_version: blueprint?.blueprint_version ?? null,
        };

  return {
    ...result,
    session: nextSession,
    understanding:
      nextSession.decision_understanding ?? nextUnderstanding,
    plan: nextPlan,
    authorized_question: nextPlan?.question_text ?? null,
    model_response_text: modelResult.output.response_text,
    suggested_replies: modelResult.output.suggested_replies,
    profile_hash: modelResult.profile.profile_hash,
    understanding_model_status: "model_success",
    outcome: nextPlan ? "planned" : "ready_no_question",
    primary_partial,
    formal_ask_audit,
  };
}
type ClarificationBlock = "budget_exhausted" | "depth_exhausted";

function clarificationBlock(
  session: POJUSessionState,
  plan: AdaptiveQuestionPlan,
  answerResolution: boolean,
): ClarificationBlock | null {
  const u = session.decision_understanding;
  const bp = session.decision_blueprint;
  if (!u || !bp || plan.budget_cost === 0) return null;
  // Pending-bind clarifications only disambiguate an already-received answer
  // (role / certainty / definition_patch). Never close them for budget or
  // depth — that drops the bind surface into readiness with no ask.
  if (answerResolution) return null;
  if (
    u.budget.remaining_hard_budget < plan.budget_cost ||
    u.budget.session_asked_count >= u.budget.hard_budget_limit
  ) {
    return "budget_exhausted";
  }
  const direction = bp.directions.find((d) => d.direction_id === plan.direction_id);
  const cap = direction?.depth_soft_cap ?? bp.question_budget.depth_per_direction;
  if (plan.dir_ids.some((dirId) => (u.budget.depth_by_dir[dirId] ?? 0) >= cap)) {
    return "depth_exhausted";
  }
  return null;
}

/**
 * Clarifications are questions: charged and bound by the hard budget; aspect /
 * insight follow-ups are also bound by the per-direction depth. A clarification
 * that would be newly sent past its limit is not asked: its item closes auditably
 * (never written as fact) and the next clarification or the planner decides,
 * which reaches readiness once nothing askable is left. Re-presenting an
 * already-sent question and free goal_change confirmations are never blocked.
 */
async function closeBlockedClarifications(
  result: AdaptiveTurnResult,
  input: AdaptiveTurnInput,
): Promise<AdaptiveTurnResult> {
  let r = result;
  for (let guard = 0; guard < 64; guard++) {
    const plan = r.plan;
    const u = r.session.decision_understanding;
    if (!plan || !u || !r.session.decision_blueprint) return r;
    const isPending = isPendingClarificationPlan(plan);
    const isControl = isIntakeControlPlan(plan);
    if (!isPending && !isControl) return r;
    if (u.last_sent_question?.plan_id === plan.plan_id) return r;
    // Pending-bind and intake-control asks are not ordinary probes — do not
    // auto-close them for budget/depth (see clarificationBlock).
    const block = clarificationBlock(r.session, plan, isPending || isControl);
    if (!block) return r;
    const persist_error = result.persist_error;

    let current = r.session;
    if (isPending) {
      const pending = current.pending_answer_resolution;
      const item = pending && isActivePendingAnswerResolution(pending) ? nextResolvingItem(pending) : null;
      if (!pending || !item) return r;
      current = withPendingAnswerResolution(
        current,
        rejectPendingItem({
          session: current,
          pending,
          item,
          rejected_at_turn_id: input.source_turn_id,
          rejected_statement: "",
          now: input.now,
          terminal_reason: block,
        }),
      );
    } else {
      const control = current.pending_intake_control;
      const item = control && isActivePendingIntakeControl(control) ? nextPendingControlItem(control) : null;
      if (!control || !item || item.kind === "goal_change") return r;
      const status = block === "budget_exhausted" ? "closed_budget_exhausted" : "closed_depth_exhausted";
      current = withPendingIntakeControl(current, {
        ...control,
        items: control.items.map((x) => (x.item_id === item.item_id ? { ...x, status } : x)),
        resolving_item_id: null,
        clarification_plan: null,
        clarification_plan_id: null,
      });
    }

    const nextPending = current.pending_answer_resolution;
    if (nextPending && isActivePendingAnswerResolution(nextPending)) {
      r = pendingOrchestrationResult({
        session: current,
        pending: nextPending,
        answer_event: r.answer_event,
        persist_error,
        outcome: "planned",
      });
      continue;
    }
    const nextControl = current.pending_intake_control;
    if (nextControl && nextControl.status === "pending") {
      const prepared = controlWithPlan(current, nextControl, input.now);
      current = withPendingIntakeControl(current, prepared);
      if (prepared.status === "pending" && prepared.clarification_plan) {
        r = intakeControlOrchestrationResult({
          session: current,
          control: prepared,
          answer_event: r.answer_event,
          persist_error,
          outcome: "planned",
        });
        continue;
      }
    }
    const understanding = buildUnderstandingState({
      session: current,
      blueprint: current.decision_blueprint!,
      now: input.now,
      last_answer_event_id: r.answer_event?.event_id ?? null,
    });
    const planned = await planFromState(current, understanding, input.now);
    return {
      ...r,
      session: {
        ...planned.session,
        pending_answer_resolution: current.pending_answer_resolution ?? null,
        pending_intake_control: current.pending_intake_control ?? null,
      },
      outcome: outcomeFromPlanResult(planned),
      ask_error: planned.planner_block
        ? `${planned.planner_block.reason_code}:${planned.planner_block.detail}`
        : undefined,
      understanding: planned.understanding,
      plan: planned.plan,
      authorized_question: planned.authorized_question,
      persist_error,
    };
  }
  return r;
}

async function runAdaptiveQuestionTurnInner(
  input: AdaptiveTurnInput,
  primaryScope: Di21PrimaryRequestScope,
): Promise<AdaptiveTurnResult> {
  let current = bindPersonalAnalysisProfile(input.session, input.now);
  const du0 = current.decision_understanding;
  if (du0) {
    const sentPlanIds = new Set<string>();
    if (du0.last_sent_question?.plan_id) {
      sentPlanIds.add(du0.last_sent_question.plan_id);
    }
    if (current.adaptive_ask_plan?.plan_id) {
      sentPlanIds.add(current.adaptive_ask_plan.plan_id);
    }
    for (const claim of du0.budget.clarification_claims ?? []) {
      if (
        (claim.status === "confirmed" || claim.status === "claimed") &&
        claim.plan_id
      ) {
        sentPlanIds.add(claim.plan_id);
      }
    }
    const budget = reconcileClarificationClaims(
      du0.budget,
      { sent_plan_ids: [...sentPlanIds] },
      input.now,
    );
    if (budget !== du0.budget) {
      current = {
        ...current,
        decision_understanding: { ...du0, budget },
      };
    }
  }
  let e1VerifiedByproducts: E1VerifiedByproducts | null = null;
  let pendingDetail: LightInterviewPrimaryTurnResult["clarification"];
  let proposedDetail: { need_id:string; question:string; reason:string } | undefined;
  const buildUnderstanding = (
    args: Parameters<typeof buildUnderstandingState>[0],
  ): UnderstandingState => {
    input.test_hooks?.beforeUnderstandingBuild?.();
    return buildUnderstandingState(args);
  };
  const dc0 = current.decision_context;
  if (!dc0 || (dc0.status !== "draft" && dc0.status !== "final")) {
    return {
      session: current,
      outcome: "not_applicable_phase",
      answer_event: null,
      understanding: null,
      plan: null,
      authorized_question: null,
      persist_error: "no_dc",
    };
  }

  // 1) Blueprint
  const bp = ensureDecisionBlueprint(current, { now: input.now });
  current = bp.session;

  let answer_event: AnswerEvent | null = null;
  let persist_error: string | undefined;

  // 2) Answer Interpretation → DC Update (unless init_only)
  if (!input.init_only) {
    const statement = input.statement.trim();
    const protectionLocale = input.locale ?? current.locked_output_locale ?? "zh";
    if (!statement) {
      return {
        session: current,
        outcome: "not_applicable_phase",
        answer_event: null,
        understanding: null,
        plan: null,
        authorized_question: null,
        persist_error: "empty_statement",
      };
    }
    // H5-R3: code-only preflight. Semantic kind comes from Primary later.
    // Duplicate source_turn_id: re-apply protection idempotently (no streak bump).
    // Blocking protection surfaces (warn/lock/…) replay as protection outcomes.
    // Previously-allowed turns fall through so Pending Answer / Pending Control
    // can emit their specific replay labels — Primary must not run again.
    const protectionState = readIntakeProtection(current);
    const protectionTurnAlreadyProcessed =
      Boolean(protectionState.last_processed_turn_id) &&
      protectionState.last_processed_turn_id === input.source_turn_id;
    if (protectionTurnAlreadyProcessed) {
      const replay = applyIntakeProtection({
        state: protectionState,
        kind: placeholderIntakeKind(protectionState.last_kind),
        nowIso: input.now,
        turnId: input.source_turn_id,
      });
      current = withIntakeProtection(current, replay.state);
      if (mapIntakeProtectionOutcome(replay.action)) {
        return intakeProtectionTurnResult(current, replay, protectionLocale);
      }
    }
    if (statement === INTAKE_CONTINUE_TOKEN) {
      const continued = applyIntakeProtection({
        state: readIntakeProtection(current),
        kind: "continue",
        nowIso: input.now,
        turnId: input.source_turn_id,
      });
      current = withIntakeProtection(current, continued.state);
      return intakeProtectionTurnResult(current, continued, protectionLocale);
    }
    const protectionGate = inspectIntakeProtectionGate(
      readIntakeProtection(current),
      Number.isFinite(Date.parse(input.now)) ? Date.parse(input.now) : Date.now(),
    );
    if (protectionGate.block_model) {
      const structural = applyIntakeProtection({
        state: readIntakeProtection(current),
        kind: placeholderIntakeKind(readIntakeProtection(current).last_kind),
        nowIso: input.now,
        turnId: input.source_turn_id,
      });
      current = withIntakeProtection(current, structural.state);
      return intakeProtectionTurnResult(current, structural, protectionLocale);
    }
    const priorClarify = findClarifiedConflictForTurn(
      current,
      input.source_turn_id,
    );
    const clarifyKey = `dc_conflict_clarify:${current.session_id}:${input.source_turn_id}`;
    const keySeen = (current.decision_context_idempotency_keys ?? []).includes(
      clarifyKey,
    );
    const lastSentTarget =
      current.decision_understanding?.last_sent_question?.conflict_clarification ??
      null;
    const clarifyTarget =
      lastSentTarget ??
      (priorClarify
        ? {
            conflict_id: priorClarify.conflict_id,
            fact_ids: [...priorClarify.fact_ids],
          }
        : null);
    const turnKind =
      priorClarify || keySeen || lastSentTarget
        ? ("conflict_clarification" as const)
        : isActivePendingAnswerResolution(current.pending_answer_resolution)
          ? ("pending_clarification" as const)
          : isActivePendingIntakeControl(current.pending_intake_control)
            ? ("intake_control_follow_up" as const)
            : ("ordinary_answer" as const);
    const sourceInput = {
      source_turn_id: input.source_turn_id,
      statement,
      now: input.now,
      turn_kind: turnKind,
    };
    current = recordAnswerSource(current, sourceInput);
    // Every failure return keeps the raw answer record and nothing else.
    const failureSession = recordAnswerSource(input.session, sourceInput);
    if (priorClarify || keySeen || lastSentTarget) {
      if (!clarifyTarget) {
        // Persist key seen but Conflict record missing: still avoid ordinary writes.
        current = activateNextBlueprintPriorityBand(current, input.now);
        const understanding = buildUnderstanding({
          session: current,
          blueprint: current.decision_blueprint!,
          now: input.now,
          last_answer_event_id: null,
        });
        const planned = await planFromState(current, understanding, input.now);
        return {
          session: planned.session,
          outcome: "idempotent_replay",
          answer_event: null,
          understanding: planned.understanding,
          plan: planned.plan,
          authorized_question: planned.authorized_question,
          persist_error: "idempotent_skip",
          ask_error: planned.planner_block
            ? `${planned.planner_block.reason_code}:${planned.planner_block.detail}`
            : undefined,
        };
      }
      // H5-R3-FU1: Conflict Clarification is an eligible Primary turn.
      // Structural idempotent replay does not invoke Primary.
      if (
        isConflictClarificationTurnAlreadyApplied(
          current,
          input.source_turn_id,
          clarifyTarget,
        )
      ) {
        return applyConflictClarificationFromPrimary({
          current,
          original: failureSession,
          statement,
          source_turn_id: input.source_turn_id,
          now: input.now,
          target: clarifyTarget,
          resolution: null,
          buildUnderstanding,
          planFromState,
          withUnderstanding,
          outcomeFromPlanResult,
          errorText,
          persistOverride: input.test_hooks?.conflictClarifyPersist,
        });
      }
      current = refreshDecisionUnderstanding(current, { now: input.now });
      const understandingPre = current.decision_understanding;
      if (!understandingPre) {
        return interpretationFailureResult(failureSession, {
          ok: false,
          reason: "call_failed",
          detail: "understanding_missing_before_primary_qa_conflict",
        });
      }
      const legalPre = buildLegalCandidatesForUnderstanding({
        session: current,
        plan: liveNonClarificationPlan(current),
        intake_layer: understandingPre.current_intake_layer ?? null,
        locale: input.locale,
      });
      markPrimaryInvoked(primaryScope);
      kickPersonalFeatureAnalysisParallel({
        session: current,
        source_turn_id: input.source_turn_id,
        user_statement: statement,
        locale: input.locale,
        signal: input.signal,
        eligible: false,
      });
      const primary = await invokeDedicatedLightInterviewPrimary({
        session: current,
        understanding: understandingPre,
        statement,
        source_turn_id: input.source_turn_id,
        locale: input.locale,
        now: input.now,
        signal: input.signal,
        plan: liveNonClarificationPlan(current),
        legal_candidates: legalPre,
        test_hooks: input.test_hooks,
        expectedFlow: "conflict_clarification",
        scope: primaryScope,
      });
      if (!primary.ok) {
        discardPrimaryOutput(primaryScope);
        const mappedReason: Extract<
          ModelInterpretationResult,
          { ok: false }
        >["reason"] = primary.reason.includes("invalid_json")
          ? "invalid_json"
          : primary.reason.includes("invalid") ||
              primary.reason.includes("schema")
            ? "invalid_schema"
            : "call_failed";
        const salvage =
          primary.primary_partial.natural_response === "validated"
            ? primary.salvage_response_text?.trim() || undefined
            : undefined;
        const salvageReplies =
          salvage && primary.salvage_suggested_replies?.length === 3
            ? primary.salvage_suggested_replies
            : undefined;
        return interpretationFailureResult(
          failureSession,
          {
            ok: false,
            reason: mappedReason,
            detail: `${primary.reason}${primary.detail ? `:${primary.detail}` : ""}`,
          },
          {
            model_response_text: salvage,
            suggested_replies: salvageReplies,
            primary_partial: primary.primary_partial,
            formal_ask_audit: formalAskAuditFromPrimaryFailure(
              primary,
              failureSession,
            ),
          },
        );
      }
      const conflictProtection = commitIntakeProtectionFromPrimary({
        keepQuestionOpen: input.test_hooks?.lightInterviewPrimaryE1?.modelLed,
        session: current,
        resolution: primary.output.intake_protection_resolution,
        nowIso: input.now,
        turnId: input.source_turn_id,
        locale: protectionLocale,
      });
      if (conflictProtection.status === "rejected") {
        discardPrimaryOutput(primaryScope);
        return {
          ...interpretationFailureResult(failureSession, {
            ok: false,
            reason: "call_failed",
            detail: conflictProtection.reason,
          }),
          persist_error: conflictProtection.reason,
        };
      }
      if (conflictProtection.status === "blocked") {
        discardPrimaryOutput(primaryScope);
        return conflictProtection.result;
      }
      current = conflictProtection.session;
      const modelLed = input.test_hooks?.lightInterviewPrimaryE1?.modelLed;
      if (!modelLed) discardPrimaryOutput(primaryScope);
      const resolved = await applyConflictClarificationFromPrimary({
        current,
        original: failureSession,
        statement,
        source_turn_id: input.source_turn_id,
        now: input.now,
        target: clarifyTarget,
        resolution: primary.output.conflict_clarification_resolution,
        // H5-R3-FU2: surface the same Primary natural reply the Agent collecting path reads.
        model_response_text: primary.output.response.response_text,
        suggested_replies: primary.output.response.suggested_replies,
        buildUnderstanding,
        planFromState: modelLed ? stageAfterResolution : planFromState,
        withUnderstanding,
        outcomeFromPlanResult,
        errorText,
        persistOverride: input.test_hooks?.conflictClarifyPersist,
      });
      if (modelLed && !resolved.persist_error &&
          isConflictClarificationTurnAlreadyApplied(resolved.session,input.source_turn_id,clarifyTarget)) {
        primaryScope.committedAspectTurn=input.source_turn_id;
        primaryScope.primaryOutput=primary.output;
        const next=primary.continuation;
        if (next) primaryScope.continuation={...primary.output,
          investigation_path:syncInvestigationPathToNeed({path:emptyInvestigationPath(),
            need_id:next.need_id,formal_question:next.question,reason:next.reason})};
      }
      return resolved;
    }

    // Committed source_turn already visible on the inbound DC: short-circuit
    // BEFORE pending-bind / intake-control (which may call Primary). New
    // clarification / goal-confirm turns use fresh source_turn_ids and pass.
    // Preserve authoritative inbound Understanding/control — do not rebuild
    // from a losing request's ephemeral materials.
    if (ordinarySourceTurnAlreadyApplied(current, input.source_turn_id)) {
      discardPrimaryOutput(primaryScope);
      const live =
        liveNonClarificationPlan(current) ??
        current.decision_understanding?.next_question_plan ??
        current.adaptive_ask_plan ??
        null;
      const lastSent = current.decision_understanding?.last_sent_question ?? null;
      const plan =
        live && lastSent && lastSent.plan_id === live.plan_id ? live : live;
      return {
        session: current,
        outcome: "idempotent_replay",
        answer_event: null,
        understanding: current.decision_understanding ?? null,
        plan,
        authorized_question:
          lastSent?.question_text ?? plan?.question_text ?? null,
        persist_error: "turn_already_mapped",
        model_response_text: undefined,
        suggested_replies: undefined,
      };
    }

    const existingPending = current.pending_answer_resolution;
    if (isActivePendingAnswerResolution(existingPending)) {
      return handlePendingAnswerResolutionTurn({
        current,
        original: failureSession,
        statement,
        source_turn_id: input.source_turn_id,
        now: input.now,
        locale: input.locale,
        signal: input.signal,
        buildUnderstanding,
        planFromState,
        persist_error: undefined,
        test_hooks: input.test_hooks,
        primaryScope,
      });
    }
    if (
      existingPending &&
      pendingSourceTurnIds(existingPending).includes(input.source_turn_id)
    ) {
      // Terminal or inactive pending: replay the original source turn without
      // restoring a refused clarification or recounting budget.
      return replayInactivePendingResolution({
        session: current,
        pending: existingPending,
      });
    }

    // H5-R2: clarification turn already finalized (bind / refuse / unclear / …).
    // Even after pending clears, the same clarification source_turn_id must not
    // re-enter ordinary Primary or write again.
    const clarifHandledKey = pendingAnswerClarificationTurnKey(
      current.session_id,
      input.source_turn_id,
    );
    if (
      (current.decision_context_idempotency_keys ?? []).includes(clarifHandledKey)
    ) {
      discardPrimaryOutput(primaryScope);
      const stillPending = current.pending_answer_resolution;
      if (isActivePendingAnswerResolution(stillPending)) {
        return pendingOrchestrationResult({
          session: current,
          pending: stillPending as PendingAnswerResolution,
          answer_event: null,
          persist_error: "pending_answer_resolution_replay",
          outcome: "idempotent_replay",
        });
      }
      return idempotentOrdinaryReplayResult({
        session: current,
        source_turn_id: input.source_turn_id,
        now: input.now,
        persist_error: "pending_answer_resolution_replay",
        buildUnderstanding,
        planFromState,
      });
    }

    const existingControl = current.pending_intake_control;
    if (isActivePendingIntakeControl(existingControl)) {
      return handlePendingIntakeControlTurn({
        current,
        original: failureSession,
        statement,
        source_turn_id: input.source_turn_id,
        now: input.now,
        locale: input.locale,
        signal: input.signal,
        buildUnderstanding,
        planFromState: input.test_hooks?.lightInterviewPrimaryE1?.modelLed ? stageAfterResolution : planFromState,
        test_hooks: input.test_hooks,
        primaryScope,
      });
    }
    if (
      existingControl &&
      (controlSourceTurnIds(existingControl).includes(input.source_turn_id) ||
        input.source_turn_id === existingControl.last_resolved_turn_id)
    ) {
      return replayInactiveIntakeControl({
        session: current,
        control: existingControl,
      });
    }

    current = refreshDecisionUnderstanding(current, { now: input.now });
    if (current.decision_understanding && input.test_hooks?.lightInterviewDeliveryPolicy) {
      const prePrimaryPolicy = await deriveLightInterviewDeliveryPolicy({
        test_hooks: input.test_hooks,
        session: current,
        understanding: current.decision_understanding,
        now: input.now,
        phase: "pre_primary_refresh",
        persist_ok: true,
        answered_source_turn_id: input.source_turn_id,
      });
      const overlaid = overlayUnderstandingForDelivery(
        current.decision_understanding,
        prePrimaryPolicy,
      );
      current = {
        ...current,
        decision_understanding: overlaid,
      };
    }
    // Already-committed ordinary turn: replay without a second Primary generation.
    if (ordinarySourceTurnAlreadyApplied(current, input.source_turn_id)) {
      discardPrimaryOutput(primaryScope);
      return idempotentOrdinaryReplayResult({
        session: current,
        source_turn_id: input.source_turn_id,
        now: input.now,
        persist_error: "turn_already_mapped",
        buildUnderstanding,
        planFromState,
      });
    }
    // Protection already consumed this source_turn_id (valid Primary outcome).
    // Pending Answer / Control replay above had first claim; ordinary path must
    // not invoke Primary again.
    if (protectionTurnAlreadyProcessed) {
      discardPrimaryOutput(primaryScope);
      return idempotentOrdinaryReplayResult({
        session: current,
        source_turn_id: input.source_turn_id,
        now: input.now,
        persist_error: "intake_protection_replay",
        buildUnderstanding,
        planFromState,
      });
    }
    // DI2.1: one Primary Q&A call (answer interpretation + understanding + preferences).
    // Do not call interpretAnswerWithModel + generateDecisionUnderstandingTurn as a pair.
    const understandingPre = current.decision_understanding;
    if (!understandingPre) {
      return interpretationFailureResult(failureSession, {
        ok: false,
        reason: "call_failed",
        detail: "understanding_missing_before_primary_qa",
      });
    }
    const legalPre = buildLegalCandidatesForUnderstanding({
      session: current,
      plan: liveNonClarificationPlan(current),
      intake_layer: understandingPre.current_intake_layer ?? null,
      locale: input.locale,
    });
    markPrimaryInvoked(primaryScope);
    // DI21-D: ordinary collecting — parallel Personal Feature Analysis (no await).
    // Forward the PFA substitute only when the ordinary E1 candidate deps are complete.
    const e1Hook = input.test_hooks?.lightInterviewPrimaryE1;
    const ordinaryCandidateE1 =
      Boolean(e1Hook) &&
      lightInterviewCandidateHooksComplete(input.test_hooks);
    kickPersonalFeatureAnalysisParallel({
      session: current,
      source_turn_id: input.source_turn_id,
      user_statement: statement,
      current_question:
        understandingPre.current_understanding?.decision_question ?? null,
      locale: input.locale,
      signal: input.signal,
      eligible: !e1Hook?.modelLed,
      testLunaCaller: ordinaryCandidateE1
        ? e1Hook?.personalFeatureLunaCaller
        : undefined,
    });
    let primary: PrimaryQaResult;
    if (e1Hook) {
      if (!lightInterviewCandidateHooksComplete(input.test_hooks)) {
        discardPrimaryOutput(primaryScope);
        return interpretationFailureResult(failureSession, {
          ok: false,
          reason: "call_failed",
          detail: "light_interview_candidate_incomplete",
        });
      }
      const e1 = await generateLightInterviewPrimaryTurn({
        session: current,
        understanding: understandingPre,
        user_statement: statement,
        source_turn_id: input.source_turn_id,
        locale:
          input.locale?.trim() ||
          current.locked_output_locale ||
          "zh",
        init_only: false,
        now: input.now,
        signal: input.signal,
        reviewProposal: e1Hook.reviewProposal,
        modelLed: e1Hook.modelLed,
        allowOutputCorrection: e1Hook.allowOutputCorrection,
        onQuestionRepair: repair => { primaryScope.repairQuestion = repair; },
        lunaCaller: e1Hook.lunaCaller,
      });
      if (e1.ok) {
        const next = e1.light_output?.next;
        if (next && e1.flow === "ordinary" && e1.light_output?.answer?.classification === "partial_answer" &&
            e1.request?.inquiry.material_gaps.includes(next.need_id) &&
            e1.output.investigation_path.selected_need_id === next.need_id &&
            e1.output.investigation_path.formal_question === next.question &&
            e1.output.response.suggested_replies.length === 3) {
          proposedDetail = next;
        }
        primaryScope.alternative = e1.alternative;
        primaryScope.clarification = e1.clarification;
        // A partial answer may describe the missing detail separately from
        // the actual next question. Preserve both, bound to this same role.
        const partial = e1.light_output?.answer;
        if (e1Hook.modelLed && e1.flow==="ordinary" && (partial?.classification==="partial_answer" || partial?.classification==="vague_answer") &&
            partial.unresolved_aspects?.length && next &&
            e1.request?.last_question?.dir_ids?.some(dir=>next.need_id==="need:dc:"+dir) &&
            e1.output.investigation_path.selected_need_id===next.need_id &&
            e1.output.investigation_path.formal_question===next.question &&
            e1.output.response.suggested_replies.length===3) {
          pendingDetail={aspect:partial.unresolved_aspects[0],question:next.question,
            suggestions:e1.output.response.suggested_replies};
          // A no-write answer enters pending control before the writer.
          // The send guard still binds the exact source, item and plan.
          if (partial.classification==="vague_answer" || !partial.changes.length) primaryScope.clarification=pendingDetail;
        }
        primaryScope.repairConflict = e1.repairConflict;
        e1VerifiedByproducts = {
          volunteered_evidence: e1.volunteered_evidence,
          correction: e1.correction,
        };
      }
      primary = e1;
    } else {
      primary = await generatePrimaryQaTurn({
        session: current,
        understanding: understandingPre,
        plan: liveNonClarificationPlan(current),
        legal_candidate_ids: legalPre.map((c) => c.candidate_id),
        legal_candidates: legalPre,
        locale: input.locale,
        init_only: false,
        user_statement: statement,
        source_turn_id: input.source_turn_id,
        signal: input.signal,
        testHook: input.test_hooks?.primaryQaModel,
        testLunaCaller: input.test_hooks?.primaryQaLunaCaller,
      });
    }
    if (!primary.ok) {
      discardPrimaryOutput(primaryScope);
      const mappedReason: Extract<ModelInterpretationResult, { ok: false }>["reason"] =
        primary.reason.includes("invalid_json")
          ? "invalid_json"
          : primary.reason.includes("invalid") || primary.reason.includes("schema")
            ? "invalid_schema"
            : "call_failed";
      const salvage =
        primary.primary_partial.natural_response === "validated"
          ? primary.salvage_response_text?.trim() || undefined
          : undefined;
      const salvageReplies =
        salvage && primary.salvage_suggested_replies?.length === 3
          ? primary.salvage_suggested_replies
          : undefined;
      return interpretationFailureResult(
        failureSession,
        {
          ok: false,
          reason: mappedReason,
          detail: `${primary.reason}${primary.detail ? `:${primary.detail}` : ""}`,
        },
        {
          model_response_text: salvage,
          suggested_replies: salvageReplies,
          primary_partial: primary.primary_partial,
          formal_ask_audit: formalAskAuditFromPrimaryFailure(
            primary,
            failureSession,
          ),
        },
      );
    }
    const ordinaryProtection = commitIntakeProtectionFromPrimary({
      keepQuestionOpen: input.test_hooks?.lightInterviewPrimaryE1?.modelLed,
      session: current,
      resolution: primary.output.intake_protection_resolution,
      nowIso: input.now,
      turnId: input.source_turn_id,
      locale: protectionLocale,
    });
    if (ordinaryProtection.status === "rejected") {
      discardPrimaryOutput(primaryScope);
      return {
        ...interpretationFailureResult(failureSession, {
          ok: false,
          reason: "call_failed",
          detail: ordinaryProtection.reason,
        }),
        persist_error: ordinaryProtection.reason,
      };
    }
    if (ordinaryProtection.status === "blocked") {
      discardPrimaryOutput(primaryScope);
      return ordinaryProtection.result;
    }
    current = ordinaryProtection.session;
    if (lightInterviewCandidateHooksComplete(input.test_hooks)) {
      const lead = primary.output.response.response_text.trim();
      if (lead && !/[?？؟]/u.test(lead)) primaryScope.clarificationLead = lead;
    }
    // Request-scoped only — enrich reads this from the same call stack, never a module Map.
    stashPrimaryOutput(primaryScope, primary.output);
    const interpreted = {
      ok: true as const,
      draft: primary.output.answer_interpretation,
      stripped_authority_fields: [] as string[],
      call_meta: {
        source: primary.call_meta.source,
        provider: primary.call_meta.provider,
        model: primary.call_meta.model,
        finish_reason: null as string | null,
        latency_ms: primary.call_meta.latency_ms,
      },
    };
    const e1Correction = e1VerifiedByproducts
      ? e1VerifiedByproducts.correction
      : undefined;
    answer_event = eventFromInterpretation({
      session: current,
      statement,
      source_turn_id: input.source_turn_id,
      interpreted,
      d1CorrectionValidator: d1CorrectionValidatorFromHooks(
        input.test_hooks,
        e1Correction,
      ),
    });
    const d1Candidate =
      input.test_hooks?.lightInterviewDeliveryPolicy &&
      input.test_hooks?.lightInterviewD1Candidate
        ? input.test_hooks.lightInterviewD1Candidate
        : null;
    if (d1Candidate) {
      const acceptExisting = d1Candidate.canAcceptExistingAnswer({
        session: current,
        now: input.now,
        source_turn_id: input.source_turn_id,
      });
      // The cap ends formal questioning, not the user's ability to volunteer
      // evidence. Never revive a consumed send or direct answer authority.
      const voluntary = !acceptExisting.ok && acceptExisting.reason==="missing_sent_plan" &&
        e1Hook?.modelLed && !canSendAnotherOrdinaryQuestion(current) &&
        interpreted.draft.classification==="supplement" && !interpreted.draft.extracted_items.length &&
        !answer_event.proposed_writes.length && !answer_event.control_items?.length &&
        !answer_event.unresolved_items.length && !e1Correction &&
        current.messages.some(m=>m.role==="user" && !m.is_rejected &&
          m.client_id===input.source_turn_id && m.content.trim()===statement);
      if (acceptExisting.ok || voluntary) {
        answer_event = d1Candidate.projectGroundedWrites(
          answer_event,
          answer_event.raw_text,
        );
        const scoped=e1Hook?.modelLed && e1Hook.reviewProposal?.boundaries;
        const sent=current.decision_understanding?.last_sent_question;
        if (acceptExisting.ok && scoped && sent && (sent.need_ids?.length??0)>1 &&
            !answer_event.unresolved_items.length && !answer_event.control_items?.length &&
            ["partial_answer","clear_answer","estimate","unknown","declined"].includes(answer_event.classification)) {
          const raw=answer_event.raw_text;
          // Never spread a scoped refusal/unknown over the other members of a bundle.
          const writes=answer_event.proposed_writes.filter(w=>w.status!=="unknown" && w.status!=="declined");
          for (const code of sent.fact_role_codes??[]) {
            const rows=scoped.filter((v):v is Record<string,unknown>=>!!v && typeof v==="object" &&
              "role_code" in v && v.role_code===code);
            if (rows.length!==1) continue;
            const {status,source_quote:q}=rows[0];
            const match=/^v1\/dir\/([^/]+)\/role\/([^/]+)$/.exec(code);
            if (!match || !sent.dir_ids.includes(match[1]) || (status!=="unknown" && status!=="declined") ||
                typeof q!=="string" || !q.trim() || q.length>500 || !raw.includes(q) ||
                raw.indexOf(q)!==raw.lastIndexOf(q) || writes.some(w=>w.related_dir_ids.includes(match[1]) &&
                  w.fact_roles.includes(match[2]))) continue;
            const start=raw.indexOf(q);
            if (writes.some(w=>w.provenance?.some(v=>v.located_start!=null && v.located_end!=null &&
                v.located_start<start+q.length && v.located_end>start))) continue;
            writes.push({kind:"reality_fact",statement:q,status,verification_level:"none",
              fact_roles:[match[2]],related_dir_ids:[match[1]],provenance:[{
                source_turn_id:input.source_turn_id,statement_basis:"raw_user_statement",source_quote:q,
                located_start:start,located_end:start+q.length,extracted_index:null,extracted_text:null,
                model_source_start:null,model_source_end:null}]});
          }
          answer_event={...answer_event,proposed_writes:writes};
        }
        const groundedOrdinaryWrites = answer_event.proposed_writes;
        const volunteeredItems = e1VerifiedByproducts
          ? e1VerifiedByproducts.volunteered_evidence
          : input.test_hooks?.lightInterviewVolunteeredEvidence?.() ?? null;
        const dedicatedActive =
          isActivePendingAnswerResolution(current.pending_answer_resolution) ||
          isActivePendingIntakeControl(current.pending_intake_control);
        if (
          volunteeredItems &&
          volunteeredItems.length > 0 &&
          (!dedicatedActive && input.test_hooks?.lightInterviewPrimaryE1?.modelLed
            ? voluntary || mayBindAdditionalEvidence(answer_event)
            : d1Candidate.volunteeredWritesAllowed({
            classification: answer_event.classification,
            unresolved_count: answer_event.unresolved_items.length,
            dedicated_active: dedicatedActive,
          }))
        ) {
          const merged = d1Candidate.mergeVolunteeredWrites({
            event: answer_event,
            session: current,
            source_turn_id: input.source_turn_id,
            items: volunteeredItems,
          });
          if (!merged.ok) {
            answer_event = {
              ...answer_event,
              proposed_writes: groundedOrdinaryWrites,
              notes: [
                ...answer_event.notes,
                `light_interview_volunteered_reject:${merged.reason ?? "binding_rejected"}`,
              ].slice(0, 40),
            };
          } else if (merged.bindings.length > 0) {
            const attached = d1Candidate.attachVolunteeredBindings(
              current,
              input.source_turn_id,
              merged.bindings,
            );
            if (!attached.ok) {
              answer_event = {
                ...merged.event,
                proposed_writes: groundedOrdinaryWrites,
                notes: [
                  ...merged.event.notes,
                  `light_interview_volunteered_reject:${attached.reason ?? "binding_attach_failed"}`,
                ].slice(0, 40),
              };
            } else {
              // Without a sent plan the ordinary event carries no target.
              // Only successfully bound volunteered items can form a supplement.
              answer_event = voluntary ? {...merged.event,classification:"supplement"} : merged.event;
              current = attached.session;
            }
          } else {
            answer_event = merged.event;
          }
        }
      } else {
        answer_event = {
          ...answer_event,
          proposed_writes: [],
          notes: [
            ...answer_event.notes,
            `light_interview_answer_not_accepted:${acceptExisting.reason ?? "rejected"}`,
          ].slice(0, 40),
        };
      }
      answer_event = d1RevalidateCorrectionBeforeWrite({
        hooks: input.test_hooks,
        session: current,
        source_turn_id: input.source_turn_id,
        event: answer_event,
        e1Correction,
      });
    }
    current = recordAnswerInterpretation(current, input.source_turn_id, answer_event, input.now);
    // Keep field-level rejection audit without asking users to resolve
    // internal role codes. Model-authored unresolved aspects use intake control.
    const pendingUnresolved = input.test_hooks?.lightInterviewPrimaryE1?.modelLed
      ? [] : continuableUnresolvedItems(answer_event.unresolved_items);

    // Not an answer to the sent question: write nothing, charge nothing, and
    // re-present the same authorized question (same plan_id → no new budget).
    if (
      answer_event.classification === "off_topic" ||
      answer_event.classification === "invalid_input"
    ) {
      // Drop request-scoped Primary so enrich cannot apply response_text / preferences.
      discardPrimaryOutput(primaryScope);
      current = attachIntakeControlFromEvent(current, answer_event, statement, input.now);
      if (isActivePendingIntakeControl(current.pending_intake_control)) {
        return intakeControlOrchestrationResult({
          session: current,
          control: current.pending_intake_control!,
          answer_event,
          persist_error: `${answer_event.classification}_no_dc_write`,
          outcome: "planned",
        });
      }
      const live = liveNonClarificationPlan(current);
      if (live) {
        return {
          session: current,
          outcome: "planned",
          answer_event,
          understanding: current.decision_understanding ?? null,
          plan: live,
          authorized_question: live.question_text,
          persist_error: `${answer_event.classification}_no_dc_write`,
        };
      }
    }

    try {
      const applied = await applyAnswerEventToSessionDc(current, answer_event, {
        now: input.now,
      });
      if (applied.skipped_reason === "turn_already_mapped") {
        // Idempotent replay: rebuild understanding/plan from existing DC, no dup writes.
        // M2.3-R2-FU2: preserve planner_blocked — do not drop nonterminal protection.
        discardPrimaryOutput(primaryScope);
        current = activateNextBlueprintPriorityBand(current, input.now);
        const understanding = buildUnderstanding({
          session: current,
          blueprint: current.decision_blueprint!,
          now: input.now,
          last_answer_event_id: answer_event.event_id,
        });
        const planned = await planFromState(current, understanding, input.now);
        if (planned.planner_block) {
          return {
            session: planned.session,
            outcome: "planner_blocked",
            ask_error: `${planned.planner_block.reason_code}:${planned.planner_block.detail}`,
            answer_event,
            understanding: planned.understanding,
            plan: planned.plan,
            authorized_question: planned.authorized_question,
            persist_error: "turn_already_mapped",
          };
        }
        const lastSent =
          current.decision_understanding?.last_sent_question ??
          planned.understanding.last_sent_question ??
          null;
        const existingPlan =
          current.adaptive_ask_plan ??
          current.decision_understanding?.next_question_plan ??
          null;
        if (existingPlan && lastSent && lastSent.plan_id === existingPlan.plan_id) {
          const recovered: UnderstandingState = {
            ...planned.understanding,
            next_question_plan: existingPlan,
            last_sent_question: lastSent,
            budget: current.decision_understanding?.budget ?? planned.understanding.budget,
          };
          return {
            session: withUnderstanding(
              current,
              recovered,
              existingPlan,
              current.intake_ask_plan ?? null,
            ),
            outcome: "idempotent_replay",
            answer_event,
            understanding: recovered,
            plan: existingPlan,
            authorized_question: lastSent.question_text,
            persist_error: "turn_already_mapped",
          };
        }
        return {
          session: planned.session,
          outcome: "idempotent_replay",
          answer_event,
          understanding: planned.understanding,
          plan: planned.plan,
          authorized_question: planned.authorized_question,
          persist_error: "turn_already_mapped",
        };
      }
      if (!applied.applied) {
        if (pendingUnresolved.length > 0 && applied.skipped_reason !== "turn_already_mapped") {
          discardPrimaryOutput(primaryScope);
          current = finishPendingFromEvent(current, answer_event, statement, input.now);
          current = attachIntakeControlFromEvent(current, answer_event, statement, input.now);
          return pendingOrchestrationResult({
            session: current,
            pending: current.pending_answer_resolution!,
            answer_event,
            persist_error: "pending_answer_resolution",
            outcome: "planned",
          });
        }
        current = attachIntakeControlFromEvent(current, answer_event, statement, input.now);
        if (isActivePendingIntakeControl(current.pending_intake_control)) {
          discardPrimaryOutput(primaryScope);
          return intakeControlOrchestrationResult({
            session: current,
            control: current.pending_intake_control!,
            answer_event,
            persist_error: applied.skipped_reason,
            outcome: "planned",
          });
        }
        // Off-topic / invalid / non-role unresolved: still recompute understanding.
        current = activateNextBlueprintPriorityBand(current, input.now);
        const understanding = buildUnderstanding({
          session: current,
          blueprint: current.decision_blueprint!,
          now: input.now,
          last_answer_event_id: answer_event.event_id,
        });
        const planned = input.test_hooks?.lightInterviewPrimaryE1?.modelLed
          ? stageModelTurn(current, understanding) : await planFromState(current, understanding, input.now);
        return {
          session: planned.session,
          outcome: outcomeFromPlanResult(planned),
      ask_error: planned.planner_block
        ? `${planned.planner_block.reason_code}:${planned.planner_block.detail}`
        : undefined,
          answer_event,
          understanding: planned.understanding,
          plan: planned.plan,
          authorized_question: planned.authorized_question,
          persist_error: applied.skipped_reason,
        };
      }

      // Persist DC via C1 (budget bump on session before commit)
      const key = `dc_collect:${current.session_id}:${input.source_turn_id}`;
      let working: POJUSessionState = {
        ...applied.session,
        decision_understanding:
          applied.session.decision_understanding ?? current.decision_understanding,
        decision_blueprint:
          current.decision_blueprint ?? applied.session.decision_blueprint,
        messages: current.messages,
        agent_v2: current.agent_v2,
      };
      working = sessionWithCoreBudgetAfterMaterialWrite(
        working,
        applied,
        answer_event,
        input.source_turn_id,
      );
      const persistFn =
        input.test_hooks?.dcCollectPersist ?? persistDcLifecycleChange;
      const persisted = await persistFn(input.session, working, key);
      if (persisted.error === "idempotent_skip") {
        // C1 already has this turn — do not treat this request's Primary as a new commit.
        discardPrimaryOutput(primaryScope);
        return idempotentOrdinaryReplayResult({
          session: {
            ...persisted.session,
            decision_understanding:
              persisted.session.decision_understanding ??
              working.decision_understanding ??
              current.decision_understanding,
            adaptive_ask_plan:
              persisted.session.adaptive_ask_plan ??
              working.adaptive_ask_plan ??
              current.adaptive_ask_plan,
            intake_ask_plan:
              persisted.session.intake_ask_plan ??
              working.intake_ask_plan ??
              current.intake_ask_plan,
          },
          source_turn_id: input.source_turn_id,
          now: input.now,
          persist_error: "idempotent_skip",
          buildUnderstanding,
          planFromState,
        });
      } else if (!persisted.committed) {
        discardPrimaryOutput(primaryScope);
        return {
          session: failureSession,
          outcome: "dc_persist_failed",
          answer_event,
          understanding: null,
          plan: null,
          authorized_question: null,
          persist_error: persisted.error ?? "persist_failed",
        };
      } else {
        // Keep C1 revision mirrors from commit.session — caller/savePOJUSession
        // must not see a stale session_revision after DC write.
        current = {
          ...applied.session,
          ...persisted.session,
          decision_context:
            persisted.session.decision_context ?? applied.session.decision_context,
          decision_context_versions:
            persisted.session.decision_context_versions ??
            applied.session.decision_context_versions,
          decision_context_idempotency_keys:
            persisted.session.decision_context_idempotency_keys ??
            applied.session.decision_context_idempotency_keys,
          control_plane:
            persisted.session.control_plane ?? applied.session.control_plane,
          decision_blueprint: applied.session.decision_blueprint,
          messages: applied.session.messages,
          agent_v2: applied.session.agent_v2,
          session_revision: persisted.session.session_revision,
          dc_write_revision: persisted.session.dc_write_revision,
          decision_understanding: working.decision_understanding,
        };
      }
      if (
        answer_event.classification === "unknown" ||
        answer_event.classification === "declined"
      ) {
        current = refundSentQuestion(current);
      }

      // Keep partial-answer notes in the source audit. When the model already
      // supplied a usable follow-up, do not schedule a second, templated ask.
      // Dedicated clarification, truncation and all other controls retain priority.
      let controlEvent = answer_event;
      if (input.test_hooks?.lightInterviewPrimaryE1?.modelLed && proposedDetail &&
          primaryScope.primaryOutput && !primaryScope.clarification && !persist_error &&
          answer_event.control_items?.length && answer_event.control_items.every(item =>
            item.kind === "unresolved_aspect" && item.text !== LONG_ANSWER_ASPECT_TEXT)) {
        const refinement = bindPartialAnswerRefinement(current, input.source_turn_id, proposedDetail, true);
        const check = await inspectLightInterviewDeliveryReadiness({
          session: current, answered_source_turn_id: input.source_turn_id, now: input.now,
          persist_ok: true, refinement,
        });
        if (check.can_send_another_ordinary_question && check.material_gap_need_ids.includes(proposedDetail.need_id)) {
          controlEvent = { ...answer_event, control_items: [] };
        }
      }
      if (!persist_error && pendingDetail && controlEvent.control_items?.some(item =>
          item.kind==="unresolved_aspect" && item.text===pendingDetail?.aspect)) {
        primaryScope.clarification=pendingDetail;
      }
      current = attachIntakeControlFromEvent(current, controlEvent, statement, input.now);
      if (pendingUnresolved.length > 0) {
        discardPrimaryOutput(primaryScope);
        current = finishPendingFromEvent(current, answer_event, statement, input.now);
        return pendingOrchestrationResult({
          session: current,
          pending: current.pending_answer_resolution!,
          answer_event,
          persist_error,
          outcome: "planned",
        });
      }
      if (isActivePendingIntakeControl(current.pending_intake_control)) {
        discardPrimaryOutput(primaryScope);
        return intakeControlOrchestrationResult({
          session: current,
          control: current.pending_intake_control!,
          answer_event,
          persist_error,
          outcome: "planned",
        });
      }
    } catch (e) {
      discardPrimaryOutput(primaryScope);
      return {
        session: failureSession,
        outcome: "dc_persist_threw",
        answer_event,
        understanding: null,
        plan: null,
        authorized_question: null,
        persist_error: errorText(e),
      };
    }
  }

  // Ensure blueprint present after persist merge
  const bp2 = ensureDecisionBlueprint(current, { now: input.now });
  current = bp2.session;

  // M2.3-R2 authoritative sequence:
  //   activate priority band on latest DC → build Understanding → Readiness → plan
  // Do not build Readiness against a DC that band activation later mutates.
  current = activateNextBlueprintPriorityBand(current, input.now);

  let understanding0: UnderstandingState | null = null;
  try {
    understanding0 = buildUnderstanding({
      session: current,
      blueprint: current.decision_blueprint!,
      now: input.now,
      last_answer_event_id: answer_event?.event_id ?? null,
    });
    let deliveryPlanOpts: LightInterviewDeliveryPlanOpts | null = null;
    if (input.test_hooks?.lightInterviewDeliveryPolicy) {
      if (proposedDetail && !persist_error && primaryScope.primaryOutput) {
        primaryScope.refinement = bindPartialAnswerRefinement(
          current, input.source_turn_id, proposedDetail, input.test_hooks.lightInterviewPrimaryE1?.modelLed,
        );
      }
      const postDcPolicy = await deriveLightInterviewDeliveryPolicy({
        refinement: primaryScope.refinement,
        test_hooks: input.test_hooks,
        session: current,
        understanding: understanding0,
        now: input.now,
        phase: "post_dc_rejudge",
        persist_ok: !persist_error,
        answered_source_turn_id: input.source_turn_id,
      });
      understanding0 = overlayUnderstandingForDelivery(understanding0, postDcPolicy);
      if (postDcPolicy) {
        deliveryPlanOpts = {
          continue_ordinary_ask: postDcPolicy.continue_ordinary_ask,
          stop_ordinary_ask: postDcPolicy.stop_ordinary_ask,
        };
      }
    }
    const stage = input.test_hooks?.lightInterviewPrimaryE1?.modelLed
      ? stageAfterResolution : planFromState;
    const planned = await stage(current, understanding0, input.now, deliveryPlanOpts);
    return {
      session: planned.session,
      outcome: outcomeFromPlanResult(planned),
      ask_error: planned.planner_block
        ? `${planned.planner_block.reason_code}:${planned.planner_block.detail}`
        : undefined,
      answer_event,
      understanding: planned.understanding,
      plan: planned.plan,
      authorized_question: planned.authorized_question,
      persist_error,
    };
  } catch (e) {
    // M2.3-R2-FU2: planner/understanding exception must not disguise as investigation complete
    // while Blueprint P0/P1 obligations remain and hard budget remains.
    const err = errorText(e);
    let u = understanding0;
    if (!u) {
      try {
        u = buildUnderstanding({
          session: current,
          blueprint: current.decision_blueprint!,
          now: input.now,
          last_answer_event_id: answer_event?.event_id ?? null,
        });
      } catch {
        u = null;
      }
    }
    if (u) {
      const openBlocking = openBlockingReportNeeds(u);
      if (openBlocking.length > 0 && u.budget.remaining_hard_budget > 0) {
        const blockedU: UnderstandingState = {
          ...u,
          next_question_plan: null,
          readiness: {
            ...u.readiness,
            verdict: "continue",
            can_ask: true,
            reasons: [
              ...u.readiness.reasons,
              "open_blocking_report_needs",
              "planner_blocked",
              "planner_exception",
            ],
          },
        };
        return {
          session: withUnderstanding(
            current,
            blockedU,
            null,
            current.intake_ask_plan ?? null,
          ),
          outcome: "planner_blocked",
          ask_error: `planner_exception:${err}`,
          answer_event,
          understanding: blockedU,
          plan: null,
          authorized_question: null,
          persist_error,
        };
      }
    }

    // M2.3-R2-FU4: no valid Understanding after exception => never ready_no_question.
    // Hard-budget exhaustion is not a legal Readiness stop without Understanding.
    if (!u && current.decision_blueprint) {
      return {
        session: current,
        outcome: "planner_blocked",
        ask_error: `understanding_exception:${err}`,
        answer_event,
        understanding: null,
        plan: null,
        authorized_question: null,
        persist_error,
      };
    }

    return {
      session: current,
      outcome: "planner_blocked",
      ask_error: `planner_exception:${err}`,
      answer_event,
      understanding: u,
      plan: null,
      authorized_question: null,
      persist_error,
    };
  }
}

// An intermediate state is not a send. Keep the actual last sent question
// as evidence until a new plan passes the final send guard.
function stageModelTurn(session: POJUSessionState, understanding: UnderstandingState) {
  const u = {...understanding, next_question_plan:null};
  return {session:withUnderstanding(session,u,null,null), understanding:u,
    plan:null, authorized_question:null, planner_block:null};
}

const stageAfterResolution: typeof planFromState = async (session, understanding, now, policy) => {
  if (session.decision_context?.conflicts.some(c => c.state === "open")) {
    // The conflict writer owns the actual ids. Reuse its guarded candidate
    // binding only; a ranked ordinary question must never escape from here.
    const bound = await planFromState(session, understanding, now, policy);
    if (bound.plan?.conflict_clarification) return bound;
    return {...stageModelTurn(session, understanding),
      planner_block: {reason_code: "conflict_binding_unavailable", detail: "no_bound_target"}};
  }
  return stageModelTurn(session, understanding);
};

async function planFromState(
  session: POJUSessionState,
  understanding: UnderstandingState,
  now: string,
  deliveryPlanOpts?: LightInterviewDeliveryPlanOpts | null,
): Promise<{
  session: POJUSessionState;
  understanding: UnderstandingState;
  plan: AdaptiveQuestionPlan | null;
  authorized_question: string | null;
  planner_block: { reason_code: string; detail: string } | null;
}> {
  // M2.3-R2: priority-band activation already ran before Understanding/Readiness.
  // Activating here would mutate DC after Readiness and reuse a stale can_ask.
  const dc = session.decision_context!;
  const blueprint = session.decision_blueprint!;
  let budget = understanding.budget;
  const finalizePlan = (builtPlan: AdaptiveQuestionPlan): AdaptiveQuestionPlan =>
    bindConflictClarificationToPlan(session, builtPlan);

  if (deliveryPlanOpts?.stop_ordinary_ask) {
    const u = {
      ...understanding,
      next_question_plan: null,
      last_sent_question:
        understanding.last_sent_question ??
        session.decision_understanding?.last_sent_question ??
        null,
      budget,
    };
    return {
      session: withUnderstanding(session, u, null, session.intake_ask_plan ?? null),
      understanding: u,
      plan: null,
      authorized_question: null,
      planner_block: null,
    };
  }

  if (!understanding.readiness.can_ask && !deliveryPlanOpts?.continue_ordinary_ask) {
    const u = {
      ...understanding,
      next_question_plan: null,
      last_sent_question: null,
      budget,
    };
    return {
      session: withUnderstanding(session, u, null, session.intake_ask_plan ?? null),
      understanding: u,
      plan: null,
      authorized_question: null,
      planner_block: null,
    };
  }

  if (!canAskOrdinary(budget)) {
    const u: UnderstandingState = {
      ...understanding,
      budget,
      next_question_plan: null,
      readiness: {
        ...understanding.readiness,
        verdict: "ready_for_final_confirm",
        can_ask: false,
        reasons: [
          ...understanding.readiness.reasons,
          "core_effective_answer_cap_reached",
          "core_budget_exhausted_final_review",
        ],
      },
    };
    return {
      session: withUnderstanding(session, u, null, session.intake_ask_plan ?? null),
      understanding: u,
      plan: null,
      authorized_question: null,
      planner_block: null,
    };
  }

  const intakeLayer = understanding.current_intake_layer ?? null;
  // H3-R2: single L2 eligibility source shared with Primary INPUT projection.
  const plannable = preparePlannableIntakeCandidates({
    dc,
    blueprint,
    budget,
  });

  const naValidation = await buildProductionNaValidationContextFromSession(
    session,
    { nowIso: now },
  );
  const planResult = planNextAskFromCandidates({
    candidates: plannable,
    snap: snapshotFromDc(dc),
    naValidation,
    remaining_hard_budget: budget.remaining_hard_budget,
  });

  // selected_candidate_id is a code rank hint only — model chooses among legal candidates.
  const askSnap: IntakeAskPlanSnapshot = {
    scored_at: now,
    scoring_path: INTAKE_ASK_SCORING_PATH,
    selected_candidate_id: planResult.selected?.candidate.candidate_id ?? null,
    ranked_candidate_ids: planResult.ranked.map((r) => r.candidate.candidate_id),
    unresolved_counts: Object.fromEntries(
      planResult.ranked.map((r) => [
        r.candidate.candidate_id,
        r.score.unresolved_count,
      ]),
    ),
    gap_types: Object.fromEntries(
      planResult.ranked.map((r) => [r.candidate.candidate_id, r.score.gap_type]),
    ),
  };

  const openBlocking = openBlockingReportNeeds(understanding);
  // Catalog fallback must not skip problem/desired gates by injecting detail DIRs.
  const earlyIntakeLayer =
    intakeLayer === "problem_understanding" || intakeLayer === "desired_outcome";
  const protectOpenBlocking =
    openBlocking.length > 0 &&
    budget.remaining_hard_budget > 0 &&
    !earlyIntakeLayer;

  const blockOpenObligations = (
    reason_code: string,
    detail: string,
    extraReasons: string[],
  ) => {
    const u: UnderstandingState = {
      ...understanding,
      next_question_plan: null,
      readiness: {
        ...understanding.readiness,
        verdict: "continue",
        can_ask: true,
        reasons: [
          ...understanding.readiness.reasons,
          "open_blocking_report_needs",
          "planner_blocked",
          ...extraReasons,
        ],
      },
    };
    return {
      session: withUnderstanding(session, u, null, askSnap),
      understanding: u,
      plan: null as AdaptiveQuestionPlan | null,
      authorized_question: null as string | null,
      planner_block: { reason_code, detail },
    };
  };

  const tryFallbackOrBlock = (reason_code: string, detail: string, extraReasons: string[]) => {
    const fb = tryCatalogFallbackForOpenBlocking({
      dc,
      blueprint,
      understanding,
      budget,
      now,
      scoring_path: `${INTAKE_ASK_SCORING_PATH}→catalog_fallback_p0_p1→buildAdaptiveQuestionPlan`,
    });
    if (fb.plan) {
      const finalPlan = finalizePlan(fb.plan);
      const u: UnderstandingState = {
        ...understanding,
        budget,
        next_question_plan: finalPlan,
        last_sent_question: null,
        readiness: {
          ...understanding.readiness,
          verdict: "continue",
          can_ask: true,
          reasons: [
            ...understanding.readiness.reasons,
            "catalog_fallback_p0_p1",
            ...extraReasons,
          ],
        },
      };
      return {
        session: withUnderstanding(session, u, finalPlan, askSnap),
        understanding: u,
        plan: finalPlan,
        authorized_question: finalPlan.question_text,
        planner_block: null as { reason_code: string; detail: string } | null,
      };
    }
    const rejectDetail = fb.last_reject ? `${detail}|${fb.last_reject}` : detail;
    return blockOpenObligations(reason_code, rejectDetail, extraReasons);
  };

  if (!planResult.selected) {
    // M2.3-R2-FU: open P0/P1 + remaining hard budget must not become false completion.
    if (protectOpenBlocking) {
      return tryFallbackOrBlock(
        "no_selectable_candidate",
        "open_p0_p1_no_selectable_candidate",
        ["no_selectable_candidate"],
      );
    }
    if (earlyIntakeLayer && budget.remaining_hard_budget > 0) {
      const u: UnderstandingState = {
        ...understanding,
        next_question_plan: null,
        readiness: {
          ...understanding.readiness,
          verdict: "continue",
          can_ask: true,
          reasons: [
            ...understanding.readiness.reasons,
            "intake_layer_no_selectable_candidate",
            `intake_layer:${intakeLayer}`,
          ],
        },
      };
      return {
        session: withUnderstanding(session, u, null, askSnap),
        understanding: u,
        plan: null,
        authorized_question: null,
        planner_block: {
          reason_code: "intake_layer_no_selectable_candidate",
          detail: String(intakeLayer),
        },
      };
    }
    const u: UnderstandingState = {
      ...understanding,
      next_question_plan: null,
      readiness: {
        ...understanding.readiness,
        verdict:
          budget.remaining_hard_budget <= 0
            ? "hard_budget_exhausted"
            : "ready_for_final_confirm",
        can_ask: false,
        reasons: [
          ...understanding.readiness.reasons,
          "no_selectable_candidate",
        ],
      },
    };
    return {
      session: withUnderstanding(session, u, null, askSnap),
      understanding: u,
      plan: null,
      authorized_question: null,
      planner_block: null,
    };
  }

  const built = buildAdaptiveQuestionPlan({
    dc,
    blueprint,
    selected: planResult.selected,
    budget,
    now,
    last_sent_question_text:
        understanding.last_sent_question?.question_text ??
        session.decision_understanding?.last_sent_question?.question_text ??
        null,
      scoring_path: `${INTAKE_ASK_SCORING_PATH}→buildAdaptiveQuestionPlan`,
  });

  if (!built.validation.ok) {
    // Try next ranked candidates within budget/scope.
    for (const ranked of planResult.ranked.slice(1)) {
      const alt = buildAdaptiveQuestionPlan({
        dc,
        blueprint,
        selected: ranked,
        budget,
        now,
        last_sent_question_text:
        understanding.last_sent_question?.question_text ??
        session.decision_understanding?.last_sent_question?.question_text ??
        null,
      scoring_path: `${INTAKE_ASK_SCORING_PATH}→buildAdaptiveQuestionPlan`,
      });
      if (alt.validation.ok) {
        const finalPlan = finalizePlan(alt.plan);
        const u: UnderstandingState = {
          ...understanding,
          budget,
          next_question_plan: finalPlan,
          last_sent_question: null,
        };
        return {
          session: withUnderstanding(session, u, finalPlan, askSnap),
          understanding: u,
          plan: finalPlan,
          authorized_question: finalPlan.question_text,
          planner_block: null,
        };
      }
    }
    // M2.3-R2-FU: all candidates rejected — preserve exact reason; never false-complete.
    const rejectReason = `scope_budget_reject:${built.validation.reason_code}`;
    if (protectOpenBlocking) {
      return tryFallbackOrBlock(
        "all_candidates_rejected",
        `${built.validation.reason_code}:${built.validation.detail}`,
        [rejectReason],
      );
    }
    const u: UnderstandingState = {
      ...understanding,
      next_question_plan: null,
      readiness: {
        verdict: "ready_for_final_confirm",
        can_ask: false,
        reasons: [
          ...understanding.readiness.reasons,
          rejectReason,
        ],
      },
    };
    return {
      session: withUnderstanding(session, u, null, askSnap),
      understanding: u,
      plan: null,
      authorized_question: null,
      planner_block: null,
    };
  }

  const finalPlan = finalizePlan(built.plan);
  const u: UnderstandingState = {
    ...understanding,
    budget,
    next_question_plan: finalPlan,
    last_sent_question: understanding.last_sent_question,
  };
  return {
    session: withUnderstanding(session, u, finalPlan, askSnap),
    understanding: u,
    plan: finalPlan,
    authorized_question: finalPlan.question_text,
    planner_block: null,
  };
}

/**
 * SEND_SITE_INVENTORY — user-visible DI2 investigation sends must use
 * attachAuthorizedAssistantQuestion (budget guard + last_sent_question):
 * - lib/poju/agent.ts (post-LLM display attach)
 * - protect / invalid-input paths that re-present the same authorized plan
 * Clarification plans are attached only through agent after orchestration returns plan.
 */

export type AttachAuthorizedQuestionResult = {
  session: POJUSessionState;
  attached: boolean;
  block_reason?: string;
};

function ordinaryPlanNeedIdsValid(plan: AdaptiveQuestionPlan): boolean {
  const ids = plan.need_ids;
  if (!ids?.length) return false;
  return ids.every((id) => {
    const need = reportInformationNeedById(id);
    return Boolean(
      need &&
        need.source_kind === "decision_context" &&
        need.ask_policy === "ask_if_material",
    );
  });
}

export function guardAndAttachAuthorizedQuestion(
  session: POJUSessionState,
  plan: AdaptiveQuestionPlan,
  turnId: string,
  now: string,
): AttachAuthorizedQuestionResult {
  const collection_mode = classifyCollectionMode(plan);
  const planWithMode: AdaptiveQuestionPlan = {
    ...plan,
    collection_mode: plan.collection_mode ?? collection_mode,
    question_shape: plan.question_shape ?? "single",
  };
  const understanding = session.decision_understanding;
  if (!understanding) {
    return {
      session,
      attached: false,
      block_reason: "missing_decision_understanding",
    };
  }
  // Same plan_id was already attached/sent — never produce a second successful send.
  // Idempotent client turn replay is handled upstream (authoritative chat turn id).
  const already =
    understanding.last_sent_question?.plan_id === planWithMode.plan_id;
  if (already) {
    return {
      session,
      attached: false,
      block_reason: "plan_already_sent",
    };
  }

  if (collection_mode === "ordinary" && !ordinaryPlanNeedIdsValid(planWithMode)) {
    return {
      session,
      attached: false,
      block_reason: "invalid_ssot_need_ids",
    };
  }

  let budget = understanding.budget;

  if (budget.session_asked_count >= budget.hard_budget_limit) {
    return {
      session,
      attached: false,
      block_reason: "hard_budget_exhausted",
    };
  }

  if (collection_mode === "clarification") {
    const claim = claimClarification(budget, planWithMode.plan_id, now);
    if (!claim.ok) {
      return {
        session,
        attached: false,
        block_reason:
          claim.reason === "already_confirmed"
            ? "clarification_already_sent"
            : "clarification_allowance_exhausted",
      };
    }
    // Claim reserves allowance; asked-count is charged here and refunded on release
    // if the assistant question never enters the outbound messages.
    budget = bumpBudgetAfterAsk(claim.budget, planWithMode);
  } else {
    if (!canAskOrdinary(budget)) {
      return {
        session,
        attached: false,
        block_reason: "core_ordinary_cap_reached",
      };
    }
    budget = bumpBudgetAfterAsk(budget, planWithMode);
  }

  return {
    session: {
      ...session,
      adaptive_ask_plan: planWithMode,
      decision_understanding: {
        ...understanding,
        budget,
        next_question_plan: planWithMode,
        last_sent_question: {
          question_text: planWithMode.question_text,
          plan_id: planWithMode.plan_id,
          direction_id: planWithMode.direction_id,
          dir_ids: planWithMode.dir_ids,
          ddr_ids: planWithMode.ddr_ids,
          need_ids: [...(planWithMode.need_ids ?? [])],
          fact_role_codes: [...planWithMode.fact_role_codes],
          turn_id: turnId,
          conflict_clarification: planWithMode.conflict_clarification
            ? {
                conflict_id: planWithMode.conflict_clarification.conflict_id,
                fact_ids: [...planWithMode.conflict_clarification.fact_ids],
              }
            : null,
        },
      },
    },
    attached: true,
  };
}

/**
 * Confirms clarification claims only when the outbound assistant message is part of
 * a durable authoritative Session CAS commit (see finalizeClarificationClaimsForDurableCommit).
 */
export function finalizeClarificationClaimsForDurableCommit(
  session: POJUSessionState,
  now: string,
): POJUSessionState {
  const understanding = session.decision_understanding;
  if (!understanding?.budget) return session;
  const lastPlan = understanding.last_sent_question?.plan_id;
  const claims = understanding.budget.clarification_claims ?? [];
  const pending = claims.filter((c) => c.status === "claimed");
  if (!pending.length) return session;

  const assistantMsgs = [...(session.messages ?? [])]
    .filter((m) => m.role === "assistant")
    .reverse();
  let budget = understanding.budget;
  for (const claim of pending) {
    if (!lastPlan || claim.plan_id !== lastPlan) continue;
    const outbound = assistantMsgs.find((m) => m.client_id?.trim());
    if (!outbound?.client_id?.trim()) continue;
    budget = confirmClarification(
      budget,
      claim.plan_id,
      now,
      outbound.client_id.trim(),
    );
  }
  if (budget === understanding.budget) return session;
  return {
    ...session,
    decision_understanding: { ...understanding, budget },
  };
}

export function confirmAuthorizedQuestionSend(
  session: POJUSessionState,
  plan_id: string,
  _turnId: string,
  send_event_id: string,
  now?: string,
): POJUSessionState {
  const understanding = session.decision_understanding;
  if (!understanding) return session;
  const claims = understanding.budget.clarification_claims ?? [];
  const claim = claims.find((c) => c.plan_id === plan_id);
  if (!claim || claim.status !== "claimed") return session;
  const iso = now ?? new Date().toISOString();
  const budget = confirmClarification(
    understanding.budget,
    plan_id,
    iso,
    send_event_id,
  );
  return {
    ...session,
    decision_understanding: { ...understanding, budget },
  };
}

export function releaseAuthorizedQuestionClaim(
  session: POJUSessionState,
  plan_id: string,
  now?: string,
): POJUSessionState {
  const understanding = session.decision_understanding;
  if (!understanding) return session;
  const claims = understanding.budget.clarification_claims ?? [];
  const claim = claims.find((c) => c.plan_id === plan_id);
  if (!claim || claim.status !== "claimed") return session;
  const iso = now ?? new Date().toISOString();
  let budget = releaseClarification(understanding.budget, plan_id, iso);
  const plan =
    session.adaptive_ask_plan?.plan_id === plan_id
      ? session.adaptive_ask_plan
      : understanding.next_question_plan?.plan_id === plan_id
        ? understanding.next_question_plan
        : null;
  if (plan) {
    budget = refundIneffectiveQuestion(budget, {
      plan_id: plan.plan_id,
      dir_ids: Array.isArray(plan.dir_ids) ? plan.dir_ids : [],
      budget_cost: typeof plan.budget_cost === "number" ? plan.budget_cost : 1,
    });
  } else if (understanding.last_sent_question?.plan_id === plan_id) {
    budget = refundIneffectiveQuestion(budget, {
      plan_id,
      dir_ids: understanding.last_sent_question.dir_ids ?? [],
      budget_cost: 1,
    });
  }
  const last = understanding.last_sent_question;
  const last_sent_question =
    last?.plan_id === plan_id ? null : last;
  return {
    ...session,
    adaptive_ask_plan:
      session.adaptive_ask_plan?.plan_id === plan_id
        ? null
        : session.adaptive_ask_plan,
    decision_understanding: {
      ...understanding,
      budget,
      last_sent_question,
      next_question_plan:
        understanding.next_question_plan?.plan_id === plan_id
          ? null
          : understanding.next_question_plan,
    },
  };
}

/** Mark a plan as actually shown without double-counting (restore same plan_id). */
export function attachAuthorizedAssistantQuestion(
  session: POJUSessionState,
  plan: AdaptiveQuestionPlan,
  turnId: string,
  now?: string,
): AttachAuthorizedQuestionResult {
  const iso = now ?? plan.built_at ?? new Date().toISOString();
  return guardAndAttachAuthorizedQuestion(session, plan, turnId, iso);
}

function finishPendingFromEvent(
  session: POJUSessionState,
  event: AnswerEvent,
  statement: string,
  now: string,
): POJUSessionState {
  const incoming = pendingFromAnswerEvent({
    session,
    event,
    statement,
    now,
  });
  if (!incoming) return session;
  const existing = session.pending_answer_resolution;
  // Items from a new source turn are queued behind the current ones (never dropped).
  const merged = mergePendingResolution(existing, incoming);
  const resolving = nextResolvingItem(merged);
  const plan =
    (merged.clarification_plan &&
    resolving &&
    merged.clarification_plan_id &&
    merged.resolving_item_id === resolving.item_id
      ? merged.clarification_plan
      : null) ??
    buildClarificationPlan({ session, pending: merged, now, item: resolving });
  const pending: PendingAnswerResolution = plan
    ? {
        ...merged,
        clarification_plan: plan,
        clarification_plan_id: plan.plan_id,
        resolving_item_id: resolving?.item_id ?? merged.resolving_item_id,
      }
    : merged;
  return withPendingAnswerResolution(session, pending);
}

function pendingAnswerClarificationTurnKey(
  sessionId: string,
  clarificationTurnId: string,
): string {
  return `pending_answer_clarif:${sessionId}:${clarificationTurnId}`;
}

function clarificationTurnAlreadyHandled(
  session: POJUSessionState,
  clarificationTurnId: string,
  pending: PendingAnswerResolution,
): boolean {
  const turnId = clarificationTurnId.trim();
  if (!turnId) return false;
  if (
    (pending.rejected_items ?? []).some(
      (row) => row.rejected_at_turn_id === turnId,
    )
  ) {
    return true;
  }
  return (session.decision_context_idempotency_keys ?? []).includes(
    pendingAnswerClarificationTurnKey(session.session_id, turnId),
  );
}

function withClarificationTurnMarked(
  session: POJUSessionState,
  clarificationTurnId: string,
): POJUSessionState {
  const key = pendingAnswerClarificationTurnKey(
    session.session_id,
    clarificationTurnId,
  );
  const keys = session.decision_context_idempotency_keys ?? [];
  if (keys.includes(key)) return session;
  return {
    ...session,
    decision_context_idempotency_keys: [...keys, key],
  };
}

async function handlePendingAnswerResolutionTurn(input: {
  current: POJUSessionState;
  original: POJUSessionState;
  statement: string;
  source_turn_id: string;
  now: string;
  locale?: string;
  signal?: AbortSignal;
  buildUnderstanding: (
    args: Parameters<typeof buildUnderstandingState>[0],
  ) => UnderstandingState;
  planFromState: typeof planFromState;
  persist_error?: string;
  test_hooks?: AdaptiveTurnTestHooks;
  primaryScope: Di21PrimaryRequestScope;
}): Promise<AdaptiveTurnResult> {
  let current = input.current;
  const pendingRaw = current.pending_answer_resolution;
  if (!pendingRaw) {
    return {
      session: current,
      outcome: "not_applicable_phase",
      answer_event: null,
      understanding: current.decision_understanding ?? null,
      plan: null,
      authorized_question: null,
      persist_error: "missing_pending_answer_resolution",
    };
  }

  const pending: PendingAnswerResolution = {
    ...pendingRaw,
    unresolved_items: normalizePendingItems(pendingRaw.unresolved_items),
    rejected_items: pendingRaw.rejected_items ?? [],
    authorized_dir_ids: pendingRaw.authorized_dir_ids ?? [],
    resolving_item_id: pendingRaw.resolving_item_id ?? null,
  };

  // Replay of an extracted-answer source turn: restore the already-sent
  // clarification question. Do not regenerate, recount budget, or rewrite DC.
  if (pendingSourceTurnIds(pending).includes(input.source_turn_id)) {
    return pendingOrchestrationResult({
      session: current,
      pending,
      answer_event: null,
      persist_error: "pending_answer_resolution_replay",
      outcome: "idempotent_replay",
    });
  }

  // Duplicate clarification turn: no second Primary call, no extra attempts.
  if (clarificationTurnAlreadyHandled(current, input.source_turn_id, pending)) {
    return pendingOrchestrationResult({
      session: current,
      pending,
      answer_event: null,
      persist_error: "pending_answer_resolution_replay",
      outcome: "idempotent_replay",
    });
  }

  const resolving = nextResolvingItem(pending);
  if (!resolving) {
    if ((pending.rejected_items ?? []).length > 0) {
      return continueInvestigationAfterTerminalRefusal({
        current,
        pending,
        now: input.now,
        answer_event: null,
        buildUnderstanding: input.buildUnderstanding,
        planFromState: input.planFromState,
      });
    }
    const sanitized = asTerminalRejectedPending({
      ...pending,
      rejected_items: pending.rejected_items ?? [],
    });
    return {
      session: withPendingAnswerResolution(current, sanitized),
      outcome: "planner_blocked",
      answer_event: null,
      understanding: current.decision_understanding ?? null,
      plan: null,
      authorized_question: null,
      persist_error: "pending_answer_resolution_unresolved",
      ask_error: "pending_clarification_plan_failed",
    };
  }

  const closeOrContinue = (nextPending: PendingAnswerResolution, persist_error: string) => {
    current = withClarificationTurnMarked(
      withPendingAnswerResolution(current, nextPending),
      input.source_turn_id,
    );
    if (!isActivePendingAnswerResolution(nextPending)) {
      return continueInvestigationAfterTerminalRefusal({
        current,
        pending: nextPending,
        now: input.now,
        answer_event: null,
        buildUnderstanding: input.buildUnderstanding,
        planFromState: input.planFromState,
      });
    }
    return Promise.resolve(
      pendingOrchestrationResult({
        session: current,
        pending: nextPending,
        answer_event: null,
        persist_error,
        outcome: "planned",
      }),
    );
  };

  // Unclear clarification replies are bounded: after the retry limit the
  // item closes as unclear (auditable, never written as fact, never re-asked).
  const recordUnclearAttempt = () => {
    const attempt = recordUnclearPendingAttempt({
      session: current,
      pending,
      item: resolving,
      turn_id: input.source_turn_id,
      statement: input.statement,
      now: input.now,
    });
    return closeOrContinue(
      attempt.pending,
      attempt.terminal
        ? "pending_answer_resolution_closed_unclear"
        : "pending_answer_resolution_unresolved",
    );
  };

  /**
   * H5-R2: one Primary Q&A call owns Pending Answer semantics.
   * Code only authorizes + maps to PendingBindChoice / refuse / unclear / unrelated.
   * Never fall back to deterministic NL parsers.
   */
  current = refreshDecisionUnderstanding(current, { now: input.now });
  const understandingPre = current.decision_understanding;
  if (!understandingPre) {
    return pendingOrchestrationResult({
      session: current,
      pending,
      answer_event: null,
      persist_error: "pending_answer_resolution_primary_failed",
      outcome: "planned",
    });
  }
  const legalPre = buildLegalCandidatesForUnderstanding({
    session: current,
    plan: liveNonClarificationPlan(current),
    intake_layer: understandingPre.current_intake_layer ?? null,
    locale: input.locale,
  });
  markPrimaryInvoked(input.primaryScope);
  kickPersonalFeatureAnalysisParallel({
    session: current,
    source_turn_id: input.source_turn_id,
    user_statement: input.statement,
    locale: input.locale,
    signal: input.signal,
    eligible: false,
  });
  const primary = await invokeDedicatedLightInterviewPrimary({
    session: current,
    understanding: understandingPre,
    statement: input.statement,
    source_turn_id: input.source_turn_id,
    locale: input.locale,
    now: input.now,
    signal: input.signal,
    plan: liveNonClarificationPlan(current),
    legal_candidates: legalPre,
    test_hooks: input.test_hooks,
    expectedFlow: "pending_answer",
  });
  if (!primary.ok) {
    // Fail-closed: preserve pending; do not bump unclear attempts; no regex fallback.
    // Audit records Primary failure stage only — not ordinary formal-ask rejection.
    discardPrimaryOutput(input.primaryScope);
    const pendingFailureAudit = pendingAnswerPrimaryFailureAudit(primary, current);
    const pendingIncompleteCandidate =
      Boolean(input.test_hooks?.lightInterviewPrimaryE1) &&
      !lightInterviewCandidateHooksComplete(input.test_hooks) &&
      primary.reason === "call_failed" &&
      primary.detail === "light_interview_candidate_incomplete";
    return pendingOrchestrationResult({
      session: current,
      pending,
      answer_event: null,
      persist_error: `pending_answer_resolution_primary_failed:${primary.reason}`,
      outcome: "planned",
      formal_ask_audit: pendingIncompleteCandidate
        ? {
            ...pendingFailureAudit,
            reason: "call_failed:light_interview_candidate_incomplete",
          }
        : pendingFailureAudit,
      primary_partial: primary.primary_partial,
    });
  }
  const pendingAnswerProtection = commitIntakeProtectionFromPrimary({
    keepQuestionOpen: input.test_hooks?.lightInterviewPrimaryE1?.modelLed,
    session: current,
    resolution: primary.output.intake_protection_resolution,
    nowIso: input.now,
    turnId: input.source_turn_id,
    locale: input.locale ?? current.locked_output_locale ?? "zh",
  });
  if (pendingAnswerProtection.status === "rejected") {
    // No streak, no DC, pending item unchanged.
    discardPrimaryOutput(input.primaryScope);
    return pendingOrchestrationResult({
      session: current,
      pending,
      answer_event: null,
      persist_error: pendingAnswerProtection.reason,
      outcome: "planned",
    });
  }
  if (pendingAnswerProtection.status === "blocked") {
    discardPrimaryOutput(input.primaryScope);
    return pendingAnswerProtection.result;
  }
  current = pendingAnswerProtection.session;
  // Stay on pending clarification surface — do not apply Primary enrich / extracted facts.
  discardPrimaryOutput(input.primaryScope);

  // A verbatim, offered certainty choice cannot be promoted to a different
  // judgment. Never create a write from the button text alone.
  const controls = pending.clarification_plan_id && sentAnswerControls(current,pending.clarification_plan_id);
  if (controls && lightInterviewCandidateHooksComplete(input.test_hooks)) {
    const index = controls.options.indexOf(input.statement.trim());
    if (index >= 0 && controls.resolutions[index] !== primary.output.pending_answer_resolution?.resolution) {
      return pendingOrchestrationResult({session:current,pending,answer_event:null,
        persist_error:"pending_answer_resolution_choice_mismatch", outcome:"planned"});
    }
  }
  const auth = authorizePendingAnswerResolution(
    primary.output.pending_answer_resolution,
    resolving,
  );
  if (!auth.ok) {
    if (auth.reason === "refused") {
      const nextPending = rejectPendingItem({
        session: current,
        pending,
        item: resolving,
        rejected_at_turn_id: input.source_turn_id,
        rejected_statement: input.statement,
        now: input.now,
      });
      current = withClarificationTurnMarked(
        withPendingAnswerResolution(current, nextPending),
        input.source_turn_id,
      );
      if (!isActivePendingAnswerResolution(nextPending)) {
        return continueInvestigationAfterTerminalRefusal({
          current,
          pending: nextPending,
          now: input.now,
          answer_event: null,
          buildUnderstanding: input.buildUnderstanding,
          planFromState: input.planFromState,
        });
      }
      return pendingOrchestrationResult({
        session: current,
        pending: nextPending,
        answer_event: null,
        persist_error: "pending_answer_resolution_rejected",
        outcome: "planned",
      });
    }
    if (auth.reason === "unrelated") {
      current = withClarificationTurnMarked(current, input.source_turn_id);
      return pendingOrchestrationResult({
        session: current,
        pending,
        answer_event: null,
        persist_error: "pending_answer_resolution_unrelated",
        outcome: "planned",
      });
    }
    if (auth.reason === "unclear") {
      return recordUnclearAttempt();
    }
    // primary_missing / binding_mismatch / invalid_combination / unauthorized → fail-closed.
    return pendingOrchestrationResult({
      session: current,
      pending,
      answer_event: null,
      persist_error: `pending_answer_resolution_${auth.reason}`,
      outcome: "planned",
    });
  }

  const proposal = primary.continuation;
  if (proposal && !pending.final_review_c_bind && lightInterviewCandidateHooksComplete(input.test_hooks)) {
    input.primaryScope.continuation = {
      ...primary.output,
      investigation_path: syncInvestigationPathToNeed({
        path: emptyInvestigationPath(), need_id:proposal.need_id,
        formal_question:proposal.question, reason:proposal.reason,
      }),
    };
  }

  const parsed = auth;
  // Do not mark the clarification turn until the outcome is finalized.
  // Persist failure must leave the turn unmarked so a retry can re-invoke Primary.

  if (parsed.choice.type === "role") {
    const authorized = resolving.authorized_role_codes;
    if (!authorized.includes(parsed.choice.role_code)) {
      return recordUnclearAttempt();
    }
    const targets = activeTargets(current);
    if (
      targets.fact_role_codes.length > 0 &&
      !targets.fact_role_codes.includes(parsed.choice.role_code)
    ) {
      current = withClarificationTurnMarked(current, input.source_turn_id);
      return pendingOrchestrationResult({
        session: current,
        pending,
        answer_event: null,
        persist_error: "pending_answer_resolution_unauthorized",
        outcome: "planned",
      });
    }
    if (targets.auth_error === "missing_authorized_answer_target") {
      current = withClarificationTurnMarked(current, input.source_turn_id);
      return pendingOrchestrationResult({
        session: current,
        pending,
        answer_event: null,
        persist_error: "missing_authorized_answer_target",
        outcome: "planned",
      });
    }
  }

  // "Cannot tell" is never a fact nor user_asserted; bounded like any unclear reply.
  if (parsed.choice.type === "certainty" && parsed.choice.certainty === "unclear") {
    return recordUnclearAttempt();
  }
  // An authorized keep_estimate resolves this item as a user_estimate
  // on the first light clarification. Preserve the legacy retry contract.
  const lightPending = lightInterviewCandidateHooksComplete(input.test_hooks);
  const keptAsEstimate =
    parsed.choice.type === "constraint_confirm" &&
    !parsed.choice.confirmed &&
    !parsed.choice.still_uncertain &&
    (lightPending || (resolving.attempts ?? 0) >= 1);
  if (
    parsed.choice.type === "constraint_confirm" &&
    !parsed.choice.confirmed &&
    !keptAsEstimate
  ) {
    const stillUncertain = parsed.choice.still_uncertain;
    if (lightPending && stillUncertain && !pending.final_review_c_bind) {
      return closeOrContinue(rejectPendingItem({
        session: current, pending, item: resolving,
        rejected_at_turn_id: input.source_turn_id, rejected_statement: input.statement,
        now: input.now, terminal_reason: "user_cannot_determine",
      }), "pending_item_cannot_determine");
    }
    const nextReason = stillUncertain
      ? "unclear_certainty"
      : "estimated_constraint_not_persistable";
    const nextCertainty = stillUncertain ? "unclear" : "estimated";
    const updated: typeof pending = {
      ...pending,
      unresolved_items: pending.unresolved_items.map((item) =>
        item.item_id === resolving.item_id
          ? {
              ...item,
              reason: nextReason,
              certainty: nextCertainty,
              attempts: stillUncertain ? item.attempts : (item.attempts ?? 0) + 1,
            }
          : item,
      ),
    };
    const nextPending = pendingWithRemainingItems({
      session: current,
      pending: updated,
      remaining: updated.unresolved_items,
      rejected_items: updated.rejected_items,
      now: input.now,
    });
    current = withClarificationTurnMarked(
      withPendingAnswerResolution(current, nextPending),
      input.source_turn_id,
    );
    return pendingOrchestrationResult({
      session: current,
      pending: nextPending,
      answer_event: null,
      persist_error: "pending_answer_resolution_unresolved",
      outcome: "planned",
    });
  }

  if (parsed.choice.type === "cannot_determine") {
    // A sibling item of the same answer already answered this role: the
    // unknown sub-item adds no record, it only closes (auditably).
    const code =
      resolving.raw_role_code_hint ??
      (resolving.authorized_role_codes.length === 1 ? resolving.authorized_role_codes[0]! : null);
    const m = code ? /^v1\/dir\/([^/]+)\/role\/([^/]+)$/.exec(code) : null;
    const roleAnswered = Boolean(
      m &&
        (current.decision_context?.reality_facts ?? []).some(
          (f) =>
            f.source_turn_id === resolving.source_turn_id &&
            (f.related_dir_ids ?? []).includes(m[1]!) &&
            (f.fact_roles ?? []).includes(m[2]!),
        ),
    );
    if (roleAnswered) {
      const nextPending = rejectPendingItem({
        session: current,
        pending,
        item: resolving,
        rejected_at_turn_id: input.source_turn_id,
        rejected_statement: input.statement,
        now: input.now,
        terminal_reason: "user_cannot_determine",
      });
      return closeOrContinue(nextPending, "pending_item_cannot_determine");
    }
  }

  let answer_event = answerEventFromPendingBind({
    session: current,
    pending,
    item: resolving,
    choice: parsed.choice,
  });
  if (
    input.test_hooks?.lightInterviewDeliveryPolicy &&
    input.test_hooks?.lightInterviewD1Candidate
  ) {
    answer_event = input.test_hooks.lightInterviewD1Candidate.projectGroundedWrites(
      answer_event,
      answer_event.raw_text,
    );
  }

  const followUp = continuableUnresolvedItems(answer_event.unresolved_items).map(
    (item) => ({
      ...item,
      item_id: resolving.item_id,
      source_turn_id: resolving.source_turn_id,
    }),
  );
  const siblings = pending.unresolved_items.filter(
    (item) => item.item_id !== resolving.item_id,
  );

  if (answer_event.proposed_writes.length === 0) {
    // H5-R5-R1: invalid Constraint metadata cannot be fixed by Pending Answer
    // clarification choices — reject the item so the user is not trapped in a
    // bind loop. Auditable via rejected_items + answer_event unresolved notes.
    const invalidMetaOnly =
      followUp.length === 0 &&
      answer_event.unresolved_items.some(
        (u) => u.reason === "invalid_constraint_metadata",
      );
    if (invalidMetaOnly) {
      const nextPending = rejectPendingItem({
        session: current,
        pending,
        item: resolving,
        rejected_at_turn_id: input.source_turn_id,
        rejected_statement: input.statement,
        now: input.now,
        terminal_reason: "invalid_constraint_metadata",
      });
      return closeOrContinue(
        nextPending,
        "pending_answer_resolution_invalid_constraint_metadata",
      );
    }
    const remaining = followUp.length > 0 ? [...siblings, ...followUp] : pending.unresolved_items;
    const nextPending = pendingWithRemainingItems({
      session: current,
      pending,
      remaining,
      rejected_items: pending.rejected_items,
      now: input.now,
    });
    current = withClarificationTurnMarked(
      withPendingAnswerResolution(current, nextPending),
      input.source_turn_id,
    );
    return pendingOrchestrationResult({
      session: current,
      pending: nextPending,
      answer_event,
      persist_error: "pending_answer_resolution_bind_failed",
      outcome: "planned",
    });
  }

  try {
    const applied = await applyAnswerEventToSessionDc(current, answer_event, {
      now: input.now,
      allow_incremental_same_turn: true,
      incremental: {
        pending_source_turn_id: resolving.source_turn_id,
        pending_authorized_role_codes: [...resolving.authorized_role_codes],
        pending_authorized_dir_ids:
          (resolving.authorized_dir_ids ?? []).length > 0
            ? [...resolving.authorized_dir_ids!]
            : pending.authorized_dir_ids.length > 0
              ? [...pending.authorized_dir_ids]
              : [...(current.decision_understanding?.last_sent_question?.dir_ids ?? [])],
        resolving_item_id: resolving.item_id,
      },
    });

    const itemAlreadyWritten = (): boolean => {
      const dc = current.decision_context;
      if (!dc) return false;
      return answer_event.proposed_writes.some((w) => {
        if (w.kind === "reality_fact") {
          return dc.reality_facts.some(
            (f) =>
              f.source_turn_id === resolving.source_turn_id &&
              f.statement === w.statement &&
              (f.related_dir_ids ?? []).some((d) => w.related_dir_ids.includes(d)) &&
              (f.fact_roles ?? []).some((r) => w.fact_roles.includes(r)),
          );
        }
        if (w.kind === "constraint") {
          return dc.constraints.some(
            (c) =>
              c.source_turn_id === resolving.source_turn_id &&
              c.statement === w.statement &&
              (c.related_dir_ids ?? []).some((d) => w.related_dir_ids.includes(d)),
          );
        }
        return false;
      });
    };

    let persistedOk = false;
    if (applied.skipped_reason === "turn_already_mapped") {
      if (!itemAlreadyWritten()) {
        return pendingOrchestrationResult({
          session: current,
          pending,
          answer_event,
          persist_error: "turn_already_mapped",
          outcome: "planned",
        });
      }
      persistedOk = true;
    } else if (!applied.applied) {
      return pendingOrchestrationResult({
        session: current,
        pending,
        answer_event,
        persist_error: applied.skipped_reason,
        outcome: "planned",
      });
    } else {
      const key = persistKeyForPendingBind(
        current.session_id,
        resolving.source_turn_id,
        resolving.item_id,
      );
      const persistFn =
        input.test_hooks?.pendingBindPersist ?? persistDcLifecycleChange;
      let working: POJUSessionState = {
        ...applied.session,
        decision_understanding:
          applied.session.decision_understanding ?? current.decision_understanding,
        decision_blueprint:
          current.decision_blueprint ?? applied.session.decision_blueprint,
        messages: current.messages,
        agent_v2: current.agent_v2,
      };
      working = sessionWithCoreBudgetAfterMaterialWrite(
        working,
        applied,
        answer_event,
        resolving.source_turn_id,
      );
      const persisted = await persistFn(input.original, working, key);
      if (persisted.error === "idempotent_skip") {
        current = {
          ...persisted.session,
          decision_understanding:
            working.decision_understanding ?? persisted.session.decision_understanding,
        };
        persistedOk = true;
      } else if (!persisted.committed) {
        // Fail-closed: do not mark clarification turn; pending remains recoverable.
        return {
          session: input.original,
          outcome: "dc_persist_failed",
          answer_event,
          understanding: null,
          plan: null,
          authorized_question: null,
          persist_error: persisted.error ?? "persist_failed",
        };
      } else {
        current = {
          ...applied.session,
          ...persisted.session,
          decision_context:
            persisted.session.decision_context ?? applied.session.decision_context,
          decision_context_versions:
            persisted.session.decision_context_versions ??
            applied.session.decision_context_versions,
          decision_context_idempotency_keys:
            persisted.session.decision_context_idempotency_keys ??
            applied.session.decision_context_idempotency_keys,
          control_plane:
            persisted.session.control_plane ?? applied.session.control_plane,
          decision_blueprint: applied.session.decision_blueprint,
          messages: applied.session.messages,
          agent_v2: applied.session.agent_v2,
          session_revision: persisted.session.session_revision,
          dc_write_revision: persisted.session.dc_write_revision,
          decision_understanding: working.decision_understanding,
        };
        persistedOk = true;
      }
    }

    if (!persistedOk) {
      return pendingOrchestrationResult({
        session: current,
        pending,
        answer_event,
        persist_error: "pending_answer_resolution_bind_failed",
        outcome: "planned",
      });
    }

    // Persist (or equivalent) succeeded — mark clarification turn for replay.
    current = withClarificationTurnMarked(current, input.source_turn_id);

    // The supplement audit stays immutable (it had no certain write).
    // Record the successful resolution separately, retaining the original
    // quoted source/offsets on each write, never the clarification reply.
    if (pending.final_review_c_bind && lightInterviewCandidateHooksComplete(input.test_hooks)) {
      current = recordAnswerInterpretation(current, input.source_turn_id, answer_event, input.now);
    }

    // Only after bind + DC persist success may this item be removed.
    const remaining = siblings;
    if (remaining.length > 0) {
      const nextPending = pendingWithRemainingItems({
        session: current,
        pending,
        remaining,
        rejected_items: pending.rejected_items,
        now: input.now,
      });
      current = withPendingAnswerResolution(current, nextPending);
      return pendingOrchestrationResult({
        session: current,
        pending: nextPending,
        answer_event,
        persist_error: input.persist_error,
        outcome: "planned",
      });
    }

    if ((pending.rejected_items ?? []).length > 0) {
      const nextPending = pendingWithRemainingItems({
        session: current,
        pending,
        remaining: [],
        rejected_items: pending.rejected_items,
        now: input.now,
      });
      current = withPendingAnswerResolution(current, nextPending);
      return continueInvestigationAfterTerminalRefusal({
        current,
        pending: nextPending,
        now: input.now,
        answer_event,
        buildUnderstanding: input.buildUnderstanding,
        planFromState: input.planFromState,
      });
    }

    current = withPendingAnswerResolution(current, null);
    if (isActivePendingIntakeControl(current.pending_intake_control)) {
      const prepared = controlWithPlan(
        current,
        current.pending_intake_control!,
        input.now,
      );
      current = withPendingIntakeControl(current, prepared);
      return intakeControlOrchestrationResult({
        session: current,
        control: prepared,
        answer_event,
        persist_error: input.persist_error,
        outcome: "planned",
      });
    }
    // A resolved final-review edit returns to its established report scope.
    // Do not schedule the next intake band after this dedicated clarification.
    const baseline = pending.final_review_c_bind &&
      lightInterviewCandidateHooksComplete(input.test_hooks)
      ? input.test_hooks?.lightInterviewReviewUpdate?.currentCommittedSession()
      : null;
    const prior = baseline?.pending_answer_resolution;
    const returningToReview = Boolean(
      baseline && prior?.final_review_c_bind && current.decision_blueprint &&
      baseline.session_id === current.session_id &&
      baseline.decision_context?.context_id === current.decision_context?.context_id &&
      prior.source_turn_id === pending.source_turn_id &&
      prior.clarification_plan_id &&
      prior.clarification_plan_id === pending.clarification_plan_id &&
      baseline.decision_understanding?.last_sent_question?.plan_id === prior.clarification_plan_id &&
      JSON.stringify(prior.final_review_c_bind) === JSON.stringify(pending.final_review_c_bind)
    );
    if (!returningToReview) {
      const bp2 = ensureDecisionBlueprint(current, { now: input.now });
      current = activateNextBlueprintPriorityBand(bp2.session, input.now);
    }
    const understanding = input.buildUnderstanding({
      session: current,
      blueprint: current.decision_blueprint!,
      now: input.now,
      last_answer_event_id: answer_event.event_id,
    });
    const planned = await input.planFromState(current, understanding, input.now);
    return {
      session: planned.session,
      outcome: outcomeFromPlanResult(planned),
      ask_error: planned.planner_block
        ? `${planned.planner_block.reason_code}:${planned.planner_block.detail}`
        : undefined,
      answer_event,
      understanding: planned.understanding,
      plan: planned.plan,
      authorized_question: planned.authorized_question,
      persist_error: input.persist_error,
    };
  } catch (e) {
    return {
      session: input.original,
      outcome: "dc_persist_threw",
      answer_event,
      understanding: null,
      plan: null,
      authorized_question: null,
      persist_error: e instanceof Error ? e.message : String(e),
    };
  }
}



async function applyAndPersistIntakeControlAnswer(input: {
  current: POJUSessionState;
  original: POJUSessionState;
  answer_event: AnswerEvent;
  source_turn_id: string;
  now: string;
  persist: (
    previous: POJUSessionState,
    nextDcSession: POJUSessionState,
    idempotency_key: string,
  ) => Promise<{ session: POJUSessionState; committed: boolean; error?: string }>;
}): Promise<
  | { ok: true; kind: "committed"; session: POJUSessionState }
  | {
      ok: true;
      kind: "idempotent_replay";
      session: POJUSessionState;
      persist_error: "idempotent_skip" | "turn_already_mapped";
    }
  | {
      ok: true;
      kind: "no_dc_write";
      session: POJUSessionState;
      skipped_reason?: string;
    }
  | {
      ok: false;
      outcome: "dc_persist_failed" | "dc_persist_threw";
      persist_error: string;
    }
> {
  try {
    const applied = await applyAnswerEventToSessionDc(input.current, input.answer_event, {
      now: input.now,
    });
    if (applied.skipped_reason === "turn_already_mapped") {
      // Losing / replay request: keep authoritative current session; do not overlay local state.
      return {
        ok: true,
        kind: "idempotent_replay",
        session: input.current,
        persist_error: "turn_already_mapped",
      };
    }
    if (!applied.applied) {
      // No legal writes this turn (e.g. clarification without DC mutation) — continue control flow.
      return {
        ok: true,
        kind: "no_dc_write",
        session: input.current,
        skipped_reason: applied.skipped_reason,
      };
    }
    const key = `dc_collect:${input.current.session_id}:${input.source_turn_id}`;
    let working: POJUSessionState = {
      ...applied.session,
      decision_understanding:
        applied.session.decision_understanding ?? input.current.decision_understanding,
      decision_blueprint:
        input.current.decision_blueprint ?? applied.session.decision_blueprint,
      messages: input.current.messages,
      agent_v2: input.current.agent_v2,
      pending_intake_control:
        applied.session.pending_intake_control ?? input.current.pending_intake_control,
    };
    working = sessionWithCoreBudgetAfterMaterialWrite(
      working,
      applied,
      input.answer_event,
      input.source_turn_id,
    );
    const persisted = await input.persist(input.original, working, key);
    if (persisted.error === "idempotent_skip") {
      // C1 already committed this turn elsewhere — retain authoritative persisted session.
      return {
        ok: true,
        kind: "idempotent_replay",
        session: persisted.session,
        persist_error: "idempotent_skip",
      };
    }
    if (!persisted.committed) {
      return {
        ok: false,
        outcome: "dc_persist_failed",
        persist_error: persisted.error ?? "persist_failed",
      };
    }
    const merged: POJUSessionState = {
      ...applied.session,
      ...persisted.session,
      decision_context:
        persisted.session.decision_context ?? applied.session.decision_context,
      decision_context_versions:
        persisted.session.decision_context_versions ??
        applied.session.decision_context_versions,
      decision_context_idempotency_keys:
        persisted.session.decision_context_idempotency_keys ??
        applied.session.decision_context_idempotency_keys,
      control_plane:
        persisted.session.control_plane ?? applied.session.control_plane,
      decision_blueprint: applied.session.decision_blueprint,
      messages: applied.session.messages,
      agent_v2: applied.session.agent_v2,
      session_revision: persisted.session.session_revision,
      dc_write_revision: persisted.session.dc_write_revision,
      pending_intake_control:
        applied.session.pending_intake_control ??
        persisted.session.pending_intake_control,
      decision_understanding: working.decision_understanding,
    };
    return { ok: true, kind: "committed", session: merged };
  } catch (e) {
    return {
      ok: false,
      outcome: "dc_persist_threw",
      persist_error: errorText(e),
    };
  }
}

async function handlePendingIntakeControlTurn(input: {
  current: POJUSessionState;
  original: POJUSessionState;
  statement: string;
  source_turn_id: string;
  now: string;
  locale?: string;
  signal?: AbortSignal;
  buildUnderstanding: (
    args: Parameters<typeof buildUnderstandingState>[0],
  ) => UnderstandingState;
  planFromState: typeof planFromState;
  test_hooks?: AdaptiveTurnTestHooks;
  primaryScope: Di21PrimaryRequestScope;
}): Promise<AdaptiveTurnResult> {
  let current = input.current;
  const controlRaw = current.pending_intake_control;
  if (!controlRaw) {
    return {
      session: current,
      outcome: "not_applicable_phase",
      answer_event: null,
      understanding: current.decision_understanding ?? null,
      plan: null,
      authorized_question: null,
      persist_error: "missing_pending_intake_control",
    };
  }
  const control = controlRaw;

  if (controlSourceTurnIds(control).includes(input.source_turn_id)) {
    const prepared = controlWithPlan(current, control, input.now);
    current = withPendingIntakeControl(current, prepared);
    return intakeControlOrchestrationResult({
      session: current,
      control: prepared,
      answer_event: null,
      persist_error: "pending_intake_control_replay",
      outcome: "idempotent_replay",
    });
  }

  if (input.source_turn_id === control.last_resolved_turn_id) {
    return replayInactiveIntakeControl({ session: current, control });
  }

  const persistFn = input.test_hooks?.intakeControlPersist ?? persistDcLifecycleChange;

  const continueOrdinary = (answer_event: AnswerEvent | null, persist_error?: string) =>
    continueOrdinaryAfterIntakeControl({
      current,
      now: input.now,
      answer_event,
      buildUnderstanding: input.buildUnderstanding,
      planFromState: input.planFromState,
      persist_error,
    });

  const presentControl = (
    next: PendingIntakeControl,
    item: IntakeControlItem,
    persist_error: string | undefined,
    answer_event: AnswerEvent | null,
  ): AdaptiveTurnResult => {
    const withPlan = controlWithPlan(current, next, input.now, item);
    current = withPendingIntakeControl(current, withPlan);
    return intakeControlOrchestrationResult({
      session: current,
      control: withPlan,
      answer_event,
      persist_error,
      outcome: "planned",
    });
  };

  /**
   * After the current item closes: queued pending clarifications first (they
   * own the next turn's routing), then remaining control items, then the
   * ordinary dynamic loop.
   */
  const advance = async (
    next: PendingIntakeControl,
    answer_event: AnswerEvent | null,
    persist_error: string | undefined,
  ): Promise<AdaptiveTurnResult> => {
    current = withPendingIntakeControl(current, next);
    if (answer_event) {
      // A follow-up answer resolves its item. Its own residual aspects stay in
      // the turn's audit and are not re-queued, so clarification cannot keep
      // generating clarification; goal_change / insight_mismatch still queue.
      const followUpEvent: AnswerEvent = {
        ...answer_event,
        control_items: (answer_event.control_items ?? []).filter(
          (item) => item.kind !== "unresolved_aspect",
        ),
      };
      current = attachIntakeControlFromEvent(current, followUpEvent, input.statement, input.now);
      if (!input.test_hooks?.lightInterviewPrimaryE1?.modelLed) {
        current = finishPendingFromEvent(current, answer_event, input.statement, input.now);
      }
    }
    const pending = current.pending_answer_resolution;
    if (isActivePendingAnswerResolution(pending)) {
      // Stay on pending-bind surface — do not enrich with Primary preferences.
      discardPrimaryOutput(input.primaryScope);
      return pendingOrchestrationResult({
        session: current,
        pending: pending!,
        answer_event,
        persist_error,
        outcome: "planned",
      });
    }
    const ctl = current.pending_intake_control;
    const remaining = ctl ? nextPendingControlItem(ctl) : null;
    if (ctl && remaining) {
      discardPrimaryOutput(input.primaryScope);
      return presentControl(ctl, remaining, persist_error, answer_event);
    }
    // Ordinary investigation resumes — keep request-scoped Primary for enrich.
    return continueOrdinary(answer_event, persist_error);
  };

  /** Bounded uncertainty: after the retry limit the item closes as closed_uncertain. */
  const uncertainAttempt = (
    answer_event: AnswerEvent | null,
    label: string,
  ): Promise<AdaptiveTurnResult> => {
    const attempt = recordUncertainControlAttempt(control, resolving!);
    if (attempt.terminal) {
      return advance(attempt.control, null, "pending_intake_control_closed_uncertain");
    }
    return Promise.resolve(presentControl(attempt.control, resolving!, label, answer_event));
  };

  /**
   * DI21-B / H5-R1: intake-control semantic turns use Primary Q&A once
   * (answer_interpretation + joint understanding/preferences + pending_control_resolution).
   * Goal/topic confirm polarity is Primary-owned; code only authorizes Apply.
   */
  let conditionalAsk:LightInterviewPrimaryTurnResult["continuation"];
  const interpret = async (): Promise<
    | { ok: true; event: AnswerEvent; draft: Extract<ModelInterpretationResult, { ok: true }>["draft"] }
    | { ok: false; result: AdaptiveTurnResult }
  > => {
    current = refreshDecisionUnderstanding(current, { now: input.now });
    const understandingPre = current.decision_understanding;
    if (!understandingPre) {
      return {
        ok: false,
        result: interpretationFailureResult(input.original, {
          ok: false,
          reason: "call_failed",
          detail: "understanding_missing_before_primary_qa_intake_control",
        }),
      };
    }
    const legalPre = buildLegalCandidatesForUnderstanding({
      session: current,
      plan: liveNonClarificationPlan(current),
      intake_layer: understandingPre.current_intake_layer ?? null,
      locale: input.locale,
    });
    markPrimaryInvoked(input.primaryScope);
    // DI21-D: intake-control Primary is out of Task B trigger scope.
    kickPersonalFeatureAnalysisParallel({
      session: current,
      source_turn_id: input.source_turn_id,
      user_statement: input.statement,
      locale: input.locale,
      signal: input.signal,
      eligible: false,
    });
    const primary = await invokeDedicatedLightInterviewPrimary({
      session: current,
      understanding: understandingPre,
      statement: input.statement,
      source_turn_id: input.source_turn_id,
      locale: input.locale,
      now: input.now,
      signal: input.signal,
      plan: liveNonClarificationPlan(current),
      legal_candidates: legalPre,
      test_hooks: input.test_hooks,
      expectedFlow: "pending_control",
      scope: input.primaryScope,
    });
    if (!primary.ok) {
      discardPrimaryOutput(input.primaryScope);
      const mappedReason: Extract<ModelInterpretationResult, { ok: false }>["reason"] =
        primary.reason.includes("invalid_json")
          ? "invalid_json"
          : primary.reason.includes("invalid") || primary.reason.includes("schema")
            ? "invalid_schema"
            : "call_failed";
      const salvage =
        primary.primary_partial.natural_response === "validated"
          ? primary.salvage_response_text?.trim() || undefined
          : undefined;
      const salvageReplies =
        salvage && primary.salvage_suggested_replies?.length === 3
          ? primary.salvage_suggested_replies
          : undefined;
      return {
        ok: false,
        result: interpretationFailureResult(
          input.original,
          {
            ok: false,
            reason: mappedReason,
            detail: `${primary.reason}${primary.detail ? `:${primary.detail}` : ""}`,
          },
          {
            model_response_text: salvage,
            suggested_replies: salvageReplies,
            primary_partial: primary.primary_partial,
            formal_ask_audit: formalAskAuditFromPrimaryFailure(
              primary,
              input.original,
            ),
          },
        ),
      };
    }
    const controlProtection = commitIntakeProtectionFromPrimary({
      keepQuestionOpen: input.test_hooks?.lightInterviewPrimaryE1?.modelLed,
      session: current,
      resolution: primary.output.intake_protection_resolution,
      nowIso: input.now,
      turnId: input.source_turn_id,
      locale: input.locale ?? current.locked_output_locale ?? "zh",
    });
    if (controlProtection.status === "rejected") {
      // No streak, no DC write, pending control preserved.
      discardPrimaryOutput(input.primaryScope);
      const item = nextPendingControlItem(control);
      if (!item) {
        return {
          ok: false,
          result: interpretationFailureResult(input.original, {
            ok: false,
            reason: "call_failed",
            detail: controlProtection.reason,
          }),
        };
      }
      return {
        ok: false,
        result: presentControl(control, item, controlProtection.reason, null),
      };
    }
    if (controlProtection.status === "blocked") {
      discardPrimaryOutput(input.primaryScope);
      return { ok: false, result: controlProtection.result };
    }
    current = controlProtection.session;
    conditionalAsk=primary.continuation;
    // Stash for possible ordinary enrich after control item closes; cleared if
    // the turn stays on a control/pending clarification surface.
    stashPrimaryOutput(input.primaryScope, primary.output);
    const interpreted = {
      ok: true as const,
      draft: primary.output.answer_interpretation,
      stripped_authority_fields: [] as string[],
      call_meta: {
        source: primary.call_meta.source,
        provider: primary.call_meta.provider,
        model: primary.call_meta.model,
        finish_reason: null as string | null,
        latency_ms: primary.call_meta.latency_ms,
      },
    };
    let event = eventFromInterpretation({
      session: current,
      statement: input.statement,
      source_turn_id: input.source_turn_id,
      interpreted,
      d1CorrectionValidator: d1CorrectionValidatorFromHooks(input.test_hooks),
    });
    if (
      input.test_hooks?.lightInterviewDeliveryPolicy &&
      input.test_hooks?.lightInterviewD1Candidate
    ) {
      event = input.test_hooks.lightInterviewD1Candidate.projectGroundedWrites(
        event,
        event.raw_text,
      );
      event = d1RevalidateCorrectionBeforeWrite({
        hooks: input.test_hooks,
        session: current,
        source_turn_id: input.source_turn_id,
        event,
      });
    }
    current = recordAnswerInterpretation(current, input.source_turn_id, event, input.now);
    return { ok: true, draft: interpreted.draft, event };
  };

  const notAnAnswer = (event: AnswerEvent) =>
    event.classification === "off_topic" || event.classification === "invalid_input";

  const resolving = nextPendingControlItem(control);
  if (!resolving) {
    return continueOrdinary(null);
  }

  if (resolving.kind === "goal_change") {
    if (!hasResolvedProposedDecisionTarget(resolving)) {
      const r = await interpret();
      if (!r.ok) return r.result;
      // Target grounding + rejection audit already ran inside eventFromInterpretation
      // (answerEventFromModelDraft) regardless of classification — H5-R5-R2-FU1.
      // Re-read the shared validator result for control update only.
      const extracted = extractGroundedProposedDecisionTarget(r.draft, input.statement);
      if (!extracted.proposed_decision_target) {
        discardPrimaryOutput(input.primaryScope);
        return uncertainAttempt(r.event, "pending_intake_control_goal_change_target_unresolved");
      }
      const items = control.items.map((item) =>
        item.item_id === resolving.item_id
          ? {
              ...item,
              proposed_decision_target: extracted.proposed_decision_target,
              target_source_turn_id: input.source_turn_id,
              target_source_statement: input.statement,
              status: "pending" as const,
              proposal_origin_item_id:
                item.proposal_origin_item_id ?? item.item_id,
              proposal_revision: item.proposal_revision ?? 1,
            }
          : item,
      );
      const updated = withControlSourceTurn(
        {
          ...control,
          items,
          clarification_plan: null,
          clarification_plan_id: null,
        },
        input.source_turn_id,
      );
      // Stay on confirmation surface — do not enrich with Primary preferences.
      discardPrimaryOutput(input.primaryScope);
      return presentControl(
        updated,
        items.find((item) => item.item_id === resolving.item_id) ?? resolving,
        undefined,
        r.event,
      );
    }
    // H5-R1 / FU1: confirmation semantics from Primary (one call); revise/unrelated distinct.
    const r = await interpret();
    if (!r.ok) return r.result;
    const primaryOut = input.primaryScope.primaryOutput;
    const choice = authorizePendingControlResolution(
      primaryOut?.pending_control_resolution ?? null,
      { item_id: resolving.item_id, kind: "goal_change" },
    );
    const goalHyp = primaryOut?.investigation_path?.topic_hypothesis ?? null;
    const goalTopic = topicScopeFromValidatedHypothesis(goalHyp);
    const repairAfterConfirmation=input.primaryScope.repairQuestion;
    discardPrimaryOutput(input.primaryScope);
    if (choice === "confirm") {
      let applied: Awaited<ReturnType<typeof applyConfirmedGoalChange>>;
      try {
        applied = await applyConfirmedGoalChange({
          original: input.original,
          session: current,
          control,
          item: resolving,
          confirm_turn_id: input.source_turn_id,
          confirmation_statement: input.statement,
          now: input.now,
          persist: persistFn,
          ...(goalHyp &&
          !goalTopic.used_uncertain_fallback &&
          goalTopic.topic_dir_ids.length > 0
            ? { initial_topic_codes: [...goalHyp.validated_topic_codes] }
            : {}),
          stakeholder_relevance: goalHyp?.stakeholder_relevance ?? "uncertain",
        });
      } catch (e) {
        return {
          session: input.original,
          outcome: "dc_persist_threw",
          answer_event: null,
          understanding: null,
          plan: null,
          authorized_question: null,
          persist_error: errorText(e),
        };
      }
      if (!applied.ok) {
        if (applied.reason.startsWith("persist_failed")) {
          return {
            session: input.original,
            outcome: "dc_persist_failed",
            answer_event: null,
            understanding: null,
            plan: null,
            authorized_question: null,
            persist_error: applied.reason,
          };
        }
        return presentControl(
          control,
          resolving,
          `goal_change_blueprint_update_failed:${applied.reason}`,
          r.event,
        );
      }
      current = applied.session;
      const e1=input.test_hooks?.lightInterviewPrimaryE1;
      const target=current.decision_context?.definition.decision_question;
      if (e1?.modelLed && primaryOut && target && target===resolving.proposed_decision_target) {
        // Only the committed explicit confirmation can replace the signed topic.
        // The proposal itself, revisions, and ordinary detail changes never do.
        if (e1.reviewProposal && target!==input.original.decision_context?.definition.decision_question) {
          e1.reviewProposal.dilemma={state:input.original.dilemma_analysis?"changed":"clear",
            question:target,quote:input.statement,proposal:resolving.source_turn_id};
        }
        input.primaryScope.committedAspectTurn=input.source_turn_id;
        input.primaryScope.repairQuestion=repairAfterConfirmation;
        input.primaryScope.primaryOutput=primaryOut;
        const next=conditionalAsk as LightInterviewPrimaryTurnResult["continuation"];
        if (next) input.primaryScope.continuation={...primaryOut,investigation_path:syncInvestigationPathToNeed({
          path:emptyInvestigationPath(),need_id:next.need_id,formal_question:next.question,reason:next.reason,
        })};
        return advance(current.pending_intake_control ?? control,null,undefined);
      }
      return advance(
        current.pending_intake_control ?? control,
        null,
        "goal_change_blueprint_updated",
      );
    }
    if (choice === "decline") {
      const declined = updateControlItemStatus(control, resolving.item_id, "declined", {
        entered_controlled_blueprint_update: false,
        last_resolved_turn_id: input.source_turn_id,
      });
      return advance(declined, null, "pending_intake_control_goal_change_declined");
    }
    if (choice === "revise") {
      // Rejection audit for an invalid quote is already on r.event (FU1); do not
      // invent a second control item or Apply from a grounded quote alone.
      const extracted = extractGroundedProposedDecisionTarget(r.draft, input.statement);
      if (!extracted.proposed_decision_target) {
        // Keep original pending; do not count as uncertain attempt / do not close.
        return presentControl(
          control,
          resolving,
          "pending_intake_control_goal_change_revise_unresolved",
          r.event,
        );
      }
      const revised = reviseGoalChangePending({
        control,
        item: resolving,
        proposed_decision_target: extracted.proposed_decision_target,
        revise_turn_id: input.source_turn_id,
        revise_statement: input.statement,
      });
      return presentControl(
        revised.control,
        revised.item,
        "pending_intake_control_goal_change_revised",
        r.event,
      );
    }
    if (choice === "unrelated") {
      // Keep pending control; do not increment uncertain attempts.
      return presentControl(
        control,
        resolving,
        "pending_intake_control_unrelated",
        r.event,
      );
    }
    return uncertainAttempt(r.event, "pending_intake_control_uncertain");
  }

  if (resolving.kind === "topic_reassessment") {
    // H5-R1 / FU1: confirmation semantics from Primary (one call); revise/unrelated distinct.
    const r = await interpret();
    if (!r.ok) return r.result;
    const primaryOut = input.primaryScope.primaryOutput;
    const choice = authorizePendingControlResolution(
      primaryOut?.pending_control_resolution ?? null,
      { item_id: resolving.item_id, kind: "topic_reassessment" },
    );
    const topicConfirmRelevance =
      primaryOut?.investigation_path?.topic_hypothesis?.stakeholder_relevance ??
      "uncertain";
    if (choice === "confirm") {
      discardPrimaryOutput(input.primaryScope);
      let applied: Awaited<ReturnType<typeof applyConfirmedTopicReassessment>>;
      try {
        applied = await applyConfirmedTopicReassessment({
          original: input.original,
          session: current,
          control,
          item: resolving,
          confirm_turn_id: input.source_turn_id,
          confirmation_statement: input.statement,
          now: input.now,
          persist: persistFn,
          stakeholder_relevance: topicConfirmRelevance,
        });
      } catch (e) {
        return {
          session: input.original,
          outcome: "dc_persist_threw",
          answer_event: null,
          understanding: null,
          plan: null,
          authorized_question: null,
          persist_error: errorText(e),
        };
      }
      if (!applied.ok) {
        if (applied.reason.startsWith("persist_failed")) {
          return {
            session: input.original,
            outcome: "dc_persist_failed",
            answer_event: null,
            understanding: null,
            plan: null,
            authorized_question: null,
            persist_error: applied.reason,
          };
        }
        return presentControl(
          control,
          resolving,
          `topic_reassessment_blueprint_update_failed:${applied.reason}`,
          r.event,
        );
      }
      current = applied.session;
      return advance(
        current.pending_intake_control ?? control,
        null,
        "topic_reassessment_blueprint_updated",
      );
    }
    if (choice === "decline") {
      discardPrimaryOutput(input.primaryScope);
      const declined = rejectTopicReassessment({
        session: current,
        control,
        item: resolving,
        reject_turn_id: input.source_turn_id,
      });
      if (!declined.ok) {
        return presentControl(
          control,
          resolving,
          `topic_reassessment_decline_failed:${declined.reason}`,
          r.event,
        );
      }
      current = declined.session;
      return advance(
        current.pending_intake_control ?? control,
        null,
        "pending_intake_control_topic_reassessment_declined",
      );
    }
    if (choice === "revise") {
      const hyp = primaryOut?.investigation_path?.topic_hypothesis;
      discardPrimaryOutput(input.primaryScope);
      const revised = reviseTopicReassessmentPending({
        session: current,
        control,
        item: resolving,
        primary_topic_code: hyp?.primary_topic_code ?? null,
        secondary_topic_codes: [...(hyp?.secondary_topic_codes ?? [])],
        confidence: hyp?.confidence ?? "low",
        evidence_summary: hyp?.evidence_summary ?? "",
        revise_turn_id: input.source_turn_id,
        revise_statement: input.statement,
      });
      if (!revised.ok) {
        return presentControl(
          control,
          resolving,
          `pending_intake_control_topic_revise_unresolved:${revised.reason}`,
          r.event,
        );
      }
      return presentControl(
        revised.control,
        revised.item,
        "pending_intake_control_topic_revised",
        r.event,
      );
    }
    if (choice === "unrelated") {
      discardPrimaryOutput(input.primaryScope);
      return presentControl(
        control,
        resolving,
        "pending_intake_control_unrelated",
        r.event,
      );
    }
    discardPrimaryOutput(input.primaryScope);
    return uncertainAttempt(r.event, "pending_intake_control_uncertain");
  }

  if (resolving.kind === "insight_mismatch") {
    const r = await interpret();
    if (!r.ok) return r.result;
    const answer_event = r.event;
    if (clarificationReplyIsUncertain(answer_event) || notAnAnswer(answer_event)) {
      discardPrimaryOutput(input.primaryScope);
      return uncertainAttempt(
        stripClarificationFacts(answer_event),
        clarificationReplyIsUncertain(answer_event)
          ? "pending_intake_control_uncertain"
          : `${answer_event.classification}_no_dc_write`,
      );
    }
    const persisted = await applyAndPersistIntakeControlAnswer({
      current,
      original: input.original,
      answer_event,
      source_turn_id: input.source_turn_id,
      now: input.now,
      persist: persistFn,
    });
    if (!persisted.ok) {
      discardPrimaryOutput(input.primaryScope);
      return {
        session: input.original,
        outcome: persisted.outcome,
        answer_event,
        understanding: null,
        plan: null,
        authorized_question: null,
        persist_error: persisted.persist_error,
      };
    }
    if (persisted.kind === "idempotent_replay") {
      discardPrimaryOutput(input.primaryScope);
      return idempotentOrdinaryReplayResult({
        session: persisted.session,
        source_turn_id: input.source_turn_id,
        now: input.now,
        persist_error: persisted.persist_error,
        buildUnderstanding: input.buildUnderstanding,
        planFromState: input.planFromState,
      });
    }
    current = persisted.session;
    if (answer_event.classification === "unknown" || answer_event.classification === "declined") {
      current = refundSentQuestion(current);
    }
    const resolution_status: IntakeControlResolutionRecord["resolution_status"] =
      answer_event.proposed_writes.length > 0 ? "clarified" : "clarified_without_dc_write";
    const record: IntakeControlResolutionRecord = {
      original_mismatch_item_id: resolving.item_id,
      original_mismatch_source_turn_id: resolving.source_turn_id,
      clarification_turn_id: input.source_turn_id,
      original_mismatch_text: resolving.text,
      clarification_text: input.statement.slice(0, 2000),
      answer_event_id: answer_event.event_id,
      resolution_status,
    };
    const existingRecords = control.resolution_records ?? [];
    const already = existingRecords.some(
      (row) =>
        row.clarification_turn_id === record.clarification_turn_id &&
        row.original_mismatch_item_id === record.original_mismatch_item_id,
    );
    const resolution_records = already ? existingRecords : [...existingRecords, record];
    const prepared = updateControlItemStatus(control, resolving.item_id, "clarified", {
      last_resolved_turn_id: input.source_turn_id,
      resolution_records,
    });
    return advance(prepared, answer_event, "pending_intake_control_insight_clarified");
  }

  // unresolved_aspect follow-up: Primary interprets first. Unknown / vague /
  // declined / off-topic do not become facts.
  const r = await interpret();
  if (!r.ok) return r.result;
  const answer_event = r.event;
  if (clarificationReplyIsUncertain(answer_event) || notAnAnswer(answer_event)) {
    discardPrimaryOutput(input.primaryScope);
    return uncertainAttempt(
      stripClarificationFacts(answer_event),
      clarificationReplyIsUncertain(answer_event)
        ? "pending_intake_control_uncertain"
        : `${answer_event.classification}_no_dc_write`,
    );
  }
  const persisted = await applyAndPersistIntakeControlAnswer({
    current,
    original: input.original,
    answer_event,
    source_turn_id: input.source_turn_id,
    now: input.now,
    persist: persistFn,
  });
  if (!persisted.ok) {
    discardPrimaryOutput(input.primaryScope);
    return {
      session: input.original,
      outcome: persisted.outcome,
      answer_event,
      understanding: null,
      plan: null,
      authorized_question: null,
      persist_error: persisted.persist_error,
    };
  }
  if (persisted.kind === "idempotent_replay") {
    discardPrimaryOutput(input.primaryScope);
    return idempotentOrdinaryReplayResult({
      session: persisted.session,
      source_turn_id: input.source_turn_id,
      now: input.now,
      persist_error: persisted.persist_error,
      buildUnderstanding: input.buildUnderstanding,
      planFromState: input.planFromState,
    });
  }
  current = persisted.session;
  // Only a committed answer to this specific clarification can advance.
  const primary=input.primaryScope.primaryOutput;
  if (resolving.kind==="unresolved_aspect" && persisted.kind==="committed" &&
      primary && lightInterviewCandidateHooksComplete(input.test_hooks)) {
    input.primaryScope.committedAspectTurn=input.source_turn_id;
    if (conditionalAsk) input.primaryScope.continuation={
      ...primary,
      investigation_path:syncInvestigationPathToNeed({
        path:emptyInvestigationPath(),need_id:conditionalAsk.need_id,
        formal_question:conditionalAsk.question,reason:conditionalAsk.reason,
      }),
    };
  }
  if (answer_event.classification === "unknown" || answer_event.classification === "declined") {
    current = refundSentQuestion(current);
  }
  const prepared = updateControlItemStatus(control, resolving.item_id, "clarified", {
    last_resolved_turn_id: input.source_turn_id,
  });
  return advance(prepared, answer_event, undefined);
}

async function continueOrdinaryAfterIntakeControl(input: {
  current: POJUSessionState;
  now: string;
  answer_event: AnswerEvent | null;
  buildUnderstanding: (
    args: Parameters<typeof buildUnderstandingState>[0],
  ) => UnderstandingState;
  planFromState: typeof planFromState;
  persist_error?: string;
}): Promise<AdaptiveTurnResult> {
  let current = input.current;
  const bp2 = ensureDecisionBlueprint(current, { now: input.now });
  current = bp2.session;
  current = activateNextBlueprintPriorityBand(current, input.now);
  const understanding = input.buildUnderstanding({
    session: current,
    blueprint: current.decision_blueprint!,
    now: input.now,
    last_answer_event_id: input.answer_event?.event_id ?? null,
  });
  const planned = await input.planFromState(current, understanding, input.now);
  return {
    session: planned.session,
    outcome: outcomeFromPlanResult(planned),
    ask_error: planned.planner_block
      ? `${planned.planner_block.reason_code}:${planned.planner_block.detail}`
      : undefined,
    answer_event: input.answer_event,
    understanding: planned.understanding,
    plan: planned.plan,
    authorized_question: planned.authorized_question,
    persist_error: input.persist_error,
  };
}
