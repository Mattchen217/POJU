/**
 * Report readiness progress: partial asserted coverage + desired gate credit.
 * Run: pnpm exec tsx scripts/test-di2-readiness-progress-partial.ts
 */
import assert from "node:assert/strict";
import { computeReadinessProgress } from "../lib/poju/decision-intake/understanding-state";
import type { DecisionBlueprint } from "../lib/poju/decision-intake/types";
import type { DecisionContext } from "../lib/poju/decision-context/types";

function bp(): DecisionBlueprint {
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
    ],
    question_budget: { soft: 6, hard: 10 },
    created_at: "2026-11-18T12:00:00.000Z",
  } as DecisionBlueprint;
}

function main() {
  const empty = computeReadinessProgress({
    dc: {
      context_id: "dc",
      version: 1,
      status: "draft",
      content_hash: "h",
      reality_facts: [],
      dirs: [
        { dir_id: "DIR_GOAL", need: "desired", current_state: "unknown", id_lifecycle: "active" },
        { dir_id: "DIR_OPTS", need: "options", current_state: "unknown", id_lifecycle: "active" },
      ],
      conflicts: [],
    } as DecisionContext,
    blueprint: bp(),
    sufficiency: { verdict: "insufficient", canStop: false, reasons: [] } as never,
  });
  assert.equal(empty.percent, 0);

  const withDesired = computeReadinessProgress({
    dc: {
      context_id: "dc",
      version: 1,
      status: "draft",
      content_hash: "h",
      definition: { desired_outcome: "Better pay without losing stability" },
      reality_facts: [
        {
          fact_id: "f_goal",
          statement: "I hope income improves while life stays stable",
          status: "unverified",
          verification_level: "user_asserted",
          user_confirmed: false,
          source_stage: "collecting",
          source_turn_id: "t1",
          related_dir_ids: ["DIR_GOAL"],
        },
      ],
      dirs: [
        { dir_id: "DIR_GOAL", need: "desired", current_state: "unknown", id_lifecycle: "active" },
        { dir_id: "DIR_OPTS", need: "options", current_state: "unknown", id_lifecycle: "active" },
      ],
      conflicts: [],
    } as DecisionContext,
    blueprint: bp(),
    sufficiency: { verdict: "insufficient", canStop: false, reasons: [] } as never,
    intake_layer_gates: {
      problem_understanding: { passed: false },
      desired_outcome: { passed: false },
    },
  });
  assert.ok(
    withDesired.percent > 0,
    `expected progress > 0 after desired statement, got ${withDesired.percent}`,
  );
  assert.ok(withDesired.percent < 100);
  assert.ok((withDesired.components.desired_gate ?? 0) > 0);
  assert.ok((withDesired.components.asserted_partial ?? 0) >= 0);

  const gated = computeReadinessProgress({
    dc: {
      context_id: "dc",
      version: 1,
      status: "draft",
      content_hash: "h",
      definition: { desired_outcome: "Better pay without losing stability" },
      reality_facts: [
        {
          fact_id: "f_goal",
          statement: "I hope income improves while life stays stable",
          status: "unverified",
          verification_level: "user_asserted",
          user_confirmed: false,
          source_stage: "collecting",
          source_turn_id: "t1",
          related_dir_ids: ["DIR_GOAL"],
        },
      ],
      dirs: [
        { dir_id: "DIR_GOAL", need: "desired", current_state: "unknown", id_lifecycle: "active" },
        { dir_id: "DIR_OPTS", need: "options", current_state: "unknown", id_lifecycle: "active" },
      ],
      conflicts: [],
    } as DecisionContext,
    blueprint: bp(),
    sufficiency: { verdict: "insufficient", canStop: false, reasons: [] } as never,
    intake_layer_gates: {
      problem_understanding: { passed: true },
      desired_outcome: { passed: true },
    },
  });
  assert.ok(gated.percent > withDesired.percent);
  assert.equal(gated.complete, false, "must not complete without known DIRs + sufficiency");

  console.log("ok: readiness progress reflects desired/asserted coverage without fake 100%");
}

main();
