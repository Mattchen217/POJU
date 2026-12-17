import type { GetBaziChartOutput } from "shunshi-bazi-core";

import {
  computeLocalShenShaForPillars,
  mergeShenSha,
  shenShaListToI18nKeys,
  type PillarKey,
} from "@/lib/calculations/bazi-shensha-local";
import { getLifeStage, getLifeStageI18nKey } from "@/lib/calculations/chang-sheng";
import {
  calcDaYun,
  lunarGenderFromBirth,
  parseTrueSolarTimeString,
  type DaYunEntry,
} from "@/lib/calculations/lunar-dayun";
import {
  computeYongshenAnalysis,
  yongshenToDiagnosisElements,
  type YongshenAnalysis,
} from "@/lib/calculations/yongshen-heuristic";
import { inferPatternHeuristic } from "@/lib/calculations/pattern-heuristic";
import { resolveProfilePatternSelection } from "@/lib/calculations/pattern-authority";
import type { UserProfile } from "@/lib/profile/types";

export type ProfileStrength = "strong" | "balanced" | "weak";

export type PillarDetail = {
  ganzhi: string;
  stem: string;
  branch: string;
  ten_god: string;
  hidden_stems: string[];
  shen_sha: string[];
  /** 十二长生 i18n key, e.g. bazi.life_stage.changsheng */
  life_stage?: string;
  /** 十二长生 Han label for fallback display */
  life_stage_han?: string;
  /** 神煞 i18n keys aligned with shen_sha */
  stars?: string[];
};

export type BaziPillarEnrichment = {
  life_stage: string;
  stars: string[];
};

export type BaziEnrichment = {
  gender_label: string;
  pillars: Record<PillarKey, BaziPillarEnrichment>;
  yongshen_analysis: YongshenAnalysis;
};

export type ProfileDataAvailability = {
  pillars_detail: boolean;
  da_yun: boolean;
  bazi_enrichment: boolean;
};

/** Which local authority produced structured.pattern (PFA Phase-1-FU1). */
export type ProfilePatternAuthority =
  | "heuristic"
  | "diagnosis"
  | "fallback_default";

/** Structured pattern semantics retained from inferPatternHeuristic (PFA Phase-1). */
export type ProfilePatternStructure = {
  id: string;
  concepts: string[];
  relation: string;
  qualification: string | null;
  source_fields: string[];
};

export type ProfileStructured = {
  day_master: string;
  pattern: string;
  /** Authority for `pattern` string — must agree with whether `pattern_structure` is present. */
  pattern_authority?: ProfilePatternAuthority;
  /**
   * Present only when `pattern_authority === "heuristic"` (or diagnosis text
   * exactly equals the heuristic label). Never attach a conflicting heuristic.
   */
  pattern_structure?: ProfilePatternStructure;
  yong_shen: string;
  xi_shen: string[];
  ji_shen: string[];
  strength: ProfileStrength;
  four_pillars: {
    year: string;
    month: string;
    day: string;
    hour: string;
  };
  /**
   * Same-path source used to fill `four_pillars` (never mixed across sources).
   * `profile_bazi_fallback` is not fresh chart detail — consumers must not treat
   * it as verified complete 柱位详细 authority.
   */
  four_pillars_authority?: FourPillarsAuthoritySource;
  /** Per-pillar 十神 / 藏干 / 神煞 from shunshi chart + local enrichment. */
  pillars_detail?: {
    year: PillarDetail;
    month: PillarDetail;
    day: PillarDetail;
    hour: PillarDetail;
  };
  da_yun: DaYunEntry[];
  /** Gender, life stages, merged 神煞, 喜用神 — i18n-keyed payload for UI/LLM. */
  bazi_enrichment?: BaziEnrichment;
  /** When false, LLM must not invent that dimension (see data_availability). */
  data_availability: ProfileDataAvailability;
};

const WU_XING_KEYS = ["金", "木", "水", "火", "土"] as const;

type WuXingScores = Partial<Record<(typeof WU_XING_KEYS)[number], { 分值: number; 占比?: string }>> & {
  日主五行?: string;
};

