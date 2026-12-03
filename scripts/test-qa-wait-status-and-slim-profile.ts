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

  assert.equal(filterReasoningSummaryForUi("Avoiding jargon in contracts"), null);
  assert.equal(filterReasoningSummaryForUi('{"a":1}'), null);
  assert.ok(filterReasoningSummaryForUi("正在梳理你对工作的期待……"));

  let s = createLiveReasoningSummaryState();
  s = reduceLiveReasoningSummary(s, {
    type: "wait_status",
    stage: "message_received",
    text: t1,
  });
  assert.equal(s.display_text, t1);
  s = reduceLiveReasoningSummary(s, {
    type: "summary_delta",
    call_id: "c1",
    phase_name: "Decision Intake Understanding Response",
    delta: "正在区分已明确条件与信息缺口",
    item_id: "rs1",
    summary_index: 0,
  });
  assert.match(s.display_text ?? "", /信息缺口/);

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
  assert.match(stream, /model_responding/);
  assert.doesNotMatch(stream, /publish_progress/);

  const profileSrc = read("lib/poju/decision-intake/personal-profile-context.ts");
  assert.match(profileSrc, /relevant_traits/);
  assert.match(profileSrc, /Q&A slim traits only/);
  assert.doesNotMatch(
    profileSrc,
    /personal_analysis_ready: true,\s*structured: ctx\.structured/,
  );

  console.log("ok: wait_status + slim personal_profile contracts\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
