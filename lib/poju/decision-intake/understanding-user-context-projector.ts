/**
 * USER context projector for DI2 Understanding.
 * Full local chart + full DC / Blueprint / UnderstandingState / history.
 * Code serializes; it does not semantically filter metaphysics relevance.
 * Legal candidates remain readiness-filtered and neutrally sorted for ask auth.
 */

import {
  fourPillarsAgreeWithDetail,
  reconcileStructuredFourPillars,
} from "@/lib/calculations/build-profile-structured";
import type { DecisionContext } from "@/lib/poju/decision-context/types";
import {
  formatReportPurposeForPrompt,
  naturalLanguageReportPurposeForDirs,
} from "@/lib/poju/decision-intake/investigation-report-map";
import type { PersonalProfileContext } from "@/lib/poju/decision-intake/personal-profile-context";
import type {
  DecisionBlueprint,
  UnderstandingState,
} from "@/lib/poju/decision-intake/types";
import type { POJUSessionState } from "@/lib/poju/types";
import {
  buildPfaSemanticProjection,
  type PfaAllowedTerm,
  type PfaSemanticInterpretation,
} from "@/lib/poju/decision-intake/pfa-semantic-projection";
import {
  resolveMessageProvenance,
  shouldOmitHistoryContentForPrimary,
  type ConversationProvenance,
} from "./conversation-provenance";
import {
  computeMustAsk,
  projectReportInformationNeedsForPrimary,
  type ProjectedReportNeed,
} from "./report-need-primary-contract";
import type { UnderstandingPayloadCandidate } from "./understanding-context-payload";

/** Forbidden machine-map substrings in candidate prose. */
export const FORBIDDEN_CANDIDATE_PROSE_MARKERS = [
  "need:",
  "units=",
  "source=",
  "necessity=",
  "ask=",
  "missing=",
  "sufficient_when=",
  "ask_now_reason",
] as const;

export type ProjectedHistoryTurn = {
  role: "user" | "assistant";
  content: string;
  timestamp: string | null;
  turn_id: string | null;
  provenance: ConversationProvenance;
};

export type ProjectedLegalCandidate = {
  candidate_id: string;
  direction_id?: string;
  dir_ids: string[];
  ddr_ids?: string[];
  need_ids?: string[];
  fact_role_codes?: string[];
  intake_layer?: string | null;
  report_page_ids?: string[];
  report_section_ids?: string[];
  missing_info: string;
  expected_info: string;
  decision_value: string;
  evidence_requirements?: string;
  why_it_matters: string;
  sufficient_when_zh?: string;
};

export type ProjectedPersonalProfile = {
  /** available = any usable local chart module; incomplete = birth claimed but empty; none = no chart. */
  status: "available" | "none" | "incomplete";
  profile_hash: string | null;
  calculated_at: string | null;
  data_availability: PersonalProfileContext["data_availability"];
  field_coverage: PersonalProfileContext["field_coverage"];
  /** Full local BaZi structured object (cloned). */
  structured: PersonalProfileContext["structured"];
  /** Full local Ziwei closed-set text. */
  ziwei_closed_set: string | null;
  /**
   * Code-owned semantic split of chart concepts / elements / relations.
   * Prefer this over re-parsing Chinese connective prose in structured.*.
   */
  semantic_interpretation?: PfaSemanticInterpretation;
  /** Turn whitelist of SSOT term_ids the model may reference. */
  allowed_term_manifest?: PfaAllowedTerm[];
};

export type ProjectedTurnControl = {
  /** Code allows asking this turn (budget / readiness). */
  can_ask: boolean;
  /**
   * Code-confirmed forced investigation obligation (Blueprint-eligible open
   * blocking dirs / open conflict). Must NOT equal can_ask merely because
   * candidates exist (DI21-H H2). H5-R5-R3: not bound to a ranked pool.
   */
  must_ask: boolean;
  readiness_status: string | null;
  unresolved_conflict: boolean;
  current_user_message_id: string | null;
  current_intake_layer: string | null;
  scope_locked: boolean | null;
};

