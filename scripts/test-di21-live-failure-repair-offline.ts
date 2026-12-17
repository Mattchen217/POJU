/**
 * DI21 live-failure repair follow-up — offline acceptance.
 *   pnpm exec tsx scripts/test-di21-live-failure-repair-offline.ts
 *
 * Explicit limitation: graceful degradation of suggested_replies does NOT
 * guarantee three buttons when model output itself is invalid.
 */
import assert from "node:assert/strict";
import { pivotChatCopy } from "../lib/poju/pivot-chat-copy";
import {
  composeCollectingAssistantContent,
  localizedM1UnderstandingModelFailedBubble,
  localizedM1AskFailClosedBubble,
  renderAuthorizedAskAssistantBubble,
} from "../lib/poju/decision-intake/resolve-authorized-ask-bubble";
import {
  projectReportInformationNeedsForPrimary,
} from "../lib/poju/decision-intake/report-need-primary-contract";
import { REPORT_INFORMATION_NEEDS } from "../lib/poju/decision-intake/report-information-needs.v1";
import {
  compactPrimaryUserObject,
  compactReportCoverage,
  PRIMARY_USER_ESSAY_REF,
} from "../lib/poju/decision-intake/primary-qa-user-compact";
import {
  composeCaiGuanAppearTogetherMarked,
  markQaPersonalFeatureBasisText,
  visibleSoftLabelsFromMarkedBasis,
} from "../lib/poju/decision-intake/qa-personal-feature-analysis";
import {
  buildQaPersonalFeatureAnalysisDeveloperPrompt,
} from "../lib/poju/decision-intake/qa-personal-feature-analysis-prompt";
import { normalizeSuggestedReplies } from "../lib/poju/decision-intake/understanding-response-model";
import {
  finalizePrimaryUserAuditAfterCompaction,
  validatePrimaryNaturalResponse,
} from "../lib/poju/decision-intake/primary-qa-model";
import { PRIMARY_QA_DEVELOPER_PROMPT } from "../lib/poju/decision-intake/primary-qa-developer-prompt";
import {
  estimateTokensFromChars,
  UNDERSTANDING_CONTEXT_WINDOW_TOKEN_SOFT_LIMIT,
  type UnderstandingInputAudit,
} from "../lib/poju/decision-intake/understanding-context-payload";
import { termOf } from "../lib/glossary/pojulife-terms";

let passed = 0;
let failed = 0;

function check(label: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (e) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    console.error(e);
  }
}

console.log("\n== R1 locale fail-closed ==");
check("en/es/fr/de/zh M1 fail-closed copy present", () => {
  for (const loc of ["zh", "en", "es", "fr", "de"] as const) {
    const pack = pivotChatCopy(loc);
    assert.ok(pack.understanding_model_failed.length > 20);
    assert.ok(pack.planner_blocked_no_ask.length > 20);
    assert.ok(pack.ask_auth_failed_note.length > 20);
    assert.ok(pack.answer_interpretation_failed.length > 20);
    assert.ok(pack.persist_failed.length > 20);
  }
  assert.ok(
    pivotChatCopy("en").answer_interpretation_failed.includes("[System]"),
  );
  assert.ok(!pivotChatCopy("en").answer_interpretation_failed.includes("语义理解"));
  assert.ok(pivotChatCopy("en").persist_failed.includes("[System]"));
  assert.ok(!pivotChatCopy("en").persist_failed.includes("写入失败"));
  assert.ok(localizedM1UnderstandingModelFailedBubble("en").includes("[System]"));
  assert.ok(localizedM1AskFailClosedBubble("en").includes("[System]"));
});

check("composeCollectingAssistantContent uses locale", () => {
  const en = composeCollectingAssistantContent({
    ask_bubble: { kind: "fail_closed", reason: "plan_invalid" },
    locale: "en",
  });
  assert.ok(en.content.includes("[System]"));
  assert.ok(!en.content.includes("未能生成合规"));
  const es = composeCollectingAssistantContent({
    ask_bubble: { kind: "fail_closed", reason: "plan_invalid" },
    locale: "es",
  });
  assert.ok(es.content.includes("[Sistema]"));
});

