/**
 * DI21 Primary USER — combinatorial lossless projection candidates (R2-B / R2-B-FU1).
 *
 * Pure post-compaction transforms. Offline-only: production request construction,
 * barrels, compactors, and existing tests must not import this module.
 *
 * Input is always the existing production compacted USER. The original object
 * is never mutated. No module-level mutable cache.
 */

import { buildOpenRouterResponsesBody } from "../../llm/openrouter-responses";
import { projectPrimaryDefinitionRefs } from "./primary-qa-definition-ref-projection";
import {
  REPORT_INFORMATION_NEEDS,
  REPORT_INFORMATION_NEEDS_VERSION,
} from "./report-information-needs.v1";

export const PRIMARY_NEED_ROW_TABLE_VERSION =
  "di21.primary.need.row.v1" as const;
export const PRIMARY_COVERAGE_ROW_TABLE_VERSION =
  "di21.primary.coverage.row.v1" as const;

export const PRIMARY_NEED_ROW_READING_NOTE =
  "Offline candidate V3: report_information_needs.needs is encoded as need_row_table {version, fields, rows}. Read each row by the ordered fields list. Restore objects before applying Need rules. Do not drop null, false, empty arrays, or missing keys.";

export const PRIMARY_COVERAGE_ROW_READING_NOTE =
  "Offline candidate V4: understanding_state.report_coverage.items may contain coverage_row_table groups for consecutive items with identical field structure. Expand each group by its fields list before applying coverage rules. Original item order is preserved.";

const MIN_SHARE_UTF16_LENGTH = 80;
const SSOT_NEED_COUNT = 51;
const OFFLINE_SESSION_ID = "offline_synth";
const OFFLINE_MODEL = "openai/gpt-6-luna-pro";

const PENDING_CONTEXT_KEYS = [
  "pending_control_context",
  "pending_answer_context",
  "conflict_clarification_context",
] as const;

const NEED_BLOCK_KEYS = [
  "report_information_needs_version",
  "needs",
] as const;

const COVERAGE_BASE_FIELDS = [
  "page_id",
  "section_id",
  "ddr_id",
  "status",
  "missing_dir_ids",
  "asks_user",
] as const;

const COVERAGE_OPTIONAL_FIELDS = ["unit_id", "need_ids", "resolution"] as const;

/**
 * Production projected Need key order from projectReportInformationNeedsForPrimary.
 * Homogeneous captured USER objects must match this list exactly.
 */
export const PRODUCTION_PROJECTED_NEED_FIELDS = [
  "need_id",
  "served_by_units",
  "collection_cluster",
  "description_zh",
  "why_it_matters_zh",
  "source_kind",
  "necessity",
  "decision_materiality",
  "ask_policy",
  "applicability",
  "readiness_effect",
  "missing_behavior",
  "sufficient_when_zh",
  "dir_ids",
  "related_ddr_ids",
  "fact_role_refs",
  "code_applicability_active",
  "user_ask_eligible",
  "formal_selection_eligible",
  "formal_selection_block_reason",
  "fact_summary",
] as const;

export type LosslessVariant =
  | "v0"
  | "v1"
  | "v2"
  | "v3"
  | "v4"
  | "v5"
  | "v3_only"
  | "v4_only"
  | "v34_only";

export type LosslessHitCounts = {
  v1_definition_refs: number;
  v2_aic_fact_refs: number;
  v2_aic_constraint_refs: number;
  v3_need_rows: number;
  v4_coverage_groups: number;
};

export type LosslessProjectionResult = {
  user: Record<string, unknown>;
  reading_note: string | null;
  accepted: boolean;
  hits: LosslessHitCounts;
};

