/**
 * Production Q&A JSON call via OpenRouter Responses API. Primary interview uses Luna Medium; shared callers retain Pro.
 * No model-level fallback. Providers: Azure → OpenAI only.
 */

import { buildLlmDebug } from "@/lib/llm/llm-debug";
import { openRouterResponsesCompletionStream } from "@/lib/llm/openrouter-responses";
import type { OpenRouterChatMessage } from "@/lib/llm/openrouter-shared";
import {
  buildLunaProCallMetrics,
  logLunaProCallMetrics,
} from "@/lib/llm/poju-luna-pro/metrics";
import {
  getPojuReasoningPolicy,
  type PojuReasoningMode,
  type PojuReasoningProfile,
} from "@/lib/llm/poju-luna-pro/reasoning-policy";
import { resolvePojuQaGptLunaModel } from "@/lib/poju/qa-gpt-luna/config";
import { openRouterQaProviderExtras } from "@/lib/poju/qa-gpt-luna/provider-routing";
import {
  emitQaModelCallLifecycle,
  emitQaModelOutputStarted,
  emitQaReasoningSummaryDelta,
  emitQaReasoningSummaryDone,
  emitQaReasoningSummaryReset,
  isQaGptLunaTurnActive,
} from "@/lib/poju/qa-gpt-luna/reasoning-summary-als";
import type { PhaseTransportResult } from "@/lib/poju/shared/transport";

/** Unified application-layer max for substantive Luna Pro Q&A analysis calls. */
export const QA_LUNA_MAX_OUTPUT_TOKENS = 20_000;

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
  /** Reasoning profile (default general_interview). */
  profile?: PojuReasoningProfile;
  /** production=high · comparison=xhigh when profile allows. */
  mode?: PojuReasoningMode;
};

export type QaGptLunaJsonCallResult = PhaseTransportResult & {
  reasoning_summary?: string;
};

