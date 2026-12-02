/**
 * Unified reasoning policy for production Q&A + report faces.
 * Fail closed on unknown profiles — never invent an effort.
 */

import {
  POJU_LUNA_PRO_MODEL,
  POJU_LUNA_PRO_POLICY_VERSION,
  POJU_LUNA_PRO_REASONING_SUMMARY,
  type PojuLunaProReasoningEffort,
} from "@/lib/llm/poju-luna-pro/config";

export type PojuReasoningProfile =
  | "general_interview"
  | "fact_conflict"
  | "understanding_synthesis"
  | "complex_chart_interpretation"
  | "multi_condition_decision"
  | "report_page_01"
  | "report_page_02"
  | "report_page_04"
  | "report_page_05"
  | "report_page_06"
  | "report_page_07"
  | "report_page_08";

export type PojuReasoningMode = "production" | "comparison";

export type ReasoningPolicy = {
  model: typeof POJU_LUNA_PRO_MODEL;
  effort: PojuLunaProReasoningEffort;
  summary: typeof POJU_LUNA_PRO_REASONING_SUMMARY;
  policyVersion: string;
  profile: PojuReasoningProfile;
  mode: PojuReasoningMode;
};

const PRODUCTION_HIGH_PROFILES = new Set<PojuReasoningProfile>([
  "general_interview",
  "fact_conflict",
  "understanding_synthesis",
  "complex_chart_interpretation",
  "multi_condition_decision",
  "report_page_01",
  "report_page_02",
  "report_page_04",
  "report_page_05",
  "report_page_06",
  "report_page_07",
  "report_page_08",
]);

/** Profiles that may run Xhigh comparison (same inputs, separate artifact). */
const COMPARISON_ALLOWED = new Set<PojuReasoningProfile>([
  "multi_condition_decision",
  "report_page_01",
  "report_page_02",
  "report_page_04",
  "report_page_05",
  "report_page_06",
  "report_page_07",
  "report_page_08",
]);

export function isPojuReasoningProfile(value: string): value is PojuReasoningProfile {
  return PRODUCTION_HIGH_PROFILES.has(value as PojuReasoningProfile);
}

/** Page 03 is code-only — never a reasoning profile. */
export function assertReportPageAllowsModel(pageId: string): void {
  const raw = pageId.trim();
  if (!raw) return;
  const id = raw.toLowerCase();
  if (
    id === "03" ||
    id === "3" ||
    id === "report_page_03" ||
    id === "glossary" ||
    id === "appendix" ||
    id === "terms" ||
    /(?:^|[_\s.-])(?:face|page)[_-]?0?3(?:$|[_\s.-])/.test(id)
  ) {
    throw new Error("luna_pro_policy_forbidden: report page 03 must not call the model");
  }
}

export function reasoningProfileForReportPage(pageId: string): PojuReasoningProfile {
  assertReportPageAllowsModel(pageId);
  const id = pageId.trim().padStart(2, "0");
  const key = `report_page_${id}` as PojuReasoningProfile;
  if (!isPojuReasoningProfile(key)) {
    throw new Error(`luna_pro_policy_unknown_report_page:${pageId}`);
  }
  return key;
}

/**
 * Resolve policy. Unknown profile → throw (fail closed).
 * comparison mode → xhigh only when profile allows; else throw.
 */
export function getPojuReasoningPolicy(
  profile: PojuReasoningProfile,
  mode: PojuReasoningMode = "production",
): ReasoningPolicy {
  if (!PRODUCTION_HIGH_PROFILES.has(profile)) {
    throw new Error(`luna_pro_policy_unknown_profile:${profile}`);
  }
  if (mode === "comparison") {
    if (!COMPARISON_ALLOWED.has(profile)) {
      throw new Error(`luna_pro_policy_comparison_forbidden:${profile}`);
    }
    return {
      model: POJU_LUNA_PRO_MODEL,
      effort: "xhigh",
      summary: POJU_LUNA_PRO_REASONING_SUMMARY,
      policyVersion: POJU_LUNA_PRO_POLICY_VERSION,
      profile,
      mode,
    };
  }
  return {
    model: POJU_LUNA_PRO_MODEL,
    effort: "high",
    summary: POJU_LUNA_PRO_REASONING_SUMMARY,
    policyVersion: POJU_LUNA_PRO_POLICY_VERSION,
    profile,
    mode: "production",
  };
}

