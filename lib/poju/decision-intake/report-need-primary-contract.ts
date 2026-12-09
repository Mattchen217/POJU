/**
 * DI21-H H2 — Primary Report Need Assessment / Investigation Path contract.
 * Derived judgments only — never RealityFacts authority.
 */

import type { DecisionContext } from "@/lib/poju/decision-context/types";
import {
  REPORT_INFORMATION_NEEDS,
  REPORT_INFORMATION_NEEDS_VERSION,
  type ReportInformationNeed,
  reportInformationNeedById,
} from "@/lib/poju/decision-intake/report-information-needs.v1";
import type {
  DecisionBlueprint,
  UnderstandingState,
} from "@/lib/poju/decision-intake/types";
import type {
  TopicReassessmentProposal,
  ValidatedTopicHypothesis,
} from "./topic-hypothesis";
import { attachTopicHypothesisToPathFields } from "./topic-hypothesis";

export const REPORT_NEED_ASSESSMENT_STATUSES = [
  "relevant_now",
  "relevant_later",
  "conditional",
  "not_relevant",
  "already_sufficient",
  "insufficient_evidence",
] as const;

export type ReportNeedAssessmentStatus =
  (typeof REPORT_NEED_ASSESSMENT_STATUSES)[number];

export type ProjectedReportNeedFactSummary = {
  dir_ids: string[];
  dir_states: Array<{ dir_id: string; current_state: string }>;
  sufficiency_hint: "unknown" | "partial" | "known_or_boundary" | "n_a";
};

export type ProjectedReportNeed = {
  need_id: string;
  report_information_needs_version: typeof REPORT_INFORMATION_NEEDS_VERSION;
  served_by_units: string[];
  page_segment_units: string[];
  collection_cluster: ReportInformationNeed["collection_cluster"];
  description_zh: string;
  why_it_matters_zh: string;
  source_kind: ReportInformationNeed["source_kind"];
  necessity: ReportInformationNeed["necessity"];
  decision_materiality: ReportInformationNeed["decision_materiality"];
  ask_policy: ReportInformationNeed["ask_policy"];
  applicability: ReportInformationNeed["applicability"];
  readiness_effect: ReportInformationNeed["readiness_effect"];
  missing_behavior: ReportInformationNeed["missing_behavior"];
  sufficient_when_zh: string;
  dir_ids: string[];
  related_ddr_ids: string[];
  fact_role_refs: Array<{ dir_id: string; fact_role: string }>;
  /** Code-authoritative applicability for always / page_07_topic_active. */
  code_applicability_active: boolean | null;
  /** Whether this need may become a user reality ask (source + ask_policy). */
  user_ask_eligible: boolean;
  fact_summary: ProjectedReportNeedFactSummary;
};

/** SSOT fields Primary must receive for every need (H2-R1 complete projection). */
export const PROJECTED_REPORT_NEED_SSOT_FIELDS = [
  "need_id",
  "served_by_units",
  "collection_cluster",
  "decision_materiality",
  "source_kind",
  "fact_role_refs",
  "necessity",
  "ask_policy",
  "missing_behavior",
  "sufficient_when_zh",
  "applicability",
  "readiness_effect",
  "description_zh",
  "why_it_matters_zh",
  "dir_ids",
  "related_ddr_ids",
] as const;

export type ReportNeedAssessmentItem = {
  need_id: string;
  status: ReportNeedAssessmentStatus;
  rationale: string;
  condition?: string;
  evidence_anchors?: string[];
};

