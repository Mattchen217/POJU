/**
 * DI21-C — Personal Feature Analysis service (Phase-1 basis_segments protocol).
 *
 *   pnpm exec tsx scripts/test-di21-c-personal-feature-analysis.ts
 *
 * Not live Luna E2E. Does not cover DI21-D parallel/SSE or DI21-E UI/IndexedDB.
 */
import assert from "node:assert/strict";
import { testSessionState } from "./fixtures/intake-r6-session";
import type { ProfileStructured } from "@/lib/calculations/build-profile-structured";
import type { PersonalProfileContext } from "@/lib/poju/decision-intake/personal-profile-context";
import {
  composeBasisFromSegments,
  generateQaPersonalFeatureAnalysis,
  parseQaPersonalFeatureModelOutput,
  validateQaPersonalFeatureModelOutput,
  QA_PERSONAL_FEATURE_ANALYSIS_CALL_TYPE,
  type QaPersonalFeatureLunaCaller,
} from "@/lib/poju/decision-intake/qa-personal-feature-analysis";
import {
  buildPfaSemanticProjection,
  elementSlugExact,
  isSourceFieldAllowedForTerm,
  stemSlugFromSsot,
} from "@/lib/poju/decision-intake/pfa-semantic-projection";
import { resolveProfilePatternSelection } from "@/lib/calculations/pattern-authority";
import { inferPatternHeuristic } from "@/lib/calculations/pattern-heuristic";
import { buildQaPersonalFeatureAnalysisDeveloperPrompt } from "@/lib/poju/decision-intake/qa-personal-feature-analysis-prompt";
import { termOf, glossOf } from "@/lib/glossary/pojulife-terms";
import type { QaGptLunaJsonCallInput } from "@/lib/poju/qa-gpt-luna/call-json";
const NOW = "2026-12-07T18:00:00.000Z";

let passed = 0;
let failed = 0;

async function check(label: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (e) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    console.error(e);
  }
}

function structuredFixture(): ProfileStructured {
  return {
    day_master: "丙火日主",
    pattern: "财官同现倾向",
    pattern_authority: "heuristic",
    pattern_structure: {
      id: "caiguan_shuangxian",
      concepts: ["class_cai_xing", "class_guan_xing"],
      relation: "co_presence",
      qualification: "tendency",
      source_fields: [
        "structured.pattern",
        "structured.pattern_structure.concepts",
        "structured.strength",
      ],
    },
    yong_shen: "water",
    xi_shen: ["metal"],
    ji_shen: ["fire"],
    strength: "balanced",
    four_pillars: {
      year: "甲子",
      month: "丙寅",
      day: "丙午",
      hour: "庚戌",
    },
    pillars_detail: {
      year: {
        ganzhi: "甲子",
        stem: "甲",
        branch: "子",
        ten_god: "偏财",
        hidden_stems: ["癸"],
        shen_sha: [],
      },
      month: {
        ganzhi: "丙寅",
        stem: "丙",
        branch: "寅",
        ten_god: "比肩",
        hidden_stems: ["甲", "丙", "戊"],
        shen_sha: [],
      },
      day: {
        ganzhi: "丙午",
        stem: "丙",
        branch: "午",
        ten_god: "日主",
        hidden_stems: ["丁", "己"],
        shen_sha: [],
      },
      hour: {
        ganzhi: "庚戌",
        stem: "庚",
        branch: "戌",
        ten_god: "正官",
        hidden_stems: ["戊", "辛", "丁"],
        shen_sha: [],
      },
    },
    da_yun: [
      { ganzhi: "壬辰", start_age: 32, start_year: 2023 },
    ],
    bazi_enrichment: {
      gender_label: "bazi.gender.qian",
      pillars: {
        year: { life_stage: "", stars: [] },
        month: { life_stage: "", stars: [] },
        day: { life_stage: "", stars: [] },
        hour: { life_stage: "", stars: [] },
      },
      yongshen_analysis: {
        status: "ok",
        status_strength: "balanced",
        elements: ["water"],
        elements_en: ["Water"],
        elements_han: ["水"],
        ji_elements_han: ["火"],
        season_element: "木",
        tiaohou_adjusted: false,
      },
    },
    data_availability: {
      pillars_detail: true,
      da_yun: true,
      bazi_enrichment: true,
    },
  };
}

function profileFixture(): PersonalProfileContext {
  const structured = structuredFixture();
  return {
    profile_id: "pf_di21c",
    profile_hash: "hash_di21c_test",
    calculated_at: NOW,
    data_availability: { bazi: "available", ziwei: "available" },
    structured,
    ziwei_closed_set: "命宫：紫微\n官禄宫：天府",
    field_coverage: {
      four_pillars: true,
      pillars_detail: true,
      day_master: true,
      strength: true,
      pattern: true,
      yong_xi_ji: true,
      da_yun: true,
      bazi_enrichment: true,
      ziwei_closed_set: true,
    },
    personalization_incomplete: false,
    qa_binding: {
      profile_id: "pf_di21c",
      profile_version: "poju-qa-profile-v1",
      profile_hash: "hash_di21c_test",
      source: "matrix_payload",
      calculated_at: NOW,
      bazi_engine: "shunshi-bazi-core",
      ziwei_engine: "iztro",
      data_availability: { bazi: "available", ziwei: "available" },
      birth_present: true,
      bazi_day_master: "丙",
      ziwei_closed_set: "命宫：紫微\n官禄宫：天府",
    },
  };
}

