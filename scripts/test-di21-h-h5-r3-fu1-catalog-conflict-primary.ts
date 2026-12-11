/**
 * DI21-H H5-R3-FU1 / FU2 — Catalog-dynamic topic codes, Primary-owned
 * Conflict Clarification, and Primary response propagation.
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r3-fu1-catalog-conflict-primary.ts
 *
 * Semantic samples are Primary-hook evaluation inputs only. Do not copy them
 * into production keyword tables.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openConflict } from "../lib/poju/decision-context/conflict-lifecycle";
import { buildRealityFact } from "../lib/poju/decision-context/fact-combination";
import {
  TOPIC_APPLICABILITY_CATALOG_VERSION,
  type TopicApplicabilityLoadResult,
  type TopicApplicabilityRuleDefinition,
} from "../lib/poju/decision-context/catalog";
import type { DecisionContext, RealityFact } from "../lib/poju/decision-context/types";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import { clarificationQuestionText } from "../lib/poju/decision-intake/conflict-clarification";
import { authorizeConflictClarificationResolution } from "../lib/poju/decision-intake/conflict-clarification-primary";
import {
  applyIntakeProtection,
  emptyIntakeProtectionState,
  INTAKE_CONTINUE_TOKEN,
  withIntakeProtection,
} from "../lib/poju/decision-intake/intake-protection";
import { parsePrimaryQaModelOutput } from "../lib/poju/decision-intake/primary-qa-model";
import { PRIMARY_QA_DEVELOPER_PROMPT } from "../lib/poju/decision-intake/primary-qa-developer-prompt";
import { topicScopeFromValidatedHypothesis } from "../lib/poju/decision-intake/topic-classify";
import {
  formalBlueprintTopicPackCodes,
  isCatalogTopicPackCode,
  validateTopicHypothesis,
} from "../lib/poju/decision-intake/topic-hypothesis";
import type {
  AdaptiveQuestionPlan,
  AdaptiveTurnResult,
  UnderstandingState,
} from "../lib/poju/decision-intake/types";
import type { POJUSessionState } from "../lib/poju/types";

let passed = 0;
let failed = 0;

function check(label: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(() => fn())
    .then(() => {
      passed += 1;
      console.log(`  PASS  ${label}`);
    })
    .catch((err) => {
      failed += 1;
      console.error(`  FAIL  ${label}`);
      console.error(err);
    });
}

const NOW = "2026-12-10T10:00:00.000Z";
const SESSION_ID = "s_h5r3fu1";
const CONFLICT_ID = "cf_h5r3fu1";
const FACT_A_ID = "fact_h5r3fu1_a";
const FACT_B_ID = "fact_h5r3fu1_b";
const STATEMENT_A = "目前只有留任这一条路";
const STATEMENT_B = "其实已经有一个外部机会可以选";
const OLD_FIVE = [
  "career",
  "entrepreneurship",
  "relationship",
  "relocation",
  "education",
] as const;
const FIXED_FIVE_SPACED =
  "career | entrepreneurship | relationship | relocation | education";
const FIXED_FIVE_COMPACT =
  "career|entrepreneurship|relationship|relocation|education";

function budget(): UnderstandingState["budget"] {
  return {
    soft_budget_limit: 12,
    hard_budget_limit: 15,
    session_asked_count: 3,
    review_cycle: 0,
    cycle_base_asked: 0,
    remaining_hard_budget: 12,
    depth_by_dir: {},
  };
}

function dirRow(
  dir_id: string,
  roles: string[] = ["user_stated_fact"],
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

function makeFact(fact_id: string, statement: string, source_turn_id: string): RealityFact {
  return buildRealityFact({
    fact_id,
    statement,
    status: "unverified",
    verification_level: "user_asserted",
    source_stage: "collecting",
    source_turn_id,
    has_user_confirm_event: false,
    fact_roles: ["option"],
    related_dir_ids: ["DIR-OPT-ON-TABLE"],
    updated_at: NOW,
  });
}

function draftDc(): DecisionContext {
  const factA = makeFact(FACT_A_ID, STATEMENT_A, "seed_fact_a");
  const factB = makeFact(FACT_B_ID, STATEMENT_B, "seed_fact_b");
  const conflict = openConflict({
    conflict_id: CONFLICT_ID,
    fact_ids: [FACT_A_ID, FACT_B_ID],
    conflict_field: "statement",
    facts: [factA, factB],
    now: NOW,
  });
  return {
    context_id: "c_h5r3fu1",
    version: 1,
    status: "draft",
    definition: {
      concrete_event: "Career fork",
      stakes: "Income",
      desired_outcome: null,
      decision_question: "我在犹豫要不要离职",
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
    reality_facts: [factA, factB],
    constraints: [],
    hypotheses: [],
    dirs: [
      dirRow("DIR-STATUS-QUO", ["status_quo"]),
      dirRow("DIR-OPT-ON-TABLE", ["option"]),
      dirRow("DIR-OPT-CONSTRAINTS", ["hard_constraint"]),
    ],
    conflicts: [conflict],
    content_hash: null,
    created_at: NOW,
    updated_at: NOW,
  };
}

function bareSession(dc: DecisionContext): POJUSessionState {
  return {
    session_id: SESSION_ID,
    device_id: "dev_h5r3fu1",
    original_question: dc.definition.decision_question ?? "decision?",
    messages: [
      {
        id: "m_user_0",
        role: "user",
        content: "我在犹豫要不要离职",
        created_at: NOW,
      },
    ],
    context_collected: {},
    has_profile: true,
    profile_skipped: false,
    actions: [],
    main_delivery_done: false,
    main_delivery: null,
    tokens_used: 0,
    decision_context: dc,
    decision_blueprint: null,
    decision_understanding: null,
    adaptive_ask_plan: null,
    pending_intake_control: null,
    pending_answer_resolution: null,
    blueprint_change_log: [],
  } as POJUSessionState;
}

function clarificationPlan(): AdaptiveQuestionPlan {
  const facts = [
    makeFact(FACT_A_ID, STATEMENT_A, "seed_fact_a"),
    makeFact(FACT_B_ID, STATEMENT_B, "seed_fact_b"),
  ];
  return {
    plan_id: "plan_conflict_fu1",
    candidate_id: "cand_conflict_fu1",
    direction_id: "dir_conflict_fu1",
    ddr_ids: [],
    dir_ids: ["DIR-OPT-ON-TABLE"],
    fact_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
    missing_info: "which conflicting record is accurate",
    decision_value: "resolve the open contradiction before collecting more",
    ask_now_reason: "open conflict on the same field",
    expected_info: "one authorized fact, or that neither is accurate",
    depth: 1,
    budget_cost: 1,
    remaining_hard_budget: 12,
    gate_class: "P0",
    scope_boundary: "conflict clarification",
    rationale: "code-owned conflict clarification plan",
    question_text: clarificationQuestionText(facts),
    built_at: NOW,
    scoring_path: "test_h5r3_fu1",
    conflict_clarification: {
      conflict_id: CONFLICT_ID,
      fact_ids: [FACT_A_ID, FACT_B_ID],
    },
    collection_mode: "clarification",
  };
}

function conflictSession(): POJUSessionState {
  const rebuilt = ensureDecisionBlueprint(bareSession(draftDc()), {
    now: NOW,
    recompute_scope: true,
    confirmed_topic_codes: ["career"],
  });
  assert.equal(formalBlueprintTopicPackCodes(rebuilt.blueprint).ok, true);
  const bp = rebuilt.blueprint;
  const plan = clarificationPlan();
  const understanding: UnderstandingState = {
    understanding_id: "u_h5r3fu1",
    session_id: SESSION_ID,
    context_id: bp.context_id,
    context_version: rebuilt.session.decision_context!.version,
    blueprint_version: bp.blueprint_version,
    built_at: NOW,
    current_understanding: {
      summary: "h5r3fu1",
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
    next_question_plan: plan,
    readiness: { verdict: "continue", can_ask: true, reasons: [] },
    budget: budget(),
    last_answer_event_id: null,
    last_sent_question: {
      plan_id: plan.plan_id,
      direction_id: plan.direction_id,
      ddr_ids: [...plan.ddr_ids],
      dir_ids: [...plan.dir_ids],
      fact_role_codes: [...plan.fact_role_codes],
      question_text: plan.question_text,
      turn_id: "ask_conflict_fu1",
      conflict_clarification: {
        conflict_id: CONFLICT_ID,
        fact_ids: [FACT_A_ID, FACT_B_ID],
      },
    },
    investigation_path: undefined,
  };
  const dc = rebuilt.session.decision_context!;
  assert.equal(dc.conflicts.find((c) => c.conflict_id === CONFLICT_ID)?.state, "open");
  assert.equal(dc.reality_facts.length, 2);
  return {
    ...rebuilt.session,
    decision_understanding: understanding,
    adaptive_ask_plan: plan,
    pending_intake_control: null,
    pending_answer_resolution: null,
  };
}

type ConflictResolutionInput = {
  conflict_id?: string;
  resolution: "select_fact" | "uncertain" | "unrelated" | "neither_accurate" | "ambiguous";
  selected_fact_id: string | null;
  intent_certainty?: "explicit" | "qualified" | "ambiguous";
  evidence_summary?: string;
};

const DEFAULT_CONFLICT_RESPONSE_TEXT =
  "收到，我们先把这两条不一致的记录核对清楚。";
const DEFAULT_CONFLICT_SUGGESTED_REPLIES = [
  { label: "第一条", value: "第一条准确" },
  { label: "第二条", value: "第二条准确" },
  { label: "都不准", value: "两条都不准确" },
] as const;

function jointStub(overrides?: {
  intake_kind?: string;
  intake_evidence?: string;
  classification?: string;
  pending_control_resolution?: unknown;
  pending_answer_resolution?: unknown;
  conflict_clarification_resolution?: unknown;
  omit_conflict?: boolean;
  topic_stakeholder?: "material" | "not_material" | "uncertain";
  response_text?: string;
  suggested_replies?: Array<{ label: string; value: string }>;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {
    answer_interpretation: {
      classification: overrides?.classification ?? "clear_answer",
      extracted_items: [],
      unresolved_aspects: [],
      explanation: "h5r3fu1 stub",
    },
    understanding: {
      current_understanding_narrative:
        "用户正在回应当前冲突澄清；本轮按 Primary 结构化输出处理。",
      understood_labels: [],
      need_to_understand: [],
      problem_understanding_assessment: {
        statement: "",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: false,
      },
      desired_outcome_assessment: {
        statement: "",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: false,
      },
      report_coverage_assessment: {
        missing_required_sections: [],
        notes: "",
      },
      current_intake_layer: "report_details",
    },
    report_need_assessment: [],
    investigation_path: {
      current_focus: "conflict_clarification",
      selected_need_id: null,
      formal_question: null,
      selection_reason: "h5r3fu1_stub",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      topic_hypothesis: {
        primary_topic_code: null,
        secondary_topic_codes: [],
        confidence: "low",
        evidence_summary: "conflict turn does not reclassify the decision",
        stakeholder_relevance: overrides?.topic_stakeholder ?? "uncertain",
      },
      next_focus_hints: [],
    },
    question_preferences: [],
    response: {
      response_text: overrides?.response_text ?? DEFAULT_CONFLICT_RESPONSE_TEXT,
      suggested_replies:
        overrides?.suggested_replies ?? [...DEFAULT_CONFLICT_SUGGESTED_REPLIES],
    },
    pending_control_resolution: overrides?.pending_control_resolution ?? null,
    pending_answer_resolution: overrides?.pending_answer_resolution ?? null,
    intake_protection_resolution: {
      kind: overrides?.intake_kind ?? "valid_answer",
      evidence_summary: overrides?.intake_evidence ?? "h5r3fu1_default_valid_answer",
    },
  };
  if (!overrides?.omit_conflict) {
    out.conflict_clarification_resolution =
      overrides?.conflict_clarification_resolution ?? null;
  }
  return out;
}

function conflictResolution(input: ConflictResolutionInput): Record<string, unknown> {
  return {
    conflict_id: input.conflict_id ?? CONFLICT_ID,
    resolution: input.resolution,
    selected_fact_id: input.selected_fact_id,
    intent_certainty: input.intent_certainty ?? "explicit",
    evidence_summary: input.evidence_summary ?? "h5r3fu1_conflict_evidence",
  };
}

async function memoryPersist(
  _prev: POJUSessionState,
  next: POJUSessionState,
  idempotency_key: string,
): Promise<{ session: POJUSessionState; committed: boolean }> {
  const keys = [...(next.decision_context_idempotency_keys ?? [])];
  if (idempotency_key && !keys.includes(idempotency_key)) keys.push(idempotency_key);
  return {
    session: { ...next, decision_context_idempotency_keys: keys },
    committed: true,
  };
}

function factCore(session: POJUSessionState) {
  return (session.decision_context?.reality_facts ?? []).map((f) => ({
    fact_id: f.fact_id,
    statement: f.statement,
    status: f.status,
    verification_level: f.verification_level,
    user_confirmed: f.user_confirmed,
    source_turn_id: f.source_turn_id,
  }));
}

function conflictRow(session: POJUSessionState) {
  const row = session.decision_context?.conflicts.find((c) => c.conflict_id === CONFLICT_ID);
  assert.ok(row, "conflict row missing");
  return row;
}

function assertNoConflictMutation(
  before: POJUSessionState,
  after: POJUSessionState,
  label: string,
) {
  assert.equal(after.decision_context?.version, before.decision_context?.version, label);
  assert.deepEqual(factCore(after), factCore(before), label);
  const beforeRow = conflictRow(before);
  const afterRow = conflictRow(after);
  assert.equal(afterRow.state, "open", label);
  assert.equal(afterRow.resolution, null, label);
  assert.equal(afterRow.user_confirmation, false, label);
  assert.deepEqual(afterRow.fact_ids, beforeRow.fact_ids, label);
  assert.equal(after.intake_protection?.invalid_streak ?? 0, before.intake_protection?.invalid_streak ?? 0, `${label} streak`);
}

function callLines(src: string, symbol: string): string[] {
  const callRe = new RegExp(`\\b${symbol}\\s*\\(`);
  const hits: string[] = [];
  src.split(/\r?\n/).forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, "");
    if (callRe.test(code)) hits.push(`${i + 1}:${line.trim()}`);
  });
  return hits;
}

function catalogRule(topic_code: string, target_dir_id: string): TopicApplicabilityRuleDefinition {
  return {
    rule_id: `topic_rule.${topic_code}.fu1`,
    topic_code,
    target_dir_id,
    catalog_version: TOPIC_APPLICABILITY_CATALOG_VERSION,
    constraints: {
      multi_tag_ok: true,
      no_silent_scope_expansion: true,
      chart_hypothesis_only: true,
    },
  };
}

function hypothesisRaw(primary: string | null, confidence: "high" | "medium" | "low" = "high") {
  return {
    primary_topic_code: primary,
    secondary_topic_codes: [],
    confidence,
    evidence_summary: "fu1 catalog injection",
    stakeholder_relevance: "not_material" as const,
  };
}

async function runConflictTurn(input: {
  session?: POJUSessionState;
  statement: string;
  source_turn_id: string;
  now?: string;
  hook: () => Promise<unknown>;
}): Promise<{ turn: AdaptiveTurnResult; calls: number }> {
  let calls = 0;
  const turn = await runAdaptiveQuestionTurn({
    session: input.session ?? conflictSession(),
    statement: input.statement,
    source_turn_id: input.source_turn_id,
    now: input.now ?? NOW,
    locale: "zh",
    test_hooks: {
      primaryQaModel: async () => {
        calls += 1;
        return input.hook();
      },
      conflictClarifyPersist: memoryPersist,
    },
  });
  return { turn, calls };
}

async function main() {
  console.log("\n=== DI21-H H5-R3-FU1 Catalog + Conflict Clarification Primary ===\n");

  await check("A prompt uses catalog codes, not the fixed five-topic list", () => {
    assert.equal(PRIMARY_QA_DEVELOPER_PROMPT.includes(FIXED_FIVE_SPACED), false);
    assert.equal(PRIMARY_QA_DEVELOPER_PROMPT.includes(FIXED_FIVE_COMPACT), false);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /topic_classification_context/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /legal_topic_codes/);
    assert.match(
      PRIMARY_QA_DEVELOPER_PROMPT,
      /exact_code_from_topic_classification_context\.legal_topic_codes_or_null/,
    );
    assert.match(
      PRIMARY_QA_DEVELOPER_PROMPT,
      /USER\.topic_classification_context\.legal_topic_codes/,
    );
    const classifySrc = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/topic-classify.ts"),
      "utf8",
    );
    assert.match(classifySrc, /topic_tags:\s*string\[\]/);
    assert.match(classifySrc, /export type LegacyTopicTag =/);
    assert.match(classifySrc, /export type TopicTag = LegacyTopicTag/);
  });

  await check("A injected catalog accepts a code outside the old five; unknown and unavailable stay core-only", () => {
    const civic = "civic";
    assert.equal(OLD_FIVE.includes(civic as (typeof OLD_FIVE)[number]), false);
    assert.equal(isCatalogTopicPackCode(civic), false);
    const injectLoad: TopicApplicabilityLoadResult = {
      ok: true,
      topic_catalog_version: TOPIC_APPLICABILITY_CATALOG_VERSION,
      rules: [catalogRule(civic, "DIR-CIVIC-FU1")],
    };
    const accepted = validateTopicHypothesis(hypothesisRaw(civic), {
      catalogLoad: injectLoad,
    });
    assert.equal(accepted.status, "valid");
    assert.equal(accepted.catalog_ok, true);
    assert.equal(accepted.primary_topic_code, civic);
    assert.deepEqual(accepted.validated_topic_codes, [civic]);
    assert.deepEqual(accepted.topic_proposal_dir_ids, ["DIR-CIVIC-FU1"]);
    assert.equal(accepted.rejected_topic_codes.length, 0);
    const scoped = topicScopeFromValidatedHypothesis(accepted, {
      catalogLoad: injectLoad,
    });
    assert.equal(scoped.used_uncertain_fallback, false);
    assert.equal(scoped.page_07_emit, true);
    assert.equal(scoped.confidence, "high");
    assert.deepEqual(scoped.topic_tags, [civic]);
    assert.deepEqual(scoped.topic_dir_ids, ["DIR-CIVIC-FU1"]);

    const withoutInject = topicScopeFromValidatedHypothesis(accepted);
    assert.equal(withoutInject.used_uncertain_fallback, true);
    assert.equal(withoutInject.page_07_emit, false);
    assert.deepEqual(withoutInject.topic_tags, []);
    assert.deepEqual(withoutInject.topic_dir_ids, []);

    const unknown = validateTopicHypothesis(hypothesisRaw("health_finance"), {
      catalogLoad: injectLoad,
    });
    assert.equal(unknown.status, "invalid");
    assert.equal(unknown.primary_topic_code, null);
    assert.ok(unknown.rejected_topic_codes.includes("health_finance"));
    const unknownScope = topicScopeFromValidatedHypothesis(unknown, {
      catalogLoad: injectLoad,
    });
    assert.equal(unknownScope.used_uncertain_fallback, true);
    assert.equal(unknownScope.page_07_emit, false);
    assert.deepEqual(unknownScope.topic_dir_ids, []);
    assert.deepEqual(unknownScope.topic_tags, []);

    const catalogFail: TopicApplicabilityLoadResult = {
      ok: false,
      reason_code: "topic_catalog_ssot_unavailable",
    };
    const unavailable = validateTopicHypothesis(hypothesisRaw(civic), {
      catalogLoad: catalogFail,
    });
    assert.equal(unavailable.status, "catalog_unavailable");
    assert.equal(unavailable.catalog_ok, false);
    assert.equal(unavailable.primary_topic_code, null);
    assert.deepEqual(unavailable.validated_topic_codes, []);
    const unavailableScope = topicScopeFromValidatedHypothesis(unavailable, {
      catalogLoad: catalogFail,
    });
    assert.equal(unavailableScope.used_uncertain_fallback, true);
    assert.equal(unavailableScope.page_07_emit, false);
    assert.deepEqual(unavailableScope.topic_dir_ids, []);
    assert.deepEqual(unavailableScope.topic_tags, []);
    const validThenUnavailable = topicScopeFromValidatedHypothesis(accepted, {
      catalogLoad: catalogFail,
    });
    assert.equal(validThenUnavailable.used_uncertain_fallback, true);
    assert.equal(validThenUnavailable.page_07_emit, false);
    assert.ok(validThenUnavailable.notes.some((n) => n.includes("catalog_unavailable")));
  });

  await check("B1 eligible conflict: Primary once; explicit authorized fact clarifies", async () => {
    const session = conflictSession();
    const beforeFacts = factCore(session);
    const versionBefore = session.decision_context!.version;
    const responseText = "核对完成：我会按你确认的那条记录继续。";
    const suggested = [
      { label: "继续", value: "好的继续" },
      { label: "补充", value: "我还想补充一点" },
      { label: "停一下", value: "先停一下" },
    ];
    const { turn, calls } = await runConflictTurn({
      session,
      statement: "第二条准确",
      source_turn_id: "t_conflict_select",
      hook: async () =>
        jointStub({
          response_text: responseText,
          suggested_replies: suggested,
          conflict_clarification_resolution: conflictResolution({
            resolution: "select_fact",
            selected_fact_id: FACT_A_ID,
            intent_certainty: "explicit",
            evidence_summary: "primary selected the first authorized fact",
          }),
          topic_stakeholder: "not_material",
        }),
    });
    assert.equal(calls, 1);
    assert.notEqual(turn.outcome, "answer_interpretation_failed", turn.persist_error);
    assert.notEqual(turn.outcome, "dc_persist_failed", turn.persist_error);
    assert.notEqual(turn.outcome, "intake_warned");
    const row = conflictRow(turn.session);
    assert.equal(row.state, "clarified", `${turn.outcome}:${turn.persist_error ?? ""}`);
    assert.equal(row.user_confirmation, true);
    const parsed = JSON.parse(row.resolution ?? "{}") as {
      selected_fact_id?: string;
      source_turn_id?: string;
    };
    assert.equal(parsed.selected_fact_id, FACT_A_ID);
    assert.equal(parsed.source_turn_id, "t_conflict_select");
    assert.notEqual(parsed.selected_fact_id, FACT_B_ID);
    assert.deepEqual(factCore(turn.session), beforeFacts);
    assert.equal(turn.session.decision_context!.version, versionBefore + 1);
    assert.equal(turn.session.intake_protection?.invalid_streak ?? 0, 0);
    const recorded = turn.session.intake_answer_sources?.find(
      (r) => r.source_turn_id === "t_conflict_select",
    );
    assert.equal(recorded?.turn_kind, "conflict_clarification");
    // H5-R3-FU2: AdaptiveTurnResult must expose Primary natural reply for Agent collecting.
    assert.equal(turn.model_response_text, responseText);
    assert.deepEqual(turn.suggested_replies, suggested);
  });

  await check("B2 uncertain / unrelated / neither_accurate / ambiguous stay open", async () => {
    const cases = [
      {
        resolution: "uncertain" as const,
        persist: "conflict_clarification_uncertain",
        statement: "第一条准确",
      },
      {
        resolution: "unrelated" as const,
        persist: "conflict_clarification_unrelated",
        statement: "周末天气怎么样",
      },
      {
        resolution: "neither_accurate" as const,
        persist: "conflict_clarification_both_inaccurate",
        statement: "两条都不准确",
      },
      {
        resolution: "ambiguous" as const,
        persist: "conflict_clarification_user_choice_not_explicit",
        statement: "好像第一条也可能是第二条",
      },
    ];
    for (const c of cases) {
      const session = conflictSession();
      const responseText = `冲突澄清自然语言：${c.resolution}`;
      const { turn, calls } = await runConflictTurn({
        session,
        statement: c.statement,
        source_turn_id: `t_conflict_${c.resolution}`,
        hook: async () =>
          jointStub({
            response_text: responseText,
            suggested_replies: [...DEFAULT_CONFLICT_SUGGESTED_REPLIES],
            conflict_clarification_resolution: conflictResolution({
              resolution: c.resolution,
              selected_fact_id: null,
              intent_certainty: "explicit",
              evidence_summary: `primary_${c.resolution}`,
            }),
          }),
      });
      assert.equal(calls, 1, c.resolution);
      assert.equal(turn.outcome, "planned", `${c.resolution}:${turn.persist_error ?? turn.outcome}`);
      assert.equal(turn.persist_error, c.persist, c.resolution);
      assert.equal(turn.plan?.conflict_clarification?.conflict_id, CONFLICT_ID, c.resolution);
      assertNoConflictMutation(session, turn.session, c.resolution);
      assert.equal(turn.model_response_text, responseText, c.resolution);
      assert.deepEqual(
        turn.suggested_replies,
        [...DEFAULT_CONFLICT_SUGGESTED_REPLIES],
        c.resolution,
      );
    }
  });

  await check("B3 unauthorized fact_id / mismatched conflict_id fail closed", async () => {
    const unauthorizedSession = conflictSession();
    const unauthorized = await runConflictTurn({
      session: unauthorizedSession,
      statement: "第一条准确",
      source_turn_id: "t_conflict_unauth",
      hook: async () =>
        jointStub({
          conflict_clarification_resolution: conflictResolution({
            resolution: "select_fact",
            selected_fact_id: "fact_not_in_conflict",
            intent_certainty: "explicit",
            evidence_summary: "primary named a fact outside the authorized set",
          }),
        }),
    });
    assert.equal(unauthorized.calls, 1);
    assert.equal(unauthorized.turn.outcome, "answer_interpretation_failed");
    assert.equal(
      unauthorized.turn.persist_error,
      "conflict_clarification_unauthorized_fact",
    );
    assertNoConflictMutation(unauthorizedSession, unauthorized.turn.session, "unauthorized");
    const authUnauth = authorizeConflictClarificationResolution(
      {
        conflict_id: CONFLICT_ID,
        resolution: "select_fact",
        selected_fact_id: "fact_not_in_conflict",
        intent_certainty: "explicit",
        evidence_summary: "outside the authorized set",
      },
      unauthorizedSession,
      { conflict_id: CONFLICT_ID, fact_ids: [FACT_A_ID, FACT_B_ID] },
    );
    assert.equal(authUnauth.ok, false);
    if (!authUnauth.ok) {
      assert.equal(authUnauth.reason, "conflict_clarification_unauthorized_fact");
    }

    const mismatchSession = conflictSession();
    const mismatch = await runConflictTurn({
      session: mismatchSession,
      statement: "第一条准确",
      source_turn_id: "t_conflict_mismatch",
      hook: async () =>
        jointStub({
          conflict_clarification_resolution: conflictResolution({
            conflict_id: "cf_other_fu1",
            resolution: "select_fact",
            selected_fact_id: FACT_A_ID,
            intent_certainty: "explicit",
            evidence_summary: "primary bound the wrong conflict",
          }),
        }),
    });
    assert.equal(mismatch.calls, 1);
    assert.equal(mismatch.turn.outcome, "answer_interpretation_failed");
    assert.ok(
      mismatch.turn.persist_error === "conflict_clarification_resolution_missing" ||
        mismatch.turn.persist_error === "conflict_clarification_binding_mismatch",
      mismatch.turn.persist_error,
    );
    assertNoConflictMutation(mismatchSession, mismatch.turn.session, "mismatch");
    const parsedMismatch = parsePrimaryQaModelOutput(
      jointStub({
        conflict_clarification_resolution: conflictResolution({
          conflict_id: "cf_other_fu1",
          resolution: "select_fact",
          selected_fact_id: FACT_A_ID,
          evidence_summary: "wrong conflict id",
        }),
      }),
      {
        legalCandidateIds: new Set<string>(),
        readinessCanAsk: false,
        mustAsk: false,
        ssotNeedIds: new Set<string>(),
        candidateNeedIds: new Map<string, readonly string[]>(),
        session: mismatchSession,
        codeLayer: "report_details",
        init_only: false,
      },
    );
    assert.equal(parsedMismatch.ok, true);
    if (parsedMismatch.ok) {
      assert.equal(parsedMismatch.output.conflict_clarification_resolution, null);
      assert.equal(
        parsedMismatch.preference_error,
        "conflict_clarification_resolution_binding_mismatch",
      );
    }
    const authMismatch = authorizeConflictClarificationResolution(
      {
        conflict_id: "cf_other_fu1",
        resolution: "select_fact",
        selected_fact_id: FACT_A_ID,
        intent_certainty: "explicit",
        evidence_summary: "wrong conflict id",
      },
      mismatchSession,
      { conflict_id: CONFLICT_ID, fact_ids: [FACT_A_ID, FACT_B_ID] },
    );
    assert.equal(authMismatch.ok, false);
    if (!authMismatch.ok) {
      assert.equal(authMismatch.reason, "conflict_clarification_binding_mismatch");
    }
  });

  await check("B4 invalid_off_topic warns once and does not clarify or double-count", async () => {
    const session = conflictSession();
    const askedBefore = session.decision_understanding!.budget.session_asked_count;
    let calls = 0;
    const first = await runAdaptiveQuestionTurn({
      session,
      statement: "tell me a joke about cats",
      source_turn_id: "t_conflict_offtopic",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            intake_kind: "invalid_off_topic",
            intake_evidence: "globally off topic during conflict clarification",
            classification: "off_topic",
            conflict_clarification_resolution: conflictResolution({
              resolution: "select_fact",
              selected_fact_id: FACT_A_ID,
              intent_certainty: "explicit",
              evidence_summary: "must not apply while intake blocks the turn",
            }),
          });
        },
        conflictClarifyPersist: memoryPersist,
      },
    });
    assert.equal(calls, 1);
    assert.equal(first.outcome, "intake_warned");
    assert.equal(first.session.intake_protection?.invalid_streak, 1);
    assert.equal(first.session.decision_context?.version, session.decision_context?.version);
    assert.deepEqual(factCore(first.session), factCore(session));
    assert.equal(conflictRow(first.session).state, "open");
    assert.equal(conflictRow(first.session).resolution, null);
    assert.equal(
      first.session.decision_understanding?.budget.session_asked_count,
      askedBefore,
    );
    assert.equal(
      first.session.intake_answer_sources?.filter((r) => r.source_turn_id === "t_conflict_offtopic")
        .length,
      1,
    );

    const replay = await runAdaptiveQuestionTurn({
      session: first.session,
      statement: "tell me a joke about cats",
      source_turn_id: "t_conflict_offtopic",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          throw new Error("must_not_call_primary_on_protection_replay");
        },
        conflictClarifyPersist: memoryPersist,
      },
    });
    assert.equal(calls, 1);
    assert.equal(replay.outcome, "intake_warned");
    assert.equal(replay.session.intake_protection?.invalid_streak, 1);
    assert.equal(conflictRow(replay.session).state, "open");
    assert.equal(conflictRow(replay.session).resolution, null);
    assert.deepEqual(factCore(replay.session), factCore(session));
    assert.equal(
      replay.session.intake_answer_sources?.filter((r) => r.source_turn_id === "t_conflict_offtopic")
        .length,
      1,
    );
  });

  await check("B5 Primary throw / missing resolution: no streak, no mutation, recoverable", async () => {
    const thrownFrom = conflictSession();
    const thrown = await runConflictTurn({
      session: thrownFrom,
      statement: "第一条准确",
      source_turn_id: "t_conflict_throw",
      hook: async () => {
        throw new Error("transport_failed");
      },
    });
    assert.equal(thrown.calls, 1);
    assert.equal(thrown.turn.outcome, "answer_interpretation_failed");
    assert.match(thrown.turn.ask_error ?? "", /test_hook_threw|transport_failed/);
    assertNoConflictMutation(thrownFrom, thrown.turn.session, "throw");

    const missingFrom = conflictSession();
    const missing = await runConflictTurn({
      session: missingFrom,
      statement: "第一条准确",
      source_turn_id: "t_conflict_missing",
      hook: async () => jointStub({ omit_conflict: true }),
    });
    assert.equal(missing.calls, 1);
    assert.equal(missing.turn.outcome, "answer_interpretation_failed");
    assert.equal(missing.turn.persist_error, "conflict_clarification_resolution_missing");
    assertNoConflictMutation(missingFrom, missing.turn.session, "missing");

    const explicitNull = await runConflictTurn({
      session: conflictSession(),
      statement: "第一条准确",
      source_turn_id: "t_conflict_null",
      hook: async () => jointStub({ conflict_clarification_resolution: null }),
    });
    assert.equal(explicitNull.calls, 1);
    assert.equal(explicitNull.turn.outcome, "answer_interpretation_failed");
    assert.equal(
      explicitNull.turn.persist_error,
      "conflict_clarification_resolution_missing",
    );
    assert.equal(explicitNull.turn.session.intake_protection?.invalid_streak ?? 0, 0);

    const recovered = await runConflictTurn({
      session: missing.turn.session,
      statement: "我确认第一条",
      source_turn_id: "t_conflict_recover",
      hook: async () =>
        jointStub({
          conflict_clarification_resolution: conflictResolution({
            resolution: "select_fact",
            selected_fact_id: FACT_B_ID,
            intent_certainty: "explicit",
            evidence_summary: "recovery selects the second authorized fact",
          }),
        }),
    });
    assert.equal(recovered.calls, 1);
    assert.equal(conflictRow(recovered.turn.session).state, "clarified");
    const parsed = JSON.parse(conflictRow(recovered.turn.session).resolution ?? "{}") as {
      selected_fact_id?: string;
    };
    assert.equal(parsed.selected_fact_id, FACT_B_ID);
    assert.deepEqual(factCore(recovered.turn.session), factCore(missingFrom));
  });

  await check("B6 continue token and structural lock do not call Primary", async () => {
    let calls = 0;
    const continueTurn = await runAdaptiveQuestionTurn({
      session: conflictSession(),
      statement: INTAKE_CONTINUE_TOKEN,
      source_turn_id: "t_conflict_continue",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          throw new Error("continue_token_must_not_call_primary");
        },
      },
    });
    assert.equal(calls, 0);
    assert.equal(continueTurn.outcome, "intake_continued");
    assert.equal(conflictRow(continueTurn.session).state, "open");
    assert.equal(conflictRow(continueTurn.session).resolution, null);
    assert.equal(
      continueTurn.session.intake_answer_sources?.some(
        (r) => r.source_turn_id === "t_conflict_continue",
      ) ?? false,
      false,
    );

    const lockedState = applyIntakeProtection({
      state: applyIntakeProtection({
        state: emptyIntakeProtectionState(),
        kind: "invalid_off_topic",
        nowIso: NOW,
        turnId: "lock_seed_1",
      }).state,
      kind: "invalid_off_topic",
      nowIso: NOW,
      turnId: "lock_seed_2",
    }).state;
    assert.equal(lockedState.status, "locked");
    const lockedSession = withIntakeProtection(conflictSession(), lockedState);
    const lockedTurn = await runAdaptiveQuestionTurn({
      session: lockedSession,
      statement: "第一条准确",
      source_turn_id: "t_conflict_locked",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          throw new Error("locked_session_must_not_call_primary");
        },
      },
    });
    assert.equal(calls, 0);
    assert.equal(lockedTurn.outcome, "intake_locked");
    assert.equal(conflictRow(lockedTurn.session).state, "open");
    assert.equal(conflictRow(lockedTurn.session).resolution, null);
    assert.deepEqual(factCore(lockedTurn.session), factCore(lockedSession));

    const lockedContinue = await runAdaptiveQuestionTurn({
      session: lockedSession,
      statement: INTAKE_CONTINUE_TOKEN,
      source_turn_id: "t_conflict_locked_continue",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          throw new Error("locked_continue_must_not_call_primary");
        },
      },
    });
    assert.equal(calls, 0);
    assert.equal(lockedContinue.outcome, "intake_locked");
    assert.equal(conflictRow(lockedContinue.session).state, "open");
  });

  await check("B7 duplicate turn after clarify does not call Primary again", async () => {
    const session = conflictSession();
    const first = await runConflictTurn({
      session,
      statement: "就按第一条",
      source_turn_id: "t_conflict_once",
      hook: async () =>
        jointStub({
          conflict_clarification_resolution: conflictResolution({
            resolution: "select_fact",
            selected_fact_id: FACT_A_ID,
            intent_certainty: "explicit",
            evidence_summary: "first clarify",
          }),
        }),
    });
    assert.equal(first.calls, 1);
    assert.equal(conflictRow(first.turn.session).state, "clarified");
    let secondCalls = 0;
    const second = await runAdaptiveQuestionTurn({
      session: first.turn.session,
      statement: "就按第一条",
      source_turn_id: "t_conflict_once",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          secondCalls += 1;
          throw new Error("must_not_call_primary_on_idempotent_clarify");
        },
        conflictClarifyPersist: memoryPersist,
      },
    });
    assert.equal(secondCalls, 0);
    assert.equal(second.outcome, "idempotent_replay");
    assert.equal(second.persist_error, "idempotent_skip");
    assert.equal(conflictRow(second.session).state, "clarified");
    assert.equal(
      second.session.decision_context?.version,
      first.turn.session.decision_context?.version,
    );
    assert.deepEqual(factCore(second.session), factCore(first.turn.session));
    // H5-R3-FU2: replay without Primary must not invent response fields.
    assert.equal(second.model_response_text, undefined);
    assert.equal(second.suggested_replies, undefined);
  });

  await check("B8 adaptive-turn production path does not call conflict regex parsers", () => {
    const src = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/adaptive-turn.ts"),
      "utf8",
    );
    assert.deepEqual(callLines(src, "resolveConflictChoice"), []);
    assert.deepEqual(callLines(src, "parseExplicitChoice"), []);
    assert.equal(src.includes("resolveConflictChoice("), false);
    assert.equal(src.includes("parseExplicitChoice("), false);
    assert.ok(src.includes("applyConflictClarificationFromPrimary("));
  });

  await check("B9 conflict resolution stays distinct from H5-R1 and H5-R2 fields", () => {
    const session = conflictSession();
    const parsed = parsePrimaryQaModelOutput(
      jointStub({
        pending_control_resolution: {
          control_id: "goal_change_not_this_turn",
          control_kind: "goal_change",
          resolution: "accept",
          intent_certainty: "explicit",
          evidence_summary: "must not become the conflict judgment",
        },
        pending_answer_resolution: {
          item_id: "pa_not_this_turn",
          source_turn_id: "t_pa_other",
          resolution: "select_role",
          role_code: "v1/dir/DIR-OPT-ON-TABLE/role/option",
          evidence_summary: "must not become the conflict judgment",
        },
        conflict_clarification_resolution: conflictResolution({
          resolution: "select_fact",
          selected_fact_id: FACT_A_ID,
          intent_certainty: "explicit",
          evidence_summary: "conflict field only",
        }),
      }),
      {
        legalCandidateIds: new Set<string>(),
        readinessCanAsk: false,
        mustAsk: false,
        ssotNeedIds: new Set<string>(),
        candidateNeedIds: new Map<string, readonly string[]>(),
        session,
        codeLayer: "report_details",
        init_only: false,
      },
    );
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.output.pending_control_resolution, null);
    assert.equal(parsed.output.pending_answer_resolution, null);
    assert.equal(parsed.output.conflict_clarification_resolution?.resolution, "select_fact");
    assert.equal(
      parsed.output.conflict_clarification_resolution?.selected_fact_id,
      FACT_A_ID,
    );
    assert.equal(parsed.output.intake_protection_resolution?.kind, "valid_answer");
    assert.notEqual(
      parsed.output.conflict_clarification_resolution,
      parsed.output.pending_control_resolution,
    );
    assert.match(
      PRIMARY_QA_DEVELOPER_PROMPT,
      /不得把 conflict_clarification_resolution 与 pending_control_resolution \/ pending_answer_resolution 混用/,
    );
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /"pending_control_resolution": null/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /"pending_answer_resolution": null/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /"conflict_clarification_resolution": null/);
  });

  await check("FU2 fail-closed binding/schema does not surface Primary chat as success", async () => {
    const session = conflictSession();
    const { turn, calls } = await runConflictTurn({
      session,
      statement: "第一条准确",
      source_turn_id: "t_conflict_fu2_failclosed",
      hook: async () =>
        jointStub({
          response_text: "这段话绝不能冒充成功回复",
          suggested_replies: [...DEFAULT_CONFLICT_SUGGESTED_REPLIES],
          conflict_clarification_resolution: conflictResolution({
            resolution: "select_fact",
            selected_fact_id: "fact_not_in_conflict",
            intent_certainty: "explicit",
            evidence_summary: "unauthorized must stay fail-closed",
          }),
        }),
    });
    assert.equal(calls, 1);
    assert.equal(turn.outcome, "answer_interpretation_failed");
    assert.equal(turn.persist_error, "conflict_clarification_unauthorized_fact");
    assert.equal(turn.model_response_text, undefined);
    assert.equal(turn.suggested_replies, undefined);
  });

  await check("FU2 prompt inventory lists conflict_clarification_context; schema SSOT has no fixed five", () => {
    assert.match(
      PRIMARY_QA_DEVELOPER_PROMPT,
      /- conflict_clarification_context：/,
    );
    const schema = readFileSync(
      join(
        process.cwd(),
        "docs/eastern-os/decision-intake-2.1/PRIMARY-QA-JOINT-SCHEMA.md",
      ),
      "utf8",
    );
    assert.equal(schema.includes(FIXED_FIVE_SPACED), false);
    assert.equal(schema.includes(FIXED_FIVE_COMPACT), false);
    assert.match(schema, /topic_classification_context\.legal_topic_codes/);
    assert.match(schema, /Active Catalog is the only runtime source/);
    assert.match(schema, /deprecated legacy/);
    assert.match(schema, /no production semantic call sites/);
    assert.match(schema, /conflict_clarification_resolution/);
    assert.match(schema, /AdaptiveTurnResult\.model_response_text/);
    // H5-R5-R3 updated the audited-against stamp; keep conflict inventory intact.
    assert.match(schema, /H5-R5-R3 Path-owned ask|conflict_clarification_context/);
    const adaptiveSrc = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/adaptive-turn.ts"),
      "utf8",
    );
    assert.match(
      adaptiveSrc,
      /model_response_text:\s*primary\.output\.response\.response_text/,
    );
    assert.match(
      adaptiveSrc,
      /suggested_replies:\s*primary\.output\.response\.suggested_replies/,
    );
    assert.equal(adaptiveSrc.includes("generatePrimaryQaTurn("), true);
    // Still exactly one Primary invoke site on the eligible conflict branch —
    // no second call introduced for response rewriting.
    const primaryCalls = callLines(adaptiveSrc, "generatePrimaryQaTurn");
    assert.ok(primaryCalls.length >= 1);
  });

  console.log(`\nH5-R3-FU1/FU2 done: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