/** Map content_body / judgment phase names onto report profiles. */
export function reasoningProfileFromDeliveryPhase(
  phase_name: string | null | undefined,
): PojuReasoningProfile | null {
  const p = (phase_name ?? "").toLowerCase();
  if (p.includes("face01") || p.includes("page01") || p.includes("page_01")) {
    return "report_page_01";
  }
  if (p.includes("face02") || p.includes("page02") || p.includes("page_02")) {
    return "report_page_02";
  }
  if (p.includes("face03") || p.includes("page03") || p.includes("page_03")) {
    return null; // forbidden
  }
  if (p.includes("face04") || p.includes("page04") || p.includes("page_04")) {
    return "report_page_04";
  }
  if (p.includes("face05") || p.includes("page05") || p.includes("page_05")) {
    return "report_page_05";
  }
  if (p.includes("face06") || p.includes("page06") || p.includes("page_06")) {
    return "report_page_06";
  }
  if (p.includes("face07") || p.includes("page07") || p.includes("page_07")) {
    return "report_page_07";
  }
  if (p.includes("face08") || p.includes("page08") || p.includes("page_08")) {
    return "report_page_08";
  }
  return null;
}

/**
 * Production Delivery ALS: resolve a profile or throw (never silent Chat Completions).
 * Ops LAB (ALS inactive) should not call this — callers check ALS first.
 */
export function requireLunaProDeliveryProfile(input: {
  explicit?: PojuReasoningProfile | null;
  phase_name?: string | null;
  segment_key?: string | null;
  page_id?: string | null;
}): PojuReasoningProfile {
  if (input.page_id != null && String(input.page_id).trim()) {
    assertReportPageAllowsModel(String(input.page_id));
  }
  // Segment / phase that name page 03 must fail as forbidden, not "unresolved".
  assertReportPageAllowsModel(String(input.segment_key ?? ""));
  assertReportPageAllowsModel(String(input.phase_name ?? ""));
  if (input.explicit) {
    if (!PRODUCTION_HIGH_PROFILES.has(input.explicit)) {
      throw new Error(`luna_pro_policy_unknown_profile:${input.explicit}`);
    }
    return input.explicit;
  }
  if (input.page_id != null && String(input.page_id).trim()) {
    return reasoningProfileForReportPage(String(input.page_id));
  }
  const fromPhase = reasoningProfileFromDeliveryPhase(input.phase_name);
  if (fromPhase) return fromPhase;
  // Phase named page03 → reasoningProfileFromDeliveryPhase returns null; already asserted above.
  const fromKey = reasoningProfileFromDeliverySegmentKey(input.segment_key);
  if (fromKey) return fromKey;
  const phase = (input.phase_name ?? "").trim() || "—";
  const key = (input.segment_key ?? "").trim() || "—";
  throw new Error(
    `luna_pro_profile_required: unresolved delivery model call (phase=${phase}, segment_key=${key})`,
  );
}

/**
 * Map legacy / face delivery segment keys onto report profiles.
 * Returns null for glossary/appendix (page 03) and unknown keys.
 */
export function reasoningProfileFromDeliverySegmentKey(
  key: string | null | undefined,
): PojuReasoningProfile | null {
  const k = (key ?? "").trim();
  if (!k) return null;
  if (k === "03" || k === "glossary" || k === "appendix" || k === "terms") return null;
  if (k === "01" || k === "decision_brief" || k === "direct_answer") return "report_page_01";
  if (
    k === "02" ||
    k === "situation_analysis" ||
    k === "foundation" ||
    k === "personal_decision_patterns"
  ) {
    return "report_page_02";
  }
  if (k === "04" || k === "bottleneck_analysis" || k === "bottleneck" || k === "obstacles") {
    return "report_page_04";
  }
  if (
    k === "05" ||
    k === "strategic_options" ||
    k === "recommended_strategy" ||
    k === "path_compare" ||
    k === "execution_guidance" ||
    k === "science_action"
  ) {
    return "report_page_05";
  }
  if (
    k === "06" ||
    k === "self_regulation" ||
    k === "metaphysics_action" ||
    k === "execution_plan"
  ) {
    return "report_page_06";
  }
  if (k === "07" || k === "relationship" || k === "applicability") return "report_page_07";
  if (
    k === "08" ||
    k === "validation_close" ||
    k === "validation_risk" ||
    k === "signals_close" ||
    k === "risk_guard" ||
    k === "monitoring"
  ) {
    return "report_page_08";
  }
  return null;
}
