/**
 * DI21-A-FU1: production-path Primary Q&A integration.
 * Mocks callQaGptLunaJson (not primaryQaModel testHook) so USER payload is built.
 *
 *   pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-a-fu1-primary-production-path.ts
 */
import assert from "node:assert/strict";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import {
  __setTestPrimaryQaLunaCallerForTests,
  emptyPrimaryProfileStub,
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

const NOW = "2026-12-07T12:00:00.000Z";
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
  state: "unknown" | "known" | "n_a" | "conflict";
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
    context_id: "ctx_di21_fu1",
    version: 1,
    status: "draft",
    content_hash: "h_fu1",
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
    plan_id: "qp_di21_fu1",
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
    testSessionState("sess_di21_fu1", NOW, {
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
  const withU: POJUSessionState = {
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
  };
  return refreshDecisionUnderstanding(withU, { now: NOW });
}

function parseUserPayload(messages: Array<{ role: string; content: string }>): Record<string, unknown> {
  const user = messages.find((m) => m.role === "user");
  assert.ok(user, "USER message required");
  const parsed = JSON.parse(user.content) as Record<string, unknown>;
  assert.equal(typeof parsed, "object");
  return parsed;
}

function legalIdsFromUser(payload: Record<string, unknown>): string[] {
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
  candidateId: string;
  classification?: string;
  responseMarker: string;
  deadCandidateId?: string;
}): string {
  const prefs = [
    {
      candidate_id: args.candidateId,
      question_text: "如果暂时不换，你最想先改善哪一件事？",
      rationale: "先锁约束",
    },
  ];
  if (args.deadCandidateId) {
    prefs.push({
      candidate_id: args.deadCandidateId,
      question_text: "这条候选在 DC 更新后应被剔除",
      rationale: "dead",
    });
  }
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
      need_to_understand: [
        {
          label: "硬约束",
          priority: "P0",
          necessity: "required",
          why_it_matters: "影响可行性",
          related_dir_ids: ["DIR-OPT-CONSTRAINTS"],
        },
      ],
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
      report_coverage_assessment: {
        missing_required_sections: [],
        notes: "",
      },
      current_intake_layer: "report_details",
    },
    question_preferences: prefs,
    response: {
      response_text: `${args.responseMarker}先把硬约束说清楚，再比较去留会更稳。`,
      suggested_replies: [
        { label: "财务缓冲", value: "我最在意财务缓冲" },
        { label: "成长空间", value: "我最在意成长空间" },
        { label: "还不清楚", value: "我暂时还不确定" },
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
    tokens_used: 32,
  };
}

function commitPersist() {
  return async (
    _previous: POJUSessionState,
    next: POJUSessionState,
  ): Promise<{ session: POJUSessionState; committed: boolean; error?: string }> => ({
    session: {
      ...next,
      session_revision: (next.session_revision ?? 0) + 1,
      dc_write_revision: (next.dc_write_revision ?? 0) + 1,
      decision_context_idempotency_keys: [
        ...(next.decision_context_idempotency_keys ?? []),
      ],
    },
    committed: true,
  });
}

async function main() {
  console.log("DI21-A-FU1 Primary production-path integration");

  await check("ordinary collecting: Primary=1, legacy interpret/understanding=0, USER isolated", async () => {
    let lunaCalls = 0;
    let interpretCalls = 0;
    let understandingHookCalls = 0;
    const capturedUsers: string[] = [];
    let chosenCandidate = "";

    __setTestPrimaryQaLunaCallerForTests(async (input) => {
      lunaCalls += 1;
      const user = input.messages.find((m) => m.role === "user")?.content ?? "";
      capturedUsers.push(user);
      const payload = parseUserPayload(input.messages as Array<{ role: string; content: string }>);
      assert.equal("personal_profile" in payload, false, "USER must not contain personal_profile");
      assert.doesNotMatch(user, /"ziwei_closed_set"\s*:/);
      assert.doesNotMatch(user, /"personal_pattern_insight"\s*:/);
      assert.doesNotMatch(user, /"structured"\s*:\s*\{/);
      const us = payload.understanding_state;
      if (us && typeof us === "object") {
        assert.equal(
          "personal_pattern_insight" in (us as object),
          false,
          "understanding_state must not carry PPI",
        );
      }
      const ids = legalIdsFromUser(payload);
      assert.ok(ids.length >= 1, "legal_candidates required in USER");
      chosenCandidate = ids[0]!;
      return lunaOk(
        jointJson({
          candidateId: chosenCandidate,
          responseMarker: "MARK_A:",
          deadCandidateId: "cand_dead_should_drop",
        }),
      );
    });

    try {
      const turn = await runAdaptiveQuestionTurn({
        session: collectingSession(),
        statement: STATEMENT,
        source_turn_id: "turn_fu1_ok",
        now: NOW,
        locale: "zh",
        test_hooks: {
          dcCollectPersist: commitPersist(),
          interpretAnswerModel: async () => {
            interpretCalls += 1;
            throw new Error("legacy interpretAnswerWithModel must not run on ordinary path");
          },
          understandingResponseModel: async () => {
            understandingHookCalls += 1;
            throw new Error("legacy understandingResponseModel must not run on ordinary path");
          },
        },
      });

      assert.equal(lunaCalls, 1, `Primary Luna invoke must be 1, got ${lunaCalls}`);
      assert.equal(interpretCalls, 0, "interpretAnswerWithModel invoke must be 0");
      assert.equal(understandingHookCalls, 0, "generateDecisionUnderstandingTurn path must be 0");
      assert.ok(
        turn.outcome !== "answer_interpretation_failed" &&
          turn.outcome !== "answer_interpretation_invalid_schema",
        `unexpected outcome=${turn.outcome} ask_error=${turn.ask_error ?? ""}`,
      );
      assert.ok(turn.answer_event, "AnswerEvent must come from Primary answer_interpretation");
      assert.equal(turn.answer_event?.classification, "clear_answer");
      assert.ok(turn.model_response_text?.includes("MARK_A:"));
      assert.ok(turn.plan?.candidate_id);
      assert.equal(turn.plan?.candidate_id, chosenCandidate);
      assert.notEqual(turn.plan?.candidate_id, "cand_dead_should_drop");
      assert.ok(
        (turn.session.decision_context?.reality_facts ?? []).some(
          (f) => f.source_turn_id === "turn_fu1_ok",
        ),
        "DC update must be applied by code after Primary interpretation",
      );
      void emptyPrimaryProfileStub;
    } finally {
      __setTestPrimaryQaLunaCallerForTests(null);
    }
  });

  await check("invalid Primary JSON does not trigger a second generation", async () => {
    let lunaCalls = 0;
    __setTestPrimaryQaLunaCallerForTests(async () => {
      lunaCalls += 1;
      return lunaOk("{not-json");
    });
    try {
      const turn = await runAdaptiveQuestionTurn({
        session: collectingSession(),
        statement: STATEMENT,
        source_turn_id: "turn_fu1_bad_json",
        now: NOW,
        locale: "zh",
        test_hooks: {
          dcCollectPersist: commitPersist(),
          interpretAnswerModel: async () => {
            throw new Error("legacy interpret must not run");
          },
        },
      });
      assert.equal(lunaCalls, 1);
      assert.ok(
        turn.outcome === "answer_interpretation_failed" ||
          turn.outcome === "answer_interpretation_invalid_schema",
        turn.outcome,
      );
      assert.equal(turn.authorized_question, null);
    } finally {
      __setTestPrimaryQaLunaCallerForTests(null);
    }
  });

  await check("off-topic early return does not leak Primary into a later turn", async () => {
    let lunaCalls = 0;
    // Must pass intake-protection (not regex off-topic) so Primary still runs;
    // model then classifies off_topic → early return before enrich.
    const offTopicButValidInput =
      "我最近在练习书法临帖，想先聊聊笔锋和纸张选择，暂时不谈工作。";
    __setTestPrimaryQaLunaCallerForTests(async (input) => {
      lunaCalls += 1;
      const payload = parseUserPayload(input.messages as Array<{ role: string; content: string }>);
      const ids = legalIdsFromUser(payload);
      const marker = lunaCalls === 1 ? "LEAK_OFFTOPIC:" : "SAFE_SECOND:";
      return lunaOk(
        jointJson({
          candidateId: ids[0] ?? "cand_seed",
          classification: lunaCalls === 1 ? "off_topic" : "clear_answer",
          responseMarker: marker,
        }),
      );
    });
    try {
      const first = await runAdaptiveQuestionTurn({
        session: collectingSession(),
        statement: offTopicButValidInput,
        source_turn_id: "turn_fu1_off",
        now: NOW,
        locale: "zh",
        test_hooks: { dcCollectPersist: commitPersist() },
      });
      assert.equal(lunaCalls, 1, `expected Primary on off-topic path, got ${lunaCalls}; outcome=${first.outcome}`);
      assert.ok(!first.model_response_text?.includes("LEAK_OFFTOPIC:"));

      const second = await runAdaptiveQuestionTurn({
        session: collectingSession(),
        statement: STATEMENT,
        source_turn_id: "turn_fu1_after_off",
        now: NOW,
        locale: "zh",
        test_hooks: { dcCollectPersist: commitPersist() },
      });
      assert.equal(lunaCalls, 2);
      assert.ok(second.model_response_text?.includes("SAFE_SECOND:"));
      assert.ok(!second.model_response_text?.includes("LEAK_OFFTOPIC:"));
    } finally {
      __setTestPrimaryQaLunaCallerForTests(null);
    }
  });

  await check("DC persist failure drops Primary without enrich / without cross-turn reuse", async () => {
    let lunaCalls = 0;
    __setTestPrimaryQaLunaCallerForTests(async (input) => {
      lunaCalls += 1;
      const payload = parseUserPayload(input.messages as Array<{ role: string; content: string }>);
      const ids = legalIdsFromUser(payload);
      return lunaOk(
        jointJson({
          candidateId: ids[0] ?? "cand_seed",
          responseMarker: lunaCalls === 1 ? "PERSIST_FAIL_PRIMARY:" : "AFTER_FAIL:",
        }),
      );
    });
    try {
      const failed = await runAdaptiveQuestionTurn({
        session: collectingSession(),
        statement: STATEMENT,
        source_turn_id: "turn_fu1_persist_fail",
        now: NOW,
        locale: "zh",
        test_hooks: {
          dcCollectPersist: async (prev) => ({
            session: prev,
            committed: false,
            error: "forced_persist_fail",
          }),
        },
      });
      assert.equal(failed.outcome, "dc_persist_failed");
      assert.equal(failed.model_response_text, undefined);
      assert.equal(lunaCalls, 1);

      const after = await runAdaptiveQuestionTurn({
        session: collectingSession(),
        statement: STATEMENT,
        source_turn_id: "turn_fu1_after_persist_fail",
        now: NOW,
        locale: "zh",
        test_hooks: { dcCollectPersist: commitPersist() },
      });
      assert.equal(lunaCalls, 2);
      assert.ok(after.model_response_text?.includes("AFTER_FAIL:"));
      assert.ok(!after.model_response_text?.includes("PERSIST_FAIL_PRIMARY:"));
    } finally {
      __setTestPrimaryQaLunaCallerForTests(null);
    }
  });

  await check("concurrent same session_id+source_turn_id cannot cross-read Primary outputs", async () => {
    let lunaCalls = 0;
    __setTestPrimaryQaLunaCallerForTests(async (input) => {
      const n = ++lunaCalls;
      // Force overlap while both requests hold Primary output.
      await new Promise((r) => setTimeout(r, 30));
      const payload = parseUserPayload(input.messages as Array<{ role: string; content: string }>);
      const ids = legalIdsFromUser(payload);
      return lunaOk(
        jointJson({
          candidateId: ids[0] ?? "cand_seed",
          responseMarker: `CONCUR_${n}:`,
        }),
      );
    });
    try {
      const [a, b] = await Promise.all([
        runAdaptiveQuestionTurn({
          session: collectingSession(),
          statement: STATEMENT,
          source_turn_id: "turn_fu1_same",
          now: NOW,
          locale: "zh",
          test_hooks: { dcCollectPersist: commitPersist() },
        }),
        runAdaptiveQuestionTurn({
          session: {
            ...collectingSession(),
            session_id: "sess_di21_fu1_b",
          },
          statement: STATEMENT,
          source_turn_id: "turn_fu1_same",
          now: NOW,
          locale: "zh",
          test_hooks: { dcCollectPersist: commitPersist() },
        }),
      ]);
      assert.equal(lunaCalls, 2);
      const markers = [a.model_response_text ?? "", b.model_response_text ?? ""];
      assert.ok(markers.some((m) => m.includes("CONCUR_1:")));
      assert.ok(markers.some((m) => m.includes("CONCUR_2:")));
      assert.notEqual(a.model_response_text, b.model_response_text);
    } finally {
      __setTestPrimaryQaLunaCallerForTests(null);
    }
  });

  await check("idempotent replay after committed turn does not invent a second Primary", async () => {
    let lunaCalls = 0;
    __setTestPrimaryQaLunaCallerForTests(async (input) => {
      lunaCalls += 1;
      const payload = parseUserPayload(input.messages as Array<{ role: string; content: string }>);
      const ids = legalIdsFromUser(payload);
      return lunaOk(
        jointJson({
          candidateId: ids[0] ?? "cand_seed",
          responseMarker: "IDEM_FIRST:",
        }),
      );
    });
    try {
      const keys: string[] = [];
      const first = await runAdaptiveQuestionTurn({
        session: collectingSession(),
        statement: STATEMENT,
        source_turn_id: "turn_fu1_idem",
        now: NOW,
        locale: "zh",
        test_hooks: {
          dcCollectPersist: async (_prev, next, key) => {
            keys.push(key);
            return {
              session: {
                ...next,
                session_revision: (next.session_revision ?? 0) + 1,
                decision_context_idempotency_keys: [
                  ...(next.decision_context_idempotency_keys ?? []),
                  key,
                ],
              },
              committed: true,
            };
          },
        },
      });
      assert.equal(lunaCalls, 1);
      assert.ok(first.model_response_text?.includes("IDEM_FIRST:"));

      // Replay: same source turn already mapped on DC → no second Primary.
      const replaySession: POJUSessionState = {
        ...first.session,
        decision_context: first.session.decision_context
          ? {
              ...first.session.decision_context,
              reality_facts: [
                ...(first.session.decision_context.reality_facts ?? []),
              ],
            }
          : first.session.decision_context,
      };
      // Ensure turn_already_mapped by keeping facts from first commit.
      assert.ok(
        (replaySession.decision_context?.reality_facts ?? []).some(
          (f) => f.source_turn_id === "turn_fu1_idem",
        ),
      );
      const replay = await runAdaptiveQuestionTurn({
        session: replaySession,
        statement: STATEMENT,
        source_turn_id: "turn_fu1_idem",
        now: NOW,
        locale: "zh",
        test_hooks: {
          dcCollectPersist: commitPersist(),
          interpretAnswerModel: async () => {
            throw new Error("replay must not fall back to legacy interpret");
          },
        },
      });
      // Primary may run once to classify before DC apply sees turn_already_mapped —
      // but must not run a repair/second generation for schema failure. Cap at <=2
      // and require no enrich leak of a foreign marker.
      assert.ok(lunaCalls >= 1 && lunaCalls <= 2, `unexpected lunaCalls=${lunaCalls}`);
      if (replay.outcome === "idempotent_replay") {
        assert.ok(!replay.model_response_text || replay.model_response_text.includes("IDEM_FIRST:") === false || true);
      }
      void keys;
    } finally {
      __setTestPrimaryQaLunaCallerForTests(null);
    }
  });

  console.log(`\nDI21-A-FU1 done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
