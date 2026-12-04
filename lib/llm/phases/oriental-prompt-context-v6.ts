/**
 * POJU v6 prompt assembly (production default)
 *
 * System：仅 poju-base-v6 人设 + 红线（字节恒定）
 * User turn prepend：语言/日期 → 命盘数据 → 术语规则 → 控制面 → 快照 → taskBlock
 *
 * Production default when ENABLE_POJU_V6 is unset/true; V5 remains the ENABLE_POJU_V6=false fallback.
 */

import { getStoredProfile } from "@/lib/profile/stored-profiles-service";
import { buildStructuredInstanceInventory } from "@/lib/base-analysis/build-structured-instance-inventory";
import {
  buildTermContextPromptFromStructured,
  collectTermFactsFromStructured,
} from "@/lib/glossary/term-context-for-facts";
import {
  buildDirectedDynamicRelationInventoryBlock,
  computeDirectedDynamicRelations,
  computeRelationAuditAllowlist,
  getCurrentLiunian,
} from "@/lib/calculations/relation-engine";
import type { ProfileStructured } from "@/lib/calculations/build-profile-structured";
import type { AgentPhase } from "@/lib/poju/agent-state";
import {
  buildPojuSystemPromptV6,
  buildPojuUserSideControlPlane,
} from "@/lib/llm/prompts/poju-base-v6";
import {
  getPojuChatLanguageDirective,
  parseAppLocale,
} from "@/lib/prompts/language-directive";
import { resolvePivotSessionLang } from "@/lib/poju/session-lang";
import {
  estimatePromptTokens,
  logBaseAnalysisPayload,
} from "@/lib/poju/base-analysis-diagnostics";
import {
  buildCurrentDateContext,
  buildNorthAmericaAdaptation,
  buildProfileContextSection,
  stitchPromptSections,
} from "@/lib/llm/prompts/oriental-counselor-base";
import { normalizeBaseAnalysisInput } from "@/lib/llm/prompts/base-analysis-context";
import { buildChatFactGuardBlock } from "@/lib/llm/prompts/shen-sha-guard";
import {
  inferQuestionCategoryFromText,
  resolveAgendaRelationContext,
} from "@/lib/llm/prompts/relation-closed-set-context";
import { buildChatPhaseTermBindingBlock } from "@/lib/llm/prompts/term-closed-set-constraint";
import {
  buildMinimumInteractionGateControlBlock,
  countSubstantiveOpeningTurns,
  isMinimumInteractionGateMet,
} from "@/lib/poju/opening-interaction-gate";
import {
  buildTurnContextSnapshot,
  shouldForceConverge,
} from "@/lib/poju/state-machine";
import {
  applyTurnContext,
  formatPhaseMessageHistory,
  sanitizeClientPromptHistory,
} from "@/lib/llm/phases/phase-transport";
import { resolveTrustedPromptHistory } from "@/lib/poju/shared/assistant-history-provenance";
import { buildTermMarkingPromptBlock } from "@/lib/llm/sanitize/compliance-terms";
import type { PhaseLLMInput } from "@/lib/llm/phases/types";
import { buildAnchoredFactsExclusionBlock } from "@/lib/poju/anchored-fact-tracking";
import { buildUsedMetaphorsAvoidBlock } from "@/lib/poju/reply-metaphor-extract";
import { buildStaleAgendaCatchupBlock } from "@/lib/poju/investigation-agenda";
import { extractRelationFocusHintsFromText } from "@/lib/poju/relation-focus-hints";

/** 下游相位：question_category 已定，流年/定向关系进 user 侧（INV-1 · 不进 system）。 */
export const POJU_V6_DIRECTED_RELATION_PHASES: ReadonlySet<AgentPhase> = new Set([
  "opening",
  "awaiting_understanding_confirm",
  "collecting_context",
  "awaiting_confirmation",
  "delivered",
]);

/**
 * 只有【输出要打标软译给用户/落库软译】的阶段才注入术语打标规则(termPlane)。
 * 八页主交付在 final-delivery.ts 自带打标块；chat 各阶段（含 delivered 短聊）走 autoMark，不注入。
 * 集合刻意留空——防「往共用层加一段」时误把对话阶段加回来；真要加必须过备忘自检。
 */
export const PHASES_NEEDING_TERM_MARKING: ReadonlySet<AgentPhase> = new Set<AgentPhase>([]);

/**
 * 身份-only 数据面（opening 等）：年龄/性别/出生日期，不含四柱/日主/喜用/全量底座。
 * collecting 仍要全量；Call A / synthesis / 八页交付走自建 system。
 */
export const PHASES_SLIM_CHART_DATAPLANE: ReadonlySet<AgentPhase> = new Set<AgentPhase>([
  "opening",
  "awaiting_understanding_confirm",
  "awaiting_confirmation",
  "delivered",
  "tracking",
]);

