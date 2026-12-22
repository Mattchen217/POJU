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
          if (isRefObject(baseSnap[key])) continue;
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

  const cloneAic = clone.answer_interpretation_context;
  const cloneDc = clone.decision_context;
  if (isPlainObject(cloneAic) && isPlainObject(cloneDc)) {
    const aicFacts = cloneAic.related_reality_facts;
    const dcFacts = cloneDc.reality_facts;
    if (Array.isArray(aicFacts) && Array.isArray(dcFacts)) {
      for (let i = 0; i < aicFacts.length; i += 1) {
        const row = aicFacts[i];
        if (!isPlainObject(row) || !isRefObject(row.statement)) continue;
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
    if (Array.isArray(aicConstraints) && Array.isArray(dcConstraints)) {
      for (let i = 0; i < aicConstraints.length; i += 1) {
        const row = aicConstraints[i];
        if (!isPlainObject(row) || !isRefObject(row.statement)) continue;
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
  if (isPlainObject(needsBlock) && isPlainObject(needsBlock.need_row_table)) {
    const table = needsBlock.need_row_table;
    if (table.version !== "di21.primary.need.row.v1") {
      throw new Error("v3_unknown_table_version");
    }
    if (!Array.isArray(table.fields) || !Array.isArray(table.rows)) {
      throw new Error("v3_table_shape");
    }
    const fields = table.fields;
    if (fields.some((field) => typeof field !== "string")) {
      throw new Error("v3_non_string_field");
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
        if (!Object.prototype.hasOwnProperty.call(row, i) && row[i] === undefined) {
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
  }

  const us = clone.understanding_state;
  if (isPlainObject(us) && isPlainObject(us.report_coverage) && Array.isArray(us.report_coverage.items)) {
    const expanded: unknown[] = [];
    for (const item of us.report_coverage.items) {
      if (isPlainObject(item) && isPlainObject(item.coverage_row_table)) {
        const table = item.coverage_row_table;
        if (table.version !== "di21.primary.coverage.row.v1") {
          throw new Error("v4_unknown_table_version");
        }
        if (!Array.isArray(table.fields) || !Array.isArray(table.rows)) {
          throw new Error("v4_table_shape");
        }
        for (const row of table.rows) {
          if (!Array.isArray(row) || row.length !== table.fields.length) {
            throw new Error("v4_row_length");
          }
          const obj: Record<string, unknown> = {};
          for (let i = 0; i < table.fields.length; i += 1) {
            const key = table.fields[i];
            if (typeof key !== "string") throw new Error("v4_non_string_field");
            obj[key] = row[i];
          }
          expanded.push(obj);
        }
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
  const { buildOpenRouterResponsesBody } = await import(
    "../lib/llm/openrouter-responses"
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
    const body = buildOpenRouterResponsesBody({
      model: "openai/gpt-6-luna-pro",
      messages: round.messages as Array<{
        role: "user" | "assistant" | "system";
        content: string;
      }>,
      max_output_tokens: 20_000,
      temperature: 0.2,
      json_mode: true,
      reasoning: { effort: "high", summary: "auto" },
      session_id: "offline_synth",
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
      const notePrompt = built.reading_note
        ? `${round.developerPrompt}\n${built.reading_note}`
        : round.developerPrompt;
      const candidateBody = buildOpenRouterResponsesBody({
        model: "openai/gpt-6-luna-pro",
        messages: [
          { role: "system", content: notePrompt },
          { role: "user", content: candidateJson },
        ],
        max_output_tokens: 20_000,
        temperature: 0.2,
        json_mode: true,
        reasoning: { effort: "high", summary: "auto" },
        session_id: "offline_synth",
      });
      const candidateBodyJson = JSON.stringify(candidateBody);
      const userDelta = utf8Bytes(candidateJson) - utf8Bytes(userJson);
      const bodyDelta = utf8Bytes(candidateBodyJson) - utf8Bytes(baseBody);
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
        reading_note_utf8: built.reading_note ? utf8Bytes(built.reading_note) : 0,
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
    assert.equal(result.ok, true);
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
      if (captured.constructor_error || !captured.user.init_only) {
        throw new Error(
          `${row.label} first-turn capture failed: ${captured.constructor_error ?? "missing_init_only"}`,
        );
      }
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
          verification_level: "user_stated",
          source_stage: "collecting",
          source_turn_id: "turn_src_b",
          user_confirmed: true,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
          corrects_fact_ids: ["fact_role_a"],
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
          content: "",
          timestamp: fixture.DI21_SYNTH_NOW,
          client_id: "pfa_mirror",
          conversation_provenance: { kind: "pfa_display_only" },
        } as never,
      ],
    });
    const captured = await fixture.captureOrdinaryAnswer({
      label: "zh_ordinary_answer_multiturn",
      session,
      statement: "现金储备只够三个月，这是硬约束。",
      sourceTurnId: "turn_r2b_answer_1",
      locale: "zh",
    });
    if (captured.constructor_error) {
      throw new Error(`ordinary capture failed: ${captured.constructor_error}`);
    }
    const facts = (
      (captured.user.decision_context as Record<string, unknown>)
        .reality_facts as Array<Record<string, unknown>>
    );
    assert.ok(facts.length >= 2);
    const ids = facts.map((f) => f.fact_id);
    assert.ok(ids.includes("fact_role_a"));
    assert.ok(ids.includes("fact_role_b"));
    const history = captured.user.conversation_history as Array<{
      content: string;
      turn_id: string | null;
    }>;
    assert.ok(history.length >= 3);
    capturedRounds.push(captured);

    const second = await fixture.captureOrdinaryAnswer({
      label: "zh_ordinary_answer_followup",
      session,
      statement: "家庭照护也不能中断，这也是硬约束。",
      sourceTurnId: "turn_r2b_answer_2",
      locale: "zh",
    });
    if (second.constructor_error) {
      throw new Error(`followup capture failed: ${second.constructor_error}`);
    }
    capturedRounds.push(second);
  });

  await check("C. dedicated contexts via constructor or labeled local overlay", async () => {
    const base = await fixture.buildAnswerSession({
      sessionId: "sess_r2b_dedicated",
      locale: "zh",
      originalQuestion: "我是否应该现在换工作？",
      lastQuestion: "有哪些硬性约束绝对不能突破？",
    });

    let pendingControlCaptured = false;
    try {
      const { validateTopicHypothesis, evaluateTopicReassessmentProposal } =
        await import("../lib/poju/decision-intake/topic-hypothesis");
      const { queueTopicReassessmentControl } = await import(
        "../lib/poju/decision-intake/topic-reassessment-blueprint-update"
      );
      const { REPORT_INFORMATION_NEEDS_VERSION: ver } = await import(
        "../lib/poju/decision-intake/report-information-needs.v1"
      );
      const hyp = validateTopicHypothesis({
        primary_topic_code: "relocation",
        secondary_topic_codes: [],
        confidence: "high",
        evidence_summary: "synthetic topic shift",
      });
      const proposal = evaluateTopicReassessmentProposal({
        topic_reassessment_required: true,
        hypothesis: hyp,
        blueprint: base.decision_blueprint,
      });
      const u = base.decision_understanding!;
      const queued = queueTopicReassessmentControl({
        session: {
          ...base,
          decision_understanding: {
            ...u,
            investigation_path: {
              current_focus: "topic_shift",
              selected_need_id: null,
              formal_question: null,
              selection_reason: "r2b",
              deferred_need_ids: [],
              not_relevant_need_ids: [],
              already_sufficient_need_ids: [],
              insufficient_evidence_need_ids: [],
              topic_reassessment_required: true,
              next_focus_hints: [],
              topic_hypothesis: hyp,
              topic_reassessment_proposal: proposal,
              report_information_needs_version: ver,
              context_id: u.context_id,
              context_version: u.context_version,
              blueprint_version: u.blueprint_version,
              assessed_at: fixture.DI21_SYNTH_NOW,
            },
          },
        },
        now: fixture.DI21_SYNTH_NOW,
        source_turn_id: "t_queue_r2b",
        source_statement: "我想把调查重点改到搬家这件事上",
      });
      const captured = await fixture.captureOrdinaryAnswer({
        label: "zh_pending_control",
        session: queued,
        statement: "我还在考虑这个主题调整。",
        sourceTurnId: "turn_r2b_pending_control",
        locale: "zh",
      });
      if (
        !captured.constructor_error &&
        captured.user.pending_control_context != null
      ) {
        captured.coverage = "e2e_constructor";
        capturedRounds.push(captured);
        pendingControlCaptured = true;
      }
    } catch {
      pendingControlCaptured = false;
    }
    if (!pendingControlCaptured) {
      const ordinary = capturedRounds.find((r) => r.label === "zh_ordinary_answer_multiturn");
      if (!ordinary) throw new Error("missing ordinary baseline for pending control overlay");
      capturedRounds.push({
        ...ordinary,
        label: "zh_pending_control_local",
        coverage: "local_user_plus_synthetic_context",
        user: fixture.overlayDedicatedContext(ordinary.user, "pending_control_context", {
          requires_pending_control_resolution: true,
          item_id: "ctrl_synth",
          kind: "topic_reassessment",
        }),
      });
    }

    let pendingAnswerCaptured = false;
    try {
      const { buildClarificationPlan } = await import(
        "../lib/poju/decision-intake/pending-answer-resolution"
      );
      const item = {
        item_id: "turn_src_a#0",
        source_turn_id: "turn_src_a",
        text: "我目前仍在职，也可能先看看其他选项。",
        semantic_kind: "reality_fact" as const,
        certainty: "unclear" as const,
        reason: "unclear_certainty" as const,
        sent_question_id: "qp_sess_r2b_dedicated",
        authorized_role_codes: ["v1/dir/DIR-STATUS-QUO/role/status_quo"],
        authorized_dir_ids: ["DIR-STATUS-QUO"],
        source_statement: "我目前仍在职，也可能先看看其他选项。",
        source_quote: "我目前仍在职",
        attempts: 0,
      };
      const seed = {
        status: "pending" as const,
        source_turn_id: item.source_turn_id,
        original_statement: item.source_statement,
        original_classification: "vague_answer" as const,
        unresolved_items: [item],
        rejected_items: [],
        authorized_role_codes: item.authorized_role_codes,
        authorized_dir_ids: item.authorized_dir_ids,
        sent_question_id: item.sent_question_id,
        clarification_plan: null,
        clarification_plan_id: null,
        resolving_item_id: item.item_id,
        source_turn_ids: [item.source_turn_id],
      };
      const plan = buildClarificationPlan({
        session: base,
        pending: seed,
        now: fixture.DI21_SYNTH_NOW,
        item,
      });
      if (plan) {
        const pendingSession = {
          ...base,
          pending_answer_resolution: {
            ...seed,
            clarification_plan: plan,
            clarification_plan_id: plan.plan_id,
          },
          adaptive_ask_plan: plan,
          decision_understanding: {
            ...base.decision_understanding!,
            last_sent_question: {
              question_text: plan.question_text,
              plan_id: plan.plan_id,
              direction_id: plan.direction_id,
              dir_ids: plan.dir_ids,
              ddr_ids: plan.ddr_ids,
              fact_role_codes: plan.fact_role_codes,
              turn_id: "turn_pending_answer",
              conflict_clarification: null,
            },
          },
        };
        const captured = await fixture.captureOrdinaryAnswer({
          label: "zh_pending_answer",
          session: pendingSession,
          statement: "我还不能确定那句话的角色。",
          sourceTurnId: "turn_r2b_pending_answer",
          locale: "zh",
        });
        if (
          !captured.constructor_error &&
          captured.user.pending_answer_context != null
        ) {
          capturedRounds.push(captured);
          pendingAnswerCaptured = true;
        }
      }
    } catch {
      pendingAnswerCaptured = false;
    }
    if (!pendingAnswerCaptured) {
      const ordinary = capturedRounds.find((r) => r.label === "zh_ordinary_answer_multiturn");
      if (!ordinary) throw new Error("missing ordinary baseline for pending answer overlay");
      capturedRounds.push({
        ...ordinary,
        label: "zh_pending_answer_local",
        coverage: "local_user_plus_synthetic_context",
        user: fixture.overlayDedicatedContext(ordinary.user, "pending_answer_context", {
          requires_pending_answer_resolution: true,
          item_id: "turn_src_a#0",
          source_turn_id: "turn_src_a",
        }),
      });
    }

    let conflictCaptured = false;
    try {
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
            fact_roles: ["status_quo"],
            related_dir_ids: ["DIR-STATUS-QUO"],
          },
          {
            fact_id: "fact_cf_b",
            statement: fixture.padToUtf16(90, "synthetic conflict statement beta "),
            status: "unverified",
            verification_level: "user_asserted",
            source_stage: "collecting",
            source_turn_id: "turn_cf_b",
            user_confirmed: false,
            fact_roles: ["status_quo"],
            related_dir_ids: ["DIR-STATUS-QUO"],
          },
        ],
        conflicts: [
          {
            conflict_id: "cf_live",
            fact_ids: ["fact_cf_a", "fact_cf_b"],
            conflict_field: "status_quo",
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
      const captured = await fixture.captureOrdinaryAnswer({
        label: "zh_conflict_clarification",
        session: withConflict,
        statement: "我还不能确定哪一条更准确。",
        sourceTurnId: "turn_r2b_conflict",
        locale: "zh",
      });
      if (
        !captured.constructor_error &&
        captured.user.conflict_clarification_context != null
      ) {
        capturedRounds.push(captured);
        conflictCaptured = true;
      }
    } catch {
      conflictCaptured = false;
    }
    if (!conflictCaptured) {
      const ordinary = capturedRounds.find((r) => r.label === "zh_ordinary_answer_multiturn");
      if (!ordinary) throw new Error("missing ordinary baseline for conflict overlay");
      capturedRounds.push({
        ...ordinary,
        label: "zh_conflict_local",
        coverage: "local_user_plus_synthetic_context",
        user: fixture.overlayDedicatedContext(
          ordinary.user,
          "conflict_clarification_context",
          {
            requires_conflict_clarification_resolution: true,
            conflict_id: "cf_live",
          },
        ),
      });
    }

    const ordinary = capturedRounds.find((r) => r.label === "zh_ordinary_answer_multiturn");
    if (!ordinary) throw new Error("missing ordinary baseline for coexistence");
    capturedRounds.push({
      ...ordinary,
      label: "zh_dedicated_coexistence_local",
      coverage: "local_user_plus_synthetic_context",
      user: {
        ...ordinary.user,
        pending_control_context: { kind: "synthetic_pending_control" },
        pending_answer_context: { kind: "synthetic_pending_answer" },
        conflict_clarification_context: { kind: "synthetic_conflict" },
      },
    });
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
  });

  await check("E. V2 positive hits are real replacements", () => {
    const ordinary = capturedRounds.find((r) => r.label === "zh_ordinary_answer_multiturn");
    assert.ok(ordinary);
    const built = projection.buildPrimaryLosslessCandidate(ordinary!.user, "v2");
    const aic = built.user.answer_interpretation_context;
    const baseAic = ordinary!.user.answer_interpretation_context;
    if (built.hits.v2_aic_fact_refs + built.hits.v2_aic_constraint_refs > 0) {
      assert.notEqual(built.user, ordinary!.user);
      assertReversible(ordinary!.user, built.user, "v2-ordinary");
      if (isPlainObject(aic) && Array.isArray(aic.related_reality_facts)) {
        for (let i = 0; i < aic.related_reality_facts.length; i += 1) {
          const row = aic.related_reality_facts[i];
          const baseRow =
            isPlainObject(baseAic) && Array.isArray(baseAic.related_reality_facts)
              ? baseAic.related_reality_facts[i]
              : null;
          if (isPlainObject(row) && isRefObject(row.statement)) {
            const idx = parseFactRef(row.statement.ref);
            assert.notEqual(idx, null);
            assert.equal(typeof (baseRow as { statement?: unknown })?.statement, "string");
          }
        }
      }
    } else {
      assert.equal(built.hits.v2_aic_fact_refs, 0);
      assert.equal(built.hits.v2_aic_constraint_refs, 0);
    }
  });

  await check("F. dedicated contexts skip V1/V2 new transforms", () => {
    for (const label of [
      "zh_pending_control",
      "zh_pending_control_local",
      "zh_pending_answer",
      "zh_pending_answer_local",
      "zh_conflict_clarification",
      "zh_conflict_local",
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
    if (v3.hits.v3_need_rows > 0) {
      assert.equal(v3.hits.v3_need_rows, 51);
      const block = v3.user.report_information_needs as Record<string, unknown>;
      assert.equal(Object.prototype.hasOwnProperty.call(block, "needs"), false);
      const table = block.need_row_table as Record<string, unknown>;
      assert.equal(table.version, projection.PRIMARY_NEED_ROW_TABLE_VERSION);
      assert.deepEqual(table.fields, [...projection.PRODUCTION_PROJECTED_NEED_FIELDS]);
      assertReversible(ordinary!.user, v3.user, "v3-only");
      const needs = (
        expandCandidateIndependently(ordinary!.user, v3.user)
          .report_information_needs as { needs: Array<Record<string, unknown>> }
      ).needs;
      assert.equal(needs.length, 51);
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
    }
    const v4 = projection.buildPrimaryLosslessCandidate(ordinary!.user, "v4_only");
    if (v4.hits.v4_coverage_groups > 0) {
      assertReversible(ordinary!.user, v4.user, "v4-only");
    }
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
    const a = projection.projectPrimaryLosslessCandidate(first!.user, "v5", {
      developerPrompt: first!.developerPrompt,
    });
    const b = projection.projectPrimaryLosslessCandidate(second!.user, "v5", {
      developerPrompt: second!.developerPrompt,
    });
    assert.equal(first!.label === second!.label, false);
    assert.notEqual(JSON.stringify(first!.user), JSON.stringify(second!.user));
    void a;
    void b;
    let blocked = false;
    try {
      await fetch("https://example.invalid/r2b-offline");
    } catch (err) {
      blocked = err instanceof Error && err.message === OFFLINE_BLOCK;
    }
    assert.equal(blocked, true);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "offline_main_failed");
  process.exit(1);
});
