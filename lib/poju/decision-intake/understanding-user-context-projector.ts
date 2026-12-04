/**
 * Deterministic USER context projector for DI2 Understanding (I1–I6).
 * Does not mutate adaptive-turn ranked candidate arrays; sorts a copy only.
 */

import type { DecisionContext } from "@/lib/poju/decision-context/types";
import {
  formatReportPurposeForPrompt,
  naturalLanguageReportPurposeForDirs,
} from "@/lib/poju/decision-intake/investigation-report-map";
import {
  personalProfileContextForPrompt,
  type PersonalProfileContext,
} from "@/lib/poju/decision-intake/personal-profile-context";
import type {
  DecisionBlueprint,
  UnderstandingState,
} from "@/lib/poju/decision-intake/types";
import type { POJUSessionState } from "@/lib/poju/types";
import type { UnderstandingPayloadCandidate } from "./understanding-context-payload";

/** Forbidden machine-map substrings in candidate prose (I5). */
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
  status: "available" | "none" | "incomplete";
  relevant_traits: Array<{
    trait: string;
    basis_ref?: string;
    relevance?: string;
    [key: string]: unknown;
  }>;
};

export type ProjectedTurnControl = {
  can_ask: boolean;
  must_ask: boolean;
  readiness_status: string | null;
  unresolved_conflict: boolean;
  current_user_message_id: string | null;
  current_intake_layer: string | null;
};

export type ProjectedUnderstandingUserContext = {
  language: string;
  init_only: boolean;
  decision_question_raw: string;
  current_user_message: { id: string | null; text: string };
  conversation_history: ProjectedHistoryTurn[];
  turn_control: ProjectedTurnControl;
  legal_candidates: ProjectedLegalCandidate[];
  /** Pre-sort legal id set for audit / tests (order of builder return). */
  legal_candidate_ids_presort: string[];
  decision_blueprint: Record<string, unknown> | null;
  decision_context: Record<string, unknown> | null;
  understanding_state: Record<string, unknown> | null;
  personal_profile: ProjectedPersonalProfile;
};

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
  // Skip empty energy_matrix / UI placeholder rows without dropping real dialogue.
  if (clientId && /energy_matrix|placeholder|ui_empty/i.test(clientId)) return true;
  return trimmed.length === 0;
}

/**
 * Full chronological history with turn_id; excludes current message by ID only.
 */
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
  // Last resort: strip machine lines from any leftover concat.
  const cleaned = fallback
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
  return cleaned;
}

/**
 * Copy + deterministic sort by candidate_id. Asserts set equality with input.
 * Never mutates the builder's ranked array (I2).
 */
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

function projectDefinition(def: DecisionContext["definition"] | undefined) {
  if (!def) return null;
  return {
    decision_question: def.decision_question,
    concrete_event: def.concrete_event,
    desired_outcome: def.desired_outcome,
    stakes: def.stakes,
    goal_priorities: [...(def.goal_priorities ?? [])],
    unacceptable_outcomes: [...(def.unacceptable_outcomes ?? [])],
  };
}

