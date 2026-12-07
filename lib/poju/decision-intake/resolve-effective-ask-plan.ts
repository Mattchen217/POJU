/**
 * Resolve the currently authorized collecting ask for assistant presentation.
 *
 * Prefer the turn-returned plan only while readiness still allows asks (or the
 * plan is an active pending clarification/control ask). Never treat a leftover
 * `next_question_plan` as authorized unless it still matches a live last_sent /
 * adaptive_ask_plan authorization while readiness still allows asks.
 */

import type { POJUSessionState } from "@/lib/poju/types";
import type { AdaptiveQuestionPlan } from "@/lib/poju/decision-intake/types";
import { isActivePendingAnswerResolution } from "@/lib/poju/decision-intake/pending-answer-resolution";
import { isActivePendingIntakeControl } from "@/lib/poju/decision-intake/pending-intake-control";

export function resolveEffectiveAskPlan(input: {
  turn_plan?: AdaptiveQuestionPlan | null;
  session: POJUSessionState;
}): AdaptiveQuestionPlan | null {
  const session = input.session;

  const pending = session.pending_answer_resolution;
  if (isActivePendingAnswerResolution(pending) && pending?.clarification_plan) {
    return pending.clarification_plan;
  }

  const control = session.pending_intake_control;
  if (isActivePendingIntakeControl(control) && control?.clarification_plan) {
    return control.clarification_plan;
  }

  const understanding = session.decision_understanding;
  if (!understanding) return null;

  // Readiness stop: do not resurrect turn.plan / next_question_plan leftovers.
  if (understanding.readiness.can_ask === false) return null;

  if (input.turn_plan) return input.turn_plan;

  const next = understanding.next_question_plan;
  if (!next) return null;

  const lastSentId = understanding.last_sent_question?.plan_id ?? null;
  const adaptiveAskId = session.adaptive_ask_plan?.plan_id ?? null;
  if (lastSentId === next.plan_id || adaptiveAskId === next.plan_id) {
    return next;
  }

  return null;
}
