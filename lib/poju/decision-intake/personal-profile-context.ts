/**
 * Full personal-profile context for DI2 Personalized Understanding turns.
 * Authority: local ProfileStructured + Ziwei fact pack — model must not invent chart data.
 */

import {
  reconcileStructuredFourPillars,
  type ProfileStrength,
  type ProfileStructured,
} from "@/lib/calculations/build-profile-structured";
import type { UserProfile } from "@/lib/profile/types";
import type { POJUSessionState } from "@/lib/poju/types";
import {
  bindPersonalAnalysisProfile,
  qaPpiChartFingerprint,
  type PersonalAnalysisProfile,
} from "./personal-analysis-profile";

export type PersonalProfileContextAvailability = {
  bazi: "available" | "missing" | "incomplete";
  ziwei: "available" | "missing" | "incomplete" | "failed";
};

export type PersonalProfileFieldCoverage = {
  four_pillars: boolean;
  pillars_detail: boolean;
  day_master: boolean;
  strength: boolean;
  pattern: boolean;
  yong_xi_ji: boolean;
  da_yun: boolean;
  bazi_enrichment: boolean;
  ziwei_closed_set: boolean;
};

export type PersonalProfileContext = {
  profile_id: string | null;
  profile_hash: string | null;
  calculated_at: string | null;
  data_availability: PersonalProfileContextAvailability;
  /** Full local BaZi / enrichment structured chart (never model-invented). */
  structured: ProfileStructured | null;
  /** Closed-set Ziwei text for prompt (local iztro). */
  ziwei_closed_set: string | null;
  /** Which authority field groups are present this turn. */
  field_coverage: PersonalProfileFieldCoverage;
  /**
   * True when Session claims a birth/profile but authority structured chart
   * could not be loaded — callers must not pretend personalization succeeded.
   */
  personalization_incomplete: boolean;
  /** Thin QA binding kept for legacy consumers. */
  qa_binding: PersonalAnalysisProfile;
};

function emptyCoverage(): PersonalProfileFieldCoverage {
  return {
    four_pillars: false,
    pillars_detail: false,
    day_master: false,
    strength: false,
    pattern: false,
    yong_xi_ji: false,
    da_yun: false,
    bazi_enrichment: false,
    ziwei_closed_set: false,
  };
}

export function computePersonalProfileFieldCoverage(input: {
  structured: ProfileStructured | null;
  ziwei_closed_set: string | null;
}): PersonalProfileFieldCoverage {
  const s = input.structured;
  if (!s) {
    return {
      ...emptyCoverage(),
      ziwei_closed_set: Boolean(input.ziwei_closed_set?.trim()),
    };
  }
  return {
    four_pillars: Boolean(
      s.four_pillars?.year &&
        s.four_pillars?.month &&
        s.four_pillars?.day &&
        s.four_pillars?.hour,
    ),
    pillars_detail: Boolean(s.pillars_detail?.day?.stem),
    day_master: Boolean(s.day_master?.trim()),
    strength: Boolean(s.strength),
    pattern: Boolean(s.pattern?.trim()),
    yong_xi_ji: Boolean(s.yong_shen?.trim() || (s.xi_shen?.length ?? 0) > 0),
    da_yun: Array.isArray(s.da_yun) && s.da_yun.length > 0,
    bazi_enrichment: Boolean(s.bazi_enrichment),
    ziwei_closed_set: Boolean(input.ziwei_closed_set?.trim()),
  };
}

/**
 * If matrix.structured is missing but birth/user_profile exists, rebuild via
 * the same local authority path as Matrix (never invent chart data).
 */
function resolveStructuredFromSession(
  session: POJUSessionState,
): { structured: ProfileStructured | null; rebuilt: boolean; rebuild_failed: boolean } {
  const matrix = session.matrix_payload;
  if (matrix?.structured?.day_master?.trim()) {
    return {
      structured: reconcileStructuredFourPillars(
        matrix.structured as ProfileStructured,
      ),
      rebuilt: false,
      rebuild_failed: false,
    };
  }
  const profile = matrix?.user_profile;
  const profileId =
    matrix?.profile_id ??
    session.selected_stored_profile_id ??
    session.agent_v2?.selected_profile_id ??
    profile?.id ??
    null;
  if (!profile?.birth || !profileId) {
    return { structured: (matrix?.structured as ProfileStructured | undefined) ?? null, rebuilt: false, rebuild_failed: false };
  }
  try {
    const { buildMatrixPayloadFromProfile } = require("@/lib/poju/build-matrix-payload") as typeof import("@/lib/poju/build-matrix-payload");
    const rebuilt = buildMatrixPayloadFromProfile(profileId, profile, {
      locale: session.locked_output_locale ?? "zh",
    });
    return {
      structured: rebuilt.structured,
      rebuilt: true,
      rebuild_failed: !rebuilt.structured?.day_master?.trim(),
    };
  } catch {
    return { structured: null, rebuilt: false, rebuild_failed: true };
  }
}

