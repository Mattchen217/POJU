/**
 * DI21-H H5-R1-FU1 — Pending Control Resolution Closure (D1 + D2).
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r1-fu1-pending-control-closure.ts
 */
import assert from "node:assert/strict";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import {
  authorizePendingControlResolution,
} from "../lib/poju/decision-intake/pending-control-resolution";
import {
  CONTROL_ITEM_MAX_UNCERTAIN_ATTEMPTS,
  buildIntakeControlPlan,
  controlSourceTurnIds,
  isActivePendingIntakeControl,
  nextPendingControlItem,
} from "../lib/poju/decision-intake/pending-intake-control";
import { REPORT_INFORMATION_NEEDS_VERSION } from "../lib/poju/decision-intake/report-information-needs.v1";
import {
  evaluateTopicReassessmentProposal,
  formalBlueprintTopicPackCodes,
  validateTopicHypothesis,
} from "../lib/poju/decision-intake/topic-hypothesis";
import { queueTopicReassessmentControl } from "../lib/poju/decision-intake/topic-reassessment-blueprint-update";
import type {
  IntakeControlItem,
  PendingIntakeControl,
  UnderstandingState,
} from "../lib/poju/decision-intake/types";
import type { DecisionContext } from "../lib/poju/decision-context/types";
import {
  ACTIVE_TOPIC_APPLICABILITY_VERSION,
  loadTopicApplicability,
} from "../lib/poju/decision-context/catalog";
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

const NOW = "2026-12-10T12:00:00.000Z";
const catalog = loadTopicApplicability(ACTIVE_TOPIC_APPLICABILITY_VERSION);
assert.equal(catalog.ok, true);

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

