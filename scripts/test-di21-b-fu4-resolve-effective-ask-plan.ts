/**
 * DI21-B-FU4 — direct unit coverage for resolveEffectiveAskPlan.
 *
 *   pnpm exec tsx scripts/test-di21-b-fu4-resolve-effective-ask-plan.ts
 *
 * Mocked / static only — not live Luna E2E.
 */
import assert from "node:assert/strict";
import { testSessionState } from "./fixtures/intake-r6-session";
import { resolveEffectiveAskPlan } from "../lib/poju/decision-intake/resolve-effective-ask-plan";
import type {
  AdaptiveQuestionPlan,
  IntakeControlItem,
  PendingAnswerResolution,
  PendingIntakeControl,
  UnderstandingState,
  UnresolvedAnswerItem,
} from "../lib/poju/decision-intake/types";

const NOW = "2026-12-07T14:00:00.000Z";

let passed = 0;
let failed = 0;

async function check(label: string, fn: () => void) {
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

function plan(id: string, text: string): AdaptiveQuestionPlan {
  return {
    plan_id: id,
    candidate_id: `cq_${id}`,
    direction_id: "dir_main",
    ddr_ids: ["ddr_1"],
    dir_ids: ["DIR-OPT-ON-TABLE"],
    fact_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
    missing_info: "options",
    decision_value: "high",
    ask_now_reason: "gap",
    expected_info: "list options on the table",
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

function understanding(patch: Partial<UnderstandingState> = {}): UnderstandingState {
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

function unresolvedItem(): UnresolvedAnswerItem {
  return {
    item_id: "t1#0",
    source_turn_id: "t1",
    text: "maybe option A",
    semantic_kind: "reality_fact",
    certainty: "unclear",
    reason: "unclear_role_binding",
    sent_question_id: "plan_sent",
    authorized_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
    status: "pending",
  };
}

function activePending(clarification: AdaptiveQuestionPlan): PendingAnswerResolution {
  return {
    status: "pending",
    source_turn_id: "t1",
    original_statement: "maybe option A",
    original_classification: "partial",
    unresolved_items: [unresolvedItem()],
    rejected_items: [],
    authorized_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
    authorized_dir_ids: ["DIR-OPT-ON-TABLE"],
    sent_question_id: "plan_sent",
    clarification_plan: clarification,
    clarification_plan_id: clarification.plan_id,
    resolving_item_id: "t1#0",
  };
}

function inactivePending(clarification: AdaptiveQuestionPlan): PendingAnswerResolution {
  return {
    ...activePending(clarification),
    status: "rejected",
    unresolved_items: [],
  };
}

function controlItem(): IntakeControlItem {
  return {
    item_id: "ic1",
    kind: "insight_mismatch",
    source_turn_id: "t2",
    text: "insight mismatch",
    sent_question_id: "plan_sent",
    authorized_role_codes: [],
    authorized_dir_ids: [],
    status: "pending",
  };
}

function activeControl(clarification: AdaptiveQuestionPlan): PendingIntakeControl {
  return {
    status: "pending",
    source_turn_id: "t2",
    original_statement: "that insight is wrong",
    original_classification: "insight_mismatch",
    items: [controlItem()],
    clarification_plan: clarification,
    clarification_plan_id: clarification.plan_id,
    resolving_item_id: "ic1",
  };
}

function inactiveControl(clarification: AdaptiveQuestionPlan): PendingIntakeControl {
  return {
    ...activeControl(clarification),
    status: "resolved",
    items: [{ ...controlItem(), status: "clarified" }],
  };
}

async function main() {
  console.log("DI21-B-FU4 resolveEffectiveAskPlan (mocked / static)");

  const turnPlan = plan("plan_turn", "当前有效追问：桌上还有哪些真实选项？");
  const nextPlan = plan("plan_next", "历史 next plan：这个问题已经过期。");
  const pendingPlan = plan("plan_pending", "澄清：这句话对应哪个角色？");
  const controlPlan = plan("plan_control", "澄清：哪一点与画像不符？");

  await check("1. turn plan + can_ask=true → turn plan", () => {
    const session = testSessionState("s_fu4_1", NOW, {
      decision_understanding: understanding({
        readiness: { verdict: "continue", can_ask: true, reasons: [] },
        next_question_plan: nextPlan,
      }),
    });
    const out = resolveEffectiveAskPlan({ turn_plan: turnPlan, session });
    assert.equal(out?.plan_id, turnPlan.plan_id);
  });

  await check("2. turn plan + can_ask=false → null (no ordinary restore)", () => {
    const session = testSessionState("s_fu4_2", NOW, {
      decision_understanding: understanding({
        readiness: {
          verdict: "ready_for_final_confirm",
          can_ask: false,
          reasons: ["sufficient"],
        },
        next_question_plan: nextPlan,
        last_sent_question: {
          question_text: turnPlan.question_text,
          plan_id: turnPlan.plan_id,
          direction_id: turnPlan.direction_id,
          dir_ids: turnPlan.dir_ids,
          ddr_ids: turnPlan.ddr_ids,
          turn_id: "t0",
        },
      }),
    });
    assert.equal(resolveEffectiveAskPlan({ turn_plan: turnPlan, session }), null);
  });

  await check("3. active pending answer resolution → clarification plan", () => {
    const session = testSessionState("s_fu4_3", NOW, {
      pending_answer_resolution: activePending(pendingPlan),
      decision_understanding: understanding({
        readiness: {
          verdict: "ready_for_final_confirm",
          can_ask: false,
          reasons: [],
        },
        next_question_plan: nextPlan,
      }),
    });
    const out = resolveEffectiveAskPlan({ turn_plan: null, session });
    assert.equal(out?.plan_id, pendingPlan.plan_id);
  });

  await check("4. inactive pending answer resolution → null", () => {
    const session = testSessionState("s_fu4_4", NOW, {
      pending_answer_resolution: inactivePending(pendingPlan),
      decision_understanding: understanding({
        readiness: { verdict: "continue", can_ask: true, reasons: [] },
      }),
    });
    assert.equal(resolveEffectiveAskPlan({ turn_plan: null, session }), null);
  });

  await check("5. active pending intake control → clarification plan", () => {
    const session = testSessionState("s_fu4_5", NOW, {
      pending_intake_control: activeControl(controlPlan),
      decision_understanding: understanding({
        readiness: {
          verdict: "ready_for_final_confirm",
          can_ask: false,
          reasons: [],
        },
      }),
    });
    assert.equal(
      resolveEffectiveAskPlan({ turn_plan: null, session })?.plan_id,
      controlPlan.plan_id,
    );
  });

  await check("6. inactive pending intake control → null", () => {
    const session = testSessionState("s_fu4_6", NOW, {
      pending_intake_control: inactiveControl(controlPlan),
      decision_understanding: understanding({
        readiness: { verdict: "continue", can_ask: true, reasons: [] },
      }),
    });
    assert.equal(resolveEffectiveAskPlan({ turn_plan: null, session }), null);
  });

  await check("7. next matches last_sent → restore", () => {
    const session = testSessionState("s_fu4_7", NOW, {
      decision_understanding: understanding({
        next_question_plan: nextPlan,
        last_sent_question: {
          question_text: nextPlan.question_text,
          plan_id: nextPlan.plan_id,
          direction_id: nextPlan.direction_id,
          dir_ids: nextPlan.dir_ids,
          ddr_ids: nextPlan.ddr_ids,
          turn_id: "t7",
        },
      }),
    });
    assert.equal(
      resolveEffectiveAskPlan({ turn_plan: null, session })?.plan_id,
      nextPlan.plan_id,
    );
  });

  await check("8. next matches adaptive_ask_plan → restore", () => {
    const session = testSessionState("s_fu4_8", NOW, {
      adaptive_ask_plan: nextPlan,
      decision_understanding: understanding({
        next_question_plan: nextPlan,
        last_sent_question: {
          question_text: turnPlan.question_text,
          plan_id: turnPlan.plan_id,
          direction_id: turnPlan.direction_id,
          dir_ids: turnPlan.dir_ids,
          ddr_ids: turnPlan.ddr_ids,
          turn_id: "t8",
        },
      }),
    });
    assert.equal(
      resolveEffectiveAskPlan({ turn_plan: null, session })?.plan_id,
      nextPlan.plan_id,
    );
  });

  await check("9. next matches neither → null", () => {
    const session = testSessionState("s_fu4_9", NOW, {
      adaptive_ask_plan: turnPlan,
      decision_understanding: understanding({
        next_question_plan: nextPlan,
        last_sent_question: {
          question_text: turnPlan.question_text,
          plan_id: turnPlan.plan_id,
          direction_id: turnPlan.direction_id,
          dir_ids: turnPlan.dir_ids,
          ddr_ids: turnPlan.ddr_ids,
          turn_id: "t9",
        },
      }),
    });
    assert.equal(resolveEffectiveAskPlan({ turn_plan: null, session }), null);
  });

  await check("10. readiness stop + residual last_sent/next → null", () => {
    const session = testSessionState("s_fu4_10", NOW, {
      adaptive_ask_plan: nextPlan,
      decision_understanding: understanding({
        readiness: {
          verdict: "ready_for_final_confirm",
          can_ask: false,
          reasons: ["sufficient"],
        },
        next_question_plan: nextPlan,
        last_sent_question: {
          question_text: nextPlan.question_text,
          plan_id: nextPlan.plan_id,
          direction_id: nextPlan.direction_id,
          dir_ids: nextPlan.dir_ids,
          ddr_ids: nextPlan.ddr_ids,
          turn_id: "t10",
        },
      }),
    });
    assert.equal(resolveEffectiveAskPlan({ turn_plan: null, session }), null);
  });

  await check("11. no Understanding and no active pending → null", () => {
    const session = testSessionState("s_fu4_11", NOW, {
      decision_understanding: null,
      pending_answer_resolution: null,
      pending_intake_control: null,
    });
    assert.equal(resolveEffectiveAskPlan({ turn_plan: null, session }), null);
  });

  await check("turn plan preferred over historical next when can_ask", () => {
    const session = testSessionState("s_fu4_pref", NOW, {
      adaptive_ask_plan: nextPlan,
      decision_understanding: understanding({
        next_question_plan: nextPlan,
        last_sent_question: {
          question_text: nextPlan.question_text,
          plan_id: nextPlan.plan_id,
          direction_id: nextPlan.direction_id,
          dir_ids: nextPlan.dir_ids,
          ddr_ids: nextPlan.ddr_ids,
          turn_id: "tpref",
        },
      }),
    });
    assert.equal(
      resolveEffectiveAskPlan({ turn_plan: turnPlan, session })?.plan_id,
      turnPlan.plan_id,
    );
  });

  console.log(`\nDI21-B-FU4 resolveEffectiveAskPlan done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
