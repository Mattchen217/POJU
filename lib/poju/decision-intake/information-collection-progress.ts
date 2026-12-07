/**
 * Decision-information collection progress (UI meter).
 * Unique active required DIR roles only — no DDR/P0/P1 double weight,
 * no Gate / Sufficiency mixing into the percent.
 */

import type { DecisionContext, DIR } from "@/lib/poju/decision-context/types";
import type { DecisionBlueprint } from "@/lib/poju/decision-intake/types";

export type InformationCollectionProgress = {
  percent: number;
  complete: boolean;
  collected_count: number;
  total_count: number;
  basis: "active_required_dir_roles";
  /**
   * True when there is at least one applicable required item (show meter).
   * False → hide progress UI (no divide-by-zero fake %).
   */
  substantive_coverage_started: boolean;
  components: {
    collected_count: number;
    total_count: number;
  };
};

const ANSWER_STATUSES = new Set([
  "unverified",
  "confirmed",
  "unknown",
  "declined",
  "not_applicable",
]);

function roleHasResponse(
  dc: Pick<DecisionContext, "reality_facts" | "explicit_na_evidence">,
  dir: Pick<DIR, "dir_id" | "current_state">,
  role: string,
): boolean {
  if (dir.current_state === "known" || dir.current_state === "n_a") return true;
  const naHit = (dc.explicit_na_evidence ?? []).some(
    (e) =>
      !e.revoked &&
      e.target === "dir" &&
      "dir_id" in e &&
      e.dir_id === dir.dir_id,
  );
  if (naHit) return true;
  const facts = (dc.reality_facts ?? []).filter(
    (f) =>
      (f.related_dir_ids ?? []).includes(dir.dir_id) &&
      ANSWER_STATUSES.has(f.status) &&
      (f.fact_roles ?? []).includes(role),
  );
  return facts.length > 0;
}

function dirUnitResponded(
  dc: Pick<DecisionContext, "reality_facts" | "explicit_na_evidence">,
  dir: Pick<DIR, "dir_id" | "current_state" | "required_fact_roles">,
): { total: number; collected: number } {
  const roles = [...new Set(dir.required_fact_roles ?? [])].filter(Boolean);
  if (roles.length === 0) {
    // No roles: one unit by authoritative DIR state / any related answer / N/A.
    if (dir.current_state === "known" || dir.current_state === "n_a") {
      return { total: 1, collected: 1 };
    }
    const naHit = (dc.explicit_na_evidence ?? []).some(
      (e) =>
        !e.revoked &&
        e.target === "dir" &&
        "dir_id" in e &&
        e.dir_id === dir.dir_id,
    );
    if (naHit) return { total: 1, collected: 1 };
    const anyAnswer = (dc.reality_facts ?? []).some(
      (f) =>
        (f.related_dir_ids ?? []).includes(dir.dir_id) &&
        ANSWER_STATUSES.has(f.status),
    );
    return { total: 1, collected: anyAnswer ? 1 : 0 };
  }
  let collected = 0;
  for (const role of roles) {
    if (roleHasResponse(dc, dir, role)) collected += 1;
  }
  return { total: roles.length, collected };
}

/**
 * Unique required-role collection progress over Blueprint-scoped active DIRs.
 */
export function computeInformationCollectionProgress(input: {
  dc: DecisionContext;
  blueprint: DecisionBlueprint;
}): InformationCollectionProgress {
  const scope = new Set(input.blueprint.dir_ids ?? []);
  const activeDirs = (input.dc.dirs ?? []).filter((d) => {
    if (scope.size > 0 && !scope.has(d.dir_id)) return false;
    return d.id_lifecycle === "active" || d.id_lifecycle == null;
  });

  // Deduplicate by dir_id (same DIR cited by many DDR/directions counts once).
  const byId = new Map<string, DIR>();
  for (const d of activeDirs) {
    if (!byId.has(d.dir_id)) byId.set(d.dir_id, d);
  }

  let total = 0;
  let collected = 0;
  for (const dir of byId.values()) {
    const unit = dirUnitResponded(input.dc, dir);
    total += unit.total;
    collected += unit.collected;
  }

  if (total <= 0) {
    return {
      percent: 0,
      complete: false,
      collected_count: 0,
      total_count: 0,
      basis: "active_required_dir_roles",
      substantive_coverage_started: false,
      components: { collected_count: 0, total_count: 0 },
    };
  }

  const percent = Math.round((collected / total) * 100);
  const complete = collected >= total;
  return {
    percent: complete ? 100 : Math.min(100, Math.max(0, percent)),
    complete,
    collected_count: collected,
    total_count: total,
    basis: "active_required_dir_roles",
    substantive_coverage_started: true,
    components: { collected_count: collected, total_count: total },
  };
}
