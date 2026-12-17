/**
 * DI21-G — PFA evidence terminology (Phase-1 segments → SSOT markers → UI).
 *
 * Main path no longer Chinese free-text scan/replace. This suite verifies
 * composeBasisFromSegments + Glossary/RichReading soft display.
 *
 * Run:
 *   node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-g-pfa-evidence-terms.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MarkedInline } from "../components/cross-product/GlossaryText";
import { RichReadingText } from "../components/cross-product/RichReadingText";
import {
  composeBasisFromSegments,
  visibleSoftLabelsFromMarkedBasis,
  type QaPersonalFeatureBasisSegment,
} from "../lib/poju/decision-intake/qa-personal-feature-analysis";
import { buildQaPersonalFeatureAnalysisDeveloperPrompt } from "../lib/poju/decision-intake/qa-personal-feature-analysis-prompt";
import {
  buildPfaSemanticProjection,
  type PfaAllowedTerm,
} from "../lib/poju/decision-intake/pfa-semantic-projection";
import type { ProfileStructured } from "../lib/calculations/build-profile-structured";
import { glossOf, termOf } from "../lib/glossary/pojulife-terms";

let passed = 0;
let failed = 0;

function check(label: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (e) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    console.error(e);
  }
}

const countButtons = (html: string) =>
  (html.match(/role="button"/g) || []).length;

function fixtureStructured(): ProfileStructured {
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
    four_pillars: { year: "甲子", month: "丙寅", day: "丙午", hour: "庚戌" },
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
        hidden_stems: [],
        shen_sha: [],
      },
      day: {
        ganzhi: "丙午",
        stem: "丙",
        branch: "午",
        ten_god: "日主",
        hidden_stems: [],
        shen_sha: [],
      },
      hour: {
        ganzhi: "庚戌",
        stem: "庚",
        branch: "戌",
        ten_god: "正官",
        hidden_stems: [],
        shen_sha: [],
      },
    },
    da_yun: [{ ganzhi: "壬辰", start_age: 32, start_year: 2023 }],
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

function allowedMap(locale: string): Map<string, PfaAllowedTerm> {
  const proj = buildPfaSemanticProjection({
    structured: fixtureStructured(),
    locale,
  });
  return new Map(proj.allowed_term_manifest.map((t) => [t.term_id, t] as const));
}

function incidentSegments(): QaPersonalFeatureBasisSegment[] {
  return [
    { type: "text", text: "The profile records a balanced-strength " },
    {
      type: "term",
      term_id: "day_master",
      source_fields: ["structured.day_master"],
    },
    { type: "text", text: " (" },
    {
      type: "term",
      term_id: "stem_bing",
      source_fields: ["structured.pillars_detail.day.stem"],
    },
    { type: "text", text: ") with " },
    {
      type: "term",
      term_id: "class_cai_xing",
      source_fields: ["structured.pattern_structure.concepts.0"],
    },
    { type: "text", text: " and " },
    {
      type: "term",
      term_id: "class_guan_xing",
      source_fields: ["structured.pattern_structure.concepts.1"],
    },
    { type: "text", text: " co-present. " },
    {
      type: "term",
      term_id: "yong_shen",
      source_fields: [
        "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
      ],
    },
    { type: "text", text: " is linked to " },
    {
      type: "term",
      term_id: "water",
      source_fields: [
        "structured.bazi_enrichment.yongshen_analysis.elements_han.0",
      ],
    },
    { type: "text", text: ", and " },
    {
      type: "term",
      term_id: "favorable_element",
      source_fields: ["structured.xi_shen.0"],
    },
    { type: "text", text: " to " },
    {
      type: "term",
      term_id: "metal",
      source_fields: ["structured.xi_shen.0"],
    },
    { type: "text", text: ". The current " },
    {
      type: "term",
      term_id: "decade",
      source_fields: ["structured.da_yun.0.start_age"],
    },
    { type: "text", text: " emphasizes " },
    {
      type: "term",
      term_id: "qi_sha",
      source_fields: ["structured.pillars_detail.hour.ten_god"],
    },
    { type: "text", text: " themes relative to the " },
    {
      type: "term",
      term_id: "day_master",
      source_fields: ["structured.day_master"],
    },
    { type: "text", text: "." },
  ];
}

console.log("DI21-G PFA evidence terms (Phase-1)\n");

check("prompt uses basis_segments protocol; no traditional-source marking mandate", () => {
  const en = buildQaPersonalFeatureAnalysisDeveloperPrompt("en");
  assert.ok(en.includes("basis_segments"));
  assert.ok(en.includes("allowed_term_manifest"));
  assert.ok(en.includes("semantic_interpretation"));
  assert.ok(en.includes("禁止出现任何汉字"));
  assert.ok(en.includes("closed_set_only"));
  assert.ok(en.includes("禁止把 ziwei_closed_set 当作本轮 available 依据性结论的来源"));
  assert.ok(
    en.includes("structured.bazi_enrichment.yongshen_analysis.elements_han.0"),
  );
  assert.ok(en.includes("必须从本轮该 term 在 allowed_term_manifest 中列出的来源里选择"));
  assert.ok(!en.includes('"source_fields": ["structured.yong_shen"]'));
  assert.ok(!en.includes("保留代码术语表可识别的规范传统源词原形"));
  const src = readFileSync(
    join(process.cwd(), "lib/poju/decision-intake/qa-personal-feature-analysis.ts"),
    "utf8",
  );
  assert.ok(!src.includes("markCaiGuanCoPresenceCompositional"));
  assert.ok(!src.includes("encodeAndPolishDeliveryEvidence"));
  assert.ok(src.includes("composeBasisFromSegments"));
});

check("wuxing five-language standard names", () => {
  assert.equal(termOf("wood", "en"), "Wood");
  assert.equal(termOf("water", "es"), "Agua");
  assert.equal(termOf("fire", "de"), "Feuer");
  assert.equal(termOf("metal", "fr"), "Métal");
  assert.equal(termOf("earth", "zh"), "土");
  for (const slug of ["wood", "fire", "earth", "metal", "water"]) {
    for (const loc of ["zh", "en", "es", "de", "fr"]) {
      assert.ok(glossOf(slug, loc)?.includes("Five-Element") || glossOf(slug, loc)?.includes("五行") || glossOf(slug, loc)?.includes("Cinco") || glossOf(slug, loc)?.includes("Fünf") || glossOf(slug, loc)?.includes("Cinq"), `${slug}/${loc}`);
    }
  }
});

for (const loc of ["en", "es", "fr", "de", "zh"] as const) {
  check(`incident segments compose + soft render · ${loc}`, () => {
    const allowed = allowedMap(loc);
    // qi_sha may not be in manifest from hour ten_god 正官 — ensure it is allowed via hour or add from pillars
    if (!allowed.has("qi_sha")) {
      // Use zheng_guan from hour instead for locales when qi_sha absent
      const segs = incidentSegments().map((s) =>
        s.type === "term" && s.term_id === "qi_sha"
          ? {
              type: "term" as const,
              term_id: "zheng_guan",
              source_fields: ["structured.pillars_detail.hour.ten_god"],
            }
          : s,
      );
      const composed = composeBasisFromSegments({
        segments: segs,
        locale: loc,
        allowed,
      });
      assert.equal(composed.ok, true, composed.ok ? "ok" : composed.reason);
      if (!composed.ok) return;
      assert.ok(composed.basis_text_marked.includes("⟦t:class_cai_xing|"));
      assert.ok(composed.basis_text_marked.includes("⟦t:water|"));
      if (loc !== "zh") {
        assert.ok(!/[\u3400-\u9FFF]/.test(composed.basis_text));
      }
      const soft = visibleSoftLabelsFromMarkedBasis(composed.basis_text_marked);
      assert.ok(soft.includes(termOf("class_cai_xing", loc)!));
      assert.ok(soft.includes(termOf("water", loc)!));
      const html = renderToStaticMarkup(
        React.createElement(RichReadingText, {
          text: composed.basis_text_marked,
          locale: loc,
          layer: "evidence",
        }),
      );
      assert.ok(countButtons(html) >= 3);
      assert.ok(!html.includes("财官同现"));
      assert.ok(!html.includes("用神为水"));
      return;
    }
    const composed = composeBasisFromSegments({
      segments: incidentSegments(),
      locale: loc,
      allowed,
    });
    assert.equal(composed.ok, true, composed.ok ? "ok" : composed.reason);
    if (!composed.ok) return;
    assert.ok(composed.basis_text_marked.includes("⟦t:class_cai_xing|"));
    assert.ok(composed.basis_text_marked.includes("⟦t:yong_shen|"));
    assert.ok(composed.basis_text_marked.includes("⟦t:water|"));
    if (loc !== "zh") {
      assert.ok(!/[\u3400-\u9FFF]/.test(composed.basis_text));
    }
    const soft = visibleSoftLabelsFromMarkedBasis(composed.basis_text_marked);
    assert.ok(soft.includes(termOf("class_cai_xing", loc)!));
    assert.ok(soft.includes(termOf("water", loc)!));
    const html = renderToStaticMarkup(
      React.createElement(MarkedInline, {
        text: composed.basis_text_marked,
        locale: loc,
        layer: "evidence",
      }),
    );
    assert.ok(countButtons(html) >= 3);
    assert.ok(!html.includes("财"));
    assert.ok(!html.includes("官"));
  });
}

check("reject term not in allowed manifest", () => {
  const allowed = allowedMap("en");
  const composed = composeBasisFromSegments({
    segments: [
      {
        type: "term",
        term_id: "totally_fake",
        source_fields: ["structured.day_master"],
      },
    ],
    locale: "en",
    allowed,
  });
  assert.equal(composed.ok, false);
  if (!composed.ok) assert.equal(composed.reason, "term_not_in_manifest");
});

check("semantic projection splits 财官同现 / 用神为水 / 喜神为金", () => {
  const proj = buildPfaSemanticProjection({
    structured: fixtureStructured(),
    locale: "en",
    ziwei_closed_set: "命宫：紫微",
  });
  assert.deepEqual(proj.semantic_interpretation.pattern?.concepts, [
    "class_cai_xing",
    "class_guan_xing",
  ]);
  assert.equal(proj.semantic_interpretation.pattern?.unresolved, false);
  assert.equal(proj.semantic_interpretation.roles.yong_shen?.element_term_id, "water");
  assert.equal(
    proj.semantic_interpretation.roles.xi_shen[0]?.element_term_id,
    "metal",
  );
  assert.equal(proj.semantic_interpretation.roles.yong_shen?.role_term_id, "yong_shen");
  assert.equal(
    proj.semantic_interpretation.roles.xi_shen[0]?.role_term_id,
    "favorable_element",
  );
  assert.equal(proj.semantic_interpretation.season_element?.element_term_id, "wood");
  const year = proj.semantic_interpretation.pillars.find((p) => p.pillar === "year");
  assert.equal(year?.stem_element_term_id, "wood");
  assert.equal(year?.branch_element_term_id, "water");
  assert.equal(year?.hidden_stems[0]?.element_term_id, "water");
  assert.equal(proj.semantic_interpretation.ziwei.unresolved, true);
});

console.log(`\nDI21-G done: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
