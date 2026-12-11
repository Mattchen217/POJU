/**
 * DI21-H H5-R5-R2 — Primary-owned goal-change target extraction.
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r5-r2-primary-goal-target-extraction-offline.ts
 *
 * Offline only — Primary test hooks; no Live / Luna / OpenRouter.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import {
  answerEventFromModelDraft,
  extractGroundedProposedDecisionTarget,
  GOAL_CHANGE_TARGET_QUOTE_REJECTION_INDEX,
} from "../lib/poju/decision-intake/answer-interpretation";
import { parseAndValidateModelAnswerDraft } from "../lib/poju/decision-intake/answer-interpretation-model";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import {
  buildIntakeControlPlan,
  nextPendingControlItem,
} from "../lib/poju/decision-intake/pending-intake-control";
import type {
  IntakeControlItem,
  ModelAnswerDraft,
  PendingIntakeControl,
  UnderstandingState,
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

const NOW = "2026-12-11T08:00:00.000Z";
const SESSION_ID = "s_h5r5r2";

function budget(): UnderstandingState["budget"] {
  return {
    soft_budget_limit: 12,
    hard_budget_limit: 15,
    session_asked_count: 2,
    review_cycle: 0,
    cycle_base_asked: 0,
    remaining_hard_budget: 13,
    depth_by_dir: {},
  };
}

function draftDc(): DecisionContext {
  return {
    context_id: "c_h5r5r2",
    version: 1,
    status: "draft",
    created_at: NOW,
    updated_at: NOW,
    definition: {
      concrete_event: null,
      stakes: null,
      desired_outcome: null,
      decision_question: "是否接受这份需要搬迁的 offer？",
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
    reality_facts: [],
    constraints: [],
    hypotheses: [],
    conflicts: [],
    dirs: [],
    content_hash: null,
  };
}

function bareSession(dc: DecisionContext): POJUSessionState {
  return {
    session_id: SESSION_ID,
    device_id: "dev_h5r5r2",
    original_question: dc.definition.decision_question ?? "decision?",
    messages: [
      {
        id: "m_user_0",
        role: "user",
        content: "我想换工作还要搬家",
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
    blueprint_change_log: [],
  } as POJUSessionState;
}

function withUnderstanding(
  rebuilt: ReturnType<typeof ensureDecisionBlueprint>,
): POJUSessionState {
  const bp = rebuilt.blueprint;
  const understanding: UnderstandingState = {
    understanding_id: "u_h5r5r2",
    session_id: SESSION_ID,
    context_id: bp.context_id,
    context_version: rebuilt.session.decision_context!.version,
    blueprint_version: bp.blueprint_version,
    built_at: NOW,
    current_understanding: {
      summary: "h5r5r2",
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
    last_sent_question: {
      plan_id: "plan_last",
      direction_id: "dir_last",
      ddr_ids: [],
      dir_ids: [...bp.dir_ids].slice(0, 2),
      fact_role_codes: [
        `v1/dir/${bp.dir_ids[0] ?? "DIR-DEF-QUESTION"}/role/user_stated_fact`,
      ],
      question_text: "请补充更多背景",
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

function sessionCareer(): POJUSessionState {
  const rebuilt = ensureDecisionBlueprint(bareSession(draftDc()), {
    now: NOW,
    recompute_scope: true,
    confirmed_topic_codes: ["career"],
  });
  return withUnderstanding(rebuilt);
}

function sessionWithGoalPending(opts?: {
  proposed_target?: string | null;
}): POJUSessionState {
  const s0 = sessionCareer();
  const u = s0.decision_understanding!;
  const last = u.last_sent_question!;
  const hasExplicit = opts && "proposed_target" in opts;
  const item: IntakeControlItem = {
    // Avoid `_rN` suffix — mintRevisedProposalItemId strips/reapplies that pattern.
    item_id: "goal_change_item_h5r5r2",
    kind: "goal_change",
    source_turn_id: "t_queue_goal",
    text: "用户提出更换决策目标",
    ...(hasExplicit
      ? opts!.proposed_target
        ? {
            proposed_decision_target: opts!.proposed_target,
            target_source_turn_id: "t_queue_goal",
            target_source_statement: opts!.proposed_target,
          }
        : {}
      : {
          proposed_decision_target: "是否应该先稳住现有工作再考虑搬迁？",
          target_source_turn_id: "t_queue_goal",
          target_source_statement: "是否应该先稳住现有工作再考虑搬迁？",
        }),
    sent_question_id: last.plan_id,
    authorized_role_codes: [...(last.fact_role_codes ?? [])],
    authorized_dir_ids: [...last.dir_ids],
    status: "pending",
    source_statement: "我想改一下决策目标",
    attempts: 0,
    proposal_origin_item_id: "goal_change_item_h5r5r2",
    proposal_revision: 1,
  };
  const control: PendingIntakeControl = {
    status: "pending",
    source_turn_id: "t_queue_goal",
    original_statement: item.text,
    original_classification: "goal_change",
    items: [item],
    clarification_plan: null,
    clarification_plan_id: null,
    resolving_item_id: item.item_id,
    entered_controlled_blueprint_update: false,
    original_decision_target:
      s0.decision_context?.definition.decision_question ?? null,
    last_resolved_turn_id: null,
  };
  const plan = buildIntakeControlPlan({
    session: s0,
    control,
    now: NOW,
    item,
  });
  return {
    ...s0,
    pending_intake_control: plan
      ? {
          ...control,
          clarification_plan: plan,
          clarification_plan_id: plan.plan_id,
        }
      : control,
  };
}

function goalDraft(input: {
  statement: string;
  target_quote: string | null;
  classification?: ModelAnswerDraft["classification"];
}): ModelAnswerDraft {
  return {
    classification: input.classification ?? "goal_change",
    extracted_items: input.target_quote
      ? [
          {
            text: input.target_quote,
            semantic_kind: "definition_patch",
            role_hint: null,
            role_code_hint: null,
            certainty: "explicit",
            source_quote: input.target_quote,
            constraint_category: null,
            rigidity: null,
            constraint_metadata_issue: null,
          },
        ]
      : [],
    unresolved_aspects: [],
    explanation: "h5r5r2",
    goal_change_target_quote: input.target_quote,
  };
}

function jointStub(input: {
  statement: string;
  resolution: unknown;
  goal_change_target_quote?: string | null;
  classification?: string;
}) {
  const quote =
    input.goal_change_target_quote !== undefined
      ? input.goal_change_target_quote
      : null;
  return {
    answer_interpretation: {
      classification: input.classification ?? "goal_change",
      extracted_items: [],
      unresolved_aspects: [],
      explanation: "h5r5r2 control",
      goal_change_target_quote: quote,
    },
    understanding: {
      current_understanding_narrative:
        "用户正在回应待确认的控制事项；本轮处理确认或修订，不伪造正式事实。",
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
      current_focus: "pending_control",
      selected_need_id: null,
      selected_candidate_id: null,
      selection_reason: "awaiting_control_resolution",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      topic_hypothesis: {
        primary_topic_code: null,
        secondary_topic_codes: [],
        confidence: "low",
        evidence_summary: "none",
        stakeholder_relevance: "uncertain",
      },
      next_focus_hints: [],
    },
    question_preferences: [],
    response: {
      response_text:
        `收到你的回复「${input.statement.slice(0, 40)}」。` +
        "我会按当前待确认控制事项继续处理，不会在确认前改动正式决策蓝图或调查范围。",
      suggested_replies: [],
    },
    pending_control_resolution: input.resolution,
    pending_answer_resolution: null,
    intake_protection_resolution: {
      kind: "valid_answer",
      evidence_summary: "h5_r5_r2_offline_default_valid_answer",
    },
    conflict_clarification_resolution: null,
  };
}

async function main() {
  console.log("\n=== DI21-H H5-R5-R2 Primary Goal Target Extraction (offline) ===\n");

  await check("A — Initial goal-change: Primary quote grounded without introducer", () => {
    const s = sessionCareer();
    const statement = "我想把决策目标改为是否应该先稳住现有工作再考虑搬迁";
    const target = "是否应该先稳住现有工作再考虑搬迁";
    const event = answerEventFromModelDraft({
      session: s,
      statement,
      source_turn_id: "t_initial_gc",
      draft: goalDraft({ statement, target_quote: target }),
    });
    assert.equal(event.classification, "goal_change");
    const item = event.control_items.find((i) => i.kind === "goal_change");
    assert.ok(item);
    assert.equal(item!.proposed_decision_target, target);
    assert.equal(item!.proposed_decision_target?.includes("我想把"), false);
    assert.equal(item!.target_source_turn_id, "t_initial_gc");
    assert.equal(item!.target_source_statement, statement);
    assert.equal(s.decision_context!.definition.decision_question, draftDc().definition.decision_question);
  });

  await check("B — Multilingual Primary quotes ground to exact source substrings", () => {
    const cases = [
      {
        lang: "zh",
        statement: "我想把决策目标改为是否立刻出国读书",
        quote: "是否立刻出国读书",
      },
      {
        lang: "en",
        statement: "I'd like to change the decision goal to whether I should accept the Seattle offer",
        quote: "whether I should accept the Seattle offer",
      },
      {
        lang: "es",
        statement:
          "Quiero cambiar el objetivo de decisión a si debo mudarme a Barcelona este año",
        quote: "si debo mudarme a Barcelona este año",
      },
    ];
    for (const c of cases) {
      const grounded = extractGroundedProposedDecisionTarget(
        goalDraft({ statement: c.statement, target_quote: c.quote }),
        c.statement,
      );
      assert.equal(
        grounded.proposed_decision_target,
        c.quote,
        `${c.lang} must accept Primary quote as exact source substring`,
      );
      assert.equal(grounded.rejections.length, 0, c.lang);
    }
  });

  await check("C — Null quote → awaiting_target; no Blueprint/DC change", () => {
    const s = sessionCareer();
    const bpBefore = JSON.stringify(s.decision_blueprint);
    const dqBefore = s.decision_context!.definition.decision_question;
    const statement = "我想换一个决策目标。";
    const event = answerEventFromModelDraft({
      session: s,
      statement,
      source_turn_id: "t_no_target",
      draft: goalDraft({ statement, target_quote: null }),
    });
    const item = event.control_items.find((i) => i.kind === "goal_change");
    assert.ok(item);
    assert.equal(item!.proposed_decision_target, undefined);
    assert.ok(event.notes.includes("goal_change_target_unresolved"));
    assert.equal(JSON.stringify(s.decision_blueprint), bpBefore);
    assert.equal(s.decision_context!.definition.decision_question, dqBefore);
  });

  await check("D — Ungrounded / paraphrased quote rejected; auditable", () => {
    const statement = "我想把决策目标改为是否立刻出国读书";
    const paraphrased = "whether to study abroad immediately";
    const grounded = extractGroundedProposedDecisionTarget(
      goalDraft({ statement, target_quote: paraphrased }),
      statement,
    );
    assert.equal(grounded.proposed_decision_target, undefined);
    assert.equal(grounded.rejections.length, 1);
    assert.equal(grounded.rejections[0]!.extracted_index, GOAL_CHANGE_TARGET_QUOTE_REJECTION_INDEX);
    assert.equal(grounded.rejections[0]!.reason, "source_quote_not_grounded");
    assert.equal(grounded.rejections[0]!.source_quote, paraphrased);

    const s = sessionCareer();
    const event = answerEventFromModelDraft({
      session: s,
      statement,
      source_turn_id: "t_ungrounded",
      draft: goalDraft({ statement, target_quote: paraphrased }),
    });
    const item = event.control_items.find((i) => i.kind === "goal_change");
    assert.equal(item!.proposed_decision_target, undefined);
    assert.ok(event.notes.some((n) => n.includes("source_quote_not_grounded")));
    const goalRej = event.grounding_rejections.filter(
      (r) => r.extracted_index === GOAL_CHANGE_TARGET_QUOTE_REJECTION_INDEX,
    );
    assert.equal(goalRej.length, 1, "no duplicate goal-quote rejection entries");
    assert.equal(goalRej[0]!.reason, "source_quote_not_grounded");

    // FU1: same invalid quote under clear_answer still audits; no new control item.
    const clearEvent = answerEventFromModelDraft({
      session: s,
      statement,
      source_turn_id: "t_ungrounded_clear",
      draft: goalDraft({
        statement,
        target_quote: paraphrased,
        classification: "clear_answer",
      }),
    });
    assert.equal(
      clearEvent.control_items.filter((i) => i.kind === "goal_change").length,
      0,
    );
    assert.equal(
      clearEvent.grounding_rejections.filter(
        (r) => r.extracted_index === GOAL_CHANGE_TARGET_QUOTE_REJECTION_INDEX,
      ).length,
      1,
    );
  });

  await check("E — Pending awaiting_target consumes same Primary response; one invoke", async () => {
    const s = sessionWithGoalPending({ proposed_target: null });
    const item = nextPendingControlItem(s.pending_intake_control!)!;
    assert.equal(item.proposed_decision_target, undefined);
    const newTarget = "是否应该先稳住现有工作再考虑搬迁";
    let calls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      statement: newTarget,
      source_turn_id: "t_await_target",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            statement: newTarget,
            goal_change_target_quote: newTarget,
            resolution: {
              control_id: item.item_id,
              control_kind: "goal_change",
              resolution: "accept",
              intent_certainty: "explicit",
              evidence_summary: "must not Apply while extracting target",
            },
          });
        },
      },
    });
    assert.equal(calls, 1);
    assert.notEqual(turn.persist_error, "goal_change_blueprint_updated");
    const next = nextPendingControlItem(turn.session.pending_intake_control!);
    assert.ok(next);
    assert.equal(next!.proposed_decision_target, newTarget);
    assert.equal(next!.target_source_turn_id, "t_await_target");
    assert.equal(next!.target_source_statement, newTarget);
    assert.equal(next!.status, "pending");
  });

  await check("F — Revision with grounded quote; provenance; no Blueprint Apply", async () => {
    const s = sessionWithGoalPending();
    const item = nextPendingControlItem(s.pending_intake_control!)!;
    const oldTarget = item.proposed_decision_target;
    const revised = "是否应该先完成现有项目再讨论搬家";
    const bpBefore = JSON.stringify(s.decision_blueprint);
    let calls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      statement: `我想改成${revised}`,
      source_turn_id: "t_revise",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            statement: `我想改成${revised}`,
            goal_change_target_quote: revised,
            resolution: {
              control_id: item.item_id,
              control_kind: "goal_change",
              resolution: "revise",
              intent_certainty: "explicit",
              evidence_summary: "revise proposed goal",
            },
          });
        },
      },
    });
    assert.equal(calls, 1);
    assert.equal(turn.persist_error, "pending_intake_control_goal_change_revised");
    assert.equal(JSON.stringify(turn.session.decision_blueprint), bpBefore);
    const next = nextPendingControlItem(turn.session.pending_intake_control!);
    assert.ok(next);
    assert.equal(next!.proposed_decision_target, revised);
    assert.notEqual(next!.proposed_decision_target, oldTarget);
    assert.notEqual(next!.item_id, item.item_id);
    assert.equal(next!.proposal_origin_item_id, item.item_id);
    assert.equal(next!.proposal_revision, 2);
    assert.equal(next!.last_revise_turn_id, "t_revise");
    assert.equal(next!.source_turn_id, item.source_turn_id);
  });

  await check("G — Invalid revision quote keeps old proposal; no Apply", async () => {
    const s = sessionWithGoalPending();
    const item = nextPendingControlItem(s.pending_intake_control!)!;
    const oldTarget = item.proposed_decision_target;
    const oldId = item.item_id;
    const bpBefore = JSON.stringify(s.decision_blueprint);
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      statement: "我想改成别的方向",
      source_turn_id: "t_revise_bad",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () =>
          jointStub({
            statement: "我想改成别的方向",
            goal_change_target_quote: "a paraphrased invented target",
            resolution: {
              control_id: item.item_id,
              control_kind: "goal_change",
              resolution: "revise",
              intent_certainty: "explicit",
              evidence_summary: "bad revise quote",
            },
          }),
      },
    });
    assert.equal(turn.persist_error, "pending_intake_control_goal_change_revise_unresolved");
    assert.equal(JSON.stringify(turn.session.decision_blueprint), bpBefore);
    const next = nextPendingControlItem(turn.session.pending_intake_control!);
    assert.ok(next);
    assert.equal(next!.item_id, oldId);
    assert.equal(next!.proposed_decision_target, oldTarget);
    assert.equal(next!.proposal_revision, 1);
  });

  await check("H — Valid target still requires explicit accept + explicit certainty", async () => {
    for (const scenario of [
      {
        label: "decline",
        resolution: "decline",
        certainty: "explicit",
        expect: "pending_intake_control_goal_change_declined",
      },
      {
        label: "qualified accept",
        resolution: "accept",
        certainty: "qualified",
        expect: null,
      },
      {
        label: "unrelated",
        resolution: "unrelated",
        certainty: "explicit",
        expect: "pending_intake_control_unrelated",
      },
    ] as const) {
      const s = sessionWithGoalPending();
      const item = nextPendingControlItem(s.pending_intake_control!)!;
      const dqBefore = s.decision_context!.definition.decision_question;
      const turn = await runAdaptiveQuestionTurn({
        session: s,
        statement: `reply_${scenario.label}`,
        source_turn_id: `t_confirm_${scenario.label}`,
        now: NOW,
        locale: "zh",
        test_hooks: {
          primaryQaModel: async () =>
            jointStub({
              statement: `reply_${scenario.label}`,
              goal_change_target_quote: null,
              resolution: {
                control_id: item.item_id,
                control_kind: "goal_change",
                resolution: scenario.resolution,
                intent_certainty: scenario.certainty,
                evidence_summary: scenario.label,
              },
            }),
        },
      });
      assert.notEqual(
        turn.persist_error,
        "goal_change_blueprint_updated",
        scenario.label,
      );
      if (scenario.expect) {
        assert.equal(turn.persist_error, scenario.expect, scenario.label);
      }
      assert.equal(
        turn.session.decision_context!.definition.decision_question,
        dqBefore,
        scenario.label,
      );
    }

    // Explicit accept + explicit certainty → Apply (still offline; no Live).
    const sOk = sessionWithGoalPending();
    const itemOk = nextPendingControlItem(sOk.pending_intake_control!)!;
    const bpBefore = JSON.stringify(sOk.decision_blueprint);
    const confirm = await runAdaptiveQuestionTurn({
      session: sOk,
      statement: "确认更换",
      source_turn_id: "t_confirm_ok",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () =>
          jointStub({
            statement: "确认更换",
            goal_change_target_quote: null,
            resolution: {
              control_id: itemOk.item_id,
              control_kind: "goal_change",
              resolution: "accept",
              intent_certainty: "explicit",
              evidence_summary: "confirm goal change",
            },
          }),
        intakeControlPersist: async (_p, next) => ({
          session: next,
          committed: true,
        }),
      },
    });
    assert.equal(
      confirm.persist_error,
      "goal_change_blueprint_updated",
      `outcome=${confirm.outcome} ask=${confirm.ask_error ?? ""} persist=${confirm.persist_error ?? ""}`,
    );
    assert.notEqual(JSON.stringify(confirm.session.decision_blueprint), bpBefore);
    assert.equal(
      confirm.session.decision_blueprint!.decision_question,
      itemOk.proposed_decision_target,
    );
  });

  await check("I — No production grammar fallback; parser contract", () => {
    const interp = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/answer-interpretation.ts"),
      "utf8",
    );
    assert.equal(interp.includes("GOAL_TARGET_INTRODUCER_RE"), false);
    assert.equal(interp.includes("goalChangeTargetFromClause"), false);
    assert.equal(interp.includes("改成|换成|改为"), false);
    assert.match(interp, /goal_change_target_quote/);
    assert.match(interp, /locateSourceQuote\(quote, statement\)/);

    const adaptive = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/adaptive-turn.ts"),
      "utf8",
    );
    assert.equal(adaptive.includes("GOAL_TARGET_INTRODUCER_RE"), false);
    assert.equal(adaptive.includes("goalChangeTargetFromClause"), false);
    // Three production call sites still go through extractGroundedProposedDecisionTarget.
    const extractHits = adaptive.split("extractGroundedProposedDecisionTarget(").length - 1;
    assert.equal(extractHits, 2, "awaiting_target + revise only in adaptive-turn");

    const missing = parseAndValidateModelAnswerDraft({
      classification: "clear_answer",
      extracted_items: [],
      unresolved_aspects: [],
      explanation: "legacy",
    });
    assert.equal(missing.ok, true);
    if (missing.ok) {
      assert.equal(missing.draft.goal_change_target_quote, null);
    }

    const badType = parseAndValidateModelAnswerDraft({
      classification: "clear_answer",
      extracted_items: [],
      unresolved_aspects: [],
      explanation: "bad",
      goal_change_target_quote: 42,
    });
    assert.equal(badType.ok, false);
    if (!badType.ok) {
      assert.equal(badType.reason, "invalid_schema");
      assert.match(badType.detail, /goal_change_target_quote/);
    }

    const preserved = parseAndValidateModelAnswerDraft({
      classification: "goal_change",
      extracted_items: [],
      unresolved_aspects: [],
      explanation: "keep",
      goal_change_target_quote: "  exact span  ",
    });
    assert.equal(preserved.ok, true);
    if (preserved.ok) {
      assert.equal(preserved.draft.goal_change_target_quote, "  exact span  ");
    }

    // Must not fall back to definition_patch when quote is null.
    const noFallback = extractGroundedProposedDecisionTarget(
      {
        classification: "goal_change",
        extracted_items: [
          {
            text: "是否立刻出国",
            semantic_kind: "definition_patch",
            role_hint: null,
            certainty: "explicit",
            source_quote: "是否立刻出国",
            constraint_category: null,
            rigidity: null,
          },
        ],
        unresolved_aspects: [],
        explanation: "patch only",
        goal_change_target_quote: null,
      },
      "我想把决策目标改为是否立刻出国",
    );
    assert.equal(noFallback.proposed_decision_target, undefined);

    const prompt = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/primary-qa-developer-prompt.ts"),
      "utf8",
    );
    assert.match(prompt, /goal_change_target_quote/);
    assert.match(prompt, /H5-R5-R2/);
    // FU1: quote grounding must not be gated solely on classification === goal_change.
    assert.match(interp, /H5-R5-R2-FU1/);
    const goalBlock = interp.slice(
      interp.indexOf("const extractedTarget = extractGroundedProposedDecisionTarget"),
      interp.indexOf('if (cls === "goal_change")'),
    );
    assert.ok(
      goalBlock.includes("extractGroundedProposedDecisionTarget"),
      "goal-quote grounding must run before the goal_change control-item branch",
    );
  });

  await check("J — awaiting_target ungrounded quote with clear_answer is audited", async () => {
    const s = sessionWithGoalPending({ proposed_target: null });
    const item = nextPendingControlItem(s.pending_intake_control!)!;
    assert.equal(item.proposed_decision_target, undefined);
    const statement = "我想先把目标说清楚";
    const invented = "whether I should relocate to Barcelona this year";
    const bpBefore = JSON.stringify(s.decision_blueprint);
    const dqBefore = s.decision_context!.definition.decision_question;
    let calls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      statement,
      source_turn_id: "t_fu1_j_await",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            statement,
            classification: "clear_answer",
            goal_change_target_quote: invented,
            resolution: {
              control_id: item.item_id,
              control_kind: "goal_change",
              resolution: "accept",
              intent_certainty: "explicit",
              evidence_summary: "must not Apply; quote ungrounded",
            },
          });
        },
      },
    });
    assert.equal(calls, 1);
    assert.notEqual(turn.persist_error, "goal_change_blueprint_updated");
    assert.equal(JSON.stringify(turn.session.decision_blueprint), bpBefore);
    assert.equal(turn.session.decision_context!.definition.decision_question, dqBefore);
    const next = nextPendingControlItem(turn.session.pending_intake_control!);
    assert.ok(next);
    assert.equal(next!.proposed_decision_target, undefined);
    assert.equal(next!.item_id, item.item_id);

    const event = turn.answer_event;
    assert.ok(event, "AnswerEvent must be returned for audit");
    assert.equal(event!.classification, "clear_answer");
    const eventRej = (event!.grounding_rejections ?? []).filter(
      (r) => r.extracted_index === GOAL_CHANGE_TARGET_QUOTE_REJECTION_INDEX,
    );
    assert.equal(eventRej.length, 1, "exactly one goal-quote rejection on AnswerEvent");
    assert.equal(eventRej[0]!.reason, "source_quote_not_grounded");
    assert.ok(
      event!.notes.some((n) =>
        n.includes(`grounding_rejected:source_quote_not_grounded:${GOAL_CHANGE_TARGET_QUOTE_REJECTION_INDEX}:`),
      ),
    );
    const src = turn.session.intake_answer_sources?.find(
      (r) => r.source_turn_id === "t_fu1_j_await",
    );
    assert.ok(src?.interpretation, "AnswerSourceRecord interpretation must exist");
    const srcRej = (src!.interpretation!.rejections ?? []).filter(
      (r) => r.extracted_index === GOAL_CHANGE_TARGET_QUOTE_REJECTION_INDEX,
    );
    assert.equal(srcRej.length, 1);
    assert.equal(srcRej[0]!.reason, "source_quote_not_grounded");
  });

  await check("K — revise ungrounded quote with clear_answer is audited; proposal unchanged", async () => {
    const s = sessionWithGoalPending();
    const item = nextPendingControlItem(s.pending_intake_control!)!;
    const oldTarget = item.proposed_decision_target;
    const oldId = item.item_id;
    const oldRev = item.proposal_revision ?? 1;
    const statement = "我想改一下说法";
    const invented = "an invented revised decision target phrase";
    const bpBefore = JSON.stringify(s.decision_blueprint);
    let calls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      statement,
      source_turn_id: "t_fu1_k_revise",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            statement,
            classification: "clear_answer",
            goal_change_target_quote: invented,
            resolution: {
              control_id: item.item_id,
              control_kind: "goal_change",
              resolution: "revise",
              intent_certainty: "explicit",
              evidence_summary: "ungrounded revise quote",
            },
          });
        },
      },
    });
    assert.equal(calls, 1);
    assert.equal(turn.persist_error, "pending_intake_control_goal_change_revise_unresolved");
    assert.equal(JSON.stringify(turn.session.decision_blueprint), bpBefore);
    const next = nextPendingControlItem(turn.session.pending_intake_control!);
    assert.ok(next);
    assert.equal(next!.item_id, oldId);
    assert.equal(next!.proposed_decision_target, oldTarget);
    assert.equal(next!.proposal_revision, oldRev);

    const event = turn.answer_event;
    assert.ok(event);
    assert.equal(event!.classification, "clear_answer");
    const eventRej = (event!.grounding_rejections ?? []).filter(
      (r) => r.extracted_index === GOAL_CHANGE_TARGET_QUOTE_REJECTION_INDEX,
    );
    assert.equal(eventRej.length, 1);
    assert.equal(eventRej[0]!.reason, "source_quote_not_grounded");
    const src = turn.session.intake_answer_sources?.find(
      (r) => r.source_turn_id === "t_fu1_k_revise",
    );
    assert.ok(src?.interpretation);
    const srcRej = (src!.interpretation!.rejections ?? []).filter(
      (r) => r.extracted_index === GOAL_CHANGE_TARGET_QUOTE_REJECTION_INDEX,
    );
    assert.equal(srcRej.length, 1);
    assert.equal(srcRej[0]!.reason, "source_quote_not_grounded");
  });

  await check("L — Valid pending quote with clear_answer is consumed exactly", async () => {
    // L1 awaiting_target
    {
      const s = sessionWithGoalPending({ proposed_target: null });
      const item = nextPendingControlItem(s.pending_intake_control!)!;
      const newTarget = "是否应该先稳住现有工作再考虑搬迁";
      let calls = 0;
      const turn = await runAdaptiveQuestionTurn({
        session: s,
        statement: `我补充目标：${newTarget}`,
        source_turn_id: "t_fu1_l_await",
        now: NOW,
        locale: "zh",
        test_hooks: {
          primaryQaModel: async () => {
            calls += 1;
            return jointStub({
              statement: `我补充目标：${newTarget}`,
              classification: "clear_answer",
              goal_change_target_quote: newTarget,
              resolution: {
                control_id: item.item_id,
                control_kind: "goal_change",
                resolution: "accept",
                intent_certainty: "explicit",
                evidence_summary: "extract only",
              },
            });
          },
        },
      });
      assert.equal(calls, 1);
      assert.notEqual(turn.persist_error, "goal_change_blueprint_updated");
      const next = nextPendingControlItem(turn.session.pending_intake_control!);
      assert.ok(next);
      assert.equal(next!.proposed_decision_target, newTarget);
      assert.equal(turn.answer_event?.classification, "clear_answer");
      assert.equal(
        (turn.answer_event?.control_items ?? []).filter((i) => i.kind === "goal_change").length,
        0,
        "clear_answer must not mint a new goal_change control item",
      );
      assert.equal(
        (turn.answer_event?.grounding_rejections ?? []).filter(
          (r) => r.extracted_index === GOAL_CHANGE_TARGET_QUOTE_REJECTION_INDEX,
        ).length,
        0,
      );
    }

    // L2 revise
    {
      const s = sessionWithGoalPending();
      const item = nextPendingControlItem(s.pending_intake_control!)!;
      const revised = "是否应该先完成现有项目再讨论搬家";
      const bpBefore = JSON.stringify(s.decision_blueprint);
      let calls = 0;
      const turn = await runAdaptiveQuestionTurn({
        session: s,
        statement: `改成：${revised}`,
        source_turn_id: "t_fu1_l_revise",
        now: NOW,
        locale: "zh",
        test_hooks: {
          primaryQaModel: async () => {
            calls += 1;
            return jointStub({
              statement: `改成：${revised}`,
              classification: "clear_answer",
              goal_change_target_quote: revised,
              resolution: {
                control_id: item.item_id,
                control_kind: "goal_change",
                resolution: "revise",
                intent_certainty: "explicit",
                evidence_summary: "revise with clear_answer",
              },
            });
          },
        },
      });
      assert.equal(calls, 1);
      assert.equal(turn.persist_error, "pending_intake_control_goal_change_revised");
      assert.equal(JSON.stringify(turn.session.decision_blueprint), bpBefore);
      const next = nextPendingControlItem(turn.session.pending_intake_control!);
      assert.ok(next);
      assert.equal(next!.proposed_decision_target, revised);
      assert.notEqual(next!.item_id, item.item_id);
      assert.equal(next!.proposal_revision, 2);
      assert.equal(turn.answer_event?.classification, "clear_answer");
      assert.equal(
        (turn.answer_event?.control_items ?? []).filter((i) => i.kind === "goal_change").length,
        0,
      );
    }
  });

  console.log(
    `\nH5-R5-R2 (+FU1) offline Primary goal target extraction: ${passed} passed, ${failed} failed\n`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
