/**
 * Assembled-prompt audit: scan final model-bound dialogue prompt text for
 * positive reply samples / fixed empathy scripts / reply skeletons.
 *
 * Covers DI2 persona+task source, V6 system+opening/collecting rules,
 * V5 chat core sections, and confirmation/delivery/tracking V6 rules.
 *
 * Run: pnpm exec tsx scripts/test-di2-prompt-assembled-no-positive-samples.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { EASTERN_OS_PERSONA } from "../lib/llm/prompts/eastern-os-persona";
import {
  buildPojuChatCoreSections,
  POJU_IDENTITY,
} from "../lib/llm/prompts/poju-base";
import {
  buildPojuSystemPromptV6,
  buildPojuUserSideControlPlane,
} from "../lib/llm/prompts/poju-base-v6";
import { POJU_V6_OPENING_PHASE_RULES } from "../lib/llm/phases/opening-phase-v6";
import { POJU_V6_COLLECTING_PHASE_RULES } from "../lib/llm/phases/collecting-phase-v6";
import { POJU_V6_CONFIRMATION_WRAP_UP_RULES } from "../lib/llm/phases/confirmation-phase-v6";
import { POJU_V6_POST_DELIVERY_CHAT_RULES } from "../lib/llm/phases/delivery-phase-v6";
import { POJU_V6_TRACKING_PHASE_RULES } from "../lib/llm/phases/tracking-phase-v6";
import { DECISION_REPORT_V2_SYSTEM_PROMPT } from "../lib/llm/pro/delivery/decision-report-v2/system-prompt";

const POSITIVE_REPLY_BANS: Array<[RegExp, string]> = [
  [/我是 Eastern OS。我们以东方决策模型为基础/, "identity sample reply"],
  [/有一种可能是…仍需结合你的经历确认/, "hedge sample phrase"],
  [/120–220/, "fixed chinese char budget for chat reply"],
  [/我知道你想快点拿到结果/, "escalation empathy script"],
  [/我知道你急着要方向/, "opening escalation script"],
  [/好（盖章腔）|对（自然腔）/, "before/after reply contrast"],
  [/你说的X我清楚了，为了Y我还想确认一下Z/, "retry sentence template"],
  [/你把链条说清楚了/, "continuation stem sample"],
  [/这两个词恰恰是/, "continuation stem sample"],
  [/钱的焦虑，正卡着你/, "technique sample reply"],
  [/我离婚8年，什么时候再婚/, "topic sample question"],
  [/先稳住不被边缘化、先找回睡眠掌控/, "desired-outcome field sample"],
  [/一针见血/, "forced sharpness style"],
  [/不靠"暖"|不靠「暖」|不安抚——\*\*靠/, "anti-empathy style conflict"],
  [/承接\+洞察\+一个提问|判断\/点破 \+ 一个提问/, "fixed reply skeleton"],
  [/接住→洞察→提问/, "fixed three-step reply skeleton"],
  [/通常要 1–2 轮/, "round-count expectation"],
  [/目前信息太少、Pivot 还无法看清这个局/, "fixed insufficient-info reply"],
  [/简短接住 → 抽出它与原问题的关联 → 立刻拐回原问题/, "fixed reply step skeleton"],
  [/2–4 句第一阶段洞见|2–4 句点透|2–4 句承接/, "fixed length"],
  [/先自然接住有效信息与已表达情绪，再给/, "fixed catch-then-ask order"],
  [/欢迎回来、我们继续推进/, "fixed welcome script"],
];

function assertClean(label: string, text: string) {
  assert.ok(text.trim().length > 0, `${label} empty`);
  for (const [re, why] of POSITIVE_REPLY_BANS) {
    assert.doesNotMatch(text, re, `${label}: ${why}`);
  }
  // Structural bans: numeric reply budgets (not the meta-rule that forbids them).
  assert.doesNotMatch(
    text,
    /约\s*\d+\s*[–-]\s*\d+\s*字|zh 初次重要决策约|常规理解 \d+|简单确认 \d+/,
    `${label}: fixed length range`,
  );
}

function main() {
  const understandingSrc = fs.readFileSync(
    path.join(process.cwd(), "lib/poju/decision-intake/understanding-response-model.ts"),
    "utf8",
  );

  // 1) Unified persona
  assert.match(POJU_IDENTITY, /EASTERN_OS|Eastern OS/);
  assert.ok(POJU_IDENTITY.includes("有智慧、有经验感、有判断力"));
  assertClean("EASTERN_OS_PERSONA", EASTERN_OS_PERSONA);
  assertClean("POJU_IDENTITY (V5)", POJU_IDENTITY);

  // 2) DI2 task source
  assert.match(understandingSrc, /understanding_response_autonomous_guide_r3/);
  assertClean("UNDERSTANDING_TASK source", understandingSrc);

  // 3) V6 system + control plane + phase rules (assembled-like)
  const v6System = buildPojuSystemPromptV6();
  const v6Control = buildPojuUserSideControlPlane();
  assertClean("V6 system", v6System);
  assertClean("V6 user control plane", v6Control);
  assertClean("V6 opening rules", POJU_V6_OPENING_PHASE_RULES);
  assertClean("V6 collecting rules", POJU_V6_COLLECTING_PHASE_RULES);
  assertClean("V6 confirmation wrap-up", POJU_V6_CONFIRMATION_WRAP_UP_RULES);
  assertClean("V6 delivery chat", POJU_V6_POST_DELIVERY_CHAT_RULES);
  assertClean("V6 tracking", POJU_V6_TRACKING_PHASE_RULES);

  const v6OpeningAssembled = [v6System, v6Control, POJU_V6_OPENING_PHASE_RULES].join("\n\n");
  const v6CollectingAssembled = [v6System, v6Control, POJU_V6_COLLECTING_PHASE_RULES].join(
    "\n\n",
  );
  assertClean("V6 opening assembled", v6OpeningAssembled);
  assertClean("V6 collecting assembled", v6CollectingAssembled);

  // 4) V5 chat core (fallback system)
  const v5Core = buildPojuChatCoreSections("zh").join("\n\n");
  assertClean("V5 chat core assembled", v5Core);
  assert.match(v5Core, /Eastern OS/);

  // 5) Report system stays separate and sample-free for chat-style scripts
  assertClean("decision-report-v2 system", DECISION_REPORT_V2_SYSTEM_PROMPT);
  assert.doesNotMatch(
    DECISION_REPORT_V2_SYSTEM_PROMPT,
    /UNDERSTANDING_TASK_PROMPT|suggested_replies/,
    "report must not absorb chat Understanding task",
  );

  // 6) Product CTAs still present where required
  assert.match(POJU_V6_COLLECTING_PHASE_RULES, /1 PASS 退回/);
  assert.match(POJU_V6_OPENING_PHASE_RULES, /1 PASS 退回/);

  // 7) No shadow lie in headers
  for (const rel of [
    "lib/llm/phases/opening-phase-v6.ts",
    "lib/llm/phases/collecting-phase-v6.ts",
    "lib/llm/phases/oriental-prompt-context-v6.ts",
    "lib/llm/prompts/poju-base-v6.ts",
  ]) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    assert.doesNotMatch(src, /影子实现/, `${rel} still says shadow`);
    assert.match(src, /production default/i, `${rel} missing production default note`);
  }

  // 8) legacy stub removed
  assert.equal(
    fs.existsSync(path.join(process.cwd(), "lib/llm/prompts/legacy-poju-prompt.ts")),
    false,
    "legacy-poju-prompt.ts should be deleted as dead code",
  );

  console.log("ok: assembled dialogue prompts clean of positive reply samples");
}

main();
