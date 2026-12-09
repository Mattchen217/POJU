/**
 * Build derived Understanding State from DC + Blueprint (not a second fact DB).
 * M2.4-R1: retain fact IDs/sources; Understood only for known/n_a; Need lists
 * unmet roles; summary updates only on substantial content change.
 */

import { evaluateDecisionSufficiency } from "@/lib/poju/decision-context/stop-criteria";
import type { POJUSessionState } from "@/lib/poju/types";
import {
  directionIdForDir,
  gateClassForDirFromCatalog,
  resolveDdrIdsForDir,
} from "./blueprint";
import {
  ACTIVE_DDR_CATALOG_VERSION,
  loadDdrCatalog,
} from "@/lib/poju/decision-context/catalog";
import { dirIntakeAnswerCoverage } from "./intake-answer-coverage";
import { computeInformationCollectionProgress } from "./information-collection-progress";
import { buildIntakeLayerGateSnapshot } from "./intake-layer-gates";
import { resolveQaPpiProfileHash } from "./personal-profile-context";
import {
  computeReportSectionCoverage,
  isDirBlockingNeedActive,
} from "./report-section-coverage";
import { carryForwardDerivedJudgments } from "./report-need-primary-contract";
import {
  canAskOrdinary,
  ensureComplexityBand,
  migrateSessionBudget,
} from "./budget-ledger";
import {
  classifyDecisionIntakeComplexity,
  complexitySignalsFromDecisionMaterials,
  reportInformationNeedById,
} from "./report-information-needs.v1";
import type {
  AdaptiveQuestionPlan,
  DecisionBlueprint,
  NeedItem,
  PersonalPatternInsightBlock,
  SessionBudgetSnapshot,
  UnderstandingState,
  UnderstoodItem,
} from "./types";

function complexitySignalsFromSession(
  session: POJUSessionState,
  blueprint: DecisionBlueprint,
): Parameters<typeof classifyDecisionIntakeComplexity>[0] {
  return complexitySignalsFromDecisionMaterials({
    dc: session.decision_context,
    page_07_emit: blueprint.page_07_emit === true,
  });
}

export function defaultBudget(
  session: POJUSessionState,
  blueprint: DecisionBlueprint,
): SessionBudgetSnapshot {
  const prev = session.decision_understanding?.budget;
  const soft = blueprint.question_budget.soft;
  const hard = blueprint.question_budget.hard;
  const session_asked_count = prev?.session_asked_count ?? 0;
  const seed: SessionBudgetSnapshot = {
    soft_budget_limit: soft,
    hard_budget_limit: hard,
    session_asked_count,
    review_cycle: prev?.review_cycle ?? 1,
    cycle_base_asked: prev?.cycle_base_asked ?? 0,
    remaining_hard_budget: Math.max(0, hard - session_asked_count),
    depth_by_dir: { ...(prev?.depth_by_dir ?? {}) },
    ...(prev?.ineffective_plan_ids?.length
      ? { ineffective_plan_ids: [...prev.ineffective_plan_ids] }
      : {}),
    ...(prev?.core_effective_answer_rounds != null
      ? { core_effective_answer_rounds: prev.core_effective_answer_rounds }
      : {}),
    ...(prev?.clarification_rounds != null
      ? { clarification_rounds: prev.clarification_rounds }
      : {}),
    ...(prev?.complexity_band ? { complexity_band: prev.complexity_band } : {}),
    ...(prev?.core_round_hard_cap != null
      ? { core_round_hard_cap: prev.core_round_hard_cap }
      : {}),
    ...(prev?.clarification_allowance != null
      ? { clarification_allowance: prev.clarification_allowance }
      : {}),
    ...(prev?.budget_migration_version
      ? { budget_migration_version: prev.budget_migration_version }
      : {}),
    ...(prev?.budget_migration_evidence
      ? { budget_migration_evidence: prev.budget_migration_evidence }
      : {}),
    ...(prev?.core_counted_source_turn_ids?.length
      ? { core_counted_source_turn_ids: [...prev.core_counted_source_turn_ids] }
      : {}),
    ...(prev?.core_counted_answer_event_ids?.length
      ? { core_counted_answer_event_ids: [...prev.core_counted_answer_event_ids] }
      : {}),
    ...(prev?.clarification_claims?.length
      ? { clarification_claims: [...prev.clarification_claims] }
      : {}),
    ...(prev?.complexity_reasons?.length
      ? { complexity_reasons: [...prev.complexity_reasons] }
      : {}),
  };
  let budget = migrateSessionBudget(seed, session.decision_context, {
    session_asked_count,
  });
  budget = ensureComplexityBand(
    budget,
    classifyDecisionIntakeComplexity(complexitySignalsFromSession(session, blueprint)),
  );
  return {
    ...budget,
    soft_budget_limit: soft,
    hard_budget_limit: hard,
    session_asked_count,
    remaining_hard_budget: Math.max(0, hard - session_asked_count),
  };
}

