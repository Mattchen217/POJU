/**
 * DI21-H H4-R1 — Topic Semantic Recognition (hypothesis + Catalog validate +
 * non-authoritative reassessment proposal). No Blueprint rebuild.
 *
 *   pnpm exec tsx scripts/test-di21-h-h4-r1-topic-semantic-recognition.ts
 */
import assert from "node:assert/strict";
import {
  ACTIVE_TOPIC_APPLICABILITY_VERSION,
  loadTopicApplicability,
  type TopicApplicabilityLoadResult,
  type TopicApplicabilityRuleDefinition,
} from "../lib/poju/decision-context/catalog";
import { TOPIC_APPLICABILITY_V1_RULES } from "../lib/poju/decision-context/catalog/topic-applicability.v1";
import { PRIMARY_QA_DEVELOPER_PROMPT } from "../lib/poju/decision-intake/primary-qa-developer-prompt";
import {
  carryForwardDerivedJudgments,
  decideOrdinaryFormalAskAuthorization,
  isDerivedJudgmentCurrent,
  parseInvestigationPath,
  storeInvestigationPath,
} from "../lib/poju/decision-intake/report-need-primary-contract";
import { classifyDecisionTopic } from "../lib/poju/decision-intake/topic-classify";
import { parsePrimaryQaModelOutput } from "../lib/poju/decision-intake/primary-qa-model";
import {
  attachTopicHypothesisToPathFields,
  blueprintPackTopicCodes,
  evaluateTopicReassessmentProposal,
  formalBlueprintTopicPackCodes,
  topicPackDirUnion,
  validateTopicHypothesis,
  type CatalogTopicPackCode,
} from "../lib/poju/decision-intake/topic-hypothesis";
import type {
  DecisionBlueprint,
  UnderstandingState,
} from "../lib/poju/decision-intake/types";
import { REPORT_INFORMATION_NEEDS } from "../lib/poju/decision-intake/report-information-needs.v1";
import type { POJUSessionState } from "../lib/poju/types";

let passed = 0;
let failed = 0;

function check(label: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    console.error(err);
  }
}

function ssotIds(): Set<string> {
  return new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id));
}

function emptyLegal(): {
  legalCandidateIds: Set<string>;
  candidateNeedIds: Map<string, readonly string[]>;
} {
  return { legalCandidateIds: new Set(), candidateNeedIds: new Map() };
}

function baseBlueprint(
  overrides?: Partial<DecisionBlueprint>,
): DecisionBlueprint {
  return {
    blueprint_id: "bp_h4r1",
    blueprint_version: 3,
    ddr_version: "1",
    dir_catalog_version: "1",
    session_id: "s_h4r1",
    context_id: "c_h4r1",
    decision_question: "是否接受这份需要搬迁的 offer？",
    definition_snapshot: {
      decision_object: null,
      success_criteria: null,
      constraints: null,
      time_horizon: null,
      stakeholders: null,
    } as DecisionBlueprint["definition_snapshot"],
    directions: [],
    dir_ids: ["DIR-JOB-OFFER"],
    ddr_ids: [],
    topic_tags: ["career"],
    page_07_emit: true,
    scope_source: "catalog",
    initial_seed_dir_ids: ["DIR-JOB-OFFER"],
    scope_locked: false,
    question_budget: { soft: 8, hard: 12, depth_per_direction: 2 },
    created_at: "2026-12-09T00:00:00.000Z",
    updated_at: "2026-12-09T00:00:00.000Z",
    ...overrides,
  };
}

function baseUnderstanding(
  overrides?: Partial<UnderstandingState>,
): UnderstandingState {
  return {
    understanding_id: "u_h4r1",
    session_id: "s_h4r1",
    context_id: "c_h4r1",
    context_version: 2,
    blueprint_version: 3,
    built_at: "2026-12-09T00:00:00.000Z",
    current_understanding: {
      summary: "career offer",
      decision_question: "是否接受 offer",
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
      required_sections: [],
      covered_sections: [],
      missing_required_sections: [],
      coverage_ratio: 0,
    },
    understood_items: [],
    need_items: [],
    open_conflicts: [],
    budget: {
      soft_limit: 8,
      hard_limit: 12,
      asked_count: 0,
      depth_by_dir: {},
      depth_cap: 2,
    },
    readiness: {
      status: "continue",
      reasons: [],
      blocking_needs: [],
      soft_open_needs: [],
    },
    ...overrides,
  };
}

const catalogFail: TopicApplicabilityLoadResult = {
  ok: false,
  reason_code: "topic_catalog_ssot_unavailable",
};

console.log("\n=== H4-R1 A · Topic Hypothesis Parser ===\n");

check("A1: legal single-topic", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: "career",
    secondary_topic_codes: [],
    confidence: "high",
    evidence_summary: "换工作决策",
  });
  assert.equal(h.status, "valid");
  assert.equal(h.primary_topic_code, "career");
  assert.deepEqual(h.validated_topic_codes, ["career"]);
  assert.deepEqual(h.topic_proposal_dir_ids, ["DIR-JOB-OFFER"]);
  assert.equal(h.rejected_topic_codes.length, 0);
});

