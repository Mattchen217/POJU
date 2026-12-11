/**
 * DI21-A: Primary Q&A is one generation invoke; no chart in USER; no ZH floors;
 * answer_interpretation + investigation_path (H5-R5-R3) preserved.
 *
 *   pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-primary-qa-single-call.ts
 */
import assert from "node:assert/strict";
import { PRIMARY_QA_DEVELOPER_PROMPT } from "../lib/poju/decision-intake/primary-qa-developer-prompt";
import {
  generatePrimaryQaTurn,
  parsePrimaryQaModelOutput,
} from "../lib/poju/decision-intake/primary-qa-model";
import {
  decideOrdinaryFormalAskAuthorization,
} from "../lib/poju/decision-intake/report-need-primary-contract";
import { REPORT_INFORMATION_NEEDS } from "../lib/poju/decision-intake/report-information-needs.v1";
import { UNDERSTANDING_DEVELOPER_PROMPT } from "../lib/poju/decision-intake/understanding-developer-prompt";
import { projectUnderstandingUserContext } from "../lib/poju/decision-intake/understanding-user-context-projector";
import type { PersonalProfileContext } from "../lib/poju/decision-intake/personal-profile-context";
import type { UnderstandingState } from "../lib/poju/decision-intake/types";
import type { POJUSessionState } from "../lib/poju/types";

const NEED_SAMPLE = "need:dc:DIR-DEF-QUESTION";

function baseUnderstanding(): UnderstandingState {
  return {
    understanding_id: "u1",
    session_id: "s_di21a",
    context_id: "c1",
    context_version: 1,
    blueprint_version: 1,
    built_at: "2026-12-07T00:00:00.000Z",
    current_understanding: {
      summary: "考虑换工作",
      decision_question: "是否应该换工作",
      confirmed_briefs: [],
      unconfirmed_briefs: [],
      analysis_briefs: [],
      conflict_briefs: [],
      confidence: "medium",
    },
    current_intake_layer: "report_details",
    intake_layer_gates: {
      problem_understanding: { passed: true, reasons: [] },
      desired_outcome: { passed: true, reasons: [] },
    },
    report_coverage: {
      missing_required_count: 0,
      optional_missing_count: 0,
      delivery_ready: false,
      reasons: [],
      items: [],
    },
    understood: { items: [] },
    answered_pending_confirmation: { items: [] },
    need_to_understand: { items: [] },
    personal_pattern_insight: { status: "none", insights: [] },
    next_question_plan: null,
    readiness: {
      verdict: "continue",
      can_ask: true,
      reasons: [],
      problem_gate_passed: true,
      desired_gate_passed: true,
    },
    budget: {
      soft_budget_limit: 8,
      hard_budget_limit: 20,
      session_asked_count: 1,
      review_cycle: 1,
      cycle_base_asked: 0,
      remaining_hard_budget: 19,
      depth_by_dir: {},
    },
    last_sent_question: {
      plan_id: "plan_1",
      question_text: "目前工作最让你为难的是什么？",
      direction_id: "DIRN-A",
      dir_ids: ["DIR-A"],
      ddr_ids: [],
      fact_role_codes: ["v1/dir/DIR-A/role/employment_status"],
      turn_id: "t0",
    },
  } as UnderstandingState;
}

