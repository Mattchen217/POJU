/**
 * DI21 R3-E1 light Primary adapter — offline acceptance.
 *
 *   node --import tsx scripts/test-di21-light-interview-primary-offline.ts
 *
 * Test doubles sit after real request construction and return synthetic
 * model JSON. The adapter under test does not import fixtures or use
 * injectOutput. No live model, OpenRouter, report task, or production wiring.
 */

import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import dns from "node:dns";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { join } from "node:path";
import { createInitialAgentState } from "../lib/poju/agent-state";
import { createDefaultControlPlane } from "../lib/poju/decision-context/control-plane";
import { seedOpeningDraftDcOnSession } from "../lib/poju/decision-context/production-dc-lifecycle";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import { finalizeClarificationClaimsForDurableCommit } from "../lib/poju/decision-intake/adaptive-turn";
import {
  bindConflictClarificationToPlan,
  clarificationQuestionText,
  sameFactIdMembership,
} from "../lib/poju/decision-intake/conflict-clarification";
import { generateLightInterviewPrimaryTurn } from "../lib/poju/decision-intake/light-interview-primary";
import { inspectLightInterviewDeliveryReadiness } from "../lib/poju/decision-intake/light-interview-delivery-readiness";
import { seedOpeningAssertedFacts } from "../lib/poju/decision-intake/opening-asserted-facts";
import {
  generatePrimaryQaTurn,
  PRIMARY_QA_CALL_TYPE,
  PRIMARY_QA_TIMEOUT_MS,
  type PrimaryQaLunaCaller,
} from "../lib/poju/decision-intake/primary-qa-model";
import { REPORT_INFORMATION_NEEDS } from "../lib/poju/decision-intake/report-information-needs.v1";
import { refreshDecisionUnderstanding } from "../lib/poju/decision-intake/understanding-state";
import type { LightSpecialInterviewRequest } from "../lib/poju/decision-intake/light-interview-special";
import type { POJUSessionState } from "../lib/poju/types";
import type { UnderstandingState } from "../lib/poju/decision-intake/types";
import type { QaGptLunaJsonCallInput } from "../lib/poju/qa-gpt-luna/call-json";
import { QA_LUNA_MAX_OUTPUT_TOKENS } from "../lib/poju/qa-gpt-luna/call-json";

const OFFLINE_BLOCK = "di21_light_interview_primary_offline_network_blocked";
const OPENING_QUESTION_ONLY =
  "Should I take this written job offer or stay in my current role?";
const RICH_OUTCOME_QUOTE = "supports my long-term career development";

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
    if (err instanceof Error) console.error(err.stack ?? err.message);
    else console.error("non_error_failure");
  }
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

function jsonUtf8(value: unknown): number {
  return utf8Bytes(JSON.stringify(value));
}

function measureLogicalFixed(input: {
  instructions: string;
  user: unknown;
  history: unknown;
  current_message: unknown;
}): {
  instructions_utf8: number;
  user_utf8: number;
  history_utf8: number;
  current_message_utf8: number;
  logical_utf8: number;
  fixed_utf8: number;
} {
  const instructions_utf8 = utf8Bytes(input.instructions);
  const user_utf8 = utf8Bytes(JSON.stringify(input.user));
  const history_utf8 = jsonUtf8(input.history ?? null);
  const current_message_utf8 = jsonUtf8(input.current_message ?? null);
  const logical_utf8 = instructions_utf8 + user_utf8;
  return {
    instructions_utf8,
    user_utf8,
    history_utf8,
    current_message_utf8,
    logical_utf8,
    fixed_utf8: logical_utf8 - history_utf8 - current_message_utf8,
  };
}

function parseUserMessage(input: QaGptLunaJsonCallInput): LightSpecialInterviewRequest {
  const user = input.messages.find((row) => row.role === "user")?.content ?? "";
  return JSON.parse(user) as LightSpecialInterviewRequest;
}

function lunaOk(content: string): Awaited<ReturnType<PrimaryQaLunaCaller>> {
  return {
    content,
    provider: "offline-substitute",
    model: "openai/gpt-6-luna-pro",
    finish_reason: "stop",
    tokens_used: 32,
  };
}

function requireUnderstanding(session: POJUSessionState): UnderstandingState {
  const understanding = session.decision_understanding;
  if (!understanding) throw new Error("missing_understanding");
  return understanding;
}

function lastRole(session: POJUSessionState): string {
  const role = session.decision_understanding?.last_sent_question?.fact_role_codes?.[0];
  if (!role) throw new Error("missing_last_sent_role");
  return role;
}

function snapshotAuthority(session: POJUSessionState) {
  return {
    facts: cloneJson(session.decision_context?.reality_facts ?? []),
    conflicts: cloneJson(session.decision_context?.conflicts ?? []),
    last_sent: cloneJson(session.decision_understanding?.last_sent_question ?? null),
    budget: cloneJson(session.decision_understanding?.budget ?? null),
    decision_question:
      session.decision_context?.definition.decision_question ?? null,
    confirmation_events: cloneJson(session.decision_context?.confirmation_events ?? []),
  };
}

function stampUserAuthored(session: POJUSessionState): POJUSessionState {
  return {
    ...session,
    messages: (session.messages ?? []).map((row) =>
      row.role === "user"
        ? {
            ...row,
            meta: {
              ...(row.meta ?? {}),
              conversation_provenance: {
                kind: "user_authored",
                fact_authority: "user",
              },
            },
          }
        : row,
    ),
  };
}

async function prepareOpeningSession(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  sessionId: string;
  statement: string;
  locale: string;
  sourceTurnId: string;
}): Promise<POJUSessionState> {
  const now = input.fixture.DI21_SYNTH_NOW;
  let session = stampUserAuthored(
    input.fixture.firstTurnSession({
      sessionId: input.sessionId,
      statement: input.statement,
      sourceTurnId: input.sourceTurnId,
      locale: input.locale,
    }),
  );
  const agent = createInitialAgentState({ original_question: input.statement });
  agent.current_phase = "collecting_context";
  agent.core_dilemma = {
    concrete_event: input.statement.slice(0, 200) || null,
    stakes: null,
    sticking_point: null,
  };
  session = {
    ...session,
    original_question: input.statement,
    agent_v2: agent,
    control_plane: createDefaultControlPlane("collecting_context"),
  };
  const seeded = seedOpeningDraftDcOnSession(session, { now });
  if (!seeded.session.decision_context) {
    throw new Error(`opening_dc_seed_failed:${seeded.skipped_reason ?? "missing"}`);
  }
  session = seeded.session;
  session = ensureDecisionBlueprint(session, { now, recompute_scope: true }).session;
  session = seedOpeningAssertedFacts(
    session,
    input.statement,
    input.sourceTurnId,
    now,
    input.locale,
  );
  if (session.decision_context?.status === "draft") {
    const dc = session.decision_context;
    const question =
      dc.definition.decision_question?.trim() || input.statement.trim();
    session = {
      ...session,
      decision_context: {
        ...dc,
        definition: {
          ...dc.definition,
          decision_question: question,
        },
        updated_at: now,
      },
    };
  }
  session = refreshDecisionUnderstanding(session, { now });
  if (!session.decision_understanding) {
    throw new Error("opening_understanding_missing");
  }
  return session;
}

async function collectOrdinaryReadySession(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  sessionId: string;
  statement?: string;
  locale?: string;
}): Promise<POJUSessionState> {
  const locale = input.locale ?? "en";
  const statement = input.statement ?? input.fixture.MARCUS_PUBLIC_FIRST;
  const openingTurn = `${input.sessionId}_open`;
  const opening = await input.fixture.captureLightSpecialOpening({
    label: `${input.sessionId}_prep_open`,
    statement,
    locale,
    sessionId: input.sessionId,
    sourceTurnId: openingTurn,
    deliveryReadiness: true,
    injectOutput: ({ request, statement: openingStatement, locale: openingLocale }) =>
      input.fixture.d1BuildOpeningSyntheticTurn({
        request,
        statement: openingStatement,
        locale: openingLocale,
        volunteeredOpening: true,
      }),
  });
  if (!opening.session || !opening.plan || !opening.authorized_question) {
    throw new Error(
      `${input.sessionId}_opening_prep_failed:${opening.constructor_error ?? "no_plan"}`,
    );
  }
  const attached = await input.fixture.attachLightSpecialAuthorizedSend({
    round: opening,
    turnId: openingTurn,
    assistantTurnId: `${input.sessionId}_asst_open`,
    locale,
    now: input.fixture.DI21_SYNTH_NOW,
  });
  return refreshDecisionUnderstanding(attached.session, {
    now: input.fixture.DI21_SYNTH_NOW,
  });
}

function appendOrdinaryAnswer(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  session: POJUSessionState;
  statement: string;
  sourceTurnId: string;
  now?: string;
}): POJUSessionState {
  const now = input.now ?? input.fixture.DI21_SYNTH_NOW_R2;
  const appended = input.fixture.appendUserAuthoredMessage(input.session, {
    statement: input.statement,
    sourceTurnId: input.sourceTurnId,
    timestamp: now,
  });
  return refreshDecisionUnderstanding(appended, { now });
}

function confirmationEventCount(session: POJUSessionState): number {
  return (session.confirmation_events ?? []).length;
}

function pendingSentPlan(session: POJUSessionState): {
  plan_id: string;
  need_ids: string[];
  fact_role_codes: string[];
} | null {
  const lastSent = session.decision_understanding?.last_sent_question;
  if (!lastSent?.plan_id) return null;
  return {
    plan_id: lastSent.plan_id,
    need_ids: [...(lastSent.need_ids ?? [])],
    fact_role_codes: [...(lastSent.fact_role_codes ?? [])],
  };
}

function lastGapCoveredByPending(
  fixture: typeof import("./fixtures/di21-light-interview"),
  missing: Array<{ role_code?: string }>,
  pendingRoles: readonly string[],
): boolean {
  if (missing.length === 0) return false;
  const pendingBare = new Set(
    pendingRoles.map((code) => fixture.bareLightInterviewRole(code)),
  );
  return missing.every((row) =>
    pendingBare.has(fixture.bareLightInterviewRole(row.role_code ?? "")),
  );
}

async function bootstrapD1Collection(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  sessionId: string;
  statement: string;
  volunteeredOpening: boolean;
  claims?: ReadonlyArray<{
    role: string;
    quote: string;
    kind?: "reality_fact" | "constraint";
  }>;
}): Promise<{
  session: POJUSessionState;
  pending: {
    plan_id: string;
    need_ids: string[];
    fact_role_codes: string[];
  };
  clockMs: number;
  ordinarySends: number;
}> {
  await input.fixture.setDi21DateClock(input.fixture.DI21_SYNTH_NOW);
  const openingTurn = `${input.sessionId}_open`;
  const opening = await input.fixture.captureLightSpecialOpening({
    label: `${input.sessionId}_open`,
    statement: input.statement,
    locale: "en",
    sessionId: input.sessionId,
    sourceTurnId: openingTurn,
    deliveryReadiness: true,
    injectOutput: ({ request, statement, locale }) =>
      input.fixture.d1BuildOpeningSyntheticTurn({
        request,
        statement,
        locale,
        volunteeredOpening: input.volunteeredOpening,
        claims: input.claims,
      }),
  });
  if (opening.constructor_error || !opening.session || !opening.plan || !opening.authorized_question) {
    throw new Error(
      `${input.sessionId}_opening_failed:${opening.constructor_error ?? "no_plan"}`,
    );
  }
  const attached = await input.fixture.attachLightSpecialAuthorizedSend({
    round: opening,
    turnId: openingTurn,
    assistantTurnId: `${input.sessionId}_asst_open`,
    locale: "en",
    now: input.fixture.DI21_SYNTH_NOW,
  });
  const session = refreshDecisionUnderstanding(attached.session, {
    now: input.fixture.DI21_SYNTH_NOW,
  });
  const pending = pendingSentPlan(session);
  if (!pending) {
    throw new Error(`${input.sessionId}_opening_missing_last_sent`);
  }
  return {
    session,
    pending,
    clockMs: Date.parse(input.fixture.DI21_SYNTH_NOW),
    ordinarySends: 1,
  };
}

