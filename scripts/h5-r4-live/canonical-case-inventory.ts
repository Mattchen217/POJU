/**
 * DI21-H H5-R4 — Canonical 57-case Live inventory (SSOT).
 * Shared by the Live runner and language-review finalize. Do not fork lists.
 */
export const H5R4_TOTAL_CASES = 57 as const;

/**
 * Exact ordered inventory of Live case_id values.
 * Order matches the Live runner construction order.
 */
export const H5R4_CANONICAL_CASE_IDS = [
  // H5-R1 goal/topic accept × 4 locales
  "en_r1_goal_accept",
  "es_r1_goal_accept",
  "fr_r1_goal_accept",
  "zh_r1_goal_accept",
  "en_r1_topic_accept",
  "es_r1_topic_accept",
  "fr_r1_topic_accept",
  "zh_r1_topic_accept",
  // H5-R1 resolution samples
  "en_r1_goal_decline",
  "es_r1_goal_uncertain",
  "fr_r1_goal_revise",
  "zh_r1_goal_unrelated",
  // H5-R2 select_role × 4
  "en_r2_select_role",
  "es_r2_select_role",
  "fr_r2_select_role",
  "zh_r2_select_role",
  // H5-R2 pending-answer extras
  "en_r2_explicit",
  "en_r2_estimated",
  "en_r2_cannot_determine",
  "es_r2_confirm_constraint",
  "es_r2_keep_estimate",
  "fr_r2_still_uncertain",
  "fr_r2_definition_as_fact",
  "fr_r2_refuse",
  "zh_r2_unrelated",
  "zh_r2_unclear",
  // H5-R3 intake valid_answer × 4
  "en_r3_valid_answer",
  "es_r3_valid_answer",
  "fr_r3_valid_answer",
  "zh_r3_valid_answer",
  // H5-R3 intake kind samples
  "en_r3_valid_unknown",
  "en_r3_invalid_off_topic",
  "es_r3_valid_declined",
  "es_r3_invalid_unusable",
  "fr_r3_valid_skip",
  "fr_r3_valid_correction",
  "zh_r3_valid_uncertain",
  // H5-R3 initial topic × 4
  "en_r3_initial_topic",
  "es_r3_initial_topic",
  "fr_r3_initial_topic",
  "zh_r3_initial_topic",
  // H5-R3 insight / unresolved × 4 locales
  "en_r3_insight_mismatch",
  "en_r3_unresolved_aspect",
  "es_r3_insight_mismatch",
  "es_r3_unresolved_aspect",
  "fr_r3_insight_mismatch",
  "fr_r3_unresolved_aspect",
  "zh_r3_insight_mismatch",
  "zh_r3_unresolved_aspect",
  // Conflict select × 4
  "en_r3_conflict_select",
  "es_r3_conflict_select",
  "fr_r3_conflict_select",
  "zh_r3_conflict_select",
  // Conflict safety
  "en_r3_conflict_uncertain",
  "es_r3_conflict_unrelated",
  "fr_r3_conflict_neither",
  "zh_r3_conflict_ambiguous",
] as const;

export type H5R4CanonicalCaseId = (typeof H5R4_CANONICAL_CASE_IDS)[number];

export function assertCanonicalInventoryShape(): void {
  if (H5R4_CANONICAL_CASE_IDS.length !== H5R4_TOTAL_CASES) {
    throw new Error(
      `H5R4 canonical inventory length ${H5R4_CANONICAL_CASE_IDS.length} !== ${H5R4_TOTAL_CASES}`,
    );
  }
  const set = new Set<string>(H5R4_CANONICAL_CASE_IDS);
  if (set.size !== H5R4_TOTAL_CASES) {
    throw new Error("H5R4 canonical inventory has duplicate case_id values");
  }
}

/**
 * Compare a runner/finalize case_id list to the canonical inventory.
 * Order-insensitive for set equality; also reports duplicates.
 */
export function compareToCanonicalInventory(
  caseIds: readonly string[],
): { ok: boolean; notes: string[] } {
  const notes: string[] = [];
  assertCanonicalInventoryShape();
  const seen = new Set<string>();
  for (const id of caseIds) {
    if (seen.has(id)) notes.push(`duplicate_case_id:${id}`);
    seen.add(id);
  }
  if (caseIds.length !== H5R4_TOTAL_CASES) {
    notes.push(
      `case_count_mismatch:got=${caseIds.length}:expected=${H5R4_TOTAL_CASES}`,
    );
  }
  for (const id of H5R4_CANONICAL_CASE_IDS) {
    if (!seen.has(id)) notes.push(`canonical_missing:${id}`);
  }
  for (const id of seen) {
    if (!(H5R4_CANONICAL_CASE_IDS as readonly string[]).includes(id)) {
      notes.push(`canonical_extra:${id}`);
    }
  }
  return { ok: notes.length === 0, notes };
}
