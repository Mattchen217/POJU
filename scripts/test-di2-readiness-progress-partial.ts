/**
 * Report readiness progress: partial asserted/estimate coverage + UI projection sync.
 * Run: pnpm exec tsx scripts/test-di2-readiness-progress-partial.ts
 */
import assert from "node:assert/strict";
import { computeReadinessProgress } from "../lib/poju/decision-intake/understanding-state";
import {
  displayReadinessProgressPercent,
  projectDecisionUnderstandingBox,
} from "../lib/poju/decision-intake/ui-projection";
import type { DecisionBlueprint } from "../lib/poju/decision-intake/types";
import type { DecisionContext } from "../lib/poju/decision-context/types";
import type { POJUSessionState } from "../lib/poju/types";

function bp(extra?: Partial<DecisionBlueprint>): DecisionBlueprint {
  return {
    blueprint_id: "bp",
    schema_version: "1",
    decision_type: "career",
    directions: [
      {
        direction_id: "dir_goal",
        label: "Desired outcome",
        priority: "P0",
        dir_ids: ["DIR_GOAL"],
        required_for_stop: true,
      },
      {
        direction_id: "dir_opts",
        label: "Options",
        priority: "P1",
        dir_ids: ["DIR_OPTS"],
        required_for_stop: true,
      },
      {
        direction_id: "dir_extra",
        label: "Supplementary",
        priority: "P2",
        dir_ids: ["DIR_P2"],
        required_for_stop: false,
      },
    ],
    question_budget: { soft: 6, hard: 10 },
    created_at: "2026-11-18T12:00:00.000Z",
    ...extra,
  } as DecisionBlueprint;
}

function baseDc(over: Partial<DecisionContext> = {}): DecisionContext {
  return {
    context_id: "dc",
    version: 1,
    status: "draft",
    content_hash: "h",
    reality_facts: [],
    constraints: [],
    dirs: [
      { dir_id: "DIR_GOAL", need: "desired", current_state: "unknown", id_lifecycle: "active" },
      { dir_id: "DIR_OPTS", need: "options", current_state: "unknown", id_lifecycle: "active" },
      { dir_id: "DIR_P2", need: "extra", current_state: "unknown", id_lifecycle: "active" },
    ],
    conflicts: [],
    ...over,
  } as DecisionContext;
}

function insufficient() {
  return { verdict: "insufficient", canStop: false, reasons: [] } as never;
}

function sessionWithProgress(
  dc: DecisionContext,
  progress: ReturnType<typeof computeReadinessProgress>,
): POJUSessionState {
  return {
    session_id: "s",
    original_question: "q",
    messages: [],
    decision_context: dc,
    decision_understanding: {
      readiness_progress: progress,
      understood: { items: [] },
      need_to_understand: { items: [] },
      personal_pattern_insight: { status: "none", insights: [] },
      next_question_plan: null,
      readiness: { can_stop: false, reasons: [] },
      budget: {
        soft_budget_limit: 6,
        hard_budget_limit: 10,
        session_asked_count: 0,
        remaining_hard_budget: 10,
        review_cycle: 1,
        cycle_base_asked: 0,
        depth_by_dir: {},
      },
      last_answer_event_id: null,
      built_at: "2026-11-18T12:00:00.000Z",
    },
  } as never;
}

