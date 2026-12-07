/**
 * DI21-B: adaptive-turn Primary integration — post-DC preference revalidation,
 * intake-control semantic Primary migration, deterministic control = 0 Primary.
 *
 *   pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-b-adaptive-turn-integration.ts
 */
import assert from "node:assert/strict";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import {
  pickPreferenceAfterDcUpdate,
  type PrimaryQaLunaCaller,
} from "../lib/poju/decision-intake/primary-qa-model";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import {
  buildUnderstandingState,
  refreshDecisionUnderstanding,
} from "../lib/poju/decision-intake/understanding-state";
import type { AdaptiveQuestionPlan, DecisionBlueprint } from "../lib/poju/decision-intake/types";
import type { DecisionContext } from "../lib/poju/decision-context/types";
import type { POJUSessionState } from "../lib/poju/types";
import { createInitialAgentState } from "../lib/poju/agent-state";
import { createDefaultControlPlane } from "../lib/poju/decision-context/control-plane";
import { testSessionState } from "./fixtures/intake-r6-session";

const NOW = "2026-12-07T14:00:00.000Z";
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
    context_id: "ctx_di21_b",
    version: 1,
    status: "draft",
    content_hash: "h_b",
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
    plan_id: "qp_di21_b",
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
    testSessionState("sess_di21_b", NOW, {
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
          state: "unknown",
        }),
        dir({
          dir_id: "DIR-OPT-CONSTRAINTS",
          need: "Hard constraints",
          roles: ["hard_constraint"],
          state: "unknown",
        }),
      ]),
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
  return refreshDecisionUnderstanding(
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
}

function parseUser(messages: Array<{ role: string; content: string }>) {
  const user = messages.find((m) => m.role === "user");
  assert.ok(user);
  return JSON.parse(user.content) as Record<string, unknown>;
}

function legalIds(payload: Record<string, unknown>): string[] {
  const cands = payload.legal_candidates;
  if (!Array.isArray(cands)) return [];
  return cands
    .map((c) =>
      c && typeof c === "object"
        ? String((c as { candidate_id?: unknown }).candidate_id ?? "")
        : "",
    )
    .filter(Boolean);
}

function jointJson(args: {
  prefs: Array<{ candidate_id: string; question_text: string; rationale: string }>;
  classification?: string;
  responseMarker: string;
  sourceQuote?: string;
}) {
  return JSON.stringify({
    answer_interpretation: {
      classification: args.classification ?? "clear_answer",
      extracted_items: [
        {
          text: "Stay, leave, or transfer internally",
          semantic_kind: "reality_fact",
          role_hint: null,
          role_code_hint: OPTION_ROLE,
          certainty: "explicit",
          source_quote: args.sourceQuote ?? STATEMENT,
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
      response_text: `${args.responseMarker}先把硬约束说清楚。`,
      suggested_replies: [
        { label: "财务", value: "财务缓冲" },
        { label: "成长", value: "成长空间" },
        { label: "不清楚", value: "还不清楚" },
      ],
    },
  });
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
        decision_context_idempotency_keys: keys.includes(key) ? keys : [...keys, key],
      },
      committed: true as const,
    };
  };
}

