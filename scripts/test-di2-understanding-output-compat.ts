/**
 * Understanding output protocol: structure integrity + parser compat.
 * Uses generateDecisionUnderstandingTurn testHook — no live GPT / no spend.
 *
 * Run: pnpm exec tsx scripts/test-di2-understanding-output-compat.ts
 */
import assert from "node:assert/strict";
import {
  generateDecisionUnderstandingTurn,
  normalizeSuggestedReplies,
  UNDERSTANDING_TASK_PROMPT,
} from "../lib/poju/decision-intake/understanding-response-model";
import type { UnderstandingState, AdaptiveQuestionPlan } from "../lib/poju/decision-intake/types";
import type { POJUSessionState } from "../lib/poju/types";

const RESPONSE_TEXT =
  "你在职业去留之间感到迷茫，这本身说明当前约束与期望还没对齐。先把「换工作要解决什么」说清楚。";

function baseRaw(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    current_understanding_narrative:
      "用户在考虑是否换工作，情绪上有迷茫，现实约束与期望尚未对齐，暂不能下结论。",
    understood_labels: [{ label: "在考虑换工作", fact_ids: ["f_real"] }],
    need_to_understand: [
      {
        label: "换工作要解决什么",
        priority: "P0",
        necessity: "required",
        why_it_matters: "决定路径评价",
        related_dir_ids: ["DIR-DESIRED-OUTCOME"],
      },
    ],
    personal_pattern_insight: { status: "none", insights: [] },
    problem_understanding_assessment: {
      statement: "问题边界基本清楚",
      supporting_fact_ids: ["f_real"],
      unresolved_ambiguities: ["约束未明"],
      sufficient_proposal: false,
    },
    desired_outcome_assessment: {
      statement: "期望尚未明确",
      supporting_fact_ids: [],
      unresolved_ambiguities: ["成功标准"],
      sufficient_proposal: false,
    },
    report_coverage_assessment: {
      missing_required_sections: ["01:A"],
      notes: "缺期望层",
    },
    current_intake_layer: "desired_outcome",
    next_question: {
      selected_candidate_id: "cand_expect_1",
      question_text: "如果换工作，你最想先解决哪一件事？",
      rationale: "期望层优先",
    },
    suggested_replies: [
      { label: "收入", value: "我更想先解决收入不稳定。" },
      { label: "成长", value: "我更想先解决成长停滞。" },
      { label: "健康", value: "我更想先解决身心透支。" },
    ],
    response_text: RESPONSE_TEXT,
    ...over,
  };
}

/** Desensitized fixture mirroring the production Luna shape that was fail-closed. */
function productionLogShapeFixture(): Record<string, unknown> {
  return baseRaw({
    suggested_replies: [
      "我想先弄清自己真正卡在哪里。",
      "我更想知道现在换工作值不值得。",
      "我其实害怕再选错一次。",
    ],
    personal_pattern_insight: {
      status: "available",
      text: "你对不确定性偏敏感，容易在关键节点犹豫。",
      traditional_basis: "结构倾向观察",
      source_fields: ["day_master"],
    },
    need_to_understand: [
      {
        label: "换工作要解决什么",
        priority: "P0",
        necessity: "required",
        why: "决定评价标准",
        report_use: "支撑期望层",
        related_dir_ids: [],
      },
    ],
    problem_understanding_assessment: {
      rationale: "用户已说明在考虑换工作且感到迷茫",
      supporting_fact_ids: ["f_real", "f_fake"],
      unresolved_ambiguities: ["具体卡点"],
      sufficient_proposal: false,
    },
    desired_outcome_assessment: {
      rationale: "期望结果仍不清楚",
      supporting_fact_ids: [],
      unresolved_ambiguities: ["成功标准"],
      sufficient_proposal: false,
    },
    report_coverage_assessment: {
      missing_required_sections: ["01:A"],
      rationale: "缺期望层覆盖说明",
    },
  });
}

