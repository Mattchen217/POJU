/**
 * DI21-G-R2 — Primary partial audit semantics + Session revive from helper output.
 *
 *   pnpm exec tsx scripts/test-di21-g-r2-primary-partial-audit.ts
 */
import assert from "node:assert/strict";
import {
  buildAskAuthorizationRejectedResult,
  makePrimaryPartialSubstatus,
} from "../lib/poju/decision-intake/invalidate-unauthorized-ask-plan";
import { resolveEffectiveAskPlan } from "../lib/poju/decision-intake/resolve-effective-ask-plan";
import {
  composeCollectingAssistantContent,
} from "../lib/poju/decision-intake/resolve-authorized-ask-bubble";
import {
  parsePrimaryQaModelOutput,
  validatePrimaryNaturalResponse,
} from "../lib/poju/decision-intake/primary-qa-model";
import type {
  AdaptiveQuestionPlan,
  AdaptiveTurnResult,
  PrimaryPartialSubstatus,
  UnderstandingState,
} from "../lib/poju/decision-intake/types";
import type { POJUSessionState } from "../lib/poju/types";

let passed = 0;
let failed = 0;

function check(label: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (e) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    console.error(e);
  }
}

const NOW = "2026-12-08T20:00:00.000Z";
const NATURAL =
  "你同时在意收入稳定与工作适配，这里需要先把可选路径与硬约束分开看清。";
const NARRATIVE =
  "用户在比较收入稳定与工作适配；尚缺可选路径与硬约束的核实信息。";
const ASK = "关于「是否换工作」——有哪些真实可选方案？";

function plan(id: string, text: string): AdaptiveQuestionPlan {
  return {
    plan_id: id,
    candidate_id: "cand_a",
    direction_id: "dir_main",
    ddr_ids: ["ddr_1"],
    dir_ids: ["DIR-OPT-ON-TABLE"],
    fact_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
    missing_info: "options",
    decision_value: "high",
    ask_now_reason: "gap",
    expected_info: "有哪些真实可选方案",
    depth: 1,
    budget_cost: 1,
    remaining_hard_budget: 8,
    gate_class: "P0",
    scope_boundary: "collecting",
    rationale: "test",
    question_text: text,
    built_at: NOW,
    scoring_path: "test",
  };
}

function understanding(
  patch: Partial<UnderstandingState> = {},
): UnderstandingState {
  return {
    understanding_id: "u1",
    session_id: "s1",
    context_id: "c1",
    context_version: 1,
    built_at: NOW,
    current_understanding: {
      summary: "summary",
      decision_target: "target",
      known_constraints: [],
      open_options: [],
      key_uncertainties: [],
      tradeoff_hypotheses: [],
    },
    current_understanding_narrative: NARRATIVE,
    need_to_understand: { items: [] },
    personal_pattern_insight: {
      available: false,
      status: "unavailable",
      items: [],
    },
    next_question_plan: null,
    readiness: {
      verdict: "continue",
      can_ask: true,
      reasons: [],
    },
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
    ...patch,
  } as UnderstandingState;
}

function sessionWith(
  rejected: AdaptiveQuestionPlan | null,
  u: UnderstandingState,
): POJUSessionState {
  return {
    session_id: "s_r2",
    messages: [],
    created_at: NOW,
    last_interaction_at: NOW,
    expires_at: NOW,
    decision_understanding: u,
    adaptive_ask_plan: rejected,
  } as POJUSessionState;
}

function assertPartial(
  got: PrimaryPartialSubstatus | undefined,
  expect: PrimaryPartialSubstatus,
) {
  assert.ok(got, "primary_partial missing");
  assert.equal(got.model, expect.model);
  assert.equal(got.natural_response, expect.natural_response);
  assert.equal(got.understanding, expect.understanding);
  assert.equal(got.question_preferences, expect.question_preferences);
  assert.equal(
    got.post_dc_candidate_validation,
    expect.post_dc_candidate_validation,
  );
  assert.equal(got.formal_ask, expect.formal_ask);
}

