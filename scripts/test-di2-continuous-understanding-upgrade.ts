/**
 * Directed tests for continuous context + progress v2 + understood_labels merge.
 */
import assert from "node:assert/strict";
import { assembleConversationContextForUnderstanding } from "../lib/poju/decision-intake/conversation-context-assembly";
import { computeReadinessProgress } from "../lib/poju/decision-intake/understanding-state";
import { applyUnderstandingModelToState } from "../lib/poju/decision-intake/understanding-response-model";
import { projectDecisionUnderstandingBox } from "../lib/poju/decision-intake/ui-projection";
import type { POJUSessionState } from "../lib/poju/types";
import type { DecisionBlueprint, UnderstandingState } from "../lib/poju/decision-intake/types";
import type { DecisionContext } from "../lib/poju/decision-context/types";

function makeMessages(n: number) {
  const msgs = [];
  for (let i = 0; i < n; i++) {
    msgs.push({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `turn-${i} ` + "内容".repeat(300),
      timestamp: `2026-11-22T12:00:${String(i).padStart(2, "0")}.000Z`,
      client_id: `cid_${i}`,
    });
  }
  return msgs;
}

console.log("C1 continuous history keeps more than last 12 turns");
{
  const session = {
    session_id: "s1",
    original_question: "原始决策问题：两项目择一",
    messages: makeMessages(20),
    decision_context: { context_id: "c1", version: 3 },
    decision_understanding: { understanding_id: "u1" },
  } as unknown as POJUSessionState;
  const assembled = assembleConversationContextForUnderstanding({ session });
  assert.equal(assembled.diagnostics.message_total, 20);
  assert.equal(assembled.history.length, 20);
  // Default budget keeps full text (no fixed 500-char truncate).
  assert.ok(assembled.history.some((t) => t.content.length > 500));
  assert.equal(assembled.history.every((t) => t.compressed === false), true);
  assert.equal(assembled.original_decision_question.includes("两项目择一"), true);
  assert.equal(assembled.diagnostics.session_revision_hint.context_version, 3);
  // No hard slice(-12): first turn still present.
  assert.equal(assembled.history[0]?.turn_id, "cid_0");
  assert.equal(assembled.history[19]?.turn_id, "cid_19");
}

console.log("C2 budget compresses without dropping latest turn");
{
  const long = "X".repeat(8000);
  const session = {
    session_id: "s2",
    original_question: "Q",
    messages: Array.from({ length: 10 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: long,
      client_id: `long_${i}`,
      timestamp: `2026-11-22T13:00:${String(i).padStart(2, "0")}.000Z`,
    })),
    decision_context: { context_id: "c2", version: 1 },
  } as unknown as POJUSessionState;
  const assembled = assembleConversationContextForUnderstanding({
    session,
    budget_chars: 12_000,
  });
  assert.equal(assembled.history.length, 10);
  assert.ok(assembled.diagnostics.compressed_turn_count > 0);
  assert.equal(assembled.history[9]?.turn_id, "long_9");
  assert.ok(assembled.diagnostics.emitted_char_estimate <= 12_000 + 2000);
}

console.log("P1 collection progress: unanswered roles stay 0%; sufficiency does not inflate percent");
{
  const dc = {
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
  } as unknown as DecisionContext;
  const blueprint = {
    blueprint_version: 1,
    directions: [{ direction_id: "D1", priority: "P0", dir_ids: ["DIR_A"] }],
    dir_ids: ["DIR_A"],
  } as unknown as DecisionBlueprint;
  const progress = computeReadinessProgress({
    dc,
    blueprint,
    sufficiency: { verdict: "sufficient", canStop: true, reasons: [] } as never,
  });
  assert.equal(progress.basis, "active_required_dir_roles");
  assert.equal(progress.percent, 0);
  assert.equal(progress.complete, false);
  assert.equal(progress.total_count, 1);
  assert.equal(progress.collected_count, 0);
  assert.equal(progress.substantive_coverage_started, true);
}

console.log("P2 user answers + n_a + known roles all count once");
{
  const dc = {
    context_id: "c",
    version: 2,
    dirs: [
      {
        dir_id: "DIR_A",
        need: "a",
        current_state: "unknown",
        id_lifecycle: "active",
        required_fact_roles: ["r1"],
        partial_satisfaction: true,
      },
      {
        dir_id: "DIR_B",
        need: "b",
        current_state: "n_a",
        id_lifecycle: "active",
        required_fact_roles: ["r2"],
      },
      {
        dir_id: "DIR_C",
        need: "c",
        current_state: "known",
        id_lifecycle: "active",
        required_fact_roles: ["r3"],
      },
    ],
    reality_facts: [
      {
        fact_id: "f1",
        statement: "用户已表达",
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
  } as unknown as DecisionContext;
  const blueprint = {
    blueprint_version: 2,
    directions: [
      {
        direction_id: "D1",
        priority: "P0",
        dir_ids: ["DIR_A", "DIR_B", "DIR_C"],
      },
    ],
    dir_ids: ["DIR_A", "DIR_B", "DIR_C"],
  } as unknown as DecisionBlueprint;
  const progress = computeReadinessProgress({
    dc,
    blueprint,
    sufficiency: { verdict: "insufficient", canStop: false, reasons: [] } as never,
  });
  assert.equal(progress.total_count, 3);
  assert.equal(progress.collected_count, 3);
  assert.equal(progress.percent, 100);
  assert.equal(progress.complete, true);
}

console.log("U1 understood_labels with valid fact_ids are not silently dropped");
{
  const understanding = {
    understanding_id: "u",
    session_id: "s",
    context_id: "c",
    context_version: 1,
    blueprint_version: 1,
    built_at: new Date().toISOString(),
    current_understanding: {
      summary: "old",
      decision_question: "Q",
      confirmed_briefs: [],
      unconfirmed_briefs: [],
      analysis_briefs: [],
      conflict_briefs: [],
      confidence: "low",
    },
    understood: { items: [] },
    need_to_understand: { items: [] },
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
    last_answer_event_id: null,
    last_sent_question: null,
  } as UnderstandingState;
  const session = {
    decision_context: {
      reality_facts: [
        {
          fact_id: "fact_open_1",
          statement: "小SaaS咨询",
          related_dir_ids: ["DIR-BIZ-MODEL"],
          fact_roles: ["option"],
          status: "unverified",
          verification_level: "user_asserted",
          user_confirmed: false,
          source_turn_id: "turn1",
        },
        {
          fact_id: "fact_open_2",
          statement: "AI原生组织平台",
          related_dir_ids: ["DIR-BIZ-MODEL"],
          fact_roles: ["option"],
          status: "unverified",
          verification_level: "user_asserted",
          user_confirmed: false,
          source_turn_id: "turn1",
        },
      ],
    },
  } as unknown as POJUSessionState;
  // Seed existing understood rows — overlay merges labels onto matching items only.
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
  void session;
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