function main() {
  // 1) Initial empty → 0%, UI hides
  const empty = computeReadinessProgress({
    dc: baseDc(),
    blueprint: bp(),
    sufficiency: insufficient(),
  });
  assert.equal(empty.percent, 0);
  assert.equal(empty.substantive_coverage_started, false);
  assert.equal(displayReadinessProgressPercent(empty), null);
  assert.equal(
    projectDecisionUnderstandingBox(sessionWithProgress(baseDc(), empty)).progress_percent,
    null,
  );

  // 2) P0-related user_estimate → non-zero compute + UI
  const estimateDc = baseDc({
    reality_facts: [
      {
        fact_id: "f_est",
        statement: "大概月薪三万左右",
        status: "unverified",
        verification_level: "user_estimate",
        user_confirmed: false,
        source_stage: "collecting",
        source_turn_id: "t1",
        related_dir_ids: ["DIR_GOAL"],
      },
    ],
  } as never);
  const withEstimate = computeReadinessProgress({
    dc: estimateDc,
    blueprint: bp(),
    sufficiency: insufficient(),
  });
  assert.equal(withEstimate.substantive_coverage_started, true);
  assert.ok(withEstimate.percent > 0, `estimate percent=${withEstimate.percent}`);
  assert.ok(withEstimate.percent < 100);
  assert.ok((withEstimate.components.p0_dir ?? 0) > 0 || (withEstimate.components.ddr ?? 0) > 0);
  const estimateUi = displayReadinessProgressPercent(withEstimate);
  assert.ok(estimateUi != null && estimateUi > 0);
  assert.equal(
    projectDecisionUnderstandingBox(sessionWithProgress(estimateDc, withEstimate)).progress_percent,
    estimateUi,
  );

  // 3) P0-related user_asserted → non-zero
  const assertedDc = baseDc({
    reality_facts: [
      {
        fact_id: "f_assert",
        statement: "我希望收入改善同时保持稳定",
        status: "unverified",
        verification_level: "user_asserted",
        user_confirmed: false,
        source_stage: "collecting",
        source_turn_id: "t1",
        related_dir_ids: ["DIR_GOAL"],
      },
    ],
    definition: { desired_outcome: "Better pay without losing stability" },
  } as never);
  const withAsserted = computeReadinessProgress({
    dc: assertedDc,
    blueprint: bp(),
    sufficiency: insufficient(),
    intake_layer_gates: {
      problem_understanding: { passed: false },
      desired_outcome: { passed: false },
    },
  });
  assert.ok(withAsserted.percent > 0, `asserted percent=${withAsserted.percent}`);
  assert.ok((withAsserted.components.desired_gate ?? 0) > 0);
  assert.equal(
    projectDecisionUnderstandingBox(sessionWithProgress(assertedDc, withAsserted)).progress_percent,
    displayReadinessProgressPercent(withAsserted),
  );

  // 4) Effective user_asserted constraint starts progress
  const constraintDc = baseDc({
    constraints: [
      {
        constraint_id: "c1",
        statement: "必须保留社保",
        status: "unverified",
        verification_level: "user_asserted",
        source_stage: "collecting",
        source_turn_id: "t1",
      },
    ],
  } as never);
  const withConstraint = computeReadinessProgress({
    dc: constraintDc,
    blueprint: bp(),
    sufficiency: insufficient(),
  });
  assert.equal(withConstraint.substantive_coverage_started, true);
  assert.ok(withConstraint.percent > 0, `constraint percent=${withConstraint.percent}`);
  assert.ok((withConstraint.components.constraints ?? 0) > 0);
  assert.ok(
    projectDecisionUnderstandingBox(sessionWithProgress(constraintDc, withConstraint))
      .progress_percent! > 0,
  );

  // 5) Only unknown / declined → no substantive coverage
  const deadDc = baseDc({
    reality_facts: [
      {
        fact_id: "f_unk",
        statement: "不知道",
        status: "unknown",
        verification_level: "none",
        user_confirmed: false,
        source_stage: "collecting",
        source_turn_id: "t1",
        related_dir_ids: ["DIR_GOAL"],
      },
      {
        fact_id: "f_dec",
        statement: "不想说",
        status: "declined",
        verification_level: "none",
        user_confirmed: false,
        source_stage: "collecting",
        source_turn_id: "t2",
        related_dir_ids: ["DIR_OPTS"],
      },
    ],
    constraints: [
      {
        constraint_id: "c_dead",
        statement: "不愿说明",
        status: "declined",
        verification_level: "none",
        source_stage: "collecting",
        source_turn_id: "t3",
      },
    ],
  } as never);
  const dead = computeReadinessProgress({
    dc: deadDc,
    blueprint: bp(),
    sufficiency: insufficient(),
  });
  assert.equal(dead.percent, 0);
  assert.equal(dead.substantive_coverage_started, false);
  assert.equal(displayReadinessProgressPercent(dead), null);

  // 6) Opening intent seeds only → no investigation coverage
  const seedDc = baseDc({
    reality_facts: [
      {
        fact_id: "fact_dq_seed",
        statement: "要不要离职创业",
        status: "unverified",
        verification_level: "user_asserted",
        user_confirmed: false,
        fact_roles: ["decision_question"],
        source_stage: "opening",
        source_turn_id: "t0",
        related_dir_ids: ["DIR_GOAL"],
      },
      {
        fact_id: "fact_open_considering_1",
        statement: "在考虑中",
        status: "unverified",
        verification_level: "user_asserted",
        user_confirmed: false,
        source_stage: "opening",
        source_turn_id: "t0",
        related_dir_ids: ["DIR_OPTS"],
      },
    ],
  } as never);
  const seeds = computeReadinessProgress({
    dc: seedDc,
    blueprint: bp(),
    sufficiency: insufficient(),
  });
  assert.equal(seeds.percent, 0);
  assert.equal(seeds.substantive_coverage_started, false);
  assert.equal(
    projectDecisionUnderstandingBox(sessionWithProgress(seedDc, seeds)).progress_percent,
    null,
  );

  // 7) P2-only weighted-irrelevant coverage must not show fake 0%
  const p2OnlyDc = baseDc({
    reality_facts: [
      {
        fact_id: "f_p2",
        statement: "补充偏好是喜欢远程",
        status: "unverified",
        verification_level: "user_asserted",
        user_confirmed: false,
        source_stage: "collecting",
        source_turn_id: "t1",
        related_dir_ids: ["DIR_P2"],
      },
    ],
  } as never);
  const p2Only = computeReadinessProgress({
    dc: p2OnlyDc,
    blueprint: bp(),
    sufficiency: insufficient(),
  });
  assert.equal(p2Only.substantive_coverage_started, false);
  assert.equal(p2Only.percent, 0);
  assert.equal(displayReadinessProgressPercent(p2Only), null);
  assert.equal(
    projectDecisionUnderstandingBox(sessionWithProgress(p2OnlyDc, p2Only)).progress_percent,
    null,
  );

  // 8) Gates not complete → never 100%
  const gated = computeReadinessProgress({
    dc: assertedDc,
    blueprint: bp(),
    sufficiency: insufficient(),
    intake_layer_gates: {
      problem_understanding: { passed: true },
      desired_outcome: { passed: true },
    },
  });
  assert.ok(gated.percent > withAsserted.percent);
  assert.equal(gated.complete, false);
  assert.ok(gated.percent < 100);
  assert.equal(
    projectDecisionUnderstandingBox(sessionWithProgress(assertedDc, gated)).progress_complete,
    false,
  );

  // Component consistency: displayed percent tracks backend after real coverage
  assert.equal(displayReadinessProgressPercent(withAsserted), withAsserted.percent);
  assert.equal(displayReadinessProgressPercent(withEstimate), withEstimate.percent);
  assert.equal(displayReadinessProgressPercent(withConstraint), withConstraint.percent);

  console.log(
    JSON.stringify(
      {
        empty: empty.percent,
        estimate: withEstimate.percent,
        asserted: withAsserted.percent,
        constraint: withConstraint.percent,
        gated: gated.percent,
        p2_only: p2Only.percent,
        seeds: seeds.percent,
        dead: dead.percent,
      },
      null,
      2,
    ),
  );
  console.log("ok: readiness progress + UI projection stay consistent without fake 0%/100%");
}

main();
