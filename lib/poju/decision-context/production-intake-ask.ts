/**
 * Production Intake 2.0 next-ask orchestration.
 *
 * Call chain (sole scoring path):
 *   selectNextIntakeAskForSession
 *     鈫?planNextAskFromCandidates
 *       鈫?scorePlanningCandidate
 *         鈫?resolveDirRoleEvidence
 *
 * Wired from agent collecting after DC turn persist. No parallel gain/unresolved path.
 */

import type { POJUSessionState } from "@/lib/poju/types";
import { buildProductionNaValidationContextFromSession } from "./na-validation-from-session";
import {
  planNextAskFromCandidates,
  type PlanNextAskResult,
  type RankablePlanningCandidate,
  type RankedPlanningCandidate,
} from "./question-plan-cycle";
import { snapshotFromDc } from "./question-planning";
import type { DecisionContext } from "./types";
import type { DecisionBlueprint } from "@/lib/poju/decision-intake/types";
import { reportInformationNeedsForDirIds } from "@/lib/poju/decision-intake/report-information-needs.v1";
import {
  activateNextBlueprintPriorityBand,
  gateClassForDirFromCatalog,
  resolveDdrIdsForDir,
} from "@/lib/poju/decision-intake/blueprint";
import {
  ACTIVE_DDR_CATALOG_VERSION,
  loadDdrCatalog,
} from "@/lib/poju/decision-context/catalog";
import { isDirAnsweredForIntake } from "@/lib/poju/decision-intake/intake-answer-coverage";

export const INTAKE_ASK_SCORING_PATH =
  ("selectNextIntakeAskForSession\u2192planNextAskFromCandidates\u2192scorePlanningCandidate\u2192resolveDirRoleEvidence") as const;

export type IntakeAskPlanSnapshot = {
  scored_at: string;
  scoring_path: typeof INTAKE_ASK_SCORING_PATH;
  selected_candidate_id: string | null;
  ranked_candidate_ids: string[];
  unresolved_counts: Record<string, number>;
  gap_types: Record<string, string>;
};

/** Build dir_based gap candidates from live DC dirs (unknown/conflict). */
export function buildIntakeCandidatesFromDc(
  dc: DecisionContext,
  blueprint?: DecisionBlueprint | null,
): RankablePlanningCandidate[] {
  const out: RankablePlanningCandidate[] = [];
  const ddrLoad = loadDdrCatalog(ACTIVE_DDR_CATALOG_VERSION);
  for (const dir of dc.dirs) {
    if (dir.id_lifecycle === "deprecated") continue;
    if (dir.current_state === "known" || dir.current_state === "n_a") continue;
    // Answered-for-intake (unverified / unknown / declined roles) must not be
    // re-offered as legal candidates — Gate and post-DC Primary preference
    // revalidation share this builder.
    if (isDirAnsweredForIntake(dc, dir)) continue;
    if (blueprint && !blueprint.dir_ids.includes(dir.dir_id)) continue;
    const roles = dir.required_fact_roles ?? [];
    if (roles.length === 0) continue;
    const ddr_ids = resolveDdrIdsForDir(dir.dir_id, blueprint);
    // No legal Catalog DDR link → not a formal DDR investigation candidate.
    if (ddr_ids.length === 0) continue;
    if (ddr_ids.some((id) => id.startsWith("DDR_FOR_"))) continue;
    const ssotNeeds = reportInformationNeedsForDirIds([dir.dir_id]).filter(
      (n) =>
        n.source_kind === "decision_context" && n.ask_policy === "ask_if_material",
    );
    if (ssotNeeds.length === 0) continue;
    const need_ids = ssotNeeds.map((n) => n.need_id);
    const fact_role_codes = roles.map(
      (r) => `v1/dir/${dir.dir_id}/role/${r}`,
    );
    const gateInfo = ddrLoad.ok
      ? gateClassForDirFromCatalog(
          dir.dir_id,
          ddrLoad.snapshot.by_id,
          ddrLoad.snapshot.dir_to_ddr,
        )
      : null;
    let gate = gateInfo?.gate_class ?? "P2";
    const may_affect_p5_ranking =
      gateInfo?.may_affect_p5_ranking ?? dir.may_affect_p5_ranking === true;
    let decision_critical =
      gateInfo?.decision_critical ?? may_affect_p5_ranking;
    // Decision-specific topic pack DIRs are investigation-critical for this session.
    if (
      blueprint?.page_07_emit &&
      blueprint.directions.some(
        (d) =>
          d.direction_id === "DIRN-TOPIC" && d.dir_ids.includes(dir.dir_id),
      )
    ) {
      gate = "P0";
      decision_critical = true;
    }
    out.push({
      candidate_id: `cq_dir_${dir.dir_id}`,
      kind: "dir_based",
      dir_ids: [dir.dir_id],
      ddr_ids,
      fact_role_codes,
      need_ids,
      impact: {
        decision_critical,
        may_affect_p5_ranking,
        gate_class: gate,
      },
      depth: 1,
      repetition_count: 0,
      budget_cost: 1,
    });
  }
  return out;
}

