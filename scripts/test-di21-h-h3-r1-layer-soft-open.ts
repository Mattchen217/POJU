/**
 * DI21-H H3-R1 / FU1–FU4 — End-to-end Intake Layer soft-open (strict proofs).
 *
 *   pnpm exec tsx scripts/test-di21-h-h3-r1-layer-soft-open.ts
 *
 * FU4: blocking Need identity keys require non-empty need_id (no empty-string pass).
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createInitialAgentState } from "../lib/poju/agent-state";
import {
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
  clarificationQuestionText,
  bindConflictClarificationToPlan,
} from "../lib/poju/decision-intake/conflict-clarification";
import {
  INVESTIGATION_REPORT_MAP,
  intakeLayerForDir,
} from "../lib/poju/decision-intake/investigation-report-map";
import { reportInformationNeedsForDirIds } from "../lib/poju/decision-intake/report-information-needs.v1";
import {
  needEligibleForImmediateAsk,
  storeInvestigationPath,
} from "../lib/poju/decision-intake/report-need-primary-contract";
import type {
  AdaptiveQuestionPlan,
  NeedItem,
  UnderstandingState,
} from "../lib/poju/decision-intake/types";
import { buildUnderstandingState } from "../lib/poju/decision-intake/understanding-state";
import type { POJUSessionState } from "../lib/poju/types";
import { testSessionState } from "./fixtures/intake-r6-session";
import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";

installIntakeR6TestGlobals("dev_di21_h_h3_r1_fu4");
bindClarificationCasApi({
  reserveClarificationClaimCas,
  releaseClarificationClaimCas,
});

const NOW = "2026-12-09T17:00:00.000Z";
const NATURAL = "H3R1FU1_NATURAL:先把关键信息说清楚。";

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

function dir(
  dir_id: string,
  state: "unknown" | "known" | "conflict",
  role?: string,
) {
  return {
    dir_id,
    need: dir_id,
    why: `Needed for ${dir_id}`,
    required_fact_roles: [role ?? roleFor(dir_id)],
    current_state: state,
    partial_satisfaction: false,
    agenda_item_ids: [] as string[],
    id_lifecycle: "active" as const,
    may_affect_p5_ranking: true,
  };
}

function draftDc(input: {
  dirs: ReturnType<typeof dir>[];
  definition?: DecisionContext["definition"];
  reality_facts?: DecisionContext["reality_facts"];
  conflicts?: DecisionContext["conflicts"];
}): DecisionContext {
  return {
    context_id: "ctx_di21_h_h3_r1_fu1",
    version: 1,
    status: "draft",
    content_hash: "h_fu1",
    created_at: NOW,
    updated_at: NOW,
    reality_facts: input.reality_facts ?? [],
    constraints: [],
    hypotheses: [],
    conflicts: input.conflicts ?? [],
    dirs: input.dirs,
    definition: input.definition ?? {
      concrete_event: null,
      stakes: null,
      desired_outcome: null,
      decision_question: "Leave job?",
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
  } as DecisionContext;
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

type LegalCand = {
  candidate_id: string;
  dir_ids: string[];
  need_ids: string[];
  intake_layer: string | null;
};

/** Legacy Understanding / Code Gate candidate shape (must NOT appear on Primary USER). */
function legalCands(payload: Record<string, unknown>): LegalCand[] {
  const block = payload.legal_candidates;
  if (!Array.isArray(block)) return [];
  return block
    .map((c) => {
      if (!c || typeof c !== "object") return null;
      const o = c as Record<string, unknown>;
      const candidate_id = String(o.candidate_id ?? "").trim();
      if (!candidate_id) return null;
      return {
        candidate_id,
        dir_ids: Array.isArray(o.dir_ids) ? o.dir_ids.map(String) : [],
        need_ids: Array.isArray(o.need_ids)
          ? o.need_ids.map(String).filter(Boolean)
          : [],
        intake_layer:
          typeof o.intake_layer === "string" ? o.intake_layer : null,
      };
    })
    .filter((x): x is LegalCand => Boolean(x));
}

/** H5-R5-R3: Primary USER projects full SSOT Needs (no legal candidate pool). */
type PrimarySsotNeed = {
  need_id: string;
  dir_ids: string[];
  source_kind: string;
  ask_policy: string;
  applicability: string;
};

function assertPrimaryUserHasNoCandidatePool(payload: Record<string, unknown>) {
  assert.equal(
    Object.prototype.hasOwnProperty.call(payload, "legal_candidates"),
    false,
    "Primary USER must not include legal_candidates",
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(payload, "legal_candidate_ids_presort"),
    false,
    "Primary USER must not include legal_candidate_ids_presort",
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      payload,
      "investigation_selection_bound_to_legal_candidates",
    ),
    false,
    "Primary USER must not include investigation_selection_bound_to_legal_candidates",
  );
}

function primarySsotNeeds(payload: Record<string, unknown>): PrimarySsotNeed[] {
  const block = payload.report_information_needs;
  assert.ok(
    block && typeof block === "object",
    "Primary USER must include report_information_needs",
  );
  const needs = (block as Record<string, unknown>).needs;
  assert.ok(Array.isArray(needs) && needs.length > 0, "SSOT needs must be non-empty");
  return needs
    .map((n) => {
      if (!n || typeof n !== "object") return null;
      const o = n as Record<string, unknown>;
      const need_id = String(o.need_id ?? "").trim();
      if (!need_id) return null;
      return {
        need_id,
        dir_ids: Array.isArray(o.dir_ids) ? o.dir_ids.map(String) : [],
        source_kind: String(o.source_kind ?? ""),
        ask_policy: String(o.ask_policy ?? ""),
        applicability: String(o.applicability ?? ""),
      };
    })
    .filter((x): x is PrimarySsotNeed => Boolean(x));
}

function intakeLayerForNeed(need: PrimarySsotNeed): string | null {
  for (const dirId of need.dir_ids) {
    const layer = intakeLayerForDir(dirId);
    if (layer) return layer;
  }
  return null;
}