export type InvestigationPathModelOutput = {
  current_focus: string;
  selected_need_id: string | null;
  selected_candidate_id: string | null;
  selection_reason: string;
  deferred_need_ids: string[];
  not_relevant_need_ids: string[];
  already_sufficient_need_ids: string[];
  insufficient_evidence_need_ids: string[];
  topic_reassessment_required: boolean;
  next_focus_hints: string[];
  /**
   * H4-R1: code-validated Primary topic hypothesis (non-authoritative).
   * Null when absent/empty. Never mutates Blueprint / page_07 / legal set.
   */
  topic_hypothesis?: ValidatedTopicHypothesis | null;
  /**
   * H4-R1: whether hypothesis + flags form an effective reassessment proposal.
   * Non-authoritative; H4-R2 consumes acceptance / Blueprint rebuild.
   */
  topic_reassessment_proposal?: TopicReassessmentProposal | null;
};

export type StoredReportNeedAssessment = {
  report_information_needs_version: string;
  context_id: string;
  context_version: number;
  blueprint_version: number;
  assessed_at: string;
  items: ReportNeedAssessmentItem[];
};

export type StoredInvestigationPath = InvestigationPathModelOutput & {
  report_information_needs_version: string;
  context_id: string;
  context_version: number;
  blueprint_version: number;
  assessed_at: string;
};

function dirStateSummary(
  dc: DecisionContext | null | undefined,
  dirIds: readonly string[],
): ProjectedReportNeedFactSummary {
  const dir_states: Array<{ dir_id: string; current_state: string }> = [];
  let known = 0;
  let partial = 0;
  let unknown = 0;
  let na = 0;
  for (const dir_id of dirIds) {
    const d = dc?.dirs.find((x) => x.dir_id === dir_id);
    const current_state = d?.current_state ?? "absent";
    dir_states.push({ dir_id, current_state });
    if (current_state === "known") known += 1;
    else if (current_state === "n_a") na += 1;
    else if (current_state === "conflict" || d?.partial_satisfaction === true)
      partial += 1;
    else unknown += 1;
  }
  let sufficiency_hint: ProjectedReportNeedFactSummary["sufficiency_hint"] =
    "unknown";
  if (dirIds.length === 0) sufficiency_hint = "unknown";
  else if (known + na === dirIds.length) sufficiency_hint = "known_or_boundary";
  else if (na === dirIds.length) sufficiency_hint = "n_a";
  else if (partial > 0 || known > 0) sufficiency_hint = "partial";
  return {
    dir_ids: [...dirIds],
    dir_states,
    sufficiency_hint,
  };
}

function page07TopicActive(blueprint: DecisionBlueprint | null | undefined): boolean {
  return Boolean(blueprint?.page_07_emit);
}

function codeApplicabilityActive(
  need: ReportInformationNeed,
  blueprint: DecisionBlueprint | null | undefined,
): boolean | null {
  if (need.applicability === "always") return true;
  if (need.applicability === "page_07_topic_active") {
    return page07TopicActive(blueprint);
  }
  if (need.applicability === "system_derived") return false;
  // model_judged — Primary decides; code does not pre-assert.
  return null;
}

/** Full SSOT projection for Primary USER (all needs, all source_kinds). */
export function projectReportInformationNeedsForPrimary(input: {
  dc: DecisionContext | null | undefined;
  blueprint: DecisionBlueprint | null | undefined;
}): {
  report_information_needs_version: typeof REPORT_INFORMATION_NEEDS_VERSION;
  needs: ProjectedReportNeed[];
} {
  const needs = REPORT_INFORMATION_NEEDS.map((need) => {
    const code_active = codeApplicabilityActive(need, input.blueprint);
    const user_ask_eligible =
      need.source_kind === "decision_context" &&
      need.ask_policy === "ask_if_material" &&
      code_active !== false;
    return {
      need_id: need.need_id,
      report_information_needs_version: REPORT_INFORMATION_NEEDS_VERSION,
      served_by_units: [...need.served_by_units],
      page_segment_units: [...need.served_by_units],
      collection_cluster: need.collection_cluster,
      description_zh: need.description_zh,
      why_it_matters_zh: need.why_it_matters_zh,
      source_kind: need.source_kind,
      necessity: need.necessity,
      decision_materiality: need.decision_materiality,
      ask_policy: need.ask_policy,
      applicability: need.applicability,
      readiness_effect: need.readiness_effect,
      missing_behavior: need.missing_behavior,
      sufficient_when_zh: need.sufficient_when_zh,
      dir_ids: [...need.dir_ids],
      related_ddr_ids: [...need.related_ddr_ids],
      fact_role_refs: need.fact_role_refs.map((r) => ({
        dir_id: r.dir_id,
        fact_role: r.fact_role,
      })),
      code_applicability_active: code_active,
      user_ask_eligible,
      fact_summary: dirStateSummary(input.dc, need.dir_ids),
    } satisfies ProjectedReportNeed;
  });
  return {
    report_information_needs_version: REPORT_INFORMATION_NEEDS_VERSION,
    needs,
  };
}

