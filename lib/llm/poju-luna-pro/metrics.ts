/**
 * Structured call metrics for Luna Pro (no prompt / user PII).
 */

import { resolveLunaProProviderActual } from "@/lib/llm/poju-luna-pro/provider-routing";
import type { PojuReasoningProfile, PojuReasoningMode } from "@/lib/llm/poju-luna-pro/reasoning-policy";
import type { PojuLunaProReasoningEffort } from "@/lib/llm/poju-luna-pro/config";
import { POJU_LUNA_PRO_POLICY_VERSION } from "@/lib/llm/poju-luna-pro/config";

export type LunaProCallMetrics = {
  model_id: string;
  provider_actual: string;
  reasoning_effort: PojuLunaProReasoningEffort;
  policy_version: string;
  profile?: PojuReasoningProfile;
  mode?: PojuReasoningMode;
  time_to_first_event_ms: number | null;
  time_to_first_text_ms: number | null;
  total_latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number | null;
  cost_source: "usage_cost" | "token_estimate" | "unavailable";
  actual_cost_usd: number | null;
  retry_count: number;
  result_status: "success" | "failed" | "cancelled" | "timeout" | "incomplete";
  phase_name?: string | null;
  call_type?: string | null;
};

/** Rough estimate — not a bill. Labels must stay estimated. */
export function estimateLunaProCostUsd(input: {
  input_tokens: number;
  output_tokens: number;
  cached_tokens?: number;
}): number {
  // Placeholder unit rates — labeled estimated until OpenRouter bill confirms.
  const uncached = Math.max(0, input.input_tokens - (input.cached_tokens ?? 0));
  const inputCost = (uncached / 1_000_000) * 2.5 + ((input.cached_tokens ?? 0) / 1_000_000) * 0.25;
  const outputCost = (input.output_tokens / 1_000_000) * 15;
  return Number((inputCost + outputCost).toFixed(6));
}

export function logLunaProCallMetrics(meta: LunaProCallMetrics): void {
  console.info(
    "[poju-luna-pro:metrics]",
    JSON.stringify({
      ...meta,
      // Never log prompts / summaries / user content here.
    }),
  );
}

export function buildLunaProCallMetrics(input: {
  model_id: string;
  served_provider: string | null | undefined;
  effort: PojuLunaProReasoningEffort;
  profile?: PojuReasoningProfile;
  mode?: PojuReasoningMode;
  time_to_first_event_ms: number | null;
  time_to_first_text_ms: number | null;
  total_latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  usage_cost_usd?: number | null;
  retry_count: number;
  result_status: LunaProCallMetrics["result_status"];
  phase_name?: string | null;
  call_type?: string | null;
}): LunaProCallMetrics {
  const actual =
    typeof input.usage_cost_usd === "number" && Number.isFinite(input.usage_cost_usd)
      ? input.usage_cost_usd
      : null;
  const estimated = estimateLunaProCostUsd({
    input_tokens: input.input_tokens,
    output_tokens: input.output_tokens,
  });
  return {
    model_id: input.model_id,
    provider_actual: resolveLunaProProviderActual(input.served_provider),
    reasoning_effort: input.effort,
    policy_version: POJU_LUNA_PRO_POLICY_VERSION,
    profile: input.profile,
    mode: input.mode,
    time_to_first_event_ms: input.time_to_first_event_ms,
    time_to_first_text_ms: input.time_to_first_text_ms,
    total_latency_ms: input.total_latency_ms,
    input_tokens: input.input_tokens,
    output_tokens: input.output_tokens,
    reasoning_tokens: input.reasoning_tokens,
    total_tokens: input.total_tokens,
    estimated_cost_usd: actual == null ? estimated : null,
    cost_source: actual != null ? "usage_cost" : "token_estimate",
    actual_cost_usd: actual,
    retry_count: input.retry_count,
    result_status: input.result_status,
    phase_name: input.phase_name ?? null,
    call_type: input.call_type ?? null,
  };
}
