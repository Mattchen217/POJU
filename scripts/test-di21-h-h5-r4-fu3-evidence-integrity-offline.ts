/**
 * DI21-H H5-R4-FU3 — Evidence Integrity Closure (offline, no Live).
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r4-fu3-evidence-integrity-offline.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  extractFetchBodyText,
  finalizeLanguageReview,
  H5R4_OPENROUTER_RESPONSES_URL,
  H5R4_REQUESTED_MODEL,
  isValidIso8601,
  languageReviewChecksComplete,
  languageScriptSanity,
  quoteGroundedInUserStatement,
  statementsContentLinked,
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

const SIX_TRUE = {
  locale_correct: true,
  naturalness_ok: true,
  no_unnecessary_mix: true,
  answers_user_intent: true,
  no_internal_leak: true,
  faithful_to_user_input: true,
} as const;

function eligibleEvidence(overrides?: Record<string, unknown>) {
  return {
    outcome: "verified",
    generation_completed: true,
    response_text: "Understood — let's continue.",
    harness_ok: true,
    http_request_verified: true as const,
    served_model: H5R4_REQUESTED_MODEL,
    served_provider: "Azure",
    ...overrides,
  };
}

function passEntry(overrides?: Record<string, unknown>) {
  return {
    case_id: "a",
    language_review: "pass" as const,
    reviewer: "reviewer_one",
    reviewed_at: "2026-12-10T19:00:00.000Z",
    checks: { ...SIX_TRUE },
    ...overrides,
  };
}

async function main() {
  console.log("\n=== DI21-H H5-R4-FU3 Evidence Integrity (offline) ===\n");

  await check("quote grounding rejects length-only and ungrounded quotes", () => {
    const user = "The probation ends in March — that is definite.";
    assert.equal(quoteGroundedInUserStatement("probation ends in March", user), true);
    assert.equal(
      quoteGroundedInUserStatement("  probation   ends in March  ", user),
      true,
    );
    assert.equal(quoteGroundedInUserStatement("invented four+", user), false);
    assert.equal(quoteGroundedInUserStatement("xxxx", user), false);
    assert.equal(quoteGroundedInUserStatement("", user), false);
    assert.equal(quoteGroundedInUserStatement("probation", ""), false);
    assert.equal(
      statementsContentLinked(
        "probation ends in March — that is definite",
        user,
      ),
      true,
    );
    assert.equal(statementsContentLinked("totally unrelated claim", user), false);
    assert.equal(statementsContentLinked("", "x"), false);
  });

  await check("languageScriptSanity checks response and question independently", () => {
    const missingQ = languageScriptSanity({
      locale: "en",
      response_text: "Got it, thanks for clarifying.",
      question_text: "",
      require_response: true,
      require_question: true,
    });
    assert.equal(missingQ.script_sanity, "fail");
    assert.ok(missingQ.notes.includes("empty_question_text"));

    const missingR = languageScriptSanity({
      locale: "fr",
      response_text: "",
      question_text: "Quelle est votre contrainte principale ?",
      require_response: true,
      require_question: true,
    });
    assert.equal(missingR.script_sanity, "fail");
    assert.ok(missingR.notes.includes("empty_response_text"));

    // Non-required question must not be forced; response still checked alone.
    const ok = languageScriptSanity({
      locale: "es",
      response_text: "Entendido, seguimos con el plazo.",
      question_text: "",
      require_response: true,
      require_question: false,
    });
    assert.equal(ok.script_sanity, "pass");

    // Must not use response||question combined signal — both fields when present.
    const zhWarnOnQuestion = languageScriptSanity({
      locale: "zh",
      response_text: "明白了，我们继续看通勤问题。",
      question_text: "Only latin here without CJK",
      require_response: true,
      require_question: true,
    });
    assert.equal(zhWarnOnQuestion.script_sanity, "warn");
    assert.ok(
      zhWarnOnQuestion.notes.some((n) => n.includes("question")),
    );
  });

  await check("Request.clone() reads body without consuming original Request", async () => {
    const payload = JSON.stringify({
      model: H5R4_REQUESTED_MODEL,
      provider: {
        order: ["azure", "openai"],
        only: ["azure", "openai"],
        allow_fallbacks: false,
      },
      reasoning: { effort: "high" },
      store: false,
      stream: true,
    });
    const req = new Request(H5R4_OPENROUTER_RESPONSES_URL, {
      method: "POST",
      body: payload,
      headers: { "content-type": "application/json" },
    });
    const observed = await extractFetchBodyText(req);
    assert.ok(observed && observed.includes(H5R4_REQUESTED_MODEL));
    // Original must still be readable/sendable after clone observation.
    const again = await req.text();
    assert.equal(again, payload);
  });

  await check("finalize rejects incomplete inventory even with reviewer+checks", () => {
    assert.equal(isValidIso8601("2026-12-10T19:00:00.000Z"), true);
    assert.equal(isValidIso8601("not-a-date"), false);
    assert.equal(isValidIso8601("2026-12-10 19:00:00Z"), false);
    assert.equal(languageReviewChecksComplete(SIX_TRUE).ok, true);
    assert.equal(languageReviewChecksComplete(null).ok, false);

    // FU4: 1-case cannot PASS regardless of review completeness.
    const one = finalizeLanguageReview({
      evidence_case_ids: ["a"],
      evidence_by_id: { a: eligibleEvidence({ evidence_file_ok: true }) },
      summary: {
        total_cases: 1,
        harness_ok: 1,
        semantic_failed: 0,
        transport_blocked: 0,
        not_run: 0,
      },
      manifest_entries: [passEntry()],
    });
    assert.equal(one.verdict, "NOT PASS");
  });

  await check("finalize negatives: bare pass / false check / missing check / bad meta", () => {
    const base = {
      evidence_case_ids: ["a"],
      evidence_by_id: { a: eligibleEvidence() },
      summary: {
        total_cases: 1,
        harness_ok: 1,
        semantic_failed: 0,
        transport_blocked: 0,
        not_run: 0,
      },
    };

    assert.equal(
      finalizeLanguageReview({
        ...base,
        manifest_entries: [{ case_id: "a", language_review: "pass" }],
      }).verdict,
      "NOT PASS",
    );

    assert.equal(
      finalizeLanguageReview({
        ...base,
        manifest_entries: [
          passEntry({
            checks: { ...SIX_TRUE, naturalness_ok: false },
          }),
        ],
      }).verdict,
      "NOT PASS",
    );

    const { naturalness_ok: _drop, ...five } = SIX_TRUE;
    assert.equal(
      finalizeLanguageReview({
        ...base,
        manifest_entries: [passEntry({ checks: five })],
      }).verdict,
      "NOT PASS",
    );

    assert.equal(
      finalizeLanguageReview({
        ...base,
        manifest_entries: [passEntry({ reviewed_at: "yesterday" })],
      }).verdict,
      "NOT PASS",
    );

    assert.equal(
      finalizeLanguageReview({
        ...base,
        manifest_entries: [passEntry({ reviewer: "   " })],
      }).verdict,
      "NOT PASS",
    );

    assert.equal(
      finalizeLanguageReview({
        ...base,
        evidence_by_id: { a: eligibleEvidence({ harness_ok: false }) },
        manifest_entries: [passEntry()],
      }).verdict,
      "NOT PASS",
    );

    assert.equal(
      finalizeLanguageReview({
        ...base,
        evidence_by_id: {
          a: eligibleEvidence({
            generation_completed: false,
            response_text: "still has text",
          }),
        },
        manifest_entries: [passEntry()],
      }).verdict,
      "NOT PASS",
    );

    assert.equal(
      finalizeLanguageReview({
        ...base,
        evidence_by_id: {
          a: eligibleEvidence({ http_request_verified: "not_verified" }),
        },
        manifest_entries: [passEntry()],
      }).verdict,
      "NOT PASS",
    );

    assert.equal(
      finalizeLanguageReview({
        evidence_case_ids: ["a", "b"],
        evidence_by_id: {
          a: eligibleEvidence(),
          b: eligibleEvidence({ response_text: "Deux" }),
        },
        summary: {
          total_cases: 2,
          harness_ok: 2,
          semantic_failed: 0,
          transport_blocked: 0,
          not_run: 0,
        },
        manifest_entries: [passEntry(), passEntry({ case_id: "a" })],
      }).verdict,
      "NOT PASS",
    );

    assert.equal(
      finalizeLanguageReview({
        evidence_case_ids: ["a"],
        evidence_by_id: { a: eligibleEvidence() },
        summary: {
          total_cases: 1,
          harness_ok: 1,
          semantic_failed: 0,
          transport_blocked: 0,
          not_run: 0,
        },
        manifest_entries: [
          passEntry(),
          passEntry({ case_id: "extra" }),
        ],
      }).verdict,
      "NOT PASS",
    );

    // fail / pending preserved as non-PASS aggregates
    const withFail = finalizeLanguageReview({
      ...base,
      manifest_entries: [
        {
          case_id: "a",
          language_review: "fail",
          reviewer: "r",
          reviewed_at: "2026-12-10T19:00:00.000Z",
          checks: { ...SIX_TRUE, locale_correct: false },
        },
      ],
    });
    assert.equal(withFail.verdict, "NOT PASS");
    assert.equal(withFail.reviewed_fail, 1);

    const withPending = finalizeLanguageReview({
      ...base,
      manifest_entries: [{ case_id: "a", language_review: "pending" }],
    });
    assert.equal(withPending.verdict, "NOT PASS");
    assert.equal(withPending.reviewed_pending, 1);
  });

  await check("live runner source forbids vacuous quote/length and circular question expect", () => {
    const live = readFileSync(
      join(process.cwd(), "scripts/test-di21-h-h5-r4-multilingual-live-e2e.ts"),
      "utf8",
    );
    const integrity = readFileSync(
      join(process.cwd(), "scripts/h5-r4-live/harness-integrity.ts"),
      "utf8",
    );
    assert.equal(live.includes("q.length >= 4"), false);
    assert.equal(/statement\.includes\(q\)\s*\|\|/.test(live), false);
    assert.equal(live.includes("noWrongSelect"), false);
    assert.equal(live.includes("expectsQuestion"), false);
    assert.equal(
      /const signalText = response\s*\|\|\s*question/.test(integrity),
      false,
    );
    assert.equal(/signalText\s*=\s*response\s*\|\|/.test(integrity), false);
    assert.match(live, /quoteGroundedInUserStatement/);
    assert.match(live, /statementsContentLinked/);
    assert.match(live, /require_question/);
    assert.match(live, /\.\.\.IO_BOTH|require_response:\s*true/);
    assert.match(integrity, /Request\.clone|input\.clone/);
    assert.match(integrity, /languageReviewChecksComplete/);
    assert.equal(
      /written\.statement\.length\s*>\s*0/.test(live) ||
        /c\.statement\.length\s*>\s*0/.test(live),
      false,
    );
  });

  console.log(`\nH5-R4-FU3 offline evidence integrity: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
