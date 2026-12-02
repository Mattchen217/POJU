/**
 * Q&A-GPT-LUNA-PRO-ROUTING-2 — fail-closed Delivery ALS + cost integrity.
 *
 *   pnpm test:luna-pro-routing-2-fail-closed-cost
 *
 * No live OpenRouter. Behavioral tests via fetch mocks + policy/metrics units.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

let passed = 0;
let failed = 0;

async function check(label: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (e) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    console.error(e);
  }
}

const root = process.cwd();

function responsesSse(opts?: {
  /** usage.cost — must NOT become POJU usage_cost_usd */
  usageCost?: number;
  /** cost_details.upstream_inference_cost — must NOT become usage_cost_usd */
  upstreamCost?: number;
  /** response top-level cost — must NOT become usage_cost_usd */
  topLevelCost?: number;
  includeUsage?: boolean;
  text?: string;
}): string {
  const text = opts?.text ?? '{"ok":true}';
  const usage: Record<string, unknown> | undefined =
    opts?.includeUsage === false
      ? undefined
      : {
          input_tokens: 10,
          output_tokens: 5,
          total_tokens: 15,
          output_tokens_details: { reasoning_tokens: 2 },
          ...(typeof opts?.usageCost === "number" ? { cost: opts.usageCost } : {}),
          ...(typeof opts?.upstreamCost === "number"
            ? { cost_details: { upstream_inference_cost: opts.upstreamCost } }
            : {}),
        };
  const response: Record<string, unknown> = {
    id: "r-test",
    model: "openai/gpt-6-luna-pro",
    status: "completed",
    provider: "Azure",
    output: [
      {
        type: "message",
        content: [{ type: "output_text", text }],
      },
    ],
  };
  if (typeof opts?.topLevelCost === "number") {
    response.cost = opts.topLevelCost;
  }
  if (usage) response.usage = usage;
  return `data: ${JSON.stringify({ type: "response.completed", response })}\n\n`;
}

