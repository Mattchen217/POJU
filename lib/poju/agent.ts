import { canSendAnotherOrdinaryQuestion, reviewCoverage, type ReviewProposal } from "./decision-intake/light-interview-delivery-readiness";
import { safeRandomUUID } from "@/lib/client/safe-crypto";
import { loadSessionProfileBundle, resolveSessionHasProfile, withSessionProfileFlags } from "@/lib/poju/session-profile";
import { logBaseAnalysisPayload } from "@/lib/poju/base-analysis-diagnostics";
import {
  runCollectingDcTurn,
  runM1ProductionPreLlmTurn,
  type CollectingDcTurnResult,
} from "@/lib/poju/collecting-dc-turn";
import type {
  AdaptiveTurnTestHooks,
} from "@/lib/poju/decision-intake/adaptive-turn";
import {
  formatReviewProjection,
  isLightInterviewReviewUpdateBusyError,
  isLightInterviewReviewUpdateUntrustedError,
  resolveFinalReviewClarificationSendPlan,
  type LightInterviewReviewUpdateHook,
} from "@/lib/poju/decision-intake/light-interview-review-turn";
import type {
  AdaptiveQuestionPlan,
  FormalAskAudit,
} from "@/lib/poju/decision-intake/types";
import {
  finalizeCollectingAssistantTurn,
  promotePendingFormalAskAuditToSent,
  type CollectingAssistantSigner,
} from "@/lib/poju/decision-intake/collecting-assistant-finalize";
import { invalidateOrdinaryUnsentAskPlan } from "@/lib/poju/decision-intake/invalidate-unauthorized-ask-plan";
import {
  confirmUnderstandingAndFreeze,
  isDi2FinalUnderstandingSupplementTurn,
  isFinalUnderstandingAddMoreText,
  isFinalUnderstandingConfirmText,
  sessionReadyForFinalConfirm,
  sessionEligibleForFinalConfirm,
} from "@/lib/poju/decision-intake/confirm-and-freeze";
import { stampDecisionUnderstandingBoxOnLastUser } from "@/lib/poju/decision-intake/ui-projection";
import { yieldToBrowserPaint } from "@/lib/utils/yield-to-paint";
import type { AssistantHistoryAttestation, POJUAction, POJUSessionState, POJUMessage, ToolSuggestionPayload } from "@/lib/poju/types";
import { provenanceForKind } from "@/lib/poju/decision-intake/conversation-provenance";
import {
  findValidatedVolunteeredBinding,
  validateLightInterviewD1CorrectionInheritance,
} from "@/lib/poju/decision-intake/light-interview-evidence";
import { reportInformationNeedById } from "@/lib/poju/decision-intake/report-information-needs.v1";
import type { RealityFact } from "@/lib/poju/decision-context/types";
import { pivotChatCopy } from "@/lib/poju/pivot-chat-copy";
import { checkRuleViolation, getRuleRejectionMessage } from "@/lib/poju/rules";
import {
  applyPhaseTransition,
  calculateCompleteness,
  createInitialAgentState,
  getUnderstandingMissingFields,
  isUnderstandingComplete,
  isUnderstandingFieldFilled,
  mergeBreakthroughCoreUpdates,
  normalizeAgentPhase,
  type AgentPhase,
  type ContextSummary,
  type POJUAgentState,
} from "@/lib/poju/agent-state";
import { classifyStallOfferReply } from "@/lib/poju/stall-offer-routing";
import {
  advanceStateMachine,
  buildActiveQuestionState,
  extractModelTurnSignals,
  type AdvanceResult,
} from "@/lib/poju/state-machine";
import {
  countSubstantiveOpeningTurns as countSubstantiveOpeningTurnsGate,
  isMinimumInteractionGateMet,
} from "@/lib/poju/opening-interaction-gate";
import {
  clampQuestionSignals,
  ensureCollectingCatchPrefix,
  nextEscalationStage,
  TERMINATE_REFUND_WIPE_MS,
  userPickedProvidedOption,
  type QuestionStatus,
  type SessionAction,
} from "@/lib/poju/question-status";
import { countUserTurns } from "@/lib/poju/summary-readiness";
import {
  applyCollectingTurnCounters,
  evaluateStopLoss,
  parseCollectionProgress,
} from "@/lib/poju/collection-progress";
import { ensureSessionCycles } from "@/lib/poju/cycle-manager";
import { finalizeToolInjectionTurn, prepareToolInjectionTurn } from "@/lib/poju/prepare-tool-injection-turn";
import { findPendingToolInjection } from "@/lib/poju/find-pending-tool-injection";
import {
  extractAnchoredFactIdsFromAssistant,
  mergeAnchoredFactIds,
} from "@/lib/poju/anchored-fact-tracking";
import {
  isPojuEmptyGenerationMessage,
  isPojuFailurePlaceholderMessage,
  isPojuInfrastructureFailureMessage,
} from "@/lib/llm/poju-service-busy-message";
import {
  appendForwardMove,
  hasQuestionCue,
} from "@/lib/poju/collecting-focus-reply";
import {
  openingReplyIsComplete,
  resolveOpeningTurnReply,
} from "@/lib/poju/phases/opening/display";
import {
  applyUnderstandingGateSupplement,
  handleRetryOpeningUnderstanding,
  isOpeningControlPhase,
} from "@/lib/poju/phases/opening/control";
import {
  extractUsedMetaphorsFromAssistant,
  mergeUsedMetaphors,
} from "@/lib/poju/reply-metaphor-extract";
import {
  extractQuestionCategory,
  mergeContextUpdates,
  recordToLLMContextUpdates,
} from "@/lib/poju/context-extractor";
import {
  classifyLanguageSwitchRequest,
  parseAppLocale,
} from "@/lib/prompts/language-directive";
import { nextLockedOutputLocale, resolvePivotSessionLang } from "@/lib/poju/session-lang";
import {
  applyAgendaStatusUpdates,
  captureAgendaAnswer,
  extractAgendaStatusUpdates,
  getNextAgendaFocus,
  parseInvestigationAgenda,
  selectCurrentAgendaFocus,
  stripAgendaFieldsFromContextUpdates,
} from "@/lib/poju/investigation-agenda";
import { applyToolLinkingFromLlm } from "@/lib/poju/tool-suggestion";
import type { UserProfile } from "@/lib/profile/types";
import { chatPayloadFromWire } from "@/lib/poju/serialize-chat-payload";
import { bindStoredAssistantAttestation } from "@/lib/poju/shared/assistant-history-provenance";
import { sentAnswerControls } from "@/lib/poju/decision-intake/pending-answer-resolution";
import { sanitizeReplyOptions } from "@/lib/poju/reply-options";
import {
  buildDyadGateTurn,
  resolveDyadSpecificOther,
  shouldPresentDyadGate,
  shouldResumeUnderstandingConfirmAfterDyad,
} from "@/lib/poju/dyad-compat";
import { buildAgentStateSnapshot } from "@/lib/poju/agent-state-snapshot";
import { runConfirmationPipeline } from "@/lib/poju/agent-orchestrator";
import { classifyConfirmationAffirmative } from "@/lib/poju/confirmation-reply";
import { resolveAskedAgendaItem } from "@/lib/poju/agenda-focus-match";
import { applyActionStatusUpdates, parseActionStatusUpdates } from "@/lib/poju/action-status-updates";
import { getLocalIntakeTerminalReason } from "@/lib/poju/intake-terminal";

export { applyUnderstandingGateSupplement, handleRetryOpeningUnderstanding, isOpeningControlPhase };
/** Segment-2 / synthesis handlers live in phases/segment2 — prefer phase-router. */
export {
  startSegment2AfterGateConfirm as handleUnderstandingGateActionAsync,
  startSegment2Regenerate as handleRegenerateBreakthroughCoreAsync,
  startSynthesisAfterGateConfirm as handleDeliveryGateActionAsync,
} from "@/lib/poju/phases/segment2/control";


const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
/** Session uses default `userProfiles` slot from device. */
const SESSION_PROFILE_SLOT = "active_user_profile";

function resolveSelectedProfileId(session: POJUSessionState, agent: POJUAgentState): string | null {
  const sid = session.selected_stored_profile_id?.trim();
  if (sid) return sid;
  if (session.has_profile) return agent.selected_profile_id ?? SESSION_PROFILE_SLOT;
  return null;
}

export interface HandleInput {
  session: POJUSessionState;
  userMessage: string;
  locale: string;
  /** Session already includes this user turn (optimistic UI); skip rule re-check and duplicate append. */
  userAlreadyAppended?: boolean;
  signal?: AbortSignal;
  attachment?: import("@/lib/poju/attachments/types").PojuChatAttachment | null;
  /**
   * Ops/LAB: call `callPOJULLM` in-process with provided base_analysis (no IndexedDB / browser fetch).
   * Production chat must leave this unset.
   */
  server_invoke?: {
    base_analysis: unknown | null;
    profile?: import("@/lib/profile/types").UserProfile | null;
    lab_prompt_capture?: import("@/lib/llm/phases/types").PhaseLLMInput["lab_prompt_capture"];
    /** Skip confirmation→delivery pipeline (LAB Stage1–3). */
    skip_delivery_pipeline?: boolean;
  };
  /** Server-composed interview dependencies. Never copied from user input. */
  interviewServices?: import("./session-authority/local-interview").InterviewServices;
  /** @internal Test-only fault injection for M1 adaptive-loop integration tests. */
  __testOnlyM1Hooks?: AdaptiveTurnTestHooks;
  /**
   * @internal Test-only: skip `runM1ProductionPreLlmTurn` and inject a collecting
   * turn result so final-bubble authorization paths can be asserted directly.
   */
  __testOnlyCollectingDcTurn?: CollectingDcTurnResult;
  /**
   * @internal Test-only: inject Assistant History Attestation signer so Agent
   * early-return / success finalization can be asserted offline without live HMAC.
   */
  __testOnlyCollectingFinalizeSign?: CollectingAssistantSigner;
  /**
   * @internal Bound only by authoritative chat after a real local_private
   * record is loaded and validated. Never copied from the HTTP body.
   */
  __authoritativeLocalPrivateTurn?: {
    session_id: string;
    session_generation: number;
    start_revision: number;
    incoming_turn_id: string;
  };
}

export type ActionUpdateInput = {
  session: POJUSessionState;
  action_id: string;
  status: POJUAction["status"];
  feedback?: string;
  locale: string;
  signal?: AbortSignal;
  server_invoke?: HandleInput["server_invoke"];
  __testOnlyM1Hooks?: AdaptiveTurnTestHooks;
};

type InternalTurn =
  | { kind: "user" }
  | { kind: "action_update"; action_id: string; status: POJUAction["status"]; feedback?: string };


type LLMApiPayload = {
  response?: string;
  reply?: string;
  model?: string;
  tokens_used?: number;
  user_intent?: POJUMessage["meta"] extends { user_intent?: infer U } ? U : string;
  current_state?: string;
  action_requested?: string;
  topic_drift_detected?: boolean;
  topic_drift_signal?: "none" | "edge" | "off_topic";
  drift_reason?: string | null;
  should_show_new_session_button?: boolean;
  context_updates?: Record<string, unknown>;
  contains_delivery?: boolean;
  main_delivery?: unknown;
  new_actions?: unknown[];
  error?: string;
  agent_suggested_phase?: string;
  current_summary?: ContextSummary | null;
  question_category?: string | null;
  thinking_process?: string;
  tool_suggestion?: ToolSuggestionPayload | null;
  start_new_cycle?: boolean;
  new_cycle_question?: string | null;
  collection_progress?: "advancing" | "stalled" | "resistant" | null;
  stall_offer?: boolean;
  investigation_agenda?: unknown;
  suggest_refund?: boolean;
  scope_signal?: "in_scope" | "unclear" | "out_of_scope" | null;
  attachments_unlocked?: boolean;
  locked_provider?: string;
  understanding?: { sufficient: boolean; missing: string } | null;
  understanding_sufficient?: boolean;
  understanding_generation_failed?: boolean;
  agenda_updates?: { completed_in_this_turn?: string[] };
  reply_quality?: "clear" | "vague";
  question_status?: QuestionStatus;
  session_action?: SessionAction | null;
  options?: string[];
  user_confirms_delivery?: boolean;
  breakthrough_core_updates?: Partial<import("@/lib/poju/agent-state").BreakthroughCore> | null;
  action_status_updates?: import("@/lib/poju/action-status-updates").ActionStatusPatch[];
  conversion_envelope_failed?: boolean;
  llm_debug?: import("@/lib/llm/llm-debug").LLMCallDebug;
  assistant_history_attestation?: AssistantHistoryAttestation;
};

/** Append-only M1 audit fields that must survive every adopt and fail-closed return. */
function m1AuditFields(m1: POJUSessionState, fallback: POJUSessionState) {
  return {
    intake_answer_sources: m1.intake_answer_sources ?? fallback.intake_answer_sources,
    decision_blueprint_history:
      m1.decision_blueprint_history ?? fallback.decision_blueprint_history,
    blueprint_change_log: m1.blueprint_change_log ?? fallback.blueprint_change_log,
    intake_protection: m1.intake_protection ?? fallback.intake_protection,
    personal_analysis_profile:
      m1.personal_analysis_profile ?? fallback.personal_analysis_profile,
  };
}

function lightInterviewCompleteCandidate(
  hooks: AdaptiveTurnTestHooks | undefined,
): boolean {
  return Boolean(
    hooks?.lightInterviewPrimaryE1?.lunaCaller &&
      hooks.lightInterviewDeliveryPolicy &&
      hooks.lightInterviewD1Candidate,
  );
}

function sameSortedFactIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((id, index) => id === right[index]);
}

function clarificationClaimHeld(
  session: POJUSessionState,
  planId: string,
): boolean {
  const claim = session.decision_understanding?.budget?.clarification_claims?.find(
    (row) => row.plan_id === planId,
  );
  return claim?.status === "claimed" || claim?.status === "confirmed";
}

function bareConflictFactRole(role: string): string {
  const match = /^v1\/dir\/([^/]+)\/role\/([^/]+)$/.exec(role.trim());
  return match?.[2] ?? role.trim();
}

function conflictFactRoleMatches(
  code: string,
  dirId: string,
  role: string,
): boolean {
  const bare = bareConflictFactRole(role);
  return (
    code === bare ||
    code === role ||
    code === `v1/dir/${dirId}/role/${bare}`
  );
}

function uniqueUnrejectedUserMessage(
  session: POJUSessionState,
  sourceTurnId: string,
): { ok: true; content: string } | { ok: false } {
  const matches = (session.messages ?? []).filter(
    (row) => row.role === "user" && row.client_id === sourceTurnId,
  );
  if (matches.length !== 1) return { ok: false };
  const message = matches[0]!;
  if (message.is_rejected === true) return { ok: false };
  const content = message.content.trim();
  if (!content) return { ok: false };
  return { ok: true, content };
}

function uniqueAnswerSourceRecord(
  session: POJUSessionState,
  sourceTurnId: string,
) {
  const matches = (session.intake_answer_sources ?? []).filter(
    (row) => row.source_turn_id === sourceTurnId,
  );
  if (matches.length !== 1) return null;
  return matches[0]!;
}

function conflictFactHasVolunteeredBinding(
  session: POJUSessionState,
  fact: RealityFact,
  dirId: string,
  role: string,
): boolean {
  const sourceTurnId = fact.source_turn_id?.trim() ?? "";
  const binding = findValidatedVolunteeredBinding({
    session,
    source_turn_id: sourceTurnId,
    dir_id: dirId,
    role,
    statement: fact.statement,
    fact,
  });
  if (!binding) return false;
  if (binding.source_turn_id !== sourceTurnId) return false;
  if (binding.dir_id !== dirId) return false;
  if (bareConflictFactRole(binding.role_code) !== bareConflictFactRole(role)) {
    return false;
  }
  if (binding.source_quote !== fact.statement) return false;
  const need = reportInformationNeedById(binding.need_id);
  if (!need) return false;
  if (
    !need.fact_role_refs.some(
      (row) =>
        row.dir_id === dirId &&
        row.fact_role === bareConflictFactRole(role),
    )
  ) {
    return false;
  }
  const asr = uniqueAnswerSourceRecord(session, sourceTurnId);
  if (!asr) return false;
  const start = binding.source_start;
  const end = binding.source_end;
  if (!Number.isInteger(start) || !Number.isInteger(end)) return false;
  if (
    start < 0 ||
    end > asr.raw_user_statement.length ||
    start >= end ||
    asr.raw_user_statement.slice(start, end) !== binding.source_quote
  ) {
    return false;
  }
  const opening =
    fact.source_stage === "opening" || asr.turn_kind === "opening";
  if (opening && binding.origin !== "opening") return false;
  if (!opening && binding.origin !== "ordinary_volunteered") return false;
  return true;
}

function conflictFactHasFormalAnswerSource(
  session: POJUSessionState,
  fact: RealityFact,
  dirId: string,
  role: string,
): boolean {
  const sourceTurnId = fact.source_turn_id?.trim() ?? "";
  const asr = uniqueAnswerSourceRecord(session, sourceTurnId);
  if (!asr) return false;
  if (asr.turn_kind === "opening") return false;
  if (fact.source_stage === "opening") return false;
  const sentId = asr.sent_question_id.trim();
  const sentText = asr.sent_question_text.trim();
  if (!sentId || !sentText) return false;
  if (!(asr.authorized_dir_ids ?? []).includes(dirId)) return false;
  if (
    !(asr.authorized_role_codes ?? []).some((code) =>
      conflictFactRoleMatches(code, dirId, role),
    )
  ) {
    return false;
  }
  const authorizedNeeds = asr.authorized_need_ids ?? [];
  if (authorizedNeeds.length === 0) return false;
  const needOk = authorizedNeeds.some((needId) => {
    const need = reportInformationNeedById(needId);
    if (!need) return false;
    return need.fact_role_refs.some(
      (row) =>
        row.dir_id === dirId &&
        row.fact_role === bareConflictFactRole(role),
    );
  });
  if (!needOk) return false;
  const priorAsk = (session.messages ?? []).find(
    (row) =>
      row.role === "assistant" &&
      row.is_rejected !== true &&
      (row.meta?.di2_authorized_ask_plan_id === sentId ||
        (typeof row.content === "string" && row.content.includes(sentText))),
  );
  if (!priorAsk) return false;
  if (
    priorAsk.meta?.di2_authorized_ask_plan_id &&
    priorAsk.meta.di2_authorized_ask_plan_id !== sentId
  ) {
    return false;
  }
  if (!priorAsk.content.includes(sentText)) return false;
  const writes = (asr.interpretation?.writes ?? []).filter(
    (write) =>
      write.kind === "reality_fact" &&
      write.dir_id === dirId &&
      bareConflictFactRole(write.fact_role) === bareConflictFactRole(role) &&
      write.verification_level === fact.verification_level,
  );
  if (writes.length !== 1) return false;
  const locators = writes[0]!.locators.filter(
    (locator) =>
      locator.source_turn_id === sourceTurnId &&
      locator.statement_basis === "raw_user_statement" &&
      locator.source_quote === fact.statement &&
      Number.isInteger(locator.located_start) &&
      Number.isInteger(locator.located_end),
  );
  if (locators.length !== 1) return false;
  const locator = locators[0]!;
  const start = locator.located_start!;
  const end = locator.located_end!;
  const raw = asr.raw_user_statement;
  if (
    start < 0 ||
    end > raw.length ||
    start >= end ||
    raw.slice(start, end) !== fact.statement
  ) {
    return false;
  }
  return true;
}

function conflictClarificationFactHasValidatedSource(input: {
  session: POJUSessionState;
  fact: RealityFact;
  planDirs: Set<string>;
}): boolean {
  const dc = input.session.decision_context;
  if (!dc) return false;
  const sameId = (dc.reality_facts ?? []).filter(
    (row) => row.fact_id === input.fact.fact_id,
  );
  if (sameId.length !== 1) return false;
  const sourceTurnId = input.fact.source_turn_id?.trim() ?? "";
  if (!sourceTurnId) return false;
  const user = uniqueUnrejectedUserMessage(input.session, sourceTurnId);
  if (!user.ok) return false;
  const asr = uniqueAnswerSourceRecord(input.session, sourceTurnId);
  if (!asr) return false;
  if (asr.raw_user_statement.trim() !== user.content) return false;
  const dirs = (input.fact.related_dir_ids ?? []).filter((dirId) =>
    input.planDirs.has(dirId),
  );
  const roles = [...(input.fact.fact_roles ?? [])].map(bareConflictFactRole);
  if (dirs.length === 0 || roles.length === 0) return false;
  const pairs = dirs.flatMap((dirId) =>
    roles
      .filter((role) =>
        (input.fact.fact_roles ?? []).some(
          (code) => bareConflictFactRole(code) === role,
        ),
      )
      .map((role) => ({ dirId, role })),
  );
  if (pairs.length === 0) return false;
  const isCorrection = (input.fact.corrects_fact_ids ?? []).length > 0;
  const opening =
    input.fact.source_stage === "opening" || asr.turn_kind === "opening";
  const volunteeredBindingPresent = (asr.volunteered_bindings ?? []).some(
    (binding) =>
      binding.source_turn_id === sourceTurnId &&
      binding.source_quote === input.fact.statement,
  );
  for (const pair of pairs) {
    if (isCorrection) {
      const inherited = validateLightInterviewD1CorrectionInheritance({
        session: input.session,
        fact: input.fact,
        dir_id: pair.dirId,
        role: pair.role,
      });
      if (inherited.ok) return true;
      continue;
    }
    if (opening || volunteeredBindingPresent) {
      if (
        conflictFactHasVolunteeredBinding(
          input.session,
          input.fact,
          pair.dirId,
          pair.role,
        )
      ) {
        return true;
      }
      continue;
    }
    if (
      conflictFactHasFormalAnswerSource(
        input.session,
        input.fact,
        pair.dirId,
        pair.role,
      )
    ) {
      return true;
    }
  }
  return false;
}

type LocalPrivateConflictClarificationPathInput = {
  authority: HandleInput["__authoritativeLocalPrivateTurn"];
  candidateComplete: boolean;
  keepClarificationAsk: boolean;
  session: POJUSessionState;
  turnId: string;
  plan: {
    plan_id: string;
    question_text: string;
    dir_ids: string[];
    conflict_clarification?: { conflict_id: string; fact_ids: string[] } | null;
  };
  turnPlan:
    | {
        plan_id: string;
        conflict_clarification?: { conflict_id: string; fact_ids: string[] } | null;
      }
    | null
    | undefined;
  authorizedQuestion: string | null | undefined;
};