check("A2: primary + one secondary", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: "career",
    secondary_topic_codes: ["relocation"],
    confidence: "high",
    evidence_summary: "offer 需要搬迁",
  });
  assert.equal(h.status, "valid");
  assert.deepEqual(h.validated_topic_codes, ["career", "relocation"]);
  assert.deepEqual(h.topic_proposal_dir_ids, [
    "DIR-JOB-OFFER",
    "DIR-LOCALE-MOVE",
  ]);
});

check("A3: primary + multiple secondaries", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: "career",
    secondary_topic_codes: ["relocation", "education"],
    confidence: "medium",
    evidence_summary: "工作+搬迁+进修",
  });
  assert.deepEqual(h.validated_topic_codes, [
    "career",
    "relocation",
    "education",
  ]);
  assert.deepEqual(h.topic_proposal_dir_ids, [
    "DIR-JOB-OFFER",
    "DIR-LOCALE-MOVE",
    "DIR-EDU-PATH",
  ]);
});

check("A4: duplicate secondaries collapsed", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: "relationship",
    secondary_topic_codes: ["relocation", "relocation"],
    confidence: "high",
    evidence_summary: "dup secondary",
  });
  assert.deepEqual(h.secondary_topic_codes, ["relocation"]);
  assert.deepEqual(h.validated_topic_codes, ["relationship", "relocation"]);
});

check("A5: primary/secondary dup drops secondary", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: "career",
    secondary_topic_codes: ["career", "relocation"],
    confidence: "high",
    evidence_summary: "primary dup",
  });
  assert.deepEqual(h.secondary_topic_codes, ["relocation"]);
  assert.ok(!h.secondary_topic_codes.includes("career"));
});

check("A6: illegal topic code rejected", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: "career",
    secondary_topic_codes: ["not_a_real_topic"],
    confidence: "high",
    evidence_summary: "illegal secondary",
  });
  assert.equal(h.status, "valid");
  assert.deepEqual(h.validated_topic_codes, ["career"]);
  assert.ok(h.rejected_topic_codes.includes("not_a_real_topic"));
});

check("A7: catalog-absent pack (finance/health/timing) rejected", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: "finance",
    secondary_topic_codes: ["health", "timing"],
    confidence: "high",
    evidence_summary: "non-pack",
  });
  assert.equal(h.status, "invalid");
  assert.equal(h.primary_topic_code, null);
  assert.deepEqual(h.validated_topic_codes, []);
  assert.deepEqual(h.topic_proposal_dir_ids, []);
  assert.ok(h.rejected_topic_codes.includes("finance"));
  assert.ok(h.rejected_topic_codes.includes("health"));
  assert.ok(h.rejected_topic_codes.includes("timing"));
});

check("A8: model DIR/DDR ignored; Catalog mapping wins", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: "career",
    secondary_topic_codes: [],
    confidence: "high",
    evidence_summary: "dir attempt",
    proposed_dir_ids: ["DIR-FAKE"],
    proposed_ddr_ids: ["DDR-FAKE"],
  });
  assert.equal(h.status, "valid");
  assert.deepEqual(h.topic_proposal_dir_ids, ["DIR-JOB-OFFER"]);
  assert.ok(
    h.rejected_topic_codes.includes("__model_proposed_dir_ddr_ignored__"),
  );
});

check("A9: primary_topic_code null → empty/valid-empty", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: null,
    secondary_topic_codes: [],
    confidence: "low",
    evidence_summary: "uncertain",
  });
  assert.equal(h.status, "empty");
  assert.equal(h.primary_topic_code, null);
  assert.deepEqual(h.validated_topic_codes, []);
});

check("A10: missing hypothesis → empty", () => {
  const h = validateTopicHypothesis(undefined);
  assert.equal(h.status, "empty");
  assert.equal(h.primary_topic_code, null);
});

check("A11: malformed structure → invalid, fail-soft", () => {
  const h = validateTopicHypothesis("not-an-object");
  assert.equal(h.status, "invalid");
  const path = parseInvestigationPath(
    {
      current_focus: "ok",
      selected_need_id: null,
      selected_candidate_id: null,
      selection_reason: "defer",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      topic_hypothesis: "broken",
      next_focus_hints: [],
    },
    { ssotNeedIds: ssotIds(), ...emptyLegal(), blueprint: baseBlueprint() },
  );
  assert.equal(path.ok, true);
  if (path.ok) {
    assert.equal(path.path.topic_hypothesis?.status, "invalid");
    assert.equal(path.path.current_focus, "ok");
  }
});

check("A12: catalog load failure → fail-closed hypothesis", () => {
  const h = validateTopicHypothesis(
    {
      primary_topic_code: "career",
      secondary_topic_codes: ["relocation"],
      confidence: "high",
      evidence_summary: "catalog down",
    },
    { catalogLoad: catalogFail },
  );
  assert.equal(h.status, "catalog_unavailable");
  assert.equal(h.catalog_ok, false);
  assert.deepEqual(h.validated_topic_codes, []);
  assert.deepEqual(h.topic_proposal_dir_ids, []);
});