/**
 * Force-ask only when code-confirmed blocking obligation intersects this turn's
 * legal candidates (or open conflict). Presence of any legal candidate alone
 * does not imply must_ask.
 */
export function computeMustAsk(input: {
  can_ask: boolean;
  understanding: UnderstandingState;
  legal_candidate_dir_ids: ReadonlySet<string>;
  unresolved_conflict: boolean;
}): boolean {
  if (!input.can_ask) return false;
  if (input.unresolved_conflict) return true;
  const blocking = input.understanding.need_to_understand.items.filter(
    (n) => n.kind === "dir_based" && n.must_continue === true,
  );
  for (const n of blocking) {
    if (n.kind !== "dir_based") continue;
    if (n.dir_id && input.legal_candidate_dir_ids.has(n.dir_id)) return true;
  }
  return false;
}

function asString(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v.trim().slice(0, max);
}

function asStringArray(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== "string") continue;
    const t = item.trim().slice(0, maxLen);
    if (!t) continue;
    out.push(t);
    if (out.length >= maxItems) break;
  }
  return out;
}

export type EvidenceAnchorContext = {
  /** fact_id → related DIR ids from current DC RealityFacts. */
  fact_dir_ids: ReadonlyMap<string, readonly string[]>;
};

export function buildEvidenceAnchorContext(
  dc: DecisionContext | null | undefined,
): EvidenceAnchorContext {
  const fact_dir_ids = new Map<string, readonly string[]>();
  for (const f of dc?.reality_facts ?? []) {
    if (!f?.fact_id) continue;
    fact_dir_ids.set(f.fact_id, [...(f.related_dir_ids ?? [])]);
  }
  return { fact_dir_ids };
}

/**
 * Validate already_sufficient anchors against current DC facts + need DIRs.
 * Does not mutate RealityFacts.
 */
export function validateAlreadySufficientAnchors(input: {
  need: ReportInformationNeed;
  anchors: readonly string[];
  evidence: EvidenceAnchorContext;
}): { ok: true; anchors: string[] } | { ok: false; reason: string } {
  if (input.need.source_kind !== "decision_context" || !input.need.dir_ids.length) {
    // Non-DC / no-DIR needs: do not accept fabricated already_sufficient via anchors.
    return { ok: false, reason: "already_sufficient_not_dc_dir_need" };
  }
  if (!input.anchors.length) {
    return { ok: false, reason: "already_sufficient_missing_evidence" };
  }
  const needDirs = new Set(input.need.dir_ids);
  const accepted: string[] = [];
  for (const id of input.anchors) {
    const dirs = input.evidence.fact_dir_ids.get(id);
    if (!dirs) {
      return { ok: false, reason: `unknown_evidence_anchor:${id}` };
    }
    if (!dirs.some((d) => needDirs.has(d))) {
      return { ok: false, reason: `unrelated_evidence_anchor:${id}` };
    }
    accepted.push(id);
  }
  return { ok: true, anchors: accepted };
}