function projectDecisionContext(
  dc: DecisionContext | null | undefined,
): Record<string, unknown> | null {
  if (!dc) return null;
  const reality_facts = (dc.reality_facts ?? []).map((f) => ({
    fact_id: f.fact_id,
    statement: f.statement,
    status: f.status,
    verification_level: f.verification_level,
    fact_roles: f.fact_roles ? [...f.fact_roles] : undefined,
    related_dir_ids: f.related_dir_ids ? [...f.related_dir_ids] : undefined,
    source_turn_id: f.source_turn_id,
    user_confirmed: f.user_confirmed,
    corrects_fact_ids: f.corrects_fact_ids ? [...f.corrects_fact_ids] : undefined,
  }));

  const constraints = (dc.constraints ?? []).map((c) => ({
    constraint_id: c.constraint_id,
    statement: c.statement,
    category: c.category,
    status: c.status,
    verification_level: c.verification_level,
    rigidity: c.rigidity,
    related_dir_ids: c.related_dir_ids ? [...c.related_dir_ids] : undefined,
    source_turn_id: c.source_turn_id,
    user_confirmed: c.user_confirmed,
  }));

  const openConflicts = (dc.conflicts ?? []).filter(
    (c) => c.state === "open" || c.state === "unresolved_in_final",
  );
  const conflicts = openConflicts.map((c) => ({
    conflict_id: c.conflict_id,
    conflict_field: c.conflict_field,
    statements_snapshot: [...(c.statements_snapshot ?? [])],
    fact_ids: [...(c.fact_ids ?? [])],
    source_refs: (c.source_refs ?? []).map((r) => ({
      fact_id: r.fact_id,
      source_stage: r.source_stage,
      source_turn_id: r.source_turn_id,
    })),
    state: c.state,
    affects_preferred_path: c.affects_preferred_path,
    user_confirmation: c.user_confirmation,
  }));

  const activeHypotheses = (dc.hypotheses ?? []).filter(
    (h) => h.state !== "rejected",
  );
  const hypotheses = activeHypotheses.map((h) => ({
    hypothesis_id: h.hypothesis_id,
    statement: h.statement,
    state: h.state,
    related_dir_ids: [...(h.related_dir_ids ?? [])],
    supporting_evidence: [...(h.supporting_evidence ?? [])],
    counter_evidence: [...(h.counter_evidence ?? [])],
    validation_need: h.validation_need,
  }));

  const explicit_na_evidence = (dc.explicit_na_evidence ?? []).map((e) => {
    const base: Record<string, unknown> = {
      evidence_id: e.evidence_id,
      target: e.target,
      na_condition_code: e.na_condition_code,
      evidence_type: e.evidence_type,
      revoked: e.revoked,
    };
    if (e.target === "dir") base.dir_id = e.dir_id;
    if (e.target === "ddr") base.ddr_id = e.ddr_id;
    if ("source_ref" in e) base.source_ref = e.source_ref;
    if ("system_basis" in e) base.system_basis = e.system_basis;
    return base;
  });

  const explicit_na_classifications = (dc.explicit_na_classifications ?? []).map(
    (c) => ({
      classification_id: c.classification_id,
      dir_id: c.dir_id,
      na_condition_code: c.na_condition_code,
      authority: c.authority,
      declaration_action_id: c.declaration_action_id,
      declaration_turn_id: c.declaration_turn_id,
      revoked: c.revoked,
      source_ref: c.source_ref,
    }),
  );

  const out: Record<string, unknown> = {
    context_id: dc.context_id,
    version: dc.version,
    status: dc.status,
    definition: projectDefinition(dc.definition),
    reality_facts,
    constraints,
  };
  if (hypotheses.length) out.hypotheses = hypotheses;
  if (conflicts.length) out.conflicts = conflicts;
  if (explicit_na_evidence.length) out.explicit_na_evidence = explicit_na_evidence;
  if (explicit_na_classifications.length) {
    out.explicit_na_classifications = explicit_na_classifications;
  }
  if (dc.information_boundaries?.length) {
    out.information_boundaries = [...dc.information_boundaries];
  }
  return out;
}

function projectBlueprint(
  bp: DecisionBlueprint | null | undefined,
): Record<string, unknown> | null {
  if (!bp) return null;
  return {
    blueprint_id: bp.blueprint_id,
    blueprint_version: bp.blueprint_version,
    decision_question: bp.decision_question,
    definition_snapshot: projectDefinition(bp.definition_snapshot),
    dir_ids: [...(bp.dir_ids ?? [])],
    ddr_ids: bp.ddr_ids ? [...bp.ddr_ids] : undefined,
    topic_tags: bp.topic_tags ? [...bp.topic_tags] : undefined,
    page_07_emit: bp.page_07_emit,
    scope_source: bp.scope_source,
    scope_locked: bp.scope_locked,
    directions: (bp.directions ?? []).map((d) => ({
      direction_id: d.direction_id,
      label: d.label,
      dir_ids: [...d.dir_ids],
      priority: d.priority,
    })),
  };
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((x): x is string => typeof x === "string")
    : [];
}

