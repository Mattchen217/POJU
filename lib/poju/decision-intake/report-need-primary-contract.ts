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
import {
  blueprintAllowsDir,
  directionIdForDir,
  resolveDdrIdsForDir,
} from "@/lib/poju/decision-intake/blueprint";
import type {
  AdaptiveQuestionPlan,
  DecisionBlueprint,
  SessionBudgetSnapshot,
  UnderstandingState,
} from "@/lib/poju/decision-intake/types";
import { dirDefinitionById } from "@/lib/poju/decision-context/catalog/dir-definition-catalog.v1";
import type { PartialAnswerRefinement } from "./light-interview-delivery-readiness";
import { isDirAnsweredForIntake } from "@/lib/poju/decision-intake/intake-answer-coverage";
import type {
  TopicReassessmentProposal,
  ValidatedTopicHypothesis,
} from "./topic-hypothesis";
import { attachTopicHypothesisToPathFields } from "./topic-hypothesis";
import { validateScopeDepthBudget } from "./scope-budget";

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
  served_by_units: string[];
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
  /**
   * Coarse ask surface (source + ask_policy + code applicability).
   * NOT full formal-ask authorization — use formal_selection_eligible.
   */
  user_ask_eligible: boolean;
  /**
   * Structural formal-ask eligibility for this turn's DC/Blueprint
   * (same helper as resolvePrimarySelectedNeed, without model assessment).
   */
  formal_selection_eligible: boolean;
  /** When formal_selection_eligible is false — exact code block reason. */
  formal_selection_block_reason: string | null;
  fact_summary: ProjectedReportNeedFactSummary;
};

/** Shared structural Need eligibility (projection + resolver). */
export type PrimaryNeedSelectionEligibility =
  | { eligible: true; need_id: string }
  | { eligible: false; need_id: string; reason: string };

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

/**
 * Per-Need parse diagnostic when an assessment row is conservatively degraded.
 * Internal only — never user-visible / never RealityFacts (H5-R5-R3-FU5).
 */
export type ReportNeedAssessmentParseDiagnostic = {
  need_id: string;
  reason: string;
};

export type InvestigationPathModelOutput = {
  current_focus: string;
  /** Primary-owned Need selection (exact SSOT need_id). */
  selected_need_id: string | null;
  /**
   * Primary-owned formal question text. Non-null iff selected_need_id is set.
   * Code must deliver this verbatim — never rewrite via generateQuestionText.
   */
  formal_question: string | null;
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

/** @deprecated H5-R5-R3 — candidate pool selection removed from Primary Path. */
export type InvestigationPathLegacyCandidateFields = {
  selected_candidate_id?: string | null;
};

export type StoredReportNeedAssessment = {
  report_information_needs_version: string;
  context_id: string;
  context_version: number;
  blueprint_version: number;
  assessed_at: string;
  items: ReportNeedAssessmentItem[];
  /**
   * Internal parse diagnostics for localized Need assessment degradations
   * (H5-R5-R3-FU5 / FU5-FU1). Never user-visible; never RealityFacts.
   */
  diagnostics?: ReportNeedAssessmentParseDiagnostic[];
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
    const structural = evaluatePrimaryNeedStructuralEligibility({
      need_id: need.need_id,
      blueprint: input.blueprint,
      dc: input.dc,
    });
    return {
      need_id: need.need_id,
      // served_by_units is the sole unit list (page_segment_units was a duplicate).
      served_by_units: [...need.served_by_units],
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
      formal_selection_eligible: structural.eligible,
      formal_selection_block_reason: structural.eligible
        ? null
        : structural.reason,
      fact_summary: dirStateSummary(input.dc, need.dir_ids),
    } satisfies ProjectedReportNeed;
  });
  return {
    report_information_needs_version: REPORT_INFORMATION_NEEDS_VERSION,
    needs,
  };
}

/**
 * H5-R5-R3-FU2 — same DIR eligibility as buildIntakeCandidatesFromDc /
 * resolvePrimarySelectedNeed: present in DC, not deprecated, not known/n_a,
 * and not already answered for intake (incl. unknown/declined coverage +
 * P0 user_estimate depth exception via isDirAnsweredForIntake).
 */
function dcDirStillOpenForInvestigation(
  dc: DecisionContext | null | undefined,
  dirId: string,
): { ok: true } | { ok: false; reason: string } {
  if (!dc) {
    return { ok: false, reason: `dir_missing_from_dc:${dirId}` };
  }
  const dcDir = dc.dirs.find((d) => d.dir_id === dirId);
  if (!dcDir) {
    return { ok: false, reason: `dir_missing_from_dc:${dirId}` };
  }
  if (dcDir.id_lifecycle === "deprecated") {
    return { ok: false, reason: `dir_deprecated:${dirId}` };
  }
  if (dcDir.current_state === "known" || dcDir.current_state === "n_a") {
    return {
      ok: false,
      reason: `dir_already_resolved:${dirId}:${dcDir.current_state}`,
    };
  }
  if (isDirAnsweredForIntake(dc, dcDir)) {
    return { ok: false, reason: `dir_answered_for_intake:${dirId}` };
  }
  return { ok: true };
}

