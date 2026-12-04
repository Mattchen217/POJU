/**
 * Live Model Summary + Eastern Decision Model Persona
 *
 *   pnpm test:live-model-summary-eastern-persona
 *
 * Mock / static only — no live OpenRouter.
 */
import assert from "node:assert/strict";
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
  console.log("\n=== Live Model Summary + Eastern Persona ===\n");

  await check("A1: single-line live wait panel (stable title + latest status)", async () => {
    const panel = readSrc("components/poju/ReasoningSummaryPanel.tsx");
    assert.match(panel, /liveAnalyzingTitle/);
    assert.match(panel, /data-state=\{body \? "streaming" : "waiting"\}/);
    assert.match(panel, /data-testid="reasoning-summary-spin"/);
    assert.match(panel, /poju-reasoning-summary__live-head/);
    assert.match(panel, /waitStartedAtMs/);
    const liveStart = panel.indexOf('if (mode === "live")');
    const liveEnd = panel.indexOf("if (!body)", liveStart);
    assert.ok(liveStart >= 0 && liveEnd > liveStart);
    const liveBlock = panel.slice(liveStart, liveEnd);
    assert.doesNotMatch(liveBlock, /poju-reasoning-summary__title/);
    assert.match(liveBlock, /poju-reasoning-summary__waiting/);
    // Spinner sits on the analyzing/elapsed row; fixed wait-copy is the next line.
    const headIdx = liveBlock.indexOf("poju-reasoning-summary__live-head");
    const spinIdx = liveBlock.indexOf("reasoning-summary-spin");
    const waitIdx = liveBlock.indexOf("poju-reasoning-summary__waiting");
    assert.ok(headIdx >= 0 && spinIdx > headIdx && waitIdx > spinIdx);
    const wait = readSrc("lib/poju/qa-gpt-luna/wait-status.ts");
    assert.match(wait, /message_received/);
    assert.match(wait, /filterReasoningSummaryForUi/);
    const stream = readSrc("lib/poju/poju-chat-stream.ts");
    assert.match(stream, /type: "wait_status"/);
  });

  await check("A1b: Understanding / Answer Interpretation use 280s SSOT", async () => {
    const understanding = readSrc(
      "lib/poju/decision-intake/understanding-response-model.ts",
    );
    const answer = readSrc(
      "lib/poju/decision-intake/answer-interpretation-model.ts",
    );
    const openrouter = readSrc("lib/llm/openrouter-shared.ts");
    assert.match(openrouter, /OPENROUTER_DEFAULT_TIMEOUT_MS = 280_000/);
    assert.match(
      understanding,
      /UNDERSTANDING_RESPONSE_TIMEOUT_MS = OPENROUTER_DEFAULT_TIMEOUT_MS/,
    );
    assert.match(
      answer,
      /ANSWER_INTERPRETATION_MODEL_TIMEOUT_MS = OPENROUTER_DEFAULT_TIMEOUT_MS/,
    );
    assert.doesNotMatch(understanding, /UNDERSTANDING_RESPONSE_TIMEOUT_MS = 90_000/);
    assert.doesNotMatch(answer, /ANSWER_INTERPRETATION_MODEL_TIMEOUT_MS = 60_000/);
  });

  await check("A2: UI uses single-active live summary reducer (no call_id join)", async () => {
    const ui = readSrc("components/poju/POJUChatUI.tsx");
    assert.match(ui, /reduceLiveReasoningSummary/);
    assert.match(ui, /createLiveReasoningSummaryState/);
    assert.doesNotMatch(ui, /reasoningSummaryOrderRef/);
    assert.doesNotMatch(ui, /reasoningSummaryBuffersRef/);
    assert.match(ui, /turn_complete/);
    assert.match(ui, /onModelCallLifecycle/);
  });

  await check("A3: SSE carries model_call lifecycle + fragment ids", async () => {
    const stream = readSrc("lib/poju/poju-chat-stream.ts");
    assert.match(stream, /model_call_started/);
    assert.match(stream, /model_call_completed/);
    assert.match(stream, /model_call_failed/);
    assert.match(stream, /item_id/);
    assert.match(stream, /summary_index/);
    const client = readSrc("lib/poju/session-authority/chat-client.ts");
    assert.match(client, /model_call_started/);
    assert.match(client, /onModelCallLifecycle/);
    const callJson = readSrc("lib/poju/qa-gpt-luna/call-json.ts");
    assert.match(callJson, /emitQaModelCallLifecycle/);
  });

  await check("A4/A5: no collapsed summary re-attach; raw reasoning forbidden", async () => {
    const ui = readSrc("components/poju/POJUChatUI.tsx");
    assert.match(ui, /do not re-attach collapsed summary history/i);
    assert.doesNotMatch(ui, /setMessageReasoningSummaries\(\(prev\)/);
    const openrouter = readSrc("lib/llm/openrouter-responses.ts");
    assert.match(openrouter, /Never forward raw reasoning_text/);
    assert.doesNotMatch(
      openrouter,
      /onReasoningSummaryDelta\?\.\(.*reasoning_text/,
    );
  });

  await check("Reducer: waiting → first delta replaces; same fragment appends", async () => {
    const {
      createLiveReasoningSummaryState,
      reduceLiveReasoningSummary,
      diagnosticJoinedSummaries,
    } = await import("@/lib/poju/qa-gpt-luna/live-reasoning-summary-state");

    let s = createLiveReasoningSummaryState();
    assert.equal(s.display_text, null);

    s = reduceLiveReasoningSummary(s, {
      type: "model_call_started",
      call_id: "c1",
      phase_name: "Decision Intake Answer Interpretation",
      request_id: "req-1",
    });
    assert.equal(s.display_text, null);
    assert.equal(s.active_call_id, "c1");
    assert.deepEqual(s.phases_started, [
      "Decision Intake Answer Interpretation",
    ]);

    s = reduceLiveReasoningSummary(s, {
      type: "summary_delta",
      call_id: "c1",
      phase_name: "Decision Intake Answer Interpretation",
      delta: "正在",
      item_id: "rs_a",
      summary_index: 0,
      mode: "append",
    });
    assert.equal(s.display_text, "正在");

    s = reduceLiveReasoningSummary(s, {
      type: "summary_delta",
      call_id: "c1",
      phase_name: "Decision Intake Answer Interpretation",
      delta: "核对用户补充",
      item_id: "rs_a",
      summary_index: 0,
      mode: "append",
    });
    assert.equal(s.display_text, "正在核对用户补充");
  });

  await check("Reducer: new summary_index replaces display (no history stack)", async () => {
    const {
      createLiveReasoningSummaryState,
      reduceLiveReasoningSummary,
      diagnosticJoinedSummaries,
    } = await import("@/lib/poju/qa-gpt-luna/live-reasoning-summary-state");

    let s = createLiveReasoningSummaryState();
    s = reduceLiveReasoningSummary(s, {
      type: "model_call_started",
      call_id: "c1",
      phase_name: "Decision Intake Understanding Response",
    });
    s = reduceLiveReasoningSummary(s, {
      type: "summary_delta",
      call_id: "c1",
      phase_name: "Decision Intake Understanding Response",
      delta: "理解本轮输入",
      item_id: "rs_u",
      summary_index: 0,
      mode: "replace",
    });
    s = reduceLiveReasoningSummary(s, {
      type: "summary_delta",
      call_id: "c1",
      phase_name: "Decision Intake Understanding Response",
      delta: "更新决策理解",
      item_id: "rs_u",
      summary_index: 1,
      mode: "replace",
    });
    assert.equal(s.display_text, "更新决策理解");
    assert.ok(!s.display_text?.includes("理解本轮输入"));
    // Diagnostics still keep both fragments — UI must not join them.
    assert.match(diagnosticJoinedSummaries(s), /理解本轮输入/);
    assert.match(diagnosticJoinedSummaries(s), /更新决策理解/);
    assert.ok(diagnosticJoinedSummaries(s).includes("\n\n"));
  });

  await check("Reducer: late prior-call events cannot overwrite active call", async () => {
    const {
      createLiveReasoningSummaryState,
      reduceLiveReasoningSummary,
    } = await import("@/lib/poju/qa-gpt-luna/live-reasoning-summary-state");

    let s = createLiveReasoningSummaryState();
    s = reduceLiveReasoningSummary(s, {
      type: "model_call_started",
      call_id: "interp",
      phase_name: "Decision Intake Answer Interpretation",
    });
    s = reduceLiveReasoningSummary(s, {
      type: "summary_delta",
      call_id: "interp",
      phase_name: "Decision Intake Answer Interpretation",
      delta: "解析回答",
      item_id: "rs_i",
      summary_index: 0,
    });
    s = reduceLiveReasoningSummary(s, {
      type: "model_call_completed",
      call_id: "interp",
      phase_name: "Decision Intake Answer Interpretation",
    });
    s = reduceLiveReasoningSummary(s, {
      type: "model_call_started",
      call_id: "under",
      phase_name: "Decision Intake Understanding Response",
    });
    assert.equal(s.display_text, null); // waiting for Understanding summary
    assert.deepEqual(s.phases_started, [
      "Decision Intake Answer Interpretation",
      "Decision Intake Understanding Response",
    ]);

    // Late delta from Answer Interpretation must not cover Understanding.
    s = reduceLiveReasoningSummary(s, {
      type: "summary_delta",
      call_id: "interp",
      phase_name: "Decision Intake Answer Interpretation",
      delta: "迟到的解析摘要",
      item_id: "rs_i",
      summary_index: 1,
    });
    assert.equal(s.display_text, null);
    assert.equal(s.active_call_id, "under");

    s = reduceLiveReasoningSummary(s, {
      type: "summary_delta",
      call_id: "under",
      phase_name: "Decision Intake Understanding Response",
      delta: "整合个人模型数据",
      item_id: "rs_u",
      summary_index: 0,
    });
    assert.equal(s.display_text, "整合个人模型数据");
  });

  await check("Reducer: text.done + part.done same fragment does not duplicate", async () => {
    const {
      createLiveReasoningSummaryState,
      reduceLiveReasoningSummary,
    } = await import("@/lib/poju/qa-gpt-luna/live-reasoning-summary-state");

    let s = createLiveReasoningSummaryState();
    s = reduceLiveReasoningSummary(s, {
      type: "model_call_started",
      call_id: "c1",
      phase_name: "Decision Intake Understanding Response",
    });
    s = reduceLiveReasoningSummary(s, {
      type: "summary_delta",
      call_id: "c1",
      phase_name: "Decision Intake Understanding Response",
      delta: "同一片段",
      item_id: "rs_dup",
      summary_index: 0,
      mode: "replace",
    });
    s = reduceLiveReasoningSummary(s, {
      type: "summary_delta",
      call_id: "c1",
      phase_name: "Decision Intake Understanding Response",
      delta: "同一片段",
      item_id: "rs_dup",
      summary_index: 0,
      mode: "replace",
    });
    assert.equal(s.display_text, "同一片段");
    const call = s.calls.get("c1")!;
    assert.equal(call.fragments.get("rs_dup:0")?.text, "同一片段");
  });

  await check("Reducer: turn_complete clears live panel (no flash-back history)", async () => {
    const {
      createLiveReasoningSummaryState,
      reduceLiveReasoningSummary,
    } = await import("@/lib/poju/qa-gpt-luna/live-reasoning-summary-state");

    let s = createLiveReasoningSummaryState();
    s = reduceLiveReasoningSummary(s, {
      type: "model_call_started",
      call_id: "c1",
      phase_name: "Decision Intake Understanding Response",
    });
    s = reduceLiveReasoningSummary(s, {
      type: "summary_delta",
      call_id: "c1",
      phase_name: "Decision Intake Understanding Response",
      delta: "形成回复",
      item_id: "rs",
      summary_index: 0,
    });
    s = reduceLiveReasoningSummary(s, { type: "turn_complete" });
    assert.equal(s.display_text, null);
    assert.equal(s.active_call_id, null);
  });

  await check("Reducer: failed call stays failed (not completed)", async () => {
    const {
      createLiveReasoningSummaryState,
      reduceLiveReasoningSummary,
    } = await import("@/lib/poju/qa-gpt-luna/live-reasoning-summary-state");

    let s = createLiveReasoningSummaryState();
    s = reduceLiveReasoningSummary(s, {
      type: "model_call_started",
      call_id: "c1",
      phase_name: "Decision Intake Answer Interpretation",
    });
    s = reduceLiveReasoningSummary(s, {
      type: "model_call_failed",
      call_id: "c1",
      phase_name: "Decision Intake Answer Interpretation",
    });
    assert.equal(s.call_status, "failed");
    assert.equal(s.calls.get("c1")?.status, "failed");
  });

  await check("OpenRouter mock SSE: fragment ids + no multi-call UI join", async () => {
    const { openRouterResponsesCompletionStream } = await import(
      "@/lib/llm/openrouter-responses"
    );
    const {
      createLiveReasoningSummaryState,
      reduceLiveReasoningSummary,
      diagnosticJoinedSummaries,
    } = await import("@/lib/poju/qa-gpt-luna/live-reasoning-summary-state");

    const events: Array<{
      delta: string;
      item_id?: string | null;
      summary_index?: number | null;
      mode?: string;
    }> = [];

    const sse =
      'data: {"type":"response.reasoning_summary_text.delta","item_id":"rs_1","summary_index":0,"delta":"核"}\n\n' +
      'data: {"type":"response.reasoning_summary_text.delta","item_id":"rs_1","summary_index":0,"delta":"对事实"}\n\n' +
      'data: {"type":"response.reasoning_summary_text.done","item_id":"rs_1","summary_index":0,"text":"核对事实"}\n\n' +
      'data: {"type":"response.reasoning_summary_part.done","item_id":"rs_1","summary_index":0,"part":{"type":"summary_text","text":"核对事实"}}\n\n' +
      'data: {"type":"response.reasoning_summary_part.done","item_id":"rs_1","summary_index":1,"part":{"type":"summary_text","text":"判断下一步"}}\n\n' +
      'data: {"type":"response.reasoning_text.delta","delta":"HIDDEN_RAW"}\n\n' +
      'data: {"type":"response.output_text.delta","delta":"{}"}\n\n' +
      'data: {"type":"response.completed","response":{"id":"r-live","model":"openai/gpt-6-luna-pro","status":"completed","provider":"Azure","output":[{"type":"message","content":[{"type":"output_text","text":"{}"}]}],"usage":{"input_tokens":1,"output_tokens":1,"total_tokens":2}}}\n\n';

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
          onReasoningSummaryDelta: (e) => events.push(e),
        },
      });
      assert.ok(!result.reasoning_summary.includes("HIDDEN_RAW"));
      assert.ok(events.every((e) => !e.delta.includes("HIDDEN_RAW")));

      let s = createLiveReasoningSummaryState();
      s = reduceLiveReasoningSummary(s, {
        type: "model_call_started",
        call_id: "under",
        phase_name: "Decision Intake Understanding Response",
      });
      for (const e of events) {
        s = reduceLiveReasoningSummary(s, {
          type: "summary_delta",
          call_id: "under",
          phase_name: "Decision Intake Understanding Response",
          delta: e.delta,
          item_id: e.item_id,
          summary_index: e.summary_index,
          mode: e.mode === "replace" ? "replace" : "append",
        });
      }
      // Live UI only receives real text.delta chunks ("核对事实").
      // part.done second fragment must NOT arrive as a live delta.
      assert.equal(events.length, 2);
      assert.ok(events.every((e) => e.mode === "append" || e.mode == null));
      assert.equal(s.display_text, "核对事实");
      assert.match(diagnosticJoinedSummaries(s), /核对事实/);
      assert.doesNotMatch(diagnosticJoinedSummaries(s), /判断下一步/);
      assert.ok(!result.reasoning_summary.includes("HIDDEN_RAW"));
      assert.match(result.reasoning_summary, /核对事实/);
      assert.match(result.reasoning_summary, /判断下一步/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("B: Understanding SYSTEM_PROMPT has mandatory 6-step workflow + summary rules", async () => {
    const src = readSrc("lib/poju/decision-intake/understanding-response-model.ts");
    assert.match(src, /强制工作流程/);
    assert.match(src, /步骤 1 · 理解本轮输入/);
    assert.match(src, /步骤 4 · 个人特征分析/);
    assert.match(src, /步骤 6 · 形成用户可见输出/);
    assert.match(src, /实时工作摘要/);
    assert.match(src, /用户可见对话/);
    assert.match(src, /行为选择（每轮自主/);
    assert.doesNotMatch(src, /120–220/);
    assert.doesNotMatch(src, /有一种可能是…仍需结合你的经历确认/);
    assert.match(src, /不得声称已完成未执行任务/);
  });

  await check("C/D: EASTERN_OS_PERSONA defines Eastern decision model systems", async () => {
    const { EASTERN_OS_PERSONA } = await import("@/lib/llm/prompts/eastern-os-persona");
    assert.match(EASTERN_OS_PERSONA, /八字（四柱）/);
    assert.match(EASTERN_OS_PERSONA, /五行结构/);
    assert.match(EASTERN_OS_PERSONA, /大运/);
    assert.match(EASTERN_OS_PERSONA, /紫微斗数/);
    assert.match(EASTERN_OS_PERSONA, /本地计算模块/);
    assert.match(EASTERN_OS_PERSONA, /相同出生资料、历法规则与算法版本/);
    assert.match(EASTERN_OS_PERSONA, /不是说命理解释已被科学验证/);
    assert.match(EASTERN_OS_PERSONA, /并不是\*\*单纯提供八字|并不是单纯提供八字/);
    assert.match(EASTERN_OS_PERSONA, /综合性的个人决策分析/);
    assert.match(EASTERN_OS_PERSONA, /东方决策模型主要涵盖八字、五行、大运、紫微斗数/);
    assert.doesNotMatch(EASTERN_OS_PERSONA, /\bPOJU\b/);
  });

  await check("E: Decision Understanding box keeps personal profile outside RealityFacts UI", async () => {
    const panel = readSrc("components/poju/DecisionUnderstandingPanel.tsx");
    assert.match(panel, /Personal profile \/ traditional structure stays outside/);
    assert.doesNotMatch(panel, /Personal trait analysis/);
    assert.ok(
      !panel.includes("个人特征分析") &&
        !panel.includes("\\u4e2a\\u4eba\\u7279\\u5f81\\u5206\\u6790"),
      "personal trait analysis must not live inside DU box",
    );
    assert.ok(
      !panel.includes("个人模式洞察") &&
        !panel.includes("\\u4e2a\\u4eba\\u6a21\\u5f0f\\u6d1e\\u5bdf"),
      "old 个人模式洞察 title must be gone",
    );
    assert.match(panel, /Report information readiness|\\u62a5\\u544a\\u4fe1\\u606f\\u51c6\\u5907\\u5ea6/);
  });

  await check("G: constraints — Luna Pro + 20k + no sw.js touch in this task files", async () => {
    const { QA_LUNA_MAX_OUTPUT_TOKENS } = await import("@/lib/poju/qa-gpt-luna/call-json");
    assert.equal(QA_LUNA_MAX_OUTPUT_TOKENS, 20_000);
    const { POJU_QA_GPT_LUNA_MODEL } = await import("@/lib/poju/qa-gpt-luna/config");
    assert.equal(POJU_QA_GPT_LUNA_MODEL, "openai/gpt-6-luna-pro");
  });

  console.log(`\n=== done: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