console.log("\n=== H4-R1 B · Catalog Mapping / Multi-tag Union ===\n");

check("B1: single code → correct DIR", () => {
  const load = loadTopicApplicability(ACTIVE_TOPIC_APPLICABILITY_VERSION);
  assert.equal(load.ok, true);
  if (!load.ok) return;
  assert.deepEqual(topicPackDirUnion(["entrepreneurship"], load.rules), [
    "DIR-BIZ-MODEL",
  ]);
});

check("B2–B4: multi-tag union, dedupe, stable order", () => {
  const load = loadTopicApplicability(ACTIVE_TOPIC_APPLICABILITY_VERSION);
  assert.equal(load.ok, true);
  if (!load.ok) return;
  const codes: CatalogTopicPackCode[] = [
    "education",
    "career",
    "career",
    "relocation",
  ];
  const union = topicPackDirUnion(codes, load.rules);
  // Stable by Catalog rule order, not input order:
  assert.deepEqual(union, [
    "DIR-JOB-OFFER",
    "DIR-LOCALE-MOVE",
    "DIR-EDU-PATH",
  ]);
  const again = topicPackDirUnion(codes, load.rules);
  assert.deepEqual(again, union);
});

check("B5: illegal codes produce no DIR", () => {
  const load = loadTopicApplicability(ACTIVE_TOPIC_APPLICABILITY_VERSION);
  assert.equal(load.ok, true);
  if (!load.ok) return;
  assert.deepEqual(topicPackDirUnion(["finance"], load.rules), []);
});

check("B6: catalog unavailable → no authorized DIR", () => {
  const h = validateTopicHypothesis(
    {
      primary_topic_code: "career",
      secondary_topic_codes: [],
      confidence: "high",
      evidence_summary: "x",
    },
    { catalogLoad: catalogFail },
  );
  assert.deepEqual(h.topic_proposal_dir_ids, []);
});

check("B7: model DIR/DDR cannot override Catalog", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: "relationship",
    secondary_topic_codes: [],
    confidence: "high",
    evidence_summary: "x",
    proposed_dir_ids: ["DIR-JOB-OFFER", "DIR-FAKE"],
  });
  assert.deepEqual(h.topic_proposal_dir_ids, ["DIR-REL-DYNAMICS"]);
});

console.log("\n=== H4-R1 C · Reassessment Proposal ===\n");

check("C: no hypothesis → no effective proposal", () => {
  const attached = attachTopicHypothesisToPathFields({
    rawHypothesis: null,
    topic_reassessment_required: false,
    blueprint: baseBlueprint(),
  });
  assert.equal(attached.topic_hypothesis, null);
  assert.equal(attached.topic_reassessment_proposal, null);
});

check("C: topic_reassessment_required=false → not effective", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: "relocation",
    secondary_topic_codes: [],
    confidence: "high",
    evidence_summary: "moved",
  });
  const p = evaluateTopicReassessmentProposal({
    topic_reassessment_required: false,
    hypothesis: h,
    blueprint: baseBlueprint({ topic_tags: ["career"] }),
  });
  assert.equal(p.is_effective_proposal, false);
  assert.equal(p.reason, "topic_reassessment_not_requested");
});

check("C: confidence low/medium → not effective", () => {
  for (const confidence of ["low", "medium"] as const) {
    const h = validateTopicHypothesis({
      primary_topic_code: "relocation",
      secondary_topic_codes: [],
      confidence,
      evidence_summary: "x",
    });
    const p = evaluateTopicReassessmentProposal({
      topic_reassessment_required: true,
      hypothesis: h,
      blueprint: baseBlueprint({ topic_tags: ["career"] }),
    });
    assert.equal(p.is_effective_proposal, false);
    assert.match(p.reason, /^confidence_not_high:/);
  }
});

check("C: illegal primary → not effective", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: "finance",
    secondary_topic_codes: [],
    confidence: "high",
    evidence_summary: "x",
  });
  const p = evaluateTopicReassessmentProposal({
    topic_reassessment_required: true,
    hypothesis: h,
    blueprint: baseBlueprint(),
  });
  assert.equal(p.is_effective_proposal, false);
});

check("C: catalog failure → not effective", () => {
  const h = validateTopicHypothesis(
    {
      primary_topic_code: "career",
      secondary_topic_codes: [],
      confidence: "high",
      evidence_summary: "x",
    },
    { catalogLoad: catalogFail },
  );
  const p = evaluateTopicReassessmentProposal({
    topic_reassessment_required: true,
    hypothesis: h,
    blueprint: baseBlueprint(),
  });
  assert.equal(p.is_effective_proposal, false);
  assert.equal(p.reason, "topic_catalog_unavailable");
});

check("C: same topic set as Blueprint → no new proposal", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: "career",
    secondary_topic_codes: [],
    confidence: "high",
    evidence_summary: "same",
  });
  const p = evaluateTopicReassessmentProposal({
    topic_reassessment_required: true,
    hypothesis: h,
    blueprint: baseBlueprint({ topic_tags: ["career"] }),
  });
  assert.equal(p.is_effective_proposal, false);
  assert.equal(p.reason, "topic_set_unchanged");
});

