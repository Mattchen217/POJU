/**
 * POJU v5 Step J — single server-side LLM entry (OpenRouter → DeepSeek V4 Pro).
 */

import {
  getOpenRouterDefaultModel,
  isOpenRouterConfigured,
  OPENROUTER_DEFAULT_TIMEOUT_MS,
  openRouterProviderExtras,
  type OpenRouterChatMessage,
  type OpenRouterRoutePath,
} from "@/lib/llm/openrouter-shared";
import { openRouterChatCompletionStream } from "@/lib/llm/openrouter-stream";
import { openRouterResponsesCompletionStream } from "@/lib/llm/openrouter-responses";
import type { AgentPhase } from "@/lib/poju/agent-state";
import { buildLlmDebug } from "@/lib/llm/llm-debug";
import type { LLMCallDebug } from "@/lib/llm/llm-debug";
import { resolvePojuLunaProModel } from "@/lib/llm/poju-luna-pro/config";
import {
  getLunaProDeliveryMode,
  isLunaProDeliveryTransportActive,
} from "@/lib/llm/poju-luna-pro/delivery-als";
import {
  buildLunaProCallMetrics,
  logLunaProCallMetrics,
} from "@/lib/llm/poju-luna-pro/metrics";
import { openRouterLunaProProviderExtras } from "@/lib/llm/poju-luna-pro/provider-routing";
import {
  getPojuReasoningPolicy,
  requireLunaProDeliveryProfile,
  type PojuReasoningMode,
  type PojuReasoningProfile,
} from "@/lib/llm/poju-luna-pro/reasoning-policy";

export type LLMCallType =
  | "chat_flash"
  | "collection_flash"
  | "deep_analysis"
  | "main_delivery"
  | "tracking_flash"
  /** 命主基础分析 — medium / 8000 */
  | "base_analysis"
  /** POJU 对话回合 — low / 2500 */
  | "poju_reply"
  /** Syncro 单批 16 cell — low / 6000 */
  | "syncro_batch"
  /** Match 合盘报告 — medium / 10000 */
  | "match_report"
  /** Glyph 全篇解读 — low / 15000 */
  | "glyph_reading"
  /** Energy Matrix 三段文案 — no thinking / fast JSON */
  | "matrix_narrative"
  /** @deprecated use base_analysis */
  | "poju_base_analysis"
  /** @deprecated use deep_analysis */
  | "poju_situation_analysis"
  /** @deprecated use main_delivery */
  | "poju_final_delivery";

export type ReasoningEffort = "off" | "low" | "medium" | "high" | "xhigh";

export type { LLMCallDebug };

export interface CallLLMInput {
  call_type: LLMCallType;
  system: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  max_tokens?: number;
  /** Overrides router default for this call_type when set. */
  thinking_effort?: ReasoningEffort;
  response_format?: "json" | "text";
  temperature?: number;
  /** OpenRouter HTTP timeout (ms). Default ~285s (under Vercel 300). */
  timeout_ms?: number;
  /** OpenRouter transport retries per slug (default OPENROUTER_MAX_ATTEMPTS). Segment-2 xhigh uses 1. */
  max_attempts?: number;
  /** OpenRouter session key for observability (see lib/llm/cache-session-id.ts). Supplier pin = OPENROUTER_PROVIDER_ORDER. */
  session_id?: string;
  /** POJU phase label for cache observability. */
  phase_name?: string;
  /** `once` = full ORDER each call; `chat` = session lock when locked_provider set. */
  route_path?: OpenRouterRoutePath;
  /** Chat session pin — single provider in order when set. */
  locked_provider?: string;
  /**
   * Explicit OpenRouter `provider` body override (e.g. dispatch attempt-2 escape).
   * When set, wins over locked_provider / default ORDER.
   * Ignored when Luna Pro Responses transport is active (Azure/OpenAI lock).
   */
  provider?: Record<string, unknown>;
  signal?: AbortSignal;
  /**
   * Opt into openai/gpt-6-luna-pro Responses API for this call.
   * Production delivery ALS also activates this without setting the field.
   * Ops LAB leaves both unset → Chat Completions unchanged.
   */
  luna_pro_profile?: PojuReasoningProfile;
  luna_pro_mode?: PojuReasoningMode;
}

export interface CallLLMResult {
  content: string;
  actual_model: string;
  reasoning?: string;
  reasoning_details?: unknown;
  meta: {
    call_type: LLMCallType;
    tokens_used: number;
    latency_ms: number;
    /**
     * USD cost when known. Luna Pro sets null unless OpenRouter returned a
     * numeric usage cost — never a legacy DeepSeek placeholder estimate.
     */
    cost_usd: number | null;
    cached_tokens: number;
    thinking_enabled: boolean;
    thinking_effort: ReasoningEffort;
    finish_reason?: string | null;
    completion_tokens?: number;
    provider?: string | null;
    prompt_tokens?: number;
    reasoning_tokens?: number;
    generation_id?: string | null;
    generation_time_ms?: number | null;
    /** False when provider omitted usage; Lab must not treat tokens=0 as measured. */
    usage_written?: boolean;
  };
  llm_debug: LLMCallDebug;
}

