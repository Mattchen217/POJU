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
      hypotheses: [
        {
          hypothesis_id: "h1",
          statement: "换工作可能改善成长空间",
          supporting_evidence: [],
          counter_evidence: [],
          validation_need: "需核实新机会",
          state: "proposed",
          related_dir_ids: ["DIR-0"],
        },
      ],
      conflicts: [
        {
          conflict_id: "cf1",
          fact_ids: ["fact_confirmed", "fact_unverified"],
          state: "open",
          statements_snapshot: ["在职", "可能裁员"],
        },
      ],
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

async function main() {
  console.log("\n=== Understanding Context Integrity ===\n");

  await check("Live panel: single-line wait status with stable title", async () => {
    const panel = readSrc("components/poju/ReasoningSummaryPanel.tsx");
    assert.match(panel, /liveAnalyzingTitle/);
    assert.match(panel, /data-testid="reasoning-summary-waiting"/);
    assert.match(panel, /data-testid="reasoning-summary-live-body"/);
    assert.match(panel, /data-testid="reasoning-summary-spin"/);
    assert.match(panel, /waitStartedAtMs/);
    assert.doesNotMatch(panel, /\{body \|\| waitingCaption/);
  });

  await check("No history/state slice caps remain in Understanding payload path", async () => {
    const model = readSrc("lib/poju/decision-intake/understanding-response-model.ts");
    const payload = readSrc("lib/poju/decision-intake/understanding-context-payload.ts");
    assert.doesNotMatch(model, /slice\(-12\)/);
    assert.doesNotMatch(payload, /slice\(-12\)/);
    assert.doesNotMatch(payload, /slice\(0,\s*500\)/);
    assert.doesNotMatch(payload, /slice\(0,\s*24\)/);
    assert.doesNotMatch(payload, /slice\(0,\s*20\)/);
    assert.doesNotMatch(payload, /slice\(0,\s*16\)/);
    assert.doesNotMatch(payload, /slice\(0,\s*12\)/);
    assert.doesNotMatch(payload, /reality_facts_user_asserted/);
    assert.match(payload, /无条数\/字符截断/);
  });

  await check("Full history: >12 messages and >500-char turns preserved in order", async () => {
    const { buildUnderstandingUserPayload } = await import(
      "@/lib/poju/decision-intake/understanding-context-payload"
    );
    const session = baseSession();
    const built = buildUnderstandingUserPayload({
      locale: "zh",
      init_only: false,
      user_statement: longText("本轮完整回答：我补充了家庭与收入权衡细节。", 520),
      understanding: baseUnderstanding(),
      plan: null,
      previous_plan: null,
      code_rank_hint_candidate_id: null,
      legal_candidates: Array.from({ length: 5 }, (_, i) => ({
        candidate_id: `cand_${i}`,
        direction_id: `dir_${i}`,
        dir_ids: [`DIR-${i}`],
        ddr_ids: [`DDR-${i}`],
        missing_info: `m${i}`,
        decision_value: `v${i}`,
        expected_info: `e${i}`,
        template_question: `q${i}`,
      })),
      profile: incompleteProfile(),
      session,
    });
    assert.equal(built.history.length, 15);
    assert.ok(built.history[0].content.length >= 500);
    assert.ok(built.history[3].content.length >= 500);
    assert.equal(built.history[0].role, "user");
    assert.ok(built.text.includes(built.history[0].content));
    assert.ok(built.text.includes(built.history[14].content));
    assert.ok(built.text.includes("本轮完整回答：我补充了家庭与收入权衡细节。"));
    assert.equal(built.audit.history_message_count, 15);
    // Order: first content appears before last content.
    const iFirst = built.text.indexOf(built.history[0].content);
    const iLast = built.text.indexOf(built.history[14].content);
    assert.ok(iFirst >= 0 && iLast > iFirst);
  });

  await check("Full Understanding State + RealityFacts statuses (no array caps)", async () => {
    const { buildUnderstandingUserPayload } = await import(
      "@/lib/poju/decision-intake/understanding-context-payload"
    );
    const understanding = baseUnderstanding();
    const session = baseSession();
    const built = buildUnderstandingUserPayload({
      locale: "zh",
      init_only: false,
      user_statement: "补充",
      understanding,
      plan: null,
      previous_plan: null,
      code_rank_hint_candidate_id: null,
      legal_candidates: [{
        candidate_id: "c0",
        direction_id: "d0",
        dir_ids: ["DIR-0"],
        ddr_ids: [],
        missing_info: "x",
        decision_value: "y",
        expected_info: "z",
        template_question: "q",
      }],
      profile: incompleteProfile(),
      session,
    });
    assert.ok(built.audit.reality_fact_count > 24);
    assert.equal(built.audit.understood_item_count, 22);
    assert.equal(built.audit.need_item_count, 18);
    assert.match(built.text, /fact_unknown/);
    assert.match(built.text, /fact_declined/);
    assert.match(built.text, /fact_unverified/);
    assert.match(built.text, /fact_na/);
    assert.match(built.text, /"status":"unknown"/);
    assert.match(built.text, /"status":"declined"/);
    assert.match(built.text, /"verification_level":"user_estimate"/);
    assert.match(built.text, /reason_13/);
    assert.match(built.text, /DDR-C-17/);
    assert.match(built.text, /已了解项-21/);
    assert.match(built.text, /DIR-NEED-17/);
    assert.match(built.text, /decision_blueprint/);
    assert.match(built.text, /constraints/);
    assert.match(built.text, /hypotheses/);
    assert.match(built.text, /conflicts/);
  });

  await check("Lossless UnderstandingState + DecisionContext (no hand projection gaps)", async () => {
    const { buildUnderstandingUserPayload, losslessJsonClone } = await import(
      "@/lib/poju/decision-intake/understanding-context-payload"
    );
    const understanding = baseUnderstanding();
    const session = baseSession();
    const built = buildUnderstandingUserPayload({
      locale: "zh",
      init_only: false,
      user_statement: "无损",
      understanding,
      plan: null,
      previous_plan: null,
      code_rank_hint_candidate_id: null,
      legal_candidates: [],
      profile: incompleteProfile(),
      session,
    });

    // Clone equals source UnderstandingState field-for-field.
    assert.deepEqual(built.understanding_state, losslessJsonClone(understanding));
    assert.deepEqual(built.decision_context, losslessJsonClone(session.decision_context));

    // Previously omitted fields must appear in the serialized payload text.
    assert.match(built.text, /answered_pending_confirmation/);
    assert.match(built.text, /待确认：新 offer 细节/);
    assert.match(built.text, /next_question_plan/);
    assert.match(built.text, /计划中的下一问/);
    assert.match(built.text, /readiness_progress/);
    assert.match(built.text, /last_answer_event_id/);
    assert.match(built.text, /ans_evt_9/);
    assert.match(built.text, /hard_budget_limit/);
    assert.match(built.text, /core_effective_answer_rounds/);
    assert.match(built.text, /clarification_rounds/);
    assert.match(built.text, /complexity_band/);
    // DecisionContext metadata (strict lossless).
    assert.match(built.text, /content_hash/);
    assert.match(built.text, /created_at/);
    assert.match(built.text, /updated_at/);

    // Source markers must say 完整对象/无损 — not a projected subset label alone.
    assert.match(built.text, /完整 UnderstandingState 无损/);
    assert.match(built.text, /完整对象无损/);
  });

  await check("context_window_exceeded skips model call and authorizes no ask", async () => {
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
            dir_ids: ["DIR-0"],
            missing_info: "m",
            decision_value: "d",
            expected_info: "e",
            template_question: "q",
          },
        ],
        locale: "zh",
        user_statement: "超窗测试",
        // Force soft ceiling below any real payload estimate.
        context_window_soft_limit_tokens: 50,
      });
      assert.equal(result.ok, false);
      if (!result.ok) {
        assert.equal(result.reason, "context_window_exceeded");
      }
      assert.equal(fetchCalls, 0, "OpenRouter/model must not be invoked");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("Complete profile fields enter payload; incomplete stays gated", async () => {
    const {
      buildUnderstandingUserPayload,
    } = await import("@/lib/poju/decision-intake/understanding-context-payload");
    const { personalProfileContextForPrompt } = await import(
      "@/lib/poju/decision-intake/personal-profile-context"
    );

    const full = buildUnderstandingUserPayload({
      locale: "zh",
      init_only: false,
      user_statement: "x",
      understanding: baseUnderstanding(),
      plan: null,
      previous_plan: null,
      code_rank_hint_candidate_id: null,
      legal_candidates: [],
      profile: completeProfile(),
      session: baseSession(),
    });
    assert.match(full.text, /relevant_traits/);
    assert.match(full.text, /问答精简/);
    // Must NOT dump full chart / ziwei closed-set into Q&A Understanding.
    assert.doesNotMatch(full.text, /"four_pillars"/);
    assert.doesNotMatch(full.text, /命宫:紫微/);
    assert.doesNotMatch(full.text, /personalization_gate: incomplete/);

    const gated = personalProfileContextForPrompt(incompleteProfile());
    assert.equal(gated.status, "none");
    assert.equal(gated.personalization_incomplete, true);
    assert.ok(!("structured" in gated) || gated.structured == null);

    const incompleteBuild = buildUnderstandingUserPayload({
      locale: "zh",
      init_only: false,
      user_statement: "x",
      understanding: baseUnderstanding(),
      plan: null,
      previous_plan: null,
      code_rank_hint_candidate_id: null,
      legal_candidates: [],
      profile: incompleteProfile(),
      session: baseSession(),
    });
    assert.match(incompleteBuild.text, /personalization_gate: incomplete/);
    assert.doesNotMatch(incompleteBuild.text, /甲子/);
  });

  await check("Prompt layers: Persona separate; task has authority + workflow; no Chinese-forced summary", async () => {
    const src = readSrc("lib/poju/decision-intake/understanding-response-model.ts");
    assert.match(src, /EASTERN_OS_PERSONA/);
    assert.match(src, /UNDERSTANDING_TASK_PROMPT/);
    assert.match(src, /权威优先级/);
    assert.match(src, /步骤 4 · 个人特征分析/);
    assert.match(src, /用户可见表达风格/);
    assert.doesNotMatch(src, /中文用户优先使用简体中文/);
    // Persona is its own system message, not inlined into task constant.
    assert.match(src, /content: EASTERN_OS_PERSONA/);
    assert.match(src, /content: UNDERSTANDING_TASK_PROMPT/);
  });

  await check("Input audit parts exist and are explanatory (not a cut target)", async () => {
    const { buildUnderstandingUserPayload } = await import(
      "@/lib/poju/decision-intake/understanding-context-payload"
    );
    const built = buildUnderstandingUserPayload({
      locale: "zh",
      init_only: false,
      user_statement: "audit",
      understanding: baseUnderstanding(),
      plan: null,
      previous_plan: null,
      code_rank_hint_candidate_id: null,
      legal_candidates: [{
        candidate_id: "c0",
        direction_id: "d0",
        dir_ids: ["DIR-0"],
        ddr_ids: [],
        missing_info: "m",
        decision_value: "d",
        expected_info: "e",
        template_question: "q",
      }],
      profile: completeProfile(),
      session: baseSession(),
    });
    const names = built.audit.parts.map((p) => p.part);
    for (const required of [
      "expression_contract",
      "qa_history",
      "decision_blueprint",
      "decision_context",
      "decision_understanding_state",
      "personal_profile",
      "legal_candidates",
      "user_statement",
    ]) {
      assert.ok(names.includes(required), `missing audit part ${required}`);
    }
    assert.ok(built.audit.estimated_tokens > 0);
    assert.equal(built.audit.context_window_exceeded, false);
    console.log(
      "  AUDIT  estimated_tokens=",
      built.audit.estimated_tokens,
      "history=",
      built.audit.history_message_count,
      "facts=",
      built.audit.reality_fact_count,
    );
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