function localPrivateConflictClarificationIsCandidatePath(
  input: LocalPrivateConflictClarificationPathInput,
): boolean {
  const authority = input.authority;
  if (!authority) return false;
  if (!input.candidateComplete) return false;
  if (input.keepClarificationAsk) return false;
  if (!Number.isFinite(authority.session_generation)) return false;
  if (!Number.isFinite(authority.start_revision)) return false;
  if (authority.session_id !== input.session.session_id) return false;
  if (authority.incoming_turn_id !== input.turnId) return false;
  if (!input.session.decision_understanding?.budget) return false;
  if (!input.turnPlan || input.turnPlan.plan_id !== input.plan.plan_id) {
    return false;
  }
  const target = input.plan.conflict_clarification;
  const turnTarget = input.turnPlan.conflict_clarification;
  if (!target || !turnTarget) return false;
  if (target.conflict_id !== turnTarget.conflict_id) return false;
  if (!sameSortedFactIds(target.fact_ids, turnTarget.fact_ids)) return false;
  const question = input.plan.question_text.trim();
  if (!question) return false;
  if ((input.authorizedQuestion ?? "").trim() !== question) return false;
  const dc = input.session.decision_context;
  if (!dc) return false;
  const conflict = (dc.conflicts ?? []).find(
    (row) => row.conflict_id === target.conflict_id,
  );
  if (!conflict || conflict.state !== "open") return false;
  if (!sameSortedFactIds(conflict.fact_ids, target.fact_ids)) return false;
  if (target.fact_ids.length < 2) return false;
  if (new Set(target.fact_ids).size !== target.fact_ids.length) return false;
  const planDirs = new Set(input.plan.dir_ids ?? []);
  if (planDirs.size === 0) return false;
  for (const factId of target.fact_ids) {
    const matches = dc.reality_facts.filter((row) => row.fact_id === factId);
    if (matches.length !== 1) return false;
    const fact = matches[0]!;
    if (!fact?.statement?.trim()) return false;
    if (!question.includes(fact.statement)) return false;
    const factDirs = fact.related_dir_ids ?? [];
    if (!factDirs.some((dirId) => planDirs.has(dirId))) return false;
  }
  return true;
}

function localPrivateConflictClarificationMayClaimOnWorkingSession(
  input: LocalPrivateConflictClarificationPathInput,
): boolean {
  if (!localPrivateConflictClarificationIsCandidatePath(input)) return false;
  const dc = input.session.decision_context;
  const target = input.plan.conflict_clarification;
  if (!dc || !target) return false;
  const planDirs = new Set(input.plan.dir_ids ?? []);
  for (const factId of target.fact_ids) {
    const fact = dc.reality_facts.find((row) => row.fact_id === factId);
    if (!fact) return false;
    if (
      !conflictClarificationFactHasValidatedSource({
        session: input.session,
        fact,
        planDirs,
      })
    ) {
      return false;
    }
  }
  return true;
}

function cloneSessionJson(session: POJUSessionState): POJUSessionState {
  return JSON.parse(JSON.stringify(session)) as POJUSessionState;
}

function sessionForAuthoritativeReceiptBind(
  session: POJUSessionState,
  authority: HandleInput["__authoritativeLocalPrivateTurn"],
): POJUSessionState | null {
  if (
    !authority ||
    typeof authority.start_revision !== "number" ||
    !Number.isFinite(authority.start_revision)
  ) {
    return null;
  }
  const clone = cloneSessionJson(session);
  clone.session_revision = authority.start_revision + 1;
  return clone;
}

function candidateSessionHasDraftAuthority(session: POJUSessionState): boolean {
  return (
    session.decision_context?.status === "draft" &&
    Boolean(session.decision_blueprint)
  );
}

async function inspectCandidateDeliveryReadiness(session: POJUSessionState) {
  const { inspectLightInterviewDeliveryReadiness } = await import(
    "@/lib/poju/decision-intake/light-interview-delivery-readiness"
  );
  return inspectLightInterviewDeliveryReadiness({
    session: cloneSessionJson(session),
    now: new Date().toISOString(),
    persist_ok: true,
  });
}

function voluntaryIntakeHint(locale:string) {
  return ({
    zh:"已达到提问上限，暂不能确认。你仍可在输入框补充面板中待了解的信息，估计或不确定的地方请注明。",
    fr:"La limite de questions est atteinte. Avant de confirmer, vous pouvez encore préciser les points ouverts du panneau et signaler vos incertitudes.",
    es:"Se alcanzó el límite de preguntas. Antes de confirmar, puedes añadir los datos pendientes del panel e indicar qué es incierto.",
    de:"Das Fragenlimit ist erreicht. Vor der Bestätigung kannst du die offenen Punkte aus der Übersicht ergänzen und Unsicherheiten angeben.",
  } as Record<string,string>)[locale.toLowerCase().split("-")[0]] ??
    "The question limit has been reached. Confirmation is still on hold. You can add details for the open items in the panel here, noting any estimates or uncertainties.";
}

async function inspectCandidateInboundStop(
  session: POJUSessionState,
): Promise<"ready_for_review" | "budget_exhausted" | "blocked" | null> {
  if (!candidateSessionHasDraftAuthority(session)) return null;
  const inspected = await inspectCandidateDeliveryReadiness(session);
  if (
    inspected.disposition === "ready_for_review" &&
    inspected.missing.length === 0
  ) {
    return "ready_for_review";
  }
  if (inspected.disposition === "blocked")
    return inspected.blocked_reason==="budget_exhausted" ? "budget_exhausted" : "blocked";
  return null;
}