/**
 * UI collection-progress meter. Gate / Sufficiency / Freeze stay elsewhere.
 * `sufficiency` / `intake_layer_gates` kept in the signature for call-site
 * compatibility; they do not affect the percent.
 */
export function computeReadinessProgress(input: {
  dc: NonNullable<POJUSessionState["decision_context"]>;
  blueprint: DecisionBlueprint;
  sufficiency?: ReturnType<typeof evaluateDecisionSufficiency>;
  intake_layer_gates?: {
    problem_understanding?: { passed?: boolean } | null;
    desired_outcome?: { passed?: boolean } | null;
  } | null;
}): NonNullable<UnderstandingState["readiness_progress"]> {
  void input.sufficiency;
  void input.intake_layer_gates;
  return computeInformationCollectionProgress({
    dc: input.dc,
    blueprint: input.blueprint,
  });
}

export { computeInformationCollectionProgress };

/**
 * Personal-pattern seed for Understanding State.
 *
 * Post-Freeze: formal validated personal_analysis_records (unchanged).
 * Q&A: never pre-generate traditional conclusions — model owns analysis.
 * May retain a prior *model* PPI only when profile_hash + decision question
 * are both present and match (strict).
 */
export function evaluatePersonalPatternInsight(
  session: POJUSessionState,
): PersonalPatternInsightBlock {
  const dc = session.decision_context;
  const freeze = [...(session.dc_freeze_receipts ?? [])].reverse()
    .find((r) => r.session_id === session.session_id);
  if (
    dc &&
    freeze &&
    freeze.context_id === dc.context_id &&
    freeze.context_version === dc.version &&
    freeze.context_hash === dc.content_hash
  ) {
    const profile = [...(session.dc_profile_receipts ?? [])].reverse()
      .find((r) => r.session_id === session.session_id && r.freeze_id === freeze.freeze_id);
    if (!profile) return { status: "unavailable", reason: "current_profile_receipt_unavailable", insights: [] };

    const matching = (session.personal_analysis_records ?? []).filter((r) =>
      r.session_id === session.session_id && r.freeze_id === freeze.freeze_id &&
      r.context_id === dc.context_id && r.context_version === dc.version &&
      r.context_hash === freeze.context_hash && r.profile_id === profile.profile_id &&
      r.profile_hash === profile.profile_hash);
    if (matching.some((r) => r.status === "pending" || r.status === "running")) {
      return { status: "pending", reason: "personal_analysis_in_progress", insights: [] };
    }
    const record = [...matching].reverse().find((r) => r.status === "completed" && r.analysis_result);
    const artifact = record?.analysis_result;
    if (!artifact) return { status: "unavailable", reason: "validated_personal_analysis_unavailable", insights: [] };

    const references = new Map(artifact.evidence_references.map((ref) => [ref.ref_id, ref]));
    const patterns = artifact.personal_pattern_analysis;
    if (!patterns.length) return { status: "none", reason: "empty_pattern_analysis", insights: [] };
    const validItem = (item: (typeof patterns)[number]) => {
      if (!item.item_id?.trim() || !item.text?.trim() || !item.evidence_refs.length) return false;
      const linked = item.evidence_refs.map((id) => references.get(id));
      return !linked.some((ref) => !ref) && linked.some((ref) => ref && ["chart_line", "ziwei_line"].includes(ref.kind));
    };
    if (patterns.some((item) => !validItem(item))) {
      return { status: "unavailable", reason: "pattern_analysis_evidence_invalid", insights: [] };
    }
    const insights = patterns.map((item) => {
      const related_dir_ids = [...new Set(item.evidence_refs.filter((id) => id.startsWith("DIR-") || id.startsWith("dir_") || id.startsWith("DIR_")))];
      return { text: item.text, source: item.item_id, related_dir_ids };
    });
    return {
      status: "available",
      insights,
      profile_hash: profile.profile_hash,
      decision_question_current:
        dc.definition?.decision_question?.trim() ||
        session.decision_blueprint?.decision_question?.trim() ||
        null,
    };
  }

  // Q&A path — availability scaffold + optional retain of prior model PPI.
  // Hash MUST match buildPersonalProfileContext / applyUnderstandingModelToState
  // (qaPpiChartFingerprint), not a divergent bind-only or timestamped hash.
  const qaProfile = session.personal_analysis_profile;
  const baziOk = qaProfile?.data_availability.bazi === "available";
  const ziweiOk =
    qaProfile?.data_availability.ziwei === "available" ||
    Boolean(qaProfile?.ziwei_closed_set?.trim());
  const matrix = session.matrix_payload;
  const matrixBazi = Boolean(matrix?.structured?.day_master?.trim());
  const hasUsableChart = Boolean(baziOk || ziweiOk || matrixBazi);
  const currentHash = (resolveQaPpiProfileHash(session) ?? "").trim();
  const dq = (
    session.decision_context?.definition?.decision_question ??
    session.decision_blueprint?.decision_question ??
    ""
  ).trim();

  const prior = session.decision_understanding?.personal_pattern_insight;
  const priorHash = (prior?.profile_hash ?? "").trim();
  const priorQ = (prior?.decision_question_current ?? "").trim();
  if (
    prior?.status === "available" &&
    prior.insights?.length &&
    priorHash &&
    currentHash &&
    priorHash === currentHash &&
    priorQ &&
    dq &&
    priorQ === dq
  ) {
    return prior;
  }

  if (!hasUsableChart) {
    return {
      status: "unavailable",
      reason: "local_chart_unavailable",
      insights: [],
      profile_hash: currentHash || null,
      decision_question_current: dq || null,
    };
  }
  return {
    status: "none",
    reason: "awaiting_model_personal_pattern",
    insights: [],
    profile_hash: currentHash || null,
    decision_question_current: dq || null,
  };
}

