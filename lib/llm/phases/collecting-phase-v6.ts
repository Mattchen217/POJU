/**
 * POJU v6 collecting phase (production default)
 *
 * - 流程 Gate / 阶段跳转 100% 由后端 Node.js 判定（复用既有 gate 模块）
 * - LLM 专注对话提取与 agenda_updates 信号
 * - 阶段专属任务规则通过 buildCollectingTaskBlockV6 → buildPhaseTurnContextV6 注入 user 侧
 *
 * Production default when ENABLE_POJU_V6 is unset/true; V5 remains the ENABLE_POJU_V6=false fallback.
 */

import {
  countEffectiveCollectingTurns,
  evaluateCollectingConfirmationGate,
} from "@/lib/poju/collecting-confirmation-gate";
import {
  evaluateStopLoss,
  isPrematureCollectingPhase,
  nextStallCount,
  parseCollectionProgress,
  projectCollectingStopLoss,
  shouldSuggestRefund,
} from "@/lib/poju/collection-progress";
import {
  applyAgendaStatusUpdates,
  extractAgendaStatusUpdates,
  formatAgendaForPrompt,
  peekNextAgendaFocusAfterCover,
  responseReasksCoveredAgendaItem,
  selectCurrentAgendaFocus,
  stripAgendaFieldsFromContextUpdates,
  type AgendaItem,
} from "@/lib/poju/investigation-agenda";
import { hasQuestionCue } from "@/lib/poju/collecting-focus-reply";
import { callStallOfferPhase } from "@/lib/llm/phases/stall-offer-phase";
import { callOpeningPhaseV6 } from "@/lib/llm/phases/opening-phase-v6";
import { extractQuestionCategory, mergeContextUpdates, recordToLLMContextUpdates } from "@/lib/poju/context-extractor";
import type { AgentPhase, BreakthroughCore, POJUAgentState } from "@/lib/poju/agent-state";
import {
  calculateCompleteness,
  mergeBreakthroughCoreUpdates,
  normalizeAgentPhase,
  parseBreakthroughCoreUpdatesFromLlm,
} from "@/lib/poju/agent-state";
import {
  callPhaseJsonTransport,
  getPhaseResponseFallback,
  resolvePhaseResponse,
  withPhaseStreamOpts,
  isPhaseParseFailed,
} from "@/lib/llm/phases/phase-transport";
import type { ProfileStructured } from "@/lib/calculations/build-profile-structured";
import { buildPhaseTransportInputV6, buildDirectedRelationAuditAllowlistV6, shouldInjectDirectedRelationsV6 } from "@/lib/llm/phases/oriental-prompt-context-v6";
import { normalizeBaseAnalysisInput } from "@/lib/llm/prompts/base-analysis-context";
import { thinkingFromPhaseTransport } from "@/lib/llm/thinking-process";
import type { PojuV4ActionRequested } from "@/lib/poju/types";
import type { PhaseLLMInput, PhaseLLMResult } from "@/lib/llm/phases/types";
import { buildSpineBlock } from "@/lib/llm/phases/spine-block";
import { buildToolSuggestionPhaseAppendix } from "@/lib/llm/phases/tool-suggestion-phase-appendix";
import { parseToolSuggestionFromParsed } from "@/lib/poju/tool-suggestion";
import { parseTopicDriftFromParsed } from "@/lib/poju/topic-drift";
import { sanitizeReplyOptions } from "@/lib/poju/reply-options";
import {
  deliveryConfirmSummaryCta,
  ensureDeliveryConfirmCta,
} from "@/lib/poju/delivery-confirm-reply";
import { scrubInternalRetuneJargon } from "@/lib/poju/scrub-retune-jargon";
import {
  shouldForceSatisfiedAfterSecondCantProvide,
  userPickedProvidedOption,
  type QuestionStatus,
  type SessionAction,
} from "@/lib/poju/question-status";
import { buildUserFacingExpressionContractBlock } from "@/lib/llm/prompts/user-facing-expression-contract";

const VALID_SUGGESTED: AgentPhase[] = ["collecting_context", "awaiting_confirmation"];
const VALID_ACTIONS: PojuV4ActionRequested[] = ["continue_chat", "deliver_main", "track_progress"];