/** Avoid `node:crypto` — this module is reachable from client-bundled agent graphs. */
function newCallId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") {
    return c.randomUUID();
  }
  return `qa-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function inferProfile(phase_name: string | undefined): PojuReasoningProfile {
  const p = (phase_name ?? "").toLowerCase();
  if (p.includes("understanding")) return "understanding_synthesis";
  if (p.includes("answer interpretation") || p.includes("interpretation")) {
    return "fact_conflict";
  }
  if (p.includes("chart") || p.includes("profile")) {
    return "complex_chart_interpretation";
  }
  return "general_interview";
}

// Only the internal Primary operation (including its dedicated clarification
// and review calls) may use Luna. Neither phase text nor client settings select it.
const PRIMARY_INTERVIEW = "decision_intake_primary_qa";
const INTERVIEW_MODEL = "openai/gpt-6-luna" as const;

export async function callQaGptLunaJson(
  input: QaGptLunaJsonCallInput,
): Promise<QaGptLunaJsonCallResult> {
  const primary = input.call_type === PRIMARY_INTERVIEW;
  const phase_name = input.phase_name?.trim() || "qa";
  const profile = input.profile ?? inferProfile(phase_name);
  const mode = input.mode ?? "production";
  if (primary && (profile !== "general_interview" || mode !== "production")) {
    throw new Error("qa_luna_primary_policy_mismatch");
  }
  const shared = getPojuReasoningPolicy(profile, mode);
  const model = primary ? INTERVIEW_MODEL : resolvePojuQaGptLunaModel();
  if (!primary && (model !== "openai/gpt-6-luna-pro" || shared.model !== model)) {
    throw new Error("qa_luna_policy_model_blocked");
  }
  const policy = primary
    ? { ...shared, model: INTERVIEW_MODEL, effort: "medium" as const }
    : shared;
  const call_id = newCallId();
  const request_id = input.session_id?.trim() || call_id;
  const emit = input.emit_summary !== false && isQaGptLunaTurnActive();

  if (emit) {
    emitQaModelCallLifecycle({
      call_id,
      phase_name,
      request_id,
      status: "started",
    });
    emitQaReasoningSummaryReset({ call_id, phase_name, request_id });
  }

  const provider = openRouterQaProviderExtras({
    preferredProvider: input.preferred_provider,
  });

  // Low-sensitivity route identity (no prompts / PII / keys).
  console.info(
    JSON.stringify({
      event: "qa_luna_route_decision",
      request_id: call_id,
      task_id: input.call_type ?? null,
      phase_name,
      profile,
      mode,
      execution_environment:
        process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "unknown",
      selected_model: policy.model,
      provider_order: provider?.order ?? null,
      allow_fallbacks: provider?.allow_fallbacks ?? null,
      api_endpoint_type: "openrouter_responses",
      route_decision: primary ? "luna_responses" : "luna_pro_responses",
      luna_turn_active: isQaGptLunaTurnActive(),
      emit_summary: emit,
    }),
  );

  const startTime = Date.now();
  let resultStatus: "success" | "failed" | "cancelled" | "timeout" | "incomplete" =
    "success";
  try {
    const {
      beginTurnSpan,
      endTurnSpan,
      markTurnTiming,
      noteTurnSpanFirst,
      bumpTurnSpanCount,
    } = await import("@/lib/poju/perf/turn-timing");
    const callType = (input.call_type ?? "").toLowerCase();
    const lunaSpan =
      callType.includes("answer_interpretation") || callType.includes("interpretation")
        ? "answer_interpretation_luna"
        : callType.includes("understanding")
          ? "understanding_luna"
          : "luna_pro_request";
    // Phase-scoped attempt counter — JSON regenerate must not erase first TTFE/TTFT.
    bumpTurnSpanCount(`${lunaSpan}_attempts`);
    beginTurnSpan(lunaSpan);
    markTurnTiming(`${lunaSpan}_start`);
    let out: Awaited<ReturnType<typeof openRouterResponsesCompletionStream>>;
    let emittedOutputStarted = false;
    try {
      out = await openRouterResponsesCompletionStream({
        model: policy.model,
        messages: input.messages,
        max_output_tokens: input.max_output_tokens ?? QA_LUNA_MAX_OUTPUT_TOKENS,
        temperature: input.temperature,
        json_mode: true,
        reasoning: {
          effort: policy.effort,
          summary: policy.summary,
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
              onReasoningSummaryDelta: (event) => {
                emitQaReasoningSummaryDelta({
                  call_id,
                  phase_name,
                  request_id,
                  delta: event.delta,
                  item_id: event.item_id,
                  summary_index: event.summary_index,
                  mode: event.mode,
                });
              },
              onReasoningSummaryDone: () => {
                emitQaReasoningSummaryDone({ call_id, phase_name, request_id });
              },
              onOutputTextDelta: () => {
                // Real Responses output_text.delta only — never invent if absent.
                if (emittedOutputStarted) return;
                emittedOutputStarted = true;
                emitQaModelOutputStarted({ call_id, phase_name, request_id });
              },
            }
          : undefined,
      });
    } finally {
      markTurnTiming(`${lunaSpan}_done`);
      endTurnSpan(lunaSpan);
    }
    // Per-phase TTFE/TTFT (first attempt wins within the phase — no cross-phase overwrite).
    if (typeof out.time_to_first_event_ms === "number") {
      noteTurnSpanFirst(`${lunaSpan}_ttfe_ms`, out.time_to_first_event_ms);
    }
    if (typeof out.time_to_first_text_ms === "number") {
      noteTurnSpanFirst(`${lunaSpan}_ttft_ms`, out.time_to_first_text_ms);
    }

    if (out.status === "incomplete") resultStatus = "incomplete";

    const latency_ms = Date.now() - startTime;
    logLunaProCallMetrics(
      buildLunaProCallMetrics({
        model_id: out.model || model,
        served_provider: out.provider,
        effort: policy.effort,
        profile,
        mode,
        time_to_first_event_ms: out.time_to_first_event_ms,
        time_to_first_text_ms: out.time_to_first_text_ms,
        total_latency_ms: latency_ms,
        input_tokens: out.prompt_tokens,
        output_tokens: out.completion_tokens,
        reasoning_tokens: out.reasoning_tokens,
        total_tokens: out.tokens_used,
        usage_written: out.usage_written,
        usage_cost_usd: out.usage_cost_usd,
        retry_count: 0,
        result_status: resultStatus,
        phase_name,
        call_type: input.call_type ?? null,
      }),
    );

    const llm_debug = buildLlmDebug({
      phase: phase_name,
      requested_effort: policy.effort,
      max_tokens: input.max_output_tokens ?? QA_LUNA_MAX_OUTPUT_TOKENS,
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

    if (emit) {
      emitQaModelCallLifecycle({
        call_id,
        phase_name,
        request_id,
        status: "completed",
      });
    }

    return {
      content: out.text,
      model: out.model || model,
      tokens_used: out.tokens_used,
      // Do NOT put reasoning_summary into `reasoning` — display-only via ALS.
      finish_reason: out.finish_reason,
      provider: out.provider,
      llm_debug,
      reasoning_summary: out.reasoning_summary || undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/abort/i.test(msg)) resultStatus = "cancelled";
    else if (/timeout/i.test(msg)) resultStatus = "timeout";
    else resultStatus = "failed";
    if (emit) {
      emitQaModelCallLifecycle({
        call_id,
        phase_name,
        request_id,
        status: "failed",
      });
    }
    logLunaProCallMetrics(
      buildLunaProCallMetrics({
        model_id: model,
        served_provider: null,
        effort: policy.effort,
        profile,
        mode,
        time_to_first_event_ms: null,
        time_to_first_text_ms: null,
        total_latency_ms: Date.now() - startTime,
        input_tokens: 0,
        output_tokens: 0,
        reasoning_tokens: 0,
        total_tokens: 0,
        usage_written: false,
        usage_cost_usd: null,
        retry_count: 0,
        result_status: resultStatus,
        phase_name,
        call_type: input.call_type ?? null,
      }),
    );
    throw err;
  }
}

/** Map Chat Completions-style max_tokens onto Responses max_output_tokens. */
export function mapQaMaxOutputTokens(
  maxTokens: number | undefined,
  fallback = QA_LUNA_MAX_OUTPUT_TOKENS,
): number {
  if (typeof maxTokens !== "number" || !Number.isFinite(maxTokens) || maxTokens <= 0) {
    return fallback;
  }
  return Math.max(maxTokens, 1024);
}