/**
 * Ensure Session.matrix_payload carries a locally computed ProfileStructured
 * before Understanding / adaptive turns. Uses the authoritative UserProfile
 * when matrix is missing or incomplete — never invents chart data.
 */
export function ensureMatrixPayloadOnSession(
  session: POJUSessionState,
  profile: UserProfile | null,
  locale?: string,
): POJUSessionState {
  const { beginTurnSpan, endTurnSpan } = require("@/lib/poju/perf/turn-timing") as typeof import("@/lib/poju/perf/turn-timing");
  beginTurnSpan("ensure_matrix_payload");
  try {
    if (session.matrix_payload?.structured?.day_master?.trim()) {
      return session;
    }
    const profileId =
      session.selected_stored_profile_id?.trim() ||
      session.agent_v2?.selected_profile_id?.trim() ||
      session.matrix_payload?.profile_id?.trim() ||
      profile?.id?.trim() ||
      null;
    const userProfile = profile ?? session.matrix_payload?.user_profile ?? null;
    if (!profileId || !userProfile?.birth) {
      return session;
    }
    try {
      const { buildMatrixPayloadFromProfile } =
        require("@/lib/poju/build-matrix-payload") as typeof import("@/lib/poju/build-matrix-payload");
      beginTurnSpan("bazi_local_rebuild");
      const payload = buildMatrixPayloadFromProfile(profileId, userProfile, {
        locale: locale ?? session.locked_output_locale ?? "zh",
        display_name: session.matrix_payload?.display_name,
      });
      endTurnSpan("bazi_local_rebuild");
      return {
        ...session,
        matrix_payload: payload,
        selected_stored_profile_id:
          session.selected_stored_profile_id?.trim() || profileId,
      };
    } catch {
      endTurnSpan("bazi_local_rebuild");
      return session;
    }
  } finally {
    endTurnSpan("ensure_matrix_payload");
  }
}

/**
 * Session-stable asOf for Ziwei fallback / fingerprint.
 * Prefer QA bind time, then session/DC created_at — never churn on ordinary
 * turn wall-clock alone.
 */
export function resolveStableQaZiweiAsOf(
  session: POJUSessionState,
  qa: PersonalAnalysisProfile | null | undefined,
  nowIso: string,
): string {
  const candidates = [
    qa?.calculated_at,
    session.created_at,
    session.decision_context?.created_at,
    nowIso,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c.trim();
  }
  return nowIso;
}

export type EffectiveQaChartModules = {
  session: POJUSessionState;
  qa: PersonalAnalysisProfile;
  structured: ProfileStructured | null;
  /** Ziwei text actually available to the model (bound or birth fallback). */
  ziwei_closed_set: string | null;
  ziwei_status: PersonalProfileContextAvailability["ziwei"];
  rebuild_failed: boolean;
  /** Fingerprint over structured + effective ziwei (same for build/evaluate/apply). */
  profile_hash: string | null;
};

/**
 * Single resolution of chart modules for Q&A PPI.
 * Effective ziwei includes birth fallback when the QA binding omitted it;
 * fingerprint always hashes that effective set (not binding-only).
 */
