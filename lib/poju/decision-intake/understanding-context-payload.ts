/**
 * Understanding user-payload assembly — projected context (I1–I6).
 *
 * Serializes projectUnderstandingUserContext output (full chart, DC, Blueprint,
 * UnderstandingState, history). Expression contract lives in Developer prompt,
 * not USER. No code_rank_hint / previous_plan dumps.
 */

import type { PersonalProfileContext } from "@/lib/poju/decision-intake/personal-profile-context";
import type { UnderstandingState } from "@/lib/poju/decision-intake/types";
import type { POJUSessionState } from "@/lib/poju/types";
import {
  projectUnderstandingUserContext,
  type ProjectedUnderstandingUserContext,
} from "./understanding-user-context-projector";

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
  intake_layer?: string | null;
  report_section_ids?: string[];
  evidence_requirements?: string;
  why_it_matters?: string;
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
  /** Slim UnderstandingState projection that entered the payload. */
  understanding_state: UnderstandingState;
  /** Raw DecisionContext reference (session authority; projection is in text). */
  decision_context: POJUSessionState["decision_context"] | null;
  /** Structured projector output for tests. */
  projected: ProjectedUnderstandingUserContext;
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

function omitEmpty<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined) continue;
    // Keep empty arrays (e.g. relevant_traits: []) — omit only nullish blocks.
    if (typeof v === "object" && !Array.isArray(v)) {
      const nested = omitEmpty(v as Record<string, unknown>);
      if (Object.keys(nested).length === 0) continue;
      out[k] = nested;
      continue;
    }
    out[k] = v;
  }
  return out;
}

/**
 * Full chronological user/assistant history for Understanding.
 * Prefer projectConversationHistory for model USER (ID dedupe).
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
 * Build the Understanding user message from the deterministic projector.
 */
