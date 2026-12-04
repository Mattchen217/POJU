/**
 * Static audit: assembled DI2 / fallback dialogue prompts must not teach via
 * positive reply samples or fixed empathy scripts.
 * Run: pnpm exec tsx scripts/test-di2-prompt-no-positive-samples.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { EASTERN_OS_PERSONA } from "../lib/llm/prompts/eastern-os-persona";
import { buildPojuSystemPromptV6 } from "../lib/llm/prompts/poju-base-v6";
import { POJU_V6_COLLECTING_PHASE_RULES } from "../lib/llm/phases/collecting-phase-v6";
import { POJU_V6_OPENING_PHASE_RULES } from "../lib/llm/phases/opening-phase-v6";

function read(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), "utf8");
}

function bannedPositivePatterns(label: string, text: string) {
  const bans: Array<[RegExp, string]> = [
    [/我是 Eastern OS。我们以东方决策模型为基础/, "identity sample reply"],
    [/有一种可能是…仍需结合你的经历确认/, "hedge sample phrase"],
    [/120–220/, "fixed chinese char budget for chat reply"],
    [/我知道你想快点拿到结果/, "escalation empathy script"],
    [/我知道你急着要方向/, "opening escalation script"],
    [/好（盖章腔）/, "before/after reply contrast"],
    [/对（自然腔）/, "before/after reply contrast"],
    [/食伤旺、遇挫易内耗/, "option design sample answers"],
    [/这八年里，最让你觉得卡住的是什么时候/, "sample follow-up question"],
    [/先共情、给一点点拨，再/, "fixed empathy-then-ask skeleton"],
    [/你说的X我清楚了，为了Y我还想确认一下Z/, "retry sentence template"],
    [/你把链条说清楚了/, "continuation stem sample"],
    [/一针见血/, "forced sharpness style"],
    [/承接\+洞察\+一个提问|判断\/点破 \+ 一个提问/, "fixed reply skeleton"],
  ];
  for (const [re, why] of bans) {
    assert.doesNotMatch(text, re, `${label} still contains ${why}: ${re}`);
  }
}

function main() {
  const understandingSrc = read(
    "lib/poju/decision-intake/understanding-response-model.ts",
  );
  const developerSrc = read(
    "lib/poju/decision-intake/understanding-developer-prompt.ts",
  );
  assert.match(understandingSrc, /UNDERSTANDING_DEVELOPER_PROMPT/);
  assert.match(understandingSrc, /UNDERSTANDING_TASK_PROMPT/);
  assert.match(understandingSrc, /understanding_response_autonomous_guide_r3/);
  assert.doesNotMatch(understandingSrc, /content: EASTERN_OS_PERSONA/);

  bannedPositivePatterns("EASTERN_OS_PERSONA", EASTERN_OS_PERSONA);
  bannedPositivePatterns("UNDERSTANDING_DEVELOPER source", developerSrc);
  bannedPositivePatterns("UNDERSTANDING_RESPONSE_MODEL source", understandingSrc);
  bannedPositivePatterns("POJU_V6 system", buildPojuSystemPromptV6());
  bannedPositivePatterns("collecting-phase-v6 rules", POJU_V6_COLLECTING_PHASE_RULES);
  bannedPositivePatterns("opening-phase-v6 rules", POJU_V6_OPENING_PHASE_RULES);

  // Assembled Understanding system = single Developer prompt (no separate persona msg).
  bannedPositivePatterns(
    "assembled DI2 developer",
    developerSrc,
  );

  // Keep required product CTAs for terminal/pause (operational copy, not style teaching).
  assert.match(
    POJU_V6_COLLECTING_PHASE_RULES,
    /我先帮你把这次的 1 PASS 退回/,
  );
  assert.match(POJU_V6_COLLECTING_PHASE_RULES, /进度保留着/);

  // Persona still defines Eastern systems without sample dialogue.
  assert.match(EASTERN_OS_PERSONA, /东方决策模型主要涵盖八字、五行、大运、紫微斗数/);
  assert.match(EASTERN_OS_PERSONA, /有智慧、有经验感、有判断力/);
  assert.match(EASTERN_OS_PERSONA, /不得提供可照抄的固定自我介绍台词/);

  console.log("ok: dialogue prompts have no positive reply samples");
}

main();