export type SelectNextIntakeAskInput = {
  session: POJUSessionState;
  nowIso?: string;
  remaining_hard_budget?: number;
  /** Extra candidates (e.g. source_only) supplied by Gate/CFP layer. */
  extraCandidates?: RankablePlanningCandidate[];
  softGate?: { verdict: "PASS" | "WARN" | "FAIL" };
  p0DdrIncomplete?: boolean;
  p0SourceNotOk?: boolean;
};

export type SelectNextIntakeAskResult = {
  session: POJUSessionState;
  plan: PlanNextAskResult;
  selected: RankedPlanningCandidate | null;
  production_call_chain: typeof INTAKE_ASK_SCORING_PATH;
  skipped_reason?: string;
};

/**
 * Production entry: score/sort/select next ask for a session with draft DC.
 * Always uses planNextAskFromCandidates 鈥?never a second scoring algorithm.
 * NaValidationContext comes only from the production builder (no caller injection).
 */
export async function selectNextIntakeAskForSession(
  input: SelectNextIntakeAskInput,
): Promise<SelectNextIntakeAskResult> {
  const dc = input.session.decision_context;
  if (!dc || (dc.status !== "draft" && dc.status !== "final")) {
    return {
      session: input.session,
      plan: {
        ranked: [],
        selected: null,
        scoring_path: INTAKE_ASK_SCORING_PATH,
      },
      selected: null,
      production_call_chain: INTAKE_ASK_SCORING_PATH,
      skipped_reason: "no_dc",
    };
  }

  // Activate next Blueprint priority band (P1 after P0, P2 after P1) onto DC.
  const scheduled = activateNextBlueprintPriorityBand(
    input.session,
    input.nowIso,
  );
  const dcLive = scheduled.decision_context ?? dc;
  const candidates = [
    ...buildIntakeCandidatesFromDc(dcLive, scheduled.decision_blueprint),
    ...(input.extraCandidates ?? []),
  ];

  const naValidation = await buildProductionNaValidationContextFromSession(input.session, { nowIso: input.nowIso });

  const plan = planNextAskFromCandidates({
    candidates,
    snap: snapshotFromDc(dcLive),
    naValidation,
    softGate: input.softGate,
    p0DdrIncomplete: input.p0DdrIncomplete,
    p0SourceNotOk: input.p0SourceNotOk,
    remaining_hard_budget: input.remaining_hard_budget ?? 15,
  });

  const now = input.nowIso ?? new Date().toISOString();
  const snapshot: IntakeAskPlanSnapshot = {
    scored_at: now,
    scoring_path: INTAKE_ASK_SCORING_PATH,
    selected_candidate_id: plan.selected?.candidate.candidate_id ?? null,
    ranked_candidate_ids: plan.ranked.map((r) => r.candidate.candidate_id),
    unresolved_counts: Object.fromEntries(
      plan.ranked.map((r) => [
        r.candidate.candidate_id,
        r.score.unresolved_count,
      ]),
    ),
    gap_types: Object.fromEntries(
      plan.ranked.map((r) => [r.candidate.candidate_id, r.score.gap_type]),
    ),
  };

  return {
    session: {
      ...scheduled,
      intake_ask_plan: snapshot,
    },
    plan,
    selected: plan.selected,
    production_call_chain: INTAKE_ASK_SCORING_PATH,
  };
}


