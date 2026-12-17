/**
 * DI21-H H2 — Report Need Assessment + Investigation Path + can_ask/must_ask
 * + history provenance + PFA isolation.
 *
 *   pnpm exec tsx scripts/test-di21-h-h2-report-need-contract.ts
 *
 * Function-behavior tests (no live Luna). Covers H2 §§十一 A–H.
 */
import assert from "node:assert/strict";
import { createWelcomeAssistantMessage } from "../lib/poju/chat-bootstrap";
import {
  provenanceForKind,
  resolveMessageProvenance,
  shouldOmitHistoryContentForPrimary,
} from "../lib/poju/decision-intake/conversation-provenance";
import {
  attachPersonalFeatureMetaToMessage,
  type PersonalFeatureLocalRecord,
} from "../lib/poju/decision-intake/personal-feature-analysis-local-store";
import type { PersonalProfileContext } from "../lib/poju/decision-intake/personal-profile-context";
import { PRIMARY_QA_DEVELOPER_PROMPT } from "../lib/poju/decision-intake/primary-qa-developer-prompt";
import {
  applyPrimaryQaToUnderstandingState,
  parsePrimaryQaModelOutput,
} from "../lib/poju/decision-intake/primary-qa-model";
import {
  REPORT_INFORMATION_NEEDS,
  REPORT_INFORMATION_NEEDS_VERSION,
} from "../lib/poju/decision-intake/report-information-needs.v1";
import {
  buildAskAuthorizationRejectedResult,
  makePrimaryPartialSubstatus,
} from "../lib/poju/decision-intake/invalidate-unauthorized-ask-plan";
import {
  buildEvidenceAnchorContext,
  carryForwardDerivedJudgments,
  clearInvestigationPathSelectedPair,
  computeMustAsk,
  decideOrdinaryFormalAskAuthorization,
  parseInvestigationPath,
  parseReportNeedAssessment,
  PROJECTED_REPORT_NEED_SSOT_FIELDS,
  projectReportInformationNeedsForPrimary,
  primaryNeedInternalCandidateId,
  resolveFormalAskCandidateNeed,
  resolvePrimarySelectedNeed,
  storeInvestigationPath,
  storeReportNeedAssessment,
  syncInvestigationPathToNeed,
} from "../lib/poju/decision-intake/report-need-primary-contract";
import { isDirBlockingNeedActive } from "../lib/poju/decision-intake/report-section-coverage";
import type { AdaptiveTurnResult } from "../lib/poju/decision-intake/types";
import {
  computeReportSectionCoverage,
  resolveReportNeed,
} from "../lib/poju/decision-intake/report-section-coverage";
import { reportInformationNeedById } from "../lib/poju/decision-intake/report-information-needs.v1";
import { refreshDecisionUnderstanding } from "../lib/poju/decision-intake/understanding-state";
import {
  composeCollectingAssistantContent,
  resolveAuthorizedAskBubble,
} from "../lib/poju/decision-intake/resolve-authorized-ask-bubble";
import type {
  AdaptiveQuestionPlan,
  UnderstandingState,
} from "../lib/poju/decision-intake/types";
import { projectUnderstandingUserContext } from "../lib/poju/decision-intake/understanding-user-context-projector";
import type { POJUMessage, POJUSessionState } from "../lib/poju/types";

let passed = 0;
let failed = 0;

function check(label: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (e) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    console.error(e);
  }
}

const NOW = "2026-12-09T12:00:00.000Z";
const NATURAL =
  "你同时在意收入稳定和工作适配，这说明真正要先澄清的不是抽象期待，而是眼前可选路径与约束。";

const NEED_PRIORITIES = "need:dc:DIR-DEF-PRIORITIES";
const NEED_UNACCEPTABLE = "need:dc:DIR-DEF-UNACCEPTABLE";

function ssotIds(): Set<string> {
  return new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id));
}

function emptyUnderstanding(overrides: Partial<UnderstandingState> = {}): UnderstandingState {
  return {
    understanding_id: "u_h2",
    session_id: "s_h2",
    context_id: "c_h2",
    context_version: 1,
    blueprint_version: 1,
    built_at: NOW,
    current_understanding: {
      summary: "",
      decision_question: "要不要换工作",
      confirmed_briefs: [],
      unconfirmed_briefs: [],
      analysis_briefs: [],
      conflict_briefs: [],
      confidence: "low",
    },
    current_intake_layer: "problem_understanding",
    understood: { items: [] },
    need_to_understand: { items: [] },
    personal_pattern_insight: { status: "none", insights: [] },
    readiness: {
      verdict: "continue",
      can_ask: true,
      reasons: [],
    },
    session_budget: {
      soft_budget_limit: 8,
      hard_budget_limit: 20,
      session_asked_count: 0,
      review_cycle: 1,
      cycle_base_asked: 0,
      remaining_hard_budget: 20,
      depth_by_dir: {},
    },
    last_sent_question: null,
    ...overrides,
  } as UnderstandingState;
}

function minimalSession(messages: POJUMessage[] = []): POJUSessionState {
  return {
    session_id: "s_h2",
    original_question: "要不要换工作",
    locked_output_locale: "zh",
    messages,
    created_at: NOW,
    last_interaction_at: NOW,
    expires_at: NOW,
    decision_context: {
      context_id: "c_h2",
      version: 1,
      status: "draft",
      content_hash: "h",
      created_at: NOW,
      updated_at: NOW,
      definition: {
        concrete_event: null,
        stakes: null,
        desired_outcome: null,
        decision_question: "要不要换工作",
        goal_priorities: [],
        unacceptable_outcomes: [],
      },
      reality_facts: [],
      constraints: [],
      hypotheses: [],
      conflicts: [],
      dirs: [
        { dir_id: "DIR-DEF-PRIORITIES", need: "priorities", current_state: "unknown" },
        { dir_id: "DIR-OPT-ON-TABLE", need: "options", current_state: "unknown" },
      ],
    },
    decision_blueprint: {
      blueprint_id: "bp_h2",
      blueprint_version: 1,
      ddr_version: "1",
      dir_catalog_version: "1",
      session_id: "s_h2",
      context_id: "c_h2",
      decision_question: "要不要换工作",
      definition_snapshot: {
        concrete_event: null,
        stakes: null,
        desired_outcome: null,
        decision_question: "要不要换工作",
        goal_priorities: [],
        unacceptable_outcomes: [],
      },
      directions: [
        {
          direction_id: "DIRN-A",
          priority: "P0",
          label: "处境",
          dir_ids: ["DIR-DEF-PRIORITIES", "DIR-OPT-ON-TABLE"],
          needed_info: "priorities",
          completion_criteria: "c",
          depth_soft_cap: 3,
          scope_boundary: "b",
        },
      ],
      dir_ids: ["DIR-DEF-PRIORITIES", "DIR-OPT-ON-TABLE"],
      scope_locked: true,
      page_07_emit: false,
      question_budget: { soft: 8, hard: 20, depth_per_direction: 2 },
      created_at: NOW,
      updated_at: NOW,
    },
  } as unknown as POJUSessionState;
}

function emptyProfile(): PersonalProfileContext {
  return {
    profile_id: null,
    profile_hash: null,
    calculated_at: null,
    personalization_incomplete: false,
    data_availability: { bazi: "missing", ziwei: "missing" },
    field_coverage: {
      four_pillars: false,
      pillars_detail: false,
      day_master: false,
      strength: false,
      pattern: false,
      yong_xi_ji: false,
      da_yun: false,
      bazi_enrichment: false,
      ziwei_closed_set: false,
    },
    structured: null,
    ziwei_closed_set: null,
    qa_binding: {
      profile_id: null,
      profile_version: "1",
      profile_hash: null,
      source: "unavailable",
      calculated_at: NOW,
      bazi_engine: null,
      ziwei_engine: null,
      data_availability: { bazi: "missing", ziwei: "missing" },
      birth_present: false,
    },
  };
}

function parseOpts(input: {
  legal: Set<string>;
  mustAsk: boolean;
  candidateNeedIds?: Map<string, readonly string[]>;
  readinessCanAsk?: boolean;
  session?: POJUSessionState;
}) {
  return {
    legalCandidateIds: input.legal,
    readinessCanAsk: input.readinessCanAsk ?? true,
    mustAsk: input.mustAsk,
    ssotNeedIds: ssotIds(),
    candidateNeedIds:
      input.candidateNeedIds ??
      new Map([...input.legal].map((id) => [id, [] as readonly string[]])),
    session: input.session ?? minimalSession(),
    codeLayer: "problem_understanding" as const,
    init_only: false,
  };
}

function sessionWithFacts(
  facts: Array<{ fact_id: string; related_dir_ids: string[] }>,
): POJUSessionState {
  const session = minimalSession();
  const dc = session.decision_context!;
  return {
    ...session,
    decision_context: {
      ...dc,
      reality_facts: facts.map((f) => ({
        fact_id: f.fact_id,
        text: f.fact_id,
        status: "unverified",
        related_dir_ids: f.related_dir_ids,
        source_turn_id: "t0",
        created_at: NOW,
      })),
    },
  } as POJUSessionState;
}

