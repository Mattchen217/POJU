/**
 * DI21-H H3-R2 — Candidate Completeness / INPUT 8 Backfill.
 *
 *   pnpm exec tsx scripts/test-di21-h-h3-r2-candidate-completeness.ts
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { createInitialAgentState } from "../lib/poju/agent-state";
import {
  buildLegalCandidatesForUnderstanding,
  tryCatalogFallbackForOpenBlocking,
} from "../lib/poju/decision-intake/adaptive-turn";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import { createDefaultControlPlane } from "../lib/poju/decision-context/control-plane";
import { buildIntakeCandidatesFromDc } from "../lib/poju/decision-context/production-intake-ask";
import type { DecisionContext } from "../lib/poju/decision-context/types";
import { bindClarificationCasApi } from "../lib/poju/decision-intake/clarification-cas-bridge";
import {
  releaseClarificationClaimCas,
  reserveClarificationClaimCas,
} from "../lib/poju/decision-intake/clarification-claim-cas";
import {
  intakeLayerForDir,
} from "../lib/poju/decision-intake/investigation-report-map";
import {
  isCatalogFallbackCandidateId,
  preparePlannableIntakeCandidates,
  validateCatalogFallbackPlanForInput,
} from "../lib/poju/decision-intake/plannable-intake-candidates";
import { reportInformationNeedsForDirIds } from "../lib/poju/decision-intake/report-information-needs.v1";
import type {
  AdaptiveQuestionPlan,
  UnderstandingState,
} from "../lib/poju/decision-intake/types";
import {
  buildUnderstandingState,
  defaultBudget,
} from "../lib/poju/decision-intake/understanding-state";
import { bumpBudgetAfterAsk } from "../lib/poju/decision-intake/scope-budget";
import type { POJUSessionState } from "../lib/poju/types";
import { testSessionState } from "./fixtures/intake-r6-session";
import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { INVESTIGATION_REPORT_MAP } from "../lib/poju/decision-intake/investigation-report-map";

installIntakeR6TestGlobals("dev_di21_h_h3_r2");
bindClarificationCasApi({
  reserveClarificationClaimCas,
  releaseClarificationClaimCas,
});

const NOW = "2026-12-09T19:00:00.000Z";

const ASKABLE_DIRS = INVESTIGATION_REPORT_MAP.map((m) => m.dir_id).filter((d) =>
  reportInformationNeedsForDirIds([d]).some(
    (n) =>
      n.source_kind === "decision_context" && n.ask_policy === "ask_if_material",
  ),
);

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

function roleFor(dirId: string): string {
  if (dirId.includes("OPT-ON")) return "option";
  if (dirId.includes("STATUS")) return "status_quo";
  if (dirId.includes("PRIOR")) return "priority";
  if (dirId.includes("CONSTRAINT")) return "hard_constraint";
  if (dirId.includes("OUTCOME")) return "desired_outcome";
  if (dirId.includes("STAKES")) return "stake";
  if (dirId.includes("UNACCEPT")) return "unacceptable_outcome";
  if (dirId.includes("TIMING")) return "timing_window";
  if (dirId.includes("RISK")) return "risk_tolerance";
  if (dirId.includes("EXIT")) return "exit_criteria";
  if (dirId.includes("IRREV")) return "irreversibility";
  return "situation";
}

function dir(dir_id: string, state: "unknown" | "known" = "unknown") {
  return {
    dir_id,
    need: dir_id,
    why: `Needed for ${dir_id}`,
    required_fact_roles: [roleFor(dir_id)],
    current_state: state,
    partial_satisfaction: false,
    agenda_item_ids: [] as string[],
    id_lifecycle: "active" as const,
    may_affect_p5_ranking: true,
  };
}

function draftDc(dirs: ReturnType<typeof dir>[]): DecisionContext {
  return {
    context_id: "ctx_di21_h_h3_r2",
    version: 1,
    status: "draft",
    content_hash: "h_r2",
    created_at: NOW,
    updated_at: NOW,
    reality_facts: [],
    constraints: [],
    hypotheses: [],
    conflicts: [],
    dirs,
    definition: {
      concrete_event: null,
      stakes: null,
      desired_outcome: null,
      decision_question: "Should I leave my current job now?",
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
  } as DecisionContext;
}

function baseSession(dirs: ReturnType<typeof dir>[]): POJUSessionState {
  const agent = createInitialAgentState({
    original_question: "Should I leave my current job now?",
  });
  agent.current_phase = "collecting_context";
  const withBp = ensureDecisionBlueprint(
    testSessionState("sess_h3_r2", NOW, {
      original_question: "Should I leave my current job now?",
      has_profile: true,
      agent_v2: agent,
      control_plane: createDefaultControlPlane("collecting_context"),
      decision_context: draftDc(dirs),
    }),
    { now: NOW },
  );
  const understanding = buildUnderstandingState({
    session: withBp.session,
    blueprint: withBp.session.decision_blueprint!,
    now: NOW,
  });
  return {
    ...withBp.session,
    locked_output_locale: "zh",
    decision_understanding: understanding,
    adaptive_ask_plan: understanding.next_question_plan,
  };
}

function purposeOk(dirId: string): boolean {
  return Boolean(intakeLayerForDir(dirId));
}

function planFromCand(
  cand: {
    candidate_id: string;
    dir_ids: string[];
    ddr_ids: string[];
    fact_role_codes: string[];
    need_ids?: string[];
  },
  overrides?: Partial<AdaptiveQuestionPlan>,
): AdaptiveQuestionPlan {
  return {
    plan_id: "qp_r2",
    candidate_id: cand.candidate_id,
    direction_id: "DIRN-DEFINITION",
    ddr_ids: [...cand.ddr_ids],
    dir_ids: [...cand.dir_ids],
    fact_role_codes: [...cand.fact_role_codes],
    missing_info: "unknown",
    decision_value: "decision_critical",
    ask_now_reason: "r2",
    expected_info: "r2",
    depth: 1,
    budget_cost: 1,
    remaining_hard_budget: 15,
    gate_class: "P0",
    scope_boundary: "test",
    rationale: "r2",
    question_text: "r2 plan wording?",
    built_at: NOW,
    scoring_path: "r2",
    need_ids: [...(cand.need_ids ?? [])],
    ...overrides,
  };
}

async function main() {
  console.log("DI21-H H3-R2 candidate completeness");
  assert.ok(ASKABLE_DIRS.length >= 9, `need ≥9 askable DIRs, got ${ASKABLE_DIRS.length}`);

  await check("L2 helper excludes depth-exhausted / answered / matches planFromState filters", () => {
    const session = baseSession(ASKABLE_DIRS.map((d) => dir(d, "unknown")));
    const bp = session.decision_blueprint!;
    const budget = {
      ...defaultBudget(session, bp),
      depth_by_dir: { [ASKABLE_DIRS[0]!]: bp.question_budget.depth_per_direction },
    };
    const l2 = preparePlannableIntakeCandidates({
      dc: session.decision_context!,
      blueprint: bp,
      budget,
    });
    assert.equal(
      l2.some((c) => c.dir_ids.includes(ASKABLE_DIRS[0]!)),
      false,
      "depth-exhausted must leave L2",
    );
    const answeredSession = baseSession([
      dir(ASKABLE_DIRS[1]!, "known"),
      ...ASKABLE_DIRS.slice(2, 10).map((d) => dir(d, "unknown")),
    ]);
    const l2b = preparePlannableIntakeCandidates({
      dc: answeredSession.decision_context!,
      blueprint: answeredSession.decision_blueprint!,
      budget: defaultBudget(answeredSession, answeredSession.decision_blueprint!),
    });
    assert.equal(
      l2b.some((c) => c.dir_ids.includes(ASKABLE_DIRS[1]!)),
      false,
      "known DIR must leave L2",
    );
  });

  await check("INPUT: ≥9 L2 + full ranked → 8, plan slot0, ranked relative order", () => {
    const session = baseSession(ASKABLE_DIRS.map((d) => dir(d, "unknown")));
    const l2 = preparePlannableIntakeCandidates({
      dc: session.decision_context!,
      blueprint: session.decision_blueprint!,
      budget: session.decision_understanding!.budget,
    });
    assert.ok(l2.length >= 9, `L2=${l2.length}`);
    const planCand = l2[l2.length - 1]!;
    const plan = planFromCand(planCand);
    session.adaptive_ask_plan = plan;
    session.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "r2",
      selected_candidate_id: plan.candidate_id,
      ranked_candidate_ids: l2.map((c) => c.candidate_id),
      unresolved_counts: {},
      gap_types: {},
    };
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan,
      locale: "zh",
    });
    assert.equal(legal.length, 8);
    assert.equal(legal[0]!.candidate_id, plan.candidate_id);
    assert.equal(new Set(legal.map((c) => c.candidate_id)).size, 8);
    const withoutPlan = legal.slice(1).map((c) => c.candidate_id);
    const expected = l2
      .map((c) => c.candidate_id)
      .filter((id) => id !== plan.candidate_id)
      .slice(0, 7);
    assert.deepEqual(withoutPlan, expected);
  });

  await check("INPUT: L2 member absent from ranked is backfilled", () => {
    const session = baseSession(ASKABLE_DIRS.map((d) => dir(d, "unknown")));
    const l2 = preparePlannableIntakeCandidates({
      dc: session.decision_context!,
      blueprint: session.decision_blueprint!,
      budget: session.decision_understanding!.budget,
    });
    assert.ok(l2.length >= 9);
    // Ranked only has 3 valid IDs and omits l2[3]; empty slots must backfill it.
    const missing = l2[3]!;
    const ranked = l2
      .slice(0, 3)
      .map((c) => c.candidate_id)
      .filter((id) => id !== missing.candidate_id);
    assert.equal(ranked.length, 3);
    session.adaptive_ask_plan = null;
    session.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "r2",
      selected_candidate_id: null,
      ranked_candidate_ids: ranked,
      unresolved_counts: {},
      gap_types: {},
    };
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan: null,
      locale: "zh",
    });
    assert.equal(legal.length, 8);
    assert.ok(
      legal.some((c) => c.candidate_id === missing.candidate_id),
      "absent ranked L2 member must backfill into empty slots",
    );
  });

  await check("INPUT: invalid ranked IDs skipped; backfill from L2 only", () => {
    const session = baseSession(ASKABLE_DIRS.map((d) => dir(d, "unknown")));
    const l2 = preparePlannableIntakeCandidates({
      dc: session.decision_context!,
      blueprint: session.decision_blueprint!,
      budget: session.decision_understanding!.budget,
    });
    session.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "r2",
      selected_candidate_id: null,
      ranked_candidate_ids: [
        "cq_dir_NOT_REAL",
        l2[0]!.candidate_id,
        "cq_stale_x",
        l2[0]!.candidate_id,
        ...l2.slice(1, 3).map((c) => c.candidate_id),
      ],
      unresolved_counts: {},
      gap_types: {},
    };
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan: null,
      locale: "zh",
    });
    assert.equal(legal.length, Math.min(8, l2.length));
    assert.ok(legal.every((c) => l2.some((p) => p.candidate_id === c.candidate_id)));
    assert.equal(new Set(legal.map((c) => c.candidate_id)).size, legal.length);
  });

  await check("INPUT: ranked <8 valid and L2≥8 fills to 8", () => {
    const session = baseSession(ASKABLE_DIRS.map((d) => dir(d, "unknown")));
    const l2 = preparePlannableIntakeCandidates({
      dc: session.decision_context!,
      blueprint: session.decision_blueprint!,
      budget: session.decision_understanding!.budget,
    });
    assert.ok(l2.length >= 8);
    session.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "r2",
      selected_candidate_id: null,
      ranked_candidate_ids: l2.slice(0, 3).map((c) => c.candidate_id),
      unresolved_counts: {},
      gap_types: {},
    };
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan: null,
      locale: "zh",
    });
    assert.equal(legal.length, 8);
    assert.deepEqual(
      legal.slice(0, 3).map((c) => c.candidate_id),
      l2.slice(0, 3).map((c) => c.candidate_id),
    );
  });

  await check("Ordinary plan omitted / late still slot0 once when in L2", () => {
    const session = baseSession(ASKABLE_DIRS.map((d) => dir(d, "unknown")));
    const l2 = preparePlannableIntakeCandidates({
      dc: session.decision_context!,
      blueprint: session.decision_blueprint!,
      budget: session.decision_understanding!.budget,
    });
    const planCand = l2[l2.length - 1]!;
    const plan = planFromCand(planCand);
    session.adaptive_ask_plan = plan;
    const others = l2
      .filter((c) => c.candidate_id !== plan.candidate_id)
      .map((c) => c.candidate_id);
    session.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "r2-e2a",
      selected_candidate_id: null,
      ranked_candidate_ids: others,
      unresolved_counts: {},
      gap_types: {},
    };
    const omit = buildLegalCandidatesForUnderstanding({ session, plan, locale: "zh" });
    assert.equal(omit[0]!.candidate_id, plan.candidate_id);
    assert.equal(omit.filter((c) => c.candidate_id === plan.candidate_id).length, 1);

    session.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "r2-e2c",
      selected_candidate_id: plan.candidate_id,
      ranked_candidate_ids: [...others, plan.candidate_id],
      unresolved_counts: {},
      gap_types: {},
    };
    assert.ok(session.intake_ask_plan.ranked_candidate_ids.indexOf(plan.candidate_id) >= 8);
    const late = buildLegalCandidatesForUnderstanding({ session, plan, locale: "zh" });
    assert.equal(late[0]!.candidate_id, plan.candidate_id);
    assert.equal(late.filter((c) => c.candidate_id === plan.candidate_id).length, 1);
    assert.ok(late.length <= 8);
  });

  await check("Ordinary plan not in L2 (depth) is not exposed as legal", () => {
    const session = baseSession(ASKABLE_DIRS.map((d) => dir(d, "unknown")));
    const bp = session.decision_blueprint!;
    const target = ASKABLE_DIRS[0]!;
    const understanding = session.decision_understanding!;
    understanding.budget = {
      ...understanding.budget,
      depth_by_dir: {
        ...understanding.budget.depth_by_dir,
        [target]: bp.question_budget.depth_per_direction,
      },
    };
    const l2 = preparePlannableIntakeCandidates({
      dc: session.decision_context!,
      blueprint: bp,
      budget: understanding.budget,
    });
    assert.equal(l2.some((c) => c.dir_ids.includes(target)), false);
    const plan = planFromCand({
      candidate_id: `cq_dir_${target}`,
      dir_ids: [target],
      ddr_ids: ["DDR_PLACEHOLDER"],
      fact_role_codes: [`v1/dir/${target}/role/${roleFor(target)}`],
      need_ids: [`need:dc:${target}`],
    });
    // Use real DDR/need from inventory L1 if available
    const raw = buildIntakeCandidatesFromDc(session.decision_context!, bp).find(
      (c) => c.candidate_id === `cq_dir_${target}`,
    );
    const realPlan = raw
      ? planFromCand(raw)
      : plan;
    session.adaptive_ask_plan = realPlan;
    session.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "r2",
      selected_candidate_id: realPlan.candidate_id,
      ranked_candidate_ids: [realPlan.candidate_id, ...l2.map((c) => c.candidate_id)],
      unresolved_counts: {},
      gap_types: {},
    };
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan: realPlan,
      locale: "zh",
    });
    assert.equal(
      legal.some((c) => c.candidate_id === realPlan.candidate_id),
      false,
      "depth-exhausted ordinary plan must not enter legal",
    );
    assert.ok(legal.every((c) => l2.some((p) => p.candidate_id === c.candidate_id)));
  });

  await check("Fake cq_fallback_ prefix without blocking authority is rejected", () => {
    const session = baseSession(ASKABLE_DIRS.slice(0, 5).map((d) => dir(d, "unknown")));
    const fake: AdaptiveQuestionPlan = planFromCand({
      candidate_id: "cq_fallback_DIR-FAKE-NOT-REAL",
      dir_ids: ["DIR-FAKE-NOT-REAL"],
      ddr_ids: ["DDR_X"],
      fact_role_codes: ["v1/dir/DIR-FAKE-NOT-REAL/role/x"],
      need_ids: ["need:dc:DIR-FAKE-NOT-REAL"],
    });
    session.adaptive_ask_plan = fake;
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan: fake,
      locale: "zh",
    });
    assert.equal(legal.some((c) => c.candidate_id === fake.candidate_id), false);
  });

  await check("Validated catalog fallback plan may occupy slot 0", () => {
    const session = baseSession([
      dir("DIR-DEF-QUESTION", "unknown"),
      dir("DIR-STATUS-QUO", "unknown"),
      dir("DIR-OPT-ON-TABLE", "unknown"),
    ]);
    const u = session.decision_understanding!;
    const blocking = u.need_to_understand.items.filter(
      (n) => n.kind === "dir_based" && n.must_continue,
    );
    assert.ok(blocking.length >= 1);
    const fb = tryCatalogFallbackForOpenBlocking({
      dc: session.decision_context!,
      blueprint: session.decision_blueprint!,
      understanding: u,
      budget: u.budget,
      now: NOW,
      scoring_path: "r2-fallback",
    });
    assert.ok(fb.plan, `fallback plan expected, last_reject=${fb.last_reject}`);
    assert.ok(isCatalogFallbackCandidateId(fb.plan!.candidate_id));
    const v = validateCatalogFallbackPlanForInput({
      plan: fb.plan!,
      dc: session.decision_context!,
      blueprint: session.decision_blueprint!,
      budget: u.budget,
      must_continue_dir_ids: new Set(
        blocking.map((n) => (n.kind === "dir_based" ? n.dir_id : "")),
      ),
    });
    assert.equal(v.ok, true);
    session.adaptive_ask_plan = fb.plan;
    session.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "r2",
      selected_candidate_id: null,
      ranked_candidate_ids: [],
      unresolved_counts: {},
      gap_types: {},
    };
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan: fb.plan,
      locale: "zh",
    });
    assert.ok(legal.length >= 1 && legal.length <= 8);
    assert.equal(legal[0]!.candidate_id, fb.plan!.candidate_id);
  });

  await check("Budget/depth after ask: prior ranked ID filtered by current L2", () => {
    const session = baseSession(ASKABLE_DIRS.map((d) => dir(d, "unknown")));
    const l2Before = preparePlannableIntakeCandidates({
      dc: session.decision_context!,
      blueprint: session.decision_blueprint!,
      budget: session.decision_understanding!.budget,
    });
    const first = l2Before[0]!;
    const plan = planFromCand(first);
    const rankedSnapshot = l2Before.map((c) => c.candidate_id);
    const charged = bumpBudgetAfterAsk(
      session.decision_understanding!.budget,
      plan,
    );
    session.decision_understanding = {
      ...session.decision_understanding!,
      budget: charged,
    } as UnderstandingState;
    const l2After = preparePlannableIntakeCandidates({
      dc: session.decision_context!,
      blueprint: session.decision_blueprint!,
      budget: charged,
    });
    // After one ask, depth for that DIR increments; if depth_per_direction is 1, it leaves L2.
    const depthCap = session.decision_blueprint!.question_budget.depth_per_direction;
    if (depthCap <= 1) {
      assert.equal(
        l2After.some((c) => c.candidate_id === first.candidate_id),
        false,
      );
    }
    session.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "r2-pre-ask",
      selected_candidate_id: first.candidate_id,
      ranked_candidate_ids: rankedSnapshot,
      unresolved_counts: {},
      gap_types: {},
    };
    session.adaptive_ask_plan = null;
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan: null,
      locale: "zh",
    });
    if (depthCap <= 1) {
      assert.equal(
        legal.some((c) => c.candidate_id === first.candidate_id),
        false,
        "charged depth-exhausted candidate must not re-enter legal",
      );
    }
    assert.ok(legal.every((c) => l2After.some((p) => p.candidate_id === c.candidate_id)));
    // Remaining order from ranked: first surviving ranked members then backfill.
    const survivingRanked = rankedSnapshot.filter((id) =>
      l2After.some((c) => c.candidate_id === id),
    );
    assert.deepEqual(
      legal.slice(0, Math.min(legal.length, survivingRanked.length)).map((c) => c.candidate_id),
      survivingRanked.slice(0, Math.min(legal.length, survivingRanked.length)),
    );
  });

  await check("No-DC narrow escape unchanged (single plan only)", () => {
    const agent = createInitialAgentState({ original_question: "q" });
    const session = testSessionState("no_dc", NOW, {
      original_question: "q",
      has_profile: true,
      agent_v2: agent,
      decision_context: null,
    });
    const plan = planFromCand({
      candidate_id: "cq_dir_DIR-DEF-QUESTION",
      dir_ids: ["DIR-DEF-QUESTION"],
      ddr_ids: ["DDR_X"],
      fact_role_codes: ["r"],
      need_ids: ["need:dc:DIR-DEF-QUESTION"],
    });
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan,
      locale: "zh",
    });
    assert.equal(legal.length, 1);
    assert.equal(legal[0]!.candidate_id, plan.candidate_id);
  });

  console.log(`\nDI21-H H3-R2 done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main();
