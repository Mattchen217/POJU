/**
 * DI21-H H5-R4-FU2 — Offline harness verification completion (no Live).
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r4-fu2-harness-verification-offline.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import type { POJUSessionState } from "../lib/poju/types";
import {
  assertStatusQuoRoleBinding,
  assertStrictModelIdentity,
  emptySummaryBuckets,
  extractFetchBodyText,
  finalizeLanguageReview,
  inspectOpenRouterResponsesBody,
  languageScriptSanity,
  normalizeServedProviderStrict,
  realityFactCore,
  realityFactsCoreEqual,
  recordCaseBucket,
  resolveFetchEndpoint,
  summaryBucketTotalsConsistent,
  H5R4_OPENROUTER_RESPONSES_URL,
  H5R4_REQUESTED_MODEL,
  H5R4_STATUS_QUO_ROLE,
} from "./h5-r4-live/harness-integrity";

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

async function main() {
console.log("\n=== DI21-H H5-R4-FU2 Harness Verification (offline) ===\n");

await check("strict provider allowlist rejects fuzzy / unknown labels", () => {
  for (const bad of [
    null,
    "",
    "not-azure",
    "openai-compatible",
    "azure-unknown",
    "Azure OpenAI Gateway",
  ]) {
    assert.equal(
      normalizeServedProviderStrict(bad as string | null).ok,
      false,
      String(bad),
    );
    assert.equal(
      assertStrictModelIdentity({
        served_model: H5R4_REQUESTED_MODEL,
        served_provider: bad as string | null,
      }).ok,
      false,
      `identity:${String(bad)}`,
    );
  }
  assert.equal(normalizeServedProviderStrict("Azure").ok, true);
  assert.equal(normalizeServedProviderStrict("OpenAI").ok, true);
  assert.equal(normalizeServedProviderStrict("azure").ok, true);
  assert.equal(normalizeServedProviderStrict("openai").ok, true);
  assert.equal(
    assertStrictModelIdentity({
      served_model: H5R4_REQUESTED_MODEL,
      served_provider: "Azure",
    }).ok,
    true,
  );
  assert.equal(
    assertStrictModelIdentity({
      served_model: null,
      served_provider: "openai",
    }).ok,
    false,
  );
  // Must not use includes-style acceptance of substrings.
  const src = readFileSync(
    join(process.cwd(), "scripts/h5-r4-live/harness-integrity.ts"),
    "utf8",
  );
  assert.equal(
    /providerRaw\.includes\(|served_provider.*\.includes\(/.test(src),
    false,
  );
});

await check("fetch body extract supports string init and Request.clone()", async () => {
  const endpoint = resolveFetchEndpoint(H5R4_OPENROUTER_RESPONSES_URL);
  assert.equal(endpoint, H5R4_OPENROUTER_RESPONSES_URL);
  const body = await extractFetchBodyText(H5R4_OPENROUTER_RESPONSES_URL, {
    method: "POST",
    body: JSON.stringify({ model: H5R4_REQUESTED_MODEL }),
  });
  assert.ok(body && body.includes(H5R4_REQUESTED_MODEL));
  const payload = JSON.stringify({ model: H5R4_REQUESTED_MODEL });
  const req = new Request(H5R4_OPENROUTER_RESPONSES_URL, {
    method: "POST",
    body: payload,
  });
  // FU3: Request.clone() may read a copy; unreadble forms stay null → not_verified.
  const fromReq = await extractFetchBodyText(req);
  assert.ok(fromReq && fromReq.includes(H5R4_REQUESTED_MODEL));
  const inspected = inspectOpenRouterResponsesBody(
    H5R4_OPENROUTER_RESPONSES_URL,
    JSON.stringify({
      model: H5R4_REQUESTED_MODEL,
      provider: {
        order: ["azure", "openai"],
        only: ["azure", "openai"],
        allow_fallbacks: false,
      },
      reasoning: { effort: "high" },
      store: false,
      stream: true,
    }),
  );
  assert.equal(inspected.verified, true);
});

await check("language script sanity checks response independently of question", () => {
  const emptyResp = languageScriptSanity({
    locale: "en",
    response_text: "",
    question_text: "What is your timeline?",
    require_response: true,
    require_question: false,
  });
  assert.equal(emptyResp.script_sanity, "fail");
  assert.ok(emptyResp.notes.includes("empty_response_text"));

  const okResp = languageScriptSanity({
    locale: "es",
    response_text: "Entendido, sigamos con la mudanza.",
    question_text: "",
    require_response: true,
    require_question: false,
  });
  assert.equal(okResp.script_sanity, "pass");
});

await check("status_quo binding helper requires role/dir + source turn", () => {
  const miss = assertStatusQuoRoleBinding({
    facts: [
      realityFactCore({
        fact_id: "f1",
        statement: "still employed",
        status: "unverified",
        verification_level: "user_asserted",
        source_turn_id: "other",
        fact_roles: ["status_quo"],
        related_dir_ids: ["DIR-STATUS-QUO"],
      }),
    ],
    expected_source_turn_id: "src_role",
    expected_statement_fragment: "still employed",
  });
  assert.equal(miss.ok, false);

  const hit = assertStatusQuoRoleBinding({
    facts: [
      realityFactCore({
        fact_id: "f1",
        statement: "I am still employed and weighing whether to leave.",
        status: "unverified",
        verification_level: "user_asserted",
        source_turn_id: "src_role",
        fact_roles: ["status_quo"],
        related_dir_ids: ["DIR-STATUS-QUO"],
      }),
    ],
    expected_source_turn_id: "src_role",
    expected_statement_fragment: "still employed",
  });
  assert.equal(hit.ok, true);
  assert.equal(H5R4_STATUS_QUO_ROLE.includes("status_quo"), true);
});

await check("reality fact core equality catches statement/role changes", () => {
  const a = [
    realityFactCore({
      fact_id: "a",
      statement: "one",
      status: "unverified",
      verification_level: "user_asserted",
      source_turn_id: "t1",
      fact_roles: ["status_quo"],
      related_dir_ids: ["DIR-STATUS-QUO"],
    }),
  ];
  const b = [
    realityFactCore({
      fact_id: "a",
      statement: "two",
      status: "unverified",
      verification_level: "user_asserted",
      source_turn_id: "t1",
      fact_roles: ["status_quo"],
      related_dir_ids: ["DIR-STATUS-QUO"],
    }),
  ];
  assert.equal(realityFactsCoreEqual(a, a), true);
  assert.equal(realityFactsCoreEqual(a, b), false);
});

await check("summary buckets stay partitioned and total to 57", () => {
  const s = emptySummaryBuckets(57);
  recordCaseBucket(s, "transport_blocked", "c0", { reason: "403" });
  for (let i = 1; i < 57; i++) {
    recordCaseBucket(s, "not_run", `c${i}`, { reason: "skip" });
  }
  assert.equal(s.harness_ok, 0);
  assert.equal(s.semantic_failed, 0);
  assert.equal(s.transport_blocked, 1);
  assert.equal(s.not_run, 56);
  assert.equal(summaryBucketTotalsConsistent(s), true);
});

await check("language finalize rejects pending/ineligible pass and set mismatch", () => {
  const bad = finalizeLanguageReview({
    evidence_case_ids: ["a", "b"],
    evidence_by_id: {
      a: {
        outcome: "verified",
        generation_completed: true,
        response_text: "Hello",
        harness_ok: true,
        http_request_verified: true,
        served_model: H5R4_REQUESTED_MODEL,
        served_provider: "Azure",
      },
      b: {
        outcome: "transport_blocked",
        generation_completed: false,
        response_text: "",
        harness_ok: false,
        http_request_verified: false,
      },
    },
    manifest_entries: [
      { case_id: "a", language_review: "pending" },
      { case_id: "b", language_review: "pass" },
    ],
  });
  assert.equal(bad.verdict, "NOT PASS");
  assert.ok(bad.ineligible_marked_pass.includes("b"));

  // Bare language_review=pass without checks/reviewer must NOT PASS (FU3).
  const barePass = finalizeLanguageReview({
    evidence_case_ids: ["a"],
    evidence_by_id: {
      a: {
        outcome: "verified",
        generation_completed: true,
        response_text: "Hola",
        harness_ok: true,
        http_request_verified: true,
        served_model: H5R4_REQUESTED_MODEL,
        served_provider: "Azure",
      },
    },
    summary: {
      total_cases: 1,
      harness_ok: 1,
      semantic_failed: 0,
      transport_blocked: 0,
      not_run: 0,
    },
    manifest_entries: [{ case_id: "a", language_review: "pass" }],
  });
  assert.equal(barePass.verdict, "NOT PASS");

  // FU4: even a fully reviewed single-case set cannot PASS — inventory must be 57.
  const sixTrue = {
    locale_correct: true,
    naturalness_ok: true,
    no_unnecessary_mix: true,
    answers_user_intent: true,
    no_internal_leak: true,
    faithful_to_user_input: true,
  } as const;
  const singleComplete = finalizeLanguageReview({
    evidence_case_ids: ["a"],
    evidence_by_id: {
      a: {
        outcome: "verified",
        generation_completed: true,
        response_text: "Hola",
        harness_ok: true,
        http_request_verified: true,
        served_model: H5R4_REQUESTED_MODEL,
        served_provider: "Azure",
        evidence_file_ok: true,
      },
    },
    summary: {
      total_cases: 1,
      harness_ok: 1,
      semantic_failed: 0,
      transport_blocked: 0,
      not_run: 0,
    },
    manifest_entries: [
      {
        case_id: "a",
        language_review: "pass",
        reviewer: "human_reviewer",
        reviewed_at: "2026-12-10T18:00:00.000Z",
        checks: { ...sixTrue },
      },
    ],
  });
  assert.equal(singleComplete.verdict, "NOT PASS");
});

await check("live runner source uses harness_ok and strict provider helpers", () => {
  const src = readFileSync(
    join(process.cwd(), "scripts/test-di21-h-h5-r4-multilingual-live-e2e.ts"),
    "utf8",
  );
  assert.match(src, /harness_ok/);
  assert.match(src, /normalizeServedProviderStrict|assertStrictModelIdentity/);
  assert.match(src, /assertStatusQuoRoleBinding/);
  assert.match(src, /realityFactsCoreEqual/);
  assert.match(src, /extractFetchBodyText/);
  assert.match(src, /require_response/);
  assert.match(src, /require_question/);
  assert.match(src, /compareToCanonicalInventory|H5R4_CANONICAL_CASE_IDS/);
  assert.match(src, /language-review-manifest\.json/);
  assert.equal(src.includes('language_review = "pass"'), false);
  assert.equal(src.includes("meta.model.includes"), false);
  assert.equal(src.includes("locales[c.locale]!.passed"), false);
  assert.equal(src.includes("q.length >= 4"), false);
  assert.equal(src.includes("noWrongSelect"), false);
});

await check("Primary throw does not bump intake invalid_streak", async () => {
  const { ensureDecisionBlueprint } = await import(
    "../lib/poju/decision-intake/blueprint"
  );
  const now = "2026-12-10T16:00:00.000Z";
  const draft = {
    context_id: "dc_fu2_fail",
    version: 1,
    status: "draft" as const,
    definition: {
      concrete_event: "Career fork",
      stakes: "Income",
      desired_outcome: null,
      decision_question: "Should I leave my job?",
      goal_priorities: [] as string[],
      unacceptable_outcomes: [] as string[],
    },
    reality_facts: [],
    constraints: [],
    hypotheses: [],
    dirs: [
      {
        dir_id: "DIR-STATUS-QUO",
        need: "status quo path",
        why: "fu2",
        required_fact_roles: ["status_quo"],
        current_state: "unknown",
        partial_satisfaction: false,
        agenda_item_ids: [],
        id_lifecycle: "active",
      },
    ],
    conflicts: [],
    content_hash: null,
    created_at: now,
    updated_at: now,
  };
  let session = {
    session_id: "s_fu2_fail",
    device_id: "dev_fu2_fail",
    original_question: draft.definition.decision_question,
    locked_output_locale: "en",
    messages: [
      {
        id: "m0",
        role: "user",
        content: draft.definition.decision_question,
        created_at: now,
      },
    ],
    context_collected: {},
    has_profile: true,
    profile_skipped: false,
    actions: [],
    main_delivery_done: false,
    main_delivery: null,
    tokens_used: 0,
    decision_context: draft,
    decision_blueprint: null,
    decision_understanding: null,
    adaptive_ask_plan: null,
    pending_intake_control: null,
    pending_answer_resolution: null,
    intake_protection: {
      status: "active",
      invalid_streak: 0,
      lockout_count: 0,
      updated_at: now,
    },
    blueprint_change_log: [],
  } as unknown as POJUSessionState;

  session = ensureDecisionBlueprint(session, {
    now,
    recompute_scope: true,
    confirmed_topic_codes: ["career"],
  }).session;

  const ask = "What is the biggest friction in your current role?";
  session = {
    ...session,
    intake_protection: {
      status: "active",
      invalid_streak: 0,
      lockout_count: 0,
      updated_at: now,
    },
    adaptive_ask_plan: {
      plan_id: "plan_fu2_fail",
      candidate_id: "cand_fu2_fail",
      direction_id: "dir_fu2_fail",
      ddr_ids: [],
      dir_ids: ["DIR-STATUS-QUO"],
      fact_role_codes: [H5R4_STATUS_QUO_ROLE],
      missing_info: "friction",
      ask_now: true,
      ask_now_reason: "need",
      question_text: ask,
      expected_answer_type: "fact",
      priority: "P0",
      scope_boundary: "ordinary",
      rationale: "fu2",
      created_at: now,
    },
    decision_understanding: {
      understanding_id: "u_fu2_fail",
      session_id: session.session_id,
      context_id: session.decision_context!.context_id,
      context_version: session.decision_context!.version,
      blueprint_version: session.decision_blueprint!.blueprint_version,
      built_at: now,
      current_understanding: {
        summary: "fu2",
        decision_question: draft.definition.decision_question,
        confirmed_briefs: [],
        unconfirmed_briefs: [],
        analysis_briefs: [],
        conflict_briefs: [],
        confidence: "medium",
      },
      current_intake_layer: "report_details",
      intake_layer_gates: {
        problem_understanding: {
          passed: true,
          reasons: [],
          supporting_fact_ids: [],
          missing_dir_ids: [],
          critical_ambiguities: [],
        },
        desired_outcome: {
          passed: true,
          reasons: [],
          supporting_fact_ids: [],
          missing_dir_ids: [],
          critical_ambiguities: [],
        },
      },
      understood: { items: [] },
      need_to_understand: { items: [] },
      personal_pattern_insight: { status: "none", reason: "test", insights: [] },
      next_question_plan: null,
      readiness: { verdict: "continue", can_ask: true, reasons: [] },
      budget: {
        soft_budget_limit: 12,
        hard_budget_limit: 15,
        session_asked_count: 1,
        review_cycle: 0,
        cycle_base_asked: 0,
        remaining_hard_budget: 12,
        depth_by_dir: {},
      },
      last_answer_event_id: null,
      last_sent_question: {
        plan_id: "plan_fu2_fail",
        direction_id: "dir_fu2_fail",
        ddr_ids: [],
        dir_ids: ["DIR-STATUS-QUO"],
        fact_role_codes: [H5R4_STATUS_QUO_ROLE],
        question_text: ask,
        asked_at: now,
      },
      answer_events: [],
    },
  } as POJUSessionState;

  const streak0 = session.intake_protection?.invalid_streak ?? 0;
  let primaryCalls = 0;
  const turn = await runAdaptiveQuestionTurn({
    session,
    statement: "The commute is the biggest issue.",
    source_turn_id: "t_fu2_primary_fail",
    now,
    locale: "en",
    test_hooks: {
      // Throw — no mock Primary JSON.
      primaryQaModel: async () => {
        primaryCalls += 1;
        throw new Error("simulated_primary_failure_no_json");
      },
    },
  });
  assert.equal(primaryCalls, 1, "Primary must have been invoked once");
  assert.equal(
    turn.session.intake_protection?.invalid_streak ?? 0,
    streak0,
    "Primary failure must not increment invalid_streak",
  );
  assert.notEqual(turn.outcome, "intake_warned");
  assert.notEqual(turn.outcome, "intake_locked");
});

console.log(`\nH5-R4-FU2 offline harness: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