export function buildUnderstandingUserPayload(input: {
  locale: string;
  init_only: boolean;
  user_statement: string;
  understanding: UnderstandingState;
  legal_candidates: UnderstandingPayloadCandidate[];
  profile: PersonalProfileContext;
  session: POJUSessionState;
  /** Must equal readinessCanAsk in generateDecisionUnderstandingTurn (I1). */
  readiness_can_ask: boolean;
  /** AdaptiveTurnInput.source_turn_id (I4). */
  source_turn_id?: string | null;
  /**
   * Optional system prompt texts for soft-limit estimation only.
   * Not written into the user payload body.
   */
  system_prompt_parts?: Array<{ key: string; text: string }>;
  /** Override soft ceiling (tests). */
  context_window_soft_limit_tokens?: number;
  /** H5-R5-R3: Primary USER omits legal_candidates pool entirely. */
  omit_legal_candidates_for_primary?: boolean;
}): UnderstandingUserPayloadBuild {
  const softLimit =
    typeof input.context_window_soft_limit_tokens === "number" &&
    Number.isFinite(input.context_window_soft_limit_tokens) &&
    input.context_window_soft_limit_tokens > 0
      ? input.context_window_soft_limit_tokens
      : UNDERSTANDING_CONTEXT_WINDOW_TOKEN_SOFT_LIMIT;

  const forPrimary = input.omit_legal_candidates_for_primary === true;
  const projected = projectUnderstandingUserContext({
    locale: input.locale,
    init_only: input.init_only,
    user_statement: input.user_statement,
    understanding: input.understanding,
    legal_candidates: input.legal_candidates,
    profile: input.profile,
    session: input.session,
    readiness_can_ask: input.readiness_can_ask,
    current_user_message_id: input.source_turn_id ?? null,
    omit_legal_candidates_for_primary: forPrimary,
  });

  // Full authoritative bodies — do not strip chart / DC / US fields for token savings.
  // Ordinary Primary: omit legal_candidates + bind flag (H5-R5-R3).
  const userObject: Record<string, unknown> = {
    language: projected.language,
    init_only: projected.init_only,
    initial_decision_question: projected.initial_decision_question,
    decision_question_current: projected.decision_question_current,
    current_user_message: projected.current_user_message,
    conversation_history: projected.conversation_history,
    turn_control: projected.turn_control,
    report_information_needs: projected.report_information_needs,
    decision_blueprint: projected.decision_blueprint,
    decision_context: projected.decision_context,
    understanding_state: projected.understanding_state,
    personal_profile: projected.personal_profile,
  };
  if (!forPrimary) {
    userObject.legal_candidates = projected.legal_candidates;
    userObject.investigation_selection_bound_to_legal_candidates =
      projected.investigation_selection_bound_to_legal_candidates;
  }

  const text = JSON.stringify(userObject);

  const structuredJson = JSON.stringify(projected.personal_profile.structured);
  const ziweiJson = JSON.stringify(projected.personal_profile.ziwei_closed_set);
  const sectionBodies: Array<{ key: string; body: string; records: number | null }> = [
    {
      key: "language",
      body: JSON.stringify({ language: projected.language }),
      records: null,
    },
    {
      key: "turn_control",
      body: JSON.stringify(projected.turn_control),
      records: null,
    },
    {
      key: "current_user_message",
      body: JSON.stringify(projected.current_user_message),
      records: 1,
    },
    {
      key: "conversation_history",
      body: JSON.stringify(projected.conversation_history),
      records: projected.conversation_history.length,
    },
    {
      key: "legal_candidates",
      body: JSON.stringify(projected.legal_candidates ?? []),
      records: projected.legal_candidates?.length ?? 0,
    },
    {
      key: "report_information_needs",
      body: JSON.stringify(projected.report_information_needs),
      records: projected.report_information_needs.needs.length,
    },
    {
      key: "decision_blueprint",
      body: JSON.stringify(projected.decision_blueprint),
      records: projected.decision_blueprint ? 1 : 0,
    },
    {
      key: "decision_context",
      body: JSON.stringify(projected.decision_context),
      records: projected.decision_context?.reality_facts?.length ?? 0,
    },
    {
      key: "understanding_state",
      body: JSON.stringify(projected.understanding_state),
      records:
        (projected.understanding_state?.understood.items.length ?? 0) +
        (projected.understanding_state?.need_to_understand.items.length ?? 0),
    },
    {
      key: "personal_profile",
      body: JSON.stringify(projected.personal_profile),
      records:
        (projected.personal_profile.structured ? 1 : 0) +
        (projected.personal_profile.ziwei_closed_set ? 1 : 0),
    },
    {
      key: "personal_profile.structured",
      body: structuredJson,
      records: projected.personal_profile.structured ? 1 : 0,
    },
    {
      key: "personal_profile.ziwei_closed_set",
      body: ziweiJson,
      records: projected.personal_profile.ziwei_closed_set ? 1 : 0,
    },
    {
      key: "decision_questions",
      body: JSON.stringify({
        initial_decision_question: projected.initial_decision_question,
        decision_question_current: projected.decision_question_current,
      }),
      records:
        (projected.initial_decision_question ? 1 : 0) +
        (projected.decision_question_current ? 1 : 0),
    },
  ];

  const userParts = sectionBodies.map((s) => partStat(s.key, s.body, s.records));
  // Prefer whole-user JSON size for total user estimate (sections may overlap keys).
  const userWhole = partStat("user_json", text, null);
  const systemParts = (input.system_prompt_parts ?? []).map((p) =>
    partStat(`system:${p.key}`, p.text, null),
  );
  const parts = [...systemParts, userWhole, ...userParts];
  const user_payload_estimated_tokens = userWhole.estimated_tokens;
  const total_chars = systemParts.reduce((a, p) => a + p.chars, 0) + userWhole.chars;
  const total_bytes = systemParts.reduce((a, p) => a + p.bytes, 0) + userWhole.bytes;
  const estimated_tokens = estimateTokensFromChars(total_chars);

  const historyCompat: UnderstandingHistoryTurn[] =
    projected.conversation_history.map((h) => ({
      role: h.role,
      content: h.content,
      timestamp: h.timestamp,
      client_id: h.turn_id,
    }));

  const audit: UnderstandingInputAudit = {
    parts,
    total_chars,
    total_bytes,
    estimated_tokens,
    user_payload_estimated_tokens,
    history_message_count: projected.conversation_history.length,
    reality_fact_count:
      (projected.decision_context?.reality_facts as unknown[] | undefined)?.length ?? 0,
    understood_item_count: input.understanding.understood.items.length,
    need_item_count: input.understanding.need_to_understand.items.length,
    legal_candidate_count: projected.legal_candidates?.length ?? 0,
    context_window_exceeded: estimated_tokens > softLimit,
    context_window_soft_limit_tokens: softLimit,
  };

  return {
    text,
    audit,
    history: historyCompat,
    section_keys: sectionBodies.map((s) => s.key),
    understanding_state: input.understanding,
    decision_context: input.session.decision_context ?? null,
    projected,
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