export type LosslessProjectOptions = {
  developerPrompt?: string;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isNonNegativeSafeInteger(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isPrimitiveShareString(value: unknown): value is string {
  return typeof value === "string";
}

function pendingContextBlocksProjection(
  baseline: Readonly<Record<string, unknown>>,
): boolean {
  for (const key of PENDING_CONTEXT_KEYS) {
    if (hasOwn(baseline, key) && baseline[key] != null) {
      return true;
    }
  }
  return false;
}

function emptyHits(): LosslessHitCounts {
  return {
    v1_definition_refs: 0,
    v2_aic_fact_refs: 0,
    v2_aic_constraint_refs: 0,
    v3_need_rows: 0,
    v4_coverage_groups: 0,
  };
}

function utf8ByteLength(text: string, encoder: TextEncoder): number {
  return encoder.encode(text).length;
}

function identityResult(
  baseline: Record<string, unknown>,
): LosslessProjectionResult {
  return {
    user: baseline,
    reading_note: null,
    accepted: false,
    hits: emptyHits(),
  };
}

function versionsAligned(user: Readonly<Record<string, unknown>>): boolean {
  const dc = user.decision_context;
  const blueprint = user.decision_blueprint;
  const understanding = user.understanding_state;
  if (!isPlainObject(dc) || !isPlainObject(blueprint) || !isPlainObject(understanding)) {
    return false;
  }
  if (
    !isNonEmptyString(dc.context_id) ||
    !isNonEmptyString(blueprint.context_id) ||
    !isNonEmptyString(understanding.context_id)
  ) {
    return false;
  }
  if (
    dc.context_id !== blueprint.context_id ||
    dc.context_id !== understanding.context_id
  ) {
    return false;
  }
  if (
    !isNonNegativeSafeInteger(dc.version) ||
    !isNonNegativeSafeInteger(blueprint.blueprint_version) ||
    !isNonNegativeSafeInteger(understanding.context_version) ||
    !isNonNegativeSafeInteger(understanding.blueprint_version)
  ) {
    return false;
  }
  if (understanding.context_version !== dc.version) return false;
  if (understanding.blueprint_version !== blueprint.blueprint_version) {
    return false;
  }
  return true;
}

function aicVersionsAligned(user: Readonly<Record<string, unknown>>): boolean {
  if (!versionsAligned(user)) return false;
  const aic = user.answer_interpretation_context;
  const dc = user.decision_context;
  const blueprint = user.decision_blueprint;
  const understanding = user.understanding_state;
  if (
    !isPlainObject(aic) ||
    !isPlainObject(dc) ||
    !isPlainObject(blueprint) ||
    !isPlainObject(understanding)
  ) {
    return false;
  }
  if (
    !isNonEmptyString(aic.context_id) ||
    !isNonNegativeSafeInteger(aic.context_version) ||
    !isNonNegativeSafeInteger(aic.blueprint_version)
  ) {
    return false;
  }
  return (
    aic.context_id === dc.context_id &&
    aic.context_id === understanding.context_id &&
    aic.context_version === dc.version &&
    aic.context_version === understanding.context_version &&
    aic.blueprint_version === blueprint.blueprint_version &&
    aic.blueprint_version === understanding.blueprint_version
  );
}

function uniqueIdIndex(
  rows: unknown,
  idKey: "fact_id" | "constraint_id",
): Map<string, number> | null {
  if (!Array.isArray(rows)) return null;
  const index = new Map<string, number>();
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!isPlainObject(row)) return null;
    const id = row[idKey];
    if (!isNonEmptyString(id)) return null;
    if (index.has(id)) return null;
    index.set(id, i);
  }
  return index;
}

function factRefPath(index: number): string {
  return `decision_context.reality_facts.${index}.statement`;
}

function constraintRefPath(index: number): string {
  return `decision_context.constraints.${index}.statement`;
}

function countV1Hits(
  baseline: Record<string, unknown>,
  projected: Record<string, unknown>,
): number {
  const beforeBp = baseline.decision_blueprint;
  const afterBp = projected.decision_blueprint;
  if (!isPlainObject(beforeBp) || !isPlainObject(afterBp)) return 0;
  const before = beforeBp.definition_snapshot;
  const after = afterBp.definition_snapshot;
  if (!isPlainObject(before) || !isPlainObject(after)) return 0;
  let hits = 0;
  if (
    typeof before.concrete_event === "string" &&
    isPlainObject(after.concrete_event) &&
    after.concrete_event.ref === "decision_context.definition.concrete_event"
  ) {
    hits += 1;
  }
  if (
    typeof before.decision_question === "string" &&
    isPlainObject(after.decision_question) &&
    after.decision_question.ref ===
      "decision_context.definition.decision_question"
  ) {
    hits += 1;
  }
  return hits;
}

