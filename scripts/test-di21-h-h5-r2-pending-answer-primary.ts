/**
 * DI21-H H5-R2 — Primary Agent Work Protocol & Pending Answer Semantic Ownership.
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r2-pending-answer-primary.ts
 *
 * Semantic samples in production-path checks are evaluation inputs for Primary-driven
 * structured resolution. They must NOT be copied into production keyword tables.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import {
  PRIMARY_AGENT_WORK_PROTOCOL_MARKER,
  PRIMARY_QA_DEVELOPER_PROMPT,
} from "../lib/poju/decision-intake/primary-qa-developer-prompt";
import {
  parsePrimaryQaModelOutput,
  PRIMARY_QA_CALL_TYPE,
} from "../lib/poju/decision-intake/primary-qa-model";
import {
  authorizePendingAnswerResolution,
  buildPendingAnswerContextPayload,
  parsePendingAnswerResolution,
} from "../lib/poju/decision-intake/pending-answer-resolution-primary";
import { buildClarificationPlan } from "../lib/poju/decision-intake/pending-answer-resolution";
import { formalBlueprintTopicPackCodes } from "../lib/poju/decision-intake/topic-hypothesis";
import type {
  AdaptiveQuestionPlan,
  PendingAnswerResolution,
  UnderstandingState,
  UnresolvedAnswerItem,
  UnresolvedAnswerReason,
} from "../lib/poju/decision-intake/types";
import type { DecisionContext } from "../lib/poju/decision-context/types";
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

const NOW = "2026-12-10T09:00:00.000Z";
const SESSION_ID = "s_h5r2";
const CODE_A = "v1/dir/DIR-STATUS-QUO/role/status_quo";
const CODE_B = "v1/dir/DIR-OPT-ON-TABLE/role/option";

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

function draftDc(): DecisionContext {
  return {
    context_id: "c_h5r2",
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
      dirRow("DIR-OPT-CONSTRAINTS", ["hard_constraint"]),
    ],
    conflicts: [],
    content_hash: null,
    created_at: NOW,
    updated_at: NOW,
  };
}

function bareSession(dc: DecisionContext): POJUSessionState {
  return {
    session_id: SESSION_ID,
    device_id: "dev_h5r2",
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

function baseSession(): POJUSessionState {
  const rebuilt = ensureDecisionBlueprint(bareSession(draftDc()), {
    now: NOW,
    recompute_scope: true,
    confirmed_topic_codes: ["career"],
  });
  assert.equal(formalBlueprintTopicPackCodes(rebuilt.blueprint).ok, true);
  const bp = rebuilt.blueprint;
  const understanding: UnderstandingState = {
    understanding_id: "u_h5r2",
    session_id: SESSION_ID,
    context_id: bp.context_id,
    context_version: rebuilt.session.decision_context!.version,
    blueprint_version: bp.blueprint_version,
    built_at: NOW,
    current_understanding: {
      summary: "h5r2",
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
    budget: budget(),
    last_answer_event_id: null,
    last_sent_question: null,
    investigation_path: undefined,
  };
  return {
    ...rebuilt.session,
    decision_understanding: understanding,
    adaptive_ask_plan: null,
  };
}

function lastSentPlan(plan: AdaptiveQuestionPlan): UnderstandingState["last_sent_question"] {
  return {
    plan_id: plan.plan_id,
    direction_id: plan.direction_id,
    ddr_ids: [...plan.ddr_ids],
    dir_ids: [...plan.dir_ids],
    fact_role_codes: [...plan.fact_role_codes],
    question_text: plan.question_text,
    asked_at: NOW,
  };
}

function unresolvedItem(input: {
  item_id: string;
  source_turn_id: string;
  reason: UnresolvedAnswerReason;
  semantic_kind?: UnresolvedAnswerItem["semantic_kind"];
  certainty?: UnresolvedAnswerItem["certainty"];
  text?: string;
  source_statement?: string;
  source_quote?: string;
  authorized_role_codes?: string[];
  attempts?: number;
  /** H5-R5-R1: Primary Constraint metadata preserved on pending items. */
  constraint_category?: UnresolvedAnswerItem["constraint_category"];
  rigidity?: UnresolvedAnswerItem["rigidity"];
}): UnresolvedAnswerItem {
  const semantic_kind = input.semantic_kind ?? "reality_fact";
  const certainty =
    input.certainty ??
    (input.reason === "unclear_certainty"
      ? "unclear"
      : input.reason === "estimated_constraint_not_persistable"
        ? "estimated"
        : "explicit");
  const source_statement =
    input.source_statement ?? "我目前仍在职，也可能先看看其他选项。";
  const text = input.text ?? source_statement;
  const source_quote = input.source_quote ?? text;
  assert.ok(
    source_statement.includes(source_quote),
    "source_quote must ground in source_statement for test fixtures",
  );
  return {
    item_id: input.item_id,
    source_turn_id: input.source_turn_id,
    text,
    semantic_kind,
    certainty,
    reason: input.reason,
    sent_question_id: "plan_orig",
    authorized_role_codes: input.authorized_role_codes ?? [CODE_A, CODE_B],
    authorized_dir_ids: ["DIR-STATUS-QUO", "DIR-OPT-ON-TABLE"],
    source_statement,
    source_quote,
    attempts: input.attempts ?? 0,
    ...(semantic_kind === "constraint"
      ? {
          // Default Primary-legal metadata for R2 constraint fixtures (not regex).
          constraint_category: input.constraint_category ?? "financial",
          rigidity: input.rigidity ?? "hard",
        }
      : {}),
  };
}

