/**
 * DI21-H H5-R4-FU1 — Offline harness integrity (no Live / no OpenRouter).
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r4-fu1-harness-integrity-offline.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertStrictModelIdentity,
  emptySummaryBuckets,
  evaluateAutomatedHarnessOk,
  evaluateLiveCasePass,
  evaluateTopicHypothesisResult,
  expectedSelectRoleCodeForStatusQuoFixture,
  H5R4_OPENROUTER_RESPONSES_URL,
  H5R4_OPTION_ROLE,
  H5R4_REQUESTED_MODEL,
  H5R4_STATUS_QUO_ROLE,
  inspectOpenRouterResponsesBody,
  isTransportBlockError,
  languageScriptSanity,
  recordCaseBucket,
  redactUserFacingText,
} from "./h5-r4-live/harness-integrity";

let passed = 0;
let failed = 0;

function check(label: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    console.error(err);
  }
}

console.log("\n=== DI21-H H5-R4-FU1 Harness Integrity (offline) ===\n");

check("strict model identity rejects missing metadata", () => {
  assert.equal(
    assertStrictModelIdentity({ served_model: null, served_provider: "Azure" })
      .ok,
    false,
  );
  assert.equal(
    assertStrictModelIdentity({
      served_model: H5R4_REQUESTED_MODEL,
      served_provider: "",
    }).ok,
    false,
  );
  assert.equal(
    assertStrictModelIdentity({
      served_model: "openai/gpt-6-luna-pro-preview",
      served_provider: "Azure",
    }).ok,
    false,
  );
  assert.equal(
    assertStrictModelIdentity({
      served_model: H5R4_REQUESTED_MODEL,
      served_provider: "Azure",
    }).ok,
    true,
  );
  assert.equal(
    assertStrictModelIdentity({
      served_model: H5R4_REQUESTED_MODEL,
      served_provider: "OpenAI",
    }).ok,
    true,
  );
  assert.equal(
    assertStrictModelIdentity({
      served_model: H5R4_REQUESTED_MODEL,
      served_provider: "openai-compatible",
    }).ok,
    false,
  );
});

check("HTTP body inspector requires exact production routing fields", () => {
  const good = inspectOpenRouterResponsesBody(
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
  assert.equal(good.verified, true);
  assert.deepEqual(good.missing_fields, []);

  const bad = inspectOpenRouterResponsesBody(
    H5R4_OPENROUTER_RESPONSES_URL,
    JSON.stringify({
      model: H5R4_REQUESTED_MODEL,
      provider: { order: ["openai"], allow_fallbacks: true },
      reasoning: { effort: "medium" },
      store: true,
      stream: false,
    }),
  );
  assert.equal(bad.verified, false);
  assert.ok(bad.missing_fields.includes("provider.order"));
  assert.ok(bad.missing_fields.includes("reasoning.effort"));
});

check("language script sanity does not auto-pass en/es/fr identity", () => {
  const en = languageScriptSanity({
    locale: "en",
    response_text: "Let's confirm the relocation focus.",
  });
  assert.equal(en.script_sanity, "pass");
  const empty = languageScriptSanity({ locale: "es", response_text: "" });
  assert.equal(empty.script_sanity, "fail");
  const leak = languageScriptSanity({
    locale: "fr",
    response_text: "pending_control_resolution looks fine",
  });
  assert.equal(leak.script_sanity, "fail");
  // Latin presence alone is only script sanity — live PASS still needs human language_review=pass.
  const auto = evaluateAutomatedHarnessOk({
    semantic_ok: true,
    model_identity_ok: true,
    http_request_verified: true,
    primary_call_count: 1,
    generation_completed: true,
    script_sanity: "pass",
  });
  assert.equal(auto.ok, true);
  const passGate = evaluateLiveCasePass({
    semantic_ok: true,
    model_identity_ok: true,
    http_request_verified: true,
    primary_call_count: 1,
    generation_completed: true,
    script_sanity: "pass",
    language_review: "pending",
  });
  assert.equal(passGate.passed, false);
  assert.ok(passGate.notes.includes("language_review_pending"));
  assert.equal(
    evaluateLiveCasePass({
      ...{
        semantic_ok: true,
        model_identity_ok: true,
        http_request_verified: true,
        primary_call_count: 1,
        generation_completed: true,
        script_sanity: "pass" as const,
      },
      language_review: "pass",
    }).passed,
    true,
  );
});

check("transport vs semantic vs not_run accounting stays partitioned", () => {
  const s = emptySummaryBuckets(57);
  recordCaseBucket(s, "transport_blocked", "en_r1_goal_accept", {
    reason: "openrouter_http_403",
  });
  for (let i = 0; i < 56; i++) {
    recordCaseBucket(s, "not_run", `case_${i}`, {
      reason: "skipped_after_transport_block",
    });
  }
  assert.equal(s.completed, 0);
  assert.equal(s.semantic_failed, 0);
  assert.equal(s.transport_blocked, 1);
  assert.equal(s.not_run, 56);
  assert.equal(s.generation_completed, 0);
  assert.equal(s.transport_blocked_cases.length, 1);
  assert.equal(s.not_run_cases.length, 56);
  assert.equal(s.semantic_failures.length, 0);
  assert.equal(isTransportBlockError("openrouter_http_403 geo"), true);
});

check("select_role status-quo fixture expects CODE_A only", () => {
  assert.equal(expectedSelectRoleCodeForStatusQuoFixture(), H5R4_STATUS_QUO_ROLE);
  assert.notEqual(expectedSelectRoleCodeForStatusQuoFixture(), H5R4_OPTION_ROLE);
});

check("topic expectation rejects null primary on high-confidence fixtures", () => {
  const legal = ["career", "entrepreneurship", "relocation"];
  const miss = evaluateTopicHypothesisResult({
    expectation: {
      mode: "high_confidence",
      primary_topic_code: "entrepreneurship",
      stakeholder_relevance: "material",
    },
    legal_topic_codes: legal,
    primary_topic_code: null,
    secondary_topic_codes: [],
    confidence: "low",
    stakeholder_relevance: "material",
  });
  assert.equal(miss.ok, false);
  const hit = evaluateTopicHypothesisResult({
    expectation: {
      mode: "high_confidence",
      primary_topic_code: "entrepreneurship",
      stakeholder_relevance: "material",
    },
    legal_topic_codes: legal,
    primary_topic_code: "entrepreneurship",
    secondary_topic_codes: [],
    confidence: "high",
    stakeholder_relevance: "material",
  });
  assert.equal(hit.ok, true);
});

check("user-facing redact keeps long evidence for language review", () => {
  const long = "x".repeat(3500);
  assert.equal(redactUserFacingText(long).length >= 3500, true);
  assert.ok(redactUserFacingText(long, 100).endsWith("…"));
});

check("live runner source no longer uses loose modelOk / dual role accept", () => {
  const src = readFileSync(
    join(process.cwd(), "scripts/test-di21-h-h5-r4-multilingual-live-e2e.ts"),
    "utf8",
  );
  assert.equal(src.includes("meta.model.includes(\"gpt-6-luna-pro\")"), false);
  assert.equal(src.includes("!meta ||"), false);
  assert.equal(
    src.includes("res.role_code === CODE_A || res.role_code === CODE_B"),
    false,
  );
  assert.match(src, /assertStrictModelIdentity/);
  assert.match(src, /expectedSelectRoleCodeForStatusQuoFixture|H5R4_STATUS_QUO_ROLE/);
  assert.match(src, /language_review:\s*"pending"/);
  assert.match(src, /transport_blocked/);
  assert.match(src, /installFetchObserver|observeOpenRouterFetch/);
  assert.match(src, /\.env\.local/);
  assert.match(src, /resolve\("\.env"\)|loadEnvFiles/);
  assert.match(src, /isDirectLiveRun/);
  assert.match(src, /language_review:\s*"pending"/);
  assert.equal(src.includes("languageReview("), false);
});

console.log(`\nH5-R4-FU1 offline harness: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