check("C: primary change + all conditions → effective proposal", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: "relocation",
    secondary_topic_codes: [],
    confidence: "high",
    evidence_summary: "决策对象变为搬迁",
  });
  const p = evaluateTopicReassessmentProposal({
    topic_reassessment_required: true,
    hypothesis: h,
    blueprint: baseBlueprint({ topic_tags: ["career"] }),
  });
  assert.equal(p.is_effective_proposal, true);
  assert.deepEqual(p.validated_topic_codes, ["relocation"]);
  assert.deepEqual(p.topic_proposal_dir_ids, ["DIR-LOCALE-MOVE"]);
});

check("C: add valid secondary → multi-tag non-auth proposal", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: "career",
    secondary_topic_codes: ["relocation"],
    confidence: "high",
    evidence_summary: "offer 绑定搬迁",
  });
  const p = evaluateTopicReassessmentProposal({
    topic_reassessment_required: true,
    hypothesis: h,
    blueprint: baseBlueprint({ topic_tags: ["career"] }),
  });
  assert.equal(p.is_effective_proposal, true);
  assert.deepEqual(p.validated_topic_codes, ["career", "relocation"]);
});

check("C: different topics without reassessment flag → hypothesis only", () => {
  const attached = attachTopicHypothesisToPathFields({
    rawHypothesis: {
      primary_topic_code: "education",
      secondary_topic_codes: [],
      confidence: "high",
      evidence_summary: "提及进修但未要求重评",
    },
    topic_reassessment_required: false,
    blueprint: baseBlueprint({ topic_tags: ["career"] }),
  });
  assert.equal(attached.topic_hypothesis?.status, "valid");
  assert.equal(attached.topic_reassessment_proposal?.is_effective_proposal, false);
});

check("C: constraint/option wording must not auto-mark code change", () => {
  // Code does not NLP-detect "constraint" — only model flag + set diff.
  // Recording hypothesis with reassessment=false must stay non-effective.
  const bp = baseBlueprint({
    topic_tags: ["career"],
    dir_ids: ["DIR-JOB-OFFER"],
    page_07_emit: true,
  });
  const attached = attachTopicHypothesisToPathFields({
    rawHypothesis: {
      primary_topic_code: "career",
      secondary_topic_codes: [],
      confidence: "high",
      evidence_summary: "用户补充预算与备选方案，决策对象未变",
    },
    topic_reassessment_required: false,
    blueprint: bp,
  });
  assert.equal(attached.topic_reassessment_proposal?.is_effective_proposal, false);
  assert.deepEqual(
    attached.topic_hypothesis?.validated_topic_codes,
    blueprintPackTopicCodes(bp),
  );
});

check("C: background mention must not expand formal Blueprint", () => {
  const bp = baseBlueprint({ topic_tags: ["career"], page_07_emit: true });
  const before = JSON.stringify(bp);
  attachTopicHypothesisToPathFields({
    rawHypothesis: {
      primary_topic_code: "career",
      secondary_topic_codes: ["relationship"],
      confidence: "high",
      evidence_summary: "顺带提到感情但不改决策对象",
    },
    topic_reassessment_required: false,
    blueprint: bp,
  });
  assert.equal(JSON.stringify(bp), before);
  assert.deepEqual(bp.topic_tags, ["career"]);
  assert.equal(bp.page_07_emit, true);
});

console.log("\n=== H4-R1 D · Version & authorization isolation ===\n");

check("D1–D2: proposal bound to context/blueprint versions; stale drop", () => {
  const pathParsed = parseInvestigationPath(
    {
      current_focus: "career",
      selected_need_id: null,
      selected_candidate_id: null,
      selection_reason: "defer",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: true,
      topic_hypothesis: {
        primary_topic_code: "relocation",
        secondary_topic_codes: [],
        confidence: "high",
        evidence_summary: "对象变了",
      },
      next_focus_hints: [],
    },
    { ssotNeedIds: ssotIds(), ...emptyLegal(), blueprint: baseBlueprint() },
  );
  assert.equal(pathParsed.ok, true);
  if (!pathParsed.ok) return;
  assert.equal(
    pathParsed.path.topic_reassessment_proposal?.is_effective_proposal,
    true,
  );
  const u = baseUnderstanding();
  const stored = storeInvestigationPath({
    path: pathParsed.path,
    understanding: u,
    now: "2026-12-09T01:00:00.000Z",
  });
  assert.equal(stored.context_id, "c_h4r1");
  assert.equal(stored.context_version, 2);
  assert.equal(stored.blueprint_version, 3);
  assert.equal(
    isDerivedJudgmentCurrent({
      stored,
      context_id: u.context_id,
      context_version: u.context_version,
      blueprint_version: u.blueprint_version,
    }),
    true,
  );
  assert.equal(
    isDerivedJudgmentCurrent({
      stored,
      context_id: u.context_id,
      context_version: u.context_version + 1,
      blueprint_version: u.blueprint_version,
    }),
    false,
  );
  const carried = carryForwardDerivedJudgments({
    previous: { ...u, investigation_path: stored },
    context_id: u.context_id,
    context_version: u.context_version + 1,
    blueprint_version: u.blueprint_version,
  });
  assert.equal(carried.investigation_path, undefined);
});

