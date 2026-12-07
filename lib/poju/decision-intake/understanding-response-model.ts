/**
 * DI2 Personalized Understanding-Driven turn.
 * Model produces: Current Understanding narrative, Need labels, chat response,
 * next question wording (bound to a legal candidate), and exactly 3 suggested replies.
 * Code retains Blueprint/DC/budget/intake-layer/report-coverage authority;
 * templates must not be user-visible replies.
 * Model chooses among legal candidates — code rank is a non-authoritative hint.
 */

import {
  callQaGptLunaJson,
  mapQaMaxOutputTokens,
  QA_LUNA_MAX_OUTPUT_TOKENS,
} from "@/lib/poju/qa-gpt-luna/call-json";
import { emitQaWaitStatus } from "@/lib/poju/qa-gpt-luna/reasoning-summary-als";
import { buildQaWaitStatusText } from "@/lib/poju/qa-gpt-luna/wait-status";
import type { POJUSessionState } from "@/lib/poju/types";
import type { AdaptiveQuestionPlan, IntakeLayerFocus, UnderstandingState } from "./types";
import {
  allLocalChartSourceFieldsExist,
  buildPersonalProfileContext,
  hasUsableLocalChartModule,
  type PersonalProfileContext,
} from "./personal-profile-context";
import { OPENROUTER_DEFAULT_TIMEOUT_MS } from "@/lib/llm/openrouter-shared";
import {
  buildUnderstandingUserPayload,
  logUnderstandingInputAudit,
} from "./understanding-context-payload";
import {
  UNDERSTANDING_DEVELOPER_PROMPT,
  UNDERSTANDING_TASK_PROMPT,
} from "./understanding-developer-prompt";

export { UNDERSTANDING_DEVELOPER_PROMPT, UNDERSTANDING_TASK_PROMPT };

export const UNDERSTANDING_RESPONSE_MODEL_VERSION =
  "understanding_response_autonomous_guide_r3" as const;
/** One independent model call — same 280s ceiling as OpenRouter / delivery SSOT. */
export const UNDERSTANDING_RESPONSE_TIMEOUT_MS = OPENROUTER_DEFAULT_TIMEOUT_MS;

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
    /** Optional model note; never treated as DIR/DDR authorization. */
    report_use?: string;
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
  /**
   * UI helper chip answers. Exactly 3 distinct items when usable;
   * empty array when absent/malformed — never fail-closes the whole turn.
   */
  suggested_replies: SuggestedReply[];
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
    // Compat: rationale → statement only when statement missing.
    statement: asString(o.statement, 800) || asString(o.rationale, 800),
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

/**
 * Normalize suggested_replies into 0 or 3 usable {label,value} items.
 * Optional UI helper — never fail-closes the Understanding turn.
 */
