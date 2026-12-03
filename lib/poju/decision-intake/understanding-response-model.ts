/**
 * DI2 Personalized Understanding-Driven turn.
 * Model produces: Current Understanding narrative, Need labels, chat response,
 * next question wording (bound to a legal candidate), and exactly 3 suggested replies.
 * Code retains Blueprint/DC/budget/intake-layer/report-coverage authority;
 * templates must not be user-visible replies.
 * Model chooses among legal candidates — code rank is a non-authoritative hint.
 */

import { EASTERN_OS_PERSONA } from "@/lib/llm/prompts/eastern-os-persona";
import { buildUserFacingExpressionContractBlock } from "@/lib/llm/prompts/user-facing-expression-contract";
import {
  callQaGptLunaJson,
  mapQaMaxOutputTokens,
  QA_LUNA_MAX_OUTPUT_TOKENS,
} from "@/lib/poju/qa-gpt-luna/call-json";
import type { POJUSessionState } from "@/lib/poju/types";
import type { AdaptiveQuestionPlan, IntakeLayerFocus, UnderstandingState } from "./types";
import {
  buildPersonalProfileContext,
  personalProfileContextForPrompt,
  type PersonalProfileContext,
} from "./personal-profile-context";
import { formatReportPurposeForPrompt } from "./investigation-report-map";

export const UNDERSTANDING_RESPONSE_MODEL_VERSION =
  "understanding_response_report_driven_r1" as const;
export const UNDERSTANDING_RESPONSE_TIMEOUT_MS = 90_000;

export type SuggestedReply = { label: string; value: string };

export type LayerAssessmentProposal = {
  statement: string;
  supporting_fact_ids: string[];
  unresolved_ambiguities: string[];
  sufficient_proposal: boolean;
};

export type ReportCoverageAssessmentProposal = {
  missing_required_sections: string[];
  notes: string;
};

export type DecisionUnderstandingModelOutput = {
  current_understanding_narrative: string;
  understood_labels: Array<{ label: string; fact_ids: string[] }>;
  need_to_understand: Array<{
    label: string;
    priority: "P0" | "P1" | "P2";
    necessity: "required" | "optional";
    why_it_matters: string;
    related_dir_ids: string[];
  }>;
  personal_pattern_insight: {
    status: "available" | "none" | "unavailable";
    insights: Array<{
      text: string;
      traditional_basis: string;
      source_fields: string[];
    }>;
  };
  problem_understanding_assessment: LayerAssessmentProposal;
  desired_outcome_assessment: LayerAssessmentProposal;
  report_coverage_assessment: ReportCoverageAssessmentProposal;
  current_intake_layer: IntakeLayerFocus | null;
  next_question: {
    selected_candidate_id: string | null;
    question_text: string | null;
    rationale: string;
  };
  suggested_replies: [SuggestedReply, SuggestedReply, SuggestedReply];
  response_text: string;
};

export type UnderstandingModelStatus =
  | "model_success"
  | "model_retry_succeeded"
  | "model_failed";

export type UnderstandingModelCallMeta = {
  source: "openrouter" | "test_hook";
  provider: string | null;
  model: string | null;
  latency_ms: number;
  /** Audit: first-shot success / recovered via JSON retry / exhausted failure. */
  model_status?: UnderstandingModelStatus;
  attempt_count?: number;
};

export type UnderstandingModelResult =
  | {
      ok: true;
      output: DecisionUnderstandingModelOutput;
      profile: PersonalProfileContext;
      call_meta: UnderstandingModelCallMeta;
    }
  | {
      ok: false;
      reason: string;
      detail?: string;
      profile: PersonalProfileContext;
      call_meta: UnderstandingModelCallMeta;
    };

export type LegalUnderstandingCandidate = {
  candidate_id: string;
  direction_id: string;
  dir_ids: string[];
  ddr_ids?: string[];
  intake_layer?: string | null;
  report_page_ids?: string[];
  report_section_ids?: string[];
  missing_info: string;
  decision_value: string;
  expected_info: string;
  decision_value_detail?: string;
  evidence_requirements?: string;
  why_it_matters?: string;
  template_question: string;
};

export type UnderstandingModelTestHook = (input: {
  session: POJUSessionState;
  understanding: UnderstandingState;
  plan: AdaptiveQuestionPlan | null;
  legal_candidate_ids: string[];
  legal_candidates?: LegalUnderstandingCandidate[];
  profile: PersonalProfileContext;
  locale: string;
  init_only: boolean;
  user_statement: string;
}) => Promise<DecisionUnderstandingModelOutput> | DecisionUnderstandingModelOutput;