function briefWithSource(id: string, statement: string): string {
  return `[${id}] ${statement}`;
}

function unmetRolesForDir(
  dir: { dir_id: string; required_fact_roles?: string[] },
  reality_facts: Array<{
    related_dir_ids?: string[];
    fact_roles?: string[];
    status: string;
  }>,
): string[] {
  const required = dir.required_fact_roles ?? [];
  if (!required.length) return [];
  const facts = reality_facts.filter((f) =>
    (f.related_dir_ids ?? []).includes(dir.dir_id),
  );
  return required.filter((role) => {
    const hit = facts.some(
      (f) =>
        (f.fact_roles ?? []).includes(role) &&
        f.status !== "unknown" &&
        f.status !== "declined",
    );
    return !hit;
  });
}

function understandingFingerprint(input: {
  dq: string | null;
  confirmed: string[];
  unconfirmed: string[];
  analysis: string[];
  conflicts: string[];
  needCount: number;
  understoodCount: number;
}): string {
  return [
    input.dq ?? "",
    `c:${input.confirmed.length}`,
    `u:${input.unconfirmed.length}`,
    `a:${input.analysis.length}`,
    `x:${input.conflicts.length}`,
    `n:${input.needCount}`,
    `k:${input.understoodCount}`,
    input.confirmed.slice(0, 3).join("|"),
    input.unconfirmed.slice(0, 3).join("|"),
    input.conflicts.slice(0, 2).join("|"),
  ].join("::");
}

