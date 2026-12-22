/**
 * DI21 Primary definition-ref projection — offline acceptance.
 *
 *   node --require ./scripts/fixtures/register-server-only.cjs --import tsx scripts/test-di21-primary-definition-ref-projection-offline.ts
 *
 * Synthetic fixtures only. No Live / Luna / OpenRouter / replay / benchmark.
 * Network is blocked before any project module that could enter transport.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import dns from "node:dns";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { join } from "node:path";

const OFFLINE_BLOCK = "di21_primary_definition_ref_offline_network_blocked";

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

const CONCRETE_EVENT_REF = "decision_context.definition.concrete_event";
const DECISION_QUESTION_REF = "decision_context.definition.decision_question";
const ESSAY_REF_PATH = "current_user_message.text";
const NOW = "2026-12-11T10:00:00.000Z";
const NEED_CONSTRAINTS = "need:dc:DIR-OPT-CONSTRAINTS";
const NEED_OPTIONS = "need:dc:DIR-OPT-ON-TABLE";

let passed = 0;
let failed = 0;

type ProjectFn = (
  baseline: Readonly<Record<string, unknown>>,
) => Record<string, unknown>;

let projectPrimaryDefinitionRefs: ProjectFn;

async function check(label: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    if (err instanceof Error) {
      console.error(err.message);
    } else {
      console.error("non_error_failure");
    }
  }
}

function sha256Text(text: string): string {
  return createHash("sha256").update(text).digest("hex");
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

function assertDeepEqualSafe(actual: unknown, expected: unknown, label: string): void {
  if (!deepEqualSafe(actual, expected)) {
    throw new Error(`${label}: deep structure mismatch`);
  }
  assertJsonEqual(actual, expected, label);
}

function utf8Bytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

function padToUtf16(length: number, seed: string): string {
  if (seed.length === 0) {
    throw new Error("empty_seed");
  }
  let out = "";
  while (out.length < length) out += seed;
  return out.slice(0, length);
}

function longText(tag: string, length = 96): string {
  return padToUtf16(length, `${tag} synthetic definition body `);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isFixedDefinitionRef(
  value: unknown,
  expectedPath: string,
): value is { ref: string } {
  return (
    isPlainObject(value) &&
    Object.keys(value).length === 1 &&
    value.ref === expectedPath
  );
}

function isExistingRefRepresentation(value: unknown): boolean {
  return isPlainObject(value) && typeof value.ref === "string";
}

function snapshotField(
  user: Record<string, unknown>,
  key: "concrete_event" | "decision_question",
): unknown {
  const blueprint = user.decision_blueprint;
  if (!isPlainObject(blueprint) || !isPlainObject(blueprint.definition_snapshot)) {
    return undefined;
  }
  return blueprint.definition_snapshot[key];
}

function readOwnDefinitionTarget(
  clone: Record<string, unknown>,
  key: "concrete_event" | "decision_question",
): string {
  const dc = clone.decision_context;
  if (!isPlainObject(dc) || !isPlainObject(dc.definition)) {
    throw new Error(`oracle_missing_definition_for_${key}`);
  }
  if (!Object.prototype.hasOwnProperty.call(dc.definition, key)) {
    throw new Error(`oracle_missing_definition_target_${key}`);
  }
  const target = dc.definition[key];
  if (typeof target !== "string") {
    throw new Error(`oracle_non_string_definition_target_${key}`);
  }
  return target;
}

/**
 * Independent expander for refs newly introduced by this projection.
 * Baseline is used only to decide whether this field newly became a fixed ref.
 * Expansion reads the candidate clone's own decision_context.definition[key]
 * primitive string. Existing refs stay. Missing / non-string targets fail.
 * Does not import or reuse projection comparison / replacement helpers.
 */
function expandNewDefinitionRefs(
  baseline: Record<string, unknown>,
  candidate: Record<string, unknown>,
): Record<string, unknown> {
  const clone = JSON.parse(JSON.stringify(candidate)) as Record<string, unknown>;
  const blueprint = clone.decision_blueprint;
  if (!isPlainObject(blueprint) || !isPlainObject(blueprint.definition_snapshot)) {
    return clone;
  }
  const snapshot = blueprint.definition_snapshot;
  const fields = [
    ["concrete_event", CONCRETE_EVENT_REF],
    ["decision_question", DECISION_QUESTION_REF],
  ] as const;

  for (const [key, refPath] of fields) {
    const original = snapshotField(baseline, key);
    if (isExistingRefRepresentation(original)) {
      continue;
    }
    if (typeof original === "string" && isFixedDefinitionRef(snapshot[key], refPath)) {
      snapshot[key] = readOwnDefinitionTarget(clone, key);
    }
  }
  return clone;
}

function assertOracleRejectsCorruptedCandidate(
  baseline: Record<string, unknown>,
  corrupted: Record<string, unknown>,
  key: "concrete_event" | "decision_question",
  label: string,
): void {
  const baselineBody = snapshotField(baseline, key);
  let reverseRejected = false;
  try {
    assertReversible(baseline, corrupted, label);
  } catch {
    reverseRejected = true;
  }
  if (!reverseRejected) {
    throw new Error(`${label}: oracle accepted corrupted candidate`);
  }

  try {
    const expanded = expandNewDefinitionRefs(baseline, corrupted);
    if (JSON.stringify(snapshotField(expanded, key)) === JSON.stringify(baselineBody)) {
      throw new Error(`${label}: oracle refilled baseline body into corrupted candidate`);
    }
  } catch (err) {
    if (
      err instanceof Error &&
      err.message.includes("refilled baseline body")
    ) {
      throw err;
    }
    // Missing / non-string targets must fail expansion; that is a rejection.
  }
}

function assertExistingSnapshotRefsUnchanged(
  baseline: Record<string, unknown>,
  projected: Record<string, unknown>,
  label: string,
): void {
  for (const key of ["concrete_event", "decision_question"] as const) {
    const original = snapshotField(baseline, key);
    if (!isExistingRefRepresentation(original)) continue;
    const kept = snapshotField(projected, key);
    if (JSON.stringify(kept) !== JSON.stringify(original)) {
      throw new Error(`${label}: existing ${key} ref was not preserved`);
    }
  }
}

