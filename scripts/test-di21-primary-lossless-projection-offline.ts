/**
 * DI21 Primary lossless projection — offline acceptance and input composition.
 *
 *   node --require ./scripts/fixtures/register-server-only.cjs --import tsx scripts/test-di21-primary-lossless-projection-offline.ts
 *
 * Synthetic fixtures only. No Live / Luna / OpenRouter / replay / benchmark.
 * Network is blocked before any project module that could enter transport.
 */

import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import dns from "node:dns";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { join } from "node:path";

const OFFLINE_BLOCK = "di21_primary_lossless_offline_network_blocked";

function denyNetwork(): never {
  throw new Error(OFFLINE_BLOCK);
}

function installOfflineNetworkGuard(): void {
  const g = globalThis as typeof globalThis & {
    fetch?: typeof fetch;
    XMLHttpRequest?: unknown;
  };
  g.fetch = denyNetwork as typeof fetch;
  if ("XMLHttpRequest" in g) {
    g.XMLHttpRequest = denyNetwork;
  }
  const proto = net.Socket.prototype as net.Socket & {
    connect: (...args: unknown[]) => unknown;
  };
  proto.connect = denyNetwork as typeof proto.connect;
  (net as unknown as { connect: typeof denyNetwork }).connect = denyNetwork;
  (tls as unknown as { connect: typeof denyNetwork }).connect = denyNetwork;
  (http as unknown as { request: typeof denyNetwork; get: typeof denyNetwork }).request =
    denyNetwork;
  (http as unknown as { get: typeof denyNetwork }).get = denyNetwork;
  (https as unknown as { request: typeof denyNetwork; get: typeof denyNetwork }).request =
    denyNetwork;
  (https as unknown as { get: typeof denyNetwork }).get = denyNetwork;
  (dns as unknown as { lookup: typeof denyNetwork; resolve: typeof denyNetwork }).lookup =
    denyNetwork;
  (dns as unknown as { resolve: typeof denyNetwork }).resolve = denyNetwork;
}

installOfflineNetworkGuard();

let passed = 0;
let failed = 0;

