/**
 * DI2.1 Primary Q&A — single Luna Pro Responses JSON call.
 * Joint answer_interpretation + understanding + question_preferences + response.
 * No chart input, no PPI output, no automatic JSON repair re-invoke.
 *
 * Schema SSOT: docs/eastern-os/decision-intake-2.1/PRIMARY-QA-JOINT-SCHEMA.md
 */

import { OPENROUTER_DEFAULT_TIMEOUT_MS } from "@/lib/llm/openrouter-shared";
import {
  callQaGptLunaJson,
  mapQaMaxOutputTokens,
  QA_LUNA_MAX_OUTPUT_TOKENS,
} from "@/lib/poju/qa-gpt-luna/call-json";
import type { POJUSessionState } from "@/lib/poju/types";
import {
  buildModelInterpretationContext,
  parseAndValidateModelAnswerDraft,
  type ModelInterpretationContext,
} from "./answer-interpretation-model";
import { buildPrimaryQaDeveloperPrompt } from "./primary-qa-developer-prompt";
import type { PersonalProfileContext } from "./personal-profile-context";
import {
  buildPendingControlContextPayload,
  parsePendingControlResolution,
  resolveAwaitingConfirmationControl,
  type PendingControlResolution,
} from "./pending-control-resolution";
import {
  buildPendingAnswerContextPayload,
  parsePendingAnswerResolution,
  resolveAwaitingPendingAnswerItem,
  type PendingAnswerResolutionJudgment,
} from "./pending-answer-resolution-primary";
import {
  buildIntakeProtectionContextPayload,
  parseIntakeProtectionResolution,
  sessionRequiresIntakeProtectionResolution,
  type IntakeProtectionResolution,
} from "./intake-protection-primary";
import {
  buildConflictClarificationContextPayload,
  parseConflictClarificationResolution,
  resolveAwaitingConflictClarificationTarget,
  type ConflictClarificationResolution,
} from "./conflict-clarification-primary";
import { buildTopicClassificationContextPayload } from "./topic-classify";
import {
  compactPrimaryUserObject,
  primaryUserSectionCharCounts,
} from "./primary-qa-user-compact";
import type {
  AdaptiveQuestionPlan,
  IntakeLayerFocus,
  ModelAnswerDraft,
  PrimaryPartialSubstatus,
  UnderstandingState,
} from "./types";
import {
  buildUnderstandingUserPayload,
  estimateTokensFromChars,
  type UnderstandingInputAudit,
  type UnderstandingPayloadCandidate,
} from "./understanding-context-payload";
import {
  applyUnderstandingModelToState,
  normalizeSuggestedReplies,
  type DecisionUnderstandingModelOutput,
  type LegalUnderstandingCandidate,
  type SuggestedReply,
} from "./understanding-response-model";
import {
  buildEvidenceAnchorContext,
  computeMustAsk,
  parseInvestigationPath,
  parseReportNeedAssessment,
  primaryNeedInternalCandidateId,
  storeInvestigationPath,
  storeReportNeedAssessment,
  syncInvestigationPathToNeed,
} from "./report-need-primary-contract";
import {
  REPORT_INFORMATION_NEEDS,
} from "./report-information-needs.v1";

function ssotNeedIdSet(): Set<string> {
  return new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id));
}

function candidateNeedIdMap(
  legal_candidates: Array<{ candidate_id: string; need_ids?: string[] | readonly string[] }>,
): Map<string, readonly string[]> {
  const m = new Map<string, readonly string[]>();
  for (const c of legal_candidates) {
    const ids = Array.isArray(c.need_ids)
      ? c.need_ids.map((id) => String(id).trim()).filter(Boolean)
      : [];
    m.set(c.candidate_id, ids);
  }
  return m;
}

export const PRIMARY_QA_CALL_TYPE = "decision_intake_primary_qa" as const;
export const PRIMARY_QA_TIMEOUT_MS = OPENROUTER_DEFAULT_TIMEOUT_MS;

export type PrimaryQaQuestionPreference = {
  candidate_id: string;
  question_text: string;
  rationale: string;
};

export type PrimaryQaModelOutput = {
  answer_interpretation: ModelAnswerDraft;
  understanding: {
    current_understanding_narrative: string;
    understood_labels: Array<{ label: string; fact_ids: string[] }>;
    need_to_understand: DecisionUnderstandingModelOutput["need_to_understand"];
    problem_understanding_assessment: DecisionUnderstandingModelOutput["problem_understanding_assessment"];
    desired_outcome_assessment: DecisionUnderstandingModelOutput["desired_outcome_assessment"];
    report_coverage_assessment: DecisionUnderstandingModelOutput["report_coverage_assessment"];
    current_intake_layer: IntakeLayerFocus | null;
  };
  question_preferences: PrimaryQaQuestionPreference[];
  report_need_assessment: import("./report-need-primary-contract").ReportNeedAssessmentItem[];
  /**
   * Internal localized Need-assessment diagnostics (FU5 / FU5-FU1).
   * Not user-visible; persisted on StoredReportNeedAssessment.
   */
  report_need_assessment_diagnostics: import("./report-need-primary-contract").ReportNeedAssessmentParseDiagnostic[];
  investigation_path: import("./report-need-primary-contract").InvestigationPathModelOutput;
  response: {
    response_text: string;
    suggested_replies: SuggestedReply[];
  };
  /** H5-R1: Primary semantic judgment for active goal/topic confirmation; else null. */
  pending_control_resolution: PendingControlResolution | null;
  /** H5-R2: Primary semantic judgment for active Pending Answer clarification; else null. */
  pending_answer_resolution: PendingAnswerResolutionJudgment | null;
  /**
   * H5-R3: intake protection kind for eligible non-init turns.
   * Null on init_only or when the session is structurally blocked.
   */
  intake_protection_resolution: IntakeProtectionResolution | null;
  /**
   * H5-R3-FU1: Conflict Clarification semantic judgment when an open conflict
   * clarification is active; else null. Separate from H5-R1/R2 fields.
   */
  conflict_clarification_resolution: ConflictClarificationResolution | null;
};

export type PrimaryQaCallMeta = {
  source: "openrouter" | "test_hook";
  provider: string | null;
  model: string | null;
  latency_ms: number;
  attempt_count: 1;
  model_status: "model_success" | "model_failed";
};

export type PrimaryQaResult =
  | {
      ok: true;
      output: PrimaryQaModelOutput;
      /**
       * When set, natural reply + understanding succeeded but question
       * preferences failed validation. Ask must not be authorized from this.
       */
      preference_error?: string;
      /** Empty chart stub — Primary must not depend on metaphysics modules. */
      profile: PersonalProfileContext;
      call_meta: PrimaryQaCallMeta;
      answer_interpretation_context: ModelInterpretationContext;
    }
  | {
      ok: false;
      reason: string;
      detail?: string;
      /** Salvage natural reply when JSON/AI/understanding failed after a valid response_text parse. */
      salvage_response_text?: string;
      /**
       * Salvage three suggested replies when natural response validated and
       * normalizeSuggestedReplies produced exactly 3 distinct items — even if
       * Path / Need assessment / later structure fails.
       */
      salvage_suggested_replies?: SuggestedReply[];
      /**
       * Stage-accurate audit from the parser / transport failure path.
       * Unexecuted stages stay not_evaluated; formal_ask is not_required unless
       * Path validation rejected an attempted selection.
       */
      primary_partial: PrimaryPartialSubstatus;
      /**
       * Privacy-safe formal-ask audit seed for AdaptiveTurn (no question text).
       * Distinguishes transport / pre-Path parse / Path parse failures.
       */
      failure_audit?: {
        stage: import("./types").FormalAskAudit["stage"];
        status: import("./types").FormalAskAudit["status"];
        selected_need_id: string | null;
        formal_question_present: boolean;
      };
      profile: PersonalProfileContext;
      call_meta: PrimaryQaCallMeta;
      answer_interpretation_context: ModelInterpretationContext | null;
    };

