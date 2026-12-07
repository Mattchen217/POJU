/**
 * DI21-A-FU1/FU2: production-path Primary Q&A integration.
 * Uses request-scoped primaryQaLunaCaller (not primaryQaModel testHook) so USER
 * payload is built; covers same-session concurrency, C1 idempotent_skip, and
 * committed-turn replay without a second Primary.
 *
 *   pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-a-fu1-primary-production-path.ts
 */
import assert from "node:assert/strict";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import {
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

function commitPersist(sharedKeys?: Set<string>) {
  return async (
    _previous: POJUSessionState,
    next: POJUSessionState,
    key: string,
  ): Promise<{ session: POJUSessionState; committed: boolean; error?: string }> => {
    if (sharedKeys?.has(key)) {
      return { session: _previous, committed: false, error: "idempotent_skip" };
    }
    sharedKeys?.add(key);
    const keys = next.decision_context_idempotency_keys ?? [];
    return {
      session: {
        ...next,
        session_revision: (next.session_revision ?? 0) + 1,
        dc_write_revision: (next.dc_write_revision ?? 0) + 1,
        decision_context_idempotency_keys: keys.includes(key) ? keys : [...keys, key],
      },
      committed: true,
    };
  };
}

function lunaFromUser(
  marker: string,
  opts?: { classification?: string; deadCandidateId?: string },
): PrimaryQaLunaCaller {
  return async (input) => {
    const payload = parseUserPayload(
      input.messages as Array<{ role: string; content: string }>,
    );
    const ids = legalIdsFromUser(payload);
    return lunaOk(
      jointJson({
        candidateId: ids[0] ?? "cand_seed",
        classification: opts?.classification,
        responseMarker: marker,
        deadCandidateId: opts?.deadCandidateId,
      }),
    );
  };
}

async function main() {
  console.log("DI21-A-FU2 Primary production-path integration");
  void emptyPrimaryProfileStub;

  await check("ordinary collecting: Primary=1, legacy interpret/understanding=0, USER isolated", async () => {
    let lunaCalls = 0;
    let interpretCalls = 0;
    let understandingHookCalls = 0;
    let chosenCandidate = "";

    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_fu1_ok",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          const user = input.messages.find((m) => m.role === "user")?.content ?? "";
          const payload = parseUserPayload(
            input.messages as Array<{ role: string; content: string }>,
          );
          assert.equal("personal_profile" in payload, false);
          assert.doesNotMatch(user, /"ziwei_closed_set"\s*:/);
          assert.doesNotMatch(user, /"personal_pattern_insight"\s*:/);
          assert.doesNotMatch(user, /"structured"\s*:\s*\{/);
          const ids = legalIdsFromUser(payload);
          assert.ok(ids.length >= 1);
          chosenCandidate = ids[0]!;
          return lunaOk(
            jointJson({
              candidateId: chosenCandidate,
              responseMarker: "MARK_A:",
              deadCandidateId: "cand_dead_should_drop",
            }),
          );
        },
        interpretAnswerModel: async () => {
          interpretCalls += 1;
          throw new Error("legacy interpretAnswerWithModel must not run");
        },
        understandingResponseModel: async () => {
          understandingHookCalls += 1;
          throw new Error("legacy understandingResponseModel must not run");
        },
      },
    });

    assert.equal(lunaCalls, 1);
    assert.equal(interpretCalls, 0);
    assert.equal(understandingHookCalls, 0);
    assert.ok(
      turn.outcome !== "answer_interpretation_failed" &&
        turn.outcome !== "answer_interpretation_invalid_schema",
      `unexpected outcome=${turn.outcome} ask_error=${turn.ask_error ?? ""}`,
    );
    assert.ok(turn.answer_event);
    assert.equal(turn.answer_event?.classification, "clear_answer");
    assert.ok(turn.model_response_text?.includes("MARK_A:"));
    assert.equal(turn.plan?.candidate_id, chosenCandidate);
    assert.notEqual(turn.plan?.candidate_id, "cand_dead_should_drop");
    assert.ok(
      (turn.session.decision_context?.reality_facts ?? []).some(
        (f) => f.source_turn_id === "turn_fu1_ok",
      ),
    );
  });

  await check("invalid Primary JSON does not trigger a second generation", async () => {
    let lunaCalls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_fu1_bad_json",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async () => {
          lunaCalls += 1;
          return lunaOk("{not-json");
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
  });

  await check("off-topic early return does not leak Primary into a later turn", async () => {
    let lunaCalls = 0;
    const offTopicButValidInput =
      "我最近在练习书法临帖，想先聊聊笔锋和纸张选择，暂时不谈工作。";
    const first = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: offTopicButValidInput,
      source_turn_id: "turn_fu1_off",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          return lunaFromUser("LEAK_OFFTOPIC:", { classification: "off_topic" })(input);
        },
      },
    });
    assert.equal(lunaCalls, 1, `outcome=${first.outcome}`);
    assert.equal(first.model_response_text, undefined);

    const second = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_fu1_after_off",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          return lunaFromUser("SAFE_SECOND:")(input);
        },
      },
    });
    assert.equal(lunaCalls, 2);
    assert.ok(second.model_response_text?.includes("SAFE_SECOND:"));
    assert.ok(!second.model_response_text?.includes("LEAK_OFFTOPIC:"));
  });

  await check("DC persist failure drops Primary without enrich / without cross-turn reuse", async () => {
    let lunaCalls = 0;
    const failed = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_fu1_persist_fail",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          return lunaFromUser("PERSIST_FAIL_PRIMARY:")(input);
        },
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
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          return lunaFromUser("AFTER_FAIL:")(input);
        },
      },
    });
    assert.equal(lunaCalls, 2);
    assert.ok(after.model_response_text?.includes("AFTER_FAIL:"));
    assert.ok(!after.model_response_text?.includes("PERSIST_FAIL_PRIMARY:"));
  });

  await check("same session_id+source_turn_id concurrent scopes do not cross-read", async () => {
    const base = collectingSession();
    assert.equal(base.session_id, "sess_di21_fu1");
    const turnId = "turn_fu1_same_session";
    const sharedKeys = new Set<string>();
    let arrive = 0;
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    let lunaCalls = 0;

    const makeCaller = (marker: string): PrimaryQaLunaCaller => async (input) => {
      lunaCalls += 1;
      arrive += 1;
      if (arrive >= 2) releaseBarrier();
      await barrier;
      const user = input.messages.find((m) => m.role === "user")?.content ?? "";
      assert.ok(user.includes(marker === "SCOPE_A:" ? "MARK_INPUT_A" : "MARK_INPUT_B"));
      return lunaFromUser(marker)(input);
    };

    const [a, b] = await Promise.all([
      runAdaptiveQuestionTurn({
        session: { ...base },
        statement: `${STATEMENT} MARK_INPUT_A`,
        source_turn_id: turnId,
        now: NOW,
        locale: "zh",
        test_hooks: {
          dcCollectPersist: commitPersist(sharedKeys),
          primaryQaLunaCaller: makeCaller("SCOPE_A:"),
        },
      }),
      runAdaptiveQuestionTurn({
        session: { ...base },
        statement: `${STATEMENT} MARK_INPUT_B`,
        source_turn_id: turnId,
        now: NOW,
        locale: "zh",
        test_hooks: {
          dcCollectPersist: commitPersist(sharedKeys),
          primaryQaLunaCaller: makeCaller("SCOPE_B:"),
        },
      }),
    ]);

    assert.equal(lunaCalls, 2, "both overlapped requests entered Primary");
    const texts = [a.model_response_text ?? "", b.model_response_text ?? ""];
    // Exactly one commit wins; the other is idempotent_skip → no Primary enrich text.
    const enriched = [a, b].filter((t) => t.model_response_text);
    const skipped = [a, b].filter((t) => t.outcome === "idempotent_replay");
    assert.equal(enriched.length, 1, `expected one enrich, got ${texts.join(" | ")}`);
    assert.equal(skipped.length, 1, `expected one idempotent_replay, a=${a.outcome} b=${b.outcome}`);
    assert.ok(
      enriched[0]!.model_response_text?.includes("SCOPE_A:") ||
        enriched[0]!.model_response_text?.includes("SCOPE_B:"),
    );
    // Winner must bind its own marker, not the peer's.
    if (a.model_response_text) {
      assert.ok(a.model_response_text.includes("SCOPE_A:"));
      assert.ok(!a.model_response_text.includes("SCOPE_B:"));
    }
    if (b.model_response_text) {
      assert.ok(b.model_response_text.includes("SCOPE_B:"));
      assert.ok(!b.model_response_text.includes("SCOPE_A:"));
    }
    assert.equal(skipped[0]!.model_response_text, undefined);
    assert.equal(skipped[0]!.persist_error, "idempotent_skip");
  });

  await check("C1 idempotent_skip clears Primary and does not enrich", async () => {
    let lunaCalls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_fu2_c1_skip",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaLunaCaller: async (input) => {
          lunaCalls += 1;
          return lunaFromUser("SKIP_MUST_NOT_ENRICH:")(input);
        },
        dcCollectPersist: async (prev) => ({
          session: prev,
          committed: false,
          error: "idempotent_skip",
        }),
      },
    });
    assert.equal(lunaCalls, 1);
    assert.equal(turn.outcome, "idempotent_replay");
    assert.equal(turn.persist_error, "idempotent_skip");
    assert.equal(turn.model_response_text, undefined);
    assert.equal(turn.suggested_replies, undefined);
  });

  await check("committed source_turn_id replay: Primary invoke stays exactly 1", async () => {
    let lunaCalls = 0;
    const caller: PrimaryQaLunaCaller = async (input) => {
      lunaCalls += 1;
      return lunaFromUser("IDEM_FIRST:")(input);
    };
    const first = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_fu2_idem",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: caller,
      },
    });
    assert.equal(lunaCalls, 1);
    assert.ok(first.model_response_text?.includes("IDEM_FIRST:"));
    const factsBefore = first.session.decision_context?.reality_facts.length ?? 0;
    const versionBefore = first.session.decision_context?.version ?? 0;
    assert.ok(
      (first.session.decision_context?.reality_facts ?? []).some(
        (f) => f.source_turn_id === "turn_fu2_idem",
      ),
    );

    const replay = await runAdaptiveQuestionTurn({
      session: first.session,
      statement: STATEMENT,
      source_turn_id: "turn_fu2_idem",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: caller,
        interpretAnswerModel: async () => {
          throw new Error("replay must not call legacy interpret");
        },
        understandingResponseModel: async () => {
          throw new Error("replay must not call legacy understanding");
        },
      },
    });
    assert.equal(lunaCalls, 1, "replay must not invoke Primary again");
    assert.equal(replay.outcome, "idempotent_replay");
    assert.equal(replay.persist_error, "turn_already_mapped");
    assert.equal(replay.model_response_text, undefined);
    assert.equal(
      replay.session.decision_context?.reality_facts.length ?? 0,
      factsBefore,
    );
    assert.equal(replay.session.decision_context?.version ?? 0, versionBefore);
  });

  console.log(`\nDI21-A-FU2 done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
