/**
 * Understanding user-payload assembly — full context integrity.
 *
 * Product rule: prefer complete accurate continuous context over token savings.
 * Decision Understanding State and Decision Context are passed losslessly
 * (JSON clone of the full objects) — no hand-projected field subsets.
 */

import { buildUserFacingExpressionContractBlock } from "@/lib/llm/prompts/user-facing-expression-contract";
import {
  personalProfileContextForPrompt,
  type PersonalProfileContext,
} from "@/lib/poju/decision-intake/personal-profile-context";
import { formatReportPurposeForPrompt } from "@/lib/poju/decision-intake/investigation-report-map";
import type {
  AdaptiveQuestionPlan,
  UnderstandingState,
} from "@/lib/poju/decision-intake/types";
import type { POJUSessionState } from "@/lib/poju/types";

/** Minimal legal-candidate shape for payload assembly (avoid circular imports). */
export type UnderstandingPayloadCandidate = {
  candidate_id: string;
  dir_ids: string[];
  ddr_ids?: string[];
  direction_id?: string;
  missing_info: string;
  decision_value: string;
  expected_info: string;
  template_question?: string;
  [key: string]: unknown;
};

/**
 * Application soft ceiling for local char/4 estimate (user payload + optional
 * system prompts). Not the vendor context window; refuse silent truncation.
 */
export const UNDERSTANDING_CONTEXT_WINDOW_TOKEN_SOFT_LIMIT = 180_000;

export type UnderstandingHistoryTurn = {
  role: "user" | "assistant";
  content: string;
  timestamp: string | null;
  client_id: string | null;
};

export type UnderstandingInputPartStats = {
  part: string;
  chars: number;
  bytes: number;
  record_count: number | null;
  estimated_tokens: number;
};

export type UnderstandingInputAudit = {
  parts: UnderstandingInputPartStats[];
  total_chars: number;
  total_bytes: number;
  estimated_tokens: number;
  /** User-payload-only estimate (excludes system prompts). */
  user_payload_estimated_tokens: number;
  history_message_count: number;
  reality_fact_count: number;
  understood_item_count: number;
  need_item_count: number;
  legal_candidate_count: number;
  context_window_exceeded: boolean;
  context_window_soft_limit_tokens: number;
};

export type UnderstandingUserPayloadBuild = {
  text: string;
  audit: UnderstandingInputAudit;
  history: UnderstandingHistoryTurn[];
  /** Structured sections for tests (no privacy logging of full text). */
  section_keys: string[];
  /** Lossless UnderstandingState clone that entered the payload. */
  understanding_state: UnderstandingState;
  /** Lossless DecisionContext clone (or null). */
  decision_context: POJUSessionState["decision_context"] | null;
};

function utf8Bytes(s: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(s).length;
  }
  return s.length;
}

/** Rough tokenizer stand-in — never treat as vendor input_tokens. */
export function estimateTokensFromChars(chars: number): number {
  if (chars <= 0) return 0;
  return Math.ceil(chars / 4);
}

/** Deep JSON clone — preserves all enumerable JSON-serializable fields. */
export function losslessJsonClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function partStat(
  part: string,
  text: string,
  record_count: number | null = null,
): UnderstandingInputPartStats {
  const chars = text.length;
  return {
    part,
    chars,
    bytes: utf8Bytes(text),
    record_count,
    estimated_tokens: estimateTokensFromChars(chars),
  };
}

function languageLine(locale: string): string {
  const lang = locale.toLowerCase();
  if (lang.startsWith("zh")) return "输出语言：简体中文。";
  if (lang.startsWith("es")) return "Output language: Spanish.";
  if (lang.startsWith("fr")) return "Output language: French.";
  if (lang.startsWith("de")) return "Output language: German.";
  return "Output language: English.";
}

/**
 * Full chronological user/assistant history for Understanding.
 * No message-count cap; no per-message character cap; original order preserved.
 * Rejected jailbreak/spam turns stay filtered (security), not ordinary truncation.
 */
export function assembleFullSessionHistory(
  session: POJUSessionState,
): UnderstandingHistoryTurn[] {
  return (session.messages ?? [])
    .filter((m) => m.role === "user" || m.role === "assistant")
    .filter((m) => !m.is_rejected)
    .map((m) => ({
      role: m.role as "user" | "assistant",
      content: String(m.content ?? ""),
      timestamp: typeof m.timestamp === "string" ? m.timestamp : null,
      client_id: typeof m.client_id === "string" ? m.client_id : null,
    }));
}