export function resolveEffectiveQaChartModules(
  session: POJUSessionState,
  nowIso: string,
): EffectiveQaChartModules {
  const { beginTurnSpan, endTurnSpan } =
    require("@/lib/poju/perf/turn-timing") as typeof import("@/lib/poju/perf/turn-timing");
  const bound = bindPersonalAnalysisProfile(session, nowIso);
  const qa = bound.personal_analysis_profile!;
  beginTurnSpan("resolve_structured_from_session");
  const resolved = resolveStructuredFromSession(bound);
  endTurnSpan("resolve_structured_from_session");

  let ziweiClosed = qa.ziwei_closed_set?.trim() ? qa.ziwei_closed_set : null;
  let ziweiStatus: PersonalProfileContextAvailability["ziwei"] = qa.data_availability.ziwei;
  const birth = bound.matrix_payload?.user_profile?.birth;
  if (!ziweiClosed && birth) {
    try {
      beginTurnSpan("ziwei_fact_pack");
      const { buildZiweiFactPack } =
        require("@/lib/ziwei/fact-pack") as typeof import("@/lib/ziwei/fact-pack");
      const { formatZiweiClosedSetForPrompt } =
        require("@/lib/ziwei/lab-ziwei") as typeof import("@/lib/ziwei/lab-ziwei");
      const asOf = resolveStableQaZiweiAsOf(bound, qa, nowIso);
      const block = formatZiweiClosedSetForPrompt(
        buildZiweiFactPack(birth, { asOf }),
      );
      endTurnSpan("ziwei_fact_pack");
      ziweiClosed = block.trim() ? block : null;
      ziweiStatus = ziweiClosed ? "available" : "incomplete";
    } catch {
      endTurnSpan("ziwei_fact_pack");
      ziweiStatus = "failed";
    }
  }

  return {
    session: bound,
    qa,
    structured: resolved.structured,
    ziwei_closed_set: ziweiClosed,
    ziwei_status: ziweiStatus === "failed" ? "failed" : ziweiStatus,
    rebuild_failed: resolved.rebuild_failed,
    profile_hash: qaPpiChartFingerprint({
      structured: resolved.structured,
      ziwei_closed_set: ziweiClosed,
    }),
  };
}

/**
 * Build the authority personal-profile payload for one adaptive turn.
 * Prefer matrix_payload.structured; rebuild from local birth calc when needed.
 */
export function buildPersonalProfileContext(
  session: POJUSessionState,
  nowIso: string,
): PersonalProfileContext {
  const { beginTurnSpan, endTurnSpan } = require("@/lib/poju/perf/turn-timing") as typeof import("@/lib/poju/perf/turn-timing");
  beginTurnSpan("build_personal_profile_context");
  try {
  const effective = resolveEffectiveQaChartModules(session, nowIso);
  const { qa, structured, ziwei_closed_set: ziweiClosed, ziwei_status: ziweiStatus } =
    effective;
  const matrix = effective.session.matrix_payload;
  const profileId =
    qa.profile_id ??
    session.selected_stored_profile_id ??
    session.agent_v2?.selected_profile_id ??
    matrix?.profile_id ??
    null;

  const birthPresent =
    Boolean(matrix?.user_profile?.birth) ||
    Boolean(session.birth_submitted_in_session) ||
    qa.birth_present;

  const baziStatus: PersonalProfileContextAvailability["bazi"] = structured?.day_master?.trim()
    ? "available"
    : birthPresent
      ? "incomplete"
      : "missing";

  const field_coverage = computePersonalProfileFieldCoverage({
    structured,
    ziwei_closed_set: ziweiClosed,
  });

  // Soft signal: birth claimed but BaZi authority incomplete. Does NOT mean
  // Ziwei is unusable — PPI stripping must use hasUsableLocalChartModule().
  const personalization_incomplete =
    birthPresent &&
    (baziStatus !== "available" ||
      effective.rebuild_failed ||
      !field_coverage.four_pillars ||
      !field_coverage.day_master);

  return {
    profile_id: profileId,
    profile_hash: effective.profile_hash,
    calculated_at: qa.calculated_at ?? nowIso,
    data_availability: {
      bazi: baziStatus,
      ziwei: ziweiStatus,
    },
    structured,
    ziwei_closed_set: ziweiClosed,
    field_coverage,
    personalization_incomplete,
    qa_binding: qa,
  };
  } finally {
    endTurnSpan("build_personal_profile_context");
  }
}

/** True when at least one local chart module has usable content for model PPI. */
export function hasUsableLocalChartModule(
  profile: Pick<
    PersonalProfileContext,
    "structured" | "ziwei_closed_set" | "data_availability" | "field_coverage"
  >,
): boolean {
  const structured = profile.structured;
  const hasBazi = Boolean(
    structured &&
      (structured.day_master?.trim() ||
        structured.four_pillars?.day ||
        structured.pattern?.trim() ||
        profile.field_coverage.day_master ||
        profile.data_availability.bazi === "available"),
  );
  const hasZiwei = Boolean(
    profile.ziwei_closed_set?.trim() ||
      profile.field_coverage.ziwei_closed_set ||
      profile.data_availability.ziwei === "available",
  );
  return hasBazi || hasZiwei;
}

