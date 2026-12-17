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
  composeBasisFromSegments,
  visibleSoftLabelsFromMarkedBasis,
} from "../lib/poju/decision-intake/qa-personal-feature-analysis";
import {
  buildQaPersonalFeatureAnalysisDeveloperPrompt,
} from "../lib/poju/decision-intake/qa-personal-feature-analysis-prompt";
import { buildPfaSemanticProjection } from "../lib/poju/decision-intake/pfa-semantic-projection";
import type { ProfileStructured } from "../lib/calculations/build-profile-structured";
import { normalizeSuggestedReplies } from "../lib/poju/decision-intake/understanding-response-model";
import {
  buildPrimaryPayloadDiagRecord,
  createPrimaryPayloadCorrelationId,
  finalizePrimaryUserAuditAfterCompaction,
  measurePrimaryUserPayloadSizes,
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
  const metrics = measurePrimaryUserPayloadSizes({
    preCompactionUserText: preText,
    postCompactionUserText: postText,
    developerPrompt: synthPrompt,
  });
  const softLimit = Math.floor(
    (metrics.pre_compaction_estimated_input_tokens +
      metrics.post_compaction_estimated_input_tokens) /
      2,
  );
  assert.ok(
    metrics.pre_compaction_estimated_input_tokens > softLimit,
    `pre ${metrics.pre_compaction_estimated_input_tokens} should exceed soft ${softLimit}`,
  );
  assert.ok(
    metrics.post_compaction_estimated_input_tokens <= softLimit,
    `post ${metrics.post_compaction_estimated_input_tokens} should be under soft ${softLimit}`,
  );

  const seedAudit: UnderstandingInputAudit = {
    parts: [],
    total_chars: synthPrompt.length + preText.length,
    total_bytes: synthPrompt.length + preText.length,
    estimated_tokens: metrics.pre_compaction_estimated_input_tokens,
    user_payload_estimated_tokens: metrics.pre_compaction_user_estimated_tokens,
    history_message_count: 1,
    reality_fact_count: 0,
    understood_item_count: 0,
    need_item_count: 1,
    legal_candidate_count: 0,
    context_window_exceeded: true,
    context_window_soft_limit_tokens: softLimit,
  };
  const audit = finalizePrimaryUserAuditAfterCompaction({
    compactedUserText: postText,
    developerPrompt: synthPrompt,
    softLimitTokens: softLimit,
    seedAudit,
  });
  assert.equal(audit.context_window_exceeded, false);
  assert.equal(
    audit.estimated_tokens,
    metrics.post_compaction_estimated_input_tokens,
  );
  assert.ok(
    audit.estimated_tokens !== metrics.pre_compaction_estimated_input_tokens,
  );
  // Production soft limit unchanged; real guard uses finalize after compact.
  assert.equal(UNDERSTANDING_CONTEXT_WINDOW_TOKEN_SOFT_LIMIT, 180_000);
  assert.ok(PRIMARY_QA_DEVELOPER_PROMPT.includes("USER 字段引用指针"));
});

console.log("\n== R2 diagnostic accuracy ==");
check("pre-compaction USER is after Primary-specific fields, not Understanding-only", () => {
  const understandingProjection = {
    language: "en",
    current_user_message: { text: "hello world decision essay pad".repeat(5) },
    conversation_history: [{ role: "user", content: "hi" }],
  };
  // Simulate attach order in buildPrimaryUserPayload (after strip, before compact).
  const primaryReady = {
    ...understandingProjection,
    answer_interpretation_context: { decision_question: "q", authorized: true },
    pending_control_context: { requires_pending_control_resolution: false },
    pending_answer_context: { requires_pending_answer_resolution: false },
    intake_protection_context: { streak: 0 },
    topic_classification_context: { catalog_ok: true },
    conflict_clarification_context: { requires_conflict_clarification: false },
  };
  const understandingOnlyText = JSON.stringify(understandingProjection);
  const preCompactionUserText = JSON.stringify(primaryReady);
  assert.ok(preCompactionUserText.length > understandingOnlyText.length);
  assert.ok(preCompactionUserText.includes("pending_control_context"));
  assert.ok(preCompactionUserText.includes("intake_protection_context"));
  assert.ok(preCompactionUserText.includes("topic_classification_context"));
  assert.ok(preCompactionUserText.includes("conflict_clarification_context"));
  assert.ok(preCompactionUserText.includes("answer_interpretation_context"));

  const postCompactionUserText = JSON.stringify(
    compactPrimaryUserObject(primaryReady),
  );
  const metrics = measurePrimaryUserPayloadSizes({
    preCompactionUserText,
    postCompactionUserText,
    developerPrompt: PRIMARY_QA_DEVELOPER_PROMPT,
  });
  assert.equal(metrics.pre_compaction_user_chars, preCompactionUserText.length);
  assert.equal(metrics.post_compaction_user_chars, postCompactionUserText.length);
  assert.equal(
    metrics.developer_prompt_chars,
    PRIMARY_QA_DEVELOPER_PROMPT.length,
  );
  // USER char counts exclude developer prompt; input estimate includes both.
  assert.ok(metrics.developer_prompt_chars > 0);
  assert.ok(
    metrics.pre_compaction_estimated_input_tokens >
      metrics.pre_compaction_user_estimated_tokens,
  );
  assert.equal(
    metrics.pre_compaction_estimated_input_tokens,
    estimateTokensFromChars(
      metrics.developer_prompt_chars + metrics.pre_compaction_user_chars,
    ),
  );
  assert.equal(
    metrics.post_compaction_estimated_input_tokens,
    estimateTokensFromChars(
      metrics.developer_prompt_chars + metrics.post_compaction_user_chars,
    ),
  );
  // Same developer prompt in both estimates.
  assert.equal(
    metrics.pre_compaction_estimated_input_tokens -
      metrics.pre_compaction_user_estimated_tokens,
    metrics.post_compaction_estimated_input_tokens -
      metrics.post_compaction_user_estimated_tokens,
  );
});

