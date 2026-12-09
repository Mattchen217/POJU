/**
 * H3-R2: shared L2 plannable candidate preparation + Catalog fallback INPUT validation.
 *
 * L1 = buildIntakeCandidatesFromDc inventory.
 * L2 = depth / answered / Blueprint / purpose / DDR / budget-restricted plannable set.
 * L3 = Primary INPUT ≤8 projection (built elsewhere from L2 + ranked + plan rules).
 */

import type { DecisionContext } from "@/lib/poju/decision-context/types";
import { buildIntakeCandidatesFromDc } from "@/lib/poju/decision-context/production-intake-ask";
import type { RankablePlanningCandidate } from "@/lib/poju/decision-context/question-plan-cycle";
import { isDirAnsweredForIntake } from "./intake-answer-coverage";
import { candidateHasReportPurpose } from "./investigation-report-map";
import { resolveDdrIdsForDir } from "./blueprint";
import { reportInformationNeedsForDirIds } from "./report-information-needs.v1";
import type {
  AdaptiveQuestionPlan,
  DecisionBlueprint,
  UnderstandingState,
} from "./types";

export type PreparePlannableIntakeCandidatesInput = {
  dc: DecisionContext;
  blueprint: DecisionBlueprint;
  budget: UnderstandingState["budget"];
};

/**
 * Exact current planFromState eligibility rules (stable source order).
 * Single implementation for planner scoring and Primary INPUT backfill.
 */
export function preparePlannableIntakeCandidates(
  input: PreparePlannableIntakeCandidatesInput,
): RankablePlanningCandidate[] {
  const { dc, blueprint, budget } = input;
  const candidates = buildIntakeCandidatesFromDc(dc, blueprint)
    .map((c) => {
      const dirId = c.dir_ids[0];
      const depth = dirId ? (budget.depth_by_dir[dirId] ?? 0) + 1 : c.depth;
      return { ...c, depth, repetition_count: Math.max(0, depth - 1) };
    })
    .filter((c) => {
      if (!c.ddr_ids.length || c.ddr_ids.some((id) => id.startsWith("DDR_FOR_"))) {
        return false;
      }
      if (!candidateHasReportPurpose(c.dir_ids)) return false;
      for (const dirId of c.dir_ids) {
        if (!blueprint.dir_ids.includes(dirId)) return false;
        const dir = dc.dirs.find((d) => d.dir_id === dirId);
        if (dir && isDirAnsweredForIntake(dc, dir)) return false;
      }
      const dirId = c.dir_ids[0];
      if (!dirId) return true;
      const used = budget.depth_by_dir[dirId] ?? 0;
      return used < blueprint.question_budget.depth_per_direction;
    });

  const sufficiencyBlocking = new Set(
    dc.dirs
      .filter(
        (d) => d.id_lifecycle === "active" && d.may_affect_p5_ranking !== false,
      )
      .map((d) => d.dir_id),
  );
  const blockingCandidates = candidates.filter((c) =>
    c.dir_ids.some((dirId) => sufficiencyBlocking.has(dirId)),
  );
  const openBlockingDirs = new Set(
    blockingCandidates.flatMap((c) =>
      c.dir_ids.filter((dirId) => sufficiencyBlocking.has(dirId)),
    ),
  );
  return blockingCandidates.length > 0 &&
    budget.remaining_hard_budget <= openBlockingDirs.size
    ? blockingCandidates
    : candidates;
}

export type CatalogFallbackCanonical = {
  dir_id: string;
  candidate_id: string;
  ddr_ids: string[];
  need_ids: string[];
  fact_role_codes: string[];
  depth: number;
  repetition_count: number;
  budget_cost: number;
  gate_class: "P0" | "P1" | "P2";
  decision_critical: boolean;
  may_affect_p5_ranking: boolean;
  gap_type: "unknown" | "partial" | "conflict" | "declined";
};

function sameStringSet(a: readonly string[], b: readonly string[]): boolean {
  const sa = [...a].map((x) => x.trim()).filter(Boolean).sort();
  const sb = [...b].map((x) => x.trim()).filter(Boolean).sort();
  if (sa.length !== sb.length) return false;
  return sa.every((v, i) => v === sb[i]);
}

/**
 * Shared Catalog-fallback construction against live DC + SSOT (no question text).
 * Mirrors tryCatalogFallbackForOpenBlocking eligibility before plan build.
 */
