/**
 * Resolve the user-visible collecting ask bubble from an already-effective plan.
 *
 * `resolveEffectiveAskPlan` proves the plan is still live. This helper proves
 * the *text* shown to the user is that plan (or a Primary reply that matches it).
 * Unverified `authorized_question` / divergent Primary text must never win.
 */

import type { AdaptiveQuestionPlan } from "@/lib/poju/decision-intake/types";
import { assertQuestionMatchesPlan } from "@/lib/poju/decision-intake/question-generation";

export type AuthorizedAskBubble =
  | { kind: "ask"; text: string }
  | { kind: "fail_closed"; reason: string };

export function resolveAuthorizedAskBubble(input: {
  plan: AdaptiveQuestionPlan;
  authorized_question?: string | null;
  model_response_text?: string | null;
}): AuthorizedAskBubble {
  const planText = input.plan.question_text?.trim() ?? "";
  if (!planText) {
    return { kind: "fail_closed", reason: "empty_plan_question" };
  }
  const planSelf = assertQuestionMatchesPlan(planText, input.plan);
  if (!planSelf.ok) {
    return { kind: "fail_closed", reason: planSelf.reason };
  }

  // Authoritative ask text is always the validated plan question. An
  // authorized_question string may only confirm that match — never replace it
  // with divergent wording when the match fails.
  const authQ = input.authorized_question?.trim() || "";
  if (authQ) {
    assertQuestionMatchesPlan(authQ, input.plan);
    // Match outcome intentionally unused for wording: ok → plan text;
    // fail → still plan text (never the divergent authQ).
  }
  const askText = planSelf.text;

  const modelReply = input.model_response_text?.trim() || "";
  if (!modelReply) {
    return { kind: "ask", text: askText };
  }

  const modelAsPlan = assertQuestionMatchesPlan(modelReply, input.plan);
  // Keep Primary wording only when it embeds the full validated plan ask.
  // Shared template prefixes (first 16 chars) must not promote a different
  // candidate question into the user-visible bubble.
  if (modelAsPlan.ok && modelReply.includes(askText)) {
    return { kind: "ask", text: modelReply };
  }
  return { kind: "ask", text: askText };
}
