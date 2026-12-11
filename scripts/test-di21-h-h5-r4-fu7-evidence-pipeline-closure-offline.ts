/**
 * DI21-H H5-R4-FU7 — R3 Evidence Pipeline and Full Write-State Closure (offline).
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r4-fu7-evidence-pipeline-closure-offline.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertConfirmConstraintWrites,
  assertExpectedRealityFactWrites,
  assertPendingExplicitFactWrites,
  constraintCore,
  H5R4_MAX_EXTRACTED_ITEMS,
  interpretationAuditFromProposedWrites,
  normalizeExtractedItemsForAssert,
  realityFactCore,
  summarizeExtractedItem,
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
  });
}

function write(partial: {
  statement: string;
  role?: string;
  dir?: string;
  vl?: string;
  status?: string;
  provenance: ProposedWriteCore["provenance"];
}): ProposedWriteCore {
  return {
    kind: "reality_fact",
    statement: partial.statement,
    status: partial.status ?? "unverified",
    verification_level: partial.vl ?? "user_asserted",
    fact_roles: [partial.role ?? "status_quo"],
    related_dir_ids: [partial.dir ?? "DIR-STATUS-QUO"],
    corrects_fact_ids: [],
    provenance: partial.provenance,
  };
}

async function main() {
  console.log(
    "\n=== DI21-H H5-R4-FU7 Evidence Pipeline / Write-State Closure (offline) ===\n",
  );

  await check("summarizeExtractedItem idempotent: text_preview survives re-normalize", () => {
    const raw = {
      text: "core team stayed stable for six months",
      source_quote: "Their core team stayed stable for six months",
      semantic_kind: "reality_fact",
      certainty: "explicit",
      role_code_hint: "DIR-STATUS-QUO:status_quo",
    };
    const once = summarizeExtractedItem(raw, { extracted_index: 3 });
    assert.ok(once);
    assert.equal(once!.extracted_index, 3);
    assert.equal(once!.text_preview, "core team stayed stable for six months");
    assert.equal(once!.certainty, "explicit");
    assert.equal(once!.source_turn_id_presence, "absent");
    assert.equal("source_turn_id" in once!, false);

    const twice = summarizeExtractedItem(once);
    assert.ok(twice);
    assert.equal(twice!.text_preview, once!.text_preview);
    assert.equal(twice!.source_quote, once!.source_quote);
    assert.equal(twice!.certainty, once!.certainty);
    assert.equal(twice!.extracted_index, 3);
    assert.equal(twice!.source_turn_id_presence, "absent");

    const normalized = normalizeExtractedItemsForAssert([once]);
    assert.equal(normalized[0]!.index, 3);
    assert.equal(normalized[0]!.text, "core team stayed stable for six months");
    assert.ok(normalized[0]!.text.length > 0);
  });

  await check("empty item does not renumber later extracted_index", () => {
    const items = [
      null,
      {
        text: "second item keeps index 1",
        source_quote: "second item keeps index 1",
        semantic_kind: "reality_fact",
        certainty: "explicit",
      },
    ];
    const summarized = items.map((it, i) =>
      summarizeExtractedItem(it, { extracted_index: i }),
    );
    assert.equal(summarized[0], null);
    assert.equal(summarized[1]!.extracted_index, 1);
    const kept = summarized.filter((x): x is NonNullable<typeof x> => x != null);
    const normalized = normalizeExtractedItemsForAssert(kept);
    assert.equal(normalized[0]!.index, 1);
  });

  await check("evidence incomplete when count exceeds saved cap", () => {
    assert.equal(H5R4_MAX_EXTRACTED_ITEMS, 8);
    const user = "item0 and more";
    const w = write({
      statement: user,
      provenance: [
        {
          source_turn_id: "t1",
          statement_basis: "raw_user_statement",
          extracted_index: 0,
          extracted_text: "item0",
          source_quote: "item0",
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
          text: "item0",
          source_quote: "item0",
          semantic_kind: "reality_fact",
          certainty: "explicit",
          source_turn_id_presence: "absent",
        },
      ],
      allowed_certainties: ["explicit", "estimated"],
      extracted_evidence_incomplete: true,
    });
    assert.equal(result.ok, false);
    assert.ok(result.notes.includes("extracted_evidence_incomplete"));
  });

  await check("R3: merged group + full audit content PASS; audit missing FAIL", () => {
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
      proposed_writes: [w],
      interpretation_writes: interpretationAuditFromProposedWrites([w]),
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
      authorized_fact_roles: ["status_quo"],
      authorized_dir_ids: ["DIR-STATUS-QUO"],
    });
    assert.equal(ok.ok, true, ok.notes.join("; "));

    const missingAudit = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [w],
      interpretation_writes: null,
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(missingAudit.ok, false);
    assert.ok(missingAudit.notes.includes("interpretation_writes_missing"));

    const emptyAudit = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [w],
      interpretation_writes: [],
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(emptyAudit.ok, false);
    assert.ok(emptyAudit.notes.includes("interpretation_writes_empty"));

    const badLocatorAudit = interpretationAuditFromProposedWrites([w]);
    badLocatorAudit[0]!.locators[0] = {
      ...badLocatorAudit[0]!.locators[0]!,
      extracted_text: "WRONG TEXT",
    };
    const locatorMismatch = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [w],
      interpretation_writes: badLocatorAudit,
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(locatorMismatch.ok, false);
    assert.ok(
      locatorMismatch.notes.some((n) =>
        n.startsWith("interpretation_locator_content_mismatch"),
      ),
    );

    const badStatusAudit = interpretationAuditFromProposedWrites([w]);
    badStatusAudit[0]!.status = "confirmed";
    const statusMismatch = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [w],
      interpretation_writes: badStatusAudit,
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(statusMismatch.ok, false);
  });

  await check("R3: two groups / empty roles / bad persisted status FAIL correctly", () => {
    const user = "Stable team; other option is on the table.";
    const w1 = write({
      statement: user,
      role: "status_quo",
      dir: "DIR-STATUS-QUO",
      provenance: [
        {
          source_turn_id: "t1",
          statement_basis: "raw_user_statement",
          extracted_index: 0,
          extracted_text: "Stable team",
          source_quote: "Stable team",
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
          extracted_text: "other option is on the table",
          source_quote: "other option is on the table",
        },
      ],
    });
    const items = [
      {
        index: 0,
        text: "Stable team",
        source_quote: "Stable team",
        semantic_kind: "reality_fact",
        certainty: "explicit" as const,
        source_turn_id_presence: "absent" as const,
      },
      {
        index: 1,
        text: "other option is on the table",
        source_quote: "other option is on the table",
        semantic_kind: "reality_fact",
        certainty: "explicit" as const,
        source_turn_id_presence: "absent" as const,
      },
    ];
    const twoOk = assertExpectedRealityFactWrites({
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
      extracted_items: items,
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(twoOk.ok, true, twoOk.notes.join("; "));

    const emptyRoles: ProposedWriteCore = {
      ...w1,
      fact_roles: [],
    };
    const emptyRolesFail = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [emptyRoles],
      interpretation_writes: interpretationAuditFromProposedWrites([emptyRoles]),
      extracted_items: [items[0]!],
      allowed_certainties: ["explicit", "estimated"],
      authorized_fact_roles: ["status_quo"],
      authorized_dir_ids: ["DIR-STATUS-QUO"],
    });
    assert.equal(emptyRolesFail.ok, false);
    assert.ok(
      emptyRolesFail.notes.some((n) => n.startsWith("proposed_write_empty_roles")),
    );

    const badPersist = assertExpectedRealityFactWrites({
      before: [],
      after: [
        fact({
          fact_id: "f1",
          statement: user,
          status: "confirmed",
          user_confirmed: true,
        }),
      ],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [w1],
      interpretation_writes: interpretationAuditFromProposedWrites([w1]),
      extracted_items: [items[0]!],
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(badPersist.ok, false);

    const nullIndexWrite = write({
      statement: user,
      provenance: [
        {
          source_turn_id: "t1",
          statement_basis: "raw_user_statement",
          extracted_index: null,
          extracted_text: "Stable team",
          source_quote: "Stable team",
        },
      ],
    });
    const nullIndexFail = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [nullIndexWrite],
      interpretation_writes: interpretationAuditFromProposedWrites([nullIndexWrite]),
      extracted_items: [items[0]!],
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(nullIndexFail.ok, false);
  });

  await check("R2 helpers reject wrong status/user_confirmed/source_stage/category/dirs", () => {
    const stmt = "The probation ends in March — that is definite.";
    const good = fact({ fact_id: "f1", statement: stmt, source_turn_id: "src" });
    assert.equal(
      assertPendingExplicitFactWrites({
        before: [],
        after: [good],
        expected_source_turn_id: "src",
        expected_statement: stmt,
        expected_fact_role: "status_quo",
        expected_related_dir_id: "DIR-STATUS-QUO",
        expected_verification_level: "user_asserted",
        expected_status: "unverified",
        expected_user_confirmed: false,
        expected_source_stage: "collecting",
      }).ok,
      true,
    );

    for (const bad of [
      fact({
        fact_id: "f1",
        statement: stmt,
        source_turn_id: "src",
        status: "confirmed",
      }),
      fact({
        fact_id: "f1",
        statement: stmt,
        source_turn_id: "src",
        user_confirmed: true,
      }),
      fact({
        fact_id: "f1",
        statement: stmt,
        source_turn_id: "src",
        source_stage: "opening",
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
          expected_status: "unverified",
          expected_user_confirmed: false,
          expected_source_stage: "collecting",
        }).ok,
        false,
      );
    }

    const cstStmt = "Quizá necesito al menos unos seis meses de pista.";
    const okBase = {
      before_facts: [] as ReturnType<typeof fact>[],
      after_facts: [
        fact({ fact_id: "f1", statement: cstStmt, source_turn_id: "src" }),
      ],
      before_constraints: [] as ReturnType<typeof constraintCore>[],
      expected_source_turn_id: "src",
      expected_statement: cstStmt,
      expected_fact_role: "status_quo",
      expected_related_dir_id: "DIR-STATUS-QUO",
      expected_verification_level: "user_asserted",
      expected_user_confirmed: false,
      expected_constraint_status: "unverified",
      expected_constraint_category: "responsibility",
      expected_constraint_rigidity: "hard",
      expected_constraint_source_stage: "collecting",
      expected_companion_status: "unverified",
      expected_companion_user_confirmed: false,
      expected_companion_source_stage: "collecting",
    };

    const goodCst = constraintCore({
      constraint_id: "c1",
      statement: cstStmt,
      status: "unverified",
      verification_level: "user_asserted",
      source_turn_id: "src",
      user_confirmed: false,
      related_dir_ids: ["DIR-STATUS-QUO"],
      category: "responsibility",
      rigidity: "hard",
      source_stage: "collecting",
    });
    assert.equal(
      assertConfirmConstraintWrites({
        ...okBase,
        after_constraints: [goodCst],
      }).ok,
      true,
    );

    const negatives: Array<ReturnType<typeof constraintCore>> = [
      constraintCore({
        ...goodCst,
        status: "confirmed",
      }),
      constraintCore({
        ...goodCst,
        related_dir_ids: ["DIR-STATUS-QUO", "DIR-OPT-ON-TABLE"],
      }),
      constraintCore({
        ...goodCst,
        category: "financial",
      }),
      constraintCore({
        ...goodCst,
        rigidity: "soft",
      }),
    ];
    for (const badCst of negatives) {
      assert.equal(
        assertConfirmConstraintWrites({
          ...okBase,
          after_constraints: [badCst],
        }).ok,
        false,
      );
    }

    assert.equal(
      assertConfirmConstraintWrites({
        ...okBase,
        after_facts: [
          fact({
            fact_id: "f1",
            statement: cstStmt,
            source_turn_id: "src",
            status: "confirmed",
          }),
        ],
        after_constraints: [goodCst],
      }).ok,
      false,
    );
    assert.equal(
      assertConfirmConstraintWrites({
        ...okBase,
        after_facts: [
          fact({
            fact_id: "f1",
            statement: cstStmt,
            source_turn_id: "src",
            user_confirmed: true,
          }),
        ],
        after_constraints: [goodCst],
      }).ok,
      false,
    );
    assert.equal(
      assertConfirmConstraintWrites({
        ...okBase,
        after_facts: [
          fact({
            fact_id: "f1",
            statement: cstStmt,
            source_turn_id: "src",
            source_stage: "opening",
          }),
        ],
        after_constraints: [goodCst],
      }).ok,
      false,
    );
    assert.equal(
      assertConfirmConstraintWrites({
        ...okBase,
        after_constraints: [
          goodCst,
          constraintCore({
            ...goodCst,
            constraint_id: "c2",
          }),
        ],
      }).ok,
      false,
    );
  });

  await check("normalized Observer items match locators in assertExpectedRealityFactWrites", () => {
    const user = "Their core team stayed stable for six months";
    const rawItems = [
      {
        text: "core team stayed stable for six months",
        source_quote: "Their core team stayed stable for six months",
        semantic_kind: "reality_fact",
        certainty: "explicit",
      },
    ];
    const summarized = rawItems.map((it, i) =>
      summarizeExtractedItem(it, { extracted_index: i }),
    );
    const forAssert = normalizeExtractedItemsForAssert(summarized);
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
      ],
    });
    const result = assertExpectedRealityFactWrites({
      before: [],
      after: [fact({ fact_id: "f1", statement: user })],
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [w],
      interpretation_writes: interpretationAuditFromProposedWrites([w]),
      extracted_items: forAssert,
      allowed_certainties: ["explicit", "estimated"],
    });
    assert.equal(result.ok, true, result.notes.join("; "));
  });

  await check("live source wires FU7 surfaces", () => {
    const live = readFileSync(
      join(process.cwd(), "scripts/test-di21-h-h5-r4-multilingual-live-e2e.ts"),
      "utf8",
    );
    const integrity = readFileSync(
      join(process.cwd(), "scripts/h5-r4-live/harness-integrity.ts"),
      "utf8",
    );
    assert.match(live, /normalizeExtractedItemsForAssert/);
    assert.match(live, /extracted_items_evidence_incomplete/);
    assert.match(live, /require_interpretation_audit:\s*true/);
    assert.match(live, /expected_constraint_category/);
    assert.match(live, /expected_fact_status:\s*"unverified"/);
    assert.match(integrity, /interpretation_writes_missing/);
    assert.match(integrity, /interpretation_locator_content_mismatch/);
    assert.match(integrity, /proposed_write_empty_roles/);
    assert.match(integrity, /explicit_bad_status/);
    assert.match(integrity, /confirm_constraint_bad_category/);
    assert.match(integrity, /normalizeExtractedItemsForAssert/);
  });

  console.log(
    `\nH5-R4-FU7 offline evidence pipeline closure: ${passed} passed, ${failed} failed\n`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
