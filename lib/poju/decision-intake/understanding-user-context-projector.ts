/**
 * USER context projector for DI2 Understanding.
 * Full local chart + full DC / Blueprint / UnderstandingState / history.
 * Code serializes; it does not semantically filter metaphysics relevance.
 * Legal candidates remain readiness-filtered and neutrally sorted for ask auth.
 */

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
};

export type ProjectedLegalCandidate = {
  candidate_id: string;
  direction_id?: string;
  dir_ids: string[];
  ddr_ids?: string[];
  intake_layer?: string | null;
  report_section_ids?: string[];
  missing_info: string;
  expected_info: string;
  decision_value: string;
  evidence_requirements?: string;
  why_it_matters: string;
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
};

export type ProjectedTurnControl = {
  can_ask: boolean;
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
  legal_candidates: ProjectedLegalCandidate[];
  legal_candidate_ids_presort: string[];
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
    if (isEmptyUiPlaceholder(content, client_id)) continue;
    out.push({
      role: m.role as "user" | "assistant",
      content,
      timestamp: typeof m.timestamp === "string" ? m.timestamp : null,
      turn_id: client_id,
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
    const intake =
      typeof c.intake_layer === "string"
        ? c.intake_layer
        : purpose.intake_layer;
    if (intake) row.intake_layer = intake;
    const sections = Array.isArray(c.report_section_ids)
      ? c.report_section_ids
      : purpose.report_section_ids;
    if (sections?.length) row.report_section_ids = [...sections];
    if (typeof c.evidence_requirements === "string" && c.evidence_requirements) {
      row.evidence_requirements = c.evidence_requirements;
    } else if (purpose.required_precondition) {
      row.evidence_requirements = "user_evidence_required";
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
): ProjectedPersonalProfile {
  const structured = profile.structured
    ? losslessClone(profile.structured)
    : null;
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
  return {
    status,
    profile_hash: profile.profile_hash,
    calculated_at: profile.calculated_at,
    data_availability: { ...profile.data_availability },
    field_coverage: { ...profile.field_coverage },
    structured,
    ziwei_closed_set,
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

  const { projected, presort_ids } = projectLegalCandidatesNeutral(
    input.legal_candidates,
    input.locale,
  );

  const unresolved_conflict = Boolean(
    input.session.decision_context?.conflicts?.some(
      (c) => c.state === "open" || c.state === "unresolved_in_final",
    ),
  );

  const can_ask = input.readiness_can_ask === true;
  const turn_control: ProjectedTurnControl = {
    can_ask,
    must_ask: can_ask,
    readiness_status: input.understanding.readiness?.verdict ?? null,
    unresolved_conflict,
    current_user_message_id,
    current_intake_layer: input.understanding.current_intake_layer ?? null,
    scope_locked:
      typeof input.session.decision_blueprint?.scope_locked === "boolean"
        ? input.session.decision_blueprint.scope_locked
        : null,
  };

  return {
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
    legal_candidates: projected,
    legal_candidate_ids_presort: presort_ids,
    decision_blueprint: input.session.decision_blueprint
      ? losslessClone(input.session.decision_blueprint)
      : null,
    decision_context: input.session.decision_context
      ? losslessClone(input.session.decision_context)
      : null,
    understanding_state: losslessClone(input.understanding),
    personal_profile: projectPersonalProfileForUser(input.profile),
  };
}