/**
 * Build the Understanding user message with full Session / DC / Understanding /
 * Blueprint / candidates / personal profile — no array or history truncation.
 * UnderstandingState + DecisionContext are full-object JSON clones.
 */
export function buildUnderstandingUserPayload(input: {
  locale: string;
  init_only: boolean;
  user_statement: string;
  understanding: UnderstandingState;
  plan: AdaptiveQuestionPlan | null;
  previous_plan: AdaptiveQuestionPlan | null;
  code_rank_hint_candidate_id: string | null;
  legal_candidates: UnderstandingPayloadCandidate[];
  profile: PersonalProfileContext;
  session: POJUSessionState;
  /**
   * Optional system prompt texts (Persona + task) for soft-limit estimation only.
   * Not written into the user payload body.
   */
  system_prompt_parts?: Array<{ key: string; text: string }>;
  /** Override soft ceiling (tests). */
  context_window_soft_limit_tokens?: number;
}): UnderstandingUserPayloadBuild {
  const softLimit =
    typeof input.context_window_soft_limit_tokens === "number" &&
    Number.isFinite(input.context_window_soft_limit_tokens) &&
    input.context_window_soft_limit_tokens > 0
      ? input.context_window_soft_limit_tokens
      : UNDERSTANDING_CONTEXT_WINDOW_TOKEN_SOFT_LIMIT;

  const contract = buildUserFacingExpressionContractBlock({
    locale: input.locale,
    preset: "collecting",
  });
  const history = assembleFullSessionHistory(input.session);
  const original_question =
    input.session.original_question ||
    input.understanding.current_understanding.decision_question ||
    "";

  // Lossless: full objects, not hand-picked field projections.
  const decision_understanding_state = losslessJsonClone(input.understanding);
  const decision_context = input.session.decision_context
    ? losslessJsonClone(input.session.decision_context)
    : null;
  const blueprint = input.session.decision_blueprint
    ? losslessJsonClone(input.session.decision_blueprint)
    : null;
  const previousPlanJson = input.previous_plan
    ? losslessJsonClone(input.previous_plan)
    : null;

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

  const profileForPrompt = personalProfileContextForPrompt(input.profile, {
    decision_question: original_question,
    locale: input.locale,
  });

  const turnNote = input.init_only
    ? "本轮是 Fresh Session 首问：用户刚提出决策问题。先从 user_statement 提取明确现实信息到 understood_labels（引用 reality_facts 的 fact_ids，并区分 status / verification_level），再在本层合法候选中自主选题。若期望结果未明，优先期望层候选。"
    : "本轮是用户回答之后：请更新理解（补齐 understood_labels），并在本层合法候选中自主选题。";

  const sections: Array<{ key: string; body: string; records: number | null }> = [
    { key: "language", body: languageLine(input.locale), records: null },
    { key: "expression_contract", body: contract, records: null },
    { key: "turn_note", body: turnNote, records: null },
    {
      key: "original_decision_question",
      body: `original_decision_question:\n${original_question}`,
      records: original_question ? 1 : 0,
    },
    {
      key: "user_statement",
      body: `user_statement (本轮 · 完整原文):\n${input.user_statement}`,
      records: 1,
    },
    {
      key: "qa_history",
      body: `qa_history (session 完整时间序 · 无条数/字符截断):\n${JSON.stringify(history)}`,
      records: history.length,
    },
    {
      key: "legal_candidates",
      body: `legal_candidates (全部合法候选；只能从这些 candidate_id 中选择):\n${JSON.stringify(candidatesWithPurpose)}`,
      records: candidatesWithPurpose.length,
    },
    {
      key: "code_rank_hint",
      body: `code_rank_hint_candidate_id (非权威排序参考，可偏离):\n${JSON.stringify(input.code_rank_hint_candidate_id)}`,
      records: null,
    },
    {
      key: "previous_plan",
      body: `previous_plan (上一轮已发送计划，若有；不是本轮必须沿用 · 完整对象):\n${JSON.stringify(previousPlanJson)}`,
      records: previousPlanJson ? 1 : 0,
    },
    {
      key: "decision_blueprint",
      body: `decision_blueprint (代码权威 · 只读 · 完整对象):\n${JSON.stringify(blueprint)}`,
      records: blueprint ? 1 : 0,
    },
    {
      key: "decision_context",
      body: `decision_context (代码权威 · 只读 · 完整对象无损):\n${JSON.stringify(decision_context)}`,
      records: decision_context?.reality_facts?.length ?? 0,
    },
    {
      key: "decision_understanding_state",
      body: `decision_understanding_state (代码权威 · 只读 · 完整 UnderstandingState 无损；禁止原样输出统计摘要；Gate 由代码裁定):\n${JSON.stringify(decision_understanding_state)}`,
      records:
        decision_understanding_state.understood.items.length +
        decision_understanding_state.need_to_understand.items.length,
    },
    {
      key: "personal_profile",
      body: `personal_profile (问答精简 · 本地真算筛选特征 · 禁止完整命盘/术语表/补算):\n${JSON.stringify(profileForPrompt)}`,
      records:
        Array.isArray((profileForPrompt as { relevant_traits?: unknown[] }).relevant_traits)
          ? (profileForPrompt as { relevant_traits: unknown[] }).relevant_traits.length
          : 0,
    },
  ];

  if (input.profile.personalization_incomplete) {
    sections.push({
      key: "personalization_gate",
      body: [
        "personalization_gate: incomplete — 出生信息已提交但本地命盘字段未就绪。",
        "禁止补算/编造干支、十神、星曜或个性化行为比较；personal_pattern_insight.status 必须为 none。",
        "本轮仍须正常完成理解更新、选题与 response_text。",
      ].join("\n"),
      records: null,
    });
  }

  const text = sections.map((s) => s.body).filter(Boolean).join("\n\n");
  const userParts = sections.map((s) => partStat(s.key, s.body, s.records));
  const systemParts = (input.system_prompt_parts ?? []).map((p) =>
    partStat(`system:${p.key}`, p.text, null),
  );
  const parts = [...systemParts, ...userParts];
  const user_payload_chars = userParts.reduce((a, p) => a + p.chars, 0);
  const total_chars = parts.reduce((a, p) => a + p.chars, 0);
  const total_bytes = parts.reduce((a, p) => a + p.bytes, 0);
  const user_payload_estimated_tokens = estimateTokensFromChars(user_payload_chars);
  const estimated_tokens = estimateTokensFromChars(total_chars);

  const audit: UnderstandingInputAudit = {
    parts,
    total_chars,
    total_bytes,
    estimated_tokens,
    user_payload_estimated_tokens,
    history_message_count: history.length,
    reality_fact_count: decision_context?.reality_facts?.length ?? 0,
    understood_item_count: decision_understanding_state.understood.items.length,
    need_item_count: decision_understanding_state.need_to_understand.items.length,
    legal_candidate_count: candidatesWithPurpose.length,
    context_window_exceeded: estimated_tokens > softLimit,
    context_window_soft_limit_tokens: softLimit,
  };

  return {
    text,
    audit,
    history,
    section_keys: sections.map((s) => s.key),
    understanding_state: decision_understanding_state,
    decision_context,
  };
}