function attachPending(
  session: POJUSessionState,
  items: UnresolvedAnswerItem[],
): { session: POJUSessionState; resolving: UnresolvedAnswerItem } {
  const source_turn_id = items[0]!.source_turn_id;
  const seed: PendingAnswerResolution = {
    status: "pending",
    source_turn_id,
    original_statement: items[0]!.source_statement ?? items[0]!.text,
    original_classification: "vague_answer",
    unresolved_items: items,
    rejected_items: [],
    authorized_role_codes: items[0]!.authorized_role_codes,
    authorized_dir_ids: items[0]!.authorized_dir_ids ?? [],
    sent_question_id: items[0]!.sent_question_id,
    clarification_plan: null,
    clarification_plan_id: null,
    resolving_item_id: items[0]!.item_id,
    source_turn_ids: [source_turn_id],
  };
  const resolving = items[0]!;
  const plan = buildClarificationPlan({
    session,
    pending: seed,
    now: NOW,
    item: resolving,
  });
  assert.ok(plan, "clarification plan required for test session");
  const pending: PendingAnswerResolution = {
    ...seed,
    clarification_plan: plan,
    clarification_plan_id: plan.plan_id,
    resolving_item_id: resolving.item_id,
  };
  const u = session.decision_understanding!;
  return {
    session: {
      ...session,
      pending_answer_resolution: pending,
      adaptive_ask_plan: plan,
      decision_understanding: {
        ...u,
        last_sent_question: lastSentPlan(plan),
        next_question_plan: plan,
      },
    },
    resolving,
  };
}

function jointStub(pending_answer_resolution: unknown) {
  return {
    answer_interpretation: {
      classification: "clear_answer",
      extracted_items: [],
      unresolved_aspects: [],
      explanation: "pending answer clarify turn",
    },
    understanding: {
      current_understanding_narrative:
        "用户正在回应待澄清回答项；本轮只处理 Pending Answer 判决，不新增调查事实。",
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
      current_focus: "pending_answer_clarify",
      selected_need_id: null,
      formal_question: null,
      selection_reason: "awaiting_pending_answer_resolution",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      topic_hypothesis: {
        primary_topic_code: null,
        secondary_topic_codes: [],
        confidence: "low",
        evidence_summary: "clarify",
        stakeholder_relevance: "uncertain",
      },
      next_focus_hints: [],
    },
    question_preferences: [],
    response: {
      response_text: "我先确认你对这条信息的态度，再继续调查。",
      suggested_replies: [
        { label: "确认", value: "是的，就是这个意思" },
        { label: "不确定", value: "我还不太确定" },
        { label: "跳过", value: "先跳过这一项" },
      ],
    },
    pending_control_resolution: null,
    pending_answer_resolution,
    intake_protection_resolution: {
      kind: "valid_answer",
      evidence_summary: "h5_r2_regression_default_valid_answer",
    },
    conflict_clarification_resolution: null,
  };
}

function judgment(
  item: UnresolvedAnswerItem,
  resolution: string,
  extra?: { role_code?: string | null; evidence_summary?: string },
) {
  return {
    item_id: item.item_id,
    source_turn_id: item.source_turn_id,
    resolution,
    role_code: extra?.role_code ?? null,
    evidence_summary: extra?.evidence_summary ?? "structured sample",
  };
}

async function memoryPersist(
  _prev: POJUSessionState,
  next: POJUSessionState,
): Promise<{ session: POJUSessionState; committed: boolean }> {
  return { session: next, committed: true };
}

function resolvingItem(session: POJUSessionState): UnresolvedAnswerItem {
  const p = session.pending_answer_resolution!;
  const id = p.resolving_item_id ?? p.unresolved_items[0]!.item_id;
  return p.unresolved_items.find((i) => i.item_id === id)!;
}

async function clarifyTurn(
  session: POJUSessionState,
  source_turn_id: string,
  resolutionPayload: unknown,
  opts?: {
    primaryQaModel?: () => Promise<unknown>;
    statement?: string;
  },
) {
  const item = resolvingItem(session);
  let primaryCalls = 0;
  const turn = await runAdaptiveQuestionTurn({
    session,
    statement: opts?.statement ?? "用户澄清回复",
    source_turn_id,
    now: NOW,
    locale: "zh",
    test_hooks: {
      primaryQaModel:
        opts?.primaryQaModel ??
        (async () => {
          primaryCalls += 1;
          return jointStub(resolutionPayload);
        }),
      pendingBindPersist: memoryPersist,
    },
  });
  if (!opts?.primaryQaModel) {
    (turn as { primaryCalls?: number }).primaryCalls = primaryCalls;
  }
  return turn;
}

