/**
 * DI21-H H5-R4-FU9 — Audit negative coverage + deterministic financial mapping.
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r4-fu9-audit-negatives-financial-offline.ts
 *
 * Offline only — no model / network / Live harness.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import { answerEventFromPendingBind } from "../lib/poju/decision-intake/pending-answer-resolution";
import type {
  PendingAnswerResolution,
  UnderstandingState,
  UnresolvedAnswerItem,
} from "../lib/poju/decision-intake/types";
import type { DecisionContext } from "../lib/poju/decision-context/types";
import type { POJUSessionState } from "../lib/poju/types";
import {
  assertConfirmConstraintWrites,
  assertExpectedRealityFactWrites,
  constraintCore,
  H5R4_STATUS_QUO_DIR,
  H5R4_STATUS_QUO_FACT_ROLE,
  H5R4_STATUS_QUO_ROLE,
  interpretationAuditFromProposedWrites,
  realityFactCore,
  type InterpretationWriteCore,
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

const NOW = "2026-12-11T03:00:00.000Z";
const CODE_A = H5R4_STATUS_QUO_ROLE;

function fact(partial: {
  fact_id: string;
  statement: string;
  corrects_fact_ids?: string[];
}) {
  return realityFactCore({
    fact_id: partial.fact_id,
    statement: partial.statement,
    status: "unverified",
    verification_level: "user_asserted",
    source_turn_id: "t1",
    source_stage: "collecting",
    user_confirmed: false,
    fact_roles: ["status_quo"],
    related_dir_ids: ["DIR-STATUS-QUO"],
    corrects_fact_ids: partial.corrects_fact_ids ?? [],
  });
}

function write(partial: {
  statement: string;
  corrects_fact_ids?: string[];
  provenance: ProposedWriteCore["provenance"];
}): ProposedWriteCore {
  return {
    kind: "reality_fact",
    statement: partial.statement,
    status: "unverified",
    verification_level: "user_asserted",
    fact_roles: ["status_quo"],
    related_dir_ids: ["DIR-STATUS-QUO"],
    corrects_fact_ids: partial.corrects_fact_ids ?? [],
    provenance: partial.provenance,
  };
}

const loc = (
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

function baseline() {
  const user = "Stable team remains.";
  const w = write({
    statement: user,
    provenance: [loc(0, "Stable team remains", "Stable team remains")],
  });
  const item = {
    index: 0,
    text: "Stable team remains",
    source_quote: "Stable team remains",
    semantic_kind: "reality_fact",
    certainty: "explicit" as const,
    source_turn_id_presence: "absent" as const,
  };
  const audit = interpretationAuditFromProposedWrites([w]);
  return {
    user,
    w,
    item,
    audit,
    after: [fact({ fact_id: "f1", statement: user })],
  };
}

function runAssert(
  patch: {
    proposed_writes?: ProposedWriteCore[];
    interpretation_writes?: InterpretationWriteCore[] | null;
    after?: ReturnType<typeof fact>[];
    expected_corrects_fact_ids?: string[];
  },
) {
  const b = baseline();
  return assertExpectedRealityFactWrites({
    before: [],
    after: patch.after ?? b.after,
    expected_source_turn_id: "t1",
    user_statement: b.user,
    proposed_writes: patch.proposed_writes ?? [b.w],
    interpretation_writes:
      patch.interpretation_writes === undefined
        ? b.audit
        : patch.interpretation_writes,
    extracted_items: [b.item],
    allowed_certainties: ["explicit", "estimated"],
    authorized_fact_roles: ["status_quo"],
    authorized_dir_ids: ["DIR-STATUS-QUO"],
    expected_write_kinds: ["reality_fact"],
    expected_corrects_fact_ids: patch.expected_corrects_fact_ids ?? [],
  });
}

function expectFail(result: { ok: boolean; notes: string[] }, reasonPrefix: string) {
  assert.equal(result.ok, false, `expected fail (${reasonPrefix}): ${result.notes.join("; ")}`);
  assert.ok(
    result.notes.some((n) => n.startsWith(reasonPrefix) || n.includes(reasonPrefix)),
    `missing note ${reasonPrefix}; got: ${result.notes.join("; ")}`,
  );
}

function dirRow(
  dir_id: string,
  roles: string[],
): DecisionContext["dirs"][number] {
  return {
    dir_id,
    need: `need:${dir_id}`,
    why: `why:${dir_id}`,
    required_fact_roles: roles,
    current_state: "unknown",
    partial_satisfaction: false,
    agenda_item_ids: [],
    id_lifecycle: "active",
    may_affect_p5_ranking: true,
  };
}

function draftDc(): DecisionContext {
  return {
    context_id: "c_fu9",
    version: 1,
    status: "draft",
    definition: {
      concrete_event: "Job fork",
      stakes: "Income",
      desired_outcome: null,
      decision_question: "要不要离职去创业？",
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
    reality_facts: [],
    constraints: [],
    hypotheses: [],
    dirs: [
      dirRow("DIR-STATUS-QUO", ["status_quo"]),
      dirRow("DIR-OPT-ON-TABLE", ["option"]),
    ],
    conflicts: [],
    content_hash: null,
    created_at: NOW,
    updated_at: NOW,
  };
}

function sessionForPendingBind(): POJUSessionState {
  const rebuilt = ensureDecisionBlueprint(
    {
      session_id: "s_fu9",
      device_id: "dev_fu9",
      original_question: "decision?",
      messages: [],
      context_collected: {},
      has_profile: true,
      profile_skipped: false,
      actions: [],
      main_delivery_done: false,
      main_delivery: null,
      tokens_used: 0,
      decision_context: draftDc(),
      decision_blueprint: null,
      decision_understanding: null,
      adaptive_ask_plan: null,
      pending_intake_control: null,
      pending_answer_resolution: null,
      blueprint_change_log: [],
    } as POJUSessionState,
    {
      now: NOW,
      recompute_scope: true,
      confirmed_topic_codes: ["career"],
    },
  );
  const bp = rebuilt.blueprint;
  const understanding: UnderstandingState = {
    understanding_id: "u_fu9",
    session_id: "s_fu9",
    context_id: bp.context_id,
    context_version: rebuilt.session.decision_context!.version,
    blueprint_version: bp.blueprint_version,
    built_at: NOW,
    current_understanding: {
      summary: "fu9",
      decision_question: bp.decision_question,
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
      session_asked_count: 3,
      review_cycle: 0,
      cycle_base_asked: 0,
      remaining_hard_budget: 12,
      depth_by_dir: {},
    },
    last_answer_event_id: null,
    last_sent_question: {
      plan_id: "plan_fu9",
      direction_id: "DIR-STATUS-QUO",
      ddr_ids: [],
      dir_ids: [H5R4_STATUS_QUO_DIR],
      fact_role_codes: [CODE_A],
      question_text: "What is the runway constraint?",
      asked_at: NOW,
    },
    investigation_path: undefined,
  };
  return {
    ...rebuilt.session,
    decision_understanding: understanding,
    adaptive_ask_plan: null,
  };
}

async function main() {
  console.log(
    "\n=== DI21-H H5-R4-FU9 Audit Negatives + Deterministic Financial Mapping ===\n",
  );

  await check("baseline audit PASS", () => {
    const ok = runAssert({});
    assert.equal(ok.ok, true, ok.notes.join("; "));
  });

  await check("audit-only unexpected write kind FAIL", () => {
    const b = baseline();
    const audit = [
      ...b.audit,
      {
        kind: "constraint",
        status: "unverified",
        verification_level: "user_asserted",
        fact_role: "status_quo",
        dir_id: "DIR-STATUS-QUO",
        corrects_fact_ids: [],
        locators: [loc(0, "Stable team remains", "Stable team remains")],
      },
    ];
    expectFail(
      runAssert({ interpretation_writes: audit }),
      "unexpected_interpretation_write_kind:constraint",
    );
  });

  await check("extra audit group FAIL", () => {
    const b = baseline();
    const audit = [
      ...b.audit,
      {
        kind: "reality_fact",
        status: "unverified",
        verification_level: "user_asserted",
        fact_role: "option",
        dir_id: "DIR-OPT-ON-TABLE",
        corrects_fact_ids: [],
        locators: [loc(0, "Stable team remains", "Stable team remains")],
      },
    ];
    expectFail(
      runAssert({ interpretation_writes: audit }),
      "interpretation_write_extra_group",
    );
  });

  await check("duplicate audit group FAIL", () => {
    const b = baseline();
    expectFail(
      runAssert({ interpretation_writes: [b.audit[0]!, { ...b.audit[0]! }] }),
      "interpretation_write_extra_group",
    );
  });

  await check("missing audit group FAIL", () => {
    expectFail(runAssert({ interpretation_writes: [] }), "interpretation_writes_empty");
  });

  await check("audit status mismatch FAIL", () => {
    const b = baseline();
    const audit = [{ ...b.audit[0]!, status: "confirmed" }];
    expectFail(
      runAssert({ interpretation_writes: audit }),
      "interpretation_status_mismatch",
    );
  });

  await check("audit verification-level mismatch FAIL", () => {
    const b = baseline();
    const audit = [{ ...b.audit[0]!, verification_level: "user_estimate" }];
    expectFail(
      runAssert({ interpretation_writes: audit }),
      "interpretation_vl_mismatch",
    );
  });

  await check("audit corrects_fact_ids mismatch / missing / extra FAIL; exact PASS", () => {
    const user = "I correct the earlier runway estimate.";
    const w = write({
      statement: user,
      corrects_fact_ids: ["fact_old"],
      provenance: [
        loc(0, "correct the earlier runway estimate", "I correct the earlier runway estimate"),
      ],
    });
    const item = {
      index: 0,
      text: "correct the earlier runway estimate",
      source_quote: "I correct the earlier runway estimate",
      semantic_kind: "reality_fact",
      certainty: "explicit" as const,
      source_turn_id_presence: "absent" as const,
    };
    const after = [
      fact({
        fact_id: "f1",
        statement: user,
        corrects_fact_ids: ["fact_old"],
      }),
    ];
    const auditOk = interpretationAuditFromProposedWrites([w]);
    const pass = assertExpectedRealityFactWrites({
      before: [],
      after,
      expected_source_turn_id: "t1",
      user_statement: user,
      proposed_writes: [w],
      interpretation_writes: auditOk,
      extracted_items: [item],
      allowed_certainties: ["explicit", "estimated"],
      expected_corrects_fact_ids: ["fact_old"],
    });
    assert.equal(pass.ok, true, pass.notes.join("; "));

    const wrong = interpretationAuditFromProposedWrites([w]);
    wrong[0]!.corrects_fact_ids = ["fact_other"];
    expectFail(
      assertExpectedRealityFactWrites({
        before: [],
        after,
        expected_source_turn_id: "t1",
        user_statement: user,
        proposed_writes: [w],
        interpretation_writes: wrong,
        extracted_items: [item],
        allowed_certainties: ["explicit", "estimated"],
        expected_corrects_fact_ids: ["fact_old"],
      }),
      "interpretation_corrects_mismatch",
    );

    const missing = interpretationAuditFromProposedWrites([w]);
    missing[0]!.corrects_fact_ids = [];
    expectFail(
      assertExpectedRealityFactWrites({
        before: [],
        after,
        expected_source_turn_id: "t1",
        user_statement: user,
        proposed_writes: [w],
        interpretation_writes: missing,
        extracted_items: [item],
        allowed_certainties: ["explicit", "estimated"],
        expected_corrects_fact_ids: ["fact_old"],
      }),
      "interpretation_corrects_mismatch",
    );

    const extra = interpretationAuditFromProposedWrites([w]);
    extra[0]!.corrects_fact_ids = ["fact_old", "fact_extra"];
    expectFail(
      assertExpectedRealityFactWrites({
        before: [],
        after,
        expected_source_turn_id: "t1",
        user_statement: user,
        proposed_writes: [w],
        interpretation_writes: extra,
        extracted_items: [item],
        allowed_certainties: ["explicit", "estimated"],
        expected_corrects_fact_ids: ["fact_old"],
      }),
      "interpretation_corrects_mismatch",
    );
  });

  await check("audit locator missing/extra/duplicate FAIL", () => {
    const b = baseline();
    const missing = [{ ...b.audit[0]!, locators: [] }];
    expectFail(
      runAssert({ interpretation_writes: missing }),
      "interpretation_locator_missing",
    );

    const extra = [
      {
        ...b.audit[0]!,
        locators: [
          loc(0, "Stable team remains", "Stable team remains"),
          loc(1, "extra locator text", "Stable team remains"),
        ],
      },
    ];
    expectFail(
      runAssert({ interpretation_writes: extra }),
      "interpretation_locator_extra",
    );

    const dup = [
      {
        ...b.audit[0]!,
        locators: [
          loc(0, "Stable team remains", "Stable team remains"),
          loc(0, "Stable team remains", "Stable team remains"),
        ],
      },
    ];
    expectFail(
      runAssert({ interpretation_writes: dup }),
      "interpretation_locator_duplicated",
    );
  });

  await check("audit locator field mismatches FAIL (turn/basis/index/text/quote)", () => {
    const b = baseline();
    const fields: Array<{
      patch: Partial<ProposedWriteCore["provenance"][number]>;
      prefix: string;
    }> = [
      { patch: { source_turn_id: "wrong_turn" }, prefix: "interpretation_locator_source_turn_mismatch" },
      {
        patch: { statement_basis: "model_paraphrase" },
        prefix: "interpretation_locator_statement_basis_mismatch",
      },
      { patch: { extracted_index: 9 }, prefix: "interpretation_locator_extra" },
      {
        patch: { extracted_text: "WRONG TEXT" },
        prefix: "interpretation_locator_extracted_text_mismatch",
      },
      {
        patch: { source_quote: "WRONG QUOTE" },
        prefix: "interpretation_locator_source_quote_mismatch",
      },
    ];
    for (const { patch, prefix } of fields) {
      const audit = [
        {
          ...b.audit[0]!,
          locators: [{ ...b.audit[0]!.locators[0]!, ...patch }],
        },
      ];
      // extracted_index=9 also triggers missing peer index 0
      const result = runAssert({ interpretation_writes: audit });
      expectFail(result, prefix);
    }
  });

  await check(
    "answerEventFromPendingBind preserves Primary constraint metadata (not coste regex)",
    () => {
      // Statement contains "coste" (old regex → financial). Primary stored exit_cost+soft.
      const sourceStatement =
        "Quizá necesito al menos unos seis meses de pista por el coste financiero.";
      const item: UnresolvedAnswerItem = {
        item_id: "src_fu9#0",
        source_turn_id: "src_fu9",
        text: sourceStatement,
        semantic_kind: "constraint",
        certainty: "estimated",
        reason: "estimated_constraint_not_persistable",
        sent_question_id: "plan_fu9",
        authorized_role_codes: [CODE_A],
        authorized_dir_ids: [H5R4_STATUS_QUO_DIR],
        source_statement: sourceStatement,
        source_quote: sourceStatement,
        attempts: 0,
        constraint_category: "exit_cost",
        rigidity: "soft",
      };
      const pending: PendingAnswerResolution = {
        status: "pending",
        source_turn_id: item.source_turn_id,
        original_statement: sourceStatement,
        original_classification: "estimate",
        unresolved_items: [item],
        rejected_items: [],
        authorized_role_codes: [CODE_A],
        authorized_dir_ids: [H5R4_STATUS_QUO_DIR],
        sent_question_id: "plan_fu9",
        clarification_plan: null,
        clarification_plan_id: null,
        resolving_item_id: item.item_id,
        source_turn_ids: [item.source_turn_id],
      };
      const session = sessionForPendingBind();
      const event = answerEventFromPendingBind({
        session,
        pending,
        item,
        choice: {
          type: "constraint_confirm",
          confirmed: true,
          still_uncertain: false,
        },
      });
      const constraints = event.proposed_writes.filter((w) => w.kind === "constraint");
      const facts = event.proposed_writes.filter((w) => w.kind === "reality_fact");
      assert.equal(constraints.length, 1, event.notes.join("; "));
      assert.equal(facts.length, 1, "companion reality_fact required");
      const c = constraints[0]!;
      assert.equal(c.constraint_category, "exit_cost", "must not reclassify via coste");
      assert.equal(c.rigidity, "soft", "must not force hard");
      assert.equal(c.statement, sourceStatement);
      assert.equal(c.status, "unverified");
      assert.equal(c.verification_level, "user_asserted");
      assert.deepEqual(c.related_dir_ids, [H5R4_STATUS_QUO_DIR]);
      assert.deepEqual(c.fact_roles, [H5R4_STATUS_QUO_FACT_ROLE]);
      assert.equal(facts[0]!.statement, sourceStatement);
      assert.equal(facts[0]!.verification_level, "user_asserted");

      // English "budget cost" + Primary financial+hard preserved.
      const enStmt =
        "Maybe I need about six months of runway for the budget cost.";
      const enItem: UnresolvedAnswerItem = {
        ...item,
        item_id: "src_fu9_en#0",
        source_turn_id: "src_fu9_en",
        text: enStmt,
        source_statement: enStmt,
        source_quote: enStmt,
        constraint_category: "financial",
        rigidity: "hard",
      };
      const enPending: PendingAnswerResolution = {
        ...pending,
        source_turn_id: enItem.source_turn_id,
        original_statement: enStmt,
        unresolved_items: [enItem],
        resolving_item_id: enItem.item_id,
        source_turn_ids: [enItem.source_turn_id],
      };
      const enEvent = answerEventFromPendingBind({
        session,
        pending: enPending,
        item: enItem,
        choice: {
          type: "constraint_confirm",
          confirmed: true,
          still_uncertain: false,
        },
      });
      const enCst = enEvent.proposed_writes.find((w) => w.kind === "constraint");
      assert.ok(enCst);
      assert.equal(enCst!.constraint_category, "financial");
      assert.equal(enCst!.rigidity, "hard");

      // Legacy pending missing metadata → fail closed (no responsibility/hard).
      const legacyItem: UnresolvedAnswerItem = {
        ...item,
        item_id: "src_fu9_legacy#0",
        source_turn_id: "src_fu9_legacy",
        constraint_category: null,
        rigidity: null,
      };
      const legacyEvent = answerEventFromPendingBind({
        session,
        pending: {
          ...pending,
          source_turn_id: legacyItem.source_turn_id,
          unresolved_items: [legacyItem],
          resolving_item_id: legacyItem.item_id,
          source_turn_ids: [legacyItem.source_turn_id],
        },
        item: legacyItem,
        choice: {
          type: "constraint_confirm",
          confirmed: true,
          still_uncertain: false,
        },
      });
      assert.equal(
        legacyEvent.proposed_writes.filter((w) => w.kind === "constraint").length,
        0,
      );
      assert.ok(
        legacyEvent.unresolved_items.some(
          (u) => u.reason === "invalid_constraint_metadata",
        ),
      );
    },
  );

  await check("assertConfirmConstraintWrites still rejects wrong category/rigidity/state", () => {
    const cstStmt =
      "Quizá necesito al menos unos seis meses de pista por el coste financiero.";
    const good = constraintCore({
      constraint_id: "c1",
      statement: cstStmt,
      status: "unverified",
      verification_level: "user_asserted",
      source_turn_id: "src",
      user_confirmed: false,
      related_dir_ids: [H5R4_STATUS_QUO_DIR],
      category: "financial",
      rigidity: "hard",
      source_stage: "collecting",
    });
    const companion = realityFactCore({
      fact_id: "f1",
      statement: cstStmt,
      status: "unverified",
      verification_level: "user_asserted",
      source_turn_id: "src",
      source_stage: "collecting",
      user_confirmed: false,
      fact_roles: [H5R4_STATUS_QUO_FACT_ROLE],
      related_dir_ids: [H5R4_STATUS_QUO_DIR],
    });
    const base = {
      before_facts: [] as ReturnType<typeof realityFactCore>[],
      after_facts: [companion],
      before_constraints: [] as ReturnType<typeof constraintCore>[],
      expected_source_turn_id: "src",
      expected_statement: cstStmt,
      expected_fact_role: H5R4_STATUS_QUO_FACT_ROLE,
      expected_related_dir_id: H5R4_STATUS_QUO_DIR,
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
      assertConfirmConstraintWrites({ ...base, after_constraints: [good] }).ok,
      true,
    );
    for (const bad of [
      constraintCore({ ...good, category: "responsibility" }),
      constraintCore({ ...good, rigidity: "soft" }),
      constraintCore({ ...good, status: "confirmed" }),
      constraintCore({ ...good, user_confirmed: true }),
      constraintCore({ ...good, source_stage: "opening" }),
      constraintCore({
        ...good,
        related_dir_ids: [H5R4_STATUS_QUO_DIR, "DIR-OPT-ON-TABLE"],
      }),
    ]) {
      assert.equal(
        assertConfirmConstraintWrites({
          ...base,
          after_constraints: [bad],
        }).ok,
        false,
      );
    }
    assert.equal(
      assertConfirmConstraintWrites({
        ...base,
        after_constraints: [good],
        after_facts: [
          realityFactCore({
            ...companion,
            status: "confirmed",
          }),
        ],
      }).ok,
      false,
    );
  });

  await check("docs: FU8 origin tip filled; Live block superseded", () => {
    const fu8 = readFileSync(
      join(
        process.cwd(),
        "docs/eastern-os/decision-intake-2.1/DI21-H-H5-R4-FU8-DELIVERY-RECEIPT.md",
      ),
      "utf8",
    );
    const status = readFileSync(
      join(
        process.cwd(),
        "docs/eastern-os/decision-intake-2.1/DI21-H-H5-R4-MULTILINGUAL-LIVE-E2E.md",
      ),
      "utf8",
    );
    assert.match(
      fu8,
      /origin\/main tip at FU8 delivery\/review query[\s\S]*?51cefe5d3594a11227eaa6179b771ede188b5e25/,
    );
    assert.equal(fu8.includes("_(filled after push)_"), false);
    assert.match(status, /Historical original Live execution restriction — superseded/);
    assert.match(status, /not an action/);
    assert.match(status, /Code Closure/);
    assert.match(status, /NOT RUN/);
  });

  console.log(
    `\nH5-R4-FU9 offline audit negatives + financial mapping: ${passed} passed, ${failed} failed\n`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