function sameCandidateStringList(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  const a = left ?? [];
  const b = right ?? [];
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function candidateHasActiveIntakeHold(session: POJUSessionState): boolean {
  const pending = session.pending_answer_resolution;
  if (
    pending &&
    pending.status === "pending" &&
    Array.isArray(pending.unresolved_items) &&
    pending.unresolved_items.length > 0
  ) {
    return true;
  }
  const control = session.pending_intake_control;
  if (
    control &&
    control.status === "pending" &&
    Array.isArray(control.items) &&
    control.items.some(
      (item) => item.status === "pending" || item.status === "uncertain",
    )
  ) {
    return true;
  }
  const conflict =
    session.decision_understanding?.last_sent_question?.conflict_clarification;
  return Boolean(
    conflict &&
      typeof conflict.conflict_id === "string" &&
      Array.isArray(conflict.fact_ids) &&
      conflict.fact_ids.length >= 2,
  );
}

function candidateOrdinaryTurnConsumedLastQuestion(input: {
  session: POJUSessionState;
  sourceTurnId: string;
}): boolean {
  const last = input.session.decision_understanding?.last_sent_question;
  if (!last?.plan_id || !last.question_text) return false;
  const matches = (input.session.intake_answer_sources ?? []).filter(
    (row) => row.source_turn_id === input.sourceTurnId,
  );
  if (matches.length !== 1) return false;
  const asr = matches[0]!;
  if (asr.turn_kind !== "ordinary_answer") return false;
  if (asr.sent_question_id !== last.plan_id) return false;
  if (asr.sent_question_text !== last.question_text) return false;
  if (!sameCandidateStringList(asr.authorized_need_ids, last.need_ids)) {
    return false;
  }
  if (!sameCandidateStringList(asr.authorized_role_codes, last.fact_role_codes)) {
    return false;
  }
  const classification = asr.interpretation?.classification;
  if (
    !classification ||
    classification === "invalid_input" ||
    classification === "off_topic"
  ) {
    return false;
  }
  return (input.session.messages ?? []).some(
    (row) => row.role === "user" && row.client_id === input.sourceTurnId,
  );
}

function closeCandidateConsumedOrdinaryStop(input: {
  session: POJUSessionState;
  sourceTurnId: string;
  persistError: string | null | undefined;
}): POJUSessionState | null {
  if (input.persistError && input.persistError !== "idempotent_skip") return null;
  if (candidateHasActiveIntakeHold(input.session)) return null;
  const understanding = input.session.decision_understanding;
  if (!understanding) return null;
  if (!understanding.last_sent_question) {
    return {
      ...input.session,
      adaptive_ask_plan: null,
      decision_understanding: {
        ...understanding,
        next_question_plan: null,
      },
    };
  }
  if (
    !candidateOrdinaryTurnConsumedLastQuestion({
      session: input.session,
      sourceTurnId: input.sourceTurnId,
    })
  ) {
    return null;
  }
  return {
    ...input.session,
    adaptive_ask_plan: null,
    decision_understanding: {
      ...understanding,
      last_sent_question: null,
      next_question_plan: null,
    },
  };
}

async function buildCandidateD2Summary(
  session: POJUSessionState,
  reviewUpdate?: LightInterviewReviewUpdateHook,
) {
  if (reviewUpdate) {
    return reviewUpdate.holdDisplayedSummary(cloneSessionJson(session));
  }
  const { createLightInterviewFreezeHandoff } = await import(
    "@/lib/poju/decision-intake/light-interview-freeze-handoff"
  );
  const loaded = cloneSessionJson(session);
  const nowIso = () => new Date().toISOString();
  const handoff = createLightInterviewFreezeHandoff({
    session_id: loaded.session_id,
    nowIso,
    loadSession: () => cloneSessionJson(loaded),
    persist: async (previous) => ({
      session: previous,
      committed: false,
      error: "e3a_summary_must_not_persist",
    }),
  });
  return handoff.buildSummary(loaded);
}

async function attachFinalReviewClarificationSend(input: {
  session: POJUSessionState;
  plan: AdaptiveQuestionPlan;
  turnId: string;
  localPrivate: boolean;
}): Promise<{ session: POJUSessionState; sent: boolean }> {
  if (clarificationClaimHeld(input.session, input.plan.plan_id)) {
    return { session: input.session, sent: false };
  }
  if (!input.session.decision_understanding?.budget) {
    return { session: input.session, sent: false };
  }
  const nowIso = new Date().toISOString();
  const {
    guardAndAttachAuthorizedQuestion,
    releaseAuthorizedQuestionClaim,
  } = await import("@/lib/poju/decision-intake/adaptive-turn");
  const { getClarificationCasApi } = await import(
    "@/lib/poju/decision-intake/clarification-cas-bridge"
  );
  const { reserveClarificationClaimCas, releaseClarificationClaimCas } =
    getClarificationCasApi();
  let sessionForGuard = input.session;
  let reservation: { plan_id: string; claimed_at: string } | null = null;
  const reserved = await reserveClarificationClaimCas({
    session: sessionForGuard,
    plan_id: input.plan.plan_id,
    now: nowIso,
  });
  if (reserved.ok && reserved.reservation) {
    reservation = reserved.reservation;
    sessionForGuard = reserved.session;
  } else if (
    reserved.block_reason === "missing_decision_understanding" &&
    input.localPrivate &&
    Boolean(sessionForGuard.decision_understanding?.budget)
  ) {
    sessionForGuard = reserved.session;
  } else {
    return { session: reserved.session ?? input.session, sent: false };
  }
  const guarded = guardAndAttachAuthorizedQuestion(
    sessionForGuard,
    input.plan,
    input.turnId,
    nowIso,
  );
  const sentQuestion = guarded.session.decision_understanding?.last_sent_question;
  if (
    !guarded.attached ||
    sentQuestion?.plan_id !== input.plan.plan_id ||
    sentQuestion?.question_text !== input.plan.question_text
  ) {
    let after = guarded.session;
    if (reservation) {
      const durable = await releaseClarificationClaimCas({
        session: after,
        plan_id: reservation.plan_id,
        claimed_at: reservation.claimed_at,
        now: nowIso,
      });
      after = durable.session;
    }
    const claim = after.decision_understanding?.budget.clarification_claims?.find(
      (row) => row.plan_id === input.plan.plan_id,
    );
    if (claim?.status === "claimed") {
      after = releaseAuthorizedQuestionClaim(after, input.plan.plan_id, nowIso);
    }
    return { session: after, sent: false };
  }
  return { session: guarded.session, sent: true };
}

function reviewUpdateFailClosedSession(input: {
  sessionBase: POJUSessionState;
  messagesWithUser: POJUMessage[];
}): POJUSessionState {
  const nowBoundary = new Date().toISOString();
  const boundaryAssistant: POJUMessage = {
    role: "assistant",
    content:
      "Input kept. This review step does not confirm, freeze, or start a report.",
    timestamp: nowBoundary,
    client_id: safeRandomUUID(),
    meta: {
      conversation_provenance: provenanceForKind("system_status"),
      m1_fail_closed: true,
    },
  };
  return withSessionProfileFlags({
    ...input.sessionBase,
    messages: [...input.messagesWithUser, boundaryAssistant],
    agent_v2: {
      ...ensureAgentV2(input.sessionBase),
      current_phase: "collecting_context",
      stall_offer_pending: false,
    },
    last_interaction_at: nowBoundary,
  });
}

function isIntakeProtectionOutcome(
  outcome: CollectingDcTurnResult["outcome"] | undefined,
): boolean {
  return (
    outcome === "intake_warned" ||
    outcome === "intake_locked" ||
    outcome === "intake_terminated" ||
    outcome === "intake_expired" ||
    outcome === "intake_continued"
  );
}

function preserveOpeningRejectedUserMarks(
  messagesWithUser: POJUMessage[],
  candidateMessages: POJUMessage[] | undefined,
): POJUMessage[] {
  const rejectedIds = new Set(
    (candidateMessages ?? [])
      .filter(
        (message) =>
          message.role === "user" &&
          message.is_rejected === true &&
          Boolean(message.client_id?.trim()),
      )
      .map((message) => message.client_id!.trim()),
  );
  if (rejectedIds.size === 0) return messagesWithUser;
  return messagesWithUser.map((message) =>
    message.role === "user" &&
    message.client_id &&
    rejectedIds.has(message.client_id.trim())
      ? { ...message, is_rejected: true }
      : message,
  );
}

function ensureAgentV2(session: POJUSessionState): POJUAgentState {
  const merge = (base: POJUAgentState): POJUAgentState => {
    const defaults = createInitialAgentState({
      original_question: base.original_question || session.original_question,
      selected_profile_id: base.selected_profile_id ?? session.selected_stored_profile_id,
    });
    const phase = normalizeAgentPhase(base.current_phase) ?? base.current_phase;
    return {
      ...defaults,
      ...base,
      current_phase: phase,
      profile_skipped: session.profile_skipped,
      has_base_analysis: session.has_profile || base.has_base_analysis,
      selected_profile_id: resolveSelectedProfileId(session, base),
    };
  };
  if (session.agent_v2) return merge(session.agent_v2);
  const init = createInitialAgentState({
    original_question: session.original_question,
    selected_profile_id: session.selected_stored_profile_id,
  });
  return merge(init);
}

function mapLlmHintToAgentPhase(hint: string | undefined): AgentPhase | null {
  const normalized = normalizeAgentPhase(hint);
  if (normalized) return normalized;
  switch (hint) {
    case "analyzing":
      return "awaiting_confirmation";
    default:
      return null;
  }
}

function resolveOriginalQuestion(agent: POJUAgentState, userMessage: string): string {
  const fromAgent = agent.original_question?.trim();
  if (fromAgent) return fromAgent;
  const trimmed = userMessage.trim();
  if (trimmed && trimmed !== "__OPENING__") return trimmed;
  return "";
}

const OPENING_GREETING_PATTERN =
  /^(你好|您好|hi|hello|在吗|嗨|哈喽|你是谁|你能|你可以|测试)/i;

const PROBLEM_FILLER =
  /^(你好|您好|hi|hello|在吗|嗨|哈喽|测试|好的?|你问吧|请问吧?|继续|可以|嗯+|ok|okay|是的|对)/i;

/** First 1–2 substantive opening user messages = core problem statement (excludes clarifications/fillers). */
export function extractOpeningProblem(messages: POJUMessage[]): string {
  const substantive = messages
    .filter((m) => m.role === "user" && !m.is_rejected)
    .map((m) => m.content.trim())
    .filter(
      (c) =>
        c.length >= 6 &&
        c !== "__OPENING__" &&
        !c.startsWith("[SYSTEM:") &&
        !OPENING_GREETING_PATTERN.test(c) &&
        !PROBLEM_FILLER.test(c),
    );
  return substantive.slice(0, 2).join("；");
}

/** Count substantive user turns in opening (SSOT implementation in opening-interaction-gate). */
export function countSubstantiveOpeningTurns(messages: POJUMessage[]): number {
  return countSubstantiveOpeningTurnsGate(messages);
}

/** Latest assistant turn before the trailing user message (for active_question_state.asked). */
function lastAssistantContentBeforeLatestUser(session: POJUSessionState): string {
  const msgs = session.messages;
  let i = msgs.length - 1;
  while (i >= 0 && msgs[i].role === "user") i -= 1;
  while (i >= 0) {
    const m = msgs[i];
    if (m.role === "assistant" && !m.is_rejected) {
      const t = m.content.trim();
      if (t) return t;
    }
    i -= 1;
  }
  return "";
}

function finalizeAgentV2(
  base: POJUAgentState,
  session: POJUSessionState,
  llm: {
    context_updates: Record<string, unknown>;
    tokens_used?: number;
    current_state?: string;
    agent_suggested_phase?: string;
    current_summary?: ContextSummary | null;
    question_category?: string | null;
    contains_delivery?: boolean;
    main_delivery?: unknown;
    collection_progress?: "advancing" | "stalled" | "resistant" | null;
    stall_offer?: boolean;
    investigation_agenda?: unknown;
    understanding?: { sufficient: boolean; missing: string } | null;
    understanding_sufficient?: boolean;
    understanding_generation_failed?: boolean;
    agenda_updates?: { completed_in_this_turn?: string[] };
    reply_quality?: "clear" | "vague" | null;
    question_status?: QuestionStatus | null;
    session_action?: SessionAction | null;
    user_confirms_delivery?: boolean;
    confirmation_signal?: "confirmed" | "wants_to_add" | "unclear";
    topic_drift_signal?: "none" | "edge" | "off_topic";
    breakthrough_core_updates?: Partial<import("@/lib/poju/agent-state").BreakthroughCore> | null;
    breakthrough_core?: import("@/lib/poju/agent-state").BreakthroughCore | null;
    core_dilemma?: import("@/lib/poju/agent-state").CoreDilemma | null;
    desired_direction?: import("@/lib/poju/agent-state").DesiredDirection | null;
    problem_summary?: string | null;
    attachments_unlocked?: boolean;
  },
  userMessage: string,
  loadedBaseAnalysis?: unknown | null,
): {
  agent: POJUAgentState;
  advance: AdvanceResult;
  clampedSignals: ReturnType<typeof extractModelTurnSignals>;
} {
  const currentPhase = normalizeAgentPhase(base.current_phase) ?? base.current_phase;
  const isOpeningTurn =
    currentPhase === "opening" || currentPhase === "awaiting_understanding_confirm";

  const flat = llm.context_updates ?? {};
  const agendaStatusUpdates = extractAgendaStatusUpdates(flat);
  const contextFlat = stripAgendaFieldsFromContextUpdates(flat);
  const structured = recordToLLMContextUpdates(contextFlat);
  let investigation_agenda = base.investigation_agenda ?? [];
  let agenda_generated = base.agenda_generated ?? false;

  if (!isOpeningTurn && !agenda_generated) {
    const parsedAgenda = parseInvestigationAgenda(llm.investigation_agenda);
    if (parsedAgenda) {
      investigation_agenda = parsedAgenda;
      agenda_generated = true;
      console.info("[agenda] generated:", parsedAgenda.map((a) => a.label));
    }
  } else if (
    agendaStatusUpdates &&
    normalizeAgentPhase(base.current_phase) !== "collecting_context"
  ) {
    investigation_agenda = applyAgendaStatusUpdates(investigation_agenda, agendaStatusUpdates);
    console.info("[agenda] status:", agendaStatusUpdates);
  }

  if (investigation_agenda.length > 0) {
    const focus = getNextAgendaFocus(investigation_agenda);
    const focusIds = focus.map((a) => a.id).join(", ") || "—";
    console.info(`[agent] agenda: ${investigation_agenda.length} items, next focus = ${focusIds}`);
  }

  let merged: POJUAgentState = {
    ...base,
    context_collected: mergeContextUpdates(base.context_collected, structured),
    question_category:
      extractQuestionCategory(contextFlat) ??
      (llm.question_category as POJUAgentState["question_category"]) ??
      base.question_category,
    profile_skipped: session.profile_skipped,
    has_base_analysis: session.has_profile,
    selected_profile_id: resolveSelectedProfileId(session, base),
    investigation_agenda: isOpeningTurn ? (base.investigation_agenda ?? []) : investigation_agenda,
    agenda_generated: isOpeningTurn ? (base.agenda_generated ?? false) : agenda_generated,
    breakthrough_core: isOpeningTurn
      ? (base.breakthrough_core ?? null)
      : (base.breakthrough_core ?? llm.breakthrough_core ?? null),
    core_dilemma:
      llm.core_dilemma !== undefined && llm.core_dilemma !== null
        ? llm.core_dilemma
        : base.core_dilemma,
    desired_direction:
      llm.desired_direction !== undefined && llm.desired_direction !== null
        ? llm.desired_direction
        : base.desired_direction,
    attachments_unlocked:
      base.attachments_unlocked === true || llm.attachments_unlocked === true
        ? true
        : (base.attachments_unlocked ?? false),
  };
  if (
    !isOpeningTurn &&
    merged.breakthrough_core &&
    (llm as { breakthrough_core_updates?: Partial<import("@/lib/poju/agent-state").BreakthroughCore> | null })
      .breakthrough_core_updates
  ) {
    const updates = (llm as { breakthrough_core_updates?: Partial<import("@/lib/poju/agent-state").BreakthroughCore> | null }).breakthrough_core_updates;
    if (updates) {
      merged = {
        ...merged,
        breakthrough_core: mergeBreakthroughCoreUpdates(merged.breakthrough_core, updates),
      };
    }
  }
  merged = {
    ...merged,
    collection_completeness: calculateCompleteness(merged),
    has_situation_analysis: calculateCompleteness(merged) >= 0.4,
  };
  if (isUnderstandingFieldFilled(merged.desired_direction?.wants)) {
    merged = {
      ...merged,
      context_collected: {
        ...merged.context_collected,
        desired_outcome: merged.desired_direction!.wants,
      },
    };
  }
  const llmPhase =
    normalizeAgentPhase(llm.agent_suggested_phase) ?? mapLlmHintToAgentPhase(llm.current_state);
  const phaseUserMessage =
    userMessage.trim() === "__OPENING__"
      ? "__OPENING__"
      : userMessage;

  const collectionProgress = parseCollectionProgress(llm.collection_progress);
  const isCollectingTurn = currentPhase === "collecting_context";
  const counters = applyCollectingTurnCounters(base, {
    isCollectingTurn,
    collection_progress: collectionProgress,
  });
  const stopLoss = isCollectingTurn
    ? evaluateStopLoss({
        stall_count: counters.stall_count,
        collection_progress: collectionProgress,
        collecting_turn_count: counters.collecting_turn_count,
      })
    : { triggered: false, reason: null };

  const stallOffer = Boolean((llm as { stall_offer?: boolean }).stall_offer);

  const userTurns = countUserTurns(session);
  const substantiveOpeningTurns = countSubstantiveOpeningTurns(session.messages);
  merged = { ...merged, turn_count: userTurns };
  if ((normalizeAgentPhase(base.current_phase) ?? base.current_phase) === "opening") {
    merged = { ...merged, opening_substantive_turns: substantiveOpeningTurns };
  }

  const baseAnalysisReady = Boolean(
    loadedBaseAnalysis != null ||
    merged.has_base_analysis ||
    resolveSessionHasProfile(session),
  );
  const openingProblem =
    llm.problem_summary?.trim() || extractOpeningProblem(session.messages);

  const rawSignals = extractModelTurnSignals({
    response: "",
    understanding_sufficient: llm.understanding_sufficient,
    understanding: llm.understanding,
    base_analysis_ready: baseAnalysisReady,
    substantive_opening_turns: substantiveOpeningTurns,
    opening_problem_statement: openingProblem,
    topic_drift_signal: llm.topic_drift_signal,
    reply_quality: llm.reply_quality,
    question_status: llm.question_status,
    session_action: llm.session_action ?? null,
    agenda_updates: llm.agenda_updates,
    user_confirms_delivery: llm.user_confirms_delivery,
    confirmation_signal: llm.confirmation_signal,
  });

  const focusBeforeCollect =
    currentPhase === "collecting_context"
      ? selectCurrentAgendaFocus(merged.investigation_agenda ?? [])
      : null;

  const pickedOption =
    Boolean(phaseUserMessage.trim()) &&
    userPickedProvidedOption(session, phaseUserMessage);

  const lastAskedForCollect =
    currentPhase === "collecting_context"
      ? lastAssistantContentBeforeLatestUser(session)
      : "";
  const askedRes = focusBeforeCollect
    ? resolveAskedAgendaItem(
        merged.investigation_agenda ?? [],
        lastAskedForCollect,
        focusBeforeCollect,
      )
    : null;
  const coverLabel =
    askedRes?.cover && askedRes.target?.label
      ? askedRes.target.label
      : (focusBeforeCollect?.label ?? null);

  const clampedSignals = clampQuestionSignals(
    rawSignals,
    merged.active_question_state ?? null,
    pickedOption,
    focusBeforeCollect?.label ?? null,
    { userMessage: phaseUserMessage, cover_label: coverLabel },
  );

  console.log("[poju-gate]", {
    phase: merged.current_phase,
    understanding_sufficient: llm.understanding_sufficient,
    understanding_struct_complete: isUnderstandingComplete(merged),
    base_analysis_ready: baseAnalysisReady,
    substantive_opening_turns: substantiveOpeningTurns,
    minimum_interaction_met: isMinimumInteractionGateMet(substantiveOpeningTurns),
    reply_quality: clampedSignals.reply_quality,
    question_status: clampedSignals.question_status,
    session_action: clampedSignals.session_action,
    picked_option: pickedOption,
    ...(askedRes?.off_focus
      ? {
          agenda_ask_off_focus: true,
          agenda_cover_label: coverLabel,
          agenda_cursor_label: focusBeforeCollect?.label ?? null,
        }
      : {}),
  });

  const advance = advanceStateMachine(merged, clampedSignals, phaseUserMessage, {
    asked: askedRes,
  });
  let after = advance.next_agent;
  let resetStallCount = false;

  // 单问题小状态机记忆:同项 round+1 + history + stage 推进;切 focus 整结构重置。
  if (isCollectingTurn && phaseUserMessage.trim() && focusBeforeCollect) {
    const seeded = buildActiveQuestionState(merged, focusBeforeCollect);
    if (seeded) {
      const offFocus = Boolean(askedRes?.off_focus);
      const askedText = lastAskedForCollect || seeded.focus_label;
      const advanced = offFocus
        ? seeded
        : {
            ...seeded,
            round_on_this_item: seeded.round_on_this_item + 1,
            escalation_stage: nextEscalationStage(
              seeded.escalation_stage,
              clampedSignals.question_status,
            ),
            history_on_this_item: [
              ...seeded.history_on_this_item,
              {
                asked: askedText,
                replied: phaseUserMessage,
                status: clampedSignals.question_status,
              },
            ],
          };
      const focusAfter = selectCurrentAgendaFocus(after.investigation_agenda ?? []);
      const qs = clampedSignals.question_status;
      const shouldCapture =
        qs === "satisfied" ||
        (qs == null && clampedSignals.reply_quality === "clear");
      const captureOn = offFocus
        ? askedRes?.capture
          ? askedRes.target
          : null
        : focusBeforeCollect;
      const agendaWithAnswer =
        shouldCapture && captureOn
          ? captureAgendaAnswer(
              after.investigation_agenda ?? [],
              captureOn,
              phaseUserMessage,
            )
          : after.investigation_agenda;
      after = {
        ...after,
        ...(agendaWithAnswer ? { investigation_agenda: agendaWithAnswer } : {}),
        active_question_state: buildActiveQuestionState(
          {
            ...after,
            ...(agendaWithAnswer ? { investigation_agenda: agendaWithAnswer } : {}),
            active_question_state: advanced,
          },
          focusAfter,
        ),
      };
    }
  } else if (
    currentPhase === "opening" &&
    phaseUserMessage.trim() &&
    phaseUserMessage !== "__OPENING__"
  ) {
    // 1阶段:用当前缺失必填项作 question_key(切字段即重置)。
    const missing = getUnderstandingMissingFields(merged);
    const openingKey = missing[0] ?? "opening";
    const prev = merged.active_question_state;
    const seeded =
      prev?.question_key === openingKey
        ? prev
        : {
            question_key: openingKey,
            focus_label: openingKey,
            collection_goal: null as string | null,
            round_on_this_item: 1,
            escalation_stage: 0,
            history_on_this_item: [] as NonNullable<
              typeof prev
            >["history_on_this_item"],
          };
    const lastAsked =
      lastAssistantContentBeforeLatestUser(session) || seeded.focus_label;
    after = {
      ...after,
      active_question_state: {
        ...seeded,
        round_on_this_item: seeded.round_on_this_item + 1,
        escalation_stage: nextEscalationStage(
          seeded.escalation_stage,
          clampedSignals.question_status,
        ),
        history_on_this_item: [
          ...seeded.history_on_this_item,
          {
            asked: lastAsked,
            replied: phaseUserMessage,
            status: clampedSignals.question_status,
          },
        ],
      },
    };
  } else if (currentPhase === "collecting_context" || after.current_phase === "collecting_context") {
    const focusAfter = selectCurrentAgendaFocus(after.investigation_agenda ?? []);
    after = {
      ...after,
      active_question_state: buildActiveQuestionState(after, focusAfter),
    };
  }

  if (advance.next_state === "awaiting_understanding_confirm") {
    after = { ...after, active_question_state: null };
  }

  if (isCollectingTurn && stopLoss.triggered && stallOffer) {
    after = applyPhaseTransition(after, {
      should_transition: true,
      new_phase: "awaiting_confirmation",
      stop_loss_triggered: true,
      stall_offer_pending: true,
      reason: `Stop-loss stall offer: ${stopLoss.reason ?? "triggered"}`,
    });
  } else if (
    currentPhase === "awaiting_confirmation" &&
    base.stall_offer_pending &&
    phaseUserMessage.trim()
  ) {
    const choice = classifyStallOfferReply(phaseUserMessage);
    if (choice === "continue_collecting") {
      resetStallCount = true;
      after = applyPhaseTransition(after, {
        should_transition: true,
        new_phase: "collecting_context",
        reset_stall_count: true,
        clear_stall_offer_pending: true,
        resume_collecting_low_barrier: true,
        reason: "User chose to continue collecting after stall offer",
      });
    } else {
      after = applyPhaseTransition(after, {
        should_transition: true,
        new_phase: "delivered",
        delivery_mode: "degraded",
        clear_stall_offer_pending: true,
        reason:
          choice === "degraded_delivery"
            ? "User chose degraded delivery after stall offer"
            : "Stall offer fallback to degraded delivery",
      });
    }
  } else if (
    currentPhase === "awaiting_confirmation" &&
    !after.stall_offer_pending &&
    (clampedSignals.confirmation_signal === "wants_to_add" || llmPhase === "collecting_context")
  ) {
    after = applyPhaseTransition(after, {
      should_transition: true,
      new_phase: "collecting_context",
      reason: "User wants to add more context",
    });
  } else if (
    currentPhase === "awaiting_confirmation" &&
    !advance.trigger_delivery &&
    !advance.trigger_synthesis &&
    (clampedSignals.confirmation_signal === "confirmed" ||
      llmPhase === "delivered" ||
      clampedSignals.user_confirms_delivery === true)
  ) {
    after = applyPhaseTransition(after, {
      should_transition: true,
      new_phase: "delivered",
      delivery_mode: after.delivery_mode ?? "full",
      reason: "User confirmed, generating delivery",
    });
  }

  if (advance.trigger_breakthrough_core) {
    console.info("[agent] state machine: trigger_breakthrough_core");
  }
  if (advance.trigger_synthesis) {
    console.info("[agent] state machine: trigger_synthesis");
  }
  if (advance.trigger_delivery) {
    console.info("[agent] state machine: trigger_delivery");
  }

  after = {
    ...after,
    stall_count: resetStallCount ? 0 : counters.stall_count,
    collecting_turn_count: counters.collecting_turn_count,
  };
  if (isCollectingTurn && after.resume_collecting_low_barrier) {
    after = { ...after, resume_collecting_low_barrier: false };
  }
  if (stopLoss.triggered && stallOffer) {
    console.info("[agent] Stall offer presented:", stopLoss.reason, {
      stall_count: counters.stall_count,
      collecting_turn_count: counters.collecting_turn_count,
    });
  }
  const nowIso = new Date().toISOString();
  if (llm.contains_delivery) {
    after = {
      ...after,
      main_delivery_at: nowIso,
      main_delivery_data: llm.main_delivery ?? after.main_delivery_data,
    };
  }
  const tokenDelta = typeof llm.tokens_used === "number" ? llm.tokens_used : 0;
  return {
    agent: {
      ...after,
      turn_count: userTurns,
      tokens_used: after.tokens_used + tokenDelta,
    },
    advance,
    clampedSignals,
  };
}

function normalizeNewActions(raw: unknown[] | undefined): POJUAction[] {
  if (!Array.isArray(raw)) return [];
  const now = new Date().toISOString();
  return raw.map((item: unknown) => {
    const a = item as Record<string, unknown>;
    const category = ["traditional", "modern_decisive", "modern_reflective"].includes(String(a?.category))
      ? (a.category as POJUAction["category"])
      : "modern_reflective";
    const timing = ["immediate", "this_week", "this_month", "ongoing"].includes(String(a?.timing))
      ? (a.timing as POJUAction["timing"])
      : "this_week";
    const status = ["pending", "completed", "modified", "skipped"].includes(String(a?.status))
      ? (a.status as POJUAction["status"])
      : "pending";
    return {
      action_id: typeof a?.action_id === "string" && a.action_id ? a.action_id : safeRandomUUID(),
      given_at: typeof a?.given_at === "string" ? a.given_at : now,
      text: String(a?.text ?? "—"),
      title: typeof a?.title === "string" && a.title.trim() ? a.title.trim() : undefined,
      category,
      timing,
      rationale: String(a?.rationale ?? ""),
      status,
    };
  });
}

/**
 * Step 3 dynamic agent skeleton:
 * - appends user message
 * - prepares profile context
 * - calls /api/poju/chat (Gemini via server, same models as Glyph oracle full-reading)
 * - appends assistant message
 */
export async function handleUserMessage(input: HandleInput): Promise<POJUSessionState> {
  return runAgentTurn(input, { kind: "user" });
}

/** Apply a real action update as a user operation, with a normal user-role audit turn. */
export async function handleUserActionUpdate(input: ActionUpdateInput): Promise<POJUSessionState> {
  if (!input.session || typeof input.session !== "object" || !Array.isArray(input.session.actions)) {
    throw new Error("invalid_session");
  }
  const terminalReason = getLocalIntakeTerminalReason(input.session);
  if (terminalReason) return appendIntakeRejection(input.session, terminalReason);
  const validStatuses = new Set<POJUAction["status"]>(["pending", "completed", "modified", "skipped"]);
  const action = input.session.actions.find((item) => item.action_id === input.action_id);
  if (!action || !validStatuses.has(input.status)) {
    return appendIntakeRejection(input.session, "invalid_action_update");
  }
  const feedback = typeof input.feedback === "string" ? input.feedback.trim().slice(0, 2000) : "";
  const userMessage = [
    `我将行动「${action.text}」的状态更新为「${input.status}」。`,
    feedback ? `补充反馈：${feedback}` : "",
  ].filter(Boolean).join("\n");
  return runAgentTurn({ ...input, userMessage }, {
    kind: "action_update",
    action_id: action.action_id,
    status: input.status,
    feedback: feedback || undefined,
  });
}

function appendIntakeRejection(
  session: POJUSessionState,
  reason: NonNullable<POJUMessage["meta"]>["di2_input_rejection"],
): POJUSessionState {
  return {
    ...session,
    messages: [...(Array.isArray(session.messages) ? session.messages : []), {
      role: "assistant",
      content: "This operation is not valid for the current session.",
      timestamp: new Date().toISOString(),
      meta: {
        di2_input_rejection: reason,
        conversation_provenance: provenanceForKind("system_status"),
      },
    }],
  };
}

async function runAgentTurn(input: HandleInput, internalTurn: InternalTurn): Promise<POJUSessionState> {
  const { session: sessionIn, locale, userAlreadyAppended, signal, attachment } = input;
  const userMessage = input.userMessage;
  if (!sessionIn || typeof sessionIn !== "object" || typeof sessionIn.session_id !== "string" || !Array.isArray(sessionIn.messages)) {
    throw new Error("invalid_session");
  }
  if (internalTurn.kind === "user" && (typeof userMessage !== "string" || !userMessage.trim())) {
    return sessionIn;
  }
  const terminalReason = getLocalIntakeTerminalReason(sessionIn);
  if (terminalReason) {
    const messages = [...sessionIn.messages, {
      role: "assistant" as const,
      content: terminalReason === "context_frozen"
        ? "This decision context is frozen. Start a new decision session to add information."
        : terminalReason === "session_expiry_invalid"
          ? "This session has an invalid expiration time. Start a new session to continue."
          : "This session has expired. Start a new session to continue.",
      timestamp: new Date().toISOString(),
      meta: {
        di2_input_rejection: terminalReason,
        conversation_provenance: provenanceForKind("system_status"),
      },
    }];
    return { ...sessionIn, messages };
  }
  if (internalTurn.kind === "user" && (userMessage.startsWith("[SYSTEM:") || userMessage.trim() === "__OPENING__")) {
    return handleRuleRejection(sessionIn, userMessage, "jailbreak", locale);
  }
  if (internalTurn.kind === "action_update" && !sessionIn.actions.some((a) => a.action_id === internalTurn.action_id)) {
    return appendIntakeRejection(sessionIn, "invalid_action_update");
  }
  // A frozen DI2 Session is immutable input state. Report recovery is handled by
  // the report client/status APIs; feeding another chat turn cannot reopen intake.
  const session = ensureSessionCycles(sessionIn);
  const isOpeningSignal = false;

  const externalHandoffPending = findPendingToolInjection(session);
  const injectionPrep = prepareToolInjectionTurn(session, {
    skipWhenSystemTurn: false,
  });
  let sessionBase = injectionPrep.session;
  const services = input.interviewServices ?? input.__testOnlyM1Hooks;
  const reviewProposal: ReviewProposal = services?.lightInterviewPrimaryE1?.reviewProposal ?? {};
  const interviewDeps = services?.lightInterviewPrimaryE1?.modelLed
    ? {...services, lightInterviewPrimaryE1:{...services.lightInterviewPrimaryE1, reviewProposal}}
    : services;
  const modelInterview = !!interviewDeps?.lightInterviewPrimaryE1?.modelLed;
  const candidateComplete = lightInterviewCompleteCandidate(interviewDeps);
  const finalizeFailedTurn = async (args: Parameters<typeof finalizeCollectingAssistantTurn>[0]) => {
    const failed = await finalizeCollectingAssistantTurn(args);
    return candidateComplete ? stampDecisionUnderstandingBoxOnLastUser(failed, true) : failed;
  };
  const detectedStop = candidateComplete ? await inspectCandidateInboundStop(sessionBase) : null;
  // Required roles can be filled while an applicable conditional question
  // is still open. Only a committed review owns the post-summary path.
  const candidateInboundStop = (detectedStop === "ready_for_review" || detectedStop==="budget_exhausted") && modelInterview &&
    !interviewDeps?.lightInterviewReviewUpdate?.currentCommittedSession() ? null : detectedStop;

  // Gate free-text = revise in the input (no「补充并修正」chip). Flip phase first so
  // Opening/collecting absorb the content — never re-run an identical gate summary.
  // After this turn merges updates, force back to the understanding gate when fields
  // are still complete (model often just says「好」with sufficient=false).
  let revisingUnderstandingGate = false;
  if (userMessage.trim() && !candidateInboundStop) {
    const phase0 =
      normalizeAgentPhase(sessionBase.agent_v2?.current_phase) ??
      sessionBase.agent_v2?.current_phase;
    const gateLang = resolvePivotSessionLang(sessionBase, locale);
    if (phase0 === "awaiting_understanding_confirm") {
      const { understandingGateConfirmButtonLabel } = await import(
        "@/lib/poju/understanding-gate-reply"
      );
      if (userMessage.trim() !== understandingGateConfirmButtonLabel(gateLang)) {
        sessionBase = applyUnderstandingGateSupplement(sessionBase);
        revisingUnderstandingGate = true;
      }
    } else if (
      phase0 === "awaiting_confirmation" &&
      !sessionBase.agent_v2?.stall_offer_pending
    ) {
      const { deliveryConfirmButtonLabel } = await import(
        "@/lib/poju/delivery-confirm-reply"
      );
      if (userMessage.trim() !== deliveryConfirmButtonLabel(gateLang)) {
        const { applyDeliveryConfirmationSupplement } = await import(
          "@/lib/poju/phases/delivery/control"
        );
        sessionBase = applyDeliveryConfirmationSupplement(sessionBase, gateLang, {
          silent: true,
        });
      }
    }
  }

  if (!userAlreadyAppended) {
    const ruleCheck = checkRuleViolation(userMessage, sessionBase);
    if (ruleCheck.violated && ruleCheck.type) {
      return handleRuleRejection(sessionBase, userMessage, ruleCheck.type, locale);
    }
  }

  let actionUpdateSession = sessionBase;
  let actionUpdateFromStatus: POJUAction["status"] | undefined;
  if (internalTurn.kind === "action_update") {
    const prior = sessionBase.actions.find((a) => a.action_id === internalTurn.action_id)!;
    actionUpdateFromStatus = prior.status;
    actionUpdateSession = {
      ...sessionBase,
      actions: sessionBase.actions.map((action) => action.action_id === prior.action_id
        ? { ...action, status: internalTurn.status, user_feedback: internalTurn.feedback ?? action.user_feedback, updated_at: new Date().toISOString() }
        : action),
    };
    sessionBase = actionUpdateSession;
  }

  const newUserMessage: POJUMessage = {
    role: "user",
    content: userMessage,
    timestamp: new Date().toISOString(),
    client_id: safeRandomUUID(),
    meta: {
      conversation_provenance: provenanceForKind("user_authored"),
      ...(internalTurn.kind === "action_update"
        ? {
            action_status_update: {
              action_id: internalTurn.action_id,
              from_status: actionUpdateFromStatus,
              to_status: internalTurn.status,
              feedback: internalTurn.feedback ?? null,
            },
          }
        : {}),
    },
  };

  let messagesWithUser: POJUMessage[];
  if (isOpeningSignal) {
    messagesWithUser = sessionBase.messages;
  } else if (userAlreadyAppended) {
    const last = sessionBase.messages[sessionBase.messages.length - 1];
    if (last?.role === "user" && last.content.trim() === userMessage.trim()) {
      messagesWithUser = sessionBase.messages;
    } else {
      messagesWithUser = [...sessionBase.messages, newUserMessage];
    }
  } else {
    messagesWithUser = [...sessionBase.messages, newUserMessage];
  }
  let sessionForLlm = withSessionProfileFlags({ ...session, messages: messagesWithUser });
  if (isOpeningSignal) {
    sessionForLlm = {
      ...sessionForLlm,
      messages: [
        ...messagesWithUser,
        { role: "user", content: "__OPENING__", timestamp: new Date().toISOString() },
      ],
    };
  }

  const uiLocale = parseAppLocale(locale);
  const langSwitch = classifyLanguageSwitchRequest(
    isOpeningSignal ? undefined : userMessage,
  );

  // Out-of-range language request: fixed notice, keep website language, skip LLM.
  if (langSwitch.kind === "unsupported") {
    const notice: POJUMessage = {
      role: "assistant",
      content: pivotChatCopy(uiLocale).unsupported_language_notice,
      timestamp: new Date().toISOString(),
      client_id: safeRandomUUID(),
      meta: { kind: "unsupported_language_notice" },
    };
    return withSessionProfileFlags({
      ...sessionBase,
      messages: [...messagesWithUser, notice],
      locked_output_locale: uiLocale,
      last_interaction_at: notice.timestamp,
    });
  }

  // Output ≡ website language. Supported switch is applied by the client via site locale change first.
  const { outputLocale: sessionOutputLocale, nextLocked } = nextLockedOutputLocale({
    locked: sessionBase.locked_output_locale,
    userInput: userMessage,
    uiLocale,
    messages: messagesWithUser,
    original_question: sessionBase.original_question,
  });
  const persistLocked = nextLocked;

  sessionForLlm = {
    ...sessionForLlm,
    locked_output_locale: persistLocked,
  };

  let workingSession = sessionBase;

  let profile: import("@/lib/profile/types").UserProfile | null = null;
  let base_analysis: unknown | null = null;
  if (input.server_invoke) {
    profile = input.server_invoke.profile ?? null;
    base_analysis = input.server_invoke.base_analysis ?? null;
  } else {
    const bundle = await loadSessionProfileBundle(sessionForLlm);
    profile = bundle.profile;
    base_analysis = bundle.base_analysis;
    if (bundle.resolved_profile_id) {
      sessionForLlm = withSessionProfileFlags(sessionForLlm, {
        selected_stored_profile_id: bundle.resolved_profile_id,
      });
      workingSession = withSessionProfileFlags(workingSession, {
        selected_stored_profile_id: bundle.resolved_profile_id,
      });
    }
  }
  // DI2 personalization: Understanding model reads Session.matrix_payload.
  // Authoritative chat may supply UserProfile without a matrix — attach local
  // authority chart here so every M1 turn can see full ProfileStructured.
  {
    const { ensureMatrixPayloadOnSession } = await import(
      "@/lib/poju/decision-intake/personal-profile-context"
    );
    sessionForLlm = ensureMatrixPayloadOnSession(
      sessionForLlm,
      profile,
      sessionOutputLocale,
    );
    workingSession = ensureMatrixPayloadOnSession(
      workingSession,
      profile,
      sessionOutputLocale,
    );
  }
  logBaseAnalysisPayload(
    input.server_invoke ? "server_invoke:before-llm" : "callLLMViaAPI:before-fetch",
    base_analysis,
    {
      session_id: sessionForLlm.session_id,
      has_profile: resolveSessionHasProfile(sessionForLlm),
    },
  );

  let archive_data: import("@/lib/archive/archive-service").POJUActionRecommendationsData | null = null;
  if (!input.server_invoke && sessionForLlm.main_delivery_done && sessionForLlm.session_id) {
    const { loadArchiveDataForSession } = await import("@/lib/archive/archive-service");
    archive_data = await loadArchiveDataForSession(sessionForLlm.session_id);
  }


  // E3-A: request-scoped complete light-interview candidate isolates post-stop
  // text before old confirm labels, freeze, or supplement. Default path unchanged.
  // E3-B1: a complete injected review-update dependency may apply a real
  // supplement/correction against the held D2 instance.
  if (candidateInboundStop && !isOpeningSignal && Boolean(userMessage.trim())) {
    const reviewUpdate = interviewDeps?.lightInterviewReviewUpdate;
    const lastUser = [...messagesWithUser]
      .reverse()
      .find((row) => row.role === "user" && !row.is_rejected);
    const sourceTurnId = lastUser?.client_id?.trim() ?? "";
    if (
      reviewUpdate &&
      lightInterviewCompleteCandidate(interviewDeps) &&
      (reviewUpdate.hasAcceptedSummary() ||
        Boolean(reviewUpdate.currentCommittedSession())) &&
      sourceTurnId
    ) {
      const inbound: POJUSessionState = {
        ...sessionBase,
        messages: messagesWithUser,
      };
      let updateResult: Awaited<
        ReturnType<LightInterviewReviewUpdateHook["runPostStopUpdate"]>
      > | null = null;
      try {
        updateResult = await reviewUpdate.runPostStopUpdate({
          inbound,
          statement: userMessage,
          source_turn_id: sourceTurnId,
          locale:
            sessionBase.locked_output_locale ||
            sessionForLlm.locked_output_locale ||
            locale ||
            "en",
          lunaCaller: interviewDeps!.lightInterviewPrimaryE1!.lunaCaller,
          signal,
          authority: input.__authoritativeLocalPrivateTurn,
        });
      } catch (err) {
        if (
          isLightInterviewReviewUpdateBusyError(err) ||
          isLightInterviewReviewUpdateUntrustedError(err)
        ) {
          throw err;
        }
        reviewUpdate.discardStaging();
        updateResult = null;
      }
      if (signal?.aborted) {
        reviewUpdate.discardStaging();
        throw Object.assign(new Error("aborted"), { name: "AbortError" });
      }
      if (updateResult?.ok && updateResult.status === "review_ready" && updateResult.display) {
        const nowReady = new Date().toISOString();
        const summaryAssistant: POJUMessage = {
          role: "assistant",
          content: updateResult.display,
          timestamp: nowReady,
          client_id: safeRandomUUID(),
          meta: {
            conversation_provenance: provenanceForKind("system_status"),
          },
        };
        const finalizedSummary = await finalizeCollectingAssistantTurn({
          session: withSessionProfileFlags({
            ...updateResult.session,
            messages: [...messagesWithUser, summaryAssistant],
            agent_v2: {
              ...ensureAgentV2(updateResult.session),
              current_phase: "collecting_context",
              stall_offer_pending: false,
            },
            last_interaction_at: nowReady,
          }),
          session_id: sessionForLlm.session_id,
          authorized_ask_displayed: false,
          natural_reply_displayed: true,
          mark_audit_sent: false,
          attempt_server_sign: Boolean(input.server_invoke),
          sign: input.__testOnlyCollectingFinalizeSign,
        });
        const stampedSummary = stampDecisionUnderstandingBoxOnLastUser(finalizedSummary);
        const bindSummary = sessionForAuthoritativeReceiptBind(
          stampedSummary,
          input.__authoritativeLocalPrivateTurn,
        );
        if (bindSummary) {
          await reviewUpdate.holdDisplayedSummary(bindSummary);
        }
        return stampedSummary;
      }
      if (updateResult?.ok && updateResult.status === "needs_clarification") {
        const sendPlan = resolveFinalReviewClarificationSendPlan({
          session: updateResult.session,
          source_turn_id: sourceTurnId,
          statement: userMessage.trim(),
        });
        let clarificationSession = updateResult.session;
        let sentPlan: AdaptiveQuestionPlan | null = null;
        if (
          sendPlan &&
          updateResult.display.trim() === sendPlan.question_text.trim()
        ) {
          const attempted = await attachFinalReviewClarificationSend({
            session: updateResult.session,
            plan: sendPlan,
            turnId: sourceTurnId,
            localPrivate: Boolean(input.__authoritativeLocalPrivateTurn),
          });
          clarificationSession = attempted.session;
          if (attempted.sent) sentPlan = sendPlan;
        }
        if (signal?.aborted) {
          reviewUpdate.discardStaging();
          throw Object.assign(new Error("aborted"), { name: "AbortError" });
        }
        // Retain the last signed assessment, but not the action, while this
        // edit is being clarified. Resolution must pass coverage again.
        if (clarificationSession.decision_understanding && sessionBase.decision_understanding?.review_decision) {
          clarificationSession.decision_understanding.review_decision = sessionBase.decision_understanding.review_decision;
          clarificationSession.decision_understanding.current_intake_layer = "report_details";
        }
        const nowClarify = new Date().toISOString();
        const controls = sentPlan && sentAnswerControls(clarificationSession,sentPlan.plan_id);
        const clarifyAssistant: POJUMessage = {
          ...(controls ? {options:controls.options} : {}),
          role: "assistant",
          content: sentPlan
            ? sentPlan.question_text
            : "Input kept. This review step does not confirm, freeze, or start a report.",
          timestamp: nowClarify,
          client_id: safeRandomUUID(),
          meta: sentPlan
            ? {
                conversation_provenance: provenanceForKind(
                  "assistant_formal_question",
                ),
              }
            : {
                conversation_provenance: provenanceForKind("system_status"),
                m1_fail_closed: true,
              },
        };
        const finalizedClarify = await finalizeCollectingAssistantTurn({
          session: withSessionProfileFlags({
            ...clarificationSession,
            messages: [...messagesWithUser, clarifyAssistant],
            agent_v2: {
              ...ensureAgentV2(clarificationSession),
              current_phase: "collecting_context",
              stall_offer_pending: false,
            },
            last_interaction_at: nowClarify,
          }),
          session_id: sessionForLlm.session_id,
          authorized_ask_displayed: Boolean(sentPlan),
          authorized_ask_plan_id: sentPlan?.plan_id ?? null,
          natural_reply_displayed: false,
          mark_audit_sent: Boolean(sentPlan),
          attempt_server_sign: Boolean(input.server_invoke),
          sign: input.__testOnlyCollectingFinalizeSign,
        });
        const bindClarify = sessionForAuthoritativeReceiptBind(
          finalizedClarify,
          input.__authoritativeLocalPrivateTurn,
        );
        if (bindClarify) {
          await reviewUpdate.holdDisplayedSummary(bindClarify);
        }
        return finalizedClarify;
      }
      if (
        updateResult?.ok &&
        (updateResult.status === "collecting" ||
          updateResult.status === "special_flow")
      ) {
        const nowHold = new Date().toISOString();
        const holdAssistant: POJUMessage = {
          role: "assistant",
          content:
            "Input kept. This review step does not confirm, freeze, or start a report.",
          timestamp: nowHold,
          client_id: safeRandomUUID(),
          meta: {
            conversation_provenance: provenanceForKind("system_status"),
            m1_fail_closed: true,
          },
        };
        const finalizedHold = await finalizeCollectingAssistantTurn({
          session: withSessionProfileFlags({
            ...updateResult.session,
            messages: [...messagesWithUser, holdAssistant],
            agent_v2: {
              ...ensureAgentV2(updateResult.session),
              current_phase: "collecting_context",
              stall_offer_pending: false,
            },
            last_interaction_at: nowHold,
          }),
          session_id: sessionForLlm.session_id,
          authorized_ask_displayed: false,
          natural_reply_displayed: false,
          mark_audit_sent: false,
          attempt_server_sign: Boolean(input.server_invoke),
          sign: input.__testOnlyCollectingFinalizeSign,
        });
        const bindHold = sessionForAuthoritativeReceiptBind(
          finalizedHold,
          input.__authoritativeLocalPrivateTurn,
        );
        if (bindHold) {
          await reviewUpdate.holdDisplayedSummary(bindHold);
        }
        return finalizedHold;
      }
      const failClosedBase = updateResult?.session ?? sessionBase;
      const failClosedMessages = updateResult?.session?.messages ?? messagesWithUser;
      const finalizedFailClosed = await finalizeCollectingAssistantTurn({
        session: reviewUpdateFailClosedSession({
          sessionBase: failClosedBase,
          messagesWithUser: failClosedMessages,
        }),
        session_id: sessionForLlm.session_id,
        authorized_ask_displayed: false,
        natural_reply_displayed: false,
        mark_audit_sent: false,
        attempt_server_sign: Boolean(input.server_invoke),
        sign: input.__testOnlyCollectingFinalizeSign,
      });
      const bindFailClosed = sessionForAuthoritativeReceiptBind(
        finalizedFailClosed,
        input.__authoritativeLocalPrivateTurn,
      );
      if (bindFailClosed) {
        await reviewUpdate.holdDisplayedSummary(bindFailClosed);
      }
      return finalizedFailClosed;
    }
    const nowBoundary = new Date().toISOString();
    const boundaryText =
      "Input kept. This review step does not confirm, freeze, or start a report.";
    const boundaryAssistant: POJUMessage = {
      role: "assistant",
      content: boundaryText,
      timestamp: nowBoundary,
      client_id: safeRandomUUID(),
      meta: {
        conversation_provenance: provenanceForKind("system_status"),
        m1_fail_closed: true,
      },
    };
    return finalizeCollectingAssistantTurn({
      session: withSessionProfileFlags({
        ...sessionBase,
        messages: [...messagesWithUser, boundaryAssistant],
        agent_v2: {
          ...ensureAgentV2(sessionBase),
          current_phase: "collecting_context",
          stall_offer_pending: false,
        },
        last_interaction_at: nowBoundary,
      }),
      session_id: sessionForLlm.session_id,
      authorized_ask_displayed: false,
      natural_reply_displayed: false,
      mark_audit_sent: false,
      attempt_server_sign: Boolean(input.server_invoke),
      sign: input.__testOnlyCollectingFinalizeSign,
    });
  }

  // M2.1 — Readiness confirm → Freeze (before adaptive ask / LLM).
  // When Understanding already stopped asking, user confirm promotes facts legally,
  // reaggregates DIRs, and freezes via sufficiency wire. No fake DIR known.
  {
    const confirmEligible =
      !candidateComplete &&
      !isOpeningSignal &&
      Boolean(userMessage.trim()) &&
      sessionEligibleForFinalConfirm(sessionForLlm, userMessage);
    if (confirmEligible) {
      const lastUser = [...messagesWithUser]
        .reverse()
        .find((m) => m.role === "user" && !m.is_rejected);
      const turnId = lastUser?.client_id?.trim();
      if (turnId) {
        const nowConfirm = new Date().toISOString();
        const confirmResult = await confirmUnderstandingAndFreeze({
          session: sessionForLlm,
          statement: userMessage,
          confirmation_turn_id: turnId,
          now: nowConfirm,
        });
        if (confirmResult.outcome === "add_more") {
          sessionForLlm = {
            ...confirmResult.session,
            messages: messagesWithUser,
          };
          // Fall through to M1 adaptive ask with collecting_context restored.
        } else if (confirmResult.outcome === "frozen") {
          const okText =
            "【已冻结】决策上下文已确认并冻结。正式报告将基于本次冻结版本生成。";
          const assistantMessage: POJUMessage = {
            role: "assistant",
            content: okText,
            timestamp: nowConfirm,
            client_id: safeRandomUUID(),
            meta: {
              m21_confirm_freeze: true,
              m21_outcome: confirmResult.outcome,
              m21_promoted_facts: confirmResult.promoted_fact_ids.length,
              context_id: confirmResult.session.decision_context?.context_id ?? null,
              context_version: confirmResult.session.decision_context?.version ?? null,
              content_hash: confirmResult.session.decision_context?.content_hash ?? null,
            },
          };
          return withSessionProfileFlags({
            ...confirmResult.session,
            messages: [...messagesWithUser, assistantMessage],
            last_interaction_at: nowConfirm,
          });
        } else if (
          confirmResult.outcome === "not_sufficient_after_confirm" ||
          confirmResult.outcome === "promote_failed" ||
          confirmResult.outcome === "persist_failed" ||
          confirmResult.outcome === "freeze_failed"
        ) {
          const failText =
            confirmResult.outcome === "not_sufficient_after_confirm"
              ? "【确认未通过充分性】已记录你的确认，但关键信息仍不足，无法冻结。请继续补充。"
              : "【系统】确认/冻结失败，未绕过充分性门禁。请稍后重试或继续补充关键信息。";
          const assistantMessage: POJUMessage = {
            role: "assistant",
            content: failText,
            timestamp: nowConfirm,
            client_id: safeRandomUUID(),
            meta: {
              m21_confirm_freeze: true,
              m21_outcome: confirmResult.outcome,
              m21_error: confirmResult.error ?? null,
            },
          };
          return withSessionProfileFlags({
            ...confirmResult.session,
            messages: [...messagesWithUser, assistantMessage],
            last_interaction_at: nowConfirm,
          });
        }
        // not_ready / not_confirm_text → fall through
      }
    }
    // DI2: any non-confirm turn at the final-understanding gate is a supplement.
    // Restore collecting_context and fall through to the existing Adaptive Question Engine.
    if (
      !candidateComplete &&
      !isOpeningSignal &&
      Boolean(userMessage.trim()) &&
      isDi2FinalUnderstandingSupplementTurn(sessionForLlm, userMessage)
    ) {
      const supplementAgent = sessionForLlm.agent_v2;
      sessionForLlm = {
        ...sessionForLlm,
        messages: messagesWithUser,
        agent_v2: supplementAgent
          ? {
              ...supplementAgent,
              current_phase: "collecting_context",
              stall_offer_pending: false,
            }
          : supplementAgent,
      };
    }
  }

  // M1-R — Adaptive Question Loop BEFORE assistant generation.
  // Fresh session: bootstrap DC + Blueprint + first adaptive Q (not old free ask).
  // Later turns: Answer → Interpretation → DC → Understanding → Plan → authorized Q.
  // Plan must drive the question the user sees. DC persist failure is FAIL-CLOSED.
  let m1CollectingTurn: Awaited<ReturnType<typeof runCollectingDcTurn>> | null = null;
  {
    const phaseBeforeLlm =
      normalizeAgentPhase(ensureAgentV2(sessionForLlm).current_phase) ??
      ensureAgentV2(sessionForLlm).current_phase;
    const hasDraftDc =
      sessionForLlm.decision_context?.status === "draft" ||
      sessionForLlm.decision_context?.status === "final";
    // Brand-new sessions start in opening with no DC. M1-R allows bootstrap from
    // opening OR collecting when the user submitted a real decision statement.
    const m1EligiblePhase =
      phaseBeforeLlm === "collecting_context" ||
      phaseBeforeLlm === "opening" ||
      (!hasDraftDc &&
        phaseBeforeLlm !== "awaiting_understanding_confirm" &&
        phaseBeforeLlm !== "awaiting_confirmation" &&
        phaseBeforeLlm !== "delivered" &&
        phaseBeforeLlm !== "tracking");
    const m1UserTurn =
      m1EligiblePhase &&
      !isOpeningSignal &&
      Boolean(userMessage.trim()) &&
      (hasDraftDc || phaseBeforeLlm === "opening" || phaseBeforeLlm === "collecting_context" || !sessionForLlm.agent_v2);
    if (m1UserTurn) {
      const lastUser = [...messagesWithUser]
        .reverse()
        .find((m) => m.role === "user" && !m.is_rejected);
      const turnId = lastUser?.client_id?.trim();
      const statement = (userMessage.trim() === "__OPENING__" ? "" : userMessage).trim();
      if (turnId && statement) {
        const nowPre = new Date().toISOString();
        m1CollectingTurn =
          input.__testOnlyCollectingDcTurn ??
          (await runM1ProductionPreLlmTurn(sessionForLlm, {
            statement,
            source_turn_id: turnId,
            now: nowPre,
            test_hooks: interviewDeps,
            locale: sessionOutputLocale,
            signal,
          }));
        if (
          m1CollectingTurn.outcome === "answer_interpretation_failed" ||
          m1CollectingTurn.outcome === "answer_interpretation_invalid_schema"
        ) {
          const failLocale =
            m1CollectingTurn.session.locked_output_locale ||
            sessionForLlm.locked_output_locale ||
            sessionOutputLocale ||
            "zh";
          const failText = pivotChatCopy(failLocale).answer_interpretation_failed;
          const failAssistant: POJUMessage = {
            role: "assistant",
            content: failText,
            timestamp: nowPre,
            client_id: safeRandomUUID(),
            meta: {
              m1_fail_closed: true,
              m1_outcome: m1CollectingTurn.outcome,
              m1_ask_error: m1CollectingTurn.ask_error ?? null,
            },
          };
          console.error(
            "[agent] M1 Answer Interpretation FAIL-CLOSED (no free-ask fallback)",
            m1CollectingTurn.outcome,
            m1CollectingTurn.ask_error,
          );
          return finalizeFailedTurn({
            session: withSessionProfileFlags({
              ...sessionForLlm,
              ...m1AuditFields(m1CollectingTurn.session, sessionForLlm),
              messages: [...messagesWithUser, failAssistant],
              last_interaction_at: nowPre,
            }),
            session_id: sessionForLlm.session_id,
            authorized_ask_displayed: false,
            natural_reply_displayed: false,
            primary_partial: m1CollectingTurn.primary_partial ?? null,
            formal_ask_audit: m1CollectingTurn.formal_ask_audit ?? null,
            mark_audit_sent: false,
            attempt_server_sign: Boolean(input.server_invoke),
            sign: input.__testOnlyCollectingFinalizeSign,
          });
        }
        if (
          m1CollectingTurn.outcome === "persist_failed" ||
          m1CollectingTurn.outcome === "persist_threw"
        ) {
          // FAIL-CLOSED: never silently fall back to old free-form questioning.
          const failLocale =
            m1CollectingTurn.session.locked_output_locale ||
            sessionForLlm.locked_output_locale ||
            sessionOutputLocale ||
            "zh";
          const failText = pivotChatCopy(failLocale).persist_failed;
          const failAssistant: POJUMessage = {
            role: "assistant",
            content: failText,
            timestamp: nowPre,
            client_id: safeRandomUUID(),
            meta: {
              m1_fail_closed: true,
              m1_outcome: m1CollectingTurn.outcome,
              m1_persist_error: m1CollectingTurn.persist_error ?? null,
            },
          };
          console.error(
            "[agent] M1 DC persist FAIL-CLOSED (no free-ask fallback)",
            m1CollectingTurn.outcome,
            m1CollectingTurn.persist_error,
          );
          return finalizeFailedTurn({
            session: withSessionProfileFlags({
              ...sessionForLlm,
              ...m1AuditFields(m1CollectingTurn.session, sessionForLlm),
              messages: [...messagesWithUser, failAssistant],
              last_interaction_at: nowPre,
            }),
            session_id: sessionForLlm.session_id,
            authorized_ask_displayed: false,
            natural_reply_displayed: false,
            primary_partial: m1CollectingTurn.primary_partial ?? null,
            formal_ask_audit: m1CollectingTurn.formal_ask_audit ?? null,
            mark_audit_sent: false,
            attempt_server_sign: Boolean(input.server_invoke),
            sign: input.__testOnlyCollectingFinalizeSign,
          });
        }
        // M2.3-R2-FU3: also fail-closed when Understanding could not be built
        // (ask_error carries understanding_exception / planner_exception) or when
        // readiness cannot be computed (understanding==null) with no authorized Q.
        const m1NaturalReply =
          m1CollectingTurn.model_response_text?.trim() || "";
        const m1UnderstandingFailClosed =
          !m1CollectingTurn.authorized_question &&
          !m1NaturalReply &&
          (
            m1CollectingTurn.outcome === "planner_blocked" ||
            m1CollectingTurn.outcome === "understanding_model_failed" ||
            Boolean(m1CollectingTurn.ask_error?.includes("understanding_exception")) ||
            Boolean(m1CollectingTurn.ask_error?.includes("planner_exception")) ||
            Boolean(m1CollectingTurn.ask_error?.includes("understanding_model_failed")) ||
            (
              m1CollectingTurn.understanding == null &&
              Boolean(m1CollectingTurn.session.decision_blueprint)
            )
          );
        if (m1UnderstandingFailClosed) {
          // M2.3-R2-FU / FU3: open P0/P1 or Understanding failure -- no confirm, no free-form ask.
          // DI21-G: only when no independently validated natural reply exists.
          const blockReason =
            m1CollectingTurn.ask_error?.trim() ||
            "planner_blocked_open_p0_p1";
          // Natural-language only in the bubble; keep codes in meta/logs.
          const failLocale =
            m1CollectingTurn.session.locked_output_locale ||
            sessionForLlm.locked_output_locale ||
            "zh";
          const failCopy = pivotChatCopy(failLocale);
          const blockText =
            m1CollectingTurn.outcome === "understanding_model_failed" ||
            Boolean(m1CollectingTurn.ask_error?.includes("understanding_model_failed"))
              ? failCopy.understanding_model_failed
              : failCopy.planner_blocked_no_ask;
          const blockedSession: POJUSessionState = {
            ...m1CollectingTurn.session,
            messages: messagesWithUser,
            agent_v2: {
              ...(m1CollectingTurn.session.agent_v2 ??
                ensureAgentV2(sessionForLlm)),
              current_phase: "collecting_context",
              stall_offer_pending: false,
            },
          };
          const blockAssistant: POJUMessage = {
            role: "assistant",
            content: blockText,
            timestamp: nowPre,
            client_id: safeRandomUUID(),
            meta: {
              m1_planner_blocked: true,
              m1_outcome:
                m1CollectingTurn.outcome === "understanding_model_failed"
                  ? ("understanding_model_failed" as const)
                  : ("planner_blocked" as const),
              m1_ask_error: blockReason,
              conversation_provenance: provenanceForKind("system_status"),
              di2_authorized_ask_displayed: false,
              di2_natural_reply_displayed: false,
              ...(m1CollectingTurn.formal_ask_audit
                ? { di2_formal_ask_audit: m1CollectingTurn.formal_ask_audit }
                : {}),
              ...(m1CollectingTurn.primary_partial
                ? { di2_primary_partial: m1CollectingTurn.primary_partial }
                : {}),
              ...(m1CollectingTurn.understanding_model_status
                ? {
                    di2_understanding_model_status:
                      m1CollectingTurn.understanding_model_status,
                  }
                : m1CollectingTurn.outcome === "understanding_model_failed"
                  ? { di2_understanding_model_status: "model_failed" as const }
                  : {}),
            },
          };
          console.warn(
            "[agent] M1 planner_blocked (nonterminal; no confirm / no free-ask)",
            blockReason,
          );
          return finalizeFailedTurn({
            session: withSessionProfileFlags({
              ...blockedSession,
              messages: [...messagesWithUser, blockAssistant],
              last_interaction_at: nowPre,
              decision_context:
                m1CollectingTurn.session.decision_context ??
                blockedSession.decision_context,
              decision_blueprint:
                m1CollectingTurn.session.decision_blueprint ??
                blockedSession.decision_blueprint,
              decision_understanding:
                m1CollectingTurn.session.decision_understanding ??
                blockedSession.decision_understanding,
              adaptive_ask_plan: null,
              intake_ask_plan:
                m1CollectingTurn.session.intake_ask_plan ??
                blockedSession.intake_ask_plan,
              pending_answer_resolution:
                m1CollectingTurn.session.pending_answer_resolution !== undefined
                  ? m1CollectingTurn.session.pending_answer_resolution
                  : blockedSession.pending_answer_resolution,
              pending_intake_control:
                m1CollectingTurn.session.pending_intake_control !== undefined
                  ? m1CollectingTurn.session.pending_intake_control
                  : blockedSession.pending_intake_control,
              ...m1AuditFields(m1CollectingTurn.session, blockedSession),
            }),
            session_id: sessionForLlm.session_id,
            authorized_ask_displayed: false,
            natural_reply_displayed: false,
            primary_partial: m1CollectingTurn.primary_partial ?? null,
            formal_ask_audit: m1CollectingTurn.formal_ask_audit ?? null,
            mark_audit_sent: false,
            attempt_server_sign: Boolean(input.server_invoke),
            sign: input.__testOnlyCollectingFinalizeSign,
          });
        }
        // Every M1 answer turn ends in an authorized question, a readiness stop,
        // or an independently validated Primary natural reply (DI21-G). Anything
        // else fails closed instead of falling back to free asking.
        const injectedNoDcOpeningProtection =
          Boolean(interviewDeps?.lightInterviewPrimaryE1) &&
          !hasDraftDc &&
          isIntakeProtectionOutcome(m1CollectingTurn.outcome);
        if (
          !injectedNoDcOpeningProtection &&
          !m1CollectingTurn.authorized_question &&
          m1CollectingTurn.understanding?.readiness.can_ask !== false &&
          !m1CollectingTurn.model_response_text?.trim()
        ) {
          const noPlanReason =
            m1CollectingTurn.ask_error?.trim() ||
            m1CollectingTurn.persist_error?.trim() ||
            m1CollectingTurn.outcome;
          const noPlanLocale =
            m1CollectingTurn.session.locked_output_locale ||
            sessionForLlm.locked_output_locale ||
            "zh";
          const noPlanAssistant: POJUMessage = {
            role: "assistant",
            content: pivotChatCopy(noPlanLocale).planner_blocked_no_ask,
            timestamp: nowPre,
            client_id: safeRandomUUID(),
            meta: {
              m1_fail_closed: true,
              m1_outcome: "no_authorized_question",
              m1_ask_error: noPlanReason,
            },
          };
          console.warn("[agent] M1 turn without authorized question (fail-closed)", noPlanReason);
          return finalizeFailedTurn({
            session: withSessionProfileFlags({
              ...m1CollectingTurn.session,
              messages: [...messagesWithUser, noPlanAssistant],
              last_interaction_at: nowPre,
              adaptive_ask_plan: null,
            }),
            session_id: sessionForLlm.session_id,
            authorized_ask_displayed: false,
            natural_reply_displayed: false,
            primary_partial: m1CollectingTurn.primary_partial ?? null,
            formal_ask_audit: m1CollectingTurn.formal_ask_audit ?? null,
            mark_audit_sent: false,
            attempt_server_sign: Boolean(input.server_invoke),
            sign: input.__testOnlyCollectingFinalizeSign,
          });
        }
        // Adopt DC + understanding + plan into the Session the LLM sees.
        sessionForLlm = {
          ...m1CollectingTurn.session,
          messages: messagesWithUser,
        };
        workingSession = {
          ...workingSession,
          agent_v2: sessionForLlm.agent_v2 ?? workingSession.agent_v2,
          decision_context: sessionForLlm.decision_context,
          decision_context_versions: sessionForLlm.decision_context_versions,
          decision_context_idempotency_keys:
            sessionForLlm.decision_context_idempotency_keys,
          control_plane: sessionForLlm.control_plane,
          decision_blueprint: sessionForLlm.decision_blueprint,
          decision_understanding: sessionForLlm.decision_understanding,
          adaptive_ask_plan: sessionForLlm.adaptive_ask_plan,
          intake_ask_plan: sessionForLlm.intake_ask_plan,
          dc_ledger: sessionForLlm.dc_ledger ?? workingSession.dc_ledger,
          dc_freeze_receipts: sessionForLlm.dc_freeze_receipts ?? workingSession.dc_freeze_receipts,
          dc_profile_receipts: sessionForLlm.dc_profile_receipts ?? workingSession.dc_profile_receipts,
          session_revision: sessionForLlm.session_revision,
          dc_write_revision: sessionForLlm.dc_write_revision,
          pending_answer_resolution: sessionForLlm.pending_answer_resolution,
          pending_intake_control: sessionForLlm.pending_intake_control,
          ...m1AuditFields(sessionForLlm, workingSession),
          last_answer_event:
            sessionForLlm.last_answer_event ??
            m1CollectingTurn.answer_event ??
            workingSession.last_answer_event,
        };
        // M1-R: keep production collecting phase after bootstrap / adaptive plan.
        if (sessionForLlm.agent_v2) {
          sessionForLlm = {
            ...sessionForLlm,
            agent_v2: {
              ...sessionForLlm.agent_v2,
              current_phase: "collecting_context",
            },
          };
          workingSession = {
            ...workingSession,
            agent_v2: sessionForLlm.agent_v2,
          };
        }
      }
    }
  }

  const intakeProtectionOutcome =
    m1CollectingTurn?.outcome === "intake_warned" ||
    m1CollectingTurn?.outcome === "intake_locked" ||
    m1CollectingTurn?.outcome === "intake_terminated" ||
    m1CollectingTurn?.outcome === "intake_expired" ||
    m1CollectingTurn?.outcome === "intake_continued";
  if (input.server_invoke && m1CollectingTurn && intakeProtectionOutcome) {
    const nowProtect = new Date().toISOString();
    const protectText =
      m1CollectingTurn.user_visible_message?.trim() ||
      "This session cannot continue the current question right now.";
    // Redisplay only the immediately preceding, actually delivered pair.
    // This is display provenance, not a second authorization or send.
    const sent = m1CollectingTurn.session.decision_understanding?.last_sent_question;
    const previous = messagesWithUser.at(-2);
    const repeated = interviewDeps?.lightInterviewPrimaryE1?.modelLed &&
      m1CollectingTurn.outcome === "intake_warned" && sent?.plan_id && sent.question_text &&
      previous?.role === "assistant" && !previous.is_rejected &&
      previous.meta?.di2_authorized_ask_displayed === true &&
      previous.meta.di2_authorized_ask_plan_id === sent.plan_id &&
      previous.content.includes(sent.question_text) && protectText.endsWith(sent.question_text) &&
      previous.options?.length === 3 && previous.options.every(option => option.trim())
      ? { planId: sent.plan_id, options: [...previous.options] } : null;
    const protectAssistant: POJUMessage = {
      ...(repeated ? { options: repeated.options } : {}),
      role: "assistant",
      content: protectText,
      timestamp: nowProtect,
      client_id: safeRandomUUID(),
      meta: {
        m1_outcome: m1CollectingTurn.outcome as
          | "intake_warned"
          | "intake_locked"
          | "intake_terminated"
          | "intake_expired"
          | "intake_continued",
      },
    };
    const injectedNoDcOpeningProtection =
      Boolean(interviewDeps?.lightInterviewPrimaryE1) &&
      !(
        sessionForLlm.decision_context?.status === "draft" ||
        sessionForLlm.decision_context?.status === "final"
      );
    const protectionMessages = injectedNoDcOpeningProtection
      ? preserveOpeningRejectedUserMarks(
          messagesWithUser,
          m1CollectingTurn.session.messages,
        )
      : messagesWithUser;
    const protectSession = await finalizeCollectingAssistantTurn({
      session: withSessionProfileFlags({
        ...m1CollectingTurn.session,
        messages: [...protectionMessages, protectAssistant],
        last_interaction_at: nowProtect,
        decision_context: m1CollectingTurn.session.decision_context,
        decision_blueprint: m1CollectingTurn.session.decision_blueprint,
        decision_understanding: m1CollectingTurn.session.decision_understanding,
        adaptive_ask_plan:
          m1CollectingTurn.session.adaptive_ask_plan ??
          m1CollectingTurn.plan ??
          null,
        ...m1AuditFields(m1CollectingTurn.session, sessionForLlm),
      }),
      session_id: sessionForLlm.session_id,
      authorized_ask_displayed: !!repeated,
      authorized_ask_plan_id: repeated?.planId,
      natural_reply_displayed: false,
      primary_partial: m1CollectingTurn.primary_partial ?? null,
      formal_ask_audit: m1CollectingTurn.formal_ask_audit ?? null,
      mark_audit_sent: false,
      attempt_server_sign: true,
      sign: input.__testOnlyCollectingFinalizeSign,
    });
    return stampDecisionUnderstandingBoxOnLastUser(protectSession);
  }

  // DI2 Personalized Understanding path: after M1 authorized question or
  // readiness confirm, skip the generic Chat LLM. User-visible reply must come
  // from a plan-validated ask (or readiness confirm), never unverified text.
  // Prefer turn.plan; recover only active pending clarification/control plans,
  // or a next_question_plan still proven current via last_sent / adaptive ask.
  const { resolveEffectiveAskPlan } = await import(
    "@/lib/poju/decision-intake/resolve-effective-ask-plan"
  );
  const {
    resolveAuthorizedAskBubble,
    composeCollectingAssistantContent,
  } = await import("@/lib/poju/decision-intake/resolve-authorized-ask-bubble");
  const m1TurnAuthorizedAsk =
    m1CollectingTurn?.authorized_question?.trim() || "";
  const m1EffectivePlan =
    m1CollectingTurn && m1TurnAuthorizedAsk
      ? resolveEffectiveAskPlan({
          turn_plan: m1CollectingTurn.plan,
          session: m1CollectingTurn.session,
        })
      : null;
  const m1AskBubble = m1EffectivePlan
    ? resolveAuthorizedAskBubble({
        plan: m1EffectivePlan,
        authorized_question: m1CollectingTurn?.authorized_question,
        model_response_text: m1CollectingTurn?.model_response_text,
      })
    : m1CollectingTurn?.ask_error && !m1TurnAuthorizedAsk
      ? ({
          kind: "fail_closed" as const,
          reason: m1CollectingTurn.ask_error,
        })
      : null;
  const m1HasAuthorizedQuestion = m1AskBubble?.kind === "ask";
  const m1EffectiveAuthorized =
    m1AskBubble?.kind === "ask" ? m1AskBubble.text : null;
  const m1AskFailClosed = m1AskBubble?.kind === "fail_closed";
  const m1NaturalReplyText =
    m1CollectingTurn?.model_response_text?.trim() || "";
  const m1ReadinessSource =
    m1CollectingTurn?.understanding ??
    m1CollectingTurn?.session.decision_understanding ??
    null;
  let candidateStopDisplay: string | null = null;
  let candidateSummaryHeld = false;
  if (candidateComplete && m1CollectingTurn && !m1HasAuthorizedQuestion) {
    const lastUserForStop = [...messagesWithUser]
      .reverse()
      .find((row) => row.role === "user" && !row.is_rejected);
    const stopSourceTurnId = lastUserForStop?.client_id?.trim() ?? "";
    const inspectSession = {
      ...m1CollectingTurn.session,
      messages: messagesWithUser,
    };
    const inspectedBeforeClose = candidateSessionHasDraftAuthority(inspectSession)
      ? await inspectCandidateDeliveryReadiness(inspectSession)
      : null;
    if (
      stopSourceTurnId &&
      (inspectedBeforeClose?.disposition === "ready_for_review" ||
        inspectedBeforeClose?.disposition === "blocked")
    ) {
      const closed = closeCandidateConsumedOrdinaryStop({
        session: inspectSession,
        sourceTurnId: stopSourceTurnId,
        persistError: m1CollectingTurn.persist_error,
      });
      if (closed) {
        m1CollectingTurn = {
          ...m1CollectingTurn,
          session: closed,
          understanding:
            closed.decision_understanding ?? m1CollectingTurn.understanding,
        };
      }
    }
    const inspected = candidateSessionHasDraftAuthority(m1CollectingTurn.session)
      ? await inspectCandidateDeliveryReadiness({
          ...m1CollectingTurn.session,
          messages: messagesWithUser,
        })
      : null;
    const state = m1CollectingTurn.session.decision_understanding;
    const ready = inspected?.disposition === "ready_for_review" && !inspected.missing.length;
    let approved = !modelInterview;
    if (modelInterview && ready && state && !state.last_sent_question &&
        !m1CollectingTurn.persist_error && !reviewProposal.selected) {
      const prior = interviewDeps?.lightInterviewReviewUpdate?.currentCommittedSession();
      const disposition = prior?.pending_answer_resolution?.final_review_c_bind
        ? prior.decision_understanding?.review_decision : reviewProposal.decision;
      let coverage = reviewCoverage(m1CollectingTurn.session, disposition, inspected);
      if (!coverage && reviewProposal.repair && !signal?.aborted) {
        coverage = reviewCoverage(m1CollectingTurn.session, await reviewProposal.repair(), inspected);
      }
      if (coverage && !signal?.aborted) {
        const updated = {...state,...coverage};
        m1CollectingTurn = {...m1CollectingTurn, understanding:updated,
          session:{...m1CollectingTurn.session, decision_understanding:updated}};
        approved = true;
      }
    }
    if (ready && approved) {
      const built = await buildCandidateD2Summary(
        {
          ...m1CollectingTurn.session,
          messages: messagesWithUser,
        },
        interviewDeps?.lightInterviewReviewUpdate,
      );
      candidateSummaryHeld = Boolean(
        built.ok && interviewDeps?.lightInterviewReviewUpdate,
      );
      const projection = built.ok
        ? formatReviewProjection(built.review, m1CollectingTurn.session)
        : "";
      candidateStopDisplay =
        [m1NaturalReplyText, projection].filter(Boolean).join("\n\n") ||
        pivotChatCopy(
          m1CollectingTurn.session.locked_output_locale ||
            sessionForLlm.locked_output_locale ||
            "zh",
        ).planner_blocked_no_ask;
    } else if (modelInterview && state && !state.last_sent_question &&
        (inspected?.blocked_reason==="budget_exhausted" || (ready && !canSendAnotherOrdinaryQuestion(m1CollectingTurn.session)))) {
      const ongoing={...state,current_intake_layer:"report_details" as const};
      m1CollectingTurn={...m1CollectingTurn,understanding:ongoing,
        session:{...m1CollectingTurn.session,decision_understanding:ongoing}};
      candidateStopDisplay=[m1NaturalReplyText,voluntaryIntakeHint(
        m1CollectingTurn.session.locked_output_locale || sessionOutputLocale || "en")].filter(Boolean).join("\n\n");
    } else if (ready && !approved && state) {
      const ongoing = {...state, current_intake_layer:"report_details" as const};
      m1CollectingTurn = {...m1CollectingTurn,understanding:ongoing,
        session:{...m1CollectingTurn.session,decision_understanding:ongoing}};
      candidateStopDisplay = [m1NaturalReplyText, pivotChatCopy(
        m1CollectingTurn.session.locked_output_locale || "en").planner_blocked_no_ask].filter(Boolean).join("\n\n");
    } else if (
      inspected?.disposition === "blocked" ||
      m1ReadinessSource?.readiness.can_ask === false
    ) {
      candidateStopDisplay =
        m1NaturalReplyText ||
        pivotChatCopy(
          m1CollectingTurn.session.locked_output_locale ||
            sessionForLlm.locked_output_locale ||
            "zh",
        ).planner_blocked_no_ask;
    }
  }
  const m1DisplayNaturalText = candidateStopDisplay ?? m1NaturalReplyText;
  const m1HasReadinessConfirm =
    !candidateComplete &&
    Boolean(m1CollectingTurn) &&
    m1CollectingTurn!.outcome !== "planner_blocked" &&
    !m1HasAuthorizedQuestion &&
    !m1AskFailClosed &&
    Boolean(m1ReadinessSource) &&
    m1ReadinessSource!.readiness.can_ask === false &&
    !(
      Boolean(m1CollectingTurn!.ask_error) &&
      (m1CollectingTurn!.ask_error!.includes("understanding_exception") ||
        m1CollectingTurn!.ask_error!.includes("planner_exception") ||
        // Ask-preference failures may keep a natural reply; readiness stop
        // still applies when can_ask=false. Model-total failures without reply
        // stay out of readiness confirm.
        (m1CollectingTurn!.ask_error!.includes("understanding_model_failed") &&
          !m1NaturalReplyText))
    );
  const m1HasNaturalOnly =
    Boolean(m1CollectingTurn) &&
    Boolean(m1DisplayNaturalText) &&
    !m1HasAuthorizedQuestion &&
    !m1HasReadinessConfirm;
  if (
    m1CollectingTurn &&
    (m1HasAuthorizedQuestion ||
      m1HasReadinessConfirm ||
      m1AskFailClosed ||
      m1HasNaturalOnly ||
      Boolean(candidateStopDisplay))
  ) {
    const nowIso = new Date().toISOString();
    const rollingExpiry = new Date(Date.now() + THIRTY_DAYS_MS).toISOString();
    const lastUser = [...messagesWithUser]
      .reverse()
      .find((m) => m.role === "user" && !m.is_rejected);
    const turnId = lastUser?.client_id?.trim() || "unknown_turn";
    const agent_v2 = {
      ...ensureAgentV2({
        ...m1CollectingTurn.session,
        messages: messagesWithUser,
      }),
      current_phase: m1HasAuthorizedQuestion
        ? ("collecting_context" as const)
        : m1HasReadinessConfirm
          ? ("awaiting_confirmation" as const)
          : ("collecting_context" as const),
      stall_offer_pending: false,
    };
    const readinessConfirmText = m1HasReadinessConfirm
      ? "【理解确认】" +
        (m1ReadinessSource?.current_understanding.summary?.trim() ||
          m1CollectingTurn.understanding?.current_understanding.summary?.trim() ||
          "当前关键信息已足够。请确认以上理解是否正确；确认后进入下一阶段。") +
        "\n\n如果以上理解正确，请回复确认；如需补充，请直接说明。"
      : null;
    const composed = composeCollectingAssistantContent({
      model_response_text: m1DisplayNaturalText || null,
      ask_bubble: m1AskBubble,
      readiness_confirm: readinessConfirmText,
      locale:
        m1CollectingTurn.session.locked_output_locale ||
        sessionForLlm.locked_output_locale ||
        "zh",
    });
    // `let`: alreadySentPlan / clarification / final-send-guard paths reassign.
    let finalContent = composed.content;
    const suggested =
      m1CollectingTurn.suggested_replies?.map((r) => r.value.trim()).filter(Boolean) ?? [];
    const replyOptions =
      !candidateStopDisplay && suggested.length === 3
        ? suggested
        : undefined;
    // Provisional message — auth flags / provenance / attestation applied by
    // finalizeCollectingAssistantTurn after guard + final content settle.
    let matchedOptionsPlanId: string | null = null;
    let authorizedAskDisplayed = false;
    /** Plan id of the formal ask actually placed into finalContent (D1-FU2). */
    let displayedAskPlanId: string | null = null;
    let naturalReplyDisplayed = Boolean(composed.natural_reply_displayed);
    let primaryPartialForMeta = m1CollectingTurn.primary_partial;
    let formalAskAuditForMeta: FormalAskAudit | null | undefined =
      m1CollectingTurn.formal_ask_audit ?? null;
    const assistantMessage: POJUMessage = {
      role: "assistant",
      content: finalContent,
      timestamp: nowIso,
      client_id: safeRandomUUID(),
      meta: {
        m1_skipped_generic_chat_llm: true,
        ...(m1CollectingTurn.model_response_text
          ? { di2_understanding_model_reply: true as const }
          : {}),
        ...(m1CollectingTurn.understanding_model_status
          ? {
              di2_understanding_model_status:
                m1CollectingTurn.understanding_model_status,
            }
          : {}),
        ...(m1HasReadinessConfirm ? { m21_readiness_stop: true as const } : {}),
        ...(m1AskFailClosed ||
        (m1HasNaturalOnly && m1CollectingTurn.ask_error)
          ? {
              m1_planner_blocked: true as const,
              m1_ask_error:
                m1AskBubble?.kind === "fail_closed"
                  ? m1AskBubble.reason
                  : m1CollectingTurn.ask_error || "ask_not_authorized",
            }
          : {}),
        di2_natural_reply_displayed: false,
        di2_authorized_ask_displayed: false,
        ...(m1CollectingTurn.primary_partial
          ? { di2_primary_partial: m1CollectingTurn.primary_partial }
          : {}),
        ...(m1CollectingTurn.profile_hash
          ? { di2_profile_hash: m1CollectingTurn.profile_hash }
          : {}),
        ...(m1CollectingTurn.formal_ask_audit
          ? { di2_formal_ask_audit: m1CollectingTurn.formal_ask_audit }
          : {}),
      },
    };
    let sessionOut = withSessionProfileFlags({
      ...m1CollectingTurn.session,
      messages: messagesWithUser,
      agent_v2,
      last_interaction_at: nowIso,
      expires_at: rollingExpiry,
      locked_output_locale: persistLocked ?? sessionBase.locked_output_locale,
      matrix_payload:
        m1CollectingTurn.session.matrix_payload ?? sessionForLlm.matrix_payload,
      decision_context:
        m1CollectingTurn.session.decision_context ?? sessionForLlm.decision_context,
      decision_context_versions:
        m1CollectingTurn.session.decision_context_versions ??
        sessionForLlm.decision_context_versions,
      decision_context_idempotency_keys:
        m1CollectingTurn.session.decision_context_idempotency_keys ??
        sessionForLlm.decision_context_idempotency_keys,
      control_plane:
        m1CollectingTurn.session.control_plane ?? sessionForLlm.control_plane,
      decision_blueprint:
        m1CollectingTurn.session.decision_blueprint ?? sessionForLlm.decision_blueprint,
      decision_understanding:
        m1CollectingTurn.session.decision_understanding ??
        sessionForLlm.decision_understanding,
      adaptive_ask_plan: m1HasAuthorizedQuestion
        ? (m1EffectivePlan ?? m1CollectingTurn.plan ?? sessionForLlm.adaptive_ask_plan)
        : null,
      intake_ask_plan:
        m1CollectingTurn.session.intake_ask_plan ?? sessionForLlm.intake_ask_plan,
      session_revision:
        m1CollectingTurn.session.session_revision ?? sessionForLlm.session_revision,
      dc_write_revision:
        m1CollectingTurn.session.dc_write_revision ?? sessionForLlm.dc_write_revision,
      pending_answer_resolution:
        m1CollectingTurn.session.pending_answer_resolution !== undefined
          ? m1CollectingTurn.session.pending_answer_resolution
          : sessionForLlm.pending_answer_resolution,
      pending_intake_control:
        m1CollectingTurn.session.pending_intake_control !== undefined
          ? m1CollectingTurn.session.pending_intake_control
          : sessionForLlm.pending_intake_control,
      last_answer_event:
        m1CollectingTurn.session.last_answer_event ??
        m1CollectingTurn.answer_event ??
        sessionForLlm.last_answer_event,
      ...m1AuditFields(m1CollectingTurn.session, sessionForLlm),
    });
    if (m1HasAuthorizedQuestion && m1EffectivePlan) {
      const {
        guardAndAttachAuthorizedQuestion,
        releaseAuthorizedQuestionClaim,
      } = await import("@/lib/poju/decision-intake/adaptive-turn");
      const { isPendingClarificationPlan } = await import(
        "@/lib/poju/decision-intake/pending-answer-resolution"
      );
      const { isIntakeControlPlan } = await import(
        "@/lib/poju/decision-intake/pending-intake-control"
      );
      const { classifyCollectionMode } = await import(
        "@/lib/poju/decision-intake/budget-ledger"
      );
      // Bound by authoritative chat (server). Do not import the CAS server module
      // here — client webpack would follow it into lifecycle → node:crypto.
      const { getClarificationCasApi } = await import(
        "@/lib/poju/decision-intake/clarification-cas-bridge"
      );
      const { reserveClarificationClaimCas, releaseClarificationClaimCas } =
        getClarificationCasApi();
      const plan = m1EffectivePlan;
      const keepClarificationAsk =
        isPendingClarificationPlan(plan) || isIntakeControlPlan(plan);
      const control = m1CollectingTurn.session.pending_intake_control;
      const matchedAspect = candidateComplete && isIntakeControlPlan(plan) &&
        control?.clarification_plan_id === plan.plan_id && control.items.some(item =>
          item.item_id === control.resolving_item_id &&
          item.source_turn_id === messagesWithUser.at(-1)?.client_id &&
          ((modelInterview && item.kind==="goal_change" && item.proposed_decision_target &&
            control.clarification_plan?.question_text===plan.question_text &&
            plan.question_text.includes(item.proposed_decision_target)) ||
          item.kind==="unresolved_aspect" && (plan.question_text.includes(item.text) ||
            (modelInterview && replyOptions?.length===3 &&
              control.clarification_plan?.question_text===plan.question_text &&
              m1CollectingTurn?.plan?.plan_id===plan.plan_id &&
              m1CollectingTurn.plan.question_text===plan.question_text &&
              m1CollectingTurn.answer_event?.control_items?.some(entry=>
                entry.kind==="unresolved_aspect" && entry.text===item.text)))));
      const pairedConflict = candidateComplete && interviewDeps?.lightInterviewPrimaryE1?.modelLed &&
        plan.conflict_clarification && m1CollectingTurn.answer_event?.classification === "contradiction" &&
        m1CollectingTurn.plan?.plan_id === plan.plan_id &&
        m1CollectingTurn.plan.question_text === plan.question_text && replyOptions?.length === 3;
      if (((!keepClarificationAsk || matchedAspect) && !plan.conflict_clarification || pairedConflict) &&
          m1EffectiveAuthorized === plan.question_text.trim()) {
        matchedOptionsPlanId = plan.plan_id;
      }
      let sessionForGuard = sessionOut;
      let clarificationReservation: { plan_id: string; claimed_at: string } | null =
        null;
      const alreadySentPlan =
        sessionOut.decision_understanding?.last_sent_question?.plan_id ===
          plan.plan_id &&
        sessionOut.decision_understanding?.readiness.can_ask !== false;
      let skipGuard = false;
      let localPrivateWorkingClaim = false;
      if (alreadySentPlan) {
        // Idempotent re-present — fall through to shared finalizer (no early return).
        // Displayed text is this plan's question_text; bind that same plan_id.
        finalContent = plan.question_text.trim();
        authorizedAskDisplayed = true;
        displayedAskPlanId = plan.plan_id;
        naturalReplyDisplayed = false;
        primaryPartialForMeta = {
          ...(primaryPartialForMeta ?? {
            model: "model_success" as const,
            natural_response: "validated" as const,
            understanding: "validated" as const,
            question_preferences: "valid" as const,
            post_dc_candidate_validation: "passed" as const,
            formal_ask: "authorized" as const,
          }),
          formal_ask: "authorized",
        };
        formalAskAuditForMeta = promotePendingFormalAskAuditToSent(
          formalAskAuditForMeta ?? {
            selected_need_id: plan.need_ids?.[0] ?? null,
            formal_question_present: true,
            stage: "scope_budget",
            status: "pending",
            reason: null,
            assessment_status: null,
            dc_context_version:
              sessionOut.decision_context?.version ?? null,
            blueprint_version:
              sessionOut.decision_blueprint?.blueprint_version ?? null,
          },
        );
        sessionOut = {
          ...sessionOut,
          adaptive_ask_plan: plan,
          messages: [
            ...messagesWithUser,
            { ...assistantMessage, content: finalContent },
          ],
        };
        skipGuard = true;
      }
      if (!skipGuard && classifyCollectionMode(plan) === "clarification") {
        const localPrivatePathInput = {
          authority: input.__authoritativeLocalPrivateTurn,
          candidateComplete,
          keepClarificationAsk,
          session: sessionOut,
          turnId,
          plan,
          turnPlan: m1CollectingTurn.plan,
          authorizedQuestion: m1CollectingTurn.authorized_question,
        };
        const localPrivateCandidatePath =
          localPrivateConflictClarificationIsCandidatePath(localPrivatePathInput);
        localPrivateWorkingClaim =
          localPrivateCandidatePath &&
          localPrivateConflictClarificationMayClaimOnWorkingSession(
            localPrivatePathInput,
          );
        if (localPrivateCandidatePath) {
          // Privacy shell has no DU. Claim on the working Session only; the
          // outer authoritative CAS remains the unique publish point.
          if (
            !localPrivateWorkingClaim ||
            clarificationClaimHeld(sessionOut, plan.plan_id)
          ) {
            if (candidateComplete) {
              finalContent =
                m1DisplayNaturalText ||
                m1NaturalReplyText ||
                pivotChatCopy(
                  m1CollectingTurn.session.locked_output_locale ||
                    sessionForLlm.locked_output_locale ||
                    "zh",
                ).planner_blocked_no_ask;
              naturalReplyDisplayed = Boolean(m1NaturalReplyText);
            } else {
              const summary =
                m1CollectingTurn.understanding?.current_understanding.summary?.trim() ||
                "当前关键信息已足够。请确认以上理解是否正确；确认后进入下一阶段。";
              finalContent = `【理解确认】${summary}

如果以上理解正确，请回复确认；如需补充，请直接说明。`;
              naturalReplyDisplayed = false;
            }
            authorizedAskDisplayed = false;
            displayedAskPlanId = null;
            sessionOut = {
              ...sessionOut,
              adaptive_ask_plan: null,
              messages: [
                ...messagesWithUser,
                { ...assistantMessage, content: finalContent },
              ],
            };
            skipGuard = true;
          } else {
            sessionForGuard = sessionOut;
          }
        } else {
          const reserved = await reserveClarificationClaimCas({
            session: sessionOut,
            plan_id: plan.plan_id,
            now: nowIso,
          });
          if (!reserved.ok || !reserved.reservation) {
            // Reserve failed / foreign hold — do not durable-release another's claim.
            const released = releaseAuthorizedQuestionClaim(
              reserved.session,
              plan.plan_id,
              nowIso,
            );
            if (keepClarificationAsk) {
              // Pending-bind / intake-control must still present + attach the
              // clarification even when clarification CAS cannot reserve.
              finalContent = plan.question_text;
              const attached = guardAndAttachAuthorizedQuestion(
                released,
                plan,
                turnId,
                nowIso,
              );
              authorizedAskDisplayed = true;
              displayedAskPlanId = plan.plan_id;
              naturalReplyDisplayed = false;
              primaryPartialForMeta = {
                ...(primaryPartialForMeta ?? {
                  model: "model_success" as const,
                  natural_response: "validated" as const,
                  understanding: "validated" as const,
                  question_preferences: "not_required" as const,
                  post_dc_candidate_validation: "not_required" as const,
                  formal_ask: "authorized" as const,
                }),
                formal_ask: "authorized",
              };
              sessionOut = {
                ...(attached.attached ? attached.session : released),
                adaptive_ask_plan: plan,
                messages: [
                  ...messagesWithUser,
                  { ...assistantMessage, content: finalContent },
                ],
              };
              skipGuard = true;
            } else {
              if (candidateComplete) {
                finalContent =
                  m1DisplayNaturalText ||
                  m1NaturalReplyText ||
                  pivotChatCopy(
                    m1CollectingTurn.session.locked_output_locale ||
                      sessionForLlm.locked_output_locale ||
                      "zh",
                  ).planner_blocked_no_ask;
                naturalReplyDisplayed = Boolean(m1NaturalReplyText);
              } else {
                const summary =
                  m1CollectingTurn.understanding?.current_understanding.summary?.trim() ||
                  "当前关键信息已足够。请确认以上理解是否正确；确认后进入下一阶段。";
                finalContent = `【理解确认】${summary}

如果以上理解正确，请回复确认；如需补充，请直接说明。`;
                naturalReplyDisplayed = false;
              }
              authorizedAskDisplayed = false;
              displayedAskPlanId = null;
              sessionOut = {
                ...released,
                adaptive_ask_plan: null,
                messages: [
                  ...messagesWithUser,
                  { ...assistantMessage, content: finalContent },
                ],
              };
              skipGuard = true;
            }
          } else {
            clarificationReservation = reserved.reservation;
            sessionForGuard = reserved.session;
          }
        }
      }
      if (!skipGuard) {
        if (
          localPrivateWorkingClaim &&
          clarificationClaimHeld(sessionForGuard, plan.plan_id)
        ) {
          if (candidateComplete) {
            finalContent =
              m1DisplayNaturalText ||
              m1NaturalReplyText ||
              pivotChatCopy(
                m1CollectingTurn.session.locked_output_locale ||
                  sessionForLlm.locked_output_locale ||
                  "zh",
              ).planner_blocked_no_ask;
            naturalReplyDisplayed = Boolean(m1NaturalReplyText);
          } else {
            const summary =
              m1CollectingTurn.understanding?.current_understanding.summary?.trim() ||
              "当前关键信息已足够。请确认以上理解是否正确；确认后进入下一阶段。";
            finalContent = `【理解确认】${summary}

如果以上理解正确，请回复确认；如需补充，请直接说明。`;
            naturalReplyDisplayed = false;
          }
          authorizedAskDisplayed = false;
          displayedAskPlanId = null;
          sessionOut = {
            ...sessionForGuard,
            adaptive_ask_plan: null,
            messages: [
              ...messagesWithUser,
              { ...assistantMessage, content: finalContent },
            ],
          };
          skipGuard = true;
        }
      }
      if (!skipGuard) {
        const guarded = guardAndAttachAuthorizedQuestion(
          sessionForGuard,
          plan,
          turnId,
          nowIso,
        );
        if (!guarded.attached) {
          // Idempotent: same plan already last_sent → re-present as sent, not reject.
          const alreadyAuthoritative =
            guarded.block_reason === "plan_already_sent" &&
            sessionForGuard.decision_understanding?.last_sent_question
              ?.plan_id === plan.plan_id;
          if (alreadyAuthoritative) {
            finalContent = plan.question_text.trim();
            authorizedAskDisplayed = true;
            displayedAskPlanId = plan.plan_id;
            naturalReplyDisplayed = false;
            primaryPartialForMeta = {
              ...(primaryPartialForMeta ?? {
                model: "model_success" as const,
                natural_response: "validated" as const,
                understanding: "validated" as const,
                question_preferences: "valid" as const,
                post_dc_candidate_validation: "passed" as const,
                formal_ask: "authorized" as const,
              }),
              formal_ask: "authorized",
            };
            formalAskAuditForMeta = promotePendingFormalAskAuditToSent(
              formalAskAuditForMeta ?? {
                selected_need_id: plan.need_ids?.[0] ?? null,
                formal_question_present: true,
                stage: "scope_budget",
                status: "pending",
                reason: null,
                assessment_status: null,
                dc_context_version:
                  sessionForGuard.decision_context?.version ?? null,
                blueprint_version:
                  sessionForGuard.decision_blueprint?.blueprint_version ?? null,
              },
            );
            sessionOut = {
              ...sessionForGuard,
              adaptive_ask_plan: plan,
              messages: [
                ...messagesWithUser,
                { ...assistantMessage, content: finalContent },
              ],
            };
          } else {
            let afterBlock = guarded.session;
            if (clarificationReservation) {
              const durable = await releaseClarificationClaimCas({
                session: guarded.session,
                plan_id: clarificationReservation.plan_id,
                claimed_at: clarificationReservation.claimed_at,
                now: nowIso,
              });
              afterBlock = durable.session;
            }
            afterBlock = releaseAuthorizedQuestionClaim(
              afterBlock,
              plan.plan_id,
              nowIso,
            );
            if (keepClarificationAsk) {
              finalContent = plan.question_text;
              authorizedAskDisplayed = true;
              displayedAskPlanId = plan.plan_id;
              naturalReplyDisplayed = false;
              primaryPartialForMeta = {
                ...(primaryPartialForMeta ?? {
                  model: "model_success" as const,
                  natural_response: "validated" as const,
                  understanding: "validated" as const,
                  question_preferences: "not_required" as const,
                  post_dc_candidate_validation: "not_required" as const,
                  formal_ask: "authorized" as const,
                }),
                formal_ask: "authorized",
              };
              sessionOut = {
                ...afterBlock,
                adaptive_ask_plan: plan,
                messages: [
                  ...messagesWithUser,
                  { ...assistantMessage, content: finalContent },
                ],
              };
            } else {
              const canAskFalse =
                m1CollectingTurn.understanding?.readiness.can_ask === false ||
                m1CollectingTurn.session.decision_understanding?.readiness
                  .can_ask === false;
              authorizedAskDisplayed = false;
              displayedAskPlanId = null;
              primaryPartialForMeta = {
                ...(primaryPartialForMeta ?? {
                  model: "model_success" as const,
                  natural_response: "validated" as const,
                  understanding: "validated" as const,
                  question_preferences: "not_evaluated" as const,
                  post_dc_candidate_validation: "not_evaluated" as const,
                  formal_ask: "rejected" as const,
                }),
                formal_ask: "rejected",
              };
              if (canAskFalse && !candidateComplete) {
                const summary =
                  m1CollectingTurn.understanding?.current_understanding.summary?.trim() ||
                  "当前关键信息已足够。请确认以上理解是否正确；确认后进入下一阶段。";
                finalContent = `【理解确认】${summary}

如果以上理解正确，请回复确认；如需补充，请直接说明。`;
                naturalReplyDisplayed = false;
              } else if (canAskFalse && candidateComplete) {
                finalContent = m1DisplayNaturalText || m1NaturalReplyText;
                naturalReplyDisplayed = Boolean(m1NaturalReplyText);
              } else if (m1NaturalReplyText) {
                finalContent = m1NaturalReplyText;
                naturalReplyDisplayed = true;
              } else {
                finalContent =
                  `Ask could not be sent (${guarded.block_reason || "final_send_guard"}).`;
                naturalReplyDisplayed = false;
              }
              formalAskAuditForMeta = {
                ...(formalAskAuditForMeta ?? {
                  selected_need_id: plan.need_ids?.[0] ?? null,
                  formal_question_present: true,
                  assessment_status: null,
                  dc_context_version:
                    afterBlock.decision_context?.version ?? null,
                  blueprint_version:
                    afterBlock.decision_blueprint?.blueprint_version ?? null,
                }),
                stage: "final_send_guard",
                status: "rejected",
                reason: guarded.block_reason || "final_send_guard",
              };
              // Ordinary unsent plan: clear matching adaptive / Path selected pair.
              afterBlock = invalidateOrdinaryUnsentAskPlan({
                session: afterBlock,
                rejected_plan: plan,
                reason: guarded.block_reason || "final_send_guard",
              });
              sessionOut = {
                ...afterBlock,
                messages: [
                  ...messagesWithUser,
                  {
                    ...assistantMessage,
                    content: finalContent,
                    meta: {
                      ...(assistantMessage.meta ?? {}),
                      m1_planner_blocked: true as const,
                      m1_ask_error: guarded.block_reason || "final_send_guard",
                    },
                  },
                ],
              };
            }
          }
        } else {
          // Ordinary attach succeeded — finalContent still from composed ask of
          // this same `plan` (m1EffectivePlan); bind that plan_id.
          authorizedAskDisplayed = true;
          displayedAskPlanId = plan.plan_id;
          naturalReplyDisplayed = Boolean(composed.natural_reply_displayed);
          primaryPartialForMeta = {
            ...(primaryPartialForMeta ?? {
              model: "model_success" as const,
              natural_response: "validated" as const,
              understanding: "validated" as const,
              question_preferences: "valid" as const,
              post_dc_candidate_validation: keepClarificationAsk
                ? ("not_required" as const)
                : ("passed" as const),
              formal_ask: "authorized" as const,
            }),
            formal_ask: "authorized",
          };
          sessionOut = {
            ...guarded.session,
            messages: [
              ...messagesWithUser,
              { ...assistantMessage, content: finalContent },
            ],
          };
        }
      }
    } else {
      // No effective formal-question plan: final content is still the composition
      // result (natural-only / natural+readiness / natural+fail-closed note).
      // Keep composeCollectingAssistantContent's validated natural_reply_displayed
      // — never infer via whole-message equality (combined content ≠ natural alone).
      sessionOut = {
        ...sessionOut,
        messages: [
          ...messagesWithUser,
          { ...assistantMessage, content: finalContent },
        ],
      };
      naturalReplyDisplayed = Boolean(composed.natural_reply_displayed);
    }

    // Final content settled → shared production finalizer (auth flags + sign).
    // Keep three facts independent:
    // 1) authorizedAskDisplayed — formal ask was actually displayed this turn
    // 2) finalizePlanId — UI binding evidence for that displayed plan (null if unproven)
    // 3) mark_audit_sent — follows actual authorized display, not plan-id presence
    // Never invent plan id from adaptive/next plan. Missing plan id fail-closes
    // UI projection only; it must not rewrite the authorized-display fact.
    const finalizePlanId =
      authorizedAskDisplayed &&
      typeof displayedAskPlanId === "string" &&
      displayedAskPlanId.length > 0 &&
      displayedAskPlanId.trim().length > 0
        ? displayedAskPlanId
        : null;
    // Publish the answer choices with the exact question that survived the send guard.
    let displayed = sessionOut.messages.at(-1);
    // A dedicated plan can already have been attached inside orchestration.
    // Rejoin only the validated lead, without changing the attested question.
    if (candidateComplete && finalizePlanId && m1EffectivePlan?.plan_id === finalizePlanId &&
        sessionOut.decision_understanding?.last_sent_question?.plan_id === finalizePlanId &&
        displayed?.role === "assistant" && displayed.client_id === assistantMessage.client_id &&
        displayed.content === m1EffectiveAuthorized && composed.natural_reply_displayed &&
        composed.content.endsWith(displayed.content)) {
      displayed = { ...displayed, content: composed.content };
      naturalReplyDisplayed = true;
      sessionOut = {...sessionOut, messages:[...sessionOut.messages.slice(0,-1), displayed]};
    }
    const controls = finalizePlanId && sentAnswerControls(sessionOut, finalizePlanId);
    if (controls && displayed?.role === "assistant" && displayed.client_id === assistantMessage.client_id &&
        displayed.content.endsWith(controls.question)) {
      sessionOut = {
        ...sessionOut,
        messages: [...sessionOut.messages.slice(0,-1),{...displayed,options:controls.options}],
      };
    } else if (replyOptions && finalizePlanId && matchedOptionsPlanId === finalizePlanId &&
        sessionOut.decision_understanding?.last_sent_question?.plan_id === finalizePlanId &&
        displayed?.role === "assistant" && displayed.client_id === assistantMessage.client_id &&
        m1EffectiveAuthorized && displayed.content.includes(m1EffectiveAuthorized)) {
      sessionOut = {
        ...sessionOut,
        messages: [...sessionOut.messages.slice(0, -1), { ...displayed, options: replyOptions }],
      };
    }
    if (!finalizePlanId && m1CollectingTurn.ask_error?.startsWith("ask_authorization_rejected:")) {
      const code = m1CollectingTurn.ask_error.split(":")[1];
      console.warn("[di2-primary-qa] formal ask withheld", {
        stage: formalAskAuditForMeta?.stage,
        reason: /^(selected_need_outside_current_report_gaps|dir_answered_for_intake|must_ask_without_primary_selection|need_not_eligible|unknown_need_id)$/.test(code)
          ? code : "other",
      });
    }
    sessionOut = await finalizeCollectingAssistantTurn({
      session: sessionOut,
      session_id: sessionForLlm.session_id,
      authorized_ask_displayed: authorizedAskDisplayed,
      authorized_ask_plan_id: finalizePlanId,
      natural_reply_displayed: naturalReplyDisplayed,
      primary_partial: primaryPartialForMeta,
      formal_ask_audit: formalAskAuditForMeta,
      mark_audit_sent: authorizedAskDisplayed,
      attempt_server_sign: Boolean(input.server_invoke),
      sign: input.__testOnlyCollectingFinalizeSign,
    });

    sessionOut = stampDecisionUnderstandingBoxOnLastUser(sessionOut);
    if (candidateSummaryHeld) {
      const bindFirstSummary = sessionForAuthoritativeReceiptBind(
        sessionOut,
        input.__authoritativeLocalPrivateTurn,
      );
      if (bindFirstSummary) {
        await interviewDeps?.lightInterviewReviewUpdate?.holdDisplayedSummary(
          bindFirstSummary,
        );
      }
    }
    if (input.server_invoke?.skip_delivery_pipeline) return sessionOut;
    return sessionOut;
  }

  const llmResponse = input.server_invoke
    ? await callPOJULLMDirect({
        session: sessionForLlm,
        profile,
        base_analysis,
        archive_data,
        locale: sessionOutputLocale,
        signal,
        tool_injection_context: injectionPrep.tool_injection_context,
        attachment: attachment ?? null,
        lab_prompt_capture: input.server_invoke.lab_prompt_capture,
      })
    : await callLLMViaAPI({
        session: sessionForLlm,
        profile,
        base_analysis,
        archive_data,
        // Process language SSOT — never the website UI locale once lock/sample resolves.
        locale: sessionOutputLocale,
        signal,
        tool_injection_context: injectionPrep.tool_injection_context,
        attachment: attachment ?? null,
      });

  if (llmResponse.authoritative_session) {
    return ensureSessionCycles(llmResponse.authoritative_session);
  }

  workingSession = finalizeToolInjectionTurn(workingSession, injectionPrep.pending);

  const normalizedNewActions = normalizeNewActions(llmResponse.new_actions);
  const assistantMessageId = safeRandomUUID();
  const trackingPhase =
    normalizeAgentPhase(ensureAgentV2(workingSession).current_phase) === "tracking";

  const linking = applyToolLinkingFromLlm(
    { ...workingSession, messages: messagesWithUser },
    {
      tool_suggestion: llmResponse.tool_suggestion ?? null,
      start_new_cycle: trackingPhase ? false : llmResponse.start_new_cycle,
      new_cycle_question: trackingPhase ? null : llmResponse.new_cycle_question ?? null,
      question_category: llmResponse.question_category,
    },
    assistantMessageId,
  );

  workingSession = linking.session;
  const baseActions =
    normalizedNewActions.length > 0
      ? [...workingSession.actions, ...normalizedNewActions]
      : workingSession.actions;
  const mergedActions = applyActionStatusUpdates(
    baseActions,
    llmResponse.action_status_updates,
  );

  const sessionForAgent: POJUSessionState = { ...workingSession, messages: messagesWithUser };
  const phaseUserMessage =
    userMessage.trim() === "__OPENING__"
      ? "__OPENING__"
      : userMessage;
  const phaseForWire =
    normalizeAgentPhase(ensureAgentV2(sessionForAgent).current_phase) ?? "opening";
  const openingTurn = isOpeningControlPhase(phaseForWire);
  const { agent: agentCore, advance, clampedSignals } = finalizeAgentV2(
    ensureAgentV2(sessionForAgent),
    sessionForAgent,
    {
      context_updates: llmResponse.context_updates ?? {},
      tokens_used: llmResponse.tokens_used,
      current_state: llmResponse.current_state,
      agent_suggested_phase: llmResponse.agent_suggested_phase,
      question_category: llmResponse.question_category,
      contains_delivery: llmResponse.contains_delivery,
      main_delivery: llmResponse.main_delivery,
      collection_progress: llmResponse.collection_progress,
      stall_offer: llmResponse.stall_offer,
      investigation_agenda: openingTurn ? null : llmResponse.investigation_agenda,
      understanding: llmResponse.understanding ?? null,
      understanding_sufficient: llmResponse.understanding_sufficient,
      agenda_updates: openingTurn ? undefined : llmResponse.agenda_updates,
      reply_quality: llmResponse.reply_quality,
      question_status: llmResponse.question_status,
      session_action: llmResponse.session_action ?? null,
      user_confirms_delivery: llmResponse.user_confirms_delivery,
      confirmation_signal: llmResponse.confirmation_signal,
      topic_drift_signal: llmResponse.topic_drift_signal,
      breakthrough_core_updates: openingTurn ? null : (llmResponse.breakthrough_core_updates ?? null),
      breakthrough_core: openingTurn ? null : (llmResponse.breakthrough_core ?? null),
      core_dilemma: llmResponse.core_dilemma ?? null,
      desired_direction: llmResponse.desired_direction ?? null,
      problem_summary: openingTurn ? null : llmResponse.problem_summary ?? null,
      attachments_unlocked: llmResponse.attachments_unlocked === true,
    },
    userMessage,
    base_analysis,
  );
  let agent_v2: POJUAgentState = { ...agentCore, actions: mergedActions };
  const m1BlockedOrUnderstandingFail =
    Boolean(m1CollectingTurn) &&
    (m1CollectingTurn!.outcome === "planner_blocked" ||
      (!m1CollectingTurn!.authorized_question &&
        Boolean(m1CollectingTurn!.ask_error) &&
        (m1CollectingTurn!.ask_error!.includes("understanding_exception") ||
          m1CollectingTurn!.ask_error!.includes("planner_exception") ||
          (m1CollectingTurn!.understanding == null &&
            Boolean(m1CollectingTurn!.session.decision_blueprint)))));
  if (
    m1CollectingTurn &&
    m1BlockedOrUnderstandingFail &&
    agent_v2.current_phase !== "delivered"
  ) {
    // Belt-and-suspenders: planner_blocked / understanding failure is nonterminal collecting.
    agent_v2 = {
      ...agent_v2,
      current_phase: "collecting_context",
      stall_offer_pending: false,
    };
  } else if (
    m1CollectingTurn &&
    !candidateComplete &&
    !m1BlockedOrUnderstandingFail &&
    m1CollectingTurn.understanding &&
    m1CollectingTurn.understanding.readiness.can_ask === false &&
    agent_v2.current_phase !== "delivered"
  ) {
    agent_v2 = {
      ...agent_v2,
      current_phase: "awaiting_confirmation",
      stall_offer_pending: false,
    };
    // m21_readiness_stop
  } else if (
    m1CollectingTurn &&
    (m1CollectingTurn.bootstrapped ||
      m1CollectingTurn.plan ||
      m1CollectingTurn.ask_planned) &&
    agent_v2.current_phase !== "awaiting_confirmation" &&
    agent_v2.current_phase !== "delivered"
  ) {
    agent_v2 = { ...agent_v2, current_phase: "collecting_context" };
  }

  if (
    !candidateComplete &&
    advance.trigger_delivery &&
    !workingSession.main_delivery_done
  ) {
    agent_v2 = { ...agent_v2, current_phase: "awaiting_confirmation" };
  }

  // Segment-2 xhigh is async (phases/segment2 + Segment2AnalysisPreparing).
  // Gate confirm must not sync-block here — UI creates job + polls + display onComplete.
  if (advance.trigger_breakthrough_core) {
    console.info(
      "[agent] trigger_breakthrough_core in handleUserMessage — segment2 owned by phases/segment2 async job, skipping sync await",
    );
  }
  if (advance.trigger_synthesis) {
    console.info(
      "[agent] trigger_synthesis in handleUserMessage — synthesis owned by phases/segment2 async job + UI poll, skipping sync await",
    );
  }

  let finalContent = llmResponse.response;
  let escalationMeta: {
    escalation_lock?: boolean;
    wipe_after_ms?: number;
    unqualified_level?: number;
    paused?: boolean;
    refund_pass?: boolean;
  } = {};
  let replyOptions = sanitizeReplyOptions(llmResponse.options);
  let suggestRefund = Boolean(llmResponse.suggest_refund);
  let dyadGatePending = false;

  // Case C / S1-D-2: dyad chips held understanding confirm at opening; after skip/collect resume it.
  // Continuation now enters as an ordinary non-empty user operation; the held flag
  // still re-enters the confirm gate because the state machine alone may not.
  if (
    shouldResumeUnderstandingConfirmAfterDyad({
      held: workingSession.understanding_confirm_held_for_dyad === true,
      dyadOfferStatus: workingSession.dyad_offer_status,
      phase: normalizeAgentPhase(agent_v2.current_phase) ?? agent_v2.current_phase,
      understandingComplete: isUnderstandingComplete(agent_v2),
    })
  ) {
    agent_v2 = {
      ...agent_v2,
      current_phase: "awaiting_understanding_confirm",
      active_question_state: null,
    };
    workingSession = { ...workingSession, understanding_confirm_held_for_dyad: false };
  }

  // Stage-1 gate revise: user typed a correction while on the confirm card.
  // After Opening absorbs it, re-show the deterministic gate (don't leave a lone「好」bubble).
  if (
    revisingUnderstandingGate &&
    (normalizeAgentPhase(agent_v2.current_phase) ?? agent_v2.current_phase) === "opening" &&
    isUnderstandingComplete(agent_v2) &&
    resolveSessionHasProfile(workingSession)
  ) {
    agent_v2 = {
      ...agent_v2,
      current_phase: "awaiting_understanding_confirm",
      active_question_state: null,
    };
  }

  const phaseAfter = normalizeAgentPhase(agent_v2.current_phase) ?? agent_v2.current_phase;
  const envelopeFailedStayedOpening =
    advance.trigger_breakthrough_core && phaseAfter === "opening";
  const understandingGenerationFailed = Boolean(llmResponse.understanding_generation_failed);

  const openingReplyInput = {
    locale: sessionOutputLocale,
    agent: agent_v2,
    llmResponse: finalContent,
    understandingGenerationFailed,
    phaseAfter,
    envelopeFailedStayedOpening,
    dyadPath: {
      partner_bazi: workingSession.partner_bazi ?? null,
      pivot_chart_path: workingSession.pivot_chart_path ?? null,
      dyad_offer_status: workingSession.dyad_offer_status ?? null,
    },
  };

  const openingOwned = resolveOpeningTurnReply(openingReplyInput);
  if (openingOwned != null) finalContent = openingOwned;

  // Stage-1 dyad gate: after opening-owned rewrite; short-circuit free reply once per session.
  // S1-D-2 / Case C: do NOT require understanding_sufficient===false — rich binary prompts
  // often complete the three fields in one turn; NL "skip chart" must not bypass chips.
  const dyadHit = resolveDyadSpecificOther({
    modelFlag: llmResponse.dyad_specific_other,
    userText: userMessage,
    // LAB often keeps original_question as "(lab pipeline)"; still OR recent user turns.
    assistText: [
      workingSession.original_question,
      ...messagesWithUser
        .filter((m) => m.role === "user")
        .slice(-3)
        .map((m) => m.content),
    ]
      .filter((s) => typeof s === "string" && s.trim() && s.trim() !== "(lab pipeline)")
      .join("\n"),
  });
  if (
    shouldPresentDyadGate({
      openingTurn,
      understandingGenerationFailed,
      scopeSignal: llmResponse.scope_signal,
      dyadOfferStatus: workingSession.dyad_offer_status,
      dyadHit,
      jointDecision: workingSession.joint_decision === true,
    })
  ) {
    const gate = buildDyadGateTurn(sessionOutputLocale);
    finalContent = gate.response;
    replyOptions = [...gate.options];
    const heldConfirm =
      (normalizeAgentPhase(agent_v2.current_phase) ?? agent_v2.current_phase) ===
      "awaiting_understanding_confirm";
    workingSession = {
      ...workingSession,
      dyad_offer_status: gate.dyad_offer_status,
      ...(heldConfirm ? { understanding_confirm_held_for_dyad: true } : {}),
    };
    // Hold understanding confirm until collect/skip locks path (S1-D-2 / S1-D-5).
    if (heldConfirm) {
      agent_v2 = { ...agent_v2, current_phase: "opening" };
    }
    dyadGatePending = true;
  }

  // Collecting: chip/短答被模型忽略时，至少在正文前点名接住（不整段改写）。
  if (phaseForWire === "collecting_context" && phaseUserMessage.trim()) {
    const pickedForCatch = userPickedProvidedOption(sessionForAgent, phaseUserMessage);
    const beforeCatch = finalContent;
    finalContent = ensureCollectingCatchPrefix(finalContent, phaseUserMessage, {
      pickedOption: pickedForCatch,
      locale: sessionOutputLocale,
    });
    if (finalContent !== beforeCatch) {
      console.warn("[poju-collecting] prepended catch prefix — model reply lacked user-answer echo", {
        picked_option: pickedForCatch,
        question_status: clampedSignals.question_status,
      });
    }
  }

  // 单问题小状态机终局:session_action 驱动物理动作(锁/wipe);话术由模型按 stage 直出,不再盖固定文案。
  if (clampedSignals.session_action === "terminate_refund") {
    escalationMeta = {
      escalation_lock: true,
      wipe_after_ms: TERMINATE_REFUND_WIPE_MS,
      unqualified_level: 4,
      refund_pass: true,
    };
    agent_v2 = {
      ...agent_v2,
      escalation_locked_at: agent_v2.escalation_locked_at ?? new Date().toISOString(),
      escalation_lock_reason: "unqualified_l4",
    };
    replyOptions = undefined;
    suggestRefund = true;
  } else if (clampedSignals.session_action === "user_paused") {
    escalationMeta = {
      escalation_lock: false,
      paused: true,
    };
  }

  const advancedCleanly =
    dyadGatePending ||
    openingReplyIsComplete(openingReplyInput) ||
    Boolean(escalationMeta.unqualified_level) ||
    Boolean(escalationMeta.paused) ||
    (!envelopeFailedStayedOpening &&
      (phaseAfter === "awaiting_confirmation" ||
        phaseAfter === "delivered" ||
        phaseAfter === "tracking" ||
        (phaseAfter === "collecting_context" && hasQuestionCue(finalContent))));
  if (!advancedCleanly && !isPojuFailurePlaceholderMessage(finalContent)) {
    finalContent = appendForwardMove(finalContent, agent_v2, sessionOutputLocale, "continue");
  }

  const anchoredFromReply = extractAnchoredFactIdsFromAssistant(finalContent);
  if (anchoredFromReply.length > 0) {
    agent_v2 = {
      ...agent_v2,
      anchored_fact_ids: mergeAnchoredFactIds(agent_v2.anchored_fact_ids, anchoredFromReply),
    };
  }

  const metaphorsFromReply = extractUsedMetaphorsFromAssistant(finalContent);
  if (metaphorsFromReply.length > 0) {
    agent_v2 = {
      ...agent_v2,
      used_metaphors: mergeUsedMetaphors(agent_v2.used_metaphors, metaphorsFromReply),
    };
  }

  let storedAttestation = bindStoredAssistantAttestation(
    llmResponse.assistant_history_attestation,
    llmResponse.response,
    finalContent,
  );
  if (input.server_invoke && typeof window === "undefined") {
    try {
      const { signAssistantHistoryAttestation } = await import(
        /* webpackIgnore: true */
        "@/lib/poju/decision-authority/server/assistant-history-attestation"
      );
      storedAttestation =
        signAssistantHistoryAttestation(sessionForLlm.session_id, finalContent) ?? storedAttestation;
    } catch {
      /* keep the API-bound attestation if re-signing is unavailable */
    }
  }

  const assistantMessage: POJUMessage = {
    role: "assistant",
    content: finalContent,
    timestamp: new Date().toISOString(),
    options: replyOptions,
    meta: {
      llm_model: llmResponse.model,
      tokens_used: llmResponse.tokens_used,
      user_intent: llmResponse.user_intent,
      current_state: llmResponse.current_state,
      action_requested: llmResponse.action_requested,
      topic_drift_detected: llmResponse.topic_drift_detected,
      topic_drift_signal: llmResponse.topic_drift_signal,
      drift_reason: llmResponse.drift_reason ?? undefined,
      should_show_new_session_button: llmResponse.should_show_new_session_button,
      suggest_refund: suggestRefund,
      scope_mismatch: llmResponse.scope_signal === "out_of_scope" || undefined,
      ...(llmResponse.scope_signal === "out_of_scope" ? { kind: "scope_mismatch" as const } : {}),
      ...(escalationMeta.escalation_lock
        ? {
            escalation_lock: true as const,
            wipe_after_ms: escalationMeta.wipe_after_ms,
            unqualified_level: escalationMeta.unqualified_level,
            ...(escalationMeta.refund_pass ? { refund_pass: true as const } : {}),
          }
        : escalationMeta.paused
          ? { session_paused: true as const }
          : escalationMeta.unqualified_level
            ? { unqualified_level: escalationMeta.unqualified_level }
            : {}),
      contains_delivery: llmResponse.contains_delivery,
      tool_suggestion: linking.tool_suggestion ?? undefined,
      tool_suggestion_message_id: linking.tool_suggestion ? assistantMessageId : undefined,
      thinking_process: llmResponse.thinking_process,
      state_snapshot: buildAgentStateSnapshot(
        agent_v2,
        llmResponse.contains_delivery || workingSession.main_delivery_done,
      ),
      llm_debug: llmResponse.llm_debug,
      ...(understandingGenerationFailed ? { understanding_generation_failed: true as const } : {}),
      ...(!dyadGatePending &&
      (normalizeAgentPhase(agent_v2.current_phase) ?? agent_v2.current_phase) ===
        "awaiting_understanding_confirm"
        ? { understanding_gate_pending: true as const }
        : {}),
      ...(dyadGatePending ? { dyad_gate_pending: true as const } : {}),
      ...(isPojuEmptyGenerationMessage(finalContent)
        ? { kind: "generation_incomplete" as const }
        : isPojuInfrastructureFailureMessage(finalContent)
          ? { kind: "infra_busy" as const }
          : {}),
      ...(storedAttestation ? { assistant_history_attestation: storedAttestation } : {}),
    },
  };

  const nowIso = new Date().toISOString();
  const rollingExpiry = new Date(Date.now() + THIRTY_DAYS_MS).toISOString();
  const resolvedOriginalQuestion =
    agent_v2.original_question?.trim() || workingSession.original_question;

  let sessionOut = withSessionProfileFlags({
    ...workingSession,
    original_question: resolvedOriginalQuestion,
    messages: messagesWithUser,
    context_collected: {
      ...sessionBase.context_collected,
      ...(llmResponse.context_updates ?? {}),
    },
    actions: mergedActions,
    agent_v2,
    main_delivery_done: llmResponse.contains_delivery || workingSession.main_delivery_done,
    main_delivery:
      (llmResponse.main_delivery as POJUSessionState["main_delivery"]) || workingSession.main_delivery,
    tokens_used: workingSession.tokens_used + (llmResponse.tokens_used || 0),
    last_interaction_at: nowIso,
    expires_at: rollingExpiry,
    locked_provider:
      llmResponse.locked_provider ?? workingSession.locked_provider,
    locked_output_locale: persistLocked ?? sessionBase.locked_output_locale,
  });

  // M1 — Plan controls the actual sent question (post-LLM enforce / attach).
  // DC + Understanding + Plan already ran BEFORE the LLM call.
  if (m1CollectingTurn?.plan && m1CollectingTurn.authorized_question) {
    const { assertQuestionMatchesPlan } = await import(
      "@/lib/poju/decision-intake/question-generation"
    );
    const {
      guardAndAttachAuthorizedQuestion,
      releaseAuthorizedQuestionClaim,
    } = await import("@/lib/poju/decision-intake/adaptive-turn");
    const { classifyCollectionMode } = await import(
      "@/lib/poju/decision-intake/budget-ledger"
    );
    const { getClarificationCasApi } = await import(
      "@/lib/poju/decision-intake/clarification-cas-bridge"
    );
    const { reserveClarificationClaimCas, releaseClarificationClaimCas } =
      getClarificationCasApi();
    const matched = assertQuestionMatchesPlan(finalContent, m1CollectingTurn.plan);
    finalContent = matched.text;
    const lastUser = [...messagesWithUser]
      .reverse()
      .find((m) => m.role === "user" && !m.is_rejected);
    const turnId = lastUser?.client_id?.trim() || "unknown_turn";
    const plan = m1CollectingTurn.plan;
    const preGuard: POJUSessionState = {
      ...sessionOut,
      decision_context:
        m1CollectingTurn.session.decision_context ?? sessionOut.decision_context,
      decision_context_versions:
        m1CollectingTurn.session.decision_context_versions ??
        sessionOut.decision_context_versions,
      decision_context_idempotency_keys:
        m1CollectingTurn.session.decision_context_idempotency_keys ??
        sessionOut.decision_context_idempotency_keys,
      control_plane:
        m1CollectingTurn.session.control_plane ?? sessionOut.control_plane,
      decision_blueprint:
        m1CollectingTurn.session.decision_blueprint ?? sessionOut.decision_blueprint,
      decision_understanding:
        m1CollectingTurn.session.decision_understanding ??
        sessionOut.decision_understanding,
      adaptive_ask_plan: plan ?? sessionOut.adaptive_ask_plan,
      intake_ask_plan:
        m1CollectingTurn.session.intake_ask_plan ?? sessionOut.intake_ask_plan,
      session_revision:
        m1CollectingTurn.session.session_revision ?? sessionOut.session_revision,
      dc_write_revision:
        m1CollectingTurn.session.dc_write_revision ?? sessionOut.dc_write_revision,
      pending_answer_resolution:
        m1CollectingTurn.session.pending_answer_resolution !== undefined
          ? m1CollectingTurn.session.pending_answer_resolution
          : sessionOut.pending_answer_resolution,
      pending_intake_control:
        m1CollectingTurn.session.pending_intake_control !== undefined
          ? m1CollectingTurn.session.pending_intake_control
          : sessionOut.pending_intake_control,
      ...m1AuditFields(m1CollectingTurn.session, sessionOut),
      last_answer_event:
        m1CollectingTurn.session.last_answer_event ??
        m1CollectingTurn.answer_event ??
        sessionOut.last_answer_event,
      messages: messagesWithUser,
    };
    const outboundAssistant = { ...assistantMessage, client_id: assistantMessageId };
    let sessionForGuard: POJUSessionState = preGuard;
    let reserveBlocked = false;
    let clarificationReservation: { plan_id: string; claimed_at: string } | null =
      null;
    if (preGuard.decision_understanding?.last_sent_question?.plan_id === plan.plan_id) {
      if (candidateComplete) {
        finalContent =
          m1DisplayNaturalText ||
          m1NaturalReplyText ||
          pivotChatCopy(sessionOutputLocale).planner_blocked_no_ask;
      } else {
        const summary =
          m1CollectingTurn.understanding?.current_understanding.summary?.trim() ||
          "当前关键信息已足够。请确认以上理解是否正确；确认后进入下一阶段。";
        finalContent = `【理解确认】${summary}

如果以上理解正确，请回复确认；如需补充，请直接说明。`;
      }
      sessionOut = {
        ...preGuard,
        adaptive_ask_plan: null,
        messages: [...messagesWithUser, { ...outboundAssistant, content: finalContent }],
      };
      reserveBlocked = true;
    } else if (classifyCollectionMode(plan) === "clarification") {
      const localPrivatePathInput = {
        authority: input.__authoritativeLocalPrivateTurn,
        candidateComplete,
        keepClarificationAsk: false,
        session: preGuard,
        turnId,
        plan,
        turnPlan: m1CollectingTurn.plan,
        authorizedQuestion: m1CollectingTurn.authorized_question,
      };
      const localPrivateCandidatePath =
        localPrivateConflictClarificationIsCandidatePath(localPrivatePathInput);
      const localPrivateWorkingClaim =
        localPrivateCandidatePath &&
        localPrivateConflictClarificationMayClaimOnWorkingSession(
          localPrivatePathInput,
        );
      if (localPrivateCandidatePath) {
        if (
          !localPrivateWorkingClaim ||
          clarificationClaimHeld(preGuard, plan.plan_id)
        ) {
          if (candidateComplete) {
            finalContent =
              m1DisplayNaturalText ||
              m1NaturalReplyText ||
              pivotChatCopy(sessionOutputLocale).planner_blocked_no_ask;
          } else {
            const summary =
              m1CollectingTurn.understanding?.current_understanding.summary?.trim() ||
              "当前关键信息已足够。请确认以上理解是否正确；确认后进入下一阶段。";
            finalContent = `【理解确认】${summary}

如果以上理解正确，请回复确认；如需补充，请直接说明。`;
          }
          sessionOut = {
            ...preGuard,
            adaptive_ask_plan: null,
            messages: [...messagesWithUser, { ...outboundAssistant, content: finalContent }],
          };
          reserveBlocked = true;
        } else {
          sessionForGuard = preGuard;
        }
      } else {
        const reserved = await reserveClarificationClaimCas({
          session: preGuard,
          plan_id: plan.plan_id,
          now: nowIso,
        });
        if (!reserved.ok || !reserved.reservation) {
          // Reserve failed / foreign hold — do not durable-release another's claim.
          const released = releaseAuthorizedQuestionClaim(
            reserved.session,
            plan.plan_id,
            nowIso,
          );
          if (candidateComplete) {
            finalContent =
              m1DisplayNaturalText ||
              m1NaturalReplyText ||
              pivotChatCopy(sessionOutputLocale).planner_blocked_no_ask;
          } else {
            const summary =
              m1CollectingTurn.understanding?.current_understanding.summary?.trim() ||
              "当前关键信息已足够。请确认以上理解是否正确；确认后进入下一阶段。";
            finalContent = `【理解确认】${summary}

如果以上理解正确，请回复确认；如需补充，请直接说明。`;
          }
          sessionOut = {
            ...released,
            adaptive_ask_plan: null,
            messages: [...messagesWithUser, { ...outboundAssistant, content: finalContent }],
          };
          reserveBlocked = true;
        } else {
          clarificationReservation = reserved.reservation;
          sessionForGuard = reserved.session;
        }
      }
    }
    if (
      !reserveBlocked &&
      classifyCollectionMode(plan) === "clarification" &&
      localPrivateConflictClarificationMayClaimOnWorkingSession({
        authority: input.__authoritativeLocalPrivateTurn,
        candidateComplete,
        keepClarificationAsk: false,
        session: sessionForGuard,
        turnId,
        plan,
        turnPlan: m1CollectingTurn.plan,
        authorizedQuestion: m1CollectingTurn.authorized_question,
      }) &&
      clarificationClaimHeld(sessionForGuard, plan.plan_id)
    ) {
      if (candidateComplete) {
        finalContent =
          m1DisplayNaturalText ||
          m1NaturalReplyText ||
          pivotChatCopy(sessionOutputLocale).planner_blocked_no_ask;
      } else {
        const summary =
          m1CollectingTurn.understanding?.current_understanding.summary?.trim() ||
          "当前关键信息已足够。请确认以上理解是否正确；确认后进入下一阶段。";
        finalContent = `【理解确认】${summary}

如果以上理解正确，请回复确认；如需补充，请直接说明。`;
      }
      sessionOut = {
        ...sessionForGuard,
        adaptive_ask_plan: null,
        messages: [...messagesWithUser, { ...outboundAssistant, content: finalContent }],
      };
      reserveBlocked = true;
    }
    if (!reserveBlocked) {
      const guarded = guardAndAttachAuthorizedQuestion(
        sessionForGuard,
        plan,
        turnId,
        nowIso,
      );
      if (!guarded.attached) {
        let afterBlock = guarded.session;
        if (guarded.block_reason !== "plan_already_sent") {
          if (clarificationReservation) {
            const durable = await releaseClarificationClaimCas({
              session: guarded.session,
              plan_id: clarificationReservation.plan_id,
              claimed_at: clarificationReservation.claimed_at,
              now: nowIso,
            });
            afterBlock = durable.session;
          }
          afterBlock = releaseAuthorizedQuestionClaim(
            afterBlock,
            plan.plan_id,
            nowIso,
          );
        }
        if (candidateComplete) {
          finalContent =
            m1DisplayNaturalText ||
            m1NaturalReplyText ||
            pivotChatCopy(sessionOutputLocale).planner_blocked_no_ask;
        } else {
          const summary =
            m1CollectingTurn.understanding?.current_understanding.summary?.trim() ||
            "当前关键信息已足够。请确认以上理解是否正确；确认后进入下一阶段。";
          finalContent = `【理解确认】${summary}

如果以上理解正确，请回复确认；如需补充，请直接说明。`;
        }
        sessionOut = {
          ...afterBlock,
          adaptive_ask_plan: null,
          messages: [...messagesWithUser, { ...outboundAssistant, content: finalContent }],
        };
      } else {
        sessionOut = {
          ...guarded.session,
          messages: [...messagesWithUser, { ...outboundAssistant, content: finalContent }],
        };
      }
    }
  } else if (
    m1CollectingTurn &&
    !candidateComplete &&
    m1CollectingTurn.outcome !== "planner_blocked" &&
    !(
      !m1CollectingTurn.authorized_question &&
      Boolean(m1CollectingTurn.ask_error) &&
      (m1CollectingTurn.ask_error!.includes("understanding_exception") ||
        m1CollectingTurn.ask_error!.includes("planner_exception"))
    ) &&
    !m1CollectingTurn.authorized_question &&
    m1CollectingTurn.understanding &&
    m1CollectingTurn.understanding.readiness.can_ask === false
  ) {
    // Readiness stop — replace free-form ask with final understanding confirm.
    const summary =
      m1CollectingTurn.understanding?.current_understanding.summary?.trim() ||
      "当前关键信息已足够。请确认以上理解是否正确；确认后进入下一阶段。";
    finalContent = `【理解确认】${summary}

如果以上理解正确，请回复确认；如需补充，请直接说明。`;
    sessionOut = {
      ...sessionOut,
      decision_context:
        m1CollectingTurn.session.decision_context ?? sessionOut.decision_context,
      decision_blueprint:
        m1CollectingTurn.session.decision_blueprint ?? sessionOut.decision_blueprint,
      decision_understanding:
        m1CollectingTurn.session.decision_understanding ??
        sessionOut.decision_understanding,
      adaptive_ask_plan: null,
      intake_ask_plan:
        m1CollectingTurn.session.intake_ask_plan ?? sessionOut.intake_ask_plan,
      pending_answer_resolution:
        m1CollectingTurn.session.pending_answer_resolution !== undefined
          ? m1CollectingTurn.session.pending_answer_resolution
          : sessionOut.pending_answer_resolution,
      pending_intake_control:
        m1CollectingTurn.session.pending_intake_control !== undefined
          ? m1CollectingTurn.session.pending_intake_control
          : sessionOut.pending_intake_control,
      ...m1AuditFields(m1CollectingTurn.session, sessionOut),
      last_answer_event:
        m1CollectingTurn.session.last_answer_event ??
        m1CollectingTurn.answer_event ??
        sessionOut.last_answer_event,
      messages: [...messagesWithUser, { ...assistantMessage, content: finalContent }],
    };
  } else {
    sessionOut = {
      ...sessionOut,
      messages: [...messagesWithUser, assistantMessage],
    };
  }
  sessionOut = stampDecisionUnderstandingBoxOnLastUser(sessionOut);
  if (input.server_invoke?.skip_delivery_pipeline) return sessionOut;
  return maybeRunDeliveryPipeline(sessionOut, advance, sessionOutputLocale);
}

/** Return to opening for user-typed supplement — owned by phases/opening/control. */
// applyUnderstandingGateSupplement — re-exported from opening/control above

async function maybeRunDeliveryPipeline(
  session: POJUSessionState,
  advance: AdvanceResult,
  locale: string,
): Promise<POJUSessionState> {
  if (!advance.trigger_delivery || session.main_delivery_done) return session;
  if (session.agent_v2?.delivery_mode === "degraded") return session;
  try {
    return await runConfirmationPipeline(session, locale);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn("[agent] delivery pipeline failed, staying in confirmation:", e);
    if (!session.agent_v2) return session;
    const retryHint =
      msg === "PASS_REQUIRED" || msg === "PASS_LOGIN_REQUIRED"
        ? pivotChatCopy(locale).pass_required_for_deliverable
        : pivotChatCopy(locale).summary_or_deliverable_failed;
    const messages = [...session.messages];
    const last = messages[messages.length - 1];
    if (last?.role === "assistant") {
      messages[messages.length - 1] = { ...last, content: retryHint };
    }
    return {
      ...session,
      messages,
      pending_delivery_job_id: null,
      agent_v2: { ...session.agent_v2, current_phase: "awaiting_confirmation" },
    };
  }
}

/**
 * If the message violates rules, returns the session with rejection messages appended.
 * Call before optimistic user append; pass the same session `handleUserMessage` would see.
 */
export function tryHandleRuleRejection(
  session: POJUSessionState,
  userMessage: string,
  locale: string,
): POJUSessionState | null {
  if (userMessage.trim() === "__OPENING__" || userMessage.startsWith("[SYSTEM:")) return null;
  const ruleCheck = checkRuleViolation(userMessage, session);
  if (ruleCheck.violated && ruleCheck.type) {
    return handleRuleRejection(session, userMessage, ruleCheck.type, locale);
  }
  return null;
}

function handleRuleRejection(
  session: POJUSessionState,
  userMessage: string,
  ruleType: "too_long" | "jailbreak" | "spam",
  locale: string,
): POJUSessionState {
  const rejectionMessage = getRuleRejectionMessage(ruleType, locale);
  const nowIso = new Date().toISOString();
  const rollingExpiry = new Date(Date.now() + THIRTY_DAYS_MS).toISOString();
  return {
    ...session,
    messages: [
      ...session.messages,
      {
        role: "user",
        content: userMessage,
        timestamp: nowIso,
        is_rejected: true,
        rejection_type: ruleType,
      },
      {
        role: "assistant",
        content: rejectionMessage,
        timestamp: nowIso,
      },
    ],
    abuse_metrics: updateAbuseMetrics(session.abuse_metrics, ruleType),
    last_interaction_at: nowIso,
    expires_at: rollingExpiry,
  };
}

function updateAbuseMetrics(metrics: POJUSessionState["abuse_metrics"], type: "too_long" | "jailbreak" | "spam") {
  const updated = { ...metrics };
  switch (type) {
    case "too_long":
      updated.long_input_count += 1;
      break;
    case "jailbreak":
      updated.jailbreak_attempts += 1;
      break;
    case "spam":
      updated.duplicate_attempts += 1;
      break;
  }
  return updated;
}

/** Server/ops path — same field shape as callLLMViaAPI, no browser fetch. */
async function callPOJULLMDirect(input: {
  session: POJUSessionState;
  profile: UserProfile | null;
  base_analysis?: unknown | null;
  archive_data?: import("@/lib/archive/archive-service").POJUActionRecommendationsData | null;
  locale: string;
  signal?: AbortSignal;
  tool_injection_context?: string | null;
  attachment?: import("@/lib/poju/attachments/types").PojuChatAttachment | null;
  lab_prompt_capture?: import("@/lib/llm/phases/types").PhaseLLMInput["lab_prompt_capture"];
}): Promise<Awaited<ReturnType<typeof callLLMViaAPI>>> {
  const { callPOJULLM } = await import("@/lib/llm/poju-llm");
  const r = await callPOJULLM({
    session: input.session,
    profile: input.profile,
    base_analysis: input.base_analysis ?? null,
    archive_data: input.archive_data ?? null,
    locale: input.locale,
    tool_injection_context: input.tool_injection_context ?? null,
    signal: input.signal,
    attachment: input.attachment ?? null,
    lab_prompt_capture: input.lab_prompt_capture,
  });
  let assistant_history_attestation: AssistantHistoryAttestation | undefined;
  try {
    const { signAssistantHistoryAttestation } = await import(
      /* webpackIgnore: true */
      "@/lib/poju/decision-authority/server/assistant-history-attestation"
    );
    assistant_history_attestation = signAssistantHistoryAttestation(input.session.session_id, r.response) ?? undefined;
  } catch {
    assistant_history_attestation = undefined;
  }
  return {
    response: r.response,
    model: r.model,
    tokens_used: r.tokens_used,
    user_intent: r.user_intent,
    current_state: r.current_state,
    action_requested: r.action_requested ?? "continue_chat",
    topic_drift_detected: r.topic_drift_detected,
    topic_drift_signal: r.topic_drift_signal,
    drift_reason: r.drift_reason,
    should_show_new_session_button: r.should_show_new_session_button,
    context_updates: r.context_updates ?? {},
    contains_delivery: r.contains_delivery,
    main_delivery: r.main_delivery,
    new_actions: r.new_actions,
    agent_suggested_phase: r.agent_suggested_phase,
    current_summary: (r.current_summary as ContextSummary | null | undefined) ?? null,
    question_category: r.question_category ?? null,
    thinking_process: r.thinking_process,
    tool_suggestion: r.tool_suggestion ?? null,
    start_new_cycle: r.start_new_cycle,
    new_cycle_question: r.new_cycle_question,
    collection_progress: r.collection_progress,
    stall_offer: r.stall_offer,
    investigation_agenda: r.investigation_agenda,
    suggest_refund: r.suggest_refund,
    scope_signal: r.scope_signal ?? null,
    attachments_unlocked: r.attachments_unlocked,
    locked_provider: r.locked_provider,
    understanding: r.understanding ?? null,
    understanding_sufficient: r.understanding_sufficient,
    understanding_generation_failed: r.understanding_generation_failed,
    agenda_updates: r.agenda_updates,
    reply_quality: r.reply_quality,
    question_status: r.question_status,
    session_action: r.session_action,
    options: r.options,
    dyad_specific_other: r.dyad_specific_other,
    user_confirms_delivery: r.user_confirms_delivery,
    confirmation_signal: r.confirmation_signal,
    breakthrough_core_updates: r.breakthrough_core_updates ?? null,
    breakthrough_core: r.breakthrough_core ?? null,
    core_dilemma: r.core_dilemma ?? null,
    desired_direction: r.desired_direction ?? null,
    problem_summary: r.problem_summary ?? null,
    action_status_updates: r.action_status_updates,
    conversion_envelope_failed: r.conversion_envelope_failed,
    llm_debug: r.llm_debug,
    assistant_history_attestation,
  };
}

async function callLLMViaAPI(input: {
  session: POJUSessionState;
  profile: UserProfile | null;
  base_analysis?: unknown | null;
  archive_data?: import("@/lib/archive/archive-service").POJUActionRecommendationsData | null;
  locale: string;
  signal?: AbortSignal;
  tool_injection_context?: string | null;
  attachment?: import("@/lib/poju/attachments/types").PojuChatAttachment | null;
}): Promise<{
  response: string;
  model: string;
  tokens_used: number;
  user_intent: NonNullable<POJUMessage["meta"]>["user_intent"];
  current_state: NonNullable<POJUMessage["meta"]>["current_state"];
  action_requested: NonNullable<POJUMessage["meta"]>["action_requested"];
  topic_drift_detected: boolean;
  topic_drift_signal?: "none" | "edge" | "off_topic";
  drift_reason?: string | null;
  should_show_new_session_button?: boolean;
  context_updates: Record<string, unknown>;
  contains_delivery: boolean;
  main_delivery?: unknown;
  new_actions?: unknown[];
  agent_suggested_phase?: string;
  current_summary?: ContextSummary | null;
  question_category?: string | null;
  thinking_process?: string;
  tool_suggestion?: ToolSuggestionPayload | null;
  start_new_cycle?: boolean;
  new_cycle_question?: string | null;
  collection_progress?: "advancing" | "stalled" | "resistant" | null;
  stall_offer?: boolean;
  investigation_agenda?: unknown;
  suggest_refund?: boolean;
  scope_signal?: "in_scope" | "unclear" | "out_of_scope" | null;
  attachments_unlocked?: boolean;
  locked_provider?: string;
  understanding?: { sufficient: boolean; missing: string } | null;
  understanding_sufficient?: boolean;
  understanding_generation_failed?: boolean;
  agenda_updates?: { completed_in_this_turn?: string[] };
  reply_quality?: "clear" | "vague";
  question_status?: QuestionStatus;
  session_action?: SessionAction | null;
  options?: string[];
  dyad_specific_other?: boolean;
  user_confirms_delivery?: boolean;
  confirmation_signal?: "confirmed" | "wants_to_add" | "unclear";
  breakthrough_core_updates?: Partial<import("@/lib/poju/agent-state").BreakthroughCore> | null;
  breakthrough_core?: import("@/lib/poju/agent-state").BreakthroughCore | null;
  core_dilemma?: import("@/lib/poju/agent-state").CoreDilemma | null;
  desired_direction?: import("@/lib/poju/agent-state").DesiredDirection | null;
  problem_summary?: string | null;
  action_status_updates?: import("@/lib/poju/action-status-updates").ActionStatusPatch[];
  conversion_envelope_failed?: boolean;
  llm_debug?: import("@/lib/llm/llm-debug").LLMCallDebug;
  assistant_history_attestation?: AssistantHistoryAttestation;
  authoritative_session?: POJUSessionState;
}> {
  // base_analysis + full session stringify is often multi‑MB sync work — yield so
  // the optimistic user bubble can paint before we freeze the main thread.
  await yieldToBrowserPaint();
  const body = JSON.stringify({
    session: input.session,
    profile: input.profile,
    base_analysis: input.base_analysis ?? null,
    archive_data: input.archive_data ?? null,
    locale: input.locale,
    tool_injection_context: input.tool_injection_context ?? null,
    attachment: input.attachment ?? null,
  });

  const response = await fetch("/api/poju/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: input.signal,
  });

  const data = (await response.json().catch(() => ({}))) as LLMApiPayload & {
    error?: string;
    code?: string;
    message?: string;
    authoritative_session?: POJUSessionState;
  };
  if (
    data.error === "openrouter_provider_queue" ||
    (!response.ok && response.status === 503 && data.error !== "session_authority")
  ) {
    const err = new Error("openrouter_provider_queue");
    err.name = "OpenRouterProviderQueueError";
    throw err;
  }
  if (!response.ok) {
    const err = new Error(
      data.message || data.error || `/api/poju/chat returned HTTP ${response.status}`,
    );
    if (data.error === "session_authority" && typeof data.code === "string") {
      err.name = "SessionAuthorityError";
      (err as Error & { code?: string }).code = data.code;
    }
    throw err;
  }
  if (data.error) {
    throw new Error(String(data.error));
  }
  const mapped = mapLlmApiPayload(data, data.authoritative_session ?? input.session);
  if (data.authoritative_session && typeof data.authoritative_session === "object") {
    return { ...mapped, authoritative_session: data.authoritative_session };
  }
  return mapped;
}

