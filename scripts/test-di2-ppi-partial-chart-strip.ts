/**
 * Partial chart availability must not strip usable-module PPI.
 *
 *   pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di2-ppi-partial-chart-strip.ts
 */
import assert from "node:assert/strict";
import {
  buildPersonalProfileContext,
  hasUsableLocalChartModule,
} from "../lib/poju/decision-intake/personal-profile-context";
import { generateDecisionUnderstandingTurn } from "../lib/poju/decision-intake/understanding-response-model";
import { evaluatePersonalPatternInsight } from "../lib/poju/decision-intake/understanding-state";
import { evaluateQaPersonalPatternInsight } from "../lib/poju/decision-intake/personal-analysis-profile";
import type { UnderstandingState } from "../lib/poju/decision-intake/types";
import type { POJUSessionState } from "../lib/poju/types";

function baseUnderstanding(): UnderstandingState {
  return {
    understanding_id: "u",
    session_id: "s",
    context_id: "c",
    context_version: 1,
    blueprint_version: 1,
    built_at: "t0",
    current_understanding: {
      summary: "s",
      decision_question: "是否换工作",
      confirmed_briefs: [],
      unconfirmed_briefs: [],
      analysis_briefs: [],
      conflict_briefs: [],
      confidence: "low",
    },
    understood: { items: [] },
    need_to_understand: { items: [] },
    answered_pending_confirmation: { items: [] },
    personal_pattern_insight: { status: "none", insights: [] },
    next_question_plan: null,
    readiness: { verdict: "continue", can_ask: true, reasons: [] },
    budget: {
      soft_budget_limit: 6,
      hard_budget_limit: 10,
      session_asked_count: 0,
      review_cycle: 1,
      cycle_base_asked: 0,
      remaining_hard_budget: 10,
      depth_by_dir: {},
    },
    last_sent_question: null,
  } as UnderstandingState;
}

function sessionWithMatrix(matrix: unknown): POJUSessionState {
  return {
    session_id: "s_partial",
    original_question: "是否换工作",
    locked_output_locale: "zh",
    messages: [],
    matrix_payload: matrix,
    birth_submitted_in_session: true,
    decision_context: {
      context_id: "c",
      version: 1,
      status: "draft",
      content_hash: "h",
      created_at: "t0",
      updated_at: "t0",
      definition: {
        concrete_event: null,
        stakes: null,
        desired_outcome: null,
        decision_question: "是否换工作",
        goal_priorities: [],
        unacceptable_outcomes: [],
      },
      reality_facts: [],
      constraints: [],
      hypotheses: [],
      conflicts: [],
      dirs: [],
    },
  } as unknown as POJUSessionState;
}

async function main() {
  // Code no longer pre-generates Q&A PPI text.
  {
    const session = sessionWithMatrix({
      profile_id: "p1",
      structured: {
        day_master: "戊",
        strength: { level: "weak" },
        pattern: "印弱",
        four_pillars: { year: "甲子", month: "丙寅", day: "戊午", hour: "壬子" },
      },
      user_profile: {
        birth: { year: 1990, month: 5, day: 12, hour: 10, minute: 0, gender: "male" },
      },
    });
    const qa = evaluateQaPersonalPatternInsight(session);
    assert.equal(qa.insights.length, 0);
    assert.ok(qa.status === "none" || qa.status === "unavailable");
    const seeded = evaluatePersonalPatternInsight(session);
    assert.notEqual(seeded.status, "available");
    assert.equal(seeded.insights.length, 0);
  }

  // BaZi incomplete + Ziwei present via real buildPersonalProfileContext path
  {
    const session = sessionWithMatrix({
      profile_id: "p_ziwei",
      // Incomplete BaZi: birth present but structured lacks day_master / pillars.
      structured: { note: "partial" },
      user_profile: {
        birth: { year: 1990, month: 5, day: 12, hour: 10, minute: 0, gender: "male" },
      },
    });
    const profile = buildPersonalProfileContext(session, "2026-12-06T00:00:00.000Z");
    // Birth + incomplete BaZi → personalization_incomplete may be true.
    // Ziwei from birth should still be usable when iztro succeeds.
    if (profile.ziwei_closed_set?.trim()) {
      assert.equal(hasUsableLocalChartModule(profile), true);
      const result = await generateDecisionUnderstandingTurn({
        session,
        understanding: baseUnderstanding(),
        plan: null,
        legal_candidate_ids: ["c0"],
        legal_candidates: [
          {
            candidate_id: "c0",
            direction_id: "d0",
            dir_ids: ["DIR-A"],
            missing_info: "m",
            decision_value: "d",
            expected_info: "e",
            template_question: "q",
          },
        ],
        locale: "zh",
        user_statement: "换工作吗",
        testHook: async () =>
          ({
            current_understanding_narrative: "本轮理解摘要覆盖权衡与缺口。",
            understood_labels: [],
            need_to_understand: [],
            personal_pattern_insight: {
              status: "available",
              insights: [
                {
                  text: "从你的个人结构来看，换工作前值得留意对外压力是否过重。",
                  source_fields: ["ziwei_closed_set"],
                  traditional_basis: "官禄宫参考",
                },
              ],
            },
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
            report_coverage_assessment: {
              missing_required_sections: [],
              notes: "",
            },
            current_intake_layer: null,
            next_question: {
              selected_candidate_id: "c0",
              question_text: "你现在最想先弄清哪一点？",
              rationale: "x",
            },
            suggested_replies: [],
            response_text:
              "这段回复足够长，用来说明在局部命理资料可用时，程序不应因为八字不完整就删除紫微分析。",
          }) as never,
      });
      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.output.personal_pattern_insight.status, "available");
        assert.equal(result.output.personal_pattern_insight.insights.length, 1);
      }
    } else {
      // Environment without ziwei computation: still assert incomplete BaZi alone
      // does not invent usable modules.
      assert.equal(hasUsableLocalChartModule(profile), false);
      console.log("note: ziwei unavailable in this environment; strip-all path covered below");
    }
  }

  // Both modules missing → strip PPI
  {
    const session = sessionWithMatrix({
      profile_id: null,
      structured: null,
      user_profile: {},
    });
    session.birth_submitted_in_session = false;
    const profile = buildPersonalProfileContext(session, "2026-12-06T00:00:00.000Z");
    assert.equal(hasUsableLocalChartModule(profile), false);
    const result = await generateDecisionUnderstandingTurn({
      session,
      understanding: baseUnderstanding(),
      plan: null,
      legal_candidate_ids: [],
      legal_candidates: [],
      locale: "zh",
      user_statement: "换工作吗",
      testHook: async () =>
        ({
          current_understanding_narrative: "本轮理解摘要覆盖权衡与缺口。",
          understood_labels: [],
          need_to_understand: [],
          personal_pattern_insight: {
            status: "available",
            insights: [
              {
                text: "从你的个人结构来看，这不该被保留。",
                source_fields: ["day_master"],
                traditional_basis: "x",
              },
            ],
          },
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
            selected_candidate_id: null,
            question_text: null,
            rationale: "",
          },
          suggested_replies: [],
          response_text:
            "这段回复足够长，用来验证当本地命理模块全部缺失时，程序会清除模型 PPI。",
        }) as never,
    });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.output.personal_pattern_insight.status, "unavailable");
      assert.equal(result.output.personal_pattern_insight.insights.length, 0);
    }
  }

  console.log("ok: partial chart PPI strip + no code-pregenerated Q&A PPI");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
