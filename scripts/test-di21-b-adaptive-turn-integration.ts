/**
 * DI21-B / DI21-B-FU1: adaptive-turn Primary integration.
 * Post-DC same-turn candidate invalidation, intake-control Primary lifecycle,
 * C1 replay, no second generation after discarded Primary.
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
import { CONTROL_ITEM_MAX_UNCERTAIN_ATTEMPTS } from "../lib/poju/decision-intake/pending-intake-control";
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
        // Advance intake layer past problem/desired gates so report_details
        // candidates (option + constraints) are jointly legal pre-write.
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
  // Force report_details so multiple DIR candidates stay legal for post-DC tests.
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
  const user = messages.find((m) => m.role === "user");
  assert.ok(user);
  return JSON.parse(user.content) as Record<string, unknown>;
}

type LegalCand = { candidate_id: string; dir_ids?: string[] };

function legalCands(payload: Record<string, unknown>): LegalCand[] {
  const cands = payload.legal_candidates;
  if (!Array.isArray(cands)) return [];
  return cands
    .map((c) => {
      if (!c || typeof c !== "object") return null;
      const o = c as { candidate_id?: unknown; dir_ids?: unknown };
      const id = String(o.candidate_id ?? "");
      if (!id) return null;
      const dir_ids = Array.isArray(o.dir_ids)
        ? o.dir_ids.map((d) => String(d))
        : [];
      return { candidate_id: id, dir_ids };
    })
    .filter((x): x is LegalCand => Boolean(x));
}

function jointJson(args: {
  prefs: Array<{ candidate_id: string; question_text: string; rationale: string }>;
  classification?: string;
  responseMarker: string;
  sourceQuote?: string;
  extractedText?: string;
  roleCodeHint?: string | null;
  extractedItems?: unknown[];
}) {
  return JSON.stringify({
    answer_interpretation: {
      classification: args.classification ?? "clear_answer",
      extracted_items:
        args.extractedItems ??
        [
          {
            text: args.extractedText ?? "Stay, leave, or transfer internally",
            semantic_kind: "reality_fact",
            role_hint: null,
            role_code_hint: args.roleCodeHint === undefined ? OPTION_ROLE : args.roleCodeHint,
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

function withInsightControl(base: POJUSessionState, attempts = 0): POJUSessionState {
  return {
    ...base,
    pending_intake_control: {
      control_id: "ctl_b1",
      status: "pending",
      source_turn_id: "turn_mismatch_src",
      source_turn_ids: ["turn_mismatch_src"],
      items: [
        {
          item_id: "ins_1",
          kind: "insight_mismatch",
          text: "你对我当前处境的理解不对",
          source_turn_id: "turn_mismatch_src",
          status: "pending",
          attempts,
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
}

function withUnresolvedControl(base: POJUSessionState, attempts = 0): POJUSessionState {
  return {
    ...base,
    pending_intake_control: {
      control_id: "ctl_ua",
      status: "pending",
      source_turn_id: "turn_ua_src",
      source_turn_ids: ["turn_ua_src"],
      items: [
        {
          item_id: "ua_1",
          kind: "unresolved_aspect",
          text: "时间线还不清楚",
          source_turn_id: "turn_ua_src",
          status: "pending",
          attempts,
        },
      ],
      resolving_item_id: "ua_1",
      clarification_plan: null,
      clarification_plan_id: null,
      last_resolved_turn_id: null,
      entered_controlled_blueprint_update: false,
      resolution_records: [],
      uncertain_attempts_by_item: {},
    } as never,
  };
}

function withGoalTargetUnresolved(base: POJUSessionState, attempts = 0): POJUSessionState {
  return {
    ...base,
    pending_intake_control: {
      control_id: "ctl_goal_tgt",
      status: "pending",
      source_turn_id: "turn_gc_src",
      source_turn_ids: ["turn_gc_src"],
      items: [
        {
          item_id: "gc_tgt",
          kind: "goal_change",
          text: "我想改决策目标",
          source_turn_id: "turn_gc_src",
          status: "pending",
          attempts,
          proposed_decision_target: null,
        },
      ],
      resolving_item_id: "gc_tgt",
      clarification_plan: null,
      clarification_plan_id: null,
      last_resolved_turn_id: null,
      entered_controlled_blueprint_update: false,
      resolution_records: [],
      uncertain_attempts_by_item: {},
    } as never,
  };
}

function withGoalResolvedPendingConfirm(base: POJUSessionState): POJUSessionState {
  return {
    ...base,
    pending_intake_control: {
      control_id: "ctl_goal",
      status: "pending",
      source_turn_id: "turn_gc_src",
      source_turn_ids: ["turn_gc_src"],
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
}

async function main() {
  console.log("DI21-B / DI21-B-FU1 adaptive-turn integration");

  await check("post-DC same-turn: first legal pref invalidated by AnswerEvent → second wins", async () => {
    let lunaCalls = 0;
    let interpretCalls = 0;
    let firstId = "";
    let secondId = "";
    let secondText = "";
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
          throw new Error("legacy understanding must be 0");
        },
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          const payload = parseUser(input.messages as Array<{ role: string; content: string }>);
          const cands = legalCands(payload);
          assert.ok(cands.length >= 2, `need ≥2 legal pre-write cands, got ${cands.length}`);
          // Prefer the builder id (cq_dir_*), not last_sent plan cand_seed — seed
          // drops from legalSet whenever Gate replans, which is not a post-write
          // DIR-invalidation proof.
          const opt =
            cands.find(
              (c) =>
                (c.dir_ids ?? []).includes("DIR-OPT-ON-TABLE") &&
                c.candidate_id.startsWith("cq_dir_"),
            ) ??
            cands.find((c) => (c.dir_ids ?? []).includes("DIR-OPT-ON-TABLE")) ??
            cands[0]!;
          const other =
            cands.find(
              (c) =>
                c.candidate_id !== opt.candidate_id &&
                !(c.dir_ids ?? []).includes("DIR-OPT-ON-TABLE"),
            ) ?? cands.find((c) => c.candidate_id !== opt.candidate_id) ??
            cands[1]!;
          firstId = opt.candidate_id;
          secondId = other.candidate_id;
          secondText = "如果暂时不换，你最想先改善哪一件事？";
          assert.ok(cands.some((c) => c.candidate_id === firstId));
          assert.ok(cands.some((c) => c.candidate_id === secondId));
          return lunaOk(
            jointJson({
              responseMarker: "PREF_OK:",
              prefs: [
                {
                  candidate_id: firstId,
                  question_text: "关于可选方案，还有哪条你想展开？",
                  rationale: "prewrite_legal_will_die",
                },
                {
                  candidate_id: secondId,
                  question_text: secondText,
                  rationale: "survivor",
                },
              ],
            }),
          );
        },
      },
    });
    assert.equal(lunaCalls, 1);
    assert.equal(interpretCalls, 0);
    assert.equal(
      turn.outcome === "planned" || turn.outcome === "ready_no_question",
      true,
      `outcome=${turn.outcome} err=${turn.ask_error ?? ""}`,
    );
    assert.ok(
      turn.model_response_text?.includes("PREF_OK:"),
      `resp=${turn.model_response_text ?? ""} err=${turn.ask_error ?? ""}`,
    );
    assert.notEqual(turn.plan?.candidate_id, firstId);
    assert.equal(turn.plan?.candidate_id, secondId);
    assert.equal(turn.plan?.question_text, secondText);
    // Post-write legality must have dropped the pre-write first preference.
    const { buildIntakeCandidatesFromDc } = await import(
      "../lib/poju/decision-context/production-intake-ask"
    );
    const postIds = new Set(
      buildIntakeCandidatesFromDc(
        turn.session.decision_context!,
        turn.session.decision_blueprint!,
      ).map((c) => c.candidate_id),
    );
    assert.equal(postIds.has(firstId), false, `firstId=${firstId} still legal post-write`);
    assert.equal(postIds.has(secondId), true, `secondId=${secondId} missing post-write`);
  });

  await check("post-DC: all prefs illegal → code-owned plan, Primary=1, no 3rd LLM", async () => {
    let lunaCalls = 0;
    let prefIdsAtCall: string[] = [];
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_b_all_illegal",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          const payload = parseUser(input.messages as Array<{ role: string; content: string }>);
          const cands = legalCands(payload);
          const optCands = cands.filter(
            (c) =>
              (c.dir_ids ?? []).includes("DIR-OPT-ON-TABLE") &&
              c.candidate_id.startsWith("cq_dir_"),
          );
          assert.ok(
            optCands.length >= 1,
            `need option cq_dir legal at call; got ${cands.map((c) => c.candidate_id).join(",")}`,
          );
          prefIdsAtCall = optCands.map((c) => c.candidate_id);
          const prefs = optCands.map((c) => ({
            candidate_id: c.candidate_id,
            question_text: `继续追问 ${c.candidate_id}`,
            rationale: "will_be_illegal",
          }));
          return lunaOk(
            jointJson({
              responseMarker: "ALL_DEAD:",
              prefs,
            }),
          );
        },
      },
    });
    assert.equal(lunaCalls, 1);
    assert.ok(prefIdsAtCall.length >= 1);
    assert.ok(
      (turn.session.decision_context?.reality_facts ?? []).some(
        (f) => f.source_turn_id === "turn_b_all_illegal",
      ),
      "AnswerEvent must commit the option fact",
    );
    const { buildIntakeCandidatesFromDc } = await import(
      "../lib/poju/decision-context/production-intake-ask"
    );
    const postIds = new Set(
      buildIntakeCandidatesFromDc(
        turn.session.decision_context!,
        turn.session.decision_blueprint!,
      ).map((c) => c.candidate_id),
    );
    for (const id of prefIdsAtCall) {
      assert.equal(
        postIds.has(id),
        false,
        `pref ${id} still in intake candidates post-write`,
      );
    }
    assert.equal(
      pickPreferenceAfterDcUpdate(
        prefIdsAtCall.map((id) => ({
          candidate_id: id,
          question_text: `继续追问 ${id}`,
          rationale: "x",
        })),
        postIds,
        true,
      ),
      null,
    );
    assert.ok(
      turn.outcome === "planned" ||
        turn.outcome === "ready_no_question" ||
        turn.outcome === "planner_blocked",
      `outcome=${turn.outcome} err=${turn.ask_error ?? ""}`,
    );
    // Prefs that only pointed at the now-answered option DIR must not remain authorized wording.
    assert.notEqual(
      turn.plan?.question_text?.startsWith("继续追问 ") ?? false,
      true,
      `plan q=${turn.plan?.question_text ?? ""} cand=${turn.plan?.candidate_id ?? ""}`,
    );
    if (turn.plan?.candidate_id) {
      assert.equal(prefIdsAtCall.includes(turn.plan.candidate_id), false);
    }
    const retainedPrefs =
      turn.session.decision_understanding?.question_preferences ?? [];
    for (const p of retainedPrefs) {
      assert.equal(
        prefIdsAtCall.includes(p.candidate_id),
        false,
        `retained illegal pref ${p.candidate_id}`,
      );
    }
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
    const clarify = "其实我主要是高压加班，不是没方向。";
    const turn = await runAdaptiveQuestionTurn({
      session: withInsightControl(collectingSession()),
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
          const ids = legalCands(payload).map((c) => c.candidate_id);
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

  await check("intake unresolved_aspect uses Primary once", async () => {
    let lunaCalls = 0;
    const clarify = "大概是三个月内要做决定。";
    const turn = await runAdaptiveQuestionTurn({
      session: withUnresolvedControl(collectingSession()),
      statement: clarify,
      source_turn_id: "turn_b_ua",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        intakeControlPersist: commitPersist(),
        interpretAnswerModel: async () => {
          throw new Error("unresolved must not use legacy interpret");
        },
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          const payload = parseUser(input.messages as Array<{ role: string; content: string }>);
          const ids = legalCands(payload).map((c) => c.candidate_id);
          return lunaOk(
            jointJson({
              responseMarker: "UA:",
              sourceQuote: clarify,
              roleCodeHint: null,
              prefs: ids[0]
                ? [
                    {
                      candidate_id: ids[0],
                      question_text: "三个月窗口里，你最先要锁定哪件事？",
                      rationale: "ua",
                    },
                  ]
                : [],
            }),
          );
        },
      },
    });
    assert.equal(lunaCalls, 1);
    assert.notEqual(turn.outcome, "answer_interpretation_failed");
  });

  await check("goal_change target unresolved: Primary=1 extracts target; no Blueprint mutate", async () => {
    let lunaCalls = 0;
    const statement = "新的决策目标是：是否应该现在创业。";
    const before = withGoalTargetUnresolved(collectingSession());
    const bpBefore = before.decision_blueprint?.blueprint_id;
    const qBefore =
      before.decision_context?.definition?.decision_question ??
      before.decision_blueprint?.decision_question;
    const turn = await runAdaptiveQuestionTurn({
      session: before,
      statement,
      source_turn_id: "turn_b_gc_extract",
      now: NOW,
      locale: "zh",
      test_hooks: {
        intakeControlPersist: commitPersist(),
        interpretAnswerModel: async () => {
          throw new Error("goal target extract must use Primary");
        },
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          const payload = parseUser(input.messages as Array<{ role: string; content: string }>);
          const ids = legalCands(payload).map((c) => c.candidate_id);
          const prefId = ids[0] ?? "cq_dir_DIR-OPT-CONSTRAINTS";
          return lunaOk(
            JSON.stringify({
              answer_interpretation: {
                classification: "goal_change",
                extracted_items: [
                  {
                    text: "是否应该现在创业",
                    semantic_kind: "definition_patch",
                    role_hint: null,
                    role_code_hint: null,
                    certainty: "explicit",
                    // Quote must be the grounded span naming the new target.
                    source_quote: "是否应该现在创业",
                    constraint_category: null,
                    rigidity: null,
                  },
                ],
                unresolved_aspects: [],
                explanation: "proposed new decision target",
                goal_change_target_quote: "是否应该现在创业",
              },
              understanding: {
                current_understanding_narrative: "用户提出更换决策目标，待确认。",
                understood_labels: [],
                need_to_understand: [],
                problem_understanding_assessment: {
                  statement: "问题边界已提出更换",
                  supporting_fact_ids: [],
                  unresolved_ambiguities: [],
                  sufficient_proposal: false,
                },
                desired_outcome_assessment: {
                  statement: "期望仍待确认",
                  supporting_fact_ids: [],
                  unresolved_ambiguities: [],
                  sufficient_proposal: false,
                },
                report_coverage_assessment: { missing_required_sections: [], notes: "" },
                current_intake_layer: "report_details",
              },
              question_preferences: [
                {
                  candidate_id: prefId,
                  question_text: "确认目标前，你还想先弄清哪一件事？",
                  rationale: "keep_parse_valid",
                },
              ],
              response: {
                response_text: "TARGET_EXTRACT:请确认是否更换决策目标。",
                suggested_replies: [
                  { label: "确认", value: "确认" },
                  { label: "不改", value: "保持原来" },
                  { label: "再想想", value: "不确定" },
                ],
              },
            }),
          );
        },
      },
    });
    assert.equal(lunaCalls, 1, `err=${turn.ask_error ?? turn.persist_error ?? ""}`);
    const ctl = turn.session.pending_intake_control;
    assert.ok(ctl, `outcome=${turn.outcome} err=${turn.ask_error ?? ""}`);
    const item = ctl!.items.find((i) => i.item_id === "gc_tgt");
    assert.ok(
      item?.proposed_decision_target && /创业/.test(item.proposed_decision_target),
      `target=${item?.proposed_decision_target ?? "none"} outcome=${turn.outcome}`,
    );
    assert.equal(
      turn.session.decision_context?.definition?.decision_question ??
        turn.session.decision_blueprint?.decision_question,
      qBefore,
    );
    assert.equal(turn.session.decision_blueprint?.blueprint_id, bpBefore);
    assert.equal(Boolean(turn.model_response_text?.includes("TARGET_EXTRACT:")), false);
  });

  await check("goal_change confirm is deterministic: Primary invoke = 0", async () => {
    let lunaCalls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: withGoalResolvedPendingConfirm(collectingSession()),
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

  await check("goal_change decline: Primary=0; Blueprint unchanged", async () => {
    let lunaCalls = 0;
    const before = withGoalResolvedPendingConfirm(collectingSession());
    const qBefore =
      before.decision_context?.definition?.decision_question ??
      before.decision_blueprint?.decision_question;
    const bpBefore = before.decision_blueprint?.blueprint_id;
    const turn = await runAdaptiveQuestionTurn({
      session: before,
      statement: "保持原来",
      source_turn_id: "turn_b_gc_decline",
      now: NOW,
      locale: "zh",
      test_hooks: {
        intakeControlPersist: commitPersist(),
        primaryQaLunaCaller: async () => {
          lunaCalls += 1;
          throw new Error("decline must not call Primary");
        },
      },
    });
    assert.equal(lunaCalls, 0);
    assert.equal(
      turn.session.decision_context?.definition?.decision_question ??
        turn.session.decision_blueprint?.decision_question,
      qBefore,
    );
    assert.equal(turn.session.decision_blueprint?.blueprint_id, bpBefore);
  });

  await check("insight off-topic terminal close: Primary exactly 1; no second generation", async () => {
    let lunaCalls = 0;
    // Passes intake protection, but Primary classifies off_topic → discard + terminal close.
    const statement = "我想先扯开去聊一部完全无关的电影推荐清单";
    const turn = await runAdaptiveQuestionTurn({
      session: withInsightControl(
        collectingSession(),
        CONTROL_ITEM_MAX_UNCERTAIN_ATTEMPTS - 1,
      ),
      statement,
      source_turn_id: "turn_b_insight_term",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        intakeControlPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          const payload = parseUser(input.messages as Array<{ role: string; content: string }>);
          const ids = legalCands(payload).map((c) => c.candidate_id);
          return lunaOk(
            jointJson({
              classification: "off_topic",
              responseMarker: "BAD_INSIGHT:",
              sourceQuote: statement,
              prefs: ids[0]
                ? [
                    {
                      candidate_id: ids[0],
                      question_text: "不该二次生成的问句",
                      rationale: "discard",
                    },
                  ]
                : [
                    {
                      candidate_id: "cq_dir_DIR-STATUS-QUO",
                      question_text: "不该二次生成的问句",
                      rationale: "discard",
                    },
                  ],
              extractedItems: [],
              roleCodeHint: null,
            }),
          );
        },
      },
    });
    assert.equal(lunaCalls, 1, `outcome=${turn.outcome} err=${turn.ask_error ?? ""}`);
    assert.equal(Boolean(turn.model_response_text?.includes("BAD_INSIGHT:")), false);
  });

  await check("unresolved off-topic terminal close: Primary exactly 1", async () => {
    let lunaCalls = 0;
    const statement = "我想岔开去讨论晚餐菜单和周末出游安排";
    const turn = await runAdaptiveQuestionTurn({
      session: withUnresolvedControl(
        collectingSession(),
        CONTROL_ITEM_MAX_UNCERTAIN_ATTEMPTS - 1,
      ),
      statement,
      source_turn_id: "turn_b_ua_term",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        intakeControlPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          const payload = parseUser(input.messages as Array<{ role: string; content: string }>);
          const ids = legalCands(payload).map((c) => c.candidate_id);
          return lunaOk(
            jointJson({
              classification: "invalid_input",
              responseMarker: "BAD_UA:",
              sourceQuote: statement,
              prefs: ids[0]
                ? [
                    {
                      candidate_id: ids[0],
                      question_text: "不该二次生成的问句",
                      rationale: "discard",
                    },
                  ]
                : [
                    {
                      candidate_id: "cq_dir_DIR-STATUS-QUO",
                      question_text: "不该二次生成的问句",
                      rationale: "discard",
                    },
                  ],
              extractedItems: [],
              roleCodeHint: null,
            }),
          );
        },
      },
    });
    assert.equal(lunaCalls, 1, `outcome=${turn.outcome} err=${turn.ask_error ?? ""}`);
    assert.equal(Boolean(turn.model_response_text?.includes("BAD_UA:")), false);
  });

  await check("goal_change target fail terminal: Primary exactly 1; no second generation", async () => {
    let lunaCalls = 0;
    const statement = "我想改目标，但说不出任何新的决策问题，只想继续闲聊近况";
    const turn = await runAdaptiveQuestionTurn({
      session: withGoalTargetUnresolved(
        collectingSession(),
        CONTROL_ITEM_MAX_UNCERTAIN_ATTEMPTS - 1,
      ),
      statement,
      source_turn_id: "turn_b_gc_term",
      now: NOW,
      locale: "zh",
      test_hooks: {
        intakeControlPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          const payload = parseUser(input.messages as Array<{ role: string; content: string }>);
          const ids = legalCands(payload).map((c) => c.candidate_id);
          return lunaOk(
            jointJson({
              classification: "vague_answer",
              responseMarker: "BAD_GC:",
              prefs: ids[0]
                ? [
                    {
                      candidate_id: ids[0],
                      question_text: "不该二次生成的问句",
                      rationale: "discard",
                    },
                  ]
                : [
                    {
                      candidate_id: "cq_dir_DIR-STATUS-QUO",
                      question_text: "不该二次生成的问句",
                      rationale: "discard",
                    },
                  ],
              extractedItems: [],
              roleCodeHint: null,
              sourceQuote: statement,
            }),
          );
        },
      },
    });
    assert.equal(lunaCalls, 1, `outcome=${turn.outcome} err=${turn.ask_error ?? ""}`);
    assert.equal(Boolean(turn.model_response_text?.includes("BAD_GC:")), false);
  });

  await check("intake-control C1 idempotent_skip: no enrich, Primary=1, authority retained", async () => {
    let lunaCalls = 0;
    const clarify = "其实我主要是高压加班，不是没方向。";
    const base = collectingSession();
    const authSession: POJUSessionState = {
      ...withInsightControl(base),
      session_revision: 42,
      decision_understanding: base.decision_understanding
        ? {
            ...base.decision_understanding,
            current_understanding: {
              ...base.decision_understanding.current_understanding,
              summary: "AUTHORITATIVE_SENTINEL_UNDERSTANDING",
            },
          }
        : base.decision_understanding,
    };
    const turn = await runAdaptiveQuestionTurn({
      session: authSession,
      statement: clarify,
      source_turn_id: "turn_b_idem",
      now: NOW,
      locale: "zh",
      test_hooks: {
        intakeControlPersist: async (_prev, _next, _key) => ({
          session: {
            ...authSession,
            session_revision: 42,
            decision_context_idempotency_keys: [
              ...(authSession.decision_context_idempotency_keys ?? []),
              `dc_collect:${authSession.session_id}:turn_b_idem`,
            ],
            decision_understanding: authSession.decision_understanding,
            pending_intake_control: authSession.pending_intake_control,
          },
          committed: false,
          error: "idempotent_skip",
        }),
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          const payload = parseUser(input.messages as Array<{ role: string; content: string }>);
          const ids = legalCands(payload).map((c) => c.candidate_id);
          return lunaOk(
            jointJson({
              responseMarker: "LOSER:",
              sourceQuote: clarify,
              prefs: ids[0]
                ? [
                    {
                      candidate_id: ids[0],
                      question_text: "不应该出现的重放问句",
                      rationale: "loser",
                    },
                  ]
                : [],
            }),
          );
        },
      },
    });
    assert.equal(lunaCalls, 1);
    assert.equal(turn.outcome, "idempotent_replay");
    assert.equal(turn.persist_error, "idempotent_skip");
    assert.equal(turn.model_response_text, undefined);
    assert.equal(turn.session.session_revision, 42);
    assert.match(
      turn.session.decision_understanding?.current_understanding.summary ?? "",
      /AUTHORITATIVE_SENTINEL_UNDERSTANDING/,
    );
    assert.equal(
      turn.session.pending_intake_control?.control_id,
      authSession.pending_intake_control?.control_id,
    );
    assert.equal(
      Boolean(turn.authorized_question?.includes("不应该出现的重放问句")),
      false,
    );
  });

  await check("intake-control turn_already_mapped: Primary=0, authority retained", async () => {
    let lunaCalls = 0;
    const base = collectingSession();
    const withMapped: POJUSessionState = {
      ...withInsightControl(base),
      session_revision: 17,
      decision_context: {
        ...base.decision_context!,
        version: 7,
        reality_facts: [
          {
            fact_id: "rf_mapped",
            statement: STATEMENT,
            status: "known",
            verification_level: "user_stated",
            source_turn_id: "turn_b_mapped",
            related_dir_ids: ["DIR-OPT-ON-TABLE"],
            fact_roles: ["option"],
            created_at: NOW,
            updated_at: NOW,
          } as never,
        ],
      },
      decision_understanding: base.decision_understanding
        ? {
            ...base.decision_understanding,
            current_understanding: {
              ...base.decision_understanding.current_understanding,
              summary: "MAPPED_AUTHORITY_SENTINEL",
            },
          }
        : base.decision_understanding,
    };
    const clarify = "其实我主要是高压加班，不是没方向。";
    const ctlBefore = withMapped.pending_intake_control;
    const turn = await runAdaptiveQuestionTurn({
      session: withMapped,
      statement: clarify,
      source_turn_id: "turn_b_mapped",
      now: NOW,
      locale: "zh",
      test_hooks: {
        intakeControlPersist: commitPersist(),
        primaryQaLunaCaller: async () => {
          lunaCalls += 1;
          throw new Error("turn_already_mapped must not call Primary");
        },
      },
    });
    assert.equal(lunaCalls, 0, `outcome=${turn.outcome} err=${turn.ask_error ?? ""}`);
    assert.equal(turn.outcome, "idempotent_replay");
    assert.equal(turn.persist_error, "turn_already_mapped");
    assert.equal(turn.model_response_text, undefined);
    assert.equal(turn.session.decision_context?.version, 7);
    assert.equal(
      turn.session.decision_context?.reality_facts.map((f) => f.fact_id).join(","),
      "rf_mapped",
    );
    assert.match(
      turn.session.decision_understanding?.current_understanding.summary ?? "",
      /MAPPED_AUTHORITY_SENTINEL/,
    );
    assert.equal(
      turn.session.pending_intake_control?.items?.[0]?.item_id,
      ctlBefore?.items?.[0]?.item_id,
    );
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
          const ids = legalCands(payload).map((c) => c.candidate_id);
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
    assert.ok(
      turn.model_response_text?.includes("INIT:") ||
        turn.outcome === "planned" ||
        turn.outcome === "ready_no_question",
    );
  });

  console.log(`\nDI21-B-FU1 done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