check("renderAuthorizedAskAssistantBubble propagates locale", () => {
  const rendered = renderAuthorizedAskAssistantBubble({
    bubble: { kind: "fail_closed", reason: "plan_invalid" },
    locale: "fr",
  });
  assert.equal(rendered.kind, "fail_closed");
  assert.ok(rendered.content.includes("[Système]"));
  assert.ok(!rendered.content.includes("未能生成合规"));
});

console.log("\n== R1 suggested_replies independent ==");
check("malformed replies degrade without inventing; natural text stays valid", () => {
  const bad = normalizeSuggestedReplies([{ label: "a", value: "only-one" }]);
  assert.equal(bad.degraded, true);
  assert.equal(bad.replies.length, 0, "must not fabricate options");
  const okText = validatePrimaryNaturalResponse(
    "Here is a clear reply about your career options today.",
  );
  assert.equal(okText.ok, true);
});

check("exactly three valid suggestions remain displayable", () => {
  const three = normalizeSuggestedReplies([
    { label: "A", value: "option-a" },
    { label: "B", value: "option-b" },
    { label: "C", value: "option-c" },
  ]);
  assert.equal(three.degraded, false);
  assert.equal(three.replies.length, 3);
});

check("limitation documented: invalid options do not guarantee 3 buttons", () => {
  // Fewer than 3 valid slots → degrade to [] (no fabrication to fill 3).
  const short = normalizeSuggestedReplies([
    { label: "A", value: "ok-a" },
    { label: "B", value: "ok-b" },
  ]);
  assert.equal(short.degraded, true);
  assert.equal(short.replies.length, 0);
  const withEmpty = normalizeSuggestedReplies([
    { label: "A", value: "ok-a" },
    { label: "B", value: "ok-b" },
    { label: "C", value: "" },
  ]);
  assert.equal(withEmpty.degraded, true);
  assert.equal(withEmpty.replies.length, 0);
});

console.log("\n== R2 Need projection ==");
check("all Need IDs preserved; no page_segment_units dup", () => {
  const projected = projectReportInformationNeedsForPrimary({
    dc: null,
    blueprint: null,
  });
  assert.equal(projected.needs.length, REPORT_INFORMATION_NEEDS.length);
  const ids = new Set(projected.needs.map((n) => n.need_id));
  for (const n of REPORT_INFORMATION_NEEDS) {
    assert.ok(ids.has(n.need_id), `missing ${n.need_id}`);
  }
  for (const n of projected.needs) {
    assert.ok(!("page_segment_units" in n));
    assert.ok(!("report_information_needs_version" in n));
    assert.ok(Array.isArray(n.served_by_units));
  }
});

check("report_coverage items + all reasons preserved", () => {
  const coverage = {
    missing_required_count: 2,
    optional_missing_count: 1,
    delivery_ready: false,
    reasons: [
      "blocking_need:need:dc:DIR-DEF-OUTCOME",
      "missing:01:A:DIR-DEF-OUTCOME",
      "custom_unknown_reason:keep_me",
    ],
    items: [
      {
        page_id: "01",
        section_id: "A",
        ddr_id: "DDR-1",
        status: "incomplete",
        missing_dir_ids: ["DIR-DEF-OUTCOME"],
        asks_user: true,
        unit_id: "u1",
        need_ids: ["need:dc:DIR-DEF-OUTCOME"],
      },
      {
        page_id: "02",
        section_id: "B",
        ddr_id: "DDR-2",
        status: "complete",
        missing_dir_ids: [],
        asks_user: false,
        resolution: "satisfied_by_prior",
      },
      {
        page_id: "03",
        section_id: "C",
        ddr_id: "DDR-3",
        status: "incomplete",
        missing_dir_ids: ["DIR-X"],
        asks_user: false,
      },
    ],
  };
  const compacted = compactReportCoverage(coverage) as Record<string, unknown>;
  assert.deepEqual(compacted.reasons, coverage.reasons);
  assert.ok(
    (compacted.reasons as string[]).includes("custom_unknown_reason:keep_me"),
  );
  const items = compacted.items as Array<Record<string, unknown>>;
  assert.equal(items.length, 3);
  assert.equal(items[0]!.status, "incomplete");
  assert.deepEqual(items[0]!.missing_dir_ids, ["DIR-DEF-OUTCOME"]);
  assert.equal(items[0]!.asks_user, true);
  assert.equal(items[0]!.unit_id, "u1");
  assert.deepEqual(items[0]!.need_ids, ["need:dc:DIR-DEF-OUTCOME"]);
  assert.equal(items[1]!.status, "complete");
  assert.equal(items[1]!.asks_user, false);
  assert.equal(items[1]!.resolution, "satisfied_by_prior");
  assert.equal(items[2]!.asks_user, false);
  assert.deepEqual(items[2]!.missing_dir_ids, ["DIR-X"]);
  assert.ok(Array.isArray(compacted.blocking_need_ids));
});

