/**
 * DI21-G-R1 — ask authorization rejected: Session plan cleanup + Understanding keep.
 *
 *   pnpm exec tsx scripts/test-di21-g-r1-ask-auth-session.ts
 */
import assert from "node:assert/strict";
import {
  buildAskAuthorizationRejectedResult,
  makePrimaryPartialSubstatus,
} from "../lib/poju/decision-intake/invalidate-unauthorized-ask-plan";
import { resolveEffectiveAskPlan } from "../lib/poju/decision-intake/resolve-effective-ask-plan";
import type {
  AdaptiveQuestionPlan,
  AdaptiveTurnResult,
  UnderstandingState,
} from "../lib/poju/decision-intake/types";
import type { POJUSessionState } from "../lib/poju/types";

const REJECTED_CANDIDATE_PARTIAL = makePrimaryPartialSubstatus({
  model: "model_success",
  natural_response: "validated",
  understanding: "validated",
  question_preferences: "valid",
  post_dc_candidate_validation: "rejected",
  formal_ask: "rejected",
});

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

const NOW = "2026-12-08T19:00:00.000Z";
const NATURAL =
  "你同时在意收入稳定与工作适配，这里需要先把可选路径与硬约束分开看清。";
const NARRATIVE =
  "用户在比较收入稳定与工作适配；尚缺可选路径与硬约束的核实信息。";

function plan(id: string, text: string): AdaptiveQuestionPlan {
  return {
    plan_id: id,
    candidate_id: "cand_a",
    direction_id: "dir_main",
    ddr_ids: ["ddr_1"],
    dir_ids: ["DIR-OPT-ON-TABLE"],
    fact_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
    missing_info: "options",
    decision_value: "high",
    ask_now_reason: "gap",
    expected_info: "有哪些真实可选方案",
    depth: 1,
    budget_cost: 1,
    remaining_hard_budget: 8,
    gate_class: "P0",
    scope_boundary: "collecting",
    rationale: "test",
    question_text: text,
    built_at: NOW,
    scoring_path: "test",
  };
}

function understanding(
  patch: Partial<UnderstandingState> = {},
): UnderstandingState {
  return {
    understanding_id: "u1",
    session_id: "s1",
    context_id: "c1",
    context_version: 1,
    built_at: NOW,
    current_understanding: {
      summary: "summary",
      decision_target: "target",
      known_constraints: [],
      open_options: [],
      key_uncertainties: [],
      tradeoff_hypotheses: [],
    },
    current_understanding_narrative: "旧叙事，应被 Primary 更新覆盖。",
    need_to_understand: { items: [] },
    personal_pattern_insight: {
      available: false,
      status: "unavailable",
      items: [],
    },
    next_question_plan: null,
    readiness: {
      verdict: "continue",
      can_ask: true,
      reasons: [],
    },
    budget: {
      soft_budget_limit: 12,
      hard_budget_limit: 16,
      session_asked_count: 1,
      review_cycle: 0,
      cycle_base_asked: 0,
      remaining_hard_budget: 8,
      depth_by_dir: {},
    },
    last_answer_event_id: null,
    last_sent_question: null,
    ...patch,
  } as UnderstandingState;
}

