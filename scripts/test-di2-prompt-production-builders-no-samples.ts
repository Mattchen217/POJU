/**
 * Production-builder prompt audit.
 * Calls real V5/V6 transport + taskBlock builders and report page prompt pairs.
 *
 * Run: pnpm exec tsx scripts/test-di2-prompt-production-builders-no-samples.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createInitialAgentState } from "../lib/poju/agent-state";
import { makeTestBreakthroughCore } from "../lib/poju/test-breakthrough-core-fixture";
import type { PhaseLLMInput } from "../lib/llm/phases/types";
import { buildPhaseTransportInputV6 } from "../lib/llm/phases/oriental-prompt-context-v6";
import {
  buildPhaseTransportInput,
  buildPojuSystemPrompt,
} from "../lib/llm/phases/oriental-prompt-context";
import { buildOpeningTaskBlockV6 } from "../lib/llm/phases/opening-phase-v6";
import { buildCollectingTaskBlockV6 } from "../lib/llm/phases/collecting-phase-v6";
import { buildConfirmationTaskBlockV6 } from "../lib/llm/phases/confirmation-phase-v6";
import { buildDeliveryTaskBlockV6 } from "../lib/llm/phases/delivery-phase-v6";
import { buildTrackingTaskBlockV6 } from "../lib/llm/phases/tracking-phase-v6";
import { buildCollectingTaskBlock } from "../lib/llm/phases/collecting-phase";
import { buildPojuChatCoreSections, POJU_STATEMACHINE_NODES } from "../lib/llm/prompts/poju-base";
import { EASTERN_OS_PERSONA } from "../lib/llm/prompts/eastern-os-persona";
import { DECISION_REPORT_V2_SYSTEM_PROMPT } from "../lib/llm/pro/delivery/decision-report-v2/system-prompt";
import { FACE01_TASK_PROMPT, buildFace01PromptPair } from "../lib/llm/pro/delivery/decision-report-v2/page01/prompt";
import { FACE02_TASK_PROMPT, buildFace02PromptPair } from "../lib/llm/pro/delivery/decision-report-v2/page02/prompt";

const BANS: Array<[RegExp, string]> = [
  [/通常要 1–2 轮/, "round-count expectation"],
  [/目前信息太少、Pivot 还无法看清这个局/, "fixed insufficient-info reply"],
  [/简短接住 → 抽出它与原问题的关联 → 立刻拐回原问题/, "fixed reply step skeleton"],
  [/2–4 句第一阶段洞见/, "fixed insight length"],
  [/2–4 句点透|2–4 句承接/, "fixed collecting length"],
  [/把关系结论讲给用户听 \+ 收尾/, "fixed conclusion+ask combo"],
  [/先自然接住有效信息与已表达情绪，再给/, "fixed catch-then-ask order"],
  [/首句点名接住 →/, "fixed opening catch order"],
  [/你把链条说清楚了/, "continuation stem"],
  [/一针见血/, "forced sharpness"],
  [/承接\+洞察\+一个提问|判断\/点破 \+ 一个提问/, "fixed reply skeleton"],
  [/我是 Eastern OS。我们以东方决策模型为基础/, "identity sample"],
  [/你说的X我清楚了，为了Y我还想确认一下Z/, "retry template"],
  [/欢迎回来、我们继续推进/, "fixed welcome script"],
];

function assertClean(label: string, text: string) {
  assert.ok(text && text.trim().length > 40, `${label} too short`);
  for (const [re, why] of BANS) {
    assert.doesNotMatch(text, re, `${label}: ${why}`);
  }
}

function flattenTransport(system: string, messages: Array<{ role: string; content: string }>): string {
  return [system, ...messages.map((m) => `${m.role}:\n${m.content}`)].join("\n\n");
}

function minimalInput(phase: string): PhaseLLMInput {
  const agent = createInitialAgentState({
    original_question: "我想看看现在是不是该换工作",
    selected_profile_id: null,
  });
  agent.current_phase = phase as never;
  agent.profile_skipped = true;
  if (phase === "collecting_context" || phase === "awaiting_confirmation") {
    agent.breakthrough_core = makeTestBreakthroughCore({
      situation_conclusion: "test",
    }) as never;
    agent.investigation_agenda = [
      {
        id: "a1",
        label: "现实选项",
        critical: true,
        status: "unexplored",
        frame_kind: "modern_action",
        supports: [],
        collection_goal: "了解可选路径",
      },
    ] as never;
    agent.collecting_turn_count = 0;
  }
  return {
    session: {
      session_id: `prompt-audit-${phase}`,
      original_question: "我想看看现在是不是该换工作",
      messages: [
        {
          role: "user",
          content: "我最希望收入改善，同时不要让生活稳定性变差。",
          timestamp: "2026-12-04T00:00:00.000Z",
          client_id: "u1",
        },
      ],
      selected_stored_profile_id: null,
      profile_skipped: true,
      main_delivery_done: phase === "tracking" || phase === "delivered",
      agent_v2: agent,
      locked_output_locale: "zh",
    },
    profile: null,
    base_analysis: null,
    locale: "zh",
    user_message: "我最希望收入改善，同时不要让生活稳定性变差。",
    agent_state: agent,
    archive_data: null,
    tool_injection_context: null,
  } as PhaseLLMInput;
}

async function main() {
  // Static source gates first
  assertClean("POJU_STATEMACHINE_NODES", POJU_STATEMACHINE_NODES);
  assertClean("V5 chat core", buildPojuChatCoreSections("zh").join("\n\n"));
  assertClean("EASTERN_OS_PERSONA", EASTERN_OS_PERSONA);
  assert.match(
    fs.readFileSync("lib/llm/phases/opening-phase-v6.ts", "utf8"),
    /每轮 JSON 必须输出（增量填写/,
  );
  assert.doesNotMatch(
    fs.readFileSync("lib/llm/phases/opening-phase-v6.ts", "utf8"),
    /每轮 JSON 必须输出每轮 JSON 必须输出/,
  );

  const openingInput = minimalInput("opening");
  const collectingInput = minimalInput("collecting_context");

  const openingTaskV6 = buildOpeningTaskBlockV6(openingInput);
  const collectingTaskV6 = buildCollectingTaskBlockV6(collectingInput);
  assertClean("buildOpeningTaskBlockV6", openingTaskV6);
  assertClean("buildCollectingTaskBlockV6", collectingTaskV6);
  assert.match(collectingTaskV6, /【本轮必须接住 · 用户上一答】/);

  const openingTx = await buildPhaseTransportInputV6(openingInput, openingTaskV6);
  const collectingTx = await buildPhaseTransportInputV6(collectingInput, collectingTaskV6);
  assertClean(
    "V6 opening transport",
    flattenTransport(openingTx.system, openingTx.messages as Array<{ role: string; content: string }>),
  );
  assertClean(
    "V6 collecting transport",
    flattenTransport(
      collectingTx.system,
      collectingTx.messages as Array<{ role: string; content: string }>,
    ),
  );

  for (const [phase, builder] of [
    ["awaiting_confirmation", () => buildConfirmationTaskBlockV6(collectingInput, "wrap_up")],
    ["delivered", () => buildDeliveryTaskBlockV6(minimalInput("delivered"))],
    ["tracking", () => buildTrackingTaskBlockV6(minimalInput("tracking"))],
  ] as const) {
    const task = builder();
    assertClean(`V6 ${phase} taskBlock`, task);
    const tx = await buildPhaseTransportInputV6(minimalInput(phase), task);
    assertClean(
      `V6 ${phase} transport`,
      flattenTransport(tx.system, tx.messages as Array<{ role: string; content: string }>),
    );
  }

  // V5 fallback production builders
  const v5System = await buildPojuSystemPrompt(collectingInput);
  assertClean("V5 buildPojuSystemPrompt", v5System);
  assert.match(v5System, /状态任务大纲/);
  const v5CollectingTask = buildCollectingTaskBlock(collectingInput);
  assertClean("V5 buildCollectingTaskBlock", v5CollectingTask);
  const v5Tx = await buildPhaseTransportInput(collectingInput, v5CollectingTask);
  assertClean(
    "V5 collecting transport",
    flattenTransport(v5Tx.system, v5Tx.messages as Array<{ role: string; content: string }>),
  );

  // Report pages: task builders + architecture sources (no chat-style reply samples)
  assertClean("report system", DECISION_REPORT_V2_SYSTEM_PROMPT);
  assertClean("FACE01_TASK_PROMPT", FACE01_TASK_PROMPT);
  assertClean("FACE02_TASK_PROMPT", FACE02_TASK_PROMPT);

  const emptySlice = {
    locale: "zh",
    report_id: "r1",
    decision: {},
    reality_context: {},
    personal_analysis: {},
    report_analysis: {},
  } as never;
  const face01 = buildFace01PromptPair({
    slice: emptySlice,
    termAllowlist: [],
    jsonSchemaHint: "{}",
  });
  const face02 = buildFace02PromptPair({
    slice: emptySlice,
    termAllowlist: [],
    jsonSchemaHint: "{}",
  });
  assertClean("buildFace01PromptPair.system", face01.system);
  assertClean("buildFace02PromptPair.system", face02.system);

  const reportRoot = path.join(
    process.cwd(),
    "lib/llm/pro/delivery/decision-report-v2",
  );
  for (const rel of fs.readdirSync(reportRoot, { recursive: true }) as string[]) {
    const norm = String(rel).replace(/\\/g, "/");
    if (!/(?:prompt\.ts|prompt-templates\.ts)$/.test(norm)) continue;
    const text = fs.readFileSync(path.join(reportRoot, rel), "utf8");
    assertClean(`report file ${norm}`, text);
  }

  console.log("ok: production builders and report prompts clean of positive reply samples");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
