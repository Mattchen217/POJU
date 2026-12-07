/**
 * Decision-information collection progress (unique required DIR roles).
 *
 *   pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di2-readiness-progress-partial.ts
 */
import assert from "node:assert/strict";
import { computeInformationCollectionProgress } from "../lib/poju/decision-intake/information-collection-progress";
import { computeReadinessProgress } from "../lib/poju/decision-intake/understanding-state";
import { displayReadinessProgressPercent } from "../lib/poju/decision-intake/ui-projection";
import type { DecisionBlueprint } from "../lib/poju/decision-intake/types";
import type { DecisionContext } from "../lib/poju/decision-context/types";

function blueprint(dirIds: string[], priorities: Array<"P0" | "P1" | "P2"> = []): DecisionBlueprint {
  return {
    blueprint_id: "bp",
    blueprint_version: 1,
    ddr_version: "1",
    dir_catalog_version: "1",
    session_id: "s",
    context_id: "c",
    decision_question: "是否换工作",
    definition_snapshot: {
      concrete_event: null,
      stakes: null,
      desired_outcome: null,
      decision_question: "是否换工作",
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
    directions: dirIds.map((id, i) => ({
      direction_id: `d_${i}`,
      priority: priorities[i] ?? "P0",
      label: id,
      dir_ids: [id],
      needed_info: "n",
      completion_criteria: "c",
      depth_soft_cap: 2,
      scope_boundary: "s",
    })),
    dir_ids: dirIds,
    scope_locked: true,
    question_budget: { soft: 8, hard: 20, depth_per_direction: 2 },
    created_at: "t0",
    updated_at: "t0",
  };
}

function dcBase(dirs: DecisionContext["dirs"], facts: DecisionContext["reality_facts"] = []): DecisionContext {
  return {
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
    reality_facts: facts,
    constraints: [],
    hypotheses: [],
    conflicts: [],
    dirs,
  };
}

function main() {
  // 1) No applicable items → hide
  {
    const p = computeInformationCollectionProgress({
      dc: dcBase([]),
      blueprint: blueprint([]),
    });
    assert.equal(p.total_count, 0);
    assert.equal(p.substantive_coverage_started, false);
    assert.equal(displayReadinessProgressPercent(p), null);
  }

  // 2) Applicable items, none collected → real 0%
  {
    const p = computeInformationCollectionProgress({
      dc: dcBase([
        {
          dir_id: "DIR-A",
          need: "n",
          why: "w",
          required_fact_roles: ["r1", "r2"],
          current_state: "unknown",
          partial_satisfaction: false,
          agenda_item_ids: [],
          id_lifecycle: "active",
        },
      ]),
      blueprint: blueprint(["DIR-A"]),
    });
    assert.equal(p.total_count, 2);
    assert.equal(p.collected_count, 0);
    assert.equal(p.percent, 0);
    assert.equal(p.substantive_coverage_started, true);
    assert.equal(displayReadinessProgressPercent(p), 0);
  }

  // 3) 4 roles, 2 answered → 50%
  {
    const p = computeInformationCollectionProgress({
      dc: dcBase(
        [
          {
            dir_id: "DIR-A",
            need: "n",
            why: "w",
            required_fact_roles: ["r1", "r2", "r3", "r4"],
            current_state: "unknown",
            partial_satisfaction: false,
            agenda_item_ids: [],
            id_lifecycle: "active",
          },
        ],
        [
          {
            fact_id: "f1",
            statement: "a",
            status: "unverified",
            verification_level: "user_asserted",
            source_stage: "collecting",
            source_turn_id: "t1",
            user_confirmed: false,
            fact_roles: ["r1"],
            related_dir_ids: ["DIR-A"],
          },
          {
            fact_id: "f2",
            statement: "b",
            status: "unknown",
            verification_level: "user_asserted",
            source_stage: "collecting",
            source_turn_id: "t2",
            user_confirmed: false,
            fact_roles: ["r2"],
            related_dir_ids: ["DIR-A"],
          },
        ],
      ),
      blueprint: blueprint(["DIR-A"]),
    });
    assert.equal(p.total_count, 4);
    assert.equal(p.collected_count, 2);
    assert.equal(p.percent, 50);
  }

  // 4) Same DIR in many directions / DDR-like repeats → once
  {
    const bp = blueprint(["DIR-A", "DIR-A"]);
    bp.directions = [
      {
        direction_id: "d0",
        priority: "P0",
        label: "a",
        dir_ids: ["DIR-A"],
        needed_info: "n",
        completion_criteria: "c",
        depth_soft_cap: 2,
        scope_boundary: "s",
      },
      {
        direction_id: "d1",
        priority: "P0",
        label: "b",
        dir_ids: ["DIR-A"],
        needed_info: "n",
        completion_criteria: "c",
        depth_soft_cap: 2,
        scope_boundary: "s",
      },
    ];
    const p = computeInformationCollectionProgress({
      dc: dcBase([
        {
          dir_id: "DIR-A",
          need: "n",
          why: "w",
          required_fact_roles: ["r1"],
          current_state: "unknown",
          partial_satisfaction: false,
          agenda_item_ids: [],
          id_lifecycle: "active",
        },
      ]),
      blueprint: bp,
    });
    assert.equal(p.total_count, 1);
  }

  // 5) P1 not in DC → not in denominator
  {
    const p = computeInformationCollectionProgress({
      dc: dcBase([
        {
          dir_id: "DIR-P0",
          need: "n",
          why: "w",
          required_fact_roles: ["r1"],
          current_state: "unknown",
          partial_satisfaction: false,
          agenda_item_ids: [],
          id_lifecycle: "active",
        },
      ]),
      blueprint: blueprint(["DIR-P0", "DIR-P1"], ["P0", "P1"]),
    });
    assert.equal(p.total_count, 1);
  }

  // 6) Later activate P1 → denominator grows (percent can fall)
  {
    const before = computeInformationCollectionProgress({
      dc: dcBase(
        [
          {
            dir_id: "DIR-P0",
            need: "n",
            why: "w",
            required_fact_roles: ["r1"],
            current_state: "known",
            partial_satisfaction: false,
            agenda_item_ids: [],
            id_lifecycle: "active",
          },
        ],
        [],
      ),
      blueprint: blueprint(["DIR-P0", "DIR-P1"], ["P0", "P1"]),
    });
    assert.equal(before.percent, 100);
    const after = computeInformationCollectionProgress({
      dc: dcBase(
        [
          {
            dir_id: "DIR-P0",
            need: "n",
            why: "w",
            required_fact_roles: ["r1"],
            current_state: "known",
            partial_satisfaction: false,
            agenda_item_ids: [],
            id_lifecycle: "active",
          },
          {
            dir_id: "DIR-P1",
            need: "n",
            why: "w",
            required_fact_roles: ["r2", "r3"],
            current_state: "unknown",
            partial_satisfaction: false,
            agenda_item_ids: [],
            id_lifecycle: "active",
          },
        ],
        [],
      ),
      blueprint: blueprint(["DIR-P0", "DIR-P1"], ["P0", "P1"]),
    });
    assert.equal(after.total_count, 3);
    assert.equal(after.collected_count, 1);
    assert.ok(after.percent < before.percent);
  }

  // 7) N/A dir counts complete; estimate counts collected
  {
    const p = computeInformationCollectionProgress({
      dc: dcBase(
        [
          {
            dir_id: "DIR-NA",
            need: "n",
            why: "w",
            required_fact_roles: ["r1"],
            current_state: "n_a",
            partial_satisfaction: false,
            agenda_item_ids: [],
            id_lifecycle: "active",
          },
          {
            dir_id: "DIR-E",
            need: "n",
            why: "w",
            required_fact_roles: ["r2"],
            current_state: "unknown",
            partial_satisfaction: false,
            agenda_item_ids: [],
            id_lifecycle: "active",
          },
        ],
        [
          {
            fact_id: "fe",
            statement: "estimate",
            status: "unverified",
            verification_level: "user_estimate",
            source_stage: "collecting",
            source_turn_id: "t",
            user_confirmed: false,
            fact_roles: ["r2"],
            related_dir_ids: ["DIR-E"],
          },
        ],
      ),
      blueprint: blueprint(["DIR-NA", "DIR-E"]),
    });
    assert.equal(p.collected_count, 2);
    assert.equal(p.percent, 100);
  }

  // 9) Empty Blueprint scope → hide (no all-DIR fallback)
  {
    const p = computeInformationCollectionProgress({
      dc: dcBase([
        {
          dir_id: "DIR-A",
          need: "n",
          why: "w",
          required_fact_roles: ["r1"],
          current_state: "known",
          partial_satisfaction: false,
          agenda_item_ids: [],
          id_lifecycle: "active",
        },
      ]),
      blueprint: blueprint([]),
    });
    assert.equal(p.total_count, 0);
    assert.equal(p.substantive_coverage_started, false);
    assert.equal(displayReadinessProgressPercent(p), null);
  }

  // 10) DIR without required roles excluded; unrelated facts do not inflate
  {
    const p = computeInformationCollectionProgress({
      dc: dcBase(
        [
          {
            dir_id: "DIR-EMPTY",
            need: "n",
            why: "w",
            required_fact_roles: [],
            current_state: "unknown",
            partial_satisfaction: false,
            agenda_item_ids: [],
            id_lifecycle: "active",
          },
          {
            dir_id: "DIR-A",
            need: "n",
            why: "w",
            required_fact_roles: ["r1"],
            current_state: "unknown",
            partial_satisfaction: false,
            agenda_item_ids: [],
            id_lifecycle: "active",
          },
        ],
        [
          {
            fact_id: "noise",
            statement: "noise",
            status: "unverified",
            verification_level: "user_asserted",
            source_stage: "collecting",
            source_turn_id: "t",
            user_confirmed: false,
            fact_roles: ["other"],
            related_dir_ids: ["DIR-EMPTY"],
          },
        ],
      ),
      blueprint: blueprint(["DIR-EMPTY", "DIR-A"]),
    });
    assert.equal(p.total_count, 1);
    assert.equal(p.collected_count, 0);
    assert.equal(p.percent, 0);
  }

  // 8) Alias computeReadinessProgress uses new basis; display allows 100 without Gate
  {
    const p = computeReadinessProgress({
      dc: dcBase([
        {
          dir_id: "DIR-A",
          need: "n",
          why: "w",
          required_fact_roles: ["r1"],
          current_state: "known",
          partial_satisfaction: false,
          agenda_item_ids: [],
          id_lifecycle: "active",
        },
      ]),
      blueprint: blueprint(["DIR-A"]),
      sufficiency: {
        verdict: "insufficient",
        canStop: false,
        reasons: ["x"],
      } as never,
    });
    assert.equal(p.basis, "active_required_dir_roles");
    assert.equal(p.percent, 100);
    assert.equal(p.complete, true);
    assert.equal(displayReadinessProgressPercent(p), 100);
  }

  console.log("ok: information collection progress");
}

main();