check("D3–D8: proposal does not mutate Blueprint / page07 / legal / needs", () => {
  const bp = baseBlueprint({
    topic_tags: ["career"],
    page_07_emit: true,
    dir_ids: ["DIR-JOB-OFFER", "DIR-CORE-A"],
  });
  const snap = {
    topic_tags: [...(bp.topic_tags ?? [])],
    page_07_emit: bp.page_07_emit,
    dir_ids: [...bp.dir_ids],
    blueprint_version: bp.blueprint_version,
  };
  const path = parseInvestigationPath(
    {
      current_focus: "x",
      selected_need_id: null,
      selected_candidate_id: null,
      selection_reason: "defer",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: true,
      topic_hypothesis: {
        primary_topic_code: "career",
        secondary_topic_codes: ["relocation", "education"],
        confidence: "high",
        evidence_summary: "union proposal only",
      },
      next_focus_hints: [],
    },
    { ssotNeedIds: ssotIds(), ...emptyLegal(), blueprint: bp },
  );
  assert.equal(path.ok, true);
  if (!path.ok) return;
  assert.equal(path.path.topic_reassessment_proposal?.is_effective_proposal, true);
  assert.ok(
    (path.path.topic_hypothesis?.topic_proposal_dir_ids.length ?? 0) >= 2,
  );
  assert.deepEqual(bp.topic_tags, snap.topic_tags);
  assert.equal(bp.page_07_emit, snap.page_07_emit);
  assert.deepEqual(bp.dir_ids, snap.dir_ids);
  assert.equal(bp.blueprint_version, snap.blueprint_version);
  // Path selected pair still null — no new legal ask / need authorization.
  assert.equal(path.path.selected_need_id, null);
  assert.equal(path.path.selected_candidate_id, null);
});

console.log("\n=== H4-R1 E · Primary single-call / regex retained ===\n");

check("E: prompt documents topic_hypothesis; still one JSON contract", () => {
  assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /topic_hypothesis/);
  assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /B3b/);
  assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /只输出一个 JSON 对象/);
  assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /禁止输出 proposed_dir_ids/);
  // No second-call / repair language for topic.
  assert.doesNotMatch(PRIMARY_QA_DEVELOPER_PROMPT, /second LLM|JSON repair re-invoke/i);
});

check("E: topic parse failure does not fail Path / does not invent codes", () => {
  const path = parseInvestigationPath(
    {
      current_focus: "keep",
      selected_need_id: null,
      selected_candidate_id: null,
      selection_reason: "no ask",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: true,
      topic_hypothesis: {
        primary_topic_code: "finance",
        secondary_topic_codes: ["health"],
        confidence: "high",
        evidence_summary: "bad",
      },
      next_focus_hints: ["later"],
    },
    { ssotNeedIds: ssotIds(), ...emptyLegal(), blueprint: baseBlueprint() },
  );
  assert.equal(path.ok, true);
  if (!path.ok) return;
  assert.equal(path.path.current_focus, "keep");
  assert.equal(path.path.topic_hypothesis?.status, "invalid");
  assert.equal(
    path.path.topic_reassessment_proposal?.is_effective_proposal,
    false,
  );
});

check("E: classifyDecisionTopic regex path still present", () => {
  const r = classifyDecisionTopic({
    decision_question: "我在考虑换工作 offer",
  });
  assert.ok(r);
  assert.ok("primary_topic" in r || "topic_tags" in r || "dir_ids" in r);
  // Provenance stays separate — regex result is not ValidatedTopicHypothesis.
  assert.equal(
    Object.prototype.hasOwnProperty.call(r, "validated_topic_codes"),
    false,
  );
});

check("E: Catalog rules still multi_tag_ok + no_silent_scope_expansion", () => {
  assert.ok(TOPIC_APPLICABILITY_V1_RULES.length >= 5);
  for (const rule of TOPIC_APPLICABILITY_V1_RULES) {
    assert.equal(rule.constraints.multi_tag_ok, true);
    assert.equal(rule.constraints.no_silent_scope_expansion, true);
    assert.equal(rule.constraints.chart_hypothesis_only, true);
  }
});

console.log(
  "\n=== H4-R1-FU1 A–D · Formal packs from dir_ids (not topic_tags) ===\n",
);

/** Production-like: Regex kept both tags; PRIMARY_ORDER seeded only relocation DIR. */
function tagsBothFormalRelocationOnly(): DecisionBlueprint {
  return baseBlueprint({
    topic_tags: ["career", "relocation"],
    page_07_emit: true,
    scope_source: "catalog",
    dir_ids: ["DIR-LOCALE-MOVE"],
    initial_seed_dir_ids: ["DIR-LOCALE-MOVE"],
  });
}