function normalizeCallType(callType: LLMCallType): Exclude<
  LLMCallType,
  | "poju_base_analysis"
  | "poju_situation_analysis"
  | "poju_final_delivery"
  | "base_analysis"
  | "poju_reply"
  | "syncro_batch"
  | "match_report"
  | "glyph_reading"
> {
  switch (callType) {
    case "poju_base_analysis":
    case "base_analysis":
      return "deep_analysis";
    case "poju_situation_analysis":
      return "deep_analysis";
    case "poju_final_delivery":
      return "main_delivery";
    case "poju_reply":
      return "collection_flash";
    case "syncro_batch":
    case "match_report":
    case "glyph_reading":
      return "deep_analysis";
    case "matrix_narrative":
      return "chat_flash";
    default:
      return callType;
  }
}

export function getThinkingConfig(callType: LLMCallType): { enabled: boolean; effort: ReasoningEffort } {
  switch (callType) {
    case "matrix_narrative":
      return { enabled: false, effort: "off" };
    case "base_analysis":
    case "match_report":
      return { enabled: true, effort: "medium" };
    case "poju_reply":
    case "syncro_batch":
      return { enabled: true, effort: "low" };
    case "glyph_reading":
      return { enabled: true, effort: "medium" };
    default:
      break;
  }

  const t = normalizeCallType(callType);
  switch (t) {
    case "chat_flash":
    case "tracking_flash":
      return { enabled: true, effort: "high" };
    case "collection_flash":
      return { enabled: true, effort: "xhigh" };
    case "deep_analysis":
      return { enabled: true, effort: "medium" };
    case "main_delivery":
      return { enabled: true, effort: "xhigh" };
    default:
      return { enabled: false, effort: "off" };
  }
}

/** Map agent phase → router call type (Step J thinking tiers). */
export function callTypeForAgentPhase(phase: AgentPhase): LLMCallType {
  switch (phase) {
    case "opening":
    case "awaiting_understanding_confirm":
      return "chat_flash";
    case "collecting_context":
    case "awaiting_confirmation":
      return "collection_flash";
    case "delivered":
      return "chat_flash";
    case "tracking":
      return "tracking_flash";
    default:
      return "collection_flash";
  }
}

export function estimateCostUsd(
  inputTokens: number,
  outputTokens: number,
  cachedTokens = 0,
): number {
  const uncachedInput = Math.max(0, inputTokens - cachedTokens);
  const inputCost =
    (uncachedInput / 1_000_000) * 0.435 + (cachedTokens / 1_000_000) * 0.003625;
  const outputCost = (outputTokens / 1_000_000) * 0.87;
  return Number((inputCost + outputCost).toFixed(6));
}

function defaultMaxTokens(_thinkingEnabled: boolean, override?: number): number {
  if (override !== undefined) return override;
  return 20_000;
}

/**
 * OpenRouter-only (see `isOpenRouterConfigured`). All POJU server routes should use this.
 */