async function check(label: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    if (err instanceof Error) console.error(err.message);
    else console.error("non_error_failure");
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function sha256Text(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

function measureText(text: string): { utf16: number; utf8: number } {
  return { utf16: text.length, utf8: utf8Bytes(text) };
}

function jsonMeasure(value: unknown): { utf16: number; utf8: number } {
  return measureText(JSON.stringify(value));
}

function deepEqualSafe(actual: unknown, expected: unknown): boolean {
  if (Object.is(actual, expected)) return true;
  if (typeof actual !== typeof expected) return false;
  if (actual === null || expected === null) return actual === expected;
  if (typeof actual !== "object") return false;
  if (Array.isArray(actual) || Array.isArray(expected)) {
    if (!Array.isArray(actual) || !Array.isArray(expected)) return false;
    if (actual.length !== expected.length) return false;
    return actual.every((item, i) => deepEqualSafe(item, expected[i]));
  }
  const a = actual as Record<string, unknown>;
  const b = expected as Record<string, unknown>;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (let i = 0; i < aKeys.length; i += 1) {
    const key = aKeys[i]!;
    if (key !== bKeys[i]) return false;
    if (!deepEqualSafe(a[key], b[key])) return false;
  }
  return true;
}

function assertJsonEqual(actual: unknown, expected: unknown, label: string): void {
  const left = JSON.stringify(actual);
  const right = JSON.stringify(expected);
  if (left !== right) {
    throw new Error(
      `${label}: json mismatch sha ${sha256Text(left)} vs ${sha256Text(right)} lens ${left.length}/${right.length}`,
    );
  }
}

function assertDeepEqualSafe(actual: unknown, expected: unknown, label: string): void {
  if (!deepEqualSafe(actual, expected)) {
    throw new Error(`${label}: deep structure mismatch`);
  }
  assertJsonEqual(actual, expected, label);
}

function deepFreeze<T>(value: T): T {
  if (!value || typeof value !== "object") return value;
  Object.freeze(value);
  for (const nested of Object.values(value as Record<string, unknown>)) {
    deepFreeze(nested);
  }
  return value;
}

function countEssayRefs(value: unknown): number {
  if (Array.isArray(value)) {
    return value.reduce((sum, item) => sum + countEssayRefs(item), 0);
  }
  if (isPlainObject(value)) {
    if (Object.keys(value).length === 1 && value.ref === "current_user_message.text") {
      return 1;
    }
    return Object.values(value).reduce((sum, item) => sum + countEssayRefs(item), 0);
  }
  return 0;
}

function isRefObject(value: unknown): value is { ref: string } {
  return isPlainObject(value) && Object.keys(value).length === 1 && typeof value.ref === "string";
}

/**
 * Independent restore contract. Must not import candidate-module field
 * constants as the sole expected-field authority.
 */
const INDEPENDENT_NEED_TABLE_VERSION = "di21.primary.need.row.v1";
const INDEPENDENT_COVERAGE_TABLE_VERSION = "di21.primary.coverage.row.v1";
const INDEPENDENT_SSOT_VERSION = "1";
const INDEPENDENT_NEED_COUNT = 51;
const INDEPENDENT_NEED_OUTER_KEYS = [
  "report_information_needs_version",
  "needs",
] as const;
const INDEPENDENT_NEED_TABLE_OUTER_KEYS = [
  "report_information_needs_version",
  "need_row_table",
] as const;
const INDEPENDENT_NEED_FIELDS = [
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
const INDEPENDENT_COVERAGE_BASE_FIELDS = [
  "page_id",
  "section_id",
  "ddr_id",
  "status",
  "missing_dir_ids",
  "asks_user",
] as const;
const INDEPENDENT_COVERAGE_OPTIONAL_FIELDS = [
  "unit_id",
  "need_ids",
  "resolution",
] as const;
const INDEPENDENT_TABLE_KEYS = ["version", "fields", "rows"] as const;
const INDEPENDENT_PLAIN_COMPAT_FIELDS = [
  "problem_understanding_assessment",
  "desired_outcome_assessment",
  "report_coverage_assessment",
  "current_intake_layer",
] as const;

function sameKeyList(actual: string[], expected: readonly string[]): boolean {
  if (actual.length !== expected.length) return false;
  return actual.every((key, i) => key === expected[i]);
}

function coverageKeysLegal(keys: string[]): boolean {
  if (keys.length < INDEPENDENT_COVERAGE_BASE_FIELDS.length) return false;
  for (let i = 0; i < INDEPENDENT_COVERAGE_BASE_FIELDS.length; i += 1) {
    if (keys[i] !== INDEPENDENT_COVERAGE_BASE_FIELDS[i]) return false;
  }
  let cursor = 0;
  for (let i = INDEPENDENT_COVERAGE_BASE_FIELDS.length; i < keys.length; i += 1) {
    const key = keys[i]!;
    let found = -1;
    for (let j = cursor; j < INDEPENDENT_COVERAGE_OPTIONAL_FIELDS.length; j += 1) {
      if (INDEPENDENT_COVERAGE_OPTIONAL_FIELDS[j] === key) {
        found = j;
        break;
      }
    }
    if (found < 0) return false;
    cursor = found + 1;
  }
  return true;
}

function snapshotAuthorities(user: Record<string, unknown>): {
  user: string;
  dc: string;
  blueprint: string;
  understanding: string;
} {
  return {
    user: JSON.stringify(user),
    dc: JSON.stringify(user.decision_context ?? null),
    blueprint: JSON.stringify(user.decision_blueprint ?? null),
    understanding: JSON.stringify(user.understanding_state ?? null),
  };
}

function parseFactRef(path: string): number | null {
  const prefix = "decision_context.reality_facts.";
  const suffix = ".statement";
  if (!path.startsWith(prefix) || !path.endsWith(suffix)) return null;
  const mid = path.slice(prefix.length, path.length - suffix.length);
  if (!/^(0|[1-9][0-9]*)$/.test(mid)) return null;
  return Number(mid);
}

function parseConstraintRef(path: string): number | null {
  const prefix = "decision_context.constraints.";
  const suffix = ".statement";
  if (!path.startsWith(prefix) || !path.endsWith(suffix)) return null;
  const mid = path.slice(prefix.length, path.length - suffix.length);
  if (!/^(0|[1-9][0-9]*)$/.test(mid)) return null;
  return Number(mid);
}

/**
 * Independent expander. Reads only the candidate's own targets / field tables.
 * Baseline is used only to decide original representation, never to refill values.
 */
function expandCandidateIndependently(
  baseline: Record<string, unknown>,
  candidate: Record<string, unknown>,
): Record<string, unknown> {
  const clone = cloneJson(candidate);

  const baseBp = baseline.decision_blueprint;
  const cloneBp = clone.decision_blueprint;
  if (isPlainObject(baseBp) && isPlainObject(cloneBp)) {
    const baseSnap = baseBp.definition_snapshot;
    const cloneSnap = cloneBp.definition_snapshot;
    const cloneDc = clone.decision_context;
    if (isPlainObject(baseSnap) && isPlainObject(cloneSnap) && isPlainObject(cloneDc)) {
      const definition = cloneDc.definition;
      if (isPlainObject(definition)) {
        for (const key of ["concrete_event", "decision_question"] as const) {
          if (isRefObject(baseSnap[key])) {
            if (JSON.stringify(cloneSnap[key]) !== JSON.stringify(baseSnap[key])) {
              throw new Error(`v1_existing_ref_mutated_${key}`);
            }
            continue;
          }
          const expected =
            key === "concrete_event"
              ? "decision_context.definition.concrete_event"
              : "decision_context.definition.decision_question";
          if (typeof baseSnap[key] === "string" && isRefObject(cloneSnap[key])) {
            if (cloneSnap[key].ref !== expected) {
              throw new Error(`v1_unexpected_ref_${key}`);
            }
            const target = definition[key];
            if (typeof target !== "string") {
              throw new Error(`v1_missing_target_${key}`);
            }
            cloneSnap[key] = target;
          }
        }
      }
    }
  }

  const baseAic = baseline.answer_interpretation_context;
  const cloneAic = clone.answer_interpretation_context;
  const cloneDc = clone.decision_context;
  if (isPlainObject(cloneAic) && isPlainObject(cloneDc)) {
    const aicFacts = cloneAic.related_reality_facts;
    const dcFacts = cloneDc.reality_facts;
    const baseFacts =
      isPlainObject(baseAic) && Array.isArray(baseAic.related_reality_facts)
        ? baseAic.related_reality_facts
        : [];
    if (Array.isArray(aicFacts) && Array.isArray(dcFacts)) {
      for (let i = 0; i < aicFacts.length; i += 1) {
        const row = aicFacts[i];
        const baseRow = baseFacts[i];
        if (!isPlainObject(row)) continue;
        if (isPlainObject(baseRow) && isRefObject(baseRow.statement)) {
          if (JSON.stringify(row.statement) !== JSON.stringify(baseRow.statement)) {
            throw new Error("v2_existing_fact_ref_mutated");
          }
          continue;
        }
        if (!isRefObject(row.statement)) continue;
        const idx = parseFactRef(row.statement.ref);
        if (idx == null || idx >= dcFacts.length) {
          throw new Error("v2_fact_ref_unreadable");
        }
        const targetRow = dcFacts[idx];
        if (!isPlainObject(targetRow) || typeof targetRow.statement !== "string") {
          throw new Error("v2_fact_target_not_direct_string");
        }
        if (targetRow.fact_id !== row.fact_id) {
          throw new Error("v2_fact_id_mismatch");
        }
        row.statement = targetRow.statement;
      }
    }
    const aicConstraints = cloneAic.related_constraints;
    const dcConstraints = cloneDc.constraints;
    const baseConstraints =
      isPlainObject(baseAic) && Array.isArray(baseAic.related_constraints)
        ? baseAic.related_constraints
        : [];
    if (Array.isArray(aicConstraints) && Array.isArray(dcConstraints)) {
      for (let i = 0; i < aicConstraints.length; i += 1) {
        const row = aicConstraints[i];
        const baseRow = baseConstraints[i];
        if (!isPlainObject(row)) continue;
        if (isPlainObject(baseRow) && isRefObject(baseRow.statement)) {
          if (JSON.stringify(row.statement) !== JSON.stringify(baseRow.statement)) {
            throw new Error("v2_existing_constraint_ref_mutated");
          }
          continue;
        }
        if (!isRefObject(row.statement)) continue;
        const idx = parseConstraintRef(row.statement.ref);
        if (idx == null || idx >= dcConstraints.length) {
          throw new Error("v2_constraint_ref_unreadable");
        }
        const targetRow = dcConstraints[idx];
        if (!isPlainObject(targetRow) || typeof targetRow.statement !== "string") {
          throw new Error("v2_constraint_target_not_direct_string");
        }
        if (targetRow.constraint_id !== row.constraint_id) {
          throw new Error("v2_constraint_id_mismatch");
        }
        row.statement = targetRow.statement;
      }
    }
  }

  const needsBlock = clone.report_information_needs;
  if (isPlainObject(needsBlock) && Object.prototype.hasOwnProperty.call(needsBlock, "need_row_table")) {
    if (Object.prototype.hasOwnProperty.call(needsBlock, "needs")) {
      throw new Error("v3_mixed_structure");
    }
    if (!sameKeyList(Object.keys(needsBlock), INDEPENDENT_NEED_TABLE_OUTER_KEYS)) {
      throw new Error("v3_outer_keys");
    }
    if (needsBlock.report_information_needs_version !== INDEPENDENT_SSOT_VERSION) {
      throw new Error("v3_ssot_version");
    }
    const table = needsBlock.need_row_table;
    if (!isPlainObject(table) || !sameKeyList(Object.keys(table), INDEPENDENT_TABLE_KEYS)) {
      throw new Error("v3_table_wrapper");
    }
    if (table.version !== INDEPENDENT_NEED_TABLE_VERSION) {
      throw new Error("v3_unknown_table_version");
    }
    if (!Array.isArray(table.fields) || !Array.isArray(table.rows)) {
      throw new Error("v3_table_shape");
    }
    const fields = table.fields;
    if (fields.some((field) => typeof field !== "string")) {
      throw new Error("v3_non_string_field");
    }
    if (!sameKeyList(fields as string[], INDEPENDENT_NEED_FIELDS)) {
      throw new Error("v3_field_contract");
    }
    if (table.rows.length !== INDEPENDENT_NEED_COUNT) {
      throw new Error("v3_need_count");
    }
    const needs = table.rows.map((row, rowIndex) => {
      if (!Array.isArray(row) || row.length !== fields.length) {
        throw new Error(`v3_row_length_${rowIndex}`);
      }
      const obj: Record<string, unknown> = {};
      for (let i = 0; i < fields.length; i += 1) {
        const key = fields[i] as string;
        if (Object.prototype.hasOwnProperty.call(obj, key)) {
          throw new Error("v3_duplicate_field");
        }
        if (!Object.prototype.hasOwnProperty.call(row, i)) {
          throw new Error("v3_missing_value");
        }
        obj[key] = row[i];
      }
      return obj;
    });
    clone.report_information_needs = {
      report_information_needs_version: needsBlock.report_information_needs_version,
      needs,
    };
    if (!sameKeyList(Object.keys(clone.report_information_needs as object), INDEPENDENT_NEED_OUTER_KEYS)) {
      throw new Error("v3_restored_outer_keys");
    }
  }

  const us = clone.understanding_state;
  if (isPlainObject(us) && isPlainObject(us.report_coverage) && Array.isArray(us.report_coverage.items)) {
    const hasGroup = us.report_coverage.items.some(
      (item) =>
        isPlainObject(item) &&
        Object.prototype.hasOwnProperty.call(item, "coverage_row_table"),
    );
    const expanded: unknown[] = [];
    for (const item of us.report_coverage.items) {
      if (isPlainObject(item) && Object.prototype.hasOwnProperty.call(item, "coverage_row_table")) {
        if (Object.keys(item).length !== 1) {
          throw new Error("v4_extra_wrapper_fields");
        }
        const table = item.coverage_row_table;
        if (!isPlainObject(table) || !sameKeyList(Object.keys(table), INDEPENDENT_TABLE_KEYS)) {
          throw new Error("v4_table_wrapper");
        }
        if (table.version !== INDEPENDENT_COVERAGE_TABLE_VERSION) {
          throw new Error("v4_unknown_table_version");
        }
        if (!Array.isArray(table.fields) || !Array.isArray(table.rows) || table.rows.length < 2) {
          throw new Error("v4_table_shape");
        }
        if (!coverageKeysLegal(table.fields as string[])) {
          throw new Error("v4_field_contract");
        }
        for (const row of table.rows) {
          if (!Array.isArray(row) || row.length !== table.fields.length) {
            throw new Error("v4_row_length");
          }
          const obj: Record<string, unknown> = {};
          for (let i = 0; i < table.fields.length; i += 1) {
            const key = table.fields[i];
            if (typeof key !== "string") throw new Error("v4_non_string_field");
            if (Object.prototype.hasOwnProperty.call(obj, key)) {
              throw new Error("v4_duplicate_field");
            }
            obj[key] = row[i];
          }
          expanded.push(obj);
        }
      } else if (isPlainObject(item)) {
        if (hasGroup && !coverageKeysLegal(Object.keys(item))) {
          throw new Error("v4_mixed_or_unknown_item");
        }
        expanded.push(item);
      } else if (hasGroup) {
        throw new Error("v4_damaged_item");
      } else {
        expanded.push(item);
      }
    }
    us.report_coverage = { ...us.report_coverage, items: expanded };
  }

  return clone;
}

function assertReversible(
  baseline: Record<string, unknown>,
  candidate: Record<string, unknown>,
  label: string,
): void {
  const expanded = expandCandidateIndependently(baseline, candidate);
  assertJsonEqual(expanded, baseline, `${label} stringify reverse`);
  assertDeepEqualSafe(expanded, baseline, `${label} deep reverse`);
}

function sourceHasNoProjectionImport(rel: string): void {
  const text = readFileSync(join(process.cwd(), rel), "utf8");
  if (
    text.includes("primary-qa-lossless-projection") ||
    text.includes("projectPrimaryLosslessCandidate") ||
    text.includes("buildPrimaryLosslessCandidate")
  ) {
    throw new Error(`${rel} unexpectedly references the lossless projector`);
  }
}

type SizePair = { utf16: number; utf8: number };

function sectionSizes(user: Record<string, unknown>): Record<string, SizePair> {
  const out: Record<string, SizePair> = {};
  for (const [key, value] of Object.entries(user)) {
    out[key] = jsonMeasure(value);
  }
  return out;
}

function nestedSizes(
  parent: unknown,
  keys: string[],
): Record<string, SizePair | null> {
  const out: Record<string, SizePair | null> = {};
  if (!isPlainObject(parent)) {
    for (const key of keys) out[key] = null;
    return out;
  }
  for (const key of keys) {
    out[key] = Object.prototype.hasOwnProperty.call(parent, key)
      ? jsonMeasure(parent[key])
      : null;
  }
  return out;
}

function historyStats(history: unknown): {
  count: number;
  content: SizePair;
  metadata: SizePair;
} {
  if (!Array.isArray(history)) {
    return {
      count: 0,
      content: { utf16: 0, utf8: 0 },
      metadata: { utf16: 0, utf8: 0 },
    };
  }
  let contentUtf16 = 0;
  let contentUtf8 = 0;
  const metaRows: unknown[] = [];
  for (const row of history) {
    if (!isPlainObject(row)) continue;
    const content = typeof row.content === "string" ? row.content : "";
    contentUtf16 += content.length;
    contentUtf8 += utf8Bytes(content);
    const meta = { ...row };
    delete meta.content;
    metaRows.push(meta);
  }
  return {
    count: history.length,
    content: { utf16: contentUtf16, utf8: contentUtf8 },
    metadata: jsonMeasure(metaRows),
  };
}

function countNewCandidateRefs(user: Record<string, unknown>): number {
  let n = 0;
  const bp = user.decision_blueprint;
  if (isPlainObject(bp) && isPlainObject(bp.definition_snapshot)) {
    for (const key of ["concrete_event", "decision_question"] as const) {
      const value = bp.definition_snapshot[key];
      if (
        isRefObject(value) &&
        (value.ref === "decision_context.definition.concrete_event" ||
          value.ref === "decision_context.definition.decision_question")
      ) {
        n += 1;
      }
    }
  }
  const aic = user.answer_interpretation_context;
  if (isPlainObject(aic)) {
    for (const key of ["related_reality_facts", "related_constraints"] as const) {
      const rows = aic[key];
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        if (isPlainObject(row) && isRefObject(row.statement)) n += 1;
      }
    }
  }
  return n;
}

function promptBlockSizes(prompt: string): Record<string, SizePair> {
  const markers: Array<[string, string]> = [
    ["persona_foundation", "## 本轮任务角色"],
    ["agent_work_protocol", "## 权威优先级"],
    ["ordinary_answer_interpretation", "## B · 理解更新"],
    ["need_assessment", "## B3 · investigation_path"],
    ["investigation_path", "## B3b · topic_hypothesis"],
    ["topic_classification", "## C · 正式提问"],
    ["natural_reply_and_language", "## 输出 JSON"],
    ["json_schema", ""],
  ];
  const out: Record<string, SizePair> = {};
  let cursor = 0;
  for (const [name, endMarker] of markers) {
    const end = endMarker ? prompt.indexOf(endMarker, cursor) : prompt.length;
    const sliceEnd = end >= 0 ? end : prompt.length;
    out[name] = measureText(prompt.slice(cursor, sliceEnd));
    cursor = sliceEnd;
  }
  const overlap = (start: string, end: string): SizePair => {
    const a = prompt.indexOf(start);
    const b = end ? prompt.indexOf(end, a + start.length) : prompt.length;
    if (a < 0) return { utf16: 0, utf8: 0 };
    return measureText(prompt.slice(a, b < 0 ? prompt.length : b));
  };
  out.pending_control_overlap = overlap("### E · 正式范围变更", "### E2 · Pending Answer");
  out.pending_answer_overlap = overlap(
    "### E2 · Pending Answer",
    "### E3 · 输入保护",
  );
  out.intake_protection_overlap = overlap(
    "输入保护（intake_protection_resolution）",
    "主题分类（topic_hypothesis",
  );
  out.conflict_clarification_overlap = overlap(
    "冲突澄清（conflict_clarification_resolution",
    "### F · 输出边界",
  );
  return out;
}

async function main() {
  const { installIntakeR6TestGlobals } = await import("./fixtures/test-browser-globals");
  installIntakeR6TestGlobals("dev_r2b_lossless");
  const {
    releaseClarificationClaimCas,
    reserveClarificationClaimCas,
  } = await import("../lib/poju/decision-intake/clarification-claim-cas");
  const { bindClarificationCasApi } = await import(
    "../lib/poju/decision-intake/clarification-cas-bridge"
  );
  bindClarificationCasApi({
    reserveClarificationClaimCas,
    releaseClarificationClaimCas,
  });

  const projection = await import(
    "../lib/poju/decision-intake/primary-qa-lossless-projection"
  );
  const fixture = await import("./fixtures/di21-primary-synthetic-projection");
  const { compactPrimaryUserObject } = await import(
    "../lib/poju/decision-intake/primary-qa-user-compact"
  );
  const { buildPrimaryQaDeveloperPrompt } = await import(
    "../lib/poju/decision-intake/primary-qa-developer-prompt"
  );
  const {
    REPORT_INFORMATION_NEEDS,
    REPORT_INFORMATION_NEEDS_VERSION,
  } = await import("../lib/poju/decision-intake/report-information-needs.v1");
  const { generatePrimaryQaTurn } = await import(
    "../lib/poju/decision-intake/primary-qa-model"
  );

  console.log("DI21 Primary lossless projection (offline)\n");

  const variants = [
    "v0",
    "v1",
    "v2",
    "v3",
    "v4",
    "v5",
    "v3_only",
    "v4_only",
    "v34_only",
  ] as const;

  const compositionRows: Array<Record<string, unknown>> = [];
  const candidateRows: Array<Record<string, unknown>> = [];
  const hitRows: Array<Record<string, unknown>> = [];

  function analyzeCaptured(round: {
    label: string;
    coverage: string;
    init_only: boolean;
    locale: string;
    statement_utf16: number;
    developerPrompt: string;
    user: Record<string, unknown>;
    messages: Array<{ role: string; content: string }>;
  }) {
    const userJson = JSON.stringify(round.user);
    const body = projection.buildOfflinePrimaryResponsesBody({
      developerPrompt: round.developerPrompt,
      user: round.user,
      readingNote: null,
    });
    const bodyJson = JSON.stringify(body);
    const instructions = typeof body.instructions === "string" ? body.instructions : "";
    const inputJson = JSON.stringify(body.input);
    const top = sectionSizes(round.user);
    const topSum = Object.values(top).reduce((sum, row) => sum + row.utf16, 0);
    const needs = isPlainObject(round.user.report_information_needs)
      ? round.user.report_information_needs
      : {};
    const needRows = Array.isArray(needs.needs) ? needs.needs : [];
    const needFieldAgg: Record<string, number> = {};
    for (const row of needRows) {
      if (!isPlainObject(row)) continue;
      for (const [key, value] of Object.entries(row)) {
        needFieldAgg[key] = (needFieldAgg[key] ?? 0) + JSON.stringify(value).length;
      }
    }
    const us = round.user.understanding_state;
    const dc = round.user.decision_context;
    const aic = round.user.answer_interpretation_context;
    const bp = round.user.decision_blueprint;
    const coverageItems =
      isPlainObject(us) && isPlainObject(us.report_coverage) && Array.isArray(us.report_coverage.items)
        ? us.report_coverage.items.length
        : 0;
    const factCount =
      isPlainObject(dc) && Array.isArray(dc.reality_facts) ? dc.reality_facts.length : 0;
    compositionRows.push({
      label: round.label,
      coverage: round.coverage,
      init_only: round.init_only,
      locale: round.locale,
      statement_utf16: round.statement_utf16,
      developer_prompt: measureText(round.developerPrompt),
      compacted_user: measureText(userJson),
      logical_user_utf16: userJson.length,
      outer_http_user_escape_utf16: JSON.stringify(userJson).length,
      responses_instructions: measureText(instructions),
      responses_input: measureText(inputJson),
      responses_body: measureText(bodyJson),
      top_level: top,
      top_level_value_utf16_sum: topSum,
      top_level_structure_residual_utf16: userJson.length - topSum,
      report_information_needs_fields: needFieldAgg,
      understanding_blocks: nestedSizes(us, [
        "current_understanding",
        "report_coverage",
        "understood",
        "need_to_understand",
        "readiness",
        "investigation_path",
        "report_need_assessment",
      ]),
      decision_context_blocks: nestedSizes(dc, [
        "definition",
        "reality_facts",
        "dirs",
        "constraints",
        "hypotheses",
        "conflicts",
      ]),
      aic_blocks: nestedSizes(aic, [
        "related_reality_facts",
        "related_constraints",
        "related_conflicts",
        "correctable_prior_answers",
        "authorized",
        "last_sent_question",
      ]),
      blueprint_blocks: nestedSizes(bp, [
        "definition_snapshot",
        "directions",
        "dir_ids",
      ]),
      history: historyStats(round.user.conversation_history),
      essay_ref_count: countEssayRefs(round.user),
      need_count: needRows.length,
      coverage_item_count: coverageItems,
      fact_count: factCount,
    });

    const baseBody = bodyJson;
    for (const variant of variants) {
      const built = projection.buildPrimaryLosslessCandidate(round.user, variant);
      const accepted = projection.projectPrimaryLosslessCandidate(
        round.user,
        variant,
        { developerPrompt: round.developerPrompt },
      );
      const candidateJson = JSON.stringify(built.user);
      const candidateBody = projection.buildOfflinePrimaryResponsesBody({
        developerPrompt: round.developerPrompt,
        user: built.user,
        readingNote: built.reading_note,
      });
      const candidateBodyJson = JSON.stringify(candidateBody);
      const userDelta = utf8Bytes(candidateJson) - utf8Bytes(userJson);
      const bodyDelta = utf8Bytes(candidateBodyJson) - utf8Bytes(baseBody);
      const readingNoteUtf8 = built.reading_note ? utf8Bytes(built.reading_note) : 0;
      if (variant === "v0") {
        assert.equal(userDelta, 0, `${round.label} v0 user_utf8_delta`);
        assert.equal(bodyDelta, 0, `${round.label} v0 body_utf8_delta`);
        assert.equal(readingNoteUtf8, 0, `${round.label} v0 reading_note_utf8`);
      }
      const net =
        accepted.accepted &&
        utf8Bytes(candidateJson) < utf8Bytes(userJson) &&
        utf8Bytes(candidateBodyJson) < utf8Bytes(baseBody);
      candidateRows.push({
        label: round.label,
        variant,
        accepted: accepted.accepted,
        reported_net_gain: net,
        user_utf8_delta: userDelta,
        body_utf8_delta: bodyDelta,
        reading_note_utf8: readingNoteUtf8,
        hits: built.hits,
      });
      hitRows.push({
        label: round.label,
        variant,
        init_only: round.init_only,
        hits: built.hits,
        new_candidate_refs: countNewCandidateRefs(built.user),
      });

      if (built.user !== round.user) {
        assertReversible(round.user, built.user, `${round.label}:${variant}:built`);
      }
      if (accepted.accepted) {
        assertReversible(round.user, accepted.user, `${round.label}:${variant}:accepted`);
        const second = projection.projectPrimaryLosslessCandidate(
          accepted.user,
          variant,
          { developerPrompt: round.developerPrompt },
        );
        assertJsonEqual(second.user, accepted.user, `${round.label}:${variant} idempotent`);
      }
    }
  }

  await check("constructor capture: generatePrimaryQaTurn ok and 51 needs", async () => {
    const session = await fixture.buildAnswerSession({
      sessionId: "sess_r2b_ctor",
      locale: "en",
      originalQuestion: "Should I leave my job?",
      lastQuestion: "Which hard constraints cannot move?",
    });
    let calls = 0;
    let captured = "";
    const result = await generatePrimaryQaTurn({
      session,
      understanding: session.decision_understanding!,
      plan: null,
      legal_candidate_ids: [],
      legal_candidates: [],
      locale: "en",
      init_only: false,
      user_statement: "The written review window is still open and I have not resigned.",
      source_turn_id: "turn_r2b_ctor",
      testLunaCaller: async ({ messages }) => {
        calls += 1;
        const typed = messages as Array<{ role: string; content: string }>;
        captured = typed.find((m) => m.role === "user")?.content ?? "";
        return fixture.fakeLunaResult(
          fixture.syntheticJointOutput({
            initOnly: false,
            user: captured ? fixture.parseCapturedUser(captured) : {},
          }),
        );
      },
    });
    assert.equal(calls, 1);
    assert.equal(result.ok, true, "constructor capture parse_ok");
    const user = fixture.parseCapturedUser(captured);
    const needs = user.report_information_needs as {
      needs: Array<{ need_id: string }>;
      report_information_needs_version: string;
    };
    assert.equal(needs.report_information_needs_version, REPORT_INFORMATION_NEEDS_VERSION);
    assert.equal(needs.needs.length, 51);
    assert.equal(needs.needs.length, REPORT_INFORMATION_NEEDS.length);
    assert.deepEqual(
      needs.needs.map((n) => n.need_id),
      REPORT_INFORMATION_NEEDS.map((n) => n.need_id),
    );
    const frozen = deepFreeze(cloneJson(user));
    const frozenJson = JSON.stringify(frozen);
    projection.projectPrimaryLosslessCandidate(frozen, "v5", {
      developerPrompt: buildPrimaryQaDeveloperPrompt("en"),
    });
    assert.equal(JSON.stringify(frozen), frozenJson);
  });

  const zhShort = "我在考虑是否现在换工作。";
  const zhNormal = fixture.padToUtf16(
    120,
    "我正在考虑是否离开现在的岗位，同时要兼顾家庭责任和现金流。",
  );
  const zhComplex = fixture.padToUtf16(
    320,
    "我需要在三个月内决定是否离职：现岗位审查窗口仍开放，家庭有固定照护责任，现金储备有限，且我不能接受长期无收入。",
  );
  const zhLong = fixture.padToUtf16(
    560,
    "这是一段用于离线测量的合成中文首轮说明，包含决策背景、约束和未决问题，但不引用任何真实会话。",
  );
  const zhNearCap = fixture.padToUtf16(
    fixture.DI21_PIPELINE_STATEMENT_SLICE,
    "合成中文接近管线切片上限的复杂首轮，仅用于离线输入组成测量。",
  );

  const capturedRounds: Array<{
    label: string;
    coverage: "e2e_constructor" | "local_user_plus_synthetic_context";
    init_only: boolean;
    locale: string;
    statement_utf16: number;
    developerPrompt: string;
    user: Record<string, unknown>;
    messages: Array<{ role: string; content: string }>;
    constructor_captured?: boolean;
    parse_ok?: boolean | null;
    authorization_result?: string | null;
    turn_result?: string | null;
    call_count?: number;
    active_context?: string | null;
    primary_ok: boolean | null;
    constructor_error: string | null;
  }> = [];

  await check("A. first-turn constructor captures", async () => {
    const cases = [
      { label: "zh_first_short", statement: zhShort, locale: "zh" },
      { label: "zh_first_normal", statement: zhNormal, locale: "zh" },
      { label: "zh_first_complex", statement: zhComplex, locale: "zh" },
      { label: "zh_first_long", statement: zhLong, locale: "zh" },
      { label: "zh_first_near_pipeline_cap", statement: zhNearCap, locale: "zh" },
      {
        label: "en_first_normal",
        statement: fixture.padToUtf16(
          120,
          "I am deciding whether to leave my current role this quarter. ",
        ),
        locale: "en",
      },
      {
        label: "es_first_normal",
        statement: fixture.padToUtf16(
          120,
          "Estoy decidiendo si debo dejar mi puesto actual este trimestre. ",
        ),
        locale: "es",
      },
      {
        label: "fr_first_normal",
        statement: fixture.padToUtf16(
          120,
          "Je decide si je dois quitter mon poste actuel ce trimestre. ",
        ),
        locale: "fr",
      },
      {
        label: "de_first_normal",
        statement: fixture.padToUtf16(
          120,
          "Ich entscheide, ob ich meine aktuelle Stelle in diesem Quartal verlasse. ",
        ),
        locale: "de",
      },
    ];
    assert.ok(zhShort.length < 80);
    assert.ok(zhNormal.length >= 80 && zhNormal.length <= 200);
    assert.ok(zhComplex.length >= 201 && zhComplex.length <= 500);
    assert.ok(zhLong.length > 500);
    assert.equal(zhNearCap.length, fixture.DI21_PIPELINE_STATEMENT_SLICE);
    for (const row of cases) {
      const captured = await fixture.captureFirstTurn({
        label: row.label,
        statement: row.statement,
        locale: row.locale,
        sessionId: `sess_${row.label}`,
        sourceTurnId: `turn_${row.label}`,
      });
      if (!captured.constructor_captured || !captured.user.init_only) {
        throw new Error(
          `${row.label} first-turn capture failed: ${captured.constructor_error ?? "missing_init_only"}`,
        );
      }
      assert.equal(captured.call_count, 1, `${row.label} bootstrap primary calls`);
      assert.equal(captured.parse_ok, true, `${row.label} bootstrap parse_ok`);
      assert.ok(captured.turn_result, `${row.label} bootstrap turn_result`);
      assert.ok(captured.authorization_result, `${row.label} bootstrap authorization_result`);
      assert.equal(
        (captured.user.current_user_message as { id?: string } | undefined)?.id,
        `turn_${row.label}`,
      );
      capturedRounds.push(captured);
    }
  });

  await check("B. ordinary multi-turn and identity cases", async () => {
    const shared = fixture.padToUtf16(
      96,
      "synthetic shared fact body used by two roles and two sources ",
    );
    const session = await fixture.buildAnswerSession({
      sessionId: "sess_r2b_answer",
      locale: "zh",
      originalQuestion: "我是否应该现在换工作？",
      lastQuestion: "有哪些硬性约束绝对不能突破？",
      facts: [
        {
          fact_id: "fact_role_a",
          statement: shared,
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_src_a",
          user_confirmed: false,
          fact_roles: ["status_quo"],
          related_dir_ids: ["DIR-STATUS-QUO"],
        },
        {
          fact_id: "fact_role_b",
          statement: shared,
          status: "confirmed",
          verification_level: "independently_verified",
          source_stage: "collecting",
          source_turn_id: "turn_src_b",
          user_confirmed: true,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
          corrects_fact_ids: ["fact_role_a"],
        },
        {
          fact_id: "fact_aic_constraint_share",
          statement: fixture.padToUtf16(
            96,
            "synthetic authorized hard-constraint fact visible to AIC this turn ",
          ),
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_src_c",
          user_confirmed: false,
          fact_roles: ["hard_constraint"],
          related_dir_ids: ["DIR-OPT-CONSTRAINTS"],
        },
      ],
      constraints: [
        {
          constraint_id: "c_r2b_1",
          statement: fixture.padToUtf16(
            96,
            "synthetic hard cash constraint that cannot be crossed this quarter ",
          ),
          category: "financial",
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_c1",
          rigidity: "hard",
          user_confirmed: false,
          related_dir_ids: ["DIR-OPT-CONSTRAINTS"],
        },
      ],
      conflicts: [
        {
          conflict_id: "cf_r2b_1",
          fact_ids: ["fact_role_a", "fact_role_b"],
          conflict_field: "status_quo",
          statements_snapshot: [shared, shared],
          source_refs: [
            {
              fact_id: "fact_role_a",
              source_stage: "collecting",
              source_turn_id: "turn_src_a",
            },
            {
              fact_id: "fact_role_b",
              source_stage: "collecting",
              source_turn_id: "turn_src_b",
            },
          ],
          state: "open",
          resolution: null,
          user_confirmation: false,
        },
      ],
      history: [
        {
          role: "user",
          content: "我是否应该现在换工作？",
          timestamp: fixture.DI21_SYNTH_NOW,
          client_id: "u_open",
        },
        {
          role: "assistant",
          content: "有哪些硬性约束绝对不能突破？",
          timestamp: fixture.DI21_SYNTH_NOW,
          client_id: "a_ask",
        },
        {
          role: "user",
          content: shared,
          timestamp: fixture.DI21_SYNTH_NOW,
          client_id: "u_same_1",
        },
        {
          role: "user",
          content: shared,
          timestamp: fixture.DI21_SYNTH_NOW,
          client_id: "u_same_2",
        },
        {
          role: "assistant",
          content: fixture.DI21_PFA_SENTINEL,
          timestamp: fixture.DI21_SYNTH_NOW,
          client_id: "pfa_mirror",
          meta: {
            conversation_provenance: {
              kind: "pfa_display_only",
              fact_authority: "non_user",
            },
          },
        },
      ],
    });
    const captured = await fixture.captureOrdinaryAnswer({
      label: "zh_ordinary_answer_multiturn",
      session,
      statement: "现金储备只够三个月，这是硬约束。",
      sourceTurnId: "turn_r2b_answer_1",
      locale: "zh",
    });
    if (!captured.constructor_captured) {
      throw new Error(`ordinary capture failed: ${captured.constructor_error}`);
    }
    assert.equal(captured.call_count, 1, "ordinary primary calls");
    assert.equal(captured.parse_ok, true, "ordinary parse_ok");
    assert.ok(captured.authorization_result, "ordinary authorization_result");
    assert.ok(captured.turn_result, "ordinary turn_result");
    assert.equal(captured.active_context, "ordinary");
    assert.equal(captured.user.pending_control_context, undefined);
    assert.equal(captured.user.pending_answer_context, undefined);
    assert.equal(captured.user.conflict_clarification_context, undefined);
    const facts = (
      (captured.user.decision_context as Record<string, unknown>)
        .reality_facts as Array<Record<string, unknown>>
    );
    assert.ok(facts.length >= 2);
    const ids = facts.map((f) => f.fact_id);
    assert.ok(ids.includes("fact_role_a"));
    assert.ok(ids.includes("fact_role_b"));
    const lastSent = (
      captured.user.answer_interpretation_context as Record<string, unknown>
    ).last_sent_question as Record<string, unknown>;
    assert.deepEqual(lastSent.dir_ids, ["DIR-OPT-CONSTRAINTS"]);
    assert.ok(Array.isArray(lastSent.ddr_ids) && (lastSent.ddr_ids as string[]).length > 0);
    assert.equal(
      (lastSent.ddr_ids as string[]).some((id) => id === "DDR-TEST" || id.startsWith("DDR_FOR_")),
      false,
    );
    assert.deepEqual(lastSent.fact_role_codes, [fixture.DI21_CONSTRAINT_ROLE]);
    assert.deepEqual(
      captured.answer_source?.authorized_need_ids,
      [fixture.DI21_NEED_CONSTRAINTS],
      "ordinary ASR need_ids must copy the successfully sent plan",
    );
    assert.equal(
      captured.answer_source?.sent_question_id,
      captured.session?.decision_understanding?.last_sent_question?.plan_id,
    );
    const history = captured.user.conversation_history as Array<{
      content: string;
      turn_id: string | null;
      provenance?: { kind?: string };
    }>;
    assert.ok(history.length >= 3);
    const pfa = history.find((row) => row.turn_id === "pfa_mirror");
    assert.ok(pfa, "PFA history identity retained");
    assert.equal(pfa!.provenance?.kind, "pfa_display_only");
    assert.equal(pfa!.content, "");
    const userBlob = JSON.stringify(captured.user);
    assert.equal(userBlob.includes(fixture.DI21_PFA_SENTINEL), false);
    capturedRounds.push(captured);

    const consecutive = await fixture.captureConsecutiveOrdinaryRounds({
      session: cloneJson(session),
      locale: "zh",
      round1Statement: "现金储备只够三个月，这是硬约束。",
      round1TurnId: "turn_r2c_follow_r1",
      round2Statement: "家庭照护也不能中断，这也是硬约束。",
      round2TurnId: "turn_r2c_follow_r2",
      assistantTurnId: "a_r2c_follow_ask",
      extractConstraint: true,
      askMode: "ask",
    });
    assert.equal(consecutive.attached, true, "followup attached");
    assert.equal(
      consecutive.asked_count_after_attach,
      consecutive.asked_count_before_attach + 1,
      "followup attach charges budget once",
    );
    const sentPlan = consecutive.round1.plan;
    assert.ok(sentPlan, "followup round1 plan");
    assert.ok((sentPlan!.need_ids ?? []).length > 0, "followup round1 plan need_ids");
    const r2Asr = consecutive.round2.answer_source;
    assert.ok(r2Asr, "followup round2 ASR");
    assert.equal(r2Asr!.sent_question_id, sentPlan!.plan_id);
    assert.deepEqual(r2Asr!.authorized_need_ids, sentPlan!.need_ids);
    assert.deepEqual(r2Asr!.authorized_dir_ids, sentPlan!.dir_ids);
    assert.deepEqual(r2Asr!.authorized_ddr_ids, sentPlan!.ddr_ids);
    assert.deepEqual(r2Asr!.authorized_role_codes, sentPlan!.fact_role_codes);
    assert.equal(r2Asr!.raw_user_statement, "家庭照护也不能中断，这也是硬约束。");
    const r1Facts = consecutive.round1.business?.facts ?? [];
    const r2Facts = consecutive.round2.business?.facts ?? [];
    assert.ok(r1Facts.length > 0, "round1 facts retained into round2");
    for (const fact of r1Facts) {
      assert.ok(
        r2Facts.some((row) => row.fact_id === fact.fact_id),
        `round2 retained fact ${String(fact.fact_id)}`,
      );
    }
    const r1Constraints = consecutive.round1.business?.constraints ?? [];
    const r2Constraints = consecutive.round2.business?.constraints ?? [];
    for (const constraint of r1Constraints) {
      assert.ok(
        r2Constraints.some((row) => row.constraint_id === constraint.constraint_id),
        `round2 retained constraint ${String(constraint.constraint_id)}`,
      );
    }
    const round2History = consecutive.round2.user.conversation_history as Array<{
      role?: string;
      content?: string;
      turn_id?: string | null;
    }>;
    assert.ok(
      round2History.some(
        (row) =>
          row.role === "assistant" &&
          typeof row.content === "string" &&
          row.content.includes(String(sentPlan!.question_text)),
      ),
      "round2 history keeps round1 assistant formal question",
    );
    assert.equal(
      (consecutive.round2.user.current_user_message as { text?: string } | undefined)
        ?.text,
      "家庭照护也不能中断，这也是硬约束。",
    );
    if (!consecutive.round2.constructor_captured) {
      throw new Error(
        `followup capture failed: ${consecutive.round2.constructor_error}`,
      );
    }
    assert.equal(consecutive.round2.call_count, 1, "followup primary calls");
    assert.equal(consecutive.round2.parse_ok, true, "followup parse_ok");
    assert.equal(consecutive.round2.authorization_result, "authorized");
    assert.equal(consecutive.round2.turn_result, "planned");
    capturedRounds.push(consecutive.round1, consecutive.round2);
  });

  await check("C. dedicated contexts via constructor; coexistence stays local overlay", async () => {
    const base = await fixture.buildAnswerSession({
      sessionId: "sess_r2b_dedicated",
      locale: "zh",
      originalQuestion: "我是否应该现在换工作？",
      lastQuestion: "有哪些硬性约束绝对不能突破？",
    });

    const queued = await fixture.buildPendingControlSession(base);
    const pendingControl = await fixture.captureOrdinaryAnswer({
      label: "zh_pending_control",
      session: queued,
      statement: "我还在考虑这个主题调整。",
      sourceTurnId: "turn_r2b_pending_control",
      locale: "zh",
    });
    assert.equal(pendingControl.constructor_captured, true, "pending control constructor_captured");
    assert.equal(pendingControl.call_count, 1, "pending control call_count");
    assert.equal(pendingControl.parse_ok, true, "pending control parse_ok");
    assert.equal(pendingControl.active_context, "pending_control_context");
    assert.ok(pendingControl.user.pending_control_context != null);
    assert.equal(pendingControl.turn_result, "planned", "pending control outcome");
    assert.equal(
      pendingControl.persist_error,
      "pending_intake_control_uncertain",
      "pending control persist_error",
    );
    assert.ok(
      pendingControl.session?.pending_intake_control,
      "pending control remains active",
    );
    assert.ok(
      pendingControl.authorized_question,
      "pending control authorized clarification question",
    );
    pendingControl.coverage = "e2e_constructor";
    capturedRounds.push(pendingControl);

    const pendingSession = await fixture.buildPendingAnswerSession(base);
    const pendingAnswer = await fixture.captureOrdinaryAnswer({
      label: "zh_pending_answer",
      session: pendingSession,
      statement: "我还不能确定那句话的角色。",
      sourceTurnId: "turn_r2b_pending_answer",
      locale: "zh",
    });
    assert.equal(pendingAnswer.constructor_captured, true, "pending answer constructor_captured");
    assert.equal(pendingAnswer.call_count, 1, "pending answer call_count");
    assert.equal(pendingAnswer.parse_ok, true, "pending answer parse_ok");
    assert.equal(pendingAnswer.active_context, "pending_answer_context");
    assert.ok(pendingAnswer.user.pending_answer_context != null);
    assert.equal(pendingAnswer.turn_result, "planned", "pending answer outcome");
    assert.equal(
      pendingAnswer.persist_error,
      "pending_answer_resolution_unresolved",
      "pending answer persist_error",
    );
    assert.equal(
      pendingAnswer.session?.pending_answer_resolution?.status,
      "pending",
      "pending answer remains pending",
    );
    assert.ok(
      pendingAnswer.authorized_question,
      "pending answer authorized clarification question",
    );
    capturedRounds.push(pendingAnswer);

    const conflictSession = await fixture.buildAnswerSession({
      sessionId: "sess_r2b_conflict",
      locale: "zh",
      originalQuestion: "我是否应该现在换工作？",
      lastQuestion: "请确认哪一条记录准确。",
      facts: [
        {
          fact_id: "fact_cf_a",
          statement: fixture.padToUtf16(90, "synthetic conflict statement alpha "),
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_cf_a",
          user_confirmed: false,
          fact_roles: ["hard_constraint"],
          related_dir_ids: ["DIR-OPT-CONSTRAINTS"],
        },
        {
          fact_id: "fact_cf_b",
          statement: fixture.padToUtf16(90, "synthetic conflict statement beta "),
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_cf_b",
          user_confirmed: false,
          fact_roles: ["hard_constraint"],
          related_dir_ids: ["DIR-OPT-CONSTRAINTS"],
        },
      ],
      conflicts: [
        {
          conflict_id: "cf_live",
          fact_ids: ["fact_cf_a", "fact_cf_b"],
          conflict_field: "hard_constraint",
          statements_snapshot: [
            fixture.padToUtf16(90, "synthetic conflict statement alpha "),
            fixture.padToUtf16(90, "synthetic conflict statement beta "),
          ],
          source_refs: [
            {
              fact_id: "fact_cf_a",
              source_stage: "collecting",
              source_turn_id: "turn_cf_a",
            },
            {
              fact_id: "fact_cf_b",
              source_stage: "collecting",
              source_turn_id: "turn_cf_b",
            },
          ],
          state: "open",
          resolution: null,
          user_confirmation: false,
        },
      ],
    });
    const withConflict = {
      ...conflictSession,
      decision_understanding: {
        ...conflictSession.decision_understanding!,
        last_sent_question: {
          ...conflictSession.decision_understanding!.last_sent_question!,
          conflict_clarification: {
            conflict_id: "cf_live",
            fact_ids: ["fact_cf_a", "fact_cf_b"],
          },
        },
      },
    };
    const conflict = await fixture.captureOrdinaryAnswer({
      label: "zh_conflict_clarification",
      session: withConflict,
      statement: "我还不能确定哪一条更准确。",
      sourceTurnId: "turn_r2b_conflict",
      locale: "zh",
    });
    assert.equal(conflict.constructor_captured, true, "conflict constructor_captured");
    assert.equal(conflict.call_count, 1, "conflict call_count");
    assert.equal(conflict.parse_ok, true, "conflict parse_ok");
    assert.equal(conflict.active_context, "conflict_clarification_context");
    assert.ok(conflict.user.conflict_clarification_context != null);
    assert.equal(conflict.turn_result, "planned", "conflict outcome");
    assert.equal(
      conflict.persist_error,
      "conflict_clarification_uncertain",
      "conflict persist_error",
    );
    assert.equal(
      conflict.session?.decision_context?.conflicts?.find(
        (row) => row.conflict_id === "cf_live",
      )?.state,
      "open",
      "conflict remains open",
    );
    assert.ok(conflict.authorized_question, "conflict authorized question");
    capturedRounds.push(conflict);

    const ordinary = capturedRounds.find((r) => r.label === "zh_ordinary_answer_multiturn");
    if (!ordinary) throw new Error("missing ordinary baseline for coexistence");
    capturedRounds.push({
      ...ordinary,
      label: "zh_dedicated_coexistence_local",
      coverage: "local_user_plus_synthetic_context",
      constructor_captured: false,
      parse_ok: null,
      authorization_result: null,
      turn_result: "local_overlay_not_e2e",
      call_count: 0,
      active_context: "coexistence_overlay",
      user: {
        ...ordinary.user,
        pending_control_context: { kind: "synthetic_pending_control" },
        pending_answer_context: { kind: "synthetic_pending_answer" },
        conflict_clarification_context: { kind: "synthetic_conflict" },
      },
    });
  });

  await check("E. V2 positive hits are real replacements", () => {
    const ordinary = capturedRounds.find((r) => r.label === "zh_ordinary_answer_multiturn");
    assert.ok(ordinary);
    const built = projection.buildPrimaryLosslessCandidate(ordinary!.user, "v2");
    const aic = built.user.answer_interpretation_context;
    const baseAic = ordinary!.user.answer_interpretation_context;
    assert.ok(built.hits.v2_aic_fact_refs > 0, "V2 fact positive hit required");
    assert.ok(built.hits.v2_aic_constraint_refs > 0, "V2 constraint positive hit required");
    assert.notEqual(built.user, ordinary!.user);
    assertReversible(ordinary!.user, built.user, "v2-ordinary");
    assert.ok(isPlainObject(aic) && Array.isArray(aic.related_reality_facts));
    assert.ok(isPlainObject(aic) && Array.isArray(aic.related_constraints));
    let factHits = 0;
    for (let i = 0; i < (aic as { related_reality_facts: unknown[] }).related_reality_facts.length; i += 1) {
      const row = (aic as { related_reality_facts: unknown[] }).related_reality_facts[i];
      const baseRow =
        isPlainObject(baseAic) && Array.isArray(baseAic.related_reality_facts)
          ? baseAic.related_reality_facts[i]
          : null;
      if (isPlainObject(row) && isRefObject(row.statement)) {
        const idx = parseFactRef(row.statement.ref);
        assert.notEqual(idx, null);
        assert.equal(typeof (baseRow as { statement?: unknown })?.statement, "string");
        factHits += 1;
      }
    }
    let constraintHits = 0;
    for (const row of (aic as { related_constraints: unknown[] }).related_constraints) {
      if (isPlainObject(row) && isRefObject(row.statement)) {
        assert.notEqual(parseConstraintRef(row.statement.ref), null);
        constraintHits += 1;
      }
    }
    assert.equal(factHits, built.hits.v2_aic_fact_refs);
    assert.equal(constraintHits, built.hits.v2_aic_constraint_refs);
  });

  await check("F. dedicated contexts skip V1/V2 new transforms", () => {
    for (const label of [
      "zh_pending_control",
      "zh_pending_answer",
      "zh_conflict_clarification",
      "zh_dedicated_coexistence_local",
    ]) {
      const round = capturedRounds.find((r) => r.label === label);
      if (!round) continue;
      const v1 = projection.buildPrimaryLosslessCandidate(round.user, "v1");
      const v2 = projection.buildPrimaryLosslessCandidate(round.user, "v2");
      assert.equal(v1.hits.v1_definition_refs, 0, `${label} v1`);
      assert.equal(v2.hits.v2_aic_fact_refs, 0, `${label} v2 facts`);
      assert.equal(v2.hits.v2_aic_constraint_refs, 0, `${label} v2 constraints`);
    }
  });

  await check("G. V3/V4 reverse from candidate tables only", () => {
    const ordinary = capturedRounds.find((r) => r.label === "zh_ordinary_answer_multiturn");
    assert.ok(ordinary);
    const v3 = projection.buildPrimaryLosslessCandidate(ordinary!.user, "v3_only");
    assert.ok(v3.hits.v3_need_rows > 0, "V3 positive hit required");
    assert.equal(v3.hits.v3_need_rows, 51);
    const block = v3.user.report_information_needs as Record<string, unknown>;
    assert.equal(Object.prototype.hasOwnProperty.call(block, "needs"), false);
    const table = block.need_row_table as Record<string, unknown>;
    assert.equal(table.version, INDEPENDENT_NEED_TABLE_VERSION);
    assert.deepEqual(table.fields, [...INDEPENDENT_NEED_FIELDS]);
    assert.deepEqual(
      [...projection.PRODUCTION_PROJECTED_NEED_FIELDS],
      [...INDEPENDENT_NEED_FIELDS],
    );
    assertReversible(ordinary!.user, v3.user, "v3-only");
    const needs = (
      expandCandidateIndependently(ordinary!.user, v3.user)
        .report_information_needs as { needs: Array<Record<string, unknown>> }
    ).needs;
    assert.equal(needs.length, 51);
    assert.deepEqual(
      needs.map((n) => n.need_id),
      REPORT_INFORMATION_NEEDS.map((n) => n.need_id),
    );
    for (const need of needs) {
      assert.equal(typeof need.description_zh, "string");
      assert.equal(typeof need.why_it_matters_zh, "string");
      assert.equal(typeof need.sufficient_when_zh, "string");
      assert.equal(Object.prototype.hasOwnProperty.call(need, "formal_selection_eligible"), true);
      assert.equal(
        Object.prototype.hasOwnProperty.call(need, "formal_selection_block_reason"),
        true,
      );
      assert.equal(Object.prototype.hasOwnProperty.call(need, "code_applicability_active"), true);
      assert.equal(Object.prototype.hasOwnProperty.call(need, "user_ask_eligible"), true);
      assert.equal(Object.prototype.hasOwnProperty.call(need, "ask_policy"), true);
    }
    const v4 = projection.buildPrimaryLosslessCandidate(ordinary!.user, "v4_only");
    assert.ok(v4.hits.v4_coverage_groups > 0, "V4 positive hit required");
    assertReversible(ordinary!.user, v4.user, "v4-only");
    const v34 = projection.buildPrimaryLosslessCandidate(ordinary!.user, "v34_only");
    assert.ok(v34.hits.v3_need_rows > 0 && v34.hits.v4_coverage_groups > 0);
    assert.equal(v34.hits.v1_definition_refs, 0);
    assert.equal(v34.hits.v2_aic_fact_refs, 0);
    assertReversible(ordinary!.user, v34.user, "v34-only");
  });

  await check("H. independent reverse rejects corrupted candidates", () => {
    const ordinary = capturedRounds.find((r) => r.label === "zh_ordinary_answer_multiturn");
    assert.ok(ordinary);

    function assertReverseThrows(corrupted: Record<string, unknown>, label: string): void {
      let threw = false;
      try {
        expandCandidateIndependently(ordinary!.user, corrupted);
      } catch {
        threw = true;
      }
      if (!threw) {
        throw new Error(`${label}: independent reverse accepted corrupted candidate`);
      }
    }

    function assertReverseThrowsOrMismatches(
      corrupted: Record<string, unknown>,
      label: string,
    ): void {
      let expanded: Record<string, unknown>;
      try {
        expanded = expandCandidateIndependently(ordinary!.user, corrupted);
      } catch {
        return;
      }
      const sameJson = JSON.stringify(expanded) === JSON.stringify(ordinary!.user);
      const sameDeep = deepEqualSafe(expanded, ordinary!.user);
      if (sameJson || sameDeep) {
        throw new Error(`${label}: corrupted reverse matched baseline`);
      }
    }

    const v2 = projection.buildPrimaryLosslessCandidate(ordinary!.user, "v2");
    const v2Hits = v2.hits.v2_aic_fact_refs + v2.hits.v2_aic_constraint_refs;
    assert.ok(v2.hits.v2_aic_fact_refs > 0, "H requires V2 fact positive hit");
    assert.ok(v2.hits.v2_aic_constraint_refs > 0, "H requires V2 constraint positive hit");
    if (v2Hits > 0) {
      const aic = v2.user.answer_interpretation_context;
      if (!isPlainObject(aic)) {
        throw new Error("H-v2: missing AIC on positive-hit candidate");
      }

      const factRefs: Array<{ aicIndex: number; dcIndex: number; factId: string }> = [];
      if (Array.isArray(aic.related_reality_facts)) {
        for (let i = 0; i < aic.related_reality_facts.length; i += 1) {
          const row = aic.related_reality_facts[i];
          if (!isPlainObject(row) || !isRefObject(row.statement)) continue;
          const dcIndex = parseFactRef(row.statement.ref);
          if (dcIndex == null || typeof row.fact_id !== "string") {
            throw new Error("H-v2: generated fact ref path is unreadable");
          }
          factRefs.push({ aicIndex: i, dcIndex, factId: row.fact_id });
        }
      }
      const constraintRefs: Array<{
        aicIndex: number;
        dcIndex: number;
        constraintId: string;
      }> = [];
      if (Array.isArray(aic.related_constraints)) {
        for (let i = 0; i < aic.related_constraints.length; i += 1) {
          const row = aic.related_constraints[i];
          if (!isPlainObject(row) || !isRefObject(row.statement)) continue;
          const dcIndex = parseConstraintRef(row.statement.ref);
          if (dcIndex == null || typeof row.constraint_id !== "string") {
            throw new Error("H-v2: generated constraint ref path is unreadable");
          }
          constraintRefs.push({
            aicIndex: i,
            dcIndex,
            constraintId: row.constraint_id,
          });
        }
      }
      assert.equal(
        factRefs.length,
        v2.hits.v2_aic_fact_refs,
        "H-v2 fact ref count matches hits",
      );
      assert.equal(
        constraintRefs.length,
        v2.hits.v2_aic_constraint_refs,
        "H-v2 constraint ref count matches hits",
      );
      assert.ok(
        factRefs.length + constraintRefs.length > 0,
        "H-v2 positive hits must expose AIC refs",
      );

      if (factRefs[0]) {
        const target = factRefs[0];
        const missing = cloneJson(v2.user);
        const missingDc = missing.decision_context as Record<string, unknown>;
        const missingFacts = missingDc.reality_facts as Array<Record<string, unknown>>;
        assert.equal(missingFacts[target.dcIndex]?.fact_id, target.factId);
        delete missingFacts[target.dcIndex]!.statement;
        assertReverseThrows(missing, "H-v2 fact target missing");

        const misaligned = cloneJson(v2.user);
        const misalignedDc = misaligned.decision_context as Record<string, unknown>;
        const misalignedFacts = misalignedDc.reality_facts as Array<Record<string, unknown>>;
        assert.equal(misalignedFacts[target.dcIndex]?.fact_id, target.factId);
        misalignedFacts[target.dcIndex]!.fact_id = `${target.factId}__misaligned`;
        assertReverseThrows(misaligned, "H-v2 fact target misaligned");

        const corrupted = cloneJson(v2.user);
        const corruptedDc = corrupted.decision_context as Record<string, unknown>;
        const corruptedFacts = corruptedDc.reality_facts as Array<Record<string, unknown>>;
        assert.equal(corruptedFacts[target.dcIndex]?.fact_id, target.factId);
        corruptedFacts[target.dcIndex]!.statement = {
          ref: "current_user_message.text",
        };
        assertReverseThrows(corrupted, "H-v2 fact target became existing ref");
      }

      if (constraintRefs[0]) {
        const target = constraintRefs[0];
        const missing = cloneJson(v2.user);
        const missingDc = missing.decision_context as Record<string, unknown>;
        const missingRows = missingDc.constraints as Array<Record<string, unknown>>;
        assert.equal(missingRows[target.dcIndex]?.constraint_id, target.constraintId);
        delete missingRows[target.dcIndex]!.statement;
        assertReverseThrows(missing, "H-v2 constraint target missing");

        const misaligned = cloneJson(v2.user);
        const misalignedDc = misaligned.decision_context as Record<string, unknown>;
        const misalignedRows = misalignedDc.constraints as Array<Record<string, unknown>>;
        assert.equal(
          misalignedRows[target.dcIndex]?.constraint_id,
          target.constraintId,
        );
        misalignedRows[target.dcIndex]!.constraint_id = `${target.constraintId}__misaligned`;
        assertReverseThrows(misaligned, "H-v2 constraint target misaligned");

        const corrupted = cloneJson(v2.user);
        const corruptedDc = corrupted.decision_context as Record<string, unknown>;
        const corruptedRows = corruptedDc.constraints as Array<Record<string, unknown>>;
        assert.equal(corruptedRows[target.dcIndex]?.constraint_id, target.constraintId);
        corruptedRows[target.dcIndex]!.statement = {
          ref: "current_user_message.text",
        };
        assertReverseThrows(corrupted, "H-v2 constraint target became existing ref");
      }
    }

    const v3 = projection.buildPrimaryLosslessCandidate(ordinary!.user, "v3_only");
    assert.ok(v3.hits.v3_need_rows > 0, "H-v3 requires positive Need-row hits");
    assert.equal(v3.hits.v3_need_rows, 51);

    const badOrder = cloneJson(v3.user);
    const orderTable = (badOrder.report_information_needs as Record<string, unknown>)
      .need_row_table as Record<string, unknown>;
    const orderFields = [...(orderTable.fields as string[])];
    const tmp = orderFields[0]!;
    orderFields[0] = orderFields[1]!;
    orderFields[1] = tmp;
    orderTable.fields = orderFields;
    assertReverseThrowsOrMismatches(badOrder, "H-v3 field order");

    const shortRow = cloneJson(v3.user);
    const shortTable = (shortRow.report_information_needs as Record<string, unknown>)
      .need_row_table as Record<string, unknown>;
    const shortRows = shortTable.rows as unknown[][];
    shortRows[0] = shortRows[0]!.slice(0, -1);
    assertReverseThrows(shortRow, "H-v3 malformed short row");

    const raggedExtra = cloneJson(v3.user);
    const raggedTable = (raggedExtra.report_information_needs as Record<string, unknown>)
      .need_row_table as Record<string, unknown>;
    (raggedTable.fields as string[]).push("unknown_extra");
    (raggedTable.rows as unknown[][])[0]!.push("x");
    assertReverseThrows(raggedExtra, "H-v3 malformed extra column on one row");

    const extra = cloneJson(v3.user);
    const extraTable = (extra.report_information_needs as Record<string, unknown>)
      .need_row_table as Record<string, unknown>;
    (extraTable.fields as string[]).push("unknown_extra");
    const extraRows = extraTable.rows as unknown[][];
    assert.equal(extraRows.length, 51);
    for (let i = 0; i < extraRows.length; i += 1) {
      extraRows[i] = [...extraRows[i]!, `unknown_extra_value_${i}`];
    }
    for (const row of extraRows) {
      assert.equal(row.length, (extraTable.fields as string[]).length);
    }
    assertReverseThrowsOrMismatches(extra, "H-v3 unknown extra column");

    const missingCol = cloneJson(v3.user);
    const missingTable = (missingCol.report_information_needs as Record<string, unknown>)
      .need_row_table as Record<string, unknown>;
    (missingTable.fields as string[]).pop();
    for (let i = 0; i < (missingTable.rows as unknown[][]).length; i += 1) {
      (missingTable.rows as unknown[][])[i] = (missingTable.rows as unknown[][])[i]!.slice(0, -1);
    }
    assertReverseThrows(missingCol, "H-v3 missing column");

    const dupCol = cloneJson(v3.user);
    const dupTable = (dupCol.report_information_needs as Record<string, unknown>)
      .need_row_table as Record<string, unknown>;
    const dupFields = dupTable.fields as string[];
    dupFields[1] = dupFields[0]!;
    assertReverseThrows(dupCol, "H-v3 duplicate same-value column");

    const longRow = cloneJson(v3.user);
    const longTable = (longRow.report_information_needs as Record<string, unknown>)
      .need_row_table as Record<string, unknown>;
    (longTable.rows as unknown[][])[0] = [...(longTable.rows as unknown[][])[0]!, "extra"];
    assertReverseThrows(longRow, "H-v3 long row");

    const badVer = cloneJson(v3.user);
    ((badVer.report_information_needs as Record<string, unknown>).need_row_table as Record<string, unknown>).version =
      "di21.primary.need.row.v0";
    assertReverseThrows(badVer, "H-v3 unknown version");

    const extraWrap = cloneJson(v3.user);
    (extraWrap.report_information_needs as Record<string, unknown>).extra_wrapper = true;
    assertReverseThrows(extraWrap, "H-v3 extra wrapper field");

    const mixed = cloneJson(v3.user);
    (mixed.report_information_needs as Record<string, unknown>).needs = [];
    assertReverseThrows(mixed, "H-v3 mixed structure");

    const shortCount = cloneJson(v3.user);
    const shortCountTable = (shortCount.report_information_needs as Record<string, unknown>)
      .need_row_table as Record<string, unknown>;
    (shortCountTable.rows as unknown[]).pop();
    assertReverseThrows(shortCount, "H-v3 need count");

    const unsupported = cloneJson(ordinary!.user);
    (unsupported.report_information_needs as Record<string, unknown>).report_information_needs_version =
      "unsupported";
    const unsupportedBuilt = projection.buildPrimaryLosslessCandidate(unsupported, "v3_only");
    assert.equal(unsupportedBuilt.user, unsupported);
    assert.equal(unsupportedBuilt.hits.v3_need_rows, 0);

    const disordered = cloneJson(ordinary!.user);
    const disorderedNeeds = (
      disordered.report_information_needs as { needs: Array<Record<string, unknown>> }
    ).needs;
    const firstNeed = disorderedNeeds[0]!;
    disorderedNeeds[0] = disorderedNeeds[1]!;
    disorderedNeeds[1] = firstNeed;
    const disorderedBuilt = projection.buildPrimaryLosslessCandidate(disordered, "v3_only");
    assert.equal(disorderedBuilt.user, disordered);
    assert.equal(disorderedBuilt.hits.v3_need_rows, 0);

    const missingNeedKey = cloneJson(ordinary!.user);
    delete (missingNeedKey.report_information_needs as Record<string, unknown>).needs;
    const missingNeedBuilt = projection.buildPrimaryLosslessCandidate(
      missingNeedKey,
      "v3_only",
    );
    assert.equal(missingNeedBuilt.user, missingNeedKey);
    assert.equal(missingNeedBuilt.hits.v3_need_rows, 0);

    const v4 = projection.buildPrimaryLosslessCandidate(ordinary!.user, "v4_only");
    assert.ok(v4.hits.v4_coverage_groups > 0, "H-v4 requires positive coverage groups");
    const v4Items = (
      (v4.user.understanding_state as Record<string, unknown>).report_coverage as Record<string, unknown>
    ).items as unknown[];
    const groupIndex = v4Items.findIndex(
      (item) => isPlainObject(item) && isPlainObject(item.coverage_row_table),
    );
    assert.ok(groupIndex >= 0, "H-v4 group present");

    function v4Group(user: Record<string, unknown>): Record<string, unknown> {
      const items = (
        (user.understanding_state as Record<string, unknown>).report_coverage as Record<string, unknown>
      ).items as unknown[];
      const group = items[groupIndex];
      if (!isPlainObject(group) || !isPlainObject(group.coverage_row_table)) {
        throw new Error("missing_v4_group");
      }
      return group.coverage_row_table;
    }

    const v4Order = cloneJson(v4.user);
    const v4OrderTable = v4Group(v4Order);
    const v4Fields = [...(v4OrderTable.fields as string[])];
    const v4tmp = v4Fields[0]!;
    v4Fields[0] = v4Fields[1]!;
    v4Fields[1] = v4tmp;
    v4OrderTable.fields = v4Fields;
    assertReverseThrowsOrMismatches(v4Order, "H-v4 field order");

    const v4Short = cloneJson(v4.user);
    const v4ShortRows = v4Group(v4Short).rows as unknown[][];
    v4ShortRows[0] = v4ShortRows[0]!.slice(0, -1);
    assertReverseThrows(v4Short, "H-v4 short row");

    const v4Long = cloneJson(v4.user);
    const v4LongRows = v4Group(v4Long).rows as unknown[][];
    v4LongRows[0] = [...v4LongRows[0]!, "extra"];
    assertReverseThrows(v4Long, "H-v4 long row");

    const v4Missing = cloneJson(v4.user);
    const v4MissingTable = v4Group(v4Missing);
    const v4MissingFields = v4MissingTable.fields as string[];
    assert.ok(v4MissingFields.length > 0, "H-v4 missing column requires fields");
    const droppedV4Column = v4MissingFields[v4MissingFields.length - 1]!;
    v4MissingFields.pop();
    for (let i = 0; i < (v4MissingTable.rows as unknown[][]).length; i += 1) {
      (v4MissingTable.rows as unknown[][])[i] = (v4MissingTable.rows as unknown[][])[i]!.slice(0, -1);
    }
    // Popping the last column may remove an optional field and leave a still-legal
    // compact subsequence. Independent reverse must not refill that column from
    // baseline; either reject the decode or fail strict structure + JSON order.
    let v4MissingExpanded: Record<string, unknown> | null = null;
    try {
      v4MissingExpanded = expandCandidateIndependently(ordinary!.user, v4Missing);
    } catch {
      v4MissingExpanded = null;
    }
    if (v4MissingExpanded) {
      const sameJson =
        JSON.stringify(v4MissingExpanded) === JSON.stringify(ordinary!.user);
      const sameDeep = deepEqualSafe(v4MissingExpanded, ordinary!.user);
      if (sameJson || sameDeep) {
        throw new Error(
          "H-v4 missing column: corrupted reverse matched baseline",
        );
      }
      const expandedItems = (
        (v4MissingExpanded.understanding_state as Record<string, unknown>)
          .report_coverage as Record<string, unknown>
      ).items as unknown[];
      const baselineItems = (
        (ordinary!.user.understanding_state as Record<string, unknown>)
          .report_coverage as Record<string, unknown>
      ).items as unknown[];
      assert.equal(expandedItems.length, baselineItems.length);
      let sawBaselineColumn = false;
      for (let i = 0; i < baselineItems.length; i += 1) {
        const baseItem = baselineItems[i];
        const expandedItem = expandedItems[i];
        if (
          isPlainObject(baseItem) &&
          Object.prototype.hasOwnProperty.call(baseItem, droppedV4Column)
        ) {
          sawBaselineColumn = true;
          assert.equal(
            isPlainObject(expandedItem) &&
              Object.prototype.hasOwnProperty.call(expandedItem, droppedV4Column),
            false,
            "H-v4 missing column: decoder backfilled dropped column from baseline",
          );
        }
      }
      assert.equal(
        sawBaselineColumn,
        true,
        "H-v4 missing column: baseline must still carry the dropped column",
      );
    }

    const v4MissingBase = cloneJson(v4.user);
    const v4MissingBaseTable = v4Group(v4MissingBase);
    const v4BaseFields = v4MissingBaseTable.fields as string[];
    const requiredBase = INDEPENDENT_COVERAGE_BASE_FIELDS[5];
    assert.equal(requiredBase, "asks_user");
    const requiredIndex = v4BaseFields.indexOf(requiredBase);
    assert.equal(requiredIndex, 5, "H-v4 required base column index");
    v4BaseFields.splice(requiredIndex, 1);
    for (let i = 0; i < (v4MissingBaseTable.rows as unknown[][]).length; i += 1) {
      const row = [...(v4MissingBaseTable.rows as unknown[][])[i]!];
      row.splice(requiredIndex, 1);
      (v4MissingBaseTable.rows as unknown[][])[i] = row;
    }
    assert.equal(
      coverageKeysLegal(v4BaseFields),
      false,
      "H-v4 missing required base column must not remain a legal compact shape",
    );
    assertReverseThrows(v4MissingBase, "H-v4 missing required base column");

    const v4Dup = cloneJson(v4.user);
    const v4DupFields = v4Group(v4Dup).fields as string[];
    v4DupFields[1] = v4DupFields[0]!;
    assertReverseThrows(v4Dup, "H-v4 duplicate column");

    const v4UnknownCol = cloneJson(v4.user);
    const v4UnknownTable = v4Group(v4UnknownCol);
    (v4UnknownTable.fields as string[]).push("unknown_extra");
    for (let i = 0; i < (v4UnknownTable.rows as unknown[][]).length; i += 1) {
      (v4UnknownTable.rows as unknown[][])[i] = [
        ...(v4UnknownTable.rows as unknown[][])[i]!,
        "x",
      ];
    }
    assertReverseThrows(v4UnknownCol, "H-v4 unknown column");

    const v4Ver = cloneJson(v4.user);
    v4Group(v4Ver).version = "di21.primary.coverage.row.v0";
    assertReverseThrows(v4Ver, "H-v4 unknown version");

    const v4Wrap = cloneJson(v4.user);
    const wrapItems = (
      (v4Wrap.understanding_state as Record<string, unknown>).report_coverage as Record<string, unknown>
    ).items as Array<Record<string, unknown>>;
    wrapItems[groupIndex] = { ...wrapItems[groupIndex], extra_wrapper: true };
    assertReverseThrows(v4Wrap, "H-v4 extra wrapper field");

    const v4Damaged = cloneJson(v4.user);
    v4Group(v4Damaged).rows = "damaged";
    assertReverseThrows(v4Damaged, "H-v4 damaged group");

    const v4Mixed = cloneJson(v4.user);
    const v4MixedItems = (
      (v4Mixed.understanding_state as Record<string, unknown>).report_coverage as Record<
        string,
        unknown
      >
    ).items as unknown[];
    v4MixedItems.push({ page_id: "mixed_unknown" });
    assertReverseThrows(v4Mixed, "H-v4 mixed structure");

    const v4Illegal = cloneJson(ordinary!.user);
    const v4IllegalItems = (
      (v4Illegal.understanding_state as Record<string, unknown>).report_coverage as Record<
        string,
        unknown
      >
    ).items as Array<Record<string, unknown>>;
    assert.ok(v4IllegalItems[0]);
    v4IllegalItems[0] = { ...v4IllegalItems[0]!, unknown_extra: true };
    const v4IllegalBuilt = projection.buildPrimaryLosslessCandidate(v4Illegal, "v4_only");
    assert.equal(v4IllegalBuilt.user, v4Illegal);
    assert.equal(v4IllegalBuilt.hits.v4_coverage_groups, 0);

    const v2dup = cloneJson(v2.user);
    const v2dupDc = v2dup.decision_context as Record<string, unknown>;
    const v2dupFacts = v2dupDc.reality_facts as Array<Record<string, unknown>>;
    v2dupFacts.push({ ...v2dupFacts[0]! });
    assertReverseThrowsOrMismatches(v2dup, "H-v2 duplicate identity");

    const v2ver = cloneJson(v2.user);
    (v2ver.answer_interpretation_context as Record<string, unknown>).context_version = 99;
    assertReverseThrowsOrMismatches(v2ver, "H-v2 version mismatch");

    const sameText = cloneJson(v2.user);
    const sameAic = sameText.answer_interpretation_context as Record<string, unknown>;
    const sameFacts = sameAic.related_reality_facts as Array<Record<string, unknown>>;
    const refRow = sameFacts.find((row) => isRefObject(row.statement));
    assert.ok(refRow);
    const other = sameFacts.find((row) => row.fact_id !== refRow!.fact_id);
    if (other && typeof other.statement === "string") {
      other.statement = (
        (v2.user.decision_context as Record<string, unknown>).reality_facts as Array<
          Record<string, unknown>
        >
      ).find((row) => row.fact_id === refRow!.fact_id)?.statement;
    }
    const dcFactsForSwap = (sameText.decision_context as Record<string, unknown>)
      .reality_facts as Array<Record<string, unknown>>;
    if (dcFactsForSwap.length >= 2) {
      const firstId = dcFactsForSwap[0]!.fact_id;
      dcFactsForSwap[0]!.fact_id = dcFactsForSwap[1]!.fact_id;
      dcFactsForSwap[1]!.fact_id = firstId;
    }
    assertReverseThrowsOrMismatches(sameText, "H-v2 same text different identity");

    const v2dupConstraint = cloneJson(v2.user);
    const v2dupConstraintDc = v2dupConstraint.decision_context as Record<string, unknown>;
    const v2dupConstraints = v2dupConstraintDc.constraints as Array<Record<string, unknown>>;
    assert.ok(v2dupConstraints[0]);
    v2dupConstraints.push({ ...v2dupConstraints[0]! });
    assertReverseThrowsOrMismatches(v2dupConstraint, "H-v2 duplicate constraint identity");

    const sameConstraintText = cloneJson(v2.user);
    const constraintRows = (sameConstraintText.decision_context as Record<string, unknown>)
      .constraints as Array<Record<string, unknown>>;
    const aicConstraintRows = (
      sameConstraintText.answer_interpretation_context as Record<string, unknown>
    ).related_constraints as Array<Record<string, unknown>>;
    const constraintRefRow = aicConstraintRows.find((row) => isRefObject(row.statement));
    assert.ok(constraintRefRow);
    if (constraintRows.length >= 2) {
      const firstConstraintId = constraintRows[0]!.constraint_id;
      constraintRows[0]!.constraint_id = constraintRows[1]!.constraint_id;
      constraintRows[1]!.constraint_id = firstConstraintId;
    } else {
      constraintRows[0]!.constraint_id = `${String(constraintRefRow!.constraint_id)}__swapped`;
    }
    assertReverseThrowsOrMismatches(
      sameConstraintText,
      "H-v2 same constraint text different identity",
    );
  });

  await check("I. V2 skip conditions: missing AIC target, duplicate id, version mismatch", () => {
    const ordinary = capturedRounds.find((r) => r.label === "zh_ordinary_answer_multiturn");
    assert.ok(ordinary);
    const unit = compactPrimaryUserObject(cloneJson(ordinary!.user));
    const missingTarget = cloneJson(unit);
    const dc = missingTarget.decision_context as Record<string, unknown>;
    dc.reality_facts = [];
    const missingBuilt = projection.buildPrimaryLosslessCandidate(missingTarget, "v2");
    assert.equal(missingBuilt.hits.v2_aic_fact_refs, 0);

    const dup = cloneJson(unit);
    const dupDc = dup.decision_context as Record<string, unknown>;
    const dupFacts = dupDc.reality_facts as Array<Record<string, unknown>>;
    if (dupFacts[0]) {
      dupFacts.push({ ...dupFacts[0] });
      const dupBuilt = projection.buildPrimaryLosslessCandidate(dup, "v2");
      assert.equal(dupBuilt.hits.v2_aic_fact_refs, 0);
    }

    const stale = cloneJson(unit);
    const staleAic = stale.answer_interpretation_context as Record<string, unknown>;
    staleAic.context_version = 99;
    const staleBuilt = projection.buildPrimaryLosslessCandidate(stale, "v2");
    assert.equal(staleBuilt.hits.v2_aic_fact_refs, 0);
    assert.equal(staleBuilt.hits.v2_aic_constraint_refs, 0);

    const positive = projection.buildPrimaryLosslessCandidate(ordinary!.user, "v2");
    assert.ok(positive.hits.v2_aic_fact_refs > 0 && positive.hits.v2_aic_constraint_refs > 0);
    const fromPositiveMissing = cloneJson(ordinary!.user);
    (fromPositiveMissing.decision_context as Record<string, unknown>).reality_facts = [];
    assert.equal(
      projection.buildPrimaryLosslessCandidate(fromPositiveMissing, "v2").hits.v2_aic_fact_refs,
      0,
    );
    const fromPositiveDup = cloneJson(ordinary!.user);
    const posFacts = (fromPositiveDup.decision_context as Record<string, unknown>)
      .reality_facts as Array<Record<string, unknown>>;
    posFacts.push({ ...posFacts[0]! });
    assert.equal(
      projection.buildPrimaryLosslessCandidate(fromPositiveDup, "v2").hits.v2_aic_fact_refs,
      0,
    );
    const fromPositiveMissingConstraint = cloneJson(ordinary!.user);
    (fromPositiveMissingConstraint.decision_context as Record<string, unknown>).constraints =
      [];
    assert.equal(
      projection.buildPrimaryLosslessCandidate(fromPositiveMissingConstraint, "v2").hits
        .v2_aic_constraint_refs,
      0,
    );
    const fromPositiveDupConstraint = cloneJson(ordinary!.user);
    const posConstraints = (
      fromPositiveDupConstraint.decision_context as Record<string, unknown>
    ).constraints as Array<Record<string, unknown>>;
    assert.ok(posConstraints[0]);
    posConstraints.push({ ...posConstraints[0]! });
    assert.equal(
      projection.buildPrimaryLosslessCandidate(fromPositiveDupConstraint, "v2").hits
        .v2_aic_constraint_refs,
      0,
    );
  });

  await check("J. isolation and prompt block stats", () => {
    for (const rel of [
      "lib/poju/decision-intake/primary-qa-user-compact.ts",
      "lib/poju/decision-intake/primary-qa-model.ts",
      "lib/poju/decision-intake/primary-qa-developer-prompt.ts",
      "lib/poju/decision-intake/adaptive-turn.ts",
      "lib/poju/decision-intake/index.ts",
      "lib/poju/decision-intake/primary-qa-definition-ref-projection.ts",
      "package.json",
    ]) {
      sourceHasNoProjectionImport(rel);
    }
    const zh = buildPrimaryQaDeveloperPrompt("zh");
    const en = buildPrimaryQaDeveloperPrompt("en");
    const zhBlocks = promptBlockSizes(zh);
    const enBlocks = promptBlockSizes(en);
    console.log("PROMPT_BLOCK_TABLE");
    console.log(
      JSON.stringify({
        zh: { total: measureText(zh), blocks: zhBlocks },
        en: { total: measureText(en), blocks: enBlocks },
        inactive_when_no_dedicated_flow: [
          "pending_control_overlap",
          "pending_answer_overlap",
          "conflict_clarification_overlap",
        ],
      }),
    );
    assert.ok(zh.includes("PRIMARY_AGENT_WORK_PROTOCOL_H5_R1"));
    assert.equal(
      capturedRounds.some((r) => r.developerPrompt.includes("need_row_table")),
      false,
    );
  });

  await check("K. request isolation and fetch still blocked", async () => {
    const first = capturedRounds[0];
    const second = capturedRounds[1];
    assert.ok(first && second);
    const beforeFirst = snapshotAuthorities(first!.user);
    const beforeSecond = snapshotAuthorities(second!.user);
    const a = projection.projectPrimaryLosslessCandidate(first!.user, "v5", {
      developerPrompt: first!.developerPrompt,
    });
    const b = projection.projectPrimaryLosslessCandidate(second!.user, "v5", {
      developerPrompt: second!.developerPrompt,
    });
    const aAgain = projection.projectPrimaryLosslessCandidate(first!.user, "v5", {
      developerPrompt: first!.developerPrompt,
    });
    assert.equal(first!.label === second!.label, false);
    assert.notEqual(JSON.stringify(first!.user), JSON.stringify(second!.user));
    assert.deepEqual(snapshotAuthorities(first!.user), beforeFirst);
    assert.deepEqual(snapshotAuthorities(second!.user), beforeSecond);
    assert.notEqual(JSON.stringify(a.user), JSON.stringify(b.user));
    assertJsonEqual(aAgain.user, a.user, "isolation reapply first candidate");
    if (a.accepted) {
      assert.notEqual(
        JSON.stringify(a.user.decision_context),
        JSON.stringify(b.user.decision_context),
      );
    }
    const builtA = projection.buildPrimaryLosslessCandidate(first!.user, "v5");
    const builtB = projection.buildPrimaryLosslessCandidate(second!.user, "v5");
    assert.notEqual(JSON.stringify(builtA.user), JSON.stringify(builtB.user));
    assert.notEqual(
      JSON.stringify(builtA.user.current_user_message),
      JSON.stringify(builtB.user.current_user_message),
    );
    const secondId = (second!.user.current_user_message as { id?: string } | undefined)
      ?.id;
    assert.ok(secondId, "second request current_user_message.id");
    assert.equal(JSON.stringify(builtA.user).includes(secondId), false);
    let blocked = false;
    try {
      await fetch("https://example.invalid/r2b-offline");
    } catch (err) {
      blocked = err instanceof Error && err.message === OFFLINE_BLOCK;
    }
    assert.equal(blocked, true);
  });

  await check("L. authorities stay immutable and existing essay refs remain", () => {
    const sample = capturedRounds.find((r) => r.label === "zh_first_near_pipeline_cap") ?? capturedRounds[0];
    assert.ok(sample);
    const before = snapshotAuthorities(sample!.user);
    const frozen = deepFreeze(cloneJson(sample!.user));
    const built = projection.buildPrimaryLosslessCandidate(frozen, "v5");
    projection.projectPrimaryLosslessCandidate(frozen, "v5", {
      developerPrompt: sample!.developerPrompt,
    });
    assert.deepEqual(snapshotAuthorities(sample!.user), before);
    assert.equal(JSON.stringify(frozen), before.user);
    if (built.user !== frozen) {
      assertReversible(sample!.user, built.user, "immutable-v5");
    }
    const essayBefore = countEssayRefs(sample!.user);
    const essayAfter = countEssayRefs(built.user);
    assert.equal(essayAfter, essayBefore);
    const essayRounds = capturedRounds.filter((round) => countEssayRefs(round.user) > 0);
    assert.ok(essayRounds.length > 0, "at least one captured USER already has essay refs");
    for (const round of essayRounds) {
      const roundBuilt = projection.buildPrimaryLosslessCandidate(round.user, "v5");
      assert.equal(
        countEssayRefs(roundBuilt.user),
        countEssayRefs(round.user),
        `${round.label} existing essay refs remain`,
      );
    }
  });

  await check("M. ordinary authorization loop and three ask branches", async () => {
    const session = await fixture.buildAnswerSession({
      sessionId: "sess_r2b_auth_loop",
      locale: "zh",
      originalQuestion: "我是否应该现在换工作？",
      lastQuestion: "有哪些硬性约束绝对不能突破？",
    });
    const loop = await fixture.captureOrdinaryAnswer({
      label: "zh_auth_loop",
      session,
      statement: "现金储备只够三个月，这是硬约束。",
      sourceTurnId: "turn_r2b_auth_loop",
      locale: "zh",
      askMode: "ask",
      extractConstraint: true,
    });
    assert.equal(loop.constructor_captured, true);
    assert.equal(loop.parse_ok, true, "auth loop parse_ok");
    assert.equal(loop.call_count, 1);
    assert.equal(loop.authorization_result, "authorized");
    assert.equal(loop.turn_result, "planned");
    assert.ok(loop.authorized_question);
    capturedRounds.push(loop);

    const noAskSession = fixture.markBlockingDirsKnown(
      await fixture.buildAnswerSession({
        sessionId: "sess_r2b_no_ask",
        locale: "zh",
        originalQuestion: "我是否应该现在换工作？",
        lastQuestion: "有哪些硬性约束绝对不能突破？",
      }),
    );
    const { refreshDecisionUnderstanding } = await import(
      "../lib/poju/decision-intake/understanding-state"
    );
    const noAskReady = refreshDecisionUnderstanding(noAskSession, {
      now: fixture.DI21_SYNTH_NOW,
    });
    const noAsk = await fixture.captureOrdinaryAnswer({
      label: "zh_legal_no_ask",
      session: noAskReady,
      statement: "我暂时没有新的硬约束要补充。",
      sourceTurnId: "turn_r2b_no_ask",
      locale: "zh",
      askMode: "no_ask",
    });
    assert.equal(noAsk.constructor_captured, true);
    assert.equal(noAsk.parse_ok, true, "legal no-ask parse_ok");
    const noAskMust = (noAsk.user.turn_control as { must_ask?: boolean }).must_ask;
    if (noAskMust === true) {
      throw new Error("BLOCKED: legal no-ask fixture still has must_ask true");
    }
    assert.equal(noAsk.authorization_result, "legal_no_ask");
    assert.equal(noAsk.authorized_question, null);
    capturedRounds.push(noAsk);

    const miss = await fixture.captureOrdinaryAnswer({
      label: "zh_must_ask_miss",
      session,
      statement: "我还需要再想想。",
      sourceTurnId: "turn_r2b_must_ask_miss",
      locale: "zh",
      askMode: "must_ask_miss",
    });
    assert.equal(miss.constructor_captured, true);
    assert.equal((miss.user.turn_control as { must_ask?: boolean }).must_ask, true);
    assert.equal(miss.parse_ok, true, "must-ask miss still parses");
    assert.equal(miss.turn_result, "ask_authorization_rejected");
    assert.match(String(miss.authorization_result), /must_ask_without_primary_selection/);
    capturedRounds.push(miss);

    const structural = await fixture.captureOrdinaryAnswer({
      label: "zh_structural_reject",
      session,
      statement: "我还需要再想想约束。",
      sourceTurnId: "turn_r2b_structural",
      locale: "zh",
      askMode: "structural_reject",
    });
    assert.equal(structural.constructor_captured, true);
    assert.equal(structural.parse_ok, false, "structural reject parse_ok");
    assert.notEqual(structural.turn_result, "planned");
    assert.equal(structural.authorized_question, null);
    capturedRounds.push(structural);
  });

  await check("N. Plain A/B omission of four compat fields", async () => {
    const session = await fixture.buildAnswerSession({
      sessionId: "sess_r2c_plain_ab",
      locale: "zh",
      originalQuestion: "我是否应该现在换工作？",
      lastQuestion: "有哪些硬性约束绝对不能突破？",
    });
    const sessionA = cloneJson(session);
    const sessionB = cloneJson(session);
    const PLAIN_AB_IGNORABLE_FIELDS = [] as const;
    const PLAIN_AB_PROTECTED_FIELDS = [
      "investigation_path.assessed_at",
      "answer_source.sent_question_id",
      "last_sent_plan_id",
      "plan_id",
      "need_ids",
      "authorized_need_ids",
    ] as const;

    function collectDiffPaths(
      left: unknown,
      right: unknown,
      prefix: string,
    ): string[] {
      if (JSON.stringify(left) === JSON.stringify(right)) return [];
      if (
        left === null ||
        right === null ||
        typeof left !== "object" ||
        typeof right !== "object"
      ) {
        return [prefix];
      }
      if (Array.isArray(left) || Array.isArray(right)) {
        if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
          return [prefix];
        }
        const paths: string[] = [];
        for (let i = 0; i < left.length; i += 1) {
          paths.push(...collectDiffPaths(left[i], right[i], `${prefix}[${i}]`));
        }
        return paths;
      }
      const leftObj = left as Record<string, unknown>;
      const rightObj = right as Record<string, unknown>;
      const keys = new Set([...Object.keys(leftObj), ...Object.keys(rightObj)]);
      const paths: string[] = [];
      for (const key of keys) {
        const path = `${prefix}.${key}`;
        if (!(key in leftObj) || !(key in rightObj)) {
          paths.push(path);
          continue;
        }
        paths.push(...collectDiffPaths(leftObj[key], rightObj[key], path));
      }
      return paths;
    }

    function plainRoundSnapshot(
      round: Awaited<ReturnType<typeof fixture.captureOrdinaryAnswer>>,
    ) {
      return {
        parse_ok: round.parse_ok,
        authorization_result: round.authorization_result,
        turn_result: round.turn_result,
        persist_error: round.persist_error,
        authorized_question: round.authorized_question,
        answer_source: round.answer_source,
        plan_id: round.plan?.plan_id ?? null,
        plan_candidate_id: round.plan?.candidate_id ?? null,
        plan_need_ids: round.plan?.need_ids ?? null,
        plan_built_at: round.plan?.built_at ?? null,
        facts: round.business?.facts ?? null,
        constraints: round.business?.constraints ?? null,
        investigation_path: round.business?.investigation_path ?? null,
        current_intake_layer: round.business?.current_intake_layer ?? null,
        dc_version: round.business?.dc_version ?? null,
        blueprint_version: round.business?.blueprint_version ?? null,
        readiness_verdict: round.business?.readiness_verdict ?? null,
        can_ask: round.business?.can_ask ?? null,
        report_coverage: round.business?.report_coverage ?? null,
        last_sent_plan_id: round.business?.last_sent_plan_id ?? null,
        last_sent_need_ids: round.business?.last_sent_need_ids ?? null,
        last_sent_dir_ids: round.business?.last_sent_dir_ids ?? null,
        last_sent_ddr_ids: round.business?.last_sent_ddr_ids ?? null,
        last_sent_role_codes: round.business?.last_sent_role_codes ?? null,
        last_sent_question_text: round.business?.last_sent_question_text ?? null,
        next_plan_need_ids: round.business?.next_plan_need_ids ?? null,
        next_plan_dir_ids: round.business?.next_plan_dir_ids ?? null,
        next_plan_ddr_ids: round.business?.next_plan_ddr_ids ?? null,
        next_plan_role_codes: round.business?.next_plan_role_codes ?? null,
        next_plan_question_text: round.business?.next_plan_question_text ?? null,
        response_text: round.business?.response_text ?? null,
        suggested_replies: round.business?.suggested_replies ?? null,
        asked_count: round.asked_count,
      };
    }

    let a: Awaited<ReturnType<typeof fixture.captureConsecutiveOrdinaryRounds>> | null =
      null;
    let b: Awaited<ReturnType<typeof fixture.captureConsecutiveOrdinaryRounds>> | null =
      null;
    try {
      await fixture.enableDi21DateClock(fixture.DI21_SYNTH_NOW_R1);
      fixture.assertDi21DateClock(fixture.DI21_SYNTH_NOW_R1);
      a = await fixture.captureConsecutiveOrdinaryRounds({
        session: sessionA,
        locale: "zh",
        round1Statement: "现金储备只够三个月，这是硬约束。",
        round1TurnId: "turn_r2c_plain_r1",
        round2Statement: "家庭照护也不能中断，这也是硬约束。",
        round2TurnId: "turn_r2c_plain_r2",
        assistantTurnId: "a_r2c_plain_ask",
        extractConstraint: true,
        askMode: "ask",
      });
      await fixture.enableDi21DateClock(fixture.DI21_SYNTH_NOW_R1);
      fixture.assertDi21DateClock(fixture.DI21_SYNTH_NOW_R1);
      b = await fixture.captureConsecutiveOrdinaryRounds({
        session: sessionB,
        locale: "zh",
        round1Statement: "现金储备只够三个月，这是硬约束。",
        round1TurnId: "turn_r2c_plain_r1",
        round2Statement: "家庭照护也不能中断，这也是硬约束。",
        round2TurnId: "turn_r2c_plain_r2",
        assistantTurnId: "a_r2c_plain_ask",
        extractConstraint: true,
        askMode: "ask",
        omitPlainCompatFields: true,
      });
    } finally {
      await fixture.restoreDi21DateClock();
    }
    if (!a || !b) {
      throw new Error("plain_ab_capture_missing");
    }

    await fixture.assertOrdinarySentPlanIdentityLoop({ group: "A", capture: a });
    await fixture.assertOrdinarySentPlanIdentityLoop({ group: "B", capture: b });
    assert.equal(
      a.round1.plan?.plan_id,
      b.round1.plan?.plan_id,
      "A/B round1 original plan_id",
    );
    assert.equal(
      a.round2.plan?.plan_id ?? null,
      b.round2.plan?.plan_id ?? null,
      "A/B round2 original plan_id",
    );

    const aSnap = {
      attached: a.attached,
      asked_count_after_attach: a.asked_count_after_attach,
      round1: plainRoundSnapshot(a.round1),
      round2: plainRoundSnapshot(a.round2),
    };
    const bSnap = {
      attached: b.attached,
      asked_count_after_attach: b.asked_count_after_attach,
      round1: plainRoundSnapshot(b.round1),
      round2: plainRoundSnapshot(b.round2),
    };
    const businessEqual =
      JSON.stringify(aSnap) === JSON.stringify(bSnap);
    const diffPaths = businessEqual
      ? []
      : [
          ...collectDiffPaths(aSnap.round1, bSnap.round1, "round1"),
          ...collectDiffPaths(aSnap.round2, bSnap.round2, "round2"),
          ...(a.attached === b.attached ? [] : ["attached"]),
          ...(a.asked_count_after_attach === b.asked_count_after_attach
            ? []
            : ["asked_count_after_attach"]),
        ];
    console.log("PLAIN_AB_TABLE");
    console.log(
      JSON.stringify({
        fields: [...INDEPENDENT_PLAIN_COMPAT_FIELDS],
        consecutive_rounds: ["round1", "round2"],
        ignorable_runtime_fields: [...PLAIN_AB_IGNORABLE_FIELDS],
        protected_identity_fields: [...PLAIN_AB_PROTECTED_FIELDS],
        a_r1_parse_ok: a.round1.parse_ok,
        b_r1_parse_ok: b.round1.parse_ok,
        a_r2_parse_ok: a.round2.parse_ok,
        b_r2_parse_ok: b.round2.parse_ok,
        a_r1_authorization: a.round1.authorization_result,
        b_r1_authorization: b.round1.authorization_result,
        a_r2_authorization: a.round2.authorization_result,
        b_r2_authorization: b.round2.authorization_result,
        a_attached: a.attached,
        b_attached: b.attached,
        business_equal: businessEqual,
        diff_paths: diffPaths,
        compatible_slots_may_differ: [...INDEPENDENT_PLAIN_COMPAT_FIELDS],
      }),
    );
    if (!businessEqual || businessEqual !== true) {
      throw new Error(
        `BLOCKED: Plain omission changed a business result; omission plan stopped; paths=${diffPaths.join(",")}`,
      );
    }
    assert.equal(businessEqual, true);
    assert.equal(a.round1.parse_ok, true);
    assert.equal(b.round1.parse_ok, true);
    assert.equal(a.round2.parse_ok, true);
    assert.equal(b.round2.parse_ok, true);
    assert.equal(a.attached, true);
    assert.equal(b.attached, true);
    assert.deepEqual(
      a.round2.answer_source?.authorized_need_ids,
      a.round1.plan?.need_ids,
    );
    assert.deepEqual(
      b.round2.answer_source?.authorized_need_ids,
      b.round1.plan?.need_ids,
    );

    const tamperedA = cloneJson(a);
    if (!tamperedA.round2.answer_source) {
      throw new Error("negative_identity_missing_cloned_asr");
    }
    const originalSentQuestionId = a.round2.answer_source?.sent_question_id;
    tamperedA.round2.answer_source.sent_question_id = `${originalSentQuestionId}_tampered`;
    let negativeFailed = false;
    try {
      await fixture.assertOrdinarySentPlanIdentityLoop({
        group: "A",
        capture: tamperedA,
      });
    } catch (err) {
      negativeFailed =
        err instanceof Error && err.message.startsWith("identity_A_plan_loop:");
    }
    assert.equal(
      negativeFailed,
      true,
      "tampered ASR sent_question_id must break the identity loop",
    );
    assert.equal(
      a.round2.answer_source?.sent_question_id,
      originalSentQuestionId,
      "negative clone must not mutate the normal comparison sample",
    );

    capturedRounds.push(a.round1, a.round2, b.round1, b.round2);
  });

  await check("D. composition and candidate tables", () => {
    assert.ok(capturedRounds.length >= 12);
    for (const round of capturedRounds) {
      analyzeCaptured(round);
    }
    console.log("COMPOSITION_TABLE");
    console.log(JSON.stringify(compositionRows));
    console.log("CANDIDATE_TABLE");
    console.log(JSON.stringify(candidateRows));
    console.log("HIT_TABLE");
    console.log(JSON.stringify(hitRows));
    const focus = candidateRows.filter((row) =>
      ["v3_only", "v4_only", "v34_only", "v5"].includes(String(row.variant)),
    );
    console.log("AGGREGATE_V3_V4_V34_V5");
    console.log(
      JSON.stringify(
        focus.map((row) => ({
          label: row.label,
          variant: row.variant,
          accepted: row.accepted,
          user_utf8_delta: row.user_utf8_delta,
          body_utf8_delta: row.body_utf8_delta,
          reading_note_utf8: row.reading_note_utf8,
          hits: row.hits,
        })),
      ),
    );
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "offline_main_failed");
  process.exit(1);
});
