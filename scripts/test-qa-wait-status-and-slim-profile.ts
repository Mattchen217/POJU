/**
 * Fix1 wait_status + Fix3 slim Q&A personal_profile contracts.
 * Run: pnpm exec tsx scripts/test-qa-wait-status-and-slim-profile.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function read(rel: string): string {
  return readFileSync(resolve(__dirname, "..", rel), "utf8");
}

async function main() {
  console.log("\n=== Q&A wait status + slim personal profile ===\n");

  const {
    buildQaWaitStatusText,
    filterReasoningSummaryForUi,
  } = await import("@/lib/poju/qa-gpt-luna/wait-status");
  const {
    createLiveReasoningSummaryState,
    reduceLiveReasoningSummary,
  } = await import("@/lib/poju/qa-gpt-luna/live-reasoning-summary-state");
  const {
    buildQaRelevantTraits,
    personalProfileContextForPrompt,
  } = await import("@/lib/poju/decision-intake/personal-profile-context");

  const t1 = buildQaWaitStatusText({
    stage: "message_received",
    locale: "zh",
    user_statement: "我想看看是不是该换工作",
  });
  assert.match(t1, /工作选择/);

  const t2 = buildQaWaitStatusText({ stage: "building_context", locale: "zh" });
  assert.match(t2, /现实条件/);

  const t3 = buildQaWaitStatusText({
    stage: "model_output_started",
    locale: "zh",
  });
  assert.match(t3, /整理本轮回复/);

  // Filter: internal / meta / locale-mismatched → drop
  assert.equal(filterReasoningSummaryForUi("Avoiding jargon in contracts", "zh"), null);
  assert.equal(
    filterReasoningSummaryForUi(
      "I should avoid using traditional terminology here",
      "zh",
    ),
    null,
  );
  assert.equal(filterReasoningSummaryForUi('{"a":1}', "zh"), null);
  assert.equal(
    filterReasoningSummaryForUi("Checking the schema and prompt fields", "zh"),
    null,
  );
  // Latin-only on zh session → drop even if not in keyword list
  assert.equal(
    filterReasoningSummaryForUi("Looking over the decision constraints carefully", "zh"),
    null,
  );
  assert.ok(filterReasoningSummaryForUi("正在梳理你对工作的期待……", "zh"));

  let s = createLiveReasoningSummaryState("zh");
  s = reduceLiveReasoningSummary(s, {
    type: "wait_status",
    stage: "message_received",
    text: t1,
    locale: "zh",
  });
  assert.equal(s.display_text, t1);
  assert.equal(s.ui_locale, "zh");

  // Usable zh summary replaces Layer-1 line
  s = reduceLiveReasoningSummary(s, {
    type: "summary_delta",
    call_id: "c1",
    phase_name: "Decision Intake Understanding Response",
    delta: "正在区分已明确条件与信息缺口",
    item_id: "rs1",
    summary_index: 0,
  });
  assert.match(s.display_text ?? "", /信息缺口/);

  // Unusable English meta → keep last good Layer-1 / summary line
  const beforeBad = s.display_text;
  s = reduceLiveReasoningSummary(s, {
    type: "summary_delta",
    call_id: "c1",
    phase_name: "Decision Intake Understanding Response",
    delta: "I should avoid jargon in the response_text",
    item_id: "rs2",
    summary_index: 1,
  });
  assert.equal(s.display_text, beforeBad);

  // Real output start must not clobber an already-visible filtered summary
  s = reduceLiveReasoningSummary(s, {
    type: "wait_status",
    stage: "model_output_started",
    text: t3,
    locale: "zh",
  });
  assert.equal(s.display_text, beforeBad);

  const traits = buildQaRelevantTraits({
    structured: {
      day_master: "甲",
      strength: "strong",
      pattern: "正格",
      yong_shen: "水",
    } as never,
    decision_question: "要不要换工作",
    locale: "zh",
  });
  assert.ok(traits.length >= 1);
  assert.ok(traits.every((x) => x.basis_ref.startsWith("structured.")));
  // Speculative yong_shen / pattern behavioral gloss must not appear
  assert.ok(traits.every((x) => x.basis_ref === "structured.strength"));
  assert.match(traits[0]!.trait, /身旺|结构标签/);
  assert.doesNotMatch(traits[0]!.trait, /可恢复的节奏|主动\/被动/);

  // ProfileStrength allowlist SSOT: strong | balanced | weak only
  for (const [raw, expect] of [
    ["strong", /身旺/],
    ["weak", /身弱/],
    ["balanced", /中和/],
    ["STRONG", /身旺/],
    [" balanced ", /中和/],
  ] as const) {
    const t = buildQaRelevantTraits({
      structured: { day_master: "甲", strength: raw } as never,
      decision_question: "要不要换工作",
      locale: "zh",
    });
    assert.equal(t.length, 1, `expected trait for ${JSON.stringify(raw)}`);
    assert.match(t[0]!.trait, expect);
  }
  for (const raw of [
    "",
    "unknown",
    "invalid",
    "moderate?",
    "not strong",
    "不旺",
    "身旺",
    "身弱",
    "中和",
    // Prototype-chain false positives if Object `in` were used for allowlist.
    "constructor",
    "toString",
    "__proto__",
    "hasOwnProperty",
  ]) {
    const t = buildQaRelevantTraits({
      structured: { day_master: "甲", strength: raw } as never,
      decision_question: "要不要换工作",
      locale: "zh",
    });
    assert.equal(t.length, 0, `must omit trait for ${JSON.stringify(raw)}`);
  }

  const incomplete = personalProfileContextForPrompt({
    profile_id: "p",
    profile_hash: null,
    calculated_at: null,
    data_availability: { bazi: "incomplete", ziwei: "missing" },
    structured: null,
    ziwei_closed_set: null,
    field_coverage: {
      four_pillars: false,
      pillars_detail: false,
      day_master: false,
      strength: false,
      pattern: false,
      yong_xi_ji: false,
      da_yun: false,
      bazi_enrichment: false,
      ziwei_closed_set: false,
    },
    personalization_incomplete: true,
    qa_binding: {} as never,
  });
  assert.equal(incomplete.status, "none");
  assert.equal(Object.prototype.hasOwnProperty.call(incomplete, "structured"), false);

  const stream = read("lib/poju/poju-chat-stream.ts");
  assert.match(stream, /wait_status/);
  assert.match(stream, /message_received/);
  assert.match(stream, /model_submitted/);
  assert.match(stream, /model_output_started/);
  assert.doesNotMatch(stream, /model_responding/);
  assert.doesNotMatch(stream, /publish_progress/);

  const callJson = read("lib/poju/qa-gpt-luna/call-json.ts");
  assert.match(callJson, /onOutputTextDelta/);
  assert.match(callJson, /emitQaModelOutputStarted/);

  const openrouter = read("lib/llm/openrouter-responses.ts");
  assert.match(openrouter, /onOutputTextDelta/);

  const prompt = read("lib/poju/decision-intake/understanding-response-model.ts");
  assert.match(prompt, /个人资料边界/);
  assert.match(prompt, /只能使用本轮 User Payload 中实际提供的 personal_profile/);
  assert.doesNotMatch(
    prompt,
    /全部合法候选、本地个人命理数据/,
  );

  const profileSrc = read("lib/poju/decision-intake/personal-profile-context.ts");
  assert.match(profileSrc, /relevant_traits/);
  assert.match(profileSrc, /Q&A slim traits only/);
  assert.match(profileSrc, /Audited allowlist only/);
  assert.doesNotMatch(
    profileSrc,
    /personal_analysis_ready: true,\s*structured: ctx\.structured/,
  );
  assert.doesNotMatch(profileSrc, /可恢复的节奏与清晰边界/);
  assert.doesNotMatch(profileSrc, /主动\/被动位置是否对等/);

  // Out-of-scope 3s cached wait must remain reverted to 10s
  const prepTiming = read("lib/poju/preparing-spline-timing.ts");
  assert.match(prepTiming, /PREPARING_MIN_SPLINE_CACHE_MS = 10_000/);
  const waitConst = read("lib/wait-ritual/constants.ts");
  assert.match(waitConst, /WAIT_BAZI_CACHED_MIN_MS = 10_000/);

  console.log("ok: wait_status + slim personal_profile contracts\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