function main() {
  console.log("DI21-G-R2 primary partial audit");

  const rejected = plan("plan_rejected_r2", ASK);

  check("1: preference parse failure → prefs invalid, candidate not_evaluated", () => {
    const u = understanding({ next_question_plan: rejected });
    const session = sessionWith(rejected, u);
    const out = buildAskAuthorizationRejectedResult({
      base: {
        session,
        outcome: "planned",
        answer_event: null,
        understanding: u,
        plan: rejected,
        authorized_question: null,
      },
      session,
      understanding: u,
      rejected_plan: rejected,
      model_response_text: NATURAL,
      ask_error: "ask_authorization_rejected:empty_question_preferences",
      primary_partial: makePrimaryPartialSubstatus({
        model: "model_success",
        natural_response: "validated",
        understanding: "validated",
        question_preferences: "invalid",
        post_dc_candidate_validation: "not_evaluated",
        formal_ask: "rejected",
      }),
    });
    assertPartial(out.primary_partial, {
      model: "model_success",
      natural_response: "validated",
      understanding: "validated",
      question_preferences: "invalid",
      post_dc_candidate_validation: "not_evaluated",
      formal_ask: "rejected",
    });
    assert.equal(out.model_response_text, NATURAL);
    assert.equal(out.authorized_question, null);
  });

  check("2: prefs valid + post-DC candidate rejected (not prefs invalid)", () => {
    const u = understanding({ next_question_plan: rejected });
    const session = sessionWith(rejected, u);
    const out = buildAskAuthorizationRejectedResult({
      base: {
        session,
        outcome: "planned",
        answer_event: null,
        understanding: u,
        plan: rejected,
        authorized_question: ASK,
      },
      session,
      understanding: u,
      rejected_plan: rejected,
      model_response_text: NATURAL,
      ask_error: "ask_authorization_rejected:illegal_candidate",
      primary_partial: makePrimaryPartialSubstatus({
        model: "model_success",
        natural_response: "validated",
        understanding: "validated",
        question_preferences: "valid",
        post_dc_candidate_validation: "rejected",
        formal_ask: "rejected",
      }),
    });
    assert.equal(out.primary_partial?.question_preferences, "valid");
    assert.equal(out.primary_partial?.post_dc_candidate_validation, "rejected");
    assert.equal(out.primary_partial?.formal_ask, "rejected");
    assert.notEqual(out.primary_partial?.question_preferences, "invalid");
  });

  check("3: candidate passed + formal authorized audit shape", () => {
    const partial = makePrimaryPartialSubstatus({
      model: "model_success",
      natural_response: "validated",
      understanding: "validated",
      question_preferences: "valid",
      post_dc_candidate_validation: "passed",
      formal_ask: "authorized",
    });
    assertPartial(partial, {
      model: "model_success",
      natural_response: "validated",
      understanding: "validated",
      question_preferences: "valid",
      post_dc_candidate_validation: "passed",
      formal_ask: "authorized",
    });
  });

  check("4: prefs invalid but Code Gate authorized keeps both facts", () => {
    const partial = makePrimaryPartialSubstatus({
      model: "model_success",
      natural_response: "validated",
      understanding: "validated",
      question_preferences: "invalid",
      post_dc_candidate_validation: "not_required",
      formal_ask: "authorized",
    });
    assert.equal(partial.question_preferences, "invalid");
    assert.equal(partial.formal_ask, "authorized");
    assert.equal(partial.post_dc_candidate_validation, "not_required");
    const composed = composeCollectingAssistantContent({
      model_response_text: NATURAL,
      ask_bubble: { kind: "ask", text: ASK },
    });
    assert.equal(composed.natural_reply_displayed, true);
    assert.equal(composed.authorized_ask_displayed, true);
    assert.ok(composed.content.includes(NATURAL));
    assert.ok(composed.content.includes(ASK));
  });

  check("5: salvage natural only when independent validate passed", () => {
    const naturalOk = validatePrimaryNaturalResponse(NATURAL);
    assert.equal(naturalOk.ok, true);
    const whitespace = validatePrimaryNaturalResponse("   ");
    assert.equal(whitespace.ok, false);
    const jsonLike = validatePrimaryNaturalResponse('{"candidate_id":"x"}');
    assert.equal(jsonLike.ok, false);

    const parseOpts = {
      legalCandidateIds: new Set(["cand_a"]),
      readinessCanAsk: true,
      mustAsk: true,
      ssotNeedIds: new Set<string>(),
      candidateNeedIds: new Map([["cand_a", [] as readonly string[]]]),
      session: {
        session_id: "s_parse",
        messages: [],
        created_at: NOW,
        last_interaction_at: NOW,
        expires_at: NOW,
      } as POJUSessionState,
      codeLayer: "problem_understanding" as const,
      init_only: false,
    };
    const parsed = parsePrimaryQaModelOutput(
      {
        answer_interpretation: { not: "a schema" },
        response: { response_text: NATURAL },
      },
      parseOpts,
    );
    assert.equal(parsed.ok, false);
    if (parsed.ok) return;
    assert.equal(parsed.salvage_response_text, NATURAL);
    const partial = makePrimaryPartialSubstatus({
      model: "model_failed",
      natural_response: "validated",
      understanding: "invalid",
      question_preferences: "not_evaluated",
      post_dc_candidate_validation: "not_evaluated",
      formal_ask: "rejected",
    });
    assert.equal(partial.natural_response, "validated");
    assert.equal(partial.understanding, "invalid");
    assert.notEqual(partial.question_preferences, "valid");

    const junk = parsePrimaryQaModelOutput({ x: 1 }, parseOpts);
    assert.equal(junk.ok, false);
    if (!junk.ok) {
      assert.equal(junk.salvage_response_text, undefined);
    }
  });

  check("6: revive blocked using helper-returned session (not hand-cleared)", () => {
    const u = understanding({
      next_question_plan: rejected,
      current_understanding_narrative: NARRATIVE,
    });
    const session = sessionWith(rejected, u);
    const base: AdaptiveTurnResult = {
      session,
      outcome: "planned",
      answer_event: null,
      understanding: u,
      plan: rejected,
      authorized_question: ASK,
    };
    const out = buildAskAuthorizationRejectedResult({
      base,
      session,
      understanding: u,
      rejected_plan: rejected,
      model_response_text: NATURAL,
      ask_error: "ask_authorization_rejected:scope_budget_reject:x",
      primary_partial: makePrimaryPartialSubstatus({
        model: "model_success",
        natural_response: "validated",
        understanding: "validated",
        question_preferences: "valid",
        post_dc_candidate_validation: "rejected",
        formal_ask: "rejected",
      }),
    });
    assert.equal(out.session.adaptive_ask_plan, null);
    assert.equal(out.session.decision_understanding?.next_question_plan, null);
    const revived = resolveEffectiveAskPlan({
      turn_plan: null,
      session: out.session,
    });
    assert.equal(revived, null);
  });

  check("7: composition flags align with natural/ask display + partial audit", () => {
    const naturalOnly = composeCollectingAssistantContent({
      model_response_text: NATURAL,
      ask_bubble: {
        kind: "fail_closed",
        reason: "ask_authorization_rejected:illegal_candidate",
      },
    });
    assert.equal(naturalOnly.natural_reply_displayed, true);
    assert.equal(naturalOnly.authorized_ask_displayed, false);
    const meta = {
      di2_natural_reply_displayed: naturalOnly.natural_reply_displayed,
      di2_authorized_ask_displayed: naturalOnly.authorized_ask_displayed,
      di2_primary_partial: makePrimaryPartialSubstatus({
        model: "model_success",
        natural_response: "validated",
        understanding: "validated",
        question_preferences: "valid",
        post_dc_candidate_validation: "rejected",
        formal_ask: "rejected",
      }),
    };
    assert.equal(meta.di2_natural_reply_displayed, true);
    assert.equal(meta.di2_authorized_ask_displayed, false);
    assert.equal(meta.di2_primary_partial.formal_ask, "rejected");
    assert.equal(meta.di2_primary_partial.question_preferences, "valid");
    assert.equal(
      meta.di2_primary_partial.post_dc_candidate_validation,
      "rejected",
    );
  });

  check("helper never marks natural validated from empty string alone", () => {
    const u = understanding({ next_question_plan: rejected });
    const session = sessionWith(rejected, u);
    const out = buildAskAuthorizationRejectedResult({
      base: {
        session,
        outcome: "planned",
        answer_event: null,
        understanding: u,
        plan: rejected,
        authorized_question: null,
      },
      session,
      understanding: u,
      rejected_plan: rejected,
      model_response_text: "   ",
      ask_error: "ask_authorization_rejected:illegal_candidate",
      primary_partial: makePrimaryPartialSubstatus({
        model: "model_success",
        // Caller must pass explicit status — whitespace must not auto-validate.
        natural_response: "unavailable",
        understanding: "validated",
        question_preferences: "valid",
        post_dc_candidate_validation: "rejected",
        formal_ask: "rejected",
      }),
    });
    assert.equal(out.primary_partial?.natural_response, "unavailable");
  });

  console.log(
    `\nDI21-G-R2 primary partial audit done: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
}

main();