export type ProjectedUnderstandingUserContext = {
  language: string;
  init_only: boolean;
  initial_decision_question: string;
  decision_question_current: string;
  current_user_message: { id: string | null; text: string };
  conversation_history: ProjectedHistoryTurn[];
  turn_control: ProjectedTurnControl;
  /**
   * Understanding / chart paths may still project a pool.
   * Ordinary Primary USER omits this field entirely (H5-R5-R3).
   */
  legal_candidates?: ProjectedLegalCandidate[];
  legal_candidate_ids_presort?: string[];
  report_information_needs: {
    report_information_needs_version: string;
    needs: ProjectedReportNeed[];
  };
  /**
   * @deprecated H5-R5-R3 — never set on ordinary Primary USER.
   * Understanding-only legacy marker when a pool is still projected.
   */
  investigation_selection_bound_to_legal_candidates?: boolean;
  decision_blueprint: DecisionBlueprint | null;
  decision_context: DecisionContext | null;
  understanding_state: UnderstandingState | null;
  personal_profile: ProjectedPersonalProfile;
};

function losslessClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function resolveCurrentDecisionQuestion(input: {
  session: POJUSessionState;
  understanding?: UnderstandingState | null;
}): string {
  const fromDc =
    input.session.decision_context?.definition?.decision_question?.trim() || "";
  if (fromDc) return fromDc;
  const fromBp = input.session.decision_blueprint?.decision_question?.trim() || "";
  if (fromBp) return fromBp;
  const fromUnderstanding =
    input.understanding?.current_understanding?.decision_question?.trim() || "";
  if (fromUnderstanding) return fromUnderstanding;
  return (input.session.original_question ?? "").trim();
}

export function resolveInitialDecisionQuestion(session: POJUSessionState): string {
  return (session.original_question ?? "").trim();
}

function languageCode(locale: string): string {
  const lang = locale.toLowerCase();
  if (lang.startsWith("zh")) return "zh";
  if (lang.startsWith("es")) return "es";
  if (lang.startsWith("fr")) return "fr";
  if (lang.startsWith("de")) return "de";
  return "en";
}

function isEmptyUiPlaceholder(content: string, clientId: string | null): boolean {
  const trimmed = content.trim();
  if (trimmed.length > 0) return false;
  if (clientId && /energy_matrix|placeholder|ui_empty/i.test(clientId)) return true;
  return trimmed.length === 0;
}

export function projectConversationHistory(
  session: POJUSessionState,
  currentUserMessageId: string | null,
): ProjectedHistoryTurn[] {
  const out: ProjectedHistoryTurn[] = [];
  for (const m of session.messages ?? []) {
    if (m.role !== "user" && m.role !== "assistant") continue;
    if (m.is_rejected) continue;
    const client_id = typeof m.client_id === "string" ? m.client_id : null;
    const content = String(m.content ?? "");
    if (
      currentUserMessageId &&
      client_id &&
      client_id === currentUserMessageId
    ) {
      continue;
    }
    const provenance = resolveMessageProvenance(m);
    // PFA display mirrors: keep provenance row, never send PFA body to Primary.
    // Do this before empty-placeholder skip so empty PFA shells are not dropped.
    if (shouldOmitHistoryContentForPrimary(provenance)) {
      out.push({
        role: m.role as "user" | "assistant",
        content: "",
        timestamp: typeof m.timestamp === "string" ? m.timestamp : null,
        turn_id: client_id,
        provenance,
      });
      continue;
    }
    if (isEmptyUiPlaceholder(content, client_id)) continue;
    out.push({
      role: m.role as "user" | "assistant",
      content,
      timestamp: typeof m.timestamp === "string" ? m.timestamp : null,
      turn_id: client_id,
      provenance,
    });
  }
  return out;
}

function cleanWhyItMatters(
  dirIds: string[],
  locale: string,
  fallback: string,
): string {
  const nl = naturalLanguageReportPurposeForDirs(dirIds, locale).trim();
  if (nl) return nl;
  return fallback
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      const lower = line.toLowerCase();
      return !FORBIDDEN_CANDIDATE_PROSE_MARKERS.some((m) =>
        lower.includes(m.toLowerCase()),
      );
    })
    .join(" · ")
    .trim();
}