export function parseReportNeedAssessment(
  raw: unknown,
  ssotNeedIds: ReadonlySet<string>,
  evidence?: EvidenceAnchorContext,
): { ok: true; items: ReportNeedAssessmentItem[] } | { ok: false; reason: string } {
  if (raw == null) {
    return { ok: true, items: [] };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, reason: "report_need_assessment_not_array" };
  }
  const seen = new Set<string>();
  const items: ReportNeedAssessmentItem[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const o = row as Record<string, unknown>;
    const need_id = asString(o.need_id, 120);
    if (!need_id) continue;
    if (!ssotNeedIds.has(need_id)) {
      return { ok: false, reason: `illegal_need_id:${need_id}` };
    }
    if (seen.has(need_id)) {
      return { ok: false, reason: `duplicate_need_assessment:${need_id}` };
    }
    const status = asString(o.status, 40) as ReportNeedAssessmentStatus;
    if (
      !REPORT_NEED_ASSESSMENT_STATUSES.includes(
        status as ReportNeedAssessmentStatus,
      )
    ) {
      return { ok: false, reason: `illegal_assessment_status:${need_id}` };
    }
    const need = reportInformationNeedById(need_id);
    if (need?.applicability === "always" && status === "not_relevant") {
      return { ok: false, reason: `cannot_override_always:${need_id}` };
    }
    seen.add(need_id);
    const item: ReportNeedAssessmentItem = {
      need_id,
      status,
      rationale: asString(o.rationale, 400) || asString(o.reason, 400),
    };
    const condition = asString(o.condition, 240);
    if (condition) item.condition = condition;
    const anchors = asStringArray(
      o.evidence_anchors ?? o.evidence_fact_ids,
      12,
      80,
    );
    if (status === "conditional" && !item.condition) {
      return { ok: false, reason: `conditional_missing_condition:${need_id}` };
    }
    if (status === "already_sufficient") {
      if (!need) {
        return { ok: false, reason: `already_sufficient_unknown_need:${need_id}` };
      }
      const ev = evidence ?? { fact_dir_ids: new Map() };
      const validated = validateAlreadySufficientAnchors({
        need,
        anchors,
        evidence: ev,
      });
      if (!validated.ok) {
        return {
          ok: false,
          reason: `${validated.reason}:${need_id}`,
        };
      }
      item.evidence_anchors = validated.anchors;
    } else if (anchors.length) {
      // Non-sufficient statuses may carry optional anchors without hard validation.
      item.evidence_anchors = anchors;
    }
    items.push(item);
  }
  return { ok: true, items };
}

const ASK_BLOCKING_ASSESSMENT = new Set<ReportNeedAssessmentStatus>([
  "not_relevant",
  "already_sufficient",
  "relevant_later",
]);

export function assessmentStatusForNeed(
  items: readonly ReportNeedAssessmentItem[],
  needId: string,
): ReportNeedAssessmentStatus | null {
  return items.find((i) => i.need_id === needId)?.status ?? null;
}

export function needEligibleForImmediateAsk(input: {
  need_id: string;
  assessment: readonly ReportNeedAssessmentItem[];
  blueprint?: DecisionBlueprint | null;
}): boolean {
  const need = reportInformationNeedById(input.need_id);
  if (!need) return false;
  if (need.source_kind !== "decision_context") return false;
  if (need.ask_policy !== "ask_if_material") return false;
  if (need.applicability === "system_derived") return false;
  if (codeApplicabilityActive(need, input.blueprint) === false) return false;
  const status = assessmentStatusForNeed(input.assessment, input.need_id);
  if (status && ASK_BLOCKING_ASSESSMENT.has(status)) return false;
  if (status === "conditional") {
    const row = input.assessment.find((i) => i.need_id === input.need_id);
    if (!row?.condition?.trim()) return false;
  }
  return true;
}