check("pre/post diag records share one correlation; no raw USER content", () => {
  const correlation = createPrimaryPayloadCorrelationId();
  assert.ok(correlation.length >= 8);
  const metrics = measurePrimaryUserPayloadSizes({
    preCompactionUserText: '{"a":1,"pending_control_context":{}}',
    postCompactionUserText: '{"a":1}',
    developerPrompt: "DEV",
  });
  const pre = buildPrimaryPayloadDiagRecord({
    phase: "pre_invoke",
    correlation,
    locale: "en",
    metrics,
    need_count: 51,
  });
  const post = buildPrimaryPayloadDiagRecord({
    phase: "post_invoke",
    correlation,
    metrics,
    provider_prompt_tokens: 120000,
    completion_tokens: 8000,
    reasoning_tokens: 8000,
    finish_reason: "stop",
  });
  const err = buildPrimaryPayloadDiagRecord({
    phase: "invoke_error",
    correlation,
    metrics,
    error_kind: "openrouter_failed",
  });
  assert.equal(pre.correlation, correlation);
  assert.equal(post.correlation, correlation);
  assert.equal(err.correlation, correlation);
  assert.equal(pre.pre_compaction_user_chars, metrics.pre_compaction_user_chars);
  assert.equal(post.post_compaction_user_chars, metrics.post_compaction_user_chars);
  assert.equal(pre.estimated_input_tokens_are_local_char4, true);
  // Provider usage separate from local estimates.
  assert.equal(post.provider_prompt_tokens, 120000);
  assert.equal(post.completion_tokens, 8000);
  assert.equal(post.reasoning_tokens, 8000);
  assert.ok(post.provider_prompt_tokens !== post.post_compaction_estimated_input_tokens);
  for (const rec of [pre, post, err]) {
    assert.ok(!("pre_compaction_user_text" in rec));
    assert.ok(!("user_text" in rec));
    assert.ok(!("prompt" in rec));
    assert.ok(!("messages" in rec));
    assert.ok(!("personal_profile" in rec));
    const serialized = JSON.stringify(rec);
    assert.ok(!serialized.includes("pending_control_context"));
  }
});

console.log("\n== R3 PFA structured term segments ==");
check("PFA prompt follows locale + segments protocol", () => {
  const en = buildQaPersonalFeatureAnalysisDeveloperPrompt("en");
  assert.ok(en.includes("USER.language / turn locale = en"));
  assert.ok(en.includes("basis_segments"));
  assert.ok(en.includes("allowed_term_manifest"));
  assert.ok(!en.includes('locale: "zh"'));
});