/**
 * Log input-part audit without dumping prompts or user PII bodies.
 */
export function logUnderstandingInputAudit(input: {
  session_id: string;
  audit: UnderstandingInputAudit;
  provider_usage?: {
    input_tokens?: number | null;
    cached_tokens?: number | null;
    output_tokens?: number | null;
    reasoning_tokens?: number | null;
    generation_id?: string | null;
  } | null;
}): void {
  console.info(
    JSON.stringify({
      event: "di2_understanding_input_audit",
      session_id: input.session_id,
      estimated_tokens: input.audit.estimated_tokens,
      user_payload_estimated_tokens: input.audit.user_payload_estimated_tokens,
      total_chars: input.audit.total_chars,
      history_message_count: input.audit.history_message_count,
      reality_fact_count: input.audit.reality_fact_count,
      understood_item_count: input.audit.understood_item_count,
      need_item_count: input.audit.need_item_count,
      legal_candidate_count: input.audit.legal_candidate_count,
      context_window_exceeded: input.audit.context_window_exceeded,
      context_window_soft_limit_tokens: input.audit.context_window_soft_limit_tokens,
      parts: input.audit.parts.map((p) => ({
        part: p.part,
        chars: p.chars,
        bytes: p.bytes,
        record_count: p.record_count,
        estimated_tokens: p.estimated_tokens,
      })),
      provider_usage: input.provider_usage ?? null,
      note: "estimated_tokens is a local char/4 stand-in (user+system when provided); not vendor itemization",
    }),
  );
}
