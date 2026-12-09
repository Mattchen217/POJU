/**
 * H3-R2: shared L2 plannable candidate preparation + Catalog fallback INPUT validation.
 *
 * L1 = buildIntakeCandidatesFromDc inventory.
 * L2 = depth / answered / Blueprint / purpose / DDR / budget-restricted plannable set.
 * L3 = Primary INPUT ≤8 projection (built elsewhere from L2 + ranked + plan rules).
 */

import type { DecisionContext } from "@/lib/poju/decision-context/types";
import { buildIntakeCandidatesFromDc } from "@/lib/poju/decision-context/production-intake-ask";
import type {
  RankablePlanningCandidate,
  RankedPlanningCandidate,
} from "@/lib/poju/decision-context/question-plan-cycle";
import { isDirAnsweredForIntake } from "./intake-answer-coverage";
import { candidateHasReportPurpose } from "./investigation-report-map";
import { resolveDdrIdsForDir } from "./blueprint";
import { reportInformationNeedsForDirIds } from "./report-information-needs.v1";
import { buildAdaptiveQuestionPlan } from "./question-generation";
import type {
  AdaptiveQuestionPlan,
  DecisionBlueprint,
  NeedItem,
  UnderstandingState,
} from "./types";

export type CatalogFallbackBlockingNeed = Extract<
  NeedItem,
  { kind: "dir_based" }
>;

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

/**
 * Validate a stored cq_fallback_* plan against current blocking Need + DC.
 * Priority / may_affect / gap come from the live Need item — never from the plan.
 */
export function validateCatalogFallbackPlanForInput(input: {
  plan: AdaptiveQuestionPlan;
  dc: DecisionContext;
  blueprint: DecisionBlueprint;
  budget: UnderstandingState["budget"];
  blocking_needs: ReadonlyArray<CatalogFallbackBlockingNeed>;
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
  const liveNeed = input.blocking_needs.find(
    (n) => n.must_continue === true && n.dir_id === dir_id,
  );
  if (!liveNeed) {
    return { ok: false, reason: `fallback_not_blocking:${dir_id}` };
  }
  const mustContinue = new Set(
    input.blocking_needs
      .filter((n) => n.must_continue === true)
      .map((n) => n.dir_id),
  );
  const gap =
    liveNeed.gap_type === "unknown" ||
    liveNeed.gap_type === "partial" ||
    liveNeed.gap_type === "conflict" ||
    liveNeed.gap_type === "declined"
      ? liveNeed.gap_type
      : "unknown";
  const built = buildCatalogFallbackCanonicalForDir({
    dir_id,
    dc: input.dc,
    blueprint: input.blueprint,
    budget: input.budget,
    must_continue_dir_ids: mustContinue,
    gap_type: gap,
    priority: liveNeed.priority,
    may_affect_p5_ranking: liveNeed.may_affect_p5_ranking,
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
  if (input.plan.gate_class !== c.gate_class) {
    return {
      ok: false,
      reason: `fallback_plan_gate_stale:${input.plan.gate_class}|${c.gate_class}`,
    };
  }
  const planCritical = input.plan.decision_value === "decision_critical";
  if (planCritical !== c.decision_critical) {
    return {
      ok: false,
      reason: `fallback_plan_critical_stale:${input.plan.decision_value}`,
    };
  }
  if (input.plan.depth !== c.depth) {
    return {
      ok: false,
      reason: `fallback_plan_depth_stale:${input.plan.depth}|${c.depth}`,
    };
  }
  if (input.plan.budget_cost !== c.budget_cost) {
    return {
      ok: false,
      reason: `fallback_plan_budget_cost_stale:${input.plan.budget_cost}|${c.budget_cost}`,
    };
  }
  return { ok: true, canonical: c };
}

/** Build RankedPlanningCandidate for authorization from current canonical. */
export function rankedCandidateFromCatalogFallbackCanonical(
  canonical: CatalogFallbackCanonical,
): RankedPlanningCandidate {
  return {
    candidate: {
      candidate_id: canonical.candidate_id,
      kind: "dir_based",
      dir_ids: [canonical.dir_id],
      ddr_ids: [...canonical.ddr_ids],
      fact_role_codes: [...canonical.fact_role_codes],
      need_ids: [...canonical.need_ids],
      impact: {
        decision_critical: canonical.decision_critical,
        may_affect_p5_ranking: canonical.may_affect_p5_ranking,
        gate_class: canonical.gate_class,
      },
      depth: canonical.depth,
      repetition_count: canonical.repetition_count,
      budget_cost: canonical.budget_cost,
    },
    score: {
      candidate_id: canonical.candidate_id,
      gap_type: canonical.gap_type,
      unresolved_count: Math.max(1, canonical.fact_role_codes.length),
      role_states: [],
      information_gain_est: 1,
      attributable_fail: false,
    },
    sort_key: `fallback|${canonical.gate_class}|${canonical.dir_id}`,
  };
}

/**
 * Formal ask authorization for cq_fallback_*: current-state validate →
 * canonical RankedPlanningCandidate → buildAdaptiveQuestionPlan.
 * Does not call planNextAskFromCandidates (ordinary cq_dir_* ranked set).
 */
export function authorizeCatalogFallbackAskFromCurrentState(input: {
  plan: AdaptiveQuestionPlan;
  dc: DecisionContext;
  blueprint: DecisionBlueprint;
  budget: UnderstandingState["budget"];
  blocking_needs: ReadonlyArray<CatalogFallbackBlockingNeed>;
  now: string;
  scoring_path: string;
  last_sent_question_text?: string | null;
  /** @internal Test-only force after real validator. */
  __test_force_validation_reject?: string;
}):
  | { ok: true; plan: AdaptiveQuestionPlan; canonical: CatalogFallbackCanonical }
  | { ok: false; reason: string } {
  const validated = validateCatalogFallbackPlanForInput({
    plan: input.plan,
    dc: input.dc,
    blueprint: input.blueprint,
    budget: input.budget,
    blocking_needs: input.blocking_needs,
  });
  if (!validated.ok) {
    return { ok: false, reason: `fallback_stale:${validated.reason}` };
  }
  const selected = rankedCandidateFromCatalogFallbackCanonical(
    validated.canonical,
  );
  const built = buildAdaptiveQuestionPlan({
    dc: input.dc,
    blueprint: input.blueprint,
    selected,
    budget: input.budget,
    now: input.now,
    last_sent_question_text: input.last_sent_question_text ?? null,
    scoring_path: input.scoring_path,
    ...(input.__test_force_validation_reject
      ? {
          __test_force_validation_reject: input.__test_force_validation_reject,
        }
      : {}),
  });
  if (!built.validation.ok) {
    return {
      ok: false,
      reason: `scope_budget_reject:${built.validation.reason_code}`,
    };
  }
  // Preserve code-owned Catalog fallback wording from the validated live plan.
  return {
    ok: true,
    canonical: validated.canonical,
    plan: {
      ...built.plan,
      question_text: input.plan.question_text,
      ask_now_reason: input.plan.ask_now_reason || built.plan.ask_now_reason,
      missing_info: input.plan.missing_info || built.plan.missing_info,
    },
  };
}

export function isCatalogFallbackCandidateId(candidateId: string): boolean {
  return candidateId.trim().startsWith("cq_fallback_");
}
