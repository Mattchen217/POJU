/**
 * DI21-H H5-R5-R3 — Primary-owned investigation path & formal question authority.
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r5-r3-primary-owned-investigation-path-offline.ts
 *
 * Offline only — Primary test hooks; no Live / Luna / OpenRouter.
 * Acceptance bar (C4): user-delivered question + exact Need through persist.
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInitialAgentState } from "../lib/poju/agent-state";
import { createDefaultControlPlane } from "../lib/poju/decision-context/control-plane";
import type { DecisionContext } from "../lib/poju/decision-context/types";
import {
  attachAuthorizedAssistantQuestion,
  buildLegalCandidatesForUnderstanding,
  runAdaptiveQuestionTurn,
} from "../lib/poju/decision-intake/adaptive-turn";
import { recordAnswerSource } from "../lib/poju/decision-intake/answer-source-record";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import { INTAKE_ASK_SCORING_PATH } from "../lib/poju/decision-context/production-intake-ask";
import {
  releaseClarificationClaimCas,
  reserveClarificationClaimCas,
} from "../lib/poju/decision-intake/clarification-claim-cas";
import { bindClarificationCasApi } from "../lib/poju/decision-intake/clarification-cas-bridge";
import { PRIMARY_QA_DEVELOPER_PROMPT } from "../lib/poju/decision-intake/primary-qa-developer-prompt";
import { generatePrimaryQaTurn } from "../lib/poju/decision-intake/primary-qa-model";
import {
  REPORT_INFORMATION_NEEDS,
  REPORT_INFORMATION_NEEDS_VERSION,
  reportInformationNeedById,
  validateAskableDcNeedFactRoleCompleteness,
} from "../lib/poju/decision-intake/report-information-needs.v1";
import {
  buildAdaptiveQuestionPlanFromPrimaryNeed,
  computeMustAsk,
  decideOrdinaryFormalAskAuthorization,
  parseInvestigationPath,
  projectReportInformationNeedsForPrimary,
  resolvePrimarySelectedNeed,
  validatePrimaryFormalQuestionStructure,
} from "../lib/poju/decision-intake/report-need-primary-contract";
import type {
  AdaptiveQuestionPlan,
  DecisionBlueprint,
  PendingAnswerResolution,
  PendingIntakeControl,
} from "../lib/poju/decision-intake/types";
import type { RealityFact } from "../lib/poju/decision-context/types";
import {
  buildUnderstandingState,
  refreshDecisionUnderstanding,
} from "../lib/poju/decision-intake/understanding-state";
import type { POJUSessionState } from "../lib/poju/types";
import { testSessionState } from "./fixtures/intake-r6-session";
import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";

installIntakeR6TestGlobals("dev_h5r5r3");
bindClarificationCasApi({
  reserveClarificationClaimCas,
  releaseClarificationClaimCas,
});

let passed = 0;
let failed = 0;

async function check(label: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    console.error(err);
  }
}

const NOW = "2026-12-11T10:00:00.000Z";
const NEED_CONSTRAINTS = "need:dc:DIR-OPT-CONSTRAINTS";
const NEED_OPTIONS = "need:dc:DIR-OPT-ON-TABLE";
const NEED_STATUS = "need:dc:DIR-STATUS-QUO";
const NEED_MODEL_JUDGED = "need:dc:04b-user-experience";
const NEED_OPTION_CONFLICT = "need:dc:05c-option-conflict";
const NEED_OBS_INTERACTION = "need:dc:07b-observed-interaction";
const FORMAL_Q =
  "在你现在考虑的几条出路里，有哪些硬性条件是绝对不能突破的？";
const ANSWER_STATEMENT =
  "可选方案是留任、离职，或者内部转岗。";

function constraintFact(input: {
  fact_id: string;
  status: RealityFact["status"];
  verification_level?: RealityFact["verification_level"];
  source_turn_id: string;
  statement?: string;
}): RealityFact {
  return {
    fact_id: input.fact_id,
    statement: input.statement ?? "answered constraint",
    status: input.status,
    verification_level: input.verification_level ?? "user_stated",
    source_turn_id: input.source_turn_id,
    related_dir_ids: ["DIR-OPT-CONSTRAINTS"],
    fact_roles: ["hard_constraint"],
    created_at: NOW,
    updated_at: NOW,
  } as RealityFact;
}

function resolveConstraints(session: POJUSessionState, facts: RealityFact[]) {
  const dc = {
    ...session.decision_context!,
    reality_facts: facts,
  };
  return resolvePrimarySelectedNeed({
    selected_need_id: NEED_CONSTRAINTS,
    assessment: [
      { need_id: NEED_CONSTRAINTS, status: "relevant_now", rationale: "x" },
    ],
    blueprint: session.decision_blueprint!,
    dc,
  });
}

function persistHook() {
  return async (
    _p: POJUSessionState,
    next: POJUSessionState,
    key: string,
  ) => {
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

function sha256File(rel: string): string {
  const buf = readFileSync(join(process.cwd(), rel));
  return createHash("sha256").update(buf).digest("hex");
}

function dir(input: {
  dir_id: string;
  need: string;
  roles: string[];
  state: "unknown" | "known" | "n_a";
}) {
  return {
    dir_id: input.dir_id,
    need: input.need,
    current_state: input.state,
    required_fact_roles: input.roles,
    related_ddr_ids: [],
    id_lifecycle: "active" as const,
    may_affect_p5_ranking: true,
  };
}

function draftDc(dirs: ReturnType<typeof dir>[]): DecisionContext {
  return {
    context_id: "ctx_h5r5r3",
    version: 1,
    status: "draft",
    content_hash: "h_r3",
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
      desired_outcome: "Find a sustainable next step",
      decision_question: "Should I leave my job?",
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
  } as DecisionContext;
}

function collectingSession(): POJUSessionState {
  const agent = createInitialAgentState({
    original_question: "Should I leave my job?",
  });
  agent.current_phase = "collecting_context";
  const withBp = ensureDecisionBlueprint(
    testSessionState("sess_h5r5r3", NOW, {
      original_question: "Should I leave my job?",
      has_profile: true,
      agent_v2: agent,
      control_plane: createDefaultControlPlane("collecting_context"),
      decision_context: draftDc([
        dir({
          dir_id: "DIR-OPT-ON-TABLE",
          need: "Options on the table",
          roles: ["option"],
          state: "unknown",
        }),
        dir({
          dir_id: "DIR-STATUS-QUO",
          need: "Status quo cost",
          roles: ["status_quo"],
          state: "known",
        }),
        dir({
          dir_id: "DIR-OPT-CONSTRAINTS",
          need: "Hard constraints",
          roles: ["hard_constraint"],
          state: "unknown",
        }),
        dir({
          dir_id: "DIR-DEF-QUESTION",
          need: "Decision question clarity",
          roles: ["decision_question"],
          state: "known",
        }),
      ]),
    }),
    { now: NOW },
  );
  const blueprint = withBp.session.decision_blueprint!;
  const understanding = buildUnderstandingState({
    session: withBp.session,
    blueprint,
    now: NOW,
  });
  const seedPlan: AdaptiveQuestionPlan = {
    plan_id: "qp_h5r5r3_seed",
    candidate_id: "cq_dir_DIR-OPT-ON-TABLE",
    direction_id: blueprint.directions[0]!.direction_id,
    ddr_ids: blueprint.ddr_ids?.length
      ? [blueprint.ddr_ids[0]!]
      : ["DDR-TEST"],
    dir_ids: ["DIR-OPT-ON-TABLE"],
    fact_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
    missing_info: "options",
    decision_value: "decision_critical",
    ask_now_reason: "seed",
    expected_info: "options",
    depth: 1,
    budget_cost: 1,
    remaining_hard_budget: 14,
    gate_class: "P0",
    scope_boundary: "test",
    rationale: "seed",
    question_text: "关于「Should I leave my job?」——有哪些真实可选方案？",
    built_at: NOW,
    scoring_path: "test_seed",
    need_ids: [NEED_OPTIONS],
  };
  const refreshed = refreshDecisionUnderstanding(
    {
      ...withBp.session,
      locked_output_locale: "zh",
      adaptive_ask_plan: seedPlan,
      decision_understanding: {
        ...understanding,
        current_intake_layer: "report_details",
        next_question_plan: seedPlan,
        last_sent_question: {
          question_text: seedPlan.question_text,
          plan_id: seedPlan.plan_id,
          direction_id: seedPlan.direction_id,
          dir_ids: seedPlan.dir_ids,
          ddr_ids: seedPlan.ddr_ids,
          fact_role_codes: seedPlan.fact_role_codes,
          turn_id: "turn_last",
          conflict_clarification: null,
        },
        readiness: {
          ...understanding.readiness,
          can_ask: true,
          verdict: "continue",
        },
        need_to_understand: {
          items: [
            {
              kind: "dir_based",
              dir_id: "DIR-OPT-CONSTRAINTS",
              label: "constraints",
              must_continue: true,
              priority: "P0",
              necessity: "required",
              why_it_matters: "blocks decision",
            },
          ],
        },
        budget: {
          soft_budget_limit: 12,
          hard_budget_limit: 15,
          session_asked_count: 1,
          review_cycle: 0,
          cycle_base_asked: 0,
          remaining_hard_budget: 14,
          depth_by_dir: {},
        },
      },
    },
    { now: NOW },
  );
  return refreshed;
}

function parseUserPayload(messages: Array<{ role: string; content: string }>) {
  const user = messages.find((m) => m.role === "user")?.content ?? "";
  const jsonStart = user.indexOf("{");
  if (jsonStart < 0) return {};
  try {
    return JSON.parse(user.slice(jsonStart)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function jointPrimary(input: {
  selected_need_id: string | null;
  formal_question: string | null;
  selection_reason?: string;
  response_text?: string;
  statement?: string;
  with_extracted?: boolean;
}) {
  const statement = input.statement ?? ANSWER_STATEMENT;
  return {
    answer_interpretation: {
      classification: "clear_answer",
      extracted_items:
        input.with_extracted === false
          ? []
          : [
              {
                text: "Stay, leave, or transfer internally",
                semantic_kind: "reality_fact",
                role_hint: null,
                role_code_hint: "v1/dir/DIR-OPT-ON-TABLE/role/option",
                certainty: "explicit",
                source_quote: statement,
              },
            ],
      unresolved_aspects: [],
      explanation: "h5r5r3_offline",
      goal_change_target_quote: null,
    },
    understanding: {
      current_understanding_narrative:
        "用户在评估是否离职，需要继续澄清硬约束与可选方案。",
      understood_labels: [],
      need_to_understand: [
        {
          label: "硬约束",
          priority: "P0",
          necessity: "required",
          why_it_matters: "决定可行范围",
          related_dir_ids: ["DIR-OPT-CONSTRAINTS"],
        },
      ],
      problem_understanding_assessment: {
        statement: "离职决策",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: true,
      },
      desired_outcome_assessment: {
        statement: "可持续下一步",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: true,
      },
      report_coverage_assessment: {
        missing_required_sections: [],
        notes: "h5r5r3",
      },
      current_intake_layer: "report_details",
    },
    report_need_assessment: [
      {
        need_id: NEED_CONSTRAINTS,
        status: "relevant_now",
        rationale: "hard constraints still open",
      },
      {
        need_id: NEED_OPTIONS,
        status: "relevant_later",
        rationale: "options later",
      },
    ],
    investigation_path: {
      current_focus: "constraints",
      selected_need_id: input.selected_need_id,
      formal_question: input.formal_question,
      selection_reason: input.selection_reason ?? "primary_owned_r3",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      next_focus_hints: [],
      topic_hypothesis: null,
    },
    question_preferences: [],
    response: {
      response_text:
        input.response_text ??
        "我先帮你把真正不能突破的条件说清楚，这样后面的选择才站得住。",
      suggested_replies: [
        { label: "时间", value: "我最硬的限制是时间窗口" },
        { label: "财务", value: "财务上不能接受断收入超过三个月" },
        { label: "家庭", value: "家庭责任是硬约束" },
      ],
    },
    pending_control_resolution: null,
    pending_answer_resolution: null,
    intake_protection_resolution: {
      kind: "valid_answer",
      evidence_summary: "h5r5r3_valid",
    },
    conflict_clarification_resolution: null,
  };
}

async function main() {
  const swBefore = sha256File("public/sw.js");
  console.log("H5-R5-R3 Primary-owned investigation path (offline)\n");

  await check("A+: Primary USER has full SSOT Needs and no legal_candidates", async () => {
    const session = collectingSession();
    const understanding = session.decision_understanding!;
    let captured: Record<string, unknown> = {};
    await generatePrimaryQaTurn({
      session,
      understanding,
      plan: null,
      legal_candidate_ids: ["cq_dir_DIR-OPT-ON-TABLE", "cq_dir_DIR-OPT-CONSTRAINTS"],
      legal_candidates: [
        {
          candidate_id: "cq_dir_DIR-OPT-ON-TABLE",
          dir_ids: ["DIR-OPT-ON-TABLE"],
          need_ids: [NEED_OPTIONS],
          missing_info: "x",
          decision_value: "critical",
          expected_info: "options",
        },
        {
          candidate_id: "cq_dir_DIR-OPT-CONSTRAINTS",
          dir_ids: ["DIR-OPT-CONSTRAINTS"],
          need_ids: [NEED_CONSTRAINTS],
          missing_info: "x",
          decision_value: "critical",
          expected_info: "constraints",
        },
      ],
      locale: "zh",
      init_only: false,
      user_statement: "我还在想",
      testLunaCaller: async ({ messages }) => {
        captured = parseUserPayload(messages as Array<{ role: string; content: string }>);
        return JSON.stringify(
          jointPrimary({
            selected_need_id: NEED_CONSTRAINTS,
            formal_question: FORMAL_Q,
          }),
        );
      },
    });
    assert.ok(
      !Object.prototype.hasOwnProperty.call(captured, "legal_candidates"),
      "legal_candidates must be absent",
    );
    assert.ok(
      !Object.prototype.hasOwnProperty.call(
        captured,
        "investigation_selection_bound_to_legal_candidates",
      ),
      "bind flag must be absent",
    );
    assert.ok(
      !Object.prototype.hasOwnProperty.call(captured, "legal_candidate_ids_presort"),
    );
    const needsBlock = captured.report_information_needs as {
      needs?: Array<{ need_id: string }>;
      report_information_needs_version?: string;
    };
    assert.equal(
      needsBlock.report_information_needs_version,
      REPORT_INFORMATION_NEEDS_VERSION,
    );
    const ids = new Set((needsBlock.needs ?? []).map((n) => n.need_id));
    for (const n of REPORT_INFORMATION_NEEDS) {
      assert.ok(ids.has(n.need_id), `missing SSOT need ${n.need_id}`);
    }
    assert.equal(ids.size, REPORT_INFORMATION_NEEDS.length);
    assert.ok(PRIMARY_QA_DEVELOPER_PROMPT.includes("formal_question"));
    assert.ok(!PRIMARY_QA_DEVELOPER_PROMPT.includes("只能选 legal_candidates"));
  });

  await check("B/C: authorize exact late/unranked Need; no first-of-list remap", () => {
    const session = collectingSession();
    const bp = session.decision_blueprint!;
    const dc = session.decision_context!;
    const assessment = [
      {
        need_id: NEED_CONSTRAINTS,
        status: "relevant_now" as const,
        rationale: "open",
      },
      {
        need_id: NEED_OPTIONS,
        status: "relevant_later" as const,
        rationale: "later",
      },
    ];
    const resolved = resolvePrimarySelectedNeed({
      selected_need_id: NEED_CONSTRAINTS,
      assessment,
      blueprint: bp,
      dc,
      context_id: dc.context_id,
      context_version: dc.version,
      blueprint_version: bp.blueprint_version,
      report_information_needs_version: REPORT_INFORMATION_NEEDS_VERSION,
    });
    assert.equal(resolved.ok, true);
    if (!resolved.ok) throw new Error(resolved.reason);
    assert.equal(resolved.need_id, NEED_CONSTRAINTS);
    assert.deepEqual(resolved.dir_ids, ["DIR-OPT-CONSTRAINTS"]);
    assert.ok(resolved.ddr_ids.length > 0);
    assert.ok(resolved.fact_role_codes.length > 0);
    assert.ok(
      resolved.fact_role_codes.every((c) =>
        c.includes("DIR-OPT-CONSTRAINTS"),
      ),
    );
    // Must not silently become options Need.
    assert.ok(!resolved.dir_ids.includes("DIR-OPT-ON-TABLE"));
  });

  await check("C2: missing required association fails closed (no shrink)", () => {
    const session = collectingSession();
    const bp = {
      ...session.decision_blueprint!,
      dir_ids: session.decision_blueprint!.dir_ids.filter(
        (id) => id !== "DIR-OPT-CONSTRAINTS",
      ),
      directions: session.decision_blueprint!.directions.map((d) => ({
        ...d,
        dir_ids: d.dir_ids.filter((id) => id !== "DIR-OPT-CONSTRAINTS"),
      })),
    } as DecisionBlueprint;
    const resolved = resolvePrimarySelectedNeed({
      selected_need_id: NEED_CONSTRAINTS,
      assessment: [
        {
          need_id: NEED_CONSTRAINTS,
          status: "relevant_now",
          rationale: "x",
        },
      ],
      blueprint: bp,
      dc: session.decision_context,
    });
    assert.equal(resolved.ok, false);
    if (resolved.ok) throw new Error("expected fail");
    assert.match(resolved.reason, /dir_out_of_blueprint|selected_need/);
  });

  await check("D+: formal_question stamped verbatim onto plan", () => {
    const session = collectingSession();
    const bp = session.decision_blueprint!;
    const dc = session.decision_context!;
    const resolved = resolvePrimarySelectedNeed({
      selected_need_id: NEED_CONSTRAINTS,
      assessment: [
        {
          need_id: NEED_CONSTRAINTS,
          status: "relevant_now",
          rationale: "x",
        },
      ],
      blueprint: bp,
      dc,
    });
    assert.equal(resolved.ok, true);
    if (!resolved.ok) throw new Error(resolved.reason);
    const built = buildAdaptiveQuestionPlanFromPrimaryNeed({
      resolved,
      formal_question: FORMAL_Q,
      selection_reason: "primary_owned",
      blueprint: bp,
      dc,
      budget: session.decision_understanding!.budget,
      now: NOW,
    });
    assert.equal(built.validation.ok, true);
    assert.equal(built.plan.question_text, FORMAL_Q);
    assert.deepEqual(built.plan.need_ids, [NEED_CONSTRAINTS]);
    assert.ok(
      built.plan.scoring_path.includes("buildAdaptiveQuestionPlanFromPrimaryNeed"),
    );
  });

  await check("E: must_ask without Primary selection fails closed (no Code Gate)", () => {
    const decided = decideOrdinaryFormalAskAuthorization({
      selected_need_id: null,
      formal_question: null,
      must_ask: true,
      assessment: [],
      blueprint: collectingSession().decision_blueprint,
      code_gate_candidate_id: "cq_dir_DIR-OPT-ON-TABLE",
      legal_candidates: [
        { candidate_id: "cq_dir_DIR-OPT-ON-TABLE", need_ids: [NEED_OPTIONS] },
      ],
    });
    assert.equal(decided.authorize, false);
    if (decided.authorize) throw new Error("expected deny");
    assert.equal(decided.reason, "must_ask_without_primary_selection");
  });

  await check("F: illegal Need matrix fail-closed", () => {
    const session = collectingSession();
    const bp = session.decision_blueprint!;
    const dc = session.decision_context!;
    const missing = resolvePrimarySelectedNeed({
      selected_need_id: "need:does:not:exist",
      assessment: [],
      blueprint: bp,
      dc,
    });
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.match(missing.reason, /need_not_in_ssot/);

    const derived = REPORT_INFORMATION_NEEDS.find(
      (n) => n.source_kind === "derived" && n.ask_policy === "never",
    );
    assert.ok(derived);
    const d = resolvePrimarySelectedNeed({
      selected_need_id: derived!.need_id,
      assessment: [],
      blueprint: bp,
      dc,
    });
    assert.equal(d.ok, false);
    if (!d.ok) {
      assert.match(
        d.reason,
        /source_kind|ask_policy|system_derived|not_ask/,
      );
    }
    const systemDerived = REPORT_INFORMATION_NEEDS.find(
      (n) => n.applicability === "system_derived",
    );
    assert.ok(systemDerived);
    const sd = resolvePrimarySelectedNeed({
      selected_need_id: systemDerived!.need_id,
      assessment: [],
      blueprint: bp,
      dc,
    });
    assert.equal(sd.ok, false);
  });

  await check("G: intake layer does not block Blueprint-legal Need", () => {
    const path = parseInvestigationPath(
      {
        current_focus: "constraints",
        selected_need_id: NEED_CONSTRAINTS,
        formal_question: FORMAL_Q,
        selection_reason: "cross_layer",
        deferred_need_ids: [],
        not_relevant_need_ids: [],
        already_sufficient_need_ids: [],
        insufficient_evidence_need_ids: [],
        topic_reassessment_required: false,
        next_focus_hints: [],
      },
      {
        ssotNeedIds: new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id)),
        assessment: [
          {
            need_id: NEED_CONSTRAINTS,
            status: "relevant_now",
            rationale: "x",
          },
        ],
        blueprint: collectingSession().decision_blueprint,
        can_ask: true,
      },
    );
    assert.equal(path.ok, true);
    if (!path.ok) throw new Error(path.reason);
    assert.equal(path.path.selected_need_id, NEED_CONSTRAINTS);
    assert.equal(path.path.formal_question, FORMAL_Q);
  });

  await check("A-out-of-pool: Need outside old ranked pool authorizes exactly", async () => {
    const session = collectingSession();
    // Old ranked top set: only OPTIONS candidate id — CONSTRAINTS Need is outside that set.
    // (Full legal backfill may still list other Needs; old selection authority was ranked.)
    const oldRankedCandidateIds = ["cq_dir_DIR-OPT-ON-TABLE"];
    const rankedOnlyOptions: POJUSessionState = {
      ...session,
      intake_ask_plan: {
        scored_at: NOW,
        scoring_path: INTAKE_ASK_SCORING_PATH,
        selected_candidate_id: "cq_dir_DIR-OPT-ON-TABLE",
        ranked_candidate_ids: oldRankedCandidateIds,
        unresolved_counts: {},
        gap_types: {},
      },
    };
    const oldPool = buildLegalCandidatesForUnderstanding({
      session: rankedOnlyOptions,
      plan: session.adaptive_ask_plan,
      locale: "zh",
    });
    const rankedRows = oldPool.filter((c) =>
      oldRankedCandidateIds.includes(c.candidate_id),
    );
    assert.ok(rankedRows.length > 0, "ranked OPTIONS candidate must exist in pool rows");
    const oldRankedNeedIds = new Set(
      rankedRows.flatMap((c) => c.need_ids ?? []),
    );
    assert.ok(
      !oldRankedNeedIds.has(NEED_CONSTRAINTS),
      `CONSTRAINTS must be outside old ranked Need set; ranked=${[...oldRankedNeedIds].join(",")}`,
    );
    const top8RankedIds = oldRankedCandidateIds.slice(0, 8);
    assert.ok(!top8RankedIds.includes("cq_need_need_dc_DIR-OPT-CONSTRAINTS"));
    assert.ok(!top8RankedIds.includes("cq_dir_DIR-OPT-CONSTRAINTS"));

    const turn = await runAdaptiveQuestionTurn({
      session: rankedOnlyOptions,
      statement: ANSWER_STATEMENT,
      source_turn_id: "turn_h5r5r3_outpool",
      locale: "zh",
      now: NOW,
      test_hooks: {
        dcCollectPersist: persistHook(),
        primaryQaLunaCaller: async () => ({
          content: JSON.stringify(
            jointPrimary({
              selected_need_id: NEED_CONSTRAINTS,
              formal_question: FORMAL_Q,
              selection_reason: "primary_owns_outside_old_pool",
              statement: ANSWER_STATEMENT,
            }),
          ),
          provider: "Azure",
          model: "openai/gpt-6-luna-pro",
          finish_reason: "stop",
          tokens_used: 24,
        }),
      },
    });
    assert.equal(turn.authorized_question, FORMAL_Q);
    assert.deepEqual(turn.plan?.need_ids, [NEED_CONSTRAINTS]);
    assert.equal(
      turn.understanding?.investigation_path?.selected_need_id,
      NEED_CONSTRAINTS,
    );
  });

  await check("B/C4-send: plan pending then attach writes last_sent + budget once", async () => {
    const session = collectingSession();
    const askedBefore =
      session.decision_understanding!.budget.session_asked_count;
    const turn = await runAdaptiveQuestionTurn({
      session,
      statement: ANSWER_STATEMENT,
      source_turn_id: "turn_h5r5r3_send",
      locale: "zh",
      now: NOW,
      test_hooks: {
        dcCollectPersist: persistHook(),
        primaryQaLunaCaller: async () => ({
          content: JSON.stringify(
            jointPrimary({
              selected_need_id: NEED_CONSTRAINTS,
              formal_question: FORMAL_Q,
              statement: ANSWER_STATEMENT,
            }),
          ),
          provider: "Azure",
          model: "openai/gpt-6-luna-pro",
          finish_reason: "stop",
          tokens_used: 24,
        }),
      },
    });
    assert.equal(turn.authorized_question, FORMAL_Q);
    assert.ok(turn.plan);
    assert.equal(turn.plan!.question_text, FORMAL_Q);
    assert.deepEqual(turn.plan!.need_ids, [NEED_CONSTRAINTS]);
    // FU1: adaptive turn must NOT pretent the ask was already sent.
    assert.notEqual(
      turn.understanding?.last_sent_question?.plan_id,
      turn.plan!.plan_id,
      "last_sent must not equal pending Primary plan before attach",
    );
    assert.equal(
      turn.understanding?.budget.session_asked_count,
      askedBefore,
      "budget must not bump before send guard",
    );

    const attached = attachAuthorizedAssistantQuestion(
      turn.session,
      turn.plan!,
      "turn_h5r5r3_send_attach",
      NOW,
    );
    assert.equal(attached.attached, true);
    const last = attached.session.decision_understanding?.last_sent_question;
    assert.equal(last?.question_text, FORMAL_Q);
    assert.equal(last?.plan_id, turn.plan!.plan_id);
    assert.deepEqual(last?.need_ids, [NEED_CONSTRAINTS]);
    assert.deepEqual(last?.dir_ids, turn.plan!.dir_ids);
    assert.equal(
      attached.session.decision_understanding?.budget.session_asked_count,
      askedBefore + 1,
    );

    // Second attach of same plan is idempotent — no double budget.
    const again = attachAuthorizedAssistantQuestion(
      attached.session,
      turn.plan!,
      "turn_h5r5r3_send_attach2",
      NOW,
    );
    assert.equal(again.attached, false);
    assert.equal(again.block_reason, "plan_already_sent");
    assert.equal(
      again.session.decision_understanding?.budget.session_asked_count,
      askedBefore + 1,
    );
  });

  await check("C-send-fail: budget reject leaves no last_sent for pending plan", async () => {
    const session = collectingSession();
    const turn = await runAdaptiveQuestionTurn({
      session,
      statement: ANSWER_STATEMENT,
      source_turn_id: "turn_h5r5r3_fail_send",
      locale: "zh",
      now: NOW,
      test_hooks: {
        dcCollectPersist: persistHook(),
        primaryQaLunaCaller: async () => ({
          content: JSON.stringify(
            jointPrimary({
              selected_need_id: NEED_CONSTRAINTS,
              formal_question: FORMAL_Q,
              statement: ANSWER_STATEMENT,
            }),
          ),
          provider: "Azure",
          model: "openai/gpt-6-luna-pro",
          finish_reason: "stop",
          tokens_used: 24,
        }),
      },
    });
    assert.ok(turn.plan);
    const exhausted: POJUSessionState = {
      ...turn.session,
      decision_understanding: {
        ...turn.session.decision_understanding!,
        budget: {
          ...turn.session.decision_understanding!.budget,
          session_asked_count:
            turn.session.decision_understanding!.budget.hard_budget_limit,
          remaining_hard_budget: 0,
        },
      },
    };
    const blocked = attachAuthorizedAssistantQuestion(
      exhausted,
      turn.plan!,
      "turn_h5r5r3_fail_attach",
      NOW,
    );
    assert.equal(blocked.attached, false);
    assert.ok(
      blocked.block_reason === "hard_budget_exhausted" ||
        blocked.block_reason === "core_ordinary_cap_reached",
    );
    assert.notEqual(
      blocked.session.decision_understanding?.last_sent_question?.plan_id,
      turn.plan!.plan_id,
    );
  });

  await check("D-ASR: recordAnswerSource copies exact Need IDs from last_sent", async () => {
    const session = collectingSession();
    const turn = await runAdaptiveQuestionTurn({
      session,
      statement: ANSWER_STATEMENT,
      source_turn_id: "turn_h5r5r3_asr_prep",
      locale: "zh",
      now: NOW,
      test_hooks: {
        dcCollectPersist: persistHook(),
        primaryQaLunaCaller: async () => ({
          content: JSON.stringify(
            jointPrimary({
              selected_need_id: NEED_CONSTRAINTS,
              formal_question: FORMAL_Q,
              statement: ANSWER_STATEMENT,
            }),
          ),
          provider: "Azure",
          model: "openai/gpt-6-luna-pro",
          finish_reason: "stop",
          tokens_used: 24,
        }),
      },
    });
    const attached = attachAuthorizedAssistantQuestion(
      turn.session,
      turn.plan!,
      "turn_h5r5r3_asr_attach",
      NOW,
    );
    assert.equal(attached.attached, true);
    const after = recordAnswerSource(attached.session, {
      source_turn_id: "turn_h5r5r3_asr_answer",
      statement: "时间窗口不能超过三个月",
      now: NOW,
      turn_kind: "ordinary_answer",
    });
    const rec = after.intake_answer_sources?.find(
      (r) => r.source_turn_id === "turn_h5r5r3_asr_answer",
    );
    assert.ok(rec);
    assert.equal(rec!.sent_question_id, turn.plan!.plan_id);
    assert.equal(rec!.sent_question_text, FORMAL_Q);
    assert.deepEqual(rec!.authorized_need_ids, [NEED_CONSTRAINTS]);
    assert.deepEqual(rec!.authorized_dir_ids, turn.plan!.dir_ids);
    assert.deepEqual(rec!.authorized_ddr_ids, turn.plan!.ddr_ids);
    assert.deepEqual(
      rec!.authorized_role_codes,
      turn.plan!.fact_role_codes,
    );
  });

  await check("E-assoc: resolver fact_role_codes equal SSOT fact_role_refs", () => {
    const session = collectingSession();
    const need = reportInformationNeedById(NEED_CONSTRAINTS)!;
    const resolved = resolvePrimarySelectedNeed({
      selected_need_id: NEED_CONSTRAINTS,
      assessment: [
        { need_id: NEED_CONSTRAINTS, status: "relevant_now", rationale: "x" },
      ],
      blueprint: session.decision_blueprint!,
      dc: session.decision_context!,
    });
    assert.equal(resolved.ok, true);
    if (!resolved.ok) throw new Error(resolved.reason);
    assert.deepEqual(resolved.dir_ids, [...need.dir_ids]);
    const expectedRoles = need.fact_role_refs.map(
      (r) => `v1/dir/${r.dir_id}/role/${r.fact_role}`,
    );
    assert.deepEqual([...resolved.fact_role_codes].sort(), [...expectedRoles].sort());
    assert.ok(resolved.ddr_ids.length > 0);
  });

  await check("F-applicability: model_judged DC Need authorizes when relevant_now", () => {
    const base = collectingSession();
    const dc = draftDc([
      ...base.decision_context!.dirs,
      dir({
        dir_id: "DIR-PAST-ATTEMPTS",
        need: "Past attempts",
        roles: ["past_attempt"],
        state: "unknown",
      }),
    ]);
    const withPast = ensureDecisionBlueprint(
      {
        ...base,
        decision_context: dc,
      },
      { now: NOW },
    );
    const bp = withPast.session.decision_blueprint!;
    assert.ok(bp.dir_ids.includes("DIR-PAST-ATTEMPTS"));
    const need = reportInformationNeedById(NEED_MODEL_JUDGED)!;
    assert.equal(need.applicability, "model_judged");
    assert.equal(need.source_kind, "decision_context");
    assert.equal(need.ask_policy, "ask_if_material");
    const resolved = resolvePrimarySelectedNeed({
      selected_need_id: NEED_MODEL_JUDGED,
      assessment: [
        {
          need_id: NEED_MODEL_JUDGED,
          status: "relevant_now",
          rationale: "lived experience material",
        },
      ],
      blueprint: bp,
      dc,
    });
    assert.equal(resolved.ok, true);
    if (!resolved.ok) throw new Error(resolved.reason);
    assert.equal(resolved.need_id, NEED_MODEL_JUDGED);
    assert.deepEqual(resolved.dir_ids, ["DIR-PAST-ATTEMPTS"]);

    const page07 = REPORT_INFORMATION_NEEDS.find(
      (n) => n.applicability === "page_07_topic_active",
    );
    if (page07) {
      const p7 = resolvePrimarySelectedNeed({
        selected_need_id: page07.need_id,
        assessment: [
          { need_id: page07.need_id, status: "relevant_now", rationale: "x" },
        ],
        blueprint: bp,
        dc,
      });
      assert.equal(p7.ok, false);
    }
    const systemDerived = REPORT_INFORMATION_NEEDS.find(
      (n) => n.applicability === "system_derived",
    )!;
    const sd = resolvePrimarySelectedNeed({
      selected_need_id: systemDerived.need_id,
      assessment: [],
      blueprint: bp,
      dc,
    });
    assert.equal(sd.ok, false);
  });

  await check("G-CodeGate: must_ask empty Path => ordinary authorized_question null", async () => {
    const session = collectingSession();
    const leftover: AdaptiveQuestionPlan = {
      plan_id: "qp_leftover_gate",
      candidate_id: "cq_dir_DIR-OPT-ON-TABLE",
      direction_id: session.decision_blueprint!.directions[0]!.direction_id,
      ddr_ids: ["DDR-TEST"],
      dir_ids: ["DIR-OPT-ON-TABLE"],
      fact_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
      missing_info: "options",
      decision_value: "decision_critical",
      ask_now_reason: "gate",
      expected_info: "options",
      depth: 1,
      budget_cost: 1,
      remaining_hard_budget: 14,
      gate_class: "P0",
      scope_boundary: "test",
      rationale: "tempt_fallback",
      question_text: "代码替你选的选项问题？",
      built_at: NOW,
      scoring_path: "code_gate",
      collection_mode: "ordinary",
      need_ids: [NEED_OPTIONS],
    };
    const seeded: POJUSessionState = {
      ...session,
      adaptive_ask_plan: leftover,
      decision_understanding: {
        ...session.decision_understanding!,
        next_question_plan: leftover,
      },
    };
    const turn = await runAdaptiveQuestionTurn({
      session: seeded,
      statement: "先聊别的",
      source_turn_id: "turn_h5r5r3_e",
      locale: "zh",
      now: NOW,
      test_hooks: {
        dcCollectPersist: persistHook(),
        primaryQaLunaCaller: async () => ({
          content: JSON.stringify(
            jointPrimary({
              selected_need_id: null,
              formal_question: null,
              selection_reason: "defer_despite_must_ask",
              statement: "先聊别的",
              with_extracted: false,
              response_text:
                "这一轮我先把已经听到的整理清楚，但强制调查义务下我还没有选定下一步正式问题。",
            }),
          ),
          provider: "Azure",
          model: "openai/gpt-6-luna-pro",
          finish_reason: "stop",
          tokens_used: 24,
        }),
      },
    });
    // Ordinary formal ask must be null — no Code Gate substitute.
    assert.equal(turn.authorized_question, null);
    assert.equal(turn.plan, null);
    assert.equal(
      turn.understanding?.investigation_path?.selected_need_id ?? null,
      null,
    );
    assert.equal(
      turn.understanding?.investigation_path?.formal_question ?? null,
      null,
    );
    assert.match(
      String((turn as { ask_error?: string }).ask_error ?? turn.persist_error ?? ""),
      /must_ask_without_primary_selection|ask_authorization_rejected/,
    );
  });

  await check("H-verbatim: surrounding whitespace rejected; no silent trim", () => {
    const padded = ` ${FORMAL_Q} `;
    const bad = validatePrimaryFormalQuestionStructure(padded);
    assert.equal(bad.ok, false);
    if (!bad.ok) {
      assert.equal(bad.reason, "formal_question_has_surrounding_whitespace");
    }
    const good = validatePrimaryFormalQuestionStructure(FORMAL_Q);
    assert.equal(good.ok, true);
    if (good.ok) assert.equal(good.text, FORMAL_Q);
    const ids = validatePrimaryFormalQuestionStructure(
      "请说明 DIR-OPT-CONSTRAINTS 的内容",
    );
    assert.equal(ids.ok, false);
  });

  await check("must_ask empty-Set vs undefined semantics", () => {
    const session = collectingSession();
    const bp = session.decision_blueprint;
    const dc = session.decision_context;
    // Pin a single blocking DIR so refresh-expanded need_to_understand cannot
    // accidentally put DIR-OPT-ON-TABLE into the must_continue set.
    const u = {
      ...session.decision_understanding!,
      need_to_understand: {
        items: [
          {
            kind: "dir_based" as const,
            dir_id: "DIR-OPT-CONSTRAINTS",
            label: "constraints",
            must_continue: true,
            priority: "P0" as const,
            necessity: "required" as const,
            why_it_matters: "blocks decision",
          },
        ],
      },
    };
    assert.equal(
      computeMustAsk({
        can_ask: true,
        understanding: u,
        unresolved_conflict: false,
        blueprint: bp,
        dc,
      }),
      true,
      "Primary omit pool → Blueprint blocking DIR forms must_ask",
    );
    assert.equal(
      computeMustAsk({
        can_ask: true,
        understanding: u,
        unresolved_conflict: false,
        legal_candidate_dir_ids: new Set(),
        blueprint: bp,
        dc,
      }),
      false,
      "explicit empty Set must not form must_ask",
    );
    assert.equal(
      computeMustAsk({
        can_ask: true,
        understanding: u,
        unresolved_conflict: false,
        legal_candidate_dir_ids: new Set(["DIR-OPT-CONSTRAINTS"]),
        blueprint: bp,
        dc,
      }),
      true,
    );
    assert.equal(
      computeMustAsk({
        can_ask: true,
        understanding: u,
        unresolved_conflict: false,
        legal_candidate_dir_ids: new Set(["DIR-OPT-ON-TABLE"]),
        blueprint: bp,
        dc,
      }),
      false,
      "non-empty pool without blocking DIR → no must_ask",
    );
  });

  await check("FU2-I: Pending Answer + must_ask does not deliver ordinary ask", async () => {
    assert.ok(PRIMARY_QA_DEVELOPER_PROMPT.includes("专用权威优先"));
    assert.ok(
      PRIMARY_QA_DEVELOPER_PROMPT.includes("selected_need_id 与 formal_question 必须为 null"),
    );

    const session = collectingSession();
    const clarifyQ = "请在下列角色中明确选择一项：option / hard_constraint？";
    const clarifyPlan: AdaptiveQuestionPlan = {
      plan_id: "qp_role_clarify_h5r5r3",
      candidate_id: "cq_clarify",
      direction_id: session.decision_blueprint!.directions[0]!.direction_id,
      ddr_ids: ["DDR-TEST"],
      dir_ids: ["DIR-OPT-ON-TABLE"],
      fact_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
      missing_info: "role",
      decision_value: "decision_critical",
      ask_now_reason: "pending_answer_resolution",
      expected_info: "role",
      depth: 1,
      budget_cost: 1,
      remaining_hard_budget: 14,
      gate_class: "P0",
      scope_boundary: "test",
      rationale: "pending_clarify",
      question_text: clarifyQ,
      built_at: NOW,
      scoring_path: "pending_answer_resolution→clarify",
      collection_mode: "clarification",
      need_ids: [],
    };
    const pending: PendingAnswerResolution = {
      status: "pending",
      source_turn_id: "turn_pending_src",
      original_statement: "something unclear",
      original_classification: "vague_answer",
      unresolved_items: [
        {
          item_id: "uai_1",
          source_turn_id: "turn_pending_src",
          text: "something unclear",
          semantic_kind: "reality_fact",
          certainty: "unclear",
          reason: "role_ambiguous",
          sent_question_id: clarifyPlan.plan_id,
          authorized_role_codes: [
            "v1/dir/DIR-OPT-ON-TABLE/role/option",
            "v1/dir/DIR-OPT-CONSTRAINTS/role/hard_constraint",
          ],
          authorized_dir_ids: ["DIR-OPT-ON-TABLE"],
          source_statement: "something unclear",
          source_quote: "something unclear",
          attempts: 0,
        },
      ],
      rejected_items: [],
      authorized_role_codes: [
        "v1/dir/DIR-OPT-ON-TABLE/role/option",
        "v1/dir/DIR-OPT-CONSTRAINTS/role/hard_constraint",
      ],
      authorized_dir_ids: ["DIR-OPT-ON-TABLE"],
      sent_question_id: clarifyPlan.plan_id,
      clarification_plan: clarifyPlan,
      clarification_plan_id: clarifyPlan.plan_id,
      resolving_item_id: "uai_1",
      source_turn_ids: ["turn_pending_src"],
    };
    const seeded: POJUSessionState = {
      ...session,
      pending_answer_resolution: pending,
      adaptive_ask_plan: clarifyPlan,
      decision_understanding: {
        ...session.decision_understanding!,
        next_question_plan: clarifyPlan,
        last_sent_question: {
          question_text: clarifyQ,
          plan_id: clarifyPlan.plan_id,
          direction_id: clarifyPlan.direction_id,
          dir_ids: clarifyPlan.dir_ids,
          ddr_ids: clarifyPlan.ddr_ids,
          need_ids: [],
          fact_role_codes: clarifyPlan.fact_role_codes,
          turn_id: "turn_pending_src",
          conflict_clarification: null,
        },
      },
    };
    const turn = await runAdaptiveQuestionTurn({
      session: seeded,
      statement: "我选 option",
      source_turn_id: "turn_h5r5r3_dedicated",
      locale: "zh",
      now: NOW,
      test_hooks: {
        dcCollectPersist: persistHook(),
        primaryQaLunaCaller: async () => ({
          content: JSON.stringify({
            ...jointPrimary({
              selected_need_id: NEED_CONSTRAINTS,
              formal_question: FORMAL_Q,
              statement: "我选 option",
              with_extracted: false,
            }),
            pending_answer_resolution: {
              item_id: "uai_1",
              resolution: "choose_role",
              chosen_role: "option",
              intent_certainty: "explicit",
              evidence_summary: "user chose option",
            },
          }),
          provider: "Azure",
          model: "openai/gpt-6-luna-pro",
          finish_reason: "stop",
          tokens_used: 24,
        }),
      },
    });
    // Ordinary Primary formal ask must not be the user-visible ask.
    assert.notEqual(turn.authorized_question, FORMAL_Q);
    if (turn.plan) {
      assert.notEqual(turn.plan.question_text, FORMAL_Q);
      assert.ok(
        turn.plan.collection_mode === "clarification" ||
          String(turn.plan.scoring_path).includes("pending_answer_resolution") ||
          String(turn.plan.ask_now_reason).includes("pending_answer_resolution"),
      );
    }
    assert.equal(
      turn.understanding?.investigation_path?.selected_need_id ?? null,
      null,
    );
    assert.equal(
      turn.understanding?.investigation_path?.formal_question ?? null,
      null,
    );
    // must_ask honesty: blocking obligation still present on understanding.
    const stillMust = computeMustAsk({
      can_ask: true,
      understanding: turn.understanding ?? session.decision_understanding!,
      unresolved_conflict: false,
      blueprint: turn.session.decision_blueprint ?? session.decision_blueprint,
      dc: turn.session.decision_context ?? session.decision_context,
    });
    assert.equal(stillMust, true);
  });

  await check("C1-project: model_judged not pre-pooled; system_derived not askable", () => {
    const projected = projectReportInformationNeedsForPrimary({
      dc: collectingSession().decision_context,
      blueprint: collectingSession().decision_blueprint,
    });
    const modelJudged = projected.needs.filter(
      (n) => n.applicability === "model_judged",
    );
    assert.ok(modelJudged.length > 0);
    for (const n of modelJudged) {
      assert.equal(n.code_applicability_active, null);
    }
    const systemDerived = projected.needs.filter(
      (n) => n.applicability === "system_derived",
    );
    assert.ok(systemDerived.length > 0);
    for (const n of systemDerived) {
      assert.equal(n.code_applicability_active, false);
      assert.equal(n.user_ask_eligible, false);
    }
  });

  await check("FU2-A/B: unanswered ok; answered unknown/declined/stated reject", () => {
    const session = collectingSession();
    const open = resolveConstraints(session, []);
    assert.equal(open.ok, true);

    for (const status of ["unknown", "declined", "confirmed"] as const) {
      const closed = resolveConstraints(session, [
        constraintFact({
          fact_id: `rf_${status}`,
          status,
          source_turn_id: `turn_${status}`,
        }),
      ]);
      assert.equal(closed.ok, false, `status=${status} must reject`);
      if (!closed.ok) assert.match(closed.reason, /dir_answered_for_intake/);
    }
  });

  await check("FU2-C: P0 single user_estimate stays open; second estimate closes", () => {
    const session = collectingSession();
    const once = resolveConstraints(session, [
      constraintFact({
        fact_id: "rf_est_1",
        status: "unverified",
        verification_level: "user_estimate",
        source_turn_id: "turn_est_1",
      }),
    ]);
    assert.equal(once.ok, true, "first P0 estimate must remain askable");

    const twice = resolveConstraints(session, [
      constraintFact({
        fact_id: "rf_est_1",
        status: "unverified",
        verification_level: "user_estimate",
        source_turn_id: "turn_est_1",
      }),
      constraintFact({
        fact_id: "rf_est_2",
        status: "unverified",
        verification_level: "user_estimate",
        source_turn_id: "turn_est_2",
      }),
    ]);
    assert.equal(twice.ok, false);
    if (!twice.ok) assert.match(twice.reason, /dir_answered_for_intake/);
  });

  await check("FU2-D: deprecated and missing DC DIR fail closed", () => {
    const session = collectingSession();
    const deprecatedDc = {
      ...session.decision_context!,
      dirs: session.decision_context!.dirs.map((d) =>
        d.dir_id === "DIR-OPT-CONSTRAINTS"
          ? { ...d, id_lifecycle: "deprecated" as const }
          : d,
      ),
    };
    const dep = resolvePrimarySelectedNeed({
      selected_need_id: NEED_CONSTRAINTS,
      assessment: [
        { need_id: NEED_CONSTRAINTS, status: "relevant_now", rationale: "x" },
      ],
      blueprint: session.decision_blueprint!,
      dc: deprecatedDc,
    });
    assert.equal(dep.ok, false);
    if (!dep.ok) assert.match(dep.reason, /dir_deprecated/);

    const missingDc = {
      ...session.decision_context!,
      dirs: session.decision_context!.dirs.filter(
        (d) => d.dir_id !== "DIR-OPT-CONSTRAINTS",
      ),
    };
    const miss = resolvePrimarySelectedNeed({
      selected_need_id: NEED_CONSTRAINTS,
      assessment: [
        { need_id: NEED_CONSTRAINTS, status: "relevant_now", rationale: "x" },
      ],
      blueprint: session.decision_blueprint!,
      dc: missingDc,
    });
    assert.equal(miss.ok, false);
    if (!miss.ok) assert.match(miss.reason, /dir_missing_from_dc/);
  });

  await check("FU2-E: computeMustAsk respects answered/deprecated; empty Set unchanged", () => {
    const session = collectingSession();
    const u = {
      ...session.decision_understanding!,
      need_to_understand: {
        items: [
          {
            kind: "dir_based" as const,
            dir_id: "DIR-OPT-CONSTRAINTS",
            label: "constraints",
            must_continue: true,
            priority: "P0" as const,
            necessity: "required" as const,
            why_it_matters: "blocks",
          },
        ],
      },
    };
    const answeredDc = {
      ...session.decision_context!,
      reality_facts: [
        constraintFact({
          fact_id: "rf_must",
          status: "declined",
          source_turn_id: "turn_must",
        }),
      ],
    };
    assert.equal(
      computeMustAsk({
        can_ask: true,
        understanding: u,
        unresolved_conflict: false,
        blueprint: session.decision_blueprint,
        dc: answeredDc,
      }),
      false,
      "answered DIR must not form Primary must_ask",
    );
    assert.equal(
      computeMustAsk({
        can_ask: true,
        understanding: u,
        unresolved_conflict: false,
        legal_candidate_dir_ids: new Set(),
        blueprint: session.decision_blueprint,
        dc: session.decision_context,
      }),
      false,
    );
  });

  await check("FU2-F: need:dc:05c-option-conflict resolves with full roles", () => {
    const session = collectingSession();
    const need = reportInformationNeedById(NEED_OPTION_CONFLICT)!;
    assert.ok(need.fact_role_refs.length > 0);
    assert.equal(
      validateAskableDcNeedFactRoleCompleteness(need),
      null,
    );
    const resolved = resolvePrimarySelectedNeed({
      selected_need_id: NEED_OPTION_CONFLICT,
      assessment: [
        {
          need_id: NEED_OPTION_CONFLICT,
          status: "relevant_now",
          rationale: "options conflict material",
        },
      ],
      blueprint: session.decision_blueprint!,
      dc: session.decision_context!,
    });
    assert.equal(resolved.ok, true);
    if (!resolved.ok) throw new Error(resolved.reason);
    assert.deepEqual(resolved.dir_ids, ["DIR-OPT-ON-TABLE"]);
    assert.ok(
      resolved.fact_role_codes.includes("v1/dir/DIR-OPT-ON-TABLE/role/option"),
    );
  });

  await check("FU2-G: 07b resolves when page_07 active; rejects when inactive", () => {
    const session = collectingSession();
    const withRel = ensureDecisionBlueprint(
      {
        ...session,
        decision_context: draftDc([
          ...session.decision_context!.dirs,
          dir({
            dir_id: "DIR-REL-DYNAMICS",
            need: "Relationship dynamics",
            roles: ["rel_dynamic"],
            state: "unknown",
          }),
        ]),
      },
      { now: NOW },
    );
    const bpActive = {
      ...withRel.session.decision_blueprint!,
      page_07_emit: true,
    } as DecisionBlueprint;
    const bpInactive = {
      ...withRel.session.decision_blueprint!,
      page_07_emit: false,
    } as DecisionBlueprint;
    const need = reportInformationNeedById(NEED_OBS_INTERACTION)!;
    assert.equal(validateAskableDcNeedFactRoleCompleteness(need), null);
    const active = resolvePrimarySelectedNeed({
      selected_need_id: NEED_OBS_INTERACTION,
      assessment: [
        {
          need_id: NEED_OBS_INTERACTION,
          status: "relevant_now",
          rationale: "observed interaction",
        },
      ],
      blueprint: bpActive,
      dc: withRel.session.decision_context!,
    });
    assert.equal(active.ok, true);
    const inactive = resolvePrimarySelectedNeed({
      selected_need_id: NEED_OBS_INTERACTION,
      assessment: [
        {
          need_id: NEED_OBS_INTERACTION,
          status: "relevant_now",
          rationale: "observed interaction",
        },
      ],
      blueprint: bpInactive,
      dc: withRel.session.decision_context!,
    });
    assert.equal(inactive.ok, false);
    if (!inactive.ok) {
      assert.match(inactive.reason, /applicability|not_ask_eligible/);
    }
  });

  await check("FU2-H: SSOT integrity fails when required fact_role_ref removed", () => {
    const need = reportInformationNeedById(NEED_OPTION_CONFLICT)!;
    assert.equal(validateAskableDcNeedFactRoleCompleteness(need), null);
    const broken = {
      ...need,
      fact_role_refs: [],
    };
    const err = validateAskableDcNeedFactRoleCompleteness(broken);
    assert.ok(err);
    assert.match(String(err), /missing required fact_role/);
  });

  await check("FU2-I: Pending Control + must_ask does not deliver ordinary ask", async () => {
    const session = collectingSession();
    const controlQ = "请确认是否接受当前主题范围调整？";
    const controlPlan: AdaptiveQuestionPlan = {
      plan_id: "qp_pending_intake_control_h5r5r3",
      candidate_id: "cq_control",
      direction_id: session.decision_blueprint!.directions[0]!.direction_id,
      ddr_ids: ["DDR-TEST"],
      dir_ids: ["DIR-OPT-ON-TABLE"],
      fact_role_codes: [],
      missing_info: "control",
      decision_value: "decision_critical",
      ask_now_reason: "pending_intake_control",
      expected_info: "accept_or_decline",
      depth: 1,
      budget_cost: 1,
      remaining_hard_budget: 14,
      gate_class: "P0",
      scope_boundary: "test",
      rationale: "pending_control",
      question_text: controlQ,
      built_at: NOW,
      scoring_path: "pending_intake_control→confirm",
      collection_mode: "clarification",
      need_ids: [],
    };
    const pending: PendingIntakeControl = {
      status: "pending",
      source_turn_id: "turn_control_src",
      original_statement: "我想换主题",
      original_classification: "goal_change",
      items: [
        {
          item_id: "ctrl_1",
          kind: "topic_reassessment",
          text: "topic change",
          proposed_summary: "career → relocation",
          phase: "confirmation",
        } as never,
      ],
      clarification_plan: controlPlan,
      clarification_plan_id: controlPlan.plan_id,
      resolving_item_id: "ctrl_1",
      source_turn_ids: ["turn_control_src"],
    };
    const seeded: POJUSessionState = {
      ...session,
      pending_intake_control: pending,
      adaptive_ask_plan: controlPlan,
      decision_understanding: {
        ...session.decision_understanding!,
        next_question_plan: controlPlan,
        last_sent_question: {
          question_text: controlQ,
          plan_id: controlPlan.plan_id,
          direction_id: controlPlan.direction_id,
          dir_ids: controlPlan.dir_ids,
          ddr_ids: controlPlan.ddr_ids,
          need_ids: [],
          fact_role_codes: [],
          turn_id: "turn_control_src",
          conflict_clarification: null,
        },
      },
    };
    const turn = await runAdaptiveQuestionTurn({
      session: seeded,
      statement: "我接受",
      source_turn_id: "turn_h5r5r3_control",
      locale: "zh",
      now: NOW,
      test_hooks: {
        dcCollectPersist: persistHook(),
        primaryQaLunaCaller: async () => ({
          content: JSON.stringify({
            ...jointPrimary({
              selected_need_id: NEED_CONSTRAINTS,
              formal_question: FORMAL_Q,
              statement: "我接受",
              with_extracted: false,
            }),
            pending_control_resolution: {
              control_id: "ctrl_1",
              control_kind: "topic_reassessment",
              resolution: "accept",
              intent_certainty: "explicit",
              evidence_summary: "accepted",
            },
          }),
          provider: "Azure",
          model: "openai/gpt-6-luna-pro",
          finish_reason: "stop",
          tokens_used: 24,
        }),
      },
    });
    assert.notEqual(turn.authorized_question, FORMAL_Q);
    assert.equal(
      turn.understanding?.investigation_path?.selected_need_id ?? null,
      null,
    );
    assert.equal(
      turn.understanding?.investigation_path?.formal_question ?? null,
      null,
    );
    assert.equal(
      computeMustAsk({
        can_ask: true,
        understanding: turn.understanding ?? session.decision_understanding!,
        unresolved_conflict: false,
        blueprint: turn.session.decision_blueprint ?? session.decision_blueprint,
        dc: turn.session.decision_context ?? session.decision_context,
      }),
      true,
    );
  });

  await check("FU2-I: Conflict Clarification + must_ask does not deliver ordinary ask", async () => {
    const session = collectingSession();
    const conflictQ = "这两条说法冲突，请选择哪一条更准确？";
    const conflictPlan: AdaptiveQuestionPlan = {
      plan_id: "qp_conflict_clarify_h5r5r3",
      candidate_id: "cq_conflict",
      direction_id: session.decision_blueprint!.directions[0]!.direction_id,
      ddr_ids: ["DDR-TEST"],
      dir_ids: ["DIR-OPT-ON-TABLE"],
      fact_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
      missing_info: "conflict",
      decision_value: "decision_critical",
      ask_now_reason: "conflict_clarification",
      expected_info: "select_fact",
      depth: 1,
      budget_cost: 1,
      remaining_hard_budget: 14,
      gate_class: "P0",
      scope_boundary: "test",
      rationale: "conflict",
      question_text: conflictQ,
      built_at: NOW,
      scoring_path: "conflict_clarification→select_fact",
      collection_mode: "clarification",
      need_ids: [],
      conflict_clarification: {
        conflict_id: "cf_1",
        fact_ids: ["rf_a", "rf_b"],
      },
    };
    const seeded: POJUSessionState = {
      ...session,
      decision_context: {
        ...session.decision_context!,
        reality_facts: [
          {
            fact_id: "rf_a",
            statement: "Option A",
            status: "unverified",
            verification_level: "user_stated",
            source_turn_id: "t_a",
            related_dir_ids: ["DIR-OPT-ON-TABLE"],
            fact_roles: ["option"],
            created_at: NOW,
            updated_at: NOW,
          } as RealityFact,
          {
            fact_id: "rf_b",
            statement: "Option B",
            status: "unverified",
            verification_level: "user_stated",
            source_turn_id: "t_b",
            related_dir_ids: ["DIR-OPT-ON-TABLE"],
            fact_roles: ["option"],
            created_at: NOW,
            updated_at: NOW,
          } as RealityFact,
        ],
        conflicts: [
          {
            conflict_id: "cf_1",
            state: "open",
            fact_ids: ["rf_a", "rf_b"],
            conflict_field: "statement",
            statements_snapshot: ["Option A", "Option B"],
            summary: "options conflict",
            created_at: NOW,
            updated_at: NOW,
          } as never,
        ],
      },
      adaptive_ask_plan: conflictPlan,
      decision_understanding: {
        ...session.decision_understanding!,
        next_question_plan: conflictPlan,
        last_sent_question: {
          question_text: conflictQ,
          plan_id: conflictPlan.plan_id,
          direction_id: conflictPlan.direction_id,
          dir_ids: conflictPlan.dir_ids,
          ddr_ids: conflictPlan.ddr_ids,
          need_ids: [],
          fact_role_codes: conflictPlan.fact_role_codes,
          turn_id: "turn_conflict_src",
          conflict_clarification: {
            conflict_id: "cf_1",
            fact_ids: ["rf_a", "rf_b"],
          },
        },
      },
    };
    const turn = await runAdaptiveQuestionTurn({
      session: seeded,
      statement: "选 Option A",
      source_turn_id: "turn_h5r5r3_conflict",
      locale: "zh",
      now: NOW,
      test_hooks: {
        dcCollectPersist: persistHook(),
        primaryQaLunaCaller: async () => ({
          content: JSON.stringify({
            ...jointPrimary({
              selected_need_id: NEED_CONSTRAINTS,
              formal_question: FORMAL_Q,
              statement: "选 Option A",
              with_extracted: false,
            }),
            conflict_clarification_resolution: {
              conflict_id: "cf_1",
              resolution: "select_fact",
              selected_fact_id: "rf_a",
              intent_certainty: "explicit",
              evidence_summary: "chose A",
            },
          }),
          provider: "Azure",
          model: "openai/gpt-6-luna-pro",
          finish_reason: "stop",
          tokens_used: 24,
        }),
      },
    });
    assert.notEqual(turn.authorized_question, FORMAL_Q);
    assert.equal(
      turn.understanding?.investigation_path?.selected_need_id ?? null,
      null,
    );
    assert.equal(
      turn.understanding?.investigation_path?.formal_question ?? null,
      null,
    );
    assert.equal(
      computeMustAsk({
        can_ask: true,
        understanding: turn.understanding ?? session.decision_understanding!,
        unresolved_conflict: false,
        blueprint: turn.session.decision_blueprint ?? session.decision_blueprint,
        dc: turn.session.decision_context ?? session.decision_context,
      }),
      true,
    );
  });

  await check("public/sw.js unchanged", () => {
    assert.equal(sha256File("public/sw.js"), swBefore);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
