/**
 * Understanding Context Integrity & Live Summary Caption
 *
 *   pnpm test:understanding-context-integrity
 *
 * Mock only — no live OpenRouter. Acceptance is completeness, not lower tokens.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PersonalProfileContext } from "@/lib/poju/decision-intake/personal-profile-context";
import type { UnderstandingState } from "@/lib/poju/decision-intake/types";
import type { POJUSessionState } from "@/lib/poju/types";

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

function longText(seed: string, minChars: number): string {
  let out = seed;
  while (out.length < minChars) out += ` ${seed}`;
  return out.slice(0, minChars);
}

function incompleteProfile(): PersonalProfileContext {
  return {
    profile_id: null,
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
    qa_binding: {
      profile_id: null,
      profile_version: "test",
      profile_hash: null,
      source: "unavailable",
      calculated_at: null,
      bazi_engine: null,
      ziwei_engine: null,
      data_availability: { bazi: "missing", ziwei: "missing" },
      birth_present: false,
    },
  };
}

function completeProfile(): PersonalProfileContext {
  return {
    profile_id: "prof_full",
    profile_hash: "hash_full",
    calculated_at: "2026-12-03T00:00:00.000Z",
    data_availability: { bazi: "available", ziwei: "available" },
    structured: {
      four_pillars: {
        year: "甲子",
        month: "丙寅",
        day: "戊午",
        hour: "壬子",
      },
      pillars_detail: { day: { stem: "戊", branch: "午" } },
      day_master: "戊",
      strength: { level: "strong" },
      pattern: "食伤生财",
      yong_shen: "水",
      xi_shen: ["金"],
      da_yun: [{ gan_zhi: "己未", start_age: 8 }],
      bazi_enrichment: { note: "enrichment_present" },
    } as PersonalProfileContext["structured"],
    ziwei_closed_set: "命宫:紫微; 财帛:武曲",
    field_coverage: {
      four_pillars: true,
      pillars_detail: true,
      day_master: true,
      strength: true,
      pattern: true,
      yong_xi_ji: true,
      da_yun: true,
      bazi_enrichment: true,
      ziwei_closed_set: true,
    },
    personalization_incomplete: false,
    qa_binding: {
      profile_id: "prof_full",
      profile_version: "test",
      profile_hash: "hash_full",
      source: "matrix_payload",
      calculated_at: "2026-12-03T00:00:00.000Z",
      bazi_engine: "shunshi-bazi-core",
      ziwei_engine: "iztro",
      data_availability: { bazi: "available", ziwei: "available" },
      birth_present: true,
    },
  };
}

function baseUnderstanding(): UnderstandingState {
  const understood = Array.from({ length: 22 }, (_, i) => ({
    dir_id: `DIR-${i}`,
    label: `已了解项-${i}`,
    fact_ids: [`fact_${i}`],
    status: i % 5 === 0 ? ("n_a" as const) : ("known" as const),
    user_confirmed_any: i % 2 === 0,
  }));
  const needs = Array.from({ length: 18 }, (_, i) => ({
    kind: "dir_based" as const,
    dir_id: `DIR-NEED-${i}`,
    ddr_ids: [`DDR-${i}`],
    direction_id: `dir-${i}`,
    priority: (i % 3 === 0 ? "P0" : i % 3 === 1 ? "P1" : "P2") as "P0" | "P1" | "P2",
    why: `why-${i}`,
    missing_content: `missing-${i}`,
    may_affect_p5_ranking: false,
    gap_type: "unknown" as const,
    must_continue: true,
  }));
  return {
    understanding_id: "u_integrity",
    session_id: "sess_integrity",
    context_id: "ctx_integrity",
    context_version: 3,
    blueprint_version: 2,
    built_at: "2026-12-03T00:00:00.000Z",
    current_understanding: {
      summary: "综合理解摘要",
      decision_question: "是否应该换工作",
      confirmed_briefs: ["brief_a"],
      unconfirmed_briefs: ["brief_b"],
      analysis_briefs: [],
      conflict_briefs: [],
      confidence: "medium",
    },
    current_intake_layer: "report_details",
    intake_layer_gates: {
      problem_understanding: { passed: true, reasons: ["ok"] },
      desired_outcome: { passed: true, reasons: ["ok"] },
    },
    report_coverage: {
      missing_required_count: 2,
      optional_missing_count: 1,
      delivery_ready: false,
      reasons: Array.from({ length: 14 }, (_, i) => `reason_${i}`),
      items: Array.from({ length: 18 }, (_, i) => ({
        page_id: `0${(i % 8) + 1}`,
        section_id: `S${i}`,
        ddr_id: `DDR-C-${i}`,
        status: "missing" as const,
        missing_dir_ids: [`DIR-C-${i}`],
        asks_user: true,
      })),
    },
    understood: { items: understood },
    answered_pending_confirmation: { items: [] },
    need_to_understand: { items: needs },
    personal_pattern_insight: { status: "none", insights: [] },
    answered_pending_confirmation: {
      items: [
        {
          dir_id: "DIR-PENDING",
          label: "待确认：新 offer 细节",
          fact_ids: ["fact_pending"],
          answer_statuses: ["answered_pending_confirm"],
          information_boundary: false,
        },
      ],
    },
    next_question_plan: {
      plan_id: "plan_next",
      candidate_id: "cand_next",
      direction_id: "dir_next",
      ddr_ids: ["DDR-0"],
      dir_ids: ["DIR-0"],
      fact_role_codes: ["employment_status"],
      missing_info: "缺口",
      decision_value: "价值",
      ask_now_reason: "现在问",
      expected_info: "期望信息",
      depth: 1,
      budget_cost: 1,
      remaining_hard_budget: 16,
      gate_class: "P0",
      scope_boundary: "scope",
      rationale: "理由",
      question_text: "计划中的下一问",
      built_at: "2026-12-03T00:00:00.000Z",
      scoring_path: "test",
    },
    readiness: {
      verdict: "continue",
      can_ask: true,
      reasons: ["continue_needed"],
      sufficiency_verdict: "insufficient",
    },
    readiness_progress: {
      percent: 40,
      complete: false,
      basis: "ddr_dir_gate",
      components: {
        ddr: 0.4,
        p0_dir: 0.3,
        p1_dir: 0.2,
        constraints: 0.1,
        conflicts: 0,
        sufficiency: 0.2,
      },
    },
    budget: {
      session_asked_count: 4,
      hard_budget_limit: 20,
      remaining_hard_budget: 16,
      depth_by_dir: { "DIR-0": 1 },
      core_effective_answer_rounds: 3,
      clarification_rounds: 1,
      complexity_band: "medium",
      core_round_hard_cap: 12,
      clarification_allowance: 2,
    },
    last_answer_event_id: "ans_evt_9",
    last_sent_question: {
      question_text: "上一问",
      plan_id: "plan_prev",
      direction_id: "dir_prev",
      dir_ids: ["DIR-0"],
      ddr_ids: ["DDR-0"],
      turn_id: "turn_prev",
    },
  } as UnderstandingState;
}

function baseSession(): POJUSessionState {
  const messages = [];
  for (let i = 0; i < 15; i++) {
    messages.push({
      role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
      content:
        i === 0
          ? longText("这是用户最初的完整解释，包含背景、纠结点与多次补充说明。", 620)
          : i === 3
            ? longText("这是用户后来的纠正：之前说的时间线不对，真正的截止日更近。", 540)
            : `turn_${i}_content`,
      timestamp: `2026-12-01T0${Math.min(9, i)}:00:00.000Z`,
      client_id: `cid_${i}`,
    });
  }
  const reality_facts = [
    {
      fact_id: "fact_confirmed",
      statement: "已确认：目前在职",
      status: "confirmed" as const,
      verification_level: "user_asserted" as const,
      source_stage: "collecting",
      source_turn_id: "t1",
      user_confirmed: true,
      fact_roles: ["employment_status"],
      related_dir_ids: ["DIR-0"],
      corrects_fact_ids: ["fact_old_employment"],
    },
    {
      fact_id: "fact_unknown",
      statement: "用户表示不知道对方薪资",
      status: "unknown" as const,
      verification_level: "none" as const,
      source_stage: "collecting",
      source_turn_id: "t2",
      user_confirmed: false,
      fact_roles: ["comp_unknown"],
      related_dir_ids: ["DIR-1"],
    },
    {
      fact_id: "fact_declined",
      statement: "用户拒绝提供具体存款数字",
      status: "declined" as const,
      verification_level: "user_asserted" as const,
      source_stage: "collecting",
      source_turn_id: "t3",
      user_confirmed: true,
      fact_roles: ["savings"],
      related_dir_ids: ["DIR-2"],
    },
    {
      fact_id: "fact_unverified",
      statement: "可能下季度有裁员",
      status: "unverified" as const,
      verification_level: "user_estimate" as const,
      source_stage: "collecting",
      source_turn_id: "t4",
      user_confirmed: false,
      fact_roles: ["risk"],
      related_dir_ids: ["DIR-3"],
    },
    {
      fact_id: "fact_na",
      statement: "不适用：无合伙人",
      status: "not_applicable" as const,
      verification_level: "user_asserted" as const,
      source_stage: "collecting",
      source_turn_id: "t5",
      user_confirmed: true,
      fact_roles: ["partner"],
      related_dir_ids: ["DIR-4"],
    },
  ];
  // Pad beyond old 24 cap.
  for (let i = 0; i < 26; i++) {
    reality_facts.push({
      fact_id: `fact_extra_${i}`,
      statement: `额外事实 ${i}`,
      status: "confirmed" as const,
      verification_level: "user_asserted" as const,
      source_stage: "collecting",
      source_turn_id: `tx_${i}`,
      user_confirmed: true,
      fact_roles: [`role_${i}`],
      related_dir_ids: [`DIR-X-${i}`],
    });
  }

  return {
    session_id: "sess_integrity",
    original_question: longText("原始决策问题：是否换工作以及如何权衡家庭与收入。", 80),
    locked_output_locale: "zh",
    messages,
    decision_context: {
      context_id: "ctx_integrity",
      version: 3,
      status: "draft",
      content_hash: "h",
      created_at: "2026-12-01T00:00:00.000Z",
      updated_at: "2026-12-03T00:00:00.000Z",
      definition: {
        concrete_event: "考虑换工作",
        stakes: "收入与家庭",
        desired_outcome: null,
        decision_question: "是否应该换工作",
        goal_priorities: ["稳定"],
        unacceptable_outcomes: ["大幅降薪"],
      },
      reality_facts,
      constraints: [
        {
          constraint_id: "c1",
          statement: "半年内不能无收入",
          category: "financial",
          status: "confirmed",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "t1",
          rigidity: "hard",
          user_confirmed: true,
          related_dir_ids: ["DIR-0"],
        },
      ],
      conflicts: [
        {
          conflict_id: "cf1",
          fact_ids: ["fact_confirmed", "fact_unverified"],
          conflict_field: "job_security",
          state: "open",
          statements_snapshot: ["在职", "可能裁员"],
          source_refs: [
            {
              fact_id: "fact_confirmed",
              source_stage: "collecting",
              source_turn_id: "t1",
            },
            {
              fact_id: "fact_unverified",
              source_stage: "collecting",
              source_turn_id: "t4",
            },
          ],
          user_confirmation: false,
          affects_preferred_path: true,
          resolution: null,
        },
      ],
      hypotheses: [
        {
          hypothesis_id: "h1",
          statement: "换工作可能改善成长空间",
          supporting_evidence: ["同事反馈"],
          counter_evidence: ["收入不确定"],
          validation_need: "需核实新机会",
          state: "proposed",
          related_dir_ids: ["DIR-0"],
        },
      ],
      explicit_na_evidence: [
        {
          evidence_id: "na_e1",
          target: "dir",
          dir_id: "DIR-PARTNER",
          na_condition_code: "no_partner",
          evidence_type: "user_explicit_na",
          source_ref: { kind: "reality_fact", fact_id: "fact_na" },
          written_by: "code",
          revoked: false,
        },
      ],
      explicit_na_classifications: [
        {
          classification_id: "na_c1",
          context_id: "ctx_integrity",
          source_ref: { kind: "reality_fact", fact_id: "fact_na" },
          dir_id: "DIR-PARTNER",
          na_condition_code: "no_partner",
          authority: "user_declared",
          written_by: "code",
          declaration_action_id: "decl_na_1",
          declaration_turn_id: "t5",
          revoked: false,
          expires_at: null,
          created_at: "2026-12-01T00:00:00.000Z",
        },
      ],
      information_boundaries: ["用户拒绝提供具体存款数字"],
      dirs: [
        {
          dir_id: "DIR-0",
          need: "澄清现状",
          why: "报告需要",
          required_fact_roles: ["employment_status"],
          current_state: "open",
          partial_satisfaction: false,
          agenda_item_ids: [],
        },
      ],
    },
    decision_blueprint: {
      blueprint_id: "bp1",
      blueprint_version: 2,
      ddr_version: "1",
      dir_catalog_version: "1",
      session_id: "sess_integrity",
      context_id: "ctx_integrity",
      decision_question: "是否应该换工作",
      definition_snapshot: {
        concrete_event: "考虑换工作",
        stakes: "收入与家庭",
        desired_outcome: null,
        decision_question: "是否应该换工作",
        goal_priorities: ["稳定"],
        unacceptable_outcomes: ["大幅降薪"],
      },
      directions: [],
      dir_ids: ["DIR-0", "DIR-1"],
      ddr_ids: ["DDR-0"],
      scope_locked: true,
      question_budget: { soft: 8, hard: 20, depth_per_direction: 3 },
      created_at: "2026-12-01T00:00:00.000Z",
      updated_at: "2026-12-03T00:00:00.000Z",
    },
  } as unknown as POJUSessionState;
}

function payloadArgs(overrides: {
  readiness_can_ask?: boolean;
  source_turn_id?: string | null;
  user_statement?: string;
  legal_candidates?: Array<{
    candidate_id: string;
    direction_id: string;
    dir_ids: string[];
    ddr_ids?: string[];
    missing_info: string;
    decision_value: string;
    expected_info: string;
    template_question?: string;
    why_it_matters?: string;
  }>;
  profile?: PersonalProfileContext;
  session?: POJUSessionState;
  understanding?: UnderstandingState;
}) {
  return {
    locale: "zh",
    init_only: false,
    user_statement: overrides.user_statement ?? "本轮用户回答",
    understanding: overrides.understanding ?? baseUnderstanding(),
    legal_candidates: overrides.legal_candidates ?? [
      {
        candidate_id: "cand_b",
        direction_id: "dir_b",
        dir_ids: ["DIR-STATUS-QUO"],
        ddr_ids: ["DDR-0"],
        missing_info: "mb",
        decision_value: "vb",
        expected_info: "eb",
        template_question: "should_not_appear",
        why_it_matters: "need:dc:x units=01 necessity=required",
      },
      {
        candidate_id: "cand_a",
        direction_id: "dir_a",
        dir_ids: ["DIR-DEF-QUESTION"],
        ddr_ids: ["DDR-0"],
        missing_info: "ma",
        decision_value: "va",
        expected_info: "ea",
        template_question: "also_hidden",
      },
    ],
    profile: overrides.profile ?? incompleteProfile(),
    session: overrides.session ?? baseSession(),
    readiness_can_ask: overrides.readiness_can_ask ?? true,
    source_turn_id: overrides.source_turn_id ?? null,
  };
}

async function main() {
  console.log("\n=== Understanding Context Integrity (projected USER) ===\n");

  await check("1) Ask permission: can_ask mirrors readiness; Developer forbids skip", async () => {
    const { buildUnderstandingUserPayload } = await import(
      "@/lib/poju/decision-intake/understanding-context-payload"
    );
    const { UNDERSTANDING_DEVELOPER_PROMPT } = await import(
      "@/lib/poju/decision-intake/understanding-developer-prompt"
    );
    const { generateDecisionUnderstandingTurn } = await import(
      "@/lib/poju/decision-intake/understanding-response-model"
    );

    const askOn = buildUnderstandingUserPayload(payloadArgs({ readiness_can_ask: true }));
    assert.equal(askOn.projected.turn_control.can_ask, true);
    assert.equal(askOn.projected.turn_control.must_ask, true);
    assert.match(UNDERSTANDING_DEVELOPER_PROMPT, /can_ask\s*===\s*true/);
    assert.match(UNDERSTANDING_DEVELOPER_PROMPT, /必须提问/);
    assert.match(
      UNDERSTANDING_DEVELOPER_PROMPT,
      /禁止在 can_ask=true 时跳过提问/,
    );

    const askOff = buildUnderstandingUserPayload(payloadArgs({ readiness_can_ask: false }));
    assert.equal(askOff.projected.turn_control.can_ask, false);

    const understanding = baseUnderstanding();
    understanding.readiness.can_ask = false;
    const nullAsk = await generateDecisionUnderstandingTurn({
      session: baseSession(),
      understanding,
      plan: null,
      legal_candidate_ids: ["cand_a"],
      legal_candidates: [
        {
          candidate_id: "cand_a",
          direction_id: "dir_a",
          dir_ids: ["DIR-DEF-QUESTION"],
          missing_info: "m",
          decision_value: "d",
          expected_info: "e",
          template_question: "q",
        },
      ],
      locale: "zh",
      user_statement: "不应提问",
      testHook: async () =>
        ({
          current_understanding_narrative: "用户在权衡是否换工作，当前信息仍不完整但本轮不应再问。",
          understood_labels: [],
          need_to_understand: [],
          personal_pattern_insight: { status: "none", insights: [] },
          problem_understanding_assessment: {
            statement: "",
            supporting_fact_ids: [],
            unresolved_ambiguities: [],
            sufficient_proposal: false,
          },
          desired_outcome_assessment: {
            statement: "",
            supporting_fact_ids: [],
            unresolved_ambiguities: [],
            sufficient_proposal: false,
          },
          report_coverage_assessment: { missing_required_sections: [], notes: "" },
          current_intake_layer: null,
          next_question: {
            selected_candidate_id: "cand_a",
            question_text: "还想问一句？",
            rationale: "x",
          },
          suggested_replies: [],
          response_text: "先把目前理解对齐。本轮不再追加正式问题。",
        }) as never,
    });
    // readinessCanAsk=false because can_ask=false even with legal set → validator nulls ask.
    assert.equal(nullAsk.ok, true);
    if (nullAsk.ok) {
      assert.equal(nullAsk.output.next_question.selected_candidate_id, null);
      assert.equal(nullAsk.output.next_question.question_text, null);
    }

    understanding.readiness.can_ask = true;
    const mustAsk = await generateDecisionUnderstandingTurn({
      session: baseSession(),
      understanding,
      plan: null,
      legal_candidate_ids: ["cand_a"],
      legal_candidates: [
        {
          candidate_id: "cand_a",
          direction_id: "dir_a",
          dir_ids: ["DIR-DEF-QUESTION"],
          missing_info: "m",
          decision_value: "d",
          expected_info: "e",
          template_question: "q",
        },
      ],
      locale: "zh",
      user_statement: "必须提问",
      testHook: async () =>
        ({
          current_understanding_narrative: "用户在权衡是否换工作，仍缺关键期望信息。",
          understood_labels: [],
          need_to_understand: [],
          personal_pattern_insight: { status: "none", insights: [] },
          problem_understanding_assessment: {
            statement: "",
            supporting_fact_ids: [],
            unresolved_ambiguities: [],
            sufficient_proposal: false,
          },
          desired_outcome_assessment: {
            statement: "",
            supporting_fact_ids: [],
            unresolved_ambiguities: [],
            sufficient_proposal: false,
          },
          report_coverage_assessment: { missing_required_sections: [], notes: "" },
          current_intake_layer: "problem_understanding",
          next_question: {
            selected_candidate_id: null,
            question_text: null,
            rationale: "skip",
          },
          suggested_replies: [],
          response_text: "我先记下你的处境。",
        }) as never,
    });
    assert.equal(mustAsk.ok, false);
    if (!mustAsk.ok) assert.equal(mustAsk.reason, "illegal_candidate");
  });

  await check("2) Neutral sort + set equality", async () => {
    const { buildUnderstandingUserPayload } = await import(
      "@/lib/poju/decision-intake/understanding-context-payload"
    );
    const built = buildUnderstandingUserPayload(payloadArgs({}));
    const ids = built.projected.legal_candidates.map((c) => c.candidate_id);
    assert.deepEqual(ids, ["cand_a", "cand_b"]);
    assert.deepEqual(
      new Set(built.projected.legal_candidate_ids_presort),
      new Set(ids),
    );
    assert.deepEqual(built.projected.legal_candidate_ids_presort, ["cand_b", "cand_a"]);
    assert.doesNotMatch(built.text, /template_question/);
    assert.doesNotMatch(built.text, /code_rank_hint/);
    assert.doesNotMatch(built.text, /previous_plan/);
  });

  await check("3) Explicit N/A + corrections + information boundaries", async () => {
    const { buildUnderstandingUserPayload } = await import(
      "@/lib/poju/decision-intake/understanding-context-payload"
    );
    const built = buildUnderstandingUserPayload(payloadArgs({}));
    assert.match(built.text, /corrects_fact_ids/);
    assert.match(built.text, /fact_old_employment/);
    assert.match(built.text, /explicit_na_evidence/);
    assert.match(built.text, /explicit_na_classifications/);
    assert.match(built.text, /DIR-PARTNER/);
    assert.match(built.text, /information_boundaries/);
    assert.match(built.text, /用户拒绝提供具体存款数字/);
    assert.match(built.text, /supporting_evidence/);
    assert.match(built.text, /affects_preferred_path/);
    assert.match(built.text, /source_refs/);
    // Full UnderstandingState is in USER (including coverage/budget/plan mirrors).
    assert.match(built.text, /"understanding_state"/);
    assert.match(built.text, /report_coverage/);
    assert.match(built.text, /next_question_plan/);
    assert.match(built.text, /hard_budget_limit/);
    assert.doesNotMatch(built.text, /expression_contract/);
  });

  await check("4) History ID dedupe keeps older identical text", async () => {
    const { buildUnderstandingUserPayload } = await import(
      "@/lib/poju/decision-intake/understanding-context-payload"
    );
    const session = baseSession();
    const dupText = "同一句话会出现两次但 id 不同";
    session.messages = [
      {
        role: "user",
        content: dupText,
        timestamp: "2026-12-01T00:00:00.000Z",
        client_id: "old_turn",
      },
      {
        role: "assistant",
        content: "收到",
        timestamp: "2026-12-01T00:01:00.000Z",
        client_id: "a1",
      },
      {
        role: "user",
        content: dupText,
        timestamp: "2026-12-01T00:02:00.000Z",
        client_id: "current_turn",
      },
      {
        role: "user",
        content: "",
        timestamp: "2026-12-01T00:02:01.000Z",
        client_id: "energy_matrix_empty",
      },
    ];
    const built = buildUnderstandingUserPayload(
      payloadArgs({
        session,
        source_turn_id: "current_turn",
        user_statement: dupText,
      }),
    );
    const hist = built.projected.conversation_history;
    assert.equal(hist.filter((h) => h.content === dupText).length, 1);
    assert.equal(hist[0]?.turn_id, "old_turn");
    assert.ok(!hist.some((h) => h.turn_id === "current_turn"));
    assert.ok(!hist.some((h) => h.turn_id === "energy_matrix_empty"));
    assert.equal(built.projected.current_user_message.id, "current_turn");
    assert.equal(built.projected.current_user_message.text, dupText);
    assert.equal(built.projected.turn_control.current_user_message_id, "current_turn");
  });

  await check("5) Clean why_it_matters (no machine markers)", async () => {
    const { buildUnderstandingUserPayload } = await import(
      "@/lib/poju/decision-intake/understanding-context-payload"
    );
    const { FORBIDDEN_CANDIDATE_PROSE_MARKERS } = await import(
      "@/lib/poju/decision-intake/understanding-user-context-projector"
    );
    const built = buildUnderstandingUserPayload(payloadArgs({}));
    for (const c of built.projected.legal_candidates) {
      for (const marker of FORBIDDEN_CANDIDATE_PROSE_MARKERS) {
        assert.ok(
          !c.why_it_matters.toLowerCase().includes(marker.toLowerCase()),
          `${c.candidate_id} why contains ${marker}: ${c.why_it_matters}`,
        );
      }
      assert.ok(c.why_it_matters.length > 0, "NL purpose required");
    }
    assert.match(built.text, /锁定真正要解决的决策问题/);
    assert.match(built.text, /还原当前现实处境/);
  });

  await check("6) Profile shapes: full structured + ziwei in final USER JSON", async () => {
    const { buildUnderstandingUserPayload } = await import(
      "@/lib/poju/decision-intake/understanding-context-payload"
    );
    const incomplete = buildUnderstandingUserPayload(
      payloadArgs({ profile: incompleteProfile() }),
    );
    assert.equal(incomplete.projected.personal_profile.status, "incomplete");
    assert.equal(incomplete.projected.personal_profile.structured, null);
    assert.equal(incomplete.projected.personal_profile.ziwei_closed_set, null);
    assert.ok(
      Object.prototype.hasOwnProperty.call(
        incomplete.projected.personal_profile,
        "data_availability",
      ),
    );
    assert.doesNotMatch(incomplete.text, /"relevant_traits"/);

    const fullProfile = completeProfile();
    const full = buildUnderstandingUserPayload(
      payloadArgs({ profile: fullProfile }),
    );
    const parsed = JSON.parse(full.text) as {
      personal_profile: {
        status: string;
        structured: PersonalProfileContext["structured"];
        ziwei_closed_set: string | null;
        profile_hash: string | null;
        field_coverage: unknown;
        data_availability: unknown;
        relevant_traits?: unknown;
      };
    };
    assert.equal(parsed.personal_profile.status, "available");
    assert.equal(parsed.personal_profile.profile_hash, "hash_full");
    assert.ok(parsed.personal_profile.structured);
    assert.equal(parsed.personal_profile.structured?.day_master, "戊");
    assert.deepEqual(parsed.personal_profile.structured?.four_pillars, {
      year: "甲子",
      month: "丙寅",
      day: "戊午",
      hour: "壬子",
    });
    assert.equal(parsed.personal_profile.structured?.pattern, "食伤生财");
    assert.ok(Array.isArray(parsed.personal_profile.structured?.da_yun));
    assert.equal(parsed.personal_profile.ziwei_closed_set, "命宫:紫微; 财帛:武曲");
    assert.ok(parsed.personal_profile.field_coverage);
    assert.ok(parsed.personal_profile.data_availability);
    assert.equal(parsed.personal_profile.relevant_traits, undefined);
    // Mutation safety: mutating USER clone must not rewrite session profile authority.
    const mutated = parsed.personal_profile.structured as { day_master?: string };
    mutated.day_master = "HACK";
    assert.equal(fullProfile.structured?.day_master, "戊");

    // Partial BaZi + full Ziwei: keep both modules independently.
    const partialBazi = buildUnderstandingUserPayload(
      payloadArgs({
        profile: {
          ...completeProfile(),
          structured: {
            four_pillars: { year: "甲子", month: "丙寅", day: "戊午", hour: "壬子" },
            day_master: "戊",
          } as PersonalProfileContext["structured"],
          data_availability: { bazi: "incomplete", ziwei: "available" },
        },
      }),
    );
    const partialParsed = JSON.parse(partialBazi.text) as {
      personal_profile: {
        status: string;
        structured: { day_master?: string } | null;
        ziwei_closed_set: string | null;
      };
    };
    assert.equal(partialParsed.personal_profile.status, "available");
    assert.equal(partialParsed.personal_profile.structured?.day_master, "戊");
    assert.match(partialParsed.personal_profile.ziwei_closed_set ?? "", /命宫:紫微/);

    // BaZi missing, Ziwei present: do not wipe Ziwei.
    const ziweiOnly = buildUnderstandingUserPayload(
      payloadArgs({
        profile: {
          ...completeProfile(),
          structured: null,
          data_availability: { bazi: "missing", ziwei: "available" },
          field_coverage: {
            ...completeProfile().field_coverage,
            four_pillars: false,
            day_master: false,
            strength: false,
            pattern: false,
            yong_xi_ji: false,
            da_yun: false,
            bazi_enrichment: false,
            pillars_detail: false,
          },
        },
      }),
    );
    const ziweiParsed = JSON.parse(ziweiOnly.text) as {
      personal_profile: {
        status: string;
        structured: null;
        ziwei_closed_set: string | null;
      };
    };
    assert.equal(ziweiParsed.personal_profile.status, "available");
    assert.equal(ziweiParsed.personal_profile.structured, null);
    assert.match(ziweiParsed.personal_profile.ziwei_closed_set ?? "", /命宫:紫微/);
  });

  await check("7) State overlay keeps code needs + must_continue", async () => {
    const { applyUnderstandingModelToState } = await import(
      "@/lib/poju/decision-intake/understanding-response-model"
    );
    const understanding = baseUnderstanding();
    const before = understanding.need_to_understand.items.length;
    const applied = applyUnderstandingModelToState(understanding, null, {
      current_understanding_narrative: "更新后的理解摘要，覆盖权衡与缺口。",
      understood_labels: [],
      need_to_understand: [
        {
          label: "模型改写标签",
          priority: "P0",
          necessity: "required",
          why_it_matters: "模型 why",
          related_dir_ids: ["DIR-NEED-0"],
        },
      ],
      personal_pattern_insight: { status: "none", insights: [] },
      problem_understanding_assessment: {
        statement: "",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: false,
      },
      desired_outcome_assessment: {
        statement: "",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: false,
      },
      report_coverage_assessment: { missing_required_sections: [], notes: "" },
      current_intake_layer: "desired_outcome",
      next_question: {
        selected_candidate_id: null,
        question_text: null,
        rationale: "",
      },
      suggested_replies: [],
      response_text: "保持代码权威缺口。",
    });
    assert.equal(applied.understanding.need_to_understand.items.length, before);
    assert.ok(
      applied.understanding.need_to_understand.items.every((it) => it.must_continue === true),
    );
    assert.equal(
      applied.understanding.current_intake_layer,
      understanding.current_intake_layer,
    );
  });

  await check("8) Regression: illegal candidate / layer null / single developer system", async () => {
    const { generateDecisionUnderstandingTurn, UNDERSTANDING_DEVELOPER_PROMPT } =
      await import("@/lib/poju/decision-intake/understanding-response-model");
    const modelSrc = readSrc("lib/poju/decision-intake/understanding-response-model.ts");
    const devSrc = readSrc("lib/poju/decision-intake/understanding-developer-prompt.ts");
    assert.match(modelSrc, /UNDERSTANDING_DEVELOPER_PROMPT/);
    assert.match(modelSrc, /content: UNDERSTANDING_DEVELOPER_PROMPT/);
    assert.doesNotMatch(modelSrc, /content: EASTERN_OS_PERSONA/);
    assert.match(UNDERSTANDING_DEVELOPER_PROMPT, /用户可见表达契约/);
    assert.match(UNDERSTANDING_DEVELOPER_PROMPT, /current_intake_layer/);
    assert.match(devSrc, /buildUserFacingExpressionContractBlock/);
    assert.match(UNDERSTANDING_DEVELOPER_PROMPT, /Force ask \/ force silence/);
    assert.match(UNDERSTANDING_DEVELOPER_PROMPT, /Role · Eastern OS/);
    // Baseline prompt title (no fixed Chinese char floor) — match stable stem only.
    assert.match(UNDERSTANDING_DEVELOPER_PROMPT, /用户可见输出长度与深度（硬/);
    assert.match(UNDERSTANDING_DEVELOPER_PROMPT, /无中文字符地板/);
    assert.match(
      UNDERSTANDING_DEVELOPER_PROMPT,
      /禁止任何「不少于 N 个中文字符」或其它语言固定字数门槛/,
    );
    assert.match(
      UNDERSTANDING_DEVELOPER_PROMPT,
      /长度由沟通需要与内容价值决定/,
    );
    assert.doesNotMatch(modelSrc, /content: EASTERN_OS_PERSONA/);

    const understanding = baseUnderstanding();
    understanding.readiness.can_ask = true;
    const illegal = await generateDecisionUnderstandingTurn({
      session: baseSession(),
      understanding,
      plan: null,
      legal_candidate_ids: ["cand_a"],
      legal_candidates: [
        {
          candidate_id: "cand_a",
          direction_id: "dir_a",
          dir_ids: ["DIR-DEF-QUESTION"],
          missing_info: "m",
          decision_value: "d",
          expected_info: "e",
          template_question: "q",
        },
      ],
      locale: "zh",
      user_statement: "非法候选",
      source_turn_id: "t_illegal",
      testHook: async () =>
        ({
          current_understanding_narrative: "尝试选择未授权候选应失败关闭。",
          understood_labels: [],
          need_to_understand: [],
          personal_pattern_insight: { status: "none", insights: [] },
          problem_understanding_assessment: {
            statement: "",
            supporting_fact_ids: [],
            unresolved_ambiguities: [],
            sufficient_proposal: false,
          },
          desired_outcome_assessment: {
            statement: "",
            supporting_fact_ids: [],
            unresolved_ambiguities: [],
            sufficient_proposal: false,
          },
          report_coverage_assessment: { missing_required_sections: [], notes: "" },
          current_intake_layer: null,
          next_question: {
            selected_candidate_id: "not_legal",
            question_text: "非法问？",
            rationale: "x",
          },
          suggested_replies: [],
          response_text: "这段应被 validator 拒绝。",
        }) as never,
    });
    assert.equal(illegal.ok, false);
    if (!illegal.ok) assert.equal(illegal.reason, "illegal_candidate");

    const { buildUnderstandingUserPayload } = await import(
      "@/lib/poju/decision-intake/understanding-context-payload"
    );
    const u = baseUnderstanding();
    delete u.current_intake_layer;
    const built = buildUnderstandingUserPayload(
      payloadArgs({ understanding: u, readiness_can_ask: true }),
    );
    assert.equal(built.projected.turn_control.current_intake_layer, null);
  });

  await check("9) USER includes full understanding_state (DC/Blueprint/history intact)", async () => {
    const { buildUnderstandingUserPayload } = await import(
      "@/lib/poju/decision-intake/understanding-context-payload"
    );
    const { UNDERSTANDING_DEVELOPER_PROMPT } = await import(
      "@/lib/poju/decision-intake/understanding-developer-prompt"
    );
    const understanding = baseUnderstanding();
    understanding.personal_pattern_insight = {
      status: "available",
      insights: [
        {
          source: "day_master",
          text: "从你的个人特征来看，换工作前值得核对压力承受边界。",
          related_dir_ids: [],
          traditional_basis: "日主偏弱",
          epistemic: "traditional_interpretation",
        },
      ],
      profile_hash: "hash_full",
      decision_question_current: "是否应该换工作",
    };
    const built = buildUnderstandingUserPayload(
      payloadArgs({ understanding, readiness_can_ask: true }),
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(built.projected, "understanding_state"),
      true,
    );
    const parsed = JSON.parse(built.text) as {
      understanding_state: UnderstandingState;
      decision_context: { reality_facts: unknown[]; conflicts: unknown[] };
      decision_blueprint: { dir_ids: string[] };
      conversation_history: unknown[];
    };
    assert.ok(parsed.understanding_state);
    assert.equal(
      parsed.understanding_state.need_to_understand.items.length,
      18,
    );
    assert.ok(
      parsed.understanding_state.answered_pending_confirmation.items.some((i) =>
        i.label.includes("待确认：新 offer 细节"),
      ),
    );
    assert.match(built.text, /DIR-NEED-17/);
    assert.match(built.text, /从你的个人特征来看/);
    assert.ok(parsed.decision_context.reality_facts.length > 0);
    assert.ok(parsed.decision_blueprint.dir_ids.length > 0);
    assert.ok(parsed.conversation_history.length > 0);
    assert.match(UNDERSTANDING_DEVELOPER_PROMPT, /understanding_state/);
    assert.match(UNDERSTANDING_DEVELOPER_PROMPT, /完整本地计算结果/);
    assert.equal(built.understanding_state.need_to_understand.items.length, 18);
  });

  await check("10) Goal-change: initial vs current decision question; profile uses current", async () => {
    const { buildUnderstandingUserPayload } = await import(
      "@/lib/poju/decision-intake/understanding-context-payload"
    );
    const {
      resolveCurrentDecisionQuestion,
      resolveInitialDecisionQuestion,
    } = await import(
      "@/lib/poju/decision-intake/understanding-user-context-projector"
    );
    const { UNDERSTANDING_DEVELOPER_PROMPT } = await import(
      "@/lib/poju/decision-intake/understanding-developer-prompt"
    );
    const oldQ = "旧目标：这段关系是否该继续";
    const newQ = "新目标：现在是否应该换工作";
    const session = baseSession();
    session.original_question = oldQ;
    if (session.decision_context?.definition) {
      session.decision_context.definition.decision_question = newQ;
    }
    if (session.decision_blueprint) {
      session.decision_blueprint.decision_question = newQ;
    }
    const understanding = baseUnderstanding();
    understanding.current_understanding.decision_question = oldQ;

    assert.equal(resolveInitialDecisionQuestion(session), oldQ);
    assert.equal(
      resolveCurrentDecisionQuestion({ session, understanding }),
      newQ,
    );

    const built = buildUnderstandingUserPayload(
      payloadArgs({ session, understanding, readiness_can_ask: true }),
    );
    assert.equal(built.projected.initial_decision_question, oldQ);
    assert.equal(built.projected.decision_question_current, newQ);
    assert.equal(
      (built.projected.decision_context?.definition as { decision_question?: string } | null)
        ?.decision_question,
      newQ,
    );
    assert.equal(
      (built.projected.decision_blueprint as { decision_question?: string } | null)
        ?.decision_question,
      newQ,
    );
    assert.doesNotMatch(built.text, /decision_question_raw/);
    assert.match(built.text, /initial_decision_question/);
    assert.match(built.text, /decision_question_current/);
    assert.match(UNDERSTANDING_DEVELOPER_PROMPT, /decision_question_current/);
    assert.match(UNDERSTANDING_DEVELOPER_PROMPT, /initial_decision_question 只是历史开场/);
    // Full chart projection — no decision-keyword filter on personal_profile.
    const projectorSrc = readSrc(
      "lib/poju/decision-intake/understanding-user-context-projector.ts",
    );
    assert.match(projectorSrc, /projectPersonalProfileForUser\(input\.profile\)/);
    assert.doesNotMatch(projectorSrc, /buildQaRelevantTraits\s*\(/);
    assert.doesNotMatch(projectorSrc, /relevant_traits\s*:/);
  });

  await check("History length preserved without truncation caps", async () => {
    const { buildUnderstandingUserPayload } = await import(
      "@/lib/poju/decision-intake/understanding-context-payload"
    );
    const built = buildUnderstandingUserPayload(payloadArgs({}));
    assert.equal(built.history.length, 15);
    assert.ok(built.history[0].content.length >= 500);
    assert.ok(built.audit.reality_fact_count > 24);
    assert.ok(built.audit.estimated_tokens > 0);
    console.log(
      "  AUDIT  estimated_tokens=",
      built.audit.estimated_tokens,
      "history=",
      built.audit.history_message_count,
      "facts=",
      built.audit.reality_fact_count,
      "legal=",
      built.audit.legal_candidate_count,
    );
  });

  await check("context_window_exceeded skips model call", async () => {
    const { generateDecisionUnderstandingTurn } = await import(
      "@/lib/poju/decision-intake/understanding-response-model"
    );
    let fetchCalls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("fetch must not run when context window exceeded");
    }) as typeof fetch;
    process.env.OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || "test-key-not-real";
    try {
      const result = await generateDecisionUnderstandingTurn({
        session: baseSession(),
        understanding: baseUnderstanding(),
        plan: null,
        legal_candidate_ids: ["c0"],
        legal_candidates: [
          {
            candidate_id: "c0",
            direction_id: "d0",
            dir_ids: ["DIR-DEF-QUESTION"],
            missing_info: "m",
            decision_value: "d",
            expected_info: "e",
            template_question: "q",
          },
        ],
        locale: "zh",
        user_statement: "超窗测试",
        context_window_soft_limit_tokens: 50,
      });
      assert.equal(result.ok, false);
      if (!result.ok) assert.equal(result.reason, "context_window_exceeded");
      assert.equal(fetchCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("Answer Interpretation keeps full user_answer (no 2000 truncate)", async () => {
    const src = readSrc("lib/poju/decision-intake/answer-interpretation-model.ts");
    assert.doesNotMatch(src, /user_answer: input\.statement\.trim\(\)\.slice\(0,\s*2000\)/);
    assert.match(src, /user_answer: input\.statement\.trim\(\)/);
  });

  console.log(`\n=== done: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