check("FU1-A: topic_tags ≠ formal packs; only DIR-mapped relocation", () => {
  const bp = tagsBothFormalRelocationOnly();
  const formal = formalBlueprintTopicPackCodes(bp);
  assert.equal(formal.ok, true);
  if (!formal.ok) return;
  assert.deepEqual(formal.codes, ["relocation"]);
  assert.notDeepEqual(formal.codes, bp.topic_tags);
  // Deprecated helper must match formal (not tags).
  assert.deepEqual(blueprintPackTopicCodes(bp), ["relocation"]);
});

check("FU1-B: career+relocation hypothesis not swallowed vs relocation-only formal", () => {
  const bp = tagsBothFormalRelocationOnly();
  const before = JSON.stringify(bp);
  const h = validateTopicHypothesis({
    primary_topic_code: "career",
    secondary_topic_codes: ["relocation"],
    confidence: "high",
    evidence_summary: "正式只有搬迁 Pack，提议需纳入 career",
  });
  assert.deepEqual(h.validated_topic_codes, ["career", "relocation"]);
  assert.deepEqual(h.topic_proposal_dir_ids, [
    "DIR-JOB-OFFER",
    "DIR-LOCALE-MOVE",
  ]);
  const p = evaluateTopicReassessmentProposal({
    topic_reassessment_required: true,
    hypothesis: h,
    blueprint: bp,
  });
  assert.deepEqual(p.blueprint_pack_topic_codes, ["relocation"]);
  assert.equal(p.is_effective_proposal, true);
  assert.equal(JSON.stringify(bp), before);
});

check("FU1-C: relocation-only hypothesis matches formal → no effective proposal", () => {
  const bp = tagsBothFormalRelocationOnly();
  const h = validateTopicHypothesis({
    primary_topic_code: "relocation",
    secondary_topic_codes: [],
    confidence: "high",
    evidence_summary: "与正式 Pack 一致",
  });
  const p = evaluateTopicReassessmentProposal({
    topic_reassessment_required: true,
    hypothesis: h,
    blueprint: bp,
  });
  assert.equal(p.is_effective_proposal, false);
  assert.equal(p.reason, "topic_set_unchanged");
  assert.deepEqual(p.blueprint_pack_topic_codes, ["relocation"]);
});

check("FU1-D1: page_07_emit=false → no formal packs despite topic_tags", () => {
  const formal = formalBlueprintTopicPackCodes(
    baseBlueprint({
      topic_tags: ["career"],
      page_07_emit: false,
      scope_source: "catalog",
      dir_ids: ["DIR-JOB-OFFER"],
    }),
  );
  assert.equal(formal.ok, true);
  if (!formal.ok) return;
  assert.deepEqual(formal.codes, []);
});

check("FU1-D2: starter_fallback → no formal Topic Packs from tags/DIRs", () => {
  const formal = formalBlueprintTopicPackCodes(
    baseBlueprint({
      topic_tags: ["career", "relocation"],
      page_07_emit: true,
      scope_source: "starter_fallback",
      dir_ids: ["DIR-JOB-OFFER", "DIR-LOCALE-MOVE"],
    }),
  );
  assert.equal(formal.ok, true);
  if (!formal.ok) return;
  assert.deepEqual(formal.codes, []);
});

check("FU1-D3: dir_ids without Catalog Topic DIR → empty formal packs", () => {
  const formal = formalBlueprintTopicPackCodes(
    baseBlueprint({
      topic_tags: ["career"],
      page_07_emit: true,
      scope_source: "catalog",
      dir_ids: ["DIR-DEF-QUESTION", "DIR-CORE-ONLY"],
    }),
  );
  assert.equal(formal.ok, true);
  if (!formal.ok) return;
  assert.deepEqual(formal.codes, []);
});

check("FU1-D4: catalog fail → formal fail-closed; no effective proposal", () => {
  const formal = formalBlueprintTopicPackCodes(tagsBothFormalRelocationOnly(), {
    catalogLoad: catalogFail,
  });
  assert.equal(formal.ok, false);
  const h = validateTopicHypothesis(
    {
      primary_topic_code: "career",
      secondary_topic_codes: [],
      confidence: "high",
      evidence_summary: "x",
    },
    { catalogLoad: catalogFail },
  );
  const p = evaluateTopicReassessmentProposal({
    topic_reassessment_required: true,
    hypothesis: h,
    blueprint: tagsBothFormalRelocationOnly(),
    catalogLoad: catalogFail,
  });
  assert.equal(p.is_effective_proposal, false);
  assert.equal(p.reason, "topic_catalog_unavailable");
});

console.log("\n=== H4-R1-FU1 E · Catalog sole runtime authority ===\n");

