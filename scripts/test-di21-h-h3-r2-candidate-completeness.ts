/**
 * DI21-H H3-R2 — Candidate Completeness / INPUT 8 Backfill.
 *
 *   pnpm exec tsx scripts/test-di21-h-h3-r2-candidate-completeness.ts
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { createInitialAgentState } from "../lib/poju/agent-state";
import {
  attachAuthorizedAssistantQuestion,
  buildLegalCandidatesForUnderstanding,
  runAdaptiveQuestionTurn,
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
  authorizeCatalogFallbackAskFromCurrentState,
  isCatalogFallbackCandidateId,
  preparePlannableIntakeCandidates,
  validateCatalogFallbackPlanForInput,
} from "../lib/poju/decision-intake/plannable-intake-candidates";
import { reportInformationNeedsForDirIds } from "../lib/poju/decision-intake/report-information-needs.v1";
import type {
  AdaptiveQuestionPlan,
  NeedItem,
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

function blockingNeedsOf(u: UnderstandingState) {
  return (u.need_to_understand.items ?? []).filter(
    (n): n is Extract<NeedItem, { kind: "dir_based" }> =>
      n.kind === "dir_based" && n.must_continue === true,
  );
}

function commitPersist() {
  return async (_p: POJUSessionState, next: POJUSessionState, key: string) => {
    const keys = next.decision_context_idempotency_keys ?? [];
    return {
      session: {
        ...next,
        session_revision: (next.session_revision ?? 0) + 1,
        decision_context_idempotency_keys: keys.includes(key)
          ? keys
          : [...keys, key],
      },
      committed: true as const,
    };
  };
}

function parseUser(messages: Array<{ role: string; content: string }>) {
  const user = messages.find((m) => m.role === "user")?.content ?? "";
  const jsonStart = user.indexOf("{");
  if (jsonStart < 0) return {};
  try {
    return JSON.parse(user.slice(jsonStart)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function lunaOk(content: string) {
  return {
    content,
    provider: "Azure",
    model: "openai/gpt-6-luna-pro",
    finish_reason: "stop",
    tokens_used: 24,
  };
}

function jointPrimary(args: {
  prefs: Array<{
    candidate_id: string;
    question_text: string;
    rationale: string;
  }>;
  path?: {
    selected_candidate_id: string | null;
    selected_need_id: string | null;
    selection_reason: string;
  };
  marker: string;
}) {
  return {
    answer_interpretation: {
      classification: "clear_answer",
      extracted_items: [],
      unresolved_aspects: [],
      explanation: "n/a",
    },
    understanding: {
      current_understanding_narrative: `${args.marker} understanding`,
      understood_labels: [],
      need_to_understand: [],
      problem_understanding_assessment: {
        statement: "ok",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: true,
      },
      desired_outcome_assessment: {
        statement: "ok",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: true,
      },
      report_coverage_assessment: { missing_required_sections: [], notes: "" },
      current_intake_layer: "report_details",
    },
    report_need_assessment: [],
    investigation_path: {
      current_focus: "keep-focus",
      selected_need_id: args.path?.selected_need_id ?? null,
      selected_candidate_id: args.path?.selected_candidate_id ?? null,
      selection_reason: args.path?.selection_reason ?? "",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      next_focus_hints: [],
    },
    question_preferences: args.prefs,
    response: {
      response_text: `${args.marker} natural reply`,
      suggested_replies: [
        { label: "A", value: "a" },
        { label: "B", value: "b" },
        { label: "C", value: "c" },
      ],
    },
  };
}

function fallbackAuthSession(): POJUSessionState {
  const session = baseSession([
    dir("DIR-DEF-QUESTION", "unknown"),
    dir("DIR-STATUS-QUO", "unknown"),
    dir("DIR-OPT-ON-TABLE", "unknown"),
    dir("DIR-OPT-CONSTRAINTS", "unknown"),
  ]);
  const u = session.decision_understanding!;
  return {
    ...session,
    decision_understanding: {
      ...u,
      current_intake_layer: "report_details",
      investigation_path: {
        current_focus: "keep-focus",
        selected_need_id: null,
        selected_candidate_id: null,
        selection_reason: "",
        deferred_need_ids: [],
        not_relevant_need_ids: [],
        already_sufficient_need_ids: [],
        insufficient_evidence_need_ids: [],
        topic_reassessment_required: false,
        next_focus_hints: [],
        context_id: u.context_id,
        context_version: u.context_version,
        blueprint_version: u.blueprint_version,
        report_information_needs_version: "v1",
        assessed_at: NOW,
      },
    },
  };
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
    const blocking = blockingNeedsOf(u);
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
      blocking_needs: blocking,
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

  await check("FU1: Primary-selected catalog fallback authorizes via dedicated path", async () => {
    const session = fallbackAuthSession();
    const u = session.decision_understanding!;
    const fb = tryCatalogFallbackForOpenBlocking({
      dc: session.decision_context!,
      blueprint: session.decision_blueprint!,
      understanding: u,
      budget: u.budget,
      now: NOW,
      scoring_path: "r2-fu1-primary",
    });
    assert.ok(fb.plan, `fallback required, last_reject=${fb.last_reject}`);
    const seed = fb.plan!;
    session.adaptive_ask_plan = seed;
    session.decision_understanding = {
      ...u,
      next_question_plan: seed,
      last_sent_question: {
        question_text: seed.question_text,
        plan_id: seed.plan_id,
        direction_id: seed.direction_id,
        dir_ids: seed.dir_ids,
        ddr_ids: seed.ddr_ids,
        fact_role_codes: seed.fact_role_codes,
        turn_id: "turn_last_fb",
        conflict_clarification: null,
      },
    };
    const legalPre = buildLegalCandidatesForUnderstanding({
      session,
      plan: seed,
      locale: "zh",
    });
    assert.equal(legalPre[0]?.candidate_id, seed.candidate_id);
    const observe: NonNullable<
      import("../lib/poju/decision-intake/adaptive-turn").AdaptiveTurnTestHooks["formalAskFinalValidationInject"]
    >["__observe"] = {};
    const needId = (seed.need_ids ?? [])[0]!;
    assert.ok(needId);
    const turn = await runAdaptiveQuestionTurn({
      session,
      statement: "",
      source_turn_id: "turn_fu1_primary_fb",
      now: NOW,
      locale: "zh",
      init_only: true,
      test_hooks: {
        dcCollectPersist: commitPersist(),
        formalAskFinalValidationInject: {
          seed_catalog_fallback_plan: seed,
          __observe: observe,
        },
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          const block = Array.isArray(payload.legal_candidates)
            ? payload.legal_candidates
            : [];
          const hit = block.find(
            (c) =>
              c &&
              typeof c === "object" &&
              String((c as { candidate_id?: string }).candidate_id) ===
                seed.candidate_id,
          );
          assert.ok(hit, "Primary USER must expose seeded cq_fallback_*");
          return lunaOk(
            JSON.stringify(
              jointPrimary({
                marker: "FU1_PRIMARY:",
                prefs: [
                  {
                    candidate_id: seed.candidate_id,
                    question_text: `Primary wording ${seed.candidate_id}`,
                    rationale: "select_fallback",
                  },
                ],
                path: {
                  selected_candidate_id: seed.candidate_id,
                  selected_need_id: needId,
                  selection_reason: "primary_selected",
                },
              }),
            ),
          );
        },
      },
    });
    assert.notEqual(
      turn.ask_error?.includes("candidate_not_in_ranked_set"),
      true,
      `must not reject ranked-set: ${turn.ask_error}`,
    );
    assert.equal(observe.need_authorized, true);
    assert.equal(observe.ranked_ran, false, "fallback must skip ordinary rank");
    assert.equal(observe.ranked_hit, true);
    assert.equal(observe.plan_builder_ran, true);
    assert.equal(observe.plan_validation_ok, true);
    assert.ok(turn.authorized_question, `auth failed: ${turn.ask_error}`);
    assert.ok(turn.plan);
    assert.equal(turn.plan!.candidate_id, seed.candidate_id);
    assert.ok(isCatalogFallbackCandidateId(turn.plan!.candidate_id));
    const path = turn.understanding?.investigation_path;
    assert.ok(path);
    assert.equal(path!.selected_candidate_id, turn.plan!.candidate_id);
    assert.ok(path!.selected_need_id);
    const sessionPath = turn.session.decision_understanding?.investigation_path;
    assert.ok(sessionPath);
    assert.equal(sessionPath!.selected_candidate_id, path!.selected_candidate_id);
    assert.equal(sessionPath!.selected_need_id, path!.selected_need_id);
    assert.equal(sessionPath!.context_id, path!.context_id);
    assert.equal(sessionPath!.context_version, path!.context_version);
    assert.equal(sessionPath!.blueprint_version, path!.blueprint_version);
  });

  await check("FU1: Code Gate catalog fallback authorizes via dedicated path", async () => {
    const session = fallbackAuthSession();
    const u = session.decision_understanding!;
    const fb = tryCatalogFallbackForOpenBlocking({
      dc: session.decision_context!,
      blueprint: session.decision_blueprint!,
      understanding: u,
      budget: u.budget,
      now: NOW,
      scoring_path: "r2-fu1-gate",
    });
    assert.ok(fb.plan, `fallback required, last_reject=${fb.last_reject}`);
    const seed = fb.plan!;
    const observe: NonNullable<
      import("../lib/poju/decision-intake/adaptive-turn").AdaptiveTurnTestHooks["formalAskFinalValidationInject"]
    >["__observe"] = {};
    const turn = await runAdaptiveQuestionTurn({
      session,
      statement: "",
      source_turn_id: "turn_fu1_gate_fb",
      now: NOW,
      locale: "zh",
      init_only: true,
      test_hooks: {
        dcCollectPersist: commitPersist(),
        formalAskFinalValidationInject: {
          seed_catalog_fallback_plan: seed,
          __observe: observe,
        },
        primaryQaLunaCaller: async () =>
          lunaOk(
            JSON.stringify(
              jointPrimary({
                marker: "FU1_GATE:",
                prefs: [],
                path: {
                  selected_candidate_id: null,
                  selected_need_id: null,
                  selection_reason: "",
                },
              }),
            ),
          ),
      },
    });
    assert.notEqual(
      String(turn.ask_error ?? "").includes("candidate_not_in_ranked_set"),
      true,
    );
    assert.equal(observe.need_authorized, true);
    assert.equal(observe.ranked_ran, false);
    assert.equal(observe.plan_builder_ran, true);
    assert.equal(observe.plan_validation_ok, true);
    assert.ok(turn.authorized_question, `gate auth failed: ${turn.ask_error}`);
    assert.ok(turn.plan);
    assert.equal(turn.plan!.candidate_id, seed.candidate_id);
    assert.ok(
      seed.dir_ids.every((d) =>
        blockingNeedsOf(turn.understanding!).some((n) => n.dir_id === d),
      ),
      "authorized only for current blocking Need DIR",
    );
    const path = turn.understanding?.investigation_path;
    const sessionPath = turn.session.decision_understanding?.investigation_path;
    assert.ok(path && sessionPath);
    assert.equal(path!.selected_candidate_id, turn.plan!.candidate_id);
    assert.equal(sessionPath!.selected_candidate_id, path!.selected_candidate_id);
    assert.equal(sessionPath!.selected_need_id, path!.selected_need_id);
  });

  await check("FU1: stale catalog fallback rejected (current-state authority)", () => {
    const session = baseSession([
      dir("DIR-DEF-QUESTION", "unknown"),
      dir("DIR-STATUS-QUO", "unknown"),
      dir("DIR-OPT-ON-TABLE", "unknown"),
    ]);
    const u = session.decision_understanding!;
    const blocking = blockingNeedsOf(u);
    assert.ok(blocking.length >= 1);
    const fb = tryCatalogFallbackForOpenBlocking({
      dc: session.decision_context!,
      blueprint: session.decision_blueprint!,
      understanding: u,
      budget: u.budget,
      now: NOW,
      scoring_path: "r2-fu1-stale",
    });
    assert.ok(fb.plan, `fallback required, last_reject=${fb.last_reject}`);
    const live = fb.plan!;
    const dirId = live.dir_ids[0]!;

    const reject = (
      label: string,
      plan: AdaptiveQuestionPlan,
      overrides?: {
        dc?: DecisionContext;
        budget?: UnderstandingState["budget"];
        blocking?: typeof blocking;
      },
    ) => {
      const r = validateCatalogFallbackPlanForInput({
        plan,
        dc: overrides?.dc ?? session.decision_context!,
        blueprint: session.decision_blueprint!,
        budget: overrides?.budget ?? u.budget,
        blocking_needs: overrides?.blocking ?? blocking,
      });
      assert.equal(r.ok, false, label);
      const auth = authorizeCatalogFallbackAskFromCurrentState({
        plan,
        dc: overrides?.dc ?? session.decision_context!,
        blueprint: session.decision_blueprint!,
        budget: overrides?.budget ?? u.budget,
        blocking_needs: overrides?.blocking ?? blocking,
        now: NOW,
        scoring_path: "r2-fu1-stale-auth",
      });
      assert.equal(auth.ok, false, `${label} auth`);
    };

    reject("known DIR", live, {
      dc: {
        ...session.decision_context!,
        dirs: session.decision_context!.dirs.map((d) =>
          d.dir_id === dirId ? { ...d, current_state: "known" as const } : d,
        ),
      },
    });
    reject("DIR left Blueprint", {
      ...live,
      dir_ids: ["DIR-NOT-IN-BLUEPRINT"],
      candidate_id: "cq_fallback_DIR-NOT-IN-BLUEPRINT",
    });
    reject("blocking Need gone", live, { blocking: [] });
    reject("DDR stale", { ...live, ddr_ids: ["DDR_TOTALLY_WRONG"] });
    reject("Need IDs stale", { ...live, need_ids: ["need:dc:NOT-REAL"] });
    reject("roles stale", {
      ...live,
      fact_role_codes: ["v1/dir/x/role/nope"],
    });
    reject("depth exhausted", live, {
      budget: {
        ...u.budget,
        depth_by_dir: {
          ...u.budget.depth_by_dir,
          [dirId]: session.decision_blueprint!.question_budget.depth_per_direction,
        },
      },
    });
    reject("hard budget insufficient", live, {
      budget: { ...u.budget, remaining_hard_budget: 0 },
    });
    reject("gate priority stale", {
      ...live,
      gate_class: live.gate_class === "P0" ? "P2" : "P0",
    });
    reject("decision importance stale", {
      ...live,
      decision_value:
        live.decision_value === "decision_critical" ? "supporting" : "decision_critical",
    });
    // Prefix alone is not enough.
    assert.equal(
      validateCatalogFallbackPlanForInput({
        plan: {
          ...live,
          candidate_id: "cq_fallback_DIR-FAKE-NOT-REAL",
          dir_ids: ["DIR-FAKE-NOT-REAL"],
        },
        dc: session.decision_context!,
        blueprint: session.decision_blueprint!,
        budget: u.budget,
        blocking_needs: blocking,
      }).ok,
      false,
    );
  });

  await check("Budget/depth lifecycle: exhaust real depth cap then drop from L2+INPUT", () => {
    const session = baseSession(ASKABLE_DIRS.map((d) => dir(d, "unknown")));
    const bp = session.decision_blueprint!;
    const depthCap = bp.question_budget.depth_per_direction;
    assert.ok(depthCap >= 2, `expected real depth cap ≥2, got ${depthCap}`);
    const l2Before = preparePlannableIntakeCandidates({
      dc: session.decision_context!,
      blueprint: bp,
      budget: session.decision_understanding!.budget,
    });
    const first = l2Before[0]!;
    const rankedSnapshot = l2Before.map((c) => c.candidate_id);
    let budget = session.decision_understanding!.budget;
    let working: POJUSessionState = {
      ...session,
      decision_understanding: {
        ...session.decision_understanding!,
        budget,
      },
    };
    for (let i = 0; i < depthCap; i += 1) {
      const plan = planFromCand(first, {
        plan_id: `qp_depth_life_${first.candidate_id}_${i}`,
        depth: (budget.depth_by_dir[first.dir_ids[0]!] ?? 0) + 1,
        remaining_hard_budget: budget.remaining_hard_budget,
        question_text: `depth lifecycle ask ${i + 1} for ${first.dir_ids[0]}?`,
      });
      const attached = attachAuthorizedAssistantQuestion(
        working,
        plan,
        `turn_depth_${i}`,
        NOW,
      );
      assert.equal(
        attached.attached,
        true,
        `attach ${i} failed: ${attached.block_reason}`,
      );
      working = attached.session;
      budget = working.decision_understanding!.budget;
      assert.equal(
        budget.depth_by_dir[first.dir_ids[0]!] ?? 0,
        i + 1,
        `depth after ask ${i + 1}`,
      );
    }
    assert.equal(
      budget.depth_by_dir[first.dir_ids[0]!],
      depthCap,
      "depth must reach configured cap",
    );
    const l2After = preparePlannableIntakeCandidates({
      dc: working.decision_context!,
      blueprint: bp,
      budget,
    });
    assert.equal(
      l2After.some((c) => c.candidate_id === first.candidate_id),
      false,
      "exhausted candidate must leave L2",
    );
    working.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "r2-depth-lifecycle",
      selected_candidate_id: first.candidate_id,
      ranked_candidate_ids: rankedSnapshot,
      unresolved_counts: {},
      gap_types: {},
    };
    working.adaptive_ask_plan = null;
    working.decision_understanding = {
      ...working.decision_understanding!,
      budget,
    };
    const legal = buildLegalCandidatesForUnderstanding({
      session: working,
      plan: null,
      locale: "zh",
    });
    assert.equal(
      legal.some((c) => c.candidate_id === first.candidate_id),
      false,
      "exhausted candidate must not re-enter INPUT",
    );
    assert.ok(legal.every((c) => l2After.some((p) => p.candidate_id === c.candidate_id)));
    const survivingRanked = rankedSnapshot.filter((id) =>
      l2After.some((c) => c.candidate_id === id),
    );
    assert.deepEqual(
      legal
        .slice(0, Math.min(legal.length, survivingRanked.length))
        .map((c) => c.candidate_id),
      survivingRanked.slice(0, Math.min(legal.length, survivingRanked.length)),
    );
  });

  await check("Budget-restricted L2: only blocking candidates when hard budget tight", () => {
    const session = baseSession(ASKABLE_DIRS.map((d) => dir(d, "unknown")));
    const bp = session.decision_blueprint!;
    const dc = {
      ...session.decision_context!,
      dirs: session.decision_context!.dirs.map((d, i) =>
        i === 0
          ? d
          : { ...d, may_affect_p5_ranking: false },
      ),
    };
    const inventory = buildIntakeCandidatesFromDc(dc, bp);
    const blockingDirs = new Set(
      dc.dirs
        .filter(
          (d) => d.id_lifecycle === "active" && d.may_affect_p5_ranking !== false,
        )
        .map((d) => d.dir_id),
    );
    const blockingCandidates = inventory.filter((c) =>
      c.dir_ids.some((id) => blockingDirs.has(id)),
    );
    const supporting = inventory.filter(
      (c) => !c.dir_ids.some((id) => blockingDirs.has(id)),
    );
    assert.ok(blockingCandidates.length > 0);
    assert.ok(supporting.length > 0);
    const openBlockingDirs = new Set(
      blockingCandidates.flatMap((c) =>
        c.dir_ids.filter((id) => blockingDirs.has(id)),
      ),
    );
    const budget = {
      ...defaultBudget(session, bp),
      remaining_hard_budget: openBlockingDirs.size,
    };
    assert.ok(budget.remaining_hard_budget <= openBlockingDirs.size);
    const plannable = preparePlannableIntakeCandidates({ dc, blueprint: bp, budget });
    assert.deepEqual(
      plannable.map((c) => c.candidate_id).sort(),
      blockingCandidates.map((c) => c.candidate_id).sort(),
    );
    assert.ok(
      plannable.every((c) => c.dir_ids.some((id) => blockingDirs.has(id))),
    );
    assert.equal(
      plannable.some((c) => supporting.some((s) => s.candidate_id === c.candidate_id)),
      false,
    );
    const rankedWithSupport = [
      ...supporting.map((c) => c.candidate_id),
      ...plannable.map((c) => c.candidate_id),
    ];
    const legal = buildLegalCandidatesForUnderstanding({
      session: {
        ...session,
        decision_context: dc,
        decision_understanding: {
          ...session.decision_understanding!,
          budget,
        },
        intake_ask_plan: {
          scored_at: NOW,
          scoring_path: "r2-budget-restrict",
          selected_candidate_id: null,
          ranked_candidate_ids: rankedWithSupport,
          unresolved_counts: {},
          gap_types: {},
        },
        adaptive_ask_plan: null,
      },
      plan: null,
      locale: "zh",
    });
    assert.ok(legal.length > 0);
    assert.ok(
      legal.every((c) => plannable.some((p) => p.candidate_id === c.candidate_id)),
      "INPUT backfill must not reintroduce excluded supporting candidates",
    );
    assert.equal(
      legal.some((c) => supporting.some((s) => s.candidate_id === c.candidate_id)),
      false,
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
