/**
 * DI21-H H5-R4-FU6 — Production-Aligned Evidence Assertion Closure (offline).
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r4-fu6-production-aligned-assertion-offline.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertConfirmConstraintWrites,
  assertExpectedRealityFactWrites,
  assertPendingExplicitFactWrites,
  constraintCore,
  evidenceParityFingerprint,
  expectedReviewInputSha256ForEvidence,
  finalizeLanguageReview,
  H5R4_CANONICAL_CASE_IDS,
  H5R4_REQUESTED_MODEL,
  H5R4_TOTAL_CASES,
  interpretationAuditFromProposedWrites,
  realityFactCore,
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

function eligible(id: string, patch?: Record<string, unknown>) {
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
    ...patch,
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

function fullFinalize(patchEvidence?: Record<string, Record<string, unknown>>) {
  const evidence_by_id: Record<string, ReturnType<typeof eligible>> = {};
  for (const id of H5R4_CANONICAL_CASE_IDS) {
    evidence_by_id[id] = eligible(id, patchEvidence?.[id]);
  }
  return finalizeLanguageReview({
    evidence_case_ids: [...H5R4_CANONICAL_CASE_IDS],
    evidence_by_id,
    summary: {
      total_cases: H5R4_TOTAL_CASES,
      harness_ok: H5R4_TOTAL_CASES,
      semantic_failed: 0,
      transport_blocked: 0,
      not_run: 0,
    },
    manifest_entries: H5R4_CANONICAL_CASE_IDS.map((id) =>
      passEntry(id, evidence_by_id[id]!),
    ),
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

function write(partial: {
  statement: string;
  role?: string;
  dir?: string;
  vl?: string;
  provenance: ProposedWriteCore["provenance"];
}): ProposedWriteCore {
  return {
    kind: "reality_fact",
    statement: partial.statement,
    status: "unverified",
    verification_level: partial.vl ?? "user_asserted",
    fact_roles: [partial.role ?? "status_quo"],
    related_dir_ids: [partial.dir ?? "DIR-STATUS-QUO"],
    corrects_fact_ids: [],
    provenance: partial.provenance,
  };
}

async function main() {
  console.log(
    "\n=== DI21-H H5-R4-FU6 Production-Aligned Assertion (offline) ===\n",
  );

  await check("R3: two items same DIR/role → one ProposedWrite → one fact PASS", () => {
    const user =
      "Their core team stayed stable for six months; key people remain.";
    const w = write({
      statement: user,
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
    });
    const result = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [w],
      interpretation_writes: interpretationAuditFromProposedWrites([w]),
      extracted_items: [
        {
          index: 0,
          text: "core team stayed stable for six months",
          source_quote: "Their core team stayed stable for six months",
          semantic_kind: "reality_fact",
          certainty: "explicit",
          source_turn_id_presence: "absent",
        },
        {
          index: 1,
          text: "key people remain",
          source_quote: "key people remain",
          semantic_kind: "reality_fact",
          certainty: "estimated",
          source_turn_id_presence: "absent",
        },
      ],
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(result.ok, true, result.notes.join("; "));
  });

  await check("R3: two items different role/DIR → two writes → two facts PASS", () => {
    const user = "Stay put is plan A. Looking at a new offer is plan B.";
    const w1 = write({
      statement: user,
      role: "status_quo",
      dir: "DIR-STATUS-QUO",
      provenance: [
        {
          source_turn_id: "t1",
          statement_basis: "raw_user_statement",
          extracted_index: 0,
          extracted_text: "Stay put is plan A",
          source_quote: "Stay put is plan A",
        },
      ],
    });
    const w2 = write({
      statement: user,
      role: "option",
      dir: "DIR-OPT-ON-TABLE",
      provenance: [
        {
          source_turn_id: "t1",
          statement_basis: "raw_user_statement",
          extracted_index: 1,
          extracted_text: "Looking at a new offer is plan B",
          source_quote: "Looking at a new offer is plan B",
        },
      ],
    });
    const result = assertExpectedRealityFactWrites({
      before: [],
      after: [
        fact({
          fact_id: "f1",
          statement: user,
          fact_roles: ["status_quo"],
          related_dir_ids: ["DIR-STATUS-QUO"],
        }),
        fact({
          fact_id: "f2",
          statement: user,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
        }),
      ],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [w1, w2],
      interpretation_writes: interpretationAuditFromProposedWrites([w1, w2]),
      extracted_items: [
        {
          index: 0,
          text: "Stay put is plan A",
          source_quote: "Stay put is plan A",
          semantic_kind: "reality_fact",
          certainty: "explicit",
          source_turn_id_presence: "absent",
        },
        {
          index: 1,
          text: "Looking at a new offer is plan B",
          source_quote: "Looking at a new offer is plan B",
          semantic_kind: "reality_fact",
          certainty: "explicit",
          source_turn_id_presence: "absent",
        },
      ],
      allowed_certainties: ["explicit", "estimated"],
      authorized_fact_roles: ["status_quo", "option"],
      authorized_dir_ids: ["DIR-STATUS-QUO", "DIR-OPT-ON-TABLE"],
    });
    assert.equal(result.ok, true, result.notes.join("; "));
  });

  await check("R3 negatives: missing/dup locator, bad index, quote, extra fact, certainty", () => {
    const user =
      "Their core team stayed stable for six months; key people remain.";
    const baseProv = [
      {
        source_turn_id: "t1",
        statement_basis: "raw_user_statement" as const,
        extracted_index: 0,
        extracted_text: "core team stayed stable for six months",
        source_quote: "Their core team stayed stable for six months",
      },
      {
        source_turn_id: "t1",
        statement_basis: "raw_user_statement" as const,
        extracted_index: 1,
        extracted_text: "key people remain",
        source_quote: "key people remain",
      },
    ];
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
    const goodFact = fact({ fact_id: "f1", statement: user });

    const missingLocator = assertExpectedRealityFactWrites({
      before: [],
      after: [goodFact],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [write({ statement: user, provenance: [baseProv[0]!] })],
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(missingLocator.ok, false);

    const dup = assertExpectedRealityFactWrites({
      before: [],
      after: [goodFact],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [
        write({
          statement: user,
          provenance: [baseProv[0]!, baseProv[0]!, baseProv[1]!],
        }),
      ],
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(dup.ok, false);
    assert.ok(dup.notes.some((n) => n.startsWith("locator_duplicated_index:")));

    const badIndex = assertExpectedRealityFactWrites({
      before: [],
      after: [goodFact],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [
        write({
          statement: user,
          provenance: [
            { ...baseProv[0]!, extracted_index: 9 },
            baseProv[1]!,
          ],
        }),
      ],
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(badIndex.ok, false);

    const badQuote = assertExpectedRealityFactWrites({
      before: [],
      after: [goodFact],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [
        write({
          statement: user,
          provenance: [
            { ...baseProv[0]!, source_quote: "invented quote not in user" },
            baseProv[1]!,
          ],
        }),
      ],
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(badQuote.ok, false);

    const extraFact = assertExpectedRealityFactWrites({
      before: [],
      after: [
        goodFact,
        fact({ fact_id: "f2", statement: user, source_turn_id: "wrong" }),
      ],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [write({ statement: user, provenance: baseProv })],
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(extraFact.ok, false);

    const writeNoFact = assertExpectedRealityFactWrites({
      before: [],
      after: [],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [write({ statement: user, provenance: baseProv })],
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(writeNoFact.ok, false);

    const missingCertainty = assertExpectedRealityFactWrites({
      before: [],
      after: [goodFact],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [write({ statement: user, provenance: baseProv })],
      extracted_items: items.map((it, i) =>
        i === 0 ? { ...it, certainty: null } : it,
      ),
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(missingCertainty.ok, false);
    assert.ok(
      missingCertainty.notes.some((n) =>
        n.startsWith("extracted_certainty_invalid:"),
      ),
    );

    const unauthorized = assertExpectedRealityFactWrites({
      before: [],
      after: [
        fact({
          fact_id: "f1",
          statement: user,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
        }),
      ],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [
        write({
          statement: user,
          role: "option",
          dir: "DIR-OPT-ON-TABLE",
          provenance: baseProv,
        }),
      ],
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
      authorized_fact_roles: ["status_quo"],
      authorized_dir_ids: ["DIR-STATUS-QUO"],
    });
    assert.equal(unauthorized.ok, false);
  });

  await check("R2 helpers: correct pass; wrong role/DIR/VL/extra/source fail", () => {
    const stmt = "The probation ends in March — that is definite.";
    const good = fact({
      fact_id: "f1",
      statement: stmt,
      source_turn_id: "src",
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

    for (const bad of [
      fact({
        fact_id: "f1",
        statement: stmt,
        source_turn_id: "src",
        fact_roles: ["option"],
      }),
      fact({
        fact_id: "f1",
        statement: stmt,
        source_turn_id: "src",
        fact_roles: [],
      }),
      fact({
        fact_id: "f1",
        statement: stmt,
        source_turn_id: "src",
        related_dir_ids: ["DIR-OPT-ON-TABLE"],
      }),
      fact({
        fact_id: "f1",
        statement: stmt,
        source_turn_id: "src",
        verification_level: "none",
      }),
      fact({
        fact_id: "f1",
        statement: stmt,
        source_turn_id: "wrong",
      }),
    ]) {
      assert.equal(
        assertPendingExplicitFactWrites({
          before: [],
          after: [bad],
          expected_source_turn_id: "src",
          expected_statement: stmt,
          expected_fact_role: "status_quo",
          expected_related_dir_id: "DIR-STATUS-QUO",
          expected_verification_level: "user_asserted",
        }).ok,
        false,
      );
    }

    assert.equal(
      assertPendingExplicitFactWrites({
        before: [],
        after: [
          good,
          fact({
            fact_id: "f2",
            statement: stmt,
            source_turn_id: "src",
            fact_roles: ["option"],
            related_dir_ids: ["DIR-OPT-ON-TABLE"],
          }),
        ],
        expected_source_turn_id: "src",
        expected_statement: stmt,
        expected_fact_role: "status_quo",
        expected_related_dir_id: "DIR-STATUS-QUO",
        expected_verification_level: "user_asserted",
        expected_fact_count: 1,
      }).ok,
      false,
    );

    const cstStmt = "Need at least six months of financial runway.";
    const okCst = assertConfirmConstraintWrites({
      before_facts: [],
      after_facts: [
        fact({
          fact_id: "f1",
          statement: cstStmt,
          source_turn_id: "src",
        }),
      ],
      before_constraints: [],
      after_constraints: [
        constraintCore({
          constraint_id: "c1",
          statement: cstStmt,
          status: "unverified",
          verification_level: "user_asserted",
          source_turn_id: "src",
          user_confirmed: false,
          related_dir_ids: ["DIR-STATUS-QUO"],
          source_stage: "collecting",
        }),
      ],
      expected_source_turn_id: "src",
      expected_statement: cstStmt,
      expected_fact_role: "status_quo",
      expected_related_dir_id: "DIR-STATUS-QUO",
      expected_verification_level: "user_asserted",
      expected_user_confirmed: false,
    });
    assert.equal(okCst.ok, true, okCst.notes.join("; "));

    assert.equal(
      assertConfirmConstraintWrites({
        before_facts: [],
        after_facts: [
          fact({
            fact_id: "f1",
            statement: cstStmt,
            source_turn_id: "src",
          }),
        ],
        before_constraints: [],
        after_constraints: [
          constraintCore({
            constraint_id: "c1",
            statement: cstStmt,
            status: "unverified",
            verification_level: "user_asserted",
            source_turn_id: "src",
            user_confirmed: true,
            related_dir_ids: ["DIR-STATUS-QUO"],
            source_stage: "collecting",
          }),
        ],
        expected_source_turn_id: "src",
        expected_statement: cstStmt,
        expected_fact_role: "status_quo",
        expected_related_dir_id: "DIR-STATUS-QUO",
        expected_verification_level: "user_asserted",
        expected_user_confirmed: false,
      }).ok,
      false,
    );

    assert.equal(
      assertConfirmConstraintWrites({
        before_facts: [],
        after_facts: [
          fact({
            fact_id: "f1",
            statement: cstStmt,
            source_turn_id: "src",
          }),
        ],
        before_constraints: [],
        after_constraints: [
          constraintCore({
            constraint_id: "c1",
            statement: cstStmt,
            status: "unverified",
            verification_level: "user_asserted",
            source_turn_id: "src",
            user_confirmed: false,
            related_dir_ids: ["DIR-STATUS-QUO"],
            source_stage: "collecting",
          }),
          constraintCore({
            constraint_id: "c2",
            statement: cstStmt,
            status: "unverified",
            verification_level: "user_asserted",
            source_turn_id: "src",
            user_confirmed: false,
            related_dir_ids: ["DIR-STATUS-QUO"],
            source_stage: "collecting",
          }),
        ],
        expected_source_turn_id: "src",
        expected_statement: cstStmt,
        expected_fact_role: "status_quo",
        expected_related_dir_id: "DIR-STATUS-QUO",
        expected_verification_level: "user_asserted",
        expected_user_confirmed: false,
      }).ok,
      false,
    );
  });

  await check("Finalize: script_sanity/IO/invocation gates", () => {
    assert.equal(fullFinalize().verdict, "PASS");

    const id = H5R4_CANONICAL_CASE_IDS[0]!;
    assert.equal(
      fullFinalize({ [id]: { script_sanity: "warn" } }).verdict,
      "NOT PASS",
    );
    assert.equal(
      fullFinalize({ [id]: { script_sanity: "fail" } }).verdict,
      "NOT PASS",
    );
    assert.equal(
      fullFinalize({ [id]: { question_text: "" } }).verdict,
      "NOT PASS",
    );
    assert.equal(
      fullFinalize({ [id]: { response_text: "" } }).verdict,
      "NOT PASS",
    );
    assert.equal(
      fullFinalize({ [id]: { input_statement: "" } }).verdict,
      "NOT PASS",
    );
    assert.equal(
      fullFinalize({ [id]: { primary_call_count: 2 } }).verdict,
      "NOT PASS",
    );
    assert.equal(
      fullFinalize({ [id]: { successful_response_count: 0 } }).verdict,
      "NOT PASS",
    );
    assert.equal(
      fullFinalize({ [id]: { reasoning_effort_observed: null } }).verdict,
      "NOT PASS",
    );
    assert.equal(
      fullFinalize({ [id]: { http_request_count: 0 } }).verdict,
      "NOT PASS",
    );
  });

  await check("parity fingerprint includes script_sanity and IO flags", () => {
    const base = {
      case_id: "en_r1_goal_accept",
      locale: "en",
      stage: "H5-R1",
      scenario: "goal",
      input_fixture_id: "fx",
      input_statement: "yes",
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
      response_text: "ok",
      question_text: "next?",
      script_sanity: "pass",
      require_response: true,
      require_question: true,
    };
    assert.notEqual(
      evidenceParityFingerprint(base),
      evidenceParityFingerprint({ ...base, script_sanity: "warn" }),
    );
    assert.notEqual(
      evidenceParityFingerprint(base),
      evidenceParityFingerprint({ ...base, require_question: false }),
    );
  });

  await check("live/finalize source wires FU6 helpers", () => {
    const live = readFileSync(
      join(process.cwd(), "scripts/test-di21-h-h5-r4-multilingual-live-e2e.ts"),
      "utf8",
    );
    const integrity = readFileSync(
      join(process.cwd(), "scripts/h5-r4-live/harness-integrity.ts"),
      "utf8",
    );
    assert.match(live, /assertPendingExplicitFactWrites/);
    assert.match(live, /assertConfirmConstraintWrites/);
    assert.match(live, /proposedWriteCores/);
    assert.match(live, /interpretationWriteCores/);
    assert.match(live, /require_response: c\.require_response/);
    assert.match(integrity, /evaluateEvidenceInvocationIntegrity/);
    assert.match(integrity, /script_sanity !== "pass"/);
    assert.match(integrity, /proposed_write_unmapped_fact/);
    assert.match(integrity, /extracted_item_missing_locator/);
    assert.equal(integrity.includes("expected_item_unmapped"), false);
  });

  console.log(
    `\nH5-R4-FU6 offline production-aligned assertion: ${passed} passed, ${failed} failed\n`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