function jointPayload(opts: {
  response_text: string;
  preferences: Array<{ candidate_id: string; question_text: string }>;
  assessment?: unknown;
  /** Omit to skip explicit path consistency; pass null-selection object to test no-ask. */
  path?: unknown;
  include_path?: boolean;
}) {
  const includePath = opts.include_path === true || opts.path !== undefined;
  return {
    answer_interpretation: {
      classification: "clear_answer",
      extracted_items: [],
      unresolved_aspects: [],
      explanation: "ok",
    },
    understanding: {
      current_understanding_narrative:
        "用户在比较收入稳定与工作适配，仍需核实现实可选路径与硬约束后再做判断。",
      understood_labels: [],
      need_to_understand: [],
      problem_understanding_assessment: {
        statement: "s",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: false,
      },
      desired_outcome_assessment: {
        statement: "s",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: false,
      },
      report_coverage_assessment: { missing_required_sections: [], notes: "" },
      current_intake_layer: "problem_understanding",
    },
    report_need_assessment: opts.assessment ?? [],
    ...(includePath
      ? {
          investigation_path:
            opts.path ??
            ({
              current_focus: "",
              selected_need_id: null,
              formal_question: null,
              selection_reason: "deferred",
              deferred_need_ids: [],
              not_relevant_need_ids: [],
              already_sufficient_need_ids: [],
              insufficient_evidence_need_ids: [],
              topic_reassessment_required: false,
              next_focus_hints: [],
            } as const),
        }
      : {}),
    question_preferences: opts.preferences.map((p) => ({
      ...p,
      rationale: "r",
    })),
    response: {
      response_text: opts.response_text,
      suggested_replies: [
        { label: "继续", value: "我们继续往下聊" },
        { label: "补充", value: "我再补充一点背景" },
        { label: "不确定", value: "这一点我还不确定" },
      ],
    },
    pending_control_resolution: null,
    pending_answer_resolution: null,
    intake_protection_resolution: {
      kind: "valid_answer",
      evidence_summary: "h2_report_need_default_valid_answer",
    },
  };
}

function basePlan(text: string): AdaptiveQuestionPlan {
  return {
    plan_id: "plan_h2",
    candidate_id: "cand_a",
    direction_id: "dir_main",
    ddr_ids: ["ddr_1"],
    dir_ids: ["DIR-OPT-ON-TABLE"],
    need_ids: [NEED_PRIORITIES],
    fact_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
    missing_info: "options",
    decision_value: "high",
    ask_now_reason: "gap",
    expected_info: "有哪些真实可选方案",
    depth: 1,
    budget_cost: 1,
    remaining_hard_budget: 8,
    gate_class: "P0",
    scope_boundary: "collecting",
    rationale: "test",
    question_text: text,
    built_at: NOW,
    scoring_path: "test",
  };
}