function applyV1(user: Record<string, unknown>): {
  user: Record<string, unknown>;
  hits: number;
} {
  const projected = projectPrimaryDefinitionRefs(user);
  return { user: projected, hits: countV1Hits(user, projected) };
}

function applyV2(user: Record<string, unknown>): {
  user: Record<string, unknown>;
  factHits: number;
  constraintHits: number;
} {
  if (pendingContextBlocksProjection(user) || !aicVersionsAligned(user)) {
    return { user, factHits: 0, constraintHits: 0 };
  }
  const aic = user.answer_interpretation_context;
  const dc = user.decision_context;
  if (!isPlainObject(aic) || !isPlainObject(dc)) {
    return { user, factHits: 0, constraintHits: 0 };
  }

  const dcFacts = dc.reality_facts;
  const dcConstraints = dc.constraints;
  const aicFacts = aic.related_reality_facts;
  const aicConstraints = aic.related_constraints;
  const dcFactIndex = uniqueIdIndex(dcFacts, "fact_id");
  const dcConstraintIndex = uniqueIdIndex(dcConstraints, "constraint_id");
  const aicFactIndex = uniqueIdIndex(aicFacts, "fact_id");
  const aicConstraintIndex = uniqueIdIndex(aicConstraints, "constraint_id");

  let nextFacts: unknown[] | null = null;
  let factHits = 0;
  if (
    Array.isArray(aicFacts) &&
    Array.isArray(dcFacts) &&
    dcFactIndex &&
    aicFactIndex
  ) {
    const cloned = aicFacts.slice();
    for (let i = 0; i < cloned.length; i += 1) {
      const row = cloned[i];
      if (!isPlainObject(row)) continue;
      const factId = row.fact_id;
      if (!isNonEmptyString(factId)) continue;
      const dcIdx = dcFactIndex.get(factId);
      if (dcIdx === undefined) continue;
      const dcRow = dcFacts[dcIdx];
      if (!isPlainObject(dcRow)) continue;
      const source = row.statement;
      const target = dcRow.statement;
      if (!isPrimitiveShareString(source) || !isPrimitiveShareString(target)) {
        continue;
      }
      if (
        source.length < MIN_SHARE_UTF16_LENGTH ||
        target.length < MIN_SHARE_UTF16_LENGTH
      ) {
        continue;
      }
      if (source !== target) continue;
      cloned[i] = { ...row, statement: { ref: factRefPath(dcIdx) } };
      factHits += 1;
    }
    if (factHits > 0) nextFacts = cloned;
  }

  let nextConstraints: unknown[] | null = null;
  let constraintHits = 0;
  if (
    Array.isArray(aicConstraints) &&
    Array.isArray(dcConstraints) &&
    dcConstraintIndex &&
    aicConstraintIndex
  ) {
    const cloned = aicConstraints.slice();
    for (let i = 0; i < cloned.length; i += 1) {
      const row = cloned[i];
      if (!isPlainObject(row)) continue;
      const constraintId = row.constraint_id;
      if (!isNonEmptyString(constraintId)) continue;
      const dcIdx = dcConstraintIndex.get(constraintId);
      if (dcIdx === undefined) continue;
      const dcRow = dcConstraints[dcIdx];
      if (!isPlainObject(dcRow)) continue;
      const source = row.statement;
      const target = dcRow.statement;
      if (!isPrimitiveShareString(source) || !isPrimitiveShareString(target)) {
        continue;
      }
      if (
        source.length < MIN_SHARE_UTF16_LENGTH ||
        target.length < MIN_SHARE_UTF16_LENGTH
      ) {
        continue;
      }
      if (source !== target) continue;
      cloned[i] = { ...row, statement: { ref: constraintRefPath(dcIdx) } };
      constraintHits += 1;
    }
    if (constraintHits > 0) nextConstraints = cloned;
  }

  if (factHits === 0 && constraintHits === 0) {
    return { user, factHits: 0, constraintHits: 0 };
  }

  const nextAic: Record<string, unknown> = { ...aic };
  if (nextFacts) nextAic.related_reality_facts = nextFacts;
  if (nextConstraints) nextAic.related_constraints = nextConstraints;
  return {
    user: { ...user, answer_interpretation_context: nextAic },
    factHits,
    constraintHits,
  };
}

