/**
 * Continuous history integrity (final USER JSON) + collection progress edges.
 *
 *   pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di2-continuous-understanding-upgrade.ts
 */
import assert from "node:assert/strict";
import { buildUnderstandingUserPayload } from "../lib/poju/decision-intake/understanding-context-payload";
import { computeReadinessProgress } from "../lib/poju/decision-intake/understanding-state";
import { applyUnderstandingModelToState } from "../lib/poju/decision-intake/understanding-response-model";
import { projectDecisionUnderstandingBox } from "../lib/poju/decision-intake/ui-projection";
import type { PersonalProfileContext } from "../lib/poju/decision-intake/personal-profile-context";
import type { POJUSessionState } from "../lib/poju/types";
import type { DecisionBlueprint, UnderstandingState } from "../lib/poju/decision-intake/types";
import type { DecisionContext } from "../lib/poju/decision-context/types";

function emptyProfile(): PersonalProfileContext {
  return {
    profile_id: null,
    profile_hash: null,
    calculated_at: null,
    data_availability: { bazi: "missing", ziwei: "missing" },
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
    personalization_incomplete: false,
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

function baseUnderstanding(): UnderstandingState {
  return {
    understanding_id: "u",
    session_id: "s",
    context_id: "c",
    context_version: 1,
    blueprint_version: 1,
    built_at: new Date().toISOString(),
    current_understanding: {
      summary: "s",
      decision_question: "两项目择一",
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

console.log("C1 final USER JSON keeps full multi-turn history (no compression)");
{
  const longUser = "用户补充细节：".repeat(80); // >500 chars
  const longAssistant = "助手完整回应：".repeat(80); // >500 chars
  assert.ok(longUser.length > 500);
  assert.ok(longAssistant.length > 500);
  const messages = [];
  for (let i = 0; i < 16; i++) {
    messages.push({
      role: i % 2 === 0 ? "user" : "assistant",
      content: i % 2 === 0 ? `${longUser}-turn-${i}` : `${longAssistant}-turn-${i}`,
      timestamp: `2026-11-22T12:00:${String(i).padStart(2, "0")}.000Z`,
      client_id: `cid_${i}`,
    });
  }
  const session = {
    session_id: "s1",
    original_question: "原始决策问题：两项目择一",
    messages,
    decision_context: {
      context_id: "c1",
      version: 3,
      status: "draft",
      content_hash: "h",
      created_at: "t0",
      updated_at: "t0",
      definition: {
        concrete_event: null,
        stakes: null,
        desired_outcome: null,
        decision_question: "两项目择一",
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
      blueprint_id: "bp",
      blueprint_version: 1,
      ddr_version: "1",
      dir_catalog_version: "1",
      session_id: "s1",
      context_id: "c1",
      decision_question: "两项目择一",
      definition_snapshot: {
        concrete_event: null,
        stakes: null,
        desired_outcome: null,
        decision_question: "两项目择一",
        goal_priorities: [],
        unacceptable_outcomes: [],
      },
      directions: [],
      dir_ids: ["DIR_A"],
      scope_locked: true,
      question_budget: { soft: 8, hard: 20, depth_per_direction: 2 },
      created_at: "t0",
      updated_at: "t0",
    },
  } as unknown as POJUSessionState;

  const built = buildUnderstandingUserPayload({
    locale: "zh",
    init_only: false,
    user_statement: "本轮补充",
    understanding: baseUnderstanding(),
    legal_candidates: [],
    profile: emptyProfile(),
    session,
    readiness_can_ask: true,
    source_turn_id: null,
  });
  const parsed = JSON.parse(built.text) as {
    conversation_history: Array<{ content: string; turn_id: string | null }>;
  };
  assert.equal(parsed.conversation_history.length, 16);
  assert.equal(parsed.conversation_history[0]?.turn_id, "cid_0");
  assert.equal(parsed.conversation_history[15]?.turn_id, "cid_15");
  assert.ok(parsed.conversation_history[0]!.content.length > 500);
  assert.ok(parsed.conversation_history[1]!.content.length > 500);
  assert.match(parsed.conversation_history[0]!.content, /-turn-0$/);
  assert.doesNotMatch(built.text, /budget_chars|compressed_turn|…\(truncated\)/);
}

console.log("P1 empty Blueprint scope hides progress (no all-DIR fallback)");
{
  const progress = computeReadinessProgress({
    dc: {
      context_id: "c",
      version: 1,
      dirs: [
        {
          dir_id: "DIR_A",
          need: "a",
          current_state: "unknown",
          id_lifecycle: "active",
          required_fact_roles: ["r1"],
        },
      ],
      reality_facts: [],
      constraints: [],
      conflicts: [],
    } as unknown as DecisionContext,
    blueprint: {
      blueprint_version: 1,
      directions: [],
      dir_ids: [],
    } as unknown as DecisionBlueprint,
    sufficiency: { verdict: "sufficient", canStop: true, reasons: [] } as never,
  });
  assert.equal(progress.total_count, 0);
  assert.equal(progress.substantive_coverage_started, false);
}

console.log("P2 unanswered required roles stay 0%; sufficiency does not inflate");
{
  const progress = computeReadinessProgress({
    dc: {
      context_id: "c",
      version: 1,
      dirs: [
        {
          dir_id: "DIR_A",
          need: "a",
          current_state: "unknown",
          id_lifecycle: "active",
          required_fact_roles: ["r1"],
        },
      ],
      reality_facts: [],
      constraints: [],
      conflicts: [],
    } as unknown as DecisionContext,
    blueprint: {
      blueprint_version: 1,
      directions: [{ direction_id: "D1", priority: "P0", dir_ids: ["DIR_A"] }],
      dir_ids: ["DIR_A"],
    } as unknown as DecisionBlueprint,
    sufficiency: { verdict: "sufficient", canStop: true, reasons: [] } as never,
  });
  assert.equal(progress.basis, "active_required_dir_roles");
  assert.equal(progress.percent, 0);
  assert.equal(progress.total_count, 1);
  assert.equal(progress.collected_count, 0);
}

console.log("P3 DIR without required roles is excluded even with unrelated facts");
{
  const progress = computeReadinessProgress({
    dc: {
      context_id: "c",
      version: 2,
      dirs: [
        {
          dir_id: "DIR_NO_ROLES",
          need: "x",
          current_state: "unknown",
          id_lifecycle: "active",
          required_fact_roles: [],
        },
        {
          dir_id: "DIR_A",
          need: "a",
          current_state: "unknown",
          id_lifecycle: "active",
          required_fact_roles: ["r1", "r2"],
        },
      ],
      reality_facts: [
        {
          fact_id: "f_noise",
          statement: "无关陈述",
          related_dir_ids: ["DIR_NO_ROLES"],
          fact_roles: ["noise"],
          status: "unverified",
          verification_level: "user_asserted",
          user_confirmed: false,
          source_turn_id: "t1",
        },
        {
          fact_id: "f1",
          statement: "半答",
          related_dir_ids: ["DIR_A"],
          fact_roles: ["r1"],
          status: "unverified",
          verification_level: "user_asserted",
          user_confirmed: false,
          source_turn_id: "t1",
        },
      ],
      constraints: [],
      conflicts: [],
    } as unknown as DecisionContext,
    blueprint: {
      blueprint_version: 2,
      directions: [
        {
          direction_id: "D1",
          priority: "P0",
          dir_ids: ["DIR_NO_ROLES", "DIR_A"],
        },
      ],
      dir_ids: ["DIR_NO_ROLES", "DIR_A"],
    } as unknown as DecisionBlueprint,
    sufficiency: { verdict: "insufficient", canStop: false, reasons: [] } as never,
  });
  assert.equal(progress.total_count, 2);
  assert.equal(progress.collected_count, 1);
  assert.equal(progress.percent, 50);
}

console.log("U1 understood_labels overlay keeps valid fact_ids");
{
  const understanding = baseUnderstanding();
  understanding.understood = {
    items: [
      {
        dir_id: "DIR-BIZ-MODEL",
        label: "方向一",
        fact_ids: ["fact_open_1"],
        status: "known",
        user_confirmed_any: false,
      },
      {
        dir_id: "DIR-BIZ-MODEL",
        label: "方向二",
        fact_ids: ["fact_open_2"],
        status: "known",
        user_confirmed_any: false,
      },
    ],
  };
  const applied = applyUnderstandingModelToState(
    understanding,
    null,
    {
      current_understanding_narrative: "用户在两个创业方向间选择。",
      understood_labels: [
        { label: "小SaaS咨询", fact_ids: ["fact_open_1"] },
        { label: "AI原生组织平台", fact_ids: ["fact_open_2"] },
        { label: "伪造", fact_ids: ["fact_missing"] },
      ],
      need_to_understand: [],
      personal_pattern_insight: { status: "none", insights: [] },
      problem_understanding_assessment: {
        statement: "s",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: false,
      },
      desired_outcome_assessment: {
        statement: "s",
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
      suggested_replies: [
        { label: "a", value: "回答A" },
        { label: "b", value: "回答B" },
        { label: "c", value: "回答C" },
      ],
      response_text: "先确认你的成功标准。",
    } as never,
  );
  assert.ok(applied.understanding.understood.items.length >= 2);
  assert.ok(
    applied.understanding.understood.items.some((i) => i.fact_ids.includes("fact_open_1")),
  );
  assert.ok(
    !applied.understanding.understood.items.some((i) => i.fact_ids.includes("fact_missing")),
  );
}

console.log("U2 UI projects asserted statuses from unified understanding");
{
  const session = {
    session_id: "s",
    messages: [],
    decision_context: {
      reality_facts: [
        {
          fact_id: "fact_open_x",
          statement: "创业失败过多次",
          related_dir_ids: [],
          fact_roles: ["past"],
          status: "unverified",
          verification_level: "user_asserted",
          user_confirmed: false,
          source_turn_id: "t",
        },
      ],
      dirs: [],
      conflicts: [],
      constraints: [],
      definition: { decision_question: "两项目择一" },
    },
    decision_understanding: {
      understanding_id: "u",
      current_understanding: {
        summary: "两项目择一且厌恶失败",
        decision_question: "两项目择一",
        confirmed_briefs: [],
        unconfirmed_briefs: [],
        analysis_briefs: [],
        conflict_briefs: [],
        confidence: "low",
      },
      understood: {
        items: [
          {
            dir_id: "",
            label: "创业失败过多次",
            fact_ids: ["fact_open_x"],
            status: "user_asserted",
            user_confirmed_any: false,
            canonical_requirement_id: "fact_open_x",
          },
        ],
      },
      need_to_understand: {
        items: [
          {
            kind: "dir_based",
            dir_id: "DIR-DESIRED-OUTCOME",
            ddr_ids: ["DDR_X"],
            direction_id: "DIRN",
            priority: "P0",
            why: "need outcome",
            missing_content: "期望达成的结果",
            may_affect_p5_ranking: true,
            gap_type: "unknown",
            must_continue: true,
          },
        ],
      },
      personal_pattern_insight: { status: "none", insights: [] },
      readiness: { verdict: "continue", can_ask: true, reasons: [] },
      readiness_progress: {
        percent: 25,
        complete: false,
        basis: "active_required_dir_roles",
        substantive_coverage_started: true,
        total_count: 4,
        collected_count: 1,
        components: {
          collected_count: 1,
          total_count: 4,
        },
      },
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
      next_question_plan: null,
    },
  } as unknown as POJUSessionState;
  const box = projectDecisionUnderstandingBox(session);
  assert.equal(box.progress_percent, 25);
  assert.ok(box.already_understood.some((i) => i.status === "asserted"));
  assert.ok(box.still_need.includes("期望达成的结果"));
}

console.log("ALL continuous understanding upgrade checks passed");
