/**
 * Resolve the user-visible *authorized ask* from an already-effective plan.
 *
 * DI21-G: this helper validates only the formal investigation question.
 * It must never decide whether Primary `model_response_text` is displayable,
 * and must never require the natural reply to embed `plan.question_text`.
 *
 * Natural reply composition belongs in `composeCollectingAssistantContent`
 * (agent / tests), not here.
 */

import type { AdaptiveQuestionPlan } from "@/lib/poju/decision-intake/types";
import {
  assertPlanQuestionTextValid,
  assertQuestionMatchesPlan,
} from "@/lib/poju/decision-intake/question-generation";
import { pivotChatCopy } from "@/lib/poju/pivot-chat-copy";

export type AuthorizedAskBubble =
  | { kind: "ask"; text: string }
  | { kind: "fail_closed"; reason: string };

/** @deprecated Prefer localizedM1AskFailClosedBubble(locale). Zh fallback for legacy imports. */
export const M1_ASK_FAIL_CLOSED_BUBBLE =
  "【系统】当前仍有未完成的必要调查项，但本轮未能生成合规的授权提问。会话仍在收集中，请重试或换一种表述。";

/** @deprecated Prefer localizedM1AskFailClosedNote(locale). */
export const M1_ASK_FAIL_CLOSED_NOTE =
  "【系统】本轮正式调查问题未能完成授权；上述理解回复仍然有效，会话仍在收集中。";

/** @deprecated Prefer localizedM1UnderstandingModelFailedBubble(locale). */
export const M1_UNDERSTANDING_MODEL_FAILED_BUBBLE =
  "【系统】本轮理解引擎未能给出合规回复。你的回答已保存，会话仍在收集中——请重试一次，或换一种表述。";

export function localizedM1AskFailClosedBubble(locale?: string | null): string {
  return pivotChatCopy(locale ?? "zh").planner_blocked_no_ask;
}

export function localizedM1AskFailClosedNote(locale?: string | null): string {
  return pivotChatCopy(locale ?? "zh").ask_auth_failed_note;
}

export function localizedM1UnderstandingModelFailedBubble(
  locale?: string | null,
): string {
  return pivotChatCopy(locale ?? "zh").understanding_model_failed;
}

/**
 * Compose collecting assistant content from independently validated pieces.
 *
 * A = natural Primary reply (optional)
 * C = authorized ask OR readiness confirm OR fail-closed note
 * Never lets an unauthorized preference become the ask.
 */
export function composeCollectingAssistantContent(input: {
  model_response_text?: string | null;
  ask_bubble?: AuthorizedAskBubble | null;
  readiness_confirm?: string | null;
  /** When Primary itself failed and no salvage natural reply exists. */
  model_failed_fallback?: string | null;
  /** Session / output locale for fail-closed chrome. */
  locale?: string | null;
}): {
  content: string;
  kind: "ask" | "fail_closed" | "readiness_confirm" | "natural_only" | "model_failed";
  natural_reply_displayed: boolean;
  authorized_ask_displayed: boolean;
} {
  const locale = input.locale ?? "zh";
  const askFailNote = localizedM1AskFailClosedNote(locale);
  const askFailBubble = localizedM1AskFailClosedBubble(locale);
  const understandingFailBubble =
    localizedM1UnderstandingModelFailedBubble(locale);
  const natural = input.model_response_text?.trim() || "";
  const readiness = input.readiness_confirm?.trim() || "";
  const ask =
    input.ask_bubble?.kind === "ask" ? input.ask_bubble.text.trim() : "";
  const askFailed = input.ask_bubble?.kind === "fail_closed";

  if (ask) {
    if (natural) {
      return {
        content: `${natural}\n\n${ask}`,
        kind: "ask",
        natural_reply_displayed: true,
        authorized_ask_displayed: true,
      };
    }
    return {
      content: ask,
      kind: "ask",
      natural_reply_displayed: false,
      authorized_ask_displayed: true,
    };
  }

  if (readiness) {
    if (natural) {
      return {
        content: `${natural}\n\n${readiness}`,
        kind: "readiness_confirm",
        natural_reply_displayed: true,
        authorized_ask_displayed: false,
      };
    }
    return {
      content: readiness,
      kind: "readiness_confirm",
      natural_reply_displayed: false,
      authorized_ask_displayed: false,
    };
  }

  if (natural) {
    if (askFailed) {
      return {
        content: `${natural}\n\n${askFailNote}`,
        kind: "fail_closed",
        natural_reply_displayed: true,
        authorized_ask_displayed: false,
      };
    }
    return {
      content: natural,
      kind: "natural_only",
      natural_reply_displayed: true,
      authorized_ask_displayed: false,
    };
  }

  if (askFailed) {
    return {
      content: askFailBubble,
      kind: "fail_closed",
      natural_reply_displayed: false,
      authorized_ask_displayed: false,
    };
  }

  const fallback =
    input.model_failed_fallback?.trim() || understandingFailBubble;
  return {
    content: fallback,
    kind: "model_failed",
    natural_reply_displayed: false,
    authorized_ask_displayed: false,
  };
}

/**
 * Map an authorized-ask bubble decision to the final assistant content agent shows.
 * Prefer `composeCollectingAssistantContent` for DI21-G paths that also carry
 * a natural Primary reply.
 */
export function renderAuthorizedAskAssistantBubble(input: {
  bubble: AuthorizedAskBubble;
  readiness_summary?: string | null;
  model_response_text?: string | null;
  /** Session / output locale — required for non-zh fail-closed chrome. */
  locale?: string | null;
}): { kind: "ask" | "fail_closed" | "readiness_confirm" | "natural_only" | "model_failed"; content: string } {
  return composeCollectingAssistantContent({
    model_response_text: input.model_response_text,
    ask_bubble: input.bubble,
    readiness_confirm: null,
    locale: input.locale,
  });
}

export function resolveAuthorizedAskBubble(input: {
  plan: AdaptiveQuestionPlan;
  authorized_question?: string | null;
  /** Accepted for call-site compatibility; ignored for display gating. */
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
  return { kind: "ask", text: planSelf.text };
}