check("FU1-E: injected Catalog code outside static list is accepted", () => {
  const customRule: TopicApplicabilityRuleDefinition = {
    rule_id: "topic_rule.custom_pack_fu1.v1",
    topic_code: "custom_pack_fu1",
    target_dir_id: "DIR-CUSTOM-FU1",
    catalog_version: "1",
    constraints: {
      multi_tag_ok: true,
      no_silent_scope_expansion: true,
      chart_hypothesis_only: true,
    },
  };
  const injectLoad: TopicApplicabilityLoadResult = {
    ok: true,
    topic_catalog_version: "1",
    rules: [customRule],
  };
  // Static helper must NOT contain this code (documents second-list risk).
  assert.equal(
    (["career", "entrepreneurship", "relationship", "relocation", "education"] as string[]).includes(
      "custom_pack_fu1",
    ),
    false,
  );
  const h = validateTopicHypothesis(
    {
      primary_topic_code: "custom_pack_fu1",
      secondary_topic_codes: [],
      confidence: "high",
      evidence_summary: "test-only catalog inject",
    },
    { catalogLoad: injectLoad },
  );
  assert.equal(h.status, "valid");
  assert.equal(h.primary_topic_code, "custom_pack_fu1");
  assert.deepEqual(h.topic_proposal_dir_ids, ["DIR-CUSTOM-FU1"]);
  assert.equal(h.rejected_topic_codes.length, 0);

  const formal = formalBlueprintTopicPackCodes(
    baseBlueprint({
      topic_tags: ["career"],
      page_07_emit: true,
      scope_source: "catalog",
      dir_ids: ["DIR-CUSTOM-FU1"],
    }),
    { catalogLoad: injectLoad },
  );
  assert.equal(formal.ok, true);
  if (!formal.ok) return;
  assert.deepEqual(formal.codes, ["custom_pack_fu1"]);
});

console.log(
  "\n=== H4-R1-FU2 · Primary parser fail-soft preserves valid formal ask ===\n",
);

/** SSOT always-applicable askable Need — no Page07 dependency. */
const FORMAL_ASK_NEED = REPORT_INFORMATION_NEEDS.find(
  (n) =>
    n.source_kind === "decision_context" &&
    n.ask_policy === "ask_if_material" &&
    n.applicability === "always" &&
    n.need_id === "need:dc:DIR-DEF-QUESTION",
);
assert.ok(
  FORMAL_ASK_NEED,
  "SSOT must expose need:dc:DIR-DEF-QUESTION as always askable",
);
const FORMAL_NEED_ID = FORMAL_ASK_NEED!.need_id;
const FORMAL_ASK_TEXT =
  "关于当前决策——你真正要解决的具体问题是什么？";

function formalAskBlueprint(): DecisionBlueprint {
  return baseBlueprint({
    dir_ids: ["DIR-DEF-QUESTION", "DIR-JOB-OFFER"],
    page_07_emit: true,
    scope_source: "catalog",
    topic_tags: ["career"],
  });
}

function formalAskParseOpts(bp: DecisionBlueprint) {
  const legal = new Set(["cand_a"]);
  const session = {
    session_id: "s_h4r1_fu2",
    messages: [],
    decision_blueprint: bp,
  } as unknown as POJUSessionState;
  return {
    legalCandidateIds: legal,
    readinessCanAsk: true,
    mustAsk: false,
    ssotNeedIds: ssotIds(),
    candidateNeedIds: new Map<string, readonly string[]>([
      ["cand_a", [FORMAL_NEED_ID]],
    ]),
    session,
    codeLayer: "report_details" as const,
    init_only: false,
  };
}

function formalAskJoint(topicHypothesis: unknown) {
  const path: Record<string, unknown> = {
    current_focus: "decision_question",
    selected_need_id: FORMAL_NEED_ID,
    selected_candidate_id: "cand_a",
    selection_reason: "blocking clarity on decision object",
    deferred_need_ids: [],
    not_relevant_need_ids: [],
    already_sufficient_need_ids: [],
    insufficient_evidence_need_ids: [],
    topic_reassessment_required: false,
    next_focus_hints: [],
  };
  if (topicHypothesis !== undefined) {
    path.topic_hypothesis = topicHypothesis;
  }
  return {
    answer_interpretation: {
      classification: "clear_answer",
      extracted_items: [],
      unresolved_aspects: [],
      explanation: "ok",
    },
    understanding: {
      current_understanding_narrative:
        "用户在比较工作机会与搬迁成本，仍需核实现实约束后再做判断。",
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
      current_intake_layer: "report_details",
    },
    report_need_assessment: [
      {
        need_id: FORMAL_NEED_ID,
        status: "relevant_now",
        rationale: "决策对象仍待澄清",
      },
    ],
    investigation_path: path,
    question_preferences: [
      {
        candidate_id: "cand_a",
        question_text: FORMAL_ASK_TEXT,
        rationale: "clarify decision object",
      },
    ],
    pending_control_resolution: null,
    pending_answer_resolution: null,
    intake_protection_resolution: {
      kind: "valid_answer",
      evidence_summary: "h4_r1_fu2_default_valid_answer",
    },
    response: {
      response_text:
        "高压加班确实会把判断压得很窄。我们先把财务缓冲说清楚，再谈去留会更稳。",
      suggested_replies: [],
    },
  };
}