export function parseInvestigationPath(
  raw: unknown,
  input: {
    ssotNeedIds: ReadonlySet<string>;
    legalCandidateIds: ReadonlySet<string>;
    candidateNeedIds: ReadonlyMap<string, readonly string[]>;
    assessment?: readonly ReportNeedAssessmentItem[];
    blueprint?: DecisionBlueprint | null;
  },
):
  | { ok: true; path: InvestigationPathModelOutput }
  | { ok: false; reason: string } {
  if (raw == null || typeof raw !== "object") {
    return {
      ok: true,
      path: {
        current_focus: "",
        selected_need_id: null,
        selected_candidate_id: null,
        selection_reason: "",
        deferred_need_ids: [],
        not_relevant_need_ids: [],
        already_sufficient_need_ids: [],
        insufficient_evidence_need_ids: [],
        topic_reassessment_required: false,
        next_focus_hints: [],
        topic_hypothesis: null,
        topic_reassessment_proposal: null,
      },
    };
  }
  const o = raw as Record<string, unknown>;
  const selected_need_id =
    asString(o.selected_need_id, 120) || null;
  const selected_candidate_id =
    asString(o.selected_candidate_id, 120) || null;
  if (selected_need_id && !input.ssotNeedIds.has(selected_need_id)) {
    return { ok: false, reason: `illegal_selected_need_id:${selected_need_id}` };
  }
  if (selected_candidate_id && !input.legalCandidateIds.has(selected_candidate_id)) {
    return {
      ok: false,
      reason: `illegal_selected_candidate_id:${selected_candidate_id}`,
    };
  }
  if (selected_need_id && selected_candidate_id) {
    const mapped = input.candidateNeedIds.get(selected_candidate_id) ?? [];
    if (!mapped.includes(selected_need_id)) {
      return {
        ok: false,
        reason: `need_candidate_mismatch:${selected_need_id}/${selected_candidate_id}`,
      };
    }
  }
  if (selected_need_id && !selected_candidate_id) {
    return { ok: false, reason: "selected_need_without_candidate" };
  }
  if (!selected_need_id && selected_candidate_id) {
    return { ok: false, reason: "selected_candidate_without_need" };
  }
  const filterNeedIds = (v: unknown) =>
    asStringArray(v, 64, 120).filter((id) => input.ssotNeedIds.has(id));
  const topic_reassessment_required = o.topic_reassessment_required === true;
  // H4-R1: topic_hypothesis is fail-soft — never fails Path parse / Primary turn.
  const topicFields = attachTopicHypothesisToPathFields({
    rawHypothesis: o.topic_hypothesis,
    topic_reassessment_required,
    blueprint: input.blueprint,
  });
  const path: InvestigationPathModelOutput = {
    current_focus: asString(o.current_focus, 200),
    selected_need_id,
    selected_candidate_id,
    selection_reason: asString(o.selection_reason, 400),
    deferred_need_ids: filterNeedIds(o.deferred_need_ids),
    not_relevant_need_ids: filterNeedIds(o.not_relevant_need_ids),
    already_sufficient_need_ids: filterNeedIds(o.already_sufficient_need_ids),
    insufficient_evidence_need_ids: filterNeedIds(
      o.insufficient_evidence_need_ids,
    ),
    topic_reassessment_required,
    next_focus_hints: asStringArray(o.next_focus_hints, 8, 120),
    topic_hypothesis: topicFields.topic_hypothesis,
    topic_reassessment_proposal: topicFields.topic_reassessment_proposal,
  };
  if (selected_need_id) {
    const assessment = input.assessment ?? [];
    const status = assessmentStatusForNeed(assessment, selected_need_id);
    if (status && ASK_BLOCKING_ASSESSMENT.has(status)) {
      return {
        ok: false,
        reason: `selected_need_status_blocks_ask:${status}`,
      };
    }
    if (
      path.deferred_need_ids.includes(selected_need_id) ||
      path.not_relevant_need_ids.includes(selected_need_id) ||
      path.already_sufficient_need_ids.includes(selected_need_id)
    ) {
      return { ok: false, reason: "selected_need_in_contradictory_path_list" };
    }
    if (
      !needEligibleForImmediateAsk({
        need_id: selected_need_id,
        assessment,
        blueprint: input.blueprint,
      })
    ) {
      return { ok: false, reason: "selected_need_not_ask_eligible" };
    }
  }
  return { ok: true, path };
}

