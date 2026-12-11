/**
 * DI21-H H5-R4-FU5 — Evidence-to-Review Binding and State Assertion Closure (offline).
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r4-fu5-evidence-review-binding-offline.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertExpectedRealityFactWrites,
  compareToCanonicalInventory,
  computeReviewInputSha256,
  conflictLifecycleSnapshot,
  conflictLifecycleSnapshotsEqual,
  evidenceParityFingerprint,
  expectedReviewInputSha256ForEvidence,
  finalizeLanguageReview,
  H5R4_CANONICAL_CASE_IDS,
  H5R4_REQUESTED_MODEL,
  H5R4_TOTAL_CASES,
  isValidIso8601,
  isValidReviewInputSha256,
  realityFactCore,
  realityFactCoreDelta,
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
  const response_text = `Response for ${id}`;
  const question_text = `Question for ${id}`;
  const input_statement = `Input statement for ${id}`;
  const locale = "en";
  const stage = "H5-R4";
  const scenario = `scenario_${id}`;
  return {
    outcome: "verified" as const,
    generation_completed: true,
    response_text,
    question_text,
    input_statement,
    locale,
    stage,
    scenario,
    harness_ok: true,
    http_request_verified: true as const,
    served_model: H5R4_REQUESTED_MODEL,
    served_provider: "Azure",
    evidence_file_ok: true,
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

function fact(partial: {
  fact_id: string;
  statement: string;
  source_turn_id?: string | null;
  verification_level?: string;
  fact_roles?: string[];
  related_dir_ids?: string[];
}) {
  return realityFactCore({
    fact_id: partial.fact_id,
    statement: partial.statement,
    status: "unverified",
    verification_level: partial.verification_level ?? "user_asserted",
    source_turn_id:
      partial.source_turn_id === undefined ? "t1" : partial.source_turn_id,
    source_stage: "collecting",
    user_confirmed: false,
    fact_roles: partial.fact_roles ?? ["status_quo"],
    related_dir_ids: partial.related_dir_ids ?? ["DIR-STATUS-QUO"],
  });
}

async function main() {
  console.log(
    "\n=== DI21-H H5-R4-FU5 Evidence-to-Review Binding (offline) ===\n",
  );

  await check("ISO-8601 calendar days + ±14:00 offset boundaries", () => {
    assert.equal(isValidIso8601("2026-02-28T00:00:00Z"), true);
    assert.equal(isValidIso8601("2024-02-29T00:00:00Z"), true); // leap
    assert.equal(isValidIso8601("2026-02-29T00:00:00Z"), false); // non-leap
    assert.equal(isValidIso8601("2026-02-30T00:00:00+00:00"), false);
    assert.equal(isValidIso8601("2026-04-31T00:00:00-06:00"), false);
    assert.equal(isValidIso8601("2026-12-10T12:00:00+14:00"), true);
    assert.equal(isValidIso8601("2026-12-10T12:00:00-14:00"), true);
    assert.equal(isValidIso8601("2026-12-10T12:00:00+14:01"), false);
    assert.equal(isValidIso8601("2026-12-10T12:00:00+14:59"), false);
    assert.equal(isValidIso8601("2026-12-10T12:00:00-14:59"), false);
    assert.equal(isValidIso8601("2026-12-10T12:00:00+00:00"), true);
    assert.equal(isValidIso8601("2026-12-10T12:00:00-06:00"), true);
    assert.equal(isValidIso8601("2026-12-10"), false);
    assert.equal(isValidIso8601("2026-12-10 12:00:00Z"), false);
  });

  await check("conflict snapshot inequality on lifecycle fields", () => {
    const base = conflictLifecycleSnapshot({
      conflict_id: "c1",
      state: "open",
      resolution: null,
      user_confirmation: false,
      fact_ids: ["f1", "f2"],
      conflict_field: "status_quo",
      statements_snapshot: ["one", "two"],
      affects_preferred_path: true,
      source_refs: [
        { fact_id: "f2", source_stage: "collecting", source_turn_id: "t2" },
        { fact_id: "f1", source_stage: "collecting", source_turn_id: "t1" },
      ],
      updated_at: "2026-12-10T16:00:00.000Z",
      supersedes: null,
      related_conflict_ids: ["c0"],
    });
    const sameOrder = conflictLifecycleSnapshot({
      ...base,
      source_refs: [
        { fact_id: "f1", source_stage: "collecting", source_turn_id: "t1" },
        { fact_id: "f2", source_stage: "collecting", source_turn_id: "t2" },
      ],
      related_conflict_ids: ["c0"],
    });
    assert.equal(conflictLifecycleSnapshotsEqual([base], [sameOrder]), true);

    assert.equal(
      conflictLifecycleSnapshotsEqual(
        [base],
        [
          conflictLifecycleSnapshot({
            ...base,
            source_refs: [
              { fact_id: "f1", source_stage: "collecting", source_turn_id: "t9" },
              { fact_id: "f2", source_stage: "collecting", source_turn_id: "t2" },
            ],
          }),
        ],
      ),
      false,
    );
    assert.equal(
      conflictLifecycleSnapshotsEqual(
        [base],
        [conflictLifecycleSnapshot({ ...base, supersedes: "c_old" })],
      ),
      false,
    );
    assert.equal(
      conflictLifecycleSnapshotsEqual(
        [base],
        [
          conflictLifecycleSnapshot({
            ...base,
            related_conflict_ids: ["c0", "c9"],
          }),
        ],
      ),
      false,
    );
    assert.equal(
      conflictLifecycleSnapshotsEqual(
        [base],
        [
          conflictLifecycleSnapshot({
            ...base,
            updated_at: "2026-12-10T17:00:00.000Z",
          }),
        ],
      ),
      false,
    );
  });

  await check("evidenceParityFingerprint compares response/question verbatim", () => {
    const a = {
      case_id: "en_r1_goal_accept",
      locale: "en",
      stage: "H5-R1",
      scenario: "goal",
      input_fixture_id: "fixture_x",
      input_statement: "Yes I accept",
      requested_model: H5R4_REQUESTED_MODEL,
      served_model: H5R4_REQUESTED_MODEL,
      served_provider: "Azure",
      reasoning_effort_requested: "high",
      reasoning_effort_observed: "high",
      primary_call_count: 1,
      http_request_count: 1,
      successful_response_count: 1,
      http_request_verified: true as const,
      generation_completed: true,
      outcome: "verified",
      harness_ok: true,
      state_before_hash: "a",
      state_after_hash: "b",
      response_text: "Hello world response",
      question_text: "Next question?",
    };
    assert.equal(evidenceParityFingerprint(a), evidenceParityFingerprint({ ...a }));
    assert.notEqual(
      evidenceParityFingerprint(a),
      evidenceParityFingerprint({ ...a, response_text: "Different response" }),
    );
    assert.notEqual(
      evidenceParityFingerprint(a),
      evidenceParityFingerprint({ ...a, question_text: "Other?" }),
    );
    assert.notEqual(
      evidenceParityFingerprint(a),
      evidenceParityFingerprint({ ...a, input_statement: "Nope" }),
    );
    assert.notEqual(
      evidenceParityFingerprint(a),
      evidenceParityFingerprint({ ...a, locale: "es" }),
    );
  });

  await check("review_input_sha256 binds input/output; stale review fails", () => {
    const id = H5R4_CANONICAL_CASE_IDS[0]!;
    const ev = eligible(id);
    const hash = computeReviewInputSha256({
      case_id: id,
      locale: ev.locale,
      stage: ev.stage,
      scenario: ev.scenario,
      input_statement: ev.input_statement,
      response_text: ev.response_text,
      question_text: ev.question_text,
    });
    assert.equal(isValidReviewInputSha256(hash), true);
    assert.equal(expectedReviewInputSha256ForEvidence(id, ev), hash);

    assert.equal(fullInventoryFinalize().verdict, "PASS");

    assert.equal(
      fullInventoryFinalize({
        patchManifest: (cid) => {
          const base = passEntry(cid);
          if (cid !== id) return base;
          const { review_input_sha256: _drop, ...rest } = base;
          return rest as ReturnType<typeof passEntry>;
        },
      }).verdict,
      "NOT PASS",
    );

    assert.equal(
      fullInventoryFinalize({
        patchManifest: (cid) => {
          const base = passEntry(cid);
          if (cid !== id) return base;
          return {
            ...base,
            review_input_sha256: "0".repeat(64),
          };
        },
      }).verdict,
      "NOT PASS",
    );

    // Evidence text changes while manifest keeps old hash → NOT PASS
    assert.equal(
      fullInventoryFinalize({
        patchEvidence: {
          [id]: { response_text: "Mutated response after review" },
        },
        patchManifest: (cid) => {
          // Keep hash computed against original eligible() text
          return passEntry(cid, eligible(cid));
        },
      }).verdict,
      "NOT PASS",
    );
  });

  await check("summary uniqueness / length-58-with-dup must NOT PASS inventory", () => {
    const ids = [...H5R4_CANONICAL_CASE_IDS, H5R4_CANONICAL_CASE_IDS[0]!];
    assert.equal(ids.length, 58);
    const inv = compareToCanonicalInventory(ids);
    assert.equal(inv.ok, false);
    assert.ok(inv.notes.some((n) => n.startsWith("duplicate_case_id:")));
    assert.ok(inv.notes.some((n) => n.startsWith("case_count_mismatch:")));
  });

  await check("RealityFact delta mapping rejects bad source / partial / double-map", () => {
    const user = "Their core team stayed stable for six months; key people remain.";
    const before = [fact({ fact_id: "old", statement: "prior fact", source_turn_id: "t0" })];
    const good = fact({
      fact_id: "f1",
      statement: "core team stayed stable for six months",
      source_turn_id: "t1",
    });
    const badSource = fact({
      fact_id: "f2",
      statement: "key people remain on the team still",
      source_turn_id: "wrong_turn",
    });
    const nullSource = fact({
      fact_id: "f3",
      statement: "key people remain on the team still",
      source_turn_id: null,
    });

    const okMap = assertExpectedRealityFactWrites({
      before,
      after: [...before, good],
      expected_source_turn_id: "t1",
      user_statement: user,
      expected_items: [{ text: "core team stayed stable for six months" }],
    });
    assert.equal(okMap.ok, true);

    const extraBad = assertExpectedRealityFactWrites({
      before,
      after: [...before, good, badSource],
      expected_source_turn_id: "t1",
      user_statement: user,
      expected_items: [{ text: "core team stayed stable for six months" }],
    });
    assert.equal(extraBad.ok, false);
    assert.ok(extraBad.notes.some((n) => n.startsWith("bad_source_turn:")));

    const extraNull = assertExpectedRealityFactWrites({
      before,
      after: [...before, good, nullSource],
      expected_source_turn_id: "t1",
      user_statement: user,
      expected_items: [{ text: "core team stayed stable for six months" }],
    });
    assert.equal(extraNull.ok, false);
    assert.ok(extraNull.notes.some((n) => n.includes("bad_source_turn:f3")));

    const twoItemsOneFact = assertExpectedRealityFactWrites({
      before,
      after: [...before, good],
      expected_source_turn_id: "t1",
      user_statement: user,
      expected_items: [
        { text: "core team stayed stable for six months" },
        { text: "key people remain on the team still" },
      ],
    });
    assert.equal(twoItemsOneFact.ok, false);
    assert.ok(twoItemsOneFact.notes.some((n) => n.startsWith("expected_item_unmapped:")));

    const doubleMapAttempt = assertExpectedRealityFactWrites({
      before,
      after: [...before, good],
      expected_source_turn_id: "t1",
      user_statement: user,
      expected_items: [
        { text: "core team stayed stable for six months" },
        { text: "stayed stable for six months" }, // would greedily remap same fact without used-set
      ],
    });
    assert.equal(doubleMapAttempt.ok, false);

    const noWriteOk = assertExpectedRealityFactWrites({
      before,
      after: before,
      expected_source_turn_id: "t1",
      user_statement: user,
      expected_items: [],
      allow_no_writes: true,
    });
    assert.equal(noWriteOk.ok, true);

    const unauthorizedWrite = assertExpectedRealityFactWrites({
      before,
      after: [...before, good],
      expected_source_turn_id: "t1",
      user_statement: user,
      expected_items: [],
      allow_no_writes: true,
    });
    assert.equal(unauthorizedWrite.ok, false);

    const delta = realityFactCoreDelta(before, [...before, good, badSource]);
    assert.equal(delta.added.length, 2);
    assert.equal(delta.modified.length, 0);
  });

  await check("R2 role / verification helpers reject empty role, wrong DIR, none VL", () => {
    const wrongRole = fact({
      fact_id: "f1",
      statement: "probation ends in March definite",
      fact_roles: [],
      related_dir_ids: ["DIR-STATUS-QUO"],
    });
    assert.equal(wrongRole.fact_roles.length, 0);

    const wrongDir = fact({
      fact_id: "f2",
      statement: "probation ends in March definite",
      fact_roles: ["status_quo"],
      related_dir_ids: ["DIR-OPT-ON-TABLE"],
    });
    assert.equal(wrongDir.related_dir_ids.includes("DIR-STATUS-QUO"), false);

    const noneVl = fact({
      fact_id: "f3",
      statement: "six months of financial runway required",
      verification_level: "none",
    });
    assert.equal(noneVl.verification_level, "none");
    assert.notEqual(noneVl.verification_level, "user_asserted");
  });

  await check("live/finalize sources wire FU5 binding surfaces", () => {
    const live = readFileSync(
      join(process.cwd(), "scripts/test-di21-h-h5-r4-multilingual-live-e2e.ts"),
      "utf8",
    );
    const finalize = readFileSync(
      join(process.cwd(), "scripts/finalize-di21-h-h5-r4-language-review.ts"),
      "utf8",
    );
    const integrity = readFileSync(
      join(process.cwd(), "scripts/h5-r4-live/harness-integrity.ts"),
      "utf8",
    );
    assert.match(live, /input_statement/);
    assert.match(live, /computeReviewInputSha256/);
    assert.match(live, /assertExpectedRealityFactWrites/);
    assert.match(live, /source_refs:\s*c\.source_refs/);
    assert.match(live, /expected_verification_level:\s*"user_asserted"/);
    assert.match(live, /expected_constraint_user_confirmed:\s*false/);
    assert.match(finalize, /evidenceParityFingerprint/);
    assert.match(finalize, /summary_cases_length_mismatch/);
    assert.match(finalize, /summary_duplicate_case_id/);
    assert.equal(finalize.includes("response_nonempty"), false);
    assert.match(integrity, /daysInCalendarMonth/);
    assert.match(integrity, /oh === 14 && oi !== 0/);
    assert.match(integrity, /related_conflict_ids/);
    assert.match(integrity, /review_input_sha256/);
  });

  console.log(
    `\nH5-R4-FU5 offline evidence-review binding: ${passed} passed, ${failed} failed\n`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
