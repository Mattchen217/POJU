/**
 * DI21-H H5-R1-FU4 — Topic initial proposal provenance guard.
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r1-fu4-topic-initial-provenance.ts
 */
import assert from "node:assert/strict";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import { authorizePendingControlResolution } from "../lib/poju/decision-intake/pending-control-resolution";
import {
  INTAKE_CONTROL_ITEM_ID_MAX_LEN,
  buildIntakeControlPlan,
  isActivePendingIntakeControl,
  mintRevisedProposalItemId,
  nextPendingControlItem,
} from "../lib/poju/decision-intake/pending-intake-control";
import { REPORT_INFORMATION_NEEDS_VERSION } from "../lib/poju/decision-intake/report-information-needs.v1";
import {
  evaluateTopicReassessmentProposal,
  formalBlueprintTopicPackCodes,
  validateTopicHypothesis,
} from "../lib/poju/decision-intake/topic-hypothesis";
import {
  applyConfirmedTopicReassessment,
  queueTopicReassessmentControl,
} from "../lib/poju/decision-intake/topic-reassessment-blueprint-update";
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

const NOW = "2026-12-10T18:00:00.000Z";
const catalog = loadTopicApplicability(ACTIVE_TOPIC_APPLICABILITY_VERSION);
assert.equal(catalog.ok, true);