export function projectLegalCandidatesNeutral(
  legal: UnderstandingPayloadCandidate[],
  locale: string,
): {
  projected: ProjectedLegalCandidate[];
  presort_ids: string[];
} {
  const presort_ids = legal.map((c) => c.candidate_id);
  const sorted = [...legal].sort((a, b) =>
    a.candidate_id.localeCompare(b.candidate_id),
  );
  const projected: ProjectedLegalCandidate[] = sorted.map((c) => {
    const purpose = formatReportPurposeForPrompt(c.dir_ids ?? [], locale);
    const why = cleanWhyItMatters(
      c.dir_ids ?? [],
      locale,
      typeof c.why_it_matters === "string" ? c.why_it_matters : "",
    );
    const row: ProjectedLegalCandidate = {
      candidate_id: c.candidate_id,
      dir_ids: [...(c.dir_ids ?? [])],
      missing_info: String(c.missing_info ?? ""),
      expected_info: String(c.expected_info ?? ""),
      decision_value: String(c.decision_value ?? ""),
      why_it_matters: why,
    };
    if (typeof c.direction_id === "string" && c.direction_id) {
      row.direction_id = c.direction_id;
    }
    if (Array.isArray(c.ddr_ids) && c.ddr_ids.length) {
      row.ddr_ids = [...c.ddr_ids];
    }
    const needIds = Array.isArray(c.need_ids)
      ? c.need_ids.map((id) => String(id)).filter(Boolean)
      : [];
    if (needIds.length) row.need_ids = needIds;
    const roleCodes = Array.isArray(c.fact_role_codes)
      ? c.fact_role_codes.map((id) => String(id)).filter(Boolean)
      : [];
    if (roleCodes.length) row.fact_role_codes = roleCodes;
    const intake =
      typeof c.intake_layer === "string"
        ? c.intake_layer
        : purpose.intake_layer;
    if (intake) row.intake_layer = intake;
    const pages = Array.isArray(c.report_page_ids)
      ? c.report_page_ids.map((id) => String(id))
      : purpose.report_pages;
    if (pages?.length) row.report_page_ids = [...pages];
    const sections = Array.isArray(c.report_section_ids)
      ? c.report_section_ids
      : purpose.report_section_ids;
    if (sections?.length) row.report_section_ids = [...sections];
    if (typeof c.evidence_requirements === "string" && c.evidence_requirements) {
      row.evidence_requirements = c.evidence_requirements;
    } else if (purpose.required_precondition) {
      row.evidence_requirements = "user_evidence_required";
    }
    const sufficientLines = (purpose.need_ssot_lines ?? [])
      .map((line) => {
        const m = /sufficient_when=([^·]+)/.exec(line);
        return m?.[1]?.trim() || "";
      })
      .filter(Boolean);
    if (sufficientLines.length) {
      row.sufficient_when_zh = sufficientLines.join(" · ");
    }
    return row;
  });

  const post = new Set(projected.map((c) => c.candidate_id));
  const pre = new Set(presort_ids);
  if (post.size !== pre.size || [...pre].some((id) => !post.has(id))) {
    throw new Error("legal_candidate_set_mismatch_after_neutral_sort");
  }
  return { projected, presort_ids };
}

/**
 * Full local chart projection — no relevant_traits / buildQaRelevantTraits filter.
 * Partial module availability must not wipe the other module.
 */
export function projectPersonalProfileForUser(
  profile: PersonalProfileContext,
  locale = "en",
): ProjectedPersonalProfile {
  const structured = profile.structured
    ? reconcileStructuredFourPillars(losslessClone(profile.structured))
    : null;
  if (structured && !fourPillarsAgreeWithDetail(structured)) {
    throw new Error("pfa_four_pillars_conflict_after_reconcile");
  }
  const ziwei_closed_set = profile.ziwei_closed_set?.trim()
    ? profile.ziwei_closed_set
    : null;
  const hasStructured = Boolean(
    structured &&
      (structured.day_master?.trim() ||
        structured.four_pillars?.day ||
        structured.pattern?.trim()),
  );
  const hasZiwei = Boolean(ziwei_closed_set);
  let status: ProjectedPersonalProfile["status"];
  if (hasStructured || hasZiwei) {
    status = "available";
  } else if (profile.personalization_incomplete) {
    status = "incomplete";
  } else {
    status = "none";
  }
  const projection = buildPfaSemanticProjection({
    structured,
    locale,
    ziwei_closed_set,
  });
  return {
    status,
    profile_hash: profile.profile_hash,
    calculated_at: profile.calculated_at,
    data_availability: { ...profile.data_availability },
    field_coverage: { ...profile.field_coverage },
    structured,
    ziwei_closed_set,
    semantic_interpretation: projection.semantic_interpretation,
    allowed_term_manifest: projection.allowed_term_manifest,
  };
}