/**
 * Resolve the Q&A PPI profile_hash using the same effective chart modules as
 * buildPersonalProfileContext (structured + bound/fallback ziwei).
 */
export function resolveQaPpiProfileHash(
  session: POJUSessionState,
  nowIso = new Date().toISOString(),
): string | null {
  return resolveEffectiveQaChartModules(session, nowIso).profile_hash;
}

function isNonEmptyChartValue(value: unknown): boolean {
  if (value == null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (typeof value === "number" || typeof value === "boolean") return true;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value as object).length > 0;
  return false;
}

/**
 * Whether a model-claimed source_fields path exists on the current local chart.
 * Walks structured nested paths segment-by-segment; rejects invented children.
 * Ziwei closed-set is a text blob — only the blob itself is a valid source path.
 */
export function localChartSourceFieldExists(
  profile: Pick<PersonalProfileContext, "structured" | "ziwei_closed_set">,
  field: string,
): boolean {
  const raw = field.trim();
  if (!raw) return false;
  let key = raw
    .replace(/^personal_profile\./i, "")
    .replace(/^profile\./i, "")
    .trim();
  if (/^structured\./i.test(key)) {
    key = key.replace(/^structured\./i, "");
  }
  const lower = key.toLowerCase();

  // Ziwei is a closed text set — no invented sub-paths.
  if (
    lower === "ziwei_closed_set" ||
    lower === "ziwei" ||
    lower === "ziwei_closed"
  ) {
    return Boolean(profile.ziwei_closed_set?.trim());
  }
  if (lower.startsWith("ziwei.") || lower.startsWith("ziwei_closed_set.")) {
    return false;
  }

  const structured = profile.structured;
  if (!structured) return false;

  const segments = key.split(".").map((s) => s.trim()).filter(Boolean);
  if (segments.length === 0) return false;

  let cursor: unknown = structured;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (cursor == null) return false;

    if (Array.isArray(cursor)) {
      // Only explicit numeric indices are valid; bare array path ends at prior segment.
      if (!/^\d+$/.test(seg)) return false;
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cursor.length) return false;
      cursor = cursor[idx];
      continue;
    }

    if (typeof cursor !== "object") return false;
    const record = cursor as Record<string, unknown>;

    // First-segment aliases
    if (i === 0 && !(seg in record)) {
      if (seg === "dayMaster" && "day_master" in record) {
        cursor = record.day_master;
        continue;
      }
      return false;
    }
    if (!(seg in record)) return false;
    cursor = record[seg];
  }

  return isNonEmptyChartValue(cursor);
}

export function allLocalChartSourceFieldsExist(
  profile: Pick<PersonalProfileContext, "structured" | "ziwei_closed_set">,
  fields: string[],
): boolean {
  if (!fields.length) return false;
  return fields.every((f) => localChartSourceFieldExists(profile, f));
}

export type QaRelevantTrait = {
  trait: string;
  basis_ref: string;
  relevance: string;
};

const CAREER_RE =
  /工作|职业|创业|离职|跳槽|事业|offer|career|job|business|resign|startup/i;
const REL_RE = /关系|婚姻|恋爱|家庭|合作|partner|relationship|family|marriage/i;
const MONEY_RE = /资金|预算|收入|钱|财务|money|budget|income|finance/i;

function decisionRelevanceBucket(question: string): string {
  if (CAREER_RE.test(question)) return "career_decision";
  if (REL_RE.test(question)) return "relationship_decision";
  if (MONEY_RE.test(question)) return "resource_decision";
  return "personal_development";
}

/**
 * Q&A-only slim personal features from local authority fields.
 * Never dumps full ProfileStructured / full Ziwei closed-set / glossary SSOT.
 *
 * Mapping discipline (independent review):
 * - Source fields may be locally true without making behavioral gloss authoritative.
 * - Only emit traits with an explicit, auditable traditional-structure reading.
 * - No reliable mapping → omit the trait (prefer status:none over speculative psychology).
 * - Never infer the user's real-world job / relationship / emotion / behavior from chart fields.
 */
