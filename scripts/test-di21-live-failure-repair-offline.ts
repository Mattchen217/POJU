/**
 * DI21 live-failure repair — offline acceptance.
 *   pnpm exec tsx scripts/test-di21-live-failure-repair-offline.ts
 */
import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { pivotChatCopy } from "../lib/poju/pivot-chat-copy";
import {
  localizedM1UnderstandingModelFailedBubble,
  localizedM1AskFailClosedBubble,
} from "../lib/poju/decision-intake/resolve-authorized-ask-bubble";
import {
  projectReportInformationNeedsForPrimary,
} from "../lib/poju/decision-intake/report-need-primary-contract";
import { REPORT_INFORMATION_NEEDS } from "../lib/poju/decision-intake/report-information-needs.v1";
import {
  compactPrimaryUserObject,
} from "../lib/poju/decision-intake/primary-qa-user-compact";
import { markQaPersonalFeatureBasisText } from "../lib/poju/decision-intake/qa-personal-feature-analysis";
import {
  buildQaPersonalFeatureAnalysisDeveloperPrompt,
} from "../lib/poju/decision-intake/qa-personal-feature-analysis-prompt";
import { normalizeSuggestedReplies } from "../lib/poju/decision-intake/understanding-response-model";
import { validatePrimaryNaturalResponse } from "../lib/poju/decision-intake/primary-qa-model";

const LOG = "D:\\POJU\\pojulife\\.cursor\\debug-218c97.log";

function log(message: string, data: Record<string, unknown>) {
  appendFileSync(
    LOG,
    JSON.stringify({
      sessionId: "218c97",
      runId: "post-fix",
      hypothesisId: "verify",
      location: "test-di21-live-failure-repair-offline.ts",
      message,
      data,
      timestamp: Date.now(),
    }) + "\n",
  );
}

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

writeFileSync(LOG, "", "utf8");

console.log("\n== R1 locale ==");
check("en understanding fail is English", () => {
  const t = localizedM1UnderstandingModelFailedBubble("en");
  assert.ok(t.includes("[System]"));
  assert.ok(!t.includes("理解引擎"));
});
check("es/fr/de/zh locales present", () => {
  for (const loc of ["zh", "en", "es", "fr", "de"] as const) {
    const pack = pivotChatCopy(loc);
    assert.ok(pack.understanding_model_failed.length > 20);
    assert.ok(pack.planner_blocked_no_ask.length > 20);
    assert.ok(pack.ask_auth_failed_note.length > 20);
  }
  assert.ok(localizedM1AskFailClosedBubble("en").includes("[System]"));
});

console.log("\n== R1 suggested_replies independent ==");
check("malformed replies degrade without inventing", () => {
  const bad = normalizeSuggestedReplies([{ label: "a", value: "only-one" }]);
  assert.equal(bad.degraded, true);
  assert.equal(bad.replies.length, 0);
  const okText = validatePrimaryNaturalResponse(
    "Here is a clear reply about your career options today.",
  );
  assert.equal(okText.ok, true);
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

check("compact drops nulls, dedupes essay, keeps history + needs", () => {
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
        ],
        items: [{ page_id: "01", need_ids: ["need:dc:DIR-DEF-OUTCOME"] }],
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
  assert.deepEqual(after.initial_decision_question, {
    ref: "current_user_message.text",
  });
  assert.equal(
    (after.current_user_message as { text: string }).text,
    essay,
  );
  assert.equal(
    (after.conversation_history as unknown[]).length,
    1,
  );
  const needs = (
    after.report_information_needs as { needs: { need_id: string }[] }
  ).needs;
  assert.equal(needs.length, REPORT_INFORMATION_NEEDS.length);
  const us = after.understanding_state as Record<string, unknown>;
  assert.equal(us.next_question_plan, undefined);
  assert.equal(us.personal_pattern_insight, undefined);
  const rc = us.report_coverage as Record<string, unknown>;
  assert.ok(Array.isArray(rc.blocking_need_ids));
  assert.equal(rc.items, undefined);
  const beforeChars = JSON.stringify(before).length;
  const afterChars = JSON.stringify(after).length;
  assert.ok(afterChars < beforeChars);
  log("compact before/after chars", { beforeChars, afterChars });
});

console.log("\n== R3 PFA ==");
check("PFA prompt follows locale", () => {
  const en = buildQaPersonalFeatureAnalysisDeveloperPrompt("en");
  assert.ok(en.includes("USER.language / turn locale = en"));
  assert.ok(!en.includes('locale: "zh"'));
});

check("incident basis marks stems + 财官同现 in en", () => {
  const sample =
    "The profile marks the 丙 day master as balanced and records a 财官同现 tendency. " +
    "辛 is identified as 正财 in the year pillar, while the month branch 申 contains 庚 and 壬, " +
    "traditionally read as linking material outcomes and resources with responsibility and pressure. " +
    "The current 33–42 壬辰 decade brings 壬, read in relation to 丙 as 七杀; traditionally, this places " +
    "emphasis on handling demanding responsibilities and clarifying authority.";
  const marked = markQaPersonalFeatureBasisText(sample, "en");
  assert.ok(/⟦t:stem_bing\|/.test(marked), "丙 → stem_bing");
  assert.ok(/⟦t:stem_xin\|/.test(marked), "辛 → stem_xin");
  assert.ok(/⟦t:branch_shen\|/.test(marked), "申 → branch_shen");
  assert.ok(/⟦t:cai_guan_co_presence\|/.test(marked), "财官同现 marked");
  assert.ok(/⟦t:zheng_cai\|/.test(marked), "正财 marked");
  assert.ok(/⟦t:qi_sha\|/.test(marked), "七杀 marked");
  assert.ok(!marked.includes("财官同现"), "no raw 财官同现");
  // Isolated stems should not remain as bare Han outside markers
  assert.ok(!/(?<![⟦|])丙(?![^\]]*⟧)/.test(marked.replace(/⟦[^⟧]*⟧/g, "")));
  log("marked sample", { marked: marked.slice(0, 400) });
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