function availableSegmentsPayload() {
  return {
    status: "available" as const,
    plain_analysis:
      "你做选择时更怕把退路一次烧光，所以会先把安全垫垫厚再动。",
    basis_segments: [
      { type: "text" as const, text: "本盘" },
      {
        type: "term" as const,
        term_id: "day_master",
        source_fields: ["structured.day_master"],
      },
      { type: "text" as const, text: "为" },
      {
        type: "term" as const,
        term_id: "stem_bing",
        source_fields: ["structured.pillars_detail.day.stem"],
      },
      { type: "text" as const, text: "，并见" },
      {
        type: "term" as const,
        term_id: "class_cai_xing",
        source_fields: ["structured.pattern_structure.concepts.0"],
      },
      { type: "text" as const, text: "与" },
      {
        type: "term" as const,
        term_id: "class_guan_xing",
        source_fields: ["structured.pattern_structure.concepts.1"],
      },
      { type: "text" as const, text: "同现倾向；" },
      {
        type: "term" as const,
        term_id: "yong_shen",
        source_fields: [
          "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
        ],
      },
      { type: "text" as const, text: "取" },
      {
        type: "term" as const,
        term_id: "water",
        source_fields: [
          "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
        ],
      },
      { type: "text" as const, text: "，" },
      {
        type: "term" as const,
        term_id: "favorable_element",
        source_fields: ["structured.xi_shen.0"],
      },
      { type: "text" as const, text: "取" },
      {
        type: "term" as const,
        term_id: "metal",
        source_fields: ["structured.xi_shen.0"],
      },
      { type: "text" as const, text: "。" },
    ],
    source_fields: [
      "structured.day_master",
      "structured.pillars_detail.day.stem",
      "structured.pattern_structure.concepts.0",
      "structured.pattern_structure.concepts.1",
      "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
      "structured.xi_shen.0",
    ],
    analysis_notes: [],
  };
}

function mockLuna(content: string): QaPersonalFeatureLunaCaller {
  return async (input: QaGptLunaJsonCallInput) => {
    assert.equal(input.emit_summary, false);
    assert.equal(input.call_type, QA_PERSONAL_FEATURE_ANALYSIS_CALL_TYPE);
    assert.equal(input.profile, "complex_chart_interpretation");
    const user = input.messages.find((m) => m.role === "user")?.content ?? "";
    assert.match(user, /"structured"/);
    assert.match(user, /"ziwei_closed_set"/);
    assert.match(user, /"semantic_interpretation"/);
    assert.match(user, /"allowed_term_manifest"/);
    assert.doesNotMatch(user, /"relevant_traits"/);
    return {
      content,
      tokens_used: 1,
      provider: "test",
      model: "openai/gpt-6-luna-pro",
      finish_reason: "stop",
    };
  };
}