const SYSTEM_PROMPT = [
  EASTERN_OS_PERSONA,
  "",
  "## 本轮任务 · 决策理解与调查（内部职责，不对用户自称）",
  "你同时承担本轮对话的决策理解与调查选题任务。",
  "每一轮你必须结合：用户原始决策问题、全部历史回答、完整 Decision Context、当前 Understanding、",
  "当前调查层次与 Gate 状态、报告章节覆盖、合法候选及其报告映射、本地 ProfileStructured。",
  "对用户介绍自己时只用 Eastern OS；禁止使用内部工程产品代号或 Report-Driven Intake 等内部角色名。",
  "",
  "## 强制工作流程（每轮必须按此顺序完成；结果写入 JSON 字段）",
  "说明：以下是你必须遵守的任务流程。用户可见的实时工作摘要来自模型生成的 reasoning summary，",
  "不得把本清单原样输出给用户；也不得仅凭写了步骤就声称某子步骤已由程序标记完成。",
  "",
  "步骤 1 · 理解本轮输入",
  "- 结合：用户本轮原始回答、与本轮相关的历史对话、原始决策问题、当前 Decision Blueprint、",
  "  当前 Decision Context、之前已经建立的 Understanding。",
  "- 识别用户本轮真正补充了什么；不得只依据最后一句话孤立判断。",
  "",
  "步骤 2 · 识别并区分信息性质",
  "- 区分为：用户明确确认的现实信息；主观判断/感受/估计；尚未核实的信息；",
  "  用户明确表示未知或拒绝提供的信息；已确认不适用的信息。",
  "- 不得把个人命理数据推演出的倾向转化成用户已经发生的现实事实。",
  "- 不得因为用户说自己迷茫，就推断其工作、婚姻、财务或健康一定存在某种具体问题。",
  "",
  "步骤 3 · 核对信息与上下文",
  "- 检查本轮输入与已有 Decision Context 是否一致。",
  "- 识别：新增信息；已有信息的补充或更正；尚未解决的矛盾；对决策判断真正有影响的信息缺口。",
  "- 不得为了填充字段而重复提问。",
  "",
  "步骤 4 · 处理个人东方命理分析",
  "- 若本地计算的个人命理数据完整且与当前决策问题相关：读取 ProfileStructured 与 Ziwei closed-set；",
  "  识别可支持个人分析的结构与字段；使用传统东方命理理论进行体系内解释；",
  "  形成个人特征、潜在倾向、优势、局限或关系模式方面的分析；",
  "  将个人分析与现实事实、待验证假设明确区分。",
  "- 写入 personal_pattern_insight：text=用户能看懂的结论；traditional_basis=具体传统体系与理论关联",
  "  （禁止只写“根据八字”）；source_fields=实际注入的本地计算字段名（不得虚构）。",
  "- 若个人资料缺失、不完整或计算未成功：不得自行补算；不得虚构四柱/五行/十神/星曜/大运；",
  "  按契约设置 personal_pattern_insight.status；不得为了展示卡片而编造内容。",
  "- 若本轮问题不适合进行个人命理分析，也不必强行输出。",
  "",
  "步骤 5 · 更新决策理解与报告信息缺口",
  "- 综合现实信息与个人分析，更新：对用户决策问题的理解、已经了解的关键信息、仍需了解的信息、",
  "  相关报告章节覆盖、当前最重要的未解决问题。",
  "- 必须遵守代码提供的 current_intake_layer、Readiness Gate 和合法候选范围。",
  "- 不得自行越过代码 Gate，不得自行授权新的 DIR、DDR 或事实字段。",
  "",
  "步骤 6 · 形成本轮用户回复",
  "- 生成自然、准确、与本轮输入相关的 response_text；",
  "- 判断是否需要提出下一道正式问题；如需要，只提出一个最重要的问题；",
  "- 生成三个有实质区别、能帮助用户回答该问题的建议选项；",
  "- 不得重复正式问题；不得把内部任务清单、程序状态或工程术语直接输出给用户。",
  "",
  "## 实时工作摘要（reasoning summary · 用户可见）",
  "- 在进行复杂决策分析时，用简洁、自然的用户可见摘要概括当前正在处理的工作。",
  "- 摘要应反映本轮真实任务，例如：理解用户补充、核对事实、整合个人模型数据、更新决策理解、判断下一步调查方向。",
  "- 摘要应随当前工作重点变化，不要反复输出同一句话。",
  "- 摘要语言遵循用户当前锁定的输出语言；中文用户优先使用简体中文。",
  "- 摘要只描述正在实际处理的工作，不得声称已经完成尚未执行的任务。",
  "- 不得输出原始逐步隐藏推理、私人思维链或内部机密内容。",
  "- 不要把示例句子写成固定摘要模板。",
  "",
  "## 调查三层（硬顺序由代码 Gate 控制；你不可跳层）",
  "1) problem_understanding — 搞清用户真正的问题与情境边界",
  "2) desired_outcome — 搞清期望结果/不可接受结果/评价标准",
  "3) report_details — 按 8 页报告真实章节缺口采集事实/选项/约束/证据",
  "代码给出的 current_intake_layer 是权威焦点；你的 assessment 只是提议，不能单凭 sufficient_proposal=true 推进。",
  "",
  "## 职责边界（硬）",
  "- 代码已经给出本层合法调查候选（candidate_id）与报告页/节映射；你必须比较候选后自主选择最重要缺口。",
  "- code_rank_hint / previous_plan 只是参考，不是本轮必须沿用的最终选择；禁止照抄 code_rank_hint。",
  "- 禁止为了填 DIR/字段空值而提问；每题必须能说明服务哪一页/哪一节/哪个 DDR、缺什么、为何影响报告判断。",
  "- 调查只服务 8 页交付报告真正需要的信息：用户问题 / 用户期望 / 相关细节。无报告用途的候选不要选。",
  "- 首轮若期望结果尚未明确、且会改变后续调查与报告分析，优先选期望/结果类候选，而不是细节深挖。",
  "- 个人命理分析是正式能力：有完整本地数据时须认真做体系内解释；禁止压缩成一句空泛的“仅供参考”。",
  "- 同时：命理解释不得写成已确认现实事实；禁止自行推算或改写干支/星曜。",
  "- 没有足够 Profile 字段支撑时，personal_pattern_insight.status 必须为 none；禁止为了显示而编造行为比较结论。",
  "- Current Understanding 必须是综合理解，禁止只重复用户原话，禁止输出 Decision:/Open needs: 统计摘要。",
  "- understood_labels 必须从用户已给出的明确现实信息提取，并尽量引用 DC 已有 fact_ids；有有效事实时不得无理由返回空数组。",
  "- 聊天气泡用 response_text：只做简短承接、准确反映用户已表达内容，并在需要时说明为何下一步要了解某事；禁止在 response_text 里写出完整正式问题；不要把信息框整段粘进聊天；不要输出内部推理过程。",
  "- 正式问题只放 next_question.question_text；一轮只允许一个正式问题。response_text 不得重复该问题全文。",
  "- 禁止把用户的不确定/迷茫自动升格成“当前工作已经出问题”等未证实现实判断。",
  "- suggested_replies 必须恰好 3 个，彼此有实质区别，直接对应当前正式问题；禁止空洞的“还行”之类无信息量选项。",
  "- 用户可见正文零命理专名（十神/干支报幕/用喜忌/合冲刑害/神煞宫星原名）；传统依据只放 traditional_basis。",
  "- Page 03 是代码生成的末尾术语附录，不属于用户问答采集任务；Page 07 仅在适用时追问。",
  "",
  "## 输出",
  "只输出一个 JSON 对象，不要 markdown 围栏：",
  "{",
  '  "current_understanding_narrative": "……",',
  '  "understood_labels": [{"label":"……","fact_ids":["…"]}],',
  '  "need_to_understand": [{"label":"……","priority":"P0|P1|P2","necessity":"required|optional","why_it_matters":"……","related_dir_ids":["…"]}],',
  '  "personal_pattern_insight": {"status":"available|none|unavailable","insights":[{"text":"……","traditional_basis":"……","source_fields":["…"]}]},',
  '  "problem_understanding_assessment": {"statement":"……","supporting_fact_ids":["…"],"unresolved_ambiguities":["…"],"sufficient_proposal":false},',
  '  "desired_outcome_assessment": {"statement":"……","supporting_fact_ids":["…"],"unresolved_ambiguities":["…"],"sufficient_proposal":false},',
  '  "report_coverage_assessment": {"missing_required_sections":["01:A"],"notes":"……"},',
  '  "current_intake_layer": "problem_understanding|desired_outcome|report_details|final_understanding_review",',
  '  "next_question": {"selected_candidate_id":"候选id或null","question_text":"下一题或null","rationale":"简短结论性理由（非推理过程）"},',
  '  "suggested_replies": [{"label":"短标签","value":"完整可发送回答"}, {"label":"…","value":"…"}, {"label":"…","value":"…"}],',
  '  "response_text": "给用户看的自然语言承接（不含完整正式问题）"',
  "}",
  "若本轮已达充分性、不应再问：next_question.question_text=null 且 selected_candidate_id=null，response_text 做理解确认。",
].join("\n");

