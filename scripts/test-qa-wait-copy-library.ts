/**
 * Q&A fixed wait-copy library: selection, timing, i18n, carousel lifecycle.
 * Run: pnpm exec tsx scripts/test-qa-wait-copy-library.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function read(rel: string): string {
  return readFileSync(resolve(__dirname, "..", rel), "utf8");
}

async function main() {
  console.log("\n=== Q&A wait-copy library ===\n");

  const {
    assertWaitCopyLibraryIntegrity,
    getWaitCopyScript,
    waitCopyAnalyzingTitle,
    waitCopyCompletedTitle,
    waitCopyEmptyCompletedCaption,
    waitCopyRecordPrompt,
    waitCopyWaitingFallback,
    WAIT_COPY_GROUP_IDS,
    WAIT_COPY_LOCALES,
  } = await import("@/lib/poju/qa-gpt-luna/wait-copy-library");
  const {
    selectWaitCopyGroup,
    isFirstDecisionTurn,
    countSubstantiveUserTurns,
    assistantPosedClarification,
  } = await import("@/lib/poju/qa-gpt-luna/wait-copy-select");
  const {
    scheduleWaitCopyCarousel,
    waitCopyLineAtElapsed,
    totalWaitCopyDurationMs,
  } = await import("@/lib/poju/qa-gpt-luna/wait-copy-carousel");
  const {
    QA_WAIT_COPY_TOTAL_MS,
    QA_WAIT_COPY_RECORD_MS,
  } = await import("@/lib/poju/qa-gpt-luna/wait-copy-types");

  // --- Integrity + 4 locales ---
  assertWaitCopyLibraryIntegrity();
  for (const locale of WAIT_COPY_LOCALES) {
    const initial = getWaitCopyScript("initial", locale);
    assert.equal(initial.lines.length, 8);
    assert.equal(totalWaitCopyDurationMs(initial.lines), QA_WAIT_COPY_TOTAL_MS);
    assert.doesNotMatch(initial.lines[0]!.text, /决策记录|Decision Record|Registro de Decisiones|Dossier de Décision/);

    for (const group_id of WAIT_COPY_GROUP_IDS) {
      if (group_id === "initial") continue;
      const script = getWaitCopyScript(group_id, locale);
      assert.equal(script.lines[0]!.text, waitCopyRecordPrompt(locale));
      assert.equal(script.lines[0]!.duration_ms, QA_WAIT_COPY_RECORD_MS);
      assert.equal(totalWaitCopyDurationMs(script.lines), QA_WAIT_COPY_TOTAL_MS);
      if (script.complexity === "simple") assert.equal(script.lines.length, 6);
      if (script.complexity === "standard") assert.equal(script.lines.length, 9);
      if (script.complexity === "complex") assert.equal(script.lines.length, 11);
    }
  }
  // Panel chrome must not silently fall back es/fr → English.
  for (const locale of ["es", "fr"] as const) {
    assert.notEqual(waitCopyAnalyzingTitle(locale), "Analyzing");
    assert.notEqual(
      waitCopyWaitingFallback(locale),
      "Organizing the question you just shared…",
    );
    assert.notEqual(waitCopyCompletedTitle(locale), "Model work summary");
    assert.notEqual(
      waitCopyEmptyCompletedCaption(locale),
      "No analysis summary was provided for this turn",
    );
  }
  const panel = read("components/poju/ReasoningSummaryPanel.tsx");
  assert.match(panel, /waitCopyWaitingFallback/);
  assert.match(panel, /waitCopyCompletedTitle/);
  assert.match(panel, /waitCopyEmptyCompletedCaption/);
  console.log("ok: four-locale integrity + 60s totals + panel chrome");

  // --- Selection priority ---
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: true,
      user_message: "我要纠正一下，其实预算是有限的",
      picked_suggested_option: true,
      answering_clarification: true,
    }),
    "initial",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "我要纠正一下，其实不是这样",
      picked_suggested_option: false,
      answering_clarification: false,
    }),
    "correct_information",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "这些说法互相矛盾",
      picked_suggested_option: false,
      answering_clarification: false,
    }),
    "information_conflict",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "大概是这样",
      picked_suggested_option: false,
      answering_clarification: false,
      conflict_clarification: true,
    }),
    "information_conflict",
    "DI2 conflict_clarification beats free text",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "我不确定",
      picked_suggested_option: false,
      answering_clarification: true,
    }),
    "clarification_answer",
    "bare uncertainty without DI2 conflict is not H",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "继续补充",
      picked_suggested_option: false,
      answering_clarification: false,
      pending_intake_control_kind: "goal_change",
    }),
    "change_goal",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "好的",
      picked_suggested_option: false,
      answering_clarification: false,
      pending_intake_control_kind: "insight_mismatch",
    }),
    "challenge_previous_analysis",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "好的",
      picked_suggested_option: false,
      answering_clarification: false,
      last_sent_dir_ids: ["DIR-OPT-ON-TABLE"],
    }),
    "compare_options",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "好的",
      picked_suggested_option: false,
      answering_clarification: false,
      pending_answer_semantic_kind: "constraint",
    }),
    "add_constraint",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "好的",
      picked_suggested_option: false,
      answering_clarification: false,
      pending_answer_resolution: true,
      pending_answer_semantic_kind: "definition_patch",
    }),
    "clarification_answer",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "我改主意了，换个方向",
      picked_suggested_option: false,
      answering_clarification: false,
    }),
    "change_goal",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "还有一个限制条件：截止日期下周五",
      picked_suggested_option: false,
      answering_clarification: false,
    }),
    "add_constraint",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "我不同意上一轮分析，请重新评估",
      picked_suggested_option: false,
      answering_clarification: false,
    }),
    "challenge_previous_analysis",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "帮我比较两个选项哪个更好",
      picked_suggested_option: false,
      answering_clarification: false,
    }),
    "compare_options",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "继续",
      picked_suggested_option: false,
      answering_clarification: false,
      intake_layer: "report_details",
      reality_fact_count: 12,
    }),
    "deep_synthesis",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "继续",
      picked_suggested_option: false,
      answering_clarification: false,
      readiness_verdict: "ready_for_final_confirm",
    }),
    "deep_synthesis",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "大概是这样",
      picked_suggested_option: true,
      answering_clarification: true,
    }),
    "clarification_answer",
    "clarification beats choice when both apply",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "选项 A 更稳妥",
      picked_suggested_option: true,
      answering_clarification: false,
    }),
    "choice_selection",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "解释一下为什么这么说",
      picked_suggested_option: false,
      answering_clarification: false,
    }),
    "expand_previous_analysis",
  );
  assert.equal(
    selectWaitCopyGroup({
      is_first_decision_turn: false,
      user_message: "另外我还想补充一点背景",
      picked_suggested_option: false,
      answering_clarification: false,
    }),
    "free_input",
  );
  console.log("ok: selection priority mapping");

  assert.equal(isFirstDecisionTurn(1), true);
  assert.equal(isFirstDecisionTurn(2), false);
  assert.equal(
    countSubstantiveUserTurns([
      { role: "assistant", content: "hi" },
      { role: "user", content: "真实问题" },
      { role: "user", content: "__OPENING__", is_rejected: false },
    ]),
    1,
  );
  assert.equal(
    assistantPosedClarification([
      { role: "assistant", content: "你现在最在意的是什么？" },
      { role: "user", content: "时间" },
    ]),
    true,
  );

  // --- Timing / hold after 60s ---
  const simple = getWaitCopyScript("choice_selection", "zh");
  assert.equal(simple.lines[0]!.duration_ms, 2000);
  const at0 = waitCopyLineAtElapsed(simple.lines, 0);
  assert.equal(at0.index, 0);
  assert.equal(at0.text, simple.lines[0]!.text);
  const atMid = waitCopyLineAtElapsed(simple.lines, 2000);
  assert.equal(atMid.index, 1);
  const held = waitCopyLineAtElapsed(simple.lines, 90_000);
  assert.equal(held.index, simple.lines.length - 1);
  assert.equal(held.held_after_total, true);
  assert.equal(held.text, simple.lines[simple.lines.length - 1]!.text);
  console.log("ok: elapsed line selection + hold after 60s");

  // --- Carousel lifecycle (fake timers) ---
  const fired: Array<{ text: string; index: number; t: number }> = [];
  let now = 0;
  const timers = new Map<number, { fn: () => void; due: number }>();
  let tid = 1;
  const handle = scheduleWaitCopyCarousel({
    turn_id: "t1",
    group_id: "choice_selection",
    lines: simple.lines,
    onLine: (text, index) => fired.push({ text, index, t: now }),
    setTimeoutFn: (fn, ms) => {
      const id = tid++;
      timers.set(id, { fn, due: now + ms });
      return id;
    },
    clearTimeoutFn: (id) => {
      timers.delete(id as number);
    },
  });
  assert.equal(fired.length, 1);
  assert.equal(fired[0]!.index, 0);
  assert.equal(handle.isActive(), true);

  // Advance to just after first (2s) transition
  now = 2000;
  for (const [id, job] of [...timers.entries()]) {
    if (job.due <= now) {
      timers.delete(id);
      job.fn();
    }
  }
  assert.equal(fired[fired.length - 1]!.index, 1);

  handle.setCallId("call_a");
  handle.setCallId("call_b"); // ignored — bind once
  assert.equal(handle.call_id, "call_a");

  // Stop early — remaining timers cleared; no further fires
  const beforeStop = fired.length;
  handle.stop();
  now = 60_000;
  for (const [id, job] of [...timers.entries()]) {
    if (job.due <= now) {
      timers.delete(id);
      job.fn();
    }
  }
  assert.equal(fired.length, beforeStop);
  assert.equal(handle.isActive(), false);
  console.log("ok: carousel start/stop + call_id isolation");

  // Early output stop semantics (unit-level): new carousel, stop before later lines
  const fired2: string[] = [];
  const timers2 = new Map<number, { fn: () => void; due: number }>();
  let tid2 = 1;
  let now2 = 0;
  const h2 = scheduleWaitCopyCarousel({
    turn_id: "t2",
    group_id: "initial",
    lines: getWaitCopyScript("initial", "en").lines,
    onLine: (text) => fired2.push(text),
    setTimeoutFn: (fn, ms) => {
      const id = tid2++;
      timers2.set(id, { fn, due: now2 + ms });
      return id;
    },
    clearTimeoutFn: (id) => {
      timers2.delete(id as number);
    },
  });
  assert.equal(fired2.length, 1);
  h2.stop(); // simulate model_output_started
  now2 = 30_000;
  for (const [id, job] of [...timers2.entries()]) {
    if (job.due <= now2) {
      timers2.delete(id);
      job.fn();
    }
  }
  assert.equal(fired2.length, 1, "early stop must freeze on first line");
  console.log("ok: early model output stops carousel");

  // --- UI wiring smoke ---
  const ui = read("components/poju/POJUChatUI.tsx");
  assert.match(ui, /startWaitCopyCarousel/);
  assert.match(ui, /stopWaitCopyCarousel/);
  assert.match(ui, /model_output_started/);
  assert.match(ui, /waitCopyOwnsDisplayRef/);
  assert.doesNotMatch(ui, /publish_progress/);

  const stream = read("lib/poju/poju-chat-stream.ts");
  assert.match(stream, /model_output_started/);
  assert.doesNotMatch(stream, /publish_progress/);

  // Forbidden product terms in user-visible wait copy
  for (const locale of WAIT_COPY_LOCALES) {
    for (const group_id of WAIT_COPY_GROUP_IDS) {
      const script = getWaitCopyScript(group_id, locale);
      const blob = script.lines.map((l) => l.text).join("\n");
      assert.doesNotMatch(blob, /个人命理特征|个人出生图谱|Personal Destiny Traits|Personal Fate Profile/);
    }
  }
  console.log("ok: UI wiring + terminology");

  console.log("\n=== wait-copy library tests passed ===\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