function deepFreeze<T>(value: T): T {
  if (!value || typeof value !== "object") return value;
  Object.freeze(value);
  for (const nested of Object.values(value as Record<string, unknown>)) {
    deepFreeze(nested);
  }
  return value;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function snapshotOf(user: Record<string, unknown>): Record<string, unknown> {
  const blueprint = user.decision_blueprint;
  if (!isPlainObject(blueprint) || !isPlainObject(blueprint.definition_snapshot)) {
    throw new Error("missing_definition_snapshot");
  }
  return blueprint.definition_snapshot;
}

function definitionOf(user: Record<string, unknown>): Record<string, unknown> {
  const dc = user.decision_context;
  if (!isPlainObject(dc) || !isPlainObject(dc.definition)) {
    throw new Error("missing_definition");
  }
  return dc.definition;
}

function assertReversible(
  baseline: Record<string, unknown>,
  projected: Record<string, unknown>,
  label: string,
): void {
  assertExistingSnapshotRefsUnchanged(baseline, projected, label);
  const expanded = expandNewDefinitionRefs(baseline, projected);
  assertJsonEqual(expanded, baseline, `${label} stringify reverse`);
  assertDeepEqualSafe(expanded, baseline, `${label} deep reverse`);
  for (const key of ["concrete_event", "decision_question"] as const) {
    if (JSON.stringify(snapshotField(expanded, key)) !== JSON.stringify(snapshotField(baseline, key))) {
      throw new Error(`${label}: ${key} stringify reverse mismatch`);
    }
  }
}

function assertIdempotentAndFrozen(
  baseline: Record<string, unknown>,
  first: Record<string, unknown>,
  label: string,
): void {
  const frozen = deepFreeze(cloneJson(baseline));
  const frozenJson = JSON.stringify(frozen);
  const frozenOut = projectPrimaryDefinitionRefs(frozen);
  if (JSON.stringify(frozen) !== frozenJson) {
    throw new Error(`${label}: frozen input mutated`);
  }
  assertJsonEqual(frozenOut, first, `${label} frozen replay`);
  const second = projectPrimaryDefinitionRefs(first);
  assertJsonEqual(second, first, `${label} idempotent json`);
  if (first !== baseline) {
    assert.equal(second, first, `${label} idempotent keeps projected ref`);
  } else {
    assert.equal(second, baseline, `${label} idempotent keeps baseline ref`);
  }
}

function assertByteReducedIfReplaced(
  baseline: Record<string, unknown>,
  projected: Record<string, unknown>,
  label: string,
): void {
  if (projected === baseline) return;
  const before = utf8Bytes(baseline);
  const after = utf8Bytes(projected);
  if (!(after < before)) {
    throw new Error(`${label}: expected utf8 shrink ${before} -> ${after}`);
  }
  if (JSON.stringify(projected).length > JSON.stringify(baseline).length) {
    throw new Error(`${label}: js char count increased`);
  }
}

type BaselinePatch = {
  init_only?: unknown;
  concrete_event?: unknown;
  decision_question?: unknown;
  snapshot_concrete_event?: unknown;
  snapshot_decision_question?: unknown;
  omit_snapshot_concrete_event?: boolean;
  omit_dc_concrete_event?: boolean;
  context_id?: string;
  blueprint_context_id?: string;
  understanding_context_id?: string;
  dc_version?: unknown;
  blueprint_version?: unknown;
  understanding_context_version?: unknown;
  understanding_blueprint_version?: unknown;
  pending_control_context?: unknown;
  pending_answer_context?: unknown;
  conflict_clarification_context?: unknown;
  current_text?: string;
  extra?: Record<string, unknown>;
};

function makeCompactBaseline(patch: BaselinePatch = {}): Record<string, unknown> {
  const event =
    patch.concrete_event !== undefined
      ? patch.concrete_event
      : longText("event-alpha");
  const question =
    patch.decision_question !== undefined
      ? patch.decision_question
      : longText("question-alpha");
  const snapshotEvent =
    patch.snapshot_concrete_event !== undefined
      ? patch.snapshot_concrete_event
      : event;
  const snapshotQuestion =
    patch.snapshot_decision_question !== undefined
      ? patch.snapshot_decision_question
      : question;
  const contextId = patch.context_id ?? "ctx_synth_r2a";
  const definition: Record<string, unknown> = {
    concrete_event: event,
    stakes: "synthetic stakes remain untouched",
    desired_outcome: "Find a sustainable next step",
    decision_question: question,
    goal_priorities: ["keep runway"],
    unacceptable_outcomes: ["silent stall"],
  };
  if (patch.omit_dc_concrete_event) {
    delete definition.concrete_event;
  }
  const snapshot: Record<string, unknown> = {
    concrete_event: snapshotEvent,
    stakes: "synthetic stakes remain untouched",
    desired_outcome: "Find a sustainable next step",
    decision_question: snapshotQuestion,
    goal_priorities: ["keep runway"],
    unacceptable_outcomes: ["silent stall"],
  };
  if (patch.omit_snapshot_concrete_event) {
    delete snapshot.concrete_event;
  }

  const baseline: Record<string, unknown> = {
    language: "en",
    init_only: patch.init_only !== undefined ? patch.init_only : false,
    initial_decision_question: "Should I change roles this quarter?",
    current_user_message: {
      id: "turn_synth_1",
      text: patch.current_text ?? "Current turn synthetic answer stays independent.",
    },
    conversation_history: [
      {
        role: "user",
        content: "History turn repeats a long body only as ordinary history text.",
        timestamp: NOW,
        turn_id: "h1",
        provenance: { kind: "user_authored" },
      },
      {
        role: "assistant",
        content: "What constraint is still open?",
        timestamp: NOW,
        turn_id: "h2",
        provenance: { kind: "assistant_formal_question" },
      },
    ],
    turn_control: {
      can_ask: true,
      must_ask: true,
      readiness_status: "continue",
      unresolved_conflict: false,
      current_user_message_id: "turn_synth_1",
      current_intake_layer: "report_details",
      scope_locked: true,
    },
    report_information_needs: {
      report_information_needs_version: "1",
      needs: [{ need_id: "need:synth:keep-order", necessity: "required" }],
    },
    decision_context: {
      context_id: contextId,
      version: patch.dc_version !== undefined ? patch.dc_version : 1,
      status: "draft",
      definition,
      reality_facts: [
        {
          fact_id: "fact_same_body_a",
          statement: typeof event === "string" ? event : "fact-a",
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_a",
          user_confirmed: false,
          fact_roles: ["status_quo"],
          related_dir_ids: ["DIR-STATUS-QUO"],
          corrects_fact_ids: [],
        },
        {
          fact_id: "fact_same_body_b",
          statement: typeof event === "string" ? event : "fact-b",
          status: "confirmed",
          verification_level: "independently_verified",
          source_stage: "opening",
          source_turn_id: "turn_b",
          user_confirmed: true,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
          corrects_fact_ids: ["fact_same_body_a"],
        },
      ],
      constraints: [
        {
          constraint_id: "c1",
          statement: "synthetic hard constraint",
          category: "time",
          rigidity: "hard",
        },
      ],
      hypotheses: [
        {
          hypothesis_id: "h1",
          statement: "synthetic hypothesis",
          state: "proposed",
        },
      ],
      conflicts: [
        {
          conflict_id: "cf1",
          fact_ids: ["fact_same_body_a", "fact_same_body_b"],
          conflict_field: "status_quo",
          statements_snapshot: [
            typeof event === "string" ? event : "fact-a",
            typeof event === "string" ? event : "fact-b",
          ],
          source_refs: [
            {
              fact_id: "fact_same_body_a",
              source_stage: "collecting",
              source_turn_id: "turn_a",
            },
            {
              fact_id: "fact_same_body_b",
              source_stage: "opening",
              source_turn_id: "turn_b",
            },
          ],
          state: "open",
          resolution: null,
          user_confirmation: false,
        },
      ],
      corrected_fact_ids: ["fact_same_body_a"],
    },
    decision_blueprint: {
      blueprint_id: "bp_synth_r2a",
      blueprint_version:
        patch.blueprint_version !== undefined ? patch.blueprint_version : 1,
      context_id: patch.blueprint_context_id ?? contextId,
      decision_question: question,
      definition_snapshot: snapshot,
      directions: [{ direction_id: "dir_synth", dir_id: "DIR-OPT-ON-TABLE" }],
      dir_ids: ["DIR-OPT-ON-TABLE"],
      scope_locked: true,
    },
    understanding_state: {
      understanding_id: "u_synth_r2a",
      context_id: patch.understanding_context_id ?? contextId,
      context_version:
        patch.understanding_context_version !== undefined
          ? patch.understanding_context_version
          : 1,
      blueprint_version:
        patch.understanding_blueprint_version !== undefined
          ? patch.understanding_blueprint_version
          : 1,
      current_understanding: {
        summary: "synthetic model narrative stays intact",
        decision_question: question,
        confirmed_briefs: ["brief-confirmed"],
        unconfirmed_briefs: ["brief-unconfirmed"],
        analysis_briefs: ["brief-analysis"],
        conflict_briefs: ["brief-conflict"],
        confidence: "medium",
      },
    },
    answer_interpretation_context: {
      decision_question: question,
      last_sent_question: { question_text: "What options exist?" },
      authorized: true,
      context_id: contextId,
      context_version: 1,
      blueprint_version: 1,
    },
  };

  if (patch.pending_control_context !== undefined) {
    baseline.pending_control_context = patch.pending_control_context;
  }
  if (patch.pending_answer_context !== undefined) {
    baseline.pending_answer_context = patch.pending_answer_context;
  }
  if (patch.conflict_clarification_context !== undefined) {
    baseline.conflict_clarification_context = patch.conflict_clarification_context;
  }
  if (patch.extra) {
    Object.assign(baseline, patch.extra);
  }
  return baseline;
}

function projectAndAssertSuccess(
  baseline: Record<string, unknown>,
  label: string,
  expectEventRef: boolean,
  expectQuestionRef: boolean,
): Record<string, unknown> {
  const beforeJson = JSON.stringify(baseline);
  const projected = projectPrimaryDefinitionRefs(baseline);
  if (JSON.stringify(baseline) !== beforeJson) {
    throw new Error(`${label}: baseline json mutated`);
  }
  const snap = snapshotOf(projected);
  if (expectEventRef) {
    assert.deepEqual(snap.concrete_event, { ref: CONCRETE_EVENT_REF });
  } else {
    assertJsonEqual(
      snap.concrete_event,
      snapshotOf(baseline).concrete_event,
      `${label} concrete_event kept`,
    );
  }
  if (expectQuestionRef) {
    assert.deepEqual(snap.decision_question, { ref: DECISION_QUESTION_REF });
  } else {
    assertJsonEqual(
      snap.decision_question,
      snapshotOf(baseline).decision_question,
      `${label} decision_question kept`,
    );
  }
  assert.equal(
    typeof definitionOf(projected).concrete_event === "string" ||
      definitionOf(baseline).concrete_event === undefined,
    true,
  );
  if (typeof definitionOf(baseline).concrete_event === "string") {
    assert.equal(
      definitionOf(projected).concrete_event,
      definitionOf(baseline).concrete_event,
    );
  }
  if (typeof definitionOf(baseline).decision_question === "string") {
    assert.equal(
      definitionOf(projected).decision_question,
      definitionOf(baseline).decision_question,
    );
  }
  assertReversible(baseline, projected, label);
  assertIdempotentAndFrozen(baseline, projected, label);
  assertByteReducedIfReplaced(baseline, projected, label);
  if (projected !== baseline) {
    assert.equal(projected.decision_context, baseline.decision_context);
    assert.equal(projected.understanding_state, baseline.understanding_state);
    assert.equal(projected.conversation_history, baseline.conversation_history);
    assert.equal(
      projected.answer_interpretation_context,
      baseline.answer_interpretation_context,
    );
  }
  return projected;
}

function assertUnchangedBaseline(
  baseline: Record<string, unknown>,
  label: string,
): void {
  const projected = projectPrimaryDefinitionRefs(baseline);
  assert.equal(projected, baseline, `${label} keeps original reference`);
  assertJsonEqual(projected, baseline, `${label} json`);
  assertIdempotentAndFrozen(baseline, projected, label);
}

function fakeLunaResult(content: unknown) {
  return {
    content: JSON.stringify(content),
    model: "offline-synthetic-stub",
    tokens_used: 0,
    finish_reason: "stop",
    provider: null,
  };
}

function syntheticJointOutput(initOnly: boolean) {
  return {
    answer_interpretation: initOnly
      ? null
      : {
          classification: "clear_answer",
          extracted_items: [],
          unresolved_aspects: [],
          explanation: "synthetic_r2a_offline",
          goal_change_target_quote: null,
        },
    understanding: {
      current_understanding_narrative:
        "Synthetic collecting narrative used only to satisfy local parse after USER capture.",
      understood_labels: [],
      need_to_understand: [
        {
          label: "constraints",
          priority: "P0",
          necessity: "required",
          why_it_matters: "blocks decision",
          related_dir_ids: ["DIR-OPT-CONSTRAINTS"],
        },
      ],
      problem_understanding_assessment: {
        statement: "role change decision",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: true,
      },
      desired_outcome_assessment: {
        statement: "sustainable next step",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: true,
      },
      report_coverage_assessment: {
        missing_required_sections: [],
        notes: "r2a",
      },
      current_intake_layer: "report_details",
    },
    report_need_assessment: [
      {
        need_id: NEED_CONSTRAINTS,
        status: "relevant_now",
        rationale: "hard constraints still open",
      },
      {
        need_id: NEED_OPTIONS,
        status: "relevant_later",
        rationale: "options later",
      },
    ],
    investigation_path: {
      current_focus: "constraints",
      selected_need_id: NEED_CONSTRAINTS,
      formal_question:
        "Which hard constraints cannot be crossed in the current options?",
      selection_reason: "synthetic_r2a",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      next_focus_hints: [],
      topic_hypothesis: null,
    },
    question_preferences: [],
    response: {
      response_text:
        "I will first pin the constraints that cannot move, then the remaining options can be compared.",
      suggested_replies: [
        { label: "Time", value: "The hard limit is the time window" },
        { label: "Money", value: "I cannot accept more than three months without income" },
        { label: "Family", value: "Family responsibility is a hard constraint" },
      ],
    },
    pending_control_resolution: null,
    pending_answer_resolution: null,
    intake_protection_resolution: {
      kind: "valid_answer",
      evidence_summary: "r2a_valid",
    },
    conflict_clarification_resolution: null,
  };
}

function parseUserJson(content: string): Record<string, unknown> {
  return JSON.parse(content) as Record<string, unknown>;
}

function assertNoNewDefinitionRefs(user: Record<string, unknown>, label: string): void {
  const snap = snapshotOf(user);
  if (isFixedDefinitionRef(snap.concrete_event, CONCRETE_EVENT_REF)) {
    throw new Error(`${label}: constructor emitted concrete_event definition ref`);
  }
  if (isFixedDefinitionRef(snap.decision_question, DECISION_QUESTION_REF)) {
    throw new Error(`${label}: constructor emitted decision_question definition ref`);
  }
}

function sourceHasNoProjectionImport(rel: string): void {
  const text = readFileSync(join(process.cwd(), rel), "utf8");
  if (
    text.includes("primary-qa-definition-ref-projection") ||
    text.includes("projectPrimaryDefinitionRefs") ||
    text.includes("primary-qa-lossless-projection") ||
    text.includes("projectPrimaryLosslessCandidate")
  ) {
    throw new Error(`${rel} unexpectedly references the new projection`);
  }
}

async function main() {
  const projectionMod = await import(
    "../lib/poju/decision-intake/primary-qa-definition-ref-projection"
  );
  projectPrimaryDefinitionRefs = projectionMod.projectPrimaryDefinitionRefs;

  const { compactPrimaryUserObject } = await import(
    "../lib/poju/decision-intake/primary-qa-user-compact"
  );

  console.log("DI21 Primary definition-ref projection (offline)\n");

  await check("A. both definition fields shareable", () => {
    const baseline = compactPrimaryUserObject(makeCompactBaseline());
    const projected = projectAndAssertSuccess(baseline, "A", true, true);
    assert.notEqual(projected, baseline);
  });

  await check("B. only concrete_event shareable", () => {
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({
        snapshot_decision_question: longText("question-other"),
      }),
    );
    projectAndAssertSuccess(baseline, "B", true, false);
  });

  await check("C. only decision_question shareable", () => {
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({
        snapshot_concrete_event: longText("event-other"),
      }),
    );
    projectAndAssertSuccess(baseline, "C", false, true);
  });

  await check("D. both fields differ", () => {
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({
        snapshot_concrete_event: longText("event-other"),
        snapshot_decision_question: longText("question-other"),
      }),
    );
    assertUnchangedBaseline(baseline, "D");
  });

  await check("E. same prefix, different suffix", () => {
    const prefix = padToUtf16(80, "shared-prefix-body-");
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({
        concrete_event: `${prefix}AAA`,
        snapshot_concrete_event: `${prefix}BBB`,
        decision_question: `${prefix}CCC`,
        snapshot_decision_question: `${prefix}DDD`,
      }),
    );
    assertUnchangedBaseline(baseline, "E");
  });

  await check("F. synonymous but different text", () => {
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({
        concrete_event: longText("I may resign from the current employer role"),
        snapshot_concrete_event: longText(
          "I might leave my present job with this company",
        ),
        decision_question: longText("Should I resign from the current role now"),
        snapshot_decision_question: longText(
          "Is leaving the present job the right move now",
        ),
      }),
    );
    assertUnchangedBaseline(baseline, "F");
  });

  await check("G. 79/80/81 UTF-16 boundaries", () => {
    for (const n of [79, 80, 81]) {
      const text = padToUtf16(n, "boundary-");
      const baseline = compactPrimaryUserObject(
        makeCompactBaseline({
          concrete_event: text,
          decision_question: text,
          current_text: "short current turn",
        }),
      );
      if (n < 80) {
        assertUnchangedBaseline(baseline, `G-${n}`);
      } else {
        projectAndAssertSuccess(baseline, `G-${n}`, true, true);
      }
    }
  });

  await check("H. synthetic lengths 199..2000", () => {
    for (const n of [199, 200, 201, 299, 300, 301, 499, 500, 501, 2000]) {
      const event = padToUtf16(n, "len-event-");
      const question = padToUtf16(n, "len-question-");
      const baseline = compactPrimaryUserObject(
        makeCompactBaseline({
          concrete_event: event,
          decision_question: question,
          current_text: "short current turn",
        }),
      );
      projectAndAssertSuccess(baseline, `H-${n}`, true, true);
    }
  });

  await check("I. multilingual, emoji, combining, escapes", () => {
    const samples = [
      padToUtf16(90, "中文定义快照共享测试文本"),
      padToUtf16(90, "English definition snapshot sharing text "),
      padToUtf16(90, "Texto sintético de definición en español "),
      padToUtf16(90, "Texte synthétique de définition en français "),
      padToUtf16(90, "Synthetischer deutscher Definitionstext "),
      padToUtf16(90, "emoji-body-😀😃😄😁"),
      padToUtf16(90, "combining-e\u0301-a\u0300-"),
      padToUtf16(90, "line-one\nline-two\n"),
      padToUtf16(90, 'quoted-"value"-and-more-'),
      padToUtf16(90, "slash-\\path\\and-more-"),
    ];
    for (const [i, text] of samples.entries()) {
      const baseline = compactPrimaryUserObject(
        makeCompactBaseline({
          concrete_event: text,
          decision_question: `${text}Q`,
          current_text: "short current turn",
        }),
      );
      projectAndAssertSuccess(baseline, `I-${i}`, true, true);
    }
  });

  await check("J. missing, null, blank, non-string, array, existing ref", () => {
    const cases: BaselinePatch[] = [
      { omit_snapshot_concrete_event: true, omit_dc_concrete_event: true },
      { concrete_event: null, snapshot_concrete_event: null },
      {
        concrete_event: padToUtf16(80, " "),
        snapshot_concrete_event: padToUtf16(80, " "),
      },
      { concrete_event: 12, snapshot_concrete_event: 12 },
      {
        concrete_event: [longText("event-alpha")],
        snapshot_concrete_event: [longText("event-alpha")],
      },
      {
        snapshot_concrete_event: { ref: CONCRETE_EVENT_REF },
        snapshot_decision_question: longText("question-other"),
      },
      {
        concrete_event: { ref: CONCRETE_EVENT_REF },
        snapshot_concrete_event: longText("event-alpha"),
      },
    ];
    for (const [i, patch] of cases.entries()) {
      const baseline = compactPrimaryUserObject(makeCompactBaseline(patch));
      const projected = projectPrimaryDefinitionRefs(baseline);
      assertReversible(baseline, projected, `J-${i}`);
      const snap = snapshotOf(projected);
      if (isFixedDefinitionRef(snapshotOf(baseline).concrete_event, CONCRETE_EVENT_REF)) {
        assert.deepEqual(snap.concrete_event, { ref: CONCRETE_EVENT_REF });
      }
      if (isExistingRefRepresentation(snapshotField(baseline, "concrete_event"))) {
        assertJsonEqual(
          snapshotField(projected, "concrete_event"),
          snapshotField(baseline, "concrete_event"),
          `J-${i} existing concrete_event ref kept`,
        );
      }
      if (isExistingRefRepresentation(snapshotField(baseline, "decision_question"))) {
        assertJsonEqual(
          snapshotField(projected, "decision_question"),
          snapshotField(baseline, "decision_question"),
          `J-${i} existing decision_question ref kept`,
        );
      }
    }
  });

  await check(
    "J-mix. one existing fixed ref and one newly projected ref reverse independently",
    () => {
      const eventKept = compactPrimaryUserObject(
        makeCompactBaseline({
          snapshot_concrete_event: { ref: CONCRETE_EVENT_REF },
        }),
      );
      const eventKeptProjected = projectPrimaryDefinitionRefs(eventKept);
      assert.equal(typeof snapshotField(eventKept, "decision_question"), "string");
      assert.deepEqual(snapshotField(eventKeptProjected, "concrete_event"), {
        ref: CONCRETE_EVENT_REF,
      });
      assert.deepEqual(snapshotField(eventKeptProjected, "decision_question"), {
        ref: DECISION_QUESTION_REF,
      });
      assertReversible(eventKept, eventKeptProjected, "J-mix-event-kept");
      const eventKeptExpanded = expandNewDefinitionRefs(
        eventKept,
        eventKeptProjected,
      );
      assertJsonEqual(
        snapshotField(eventKeptExpanded, "concrete_event"),
        snapshotField(eventKept, "concrete_event"),
        "J-mix-event-kept existing event ref restored as original ref",
      );
      assertJsonEqual(
        snapshotField(eventKeptExpanded, "decision_question"),
        snapshotField(eventKept, "decision_question"),
        "J-mix-event-kept new question ref restored to baseline body",
      );

      const questionKept = compactPrimaryUserObject(
        makeCompactBaseline({
          snapshot_decision_question: { ref: DECISION_QUESTION_REF },
        }),
      );
      const questionKeptProjected = projectPrimaryDefinitionRefs(questionKept);
      assert.equal(typeof snapshotField(questionKept, "concrete_event"), "string");
      assert.deepEqual(snapshotField(questionKeptProjected, "decision_question"), {
        ref: DECISION_QUESTION_REF,
      });
      assert.deepEqual(snapshotField(questionKeptProjected, "concrete_event"), {
        ref: CONCRETE_EVENT_REF,
      });
      assertReversible(questionKept, questionKeptProjected, "J-mix-question-kept");
      const questionKeptExpanded = expandNewDefinitionRefs(
        questionKept,
        questionKeptProjected,
      );
      assertJsonEqual(
        snapshotField(questionKeptExpanded, "decision_question"),
        snapshotField(questionKept, "decision_question"),
        "J-mix-question-kept existing question ref restored as original ref",
      );
      assertJsonEqual(
        snapshotField(questionKeptExpanded, "concrete_event"),
        snapshotField(questionKept, "concrete_event"),
        "J-mix-question-kept new event ref restored to baseline body",
      );
    },
  );

  await check(
    "oracle rejects corrupted candidate whose ref target differs or is missing",
    () => {
      const baseline = compactPrimaryUserObject(makeCompactBaseline());
      const projected = projectPrimaryDefinitionRefs(baseline);
      assert.deepEqual(snapshotField(projected, "concrete_event"), {
        ref: CONCRETE_EVENT_REF,
      });
      assert.deepEqual(snapshotField(projected, "decision_question"), {
        ref: DECISION_QUESTION_REF,
      });

      const differentTarget = cloneJson(projected);
      const differentDef = definitionOf(differentTarget);
      differentDef.concrete_event = longText("corrupted-dc-event-target");
      assertOracleRejectsCorruptedCandidate(
        baseline,
        differentTarget,
        "concrete_event",
        "oracle-corrupt-different-target",
      );
      const expandedDifferent = expandNewDefinitionRefs(baseline, differentTarget);
      assert.equal(
        snapshotField(expandedDifferent, "concrete_event"),
        longText("corrupted-dc-event-target"),
      );
      if (
        snapshotField(expandedDifferent, "concrete_event") ===
        snapshotField(baseline, "concrete_event")
      ) {
        throw new Error("oracle-corrupt-different-target used baseline body");
      }

      const missingTarget = cloneJson(projected);
      delete definitionOf(missingTarget).decision_question;
      assertOracleRejectsCorruptedCandidate(
        baseline,
        missingTarget,
        "decision_question",
        "oracle-corrupt-missing-target",
      );
      let missingExpandFailed = false;
      try {
        expandNewDefinitionRefs(baseline, missingTarget);
      } catch {
        missingExpandFailed = true;
      }
      if (!missingExpandFailed) {
        throw new Error("oracle-corrupt-missing-target expanded instead of failing");
      }
    },
  );

  await check("K. context_id mismatch", () => {
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({ blueprint_context_id: "ctx_other" }),
    );
    assertUnchangedBaseline(baseline, "K");
  });

  await check("L. DC / Blueprint / Understanding version mismatch", () => {
    assertUnchangedBaseline(
      compactPrimaryUserObject(makeCompactBaseline({ dc_version: 2 })),
      "L-dc",
    );
    assertUnchangedBaseline(
      compactPrimaryUserObject(
        makeCompactBaseline({ understanding_blueprint_version: 9 }),
      ),
      "L-us-bp",
    );
    assertUnchangedBaseline(
      compactPrimaryUserObject(makeCompactBaseline({ blueprint_version: 3 })),
      "L-bp",
    );
  });

  await check("M. stale blueprint snapshot vs new DC", () => {
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({
        concrete_event: longText("new-dc-event"),
        snapshot_concrete_event: longText("old-snapshot-event"),
        decision_question: longText("new-dc-question"),
        snapshot_decision_question: longText("old-snapshot-question"),
      }),
    );
    assertUnchangedBaseline(baseline, "M");
  });

  await check("N. existing essay refs stay essay refs", () => {
    const essay = longText("essay-canonical-current-message");
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({
        concrete_event: essay,
        decision_question: essay,
        current_text: essay,
      }),
    );
    const snap = snapshotOf(baseline);
    assert.deepEqual(snap.concrete_event, { ref: ESSAY_REF_PATH });
    assert.deepEqual(snap.decision_question, { ref: ESSAY_REF_PATH });
    const projected = projectPrimaryDefinitionRefs(baseline);
    assert.equal(projected, baseline);
    assert.deepEqual(snapshotOf(projected).concrete_event, { ref: ESSAY_REF_PATH });
    assert.deepEqual(snapshotOf(projected).decision_question, {
      ref: ESSAY_REF_PATH,
    });
    const expanded = expandNewDefinitionRefs(baseline, projected);
    assertJsonEqual(expanded, baseline, "N essay refs untouched by expander");
    assertJsonEqual(
      snapshotField(expanded, "concrete_event"),
      snapshotField(baseline, "concrete_event"),
      "N concrete_event essay ref kept",
    );
    assertJsonEqual(
      snapshotField(expanded, "decision_question"),
      snapshotField(baseline, "decision_question"),
      "N decision_question essay ref kept",
    );
  });

  const pendingUnitNote =
    "projection unit test only; not a real dedicated-flow E2E";

  await check(`O. pending_control_context active (${pendingUnitNote})`, () => {
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({
        pending_control_context: { kind: "synthetic_pending_control" },
      }),
    );
    assertUnchangedBaseline(baseline, "O");
  });

  await check(`P. pending_answer_context active (${pendingUnitNote})`, () => {
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({
        pending_answer_context: { kind: "synthetic_pending_answer" },
      }),
    );
    assertUnchangedBaseline(baseline, "P");
  });

  await check(
    `Q. conflict_clarification_context active (${pendingUnitNote})`,
    () => {
      const baseline = compactPrimaryUserObject(
        makeCompactBaseline({
          conflict_clarification_context: { kind: "synthetic_conflict" },
        }),
      );
      assertUnchangedBaseline(baseline, "Q");
    },
  );

  await check(`R. all three dedicated contexts present (${pendingUnitNote})`, () => {
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({
        pending_control_context: { kind: "synthetic_pending_control" },
        pending_answer_context: { kind: "synthetic_pending_answer" },
        conflict_clarification_context: { kind: "synthetic_conflict" },
      }),
    );
    assertUnchangedBaseline(baseline, "R");
  });

  await check("S. same body, different Fact identity/source/status/role", () => {
    const baseline = compactPrimaryUserObject(makeCompactBaseline());
    const projected = projectAndAssertSuccess(baseline, "S", true, true);
    const facts = (
      (projected.decision_context as Record<string, unknown>).reality_facts as Array<
        Record<string, unknown>
      >
    );
    assert.equal(facts[0]?.fact_id, "fact_same_body_a");
    assert.equal(facts[1]?.fact_id, "fact_same_body_b");
    assert.equal(facts[0]?.status, "unverified");
    assert.equal(facts[1]?.status, "confirmed");
    assert.equal(facts[0]?.statement, facts[1]?.statement);
    assert.equal(typeof facts[0]?.statement, "string");
    assert.deepEqual(facts[0]?.related_dir_ids, ["DIR-STATUS-QUO"]);
    assert.deepEqual(facts[1]?.related_dir_ids, ["DIR-OPT-ON-TABLE"]);
    assert.deepEqual(facts[1]?.corrects_fact_ids, ["fact_same_body_a"]);
    assert.equal(facts[0]?.source_turn_id, "turn_a");
    assert.equal(facts[1]?.source_turn_id, "turn_b");
  });

  await check("T. corrected facts, conflicts, hypotheses, briefs, narrative", () => {
    const baseline = compactPrimaryUserObject(makeCompactBaseline());
    const projected = projectAndAssertSuccess(baseline, "T", true, true);
    assertJsonEqual(
      (projected.decision_context as Record<string, unknown>).corrected_fact_ids,
      (baseline.decision_context as Record<string, unknown>).corrected_fact_ids,
      "T corrected",
    );
    assertJsonEqual(
      (projected.decision_context as Record<string, unknown>).conflicts,
      (baseline.decision_context as Record<string, unknown>).conflicts,
      "T conflicts",
    );
    const conflicts = (projected.decision_context as Record<string, unknown>)
      .conflicts as Array<Record<string, unknown>>;
    assert.equal(Array.isArray(conflicts[0]?.statements_snapshot), true);
    assert.equal(Array.isArray(conflicts[0]?.source_refs), true);
    const history = projected.conversation_history as Array<{
      content?: string;
      provenance?: unknown;
    }>;
    assert.equal(typeof history[0]?.content, "string");
    assert.equal(typeof history[0]?.provenance, "object");
    assertJsonEqual(
      (projected.decision_context as Record<string, unknown>).hypotheses,
      (baseline.decision_context as Record<string, unknown>).hypotheses,
      "T hypotheses",
    );
    assertJsonEqual(
      (projected.decision_context as Record<string, unknown>).constraints,
      (baseline.decision_context as Record<string, unknown>).constraints,
      "T constraints",
    );
    assertJsonEqual(
      (projected.understanding_state as Record<string, unknown>)
        .current_understanding,
      (baseline.understanding_state as Record<string, unknown>)
        .current_understanding,
      "T understanding narrative/briefs",
    );
  });

  await check("U. same body repeated across history turns", () => {
    const body = longText("event-alpha");
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({
        extra: {
          conversation_history: [
            {
              role: "user",
              content: body,
              timestamp: NOW,
              turn_id: "h1",
              provenance: { kind: "user_authored" },
            },
            {
              role: "user",
              content: body,
              timestamp: NOW,
              turn_id: "h2",
              provenance: { kind: "user_authored" },
            },
            {
              role: "assistant",
              content: body,
              timestamp: NOW,
              turn_id: "h3",
              provenance: { kind: "assistant_natural_response" },
            },
          ],
        },
      }),
    );
    const projected = projectAndAssertSuccess(baseline, "U", true, true);
    assert.equal(projected.conversation_history, baseline.conversation_history);
    const history = projected.conversation_history as Array<{ content: string }>;
    assert.equal(history[0]?.content, body);
    assert.equal(history[1]?.content, body);
  });

  await check("V. sequential and concurrent requests stay isolated", async () => {
    const first = compactPrimaryUserObject(
      makeCompactBaseline({
        context_id: "ctx_req_1",
        concrete_event: longText("req1-event"),
        decision_question: longText("req1-question"),
      }),
    );
    const second = compactPrimaryUserObject(
      makeCompactBaseline({
        context_id: "ctx_req_2",
        concrete_event: longText("req2-event"),
        decision_question: longText("req2-question"),
      }),
    );
    const seq1 = projectPrimaryDefinitionRefs(first);
    const seq2 = projectPrimaryDefinitionRefs(second);
    assert.equal(definitionOf(seq1).concrete_event, longText("req1-event"));
    assert.equal(definitionOf(seq2).concrete_event, longText("req2-event"));
    const [par1, par2] = await Promise.all([
      Promise.resolve(projectPrimaryDefinitionRefs(first)),
      Promise.resolve(projectPrimaryDefinitionRefs(second)),
    ]);
    assertJsonEqual(par1, seq1, "V concurrent first");
    assertJsonEqual(par2, seq2, "V concurrent second");
    assert.notEqual(
      snapshotOf(par1).concrete_event,
      snapshotOf(par2).concrete_event,
    );
    assert.equal(
      (par1.decision_context as Record<string, unknown>).context_id,
      "ctx_req_1",
    );
    assert.equal(
      (par2.decision_context as Record<string, unknown>).context_id,
      "ctx_req_2",
    );
  });

  await check("W. no replacement keeps original object reference", () => {
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({
        snapshot_concrete_event: longText("event-other"),
        snapshot_decision_question: longText("question-other"),
      }),
    );
    const projected = projectPrimaryDefinitionRefs(baseline);
    assert.equal(projected, baseline);
  });

  await check("X. every successful replacement shrinks UTF-8 USER bytes", () => {
    const samples = [
      makeCompactBaseline(),
      makeCompactBaseline({ snapshot_decision_question: longText("other-q") }),
      makeCompactBaseline({ snapshot_concrete_event: longText("other-e") }),
    ].map((row) => compactPrimaryUserObject(row));
    for (const [i, baseline] of samples.entries()) {
      const projected = projectPrimaryDefinitionRefs(baseline);
      assert.notEqual(projected, baseline, `X-${i} replaced`);
      assertByteReducedIfReplaced(baseline, projected, `X-${i}`);
    }
  });

  await check("Y. JSON/ref-looking ordinary text is not interpreted", () => {
    const tricky = padToUtf16(
      96,
      'plain text with {"ref":"current_user_message.text"} and {"ref":"decision_context.definition.concrete_event"} ',
    );
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({
        extra: {
          notes: '{"ref":"decision_context.definition.concrete_event"}',
          conversation_history: [
            {
              role: "user",
              content: '{"ref":"current_user_message.text"}',
              timestamp: NOW,
              turn_id: "hy",
              provenance: { kind: "user_authored" },
            },
          ],
        },
        concrete_event: tricky,
        decision_question: `${tricky}Q`,
        current_text: "short current turn",
      }),
    );
    const projected = projectAndAssertSuccess(baseline, "Y", true, true);
    assert.equal(
      projected.notes,
      '{"ref":"decision_context.definition.concrete_event"}',
    );
    const history = projected.conversation_history as Array<{ content: string }>;
    assert.equal(history[0]?.content, '{"ref":"current_user_message.text"}');
  });

  await check("Z. missing TextEncoder keeps baseline", () => {
    const baseline = compactPrimaryUserObject(makeCompactBaseline());
    const original = globalThis.TextEncoder;
    try {
      (globalThis as { TextEncoder?: typeof TextEncoder }).TextEncoder =
        undefined;
      const projected = projectPrimaryDefinitionRefs(baseline);
      assert.equal(projected, baseline);
    } finally {
      globalThis.TextEncoder = original;
    }
  });

  await check("AA. no-gain branch is unreachable for eligible UTF-8 strings", () => {
    // Eligible strings are >= 80 UTF-16 units. JSON.stringify wraps them in
    // quotes, so the snapshot value occupies at least 82 serialized JS chars.
    // Fixed-ref serialized lengths are computed at runtime from the locked paths:
    //   {"ref":"decision_context.definition.concrete_event"}
    //   {"ref":"decision_context.definition.decision_question"}
    // UTF-8 never shrinks below the UTF-16 unit count for these JSON texts,
    // and JSON escaping can only lengthen the original. Whole-USER stringify
    // therefore strictly shrinks whenever a candidate is eligible, so the
    // net-gain reject path cannot be reached without changing the locked
    // 80-unit floor. This case records that math and checks an 80-char ASCII
    // replacement still reduces bytes.
    const minOriginal = JSON.stringify(padToUtf16(80, "a")).length;
    const eventRef = JSON.stringify({ ref: CONCRETE_EVENT_REF }).length;
    const questionRef = JSON.stringify({ ref: DECISION_QUESTION_REF }).length;
    assert.equal(eventRef, JSON.stringify({ ref: CONCRETE_EVENT_REF }).length);
    assert.equal(
      questionRef,
      JSON.stringify({ ref: DECISION_QUESTION_REF }).length,
    );
    assert.ok(minOriginal > eventRef);
    assert.ok(minOriginal > questionRef);
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({
        concrete_event: padToUtf16(80, "a"),
        decision_question: padToUtf16(80, "b"),
        current_text: "short current turn",
      }),
    );
    const projected = projectAndAssertSuccess(baseline, "AA", true, true);
    assert.ok(utf8Bytes(projected) < utf8Bytes(baseline));
  });

  await check("eligibility: init_only must be boolean", () => {
    const baseline = compactPrimaryUserObject(
      makeCompactBaseline({ init_only: "yes" }),
    );
    assertUnchangedBaseline(baseline, "init_only");
  });

  await check("production constructor boundary: init_only and answer rounds", async () => {
    await import("fake-indexeddb/auto");
    const { installIntakeR6TestGlobals } = await import(
      "./fixtures/test-browser-globals"
    );
    installIntakeR6TestGlobals("dev_r2a_defref");
    const { createInitialAgentState } = await import("../lib/poju/agent-state");
    const { createDefaultControlPlane } = await import(
      "../lib/poju/decision-context/control-plane"
    );
    const { ensureDecisionBlueprint } = await import(
      "../lib/poju/decision-intake/blueprint"
    );
    const { generatePrimaryQaTurn } = await import(
      "../lib/poju/decision-intake/primary-qa-model"
    );
    const { buildPrimaryQaDeveloperPrompt } = await import(
      "../lib/poju/decision-intake/primary-qa-developer-prompt"
    );
    const {
      REPORT_INFORMATION_NEEDS,
      REPORT_INFORMATION_NEEDS_VERSION,
    } = await import("../lib/poju/decision-intake/report-information-needs.v1");
    const { buildUnderstandingState, refreshDecisionUnderstanding } =
      await import("../lib/poju/decision-intake/understanding-state");
    const { testSessionState } = await import("./fixtures/intake-r6-session");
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

    const longEvent = longText(
      "Synthetic concrete event: the current role review already started and the written offer window is still open",
      140,
    );
    const longQuestion = longText(
      "Synthetic decision question: should the current role be left before the written review window closes",
      140,
    );

    function dir(input: {
      dir_id: string;
      need: string;
      roles: string[];
      state: "unknown" | "known" | "n_a";
    }) {
      return {
        dir_id: input.dir_id,
        need: input.need,
        current_state: input.state,
        required_fact_roles: input.roles,
        related_ddr_ids: [],
        id_lifecycle: "active" as const,
        may_affect_p5_ranking: true,
      };
    }

    function buildSession(kind: "init" | "answer") {
      const agent = createInitialAgentState({
        original_question: "Should I leave my job?",
      });
      agent.current_phase = "collecting_context";
      const withBp = ensureDecisionBlueprint(
        testSessionState(`sess_r2a_${kind}`, NOW, {
          original_question: "Should I leave my job?",
          has_profile: true,
          agent_v2: agent,
          control_plane: createDefaultControlPlane("collecting_context"),
          messages:
            kind === "answer"
              ? [
                  {
                    role: "user",
                    content: "Should I leave my job?",
                    timestamp: NOW,
                    client_id: "u_open",
                  },
                  {
                    role: "assistant",
                    content: "Which hard constraints cannot move?",
                    timestamp: NOW,
                    client_id: "a_ask",
                  },
                ]
              : [],
          decision_context: {
            context_id: `ctx_r2a_${kind}`,
            version: 1,
            status: "draft",
            content_hash: "h_r2a",
            created_at: NOW,
            updated_at: NOW,
            reality_facts: [
              {
                fact_id: "fact_r2a_1",
                statement: longEvent,
                status: "unverified",
                verification_level: "user_asserted",
                source_stage: "collecting",
                source_turn_id: "turn_r2a",
                user_confirmed: false,
                fact_roles: ["status_quo"],
                related_dir_ids: ["DIR-STATUS-QUO"],
                corrects_fact_ids: [],
              },
            ],
            constraints: [],
            hypotheses: [],
            conflicts: [],
            dirs: [
              dir({
                dir_id: "DIR-OPT-ON-TABLE",
                need: "Options on the table",
                roles: ["option"],
                state: "unknown",
              }),
              dir({
                dir_id: "DIR-STATUS-QUO",
                need: "Status quo cost",
                roles: ["status_quo"],
                state: "known",
              }),
              dir({
                dir_id: "DIR-OPT-CONSTRAINTS",
                need: "Hard constraints",
                roles: ["hard_constraint"],
                state: "unknown",
              }),
              dir({
                dir_id: "DIR-DEF-QUESTION",
                need: "Decision question clarity",
                roles: ["decision_question"],
                state: "known",
              }),
            ],
            definition: {
              concrete_event: longEvent,
              stakes: "synthetic stakes",
              desired_outcome: "Find a sustainable next step",
              decision_question: longQuestion,
              goal_priorities: [],
              unacceptable_outcomes: [],
            },
          },
        }),
        { now: NOW },
      );
      const blueprint = withBp.session.decision_blueprint!;
      const understanding = buildUnderstandingState({
        session: withBp.session,
        blueprint,
        now: NOW,
      });
      return refreshDecisionUnderstanding(
        {
          ...withBp.session,
          locked_output_locale: "en",
          decision_understanding: {
            ...understanding,
            current_intake_layer: "report_details",
            readiness: {
              ...understanding.readiness,
              can_ask: true,
              verdict: "continue",
            },
          },
        },
        { now: NOW },
      );
    }

    function constructorFieldEligible(
      baseline: Record<string, unknown>,
      key: "concrete_event" | "decision_question",
    ): boolean {
      const snapVal = snapshotField(baseline, key);
      const defVal = definitionOf(baseline)[key];
      return (
        typeof snapVal === "string" &&
        typeof defVal === "string" &&
        snapVal.length >= 80 &&
        defVal.length >= 80 &&
        snapVal === defVal
      );
    }

    async function captureRound(kind: "init" | "answer") {
      const session = buildSession(kind);
      const understanding = session.decision_understanding!;
      let calls = 0;
      let capturedUser = "";
      let capturedDeveloper = "";
      const result = await generatePrimaryQaTurn({
        session,
        understanding,
        plan: null,
        legal_candidate_ids: ["cq_dir_DIR-OPT-CONSTRAINTS"],
        legal_candidates: [
          {
            candidate_id: "cq_dir_DIR-OPT-CONSTRAINTS",
            dir_ids: ["DIR-OPT-CONSTRAINTS"],
            need_ids: [NEED_CONSTRAINTS],
            missing_info: "x",
            decision_value: "critical",
            expected_info: "constraints",
          },
        ],
        locale: "en",
        init_only: kind === "init",
        user_statement:
          kind === "init"
            ? "Should I leave my job?"
            : "The written review window is still open and I have not resigned.",
        testLunaCaller: async ({ messages }) => {
          calls += 1;
          const typed = messages as Array<{ role: string; content: string }>;
          capturedDeveloper =
            typed.find((m) => m.role === "system")?.content ?? "";
          capturedUser = typed.find((m) => m.role === "user")?.content ?? "";
          return fakeLunaResult(syntheticJointOutput(kind === "init"));
        },
      });
      assert.equal(calls, 1, `${kind} substitute call count`);
      assert.equal(result.ok, true, `${kind} synthetic parse must succeed`);
      const baseline = parseUserJson(capturedUser);
      assert.equal(baseline.init_only, kind === "init");
      assert.equal(
        Object.prototype.hasOwnProperty.call(baseline, "personal_profile"),
        false,
      );
      assert.equal(
        Object.prototype.hasOwnProperty.call(baseline, "legal_candidates"),
        false,
      );
      const us = baseline.understanding_state as Record<string, unknown>;
      assert.equal(
        Object.prototype.hasOwnProperty.call(us, "personal_pattern_insight"),
        false,
      );
      const needsBlock = baseline.report_information_needs as {
        needs?: Array<{ need_id: string }>;
        report_information_needs_version?: string;
      };
      assert.equal(
        needsBlock.report_information_needs_version,
        REPORT_INFORMATION_NEEDS_VERSION,
      );
      const ids = (needsBlock.needs ?? []).map((n) => n.need_id);
      assert.deepEqual(
        ids,
        REPORT_INFORMATION_NEEDS.map((n) => n.need_id),
      );
      assert.equal(capturedDeveloper, buildPrimaryQaDeveloperPrompt("en"));
      assertNoNewDefinitionRefs(baseline, kind);
      const projected = projectPrimaryDefinitionRefs(baseline);
      assertReversible(baseline, projected, `ctor-${kind}`);
      assertIdempotentAndFrozen(baseline, projected, `ctor-${kind}`);
      assertJsonEqual(
        projected.conversation_history,
        baseline.conversation_history,
        `${kind} history`,
      );
      assertJsonEqual(projected.turn_control, baseline.turn_control, `${kind} turn`);
      assertJsonEqual(
        projected.answer_interpretation_context,
        baseline.answer_interpretation_context,
        `${kind} aic`,
      );
      assertJsonEqual(
        projected.decision_context,
        baseline.decision_context,
        `${kind} dc`,
      );
      assertJsonEqual(
        projected.understanding_state,
        baseline.understanding_state,
        `${kind} us`,
      );
      const baseBp = baseline.decision_blueprint as Record<string, unknown>;
      const projBp = projected.decision_blueprint as Record<string, unknown>;
      for (const key of Object.keys(baseBp)) {
        if (key === "definition_snapshot") continue;
        assertJsonEqual(projBp[key], baseBp[key], `${kind} blueprint.${key}`);
      }
      const baseSnap = snapshotOf(baseline);
      const projSnap = snapshotOf(projected);
      for (const key of Object.keys(baseSnap)) {
        if (key === "concrete_event" || key === "decision_question") continue;
        assertJsonEqual(projSnap[key], baseSnap[key], `${kind} snapshot.${key}`);
      }
      const expectEvent = constructorFieldEligible(baseline, "concrete_event");
      const expectQuestion = constructorFieldEligible(
        baseline,
        "decision_question",
      );
      const expectedHits = Number(expectEvent) + Number(expectQuestion);
      let actualHits = 0;
      if (expectEvent) {
        assert.deepEqual(projSnap.concrete_event, { ref: CONCRETE_EVENT_REF });
        assert.equal(
          definitionOf(projected).concrete_event,
          snapshotField(baseline, "concrete_event"),
        );
        actualHits += 1;
      } else {
        assertJsonEqual(
          projSnap.concrete_event,
          baseSnap.concrete_event,
          `${kind} concrete_event kept`,
        );
      }
      if (expectQuestion) {
        assert.deepEqual(projSnap.decision_question, {
          ref: DECISION_QUESTION_REF,
        });
        assert.equal(
          definitionOf(projected).decision_question,
          snapshotField(baseline, "decision_question"),
        );
        actualHits += 1;
      } else {
        assertJsonEqual(
          projSnap.decision_question,
          baseSnap.decision_question,
          `${kind} decision_question kept`,
        );
      }
      assert.equal(actualHits, expectedHits, `${kind} definition-ref hit count`);
      if (expectedHits > 0) {
        assert.notEqual(projected, baseline, `${kind} expected replacement`);
        assertByteReducedIfReplaced(baseline, projected, `ctor-${kind}`);
      } else {
        assert.equal(projected, baseline, `${kind} no eligible replacement`);
      }
      return { baseline, projected, capturedDeveloper };
    }

    const initRound = await captureRound("init");
    const answerRound = await captureRound("answer");
    assert.equal(initRound.baseline.init_only, true);
    assert.equal(answerRound.baseline.init_only, false);
    assert.equal(
      initRound.capturedDeveloper,
      answerRound.capturedDeveloper,
    );
  });

  await check("production request chain does not import the new projector", () => {
    for (const rel of [
      "lib/poju/decision-intake/primary-qa-user-compact.ts",
      "lib/poju/decision-intake/primary-qa-model.ts",
      "lib/poju/decision-intake/primary-qa-developer-prompt.ts",
      "lib/poju/decision-intake/adaptive-turn.ts",
      "lib/poju/decision-intake/index.ts",
      "lib/poju/decision-intake/understanding-context-payload.ts",
      "lib/poju/decision-intake/understanding-user-context-projector.ts",
    ]) {
      sourceHasNoProjectionImport(rel);
    }
  });

  await check("offline guard still blocks fetch", async () => {
    let blocked = false;
    try {
      await fetch("https://example.invalid/r2a-offline");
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