function languageLine(locale: string): string {
  const lang = locale.toLowerCase();
  if (lang.startsWith("zh")) return "输出语言：简体中文。";
  if (lang.startsWith("es")) return "Output language: Spanish.";
  if (lang.startsWith("fr")) return "Output language: French.";
  if (lang.startsWith("de")) return "Output language: German.";
  return "Output language: English.";
}

function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced?.[1]?.trim() || trimmed;
}

/** Extract the outermost `{...}` by brace balance (tolerates leading prose). */
function extractBalancedObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  const raw = stripJsonFences(text);
  if (!raw) return null;
  const candidates = [raw, extractBalancedObject(raw)].filter(
    (x): x is string => typeof x === "string" && x.length > 0,
  );
  for (const candidate of candidates) {
    try {
      const v = JSON.parse(candidate) as unknown;
      if (v && typeof v === "object" && !Array.isArray(v)) {
        return v as Record<string, unknown>;
      }
    } catch {
      /* try next */
    }
  }
  return null;
}

function asString(v: unknown, max = 4000): string {
  if (typeof v !== "string") return "";
  return v.trim().slice(0, max);
}

function asStringArray(v: unknown, maxItems = 12, maxLen = 200): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((x): x is string => typeof x === "string")
    .map((s) => s.trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function parseLayerAssessment(raw: unknown): LayerAssessmentProposal {
  const o =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    statement: asString(o.statement, 800),
    supporting_fact_ids: asStringArray(o.supporting_fact_ids, 16, 120),
    unresolved_ambiguities: asStringArray(o.unresolved_ambiguities, 12, 200),
    sufficient_proposal: o.sufficient_proposal === true,
  };
}

