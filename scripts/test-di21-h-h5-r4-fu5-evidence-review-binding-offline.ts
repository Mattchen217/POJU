/**
 * DI21-H H5-R4-FU5 — Evidence-to-Review Binding and State Assertion Closure (offline).
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r4-fu5-evidence-review-binding-offline.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertConfirmConstraintWrites,
  assertExpectedRealityFactWrites,
  assertPendingExplicitFactWrites,
  interpretationAuditFromProposedWrites,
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
  type ProposedWriteCore,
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

  await check("RealityFact mapping follows ProposedWrite groups (smoke)", () => {
    const user =
      "Their core team stayed stable for six months; key people remain.";
    const before = [
      fact({ fact_id: "old", statement: "prior fact", source_turn_id: "t0" }),
    ];
    const good = fact({
      fact_id: "f1",
      statement: user,
      source_turn_id: "t1",
      fact_roles: ["status_quo"],
      related_dir_ids: ["DIR-STATUS-QUO"],
    });
    const write: ProposedWriteCore = {
      kind: "reality_fact",
      statement: user,
      status: "unverified",
      verification_level: "user_asserted",
      fact_roles: ["status_quo"],
      related_dir_ids: ["DIR-STATUS-QUO"],
      corrects_fact_ids: [],
      provenance: [
        {
          source_turn_id: "t1",
          statement_basis: "raw_user_statement",
          extracted_index: 0,
          extracted_text: "core team stayed stable for six months",
          source_quote: "Their core team stayed stable for six months",
        },
        {
          source_turn_id: "t1",
          statement_basis: "raw_user_statement",
          extracted_index: 1,
          extracted_text: "key people remain",
          source_quote: "key people remain",
        },
      ],
    };
    const items = [
      {
        index: 0,
        text: "core team stayed stable for six months",
        source_quote: "Their core team stayed stable for six months",
        semantic_kind: "reality_fact",
        certainty: "explicit",
        source_turn_id_presence: "absent" as const,
      },
      {
        index: 1,
        text: "key people remain",
        source_quote: "key people remain",
        semantic_kind: "reality_fact",
        certainty: "explicit",
        source_turn_id_presence: "absent" as const,
      },
    ];
    // Two extracted items → one merged ProposedWrite → one RealityFact = PASS
    const mergedOk = assertExpectedRealityFactWrites({
      before,
      after: [...before, good],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [write],
      interpretation_writes: interpretationAuditFromProposedWrites([write]),
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(mergedOk.ok, true);

    const badSource = fact({
      fact_id: "f2",
      statement: user,
      source_turn_id: "wrong_turn",
    });
    const extraBad = assertExpectedRealityFactWrites({
      before,
      after: [...before, good, badSource],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [write],
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(extraBad.ok, false);

    const noWriteOk = assertExpectedRealityFactWrites({
      before,
      after: before,
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [],
      extracted_items: [],
      allowed_certainties: ["explicit", "estimated"],
      allow_no_writes: true,
    });
    assert.equal(noWriteOk.ok, true);

    const delta = realityFactCoreDelta(before, [...before, good, badSource]);
    assert.equal(delta.added.length, 2);
  });

  await check("R2 assertion helpers reject wrong role/DIR/VL/source", () => {
    const stmt = "The probation ends in March — that is definite.";
    const good = fact({
      fact_id: "f1",
      statement: stmt,
      source_turn_id: "src",
      fact_roles: ["status_quo"],
      related_dir_ids: ["DIR-STATUS-QUO"],
      verification_level: "user_asserted",
    });
    assert.equal(
      assertPendingExplicitFactWrites({
        before: [],
        after: [good],
        expected_source_turn_id: "src",
        expected_statement: stmt,
        expected_fact_role: "status_quo",
        expected_related_dir_id: "DIR-STATUS-QUO",
        expected_verification_level: "user_asserted",
      }).ok,
      true,
    );
    assert.equal(
      assertPendingExplicitFactWrites({
        before: [],
        after: [
          fact({
            fact_id: "f1",
            statement: stmt,
            source_turn_id: "src",
            fact_roles: [],
            related_dir_ids: ["DIR-STATUS-QUO"],
          }),
        ],
        expected_source_turn_id: "src",
        expected_statement: stmt,
        expected_fact_role: "status_quo",
        expected_related_dir_id: "DIR-STATUS-QUO",
        expected_verification_level: "user_asserted",
      }).ok,
      false,
    );
    assert.equal(
      assertConfirmConstraintWrites({
        before_facts: [],
        after_facts: [
          fact({
            fact_id: "f1",
            statement: stmt,
            source_turn_id: "src",
            verification_level: "none",
          }),
        ],
        before_constraints: [],
        after_constraints: [],
        expected_source_turn_id: "src",
        expected_statement: stmt,
        expected_fact_role: "status_quo",
        expected_related_dir_id: "DIR-STATUS-QUO",
        expected_verification_level: "user_asserted",
        expected_user_confirmed: false,
      }).ok,
      false,
    );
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
    assert.match(integrity, /assertPendingExplicitFactWrites/);
    assert.match(integrity, /assertConfirmConstraintWrites/);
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