check("compact drops nulls, dedupes essay, keeps history + needs + coverage items", () => {
  const essay =
    "I'm 35 years old and currently live in Chicago. I've been working at the same established software company for about six years.";
  const before = {
    language: "en",
    init_only: true,
    initial_decision_question: essay,
    decision_question_current: essay,
    current_user_message: { id: "u1", text: essay },
    conversation_history: [
      { role: "assistant", content: "welcome", turn_id: "w" },
    ],
    report_information_needs: projectReportInformationNeedsForPrimary({
      dc: null,
      blueprint: null,
    }),
    decision_blueprint: { decision_question: essay, directions: [{ id: 1 }] },
    decision_context: {
      definition: { decision_question: essay },
      reality_facts: [],
    },
    understanding_state: {
      report_coverage: {
        missing_required_count: 2,
        optional_missing_count: 1,
        delivery_ready: false,
        reasons: [
          "blocking_need:need:dc:DIR-DEF-OUTCOME",
          "missing:01:A:DIR-DEF-OUTCOME",
          "other:keep",
        ],
        items: [
          {
            page_id: "01",
            section_id: "A",
            ddr_id: "DDR-1",
            status: "incomplete",
            missing_dir_ids: ["DIR-DEF-OUTCOME"],
            asks_user: true,
            need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          },
        ],
      },
      next_question_plan: { plan_id: "should_drop" },
      personal_pattern_insight: { status: "none" },
    },
    pending_control_context: null,
    pending_answer_context: null,
    conflict_clarification_context: null,
    topic_classification_context: { catalog_ok: true },
  };
  const after = compactPrimaryUserObject(before);
  assert.equal(after.pending_control_context, undefined);
  assert.equal(after.decision_question_current, undefined);
  assert.deepEqual(after.initial_decision_question, PRIMARY_USER_ESSAY_REF);
  assert.equal(
    (after.current_user_message as { text: string }).text,
    essay,
  );
  assert.equal((after.conversation_history as unknown[]).length, 1);
  const needs = (
    after.report_information_needs as { needs: { need_id: string }[] }
  ).needs;
  assert.equal(needs.length, REPORT_INFORMATION_NEEDS.length);
  const us = after.understanding_state as Record<string, unknown>;
  assert.equal(us.next_question_plan, undefined);
  assert.equal(us.personal_pattern_insight, undefined);
  const rc = us.report_coverage as Record<string, unknown>;
  assert.ok(Array.isArray(rc.items));
  assert.equal((rc.items as unknown[]).length, 1);
  assert.ok((rc.reasons as string[]).includes("other:keep"));
  const beforeChars = JSON.stringify(before).length;
  const afterChars = JSON.stringify(after).length;
  assert.ok(afterChars < beforeChars);
});

check("essay ref only when current_user_message.text is canonical", () => {
  const essay =
    "A sufficiently long decision essay used as initial only without current message body present yet for pointer safety.";
  const noCurrent = compactPrimaryUserObject({
    initial_decision_question: essay,
    decision_blueprint: { decision_question: essay },
    current_user_message: { id: "u1", text: "" },
  });
  assert.equal(noCurrent.initial_decision_question, essay);
  assert.equal(
    (noCurrent.decision_blueprint as { decision_question: string })
      .decision_question,
    essay,
  );

  const withCurrent = compactPrimaryUserObject({
    initial_decision_question: essay,
    current_user_message: { id: "u1", text: essay },
    decision_blueprint: { decision_question: essay },
  });
  assert.deepEqual(withCurrent.initial_decision_question, PRIMARY_USER_ESSAY_REF);
  assert.deepEqual(
    (withCurrent.decision_blueprint as { decision_question: unknown })
      .decision_question,
    PRIMARY_USER_ESSAY_REF,
  );
});

