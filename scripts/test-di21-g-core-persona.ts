/**
 * DI21-G / DI21-P2 — Eastern OS persona foundations (role-separated).
 *
 *   pnpm exec tsx scripts/test-di21-g-core-persona.ts
 */
import assert from "node:assert/strict";
import {
  EASTERN_KNOWLEDGE_SECTION_MARKER,
  EASTERN_OS_CORE_PERSONA,
  EASTERN_OS_CORE_PERSONA_EASTERN_KNOWLEDGE,
  EASTERN_OS_LEGACY_COMBINED_MISSION_CONTAMINATION,
  EASTERN_OS_PFA_PERSONA_FOUNDATION,
  EASTERN_OS_PFA_PRODUCT_MISSION_MARKER,
  EASTERN_OS_PFA_ROLE_IDENTITY_MARKER,
  EASTERN_OS_PRIMARY_ADVISOR_PERSONALITY_MARKER,
  EASTERN_OS_PRIMARY_CONVERSATION_PRINCIPLES_MARKER,
  EASTERN_OS_PRIMARY_PERSONA_FOUNDATION,
  EASTERN_OS_PRIMARY_PRODUCT_MISSION_MARKER,
  EASTERN_OS_PRIMARY_ROLE_IDENTITY_MARKER,
  EASTERN_OS_ROLE_NEUTRAL_SHARED,
  EASTERN_OS_SENIOR_DECISION_ADVISOR_IDENTITY,
} from "../lib/llm/prompts/eastern-os-core-persona";
import {
  PRIMARY_QA_DEVELOPER_PROMPT,
  buildPrimaryQaDeveloperPrompt,
} from "../lib/poju/decision-intake/primary-qa-developer-prompt";
import {
  QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT,
  buildQaPersonalFeatureAnalysisDeveloperPrompt,
} from "../lib/poju/decision-intake/qa-personal-feature-analysis-prompt";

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
  console.log("DI21-G / P2 core persona (role-separated)");

  check("legacy CORE_PERSONA retains eastern knowledge inventory", () => {
    assert.match(EASTERN_OS_CORE_PERSONA, /Eastern OS/);
    assert.match(EASTERN_OS_CORE_PERSONA, /个性化决策辅助产品|个性化决策辅助系统/);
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

  check("role-neutral shared has supporting modern knowledge only", () => {
    for (const k of ["心理学", "行为科学"]) {
      assert.ok(EASTERN_OS_ROLE_NEUTRAL_SHARED.includes(k), `missing ${k}`);
    }
    // Decision/org execution knowledge is Primary-only (P2-FU2).
    assert.equal(EASTERN_OS_ROLE_NEUTRAL_SHARED.includes("决策科学"), false);
    assert.equal(EASTERN_OS_ROLE_NEUTRAL_SHARED.includes("组织行为"), false);
    assert.ok(EASTERN_OS_PRIMARY_PERSONA_FOUNDATION.includes("决策科学"));
    assert.ok(EASTERN_OS_PRIMARY_PERSONA_FOUNDATION.includes("组织行为"));
    assert.equal(
      EASTERN_OS_ROLE_NEUTRAL_SHARED.includes(EASTERN_KNOWLEDGE_SECTION_MARKER),
      false,
    );
    assert.equal(
      EASTERN_OS_ROLE_NEUTRAL_SHARED.includes(
        EASTERN_OS_CORE_PERSONA_EASTERN_KNOWLEDGE,
      ),
      false,
    );
    assert.equal(
      EASTERN_OS_ROLE_NEUTRAL_SHARED.includes(
        EASTERN_OS_SENIOR_DECISION_ADVISOR_IDENTITY,
      ),
      false,
    );
  });

  check("PFA foundation retains eastern knowledge + epistemic", () => {
    assert.ok(
      EASTERN_OS_PFA_PERSONA_FOUNDATION.includes(EASTERN_KNOWLEDGE_SECTION_MARKER),
    );
    assert.ok(
      EASTERN_OS_PFA_PERSONA_FOUNDATION.includes(
        EASTERN_OS_CORE_PERSONA_EASTERN_KNOWLEDGE,
      ),
    );
    assert.match(
      EASTERN_OS_PFA_PERSONA_FOUNDATION,
      /不得宣称八字、五行、紫微斗数已经被现代科学验证/,
    );
    assert.match(EASTERN_OS_PFA_PERSONA_FOUNDATION, /不是用来给命理体系背书/);
  });

  check("Primary foundation excludes eastern knowledge corpus", () => {
    assert.equal(
      EASTERN_OS_PRIMARY_PERSONA_FOUNDATION.includes(
        EASTERN_KNOWLEDGE_SECTION_MARKER,
      ),
      false,
    );
    assert.equal(
      EASTERN_OS_PRIMARY_PERSONA_FOUNDATION.includes(
        EASTERN_OS_CORE_PERSONA_EASTERN_KNOWLEDGE,
      ),
      false,
    );
    assert.match(
      EASTERN_OS_PRIMARY_PERSONA_FOUNDATION,
      /PRIMARY_CHART_ANALYSIS_PROHIBITION/,
    );
  });

  check("P2-FU1: role-specific missions; shared has no combined mission", () => {
    assert.ok(
      EASTERN_OS_PRIMARY_PERSONA_FOUNDATION.includes(
        EASTERN_OS_PRIMARY_PRODUCT_MISSION_MARKER,
      ),
    );
    assert.ok(
      EASTERN_OS_PFA_PERSONA_FOUNDATION.includes(
        EASTERN_OS_PFA_PRODUCT_MISSION_MARKER,
      ),
    );
    assert.equal(
      EASTERN_OS_PRIMARY_PERSONA_FOUNDATION.includes(
        EASTERN_OS_PFA_PRODUCT_MISSION_MARKER,
      ),
      false,
    );
    assert.equal(
      EASTERN_OS_PFA_PERSONA_FOUNDATION.includes(
        EASTERN_OS_PRIMARY_PRODUCT_MISSION_MARKER,
      ),
      false,
    );
    assert.equal(
      EASTERN_OS_ROLE_NEUTRAL_SHARED.includes(
        EASTERN_OS_LEGACY_COMBINED_MISSION_CONTAMINATION,
      ),
      false,
    );
    assert.equal(
      EASTERN_OS_PRIMARY_PERSONA_FOUNDATION.includes(
        EASTERN_OS_LEGACY_COMBINED_MISSION_CONTAMINATION,
      ),
      false,
    );
    assert.equal(
      EASTERN_OS_PFA_PERSONA_FOUNDATION.includes(
        EASTERN_OS_LEGACY_COMBINED_MISSION_CONTAMINATION,
      ),
      false,
    );
    assert.doesNotMatch(EASTERN_OS_ROLE_NEUTRAL_SHARED, /具有深厚东方传统知识/);
  });

  check("SSOT + final prompts include professional service boundaries", () => {
    for (const [label, prompt] of [
      ["Primary foundation", EASTERN_OS_PRIMARY_PERSONA_FOUNDATION],
      ["PFA foundation", EASTERN_OS_PFA_PERSONA_FOUNDATION],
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

  check("P2-FU2: Primary has advisor identity; shared does not", () => {
    assert.ok(
      EASTERN_OS_PRIMARY_PERSONA_FOUNDATION.includes(
        EASTERN_OS_PRIMARY_ROLE_IDENTITY_MARKER,
      ),
    );
    assert.ok(
      EASTERN_OS_PRIMARY_PERSONA_FOUNDATION.includes(
        EASTERN_OS_PRIMARY_ADVISOR_PERSONALITY_MARKER,
      ),
    );
    assert.ok(
      EASTERN_OS_PRIMARY_PERSONA_FOUNDATION.includes(
        EASTERN_OS_PRIMARY_CONVERSATION_PRINCIPLES_MARKER,
      ),
    );
    assert.ok(
      EASTERN_OS_PRIMARY_PERSONA_FOUNDATION.includes(
        EASTERN_OS_SENIOR_DECISION_ADVISOR_IDENTITY,
      ),
    );
    assert.ok(
      EASTERN_OS_PFA_PERSONA_FOUNDATION.includes(
        EASTERN_OS_PFA_ROLE_IDENTITY_MARKER,
      ),
    );
    assert.equal(
      EASTERN_OS_PFA_PERSONA_FOUNDATION.includes(
        EASTERN_OS_SENIOR_DECISION_ADVISOR_IDENTITY,
      ),
      false,
    );
    assert.equal(
      EASTERN_OS_PFA_PERSONA_FOUNDATION.includes(
        EASTERN_OS_PRIMARY_CONVERSATION_PRINCIPLES_MARKER,
      ),
      false,
    );
  });

  check("Primary embeds Primary foundation, not full PFA knowledge", () => {
    assert.ok(
      PRIMARY_QA_DEVELOPER_PROMPT.includes(EASTERN_OS_PRIMARY_PERSONA_FOUNDATION),
    );
    assert.equal(
      PRIMARY_QA_DEVELOPER_PROMPT.includes(EASTERN_KNOWLEDGE_SECTION_MARKER),
      false,
    );
    assert.equal(
      PRIMARY_QA_DEVELOPER_PROMPT.includes(EASTERN_OS_CORE_PERSONA),
      false,
    );
  });

  check("PFA embeds PFA foundation with full eastern knowledge", () => {
    assert.ok(
      QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT.includes(
        EASTERN_OS_PFA_PERSONA_FOUNDATION,
      ),
    );
    assert.ok(
      QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT.includes(
        EASTERN_KNOWLEDGE_SECTION_MARKER,
      ),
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

  check("locale builders are not frozen at module init", () => {
    const zh = buildPrimaryQaDeveloperPrompt("zh");
    const en = buildPrimaryQaDeveloperPrompt("en");
    assert.equal(zh, PRIMARY_QA_DEVELOPER_PROMPT);
    assert.notEqual(zh, en);
    assert.match(zh, /locale = zh/);
    assert.match(en, /locale = en/);
    const pfaZh = buildQaPersonalFeatureAnalysisDeveloperPrompt("zh");
    const pfaEn = buildQaPersonalFeatureAnalysisDeveloperPrompt("en");
    assert.equal(pfaZh, QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT);
    assert.notEqual(pfaZh, pfaEn);
  });

  console.log(`\nDI21-G / P2 core persona done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main();