function keysInOrder(obj: Record<string, unknown>): string[] {
  return Object.keys(obj);
}

function sameKeyOrder(actual: string[], expected: readonly string[]): boolean {
  if (actual.length !== expected.length) return false;
  for (let i = 0; i < expected.length; i += 1) {
    if (actual[i] !== expected[i]) return false;
  }
  return true;
}

function sameOrderedKeys(actual: string[], expected: readonly string[]): boolean {
  return sameKeyOrder(actual, expected);
}

function needsMatchCurrentSsot(
  block: Record<string, unknown>,
): block is Record<string, unknown> & { needs: Array<Record<string, unknown>> } {
  if (!sameOrderedKeys(keysInOrder(block), NEED_BLOCK_KEYS)) return false;
  if (block.report_information_needs_version !== REPORT_INFORMATION_NEEDS_VERSION) {
    return false;
  }
  const needs = block.needs;
  if (!Array.isArray(needs) || needs.length !== SSOT_NEED_COUNT) return false;
  if (needs.length !== REPORT_INFORMATION_NEEDS.length) return false;
  for (let i = 0; i < needs.length; i += 1) {
    const row = needs[i];
    if (!isPlainObject(row)) return false;
    if (!sameKeyOrder(keysInOrder(row), PRODUCTION_PROJECTED_NEED_FIELDS)) {
      return false;
    }
    if (row.need_id !== REPORT_INFORMATION_NEEDS[i]?.need_id) return false;
  }
  return true;
}

function applyV3(user: Record<string, unknown>): {
  user: Record<string, unknown>;
  hits: number;
  reading_note: string | null;
} {
  const block = user.report_information_needs;
  if (!isPlainObject(block)) {
    return { user, hits: 0, reading_note: null };
  }
  if (hasOwn(block, "need_row_table")) {
    return { user, hits: 0, reading_note: null };
  }
  if (!needsMatchCurrentSsot(block)) {
    return { user, hits: 0, reading_note: null };
  }
  const needs = block.needs;
  const fields = [...PRODUCTION_PROJECTED_NEED_FIELDS];
  const rows = needs.map((need) => fields.map((field) => need[field]));
  const nextBlock: Record<string, unknown> = {
    report_information_needs_version: block.report_information_needs_version,
    need_row_table: {
      version: PRIMARY_NEED_ROW_TABLE_VERSION,
      fields,
      rows,
    },
  };
  return {
    user: { ...user, report_information_needs: nextBlock },
    hits: rows.length,
    reading_note: PRIMARY_NEED_ROW_READING_NOTE,
  };
}

function coverageKeysAreCompact(keys: string[]): boolean {
  if (keys.length < COVERAGE_BASE_FIELDS.length) return false;
  for (let i = 0; i < COVERAGE_BASE_FIELDS.length; i += 1) {
    if (keys[i] !== COVERAGE_BASE_FIELDS[i]) return false;
  }
  let optionalCursor = 0;
  for (let i = COVERAGE_BASE_FIELDS.length; i < keys.length; i += 1) {
    const key = keys[i]!;
    let found = -1;
    for (let j = optionalCursor; j < COVERAGE_OPTIONAL_FIELDS.length; j += 1) {
      if (COVERAGE_OPTIONAL_FIELDS[j] === key) {
        found = j;
        break;
      }
    }
    if (found < 0) return false;
    optionalCursor = found + 1;
  }
  return true;
}

function isCoverageGroup(value: unknown): boolean {
  return isPlainObject(value) && hasOwn(value, "coverage_row_table");
}

