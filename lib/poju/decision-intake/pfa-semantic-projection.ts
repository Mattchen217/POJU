/**
 * PFA Phase-1 — deterministic semantic projection of local chart facts.
 *
 * Layer model:
 * 1. Raw ProfileStructured / ziwei (unchanged facts)
 * 2. semantic_interpretation (code-owned concept/element/relation IDs)
 * 3. allowed_term_manifest (SSOT-backed term_id whitelist for this turn)
 *
 * Model must not invent term IDs or re-parse Chinese connective prose.
 */

import type { ProfileStructured } from "@/lib/calculations/build-profile-structured";
import { inferPatternHeuristic } from "@/lib/calculations/pattern-heuristic";
import {
  EARTHLY_BRANCHES,
  HEAVENLY_STEMS,
  getStemInfo,
} from "@/lib/poju/bazi-matrix-mappings";
import {
  glossOf,
  pojuTermBySlug,
  pojuTermByTraditional,
  termOf,
} from "@/lib/glossary/pojulife-terms";

export type PfaConceptType =
  | "day_master"
  | "stem"
  | "branch"
  | "element"
  | "strength"
  | "role"
  | "ten_god"
  | "ten_god_class"
  | "pattern_relation"
  | "decade"
  | "shen_sha"
  | "life_stage"
  | "other";

export type PfaAllowedTerm = {
  term_id: string;
  source_fields: string[];
  localized_name: string;
  localized_definition: string;
  concept_type: PfaConceptType;
};

export type PfaUnresolvedTerm = {
  raw: string;
  source_fields: string[];
  reason: string;
};

export type PfaSemanticRoleBinding = {
  role_term_id: string;
  element_term_id: string | null;
  source_fields: string[];
};

export type PfaSemanticPattern = {
  pattern_id: string | null;
  concepts: string[];
  relation: string | null;
  qualification: string | null;
  source_fields: string[];
  /** True when only Chinese pattern prose exists without structured IDs. */
  unresolved: boolean;
  unresolved_reason?: string;
};

export type PfaSemanticDayMaster = {
  concept_term_id: "day_master";
  stem_term_id: string | null;
  element_term_id: string | null;
  source_fields: string[];
  unresolved: boolean;
  unresolved_reason?: string;
};

export type PfaSemanticPillar = {
  pillar: "year" | "month" | "day" | "hour";
  stem_term_id: string | null;
  branch_term_id: string | null;
  ten_god_term_id: string | null;
  hidden_stem_term_ids: string[];
  shen_sha_term_ids: string[];
  life_stage_term_id: string | null;
  source_fields: string[];
};

export type PfaSemanticDaYun = {
  index: number;
  stem_term_id: string | null;
  branch_term_id: string | null;
  ganzhi_raw: string;
  start_age: number | null;
  start_year: number | null;
  source_fields: string[];
};

export type PfaSemanticInterpretation = {
  day_master: PfaSemanticDayMaster | null;
  strength: {
    term_id: string | null;
    enum_value: string | null;
    source_fields: string[];
  } | null;
  pattern: PfaSemanticPattern | null;
  roles: {
    yong_shen: PfaSemanticRoleBinding | null;
    xi_shen: PfaSemanticRoleBinding[];
    ji_shen: PfaSemanticRoleBinding[];
  };
  pillars: PfaSemanticPillar[];
  da_yun: PfaSemanticDaYun[];
  unresolved: PfaUnresolvedTerm[];
};

export type PfaSemanticProjection = {
  semantic_interpretation: PfaSemanticInterpretation;
  allowed_term_manifest: PfaAllowedTerm[];
};

const STEM_TO_SLUG: Record<string, string> = {
  甲: "stem_jia",
  乙: "stem_yi",
  丙: "stem_bing",
  丁: "stem_ding",
  戊: "stem_wu",
  己: "stem_ji",
  庚: "stem_geng",
  辛: "stem_xin",
  壬: "stem_ren",
  癸: "stem_gui",
};

const BRANCH_TO_SLUG: Record<string, string> = {
  子: "branch_zi",
  丑: "branch_chou",
  寅: "branch_yin",
  卯: "branch_mao",
  辰: "branch_chen",
  巳: "branch_si",
  午: "branch_wu",
  未: "branch_wei",
  申: "branch_shen",
  酉: "branch_you",
  戌: "branch_xu",
  亥: "branch_hai",
};

