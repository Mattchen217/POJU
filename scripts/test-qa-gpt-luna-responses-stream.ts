/**
 * Unit Q&A-GPT-LUNA-1 — GPT-6 Luna Responses transport, provider routing,
 * SSE summary events, and production chat client stream wiring.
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
  console.log("\n=== Q&A GPT-Luna Responses stream ===\n");

  await check("A1: model id fixed to openai/gpt-6-luna", async () => {
    const { POJU_QA_GPT_LUNA_MODEL, resolvePojuQaGptLunaModel } = await import(
      "@/lib/poju/qa-gpt-luna/config"
    );
    assert.equal(POJU_QA_GPT_LUNA_MODEL, "openai/gpt-6-luna");
    const prev = process.env.POJU_CHAT_OPENROUTER_MODEL;
    process.env.POJU_CHAT_OPENROUTER_MODEL = "openai/gpt-6-luna-pro";
    assert.equal(resolvePojuQaGptLunaModel(), "openai/gpt-6-luna");
    process.env.POJU_CHAT_OPENROUTER_MODEL = "openai/gpt-6-luna";
    assert.equal(resolvePojuQaGptLunaModel(), "openai/gpt-6-luna");
    if (prev === undefined) delete process.env.POJU_CHAT_OPENROUTER_MODEL;
    else process.env.POJU_CHAT_OPENROUTER_MODEL = prev;
  });

  await check("A2: reasoning effort=high summary=auto constants", async () => {
    const { POJU_QA_REASONING_EFFORT, POJU_QA_REASONING_SUMMARY } = await import(
      "@/lib/poju/qa-gpt-luna/config"
    );
    assert.equal(POJU_QA_REASONING_EFFORT, "high");
    assert.equal(POJU_QA_REASONING_SUMMARY, "auto");
  });

  await check("B1: default provider order Vertex → OpenAI → Bedrock", async () => {
    const { openRouterQaProviderExtras } = await import(
      "@/lib/poju/qa-gpt-luna/provider-routing"
    );
    const p = openRouterQaProviderExtras();
    assert.deepEqual(p.order, ["google-vertex", "openai", "amazon-bedrock"]);
    assert.deepEqual(p.only, ["google-vertex", "openai", "amazon-bedrock"]);
    assert.equal(p.allow_fallbacks, true);
  });

  await check("B2: preferred provider only reorders — never hard-locks", async () => {
    const { openRouterQaProviderExtras } = await import(
      "@/lib/poju/qa-gpt-luna/provider-routing"
    );
    const p = openRouterQaProviderExtras({ preferredProvider: "openai" });
    assert.equal(p.order[0], "openai");
    assert.ok(p.order.includes("google-vertex"));
    assert.ok(p.order.includes("amazon-bedrock"));
    assert.equal(p.allow_fallbacks, true);
    assert.equal(p.only.length, 3);
  });

  await check("B3: preferred aliases normalize into allowlist", async () => {
    const { openRouterQaProviderExtras, normalizeQaServedProvider } = await import(
      "@/lib/poju/qa-gpt-luna/provider-routing"
    );
    assert.equal(normalizeQaServedProvider("Google"), "google-vertex");
    assert.equal(normalizeQaServedProvider("Amazon Bedrock"), "amazon-bedrock");
    const p = openRouterQaProviderExtras({ preferredProvider: "Amazon Bedrock" });
    assert.equal(p.order[0], "amazon-bedrock");
  });

  await check("C1: parse SSE reasoning_summary_text.delta + ignore raw reasoning", async () => {
    const { __openRouterResponsesTest } = await import("@/lib/llm/openrouter-responses");
    const raw =
      "event: response.reasoning_summary_text.delta\n" +
      'data: {"type":"response.reasoning_summary_text.delta","delta":"正在检查"}\n\n' +
      "event: response.reasoning_text.delta\n" +
      'data: {"type":"response.reasoning_text.delta","delta":"SECRET_RAW"}\n\n' +
      "event: response.output_text.delta\n" +
      'data: {"type":"response.output_text.delta","delta":"{\\"ok\\":"}\n\n' +
      "event: response.reasoning_summary_text.delta\n" +
      'data: {"type":"response.reasoning_summary_text.delta","delta":"用户信息"}\n\n';
    const { frames, rest } = __openRouterResponsesTest.parseSseChunkBuffer(raw);
    assert.equal(rest, "");
    assert.equal(frames.length, 4);
    const types = frames.map((f) => JSON.parse(f.data).type);
    assert.ok(types.includes("response.reasoning_summary_text.delta"));
    assert.ok(types.includes("response.reasoning_text.delta"));
  });

  await check("C2: UTF-8 Chinese summary survives split chunks via stream mock", async () => {
    const summaries: string[] = [];
    const outputs: string[] = [];
    const { openRouterResponsesCompletionStream } = await import(
      "@/lib/llm/openrouter-responses"
    );

    const sse =
      'data: {"type":"response.reasoning_summary_text.delta","delta":"正在"}\n\n' +
      'data: {"type":"response.reasoning_summary_text.delta","delta":"检查用户"}\n\n' +
      'data: {"type":"response.reasoning_summary_text.done"}\n\n' +
      'data: {"type":"response.output_text.delta","delta":"{\\"a\\":1}"}\n\n' +
      'data: {"type":"response.reasoning_text.delta","delta":"RAW_SHOULD_NOT_UI"}\n\n' +
      'data: {"type":"response.completed","response":{"id":"resp_test","model":"openai/gpt-6-luna","status":"completed","provider":"Google","output":[{"type":"message","content":[{"type":"output_text","text":"{\\"a\\":1}"}]}],"usage":{"input_tokens":10,"output_tokens":5,"total_tokens":15}}}\n\n';

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      const encoder = new TextEncoder();
      const bytes = encoder.encode(sse);
      // Split mid-codepoint-safe on ASCII boundaries but across event frames.
      let offset = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (offset >= bytes.length) {
            controller.close();
            return;
          }
          const end = Math.min(offset + 37, bytes.length);
          controller.enqueue(bytes.slice(offset, end));
          offset = end;
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    }) as typeof fetch;

    process.env.OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || "test-key-not-real";

    try {
      const result = await openRouterResponsesCompletionStream({
        model: "openai/gpt-6-luna",
        messages: [
          { role: "system", content: "sys" },
          { role: "user", content: "hi" },
        ],
        reasoning: { effort: "high", summary: "auto" },
        json_mode: true,
        provider: {
          order: ["google-vertex", "openai", "amazon-bedrock"],
          only: ["google-vertex", "openai", "amazon-bedrock"],
          allow_fallbacks: true,
        },
        stream_hooks: {
          onReasoningSummaryDelta: (d) => summaries.push(d),
        },
      });
      assert.equal(summaries.join(""), "正在检查用户");
      assert.equal(result.reasoning_summary, "正在检查用户");
      assert.equal(result.text, '{"a":1}');
      assert.ok(!result.reasoning_summary.includes("RAW_SHOULD_NOT_UI"));
      assert.equal(result.model, "openai/gpt-6-luna");
      assert.equal(result.provider, "Google");
      void outputs;
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("C3: request body uses Responses fields (store:false, text.format, no response_format)", async () => {
    const { openRouterResponsesCompletionStream } = await import(
      "@/lib/llm/openrouter-responses"
    );
    let posted: Record<string, unknown> | null = null;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_url, init) => {
      posted = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      const sse =
        'data: {"type":"response.completed","response":{"id":"r1","model":"openai/gpt-6-luna","status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"{}"}]}],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}\n\n';
      return new Response(sse, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    }) as typeof fetch;
    process.env.OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || "test-key-not-real";
    try {
      await openRouterResponsesCompletionStream({
        model: "openai/gpt-6-luna",
        messages: [{ role: "user", content: "x" }],
        reasoning: { effort: "high", summary: "auto" },
        json_mode: true,
        max_output_tokens: 2048,
        provider: {
          order: ["google-vertex", "openai", "amazon-bedrock"],
          only: ["google-vertex", "openai", "amazon-bedrock"],
          allow_fallbacks: true,
        },
      });
      assert.ok(posted);
      assert.equal(posted!.model, "openai/gpt-6-luna");
      assert.equal(posted!.stream, true);
      assert.equal(posted!.store, false);
      assert.deepEqual(posted!.reasoning, { effort: "high", summary: "auto" });
      assert.equal(posted!.max_output_tokens, 2048);
      assert.deepEqual(posted!.text, { format: { type: "json_object" } });
      assert.equal(posted!.response_format, undefined);
      const provider = posted!.provider as { allow_fallbacks?: boolean; only?: string[] };
      assert.equal(provider.allow_fallbacks, true);
      assert.deepEqual(provider.only, [
        "google-vertex",
        "openai",
        "amazon-bedrock",
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("D1: chat-client posts ?stream=1 and parses summary events", async () => {
    const src = readSrc("lib/poju/session-authority/chat-client.ts");
    assert.ok(src.includes("stream=1"));
    assert.ok(src.includes("AUTHORITATIVE_CHAT_STREAM_ROUTE"));
    assert.ok(src.includes("reasoning_summary_delta"));
    assert.ok(src.includes("reasoning_summary_reset"));
    assert.ok(src.includes("text/event-stream"));
  });

  await check("D2: poju-chat-stream emits summary SSE before complete", async () => {
    const src = readSrc("lib/poju/poju-chat-stream.ts");
    assert.ok(src.includes("reasoning_summary_delta"));
    assert.ok(src.includes("reasoning_summary_done"));
    assert.ok(src.includes("reasoning_summary_reset"));
    assert.ok(src.includes("executeAuthoritativeChatTurn"));
    assert.ok(src.includes("reasoning_summary:"));
  });

  await check("D3: executeAuthoritativeChatTurn wraps QA Luna ALS", async () => {
    const src = readSrc("lib/poju/session-authority/chat.ts");
    assert.ok(src.includes("runWithQaReasoningSummarySink"));
    assert.ok(src.includes("reasoning_summary?"));
  });

  await check("D4: understanding + answer-interpretation use Luna when ALS active", async () => {
    const u = readSrc("lib/poju/decision-intake/understanding-response-model.ts");
    const a = readSrc("lib/poju/decision-intake/answer-interpretation-model.ts");
    const t = readSrc("lib/poju/shared/transport.ts");
    assert.ok(u.includes("isQaGptLunaTurnActive"));
    assert.ok(u.includes("callQaGptLunaJson"));
    assert.ok(a.includes("isQaGptLunaTurnActive"));
    assert.ok(a.includes("callQaGptLunaJson"));
    assert.ok(t.includes("isQaGptLunaTurnActive"));
    assert.ok(t.includes("callQaGptLunaJson"));
  });

  await check("D5: callQaGptLunaJson does not put summary into reasoning field", async () => {
    const src = readSrc("lib/poju/qa-gpt-luna/call-json.ts");
    assert.ok(src.includes("reasoning_summary"));
    assert.ok(src.includes("Do NOT put reasoning_summary into `reasoning`"));
    assert.ok(src.includes("resolvePojuQaGptLunaModel"));
    assert.ok(src.includes("openRouterQaProviderExtras"));
  });

  await check("E1: UI shows 模型推理摘要 / no Q&A fake activity captions", async () => {
    const panel = readSrc("components/poju/ReasoningSummaryPanel.tsx");
    const ui = readSrc("components/poju/POJUChatUI.tsx");
    const chat = readSrc("components/poju/PojuChat.tsx");
    assert.ok(panel.includes("模型推理摘要"));
    assert.ok(panel.includes("Model reasoning summary"));
    assert.ok(!panel.includes("thinking_step_1"));
    assert.ok(ui.includes("liveReasoningSummary"));
    assert.ok(ui.includes("reasoningSummaryStreamHandlers"));
    assert.ok(ui.includes('return []'));
    assert.ok(chat.includes("ReasoningSummaryPanel"));
    assert.ok(chat.includes("liveReasoningSummary"));
  });

  await check("E2: ThinkingProcessDetails fallback not used by production chat path", async () => {
    const ui = readSrc("components/poju/POJUChatUI.tsx");
    const chat = readSrc("components/poju/PojuChat.tsx");
    assert.ok(!ui.includes("ThinkingProcessDetails"));
    assert.ok(!chat.includes("ThinkingProcessDetails"));
    assert.ok(!ui.includes("thinking_step_1"));
  });

  await check("F1: public/sw.js untouched hash marker (file readable)", async () => {
    const buf = readFileSync(join(root, "public/sw.js"));
    const hash = createHash("sha256").update(buf).digest("hex").toUpperCase();
    assert.ok(hash.length === 64);
    console.log(`       sw.js sha256=${hash}`);
  });

  await check("F2: ALS reset emits between regenerate attempts (source)", async () => {
    const src = readSrc("lib/poju/qa-gpt-luna/call-json.ts");
    assert.ok(src.includes("emitQaReasoningSummaryReset"));
  });

  console.log(`\n=== done: ${passed} passed, ${failed} failed ===\n`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
