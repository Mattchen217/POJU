/**
 * DI21-G / G-R1 / G-R2 / P3 — PFA basis evidence terminology pipeline.
 *
 * P3: align with DI2 encodeAndPolishDeliveryEvidence → soft SSOT display
 * (白话连接 + POJU 自有术语). No canonical traditional final display.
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
  composeCaiGuanAppearTogetherMarked,
  markQaPersonalFeatureBasisText,
  validateMarkedPfaBasisText,
  visibleSoftLabelsFromMarkedBasis,
} from "../lib/poju/decision-intake/qa-personal-feature-analysis";
import { buildQaPersonalFeatureAnalysisDeveloperPrompt } from "../lib/poju/decision-intake/qa-personal-feature-analysis-prompt";
import { PEEL_SOFT_JOIN } from "../lib/poju/peel-term-cluster";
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

function mustMark(text: string, locale: string): string {
  const r = markQaPersonalFeatureBasisText(text, locale);
  assert.equal(r.ok, true, r.ok ? "expected ok" : r.reason);
  return r.marked;
}

const countButtons = (html: string) =>
  (html.match(/role="button"/g) || []).length;

/** Separators prevent peel-cluster collapsing adjacent markers into one TermMark. */
const PREMARKED_BASIS = [
  "⟦t:day_master|本元|个性的最深层内核⟧与",
  "⟦t:stem_geng|刚锋|刚强果决的批判性能量⟧在",
  "⟦t:in_season|得时|正踩在当季底色上⟧时，",
  "⟦t:pl_month_stem|脉呈|月干所呈的结构倾向⟧承",
  "⟦t:stem_ji|润壤|湿润包容的滋养能量⟧，",
  "⟦t:pl_year_stem|世彰|年干的外在显象⟧见",
  "⟦t:stem_ding|烛荧|细火外显的表达⟧与",
  "⟦t:pl_protrusion|浮见|透干显露的锋面⟧，",
  "⟦t:pl_day_branch|核渊|日支藏深的内核⟧藏深。",
  "结构张力指向当前职业选择中的进取与守养权衡。",
].join("");

const MULTI_PARA_WITH_REPEATS = [
  "第一段：⟦t:day_master|本元|个性的最深层内核⟧与⟦t:stem_geng|刚锋|刚强果决⟧、⟦t:in_season|得时|当季⟧。",
  "",
  "第二段再次出现：⟦t:day_master|本元|个性的最深层内核⟧仍须可悬停；另有⟦t:stem_ji|润壤|滋养⟧。",
  "",
  "同段重复：⟦t:day_master|本元|个性的最深层内核⟧再⟦t:day_master|本元|个性的最深层内核⟧。",
].join("\n\n");

const ADJACENT_PEEL_CLUSTER =
  "结构：⟦t:day_master|本元|个性的最深层内核⟧⟦t:strong_self|充沛|自身能量充沛⟧，权衡进取。";

const UNKNOWN_RAW_MARKER =
  "说明：⟦t:not_a_real_term_xyz|玄玄玄玄|伪造释义⟧不应权威悬停。";

/** Natural-language basis with traditional source terms (DI2-style model output). */
const NATURAL_TRADITIONAL_BASIS =
  "日主偏旺，用神取水，喜神助润，庚金外展形成表达锋面；结构张力指向进取与守养的权衡。";