const ELEMENT_TO_SLUG: Record<string, string> = {
  木: "wood",
  火: "fire",
  土: "earth",
  金: "metal",
  水: "water",
  wood: "wood",
  fire: "fire",
  earth: "earth",
  metal: "metal",
  water: "water",
  Wood: "wood",
  Fire: "fire",
  Earth: "earth",
  Metal: "metal",
  Water: "water",
};

const STRENGTH_TO_SLUG: Record<string, string> = {
  strong: "strong_self",
  weak: "weak_self",
  balanced: "balanced_self",
};

const TEN_GOD_TRAD_TO_SLUG: Record<string, string> = {
  正印: "zheng_yin",
  偏印: "pian_yin",
  正财: "zheng_cai",
  偏财: "pian_cai",
  正官: "zheng_guan",
  七杀: "qi_sha",
  食神: "shi_shen",
  伤官: "shang_guan",
  比肩: "bi_jian",
  劫财: "jie_cai",
  日主: "day_master",
};

function normalizeLocale(locale: string): string {
  const raw = locale.trim().toLowerCase();
  if (raw.startsWith("zh")) return "zh";
  if (raw.startsWith("es")) return "es";
  if (raw.startsWith("fr")) return "fr";
  if (raw.startsWith("de")) return "de";
  if (raw.startsWith("en")) return "en";
  return "en";
}

function elementSlugFromAny(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  if (ELEMENT_TO_SLUG[s]) return ELEMENT_TO_SLUG[s];
  // Compact values like "water" already covered; Han compound "用水" → last element char.
  const last = s.charAt(s.length - 1);
  return ELEMENT_TO_SLUG[last] ?? null;
}

function stemSlug(raw: string): string | null {
  const ch = String(raw ?? "").trim().charAt(0);
  if (!ch) return null;
  const slug = STEM_TO_SLUG[ch];
  if (slug && pojuTermBySlug(slug)) return slug;
  return null;
}

function branchSlug(raw: string): string | null {
  const ch = String(raw ?? "").trim().charAt(0);
  if (!ch) return null;
  const slug = BRANCH_TO_SLUG[ch];
  if (slug && pojuTermBySlug(slug)) return slug;
  return null;
}

function tenGodSlug(raw: string): string | null {
  const t = String(raw ?? "").trim();
  if (!t || t === "日主") return t === "日主" ? "day_master" : null;
  if (TEN_GOD_TRAD_TO_SLUG[t] && pojuTermBySlug(TEN_GOD_TRAD_TO_SLUG[t])) {
    return TEN_GOD_TRAD_TO_SLUG[t];
  }
  const byTrad = pojuTermByTraditional(t, "bazi");
  if (byTrad?.slug) return byTrad.slug;
  return null;
}

function elementFromStem(stem: string): string | null {
  const info = getStemInfo(stem);
  if (!info) return null;
  return ELEMENT_TO_SLUG[info.element] ?? null;
}

function addManifest(
  map: Map<string, PfaAllowedTerm>,
  term_id: string,
  source_fields: string[],
  concept_type: PfaConceptType,
  locale: string,
): boolean {
  if (!term_id) return false;
  const term = pojuTermBySlug(term_id);
  if (!term) return false;
  const name = termOf(term_id, locale);
  const def = glossOf(term_id, locale);
  if (!name || !def) return false;
  const prev = map.get(term_id);
  if (prev) {
    const merged = new Set([...prev.source_fields, ...source_fields]);
    prev.source_fields = [...merged];
    return true;
  }
  map.set(term_id, {
    term_id,
    source_fields: [...new Set(source_fields)],
    localized_name: name,
    localized_definition: def,
    concept_type,
  });
  return true;
}

function pushUnresolved(
  list: PfaUnresolvedTerm[],
  raw: string,
  source_fields: string[],
  reason: string,
): void {
  const t = raw.trim();
  if (!t) return;
  if (list.some((u) => u.raw === t && u.reason === reason)) return;
  list.push({ raw: t, source_fields, reason });
}

/**
 * Build semantic_interpretation + allowed_term_manifest from local structured chart.
 * Does not mutate ProfileStructured. Ziwei remains in raw projection separately.
 */