/**
 * Force-ask when code-confirmed blocking investigation obligation remains
 * (or open conflict). H5-R5-R3: no longer intersects a pre-ranked legal
 * candidate pool — Blueprint-eligible open dirs / askable SSOT Needs count.
 *
 * `legal_candidate_dir_ids` semantics (H5-R5-R3-FU1):
 * - `undefined` / omitted — Primary path: Blueprint + DC only (no pool).
 * - explicit `Set` (including empty) — legacy Understanding path: intersect
 *   with that pool; empty Set means no dir can form must_ask.
 *
 * H5-R5-R3-FU2: Primary no-pool mode also excludes missing / deprecated /
 * known|n_a / intake-answered DIRs (same eligibility as the Need resolver).
 */
export function computeMustAsk(input: {
  can_ask: boolean;
  understanding: UnderstandingState;
  unresolved_conflict: boolean;
  /** Legacy Understanding-path pool. Omit for Primary. Empty Set = no must_ask from dirs. */
  legal_candidate_dir_ids?: ReadonlySet<string>;
  blueprint?: DecisionBlueprint | null;
  dc?: DecisionContext | null;
}): boolean {
  if (!input.can_ask) return false;
  if (input.unresolved_conflict) return true;
  const blocking = input.understanding.need_to_understand.items.filter(
    (n) => n.kind === "dir_based" && n.must_continue === true,
  );
  const pool = input.legal_candidate_dir_ids;
  for (const n of blocking) {
    if (n.kind !== "dir_based") continue;
    const dirId = n.dir_id?.trim();
    if (!dirId) continue;
    // Explicit pool (incl. empty): only dirs in the set count. Empty → none.
    if (pool !== undefined && !pool.has(dirId)) continue;
    if (input.blueprint && !input.blueprint.dir_ids.includes(dirId)) continue;
    if (pool === undefined) {
      // Primary no-pool: inherit intake eligibility (missing/deprecated/answered).
      if (!dcDirStillOpenForInvestigation(input.dc, dirId).ok) continue;
    } else {
      // Legacy Understanding pool path: only skip known/n_a when DC is present.
      const state = input.dc?.dirs.find((d) => d.dir_id === dirId)?.current_state;
      if (state === "known" || state === "n_a") continue;
    }
    return true;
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

/** Max evidence anchor count for already_sufficient (strict; no silent truncate). */
export const REPORT_NEED_EVIDENCE_ANCHOR_MAX_ITEMS = 12;
/** Max evidence anchor string length (strict; no silent truncate). */
export const REPORT_NEED_EVIDENCE_ANCHOR_MAX_LEN = 80;

/**
 * Strict structural parse of the raw already_sufficient anchor field.
 * Does **not** filter, trim, or truncate members — any malformed member fails.
 */
export function parseStrictAlreadySufficientAnchorList(
  rawAnchors: unknown,
): { ok: true; anchors: string[] } | { ok: false; reason: string } {
  if (rawAnchors == null) {
    return { ok: false, reason: "already_sufficient_missing_evidence" };
  }
  if (!Array.isArray(rawAnchors)) {
    return { ok: false, reason: "already_sufficient_anchors_not_array" };
  }
  if (rawAnchors.length === 0) {
    return { ok: false, reason: "already_sufficient_missing_evidence" };
  }
  if (rawAnchors.length > REPORT_NEED_EVIDENCE_ANCHOR_MAX_ITEMS) {
    return { ok: false, reason: "already_sufficient_anchors_too_many" };
  }
  const anchors: string[] = [];
  for (let i = 0; i < rawAnchors.length; i += 1) {
    const item = rawAnchors[i];
    if (typeof item !== "string") {
      return { ok: false, reason: `already_sufficient_anchor_not_string:${i}` };
    }
    if (item.length === 0) {
      return { ok: false, reason: `already_sufficient_anchor_empty:${i}` };
    }
    if (item.length > REPORT_NEED_EVIDENCE_ANCHOR_MAX_LEN) {
      return { ok: false, reason: `already_sufficient_anchor_too_long:${i}` };
    }
    // Reject surrounding whitespace / trim-altering strings — no silent trim.
    if (item.trim() !== item) {
      return {
        ok: false,
        reason: `already_sufficient_anchor_invalid_string:${i}`,
      };
    }
    anchors.push(item);
  }
  return { ok: true, anchors };
}

/**
 * Validate already_sufficient anchors against current DC facts + need DIRs.
 * Does not mutate RealityFacts. Callers must pass a strictly-parsed list.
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

function degradeAssessmentToInsufficientEvidence(input: {
  need_id: string;
  rationale: string;
  reason: string;
  diagnostics: ReportNeedAssessmentParseDiagnostic[];
}): ReportNeedAssessmentItem {
  input.diagnostics.push({ need_id: input.need_id, reason: input.reason });
  return {
    need_id: input.need_id,
    status: "insufficient_evidence",
    rationale: input.rationale,
  };
}

/**
 * Parse Primary `report_need_assessment`.
 *
 * Top-level / SSOT-boundary / unidentifiable-row failures stay fail-closed:
 * - not an array
 * - malformed row (non-object / missing / empty / non-string need_id)
 * - need_id not in SSOT
 *
 * Item-level faults for a recognizable SSOT Need are localized (FU5):
 * invalid already_sufficient evidence (strict raw list), illegal status,
 * always-override ban, missing conditional condition, and duplicates.
 * Invalid already_sufficient never remains `already_sufficient`.
 */
export function parseReportNeedAssessment(
  raw: unknown,
  ssotNeedIds: ReadonlySet<string>,
  evidence?: EvidenceAnchorContext,
):
  | {
      ok: true;
      items: ReportNeedAssessmentItem[];
      diagnostics: ReportNeedAssessmentParseDiagnostic[];
    }
  | { ok: false; reason: string } {
  if (raw == null) {
    return { ok: true, items: [], diagnostics: [] };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, reason: "report_need_assessment_not_array" };
  }
  const seen = new Set<string>();
  const items: ReportNeedAssessmentItem[] = [];
  const diagnostics: ReportNeedAssessmentParseDiagnostic[] = [];
  for (const row of raw) {
    if (row == null || typeof row !== "object" || Array.isArray(row)) {
      return { ok: false, reason: "report_need_assessment_malformed_row" };
    }
    const o = row as Record<string, unknown>;
    if (!("need_id" in o) || o.need_id == null) {
      return { ok: false, reason: "report_need_assessment_missing_need_id" };
    }
    if (typeof o.need_id !== "string") {
      return { ok: false, reason: "report_need_assessment_need_id_not_string" };
    }
    const need_id = o.need_id.trim();
    if (!need_id) {
      return { ok: false, reason: "report_need_assessment_empty_need_id" };
    }
    if (need_id.length > 120) {
      return { ok: false, reason: "report_need_assessment_need_id_too_long" };
    }
    if (!ssotNeedIds.has(need_id)) {
      return { ok: false, reason: `illegal_need_id:${need_id}` };
    }
    const rationale =
      asString(o.rationale, 400) || asString(o.reason, 400);

    if (seen.has(need_id)) {
      // Neither the first nor later duplicate row may stay authoritative.
      const priorIdx = items.findIndex((i) => i.need_id === need_id);
      if (priorIdx >= 0) items.splice(priorIdx, 1);
      items.push(
        degradeAssessmentToInsufficientEvidence({
          need_id,
          rationale: rationale || "duplicate_need_assessment",
          reason: `duplicate_need_assessment:${need_id}`,
          diagnostics,
        }),
      );
      continue;
    }

    const statusRaw = asString(o.status, 40);
    if (
      !REPORT_NEED_ASSESSMENT_STATUSES.includes(
        statusRaw as ReportNeedAssessmentStatus,
      )
    ) {
      seen.add(need_id);
      items.push(
        degradeAssessmentToInsufficientEvidence({
          need_id,
          rationale,
          reason: `illegal_assessment_status:${need_id}`,
          diagnostics,
        }),
      );
      continue;
    }
    const status = statusRaw as ReportNeedAssessmentStatus;
    const need = reportInformationNeedById(need_id);
    if (need?.applicability === "always" && status === "not_relevant") {
      seen.add(need_id);
      items.push(
        degradeAssessmentToInsufficientEvidence({
          need_id,
          rationale,
          reason: `cannot_override_always:${need_id}`,
          diagnostics,
        }),
      );
      continue;
    }

    seen.add(need_id);
    const condition = asString(o.condition, 240);

    if (status === "conditional" && !condition) {
      items.push(
        degradeAssessmentToInsufficientEvidence({
          need_id,
          rationale,
          reason: `conditional_missing_condition:${need_id}`,
          diagnostics,
        }),
      );
      continue;
    }

    if (status === "already_sufficient") {
      if (!need) {
        items.push(
          degradeAssessmentToInsufficientEvidence({
            need_id,
            rationale,
            reason: `already_sufficient_unknown_need:${need_id}`,
            diagnostics,
          }),
        );
        continue;
      }
      // Nullish alias: evidence_anchors ?? evidence_fact_ids (FU5-FU2).
      // null/undefined primary falls back; non-null malformed primary does not.
      const rawAnchorField = o.evidence_anchors ?? o.evidence_fact_ids;
      const strictList = parseStrictAlreadySufficientAnchorList(rawAnchorField);
      if (!strictList.ok) {
        items.push(
          degradeAssessmentToInsufficientEvidence({
            need_id,
            rationale,
            reason: `${strictList.reason}:${need_id}`,
            diagnostics,
          }),
        );
        continue;
      }
      const ev = evidence ?? { fact_dir_ids: new Map() };
      const validated = validateAlreadySufficientAnchors({
        need,
        anchors: strictList.anchors,
        evidence: ev,
      });
      if (!validated.ok) {
        items.push(
          degradeAssessmentToInsufficientEvidence({
            need_id,
            rationale,
            reason: `${validated.reason}:${need_id}`,
            diagnostics,
          }),
        );
        continue;
      }
      const item: ReportNeedAssessmentItem = {
        need_id,
        status,
        rationale,
        evidence_anchors: validated.anchors,
      };
      if (condition) item.condition = condition;
      items.push(item);
      continue;
    }

    const item: ReportNeedAssessmentItem = {
      need_id,
      status,
      rationale,
    };
    if (condition) item.condition = condition;
    const optionalAnchors = asStringArray(
      o.evidence_anchors ?? o.evidence_fact_ids,
      REPORT_NEED_EVIDENCE_ANCHOR_MAX_ITEMS,
      REPORT_NEED_EVIDENCE_ANCHOR_MAX_LEN,
    );
    if (optionalAnchors.length) {
      // Non-sufficient statuses may carry optional anchors without hard validation.
      item.evidence_anchors = optionalAnchors;
    }
    items.push(item);
  }
  return { ok: true, items, diagnostics };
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

/**
 * Structural checks only — no semantic / keyword / DIR.need stem matching.
 * H5-R5-R3-FU1: surrounding whitespace is rejected (not silently trimmed) so
 * authorized formal_question stays byte-stable through parse → plan → send → ASR.
 */
export function validatePrimaryFormalQuestionStructure(
  text: string | null | undefined,
): { ok: true; text: string } | { ok: false; reason: string } {
  if (typeof text !== "string") {
    return { ok: false, reason: "formal_question_not_string" };
  }
  if (!text) {
    return { ok: false, reason: "formal_question_empty" };
  }
  if (text !== text.trim()) {
    return { ok: false, reason: "formal_question_has_surrounding_whitespace" };
  }
  if (text.length > 500) {
    return { ok: false, reason: "formal_question_too_long" };
  }
  // Reject obvious internal identifiers leaking into user-facing ask.
  if (
    /\b(?:DIR|DDR|DIRN)-[A-Z0-9-]+\b/.test(text) ||
    /\bneed:[a-z0-9:_-]+\b/i.test(text) ||
    /\bcq_(?:dir|need|fallback)_/i.test(text)
  ) {
    return { ok: false, reason: "formal_question_contains_internal_ids" };
  }
  return { ok: true, text };
}

export function emptyInvestigationPath(): InvestigationPathModelOutput {
  return {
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
    topic_hypothesis: null,
    topic_reassessment_proposal: null,
  };
}

export function parseInvestigationPath(
  raw: unknown,
  input: {
    ssotNeedIds: ReadonlySet<string>;
    assessment?: readonly ReportNeedAssessmentItem[];
    blueprint?: DecisionBlueprint | null;
    /** When false, selected_need_id + formal_question must both be null. */
    can_ask?: boolean;
    /**
     * @deprecated H5-R5-R3 — ignored. Kept so call sites compile during migration.
     */
    legalCandidateIds?: ReadonlySet<string>;
    /**
     * @deprecated H5-R5-R3 — ignored.
     */
    candidateNeedIds?: ReadonlyMap<string, readonly string[]>;
  },
):
  | { ok: true; path: InvestigationPathModelOutput }
  | { ok: false; reason: string } {
  if (raw == null || typeof raw !== "object") {
    return { ok: true, path: emptyInvestigationPath() };
  }
  const o = raw as Record<string, unknown>;
  const selected_need_id = asString(o.selected_need_id, 120) || null;
  // Legacy field: never authorize from selected_candidate_id.
  const legacyCandidate = asString(o.selected_candidate_id, 120) || null;
  let formal_question: string | null = null;
  if ("formal_question" in o) {
    if (o.formal_question == null) {
      formal_question = null;
    } else if (typeof o.formal_question === "string") {
      formal_question = o.formal_question;
    } else {
      return { ok: false, reason: "formal_question_not_string" };
    }
  } else if (legacyCandidate && typeof o.selection_reason === "string") {
    // No formal_question key and legacy candidate present without question → fail.
    // Prefer explicit formal_question; transitional hooks may still send prefs
    // elsewhere — Path itself must not invent wording from candidate ids.
  }

  if (selected_need_id && !input.ssotNeedIds.has(selected_need_id)) {
    return { ok: false, reason: `illegal_selected_need_id:${selected_need_id}` };
  }
  if (selected_need_id && !formal_question?.trim()) {
    return { ok: false, reason: "selected_need_without_formal_question" };
  }
  if (!selected_need_id && formal_question?.trim()) {
    return { ok: false, reason: "formal_question_without_selected_need" };
  }
  if (input.can_ask === false && (selected_need_id || formal_question?.trim())) {
    return { ok: false, reason: "formal_ask_when_can_ask_false" };
  }

  if (selected_need_id && formal_question != null) {
    const q = validatePrimaryFormalQuestionStructure(formal_question);
    if (!q.ok) return { ok: false, reason: q.reason };
    formal_question = q.text;
  } else {
    formal_question = null;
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
    formal_question,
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
 * H5-R5-R3 — ordinary formal-ask authorization from Primary Need selection.
 * Code Gate must NOT pick a Need when Primary did not. Dedicated conflict /
 * pending / intake-control plans bypass this helper.
 */
export function decideOrdinaryFormalAskAuthorization(input: {
  selected_need_id: string | null | undefined;
  formal_question: string | null | undefined;
  must_ask: boolean;
  assessment: readonly ReportNeedAssessmentItem[];
  blueprint?: DecisionBlueprint | null;
  dc?: DecisionContext | null;
  /** @deprecated Ignored — Code Gate fallback removed for ordinary asks. */
  selected_candidate_id?: string | null | undefined;
  /** @deprecated Ignored. */
  code_gate_candidate_id?: string | null | undefined;
  /** @deprecated Ignored. */
  legal_candidates?: ReadonlyArray<FormalAskLegalCandidate>;
}):
  | {
      authorize: true;
      source: "primary_selected";
      need_id: string;
      formal_question: string;
      selection_reason: string;
      /** Post-choice internal plan id only — not a Primary-selectable pool id. */
      candidate_id: string;
    }
  | {
      authorize: false;
      reason: string;
      need_id: null;
      formal_question: null;
      candidate_id: null;
    } {
  const needId = input.selected_need_id?.trim() || null;
  const questionRaw = input.formal_question;
  if (needId) {
    const q = validatePrimaryFormalQuestionStructure(questionRaw);
    if (!q.ok) {
      return {
        authorize: false,
        reason: q.reason,
        need_id: null,
        formal_question: null,
        candidate_id: null,
      };
    }
    if (
      !needEligibleForImmediateAsk({
        need_id: needId,
        assessment: input.assessment,
        blueprint: input.blueprint,
      })
    ) {
      return {
        authorize: false,
        reason: "selected_need_not_ask_eligible",
        need_id: null,
        formal_question: null,
        candidate_id: null,
      };
    }
    return {
      authorize: true,
      source: "primary_selected",
      need_id: needId,
      formal_question: q.text,
      selection_reason: "primary_selected_need",
      candidate_id: primaryNeedInternalCandidateId(needId),
    };
  }
  if (input.must_ask) {
    return {
      authorize: false,
      reason: "must_ask_without_primary_selection",
      need_id: null,
      formal_question: null,
      candidate_id: null,
    };
  }
  return {
    authorize: false,
    reason: "no_primary_selection_and_must_ask_false",
    need_id: null,
    formal_question: null,
    candidate_id: null,
  };
}

/** Deterministic post-choice plan id derived from Need (never a selection pool). */
export function primaryNeedInternalCandidateId(needId: string): string {
  const sanitized = needId.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 80);
  return `cq_need_${sanitized}`;
}

/** Sync Path to Primary-authorized Need + formal question (or clear). */
export function syncInvestigationPathToNeed(input: {
  path: InvestigationPathModelOutput;
  need_id: string | null;
  formal_question: string | null;
  reason: string;
}): InvestigationPathModelOutput {
  // Do not trim formal_question — structure validation already rejected
  // surrounding whitespace; keep the authorized string byte-stable.
  if (!input.need_id || input.formal_question == null || input.formal_question === "") {
    return {
      ...input.path,
      selected_need_id: null,
      formal_question: null,
      selection_reason: input.reason,
    };
  }
  return {
    ...input.path,
    selected_need_id: input.need_id,
    formal_question: input.formal_question,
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
 * @deprecated H5-R5-R3 — use syncInvestigationPathToNeed. Adapts old candidate
 * sync call sites without reintroducing pool authority.
 */
export function syncInvestigationPathToCandidate(input: {
  path: InvestigationPathModelOutput;
  candidate_id: string | null;
  need_id: string | null;
  reason: string;
  formal_question?: string | null;
}): InvestigationPathModelOutput {
  return syncInvestigationPathToNeed({
    path: input.path,
    need_id: input.need_id,
    formal_question:
      input.need_id &&
      typeof input.formal_question === "string" &&
      input.formal_question.length > 0
        ? input.formal_question
        : input.need_id
          ? input.path.formal_question
          : null,
    reason: input.reason,
  });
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
  const cleared = syncInvestigationPathToNeed({
    path: {
      current_focus: path.current_focus,
      selected_need_id: null,
      formal_question: null,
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
    need_id: null,
    formal_question: null,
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

export type PrimarySelectedNeedResolution =
  | {
      ok: true;
      need: ReportInformationNeed;
      need_id: string;
      dir_ids: string[];
      ddr_ids: string[];
      fact_role_codes: string[];
      direction_id: string;
      gate_class: "P0" | "P1" | "P2";
      internal_candidate_id: string;
    }
  | { ok: false; reason: string };

type StructuralNeedAssociations = {
  need: ReportInformationNeed;
  dir_ids: string[];
  ddr_ids: string[];
  fact_role_codes: string[];
  direction_id: string;
  gate_class: "P0" | "P1" | "P2";
};

/**
 * Structural formal-ask eligibility shared by Primary USER projection and
 * resolvePrimarySelectedNeed. Does NOT consult model assessment status —
 * Primary still decides relevant_now / later; server re-checks assessment
 * separately at authorization time.
 */
export function evaluatePrimaryNeedStructuralEligibility(input: {
  refinement?: PartialAnswerRefinement;
  need_id: string;
  blueprint: DecisionBlueprint | null | undefined;
  dc: DecisionContext | null | undefined;
}): PrimaryNeedSelectionEligibility {
  const needId = input.need_id.trim();
  if (!needId) {
    return { eligible: false, need_id: "", reason: "missing_selected_need_id" };
  }
  const built = buildStructuralNeedAssociations({
    need_id: needId,
    refinement: input.refinement,
    blueprint: input.blueprint,
    dc: input.dc,
  });
  if (!built.ok) {
    return { eligible: false, need_id: needId, reason: built.reason };
  }
  return { eligible: true, need_id: needId };
}

function buildStructuralNeedAssociations(input: {
  refinement?: PartialAnswerRefinement;
  need_id: string;
  blueprint: DecisionBlueprint | null | undefined;
  dc: DecisionContext | null | undefined;
}):
  | { ok: true; value: StructuralNeedAssociations }
  | { ok: false; reason: string } {
  const needId = input.need_id.trim();
  const need = reportInformationNeedById(needId);
  if (!need) {
    return { ok: false, reason: `need_not_in_ssot:${needId}` };
  }
  if (need.source_kind !== "decision_context") {
    return { ok: false, reason: `need_source_kind_not_askable:${need.source_kind}` };
  }
  if (need.ask_policy !== "ask_if_material") {
    return { ok: false, reason: `need_ask_policy_blocks:${need.ask_policy}` };
  }
  if (need.applicability === "system_derived") {
    return { ok: false, reason: "need_system_derived_not_user_askable" };
  }
  if (codeApplicabilityActive(need, input.blueprint) === false) {
    return { ok: false, reason: "need_code_applicability_inactive" };
  }
  if (!input.blueprint) {
    return { ok: false, reason: "missing_blueprint" };
  }
  if (!need.dir_ids.length) {
    return { ok: false, reason: "need_missing_dir_ids" };
  }
  if (!input.dc) {
    return { ok: false, reason: "missing_decision_context" };
  }

  const dir_ids: string[] = [];
  const ddr_ids: string[] = [];
  const fact_role_codes: string[] = [];
  const ddrSeen = new Set<string>();
  const roleSeen = new Set<string>();

  for (const dirId of need.dir_ids) {
    if (!blueprintAllowsDir(input.blueprint, dirId)) {
      return { ok: false, reason: `dir_out_of_blueprint:${dirId}` };
    }
    const eligibility = dcDirStillOpenForInvestigation(input.dc, dirId);
    if (!eligibility.ok) {
      // Only role coverage is defeasible. Keep all lifecycle, scope,
      // association, assessment, version and depth checks on the live DC.
      const detail = input.refinement;
      if (eligibility.reason !== "dir_answered_for_intake:" + dirId ||
          detail?.dc !== input.dc || detail.need !== needId || detail.dir !== dirId ||
          !need.fact_role_refs?.some(r => r.dir_id === dirId &&
            detail.role === "v1/dir/" + dirId + "/role/" + r.fact_role)) {
        return { ok: false, reason: eligibility.reason };
      }
    }
    const resolvedDdr = resolveDdrIdsForDir(dirId, input.blueprint);
    if (!resolvedDdr.length || resolvedDdr.some((id) => id.startsWith("DDR_FOR_"))) {
      return { ok: false, reason: `ddr_mapping_invalid:${dirId}` };
    }
    for (const ddrId of resolvedDdr) {
      if (!ddrSeen.has(ddrId)) {
        ddrSeen.add(ddrId);
        ddr_ids.push(ddrId);
      }
    }
    dir_ids.push(dirId);
  }

  const refs = need.fact_role_refs;
  if (!refs.length) {
    return { ok: false, reason: "need_missing_fact_role_refs" };
  }
  for (const ref of refs) {
    if (!need.dir_ids.includes(ref.dir_id)) {
      return {
        ok: false,
        reason: `fact_role_dir_not_in_need:${ref.dir_id}/${ref.fact_role}`,
      };
    }
    if (!blueprintAllowsDir(input.blueprint, ref.dir_id)) {
      return {
        ok: false,
        reason: `fact_role_dir_out_of_blueprint:${ref.dir_id}`,
      };
    }
    const def = dirDefinitionById(ref.dir_id);
    if (!def?.required_fact_roles.includes(ref.fact_role)) {
      return {
        ok: false,
        reason: `fact_role_not_in_catalog:${ref.dir_id}/${ref.fact_role}`,
      };
    }
    const code = `v1/dir/${ref.dir_id}/role/${ref.fact_role}`;
    if (!roleSeen.has(code)) {
      roleSeen.add(code);
      fact_role_codes.push(code);
    }
  }

  for (const ddrId of need.related_ddr_ids) {
    if (ddrId.startsWith("DDR_FOR_")) {
      return { ok: false, reason: `ddr_placeholder:${ddrId}` };
    }
    if (!ddrSeen.has(ddrId)) {
      const stillValid = dir_ids.some((dirId) =>
        resolveDdrIdsForDir(dirId, null).includes(ddrId),
      );
      if (!stillValid) {
        return { ok: false, reason: `related_ddr_unresolved:${ddrId}` };
      }
      return { ok: false, reason: `related_ddr_out_of_blueprint:${ddrId}` };
    }
  }

  const primaryDir = dir_ids[0]!;
  const direction_id = directionIdForDir(input.blueprint, primaryDir);
  const gate_class: "P0" | "P1" | "P2" =
    need.necessity === "required" || need.decision_materiality === "decision_critical"
      ? "P0"
      : need.decision_materiality === "ranking_relevant"
        ? "P1"
        : "P2";

  return {
    ok: true,
    value: {
      need,
      dir_ids,
      ddr_ids,
      fact_role_codes,
      direction_id,
      gate_class,
    },
  };
}

/**
 * H5-R5-R3 — authorize the exact Primary-selected Need from SSOT + Catalog.
 * Never remaps to another Need. Never drops required associations without
 * SSOT basis. Never consults ranked / legal candidate pools.
 *
 * Uses evaluatePrimaryNeedStructuralEligibility / buildStructuralNeedAssociations
 * for DC·Blueprint·DIR·DDR·FactRole checks, then model assessment status.
 */
export function resolvePrimarySelectedNeed(input: {
  refinement?: PartialAnswerRefinement;
  selected_need_id: string | null | undefined;
  assessment: readonly ReportNeedAssessmentItem[];
  blueprint: DecisionBlueprint | null | undefined;
  dc: DecisionContext | null | undefined;
  context_id?: string | null;
  context_version?: number | null;
  blueprint_version?: number | null;
  report_information_needs_version?: string | null;
}): PrimarySelectedNeedResolution {
  const needId = input.selected_need_id?.trim() || "";
  if (!needId) {
    return { ok: false, reason: "missing_selected_need_id" };
  }
  if (
    input.report_information_needs_version != null &&
    input.report_information_needs_version !== "" &&
    input.report_information_needs_version !== REPORT_INFORMATION_NEEDS_VERSION
  ) {
    return {
      ok: false,
      reason: `report_needs_version_mismatch:${input.report_information_needs_version}`,
    };
  }
  if (
    input.blueprint &&
    input.blueprint_version != null &&
    input.blueprint.blueprint_version !== input.blueprint_version
  ) {
    return {
      ok: false,
      reason: `blueprint_version_mismatch:${input.blueprint_version}`,
    };
  }
  if (
    input.dc &&
    input.context_id != null &&
    input.context_id !== "" &&
    input.dc.context_id !== input.context_id
  ) {
    return {
      ok: false,
      reason: `context_id_mismatch:${input.context_id}`,
    };
  }
  if (
    input.dc &&
    input.context_version != null &&
    input.dc.version !== input.context_version
  ) {
    return {
      ok: false,
      reason: `context_version_mismatch:${input.context_version}`,
    };
  }

  // Structural first (SSOT / DC / Blueprint / DIR / DDR / FactRole) so exact
  // code reasons are not masked by the assessment gate.
  const built = buildStructuralNeedAssociations({
    need_id: needId,
    refinement: input.refinement,
    blueprint: input.blueprint,
    dc: input.dc,
  });
  if (!built.ok) {
    return { ok: false, reason: built.reason };
  }

  // Assessment gate (Primary relevance) — separate from structural eligibility.
  if (
    !needEligibleForImmediateAsk({
      need_id: needId,
      assessment: input.assessment,
      blueprint: input.blueprint,
    })
  ) {
    return { ok: false, reason: "selected_need_not_ask_eligible" };
  }

  return {
    ok: true,
    need: built.value.need,
    need_id: needId,
    dir_ids: built.value.dir_ids,
    ddr_ids: built.value.ddr_ids,
    fact_role_codes: built.value.fact_role_codes,
    direction_id: built.value.direction_id,
    gate_class: built.value.gate_class,
    internal_candidate_id: primaryNeedInternalCandidateId(needId),
  };
}

/**
 * Build AdaptiveQuestionPlan AFTER Primary selected a Need. Stamps
 * formal_question verbatim. Does not call generateQuestionText or ranking.
 */
export function buildAdaptiveQuestionPlanFromPrimaryNeed(input: {
  resolved: Extract<PrimarySelectedNeedResolution, { ok: true }>;
  formal_question: string;
  selection_reason: string;
  blueprint: DecisionBlueprint;
  dc: DecisionContext;
  budget: SessionBudgetSnapshot;
  now: string;
  scoring_path?: string;
  __test_force_validation_reject?: string;
}): { plan: AdaptiveQuestionPlan; validation: ReturnType<typeof validateScopeDepthBudget> } {
  const q = validatePrimaryFormalQuestionStructure(input.formal_question);
  if (!q.ok) {
    const shell: AdaptiveQuestionPlan = {
      plan_id: `qp_blocked_${input.resolved.internal_candidate_id}_${input.now}`.slice(
        0,
        120,
      ),
      candidate_id: input.resolved.internal_candidate_id,
      direction_id: input.resolved.direction_id,
      ddr_ids: [...input.resolved.ddr_ids],
      dir_ids: [...input.resolved.dir_ids],
      fact_role_codes: [...input.resolved.fact_role_codes],
      missing_info: "primary_formal_question_invalid",
      decision_value: "supporting",
      ask_now_reason: q.reason,
      expected_info: input.resolved.need_id,
      depth: 1,
      budget_cost: 1,
      remaining_hard_budget: input.budget.remaining_hard_budget,
      gate_class: input.resolved.gate_class,
      scope_boundary: "blocked",
      rationale: q.reason,
      question_text: "",
      built_at: input.now,
      scoring_path:
        input.scoring_path ??
        "primary_selected_need→buildAdaptiveQuestionPlanFromPrimaryNeed",
      collection_mode: "ordinary",
      question_shape: "single",
      need_ids: [input.resolved.need_id],
    };
    return {
      plan: shell,
      validation: {
        ok: false,
        reason_code: q.reason,
        detail: "primary formal_question failed structural validation",
      },
    };
  }

  const primaryDir = input.resolved.dir_ids[0] ?? "";
  const direction = input.blueprint.directions.find(
    (d) => d.direction_id === input.resolved.direction_id,
  );
  const depth = (input.budget.depth_by_dir[primaryDir] ?? 0) + 1;
  const expected =
    input.dc.dirs.find((d) => d.dir_id === primaryDir)?.need ??
    input.resolved.need.description_zh.slice(0, 80);

  const plan: AdaptiveQuestionPlan = {
    plan_id: `qp_${input.resolved.internal_candidate_id}_${input.now}`.slice(0, 120),
    candidate_id: input.resolved.internal_candidate_id,
    direction_id: input.resolved.direction_id,
    ddr_ids: [...input.resolved.ddr_ids],
    dir_ids: [...input.resolved.dir_ids],
    fact_role_codes: [...input.resolved.fact_role_codes],
    missing_info: "primary_selected_need",
    decision_value:
      input.resolved.gate_class === "P0"
        ? "decision_critical"
        : input.resolved.gate_class === "P1"
          ? "may_affect_p5"
          : "supporting",
    ask_now_reason: input.selection_reason || "primary_selected_need",
    expected_info: expected,
    depth,
    budget_cost: 1,
    remaining_hard_budget: input.budget.remaining_hard_budget,
    gate_class: input.resolved.gate_class,
    scope_boundary:
      direction?.scope_boundary ??
      "Only Blueprint DIR/DDR; no model scope expansion",
    rationale: `primary_need:${input.resolved.need_id}`,
    question_text: q.text,
    built_at: input.now,
    scoring_path:
      input.scoring_path ??
      "primary_selected_need→buildAdaptiveQuestionPlanFromPrimaryNeed",
    collection_mode: "ordinary",
    question_shape: "single",
    need_ids: [input.resolved.need_id],
  };

  const validation = validateScopeDepthBudget({
    blueprint: input.blueprint,
    plan,
    budget: input.budget,
  });
  if (input.__test_force_validation_reject?.trim()) {
    return {
      plan,
      validation: {
        ok: false,
        reason_code: input.__test_force_validation_reject.trim(),
        detail: "test_only_forced_after_real_validateScopeDepthBudget",
      },
    };
  }
  return { plan, validation };
}

export function storeReportNeedAssessment(input: {
  items: ReportNeedAssessmentItem[];
  understanding: UnderstandingState;
  now: string;
  diagnostics?: readonly ReportNeedAssessmentParseDiagnostic[];
}): StoredReportNeedAssessment {
  const diagnostics =
    input.diagnostics && input.diagnostics.length > 0
      ? input.diagnostics.map((d) => ({
          need_id: d.need_id,
          reason: d.reason,
        }))
      : undefined;
  return {
    report_information_needs_version: REPORT_INFORMATION_NEEDS_VERSION,
    context_id: input.understanding.context_id,
    context_version: input.understanding.context_version,
    blueprint_version: input.understanding.blueprint_version,
    assessed_at: input.now,
    items: input.items,
    ...(diagnostics ? { diagnostics } : {}),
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