async function writeD1OrdinaryTurn(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  session: POJUSessionState;
  statement: string;
  sourceTurnId: string;
  now: string;
  pending: {
    need_ids: string[];
    fact_role_codes: string[];
  };
  forceNextNull?: boolean;
}): Promise<{
  session: POJUSessionState;
  round: Awaited<
    ReturnType<
      typeof import("./fixtures/di21-light-interview").captureLightSpecialOrdinary
    >
  >;
}> {
  const role = input.pending.fact_role_codes[0] ?? "";
  const answer = input.fixture.d1SemanticAnswerForRole(role);
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: input.sourceTurnId,
    session: input.session,
    statement: input.statement,
    sourceTurnId: input.sourceTurnId,
    locale: "en",
    now: input.now,
    deliveryReadiness: true,
    injectOutput: ({ request }) => {
      const output = input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement: input.statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: input.pending.need_ids,
        authorizedRoleCodes: input.pending.fact_role_codes,
        changes: input.fixture.d1LocatedChangesForRole({
          statement: input.statement,
          roleCode: role,
          answer,
        }),
      });
      if (input.forceNextNull) {
        output.next = null;
        output.need_opinions = [];
      }
      return output;
    },
  });
  if (round.constructor_error || !round.session) {
    throw new Error(
      `${input.sourceTurnId}_d1_write_failed:${round.constructor_error ?? "missing_session"}`,
    );
  }
  return { session: round.session, round };
}

async function attachD1OrdinaryTurn(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  round: Awaited<
    ReturnType<
      typeof import("./fixtures/di21-light-interview").captureLightSpecialOrdinary
    >
  >;
  turnId: string;
  assistantTurnId: string;
  now: string;
}): Promise<{
  session: POJUSessionState;
  attached: boolean;
  pending: {
    plan_id: string;
    need_ids: string[];
    fact_role_codes: string[];
  } | null;
}> {
  if (!input.round.session) {
    throw new Error(`${input.turnId}_attach_missing_session`);
  }
  if (!input.round.plan || !input.round.authorized_question) {
    return {
      session: input.round.session,
      attached: false,
      pending: pendingSentPlan(input.round.session),
    };
  }
  try {
    const attached = await input.fixture.attachLightSpecialAuthorizedSend({
      round: input.round,
      turnId: input.turnId,
      assistantTurnId: input.assistantTurnId,
      locale: "en",
      now: input.now,
    });
    return {
      session: refreshDecisionUnderstanding(attached.session, { now: input.now }),
      attached: true,
      pending: pendingSentPlan(attached.session),
    };
  } catch {
    return {
      session: input.round.session,
      attached: false,
      pending: pendingSentPlan(input.round.session),
    };
  }
}

function asMessageList(
  messages: unknown,
): Array<{ role: string; content: string }> {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error("captured_messages_empty");
  }
  return messages.map((row, index) => {
    if (!row || typeof row !== "object") {
      throw new Error(`captured_message_not_object:${index}`);
    }
    const role = "role" in row ? String((row as { role?: unknown }).role ?? "") : "";
    const content =
      "content" in row ? String((row as { content?: unknown }).content ?? "") : "";
    if (!role || !content) {
      throw new Error(`captured_message_incomplete:${index}`);
    }
    return { role, content };
  });
}

function historyComparable(row: unknown, index: number): {
  role: string;
  text: string;
  turn_id: string | null;
  source: string;
} {
  if (!row || typeof row !== "object") {
    throw new Error(`history_row_not_object:${index}`);
  }
  const record = row as Record<string, unknown>;
  const role = typeof record.role === "string" ? record.role : "";
  const text =
    typeof record.text === "string"
      ? record.text
      : typeof record.content === "string"
        ? record.content
        : "";
  const turnId =
    typeof record.id === "string"
      ? record.id
      : typeof record.turn_id === "string"
        ? record.turn_id
        : record.id == null && record.turn_id == null
          ? null
          : String(record.id ?? record.turn_id);
  const source =
    typeof record.source === "string"
      ? record.source
      : record.provenance &&
          typeof record.provenance === "object" &&
          typeof (record.provenance as { kind?: unknown }).kind === "string"
        ? String((record.provenance as { kind: string }).kind)
        : "";
  if (!role || source === "") {
    throw new Error(`history_row_incomplete:${index}:${JSON.stringify(record)}`);
  }
  return { role, text, turn_id: turnId, source };
}

function currentMessageComparable(value: unknown): {
  id: string | null;
  text: string;
} {
  if (!value || typeof value !== "object") {
    throw new Error(`current_message_not_object:${JSON.stringify(value)}`);
  }
  const record = value as Record<string, unknown>;
  const text = typeof record.text === "string" ? record.text : "";
  const id =
    typeof record.id === "string"
      ? record.id
      : record.id == null
        ? null
        : String(record.id);
  if (!text) {
    throw new Error(`current_message_text_missing:${JSON.stringify(record)}`);
  }
  return { id, text };
}

type CallerCapture = {
  invoke_count: number;
  last_input: QaGptLunaJsonCallInput | null;
  last_request: LightSpecialInterviewRequest | null;
};

function createConstructedRequestCaller(input: {
  capture: CallerCapture;
  buildOutput: (request: LightSpecialInterviewRequest) => unknown;
}): PrimaryQaLunaCaller {
  return async (callInput) => {
    input.capture.invoke_count += 1;
    input.capture.last_input = callInput;
    const request = parseUserMessage(callInput);
    input.capture.last_request = request;
    return lunaOk(JSON.stringify(input.buildOutput(request)));
  };
}

function assertCallerContract(callInput: QaGptLunaJsonCallInput, sessionId: string) {
  assert.equal(callInput.messages[0]?.role, "system");
  assert.equal(callInput.messages[1]?.role, "user");
  assert.equal(callInput.temperature, 0.2);
  assert.equal(callInput.timeout_ms, PRIMARY_QA_TIMEOUT_MS);
  assert.equal(callInput.call_type, PRIMARY_QA_CALL_TYPE);
  assert.equal(callInput.max_output_tokens, QA_LUNA_MAX_OUTPUT_TOKENS);
  assert.equal(callInput.session_id, sessionId);
  assert.equal(typeof callInput.messages[0]?.content, "string");
  assert.ok((callInput.messages[0]?.content ?? "").length > 0);
}

function assertNoHeavyPayload(request: Record<string, unknown>) {
  const json = JSON.stringify(request);
  assert.equal("report_information_needs" in request, false);
  assert.equal("understanding_state" in request, false);
  assert.equal("decision_blueprint" in request, false);
  assert.equal("decision_context" in request, false);
  assert.equal(json.includes("PRIMARY_AGENT_WORK_PROTOCOL_H5_R1"), false);
}

function catalogHasRoleMapping(request: LightSpecialInterviewRequest): boolean {
  return request.inquiry.catalog.some(
    (row) => Array.isArray(row.fact_role_refs) && row.fact_role_refs.length > 0,
  );
}