function draftDc(dirs: DecisionContext["dirs"]): DecisionContext {
  return {
    context_id: "c_h5r1fu1",
    version: 1,
    status: "draft",
    definition: {
      concrete_event: "Offer fork",
      stakes: "Income",
      desired_outcome: null,
      decision_question: "是否接受这份需要搬迁的 offer？",
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
    reality_facts: [],
    constraints: [],
    hypotheses: [],
    dirs,
    conflicts: [],
    content_hash: null,
    created_at: NOW,
    updated_at: NOW,
  };
}

function bareSession(dc: DecisionContext): POJUSessionState {
  return {
    session_id: "s_h5r1fu1",
    device_id: "dev_h5r1fu1",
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
    understanding_id: "u_h5r1fu1",
    session_id: "s_h5r1fu1",
    context_id: bp.context_id,
    context_version: rebuilt.session.decision_context!.version,
    blueprint_version: bp.blueprint_version,
    built_at: NOW,
    current_understanding: {
      summary: "h5r1fu1",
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
      fact_role_codes: [`v1/dir/${bp.dir_ids[0] ?? "DIR-DEF-QUESTION"}/role/user_stated_fact`],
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
  const rebuilt = ensureDecisionBlueprint(bareSession(draftDc([])), {
    now: NOW,
    recompute_scope: true,
    confirmed_topic_codes: ["career"],
  });
  assert.equal(formalBlueprintTopicPackCodes(rebuilt.blueprint).ok, true);
  return withUnderstanding(rebuilt);
}

function sessionWithTopicPending(): POJUSessionState {
  let s = sessionCareer();
  const hyp = validateTopicHypothesis({
    primary_topic_code: "relocation",
    secondary_topic_codes: [],
    confidence: "high",
    evidence_summary: "user wants relocation focus",
  });
  assert.equal(hyp.status, "valid");
  const proposal = evaluateTopicReassessmentProposal({
    topic_reassessment_required: true,
    hypothesis: hyp,
    blueprint: s.decision_blueprint,
  });
  assert.equal(proposal.is_effective_proposal, true, proposal.reason);
  const u = s.decision_understanding!;
  s = {
    ...s,
    decision_understanding: {
      ...u,
      investigation_path: {
        current_focus: "topic_shift",
        selected_need_id: null,
        selected_candidate_id: null,
        selection_reason: "fu1_test",
        deferred_need_ids: [],
        not_relevant_need_ids: [],
        already_sufficient_need_ids: [],
        insufficient_evidence_need_ids: [],
        topic_reassessment_required: true,
        next_focus_hints: [],
        topic_hypothesis: hyp,
        topic_reassessment_proposal: proposal,
        report_information_needs_version: REPORT_INFORMATION_NEEDS_VERSION,
        context_id: u.context_id,
        context_version: u.context_version,
        blueprint_version: u.blueprint_version,
        assessed_at: NOW,
      },
    },
  };
  return queueTopicReassessmentControl({
    session: s,
    now: NOW,
    source_turn_id: "t_queue_topic",
    source_statement: "我想把调查重点改到搬家这件事上",
  });
}

function sessionWithGoalPending(opts?: {
  proposed_target?: string | null;
}): POJUSessionState {
  const s0 = sessionCareer();
  const u = s0.decision_understanding!;
  const last = u.last_sent_question!;
  const item: IntakeControlItem = {
    item_id: "goal_change_item_1",
    kind: "goal_change",
    source_turn_id: "t_queue_goal",
    text: "用户提出更换决策目标",
    proposed_decision_target:
      opts && "proposed_target" in (opts ?? {})
        ? opts.proposed_target ?? undefined
        : "是否应该先稳住现有工作再考虑搬迁？",
    sent_question_id: last.plan_id,
    authorized_role_codes: [...(last.fact_role_codes ?? [])],
    authorized_dir_ids: [...last.dir_ids],
    status: "pending",
    source_statement: "我想改一下决策目标",
    target_source_turn_id: "t_queue_goal",
    target_source_statement: "是否应该先稳住现有工作再考虑搬迁？",
    attempts: 0,
    proposal_origin_item_id: "goal_change_item_1",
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
    original_decision_target: s0.decision_context?.definition.decision_question ?? null,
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

function jointStub(input: {
  resolution: unknown;
  definition_patch_text?: string;
  /** H5-R5-R2: explicit Primary target quote; defaults to definition_patch_text. */
  goal_change_target_quote?: string | null;
  statement?: string;
  topic?: {
    primary_topic_code: string | null;
    secondary_topic_codes: string[];
    confidence: "high" | "medium" | "low";
    evidence_summary: string;
  };
}) {
  const statement = input.statement ?? "user reply";
  const extracted_items = input.definition_patch_text
    ? [
        {
          text: input.definition_patch_text,
          semantic_kind: "definition_patch",
          role_code_hint: null,
          role_hint: null,
          certainty: "explicit",
          source_quote: input.definition_patch_text,
          source_start: null,
          source_end: null,
          constraint_category: null,
          rigidity: null,
          constraint_metadata_issue: null,
        },
      ]
    : [];
  const goal_change_target_quote =
    input.goal_change_target_quote !== undefined
      ? input.goal_change_target_quote
      : input.definition_patch_text ?? null;
  return {
    answer_interpretation: {
      classification: "goal_change",
      extracted_items,
      unresolved_aspects: [],
      explanation: "control turn",
      goal_change_target_quote,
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
      topic_reassessment_required: Boolean(input.topic),
      topic_hypothesis: {
        ...(input.topic ?? {
          primary_topic_code: null,
          secondary_topic_codes: [],
          confidence: "low",
          evidence_summary: "none",
        }),
        stakeholder_relevance:
          (input.topic as { stakeholder_relevance?: string } | undefined)
            ?.stakeholder_relevance ?? "uncertain",
      },
      next_focus_hints: [],
    },
    question_preferences: [],
    response: {
      response_text: `收到：${statement.slice(0, 40)}`,
      suggested_replies: [],
    },
    pending_control_resolution: input.resolution,
    pending_answer_resolution: null,
    intake_protection_resolution: {
      kind: "valid_answer",
      evidence_summary: "h5_r1_fu1_regression_default_valid_answer",
    },
    conflict_clarification_resolution: null,
  };
}

async function main() {
  console.log("\n=== DI21-H H5-R1-FU1 Pending Control Closure ===\n");

  await check("authorize keeps revise/unrelated distinct from uncertain", () => {
    const id = "x";
    assert.equal(
      authorizePendingControlResolution(
        {
          control_id: id,
          control_kind: "goal_change",
          resolution: "revise",
          intent_certainty: "explicit",
          evidence_summary: "wants revise",
        },
        { item_id: id, kind: "goal_change" },
      ),
      "revise",
    );
    assert.equal(
      authorizePendingControlResolution(
        {
          control_id: id,
          control_kind: "topic_reassessment",
          resolution: "unrelated",
          intent_certainty: "ambiguous",
          evidence_summary: "other question",
        },
        { item_id: id, kind: "topic_reassessment" },
      ),
      "unrelated",
    );
  });

  await check("Goal Change: explicit accept applies once via production path", async () => {
    const s = sessionWithGoalPending();
    const item = nextPendingControlItem(s.pending_intake_control!)!;
    const qBefore = s.decision_context!.definition.decision_question;
    let calls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      statement: "确认更换决策目标",
      source_turn_id: "t_goal_accept",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            resolution: {
              control_id: item.item_id,
              control_kind: "goal_change",
              resolution: "accept",
              intent_certainty: "explicit",
              evidence_summary: "explicit accept of proposed goal",
            },
          });
        },
        intakeControlPersist: async (_p, next) => ({
          session: next,
          committed: true,
        }),
      },
    });
    assert.equal(calls, 1);
    assert.equal(turn.persist_error, "goal_change_blueprint_updated");
    assert.notEqual(
      turn.session.decision_context?.definition.decision_question,
      qBefore,
    );
    assert.equal(
      turn.session.decision_context?.definition.decision_question,
      item.proposed_decision_target,
    );
  });

  await check("Goal Change: explicit decline does not mutate Blueprint", async () => {
    const s = sessionWithGoalPending();
    const item = nextPendingControlItem(s.pending_intake_control!)!;
    const bpBefore = JSON.stringify(s.decision_blueprint);
    const qBefore = s.decision_context!.definition.decision_question;
    let calls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      statement: "保持原来的目标",
      source_turn_id: "t_goal_decline",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            resolution: {
              control_id: item.item_id,
              control_kind: "goal_change",
              resolution: "decline",
              intent_certainty: "explicit",
              evidence_summary: "explicit decline",
            },
          });
        },
      },
    });
    assert.equal(calls, 1);
    assert.equal(turn.persist_error, "pending_intake_control_goal_change_declined");
    assert.equal(JSON.stringify(turn.session.decision_blueprint), bpBefore);
    assert.equal(
      turn.session.decision_context?.definition.decision_question,
      qBefore,
    );
  });

  await check("Goal Change: qualified / missing / wrong id never Apply", async () => {
    const s = sessionWithGoalPending();
    const item = nextPendingControlItem(s.pending_intake_control!)!;
    const bpBefore = JSON.stringify(s.decision_blueprint);
    const cases = [
      {
        label: "qualified",
        resolution: {
          control_id: item.item_id,
          control_kind: "goal_change",
          resolution: "accept",
          intent_certainty: "qualified",
          evidence_summary: "hedged",
        },
      },
      { label: "missing", resolution: null },
      {
        label: "wrong_id",
        resolution: {
          control_id: "not_this_item",
          control_kind: "goal_change",
          resolution: "accept",
          intent_certainty: "explicit",
          evidence_summary: "wrong id",
        },
      },
      {
        label: "wrong_kind",
        resolution: {
          control_id: item.item_id,
          control_kind: "topic_reassessment",
          resolution: "accept",
          intent_certainty: "explicit",
          evidence_summary: "wrong kind",
        },
      },
    ] as const;
    for (const c of cases) {
      let calls = 0;
      const turn = await runAdaptiveQuestionTurn({
        session: structuredClone(s),
        statement: `case ${c.label}`,
        source_turn_id: `t_goal_${c.label}`,
        now: NOW,
        locale: "zh",
        test_hooks: {
          primaryQaModel: async () => {
            calls += 1;
            return jointStub({ resolution: c.resolution });
          },
        },
      });
      assert.equal(calls, 1, c.label);
      assert.equal(JSON.stringify(turn.session.decision_blueprint), bpBefore, c.label);
      assert.notEqual(turn.persist_error, "goal_change_blueprint_updated", c.label);
    }
  });

  await check("Goal Change: awaiting target extracts but same turn does not Apply", async () => {
    const s = sessionWithGoalPending({ proposed_target: null });
    const item = nextPendingControlItem(s.pending_intake_control!)!;
    assert.equal(Boolean(item.proposed_decision_target), false);
    const bpBefore = JSON.stringify(s.decision_blueprint);
    const newTarget = "是否应该先稳住现有工作再考虑搬迁？";
    let calls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      statement: newTarget,
      source_turn_id: "t_goal_extract",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          // Even if model wrongly emits accept, awaiting_target path extracts only.
          return jointStub({
            statement: newTarget,
            definition_patch_text: newTarget,
            resolution: {
              control_id: item.item_id,
              control_kind: "goal_change",
              resolution: "accept",
              intent_certainty: "explicit",
              evidence_summary: "should not apply while extracting",
            },
          });
        },
      },
    });
    assert.equal(calls, 1);
    assert.equal(JSON.stringify(turn.session.decision_blueprint), bpBefore);
    assert.notEqual(turn.persist_error, "goal_change_blueprint_updated");
    const nextItem = nextPendingControlItem(turn.session.pending_intake_control!);
    assert.ok(nextItem);
    // H5-R5-R2: Primary quote grounded to exact raw substring (may keep trailing punct).
    assert.match(String(nextItem!.proposed_decision_target), /先稳住现有工作再考虑搬迁/);
    assert.equal(nextItem!.status, "pending");
  });

  await check("Goal Change: revise updates proposed target without Apply", async () => {
    const s = sessionWithGoalPending();
    const item = nextPendingControlItem(s.pending_intake_control!)!;
    const revised = "是否应该先完成现有项目再讨论搬家？";
    const bpBefore = JSON.stringify(s.decision_blueprint);
    let calls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      statement: revised,
      source_turn_id: "t_goal_revise",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            statement: revised,
            definition_patch_text: revised,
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
    const nextItem = nextPendingControlItem(turn.session.pending_intake_control!);
    assert.ok(nextItem);
    assert.match(String(nextItem!.proposed_decision_target), /先完成现有项目再讨论搬家/);
    assert.equal(nextItem!.attempts ?? 0, 0);
    assert.notEqual(nextItem!.status, "closed_uncertain");
    assert.notEqual(nextItem!.item_id, item.item_id);
    assert.equal(nextItem!.proposal_origin_item_id, item.item_id);
    assert.equal(nextItem!.proposal_revision, 2);
    assert.equal(nextItem!.last_revise_turn_id, "t_goal_revise");
    assert.equal(nextItem!.source_turn_id, item.source_turn_id);
    assert.ok(
      controlSourceTurnIds(turn.session.pending_intake_control!).includes("t_goal_revise"),
    );
  });

  await check("Topic: revise forms new pending proposal without Apply", async () => {
    const s = sessionWithTopicPending();
    const item = nextPendingControlItem(s.pending_intake_control!)!;
    const codesBefore = [
      ...(item.topic_reassessment_binding?.validated_topic_codes ?? []),
    ];
    assert.deepEqual(codesBefore, ["relocation"]);
    const bpBefore = JSON.stringify(s.decision_blueprint);
    let calls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      statement: "主题方向对，但还要把事业一起纳入",
      source_turn_id: "t_topic_revise",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            resolution: {
              control_id: item.item_id,
              control_kind: "topic_reassessment",
              resolution: "revise",
              intent_certainty: "explicit",
              evidence_summary: "add career alongside relocation",
            },
            topic: {
              primary_topic_code: "career",
              secondary_topic_codes: ["relocation"],
              confidence: "high",
              evidence_summary: "career+relocation revised proposal",
            },
          });
        },
      },
    });
    assert.equal(calls, 1);
    assert.equal(turn.persist_error, "pending_intake_control_topic_revised");
    assert.equal(JSON.stringify(turn.session.decision_blueprint), bpBefore);
    const nextItem = nextPendingControlItem(turn.session.pending_intake_control!);
    assert.ok(nextItem);
    const codes = [
      ...(nextItem!.topic_reassessment_binding?.validated_topic_codes ?? []),
    ].sort();
    assert.deepEqual(codes, ["career", "relocation"].sort());
    assert.equal(nextItem!.attempts ?? 0, 0);
    assert.notEqual(nextItem!.status, "closed_uncertain");
    assert.notEqual(nextItem!.item_id, item.item_id);
    assert.equal(nextItem!.proposal_origin_item_id, item.proposal_origin_item_id ?? item.item_id);
    assert.equal(nextItem!.proposal_revision, 2);
    assert.equal(nextItem!.last_revise_turn_id, "t_topic_revise");
    assert.equal(nextItem!.source_turn_id, item.source_turn_id);
    assert.ok(
      controlSourceTurnIds(turn.session.pending_intake_control!).includes("t_topic_revise"),
    );
  });

  await check("unrelated twice does not close pending (topic + goal)", async () => {
    assert.ok(CONTROL_ITEM_MAX_UNCERTAIN_ATTEMPTS >= 2);

    // Topic
    let sTopic = sessionWithTopicPending();
    const topicItem = nextPendingControlItem(sTopic.pending_intake_control!)!;
    for (let i = 0; i < CONTROL_ITEM_MAX_UNCERTAIN_ATTEMPTS; i++) {
      const turn = await runAdaptiveQuestionTurn({
        session: sTopic,
        statement: `先问别的工作问题 ${i}`,
        source_turn_id: `t_topic_unrelated_${i}`,
        now: NOW,
        locale: "zh",
        test_hooks: {
          primaryQaModel: async () =>
            jointStub({
              resolution: {
                control_id: topicItem.item_id,
                control_kind: "topic_reassessment",
                resolution: "unrelated",
                intent_certainty: "explicit",
                evidence_summary: "asking something else",
              },
            }),
        },
      });
      assert.equal(turn.persist_error, "pending_intake_control_unrelated");
      const item = nextPendingControlItem(turn.session.pending_intake_control!);
      assert.ok(item, `topic still pending after unrelated ${i}`);
      assert.notEqual(item!.status, "closed_uncertain");
      assert.equal(item!.attempts ?? 0, topicItem.attempts ?? 0);
      sTopic = turn.session;
    }

    // Goal
    let sGoal = sessionWithGoalPending();
    const goalItem = nextPendingControlItem(sGoal.pending_intake_control!)!;
    for (let i = 0; i < CONTROL_ITEM_MAX_UNCERTAIN_ATTEMPTS; i++) {
      const turn = await runAdaptiveQuestionTurn({
        session: sGoal,
        statement: `先不谈目标，问财务 ${i}`,
        source_turn_id: `t_goal_unrelated_${i}`,
        now: NOW,
        locale: "zh",
        test_hooks: {
          primaryQaModel: async () =>
            jointStub({
              resolution: {
                control_id: goalItem.item_id,
                control_kind: "goal_change",
                resolution: "unrelated",
                intent_certainty: "explicit",
                evidence_summary: "unrelated question",
              },
            }),
        },
      });
      assert.equal(turn.persist_error, "pending_intake_control_unrelated");
      const item = nextPendingControlItem(turn.session.pending_intake_control!);
      assert.ok(item, `goal still pending after unrelated ${i}`);
      assert.notEqual(item!.status, "closed_uncertain");
      sGoal = turn.session;
    }
  });

  await check("Goal Change idempotent replay of applied change", async () => {
    const s = sessionWithGoalPending();
    const item = nextPendingControlItem(s.pending_intake_control!)!;
    let calls = 0;
    const hook = {
      primaryQaModel: async () => {
        calls += 1;
        return jointStub({
          resolution: {
            control_id: item.item_id,
            control_kind: "goal_change",
            resolution: "accept",
            intent_certainty: "explicit",
            evidence_summary: "accept",
          },
        });
      },
      intakeControlPersist: async (_p: POJUSessionState, next: POJUSessionState) => ({
        session: next,
        committed: true,
      }),
    };
    const confirmTurnId = "t_goal_idemp_1";
    const first = await runAdaptiveQuestionTurn({
      session: s,
      statement: "确认更换",
      source_turn_id: confirmTurnId,
      now: NOW,
      locale: "zh",
      test_hooks: hook,
    });
    assert.equal(first.persist_error, "goal_change_blueprint_updated");
    assert.equal(calls, 1);
    const v1 = first.session.decision_blueprint!.blueprint_version;
    const changes1 = first.session.blueprint_change_log ?? [];
    assert.equal(changes1.filter((c) => c.control_item_id === item.item_id).length, 1);
    assert.ok(v1 >= s.decision_blueprint!.blueprint_version);

    const second = await runAdaptiveQuestionTurn({
      session: first.session,
      statement: "确认更换",
      source_turn_id: confirmTurnId,
      now: NOW,
      locale: "zh",
      test_hooks: hook,
    });
    assert.equal(second.outcome, "idempotent_replay");
    assert.equal(second.persist_error, "pending_intake_control_replay");
    assert.equal(calls, 1, "replay must not call Primary again");
    assert.equal(second.session.decision_blueprint!.blueprint_version, v1);
    assert.equal(
      (second.session.blueprint_change_log ?? []).length,
      changes1.length,
    );
    assert.equal(
      isActivePendingIntakeControl(second.session.pending_intake_control),
      false,
    );
  });

  console.log(`\nH5-R1-FU1 results: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
