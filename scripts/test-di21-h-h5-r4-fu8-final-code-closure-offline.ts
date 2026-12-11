/**
 * DI21-H H5-R4-FU8 — Final Code Closure offline suite.
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r4-fu8-final-code-closure-offline.ts
 *
 * Offline only — no model / network / Live harness execution.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertConfirmConstraintWrites,
  assertExpectedRealityFactWrites,
  constraintCore,
  interpretationAuditFromProposedWrites,
  productionProposedWriteGroupKey,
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

function fact(partial: {
  fact_id: string;
  statement: string;
  source_turn_id?: string | null;
  verification_level?: string;
  fact_roles?: string[];
  related_dir_ids?: string[];
  status?: string;
  user_confirmed?: boolean;
  source_stage?: string;
  corrects_fact_ids?: string[];
}) {
  return realityFactCore({
    fact_id: partial.fact_id,
    statement: partial.statement,
    status: partial.status ?? "unverified",
    verification_level: partial.verification_level ?? "user_asserted",
    source_turn_id:
      partial.source_turn_id === undefined ? "t1" : partial.source_turn_id,
    source_stage: partial.source_stage ?? "collecting",
    user_confirmed: partial.user_confirmed ?? false,
    fact_roles: partial.fact_roles ?? ["status_quo"],
    related_dir_ids: partial.related_dir_ids ?? ["DIR-STATUS-QUO"],
    corrects_fact_ids: partial.corrects_fact_ids ?? [],
  });
}

function write(partial: {
  statement: string;
  role?: string;
  dir?: string;
  vl?: string;
  status?: string;
  kind?: string;
  corrects_fact_ids?: string[];
  provenance: ProposedWriteCore["provenance"];
}): ProposedWriteCore {
  return {
    kind: partial.kind ?? "reality_fact",
    statement: partial.statement,
    status: partial.status ?? "unverified",
    verification_level: partial.vl ?? "user_asserted",
    fact_roles: [partial.role ?? "status_quo"],
    related_dir_ids: [partial.dir ?? "DIR-STATUS-QUO"],
    corrects_fact_ids: partial.corrects_fact_ids ?? [],
    provenance: partial.provenance,
  };
}

const baseProv = (
  index: number,
  text: string,
  quote: string,
): ProposedWriteCore["provenance"][number] => ({
  source_turn_id: "t1",
  statement_basis: "raw_user_statement",
  extracted_index: index,
  extracted_text: text,
  source_quote: quote,
});

async function main() {
  console.log(
    "\n=== DI21-H H5-R4-FU8 Final Code Closure (offline) ===\n",
  );

  await check("production group key matches upsertWrite identity", () => {
    const a = write({
      statement: "x",
      provenance: [baseProv(0, "a", "a")],
    });
    const b = write({
      statement: "x",
      role: "status_quo",
      dir: "DIR-STATUS-QUO",
      provenance: [baseProv(1, "b", "b")],
    });
    assert.equal(
      productionProposedWriteGroupKey(a),
      productionProposedWriteGroupKey(b),
    );
    assert.equal(
      productionProposedWriteGroupKey(a),
      "reality_fact|DIR-STATUS-QUO|status_quo",
    );
  });

  await check("N:1 merge still PASS; duplicate ProposedWrite groups FAIL", () => {
    const user =
      "Their core team stayed stable for six months; key people remain.";
    const merged = write({
      statement: user,
      provenance: [
        baseProv(0, "core team stayed stable for six months", "Their core team stayed stable for six months"),
        baseProv(1, "key people remain", "key people remain"),
      ],
    });
    const items = [
      {
        index: 0,
        text: "core team stayed stable for six months",
        source_quote: "Their core team stayed stable for six months",
        semantic_kind: "reality_fact",
        certainty: "explicit" as const,
        source_turn_id_presence: "absent" as const,
      },
      {
        index: 1,
        text: "key people remain",
        source_quote: "key people remain",
        semantic_kind: "reality_fact",
        certainty: "estimated" as const,
        source_turn_id_presence: "absent" as const,
      },
    ];
    const ok = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [merged],
      interpretation_writes: interpretationAuditFromProposedWrites([merged]),
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
      authorized_fact_roles: ["status_quo"],
      authorized_dir_ids: ["DIR-STATUS-QUO"],
      expected_corrects_fact_ids: [],
    });
    assert.equal(ok.ok, true, ok.notes.join("; "));

    const dupDifferentProv = [
      write({
        statement: user,
        provenance: [baseProv(0, "core team stayed stable for six months", "Their core team stayed stable for six months")],
      }),
      write({
        statement: user,
        provenance: [baseProv(1, "key people remain", "key people remain")],
      }),
    ];
    const dupDiff = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: dupDifferentProv,
      interpretation_writes: interpretationAuditFromProposedWrites(dupDifferentProv),
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
      authorized_fact_roles: ["status_quo"],
      authorized_dir_ids: ["DIR-STATUS-QUO"],
      expected_corrects_fact_ids: [],
    });
    assert.equal(dupDiff.ok, false);
    assert.ok(
      dupDiff.notes.some((n) => n.startsWith("proposed_write_duplicate_group")),
    );

    const identical = write({
      statement: user,
      provenance: [baseProv(0, "core team stayed stable for six months", "Their core team stayed stable for six months")],
    });
    const dupIdentical = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [identical, { ...identical }],
      interpretation_writes: interpretationAuditFromProposedWrites([
        identical,
        identical,
      ]),
      extracted_items: [items[0]!],
      allowed_certainties: ["explicit", "estimated"],
      expected_corrects_fact_ids: [],
    });
    assert.equal(dupIdentical.ok, false);
    assert.ok(
      dupIdentical.notes.some((n) => n.startsWith("proposed_write_duplicate_group")),
    );
  });

  await check("empty/duplicate/unauthorized role and DIR fail via helper", () => {
    const user = "Stable team remains.";
    const item = {
      index: 0,
      text: "Stable team remains",
      source_quote: "Stable team remains",
      semantic_kind: "reality_fact",
      certainty: "explicit" as const,
      source_turn_id_presence: "absent" as const,
    };
    const base = write({
      statement: user,
      provenance: [baseProv(0, "Stable team remains", "Stable team remains")],
    });

    const cases: ProposedWriteCore[] = [
      { ...base, fact_roles: [] },
      { ...base, related_dir_ids: [] },
      { ...base, fact_roles: ["status_quo", "status_quo"] },
      { ...base, related_dir_ids: ["DIR-STATUS-QUO", "DIR-STATUS-QUO"] },
      { ...base, fact_roles: ["option"], related_dir_ids: ["DIR-STATUS-QUO"] },
      { ...base, fact_roles: ["status_quo"], related_dir_ids: ["DIR-OPT-ON-TABLE"] },
    ];
    for (const bad of cases) {
      const result = assertExpectedRealityFactWrites({
        before: [],
        after: [
          fact({
            fact_id: "f1",
            statement: user,
            fact_roles: bad.fact_roles,
            related_dir_ids: bad.related_dir_ids,
          }),
        ],
        expected_source_turn_id: "t1",
        user_statement: user,
        proposed_writes: [bad],
        interpretation_writes: interpretationAuditFromProposedWrites([bad]),
        extracted_items: [item],
        allowed_certainties: ["explicit", "estimated"],
        authorized_fact_roles: ["status_quo"],
        authorized_dir_ids: ["DIR-STATUS-QUO"],
        expected_corrects_fact_ids: [],
      });
      assert.equal(result.ok, false, bad.fact_roles.join("/") + "|" + bad.related_dir_ids.join("/"));
    }
  });

  await check("AnswerSourceRecord audit: unexpected kind / locator field mismatches FAIL", () => {
    const user = "Stable team remains.";
    const w = write({
      statement: user,
      provenance: [baseProv(0, "Stable team remains", "Stable team remains")],
    });
    const item = {
      index: 0,
      text: "Stable team remains",
      source_quote: "Stable team remains",
      semantic_kind: "reality_fact",
      certainty: "explicit" as const,
      source_turn_id_presence: "absent" as const,
    };
    const withConstraint: ProposedWriteCore[] = [
      w,
      {
        kind: "constraint",
        statement: user,
        status: "unverified",
        verification_level: "user_asserted",
        fact_roles: ["status_quo"],
        related_dir_ids: ["DIR-STATUS-QUO"],
        corrects_fact_ids: [],
        provenance: [baseProv(0, "Stable team remains", "Stable team remains")],
      },
    ];
    const unexpectedKind = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: withConstraint,
      interpretation_writes: interpretationAuditFromProposedWrites(withConstraint),
      extracted_items: [item],
      allowed_certainties: ["explicit", "estimated"],
      expected_write_kinds: ["reality_fact"],
      expected_corrects_fact_ids: [],
    });
    assert.equal(unexpectedKind.ok, false);
    assert.ok(
      unexpectedKind.notes.some((n) =>
        n.startsWith("unexpected_proposed_write_kind:constraint"),
      ),
    );

    const audit = interpretationAuditFromProposedWrites([w]);
    audit[0]!.locators[0] = {
      ...audit[0]!.locators[0]!,
      source_quote: "WRONG QUOTE",
    };
    const quoteMismatch = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [w],
      interpretation_writes: audit,
      extracted_items: [item],
      allowed_certainties: ["explicit", "estimated"],
      expected_corrects_fact_ids: [],
    });
    assert.equal(quoteMismatch.ok, false);
    assert.ok(
      quoteMismatch.notes.some(
        (n) =>
          n.startsWith("interpretation_locator_source_quote_mismatch") ||
          n.startsWith("interpretation_locator_content_mismatch"),
      ),
    );

    const missingAudit = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [w],
      interpretation_writes: null,
      extracted_items: [item],
      allowed_certainties: ["explicit", "estimated"],
      expected_corrects_fact_ids: [],
    });
    assert.equal(missingAudit.ok, false);
    assert.ok(missingAudit.notes.includes("interpretation_writes_missing"));
  });

  await check("corrects_fact_ids: empty PASS; unexpected / mismatch FAIL; exact declared PASS", () => {
    const user = "I correct the earlier runway estimate.";
    const wEmpty = write({
      statement: user,
      provenance: [baseProv(0, "correct the earlier runway estimate", "I correct the earlier runway estimate")],
    });
    const item = {
      index: 0,
      text: "correct the earlier runway estimate",
      source_quote: "I correct the earlier runway estimate",
      semantic_kind: "reality_fact",
      certainty: "explicit" as const,
      source_turn_id_presence: "absent" as const,
    };
    const emptyOk = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [wEmpty],
      interpretation_writes: interpretationAuditFromProposedWrites([wEmpty]),
      extracted_items: [item],
      allowed_certainties: ["explicit", "estimated"],
      expected_corrects_fact_ids: [],
    });
    assert.equal(emptyOk.ok, true, emptyOk.notes.join("; "));

    const unexpected = assertExpectedRealityFactWrites({
      before: [],
      after: [
        fact({
          fact_id: "f1",
          statement: user,
          corrects_fact_ids: ["fact_old"],
        }),
      ],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [wEmpty],
      interpretation_writes: interpretationAuditFromProposedWrites([wEmpty]),
      extracted_items: [item],
      allowed_certainties: ["explicit", "estimated"],
      expected_corrects_fact_ids: [],
    });
    assert.equal(unexpected.ok, false);
    assert.ok(unexpected.notes.some((n) => n.startsWith("fact_corrects_mismatch")));

    const wCorr = write({
      statement: user,
      corrects_fact_ids: ["fact_old"],
      provenance: [baseProv(0, "correct the earlier runway estimate", "I correct the earlier runway estimate")],
    });
    const declaredOk = assertExpectedRealityFactWrites({
      before: [],
      after: [
        fact({
          fact_id: "f1",
          statement: user,
          corrects_fact_ids: ["fact_old"],
        }),
      ],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [wCorr],
      interpretation_writes: interpretationAuditFromProposedWrites([wCorr]),
      extracted_items: [item],
      allowed_certainties: ["explicit", "estimated"],
      expected_corrects_fact_ids: ["fact_old"],
    });
    assert.equal(declaredOk.ok, true, declaredOk.notes.join("; "));

    const missingId = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user, corrects_fact_ids: [] })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [wCorr],
      interpretation_writes: interpretationAuditFromProposedWrites([wCorr]),
      extracted_items: [item],
      allowed_certainties: ["explicit", "estimated"],
      expected_corrects_fact_ids: ["fact_old"],
    });
    assert.equal(missingId.ok, false);

    const extraId = assertExpectedRealityFactWrites({
      before: [],
      after: [
        fact({
          fact_id: "f1",
          statement: user,
          corrects_fact_ids: ["fact_old", "fact_other"],
        }),
      ],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [wCorr],
      interpretation_writes: interpretationAuditFromProposedWrites([wCorr]),
      extracted_items: [item],
      allowed_certainties: ["explicit", "estimated"],
      expected_corrects_fact_ids: ["fact_old"],
    });
    assert.equal(extraId.ok, false);
  });

  await check("R2 financial category: coste/budget seed maps; wrong category/rigidity fail", () => {
    // Mirrors production constraintCategoryFor(/cost|budget/i) → financial.
    const cstStmt =
      "Quizá necesito al menos unos seis meses de pista por el coste financiero.";
    const goodCst = constraintCore({
      constraint_id: "c1",
      statement: cstStmt,
      status: "unverified",
      verification_level: "user_asserted",
      source_turn_id: "src",
      user_confirmed: false,
      related_dir_ids: ["DIR-STATUS-QUO"],
      category: "financial",
      rigidity: "hard",
      source_stage: "collecting",
    });
    const companion = fact({
      fact_id: "f1",
      statement: cstStmt,
      source_turn_id: "src",
    });
    const base = {
      before_facts: [] as ReturnType<typeof fact>[],
      after_facts: [companion],
      before_constraints: [] as ReturnType<typeof constraintCore>[],
      expected_source_turn_id: "src",
      expected_statement: cstStmt,
      expected_fact_role: "status_quo",
      expected_related_dir_id: "DIR-STATUS-QUO",
      expected_verification_level: "user_asserted",
      expected_user_confirmed: false,
      expected_constraint_status: "unverified",
      expected_constraint_category: "financial",
      expected_constraint_rigidity: "hard",
      expected_constraint_source_stage: "collecting",
      expected_companion_status: "unverified",
      expected_companion_user_confirmed: false,
      expected_companion_source_stage: "collecting",
    };
    assert.equal(
      assertConfirmConstraintWrites({
        ...base,
        after_constraints: [goodCst],
      }).ok,
      true,
    );
    assert.equal(
      assertConfirmConstraintWrites({
        ...base,
        after_constraints: [
          constraintCore({ ...goodCst, category: "responsibility" }),
        ],
      }).ok,
      false,
    );
    assert.equal(
      assertConfirmConstraintWrites({
        ...base,
        after_constraints: [constraintCore({ ...goodCst, rigidity: "soft" })],
      }).ok,
      false,
    );

    // English recognized phrase offline (budget + cost).
    const enStmt = "Maybe I need about six months of runway for the budget cost.";
    assert.equal(
      assertConfirmConstraintWrites({
        ...base,
        after_facts: [
          fact({ fact_id: "f1", statement: enStmt, source_turn_id: "src" }),
        ],
        after_constraints: [
          constraintCore({
            ...goodCst,
            statement: enStmt,
            category: "financial",
            rigidity: "hard",
          }),
        ],
        expected_statement: enStmt,
      }).ok,
      true,
    );
  });

  await check("live/docs wire FU8 surfaces; Live E2E not a Code Closure prerequisite", () => {
    const live = readFileSync(
      join(process.cwd(), "scripts/test-di21-h-h5-r4-multilingual-live-e2e.ts"),
      "utf8",
    );
    const integrity = readFileSync(
      join(process.cwd(), "scripts/h5-r4-live/harness-integrity.ts"),
      "utf8",
    );
    const statusDoc = readFileSync(
      join(
        process.cwd(),
        "docs/eastern-os/decision-intake-2.1/DI21-H-H5-R4-MULTILINGUAL-LIVE-E2E.md",
      ),
      "utf8",
    );
    const fu9 = readFileSync(
      join(
        process.cwd(),
        "scripts/test-di21-h-h5-r4-fu9-audit-negatives-financial-offline.ts",
      ),
      "utf8",
    );
    assert.match(live, /expected_corrects_fact_ids:\s*\[\]/);
    assert.match(live, /expected_write_kinds:\s*\["reality_fact"\]/);
    assert.match(live, /coste financiero/);
    assert.match(live, /expected_constraint_category:\s*"financial"/);
    assert.match(integrity, /proposed_write_duplicate_group/);
    assert.match(integrity, /unexpected_proposed_write_kind/);
    assert.match(integrity, /fact_corrects_mismatch/);
    assert.match(integrity, /productionProposedWriteGroupKey/);
    assert.match(statusDoc, /Code Closure/);
    assert.match(statusDoc, /NOT RUN/);
    // FU9 extends audit isolation + pending-bind Primary metadata path.
    assert.match(fu9, /answerEventFromPendingBind/);
    assert.match(fu9, /preserves Primary constraint metadata/);
    assert.match(fu9, /interpretation_locator_source_turn_mismatch/);
    assert.match(fu9, /interpretation_corrects_mismatch/);
    assert.match(fu9, /unexpected_interpretation_write_kind/);
  });

  console.log(
    `\nH5-R4-FU8 offline final code closure: ${passed} passed, ${failed} failed\n`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