check("developer prompt defines essay ref contract", () => {
  assert.ok(PRIMARY_QA_DEVELOPER_PROMPT.includes("USER 字段引用指针"));
  assert.ok(PRIMARY_QA_DEVELOPER_PROMPT.includes('ref": "current_user_message.text"'));
  assert.ok(PRIMARY_QA_DEVELOPER_PROMPT.includes("不是用户原话"));
  assert.ok(PRIMARY_QA_DEVELOPER_PROMPT.includes("禁止把指针对象本身当成"));
});

check("post-compaction audit is what the guard uses (soft-limit false reject)", () => {
  const essay = "x".repeat(4_000);
  const bloated = {
    current_user_message: { text: essay },
    initial_decision_question: essay,
    decision_question_current: essay,
    decision_blueprint: { decision_question: essay, notes: essay },
    decision_context: {
      definition: { decision_question: essay },
      mirror_a: essay,
      mirror_b: essay,
      mirror_c: essay,
    },
    answer_interpretation_context: { decision_question: essay },
    understanding_state: {
      report_coverage: {
        missing_required_count: 0,
        optional_missing_count: 0,
        delivery_ready: true,
        reasons: [],
        items: [],
      },
    },
    conversation_history: [{ role: "user", content: "hi" }],
    report_information_needs: { needs: [{ need_id: "n1" }] },
  };
  const preText = JSON.stringify(bloated);
  const compacted = compactPrimaryUserObject(bloated);
  const postText = JSON.stringify(compacted);
  assert.ok(postText.length < preText.length);

  // Synthetic short developer prompt so soft-limit sits between pre/post USER.
  const synthPrompt = "PRIMARY_DEV_SYNTH";
  const preEst = estimateTokensFromChars(synthPrompt.length + preText.length);
  const postEst = estimateTokensFromChars(synthPrompt.length + postText.length);
  const softLimit = Math.floor((preEst + postEst) / 2);
  assert.ok(preEst > softLimit, `pre ${preEst} should exceed soft ${softLimit}`);
  assert.ok(postEst <= softLimit, `post ${postEst} should be under soft ${softLimit}`);

  const preAudit: UnderstandingInputAudit = {
    parts: [],
    total_chars: synthPrompt.length + preText.length,
    total_bytes: synthPrompt.length + preText.length,
    estimated_tokens: preEst,
    user_payload_estimated_tokens: estimateTokensFromChars(preText.length),
    history_message_count: 1,
    reality_fact_count: 0,
    understood_item_count: 0,
    need_item_count: 1,
    legal_candidate_count: 0,
    context_window_exceeded: true,
    context_window_soft_limit_tokens: softLimit,
  };
  const finalized = finalizePrimaryUserAuditAfterCompaction({
    compactedUserText: postText,
    developerPrompt: synthPrompt,
    preCompactionAudit: preAudit,
  });
  assert.equal(finalized.pre_compaction.context_window_exceeded, true);
  assert.equal(finalized.pre_compaction.estimated_tokens, preEst);
  assert.equal(finalized.audit.context_window_exceeded, false);
  assert.equal(finalized.audit.estimated_tokens, postEst);
  assert.ok(
    finalized.audit.estimated_tokens !==
      finalized.pre_compaction.estimated_tokens,
  );
  // Production soft limit unchanged; real guard uses finalize after compact.
  assert.equal(UNDERSTANDING_CONTEXT_WINDOW_TOKEN_SOFT_LIMIT, 180_000);
  assert.ok(PRIMARY_QA_DEVELOPER_PROMPT.includes("USER 字段引用指针"));
});