/**
 * Prefer previous derived judgments only when identity/version still matches.
 */
export function isDerivedJudgmentCurrent(input: {
  stored:
    | Pick<
        StoredReportNeedAssessment,
        | "context_id"
        | "context_version"
        | "blueprint_version"
        | "report_information_needs_version"
      >
    | null
    | undefined;
  context_id: string;
  context_version: number;
  blueprint_version: number;
}): boolean {
  const s = input.stored;
  if (!s) return false;
  return (
    s.context_id === input.context_id &&
    s.context_version === input.context_version &&
    s.blueprint_version === input.blueprint_version &&
    s.report_information_needs_version === REPORT_INFORMATION_NEEDS_VERSION
  );
}

export function carryForwardDerivedJudgments(input: {
  previous: UnderstandingState | null | undefined;
  context_id: string;
  context_version: number;
  blueprint_version: number;
}): {
  report_need_assessment?: StoredReportNeedAssessment;
  investigation_path?: StoredInvestigationPath;
} {
  const prev = input.previous;
  if (!prev) return {};
  const out: {
    report_need_assessment?: StoredReportNeedAssessment;
    investigation_path?: StoredInvestigationPath;
  } = {};
  if (
    isDerivedJudgmentCurrent({
      stored: prev.report_need_assessment,
      context_id: input.context_id,
      context_version: input.context_version,
      blueprint_version: input.blueprint_version,
    })
  ) {
    out.report_need_assessment = prev.report_need_assessment;
  }
  if (
    isDerivedJudgmentCurrent({
      stored: prev.investigation_path,
      context_id: input.context_id,
      context_version: input.context_version,
      blueprint_version: input.blueprint_version,
    })
  ) {
    out.investigation_path = prev.investigation_path;
  }
  return out;
}

export type CoverageNeedResolution =
  | "satisfied"
  | "boundary_unknown_declined"
  | "not_applicable"
  | "missing_collectable"
  | "satisfied_derived";

/**
 * Apply version-valid model_judged assessment onto a deterministic NeedResolution.
 * Never mutates RealityFacts; never creates blocking from never_block needs.
 */
export function applyModelJudgedAssessmentToResolution(input: {
  need: ReportInformationNeed;
  base: CoverageNeedResolution;
  assessment: StoredReportNeedAssessment | null | undefined;
  context_id: string;
  context_version: number;
  blueprint_version: number;
  evidence?: EvidenceAnchorContext;
}): CoverageNeedResolution {
  if (input.need.applicability !== "model_judged") return input.base;
  if (
    !isDerivedJudgmentCurrent({
      stored: input.assessment,
      context_id: input.context_id,
      context_version: input.context_version,
      blueprint_version: input.blueprint_version,
    })
  ) {
    return input.base;
  }
  const row = input.assessment!.items.find((i) => i.need_id === input.need.need_id);
  if (!row) return input.base;
  if (row.status === "not_relevant") return "not_applicable";
  if (row.status === "already_sufficient") {
    const validated = validateAlreadySufficientAnchors({
      need: input.need,
      anchors: row.evidence_anchors ?? [],
      evidence: input.evidence ?? { fact_dir_ids: new Map() },
    });
    if (validated.ok) return "satisfied";
    return input.base;
  }
  // relevant_now / later / conditional / insufficient_evidence → keep DC result
  return input.base;
}

export type FormalAskLegalCandidate = {
  candidate_id: string;
  need_ids?: readonly string[] | string[];
};

/**
 * H2-R2 — resolve a formal-ask candidate to one eligible SSOT need.
 * Used by Primary-selected, Code Gate fallback, and Init authorization paths.
 * `must_ask` alone never waives this mapping.
 */