function blueprintDirIdSet(payload: Record<string, unknown>): Set<string> {
  const bp = payload.decision_blueprint;
  if (!bp || typeof bp !== "object") return new Set();
  const ids = (bp as Record<string, unknown>).dir_ids;
  if (!Array.isArray(ids)) return new Set();
  return new Set(ids.map(String));
}

function pickAskableNeedForLayer(
  needs: readonly PrimarySsotNeed[],
  layer: string,
  blueprintDirs: ReadonlySet<string>,
): PrimarySsotNeed | null {
  return (
    needs.find(
      (n) =>
        n.source_kind === "decision_context" &&
        n.ask_policy === "ask_if_material" &&
        n.applicability !== "system_derived" &&
        intakeLayerForNeed(n) === layer &&
        n.dir_ids.length > 0 &&
        n.dir_ids.every((d) => blueprintDirs.has(d)),
    ) ?? null
  );
}

function pickAskableNeedWithDir(
  needs: readonly PrimarySsotNeed[],
  dirId: string,
  blueprintDirs?: ReadonlySet<string>,
): PrimarySsotNeed | null {
  return (
    needs.find(
      (n) =>
        n.source_kind === "decision_context" &&
        n.ask_policy === "ask_if_material" &&
        n.applicability !== "system_derived" &&
        n.dir_ids.includes(dirId) &&
        (!blueprintDirs || n.dir_ids.every((d) => blueprintDirs.has(d))),
    ) ?? null
  );
}

