/**
 * Understanding user-payload assembly — full context integrity.
 *
 * Product rule: prefer complete accurate continuous context over token savings.
 * Do not silently truncate history or Understanding/DC arrays.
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

/** Soft detect-only ceiling (chars≈tokens*4). Not a truncation budget. */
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

function mapRealityFacts(session: POJUSessionState) {
  return (session.decision_context?.reality_facts ?? []).map((f) => ({
    fact_id: f.fact_id,
    statement: f.statement,
    status: f.status,
    verification_level: f.verification_level,
    fact_roles: f.fact_roles ?? [],
    related_dir_ids: f.related_dir_ids ?? [],
    user_confirmed: f.user_confirmed,
    source_stage: f.source_stage,
    source_turn_id: f.source_turn_id,
    corrects_fact_ids: f.corrects_fact_ids ?? [],
    updated_at: f.updated_at ?? null,
  }));
}

function mapConstraints(session: POJUSessionState) {
  return (session.decision_context?.constraints ?? []).map((c) => ({
    constraint_id: c.constraint_id,
    statement: c.statement,
    category: c.category,
    status: c.status,
    verification_level: c.verification_level,
    rigidity: c.rigidity,
    user_confirmed: c.user_confirmed,
    related_dir_ids: c.related_dir_ids ?? [],
    source_stage: c.source_stage,
    source_turn_id: c.source_turn_id,
    updated_at: c.updated_at ?? null,
  }));
}

function mapHypotheses(session: POJUSessionState) {
  return (session.decision_context?.hypotheses ?? []).map((h) => ({
    ...h,
  }));
}

function mapConflicts(session: POJUSessionState) {
  return (session.decision_context?.conflicts ?? []).map((c) => ({
    ...c,
  }));
}

function mapDirs(session: POJUSessionState) {
  return (session.decision_context?.dirs ?? []).map((d) => ({ ...d }));
}

function mapUnderstoodItems(understanding: UnderstandingState) {
  return understanding.understood.items.map((i) => ({
    dir_id: i.dir_id,
    label: i.label,
    fact_ids: i.fact_ids,
    status: i.status,
    user_confirmed_any: i.user_confirmed_any,
  }));
}

function mapNeedItems(understanding: UnderstandingState) {
  return understanding.need_to_understand.items.map((n) =>
    n.kind === "dir_based"
      ? {
          kind: n.kind,
          dir_id: n.dir_id,
          ddr_ids: n.ddr_ids,
          direction_id: n.direction_id,
          priority: n.priority,
          why: n.why,
          missing_content: n.missing_content,
          gap_type: n.gap_type,
          may_affect_p5_ranking: n.may_affect_p5_ranking,
          must_continue: n.must_continue,
          need_id: n.need_id,
          necessity: n.necessity,
          report_unit_ids: n.report_unit_ids,
          source_kind: n.source_kind,
        }
      : {
          kind: n.kind,
          ddr_id: n.ddr_id,
          source_code: n.source_code,
          source_state: n.source_state,
          priority: n.priority,
          why: n.why,
          may_affect_p5_ranking: n.may_affect_p5_ranking,
          gap_type: n.gap_type,
          user_askable: n.user_askable,
          must_continue: n.must_continue,
          need_id: n.need_id,
          necessity: n.necessity,
          report_unit_ids: n.report_unit_ids,
          source_kind: n.source_kind,
        },
  );
}

