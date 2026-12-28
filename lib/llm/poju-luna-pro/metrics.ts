/**
 * Structured call metrics for Luna Pro (no prompt / user PII).
 *
 * Cost contract (ROUTING-2.1):
 * - POJU does not maintain a billing ledger or price book.
 * - actual_cost_usd / estimated_cost_usd stay null; cost_source is always
 *   "unavailable". Operational spend is read from the OpenRouter dashboard.
 * - Never promote OpenRouter response cost fields into a POJU ledger.
 */

import { resolveLunaProProviderActual } from "@/lib/llm/poju-luna-pro/provider-routing";
import type { PojuReasoningProfile, PojuReasoningMode } from "@/lib/llm/poju-luna-pro/reasoning-policy";
import type { PojuLunaProReasoningEffort } from "@/lib/llm/poju-luna-pro/config";
import { POJU_LUNA_PRO_POLICY_VERSION } from "@/lib/llm/poju-luna-pro/config";

export type LunaProCostSource = "usage_cost" | "token_estimate" | "unavailable";

export type LunaProCallMetrics = {
  model_id: string;
  provider_actual: string;
  reasoning_effort: PojuLunaProReasoningEffort | "medium";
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
 * Build ops metrics (model / provider / latency / tokens / status).
 * Cost fields are always null — OpenRouter dashboard is the billing SSOT.
 */
export function buildLunaProCallMetrics(input: {
  model_id: string;
  served_provider: string | null | undefined;
  effort: PojuLunaProReasoningEffort | "medium";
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
  /** Ignored — retained for call-site compatibility; never becomes actual_cost. */
  usage_cost_usd?: number | null;
  retry_count: number;
  result_status: LunaProCallMetrics["result_status"];
  phase_name?: string | null;
  call_type?: string | null;
}): LunaProCallMetrics {
  void input.usage_cost_usd;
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
    cost_source: "unavailable",
    actual_cost_usd: null,
    pricing_source: null,
    pricing_version: null,
    pricing_checked_at: null,
    retry_count: input.retry_count,
    result_status: input.result_status,
    phase_name: input.phase_name ?? null,
    call_type: input.call_type ?? null,
  };
}