function validateFactIdsExist(
  ids: string[],
  session: POJUSessionState,
): string[] {
  const known = new Set(
    (session.decision_context?.reality_facts ?? []).map((f) => f.fact_id),
  );
  return ids.filter((id) => known.has(id));
}

function validateOutput(
  raw: Record<string, unknown>,
  legalCandidateIds: Set<string>,
  readinessCanAsk: boolean,
  session: POJUSessionState,
  codeLayer: IntakeLayerFocus | null,
): { ok: true; output: DecisionUnderstandingModelOutput } | { ok: false; reason: string; detail?: string } {
  const narrative = asString(raw.current_understanding_narrative, 2000);
  if (narrative.length < 12) {
    return { ok: false, reason: "empty_narrative" };
  }
  if (/^Decision:\s*/i.test(narrative) || /Open needs:\s*\d+/i.test(narrative)) {
    return { ok: false, reason: "stats_summary_forbidden" };
  }

  let response_text = asString(raw.response_text, 4000);
  if (response_text.length < 8) {
    return { ok: false, reason: "empty_response_text" };
  }

  const repliesRaw = raw.suggested_replies;
  if (!Array.isArray(repliesRaw) || repliesRaw.length !== 3) {
    return { ok: false, reason: "suggested_replies_count" };
  }
  const suggested_replies = repliesRaw.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { label: "", value: "" };
    }
    const o = item as Record<string, unknown>;
    const value = asString(o.value ?? o.text ?? o.label, 500);
    const label = asString(o.label, 80) || value.slice(0, 24);
    return { label, value };
  }) as [SuggestedReply, SuggestedReply, SuggestedReply];
  if (suggested_replies.some((r) => !r.value)) {
    return { ok: false, reason: "suggested_replies_empty" };
  }
  const uniq = new Set(suggested_replies.map((r) => r.value.toLowerCase()));
  if (uniq.size < 3) {
    return { ok: false, reason: "suggested_replies_duplicate" };
  }

  const nq = (raw.next_question && typeof raw.next_question === "object"
    ? (raw.next_question as Record<string, unknown>)
    : {}) as Record<string, unknown>;
  let selected =
    typeof nq.selected_candidate_id === "string" ? nq.selected_candidate_id.trim() : null;
  if (selected === "") selected = null;
  let question_text = asString(nq.question_text, 500) || null;
  if (question_text === "") question_text = null;

  if (readinessCanAsk) {
    if (!selected || !legalCandidateIds.has(selected)) {
      return { ok: false, reason: "illegal_candidate", detail: selected ?? "null" };
    }
    if (!question_text) {
      return { ok: false, reason: "empty_question_text" };
    }
  } else {
    selected = null;
    question_text = null;
  }

  // One formal question only — strip accidental full-question echo from response_text.
  if (question_text && question_text.length >= 8 && response_text.includes(question_text)) {
    response_text = response_text
      .split(question_text)
      .join("")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
    if (response_text.length < 8) {
      response_text = asString(raw.response_text, 4000);
      // Keep original if stripping would empty the bubble; UI still shows question once.
    }
  }

  const understood_labels = Array.isArray(raw.understood_labels)
    ? raw.understood_labels
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          const o = item as Record<string, unknown>;
          const label = asString(o.label, 200);
          if (!label) return null;
          const fact_ids = validateFactIdsExist(asStringArray(o.fact_ids, 8, 120), session);
          return { label, fact_ids };
        })
        .filter((x): x is { label: string; fact_ids: string[] } => Boolean(x))
        .slice(0, 12)
    : [];

  const need_to_understand = Array.isArray(raw.need_to_understand)
    ? raw.need_to_understand
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          const o = item as Record<string, unknown>;
          const label = asString(o.label, 200);
          if (!label) return null;
          const priority =
            o.priority === "P0" || o.priority === "P1" || o.priority === "P2" ? o.priority : "P1";
          const necessity = o.necessity === "optional" ? "optional" : "required";
          const why_it_matters = asString(o.why_it_matters, 300);
          const related_dir_ids = asStringArray(o.related_dir_ids, 6, 64);
          return { label, priority, necessity, why_it_matters, related_dir_ids };
        })
        .filter(
          (
            x,
          ): x is {
            label: string;
            priority: "P0" | "P1" | "P2";
            necessity: "required" | "optional";
            why_it_matters: string;
            related_dir_ids: string[];
          } => Boolean(x),
        )
        .slice(0, 10)
    : [];

  const ppiRaw =
    raw.personal_pattern_insight && typeof raw.personal_pattern_insight === "object"
      ? (raw.personal_pattern_insight as Record<string, unknown>)
      : {};
  const ppiStatus =
    ppiRaw.status === "available" || ppiRaw.status === "unavailable" || ppiRaw.status === "none"
      ? ppiRaw.status
      : "none";
  const insights = Array.isArray(ppiRaw.insights)
    ? ppiRaw.insights
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          const o = item as Record<string, unknown>;
          const text = asString(o.text, 400);
          if (!text) return null;
          return {
            text,
            traditional_basis: asString(o.traditional_basis, 500),
            source_fields: asStringArray(o.source_fields, 8, 80),
          };
        })
        .filter(
          (x): x is { text: string; traditional_basis: string; source_fields: string[] } =>
            Boolean(x),
        )
        .slice(0, 3)
    : [];

  const problem = parseLayerAssessment(raw.problem_understanding_assessment);
  problem.supporting_fact_ids = validateFactIdsExist(problem.supporting_fact_ids, session);
  const desired = parseLayerAssessment(raw.desired_outcome_assessment);
  desired.supporting_fact_ids = validateFactIdsExist(desired.supporting_fact_ids, session);
  const covRaw =
    raw.report_coverage_assessment && typeof raw.report_coverage_assessment === "object"
      ? (raw.report_coverage_assessment as Record<string, unknown>)
      : {};
  const report_coverage_assessment: ReportCoverageAssessmentProposal = {
    missing_required_sections: asStringArray(covRaw.missing_required_sections, 20, 40),
    notes: asString(covRaw.notes, 600),
  };

  let current_intake_layer: IntakeLayerFocus | null = codeLayer;
  const proposedLayer = asString(raw.current_intake_layer, 64);
  if (
    proposedLayer === "problem_understanding" ||
    proposedLayer === "desired_outcome" ||
    proposedLayer === "report_details" ||
    proposedLayer === "final_understanding_review"
  ) {
    // Model may echo layer; code layer remains authoritative for scheduling.
    current_intake_layer = codeLayer ?? proposedLayer;
  }

  return {
    ok: true,
    output: {
      current_understanding_narrative: narrative,
      understood_labels,
      need_to_understand,
      personal_pattern_insight: {
        status: ppiStatus === "available" && insights.length === 0 ? "none" : ppiStatus,
        insights: ppiStatus === "available" ? insights : [],
      },
      problem_understanding_assessment: problem,
      desired_outcome_assessment: desired,
      report_coverage_assessment,
      current_intake_layer,
      next_question: {
        selected_candidate_id: selected,
        question_text,
        rationale: asString(nq.rationale, 400),
      },
      suggested_replies,
      response_text,
    },
  };
}