const r3Structured: ProfileStructured = {
  day_master: "丙火日主",
  pattern: "财官同现倾向",
  pattern_authority: "heuristic",
  pattern_structure: {
    id: "caiguan_shuangxian",
    concepts: ["class_cai_xing", "class_guan_xing"],
    relation: "co_presence",
    qualification: "tendency",
    source_fields: [
      "structured.pattern",
      "structured.pattern_structure.concepts",
      "structured.strength",
    ],
  },
  yong_shen: "water",
  xi_shen: ["metal"],
  ji_shen: ["fire"],
  strength: "balanced",
  four_pillars: { year: "甲子", month: "丙寅", day: "丙午", hour: "庚戌" },
  pillars_detail: {
    year: {
      ganzhi: "甲子",
      stem: "甲",
      branch: "子",
      ten_god: "偏财",
      hidden_stems: [],
      shen_sha: [],
    },
    month: {
      ganzhi: "丙寅",
      stem: "丙",
      branch: "寅",
      ten_god: "比肩",
      hidden_stems: [],
      shen_sha: [],
    },
    day: {
      ganzhi: "丙午",
      stem: "丙",
      branch: "午",
      ten_god: "日主",
      hidden_stems: [],
      shen_sha: [],
    },
    hour: {
      ganzhi: "庚戌",
      stem: "庚",
      branch: "戌",
      ten_god: "正官",
      hidden_stems: [],
      shen_sha: [],
    },
  },
  da_yun: [{ ganzhi: "壬辰", start_age: 32, start_year: 2023 }],
  data_availability: {
    pillars_detail: true,
    da_yun: true,
    bazi_enrichment: false,
  },
};

check("财官同现 split into atomic SSOT term segments — no compound slug", () => {
  const proj = buildPfaSemanticProjection({
    structured: r3Structured,
    locale: "en",
  });
  const allowed = new Map(
    proj.allowed_term_manifest.map((t) => [t.term_id, t] as const),
  );
  const composed = composeBasisFromSegments({
    segments: [
      { type: "text", text: "Records " },
      {
        type: "term",
        term_id: "class_cai_xing",
        source_fields: ["structured.pattern_structure.concepts.0"],
      },
      { type: "text", text: " and " },
      {
        type: "term",
        term_id: "class_guan_xing",
        source_fields: ["structured.pattern_structure.concepts.1"],
      },
      { type: "text", text: " appear together." },
    ],
    locale: "en",
    allowed,
  });
  assert.equal(composed.ok, true);
  if (!composed.ok) return;
  assert.ok(/⟦t:class_cai_xing\|/.test(composed.basis_text_marked));
  assert.ok(/⟦t:class_guan_xing\|/.test(composed.basis_text_marked));
  assert.ok(!/cai_guan_co_presence/.test(composed.basis_text_marked));
  const soft = visibleSoftLabelsFromMarkedBasis(composed.basis_text_marked);
  assert.ok(soft.includes(termOf("class_cai_xing", "en")!));
  assert.ok(soft.includes(termOf("class_guan_xing", "en")!));
  assert.ok(/appear together/i.test(soft));
});

for (const loc of ["en", "es", "fr", "de", "zh"] as const) {
  check(`incident segments final soft render · ${loc}`, () => {
    const proj = buildPfaSemanticProjection({
      structured: r3Structured,
      locale: loc,
    });
    const allowed = new Map(
      proj.allowed_term_manifest.map((t) => [t.term_id, t] as const),
    );
    const composed = composeBasisFromSegments({
      segments: [
        { type: "text", text: loc === "zh" ? "记录" : "Records " },
        {
          type: "term",
          term_id: "class_cai_xing",
          source_fields: ["structured.pattern_structure.concepts.0"],
        },
        { type: "text", text: loc === "zh" ? "与" : " and " },
        {
          type: "term",
          term_id: "class_guan_xing",
          source_fields: ["structured.pattern_structure.concepts.1"],
        },
        {
          type: "text",
          text:
            loc === "zh"
              ? "同现；"
              : loc === "es"
                ? " aparecen juntos; "
                : loc === "fr"
                  ? " apparaissent ensemble; "
                  : loc === "de"
                    ? " erscheinen gemeinsam; "
                    : " appear together; ",
        },
        {
          type: "term",
          term_id: "yong_shen",
          source_fields: ["structured.yong_shen"],
        },
        { type: "text", text: loc === "zh" ? "取" : " → " },
        {
          type: "term",
          term_id: "water",
          source_fields: ["structured.yong_shen"],
        },
        { type: "text", text: "." },
      ],
      locale: loc,
      allowed,
    });
    assert.equal(composed.ok, true, composed.ok ? "ok" : composed.reason);
    if (!composed.ok) return;
    const marked = composed.basis_text_marked;
    assert.ok(!/cai_guan_co_presence/.test(marked), "no compound slug");
    assert.ok(/⟦t:class_cai_xing\|/.test(marked), "cai atomic");
    assert.ok(/⟦t:class_guan_xing\|/.test(marked), "guan atomic");
    assert.ok(/⟦t:water\|/.test(marked), "water element");
    if (loc !== "zh") {
      assert.ok(!/[\u3400-\u9FFF]/.test(composed.basis_text), "no Han in plain basis");
    }
    const soft = visibleSoftLabelsFromMarkedBasis(marked);
    if (loc === "en") {
      assert.ok(soft.includes("Resource-Hub"));
      assert.ok(soft.includes("OrderHub"));
      assert.ok(soft.includes("Water"));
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
