/**
 * DI21-G / G-R1 / G-R2 — PFA basis evidence-layer term hover (RichReadingText SSR).
 *
 * Run:
 *   node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-g-pfa-evidence-terms.ts
 *
 * SSR proves interactive nodes exist; browser hover/click/keyboard/portal is
 * NOT verified here.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MarkedInline } from "../components/cross-product/GlossaryText";
import { RichReadingText } from "../components/cross-product/RichReadingText";
import { markQaPersonalFeatureBasisText } from "../lib/poju/decision-intake/qa-personal-feature-analysis";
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

/** Adjacent different markers — peel cluster (no vernacular between). */
const ADJACENT_PEEL_CLUSTER =
  "结构：⟦t:day_master|本元|个性的最深层内核⟧⟦t:strong_self|充沛|自身能量充沛⟧，权衡进取。";

/** Closed-set-unknown raw marker — must not become authoritative button. */
const UNKNOWN_RAW_MARKER =
  "说明：⟦t:not_a_real_term_xyz|玄玄玄玄|伪造释义⟧不应权威悬停。";

function main() {
  console.log("DI21-G / R1+R2 PFA evidence terms");

  check("server mark path keeps/creates markers for traditional inventory", () => {
    const traditionalHeavy =
      "日主本元得时，庚金刚锋外展，己土润壤，辰土脉呈，丙火烛荧，丁火浮见，壬水核渊。";
    const marked = markQaPersonalFeatureBasisText(traditionalHeavy, "zh");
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
    // Independent of button count — class must actually be present.
    assert.ok(
      html.includes("reading-p--evidence"),
      "missing reading-p--evidence class",
    );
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
    // One cluster → one interactive node (not two separate buttons).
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
    // Fallback must surface the unknown marker's visible slot — not surrounding copy alone.
    assert.ok(
      html.includes("玄玄玄玄"),
      "expected unknown-marker soft/fallback text 玄玄玄玄",
    );
  });

  check("legacy still caps repeats / density", () => {
    const html = renderToStaticMarkup(
      React.createElement(RichReadingText, {
        text: MULTI_PARA_WITH_REPEATS,
        locale: "zh",
      }),
    );
    // Default legacy: ≤2 per paragraph and first-occurrence global dedupe.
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
    const out = markQaPersonalFeatureBasisText(fake, "zh");
    assert.doesNotMatch(out, /⟦t:[^⟧]*玄玄玄玄/);
  });

  check("PFA corner uses evidence; plain_analysis does not", () => {
    const corner = readFileSync(
      join(process.cwd(), "components/poju/PersonalFeatureAnalysisCorner.tsx"),
      "utf8",
    );
    assert.match(corner, /layer=["']evidence["']/);
    assert.match(corner, /plain_analysis/);
    assert.doesNotMatch(
      corner,
      /plain_analysis[\s\S]{0,120}layer=["']evidence["']/,
    );
  });

  check("markQaPersonalFeatureBasisText uses Infinity cap", () => {
    const src = readFileSync(
      join(
        process.cwd(),
        "lib/poju/decision-intake/qa-personal-feature-analysis.ts",
      ),
      "utf8",
    );
    assert.match(src, /maxPerPara:\s*Number\.POSITIVE_INFINITY/);
    assert.doesNotMatch(src, /runEvidenceSoftGenerate\(/);
  });

  console.log(
    `\nDI21-G / R1+R2 PFA evidence terms done: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
}

main();
