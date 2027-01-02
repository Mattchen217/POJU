/**
 * PFA Phase-1 / FU1 — deterministic semantic projection of local chart facts.
 *
 * Layer model:
 * 1. Raw ProfileStructured / ziwei_closed_set (unchanged facts)
 * 2. semantic_interpretation (code-owned concept/element/relation IDs)
 * 3. allowed_term_manifest (SSOT-backed term_id whitelist for this turn)
 *
 * No duplicate traditional→slug tables; no last-char element guessing;
 * no re-inferring pattern heuristic when diagnosis is authoritative.
 */

import type { ProfileStructured } from "@/lib/calculations/build-profile-structured";
import {
  getBranchInfo,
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
  | "ziwei"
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
  /** When true, binding must not be registered in allowed_term_manifest. */
  unresolved: boolean;
  unresolved_reason?: string;
};

export type PfaSemanticPattern = {
  pattern_id: string | null;
  concepts: string[];
  relation: string | null;
  qualification: string | null;
  source_fields: string[];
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

export type PfaSemanticHiddenStem = {
  stem_term_id: string | null;
  element_term_id: string | null;
  source_fields: string[];
};

export type PfaSemanticPillar = {
  pillar: "year" | "month" | "day" | "hour";
  stem_term_id: string | null;
  stem_element_term_id: string | null;
  branch_term_id: string | null;
  branch_element_term_id: string | null;
  ten_god_term_id: string | null;
  hidden_stems: PfaSemanticHiddenStem[];
  shen_sha_term_ids: string[];
  life_stage_term_id: string | null;
  source_fields: string[];
};

export type PfaSemanticDaYun = {
  index: number;
  stem_term_id: string | null;
  stem_element_term_id: string | null;
  branch_term_id: string | null;
  branch_element_term_id: string | null;
  ganzhi_raw: string;
  start_age: number | null;
  start_year: number | null;
  source_fields: string[];
};

export type PfaSemanticSeasonElement = {
  element_term_id: string | null;
  source_fields: string[];
  unresolved: boolean;
  unresolved_reason?: string;
};

/**
 * Ziwei: PFA currently receives closed-set text only (no structured pack fields).
 * Never invent term IDs by scanning that text.
 */
export type PfaSemanticZiwei = {
  status: "none" | "closed_set_only";
  source_fields: string[];
  unresolved: boolean;
  unresolved_reason?: string;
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
  season_element: PfaSemanticSeasonElement | null;
  pillars: PfaSemanticPillar[];
  da_yun: PfaSemanticDaYun[];
  ziwei: PfaSemanticZiwei;
  unresolved: PfaUnresolvedTerm[];
};

export type PfaSemanticProjection = {
  semantic_interpretation: PfaSemanticInterpretation;
  allowed_term_manifest: PfaAllowedTerm[];
};

/** Exact element keys only — no last-char / includes / trailing guess. */
const EXACT_ELEMENT_TO_SLUG: Readonly<Record<string, string>> = {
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

const STRENGTH_TO_SLUG: Readonly<Record<string, string>> = {
  strong: "strong_self",
  weak: "weak_self",
  balanced: "balanced_self",
};

const MATRIX_ELEMENT_TO_SLUG: Readonly<
  Record<"Wood" | "Fire" | "Earth" | "Metal" | "Water", string>
> = {
  Wood: "wood",
  Fire: "fire",
  Earth: "earth",
  Metal: "metal",
  Water: "water",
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

/** Exact match only — unknown strings → null (unresolved), never guessed. */
export function elementSlugExact(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  return EXACT_ELEMENT_TO_SLUG[s] ?? null;
}

function elementFromMatrixLabel(
  element: "Wood" | "Fire" | "Earth" | "Metal" | "Water" | undefined,
): string | null {
  if (!element) return null;
  return MATRIX_ELEMENT_TO_SLUG[element] ?? null;
}

/** Resolve stem via SSOT traditional lookup; require single-char exact stem glyph. */
export function stemSlugFromSsot(raw: string): string | null {
  const t = String(raw ?? "").trim();
  if (!t) return null;
  // Exact traditional stem only (one Han stem character present in matrix + SSOT).
  if (t.length !== 1 || !getStemInfo(t)) return null;
  const byTrad = pojuTermByTraditional(t, "bazi");
  if (byTrad?.slug?.startsWith("stem_") && pojuTermBySlug(byTrad.slug)) {
    return byTrad.slug;
  }
  return null;
}

export function branchSlugFromSsot(raw: string): string | null {
  const t = String(raw ?? "").trim();
  if (!t) return null;
  if (t.length !== 1 || !getBranchInfo(t)) return null;
  const byTrad = pojuTermByTraditional(t, "bazi");
  if (byTrad?.slug?.startsWith("branch_") && pojuTermBySlug(byTrad.slug)) {
    return byTrad.slug;
  }
  return null;
}

export function tenGodSlugFromSsot(raw: string): string | null {
  const t = String(raw ?? "").trim();
  if (!t) return null;
  if (t === "日主") return "day_master";
  const byTrad = pojuTermByTraditional(t, "bazi");
  if (byTrad?.slug && pojuTermBySlug(byTrad.slug)) return byTrad.slug;
  return null;
}

function elementFromStemGlyph(stem: string): string | null {
  const info = getStemInfo(stem);
  return elementFromMatrixLabel(info?.element);
}

function elementFromBranchGlyph(branch: string): string | null {
  const info = getBranchInfo(branch);
  return elementFromMatrixLabel(info?.element);
}

function addManifest(
  map: Map<string, PfaAllowedTerm>,
  term_id: string,
  source_fields: string[],
  concept_type: PfaConceptType,
  locale: string,
): boolean {
  if (!term_id || source_fields.length === 0) return false;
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

/** Consultation-only provenance. Never add an annual term to the natal chart
 * or cite a similar glyph from a different pillar/decade for this year. */
export function withConsultationYearTerms(
  terms: readonly PfaAllowedTerm[], year: {stem:string;branch:string}, locale:string,
): PfaAllowedTerm[] {
  const manifest=new Map(terms.map(term=>[term.term_id,{...term}] as const));
  const stem=stemSlugFromSsot(year.stem);
  const branch=branchSlugFromSsot(year.branch);
  const loc=normalizeLocale(locale);
  if (stem) addManifest(manifest,stem,["structured.consultation_year.stem"],"stem",loc);
  if (branch) addManifest(manifest,branch,["structured.consultation_year.branch"],"branch",loc);
  return [...manifest.values()];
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

function emptyZiwei(): PfaSemanticZiwei {
  return {
    status: "none",
    source_fields: [],
    unresolved: false,
  };
}

/**
 * Build semantic_interpretation + allowed_term_manifest from local chart.
 * Does not mutate ProfileStructured. Does not scan ziwei closed-set for terms.
 */
export function buildPfaSemanticProjection(input: {
  structured: ProfileStructured | null | undefined;
  locale: string;
  ziwei_closed_set?: string | null;
}): PfaSemanticProjection {
  const locale = normalizeLocale(input.locale);
  const structured = input.structured ?? null;
  const unresolved: PfaUnresolvedTerm[] = [];
  const manifest = new Map<string, PfaAllowedTerm>();

  const ziweiText = input.ziwei_closed_set?.trim() || null;
  const ziwei: PfaSemanticZiwei = ziweiText
    ? {
        status: "closed_set_only",
        source_fields: ["ziwei_closed_set"],
        unresolved: true,
        unresolved_reason: "ziwei_closed_set_without_structured_fields",
      }
    : emptyZiwei();
  if (ziwei.unresolved) {
    pushUnresolved(
      unresolved,
      "(ziwei_closed_set)",
      ["ziwei_closed_set"],
      "ziwei_closed_set_without_structured_fields",
    );
  }

  if (!structured) {
    return {
      semantic_interpretation: {
        day_master: null,
        strength: null,
        pattern: null,
        roles: { yong_shen: null, xi_shen: [], ji_shen: [] },
        season_element: null,
        pillars: [],
        da_yun: [],
        ziwei,
        unresolved,
      },
      allowed_term_manifest: [],
    };
  }

  // --- Day master: stem/element only from pillars_detail.day.stem (no prose guess) ---
  const dayStemRaw = structured.pillars_detail?.day?.stem?.trim() || "";
  const dayStemId = dayStemRaw ? stemSlugFromSsot(dayStemRaw) : null;
  const dayElementId = dayStemId ? elementFromStemGlyph(dayStemRaw) : null;
  const dayConceptFields = ["structured.day_master"];
  const dayStemFields = dayStemRaw
    ? ["structured.pillars_detail.day.stem"]
    : [];

  let dayMaster: PfaSemanticDayMaster | null = null;
  if (structured.day_master?.trim() || dayStemRaw) {
    const okConcept = structured.day_master?.trim()
      ? addManifest(manifest, "day_master", dayConceptFields, "day_master", locale)
      : false;
    if (dayStemId) {
      addManifest(manifest, dayStemId, dayStemFields, "stem", locale);
    } else if (dayStemRaw) {
      pushUnresolved(unresolved, dayStemRaw, dayStemFields, "stem_unmapped");
    }
    if (dayElementId) {
      addManifest(manifest, dayElementId, dayStemFields, "element", locale);
    }
    const incomplete = !okConcept || !dayStemId || !dayElementId;
    dayMaster = {
      concept_term_id: "day_master",
      stem_term_id: dayStemId,
      element_term_id: dayElementId,
      source_fields: [
        ...dayConceptFields,
        ...(dayStemId ? dayStemFields : []),
      ],
      unresolved: incomplete,
      unresolved_reason: incomplete ? "day_master_incomplete_mapping" : undefined,
    };
    if (!dayStemRaw && structured.day_master?.trim()) {
      pushUnresolved(
        unresolved,
        structured.day_master,
        dayConceptFields,
        "day_master_stem_not_structured",
      );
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

  // --- Pattern: never re-infer heuristic when structure absent (diagnosis authority) ---
  let pattern: PfaSemanticPattern | null = null;
  if (structured.pattern_structure?.id) {
    const ps = structured.pattern_structure;
    const mapped: string[] = [];
    let allMapped = true;
    const conceptSourcesUsed: string[] = [];
    ps.concepts.forEach((c, index) => {
      // Index-precise only — never register parent concepts[] (sibling indices).
      const src = [`structured.pattern_structure.concepts.${index}`];
      if (addManifest(manifest, c, src, "ten_god_class", locale)) {
        mapped.push(c);
        conceptSourcesUsed.push(...src);
      } else {
        allMapped = false;
        pushUnresolved(unresolved, c, src, "pattern_concept_unmapped");
      }
    });
    pattern = {
      pattern_id: ps.id,
      concepts: mapped,
      relation: ps.relation,
      qualification: ps.qualification,
      source_fields: [...new Set(conceptSourcesUsed)],
      unresolved: !allMapped || mapped.length === 0,
      unresolved_reason: allMapped ? undefined : "pattern_concept_unmapped",
    };
  } else if (structured.pattern?.trim()) {
    pattern = {
      pattern_id: null,
      concepts: [],
      relation: null,
      qualification: null,
      source_fields: ["structured.pattern"],
      unresolved: true,
      unresolved_reason:
        structured.pattern_authority === "diagnosis"
          ? "pattern_diagnosis_without_structure"
          : "pattern_prose_without_structure",
    };
    pushUnresolved(
      unresolved,
      structured.pattern,
      ["structured.pattern"],
      pattern.unresolved_reason!,
    );
  }

  // --- Yong / Xi / Ji: dual-source completeness fail-closed (FU3) ---
  const yongAnalysis = structured.bazi_enrichment?.yongshen_analysis;

  function isPresentRaw(raw: unknown): boolean {
    if (raw == null) return false;
    return String(raw).trim().length > 0;
  }

  function setsEqual(a: string[], b: string[]): boolean {
    if (a.length !== b.length) return false;
    return a.every((v, i) => v === b[i]);
  }

  /** Map every non-empty raw; incomplete if any non-empty value fails exact map. */
  function mapElementSide(raws: unknown[]): {
    present: boolean;
    complete: boolean;
    slugs: string[];
    raws: string[];
  } {
    const presentRaws: string[] = [];
    for (const r of raws) {
      if (!isPresentRaw(r)) continue;
      presentRaws.push(String(r).trim());
    }
    if (presentRaws.length === 0) {
      return { present: false, complete: true, slugs: [], raws: [] };
    }
    const slugs: string[] = [];
    let complete = true;
    for (const r of presentRaws) {
      const el = elementSlugExact(r);
      if (!el) complete = false;
      else slugs.push(el);
    }
    return {
      present: true,
      complete,
      slugs: [...new Set(slugs)].sort(),
      raws: presentRaws,
    };
  }

  let yong_shen: PfaSemanticRoleBinding | null = null;
  {
    const enrichRaw = yongAnalysis?.elements_han?.[0];
    const enrichPresent = isPresentRaw(enrichRaw);
    const enrichEl = enrichPresent ? elementSlugExact(enrichRaw) : null;
    const fallbackRaw = String(structured.yong_shen ?? "").trim();
    const fallbackPresent = Boolean(fallbackRaw);
    const fallbackEl = fallbackPresent ? elementSlugExact(fallbackRaw) : null;
    const enrichField =
      "structured.bazi_enrichment.yongshen_analysis.elements_han.0";
    const fallbackField = "structured.yong_shen";

    if (enrichPresent && fallbackPresent) {
      const bothMapped = enrichEl != null && fallbackEl != null;
      const agree = bothMapped && enrichEl === fallbackEl;
      if (!agree) {
        const fields = [enrichField, fallbackField];
        const reason =
          !bothMapped
            ? "yong_element_incomplete_mapping"
            : "yong_element_conflict";
        pushUnresolved(
          unresolved,
          `${String(enrichRaw)}|${fallbackRaw}`,
          fields,
          reason,
        );
        yong_shen = {
          role_term_id: "yong_shen",
          element_term_id: null,
          source_fields: fields,
          unresolved: true,
          unresolved_reason: reason,
        };
      } else {
        // Dual-source agree — enrichment is authority; index-precise path.
        const fields = [enrichField];
        addManifest(manifest, "yong_shen", fields, "role", locale);
        addManifest(manifest, enrichEl!, fields, "element", locale);
        yong_shen = {
          role_term_id: "yong_shen",
          element_term_id: enrichEl,
          source_fields: fields,
          unresolved: false,
        };
      }
    } else if (enrichPresent) {
      const fields = [enrichField];
      if (enrichEl) {
        addManifest(manifest, "yong_shen", fields, "role", locale);
        addManifest(manifest, enrichEl, fields, "element", locale);
        yong_shen = {
          role_term_id: "yong_shen",
          element_term_id: enrichEl,
          source_fields: fields,
          unresolved: false,
        };
      } else {
        pushUnresolved(
          unresolved,
          String(enrichRaw),
          fields,
          "yong_element_unmapped",
        );
        yong_shen = {
          role_term_id: "yong_shen",
          element_term_id: null,
          source_fields: fields,
          unresolved: true,
          unresolved_reason: "yong_element_unmapped",
        };
      }
    } else if (fallbackPresent) {
      const fields = [fallbackField];
      if (fallbackEl) {
        addManifest(manifest, "yong_shen", fields, "role", locale);
        addManifest(manifest, fallbackEl, fields, "element", locale);
        yong_shen = {
          role_term_id: "yong_shen",
          element_term_id: fallbackEl,
          source_fields: fields,
          unresolved: false,
        };
      } else {
        pushUnresolved(
          unresolved,
          fallbackRaw,
          fields,
          "yong_element_unmapped",
        );
        yong_shen = {
          role_term_id: "yong_shen",
          element_term_id: null,
          source_fields: fields,
          unresolved: true,
          unresolved_reason: "yong_element_unmapped",
        };
      }
    }
  }

  const xi_shen: PfaSemanticRoleBinding[] = [];
  {
    const elementsHan = yongAnalysis?.elements_han ?? [];
    const enrichEntries: { index: number; raw: string }[] = [];
    for (let i = 1; i < elementsHan.length; i++) {
      if (!isPresentRaw(elementsHan[i])) continue;
      enrichEntries.push({ index: i, raw: String(elementsHan[i]).trim() });
    }
    const fallbackEntries: { index: number; raw: string }[] = [];
    (structured.xi_shen ?? []).forEach((r, index) => {
      if (!isPresentRaw(r)) return;
      fallbackEntries.push({ index, raw: String(r).trim() });
    });
    const enrichSide = mapElementSide(enrichEntries.map((e) => e.raw));
    const fallbackSide = mapElementSide(fallbackEntries.map((e) => e.raw));
    const enrichFields = enrichEntries.map(
      (e) =>
        `structured.bazi_enrichment.yongshen_analysis.elements_han.${e.index}`,
    );
    const fallbackFields = fallbackEntries.map(
      (e) => `structured.xi_shen.${e.index}`,
    );

    if (enrichSide.present && fallbackSide.present) {
      const agree =
        enrichSide.complete &&
        fallbackSide.complete &&
        setsEqual(enrichSide.slugs, fallbackSide.slugs);
      if (!agree) {
        const fields = [...enrichFields, ...fallbackFields];
        const reason =
          !enrichSide.complete || !fallbackSide.complete
            ? "xi_element_incomplete_mapping"
            : "xi_element_conflict";
        pushUnresolved(
          unresolved,
          `${enrichSide.raws.join(",")}|${fallbackSide.raws.join(",")}`,
          fields,
          reason,
        );
        xi_shen.push({
          role_term_id: "favorable_element",
          element_term_id: null,
          source_fields: fields,
          unresolved: true,
          unresolved_reason: reason,
        });
      } else {
        for (const e of enrichEntries) {
          const el = elementSlugExact(e.raw)!;
          const fields = [
            `structured.bazi_enrichment.yongshen_analysis.elements_han.${e.index}`,
          ];
          addManifest(manifest, "favorable_element", fields, "role", locale);
          addManifest(manifest, el, fields, "element", locale);
          xi_shen.push({
            role_term_id: "favorable_element",
            element_term_id: el,
            source_fields: fields,
            unresolved: false,
          });
        }
      }
    } else if (enrichSide.present) {
      if (!enrichSide.complete) {
        pushUnresolved(
          unresolved,
          enrichSide.raws.join(","),
          enrichFields,
          "xi_element_unmapped",
        );
        xi_shen.push({
          role_term_id: "favorable_element",
          element_term_id: null,
          source_fields: enrichFields,
          unresolved: true,
          unresolved_reason: "xi_element_unmapped",
        });
      } else {
        for (const e of enrichEntries) {
          const el = elementSlugExact(e.raw)!;
          const fields = [
            `structured.bazi_enrichment.yongshen_analysis.elements_han.${e.index}`,
          ];
          addManifest(manifest, "favorable_element", fields, "role", locale);
          addManifest(manifest, el, fields, "element", locale);
          xi_shen.push({
            role_term_id: "favorable_element",
            element_term_id: el,
            source_fields: fields,
            unresolved: false,
          });
        }
      }
    } else if (fallbackSide.present) {
      if (!fallbackSide.complete) {
        pushUnresolved(
          unresolved,
          fallbackSide.raws.join(","),
          fallbackFields,
          "xi_element_unmapped",
        );
        xi_shen.push({
          role_term_id: "favorable_element",
          element_term_id: null,
          source_fields: fallbackFields,
          unresolved: true,
          unresolved_reason: "xi_element_unmapped",
        });
      } else {
        for (const e of fallbackEntries) {
          const el = elementSlugExact(e.raw)!;
          const fields = [`structured.xi_shen.${e.index}`];
          addManifest(manifest, "favorable_element", fields, "role", locale);
          addManifest(manifest, el, fields, "element", locale);
          xi_shen.push({
            role_term_id: "favorable_element",
            element_term_id: el,
            source_fields: fields,
            unresolved: false,
          });
        }
      }
    }
  }

  const ji_shen: PfaSemanticRoleBinding[] = [];
  {
    const enrichJi = yongAnalysis?.ji_elements_han ?? [];
    const enrichEntries: { index: number; raw: string }[] = [];
    enrichJi.forEach((r, index) => {
      if (!isPresentRaw(r)) return;
      enrichEntries.push({ index, raw: String(r).trim() });
    });
    const fallbackEntries: { index: number; raw: string }[] = [];
    (structured.ji_shen ?? []).forEach((r, index) => {
      if (!isPresentRaw(r)) return;
      fallbackEntries.push({ index, raw: String(r).trim() });
    });
    const enrichSide = mapElementSide(enrichEntries.map((e) => e.raw));
    const fallbackSide = mapElementSide(fallbackEntries.map((e) => e.raw));
    const enrichFields = enrichEntries.map(
      (e) =>
        `structured.bazi_enrichment.yongshen_analysis.ji_elements_han.${e.index}`,
    );
    const fallbackFields = fallbackEntries.map(
      (e) => `structured.ji_shen.${e.index}`,
    );

    if (enrichSide.present && fallbackSide.present) {
      const agree =
        enrichSide.complete &&
        fallbackSide.complete &&
        setsEqual(enrichSide.slugs, fallbackSide.slugs);
      if (!agree) {
        const fields = [...enrichFields, ...fallbackFields];
        const reason =
          !enrichSide.complete || !fallbackSide.complete
            ? "ji_element_incomplete_mapping"
            : "ji_element_conflict";
        pushUnresolved(
          unresolved,
          `${enrichSide.raws.join(",")}|${fallbackSide.raws.join(",")}`,
          fields,
          reason,
        );
        ji_shen.push({
          role_term_id: "unfavorable_element",
          element_term_id: null,
          source_fields: fields,
          unresolved: true,
          unresolved_reason: reason,
        });
      } else {
        for (const e of enrichEntries) {
          const el = elementSlugExact(e.raw)!;
          const fields = [
            `structured.bazi_enrichment.yongshen_analysis.ji_elements_han.${e.index}`,
          ];
          addManifest(manifest, "unfavorable_element", fields, "role", locale);
          addManifest(manifest, el, fields, "element", locale);
          ji_shen.push({
            role_term_id: "unfavorable_element",
            element_term_id: el,
            source_fields: fields,
            unresolved: false,
          });
        }
      }
    } else if (enrichSide.present) {
      if (!enrichSide.complete) {
        pushUnresolved(
          unresolved,
          enrichSide.raws.join(","),
          enrichFields,
          "ji_element_unmapped",
        );
        ji_shen.push({
          role_term_id: "unfavorable_element",
          element_term_id: null,
          source_fields: enrichFields,
          unresolved: true,
          unresolved_reason: "ji_element_unmapped",
        });
      } else {
        for (const e of enrichEntries) {
          const el = elementSlugExact(e.raw)!;
          const fields = [
            `structured.bazi_enrichment.yongshen_analysis.ji_elements_han.${e.index}`,
          ];
          addManifest(manifest, "unfavorable_element", fields, "role", locale);
          addManifest(manifest, el, fields, "element", locale);
          ji_shen.push({
            role_term_id: "unfavorable_element",
            element_term_id: el,
            source_fields: fields,
            unresolved: false,
          });
        }
      }
    } else if (fallbackSide.present) {
      if (!fallbackSide.complete) {
        pushUnresolved(
          unresolved,
          fallbackSide.raws.join(","),
          fallbackFields,
          "ji_element_unmapped",
        );
        ji_shen.push({
          role_term_id: "unfavorable_element",
          element_term_id: null,
          source_fields: fallbackFields,
          unresolved: true,
          unresolved_reason: "ji_element_unmapped",
        });
      } else {
        for (const e of fallbackEntries) {
          const el = elementSlugExact(e.raw)!;
          const fields = [`structured.ji_shen.${e.index}`];
          addManifest(manifest, "unfavorable_element", fields, "role", locale);
          addManifest(manifest, el, fields, "element", locale);
          ji_shen.push({
            role_term_id: "unfavorable_element",
            element_term_id: el,
            source_fields: fields,
            unresolved: false,
          });
        }
      }
    }
  }

  // --- Season element ---
  let season_element: PfaSemanticSeasonElement | null = null;
  if (yongAnalysis && "season_element" in yongAnalysis) {
    const fields = [
      "structured.bazi_enrichment.yongshen_analysis.season_element",
    ];
    const raw = yongAnalysis.season_element;
    if (raw == null) {
      season_element = {
        element_term_id: null,
        source_fields: fields,
        unresolved: false,
      };
    } else {
      const el = elementSlugExact(raw);
      if (el) {
        addManifest(manifest, el, fields, "element", locale);
        season_element = {
          element_term_id: el,
          source_fields: fields,
          unresolved: false,
        };
      } else {
        pushUnresolved(unresolved, String(raw), fields, "season_element_unmapped");
        season_element = {
          element_term_id: null,
          source_fields: fields,
          unresolved: true,
          unresolved_reason: "season_element_unmapped",
        };
      }
    }
  }

  // --- Pillars ---
  const pillars: PfaSemanticPillar[] = [];
  const pillarKeys = ["year", "month", "day", "hour"] as const;
  if (structured.pillars_detail) {
    for (const key of pillarKeys) {
      const p = structured.pillars_detail[key];
      const base = `structured.pillars_detail.${key}`;
      const stemId = stemSlugFromSsot(p.stem);
      const branchId = branchSlugFromSsot(p.branch);
      const stemEl = stemId ? elementFromStemGlyph(p.stem) : null;
      const branchEl = branchId ? elementFromBranchGlyph(p.branch) : null;
      const tenGodId = tenGodSlugFromSsot(p.ten_god);

      if (stemId) {
        addManifest(manifest, stemId, [`${base}.stem`], "stem", locale);
        if (stemEl) {
          addManifest(manifest, stemEl, [`${base}.stem`], "element", locale);
        }
      } else if (p.stem) {
        pushUnresolved(unresolved, p.stem, [`${base}.stem`], "stem_unmapped");
      }

      if (branchId) {
        addManifest(manifest, branchId, [`${base}.branch`], "branch", locale);
        if (branchEl) {
          addManifest(manifest, branchEl, [`${base}.branch`], "element", locale);
        }
      } else if (p.branch) {
        pushUnresolved(unresolved, p.branch, [`${base}.branch`], "branch_unmapped");
      }

      if (tenGodId) {
        addManifest(manifest, tenGodId, [`${base}.ten_god`], "ten_god", locale);
      } else if (p.ten_god?.trim() && p.ten_god !== "日主") {
        pushUnresolved(unresolved, p.ten_god, [`${base}.ten_god`], "ten_god_unmapped");
      }

      const hidden: PfaSemanticHiddenStem[] = [];
      (p.hidden_stems ?? []).forEach((hs, hsIndex) => {
        // Index-precise only — never parent hidden_stems[] (sibling indices).
        const hsFields = [`${base}.hidden_stems.${hsIndex}`];
        const id = stemSlugFromSsot(String(hs));
        const el = id ? elementFromStemGlyph(String(hs).trim()) : null;
        if (id) {
          addManifest(manifest, id, hsFields, "stem", locale);
          if (el) addManifest(manifest, el, hsFields, "element", locale);
          hidden.push({
            stem_term_id: id,
            element_term_id: el,
            source_fields: hsFields,
          });
        } else if (String(hs).trim()) {
          pushUnresolved(unresolved, String(hs), hsFields, "hidden_stem_unmapped");
          hidden.push({
            stem_term_id: null,
            element_term_id: null,
            source_fields: hsFields,
          });
        }
      });

      const shenIds: string[] = [];
      (p.shen_sha ?? []).forEach((ss, ssIndex) => {
        const raw = String(ss).trim();
        if (!raw) return;
        const ssFields = [`${base}.shen_sha.${ssIndex}`];
        const byTrad = pojuTermByTraditional(raw, "bazi");
        if (
          byTrad?.slug &&
          addManifest(manifest, byTrad.slug, ssFields, "shen_sha", locale)
        ) {
          shenIds.push(byTrad.slug);
        } else {
          pushUnresolved(unresolved, raw, ssFields, "shen_sha_unmapped");
        }
      });

      let lifeStageId: string | null = null;
      if (p.life_stage_han?.trim()) {
        const byTrad = pojuTermByTraditional(p.life_stage_han, "bazi");
        if (
          byTrad?.slug &&
          addManifest(
            manifest,
            byTrad.slug,
            [`${base}.life_stage_han`],
            "life_stage",
            locale,
          )
        ) {
          lifeStageId = byTrad.slug;
        }
      }

      const pillarSources = [
        `${base}.stem`,
        `${base}.branch`,
        `${base}.ten_god`,
        ...hidden.map((_, i) => `${base}.hidden_stems.${i}`),
        ...(p.shen_sha ?? []).map((_, i) => `${base}.shen_sha.${i}`),
      ];
      pillars.push({
        pillar: key,
        stem_term_id: stemId,
        stem_element_term_id: stemEl,
        branch_term_id: branchId,
        branch_element_term_id: branchEl,
        ten_god_term_id: tenGodId,
        hidden_stems: hidden,
        shen_sha_term_ids: shenIds,
        life_stage_term_id: lifeStageId,
        source_fields: pillarSources,
      });
    }
  }

  // --- Da yun ---
  const da_yun: PfaSemanticDaYun[] = [];
  {
    // Decade period: timing fields only — never parent da_yun[] (would allow ganzhi).
    const decadeFields: string[] = [];
    (structured.da_yun ?? []).forEach((entry, index) => {
      if (typeof entry.start_age === "number") {
        decadeFields.push(`structured.da_yun.${index}.start_age`);
      }
      if (typeof entry.start_year === "number") {
        decadeFields.push(`structured.da_yun.${index}.start_year`);
      }
    });
    if (decadeFields.length > 0) {
      addManifest(manifest, "decade", decadeFields, "decade", locale);
    }
  }
  (structured.da_yun ?? []).forEach((entry, index) => {
    const ganzhi = String(entry.ganzhi ?? "").trim();
    const stemCh = ganzhi.charAt(0);
    const branchCh = ganzhi.charAt(1);
    const stemId = stemSlugFromSsot(stemCh);
    const branchId = branchSlugFromSsot(branchCh);
    const stemEl = stemId ? elementFromStemGlyph(stemCh) : null;
    const branchEl = branchId ? elementFromBranchGlyph(branchCh) : null;
    // Stem/branch/element provenance is ganzhi only — never start_age/start_year.
    const ganzhiField = `structured.da_yun.${index}.ganzhi`;
    const ganzhiFields = [ganzhiField];
    if (stemId) {
      addManifest(manifest, stemId, ganzhiFields, "stem", locale);
      if (stemEl) addManifest(manifest, stemEl, ganzhiFields, "element", locale);
    }
    if (branchId) {
      addManifest(manifest, branchId, ganzhiFields, "branch", locale);
      if (branchEl) addManifest(manifest, branchEl, ganzhiFields, "element", locale);
    }
    da_yun.push({
      index,
      stem_term_id: stemId,
      stem_element_term_id: stemEl,
      branch_term_id: branchId,
      branch_element_term_id: branchEl,
      ganzhi_raw: ganzhi,
      start_age: typeof entry.start_age === "number" ? entry.start_age : null,
      start_year: typeof entry.start_year === "number" ? entry.start_year : null,
      source_fields: ganzhiFields,
    });
  });

  return {
    semantic_interpretation: {
      day_master: dayMaster,
      strength,
      pattern,
      roles: { yong_shen, xi_shen, ji_shen },
      season_element,
      pillars,
      da_yun,
      ziwei,
      unresolved,
    },
    allowed_term_manifest: [...manifest.values()].sort((a, b) =>
      a.term_id.localeCompare(b.term_id),
    ),
  };
}

/**
 * Whether a cited source field is allowed for a term given its manifest sources.
 * Exact match, or child of a registered parent path. Never ancestor-only.
 */
export function isSourceFieldAllowedForTerm(
  field: string,
  allowedSources: readonly string[],
): boolean {
  const f = field.trim();
  if (!f) return false;
  for (const a of allowedSources) {
    const reg = a.trim();
    if (!reg) continue;
    if (f === reg) return true;
    if (f.startsWith(`${reg}.`)) return true;
  }
  return false;
}

/** True if text contains any Han ideograph. */
export function containsHanIdeograph(text: string): boolean {
  return /[\u3400-\u9FFF]/.test(text);
}