function sessionStub(): POJUSessionState {
  return {
    session_id: "s_di21a",
    original_question: "是否应该换工作",
    locked_output_locale: "zh",
    messages: [],
    decision_context: {
      context_id: "c1",
      version: 1,
      status: "draft",
      content_hash: "h",
      created_at: "t0",
      updated_at: "t0",
      definition: {
        concrete_event: null,
        stakes: null,
        desired_outcome: null,
        decision_question: "是否应该换工作",
        goal_priorities: [],
        unacceptable_outcomes: [],
      },
      reality_facts: [],
      constraints: [],
      hypotheses: [],
      conflicts: [],
      dirs: [{ dir_id: "DIR-A", need: "employment", status: "open" }],
    },
    decision_blueprint: {
      blueprint_id: "bp",
      blueprint_version: 1,
      ddr_version: "1",
      dir_catalog_version: "1",
      session_id: "s_di21a",
      context_id: "c1",
      decision_question: "是否应该换工作",
      definition_snapshot: {
        concrete_event: null,
        stakes: null,
        desired_outcome: null,
        decision_question: "是否应该换工作",
        goal_priorities: [],
        unacceptable_outcomes: [],
      },
      directions: [
        {
          direction_id: "DIRN-A",
          priority: "P0",
          label: "工作处境",
          dir_ids: ["DIR-A"],
          needed_info: "employment",
          completion_criteria: "c",
          depth_soft_cap: 3,
          scope_boundary: "b",
        },
      ],
      dir_ids: ["DIR-A"],
      scope_locked: true,
      question_budget: { soft: 8, hard: 20, depth_per_direction: 2 },
      created_at: "t0",
      updated_at: "t0",
    },
    decision_understanding: baseUnderstanding(),
  } as unknown as POJUSessionState;
}

const FORMAL_ASK = "如果换工作，财务上你能撑多久？";

function jointHookPayload(needId: string) {
  return {
    answer_interpretation: {
      classification: "clear_answer",
      extracted_items: [
        {
          text: "高压加班",
          semantic_kind: "reality_fact",
          role_code_hint: "v1/dir/DIR-A/role/employment_status",
          role_hint: null,
          certainty: "explicit",
          source_quote: "最近工作压力很大，经常加班。",
          source_start: null,
          source_end: null,
        },
      ],
      unresolved_aspects: [],
      explanation: "用户描述工作压力",
    },
    understanding: {
      current_understanding_narrative:
        "用户正在权衡是否换工作，已表达高压加班体验，仍需了解财务与机会窗口。",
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
      current_focus: "financial_buffer",
      selected_need_id: needId,
      formal_question: FORMAL_ASK,
      selection_reason: "financial_boundary_for_job_change",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      next_focus_hints: [],
    },
    question_preferences: [],
    response: {
      response_text:
        "高压加班确实会把判断压得很窄。我们先把财务缓冲说清楚，再谈去留会更稳。",
      suggested_replies: [
        { label: "能撑三个月", value: "大概还能撑三个月" },
        { label: "不到一个月", value: "大概撑不到一个月" },
        { label: "暂时不清楚", value: "我现在还不确定能撑多久" },
      ],
    },
    pending_control_resolution: null,
    pending_answer_resolution: null,
    intake_protection_resolution: {
      kind: "valid_answer",
      evidence_summary: "primary_single_call_default_valid_answer",
    },
  };
}

