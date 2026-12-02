/**
 * Production Q&A JSON call via OpenRouter Responses API (GPT-6 Luna only).
 * No model-level fallback. Provider fallbacks stay within the three Q&A slugs.
 */

import { buildLlmDebug } from "@/lib/llm/llm-debug";
import { openRouterResponsesCompletionStream } from "@/lib/llm/openrouter-responses";
import type { OpenRouterChatMessage } from "@/lib/llm/openrouter-shared";
import {
  POJU_QA_REASONING_EFFORT,
  POJU_QA_REASONING_SUMMARY,
  resolvePojuQaGptLunaModel,
} from "@/lib/poju/qa-gpt-luna/config";
import { openRouterQaProviderExtras } from "@/lib/poju/qa-gpt-luna/provider-routing";
import {
  emitQaReasoningSummaryDelta,
  emitQaReasoningSummaryDone,
  emitQaReasoningSummaryReset,
  isQaGptLunaTurnActive,
} from "@/lib/poju/qa-gpt-luna/reasoning-summary-als";
import type { PhaseTransportResult } from "@/lib/poju/shared/transport";
import { randomUUID } from "node:crypto";

export type QaGptLunaJsonCallInput = {
  messages: OpenRouterChatMessage[];
  max_output_tokens?: number;
  temperature?: number;
  session_id?: string;
  preferred_provider?: string | null;
  call_type?: string;
  phase_name?: string;
  signal?: AbortSignal;
  timeout_ms?: number;
  /** When true (default), emit ALS summary events for the chat SSE. */
  emit_summary?: boolean;
};

export type QaGptLunaJsonCallResult = PhaseTransportResult & {
  reasoning_summary?: string;
};

function newCallId(): string {
  try {
    return randomUUID();
  } catch {
    return `qa-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

/**
 * Fixed-model Responses JSON call for production Q&A.
 * Caller must only invoke this on the production chat ALS path (or tests).
 */
export async function callQaGptLunaJson(
  input: QaGptLunaJsonCallInput,
): Promise<QaGptLunaJsonCallResult> {
  const model = resolvePojuQaGptLunaModel();
  const phase_name = input.phase_name?.trim() || "qa";
  const call_id = newCallId();
  const emit = input.emit_summary !== false && isQaGptLunaTurnActive();

  if (emit) {
    emitQaReasoningSummaryReset({ call_id, phase_name });
  }

  const provider = openRouterQaProviderExtras({
    preferredProvider: input.preferred_provider,
  });

  const startTime = Date.now();
  const out = await openRouterResponsesCompletionStream({
    model,
    messages: input.messages,
    max_output_tokens: input.max_output_tokens ?? 8192,
    temperature: input.temperature,
    json_mode: true,
    reasoning: {
      effort: POJU_QA_REASONING_EFFORT,
      summary: POJU_QA_REASONING_SUMMARY,
    },
    provider,
    session_id: input.session_id,
    call_type: input.call_type,
    phase_name,
    timeout_ms: input.timeout_ms,
    signal: input.signal,
    store: false,
    stream_hooks: emit
      ? {
          onReasoningSummaryDelta: (delta) => {
            emitQaReasoningSummaryDelta({ call_id, phase_name, delta });
          },
          onReasoningSummaryDone: () => {
            emitQaReasoningSummaryDone({ call_id, phase_name });
          },
        }
      : undefined,
  });

  const latency_ms = Date.now() - startTime;
  const llm_debug = buildLlmDebug({
    phase: phase_name,
    requested_effort: POJU_QA_REASONING_EFFORT,
    max_tokens: input.max_output_tokens ?? 8192,
    model: out.model || model,
    served_provider: out.provider,
    finish_reason: out.finish_reason,
    prompt_tokens: out.prompt_tokens,
    cached_tokens: out.cached_tokens,
    completion_tokens: out.completion_tokens,
    reasoning_tokens: out.reasoning_tokens,
    latency_ms,
    generation_time_ms: out.generation_time_ms,
    generation_id: out.generation_id,
    attempt: 1,
    retried: false,
    fell_back: false,
  });

  return {
    content: out.text,
    model: out.model || model,
    tokens_used: out.tokens_used,
    // Do NOT put reasoning_summary into `reasoning` — that field historically
    // fed DeepSeek raw CoT into UI / salvage. Summary is display-only via ALS.
    finish_reason: out.finish_reason,
    provider: out.provider,
    llm_debug,
    reasoning_summary: out.reasoning_summary || undefined,
  };
}

/** Map Chat Completions-style max_tokens onto Responses max_output_tokens. */
export function mapQaMaxOutputTokens(maxTokens: number | undefined, fallback = 4096): number {
  if (typeof maxTokens !== "number" || !Number.isFinite(maxTokens) || maxTokens <= 0) {
    return fallback;
  }
  // High reasoning consumes output budget; keep a floor so JSON still fits.
  return Math.max(maxTokens, 1024);
}
