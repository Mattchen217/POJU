/**
 * Full local chart USER JSON + PPI retain/update lifecycle.
 *
 *   pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di2-full-profile-ppi-lifecycle.ts
 */
import assert from "node:assert/strict";
import {
  bindPersonalAnalysisProfile,
  qaPpiChartFingerprint,
} from "../lib/poju/decision-intake/personal-analysis-profile";
import type { BirthInfo } from "../lib/profile/types";
import {
  buildPersonalProfileContext,
  localChartSourceFieldExists,
  resolveEffectiveQaChartModules,
  resolveQaPpiProfileHash,
  type PersonalProfileContext,
} from "../lib/poju/decision-intake/personal-profile-context";
import { evaluatePersonalPatternInsight } from "../lib/poju/decision-intake/understanding-state";
import type { UnderstandingState } from "../lib/poju/decision-intake/types";
import type { POJUSessionState } from "../lib/poju/types";
import { buildUnderstandingUserPayload } from "../lib/poju/decision-intake/understanding-context-payload";
import {
  applyUnderstandingModelToState,
  isVernacularPersonalInsightText,
  type DecisionUnderstandingModelOutput,
} from "../lib/poju/decision-intake/understanding-response-model";

function completeProfile(): PersonalProfileContext {
  return {
    profile_id: "prof_ppi",
    profile_hash: "hash_ppi_v1",
    calculated_at: "2026-12-04T00:00:00.000Z",
    data_availability: { bazi: "available", ziwei: "available" },
    structured: {
      four_pillars: { year: "甲子", month: "丙寅", day: "戊午", hour: "壬子" },
      pillars_detail: { day: { stem: "戊", branch: "午" } },
      day_master: "戊",
      strength: { level: "weak" },
      pattern: "印星偏弱",
      yong_shen: "水",
      xi_shen: ["金"],
      da_yun: [{ gan_zhi: "己未", start_age: 8 }],
      bazi_enrichment: { note: "enrichment_present" },
    } as PersonalProfileContext["structured"],
    ziwei_closed_set: "命宫:紫微; 官禄:天机; 财帛:武曲",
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
      profile_id: "prof_ppi",
      profile_version: "test",
      profile_hash: "hash_ppi_v1",
      source: "matrix_payload",
      calculated_at: "2026-12-04T00:00:00.000Z",
      bazi_engine: "shunshi-bazi-core",
      ziwei_engine: "iztro",
      data_availability: { bazi: "available", ziwei: "available" },
      birth_present: true,
    },
  };
}

function baseUnderstanding(
  overrides: Partial<UnderstandingState> = {},
): UnderstandingState {
  return {
    understanding_id: "u_ppi",
    session_id: "s_ppi",
    context_id: "c_ppi",
    context_version: 1,
    blueprint_version: 1,
    built_at: "2026-12-04T00:00:00.000Z",
    current_understanding: {
      summary: "考虑换工作",
      decision_question: "是否应该换工作",
      confirmed_briefs: [],
      unconfirmed_briefs: [],
      analysis_briefs: [],
      conflict_briefs: [],
      confidence: "medium",
    },
    current_intake_layer: "report_details",
    intake_layer_gates: {
      problem_understanding: { passed: true, reasons: [] },
      desired_outcome: { passed: true, reasons: [] },
    },
    report_coverage: {
      missing_required_count: 0,
      optional_missing_count: 0,
      delivery_ready: false,
      reasons: [],
      items: [],
    },
    understood: { items: [] },
    answered_pending_confirmation: { items: [] },
    need_to_understand: { items: [] },
    personal_pattern_insight: { status: "none", insights: [] },
    next_question_plan: null,
    readiness: {
      verdict: "continue",
      can_ask: true,
      reasons: [],
      problem_gate_passed: true,
      desired_gate_passed: true,
    },
    budget: {
      soft_budget_limit: 8,
      hard_budget_limit: 20,
      session_asked_count: 1,
      review_cycle: 1,
      cycle_base_asked: 0,
      remaining_hard_budget: 19,
      depth_by_dir: {},
    },
    last_sent_question: null,
    ...overrides,
  } as UnderstandingState;
}

