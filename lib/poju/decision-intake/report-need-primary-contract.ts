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

export function parseReportNeedAssessment(
  raw: unknown,
  ssotNeedIds: ReadonlySet<string>,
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
    if (anchors.length) item.evidence_anchors = anchors;
    if (status === "conditional" && !item.condition) {
      return { ok: false, reason: `conditional_missing_condition:${need_id}` };
    }
    items.push(item);
  }
  return { ok: true, items };
}

export function parseInvestigationPath(
  raw: unknown,
  input: {
    ssotNeedIds: ReadonlySet<string>;
    legalCandidateIds: ReadonlySet<string>;
    candidateNeedIds: ReadonlyMap<string, readonly string[]>;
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
  return {
    ok: true,
    path: {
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
      topic_reassessment_required: o.topic_reassessment_required === true,
      next_focus_hints: asStringArray(o.next_focus_hints, 8, 120),
    },
  };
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