async function main() {
  const fixture = await import("./fixtures/di21-light-interview");
  await fixture.enableDi21DateClock(fixture.DI21_SYNTH_NOW);
  console.log("DI21 light interview Primary R3-E1 (offline)\n");

  const volumeRows: Array<Record<string, unknown>> = [];

  await check("runtime_source_forbids_fixture_and_real_default", async () => {
    const src = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/light-interview-primary.ts"),
      "utf8",
    );
    assert.equal(src.includes("scripts/"), false);
    assert.equal(src.includes("injectOutput"), false);
    assert.equal(src.includes("callQaGptLunaJson"), false);
    assert.equal(src.includes("di21-light-interview"), false);
    assert.equal(src.includes("testHook"), false);
  });

  await check("marcus_full_opening_preserves_original_and_one_call", async () => {
    const sessionId = "sess_e1_marcus_open";
    const turnId = `${sessionId}_open`;
    const statement = fixture.MARCUS_PUBLIC_FIRST;
    const session = await prepareOpeningSession({
      fixture,
      sessionId,
      statement,
      locale: "en",
      sourceTurnId: turnId,
    });
    const capture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const result = await generateLightInterviewPrimaryTurn({
      session,
      understanding: requireUnderstanding(session),
      user_statement: statement,
      source_turn_id: turnId,
      locale: "en",
      init_only: true,
      now: fixture.DI21_SYNTH_NOW,
      lunaCaller: createConstructedRequestCaller({
        capture,
        buildOutput: (request) =>
          fixture.d1BuildOpeningSyntheticTurn({
            request,
            statement,
            locale: "en",
            volunteeredOpening: true,
          }),
      }),
    });
    assert.equal(result.ok, true, result.ok ? "" : `${result.reason}:${result.detail ?? ""}`);
    assert.equal(capture.invoke_count, 1);
    assert.equal(result.caller_invoke_count, 1);
    assert.ok(capture.last_input);
    assertCallerContract(capture.last_input!, sessionId);
    assert.equal(capture.last_request?.current_message.text, statement);
    assert.equal(capture.last_request?.current_message.id, turnId);
    assert.equal(result.flow, "opening");
    assert.ok((capture.last_request?.inquiry.catalog.length ?? 0) > 0);
    assert.ok(catalogHasRoleMapping(capture.last_request!));
    assertNoHeavyPayload(capture.last_request as unknown as Record<string, unknown>);
    assert.ok(result.volunteered_evidence.length > 0);
    for (const item of result.volunteered_evidence) {
      assert.equal(statement.includes(item.source_quote), true);
    }
    if (result.ok) {
      assert.equal(result.output.response.suggested_replies.length, 3);
    }
  });

  await check("rich_opening_does_not_reask_explicit_question_or_outcome", async () => {
    const sessionId = "sess_e1_rich_open";
    const turnId = `${sessionId}_open`;
    const statement = fixture.MARCUS_RICH_FIRST;
    const session = await prepareOpeningSession({
      fixture,
      sessionId,
      statement,
      locale: "en",
      sourceTurnId: turnId,
    });
    const capture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const result = await generateLightInterviewPrimaryTurn({
      session,
      understanding: requireUnderstanding(session),
      user_statement: statement,
      source_turn_id: turnId,
      locale: "en",
      init_only: true,
      now: fixture.DI21_SYNTH_NOW,
      lunaCaller: createConstructedRequestCaller({
        capture,
        buildOutput: (request) =>
          fixture.d1BuildOpeningSyntheticTurn({
            request,
            statement,
            locale: "en",
            volunteeredOpening: true,
            claims: fixture.D1_RICH_OPENING_VOLUNTEERED_CLAIMS,
          }),
      }),
    });
    assert.equal(result.ok, true, result.ok ? "" : `${result.reason}:${result.detail ?? ""}`);
    assert.equal(capture.last_request?.current_message.text, statement);
    assert.equal(statement.includes(RICH_OUTCOME_QUOTE), true);
    assert.ok(
      (capture.last_request?.inquiry.catalog ?? []).some((row) =>
        (row.meaning ?? "").length > 0,
      ),
    );
    const volunteeredRoles = new Set(
      result.volunteered_evidence.map((row) => row.role_code),
    );
    assert.equal(volunteeredRoles.has("desired_outcome"), true);
    if (result.ok) {
      const selected = result.output.investigation_path.selected_need_id;
      if (selected) {
        const need = REPORT_INFORMATION_NEEDS.find((row) => row.need_id === selected);
        const roles = (need?.fact_role_refs ?? []).map((row) => row.fact_role);
        assert.equal(
          roles.includes("desired_outcome") && volunteeredRoles.has("desired_outcome"),
          false,
        );
      }
    }
  });

  await check("short_chinese_opening_keeps_full_text_for_clarification", async () => {
    const sessionId = "sess_e1_zh_short";
    const turnId = `${sessionId}_open`;
    const statement = fixture.ZH_SHORT_FIRST;
    const session = await prepareOpeningSession({
      fixture,
      sessionId,
      statement,
      locale: "zh",
      sourceTurnId: turnId,
    });
    const capture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const result = await generateLightInterviewPrimaryTurn({
      session,
      understanding: requireUnderstanding(session),
      user_statement: statement,
      source_turn_id: turnId,
      locale: "zh",
      init_only: true,
      now: fixture.DI21_SYNTH_NOW,
      lunaCaller: createConstructedRequestCaller({
        capture,
        buildOutput: (request) =>
          fixture.syntheticLightSpecialOutput({
            request,
            statement,
            locale: "zh",
            askMode: request.inquiry.can_ask ? "ask" : "no_ask",
          }),
      }),
    });
    assert.equal(result.ok, true, result.ok ? "" : `${result.reason}:${result.detail ?? ""}`);
    assert.equal(capture.invoke_count, 1);
    assert.equal(capture.last_request?.current_message.text, statement);
    assert.equal(capture.last_request?.decision.desired_outcome, null);
    assert.ok((capture.last_request?.inquiry.catalog.length ?? 0) > 0);
    assert.ok(catalogHasRoleMapping(capture.last_request!));
  });

  await check("question_only_opening_exposes_missing_desired_outcome", async () => {
    const sessionId = "sess_e1_question_only";
    const turnId = `${sessionId}_open`;
    const statement = OPENING_QUESTION_ONLY;
    const session = await prepareOpeningSession({
      fixture,
      sessionId,
      statement,
      locale: "en",
      sourceTurnId: turnId,
    });
    const capture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const result = await generateLightInterviewPrimaryTurn({
      session,
      understanding: requireUnderstanding(session),
      user_statement: statement,
      source_turn_id: turnId,
      locale: "en",
      init_only: true,
      now: fixture.DI21_SYNTH_NOW,
      lunaCaller: createConstructedRequestCaller({
        capture,
        buildOutput: (request) => {
          const outcomeNeed =
            request.inquiry.catalog.find(
              (row) =>
                row.formal_selection_eligible &&
                (row.fact_role_refs ?? []).some((ref) => ref.fact_role === "desired_outcome"),
            )?.need_id ?? null;
          return fixture.syntheticLightSpecialOutput({
            request,
            statement,
            locale: "en",
            askMode: request.inquiry.can_ask && outcomeNeed ? "ask" : "no_ask",
            preferredNeedId: outcomeNeed,
            selectedNeedId: request.inquiry.can_ask ? outcomeNeed : null,
          });
        },
      }),
    });
    assert.equal(result.ok, true, result.ok ? "" : `${result.reason}:${result.detail ?? ""}`);
    assert.equal(capture.last_request?.current_message.text, statement);
    assert.equal(capture.last_request?.decision.desired_outcome, null);
    assert.ok(
      (capture.last_request?.inquiry.catalog ?? []).some((row) =>
        (row.fact_role_refs ?? []).some((ref) => ref.fact_role === "desired_outcome"),
      ),
    );
  });

  const ordinaryPrep = await collectOrdinaryReadySession({
    fixture,
    sessionId: "sess_e1_ordinary_base",
  });
  const ordinaryRole =
    ordinaryPrep.decision_understanding?.last_sent_question?.fact_role_codes?.[0] ?? "";
  const ordinaryAnswer = fixture.d1SemanticAnswerForRole(ordinaryRole);

  await check("ordinary_turn_binds_identity_history_and_current_answer", async () => {
    const turnId = "sess_e1_ordinary_base_r2";
    const session = appendOrdinaryAnswer({
      fixture,
      session: cloneJson(ordinaryPrep),
      statement: ordinaryAnswer.statement,
      sourceTurnId: turnId,
    });
    const lastSent = session.decision_understanding?.last_sent_question;
    assert.ok(lastSent);
    const capture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const result = await generateLightInterviewPrimaryTurn({
      session,
      understanding: requireUnderstanding(session),
      user_statement: ordinaryAnswer.statement,
      source_turn_id: turnId,
      locale: "en",
      init_only: false,
      now: fixture.DI21_SYNTH_NOW_R2,
      lunaCaller: createConstructedRequestCaller({
        capture,
        buildOutput: (request) =>
          fixture.d1BuildOrdinarySyntheticTurn({
            request,
            statement: ordinaryAnswer.statement,
            locale: "en",
            classification: "clear_answer",
            protectionKind: "valid_answer",
            authorizedNeedIds: lastSent?.need_ids ?? [],
            authorizedRoleCodes: lastSent?.fact_role_codes ?? [],
            changes: fixture.d1LocatedChangesForRole({
              statement: ordinaryAnswer.statement,
              roleCode: ordinaryRole,
              answer: ordinaryAnswer,
            }),
          }),
      }),
    });
    assert.equal(result.ok, true, result.ok ? "" : `${result.reason}:${result.detail ?? ""}`);
    assert.equal(capture.invoke_count, 1);
    assert.equal(result.flow, "ordinary");
    assert.equal(capture.last_request?.current_message.id, turnId);
    assert.equal(capture.last_request?.current_message.text, ordinaryAnswer.statement);
    assert.equal(capture.last_request?.last_question?.plan_id, lastSent?.plan_id);
    assert.ok((capture.last_request?.history.length ?? 0) > 0);
    assert.equal(
      capture.last_request?.history.some((row) =>
        row.text.includes("I'm 35 years old and currently live in Chicago."),
      ),
      true,
    );
    assert.ok(catalogHasRoleMapping(capture.last_request!));
    if (result.ok) {
      assert.equal(result.output.answer_interpretation.classification, "clear_answer");
    }
  });

  await check("same_turn_multifact_keeps_formal_and_volunteered_separate", async () => {
    const turnId = "sess_e1_multifact_r2";
    const extra = "My biggest concern is losing my stable income if the startup fails.";
    const statement = `${ordinaryAnswer.statement} ${extra}`;
    const extraOffsets = fixture.quoteOffsetsAgainstTrimmed(statement, extra);
    const session = appendOrdinaryAnswer({
      fixture,
      session: cloneJson(ordinaryPrep),
      statement,
      sourceTurnId: turnId,
    });
    const lastSent = session.decision_understanding?.last_sent_question;
    const capture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const formalChanges = fixture.d1LocatedChangesForRole({
      statement,
      roleCode: ordinaryRole,
      answer: ordinaryAnswer,
    });
    const result = await generateLightInterviewPrimaryTurn({
      session,
      understanding: requireUnderstanding(session),
      user_statement: statement,
      source_turn_id: turnId,
      locale: "en",
      init_only: false,
      now: fixture.DI21_SYNTH_NOW_R2,
      lunaCaller: createConstructedRequestCaller({
        capture,
        buildOutput: (request) =>
          fixture.d1BuildOrdinarySyntheticTurn({
            request,
            statement,
            locale: "en",
            classification: "clear_answer",
            protectionKind: "valid_answer",
            authorizedNeedIds: lastSent?.need_ids ?? [],
            authorizedRoleCodes: lastSent?.fact_role_codes ?? [],
            changes: formalChanges,
            volunteeredEvidence: [
              {
                need_id: "need:dc:DIR-DEF-STAKES",
                role_code: "stakes",
                kind: "reality_fact",
                source_quote: extra,
                source_start: extraOffsets.source_start,
                source_end: extraOffsets.source_end,
                certainty: "explicit",
              },
            ],
          }),
      }),
    });
    assert.equal(result.ok, true, result.ok ? "" : `${result.reason}:${result.detail ?? ""}`);
    assert.equal(result.volunteered_evidence.length, 1);
    assert.equal(result.volunteered_evidence[0]?.source_quote, extra);
    const changes = result.light_output?.answer?.changes ?? [];
    assert.ok(changes.length >= 1);
    assert.equal(
      changes.some((row) => row.source_quote === ordinaryAnswer.quote),
      true,
    );
    assert.equal(
      changes.some((row) => row.source_quote === extra),
      false,
    );
  });

  await check("correction_use_real_parse_adapt", async () => {
    const priorsSession = cloneJson(ordinaryPrep);
    const priorTurn = "sess_e1_corr_seed";
    const afterWrite = await fixture.captureLightSpecialOrdinary({
      label: "e1_corr_seed_write",
      session: priorsSession,
      statement: ordinaryAnswer.statement,
      sourceTurnId: priorTurn,
      locale: "en",
      deliveryReadiness: true,
      injectOutput: ({ request }) =>
        fixture.d1BuildOrdinarySyntheticTurn({
          request,
          statement: ordinaryAnswer.statement,
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          authorizedNeedIds:
            priorsSession.decision_understanding?.last_sent_question?.need_ids ?? [],
          authorizedRoleCodes:
            priorsSession.decision_understanding?.last_sent_question?.fact_role_codes ?? [],
          changes: fixture.d1LocatedChangesForRole({
            statement: ordinaryAnswer.statement,
            roleCode: ordinaryRole,
            answer: ordinaryAnswer,
          }),
        }),
    });
    const written = afterWrite.session;
    if (!written) {
      throw new Error(`corr_seed_write_failed:${afterWrite.constructor_error ?? "missing"}`);
    }
    const attached = afterWrite.plan && afterWrite.authorized_question
      ? (
          await fixture.attachLightSpecialAuthorizedSend({
            round: afterWrite,
            turnId: priorTurn,
            assistantTurnId: "asst_e1_corr_seed",
            locale: "en",
            now: fixture.DI21_SYNTH_NOW_R2,
          })
        ).session
      : written;

    const correctionText = `Correction: ${ordinaryAnswer.quote} is no longer accurate; I currently manage a smaller operations team.`;
    const correctionTurn = "sess_e1_correction";
    const correctionSession = appendOrdinaryAnswer({
      fixture,
      session: cloneJson(attached),
      statement: correctionText,
      sourceTurnId: correctionTurn,
    });
    const corrCapture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const correctionResult = await generateLightInterviewPrimaryTurn({
      session: correctionSession,
      understanding: requireUnderstanding(correctionSession),
      user_statement: correctionText,
      source_turn_id: correctionTurn,
      locale: "en",
      init_only: false,
      now: fixture.DI21_SYNTH_NOW_R2,
      lunaCaller: createConstructedRequestCaller({
        capture: corrCapture,
        buildOutput: (request) => {
          const prior = (request.correctable_prior_answers ?? []).find(
            (row) => row.fact_ids.length === 1,
          );
          const target = prior?.fact_ids[0];
          const quote = "I currently manage a smaller operations team.";
          const offsets = fixture.quoteOffsetsAgainstTrimmed(correctionText, quote);
          return fixture.syntheticLightSpecialOutput({
            request,
            statement: correctionText,
            locale: "en",
            classification: "correction",
            protectionKind: "valid_correction",
            changes: [
              {
                kind: "reality_fact",
                source_quote: quote,
                source_start: offsets.source_start,
                source_end: offsets.source_end,
                role_code_hint: prior?.role_code ?? ordinaryRole,
                certainty: "explicit",
                text: quote,
              },
            ],
            correction: target
              ? { target_fact_id: target, role_code: prior?.role_code ?? ordinaryRole }
              : null,
          });
        },
      }),
    });
    const uniquePriors = (corrCapture.last_request?.correctable_prior_answers ?? []).filter(
      (row) => row.fact_ids.length === 1,
    );
    if (uniquePriors.length === 0) {
      throw new Error("correction_unique_priors_missing_after_real_write");
    }
    assert.equal(
      correctionResult.ok,
      true,
      correctionResult.ok
        ? ""
        : `${correctionResult.reason}:${correctionResult.detail ?? ""}`,
    );
    assert.equal(corrCapture.invoke_count, 1);
    assert.ok(correctionResult.correction?.target_fact_id);
    assert.equal(
      correctionResult.light_output?.answer?.classification,
      "correction",
    );
  });

  await check("conflict_use_real_parse_adapt", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_e1_conflict",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which options are actually available right now?",
    });
    const first = "I can stay at the current company.";
    const write = await fixture.captureLightSpecialOrdinary({
      label: "e1_conflict_first",
      session: start,
      statement: first,
      sourceTurnId: "turn_e1_cf_first",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: first,
          locale: "en",
          changes: [
            {
              kind: "reality_fact",
              source_quote: first,
              role_code_hint: lastRole(start),
              certainty: "explicit",
              text: first,
            },
          ],
        }),
    });
    if (!write.session) {
      throw new Error(`e1_conflict_first_failed:${write.constructor_error ?? "missing"}`);
    }
    assert.equal(write.constructor_error, null, String(write.constructor_error));
    const afterFirst = write.session;
    const second = "I cannot stay; the only real option is the Austin offer.";
    const contradicted = await fixture.captureLightSpecialOrdinary({
      label: "e1_conflict_second",
      session: afterFirst,
      statement: second,
      sourceTurnId: "turn_e1_cf_second",
      locale: "en",
      injectOutput: ({ request }) => {
        const lastDirs = new Set(request.last_question?.dir_ids ?? []);
        const associated = request.inquiry.catalog.find((row) => {
          if (!row.formal_selection_eligible) return false;
          const need = REPORT_INFORMATION_NEEDS.find((item) => item.need_id === row.need_id);
          return (need?.dir_ids ?? []).some((dirId) => lastDirs.has(dirId));
        });
        return fixture.syntheticLightSpecialOutput({
          request,
          statement: second,
          locale: "en",
          classification: "contradiction",
          protectionKind: "valid_answer",
          askMode: "ask",
          preferredNeedId: associated?.need_id ?? fixture.DI21_NEED_CONSTRAINTS,
          changes: [
            {
              kind: "reality_fact",
              source_quote: second,
              role_code_hint: lastRole(afterFirst),
              certainty: "explicit",
              text: second,
            },
          ],
        });
      },
    });
    if (!contradicted.session) {
      throw new Error(
        `e1_conflict_second_failed:${contradicted.constructor_error ?? "missing"}`,
      );
    }
    const conflictSession = contradicted.session;
    assert.equal(
      contradicted.constructor_error,
      null,
      String(contradicted.constructor_error),
    );
    const open = (conflictSession.decision_context?.conflicts ?? []).filter(
      (row) => row.state === "open",
    );
    assert.ok(open.length >= 1, "real_open_conflict_missing");
    const conflict = open[0]!;
    assert.ok(conflict.fact_ids.length >= 2, "conflict_requires_two_facts");
    const conflictFacts = conflict.fact_ids
      .map((id) =>
        (conflictSession.decision_context?.reality_facts ?? []).find((row) => row.fact_id === id),
      )
      .filter((row): row is NonNullable<typeof row> => Boolean(row));
    assert.equal(conflictFacts.length, conflict.fact_ids.length);
    const conflictDirs = new Set(conflictFacts.flatMap((fact) => fact.related_dir_ids ?? []));
    assert.ok(conflictDirs.size > 0, "conflict_facts_missing_related_dir");
    const plan = contradicted.plan;
    const planDirs = plan?.dir_ids ?? [];
    const dirMatch = planDirs.some((dirId) => conflictDirs.has(dirId));
    if (!plan || !dirMatch) {
      throw new Error(
        `conflict_plan_unmatched:${JSON.stringify({
          can_ask: contradicted.special_request?.inquiry.can_ask ?? null,
          must_ask: contradicted.special_request?.inquiry.must_ask ?? null,
          plan_need_ids: plan?.need_ids ?? [],
          plan_dir_ids: planDirs,
          conflict_dir_ids: [...conflictDirs],
          authorization_result: contradicted.authorization_result,
          planner_block: contradicted.turn_result,
          persist_error: contradicted.persist_error,
        })}`,
      );
    }
    const boundPlan = bindConflictClarificationToPlan(conflictSession, plan);
    assert.equal(boundPlan.conflict_clarification?.conflict_id, conflict.conflict_id);
    assert.equal(
      sameFactIdMembership(boundPlan.conflict_clarification?.fact_ids ?? [], conflict.fact_ids),
      true,
    );
    assert.equal(boundPlan.collection_mode, "clarification");
    assert.equal(boundPlan.question_text, clarificationQuestionText(conflictFacts));
    const attached = await fixture.attachLightSpecialAuthorizedSend({
      round: {
        session: conflictSession,
        plan: boundPlan,
        authorized_question: boundPlan.question_text,
        response_text: contradicted.response_text,
        suggested_replies: contradicted.suggested_replies,
      },
      turnId: "turn_e1_cf_second",
      assistantTurnId: "asst_e1_cf_second",
      locale: "en",
    });
    const sent = attached.session.decision_understanding?.last_sent_question?.conflict_clarification;
    assert.ok(sent);
    assert.equal(sent!.conflict_id, conflict.conflict_id);
    assert.equal(
      sameFactIdMembership([...sent!.fact_ids], [...conflict.fact_ids]),
      true,
    );
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const confirmed = (
      finalized.decision_understanding?.budget.clarification_claims ?? []
    ).filter((row) => row.plan_id === boundPlan.plan_id && row.status === "confirmed");
    assert.equal(confirmed.length, 1);
    const sentIdentity =
      finalized.decision_understanding?.last_sent_question?.conflict_clarification;
    assert.ok(sentIdentity);
    const conflictText = "The first statement is the accurate one.";
    const conflictTurn = "turn_e1_cf_select";
    const clarifySession = appendOrdinaryAnswer({
      fixture,
      session: finalized,
      statement: conflictText,
      sourceTurnId: conflictTurn,
    });
    const before = snapshotAuthority(clarifySession);
    const targetFact = sentIdentity!.fact_ids[0]!;
    const conflictCapture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const conflictResult = await generateLightInterviewPrimaryTurn({
      session: clarifySession,
      understanding: requireUnderstanding(clarifySession),
      user_statement: conflictText,
      source_turn_id: conflictTurn,
      locale: "en",
      init_only: false,
      now: fixture.DI21_SYNTH_NOW_R2,
      lunaCaller: createConstructedRequestCaller({
        capture: conflictCapture,
        buildOutput: (request) =>
          fixture.syntheticLightSpecialOutput({
            request,
            statement: conflictText,
            locale: "en",
            classification: "clear_answer",
            protectionKind: "valid_answer",
            conflict_clarification_resolution: {
              conflict_id: sentIdentity!.conflict_id,
              resolution: "select_fact",
              selected_fact_id: targetFact,
              intent_certainty: "explicit",
              evidence_summary: "user selected the first authorized fact",
            },
          }),
      }),
    });
    console.log(
      `E1_CONFLICT_POSITIVE ${JSON.stringify({
        ok: conflictResult.ok,
        reason: conflictResult.ok ? null : conflictResult.reason,
        detail: conflictResult.ok ? null : conflictResult.detail ?? null,
        invoke_count: conflictCapture.invoke_count,
        caller_invoke_count: conflictResult.caller_invoke_count,
        flow: conflictResult.flow,
        catalog: conflictCapture.last_request?.inquiry.catalog.length ?? null,
        material_gaps: conflictCapture.last_request?.inquiry.material_gaps.length ?? null,
        can_ask: conflictCapture.last_request?.inquiry.can_ask ?? null,
        must_ask: conflictCapture.last_request?.inquiry.must_ask ?? null,
        conflict_id: sentIdentity!.conflict_id,
        selected_fact_id: targetFact,
      })}`,
    );
    assert.equal(
      conflictResult.ok,
      true,
      conflictResult.ok ? "" : `${conflictResult.reason}:${conflictResult.detail ?? ""}`,
    );
    assert.equal(conflictCapture.invoke_count, 1);
    assert.equal(conflictResult.caller_invoke_count, 1);
    assert.ok(conflictCapture.last_request);
    assert.equal(conflictResult.flow, "conflict_clarification");
    assert.equal(conflictCapture.last_request?.special?.mode, "conflict_clarification");
    assert.equal(conflictCapture.last_request?.inquiry.catalog.length, 0);
    assert.equal(conflictCapture.last_request?.inquiry.material_gaps.length, 0);
    assert.equal(conflictCapture.last_request?.inquiry.can_ask, false);
    assert.equal(conflictCapture.last_request?.inquiry.must_ask, false);
    const context = conflictCapture.last_request?.special?.context;
    assert.ok(context && "conflict_id" in context && "authorized_fact_ids" in context);
    if (context && "conflict_id" in context && "authorized_fact_ids" in context) {
      assert.equal(context.conflict_id, sentIdentity!.conflict_id);
      assert.equal(
        sameFactIdMembership([...context.authorized_fact_ids], [...sentIdentity!.fact_ids]),
        true,
      );
      const dcFacts = clarifySession.decision_context?.reality_facts ?? [];
      for (const option of context.options) {
        const fact = dcFacts.find((row) => row.fact_id === option.fact_id);
        assert.ok(fact);
        assert.equal(option.statement, fact!.statement.slice(0, 2000));
      }
    }
    assert.equal(
      conflictResult.light_output?.conflict_clarification_resolution?.resolution,
      "select_fact",
    );
    assert.equal(
      conflictResult.light_output?.conflict_clarification_resolution?.selected_fact_id,
      targetFact,
    );
    assert.equal(
      conflictResult.light_output?.conflict_clarification_resolution?.intent_certainty,
      "explicit",
    );
    if (conflictResult.ok) {
      assert.equal(
        conflictResult.output.conflict_clarification_resolution?.resolution,
        "select_fact",
      );
      assert.equal(
        conflictResult.output.conflict_clarification_resolution?.selected_fact_id,
        targetFact,
      );
      assert.equal(
        conflictResult.output.conflict_clarification_resolution?.intent_certainty,
        "explicit",
      );
      assert.equal(conflictResult.output.investigation_path.selected_need_id, null);
      assert.equal(conflictResult.output.investigation_path.formal_question, null);
    }
    assert.equal(conflictResult.light_output?.next ?? null, null);
    assert.deepEqual(snapshotAuthority(clarifySession), before);
  });

  await check("conflict_missing_open_conflict_rejected_zero_calls", async () => {
    const priorsSession = cloneJson(ordinaryPrep);
    const priorTurn = "sess_e1_conflict_neg_seed";
    const afterWrite = await fixture.captureLightSpecialOrdinary({
      label: "e1_conflict_neg_seed",
      session: priorsSession,
      statement: ordinaryAnswer.statement,
      sourceTurnId: priorTurn,
      locale: "en",
      deliveryReadiness: true,
      injectOutput: ({ request }) =>
        fixture.d1BuildOrdinarySyntheticTurn({
          request,
          statement: ordinaryAnswer.statement,
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          authorizedNeedIds:
            priorsSession.decision_understanding?.last_sent_question?.need_ids ?? [],
          authorizedRoleCodes:
            priorsSession.decision_understanding?.last_sent_question?.fact_role_codes ?? [],
          changes: fixture.d1LocatedChangesForRole({
            statement: ordinaryAnswer.statement,
            roleCode: ordinaryRole,
            answer: ordinaryAnswer,
          }),
        }),
    });
    const written = afterWrite.session;
    if (!written) {
      throw new Error(
        `conflict_neg_seed_failed:${afterWrite.constructor_error ?? "missing"}`,
      );
    }
    const attached = afterWrite.plan && afterWrite.authorized_question
      ? (
          await fixture.attachLightSpecialAuthorizedSend({
            round: afterWrite,
            turnId: priorTurn,
            assistantTurnId: "asst_e1_conflict_neg_seed",
            locale: "en",
            now: fixture.DI21_SYNTH_NOW_R2,
          })
        ).session
      : written;
    const facts = (attached.decision_context?.reality_facts ?? []).map((row) => row.fact_id);
    assert.ok(facts.length >= 2, "conflict_neg_requires_two_facts");
    const conflictBase = fixture.withConflictClarification(
      cloneJson(attached),
      "conflict_e1",
      [facts[0]!, facts[1]!],
    );
    const conflictText = "The first statement is the accurate one.";
    const conflictTurn = "sess_e1_conflict_neg";
    const conflictSession = appendOrdinaryAnswer({
      fixture,
      session: conflictBase,
      statement: conflictText,
      sourceTurnId: conflictTurn,
    });
    const before = snapshotAuthority(conflictSession);
    const conflictCapture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const conflictResult = await generateLightInterviewPrimaryTurn({
      session: conflictSession,
      understanding: requireUnderstanding(conflictSession),
      user_statement: conflictText,
      source_turn_id: conflictTurn,
      locale: "en",
      init_only: false,
      now: fixture.DI21_SYNTH_NOW_R2,
      lunaCaller: createConstructedRequestCaller({
        capture: conflictCapture,
        buildOutput: () => {
          throw new Error("negative_conflict_must_not_invoke_caller");
        },
      }),
    });
    console.log(
      `E1_CONFLICT_NEGATIVE ${JSON.stringify({
        ok: conflictResult.ok,
        reason: conflictResult.ok ? null : conflictResult.reason,
        detail: conflictResult.ok ? null : conflictResult.detail ?? null,
        caller_invoke_count: conflictResult.caller_invoke_count,
        capture_invoke_count: conflictCapture.invoke_count,
        capture_last_request: conflictCapture.last_request,
      })}`,
    );
    assert.equal(conflictResult.ok, false);
    if (!conflictResult.ok) {
      assert.equal(conflictResult.reason, "light_special_rejected");
      assert.equal(conflictResult.detail, "conflict_clarification_context_unavailable");
    }
    assert.equal(conflictResult.caller_invoke_count, 0);
    assert.equal(conflictCapture.invoke_count, 0);
    assert.equal(conflictCapture.last_request, null);
    assert.deepEqual(snapshotAuthority(conflictSession), before);
  });

  await check("goal_change_use_real_parse_adapt", async () => {
    const goalText =
      "I now want to decide whether to relocate my household this year, not whether to take the offer.";
    const goalTurn = "sess_e1_goal_change";
    const goalSession = appendOrdinaryAnswer({
      fixture,
      session: cloneJson(ordinaryPrep),
      statement: goalText,
      sourceTurnId: goalTurn,
    });
    const before = snapshotAuthority(goalSession);
    const goalCapture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const goalQuote = "decide whether to relocate my household this year";
    const goalResult = await generateLightInterviewPrimaryTurn({
      session: goalSession,
      understanding: requireUnderstanding(goalSession),
      user_statement: goalText,
      source_turn_id: goalTurn,
      locale: "en",
      init_only: false,
      now: fixture.DI21_SYNTH_NOW_R2,
      lunaCaller: createConstructedRequestCaller({
        capture: goalCapture,
        buildOutput: (request) =>
          fixture.syntheticLightSpecialOutput({
            request,
            statement: goalText,
            locale: "en",
            classification: "goal_change",
            protectionKind: "valid_answer",
            goal_change_target_quote: goalQuote,
            changes: [],
          }),
      }),
    });
    console.log(
      `E1_GOAL_CHANGE ${JSON.stringify({
        ok: goalResult.ok,
        reason: goalResult.ok ? null : goalResult.reason,
        detail: goalResult.ok ? null : goalResult.detail ?? null,
        invoke_count: goalCapture.invoke_count,
        flow: goalResult.flow,
        classification: goalResult.light_output?.answer?.classification ?? null,
        goal_change_target_quote: goalResult.light_output?.goal_change_target_quote ?? null,
        adapted_goal_change_target_quote: goalResult.ok
          ? goalResult.output.answer_interpretation.goal_change_target_quote
          : null,
      })}`,
    );
    assert.equal(
      goalResult.ok,
      true,
      goalResult.ok ? "" : `${goalResult.reason}:${goalResult.detail ?? ""}`,
    );
    assert.equal(goalCapture.invoke_count, 1);
    assert.equal(goalResult.caller_invoke_count, 1);
    assert.equal(goalResult.flow, "ordinary");
    assert.equal(goalResult.light_output?.answer?.classification, "goal_change");
    assert.equal(goalText.includes(goalQuote), true);
    assert.equal(goalResult.light_output?.goal_change_target_quote, goalQuote);
    if (goalResult.ok) {
      assert.equal(
        goalResult.output.answer_interpretation.goal_change_target_quote,
        goalQuote,
      );
      assert.deepEqual(goalResult.output.answer_interpretation.extracted_items, []);
    }
    assert.deepEqual(
      goalSession.decision_context?.reality_facts ?? [],
      before.facts,
    );
    assert.equal(
      goalSession.decision_context?.definition.decision_question ?? null,
      before.decision_question,
    );
    assert.deepEqual(
      goalSession.decision_context?.confirmation_events ?? [],
      before.confirmation_events,
    );
  });

  await check("later_layer_reject_keeps_no_writable_byproducts", async () => {
    const extra = "My biggest concern is losing my stable income if the startup fails.";
    const goalText =
      `I now want to decide whether to relocate my household this year, not whether to take the offer. ${extra}`;
    const ungroundedQuote = "this proposed target is absent from the current user message";
    const goalTurn = "sess_e1_b1_later_reject";
    const goalSession = appendOrdinaryAnswer({
      fixture,
      session: cloneJson(ordinaryPrep),
      statement: goalText,
      sourceTurnId: goalTurn,
    });
    const before = snapshotAuthority(goalSession);
    const extraOffsets = fixture.quoteOffsetsAgainstTrimmed(goalText, extra);
    const capture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const result = await generateLightInterviewPrimaryTurn({
      session: goalSession,
      understanding: requireUnderstanding(goalSession),
      user_statement: goalText,
      source_turn_id: goalTurn,
      locale: "en",
      init_only: false,
      now: fixture.DI21_SYNTH_NOW_R2,
      lunaCaller: createConstructedRequestCaller({
        capture,
        buildOutput: (request) => {
          const output = fixture.syntheticLightSpecialOutput({
            request,
            statement: goalText,
            locale: "en",
            classification: "goal_change",
            protectionKind: "valid_answer",
            goal_change_target_quote: ungroundedQuote,
            changes: [],
            askMode: "no_ask",
          });
          output.volunteered_evidence = [
            {
              need_id: "need:dc:DIR-DEF-STAKES",
              role_code: "stakes",
              kind: "reality_fact",
              source_quote: extra,
              source_start: extraOffsets.source_start,
              source_end: extraOffsets.source_end,
              certainty: "explicit",
            },
          ];
          return output;
        },
      }),
    });
    console.log(
      `E1_B1_LATER_REJECT ${JSON.stringify({
        ok: result.ok,
        reason: result.ok ? null : result.reason,
        detail: result.ok ? null : result.detail ?? null,
        caller_invoke_count: result.caller_invoke_count,
        capture_invoke_count: capture.invoke_count,
        light_output_present: result.light_output != null,
        parsed_volunteered_count: result.light_output?.volunteered_evidence?.length ?? 0,
        byproduct_volunteered_count: result.volunteered_evidence.length,
        byproduct_correction: result.correction,
      })}`,
    );
    if (result.ok) {
      throw new Error("b1_later_reject_unexpected_success");
    }
    if (
      result.reason !== "light_special_rejected" ||
      result.detail !== "goal_change_target_ungrounded"
    ) {
      throw new Error(
        `b1_later_reject_not_established:${result.reason}:${result.detail ?? ""}`,
      );
    }
    assert.equal(capture.invoke_count, 1);
    assert.equal(result.caller_invoke_count, 1);
    assert.ok(result.light_output, "b1_parse_layer_did_not_pass");
    assert.equal(result.light_output?.answer?.classification, "goal_change");
    assert.equal(
      (result.light_output?.volunteered_evidence ?? []).length > 0,
      true,
      "b1_parse_did_not_keep_locatable_volunteered_evidence",
    );
    assert.equal(goalText.includes(ungroundedQuote), false);
    assert.deepEqual(
      result.volunteered_evidence,
      [],
      `b1_writable_volunteered_leaked:${JSON.stringify(result.volunteered_evidence)}`,
    );
    assert.equal(result.correction, null);
    assert.deepEqual(snapshotAuthority(goalSession), before);
  });

  await check("pending_answer_and_control_keep_dedicated_identity_without_catalog", async () => {
    const base = await fixture.buildAnswerSession({
      sessionId: "sess_e1_pending_base",
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const pendingAnswer = await fixture.buildPendingAnswerSession(base);
    const pendingAnswerText = "角色是现状。";
    const pendingAnswerTurn = "turn_e1_pending_answer";
    const pendingAnswerSession = appendOrdinaryAnswer({
      fixture,
      session: pendingAnswer,
      statement: pendingAnswerText,
      sourceTurnId: pendingAnswerTurn,
    });
    const pendingItem =
      pendingAnswerSession.pending_answer_resolution?.unresolved_items[0];
    assert.ok(pendingItem);
    const answerCapture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const answerResult = await generateLightInterviewPrimaryTurn({
      session: pendingAnswerSession,
      understanding: requireUnderstanding(pendingAnswerSession),
      user_statement: pendingAnswerText,
      source_turn_id: pendingAnswerTurn,
      locale: "zh",
      init_only: false,
      now: fixture.DI21_SYNTH_NOW,
      lunaCaller: createConstructedRequestCaller({
        capture: answerCapture,
        buildOutput: (request) =>
          fixture.syntheticLightSpecialOutput({
            request,
            statement: pendingAnswerText,
            locale: "zh",
            classification: "clear_answer",
            protectionKind: "valid_answer",
            pending_answer_resolution: {
              item_id: pendingItem!.item_id,
              source_turn_id: pendingItem!.source_turn_id,
              resolution: "explicit",
              role_code: null,
              evidence_summary: "user confirmed the pending item as status quo",
            },
          }),
      }),
    });

    const pendingControl = await fixture.buildPendingControlSession(base);
    const controlText = "先保持原主题。";
    const controlTurn = "turn_e1_pending_control";
    const controlSession = appendOrdinaryAnswer({
      fixture,
      session: pendingControl,
      statement: controlText,
      sourceTurnId: controlTurn,
    });
    const controlItem = controlSession.pending_intake_control?.items[0]?.item_id;
    const controlKind = controlSession.pending_intake_control?.items[0]?.kind;
    assert.ok(controlItem);
    assert.ok(controlKind === "goal_change" || controlKind === "topic_reassessment");
    const controlCapture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const controlResult = await generateLightInterviewPrimaryTurn({
      session: controlSession,
      understanding: requireUnderstanding(controlSession),
      user_statement: controlText,
      source_turn_id: controlTurn,
      locale: "zh",
      init_only: false,
      now: fixture.DI21_SYNTH_NOW,
      lunaCaller: createConstructedRequestCaller({
        capture: controlCapture,
        buildOutput: (request) =>
          fixture.syntheticLightSpecialOutput({
            request,
            statement: controlText,
            locale: "zh",
            classification: "clear_answer",
            protectionKind: "valid_answer",
            pending_control_resolution: {
              control_id: controlItem,
              control_kind: controlKind,
              resolution: "decline",
              intent_certainty: "explicit",
              evidence_summary: "user declined the queued topic proposal",
            },
          }),
      }),
    });
    console.log(
      `E1_DEDICATED_CATALOG ${JSON.stringify({
        pending_answer: {
          ok: answerResult.ok,
          reason: answerResult.ok ? null : answerResult.reason,
          detail: answerResult.ok ? null : answerResult.detail ?? null,
          catalog: answerCapture.last_request?.inquiry.catalog.length ?? null,
          material_gaps: answerCapture.last_request?.inquiry.material_gaps.length ?? null,
          can_ask: answerCapture.last_request?.inquiry.can_ask ?? null,
          must_ask: answerCapture.last_request?.inquiry.must_ask ?? null,
        },
        pending_control: {
          ok: controlResult.ok,
          reason: controlResult.ok ? null : controlResult.reason,
          detail: controlResult.ok ? null : controlResult.detail ?? null,
          catalog: controlCapture.last_request?.inquiry.catalog.length ?? null,
          material_gaps: controlCapture.last_request?.inquiry.material_gaps.length ?? null,
          can_ask: controlCapture.last_request?.inquiry.can_ask ?? null,
          must_ask: controlCapture.last_request?.inquiry.must_ask ?? null,
        },
      })}`,
    );
    assert.equal(
      answerResult.ok,
      true,
      answerResult.ok ? "" : `${answerResult.reason}:${answerResult.detail ?? ""}`,
    );
    assert.equal(answerCapture.last_request?.inquiry.catalog.length, 0);
    assert.equal(answerCapture.last_request?.inquiry.material_gaps.length, 0);
    assert.equal(answerCapture.last_request?.inquiry.can_ask, false);
    assert.equal(answerCapture.last_request?.inquiry.must_ask, false);
    assert.equal(answerCapture.last_request?.special?.mode, "pending_answer");
    assert.ok(answerCapture.last_request?.special?.context);
    assert.equal(answerResult.flow, "pending_answer");
    assert.equal(
      controlResult.ok,
      true,
      controlResult.ok ? "" : `${controlResult.reason}:${controlResult.detail ?? ""}`,
    );
    assert.equal(controlCapture.last_request?.inquiry.catalog.length, 0);
    assert.equal(controlCapture.last_request?.inquiry.material_gaps.length, 0);
    assert.equal(controlCapture.last_request?.inquiry.can_ask, false);
    assert.equal(controlCapture.last_request?.inquiry.must_ask, false);
    assert.equal(controlCapture.last_request?.special?.mode, "pending_control");
    assert.ok(controlCapture.last_request?.special?.context);
    assert.equal(controlResult.flow, "pending_control");
  });

  await check("protection_classes_keep_original_judgment_without_invented_facts", async () => {
    const cases: Array<{
      label: string;
      statement: string;
      classification: string;
      protectionKind: string;
    }> = [
      {
        label: "gibberish",
        statement: "@@@@####!!!!",
        classification: "invalid_input",
        protectionKind: "invalid_unusable",
      },
      {
        label: "off_topic",
        statement: "The weather in Lisbon is mild this week.",
        classification: "off_topic",
        protectionKind: "invalid_off_topic",
      },
      {
        label: "vague",
        statement: "Maybe, it depends.",
        classification: "vague_answer",
        protectionKind: "valid_uncertain",
      },
      {
        label: "unknown",
        statement: fixture.UNKNOWN_WHOLE_QUESTION_ANSWER,
        classification: "unknown",
        protectionKind: "valid_unknown",
      },
      {
        label: "declined",
        statement: fixture.DECLINED_WHOLE_QUESTION_ANSWER,
        classification: "declined",
        protectionKind: "valid_declined",
      },
    ];
    for (const row of cases) {
      const turnId = `sess_e1_protect_${row.label}`;
      const session = appendOrdinaryAnswer({
        fixture,
        session: cloneJson(ordinaryPrep),
        statement: row.statement,
        sourceTurnId: turnId,
      });
      const beforeFacts = cloneJson(session.decision_context?.reality_facts ?? []);
      const capture: CallerCapture = {
        invoke_count: 0,
        last_input: null,
        last_request: null,
      };
      const result = await generateLightInterviewPrimaryTurn({
        session,
        understanding: requireUnderstanding(session),
        user_statement: row.statement,
        source_turn_id: turnId,
        locale: "en",
        init_only: false,
        now: fixture.DI21_SYNTH_NOW_R2,
        lunaCaller: createConstructedRequestCaller({
          capture,
          buildOutput: (request) =>
            fixture.syntheticLightSpecialOutput({
              request,
              statement: row.statement,
              locale: "en",
              classification: row.classification,
              protectionKind: row.protectionKind,
              changes: [],
              unresolvedAspects:
                row.classification === "vague_answer" ? ["constraint window unclear"] : [],
            }),
        }),
      });
      assert.equal(
        result.ok,
        true,
        `${row.label}:${result.ok ? "" : `${result.reason}:${result.detail ?? ""}`}`,
      );
      assert.equal(result.light_output?.answer?.classification, row.classification);
      assert.equal(result.light_output?.intake_protection?.kind, row.protectionKind);
      if (row.classification === "invalid_input" || row.classification === "off_topic") {
        assert.deepEqual(result.light_output?.answer?.changes ?? [], []);
        assert.equal(result.light_output?.next ?? null, null);
      }
      assert.deepEqual(session.decision_context?.reality_facts ?? [], beforeFacts);
      assert.equal(result.volunteered_evidence.length, 0);
    }
  });

  await check("legal_complete_ready_for_review_without_new_question", async () => {
    const sessionId = "sess_e1_complete_rich";
    try {
    const boot = await bootstrapD1Collection({
      fixture,
      sessionId,
      statement: fixture.MARCUS_RICH_FIRST,
      volunteeredOpening: true,
      claims: fixture.D1_RICH_LAST_GAP_CLAIMS,
    });
    let session = boot.session;
    let pending = boot.pending;
    let clockMs = boot.clockMs;
    let ordinarySends = boot.ordinarySends;
    let lastGapReached = false;
    for (let i = 0; i < 12; i += 1) {
      clockMs += 60_000;
      const nowIso = new Date(clockMs).toISOString();
      await fixture.setDi21DateClock(nowIso);
      session = refreshDecisionUnderstanding(session, { now: nowIso });
      const before = await inspectLightInterviewDeliveryReadiness({
        session,
        now: nowIso,
        persist_ok: true,
      });
      if (before.disposition === "ready_for_review") {
        throw new Error(
          `complete_ready_before_last_answer:${JSON.stringify({
            missing: before.missing,
            ordinary_sends: ordinarySends,
          })}`,
        );
      }
      const lastGap = lastGapCoveredByPending(
        fixture,
        before.missing,
        pending.fact_role_codes,
      );
      const role = pending.fact_role_codes[0] ?? "";
      const answer = fixture.d1SemanticAnswerForRole(role);
      const statement = answer.statement;
      const userTurnId = `${sessionId}_turn_${i}`;
      if (lastGap) {
        const e1Session = appendOrdinaryAnswer({
          fixture,
          session: cloneJson(session),
          statement,
          sourceTurnId: userTurnId,
          now: nowIso,
        });
        const e1Before = snapshotAuthority(e1Session);
        const e1Capture: CallerCapture = {
          invoke_count: 0,
          last_input: null,
          last_request: null,
        };
        const e1Result = await generateLightInterviewPrimaryTurn({
          session: e1Session,
          understanding: requireUnderstanding(e1Session),
          user_statement: statement,
          source_turn_id: userTurnId,
          locale: "en",
          init_only: false,
          now: nowIso,
          lunaCaller: createConstructedRequestCaller({
            capture: e1Capture,
            buildOutput: (request) => {
              const output = fixture.d1BuildOrdinarySyntheticTurn({
                request,
                statement,
                locale: "en",
                classification: "clear_answer",
                protectionKind: "valid_answer",
                authorizedNeedIds: pending.need_ids,
                authorizedRoleCodes: pending.fact_role_codes,
                changes: fixture.d1LocatedChangesForRole({
                  statement,
                  roleCode: role,
                  answer,
                }),
              });
              output.next = null;
              output.need_opinions = [];
              return output;
            },
          }),
        });
        assert.equal(
          e1Result.ok,
          true,
          e1Result.ok ? "" : `${e1Result.reason}:${e1Result.detail ?? ""}`,
        );
        assert.equal(e1Capture.invoke_count, 1);
        assert.equal(e1Result.light_output?.next ?? null, null);
        if (e1Result.ok) {
          assert.equal(e1Result.output.investigation_path.formal_question, null);
          assert.equal(e1Result.output.investigation_path.selected_need_id, null);
        }
        assert.deepEqual(snapshotAuthority(e1Session), e1Before);

        const written = await writeD1OrdinaryTurn({
          fixture,
          session,
          statement,
          sourceTurnId: userTurnId,
          now: nowIso,
          pending,
          forceNextNull: true,
        });
        const attached = await attachD1OrdinaryTurn({
          fixture,
          round: written.round,
          turnId: userTurnId,
          assistantTurnId: `${userTurnId}_asst`,
          now: nowIso,
        });
        const after = await inspectLightInterviewDeliveryReadiness({
          session: attached.session,
          now: nowIso,
          persist_ok: true,
          answered_source_turn_id: userTurnId,
        });
        const remainingBudget =
          attached.session.decision_understanding?.budget.remaining_hard_budget ?? 0;
        console.log(
          `E1_B2_COMPLETE ${JSON.stringify({
            disposition: after.disposition,
            missing: after.missing,
            remaining_hard_budget: remainingBudget,
            ordinary_sends: ordinarySends,
            e1_invoke_count: e1Capture.invoke_count,
            d1_call_count: written.round.call_count,
            attach_success: attached.attached,
            authorized_question: written.round.authorized_question,
            next: (written.round.light_output as { next?: unknown } | null)?.next ?? null,
            confirmation_event_count: confirmationEventCount(attached.session),
            last_answer_written:
              (attached.session.decision_context?.reality_facts ?? []).some(
                (row) => row.source_turn_id === userTurnId,
              ) ||
              (attached.session.decision_context?.constraints ?? []).some(
                (row) => row.source_turn_id === userTurnId,
              ),
          })}`,
        );
        assert.equal(
          after.disposition,
          "ready_for_review",
          `complete_disposition:${after.disposition}:${after.blocked_reason ?? ""}`,
        );
        assert.deepEqual(after.missing, []);
        assert.equal(attached.attached, false);
        assert.equal(written.round.authorized_question, null);
        assert.equal(
          (written.round.light_output as { next?: unknown } | null)?.next ?? null,
          null,
        );
        assert.equal(confirmationEventCount(attached.session), 0);
        assert.equal(
          (attached.session.decision_context?.reality_facts ?? []).some(
            (row) => row.source_turn_id === userTurnId,
          ) ||
            (attached.session.decision_context?.constraints ?? []).some(
              (row) => row.source_turn_id === userTurnId,
            ),
          true,
        );
        assert.ok(remainingBudget > 0, "complete_budget_already_exhausted");
        lastGapReached = true;
        break;
      }
      const written = await writeD1OrdinaryTurn({
        fixture,
        session,
        statement,
        sourceTurnId: userTurnId,
        now: nowIso,
        pending,
      });
      const attached = await attachD1OrdinaryTurn({
        fixture,
        round: written.round,
        turnId: userTurnId,
        assistantTurnId: `${userTurnId}_asst`,
        now: nowIso,
      });
      if (!attached.attached || !attached.pending) {
        throw new Error(
          `complete_prep_attach_failed:${JSON.stringify({
            turn: userTurnId,
            constructor_error: written.round.constructor_error,
            authorized_question: written.round.authorized_question,
            missing: before.missing,
          })}`,
        );
      }
      session = attached.session;
      pending = attached.pending;
      ordinarySends += 1;
    }
    if (!lastGapReached) {
      throw new Error("complete_last_gap_not_reached");
    }
    } finally {
      await fixture.setDi21DateClock(fixture.DI21_SYNTH_NOW);
    }
  });

  await check("budget_block_consumes_last_answer_without_false_complete", async () => {
    const sessionId = "sess_e1_budget_public";
    try {
    const boot = await bootstrapD1Collection({
      fixture,
      sessionId,
      statement: fixture.MARCUS_PUBLIC_FIRST,
      volunteeredOpening: false,
    });
    let session = boot.session;
    let pending = boot.pending;
    let clockMs = boot.clockMs;
    let ordinarySends = boot.ordinarySends;
    let lastWindow:
      | {
          session: POJUSessionState;
          pending: {
            plan_id: string;
            need_ids: string[];
            fact_role_codes: string[];
          };
          nowIso: string;
          inspect: Awaited<ReturnType<typeof inspectLightInterviewDeliveryReadiness>>;
        }
      | null = null;
    for (let i = 0; i < 16; i += 1) {
      clockMs += 60_000;
      const nowIso = new Date(clockMs).toISOString();
      await fixture.setDi21DateClock(nowIso);
      session = refreshDecisionUnderstanding(session, { now: nowIso });
      const before = await inspectLightInterviewDeliveryReadiness({
        session,
        now: nowIso,
        persist_ok: true,
      });
      if (before.disposition === "ready_for_review") {
        throw new Error(
          `budget_reached_complete_before_last_answer:${JSON.stringify({
            missing: before.missing,
            ordinary_sends: ordinarySends,
          })}`,
        );
      }
      const remainingBudget =
        session.decision_understanding?.budget.remaining_hard_budget ?? null;
      const lastAnswerWindow =
        Boolean(pending) &&
        before.missing.length > 0 &&
        before.can_accept_existing_answer === true &&
        before.can_send_another_ordinary_question === false &&
        before.disposition !== "ready_for_review";
      if (lastAnswerWindow) {
        lastWindow = { session, pending, nowIso, inspect: before };
        break;
      }
      const role = pending.fact_role_codes[0] ?? "";
      const answer = fixture.d1SemanticAnswerForRole(role);
      const userTurnId = `${sessionId}_turn_${i}`;
      const written = await writeD1OrdinaryTurn({
        fixture,
        session,
        statement: answer.statement,
        sourceTurnId: userTurnId,
        now: nowIso,
        pending,
      });
      const attached = await attachD1OrdinaryTurn({
        fixture,
        round: written.round,
        turnId: userTurnId,
        assistantTurnId: `${userTurnId}_asst`,
        now: nowIso,
      });
      if (!attached.attached || !attached.pending) {
        throw new Error(
          `budget_prep_stopped_before_window:${JSON.stringify({
            turn: userTurnId,
            disposition: before.disposition,
            blocked_reason: before.blocked_reason ?? null,
            remaining_hard_budget: remainingBudget,
            missing: before.missing,
            can_accept_existing_answer: before.can_accept_existing_answer,
            can_send_another_ordinary_question: before.can_send_another_ordinary_question,
            attach_success: attached.attached,
            authorized_question: written.round.authorized_question,
          })}`,
        );
      }
      session = attached.session;
      pending = attached.pending;
      ordinarySends += 1;
    }
    if (!lastWindow) {
      throw new Error(
        `budget_last_answer_window_not_reached:${JSON.stringify({
          ordinary_sends: ordinarySends,
          remaining_hard_budget:
            session.decision_understanding?.budget.remaining_hard_budget ?? null,
        })}`,
      );
    }
    const role = lastWindow.pending.fact_role_codes[0] ?? "";
    const answer = fixture.d1SemanticAnswerForRole(role);
    const statement = answer.statement;
    const userTurnId = `${sessionId}_last`;
    const e1Session = appendOrdinaryAnswer({
      fixture,
      session: cloneJson(lastWindow.session),
      statement,
      sourceTurnId: userTurnId,
      now: lastWindow.nowIso,
    });
    const e1Before = snapshotAuthority(e1Session);
    const e1Capture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const e1Result = await generateLightInterviewPrimaryTurn({
      session: e1Session,
      understanding: requireUnderstanding(e1Session),
      user_statement: statement,
      source_turn_id: userTurnId,
      locale: "en",
      init_only: false,
      now: lastWindow.nowIso,
      lunaCaller: createConstructedRequestCaller({
        capture: e1Capture,
        buildOutput: (request) =>
          fixture.d1BuildOrdinarySyntheticTurn({
            request,
            statement,
            locale: "en",
            classification: "clear_answer",
            protectionKind: "valid_answer",
            authorizedNeedIds: lastWindow!.pending.need_ids,
            authorizedRoleCodes: lastWindow!.pending.fact_role_codes,
            changes: fixture.d1LocatedChangesForRole({
              statement,
              roleCode: role,
              answer,
            }),
          }),
      }),
    });
    const windowBudget = lastWindow.session.decision_understanding?.budget;
    assert.ok(windowBudget);
    assert.equal(ordinarySends, 7);
    assert.equal(windowBudget!.core_round_hard_cap, 7);
    assert.equal(windowBudget!.hard_budget_limit, 15);
    assert.equal(windowBudget!.remaining_hard_budget, 8);
    assert.equal(windowBudget!.session_asked_count, 7);
    assert.equal(lastWindow.inspect.missing.length > 0, true);
    assert.equal(lastWindow.inspect.can_accept_existing_answer, true);
    assert.equal(lastWindow.inspect.can_send_another_ordinary_question, false);
    assert.notEqual(lastWindow.inspect.disposition, "ready_for_review");
    assert.equal(
      e1Result.ok,
      true,
      e1Result.ok ? "" : `${e1Result.reason}:${e1Result.detail ?? ""}`,
    );
    assert.equal(e1Capture.invoke_count, 1);
    assert.equal(e1Capture.last_request?.inquiry.can_ask, false);
    assert.equal(e1Capture.last_request?.inquiry.must_ask, false);
    assert.equal(e1Result.light_output?.next ?? null, null);
    if (e1Result.ok) {
      assert.equal(e1Result.output.investigation_path.formal_question, null);
      assert.equal(e1Result.output.investigation_path.selected_need_id, null);
    }
    assert.deepEqual(snapshotAuthority(e1Session), e1Before);

    const written = await writeD1OrdinaryTurn({
      fixture,
      session: lastWindow.session,
      statement,
      sourceTurnId: userTurnId,
      now: lastWindow.nowIso,
      pending: lastWindow.pending,
    });
    const attached = await attachD1OrdinaryTurn({
      fixture,
      round: written.round,
      turnId: userTurnId,
      assistantTurnId: `${userTurnId}_asst`,
      now: lastWindow.nowIso,
    });
    const after = await inspectLightInterviewDeliveryReadiness({
      session: attached.session,
      now: lastWindow.nowIso,
      persist_ok: true,
      answered_source_turn_id: userTurnId,
    });
    console.log(
      `E1_B2_BUDGET ${JSON.stringify({
        pre_disposition: lastWindow.inspect.disposition,
        pre_blocked_reason: lastWindow.inspect.blocked_reason ?? null,
        pre_missing: lastWindow.inspect.missing,
        pre_can_accept_existing_answer: lastWindow.inspect.can_accept_existing_answer,
        pre_can_send_another_ordinary_question:
          lastWindow.inspect.can_send_another_ordinary_question,
        remaining_hard_budget:
          lastWindow.session.decision_understanding?.budget.remaining_hard_budget ?? null,
        hard_budget_limit:
          lastWindow.session.decision_understanding?.budget.hard_budget_limit ?? null,
        core_round_hard_cap:
          lastWindow.session.decision_understanding?.budget.core_round_hard_cap ?? null,
        session_asked_count:
          lastWindow.session.decision_understanding?.budget.session_asked_count ?? null,
        complexity_band:
          lastWindow.session.decision_understanding?.budget.complexity_band ?? null,
        ordinary_sends: ordinarySends,
        e1_invoke_count: e1Capture.invoke_count,
        e1_can_ask: e1Capture.last_request?.inquiry.can_ask ?? null,
        d1_call_count: written.round.call_count,
        attach_success: attached.attached,
        authorized_question: written.round.authorized_question,
        post_disposition: after.disposition,
        post_blocked_reason: after.blocked_reason ?? null,
        post_missing: after.missing,
        confirmation_event_count: confirmationEventCount(attached.session),
        post_session_asked_count:
          attached.session.decision_understanding?.budget.session_asked_count ?? null,
        post_remaining_hard_budget:
          attached.session.decision_understanding?.budget.remaining_hard_budget ?? null,
        last_answer_written:
          (attached.session.decision_context?.reality_facts ?? []).some(
            (row) => row.source_turn_id === userTurnId,
          ) ||
          (attached.session.decision_context?.constraints ?? []).some(
            (row) => row.source_turn_id === userTurnId,
          ),
      })}`,
    );
    assert.equal(after.disposition, "blocked");
    assert.equal(after.blocked_reason, "budget_exhausted");
    assert.equal(after.missing.length > 0, true);
    assert.notEqual(after.disposition, "ready_for_review");
    assert.equal(attached.attached, false);
    assert.equal(
      attached.session.decision_understanding?.budget.session_asked_count,
      7,
    );
    assert.equal(confirmationEventCount(attached.session), 0);
    assert.equal(
      (attached.session.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === userTurnId,
      ) ||
        (attached.session.decision_context?.constraints ?? []).some(
          (row) => row.source_turn_id === userTurnId,
        ),
      true,
    );
    } finally {
      await fixture.setDi21DateClock(fixture.DI21_SYNTH_NOW);
    }
  });

  await check("caller_throw_invalid_json_and_abort_fail_closed_without_retry", async () => {
    const session = await prepareOpeningSession({
      fixture,
      sessionId: "sess_e1_fail_closed",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sourceTurnId: "sess_e1_fail_closed_open",
    });
    let throwCount = 0;
    const thrown = await generateLightInterviewPrimaryTurn({
      session,
      understanding: requireUnderstanding(session),
      user_statement: fixture.MARCUS_PUBLIC_FIRST,
      source_turn_id: "sess_e1_fail_closed_open",
      locale: "en",
      init_only: true,
      now: fixture.DI21_SYNTH_NOW,
      lunaCaller: async () => {
        throwCount += 1;
        throw new Error("substitute_transport_failed");
      },
    });
    assert.equal(thrown.ok, false);
    if (!thrown.ok) assert.equal(thrown.reason, "luna_caller_failed");
    assert.equal(throwCount, 1);
    assert.equal(thrown.caller_invoke_count, 1);

    let jsonCount = 0;
    const illegal = await generateLightInterviewPrimaryTurn({
      session,
      understanding: requireUnderstanding(session),
      user_statement: fixture.MARCUS_PUBLIC_FIRST,
      source_turn_id: "sess_e1_fail_closed_open",
      locale: "en",
      init_only: true,
      now: fixture.DI21_SYNTH_NOW,
      lunaCaller: async () => {
        jsonCount += 1;
        return lunaOk("{not-json");
      },
    });
    assert.equal(illegal.ok, false);
    if (!illegal.ok) assert.equal(illegal.reason, "invalid_json");
    assert.equal(jsonCount, 1);

    const controller = new AbortController();
    controller.abort();
    let abortCount = 0;
    const aborted = await generateLightInterviewPrimaryTurn({
      session,
      understanding: requireUnderstanding(session),
      user_statement: fixture.MARCUS_PUBLIC_FIRST,
      source_turn_id: "sess_e1_fail_closed_open",
      locale: "en",
      init_only: true,
      now: fixture.DI21_SYNTH_NOW,
      signal: controller.signal,
      lunaCaller: async () => {
        abortCount += 1;
        return lunaOk("{}");
      },
    });
    assert.equal(aborted.ok, false);
    if (!aborted.ok) assert.equal(aborted.reason, "aborted");
    assert.equal(abortCount, 0);
    assert.equal(aborted.caller_invoke_count, 0);

    const mid = new AbortController();
    let midCount = 0;
    const midAbort = await generateLightInterviewPrimaryTurn({
      session,
      understanding: requireUnderstanding(session),
      user_statement: fixture.MARCUS_PUBLIC_FIRST,
      source_turn_id: "sess_e1_fail_closed_open",
      locale: "en",
      init_only: true,
      now: fixture.DI21_SYNTH_NOW,
      signal: mid.signal,
      lunaCaller: async ({ signal }) => {
        midCount += 1;
        mid.abort();
        const err = new Error("aborted");
        err.name = "AbortError";
        if (signal?.aborted) throw err;
        throw err;
      },
    });
    assert.equal(midAbort.ok, false);
    if (!midAbort.ok) assert.equal(midAbort.reason, "aborted");
    assert.equal(midCount, 1);
  });

  await check("two_session_concurrency_does_not_cross_contaminate", async () => {
    const leftStatement = fixture.MARCUS_PUBLIC_FIRST;
    const rightStatement = fixture.RELOCATION_PUBLIC_FIRST;
    const left = await prepareOpeningSession({
      fixture,
      sessionId: "sess_e1_conc_left",
      statement: leftStatement,
      locale: "en",
      sourceTurnId: "sess_e1_conc_left_open",
    });
    const right = await prepareOpeningSession({
      fixture,
      sessionId: "sess_e1_conc_right",
      statement: rightStatement,
      locale: "en",
      sourceTurnId: "sess_e1_conc_right_open",
    });
    const leftCapture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const rightCapture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const [leftResult, rightResult] = await Promise.all([
      generateLightInterviewPrimaryTurn({
        session: left,
        understanding: requireUnderstanding(left),
        user_statement: leftStatement,
        source_turn_id: "sess_e1_conc_left_open",
        locale: "en",
        init_only: true,
        now: fixture.DI21_SYNTH_NOW,
        lunaCaller: createConstructedRequestCaller({
          capture: leftCapture,
          buildOutput: (request) =>
            fixture.d1BuildOpeningSyntheticTurn({
              request,
              statement: leftStatement,
              locale: "en",
              volunteeredOpening: true,
            }),
        }),
      }),
      generateLightInterviewPrimaryTurn({
        session: right,
        understanding: requireUnderstanding(right),
        user_statement: rightStatement,
        source_turn_id: "sess_e1_conc_right_open",
        locale: "en",
        init_only: true,
        now: fixture.DI21_SYNTH_NOW,
        lunaCaller: createConstructedRequestCaller({
          capture: rightCapture,
          buildOutput: (request) =>
            fixture.d1BuildOpeningSyntheticTurn({
              request,
              statement: rightStatement,
              locale: "en",
              volunteeredOpening: false,
            }),
        }),
      }),
    ]);
    assert.equal(leftResult.ok, true, leftResult.ok ? "" : leftResult.reason);
    assert.equal(rightResult.ok, true, rightResult.ok ? "" : rightResult.reason);
    assert.equal(leftCapture.last_request?.current_message.text, leftStatement);
    assert.equal(rightCapture.last_request?.current_message.text, rightStatement);
    assert.equal(leftResult.binding?.session_id, "sess_e1_conc_left");
    assert.equal(rightResult.binding?.session_id, "sess_e1_conc_right");
    assert.equal(
      leftResult.volunteered_evidence.some((row) =>
        rightStatement.includes(row.source_quote),
      ),
      false,
    );
    assert.notEqual(
      leftCapture.last_input?.session_id,
      rightCapture.last_input?.session_id,
    );
  });

  await check("opening_and_ordinary_fixed_reduction_at_least_60", async () => {
    const sessionId = "sess_e1_volume";
    const openingTurn = `${sessionId}_open`;
    const openingSession = await prepareOpeningSession({
      fixture,
      sessionId,
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sourceTurnId: openingTurn,
    });
    const openingClones = fixture.cloneAndAssertSameSeed(openingSession);

    let legacyOpeningUser = "";
    let legacyOpeningInstructions = "";
    let legacyOpeningMessages: Array<{ role: string; content: string }> = [];
    let legacyOpeningCalls = 0;
    const legacyOpening = await generatePrimaryQaTurn({
      session: openingClones.left,
      understanding: requireUnderstanding(openingClones.left),
      plan: openingClones.left.adaptive_ask_plan ?? null,
      legal_candidate_ids: [],
      legal_candidates: [],
      locale: "en",
      init_only: true,
      user_statement: fixture.MARCUS_PUBLIC_FIRST,
      source_turn_id: openingTurn,
      testLunaCaller: async ({ messages }) => {
        legacyOpeningCalls += 1;
        legacyOpeningMessages = asMessageList(messages);
        legacyOpeningInstructions =
          legacyOpeningMessages.find((row) => row.role === "system")?.content ?? "";
        legacyOpeningUser =
          legacyOpeningMessages.find((row) => row.role === "user")?.content ?? "";
        return lunaOk("{}");
      },
    });
    void legacyOpening;
    const e1OpeningCapture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const e1Opening = await generateLightInterviewPrimaryTurn({
      session: openingClones.right,
      understanding: requireUnderstanding(openingClones.right),
      user_statement: fixture.MARCUS_PUBLIC_FIRST,
      source_turn_id: openingTurn,
      locale: "en",
      init_only: true,
      now: fixture.DI21_SYNTH_NOW,
      lunaCaller: createConstructedRequestCaller({
        capture: e1OpeningCapture,
        buildOutput: (request) =>
          fixture.d1BuildOpeningSyntheticTurn({
            request,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            locale: "en",
            volunteeredOpening: true,
          }),
      }),
    });
    assert.equal(e1Opening.ok, true, e1Opening.ok ? "" : e1Opening.reason);
    assert.ok(legacyOpeningUser);
    const legacyOpeningParsed = JSON.parse(legacyOpeningUser) as Record<string, unknown>;
    const openingLegacyMeasure = measureLogicalFixed({
      instructions: legacyOpeningInstructions,
      user: legacyOpeningParsed,
      history: fixture.legacyHistoryAndCurrent(legacyOpeningParsed).history,
      current_message: fixture.legacyHistoryAndCurrent(legacyOpeningParsed).current_message,
    });
    const openingE1Measure = measureLogicalFixed({
      instructions: e1Opening.instructions ?? "",
      user: e1OpeningCapture.last_request,
      history: e1Opening.request?.history ?? [],
      current_message: e1Opening.request?.current_message ?? null,
    });
    const openingReduction =
      openingLegacyMeasure.fixed_utf8 === 0
        ? 0
        : ((openingLegacyMeasure.fixed_utf8 - openingE1Measure.fixed_utf8) /
            openingLegacyMeasure.fixed_utf8) *
          100;
    const e1OpeningMessages = asMessageList(e1OpeningCapture.last_input?.messages);
    const openingLegacyBody = await fixture.buildMeasuredResponsesBody({
      messages: legacyOpeningMessages,
      sessionId,
    });
    const openingE1Body = await fixture.buildMeasuredResponsesBody({
      messages: e1OpeningMessages,
      sessionId,
    });
    const openingLegacyBodyUtf8 = utf8Bytes(JSON.stringify(openingLegacyBody));
    const openingE1BodyUtf8 = utf8Bytes(JSON.stringify(openingE1Body));

    const ordinaryReady = await collectOrdinaryReadySession({
      fixture,
      sessionId: `${sessionId}_ord`,
    });
    const ordinaryTurn = `${sessionId}_ordinary`;
    const ordinarySession = appendOrdinaryAnswer({
      fixture,
      session: ordinaryReady,
      statement: ordinaryAnswer.statement,
      sourceTurnId: ordinaryTurn,
    });
    const ordinaryClones = fixture.cloneAndAssertSameSeed(ordinarySession);
    let legacyOrdinaryUser = "";
    let legacyOrdinaryInstructions = "";
    let legacyOrdinaryMessages: Array<{ role: string; content: string }> = [];
    let legacyOrdinaryCalls = 0;
    await generatePrimaryQaTurn({
      session: ordinaryClones.left,
      understanding: requireUnderstanding(ordinaryClones.left),
      plan:
        ordinaryClones.left.adaptive_ask_plan ??
        ordinaryClones.left.decision_understanding?.next_question_plan ??
        null,
      legal_candidate_ids: [],
      legal_candidates: [],
      locale: "en",
      init_only: false,
      user_statement: ordinaryAnswer.statement,
      source_turn_id: ordinaryTurn,
      testLunaCaller: async ({ messages }) => {
        legacyOrdinaryCalls += 1;
        legacyOrdinaryMessages = asMessageList(messages);
        legacyOrdinaryInstructions =
          legacyOrdinaryMessages.find((row) => row.role === "system")?.content ?? "";
        legacyOrdinaryUser =
          legacyOrdinaryMessages.find((row) => row.role === "user")?.content ?? "";
        return lunaOk("{}");
      },
    });
    const e1OrdinaryCapture: CallerCapture = {
      invoke_count: 0,
      last_input: null,
      last_request: null,
    };
    const lastSent = ordinaryClones.right.decision_understanding?.last_sent_question;
    const e1Ordinary = await generateLightInterviewPrimaryTurn({
      session: ordinaryClones.right,
      understanding: requireUnderstanding(ordinaryClones.right),
      user_statement: ordinaryAnswer.statement,
      source_turn_id: ordinaryTurn,
      locale: "en",
      init_only: false,
      now: fixture.DI21_SYNTH_NOW_R2,
      lunaCaller: createConstructedRequestCaller({
        capture: e1OrdinaryCapture,
        buildOutput: (request) =>
          fixture.d1BuildOrdinarySyntheticTurn({
            request,
            statement: ordinaryAnswer.statement,
            locale: "en",
            classification: "clear_answer",
            protectionKind: "valid_answer",
            authorizedNeedIds: lastSent?.need_ids ?? [],
            authorizedRoleCodes: lastSent?.fact_role_codes ?? [],
            changes: fixture.d1LocatedChangesForRole({
              statement: ordinaryAnswer.statement,
              roleCode: ordinaryRole,
              answer: ordinaryAnswer,
            }),
          }),
      }),
    });
    assert.equal(e1Ordinary.ok, true, e1Ordinary.ok ? "" : e1Ordinary.reason);
    const legacyOrdinaryParsed = JSON.parse(legacyOrdinaryUser) as Record<string, unknown>;
    const ordinaryLegacyMeasure = measureLogicalFixed({
      instructions: legacyOrdinaryInstructions,
      user: legacyOrdinaryParsed,
      history: fixture.legacyHistoryAndCurrent(legacyOrdinaryParsed).history,
      current_message: fixture.legacyHistoryAndCurrent(legacyOrdinaryParsed)
        .current_message,
    });
    const ordinaryE1Measure = measureLogicalFixed({
      instructions: e1Ordinary.instructions ?? "",
      user: e1OrdinaryCapture.last_request,
      history: e1Ordinary.request?.history ?? [],
      current_message: e1Ordinary.request?.current_message ?? null,
    });
    const ordinaryReduction =
      ordinaryLegacyMeasure.fixed_utf8 === 0
        ? 0
        : ((ordinaryLegacyMeasure.fixed_utf8 - ordinaryE1Measure.fixed_utf8) /
            ordinaryLegacyMeasure.fixed_utf8) *
          100;
    const e1OrdinaryMessages = asMessageList(e1OrdinaryCapture.last_input?.messages);
    const ordinarySessionId = ordinaryClones.left.session_id;
    const ordinaryLegacyBody = await fixture.buildMeasuredResponsesBody({
      messages: legacyOrdinaryMessages,
      sessionId: ordinarySessionId,
    });
    const ordinaryE1Body = await fixture.buildMeasuredResponsesBody({
      messages: e1OrdinaryMessages,
      sessionId: ordinarySessionId,
    });
    const ordinaryLegacyBodyUtf8 = utf8Bytes(JSON.stringify(ordinaryLegacyBody));
    const ordinaryE1BodyUtf8 = utf8Bytes(JSON.stringify(ordinaryE1Body));
    const legacyOrdinaryHistory = fixture.legacyHistoryAndCurrent(legacyOrdinaryParsed)
      .history;
    const e1OrdinaryHistory = e1Ordinary.request?.history ?? [];
    if (!Array.isArray(legacyOrdinaryHistory)) {
      throw new Error("legacy_ordinary_history_not_array");
    }
    assert.equal(
      e1OrdinaryHistory.length,
      legacyOrdinaryHistory.length,
      `ordinary_history_length:${e1OrdinaryHistory.length}:${legacyOrdinaryHistory.length}`,
    );
    for (let i = 0; i < e1OrdinaryHistory.length; i += 1) {
      const left = historyComparable(legacyOrdinaryHistory[i], i);
      const right = historyComparable(e1OrdinaryHistory[i], i);
      assert.equal(right.role, left.role, `ordinary_history_role:${i}`);
      assert.equal(right.text, left.text, `ordinary_history_text:${i}`);
      assert.equal(right.turn_id, left.turn_id, `ordinary_history_turn_id:${i}`);
      assert.equal(right.source, left.source, `ordinary_history_source:${i}`);
    }
    const legacyOrdinaryCurrent = currentMessageComparable(
      fixture.legacyHistoryAndCurrent(legacyOrdinaryParsed).current_message,
    );
    const e1OrdinaryCurrent = currentMessageComparable(
      e1Ordinary.request?.current_message ?? null,
    );
    assert.equal(e1OrdinaryCurrent.id, legacyOrdinaryCurrent.id);
    assert.equal(e1OrdinaryCurrent.text, legacyOrdinaryCurrent.text);
    assert.equal(e1OrdinaryCurrent.text, ordinaryAnswer.statement);

    const detail = {
      opening_fixed_reduction_percent: Number(openingReduction.toFixed(2)),
      ordinary_fixed_reduction_percent: Number(ordinaryReduction.toFixed(2)),
      opening_legacy_fixed_utf8: openingLegacyMeasure.fixed_utf8,
      opening_e1_fixed_utf8: openingE1Measure.fixed_utf8,
      ordinary_legacy_fixed_utf8: ordinaryLegacyMeasure.fixed_utf8,
      ordinary_e1_fixed_utf8: ordinaryE1Measure.fixed_utf8,
      opening_legacy_request_body_utf8: openingLegacyBodyUtf8,
      opening_e1_request_body_utf8: openingE1BodyUtf8,
      opening_request_body_utf8_delta: openingLegacyBodyUtf8 - openingE1BodyUtf8,
      ordinary_legacy_request_body_utf8: ordinaryLegacyBodyUtf8,
      ordinary_e1_request_body_utf8: ordinaryE1BodyUtf8,
      ordinary_request_body_utf8_delta: ordinaryLegacyBodyUtf8 - ordinaryE1BodyUtf8,
      opening_legacy_call_count: legacyOpeningCalls,
      opening_e1_call_count: e1OpeningCapture.invoke_count,
      ordinary_legacy_call_count: legacyOrdinaryCalls,
      ordinary_e1_call_count: e1OrdinaryCapture.invoke_count,
      ordinary_history_count: e1OrdinaryHistory.length,
      ordinary_history_equivalent: true,
      ordinary_current_message_equal: true,
      catalog_has_role_mapping: catalogHasRoleMapping(e1OpeningCapture.last_request!),
      actual_provider_call_count: 0,
      d1_gate_percent: 60,
    };
    volumeRows.push(detail);
    console.log(`E1_VOLUME ${JSON.stringify(detail)}`);
    console.log(
      `E1_B3_RESPONSES_BODY ${JSON.stringify({
        opening: {
          legacy_messages: legacyOpeningMessages.length,
          e1_messages: e1OpeningMessages.length,
          legacy_request_body_utf8: openingLegacyBodyUtf8,
          e1_request_body_utf8: openingE1BodyUtf8,
          delta: openingLegacyBodyUtf8 - openingE1BodyUtf8,
          legacy_calls: legacyOpeningCalls,
          e1_calls: e1OpeningCapture.invoke_count,
        },
        ordinary: {
          legacy_messages: legacyOrdinaryMessages.length,
          e1_messages: e1OrdinaryMessages.length,
          legacy_request_body_utf8: ordinaryLegacyBodyUtf8,
          e1_request_body_utf8: ordinaryE1BodyUtf8,
          delta: ordinaryLegacyBodyUtf8 - ordinaryE1BodyUtf8,
          legacy_calls: legacyOrdinaryCalls,
          e1_calls: e1OrdinaryCapture.invoke_count,
          history_count: e1OrdinaryHistory.length,
          current_message: e1OrdinaryCurrent,
        },
      })}`,
    );
    assert.equal(legacyOpeningCalls, 1);
    assert.equal(legacyOrdinaryCalls, 1);
    assert.equal(e1OpeningCapture.invoke_count, 1);
    assert.equal(e1OrdinaryCapture.invoke_count, 1);
    assert.ok(legacyOpeningMessages.length > 0);
    assert.ok(e1OpeningMessages.length > 0);
    assert.ok(legacyOrdinaryMessages.length > 0);
    assert.ok(e1OrdinaryMessages.length > 0);
    assert.ok(openingLegacyBody && Object.keys(openingLegacyBody).length > 0);
    assert.ok(openingE1Body && Object.keys(openingE1Body).length > 0);
    assert.ok(ordinaryLegacyBody && Object.keys(ordinaryLegacyBody).length > 0);
    assert.ok(ordinaryE1Body && Object.keys(ordinaryE1Body).length > 0);
    assert.ok(openingLegacyBodyUtf8 > 0);
    assert.ok(openingE1BodyUtf8 > 0);
    assert.ok(ordinaryLegacyBodyUtf8 > 0);
    assert.ok(ordinaryE1BodyUtf8 > 0);
    assert.equal(detail.catalog_has_role_mapping, true);
    assert.ok(openingReduction >= 60, `opening_fixed_reduction:${openingReduction}`);
    assert.ok(ordinaryReduction >= 60, `ordinary_fixed_reduction:${ordinaryReduction}`);
  });

  await fixture.restoreDi21DateClock();
  console.log(
    `\nE1_SUMMARY ${JSON.stringify({
      passed,
      failed,
      volume: volumeRows,
    })}`,
  );
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