function jointJson(args: {
  prefs: Array<{
    candidate_id: string;
    question_text: string;
    rationale: string;
  }>;
  path?: {
    formal_question: string | null;
    selected_need_id: string | null;
    selection_reason: string;
  };
  layerHint?: string;
  problemSufficient?: boolean;
  desiredSufficient?: boolean;
  /** When true (init_only), omit answer_interpretation so parser fills default. */
  initOnly?: boolean;
}) {
  return {
    ...(args.initOnly
      ? {}
      : {
          answer_interpretation: {
            classification: "clear_answer",
            extracted_items: [],
            unresolved_aspects: [],
            explanation: "continue",
          },
        }),
    understanding: {
      current_understanding_narrative:
        "用户决策仍在收集关键事实，当前路径需要继续调查。",
      understood_labels: [],
      need_to_understand: [],
      problem_understanding_assessment: {
        statement: args.problemSufficient ? "问题已较清楚" : "问题仍需澄清",
        supporting_fact_ids: [],
        unresolved_ambiguities: args.problemSufficient ? [] : ["decision_question"],
        sufficient_proposal: Boolean(args.problemSufficient),
      },
      desired_outcome_assessment: {
        statement: args.desiredSufficient ? "期望已较清楚" : "期望仍需澄清",
        supporting_fact_ids: [],
        unresolved_ambiguities: args.desiredSufficient ? [] : ["desired_outcome"],
        sufficient_proposal: Boolean(args.desiredSufficient),
      },
      report_coverage_assessment: {
        missing_required_sections: ["01"],
        notes: "",
      },
      current_intake_layer: args.layerHint ?? "problem_understanding",
    },
    report_need_assessment: [],
    investigation_path: {
      current_focus: "keep-focus",
      selected_need_id: args.path?.selected_need_id ?? null,
      formal_question: args.path?.formal_question ?? null,
      selection_reason: args.path?.selection_reason ?? "",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      next_focus_hints: ["hint-fu1"],
    },
    question_preferences: args.prefs,
    response: {
      response_text: NATURAL,
      suggested_replies: [
        { label: "继续", value: "继续补充" },
        { label: "不清楚", value: "还不清楚" },
      ],
    },
    pending_control_resolution: null,
    pending_answer_resolution: null,
    // init_only may omit; ordinary hooks need structured protection judgment.
    ...(args.initOnly
      ? { intake_protection_resolution: null }
      : {
          intake_protection_resolution: {
            kind: "valid_answer",
            evidence_summary: "h3_r1_default_valid_answer",
          },
        }),
  };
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

function assertSessionPathEqualsReturned(turn: {
  understanding: UnderstandingState | null;
  session: POJUSessionState;
}) {
  const path = turn.understanding?.investigation_path;
  assert.ok(path, "returned Path must exist");
  const sessionPath = turn.session.decision_understanding?.investigation_path;
  assert.ok(sessionPath, "Session Path must exist");
  assert.equal(sessionPath.formal_question, path.formal_question);
  assert.equal(sessionPath.selected_need_id, path.selected_need_id);
  assert.equal(sessionPath.current_focus, path.current_focus);
  assert.equal(sessionPath.context_id, path.context_id);
  assert.equal(sessionPath.context_version, path.context_version);
  assert.equal(sessionPath.blueprint_version, path.blueprint_version);
  assert.equal(
    sessionPath.report_information_needs_version,
    path.report_information_needs_version,
  );
}

function baseSession(input: {
  original_question: string;
  dc: DecisionContext;
}): POJUSessionState {
  const agent = createInitialAgentState({
    original_question: input.original_question,
  });
  agent.current_phase = "collecting_context";
  const withBp = ensureDecisionBlueprint(
    testSessionState("sess_h3_r1_fu1", NOW, {
      original_question: input.original_question,
      has_profile: true,
      agent_v2: agent,
      control_plane: createDefaultControlPlane("collecting_context"),
      decision_context: input.dc,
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

/** A3: short question keeps problem_understanding; desired dirs remain unknown. */
function sessionProblemLayer(): POJUSessionState {
  return baseSession({
    original_question: "Leave job?",
    dc: draftDc({
      dirs: [
        dir("DIR-DEF-QUESTION", "unknown"),
        dir("DIR-STATUS-QUO", "unknown"),
        dir("DIR-OPT-CONSTRAINTS", "unknown"),
        dir("DIR-DEF-PRIORITIES", "unknown"),
        dir("DIR-OPT-ON-TABLE", "unknown"),
      ],
      definition: {
        concrete_event: null,
        stakes: null,
        desired_outcome: null,
        decision_question: "Leave job?",
        goal_priorities: [],
        unacceptable_outcomes: [],
      },
    }),
  });
}

/** Sorted unique identity keys for must_continue DIR-based Needs. */
function blockingNeedIdentityKeys(
  items: readonly NeedItem[] | undefined,
): string[] {
  const keys = (items ?? [])
    .filter(
      (n): n is Extract<NeedItem, { kind: "dir_based" }> =>
        n.kind === "dir_based" && n.must_continue === true,
    )
    .map((n) => {
      const needId = n.need_id?.trim();
      assert.ok(
        needId,
        `blocking DIR Need ${n.dir_id} must have a non-empty need_id`,
      );
      return `${needId}|${n.dir_id}`;
    });
  return [...new Set(keys)].sort();
}

/**
 * FU2/FU3 D3: early problem layer + blocking Need, but zero selectable formal candidates.
 * All Blueprint DIRs are already on DC (so band activation cannot seed new rows);
 * unknown dirs keep empty required_fact_roles so buildIntakeCandidatesFromDc
 * yields []. STATUS stays known. Uses real Blueprint / SSOT — no fake Needs.
 *
 * FU3: seed a version-valid investigation_path with null selected pair so the
 * planner_blocked early-layer path can prove H2-R6 Path/Session equality
 * (Primary stash is not enrich-applied when outcome is planner_blocked).
 */
function sessionEarlyLayerNoSelectableCandidate(): POJUSessionState {
  const seeded = baseSession({
    original_question: "Leave job?",
    dc: draftDc({
      dirs: [
        dir("DIR-DEF-QUESTION", "unknown"),
        dir("DIR-STATUS-QUO", "known"),
      ],
      definition: {
        concrete_event: null,
        stakes: null,
        desired_outcome: null,
        decision_question: "Leave job?",
        goal_priorities: [],
        unacceptable_outcomes: [],
      },
    }),
  });
  const bp = seeded.decision_blueprint!;
  const onDc = new Set(seeded.decision_context!.dirs.map((d) => d.dir_id));
  const extra = bp.dir_ids
    .filter((id) => !onDc.has(id))
    .map((id) => dir(id, "unknown"));
  const dc = {
    ...seeded.decision_context!,
    dirs: [
      ...seeded.decision_context!.dirs.map((d) =>
        d.dir_id === "DIR-STATUS-QUO"
          ? {
              ...d,
              current_state: "known" as const,
              required_fact_roles: ["status_quo"],
            }
          : {
              ...d,
              current_state: "unknown" as const,
              required_fact_roles: [] as string[],
            },
      ),
      ...extra.map((d) => ({
        ...d,
        current_state: "unknown" as const,
        required_fact_roles: [] as string[],
      })),
    ],
  };
  const session = { ...seeded, decision_context: dc };
  const understanding0 = buildUnderstandingState({
    session,
    blueprint: bp,
    now: NOW,
  });
  const understanding: UnderstandingState = {
    ...understanding0,
    investigation_path: storeInvestigationPath({
      path: {
        current_focus: "keep-focus",
        selected_need_id: null,
        formal_question: null,
        selection_reason: "",
        deferred_need_ids: [],
        not_relevant_need_ids: [],
        already_sufficient_need_ids: [],
        insufficient_evidence_need_ids: [],
        topic_reassessment_required: false,
        next_focus_hints: ["hint-fu3"],
      },
      understanding: understanding0,
      now: NOW,
    }),
  };
  return {
    ...session,
    locked_output_locale: "zh",
    decision_understanding: understanding,
    adaptive_ask_plan: null,
  };
}

/** A4: problem grounded; desired missing → desired_outcome layer. */
function sessionDesiredLayer(): POJUSessionState {
  return baseSession({
    original_question: "Should I leave my current job now?",
    dc: draftDc({
      dirs: [
        dir("DIR-DEF-QUESTION", "known"),
        dir("DIR-STATUS-QUO", "known"),
        dir("DIR-DEF-OUTCOME", "unknown"),
        dir("DIR-OPT-ON-TABLE", "unknown"),
        dir("DIR-OPT-CONSTRAINTS", "unknown"),
      ],
      reality_facts: [
        {
          fact_id: "rf_q",
          statement: "User is deciding whether to leave the current job",
          status: "confirmed",
          verification_level: "user_stated",
          source_turn_id: "t0",
          related_dir_ids: ["DIR-DEF-QUESTION"],
          fact_roles: ["situation"],
          created_at: NOW,
          updated_at: NOW,
        } as never,
        {
          fact_id: "rf_st",
          statement: "Current role is high pressure with limited growth",
          status: "confirmed",
          verification_level: "user_stated",
          source_turn_id: "t0",
          related_dir_ids: ["DIR-STATUS-QUO"],
          fact_roles: ["status_quo"],
          created_at: NOW,
          updated_at: NOW,
        } as never,
      ],
      definition: {
        concrete_event: "leave job decision",
        stakes: "career risk",
        desired_outcome: null,
        decision_question: "Should I leave my current job now?",
        goal_priorities: [],
        unacceptable_outcomes: [],
      },
    }),
  });
}

/** B2: almost all dirs known → delivery_ready → final_understanding_review. */
function sessionFinalReview(): POJUSessionState {
  const dirs = ASKABLE_DIRS.map((d, i) =>
    dir(d, i === ASKABLE_DIRS.length - 1 ? "unknown" : "known"),
  );
  return baseSession({
    original_question: "Should I leave my current job now?",
    dc: draftDc({
      dirs,
      definition: {
        concrete_event: "leave job",
        stakes: "career",
        desired_outcome: "Find sustainable next step without burnout",
        decision_question: "Should I leave my current job now?",
        goal_priorities: ["health"],
        unacceptable_outcomes: ["burnout"],
      },
    }),
  });
}

function sessionManyUnknownDirs(): POJUSessionState {
  return baseSession({
    original_question: "Should I leave my current job now?",
    dc: draftDc({
      dirs: ASKABLE_DIRS.map((d) => dir(d, "unknown")),
      definition: {
        concrete_event: null,
        stakes: null,
        desired_outcome: null,
        decision_question: "Should I leave my current job now?",
        goal_priorities: [],
        unacceptable_outcomes: [],
      },
    }),
  });
}

async function main() {
  console.log("DI21-H H3-R1-FU4 strict soft-open proofs");
  console.log(`  askable SSOT DIRs available: ${ASKABLE_DIRS.length}`);
  assert.ok(
    ASKABLE_DIRS.length >= 9,
    `need ≥9 real askable DIRs, got ${ASKABLE_DIRS.length}`,
  );

  await check("static: adaptive-turn has no Layer hard-filter calls", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "lib/poju/decision-intake/adaptive-turn.ts"),
      "utf8",
    );
    assert.equal(source.includes("candidateAllowedForIntakeLayer"), false);
    assert.equal(source.includes("intake_layer_mismatch"), false);
  });

  await check("A1: legal set includes desired under problem layer hint", () => {
    const session = sessionProblemLayer();
    assert.equal(
      session.decision_understanding?.current_intake_layer,
      "problem_understanding",
    );
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan: session.adaptive_ask_plan ?? null,
      intake_layer: "problem_understanding",
      locale: "zh",
    });
    assert.ok(legal.some((c) => c.intake_layer === "desired_outcome"));
  });

  await check("A2: legal set includes report_details under desired layer hint", () => {
    const session = sessionDesiredLayer();
    assert.equal(
      session.decision_understanding?.current_intake_layer,
      "desired_outcome",
    );
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan: session.adaptive_ask_plan ?? null,
      intake_layer: "desired_outcome",
      locale: "zh",
    });
    assert.ok(legal.some((c) => c.intake_layer === "report_details"));
  });

  await check("A3: STRICT cross-layer problem→desired authorizes on production path", async () => {
    let observedCodeLayer: string | null = null;
    let observedPickLayer: string | null = null;
    let observedNeedId: string | null = null;
    const turn = await runAdaptiveQuestionTurn({
      session: sessionProblemLayer(),
      statement: "",
      source_turn_id: "turn_fu1_a3",
      now: NOW,
      locale: "zh",
      init_only: true,
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          assertPrimaryUserHasNoCandidatePool(payload);
          const tc = payload.turn_control as Record<string, unknown> | undefined;
          observedCodeLayer =
            typeof tc?.current_intake_layer === "string"
              ? tc.current_intake_layer
              : null;
          assert.equal(
            observedCodeLayer,
            "problem_understanding",
            "Primary USER current_intake_layer must be problem_understanding",
          );
          const needs = primarySsotNeeds(payload);
          const bpDirs = blueprintDirIdSet(payload);
          const pick = pickAskableNeedForLayer(needs, "desired_outcome", bpDirs);
          assert.ok(
            pick,
            "Primary SSOT needs must include a Blueprint-legal askable desired_outcome Need",
          );
          observedPickLayer = intakeLayerForNeed(pick!);
          observedNeedId = pick!.need_id;
          assert.notEqual(
            observedPickLayer,
            observedCodeLayer,
            "selected Need layer must differ from code layer",
          );
          return lunaOk(
            JSON.stringify(
              jointJson({
                prefs: [],
                path: {
                  formal_question: "请补充与当前决策判断相关的关键信息。",
                  selected_need_id: pick!.need_id,
                  selection_reason: "primary_selected",
                },
                layerHint: "problem_understanding",
                problemSufficient: false,
                desiredSufficient: false,
                initOnly: true,
              }),
            ),
          );
        },
      },
    });
    assert.equal(observedCodeLayer, "problem_understanding");
    assert.equal(observedPickLayer, "desired_outcome");
    assert.ok(observedNeedId);
    assert.ok(turn.authorized_question, "cross-layer must authorize");
    assert.ok(turn.plan);
    assert.equal(turn.plan!.candidate_id.startsWith("cq_fallback_"), false);
    const path = turn.understanding?.investigation_path;
    assert.ok(path?.formal_question);
    assert.equal(path?.selected_need_id, observedNeedId);
    assert.equal(
      needEligibleForImmediateAsk({
        need_id: path!.selected_need_id!,
        assessment: turn.understanding?.report_need_assessment?.items ?? [],
        blueprint: turn.session.decision_blueprint,
      }),
      true,
    );
    assertSessionPathEqualsReturned(turn);
    console.log(
      `    A3 layers: code=${observedCodeLayer} pick=${observedPickLayer} need=${observedNeedId} plan=${turn.plan!.candidate_id}`,
    );
  });

  await check("A4: STRICT cross-layer desired→report_details authorizes", async () => {
    let observedCodeLayer: string | null = null;
    let observedPickLayer: string | null = null;
    let observedNeedId: string | null = null;
    const turn = await runAdaptiveQuestionTurn({
      session: sessionDesiredLayer(),
      statement: "",
      source_turn_id: "turn_fu1_a4",
      now: NOW,
      locale: "zh",
      init_only: true,
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          assertPrimaryUserHasNoCandidatePool(payload);
          const tc = payload.turn_control as Record<string, unknown> | undefined;
          observedCodeLayer =
            typeof tc?.current_intake_layer === "string"
              ? tc.current_intake_layer
              : null;
          assert.equal(
            observedCodeLayer,
            "desired_outcome",
            "Primary USER current_intake_layer must be desired_outcome",
          );
          const needs = primarySsotNeeds(payload);
          const bpDirs = blueprintDirIdSet(payload);
          const pick = pickAskableNeedForLayer(needs, "report_details", bpDirs);
          assert.ok(
            pick,
            "Primary SSOT needs must include a Blueprint-legal askable report_details Need",
          );
          observedPickLayer = intakeLayerForNeed(pick!);
          observedNeedId = pick!.need_id;
          assert.notEqual(observedPickLayer, observedCodeLayer);
          return lunaOk(
            JSON.stringify(
              jointJson({
                prefs: [],
                path: {
                  formal_question: "请补充与当前决策判断相关的关键信息。",
                  selected_need_id: pick!.need_id,
                  selection_reason: "primary_selected",
                },
                layerHint: "desired_outcome",
                problemSufficient: true,
                desiredSufficient: false,
                initOnly: true,
              }),
            ),
          );
        },
      },
    });
    assert.equal(observedCodeLayer, "desired_outcome");
    assert.equal(observedPickLayer, "report_details");
    assert.ok(observedNeedId);
    assert.ok(turn.authorized_question);
    assert.ok(turn.plan);
    assert.equal(turn.understanding?.investigation_path?.selected_need_id, observedNeedId);
    assert.ok(turn.understanding?.investigation_path?.formal_question);
    assertSessionPathEqualsReturned(turn);
    console.log(
      `    A4 layers: code=${observedCodeLayer} pick=${observedPickLayer} need=${observedNeedId} plan=${turn.plan!.candidate_id}`,
    );
  });

  await check("B1: non-SSOT Primary Need never becomes authorized plan", async () => {
    const illegalNeedId = "need:does:not:exist";
    const illegalFormalQ = "这条问题不应被授权。";
    const turn = await runAdaptiveQuestionTurn({
      session: sessionDesiredLayer(),
      statement: "",
      source_turn_id: "turn_fu1_b1",
      now: NOW,
      locale: "zh",
      init_only: true,
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async () =>
          lunaOk(
            JSON.stringify(
              jointJson({
                prefs: [],
                path: {
                  formal_question: illegalFormalQ,
                  selected_need_id: illegalNeedId,
                  selection_reason: "primary_selected",
                },
                layerHint: "desired_outcome",
                problemSufficient: true,
                initOnly: true,
              }),
            ),
          ),
      },
    });
    // Fail-closed: non-SSOT Need must not authorize; Code Gate must not remapped-pick another Need.
    assert.equal(turn.authorized_question, null);
    assert.equal(turn.plan, null);
    const path = turn.understanding?.investigation_path;
    if (path) {
      assert.equal(path.selected_need_id, null);
      assert.equal(path.formal_question, null);
      assert.notEqual(path.selected_need_id, illegalNeedId);
      assert.notEqual(path.formal_question, illegalFormalQ);
    } else {
      assert.equal(
        turn.session.decision_understanding?.investigation_path
          ?.selected_need_id ?? null,
        null,
      );
      assert.equal(
        turn.session.decision_understanding?.investigation_path
          ?.formal_question ?? null,
        null,
      );
      assert.notEqual(
        turn.session.decision_understanding?.investigation_path
          ?.selected_need_id ?? null,
        illegalNeedId,
      );
    }
  });

  await check("B2: final_understanding_review readiness blocks formal ask (production)", async () => {
    const session = sessionFinalReview();
    assert.equal(
      session.decision_understanding?.current_intake_layer,
      "final_understanding_review",
    );
    assert.equal(session.decision_understanding?.readiness.can_ask, false);
    let primarySawCanAsk: boolean | null = null;
    let primaryLayer: string | null = null;
    let primarySsotCount = -1;
    const turn = await runAdaptiveQuestionTurn({
      session,
      statement: "",
      source_turn_id: "turn_fu1_b2",
      now: NOW,
      locale: "zh",
      init_only: true,
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          assertPrimaryUserHasNoCandidatePool(payload);
          const needs = primarySsotNeeds(payload);
          primarySsotCount = needs.length;
          const tc = payload.turn_control as Record<string, unknown> | undefined;
          primaryLayer =
            typeof tc?.current_intake_layer === "string"
              ? tc.current_intake_layer
              : null;
          primarySawCanAsk = tc?.can_ask === true;
          // can_ask=false: Primary must not emit an ordinary formal Path pair.
          return lunaOk(
            JSON.stringify(
              jointJson({
                prefs: [],
                path: {
                  formal_question: null,
                  selected_need_id: null,
                  selection_reason: "",
                },
                layerHint: "final_understanding_review",
                problemSufficient: true,
                desiredSufficient: true,
                initOnly: true,
              }),
            ),
          );
        },
      },
    });
    assert.equal(primaryLayer, "final_understanding_review");
    assert.equal(primarySawCanAsk, false);
    assert.ok(primarySsotCount > 0, "full report_information_needs must still be present");
    assert.equal(turn.authorized_question, null);
    assert.equal(turn.plan, null);
    const path = turn.understanding?.investigation_path;
    if (path) {
      assert.equal(path.formal_question, null);
      assert.equal(path.selected_need_id, null);
      assertSessionPathEqualsReturned(turn);
    } else {
      // Model parse salvage path may omit Path; formal ask must still be absent.
      assert.equal(
        turn.session.decision_understanding?.investigation_path
          ?.formal_question ?? null,
        null,
      );
      assert.equal(
        turn.session.decision_understanding?.investigation_path
          ?.selected_need_id ?? null,
        null,
      );
    }
    console.log(
      `    B2: layer=${primaryLayer} can_ask=${primarySawCanAsk} ssot=${primarySsotCount} auth=${turn.authorized_question}`,
    );
  });

  await check("C: open conflict clarification stays dedicated on production path", async () => {
    const facts = [
      {
        fact_id: "rf_c1",
        statement: "团队只有三人且资源充足",
        status: "confirmed",
        verification_level: "user_stated",
        source_turn_id: "t_c",
        related_dir_ids: ["DIR-OPT-ON-TABLE"],
        fact_roles: ["option"],
        created_at: NOW,
        updated_at: NOW,
      } as never,
      {
        fact_id: "rf_c2",
        statement: "团队有二十人且严重短缺",
        status: "confirmed",
        verification_level: "user_stated",
        source_turn_id: "t_c",
        related_dir_ids: ["DIR-OPT-ON-TABLE"],
        fact_roles: ["option"],
        created_at: NOW,
        updated_at: NOW,
      } as never,
    ];
    const session = baseSession({
      original_question: "Should I leave my current job now?",
      dc: draftDc({
        dirs: [
          dir("DIR-DEF-QUESTION", "known"),
          dir("DIR-STATUS-QUO", "known"),
          dir("DIR-OPT-ON-TABLE", "conflict"),
          dir("DIR-OPT-CONSTRAINTS", "unknown"),
        ],
        reality_facts: facts,
        conflicts: [
          {
            conflict_id: "cf_opt_open",
            fact_ids: ["rf_c1", "rf_c2"],
            conflict_field: "option",
            statements_snapshot: [
              "团队只有三人且资源充足",
              "团队有二十人且严重短缺",
            ],
            source_refs: [
              {
                fact_id: "rf_c1",
                source_stage: "user",
                source_turn_id: "t_c",
              },
              {
                fact_id: "rf_c2",
                source_stage: "user",
                source_turn_id: "t_c",
              },
            ],
            state: "open",
            resolution: null,
            user_confirmation: false,
            updated_at: NOW,
          } as never,
        ],
        definition: {
          concrete_event: "leave job",
          stakes: "career",
          desired_outcome: "Find sustainable next step",
          decision_question: "Should I leave my current job now?",
          goal_priorities: [],
          unacceptable_outcomes: [],
        },
      }),
    });
    // Seed a plan on OPT-ON-TABLE so bindConflictClarification attaches.
    const seeded: AdaptiveQuestionPlan = {
      plan_id: "qp_conflict_seed",
      candidate_id: "cq_dir_DIR-OPT-ON-TABLE",
      direction_id: "DIRN-OPTIONS",
      ddr_ids: session.decision_blueprint?.ddr_ids?.slice(0, 1) ?? ["DDR-TEST"],
      dir_ids: ["DIR-OPT-ON-TABLE"],
      fact_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
      missing_info: "conflict",
      decision_value: "decision_critical",
      ask_now_reason: "conflict",
      expected_info: "resolve conflict",
      depth: 1,
      budget_cost: 1,
      remaining_hard_budget: 15,
      gate_class: "P0",
      scope_boundary: "test",
      rationale: "conflict seed",
      question_text: "placeholder",
      built_at: NOW,
      scoring_path: "test",
      need_ids: ["need:dc:DIR-OPT-ON-TABLE"],
    };
    const bound = bindConflictClarificationToPlan(session, seeded);
    assert.ok(
      bound.conflict_clarification,
      "precondition: seed plan must bind open conflict",
    );
    const expectedText = clarificationQuestionText(
      facts as never,
    );
    session.adaptive_ask_plan = bound;
    session.decision_understanding = {
      ...session.decision_understanding!,
      next_question_plan: bound,
    };

    const turn = await runAdaptiveQuestionTurn({
      session,
      statement: "",
      source_turn_id: "turn_fu1_c",
      now: NOW,
      locale: "zh",
      init_only: true,
      test_hooks: {
        dcCollectPersist: commitPersist(),
        // Prefer ordinary empty prefs so Gate/conflict plan authority stays.
        formalAskFinalValidationInject: undefined,
        primaryQaLunaCaller: async () =>
          lunaOk(
            JSON.stringify(
              jointJson({
                // Empty prefs: dedicated conflict plan must survive Gate path.
                // (Primary selectedId would rebuild and drop conflict binding.)
                prefs: [],
                path: {
                  formal_question: null,
                  selected_need_id: null,
                  selection_reason: "",
                },
                layerHint: "report_details",
                problemSufficient: true,
                desiredSufficient: true,
                initOnly: true,
              }),
            ),
          ),
      },
    });
    assert.ok(turn.plan?.conflict_clarification, "conflict clarification must remain");
    assert.equal(turn.plan!.conflict_clarification!.conflict_id, "cf_opt_open");
    assert.equal(turn.plan!.collection_mode, "clarification");
    assert.equal(turn.plan!.question_text, expectedText);
    assert.ok(turn.authorized_question);
    assert.equal(turn.authorized_question, expectedText);
    // Soft-open must not strip conflict_clarification or code-owned wording.
    assert.match(turn.plan!.question_text, /不一致的记录/);
    console.log(
      `    C: conflict_id=${turn.plan!.conflict_clarification!.conflict_id} mode=${turn.plan!.collection_mode}`,
    );
  });

  await check("D1: catalog fallback P0/P1/P2 must_continue keeps SSOT + Blueprint", () => {
    const session = sessionDesiredLayer();
    const dc = session.decision_context!;
    const blueprint = session.decision_blueprint!;
    for (const priority of ["P0", "P1", "P2"] as const) {
      const understanding = {
        ...session.decision_understanding!,
        need_to_understand: {
          items: [
            {
              kind: "dir_based" as const,
              dir_id: "DIR-OPT-CONSTRAINTS",
              ddr_ids: blueprint.ddr_ids?.slice(0, 1) ?? ["DDR-TEST"],
              direction_id: "DIRN-OPTIONS",
              priority,
              why: "blocking",
              missing_content: "constraints",
              may_affect_p5_ranking: true,
              gap_type: "unknown" as const,
              must_continue: true,
              need_id: "need:dc:DIR-OPT-CONSTRAINTS",
            },
          ],
        },
      } as UnderstandingState;
      const fb = tryCatalogFallbackForOpenBlocking({
        dc,
        blueprint,
        understanding,
        budget: understanding.budget,
        now: NOW,
        scoring_path: `fu1→catalog→${priority}`,
      });
      assert.ok(fb.plan || fb.last_reject, `${priority} must attempt`);
      if (fb.plan) {
        assert.ok(fb.plan.need_ids?.length);
        assert.equal(fb.plan.candidate_id.startsWith("cq_fallback_"), true);
        assert.ok(
          fb.plan.dir_ids.every((d) => blueprint.dir_ids.includes(d)),
          `${priority} fallback must stay in Blueprint`,
        );
      }
    }
  });

  await check("D2: Primary authorized pick is not catalog fallback id", async () => {
    let selectedNeedId: string | null = null;
    const turn = await runAdaptiveQuestionTurn({
      session: sessionDesiredLayer(),
      statement: "",
      source_turn_id: "turn_fu1_d2",
      now: NOW,
      locale: "zh",
      init_only: true,
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          assertPrimaryUserHasNoCandidatePool(payload);
          const needs = primarySsotNeeds(payload);
          const bpDirs = blueprintDirIdSet(payload);
          const pick = pickAskableNeedWithDir(
            needs,
            "DIR-OPT-CONSTRAINTS",
            bpDirs,
          );
          assert.ok(
            pick,
            "Primary SSOT must include Blueprint-legal askable Need bound to DIR-OPT-CONSTRAINTS",
          );
          selectedNeedId = pick!.need_id;
          return lunaOk(
            JSON.stringify(
              jointJson({
                prefs: [],
                path: {
                  formal_question: "请补充与当前决策判断相关的关键信息。",
                  selected_need_id: pick!.need_id,
                  selection_reason: "primary_selected",
                },
                layerHint: "desired_outcome",
                problemSufficient: true,
                initOnly: true,
              }),
            ),
          );
        },
      },
    });
    assert.ok(turn.authorized_question);
    assert.ok(turn.plan);
    assert.equal(turn.plan!.candidate_id.startsWith("cq_fallback_"), false);
    assert.equal(turn.understanding?.investigation_path?.selected_need_id, selectedNeedId);
    assert.ok(
      turn.plan!.dir_ids.includes("DIR-OPT-CONSTRAINTS"),
      "authorized plan must keep DIR-OPT-CONSTRAINTS association",
    );
    assertSessionPathEqualsReturned(turn);
  });

  await check("D3: early layer no-selectable-candidate stays continue (not final_confirm)", async () => {
    const session = sessionEarlyLayerNoSelectableCandidate();
    assert.equal(
      session.decision_understanding?.current_intake_layer,
      "problem_understanding",
    );
    assert.ok(
      (session.decision_understanding?.budget.remaining_hard_budget ?? 0) > 0,
    );
    const preBlockingKeys = blockingNeedIdentityKeys(
      session.decision_understanding?.need_to_understand.items,
    );
    assert.ok(
      preBlockingKeys.length >= 1,
      "fixture must keep at least one blocking SSOT Need",
    );
    const preCands = buildIntakeCandidatesFromDc(
      session.decision_context!,
      session.decision_blueprint,
    );
    assert.equal(
      preCands.length,
      0,
      `fixture must have zero selectable DC candidates, got ${preCands.length}`,
    );

    let primaryLegal = -1;
    let primaryLayer = "";
    const turn = await runAdaptiveQuestionTurn({
      session,
      statement: "还不确定具体要问什么",
      source_turn_id: "turn_fu3_d3",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          const tc = payload.turn_control as Record<string, unknown> | undefined;
          const legal = legalCands(payload);
          primaryLayer = String(tc?.current_intake_layer ?? "");
          primaryLegal = legal.length;
          assert.equal(primaryLayer, "problem_understanding");
          assert.equal(legal.length, 0, "Primary USER legal_candidates must be empty");
          return lunaOk(
            JSON.stringify(
              jointJson({
                prefs: [],
                path: {
                  formal_question: null,
                  selected_need_id: null,
                  selection_reason: "",
                },
                layerHint: "problem_understanding",
                problemSufficient: false,
              }),
            ),
          );
        },
      },
    });

    assert.equal(primaryLayer, "problem_understanding");
    assert.equal(primaryLegal, 0);
    assert.equal(turn.authorized_question, null);
    assert.equal(turn.plan, null);
    assert.equal(turn.understanding?.readiness.verdict, "continue");
    assert.notEqual(
      turn.understanding?.readiness.verdict,
      "ready_for_final_confirm",
    );
    assert.notEqual(
      turn.understanding?.readiness.verdict,
      "ready_for_delivery",
    );
    const postBlockingKeys = blockingNeedIdentityKeys(
      turn.understanding?.need_to_understand.items,
    );
    assert.deepEqual(
      postBlockingKeys,
      preBlockingKeys,
      "blocking Need identity set must be unchanged (need_id|dir_id)",
    );
    assert.deepEqual(
      postBlockingKeys,
      ["need:dc:DIR-DEF-QUESTION|DIR-DEF-QUESTION"],
      "D3 blocking identity must keep non-empty SSOT need_id",
    );
    assert.ok(
      turn.outcome === "planner_blocked" ||
        (turn.understanding?.readiness.reasons ?? []).includes(
          "intake_layer_no_selectable_candidate",
        ),
      "recoverable no-candidate / planner_blocked state required",
    );
    // H2-R6: Path objects must exist; dual-absence is not a pass.
    assertSessionPathEqualsReturned(turn);
    assert.equal(
      turn.understanding!.investigation_path!.formal_question,
      null,
    );
    assert.equal(
      turn.understanding!.investigation_path!.selected_need_id,
      null,
    );
    console.log(
      `    D3: layer=${turn.understanding?.current_intake_layer} primary_legal=${primaryLegal} blocking_keys=${JSON.stringify(postBlockingKeys)} verdict=${turn.understanding?.readiness.verdict} outcome=${turn.outcome} path_ok=1`,
    );
  });

  await check("E1: INPUT 8 with ≥9 real ranked candidate ids", () => {
    const session = sessionManyUnknownDirs();
    const real = buildIntakeCandidatesFromDc(
      session.decision_context!,
      session.decision_blueprint,
    ).filter((c) => c.dir_ids.every((d) => candidateHasPurpose(d)));
    assert.ok(
      real.length >= 9,
      `need ≥9 real candidates from DC/Blueprint/SSOT, got ${real.length}`,
    );
    for (const c of real) {
      assert.ok(c.need_ids?.length, `${c.candidate_id} missing SSOT need_ids`);
      assert.ok(
        c.dir_ids.every((d) =>
          session.decision_blueprint!.dir_ids.includes(d),
        ),
        `${c.candidate_id} must be in Blueprint`,
      );
    }
    const plan =
      session.adaptive_ask_plan ??
      ({
        plan_id: "qp_e1",
        candidate_id: real[0]!.candidate_id,
        direction_id: "DIRN-DEFINITION",
        ddr_ids: [...real[0]!.ddr_ids],
        dir_ids: [...real[0]!.dir_ids],
        fact_role_codes: [...real[0]!.fact_role_codes],
        missing_info: "unknown",
        decision_value: "decision_critical",
        ask_now_reason: "e1",
        expected_info: "e1",
        depth: 1,
        budget_cost: 1,
        remaining_hard_budget: 15,
        gate_class: "P0",
        scope_boundary: "test",
        rationale: "e1",
        question_text: "e1?",
        built_at: NOW,
        scoring_path: "e1",
        need_ids: [...(real[0]!.need_ids ?? [])],
      } satisfies AdaptiveQuestionPlan);
    session.adaptive_ask_plan = plan;
    session.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "fu1-e1",
      selected_candidate_id: plan.candidate_id,
      ranked_candidate_ids: real.map((c) => c.candidate_id),
      unresolved_counts: {},
      gap_types: {},
    };
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan,
      intake_layer: session.decision_understanding?.current_intake_layer,
      locale: "zh",
    });
    assert.ok(legal.length <= 8, `INPUT 8 violated: ${legal.length}`);
    assert.ok(legal.length >= 1);
    assert.equal(new Set(legal.map((c) => c.candidate_id)).size, legal.length);
    assert.ok(
      legal.some((c) => c.candidate_id === plan.candidate_id),
      "current plan must appear in legal_candidates",
    );
    console.log(
      `    E1: real=${real.length} ranked=${real.length} legal_out=${legal.length}`,
    );
  });

  await check("E2a/b/c: current plan always first under INPUT 8 (incl. late ranked)", () => {
    const session = sessionManyUnknownDirs();
    const real = buildIntakeCandidatesFromDc(
      session.decision_context!,
      session.decision_blueprint,
    ).filter((c) => c.dir_ids.every((d) => candidateHasPurpose(d)));
    assert.ok(real.length >= 9, `need ≥9 real legal candidates, got ${real.length}`);
    const planCand = real[real.length - 1]!;
    const plan: AdaptiveQuestionPlan = {
      plan_id: "qp_e2",
      candidate_id: planCand.candidate_id,
      direction_id: "DIRN-DEFINITION",
      ddr_ids: [...planCand.ddr_ids],
      dir_ids: [...planCand.dir_ids],
      fact_role_codes: [...planCand.fact_role_codes],
      missing_info: "unknown",
      decision_value: "decision_critical",
      ask_now_reason: "e2",
      expected_info: "e2",
      depth: 1,
      budget_cost: 1,
      remaining_hard_budget: 15,
      gate_class: "P0",
      scope_boundary: "test",
      rationale: "e2",
      question_text: "e2?",
      built_at: NOW,
      scoring_path: "e2",
      need_ids: [...(planCand.need_ids ?? [])],
    };
    session.adaptive_ask_plan = plan;

    const assertPlanFirst = (
      label: string,
      ranked: string[],
      legal: ReturnType<typeof buildLegalCandidatesForUnderstanding>,
    ) => {
      assert.ok(legal.length <= 8, `${label}: INPUT 8 violated (${legal.length})`);
      assert.equal(
        new Set(legal.map((c) => c.candidate_id)).size,
        legal.length,
        `${label}: duplicate candidate ids`,
      );
      assert.equal(
        legal.filter((c) => c.candidate_id === plan.candidate_id).length,
        1,
        `${label}: current plan must appear exactly once`,
      );
      assert.equal(
        legal[0]?.candidate_id,
        plan.candidate_id,
        `${label}: current plan must be legal_candidates[0]`,
      );
      const rankedWithoutPlan = ranked.filter((id) => id !== plan.candidate_id);
      const rest = legal.slice(1).map((c) => c.candidate_id);
      const expectedRest = rankedWithoutPlan
        .filter((id) => real.some((c) => c.candidate_id === id))
        .slice(0, 7);
      assert.deepEqual(
        rest,
        expectedRest.slice(0, rest.length),
        `${label}: other candidates relative order must be preserved`,
      );
    };

    // E2a: ranked omits plan entirely
    const others = real
      .filter((c) => c.candidate_id !== plan.candidate_id)
      .map((c) => c.candidate_id);
    assert.ok(others.length >= 8);
    session.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "fu2-e2a",
      formal_question: null,
      ranked_candidate_ids: others,
      unresolved_counts: {},
      gap_types: {},
    };
    const legalOmit = buildLegalCandidatesForUnderstanding({
      session,
      plan,
      locale: "zh",
    });
    assertPlanFirst("E2a", others, legalOmit);

    // E2b: plan already first in ranked
    const rankedFirst = [
      plan.candidate_id,
      ...real
        .filter((c) => c.candidate_id !== plan.candidate_id)
        .map((c) => c.candidate_id),
    ];
    session.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "fu2-e2b",
      selected_candidate_id: plan.candidate_id,
      ranked_candidate_ids: rankedFirst,
      unresolved_counts: {},
      gap_types: {},
    };
    const legalFirst = buildLegalCandidatesForUnderstanding({
      session,
      plan,
      locale: "zh",
    });
    assertPlanFirst("E2b", rankedFirst, legalFirst);

    // E2c: plan only at ranked tail (≥9th) — must still occupy slot 0
    const rankedLate = [
      ...real
        .filter((c) => c.candidate_id !== plan.candidate_id)
        .map((c) => c.candidate_id),
      plan.candidate_id,
    ];
    assert.ok(
      rankedLate.indexOf(plan.candidate_id) >= 8,
      `E2c plan must be at index ≥8, got ${rankedLate.indexOf(plan.candidate_id)}`,
    );
    session.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "fu2-e2c",
      selected_candidate_id: plan.candidate_id,
      ranked_candidate_ids: rankedLate,
      unresolved_counts: {},
      gap_types: {},
    };
    const legalLate = buildLegalCandidatesForUnderstanding({
      session,
      plan,
      locale: "zh",
    });
    assertPlanFirst("E2c", rankedLate, legalLate);
    const lateHits = legalLate.filter(
      (c) => c.candidate_id === plan.candidate_id,
    ).length;
    assert.equal(lateHits, 1, "E2c late_hits must be exactly 1");
    console.log(
      `    E2: real=${real.length} omit_out=${legalOmit.length} first_out=${legalFirst.length} late_out=${legalLate.length} late_hits=${lateHits} plan0=${legalLate[0]?.candidate_id}`,
    );
  });

  console.log(
    `\nDI21-H H3-R1-FU4 done: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
}

function candidateHasPurpose(dirId: string): boolean {
  return Boolean(intakeLayerForDir(dirId));
}

main();
