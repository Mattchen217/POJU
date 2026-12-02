/**
 * Controlled High vs Xhigh Luna Pro benchmark (synthetic fixtures only).
 *
 *   BENCHMARK_LUNA_PRO=1 pnpm benchmark:luna-pro-high-xhigh
 *
 * Does NOT run in CI / deploy / normal user traffic.
 * If OPENROUTER_API_KEY is missing → exit BLOCKED (not PASS).
 */
import assert from "node:assert/strict";
import { getPojuReasoningPolicy } from "@/lib/llm/poju-luna-pro/reasoning-policy";
import { openRouterLunaProProviderExtras } from "@/lib/llm/poju-luna-pro/provider-routing";
import { openRouterResponsesCompletionStream } from "@/lib/llm/openrouter-responses";
import { resolvePojuLunaProModel } from "@/lib/llm/poju-luna-pro/config";
import {
  buildLunaProCallMetrics,
  logLunaProCallMetrics,
} from "@/lib/llm/poju-luna-pro/metrics";

async function main() {
  if (process.env.BENCHMARK_LUNA_PRO !== "1") {
    console.error(
      "BLOCKED: set BENCHMARK_LUNA_PRO=1 to run controlled live benchmark (default off).",
    );
    process.exit(2);
  }
  if (!process.env.OPENROUTER_API_KEY?.trim()) {
    console.error("BLOCKED: OPENROUTER_API_KEY missing — cannot run live Luna Pro benchmark.");
    process.exit(2);
  }

  const profile = "multi_condition_decision" as const;
  const fixtureUser =
    "Synthetic fixture only. Condition A: budget capped. Condition B: timeline 14 days. Condition C: partner unavailable. Do not invent facts.";

  for (const mode of ["production", "comparison"] as const) {
    const policy = getPojuReasoningPolicy(profile, mode);
    const started = Date.now();
    console.log(`\n--- ${mode} effort=${policy.effort} ---`);
    try {
      const out = await openRouterResponsesCompletionStream({
        model: resolvePojuLunaProModel(),
        messages: [
          {
            role: "system",
            content:
              'Return JSON {"summary":string,"conflicts":string[],"unknowns":string[]}. No invented facts.',
          },
          { role: "user", content: fixtureUser },
        ],
        json_mode: true,
        max_output_tokens: 2048,
        reasoning: { effort: policy.effort, summary: policy.summary },
        provider: openRouterLunaProProviderExtras(),
        store: false,
        call_type: "benchmark",
        phase_name: `benchmark_${profile}_${mode}`,
        timeout_ms: 180_000,
      });
      const metrics = buildLunaProCallMetrics({
        model_id: out.model,
        served_provider: out.provider,
        effort: policy.effort,
        profile,
        mode,
        time_to_first_event_ms: out.time_to_first_event_ms,
        time_to_first_text_ms: out.time_to_first_text_ms,
        total_latency_ms: Date.now() - started,
        input_tokens: out.prompt_tokens,
        output_tokens: out.completion_tokens,
        reasoning_tokens: out.reasoning_tokens,
        total_tokens: out.tokens_used,
        usage_written: out.usage_written,
        usage_cost_usd: out.usage_cost_usd,
        retry_count: 0,
        result_status: out.status === "completed" ? "success" : out.status,
        phase_name: `benchmark_${profile}_${mode}`,
        call_type: "benchmark",
      });
      logLunaProCallMetrics(metrics);
      assert.ok(out.text.trim().length > 0, "empty model output");
      console.log("ok", {
        provider_actual: metrics.provider_actual,
        total_latency_ms: metrics.total_latency_ms,
        total_tokens: metrics.total_tokens,
        cost_source: metrics.cost_source,
        actual_cost_usd: metrics.actual_cost_usd,
        estimated_cost_usd: metrics.estimated_cost_usd,
        has_summary: Boolean(out.reasoning_summary?.trim()),
      });
    } catch (e) {
      console.error("FAIL", mode, e);
      process.exit(1);
    }
  }

  console.log(
    "\nNOTE: Without OpenRouter usage.cost, actual/estimated cost stay null (unavailable). Do not auto-promote xhigh. This fixture is NOT a full 8-page report comparison.",
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