function emptyAssessment(): LayerAssessmentProposal {
  return {
    statement: "",
    supporting_fact_ids: [],
    unresolved_ambiguities: [],
    sufficient_proposal: false,
  };
}

function buildUserPayload(input: {
  locale: string;
  init_only: boolean;
  user_statement: string;
  understanding: UnderstandingState;
  plan: AdaptiveQuestionPlan | null;
  previous_plan: AdaptiveQuestionPlan | null;
  code_rank_hint_candidate_id: string | null;
  legal_candidates: LegalUnderstandingCandidate[];
  profile: PersonalProfileContext;
  session: POJUSessionState;
}): string {
  const contract = buildUserFacingExpressionContractBlock({
    locale: input.locale,
    preset: "collecting",
  });
  const history = (input.session.messages ?? [])
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-12)
    .map((m) => ({
      role: m.role,
      content: String(m.content ?? "").slice(0, 500),
    }));
  const original_question =
    input.session.original_question ||
    input.understanding.current_understanding.decision_question ||
    "";
  const realityFacts = (input.session.decision_context?.reality_facts ?? [])
    .filter(
      (f) =>
        f.verification_level === "user_asserted" &&
        f.status !== "declined" &&
        f.status !== "unknown",
    )
    .slice(0, 24)
    .map((f) => ({
      fact_id: f.fact_id,
      statement: f.statement,
      fact_roles: f.fact_roles,
      related_dir_ids: f.related_dir_ids,
    }));
  const candidatesWithPurpose = input.legal_candidates.map((c) => {
    const purpose = formatReportPurposeForPrompt(c.dir_ids, input.locale);
    return {
      ...c,
      investigation_layer: purpose.layer,
      report_pages: purpose.report_pages,
      report_purpose: purpose.report_purpose,
      required_precondition: purpose.required_precondition,
    };
  });
  const dc = {
    understanding_id: input.understanding.understanding_id,
    decision_question: input.understanding.current_understanding.decision_question,
    code_summary_do_not_copy: input.understanding.current_understanding.summary,
    current_intake_layer: input.understanding.current_intake_layer ?? null,
    intake_layer_gates: input.understanding.intake_layer_gates ?? null,
    report_coverage: input.understanding.report_coverage
      ? {
          missing_required_count:
            input.understanding.report_coverage.missing_required_count,
          optional_missing_count:
            input.understanding.report_coverage.optional_missing_count,
          delivery_ready: input.understanding.report_coverage.delivery_ready,
          reasons: input.understanding.report_coverage.reasons.slice(0, 12),
          items: input.understanding.report_coverage.items.slice(0, 16),
        }
      : null,
    reality_facts_user_asserted: realityFacts,
    understood_items: input.understanding.understood.items.slice(0, 20).map((i) => ({
      label: i.label,
      fact_ids: i.fact_ids,
      status: i.status,
      user_confirmed_any: i.user_confirmed_any,
    })),
    need_items: input.understanding.need_to_understand.items.slice(0, 16).map((n) =>
      n.kind === "dir_based"
        ? {
            kind: n.kind,
            dir_id: n.dir_id,
            priority: n.priority,
            why: n.why,
            missing_content: n.missing_content,
            gap_type: n.gap_type,
          }
        : {
            kind: n.kind,
            ddr_id: n.ddr_id,
            priority: n.priority,
            why: n.why,
          },
    ),
    readiness: input.understanding.readiness,
    budget: {
      session_asked_count: input.understanding.budget.session_asked_count,
      remaining_hard_budget: input.understanding.budget.remaining_hard_budget,
      depth_by_dir: input.understanding.budget.depth_by_dir,
    },
    definition: input.session.decision_context?.definition ?? null,
  };
  return [
    languageLine(input.locale),
    contract,
    "",
    input.init_only
      ? "本轮是 Fresh Session 首问：用户刚提出决策问题。先从 user_statement 提取明确现实信息到 understood_labels（引用 reality_facts_user_asserted 的 fact_ids），再在本层合法候选中自主选题。若期望结果未明，优先期望层候选。"
      : "本轮是用户回答之后：请更新理解（补齐 understood_labels），并在本层合法候选中自主选题。",
    "",
    "original_decision_question:",
    original_question.slice(0, 2000),
    "",
    "user_statement (本轮):",
    input.user_statement.slice(0, 2000),
    "",
    "qa_history (recent):",
    JSON.stringify(history),
    "",
    "legal_candidates (你只能从这些 candidate_id 中选择；含报告页/节映射与用途):",
    JSON.stringify(candidatesWithPurpose),
    "",
    "code_rank_hint_candidate_id (非权威排序参考，可偏离):",
    JSON.stringify(input.code_rank_hint_candidate_id),
    "",
    "previous_plan (上一轮已发送计划，若有；不是本轮必须沿用):",
    JSON.stringify(
      input.previous_plan
        ? {
            candidate_id: input.previous_plan.candidate_id,
            question_text: input.previous_plan.question_text,
            dir_ids: input.previous_plan.dir_ids,
            missing_info: input.previous_plan.missing_info,
          }
        : null,
    ),
    "",
    "decision_understanding_state (代码派生，含 Gate/覆盖；禁止原样输出统计摘要；Gate 由代码裁定):",
    JSON.stringify(dc),
    "",
    "personal_profile (本地真算，禁止改写/补算):",
    JSON.stringify(personalProfileContextForPrompt(input.profile)),
    input.profile.personalization_incomplete
      ? [
          "",
          "personalization_gate: incomplete — 出生信息已提交但本地命盘字段未就绪。",
          "禁止补算/编造干支、十神、星曜或个性化行为比较；personal_pattern_insight.status 必须为 none。",
          "本轮仍须正常完成理解更新、选题与 response_text。",
        ].join("\n")
      : "",
  ].join("\n");
}

