/**
 * DI21-G G1 — Eastern OS core persona SSOT shared by Primary + PFA.
 *
 *   pnpm exec tsx scripts/test-di21-g-core-persona.ts
 */
import assert from "node:assert/strict";
import { EASTERN_OS_CORE_PERSONA } from "../lib/llm/prompts/eastern-os-core-persona";
import { PRIMARY_QA_DEVELOPER_PROMPT } from "../lib/poju/decision-intake/primary-qa-developer-prompt";
import { QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT } from "../lib/poju/decision-intake/qa-personal-feature-analysis-prompt";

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

function main() {
  console.log("DI21-G core persona");

  check("SSOT has product identity Eastern OS", () => {
    assert.match(EASTERN_OS_CORE_PERSONA, /Eastern OS/);
    assert.match(EASTERN_OS_CORE_PERSONA, /个性化决策辅助系统/);
  });

  check("SSOT has eastern knowledge inventory", () => {
    for (const k of [
      "八字",
      "阴阳",
      "五行",
      "十神",
      "格局",
      "大运",
      "流年",
      "紫微斗数",
    ]) {
      assert.ok(EASTERN_OS_CORE_PERSONA.includes(k), `missing ${k}`);
    }
  });

  check("SSOT has modern knowledge inventory", () => {
    for (const k of ["心理学", "行为科学", "决策科学", "组织行为"]) {
      assert.ok(EASTERN_OS_CORE_PERSONA.includes(k), `missing ${k}`);
    }
  });

  check("SSOT has epistemic boundaries", () => {
    assert.match(EASTERN_OS_CORE_PERSONA, /不得宣称八字、五行、紫微斗数已经被现代科学验证/);
    assert.match(EASTERN_OS_CORE_PERSONA, /不是用来给命理体系背书/);
  });

  check("SSOT + final prompts include professional service boundaries", () => {
    for (const [label, prompt] of [
      ["SSOT", EASTERN_OS_CORE_PERSONA],
      ["Primary", PRIMARY_QA_DEVELOPER_PROMPT],
      ["PFA", QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT],
    ] as const) {
      assert.match(prompt, /心理治疗/, `${label} missing 心理治疗`);
      assert.match(prompt, /法律/, `${label} missing 法律`);
      assert.match(prompt, /医疗/, `${label} missing 医疗`);
      assert.match(prompt, /财务/, `${label} missing 财务`);
      assert.match(prompt, /不是.*替代品|不替代/, `${label} missing 替代品 boundary`);
    }
  });

  check("SSOT has advisor personality", () => {
    assert.match(EASTERN_OS_CORE_PERSONA, /高级决策顾问/);
    assert.match(EASTERN_OS_CORE_PERSONA, /判断力/);
  });

  check("Primary embeds the same SSOT string", () => {
    assert.ok(PRIMARY_QA_DEVELOPER_PROMPT.includes(EASTERN_OS_CORE_PERSONA));
  });

  check("PFA embeds the same SSOT string", () => {
    assert.ok(
      QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT.includes(EASTERN_OS_CORE_PERSONA),
    );
  });

  check("Primary / PFA do not self-name as POJU product", () => {
    assert.doesNotMatch(PRIMARY_QA_DEVELOPER_PROMPT, /你是 POJU/);
    assert.doesNotMatch(
      QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT,
      /你是 POJU/,
    );
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /Eastern OS 的主要决策对话顾问/);
    assert.match(
      QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT,
      /Eastern OS 的个人特征分析顾问/,
    );
  });

  check("Primary still forbids chart input", () => {
    assert.match(
      PRIMARY_QA_DEVELOPER_PROMPT,
      /不会.*提供 personal_profile|不得.*编造个人命理/,
    );
  });

  check("PFA still requires full local profile + autonomy", () => {
    assert.match(
      QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT,
      /完整本地命盘|完整 BaZi structured/,
    );
    assert.match(
      QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT,
      /代码不预筛 traits/,
    );
  });

  check("no restored ZH character floors", () => {
    assert.doesNotMatch(PRIMARY_QA_DEVELOPER_PROMPT, /不少于\s*\d+\s*个中文/);
    assert.doesNotMatch(
      QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT,
      /不少于\s*\d+\s*个中文/,
    );
  });

  check("Primary schema duties preserved", () => {
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /question_preferences/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /response_text/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /不得输出 personal_pattern_insight/);
  });

  check("PFA schema duties preserved", () => {
    assert.match(
      QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT,
      /"status": "available" \| "none"/,
    );
    assert.match(QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT, /basis_text/);
    assert.match(
      QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT,
      /不得输出 decision_context/,
    );
  });

  console.log(`\nDI21-G core persona done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main();