function main() {
  console.log("DI21-G-R1 ask-auth session cleanup");

  const rejected = plan(
    "plan_rejected_r1",
    "关于「是否换工作」——有哪些真实可选方案？",
  );
  const otherPending = plan(
    "plan_pending_other",
    "请明确选择其中一项：A / B / C",
  );

  check("A: reject clears matching Session plans; keeps natural + understanding", () => {
    const oldU = understanding({
      next_question_plan: rejected,
      current_understanding_narrative: "旧叙事",
    });
    const updatedU = understanding({
      next_question_plan: rejected,
      current_understanding_narrative: NARRATIVE,
    });
    const session = {
      session_id: "s_r1",
      messages: [],
      created_at: NOW,
      last_interaction_at: NOW,
      expires_at: NOW,
      decision_understanding: oldU,
      adaptive_ask_plan: rejected,
    } as POJUSessionState;

    const base: AdaptiveTurnResult = {
      session,
      outcome: "planned",
      answer_event: null,
      understanding: oldU,
      plan: rejected,
      authorized_question: rejected.question_text,
    };

    const out = buildAskAuthorizationRejectedResult({
      base,
      session,
      understanding: updatedU,
      rejected_plan: rejected,
      model_response_text: NATURAL,
      suggested_replies: [],
      ask_error: "ask_authorization_rejected:illegal_candidate",
      primary_partial: REJECTED_CANDIDATE_PARTIAL,
    });

    assert.equal(out.outcome, "ask_authorization_rejected");
    assert.equal(out.plan, null);
    assert.equal(out.authorized_question, null);
    assert.equal(out.model_response_text, NATURAL);
    assert.equal(
      out.understanding?.current_understanding_narrative,
      NARRATIVE,
    );
    assert.equal(out.session.adaptive_ask_plan, null);
    assert.equal(out.session.decision_understanding?.next_question_plan, null);
    assert.equal(
      out.session.decision_understanding?.current_understanding_narrative,
      NARRATIVE,
    );
    assert.equal(out.primary_partial?.formal_ask, "rejected");
    assert.equal(out.primary_partial?.natural_response, "validated");
    assert.equal(out.primary_partial?.understanding, "validated");
    assert.equal(out.primary_partial?.question_preferences, "valid");
    assert.equal(out.primary_partial?.post_dc_candidate_validation, "rejected");
  });

  check("B: next turn resolveEffectiveAskPlan cannot revive rejected plan", () => {
    const updatedU = understanding({
      next_question_plan: rejected,
      current_understanding_narrative: NARRATIVE,
      readiness: { verdict: "continue", can_ask: true, reasons: [] },
    });
    const session = {
      session_id: "s_r1b",
      messages: [],
      created_at: NOW,
      last_interaction_at: NOW,
      expires_at: NOW,
      decision_understanding: updatedU,
      adaptive_ask_plan: rejected,
    } as POJUSessionState;

    const rejectedOut = buildAskAuthorizationRejectedResult({
      base: {
        session,
        outcome: "planned",
        answer_event: null,
        understanding: updatedU,
        plan: rejected,
        authorized_question: rejected.question_text,
      },
      session,
      understanding: updatedU,
      rejected_plan: rejected,
      model_response_text: NATURAL,
      ask_error: "ask_authorization_rejected:illegal_candidate",
      primary_partial: REJECTED_CANDIDATE_PARTIAL,
    });

    const effective = resolveEffectiveAskPlan({
      turn_plan: null,
      session: rejectedOut.session,
    });
    assert.equal(effective, null);
  });

  check("C: different pending plan_id is not cleared", () => {
    const updatedU = understanding({
      next_question_plan: otherPending,
      current_understanding_narrative: NARRATIVE,
    });
    const session = {
      session_id: "s_r1c",
      messages: [],
      created_at: NOW,
      last_interaction_at: NOW,
      expires_at: NOW,
      decision_understanding: updatedU,
      adaptive_ask_plan: otherPending,
    } as POJUSessionState;

    const out = buildAskAuthorizationRejectedResult({
      base: {
        session,
        outcome: "planned",
        answer_event: null,
        understanding: updatedU,
        plan: rejected,
        authorized_question: null,
      },
      session,
      understanding: updatedU,
      rejected_plan: rejected,
      model_response_text: NATURAL,
      ask_error: "ask_authorization_rejected:illegal_candidate",
      primary_partial: REJECTED_CANDIDATE_PARTIAL,
    });

    assert.equal(out.session.adaptive_ask_plan?.plan_id, otherPending.plan_id);
    assert.equal(
      out.session.decision_understanding?.next_question_plan?.plan_id,
      otherPending.plan_id,
    );
  });

  check("D: understanding update is not rolled back to pre-Primary", () => {
    const oldU = understanding({
      current_understanding_narrative: "调用前旧叙事",
      next_question_plan: rejected,
    });
    const newU = understanding({
      current_understanding_narrative: NARRATIVE,
      next_question_plan: rejected,
    });
    const session = {
      session_id: "s_r1d",
      messages: [],
      created_at: NOW,
      last_interaction_at: NOW,
      expires_at: NOW,
      decision_understanding: oldU,
      adaptive_ask_plan: rejected,
    } as POJUSessionState;

    const out = buildAskAuthorizationRejectedResult({
      base: {
        session,
        outcome: "planned",
        answer_event: null,
        understanding: oldU,
        plan: rejected,
        authorized_question: null,
      },
      session,
      understanding: newU,
      rejected_plan: rejected,
      model_response_text: NATURAL,
      ask_error: "ask_authorization_rejected:scope_budget_reject:x",
      primary_partial: REJECTED_CANDIDATE_PARTIAL,
    });

    assert.equal(
      out.understanding?.current_understanding_narrative,
      NARRATIVE,
    );
    assert.notEqual(
      out.understanding?.current_understanding_narrative,
      "调用前旧叙事",
    );
  });

  console.log(
    `\nDI21-G-R1 ask-auth session done: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
}

main();
