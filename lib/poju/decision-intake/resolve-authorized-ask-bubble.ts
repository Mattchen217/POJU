/**
 * Resolve the user-visible collecting ask bubble from an already-effective plan.
 *
 * `resolveEffectiveAskPlan` proves the plan is still live. This helper proves
 * the *text* shown to the user is that plan (or a Primary reply that matches it
 * without a second unauthorized investigation question).
 * Unverified `authorized_question` / divergent Primary text must never win.
 */

import type { AdaptiveQuestionPlan } from "@/lib/poju/decision-intake/types";
import {
  assertPlanQuestionTextValid,
  assertQuestionMatchesPlan,
  primaryReplyHasSecondInvestigationQuestion,
} from "@/lib/poju/decision-intake/question-generation";

export type AuthorizedAskBubble =
  | { kind: "ask"; text: string }
  | { kind: "fail_closed"; reason: string };

/** User-visible fail-closed bubble when an effective plan has invalid ask text. */
export const M1_ASK_FAIL_CLOSED_BUBBLE =
  "【系统】当前仍有未完成的必要调查项，但本轮未能生成合规的授权提问。会话仍在收集中，请重试或换一种表述。";

/**
 * Map an authorized-ask bubble decision to the final assistant content agent shows.
 * Keeps fail-closed / readiness / ask wording in one place for regression tests.
 */
export function renderAuthorizedAskAssistantBubble(input: {
  bubble: AuthorizedAskBubble;
  readiness_summary?: string | null;
}): { kind: "ask" | "fail_closed" | "readiness_confirm"; content: string } {
  if (input.bubble.kind === "ask") {
    return { kind: "ask", content: input.bubble.text };
  }
  return { kind: "fail_closed", content: M1_ASK_FAIL_CLOSED_BUBBLE };
}

export function resolveAuthorizedAskBubble(input: {
  plan: AdaptiveQuestionPlan;
  authorized_question?: string | null;
  model_response_text?: string | null;
}): AuthorizedAskBubble {
  const planSelf = assertPlanQuestionTextValid(input.plan);
  if (!planSelf.ok) {
    return { kind: "fail_closed", reason: planSelf.reason };
  }

  // Authoritative ask text is always the validated plan question. An
  // authorized_question string may only confirm a match — never replace it
  // with divergent wording when the match fails.
  const authQ = input.authorized_question?.trim() || "";
  if (authQ) {
    assertQuestionMatchesPlan(authQ, input.plan);
  }
  const askText = planSelf.text;

  const modelReply = input.model_response_text?.trim() || "";
  if (!modelReply) {
    return { kind: "ask", text: askText };
  }

  const modelAsPlan = assertQuestionMatchesPlan(modelReply, input.plan);
  // Keep Primary wording only when it embeds the full validated plan ask exactly
  // once and carries no other investigation question before or after it.
  // Shared template prefixes alone must not promote a different candidate.
  if (
    modelAsPlan.ok &&
    modelReply.includes(askText) &&
    !primaryReplyHasSecondInvestigationQuestion(modelReply, askText)
  ) {
    return { kind: "ask", text: modelReply };
  }
  return { kind: "ask", text: askText };
}