export function buildQaRelevantTraits(input: {
  structured: ProfileStructured | null;
  decision_question: string;
  locale?: string;
}): QaRelevantTrait[] {
  const s = input.structured;
  if (!s?.day_master?.trim()) return [];
  const zh = (input.locale ?? "zh").toLowerCase().startsWith("zh");
  const relevance = decisionRelevanceBucket(input.decision_question);
  const traits: QaRelevantTrait[] = [];

  // Audited allowlist only — ProfileStrength SSOT:
  // lib/calculations/build-profile-structured.ts → "strong" | "balanced" | "weak".
  // Exact match after trim+lower; never includes(); never default unknown → balanced.
  // yong_shen / pattern vernacular mappings stay omitted until separately audited.
  const strengthTrait = mapAuditedStrengthTrait({
    raw: s.strength,
    zh,
    relevance,
  });
  if (strengthTrait) traits.push(strengthTrait);

  // Hard cap — Q&A needs a few decision-relevant traits, not a chart dump.
  return traits.slice(0, 2);
}

/**
 * Map local ProfileStrength enum → epistemic structural label.
 * Unknown / empty / invalid / negation-like strings → no trait.
 */
function mapAuditedStrengthTrait(input: {
  raw: ProfileStructured["strength"] | string | null | undefined;
  zh: boolean;
  relevance: string;
}): QaRelevantTrait | null {
  const v = String(input.raw ?? "").trim().toLowerCase();
  if (!v) return null;

  // Set.has — never Object `in` (prototype chain would admit constructor/toString/…).
  const allowed = new Set<ProfileStrength>(["strong", "weak", "balanced"]);
  if (!allowed.has(v as ProfileStrength)) return null;
  const strength = v as ProfileStrength;

  if (strength === "strong") {
    return {
      trait: input.zh
        ? "本地结构标签：日主身旺（传统强弱判断；不是已确认的现实行为）"
        : "Local structural tag: day-master strong (traditional strength label; not verified real-world behavior)",
      basis_ref: "structured.strength",
      relevance: input.relevance,
    };
  }
  if (strength === "weak") {
    return {
      trait: input.zh
        ? "本地结构标签：日主身弱（传统强弱判断；不是已确认的现实行为）"
        : "Local structural tag: day-master weak (traditional strength label; not verified real-world behavior)",
      basis_ref: "structured.strength",
      relevance: input.relevance,
    };
  }
  return {
    trait: input.zh
      ? "本地结构标签：日主强弱大致中和（传统结构标签；不是已确认的现实行为）"
      : "Local structural tag: day-master roughly balanced (traditional label; not verified real-world behavior)",
    basis_ref: "structured.strength",
    relevance: input.relevance,
  };
}

/**
 * Compact JSON for Understanding / Q&A model prompts.
 * When personalization is incomplete, never ship partial chart fields — only readiness metadata.
 * When ready: ship slim relevant_traits only (not full structured / ziwei closed-set).
 */
export function personalProfileContextForPrompt(
  ctx: PersonalProfileContext,
  opts?: { decision_question?: string; locale?: string },
): Record<string, unknown> {
  if (ctx.personalization_incomplete) {
    return {
      status: "none",
      personalization_incomplete: true,
      birth_submitted: true,
      personal_analysis_ready: false,
      data_availability: ctx.data_availability,
      field_coverage: ctx.field_coverage,
      relevant_traits: [],
      gate_note:
        "personal analysis not ready; do not use chart conclusions this turn",
    };
  }

  const decision_question = opts?.decision_question?.trim() || "";
  const traits = buildQaRelevantTraits({
    structured: ctx.structured,
    decision_question,
    locale: opts?.locale,
  });

  if (!traits.length) {
    return {
      status: "none",
      profile_hash: ctx.profile_hash,
      personal_analysis_ready: true,
      personalization_incomplete: false,
      data_availability: ctx.data_availability,
      relevant_traits: [],
      note: "no decision-relevant personal traits selected for this turn",
    };
  }

  return {
    status: "available",
    profile_hash: ctx.profile_hash,
    personal_analysis_ready: true,
    personalization_incomplete: false,
    data_availability: {
      bazi: ctx.data_availability.bazi,
      ziwei: ctx.data_availability.ziwei === "available" ? "available" : ctx.data_availability.ziwei,
    },
    relevant_traits: traits,
    note: "Q&A slim traits only — not full chart / glossary; do not invent RealityFacts from traits",
  };
}