export function buildPfaSemanticProjection(input: {
  structured: ProfileStructured | null | undefined;
  locale: string;
}): PfaSemanticProjection {
  const locale = normalizeLocale(input.locale);
  const structured = input.structured ?? null;
  const unresolved: PfaUnresolvedTerm[] = [];
  const manifest = new Map<string, PfaAllowedTerm>();

  if (!structured) {
    return {
      semantic_interpretation: {
        day_master: null,
        strength: null,
        pattern: null,
        roles: { yong_shen: null, xi_shen: [], ji_shen: [] },
        pillars: [],
        da_yun: [],
        unresolved: [],
      },
      allowed_term_manifest: [],
    };
  }

  // --- Day master ---
  const dayStemRaw =
    structured.pillars_detail?.day?.stem?.trim() ||
    structured.day_master?.trim()?.charAt(0) ||
    "";
  const dayStemId = stemSlug(dayStemRaw);
  const dayElementId = dayStemId
    ? elementFromStem(dayStemRaw)
    : elementSlugFromAny(structured.day_master);
  const dayFields = [
    "structured.day_master",
    ...(structured.pillars_detail ? ["structured.pillars_detail.day.stem"] : []),
  ];
  let dayMaster: PfaSemanticDayMaster | null = null;
  if (structured.day_master?.trim() || dayStemRaw) {
    const okConcept = addManifest(manifest, "day_master", dayFields, "day_master", locale);
    if (dayStemId) addManifest(manifest, dayStemId, dayFields, "stem", locale);
    if (dayElementId) addManifest(manifest, dayElementId, dayFields, "element", locale);
    dayMaster = {
      concept_term_id: "day_master",
      stem_term_id: dayStemId,
      element_term_id: dayElementId,
      source_fields: dayFields,
      unresolved: !okConcept || !dayStemId || !dayElementId,
      unresolved_reason:
        !okConcept || !dayStemId || !dayElementId
          ? "day_master_incomplete_mapping"
          : undefined,
    };
    if (!dayStemId && dayStemRaw) {
      pushUnresolved(unresolved, dayStemRaw, dayFields, "stem_unmapped");
    }
  }

  // --- Strength ---
  const strengthSlug = STRENGTH_TO_SLUG[structured.strength] ?? null;
  const strengthFields = ["structured.strength"];
  if (strengthSlug) {
    addManifest(manifest, strengthSlug, strengthFields, "strength", locale);
  } else if (structured.strength) {
    pushUnresolved(unresolved, structured.strength, strengthFields, "strength_unmapped");
  }
  const strength = {
    term_id: strengthSlug,
    enum_value: structured.strength ?? null,
    source_fields: strengthFields,
  };

  // --- Pattern ---
  let pattern: PfaSemanticPattern | null = null;
  const patternFields = [
    "structured.pattern",
    ...(structured.pattern_structure
      ? ["structured.pattern_structure"]
      : ["structured.pillars_detail", "structured.strength"]),
  ];
  if (structured.pattern_structure?.id) {
    const ps = structured.pattern_structure;
    for (const c of ps.concepts) {
      if (!addManifest(manifest, c, ps.source_fields?.length ? ps.source_fields : patternFields, "ten_god_class", locale)) {
        pushUnresolved(unresolved, c, patternFields, "pattern_concept_unmapped");
      }
    }
    pattern = {
      pattern_id: ps.id,
      concepts: [...ps.concepts],
      relation: ps.relation,
      qualification: ps.qualification,
      source_fields: ps.source_fields?.length ? [...ps.source_fields] : patternFields,
      unresolved: false,
    };
  } else if (structured.pillars_detail) {
    const tenGods = ["year", "month", "day", "hour"]
      .map((k) => structured.pillars_detail![k as keyof typeof structured.pillars_detail])
      .map((p) => String(p?.ten_god ?? "").trim())
      .filter((g) => g && g !== "日主");
    if (tenGods.length > 0) {
      const heur = inferPatternHeuristic({
        tenGods,
        strength: structured.strength,
      });
      for (const c of heur.concepts) {
        if (!addManifest(manifest, c, patternFields, "ten_god_class", locale)) {
          pushUnresolved(unresolved, c, patternFields, "pattern_concept_unmapped");
        }
      }
      pattern = {
        pattern_id: heur.id,
        concepts: [...heur.concepts],
        relation: heur.relation,
        qualification: heur.qualification,
        source_fields: patternFields,
        unresolved: false,
      };
    }
  } else if (structured.pattern?.trim()) {
    pattern = {
      pattern_id: null,
      concepts: [],
      relation: null,
      qualification: null,
      source_fields: ["structured.pattern"],
      unresolved: true,
      unresolved_reason: "pattern_prose_without_structure",
    };
    pushUnresolved(
      unresolved,
      structured.pattern,
      ["structured.pattern"],
      "pattern_prose_without_structure",
    );
  }

  // --- Yong / Xi / Ji roles ---
  const yongAnalysis = structured.bazi_enrichment?.yongshen_analysis;
  const yongElement =
    (yongAnalysis?.elements_han?.[0]
      ? elementSlugFromAny(yongAnalysis.elements_han[0])
      : null) ?? elementSlugFromAny(structured.yong_shen);
  const yongFields = [
    "structured.yong_shen",
    ...(yongAnalysis
      ? [
          "structured.bazi_enrichment.yongshen_analysis.elements_han",
          "structured.bazi_enrichment.yongshen_analysis.elements",
        ]
      : []),
  ];
  let yong_shen: PfaSemanticRoleBinding | null = null;
  if (structured.yong_shen?.trim() || yongElement) {
    addManifest(manifest, "yong_shen", yongFields, "role", locale);
    if (yongElement) addManifest(manifest, yongElement, yongFields, "element", locale);
    else if (structured.yong_shen?.trim()) {
      pushUnresolved(unresolved, structured.yong_shen, yongFields, "yong_element_unmapped");
    }
    yong_shen = {
      role_term_id: "yong_shen",
      element_term_id: yongElement,
      source_fields: yongFields,
    };
  }

  const xi_shen: PfaSemanticRoleBinding[] = [];
  const xiElementsFromAnalysis =
    yongAnalysis?.elements_han?.slice(1)?.map((e) => elementSlugFromAny(e)).filter(Boolean) ??
    [];
  const xiSources =
    xiElementsFromAnalysis.length > 0
      ? xiElementsFromAnalysis
      : (structured.xi_shen ?? [])
          .map((e) => elementSlugFromAny(e))
          .filter(Boolean);
  const xiFields = [
    "structured.xi_shen",
    ...(yongAnalysis
      ? ["structured.bazi_enrichment.yongshen_analysis.elements_han"]
      : []),
  ];
  for (const el of xiSources as string[]) {
    addManifest(manifest, "favorable_element", xiFields, "role", locale);
    addManifest(manifest, el, xiFields, "element", locale);
    xi_shen.push({
      role_term_id: "favorable_element",
      element_term_id: el,
      source_fields: xiFields,
    });
  }

  const ji_shen: PfaSemanticRoleBinding[] = [];
  const jiElements =
    (yongAnalysis?.ji_elements_han?.length
      ? yongAnalysis.ji_elements_han.map((e) => elementSlugFromAny(e))
      : (structured.ji_shen ?? []).map((e) => elementSlugFromAny(e))
    ).filter(Boolean) as string[];
  const jiFields = [
    "structured.ji_shen",
    ...(yongAnalysis
      ? ["structured.bazi_enrichment.yongshen_analysis.ji_elements_han"]
      : []),
  ];
  for (const el of jiElements) {
    addManifest(manifest, "unfavorable_element", jiFields, "role", locale);
    addManifest(manifest, el, jiFields, "element", locale);
    ji_shen.push({
      role_term_id: "unfavorable_element",
      element_term_id: el,
      source_fields: jiFields,
    });
  }

  // --- Pillars ---
  const pillars: PfaSemanticPillar[] = [];
  const pillarKeys = ["year", "month", "day", "hour"] as const;
  if (structured.pillars_detail) {
    for (const key of pillarKeys) {
      const p = structured.pillars_detail[key];
      const base = `structured.pillars_detail.${key}`;
      const fields = [
        `${base}.stem`,
        `${base}.branch`,
        `${base}.ten_god`,
        `${base}.hidden_stems`,
        `${base}.shen_sha`,
      ];
      const stemId = stemSlug(p.stem);
      const branchId = branchSlug(p.branch);
      const tenGodId = tenGodSlug(p.ten_god);
      if (stemId) addManifest(manifest, stemId, [`${base}.stem`], "stem", locale);
      else if (p.stem) pushUnresolved(unresolved, p.stem, [`${base}.stem`], "stem_unmapped");
      if (branchId) addManifest(manifest, branchId, [`${base}.branch`], "branch", locale);
      else if (p.branch) pushUnresolved(unresolved, p.branch, [`${base}.branch`], "branch_unmapped");
      if (tenGodId) addManifest(manifest, tenGodId, [`${base}.ten_god`], "ten_god", locale);
      else if (p.ten_god?.trim() && p.ten_god !== "日主") {
        pushUnresolved(unresolved, p.ten_god, [`${base}.ten_god`], "ten_god_unmapped");
      }
      const hidden: string[] = [];
      for (const hs of p.hidden_stems ?? []) {
        const id = stemSlug(String(hs));
        if (id) {
          addManifest(manifest, id, [`${base}.hidden_stems`], "stem", locale);
          hidden.push(id);
        } else if (String(hs).trim()) {
          pushUnresolved(unresolved, String(hs), [`${base}.hidden_stems`], "hidden_stem_unmapped");
        }
      }
      const shenIds: string[] = [];
      for (const ss of p.shen_sha ?? []) {
        const raw = String(ss).trim();
        if (!raw) continue;
        const byTrad = pojuTermByTraditional(raw, "bazi");
        if (byTrad?.slug && addManifest(manifest, byTrad.slug, [`${base}.shen_sha`], "shen_sha", locale)) {
          shenIds.push(byTrad.slug);
        } else {
          pushUnresolved(unresolved, raw, [`${base}.shen_sha`], "shen_sha_unmapped");
        }
      }
      let lifeStageId: string | null = null;
      if (p.life_stage_han?.trim()) {
        const byTrad = pojuTermByTraditional(p.life_stage_han, "bazi");
        if (byTrad?.slug && addManifest(manifest, byTrad.slug, [`${base}.life_stage_han`], "life_stage", locale)) {
          lifeStageId = byTrad.slug;
        }
      }
      pillars.push({
        pillar: key,
        stem_term_id: stemId,
        branch_term_id: branchId,
        ten_god_term_id: tenGodId,
        hidden_stem_term_ids: hidden,
        shen_sha_term_ids: shenIds,
        life_stage_term_id: lifeStageId,
        source_fields: fields,
      });
    }
  }

  // --- Da yun ---
  const da_yun: PfaSemanticDaYun[] = [];
  addManifest(manifest, "decade", ["structured.da_yun"], "decade", locale);
  (structured.da_yun ?? []).forEach((entry, index) => {
    const ganzhi = String(entry.ganzhi ?? "").trim();
    const stemId = stemSlug(ganzhi.charAt(0));
    const branchId = branchSlug(ganzhi.charAt(1));
    const fields = [
      `structured.da_yun.${index}.ganzhi`,
      `structured.da_yun.${index}.start_age`,
      `structured.da_yun.${index}.start_year`,
      "structured.da_yun",
    ];
    if (stemId) addManifest(manifest, stemId, fields, "stem", locale);
    if (branchId) addManifest(manifest, branchId, fields, "branch", locale);
    // Ten-god of current decade stem vs day master is not always on entry; skip inventing.
    da_yun.push({
      index,
      stem_term_id: stemId,
      branch_term_id: branchId,
      ganzhi_raw: ganzhi,
      start_age: typeof entry.start_age === "number" ? entry.start_age : null,
      start_year: typeof entry.start_year === "number" ? entry.start_year : null,
      source_fields: fields,
    });
  });

  // Ensure element SSOT always present when any element role exists
  for (const el of ["wood", "fire", "earth", "metal", "water"] as const) {
    if ([...manifest.keys()].includes(el)) {
      addManifest(manifest, el, ["structured"], "element", locale);
    }
  }

  // Silence unused import lint for mapping tables used only as type anchors in comments.
  void HEAVENLY_STEMS;
  void EARTHLY_BRANCHES;

  return {
    semantic_interpretation: {
      day_master: dayMaster,
      strength,
      pattern,
      roles: { yong_shen, xi_shen, ji_shen },
      pillars,
      da_yun,
      unresolved,
    },
    allowed_term_manifest: [...manifest.values()].sort((a, b) =>
      a.term_id.localeCompare(b.term_id),
    ),
  };
}

/** True if text contains any Han ideograph. */
export function containsHanIdeograph(text: string): boolean {
  return /[\u3400-\u9FFF]/.test(text);
}