/** Derive 强弱 from shunshi 五行分值 (chart has no explicit 身强/身弱 field). */
export function extractStrengthFromShunshiChart(chart: GetBaziChartOutput): ProfileStrength {
  const scores = chart.八字?.五行分值 as WuXingScores | undefined;
  const dmElement = scores?.日主五行 as (typeof WU_XING_KEYS)[number] | undefined;
  if (!scores || !dmElement || typeof scores[dmElement]?.分值 !== "number") {
    return "balanced";
  }

  const dmScore = scores[dmElement]!.分值;
  const allScores = WU_XING_KEYS.map((k) => scores[k]?.分值 ?? 0);
  const avg = allScores.reduce((sum, n) => sum + n, 0) / WU_XING_KEYS.length;

  if (dmScore >= avg * 1.15) return "strong";
  if (dmScore <= avg * 0.85) return "weak";
  return "balanced";
}

export function genderLabelKey(gender: "M" | "F"): string {
  return gender === "M" ? "bazi.gender.qian" : "bazi.gender.kun";
}

function resolveTrueSolarTime(
  profile: UserProfile,
  chart?: GetBaziChartOutput,
): ReturnType<typeof parseTrueSolarTimeString> | null {
  const tstRaw = chart?.真太阳时?.真太阳时;
  if (tstRaw) return parseTrueSolarTimeString(tstRaw);

  const meta = profile.tst_meta ?? profile.birth.tst_meta;
  if (meta?.true_solar_date && meta?.true_solar_time) {
    return parseTrueSolarTimeString(`${meta.true_solar_date} ${meta.true_solar_time}`);
  }

  return null;
}

function extractPillarDetail(raw: unknown): PillarDetail | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  const ganzhi = String(p.干支 ?? "");
  if (!ganzhi) return null;
  return {
    ganzhi,
    stem: String(p.天干 ?? ganzhi.charAt(0)),
    branch: String(p.地支 ?? ganzhi.charAt(1)),
    ten_god: String(p.主星 ?? ""),
    hidden_stems: Array.isArray(p.藏干) ? p.藏干.map(String) : [],
    shen_sha: Array.isArray(p.神煞) ? p.神煞.map(String) : [],
  };
}

function extractPillarsDetail(chart?: GetBaziChartOutput): ProfileStructured["pillars_detail"] {
  const raw = chart?.八字?.柱位详细 as Record<string, unknown> | undefined;
  if (!raw) return undefined;
  const year = extractPillarDetail(raw.年柱);
  const month = extractPillarDetail(raw.月柱);
  const day = extractPillarDetail(raw.日柱);
  const hour = extractPillarDetail(raw.时柱);
  if (!year || !month || !day || !hour) return undefined;
  return { year, month, day, hour };
}

function enrichPillarsWithBaziFields(
  pillars: NonNullable<ProfileStructured["pillars_detail"]>,
  dayMasterStem: string,
): NonNullable<ProfileStructured["pillars_detail"]> {
  const branches = {
    year: pillars.year.branch,
    month: pillars.month.branch,
    day: pillars.day.branch,
    hour: pillars.hour.branch,
  };
  const stems = {
    year: pillars.year.stem,
    month: pillars.month.stem,
    day: pillars.day.stem,
    hour: pillars.hour.stem,
  };

  const localShenSha = computeLocalShenShaForPillars({
    dayMasterStem,
    branches,
    stems,
    yearBranch: pillars.year.branch,
    dayBranch: pillars.day.branch,
    monthBranch: pillars.month.branch,
  });

  const keys: PillarKey[] = ["year", "month", "day", "hour"];
  const enriched = { ...pillars };

  for (const key of keys) {
    const p = enriched[key];
    const stageHan = getLifeStage(dayMasterStem, p.branch);
    const stageKey = getLifeStageI18nKey(dayMasterStem, p.branch);
    const mergedSha = mergeShenSha(p.shen_sha, localShenSha[key]);
    enriched[key] = {
      ...p,
      life_stage: stageKey ?? undefined,
      life_stage_han: stageHan ?? undefined,
      shen_sha: mergedSha,
      stars: shenShaListToI18nKeys(mergedSha),
    };
  }

  return enriched;
}

/** Where `four_pillars` ganzhi strings were taken from (never mixed across sources). */
export type FourPillarsAuthoritySource =
  | "pillars_detail"
  | "chart_zhuwei_detail"
  | "profile_bazi_fallback";

