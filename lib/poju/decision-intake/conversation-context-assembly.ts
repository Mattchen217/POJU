/**
 * Continuous decision-conversation context for Understanding Response.
 * Prefer full chronological history; budgeted compression only when needed.
 * Never invent RealityFacts from compressed summaries.
 */

import type { POJUMessage, POJUSessionState } from "@/lib/poju/types";

export const UNDERSTANDING_CONTEXT_CHAR_BUDGET = 48_000;
export const UNDERSTANDING_CONTEXT_ASSEMBLY_VERSION = "continuous_v1" as const;

export type AssembledHistoryTurn = {
  turn_id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string | null;
  compressed: boolean;
  original_char_count: number;
};

export type ConversationContextAssembly = {
  original_decision_question: string;
  history: AssembledHistoryTurn[];
  diagnostics: {
    assembly_version: typeof UNDERSTANDING_CONTEXT_ASSEMBLY_VERSION;
    message_total: number;
    history_turns_emitted: number;
    raw_char_estimate: number;
    emitted_char_estimate: number;
    compressed_turn_count: number;
    truncated_turn_count: number;
    preserved_turn_ids: string[];
    budget_chars: number;
    session_revision_hint: {
      context_id: string | null;
      context_version: number | null;
      understanding_id: string | null;
    };
  };
};

function asTurnId(m: POJUMessage, index: number): string {
  const cid = typeof m.client_id === "string" ? m.client_id.trim() : "";
  if (cid) return cid;
  const ts = typeof m.timestamp === "string" ? m.timestamp : "";
  return `msg_${index}_${m.role}_${ts || "na"}`;
}

function compressText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  if (maxChars < 80) return trimmed.slice(0, maxChars);
  const head = Math.floor(maxChars * 0.62);
  const tail = Math.max(24, maxChars - head - 17);
  return `${trimmed.slice(0, head)}\n…[compressed]…\n${trimmed.slice(-tail)}`;
}

/**
 * Assemble continuous Q&A history for the Understanding model.
 * Keeps original_question + every user/assistant turn in order.
 * When over budget: compress older assistant turns first, then older user turns
 * (never drop latest turn; never rewrite user answers into new facts).
 */
export function assembleConversationContextForUnderstanding(input: {
  session: POJUSessionState;
  decision_question?: string | null;
  budget_chars?: number;
}): ConversationContextAssembly {
  const budget = input.budget_chars ?? UNDERSTANDING_CONTEXT_CHAR_BUDGET;
  const original_decision_question = (
    input.decision_question ||
    input.session.original_question ||
    input.session.decision_context?.definition?.decision_question ||
    ""
  ).trim();

  const rawMessages = (input.session.messages ?? []).filter(
    (m) =>
      (m.role === "user" || m.role === "assistant") &&
      !m.is_rejected &&
      m.meta?.kind !== "welcome",
  );

  const base: AssembledHistoryTurn[] = rawMessages.map((m, index) => {
    const content = String(m.content ?? "").trim();
    return {
      turn_id: asTurnId(m, index),
      role: m.role as "user" | "assistant",
      content,
      timestamp: typeof m.timestamp === "string" ? m.timestamp : null,
      compressed: false,
      original_char_count: content.length,
    };
  });

  const sizeOf = (turns: AssembledHistoryTurn[]) =>
    turns.reduce((n, t) => n + t.content.length + 48, 0) +
    original_decision_question.length;

  let history = base.map((t) => ({ ...t }));
  let compressed_turn_count = 0;
  let truncated_turn_count = 0;

  // Pass 1: compress older assistant turns (keep last 2 assistants full).
  if (sizeOf(history) > budget) {
    const assistantIdx = history
      .map((t, i) => (t.role === "assistant" ? i : -1))
      .filter((i) => i >= 0);
    const protect = new Set(assistantIdx.slice(-2));
    for (let i = 0; i < history.length; i++) {
      if (sizeOf(history) <= budget) break;
      if (!protect.has(i) && history[i]!.role === "assistant" && history[i]!.content.length > 360) {
        const next = compressText(history[i]!.content, 360);
        if (next !== history[i]!.content) {
          history[i] = { ...history[i]!, content: next, compressed: true };
          compressed_turn_count += 1;
        }
      }
    }
  }

  // Pass 2: compress older user turns (keep last 3 users + any "correct/改" signals fuller).
  if (sizeOf(history) > budget) {
    const userIdx = history
      .map((t, i) => (t.role === "user" ? i : -1))
      .filter((i) => i >= 0);
    const protect = new Set(userIdx.slice(-3));
    for (let i = 0; i < history.length; i++) {
      if (sizeOf(history) <= budget) break;
      const turn = history[i]!;
      if (turn.role !== "user" || protect.has(i)) continue;
      if (/纠正|更正|不是|改成|之前说错|实际上/.test(turn.content)) {
        // Corrections: prefer longer keep.
        if (turn.content.length > 900) {
          const next = compressText(turn.content, 900);
          history[i] = { ...turn, content: next, compressed: true };
          compressed_turn_count += 1;
        }
        continue;
      }
      if (turn.content.length > 500) {
        const next = compressText(turn.content, 500);
        history[i] = { ...turn, content: next, compressed: true };
        compressed_turn_count += 1;
      }
    }
  }

  // Pass 3: hard truncate oldest non-latest content if still over budget.
  if (sizeOf(history) > budget) {
    for (let i = 0; i < history.length - 1; i++) {
      if (sizeOf(history) <= budget) break;
      const turn = history[i]!;
      if (turn.content.length <= 180) continue;
      const next = compressText(turn.content, 180);
      history[i] = { ...turn, content: next, compressed: true };
      truncated_turn_count += 1;
      compressed_turn_count += 1;
    }
  }

  const raw_char_estimate = sizeOf(base);
  const emitted_char_estimate = sizeOf(history);
  const diagnostics = {
    assembly_version: UNDERSTANDING_CONTEXT_ASSEMBLY_VERSION,
    message_total: rawMessages.length,
    history_turns_emitted: history.length,
    raw_char_estimate,
    emitted_char_estimate,
    compressed_turn_count,
    truncated_turn_count,
    preserved_turn_ids: history.map((t) => t.turn_id),
    budget_chars: budget,
    session_revision_hint: {
      context_id: input.session.decision_context?.context_id ?? null,
      context_version: input.session.decision_context?.version ?? null,
      understanding_id: input.session.decision_understanding?.understanding_id ?? null,
    },
  };

  if (compressed_turn_count > 0 || truncated_turn_count > 0) {
    console.info(
      "[di2-understanding] context_assembly",
      JSON.stringify({
        message_total: diagnostics.message_total,
        emitted: diagnostics.history_turns_emitted,
        raw_chars: diagnostics.raw_char_estimate,
        emitted_chars: diagnostics.emitted_char_estimate,
        compressed: diagnostics.compressed_turn_count,
        truncated: diagnostics.truncated_turn_count,
      }),
    );
  }

  return {
    original_decision_question,
    history,
    diagnostics,
  };
}