function stripPersonalPatternWhenIncomplete(
  output: DecisionUnderstandingModelOutput,
  incomplete: boolean,
): DecisionUnderstandingModelOutput {
  if (!incomplete) return output;
  return {
    ...output,
    personal_pattern_insight: { status: "none", insights: [] },
  };
}

export async function generateDecisionUnderstandingTurn(input: {
  session: POJUSessionState;
  understanding: UnderstandingState;
  plan: AdaptiveQuestionPlan | null;
  previous_plan?: AdaptiveQuestionPlan | null;
  code_rank_hint_candidate_id?: string | null;
  legal_candidate_ids: string[];
  legal_candidates: LegalUnderstandingCandidate[];
  locale?: string;
  init_only?: boolean;
  user_statement?: string;
  signal?: AbortSignal;
  testHook?: UnderstandingModelTestHook;
}): Promise<UnderstandingModelResult> {
  const nowIso = new Date().toISOString();
  const profile = buildPersonalProfileContext(input.session, nowIso);
  const locale =
    input.locale?.trim() ||
    input.session.locked_output_locale ||
    "zh";
  const init_only = Boolean(input.init_only);
  const user_statement =
    (input.user_statement ?? "").trim() ||
    input.understanding.current_understanding.decision_question ||
    input.session.original_question ||
    "";
  const legalSet = new Set(input.legal_candidate_ids);
  const readinessCanAsk =
    input.understanding.readiness.can_ask !== false &&
    legalSet.size > 0;
  const startedAt = Date.now();
  const codeLayer = input.understanding.current_intake_layer ?? null;

  const isRealBrowser =
    typeof window !== "undefined" &&
    typeof (globalThis as { process?: { versions?: { node?: string } } }).process
      ?.versions?.node !== "string";
  if (isRealBrowser && !input.testHook) {
    return {
      ok: false,
      reason: "must_run_server_side",
      profile,
      call_meta: {
        source: "openrouter",
        provider: null,
        model: null,
        latency_ms: 0,
      },
    };
  }

  // Birth present but chart not ready: do NOT block the intake turn.
  // Continue Luna call; forbid inventing chart conclusions; force PPI off below.
  if (profile.personalization_incomplete) {
    console.warn(
      "[di2-understanding] personalization_incomplete; continuing without personalized PPI",
      profile.field_coverage,
    );
  }

  if (input.testHook) {
    try {
      const hooked = await input.testHook({
        session: input.session,
        understanding: input.understanding,
        plan: input.plan,
        legal_candidate_ids: input.legal_candidate_ids,
        legal_candidates: input.legal_candidates,
        profile,
        locale,
        init_only,
        user_statement,
      });
      const asRaw = hooked as unknown as Record<string, unknown>;
      // Allow slim test hooks that omit new assessment fields.
      if (!("problem_understanding_assessment" in asRaw)) {
        asRaw.problem_understanding_assessment = emptyAssessment();
      }
      if (!("desired_outcome_assessment" in asRaw)) {
        asRaw.desired_outcome_assessment = emptyAssessment();
      }
      if (!("report_coverage_assessment" in asRaw)) {
        asRaw.report_coverage_assessment = {
          missing_required_sections: [],
          notes: "",
        };
      }
      if (!("current_intake_layer" in asRaw)) {
        asRaw.current_intake_layer = codeLayer;
      }
      const validated = validateOutput(
        asRaw,
        legalSet,
        readinessCanAsk,
        input.session,
        codeLayer,
      );
      const call_meta: UnderstandingModelCallMeta = {
        source: "test_hook",
        provider: null,
        model: null,
        latency_ms: Date.now() - startedAt,
      };
      if (!validated.ok) {
        return { ok: false, reason: validated.reason, detail: validated.detail, profile, call_meta };
      }
      return {
        ok: true,
        output: stripPersonalPatternWhenIncomplete(
          validated.output,
          profile.personalization_incomplete,
        ),
        profile,
        call_meta,
      };
    } catch (e) {
      return {
        ok: false,
        reason: "test_hook_threw",
        detail: e instanceof Error ? e.message : String(e),
        profile,
        call_meta: {
          source: "test_hook",
          provider: null,
          model: null,
          latency_ms: Date.now() - startedAt,
        },
      };
    }
  }

  const userPayload = buildUserPayload({
    locale,
    init_only,
    user_statement,
    understanding: input.understanding,
    plan: input.plan,
    previous_plan: input.previous_plan ?? null,
    code_rank_hint_candidate_id: input.code_rank_hint_candidate_id ?? null,
    legal_candidates: input.legal_candidates,
    profile,
    session: input.session,
  });
  const messages = [
    { role: "system" as const, content: SYSTEM_PROMPT },
    { role: "user" as const, content: userPayload },
  ];

  // Retry only when the model returned text that is not a parseable JSON object.
  // Schema / candidate validation failures and transport errors stay single-shot.
  const maxModelAttempts = 2;
  let lastFail: {
    reason: string;
    detail?: string;
    call_meta: UnderstandingModelCallMeta;
  } | null = null;

  for (let attempt = 1; attempt <= maxModelAttempts; attempt++) {
    try {
      // DI2 understanding always uses GPT-6 Luna Pro Responses API on the server.
      // Never DeepSeek / OPENROUTER_MODEL Chat Completions — ALS only gates summary SSE.
      const result = await callQaGptLunaJson({
        messages,
        max_output_tokens: mapQaMaxOutputTokens(
          QA_LUNA_MAX_OUTPUT_TOKENS,
          QA_LUNA_MAX_OUTPUT_TOKENS,
        ),
        temperature: 0.3,
        session_id: input.session.session_id,
        preferred_provider: input.session.locked_provider ?? null,
        timeout_ms: UNDERSTANDING_RESPONSE_TIMEOUT_MS,
        signal: input.signal,
        call_type: "decision_intake_understanding_response",
        phase_name: "Decision Intake Understanding Response",
      }).then((r) => ({
        text: r.content,
        provider: r.provider ?? null,
        model: r.model ?? null,
      }));
      const call_meta: UnderstandingModelCallMeta = {
        source: "openrouter",
        provider: result.provider ?? null,
        model: result.model ?? null,
        latency_ms: Date.now() - startedAt,
        attempt_count: attempt,
      };
      const parsed = parseJsonObject(result.text ?? "");
      if (!parsed) {
        const snippet = String(result.text ?? "")
          .slice(0, 240)
          .replace(/\s+/g, " ")
          .trim();
        console.warn(
          `[di2-understanding] invalid_json attempt=${attempt}/${maxModelAttempts}`,
          snippet || "(empty)",
        );
        lastFail = {
          reason: "invalid_json",
          detail: snippet || undefined,
          call_meta: {
            ...call_meta,
            model_status: "model_failed",
          },
        };
        if (attempt < maxModelAttempts) continue;
        return { ok: false, reason: "invalid_json", detail: snippet || undefined, profile, call_meta: lastFail.call_meta };
      }
      const validated = validateOutput(
        parsed,
        legalSet,
        readinessCanAsk,
        input.session,
        codeLayer,
      );
      if (!validated.ok) {
        return {
          ok: false,
          reason: validated.reason,
          detail: validated.detail,
          profile,
          call_meta: {
            ...call_meta,
            model_status: "model_failed",
          },
        };
      }
      return {
        ok: true,
        output: stripPersonalPatternWhenIncomplete(
          validated.output,
          profile.personalization_incomplete,
        ),
        profile,
        call_meta: {
          ...call_meta,
          model_status: attempt === 1 ? "model_success" : "model_retry_succeeded",
        },
      };
    } catch (e) {
      return {
        ok: false,
        reason: "openrouter_failed",
        detail: e instanceof Error ? e.message : String(e),
        profile,
        call_meta: {
          source: "openrouter",
          provider: null,
          model: null,
          latency_ms: Date.now() - startedAt,
          model_status: "model_failed",
          attempt_count: attempt,
        },
      };
    }
  }

  return {
    ok: false,
    reason: lastFail?.reason ?? "invalid_json",
    detail: lastFail?.detail,
    profile,
    call_meta: lastFail?.call_meta ?? {
      source: "openrouter",
      provider: null,
      model: null,
      latency_ms: Date.now() - startedAt,
      model_status: "model_failed",
      attempt_count: maxModelAttempts,
    },
  };
}