console.log("\n== R3 PFA compositional terminology ==");
check("PFA prompt follows locale", () => {
  const en = buildQaPersonalFeatureAnalysisDeveloperPrompt("en");
  assert.ok(en.includes("USER.language / turn locale = en"));
  assert.ok(!en.includes('locale: "zh"'));
});

check("财官同现 composed from atomic SSOT terms — no compound slug", () => {
  const composed = composeCaiGuanAppearTogetherMarked("en");
  assert.ok(composed);
  assert.ok(/⟦t:class_cai_xing\|/.test(composed!));
  assert.ok(/⟦t:class_guan_xing\|/.test(composed!));
  assert.ok(!/cai_guan_co_presence/.test(composed!));
  const soft = visibleSoftLabelsFromMarkedBasis(composed!);
  assert.ok(soft.includes(termOf("class_cai_xing", "en")!));
  assert.ok(soft.includes(termOf("class_guan_xing", "en")!));
  assert.ok(/appear together/i.test(soft));
});

const INCIDENT =
  "The profile marks the 丙 day master as balanced and records a 财官同现 tendency. " +
  "辛 is identified as 正财 in the year pillar, while the month branch 申 contains 庚 and 壬, " +
  "traditionally read as linking material outcomes and resources with responsibility and pressure. " +
  "The current 33–42 壬辰 decade brings 壬, read in relation to 丙 as 七杀; traditionally, this places " +
  "emphasis on handling demanding responsibilities and clarifying authority.";

for (const loc of ["en", "es", "fr", "de", "zh"] as const) {
  check(`incident basis final soft render · ${loc}`, () => {
    const marked = markQaPersonalFeatureBasisText(INCIDENT, loc);
    assert.ok(!/cai_guan_co_presence/.test(marked), "no compound slug");
    assert.ok(/⟦t:class_cai_xing\|/.test(marked), "cai atomic");
    assert.ok(/⟦t:class_guan_xing\|/.test(marked), "guan atomic");
    assert.ok(/⟦t:zheng_cai\|/.test(marked) || /⟦t:cai_xing\|/.test(marked), "正财");
    assert.ok(/⟦t:qi_sha\|/.test(marked), "七杀");
    // Whole pillar 壬辰 via sexagenary / bare ganzhi path
    assert.ok(
      /⟦t:[^⟧]*壬辰/.test(marked) === false
        ? /⟦t:bare_ganzhi\|/.test(marked) || !marked.includes("壬辰")
        : true,
      "壬辰 should be marked or absent as raw",
    );
    assert.ok(!marked.includes("壬辰") || /⟦t:[^⟧]*⟧/.test(marked));
    const withoutMarkers = marked.replace(/⟦[^⟧]*⟧/g, "");
    if (loc !== "zh") {
      assert.ok(!withoutMarkers.includes("财官同现"), "no raw 财官同现");
      assert.ok(!/(?<![a-zA-Z])丙(?![a-zA-Z])/.test(withoutMarkers) || !withoutMarkers.includes("丙"));
      assert.ok(!withoutMarkers.includes("丙"), "no bare 丙");
      assert.ok(!withoutMarkers.includes("辛"), "no bare 辛");
      assert.ok(!withoutMarkers.includes("申"), "no bare 申");
      assert.ok(!withoutMarkers.includes("庚"), "no bare 庚");
      assert.ok(!withoutMarkers.includes("壬"), "no bare 壬");
      assert.ok(!withoutMarkers.includes("正财"), "no bare 正财");
      assert.ok(!withoutMarkers.includes("七杀"), "no bare 七杀");
      assert.ok(!withoutMarkers.includes("壬辰"), "no bare 壬辰");
    }
    const soft = visibleSoftLabelsFromMarkedBasis(marked);
    if (loc === "en") {
      assert.ok(soft.includes("Resource-Hub"));
      assert.ok(soft.includes("OrderHub"));
      assert.ok(/appear together/i.test(soft));
    }
    if (loc === "es") {
      assert.ok(/aparecen juntos/i.test(soft));
    }
    if (loc === "fr") {
      assert.ok(/apparaissent ensemble/i.test(soft));
    }
    if (loc === "de") {
      assert.ok(/erscheinen gemeinsam/i.test(soft));
    }
  });
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
