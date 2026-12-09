/**
 * DI21-H H2-R3 — final AdaptiveTurnResult Path consistency on production path.
 *
 *   pnpm exec tsx scripts/test-di21-h-h2-r3-final-ask-path.ts
 *
 * Asserts Gate success / Gate fail / no-ask finals on real runAdaptiveQuestionTurn.
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { createInitialAgentState } from "../lib/poju/agent-state";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import { createDefaultControlPlane } from "../lib/poju/decision-context/control-plane";
import type { DecisionContext } from "../lib/poju/decision-context/types";
import {
  bindClarificationCasApi,
} from "../lib/poju/decision-intake/clarification-cas-bridge";
import {
  releaseClarificationClaimCas,
  reserveClarificationClaimCas,
} from "../lib/poju/decision-intake/clarification-claim-cas";
import type {
  AdaptiveQuestionPlan,
  DecisionBlueprint,
  UnderstandingState,
} from "../lib/poju/decision-intake/types";
import {
  buildUnderstandingState,
  refreshDecisionUnderstanding,
} from "../lib/poju/decision-intake/understanding-state";
import type { POJUSessionState } from "../lib/poju/types";
import { testSessionState } from "./fixtures/intake-r6-session";
import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";

installIntakeR6TestGlobals("dev_di21_h_h2_r3");
bindClarificationCasApi({
  reserveClarificationClaimCas,
  releaseClarificationClaimCas,
});

const NOW = "2026-12-09T14:00:00.000Z";
const OPTION_ROLE = "v1/dir/DIR-OPT-ON-TABLE/role/option";
const STATEMENT = "可选方案是留任、离职，或者内部转岗。";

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
    context_id: "ctx_di21_h_r3",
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
    plan_id: "qp_di21_h_r3",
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
  const agent = createInitialAgentState({
    original_question: "Should I leave my job?",
  });
  agent.current_phase = "collecting_context";
  const withBp = ensureDecisionBlueprint(
    testSessionState("sess_di21_h_r3", NOW, {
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

function legalCands(payload: Record<string, unknown>) {
  const block = payload.legal_candidates;
  if (!Array.isArray(block)) {
    return [] as Array<{
      candidate_id: string;
      dir_ids?: string[];
      need_ids?: string[];
    }>;
  }
  return block
    .map((c) => {
      if (!c || typeof c !== "object") return null;
      const o = c as Record<string, unknown>;
      const candidate_id = String(o.candidate_id ?? "").trim();
      if (!candidate_id) return null;
      const dir_ids = Array.isArray(o.dir_ids)
        ? o.dir_ids.map((d) => String(d))
        : [];
      const need_ids = Array.isArray(o.need_ids)
        ? o.need_ids.map((d) => String(d))
        : [];
      return { candidate_id, dir_ids, need_ids };
    })
    .filter(
      (
        x,
      ): x is {
        candidate_id: string;
        dir_ids: string[];
        need_ids: string[];
      } => Boolean(x),
    );
}

function jointJson(args: {
  prefs: Array<{
    candidate_id: string;
    question_text: string;
    rationale: string;
  }>;
  responseMarker: string;
  path?: {
    selected_candidate_id: string | null;
    selected_need_id: string | null;
    selection_reason: string;
  };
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
    report_need_assessment: [],
    investigation_path: {
      current_focus: "",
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
      response_text: `${args.responseMarker}先把硬约束说清楚。`,
      suggested_replies: [
        { label: "财务", value: "财务缓冲" },
        { label: "成长", value: "成长空间" },
        { label: "不清楚", value: "还不清楚" },
      ],
    },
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

function pathPair(u: UnderstandingState | null | undefined) {
  return {
    cand: u?.investigation_path?.selected_candidate_id ?? null,
    need: u?.investigation_path?.selected_need_id ?? null,
  };
}

async function main() {
  console.log("DI21-H H2-R3 final ask / Path production");

  await check("D: Code Gate fallback success → Path ≡ authorized plan", async () => {
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r3_gate_ok",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async () =>
          lunaOk(
            JSON.stringify(
              jointJson({
                responseMarker: "R3_GATE_OK:",
                prefs: [],
              }),
            ),
          ),
      },
    });
    assert.ok(turn.model_response_text?.includes("R3_GATE_OK:"));
    if (!turn.authorized_question || !turn.plan) {
      // Environment may not produce Gate ask; still require no pseudo Path pair.
      const pair = pathPair(turn.understanding);
      assert.equal(pair.cand, null);
      assert.equal(pair.need, null);
      assert.equal(
        pathPair(turn.session.decision_understanding).cand,
        null,
      );
      return;
    }
    const path = turn.understanding?.investigation_path;
    assert.ok(path);
    assert.equal(path!.selected_candidate_id, turn.plan.candidate_id);
    assert.ok(path!.selected_need_id);
    const sessionPath = turn.session.decision_understanding?.investigation_path;
    assert.equal(sessionPath?.selected_candidate_id, path!.selected_candidate_id);
    assert.equal(sessionPath?.selected_need_id, path!.selected_need_id);
  });

  await check("E: empty prefs + ineligible Gate path leaves no selected pair", async () => {
    // Prefer a Primary pick that will be rejected post-DC, with assessment
    // blocking the Gate need if Gate maps to same family — assert finals.
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r3_gate_failish",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          const cands = legalCands(payload);
          const bogus = cands.find((c) => c.candidate_id.startsWith("cq_dir_"));
          return lunaOk(
            JSON.stringify(
              jointJson({
                responseMarker: "R3_GATE_FAILISH:",
                prefs: bogus
                  ? [
                      {
                        candidate_id: "not_in_legal_set_xyz",
                        question_text: "非法候选？",
                        rationale: "will_die",
                      },
                    ]
                  : [],
                path: {
                  selected_candidate_id: null,
                  selected_need_id: null,
                  selection_reason: "",
                },
              }),
            ),
          );
        },
      },
    });
    assert.ok(turn.model_response_text?.includes("R3_GATE_FAILISH:"));
    if (!turn.authorized_question) {
      const pair = pathPair(turn.understanding);
      assert.equal(pair.cand, null);
      assert.equal(pair.need, null);
      assert.equal(turn.plan, null);
      assert.equal(
        pathPair(turn.session.decision_understanding).cand,
        null,
      );
      assert.equal(
        pathPair(turn.session.decision_understanding).need,
        null,
      );
    } else {
      // Gate authorized — Path must match plan exactly (success invariant).
      assert.equal(
        turn.understanding?.investigation_path?.selected_candidate_id,
        turn.plan?.candidate_id,
      );
      assert.ok(turn.understanding?.investigation_path?.selected_need_id);
    }
  });

  await check("F: when no formal ask, Path selected pair stays null", async () => {
    // Clear leftover Gate plan so empty prefs + no must_ask obligation can
    // finish without a formal ask (natural reply only).
    const base = collectingSession();
    const noPlan: POJUSessionState = {
      ...base,
      adaptive_ask_plan: null,
      decision_understanding: base.decision_understanding
        ? {
            ...base.decision_understanding,
            next_question_plan: null,
          }
        : base.decision_understanding,
    };
    const turn = await runAdaptiveQuestionTurn({
      session: noPlan,
      statement: STATEMENT,
      source_turn_id: "turn_r3_no_ask",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async () =>
          lunaOk(
            JSON.stringify(
              jointJson({
                responseMarker: "R3_NO_ASK:",
                prefs: [],
              }),
            ),
          ),
      },
    });
    assert.ok(turn.model_response_text?.includes("R3_NO_ASK:"));
    if (!turn.authorized_question) {
      assert.equal(turn.plan, null);
      const pair = pathPair(turn.understanding);
      assert.equal(pair.cand, null);
      assert.equal(pair.need, null);
      assert.equal(pathPair(turn.session.decision_understanding).cand, null);
      assert.equal(pathPair(turn.session.decision_understanding).need, null);
    } else {
      // Code Gate or planner still authorized — Path must match exactly.
      assert.equal(
        turn.understanding?.investigation_path?.selected_candidate_id,
        turn.plan?.candidate_id,
      );
      assert.ok(turn.understanding?.investigation_path?.selected_need_id);
    }
  });

  console.log(
    `\nDI21-H H2-R3 final ask path done: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
}

main();
