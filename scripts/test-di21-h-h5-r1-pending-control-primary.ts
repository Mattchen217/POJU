/**
 * DI21-H H5-R1 — Primary Agent Work Protocol & Pending Control Semantic Ownership.
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r1-pending-control-primary.ts
 *
 * Semantic samples below are evaluation inputs for Primary-driven structured
 * resolution. They must NOT be copied into production keyword tables.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  authorizePendingControlResolution,
  buildPendingControlContextPayload,
  parsePendingControlResolution,
} from "../lib/poju/decision-intake/pending-control-resolution";
import { REPORT_INFORMATION_NEEDS_VERSION } from "../lib/poju/decision-intake/report-information-needs.v1";
import {
  evaluateTopicReassessmentProposal,
  formalBlueprintTopicPackCodes,
  validateTopicHypothesis,
} from "../lib/poju/decision-intake/topic-hypothesis";
import { queueTopicReassessmentControl } from "../lib/poju/decision-intake/topic-reassessment-blueprint-update";
import type { UnderstandingState } from "../lib/poju/decision-intake/types";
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

const NOW = "2026-12-10T08:00:00.000Z";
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
    context_id: "c_h5r1",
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

function dirRow(dir_id: string): DecisionContext["dirs"][number] {
  return {
    dir_id,
    need: `need:${dir_id}`,
    why: `why:${dir_id}`,
    required_fact_roles: ["user_stated_fact"],
    current_state: "unknown",
    partial_satisfaction: false,
    agenda_item_ids: [],
    id_lifecycle: "active",
    may_affect_p5_ranking: true,
  };
}

function bareSession(dc: DecisionContext): POJUSessionState {
  return {
    session_id: "s_h5r1",
    device_id: "dev_h5r1",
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

function sessionWithCareerQueuedRelocation(): POJUSessionState {
  const seeded = bareSession(draftDc([]));
  const rebuilt = ensureDecisionBlueprint(seeded, {
    now: NOW,
    recompute_scope: true,
    confirmed_topic_codes: ["career"],
  });
  const bp = rebuilt.blueprint;
  const packs = formalBlueprintTopicPackCodes(bp);
  assert.equal(packs.ok, true);
  const understanding: UnderstandingState = {
    understanding_id: "u_h5r1",
    session_id: "s_h5r1",
    context_id: bp.context_id,
    context_version: rebuilt.session.decision_context!.version,
    blueprint_version: bp.blueprint_version,
    built_at: NOW,
    current_understanding: {
      summary: "h5r1",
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
  let s: POJUSessionState = {
    ...rebuilt.session,
    decision_understanding: understanding,
    adaptive_ask_plan: null,
  };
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
        formal_question: null,
        selection_reason: "h5r1_test",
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
    source_turn_id: "t_queue",
    source_statement: "我想把调查重点改到搬家这件事上",
  });
}

function jointStub(resolution: unknown) {
  return {
    answer_interpretation: {
      classification: "clear_answer",
      extracted_items: [],
      unresolved_aspects: [],
      explanation: "control confirm turn",
      goal_change_target_quote: null,
    },
    understanding: {
      current_understanding_narrative:
        "用户正在回应主题调整提议；本轮只处理控制确认，不新增调查事实。",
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
      current_focus: "pending_topic_confirm",
      selected_need_id: null,
      formal_question: null,
      selection_reason: "awaiting_topic_reassessment_confirmation",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      topic_hypothesis: {
        primary_topic_code: null,
        secondary_topic_codes: [],
        confidence: "low",
        evidence_summary: "control confirm",
        stakeholder_relevance: "uncertain",
      },
      next_focus_hints: [],
    },
    question_preferences: [],
    response: {
      response_text: "我先确认你对主题范围调整的态度，再继续调查。",
      suggested_replies: [
        { label: "接受", value: "我接受这个提议" },
        { label: "拒绝", value: "我不接受这个提议" },
        { label: "再想想", value: "我还需要再想想" },
      ],
    },
    pending_control_resolution: resolution,
    pending_answer_resolution: null,
    intake_protection_resolution: {
      kind: "valid_answer",
      evidence_summary: "h5_r1_regression_default_valid_answer",
    },
    conflict_clarification_resolution: null,
  };
}

async function main() {
  console.log("\n=== DI21-H H5-R1 Pending Control Primary ===\n");

  await check("work protocol marker mounted in Primary developer prompt", () => {
    assert.match(
      PRIMARY_QA_DEVELOPER_PROMPT,
      new RegExp(PRIMARY_AGENT_WORK_PROTOCOL_MARKER),
    );
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /pending_control_resolution/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /Agent 工作协议/);
  });

  await check("all Primary QA Luna calls use locale-assembled developer prompt", () => {
    const modelSrc = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/primary-qa-model.ts"),
      "utf8",
    );
    assert.match(modelSrc, /buildPrimaryQaDeveloperPrompt/);
    assert.match(modelSrc, /role: "system", content: payloadBuild\.developerPrompt/);
    assert.match(modelSrc, /pending_control_context/);
    const callTypeHits = modelSrc.match(/PRIMARY_QA_CALL_TYPE/g) ?? [];
    assert.ok(callTypeHits.length >= 1);
    assert.equal(PRIMARY_QA_CALL_TYPE, "decision_intake_primary_qa");
  });

  await check("pending_control_context enters USER for awaiting topic confirm", () => {
    const s = sessionWithCareerQueuedRelocation();
    const ctx = buildPendingControlContextPayload(s);
    assert.ok(ctx);
    assert.equal(ctx!.control_kind, "topic_reassessment");
    assert.equal(ctx!.phase, "awaiting_confirmation");
    assert.equal(ctx!.requires_pending_control_resolution, true);
    assert.ok(ctx!.item_id);
    assert.ok((ctx!.validated_topic_codes ?? []).includes("relocation"));
  });

  await check("authorize: only explicit accept applies; hedges never confirm", () => {
    const id = "ctl_1";
    assert.equal(
      authorizePendingControlResolution(
        {
          control_id: id,
          control_kind: "topic_reassessment",
          resolution: "accept",
          intent_certainty: "explicit",
          evidence_summary: "clear yes",
        },
        { item_id: id, kind: "topic_reassessment" },
      ),
      "confirm",
    );
    // Semantic evaluation samples (not production lexicon):
    const neverConfirm = [
      { resolution: "accept" as const, intent_certainty: "qualified" as const },
      { resolution: "accept" as const, intent_certainty: "ambiguous" as const },
      { resolution: "uncertain" as const, intent_certainty: "explicit" as const },
      { resolution: "revise" as const, intent_certainty: "explicit" as const },
      { resolution: "unrelated" as const, intent_certainty: "explicit" as const },
      { resolution: "decline" as const, intent_certainty: "qualified" as const },
    ];
    for (const row of neverConfirm) {
      assert.notEqual(
        authorizePendingControlResolution(
          {
            control_id: id,
            control_kind: "topic_reassessment",
            evidence_summary: "sample",
            ...row,
          },
          { item_id: id, kind: "topic_reassessment" },
        ),
        "confirm",
      );
    }
    assert.equal(
      authorizePendingControlResolution(null, {
        item_id: id,
        kind: "topic_reassessment",
      }),
      "uncertain",
    );
    assert.equal(
      authorizePendingControlResolution(
        {
          control_id: id,
          control_kind: "topic_reassessment",
          resolution: "revise",
          intent_certainty: "explicit",
          evidence_summary: "sample",
        },
        { item_id: id, kind: "topic_reassessment" },
      ),
      "revise",
    );
    assert.equal(
      authorizePendingControlResolution(
        {
          control_id: id,
          control_kind: "topic_reassessment",
          resolution: "unrelated",
          intent_certainty: "explicit",
          evidence_summary: "sample",
        },
        { item_id: id, kind: "topic_reassessment" },
      ),
      "unrelated",
    );
  });

  await check("parsePendingControlResolution validates structure", () => {
    const ok = parsePendingControlResolution({
      control_id: "x",
      control_kind: "goal_change",
      resolution: "decline",
      intent_certainty: "explicit",
      evidence_summary: "no",
    });
    assert.equal(ok.ok, true);
    const bad = parsePendingControlResolution({
      control_id: "x",
      control_kind: "topic_reassessment",
      resolution: "maybe",
      intent_certainty: "explicit",
      evidence_summary: "x",
    });
    assert.equal(bad.ok, false);
  });

  await check("parsePrimaryQaModelOutput binds resolution or fail-closes", () => {
    const s = sessionWithCareerQueuedRelocation();
    const item = s.pending_intake_control!.items[0]!;
    const legal = new Set<string>();
    const opts = {
      legalCandidateIds: legal,
      readinessCanAsk: false,
      mustAsk: false,
      ssotNeedIds: new Set<string>(),
      candidateNeedIds: new Map<string, readonly string[]>(),
      session: s,
      codeLayer: null,
      init_only: false,
    };
    const good = parsePrimaryQaModelOutput(
      jointStub({
        control_id: item.item_id,
        control_kind: "topic_reassessment",
        resolution: "accept",
        intent_certainty: "explicit",
        evidence_summary: "user accepted full topic proposal",
      }),
      opts,
    );
    assert.equal(good.ok, true);
    if (good.ok) {
      assert.equal(
        good.output.pending_control_resolution?.resolution,
        "accept",
      );
    }
    const missing = parsePrimaryQaModelOutput(jointStub(null), opts);
    assert.equal(missing.ok, true);
    if (missing.ok) {
      assert.equal(missing.output.pending_control_resolution, null);
      assert.match(String(missing.preference_error ?? ""), /pending_control_resolution/);
    }
  });

  await check("topic confirm turn: one Primary call; explicit accept applies Blueprint", async () => {
    let s = sessionWithCareerQueuedRelocation();
    const item = s.pending_intake_control!.items[0]!;
    const bpBefore = s.decision_blueprint!.blueprint_version;
    let primaryCalls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      statement: "我决定接受这个主题范围调整",
      source_turn_id: "t_confirm_accept",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          primaryCalls += 1;
          return jointStub({
            control_id: item.item_id,
            control_kind: "topic_reassessment",
            resolution: "accept",
            intent_certainty: "explicit",
            evidence_summary: "explicit acceptance of full proposal",
          });
        },
        intakeControlPersist: async (_prev, next) => ({
          session: next,
          committed: true,
        }),
      },
    });
    assert.equal(primaryCalls, 1);
    assert.equal(turn.persist_error, "topic_reassessment_blueprint_updated");
    assert.ok(
      (turn.session.decision_blueprint?.blueprint_version ?? 0) > bpBefore,
    );
  });

  await check("topic confirm turn: qualified accept does not mutate Blueprint", async () => {
    let s = sessionWithCareerQueuedRelocation();
    const item = s.pending_intake_control!.items[0]!;
    const bpBefore = JSON.stringify(s.decision_blueprint);
    let primaryCalls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      // Semantic sample only — Primary hook returns structured qualified accept.
      statement: "我大概接受建议",
      source_turn_id: "t_confirm_hedge",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          primaryCalls += 1;
          return jointStub({
            control_id: item.item_id,
            control_kind: "topic_reassessment",
            resolution: "accept",
            intent_certainty: "qualified",
            evidence_summary: "hedged acceptance — not explicit authorization",
          });
        },
      },
    });
    assert.equal(primaryCalls, 1);
    assert.equal(JSON.stringify(turn.session.decision_blueprint), bpBefore);
    assert.match(String(turn.persist_error ?? ""), /uncertain|pending_intake_control/);
  });

  await check("topic confirm turn: missing Primary resolution never falls back to regex", async () => {
    let s = sessionWithCareerQueuedRelocation();
    const bpBefore = JSON.stringify(s.decision_blueprint);
    let primaryCalls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      statement: "我接受建议",
      source_turn_id: "t_confirm_missing",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          primaryCalls += 1;
          // Would historically regex-confirm; H5-R1 must NOT Apply without structure.
          return jointStub(null);
        },
      },
    });
    assert.equal(primaryCalls, 1);
    assert.equal(JSON.stringify(turn.session.decision_blueprint), bpBefore);
    assert.notEqual(turn.persist_error, "topic_reassessment_blueprint_updated");
  });

  await check("topic confirm turn: explicit decline keeps Blueprint", async () => {
    let s = sessionWithCareerQueuedRelocation();
    const item = s.pending_intake_control!.items[0]!;
    const bpBefore = JSON.stringify(s.decision_blueprint);
    let primaryCalls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: s,
      statement: "我没法接受建议",
      source_turn_id: "t_confirm_decline",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          primaryCalls += 1;
          return jointStub({
            control_id: item.item_id,
            control_kind: "topic_reassessment",
            resolution: "decline",
            intent_certainty: "explicit",
            evidence_summary: "explicit refusal of proposal",
          });
        },
      },
    });
    assert.equal(primaryCalls, 1);
    assert.equal(JSON.stringify(turn.session.decision_blueprint), bpBefore);
    assert.equal(
      turn.persist_error,
      "pending_intake_control_topic_reassessment_declined",
    );
  });

  await check("production adaptive-turn has no NL confirm parser calls", () => {
    const src = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/adaptive-turn.ts"),
      "utf8",
    );
    assert.equal(src.includes("parseTopicReassessmentConfirmation("), false);
    assert.equal(src.includes("parseGoalChangeConfirmation("), false);
    assert.match(src, /authorizePendingControlResolution/);
  });

  console.log(`\nH5-R1 results: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