function projectUnderstandingState(
  u: UnderstandingState | null | undefined,
): Record<string, unknown> | null {
  if (!u) return null;
  const cu = u.current_understanding ?? {
    summary: "",
    decision_question: null,
    confirmed_briefs: [],
    unconfirmed_briefs: [],
    analysis_briefs: [],
    conflict_briefs: [],
    confidence: "low" as const,
  };
  return {
    understanding_id: u.understanding_id,
    context_id: u.context_id,
    context_version: u.context_version,
    blueprint_version: u.blueprint_version,
    current_understanding: {
      summary: cu.summary,
      decision_question: cu.decision_question,
      confirmed_briefs: asStringArray(cu.confirmed_briefs),
      unconfirmed_briefs: asStringArray(cu.unconfirmed_briefs),
      analysis_briefs: asStringArray(cu.analysis_briefs),
      conflict_briefs: asStringArray(cu.conflict_briefs),
      confidence: cu.confidence,
    },
    current_intake_layer: u.current_intake_layer ?? null,
    understood: {
      items: (u.understood?.items ?? []).map((it) => ({
        dir_id: it.dir_id,
        label: it.label,
        fact_ids: asStringArray(it.fact_ids),
        status: it.status,
        user_confirmed_any: it.user_confirmed_any,
      })),
    },
    need_to_understand: {
      items: (u.need_to_understand?.items ?? []).map((it) => {
        if (it.kind === "dir_based") {
          return {
            kind: it.kind,
            dir_id: it.dir_id,
            ddr_ids: asStringArray(it.ddr_ids),
            direction_id: it.direction_id,
            priority: it.priority,
            why: it.why,
            missing_content: it.missing_content,
            gap_type: it.gap_type,
            must_continue: it.must_continue,
            may_affect_p5_ranking: it.may_affect_p5_ranking,
          };
        }
        return {
          kind: it.kind,
          ddr_id: it.ddr_id,
          source_code: it.source_code,
          source_state: it.source_state,
          priority: it.priority,
          why: it.why,
          gap_type: it.gap_type,
          must_continue: it.must_continue,
          may_affect_p5_ranking: it.may_affect_p5_ranking,
          user_askable: it.user_askable,
        };
      }),
    },
    personal_pattern_insight: u.personal_pattern_insight,
    answered_pending_confirmation: u.answered_pending_confirmation
      ? {
          items: (u.answered_pending_confirmation.items ?? []).map((it) => ({
            dir_id: it.dir_id,
            label: it.label,
            fact_ids: asStringArray(it.fact_ids),
            answer_statuses: asStringArray(it.answer_statuses),
            information_boundary: it.information_boundary,
          })),
        }
      : undefined,
  };
}

/**
 * I6: trait selection via helper, then hard whitelist for USER.
 */
export function projectPersonalProfileForUser(
  profile: PersonalProfileContext,
  opts: { decision_question: string; locale: string },
): ProjectedPersonalProfile {
  if (profile.personalization_incomplete) {
    return { status: "incomplete", relevant_traits: [] };
  }
  const raw = personalProfileContextForPrompt(profile, opts);
  const traitsRaw = Array.isArray(raw.relevant_traits)
    ? (raw.relevant_traits as Array<Record<string, unknown>>)
    : [];
  const relevant_traits = traitsRaw.map((t) => {
    const trait = String(t.trait ?? t.text ?? "").trim();
    const row: ProjectedPersonalProfile["relevant_traits"][number] = {
      trait: trait || "trait",
    };
    if (typeof t.basis_ref === "string" && t.basis_ref) {
      row.basis_ref = t.basis_ref;
    }
    if (typeof t.relevance === "string" && t.relevance) {
      row.relevance = t.relevance;
    }
    return row;
  });
  if (relevant_traits.length === 0) {
    return { status: "none", relevant_traits: [] };
  }
  return { status: "available", relevant_traits };
}

export function projectUnderstandingUserContext(input: {
  locale: string;
  init_only: boolean;
  user_statement: string;
  understanding: UnderstandingState;
  legal_candidates: UnderstandingPayloadCandidate[];
  profile: PersonalProfileContext;
  session: POJUSessionState;
  /**
   * Effective ask permission — must equal readinessCanAsk from
   * generateDecisionUnderstandingTurn (I1).
   */
  readiness_can_ask: boolean;
  /** AdaptiveTurnInput.source_turn_id pipe (I4). */
  current_user_message_id?: string | null;
}): ProjectedUnderstandingUserContext {
  const current_user_message_id =
    typeof input.current_user_message_id === "string" &&
    input.current_user_message_id.trim()
      ? input.current_user_message_id.trim()
      : null;

  const original_question =
    input.session.original_question ||
    input.understanding.current_understanding.decision_question ||
    "";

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
  };

  return {
    language: languageCode(input.locale),
    init_only: input.init_only,
    decision_question_raw: original_question,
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
    decision_blueprint: projectBlueprint(input.session.decision_blueprint),
    decision_context: projectDecisionContext(input.session.decision_context),
    understanding_state: projectUnderstandingState(input.understanding),
    personal_profile: projectPersonalProfileForUser(input.profile, {
      decision_question: original_question,
      locale: input.locale,
    }),
  };
}