export function resolveFormalAskCandidateNeed(input: {
  candidate_id: string | null | undefined;
  legal_candidates: ReadonlyArray<FormalAskLegalCandidate>;
  assessment: readonly ReportNeedAssessmentItem[];
  blueprint?: DecisionBlueprint | null;
}):
  | {
      ok: true;
      candidate_id: string;
      need_id: string;
    }
  | { ok: false; reason: string } {
  const candidateId = input.candidate_id?.trim() || "";
  if (!candidateId) {
    return { ok: false, reason: "missing_candidate_id" };
  }
  const hit = input.legal_candidates.find(
    (c) => c.candidate_id.trim() === candidateId,
  );
  if (!hit) {
    return { ok: false, reason: `candidate_not_in_legal_set:${candidateId}` };
  }
  const needIds = Array.isArray(hit.need_ids)
    ? hit.need_ids.map((id) => String(id).trim()).filter(Boolean)
    : [];
  if (needIds.length === 0) {
    return { ok: false, reason: `candidate_missing_need_ids:${candidateId}` };
  }
  for (const needId of needIds) {
    if (
      needEligibleForImmediateAsk({
        need_id: needId,
        assessment: input.assessment,
        blueprint: input.blueprint,
      })
    ) {
      return { ok: true, candidate_id: candidateId, need_id: needId };
    }
  }
  return {
    ok: false,
    reason: `no_eligible_need_for_candidate:${candidateId}`,
  };
}

/**
 * H2-R2 — final ordinary formal-ask authorization (Primary pick or Code Gate).
 * Dedicated conflict / pending / intake-control plans bypass this helper.
 *
 * Invariant: authorize ⇒ selected candidate/need pair; else no formal ask.
 */
export function decideOrdinaryFormalAskAuthorization(input: {
  selected_candidate_id: string | null | undefined;
  code_gate_candidate_id: string | null | undefined;
  must_ask: boolean;
  legal_candidates: ReadonlyArray<FormalAskLegalCandidate>;
  assessment: readonly ReportNeedAssessmentItem[];
  blueprint?: DecisionBlueprint | null;
}):
  | {
      authorize: true;
      source: "primary_selected" | "mandatory_code_gate_fallback";
      candidate_id: string;
      need_id: string;
      selection_reason: string;
    }
  | {
      authorize: false;
      reason: string;
      candidate_id: null;
      need_id: null;
    } {
  const selectedId = input.selected_candidate_id?.trim() || null;
  if (selectedId) {
    const resolved = resolveFormalAskCandidateNeed({
      candidate_id: selectedId,
      legal_candidates: input.legal_candidates,
      assessment: input.assessment,
      blueprint: input.blueprint,
    });
    if (!resolved.ok) {
      return {
        authorize: false,
        reason: resolved.reason,
        candidate_id: null,
        need_id: null,
      };
    }
    return {
      authorize: true,
      source: "primary_selected",
      candidate_id: resolved.candidate_id,
      need_id: resolved.need_id,
      selection_reason: "post_dc_fallback_synced",
    };
  }
  if (!input.must_ask) {
    return {
      authorize: false,
      reason: "no_preference_and_must_ask_false",
      candidate_id: null,
      need_id: null,
    };
  }
  const gateId = input.code_gate_candidate_id?.trim() || null;
  if (!gateId) {
    return {
      authorize: false,
      reason: "must_ask_without_code_gate_candidate",
      candidate_id: null,
      need_id: null,
    };
  }
  const gateResolved = resolveFormalAskCandidateNeed({
    candidate_id: gateId,
    legal_candidates: input.legal_candidates,
    assessment: input.assessment,
    blueprint: input.blueprint,
  });
  if (!gateResolved.ok) {
    return {
      authorize: false,
      reason: gateResolved.reason,
      candidate_id: null,
      need_id: null,
    };
  }
  return {
    authorize: true,
    source: "mandatory_code_gate_fallback",
    candidate_id: gateResolved.candidate_id,
    need_id: gateResolved.need_id,
    selection_reason: "mandatory_code_gate_fallback",
  };
}