export function projectUnderstandingUserContext(input: {
  locale: string;
  init_only: boolean;
  user_statement: string;
  understanding: UnderstandingState;
  legal_candidates: UnderstandingPayloadCandidate[];
  profile: PersonalProfileContext;
  session: POJUSessionState;
  readiness_can_ask: boolean;
  current_user_message_id?: string | null;
  /**
   * H5-R5-R3: ordinary Primary USER — omit legal_candidates pool and bind flag;
   * must_ask uses Blueprint-eligible blocking dirs (not ranked pool intersection).
   */
  omit_legal_candidates_for_primary?: boolean;
}): ProjectedUnderstandingUserContext {
  const current_user_message_id =
    typeof input.current_user_message_id === "string" &&
    input.current_user_message_id.trim()
      ? input.current_user_message_id.trim()
      : null;

  const initial_decision_question = resolveInitialDecisionQuestion(input.session);
  const decision_question_current = resolveCurrentDecisionQuestion({
    session: input.session,
    understanding: input.understanding,
  });

  const forPrimary = input.omit_legal_candidates_for_primary === true;
  const { projected, presort_ids } = forPrimary
    ? { projected: [] as ProjectedLegalCandidate[], presort_ids: [] as string[] }
    : projectLegalCandidatesNeutral(input.legal_candidates, input.locale);

  const unresolved_conflict = Boolean(
    input.session.decision_context?.conflicts?.some(
      (c) => c.state === "open" || c.state === "unresolved_in_final",
    ),
  );

  const can_ask = input.readiness_can_ask === true;
  const must_ask = forPrimary
    ? computeMustAsk({
        can_ask,
        understanding: input.understanding,
        unresolved_conflict,
        blueprint: input.session.decision_blueprint,
        dc: input.session.decision_context,
      })
    : (() => {
        const legalDirIds = new Set<string>();
        for (const c of projected) {
          for (const id of c.dir_ids) legalDirIds.add(id);
        }
        return computeMustAsk({
          can_ask,
          understanding: input.understanding,
          legal_candidate_dir_ids: legalDirIds,
          unresolved_conflict,
          blueprint: input.session.decision_blueprint,
          dc: input.session.decision_context,
        });
      })();
  const turn_control: ProjectedTurnControl = {
    can_ask,
    must_ask,
    readiness_status: input.understanding.readiness?.verdict ?? null,
    unresolved_conflict,
    current_user_message_id,
    current_intake_layer: input.understanding.current_intake_layer ?? null,
    scope_locked:
      typeof input.session.decision_blueprint?.scope_locked === "boolean"
        ? input.session.decision_blueprint.scope_locked
        : null,
  };

  const report_information_needs = projectReportInformationNeedsForPrimary({
    dc: input.session.decision_context,
    blueprint: input.session.decision_blueprint,
  });

  const base: ProjectedUnderstandingUserContext = {
    language: languageCode(input.locale),
    init_only: input.init_only,
    initial_decision_question,
    decision_question_current,
    current_user_message: {
      id: current_user_message_id,
      text: input.user_statement,
    },
    conversation_history: projectConversationHistory(
      input.session,
      current_user_message_id,
    ),
    turn_control,
    report_information_needs,
    decision_blueprint: input.session.decision_blueprint
      ? losslessClone(input.session.decision_blueprint)
      : null,
    decision_context: input.session.decision_context
      ? losslessClone(input.session.decision_context)
      : null,
    understanding_state: losslessClone(input.understanding),
    personal_profile: projectPersonalProfileForUser(
      input.profile,
      input.locale,
    ),
  };

  if (forPrimary) {
    return base;
  }
  return {
    ...base,
    legal_candidates: projected,
    legal_candidate_ids_presort: presort_ids,
    investigation_selection_bound_to_legal_candidates: true,
  };
}