async function main() {
  console.log("DI21-C personal feature analysis (Phase-1 segments)\n");

  await check("wuxing SSOT standard multilingual names", () => {
    const locales = ["zh", "en", "es", "de", "fr"] as const;
    const expect: Record<string, Record<(typeof locales)[number], string>> = {
      wood: { zh: "木", en: "Wood", es: "Madera", de: "Holz", fr: "Bois" },
      fire: { zh: "火", en: "Fire", es: "Fuego", de: "Feuer", fr: "Feu" },
      earth: { zh: "土", en: "Earth", es: "Tierra", de: "Erde", fr: "Terre" },
      metal: { zh: "金", en: "Metal", es: "Metal", de: "Metall", fr: "Métal" },
      water: { zh: "水", en: "Water", es: "Agua", de: "Wasser", fr: "Eau" },
    };
    for (const [slug, names] of Object.entries(expect)) {
      for (const loc of locales) {
        assert.equal(termOf(slug, loc), names[loc], `${slug}/${loc}`);
        assert.ok(glossOf(slug, loc)?.trim(), `gloss ${slug}/${loc}`);
      }
    }
  });

  await check("semantic projection: day master / pattern / yong-xi / season / pillars", () => {
    const proj = buildPfaSemanticProjection({
      structured: structuredFixture(),
      locale: "en",
      ziwei_closed_set: "命宫：紫微",
    });
    const dm = proj.semantic_interpretation.day_master;
    assert.ok(dm);
    assert.equal(dm!.stem_term_id, "stem_bing");
    assert.equal(dm!.element_term_id, "fire");
    const pattern = proj.semantic_interpretation.pattern;
    assert.ok(pattern);
    assert.equal(pattern!.pattern_id, "caiguan_shuangxian");
    assert.deepEqual(pattern!.concepts, ["class_cai_xing", "class_guan_xing"]);
    assert.equal(pattern!.relation, "co_presence");
    assert.equal(pattern!.qualification, "tendency");
    assert.equal(pattern!.unresolved, false);
    const yong = proj.semantic_interpretation.roles.yong_shen;
    assert.ok(yong);
    assert.equal(yong!.role_term_id, "yong_shen");
    assert.equal(yong!.element_term_id, "water");
    assert.deepEqual(yong!.source_fields, [
      "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
    ]);
    const xi = proj.semantic_interpretation.roles.xi_shen[0];
    assert.ok(xi);
    assert.equal(xi!.role_term_id, "favorable_element");
    assert.equal(xi!.element_term_id, "metal");
    assert.deepEqual(xi!.source_fields, ["structured.xi_shen.0"]);
    const season = proj.semantic_interpretation.season_element;
    assert.ok(season);
    assert.equal(season!.element_term_id, "wood");
    const dayPillar = proj.semantic_interpretation.pillars.find((p) => p.pillar === "day");
    assert.ok(dayPillar);
    assert.equal(dayPillar!.stem_element_term_id, "fire");
    assert.equal(dayPillar!.branch_element_term_id, "fire");
    const decade = proj.semantic_interpretation.da_yun[0];
    assert.ok(decade);
    assert.equal(decade!.stem_term_id, "stem_ren");
    assert.equal(decade!.stem_element_term_id, "water");
    assert.equal(decade!.branch_term_id, "branch_chen");
    assert.equal(decade!.branch_element_term_id, "earth");
    assert.equal(proj.semantic_interpretation.ziwei.status, "closed_set_only");
    assert.equal(proj.semantic_interpretation.ziwei.unresolved, true);
    assert.ok(proj.allowed_term_manifest.some((t) => t.term_id === "class_cai_xing"));
    assert.ok(proj.allowed_term_manifest.some((t) => t.term_id === "water"));
    assert.equal(termOf("water", "en"), "Water");
  });

  await check("elementSlugExact rejects prose / last-char guess", () => {
    assert.equal(elementSlugExact("水"), "water");
    assert.equal(elementSlugExact("water"), "water");
    assert.equal(elementSlugExact("Water"), "water");
    assert.equal(elementSlugExact("用神为水"), null);
    assert.equal(elementSlugExact("丙火日主"), null);
    assert.equal(elementSlugExact("水资源"), null);
    assert.equal(stemSlugFromSsot("丙"), "stem_bing");
    assert.equal(stemSlugFromSsot("丙火"), null);
  });

  await check("pattern diagnosis non-generic does not attach conflicting heuristic", () => {
    const structured = structuredFixture();
    structured.pattern = "伤官配印专断格局";
    structured.pattern_authority = "diagnosis";
    delete structured.pattern_structure;
    const proj = buildPfaSemanticProjection({
      structured,
      locale: "zh",
    });
    assert.equal(proj.semantic_interpretation.pattern?.unresolved, true);
    assert.equal(
      proj.semantic_interpretation.pattern?.unresolved_reason,
      "pattern_diagnosis_without_structure",
    );
    assert.equal(proj.semantic_interpretation.pattern?.concepts.length, 0);
  });

  await check("resolveProfilePatternSelection production branches", () => {
    const heur = inferPatternHeuristic({
      tenGods: ["偏财", "正官"],
      strength: "balanced",
    });
    assert.equal(heur.id, "caiguan_shuangxian");

    const empty = resolveProfilePatternSelection({
      diagnosisPattern: "",
      patternHeuristic: heur,
    });
    assert.equal(empty.pattern_authority, "heuristic");
    assert.equal(empty.pattern, heur.han);
    assert.ok(empty.pattern_structure);

    const generic = resolveProfilePatternSelection({
      diagnosisPattern: "日主丙火四柱简述",
      patternHeuristic: heur,
    });
    assert.equal(generic.pattern_authority, "heuristic");
    assert.ok(generic.pattern_structure);

    const diagnosisOnly = resolveProfilePatternSelection({
      diagnosisPattern: "伤官配印专断格局",
      patternHeuristic: heur,
    });
    assert.equal(diagnosisOnly.pattern_authority, "diagnosis");
    assert.equal(diagnosisOnly.pattern, "伤官配印专断格局");
    assert.equal(diagnosisOnly.pattern_structure, undefined);

    const matching = resolveProfilePatternSelection({
      diagnosisPattern: heur.han,
      patternHeuristic: heur,
    });
    assert.equal(matching.pattern_authority, "diagnosis");
    assert.ok(matching.pattern_structure);
    assert.equal(matching.pattern_structure!.id, heur.id);

    const noHeur = resolveProfilePatternSelection({
      diagnosisPattern: "",
      patternHeuristic: null,
    });
    assert.equal(noHeur.pattern_authority, "fallback_default");
    assert.equal(noHeur.pattern_structure, undefined);

    const diagnosisNoHeur = resolveProfilePatternSelection({
      diagnosisPattern: "日主丙火四柱简述",
      patternHeuristic: null,
    });
    assert.equal(diagnosisNoHeur.pattern_authority, "diagnosis");
    assert.equal(diagnosisNoHeur.pattern_structure, undefined);
  });

  await check("yong conflict fail-closed: no manifest registration", () => {
    const structured = structuredFixture();
    structured.yong_shen = "metal"; // conflicts with enrichment water
    const proj = buildPfaSemanticProjection({
      structured,
      locale: "en",
    });
    const yong = proj.semantic_interpretation.roles.yong_shen;
    assert.ok(yong);
    assert.equal(yong!.unresolved, true);
    assert.equal(yong!.unresolved_reason, "yong_element_conflict");
    assert.ok(
      !proj.allowed_term_manifest.some((t) => t.term_id === "yong_shen"),
      "yong_shen must not be in manifest",
    );
    const water = proj.allowed_term_manifest.find((t) => t.term_id === "water");
    // water may still exist via pillars/da_yun — but never via disputed yong sources
    if (water) {
      assert.ok(
        !water.source_fields.some(
          (f) =>
            f.includes("yongshen_analysis.elements_han") ||
            f === "structured.yong_shen",
        ),
        "disputed water must not register via yong sources",
      );
    }
    assert.ok(
      !proj.allowed_term_manifest.some((t) => t.term_id === "metal" &&
        t.source_fields.some(
          (f) =>
            f.includes("yongshen_analysis.elements_han") ||
            f === "structured.yong_shen",
        )),
    );
    const blocked = validateQaPersonalFeatureModelOutput({
      profile: { ...profileFixture(), structured },
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          {
            type: "term",
            term_id: "yong_shen",
            source_fields: ["structured.yong_shen"],
          },
        ],
        source_fields: ["structured.yong_shen"],
        analysis_notes: [],
      },
    });
    assert.equal(blocked.ok, false);
  });

  await check("yong/xi/ji agree or single-source: no false conflict", () => {
    const agree = buildPfaSemanticProjection({
      structured: structuredFixture(),
      locale: "en",
    });
    assert.equal(agree.semantic_interpretation.roles.yong_shen?.unresolved, false);
    assert.ok(agree.allowed_term_manifest.some((t) => t.term_id === "yong_shen"));
    assert.ok(agree.allowed_term_manifest.some((t) => t.term_id === "water"));

    const enrichOnly = structuredFixture();
    enrichOnly.yong_shen = "";
    enrichOnly.xi_shen = [];
    enrichOnly.ji_shen = [];
    const enrichProj = buildPfaSemanticProjection({
      structured: enrichOnly,
      locale: "en",
    });
    assert.equal(enrichProj.semantic_interpretation.roles.yong_shen?.unresolved, false);
    assert.equal(
      enrichProj.semantic_interpretation.roles.yong_shen?.element_term_id,
      "water",
    );
    assert.ok(
      !enrichProj.semantic_interpretation.unresolved.some(
        (u) => u.reason === "yong_element_conflict",
      ),
    );

    const fallbackOnly = structuredFixture();
    delete fallbackOnly.bazi_enrichment;
    const fallbackProj = buildPfaSemanticProjection({
      structured: fallbackOnly,
      locale: "en",
    });
    assert.equal(
      fallbackProj.semantic_interpretation.roles.yong_shen?.element_term_id,
      "water",
    );
    assert.deepEqual(
      fallbackProj.semantic_interpretation.roles.yong_shen?.source_fields,
      ["structured.yong_shen"],
    );
  });

  await check("xi/ji conflict fail-closed when both sides disagree", () => {
    const structured = structuredFixture();
    // Enrichment has no xi slice (only water); force enrich xi by expanding elements_han
    structured.bazi_enrichment!.yongshen_analysis.elements_han = ["水", "木"];
    structured.xi_shen = ["metal"]; // disagrees with enrich 木
    structured.bazi_enrichment!.yongshen_analysis.ji_elements_han = ["火"];
    structured.ji_shen = ["earth"]; // disagrees
    const proj = buildPfaSemanticProjection({
      structured,
      locale: "en",
    });
    assert.equal(proj.semantic_interpretation.roles.xi_shen[0]?.unresolved, true);
    assert.equal(
      proj.semantic_interpretation.roles.xi_shen[0]?.unresolved_reason,
      "xi_element_conflict",
    );
    assert.ok(!proj.allowed_term_manifest.some((t) => t.term_id === "favorable_element"));
    assert.equal(proj.semantic_interpretation.roles.ji_shen[0]?.unresolved, true);
    assert.ok(!proj.allowed_term_manifest.some((t) => t.term_id === "unfavorable_element"));
  });

  await check("prompt forbids unresolved ziwei as evidence source", () => {
    const en = buildQaPersonalFeatureAnalysisDeveloperPrompt("en");
    assert.ok(en.includes("closed_set_only"));
    assert.ok(en.includes("禁止把 ziwei_closed_set 当作本轮 available 依据性结论的来源"));
    assert.ok(!en.includes("紫微闭集文本只能引用 ziwei_closed_set 本身"));
    assert.ok(
      en.includes(
        "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
      ),
    );
    assert.ok(en.includes("必须从本轮该 term 在 allowed_term_manifest 中列出的来源里选择"));
    assert.ok(!en.includes('"source_fields": ["structured.yong_shen"]'));
  });

  await check("FU3 dual-source: unmapped non-empty fail-closed", () => {
    // enrich valid + fallback unknown → unresolved, no yong/water via yong sources
    const unknownFallback = structuredFixture();
    unknownFallback.yong_shen = "unknown-value";
    const uProj = buildPfaSemanticProjection({
      structured: unknownFallback,
      locale: "en",
    });
    assert.equal(uProj.semantic_interpretation.roles.yong_shen?.unresolved, true);
    assert.equal(
      uProj.semantic_interpretation.roles.yong_shen?.unresolved_reason,
      "yong_element_incomplete_mapping",
    );
    assert.ok(!uProj.allowed_term_manifest.some((t) => t.term_id === "yong_shen"));
    const waterViaYong = uProj.allowed_term_manifest.find((t) => t.term_id === "water");
    if (waterViaYong) {
      assert.ok(
        !waterViaYong.source_fields.some((f) =>
          f.includes("yongshen_analysis.elements_han"),
        ),
      );
    }

    // enrich unknown + fallback valid
    const unknownEnrich = structuredFixture();
    unknownEnrich.bazi_enrichment!.yongshen_analysis.elements_han = ["nonsense"];
    unknownEnrich.yong_shen = "water";
    const eProj = buildPfaSemanticProjection({
      structured: unknownEnrich,
      locale: "en",
    });
    assert.equal(eProj.semantic_interpretation.roles.yong_shen?.unresolved, true);
    assert.ok(!eProj.allowed_term_manifest.some((t) => t.term_id === "yong_shen"));

    // xi: enrich mapped + fallback has unmapped non-empty → incomplete
    const xiIncomplete = structuredFixture();
    xiIncomplete.bazi_enrichment!.yongshen_analysis.elements_han = ["水", "木"];
    xiIncomplete.xi_shen = ["wood", "unknown-value"];
    const xiProj = buildPfaSemanticProjection({
      structured: xiIncomplete,
      locale: "en",
    });
    assert.equal(xiProj.semantic_interpretation.roles.xi_shen[0]?.unresolved, true);
    assert.equal(
      xiProj.semantic_interpretation.roles.xi_shen[0]?.unresolved_reason,
      "xi_element_incomplete_mapping",
    );
    assert.ok(
      !xiProj.allowed_term_manifest.some((t) => t.term_id === "favorable_element"),
    );

    // ji: one of multiple enrich values unmapped → whole role unresolved
    const jiPartial = structuredFixture();
    jiPartial.bazi_enrichment!.yongshen_analysis.ji_elements_han = ["火", "???"];
    jiPartial.ji_shen = [];
    const jiProj = buildPfaSemanticProjection({
      structured: jiPartial,
      locale: "en",
    });
    assert.equal(jiProj.semantic_interpretation.roles.ji_shen[0]?.unresolved, true);
    assert.ok(
      !jiProj.allowed_term_manifest.some((t) => t.term_id === "unfavorable_element"),
    );

    // both empty → no yong binding
    const bothEmpty = structuredFixture();
    bothEmpty.yong_shen = "";
    bothEmpty.bazi_enrichment!.yongshen_analysis.elements_han = [];
    const emptyProj = buildPfaSemanticProjection({
      structured: bothEmpty,
      locale: "en",
    });
    assert.equal(emptyProj.semantic_interpretation.roles.yong_shen, null);
  });

  await check("FU3 index-precise provenance via full validator", () => {
    const profile = profileFixture();
    // Add enrich xi so elements_han.1 exists
    profile.structured.bazi_enrichment!.yongshen_analysis.elements_han = [
      "水",
      "金",
    ];
    profile.structured.xi_shen = ["metal"];
    const proj = buildPfaSemanticProjection({
      structured: profile.structured,
      locale: "en",
      ziwei_closed_set: profile.ziwei_closed_set,
    });
    const cai = proj.allowed_term_manifest.find((t) => t.term_id === "class_cai_xing");
    assert.ok(cai);
    assert.deepEqual(cai!.source_fields, [
      "structured.pattern_structure.concepts.0",
    ]);
    const guan = proj.allowed_term_manifest.find((t) => t.term_id === "class_guan_xing");
    assert.deepEqual(guan!.source_fields, [
      "structured.pattern_structure.concepts.1",
    ]);
    const yong = proj.allowed_term_manifest.find((t) => t.term_id === "yong_shen");
    assert.deepEqual(yong!.source_fields, [
      "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
    ]);
    const fav = proj.allowed_term_manifest.find(
      (t) => t.term_id === "favorable_element",
    );
    assert.ok(
      fav!.source_fields.every((f) => f.endsWith("elements_han.1")),
    );
    const decade = proj.allowed_term_manifest.find((t) => t.term_id === "decade");
    assert.ok(decade);
    assert.ok(
      decade!.source_fields.every(
        (f) => f.includes("start_age") || f.includes("start_year"),
      ),
    );
    assert.ok(!decade!.source_fields.some((f) => f.endsWith(".ganzhi")));
    assert.ok(!decade!.source_fields.includes("structured.da_yun"));

    const siblingConcept = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          {
            type: "term",
            term_id: "class_cai_xing",
            source_fields: ["structured.pattern_structure.concepts.1"],
          },
        ],
        source_fields: ["structured.pattern_structure.concepts.1"],
        analysis_notes: [],
      },
    });
    assert.equal(siblingConcept.ok, false);
    if (!siblingConcept.ok) {
      assert.equal(siblingConcept.reason, "term_source_not_allowed");
    }

    const parentConcepts = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          {
            type: "term",
            term_id: "class_cai_xing",
            source_fields: ["structured.pattern_structure.concepts"],
          },
        ],
        source_fields: ["structured.pattern_structure.concepts"],
        analysis_notes: [],
      },
    });
    assert.equal(parentConcepts.ok, false);

    const yongCitesXi = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          {
            type: "term",
            term_id: "yong_shen",
            source_fields: [
              "structured.bazi_enrichment.yongshen_analysis.elements_han.1",
            ],
          },
        ],
        source_fields: [
          "structured.bazi_enrichment.yongshen_analysis.elements_han.1",
        ],
        analysis_notes: [],
      },
    });
    assert.equal(yongCitesXi.ok, false);

    const xiCitesYong = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          {
            type: "term",
            term_id: "favorable_element",
            source_fields: [
              "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
            ],
          },
        ],
        source_fields: [
          "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
        ],
        analysis_notes: [],
      },
    });
    assert.equal(xiCitesYong.ok, false);

    const hiddenSibling = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          {
            type: "term",
            term_id: "stem_jia",
            // month hidden_stems.0 is 甲; citing .1 (丙) must fail for stem_jia
            source_fields: ["structured.pillars_detail.month.hidden_stems.1"],
          },
        ],
        source_fields: ["structured.pillars_detail.month.hidden_stems.1"],
        analysis_notes: [],
      },
    });
    assert.equal(hiddenSibling.ok, false);

    const hiddenOk = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          {
            type: "term",
            term_id: "stem_jia",
            source_fields: ["structured.pillars_detail.month.hidden_stems.0"],
          },
        ],
        source_fields: ["structured.pillars_detail.month.hidden_stems.0"],
        analysis_notes: [],
      },
    });
    assert.equal(hiddenOk.ok, true);

    const decadeGanzi = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          {
            type: "term",
            term_id: "decade",
            source_fields: ["structured.da_yun.0.ganzhi"],
          },
        ],
        source_fields: ["structured.da_yun.0.ganzhi"],
        analysis_notes: [],
      },
    });
    assert.equal(decadeGanzi.ok, false);

    const decadeOk = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          {
            type: "term",
            term_id: "decade",
            source_fields: ["structured.da_yun.0.start_age"],
          },
        ],
        source_fields: ["structured.da_yun.0.start_age"],
        analysis_notes: [],
      },
    });
    assert.equal(decadeOk.ok, true);
  });

  await check("provenance: unrelated / mixed / parent-too-broad rejected", () => {
    const profile = profileFixture();
    const proj = buildPfaSemanticProjection({
      structured: profile.structured,
      locale: "zh",
      ziwei_closed_set: profile.ziwei_closed_set,
    });
    assert.equal(
      isSourceFieldAllowedForTerm(
        "structured.pillars_detail.day.stem",
        ["structured.pillars_detail.day.stem"],
      ),
      true,
    );
    assert.equal(
      isSourceFieldAllowedForTerm("structured.pillars_detail", [
        "structured.pillars_detail.day.stem",
      ]),
      false,
    );
    assert.equal(
      isSourceFieldAllowedForTerm("structured", ["structured.yong_shen"]),
      false,
    );
    assert.equal(
      isSourceFieldAllowedForTerm("structured.pattern_structure.concepts.0", [
        "structured.pattern_structure.concepts.0",
      ]),
      true,
    );
    assert.equal(
      isSourceFieldAllowedForTerm("structured.pattern_structure.concepts.1", [
        "structured.pattern_structure.concepts.0",
      ]),
      false,
    );
    assert.equal(
      isSourceFieldAllowedForTerm("structured.pattern_structure.concepts", [
        "structured.pattern_structure.concepts.0",
      ]),
      false,
    );
    assert.equal(
      isSourceFieldAllowedForTerm("structured.pattern_structure.source_fields", [
        "structured.pattern_structure.concepts.0",
      ]),
      false,
    );
    assert.equal(
      isSourceFieldAllowedForTerm("structured.da_yun.0.start_age", [
        "structured.da_yun.0.ganzhi",
      ]),
      false,
    );
    assert.equal(
      isSourceFieldAllowedForTerm("structured.da_yun.0.ganzhi", [
        "structured.da_yun.0.ganzhi",
      ]),
      true,
    );

    const ok = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "zh",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "你做选择时更怕把退路一次烧光。",
        basis_segments: [
          {
            type: "term",
            term_id: "yong_shen",
            source_fields: [
              "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
            ],
          },
        ],
        source_fields: [
          "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
        ],
        analysis_notes: [],
      },
    });
    assert.equal(ok.ok, true);

    const mixed = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "zh",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "你做选择时更怕把退路一次烧光。",
        basis_segments: [
          {
            type: "term",
            term_id: "yong_shen",
            source_fields: [
              "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
              "structured.pillars_detail.year.shen_sha",
            ],
          },
        ],
        source_fields: [
          "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
          "structured.pillars_detail.year.shen_sha",
        ],
        analysis_notes: [],
      },
    });
    assert.equal(mixed.ok, false);
    if (!mixed.ok) assert.equal(mixed.reason, "term_source_not_allowed");

    const broad = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "zh",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "你做选择时更怕把退路一次烧光。",
        basis_segments: [
          {
            type: "term",
            term_id: "stem_bing",
            source_fields: ["structured.pillars_detail"],
          },
        ],
        source_fields: ["structured.pillars_detail"],
        analysis_notes: [],
      },
    });
    assert.equal(broad.ok, false);

    const rootExtra = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "zh",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "你做选择时更怕把退路一次烧光。",
        basis_segments: [
          {
            type: "term",
            term_id: "yong_shen",
            source_fields: [
              "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
            ],
          },
        ],
        source_fields: [
          "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
          "structured.da_yun",
        ],
        analysis_notes: [],
      },
    });
    assert.equal(rootExtra.ok, false);
    if (!rootExtra.ok) assert.equal(rootExtra.reason, "root_source_fields_mismatch");
  });

  await check("parse rejects model-emitted code-owned status", () => {
    const r = parseQaPersonalFeatureModelOutput(
      JSON.stringify({
        status: "unavailable",
        plain_analysis: "",
        basis_segments: [],
        source_fields: [],
      }),
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, "model_emitted_code_owned_status");
  });

  await check("parse rejects legacy free-text basis_text", () => {
    const r = parseQaPersonalFeatureModelOutput(
      JSON.stringify({
        status: "available",
        plain_analysis: "You weigh safety first.",
        basis_text: "用神为水",
        source_fields: ["structured.yong_shen"],
      }),
    );
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, "legacy_basis_text_rejected");
  });

  await check("validate rejects invented source_fields", () => {
    const profile = profileFixture();
    const proj = buildPfaSemanticProjection({
      structured: profile.structured,
      locale: "zh",
    });
    const r = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "zh",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "你做选择时更怕把退路一次烧光。",
        basis_segments: [
          {
            type: "term",
            term_id: "day_master",
            source_fields: ["structured.invented_field_xyz"],
          },
        ],
        source_fields: ["structured.invented_field_xyz"],
        analysis_notes: [],
      },
    });
    assert.equal(r.ok, false);
  });

  await check("validate rejects classical jargon in plain_analysis", () => {
    const profile = profileFixture();
    const proj = buildPfaSemanticProjection({
      structured: profile.structured,
      locale: "zh",
    });
    const r = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "zh",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "你日主偏旺，伤官透干会急着表态。",
        basis_segments: [
          {
            type: "term",
            term_id: "day_master",
            source_fields: ["structured.day_master"],
          },
        ],
        source_fields: ["structured.day_master"],
        analysis_notes: [],
      },
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, "plain_has_classical_jargon");
  });

  await check("validate rejects Han in non-zh basis text segments", () => {
    const profile = profileFixture();
    const proj = buildPfaSemanticProjection({
      structured: profile.structured,
      locale: "en",
    });
    const r = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          { type: "text", text: "用神关联 " },
          {
            type: "term",
            term_id: "water",
            source_fields: ["structured.yong_shen"],
          },
        ],
        source_fields: ["structured.yong_shen"],
        analysis_notes: [],
      },
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, "basis_text_contains_han");
  });

  await check("validate rejects unknown term_id", () => {
    const profile = profileFixture();
    const proj = buildPfaSemanticProjection({
      structured: profile.structured,
      locale: "en",
    });
    const r = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          {
            type: "term",
            term_id: "not_a_real_term",
            source_fields: ["structured.day_master"],
          },
        ],
        source_fields: ["structured.day_master"],
        analysis_notes: [],
      },
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, "term_not_in_manifest");
  });

  await check("composeBasisFromSegments builds SSOT markers", () => {
    const profile = profileFixture();
    const proj = buildPfaSemanticProjection({
      structured: profile.structured,
      locale: "en",
    });
    const allowed = new Map(
      proj.allowed_term_manifest.map((t) => [t.term_id, t] as const),
    );
    const composed = composeBasisFromSegments({
      segments: [
        { type: "text", text: "Support role is " },
        {
          type: "term",
          term_id: "yong_shen",
          source_fields: [
            "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
          ],
        },
        { type: "text", text: " with " },
        {
          type: "term",
          term_id: "water",
          source_fields: [
            "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
          ],
        },
        { type: "text", text: "." },
      ],
      locale: "en",
      allowed,
    });
    assert.equal(composed.ok, true);
    if (!composed.ok) return;
    assert.match(composed.basis_text_marked, /⟦t:yong_shen\|/);
    assert.match(composed.basis_text_marked, /⟦t:water\|/);
    assert.ok(composed.basis_text.includes("Water"));
    assert.ok(!composed.basis_text.includes("用神"));
    assert.ok(!composed.basis_text.includes("水"));
  });

  await check("no usable chart → unavailable and zero Luna invoke", async () => {
    const session = testSessionState("s_di21c_none", NOW, {
      original_question: "要不要换工作",
      expires_at: "2027-12-07T18:00:00.000Z",
    });
    let invokes = 0;
    const result = await generateQaPersonalFeatureAnalysis({
      session,
      source_turn_id: "turn_1",
      user_statement: "我在犹豫要不要换工作",
      now: NOW,
      testLunaCaller: async () => {
        invokes += 1;
        throw new Error("should_not_invoke");
      },
    });
    assert.equal(result.artifact.status, "unavailable");
    assert.equal(result.call_meta.model_invoked, false);
    assert.equal(invokes, 0);
    assert.equal(result.call_meta.emit_summary, false);
    assert.strictEqual(result.session_unchanged, session);
  });

  await check("available path: segments → marked basis; no decision write", async () => {
    const session = testSessionState("s_di21c_ok", NOW, {
      original_question: "要不要换工作",
      expires_at: "2027-12-07T18:00:00.000Z",
      locked_output_locale: "zh",
    });
    const before = JSON.stringify({
      dc: session.decision_context ?? null,
      us: session.decision_understanding ?? null,
      bp: session.decision_blueprint ?? null,
    });
    let invokes = 0;
    const result = await generateQaPersonalFeatureAnalysis({
      session,
      source_turn_id: "turn_ok",
      attempt_id: "attempt_ok_1",
      user_statement: "我更怕把退路一次烧光",
      current_question: "要不要换工作",
      now: NOW,
      __testOnlyProfile: profileFixture(),
      testLunaCaller: async (input) => {
        invokes += 1;
        return mockLuna(JSON.stringify(availableSegmentsPayload()))(input);
      },
    });
    assert.equal(invokes, 1);
    assert.equal(result.artifact.status, "available");
    assert.ok(result.artifact.basis_text_marked.includes("⟦t:day_master|"));
    assert.ok(result.artifact.basis_text_marked.includes("⟦t:class_cai_xing|"));
    assert.ok(result.artifact.basis_text_marked.includes("⟦t:water|"));
    assert.ok(!result.artifact.basis_text.includes("财官同现"));
    assert.ok(!result.artifact.basis_text.includes("用神为水"));
    assert.equal(result.artifact.attempt_id, "attempt_ok_1");
    assert.equal(result.call_meta.model_invoked, true);
    assert.equal(
      JSON.stringify({
        dc: session.decision_context ?? null,
        us: session.decision_understanding ?? null,
        bp: session.decision_blueprint ?? null,
      }),
      before,
    );
  });

  await check("EN available path: no Han in composed basis", async () => {
    const session = testSessionState("s_di21c_en", NOW, {
      original_question: "Should I change jobs",
      expires_at: "2027-12-07T18:00:00.000Z",
      locked_output_locale: "en",
    });
    const result = await generateQaPersonalFeatureAnalysis({
      session,
      source_turn_id: "turn_en",
      attempt_id: "attempt_en",
      locale: "en",
      user_statement: "I am torn between a startup offer and staying.",
      current_question: "Should I change jobs",
      now: NOW,
      __testOnlyProfile: profileFixture(),
      testLunaCaller: mockLuna(
        JSON.stringify({
          status: "available",
          plain_analysis:
            "Your profile does not push you toward safety or change alone; check whether authority matches accountability.",
          basis_segments: [
            { type: "text", text: "The profile shows " },
            {
              type: "term",
              term_id: "class_cai_xing",
              source_fields: ["structured.pattern_structure.concepts.0"],
            },
            { type: "text", text: " with " },
            {
              type: "term",
              term_id: "class_guan_xing",
              source_fields: ["structured.pattern_structure.concepts.1"],
            },
            { type: "text", text: ", and " },
            {
              type: "term",
              term_id: "yong_shen",
              source_fields: [
                "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
              ],
            },
            { type: "text", text: " linked to " },
            {
              type: "term",
              term_id: "water",
              source_fields: [
                "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
              ],
            },
            { type: "text", text: "." },
          ],
          source_fields: [
            "structured.pattern_structure.concepts.0",
            "structured.pattern_structure.concepts.1",
            "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
          ],
          analysis_notes: [],
        }),
      ),
    });
    assert.equal(result.artifact.status, "available");
    assert.ok(!/[\u3400-\u9FFF]/.test(result.artifact.basis_text));
    assert.ok(result.artifact.basis_text.includes("Water"));
    assert.match(result.artifact.basis_text_marked, /⟦t:water\|/);
  });

  await check("pattern metadata / da_yun timing cannot provenance stem terms", () => {
    const profile = profileFixture();
    const proj = buildPfaSemanticProjection({
      structured: profile.structured,
      locale: "en",
    });
    const meta = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          {
            type: "term",
            term_id: "class_cai_xing",
            source_fields: ["structured.pattern_structure.source_fields"],
          },
        ],
        source_fields: ["structured.pattern_structure.source_fields"],
        analysis_notes: [],
      },
    });
    assert.equal(meta.ok, false);

    const ageAsStem = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          {
            type: "term",
            term_id: "stem_ren",
            source_fields: ["structured.da_yun.0.start_age"],
          },
        ],
        source_fields: ["structured.da_yun.0.start_age"],
        analysis_notes: [],
      },
    });
    assert.equal(ageAsStem.ok, false);

    const ganzhiOk = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          {
            type: "term",
            term_id: "stem_ren",
            source_fields: ["structured.da_yun.0.ganzhi"],
          },
        ],
        source_fields: ["structured.da_yun.0.ganzhi"],
        analysis_notes: [],
      },
    });
    assert.equal(ganzhiOk.ok, true);

    const yearAsElement = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          {
            type: "term",
            term_id: "water",
            source_fields: ["structured.da_yun.0.start_year"],
          },
        ],
        source_fields: ["structured.da_yun.0.start_year"],
        analysis_notes: [],
      },
    });
    assert.equal(yearAsElement.ok, false);

    const ziweiCite = validateQaPersonalFeatureModelOutput({
      profile,
      locale: "en",
      allowed_term_manifest: proj.allowed_term_manifest,
      output: {
        status: "available",
        plain_analysis: "You prefer a thicker safety pad before moving.",
        basis_segments: [
          {
            type: "term",
            term_id: "stem_bing",
            source_fields: ["ziwei_closed_set"],
          },
        ],
        source_fields: ["ziwei_closed_set"],
        analysis_notes: [],
      },
    });
    assert.equal(ziweiCite.ok, false);
    assert.ok(
      !proj.allowed_term_manifest.some((t) => t.concept_type === "ziwei"),
    );
  });

  await check("model none → status none", async () => {
    const session = testSessionState("s_di21c_model_none", NOW, {
      original_question: "要不要换工作",
      expires_at: "2027-12-07T18:00:00.000Z",
    });
    const result = await generateQaPersonalFeatureAnalysis({
      session,
      source_turn_id: "turn_none",
      now: NOW,
      __testOnlyProfile: profileFixture(),
      testLunaCaller: mockLuna(
        JSON.stringify({
          status: "none",
          plain_analysis: "",
          basis_segments: [],
          source_fields: [],
          analysis_notes: ["insufficient relevance"],
        }),
      ),
    });
    assert.equal(result.artifact.status, "none");
    assert.equal(result.artifact.plain_analysis, "");
    assert.equal(result.call_meta.model_invoked, true);
  });

  await check("per-turn independence: distinct analysis_id / attempt_id", async () => {
    const session = testSessionState("s_di21c_indep", NOW, {
      original_question: "要不要换工作",
      expires_at: "2027-12-07T18:00:00.000Z",
    });
    const luna = mockLuna(JSON.stringify(availableSegmentsPayload()));
    const a = await generateQaPersonalFeatureAnalysis({
      session,
      source_turn_id: "turn_a",
      attempt_id: "attempt_a",
      now: NOW,
      __testOnlyProfile: profileFixture(),
      testLunaCaller: luna,
    });
    const b = await generateQaPersonalFeatureAnalysis({
      session,
      source_turn_id: "turn_b",
      attempt_id: "attempt_b",
      now: NOW,
      __testOnlyProfile: profileFixture(),
      testLunaCaller: luna,
    });
    assert.notEqual(a.artifact.analysis_id, b.artifact.analysis_id);
    assert.equal(a.artifact.source_turn_id, "turn_a");
    assert.equal(b.artifact.source_turn_id, "turn_b");
    assert.equal(a.artifact.attempt_id, "attempt_a");
    assert.equal(b.artifact.attempt_id, "attempt_b");
  });

  await check("unknown term_id from model → failed artifact", async () => {
    const session = testSessionState("s_di21c_bad_term", NOW, {
      original_question: "要不要换工作",
      expires_at: "2027-12-07T18:00:00.000Z",
    });
    const result = await generateQaPersonalFeatureAnalysis({
      session,
      source_turn_id: "turn_bad",
      now: NOW,
      __testOnlyProfile: profileFixture(),
      testLunaCaller: mockLuna(
        JSON.stringify({
          status: "available",
          plain_analysis: "你更在意把选择拆成可回撤的一步。",
          basis_segments: [
            {
              type: "term",
              term_id: "fabricated_slug",
              source_fields: ["structured.day_master"],
            },
          ],
          source_fields: ["structured.day_master"],
          analysis_notes: [],
        }),
      ),
    });
    assert.equal(result.artifact.status, "failed");
    assert.equal(result.artifact.reason, "term_not_in_manifest");
  });

  console.log(`\nDI21-C done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
