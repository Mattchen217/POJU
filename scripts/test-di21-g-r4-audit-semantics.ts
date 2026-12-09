/**
 * DI21-G-R4 — short-response classification + Code Gate post-DC audit.
 *
 *   pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-g-r4-audit-semantics.ts
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import {
  parsePrimaryQaModelOutput,
  type PrimaryQaLunaCaller,
  validatePrimaryNaturalResponse,
  naturalResponseAuditFromValidation,
} from "../lib/poju/decision-intake/primary-qa-model";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import {
  buildUnderstandingState,
  refreshDecisionUnderstanding,
} from "../lib/poju/decision-intake/understanding-state";
import {
  auditWhenCodeGateAuthorized,
  makePrimaryPartialSubstatus,
} from "../lib/poju/decision-intake/invalidate-unauthorized-ask-plan";
import type { CollectingDcTurnResult } from "../lib/poju/collecting-dc-turn";
import type {
  AdaptiveQuestionPlan,
  DecisionBlueprint,
  PrimaryPartialSubstatus,
  UnderstandingState,
} from "../lib/poju/decision-intake/types";
import type { DecisionContext } from "../lib/poju/decision-context/types";
import type { POJUSessionState } from "../lib/poju/types";
import { createInitialAgentState } from "../lib/poju/agent-state";
import { createDefaultControlPlane } from "../lib/poju/decision-context/control-plane";
import { testSessionState } from "./fixtures/intake-r6-session";
import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { bindClarificationCasApi } from "../lib/poju/decision-intake/clarification-cas-bridge";
import {
  releaseClarificationClaimCas,
  reserveClarificationClaimCas,
} from "../lib/poju/decision-intake/clarification-claim-cas";

installIntakeR6TestGlobals("dev_di21_g_r4_audit");
bindClarificationCasApi({
  reserveClarificationClaimCas,
  releaseClarificationClaimCas,
});

const NOW = "2026-12-08T22:00:00.000Z";
const OPTION_ROLE = "v1/dir/DIR-OPT-ON-TABLE/role/option";
const STATEMENT = "可选方案是留任、离职，或者内部转岗。";
const NATURAL =
  "你同时在意收入稳定与工作适配，这里需要先把可选路径与硬约束分开看清。";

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

function assertPartial(
  got: PrimaryPartialSubstatus | undefined,
  expect: Partial<PrimaryPartialSubstatus>,
) {
  assert.ok(got, "primary_partial missing");
  for (const [k, v] of Object.entries(expect)) {
    assert.equal((got as Record<string, unknown>)[k], v, `primary_partial.${k}`);
  }
}

function dir(input: {
  dir_id: string;
  need: string;
  roles: string[];
  state: "unknown" | "known";
}) {
  return {
    dir_id: input.dir_id,
    need: input.need,
    why: `Needed for ${input.dir_id}`,
    required_fact_roles: input.roles,
    current_state: input.state,
    partial_satisfaction: false,
    agenda_item_ids: [] as string[],
    id_lifecycle: "active" as const,
    may_affect_p5_ranking: true,
  };
}

function draftDc(dirs: ReturnType<typeof dir>[]): DecisionContext {
  return {
    context_id: "ctx_di21_g_r4",
    version: 1,
    status: "draft",
    content_hash: "h_r4",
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
      decision_question: "Should I leave my job?",
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
  } as DecisionContext;
}

function planShell(blueprint: DecisionBlueprint): AdaptiveQuestionPlan {
  const direction = blueprint.directions[0]!;
  const dirId = direction.dir_ids[0] ?? blueprint.dir_ids[0]!;
  return {
    plan_id: "qp_di21_g_r4",
    candidate_id: "cand_seed",
    direction_id: direction.direction_id,
    ddr_ids: blueprint.ddr_ids?.length ? [blueprint.ddr_ids[0]!] : ["DDR-TEST"],
    dir_ids: [dirId],
    fact_role_codes: [OPTION_ROLE],
    missing_info: "unknown",
    decision_value: "decision_critical",
    ask_now_reason: "test",
    expected_info: "options",
    depth: 1,
    budget_cost: 1,
    remaining_hard_budget: 15,
    gate_class: "P0",
    scope_boundary: "test",
    rationale: "test",
    question_text: "关于「Should I leave my job?」——有哪些真实可选方案？",
    built_at: NOW,
    scoring_path: "test",
  };
}

function collectingSession(opts?: {
  can_ask?: boolean;
}): POJUSessionState {
  const agent = createInitialAgentState({ original_question: "Should I leave my job?" });
  agent.current_phase = "collecting_context";
  const withBp = ensureDecisionBlueprint(
    testSessionState("sess_di21_g_r4", NOW, {
      original_question: "Should I leave my job?",
      has_profile: true,
      agent_v2: agent,
      control_plane: createDefaultControlPlane("collecting_context"),
      decision_context: {
        ...draftDc([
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
        ]),
        definition: {
          concrete_event: null,
          stakes: null,
          desired_outcome: "Find a sustainable next step without burning out",
          decision_question: "Should I leave my job?",
          goal_priorities: [],
          unacceptable_outcomes: [],
        },
        reality_facts: [
          {
            fact_id: "rf_status_seed",
            statement: "Current role is high pressure with limited growth",
            status: "confirmed",
            verification_level: "user_stated",
            source_turn_id: "turn_seed_status",
            related_dir_ids: ["DIR-STATUS-QUO"],
            fact_roles: ["status_quo"],
            created_at: NOW,
            updated_at: NOW,
          } as never,
        ],
      },
    }),
    { now: NOW },
  );
  const blueprint = withBp.session.decision_blueprint!;
  const plan = planShell(blueprint);
  const understanding = buildUnderstandingState({
    session: withBp.session,
    blueprint,
    now: NOW,
  });
  const canAsk = opts?.can_ask !== false;
  // Hard-budget exhaustion keeps can_ask=false across mid-turn refresh —
  // a soft readiness override alone is recomputed away by DC/understanding.
  const exhaustedBudget = canAsk
    ? understanding.budget
    : {
        ...understanding.budget,
        session_asked_count: understanding.budget.hard_budget_limit,
        remaining_hard_budget: 0,
      };
  const refreshed = refreshDecisionUnderstanding(
    {
      ...withBp.session,
      locked_output_locale: "zh",
      decision_understanding: {
        ...understanding,
        budget: exhaustedBudget,
        last_sent_question: {
          question_text: plan.question_text,
          plan_id: plan.plan_id,
          direction_id: plan.direction_id,
          dir_ids: plan.dir_ids,
          ddr_ids: plan.ddr_ids,
          fact_role_codes: plan.fact_role_codes,
          turn_id: "turn_last",
          conflict_clarification: null,
        },
        next_question_plan: plan,
        readiness: canAsk
          ? { verdict: "continue", can_ask: true, reasons: [] }
          : {
              verdict: "hard_budget_exhausted",
              can_ask: false,
              reasons: ["hard_budget_exhausted", "r4_forced_ready"],
            },
      },
      adaptive_ask_plan: canAsk ? plan : null,
    },
    { now: NOW },
  );
  return {
    ...refreshed,
    decision_understanding: refreshed.decision_understanding
      ? {
          ...refreshed.decision_understanding,
          current_intake_layer: "report_details",
          budget: canAsk
            ? refreshed.decision_understanding.budget
            : {
                ...refreshed.decision_understanding.budget,
                session_asked_count:
                  refreshed.decision_understanding.budget.hard_budget_limit,
                remaining_hard_budget: 0,
              },
          readiness: canAsk
            ? refreshed.decision_understanding.readiness
            : {
                verdict: "hard_budget_exhausted",
                can_ask: false,
                reasons: ["hard_budget_exhausted", "r4_forced_ready"],
              },
          next_question_plan: canAsk
            ? refreshed.decision_understanding.next_question_plan
            : null,
        }
      : refreshed.decision_understanding,
    adaptive_ask_plan: canAsk ? refreshed.adaptive_ask_plan : null,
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

function legalCands(payload: Record<string, unknown>) {
  const block = payload.legal_candidates;
  if (!Array.isArray(block)) return [] as Array<{ candidate_id: string; dir_ids?: string[] }>;
  return block
    .map((c) => {
      if (!c || typeof c !== "object") return null;
      const o = c as Record<string, unknown>;
      const candidate_id = String(o.candidate_id ?? "").trim();
      if (!candidate_id) return null;
      const dir_ids = Array.isArray(o.dir_ids)
        ? o.dir_ids.map((d) => String(d))
        : [];
      return { candidate_id, dir_ids };
    })
    .filter((x): x is { candidate_id: string; dir_ids: string[] } => Boolean(x));
}

function jointJson(args: {
  prefs: Array<{ candidate_id: string; question_text: string; rationale: string }>;
  responseMarker: string;
  response_text?: string;
}) {
  return {
    answer_interpretation: {
      classification: "clear_answer",
      extracted_items: [
        {
          text: "Stay, leave, or transfer internally",
          semantic_kind: "reality_fact",
          role_hint: null,
          role_code_hint: OPTION_ROLE,
          certainty: "explicit",
          source_quote: STATEMENT,
        },
      ],
      unresolved_aspects: [],
      explanation: "User named options.",
    },
    understanding: {
      current_understanding_narrative:
        "用户正在比较留任、离职与内部转岗，关键约束与风险仍需继续澄清。",
      understood_labels: [],
      need_to_understand: [],
      problem_understanding_assessment: {
        statement: "问题边界已较清楚",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: true,
      },
      desired_outcome_assessment: {
        statement: "期望仍需澄清",
        supporting_fact_ids: [],
        unresolved_ambiguities: ["desired_outcome"],
        sufficient_proposal: false,
      },
      report_coverage_assessment: { missing_required_sections: [], notes: "" },
      current_intake_layer: "report_details",
    },
    question_preferences: args.prefs,
    response: {
      response_text:
        args.response_text ?? `${args.responseMarker}先把硬约束说清楚。`,
      suggested_replies: [
        { label: "财务", value: "财务缓冲" },
        { label: "成长", value: "成长空间" },
        { label: "不清楚", value: "还不清楚" },
      ],
    },
  };
}

function lunaOk(content: string): Awaited<ReturnType<PrimaryQaLunaCaller>> {
  return {
    content,
    provider: "Azure",
    model: "openai/gpt-6-luna-pro",
    finish_reason: "stop",
    tokens_used: 24,
  };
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

function parseOpts(session: POJUSessionState) {
  return {
    legalCandidateIds: new Set(["cand_a"]),
    readinessCanAsk: true,
    mustAsk: true,
    ssotNeedIds: new Set<string>(),
    candidateNeedIds: new Map([["cand_a", [] as readonly string[]]]),
    session,
    codeLayer: "problem_understanding" as const,
    init_only: false,
  };
}

async function main() {
  console.log("DI21-G-R5 audit semantics (R4 suite + placeholder vs rejection)");

  await check("E1: short / empty natural response classification via parser", () => {
    const session = collectingSession();
    const opts = parseOpts(session);

    assert.equal(validatePrimaryNaturalResponse(undefined).ok, false);
    assert.equal(
      naturalResponseAuditFromValidation(validatePrimaryNaturalResponse(undefined)),
      "unavailable",
    );
    assert.equal(
      naturalResponseAuditFromValidation(validatePrimaryNaturalResponse(null)),
      "unavailable",
    );
    assert.equal(
      naturalResponseAuditFromValidation(validatePrimaryNaturalResponse("")),
      "unavailable",
    );
    assert.equal(
      naturalResponseAuditFromValidation(validatePrimaryNaturalResponse("   ")),
      "unavailable",
    );

    const short = validatePrimaryNaturalResponse("短文案");
    assert.equal(short.ok, false);
    if (!short.ok) assert.equal(short.reason, "response_too_short");
    assert.equal(naturalResponseAuditFromValidation(short), "invalid");

    const jsonLike = validatePrimaryNaturalResponse('{"a":1}');
    assert.equal(naturalResponseAuditFromValidation(jsonLike), "invalid");

    assert.equal(
      naturalResponseAuditFromValidation(validatePrimaryNaturalResponse(NATURAL)),
      "validated",
    );

    const shortParsed = parsePrimaryQaModelOutput(
      {
        answer_interpretation: { not: "schema" },
        response: { response_text: "短文案" },
      },
      opts,
    );
    assert.equal(shortParsed.ok, false);
    if (shortParsed.ok) return;
    assert.equal(shortParsed.salvage_response_text, undefined);
    assert.equal(shortParsed.primary_partial.natural_response, "invalid");
    assert.equal(shortParsed.primary_partial.formal_ask, "not_required");

    const emptyParsed = parsePrimaryQaModelOutput(
      {
        answer_interpretation: { not: "schema" },
        response: { response_text: "" },
      },
      opts,
    );
    assert.equal(emptyParsed.ok, false);
    if (emptyParsed.ok) return;
    assert.equal(emptyParsed.primary_partial.natural_response, "unavailable");
  });

  await check("helper: Code Gate audit clear_cause matrix (R5)", () => {
    assert.deepEqual(
      auditWhenCodeGateAuthorized({
        clear_cause: "candidate_rejected_after_dc",
      }),
      {
        question_preferences: "valid",
        post_dc_candidate_validation: "rejected",
        formal_ask: "authorized",
      },
    );
    assert.deepEqual(
      auditWhenCodeGateAuthorized({
        clear_cause: "gate_overrode_placeholder",
      }),
      {
        question_preferences: "valid",
        post_dc_candidate_validation: "passed",
        formal_ask: "authorized",
      },
    );
    assert.deepEqual(
      auditWhenCodeGateAuthorized({
        clear_cause: "parser_preferences_invalid",
      }),
      {
        question_preferences: "invalid",
        post_dc_candidate_validation: "not_required",
        formal_ask: "authorized",
      },
    );
  });

  await check("A: ordinary post-DC pref death + Code Gate → valid/rejected/authorized", async () => {
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r4_a",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          const cands = legalCands(payload);
          const optCands = cands.filter(
            (c) =>
              (c.dir_ids ?? []).includes("DIR-OPT-ON-TABLE") &&
              c.candidate_id.startsWith("cq_dir_"),
          );
          assert.ok(optCands.length >= 1, "need pre-DC option candidates");
          return lunaOk(
            JSON.stringify(
              jointJson({
                responseMarker: "R4_A:",
                prefs: optCands.map((c) => ({
                  candidate_id: c.candidate_id,
                  question_text: `继续追问 ${c.candidate_id}`,
                  rationale: "dies_post_dc",
                })),
              }),
            ),
          );
        },
      },
    });
    assert.ok(turn.model_response_text?.includes("R4_A:"));
    assert.ok(
      turn.authorized_question,
      `Code Gate must authorize; outcome=${turn.outcome} err=${turn.ask_error}`,
    );
    assert.ok(turn.plan?.question_text);
    assert.equal(turn.plan!.question_text.startsWith("继续追问 "), false);
    assertPartial(turn.primary_partial, {
      question_preferences: "valid",
      post_dc_candidate_validation: "rejected",
      formal_ask: "authorized",
    });
  });

  await check("A2: ordinary placeholder override + Code Gate → valid/passed/authorized", async () => {
    // Preference candidate remains legal post-DC; wording is offline placeholder;
    // Gate deliberately replaces it. Not a candidate-membership rejection.
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r5_a2_placeholder",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaModel: async (ctx) => {
          const gateId = ctx.plan?.candidate_id?.trim() || "";
          const legalIds = new Set(
            ctx.legal_candidate_ids.map((id) => id.trim()).filter(Boolean),
          );
          // Prefer a non-Gate legal id that will still be legal after DC update.
          // Constraints DIR often survives option-fact commits.
          const nonGate =
            ctx.legal_candidates.find(
              (c) =>
                c.candidate_id.trim() !== gateId &&
                legalIds.has(c.candidate_id.trim()) &&
                (c.dir_ids ?? []).includes("DIR-OPT-CONSTRAINTS"),
            ) ??
            ctx.legal_candidates.find(
              (c) =>
                c.candidate_id.trim() !== gateId &&
                legalIds.has(c.candidate_id.trim()),
            );
          assert.ok(gateId, "A2 needs Gate candidate_id");
          assert.ok(nonGate, "A2 needs a non-Gate legal candidate");
          return jointJson({
            responseMarker: "R5_A2:",
            prefs: [
              {
                candidate_id: nonGate.candidate_id,
                question_text: `为推进当前决策理解，请补充与「${nonGate.candidate_id}」相关的关键信息`,
                rationale: "placeholder_override",
              },
            ],
          });
        },
      },
    });
    assert.ok(turn.model_response_text?.includes("R5_A2:"));
    assert.ok(
      turn.authorized_question,
      `Code Gate must authorize placeholder override; outcome=${turn.outcome} err=${turn.ask_error}`,
    );
    assert.equal(
      turn.authorized_question?.startsWith("为推进当前决策理解，请补充与「"),
      false,
    );
    assert.ok(turn.plan?.candidate_id);
    assertPartial(turn.primary_partial, {
      question_preferences: "valid",
      post_dc_candidate_validation: "passed",
      formal_ask: "authorized",
    });
  });

  await check("B: init_only placeholder override + Code Gate → valid/passed/authorized", async () => {
    // Init Primary runs after DC — legal set is already current. This fixture is
    // Gate overriding offline-placeholder wording, NOT genuine post-DC rejection.
    // (Init has no pre-DC Primary / post-DC revalidation split.)
    let prefCandidateId = "";
    let gateCandidateId = "";
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: "",
      source_turn_id: "turn_r5_b_init",
      now: NOW,
      locale: "zh",
      init_only: true,
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaModel: async (ctx) => {
          const gateId = ctx.plan?.candidate_id?.trim() || "";
          const legalIds = new Set(
            ctx.legal_candidate_ids.map((id) => id.trim()).filter(Boolean),
          );
          const nonGate = ctx.legal_candidates.find(
            (c) =>
              c.candidate_id.trim() &&
              c.candidate_id.trim() !== gateId &&
              legalIds.has(c.candidate_id.trim()),
          );
          assert.ok(gateId, "init B needs Gate plan candidate_id");
          assert.ok(nonGate, "init B needs a non-Gate legal candidate");
          assert.ok(
            legalIds.has(nonGate.candidate_id.trim()),
            "pref candidate must be in current legal set",
          );
          assert.ok(legalIds.has(gateId), "Gate candidate must be legal");
          prefCandidateId = nonGate.candidate_id.trim();
          gateCandidateId = gateId;
          return jointJson({
            responseMarker: "R5_B:",
            prefs: [
              {
                candidate_id: nonGate.candidate_id,
                question_text: `为推进当前决策理解，请补充与「${nonGate.candidate_id}」相关的关键信息`,
                rationale: "placeholder_override_not_post_dc_reject",
              },
            ],
          });
        },
      },
    });
    assert.ok(turn.model_response_text?.includes("R5_B:"));
    assert.ok(
      turn.authorized_question,
      `Init Code Gate must authorize; outcome=${turn.outcome} err=${turn.ask_error}`,
    );
    assert.equal(
      turn.authorized_question?.startsWith("为推进当前决策理解，请补充与「"),
      false,
    );
    assert.ok(prefCandidateId);
    assert.ok(gateCandidateId);
    assert.equal(turn.plan?.candidate_id, gateCandidateId);
    assert.notEqual(turn.plan?.candidate_id, prefCandidateId);
    assertPartial(turn.primary_partial, {
      question_preferences: "valid",
      post_dc_candidate_validation: "passed",
      formal_ask: "authorized",
    });
  });

  await check("C: parser preference failure + Code Gate → invalid/not_required/authorized", async () => {
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r4_c",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async () =>
          lunaOk(
            JSON.stringify(
              jointJson({
                responseMarker: "R4_C:",
                prefs: [],
              }),
            ),
          ),
      },
    });
    assert.ok(turn.model_response_text?.includes("R4_C:"));
    assert.ok(
      turn.authorized_question,
      `Gate must authorize empty-prefs turn; outcome=${turn.outcome}`,
    );
    assertPartial(turn.primary_partial, {
      question_preferences: "invalid",
      post_dc_candidate_validation: "not_required",
      formal_ask: "authorized",
    });
  });

  await check("D: readiness can_ask=false → ask stages not_required", async () => {
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession({ can_ask: false }),
      statement: STATEMENT,
      source_turn_id: "turn_r4_d",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async () =>
          lunaOk(
            JSON.stringify(
              jointJson({
                responseMarker: "R4_D:",
                prefs: [
                  {
                    candidate_id: "should_be_ignored",
                    question_text: "这不该成为正式提问。",
                    rationale: "ready_stop",
                  },
                ],
              }),
            ),
          ),
      },
    });
    assert.equal(turn.understanding?.readiness.can_ask, false);
    assert.equal(turn.authorized_question, null);
    assert.equal(turn.plan, null);
    assertPartial(turn.primary_partial, {
      question_preferences: "not_required",
      post_dc_candidate_validation: "not_required",
      formal_ask: "not_required",
    });
  });

  await check("E2: short body production path → invalid, no salvage display", async () => {
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r4_e",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaModel: async () => ({
          answer_interpretation: { not: "schema" },
          response: { response_text: "短文案" },
        }),
      },
    });
    assert.equal(turn.model_response_text, undefined);
    assert.equal(turn.primary_partial?.natural_response, "invalid");
    assert.equal(turn.primary_partial?.formal_ask, "not_required");
  });

  await check("F: transport failure → unavailable / not_evaluated / not_required", async () => {
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r4_f",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async () => {
          throw new Error("r4_transport");
        },
      },
    });
    assert.equal(turn.model_response_text, undefined);
    assertPartial(turn.primary_partial, {
      natural_response: "unavailable",
      understanding: "not_evaluated",
      formal_ask: "not_required",
    });
  });

  await check("G: handleUserMessage meta matches composition", async () => {
    const { handleUserMessage } = await import("../lib/poju/agent");
    // Blueprint-backed session + plan text that passes assertPlanQuestionTextValid
    // and ordinaryPlanNeedIdsValid (guard attach).
    const live = collectingSession();
    const ask = "关于「Should I leave my job?」——有哪些真实可选方案？";
    const plan: AdaptiveQuestionPlan = {
      ...live.adaptive_ask_plan!,
      plan_id: "plan_r4_meta_ask",
      question_text: ask,
      // Must appear in question_text (role focus stem includes a fullwidth "（"
      // that the user-facing ask does not).
      expected_info: "真实可选方案",
      missing_info: "真实可选方案",
      need_ids: ["need:dc:DIR-OPT-ON-TABLE"],
      collection_mode: "ordinary",
    };
    {
      const { assertPlanQuestionTextValid } = await import(
        "../lib/poju/decision-intake/question-generation"
      );
      const v = assertPlanQuestionTextValid(plan);
      assert.ok(v.ok, `G fixture plan invalid: ${JSON.stringify(v)}`);
    }
    const understanding = {
      ...live.decision_understanding!,
      last_sent_question: null,
      next_question_plan: plan,
      readiness: { verdict: "continue" as const, can_ask: true, reasons: [] },
      current_understanding: {
        ...live.decision_understanding!.current_understanding,
        summary: "r4",
      },
    };

    const baseSession: POJUSessionState = {
      ...live,
      session_id: "s_r4_meta",
      // Wall-clock expiry guard uses Date.now(); keep fixture alive past fixed NOW.
      expires_at: "2099-01-01T00:00:00.000Z",
      decision_understanding: {
        ...understanding,
        next_question_plan: null,
      },
      adaptive_ask_plan: null,
    };
    baseSession.agent_v2!.current_phase = "collecting_context";

    const partial = makePrimaryPartialSubstatus({
      model: "model_success",
      natural_response: "validated",
      understanding: "validated",
      question_preferences: "valid",
      post_dc_candidate_validation: "rejected",
      formal_ask: "authorized",
    });

    const collectingOverride: CollectingDcTurnResult = {
      session: {
        ...baseSession,
        decision_understanding: understanding,
        adaptive_ask_plan: plan,
      },
      outcome: "dc_committed",
      ask_planned: true,
      plan,
      authorized_question: ask,
      understanding,
      model_response_text: NATURAL,
      answer_event: null,
      primary_partial: partial,
      understanding_model_status: "model_success",
    };

    {
      const { guardAndAttachAuthorizedQuestion } = await import(
        "../lib/poju/decision-intake/adaptive-turn"
      );
      // Clone — probe must not mutate the override session (would set last_sent).
      const probe = guardAndAttachAuthorizedQuestion(
        {
          ...collectingOverride.session,
          decision_understanding: {
            ...understanding,
            last_sent_question: null,
          },
        },
        plan,
        "turn_r4_meta",
        NOW,
      );
      assert.ok(
        probe.attached,
        `G guard probe failed: ${probe.block_reason}`,
      );
    }
    const out = await handleUserMessage({
      session: baseSession,
      userMessage: "继续。",
      locale: "zh-CN",
      __testOnlyCollectingDcTurn: collectingOverride,
    });
    const asst = [...out.messages].reverse().find((m) => m.role === "assistant");
    assert.ok(asst);
    assert.ok(
      asst!.content.includes(NATURAL),
      `natural missing in ${JSON.stringify(asst!.content).slice(0, 240)}`,
    );
    assert.ok(
      asst!.content.includes(ask),
      `ask missing in ${JSON.stringify(asst!.content).slice(0, 240)}`,
    );
    assert.equal(asst!.meta?.di2_natural_reply_displayed, true);
    assert.equal(asst!.meta?.di2_authorized_ask_displayed, true);
    assert.deepEqual(asst!.meta?.di2_primary_partial, partial);
  });

  console.log(
    `\nDI21-G-R5 audit semantics done: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
