/**
 * DI21 P2 / P2-FU1 / P2-FU2 — Primary vs PFA assembled production prompt separation.
 *
 * Asserts final assembled strings from production builders — not import-graph only.
 *
 *   pnpm exec tsx scripts/test-di21-p2-primary-pfa-prompt-separation.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  EASTERN_KNOWLEDGE_SECTION_MARKER,
  EASTERN_OS_CORE_PERSONA,
  EASTERN_OS_CORE_PERSONA_EASTERN_KNOWLEDGE,
  EASTERN_OS_CORE_PERSONA_PRODUCT_MISSION,
  EASTERN_OS_LEGACY_COMBINED_MISSION_CONTAMINATION,
  EASTERN_OS_PFA_ANALYSIS_STANCE,
  EASTERN_OS_PFA_ANALYSIS_STANCE_MARKER,
  EASTERN_OS_PFA_EXPRESSION_REQUIREMENTS,
  EASTERN_OS_PFA_EXPRESSION_REQUIREMENTS_MARKER,
  EASTERN_OS_PFA_PERSONA_FOUNDATION_MARKER,
  EASTERN_OS_PFA_PRODUCT_MISSION,
  EASTERN_OS_PFA_PRODUCT_MISSION_MARKER,
  EASTERN_OS_PFA_ROLE_IDENTITY,
  EASTERN_OS_PFA_ROLE_IDENTITY_MARKER,
  EASTERN_OS_PRIMARY_ADVISOR_PERSONALITY,
  EASTERN_OS_PRIMARY_ADVISOR_PERSONALITY_MARKER,
  EASTERN_OS_PRIMARY_CONVERSATION_PRINCIPLES,
  EASTERN_OS_PRIMARY_CONVERSATION_PRINCIPLES_MARKER,
  EASTERN_OS_PRIMARY_PERSONA_FOUNDATION_MARKER,
  EASTERN_OS_PRIMARY_PRODUCT_MISSION,
  EASTERN_OS_PRIMARY_PRODUCT_MISSION_MARKER,
  EASTERN_OS_PRIMARY_ROLE_IDENTITY,
  EASTERN_OS_PRIMARY_ROLE_IDENTITY_MARKER,
  EASTERN_OS_PRIMARY_TURN_PROGRESS_CONTAMINATION,
  EASTERN_OS_ROLE_NEUTRAL_SHARED,
  EASTERN_OS_ROLE_NEUTRAL_SHARED_MARKER,
  EASTERN_OS_SENIOR_DECISION_ADVISOR_IDENTITY,
} from "../lib/llm/prompts/eastern-os-core-persona";
import {
  PRIMARY_AGENT_WORK_PROTOCOL_MARKER,
  buildPrimaryQaDeveloperPrompt,
} from "../lib/poju/decision-intake/primary-qa-developer-prompt";
import { buildQaPersonalFeatureAnalysisDeveloperPrompt } from "../lib/poju/decision-intake/qa-personal-feature-analysis-prompt";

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

/** Distinctive PFA-only knowledge phrases that must not appear in Primary. */
const PFA_ONLY_KNOWLEDGE_PHRASES = [
  EASTERN_KNOWLEDGE_SECTION_MARKER,
  "### 八字命理与个人结构分析",
  "### 紫微斗数",
  "十神体系及其结构关系",
  "格局、强弱、用神、喜忌等传统分析方法",
  "干支组合、刑冲合害及相关结构",
  "十二宫体系；主星、辅星与相关星曜体系",
  "不能把传统体系降级成简单词语替换或人格标签生成器",
] as const;

/** Distinctive Primary-only investigation workflow phrases that must not appear in PFA. */
const PRIMARY_ONLY_WORKFLOW_PHRASES = [
  PRIMARY_AGENT_WORK_PROTOCOL_MARKER,
  "PRIMARY_AGENT_WORK_PROTOCOL_H5_R2",
  "PRIMARY_AGENT_WORK_PROTOCOL_H5_R3",
  "report_need_assessment",
  "investigation_path",
  "pending_control_resolution",
  "pending_answer_resolution",
  "intake_protection_resolution",
  "conflict_clarification_resolution",
  "turn_control.must_ask",
  "selected_need_id",
  "formal_question",
] as const;