async function runWithHook(raw: Record<string, unknown>) {
  const session = {
    session_id: "sess_compat",
    locked_provider: null,
    locked_output_locale: "zh",
    original_question: "要不要换工作",
    decision_context: {
      reality_facts: [
        {
          fact_id: "f_real",
          statement: "在考虑换工作",
          status: "unverified",
          verification_level: "user_asserted",
        },
      ],
    },
    profile_structured: null,
  } as unknown as POJUSessionState;

  const understanding = {
    understanding_id: "u1",
    current_understanding: {
      decision_question: "要不要换工作",
      summary: "code summary",
      confidence: "low",
    },
    understood: { items: [] },
    need_to_understand: { items: [] },
    personal_pattern_insight: { status: "none" as const, insights: [] },
    next_question_plan: null,
    readiness: { can_ask: true, reasons: [] },
    budget: {
      session_asked_count: 0,
      remaining_hard_budget: 8,
      hard_budget_limit: 10,
      depth_by_dir: {},
    },
    last_answer_event_id: null,
    last_sent_question: null,
    current_intake_layer: "desired_outcome",
    report_coverage: {
      missing_required_count: 1,
      optional_missing_count: 0,
      delivery_ready: false,
      reasons: [],
      items: [],
    },
    layer_gates: {
      problem_understanding: { status: "open" },
      desired_outcome: { status: "open" },
    },
  } as unknown as UnderstandingState;

  const plan = {
    plan_id: "qp1",
    candidate_id: "cand_expect_1",
    direction_id: "DIRN-OUTCOME",
    ddr_ids: [],
    dir_ids: ["DIR-DESIRED-OUTCOME"],
    fact_role_codes: [],
    missing_info: "desired_outcome",
    decision_value: "decision_critical",
    ask_now_reason: "hint",
    expected_info: "success criteria",
    depth: 1,
    budget_cost: 1,
    remaining_hard_budget: 8,
    gate_class: "P0" as const,
    scope_boundary: "test",
    rationale: "hint",
    question_text: "hint question",
    built_at: new Date().toISOString(),
    scoring_path: "test",
    intake_layer: "desired_outcome",
  } as unknown as AdaptiveQuestionPlan;

  const legal = [
    {
      candidate_id: "cand_expect_1",
      direction_id: "DIRN-OUTCOME",
      dir_ids: ["DIR-DESIRED-OUTCOME"],
      missing_info: "desired_outcome",
      decision_value: "decision_critical",
      expected_info: "success criteria",
      template_question: "hint question",
      intake_layer: "desired_outcome",
      report_page_ids: ["01"],
      report_section_ids: ["01:A"],
    },
  ];

  return generateDecisionUnderstandingTurn({
    session,
    understanding,
    plan,
    legal_candidate_ids: ["cand_expect_1"],
    legal_candidates: legal,
    locale: "zh",
    init_only: true,
    user_statement: "你好，我想看看自己现在是不是应该换工作，最近真的有点迷茫。",
    testHook: async () => raw as never,
  });
}