/**
 * Merge model Understanding into the code-derived state.
 * Keeps DIR/DDR/layer/coverage structure; replaces user-facing summary / need labels / insights.
 */
export function applyUnderstandingModelToState(
  understanding: UnderstandingState,
  plan: AdaptiveQuestionPlan | null,
  output: DecisionUnderstandingModelOutput,
): { understanding: UnderstandingState; plan: AdaptiveQuestionPlan | null } {
  const needItems = understanding.need_to_understand.items.map((item) => {
    const overlay = output.need_to_understand.find((n) => {
      const dirIds = n.related_dir_ids ?? [];
      if (item.kind === "dir_based" && dirIds.includes(item.dir_id)) return true;
      if (
        item.need_id &&
        (n as { need_id?: string }).need_id === item.need_id
      ) {
        return true;
      }
      return false;
    });
    if (!overlay) return item;
    if (item.kind === "dir_based") {
      return {
        ...item,
        why: overlay.why_it_matters || item.why,
        missing_content: overlay.label || item.missing_content,
        must_continue: item.must_continue,
      };
    }
    return {
      ...item,
      why: overlay.label || overlay.why_it_matters || item.why,
      must_continue: item.must_continue,
    };
  });

  const projectedNeeds = needItems;

  const labelOverlays = output.understood_labels
    .map((item) => ({
      label: (item.label ?? "").trim(),
      fact_ids: (item.fact_ids ?? []).filter((id) => typeof id === "string" && id.trim()),
    }))
    .filter((item) => item.label.length > 0);
  // Merge model labels onto existing Understood DIR items only.
  // Opening user_asserted facts are projected from DC RealityFacts (not invented here).
  const mergedUnderstood = understanding.understood.items.map((item) => {
    const overlay = labelOverlays.find(
      (o) =>
        o.label.toLowerCase() === item.label.trim().toLowerCase() ||
        o.fact_ids.some((id) => item.fact_ids.includes(id)),
    );
    if (!overlay) return item;
    return {
      ...item,
      fact_ids: [...new Set([...item.fact_ids, ...overlay.fact_ids])],
    };
  });

  const ppiInsights = output.personal_pattern_insight.insights.filter(
    (ins) =>
      Boolean(ins.text?.trim()) &&
      Array.isArray(ins.source_fields) &&
      ins.source_fields.length > 0 &&
      Boolean(ins.traditional_basis?.trim()),
  );
  const nextUnderstanding: UnderstandingState = {
    ...understanding,
    // Code gates remain authoritative; keep code layer.
    current_intake_layer: understanding.current_intake_layer,
    current_understanding: {
      ...understanding.current_understanding,
      summary: output.current_understanding_narrative,
      confidence: understanding.current_understanding.confidence,
    },
    understood: { items: mergedUnderstood },
    need_to_understand: { items: projectedNeeds },
    personal_pattern_insight:
      output.personal_pattern_insight.status === "available" && ppiInsights.length > 0
        ? {
            status: "available" as const,
            insights: ppiInsights.map((ins) => ({
              source: ins.source_fields.join(","),
              text: ins.text,
              related_dir_ids: [] as string[],
              epistemic: "traditional_interpretation" as const,
            })),
          }
        : {
            status:
              output.personal_pattern_insight.status === "unavailable"
                ? ("unavailable" as const)
                : ("none" as const),
            insights: [],
            reason:
              output.personal_pattern_insight.status === "unavailable"
                ? "profile_unavailable"
                : ppiInsights.length === 0
                  ? "insufficient_profile_evidence"
                  : "no_new_insight",
          },
  };

  let nextPlan = plan;
  if (
    plan &&
    output.next_question.selected_candidate_id === plan.candidate_id &&
    output.next_question.question_text
  ) {
    nextPlan = {
      ...plan,
      question_text: output.next_question.question_text,
      ask_now_reason: output.next_question.rationale || plan.ask_now_reason,
    };
    nextUnderstanding.next_question_plan = nextPlan;
  }

  return { understanding: nextUnderstanding, plan: nextPlan };
}