export function normalizeSuggestedReplies(raw: unknown): {
  replies: SuggestedReply[];
  degraded: boolean;
  reason?: string;
} {
  if (raw == null) {
    return { replies: [], degraded: true, reason: "missing" };
  }
  if (!Array.isArray(raw)) {
    return { replies: [], degraded: true, reason: "not_array" };
  }
  const mapped: SuggestedReply[] = [];
  for (const item of raw) {
    if (typeof item === "string") {
      const value = item.trim().slice(0, 500);
      if (!value) continue;
      mapped.push({ label: value.slice(0, 24), value });
      continue;
    }
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const o = item as Record<string, unknown>;
      const fromValueOrText = asString(o.value, 500) || asString(o.text, 500);
      // Only fall back to label when value/text keys are absent — explicit empty value = empty slot.
      const value =
        fromValueOrText ||
        (!("value" in o) && !("text" in o) ? asString(o.label, 500) : "");
      if (!value) continue;
      const label = asString(o.label, 80) || value.slice(0, 24);
      mapped.push({ label, value });
    }
  }
  if (mapped.length !== 3) {
    return { replies: [], degraded: true, reason: `count_${mapped.length}` };
  }
  const uniq = new Set(mapped.map((r) => r.value.toLowerCase()));
  if (uniq.size < 3) {
    return { replies: [], degraded: true, reason: "duplicate" };
  }
  return { replies: mapped, degraded: false };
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

  const normalizedReplies = normalizeSuggestedReplies(raw.suggested_replies);
  if (normalizedReplies.degraded) {
    console.info(
      "[di2-understanding] suggested_replies unavailable; keeping body without option chips",
      normalizedReplies.reason ?? "degraded",
    );
  }
  const suggested_replies = normalizedReplies.replies;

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
          // Model status / verification_level / user_confirmed are ignored — DC is authority.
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
          // Compat: why → why_it_matters; report_use kept separate (never invent DIR ids).
          const why_it_matters =
            asString(o.why_it_matters, 300) || asString(o.why, 300);
          const report_use = asString(o.report_use, 300);
          const related_dir_ids = asStringArray(o.related_dir_ids, 6, 64);
          return {
            label,
            priority,
            necessity,
            why_it_matters,
            ...(report_use ? { report_use } : {}),
            related_dir_ids,
          };
        })
        .filter(
          (
            x,
          ): x is {
            label: string;
            priority: "P0" | "P1" | "P2";
            necessity: "required" | "optional";
            why_it_matters: string;
            report_use?: string;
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
  let insights = Array.isArray(ppiRaw.insights)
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
  // Compat: single-form { text } → insights[].
  if (insights.length === 0) {
    const singleText = asString(ppiRaw.text, 400);
    if (singleText) {
      insights = [
        {
          text: singleText,
          traditional_basis: asString(ppiRaw.traditional_basis, 500),
          source_fields: asStringArray(ppiRaw.source_fields, 8, 80),
        },
      ];
    }
  }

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
    // Compat: rationale → notes only when notes missing.
    notes: asString(covRaw.notes, 600) || asString(covRaw.rationale, 600),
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

/**
 * Strip model PPI only when *no* local chart module is usable.
 * BaZi incomplete + Ziwei present must NOT wipe a valid Ziwei-based analysis.
 */
function stripPersonalPatternWhenNoUsableChart(
  output: DecisionUnderstandingModelOutput,
  profile: PersonalProfileContext,
): DecisionUnderstandingModelOutput {
  if (hasUsableLocalChartModule(profile)) return output;
  return {
    ...output,
    personal_pattern_insight: { status: "unavailable", insights: [] },
  };
}

export async function generateDecisionUnderstandingTurn(input: {
  session: POJUSessionState;
  understanding: UnderstandingState;
  plan: AdaptiveQuestionPlan | null;
  legal_candidate_ids: string[];
  legal_candidates: LegalUnderstandingCandidate[];
  locale?: string;
  init_only?: boolean;
  user_statement?: string;
  /** AdaptiveTurnInput.source_turn_id — ID-based history dedupe (I4). */
  source_turn_id?: string | null;
  signal?: AbortSignal;
  testHook?: UnderstandingModelTestHook;
  /** Test-only: override application soft ceiling for context_window_exceeded. */
  context_window_soft_limit_tokens?: number;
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

  // Birth present but BaZi incomplete: do NOT block the intake turn.
  // PPI is allowed whenever any chart module is usable (BaZi and/or Ziwei).
  if (profile.personalization_incomplete && !hasUsableLocalChartModule(profile)) {
    console.warn(
      "[di2-understanding] no usable local chart modules; PPI unavailable",
      profile.field_coverage,
    );
  } else if (profile.personalization_incomplete) {
    console.warn(
      "[di2-understanding] BaZi incomplete but other chart modules usable; PPI allowed",
      profile.data_availability,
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
        output: stripPersonalPatternWhenNoUsableChart(validated.output, profile),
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

  emitQaWaitStatus({
    stage: "building_context",
    text: buildQaWaitStatusText({
      stage: "building_context",
      locale,
      user_statement,
    }),
    request_id: input.session.session_id,
    phase_name: "Decision Intake Understanding Response",
  });

  const payloadBuild = buildUnderstandingUserPayload({
    locale,
    init_only,
    user_statement,
    understanding: input.understanding,
    legal_candidates: input.legal_candidates,
    profile,
    session: input.session,
    readiness_can_ask: readinessCanAsk,
    source_turn_id: input.source_turn_id ?? null,
    system_prompt_parts: [
      { key: "understanding_developer", text: UNDERSTANDING_DEVELOPER_PROMPT },
    ],
    context_window_soft_limit_tokens: input.context_window_soft_limit_tokens,
  });
  logUnderstandingInputAudit({
    session_id: input.session.session_id,
    audit: payloadBuild.audit,
  });
  if (payloadBuild.audit.context_window_exceeded) {
    console.error(
      JSON.stringify({
        event: "di2_understanding_context_window_exceeded",
        session_id: input.session.session_id,
        estimated_tokens: payloadBuild.audit.estimated_tokens,
        user_payload_estimated_tokens:
          payloadBuild.audit.user_payload_estimated_tokens,
        soft_limit_tokens: payloadBuild.audit.context_window_soft_limit_tokens,
        history_message_count: payloadBuild.audit.history_message_count,
        note: "refusing silent truncation; model call skipped",
      }),
    );
    return {
      ok: false,
      reason: "context_window_exceeded",
      detail: `estimated_tokens=${payloadBuild.audit.estimated_tokens}`,
      profile,
      call_meta: {
        source: "openrouter",
        provider: null,
        model: null,
        latency_ms: Date.now() - startedAt,
      },
    };
  }
  // Exactly one system + one user (S1). Transport may merge system → instructions.
  const messages = [
    { role: "system" as const, content: UNDERSTANDING_DEVELOPER_PROMPT },
    { role: "user" as const, content: payloadBuild.text },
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
        output: stripPersonalPatternWhenNoUsableChart(validated.output, profile),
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
/**
 * User-visible PPI must stay vernacular.
 * Keyword gate is a safety net — Developer prompt still owns semantic vernacular.
 * traditional_basis may keep closed-set terms; they must not appear in text.
 */
const PPI_USER_VISIBLE_JARGON =
  /日主|身强|身弱|得令|失令|十神|正官|偏官|七杀|官杀|正印|偏印|印星|比肩|劫财|食神|伤官|正财|偏财|用神|忌神|喜神|格局|建禄|羊刃|大运|流年|流月|四柱|天干|地支|干支|甲乙丙丁戊己庚辛壬癸|子丑寅卯辰巳午未申酉戌亥|五行|生克|合冲|刑害|紫微|天机|太阳|武曲|天同|廉贞|天府|太阴|贪狼|巨门|天相|天梁|七杀|破军|命宫|兄弟宫|夫妻宫|子女宫|财帛宫|疾厄宫|迁移宫|交友宫|官禄官|官禄宫|田宅宫|福德宫|父母宫|化禄|化权|化科|化忌|day\s*master|ten\s*gods|yong\s*shen|ji\s*shen|xi\s*shen|ziwei|zi\s*wei|natal\s*chart|four\s*pillars|bazi|ba\s*zi/i;

export function isVernacularPersonalInsightText(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return !PPI_USER_VISIBLE_JARGON.test(t);
}

/** Strict retain gate — missing hash/question never counts as a match. */
export function priorPpiStillValid(
  prior: UnderstandingState["personal_pattern_insight"],
  opts: { profile_hash: string | null; decision_question_current: string },
): boolean {
  if (prior.status !== "available" || !prior.insights?.length) return false;
  const priorHash = (prior.profile_hash ?? "").trim();
  const nowHash = (opts.profile_hash ?? "").trim();
  if (!priorHash || !nowHash || priorHash !== nowHash) return false;
  const qPrior = (prior.decision_question_current ?? "").trim();
  const qNow = opts.decision_question_current.trim();
  if (!qPrior || !qNow || qPrior !== qNow) return false;
  return true;
}

export function applyUnderstandingModelToState(
  understanding: UnderstandingState,
  plan: AdaptiveQuestionPlan | null,
  output: DecisionUnderstandingModelOutput,
  opts?: {
    profile_hash?: string | null;
    decision_question_current?: string;
    /** Current local chart — required to validate source_fields paths. */
    profile?: Pick<PersonalProfileContext, "structured" | "ziwei_closed_set"> | null;
  },
): { understanding: UnderstandingState; plan: AdaptiveQuestionPlan | null } {
  const profile_hash = opts?.profile_hash ?? null;
  const decision_question_current = (
    opts?.decision_question_current ??
    understanding.current_understanding.decision_question ??
    ""
  ).trim();
  const chartProfile = opts?.profile ?? null;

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

  const ppiInsights = output.personal_pattern_insight.insights.filter((ins) => {
    if (!ins.text?.trim()) return false;
    if (!isVernacularPersonalInsightText(ins.text)) return false;
    if (!Array.isArray(ins.source_fields) || ins.source_fields.length === 0) return false;
    if (!ins.traditional_basis?.trim()) return false;
    // source_fields must resolve on the current local chart — invented paths fail.
    if (!chartProfile) return false;
    if (!allLocalChartSourceFieldsExist(chartProfile, ins.source_fields)) return false;
    return true;
  });

  const prior = understanding.personal_pattern_insight;
  const priorValid = priorPpiStillValid(prior, {
    profile_hash,
    decision_question_current,
  });

  let nextPpi = prior;
  const modelStatus = output.personal_pattern_insight.status;
  if (modelStatus === "available" && ppiInsights.length > 0) {
    // Dedupe by text; replace with this turn's valid set (no unbounded accumulate).
    const seen = new Set<string>();
    const insights = ppiInsights
      .map((ins) => ({
        source: ins.source_fields.join(","),
        text: ins.text.trim(),
        related_dir_ids: [] as string[],
        traditional_basis: ins.traditional_basis,
        epistemic: "traditional_interpretation" as const,
      }))
      .filter((ins) => {
        const key = ins.text.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    nextPpi = {
      status: "available",
      insights,
      profile_hash,
      decision_question_current: decision_question_current || null,
    };
  } else if (modelStatus === "unavailable") {
    nextPpi = priorValid
      ? prior
      : {
          status: "unavailable",
          insights: [],
          reason: "profile_unavailable",
          profile_hash,
          decision_question_current: decision_question_current || null,
        };
  } else {
    // none or available-with-empty/invalid insights: keep matching prior; else none.
    nextPpi = priorValid
      ? prior
      : {
          status: "none",
          insights: [],
          reason:
            ppiInsights.length === 0
              ? "insufficient_profile_evidence"
              : "no_new_insight",
          profile_hash,
          decision_question_current: decision_question_current || null,
        };
  }

  const nextUnderstanding: UnderstandingState = {
    ...understanding,
    current_intake_layer: understanding.current_intake_layer,
    current_understanding: {
      ...understanding.current_understanding,
      summary: output.current_understanding_narrative,
      confidence: understanding.current_understanding.confidence,
    },
    understood: { items: mergedUnderstood },
    need_to_understand: { items: projectedNeeds },
    personal_pattern_insight: nextPpi,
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