async function main() {
  // --- Prompt protocol integrity (structure kept; no positive reply samples) ---
  assert.match(UNDERSTANDING_TASK_PROMPT, /"suggested_replies"/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /"label".*"value"/s);
  assert.match(UNDERSTANDING_TASK_PROMPT, /personal_pattern_insight[\s\S]*insights/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /need_to_understand[\s\S]*related_dir_ids/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /why_it_matters/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /problem_understanding_assessment[\s\S]*supporting_fact_ids/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /report_coverage_assessment[\s\S]*missing_required_sections/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /next_question[\s\S]*selected_candidate_id/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /response_text/);
  // Emotion / cognition result-layer (no fixed scripts).
  assert.match(UNDERSTANDING_TASK_PROMPT, /必须理解并自然回应这一情绪/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /不得机械跳过后直接进入字段收集/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /必须提供至少一项有实际价值的认知推进/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /不得把用户直接报告的主观感受写成「未经核实的自述」/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /区分的是感受本身与造成该感受的现实原因/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /Force ask \/ force silence/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /turn_control\.can_ask === true/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /必须同时为 null/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /用户可见表达契约/);
  // Persona / depth restored into the single Developer prompt (no second EASTERN_OS_PERSONA).
  assert.match(UNDERSTANDING_TASK_PROMPT, /Role · Eastern OS/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /个性化决策辅助系统/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /高级顾问/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /用户可见输出长度与深度（硬）/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /不少于 180 个中文有效字符/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /不少于 280 个中文有效字符/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /不少于 80 个中文有效字符/);
  assert.match(UNDERSTANDING_TASK_PROMPT, /必须提问 ≠ 整轮退化成问卷/);
  assert.match(
    UNDERSTANDING_TASK_PROMPT,
    /只有目标本身存在实质歧义时，才优先澄清目标/,
  );
  assert.doesNotMatch(UNDERSTANDING_TASK_PROMPT, /禁止规定固定字数\/句数/);
  assert.doesNotMatch(UNDERSTANDING_TASK_PROMPT, /禁止固定字数区间/);
  assert.doesNotMatch(UNDERSTANDING_TASK_PROMPT, /篇幅随问题复杂度与用户表达丰富度自然决定/);
  assert.doesNotMatch(UNDERSTANDING_TASK_PROMPT, /首轮期望未明且影响后续时，优先期望层候选/);
  assert.doesNotMatch(UNDERSTANDING_TASK_PROMPT, /是否进行显式情绪回应由本轮实际需要决定/);
  assert.doesNotMatch(UNDERSTANDING_TASK_PROMPT, /不要求每轮都共情、都给洞察、都提问/);
  assert.doesNotMatch(UNDERSTANDING_TASK_PROMPT, /你说的X我清楚了/);
  assert.doesNotMatch(UNDERSTANDING_TASK_PROMPT, /我是 Eastern OS。我们以东方决策模型为基础/);
  assert.doesNotMatch(UNDERSTANDING_TASK_PROMPT, /先自然接住有效信息与已表达情绪，再给/);
  assert.doesNotMatch(UNDERSTANDING_TASK_PROMPT, /我理解你的感受/);
  assert.doesNotMatch(UNDERSTANDING_TASK_PROMPT, /复述用户—表达共情—分析缺口—提出问题」必须/);
  assert.doesNotMatch(
    UNDERSTANDING_TASK_PROMPT,
    /若本轮已达充分性、不应再问：next_question\.question_text=null/,
  );

  // --- normalizeSuggestedReplies unit ---
  {
    const okObj = normalizeSuggestedReplies([
      { label: "A", value: "完整回答甲" },
      { label: "B", value: "完整回答乙" },
      { label: "C", value: "完整回答丙" },
    ]);
    assert.equal(okObj.degraded, false);
    assert.equal(okObj.replies.length, 3);

    const okStr = normalizeSuggestedReplies(["回答一完整内容", "回答二完整内容", "回答三完整内容"]);
    assert.equal(okStr.degraded, false);
    assert.equal(okStr.replies.length, 3);
    assert.equal(okStr.replies[0]!.value, "回答一完整内容");

    const okText = normalizeSuggestedReplies([
      { label: "A", text: "用 text 字段一" },
      { text: "用 text 字段二" },
      { value: "用 value 字段三" },
    ]);
    assert.equal(okText.degraded, false);
    assert.equal(okText.replies.length, 3);

    assert.equal(normalizeSuggestedReplies(undefined).replies.length, 0);
    assert.equal(normalizeSuggestedReplies([{ label: "A", value: "" }, { value: "b" }, { value: "c" }]).replies.length, 0);
    assert.equal(
      normalizeSuggestedReplies([
        { value: "same" },
        { value: "same" },
        { value: "other" },
      ]).replies.length,
      0,
    );
    assert.equal(normalizeSuggestedReplies([{ value: "only-one" }]).replies.length, 0);
  }

  // --- canonical object replies ---
  {
    const r = await runWithHook(baseRaw());
    assert.equal(r.ok, true);
    if (!r.ok) throw new Error(r.reason);
    assert.equal(r.output.response_text, RESPONSE_TEXT);
    assert.equal(r.output.suggested_replies.length, 3);
  }

  // --- string array replies ---
  {
    const r = await runWithHook(
      baseRaw({
        suggested_replies: ["字符串选项一要够长", "字符串选项二要够长", "字符串选项三要够长"],
      }),
    );
    assert.equal(r.ok, true);
    if (!r.ok) throw new Error(r.reason);
    assert.equal(r.output.suggested_replies.length, 3);
    assert.equal(r.output.suggested_replies[0]!.value, "字符串选项一要够长");
    assert.ok(r.output.suggested_replies[0]!.label.length > 0);
  }

  // --- text field objects ---
  {
    const r = await runWithHook(
      baseRaw({
        suggested_replies: [
          { label: "一", text: "text字段完整回答一" },
          { label: "二", text: "text字段完整回答二" },
          { label: "三", text: "text字段完整回答三" },
        ],
      }),
    );
    assert.equal(r.ok, true);
    if (!r.ok) throw new Error(r.reason);
    assert.equal(r.output.suggested_replies.length, 3);
  }

  // --- soft-fail: missing / empty / duplicate / short count — body kept ---
  for (const [label, over] of [
    ["missing", { suggested_replies: undefined }],
    ["empty_value", { suggested_replies: [{ label: "a", value: "" }, { value: "b" }, { value: "c" }] }],
    ["dup", { suggested_replies: ["同文案同文案", "同文案同文案", "另一文案另一"] }],
    ["short", { suggested_replies: ["只有一条完整回答内容"] }],
  ] as const) {
    const r = await runWithHook(baseRaw(over as Record<string, unknown>));
    assert.equal(r.ok, true, `${label} must keep body`);
    if (!r.ok) throw new Error(r.reason);
    assert.equal(r.output.response_text, RESPONSE_TEXT, `${label} response_text`);
    assert.equal(r.output.suggested_replies.length, 0, `${label} chips empty`);
    // Agent rule: only exactly 3 → options
    const chipValues = r.output.suggested_replies.map((x) => x.value.trim()).filter(Boolean);
    assert.notEqual(chipValues.length, 3);
  }

  // --- production log-shaped fixture ---
  {
    const r = await runWithHook(productionLogShapeFixture());
    assert.equal(r.ok, true, "production log shape must PASS");
    if (!r.ok) throw new Error(r.reason);
    assert.equal(r.output.response_text, RESPONSE_TEXT);
    assert.equal(r.output.suggested_replies.length, 3);
    assert.equal(r.output.suggested_replies[0]!.value, "我想先弄清自己真正卡在哪里。");
    assert.equal(r.output.personal_pattern_insight.status, "available");
    assert.equal(r.output.personal_pattern_insight.insights.length, 1);
    assert.match(r.output.personal_pattern_insight.insights[0]!.text, /不确定性/);
    assert.match(r.output.need_to_understand[0]!.why_it_matters, /评价标准/);
    assert.equal(r.output.need_to_understand[0]!.report_use, "支撑期望层");
    assert.equal(r.output.need_to_understand[0]!.related_dir_ids.length, 0);
    assert.match(r.output.problem_understanding_assessment.statement, /换工作/);
    assert.deepEqual(r.output.problem_understanding_assessment.supporting_fact_ids, ["f_real"]);
    assert.match(r.output.report_coverage_assessment.notes, /期望层/);
  }

  // --- hard fail-closed still works ---
  {
    const noBody = await runWithHook(baseRaw({ response_text: "" }));
    assert.equal(noBody.ok, false);
    if (!noBody.ok) assert.equal(noBody.reason, "empty_response_text");

    const badCand = await runWithHook(
      baseRaw({
        next_question: {
          selected_candidate_id: "not_legal",
          question_text: "非法候选问题？",
          rationale: "x",
        },
      }),
    );
    assert.equal(badCand.ok, false);
    if (!badCand.ok) assert.equal(badCand.reason, "illegal_candidate");
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        protocol_structure_present: true,
        string_replies_normalized: true,
        production_log_fixture_pass: true,
        soft_fail_keeps_body: true,
        hard_fail_closed_intact: true,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
