/**
 * DI21-A: Primary Q&A is one generation invoke; no chart in USER; no ZH floors;
 * answer_interpretation + preferences preserved.
 *
 *   pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-primary-qa-single-call.ts
 */
import assert from "node:assert/strict";
import { PRIMARY_QA_DEVELOPER_PROMPT } from "../lib/poju/decision-intake/primary-qa-developer-prompt";
import {
  generatePrimaryQaTurn,
  parsePrimaryQaModelOutput,
  pickPreferenceAfterDcUpdate,
} from "../lib/poju/decision-intake/primary-qa-model";
import { UNDERSTANDING_DEVELOPER_PROMPT } from "../lib/poju/decision-intake/understanding-developer-prompt";
import type { UnderstandingState } from "../lib/poju/decision-intake/types";
import type { POJUSessionState } from "../lib/poju/types";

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

function jointHookPayload(candidateId: string) {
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
    question_preferences: [
      {
        candidate_id: candidateId,
        question_text: "如果换工作，财务上你能撑多久？",
        rationale: "财务边界影响可行性",
      },
      {
        candidate_id: "cand_dead",
        question_text: "这个问题在更新后应被跳过",
        rationale: "将被剔除",
      },
    ],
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
  assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /question_preferences/);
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

  let hookCalls = 0;
  const cand = "cand_ok";
  const session = sessionStub();
  const understanding = baseUnderstanding();

  const result = await generatePrimaryQaTurn({
    session,
    understanding,
    plan: null,
    legal_candidate_ids: [cand],
    legal_candidates: [
      {
        candidate_id: cand,
        direction_id: "DIRN-A",
        dir_ids: ["DIR-A"],
        missing_info: "m",
        decision_value: "d",
        expected_info: "e",
        template_question: "q",
      },
    ],
    locale: "zh",
    init_only: false,
    user_statement: "最近工作压力很大，经常加班。",
    source_turn_id: "u1",
    testHook: async () => {
      hookCalls += 1;
      return jointHookPayload(cand);
    },
  });

  assert.equal(hookCalls, 1, "Primary Q&A must invoke the model hook exactly once");
  if (!result.ok) {
    throw new Error(`primary failed: ${result.reason} ${result.detail ?? ""}`);
  }
  assert.equal(result.call_meta.attempt_count, 1);
  assert.equal(result.output.answer_interpretation.classification, "clear_answer");
  assert.equal(result.output.question_preferences[0]?.candidate_id, cand);
  assert.ok(!("personal_pattern_insight" in (result.output as object)));
  assert.match(result.output.response.response_text, /高压加班/);

  // Post-DC preference pick drops eliminated candidates
  const picked = pickPreferenceAfterDcUpdate(
    result.output.question_preferences,
    new Set([cand]),
    true,
  );
  assert.equal(picked?.candidate_id, cand);
  const noneLeft = pickPreferenceAfterDcUpdate(
    result.output.question_preferences,
    new Set(["other"]),
    true,
  );
  assert.equal(noneLeft, null);

  // All preferences illegal → preference_error when must_ask (no second attempt / repair)
  const bad = parsePrimaryQaModelOutput(jointHookPayload("not_legal"), {
    legalCandidateIds: new Set([cand]),
    readinessCanAsk: true,
    mustAsk: true,
    ssotNeedIds: new Set<string>(),
    candidateNeedIds: new Map([[cand, [] as readonly string[]]]),
    session,
    codeLayer: "report_details",
    init_only: false,
  });
  assert.equal(bad.ok, true);
  if (!bad.ok) throw new Error("expected parse ok with preference_error");
  assert.equal(bad.preference_error, "empty_question_preferences");
  assert.equal(bad.output.question_preferences.length, 0);

  console.log("ok: DI21-A Primary Q&A single-call + joint schema + no ZH floors");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
