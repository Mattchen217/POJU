/**
 * DI21-H H5-R4-FU4 — Final Harness Fail-Closed Closure (offline, no Live).
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r4-fu4-fail-closed-closure-offline.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  compareToCanonicalInventory,
  conflictLifecycleSnapshot,
  conflictLifecycleSnapshotsEqual,
  CONTENT_LINK_MIN_SUBSTRING,
  expectedReviewInputSha256ForEvidence,
  finalizeLanguageReview,
  H5R4_CANONICAL_CASE_IDS,
  H5R4_REQUESTED_MODEL,
  H5R4_TOTAL_CASES,
  isValidIso8601,
  statementsContentLinkResult,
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

function eligible(id: string) {
  return {
    outcome: "verified" as const,
    generation_completed: true,
    response_text: `Response for ${id}`,
    question_text: `Question for ${id}`,
    input_statement: `Input statement for ${id}`,
    locale: "en",
    stage: "H5-R4",
    scenario: `scenario_${id}`,
    harness_ok: true,
    http_request_verified: true as const,
    served_model: H5R4_REQUESTED_MODEL,
    served_provider: "Azure",
    evidence_file_ok: true,
    script_sanity: "pass" as const,
    require_response: true,
    require_question: true,
    primary_call_count: 1,
    http_request_count: 1,
    successful_response_count: 1,
    reasoning_effort_observed: "high" as const,
    reasoning_effort_requested: "high" as const,
  };
}

function passEntry(id: string, ev = eligible(id)) {
  return {
    case_id: id,
    language_review: "pass" as const,
    reviewer: "reviewer_one",
    reviewed_at: "2026-12-10T20:00:00.000Z",
    review_input_sha256: expectedReviewInputSha256ForEvidence(id, ev),
    checks: { ...SIX_TRUE },
  };
}

function fullInventoryFinalize(opts?: {
  dropId?: string;
  dupId?: string;
  extraId?: string;
  patchEvidence?: Record<string, Partial<ReturnType<typeof eligible>>>;
  patchManifest?: (id: string) => ReturnType<typeof passEntry> | null;
  summaryPatch?: Record<string, number>;
  manifestExtra?: string;
  manifestDrop?: string;
  manifestDup?: string;
}) {
  let ids = [...H5R4_CANONICAL_CASE_IDS] as string[];
  if (opts?.dropId) ids = ids.filter((id) => id !== opts.dropId);
  if (opts?.dupId) ids = [...ids, opts.dupId];
  if (opts?.extraId) ids = [...ids, opts.extraId];

  const evidence_by_id: Record<string, ReturnType<typeof eligible>> = {};
  for (const id of new Set(ids)) {
    evidence_by_id[id] = {
      ...eligible(id),
      ...(opts?.patchEvidence?.[id] ?? {}),
    };
  }

  let manifestIds = [...H5R4_CANONICAL_CASE_IDS] as string[];
  if (opts?.manifestDrop) {
    manifestIds = manifestIds.filter((id) => id !== opts.manifestDrop);
  }
  if (opts?.manifestDup) manifestIds = [...manifestIds, opts.manifestDup];
  if (opts?.manifestExtra) manifestIds = [...manifestIds, opts.manifestExtra];

  const manifest_entries = manifestIds
    .map((id) => {
      if (opts?.patchManifest) {
        const patched = opts.patchManifest(id);
        if (patched === null) return null;
        return patched;
      }
      return passEntry(id, evidence_by_id[id] ?? eligible(id));
    })
    .filter(Boolean) as ReturnType<typeof passEntry>[];

  return finalizeLanguageReview({
    evidence_case_ids: ids,
    evidence_by_id,
    summary: {
      total_cases: H5R4_TOTAL_CASES,
      harness_ok: H5R4_TOTAL_CASES,
      semantic_failed: 0,
      transport_blocked: 0,
      not_run: 0,
      ...(opts?.summaryPatch ?? {}),
    },
    manifest_entries,
  });
}

async function main() {
  console.log("\n=== DI21-H H5-R4-FU4 Fail-Closed Closure (offline) ===\n");

  await check("canonical inventory is exactly 57 unique ids", () => {
    assert.equal(H5R4_CANONICAL_CASE_IDS.length, 57);
    assert.equal(H5R4_TOTAL_CASES, 57);
    assert.equal(compareToCanonicalInventory([...H5R4_CANONICAL_CASE_IDS]).ok, true);
    assert.equal(compareToCanonicalInventory(["only_one"]).ok, false);
  });

  await check("statementsContentLinked enforces min-8 substring rule", () => {
    assert.equal(CONTENT_LINK_MIN_SUBSTRING, 8);
    assert.equal(
      statementsContentLinked("exact same statement here", "exact same statement here"),
      true,
    );
    assert.equal(
      statementsContentLinked(
        "The probation ends in March — that is definite.",
        "probation ends in March",
      ),
      true,
    );
    assert.equal(statementsContentLinkResult("abc", "abcxyz").ok, false);
    assert.equal(
      statementsContentLinkResult("shorty!", "shorty! is not enough alone elsewhere").reason,
      "substring_too_short:7",
    );
    assert.equal(statementsContentLinked("a", "alphabet soup"), false);
    assert.equal(statementsContentLinked("the", "the quick brown fox"), false);
    assert.equal(statementsContentLinked("  hi  ", "hi there friend"), false);
    assert.equal(statementsContentLinked("", "nonempty"), false);
  });

  await check("isValidIso8601 requires timezone and rejects loose forms", () => {
    assert.equal(isValidIso8601("2026-12-10T20:00:00.000Z"), true);
    assert.equal(isValidIso8601("2026-12-10T20:00:00+00:00"), true);
    assert.equal(isValidIso8601("2026-12-10T12:00:00-06:00"), true);
    assert.equal(isValidIso8601("2026-12-10T12:00:00+14:00"), true);
    assert.equal(isValidIso8601("2026-12-10"), false);
    assert.equal(isValidIso8601("2026-12-10 20:00:00Z"), false);
    assert.equal(isValidIso8601("2026-12-10T20:00:00"), false);
    assert.equal(isValidIso8601("2026-02-30T00:00:00.000Z"), false);
    assert.equal(isValidIso8601("2026-02-30T00:00:00+00:00"), false);
    assert.equal(isValidIso8601("2026-12-10T20:00:00+99:00"), false);
    assert.equal(isValidIso8601("2026-12-10T12:00:00+14:59"), false);
    assert.equal(isValidIso8601(" yesterday "), false);
  });

  await check("finalize inventory negatives (count / missing / dup / extra)", () => {
    assert.equal(fullInventoryFinalize().verdict, "PASS");

    assert.equal(
      finalizeLanguageReview({
        evidence_case_ids: ["a"],
        evidence_by_id: { a: eligible("a") },
        summary: {
          total_cases: 1,
          harness_ok: 1,
          semantic_failed: 0,
          transport_blocked: 0,
          not_run: 0,
        },
        manifest_entries: [passEntry("a")],
      }).verdict,
      "NOT PASS",
    );

    assert.equal(
      fullInventoryFinalize({
        dropId: H5R4_CANONICAL_CASE_IDS[0],
        summaryPatch: { total_cases: 56, harness_ok: 56 },
      }).verdict,
      "NOT PASS",
    );

    assert.equal(
      fullInventoryFinalize({
        extraId: "extra_case_x",
        summaryPatch: { total_cases: 58, harness_ok: 58 },
      }).verdict,
      "NOT PASS",
    );

    assert.equal(
      fullInventoryFinalize({
        dropId: H5R4_CANONICAL_CASE_IDS[3],
        // keep summary claiming 57 while inventory missing one id
      }).verdict,
      "NOT PASS",
    );

    assert.equal(
      fullInventoryFinalize({ dupId: H5R4_CANONICAL_CASE_IDS[1] }).verdict,
      "NOT PASS",
    );

    assert.equal(
      fullInventoryFinalize({ manifestExtra: "ghost_case" }).verdict,
      "NOT PASS",
    );
    assert.equal(
      fullInventoryFinalize({ manifestDrop: H5R4_CANONICAL_CASE_IDS[2] }).verdict,
      "NOT PASS",
    );
    assert.equal(
      fullInventoryFinalize({ manifestDup: H5R4_CANONICAL_CASE_IDS[4] }).verdict,
      "NOT PASS",
    );
  });

  await check("finalize rejects harness/http/model failures despite summary counts", () => {
    const badHarness = H5R4_CANONICAL_CASE_IDS[5]!;
    assert.equal(
      fullInventoryFinalize({
        patchEvidence: { [badHarness]: { harness_ok: false } },
      }).verdict,
      "NOT PASS",
    );

    const badHttp = H5R4_CANONICAL_CASE_IDS[6]!;
    assert.equal(
      fullInventoryFinalize({
        patchEvidence: { [badHttp]: { http_request_verified: false } },
      }).verdict,
      "NOT PASS",
    );

    const badModel = H5R4_CANONICAL_CASE_IDS[7]!;
    assert.equal(
      fullInventoryFinalize({
        patchEvidence: {
          [badModel]: { served_model: "openai/gpt-4o" },
        },
      }).verdict,
      "NOT PASS",
    );

    const badFile = H5R4_CANONICAL_CASE_IDS[8]!;
    assert.equal(
      fullInventoryFinalize({
        patchEvidence: { [badFile]: { evidence_file_ok: false } },
      }).verdict,
      "NOT PASS",
    );
  });

  await check("conflict snapshot equality rejects sibling conflict mutation", () => {
    const a = [
      conflictLifecycleSnapshot({
        conflict_id: "c1",
        state: "open",
        resolution: null,
        user_confirmation: false,
        fact_ids: ["f1", "f2"],
        conflict_field: "status_quo",
        statements_snapshot: ["one", "two"],
      }),
      conflictLifecycleSnapshot({
        conflict_id: "c2",
        state: "open",
        resolution: null,
        user_confirmation: false,
        fact_ids: ["f3", "f4"],
        conflict_field: "option",
        statements_snapshot: ["three", "four"],
      }),
    ];
    const b = [
      a[0]!,
      conflictLifecycleSnapshot({
        conflict_id: "c2",
        state: "clarified",
        resolution: JSON.stringify({ selected_fact_id: "f3" }),
        user_confirmation: true,
        fact_ids: ["f3", "f4"],
        conflict_field: "option",
        statements_snapshot: ["three", "four"],
      }),
    ];
    assert.equal(conflictLifecycleSnapshotsEqual(a, a), true);
    assert.equal(conflictLifecycleSnapshotsEqual(a, b), false);
  });

  await check("live runner source enforces canonical inventory + explicit IO + no vacuous writes", () => {
    const live = readFileSync(
      join(process.cwd(), "scripts/test-di21-h-h5-r4-multilingual-live-e2e.ts"),
      "utf8",
    );
    const integrity = readFileSync(
      join(process.cwd(), "scripts/h5-r4-live/harness-integrity.ts"),
      "utf8",
    );
    assert.match(live, /compareToCanonicalInventory/);
    assert.match(live, /\.\.\.IO_BOTH/);
    assert.match(live, /require_response: true/);
    assert.match(live, /require_question: true/);
    assert.equal(live.includes("caseRequireResponse"), false);
    assert.equal(live.includes("caseRequireQuestion"), false);
    assert.equal(/writtenThisTurn\.length === 0\s*\|\|/.test(live), false);
    assert.equal(/preview\.length === 0/.test(live), false);
    assert.equal(live.includes("targetStillOpen"), false);
    assert.equal(
      /conflictsUnchanged\s*=\s*conflictSnap\(before\)[\s\S]*?\|\|/.test(live),
      false,
    );
    assert.match(integrity, /CONTENT_LINK_MIN_SUBSTRING/);
    assert.match(integrity, /y\.length >= CONTENT_LINK_MIN_SUBSTRING/);
    assert.match(integrity, /H5R4_TOTAL_CASES/);
  });

  console.log(
    `\nH5-R4-FU4 offline fail-closed closure: ${passed} passed, ${failed} failed\n`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