check("FU2-F: topic anomaly must not strip valid formal ask / authorization", () => {
  const bp = formalAskBlueprint();
  const legal_candidates = [
    { candidate_id: "cand_a", need_ids: [FORMAL_NEED_ID] },
  ];
  const assessment = [
    {
      need_id: FORMAL_NEED_ID,
      status: "relevant_now" as const,
      rationale: "决策对象仍待澄清",
    },
  ];
  const cases: Array<{ label: string; topic: unknown }> = [
    { label: "missing", topic: undefined },
    { label: "malformed", topic: "broken" },
    {
      label: "illegal_codes",
      topic: {
        primary_topic_code: "finance",
        secondary_topic_codes: ["health"],
        confidence: "high",
        evidence_summary: "illegal",
      },
    },
  ];
  for (const c of cases) {
    const joint = formalAskJoint(c.topic);
    const parsed = parsePrimaryQaModelOutput(joint, formalAskParseOpts(bp));
    assert.equal(parsed.ok, true, `parse ok (${c.label})`);
    if (!parsed.ok) return;
    assert.equal(
      parsed.output.response.response_text.includes("财务缓冲"),
      true,
      `natural kept (${c.label})`,
    );
    assert.equal(
      parsed.output.investigation_path.selected_candidate_id,
      "cand_a",
      `selected candidate (${c.label})`,
    );
    assert.equal(
      parsed.output.investigation_path.selected_need_id,
      FORMAL_NEED_ID,
      `selected need (${c.label})`,
    );
    assert.equal(
      parsed.output.question_preferences.length,
      1,
      `prefs retained (${c.label})`,
    );
    assert.equal(
      parsed.output.question_preferences[0]?.candidate_id,
      "cand_a",
      `pref candidate (${c.label})`,
    );
    assert.equal(
      parsed.output.question_preferences[0]?.question_text,
      FORMAL_ASK_TEXT,
      `pref text (${c.label})`,
    );
    assert.equal(
      parsed.preference_error,
      undefined,
      `no preference_error (${c.label})`,
    );

    const auth = decideOrdinaryFormalAskAuthorization({
      selected_candidate_id:
        parsed.output.investigation_path.selected_candidate_id,
      code_gate_candidate_id: null,
      must_ask: false,
      legal_candidates,
      assessment,
      blueprint: bp,
    });
    assert.equal(auth.authorize, true, `authorize (${c.label})`);
    if (!auth.authorize) return;
    assert.equal(auth.candidate_id, "cand_a", `auth candidate (${c.label})`);
    assert.equal(auth.need_id, FORMAL_NEED_ID, `auth need (${c.label})`);
  }
});

console.log(
  "\n=== H4-R1-FU3 · Fail-closed when Blueprint unavailable ===\n",
);

check("FU3-A: formalBlueprintTopicPackCodes(null) → blueprint_unavailable", () => {
  const r = formalBlueprintTopicPackCodes(null);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.reason, "blueprint_unavailable");
});

check("FU3-B: formalBlueprintTopicPackCodes(undefined) → blueprint_unavailable", () => {
  const r = formalBlueprintTopicPackCodes(undefined);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.reason, "blueprint_unavailable");
});

check("FU3-C: valid high hypothesis + Blueprint null → no effective proposal", () => {
  const h = validateTopicHypothesis({
    primary_topic_code: "career",
    secondary_topic_codes: ["relocation"],
    confidence: "high",
    evidence_summary: "无 Blueprint 基准时不得出有效提议",
  });
  assert.equal(h.status, "valid");
  const p = evaluateTopicReassessmentProposal({
    topic_reassessment_required: true,
    hypothesis: h,
    blueprint: null,
  });
  assert.equal(p.is_effective_proposal, false);
  assert.equal(p.reason, "blueprint_unavailable");
  assert.deepEqual(p.blueprint_pack_topic_codes, []);
});

check("FU3-D: parseInvestigationPath without Blueprint stays fail-soft", () => {
  const path = parseInvestigationPath(
    {
      current_focus: "keep_focus",
      selected_need_id: null,
      selected_candidate_id: null,
      selection_reason: "defer",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: true,
      topic_hypothesis: {
        primary_topic_code: "career",
        secondary_topic_codes: ["relocation"],
        confidence: "high",
        evidence_summary: "no blueprint",
      },
      next_focus_hints: ["later"],
    },
    { ssotNeedIds: ssotIds(), ...emptyLegal() },
  );
  assert.equal(path.ok, true);
  if (!path.ok) return;
  assert.equal(path.path.current_focus, "keep_focus");
  assert.equal(path.path.selected_need_id, null);
  assert.equal(path.path.selected_candidate_id, null);
  assert.equal(path.path.topic_hypothesis?.status, "valid");
  assert.equal(
    path.path.topic_reassessment_proposal?.is_effective_proposal,
    false,
  );
  assert.equal(
    path.path.topic_reassessment_proposal?.reason,
    "blueprint_unavailable",
  );
});

console.log(
  `\nH4-R1 topic semantic recognition: ${passed} passed, ${failed} failed\n`,
);
if (failed > 0) process.exit(1);
console.log("ok: DI21-H H4-R1 Topic Semantic Recognition (+ FU1/FU2/FU3)");