function chartZhuweiComplete(
  chart?: GetBaziChartOutput,
): Record<string, { 干支?: string } | undefined> | null {
  const raw = chart?.八字?.柱位详细 as
    | Record<string, { 干支?: string } | undefined>
    | undefined;
  if (
    raw?.年柱?.干支 &&
    raw?.月柱?.干支 &&
    raw?.日柱?.干支 &&
    raw?.时柱?.干支
  ) {
    return raw;
  }
  return null;
}

/**
 * Authority for ganzhi strings: chart `柱位详细` → `pillars_detail.*.ganzhi`.
 * Never prefer a possibly-stale `profile.bazi` when detail is present — that
 * split caused four_pillars.hour vs pillars_detail.hour conflicts (e.g. 壬辰 vs 癸巳).
 *
 * Partial chart pillars are **not** mixed with profile.bazi: either all four
 * come from one complete chart/detail source, or all four fall back to profile.bazi.
 */
export function resolveFourPillarsAuthoritySource(input: {
  pillars_detail?: ProfileStructured["pillars_detail"];
  chart?: GetBaziChartOutput;
}): FourPillarsAuthoritySource {
  if (input.pillars_detail) return "pillars_detail";
  if (chartZhuweiComplete(input.chart)) return "chart_zhuwei_detail";
  return "profile_bazi_fallback";
}

export function fourPillarsFromChartAuthority(input: {
  pillars_detail?: ProfileStructured["pillars_detail"];
  chart?: GetBaziChartOutput;
  profile: UserProfile;
}): ProfileStructured["four_pillars"] {
  if (input.pillars_detail) {
    return {
      year: input.pillars_detail.year.ganzhi,
      month: input.pillars_detail.month.ganzhi,
      day: input.pillars_detail.day.ganzhi,
      hour: input.pillars_detail.hour.ganzhi,
    };
  }
  const raw = chartZhuweiComplete(input.chart);
  if (raw) {
    return {
      year: raw.年柱!.干支!,
      month: raw.月柱!.干支!,
      day: raw.日柱!.干支!,
      hour: raw.时柱!.干支!,
    };
  }
  return {
    year: input.profile.bazi.yearPillar,
    month: input.profile.bazi.monthPillar,
    day: input.profile.bazi.dayPillar,
    hour: input.profile.bazi.hourPillar,
  };
}

/**
 * Align cached structured.four_pillars to pillars_detail when both exist, and
 * stamp `four_pillars_authority` from the same rule used at build time.
 */
export function reconcileStructuredFourPillars(
  structured: ProfileStructured,
): ProfileStructured {
  const d = structured.pillars_detail;
  if (!d) {
    // Preserve explicit non-detail authorities (e.g. chart_zhuwei_detail from
    // the same fourPillarsFromChartAuthority path). Default missing → fallback.
    if (
      structured.four_pillars_authority === "profile_bazi_fallback" ||
      structured.four_pillars_authority === "chart_zhuwei_detail"
    ) {
      return structured;
    }
    return {
      ...structured,
      four_pillars_authority: "profile_bazi_fallback",
    };
  }
  const next = {
    year: d.year.ganzhi,
    month: d.month.ganzhi,
    day: d.day.ganzhi,
    hour: d.hour.ganzhi,
  };
  const pillarsMatch =
    structured.four_pillars.year === next.year &&
    structured.four_pillars.month === next.month &&
    structured.four_pillars.day === next.day &&
    structured.four_pillars.hour === next.hour;
  if (pillarsMatch && structured.four_pillars_authority === "pillars_detail") {
    return structured;
  }
  return {
    ...structured,
    four_pillars: next,
    four_pillars_authority: "pillars_detail",
  };
}

/** True when four_pillars ganzhi strings match pillars_detail (or detail absent). */
export function fourPillarsAgreeWithDetail(
  structured: ProfileStructured,
): boolean {
  const d = structured.pillars_detail;
  if (!d) return true;
  return (
    structured.four_pillars.year === d.year.ganzhi &&
    structured.four_pillars.month === d.month.ganzhi &&
    structured.four_pillars.day === d.day.ganzhi &&
    structured.four_pillars.hour === d.hour.ganzhi
  );
}