export function buildCatalogFallbackCanonicalForDir(input: {
  dir_id: string;
  dc: DecisionContext;
  blueprint: DecisionBlueprint;
  budget: UnderstandingState["budget"];
  must_continue_dir_ids: ReadonlySet<string>;
  gap_type?: "unknown" | "partial" | "conflict" | "declined";
  priority?: "P0" | "P1" | "P2";
  may_affect_p5_ranking?: boolean;
}):
  | { ok: true; canonical: CatalogFallbackCanonical }
  | { ok: false; reason: string } {
  const dirId = input.dir_id.trim();
  if (!dirId) return { ok: false, reason: "fallback_empty_dir" };
  if (!input.must_continue_dir_ids.has(dirId)) {
    return { ok: false, reason: `fallback_not_blocking:${dirId}` };
  }
  const dir = input.dc.dirs.find((d) => d.dir_id === dirId);
  if (!dir || dir.id_lifecycle === "deprecated") {
    return { ok: false, reason: `fallback_dir_missing:${dirId}` };
  }
  if (dir.current_state === "known" || dir.current_state === "n_a") {
    return { ok: false, reason: `fallback_dir_resolved:${dirId}` };
  }
  if (!input.blueprint.dir_ids.includes(dirId)) {
    return { ok: false, reason: `fallback_dir_out_of_scope:${dirId}` };
  }
  const ddr_ids = resolveDdrIdsForDir(dirId, input.blueprint);
  if (!ddr_ids.length || ddr_ids.some((id) => id.startsWith("DDR_FOR_"))) {
    return { ok: false, reason: `fallback_missing_ddr:${dirId}` };
  }
  const need_ids = reportInformationNeedsForDirIds([dirId])
    .filter(
      (n) =>
        n.source_kind === "decision_context" && n.ask_policy === "ask_if_material",
    )
    .map((n) => n.need_id);
  if (!need_ids.length) {
    return { ok: false, reason: `fallback_missing_need_ids:${dirId}` };
  }
  const roles = dir.required_fact_roles ?? [];
  if (!roles.length) {
    return { ok: false, reason: `fallback_missing_fact_roles:${dirId}` };
  }
  if (!candidateHasReportPurpose([dirId])) {
    return { ok: false, reason: `fallback_no_report_purpose:${dirId}` };
  }
  const used = input.budget.depth_by_dir[dirId] ?? 0;
  if (used >= input.blueprint.question_budget.depth_per_direction) {
    return { ok: false, reason: `fallback_depth_exhausted:${dirId}` };
  }
  if (input.budget.remaining_hard_budget < 1) {
    return { ok: false, reason: `fallback_budget_exhausted:${dirId}` };
  }

  const depth = used + 1;
  const priority = input.priority ?? "P1";
  const may_affect_p5_ranking =
    input.may_affect_p5_ranking ?? dir.may_affect_p5_ranking !== false;
  return {
    ok: true,
    canonical: {
      dir_id: dirId,
      candidate_id: `cq_fallback_${dirId}`,
      ddr_ids,
      need_ids,
      fact_role_codes: roles.map((r) => `v1/dir/${dir.dir_id}/role/${r}`),
      depth,
      repetition_count: Math.max(0, depth - 1),
      budget_cost: 1,
      gate_class: priority,
      decision_critical: priority === "P0" || may_affect_p5_ranking,
      may_affect_p5_ranking,
      gap_type: input.gap_type ?? "unknown",
    },
  };
}

export function validateCatalogFallbackPlanForInput(input: {
  plan: AdaptiveQuestionPlan;
  dc: DecisionContext;
  blueprint: DecisionBlueprint;
  budget: UnderstandingState["budget"];
  must_continue_dir_ids: ReadonlySet<string>;
}):
  | { ok: true; canonical: CatalogFallbackCanonical }
  | { ok: false; reason: string } {
  const planId = input.plan.candidate_id?.trim() || "";
  if (!planId.startsWith("cq_fallback_")) {
    return { ok: false, reason: "fallback_not_fallback_id" };
  }
  const dirFromId = planId.slice("cq_fallback_".length).trim();
  const dirFromPlan = (input.plan.dir_ids[0] ?? "").trim();
  const dir_id = dirFromPlan || dirFromId;
  if (!dir_id || (dirFromPlan && dirFromId && dirFromPlan !== dirFromId)) {
    return {
      ok: false,
      reason: `fallback_dir_mismatch:${dirFromPlan}|${dirFromId}`,
    };
  }
  const built = buildCatalogFallbackCanonicalForDir({
    dir_id,
    dc: input.dc,
    blueprint: input.blueprint,
    budget: input.budget,
    must_continue_dir_ids: input.must_continue_dir_ids,
    priority: input.plan.gate_class,
    may_affect_p5_ranking:
      input.plan.gate_class === "P0" || input.plan.decision_value === "decision_critical",
  });
  if (!built.ok) return built;
  const c = built.canonical;
  if (planId !== c.candidate_id) {
    return { ok: false, reason: `fallback_id_mismatch:${planId}` };
  }
  if (!sameStringSet(input.plan.dir_ids, [c.dir_id])) {
    return { ok: false, reason: `fallback_plan_dir_stale:${dir_id}` };
  }
  if (!sameStringSet(input.plan.ddr_ids, c.ddr_ids)) {
    return { ok: false, reason: `fallback_plan_ddr_stale:${dir_id}` };
  }
  if (!sameStringSet(input.plan.need_ids ?? [], c.need_ids)) {
    return { ok: false, reason: `fallback_plan_need_stale:${dir_id}` };
  }
  if (!sameStringSet(input.plan.fact_role_codes, c.fact_role_codes)) {
    return { ok: false, reason: `fallback_plan_roles_stale:${dir_id}` };
  }
  return { ok: true, canonical: c };
}

export function isCatalogFallbackCandidateId(candidateId: string): boolean {
  return candidateId.trim().startsWith("cq_fallback_");
}