async function main() {
  // Prompt: no Chinese character floors; no chart / PPI duties for Primary
  assert.doesNotMatch(PRIMARY_QA_DEVELOPER_PROMPT, /不少于\s*\d+\s*个中文/);
  assert.doesNotMatch(UNDERSTANDING_DEVELOPER_PROMPT, /不少于\s*\d+\s*个中文/);
  assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /investigation_path/);
  assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /formal_question/);
  assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /answer_interpretation/);
  assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /must_ask/);
  assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /report_need_assessment/);
  assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /PRIMARY_AGENT_WORK_PROTOCOL_H5_R1/);
  assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /pending_control_resolution/);
  assert.doesNotMatch(PRIMARY_QA_DEVELOPER_PROMPT, /personal_profile\.structured/);
  assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /不得输出 personal_pattern_insight/);
  assert.doesNotMatch(
    PRIMARY_QA_DEVELOPER_PROMPT,
    /"personal_pattern_insight"\s*:/,
  );

  const emptyProfile = {
    profile_id: null,
    profile_hash: null,
    decision_question_current: "是否应该换工作",
    profile: null,
  } satisfies PersonalProfileContext;

  const primaryUser = projectUnderstandingUserContext({
    locale: "zh",
    init_only: false,
    user_statement: "最近工作压力很大，经常加班。",
    understanding: baseUnderstanding(),
    legal_candidates: [
      {
        candidate_id: "cand_ok",
        dir_ids: ["DIR-OPT-ON-TABLE"],
        need_ids: [NEED_SAMPLE],
        fact_role_codes: [],
        ddr_ids: [],
        missing_info: "m",
        decision_value: "d",
        expected_info: "e",
        intake_layer: "report_details",
        report_page_ids: [],
        report_section_ids: [],
        evidence_requirements: "user_evidence_required",
        why_it_matters: "w",
      },
    ],
    profile: emptyProfile,
    session: sessionStub(),
    readiness_can_ask: true,
    current_user_message_id: null,
    omit_legal_candidates_for_primary: true,
  });
  assert.equal(
    primaryUser.report_information_needs.needs.length,
    REPORT_INFORMATION_NEEDS.length,
  );
  assert.equal(primaryUser.legal_candidates, undefined);
  assert.equal(
    primaryUser.investigation_selection_bound_to_legal_candidates,
    undefined,
  );

  let hookCalls = 0;
  const session = sessionStub();
  const understanding = baseUnderstanding();

  const result = await generatePrimaryQaTurn({
    session,
    understanding,
    plan: null,
    legal_candidate_ids: ["cand_ok"],
    legal_candidates: [
      {
        candidate_id: "cand_ok",
        direction_id: "DIRN-A",
        dir_ids: ["DIR-A"],
        missing_info: "m",
        decision_value: "d",
        expected_info: "e",
        template_question: "q",
        need_ids: [NEED_SAMPLE],
      },
    ],
    locale: "zh",
    init_only: false,
    user_statement: "最近工作压力很大，经常加班。",
    source_turn_id: "u1",
    testHook: async () => {
      hookCalls += 1;
      return jointHookPayload(NEED_SAMPLE);
    },
  });

  assert.equal(hookCalls, 1, "Primary Q&A must invoke the model hook exactly once");
  if (!result.ok) {
    throw new Error(`primary failed: ${result.reason} ${result.detail ?? ""}`);
  }
  assert.equal(result.call_meta.attempt_count, 1);
  assert.equal(result.output.answer_interpretation.classification, "clear_answer");
  assert.equal(result.output.question_preferences.length, 0);
  assert.equal(result.output.investigation_path.selected_need_id, NEED_SAMPLE);
  assert.equal(result.output.investigation_path.formal_question, FORMAL_ASK);
  assert.ok(!("personal_pattern_insight" in (result.output as object)));
  assert.match(result.output.response.response_text, /高压加班/);

  const auth = decideOrdinaryFormalAskAuthorization({
    selected_need_id: NEED_SAMPLE,
    formal_question: FORMAL_ASK,
    must_ask: true,
    assessment: [],
    blueprint: session.decision_blueprint,
    dc: session.decision_context,
  });
  assert.equal(auth.authorize, true);
  if (!auth.authorize) {
    throw new Error(`expected auth ok, got ${auth.reason}`);
  }

  const withoutAsk = {
    ...jointHookPayload(NEED_SAMPLE),
    investigation_path: {
      ...jointHookPayload(NEED_SAMPLE).investigation_path,
      selected_need_id: null,
      formal_question: null,
    },
  };
  const mustAskFail = parsePrimaryQaModelOutput(withoutAsk, {
    legalCandidateIds: new Set<string>(),
    readinessCanAsk: true,
    mustAsk: true,
    ssotNeedIds: new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id)),
    candidateNeedIds: new Map(),
    session,
    codeLayer: "report_details",
    init_only: false,
  });
  assert.equal(mustAskFail.ok, true);
  if (!mustAskFail.ok) throw new Error("expected parse ok");
  assert.equal(
    mustAskFail.preference_error,
    "must_ask_without_primary_selection",
  );

  console.log("ok: DI21-A Primary Q&A single-call + joint schema + no ZH floors");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});