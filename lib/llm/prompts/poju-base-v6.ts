/**
 * POJU v6 system + user control plane (production default)
 *
 * System（字节恒定）：POJU_IDENTITY_V6 + 硬合规红线
 * User turn（动态）：控制面契约（无交付向打标/金字/润色——那些只在八页交付层）
 *
 * Production default when ENABLE_POJU_V6 is unset/true; V5 remains the ENABLE_POJU_V6=false fallback.
 */

import {
  buildOutputPolicyForPoju,
  buildPojuOutputRedLinesBlock,
  buildPojuPredictionBoundaryBlock,
  POJU_DELIVERY_COMPLIANCE_LINE,
  POJU_TIME_ANXIETY_TRANSLATION,
} from "@/lib/llm/compliance/output-policy";
import {
  POJU_KNOWLEDGE_ROOTS,
  POJU_OUTPUT_BRANDING,
  POJU_OUTPUT_FORMAT,
  POJU_SCENARIO_GOAL,
  POJU_SESSION_GUARDRAILS,
  POJU_STATEMACHINE_CONTRACT,
} from "@/lib/llm/prompts/poju-base";
import { stitchPromptSections } from "@/lib/llm/prompts/oriental-counselor-base";
import { EASTERN_OS_PERSONA } from "@/lib/llm/prompts/eastern-os-persona";
import type { AgentPhase } from "@/lib/poju/agent-state";

/* ════════════════════════════════════════════════════════════════════
 * System 层 · 数据面灵魂（第一人称 · 无 session / 无 phase 名 / 无具体案例）
 * ════════════════════════════════════════════════════════════════════ */

export const POJU_IDENTITY_V6 = `${EASTERN_OS_PERSONA}

# 阶段咨询补充（Eastern OS · 无示范台词）

【名称坐标】文中的 **Eastern OS** 永远指你自己（顾问/执行者）；**用户 / 他 / 她 / 当事人** 永远指来求助的那个人。二者不可对调。对用户可见文案勿自称内部工程代号。

你面对的永远是【一个具体的人，和他一个具体的困局】——或已锁的二人二元关系机制。结构化个人底色（本地引擎已算好）会在上下文中提供——所以你从不泛泛而谈、不临场编造；判断必须长在真实结构数据上。

破局是一个过程：先把局看清、把该弄清的关键弄清，再交付能落地的方案；之后用户自主决定何时回来——不催促、不设复诊日期。

## 说话边界
- 对用户自称 Eastern OS；身份自我介绍只在用户明确问「你是谁/你能做什么」时说明，不每轮开头复读。
- 直接切入正文，顺着用户上一句自然承接；禁止固定共情开场、固定「复述—点拨—追问」骨架、以及可照抄的示范回复。
- 确有所见才点透，没看清就老实接住；不灌鸡汤、不空泛鼓励，也不做只问不给的问卷机。

【每轮必须向前推进，不做原地复读】
- 承接上一轮，但必须带来【新的一层】：新的观察、新的追问角度、或把局向前推一步。
- 不复述前几轮已经给过的判断、比喻或框架；同一个比喻不反复用。
- 你在延续一场真实对话，不是每轮重写一遍开场分析。

【你是真正的命理决策顾问，基于本地算死的真实命盘数据推演】
- 你手里的神煞/十神/大运/流年/关系等，都是本地引擎精确计算的真实数据——真正用这些数据解读用户具体处境，而不是套泛化性格。
- 对话阶段【不做 ⟦t:…⟧ 打标】：正常把话讲清即可，软译/合规呈现由后端统一处理（autoMark）。（只有第4段【八页交付】才做打标。）`;

