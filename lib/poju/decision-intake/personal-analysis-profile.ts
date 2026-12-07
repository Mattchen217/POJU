/**
 * Q&A-phase Personal Analysis Profile.
 * Bound once at session init from already-available chart data.
 * Does not recompute BaZi/ZiWei every turn and is not a RealityFacts store.
 */

import type { ProfileStructured } from "@/lib/calculations/build-profile-structured";
import { computeLocalChartFingerprint } from "@/lib/poju/decision-intake/personal-analysis";
import type { POJUSessionState } from "@/lib/poju/types";
import type { PersonalPatternInsightBlock } from "./types";

export const QA_PERSONAL_PROFILE_VERSION = "poju-qa-profile-v1";

/**
 * Sole Q&A PPI chart fingerprint. Stable across ordinary turns
 * (no calculation_timestamp). Freeze/report still use computeProfileHash.
 */
export function qaPpiChartFingerprint(input: {
  structured: ProfileStructured | null;
  ziwei_closed_set: string | null;
}): string | null {
  return computeLocalChartFingerprint({
    structured: input.structured,
    ziwei_closed_set: input.ziwei_closed_set,
    calculation_schema_version: QA_PERSONAL_PROFILE_VERSION,
  });
}

export type PersonalAnalysisAvailability = "available" | "missing" | "incomplete" | "failed";

export type PersonalAnalysisDataAvailability = {
  bazi: PersonalAnalysisAvailability;
  ziwei: PersonalAnalysisAvailability;
};

export type PersonalAnalysisProfile = {
  profile_id: string | null;
  profile_version: string;
  profile_hash: string | null;
  source: "matrix_payload" | "unavailable";
  calculated_at: string | null;
  bazi_engine: "shunshi-bazi-core" | null;
  ziwei_engine: "iztro" | null;
  data_availability: PersonalAnalysisDataAvailability;
  birth_present: boolean;
  bazi_day_master?: string | null;
  bazi_strength?: string | null;
  bazi_pattern?: string | null;
  ziwei_closed_set?: string | null;
};

function unavailable(profileId: string | null, nowIso: string): PersonalAnalysisProfile {
  return {
    profile_id: profileId,
    profile_version: QA_PERSONAL_PROFILE_VERSION,
    profile_hash: null,
    source: "unavailable",
    calculated_at: nowIso,
    bazi_engine: null,
    ziwei_engine: null,
    data_availability: { bazi: "missing", ziwei: "missing" },
    birth_present: false,
  };
}

export function bindPersonalAnalysisProfile(
  session: POJUSessionState,
  nowIso: string,
): POJUSessionState {
  const existing = session.personal_analysis_profile;
  if (existing && existing.source !== "unavailable") return session;

  const matrix = session.matrix_payload;
  const structured = matrix?.structured;
  const profileId =
    session.selected_stored_profile_id ??
    session.agent_v2?.selected_profile_id ??
    matrix?.profile_id ??
    null;
  const birth = matrix?.user_profile?.birth ?? null;
  const birthPresent = Boolean(birth) || Boolean(session.birth_submitted_in_session);
  const baziAvailable = Boolean(structured?.day_master?.trim());

  if (!baziAvailable && !birthPresent) {
    return { ...session, personal_analysis_profile: unavailable(profileId, nowIso) };
  }

  let ziweiClosed: string | null = null;
  let ziweiStatus: PersonalAnalysisAvailability = birthPresent ? "missing" : "missing";
  if (birth) {
    try {
      // Lazy import keeps this module from loading iztro until a profile is actually bound.
      const { buildZiweiFactPack } = require("@/lib/ziwei/fact-pack") as typeof import("@/lib/ziwei/fact-pack");
      const { formatZiweiClosedSetForPrompt } = require("@/lib/ziwei/lab-ziwei") as typeof import("@/lib/ziwei/lab-ziwei");
      const block = formatZiweiClosedSetForPrompt(buildZiweiFactPack(birth, { asOf: nowIso }));
      ziweiClosed = block.trim() ? block : null;
      ziweiStatus = ziweiClosed ? "available" : "incomplete";
    } catch {
      ziweiStatus = "failed";
    }
  }

  const baziStatus: PersonalAnalysisAvailability = baziAvailable
    ? "available"
    : birthPresent
      ? "incomplete"
      : "missing";

  const fingerprint = qaPpiChartFingerprint({
    structured: structured ?? null,
    ziwei_closed_set: ziweiClosed,
  });
  const hasUsableModule = Boolean(fingerprint);

  const profile: PersonalAnalysisProfile = {
    profile_id: profileId,
    profile_version: QA_PERSONAL_PROFILE_VERSION,
    profile_hash: fingerprint,
    source: hasUsableModule ? "matrix_payload" : "unavailable",
    calculated_at: nowIso,
    bazi_engine: baziAvailable ? "shunshi-bazi-core" : null,
    ziwei_engine: ziweiClosed ? "iztro" : null,
    data_availability: { bazi: baziStatus, ziwei: ziweiStatus },
    birth_present: birthPresent,
    bazi_day_master: structured?.day_master ?? null,
    bazi_strength: structured?.strength ?? null,
    bazi_pattern: structured?.pattern ?? null,
    ziwei_closed_set: ziweiClosed,
  };

  return { ...session, personal_analysis_profile: profile };
}

/**
 * Q&A availability scaffold only — does NOT pre-generate user-visible PPI text.
 * Model owns Q&A personal-pattern analysis from full local chart USER payload.
 * Kept for legacy callers; never invents traditional conclusions.
 */
export function evaluateQaPersonalPatternInsight(
  session: POJUSessionState,
  _locale = "zh",
): PersonalPatternInsightBlock {
  void _locale;
  const profile = session.personal_analysis_profile;
  const baziOk = profile?.data_availability.bazi === "available";
  const ziweiOk =
    profile?.data_availability.ziwei === "available" ||
    Boolean(profile?.ziwei_closed_set?.trim());
  if (!profile || (!baziOk && !ziweiOk)) {
    return {
      status: "unavailable",
      reason: "personal_analysis_profile_unavailable",
      insights: [],
      profile_hash: profile?.profile_hash ?? null,
      decision_question_current: null,
    };
  }
  const dq = (
    session.decision_context?.definition?.decision_question ??
    session.decision_blueprint?.decision_question ??
    ""
  ).trim();
  return {
    status: "none",
    reason: "model_owned_qa_ppi",
    insights: [],
    profile_hash: profile.profile_hash,
    decision_question_current: dq || null,
  };
}