function main() {
  console.log("DI21-H H2 report need contract");

  // --- Prompt / architecture ---
  check("H: Primary prompt distinguishes can_ask vs must_ask; no third-call duties", () => {
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /must_ask/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /can_ask/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /report_need_assessment/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /investigation_path/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /report_information_needs/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /provenance/);
    assert.doesNotMatch(PRIMARY_QA_DEVELOPER_PROMPT, /personal_profile\.structured/);
    assert.match(
      PRIMARY_QA_DEVELOPER_PROMPT,
      /turn_control\.can_ask === false：selected_need_id 与 formal_question 必须为 null/,
    );
  });

  // --- A: Report SSOT completeness ---
  check("A: Primary projection includes full SSOT need set + fields", () => {
    const session = minimalSession();
    const projected = projectReportInformationNeedsForPrimary({
      dc: session.decision_context,
      blueprint: session.decision_blueprint,
    });
    assert.equal(
      projected.report_information_needs_version,
      REPORT_INFORMATION_NEEDS_VERSION,
    );
    const ids = new Set(projected.needs.map((n) => n.need_id));
    assert.equal(ids.size, REPORT_INFORMATION_NEEDS.length);
    for (const need of REPORT_INFORMATION_NEEDS) {
      assert.ok(ids.has(need.need_id), `missing ${need.need_id}`);
    }
    const sample = projected.needs.find((n) => n.need_id === NEED_PRIORITIES);
    assert.ok(sample);
    assert.equal(sample!.source_kind, "decision_context");
    assert.equal(sample!.applicability, "model_judged");
    assert.ok(sample!.ask_policy);
    assert.ok(sample!.necessity);
    assert.ok(Array.isArray(sample!.dir_ids));
    assert.ok(Array.isArray(sample!.fact_role_refs));
    assert.ok(sample!.fact_summary);

    const always = projected.needs.find((n) => n.applicability === "always");
    assert.ok(always);
    assert.equal(always!.code_applicability_active, true);

    const page07 = projected.needs.find(
      (n) => n.applicability === "page_07_topic_active",
    );
    assert.ok(page07);
    assert.equal(page07!.code_applicability_active, false);

    const modelJudged = projected.needs.find(
      (n) => n.applicability === "model_judged",
    );
    assert.ok(modelJudged);
    assert.equal(modelJudged!.code_applicability_active, null);

    const local = projected.needs.find((n) => n.source_kind === "local_profile");
    assert.ok(local);
    assert.equal(local!.user_ask_eligible, false);
  });

  check("A2: Primary USER exposes full report_information_needs; omits legal pool", () => {
    const session = minimalSession();
    const understanding = emptyUnderstanding();
    const primaryCtx = projectUnderstandingUserContext({
      locale: "zh",
      init_only: false,
      user_statement: "我还在犹豫",
      understanding,
      legal_candidates: [
        {
          candidate_id: "cand_a",
          dir_ids: ["DIR-DEF-PRIORITIES"],
          need_ids: [NEED_PRIORITIES],
          fact_role_codes: ["v1/dir/DIR-DEF-PRIORITIES/role/priority"],
          ddr_ids: ["ddr_x"],
          missing_info: "priorities",
          decision_value: "high",
          expected_info: "目标优先级",
          intake_layer: "desired_outcome",
          report_page_ids: ["01"],
          report_section_ids: ["01:B"],
          evidence_requirements: "user_evidence_required",
          why_it_matters: "排序依据",
        },
      ],
      profile: emptyProfile(),
      session,
      readiness_can_ask: true,
      current_user_message_id: null,
      omit_legal_candidates_for_primary: true,
    });
    assert.equal(
      primaryCtx.report_information_needs.needs.length,
      REPORT_INFORMATION_NEEDS.length,
    );
    assert.equal(primaryCtx.legal_candidates, undefined);
    assert.equal(
      primaryCtx.investigation_selection_bound_to_legal_candidates,
      undefined,
    );
    assert.equal(primaryCtx.turn_control.can_ask, true);

    const legacyCtx = projectUnderstandingUserContext({
      locale: "zh",
      init_only: false,
      user_statement: "我还在犹豫",
      understanding,
      legal_candidates: [
        {
          candidate_id: "cand_a",
          dir_ids: ["DIR-DEF-PRIORITIES"],
          need_ids: [NEED_PRIORITIES],
          fact_role_codes: ["v1/dir/DIR-DEF-PRIORITIES/role/priority"],
          ddr_ids: ["ddr_x"],
          missing_info: "priorities",
          decision_value: "high",
          expected_info: "目标优先级",
          intake_layer: "desired_outcome",
          report_page_ids: ["01"],
          report_section_ids: ["01:B"],
          evidence_requirements: "user_evidence_required",
          why_it_matters: "排序依据",
        },
      ],
      profile: emptyProfile(),
      session,
      readiness_can_ask: true,
      current_user_message_id: null,
    });
    assert.equal(legacyCtx.legal_candidates?.length, 1);
    assert.equal(legacyCtx.investigation_selection_bound_to_legal_candidates, true);
  });

  // --- B: Path binds selected_need_id + formal_question (no candidate pool authority) ---
  check("B: illegal need / missing formal question rejected", () => {
    const badNeed = parseInvestigationPath(
      {
        selected_need_id: "need:fabricated",
        formal_question: "请说明你的真实处境？",
        selection_reason: "x",
      },
      { ssotNeedIds: ssotIds() },
    );
    assert.equal(badNeed.ok, false);

    const needWithoutQuestion = parseInvestigationPath(
      {
        selected_need_id: NEED_PRIORITIES,
        formal_question: null,
        selection_reason: "x",
      },
      { ssotNeedIds: ssotIds() },
    );
    assert.equal(needWithoutQuestion.ok, false);

    const ok = parseInvestigationPath(
      {
        current_focus: "priorities",
        selected_need_id: NEED_PRIORITIES,
        formal_question: "你现在最看重的结果排序是什么？",
        selection_reason: "mapped",
        deferred_need_ids: [],
        not_relevant_need_ids: [],
        already_sufficient_need_ids: [],
        insufficient_evidence_need_ids: [],
        topic_reassessment_required: false,
        next_focus_hints: [],
      },
      { ssotNeedIds: ssotIds(), blueprint: minimalSession().decision_blueprint },
    );
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.path.formal_question, "你现在最看重的结果排序是什么？");
    }
  });

  // --- C: Report Need Assessment ---
  check("C: assessment statuses + always override ban + no RealityFacts write", () => {
    const alwaysNeed = REPORT_INFORMATION_NEEDS.find(
      (n) => n.applicability === "always",
    )!;
    const banned = parseReportNeedAssessment(
      [
        {
          need_id: alwaysNeed.need_id,
          status: "not_relevant",
          rationale: "should fail",
        },
      ],
      ssotIds(),
    );
    // FU5: item-level always-override ban degrades locally; does not fail parse.
    assert.equal(banned.ok, true);
    if (!banned.ok) return;
    assert.equal(banned.items.length, 1);
    assert.equal(banned.items[0]!.status, "insufficient_evidence");
    assert.ok(
      banned.diagnostics.some((d) =>
        d.reason.startsWith("cannot_override_always:"),
      ),
    );

    const statuses = [
      "relevant_now",
      "relevant_later",
      "conditional",
      "not_relevant",
      "already_sufficient",
      "insufficient_evidence",
    ] as const;
    const rows = statuses.map((status, i) => {
      const need =
        REPORT_INFORMATION_NEEDS.find((n) => n.applicability === "model_judged") ??
        REPORT_INFORMATION_NEEDS[i];
      // pick distinct need ids
      const modelNeeds = REPORT_INFORMATION_NEEDS.filter(
        (n) => n.applicability === "model_judged",
      );
      const n = modelNeeds[i] ?? modelNeeds[0];
      return {
        need_id: n.need_id,
        status,
        rationale: `r-${status}`,
        ...(status === "conditional" ? { condition: "若对方是长期合作" } : {}),
        ...(status === "already_sufficient"
          ? { evidence_anchors: ["fact_1"] }
          : {}),
      };
    });
    // ensure unique need ids
    const used = new Set<string>();
    const uniqueRows = rows.map((row, i) => {
      const modelNeeds = REPORT_INFORMATION_NEEDS.filter(
        (n) =>
          n.applicability === "model_judged" &&
          n.source_kind === "decision_context" &&
          n.dir_ids.length > 0,
      );
      let pick = modelNeeds[i]?.need_id ?? modelNeeds[0].need_id;
      if (used.has(pick)) {
        pick =
          modelNeeds.find((n) => !used.has(n.need_id))?.need_id ??
          `${pick}-dup`;
      }
      used.add(pick);
      return { ...row, need_id: pick };
    });
    const sufficientRow = uniqueRows.find((r) => r.status === "already_sufficient");
    const sufficientNeed = sufficientRow
      ? reportInformationNeedById(sufficientRow.need_id)
      : null;
    const evidence = {
      fact_dir_ids: new Map<string, readonly string[]>([
        [
          "fact_1",
          sufficientNeed?.dir_ids?.length
            ? [...sufficientNeed.dir_ids]
            : ["DIR-DEF-PRIORITIES"],
        ],
      ]),
    };
    const parsed = parseReportNeedAssessment(uniqueRows, ssotIds(), evidence);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.items.length, statuses.length);

    const illegal = parseReportNeedAssessment(
      [{ need_id: "need:nope", status: "relevant_now", rationale: "x" }],
      ssotIds(),
    );
    assert.equal(illegal.ok, false);

    const dup = parseReportNeedAssessment(
      [
        {
          need_id: NEED_PRIORITIES,
          status: "relevant_later",
          rationale: "a",
        },
        {
          need_id: NEED_PRIORITIES,
          status: "relevant_now",
          rationale: "b",
        },
      ],
      ssotIds(),
    );
    // FU5: duplicate → neither row authoritative; one insufficient_evidence.
    assert.equal(dup.ok, true);
    if (!dup.ok) return;
    assert.equal(dup.items.length, 1);
    assert.equal(dup.items[0]!.need_id, NEED_PRIORITIES);
    assert.equal(dup.items[0]!.status, "insufficient_evidence");
    assert.ok(
      dup.diagnostics.some(
        (d) => d.reason === `duplicate_need_assessment:${NEED_PRIORITIES}`,
      ),
    );

    const conditionalMissing = parseReportNeedAssessment(
      [
        {
          need_id: NEED_PRIORITIES,
          status: "conditional",
          rationale: "no condition",
        },
      ],
      ssotIds(),
    );
    assert.equal(conditionalMissing.ok, true);
    if (!conditionalMissing.ok) return;
    assert.equal(conditionalMissing.items[0]!.status, "insufficient_evidence");
    assert.ok(
      conditionalMissing.diagnostics.some(
        (d) =>
          d.reason === `conditional_missing_condition:${NEED_PRIORITIES}`,
      ),
    );

    // Store as derived understanding — not RealityFacts
    const understanding = emptyUnderstanding();
    const applied = applyPrimaryQaToUnderstandingState(
      understanding,
      null,
      {
        answer_interpretation: {
          classification: "clear_answer",
          extracted_items: [],
          unresolved_aspects: [],
          explanation: "ok",
        },
        understanding: {
          current_understanding_narrative: NATURAL,
          understood_labels: [],
          need_to_understand: [],
          problem_understanding_assessment: {
            statement: "s",
            supporting_fact_ids: [],
            unresolved_ambiguities: [],
            sufficient_proposal: false,
          },
          desired_outcome_assessment: {
            statement: "s",
            supporting_fact_ids: [],
            unresolved_ambiguities: [],
            sufficient_proposal: false,
          },
          report_coverage_assessment: {
            missing_required_sections: [],
            notes: "",
          },
          current_intake_layer: "problem_understanding",
        },
        report_need_assessment: [
          {
            need_id: NEED_PRIORITIES,
            status: "not_relevant",
            rationale: "本案不涉及优先级排序",
          },
        ],
        investigation_path: {
          current_focus: "",
          selected_need_id: null,
          formal_question: null,
          selection_reason: "not_relevant",
          deferred_need_ids: [],
          not_relevant_need_ids: [NEED_PRIORITIES],
          already_sufficient_need_ids: [],
          insufficient_evidence_need_ids: [],
          topic_reassessment_required: false,
          next_focus_hints: [],
        },
        question_preferences: [],
        response: { response_text: NATURAL, suggested_replies: [] },
      },
      "要不要换工作",
      NOW,
    );
    assert.ok(applied.understanding.report_need_assessment);
    assert.equal(
      applied.understanding.report_need_assessment!.items[0].status,
      "not_relevant",
    );
    assert.equal(
      applied.understanding.report_need_assessment!
        .report_information_needs_version,
      REPORT_INFORMATION_NEEDS_VERSION,
    );
    // RealityFacts untouched on session (apply only mutates understanding)
    assert.equal(
      (applied.understanding as { reality_facts?: unknown }).reality_facts,
      undefined,
    );
  });

  // --- D: Investigation Path + can_ask/must_ask ---
  check("D: path uses formal_question; no-question when !must_ask", () => {
    const ask = "你现在最看重的结果排序是什么？";
    const legal = new Set(["cand_a"]);
    const map = new Map<string, readonly string[]>([
      ["cand_a", [NEED_PRIORITIES]],
    ]);
    const withAsk = parsePrimaryQaModelOutput(
      jointPayload({
        response_text: NATURAL,
        preferences: [],
        assessment: [
          {
            need_id: NEED_PRIORITIES,
            status: "relevant_now",
            rationale: "优先级未知",
          },
        ],
        path: {
          current_focus: "priorities",
          selected_need_id: NEED_PRIORITIES,
          formal_question: ask,
          selection_reason: "blocking clarity",
          deferred_need_ids: [],
          not_relevant_need_ids: [],
          already_sufficient_need_ids: [],
          insufficient_evidence_need_ids: [],
          topic_reassessment_required: false,
          next_focus_hints: ["options"],
        },
      }),
      parseOpts({ legal, mustAsk: true, candidateNeedIds: map }),
    );
    assert.equal(withAsk.ok, true);
    if (!withAsk.ok) return;
    assert.equal(
      withAsk.output.investigation_path.selected_need_id,
      NEED_PRIORITIES,
    );
    assert.equal(withAsk.output.investigation_path.formal_question, ask);
    assert.equal(withAsk.output.question_preferences.length, 0);

    const noAsk = parsePrimaryQaModelOutput(
      jointPayload({
        response_text: NATURAL,
        preferences: [],
        assessment: [
          {
            need_id: NEED_PRIORITIES,
            status: "relevant_later",
            rationale: "先稳住局势再谈优先级",
          },
          {
            need_id: NEED_UNACCEPTABLE,
            status: "already_sufficient",
            rationale: "已说明不能接受降薪断缴",
            evidence_anchors: ["fact_x"],
          },
        ],
        path: {
          current_focus: "stabilize",
          selected_need_id: null,
          formal_question: null,
          selection_reason: "relevant_later + already_sufficient",
          deferred_need_ids: [NEED_PRIORITIES],
          not_relevant_need_ids: [],
          already_sufficient_need_ids: [NEED_UNACCEPTABLE],
          insufficient_evidence_need_ids: [],
          topic_reassessment_required: false,
          next_focus_hints: [],
        },
      }),
      parseOpts({
        legal,
        mustAsk: false,
        candidateNeedIds: map,
        session: sessionWithFacts([
          { fact_id: "fact_x", related_dir_ids: ["DIR-DEF-UNACCEPTABLE"] },
        ]),
      }),
    );
    assert.equal(noAsk.ok, true);
    if (!noAsk.ok) return;
    assert.equal(noAsk.preference_error, undefined);
    assert.equal(noAsk.output.question_preferences.length, 0);
    assert.equal(noAsk.output.response.response_text, NATURAL);

    const forcedEmpty = parsePrimaryQaModelOutput(
      jointPayload({
        response_text: NATURAL,
        preferences: [],
        path: {
          current_focus: "",
          selected_need_id: null,
          formal_question: null,
          selection_reason: "",
          deferred_need_ids: [],
          not_relevant_need_ids: [],
          already_sufficient_need_ids: [],
          insufficient_evidence_need_ids: [],
          topic_reassessment_required: false,
          next_focus_hints: [],
        },
      }),
      parseOpts({ legal, mustAsk: true }),
    );
    assert.equal(forcedEmpty.ok, true);
    if (!forcedEmpty.ok) return;
    assert.equal(
      forcedEmpty.preference_error,
      "must_ask_without_primary_selection",
    );
  });

  check("D2: computeMustAsk requires blocking obligation, not mere candidates", () => {
    const soft = computeMustAsk({
      can_ask: true,
      understanding: emptyUnderstanding(),
      legal_candidate_dir_ids: new Set(["DIR-DEF-PRIORITIES"]),
      unresolved_conflict: false,
    });
    assert.equal(soft, false);

    const blocking = computeMustAsk({
      can_ask: true,
      understanding: emptyUnderstanding({
        need_to_understand: {
          items: [
            {
              kind: "dir_based",
              dir_id: "DIR-DEF-PRIORITIES",
              ddr_ids: [],
              direction_id: "DIRN-A",
              priority: "P0",
              why: "优先级未知",
              missing_content: "priorities",
              may_affect_p5_ranking: false,
              gap_type: "unknown",
              must_continue: true,
            },
          ],
        },
      }),
      legal_candidate_dir_ids: new Set(["DIR-DEF-PRIORITIES"]),
      unresolved_conflict: false,
    });
    assert.equal(blocking, true);

    const conflict = computeMustAsk({
      can_ask: true,
      understanding: emptyUnderstanding(),
      legal_candidate_dir_ids: new Set(["DIR-DEF-PRIORITIES"]),
      unresolved_conflict: true,
    });
    assert.equal(conflict, true);

    const cannotAsk = computeMustAsk({
      can_ask: false,
      understanding: emptyUnderstanding(),
      legal_candidate_dir_ids: new Set(["DIR-DEF-PRIORITIES"]),
      unresolved_conflict: true,
    });
    assert.equal(cannotAsk, false);
  });

  // --- E: Three user paths (path state differs; still bound to legal set) ---
  check("E: three users → different assessment/path; still legal-bound", () => {
    const legal = new Set(["cand_work", "cand_goal"]);
    const map = new Map<string, readonly string[]>([
      ["cand_work", ["need:dc:DIR-OPT-ON-TABLE"]],
      ["cand_goal", [NEED_PRIORITIES]],
    ]);
    // Ensure those need ids exist; fall back to known SSOT ids if catalog naming differs
    const workNeed =
      [...ssotIds()].find((id) => id.includes("OPT") || id.includes("EMPLOY")) ??
      NEED_PRIORITIES;
    map.set("cand_work", [workNeed]);

    const workDir =
      reportInformationNeedById(workNeed)?.dir_ids[0] ?? "DIR-OPT-ON-TABLE";
    const factSession = sessionWithFacts([
      { fact_id: "fact_work", related_dir_ids: [workDir] },
      { fact_id: "f1", related_dir_ids: [workDir] },
      { fact_id: "f2", related_dir_ids: ["DIR-DEF-PRIORITIES"] },
    ]);

    const userA = parsePrimaryQaModelOutput(
      jointPayload({
        response_text: NATURAL,
        preferences: [
          {
            candidate_id: "cand_work",
            question_text: "你现在真实的工作处境是什么？",
          },
        ],
        assessment: [
          {
            need_id: workNeed,
            status: "relevant_now",
            rationale: "工作现实缺失",
          },
        ],
        path: {
          current_focus: "work_reality",
          selected_need_id: workNeed,
          formal_question: "你现在真实的工作处境是什么？",
          selection_reason: "missing work facts",
          deferred_need_ids: [NEED_PRIORITIES],
          not_relevant_need_ids: [],
          already_sufficient_need_ids: [],
          insufficient_evidence_need_ids: [],
          topic_reassessment_required: false,
          next_focus_hints: ["goals"],
        },
      }),
      parseOpts({
        legal,
        mustAsk: true,
        candidateNeedIds: map,
        session: factSession,
      }),
    );
    assert.equal(userA.ok, true);

    const userB = parsePrimaryQaModelOutput(
      jointPayload({
        response_text: NATURAL,
        preferences: [
          {
            candidate_id: "cand_goal",
            question_text: "你更看重稳定还是成长空间？",
          },
        ],
        assessment: [
          {
            need_id: workNeed,
            status: "already_sufficient",
            rationale: "工作现实已充分",
            evidence_anchors: ["fact_work"],
          },
          {
            need_id: NEED_PRIORITIES,
            status: "relevant_now",
            rationale: "目标仍需澄清",
          },
        ],
        path: {
          current_focus: "goals",
          selected_need_id: NEED_PRIORITIES,
          formal_question: "你更看重稳定还是成长空间？",
          selection_reason: "clarify priorities",
          deferred_need_ids: [],
          not_relevant_need_ids: [],
          already_sufficient_need_ids: [workNeed],
          insufficient_evidence_need_ids: [],
          topic_reassessment_required: false,
          next_focus_hints: [],
        },
      }),
      parseOpts({
        legal,
        mustAsk: false,
        candidateNeedIds: map,
        session: factSession,
      }),
    );
    assert.equal(userB.ok, true);

    const userC = parsePrimaryQaModelOutput(
      jointPayload({
        response_text: NATURAL,
        preferences: [],
        assessment: [
          {
            need_id: workNeed,
            status: "already_sufficient",
            rationale: "充分",
            evidence_anchors: ["f1"],
          },
          {
            need_id: NEED_PRIORITIES,
            status: "already_sufficient",
            rationale: "充分",
            evidence_anchors: ["f2"],
          },
        ],
        path: {
          current_focus: "ready",
          selected_need_id: null,
          formal_question: null,
          selection_reason: "all sufficient",
          deferred_need_ids: [],
          not_relevant_need_ids: [],
          already_sufficient_need_ids: [workNeed, NEED_PRIORITIES],
          insufficient_evidence_need_ids: [],
          topic_reassessment_required: false,
          next_focus_hints: [],
        },
      }),
      parseOpts({
        legal,
        mustAsk: false,
        candidateNeedIds: map,
        session: factSession,
      }),
    );
    assert.equal(userC.ok, true);
    if (!userA.ok || !userB.ok || !userC.ok) return;
    assert.notEqual(
      userA.output.investigation_path.selected_need_id,
      userB.output.investigation_path.selected_need_id,
    );
    assert.notEqual(
      userA.output.investigation_path.formal_question,
      userB.output.investigation_path.formal_question,
    );
    assert.equal(userC.output.investigation_path.formal_question, null);
    assert.equal(userC.output.question_preferences.length, 0);
  });

  // --- F: History provenance + PFA ---
  check("F: provenance stamps + PFA body omitted from Primary history", () => {
    const welcome = createWelcomeAssistantMessage("zh");
    assert.equal(
      resolveMessageProvenance(welcome).kind,
      "system_welcome",
    );
    const matrix: POJUMessage = {
      role: "assistant",
      content: "画像简介",
      timestamp: NOW,
      client_id: "matrix_welcome",
      meta: {
        kind: "welcome",
        matrix_welcome: true,
        conversation_provenance: provenanceForKind("local_profile_introduction"),
      },
    };
    assert.equal(
      resolveMessageProvenance(matrix).kind,
      "local_profile_introduction",
    );

    const user: POJUMessage = {
      role: "user",
      content: "我想换工作",
      timestamp: NOW,
      client_id: "u1",
      meta: {
        conversation_provenance: {
          kind: "user_authored",
          fact_authority: "user",
        },
      },
    };
    assert.equal(resolveMessageProvenance(user).kind, "user_authored");

    const natural: POJUMessage = {
      role: "assistant",
      content: NATURAL,
      timestamp: NOW,
      client_id: "a1",
      meta: {
        conversation_provenance: {
          kind: "assistant_natural_response",
          fact_authority: "non_user",
        },
        di2_natural_reply_displayed: true,
      },
    };
    assert.equal(
      resolveMessageProvenance(natural).kind,
      "assistant_natural_response",
    );

    const formal: POJUMessage = {
      role: "assistant",
      content: "正式问：你现在的约束是什么？",
      timestamp: NOW,
      client_id: "a2",
      meta: {
        conversation_provenance: {
          kind: "assistant_formal_question",
          fact_authority: "non_user",
        },
        m1_authorized_question: true,
        di2_authorized_ask_displayed: true,
      },
    };
    assert.equal(
      resolveMessageProvenance(formal).kind,
      "assistant_formal_question",
    );

    const legacy: POJUMessage = {
      role: "assistant",
      content: "旧消息无来源",
      timestamp: NOW,
    };
    assert.equal(resolveMessageProvenance(legacy).kind, "legacy_unknown");

    const pfaBase: POJUMessage = {
      role: "assistant",
      content: "",
      timestamp: NOW,
      client_id: "pfa1",
    };
    const pfaRecord: PersonalFeatureLocalRecord = {
      id: "s_h2|pfa1|att_1",
      owner_key: "local",
      session_id: "s_h2",
      assistant_message_id: "pfa1",
      analysis_id: "pfa_1",
      attempt_id: "att_1",
      attempt_started_at: NOW,
      attempt_seq: 1,
      source_turn_id: null,
      status: "available",
      plain_analysis: "SECRET_PFA_BODY_SHOULD_NOT_ENTER_PRIMARY",
      basis_text: "SECRET_BASIS",
      basis_text_marked: "SECRET_MARKED",
      source_fields: [],
      profile_hash: null,
      schema_version: null,
      locale: "zh",
      reason: null,
      updated_at: NOW,
    };
    const withPfa = attachPersonalFeatureMetaToMessage(pfaBase, pfaRecord);
    const pfaProv = resolveMessageProvenance(withPfa);
    assert.equal(pfaProv.kind, "pfa_display_only");
    assert.equal(shouldOmitHistoryContentForPrimary(pfaProv), true);

    const session = minimalSession([
      welcome,
      user,
      natural,
      formal,
      legacy,
      withPfa,
    ]);
    const ctx = projectUnderstandingUserContext({
      locale: "zh",
      init_only: false,
      user_statement: "下一句",
      understanding: emptyUnderstanding(),
      legal_candidates: [],
      profile: emptyProfile(),
      session,
      readiness_can_ask: true,
    });
    assert.ok(ctx.conversation_history.length >= 5);
    const pfaHist = ctx.conversation_history.find(
      (h) => h.provenance.kind === "pfa_display_only",
    );
    assert.ok(pfaHist);
    assert.equal(pfaHist!.content, "");
    assert.equal(
      ctx.conversation_history.some((h) =>
        h.content.includes("SECRET_PFA_BODY"),
      ),
      false,
    );
    assert.ok(
      ctx.conversation_history.some(
        (h) => h.provenance.kind === "user_authored",
      ),
    );
    assert.ok(
      ctx.conversation_history.some(
        (h) => h.provenance.kind === "legacy_unknown",
      ),
    );
  });

  // --- G: reply independence ---
  check("G: natural reply independent of ask authorization", () => {
    const ask = "你现在真实的可选方案有哪些？";
    const legal = new Set(["cand_a"]);
    const okBoth = parsePrimaryQaModelOutput(
      jointPayload({
        response_text: NATURAL,
        preferences: [],
        path: {
          current_focus: "options",
          selected_need_id: NEED_PRIORITIES,
          formal_question: ask,
          selection_reason: "test",
          deferred_need_ids: [],
          not_relevant_need_ids: [],
          already_sufficient_need_ids: [],
          insufficient_evidence_need_ids: [],
          topic_reassessment_required: false,
          next_focus_hints: [],
        },
      }),
      parseOpts({ legal, mustAsk: true }),
    );
    assert.equal(okBoth.ok, true);

    const illegalAsk = parsePrimaryQaModelOutput(
      jointPayload({
        response_text: NATURAL,
        preferences: [{ candidate_id: "nope", question_text: ask }],
        path: {
          current_focus: "",
          selected_need_id: null,
          formal_question: null,
          selection_reason: "",
          deferred_need_ids: [],
          not_relevant_need_ids: [],
          already_sufficient_need_ids: [],
          insufficient_evidence_need_ids: [],
          topic_reassessment_required: false,
          next_focus_hints: [],
        },
      }),
      parseOpts({ legal, mustAsk: true }),
    );
    assert.equal(illegalAsk.ok, true);
    if (!illegalAsk.ok) return;
    assert.equal(illegalAsk.output.response.response_text, NATURAL);
    assert.equal(
      illegalAsk.preference_error,
      "must_ask_without_primary_selection",
    );

    const noAsk = parsePrimaryQaModelOutput(
      jointPayload({ response_text: NATURAL, preferences: [] }),
      parseOpts({ legal, mustAsk: false }),
    );
    assert.equal(noAsk.ok, true);
    if (!noAsk.ok) return;
    assert.equal(noAsk.output.response.response_text, NATURAL);

    const bubble = resolveAuthorizedAskBubble({
      plan: basePlan(ask),
      authorized_question: ask,
      model_response_text: NATURAL,
    });
    const composed = composeCollectingAssistantContent({
      model_response_text: NATURAL,
      ask_bubble: bubble,
    });
    assert.ok(composed.content.includes(NATURAL));
    assert.equal(NATURAL.includes(ask), false);
  });

  // --- H note: call count / regress covered by existing DI21-G scripts ---
  check("H note: Primary output strips legacy question_preferences", () => {
    assert.match(
      PRIMARY_QA_DEVELOPER_PROMPT,
      /不要输出 question_preferences/,
    );
    const many = Array.from({ length: 12 }, (_, i) => ({
      candidate_id: `cand_${i}`,
      question_text: `问${i}：还需要补充哪些现实约束？`,
      rationale: "r",
    }));
    const legal = new Set(many.map((p) => p.candidate_id));
    const parsed = parsePrimaryQaModelOutput(
      jointPayload({
        response_text: NATURAL,
        preferences: many,
        path: {
          current_focus: "constraints",
          selected_need_id: NEED_PRIORITIES,
          formal_question: "还需要补充哪些现实约束？",
          selection_reason: "test",
          deferred_need_ids: [],
          not_relevant_need_ids: [],
          already_sufficient_need_ids: [],
          insufficient_evidence_need_ids: [],
          topic_reassessment_required: false,
          next_focus_hints: [],
        },
      }),
      parseOpts({ legal, mustAsk: true }),
    );
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.output.question_preferences.length, 0);
  });

  // --- H2-R1 focused repairs ---
  check("R1-1: assessment/path survive refresh; invalidate on DC/BP version change", () => {
    const session = minimalSession();
    const understanding = emptyUnderstanding();
    const assessed = storeReportNeedAssessment({
      items: [
        {
          need_id: NEED_PRIORITIES,
          status: "not_relevant",
          rationale: "本案不涉及",
        },
      ],
      understanding,
      now: NOW,
    });
    const path = storeInvestigationPath({
      path: {
        current_focus: "x",
        selected_need_id: null,
        formal_question: null,
        selection_reason: "n/a",
        deferred_need_ids: [],
        not_relevant_need_ids: [NEED_PRIORITIES],
        already_sufficient_need_ids: [],
        insufficient_evidence_need_ids: [],
        topic_reassessment_required: false,
        next_focus_hints: [],
      },
      understanding,
      now: NOW,
    });
    const withDerived = {
      ...understanding,
      report_need_assessment: assessed,
      investigation_path: path,
    };
    const same = carryForwardDerivedJudgments({
      previous: withDerived,
      context_id: withDerived.context_id,
      context_version: withDerived.context_version,
      blueprint_version: withDerived.blueprint_version,
    });
    assert.ok(same.report_need_assessment);
    assert.ok(same.investigation_path);

    const dcBump = carryForwardDerivedJudgments({
      previous: withDerived,
      context_id: withDerived.context_id,
      context_version: withDerived.context_version + 1,
      blueprint_version: withDerived.blueprint_version,
    });
    assert.equal(dcBump.report_need_assessment, undefined);
    assert.equal(dcBump.investigation_path, undefined);

    const bpBump = carryForwardDerivedJudgments({
      previous: withDerived,
      context_id: withDerived.context_id,
      context_version: withDerived.context_version,
      blueprint_version: withDerived.blueprint_version + 1,
    });
    assert.equal(bpBump.report_need_assessment, undefined);

    const refreshed = refreshDecisionUnderstanding({
      ...session,
      decision_understanding: withDerived,
    });
    assert.ok(refreshed.decision_understanding?.report_need_assessment);
    assert.ok(refreshed.decision_understanding?.investigation_path);
    assert.deepEqual(session.decision_context?.reality_facts, []);
  });

  check("R1-2: model_judged not_relevant / already_sufficient affect coverage", () => {
    const session = sessionWithFacts([
      {
        fact_id: "fact_prio",
        related_dir_ids: ["DIR-DEF-PRIORITIES"],
      },
    ]);
    const need = reportInformationNeedById(NEED_PRIORITIES)!;
    assert.equal(need.applicability, "model_judged");
    const base = resolveReportNeed(
      need,
      session.decision_context!,
      session.decision_blueprint,
      false,
      null,
    );
    assert.equal(base, "missing_collectable");

    const understanding = emptyUnderstanding();
    const notRelevant = storeReportNeedAssessment({
      items: [
        {
          need_id: NEED_PRIORITIES,
          status: "not_relevant",
          rationale: "不适用",
        },
      ],
      understanding,
      now: NOW,
    });
    assert.equal(
      resolveReportNeed(
        need,
        session.decision_context!,
        session.decision_blueprint,
        false,
        notRelevant,
      ),
      "not_applicable",
    );

    const sufficient = storeReportNeedAssessment({
      items: [
        {
          need_id: NEED_PRIORITIES,
          status: "already_sufficient",
          rationale: "已充分",
          evidence_anchors: ["fact_prio"],
        },
      ],
      understanding,
      now: NOW,
    });
    assert.equal(
      resolveReportNeed(
        need,
        session.decision_context!,
        session.decision_blueprint,
        false,
        sufficient,
      ),
      "satisfied",
    );

    const badEvidence = storeReportNeedAssessment({
      items: [
        {
          need_id: NEED_PRIORITIES,
          status: "already_sufficient",
          rationale: "假锚",
          evidence_anchors: ["no_such_fact"],
        },
      ],
      understanding,
      now: NOW,
    });
    // Stored with fake anchor must not satisfy via coverage overlay
    // (validate on apply rejects → keep base).
    assert.equal(
      resolveReportNeed(
        need,
        session.decision_context!,
        session.decision_blueprint,
        false,
        badEvidence,
      ),
      "missing_collectable",
    );

    const stale = {
      ...notRelevant,
      context_version: understanding.context_version + 9,
    };
    assert.equal(
      resolveReportNeed(
        need,
        session.decision_context!,
        session.decision_blueprint,
        false,
        stale,
      ),
      "missing_collectable",
    );

    const always = REPORT_INFORMATION_NEEDS.find(
      (n) => n.applicability === "always" && n.dir_ids.length,
    )!;
    const alwaysBase = resolveReportNeed(
      always,
      session.decision_context!,
      session.decision_blueprint,
      false,
      null,
    );
    const alwaysAssess = storeReportNeedAssessment({
      items: [
        {
          need_id: always.need_id,
          status: "relevant_later",
          rationale: "must not override always",
        },
      ],
      understanding,
      now: NOW,
    });
    // Overlay only applies model_judged — always stays code-authoritative.
    const alwaysRes = resolveReportNeed(
      always,
      session.decision_context!,
      session.decision_blueprint,
      false,
      alwaysAssess,
    );
    assert.equal(alwaysRes, alwaysBase);
  });

  check("R1-3: legacy prefs stripped; Path formal_question authoritative", () => {
    const legal = new Set(["cand_a", "cand_b"]);
    const map = new Map<string, readonly string[]>([
      ["cand_a", [NEED_PRIORITIES]],
      ["cand_b", [NEED_UNACCEPTABLE]],
    ]);
    const nullPathPrefs = parsePrimaryQaModelOutput(
      jointPayload({
        response_text: NATURAL,
        preferences: [{ candidate_id: "cand_a", question_text: "问A？" }],
        path: {
          current_focus: "",
          selected_need_id: null,
          formal_question: null,
          selection_reason: "none",
          deferred_need_ids: [],
          not_relevant_need_ids: [],
          already_sufficient_need_ids: [],
          insufficient_evidence_need_ids: [],
          topic_reassessment_required: false,
          next_focus_hints: [],
        },
      }),
      parseOpts({ legal, mustAsk: false, candidateNeedIds: map }),
    );
    assert.equal(nullPathPrefs.ok, true);
    if (!nullPathPrefs.ok) return;
    assert.equal(nullPathPrefs.output.question_preferences.length, 0);
    assert.equal(nullPathPrefs.output.response.response_text, NATURAL);

    const withPath = parsePrimaryQaModelOutput(
      jointPayload({
        response_text: NATURAL,
        preferences: [
          { candidate_id: "cand_b", question_text: "问B？" },
          { candidate_id: "cand_a", question_text: "问A？" },
        ],
        path: {
          current_focus: "a",
          selected_need_id: NEED_PRIORITIES,
          formal_question: "问A？",
          selection_reason: "A",
          deferred_need_ids: [],
          not_relevant_need_ids: [],
          already_sufficient_need_ids: [],
          insufficient_evidence_need_ids: [],
          topic_reassessment_required: false,
          next_focus_hints: [],
        },
      }),
      parseOpts({ legal, mustAsk: true, candidateNeedIds: map }),
    );
    assert.equal(withPath.ok, true);
    if (!withPath.ok) return;
    assert.equal(withPath.output.investigation_path.formal_question, "问A？");
    assert.equal(withPath.output.question_preferences.length, 0);

    const notRelevantAsk = parseInvestigationPath(
      {
        selected_need_id: NEED_PRIORITIES,
        formal_question: "问A？",
        selection_reason: "x",
      },
      {
        ssotNeedIds: ssotIds(),
        assessment: [
          {
            need_id: NEED_PRIORITIES,
            status: "not_relevant",
            rationale: "x",
          },
        ],
      },
    );
    assert.equal(notRelevantAsk.ok, false);
  });

  check("R1-4: legacy untagged + PFA sidecar keeps natural content", () => {
    const legacyUser: POJUMessage = {
      role: "user",
      content: "旧用户句",
      timestamp: NOW,
    };
    assert.equal(resolveMessageProvenance(legacyUser).kind, "legacy_unknown");
    const legacyAsst: POJUMessage = {
      role: "assistant",
      content: "旧助手句",
      timestamp: NOW,
    };
    assert.equal(resolveMessageProvenance(legacyAsst).kind, "legacy_unknown");

    const naturalWithPfa = attachPersonalFeatureMetaToMessage(
      {
        role: "assistant",
        content: NATURAL,
        timestamp: NOW,
        client_id: "a_sidecar",
        meta: {
          conversation_provenance: provenanceForKind("assistant_natural_response"),
          di2_natural_reply_displayed: true,
        },
      },
      {
        id: "s|a|1",
        owner_key: "local",
        session_id: "s_h2",
        assistant_message_id: "a_sidecar",
        analysis_id: "pfa",
        attempt_id: "att",
        attempt_started_at: NOW,
        attempt_seq: 1,
        source_turn_id: null,
        status: "available",
        plain_analysis: "SECRET_PFA",
        basis_text: "SECRET_BASIS",
        basis_text_marked: "SECRET_MARKED",
        source_fields: [],
        profile_hash: null,
        schema_version: null,
        locale: "zh",
        reason: null,
        updated_at: NOW,
      },
    );
    assert.equal(
      resolveMessageProvenance(naturalWithPfa).kind,
      "assistant_natural_response",
    );
    const ctx = projectUnderstandingUserContext({
      locale: "zh",
      init_only: false,
      user_statement: "下一句",
      understanding: emptyUnderstanding(),
      legal_candidates: [],
      profile: emptyProfile(),
      session: minimalSession([naturalWithPfa]),
      readiness_can_ask: true,
    });
    const hist = ctx.conversation_history.find((h) => h.turn_id === "a_sidecar");
    assert.ok(hist);
    assert.equal(hist!.content, NATURAL);
    assert.equal(hist!.content.includes("SECRET_PFA"), false);

    const projected = projectReportInformationNeedsForPrimary({
      dc: minimalSession().decision_context,
      blueprint: minimalSession().decision_blueprint,
    });
    for (const field of PROJECTED_REPORT_NEED_SSOT_FIELDS) {
      assert.ok(
        field in projected.needs[0],
        `missing projected field ${field}`,
      );
    }
    assert.ok(projected.needs[0].collection_cluster);

    const unknownAnchor = parseReportNeedAssessment(
      [
        {
          need_id: NEED_PRIORITIES,
          status: "already_sufficient",
          rationale: "假",
          evidence_anchors: ["ghost"],
        },
      ],
      ssotIds(),
      buildEvidenceAnchorContext(minimalSession().decision_context),
    );
    // FU5: unknown anchor degrades that Need only.
    assert.equal(unknownAnchor.ok, true);
    if (!unknownAnchor.ok) return;
    assert.equal(unknownAnchor.items[0]!.status, "insufficient_evidence");
    assert.equal(unknownAnchor.items[0]!.evidence_anchors, undefined);
    assert.ok(
      unknownAnchor.diagnostics.some((d) =>
        d.reason.startsWith("unknown_evidence_anchor:ghost:"),
      ),
    );
  });

  // --- H2-R2: final ask / Investigation Path consistency ---
  const legalAskCandidates = [
    {
      candidate_id: "cand_prio",
      need_ids: [NEED_PRIORITIES],
    },
    {
      candidate_id: "cand_unacc",
      need_ids: [NEED_UNACCEPTABLE],
    },
  ];
  const emptyPath = {
    current_focus: "",
    selected_need_id: null as string | null,
    formal_question: null as string | null,
    selection_reason: "",
    deferred_need_ids: [] as string[],
    not_relevant_need_ids: [] as string[],
    already_sufficient_need_ids: [] as string[],
    insufficient_evidence_need_ids: [] as string[],
    topic_reassessment_required: false,
    next_focus_hints: [] as string[],
  };

  const formalPrio = "你现在最看重的结果排序是什么？";

  check("R2-1: no Primary selection + must_ask=false → no formal ask", () => {
    const decision = decideOrdinaryFormalAskAuthorization({
      selected_need_id: null,
      formal_question: null,
      must_ask: false,
      assessment: [],
      blueprint: minimalSession().decision_blueprint,
    });
    assert.equal(decision.authorize, false);
    assert.equal(decision.candidate_id, null);
    assert.equal(decision.need_id, null);
    const path = syncInvestigationPathToNeed({
      path: emptyPath,
      need_id: null,
      formal_question: null,
      reason: decision.authorize ? decision.selection_reason : decision.reason,
    });
    assert.equal(path.formal_question, null);
    assert.equal(path.selected_need_id, null);
  });

  check("R2-2: Primary selection + formal_question authorizes", () => {
    const decision = decideOrdinaryFormalAskAuthorization({
      selected_need_id: NEED_PRIORITIES,
      formal_question: formalPrio,
      must_ask: true,
      assessment: [],
      blueprint: minimalSession().decision_blueprint,
    });
    assert.equal(decision.authorize, true);
    if (!decision.authorize) return;
    assert.equal(decision.source, "primary_selected");
    assert.equal(decision.need_id, NEED_PRIORITIES);
    assert.equal(decision.formal_question, formalPrio);
    assert.equal(
      decision.candidate_id,
      primaryNeedInternalCandidateId(NEED_PRIORITIES),
    );
    const path = syncInvestigationPathToNeed({
      path: {
        ...emptyPath,
        not_relevant_need_ids: [NEED_PRIORITIES],
        deferred_need_ids: [NEED_PRIORITIES],
      },
      need_id: decision.need_id,
      formal_question: decision.formal_question,
      reason: decision.selection_reason,
    });
    assert.equal(path.selected_need_id, NEED_PRIORITIES);
    assert.equal(path.formal_question, formalPrio);
    assert.equal(path.not_relevant_need_ids.includes(NEED_PRIORITIES), false);
    assert.equal(path.deferred_need_ids.includes(NEED_PRIORITIES), false);
  });

  check("R2-3: must_ask without Primary selection fails closed (no Code Gate)", () => {
    const decision = decideOrdinaryFormalAskAuthorization({
      selected_need_id: null,
      formal_question: null,
      must_ask: true,
      assessment: [],
      blueprint: minimalSession().decision_blueprint,
    });
    assert.equal(decision.authorize, false);
    assert.equal(decision.reason, "must_ask_without_primary_selection");
  });

  check("R2-4: ineligible Primary need refuses authorization", () => {
    const decision = decideOrdinaryFormalAskAuthorization({
      selected_need_id: NEED_PRIORITIES,
      formal_question: formalPrio,
      must_ask: true,
      assessment: [
        {
          need_id: NEED_PRIORITIES,
          status: "not_relevant",
          rationale: "blocked",
        },
      ],
      blueprint: minimalSession().decision_blueprint,
    });
    assert.equal(decision.authorize, false);
    assert.equal(decision.reason, "selected_need_not_ask_eligible");
  });

  check("R2-5: resolvePrimarySelectedNeed needs no ranked pool membership", () => {
    const session = minimalSession();
    const resolved = resolvePrimarySelectedNeed({
      selected_need_id: NEED_PRIORITIES,
      assessment: [],
      blueprint: session.decision_blueprint,
      dc: session.decision_context,
      context_id: "c_h2",
      context_version: 1,
      blueprint_version: 1,
    });
    assert.equal(resolved.ok, true);
    if (resolved.ok) {
      assert.equal(resolved.need_id, NEED_PRIORITIES);
      assert.equal(
        resolved.internal_candidate_id,
        primaryNeedInternalCandidateId(NEED_PRIORITIES),
      );
    }
  });

  check("R2-6: legacy candidate map helper still resolves pool rows", () => {
    const mapped = resolveFormalAskCandidateNeed({
      candidate_id: "cand_prio",
      legal_candidates: legalAskCandidates,
      assessment: [],
      blueprint: minimalSession().decision_blueprint,
    });
    assert.equal(mapped.ok, true);
    if (mapped.ok) {
      assert.equal(mapped.need_id, NEED_PRIORITIES);
    }
  });

  check("R2-7: Primary UNACCEPTABLE selection wins over deprecated Gate ids", () => {
    const decision = decideOrdinaryFormalAskAuthorization({
      selected_need_id: NEED_UNACCEPTABLE,
      formal_question: "有哪些结果是你绝对不能接受的？",
      must_ask: true,
      assessment: [],
      blueprint: minimalSession().decision_blueprint,
      selected_candidate_id: "cand_prio",
      code_gate_candidate_id: "cand_prio",
      legal_candidates: legalAskCandidates,
    });
    assert.equal(decision.authorize, true);
    if (!decision.authorize) return;
    assert.equal(decision.need_id, NEED_UNACCEPTABLE);
    assert.equal(decision.source, "primary_selected");
  });

  check("R2-8: authorized Path pair uses formal_question", () => {
    const decision = decideOrdinaryFormalAskAuthorization({
      selected_need_id: NEED_PRIORITIES,
      formal_question: formalPrio,
      must_ask: true,
      assessment: [],
      blueprint: minimalSession().decision_blueprint,
    });
    assert.equal(decision.authorize, true);
    if (!decision.authorize) return;
    const path = syncInvestigationPathToNeed({
      path: emptyPath,
      need_id: decision.need_id,
      formal_question: decision.formal_question,
      reason: decision.selection_reason,
    });
    assert.equal(path.selected_need_id, NEED_PRIORITIES);
    assert.equal(path.formal_question, formalPrio);
  });

  check("R2-9: conflict clarification stays dedicated (not ordinary Path)", () => {
    const ordinary = decideOrdinaryFormalAskAuthorization({
      selected_need_id: null,
      formal_question: null,
      must_ask: true,
      assessment: [],
      blueprint: minimalSession().decision_blueprint,
    });
    assert.equal(ordinary.authorize, false);
    assert.match(
      String(
        require("fs").readFileSync(
          require("path").join(
            process.cwd(),
            "lib/poju/decision-intake/adaptive-turn.ts",
          ),
          "utf8",
        ),
      ),
      /conflict_clarification[\s\S]{0,200}dedicated|dedicatedAuthorityPlan|codeGateDedicated/,
    );
  });

  check("R2-10: provenance preserved for all recognized kinds + PFA sidecar", () => {
    const pfaRecord: PersonalFeatureLocalRecord = {
      id: "s|a|r2",
      owner_key: "local",
      session_id: "s_h2",
      assistant_message_id: "a_r2",
      analysis_id: "pfa_r2",
      attempt_id: "att_r2",
      attempt_started_at: NOW,
      attempt_seq: 1,
      source_turn_id: null,
      status: "available",
      plain_analysis: "PFA_SECRET_BODY",
      basis_text: "PFA_BASIS",
      basis_text_marked: "PFA_MARKED",
      source_fields: [],
      profile_hash: null,
      schema_version: null,
      locale: "zh",
      reason: null,
      updated_at: NOW,
    };
    const kinds = [
      "local_profile_introduction",
      "system_welcome",
      "system_status",
      "report_delivery",
      "assistant_natural_response",
      "assistant_formal_question",
    ] as const;
    for (const kind of kinds) {
      const msg: POJUMessage = {
        role: "assistant",
        content: `body for ${kind}`,
        timestamp: NOW,
        client_id: `cid_${kind}`,
        meta: {
          conversation_provenance: provenanceForKind(kind),
          ...(kind === "assistant_formal_question"
            ? { m1_authorized_question: true }
            : {}),
          ...(kind === "assistant_natural_response"
            ? { di2_natural_reply_displayed: true }
            : {}),
        },
      };
      const attached = attachPersonalFeatureMetaToMessage(msg, pfaRecord);
      assert.equal(
        resolveMessageProvenance(attached).kind,
        kind,
        `kind=${kind}`,
      );
      assert.equal(attached.content, `body for ${kind}`);
    }

    const pfaOnly = attachPersonalFeatureMetaToMessage(
      {
        role: "assistant",
        content: "",
        timestamp: NOW,
        client_id: "pfa_only",
      },
      pfaRecord,
    );
    assert.equal(resolveMessageProvenance(pfaOnly).kind, "pfa_display_only");

    const untagged = attachPersonalFeatureMetaToMessage(
      {
        role: "assistant",
        content: "untagged body",
        timestamp: NOW,
        client_id: "legacy_r2",
      },
      pfaRecord,
    );
    assert.equal(resolveMessageProvenance(untagged).kind, "legacy_unknown");
    assert.equal(untagged.content, "untagged body");

    const hist = projectUnderstandingUserContext({
      locale: "zh",
      init_only: false,
      user_statement: "x",
      understanding: emptyUnderstanding(),
      legal_candidates: [],
      profile: emptyProfile(),
      session: minimalSession([
        attachPersonalFeatureMetaToMessage(
          {
            role: "assistant",
            content: NATURAL,
            timestamp: NOW,
            client_id: "nat_r2",
            meta: {
              conversation_provenance: provenanceForKind(
                "assistant_natural_response",
              ),
              di2_natural_reply_displayed: true,
            },
          },
          pfaRecord,
        ),
      ]),
      readiness_can_ask: true,
    });
    const row = hist.conversation_history.find((h) => h.turn_id === "nat_r2");
    assert.ok(row);
    assert.equal(row!.content.includes("PFA_SECRET_BODY"), false);
    assert.equal(row!.content.includes("PFA_BASIS"), false);
  });

  check("R2-11: Blueprint off-DC DIR loop uses same assessment blocking", () => {
    const session = minimalSession();
    const dc = session.decision_context!;
    const offDcDir = "DIR-DEF-UNACCEPTABLE";
    const bp = {
      ...session.decision_blueprint!,
      dir_ids: [...session.decision_blueprint!.dir_ids, offDcDir],
      directions: session.decision_blueprint!.directions.map((d) =>
        d.direction_id === "DIRN-A"
          ? { ...d, dir_ids: [...d.dir_ids, offDcDir] }
          : d,
      ),
    };
    // DIR present on Blueprint but not on DC.
    assert.equal(dc.dirs.some((d) => d.dir_id === offDcDir), false);
    assert.equal(bp.dir_ids.includes(offDcDir), true);
    const need = reportInformationNeedById(`need:dc:${offDcDir}`);
    assert.ok(need);
    // Current SSOT: never_block — assessment must not create block on either path.
    assert.equal(need!.readiness_effect, "never_block");
    const assessment = storeReportNeedAssessment({
      items: [
        {
          need_id: need!.need_id,
          status: "relevant_now",
          rationale: "must not flip never_block",
        },
      ],
      understanding: emptyUnderstanding(),
      now: NOW,
    });
    const onLoop = isDirBlockingNeedActive(
      "DIR-DEF-PRIORITIES",
      dc,
      bp,
      assessment,
    );
    const offLoop = isDirBlockingNeedActive(offDcDir, dc, bp, assessment);
    assert.equal(onLoop, false);
    assert.equal(offLoop, false);
    // Both loops call the same resolver with assessment (source parity).
    const source = require("fs").readFileSync(
      require("path").join(
        process.cwd(),
        "lib/poju/decision-intake/understanding-state.ts",
      ),
      "utf8",
    ) as string;
    const matches = source.match(
      /isDirBlockingNeedActive\([\s\S]*?carriedDerived\.report_need_assessment/g,
    );
    assert.ok(matches);
    assert.ok(matches!.length >= 2);
  });

  // --- H2-R3: rejection must clear Path selected pair ---
  function rejectedPlanFixture(): AdaptiveQuestionPlan {
    return {
      plan_id: "plan_r3_reject",
      candidate_id: "cand_prio",
      direction_id: "DIRN-A",
      ddr_ids: ["DDR-TEST"],
      dir_ids: ["DIR-DEF-PRIORITIES"],
      fact_role_codes: [],
      missing_info: "x",
      decision_value: "decision_critical",
      ask_now_reason: "test",
      expected_info: "x",
      depth: 1,
      budget_cost: 1,
      remaining_hard_budget: 10,
      gate_class: "P0",
      scope_boundary: "t",
      rationale: "t",
      question_text: "正式提问？",
      built_at: NOW,
      scoring_path: "test",
    };
  }

  function assertRejectClearsPath(
    label: string,
    ask_error: string,
  ) {
    check(label, () => {
      const plan = rejectedPlanFixture();
      const path = storeInvestigationPath({
        path: {
          current_focus: "keep-focus",
          selected_need_id: NEED_PRIORITIES,
          formal_question: "你现在最看重的结果排序是什么？",
          selection_reason: "premature_sync",
          deferred_need_ids: [NEED_UNACCEPTABLE],
          not_relevant_need_ids: [],
          already_sufficient_need_ids: [],
          insufficient_evidence_need_ids: [],
          topic_reassessment_required: false,
          next_focus_hints: ["hint"],
        },
        understanding: emptyUnderstanding(),
        now: NOW,
      });
      const understanding = emptyUnderstanding({
        investigation_path: path,
        next_question_plan: plan,
        current_understanding: {
          ...emptyUnderstanding().current_understanding,
          summary: NATURAL,
        },
      });
      const session = {
        ...minimalSession(),
        decision_understanding: understanding,
        adaptive_ask_plan: plan,
      } as POJUSessionState;
      const base: AdaptiveTurnResult = {
        session,
        outcome: "planned",
        answer_event: null,
        understanding,
        plan,
        authorized_question: plan.question_text,
      };
      const out = buildAskAuthorizationRejectedResult({
        base,
        session,
        understanding,
        rejected_plan: plan,
        model_response_text: NATURAL,
        ask_error,
        primary_partial: makePrimaryPartialSubstatus({
          model: "model_success",
          natural_response: "validated",
          understanding: "validated",
          question_preferences: "valid",
          post_dc_candidate_validation: "rejected",
          formal_ask: "rejected",
        }),
      });
      assert.equal(out.outcome, "ask_authorization_rejected");
      assert.equal(out.plan, null);
      assert.equal(out.authorized_question, null);
      assert.equal(out.model_response_text, NATURAL);
      const outPath = out.understanding?.investigation_path;
      assert.ok(outPath);
      assert.equal(outPath!.formal_question, null);
      assert.equal(outPath!.selected_need_id, null);
      assert.equal(outPath!.current_focus, "keep-focus");
      assert.deepEqual(outPath!.deferred_need_ids, [NEED_UNACCEPTABLE]);
      assert.deepEqual(outPath!.next_focus_hints, ["hint"]);
      assert.equal(
        outPath!.report_information_needs_version,
        path.report_information_needs_version,
      );
      assert.equal(outPath!.context_id, path.context_id);
      assert.equal(outPath!.context_version, path.context_version);
      assert.equal(outPath!.blueprint_version, path.blueprint_version);
      assert.equal(outPath!.assessed_at, path.assessed_at);
      assert.equal(
        out.session.decision_understanding?.investigation_path?.formal_question,
        null,
      );
      assert.equal(
        out.session.decision_understanding?.investigation_path?.selected_need_id,
        null,
      );
      assert.equal(out.session.adaptive_ask_plan, null);
      assert.equal(
        out.session.decision_understanding?.investigation_path,
        out.understanding?.investigation_path,
      );
    });
  }

  assertRejectClearsPath(
    "R3-A: Need-authorized then scope_budget_reject clears Path pair",
    "ask_authorization_rejected:scope_budget_reject:budget_exhausted",
  );
  assertRejectClearsPath(
    "R3-B: must_ask without Primary selection clears Path",
    "ask_authorization_rejected:must_ask_without_primary_selection",
  );
  check("R3-C1→H3-R1: cross-layer soft-open (no intake_layer_mismatch reject)", () => {
    const source = require("fs").readFileSync(
      require("path").join(
        process.cwd(),
        "lib/poju/decision-intake/adaptive-turn.ts",
      ),
      "utf8",
    ) as string;
    assert.equal(
      source.includes("intake_layer_mismatch"),
      false,
      "intake_layer_mismatch hard reject must be removed in H3-R1",
    );
    assert.equal(
      source.includes("candidateAllowedForIntakeLayer"),
      false,
      "adaptive-turn must not hard-filter by candidateAllowedForIntakeLayer",
    );
  });
  assertRejectClearsPath(
    "R3-C2: missing_dc_or_blueprint clears Path (Ordinary/Init shared exit)",
    "ask_authorization_rejected:missing_dc_or_blueprint",
  );

  check("R3-C3: Ordinary+Init both defer Path commit until enrich finalizes", () => {
    const source = require("fs").readFileSync(
      require("path").join(
        process.cwd(),
        "lib/poju/decision-intake/adaptive-turn.ts",
      ),
      "utf8",
    ) as string;
    const pending = source.match(/pending_final_ask_validation/g);
    assert.ok(pending);
    assert.ok(
      pending!.length >= 2,
      "Ordinary and Init must both use pending_final_ask_validation",
    );
    assert.match(source, /askAuthFailed/);
    assert.match(
      require("fs").readFileSync(
        require("path").join(
          process.cwd(),
          "lib/poju/decision-intake/invalidate-unauthorized-ask-plan.ts",
        ),
        "utf8",
      ) as string,
      /clearInvestigationPathSelectedPair/,
    );
  });

  check("R3-E: clearInvestigationPathSelectedPair preserves version identity", () => {
    const stored = storeInvestigationPath({
      path: {
        ...emptyPath,
        current_focus: "focus",
        selected_need_id: NEED_PRIORITIES,
        formal_question: "你现在最看重的结果排序是什么？",
        selection_reason: "x",
      },
      understanding: emptyUnderstanding(),
      now: NOW,
    });
    const cleared = clearInvestigationPathSelectedPair({
      path: stored,
      reason: "ask_authorization_rejected",
    });
    assert.ok(cleared);
    assert.equal(cleared!.formal_question, null);
    assert.equal(cleared!.selected_need_id, null);
    assert.equal(
      (cleared as typeof stored).report_information_needs_version,
      stored.report_information_needs_version,
    );
    assert.equal((cleared as typeof stored).context_version, stored.context_version);
  });

  check("R3-F: must_ask=false leaves no pseudo-selected Path pair", () => {
    const decision = decideOrdinaryFormalAskAuthorization({
      selected_need_id: null,
      formal_question: null,
      must_ask: false,
      assessment: [],
      blueprint: minimalSession().decision_blueprint,
    });
    assert.equal(decision.authorize, false);
    const path = syncInvestigationPathToNeed({
      path: {
        ...emptyPath,
        selected_need_id: NEED_PRIORITIES,
        formal_question: "你现在最看重的结果排序是什么？",
      },
      need_id: null,
      formal_question: null,
      reason: decision.reason,
    });
    assert.equal(path.formal_question, null);
    assert.equal(path.selected_need_id, null);
  });

  console.log(
    `\nDI21-H H2 report need contract done: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
}

main();
