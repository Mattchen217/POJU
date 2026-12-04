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

export type WaitCopySelectInput = {
  /** True when this is the first substantive decision question of the session. */
  is_first_decision_turn: boolean;
  user_message: string;
  /** User picked one of the previous assistant's suggested options (3-choose-1). */
  picked_suggested_option: boolean;
  /**
   * Last assistant turn posed a clarification / next_question the user is answering.
   * Chip or free text both qualify for clarification_answer when true.
   */
  answering_clarification: boolean;
  /** DI2 current_intake_layer when available. */
  intake_layer?: string | null;
  /** Count of RealityFacts / DC items already accumulated (local session). */
  reality_fact_count?: number;
  /** Count of understood items when available. */
  understood_item_count?: number;
};