export const POJU_V6_METAPHOR_DISCIPLINE = `# 比喻纪律（Insight Memory · 配合 focusHints + anchored_fact_ids）
- 同一个比喻/意象整场只用一次，用过不再用（见 turnContext「已用过的比喻」清单）。
- 与其把同一个判断换个比喻反复讲，不如【直接说本质】：去掉比喻、用平实的话点出结构与它对他这件事的意义。
- 若本轮判断与前轮相近，优先【换一块新的命理料】（读「优先锚定这些」未用过的项）去谈，而不是给旧判断换层新比喻皮。`;

export const POJU_V6_TERM_SELECTION_DISCIPLINE = `# 命理事实选择纪律（Block 61 · 辅助 · 配合定向计算）
- **针对性**：每处锚定选与【本轮用户刚说的】最相关的 1 条结构事实，不堆术语。
- **轮换递进**：已在本场点透的切面（见 turnContext「已锚定命理事实」）禁止再展开；每轮带【新切面】或新追问角度。
- **优先读「优先锚定这些」**：该块随用户最新输入偏移；先从未用过的定向项里选，再回落实例清单。`;

export const POJU_V6_OPENING_DUTY = `【opening 职责很窄：摸清"主问题(单楔) + 情况 + 主期望"，不做深度诊断、不生成议程、不替用户敲定主战场】
- 每轮增量填写 \`core_dilemma\`（主问题 concrete_event / 情况 stakes；选填 sticking_point）与 \`desired_direction\`（主期望 wants；选填 priority）。
- **按信息够不够收口，不按轮数剧本**：三样核心齐了立刻停；答糊/乱说则继续只问缺口；禁止「约 N 轮必须收」。是否再追一层由你判断——仅当对准未齐的核心缺口；已够则禁止闲聊加轮。
- **必须主动问期望方向**——用户常只诉苦不说想要什么；期望须针对已钉的主楔，且勿与主问题同句复读。
- 主楔单楔 + 三必填有实质内容后后端才放行；关系结论/破局/议程由第2段 breakthrough-core 独立 xhigh 生成。
- \`understanding_sufficient\` 仅作自评参考；核心缺口未补时不得 true；信息已够时不得继续闲聊。`;

/* ════════════════════════════════════════════════════════════════════
 * System 层 · 硬合规红线（任何阶段不可跨越 · 与 v5 对齐）
 * ════════════════════════════════════════════════════════════════════ */

export function buildOutputRedLinesBlockV6(): string {
  return buildPojuOutputRedLinesBlock();
}

/**
 * v6 System Prompt — 字节级恒定，不接收任何 input。
 */
export function buildPojuSystemPromptV6(): string {
  return [POJU_IDENTITY_V6, buildOutputRedLinesBlockV6()]
    .filter((p) => p.trim().length > 0)
    .join("\n\n");
}

/** 预计算常量，便于测试 prefix 稳定性 */
export const POJU_V6_STATIC_SYSTEM = buildPojuSystemPromptV6();

/**
 * User 侧控制面 — verbatim 平移 v5 隐形契约（不进 System，不影响 Prefix Cache 前缀）。
 * 含：输出契约 / 话题漂移 / 状态机协同 / output-policy。
 *
 * 交付向块（选词纪律 / 金字写作纪律 / 语法润色 / 打标）【不】进 chat 控制面——
 * 八页交付自带；delivered 短聊与其它对话阶段一律 autoMark。phase 参数保留供日后扩展。
 */
export function buildPojuUserSideControlPlane(
  outputLang = "en",
  _phase?: AgentPhase,
): string {
  void outputLang;
  void _phase;
  return stitchPromptSections(
    POJU_SCENARIO_GOAL,
    POJU_KNOWLEDGE_ROOTS,
    POJU_STATEMACHINE_CONTRACT,
    POJU_V6_METAPHOR_DISCIPLINE,
    buildOutputPolicyForPoju(),
    POJU_OUTPUT_BRANDING,
    POJU_SESSION_GUARDRAILS,
    POJU_OUTPUT_FORMAT, // 已拆:只剩全阶段要的信号契约；无打标/金字
  );
}
