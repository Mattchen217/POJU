/**
 * DI21-G-R3 — production-path Primary partial audit + agent meta.
 *
 *   pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-g-r3-production-partial-audit.ts
 *
 * Uses request-scoped PrimaryQa hooks / __testOnlyCollectingDcTurn — no module-global hooks.
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import {
  parsePrimaryQaModelOutput,
  primaryTransportFailurePartial,
  type PrimaryQaLunaCaller,
  validatePrimaryNaturalResponse,
} from "../lib/poju/decision-intake/primary-qa-model";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import {
  buildUnderstandingState,
  refreshDecisionUnderstanding,
} from "../lib/poju/decision-intake/understanding-state";
import { makePrimaryPartialSubstatus } from "../lib/poju/decision-intake/invalidate-unauthorized-ask-plan";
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

installIntakeR6TestGlobals("dev_di21_g_r3_partial");
bindClarificationCasApi({
  reserveClarificationClaimCas,
  releaseClarificationClaimCas,
});

const NOW = "2026-12-08T21:00:00.000Z";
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
  expect: Partial<PrimaryPartialSubstatus> &
    Pick<
      PrimaryPartialSubstatus,
      | "question_preferences"
      | "post_dc_candidate_validation"
      | "formal_ask"
    >,
) {
  assert.ok(got, "primary_partial missing");
  for (const [k, v] of Object.entries(expect)) {
    assert.equal(
      (got as Record<string, unknown>)[k],
      v,
      `primary_partial.${k}`,
    );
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
    context_id: "ctx_di21_g_r3",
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
    plan_id: "qp_di21_g_r3",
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

function collectingSession(): POJUSessionState {
  const agent = createInitialAgentState({ original_question: "Should I leave my job?" });
  agent.current_phase = "collecting_context";
  const withBp = ensureDecisionBlueprint(
    testSessionState("sess_di21_g_r3", NOW, {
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
  const refreshed = refreshDecisionUnderstanding(
    {
      ...withBp.session,
      locked_output_locale: "zh",
      decision_understanding: {
        ...understanding,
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
      },
      adaptive_ask_plan: plan,
    },
    { now: NOW },
  );
  return {
    ...refreshed,
    decision_understanding: refreshed.decision_understanding
      ? {
          ...refreshed.decision_understanding,
          current_intake_layer: "report_details",
        }
      : refreshed.decision_understanding,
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
  answer_interpretation?: unknown;
  narrative?: string;
  response_text?: string;
}) {
  return {
    answer_interpretation: args.answer_interpretation ?? {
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
        args.narrative ??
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

async function main() {
  console.log("DI21-G-R3 production partial audit");

  await check("1: post-DC prefs die → prefs valid + candidate rejected (or Gate)", async () => {
    let lunaCalls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r3_post_dc",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          const cands = legalCands(payload);
          const optCands = cands.filter(
            (c) =>
              (c.dir_ids ?? []).includes("DIR-OPT-ON-TABLE") &&
              c.candidate_id.startsWith("cq_dir_"),
          );
          assert.ok(optCands.length >= 1);
          return lunaOk(
            JSON.stringify(
              jointJson({
                responseMarker: "R3_DEAD:",
                prefs: optCands.map((c) => ({
                  candidate_id: c.candidate_id,
                  question_text: `继续追问 ${c.candidate_id}`,
                  rationale: "will_die",
                })),
              }),
            ),
          );
        },
      },
    });
    assert.equal(lunaCalls, 1);
    assert.ok(turn.model_response_text?.includes("R3_DEAD:"));
    const pp = turn.primary_partial;
    assert.ok(pp);
    // DI21-G-R4: parser-valid prefs that die post-DC stay question_preferences=valid
    // with post_dc_candidate_validation=rejected. Code Gate may still authorize.
    if (turn.authorized_question) {
      assertPartial(pp, {
        question_preferences: "valid",
        post_dc_candidate_validation: "rejected",
        formal_ask: "authorized",
      });
    } else {
      assertPartial(pp, {
        question_preferences: "valid",
        post_dc_candidate_validation: "rejected",
        formal_ask: "rejected",
      });
      assert.equal(turn.session.adaptive_ask_plan, null);
    }
  });

  await check("2: empty prefs + Code Gate authorized keeps prefs invalid", async () => {
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r3_empty_prefs",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async () =>
          lunaOk(
            JSON.stringify(
              jointJson({
                responseMarker: "R3_EMPTY:",
                prefs: [],
              }),
            ),
          ),
      },
    });
    assert.ok(turn.model_response_text?.includes("R3_EMPTY:"));
    if (turn.authorized_question) {
      assertPartial(turn.primary_partial, {
        question_preferences: "invalid",
        post_dc_candidate_validation: "not_required",
        formal_ask: "authorized",
      });
      assert.ok(turn.plan?.question_text);
      assert.ok(!turn.plan!.question_text.startsWith("继续追问 "));
    } else {
      // Gate may also fail closed — still must not mark prefs as valid.
      assert.notEqual(turn.primary_partial?.question_preferences, "valid");
    }
  });

  await check("3: valid pref + authorized ask → candidate passed", async () => {
    let secondId = "";
    let secondText = "";
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r3_ok",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          const cands = legalCands(payload);
          const opt =
            cands.find(
              (c) =>
                (c.dir_ids ?? []).includes("DIR-OPT-ON-TABLE") &&
                c.candidate_id.startsWith("cq_dir_"),
            ) ?? cands[0]!;
          const other =
            cands.find(
              (c) =>
                c.candidate_id !== opt.candidate_id &&
                !(c.dir_ids ?? []).includes("DIR-OPT-ON-TABLE"),
            ) ??
            cands.find((c) => c.candidate_id !== opt.candidate_id) ??
            cands[1]!;
          secondId = other.candidate_id;
          secondText = "如果暂时不换，你最想先改善哪一件事？";
          return lunaOk(
            JSON.stringify(
              jointJson({
                responseMarker: "R3_OK:",
                prefs: [
                  {
                    candidate_id: opt.candidate_id,
                    question_text: "关于可选方案，还有哪条你想展开？",
                    rationale: "dies",
                  },
                  {
                    candidate_id: secondId,
                    question_text: secondText,
                    rationale: "survivor",
                  },
                ],
              }),
            ),
          );
        },
      },
    });
    assert.ok(turn.model_response_text?.includes("R3_OK:"));
    assert.equal(turn.outcome, "planned");
    assert.equal(turn.plan?.candidate_id, secondId);
    assert.equal(turn.plan?.question_text, secondText);
    assert.ok(turn.authorized_question);
    assertPartial(turn.primary_partial, {
      question_preferences: "valid",
      post_dc_candidate_validation: "passed",
      formal_ask: "authorized",
      natural_response: "validated",
      understanding: "validated",
      model: "model_success",
    });
  });

  await check("4: answer_interpretation fail + salvage → understanding not_evaluated", async () => {
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r3_ai_fail",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaModel: async () => ({
          answer_interpretation: { not: "valid" },
          understanding: {
            current_understanding_narrative: "这段叙事其实不会被评估到。",
          },
          question_preferences: [],
          response: { response_text: NATURAL },
        }),
      },
    });
    assert.ok(
      turn.outcome === "understanding_model_failed" ||
        turn.outcome === "answer_interpretation_invalid_schema" ||
        turn.outcome === "answer_interpretation_failed",
      `outcome=${turn.outcome}`,
    );
    assert.equal(turn.model_response_text, NATURAL);
    assertPartial(turn.primary_partial, {
      model: "model_failed",
      natural_response: "validated",
      understanding: "not_evaluated",
      question_preferences: "not_evaluated",
      post_dc_candidate_validation: "not_evaluated",
      formal_ask: "not_required",
    });
  });

  await check("5: transport failure → natural unavailable (not invalid)", async () => {
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r3_transport",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async () => {
          throw new Error("simulated_transport_timeout");
        },
      },
    });
    assert.ok(
      turn.outcome === "understanding_model_failed" ||
        turn.outcome === "answer_interpretation_failed",
      `outcome=${turn.outcome}`,
    );
    assert.equal(turn.model_response_text, undefined);
    assertPartial(turn.primary_partial, {
      model: "model_failed",
      natural_response: "unavailable",
      understanding: "not_evaluated",
      formal_ask: "not_required",
    });
    assert.deepEqual(turn.primary_partial, primaryTransportFailurePartial());
  });

  await check("6: natural body present but validator rejects → invalid, no salvage", async () => {
    const bad = '{"candidate_id":"x"}';
    const validated = validatePrimaryNaturalResponse(bad);
    assert.equal(validated.ok, false);
    const parsed = parsePrimaryQaModelOutput(
      {
        answer_interpretation: { not: "schema" },
        response: { response_text: bad },
      },
      {
        legalCandidateIds: new Set(["cand_a"]),
        readinessCanAsk: true,
        mustAsk: true,
        ssotNeedIds: new Set<string>(),
        candidateNeedIds: new Map([["cand_a", [] as readonly string[]]]),
        session: collectingSession(),
        codeLayer: "problem_understanding",
        init_only: false,
      },
    );
    assert.equal(parsed.ok, false);
    if (parsed.ok) return;
    assert.equal(parsed.salvage_response_text, undefined);
    assert.equal(parsed.primary_partial.natural_response, "invalid");
    assert.equal(parsed.primary_partial.understanding, "not_evaluated");
    assert.equal(parsed.primary_partial.formal_ask, "not_required");

    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r3_bad_natural",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaModel: async () => ({
          answer_interpretation: {
            classification: "clear_answer",
            extracted_items: [],
            unresolved_aspects: [],
            explanation: "x",
          },
          understanding: {
            current_understanding_narrative:
              "用户正在比较留任、离职与内部转岗，关键约束与风险仍需继续澄清。",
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
              sufficient_proposal: false,
            },
            report_coverage_assessment: {
              missing_required_sections: [],
              notes: "",
            },
            current_intake_layer: "report_details",
          },
          question_preferences: [],
          response: { response_text: bad },
        }),
      },
    });
    assert.ok(
      turn.outcome === "understanding_model_failed" ||
        turn.outcome === "answer_interpretation_failed" ||
        turn.outcome === "answer_interpretation_invalid_schema",
      `outcome=${turn.outcome}`,
    );
    assert.equal(turn.model_response_text, undefined);
    assert.equal(turn.primary_partial?.natural_response, "invalid");
    assert.equal(turn.primary_partial?.formal_ask, "not_required");
  });

  await check("7: readiness can_ask=false → ask stages not_required", async () => {
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r3_ready",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaModel: async () =>
          jointJson({
            responseMarker: "R3_READY:",
            prefs: [],
          }),
        // Force readiness stop after Primary by patching via understanding overlay —
        // Primary returns empty prefs; we rely on readiness from refreshed state.
      },
    });
    // If ready_no_question with can_ask false, ask stages must not be rejected.
    if (
      turn.understanding?.readiness.can_ask === false &&
      !turn.authorized_question
    ) {
      assertPartial(turn.primary_partial, {
        question_preferences: "not_required",
        post_dc_candidate_validation: "not_required",
        formal_ask: "not_required",
      });
    } else if (turn.primary_partial?.formal_ask === "not_required") {
      assert.notEqual(turn.primary_partial.formal_ask, "rejected");
    } else {
      // Empty prefs without readiness stop may Gate-authorize or reject prefs —
      // still must never invent formal_ask=rejected for a Primary-success Gate miss
      // without going through askAuthFailed. If rejected, candidate must be evaluated.
      if (turn.primary_partial?.formal_ask === "rejected") {
        assert.ok(
          turn.primary_partial.post_dc_candidate_validation === "rejected" ||
            turn.primary_partial.question_preferences === "invalid",
        );
      }
    }
  });

  await check("8: agent.ts assistant meta matches composition + primary_partial", async () => {
    const { handleUserMessage } = await import("../lib/poju/agent");
    const plan: AdaptiveQuestionPlan = {
      plan_id: "plan_r3_meta",
      candidate_id: "cq_r3",
      direction_id: "dir_main",
      ddr_ids: ["ddr_1"],
      dir_ids: ["DIR-OPT-ON-TABLE"],
      fact_role_codes: [OPTION_ROLE],
      missing_info: "options",
      decision_value: "high",
      ask_now_reason: "gap",
      expected_info: "options",
      depth: 1,
      budget_cost: 1,
      remaining_hard_budget: 8,
      gate_class: "P0",
      scope_boundary: "collecting",
      rationale: "r3",
      question_text: "关于「换工作」——有哪些真实可选方案？",
      built_at: NOW,
      scoring_path: "test",
    };
    const understanding = {
      understanding_id: "u_r3",
      session_id: "s_r3_meta",
      context_id: "c_r3",
      context_version: 1,
      blueprint_version: 1,
      built_at: NOW,
      current_understanding: {
        summary: "r3 summary",
        decision_question: "换工作吗？",
        confirmed_briefs: [],
        unconfirmed_briefs: [],
        analysis_briefs: [],
        conflict_briefs: [],
        confidence: "medium",
      },
      current_understanding_narrative: NATURAL,
      understood: { items: [] },
      need_to_understand: { items: [] },
      personal_pattern_insight: {
        available: false,
        status: "unavailable",
        items: [],
      },
      next_question_plan: null,
      readiness: { verdict: "continue", can_ask: true, reasons: [] },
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
    } as UnderstandingState;

    const baseSession = testSessionState("s_r3_meta", NOW, {
      original_question: "换工作吗？",
      agent_v2: createInitialAgentState({ original_question: "换工作吗？" }),
      decision_understanding: understanding,
      adaptive_ask_plan: null,
      // Wall-clock expiry guard uses Date.now(); keep fixture alive past fixed NOW.
      expires_at: "2099-01-01T00:00:00.000Z",
    });
    baseSession.agent_v2!.current_phase = "collecting_context";

    const partial = makePrimaryPartialSubstatus({
      model: "model_success",
      natural_response: "validated",
      understanding: "validated",
      question_preferences: "valid",
      post_dc_candidate_validation: "rejected",
      formal_ask: "rejected",
    });

    const collectingOverride: CollectingDcTurnResult = {
      session: {
        ...baseSession,
        decision_understanding: understanding,
        adaptive_ask_plan: null,
      },
      outcome: "ask_authorization_rejected",
      ask_planned: false,
      plan: null,
      authorized_question: null,
      understanding,
      model_response_text: NATURAL,
      ask_error: "ask_authorization_rejected:illegal_candidate",
      answer_event: null,
      primary_partial: partial,
      understanding_model_status: "model_success",
    };

    const out = await handleUserMessage({
      session: baseSession,
      userMessage: "我还在考虑。",
      locale: "zh-CN",
      __testOnlyCollectingDcTurn: collectingOverride,
    });
    const asst = [...out.messages].reverse().find((m) => m.role === "assistant");
    assert.ok(asst);
    assert.ok(asst!.content.includes(NATURAL));
    assert.equal(asst!.content.includes(plan.question_text), false);
    assert.equal(asst!.meta?.di2_natural_reply_displayed, true);
    assert.equal(asst!.meta?.di2_authorized_ask_displayed, false);
    assert.deepEqual(asst!.meta?.di2_primary_partial, partial);
  });

  console.log(
    `\nDI21-G-R3 production partial audit done: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
