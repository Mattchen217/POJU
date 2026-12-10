/**
 * Q&A fixed wait-copy library — types & timing SSOT.
 * User-visible only; not model hidden-reasoning transcription.
 */

import type { AppLocale } from "@/lib/prompts/language-directive";

export const QA_WAIT_COPY_TOTAL_MS = 60_000;
export const QA_WAIT_COPY_RECORD_MS = 2_000;
export const QA_WAIT_COPY_INITIAL_LINE_MS = 7_500;
export const QA_WAIT_COPY_SIMPLE_LINE_MS = 11_600;
export const QA_WAIT_COPY_STANDARD_LINE_MS = 7_250;
export const QA_WAIT_COPY_COMPLEX_LINE_MS = 5_800;

export type WaitCopyComplexity = "initial" | "simple" | "standard" | "complex";

/** Canonical group ids matching product instruction. */
export type WaitCopyGroupId =
  | "initial"
  | "choice_selection" // A
  | "clarification_answer" // B
  | "free_input" // C
  | "add_constraint" // D
  | "correct_information" // E
  | "change_goal" // F
  | "compare_options" // G
  | "information_conflict" // H
  | "challenge_previous_analysis" // I
  | "expand_previous_analysis" // J
  | "deep_synthesis"; // K

export type WaitCopyLine = {
  text: string;
  duration_ms: number;
};

export type WaitCopyScript = {
  group_id: WaitCopyGroupId;
  complexity: WaitCopyComplexity;
  lines: WaitCopyLine[];
};

export type WaitCopyLocale = AppLocale;

/**
 * Select inputs: prefer real DI2 / DC / AQE session fields; regex only as weak fallback.
 * Never invent pending tasks that are not on the session.
 */
export type WaitCopySelectInput = {
  /** True when this is the first substantive decision question of the session. */
  is_first_decision_turn: boolean;
  user_message: string;
  /** User picked one of the previous assistant's suggested options (3-choose-1). */
  picked_suggested_option: boolean;
  /**
   * Last assistant turn posed a clarification / next_question the user is answering.
   * Chip or free text both qualify when true (and no stronger DI2 pending kind applies).
   */
  answering_clarification: boolean;
  /** Understanding/delivery “补充并修正” cue captured at send. */
  gate_supplement?: boolean;
  /** DI2 current_intake_layer when available. */
  intake_layer?: string | null;
  /** Understanding readiness verdict when available. */
  readiness_verdict?: string | null;
  /** Count of RealityFacts / DC items already accumulated (local session). */
  reality_fact_count?: number;
  /** Count of understood items when available. */
  understood_item_count?: number;
  /** Active pending_answer_resolution with unresolved items. */
  pending_answer_resolution?: boolean;
  /** semantic_kind of the resolving / first unresolved answer item. */
  pending_answer_semantic_kind?:
    | "reality_fact"
    | "constraint"
    | "definition_patch"
    | null;
  /** Active pending_intake_control. */
  pending_intake_control?: boolean;
  /** Kind of the resolving / first pending intake-control item. */
  pending_intake_control_kind?:
    | "unresolved_aspect"
    | "goal_change"
    | "insight_mismatch"
    | "topic_reassessment"
    | null;
  /** last_sent_question.conflict_clarification present. */
  conflict_clarification?: boolean;
  /** last_sent_question.dir_ids (prior authorized ask). */
  last_sent_dir_ids?: string[];
  /** Prior plan collection_mode === clarification (when present). */
  clarification_collection_mode?: boolean;
};