export function buildUnderstandingState(input: {
  session: POJUSessionState;
  blueprint: DecisionBlueprint;
  now?: string;
  last_answer_event_id?: string | null;
  next_question_plan?: AdaptiveQuestionPlan | null;
}): UnderstandingState {
  const dc = input.session.decision_context;
  if (!dc) throw new Error("buildUnderstandingState: missing DC");
  const now = input.now ?? new Date().toISOString();
  const budget = defaultBudget(input.session, input.blueprint);
  const prev = input.session.decision_understanding;
  // H2-R1: keep derived Primary judgments only when identity/version still matches.
  const carriedDerived = carryForwardDerivedJudgments({
    previous: prev,
    context_id: dc.context_id,
    context_version: dc.version,
    blueprint_version: input.blueprint.blueprint_version,
  });

  const understood: UnderstoodItem[] = [];
  const answered: NonNullable<UnderstandingState["answered_pending_confirmation"]>["items"] = [];
  const needs: NeedItem[] = [];
  const ddrLoad = loadDdrCatalog(ACTIVE_DDR_CATALOG_VERSION);

  for (const dir of dc.dirs) {
    if (dir.id_lifecycle !== "active") continue;
    const relatedFacts = dc.reality_facts.filter((f) =>
      (f.related_dir_ids ?? []).includes(dir.dir_id),
    );
    // Understood ONLY when DC DIR state is known or n_a — never merely asked/answered.
    if (dir.current_state === "known" || dir.current_state === "n_a") {
      understood.push({
        dir_id: dir.dir_id,
        label: dir.need,
        fact_ids: relatedFacts.map((f) => f.fact_id),
        status: dir.current_state,
        user_confirmed_any: relatedFacts.some((f) => f.user_confirmed === true),
      });
      continue;
    }
    // Blueprint scope only — never invent needs outside Catalog seed.
    if (!input.blueprint.dir_ids.includes(dir.dir_id)) continue;
    // Answered but not known: awaits final confirmation (or stays an
    // information boundary); never re-asked as an open need.
    const coverage = dirIntakeAnswerCoverage(dc, dir);
    if (coverage.answered) {
      answered.push({
        dir_id: dir.dir_id,
        label: dir.need,
        fact_ids: coverage.fact_ids,
        answer_statuses: coverage.answer_statuses,
        information_boundary: coverage.information_boundary,
      });
      continue;
    }
    const direction_id = directionIdForDir(input.blueprint, dir.dir_id);
    const direction = input.blueprint.directions.find(
      (d) => d.direction_id === direction_id,
    );
    const gate = ddrLoad.ok
      ? gateClassForDirFromCatalog(
          dir.dir_id,
          ddrLoad.snapshot.by_id,
          ddrLoad.snapshot.dir_to_ddr,
        )
      : null;
    const ddr_ids = resolveDdrIdsForDir(dir.dir_id, input.blueprint);
    if (ddr_ids.length === 0) {
      // No legal Catalog DDR link — do not disguise as formal DDR investigation need.
      continue;
    }
    const priority =
      gate?.gate_class ??
      direction?.priority ??
      "P2";
    let gap_type: "unknown" | "partial" | "conflict" | "declined" = "unknown";
    if (dir.current_state === "conflict") gap_type = "conflict";
    else if (
      relatedFacts.length > 0 &&
      relatedFacts.every((f) => f.status === "declined")
    ) {
      gap_type = "declined";
    } else if (
      relatedFacts.some((f) => f.status === "unknown") &&
      relatedFacts.every(
        (f) => f.status === "unknown" || f.status === "declined",
      )
    ) {
      gap_type = "unknown";
    } else if (dir.partial_satisfaction || relatedFacts.length > 0) {
      gap_type = "partial";
    }
    const ranking =
      gate?.may_affect_p5_ranking ?? dir.may_affect_p5_ranking !== false;
    const missingRoles = unmetRolesForDir(dir, dc.reality_facts);
    // Having any RealityFact does NOT complete the DIR — unmet roles stay open.
    const missing_content =
      missingRoles.length > 0
        ? `missing_roles:${missingRoles.join(",")}; ${dir.need}`
        : dir.need;
    const ssotNeed = reportInformationNeedById(`need:dc:${dir.dir_id}`);
    const must_continue = isDirBlockingNeedActive(
      dir.dir_id,
      dc,
      input.blueprint,
      carriedDerived.report_need_assessment,
    );
    needs.push({
      kind: "dir_based",
      dir_id: dir.dir_id,
      ddr_ids,
      direction_id,
      priority,
      why: dir.why || "Required for decision judgment",
      missing_content,
      may_affect_p5_ranking: ranking,
      gap_type,
      must_continue,
      ...(ssotNeed
        ? {
            need_id: ssotNeed.need_id,
            necessity: ssotNeed.necessity,
            report_unit_ids: [...ssotNeed.served_by_units],
            source_kind: ssotNeed.source_kind,
          }
        : {}),
    });
  }

  // M2.3-R1: Blueprint-scoped DIRs not yet on DC (deferred P1/P2) remain open.
  const onDc = new Set(dc.dirs.map((d) => d.dir_id));
  for (const dirId of input.blueprint.dir_ids) {
    if (onDc.has(dirId)) continue;
    if (needs.some((n) => n.kind === "dir_based" && n.dir_id === dirId)) continue;
    const direction_id = directionIdForDir(input.blueprint, dirId);
    const direction = input.blueprint.directions.find(
      (d) => d.direction_id === direction_id,
    );
    const gate = ddrLoad.ok
      ? gateClassForDirFromCatalog(
          dirId,
          ddrLoad.snapshot.by_id,
          ddrLoad.snapshot.dir_to_ddr,
        )
      : null;
    const ddr_ids = resolveDdrIdsForDir(dirId, input.blueprint);
    if (ddr_ids.length === 0) continue;
    const priority =
      gate?.gate_class ?? direction?.priority ?? "P2";
    const ssotNeed = reportInformationNeedById(`need:dc:${dirId}`);
    // H2-R2: same assessment-aware blocking resolver as the on-DC DIR loop.
    const must_continue = isDirBlockingNeedActive(
      dirId,
      dc,
      input.blueprint,
      carriedDerived.report_need_assessment,
    );
    needs.push({
      kind: "dir_based",
      dir_id: dirId,
      ddr_ids,
      direction_id,
      priority,
      why: direction?.needed_info || "Blueprint-scoped DIR not yet activated on DC",
      missing_content: direction?.needed_info || dirId,
      may_affect_p5_ranking:
        gate?.may_affect_p5_ranking ?? direction?.priority === "P0",
      gap_type: "unknown",
      must_continue,
      ...(ssotNeed
        ? {
            need_id: ssotNeed.need_id,
            necessity: ssotNeed.necessity,
            report_unit_ids: [...ssotNeed.served_by_units],
            source_kind: ssotNeed.source_kind,
          }
        : {}),
    });
  }

  // Formal DC only — never put AnalyticalHypotheses into confirmed facts.
  const confirmed = dc.reality_facts.filter((f) => f.status === "confirmed");
  const unconfirmed = dc.reality_facts.filter(
    (f) =>
      f.status === "unverified" ||
      f.status === "unknown" ||
      f.status === "declined",
  );
  const constraintBriefs = dc.constraints.map((c) =>
    briefWithSource(c.constraint_id, c.statement),
  );
  const openConflictBriefs = dc.conflicts
    .filter((c) => c.state === "open")
    .map((c) =>
      briefWithSource(c.conflict_id, c.statements_snapshot.join(" vs ")),
    );

  const criticalActive = dc.dirs.filter(
    (d) => d.id_lifecycle === "active" && d.may_affect_p5_ranking !== false,
  );
  const criticalCovered =
    criticalActive.length > 0 &&
    criticalActive.every(
      (d) =>
        d.current_state === "known" ||
        d.current_state === "n_a" ||
        d.partial_satisfaction === true,
    );
  const hasCollectingEvidence =
    (dc.reality_facts?.length ?? 0) > 0 || (dc.constraints?.length ?? 0) > 0;

  const openBlockingNeeds = needs.filter(
    (n) => n.must_continue,
  );

  const sufficiency = evaluateDecisionSufficiency(dc);
  const report_coverage = computeReportSectionCoverage({
    dc,
    blueprint: input.blueprint,
    now,
    model_report_need_assessment: carriedDerived.report_need_assessment,
  });
  const layerGates = buildIntakeLayerGateSnapshot({
    dc,
    report_coverage,
    previous_layer: prev?.current_intake_layer ?? null,
  });
  const remaining = budget.remaining_hard_budget;
  const ordinaryAskAllowed = canAskOrdinary(budget);
  let readiness_verdict: UnderstandingState["readiness"]["verdict"] = "continue";
  let can_ask = true;
  const reasons = [...sufficiency.reasons];
  reasons.push(`intake_layer:${layerGates.current_intake_layer}`);
  if (!layerGates.problem_understanding.passed) {
    reasons.push("problem_understanding_gate_open");
  } else {
    reasons.push("problem_understanding_gate_passed");
  }
  if (!layerGates.desired_outcome.passed) {
    reasons.push("desired_outcome_gate_open");
  } else {
    reasons.push("desired_outcome_gate_passed");
  }
  if (!ordinaryAskAllowed) {
    can_ask = false;
    reasons.push("core_effective_answer_cap_reached");
  }
  if (remaining <= 0) {
    readiness_verdict = "hard_budget_exhausted";
    can_ask = false;
    reasons.push("hard_budget_exhausted");
  } else if (
    !ordinaryAskAllowed &&
    layerGates.current_intake_layer !== "problem_understanding" &&
    layerGates.current_intake_layer !== "desired_outcome"
  ) {
    readiness_verdict = "ready_for_final_confirm";
    reasons.push("core_budget_exhausted_final_review");
  } else if (layerGates.current_intake_layer === "final_understanding_review") {
    readiness_verdict = "ready_for_final_confirm";
    can_ask = false;
    reasons.push("intake_layer_final_review");
  } else if (
    layerGates.current_intake_layer === "problem_understanding" ||
    layerGates.current_intake_layer === "desired_outcome"
  ) {
    // Layer gates force continue; do not jump to detail P0/P1 or false-complete.
    readiness_verdict = "continue";
    can_ask = ordinaryAskAllowed && remaining > 0;
    reasons.push("intake_layer_gate_continue");
  } else if (openBlockingNeeds.length > 0 || report_coverage.missing_required_count > 0) {
    readiness_verdict = "continue";
    can_ask = ordinaryAskAllowed && remaining > 0;
    if (openBlockingNeeds.length > 0) {
      reasons.push("open_blocking_report_needs");
    }
    if (report_coverage.missing_required_count > 0) {
      reasons.push("report_required_sections_missing");
    }
  } else if (sufficiency.canStop || report_coverage.delivery_ready) {
    readiness_verdict = "ready_for_final_confirm";
    can_ask = false;
    reasons.push(
      sufficiency.canStop ? "sufficiency_can_stop" : "report_coverage_delivery_ready",
    );
  } else if (needs.length === 0) {
    readiness_verdict = "ready_for_final_confirm";
    can_ask = false;
    reasons.push("no_open_needs");
  } else if (criticalCovered && hasCollectingEvidence) {
    readiness_verdict = "ready_for_final_confirm";
    can_ask = false;
    reasons.push("critical_dirs_partial_coverage_ready_for_confirm");
  }
  for (const item of answered) {
    if (item.information_boundary) reasons.push(`information_boundary:${item.dir_id}`);
  }

  const dq =
    dc.definition.decision_question ??
    input.blueprint.decision_question ??
    input.session.original_question ??
    null;

  const confirmed_briefs = confirmed
    .map((f) => briefWithSource(f.fact_id, f.statement))
    .slice(0, 8);
  const correctedBy = new Map<string, string>();
  for (const f of dc.reality_facts) {
    for (const id of f.corrects_fact_ids ?? []) correctedBy.set(id, f.fact_id);
  }
  const unconfirmed_briefs = [
    ...unconfirmed.map((f) =>
      correctedBy.has(f.fact_id)
        ? `${briefWithSource(f.fact_id, f.statement)} (corrected by ${correctedBy.get(f.fact_id)})`
        : briefWithSource(f.fact_id, f.statement),
    ),
    ...constraintBriefs,
  ].slice(0, 8);
  // Hypotheses stay in analysis_briefs only — never confirmed.
  const analysis_briefs = dc.hypotheses.map((h) => h.statement).slice(0, 6);

  const fp = understandingFingerprint({
    dq,
    confirmed: confirmed_briefs,
    unconfirmed: unconfirmed_briefs,
    analysis: analysis_briefs,
    conflicts: openConflictBriefs,
    needCount: needs.length,
    understoodCount: understood.length,
  });
  const prevFp = prev?.current_understanding
    ? understandingFingerprint({
        dq: prev.current_understanding.decision_question,
        confirmed: prev.current_understanding.confirmed_briefs,
        unconfirmed: prev.current_understanding.unconfirmed_briefs,
        analysis: prev.current_understanding.analysis_briefs,
        conflicts: prev.current_understanding.conflict_briefs,
        needCount: prev.need_to_understand.items.length,
        understoodCount: prev.understood.items.length,
      })
    : null;

  const summary =
    prevFp === fp && prev?.current_understanding.summary
      ? prev.current_understanding.summary
      : [
          dq ? `Decision: ${dq}` : null,
          confirmed.length ? `Confirmed facts: ${confirmed.length}` : null,
          unconfirmed.length ? `Unconfirmed/open: ${unconfirmed.length}` : null,
          dc.constraints.length
            ? `Constraints: ${dc.constraints.length}`
            : null,
          openConflictBriefs.length
            ? `Open conflicts: ${openConflictBriefs.length}`
            : null,
          needs.length ? `Open needs: ${needs.length}` : "No open DIR needs",
        ]
          .filter(Boolean)
          .join(" · ");

  return {
    understanding_id: `u_${dc.context_id}_v${dc.version}`,
    session_id: input.session.session_id,
    context_id: dc.context_id,
    context_version: dc.version,
    blueprint_version: input.blueprint.blueprint_version,
    built_at: now,
    current_understanding: {
      summary,
      decision_question: dq,
      confirmed_briefs,
      unconfirmed_briefs,
      analysis_briefs,
      conflict_briefs: openConflictBriefs.slice(0, 6),
      confidence:
        sufficiency.canStop ? "high" : confirmed.length >= 2 ? "medium" : "low",
    },
    current_intake_layer: layerGates.current_intake_layer,
    intake_layer_gates: {
      problem_understanding: layerGates.problem_understanding,
      desired_outcome: layerGates.desired_outcome,
    },
    report_coverage: {
      missing_required_count: report_coverage.missing_required_count,
      optional_missing_count: report_coverage.optional_missing_count,
      delivery_ready: report_coverage.delivery_ready,
      reasons: report_coverage.reasons,
      items: report_coverage.items.map((i) => ({
        page_id: i.page_id,
        section_id: i.section_id,
        ddr_id: i.ddr_id,
        status: i.status,
        missing_dir_ids: i.missing_dir_ids,
        asks_user: i.asks_user,
        ...(i.unit_id ? { unit_id: i.unit_id } : {}),
        ...(i.need_ids?.length ? { need_ids: i.need_ids } : {}),
        ...(i.resolution ? { resolution: i.resolution } : {}),
      })),
    },
    understood: { items: understood },
    answered_pending_confirmation: { items: answered },
    need_to_understand: { items: needs },
    personal_pattern_insight: evaluatePersonalPatternInsight(input.session),
    next_question_plan: input.next_question_plan ?? null,
    readiness: {
      verdict: readiness_verdict,
      can_ask,
      reasons,
      sufficiency_verdict: sufficiency.verdict,
    },
    readiness_progress: computeReadinessProgress({
      dc,
      blueprint: input.blueprint,
      sufficiency,
      intake_layer_gates: layerGates,
    }),
    budget,
    last_answer_event_id: input.last_answer_event_id ?? null,
    last_sent_question:
      input.session.decision_understanding?.last_sent_question ?? null,
    ...(carriedDerived.report_need_assessment
      ? { report_need_assessment: carriedDerived.report_need_assessment }
      : {}),
    ...(carriedDerived.investigation_path
      ? { investigation_path: carriedDerived.investigation_path }
      : {}),
  };
}


/**
 * Rebuild session.decision_understanding from the latest in-process DC + Blueprint.
 * Used immediately before Answer Interpretation so the model and UI read the
 * same structured snapshot. This is a derived view, not a second fact store.
 */
export function refreshDecisionUnderstanding(
  session: POJUSessionState,
  input?: { now?: string; last_answer_event_id?: string | null },
): POJUSessionState {
  const blueprint = session.decision_blueprint;
  if (!session.decision_context || !blueprint) return session;
  const prev = session.decision_understanding;
  const understanding = buildUnderstandingState({
    session,
    blueprint,
    now: input?.now,
    last_answer_event_id: input?.last_answer_event_id ?? prev?.last_answer_event_id ?? null,
    next_question_plan: prev?.next_question_plan ?? session.adaptive_ask_plan ?? null,
  });
  return { ...session, decision_understanding: understanding };
}