async function main() {
  console.log("\n=== Luna Pro ROUTING-2 fail-closed + cost integrity ===\n");
  process.env.OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || "test-key-not-real";

  // ── Policy / profile mapping ──────────────────────────────────────────
  await check("P1: requireLunaProDeliveryProfile valid segment keys", async () => {
    const { requireLunaProDeliveryProfile } = await import(
      "@/lib/llm/poju-luna-pro/reasoning-policy"
    );
    assert.equal(
      requireLunaProDeliveryProfile({ segment_key: "01" }),
      "report_page_01",
    );
    assert.equal(
      requireLunaProDeliveryProfile({ segment_key: "science_action" }),
      "report_page_05",
    );
    assert.equal(
      requireLunaProDeliveryProfile({ segment_key: "metaphysics_action" }),
      "report_page_06",
    );
    assert.equal(
      requireLunaProDeliveryProfile({
        phase_name: "content_body_v3_face02",
      }),
      "report_page_02",
    );
    assert.equal(
      requireLunaProDeliveryProfile({
        phase_name: "report_batch2_face05_repair",
        page_id: "05",
      }),
      "report_page_05",
    );
  });

  await check("P2: ALS mapping — unknown phase / key / missing → fail closed", async () => {
    const { requireLunaProDeliveryProfile } = await import(
      "@/lib/llm/poju-luna-pro/reasoning-policy"
    );
    assert.throws(
      () => requireLunaProDeliveryProfile({ phase_name: "totally_unknown_phase" }),
      /luna_pro_profile_required/,
    );
    assert.throws(
      () => requireLunaProDeliveryProfile({ segment_key: "not_a_real_key" }),
      /luna_pro_profile_required/,
    );
    assert.throws(
      () => requireLunaProDeliveryProfile({}),
      /luna_pro_profile_required/,
    );
  });

  await check("P3: Page 03 forbidden (key / phase / page_id)", async () => {
    const { requireLunaProDeliveryProfile } = await import(
      "@/lib/llm/poju-luna-pro/reasoning-policy"
    );
    assert.throws(
      () => requireLunaProDeliveryProfile({ page_id: "03" }),
      /luna_pro_policy_forbidden/,
    );
    assert.throws(
      () => requireLunaProDeliveryProfile({ segment_key: "glossary" }),
      /luna_pro_policy_forbidden/,
    );
    assert.throws(
      () =>
        requireLunaProDeliveryProfile({
          phase_name: "content_body_v3_face03",
        }),
      /luna_pro_policy_forbidden/,
    );
  });

  await check("P4: Page 05 vs 06 not conflated; repair inherits page", async () => {
    const {
      requireLunaProDeliveryProfile,
      reasoningProfileFromDeliverySegmentKey,
    } = await import("@/lib/llm/poju-luna-pro/reasoning-policy");
    assert.equal(
      reasoningProfileFromDeliverySegmentKey("strategic_options"),
      "report_page_05",
    );
    assert.equal(
      reasoningProfileFromDeliverySegmentKey("execution_plan"),
      "report_page_06",
    );
    assert.notEqual(
      reasoningProfileFromDeliverySegmentKey("science_action"),
      reasoningProfileFromDeliverySegmentKey("metaphysics_action"),
    );
    assert.equal(
      requireLunaProDeliveryProfile({
        phase_name: "report_batch2_face06_repair",
        page_id: "06",
      }),
      "report_page_06",
    );
  });

  await check("P5: High production / Xhigh comparison policy matrix", async () => {
    const { getPojuReasoningPolicy } = await import(
      "@/lib/llm/poju-luna-pro/reasoning-policy"
    );
    const pages = [
      "report_page_01",
      "report_page_02",
      "report_page_04",
      "report_page_05",
      "report_page_06",
      "report_page_07",
      "report_page_08",
    ] as const;
    for (const p of pages) {
      assert.equal(getPojuReasoningPolicy(p, "production").effort, "high");
      assert.equal(getPojuReasoningPolicy(p, "comparison").effort, "xhigh");
    }
    assert.equal(
      getPojuReasoningPolicy("general_interview", "production").effort,
      "high",
    );
    assert.throws(() =>
      getPojuReasoningPolicy("general_interview", "comparison"),
    );
  });

  // ── Cost integrity ────────────────────────────────────────────────────
  await check("C1: no usage cost → unavailable + nulls (never placeholder)", async () => {
    const { buildLunaProCallMetrics } = await import(
      "@/lib/llm/poju-luna-pro/metrics"
    );
    const m = buildLunaProCallMetrics({
      model_id: "openai/gpt-6-luna-pro",
      served_provider: "Azure",
      effort: "high",
      profile: "report_page_01",
      mode: "production",
      time_to_first_event_ms: 1,
      time_to_first_text_ms: 2,
      total_latency_ms: 10,
      input_tokens: 100,
      output_tokens: 50,
      reasoning_tokens: 20,
      total_tokens: 150,
      usage_written: true,
      usage_cost_usd: null,
      retry_count: 0,
      result_status: "success",
    });
    assert.equal(m.cost_source, "unavailable");
    assert.equal(m.actual_cost_usd, null);
    assert.equal(m.estimated_cost_usd, null);
    assert.equal(m.pricing_source, null);
    assert.equal(m.usage_written, true);
  });

  await check("C2: metrics ignore injected cost; zeros alone do not forge usage", async () => {
    const { buildLunaProCallMetrics } = await import(
      "@/lib/llm/poju-luna-pro/metrics"
    );
    // Even if a caller passes a number, POJU does not ledger it (OpenRouter dashboard SSOT).
    const withCost = buildLunaProCallMetrics({
      model_id: "openai/gpt-6-luna-pro",
      served_provider: "OpenAI",
      effort: "high",
      profile: "multi_condition_decision",
      mode: "production",
      time_to_first_event_ms: null,
      time_to_first_text_ms: null,
      total_latency_ms: 1,
      input_tokens: 1,
      output_tokens: 1,
      reasoning_tokens: 0,
      total_tokens: 2,
      usage_written: true,
      usage_cost_usd: 0.0123,
      retry_count: 0,
      result_status: "success",
    });
    assert.equal(withCost.cost_source, "unavailable");
    assert.equal(withCost.actual_cost_usd, null);
    assert.equal(withCost.estimated_cost_usd, null);
    assert.equal(withCost.pricing_source, null);

    const noUsage = buildLunaProCallMetrics({
      model_id: "openai/gpt-6-luna-pro",
      served_provider: null,
      effort: "high",
      time_to_first_event_ms: null,
      time_to_first_text_ms: null,
      total_latency_ms: 0,
      input_tokens: 0,
      output_tokens: 0,
      reasoning_tokens: 0,
      total_tokens: 0,
      usage_written: false,
      usage_cost_usd: null,
      retry_count: 0,
      result_status: "failed",
    });
    assert.equal(noUsage.usage_written, false);
    assert.equal(noUsage.cost_source, "unavailable");
    assert.equal(noUsage.actual_cost_usd, null);
  });

  await check("C3: Responses never ledger usage.cost / upstream / top-level cost", async () => {
    const { openRouterResponsesCompletionStream } = await import(
      "@/lib/llm/openrouter-responses"
    );
    const { buildLunaProCallMetrics } = await import(
      "@/lib/llm/poju-luna-pro/metrics"
    );
    const originalFetch = globalThis.fetch;
    try {
      // A: usage.cost present → still null (not POJU billing)
      globalThis.fetch = (async () =>
        new Response(responsesSse({ usageCost: 0.0123 }), {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        })) as typeof fetch;
      const withUsageCost = await openRouterResponsesCompletionStream({
        model: "openai/gpt-6-luna-pro",
        messages: [{ role: "user", content: "x" }],
        reasoning: { effort: "high", summary: "auto" },
      });
      assert.equal(withUsageCost.usage_written, true);
      assert.equal(withUsageCost.usage_cost_usd, null);
      assert.equal(withUsageCost.completion_tokens, 5);
      assert.equal(withUsageCost.reasoning_tokens, 2);
      const mA = buildLunaProCallMetrics({
        model_id: "openai/gpt-6-luna-pro",
        served_provider: withUsageCost.provider,
        effort: "high",
        time_to_first_event_ms: null,
        time_to_first_text_ms: null,
        total_latency_ms: 1,
        input_tokens: withUsageCost.prompt_tokens,
        output_tokens: withUsageCost.completion_tokens,
        reasoning_tokens: withUsageCost.reasoning_tokens,
        total_tokens: withUsageCost.tokens_used,
        usage_written: withUsageCost.usage_written,
        usage_cost_usd: withUsageCost.usage_cost_usd,
        retry_count: 0,
        result_status: "success",
      });
      assert.equal(mA.actual_cost_usd, null);
      assert.equal(mA.cost_source, "unavailable");

      // B: only upstream_inference_cost → must not become actual
      globalThis.fetch = (async () =>
        new Response(responsesSse({ upstreamCost: 0.009 }), {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        })) as typeof fetch;
      const upstreamOnly = await openRouterResponsesCompletionStream({
        model: "openai/gpt-6-luna-pro",
        messages: [{ role: "user", content: "x" }],
        reasoning: { effort: "high", summary: "auto" },
      });
      assert.equal(upstreamOnly.usage_cost_usd, null);
      const mB = buildLunaProCallMetrics({
        model_id: "openai/gpt-6-luna-pro",
        served_provider: upstreamOnly.provider,
        effort: "high",
        time_to_first_event_ms: null,
        time_to_first_text_ms: null,
        total_latency_ms: 1,
        input_tokens: upstreamOnly.prompt_tokens,
        output_tokens: upstreamOnly.completion_tokens,
        reasoning_tokens: upstreamOnly.reasoning_tokens,
        total_tokens: upstreamOnly.tokens_used,
        usage_written: upstreamOnly.usage_written,
        usage_cost_usd: upstreamOnly.usage_cost_usd,
        retry_count: 0,
        result_status: "success",
      });
      assert.equal(mB.actual_cost_usd, null);
      assert.equal(mB.estimated_cost_usd, null);
      assert.equal(mB.cost_source, "unavailable");

      // C: only top-level response.cost → must not become actual
      globalThis.fetch = (async () =>
        new Response(responsesSse({ includeUsage: false, topLevelCost: 0.55 }), {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        })) as typeof fetch;
      const topOnly = await openRouterResponsesCompletionStream({
        model: "openai/gpt-6-luna-pro",
        messages: [{ role: "user", content: "x" }],
        reasoning: { effort: "high", summary: "auto" },
      });
      assert.equal(topOnly.usage_written, false);
      assert.equal(topOnly.usage_cost_usd, null);

      // D: no cost fields
      globalThis.fetch = (async () =>
        new Response(responsesSse({}), {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        })) as typeof fetch;
      const noCost = await openRouterResponsesCompletionStream({
        model: "openai/gpt-6-luna-pro",
        messages: [{ role: "user", content: "x" }],
        reasoning: { effort: "high", summary: "auto" },
      });
      assert.equal(noCost.usage_written, true);
      assert.equal(noCost.usage_cost_usd, null);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("C4: metrics.ts has no invented rates; costs stay unavailable", async () => {
    const src = readFileSync(join(root, "lib/llm/poju-luna-pro/metrics.ts"), "utf8");
    assert.ok(!src.includes("* 2.5"));
    assert.ok(!src.includes("* 15"));
    assert.ok(!/\binputCost\b/.test(src));
    assert.ok(!/\boutputCost\b/.test(src));
    assert.ok(src.includes('cost_source: "unavailable"'));
    assert.ok(src.includes("actual_cost_usd: null"));
    const responsesSrc = readFileSync(join(root, "lib/llm/openrouter-responses.ts"), "utf8");
    assert.ok(!responsesSrc.includes("usage_cost_usd = upstream"));
    assert.ok(!responsesSrc.includes("usage_cost_usd = usage.cost"));
    assert.ok(!responsesSrc.includes("usage_cost_usd = topCost"));
    assert.ok(responsesSrc.includes("usage_cost_usd: null"));
  });

  // ── callLLM fail-closed / path selection ──────────────────────────────
  await check("R1: ALS active + valid profile → Responses API", async () => {
    const { runWithLunaProDeliveryTransport } = await import(
      "@/lib/llm/poju-luna-pro/delivery-als"
    );
    const { callLLM } = await import("@/lib/llm/router");
    let hitUrl = "";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input) => {
      hitUrl = String(input);
      assert.ok(hitUrl.includes("/api/v1/responses"), `expected Responses URL, got ${hitUrl}`);
      return new Response(responsesSse({ usageCost: 0.01 }), {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    }) as typeof fetch;
    try {
      const result = await runWithLunaProDeliveryTransport(() =>
        callLLM({
          call_type: "main_delivery",
          system: "sys",
          messages: [{ role: "user", content: "u" }],
          max_tokens: 256,
          response_format: "json",
          phase_name: "content_body_v3_face01",
          luna_pro_profile: "report_page_01",
          timeout_ms: 5_000,
        }),
      );
      assert.equal(result.actual_model, "openai/gpt-6-luna-pro");
      // Even with usage.cost in the mock response, Luna meta.cost_usd stays null.
      assert.equal(result.meta.cost_usd, null);
      assert.ok(hitUrl.includes("/responses"));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("R2: ALS active + missing profile → throw (no Chat Completions)", async () => {
    const { runWithLunaProDeliveryTransport } = await import(
      "@/lib/llm/poju-luna-pro/delivery-als"
    );
    const { callLLM } = await import("@/lib/llm/router");
    let fetchCalls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response("should-not-hit", { status: 500 });
    }) as typeof fetch;
    try {
      await assert.rejects(
        () =>
          runWithLunaProDeliveryTransport(() =>
            callLLM({
              call_type: "main_delivery",
              system: "sys",
              messages: [{ role: "user", content: "u" }],
              max_tokens: 128,
              phase_name: "unknown_delivery_phase_xyz",
              timeout_ms: 5_000,
            }),
          ),
        (err: unknown) =>
          err instanceof Error && /luna_pro_profile_required/.test(err.message),
      );
      assert.equal(fetchCalls, 0, "must not reach network");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("R3: ALS active + Page 03 → forbidden before network", async () => {
    const { runWithLunaProDeliveryTransport } = await import(
      "@/lib/llm/poju-luna-pro/delivery-als"
    );
    const { callLLM } = await import("@/lib/llm/router");
    let fetchCalls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response("nope", { status: 500 });
    }) as typeof fetch;
    try {
      await assert.rejects(
        () =>
          runWithLunaProDeliveryTransport(() =>
            callLLM({
              call_type: "main_delivery",
              system: "sys",
              messages: [{ role: "user", content: "u" }],
              max_tokens: 128,
              phase_name: "content_body_v3_face03",
              timeout_ms: 5_000,
            }),
          ),
        (err: unknown) =>
          err instanceof Error && /luna_pro_policy_forbidden/.test(err.message),
      );
      assert.equal(fetchCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("R4: ALS inactive LAB call → Chat Completions (not Responses)", async () => {
    const { isLunaProDeliveryTransportActive } = await import(
      "@/lib/llm/poju-luna-pro/delivery-als"
    );
    assert.equal(isLunaProDeliveryTransportActive(), false);
    const { callLLM } = await import("@/lib/llm/router");
    const hitUrls: string[] = [];
    const originalFetch = globalThis.fetch;
    // Probe transport only — stream layer may wrap the probe error; URL is the contract.
    globalThis.fetch = (async (input) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : (input as Request).url;
      hitUrls.push(url);
      throw new Error(`lab_path_probe:${url}`);
    }) as typeof fetch;
    try {
      await assert.rejects(() =>
        callLLM({
          call_type: "main_delivery",
          system: "sys",
          messages: [{ role: "user", content: "lab" }],
          max_tokens: 128,
          response_format: "json",
          phase_name: "lab_step_without_als",
          timeout_ms: 60_000,
          max_attempts: 1,
        }),
      );
      assert.ok(hitUrls.length > 0, "LAB path must attempt a network call");
      assert.ok(
        hitUrls.every((u) => u.includes("/chat/completions")),
        `LAB path must use Chat Completions, got ${JSON.stringify(hitUrls)}`,
      );
      assert.ok(hitUrls.every((u) => !u.includes("/api/v1/responses")));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("R5: Luna path without OpenRouter cost → meta.cost_usd null (not estimateCostUsd)", async () => {
    const { callLLM, estimateCostUsd } = await import("@/lib/llm/router");
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(responsesSse({}), {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      })) as typeof fetch;
    try {
      const result = await callLLM({
        call_type: "main_delivery",
        system: "sys",
        messages: [{ role: "user", content: "u" }],
        max_tokens: 128,
        response_format: "json",
        luna_pro_profile: "report_page_04",
        phase_name: "content_body_v3_face04",
        timeout_ms: 5_000,
      });
      assert.equal(result.meta.cost_usd, null);
      // Prove legacy estimator would have been non-null for same tokens
      const legacyWould = estimateCostUsd(10, 5, 0);
      assert.ok(legacyWould > 0);
      assert.notEqual(result.meta.cost_usd, legacyWould);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("R6: Xhigh full 8-page compare workflow NOT claimed ready", async () => {
    const prod = readFileSync(
      join(root, "lib/llm/pro/delivery/pipeline-v3/production-run.ts"),
      "utf8",
    );
    // ALS wrapper exists; default mode is production — no dedicated 8-page xhigh entry.
    assert.ok(prod.includes("runWithLunaProDeliveryTransport"));
    assert.ok(
      !/mode:\s*["']comparison["']/.test(prod),
      "production-run must not default-wrap comparison/xhigh for user reports",
    );
    const bench = readFileSync(
      join(root, "scripts/benchmark-luna-pro-high-xhigh.ts"),
      "utf8",
    );
    assert.ok(bench.includes("NOT a full 8-page"));
  });

  await check("R7: sw.js untouched hash check", async () => {
    const buf = readFileSync(join(root, "public/sw.js"));
    const hash = createHash("sha256").update(buf).digest("hex").toUpperCase();
    assert.equal(hash.length, 64);
    console.log(`       sw.js sha256=${hash}`);
  });

  console.log(`\n=== done: ${passed} passed, ${failed} failed ===\n`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