function modelOutput(
  ppi: DecisionUnderstandingModelOutput["personal_pattern_insight"],
): DecisionUnderstandingModelOutput {
  return {
    current_understanding_narrative: "本轮理解摘要，覆盖权衡与缺口。",
    understood_labels: [],
    need_to_understand: [],
    personal_pattern_insight: ppi,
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
    current_intake_layer: "report_details",
    next_question: {
      selected_candidate_id: null,
      question_text: null,
      rationale: "",
    },
    suggested_replies: [],
    response_text: "这是一段足够长的理解回复，用来说明本轮进展与仍需核对的信息。",
  };
}

function priorAvailable(): UnderstandingState["personal_pattern_insight"] {
  return {
    status: "available",
    profile_hash: "hash_ppi_v1",
    decision_question_current: "是否应该换工作",
    insights: [
      {
        text: "从你的个人特征来看，换工作前值得先核对新环境是否长期高压。",
        source: "strength,day_master",
        related_dir_ids: [],
        traditional_basis: "日主偏弱",
        epistemic: "traditional_interpretation",
      },
    ],
  };
}

function main() {
  // --- Final USER JSON carries full chart (not projector-only) ---
  {
    const profile = completeProfile();
    const session = {
      session_id: "s_ppi",
      original_question: "是否应该换工作",
      locked_output_locale: "zh",
      messages: [
        {
          role: "user",
          content: "我想换工作",
          timestamp: "t1",
          client_id: "u1",
        },
        {
          role: "assistant",
          content: "先确认现状",
          timestamp: "t2",
          client_id: "a1",
        },
        {
          role: "user",
          content: "我想换工作",
          timestamp: "t3",
          client_id: "u2",
        },
      ],
      decision_context: {
        context_id: "c_ppi",
        version: 1,
        status: "draft",
        content_hash: "h",
        created_at: "t0",
        updated_at: "t0",
        definition: {
          concrete_event: null,
          stakes: null,
          desired_outcome: null,
          decision_question: "是否应该换工作",
          goal_priorities: [],
          unacceptable_outcomes: [],
        },
        reality_facts: [
          {
            fact_id: "f1",
            statement: "目前在职",
            status: "unverified",
            verification_level: "user_asserted",
            source_stage: "collecting",
            source_turn_id: "u1",
            user_confirmed: false,
            fact_roles: ["employment"],
            related_dir_ids: ["DIR-A"],
          },
        ],
        constraints: [],
        hypotheses: [],
        conflicts: [],
        dirs: [],
      },
      decision_blueprint: {
        blueprint_id: "bp",
        blueprint_version: 1,
        ddr_version: "1",
        dir_catalog_version: "1",
        session_id: "s_ppi",
        context_id: "c_ppi",
        decision_question: "是否应该换工作",
        definition_snapshot: {
          concrete_event: null,
          stakes: null,
          desired_outcome: null,
          decision_question: "是否应该换工作",
          goal_priorities: [],
          unacceptable_outcomes: [],
        },
        directions: [],
        dir_ids: ["DIR-A"],
        scope_locked: true,
        question_budget: { soft: 8, hard: 20, depth_per_direction: 2 },
        created_at: "t0",
        updated_at: "t0",
      },
    } as unknown as POJUSessionState;

    const built = buildUnderstandingUserPayload({
      locale: "zh",
      init_only: false,
      user_statement: "我想换工作",
      understanding: baseUnderstanding(),
      legal_candidates: [
        {
          candidate_id: "cand_a",
          dir_ids: ["DIR-A"],
          missing_info: "m",
          decision_value: "d",
          expected_info: "e",
          why_it_matters: "了解现状",
        },
      ],
      profile,
      session,
      readiness_can_ask: true,
      source_turn_id: "u2",
    });

    const user = JSON.parse(built.text) as {
      personal_profile: {
        structured: PersonalProfileContext["structured"];
        ziwei_closed_set: string | null;
        relevant_traits?: unknown;
      };
      understanding_state: UnderstandingState;
      conversation_history: Array<{ content: string; turn_id: string | null }>;
      decision_context: { reality_facts: unknown[] };
      decision_blueprint: { dir_ids: string[] };
    };

    assert.ok(user.personal_profile.structured);
    assert.equal(user.personal_profile.structured?.day_master, "戊");
    assert.equal(user.personal_profile.structured?.pattern, "印星偏弱");
    assert.ok(Array.isArray(user.personal_profile.structured?.da_yun));
    assert.equal(
      user.personal_profile.ziwei_closed_set,
      "命宫:紫微; 官禄:天机; 财帛:武曲",
    );
    assert.equal(user.personal_profile.relevant_traits, undefined);
    assert.ok(user.understanding_state);
    assert.equal(user.decision_context.reality_facts.length, 1);
    assert.deepEqual(user.decision_blueprint.dir_ids, ["DIR-A"]);
    // Same text different IDs stay; current message ID excluded once.
    assert.equal(
      user.conversation_history.filter((h) => h.content === "我想换工作").length,
      1,
    );
    assert.ok(user.conversation_history.some((h) => h.turn_id === "u1"));
    assert.ok(!user.conversation_history.some((h) => h.turn_id === "u2"));

    // Clone isolation
    (user.personal_profile.structured as { day_master?: string }).day_master = "X";
    assert.equal(profile.structured?.day_master, "戊");
  }

  const chart = completeProfile();
  const applyOpts = {
    profile_hash: "hash_ppi_v1",
    decision_question_current: "是否应该换工作",
    profile: chart,
  };

  // Vernacular gate
  assert.equal(isVernacularPersonalInsightText("日主偏弱，官杀较重"), false);
  assert.equal(isVernacularPersonalInsightText("天干地支与甲乙丙丁"), false);
  assert.equal(isVernacularPersonalInsightText("命宫紫微化禄"), false);
  assert.equal(isVernacularPersonalInsightText("day master is weak"), false);
  assert.equal(
    isVernacularPersonalInsightText(
      "从你的个人特征来看，换工作前值得核对压力边界。",
    ),
    true,
  );

  // available with valid insight → update
  {
    const applied = applyUnderstandingModelToState(
      baseUnderstanding({ personal_pattern_insight: { status: "none", insights: [] } }),
      null,
      modelOutput({
        status: "available",
        insights: [
          {
            text: "从你的个人特征来看，你可能更在意工作环境是否稳定。",
            source_fields: ["strength", "day_master"],
            traditional_basis: "日主偏弱",
          },
        ],
      }),
      applyOpts,
    );
    assert.equal(applied.understanding.personal_pattern_insight.status, "available");
    assert.equal(applied.understanding.personal_pattern_insight.insights.length, 1);
    assert.equal(
      applied.understanding.personal_pattern_insight.profile_hash,
      "hash_ppi_v1",
    );
  }

  // none keeps matching prior
  {
    const applied = applyUnderstandingModelToState(
      baseUnderstanding({ personal_pattern_insight: priorAvailable() }),
      null,
      modelOutput({ status: "none", insights: [] }),
      applyOpts,
    );
    assert.equal(applied.understanding.personal_pattern_insight.status, "available");
    assert.equal(applied.understanding.personal_pattern_insight.insights.length, 1);
  }

  // prior missing profile_hash → do not retain
  {
    const priorNoHash = {
      ...priorAvailable(),
      profile_hash: null,
    };
    const applied = applyUnderstandingModelToState(
      baseUnderstanding({ personal_pattern_insight: priorNoHash }),
      null,
      modelOutput({ status: "none", insights: [] }),
      applyOpts,
    );
    assert.equal(applied.understanding.personal_pattern_insight.status, "none");
  }

  // current profile_hash missing → do not retain
  {
    const applied = applyUnderstandingModelToState(
      baseUnderstanding({ personal_pattern_insight: priorAvailable() }),
      null,
      modelOutput({ status: "none", insights: [] }),
      {
        profile_hash: null,
        decision_question_current: "是否应该换工作",
        profile: chart,
      },
    );
    assert.equal(applied.understanding.personal_pattern_insight.status, "none");
  }

  // prior missing decision_question_current → do not retain
  {
    const priorNoQ = {
      ...priorAvailable(),
      decision_question_current: null,
    };
    const applied = applyUnderstandingModelToState(
      baseUnderstanding({ personal_pattern_insight: priorNoQ }),
      null,
      modelOutput({ status: "none", insights: [] }),
      applyOpts,
    );
    assert.equal(applied.understanding.personal_pattern_insight.status, "none");
  }

  // none with no prior → none
  {
    const applied = applyUnderstandingModelToState(
      baseUnderstanding(),
      null,
      modelOutput({ status: "none", insights: [] }),
      applyOpts,
    );
    assert.equal(applied.understanding.personal_pattern_insight.status, "none");
    assert.equal(applied.understanding.personal_pattern_insight.insights.length, 0);
  }

  // unavailable without matching prior → unavailable
  {
    const applied = applyUnderstandingModelToState(
      baseUnderstanding(),
      null,
      modelOutput({ status: "unavailable", insights: [] }),
      {
        profile_hash: null,
        decision_question_current: "是否应该换工作",
        profile: chart,
      },
    );
    assert.equal(
      applied.understanding.personal_pattern_insight.status,
      "unavailable",
    );
  }

  // decision goal change → do not keep old insight
  {
    const applied = applyUnderstandingModelToState(
      baseUnderstanding({ personal_pattern_insight: priorAvailable() }),
      null,
      modelOutput({ status: "none", insights: [] }),
      {
        profile_hash: "hash_ppi_v1",
        decision_question_current: "这段关系是否该继续",
        profile: chart,
      },
    );
    assert.equal(applied.understanding.personal_pattern_insight.status, "none");
    assert.equal(applied.understanding.personal_pattern_insight.insights.length, 0);
  }

  // profile hash change → do not keep old insight
  {
    const applied = applyUnderstandingModelToState(
      baseUnderstanding({ personal_pattern_insight: priorAvailable() }),
      null,
      modelOutput({ status: "none", insights: [] }),
      {
        profile_hash: "hash_ppi_v2",
        decision_question_current: "是否应该换工作",
        profile: chart,
      },
    );
    assert.equal(applied.understanding.personal_pattern_insight.status, "none");
  }

  // available with jargon insights must not wipe prior
  {
    const applied = applyUnderstandingModelToState(
      baseUnderstanding({ personal_pattern_insight: priorAvailable() }),
      null,
      modelOutput({
        status: "available",
        insights: [
          {
            text: "日主偏弱，官杀较重，印星不足。",
            source_fields: ["strength"],
            traditional_basis: "身弱",
          },
        ],
      }),
      applyOpts,
    );
    assert.equal(applied.understanding.personal_pattern_insight.status, "available");
    assert.match(
      applied.understanding.personal_pattern_insight.insights[0]!.text,
      /换工作前值得先核对/,
    );
  }

  // empty source_fields → keep prior
  {
    const applied = applyUnderstandingModelToState(
      baseUnderstanding({ personal_pattern_insight: priorAvailable() }),
      null,
      modelOutput({
        status: "available",
        insights: [
          {
            text: "看起来你会很在意稳定。",
            source_fields: [],
            traditional_basis: "日主",
          },
        ],
      }),
      applyOpts,
    );
    assert.equal(applied.understanding.personal_pattern_insight.insights.length, 1);
    assert.match(
      applied.understanding.personal_pattern_insight.insights[0]!.text,
      /换工作前值得先核对/,
    );
  }

  // invented source_fields path → keep prior
  {
    const applied = applyUnderstandingModelToState(
      baseUnderstanding({ personal_pattern_insight: priorAvailable() }),
      null,
      modelOutput({
        status: "available",
        insights: [
          {
            text: "从你的个人特征来看，新工作值得留意节奏。",
            source_fields: ["not_a_real_field"],
            traditional_basis: "虚构",
          },
        ],
      }),
      applyOpts,
    );
    assert.equal(applied.understanding.personal_pattern_insight.insights.length, 1);
    assert.match(
      applied.understanding.personal_pattern_insight.insights[0]!.text,
      /换工作前值得先核对/,
    );
  }

  // Ziwei-only source field accepted
  {
    const ziweiOnly: PersonalProfileContext = {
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
        ziwei_closed_set: true,
      },
    };
    const applied = applyUnderstandingModelToState(
      baseUnderstanding(),
      null,
      modelOutput({
        status: "available",
        insights: [
          {
            text: "从你的个人结构来看，换工作前值得留意对外压力是否过重。",
            source_fields: ["ziwei_closed_set"],
            traditional_basis: "官禄宫参考",
          },
        ],
      }),
      {
        profile_hash: "hash_ziwei_only",
        decision_question_current: "是否应该换工作",
        profile: ziweiOnly,
      },
    );
    assert.equal(applied.understanding.personal_pattern_insight.status, "available");
    assert.equal(applied.understanding.personal_pattern_insight.insights.length, 1);
  }

  // dedupe identical texts in one update
  {
    const applied = applyUnderstandingModelToState(
      baseUnderstanding(),
      null,
      modelOutput({
        status: "available",
        insights: [
          {
            text: "从你的个人特征来看，你可能更在意工作环境是否稳定。",
            source_fields: ["strength"],
            traditional_basis: "身弱",
          },
          {
            text: "从你的个人特征来看，你可能更在意工作环境是否稳定。",
            source_fields: ["day_master"],
            traditional_basis: "日主",
          },
        ],
      }),
      applyOpts,
    );
    assert.equal(applied.understanding.personal_pattern_insight.insights.length, 1);
  }

  // Nested / ziwei fiction paths must fail; real nested paths must pass
  {
    const p = completeProfile();
    assert.equal(localChartSourceFieldExists(p, "day_master"), true);
    assert.equal(localChartSourceFieldExists(p, "structured.day_master"), true);
    assert.equal(localChartSourceFieldExists(p, "da_yun"), true);
    assert.equal(localChartSourceFieldExists(p, "da_yun.0"), true);
    assert.equal(localChartSourceFieldExists(p, "da_yun.0.gan_zhi"), true);
    assert.equal(localChartSourceFieldExists(p, "four_pillars.day"), true);
    assert.equal(localChartSourceFieldExists(p, "ziwei_closed_set"), true);
    assert.equal(localChartSourceFieldExists(p, "ziwei"), true);

    assert.equal(localChartSourceFieldExists(p, "not_a_real_field"), false);
    assert.equal(localChartSourceFieldExists(p, "da_yun.not_a_real_field"), false);
    assert.equal(localChartSourceFieldExists(p, "structured.da_yun.not_a_real_field"), false);
    assert.equal(localChartSourceFieldExists(p, "da_yun.99"), false);
    assert.equal(localChartSourceFieldExists(p, "four_pillars.not_a_real_field"), false);
    assert.equal(localChartSourceFieldExists(p, "ziwei.not_a_real_field"), false);
    assert.equal(localChartSourceFieldExists(p, "ziwei_closed_set.fake"), false);
    assert.equal(localChartSourceFieldExists(p, "ziwei.官禄"), false);

    // Invented nested path rejected by apply → keep prior
    const nestedReject = applyUnderstandingModelToState(
      baseUnderstanding({ personal_pattern_insight: priorAvailable() }),
      null,
      modelOutput({
        status: "available",
        insights: [
          {
            text: "从你的个人特征来看，新环境值得再核对节奏。",
            source_fields: ["da_yun.not_a_real_field"],
            traditional_basis: "虚构嵌套",
          },
        ],
      }),
      applyOpts,
    );
    assert.match(
      nestedReject.understanding.personal_pattern_insight.insights[0]!.text,
      /换工作前值得先核对/,
    );

    const ziweiReject = applyUnderstandingModelToState(
      baseUnderstanding({ personal_pattern_insight: priorAvailable() }),
      null,
      modelOutput({
        status: "available",
        insights: [
          {
            text: "从你的个人特征来看，对外压力边界值得留意。",
            source_fields: ["ziwei.not_a_real_field"],
            traditional_basis: "虚构紫微",
          },
        ],
      }),
      applyOpts,
    );
    assert.match(
      ziweiReject.understanding.personal_pattern_insight.insights[0]!.text,
      /换工作前值得先核对/,
    );
  }

  // Real cross-turn lifecycle: bind → build → apply available → next evaluate none retains
  {
    const nowIso = "2026-12-06T12:00:00.000Z";
    const structured = {
      four_pillars: { year: "甲子", month: "丙寅", day: "戊午", hour: "壬子" },
      pillars_detail: { day: { stem: "戊", branch: "午" } },
      day_master: "戊",
      strength: { level: "weak" },
      pattern: "印星偏弱",
      yong_shen: "水",
      xi_shen: ["金"],
      da_yun: [{ gan_zhi: "己未", start_age: 8 }],
      bazi_enrichment: { note: "enrichment_present" },
    };
    const ziweiClosed = "命宫:紫微; 官禄:天机; 财帛:武曲";

    let session = {
      session_id: "s_cross_ppi",
      original_question: "是否应该换工作",
      locked_output_locale: "zh",
      messages: [],
      matrix_payload: {
        profile_id: "prof_cross",
        structured,
        // No birth → bind will not recompute ziwei; seed closed-set via bind fields after.
        user_profile: null,
      },
      decision_context: {
        context_id: "c_cross",
        version: 1,
        status: "draft",
        content_hash: "h_cross",
        created_at: nowIso,
        updated_at: nowIso,
        definition: {
          concrete_event: null,
          stakes: null,
          desired_outcome: null,
          decision_question: "是否应该换工作",
          goal_priorities: [],
          unacceptable_outcomes: [],
        },
        reality_facts: [],
        constraints: [],
        hypotheses: [],
        conflicts: [],
        dirs: [],
      },
      decision_blueprint: {
        blueprint_id: "bp_cross",
        blueprint_version: 1,
        ddr_version: "1",
        dir_catalog_version: "1",
        session_id: "s_cross_ppi",
        context_id: "c_cross",
        decision_question: "是否应该换工作",
        definition_snapshot: {
          concrete_event: null,
          stakes: null,
          desired_outcome: null,
          decision_question: "是否应该换工作",
          goal_priorities: [],
          unacceptable_outcomes: [],
        },
        directions: [],
        dir_ids: ["DIR-A"],
        scope_locked: true,
        question_budget: { soft: 8, hard: 20, depth_per_direction: 2 },
        created_at: nowIso,
        updated_at: nowIso,
      },
      decision_understanding: undefined,
      personal_analysis_profile: undefined,
      dc_freeze_receipts: [],
      dc_profile_receipts: [],
      personal_analysis_records: [],
    } as unknown as POJUSessionState;

    // Seed a usable QA binding with both BaZi + Ziwei (bind alone needs birth for ziwei).
    const fingerprint = qaPpiChartFingerprint({
      structured: structured as PersonalProfileContext["structured"],
      ziwei_closed_set: ziweiClosed,
    });
    assert.ok(fingerprint);
    session = {
      ...session,
      personal_analysis_profile: {
        profile_id: "prof_cross",
        profile_version: "poju-qa-profile-v1",
        profile_hash: fingerprint,
        source: "matrix_payload",
        calculated_at: nowIso,
        bazi_engine: "shunshi-bazi-core",
        ziwei_engine: "iztro",
        data_availability: { bazi: "available", ziwei: "available" },
        birth_present: true,
        bazi_day_master: "戊",
        bazi_strength: "weak",
        bazi_pattern: "印星偏弱",
        ziwei_closed_set: ziweiClosed,
      },
    };

    const bound = bindPersonalAnalysisProfile(session, nowIso);
    // Existing usable binding must be preserved (bind is idempotent).
    assert.equal(bound.personal_analysis_profile?.profile_hash, fingerprint);

    const built = buildPersonalProfileContext(bound, nowIso);
    const resolvedHash = resolveQaPpiProfileHash(bound, nowIso);
    assert.equal(built.profile_hash, fingerprint);
    assert.equal(resolvedHash, fingerprint);
    assert.equal(built.profile_hash, resolvedHash);

    // Turn 1 — model returns available
    const turn1 = applyUnderstandingModelToState(
      baseUnderstanding({
        session_id: "s_cross_ppi",
        personal_pattern_insight: { status: "none", insights: [] },
      }),
      null,
      modelOutput({
        status: "available",
        insights: [
          {
            text: "从你的个人特征来看，换工作前值得先核对新环境是否长期高压。",
            source_fields: ["strength", "day_master", "da_yun.0.gan_zhi"],
            traditional_basis: "日主偏弱",
          },
        ],
      }),
      {
        profile_hash: built.profile_hash,
        decision_question_current: "是否应该换工作",
        profile: built,
      },
    );
    assert.equal(turn1.understanding.personal_pattern_insight.status, "available");
    assert.equal(
      turn1.understanding.personal_pattern_insight.profile_hash,
      fingerprint,
    );

    // Persist onto session, then rebuild evaluate seed (model returns none)
    session = {
      ...bound,
      decision_understanding: turn1.understanding,
    };
    const retained = evaluatePersonalPatternInsight(session);
    assert.equal(retained.status, "available");
    assert.equal(retained.profile_hash, fingerprint);
    assert.match(retained.insights[0]!.text, /换工作前值得先核对/);

    const turn2 = applyUnderstandingModelToState(
      {
        ...turn1.understanding,
        personal_pattern_insight: retained,
      },
      null,
      modelOutput({ status: "none", insights: [] }),
      {
        profile_hash: resolveQaPpiProfileHash(session, nowIso),
        decision_question_current: "是否应该换工作",
        profile: buildPersonalProfileContext(session, nowIso),
      },
    );
    assert.equal(turn2.understanding.personal_pattern_insight.status, "available");
    assert.equal(
      turn2.understanding.personal_pattern_insight.profile_hash,
      fingerprint,
    );
    assert.match(
      turn2.understanding.personal_pattern_insight.insights[0]!.text,
      /换工作前值得先核对/,
    );

    // Chart change → hash changes → old PPI must not retain
    const changedStructured = {
      ...structured,
      day_master: "甲",
      pattern: "食伤透干",
    };
    const changedFp = qaPpiChartFingerprint({
      structured: changedStructured as PersonalProfileContext["structured"],
      ziwei_closed_set: ziweiClosed,
    });
    assert.notEqual(changedFp, fingerprint);
    const sessionChartChanged = {
      ...session,
      matrix_payload: {
        ...session.matrix_payload!,
        structured: changedStructured,
      },
      personal_analysis_profile: {
        ...session.personal_analysis_profile!,
        profile_hash: changedFp,
        bazi_day_master: "甲",
        bazi_pattern: "食伤透干",
      },
      decision_understanding: turn2.understanding,
    } as POJUSessionState;
    const afterChartChange = evaluatePersonalPatternInsight(sessionChartChanged);
    assert.equal(afterChartChange.status, "none");
    assert.equal(afterChartChange.insights.length, 0);

    // Decision goal change → old PPI must not retain
    const sessionGoalChanged = {
      ...session,
      decision_context: {
        ...session.decision_context!,
        definition: {
          ...session.decision_context!.definition!,
          decision_question: "这段关系是否该继续",
        },
      },
      decision_blueprint: {
        ...session.decision_blueprint!,
        decision_question: "这段关系是否该继续",
      },
      decision_understanding: turn2.understanding,
    } as POJUSessionState;
    const afterGoalChange = evaluatePersonalPatternInsight(sessionGoalChanged);
    assert.equal(afterGoalChange.status, "none");
    assert.equal(afterGoalChange.insights.length, 0);
  }

  // Fallback Ziwei: existing BaZi binding without ziwei, birth present on session
  {
    const bindAt = "2026-12-01T08:00:00.000Z";
    const turnA = "2026-12-06T12:00:00.000Z";
    const turnB = "2026-12-07T18:30:00.000Z"; // different wall clock / UTC day
    const birthA: BirthInfo = {
      year: 2000,
      month: 8,
      day: 16,
      hour: 4,
      minute: 30,
      hour_period: "yin",
      gender: "F",
      timezone: "Asia/Shanghai",
    };
    const structured = {
      four_pillars: { year: "庚辰", month: "甲申", day: "乙未", hour: "戊寅" },
      pillars_detail: { day: { stem: "乙", branch: "未" } },
      day_master: "乙",
      strength: { level: "weak" },
      pattern: "正官格",
      yong_shen: "水",
      xi_shen: ["金"],
      da_yun: [{ gan_zhi: "乙酉", start_age: 6 }],
      bazi_enrichment: { note: "enrichment_present" },
    };
    const baziOnlyFp = qaPpiChartFingerprint({
      structured: structured as PersonalProfileContext["structured"],
      ziwei_closed_set: null,
    });
    assert.ok(baziOnlyFp);

    let session = {
      session_id: "s_fallback_ziwei",
      created_at: bindAt,
      original_question: "是否应该换工作",
      locked_output_locale: "zh",
      messages: [],
      birth_submitted_in_session: true,
      matrix_payload: {
        profile_id: "prof_fallback",
        structured,
        user_profile: { id: "prof_fallback", birth: birthA },
      },
      personal_analysis_profile: {
        profile_id: "prof_fallback",
        profile_version: "poju-qa-profile-v1",
        // Existing usable BaZi binding intentionally omits Ziwei.
        profile_hash: baziOnlyFp,
        source: "matrix_payload",
        calculated_at: bindAt,
        bazi_engine: "shunshi-bazi-core",
        ziwei_engine: null,
        data_availability: { bazi: "available", ziwei: "missing" },
        birth_present: true,
        bazi_day_master: "乙",
        bazi_strength: "weak",
        bazi_pattern: "正官格",
        ziwei_closed_set: null,
      },
      decision_context: {
        context_id: "c_fallback",
        version: 1,
        status: "draft",
        content_hash: "h_fallback",
        created_at: bindAt,
        updated_at: bindAt,
        definition: {
          concrete_event: null,
          stakes: null,
          desired_outcome: null,
          decision_question: "是否应该换工作",
          goal_priorities: [],
          unacceptable_outcomes: [],
        },
        reality_facts: [],
        constraints: [],
        hypotheses: [],
        conflicts: [],
        dirs: [],
      },
      decision_blueprint: {
        blueprint_id: "bp_fallback",
        blueprint_version: 1,
        ddr_version: "1",
        dir_catalog_version: "1",
        session_id: "s_fallback_ziwei",
        context_id: "c_fallback",
        decision_question: "是否应该换工作",
        definition_snapshot: {
          concrete_event: null,
          stakes: null,
          desired_outcome: null,
          decision_question: "是否应该换工作",
          goal_priorities: [],
          unacceptable_outcomes: [],
        },
        directions: [],
        dir_ids: ["DIR-A"],
        scope_locked: true,
        question_budget: { soft: 8, hard: 20, depth_per_direction: 2 },
        created_at: bindAt,
        updated_at: bindAt,
      },
      decision_understanding: undefined,
      dc_freeze_receipts: [],
      dc_profile_receipts: [],
      personal_analysis_records: [],
    } as unknown as POJUSessionState;

    const builtA = buildPersonalProfileContext(session, turnA);
    assert.ok(
      builtA.ziwei_closed_set?.trim(),
      "fallback must surface Ziwei to the model when birth exists",
    );
    assert.notEqual(
      builtA.profile_hash,
      baziOnlyFp,
      "fingerprint must include fallback Ziwei, not BaZi-only binding hash",
    );
    assert.equal(builtA.profile_hash, resolveQaPpiProfileHash(session, turnA));
    assert.equal(
      builtA.profile_hash,
      resolveEffectiveQaChartModules(session, turnA).profile_hash,
    );

    // Next turn with different wall-clock still matches (stable asOf via calculated_at)
    const builtB = buildPersonalProfileContext(session, turnB);
    assert.equal(builtB.ziwei_closed_set, builtA.ziwei_closed_set);
    assert.equal(builtB.profile_hash, builtA.profile_hash);
    assert.equal(resolveQaPpiProfileHash(session, turnB), builtA.profile_hash);

    const turn1 = applyUnderstandingModelToState(
      baseUnderstanding({
        session_id: "s_fallback_ziwei",
        personal_pattern_insight: { status: "none", insights: [] },
      }),
      null,
      modelOutput({
        status: "available",
        insights: [
          {
            text: "从你的个人结构来看，换工作前值得留意对外压力是否过重。",
            source_fields: ["ziwei_closed_set", "day_master"],
            traditional_basis: "官禄宫参考",
          },
        ],
      }),
      {
        profile_hash: builtA.profile_hash,
        decision_question_current: "是否应该换工作",
        profile: builtA,
      },
    );
    assert.equal(turn1.understanding.personal_pattern_insight.status, "available");
    assert.equal(
      turn1.understanding.personal_pattern_insight.profile_hash,
      builtA.profile_hash,
    );

    session = {
      ...session,
      decision_understanding: turn1.understanding,
    };
    const retained = evaluatePersonalPatternInsight(session);
    assert.equal(retained.status, "available");
    assert.equal(retained.profile_hash, builtA.profile_hash);

    const turn2 = applyUnderstandingModelToState(
      {
        ...turn1.understanding,
        personal_pattern_insight: retained,
      },
      null,
      modelOutput({ status: "none", insights: [] }),
      {
        profile_hash: resolveQaPpiProfileHash(session, turnB),
        decision_question_current: "是否应该换工作",
        profile: buildPersonalProfileContext(session, turnB),
      },
    );
    assert.equal(turn2.understanding.personal_pattern_insight.status, "available");
    assert.match(
      turn2.understanding.personal_pattern_insight.insights[0]!.text,
      /对外压力/,
    );

    // Fallback Ziwei content change (different birth) → old PPI must invalidate
    const birthB: BirthInfo = {
      ...birthA,
      year: 1990,
      month: 5,
      day: 12,
      hour: 10,
      minute: 0,
      hour_period: "si",
      gender: "M",
    };
    const sessionBirthChanged = {
      ...session,
      matrix_payload: {
        ...session.matrix_payload!,
        user_profile: { id: "prof_fallback", birth: birthB },
      },
      decision_understanding: turn2.understanding,
    } as POJUSessionState;
    const builtChanged = buildPersonalProfileContext(sessionBirthChanged, turnB);
    assert.ok(builtChanged.ziwei_closed_set?.trim());
    assert.notEqual(builtChanged.ziwei_closed_set, builtA.ziwei_closed_set);
    assert.notEqual(builtChanged.profile_hash, builtA.profile_hash);
    const afterZiweiChange = evaluatePersonalPatternInsight(sessionBirthChanged);
    assert.equal(afterZiweiChange.status, "none");
    assert.equal(afterZiweiChange.insights.length, 0);
  }

  console.log("ok: full profile USER JSON + PPI lifecycle");
}

main();