function main() {
  console.log("DI21-G / R1+R2 / P3 PFA evidence terminology pipeline");

  // ── P3 Prompt ────────────────────────────────────────────────────────────
  for (const loc of ["zh", "en", "es", "de", "fr"] as const) {
    check(`P3 prompt (${loc}): basis_text requires traditional source for marking`, () => {
      const p = buildQaPersonalFeatureAnalysisDeveloperPrompt(loc);
      assert.match(p, /规范传统源词|可识别的规范传统源词|供代码打标/);
      assert.match(p, /不得把每个源词都改写成泛化白话|找不到可打标对象/);
      assert.match(p, /禁止输出 POJU 自有术语/);
      assert.match(p, /不得输出.*⟦t:/);
      assert.match(p, /plain_analysis/);
      assert.match(p, /白话/);
      assert.match(p, /不强制固定术语数量/);
      assert.match(p, /解释连接句必须全部使用该语言/);
      assert.match(p, /个人特征分析顾问|Personal Feature Analysis/);
      assert.match(p, /你不是主问答模型/);
      assert.doesNotMatch(p, /termDisplayMode|canonical-term|正式术语必须保留/);
    });
  }

  check("server mark path keeps/creates markers for traditional inventory", () => {
    const traditionalHeavy =
      "日主本元得时，庚金刚锋外展，己土润壤，辰土脉呈，丙火烛荧，丁火浮见，壬水核渊。";
    const marked = mustMark(traditionalHeavy, "zh");
    assert.ok(marked.includes("⟦t:"));
    assert.ok((marked.match(/⟦t:/g) || []).length >= 3);
  });

  check("MarkedInline evidence exceeds chat 2-mark cap", () => {
    const legacyHtml = renderToStaticMarkup(
      React.createElement(MarkedInline, {
        text: PREMARKED_BASIS,
        locale: "zh",
        layer: "legacy",
      }),
    );
    const evidenceHtml = renderToStaticMarkup(
      React.createElement(MarkedInline, {
        text: PREMARKED_BASIS,
        locale: "zh",
        layer: "evidence",
      }),
    );
    assert.equal(evidenceHtml.includes("⟦t:"), false);
    assert.ok(countButtons(legacyHtml) <= 2);
    assert.ok(countButtons(evidenceHtml) > 2);
    assert.ok(countButtons(evidenceHtml) >= 5);
  });

  check("RichReadingText evidence: same-id + cross-para repeats stay interactive", () => {
    const html = renderToStaticMarkup(
      React.createElement(RichReadingText, {
        text: MULTI_PARA_WITH_REPEATS,
        locale: "zh",
        layer: "evidence",
      }),
    );
    assert.equal(html.includes("⟦t:"), false);
    const buttons = countButtons(html);
    assert.ok(
      buttons >= 6,
      `expected ≥6 interactive marks across repeats, got ${buttons}`,
    );
    assert.ok(html.includes("reading-p--evidence"));
  });

  check("RichReadingText evidence: >2 distinct terms in one paragraph", () => {
    const onePara =
      "⟦t:day_master|本元|内核⟧、⟦t:stem_geng|刚锋|刚⟧、⟦t:in_season|得时|季⟧并置。";
    const html = renderToStaticMarkup(
      React.createElement(RichReadingText, {
        text: onePara,
        locale: "zh",
        layer: "evidence",
      }),
    );
    assert.equal(html.includes("⟦t:"), false);
    assert.ok(countButtons(html) >= 3);
    assert.ok(html.includes("reading-p--evidence"));
  });

  check("RichReadingText evidence: adjacent peel cluster merges soft labels", () => {
    const softA = termOf("day_master", "zh") || "本元";
    const softB = termOf("strong_self", "zh") || "充沛";
    const joined = `${softA}${PEEL_SOFT_JOIN}${softB}`;
    const html = renderToStaticMarkup(
      React.createElement(RichReadingText, {
        text: ADJACENT_PEEL_CLUSTER,
        locale: "zh",
        layer: "evidence",
      }),
    );
    assert.equal(html.includes("⟦t:"), false);
    assert.ok(
      html.includes(joined) || html.includes(PEEL_SOFT_JOIN),
      `expected peel join ${joined}`,
    );
    assert.equal(countButtons(html), 1);
    assert.ok(html.includes("reading-p--evidence"));
  });

  check("RichReadingText evidence: unknown raw marker is plain fallback", () => {
    const html = renderToStaticMarkup(
      React.createElement(RichReadingText, {
        text: UNKNOWN_RAW_MARKER,
        locale: "zh",
        layer: "evidence",
      }),
    );
    assert.equal(html.includes("⟦t:"), false);
    assert.equal(html.includes("not_a_real_term_xyz"), false);
    assert.equal(countButtons(html), 0);
    assert.ok(html.includes("玄玄玄玄"));
  });

  check("legacy still caps repeats / density", () => {
    const html = renderToStaticMarkup(
      React.createElement(RichReadingText, {
        text: MULTI_PARA_WITH_REPEATS,
        locale: "zh",
      }),
    );
    assert.ok(countButtons(html) <= 4);
  });

  check("legacy/body still denser-capped than evidence on same peel+dense text", () => {
    const dense = `${PREMARKED_BASIS}\n\n${ADJACENT_PEEL_CLUSTER}`;
    const legacy = renderToStaticMarkup(
      React.createElement(RichReadingText, {
        text: dense,
        locale: "zh",
        layer: "legacy",
      }),
    );
    const evidence = renderToStaticMarkup(
      React.createElement(RichReadingText, {
        text: dense,
        locale: "zh",
        layer: "evidence",
      }),
    );
    assert.ok(countButtons(legacy) < countButtons(evidence));
  });

  check("premarked term ids resolve SSOT soft + non-empty definition", () => {
    const ids = [...PREMARKED_BASIS.matchAll(/⟦t:([^|⟧]+)/g)].map((m) => m[1]!);
    assert.ok(ids.length >= 5);
    let resolved = 0;
    for (const id of ids) {
      const soft = termOf(id, "zh") || "";
      const gloss = glossOf(id, "zh") || "";
      if (soft && gloss.trim()) resolved += 1;
    }
    assert.ok(resolved >= 5);
  });

  check("unknown closed-set term is not forged into authoritative hover", () => {
    const fake = "这里出现一个闭集外词「玄玄玄玄」不应变成权威悬停。";
    const out = mustMark(fake, "zh");
    assert.doesNotMatch(out, /⟦t:[^⟧]*玄玄玄玄/);
  });

  check("PFA corner uses evidence soft display; no canonical mode", () => {
    const corner = readFileSync(
      join(process.cwd(), "components/poju/PersonalFeatureAnalysisCorner.tsx"),
      "utf8",
    );
    assert.match(corner, /layer=["']evidence["']/);
    assert.match(corner, /plain_analysis/);
    assert.doesNotMatch(corner, /termDisplayMode/);
    assert.doesNotMatch(
      corner,
      /plain_analysis[\s\S]{0,120}layer=["']evidence["']/,
    );
  });

  check("markQaPersonalFeatureBasisText reuses DI2 encodeAndPolish; no soft LLM", () => {
    const src = readFileSync(
      join(
        process.cwd(),
        "lib/poju/decision-intake/qa-personal-feature-analysis.ts",
      ),
      "utf8",
    );
    assert.match(src, /encodeAndPolishDeliveryEvidence/);
    assert.doesNotMatch(src, /runEvidenceSoftGenerate\(/);
  });

  // ── P3: raw → mark → soft display ───────────────────────────────────────

  check("P3: natural traditional basis maps to expected slugs", () => {
    const marked = mustMark(NATURAL_TRADITIONAL_BASIS, "zh");
    assert.match(marked, /⟦t:day_master\|/);
    assert.match(marked, /⟦t:yong_shen\|/);
    assert.match(marked, /⟦t:favorable_element\|/);
    assert.match(marked, /⟦t:stem_geng\|/);
    // Connective prose survives
    assert.match(visibleSoftLabelsFromMarkedBasis(marked), /结构张力|权衡/);
  });

  check("P3: marked basis renders POJU soft labels via termOf (not traditional)", () => {
    const marked = mustMark(
      "日主与用神、庚金共同构成当前选择的结构张力。",
      "zh",
    );
    const html = renderToStaticMarkup(
      React.createElement(RichReadingText, {
        text: marked,
        locale: "zh",
        layer: "evidence",
      }),
    );
    const softDay = termOf("day_master", "zh")!;
    const softYong = termOf("yong_shen", "zh")!;
    const softGeng = termOf("stem_geng", "zh")!;
    assert.ok(html.includes(softDay), `expected soft ${softDay}`);
    assert.ok(html.includes(softYong), `expected soft ${softYong}`);
    assert.ok(html.includes(softGeng), `expected soft ${softGeng}`);
    // Branded soft display — not raw traditional as final visible brand
    assert.equal(html.includes("日主"), false);
    assert.equal(html.includes("用神"), false);
    assert.ok(countButtons(html) >= 2);
    assert.ok(html.includes("结构张力") || html.includes("选择"));
  });

  check("P3: stem-element 庚金 maps through shared DI2 stem compound path", () => {
    const marked = mustMark("结构上庚金外展，与壬水制化相关。", "zh");
    assert.match(marked, /⟦t:stem_geng\|/);
    assert.match(marked, /⟦t:stem_ren\|/);
    const html = renderToStaticMarkup(
      React.createElement(RichReadingText, {
        text: marked,
        locale: "zh",
        layer: "evidence",
      }),
    );
    assert.ok(html.includes(termOf("stem_geng", "zh")!));
    assert.ok(html.includes(termOf("stem_ren", "zh")!));
  });

  check("P3: multi-para marked basis preserves paragraph breaks for repeats", () => {
    const raw = [
      "第一段：日主与用神。",
      "",
      "第二段再次出现：日主仍须可悬停。",
    ].join("\n\n");
    const marked = mustMark(raw, "zh");
    assert.ok(marked.includes("\n\n"), "paragraph breaks must survive");
    const html = renderToStaticMarkup(
      React.createElement(RichReadingText, {
        text: marked,
        locale: "zh",
        layer: "evidence",
      }),
    );
    assert.ok(countButtons(html) >= 2);
    assert.ok(html.includes(termOf("day_master", "zh")!));
  });

  check("P3: 财官同现 compositional still works", () => {
    const composed = composeCaiGuanAppearTogetherMarked("zh");
    assert.ok(composed);
    assert.match(composed!, /⟦t:class_cai_xing\|/);
    assert.match(composed!, /⟦t:class_guan_xing\|/);
    const marked = mustMark("盘面见财官同现倾向，需看资源与责任的同频。", "zh");
    assert.match(marked, /⟦t:class_cai_xing\|/);
    assert.match(marked, /⟦t:class_guan_xing\|/);
    assert.ok(!marked.includes("财官同现"));
  });

  check("P3: tooltip gloss resolves from SSOT across locales", () => {
    for (const loc of ["zh", "en", "es", "de", "fr"] as const) {
      const soft = termOf("day_master", loc);
      const gloss = glossOf("day_master", loc);
      assert.ok(soft && soft.trim(), `termOf day_master ${loc}`);
      assert.ok(gloss && gloss.trim(), `glossOf day_master ${loc}`);
      const marked = mustMark("日主偏旺，连接句 stays readable。", loc);
      assert.match(marked, /⟦t:day_master\|/);
      const html = renderToStaticMarkup(
        React.createElement(MarkedInline, {
          text: marked,
          locale: loc,
          layer: "evidence",
        }),
      );
      assert.ok(html.includes(soft!), `visible soft for ${loc}`);
      assert.equal(html.includes("日主"), false);
    }
  });

  check("P3: unknown term never becomes authoritative button", () => {
    const marked = mustMark("这里用了玄玄玄玄，不应变成权威术语。", "zh");
    const html = renderToStaticMarkup(
      React.createElement(RichReadingText, {
        text: marked,
        locale: "zh",
        layer: "evidence",
      }),
    );
    assert.doesNotMatch(marked, /⟦t:[^⟧]*玄玄玄玄/);
    // May appear as plain text, but not as glossary button with forged slug
    assert.equal(html.includes("not_a_real"), false);
  });

  // ── P3-FU1: post-mark fail-closed gates ──────────────────────────────────

  check("P3-FU1: unresolved ⟦w:⟧ slot fails mark (not available text)", () => {
    const r = markQaPersonalFeatureBasisText(
      "日主偏旺，另有⟦w:完全假造词xyz⟧。",
      "zh",
    );
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.match(r.reason, /unresolved_term_slot/);
  });

  check("P3-FU1: residual bare traditional outside markers fails validate", () => {
    const gate = validateMarkedPfaBasisText("日主偏旺，仍有裸源词。");
    assert.equal(gate.ok, false);
    if (gate.ok) return;
    assert.match(gate.reason, /bare_term:basis_text:日主/);
  });

  check("P3-FU1: valid markers are masked so source terms do not false-trip", () => {
    const marked = mustMark("日主与用神构成张力。", "zh");
    const gate = validateMarkedPfaBasisText(marked);
    assert.equal(gate.ok, true, gate.ok ? "ok" : gate.reason);
    // Soft labels in marker slots must not be treated as residual traditional.
    assert.ok(marked.includes("⟦t:day_master|"));
  });

  check("P3-FU1: residual gate after successful mark of supported terms", () => {
    const marked = mustMark(NATURAL_TRADITIONAL_BASIS, "zh");
    assert.equal(validateMarkedPfaBasisText(marked).ok, true);
  });

  console.log(
    `\nDI21-G / R1+R2 / P3 / FU1 PFA evidence terms done: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
}

main();