async function main() {
  console.log("\n=== DI21-H H5-R2 Pending Answer Primary ===\n");

  await check("prompt/protocol: H5-R2 + H5-R1 markers and pending fields", () => {
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /pending_answer_resolution/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /pending_answer_context/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /PRIMARY_AGENT_WORK_PROTOCOL_H5_R2/);
    assert.match(
      PRIMARY_QA_DEVELOPER_PROMPT,
      new RegExp(PRIMARY_AGENT_WORK_PROTOCOL_MARKER),
    );
    const modelSrc = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/primary-qa-model.ts"),
      "utf8",
    );
    assert.match(modelSrc, /pending_answer_context/);
    assert.equal(PRIMARY_QA_CALL_TYPE, "decision_intake_primary_qa");
  });

  await check("authorize + parse: role select and structural failures", () => {
    const item = unresolvedItem({
      item_id: "t1#0",
      source_turn_id: "t1",
      reason: "unlocated_role_code",
    });
    const ok = authorizePendingAnswerResolution(
      {
        item_id: item.item_id,
        source_turn_id: item.source_turn_id,
        resolution: "select_role",
        role_code: CODE_A,
        evidence_summary: "picked authorized role",
      },
      item,
    );
    assert.equal(ok.ok, true);
    if (ok.ok) assert.equal(ok.choice.type, "role");

    const forged = authorizePendingAnswerResolution(
      judgment(item, "select_role", {
        role_code: "v1/dir/DIR-NOT/role/ghost",
      }),
      item,
    );
    assert.equal(forged.ok, false);
    if (!forged.ok) assert.equal(forged.reason, "unauthorized");

    assert.equal(
      authorizePendingAnswerResolution(judgment(item, "explicit"), item).ok,
      false,
    );
    assert.equal(
      authorizePendingAnswerResolution(
        { ...judgment(item, "select_role", { role_code: CODE_A }), item_id: "x" },
        item,
      ).ok,
      false,
    );
    assert.equal(
      authorizePendingAnswerResolution(null, item).ok,
      false,
    );
    if (authorizePendingAnswerResolution(null, item).ok === false) {
      assert.equal(
        authorizePendingAnswerResolution(null, item).reason,
        "primary_missing",
      );
    }

    const roleReq = parsePendingAnswerResolution({
      ...judgment(item, "select_role"),
      role_code: null,
    });
    assert.equal(roleReq.ok, false);
    const roleForbidden = parsePendingAnswerResolution({
      ...judgment(item, "explicit"),
      role_code: CODE_A,
    });
    assert.equal(roleForbidden.ok, false);
    const badEnum = parsePendingAnswerResolution(judgment(item, "not_a_resolution"));
    assert.equal(badEnum.ok, false);
  });

  await check("parse: strict role_code schema (missing / malformed / empty)", () => {
    const item = unresolvedItem({
      item_id: "rc#0",
      source_turn_id: "rc_src",
      reason: "unlocated_role_code",
    });
    const base = {
      item_id: item.item_id,
      source_turn_id: item.source_turn_id,
      evidence_summary: "schema sample",
    };
    for (const res of ["refuse", "unclear", "unrelated"] as const) {
      const missing = parsePendingAnswerResolution({ ...base, resolution: res });
      assert.equal(missing.ok, false, `missing role_code on ${res}`);
      if (!missing.ok) {
        assert.match(missing.reason, /missing_role_code/);
      }
    }
    for (const bad of [123, {}, [], "", " ", true, false] as const) {
      const parsed = parsePendingAnswerResolution({
        ...base,
        resolution: "refuse",
        role_code: bad as unknown as string,
      });
      assert.equal(parsed.ok, false, `malformed role_code=${JSON.stringify(bad)}`);
      if (!parsed.ok) {
        assert.match(parsed.reason, /invalid_role_code|missing_role_code/);
      }
    }
    const nullOk = parsePendingAnswerResolution({
      ...base,
      resolution: "refuse",
      role_code: null,
    });
    assert.equal(nullOk.ok, true);
    if (nullOk.ok) {
      assert.equal(nullOk.value!.role_code, null);
      assert.equal(nullOk.value!.resolution, "refuse");
    }
    const selectOk = parsePendingAnswerResolution({
      ...base,
      resolution: "select_role",
      role_code: CODE_A,
    });
    assert.equal(selectOk.ok, true);
    if (selectOk.ok) {
      assert.equal(selectOk.value!.role_code, CODE_A);
    }
    const selectNull = parsePendingAnswerResolution({
      ...base,
      resolution: "select_role",
      role_code: null,
    });
    assert.equal(selectNull.ok, false);
    const selectEmpty = parsePendingAnswerResolution({
      ...base,
      resolution: "select_role",
      role_code: "",
    });
    assert.equal(selectEmpty.ok, false);
    const selectWs = parsePendingAnswerResolution({
      ...base,
      resolution: "select_role",
      role_code: "   ",
    });
    assert.equal(selectWs.ok, false);
  });

  await check("authorize: refuse / unclear / unrelated / certainty / constraint / definition", () => {
    const roleItem = unresolvedItem({
      item_id: "t1#0",
      source_turn_id: "t1",
      reason: "unlocated_role_code",
    });
    assert.equal(
      authorizePendingAnswerResolution(judgment(roleItem, "refuse"), roleItem).reason,
      "refused",
    );
    assert.equal(
      authorizePendingAnswerResolution(judgment(roleItem, "unclear"), roleItem).reason,
      "unclear",
    );
    assert.equal(
      authorizePendingAnswerResolution(judgment(roleItem, "unrelated"), roleItem).reason,
      "unrelated",
    );
    assert.equal(
      authorizePendingAnswerResolution(
        judgment(roleItem, "cannot_determine"),
        roleItem,
      ).ok,
      true,
    );

    const certItem = unresolvedItem({
      item_id: "t2#0",
      source_turn_id: "t2",
      reason: "unclear_certainty",
    });
    for (const res of ["explicit", "estimated", "cannot_determine"] as const) {
      const auth = authorizePendingAnswerResolution(judgment(certItem, res), certItem);
      assert.equal(auth.ok, true, res);
    }
    assert.equal(
      authorizePendingAnswerResolution(judgment(certItem, "select_role", { role_code: CODE_A }), certItem)
        .ok,
      false,
    );

    const cstItem = unresolvedItem({
      item_id: "t3#0",
      source_turn_id: "t3",
      reason: "estimated_constraint_not_persistable",
      semantic_kind: "constraint",
      text: "每月最多能亏两万。",
      source_statement: "每月最多能亏两万。",
      authorized_role_codes: [CODE_B],
    });
    for (const [res, confirmed, still] of [
      ["confirm_constraint", true, false],
      ["keep_estimate", false, false],
      ["still_uncertain", false, true],
    ] as const) {
      const auth = authorizePendingAnswerResolution(judgment(cstItem, res), cstItem);
      assert.equal(auth.ok, true, res);
      if (auth.ok && auth.choice.type === "constraint_confirm") {
        assert.equal(auth.choice.confirmed, confirmed);
        assert.equal(auth.choice.still_uncertain, still);
      }
    }

    const defStmtUnit = "把决策问题改成是否立刻辞职。";
    const defItem = unresolvedItem({
      item_id: "t4#0",
      source_turn_id: "t4",
      reason: "definition_patch_not_persistable",
      semantic_kind: "definition_patch",
      text: defStmtUnit,
      source_statement: defStmtUnit,
      source_quote: defStmtUnit,
      authorized_role_codes: [CODE_A],
      raw_role_code_hint: CODE_A,
    });
    assert.equal(
      authorizePendingAnswerResolution(judgment(defItem, "definition_as_fact"), defItem).ok,
      true,
    );
    assert.equal(
      authorizePendingAnswerResolution(judgment(defItem, "refuse"), defItem).reason,
      "refused",
    );
    assert.equal(
      authorizePendingAnswerResolution(judgment(defItem, "unclear"), defItem).reason,
      "unclear",
    );
  });

  await check("buildPendingAnswerContextPayload fields", () => {
    const stmt = "可能先做咨询，也可能做代运营。";
    const item1 = unresolvedItem({
      item_id: "ts#0",
      source_turn_id: "ts",
      reason: "unlocated_role_code",
      text: "可能先做咨询，",
      source_statement: stmt,
      source_quote: "可能先做咨询，",
    });
    const item2 = unresolvedItem({
      item_id: "ts#1",
      source_turn_id: "ts",
      reason: "unlocated_role_code",
      text: "也可能做代运营。",
      source_statement: stmt,
      source_quote: "也可能做代运营。",
    });
    const { session } = attachPending(baseSession(), [item1, item2]);
    const ctx = buildPendingAnswerContextPayload(session);
    assert.ok(ctx);
    assert.equal(ctx!.requires_pending_answer_resolution, true);
    assert.deepEqual(
      ctx!.authorized_role_options.map((o) => o.role_code).sort(),
      [CODE_A, CODE_B].sort(),
    );
    assert.deepEqual(ctx!.sibling_pending_item_ids, ["ts#1"]);
    assert.ok(ctx!.clarification_question_text.length > 8);
  });

  await check("parsePrimaryQaModelOutput binds pending_answer_resolution when active", () => {
    const item = unresolvedItem({
      item_id: "tp#0",
      source_turn_id: "tp",
      reason: "unlocated_role_code",
    });
    const { session } = attachPending(baseSession(), [item]);
    const opts = {
      legalCandidateIds: new Set<string>(),
      readinessCanAsk: false,
      mustAsk: false,
      ssotNeedIds: new Set<string>(),
      candidateNeedIds: new Map<string, readonly string[]>(),
      session,
      codeLayer: null,
      init_only: false,
    };
    const good = parsePrimaryQaModelOutput(
      jointStub(judgment(item, "select_role", { role_code: CODE_A })),
      opts,
    );
    assert.equal(good.ok, true);
    if (good.ok) {
      assert.equal(good.output.pending_answer_resolution?.resolution, "select_role");
    }
    const missing = parsePrimaryQaModelOutput(jointStub(null), opts);
    assert.equal(missing.ok, true);
    if (missing.ok) {
      assert.equal(missing.output.pending_answer_resolution, null);
      assert.match(String(missing.preference_error ?? ""), /pending_answer_resolution/);
    }
  });

  await check("production: select_role binds DC and clears pending", async () => {
    const item = unresolvedItem({
      item_id: "bind#0",
      source_turn_id: "bind_src",
      reason: "unlocated_role_code",
    });
    const { session } = attachPending(baseSession(), [item]);
    const v0 = session.decision_context!.version;
    let primaryCalls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session,
      statement: "选第一个",
      source_turn_id: "clar_bind_1",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          primaryCalls += 1;
          return jointStub(
            judgment(item, "select_role", { role_code: CODE_A, evidence_summary: "role A" }),
          );
        },
        pendingBindPersist: memoryPersist,
      },
    });
    assert.equal(primaryCalls, 1);
    assert.ok(turn.session.decision_context!.version > v0);
    assert.equal(turn.session.pending_answer_resolution, null);
  });

  await check("production: unauthorized role fail-closed, no attempt bump", async () => {
    const item = unresolvedItem({
      item_id: "unauth#0",
      source_turn_id: "unauth_src",
      reason: "unlocated_role_code",
    });
    const { session } = attachPending(baseSession(), [item]);
    const attempts0 = resolvingItem(session).attempts ?? 0;
    let primaryCalls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session,
      statement: "随便编的角色",
      source_turn_id: "clar_unauth",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          primaryCalls += 1;
          return jointStub(
            judgment(item, "select_role", {
              role_code: "v1/dir/DIR-FAKE/role/nope",
              evidence_summary: "invented",
            }),
          );
        },
        pendingBindPersist: memoryPersist,
      },
    });
    assert.equal(primaryCalls, 1);
    assert.equal(turn.persist_error, "pending_answer_resolution_unauthorized");
    const after = resolvingItem(turn.session);
    assert.equal(after.attempts ?? 0, attempts0);
    assert.equal(turn.session.decision_context!.version, session.decision_context!.version);
  });

  await check("production: unclear bumps attempt; refuse rejects item", async () => {
    const item = unresolvedItem({
      item_id: "uc#0",
      source_turn_id: "uc_src",
      reason: "unlocated_role_code",
    });
    const { session: s0 } = attachPending(baseSession(), [item]);
    const unclear = await clarifyTurn(
      s0,
      "clar_unclear",
      judgment(item, "unclear", { evidence_summary: "not sure" }),
    );
    assert.match(String(unclear.persist_error ?? ""), /unresolved|closed_unclear/);
    assert.equal((resolvingItem(unclear.session).attempts ?? 0), 1);

    const { session: s1 } = attachPending(baseSession(), [item]);
    const refuse = await clarifyTurn(
      s1,
      "clar_refuse",
      judgment(item, "refuse", { evidence_summary: "declined" }),
    );
    assert.match(String(refuse.persist_error ?? ""), /rejected/);
    assert.ok((refuse.session.pending_answer_resolution?.rejected_items ?? []).length >= 1);
  });

  await check("production: unrelated + cannot_determine + certainty paths", async () => {
    const item = unresolvedItem({
      item_id: "unrel#0",
      source_turn_id: "unrel_src",
      reason: "unlocated_role_code",
    });
    const { session } = attachPending(baseSession(), [item]);
    const attempts0 = resolvingItem(session).attempts ?? 0;
    const unrelated = await clarifyTurn(
      session,
      "clar_unrel",
      judgment(item, "unrelated"),
    );
    assert.equal(unrelated.persist_error, "pending_answer_resolution_unrelated");
    assert.equal(resolvingItem(unrelated.session).attempts ?? 0, attempts0);

    const certStmt = "目前大概还在职吧。";
    const certItem = unresolvedItem({
      item_id: "cert#0",
      source_turn_id: "cert_src",
      reason: "unclear_certainty",
      text: certStmt,
      source_statement: certStmt,
      source_quote: certStmt,
      authorized_role_codes: [CODE_A],
    });
    const { session: cs } = attachPending(baseSession(), [certItem]);
    const explicit = await clarifyTurn(
      cs,
      "clar_explicit",
      judgment(certItem, "explicit"),
    );
    assert.ok(explicit.session.decision_context!.version > cs.decision_context!.version);

    const { session: cs2 } = attachPending(baseSession(), [certItem]);
    const estimated = await clarifyTurn(
      cs2,
      "clar_estimated",
      judgment(certItem, "estimated"),
    );
    assert.ok(estimated.session.decision_context!.version > cs2.decision_context!.version);

    const sibling = unresolvedItem({
      item_id: "cert#1",
      source_turn_id: "cert_src",
      reason: "unclear_certainty",
      text: "另外可能还会换城市。",
      source_statement: "目前大概还在职吧。另外可能还会换城市。",
      source_quote: "另外可能还会换城市。",
      authorized_role_codes: [CODE_A],
    });
    const { session: cs3 } = attachPending(baseSession(), [certItem, sibling]);
    const cannot = await clarifyTurn(
      cs3,
      "clar_cannot",
      judgment(certItem, "cannot_determine"),
    );
    const factsFromTurn = cannot.session.decision_context!.reality_facts.filter(
      (f) => f.source_turn_id === certItem.source_turn_id,
    );
    for (const f of factsFromTurn) {
      assert.equal(f.status, "unknown", `cannot_determine fact status=${f.status}`);
      assert.equal(
        f.verification_level,
        "none",
        `cannot_determine verification=${f.verification_level}`,
      );
      assert.notEqual(f.status, "unverified");
      assert.notEqual(f.verification_level, "user_asserted");
      assert.notEqual(f.verification_level, "user_estimate");
    }
    assert.equal(
      cannot.session.decision_context!.constraints.filter(
        (c) => c.source_turn_id === certItem.source_turn_id,
      ).length,
      0,
      "cannot_determine must not create Constraint",
    );
    const remaining = cannot.session.pending_answer_resolution?.unresolved_items ?? [];
    assert.ok(
      remaining.some((i) => i.item_id === sibling.item_id),
      "cannot_determine must preserve sibling pending item",
    );
    assert.equal(
      remaining.some((i) => i.item_id === certItem.item_id),
      false,
      "resolved cannot_determine item must leave the active queue",
    );
  });

  await check("production: constraint confirm / keep_estimate / repeated estimate write", async () => {
    const cstItem = unresolvedItem({
      item_id: "cst#0",
      source_turn_id: "cst_src",
      reason: "estimated_constraint_not_persistable",
      semantic_kind: "constraint",
      text: "每月最多能亏两万。",
      source_statement: "每月最多能亏两万。",
      authorized_role_codes: [CODE_B],
    });
    const { session: s0 } = attachPending(baseSession(), [cstItem]);
    const keep1 = await clarifyTurn(
      s0,
      "cst_keep_1",
      judgment(cstItem, "keep_estimate"),
    );
    assert.equal(keep1.persist_error, "pending_answer_resolution_unresolved");
    assert.equal(resolvingItem(keep1.session).attempts ?? 0, 1);

    const { session: s1 } = attachPending(baseSession(), [
      { ...cstItem, attempts: 1 },
    ]);
    const keep2 = await clarifyTurn(
      s1,
      "cst_keep_2",
      judgment(cstItem, "keep_estimate"),
    );
    assert.ok(keep2.session.decision_context!.version > s1.decision_context!.version);
    const estFact = keep2.session.decision_context!.reality_facts.find(
      (f) => f.source_turn_id === cstItem.source_turn_id,
    );
    assert.equal(estFact?.verification_level, "user_estimate");

    const { session: s2 } = attachPending(baseSession(), [cstItem]);
    const confirm = await clarifyTurn(
      s2,
      "cst_confirm",
      judgment(cstItem, "confirm_constraint"),
    );
    assert.ok(confirm.session.decision_context!.constraints.length >= 1);

    const { session: s3 } = attachPending(baseSession(), [cstItem]);
    const still = await clarifyTurn(
      s3,
      "cst_still",
      judgment(cstItem, "still_uncertain"),
    );
    assert.equal(still.persist_error, "pending_answer_resolution_unresolved");
    assert.equal(resolvingItem(still.session).reason, "unclear_certainty");
  });

  await check("production: definition_as_fact writes; refuse/unclear do not", async () => {
    const defStmt = "把决策问题改成是否立刻辞职。";
    const defItem = unresolvedItem({
      item_id: "def#0",
      source_turn_id: "def_src",
      reason: "definition_patch_not_persistable",
      semantic_kind: "definition_patch",
      text: defStmt,
      source_statement: defStmt,
      source_quote: defStmt,
      authorized_role_codes: [CODE_A],
      raw_role_code_hint: CODE_A,
    });
    const { session: s0 } = attachPending(baseSession(), [defItem]);
    const v0 = s0.decision_context!.version;
    const ok = await clarifyTurn(
      s0,
      "def_ok",
      judgment(defItem, "definition_as_fact"),
    );
    assert.ok(ok.session.decision_context!.version > v0);

    const { session: s1 } = attachPending(baseSession(), [defItem]);
    const bad = await clarifyTurn(s1, "def_ref", judgment(defItem, "refuse"));
    assert.equal(s1.decision_context!.version, bad.session.decision_context!.version);
  });

  await check("production: binding mismatch, missing resolution, invalid enum, hook throw", async () => {
    const item = unresolvedItem({
      item_id: "fc#0",
      source_turn_id: "fc_src",
      reason: "unlocated_role_code",
    });
    const { session } = attachPending(baseSession(), [item]);
    const wrongBind = await clarifyTurn(session, "fc_wrong", {
      ...judgment(item, "select_role", { role_code: CODE_A }),
      source_turn_id: "wrong_turn",
    });
    assert.match(
      String(wrongBind.persist_error ?? ""),
      /binding_mismatch|primary_missing/,
    );

    const missing = await clarifyTurn(session, "fc_missing", null);
    assert.match(String(missing.persist_error ?? ""), /primary_missing|primary_failed/);

    let primaryCalls = 0;
    const invalid = await runAdaptiveQuestionTurn({
      session,
      statement: "x",
      source_turn_id: "fc_invalid",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          primaryCalls += 1;
          return jointStub(judgment(item, "bogus_resolution"));
        },
        pendingBindPersist: memoryPersist,
      },
    });
    assert.equal(primaryCalls, 1);
    assert.match(
      String(invalid.persist_error ?? ""),
      /invalid_combination|primary_missing|primary_failed/,
    );

    const attempts0 = resolvingItem(session).attempts ?? 0;
    let throwCalls = 0;
    const thrown = await runAdaptiveQuestionTurn({
      session,
      statement: "x",
      source_turn_id: "fc_throw",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          throwCalls += 1;
          throw new Error("transport_down");
        },
        pendingBindPersist: memoryPersist,
      },
    });
    assert.equal(throwCalls, 1);
    assert.match(String(thrown.persist_error ?? ""), /primary_failed/);
    assert.equal(resolvingItem(thrown.session).attempts ?? 0, attempts0);
  });

  await check("production: one Primary per turn; unclear duplicate turn idempotent", async () => {
    const item = unresolvedItem({
      item_id: "idem#0",
      source_turn_id: "idem_src",
      reason: "unlocated_role_code",
    });
    const { session } = attachPending(baseSession(), [item]);
    let primaryCalls = 0;
    const first = await runAdaptiveQuestionTurn({
      session,
      statement: "还是不清楚",
      source_turn_id: "idem_turn",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          primaryCalls += 1;
          return jointStub(judgment(item, "unclear"));
        },
        pendingBindPersist: memoryPersist,
      },
    });
    assert.equal(primaryCalls, 1);
    const second = await runAdaptiveQuestionTurn({
      session: first.session,
      statement: "还是不清楚（重放）",
      source_turn_id: "idem_turn",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          primaryCalls += 1;
          throw new Error("must_not_second_primary");
        },
        pendingBindPersist: memoryPersist,
      },
    });
    assert.equal(second.outcome, "idempotent_replay");
    assert.equal(primaryCalls, 1);
  });

  await check("production: successful role bind replay — no second Primary or DC write", async () => {
    const item = unresolvedItem({
      item_id: "bind_replay#0",
      source_turn_id: "bind_replay_src",
      reason: "unlocated_role_code",
    });
    const { session } = attachPending(baseSession(), [item]);
    const v0 = session.decision_context!.version;
    const facts0 = session.decision_context!.reality_facts.length;
    let primaryCalls = 0;
    let persistCalls = 0;
    const first = await runAdaptiveQuestionTurn({
      session,
      statement: "选第一个角色",
      source_turn_id: "bind_replay_turn",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          primaryCalls += 1;
          return jointStub(
            judgment(item, "select_role", { role_code: CODE_A }),
          );
        },
        pendingBindPersist: async (prev, next) => {
          persistCalls += 1;
          return memoryPersist(prev, next);
        },
      },
    });
    assert.equal(primaryCalls, 1);
    assert.equal(persistCalls, 1);
    assert.ok(first.session.decision_context!.version > v0);
    const facts1 = first.session.decision_context!.reality_facts.length;
    assert.ok(facts1 > facts0);
    const second = await runAdaptiveQuestionTurn({
      session: first.session,
      statement: "选第一个角色（重放）",
      source_turn_id: "bind_replay_turn",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          primaryCalls += 1;
          throw new Error("must_not_second_primary_after_successful_bind");
        },
        pendingBindPersist: async (prev, next) => {
          persistCalls += 1;
          return memoryPersist(prev, next);
        },
      },
    });
    assert.equal(second.outcome, "idempotent_replay");
    assert.equal(primaryCalls, 1);
    assert.equal(persistCalls, 1);
    assert.equal(second.session.decision_context!.version, first.session.decision_context!.version);
    assert.equal(second.session.decision_context!.reality_facts.length, facts1);
  });

  await check("production: persist failure recoverable; retry succeeds without consuming turn", async () => {
    const item = unresolvedItem({
      item_id: "persist_fail#0",
      source_turn_id: "persist_fail_src",
      reason: "unlocated_role_code",
    });
    const { session } = attachPending(baseSession(), [item]);
    const attempts0 = resolvingItem(session).attempts ?? 0;
    const v0 = session.decision_context!.version;
    let primaryCalls = 0;
    const failed = await runAdaptiveQuestionTurn({
      session,
      statement: "选角色",
      source_turn_id: "persist_fail_turn",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          primaryCalls += 1;
          return jointStub(
            judgment(item, "select_role", { role_code: CODE_A }),
          );
        },
        pendingBindPersist: async () => ({
          session,
          committed: false,
          error: "injected_persist_failure",
        }),
      },
    });
    assert.equal(failed.outcome, "dc_persist_failed");
    assert.match(String(failed.persist_error ?? ""), /injected_persist_failure|persist/);
    assert.equal(failed.session.decision_context!.version, v0);
    assert.ok(failed.session.pending_answer_resolution);
    assert.equal(
      failed.session.pending_answer_resolution!.unresolved_items.some(
        (i) => i.item_id === item.item_id,
      ),
      true,
    );
    assert.equal(resolvingItem(failed.session).attempts ?? 0, attempts0);
    const clarifKey = `pending_answer_clarif:${session.session_id}:persist_fail_turn`;
    assert.equal(
      (failed.session.decision_context_idempotency_keys ?? []).includes(clarifKey),
      false,
      "persist failure must not consume clarification turn idempotency marker",
    );

    const retry = await runAdaptiveQuestionTurn({
      session: failed.session,
      statement: "选角色（重试）",
      source_turn_id: "persist_fail_turn",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          primaryCalls += 1;
          return jointStub(
            judgment(item, "select_role", { role_code: CODE_A }),
          );
        },
        pendingBindPersist: memoryPersist,
      },
    });
    assert.equal(primaryCalls, 2, "retry after persist failure must call Primary again");
    assert.ok(retry.session.decision_context!.version > v0);
    assert.equal(
      (retry.session.pending_answer_resolution?.unresolved_items ?? []).some(
        (i) => i.item_id === item.item_id,
      ),
      false,
    );
  });

  await check("production: malformed role_code refuse/explicit fail-closed", async () => {
    const item = unresolvedItem({
      item_id: "malformed#0",
      source_turn_id: "malformed_src",
      reason: "unlocated_role_code",
    });
    const { session } = attachPending(baseSession(), [item]);
    const attempts0 = resolvingItem(session).attempts ?? 0;
    const v0 = session.decision_context!.version;
    const rejected0 =
      session.pending_answer_resolution?.rejected_items?.length ?? 0;

    const badRefuse = await clarifyTurn(session, "mal_refuse", {
      item_id: item.item_id,
      source_turn_id: item.source_turn_id,
      resolution: "refuse",
      role_code: 123,
      evidence_summary: "user refused but role_code is a number",
    });
    assert.match(String(badRefuse.persist_error ?? ""), /pending_answer_resolution_/);
    assert.equal(badRefuse.session.decision_context!.version, v0);
    assert.equal(resolvingItem(badRefuse.session).attempts ?? 0, attempts0);
    assert.equal(
      badRefuse.session.pending_answer_resolution?.rejected_items?.length ?? 0,
      rejected0,
      "malformed refuse must not rejectPendingItem",
    );
    assert.equal(
      badRefuse.session.pending_answer_resolution!.unresolved_items.some(
        (i) => i.item_id === item.item_id,
      ),
      true,
    );

    const certItem = unresolvedItem({
      item_id: "mal_explicit#0",
      source_turn_id: "mal_explicit_src",
      reason: "unclear_certainty",
      text: "我目前仍在职。",
      source_statement: "我目前仍在职。",
      authorized_role_codes: [CODE_A],
    });
    const { session: cs } = attachPending(baseSession(), [certItem]);
    const facts0 = cs.decision_context!.reality_facts.length;
    const badExplicit = await clarifyTurn(cs, "mal_explicit", {
      item_id: certItem.item_id,
      source_turn_id: certItem.source_turn_id,
      resolution: "explicit",
      // missing role_code property
      evidence_summary: "explicit but role_code omitted",
    });
    assert.match(String(badExplicit.persist_error ?? ""), /pending_answer_resolution_/);
    assert.equal(badExplicit.session.decision_context!.reality_facts.length, facts0);
    assert.equal(
      badExplicit.session.pending_answer_resolution!.unresolved_items.some(
        (i) => i.item_id === certItem.item_id,
      ),
      true,
    );
  });

  await check("production: multi-item resolve current, preserve sibling, advance", async () => {
    const src = "multi_src";
    const shared = "可能先做咨询，也可能做代运营。";
    const item1 = unresolvedItem({
      item_id: `${src}#0`,
      source_turn_id: src,
      reason: "unlocated_role_code",
      text: "可能先做咨询，",
      source_statement: shared,
      source_quote: "可能先做咨询，",
    });
    const item2 = unresolvedItem({
      item_id: `${src}#1`,
      source_turn_id: src,
      reason: "unlocated_role_code",
      text: "也可能做代运营。",
      source_statement: shared,
      source_quote: "也可能做代运营。",
    });
    const { session } = attachPending(baseSession(), [item1, item2]);
    assert.equal(session.pending_answer_resolution!.unresolved_items.length, 2);
    const first = await clarifyTurn(
      session,
      "multi_1",
      judgment(item1, "select_role", { role_code: CODE_A }),
    );
    const pending = first.session.pending_answer_resolution;
    assert.ok(pending);
    assert.equal(pending!.unresolved_items.length, 1);
    assert.equal(pending!.unresolved_items[0]!.item_id, item2.item_id);
    assert.ok(first.session.decision_context!.version > session.decision_context!.version);
  });

  await check("static: production has no legacy Pending Answer semantic parser calls", () => {
    const root = process.cwd();
    const adaptive = readFileSync(
      join(root, "lib/poju/decision-intake/adaptive-turn.ts"),
      "utf8",
    );
    assert.equal(adaptive.includes("parseClarificationRoleChoice("), false);
    assert.equal(adaptive.includes("parseCertaintyChoice("), false);
    assert.equal(adaptive.includes("parseConstraintConfirmChoice("), false);
    assert.equal(adaptive.includes("parseDefinitionPatchChoice("), false);
    assert.equal(adaptive.includes("isCannotDetermineSelection("), false);
    assert.match(adaptive, /authorizePendingAnswerResolution/);
    assert.match(adaptive, /pending_control_resolution/);
    assert.match(adaptive, /handlePendingAnswerResolutionTurn/);

    // Repository-wide call-site audit (definitions live only in pending-answer-resolution.ts;
    // test/fixture/temp references are allowed; production semantic path must not call).
    const skipDirs = new Set([
      "node_modules",
      ".next",
      ".git",
      "dist",
      "coverage",
      "temp",
    ]);
    const libFiles: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (skipDirs.has(name)) continue;
        const full = join(dir, name);
        const st = statSync(full);
        if (st.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(name)) libFiles.push(full);
      }
    };
    walk(join(root, "lib"));
    const patterns = [
      "parseClarificationRoleChoice",
      "parseCertaintyChoice",
      "parseConstraintConfirmChoice",
      "parseDefinitionPatchChoice",
      "isCannotDetermineSelection",
    ];
    for (const name of patterns) {
      const productionCalls: string[] = [];
      for (const file of libFiles) {
        const rel = file.slice(root.length + 1).replace(/\\/g, "/");
        if (rel.includes("pending-answer-resolution.ts")) continue;
        if (rel.includes("pending-answer-resolution-primary.ts")) continue;
        const text = readFileSync(file, "utf8");
        if (text.includes(`${name}(`)) {
          productionCalls.push(rel);
        }
      }
      assert.equal(
        productionCalls.length,
        0,
        `${name} production call sites: ${productionCalls.join(" | ") || "(none)"}`,
      );
    }
  });

  console.log(`\nH5-R2 results: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});