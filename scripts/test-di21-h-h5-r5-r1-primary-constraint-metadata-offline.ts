/**
 * DI21-H H5-R5-R1 — Primary-owned Constraint metadata (category + rigidity).
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r5-r1-primary-constraint-metadata-offline.ts
 *
 * Offline only — structured Primary hooks / draft conversion; no Live / Luna.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { applyAnswerEventToSessionDc } from "../lib/poju/decision-intake/apply-answer-to-dc";
import {
  answerEventFromModelDraft,
  isValidConstraintMetadata,
} from "../lib/poju/decision-intake/answer-interpretation";
import {
  parseAndValidateModelAnswerDraft,
  MODEL_CONSTRAINT_CATEGORIES,
} from "../lib/poju/decision-intake/answer-interpretation-model";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import { answerEventFromPendingBind } from "../lib/poju/decision-intake/pending-answer-resolution";
import type {
  ConstraintCategory,
  ConstraintRigidity,
  ModelAnswerDraft,
  PendingAnswerResolution,
  UnderstandingState,
  UnresolvedAnswerItem,
} from "../lib/poju/decision-intake/types";
import type { DecisionContext } from "../lib/poju/decision-context/types";
import type { POJUSessionState } from "../lib/poju/types";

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

const NOW = "2026-12-11T07:00:00.000Z";
const SESSION_ID = "s_h5r5r1";
const CODE_A = "v1/dir/DIR-STATUS-QUO/role/status_quo";
const DIR = "DIR-STATUS-QUO";

function draftDc(): DecisionContext {
  return {
    context_id: "c_h5r5r1",
    version: 1,
    status: "draft",
    created_at: NOW,
    updated_at: NOW,
    definition: {
      concrete_event: null,
      stakes: null,
      desired_outcome: null,
      decision_question: "Should I stay or leave?",
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
    reality_facts: [],
    constraints: [],
    conflicts: [],
    dirs: [
      {
        dir_id: DIR,
        need: "status",
        why: "test",
        required_fact_roles: ["status_quo"],
        current_state: "unknown",
        partial_satisfaction: false,
        agenda_item_ids: [],
        id_lifecycle: "active",
        may_affect_p5_ranking: true,
      },
    ],
    ddrs: [],
  };
}

function bareSession(dc: DecisionContext): POJUSessionState {
  return {
    session_id: SESSION_ID,
    created_at: NOW,
    updated_at: NOW,
    phase: "collecting",
    original_question: "Should I stay or leave?",
    locked_output_locale: "en",
    decision_context: dc,
    messages: [],
  } as POJUSessionState;
}

function sessionWithAuth(source_turn_id = "t_auth"): POJUSessionState {
  const rebuilt = ensureDecisionBlueprint(bareSession(draftDc()), {
    now: NOW,
    recompute_scope: true,
    confirmed_topic_codes: ["career"],
  });
  const bp = rebuilt.blueprint;
  const understanding: UnderstandingState = {
    understanding_id: "u_h5r5r1",
    session_id: SESSION_ID,
    context_id: bp.context_id,
    context_version: rebuilt.session.decision_context!.version,
    blueprint_version: bp.blueprint_version,
    built_at: NOW,
    current_understanding: {
      summary: "h5r5r1",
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
      max_questions: 12,
      asked_questions: 1,
      remaining_questions: 11,
      per_direction_depth: {},
    },
    last_answer_event_id: null,
    last_sent_question: {
      plan_id: `plan_${source_turn_id}`,
      direction_id: "ddr_status",
      ddr_ids: [],
      dir_ids: [DIR],
      fact_role_codes: [CODE_A],
      question_text: "What constraint shapes this decision?",
      asked_at: NOW,
    },
    investigation_path: undefined,
  };
  return {
    ...rebuilt.session,
    decision_understanding: understanding,
  };
}

function draftItem(input: {
  text: string;
  semantic_kind?: ModelAnswerDraft["extracted_items"][number]["semantic_kind"];
  certainty?: "explicit" | "estimated" | "unclear";
  role_code_hint?: string | null;
  constraint_category?: ConstraintCategory | null;
  rigidity?: ConstraintRigidity | null;
  constraint_metadata_issue?: ModelAnswerDraft["extracted_items"][number]["constraint_metadata_issue"];
}): ModelAnswerDraft["extracted_items"][number] {
  const semantic_kind = input.semantic_kind ?? "constraint";
  return {
    text: input.text,
    semantic_kind,
    role_hint: null,
    role_code_hint: input.role_code_hint === undefined ? CODE_A : input.role_code_hint,
    certainty: input.certainty ?? "explicit",
    source_quote: input.text,
    source_start: null,
    source_end: null,
    constraint_category:
      input.constraint_category !== undefined
        ? input.constraint_category
        : semantic_kind === "constraint"
          ? "financial"
          : null,
    rigidity:
      input.rigidity !== undefined
        ? input.rigidity
        : semantic_kind === "constraint"
          ? "hard"
          : null,
    constraint_metadata_issue: input.constraint_metadata_issue ?? null,
  };
}

function eventFrom(
  session: POJUSessionState,
  statement: string,
  items: ModelAnswerDraft["extracted_items"],
  source_turn_id: string,
  classification: ModelAnswerDraft["classification"] = "clear_answer",
) {
  return answerEventFromModelDraft({
    session,
    statement,
    source_turn_id,
    draft: {
      classification,
      extracted_items: items,
      unresolved_aspects: [],
      explanation: "h5r5r1",
      goal_change_target_quote: null,
    },
  });
}

async function main() {
  console.log("\n=== DI21-H H5-R5-R1 Primary Constraint Metadata (offline) ===\n");

  await check("parser: constraint requires enum-legal category+rigidity; non-constraint null", () => {
    const ok = parseAndValidateModelAnswerDraft({
      classification: "clear_answer",
      extracted_items: [
        {
          text: "Budget is tight.",
          semantic_kind: "constraint",
          role_hint: null,
          role_code_hint: CODE_A,
          certainty: "explicit",
          source_quote: "Budget is tight.",
          constraint_category: "financial",
          rigidity: "soft",
        },
        {
          text: "I am still employed.",
          semantic_kind: "reality_fact",
          role_hint: null,
          role_code_hint: CODE_A,
          certainty: "explicit",
          source_quote: "I am still employed.",
          constraint_category: null,
          rigidity: null,
        },
      ],
      unresolved_aspects: [],
      explanation: "ok",
    });
    assert.equal(ok.ok, true);
    if (!ok.ok) return;
    assert.equal(ok.draft.extracted_items[0]!.constraint_category, "financial");
    assert.equal(ok.draft.extracted_items[0]!.rigidity, "soft");
    assert.equal(ok.draft.extracted_items[0]!.constraint_metadata_issue, null);
    assert.equal(ok.draft.extracted_items[1]!.constraint_category, null);
    assert.equal(ok.draft.extracted_items[1]!.rigidity, null);

    const missing = parseAndValidateModelAnswerDraft({
      classification: "clear_answer",
      extracted_items: [
        {
          text: "Budget is tight.",
          semantic_kind: "constraint",
          role_hint: null,
          role_code_hint: CODE_A,
          certainty: "explicit",
          source_quote: "Budget is tight.",
        },
      ],
      unresolved_aspects: [],
      explanation: "missing",
    });
    assert.equal(missing.ok, true);
    if (!missing.ok) return;
    assert.equal(missing.draft.extracted_items[0]!.constraint_metadata_issue, "missing_category");
    assert.equal(missing.draft.extracted_items[0]!.constraint_category, null);

    const bad = parseAndValidateModelAnswerDraft({
      classification: "clear_answer",
      extracted_items: [
        {
          text: "Budget is tight.",
          semantic_kind: "constraint",
          role_hint: null,
          role_code_hint: CODE_A,
          certainty: "explicit",
          source_quote: "Budget is tight.",
          constraint_category: "not_a_category",
          rigidity: "hard",
        },
      ],
      unresolved_aspects: [],
      explanation: "bad",
    });
    assert.equal(bad.ok, true);
    if (!bad.ok) return;
    assert.equal(bad.draft.extracted_items[0]!.constraint_metadata_issue, "invalid_category");
    assert.equal(bad.draft.extracted_items[0]!.constraint_category, null);
  });

  await check("ordinary: Primary category wins over coste/budget stems; all 6 categories + soft/hard", () => {
    const session = sessionWithAuth("t_ord");
    // Statement has cost/budget; Primary says exit_cost + soft.
    const stmtCost =
      "The exit cost and budget cost of leaving would trap me.";
    const override = eventFrom(session, stmtCost, [
      draftItem({
        text: stmtCost,
        constraint_category: "exit_cost",
        rigidity: "soft",
      }),
    ], "t_ord_override");
    const cst = override.proposed_writes.find((w) => w.kind === "constraint");
    assert.ok(cst, override.notes.join("; "));
    assert.equal(cst!.constraint_category, "exit_cost");
    assert.equal(cst!.rigidity, "soft");

    // No financial keyword; Primary says financial + hard.
    const stmtQuiet = "I cannot take another unpaid experiment right now.";
    const financial = eventFrom(session, stmtQuiet, [
      draftItem({
        text: stmtQuiet,
        constraint_category: "financial",
        rigidity: "hard",
      }),
    ], "t_ord_fin");
    assert.equal(
      financial.proposed_writes.find((w) => w.kind === "constraint")!.constraint_category,
      "financial",
    );

    for (const category of MODEL_CONSTRAINT_CATEGORIES) {
      const stmt = `Constraint about ${category} for this choice.`;
      const ev = eventFrom(
        session,
        stmt,
        [
          draftItem({
            text: stmt,
            constraint_category: category,
            rigidity: category === "time" ? "soft" : "hard",
          }),
        ],
        `t_cat_${category}`,
      );
      const w = ev.proposed_writes.find((x) => x.kind === "constraint");
      assert.ok(w, category);
      assert.equal(w!.constraint_category, category);
      assert.equal(w!.rigidity, category === "time" ? "soft" : "hard");
    }
  });

  await check("ordinary: missing/illegal metadata → no Constraint, no companion fact; sibling fact OK", () => {
    const session = sessionWithAuth("t_bad");
    const stmt =
      "Budget cost is high. I am still employed full time.";
    const factQuote = "I am still employed full time.";
    const cstQuote = "Budget cost is high.";
    const ev = eventFrom(
      session,
      stmt,
      [
        draftItem({
          text: cstQuote,
          constraint_category: null,
          rigidity: null,
          constraint_metadata_issue: "missing_category",
        }),
        draftItem({
          text: factQuote,
          semantic_kind: "reality_fact",
          constraint_category: null,
          rigidity: null,
        }),
      ],
      "t_bad_mix",
    );
    assert.equal(ev.proposed_writes.filter((w) => w.kind === "constraint").length, 0);
    assert.equal(ev.proposed_writes.filter((w) => w.kind === "reality_fact").length, 1);
    assert.equal(ev.proposed_writes[0]!.statement, stmt);
    assert.ok(
      ev.unresolved_items.some((u) => u.reason === "invalid_constraint_metadata"),
    );
    assert.ok(
      !ev.notes.some((n) => /responsibility|constraintCategoryFor/i.test(n)),
    );

    for (const [issue, patch] of [
      ["invalid_category", { constraint_category: null, rigidity: null, constraint_metadata_issue: "invalid_category" as const }],
      ["missing_rigidity", { constraint_category: "financial" as const, rigidity: null, constraint_metadata_issue: "missing_rigidity" as const }],
      ["invalid_rigidity", { constraint_category: "financial" as const, rigidity: null, constraint_metadata_issue: "invalid_rigidity" as const }],
    ] as const) {
      const one = eventFrom(
        session,
        cstQuote,
        [draftItem({ text: cstQuote, ...patch })],
        `t_bad_${issue}`,
      );
      assert.equal(one.proposed_writes.length, 0, issue);
      assert.ok(
        one.unresolved_items.some((u) => u.reason === "invalid_constraint_metadata"),
        issue,
      );
    }
  });

  await check("pending bind: estimated Constraint preserves Primary category/rigidity; legacy fail-closed", async () => {
    const session = sessionWithAuth("t_pend");
    const stmt =
      "Maybe the budget cost of leaving is the real trap.";
    // Ordinary estimated → pending with Primary exit_cost+soft (despite budget/cost).
    const estimated = eventFrom(
      session,
      stmt,
      [
        draftItem({
          text: stmt,
          certainty: "estimated",
          constraint_category: "exit_cost",
          rigidity: "soft",
        }),
      ],
      "t_pend_est",
      "estimate",
    );
    assert.equal(estimated.proposed_writes.length, 0);
    const pendingItem = estimated.unresolved_items.find(
      (u) => u.reason === "estimated_constraint_not_persistable",
    );
    assert.ok(pendingItem);
    assert.equal(pendingItem!.constraint_category, "exit_cost");
    assert.equal(pendingItem!.rigidity, "soft");

    const pending: PendingAnswerResolution = {
      status: "pending",
      source_turn_id: pendingItem!.source_turn_id,
      original_statement: stmt,
      original_classification: "estimate",
      unresolved_items: [pendingItem!],
      rejected_items: [],
      authorized_role_codes: [CODE_A],
      authorized_dir_ids: [DIR],
      sent_question_id: "plan_t_pend",
      clarification_plan: null,
      clarification_plan_id: null,
      resolving_item_id: pendingItem!.item_id,
      source_turn_ids: [pendingItem!.source_turn_id],
    };
    const bound = answerEventFromPendingBind({
      session,
      pending,
      item: pendingItem!,
      choice: { type: "constraint_confirm", confirmed: true, still_uncertain: false },
    });
    const cst = bound.proposed_writes.find((w) => w.kind === "constraint");
    assert.ok(cst, bound.notes.join("; "));
    assert.equal(cst!.constraint_category, "exit_cost");
    assert.equal(cst!.rigidity, "soft");
    assert.equal(
      bound.proposed_writes.filter((w) => w.kind === "reality_fact").length,
      1,
    );

    const applied = await applyAnswerEventToSessionDc(session, bound, { now: NOW });
    assert.equal(applied.applied, true);
    const persisted = applied.session.decision_context!.constraints.find(
      (c) => c.source_turn_id === pendingItem!.source_turn_id,
    );
    assert.ok(persisted);
    assert.equal(persisted!.category, "exit_cost");
    assert.equal(persisted!.rigidity, "soft");

    // Legacy pending without metadata → no write.
    const legacy: UnresolvedAnswerItem = {
      ...pendingItem!,
      item_id: "legacy#0",
      source_turn_id: "t_legacy",
      constraint_category: null,
      rigidity: null,
    };
    const legacyEv = answerEventFromPendingBind({
      session,
      pending: {
        ...pending,
        source_turn_id: "t_legacy",
        unresolved_items: [legacy],
        resolving_item_id: legacy.item_id,
        source_turn_ids: ["t_legacy"],
      },
      item: legacy,
      choice: { type: "constraint_confirm", confirmed: true, still_uncertain: false },
    });
    assert.equal(legacyEv.proposed_writes.length, 0);
    assert.ok(
      legacyEv.unresolved_items.some((u) => u.reason === "invalid_constraint_metadata"),
    );
  });

  await check("writer A: invalid Constraint alone → atomic reject, DC unchanged", async () => {
    const session = sessionWithAuth("t_writer_a");
    const stmt = "A hard responsibility boundary.";
    const base = eventFrom(
      session,
      stmt,
      [
        draftItem({
          text: stmt,
          constraint_category: "responsibility",
          rigidity: "hard",
        }),
      ],
      "t_writer_a_seed",
    );
    const dcSnap = (s: POJUSessionState) =>
      JSON.stringify({
        version: s.decision_context!.version,
        facts: s.decision_context!.reality_facts,
        constraints: s.decision_context!.constraints,
        conflicts: s.decision_context!.conflicts,
        dirs: s.decision_context!.dirs,
      });

    const cases: Array<{
      label: string;
      write: {
        kind: "constraint";
        statement: string;
        status: "unverified";
        verification_level: "user_asserted";
        fact_roles: string[];
        related_dir_ids: string[];
        constraint_category?: string;
        rigidity?: string;
      };
    }> = [
      {
        label: "missing_category",
        write: {
          kind: "constraint",
          statement: stmt,
          status: "unverified",
          verification_level: "user_asserted",
          fact_roles: ["status_quo"],
          related_dir_ids: [DIR],
          rigidity: "hard",
        },
      },
      {
        label: "missing_rigidity",
        write: {
          kind: "constraint",
          statement: stmt,
          status: "unverified",
          verification_level: "user_asserted",
          fact_roles: ["status_quo"],
          related_dir_ids: [DIR],
          constraint_category: "financial",
        },
      },
      {
        label: "invalid_category",
        write: {
          kind: "constraint",
          statement: stmt,
          status: "unverified",
          verification_level: "user_asserted",
          fact_roles: ["status_quo"],
          related_dir_ids: [DIR],
          constraint_category: "not_a_real_category",
          rigidity: "hard",
        },
      },
      {
        label: "invalid_rigidity",
        write: {
          kind: "constraint",
          statement: stmt,
          status: "unverified",
          verification_level: "user_asserted",
          fact_roles: ["status_quo"],
          related_dir_ids: [DIR],
          constraint_category: "financial",
          rigidity: "maybe",
        },
      },
    ];

    for (const c of cases) {
      const before = dcSnap(session);
      const bad = {
        ...base,
        event_id: `ae_${c.label}`,
        client_turn_id: `t_${c.label}`,
        proposed_writes: [c.write as (typeof base.proposed_writes)[number]],
      };
      const result = await applyAnswerEventToSessionDc(session, bad, { now: NOW });
      assert.equal(result.applied, false, c.label);
      assert.equal(result.skipped_reason, "invalid_constraint_metadata", c.label);
      assert.deepEqual(result.fact_ids_written, []);
      assert.deepEqual(result.constraint_ids_written, []);
      assert.equal(dcSnap(result.session), before, c.label);
      assert.equal(result.session, session, `${c.label}: exact original session`);
    }
  });

  await check("writer B: invalid Constraint + companion RealityFact → no partial mutation", async () => {
    const session = sessionWithAuth("t_writer_b");
    const stmt = "Budget cost traps me if I leave.";
    const shell = eventFrom(
      session,
      stmt,
      [draftItem({ text: stmt, constraint_category: "financial", rigidity: "hard" })],
      "t_writer_b_shell",
    );
    const badEvent = {
      ...shell,
      event_id: "ae_writer_b",
      client_turn_id: "t_writer_b",
      proposed_writes: [
        {
          kind: "constraint" as const,
          statement: stmt,
          status: "unverified" as const,
          verification_level: "user_asserted" as const,
          fact_roles: ["status_quo"],
          related_dir_ids: [DIR],
          // Missing category/rigidity — illegal at writer boundary.
        },
        {
          kind: "reality_fact" as const,
          statement: stmt,
          status: "unverified" as const,
          verification_level: "user_asserted" as const,
          fact_roles: ["status_quo"],
          related_dir_ids: [DIR],
        },
      ],
    };
    const before = JSON.stringify(session.decision_context);
    const result = await applyAnswerEventToSessionDc(session, badEvent, { now: NOW });
    assert.equal(result.applied, false);
    assert.equal(result.skipped_reason, "invalid_constraint_metadata");
    assert.deepEqual(result.fact_ids_written, []);
    assert.deepEqual(result.constraint_ids_written, []);
    assert.equal(JSON.stringify(result.session.decision_context), before);
    assert.equal(result.session.decision_context!.reality_facts.length, 0);
    assert.equal(result.session.decision_context!.constraints.length, 0);
    assert.equal(result.session, session);
  });

  await check("writer C: invalid Constraint + independent RealityFact → entire event rejected", async () => {
    const session = sessionWithAuth("t_writer_c");
    const cstStmt = "Budget cost traps me if I leave.";
    const factStmt = "I am still employed full time.";
    const shell = eventFrom(
      session,
      `${cstStmt} ${factStmt}`,
      [
        draftItem({ text: cstStmt, constraint_category: "financial", rigidity: "hard" }),
        draftItem({
          text: factStmt,
          semantic_kind: "reality_fact",
          constraint_category: null,
          rigidity: null,
        }),
      ],
      "t_writer_c_shell",
    );
    const badEvent = {
      ...shell,
      event_id: "ae_writer_c",
      client_turn_id: "t_writer_c",
      proposed_writes: [
        {
          kind: "constraint" as const,
          statement: cstStmt,
          status: "unverified" as const,
          verification_level: "user_asserted" as const,
          fact_roles: ["status_quo"],
          related_dir_ids: [DIR],
          constraint_category: "bogus" as never,
          rigidity: "hard" as const,
        },
        {
          kind: "reality_fact" as const,
          statement: `${cstStmt} ${factStmt}`,
          status: "unverified" as const,
          verification_level: "user_asserted" as const,
          fact_roles: ["status_quo"],
          related_dir_ids: [DIR],
        },
      ],
    };
    const before = JSON.stringify(session.decision_context);
    const result = await applyAnswerEventToSessionDc(session, badEvent, { now: NOW });
    assert.equal(result.applied, false);
    assert.equal(result.skipped_reason, "invalid_constraint_metadata");
    assert.equal(JSON.stringify(result.session.decision_context), before);
    assert.deepEqual(result.fact_ids_written, []);
    assert.deepEqual(result.constraint_ids_written, []);
  });

  await check("writer D: upstream independent-item isolation still applies valid RealityFact", async () => {
    const session = sessionWithAuth("t_writer_d");
    const cstQuote = "Budget cost is high.";
    const factQuote = "I am still employed full time.";
    const stmt = `${cstQuote} ${factQuote}`;
    const ev = eventFrom(
      session,
      stmt,
      [
        draftItem({
          text: cstQuote,
          constraint_category: null,
          rigidity: null,
          constraint_metadata_issue: "missing_category",
        }),
        draftItem({
          text: factQuote,
          semantic_kind: "reality_fact",
          constraint_category: null,
          rigidity: null,
        }),
      ],
      "t_writer_d",
    );
    assert.ok(
      ev.unresolved_items.some((u) => u.reason === "invalid_constraint_metadata"),
    );
    assert.equal(ev.proposed_writes.filter((w) => w.kind === "constraint").length, 0);
    assert.equal(ev.proposed_writes.filter((w) => w.kind === "reality_fact").length, 1);

    const applied = await applyAnswerEventToSessionDc(session, ev, { now: NOW });
    assert.equal(applied.applied, true);
    assert.equal(applied.session.decision_context!.constraints.length, 0);
    assert.equal(applied.session.decision_context!.reality_facts.length, 1);
    assert.equal(applied.session.decision_context!.reality_facts[0]!.statement, stmt);
  });

  await check("writer E: valid Constraint + companion RealityFact preserves Primary metadata", async () => {
    const session = sessionWithAuth("t_writer_e");
    const stmt = "Leaving would create an irreversible exit cost.";
    const legal = eventFrom(
      session,
      stmt,
      [
        draftItem({
          text: stmt,
          constraint_category: "exit_cost",
          rigidity: "soft",
        }),
      ],
      "t_writer_e",
    );
    assert.equal(legal.proposed_writes.filter((w) => w.kind === "constraint").length, 1);
    assert.equal(legal.proposed_writes.filter((w) => w.kind === "reality_fact").length, 1);
    const applied = await applyAnswerEventToSessionDc(session, legal, { now: NOW });
    assert.equal(applied.applied, true);
    assert.equal(applied.session.decision_context!.constraints.length, 1);
    assert.equal(applied.session.decision_context!.reality_facts.length, 1);
    assert.equal(applied.session.decision_context!.constraints[0]!.category, "exit_cost");
    assert.equal(applied.session.decision_context!.constraints[0]!.rigidity, "soft");
  });

  await check("production source: answerEventFromModelDraft has no constraintCategoryFor call", () => {
    const src = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/answer-interpretation.ts"),
      "utf8",
    );
    // Production converter must not invoke the legacy keyword helper.
    const draftFn = src.slice(
      src.indexOf("export function answerEventFromModelDraft"),
      src.indexOf("export function interpretUserAnswer"),
    );
    assert.equal(draftFn.includes("constraintCategoryFor("), false);
    assert.equal(draftFn.includes('rigidity: "hard"'), false);
    assert.ok(draftFn.includes("isValidConstraintMetadata"));
    assert.ok(isValidConstraintMetadata({ constraint_category: "time", rigidity: "soft" }));
    assert.equal(
      isValidConstraintMetadata({ constraint_category: "financial", rigidity: null }),
      false,
    );

    const applySrc = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/apply-answer-to-dc.ts"),
      "utf8",
    );
    assert.equal(applySrc.includes('?? "responsibility"'), false);
    assert.equal(applySrc.includes('?? "hard"'), false);
    assert.equal(applySrc.includes("writesForApply"), false);
    assert.match(applySrc, /atomic writer-boundary rejection/);

    const prompt = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/primary-qa-developer-prompt.ts"),
      "utf8",
    );
    assert.match(prompt, /constraint_category/);
    assert.match(prompt, /rigidity/);
  });

  console.log(
    `\nH5-R5-R1 offline Primary constraint metadata: ${passed} passed, ${failed} failed\n`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