/** Sync investigation_path selected pair to the actually authorized candidate. */
export function syncInvestigationPathToCandidate(input: {
  path: InvestigationPathModelOutput;
  candidate_id: string | null;
  need_id: string | null;
  reason: string;
}): InvestigationPathModelOutput {
  if (!input.candidate_id || !input.need_id) {
    return {
      ...input.path,
      selected_need_id: null,
      selected_candidate_id: null,
      selection_reason: input.reason,
    };
  }
  return {
    ...input.path,
    selected_need_id: input.need_id,
    selected_candidate_id: input.candidate_id,
    selection_reason: input.reason,
    deferred_need_ids: input.path.deferred_need_ids.filter(
      (id) => id !== input.need_id,
    ),
    not_relevant_need_ids: input.path.not_relevant_need_ids.filter(
      (id) => id !== input.need_id,
    ),
    already_sufficient_need_ids: input.path.already_sufficient_need_ids.filter(
      (id) => id !== input.need_id,
    ),
  };
}

/**
 * H2-R3 — clear Path selected pair on formal-ask rejection without destroying
 * StoredInvestigationPath version / context identity.
 */
export function clearInvestigationPathSelectedPair(input: {
  path: StoredInvestigationPath | InvestigationPathModelOutput | null | undefined;
  reason: string;
}): StoredInvestigationPath | InvestigationPathModelOutput | null {
  const path = input.path;
  if (!path) return null;
  const cleared = syncInvestigationPathToCandidate({
    path: {
      current_focus: path.current_focus,
      selected_need_id: null,
      selected_candidate_id: null,
      selection_reason: input.reason,
      deferred_need_ids: [...path.deferred_need_ids],
      not_relevant_need_ids: [...path.not_relevant_need_ids],
      already_sufficient_need_ids: [...path.already_sufficient_need_ids],
      insufficient_evidence_need_ids: [...path.insufficient_evidence_need_ids],
      topic_reassessment_required: path.topic_reassessment_required,
      next_focus_hints: [...path.next_focus_hints],
      topic_hypothesis: path.topic_hypothesis ?? null,
      topic_reassessment_proposal: path.topic_reassessment_proposal ?? null,
    },
    candidate_id: null,
    need_id: null,
    reason: input.reason,
  });
  if (
    "report_information_needs_version" in path &&
    typeof path.report_information_needs_version === "string"
  ) {
    const stored = path as StoredInvestigationPath;
    return {
      ...cleared,
      report_information_needs_version: stored.report_information_needs_version,
      context_id: stored.context_id,
      context_version: stored.context_version,
      blueprint_version: stored.blueprint_version,
      assessed_at: stored.assessed_at,
    };
  }
  return cleared;
}

export function storeReportNeedAssessment(input: {
  items: ReportNeedAssessmentItem[];
  understanding: UnderstandingState;
  now: string;
}): StoredReportNeedAssessment {
  return {
    report_information_needs_version: REPORT_INFORMATION_NEEDS_VERSION,
    context_id: input.understanding.context_id,
    context_version: input.understanding.context_version,
    blueprint_version: input.understanding.blueprint_version,
    assessed_at: input.now,
    items: input.items,
  };
}

export function storeInvestigationPath(input: {
  path: InvestigationPathModelOutput;
  understanding: UnderstandingState;
  now: string;
}): StoredInvestigationPath {
  return {
    ...input.path,
    report_information_needs_version: REPORT_INFORMATION_NEEDS_VERSION,
    context_id: input.understanding.context_id,
    context_version: input.understanding.context_version,
    blueprint_version: input.understanding.blueprint_version,
    assessed_at: input.now,
  };
}