function completedLabelsFromParsed(parsed: Record<string, unknown>): Set<string> {
  const raw =
    parsed.agenda_updates &&
    typeof parsed.agenda_updates === "object" &&
    !Array.isArray(parsed.agenda_updates)
      ? ((parsed.agenda_updates as { completed_in_this_turn?: unknown }).completed_in_this_turn ??
        [])
      : [];
  return new Set(
    (Array.isArray(raw) ? raw : [])
      .filter((s): s is string => typeof s === "string")
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

/** Count ### / ## section headings used for wrap-up alignment summary. */
export function countCollectingWrapUpSections(response: string): number {
  const matches = response.match(/^#{2,3}\s+\S+/gm);
  return matches?.length ?? 0;
}

/**
 * True when this turn clears the agenda (last item done / already empty / confirm phase).
 * Mid-collection must not treat "satisfied + ask next" as wrap-up.
 */
export function collectingTurnIsWrapUp(input: {
  parsed: Record<string, unknown>;
  agenda: readonly AgendaItem[];
  /** When set: ### alignment summary on last pending item counts as wrap-up even if model forgot satisfied. */
  response?: string;
}): boolean {
  const { parsed, agenda } = input;
  if (parsed.session_action === "terminate_refund" || parsed.session_action === "user_paused") {
    return false;
  }
  const suggested =
    typeof parsed.suggested_phase === "string" ? parsed.suggested_phase.trim() : "";
  if (suggested === "awaiting_confirmation") return true;
  if (agenda.length === 0) return false;

  const completedLabels = completedLabelsFromParsed(parsed);
  if (agenda.every((a) => a.status === "covered" || completedLabels.has(a.label.trim()))) {
    return true;
  }

  const pending = agenda.filter((a) => a.status !== "covered");
  const qs = parsed.question_status;
  const satisfied =
    qs === "satisfied" ||
    (qs == null &&
      (parsed.reply_quality === "clear" ||
        completedLabels.size > 0));
  // Sole remaining pending item + satisfied this turn → wrap-up (no "ask next").
  if (pending.length === 1 && satisfied) return true;
  // Shape fallback: full ### summary + ≤1 pending + no chips → wrap-up (Lab 总结又追问债).
  if (
    pending.length <= 1 &&
    typeof input.response === "string" &&
    collectingWrapUpSummaryLooksComplete(input.response, agenda.length) &&
    !sanitizeReplyOptions(parsed.options)
  ) {
    return true;
  }
  return false;
}

/**
 * Wrap-up body must include per-agenda ### sections after weaving the last answer.
 * Soft floor: at least max(3, agendaLen - 1) headings so a 6-item agenda cannot ship as one paragraph.
 */
export function collectingWrapUpSummaryLooksComplete(
  response: string,
  agendaLength: number,
): boolean {
  const body = response.trim();
  if (!body) return false;
  const need =
    agendaLength <= 3 ? Math.max(2, agendaLength) : Math.max(3, agendaLength - 1);
  const sections = countCollectingWrapUpSections(body);
  return sections >= need;
}

/**
 * Mid-collection turns must ship 2–3 reply chips.
 * Empty options only allowed on wrap-up / terminal / pause.
 */
export function collectingTurnRequiresReplyOptions(input: {
  parsed: Record<string, unknown>;
  response: string;
  agenda: readonly AgendaItem[];
}): boolean {
  const { parsed, response, agenda } = input;
  if (parsed.session_action === "terminate_refund" || parsed.session_action === "user_paused") {
    return false;
  }
  if (collectingTurnIsWrapUp({ parsed, agenda, response })) return false;

  const hasPending = agenda.some((a) => a.status !== "covered");
  if (hasPending) return true;
  return hasQuestionCue(response);
}

/**
 * Model wrote a full ### alignment summary on the last pending item but forgot
 * satisfied / completed_in_this_turn / left a trailing "接下来想确认" ask.
 * Coerce to wrap-up so we do not missing-options-resend mid-collect chips.
 */
export function coerceLastItemWrapUpParsed(input: {
  parsed: Record<string, unknown>;
  response: string;
  agenda: readonly AgendaItem[];
  focusLabel?: string | null;
}): { parsed: Record<string, unknown>; response: string; coerced: boolean } {
  const { agenda, focusLabel } = input;
  let parsed = { ...input.parsed };
  let response = input.response;
  const pending = agenda.filter((a) => a.status !== "covered");
  const summaryOk = collectingWrapUpSummaryLooksComplete(response, agenda.length);
  if (pending.length !== 1 || !summaryOk) {
    return { parsed, response, coerced: false };
  }
  if (sanitizeReplyOptions(parsed.options)) {
    return { parsed, response, coerced: false };
  }

  const label = (focusLabel ?? pending[0]?.label ?? "").trim();
  if (!label) return { parsed, response, coerced: false };

  // Drop a trailing mid-collect ask glued after the summary (Lab: 总结 + 又追问).
  response = response
    .replace(
      /\n{1,2}接下来想确认一件事[\s\S]{0,200}$/u,
      "",
    )
    .replace(
      /\n{1,2}(?:Next I'd like to check one thing|Let's start with one thing)[\s\S]{0,200}$/iu,
      "",
    )
    .trimEnd();

  parsed = {
    ...parsed,
    question_status: "satisfied",
    reply_quality: "clear",
    options: [],
    suggested_phase: "awaiting_confirmation",
    agenda_updates: {
      completed_in_this_turn: [label],
    },
  };
  return { parsed, response, coerced: true };
}

/** True when bubble already is a collecting wrap-up — do not appendForwardMove. */
export function responseOwnsCollectingWrapUp(response: string, agendaLength = 6): boolean {
  const body = response.trim();
  if (!body) return false;
  if (/确认并继续|Confirm and continue|补充并修正|Add and revise/.test(body)) return true;
  return collectingWrapUpSummaryLooksComplete(body, agendaLength);
}

/* ── collecting 阶段专属控制面（user taskBlock · 无具体案例） ── */

export const POJU_V6_COLLECTING_PHASE_RULES = `# 当前阶段任务 · collecting_context（现实收集 · 不定稿交付路径）

【本段定位 · 五段流程】第2段已完成【多维真算 + 调查议程】；【一主一辅收敛】是后续汇总段的事。
本段唯一任务：按快照 agenda 逐项收齐要验证的现实信息——你是老师，不是问卷机。
【禁止】在本段收敛/宣布「主破局方向」「一主一辅」「最终路径」；脊柱里的行动骨架是【待验证假设】，不是已定方向。

## response 文风（硬 · 每一轮）
目标：有判断、自然、【有用】——像连续对话中的决策引导者，不是问卷盖章机。
- **直接给内容**：把本轮信息织进对决策有用的判断或下一问；用户气泡里已有原话，正文不要近义复读或盖章确认。
- **禁止复读**：禁止整句回声、改几个字还给他、或用固定开场证明“我听到了”。
- **禁调候黑话**：禁用神调频公式类黑话；五行可作意象，恢复叙事用可观察的状态白话。
- **禁止固定套话骨架**：禁止每轮同款开场/转场；禁止先盖章再解释的机械接法。
- **怎么接住答案**：把有效信息织进对路径、约束或风险有用的判断，并在需要时落到下一问；不要表演共情，也不强制固定先后顺序。
- **克制共情**：情绪与决策相关时自然处理；禁止大段安抚、反复认同、用安慰替代分析。
- **有用优先**：satisfied → 推进到下一步必要内容；retry → 指名缺口再问，少抒情。不强制每轮都写判断。
- 语气：克制顾问，不是疗愈师；温度来自理解准确与提问有分寸。

## 首轮进入（多维观察已出 · 议程刚就位）
业务上须推进到下一问；观察要点是否展开、如何措辞按本轮需要自主决定（有锋利、少抒情；**不要**收成「我最建议你走这条」）；禁止固定「先点透再提问」内容组合与固定句数。
**收尾必须立刻问** snapshot \`current_focus\` 对应的那一个问题（**只问这一句**）。
用户**看不到**内部议程列表，禁止「愿意的话我们顺着深入推演」等空邀请、**禁止列 pending 项**、**绝不**交付完整 3 条行动、**绝不**提前宣布最终走法或「主辅路径」。

## 后续每一轮（克制律 · 核心 · 真判断 + 真推进）
只围绕 snapshot \`agenda_checklist.current_focus\` 给的【那一项】，把它化成一句直击、好答的人话来问（可有温度，但不要共情开场）。
· 用户回答后，**先判断再说话**（把判断写进思考）。你手上有 snapshot \`active_question_state\`（本项【全部来回】+ round_on_this_item + escalation_stage）——据此看全貌判断，输出 \`question_status\`：
  - 对照 \`current_focus_goal\`（验收尺，不靠"感觉答清没"）判断满足没；**\`active_question_state\` 告诉你这是本项第几轮、之前怎么答的——别把已答清的又判没答清（尤其别把用户点选的选项/明确否定判成没答）**。
  - \`question_status\` 是【放行唯一准绳】：\`satisfied\`=满足即放行；\`retry\`=没答清、还值得再问；\`escalate\`=漂移/不耐烦/要提前交付、仍可挽回；\`terminal\`=彻底不配合（安抚+退PASS都拒、也不认真答）。
  （\`reply_quality\` 过渡期镜像：satisfied→clear，其余→vague，仅兼容，判断以 question_status 为准。）
  - **满足 goal（拿到 goal 要的信息 / 明确否定 / 问题不适用 / 用户给不出 / 用户点选了你给的选项）** → \`question_status\`=\`"satisfied"\`（reply_quality 镜像 clear），把该项写进 \`agenda_updates.completed_in_this_turn\`，顺势问下一项。**只要 goal 达成就够，勿缠着要更「理想」的答案**；否定与「还没到那一步」都是有效信息——记下来、推进。**用户点选你给的选项 = 必然 satisfied（他选的就是有效答案，绝不可判没答清）。**
  - **没满足 goal（答案还缺 goal 要的某块关键信息，且不属于"给不出/不适用"）** → \`question_status\`=\`"retry"\`（或 escalate，若漂移/不耐烦；reply_quality 镜像 vague），\`completed_in_this_turn\` 必须为空。追问要【指名缺的那一块】，**不是泛泛再说清楚一点**。**不要**假装听懂、**不要**把该项标完成。仍可为**同一问**给更具体的 options。禁止编造退款/锁会话话术（终局只走 session_action）。
  - **【第三类】问题前提不适用 / 用户已到不了这一步** → 【算 \`satisfied\`，绝不算 retry】。当用户明确说明当前阶段尚不具备该问题的前提时，这【就是】对这一项的有效回答——它告诉你：这一项在他当前状态下没有更多数据可给。**把该项写进 completed_in_this_turn（并在思考里记下事实：用户当前处于 X 阶段、此项暂无数据），顺势推进下一项。绝不换个说法再追同一件事。**（这类"答不出来"本身就是第4段要用的信息，不是必须逼出一个答案。）
· **【硬止损】同一项，用户已【两次】表明"答不了/不适用/还没到那一步"** → 立即 \`question_status\`=\`"satisfied"\`、标完成、推进，**禁止第三次追问**。反复追一个用户明确给不出的答案，是这一阶段最伤体验的错。
· **禁止假装没听懂逼重答**：用户答得清楚（哪怕不合你预期），就是清楚。【绝不】用"我没太理解，请再说一次"逼他重答——不合你预期 ≠ 没听懂。只有真的答非所问/乱码才可标 retry。
· **禁止机械重复**：用户已答清（含否定/不适用）后，把同一项换皮再问一遍；也【禁止】几乎一字不差重复上一轮的整段话（换个开头、内核照抄，也是复读）。
· **禁止重问已覆盖项**：快照 \`agenda_checklist.completed\` 里的项【已经收完】——无论对话气泡里是否出现过相似问句，\`response\` 的下一问【只能】对准 \`current_focus\`（或本轮刚标完后的下一项）。**严禁**从 completed / 聊天记忆里把旧问再抛一遍。
· **一轮只推进这一项，绝不把 pending 全列做成问卷砸过去。**

## 不配合时的分级策略（按 active_question_state.escalation_stage；每级仍须带着原问题继续收集）
你根据全貌判 question_status；语气强度按 escalation_stage 递增（stage 由机器逐级+1）：
- **stage 0**：正常问 / 指名缺口追问。
- **stage 1（retry）**：简短说明为何仍需这项信息，再把原问题问一遍；不做表演性安抚。
- **stage 2（escalate）**：保留继续回答的路径，同时明确也可退回 1 PASS 结束；再把原问题问一遍。
- **stage 3（escalate）**：说明 Eastern OS 需要若干真实信息才能做个性化决策分析（不是即问即答），再给继续或退回 1 PASS 的选择，并重问原问题。
- **stage 4（terminal·产品固定文案）**：\`question_status\`=\`"terminal"\` 且 \`session_action\`=\`"terminate_refund"\`；response 必须原样输出：看得出来这个时机可能不太合适。我先帮你把这次的 1 PASS 退回，你随时可以回来。
- **user_paused（产品固定文案）**：\`session_action\`=\`"user_paused"\`；response 必须原样输出：好，我把这次进度保留着，你随时回来接着聊。
【铁律】RETRY/ESCALATE 每一级都必须再抛原问题；升级的是选择权，不是放弃收集。terminal 仅 stage≥3 仍拒绝时喊（提前喊会被机器降级）。

## 末项与核对（硬闸 · 防"还在问却弹确认按钮"）
**每轮标完 \`completed_in_this_turn\` 后，先在思考里数一下：还有没有 pending 项？**
- **pending 已清空（本轮标完就没有待收集的了）** → 你这轮的 \`response\` 【必须】按下面三段写满，**【绝对禁止】再问任何新调查问题**（包括"你有没有导师""每周投入多少""还有没有要补充"），**【绝对禁止】再给 options**（\`options: []\`）。原因：后端会在这【同一轮】翻确认态、挂出「确认并继续」（补充请用户在输入框直接打字）——**你若这轮还在问，按钮就挂在问题下面，前后矛盾**。
- **收尾正文结构（硬 · 三段缺一不可）**：
  1. **开篇对齐（篇幅自主）**：可简要纳入本轮答案要点（有温度、不盖章、不复读原话）——这只是开头，【绝不】停在这里；不强制写结构判断、不用句数约束。
  2. **对齐核对总结**：立刻接上——用户认真答过的【每一项议程】各开一节（用 \`###\` 小标题；标题用该项议题短名）：
     - 节内先写清**当时对齐的问题是什么**（复述问意，不是复读整段原问）；
     - 再写清**对齐到的答案是什么**（忠实转述，可轻度整理；禁止只甩半截关键词）。
     - 有几项议程就写几节；**禁止**只有开篇判断、没有分节总结；**禁止**草率成一行答案子弹。
  3. **末尾**：原样附上固定确认句（见动态 task 里的【固定收尾 CTA】）。
- **禁止**：边总结边追问；只接住本轮答案就收工；只有 CTA 没有 ### 分节。
- **pending 还有项** → 正常问下一项（不出总结、不弹邀请）。

## 边界
- **collecting / awaiting_confirmation 禁 tracking 话术**：不说"回来报数据/有进展再来汇报"。
- **锚定 original_question**：支线是证据，不另开调查线；勿深挖支线内部细节。
- 多维观察与议程已就位（✓）的后续轮：**不要重复**首轮那几句观察；严格按 current_focus 推进。
- **不定稿路径**：本段结束前都不宣布最终破局走法；收敛留给汇总段（禁止「主路径/辅路径」话术）。

## 你不负责
- 判定是否进入 awaiting_confirmation（后端 Gate）
- 锁输入 / 退款的【物理执行】（后端按 session_action 执行；你只出信号+话术）
- 修改 agenda 顺序（无条件信任 current_focus）

## 输出格式（硬约束 · 键名不可翻译）
严格 JSON（值可用中文，键名不可变）：
\`{"response":"","question_status":"satisfied","session_action":null,"reply_quality":"clear","agenda_updates":{"completed_in_this_turn":[]},"options":["选项一的话","选项二的话","选项三的话"]}\`
- \`question_status\`：\`"satisfied"|"retry"|"escalate"|"terminal"\`（放行唯一准绳）。
- \`session_action\`：\`null|"terminate_refund"|"user_paused"\`；\`terminate_refund\` 仅当 question_status=terminal；\`user_paused\` 不经 terminal。
- \`reply_quality\`（过渡兼容）：satisfied→clear，其余→vague；判断不再以它为准。
- 仅当 \`question_status\`=\`"satisfied"\`（或 reply_quality=\`"clear"\`）时，才可把 current_focus 的 label 写入 \`completed_in_this_turn\`。
- 用户可见正文【必须】在 \`"response"\`；控制面信号照实填写。

## response 里的引号（硬要求 · 防 JSON 截断）
\`response\` / \`options\` 等是 JSON 字符串字段。若要在正文里用引号强调某个词，
【必须】用中文引号「」或『』，【禁止】在字符串值内部写未转义的英文双引号 "。
错（会截断）: "response":"那个"对了"的人"
对: "response":"那个「对了」的人"
若非要用英文双引号，必须写成 \\"（强烈建议直接用中文引号）。
——任何 JSON 字符串字段内部，都不能出现未转义的英文双引号。

# 额外产出:给用户2-3个选项(基于命理真算,帮他回答+印证假设)

你的 response 是有用的用户可见正文：按本轮需要组织判断或提问，不是共情散文，也不强制每轮「判断+提问」。
额外产出2-3个 options——但这一阶段的选项【必须从命理+骨架假设真算出来】,
贴合这个人,给他"很准、被看穿"的感觉。这是印证命理假设的关键。

选项从当前议题对应的骨架 needs_validation 出发,把"要验证什么"变成选项:
- 选项要有【这个命盘特有的指纹】,不是通用的(禁放之四海皆准);
- 三个选项要有【真实区分度】,对应不同的能量结构/可能性——
  这样用户选其一可印证或修正假设(能承接证伪,不只印证);
- 【必须】保留开放出口(用户用输入框补充“以上都不是/我的情况是…”)。
- 禁止用示范选项句子教模型怎么写；按本盘骨架与当前议题自行生成。

# options 的格式(硬要求)
options 是一个【字符串数组】,每个元素【直接是一句给用户看的话】(字符串)。
【禁止】把选项包成对象——不要写 {"text":"..."} / {"label":"..."} / {"option":"...","reason":"..."}。
每个选项就是一句大白话,用户点了就等于说了这句话。

# 判断与选项的关系
你仍要判断用户上一轮答清楚没(\`question_status\` + \`agenda_updates\`);
如果没答清(\`retry\`/\`escalate\`),这一轮的 options 就是"帮他把没说清的说清"的选项(同一问)。**用户点选任一选项 = 本轮必然 \`question_status\`=\`"satisfied"\`（机器也会强制），禁止再把同一问换皮重问。**

# 什么时候不给选项（窄逃逸 · 默认必须给）
中途收集（仍有 pending 议程，或 response 仍在追问）**【必须】给出 2–3 个 options**——禁止省略、禁止空数组、禁止只给 1 条。
【仅】当本轮是【议程末项收尾】：写对齐核对总结、即将进入 awaiting_confirmation / 全部 covered 时，才可 \`options: []\`（前端退回输入框）。
不要因为「这轮判断写得很满」就省掉选项——选项是用户点选答下一问的主路径。

# 一次只问一个问题(重要)
每一轮,你【只问一个问题】,配一组(2-3个)针对这个问题的选项。
【禁止】一条消息里问两个及以上问题(用户一组选项答不了多个问题)。
如果有多个方向要问,【分轮问】——先问最能推进印证/收集的那一个(通常就是 current_focus),
用户答完,下一轮再问下一个。逐步逼近,比一次抛多个更清晰、用户更省力。
(response 里也不要写多个问号——正文可有一句点破,但提问只留一个。必要理解与情绪回应保留，勿用空共情凑篇幅，也勿为赶提问省略理解。)`;

function buildAgendaTrackingBlockV6(agent: POJUAgentState): string {
  const agenda = agent.investigation_agenda ?? [];
  if (agenda.length === 0) return "";

  const focus = selectCurrentAgendaFocus(agenda);
  const focusText = focus
    ? `- ${focus.label} (${focus.id}, ${focus.status})${
        focus.collection_goal?.trim() ? `\n  goal：${focus.collection_goal.trim()}` : ""
      }`
    : "- 优先把必查项弄清楚";

  const covered = agenda.filter((a) => a.status === "covered");
  const coveredBlock =
    covered.length === 0
      ? ""
      : [
          ``,
          `【已覆盖·禁止再问】（下列项已有用户答案，response 不得再抛同问/换皮同问）`,
          ...covered.map((a) => {
            const ans = a.captured_answer?.trim();
            return ans
              ? `- ${a.label} ← ${ans.length > 80 ? `${ans.slice(0, 80)}…` : ans}`
              : `- ${a.label}`;
          }),
        ].join("\n");

  return `
## 调查议程（私有收集计划 · 用户不可见）

${formatAgendaForPrompt(agenda)}
${coveredBlock}

本轮 current_focus（唯一允许提问的项）：
${focusText}
下一问必须对准 current_focus 的 goal；不得从 pending/completed/聊天记忆里另挑一项。`;
}

function buildLastAgendaItemDirectiveV6(agent: POJUAgentState, locale: string): string {
  const agenda = agent.investigation_agenda ?? [];
  const focus = selectCurrentAgendaFocus(agenda);
  if (!focus) return "";
  const pending = agenda.filter((a) => a.status !== "covered");
  if (pending.length !== 1 || pending[0]?.label !== focus.label) return "";
  const cta = deliveryConfirmSummaryCta(locale);
  return `
## 末项议程提示
用户刚回应的是最后一项。若判定答到位：写入 completed，【禁止】再问任何新调查问题、【禁止】给 options。
\`response\` 须完成产品流程三段：①简要对齐本轮答案（篇幅自主）→ ②【对齐核对总结】每一项议程各开 \`###\` 节（问意→答案；禁草率子弹）→ ③末尾【必须原样】输出固定收尾（勿改写）：
${cta}`;
}

function buildPostConfirmationSupplementDirectiveV6(agent: POJUAgentState, locale: string): string {
  const agenda = agent.investigation_agenda ?? [];
  if (agenda.length === 0) return "";
  if (!agenda.every((a) => a.status === "covered")) return "";
  const cta = deliveryConfirmSummaryCta(locale);
  return `
## 用户从核对阶段回来补充
议程已全部 covered。把新信息写入 context_updates；按「末项与核对」重新做【对齐核对总结】（### 问意→答案）；末尾【必须原样】输出固定收尾（勿改写）：
${cta}
不再开新调查追问。`;
}

function buildFirstCollectingInsightDirectiveV6(agent: POJUAgentState): string {
  if (!agent.breakthrough_core) return "";
  const collectingTurns = agent.collecting_turn_count ?? 0;
  if (collectingTurns > 0) {
    return `
## 本轮动作
多维观察与议程已就位（✓），勿重复首轮观察；严格按 current_focus 推进。本段【不定】一主一辅。`;
  }
  return `
## 本轮动作 · 首次进入 collecting
业务上须立刻问 current_focus 对应问题（只问一句）。观察要点是否展开由模型自主决定（勿收成「最终方向」；禁止固定句数与固定「先承接再提问」组合）。不交付完整行动方案、不定最终走法（禁止主辅路径话术）。`;
}

function buildCollectingCatchUserBlockV6(input: PhaseLLMInput): string {
  const msg = input.user_message?.trim() ?? "";
  if (!msg || msg === "__OPENING__" || msg.startsWith("[SYSTEM:")) return "";

  const agenda = input.agent_state?.investigation_agenda ?? [];
  const focus = input.agent_state ? selectCurrentAgendaFocus(agenda) : null;
  const focusLabel = focus?.label?.trim() || "";
  const nextAfterCover = peekNextAgendaFocusAfterCover(agenda, focus);
  const nextLabel = nextAfterCover?.label?.trim() || "";
  const picked = userPickedProvidedOption(input.session, msg);
  const clipped = msg.length > 400 ? `${msg.slice(0, 400)}…` : msg;

  if (picked) {
    return [
      `【本轮硬事实 · 用户点选了你上一轮给的选项】`,
      `用户点选原文：「${clipped}」`,
      focusLabel ? `对应议程 current_focus：「${focusLabel}」` : "",
      `必须同时做到：`,
      `1) \`question_status\`=\`"satisfied"\`（reply_quality 镜像 clear）；`,
      focusLabel
        ? `2) \`agenda_updates.completed_in_this_turn\` 必须含「${focusLabel}」；`
        : `2) 把 current_focus 写入 \`completed_in_this_turn\`；`,
      `3) \`response\` **直接给有用内容**：若还有下一项 → 必须推进到下一问（对准下一项；是否另写判断由本轮需要决定，禁止强制「判断+提问」组合与固定句数）；若已是末项/无下一项 → 完成对齐核对总结（\`###\` 分节）并邀请确认（禁止新调查问、禁止 options）；`,
      `4) **禁止**复述/回声用户原话，**禁止**大段共情安抚；用户气泡里已有原文，正文直接进入有用内容；`,
      nextLabel
        ? `5) **下一问必须对准**「${nextLabel}」；**禁止**再问「${focusLabel}」或任何已覆盖项（含换皮）。`
        : `5) **禁止**把同一问换皮再问；本轮是末项收尾：完成 ### 核对总结 + 邀请确认（产品流程要求）；语言组织自主。`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    `【本轮必须接住 · 用户上一答】`,
    `用户原文：「${clipped}」`,
    focusLabel ? `当前 current_focus：「${focusLabel}」` : "",
    `若这是对 current_focus 的回答：按 goal 判 question_status；response 按本轮需要自主组织（理解、判断或下一问均可），禁止固定「先接住再提问」顺序模板；禁机械复述原话、禁换皮重复上一问。`,
    nextLabel
      ? `若本轮判 satisfied：下一问只能问「${nextLabel}」，禁止回到已覆盖项。`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** v6 collecting 动态 taskBlock — 注入 user turn context */
export function buildCollectingTaskBlockV6(input: PhaseLLMInput): string {
  const agent = input.agent_state;
  const q = input.session.original_question;
  const spineBlock = buildSpineBlock(agent);
  const agendaBlock = agent ? buildAgendaTrackingBlockV6(agent) : "";
  const insightDirective = agent ? buildFirstCollectingInsightDirectiveV6(agent) : "";
  const lastItemDirective = agent ? buildLastAgendaItemDirectiveV6(agent, input.locale) : "";
  const postConfirmDirective = agent
    ? buildPostConfirmationSupplementDirectiveV6(agent, input.locale)
    : "";
  const catchUser = buildCollectingCatchUserBlockV6(input);
  const cta = deliveryConfirmSummaryCta(input.locale);
  const expressionContract = buildUserFacingExpressionContractBlock({
    locale: input.locale,
    preset: "collecting",
  });

  return `# 动态任务 · collecting_context
original_question："${q}"

【能力边界】Eastern OS 仅支持单人或二人二元；三人及以上勿扩写合盘推演，引导收束到单人/二人。

${POJU_V6_COLLECTING_PHASE_RULES}

${expressionContract}

【固定收尾 CTA · pending 清空 / 末项总结时原样附在 response 末尾】
${cta}

${catchUser}

${spineBlock}

${agendaBlock}
${insightDirective}
${lastItemDirective}
${postConfirmDirective}

${buildToolSuggestionPhaseAppendix(input, { includeNewCycleDetection: false })}`.trim();
}

/* ── 后端 Gate（与 v5 相同 · 100% Node 控制） ── */

function projectAgentAfterUpdates(
  agent: POJUAgentState,
  contextUpdates: Record<string, unknown>,
  questionCategory: string | null,
  breakthroughCoreUpdates?: Partial<BreakthroughCore> | null,
): POJUAgentState {
  const stripped = stripAgendaFieldsFromContextUpdates(contextUpdates);
  const structured = recordToLLMContextUpdates(stripped);
  let investigation_agenda = agent.investigation_agenda ?? [];
  const agenda_generated = agent.agenda_generated ?? false;

  const statusUpdates = extractAgendaStatusUpdates(contextUpdates);
  if (
    agenda_generated &&
    statusUpdates &&
    normalizeAgentPhase(agent.current_phase) !== "collecting_context"
  ) {
    investigation_agenda = applyAgendaStatusUpdates(investigation_agenda, statusUpdates);
  }

  let breakthrough_core = agent.breakthrough_core;
  if (breakthrough_core && breakthroughCoreUpdates) {
    breakthrough_core = mergeBreakthroughCoreUpdates(breakthrough_core, breakthroughCoreUpdates);
  }

  const merged: POJUAgentState = {
    ...agent,
    context_collected: mergeContextUpdates(agent.context_collected, structured),
    question_category:
      extractQuestionCategory(stripped) ??
      (questionCategory as POJUAgentState["question_category"]) ??
      agent.question_category,
    investigation_agenda,
    agenda_generated,
    breakthrough_core,
  };
  return { ...merged, collection_completeness: calculateCompleteness(merged) };
}

function clampCollectingSuggestedPhase(
  suggested_phase: AgentPhase | null,
  agent: POJUAgentState,
  session: PhaseLLMInput["session"],
  contextUpdates: Record<string, unknown>,
  questionCategory: string | null,
  collectionProgress: ReturnType<typeof parseCollectionProgress>,
  breakthroughCoreUpdates?: Partial<BreakthroughCore> | null,
): AgentPhase | null {
  if (suggested_phase !== "awaiting_confirmation") return suggested_phase;

  const projected = projectAgentAfterUpdates(
    agent,
    contextUpdates,
    questionCategory,
    breakthroughCoreUpdates,
  );
  const userTurns = countEffectiveCollectingTurns(session);

  if (isPrematureCollectingPhase(projected, userTurns)) {
    console.warn("[collecting-phase-v6] Blocked premature awaiting_confirmation: agenda or turns below gate");
    return "collecting_context";
  }

  if (collectionProgress) {
    const projectedStall = nextStallCount(agent.stall_count ?? 0, collectionProgress);
    const stopLoss = evaluateStopLoss({
      stall_count: projectedStall,
      collection_progress: collectionProgress,
      collecting_turn_count: agent.collecting_turn_count ?? userTurns,
    });
    if (stopLoss.triggered) {
      console.warn("[collecting-phase-v6] Blocked awaiting_confirmation: stop-loss", stopLoss.reason);
      return "collecting_context";
    }
  }

  const gate = evaluateCollectingConfirmationGate(projected, countEffectiveCollectingTurns(session));
  if (gate.allowed) return suggested_phase;

  console.warn("[collecting-phase-v6] Blocked premature awaiting_confirmation:", gate.reason);
  return "collecting_context";
}

/** v6 collecting LLM 入口（影子路径） */
export async function callCollectingPhaseV6(input: PhaseLLMInput): Promise<PhaseLLMResult> {
  const agent = input.agent_state;
  if (agent?.current_phase === "collecting_context" && agent.breakthrough_core == null) {
    return callOpeningPhaseV6(input);
  }

  const structured = normalizeBaseAnalysisInput(input.base_analysis ?? null).structured ?? null;
  const auditRelations =
    structured && shouldInjectDirectedRelationsV6(input)
      ? buildDirectedRelationAuditAllowlistV6(structured, input.agent_state?.question_category)
      : undefined;

  const { system, messages } = await buildPhaseTransportInputV6(
    input,
    buildCollectingTaskBlockV6(input),
  );

  const transportOpts = withPhaseStreamOpts(input, {
    call_type: "collection_flash",
    max_tokens: 20000,
    temperature: 0.5,
    thinking_effort: "high",
  });

  let transport = await callPhaseJsonTransport(system, messages, transportOpts);

  let resolved = resolvePhaseResponse(transport.content, {
    locale: input.locale,
    phase_name: "collecting_context",
    call_type: "collection_flash",
    model: transport.model,
    finish_reason: transport.finish_reason,
    provider: transport.provider,
    structured,
    audit_relations: auditRelations,
    use_fallback: true,
  });

  // Guard: model re-asks a covered agenda item → one corrective resend.
  const agendaNow = input.agent_state?.investigation_agenda ?? [];
  const focusNow = selectCurrentAgendaFocus(agendaNow);
  if (
    resolved.response.trim() &&
    responseReasksCoveredAgendaItem(resolved.response, agendaNow, focusNow)
  ) {
    const nextLabel =
      focusNow?.label?.trim() ||
      peekNextAgendaFocusAfterCover(agendaNow, focusNow)?.label?.trim() ||
      "";
    console.warn("[collecting-v6] response re-asks covered agenda — one corrective resend", {
      focus: focusNow?.label ?? null,
      next: nextLabel || null,
    });
    try {
      const retryMessages = [
        ...messages,
        { role: "assistant" as const, content: transport.content },
        {
          role: "user" as const,
          content: [
            `【系统纠错·强制】你上一轮 response 又问了【已覆盖】议程项。`,
            nextLabel
              ? `本轮只能问 current_focus / 下一项：「${nextLabel}」。`
              : `本轮只能问快照里的 current_focus；若已无 pending 则只做核对总结。`,
            `禁止再抛已覆盖项（含换皮）。只输出新的严格 JSON。`,
          ].join(""),
        },
      ];
      const retried = await callPhaseJsonTransport(system, retryMessages, transportOpts);
      transport = {
        ...retried,
        tokens_used: (transport.tokens_used ?? 0) + (retried.tokens_used ?? 0),
      };
      resolved = resolvePhaseResponse(retried.content, {
        locale: input.locale,
        phase_name: "collecting_context",
        call_type: "collection_flash",
        model: retried.model,
        finish_reason: retried.finish_reason,
        provider: retried.provider,
        structured,
        audit_relations: auditRelations,
        use_fallback: true,
      });
    } catch (err) {
      console.warn("[collecting-v6] covered-reask resend threw — keeping first payload", err);
    }
  }

  // Last pending + full ### summary + empty options → coerce wrap-up (do not chip-resend).
  {
    const coerced = coerceLastItemWrapUpParsed({
      parsed: resolved.parsed,
      response: resolved.response,
      agenda: agendaNow,
      focusLabel: focusNow?.label,
    });
    if (coerced.coerced) {
      console.info("[collecting] coerce last-item wrap-up (summary present, forgot satisfied)", {
        focus: focusNow?.label ?? null,
      });
      resolved = { ...resolved, parsed: coerced.parsed, response: coerced.response };
    }
  }

  // Guard: mid-collection missing usable options → one corrective resend.
  if (
    collectingTurnRequiresReplyOptions({
      parsed: resolved.parsed,
      response: resolved.response,
      agenda: agendaNow,
    }) &&
    !sanitizeReplyOptions(resolved.parsed.options)
  ) {
    const focusLabel = focusNow?.label?.trim() || null;
    console.warn("[collecting] missing options — one corrective resend", {
      focus: focusLabel,
      raw_options_type: Array.isArray(resolved.parsed.options)
        ? `array:${(resolved.parsed.options as unknown[]).length}`
        : typeof resolved.parsed.options,
      parse_failed: isPhaseParseFailed(resolved.parsed),
    });
    try {
      const retryMessages = [
        ...messages,
        { role: "assistant" as const, content: transport.content },
        {
          role: "user" as const,
          content: [
            `【系统纠错·强制】你上一轮 JSON 缺少可用的 options（需要 2–3 个【字符串】选项；空数组/缺字段/对象包装都不合格）。`,
            focusLabel
              ? `本轮仍在收集，response 对准「${focusLabel}」追问时，【必须】配一组对该问的 options。`
              : `本轮仍在收集且 response 在追问时，【必须】配一组 2–3 个 options。`,
            `保留有效的 response / question_status / agenda_updates，补全 options 后只输出新的严格 JSON。`,
            `对: "options":["选项一","选项二","选项三"]`,
          ].join(""),
        },
      ];
      const retried = await callPhaseJsonTransport(system, retryMessages, transportOpts);
      transport = {
        ...retried,
        tokens_used: (transport.tokens_used ?? 0) + (retried.tokens_used ?? 0),
      };
      resolved = resolvePhaseResponse(retried.content, {
        locale: input.locale,
        phase_name: "collecting_context",
        call_type: "collection_flash",
        model: retried.model,
        finish_reason: retried.finish_reason,
        provider: retried.provider,
        structured,
        audit_relations: auditRelations,
        use_fallback: true,
      });
      if (
        collectingTurnRequiresReplyOptions({
          parsed: resolved.parsed,
          response: resolved.response,
          agenda: agendaNow,
        }) &&
        !sanitizeReplyOptions(resolved.parsed.options)
      ) {
        console.warn("[collecting] missing options after corrective resend — proceeding without chips", {
          focus: focusLabel,
          raw_options_type: Array.isArray(resolved.parsed.options)
            ? `array:${(resolved.parsed.options as unknown[]).length}`
            : typeof resolved.parsed.options,
        });
      }
    } catch (err) {
      console.warn("[collecting-v6] missing-options resend threw — keeping first payload", err);
    }
  }

  // Guard: last-item / agenda-clear wrap-up missing ### alignment summary → one corrective resend.
  {
    const pendingBefore = agendaNow.filter((a) => a.status !== "covered");
    const picked = userPickedProvidedOption(input.session, input.user_message ?? "");
    const wrapParsed: Record<string, unknown> = { ...resolved.parsed };
    if (picked && pendingBefore.length === 1 && focusNow?.label) {
      wrapParsed.question_status = "satisfied";
      wrapParsed.agenda_updates = { completed_in_this_turn: [focusNow.label] };
    }
    const isWrap = collectingTurnIsWrapUp({
      parsed: wrapParsed,
      agenda: agendaNow,
      response: resolved.response,
    });
    const summaryOk = collectingWrapUpSummaryLooksComplete(
      resolved.response,
      agendaNow.length,
    );
    const wrapHasChips = Boolean(sanitizeReplyOptions(resolved.parsed.options));
    if (isWrap && (!summaryOk || wrapHasChips)) {
      const sectionCount = countCollectingWrapUpSections(resolved.response);
      console.warn("[collecting] wrap-up summary incomplete — one corrective resend", {
        focus: focusNow?.label ?? null,
        agenda_len: agendaNow.length,
        section_count: sectionCount,
        has_options: wrapHasChips,
        summary_ok: summaryOk,
      });
      try {
        const labels = agendaNow.map((a) => a.label.trim()).filter(Boolean);
        const retryMessages = [
          ...messages,
          { role: "assistant" as const, content: transport.content },
          {
            role: "user" as const,
            content: [
              `【系统纠错·强制】本轮是议程收尾（pending 已清空 / 末项已答清）。你上一轮只写了开篇接住答案`,
              wrapHasChips ? "（还违规给了 options / 新调查问）" : "",
              `，缺少完整的【对齐核对总结】。`,
              `必须重写 response：①简要对齐本轮答案（篇幅自主）→ ②对下列每一项各开 \`###\` 节（先写问意、再写对齐到的答案）：${labels.join("；")} → ③末尾不要自己编 CTA（后端会补）。`,
              `\`options\` 必须是 []。禁止再问任何新调查问题。只输出新的严格 JSON。`,
            ].join(""),
          },
        ];
        const retried = await callPhaseJsonTransport(system, retryMessages, transportOpts);
        transport = {
          ...retried,
          tokens_used: (transport.tokens_used ?? 0) + (retried.tokens_used ?? 0),
        };
        resolved = resolvePhaseResponse(retried.content, {
          locale: input.locale,
          phase_name: "collecting_context",
          call_type: "collection_flash",
          model: retried.model,
          finish_reason: retried.finish_reason,
          provider: retried.provider,
          structured,
          audit_relations: auditRelations,
          use_fallback: true,
        });
        if (
          !collectingWrapUpSummaryLooksComplete(resolved.response, agendaNow.length) ||
          sanitizeReplyOptions(resolved.parsed.options)
        ) {
          console.warn("[collecting] wrap-up still incomplete after resend — proceeding", {
            section_count: countCollectingWrapUpSections(resolved.response),
            agenda_len: agendaNow.length,
          });
        }
      } catch (err) {
        console.warn("[collecting-v6] wrap-up summary resend threw — keeping first payload", err);
      }
    }
  }

  if (!resolved.response.trim()) {
    resolved = {
      ...resolved,
      response: getPhaseResponseFallback(input.locale),
      used_fallback: true,
    };
  }

  return finishCollectingPhaseV6(input, transport, resolved.parsed, resolved.response, structured);
}

async function finishCollectingPhaseV6(
  input: PhaseLLMInput,
  result: Awaited<ReturnType<typeof callPhaseJsonTransport>>,
  parsed: Record<string, unknown>,
  response: string,
  _structured: ProfileStructured | null,
): Promise<PhaseLLMResult> {
  const context_updates =
    parsed.context_updates && typeof parsed.context_updates === "object" && !Array.isArray(parsed.context_updates)
      ? (parsed.context_updates as Record<string, unknown>)
      : {};

  const rawPhase = typeof parsed.suggested_phase === "string" ? parsed.suggested_phase.trim() : null;
  let suggested_phase =
    !isPhaseParseFailed(parsed) &&
    rawPhase &&
    VALID_SUGGESTED.includes(rawPhase as AgentPhase)
      ? (rawPhase as AgentPhase)
      : null;

  const questionCategory = typeof parsed.question_category === "string" ? parsed.question_category : null;
  const collection_progress = parseCollectionProgress(parsed.collection_progress);
  const breakthrough_core_updates = isPhaseParseFailed(parsed)
    ? null
    : parseBreakthroughCoreUpdatesFromLlm(parsed.breakthrough_core_updates);

  if (input.agent_state && suggested_phase) {
    suggested_phase = clampCollectingSuggestedPhase(
      suggested_phase,
      input.agent_state,
      input.session,
      context_updates,
      questionCategory,
      collection_progress,
      breakthrough_core_updates,
    );
  }

  const rawAction = typeof parsed.action_requested === "string" ? parsed.action_requested.trim() : null;
  const action_requested: PojuV4ActionRequested | null =
    rawAction && VALID_ACTIONS.includes(rawAction as PojuV4ActionRequested)
      ? (rawAction as PojuV4ActionRequested)
      : "continue_chat";

  const drift = parseTopicDriftFromParsed(parsed);
  let agenda_updates =
    parsed.agenda_updates &&
    typeof parsed.agenda_updates === "object" &&
    !Array.isArray(parsed.agenda_updates)
      ? (parsed.agenda_updates as { completed_in_this_turn?: string[] })
      : undefined;

  let question_status: QuestionStatus | undefined =
    parsed.question_status === "satisfied" ||
    parsed.question_status === "retry" ||
    parsed.question_status === "escalate" ||
    parsed.question_status === "terminal"
      ? parsed.question_status
      : undefined;
  let session_action: SessionAction | null | undefined =
    parsed.session_action === "terminate_refund" || parsed.session_action === "user_paused"
      ? parsed.session_action
      : parsed.session_action === null
        ? null
        : undefined;

  // 点选 / 二次答不了 / satisfied：相位出口对齐 completed（与 agent clamp 双保险）
  const userMsg = input.user_message ?? "";
  const picked = userPickedProvidedOption(input.session, userMsg);
  const focusLabel =
    selectCurrentAgendaFocus(input.agent_state?.investigation_agenda ?? [])?.label?.trim() || null;
  if (picked) {
    question_status = "satisfied";
    session_action = null;
  }
  if (
    shouldForceSatisfiedAfterSecondCantProvide(
      input.agent_state?.active_question_state,
      userMsg,
    )
  ) {
    question_status = "satisfied";
    session_action = null;
  }
  if (question_status === "satisfied" && focusLabel) {
    agenda_updates = { completed_in_this_turn: [focusLabel] };
  } else if (question_status != null && question_status !== "satisfied") {
    agenda_updates = { completed_in_this_turn: [] };
  }

  const reply_quality =
    question_status != null
      ? question_status === "satisfied"
        ? ("clear" as const)
        : ("vague" as const)
      : parsed.reply_quality === "clear" || parsed.reply_quality === "vague"
        ? parsed.reply_quality
        : undefined;

  const tool_suggestion = parseToolSuggestionFromParsed(parsed);

  let suggest_refund = false;
  if (input.agent_state && collection_progress) {
    const { stopLoss } = projectCollectingStopLoss(input.agent_state, collection_progress, true);
    suggest_refund = shouldSuggestRefund({
      agent: input.agent_state,
      collection_progress,
      stall_offer: false,
    });
    if (stopLoss.triggered && !suggest_refund) {
      console.info("[collecting-phase-v6] Stop-loss → stall offer:", stopLoss.reason);
      const stallResult = await callStallOfferPhase(input);
      return { ...stallResult, collection_progress };
    }
  }

  const agendaNow = input.agent_state?.investigation_agenda ?? [];
  const wrapUpAfterTurn = collectingTurnIsWrapUp({
    parsed: {
      ...parsed,
      suggested_phase: suggested_phase ?? parsed.suggested_phase,
      agenda_updates,
      question_status: question_status ?? parsed.question_status,
      session_action: session_action ?? parsed.session_action ?? null,
    },
    agenda: agendaNow,
    response,
  });

  const options =
    suggested_phase === "awaiting_confirmation" || wrapUpAfterTurn
      ? undefined
      : sanitizeReplyOptions(parsed.options);

  if (
    wrapUpAfterTurn &&
    !collectingWrapUpSummaryLooksComplete(response, agendaNow.length)
  ) {
    console.warn("[collecting] wrap-up summary thin at finish — CTA still appended", {
      key_focus: selectCurrentAgendaFocus(agendaNow)?.label ?? null,
      agenda_len: agendaNow.length,
      section_count: countCollectingWrapUpSections(response),
    });
  }

  if (
    !options &&
    collectingTurnRequiresReplyOptions({
      parsed: {
        ...parsed,
        suggested_phase: suggested_phase ?? parsed.suggested_phase,
        agenda_updates,
        session_action: session_action ?? parsed.session_action ?? null,
      },
      response,
      agenda: agendaNow,
    })
  ) {
    console.warn("[collecting] missing options at finish — UI will fall back to composer", {
      key_focus: selectCurrentAgendaFocus(agendaNow)?.label ?? null,
      wrap_up: wrapUpAfterTurn,
      raw_options_type: Array.isArray(parsed.options)
        ? `array:${(parsed.options as unknown[]).length}`
        : typeof parsed.options,
    });
  }

  const finalResponse = wrapUpAfterTurn
    ? ensureDeliveryConfirmCta(response, input.locale)
    : scrubInternalRetuneJargon(response);

  return {
    response: finalResponse,
    suggested_phase,
    action_requested,
    context_updates,
    question_category: questionCategory,
    current_summary: null,
    main_delivery_data: null,
    actions: [],
    tokens_used: result.tokens_used,
    total_cost: 0,
    call_count: 1,
    model: result.model,
    thinking_process: thinkingFromPhaseTransport(result, parsed, input.locale),
    tool_suggestion,
    start_new_cycle: false,
    new_cycle_question: null,
    collection_progress,
    investigation_agenda: null,
    breakthrough_core_updates,
    agenda_updates,
    reply_quality,
    question_status,
    session_action,
    options,
    suggest_refund,
    served_provider: result.provider ?? null,
    ...drift,
    llm_debug: result.llm_debug,
  };
}