function main() {
  console.log("DI21 P2 Primary/PFA prompt separation (assembled strings)\n");

  const primaryZh = buildPrimaryQaDeveloperPrompt("zh");
  const primaryEn = buildPrimaryQaDeveloperPrompt("en");
  const primaryEs = buildPrimaryQaDeveloperPrompt("es");
  const pfaZh = buildQaPersonalFeatureAnalysisDeveloperPrompt("zh");
  const pfaEn = buildQaPersonalFeatureAnalysisDeveloperPrompt("en");
  const pfaEs = buildQaPersonalFeatureAnalysisDeveloperPrompt("es");

  // ── Primary ──────────────────────────────────────────────────────────────

  check("Primary: decision-investigation mission", () => {
    assert.match(primaryZh, /决策调查 Agent|主要决策对话顾问/);
    assert.match(primaryZh, /PRIMARY_PERSONA_FOUNDATION_P2|PRIMARY_CHART_ANALYSIS_PROHIBITION/);
    assert.ok(primaryZh.includes(EASTERN_OS_PRIMARY_PERSONA_FOUNDATION_MARKER));
    assert.ok(primaryZh.includes(EASTERN_OS_PRIMARY_PRODUCT_MISSION_MARKER));
    assert.ok(primaryZh.includes(EASTERN_OS_PRIMARY_PRODUCT_MISSION));
    assert.match(primaryZh, /自主多轮决策调查/);
    assert.match(primaryZh, /调查路径/);
    assert.match(primaryZh, /个人命盘结构分析/);
  });

  check("Primary: senior decision-advisor identity + conversation mode", () => {
    assert.ok(primaryZh.includes(EASTERN_OS_PRIMARY_ROLE_IDENTITY_MARKER));
    assert.ok(primaryZh.includes(EASTERN_OS_PRIMARY_ROLE_IDENTITY));
    assert.ok(primaryZh.includes(EASTERN_OS_SENIOR_DECISION_ADVISOR_IDENTITY));
    assert.ok(primaryZh.includes(EASTERN_OS_PRIMARY_ADVISOR_PERSONALITY_MARKER));
    assert.ok(primaryZh.includes(EASTERN_OS_PRIMARY_ADVISOR_PERSONALITY));
    assert.ok(
      primaryZh.includes(EASTERN_OS_PRIMARY_CONVERSATION_PRINCIPLES_MARKER),
    );
    assert.ok(primaryZh.includes(EASTERN_OS_PRIMARY_CONVERSATION_PRINCIPLES));
    assert.ok(
      primaryZh.includes(EASTERN_OS_PRIMARY_TURN_PROGRESS_CONTAMINATION),
    );
  });

  check("Primary: Agent work protocol mounted", () => {
    assert.ok(primaryZh.includes(PRIMARY_AGENT_WORK_PROTOCOL_MARKER));
    assert.match(primaryZh, /Agent 工作协议/);
    assert.match(primaryZh, /自主规划调查/);
  });

  check("Primary: role and authorization boundaries", () => {
    assert.match(primaryZh, /权威优先级/);
    assert.match(primaryZh, /不得创造现实事实/);
    assert.match(primaryZh, /不会.*提供 personal_profile/);
    assert.match(primaryZh, /不得输出 personal_pattern_insight/);
  });

  check("Primary: explicit chart-analysis prohibition", () => {
    assert.match(primaryZh, /PRIMARY_CHART_ANALYSIS_PROHIBITION/);
    assert.match(primaryZh, /禁止：计算、推断或讲解用户个人的八字/);
    assert.match(primaryZh, /Personal Feature Analysis（PFA）模块负责/);
  });

  check("Primary: no PFA-only Eastern knowledge corpus", () => {
    for (const phrase of PFA_ONLY_KNOWLEDGE_PHRASES) {
      assert.equal(
        primaryZh.includes(phrase),
        false,
        `Primary must not contain PFA-only phrase: ${phrase.slice(0, 40)}…`,
      );
      assert.equal(
        primaryEn.includes(phrase),
        false,
        `Primary(en) must not contain PFA-only phrase: ${phrase.slice(0, 40)}…`,
      );
    }
    assert.equal(
      primaryZh.includes(EASTERN_OS_CORE_PERSONA_EASTERN_KNOWLEDGE),
      false,
    );
  });

  check("Primary: does not import PFA identity / stance as own role", () => {
    assert.equal(
      primaryZh.includes(EASTERN_OS_PFA_PERSONA_FOUNDATION_MARKER),
      false,
    );
    assert.equal(primaryZh.includes(EASTERN_OS_PFA_ROLE_IDENTITY_MARKER), false);
    assert.equal(primaryZh.includes(EASTERN_OS_PFA_ROLE_IDENTITY), false);
    assert.equal(
      primaryZh.includes(EASTERN_OS_PFA_ANALYSIS_STANCE_MARKER),
      false,
    );
    assert.equal(primaryZh.includes(EASTERN_OS_PFA_ANALYSIS_STANCE), false);
    assert.equal(
      primaryZh.includes(EASTERN_OS_PFA_EXPRESSION_REQUIREMENTS_MARKER),
      false,
    );
  });

  check("Primary: retains product-level shared material", () => {
    assert.ok(primaryZh.includes(EASTERN_OS_ROLE_NEUTRAL_SHARED_MARKER));
    assert.ok(primaryZh.includes(EASTERN_OS_ROLE_NEUTRAL_SHARED));
    assert.match(primaryZh, /Eastern OS/);
    assert.match(primaryZh, /心理学/);
    assert.doesNotMatch(primaryZh, /具有深厚东方传统知识/);
  });

  check("Primary: no combined legacy mission / no PFA mission", () => {
    assert.equal(
      primaryZh.includes(EASTERN_OS_LEGACY_COMBINED_MISSION_CONTAMINATION),
      false,
    );
    assert.equal(primaryZh.includes(EASTERN_OS_CORE_PERSONA_PRODUCT_MISSION), false);
    assert.equal(primaryZh.includes(EASTERN_OS_PFA_PRODUCT_MISSION_MARKER), false);
    assert.equal(primaryZh.includes(EASTERN_OS_PFA_PRODUCT_MISSION), false);
    assert.doesNotMatch(
      primaryZh,
      /综合用户的真实处境、个人特征/,
    );
  });

  check("Primary: locale assembled at call time (not frozen zh)", () => {
    assert.notEqual(primaryZh, primaryEn);
    assert.notEqual(primaryZh, primaryEs);
    assert.match(primaryZh, /本会话输出语言 \/ locale = zh/);
    assert.match(primaryEn, /本会话输出语言 \/ locale = en/);
    assert.match(primaryEs, /本会话输出语言 \/ locale = es/);
    assert.equal(buildPrimaryQaDeveloperPrompt("en"), primaryEn);
    assert.equal(buildPrimaryQaDeveloperPrompt("zh"), primaryZh);
  });

  check("Primary: supported locales assemble without losing protocol", () => {
    for (const [loc, prompt] of [
      ["zh", primaryZh],
      ["en", primaryEn],
      ["es", primaryEs],
      ["fr", buildPrimaryQaDeveloperPrompt("fr")],
      ["de", buildPrimaryQaDeveloperPrompt("de")],
    ] as const) {
      assert.ok(
        prompt.includes(PRIMARY_AGENT_WORK_PROTOCOL_MARKER),
        `${loc} missing protocol`,
      );
      assert.ok(
        prompt.includes(EASTERN_OS_PRIMARY_PERSONA_FOUNDATION_MARKER),
        `${loc} missing Primary foundation`,
      );
      assert.equal(
        prompt.includes(EASTERN_KNOWLEDGE_SECTION_MARKER),
        false,
        `${loc} must not contain EASTERN_KNOWLEDGE`,
      );
    }
  });

  // ── PFA ──────────────────────────────────────────────────────────────────

  check("PFA: personal feature analysis identity + stance", () => {
    assert.match(pfaZh, /个人特征分析顾问|个人特征分析模块/);
    assert.ok(pfaZh.includes(EASTERN_OS_PFA_PERSONA_FOUNDATION_MARKER));
    assert.ok(pfaZh.includes(EASTERN_OS_PFA_ROLE_IDENTITY_MARKER));
    assert.ok(pfaZh.includes(EASTERN_OS_PFA_ROLE_IDENTITY));
    assert.ok(pfaZh.includes(EASTERN_OS_PFA_ANALYSIS_STANCE_MARKER));
    assert.ok(pfaZh.includes(EASTERN_OS_PFA_ANALYSIS_STANCE));
    assert.ok(pfaZh.includes(EASTERN_OS_PFA_EXPRESSION_REQUIREMENTS_MARKER));
    assert.ok(pfaZh.includes(EASTERN_OS_PFA_EXPRESSION_REQUIREMENTS));
    assert.match(pfaZh, /不是决策调查顾问/);
    assert.match(pfaZh, /不是多轮决策对话顾问/);
  });

  check("PFA: personal feature analysis mission", () => {
    assert.ok(pfaZh.includes(EASTERN_OS_PFA_PRODUCT_MISSION_MARKER));
    assert.ok(pfaZh.includes(EASTERN_OS_PFA_PRODUCT_MISSION));
    assert.match(pfaZh, /完整本地命盘|完整 BaZi structured|完整的本地计算个人图谱/);
    assert.match(pfaZh, /不是决策调查 Agent/);
    assert.match(pfaZh, /不选择 Report Information Needs/);
  });

  check("PFA: retains detailed Eastern knowledge sections", () => {
    for (const phrase of PFA_ONLY_KNOWLEDGE_PHRASES) {
      assert.ok(
        pfaZh.includes(phrase),
        `PFA missing knowledge phrase: ${phrase.slice(0, 40)}…`,
      );
    }
    assert.ok(pfaZh.includes(EASTERN_OS_CORE_PERSONA_EASTERN_KNOWLEDGE));
  });

  check("PFA: retains methodology and evidence grounding", () => {
    assert.match(pfaZh, /【分析原则】/);
    assert.match(pfaZh, /source_fields/);
    assert.match(pfaZh, /将传统结构解释为可能的个人倾向/);
    assert.match(pfaZh, /不为了让每轮都有分析而硬编结果/);
  });

  check("PFA: retains output schema and validation", () => {
    assert.match(pfaZh, /"status": "available" \| "none"/);
    assert.match(pfaZh, /plain_analysis/);
    assert.match(pfaZh, /basis_text/);
    assert.match(pfaZh, /【status 规则】/);
  });

  check("PFA: locale behavior independent of Primary", () => {
    assert.notEqual(pfaZh, pfaEn);
    assert.notEqual(pfaZh, pfaEs);
    assert.match(pfaEn, /USER\.language \/ turn locale = en/);
    assert.match(pfaZh, /USER\.language \/ turn locale = zh/);
    assert.match(pfaEs, /USER\.language \/ turn locale = es/);
    assert.equal(buildQaPersonalFeatureAnalysisDeveloperPrompt("en"), pfaEn);
  });

  check("PFA: no Primary advisor identity / conversation-agent mode", () => {
    assert.equal(
      pfaZh.includes(EASTERN_OS_SENIOR_DECISION_ADVISOR_IDENTITY),
      false,
      "PFA must not inherit senior decision-advisor identity",
    );
    assert.equal(
      pfaZh.includes(EASTERN_OS_PRIMARY_ADVISOR_PERSONALITY_MARKER),
      false,
    );
    assert.equal(
      pfaZh.includes(EASTERN_OS_PRIMARY_CONVERSATION_PRINCIPLES_MARKER),
      false,
    );
    assert.equal(
      pfaZh.includes(EASTERN_OS_PRIMARY_TURN_PROGRESS_CONTAMINATION),
      false,
    );
    assert.equal(
      pfaZh.includes(EASTERN_OS_PRIMARY_ROLE_IDENTITY_MARKER),
      false,
    );
  });

  check("PFA: does not import Primary investigation workflow", () => {
    for (const phrase of PRIMARY_ONLY_WORKFLOW_PHRASES) {
      assert.equal(
        pfaZh.includes(phrase),
        false,
        `PFA must not contain Primary-only phrase: ${phrase}`,
      );
      assert.equal(
        pfaEn.includes(phrase),
        false,
        `PFA(en) must not contain Primary-only phrase: ${phrase}`,
      );
    }
    assert.equal(
      pfaZh.includes(EASTERN_OS_PRIMARY_PERSONA_FOUNDATION_MARKER),
      false,
    );
    assert.equal(
      pfaZh.includes(EASTERN_OS_PRIMARY_PRODUCT_MISSION_MARKER),
      false,
    );
    assert.equal(pfaZh.includes(EASTERN_OS_PRIMARY_PRODUCT_MISSION), false);
  });

  check("PFA: no combined legacy mission; retains product-level shared", () => {
    assert.equal(
      pfaZh.includes(EASTERN_OS_LEGACY_COMBINED_MISSION_CONTAMINATION),
      false,
    );
    assert.equal(pfaZh.includes(EASTERN_OS_CORE_PERSONA_PRODUCT_MISSION), false);
    assert.ok(pfaZh.includes(EASTERN_OS_ROLE_NEUTRAL_SHARED_MARKER));
    assert.ok(pfaZh.includes(EASTERN_OS_ROLE_NEUTRAL_SHARED));
    assert.doesNotMatch(pfaZh, /具有深厚东方传统知识/);
  });

  // ── Cross-role / shared ──────────────────────────────────────────────────

  check("shared: product identity only; no role identity or advisor persona", () => {
    assert.ok(
      EASTERN_OS_ROLE_NEUTRAL_SHARED.includes(EASTERN_OS_ROLE_NEUTRAL_SHARED_MARKER),
    );
    assert.match(EASTERN_OS_ROLE_NEUTRAL_SHARED, /产品身份 · 产品层|个性化决策辅助产品/);
    assert.equal(
      EASTERN_OS_ROLE_NEUTRAL_SHARED.includes(
        EASTERN_OS_SENIOR_DECISION_ADVISOR_IDENTITY,
      ),
      false,
    );
    assert.equal(
      EASTERN_OS_ROLE_NEUTRAL_SHARED.includes(
        EASTERN_OS_PRIMARY_ROLE_IDENTITY_MARKER,
      ),
      false,
    );
    assert.equal(
      EASTERN_OS_ROLE_NEUTRAL_SHARED.includes(EASTERN_OS_PFA_ROLE_IDENTITY_MARKER),
      false,
    );
    assert.equal(
      EASTERN_OS_ROLE_NEUTRAL_SHARED.includes(
        EASTERN_OS_PRIMARY_ADVISOR_PERSONALITY_MARKER,
      ),
      false,
    );
    assert.equal(
      EASTERN_OS_ROLE_NEUTRAL_SHARED.includes(
        EASTERN_OS_PRIMARY_CONVERSATION_PRINCIPLES_MARKER,
      ),
      false,
    );
    assert.equal(
      EASTERN_OS_ROLE_NEUTRAL_SHARED.includes(
        EASTERN_OS_PRIMARY_TURN_PROGRESS_CONTAMINATION,
      ),
      false,
    );
    assert.equal(
      EASTERN_OS_ROLE_NEUTRAL_SHARED.includes(EASTERN_KNOWLEDGE_SECTION_MARKER),
      false,
    );
    assert.equal(
      EASTERN_OS_ROLE_NEUTRAL_SHARED.includes(
        EASTERN_OS_PRIMARY_PRODUCT_MISSION_MARKER,
      ),
      false,
    );
    assert.equal(
      EASTERN_OS_ROLE_NEUTRAL_SHARED.includes(
        EASTERN_OS_PFA_PRODUCT_MISSION_MARKER,
      ),
      false,
    );
  });

  check("cross-role: Primary has no PFA knowledge; PFA has no Primary workflow", () => {
    assert.equal(primaryZh.includes(EASTERN_KNOWLEDGE_SECTION_MARKER), false);
    assert.ok(pfaZh.includes(EASTERN_KNOWLEDGE_SECTION_MARKER));
    assert.ok(primaryZh.includes(PRIMARY_AGENT_WORK_PROTOCOL_MARKER));
    assert.equal(pfaZh.includes(PRIMARY_AGENT_WORK_PROTOCOL_MARKER), false);
  });

  check("cross-role: role-specific missions and identities isolated", () => {
    assert.ok(primaryZh.includes(EASTERN_OS_PRIMARY_PRODUCT_MISSION_MARKER));
    assert.ok(pfaZh.includes(EASTERN_OS_PFA_PRODUCT_MISSION_MARKER));
    assert.ok(primaryZh.includes(EASTERN_OS_PRIMARY_ROLE_IDENTITY_MARKER));
    assert.ok(pfaZh.includes(EASTERN_OS_PFA_ROLE_IDENTITY_MARKER));
    assert.equal(
      primaryZh.includes(EASTERN_OS_PFA_PRODUCT_MISSION_MARKER),
      false,
    );
    assert.equal(
      pfaZh.includes(EASTERN_OS_PRIMARY_PRODUCT_MISSION_MARKER),
      false,
    );
    assert.equal(
      primaryZh.includes(EASTERN_OS_PFA_ROLE_IDENTITY_MARKER),
      false,
    );
    assert.equal(
      pfaZh.includes(EASTERN_OS_PRIMARY_ROLE_IDENTITY_MARKER),
      false,
    );
    assert.ok(primaryZh.includes(EASTERN_OS_ROLE_NEUTRAL_SHARED));
    assert.ok(pfaZh.includes(EASTERN_OS_ROLE_NEUTRAL_SHARED));
    assert.match(primaryZh, /response_text/);
    assert.match(pfaZh, /basis_text/);
    assert.match(primaryZh, /不得输出 personal_pattern_insight/);
    assert.match(pfaZh, /不得输出 decision_context/);
  });

  check("cross-role: production assembly does not import deprecated CORE", () => {
    assert.equal(
      primaryZh.includes(EASTERN_OS_CORE_PERSONA_EASTERN_KNOWLEDGE),
      false,
    );
    assert.ok(pfaZh.includes(EASTERN_OS_CORE_PERSONA_EASTERN_KNOWLEDGE));
    assert.equal(primaryZh.includes(EASTERN_OS_CORE_PERSONA), false);
    assert.ok(
      EASTERN_OS_CORE_PERSONA.includes(
        EASTERN_OS_LEGACY_COMBINED_MISSION_CONTAMINATION,
      ),
    );
    const primarySrc = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/primary-qa-developer-prompt.ts"),
      "utf8",
    );
    const pfaSrc = readFileSync(
      join(
        process.cwd(),
        "lib/poju/decision-intake/qa-personal-feature-analysis-prompt.ts",
      ),
      "utf8",
    );
    assert.doesNotMatch(primarySrc, /EASTERN_OS_CORE_PERSONA[^_]/);
    assert.doesNotMatch(pfaSrc, /EASTERN_OS_CORE_PERSONA[^_]/);
    assert.match(primarySrc, /EASTERN_OS_PRIMARY_PERSONA_FOUNDATION/);
    assert.match(pfaSrc, /EASTERN_OS_PFA_PERSONA_FOUNDATION/);
  });

  console.log(
    `\nDI21 P2 prompt separation done: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
}

main();