function applyV4(user: Record<string, unknown>): {
  user: Record<string, unknown>;
  hits: number;
  reading_note: string | null;
} {
  const understanding = user.understanding_state;
  if (!isPlainObject(understanding) || !isPlainObject(understanding.report_coverage)) {
    return { user, hits: 0, reading_note: null };
  }
  const coverage = understanding.report_coverage;
  const items = coverage.items;
  if (!Array.isArray(items) || items.length === 0) {
    return { user, hits: 0, reading_note: null };
  }
  if (items.some((item) => isCoverageGroup(item))) {
    return { user, hits: 0, reading_note: null };
  }

  const nextItems: unknown[] = [];
  let groups = 0;
  let i = 0;
  while (i < items.length) {
    const current = items[i];
    if (!isPlainObject(current)) {
      return { user, hits: 0, reading_note: null };
    }
    const fields = keysInOrder(current);
    if (!coverageKeysAreCompact(fields)) {
      return { user, hits: 0, reading_note: null };
    }
    let j = i + 1;
    while (j < items.length) {
      const peek = items[j];
      if (!isPlainObject(peek)) {
        return { user, hits: 0, reading_note: null };
      }
      const peekFields = keysInOrder(peek);
      if (!coverageKeysAreCompact(peekFields)) {
        return { user, hits: 0, reading_note: null };
      }
      if (!sameOrderedKeys(peekFields, fields)) {
        break;
      }
      j += 1;
    }
    const runLength = j - i;
    if (runLength >= 2) {
      const rows: unknown[][] = [];
      for (let k = i; k < j; k += 1) {
        const rowObj = items[k] as Record<string, unknown>;
        rows.push(fields.map((field) => rowObj[field]));
      }
      nextItems.push({
        coverage_row_table: {
          version: PRIMARY_COVERAGE_ROW_TABLE_VERSION,
          fields: [...fields],
          rows,
        },
      });
      groups += 1;
    } else {
      nextItems.push(current);
    }
    i = j;
  }

  if (groups === 0) {
    return { user, hits: 0, reading_note: null };
  }

  const nextCoverage: Record<string, unknown> = {
    ...coverage,
    items: nextItems,
  };
  const nextUnderstanding: Record<string, unknown> = {
    ...understanding,
    report_coverage: nextCoverage,
  };
  return {
    user: { ...user, understanding_state: nextUnderstanding },
    hits: groups,
    reading_note: PRIMARY_COVERAGE_ROW_READING_NOTE,
  };
}

function combineNotes(a: string | null, b: string | null): string | null {
  if (a && b) return `${a}\n${b}`;
  return a ?? b;
}

function promptWithNote(developerPrompt: string, note: string | null): string {
  return note ? `${developerPrompt}\n${note}` : developerPrompt;
}

export function buildOfflinePrimaryResponsesBody(input: {
  developerPrompt: string;
  user: Record<string, unknown>;
  readingNote?: string | null;
}): Record<string, unknown> {
  return buildOpenRouterResponsesBody({
    model: OFFLINE_MODEL,
    messages: [
      {
        role: "system",
        content: promptWithNote(input.developerPrompt, input.readingNote ?? null),
      },
      { role: "user", content: JSON.stringify(input.user) },
    ],
    max_output_tokens: 20_000,
    temperature: 0.2,
    json_mode: true,
    reasoning: { effort: "high", summary: "auto" },
    session_id: OFFLINE_SESSION_ID,
  });
}

function candidateHasNetGain(input: {
  baseline: Record<string, unknown>;
  candidate: Record<string, unknown>;
  encoder: TextEncoder;
  developerPrompt?: string;
  baselineNote: string | null;
  candidateNote: string | null;
}): boolean {
  const baselineJson = JSON.stringify(input.baseline);
  const candidateJson = JSON.stringify(input.candidate);
  const baselineBytes = utf8ByteLength(baselineJson, input.encoder);
  const candidateBytes = utf8ByteLength(candidateJson, input.encoder);
  if (!(candidateBytes < baselineBytes && candidateJson.length <= baselineJson.length)) {
    return false;
  }
  if (!input.developerPrompt) {
    return input.candidateNote == null;
  }
  const baselineBody = JSON.stringify(
    buildOfflinePrimaryResponsesBody({
      developerPrompt: input.developerPrompt,
      user: input.baseline,
      readingNote: input.baselineNote,
    }),
  );
  const candidateBody = JSON.stringify(
    buildOfflinePrimaryResponsesBody({
      developerPrompt: input.developerPrompt,
      user: input.candidate,
      readingNote: input.candidateNote,
    }),
  );
  const baselinePrompt = promptWithNote(input.developerPrompt, input.baselineNote);
  const candidatePrompt = promptWithNote(input.developerPrompt, input.candidateNote);
  if (
    !(
      utf8ByteLength(candidatePrompt, input.encoder) + candidateBytes <
      utf8ByteLength(baselinePrompt, input.encoder) + baselineBytes
    )
  ) {
    return false;
  }
  return utf8ByteLength(candidateBody, input.encoder) < utf8ByteLength(baselineBody, input.encoder);
}

