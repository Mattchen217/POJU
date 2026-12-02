/**
 * Structured call metrics for Luna Pro (no prompt / user PII).
 *
 * Cost contract:
 * - usage_cost: only when OpenRouter returns a numeric cost field.
 * - unavailable: no verified price table yet — leave costs null (never invent rates).
 * - token_estimate: reserved for a future verified price book (not used today).
 */

import { resolveLunaProProviderActual } from "@/lib/llm/poju-luna-pro/provider-routing";
import type { PojuReasoningProfile, PojuReasoningMode } from "@/lib/llm/poju-luna-pro/reasoning-policy";
import type { PojuLunaProReasoningEffort } from "@/lib/llm/poju-luna-pro/config";
import { POJU_LUNA_PRO_POLICY_VERSION } from "@/lib/llm/poju-luna-pro/config";

export type LunaProCostSource = "usage_cost" | "token_estimate" | "unavailable";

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
  usage_written: boolean;
  estimated_cost_usd: number | null;
  cost_source: LunaProCostSource;
  actual_cost_usd: number | null;
  pricing_source: string | null;
  pricing_version: string | null;
  pricing_checked_at: string | null;
  retry_count: number;
  result_status: "success" | "failed" | "cancelled" | "timeout" | "incomplete";
  phase_name?: string | null;
  call_type?: string | null;
};

export function logLunaProCallMetrics(meta: LunaProCallMetrics): void {
  console.info(
    "[poju-luna-pro:metrics]",
    JSON.stringify({
      ...meta,
      // Never log prompts / summaries / user content here.
    }),
  );
}

/**
 * Build metrics. Without a verified OpenRouter cost field, costs stay null
 * and cost_source is "unavailable" — never invent rates labeled as estimates.
 */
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
  usage_written: boolean;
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
    usage_written: input.usage_written === true,
    estimated_cost_usd: null,
    cost_source: actual != null ? "usage_cost" : "unavailable",
    actual_cost_usd: actual,
    pricing_source: actual != null ? "openrouter_response_usage" : null,
    pricing_version: null,
    pricing_checked_at: null,
    retry_count: input.retry_count,
    result_status: input.result_status,
    phase_name: input.phase_name ?? null,
    call_type: input.call_type ?? null,
  };
}