const TOPIC_ORIGINAL = "我想把调查重点改到搬家这件事上";
const TOPIC_REVISE_RAW = "主题方向对，但还要把事业一起纳入正式调查";
const MODEL_EVIDENCE = "career+relocation revised proposal from model evidence";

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
    context_id: "c_h5r1fu4",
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
    session_id: "s_h5r1fu4",
    device_id: "dev_h5r1fu4",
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
    understanding_id: "u_h5r1fu4",
    session_id: "s_h5r1fu4",
    context_id: bp.context_id,
    context_version: rebuilt.session.decision_context!.version,
    blueprint_version: bp.blueprint_version,
    built_at: NOW,
    current_understanding: {
      summary: "h5r1fu4",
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

function sessionWithTopicPending(opts?: {
  source_statement?: string;
  source_turn_id?: string;
}): POJUSessionState {
  let s = sessionCareer();
  const hyp = validateTopicHypothesis({
    primary_topic_code: "relocation",
    secondary_topic_codes: [],
    confidence: "high",
    evidence_summary: "model evidence for initial queue — not raw user text",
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
        selection_reason: "fu4_test",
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
    source_turn_id: opts?.source_turn_id ?? "t_queue_topic",
    source_statement:
      opts && "source_statement" in (opts ?? {})
        ? opts.source_statement
        : TOPIC_ORIGINAL,
  });
}

function jointStub(input: {
  resolution?: unknown;
  definition_patch_text?: string;
  statement?: string;
  topic?: {
    primary_topic_code: string | null;
    secondary_topic_codes: string[];
    confidence: "high" | "medium" | "low";
    evidence_summary: string;
  };
  topic_reassessment_required?: boolean;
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
  return {
    answer_interpretation: {
      classification: "clear_answer",
      extracted_items,
      unresolved_aspects: [],
      explanation: "control turn",
      goal_change_target_quote: null,
    },
    understanding: {
      current_understanding_narrative:
        "用户正在回应待确认的控制事项或初始化理解；本轮不伪造正式事实。",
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
      current_focus: input.topic ? "topic_shift" : "pending_control",
      selected_need_id: null,
      selected_candidate_id: null,
      selection_reason: input.topic
        ? "init_topic_hypothesis"
        : "awaiting_control_resolution",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required:
        input.topic_reassessment_required ?? Boolean(input.topic),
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
      response_text: `收到：${statement.slice(0, 40) || "初始化完成"}`,
      suggested_replies: [],
    },
    pending_control_resolution: input.resolution ?? null,
    pending_answer_resolution: null,
    intake_protection_resolution: {
      kind: "valid_answer",
      evidence_summary: "h5_r1_fu4_regression_default_valid_answer",
    },
    conflict_clarification_resolution: null,
  };
}

async function main() {
  console.log("\nH5-R1-FU4 Topic initial provenance guard\n");

  await check("queue rejects empty / synthetic provenance", () => {
    const before = sessionCareer();
    const hyp = validateTopicHypothesis({
      primary_topic_code: "relocation",
      secondary_topic_codes: [],
      confidence: "high",
      evidence_summary: "model only",
    });
    assert.equal(hyp.status, "valid");
    const proposal = evaluateTopicReassessmentProposal({
      topic_reassessment_required: true,
      hypothesis: hyp,
      blueprint: before.decision_blueprint,
    });
    assert.equal(proposal.is_effective_proposal, true);
    const u = before.decision_understanding!;
    const withPath: POJUSessionState = {
      ...before,
      decision_understanding: {
        ...u,
        investigation_path: {
          current_focus: "topic_shift",
          selected_need_id: null,
          selected_candidate_id: null,
          selection_reason: "fu4",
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
    const empty = queueTopicReassessmentControl({
      session: withPath,
      now: NOW,
      source_turn_id: "t_empty",
      source_statement: "   ",
    });
    assert.equal(empty.pending_intake_control, null);
    const synthetic = queueTopicReassessmentControl({
      session: withPath,
      now: NOW,
      source_turn_id: `primary_${NOW}`,
      source_statement: TOPIC_ORIGINAL,
    });
    assert.equal(synthetic.pending_intake_control, null);
  });

  await check("init_only + effective Topic hypothesis does not invent Pending Control", async () => {
    const s = sessionCareer();
    const bpBefore = JSON.stringify(s.decision_blueprint);
    const logBefore = (s.blueprint_change_log ?? []).length;
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      statement: "",
      source_turn_id: "t_init_only_topic",
      now: NOW,
      locale: "zh",
      init_only: true,
      test_hooks: {
        primaryQaModel: async () =>
          jointStub({
            statement: "",
            topic_reassessment_required: true,
            topic: {
              primary_topic_code: "relocation",
              secondary_topic_codes: [],
              confidence: "high",
              evidence_summary: MODEL_EVIDENCE,
            },
          }),
      },
    });
    assert.equal(turn.answer_event, null);
    const topicPending = turn.session.pending_intake_control?.items?.some(
      (item) => item.kind === "topic_reassessment",
    );
    assert.equal(topicPending ?? false, false);
    assert.equal(
      isActivePendingIntakeControl(turn.session.pending_intake_control),
      false,
      `unexpected pending=${JSON.stringify(turn.session.pending_intake_control)} outcome=${turn.outcome} pe=${turn.persist_error}`,
    );
    assert.equal(turn.session.pending_intake_control, null);
    // No synthetic Primary-generated *user source turn* recorded on control.
    const sourceIds = [
      turn.session.pending_intake_control?.source_turn_id,
      ...(turn.session.pending_intake_control?.source_turn_ids ?? []),
      ...(turn.session.pending_intake_control?.items ?? []).map((i) => i.source_turn_id),
    ].filter(Boolean);
    assert.equal(
      sourceIds.some((id) => String(id).startsWith("primary_")),
      false,
    );
    assert.equal(JSON.stringify(turn.session.decision_blueprint), bpBefore);
    assert.equal((turn.session.blueprint_change_log ?? []).length, logBefore);
  });

  await check("ordinary Topic accept without revise uses raw source provenance", async () => {
    const s = sessionWithTopicPending();
    const item = nextPendingControlItem(s.pending_intake_control!)!;
    assert.equal(item.source_statement, TOPIC_ORIGINAL);
    assert.equal(item.source_turn_id, "t_queue_topic");
    let calls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      statement: "接受这个主题建议",
      source_turn_id: "t_topic_accept_raw",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            resolution: {
              control_id: item.item_id,
              control_kind: "topic_reassessment",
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
      },
    });
    assert.equal(calls, 1);
    assert.equal(turn.persist_error, "topic_reassessment_blueprint_updated");
    const change = (turn.session.blueprint_change_log ?? []).find(
      (c) => c.control_item_id === item.item_id,
    );
    assert.ok(change);
    assert.equal(change!.proposal_source_turn_id, "t_queue_topic");
    assert.equal(change!.proposal_statement, TOPIC_ORIGINAL);
    assert.notEqual(change!.proposal_statement, MODEL_EVIDENCE);
  });

  await check("legacy Topic missing raw provenance cannot Apply", async () => {
    const s0 = sessionWithTopicPending();
    const item0 = nextPendingControlItem(s0.pending_intake_control!)!;
    const malformed: IntakeControlItem = {
      ...item0,
      source_statement: "",
      last_revise_turn_id: undefined,
      last_revise_statement: undefined,
    };
    const control: PendingIntakeControl = {
      ...s0.pending_intake_control!,
      items: [malformed],
      resolving_item_id: malformed.item_id,
    };
    const session: POJUSessionState = {
      ...s0,
      pending_intake_control: control,
    };
    const bpBefore = JSON.stringify(session.decision_blueprint);
    const logBefore = (session.blueprint_change_log ?? []).length;
    const applied = await applyConfirmedTopicReassessment({
      original: session,
      session,
      control,
      item: malformed,
      confirm_turn_id: "t_legacy_accept",
      confirmation_statement: "接受这个主题建议",
      now: NOW,
      persist: async (_p, next) => ({ session: next, committed: true }),
    });
    assert.equal(applied.ok, false);
    if (!applied.ok) {
      assert.equal(applied.reason, "topic_proposal_provenance_missing");
    }
    assert.equal(JSON.stringify(session.decision_blueprint), bpBefore);
    assert.equal((session.blueprint_change_log ?? []).length, logBefore);

    // Production path: same failure via adaptive-turn accept.
    const plan = buildIntakeControlPlan({
      session,
      control,
      now: NOW,
      item: malformed,
    });
    const pendingSession: POJUSessionState = {
      ...session,
      pending_intake_control: plan
        ? { ...control, clarification_plan: plan, clarification_plan_id: plan.plan_id }
        : control,
    };
    const turn = await runAdaptiveQuestionTurn({
      session: pendingSession,
      statement: "接受这个主题建议",
      source_turn_id: "t_legacy_accept_prod",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () =>
          jointStub({
            resolution: {
              control_id: malformed.item_id,
              control_kind: "topic_reassessment",
              resolution: "accept",
              intent_certainty: "explicit",
              evidence_summary: "accept legacy",
            },
          }),
        intakeControlPersist: async (_p: POJUSessionState, next: POJUSessionState) => ({
          session: next,
          committed: true,
        }),
      },
    });
    assert.notEqual(turn.persist_error, "topic_reassessment_blueprint_updated");
    assert.match(String(turn.persist_error ?? ""), /topic_proposal_provenance_missing/);
    assert.equal(JSON.stringify(turn.session.decision_blueprint), bpBefore);
    assert.equal((turn.session.blueprint_change_log ?? []).length, logBefore);
    assert.ok(isActivePendingIntakeControl(turn.session.pending_intake_control));
  });

  await check("Topic revise → confirm keeps FU3 provenance behavior", async () => {
    const s = sessionWithTopicPending();
    const item = nextPendingControlItem(s.pending_intake_control!)!;
    const reviseTurnId = "t_topic_revise_fu4";
    const revised = await runAdaptiveQuestionTurn({
      session: s,
      statement: TOPIC_REVISE_RAW,
      source_turn_id: reviseTurnId,
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () =>
          jointStub({
            statement: TOPIC_REVISE_RAW,
            resolution: {
              control_id: item.item_id,
              control_kind: "topic_reassessment",
              resolution: "revise",
              intent_certainty: "explicit",
              evidence_summary: "revise",
            },
            topic: {
              primary_topic_code: "career",
              secondary_topic_codes: ["relocation"],
              confidence: "high",
              evidence_summary: MODEL_EVIDENCE,
            },
          }),
      },
    });
    const mid = nextPendingControlItem(revised.session.pending_intake_control!)!;
    assert.equal(mid.source_statement, TOPIC_ORIGINAL);
    assert.equal(mid.last_revise_statement, TOPIC_REVISE_RAW);
    assert.equal(mid.last_revise_turn_id, reviseTurnId);
    assert.notEqual(mid.source_statement, MODEL_EVIDENCE);
    const confirm = await runAdaptiveQuestionTurn({
      session: revised.session,
      statement: "接受这个主题建议",
      source_turn_id: "t_topic_confirm_fu4",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () =>
          jointStub({
            resolution: {
              control_id: mid.item_id,
              control_kind: "topic_reassessment",
              resolution: "accept",
              intent_certainty: "explicit",
              evidence_summary: "accept revised",
            },
          }),
        intakeControlPersist: async (_p: POJUSessionState, next: POJUSessionState) => ({
          session: next,
          committed: true,
        }),
      },
    });
    assert.equal(confirm.persist_error, "topic_reassessment_blueprint_updated");
    const change = (confirm.session.blueprint_change_log ?? []).find(
      (c) => c.control_item_id === mid.item_id,
    );
    assert.ok(change);
    assert.equal(change!.proposal_source_turn_id, reviseTurnId);
    assert.equal(change!.proposal_statement, TOPIC_REVISE_RAW);
  });

  await check("max-length origins with shared prefix stay distinct", () => {
    const prefix = "p".repeat(93);
    const originA = `${prefix}AAAAAAA`;
    const originB = `${prefix}BBBBBBB`;
    assert.equal(originA.length, INTAKE_CONTROL_ITEM_ID_MAX_LEN);
    assert.equal(originB.length, INTAKE_CONTROL_ITEM_ID_MAX_LEN);
    assert.notEqual(originA, originB);
    assert.equal(originA.slice(0, 93), originB.slice(0, 93));
    const a2 = mintRevisedProposalItemId({
      proposal_origin_item_id: originA,
      proposal_revision: 2,
    });
    const b2 = mintRevisedProposalItemId({
      proposal_origin_item_id: originB,
      proposal_revision: 2,
    });
    const a3 = mintRevisedProposalItemId({
      proposal_origin_item_id: originA,
      proposal_revision: 3,
    });
    assert.notEqual(a2, b2);
    assert.notEqual(a2, a3);
    assert.ok(a2.endsWith("_r2"));
    assert.ok(a3.endsWith("_r3"));
    assert.ok(a2.length <= INTAKE_CONTROL_ITEM_ID_MAX_LEN);
    assert.ok(b2.length <= INTAKE_CONTROL_ITEM_ID_MAX_LEN);
    assert.ok(a3.length <= INTAKE_CONTROL_ITEM_ID_MAX_LEN);
    assert.equal(
      authorizePendingControlResolution(
        {
          control_id: a2,
          control_kind: "topic_reassessment",
          resolution: "accept",
          intent_certainty: "explicit",
          evidence_summary: "stale",
        },
        { item_id: a3, kind: "topic_reassessment" },
      ),
      "uncertain",
    );
  });

  console.log(`\nH5-R1-FU4 results: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