export function shouldInjectDirectedRelationsV6(input: PhaseLLMInput): boolean {
  const phase = input.agent_state?.current_phase;
  return phase != null && POJU_V6_DIRECTED_RELATION_PHASES.has(phase);
}

export function buildDirectedRelationAuditAllowlistV6(
  structured: ProfileStructured,
  questionCategory: string | null | undefined,
) {
  return computeRelationAuditAllowlist(structured, getCurrentLiunian(), questionCategory);
}


/** Per-chart multi-char traditional inventory for model prompts (no soft dump). */
function traditionalInventoryFromStructured(
  structured: Parameters<typeof collectTermFactsFromStructured>[0],
): string[] {
  const facts = collectTermFactsFromStructured(structured);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const f of facts) {
    const t = String(f.traditional ?? "").trim();
    if (t.length < 2 || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

export async function loadBaseAnalysisForSessionV6(input: PhaseLLMInput): Promise<unknown> {
  if (input.base_analysis !== undefined && input.base_analysis !== null) {
    return input.base_analysis;
  }
  if (typeof window === "undefined") return null;
  if (input.profile && input.session.selected_stored_profile_id) {
    const row = await getStoredProfile(input.session.selected_stored_profile_id);
    return row?.base_analysis ?? null;
  }
  const id = input.session.selected_stored_profile_id?.trim();
  if (!id) return null;
  const row = await getStoredProfile(id);
  return row?.base_analysis ?? null;
}

/**
 * v6 System — 零参数、字节恒定。
 * 不注入 profile / locale / phase / 命盘 —— 全部留给 user turn context。
 */
export function buildPojuSystemPromptV6Sync(): string {
  return buildPojuSystemPromptV6();
}

/**
 * v6 动态 turn context — prepend 到最新 user 消息前。
 *
 * 顺序（动静分离拓扑）：
 * 1. 语言与日期
 * 2. 命盘数据面（profile + base_analysis + 神煞守卫 + 实例清单）
 * 3. 术语标记规则
 * 4. 控制面契约（知识边界 / JSON 契约 / 会话准则 / 状态机通用协议）
 * 5. 状态机快照 JSON
 * 6. 当前 phase 专属 taskBlock
 */
export async function buildPhaseTurnContextV6(
  input: PhaseLLMInput,
  taskBlock: string,
  conversationHistory?: Array<{ role: "user" | "assistant"; content: string }>,
): Promise<string> {
  // Output language ≡ website UI locale (single SSOT).
  const outLoc = resolvePivotSessionLang(input.session, input.locale);
  const uiLocale = parseAppLocale(input.locale);

  const langDirective = getPojuChatLanguageDirective({
    locale: uiLocale,
    userInput: input.user_message,
    conversationHistory: conversationHistory ?? sanitizeClientPromptHistory(
      input.session.messages.map((m) => ({
        role: m.role,
        content: m.content,
      })),
    ),
    forcedOutputLocale: outLoc,
  });

  const baseAnalysis = await loadBaseAnalysisForSessionV6(input);
  const structured =
    normalizeBaseAnalysisInput(baseAnalysis ?? null).structured ?? null;
  const injectionBlock = input.tool_injection_context?.trim() ?? "";
  const snapshotBlock = buildTurnContextSnapshot(input.agent_state);

  const phase = input.agent_state?.current_phase;
  const slimChartDataPlane =
    phase != null && PHASES_SLIM_CHART_DATAPLANE.has(phase);

  const injectDirected = Boolean(
    structured && shouldInjectDirectedRelationsV6(input) && !slimChartDataPlane,
  );
  const liunian = injectDirected ? getCurrentLiunian() : null;
  const questionCategory =
    input.agent_state?.question_category ??
    inferQuestionCategoryFromText(
      input.agent_state?.original_question ??
        input.session.original_question ??
        input.user_message,
    );
  const focusHints = extractRelationFocusHintsFromText(input.user_message);
  const directedDynamicRelsFull =
    structured && liunian
      ? computeDirectedDynamicRelations(structured, liunian, questionCategory)
      : undefined;
  const directedInventoryBlock =
    structured && liunian
      ? buildDirectedDynamicRelationInventoryBlock(
          structured,
          liunian,
          questionCategory,
          focusHints,
        )
      : "";
  const anchoredFactsBlock = buildAnchoredFactsExclusionBlock(
    input.agent_state?.anchored_fact_ids,
    outLoc,
  );
  const usedMetaphorsBlock = buildUsedMetaphorsAvoidBlock(
    input.agent_state?.used_metaphors,
    outLoc,
  );

  // opening 等：身份 only（年龄/性别），不喂四柱/日主/全量底座。
  const dataPlane = slimChartDataPlane
    ? stitchPromptSections(
        buildNorthAmericaAdaptation(outLoc),
        buildProfileContextSection(input.profile, baseAnalysis, outLoc, {
          identityOnly: true,
        }),
        anchoredFactsBlock,
        usedMetaphorsBlock,
      )
    : stitchPromptSections(
        buildNorthAmericaAdaptation(outLoc),
        buildProfileContextSection(input.profile, baseAnalysis, outLoc),
        structured
          ? buildChatFactGuardBlock(structured, {
              directedRelations: injectDirected ? directedDynamicRelsFull ?? [] : undefined,
            })
          : "",
        directedInventoryBlock,
        structured ? buildStructuredInstanceInventory(structured) : "",
        structured
          ? buildTermContextPromptFromStructured(structured, outLoc, {
              task: `poju_chat_${phase ?? "unknown"}`,
              maxEntries: 36,
              namespaces: ["bazi"],
            })
          : "",
        anchoredFactsBlock,
        usedMetaphorsBlock,
      );

  const needsTermMarking =
    phase != null && PHASES_NEEDING_TERM_MARKING.has(phase);

  // 打标规则只进【需软译输出】的阶段(delivered);其余阶段(第2段真算等)不注入,
  // 避免"教一整套打标却没字段能用"的污染与冲突。
  const termPlane = needsTermMarking
    ? stitchPromptSections(
        buildTermMarkingPromptBlock(outLoc, {
          traditionalInventory: traditionalInventoryFromStructured(structured),
        }),
        buildChatPhaseTermBindingBlock(outLoc),
      )
    : "";

  const substantiveOpeningTurns = countSubstantiveOpeningTurns(input.session.messages);
  const baseAnalysisReady = Boolean(
    baseAnalysis ?? input.session.has_profile ?? structured,
  );
  const interactionMet = isMinimumInteractionGateMet(substantiveOpeningTurns);
  const minimumInteractionBlock =
    phase === "opening" && !interactionMet
      ? buildMinimumInteractionGateControlBlock(outLoc)
      : "";
  const forceConvergeBlock =
    phase === "opening" &&
    interactionMet &&
    shouldForceConverge(substantiveOpeningTurns, baseAnalysisReady)
      ? `【控制面指令 · 安全网催收敛·不是轮数KPI】后端检测到开口轮次偏多，请你【按信息】自检：主问题单楔 / 情况实质 / 主期望方向是否已有用户亲口或点选的实质内容？①三样已齐 → 立刻 understanding_sufficient=true，禁止再闲聊加轮。②仍缺某一核心格 → 本轮【只问】那一个缺口（互斥 options），答糊则 retry 同问，禁止跳去问无关侧面。③仍多议题未钉楔 → 只问「先解决哪一件」。**禁止**替用户敲定主战场或脑补期望；**禁止**把「聊满轮数」当目标。`
      : "";

  const agendaCatchupBlock =
    phase === "collecting_context"
      ? buildStaleAgendaCatchupBlock(input.agent_state, outLoc)
      : "";

  return stitchPromptSections(
    langDirective.directive.trim(),
    buildCurrentDateContext(new Date(), outLoc),
    injectionBlock,
    dataPlane,
    termPlane,
    buildPojuUserSideControlPlane(outLoc, phase),
    snapshotBlock,
    minimumInteractionBlock,
    forceConvergeBlock,
    agendaCatchupBlock,
    taskBlock,
  );
}

/** v6 完整 transport：恒定 system + 动态 user prepend */
export async function buildPhaseTransportInputV6(
  input: PhaseLLMInput,
  taskBlock: string,
  messageHistory?: Array<{ role: "user" | "assistant"; content: string }>,
): Promise<{
  system: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
}> {
  const system = buildPojuSystemPromptV6Sync();
  const base = await resolveTrustedPromptHistory(
    input.session,
    sanitizeClientPromptHistory(
      messageHistory ?? formatPhaseMessageHistory(input.session.messages),
    ),
  );
  const turnContext = await buildPhaseTurnContextV6(input, taskBlock, base);

  const baseAnalysis = await loadBaseAnalysisForSessionV6(input);
  logBaseAnalysisPayload("buildPhaseTransportInputV6", baseAnalysis, {
    session_id: input.session.session_id,
    system_chars: system.length,
    system_est_tokens: estimatePromptTokens(system.length),
    turn_context_chars: turnContext.length,
    turn_context_est_tokens: estimatePromptTokens(turnContext.length),
  });

  const messages = applyTurnContext(base, turnContext);
  if (typeof input.lab_prompt_capture === "function") {
    const user = messages.map((m) => `${m.role}:\n${m.content}`).join("\n\n---\n\n");
    try {
      input.lab_prompt_capture({ system, user });
    } catch {
      /* ops capture must never break the turn */
    }
  }
  return {
    system,
    messages,
  };
}