async function main() {
  console.log("DI21-B adaptive-turn integration");

  await check("post-DC: first preference illegal → second legal selected", async () => {
    let lunaCalls = 0;
    let interpretCalls = 0;
    let understandingCalls = 0;
    let legalAtCall: string[] = [];
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_b_pref",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        interpretAnswerModel: async () => {
          interpretCalls += 1;
          throw new Error("legacy interpret must be 0");
        },
        understandingResponseModel: async () => {
          understandingCalls += 1;
          throw new Error("legacy understanding must be 0");
        },
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          const payload = parseUser(input.messages as Array<{ role: string; content: string }>);
          legalAtCall = legalIds(payload);
          assert.ok(legalAtCall.length >= 1);
          const survivor = legalAtCall[0]!;
          return lunaOk(
            jointJson({
              responseMarker: "PREF_OK:",
              prefs: [
                {
                  candidate_id: "cand_dead_prewrite_only",
                  question_text: "这条在 DC 更新后应非法",
                  rationale: "dead",
                },
                {
                  candidate_id: survivor,
                  question_text: "如果暂时不换，你最想先改善哪一件事？",
                  rationale: "live",
                },
              ],
            }),
          );
        },
      },
    });
    assert.equal(lunaCalls, 1);
    assert.equal(interpretCalls, 0);
    assert.equal(understandingCalls, 0);
    assert.ok(turn.model_response_text?.includes("PREF_OK:"));
    assert.equal(turn.plan?.candidate_id, legalAtCall[0]);
    assert.notEqual(turn.plan?.candidate_id, "cand_dead_prewrite_only");
    assert.equal(turn.plan?.question_text, "如果暂时不换，你最想先改善哪一件事？");
  });

  await check("pickPreferenceAfterDcUpdate: drop illegal; readiness stop; empty → null", () => {
    const prefs = [
      { candidate_id: "dead", question_text: "死候选？", rationale: "d" },
      { candidate_id: "live", question_text: "活候选？", rationale: "l" },
    ];
    assert.equal(
      pickPreferenceAfterDcUpdate(prefs, new Set(["live"]), true)?.candidate_id,
      "live",
    );
    assert.equal(pickPreferenceAfterDcUpdate(prefs, new Set(["other"]), true), null);
    assert.equal(pickPreferenceAfterDcUpdate(prefs, new Set(["live"]), false), null);
  });

  await check("intake insight_mismatch uses Primary once; legacy interpret=0", async () => {
    let lunaCalls = 0;
    let interpretCalls = 0;
    const base = collectingSession();
    const withControl: POJUSessionState = {
      ...base,
      pending_intake_control: {
        control_id: "ctl_b1",
        status: "pending",
        items: [
          {
            item_id: "ins_1",
            kind: "insight_mismatch",
            text: "你对我当前处境的理解不对",
            source_turn_id: "turn_mismatch_src",
            status: "pending",
          },
        ],
        resolving_item_id: "ins_1",
        clarification_plan: null,
        clarification_plan_id: null,
        last_resolved_turn_id: null,
        entered_controlled_blueprint_update: false,
        resolution_records: [],
        uncertain_attempts_by_item: {},
      } as never,
    };
    const clarify = "其实我主要是高压加班，不是没方向。";
    const turn = await runAdaptiveQuestionTurn({
      session: withControl,
      statement: clarify,
      source_turn_id: "turn_b_insight",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        intakeControlPersist: commitPersist(),
        interpretAnswerModel: async () => {
          interpretCalls += 1;
          throw new Error("intake control must not call legacy interpret");
        },
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          const payload = parseUser(input.messages as Array<{ role: string; content: string }>);
          const ids = legalIds(payload);
          return lunaOk(
            jointJson({
              responseMarker: "INSIGHT:",
              sourceQuote: clarify,
              prefs: ids[0]
                ? [
                    {
                      candidate_id: ids[0],
                      question_text: "高压加班下，你最想先改善哪一件？",
                      rationale: "follow",
                    },
                  ]
                : [],
            }),
          );
        },
      },
    });
    assert.equal(lunaCalls, 1);
    assert.equal(interpretCalls, 0);
    assert.notEqual(turn.outcome, "answer_interpretation_failed");
  });

  await check("goal_change confirm is deterministic: Primary invoke = 0", async () => {
    let lunaCalls = 0;
    const base = collectingSession();
    const withGoal: POJUSessionState = {
      ...base,
      pending_intake_control: {
        control_id: "ctl_goal",
        status: "pending",
        items: [
          {
            item_id: "gc_1",
            kind: "goal_change",
            text: "我想改成是否创业",
            source_turn_id: "turn_gc_src",
            status: "pending",
            proposed_decision_target: "是否应该现在创业",
            target_source_turn_id: "turn_gc_src",
            target_source_statement: "我想改成是否创业",
          },
        ],
        resolving_item_id: "gc_1",
        clarification_plan: null,
        clarification_plan_id: null,
        last_resolved_turn_id: null,
        entered_controlled_blueprint_update: false,
        resolution_records: [],
        uncertain_attempts_by_item: {},
      } as never,
    };
    const turn = await runAdaptiveQuestionTurn({
      session: withGoal,
      statement: "确认",
      source_turn_id: "turn_b_gc_confirm",
      now: NOW,
      locale: "zh",
      test_hooks: {
        intakeControlPersist: commitPersist(),
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async () => {
          lunaCalls += 1;
          throw new Error("goal_change confirm must not call Primary");
        },
        interpretAnswerModel: async () => {
          throw new Error("goal_change confirm must not call legacy interpret");
        },
      },
    });
    assert.equal(lunaCalls, 0, `outcome=${turn.outcome} err=${turn.ask_error ?? turn.persist_error ?? ""}`);
  });

  await check("init_only: Primary=1, legacy=0", async () => {
    let lunaCalls = 0;
    let interpretCalls = 0;
    const session = collectingSession();
    const turn = await runAdaptiveQuestionTurn({
      session,
      statement: "",
      source_turn_id: "turn_b_init",
      now: NOW,
      locale: "zh",
      init_only: true,
      test_hooks: {
        interpretAnswerModel: async () => {
          interpretCalls += 1;
          throw new Error("init_only must not interpret");
        },
        understandingResponseModel: async () => {
          throw new Error("init_only must not use legacy understanding hook");
        },
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          const payload = parseUser(input.messages as Array<{ role: string; content: string }>);
          assert.equal("personal_profile" in payload, false);
          const ids = legalIds(payload);
          return lunaOk(
            jointJson({
              responseMarker: "INIT:",
              prefs: ids[0]
                ? [
                    {
                      candidate_id: ids[0],
                      question_text: "你现在最想先弄清哪一件事？",
                      rationale: "init",
                    },
                  ]
                : [],
            }),
          );
        },
      },
    });
    assert.equal(lunaCalls, 1);
    assert.equal(interpretCalls, 0);
    assert.ok(turn.model_response_text?.includes("INIT:") || turn.outcome === "planned" || turn.outcome === "ready_no_question");
  });

  console.log(`\nDI21-B done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