/**
 * Build the Understanding user message with full Session / DC / Understanding /
 * Blueprint / candidates / personal profile — no array or history truncation.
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
}): UnderstandingUserPayloadBuild {
  const contract = buildUserFacingExpressionContractBlock({
    locale: input.locale,
    preset: "collecting",
  });
  const history = assembleFullSessionHistory(input.session);
  const original_question =
    input.session.original_question ||
    input.understanding.current_understanding.decision_question ||
    "";
  const realityFacts = mapRealityFacts(input.session);
  const constraints = mapConstraints(input.session);
  const hypotheses = mapHypotheses(input.session);
  const conflicts = mapConflicts(input.session);
  const dirs = mapDirs(input.session);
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

  const blueprint = input.session.decision_blueprint
    ? { ...input.session.decision_blueprint }
    : null;

  const reportCoverage = input.understanding.report_coverage
    ? {
        missing_required_count:
          input.understanding.report_coverage.missing_required_count,
        optional_missing_count:
          input.understanding.report_coverage.optional_missing_count,
        delivery_ready: input.understanding.report_coverage.delivery_ready,
        reasons: [...input.understanding.report_coverage.reasons],
        items: input.understanding.report_coverage.items.map((it) => ({ ...it })),
      }
    : null;

  const understood_items = mapUnderstoodItems(input.understanding);
  const need_items = mapNeedItems(input.understanding);

  const decision_understanding_state = {
    understanding_id: input.understanding.understanding_id,
    decision_question: input.understanding.current_understanding.decision_question,
    current_understanding_briefs: {
      confirmed_briefs: input.understanding.current_understanding.confirmed_briefs,
      unconfirmed_briefs:
        input.understanding.current_understanding.unconfirmed_briefs,
      analysis_briefs: input.understanding.current_understanding.analysis_briefs,
      conflict_briefs: input.understanding.current_understanding.conflict_briefs,
      confidence: input.understanding.current_understanding.confidence,
    },
    code_summary_do_not_copy: input.understanding.current_understanding.summary,
    current_intake_layer: input.understanding.current_intake_layer ?? null,
    intake_layer_gates: input.understanding.intake_layer_gates ?? null,
    report_coverage: reportCoverage,
    readiness: input.understanding.readiness,
    budget: {
      session_asked_count: input.understanding.budget.session_asked_count,
      remaining_hard_budget: input.understanding.budget.remaining_hard_budget,
      depth_by_dir: input.understanding.budget.depth_by_dir,
    },
    personal_pattern_insight: input.understanding.personal_pattern_insight ?? null,
    last_sent_question: input.understanding.last_sent_question ?? null,
    understood_items,
    need_items,
  };

  const decision_context = {
    context_id: input.session.decision_context?.context_id ?? null,
    version: input.session.decision_context?.version ?? null,
    status: input.session.decision_context?.status ?? null,
    definition: input.session.decision_context?.definition ?? null,
    reality_facts: realityFacts,
    constraints,
    hypotheses,
    conflicts,
    dirs,
    information_boundaries:
      input.session.decision_context?.information_boundaries ?? [],
    delivery_mode: input.session.decision_context?.delivery_mode ?? null,
    explicit_na_evidence:
      input.session.decision_context?.explicit_na_evidence ?? [],
    explicit_na_classifications:
      input.session.decision_context?.explicit_na_classifications ?? [],
  };

  const profileForPrompt = personalProfileContextForPrompt(input.profile);
  const previousPlanJson = input.previous_plan
    ? {
        candidate_id: input.previous_plan.candidate_id,
        question_text: input.previous_plan.question_text,
        dir_ids: input.previous_plan.dir_ids,
        missing_info: input.previous_plan.missing_info,
        expected_info: input.previous_plan.expected_info,
        decision_value: input.previous_plan.decision_value,
      }
    : null;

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
      body: `previous_plan (上一轮已发送计划，若有；不是本轮必须沿用):\n${JSON.stringify(previousPlanJson)}`,
      records: null,
    },
    {
      key: "decision_blueprint",
      body: `decision_blueprint (代码权威 · 只读):\n${JSON.stringify(blueprint)}`,
      records: blueprint ? 1 : 0,
    },
    {
      key: "decision_context",
      body: `decision_context (完整 RealityFacts/Constraints/Hypotheses/Conflicts/DIR · 只读):\n${JSON.stringify(decision_context)}`,
      records: realityFacts.length,
    },
    {
      key: "decision_understanding_state",
      body: `decision_understanding_state (完整 Understanding · Gate/覆盖/预算；禁止原样输出统计摘要；Gate 由代码裁定):\n${JSON.stringify(decision_understanding_state)}`,
      records: understood_items.length + need_items.length,
    },
    {
      key: "personal_profile",
      body: `personal_profile (本地真算权威 · 禁止改写/补算):\n${JSON.stringify(profileForPrompt)}`,
      records: input.profile.personalization_incomplete ? 0 : 1,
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
  const parts = sections.map((s) => partStat(s.key, s.body, s.records));
  const total_chars = parts.reduce((a, p) => a + p.chars, 0);
  const total_bytes = parts.reduce((a, p) => a + p.bytes, 0);
  const estimated_tokens = estimateTokensFromChars(total_chars);
  const audit: UnderstandingInputAudit = {
    parts,
    total_chars,
    total_bytes,
    estimated_tokens,
    history_message_count: history.length,
    reality_fact_count: realityFacts.length,
    understood_item_count: understood_items.length,
    need_item_count: need_items.length,
    legal_candidate_count: candidatesWithPurpose.length,
    context_window_exceeded:
      estimated_tokens > UNDERSTANDING_CONTEXT_WINDOW_TOKEN_SOFT_LIMIT,
    context_window_soft_limit_tokens: UNDERSTANDING_CONTEXT_WINDOW_TOKEN_SOFT_LIMIT,
  };

  return {
    text,
    audit,
    history,
    section_keys: sections.map((s) => s.key),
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
      total_chars: input.audit.total_chars,
      history_message_count: input.audit.history_message_count,
      reality_fact_count: input.audit.reality_fact_count,
      understood_item_count: input.audit.understood_item_count,
      need_item_count: input.audit.need_item_count,
      legal_candidate_count: input.audit.legal_candidate_count,
      context_window_exceeded: input.audit.context_window_exceeded,
      parts: input.audit.parts.map((p) => ({
        part: p.part,
        chars: p.chars,
        bytes: p.bytes,
        record_count: p.record_count,
        estimated_tokens: p.estimated_tokens,
      })),
      provider_usage: input.provider_usage ?? null,
      note: "estimated_tokens is a local char/4 stand-in; not vendor itemization",
    }),
  );
}
