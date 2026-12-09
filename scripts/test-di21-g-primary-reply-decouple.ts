/**
 * DI21-G G2 — Primary natural reply decoupled from ask authorization.
 *
 *   pnpm exec tsx scripts/test-di21-g-primary-reply-decouple.ts
 *
 * Function-behavior tests (parse / compose / bubble). Not live Luna E2E.
 */
import assert from "node:assert/strict";
import { parsePrimaryQaModelOutput } from "../lib/poju/decision-intake/primary-qa-model";
import {
  composeCollectingAssistantContent,
  M1_ASK_FAIL_CLOSED_BUBBLE,
  M1_ASK_FAIL_CLOSED_NOTE,
  resolveAuthorizedAskBubble,
} from "../lib/poju/decision-intake/resolve-authorized-ask-bubble";
import type { AdaptiveQuestionPlan } from "../lib/poju/decision-intake/types";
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

const NOW = "2026-12-08T12:00:00.000Z";
const NATURAL =
  "你同时在意收入稳定和工作适配，这说明真正要先澄清的不是抽象期待，而是眼前可选路径与约束。";

function basePlan(text: string): AdaptiveQuestionPlan {
  return {
    plan_id: "plan_g2",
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

function minimalSession(): POJUSessionState {
  return {
    session_id: "sess_g2",
    messages: [],
    created_at: NOW,
    last_interaction_at: NOW,
    expires_at: NOW,
  } as POJUSessionState;
}

function parseOpts(overrides: {
  legalCandidateIds?: Set<string>;
  readinessCanAsk?: boolean;
  mustAsk?: boolean;
  init_only?: boolean;
} = {}) {
  const legal = overrides.legalCandidateIds ?? new Set(["cand_a", "cand_b"]);
  return {
    legalCandidateIds: legal,
    readinessCanAsk: overrides.readinessCanAsk ?? true,
    mustAsk: overrides.mustAsk ?? true,
    ssotNeedIds: new Set<string>(),
    candidateNeedIds: new Map(
      [...legal].map((id) => [id, [] as readonly string[]]),
    ),
    session: minimalSession(),
    codeLayer: "problem_understanding" as const,
    init_only: overrides.init_only ?? false,
  };
}

function jointJson(opts: {
  response_text: string;
  preferences: Array<{ candidate_id: string; question_text: string }>;
}) {
  return {
    answer_interpretation: {
      classification: "clear_answer",
      extracted_items: [],
      unresolved_aspects: [],
      explanation: "ok",
    },
    understanding: {
      current_understanding_narrative:
        "用户在比较收入稳定与工作适配，仍需核实现实可选路径与硬约束后再做判断。",
      understood_labels: [],
      need_to_understand: [],
      problem_understanding_assessment: {
        statement: "s",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: false,
      },
      desired_outcome_assessment: {
        statement: "s",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: false,
      },
      report_coverage_assessment: { missing_required_sections: [], notes: "" },
      current_intake_layer: "problem_understanding",
    },
    question_preferences: opts.preferences.map((p) => ({
      ...p,
      rationale: "r",
    })),
    response: {
      response_text: opts.response_text,
      suggested_replies: [],
    },
  };
}

function main() {
  console.log("DI21-G Primary reply / ask decoupling");

  const ask = "关于「要不要接受新 offer？」——有哪些真实可选方案？";
  const legal = new Set(["cand_a", "cand_b"]);

  check("A: natural + legal pref → parse ok; compose shows both", () => {
    const parsed = parsePrimaryQaModelOutput(
      jointJson({
        response_text: NATURAL,
        preferences: [{ candidate_id: "cand_a", question_text: ask }],
      }),
      parseOpts({ legalCandidateIds: legal }),
    );
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.preference_error, undefined);
    assert.equal(parsed.output.response.response_text, NATURAL);
    const bubble = resolveAuthorizedAskBubble({
      plan: basePlan(ask),
      authorized_question: ask,
      model_response_text: NATURAL,
    });
    const composed = composeCollectingAssistantContent({
      model_response_text: NATURAL,
      ask_bubble: bubble,
    });
    assert.equal(composed.kind, "ask");
    assert.ok(composed.content.includes(NATURAL));
    assert.ok(composed.content.includes(ask));
  });

  check("B: natural ok + illegal pref → keep natural; no ask; preference_error", () => {
    const parsed = parsePrimaryQaModelOutput(
      jointJson({
        response_text: NATURAL,
        preferences: [{ candidate_id: "illegal_x", question_text: ask }],
      }),
      parseOpts({ legalCandidateIds: legal, mustAsk: true }),
    );
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.preference_error, "empty_question_preferences");
    assert.equal(parsed.output.question_preferences.length, 0);
    assert.equal(parsed.output.response.response_text, NATURAL);
    const composed = composeCollectingAssistantContent({
      model_response_text: NATURAL,
      ask_bubble: { kind: "fail_closed", reason: "empty_question_preferences" },
    });
    assert.equal(composed.natural_reply_displayed, true);
    assert.equal(composed.authorized_ask_displayed, false);
    assert.ok(composed.content.includes(NATURAL));
    assert.ok(composed.content.includes(M1_ASK_FAIL_CLOSED_NOTE));
    assert.equal(composed.content.includes(ask), false);
  });

  check("D: plan invalid → natural kept; illegal ask not shown", () => {
    const bubble = resolveAuthorizedAskBubble({
      plan: basePlan(""),
      authorized_question: ask,
      model_response_text: NATURAL,
    });
    assert.equal(bubble.kind, "fail_closed");
    const composed = composeCollectingAssistantContent({
      model_response_text: NATURAL,
      ask_bubble: bubble,
    });
    assert.ok(composed.content.startsWith(NATURAL));
    assert.equal(composed.authorized_ask_displayed, false);
  });

  check("F: readiness confirm keeps natural; no ask", () => {
    const confirm =
      "【理解确认】关键信息已足够。\n\n如果以上理解正确，请回复确认；如需补充，请直接说明。";
    const composed = composeCollectingAssistantContent({
      model_response_text: NATURAL,
      ask_bubble: null,
      readiness_confirm: confirm,
    });
    assert.equal(composed.kind, "readiness_confirm");
    assert.ok(composed.content.includes(NATURAL));
    assert.ok(composed.content.includes("【理解确认】"));
    assert.equal(composed.authorized_ask_displayed, false);
  });

  check("G: true model failure → no forged natural reply", () => {
    const parsed = parsePrimaryQaModelOutput(
      "not-json{{{",
      parseOpts({ legalCandidateIds: legal }),
    );
    assert.equal(parsed.ok, false);
    const composed = composeCollectingAssistantContent({
      model_response_text: null,
      ask_bubble: null,
      model_failed_fallback: M1_ASK_FAIL_CLOSED_BUBBLE,
    });
    assert.equal(composed.natural_reply_displayed, false);
    assert.equal(composed.content, M1_ASK_FAIL_CLOSED_BUBBLE);
  });

  check("H: response_text need not embed question_text", () => {
    assert.equal(NATURAL.includes(ask), false);
    const bubble = resolveAuthorizedAskBubble({
      plan: basePlan(ask),
      authorized_question: ask,
      model_response_text: NATURAL,
    });
    assert.equal(bubble.kind, "ask");
    if (bubble.kind === "ask") assert.equal(bubble.text, ask);
    const composed = composeCollectingAssistantContent({
      model_response_text: NATURAL,
      ask_bubble: bubble,
    });
    const askCount = composed.content.split(ask).length - 1;
    assert.equal(askCount, 1);
  });

  check("I: empty preferences with must_ask does not drop response_text", () => {
    const parsed = parsePrimaryQaModelOutput(
      jointJson({
        response_text: NATURAL,
        preferences: [],
      }),
      parseOpts({ legalCandidateIds: legal, mustAsk: true }),
    );
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.preference_error, "empty_question_preferences");
    assert.equal(parsed.output.response.response_text, NATURAL);
  });

  check("I2: empty preferences with can_ask but !must_ask is allowed", () => {
    const parsed = parsePrimaryQaModelOutput(
      jointJson({
        response_text: NATURAL,
        preferences: [],
      }),
      parseOpts({ legalCandidateIds: legal, mustAsk: false }),
    );
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.preference_error, undefined);
    assert.equal(parsed.output.question_preferences.length, 0);
    assert.equal(parsed.output.response.response_text, NATURAL);
  });

  check("J: answer_interpretation fail keeps salvage natural reply", () => {
    const raw = {
      answer_interpretation: { classification: "not_a_real_class" },
      understanding: {
        current_understanding_narrative:
          "用户在比较收入稳定与工作适配，仍需核实现实可选路径与硬约束后再做判断。",
      },
      question_preferences: [],
      response: { response_text: NATURAL, suggested_replies: [] },
    };
    const parsed = parsePrimaryQaModelOutput(
      raw,
      parseOpts({ legalCandidateIds: legal }),
    );
    assert.equal(parsed.ok, false);
    if (parsed.ok) return;
    assert.equal(parsed.salvage_response_text, NATURAL);
    assert.match(parsed.reason, /answer_interpretation_/);
  });

  check("K: invalid response_text yields no salvage", () => {
    const parsed = parsePrimaryQaModelOutput(
      jointJson({
        response_text: '{"candidate_id":"x"}',
        preferences: [{ candidate_id: "cand_a", question_text: ask }],
      }),
      parseOpts({ legalCandidateIds: legal }),
    );
    assert.equal(parsed.ok, false);
    if (parsed.ok) return;
    assert.equal(parsed.salvage_response_text, undefined);
  });

  check("L: parser does not strip preference text from response_text", () => {
    const withAsk = `${NATURAL}\n\n${ask}`;
    const parsed = parsePrimaryQaModelOutput(
      jointJson({
        response_text: withAsk,
        preferences: [{ candidate_id: "cand_a", question_text: ask }],
      }),
      parseOpts({ legalCandidateIds: legal }),
    );
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.output.response.response_text, withAsk);
    assert.ok(parsed.output.response.response_text.includes(ask));
  });

  console.log(
    `\nDI21-G Primary reply decouple done: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
}

main();
