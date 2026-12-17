/**
 * DI21-G-R1 / R2 — when formal ask authorization fails for this turn, keep
 * Primary natural reply + updated Understanding, but invalidate only the
 * rejected plan by plan_id (do not wipe unrelated pending control / resolution
 * plans). Partial audit enums must distinguish preference vs candidate failure.
 */

import type { POJUSessionState } from "@/lib/poju/types";
import type {
  AdaptiveQuestionPlan,
  AdaptiveTurnResult,
  AdaptiveTurnSuggestedReply,
  PrimaryPartialSubstatus,
  UnderstandingState,
} from "@/lib/poju/decision-intake/types";
import {
  clearInvestigationPathSelectedPair,
  type StoredInvestigationPath,
} from "@/lib/poju/decision-intake/report-need-primary-contract";

export type InvalidateUnauthorizedAskPlanInput = {
  session: POJUSessionState;
  /** Understanding already updated by Primary this turn (must be preserved). */
  understanding: UnderstandingState;
  /** Rejected ordinary investigation plan (if any). */
  rejected_plan: AdaptiveQuestionPlan | null;
  model_response_text?: string;
  suggested_replies?: AdaptiveTurnSuggestedReply[];
  ask_error: string;
  profile_hash?: string | null;
  answer_event?: AdaptiveTurnResult["answer_event"];
  /** Preserve other AdaptiveTurnResult fields from the pre-enrich result. */
  base: AdaptiveTurnResult;
  /**
   * Explicit partial audit from the call site. `natural_response: "validated"`
   * must mean `validatePrimaryNaturalResponse` already passed — never inferred
   * from non-empty trim alone inside this helper.
   */
  primary_partial: PrimaryPartialSubstatus;
};

function clearMatchingPlan<T extends { plan_id?: string } | null | undefined>(
  plan: T,
  rejectedId: string | null,
): T | null {
  if (!plan || !rejectedId) return plan ?? null;
  if (plan.plan_id === rejectedId) return null;
  return plan;
}

/** Construct audit enums without side effects or privacy payloads. */
export function makePrimaryPartialSubstatus(
  partial: PrimaryPartialSubstatus,
): PrimaryPartialSubstatus {
  return { ...partial };
}

/**
 * Why model prefs were cleared before Code Gate authorization (DI21-G-R5).
 * Do not collapse placeholder override into post-DC candidate rejection.
 */
export type CodeGatePrefClearCause =
  | "candidate_rejected_after_dc"
  | "gate_overrode_placeholder"
  | "parser_preferences_invalid";

/**
 * DI21-G-R5 — when Code Gate authorizes after model prefs were cleared,
 * map the *reason* prefs were cleared (not merely that the array is empty).
 */
export function auditWhenCodeGateAuthorized(input: {
  clear_cause: CodeGatePrefClearCause;
}): Pick<
  PrimaryPartialSubstatus,
  "question_preferences" | "post_dc_candidate_validation" | "formal_ask"
> {
  switch (input.clear_cause) {
    case "candidate_rejected_after_dc":
      return {
        question_preferences: "valid",
        post_dc_candidate_validation: "rejected",
        formal_ask: "authorized",
      };
    case "gate_overrode_placeholder":
      // Candidate membership passed; wording was deliberately replaced by Gate.
      return {
        question_preferences: "valid",
        post_dc_candidate_validation: "passed",
        formal_ask: "authorized",
      };
    case "parser_preferences_invalid":
      return {
        question_preferences: "invalid",
        post_dc_candidate_validation: "not_required",
        formal_ask: "authorized",
      };
  }
}

/**
 * Build AdaptiveTurnResult for ask-authorization rejection with Session/plan
 * consistency. Pending intake-control / answer-resolution plans with a
 * different plan_id are left untouched.
 */
/**
 * Ordinary final-send guard rejected a plan that was never attached.
 * Clear matching adaptive / next_question plans and Path selected pair only
 * when they still correspond to this rejected plan. Preserve last_sent,
 * budget, and dedicated clarification / pending-control plans with other IDs.
 */
export function invalidateOrdinaryUnsentAskPlan(input: {
  session: POJUSessionState;
  rejected_plan: AdaptiveQuestionPlan;
  reason: string;
}): POJUSessionState {
  const planId = input.rejected_plan.plan_id?.trim() || "";
  if (!planId) return input.session;
  const understanding = input.session.decision_understanding;
  const adaptive_ask_plan =
    input.session.adaptive_ask_plan?.plan_id === planId
      ? null
      : input.session.adaptive_ask_plan;
  if (!understanding) {
    return { ...input.session, adaptive_ask_plan };
  }
  const next_question_plan =
    understanding.next_question_plan?.plan_id === planId
      ? null
      : understanding.next_question_plan;

  const path = understanding.investigation_path;
  let investigation_path = path;
  if (path) {
    const pathNeed = path.selected_need_id?.trim() || null;
    const pathQuestion = path.formal_question ?? null;
    const planNeeds = Array.isArray(input.rejected_plan.need_ids)
      ? input.rejected_plan.need_ids
      : [];
    const needMatches =
      pathNeed != null && planNeeds.some((id) => id === pathNeed);
    const questionMatches =
      pathQuestion != null &&
      pathQuestion === input.rejected_plan.question_text;
    if (needMatches && questionMatches) {
      investigation_path = clearInvestigationPathSelectedPair({
        path,
        reason: input.reason,
      }) as typeof path;
    }
  }

  return {
    ...input.session,
    adaptive_ask_plan,
    decision_understanding: {
      ...understanding,
      next_question_plan,
      ...(investigation_path
        ? { investigation_path }
        : path
          ? { investigation_path: path }
          : {}),
      // last_sent_question + budget intentionally unchanged.
    },
  };
}

export function buildAskAuthorizationRejectedResult(
  input: InvalidateUnauthorizedAskPlanInput,
): AdaptiveTurnResult {
  const rejectedId = input.rejected_plan?.plan_id?.trim() || null;
  // H2-R3: formal ask rejected ⇒ Path selected pair must not look "chosen".
  // Preserve StoredInvestigationPath version / context identity.
  const priorPath = input.understanding.investigation_path;
  const clearedPath = clearInvestigationPathSelectedPair({
    path: priorPath,
    reason: "ask_authorization_rejected",
  });
  const nextUnderstanding: UnderstandingState = {
    ...input.understanding,
    next_question_plan: clearMatchingPlan(
      input.understanding.next_question_plan,
      rejectedId,
    ),
    ...(clearedPath
      ? { investigation_path: clearedPath as StoredInvestigationPath }
      : {}),
  };
  const nextSession: POJUSessionState = {
    ...input.session,
    decision_understanding: nextUnderstanding,
    adaptive_ask_plan: clearMatchingPlan(
      input.session.adaptive_ask_plan,
      rejectedId,
    ),
  };
  return {
    ...input.base,
    session: nextSession,
    understanding: nextUnderstanding,
    plan: null,
    authorized_question: null,
    outcome: "ask_authorization_rejected",
    ask_error: input.ask_error,
    model_response_text: input.model_response_text,
    suggested_replies: input.suggested_replies,
    profile_hash: input.profile_hash ?? input.base.profile_hash,
    understanding_model_status: "model_success",
    answer_event:
      input.answer_event !== undefined
        ? input.answer_event
        : input.base.answer_event,
    primary_partial: makePrimaryPartialSubstatus(input.primary_partial),
  };
}