function applyVariant(
  baseline: Record<string, unknown>,
  variant: LosslessVariant,
): {
  user: Record<string, unknown>;
  reading_note: string | null;
  hits: LosslessHitCounts;
} {
  const hits = emptyHits();
  if (variant === "v0") {
    return { user: baseline, reading_note: null, hits };
  }

  let current = baseline;
  let note: string | null = null;

  const useV1 = variant === "v1" || variant === "v2" || variant === "v5";
  const useV2 = variant === "v2" || variant === "v5";
  const useV3 =
    variant === "v3" ||
    variant === "v3_only" ||
    variant === "v34_only" ||
    variant === "v5";
  const useV4 =
    variant === "v4" ||
    variant === "v4_only" ||
    variant === "v34_only" ||
    variant === "v5";

  if (useV1) {
    const v1 = applyV1(current);
    current = v1.user;
    hits.v1_definition_refs = v1.hits;
  }
  if (useV2) {
    const v2 = applyV2(current);
    current = v2.user;
    hits.v2_aic_fact_refs = v2.factHits;
    hits.v2_aic_constraint_refs = v2.constraintHits;
  }
  if (useV3) {
    const v3 = applyV3(current);
    current = v3.user;
    hits.v3_need_rows = v3.hits;
    note = combineNotes(note, v3.reading_note);
  }
  if (useV4) {
    const v4 = applyV4(current);
    current = v4.user;
    hits.v4_coverage_groups = v4.hits;
    note = combineNotes(note, v4.reading_note);
  }

  return { user: current, reading_note: note, hits };
}

/**
 * Build one offline candidate without the final net-gain gate.
 * Used only by offline measurement so rejected candidates can still be sized.
 */
export function buildPrimaryLosslessCandidate(
  baseline: Readonly<Record<string, unknown>>,
  variant: LosslessVariant,
): {
  user: Record<string, unknown>;
  reading_note: string | null;
  hits: LosslessHitCounts;
} {
  if (!isPlainObject(baseline) || variant === "v0") {
    return {
      user: baseline as Record<string, unknown>,
      reading_note: null,
      hits: emptyHits(),
    };
  }
  return applyVariant(baseline as Record<string, unknown>, variant);
}

/**
 * Project one offline candidate. Returns the original baseline reference when
 * the candidate is not accepted after the single final net-gain check.
 */
export function projectPrimaryLosslessCandidate(
  baseline: Readonly<Record<string, unknown>>,
  variant: LosslessVariant,
  opts: LosslessProjectOptions = {},
): LosslessProjectionResult {
  if (!isPlainObject(baseline)) {
    return identityResult(baseline as Record<string, unknown>);
  }
  const original = baseline as Record<string, unknown>;
  if (variant === "v0") {
    return identityResult(original);
  }

  let encoder: TextEncoder;
  try {
    encoder = new TextEncoder();
  } catch {
    return identityResult(original);
  }

  const built = applyVariant(original, variant);
  if (built.user === original) {
    return identityResult(original);
  }

  const needsRequestCompare =
    built.reading_note != null ||
    variant === "v3" ||
    variant === "v4" ||
    variant === "v5" ||
    variant === "v3_only" ||
    variant === "v4_only" ||
    variant === "v34_only";

  if (
    !candidateHasNetGain({
      baseline: original,
      candidate: built.user,
      encoder,
      developerPrompt: needsRequestCompare ? opts.developerPrompt : undefined,
      baselineNote: null,
      candidateNote: built.reading_note,
    })
  ) {
    return identityResult(original);
  }

  return {
    user: built.user,
    reading_note: built.reading_note,
    accepted: true,
    hits: built.hits,
  };
}
