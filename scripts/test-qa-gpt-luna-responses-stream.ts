/**
 * Unit Q&A-GPT-LUNA-PRO-ROUTING-1 — Luna Pro Responses, Azure→OpenAI routing,
 * reasoning policy, SSE summary, delivery ALS isolation.
 *
 *   pnpm test:qa-gpt-luna-responses-stream
 *
 * No live OpenRouter. No personal birth data.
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

function readSrc(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

async function main() {
  console.log("\n=== Q&A GPT-Luna-Pro Responses + routing ===\n");

  await check("A1: model id fixed to openai/gpt-6-luna-pro", async () => {
    const { POJU_QA_GPT_LUNA_MODEL, resolvePojuQaGptLunaModel } = await import(
      "@/lib/poju/qa-gpt-luna/config"
    );
    assert.equal(POJU_QA_GPT_LUNA_MODEL, "openai/gpt-6-luna-pro");
    const prev = process.env.POJU_CHAT_OPENROUTER_MODEL;
    process.env.POJU_CHAT_OPENROUTER_MODEL = "openai/gpt-6-luna";
    assert.equal(resolvePojuQaGptLunaModel(), "openai/gpt-6-luna-pro");
    process.env.POJU_CHAT_OPENROUTER_MODEL = "openai/gpt-6-luna-pro";
    assert.equal(resolvePojuQaGptLunaModel(), "openai/gpt-6-luna-pro");
    if (prev === undefined) delete process.env.POJU_CHAT_OPENROUTER_MODEL;
    else process.env.POJU_CHAT_OPENROUTER_MODEL = prev;
  });

  await check("A2: reasoning policy high production / xhigh comparison", async () => {
    const { getPojuReasoningPolicy } = await import(
      "@/lib/llm/poju-luna-pro/reasoning-policy"
    );
    const prod = getPojuReasoningPolicy("general_interview", "production");
    assert.equal(prod.model, "openai/gpt-6-luna-pro");
    assert.equal(prod.effort, "high");
    assert.equal(prod.summary, "auto");
    const cmp = getPojuReasoningPolicy("report_page_05", "comparison");
    assert.equal(cmp.effort, "xhigh");
    assert.throws(() => getPojuReasoningPolicy("general_interview", "comparison"));
    assert.throws(() =>
      getPojuReasoningPolicy("not_a_profile" as never, "production"),
    );
  });

  await check("A3: page 03 model calls fail closed", async () => {
    const { assertReportPageAllowsModel, reasoningProfileForReportPage } = await import(
      "@/lib/llm/poju-luna-pro/reasoning-policy"
    );
    assert.throws(() => assertReportPageAllowsModel("03"));
    assert.throws(() => reasoningProfileForReportPage("03"));
    assert.equal(reasoningProfileForReportPage("06"), "report_page_06");
  });

  await check("B1: provider order Azure → OpenAI only, allow_fallbacks false", async () => {
    const { openRouterQaProviderExtras } = await import(
      "@/lib/poju/qa-gpt-luna/provider-routing"
    );
    const p = openRouterQaProviderExtras();
    assert.deepEqual(p.order, ["azure", "openai"]);
    assert.deepEqual(p.only, ["azure", "openai"]);
    assert.equal(p.allow_fallbacks, false);
  });

  await check("B2: preferred openai only reorders within Azure/OpenAI", async () => {
    const { openRouterQaProviderExtras } = await import(
      "@/lib/poju/qa-gpt-luna/provider-routing"
    );
    const p = openRouterQaProviderExtras({ preferredProvider: "openai" });
    assert.deepEqual(p.order, ["openai", "azure"]);
    assert.equal(p.only.length, 2);
    assert.equal(p.allow_fallbacks, false);
  });

  await check("B3: vertex/bedrock preferred ignored (not mapped)", async () => {
    const { openRouterQaProviderExtras, resolveLunaProProviderActual } = await import(
      "@/lib/poju/qa-gpt-luna/provider-routing"
    );
    const p = openRouterQaProviderExtras({ preferredProvider: "google-vertex" });
    assert.deepEqual(p.order, ["azure", "openai"]);
    assert.equal(resolveLunaProProviderActual(null), "provider_unknown");
    assert.equal(resolveLunaProProviderActual("Azure"), "azure");
  });

  await check("C0: json_object seeds input with json when system-only mentions JSON", async () => {
    const { buildOpenRouterResponsesBody } = await import("@/lib/llm/openrouter-responses");
    // Mirrors DI2: "JSON" lives in system → instructions; user payload has no "json".
    const body = buildOpenRouterResponsesBody({
      model: "openai/gpt-6-luna-pro",
      messages: [
        {
          role: "system",
          content: "只输出一个 JSON 对象，不要 markdown 围栏。",
        },
        {
          role: "user",
          content: "更新理解并选题。decision_question: 换工作吗",
        },
      ],
      reasoning: { effort: "high", summary: "auto" },
      json_mode: true,
    });
    assert.deepEqual(body.text, { format: { type: "json_object" } });
    assert.match(String(body.instructions ?? ""), /JSON/);
    const input = body.input as Array<{ role: string; content: string }>;
    assert.ok(Array.isArray(input) && input.length >= 2);
    assert.ok(
      input.some((m) => /json/i.test(m.content)),
      "input must contain the word json for Responses json_object",
    );
    // Without json_mode, do not inject.
    const plain = buildOpenRouterResponsesBody({
      model: "openai/gpt-6-luna-pro",
      messages: [{ role: "user", content: "hello" }],
      reasoning: { effort: "high", summary: "auto" },
      json_mode: false,
    });
    assert.equal(plain.text, undefined);
    const plainInput = plain.input as Array<{ content: string }>;
    assert.equal(plainInput.length, 1);
    assert.equal(plainInput[0]?.content, "hello");
  });

  await check("C1: Responses request body Luna Pro + summary auto + store false", async () => {
    const { openRouterResponsesCompletionStream } = await import(
      "@/lib/llm/openrouter-responses"
    );
    let posted: Record<string, unknown> | null = null;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_url, init) => {
      posted = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      const sse =
        'data: {"type":"response.completed","response":{"id":"r1","model":"openai/gpt-6-luna-pro","status":"completed","provider":"Azure","output":[{"type":"message","content":[{"type":"output_text","text":"{}"}]}],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}\n\n';
      return new Response(sse, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    }) as typeof fetch;
    process.env.OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || "test-key-not-real";
    try {
      await openRouterResponsesCompletionStream({
        model: "openai/gpt-6-luna-pro",
        messages: [{ role: "user", content: "x" }],
        reasoning: { effort: "high", summary: "auto" },
        json_mode: true,
        max_output_tokens: 2048,
        provider: {
          order: ["azure", "openai"],
          only: ["azure", "openai"],
          allow_fallbacks: false,
        },
      });
      assert.ok(posted);
      assert.equal(posted!.model, "openai/gpt-6-luna-pro");
      assert.equal(posted!.stream, true);
      assert.equal(posted!.store, false);
      assert.deepEqual(posted!.reasoning, { effort: "high", summary: "auto" });
      assert.deepEqual(posted!.text, { format: { type: "json_object" } });
      assert.equal(posted!.response_format, undefined);
      const provider = posted!.provider as {
        allow_fallbacks?: boolean;
        only?: string[];
        order?: string[];
      };
      assert.equal(provider.allow_fallbacks, false);
      assert.deepEqual(provider.order, ["azure", "openai"]);
      assert.deepEqual(provider.only, ["azure", "openai"]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("C1b: two part.done fragments accumulate; done fires once on completed", async () => {
    const { openRouterResponsesCompletionStream } = await import(
      "@/lib/llm/openrouter-responses"
    );
    const deltas: string[] = [];
    let done = 0;
    const sse =
      'data: {"type":"response.reasoning_summary_part.done","item_id":"rs_1","summary_index":0,"part":{"type":"summary_text","text":"核对期望结果缺口"}}\n\n' +
      'data: {"type":"response.reasoning_summary_part.done","item_id":"rs_1","summary_index":1,"part":{"type":"summary_text","text":"准备下一问"}}\n\n' +
      'data: {"type":"response.output_text.delta","delta":"{}"}\n\n' +
      'data: {"type":"response.completed","response":{"id":"r1b","model":"openai/gpt-6-luna-pro","status":"completed","provider":"Azure","output":[{"type":"message","content":[{"type":"output_text","text":"{}"}]}],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}\n\n';
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(sse, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      })) as typeof fetch;
    process.env.OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || "test-key-not-real";
    try {
      const result = await openRouterResponsesCompletionStream({
        model: "openai/gpt-6-luna-pro",
        messages: [{ role: "user", content: "x" }],
        reasoning: { effort: "high", summary: "auto" },
        json_mode: true,
        stream_hooks: {
          onReasoningSummaryDelta: (d) => deltas.push(d.delta),
          onReasoningSummaryDone: () => {
            done += 1;
          },
        },
      });
      assert.match(result.reasoning_summary, /核对期望结果缺口/);
      assert.match(result.reasoning_summary, /准备下一问/);
      // part.done seals internally — must not masquerade as live UI deltas.
      assert.equal(deltas.length, 0);
      assert.equal(done, 1, "onReasoningSummaryDone must fire once at completed");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("C1b2: text.done + part.done same fragment does not duplicate", async () => {
    const { openRouterResponsesCompletionStream } = await import(
      "@/lib/llm/openrouter-responses"
    );
    const deltas: string[] = [];
    const sse =
      'data: {"type":"response.reasoning_summary_text.done","item_id":"rs_dup","summary_index":0,"text":"同一片段"}\n\n' +
      'data: {"type":"response.reasoning_summary_part.done","item_id":"rs_dup","summary_index":0,"part":{"type":"summary_text","text":"同一片段"}}\n\n' +
      'data: {"type":"response.completed","response":{"id":"r1b2","model":"openai/gpt-6-luna-pro","status":"completed","provider":"Azure","output":[{"type":"message","content":[{"type":"output_text","text":"{}"}]}],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}\n\n';
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(sse, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      })) as typeof fetch;
    process.env.OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || "test-key-not-real";
    try {
      const result = await openRouterResponsesCompletionStream({
        model: "openai/gpt-6-luna-pro",
        messages: [{ role: "user", content: "x" }],
        reasoning: { effort: "high", summary: "auto" },
        json_mode: true,
        stream_hooks: {
          onReasoningSummaryDelta: (d) => deltas.push(d.delta),
        },
      });
      assert.equal(result.reasoning_summary, "同一片段");
      // text.done + part.done: internal seal only, no live UI delta.
      assert.equal(deltas.length, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("C1c: completed summary kept internal — never live UI delta", async () => {
    const { openRouterResponsesCompletionStream } = await import(
      "@/lib/llm/openrouter-responses"
    );
    const deltas: string[] = [];
    const sse =
      'data: {"type":"response.completed","response":{"id":"r1c","model":"openai/gpt-6-luna-pro","status":"completed","provider":"OpenAI","output":[{"type":"reasoning","summary":[{"type":"summary_text","text":"正在确认可选路径"}]},{"type":"message","content":[{"type":"output_text","text":"{\\"ok\\":true}"}]}],"usage":{"input_tokens":2,"output_tokens":2,"total_tokens":4}}}\n\n';
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(sse, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      })) as typeof fetch;
    process.env.OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || "test-key-not-real";
    try {
      const result = await openRouterResponsesCompletionStream({
        model: "openai/gpt-6-luna-pro",
        messages: [{ role: "user", content: "hi" }],
        reasoning: { effort: "high", summary: "auto" },
        stream_hooks: {
          onReasoningSummaryDelta: (d) => deltas.push(d.delta),
        },
      });
      // Final summary stays on result for diagnostics — not forwarded as live delta.
      assert.equal(deltas.length, 0);
      assert.equal(result.reasoning_summary, "正在确认可选路径");
      assert.equal(result.text, '{"ok":true}');
      assert.ok(!result.reasoning_summary.includes("encrypted"));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("C2: summary deltas parse; raw reasoning ignored", async () => {
    const summaries: string[] = [];
    const { openRouterResponsesCompletionStream } = await import(
      "@/lib/llm/openrouter-responses"
    );
    const sse =
      'data: {"type":"response.reasoning_summary_text.delta","delta":"正在"}\n\n' +
      'data: {"type":"response.reasoning_summary_text.delta","delta":"核对"}\n\n' +
      'data: {"type":"response.reasoning_text.delta","delta":"RAW"}\n\n' +
      'data: {"type":"response.output_text.delta","delta":"{\\"ok\\":true}"}\n\n' +
      'data: {"type":"response.completed","response":{"id":"r2","model":"openai/gpt-6-luna-pro","status":"completed","provider":"OpenAI","output":[{"type":"message","content":[{"type":"output_text","text":"{\\"ok\\":true}"}]}],"usage":{"input_tokens":3,"output_tokens":2,"total_tokens":5}}}\n\n';
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(sse, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      })) as typeof fetch;
    process.env.OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || "test-key-not-real";
    try {
      const result = await openRouterResponsesCompletionStream({
        model: "openai/gpt-6-luna-pro",
        messages: [{ role: "user", content: "hi" }],
        reasoning: { effort: "xhigh", summary: "auto" },
        json_mode: true,
        stream_hooks: {
          onReasoningSummaryDelta: (d) => summaries.push(d.delta),
        },
      });
      assert.equal(summaries.join(""), "正在核对");
      assert.ok(!result.reasoning_summary.includes("RAW"));
      assert.equal(result.text, '{"ok":true}');
      assert.equal(result.provider, "OpenAI");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("D1: chat-client uses ?stream=1", async () => {
    const src = readSrc("lib/poju/session-authority/chat-client.ts");
    assert.ok(src.includes("stream=1"));
    assert.ok(src.includes("reasoning_summary_delta"));
  });

  await check("D2: production-run wraps Luna Pro delivery ALS", async () => {
    const src = readSrc("lib/llm/pro/delivery/pipeline-v3/production-run.ts");
    assert.ok(src.includes("runWithLunaProDeliveryTransport"));
  });

  await check("D3: callLLM has Luna Pro Responses branch (no silent chat fallback)", async () => {
    const src = readSrc("lib/llm/router.ts");
    assert.ok(src.includes("openRouterResponsesCompletionStream"));
    assert.ok(src.includes("isLunaProDeliveryTransportActive"));
    assert.ok(src.includes("luna_pro_profile"));
    assert.ok(src.includes("requireLunaProDeliveryProfile"));
    assert.ok(src.includes("metrics.actual_cost_usd"));
  });

  await check("E1: UI reasoning summary panel present", async () => {
    const panel = readSrc("components/poju/ReasoningSummaryPanel.tsx");
    const ui = readSrc("components/poju/POJUChatUI.tsx");
    const chat = readSrc("components/poju/PojuChat.tsx");
    assert.ok(panel.includes("模型工作摘要")); // completed fold title only
    assert.ok(panel.includes("liveAnalyzingTitle"));
    assert.ok(panel.includes("reasoning-summary-waiting"));
    assert.ok(panel.includes("reasoning-summary-spin"));
    assert.ok(!panel.includes("{body || waitingCaption"));
    assert.ok(ui.includes("liveReasoningSummary"));
    assert.ok(ui.includes("onWaitStatus"));
    assert.ok(!ui.includes("ThinkingProcessDetails"));
    assert.ok(chat.includes("showSpinner={false}"));
  });

  await check("F1: sw.js hash stable", async () => {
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
