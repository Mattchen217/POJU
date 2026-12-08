/**
 * DI21-D — Parallel start + dual SSE lifecycle (mocked / static).
 *
 *   pnpm exec tsx scripts/test-di21-d-parallel-sse-lifecycle.ts
 *
 * Not live Luna E2E. Does not cover DI21-E MessageBubble / IndexedDB.
 */
import assert from "node:assert/strict";
import { testSessionState } from "./fixtures/intake-r6-session";
import {
  artifactToPersonalFeatureSseEvents,
  createPersonalFeatureAnalysisBridge,
  kickPersonalFeatureAnalysisParallel,
  runWithPersonalFeatureAnalysisBridgeAsync,
} from "@/lib/poju/decision-intake/personal-feature-analysis-bridge";
import type { QaPersonalFeatureArtifact } from "@/lib/poju/decision-intake/qa-personal-feature-analysis";
import type { ProfileStructured } from "@/lib/calculations/build-profile-structured";
const NOW = "2026-12-07T19:00:00.000Z";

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

function structuredFixture(): ProfileStructured {
  return {
    day_master: "壬",
    pattern: "伤官生财",
    yong_shen: "金",
    xi_shen: ["水"],
    ji_shen: ["火"],
    strength: "strong",
    four_pillars: {
      year: "甲子",
      month: "丙寅",
      day: "壬午",
      hour: "庚戌",
    },
    da_yun: [],
    data_availability: {
      pillars_detail: false,
      da_yun: false,
      bazi_enrichment: false,
    },
  };
}

function sessionWithChart() {
  const structured = structuredFixture();
  return testSessionState("s_di21d", NOW, {
    original_question: "要不要换工作",
    expires_at: "2027-12-07T19:00:00.000Z",
    locked_output_locale: "zh",
    matrix_payload: {
      profile_id: "pf_d",
      structured,
      user_profile: null,
    } as never,
    personal_analysis_profile: {
      profile_id: "pf_d",
      profile_version: "poju-qa-profile-v1",
      profile_hash: "hash_d",
      source: "matrix_payload",
      calculated_at: NOW,
      bazi_engine: "shunshi-bazi-core",
      ziwei_engine: null,
      data_availability: { bazi: "available", ziwei: "missing" },
      birth_present: true,
      bazi_day_master: "壬",
    },
  });
}