function buildBaziEnrichment(
  profile: UserProfile,
  pillars: NonNullable<ProfileStructured["pillars_detail"]>,
  yongshen: YongshenAnalysis,
): BaziEnrichment {
  const keys: PillarKey[] = ["year", "month", "day", "hour"];
  const pillarEnrichment = {} as Record<PillarKey, BaziPillarEnrichment>;

  for (const key of keys) {
    const p = pillars[key];
    pillarEnrichment[key] = {
      life_stage: p.life_stage ?? "",
      stars: p.stars ?? [],
    };
  }

  return {
    gender_label: genderLabelKey(profile.birth.gender),
    pillars: pillarEnrichment,
    yongshen_analysis: yongshen,
  };
}

/** Pure-code structured payload: shunshi 四柱/诊断 + lunar 大运 + local Bazi enrichment. */
export function buildProfileStructured(input: {
  profile: UserProfile;
  chart?: GetBaziChartOutput;
}): ProfileStructured {
  const { profile, chart } = input;

  const yongshen = chart ? computeYongshenAnalysis(chart) : null;
  const yongshenDiag = yongshen ? yongshenToDiagnosisElements(yongshen) : null;

  const favorable =
    yongshenDiag?.favorableElements.length
      ? yongshenDiag.favorableElements
      : (profile.diagnosis.favorableElements ?? []);
  const challenging =
    yongshenDiag?.challengingElements.length
      ? yongshenDiag.challengingElements
      : (profile.diagnosis.challengingElements ?? []);

  const trueSolar = resolveTrueSolarTime(profile, chart);
  const da_yun =
    trueSolar != null
      ? calcDaYun({
          trueSolarTime: trueSolar,
          gender: lunarGenderFromBirth(profile.birth.gender),
        })
      : [];

  let pillars_detail = extractPillarsDetail(chart);
  const dayMasterStem =
    pillars_detail?.day.stem ?? profile.diagnosis.dayMaster.charAt(0) ?? profile.bazi.dayPillar.charAt(0);

  if (pillars_detail && dayMasterStem) {
    pillars_detail = enrichPillarsWithBaziFields(pillars_detail, dayMasterStem);
  }

  const strength: ProfileStrength = yongshen?.status_strength ?? (chart ? extractStrengthFromShunshiChart(chart) : "balanced");

  const tenGodsForPattern = pillars_detail
    ? [pillars_detail.year, pillars_detail.month, pillars_detail.day, pillars_detail.hour]
        .map((p) => String(p.ten_god ?? "").trim())
        .filter((g) => g && g !== "日主")
    : [];
  const patternHeuristic =
    tenGodsForPattern.length > 0
      ? inferPatternHeuristic({ tenGods: tenGodsForPattern, strength })
      : null;
  const diagnosisPattern = String(profile.diagnosis.patternSummary ?? "").trim();
  const {
    pattern,
    pattern_authority,
    pattern_structure,
  } = resolveProfilePatternSelection({
    diagnosisPattern,
    patternHeuristic,
  });

  const bazi_enrichment =
    pillars_detail && yongshen
      ? buildBaziEnrichment(profile, pillars_detail, yongshen)
      : chart && yongshen
        ? {
            gender_label: genderLabelKey(profile.birth.gender),
            pillars: {
              year: { life_stage: "", stars: [] },
              month: { life_stage: "", stars: [] },
              day: { life_stage: "", stars: [] },
              hour: { life_stage: "", stars: [] },
            },
            yongshen_analysis: yongshen,
          }
        : undefined;

  const four_pillars_authority = resolveFourPillarsAuthoritySource({
    pillars_detail,
    chart,
  });
  return {
    day_master: profile.diagnosis.dayMaster,
    pattern,
    pattern_authority,
    ...(pattern_structure ? { pattern_structure } : {}),
    yong_shen: favorable[0] ?? profile.diagnosis.dayMaster,
    xi_shen: favorable.length > 1 ? favorable.slice(1) : favorable,
    ji_shen: challenging,
    strength,
    four_pillars: fourPillarsFromChartAuthority({
      pillars_detail,
      chart,
      profile,
    }),
    four_pillars_authority,
    pillars_detail,
    da_yun,
    bazi_enrichment,
    data_availability: {
      pillars_detail: Boolean(pillars_detail),
      da_yun: da_yun.length > 0,
      bazi_enrichment: Boolean(bazi_enrichment),
    },
  };
}