export type PrimaryQaTestHook = (input: {
  session: POJUSessionState;
  understanding: UnderstandingState;
  /** Code-owned plan for this turn (test hooks may prefer its candidate_id). */
  plan: AdaptiveQuestionPlan | null;
  legal_candidate_ids: string[];
  legal_candidates: LegalUnderstandingCandidate[];
  locale: string;
  init_only: boolean;
  user_statement: string;
  answer_interpretation_context: ModelInterpretationContext;
}) => Promise<unknown> | unknown;

/**
 * @internal Test-only substitute for callQaGptLunaJson.
 * Passed per-request via AdaptiveTurnTestHooks / generatePrimaryQaTurn input —
 * never a module-global mutable caller (avoids parallel-test cross-talk).
 */
export type PrimaryQaLunaCaller = typeof callQaGptLunaJson;

function asString(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

function asStringArray(value: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((x): x is string => typeof x === "string")
    .map((x) => x.trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function emptyAssessment(): DecisionUnderstandingModelOutput["problem_understanding_assessment"] {
  return {
    statement: "",
    supporting_fact_ids: [],
    unresolved_ambiguities: [],
    sufficient_proposal: false,
  };
}

function parseLayerAssessment(
  raw: unknown,
): DecisionUnderstandingModelOutput["problem_understanding_assessment"] {
  if (!raw || typeof raw !== "object") return emptyAssessment();
  const o = raw as Record<string, unknown>;
  return {
    statement: asString(o.statement, 800),
    supporting_fact_ids: asStringArray(o.supporting_fact_ids, 12, 120),
    unresolved_ambiguities: asStringArray(o.unresolved_ambiguities, 8, 200),
    sufficient_proposal: o.sufficient_proposal === true,
  };
}

function validateFactIdsExist(ids: string[], session: POJUSessionState): string[] {
  const known = new Set(
    (session.decision_context?.reality_facts ?? []).map((f) => f.fact_id),
  );
  return ids.filter((id) => known.has(id));
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced?.[1]?.trim() ?? trimmed;
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(stripJsonFences(raw));
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Empty profile stub — Primary Q&A never loads chart modules. Exported for tests. */
export function emptyPrimaryProfileStub(): PersonalProfileContext {
  return {
    profile_id: null,
    profile_hash: null,
    calculated_at: null,
    data_availability: { bazi: "missing", ziwei: "missing" },
    structured: null,
    ziwei_closed_set: null,
    field_coverage: {
      four_pillars: false,
      pillars_detail: false,
      day_master: false,
      strength: false,
      pattern: false,
      yong_xi_ji: false,
      da_yun: false,
      bazi_enrichment: false,
      ziwei_closed_set: false,
    },
    personalization_incomplete: false,
    qa_binding: {
      profile_id: null,
      profile_version: "poju-qa-profile-v1",
      profile_hash: null,
      source: "unavailable",
      calculated_at: null,
      bazi_engine: null,
      ziwei_engine: null,
      data_availability: { bazi: "missing", ziwei: "missing" },
      birth_present: false,
    },
  };
}

/** Map natural-reply validator outcome to audit enum (DI21-G-R3 / R4). */
export function naturalResponseAuditFromValidation(
  validated: { ok: true; text: string } | { ok: false; reason: string },
): PrimaryPartialSubstatus["natural_response"] {
  if (validated.ok) return "validated";
  // No body at all → unavailable. Non-empty but rejected (incl. too short) → invalid.
  if (
    validated.reason === "response_not_string" ||
    validated.reason === "empty_response_text"
  ) {
    return "unavailable";
  }
  return "invalid";
}

/** Primary-fail audit when transport / hook never reached stage validation. */
export function primaryTransportFailurePartial(): PrimaryPartialSubstatus {
  return {
    model: "model_failed",
    natural_response: "unavailable",
    understanding: "not_evaluated",
    question_preferences: "not_evaluated",
    post_dc_candidate_validation: "not_evaluated",
    formal_ask: "not_required",
  };
}

function parseFailurePartial(input: {
  natural_response: PrimaryPartialSubstatus["natural_response"];
  understanding: PrimaryPartialSubstatus["understanding"];
  question_preferences?: PrimaryPartialSubstatus["question_preferences"];
  /** Path validation rejected an attempted Need+question selection. */
  formal_ask?: PrimaryPartialSubstatus["formal_ask"];
}): PrimaryPartialSubstatus {
  return {
    model: "model_failed",
    natural_response: input.natural_response,
    understanding: input.understanding,
    question_preferences: input.question_preferences ?? "not_evaluated",
    post_dc_candidate_validation: "not_evaluated",
    formal_ask: input.formal_ask ?? "not_required",
  };
}

/** Peek Path selection fields without validating Path structure (privacy-safe). */
export function peekInvestigationPathSelection(raw: unknown): {
  selected_need_id: string | null;
  formal_question_present: boolean;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { selected_need_id: null, formal_question_present: false };
  }
  const o = raw as Record<string, unknown>;
  const need =
    typeof o.selected_need_id === "string"
      ? o.selected_need_id.trim() || null
      : null;
  const formal_question_present =
    typeof o.formal_question === "string" &&
    o.formal_question.trim().length > 0;
  return { selected_need_id: need, formal_question_present };
}

function failureAuditFields(input: {
  stage: import("./types").FormalAskAudit["stage"];
  status: import("./types").FormalAskAudit["status"];
  selected_need_id?: string | null;
  formal_question_present?: boolean;
}): {
  failure_audit: {
    stage: import("./types").FormalAskAudit["stage"];
    status: import("./types").FormalAskAudit["status"];
    selected_need_id: string | null;
    formal_question_present: boolean;
  };
} {
  return {
    failure_audit: {
      stage: input.stage,
      status: input.status,
      selected_need_id: input.selected_need_id ?? null,
      formal_question_present: Boolean(input.formal_question_present),
    },
  };
}

/**
 * Independent natural-reply validation (DI21-G-R1).
 * Does not depend on question_preferences or Understanding fields.
 */
export function validatePrimaryNaturalResponse(
  raw: unknown,
): { ok: true; text: string } | { ok: false; reason: string } {
  if (typeof raw !== "string") {
    return { ok: false, reason: "response_not_string" };
  }
  // Distinguish no body (unavailable) from non-empty too-short body (invalid).
  if (raw.length === 0) {
    return { ok: false, reason: "empty_response_text" };
  }
  const text = raw.trim();
  if (text.length === 0) {
    return { ok: false, reason: "empty_response_text" };
  }
  if (text.length < 8) {
    return { ok: false, reason: "response_too_short" };
  }
  if (text.length > 4000) {
    return { ok: false, reason: "response_too_long" };
  }
  if (/^```/.test(text) || /```(?:json)?\s*$/i.test(text)) {
    return { ok: false, reason: "response_markdown_fence" };
  }
  if (/^\s*[\{\[]/.test(text) && /[\}\]]\s*$/.test(text) && /"\w+"\s*:/.test(text)) {
    return { ok: false, reason: "response_looks_like_json" };
  }
  if (/⟦t:|⟦w:|⟦g\|/.test(text)) {
    return { ok: false, reason: "response_contains_term_markers" };
  }
  if (
    /\b(system prompt|openrouter|candidate_id|dir_id|ddr_id|realityfact|max_tokens|reasoning_effort)\b/i.test(
      text,
    )
  ) {
    return { ok: false, reason: "response_internal_leak" };
  }
  return { ok: true, text: asString(text, 4000) };
}

/**
 * Parse joint Primary JSON. Fail closed — no repair.
 * Accepts legacy next_question as a one-item preferences compat shim.
 */
export function parsePrimaryQaModelOutput(
  raw: unknown,
  opts: {
    legalCandidateIds: Set<string>;
    readinessCanAsk: boolean;
    /** Code-confirmed force-ask; empty prefs only fail when true (DI21-H H2). */
    mustAsk: boolean;
    ssotNeedIds: Set<string>;
    candidateNeedIds: Map<string, readonly string[]>;
    session: POJUSessionState;
    codeLayer: IntakeLayerFocus | null;
    init_only: boolean;
  },
):
  | {
      ok: true;
      output: PrimaryQaModelOutput;
      preference_error?: string;
    }
  | {
      ok: false;
      reason: string;
      detail?: string;
      salvage_response_text?: string;
      salvage_suggested_replies?: SuggestedReply[];
      primary_partial: PrimaryPartialSubstatus;
      failure_audit?: {
        stage: import("./types").FormalAskAudit["stage"];
        status: import("./types").FormalAskAudit["status"];
        selected_need_id: string | null;
        formal_question_present: boolean;
      };
    } {
  let value = raw;
  if (typeof raw === "string") {
    value = parseJsonObject(raw);
    if (!value) {
      return {
        ok: false,
        reason: "invalid_json",
        primary_partial: parseFailurePartial({
          natural_response: "unavailable",
          understanding: "not_evaluated",
        }),
        ...failureAuditFields({
          stage: "not_attempted",
          status: "not_required",
        }),
      };
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {
      ok: false,
      reason: "invalid_schema",
      detail: "root_not_object",
      primary_partial: parseFailurePartial({
        natural_response: "unavailable",
        understanding: "not_evaluated",
      }),
      ...failureAuditFields({
        stage: "not_attempted",
        status: "not_required",
      }),
    };
  }
  const root = value as Record<string, unknown>;

  // --- response (independent of ask preferences / understanding) ---
  const responseRawEarly =
    root.response && typeof root.response === "object"
      ? (root.response as Record<string, unknown>)
      : root;
  const earlyValidated = validatePrimaryNaturalResponse(
    typeof responseRawEarly.response_text === "string"
      ? responseRawEarly.response_text
      : "",
  );
  const earlyResponseOk = earlyValidated.ok;
  const earlyResponseText = earlyValidated.ok ? earlyValidated.text : "";
  const earlyNaturalAudit = naturalResponseAuditFromValidation(earlyValidated);
  // Parse suggested_replies independently of Path / Need — salvage on later failure.
  const earlyRepliesNorm = normalizeSuggestedReplies(
    responseRawEarly.suggested_replies,
  );
  const earlySalvageReplies =
    earlyResponseOk &&
    !earlyRepliesNorm.degraded &&
    earlyRepliesNorm.replies.length === 3
      ? earlyRepliesNorm.replies
      : undefined;
  const earlySalvageFields = {
    ...(earlyResponseOk ? { salvage_response_text: earlyResponseText } : {}),
    ...(earlySalvageReplies
      ? { salvage_suggested_replies: earlySalvageReplies }
      : {}),
  };

  // --- answer_interpretation ---
  let answerRaw: unknown = root.answer_interpretation;
  if (opts.init_only && (answerRaw == null || answerRaw === undefined)) {
    answerRaw = {
      classification: "clear_answer",
      extracted_items: [],
      unresolved_aspects: [],
      explanation: "init_only",
    };
  }
  const draftParsed = parseAndValidateModelAnswerDraft(answerRaw);
  if (!draftParsed.ok) {
    return {
      ok: false,
      reason: `answer_interpretation_${draftParsed.reason}`,
      detail: draftParsed.detail,
      ...earlySalvageFields,
      primary_partial: parseFailurePartial({
        natural_response: earlyNaturalAudit,
        // Understanding stage not reached yet.
        understanding: "not_evaluated",
      }),
      ...failureAuditFields({
        stage: "primary_output_parse",
        status: "not_required",
      }),
    };
  }

  // --- understanding ---
  const uRaw =
    root.understanding && typeof root.understanding === "object"
      ? (root.understanding as Record<string, unknown>)
      : root;
  const narrative = asString(uRaw.current_understanding_narrative, 2000);
  if (narrative.length < 12) {
    return {
      ok: false,
      reason: "empty_narrative",
      ...earlySalvageFields,
      primary_partial: parseFailurePartial({
        natural_response: earlyNaturalAudit,
        understanding: "invalid",
      }),
      ...failureAuditFields({
        stage: "primary_output_parse",
        status: "not_required",
      }),
    };
  }
  if (/^Decision:\s*/i.test(narrative) || /Open needs:\s*\d+/i.test(narrative)) {
    return {
      ok: false,
      reason: "stats_summary_forbidden",
      ...earlySalvageFields,
      primary_partial: parseFailurePartial({
        natural_response: earlyNaturalAudit,
        understanding: "invalid",
      }),
      ...failureAuditFields({
        stage: "primary_output_parse",
        status: "not_required",
      }),
    };
  }

  const understood_labels = Array.isArray(uRaw.understood_labels)
    ? uRaw.understood_labels
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          const o = item as Record<string, unknown>;
          const label = asString(o.label, 200);
          if (!label) return null;
          const fact_ids = validateFactIdsExist(
            asStringArray(o.fact_ids, 8, 120),
            opts.session,
          );
          return { label, fact_ids };
        })
        .filter((x): x is { label: string; fact_ids: string[] } => Boolean(x))
        .slice(0, 12)
    : [];

  const need_to_understand = Array.isArray(uRaw.need_to_understand)
    ? uRaw.need_to_understand
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          const o = item as Record<string, unknown>;
          const label = asString(o.label, 200);
          if (!label) return null;
          const priority =
            o.priority === "P0" || o.priority === "P1" || o.priority === "P2"
              ? o.priority
              : "P1";
          const necessity = o.necessity === "optional" ? "optional" : "required";
          const why_it_matters =
            asString(o.why_it_matters, 300) || asString(o.why, 300);
          const report_use = asString(o.report_use, 300);
          return {
            label,
            priority,
            necessity,
            why_it_matters,
            ...(report_use ? { report_use } : {}),
            related_dir_ids: asStringArray(o.related_dir_ids, 6, 64),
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

  const problem = parseLayerAssessment(uRaw.problem_understanding_assessment);
  problem.supporting_fact_ids = validateFactIdsExist(
    problem.supporting_fact_ids,
    opts.session,
  );
  const desired = parseLayerAssessment(uRaw.desired_outcome_assessment);
  desired.supporting_fact_ids = validateFactIdsExist(
    desired.supporting_fact_ids,
    opts.session,
  );
  const covRaw =
    uRaw.report_coverage_assessment && typeof uRaw.report_coverage_assessment === "object"
      ? (uRaw.report_coverage_assessment as Record<string, unknown>)
      : {};
  const report_coverage_assessment = {
    missing_required_sections: asStringArray(covRaw.missing_required_sections, 20, 40),
    notes: asString(covRaw.notes, 600) || asString(covRaw.rationale, 600),
  };

  let current_intake_layer: IntakeLayerFocus | null = opts.codeLayer;
  const proposedLayer = asString(uRaw.current_intake_layer, 64);
  if (
    proposedLayer === "problem_understanding" ||
    proposedLayer === "desired_outcome" ||
    proposedLayer === "report_details" ||
    proposedLayer === "final_understanding_review"
  ) {
    current_intake_layer = opts.codeLayer ?? proposedLayer;
  }

  // Reject PPI if model smuggled it
  if ("personal_pattern_insight" in root || "personal_pattern_insight" in uRaw) {
    // Tolerate presence but ignore — Primary must not use it.
  }

  // H5-R5-R3: formal ask authority is investigation_path only.
  // Ignore legacy question_preferences / next_question.selected_candidate_id.
  const preferences: PrimaryQaQuestionPreference[] = [];

  const evidence = buildEvidenceAnchorContext(opts.session.decision_context);
  const assessmentParsed = parseReportNeedAssessment(
    root.report_need_assessment,
    opts.ssotNeedIds,
    evidence,
  );
  if (!assessmentParsed.ok) {
    return {
      ok: false,
      reason: assessmentParsed.reason,
      ...earlySalvageFields,
      primary_partial: parseFailurePartial({
        natural_response: earlyNaturalAudit,
        understanding: "validated",
        question_preferences: opts.mustAsk ? "invalid" : "not_required",
      }),
      ...failureAuditFields({
        stage: "primary_output_parse",
        status: "not_required",
      }),
    };
  }
  const pathPeek = peekInvestigationPathSelection(root.investigation_path);
  const pathParsed = parseInvestigationPath(root.investigation_path, {
    ssotNeedIds: opts.ssotNeedIds,
    assessment: assessmentParsed.items,
    blueprint: opts.session.decision_blueprint,
    can_ask: opts.readinessCanAsk,
  });
  if (!pathParsed.ok) {
    const pathAttempted =
      Boolean(pathPeek.selected_need_id) || pathPeek.formal_question_present;
    return {
      ok: false,
      reason: pathParsed.reason,
      ...earlySalvageFields,
      primary_partial: parseFailurePartial({
        natural_response: earlyNaturalAudit,
        understanding: "validated",
        question_preferences: opts.mustAsk ? "invalid" : "not_required",
        formal_ask: pathAttempted ? "rejected" : "not_required",
      }),
      ...failureAuditFields({
        stage: "primary_path_parse",
        status: pathAttempted ? "rejected" : "not_required",
        selected_need_id: pathPeek.selected_need_id,
        formal_question_present: pathPeek.formal_question_present,
      }),
    };
  }

  let investigation_path = pathParsed.path;
  let preference_error: string | undefined;

  if (!opts.readinessCanAsk) {
    investigation_path = syncInvestigationPathToNeed({
      path: investigation_path,
      need_id: null,
      formal_question: null,
      reason: "readiness_cannot_ask",
    });
  } else if (
    opts.mustAsk &&
    (!investigation_path.selected_need_id || !investigation_path.formal_question)
  ) {
    preference_error = preference_error ?? "must_ask_without_primary_selection";
  }

  // --- response (never rewritten from question_preferences) ---
  const responseRaw =
    root.response && typeof root.response === "object"
      ? (root.response as Record<string, unknown>)
      : root;
  const responseValidated = validatePrimaryNaturalResponse(
    typeof responseRaw.response_text === "string"
      ? responseRaw.response_text
      : "",
  );
  if (!responseValidated.ok) {
    // Understanding + prefs already evaluated; natural failed final gate.
    return {
      ok: false,
      reason: responseValidated.reason,
      primary_partial: parseFailurePartial({
        natural_response: naturalResponseAuditFromValidation(responseValidated),
        understanding: "validated",
        question_preferences: preference_error
          ? "invalid"
          : investigation_path.selected_need_id
            ? "valid"
            : opts.mustAsk
              ? "invalid"
              : "not_required",
      }),
      ...failureAuditFields({
        stage: "primary_output_parse",
        status: "not_required",
        selected_need_id: investigation_path.selected_need_id,
        formal_question_present: Boolean(investigation_path.formal_question),
      }),
    };
  }
  const response_text = responseValidated.text;
  const normalizedReplies = normalizeSuggestedReplies(responseRaw.suggested_replies);
  if (normalizedReplies.degraded) {
    // Keep response_text; do not fabricate options. Soft preference error only.
    preference_error =
      preference_error ??
      `suggested_replies_${normalizedReplies.reason ?? "degraded"}`;
  }

  // H5-R1: pending control semantic resolution (structure only; authorize separately).
  const awaitingConfirm = resolveAwaitingConfirmationControl(opts.session);
  const rawResolution =
    "pending_control_resolution" in root ? root.pending_control_resolution : null;
  const resolutionParsed = parsePendingControlResolution(rawResolution);
  let pending_control_resolution: PendingControlResolution | null = null;
  if (!resolutionParsed.ok) {
    // Invalid structure → fail-closed null (no Apply). Do not fail the whole
    // Primary turn when natural reply / understanding already validated.
    pending_control_resolution = null;
    preference_error =
      preference_error ?? `pending_control_resolution_${resolutionParsed.reason}`;
  } else if (resolutionParsed.value) {
    const value = resolutionParsed.value;
    if (
      awaitingConfirm &&
      value.control_id === awaitingConfirm.item_id &&
      value.control_kind === awaitingConfirm.kind
    ) {
      pending_control_resolution = value;
    } else if (!awaitingConfirm) {
      // Spurious resolution with no awaiting confirm — ignore.
      pending_control_resolution = null;
    } else {
      // Mismatched id/kind → fail-closed.
      pending_control_resolution = null;
      preference_error =
        preference_error ?? "pending_control_resolution_binding_mismatch";
    }
  } else if (awaitingConfirm) {
    // Required but missing → fail-closed null (clarify; never regex fallback).
    pending_control_resolution = null;
    preference_error =
      preference_error ?? "pending_control_resolution_required";
  }

  // H5-R2: pending answer semantic resolution (structure only; authorize separately).
  const awaitingPendingAnswer = resolveAwaitingPendingAnswerItem(opts.session);
  const rawAnswerResolution =
    "pending_answer_resolution" in root ? root.pending_answer_resolution : null;
  const answerResolutionParsed = parsePendingAnswerResolution(rawAnswerResolution);
  let pending_answer_resolution: PendingAnswerResolutionJudgment | null = null;
  if (!answerResolutionParsed.ok) {
    pending_answer_resolution = null;
    preference_error =
      preference_error ??
      `pending_answer_resolution_${answerResolutionParsed.reason}`;
  } else if (answerResolutionParsed.value) {
    const value = answerResolutionParsed.value;
    if (
      awaitingPendingAnswer &&
      value.item_id === awaitingPendingAnswer.item_id &&
      value.source_turn_id === awaitingPendingAnswer.source_turn_id
    ) {
      pending_answer_resolution = value;
    } else if (!awaitingPendingAnswer) {
      // Spurious resolution with no active Pending Answer — ignore.
      pending_answer_resolution = null;
    } else {
      pending_answer_resolution = null;
      preference_error =
        preference_error ?? "pending_answer_resolution_binding_mismatch";
    }
  } else if (awaitingPendingAnswer) {
    pending_answer_resolution = null;
    preference_error =
      preference_error ?? "pending_answer_resolution_required";
  }

  // H5-R3: intake protection is required on eligible non-init turns.
  // Invalid structure fails the turn (no coerce). init_only may be null.
  const protectionRequired = sessionRequiresIntakeProtectionResolution(
    opts.session,
    opts.init_only,
  );
  const rawProtection = Object.prototype.hasOwnProperty.call(
    root,
    "intake_protection_resolution",
  )
    ? root.intake_protection_resolution
    : undefined;
  let intake_protection_resolution: IntakeProtectionResolution | null = null;
  if (rawProtection === undefined || rawProtection === null) {
    if (protectionRequired) {
      return {
        ok: false,
        reason: "intake_protection_resolution_required",
        salvage_response_text: response_text,
        ...(earlySalvageReplies
          ? { salvage_suggested_replies: earlySalvageReplies }
          : {}),
        primary_partial: parseFailurePartial({
          natural_response: "validated",
          understanding: "validated",
          question_preferences: preference_error
            ? "invalid"
            : investigation_path.selected_need_id
              ? "valid"
              : opts.mustAsk
                ? "invalid"
                : "not_required",
        }),
        ...failureAuditFields({
          stage: "primary_output_parse",
          status: "not_required",
          selected_need_id: investigation_path.selected_need_id,
          formal_question_present: Boolean(investigation_path.formal_question),
        }),
      };
    }
  } else {
    const protectionParsed = parseIntakeProtectionResolution(rawProtection);
    if (!protectionParsed.ok || !protectionParsed.value) {
      return {
        ok: false,
        reason: protectionParsed.ok
          ? "intake_protection_resolution_required"
          : `intake_protection_${protectionParsed.reason}`,
        salvage_response_text: response_text,
        ...(earlySalvageReplies
          ? { salvage_suggested_replies: earlySalvageReplies }
          : {}),
        primary_partial: parseFailurePartial({
          natural_response: "validated",
          understanding: "validated",
          question_preferences: preference_error
            ? "invalid"
            : investigation_path.selected_need_id
              ? "valid"
              : opts.mustAsk
                ? "invalid"
                : "not_required",
        }),
        ...failureAuditFields({
          stage: "primary_output_parse",
          status: "not_required",
          selected_need_id: investigation_path.selected_need_id,
          formal_question_present: Boolean(investigation_path.formal_question),
        }),
      };
    }
    intake_protection_resolution = protectionParsed.value;
  }

  // H5-R3-FU1: conflict clarification resolution (structure only; authorize separately).
  const awaitingConflict = resolveAwaitingConflictClarificationTarget(opts.session);
  const rawConflictResolution = Object.prototype.hasOwnProperty.call(
    root,
    "conflict_clarification_resolution",
  )
    ? root.conflict_clarification_resolution
    : null;
  const conflictResolutionParsed = parseConflictClarificationResolution(
    rawConflictResolution,
  );
  let conflict_clarification_resolution: ConflictClarificationResolution | null =
    null;
  if (!conflictResolutionParsed.ok) {
    conflict_clarification_resolution = null;
    preference_error =
      preference_error ??
      `conflict_clarification_resolution_${conflictResolutionParsed.reason}`;
  } else if (conflictResolutionParsed.value) {
    const value = conflictResolutionParsed.value;
    if (awaitingConflict && value.conflict_id === awaitingConflict.conflict_id) {
      conflict_clarification_resolution = value;
    } else if (!awaitingConflict) {
      conflict_clarification_resolution = null;
    } else {
      conflict_clarification_resolution = null;
      preference_error =
        preference_error ?? "conflict_clarification_resolution_binding_mismatch";
    }
  } else if (awaitingConflict && !opts.init_only) {
    conflict_clarification_resolution = null;
    preference_error =
      preference_error ?? "conflict_clarification_resolution_required";
  }

  return {
    ok: true,
    ...(preference_error ? { preference_error } : {}),
    output: {
      answer_interpretation: draftParsed.draft,
      understanding: {
        current_understanding_narrative: narrative,
        understood_labels,
        need_to_understand,
        problem_understanding_assessment: problem,
        desired_outcome_assessment: desired,
        report_coverage_assessment,
        current_intake_layer,
      },
      question_preferences: preferences,
      report_need_assessment: assessmentParsed.items,
      report_need_assessment_diagnostics: assessmentParsed.diagnostics,
      investigation_path,
      response: {
        response_text,
        suggested_replies: normalizedReplies.replies,
      },
      pending_control_resolution,
      pending_answer_resolution,
      intake_protection_resolution,
      conflict_clarification_resolution,
    },
  };
}

/** Map Primary output → legacy Understanding overlay shape (PPI always none). */
export function primaryOutputToUnderstandingModelOutput(
  output: PrimaryQaModelOutput,
): DecisionUnderstandingModelOutput {
  // H5-R5-R3: Path owns formal ask. Compat next_question mirrors Path for
  // narrative overlay only — not a second authorization gate.
  const needId = output.investigation_path.selected_need_id;
  const formalQ = output.investigation_path.formal_question;
  return {
    current_understanding_narrative:
      output.understanding.current_understanding_narrative,
    understood_labels: output.understanding.understood_labels,
    need_to_understand: output.understanding.need_to_understand,
    personal_pattern_insight: { status: "none", insights: [] },
    problem_understanding_assessment:
      output.understanding.problem_understanding_assessment,
    desired_outcome_assessment: output.understanding.desired_outcome_assessment,
    report_coverage_assessment: output.understanding.report_coverage_assessment,
    current_intake_layer: output.understanding.current_intake_layer,
    next_question: {
      selected_candidate_id: needId
        ? primaryNeedInternalCandidateId(needId)
        : null,
      question_text: formalQ,
      rationale: output.investigation_path.selection_reason ?? "",
    },
    suggested_replies: output.response.suggested_replies,
    response_text: output.response.response_text,
  };
}

/**
 * @deprecated H5-R5-R3 — ordinary Primary asks no longer use preference walks.
 * Kept for legacy Understanding tests; always returns null for Primary path.
 */
export function pickPreferenceAfterDcUpdate(
  _preferences: PrimaryQaQuestionPreference[],
  _postUpdateLegalIds: Set<string>,
  _readinessCanAsk: boolean,
): PrimaryQaQuestionPreference | null {
  return null;
}

export function applyPrimaryQaToUnderstandingState(
  understanding: UnderstandingState,
  plan: AdaptiveQuestionPlan | null,
  output: PrimaryQaModelOutput,
  decision_question_current: string,
  nowIso?: string,
): { understanding: UnderstandingState; plan: AdaptiveQuestionPlan | null } {
  const applied = applyUnderstandingModelToState(
    understanding,
    plan,
    primaryOutputToUnderstandingModelOutput(output),
    {
      profile_hash: null,
      decision_question_current,
      profile: null,
    },
  );
  const now = nowIso ?? new Date().toISOString();
  return {
    ...applied,
    understanding: {
      ...applied.understanding,
      report_need_assessment: storeReportNeedAssessment({
        items: output.report_need_assessment,
        diagnostics: output.report_need_assessment_diagnostics,
        understanding: applied.understanding,
        now,
      }),
      investigation_path: storeInvestigationPath({
        path: output.investigation_path,
        understanding: applied.understanding,
        now,
      }),
    },
  };
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

/** Local char/4 size pair for one Primary USER serialization + developer prompt. */
export type PrimaryUserPayloadSizeMetrics = {
  developer_prompt_chars: number;
  developer_prompt_bytes: number;
  /** Exact serialized Primary USER before compactPrimaryUserObject. */
  pre_compaction_user_chars: number;
  pre_compaction_user_bytes: number;
  /** Exact serialized Primary USER after compaction (what is sent). */
  post_compaction_user_chars: number;
  post_compaction_user_bytes: number;
  /** Local estimate: developer + pre USER. Not provider prompt_tokens. */
  pre_compaction_estimated_input_tokens: number;
  /** Local estimate: developer + post USER. Not provider prompt_tokens. */
  post_compaction_estimated_input_tokens: number;
  pre_compaction_user_estimated_tokens: number;
  post_compaction_user_estimated_tokens: number;
};

/**
 * Measure pre/post Primary USER sizes with the same developer prompt + estimator.
 * USER char counts exclude the developer prompt.
 */
export function measurePrimaryUserPayloadSizes(input: {
  preCompactionUserText: string;
  postCompactionUserText: string;
  developerPrompt: string;
}): PrimaryUserPayloadSizeMetrics {
  const developer_prompt_chars = input.developerPrompt.length;
  const developer_prompt_bytes = utf8ByteLength(input.developerPrompt);
  const pre_compaction_user_chars = input.preCompactionUserText.length;
  const pre_compaction_user_bytes = utf8ByteLength(input.preCompactionUserText);
  const post_compaction_user_chars = input.postCompactionUserText.length;
  const post_compaction_user_bytes = utf8ByteLength(input.postCompactionUserText);
  const pre_compaction_user_estimated_tokens = estimateTokensFromChars(
    pre_compaction_user_chars,
  );
  const post_compaction_user_estimated_tokens = estimateTokensFromChars(
    post_compaction_user_chars,
  );
  return {
    developer_prompt_chars,
    developer_prompt_bytes,
    pre_compaction_user_chars,
    pre_compaction_user_bytes,
    post_compaction_user_chars,
    post_compaction_user_bytes,
    pre_compaction_estimated_input_tokens: estimateTokensFromChars(
      developer_prompt_chars + pre_compaction_user_chars,
    ),
    post_compaction_estimated_input_tokens: estimateTokensFromChars(
      developer_prompt_chars + post_compaction_user_chars,
    ),
    pre_compaction_user_estimated_tokens,
    post_compaction_user_estimated_tokens,
  };
}

/**
 * Build context-window audit from the **final** compacted USER + developer prompt.
 * Guard must use this, not pre-compaction.
 */
export function finalizePrimaryUserAuditAfterCompaction(input: {
  compactedUserText: string;
  developerPrompt: string;
  softLimitTokens: number;
  /** Non-size seed fields (history/need counts) from the Understanding build. */
  seedAudit: UnderstandingInputAudit;
}): UnderstandingInputAudit {
  const systemChars = input.developerPrompt.length;
  const systemBytes = utf8ByteLength(input.developerPrompt);
  const userChars = input.compactedUserText.length;
  const userBytes = utf8ByteLength(input.compactedUserText);
  const estimated_tokens = estimateTokensFromChars(systemChars + userChars);
  const user_payload_estimated_tokens = estimateTokensFromChars(userChars);
  return {
    ...input.seedAudit,
    parts: [
      {
        part: "system:primary_qa_developer",
        chars: systemChars,
        bytes: systemBytes,
        record_count: null,
        estimated_tokens: estimateTokensFromChars(systemChars),
      },
      {
        part: "user_json",
        chars: userChars,
        bytes: userBytes,
        record_count: null,
        estimated_tokens: user_payload_estimated_tokens,
      },
    ],
    total_chars: systemChars + userChars,
    total_bytes: systemBytes + userBytes,
    estimated_tokens,
    user_payload_estimated_tokens,
    context_window_exceeded: estimated_tokens > input.softLimitTokens,
    context_window_soft_limit_tokens: input.softLimitTokens,
  };
}

/** Opaque, non-identifying correlation for one Primary invoke (pre/post/error). */
export function createPrimaryPayloadCorrelationId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  }
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Privacy-safe diagnostic payload — never includes raw USER/prompt text. */
export function buildPrimaryPayloadDiagRecord(input: {
  phase: "pre_invoke" | "post_invoke" | "invoke_error";
  correlation: string;
  locale?: string;
  init_only?: boolean;
  metrics?: PrimaryUserPayloadSizeMetrics | null;
  audit?: UnderstandingInputAudit | null;
  section_char_sizes?: Record<string, number> | null;
  need_count?: number | null;
  conversation_history_message_count?: number | null;
  has_personal_profile?: boolean | null;
  parse_ok?: boolean | null;
  parse_reason?: string | null;
  salvage_response_chars?: number | null;
  content_chars?: number | null;
  finish_reason?: string | null;
  provider_prompt_tokens?: number | null;
  completion_tokens?: number | null;
  reasoning_tokens?: number | null;
  cached_tokens?: number | null;
  generation_id?: string | null;
  tokens_used_total?: number | null;
  error_kind?: string | null;
}): Record<string, unknown> {
  const m = input.metrics;
  const out: Record<string, unknown> = {
    phase: input.phase,
    correlation: input.correlation,
  };
  if (input.locale !== undefined) out.locale = input.locale;
  if (input.init_only !== undefined) out.init_only = input.init_only;
  if (m) {
    out.pre_compaction_user_chars = m.pre_compaction_user_chars;
    out.pre_compaction_user_bytes = m.pre_compaction_user_bytes;
    out.post_compaction_user_chars = m.post_compaction_user_chars;
    out.post_compaction_user_bytes = m.post_compaction_user_bytes;
    out.pre_compaction_estimated_input_tokens =
      m.pre_compaction_estimated_input_tokens;
    out.post_compaction_estimated_input_tokens =
      m.post_compaction_estimated_input_tokens;
    out.developer_prompt_chars = m.developer_prompt_chars;
    // Explicit labels: these are local estimates, not provider usage.
    out.estimated_input_tokens_are_local_char4 = true;
  }
  if (input.audit) {
    out.context_window_exceeded = input.audit.context_window_exceeded;
    out.context_window_soft_limit_tokens =
      input.audit.context_window_soft_limit_tokens;
    out.final_estimated_input_tokens = input.audit.estimated_tokens;
    out.final_user_payload_estimated_tokens =
      input.audit.user_payload_estimated_tokens;
  }
  if (input.section_char_sizes !== undefined) {
    out.section_char_sizes = input.section_char_sizes;
  }
  if (input.need_count !== undefined) out.need_count = input.need_count;
  if (input.conversation_history_message_count !== undefined) {
    out.conversation_history_message_count =
      input.conversation_history_message_count;
  }
  if (input.has_personal_profile !== undefined) {
    out.has_personal_profile = input.has_personal_profile;
  }
  if (input.parse_ok !== undefined) out.parse_ok = input.parse_ok;
  if (input.parse_reason !== undefined) out.parse_reason = input.parse_reason;
  if (input.salvage_response_chars !== undefined) {
    out.salvage_response_chars = input.salvage_response_chars;
  }
  if (input.content_chars !== undefined) out.content_chars = input.content_chars;
  if (input.finish_reason !== undefined) out.finish_reason = input.finish_reason;
  // Provider usage — separate from local estimates.
  if (input.provider_prompt_tokens !== undefined) {
    out.provider_prompt_tokens = input.provider_prompt_tokens;
  }
  if (input.completion_tokens !== undefined) {
    out.completion_tokens = input.completion_tokens;
  }
  if (input.reasoning_tokens !== undefined) {
    out.reasoning_tokens = input.reasoning_tokens;
  }
  if (input.cached_tokens !== undefined) out.cached_tokens = input.cached_tokens;
  if (input.generation_id !== undefined) out.generation_id = input.generation_id;
  if (input.tokens_used_total !== undefined) {
    out.tokens_used_total = input.tokens_used_total;
  }
  if (input.error_kind !== undefined) out.error_kind = input.error_kind;
  return out;
}

function buildPrimaryUserPayload(input: {
  locale: string;
  init_only: boolean;
  user_statement: string;
  understanding: UnderstandingState;
  legal_candidates: LegalUnderstandingCandidate[];
  session: POJUSessionState;
  readiness_can_ask: boolean;
  source_turn_id?: string | null;
  answer_interpretation_context: ModelInterpretationContext;
}): {
  text: string;
  audit: UnderstandingInputAudit;
  metrics: PrimaryUserPayloadSizeMetrics;
  developerPrompt: string;
} {
  const stub = emptyPrimaryProfileStub();
  const developerPrompt = buildPrimaryQaDeveloperPrompt(input.locale);
  const payload = buildUnderstandingUserPayload({
    locale: input.locale,
    init_only: input.init_only,
    user_statement: input.user_statement,
    understanding: input.understanding,
    legal_candidates: input.legal_candidates as UnderstandingPayloadCandidate[],
    profile: stub,
    session: input.session,
    readiness_can_ask: input.readiness_can_ask,
    source_turn_id: input.source_turn_id ?? null,
    omit_legal_candidates_for_primary: true,
    system_prompt_parts: [
      { key: "primary_qa_developer", text: developerPrompt },
    ],
  });
  // Strip chart / PPI from USER — Primary must not receive chart or analysis body.
  const parsed = JSON.parse(payload.text) as Record<string, unknown>;
  delete parsed.personal_profile;
  // Defense in depth: never leave pool keys on Primary USER.
  delete parsed.legal_candidates;
  delete parsed.legal_candidate_ids_presort;
  delete parsed.investigation_selection_bound_to_legal_candidates;
  const us = parsed.understanding_state as Record<string, unknown> | undefined;
  if (us && "personal_pattern_insight" in us) {
    delete us.personal_pattern_insight;
  }
  parsed.answer_interpretation_context = {
    decision_question: input.answer_interpretation_context.decision_question,
    last_sent_question: input.answer_interpretation_context.last_sent_question,
    authorized: input.answer_interpretation_context.authorized,
    blueprint_directions: input.answer_interpretation_context.blueprint_directions,
    related_reality_facts: input.answer_interpretation_context.related_reality_facts,
    related_constraints: input.answer_interpretation_context.related_constraints,
    related_conflicts: input.answer_interpretation_context.related_conflicts,
    correctable_prior_answers:
      input.answer_interpretation_context.correctable_prior_answers,
    understanding_id: input.answer_interpretation_context.understanding_id,
    context_id: input.answer_interpretation_context.context_id,
    context_version: input.answer_interpretation_context.context_version,
    blueprint_version: input.answer_interpretation_context.blueprint_version,
  };
  // H5-R1: full pending control context for semantic resolution (never pre-classified).
  parsed.pending_control_context = buildPendingControlContextPayload(input.session);
  // H5-R2: pending answer clarification context (never pre-classified).
  parsed.pending_answer_context = buildPendingAnswerContextPayload(input.session);
  // H5-R3: intake protection streak/status and Catalog topic codes (read-only).
  parsed.intake_protection_context = buildIntakeProtectionContextPayload(input.session);
  parsed.topic_classification_context = buildTopicClassificationContextPayload();
  // H5-R3-FU1: open conflict clarification options (never pre-classified).
  parsed.conflict_clarification_context = buildConflictClarificationContextPayload(
    input.session,
  );

  // Real pre-compaction Primary USER = after all Primary fields attached, before compact.
  // Local-only measurement input — do not return or retain on payloadBuild.
  const pre_compaction_user_text = JSON.stringify(parsed);
  const compacted = compactPrimaryUserObject(parsed);
  const text = JSON.stringify(compacted);
  const softLimit = payload.audit.context_window_soft_limit_tokens;
  const metrics = measurePrimaryUserPayloadSizes({
    preCompactionUserText: pre_compaction_user_text,
    postCompactionUserText: text,
    developerPrompt,
  });
  const audit = finalizePrimaryUserAuditAfterCompaction({
    compactedUserText: text,
    developerPrompt,
    softLimitTokens: softLimit,
    seedAudit: payload.audit,
  });
  return {
    text,
    audit,
    metrics,
    developerPrompt,
  };
}

/** Env-gated structured server log (Vercel-visible). Set POJU_PRIMARY_PAYLOAD_DIAG=0 to disable. */
function primaryPayloadDiagEnabled(): boolean {
  return process.env.POJU_PRIMARY_PAYLOAD_DIAG !== "0";
}

function logPrimaryQaPayloadDiagnostics(
  data: Record<string, unknown>,
): void {
  if (!primaryPayloadDiagEnabled()) return;
  // Refuse accidental raw content keys.
  const banned = [
    "user_text",
    "user_content",
    "prompt",
    "messages",
    "pre_compaction_user_text",
    "personal_profile",
    "birth",
  ];
  for (const key of banned) {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      delete data[key];
    }
  }
  console.info(
    JSON.stringify({
      event: "di21_primary_qa_payload_diag",
      ...data,
      note:
        "estimated_* / *_estimated_input_tokens are local char/4 stand-ins, not provider token counts",
    }),
  );
}


export async function generatePrimaryQaTurn(input: {
  session: POJUSessionState;
  understanding: UnderstandingState;
  plan: AdaptiveQuestionPlan | null;
  legal_candidate_ids: string[];
  legal_candidates: LegalUnderstandingCandidate[];
  locale?: string;
  init_only?: boolean;
  user_statement?: string;
  source_turn_id?: string | null;
  signal?: AbortSignal;
  testHook?: PrimaryQaTestHook;
  /** @internal Test-only request-scoped Luna JSON substitute (after real USER build). */
  testLunaCaller?: PrimaryQaLunaCaller;
}): Promise<PrimaryQaResult> {
  const profile = emptyPrimaryProfileStub();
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
  // H5-R5-R3: can_ask no longer requires a non-empty legal candidate pool.
  const readinessCanAsk = input.understanding.readiness.can_ask !== false;
  const unresolved_conflict = Boolean(
    input.session.decision_context?.conflicts?.some(
      (c) => c.state === "open" || c.state === "unresolved_in_final",
    ),
  );
  const mustAsk = computeMustAsk({
    can_ask: readinessCanAsk,
    understanding: input.understanding,
    unresolved_conflict,
    blueprint: input.session.decision_blueprint,
    dc: input.session.decision_context,
  });
  const parseAuthority = {
    legalCandidateIds: new Set<string>(),
    readinessCanAsk,
    mustAsk,
    ssotNeedIds: ssotNeedIdSet(),
    candidateNeedIds: new Map<string, readonly string[]>(),
  };
  const codeLayer = input.understanding.current_intake_layer ?? null;
  const startedAt = Date.now();
  const answer_interpretation_context = buildModelInterpretationContext({
    session: input.session,
    statement: user_statement || "(init_only)",
    locale,
  });

  const fail = (
    reason: string,
    detail?: string,
    salvage_response_text?: string,
    primary_partial?: PrimaryPartialSubstatus,
    salvage_suggested_replies?: SuggestedReply[],
    failure_audit?: {
      stage: import("./types").FormalAskAudit["stage"];
      status: import("./types").FormalAskAudit["status"];
      selected_need_id: string | null;
      formal_question_present: boolean;
    },
  ): PrimaryQaResult => ({
    ok: false,
    reason,
    detail,
    ...(salvage_response_text
      ? { salvage_response_text }
      : {}),
    ...(salvage_suggested_replies?.length === 3
      ? { salvage_suggested_replies }
      : {}),
    primary_partial: primary_partial ?? primaryTransportFailurePartial(),
    ...(failure_audit
      ? { failure_audit }
      : failureAuditFields({
          stage: "not_attempted",
          status: "not_required",
        })),
    profile,
    call_meta: {
      source: input.testHook ? "test_hook" : "openrouter",
      provider: null,
      model: null,
      latency_ms: Date.now() - startedAt,
      attempt_count: 1,
      model_status: "model_failed",
    },
    answer_interpretation_context,
  });

  const isRealBrowser =
    typeof window !== "undefined" &&
    typeof (globalThis as { process?: { versions?: { node?: string } } }).process
      ?.versions?.node !== "string";
  if (isRealBrowser && !input.testHook) {
    return fail("must_run_server_side");
  }

  if (input.testHook) {
    try {
      const hooked = await input.testHook({
        session: input.session,
        understanding: input.understanding,
        plan: input.plan ?? null,
        legal_candidate_ids: input.legal_candidate_ids,
        legal_candidates: input.legal_candidates,
        locale,
        init_only,
        user_statement,
        answer_interpretation_context,
      });
      const validated = parsePrimaryQaModelOutput(hooked, {
        ...parseAuthority,
        session: input.session,
        codeLayer,
        init_only,
      });
      if (!validated.ok) {
        return fail(
          validated.reason,
          validated.detail,
          validated.salvage_response_text,
          validated.primary_partial,
          validated.salvage_suggested_replies,
          validated.failure_audit,
        );
      }
      return {
        ok: true,
        output: validated.output,
        ...(validated.preference_error
          ? { preference_error: validated.preference_error }
          : {}),
        profile,
        call_meta: {
          source: "test_hook",
          provider: null,
          model: null,
          latency_ms: Date.now() - startedAt,
          attempt_count: 1,
          // Natural reply / understanding parsed; preference_error is separate.
          model_status: "model_success",
        },
        answer_interpretation_context,
      };
    } catch (e) {
      return fail(
        "test_hook_threw",
        e instanceof Error ? e.message : String(e),
      );
    }
  }

  const payloadBuild = buildPrimaryUserPayload({
    locale,
    init_only,
    user_statement,
    understanding: input.understanding,
    legal_candidates: input.legal_candidates,
    session: input.session,
    readiness_can_ask: readinessCanAsk,
    source_turn_id: input.source_turn_id ?? null,
    answer_interpretation_context,
  });
  // One opaque correlation for this Primary invocation (pre / post / error).
  const correlation = createPrimaryPayloadCorrelationId();
  {
    const finalParsed = (() => {
      try {
        return JSON.parse(payloadBuild.text) as Record<string, unknown>;
      } catch {
        return null;
      }
    })();
    logPrimaryQaPayloadDiagnostics(
      buildPrimaryPayloadDiagRecord({
        phase: "pre_invoke",
        correlation,
        locale,
        init_only,
        metrics: payloadBuild.metrics,
        audit: payloadBuild.audit,
        section_char_sizes: finalParsed
          ? primaryUserSectionCharCounts(finalParsed)
          : null,
        need_count: Array.isArray(
          (
            finalParsed?.report_information_needs as
              | { needs?: unknown[] }
              | undefined
          )?.needs,
        )
          ? (finalParsed!.report_information_needs as { needs: unknown[] })
              .needs.length
          : null,
        conversation_history_message_count: Array.isArray(
          finalParsed?.conversation_history,
        )
          ? (finalParsed!.conversation_history as unknown[]).length
          : null,
        has_personal_profile: Object.prototype.hasOwnProperty.call(
          finalParsed ?? {},
          "personal_profile",
        ),
      }),
    );
  }
  if (payloadBuild.audit.context_window_exceeded) {
    return fail(
      "context_window_exceeded",
      `estimated_tokens=${payloadBuild.audit.estimated_tokens}` +
        `;pre_compaction_estimated_input_tokens=${payloadBuild.metrics.pre_compaction_estimated_input_tokens}` +
        `;post_compaction_estimated_input_tokens=${payloadBuild.metrics.post_compaction_estimated_input_tokens}`,
    );
  }

  // Prove Primary USER has no chart
  if (
    /"personal_profile"\s*:/.test(payloadBuild.text) ||
    /"ziwei_closed_set"\s*:/.test(payloadBuild.text) ||
    /"structured"\s*:\s*\{/.test(payloadBuild.text)
  ) {
    // personal_profile key must be absent; structured inside DC is unrelated field names —
    // only fail if personal_profile block present.
    if (/"personal_profile"\s*:/.test(payloadBuild.text)) {
      return fail("primary_user_contains_personal_profile");
    }
  }

  try {
    // Exactly one generation invoke — fail closed on invalid JSON (no repair retry).
    const lunaCaller = input.testLunaCaller ?? callQaGptLunaJson;
    const luna = await lunaCaller({
      messages: [
        { role: "system", content: payloadBuild.developerPrompt },
        { role: "user", content: payloadBuild.text },
      ],
      max_output_tokens: mapQaMaxOutputTokens(
        QA_LUNA_MAX_OUTPUT_TOKENS,
        QA_LUNA_MAX_OUTPUT_TOKENS,
      ),
      temperature: 0.2,
      session_id: input.session.session_id,
      preferred_provider: input.session.locked_provider ?? null,
      timeout_ms: PRIMARY_QA_TIMEOUT_MS,
      signal: input.signal,
      call_type: PRIMARY_QA_CALL_TYPE,
      phase_name: "Decision Intake Primary Q&A",
    });
    const call_meta: PrimaryQaCallMeta = {
      source: "openrouter",
      provider: luna.provider ?? null,
      model: luna.model ?? null,
      latency_ms: Date.now() - startedAt,
      attempt_count: 1,
      model_status: "model_failed",
    };
    const validated = parsePrimaryQaModelOutput(luna.content ?? "", {
      ...parseAuthority,
      session: input.session,
      codeLayer,
      init_only,
    });
    {
      const content = luna.content ?? "";
      const dbg = luna.llm_debug as
        | {
            prompt_tokens?: number | null;
            completion_tokens?: number | null;
            reasoning_tokens?: number | null;
            cached_tokens?: number | null;
            generation_id?: string | null;
          }
        | undefined;
      logPrimaryQaPayloadDiagnostics(
        buildPrimaryPayloadDiagRecord({
          phase: "post_invoke",
          correlation,
          locale,
          metrics: payloadBuild.metrics,
          audit: payloadBuild.audit,
          parse_ok: validated.ok,
          parse_reason: validated.ok ? null : validated.reason,
          salvage_response_chars: validated.ok
            ? 0
            : (validated.salvage_response_text?.length ?? 0),
          content_chars: content.length,
          finish_reason: luna.finish_reason ?? null,
          provider_prompt_tokens: dbg?.prompt_tokens ?? null,
          completion_tokens: dbg?.completion_tokens ?? null,
          reasoning_tokens: dbg?.reasoning_tokens ?? null,
          cached_tokens: dbg?.cached_tokens ?? null,
          generation_id: dbg?.generation_id ?? null,
          tokens_used_total: luna.tokens_used ?? null,
        }),
      );
    }
    if (!validated.ok) {
      return {
        ok: false,
        reason: validated.reason,
        detail: validated.detail,
        ...(validated.salvage_response_text
          ? { salvage_response_text: validated.salvage_response_text }
          : {}),
        ...(validated.salvage_suggested_replies?.length === 3
          ? { salvage_suggested_replies: validated.salvage_suggested_replies }
          : {}),
        primary_partial: validated.primary_partial,
        ...(validated.failure_audit
          ? { failure_audit: validated.failure_audit }
          : failureAuditFields({
              stage: "not_attempted",
              status: "not_required",
            })),
        profile,
        call_meta,
        answer_interpretation_context,
      };
    }
    return {
      ok: true,
      output: validated.output,
      ...(validated.preference_error
        ? { preference_error: validated.preference_error }
        : {}),
      profile,
      call_meta: { ...call_meta, model_status: "model_success" },
      answer_interpretation_context,
    };
  } catch (e) {
    logPrimaryQaPayloadDiagnostics(
      buildPrimaryPayloadDiagRecord({
        phase: "invoke_error",
        correlation,
        locale,
        metrics: payloadBuild.metrics,
        audit: payloadBuild.audit,
        error_kind: "openrouter_failed",
      }),
    );
    return fail(
      "openrouter_failed",
      e instanceof Error ? e.message : String(e),
    );
  }
}