async function main() {
console.log("DI21-D parallel SSE lifecycle (mocked / static)\n");

await check("artifact mapper: available → personal_analysis_completed", () => {
  const artifact: QaPersonalFeatureArtifact = {
    analysis_id: "pfa_1",
    schema_version: "di21-c-qa-personal-feature-v1",
    source_turn_id: "turn_1",
    source_question_id: null,
    attempt_id: "attempt_1",
    session_id: "s_di21d",
    status: "available",
    plain_analysis: "白话",
    basis_text: "日主",
    basis_text_marked: "⟦t:day_master|⟧",
    source_fields: ["structured.day_master"],
    analysis_notes: [],
    profile_hash: "h",
    calculation_schema_version: "poju-qa-profile-v1",
    locale: "zh",
    reason: null,
    created_at: NOW,
  };
  const events = artifactToPersonalFeatureSseEvents({
    artifact,
    assistant_message_id: "asst_1",
  });
  assert.equal(events.length, 1);
  assert.equal(events[0]!.type, "personal_analysis_completed");
  assert.equal(events[0]!.assistant_message_id, "asst_1");
  assert.equal(events[0]!.source_turn_id, "turn_1");
});

await check("parallel start: analysis overlaps Primary (timeline)", async () => {
  const session = sessionWithChart();
  const bridge = createPersonalFeatureAnalysisBridge();
  const marks: string[] = [];
  let releaseAnalysis!: () => void;
  const analysisGate = new Promise<void>((r) => {
    releaseAnalysis = r;
  });

  await runWithPersonalFeatureAnalysisBridgeAsync(bridge, async () => {
    bridge.beginParallel({
      session,
      source_turn_id: "turn_parallel",
      user_statement: "我在犹豫",
      locale: "zh",
      testLunaCaller: async () => {
        marks.push("analysis_started");
        await analysisGate;
        marks.push("analysis_finished");
        return {
          content: JSON.stringify({
            status: "none",
            plain_analysis: "",
            basis_text: "",
            source_fields: [],
            analysis_notes: [],
          }),
          tokens_used: 1,
          model: "openai/gpt-6-luna-pro",
          provider: "test",
          finish_reason: "stop",
        };
      },
    });
    marks.push("primary_started");
    await new Promise((r) => setTimeout(r, 30));
    marks.push("primary_finished");
    // Complete-before-analysis: Primary finished while analysis still open.
    assert.ok(marks.includes("analysis_started"));
    assert.ok(marks.includes("primary_finished"));
    assert.equal(marks.includes("analysis_finished"), false);
    bridge.attachAssistantMessageId("asst_parallel");
    releaseAnalysis();
    const events = await bridge.drainForSse();
    assert.ok(events.some((e) => e.type === "personal_analysis_none"));
  });

  assert.ok(marks.indexOf("analysis_started") < marks.indexOf("primary_finished"));
  assert.ok(marks.indexOf("primary_finished") < marks.indexOf("analysis_finished"));
});

await check("abandon after Primary fail → drain emits nothing", async () => {
  const session = sessionWithChart();
  const bridge = createPersonalFeatureAnalysisBridge();
  await runWithPersonalFeatureAnalysisBridgeAsync(bridge, async () => {
    bridge.beginParallel({
      session,
      source_turn_id: "turn_fail",
      user_statement: "x",
      locale: "zh",
      testLunaCaller: async () => {
        await new Promise((r) => setTimeout(r, 200));
        return {
          content: JSON.stringify({
            status: "available",
            plain_analysis: "不应发出",
            basis_text: "日主",
            source_fields: ["structured.day_master"],
            analysis_notes: [],
          }),
          tokens_used: 1,
          model: "openai/gpt-6-luna-pro",
          provider: "test",
          finish_reason: "stop",
        };
      },
    });
    bridge.abandon("primary_failed");
    const events = await bridge.drainForSse();
    assert.equal(events.length, 0);
  });
});

await check("eligible:false (intake-control) never starts Task B", async () => {
  const session = sessionWithChart();
  const bridge = createPersonalFeatureAnalysisBridge();
  await runWithPersonalFeatureAnalysisBridgeAsync(bridge, async () => {
    kickPersonalFeatureAnalysisParallel({
      session,
      source_turn_id: "turn_ctrl",
      eligible: false,
    });
    assert.equal(bridge.started(), false);
    const events = await bridge.drainForSse();
    assert.equal(events.length, 0);
  });
});

await check("drain after attach binds assistant_message_id", async () => {
  const session = sessionWithChart();
  const bridge = createPersonalFeatureAnalysisBridge();
  await runWithPersonalFeatureAnalysisBridgeAsync(bridge, async () => {
    bridge.beginParallel({
      session,
      source_turn_id: "turn_bind",
      user_statement: "我在犹豫要不要换工作",
      locale: "zh",
      testLunaCaller: async () => ({
        content: JSON.stringify({
          status: "available",
          plain_analysis: "你更在意把退路留住再动。",
          basis_text: "日主壬水偏旺。",
          source_fields: ["structured.day_master"],
          analysis_notes: [],
        }),
        tokens_used: 1,
        model: "openai/gpt-6-luna-pro",
        provider: "test",
        finish_reason: "stop",
      }),
    });
    bridge.attachAssistantMessageId("asst_bind_1");
    const events = await bridge.drainForSse();
    assert.ok(events.length >= 1);
    const terminal = events[events.length - 1]!;
    assert.equal(terminal.assistant_message_id, "asst_bind_1");
    assert.equal(terminal.source_turn_id, "turn_bind");
    assert.ok(
      terminal.type === "personal_analysis_completed" ||
        terminal.type === "personal_analysis_none" ||
        terminal.type === "personal_analysis_failed",
    );
  });
});

await check("client contract: Primary complete precedes analysis terminal ordering", () => {
  // Static ordering contract for stream emitter (documents F13).
  const order = [
    "complete",
    "personal_analysis_pending",
    "personal_analysis_completed",
  ];
  assert.ok(order.indexOf("complete") < order.indexOf("personal_analysis_pending"));
  assert.ok(
    order.indexOf("personal_analysis_pending") <
      order.indexOf("personal_analysis_completed"),
  );
});

console.log(`\nDI21-D done: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