function mapLlmApiPayload(
  data: LLMApiPayload,
  session: POJUSessionState,
): Awaited<ReturnType<typeof callLLMViaAPI>> {
  const text = data.response ?? data.reply;
  if (!text || typeof text !== "string") {
    throw new Error("missing `response` in /api/poju/chat JSON");
  }

  const wire = chatPayloadFromWire(data as Record<string, unknown>, {
    response: text,
    current_state: sessionStateHint(session),
  });

  return {
    response: text,
    model: typeof wire.model === "string" ? wire.model : "poju-chat-api",
    tokens_used: typeof wire.tokens_used === "number" ? wire.tokens_used : 0,
    user_intent: (wire.user_intent as NonNullable<POJUMessage["meta"]>["user_intent"]) ?? "unclear",
    current_state:
      (wire.current_state as NonNullable<POJUMessage["meta"]>["current_state"]) ??
      sessionStateHint(session),
    action_requested:
      (wire.action_requested as NonNullable<POJUMessage["meta"]>["action_requested"]) ??
      "continue_chat",
    topic_drift_detected: Boolean(wire.topic_drift_detected),
    topic_drift_signal:
      wire.topic_drift_signal === "edge" || wire.topic_drift_signal === "off_topic"
        ? wire.topic_drift_signal
        : "none",
    drift_reason: typeof wire.drift_reason === "string" ? wire.drift_reason : null,
    should_show_new_session_button: Boolean(wire.should_show_new_session_button),
    context_updates: (wire.context_updates as Record<string, unknown>) ?? {},
    contains_delivery: Boolean(wire.contains_delivery),
    main_delivery: wire.main_delivery,
    new_actions: wire.new_actions as unknown[] | undefined,
    agent_suggested_phase:
      typeof wire.agent_suggested_phase === "string" ? wire.agent_suggested_phase : undefined,
    current_summary: wire.current_summary as ContextSummary | null | undefined,
    question_category:
      typeof wire.question_category === "string" ? wire.question_category : null,
    thinking_process:
      typeof wire.thinking_process === "string" ? wire.thinking_process : undefined,
    tool_suggestion: parseToolSuggestionPayload(wire.tool_suggestion),
    start_new_cycle: wire.start_new_cycle === true,
    new_cycle_question:
      typeof wire.new_cycle_question === "string" ? wire.new_cycle_question : null,
    collection_progress: parseCollectionProgress(wire.collection_progress),
    stall_offer: wire.stall_offer === true,
    investigation_agenda: wire.investigation_agenda ?? null,
    suggest_refund: wire.suggest_refund === true,
    scope_signal:
      wire.scope_signal === "in_scope" ||
      wire.scope_signal === "unclear" ||
      wire.scope_signal === "out_of_scope"
        ? wire.scope_signal
        : null,
    attachments_unlocked: wire.attachments_unlocked === true ? true : undefined,
    locked_provider:
      typeof wire.locked_provider === "string" && wire.locked_provider.trim()
        ? wire.locked_provider.trim()
        : undefined,
    understanding:
      wire.understanding &&
      typeof wire.understanding === "object" &&
      !Array.isArray(wire.understanding)
        ? {
            sufficient: Boolean((wire.understanding as { sufficient?: unknown }).sufficient),
            missing: String((wire.understanding as { missing?: unknown }).missing ?? ""),
          }
        : null,
    understanding_sufficient:
      typeof wire.understanding_sufficient === "boolean" ? wire.understanding_sufficient : undefined,
    understanding_generation_failed:
      wire.understanding_generation_failed === true ? true : undefined,
    agenda_updates:
      wire.agenda_updates &&
      typeof wire.agenda_updates === "object" &&
      !Array.isArray(wire.agenda_updates)
        ? (wire.agenda_updates as { completed_in_this_turn?: string[] })
        : undefined,
    reply_quality:
      wire.reply_quality === "clear" || wire.reply_quality === "vague"
        ? wire.reply_quality
        : undefined,
    question_status:
      wire.question_status === "satisfied" ||
      wire.question_status === "retry" ||
      wire.question_status === "escalate" ||
      wire.question_status === "terminal"
        ? wire.question_status
        : undefined,
    session_action:
      wire.session_action === "terminate_refund" || wire.session_action === "user_paused"
        ? wire.session_action
        : wire.session_action === null
          ? null
          : undefined,
    options: sanitizeReplyOptions(wire.options),
    dyad_specific_other:
      wire.dyad_specific_other === true
        ? true
        : wire.dyad_specific_other === false
          ? false
          : undefined,
    user_confirms_delivery:
      typeof wire.user_confirms_delivery === "boolean" ? wire.user_confirms_delivery : undefined,
    confirmation_signal:
      wire.confirmation_signal === "confirmed" ||
      wire.confirmation_signal === "wants_to_add" ||
      wire.confirmation_signal === "unclear"
        ? wire.confirmation_signal
        : undefined,
    breakthrough_core_updates:
      wire.breakthrough_core_updates &&
      typeof wire.breakthrough_core_updates === "object" &&
      !Array.isArray(wire.breakthrough_core_updates)
        ? (wire.breakthrough_core_updates as Partial<import("@/lib/poju/agent-state").BreakthroughCore>)
        : null,
    breakthrough_core:
      wire.breakthrough_core &&
      typeof wire.breakthrough_core === "object" &&
      !Array.isArray(wire.breakthrough_core)
        ? (wire.breakthrough_core as import("@/lib/poju/agent-state").BreakthroughCore)
        : null,
    core_dilemma:
      wire.core_dilemma &&
      typeof wire.core_dilemma === "object" &&
      !Array.isArray(wire.core_dilemma)
        ? (wire.core_dilemma as import("@/lib/poju/agent-state").CoreDilemma)
        : null,
    desired_direction:
      wire.desired_direction &&
      typeof wire.desired_direction === "object" &&
      !Array.isArray(wire.desired_direction)
        ? (wire.desired_direction as import("@/lib/poju/agent-state").DesiredDirection)
        : null,
    problem_summary:
      typeof wire.problem_summary === "string" ? wire.problem_summary : null,
    action_status_updates: Array.isArray(wire.action_status_updates)
      ? parseActionStatusUpdates({ action_status_updates: wire.action_status_updates })
      : undefined,
    conversion_envelope_failed:
      typeof wire.conversion_envelope_failed === "boolean" ? wire.conversion_envelope_failed : undefined,
    llm_debug:
      wire.llm_debug && typeof wire.llm_debug === "object" && !Array.isArray(wire.llm_debug)
        ? (wire.llm_debug as import("@/lib/llm/llm-debug").LLMCallDebug)
        : undefined,
    assistant_history_attestation: bindStoredAssistantAttestation(
      wire.assistant_history_attestation,
      text,
      text,
    ),
  };
}

function parseToolSuggestionPayload(raw: unknown): ToolSuggestionPayload | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const tool = typeof o.tool === "string" ? o.tool.trim().toLowerCase() : "";
  if (tool !== "glyph" && tool !== "syncro" && tool !== "match") return null;
  const trigger_context = typeof o.trigger_context === "string" ? o.trigger_context.trim() : "";
  if (!trigger_context) return null;
  return {
    tool: tool as ToolSuggestionPayload["tool"],
    trigger_context,
    value_prop: typeof o.value_prop === "string" ? o.value_prop : undefined,
    prefill:
      o.prefill && typeof o.prefill === "object" && !Array.isArray(o.prefill)
        ? (o.prefill as Record<string, unknown>)
        : undefined,
  };
}

function sessionStateHint(session: POJUSessionState) {
  const phase = session.agent_v2?.current_phase;
  if (session.main_delivery_done || phase === "delivered") return "tracking" as const;
  if (phase === "awaiting_confirmation") return "awaiting_confirmation" as const;
  if (phase === "awaiting_understanding_confirm") return "awaiting_understanding_confirm" as const;
  if (phase === "opening") return "opening" as const;
  return "collecting_context" as const;
}