export async function callLLM(input: CallLLMInput): Promise<CallLLMResult> {
  if (!isOpenRouterConfigured()) {
    throw new Error("missing_openrouter_api_key");
  }

  const normalizedType = normalizeCallType(input.call_type);
  const config = getThinkingConfig(input.call_type);
  const effort: ReasoningEffort =
    input.thinking_effort ??
    (config.enabled ? config.effort : "off");

  const thinkingEnabled = effort !== "off";
  const max_tokens = defaultMaxTokens(thinkingEnabled, input.max_tokens);

  const msgs: OpenRouterChatMessage[] = [
    { role: "system", content: input.system },
    ...input.messages.map((m) => ({ role: m.role, content: m.content })),
  ];

  const startTime = Date.now();
  // Default ~285s (under Vercel 300). Explicit input.timeout_ms still wins
  // (delivery / segment2 / synthesis already pass their own ceilings).
  const timeout_ms = input.timeout_ms ?? OPENROUTER_DEFAULT_TIMEOUT_MS;

  const deliveryLuna = isLunaProDeliveryTransportActive();
  /**
   * Production Delivery ALS: every model call MUST resolve a Luna Pro profile
   * and use Responses API. Missing/unknown mapping → throw (never Chat Completions).
   * Ops LAB (ALS off) keeps the Chat Completions path below.
   */
  if (deliveryLuna || input.luna_pro_profile) {
    const lunaProfile = requireLunaProDeliveryProfile({
      explicit: input.luna_pro_profile,
      phase_name: input.phase_name,
    });
    const mode = input.luna_pro_mode ?? getLunaProDeliveryMode();
    const policy = getPojuReasoningPolicy(lunaProfile, mode);
    const model = resolvePojuLunaProModel();
    console.log(
      `[llm/router] ${input.call_type} → luna-pro responses (${policy.effort}, profile=${lunaProfile}, max_tokens: ${max_tokens})`,
    );
    const provider = openRouterLunaProProviderExtras({
      preferredProvider: input.locked_provider,
    });
    const out = await openRouterResponsesCompletionStream({
      model: policy.model,
      messages: msgs,
      max_output_tokens: max_tokens,
      temperature: input.temperature ?? 0.55,
      json_mode: input.response_format === "json",
      reasoning: { effort: policy.effort, summary: policy.summary },
      provider,
      session_id: input.session_id,
      call_type: input.call_type,
      phase_name: input.phase_name,
      timeout_ms,
      signal: input.signal,
      store: false,
    });
    const latency_ms = Date.now() - startTime;
    const metrics = buildLunaProCallMetrics({
      model_id: out.model || model,
      served_provider: out.provider,
      effort: policy.effort,
      profile: lunaProfile,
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
      result_status: out.status === "completed" ? "success" : out.status,
      phase_name: input.phase_name ?? null,
      call_type: input.call_type,
    });
    logLunaProCallMetrics(metrics);
    const llm_debug = buildLlmDebug({
      phase: input.phase_name ?? input.call_type,
      requested_effort: policy.effort,
      max_tokens,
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
      actual_model: out.model || model,
      llm_debug,
      meta: {
        call_type: input.call_type,
        tokens_used: out.tokens_used,
        latency_ms,
        // Never feed legacy DeepSeek estimateCostUsd into Luna Pro.
        cost_usd: metrics.actual_cost_usd,
        cached_tokens: out.cached_tokens,
        thinking_enabled: true,
        thinking_effort: policy.effort,
        finish_reason: out.finish_reason,
        completion_tokens: out.completion_tokens,
        provider: out.provider,
        prompt_tokens: out.prompt_tokens,
        reasoning_tokens: out.reasoning_tokens,
        generation_id: out.generation_id,
        generation_time_ms: out.generation_time_ms,
        usage_written: out.usage_written,
      },
    };
  }

  const model = getOpenRouterDefaultModel();
  console.log(
    `[llm/router] ${input.call_type} → ${normalizedType} (thinking: ${thinkingEnabled ? effort : "off"}, max_tokens: ${max_tokens})`,
  );

  const locked = input.locked_provider?.trim();
  const provider =
    input.provider ??
    (locked
      ? openRouterProviderExtras({ lockedProvider: locked })
      : openRouterProviderExtras());

  /**
   * StreamLake often leaves the HTTP body open after finish_reason=stop.
   * Non-stream `res.text()` then hangs until Vercel FUNCTION_INVOCATION_TIMEOUT
   * (OR dashboard already shows complete). Always consume via SSE + early cancel.
   */
  const out = await openRouterChatCompletionStream(
    {
      messages: msgs,
      max_tokens,
      temperature: input.temperature ?? 0.55,
      json_mode: input.response_format === "json",
      reasoning_effort: effort,
      timeout_ms,
      max_attempts: input.max_attempts,
      session_id: input.session_id,
      call_type: input.call_type,
      phase_name: input.phase_name,
      route_path: input.route_path ?? "once",
      locked_provider: locked ?? null,
      provider,
      signal: input.signal,
    },
    {},
  );

  const latency_ms = Date.now() - startTime;
  const transport = out.transport;

  const llm_debug = buildLlmDebug({
    phase: input.phase_name ?? input.call_type,
    requested_effort: effort,
    max_tokens,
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
    attempt: transport?.attempt ?? 1,
    retried: transport?.retried ?? false,
    fell_back: transport?.fell_back ?? false,
  });

  if (
    input.call_type === "main_delivery" &&
    (out.finish_reason == null ||
      out.finish_reason === "length" ||
      out.finish_reason === "cancelled")
  ) {
    console.warn("[llm] delivery finish_reason anomalous", {
      finish_reason: out.finish_reason ?? null,
      phase_name: input.phase_name ?? null,
      thinking_effort: effort,
      max_tokens,
      timeout_ms: timeout_ms ?? null,
      completion_tokens: out.completion_tokens,
      prompt_tokens: out.prompt_tokens,
      provider: out.provider,
      generation_id: out.generation_id,
      latency_ms,
    });
  }

  return {
    content: out.text,
    actual_model: out.model || model,
    reasoning: out.reasoning,
    reasoning_details: out.reasoning_details,
    llm_debug,
    meta: {
      call_type: input.call_type,
      tokens_used: out.tokens_used,
      latency_ms,
      cost_usd: estimateCostUsd(out.prompt_tokens, out.completion_tokens, out.cached_tokens),
      cached_tokens: out.cached_tokens,
      thinking_enabled: thinkingEnabled,
      thinking_effort: effort,
      finish_reason: out.finish_reason,
      completion_tokens: out.completion_tokens,
      provider: out.provider,
      prompt_tokens: out.prompt_tokens,
      reasoning_tokens: out.reasoning_tokens,
      generation_id: out.generation_id,
      generation_time_ms: out.generation_time_ms,
      usage_written: out.usage_written,
    },
  };
}
