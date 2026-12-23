/**
 * DI21 R3-E2-A / E2-B — ordinary collecting and first-round opening through
 * the real chat route.
 *
 *   tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-light-interview-chat-route-offline.ts
 *   tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-light-interview-chat-route-offline.ts --e2b-b1-red
 *
 * Path under test:
 *   submitAuthoritativeChatTurn
 *   → POST /api/poju/chat?stream=1
 *   → executeAuthoritativeChatTurn
 *   → handleUserMessage
 *   → bootstrapFreshSessionMainLoop (fresh) / runAdaptiveQuestionTurn
 *   → E1 generateLightInterviewPrimaryTurn
 *   → original writer / guard
 *   → CAS / SSE complete
 *
 * Existing E2-A checks still seed a legal sent question first.
 * E2-B first-round cases initialize a real empty authoritative session and
 * submit the first user message directly. They must not use
 * prepareLegalSentQuestion or captureLightSpecialOpening.
 * Synthetic JSON sits only at lunaCaller. No live OpenRouter.
 */

import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { POST as postChat } from "../app/api/poju/chat/route";
import {
  createMemorySessionAuthorityStore,
  runWithSessionAuthorityStore,
} from "../lib/poju/session-authority/store";
import {
  commitAuthoritativeSessionUpdate,
  initializeAuthoritativeSession,
  requireAuthoritativeSession,
} from "../lib/poju/session-authority/lifecycle";
import { runWithAuthoritativeChatTestHooks } from "../lib/poju/session-authority/chat-hooks";
import {
  AUTHORITATIVE_CHAT_STREAM_ROUTE,
  submitAuthoritativeChatTurn,
} from "../lib/poju/session-authority/chat-client";
import { ClientSessionAuthorityError } from "../lib/poju/session-authority/client";
import {
  createLightInterviewDeliveryPolicyHook,
  inspectLightInterviewDeliveryReadiness,
} from "../lib/poju/decision-intake/light-interview-delivery-readiness";
import { d1ProvesReadyNoQuestion } from "../lib/poju/decision-intake/fresh-session-bootstrap";
import { pivotChatCopy } from "../lib/poju/pivot-chat-copy";
import type { AdaptiveTurnTestHooks } from "../lib/poju/decision-intake/adaptive-turn";
import type { LightInterviewRequest } from "../lib/poju/decision-intake/light-interview";
import type { PrimaryQaLunaCaller } from "../lib/poju/decision-intake/primary-qa-model";
import type { POJUSessionState } from "../lib/poju/types";
import type { QaGptLunaJsonCallInput } from "../lib/poju/qa-gpt-luna/call-json";

const OFFLINE_BLOCK = "di21_light_interview_chat_route_offline_network_blocked";
const BASE_DEFAULT_BOOTSTRAP_PERSIST = `  const key = \`dc_seed:m1r:\${current.session_id}:\${input.source_turn_id}\`;
  try {
    const persisted = await persistDc(input.session, current, key);
    if (!persisted.committed && persisted.error !== "idempotent_skip") {
      return {
        session: input.session,
        outcome: "dc_persist_failed",
        answer_event: null,
        understanding: null,
        plan: null,
        authorized_question: null,
        persist_error: persisted.error ?? "persist_failed",
        bootstrapped: false,
        bootstrap_error: persisted.error ?? "persist_failed",
      };
    }
    current = {
      ...current,
      ...persisted.session,
      decision_context:
        persisted.session.decision_context ?? current.decision_context,
      decision_context_versions:
        persisted.session.decision_context_versions ??
        current.decision_context_versions,
      decision_context_idempotency_keys:
        persisted.session.decision_context_idempotency_keys ??
        current.decision_context_idempotency_keys,
      control_plane: persisted.session.control_plane ?? current.control_plane,
      // Keep bootstrap phase / blueprint / messages — C1 restores DC authority only.
      agent_v2: current.agent_v2,
      decision_blueprint: current.decision_blueprint,
      messages: current.messages,
      session_revision: persisted.session.session_revision,
      dc_write_revision: persisted.session.dc_write_revision,
    };
  } catch (e) {
    return {
      session: input.session,
      outcome: "dc_persist_threw",
      answer_event: null,
      understanding: null,
      plan: null,
      authorized_question: null,
      persist_error: errorText(e),
      bootstrapped: false,
      bootstrap_error: errorText(e),
    };
  }`;
const STAKES_NEED = "need:dc:DIR-DEF-STAKES";
const TIMING_NEED = "need:dc:DIR-TIMING-WINDOW";
const OUTCOME_NEED = "need:dc:DIR-DEF-OUTCOME";
const PAST_ATTEMPTS_NEED = "need:dc:DIR-PAST-ATTEMPTS";
const ILLEGAL_NEED = "need:dc:NOT-A-REAL-NEED";
const STAKES_ROLE = "stakes";
const TIMING_ROLE = "timing_window";
const STAKES_QUOTE = "losing my stable income if the startup fails";
const TIMING_QUOTE = "expires on March 15";

type Fixture = typeof import("./fixtures/di21-light-interview");

type CapturedRouteTurn = {
  request_url: string;
  request_body: Record<string, unknown> | null;
  sse_frames: Record<string, unknown>[];
  e1_calls: number;
  old_primary_calls: number;
  last_e1_request: LightInterviewRequest | null;
  last_old_user: Record<string, unknown> | null;
};

type PreparedSession = {
  session: POJUSessionState;
  revision: number;
  pending: {
    need_ids: string[];
    fact_role_codes: string[];
    question_text: string;
  };
};

let passed = 0;
let failed = 0;
let fixture: Fixture;
let allowedChatFetch = false;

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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseSseFrames(text: string): Record<string, unknown>[] {
  const frames: Record<string, unknown>[] = [];
  for (const block of text.split("\n\n")) {
    const dataLines = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());
    if (dataLines.length === 0) continue;
    try {
      const parsed = JSON.parse(dataLines.join("\n")) as unknown;
      if (isPlainObject(parsed)) frames.push(parsed);
    } catch {
      /* ignore malformed frame */
    }
  }
  return frames;
}

function factCount(session: POJUSessionState): number {
  return (
    (session.decision_context?.reality_facts ?? []).length +
    (session.decision_context?.constraints ?? []).length
  );
}

function budgetAsked(session: POJUSessionState): number {
  return session.decision_understanding?.budget.session_asked_count ?? 0;
}

function lastAssistant(session: POJUSessionState) {
  return [...(session.messages ?? [])]
    .reverse()
    .find((row) => row.role === "assistant" && !row.is_rejected);
}

function pendingFromSession(session: POJUSessionState): PreparedSession["pending"] {
  const last = session.decision_understanding?.last_sent_question;
  if (!last?.question_text) {
    throw new Error("missing_legally_sent_question");
  }
  return {
    need_ids: [...(last.need_ids ?? [])],
    fact_role_codes: [...(last.fact_role_codes ?? [])],
    question_text: last.question_text,
  };
}

function assertFreshSessionHasNoInterviewState(
  session: POJUSessionState,
  label: string,
): void {
  assert.equal(session.decision_context ?? null, null, `${label}: no DC`);
  assert.equal(
    session.decision_understanding ?? null,
    null,
    `${label}: no understanding or sent plan`,
  );
  assert.equal(
    session.decision_understanding?.last_sent_question ?? null,
    null,
    `${label}: no formal sent question`,
  );
  assert.equal(
    (session.decision_context?.reality_facts ?? []).length,
    0,
    `${label}: no collected facts`,
  );
  assert.equal(
    (session.decision_context?.constraints ?? []).length,
    0,
    `${label}: no collected constraints`,
  );
  assert.equal(
    (session.messages ?? []).filter((row) => row.role === "assistant").length,
    0,
    `${label}: no assistant formal question`,
  );
}

function lastSentIdentity(session: POJUSessionState) {
  const last = session.decision_understanding?.last_sent_question;
  if (!last?.plan_id || !last.question_text) {
    throw new Error("missing_legally_sent_question_identity");
  }
  return {
    plan_id: last.plan_id,
    question_text: last.question_text,
    need_ids: [...(last.need_ids ?? [])],
    dir_ids: [...(last.dir_ids ?? [])],
    ddr_ids: [...(last.ddr_ids ?? [])],
    fact_role_codes: [...(last.fact_role_codes ?? [])],
    turn_id: last.turn_id,
  };
}

function confirmationCount(session: POJUSessionState): number {
  return (session.confirmation_events ?? []).length;
}

function progressCollected(session: POJUSessionState): number {
  return session.decision_understanding?.readiness_progress?.collected_count ?? 0;
}

function createRejectingOldPrimaryCaller(
  capture: CapturedRouteTurn,
): PrimaryQaLunaCaller {
  return async () => {
    capture.old_primary_calls += 1;
    throw new Error("e2a_old_primary_must_not_run");
  };
}

function d1Hooks(
  lunaCaller: PrimaryQaLunaCaller,
  capture: CapturedRouteTurn,
): AdaptiveTurnTestHooks {
  return {
    lightInterviewPrimaryE1: { lunaCaller },
    primaryQaLunaCaller: createRejectingOldPrimaryCaller(capture),
    lightInterviewDeliveryPolicy: createLightInterviewDeliveryPolicyHook(),
    lightInterviewD1Candidate: fixture.createLightInterviewD1CandidateHook(),
  };
}

function createE1Caller(input: {
  capture: CapturedRouteTurn;
  buildOutput: (request: LightInterviewRequest, statement: string) => unknown;
  rawContent?: string;
  abort?: boolean;
  midAbort?: AbortController;
}): PrimaryQaLunaCaller {
  return async (call: QaGptLunaJsonCallInput) => {
    input.capture.e1_calls += 1;
    const userText = call.messages.find((row) => row.role === "user")?.content ?? "";
    const parsed = JSON.parse(userText) as LightInterviewRequest;
    input.capture.last_e1_request = parsed;
    if (input.midAbort) {
      input.midAbort.abort();
      if (!call.signal?.aborted) {
        throw new Error("e1_caller_abort_signal_not_propagated");
      }
      const err = new Error("aborted");
      err.name = "AbortError";
      throw err;
    }
    if (input.abort) {
      const err = new Error("aborted");
      err.name = "AbortError";
      throw err;
    }
    if (typeof input.rawContent === "string") {
      return {
        content: input.rawContent,
        model: "offline-e1-stub",
        tokens_used: 0,
        finish_reason: "stop" as const,
        provider: null,
      };
    }
    const statement = parsed.current_message?.text ?? "";
    return fixture.fakeLunaResult(input.buildOutput(parsed, statement));
  };
}

function createOldPrimaryCaller(capture: CapturedRouteTurn): PrimaryQaLunaCaller {
  return async (call: QaGptLunaJsonCallInput) => {
    capture.old_primary_calls += 1;
    const userText = call.messages.find((row) => row.role === "user")?.content ?? "";
    const parsed = JSON.parse(userText) as Record<string, unknown>;
    capture.last_old_user = parsed;
    const statement =
      typeof parsed.current_user_message === "string"
        ? parsed.current_user_message
        : String(
            isPlainObject(parsed.current_user_message)
              ? parsed.current_user_message.text ?? ""
              : "",
          );
    return fixture.fakeLunaResult(
      fixture.syntheticLegacyPrimaryOutput({
        initOnly: parsed.init_only === true,
        user: parsed,
        statement,
        locale: "en",
      }),
    );
  };
}

function installChatFetchProbe(capture: CapturedRouteTurn): () => void {
  const originalFetch = globalThis.fetch;
  allowedChatFetch = true;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/poju/chat")) {
      capture.request_url = url;
      if (typeof init?.body === "string") {
        try {
          const parsed = JSON.parse(init.body) as unknown;
          capture.request_body = isPlainObject(parsed) ? parsed : null;
        } catch {
          capture.request_body = null;
        }
      }
      const req = new Request(url.startsWith("http") ? url : `http://localhost${url}`, {
        method: init?.method ?? "POST",
        headers: init?.headers,
        body: init?.body,
        signal: init?.signal,
      });
      const res = await postChat(req);
      const clone = res.clone();
      capture.sse_frames = parseSseFrames(await clone.text());
      return res;
    }
    throw new Error(`${OFFLINE_BLOCK}:${url}`);
  };
  return () => {
    allowedChatFetch = false;
    globalThis.fetch = originalFetch;
  };
}

async function prepareLegalSentQuestion(label: string): Promise<PreparedSession> {
  const record = await initializeAuthoritativeSession({
    original_question: fixture.MARCUS_PUBLIC_FIRST,
    device_id: `dev_e2a_${label}`,
  });
  await fixture.setDi21DateClock(fixture.DI21_SYNTH_NOW);
  const openingTurn = `${record.session_id}_open`;
  const opening = await fixture.captureLightSpecialOpening({
    label: `${label}_open`,
    statement: fixture.MARCUS_PUBLIC_FIRST,
    locale: "en",
    sessionId: record.session_id,
    sourceTurnId: openingTurn,
    deliveryReadiness: true,
    injectOutput: ({ request, statement, locale }) =>
      fixture.d1BuildOpeningSyntheticTurn({
        request,
        statement,
        locale,
        volunteeredOpening: true,
      }),
  });
  if (opening.constructor_error || !opening.session || !opening.plan || !opening.authorized_question) {
    throw new Error(`${label}_opening_failed:${opening.constructor_error ?? "no_plan"}`);
  }
  const attached = await fixture.attachLightSpecialAuthorizedSend({
    round: opening,
    turnId: openingTurn,
    assistantTurnId: `${record.session_id}_asst_open`,
    locale: "en",
    now: fixture.DI21_SYNTH_NOW,
  });
  const session = {
    ...attached.session,
    session_id: record.session_id,
    session_revision: record.revision,
  };
  const pending = pendingFromSession(session);
  const seeded = await commitAuthoritativeSessionUpdate({
    sessionId: record.session_id,
    expectedRevision: record.revision,
    expectedGeneration: record.session_generation,
    snapshot: session,
    last_committed_turn_id: openingTurn,
  });
  return {
    session: { ...session, session_revision: seeded.revision },
    revision: seeded.revision,
    pending,
  };
}

function ordinaryAnswerForPending(
  pending: PreparedSession["pending"],
  statementOverride?: string,
): {
  statement: string;
  changes: Array<Record<string, unknown>>;
  role: string;
} {
  const role = pending.fact_role_codes[0] ?? "";
  if (!role) throw new Error("missing_authorized_role");
  const answer = fixture.d1SemanticAnswerForRole(role);
  const statement = statementOverride ?? answer.statement;
  return {
    statement,
    role,
    changes: fixture.d1LocatedChangesForRole({
      statement,
      roleCode: role,
      answer,
    }),
  };
}

async function prepareFreshAuthoritativeSession(
  label: string,
  originalQuestion = fixture.MARCUS_PUBLIC_FIRST,
): Promise<{
  record: Awaited<ReturnType<typeof initializeAuthoritativeSession>>;
  session: POJUSessionState;
  revision: number;
}> {
  const record = await initializeAuthoritativeSession({
    original_question: originalQuestion,
    device_id: `dev_e2b_${label}`,
  });
  await fixture.setDi21DateClock(fixture.DI21_SYNTH_NOW);
  const session = {
    ...record.session_snapshot,
    session_id: record.session_id,
    session_revision: record.revision,
  };
  return { record, session, revision: record.revision };
}

async function submitFreshFirst(input: {
  session: POJUSessionState;
  revision: number;
  statement: string;
  clientTurnId: string;
  capture: CapturedRouteTurn;
  locale?: string;
  signal?: AbortSignal;
  expectedRevision?: number;
  appendMessage?: boolean;
}) {
  const alreadyPresent = (input.session.messages ?? []).some(
    (row) => row.role === "user" && row.client_id === input.clientTurnId,
  );
  const withUser: POJUSessionState = {
    ...input.session,
    session_revision: input.expectedRevision ?? input.revision,
    messages:
      input.appendMessage === false || alreadyPresent
        ? [...(input.session.messages ?? [])]
        : [
            ...(input.session.messages ?? []),
            {
              role: "user",
              content: input.statement,
              timestamp: new Date().toISOString(),
              client_id: input.clientTurnId,
            },
          ],
  };
  return submitAuthoritativeChatTurn({
    session: withUser,
    user_message: input.statement,
    client_turn_id: input.clientTurnId,
    expected_revision: input.expectedRevision ?? input.revision,
    locale: input.locale ?? "en",
    signal: input.signal,
  });
}

async function submitOrdinary(input: {
  prepared: PreparedSession;
  statement: string;
  clientTurnId: string;
  expectedRevision?: number;
  signal?: AbortSignal;
  capture: CapturedRouteTurn;
  appendMessage?: boolean;
}) {
  const alreadyPresent = (input.prepared.session.messages ?? []).some(
    (row) => row.role === "user" && row.client_id === input.clientTurnId,
  );
  const withUser: POJUSessionState = {
    ...input.prepared.session,
    session_revision: input.expectedRevision ?? input.prepared.revision,
    messages:
      input.appendMessage === false || alreadyPresent
        ? [...(input.prepared.session.messages ?? [])]
        : [
            ...(input.prepared.session.messages ?? []),
            {
              role: "user",
              content: input.statement,
              timestamp: new Date().toISOString(),
              client_id: input.clientTurnId,
            },
          ],
  };
  return submitAuthoritativeChatTurn({
    session: withUser,
    user_message: input.statement,
    client_turn_id: input.clientTurnId,
    expected_revision: input.expectedRevision ?? input.prepared.revision,
    locale: "en",
    signal: input.signal,
  });
}

async function withIsolatedRoute<T>(
  hooks: AdaptiveTurnTestHooks,
  capture: CapturedRouteTurn,
  fn: () => Promise<T>,
): Promise<T> {
  const restoreFetch = installChatFetchProbe(capture);
  try {
    return await runWithSessionAuthorityStore(createMemorySessionAuthorityStore(), () =>
      runWithAuthoritativeChatTestHooks(hooks, fn),
    );
  } finally {
    restoreFetch();
  }
}

function emptyCapture(): CapturedRouteTurn {
  return {
    request_url: "",
    request_body: null,
    sse_frames: [],
    e1_calls: 0,
    old_primary_calls: 0,
    last_e1_request: null,
    last_old_user: null,
  };
}

function assertRealRoute(capture: CapturedRouteTurn): Record<string, unknown> {
  assert.equal(capture.request_url.includes(AUTHORITATIVE_CHAT_STREAM_ROUTE), true);
  assert.equal(capture.request_url.includes("stream=1"), true);
  assert.ok(capture.request_body, "actual chat request body must be captured");
  const complete = capture.sse_frames.find((row) => row.type === "complete");
  assert.ok(complete, "SSE complete frame required");
  return complete;
}

function assertPfaSafeSkip(input: {
  capture: CapturedRouteTurn;
  sourceTurnId: string;
  session: POJUSessionState;
}): void {
  const completeIndex = input.capture.sse_frames.findIndex(
    (row) => row.type === "complete",
  );
  assert.ok(completeIndex >= 0, "PFA skip check requires SSE complete");
  const afterComplete = input.capture.sse_frames.slice(completeIndex + 1);
  const pfa = afterComplete.filter((row) =>
    String(row.type ?? "").startsWith("personal_analysis_"),
  );
  assert.deepEqual(
    pfa.map((row) => row.type),
    ["personal_analysis_pending", "personal_analysis_none"],
  );
  assert.equal(
    input.capture.sse_frames.some((row) => row.type === "personal_analysis_completed"),
    false,
  );
  assert.equal(
    input.capture.sse_frames.some((row) => row.type === "personal_analysis_failed"),
    false,
  );
  const pending = pfa[0]!;
  const none = pfa[1]!;
  const assistantId = lastAssistant(input.session)?.client_id ?? null;
  assert.ok(assistantId, "committed assistant message id required for PFA identity");
  assert.equal(pending.source_turn_id, input.sourceTurnId);
  assert.equal(none.source_turn_id, input.sourceTurnId);
  assert.equal(typeof pending.attempt_id, "string");
  assert.ok(String(pending.attempt_id).length > 0);
  assert.equal(none.attempt_id, pending.attempt_id);
  assert.equal(pending.assistant_message_id, assistantId);
  assert.equal(none.assistant_message_id, assistantId);
  assert.equal(pending.status, "pending");
  assert.equal(none.status, "unavailable");
  assert.equal(none.reason, "no_usable_local_chart");
  assert.equal(isPlainObject(none.artifact) ? none.artifact.status : null, "unavailable");
  assert.equal(
    isPlainObject(none.artifact) ? none.artifact.reason : null,
    "no_usable_local_chart",
  );
  assert.equal(
    isPlainObject(none.artifact) ? none.artifact.plain_analysis : null,
    "",
  );
  assert.equal(
    isPlainObject(none.artifact) ? none.artifact.basis_text : null,
    "",
  );
}

function openingE1Caller(input: {
  capture: CapturedRouteTurn;
  volunteeredOpening?: boolean;
  claims?: ReadonlyArray<{
    role: string;
    quote: string;
    kind?: "reality_fact" | "constraint";
  }>;
  locale?: string;
  selectedNeedId?: string | null;
  questionOverride?: string | null;
  estimatedRoles?: readonly string[];
  opening?: {
    disposition: "usable" | "off_topic" | "unusable";
    evidence_summary: string;
  };
  rawContent?: string;
  abort?: boolean;
  midAbort?: AbortController;
}): PrimaryQaLunaCaller {
  return createE1Caller({
    capture: input.capture,
    rawContent: input.rawContent,
    abort: input.abort,
    midAbort: input.midAbort,
    buildOutput: (request, statement) => {
      if (input.opening && input.opening.disposition !== "usable") {
        return fixture.syntheticLightSpecialOutput({
          request,
          statement,
          locale: input.locale ?? "en",
          opening: input.opening,
          askMode: "no_ask",
        });
      }
      const output = fixture.d1BuildOpeningSyntheticTurn({
        request,
        statement,
        locale: input.locale ?? "en",
        volunteeredOpening: input.volunteeredOpening,
        claims: input.claims,
        questionOverride: input.questionOverride,
      });
      if (input.estimatedRoles && Array.isArray(output.volunteered_evidence)) {
        output.volunteered_evidence = (
          output.volunteered_evidence as Array<Record<string, unknown>>
        ).map((row) =>
          input.estimatedRoles?.includes(String(row.role_code ?? ""))
            ? { ...row, certainty: "estimated" }
            : row,
        );
      }
      if (input.selectedNeedId) {
        const copy = fixture.d1QuestionCopyForNeed(input.selectedNeedId);
        const next =
          output.next && typeof output.next === "object"
            ? (output.next as Record<string, unknown>)
            : {
                need_id: input.selectedNeedId,
                question: input.questionOverride?.trim() || copy.question,
                reason: "synthetic selected need remains material",
              };
        next.need_id = input.selectedNeedId;
        next.question = input.questionOverride?.trim() || copy.question;
        next.reason =
          typeof next.reason === "string" && next.reason.trim()
            ? next.reason
            : "synthetic selected need remains material";
        delete next.selected_need_id;
        delete next.preferred_need_id;
        output.next = next;
        output.suggestions = copy.suggestions;
        output.need_opinions = [
          {
            need_id: input.selectedNeedId,
            status: "relevant_now",
            rationale: "synthetic selected need remains material",
          },
        ];
        assert.equal(
          isPlainObject(output.next) ? output.next.need_id : null,
          input.selectedNeedId,
          "caller must send the rewritten next.need_id",
        );
      }
      return output;
    },
  });
}

function presentFactRoles(session: POJUSessionState): Set<string> {
  const roles = new Set<string>();
  for (const fact of session.decision_context?.reality_facts ?? []) {
    for (const role of fact.fact_roles ?? []) roles.add(role);
  }
  for (const constraint of session.decision_context?.constraints ?? []) {
    if (constraint.category) roles.add("hard_constraint");
  }
  return roles;
}

function assertOpeningVolunteeredBindings(input: {
  session: POJUSessionState;
  sourceTurnId: string;
  statement: string;
  minCount: number;
}): Array<{
  role_code: string;
  source_quote: string;
  source_start: number;
  source_end: number;
}> {
  const asr = (input.session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === input.sourceTurnId,
  );
  assert.ok(asr, "opening ASR must exist");
  assert.equal(asr?.raw_user_statement, input.statement);
  assert.equal(asr?.turn_kind, "opening");
  const bindings = [...(asr?.volunteered_bindings ?? [])];
  assert.ok(
    bindings.length >= input.minCount,
    `opening must record at least ${input.minCount} volunteered bindings`,
  );
  const seen = new Set<string>();
  for (const binding of bindings) {
    assert.equal(typeof binding.source_quote, "string");
    assert.ok(binding.source_quote.length > 0);
    assert.equal(input.statement.includes(binding.source_quote), true);
    assert.equal(
      input.statement.slice(binding.source_start, binding.source_end),
      binding.source_quote,
    );
    const key = `${binding.role_code}:${binding.source_start}:${binding.source_end}`;
    assert.equal(seen.has(key), false, "volunteered offsets must stay independent");
    seen.add(key);
  }
  return bindings.map((row) => ({
    role_code: row.role_code,
    source_quote: row.source_quote,
    source_start: row.source_start,
    source_end: row.source_end,
  }));
}

function assertFormalOpeningAsk(input: {
  session: POJUSessionState;
  capture: CapturedRouteTurn;
  sourceTurnId: string;
  beforeRevision: number;
  resultRevision: number;
}): {
  question_text: string;
  need_ids: string[];
  fact_role_codes: string[];
} {
  const complete = assertRealRoute(input.capture);
  assertPfaSafeSkip({
    capture: input.capture,
    sourceTurnId: input.sourceTurnId,
    session: input.session,
  });
  assert.equal(input.capture.old_primary_calls, 0);
  assert.ok(input.capture.last_e1_request);
  assert.equal(input.capture.last_e1_request?.init_only, true);
  const assistant = lastAssistant(input.session);
  assert.ok(assistant?.content, "opening must return a real assistant message");
  const next = input.session.decision_understanding?.last_sent_question;
  assert.ok(next?.question_text, "opening must send a formal question");
  assert.ok(next?.plan_id, "formal question must carry a real plan identity");
  assert.ok((next?.need_ids ?? []).length > 0, "formal question must bind a need");
  assert.equal((assistant?.options ?? []).length, 3);
  assert.ok(input.resultRevision > input.beforeRevision);
  assert.equal(complete.session_revision, input.resultRevision);
  assert.ok(input.session.decision_context, "successful opening must persist DC");
  return {
    question_text: next!.question_text,
    need_ids: [...(next!.need_ids ?? [])],
    fact_role_codes: [...(next!.fact_role_codes ?? [])],
  };
}

function outerRejectReason(session: POJUSessionState): string {
  const assistant = lastAssistant(session);
  return [
    assistant?.meta?.m1_ask_error,
    assistant?.meta?.m1_outcome,
    assistant?.meta?.m1_persist_error,
    assistant?.content,
  ]
    .filter((row) => typeof row === "string" && row.trim())
    .join("|");
}

function assertExactPersistFailure(input: {
  session: POJUSessionState;
  capture: CapturedRouteTurn;
  label: string;
}): void {
  assert.equal(input.capture.e1_calls, 1);
  assert.equal(input.capture.old_primary_calls, 0);
  assertNoBusinessSeed(input.session, input.label);
  const assistant = lastAssistant(input.session);
  assert.equal(assistant?.meta?.m1_fail_closed, true);
  assert.equal(assistant?.meta?.m1_outcome, "persist_failed");
  assert.equal(assistant?.content, pivotChatCopy("en").persist_failed);
}

function assertNoBusinessSeed(session: POJUSessionState, label: string): void {
  assert.equal(session.decision_context ?? null, null, `${label}: no DC`);
  assert.equal(
    session.decision_understanding?.last_sent_question ?? null,
    null,
    `${label}: no formal sent question`,
  );
  assert.equal(
    (session.decision_context?.reality_facts ?? []).length,
    0,
    `${label}: no collected facts`,
  );
  assert.equal(
    (session.decision_context?.constraints ?? []).length,
    0,
    `${label}: no collected constraints`,
  );
  assert.equal(budgetAsked(session), 0, `${label}: no question budget consume`);
}

async function main() {
  const b1RedOnly =
    process.argv.includes("--e2b-b1-red") ||
    process.env.DI21_E2B_B1_RED === "1";
  console.log(
    b1RedOnly
      ? "DI21 R3-E2-B B1 first-round red offline"
      : "DI21 R3-E2-A/B chat-route offline",
  );
  if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
    process.env.POJU_AUTHORITY_SIGNING_SECRET = "di21-e2a-chat-route-test-secret";
  }
  fixture = await import("./fixtures/di21-light-interview");

  if (!b1RedOnly) {
  await check("normal_answer_e1_once_writes_next_ask_and_three_suggestions", async () => {
    const capture = emptyCapture();
    await withIsolatedRoute(
      d1Hooks(
        createE1Caller({
          capture,
          buildOutput: (request, statement) => {
            const pendingNeed = request.last_question?.need_ids ?? [];
            const pendingRole = request.last_question?.role_codes ?? [];
            const answer = ordinaryAnswerForPending(
              {
                need_ids: pendingNeed,
                fact_role_codes: pendingRole,
                question_text: request.last_question?.text ?? "",
              },
              statement,
            );
            return fixture.d1BuildOrdinarySyntheticTurn({
              request,
              statement,
              locale: "en",
              classification: "clear_answer",
              protectionKind: "valid_answer",
              changes: answer.changes,
              authorizedNeedIds: pendingNeed,
              authorizedRoleCodes: pendingRole,
            });
          },
        }),
        capture,
      ),
      capture,
      async () => {
        const prepared = await prepareLegalSentQuestion("normal");
        const answer = ordinaryAnswerForPending(prepared.pending);
        const beforeFacts = factCount(prepared.session);
        const beforeAsked = budgetAsked(prepared.session);
        const beforeRevision = prepared.revision;
        const result = await submitOrdinary({
          prepared,
          statement: answer.statement,
          clientTurnId: "e2a_normal_turn",
          capture,
        });
        const complete = assertRealRoute(capture);
        assertPfaSafeSkip({
          capture,
          sourceTurnId: "e2a_normal_turn",
          session: result.session,
        });
        assert.equal(result.ok, true);
        assert.equal(result.turn_idempotent, false);
        assert.equal(capture.e1_calls, 1);
        assert.equal(capture.old_primary_calls, 0);
        assert.ok(capture.last_e1_request);
        assert.equal(capture.last_e1_request?.init_only, false);
        assert.ok(Array.isArray(capture.last_e1_request?.inquiry.catalog));
        assert.equal(
          capture.last_e1_request?.current_message.text,
          answer.statement,
        );
        const server = await requireAuthoritativeSession(prepared.session.session_id);
        assert.equal(server.revision, result.session_revision);
        assert.ok(result.session_revision > beforeRevision);
        assert.equal(complete.session_revision, result.session_revision);
        const asr = (result.session.intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === "e2a_normal_turn",
        );
        assert.ok(asr, "ASR must record the ordinary answer");
        assert.equal(asr?.interpretation?.classification, "clear_answer");
        assert.ok(factCount(result.session) > beforeFacts, "DC must gain the answered fact");
        const next = result.session.decision_understanding?.last_sent_question;
        assert.ok(next?.question_text, "next authorized question must be sent");
        assert.notEqual(next?.question_text, prepared.pending.question_text);
        assert.ok(budgetAsked(result.session) > beforeAsked);
        const assistant = lastAssistant(result.session);
        assert.equal((assistant?.options ?? []).length, 3);
        console.log(
          `E2A_NORMAL ${JSON.stringify({
            request_url: capture.request_url,
            revision_before: beforeRevision,
            revision_after: result.session_revision,
            asked_before: beforeAsked,
            asked_after: budgetAsked(result.session),
            e1_calls: capture.e1_calls,
            old_primary_calls: capture.old_primary_calls,
            asr: asr?.interpretation?.classification ?? null,
            next_need_ids: next?.need_ids ?? [],
            suggestions: assistant?.options ?? [],
            sse_types: capture.sse_frames.map((row) => row.type),
            pfa_pending: capture.sse_frames.find((row) => row.type === "personal_analysis_pending") ?? null,
            pfa_none: capture.sse_frames.find((row) => row.type === "personal_analysis_none") ?? null,
          })}`,
        );
      },
    );
  });

  await check("same_turn_volunteered_evidence_stays_independently_located", async () => {
    const capture = emptyCapture();
    await withIsolatedRoute(
      d1Hooks(
        createE1Caller({
          capture,
          buildOutput: (request, statement) => {
            const pendingNeed = request.last_question?.need_ids ?? [];
            const pendingRole = request.last_question?.role_codes ?? [];
            const authorizedBare = fixture.bareLightInterviewRole(pendingRole[0] ?? "");
            if (authorizedBare !== STAKES_ROLE) {
              throw new Error(`volunteered_precondition_expected_stakes:${authorizedBare}`);
            }
            const offsets = fixture.quoteOffsetsAgainstTrimmed(statement, TIMING_QUOTE);
            const answer = ordinaryAnswerForPending(
              {
                need_ids: pendingNeed,
                fact_role_codes: pendingRole,
                question_text: request.last_question?.text ?? "",
              },
              statement,
            );
            return fixture.d1BuildOrdinarySyntheticTurn({
              request,
              statement,
              locale: "en",
              classification: "clear_answer",
              protectionKind: "valid_answer",
              changes: answer.changes,
              authorizedNeedIds: pendingNeed,
              authorizedRoleCodes: pendingRole,
              volunteeredEvidence: [
                {
                  need_id: TIMING_NEED,
                  role_code: TIMING_ROLE,
                  kind: "reality_fact",
                  source_quote: TIMING_QUOTE,
                  source_start: offsets.source_start,
                  source_end: offsets.source_end,
                  certainty: "explicit",
                },
              ],
            });
          },
        }),
        capture,
      ),
      capture,
      async () => {
        const prepared = await prepareLegalSentQuestion("vol");
        const authorizedBare = fixture.bareLightInterviewRole(
          prepared.pending.fact_role_codes[0] ?? "",
        );
        assert.equal(authorizedBare, STAKES_ROLE);
        const answer = ordinaryAnswerForPending(prepared.pending);
        const statement = `${answer.statement} Separately, ${TIMING_QUOTE}.`;
        const timingOffsets = fixture.quoteOffsetsAgainstTrimmed(statement, TIMING_QUOTE);
        assert.equal(timingOffsets.source_start, 90);
        assert.equal(timingOffsets.source_end, 109);
        const result = await submitOrdinary({
          prepared,
          statement,
          clientTurnId: "e2a_vol_turn",
          capture,
        });
        assertRealRoute(capture);
        assertPfaSafeSkip({
          capture,
          sourceTurnId: "e2a_vol_turn",
          session: result.session,
        });
        assert.equal(capture.e1_calls, 1);
        assert.equal(capture.old_primary_calls, 0);
        const asr = (result.session.intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === "e2a_vol_turn",
        );
        assert.ok(asr);
        assert.equal(asr?.raw_user_statement, statement);
        assert.deepEqual(
          (asr?.authorized_role_codes ?? []).map((code) =>
            fixture.bareLightInterviewRole(code),
          ),
          [STAKES_ROLE],
        );
        assert.deepEqual(asr?.authorized_need_ids ?? [], [STAKES_NEED]);
        assert.equal(
          (asr?.authorized_role_codes ?? []).some((code) => code.includes(TIMING_ROLE)),
          false,
          "formal authorization must remain stakes only",
        );
        assert.equal((asr?.volunteered_bindings ?? []).length, 1);
        const binding = asr?.volunteered_bindings?.[0];
        assert.equal(binding?.origin, "ordinary_volunteered");
        assert.equal(binding?.source_turn_id, "e2a_vol_turn");
        assert.equal(binding?.source_quote, TIMING_QUOTE);
        assert.equal(binding?.source_start, 90);
        assert.equal(binding?.source_end, 109);
        assert.equal(fixture.bareLightInterviewRole(binding?.role_code ?? ""), TIMING_ROLE);
        assert.equal(binding?.need_id, TIMING_NEED);
        const volunteeredFacts = (result.session.decision_context?.reality_facts ?? []).filter(
          (row) =>
            row.source_turn_id === "e2a_vol_turn" &&
            (row.fact_roles ?? []).some((code) => code.includes(TIMING_ROLE)),
        );
        assert.equal(volunteeredFacts.length, 1);
        assert.equal(volunteeredFacts[0]?.statement, TIMING_QUOTE);
        console.log(
          `E2A_VOLUNTEERED ${JSON.stringify({
            authorized_role_codes: asr?.authorized_role_codes ?? [],
            volunteered_bindings: asr?.volunteered_bindings ?? [],
            volunteered_fact_count: volunteeredFacts.length,
            timing_offsets: timingOffsets,
          })}`,
        );
      },
    );
  });

  await check("already_answered_gap_is_not_reasked_and_unrelated_need_is_not_selected", async () => {
    const capture = emptyCapture();
    await withIsolatedRoute(
      d1Hooks(
        createE1Caller({
          capture,
          buildOutput: (request, statement) => {
            const pendingNeed = request.last_question?.need_ids ?? [];
            const pendingRole = request.last_question?.role_codes ?? [];
            const answer = ordinaryAnswerForPending(
              {
                need_ids: pendingNeed,
                fact_role_codes: pendingRole,
                question_text: request.last_question?.text ?? "",
              },
              statement,
            );
            return fixture.d1BuildOrdinarySyntheticTurn({
              request,
              statement,
              locale: "en",
              classification: "clear_answer",
              protectionKind: "valid_answer",
              changes: answer.changes,
              authorizedNeedIds: pendingNeed,
              authorizedRoleCodes: pendingRole,
            });
          },
        }),
        capture,
      ),
      capture,
      async () => {
        const prepared = await prepareLegalSentQuestion("gap");
        const answer = ordinaryAnswerForPending(prepared.pending);
        const result = await submitOrdinary({
          prepared,
          statement: answer.statement,
          clientTurnId: "e2a_gap_turn",
          capture,
        });
        assertRealRoute(capture);
        assertPfaSafeSkip({
          capture,
          sourceTurnId: "e2a_gap_turn",
          session: result.session,
        });
        assert.equal(capture.e1_calls, 1);
        assert.equal(capture.old_primary_calls, 0);
        const answeredNeed = prepared.pending.need_ids[0] ?? "";
        const next = result.session.decision_understanding?.last_sent_question;
        const nextNeeds = next?.need_ids ?? [];
        assert.ok(next?.question_text, "gap branch must send a legal next question");
        assert.ok(nextNeeds[0], "gap branch must select a real next Need");
        assert.equal(nextNeeds.includes(answeredNeed), false);
        assert.notEqual(next?.question_text, prepared.pending.question_text);
        const selected = fixture.d1SelectNextNeedAfterTurn({
          request: capture.last_e1_request!,
          authorizedNeedIds: prepared.pending.need_ids,
          authorizedRoleCodes: prepared.pending.fact_role_codes,
          classification: "clear_answer",
          changes: answer.changes,
        }).selected_need_id;
        assert.ok(selected, "D1 selector must produce a legal next Need");
        assert.equal(nextNeeds[0], selected);
        assert.equal(
          (capture.last_e1_request?.inquiry.material_gaps ?? []).includes(nextNeeds[0]!),
          true,
        );
        console.log(
          `E2A_GAP ${JSON.stringify({
            answered_need: answeredNeed,
            next_need_ids: nextNeeds,
            next_question: next?.question_text ?? null,
            selected_need_id: selected,
            e1_calls: capture.e1_calls,
            old_primary_calls: capture.old_primary_calls,
            material_gaps: capture.last_e1_request?.inquiry.material_gaps ?? [],
          })}`,
        );
      },
    );
  });

  await check("invalid_input_keeps_original_protection", async () => {
    const capture = emptyCapture();
    await withIsolatedRoute(
      d1Hooks(
        createE1Caller({
          capture,
          buildOutput: (request, statement) =>
            fixture.syntheticLightSpecialOutput({
              request,
              statement,
              locale: "en",
              classification: "invalid_input",
              protectionKind: "invalid_unusable",
              changes: [],
            }),
        }),
        capture,
      ),
      capture,
      async () => {
        const prepared = await prepareLegalSentQuestion("invalid");
        const beforeFacts = factCount(prepared.session);
        const beforeAsked = budgetAsked(prepared.session);
        const beforeConfirmations = confirmationCount(prepared.session);
        const beforeProgress = progressCollected(prepared.session);
        const sentBefore = lastSentIdentity(prepared.session);
        assert.equal(prepared.session.intake_protection?.status ?? "active", "active");
        assert.equal(prepared.session.intake_protection?.invalid_streak ?? 0, 0);
        assert.equal(prepared.session.intake_protection?.lockout_count ?? 0, 0);
        const result = await submitOrdinary({
          prepared,
          statement: "asdf qwer zxcv 12345",
          clientTurnId: "e2a_invalid_turn",
          capture,
        });
        const complete = assertRealRoute(capture);
        assertPfaSafeSkip({
          capture,
          sourceTurnId: "e2a_invalid_turn",
          session: result.session,
        });
        assert.equal(capture.e1_calls, 1);
        assert.equal(capture.old_primary_calls, 0);
        assert.equal(complete.type, "complete");
        const asr = (result.session.intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === "e2a_invalid_turn",
        );
        assert.ok(asr, "ASR must keep the raw invalid turn");
        assert.equal(asr?.raw_user_statement, "asdf qwer zxcv 12345");
        assert.equal(asr?.source_turn_id, "e2a_invalid_turn");
        assert.equal(asr?.sent_question_id, sentBefore.plan_id);
        assert.equal(asr?.sent_question_text, sentBefore.question_text);
        assert.deepEqual(asr?.authorized_need_ids ?? [], sentBefore.need_ids);
        assert.deepEqual(asr?.authorized_dir_ids ?? [], sentBefore.dir_ids);
        assert.deepEqual(asr?.authorized_ddr_ids ?? [], sentBefore.ddr_ids);
        assert.deepEqual(asr?.authorized_role_codes ?? [], sentBefore.fact_role_codes);
        assert.equal(asr?.turn_kind, "ordinary_answer");
        assert.equal(asr?.interpretation, undefined);
        assert.equal(result.session.intake_protection?.status, "warned");
        assert.equal(result.session.intake_protection?.invalid_streak, 1);
        assert.equal(result.session.intake_protection?.last_kind, "invalid_unusable");
        assert.equal(
          result.session.intake_protection?.last_processed_turn_id,
          "e2a_invalid_turn",
        );
        assert.equal(result.session.intake_protection?.lockout_count ?? 0, 0);
        assert.deepEqual(lastSentIdentity(result.session), sentBefore);
        assert.equal(factCount(result.session), beforeFacts);
        assert.equal(budgetAsked(result.session), beforeAsked);
        assert.equal(confirmationCount(result.session), beforeConfirmations);
        assert.equal(progressCollected(result.session), beforeProgress);
        assert.notEqual(
          result.session.decision_understanding?.readiness.verdict,
          "ready_for_final_confirm",
        );
        const assistant = lastAssistant(result.session);
        assert.equal(assistant?.meta?.m1_outcome, "intake_warned");
        assert.equal(
          String(assistant?.content ?? "").includes(sentBefore.question_text),
          true,
        );
        console.log(
          `E2A_INVALID ${JSON.stringify({
            facts: factCount(result.session),
            asked: budgetAsked(result.session),
            last_question: result.session.decision_understanding?.last_sent_question?.question_text ?? null,
            protection: result.session.intake_protection ?? null,
            asr_raw: asr?.raw_user_statement ?? null,
            asr_has_interpretation: asr?.interpretation != null,
            m1_outcome: assistant?.meta?.m1_outcome ?? null,
            sse_complete: complete.type,
          })}`,
        );
      },
    );
  });

  await check("illegal_json_does_not_fallback_or_write_partial_evidence", async () => {
    const capture = emptyCapture();
    await withIsolatedRoute(
      d1Hooks(
        createE1Caller({
          capture,
          buildOutput: () => ({}),
          rawContent: "not-json",
        }),
        capture,
      ),
      capture,
      async () => {
        const prepared = await prepareLegalSentQuestion("json");
        const answer = ordinaryAnswerForPending(prepared.pending);
        const beforeFactLen = (prepared.session.decision_context?.reality_facts ?? []).length;
        const beforeConstraintLen = (prepared.session.decision_context?.constraints ?? []).length;
        const beforeAsked = budgetAsked(prepared.session);
        const sentBefore = lastSentIdentity(prepared.session);
        const result = await submitOrdinary({
          prepared,
          statement: answer.statement,
          clientTurnId: "e2a_json_turn",
          capture,
        });
        const complete = assertRealRoute(capture);
        assertPfaSafeSkip({
          capture,
          sourceTurnId: "e2a_json_turn",
          session: result.session,
        });
        assert.equal(result.ok, true);
        assert.equal(capture.e1_calls, 1);
        assert.equal(capture.old_primary_calls, 0);
        const assistant = lastAssistant(result.session);
        assert.equal(assistant?.meta?.m1_fail_closed, true);
        assert.equal(assistant?.meta?.m1_outcome, "answer_interpretation_invalid_schema");
        assert.equal((assistant?.options ?? []).length, 0);
        assert.deepEqual(lastSentIdentity(result.session), sentBefore);
        assert.equal(
          (result.session.decision_context?.reality_facts ?? []).length,
          beforeFactLen,
        );
        assert.equal(
          (result.session.decision_context?.constraints ?? []).length,
          beforeConstraintLen,
        );
        assert.equal(budgetAsked(result.session), beforeAsked);
        assert.equal(
          assistant?.content,
          pivotChatCopy("en").answer_interpretation_failed,
        );
        const asr = (result.session.intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === "e2a_json_turn",
        );
        assert.ok(asr, "illegal JSON must keep the raw answer record");
        assert.equal(asr?.raw_user_statement, answer.statement);
        assert.equal(asr?.interpretation, undefined);
        const server = await requireAuthoritativeSession(prepared.session.session_id);
        assert.equal(server.revision, result.session_revision);
        assert.ok(server.revision > prepared.revision);
        assert.equal(complete.session_revision, result.session_revision);
        assert.equal(server.last_committed_turn_id, "e2a_json_turn");
        console.log(
          `E2A_ILLEGAL_JSON ${JSON.stringify({
            e1_calls: capture.e1_calls,
            old_primary_calls: capture.old_primary_calls,
            server_revision: server.revision,
            last_committed_turn_id: server.last_committed_turn_id,
            m1_fail_closed: assistant?.meta?.m1_fail_closed ?? null,
            m1_outcome: assistant?.meta?.m1_outcome ?? null,
            fail_message: assistant?.content ?? null,
            asr_has_interpretation: asr?.interpretation != null,
            facts: (result.session.decision_context?.reality_facts ?? []).length,
            constraints: (result.session.decision_context?.constraints ?? []).length,
            asked: budgetAsked(result.session),
            sse_types: capture.sse_frames.map((row) => row.type),
          })}`,
        );
      },
    );
  });

  await check("cancel_does_not_fallback_or_write_partial_evidence", async () => {
    const capture = emptyCapture();
    const controller = new AbortController();
    await withIsolatedRoute(
      d1Hooks(
        createE1Caller({
          capture,
          abort: true,
          buildOutput: () => ({}),
        }),
        capture,
      ),
      capture,
      async () => {
        const prepared = await prepareLegalSentQuestion("cancel");
        const answer = ordinaryAnswerForPending(prepared.pending);
        controller.abort();
        let thrown: unknown = null;
        try {
          await submitOrdinary({
            prepared,
            statement: answer.statement,
            clientTurnId: "e2a_cancel_turn",
            capture,
            signal: controller.signal,
          });
        } catch (err) {
          thrown = err;
        }
        assert.equal(capture.e1_calls, 0);
        assert.equal(capture.old_primary_calls, 0);
        assert.ok(thrown instanceof Error);
        assert.equal(
          thrown.name === "AbortError" || /abort/i.test(thrown.message),
          true,
        );
        assert.equal(
          capture.sse_frames.some((row) => row.type === "complete"),
          false,
        );
        const server = await requireAuthoritativeSession(prepared.session.session_id);
        assert.equal(server.revision, prepared.revision);
        assert.equal(
          server.last_committed_turn_id,
          `${prepared.session.session_id}_open`,
        );
        console.log(
          `E2A_CANCEL ${JSON.stringify({
            thrown: thrown instanceof Error ? thrown.message : thrown,
            e1_calls: capture.e1_calls,
            old_primary_calls: capture.old_primary_calls,
            server_revision: server.revision,
            last_committed_turn_id: server.last_committed_turn_id,
            sse_types: capture.sse_frames.map((row) => row.type),
          })}`,
        );
      },
    );
  });

  await check("mid_cancel_after_e1_invoke_does_not_fallback_or_commit", async () => {
    const capture = emptyCapture();
    const controller = new AbortController();
    await withIsolatedRoute(
      d1Hooks(
        createE1Caller({
          capture,
          midAbort: controller,
          buildOutput: () => ({}),
        }),
        capture,
      ),
      capture,
      async () => {
        const prepared = await prepareLegalSentQuestion("mid_cancel");
        const answer = ordinaryAnswerForPending(prepared.pending);
        let thrown: unknown = null;
        try {
          await submitOrdinary({
            prepared,
            statement: answer.statement,
            clientTurnId: "e2a_mid_cancel_turn",
            capture,
            signal: controller.signal,
          });
        } catch (err) {
          thrown = err;
        }
        assert.equal(capture.e1_calls, 1);
        assert.equal(capture.old_primary_calls, 0);
        assert.equal(controller.signal.aborted, true);
        assert.ok(thrown instanceof Error);
        assert.equal(
          thrown.name === "AbortError" || /abort/i.test(thrown.message),
          true,
        );
        assert.equal(
          capture.sse_frames.some((row) => row.type === "aborted"),
          true,
        );
        assert.equal(
          capture.sse_frames.some((row) => row.type === "complete"),
          false,
        );
        const server = await requireAuthoritativeSession(prepared.session.session_id);
        assert.equal(server.revision, prepared.revision);
        assert.equal(
          server.last_committed_turn_id,
          `${prepared.session.session_id}_open`,
        );
        console.log(
          `E2A_MID_CANCEL ${JSON.stringify({
            thrown: thrown instanceof Error ? thrown.message : thrown,
            e1_calls: capture.e1_calls,
            old_primary_calls: capture.old_primary_calls,
            server_revision: server.revision,
            last_committed_turn_id: server.last_committed_turn_id,
            sse_types: capture.sse_frames.map((row) => row.type),
          })}`,
        );
      },
    );
  });

  await check("replay_does_not_recall_e1_or_duplicate_writes", async () => {
    const capture = emptyCapture();
    await withIsolatedRoute(
      d1Hooks(
        createE1Caller({
          capture,
          buildOutput: (request, statement) => {
            const pendingNeed = request.last_question?.need_ids ?? [];
            const pendingRole = request.last_question?.role_codes ?? [];
            const answer = ordinaryAnswerForPending(
              {
                need_ids: pendingNeed,
                fact_role_codes: pendingRole,
                question_text: request.last_question?.text ?? "",
              },
              statement,
            );
            return fixture.d1BuildOrdinarySyntheticTurn({
              request,
              statement,
              locale: "en",
              classification: "clear_answer",
              protectionKind: "valid_answer",
              changes: answer.changes,
              authorizedNeedIds: pendingNeed,
              authorizedRoleCodes: pendingRole,
            });
          },
        }),
        capture,
      ),
      capture,
      async () => {
        const prepared = await prepareLegalSentQuestion("replay");
        const answer = ordinaryAnswerForPending(prepared.pending);
        const first = await submitOrdinary({
          prepared,
          statement: answer.statement,
          clientTurnId: "e2a_replay_turn",
          capture,
        });
        assert.equal(capture.e1_calls, 1);
        assert.equal(capture.old_primary_calls, 0);
        const factsAfterFirst = factCount(first.session);
        const asrAfterFirst = (first.session.intake_answer_sources ?? []).filter(
          (row) => row.source_turn_id === "e2a_replay_turn",
        ).length;
        const replay = await submitOrdinary({
          prepared: {
            session: first.session,
            revision: first.session_revision,
            pending: pendingFromSession(first.session),
          },
          statement: answer.statement,
          clientTurnId: "e2a_replay_turn",
          capture,
          appendMessage: false,
        });
        assert.equal(replay.turn_idempotent, true);
        assert.equal(capture.e1_calls, 1);
        assert.equal(capture.old_primary_calls, 0);
        assert.equal(factCount(replay.session), factsAfterFirst);
        assert.equal(
          (replay.session.intake_answer_sources ?? []).filter(
            (row) => row.source_turn_id === "e2a_replay_turn",
          ).length,
          asrAfterFirst,
        );
        const server = await requireAuthoritativeSession(prepared.session.session_id);
        assert.equal(server.revision, first.session_revision);
        console.log(
          `E2A_REPLAY ${JSON.stringify({
            e1_calls: capture.e1_calls,
            old_primary_calls: capture.old_primary_calls,
            revision: server.revision,
            facts: factsAfterFirst,
            idempotent: replay.turn_idempotent,
          })}`,
        );
      },
    );
  });

  await check("version_conflict_does_not_call_e1_or_write", async () => {
    const capture = emptyCapture();
    await withIsolatedRoute(
      d1Hooks(
        createE1Caller({
          capture,
          buildOutput: () => ({}),
        }),
        capture,
      ),
      capture,
      async () => {
        const prepared = await prepareLegalSentQuestion("conflict");
        const answer = ordinaryAnswerForPending(prepared.pending);
        let rejected: unknown = null;
        try {
          await submitOrdinary({
            prepared,
            statement: answer.statement,
            clientTurnId: "e2a_conflict_turn",
            expectedRevision: prepared.revision - 1,
            capture,
          });
        } catch (err) {
          rejected = err;
        }
        assert.ok(rejected instanceof ClientSessionAuthorityError);
        assert.equal(
          (rejected as ClientSessionAuthorityError).body.code,
          "session_revision_conflict",
        );
        assert.equal(capture.e1_calls, 0);
        assert.equal(capture.old_primary_calls, 0);
        const server = await requireAuthoritativeSession(prepared.session.session_id);
        assert.equal(server.revision, prepared.revision);
        console.log(
          `E2A_CONFLICT ${JSON.stringify({
            code: (rejected as ClientSessionAuthorityError).body.code,
            e1_calls: capture.e1_calls,
            old_primary_calls: capture.old_primary_calls,
            revision: server.revision,
          })}`,
        );
      },
    );
  });

  await check("default_path_stays_on_original_primary_when_e1_is_not_injected", async () => {
    const capture = emptyCapture();
    await withIsolatedRoute(
      {
        primaryQaLunaCaller: createOldPrimaryCaller(capture),
      },
      capture,
      async () => {
        const prepared = await prepareLegalSentQuestion("default");
        const answer = ordinaryAnswerForPending(prepared.pending);
        const result = await submitOrdinary({
          prepared,
          statement: answer.statement,
          clientTurnId: "e2a_default_turn",
          capture,
        });
        assertRealRoute(capture);
        assert.equal(capture.e1_calls, 0);
        assert.equal(capture.old_primary_calls, 1);
        assert.ok(capture.last_old_user);
        assert.equal(
          Object.prototype.hasOwnProperty.call(capture.last_old_user ?? {}, "inquiry"),
          false,
        );
        assert.ok(
          isPlainObject(capture.last_old_user?.report_information_needs),
          "default path must build the original Primary USER payload",
        );
        assert.equal(result.ok, true);
        console.log(
          `E2A_DEFAULT ${JSON.stringify({
            e1_calls: capture.e1_calls,
            old_primary_calls: capture.old_primary_calls,
            has_inquiry: Object.prototype.hasOwnProperty.call(
              capture.last_old_user ?? {},
              "inquiry",
            ),
            has_report_information_needs: isPlainObject(
              capture.last_old_user?.report_information_needs,
            ),
            revision: result.session_revision,
          })}`,
        );
      },
    );
  });
  }

  await check(
    "E2B_B1_RED marcus_public_first_must_use_light_e1_not_old_primary",
    async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        d1Hooks(
          createE1Caller({
            capture,
            buildOutput: (request, statement) =>
              fixture.d1BuildOpeningSyntheticTurn({
                request,
                statement,
                locale: "en",
                volunteeredOpening: true,
              }),
          }),
          capture,
        ),
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("b1_marcus");
          const serverBefore = await requireAuthoritativeSession(
            prepared.session.session_id,
          );
          assertFreshSessionHasNoInterviewState(
            prepared.session,
            "client_initial",
          );
          assertFreshSessionHasNoInterviewState(
            prepared.record.session_snapshot,
            "init_return",
          );
          assert.equal(serverBefore.revision, 0);
          assert.equal(serverBefore.last_committed_turn_id, null);
          assert.equal(
            serverBefore.session_snapshot.decision_context ?? null,
            null,
          );
          assert.equal((prepared.session.messages ?? []).length, 0);
          assert.equal(prepared.revision, 0);

          const statement = fixture.MARCUS_PUBLIC_FIRST;
          const clientTurnId = "e2b_b1_marcus_first";
          let thrown: unknown = null;
          let result: Awaited<ReturnType<typeof submitFreshFirst>> | null = null;
          try {
            result = await submitFreshFirst({
              session: prepared.session,
              revision: prepared.revision,
              statement,
              clientTurnId,
              capture,
            });
          } catch (err) {
            thrown = err;
          }

          const serverAfter = await requireAuthoritativeSession(
            prepared.session.session_id,
          );
          const complete = capture.sse_frames.find((row) => row.type === "complete");
          console.log(
            `E2B_B1_RED ${JSON.stringify({
              request_url: capture.request_url,
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
              last_e1_init_only: capture.last_e1_request?.init_only ?? null,
              last_e1_statement:
                capture.last_e1_request?.current_message?.text ?? null,
              last_old_user_keys: capture.last_old_user
                ? Object.keys(capture.last_old_user)
                : [],
              last_old_has_inquiry: Object.prototype.hasOwnProperty.call(
                capture.last_old_user ?? {},
                "inquiry",
              ),
              thrown: thrown instanceof Error ? thrown.message : thrown,
              result_ok: result?.ok ?? null,
              revision_before: prepared.revision,
              revision_after: serverAfter.revision,
              last_committed_turn_id: serverAfter.last_committed_turn_id,
              sse_types: capture.sse_frames.map((row) => row.type),
              complete: complete?.type ?? null,
              current_runtime_red:
                capture.e1_calls !== 1 || capture.old_primary_calls !== 0,
            })}`,
          );

          assert.equal(
            capture.request_url.includes(AUTHORITATIVE_CHAT_STREAM_ROUTE),
            true,
          );
          assert.equal(capture.request_url.includes("stream=1"), true);
          assert.ok(capture.request_body, "actual chat request body must be captured");
          assert.equal(capture.e1_calls, 1);
          assert.equal(capture.old_primary_calls, 0);
          assert.ok(capture.last_e1_request, "light first round must build an E1 request");
          assert.equal(capture.last_e1_request?.init_only, true);
          assert.equal(capture.last_e1_request?.current_message?.text, statement);
          assert.equal(thrown, null);
          assert.ok(result, "first-round submit must complete through the real route");
          assert.equal(result?.ok, true);
          assert.ok(complete, "SSE complete frame required for light first round");
          assert.equal(result?.turn_idempotent, false);
          assert.ok((result?.session_revision ?? 0) > prepared.revision);
          assert.equal(serverAfter.revision, result?.session_revision);
          assert.equal(serverAfter.last_committed_turn_id, clientTurnId);
          const assistant = lastAssistant(result!.session);
          assert.ok(assistant?.content, "light first round must return a real assistant message");
          const next = result!.session.decision_understanding?.last_sent_question;
          assert.ok(next?.question_text, "light first round must send a formal question");
          assert.equal((assistant?.options ?? []).length, 3);
        },
      );
    },
  );

  if (!b1RedOnly) {
    await check("e2b_marcus_public_first_writes_volunteered_and_remaining_gap", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        d1Hooks(
          openingE1Caller({
            capture,
            volunteeredOpening: true,
          }),
          capture,
        ),
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("marcus_ok");
          assertFreshSessionHasNoInterviewState(prepared.session, "marcus_ok");
          const statement = fixture.MARCUS_PUBLIC_FIRST;
          const clientTurnId = "e2b_marcus_first";
          const result = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement,
            clientTurnId,
            capture,
          });
          assert.equal(result.ok, true);
          assert.equal(result.turn_idempotent, false);
          assert.equal(capture.e1_calls, 1);
          const asked = assertFormalOpeningAsk({
            session: result.session,
            capture,
            sourceTurnId: clientTurnId,
            beforeRevision: prepared.revision,
            resultRevision: result.session_revision,
          });
          const bindings = assertOpeningVolunteeredBindings({
            session: result.session,
            sourceTurnId: clientTurnId,
            statement,
            minCount: 3,
          });
          const coveredRoles = new Set(bindings.map((row) => row.role_code));
          assert.equal(
            asked.fact_role_codes.some((role) => coveredRoles.has(role)),
            false,
            "formal opening question must not re-ask volunteered roles",
          );
          const server = await requireAuthoritativeSession(prepared.session.session_id);
          assert.equal(server.revision, result.session_revision);
          assert.equal(server.last_committed_turn_id, clientTurnId);
          console.log(
            `E2B_MARCUS ${JSON.stringify({
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
              init_only: capture.last_e1_request?.init_only ?? null,
              revision: result.session_revision,
              volunteered: bindings.length,
              asked_need_ids: asked.need_ids,
              asked_roles: asked.fact_role_codes,
              suggestions: lastAssistant(result.session)?.options ?? [],
              sse_types: capture.sse_frames.map((row) => row.type),
            })}`,
          );
        },
      );
    });

    await check("e2b_short_first_asks_desired_outcome_not_unrelated_detail", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        d1Hooks(
          openingE1Caller({
            capture,
            volunteeredOpening: false,
            selectedNeedId: OUTCOME_NEED,
          }),
          capture,
        ),
        capture,
        async () => {
          const statement = fixture.ZH_SHORT_FIRST;
          const prepared = await prepareFreshAuthoritativeSession(
            "short_ok",
            statement,
          );
          const clientTurnId = "e2b_short_first";
          const result = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement,
            clientTurnId,
            capture,
            locale: "zh",
          });
          assert.equal(capture.e1_calls, 1);
          const asked = assertFormalOpeningAsk({
            session: result.session,
            capture,
            sourceTurnId: clientTurnId,
            beforeRevision: prepared.revision,
            resultRevision: result.session_revision,
          });
          assert.equal(asked.need_ids[0], OUTCOME_NEED);
          assert.notEqual(asked.need_ids[0], "need:dc:DIR-STAKEHOLDERS");
          assert.equal(
            asked.question_text,
            fixture.d1QuestionCopyForNeed(OUTCOME_NEED).question,
          );
          console.log(
            `E2B_SHORT ${JSON.stringify({
              asked_need_ids: asked.need_ids,
              question: asked.question_text,
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
            })}`,
          );
        },
      );
    });

    await check("e2b_rich_first_does_not_reask_covered_evidence", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        d1Hooks(
          openingE1Caller({
            capture,
            volunteeredOpening: true,
            claims: fixture.D1_RICH_OPENING_VOLUNTEERED_CLAIMS,
          }),
          capture,
        ),
        capture,
        async () => {
          const statement = fixture.MARCUS_RICH_FIRST;
          const prepared = await prepareFreshAuthoritativeSession(
            "rich_ok",
            statement,
          );
          const clientTurnId = "e2b_rich_first";
          const result = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement,
            clientTurnId,
            capture,
          });
          assert.equal(capture.e1_calls, 1);
          const asked = assertFormalOpeningAsk({
            session: result.session,
            capture,
            sourceTurnId: clientTurnId,
            beforeRevision: prepared.revision,
            resultRevision: result.session_revision,
          });
          const bindings = assertOpeningVolunteeredBindings({
            session: result.session,
            sourceTurnId: clientTurnId,
            statement,
            minCount: 3,
          });
          const coveredRoles = presentFactRoles(result.session);
          for (const role of ["desired_outcome", "stakes", "timing_window", "hard_constraint"]) {
            assert.equal(coveredRoles.has(role), true, `rich opening must keep ${role}`);
          }
          assert.equal(
            asked.fact_role_codes.some((role) => coveredRoles.has(role)),
            false,
            "rich opening must not re-ask already covered roles",
          );
          assert.notEqual(asked.need_ids[0], STAKES_NEED);
          assert.notEqual(asked.need_ids[0], TIMING_NEED);
          console.log(
            `E2B_RICH ${JSON.stringify({
              volunteered: bindings.length,
              asked_need_ids: asked.need_ids,
              asked_roles: asked.fact_role_codes,
              facts: factCount(result.session),
            })}`,
          );
        },
      );
    });

    await check("e2b_second_round_continues_from_first_authority_readback", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        d1Hooks(
          createE1Caller({
            capture,
            buildOutput: (request, statement) => {
              if (request.init_only) {
                return fixture.d1BuildOpeningSyntheticTurn({
                  request,
                  statement,
                  locale: "en",
                  volunteeredOpening: true,
                });
              }
              const pendingNeed = request.last_question?.need_ids ?? [];
              const pendingRole = request.last_question?.role_codes ?? [];
              const answer = ordinaryAnswerForPending(
                {
                  need_ids: pendingNeed,
                  fact_role_codes: pendingRole,
                  question_text: request.last_question?.text ?? "",
                },
                statement,
              );
              return fixture.d1BuildOrdinarySyntheticTurn({
                request,
                statement,
                locale: "en",
                classification: "clear_answer",
                protectionKind: "valid_answer",
                changes: answer.changes,
                authorizedNeedIds: pendingNeed,
                authorizedRoleCodes: pendingRole,
              });
            },
          }),
          capture,
        ),
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("second");
          const firstTurnId = "e2b_second_first";
          const first = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: firstTurnId,
            capture,
          });
          assert.equal(capture.e1_calls, 1);
          const firstAsked = assertFormalOpeningAsk({
            session: first.session,
            capture,
            sourceTurnId: firstTurnId,
            beforeRevision: prepared.revision,
            resultRevision: first.session_revision,
          });
          const serverAfterFirst = await requireAuthoritativeSession(
            prepared.session.session_id,
          );
          assert.equal(serverAfterFirst.revision, first.session_revision);
          const pending = pendingFromSession(first.session);
          const answer = ordinaryAnswerForPending(pending);
          const beforeFacts = factCount(first.session);
          const secondCaptureStartE1 = capture.e1_calls;
          const second = await submitOrdinary({
            prepared: {
              session: first.session,
              revision: first.session_revision,
              pending,
            },
            statement: answer.statement,
            clientTurnId: "e2b_second_ordinary",
            capture,
          });
          assert.equal(capture.e1_calls, secondCaptureStartE1 + 1);
          assert.equal(capture.old_primary_calls, 0);
          assert.equal(capture.last_e1_request?.init_only, false);
          const asr = (second.session.intake_answer_sources ?? []).find(
            (row) => row.source_turn_id === "e2b_second_ordinary",
          );
          assert.ok(asr, "second round ASR must exist");
          assert.equal(asr?.sent_question_text, firstAsked.question_text);
          assert.deepEqual(asr?.authorized_need_ids ?? [], firstAsked.need_ids);
          assert.ok(factCount(second.session) > beforeFacts);
          const next = second.session.decision_understanding?.last_sent_question;
          assert.ok(next?.question_text);
          assert.notEqual(next?.question_text, firstAsked.question_text);
          assert.ok(second.session_revision > first.session_revision);
          const serverAfterSecond = await requireAuthoritativeSession(
            prepared.session.session_id,
          );
          assert.equal(serverAfterSecond.revision, second.session_revision);
          assert.equal(serverAfterSecond.last_committed_turn_id, "e2b_second_ordinary");
          assertPfaSafeSkip({
            capture,
            sourceTurnId: "e2b_second_ordinary",
            session: second.session,
          });
          console.log(
            `E2B_SECOND ${JSON.stringify({
              first_revision: first.session_revision,
              second_revision: second.session_revision,
              first_need_ids: firstAsked.need_ids,
              asr_question: asr?.sent_question_text ?? null,
              next_need_ids: next?.need_ids ?? [],
              facts_before: beforeFacts,
              facts_after: factCount(second.session),
              e1_calls: capture.e1_calls,
            })}`,
          );
        },
      );
    });

    await check("e2b_covered_or_irrelevant_need_rejects_without_budget", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        d1Hooks(
          openingE1Caller({
            capture,
            volunteeredOpening: true,
            selectedNeedId: OUTCOME_NEED,
          }),
          capture,
        ),
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("covered");
          const result = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: "e2b_covered_first",
            capture,
          });
          assert.equal(capture.e1_calls, 1);
          assert.equal(capture.old_primary_calls, 0);
          assertNoBusinessSeed(result.session, "covered_need");
          assert.equal(
            result.session.decision_understanding?.last_sent_question ?? null,
            null,
          );
          const coveredAssistant = lastAssistant(result.session);
          const coveredReason = outerRejectReason(result.session);
          assert.equal(
            coveredAssistant?.meta?.m1_ask_error,
            "business_result_illegal",
            `covered need must expose the outer business reject, got ${coveredReason}`,
          );
          assert.equal(coveredAssistant?.meta?.m1_outcome, "understanding_model_failed");
          const server = await requireAuthoritativeSession(prepared.session.session_id);
          assert.equal(server.last_committed_turn_id, "e2b_covered_first");
          console.log(
            `E2B_COVERED ${JSON.stringify({
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
              dc: result.session.decision_context ?? null,
              asked: budgetAsked(result.session),
              revision: server.revision,
              last_sent:
                result.session.decision_understanding?.last_sent_question ?? null,
              outer_reason: coveredReason,
            })}`,
          );
        },
      );
    });

    await check("e2b_invalid_opening_protects_then_legal_opening_recovers", async () => {
      const capture = emptyCapture();
      let openingMode: "invalid" | "legal" = "invalid";
      await withIsolatedRoute(
        d1Hooks(
          createE1Caller({
            capture,
            buildOutput: (request, statement) => {
              if (openingMode === "invalid") {
                return fixture.syntheticLightSpecialOutput({
                  request,
                  statement,
                  locale: "en",
                  opening: {
                    disposition: "off_topic",
                    evidence_summary: "opening is unrelated to any decision",
                  },
                  askMode: "no_ask",
                });
              }
              return fixture.d1BuildOpeningSyntheticTurn({
                request,
                statement,
                locale: "en",
                volunteeredOpening: true,
              });
            },
          }),
          capture,
        ),
        capture,
        async () => {
          const invalidStatement = "asdf qwer zxcv banana unrelated noise";
          const prepared = await prepareFreshAuthoritativeSession(
            "invalid",
            invalidStatement,
          );
          const invalid = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: invalidStatement,
            clientTurnId: "e2b_invalid_first",
            capture,
          });
          assert.equal(capture.e1_calls, 1);
          assert.equal(capture.old_primary_calls, 0);
          assertNoBusinessSeed(invalid.session, "invalid_opening");
          assert.equal(invalid.session.intake_protection?.status, "warned");
          assert.equal(invalid.session.intake_protection?.invalid_streak, 1);
          assert.equal(
            invalid.session.intake_protection?.last_processed_turn_id,
            "e2b_invalid_first",
          );
          const rejected = (invalid.session.messages ?? []).find(
            (row) => row.role === "user" && row.client_id === "e2b_invalid_first",
          );
          assert.equal(rejected?.content, invalidStatement);
          assert.equal(rejected?.is_rejected, true);
          const assistant = lastAssistant(invalid.session);
          assert.ok(assistant?.content);
          assert.equal(assistant?.meta?.m1_outcome, "intake_warned");
          openingMode = "legal";
          const recovered = await submitFreshFirst({
            session: invalid.session,
            revision: invalid.session_revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: "e2b_invalid_recover",
            capture,
          });
          assert.equal(capture.e1_calls, 2);
          const asked = assertFormalOpeningAsk({
            session: recovered.session,
            capture,
            sourceTurnId: "e2b_invalid_recover",
            beforeRevision: invalid.session_revision,
            resultRevision: recovered.session_revision,
          });
          const keptRejected = (recovered.session.messages ?? []).find(
            (row) => row.role === "user" && row.client_id === "e2b_invalid_first",
          );
          assert.equal(keptRejected?.content, invalidStatement);
          assert.equal(keptRejected?.is_rejected, true);
          assert.equal(
            (recovered.session.decision_context?.reality_facts ?? []).some(
              (fact) => fact.statement.includes(invalidStatement),
            ),
            false,
          );
          assert.notEqual(
            recovered.session.decision_context?.definition.decision_question,
            invalidStatement,
          );
          assert.equal(
            (recovered.session.intake_answer_sources ?? []).some(
              (row) =>
                row.source_turn_id === "e2b_invalid_first" &&
                (row.volunteered_bindings ?? []).length > 0,
            ),
            false,
          );
          console.log(
            `E2B_INVALID_RECOVER ${JSON.stringify({
              invalid_streak: invalid.session.intake_protection?.invalid_streak ?? 0,
              recover_need_ids: asked.need_ids,
              recover_revision: recovered.session_revision,
              history_kept: true,
            })}`,
          );
        },
      );
    });

    await check("e2b_illegal_json_does_not_fallback_or_write_partial_opening", async () => {
      const capture = emptyCapture();
      let jsonMode: "bad" | "legal" = "bad";
      await withIsolatedRoute(
        d1Hooks(
          async (call) => {
            capture.e1_calls += 1;
            const userText =
              call.messages.find((row) => row.role === "user")?.content ?? "";
            const parsed = JSON.parse(userText) as LightInterviewRequest;
            capture.last_e1_request = parsed;
            if (jsonMode === "bad") {
              return {
                content: "not-json",
                model: "offline-e1-stub",
                tokens_used: 0,
                finish_reason: "stop" as const,
                provider: null,
              };
            }
            const statement = parsed.current_message?.text ?? "";
            return fixture.fakeLunaResult(
              fixture.d1BuildOpeningSyntheticTurn({
                request: parsed,
                statement,
                locale: "en",
                volunteeredOpening: true,
              }),
            );
          },
          capture,
        ),
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("json");
          const result = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: "e2b_json_first",
            capture,
          });
          assert.equal(capture.e1_calls, 1);
          assert.equal(capture.old_primary_calls, 0);
          assertNoBusinessSeed(result.session, "illegal_json");
          assert.equal(result.session.intake_protection?.invalid_streak ?? 0, 0);
          const assistant = lastAssistant(result.session);
          assert.equal(assistant?.meta?.m1_planner_blocked, true);
          assert.equal(assistant?.meta?.m1_outcome, "understanding_model_failed");
          assert.equal(
            assistant?.meta?.m1_ask_error,
            "understanding_model_failed:invalid_json",
          );
          assert.equal(assistant?.meta?.di2_authorized_ask_displayed, false);
          assert.equal(assistant?.meta?.di2_natural_reply_displayed, false);
          jsonMode = "legal";
          const recovered = await submitFreshFirst({
            session: result.session,
            revision: result.session_revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: "e2b_json_recover",
            capture,
          });
          assert.equal(capture.e1_calls, 2);
          const asked = assertFormalOpeningAsk({
            session: recovered.session,
            capture,
            sourceTurnId: "e2b_json_recover",
            beforeRevision: result.session_revision,
            resultRevision: recovered.session_revision,
          });
          console.log(
            `E2B_JSON ${JSON.stringify({
              fail_outcome: assistant?.meta?.m1_outcome ?? null,
              recover_need_ids: asked.need_ids,
              protection: result.session.intake_protection?.invalid_streak ?? 0,
            })}`,
          );
        },
      );
    });

    await check("e2b_illegal_need_id_parse_reject_does_not_write_or_punish", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        d1Hooks(
          openingE1Caller({
            capture,
            volunteeredOpening: true,
            selectedNeedId: ILLEGAL_NEED,
          }),
          capture,
        ),
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("illegal_need");
          const result = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: "e2b_illegal_need_first",
            capture,
          });
          assert.equal(capture.e1_calls, 1);
          assert.equal(capture.old_primary_calls, 0);
          const assistant = lastAssistant(result.session);
          assert.equal(
            String(assistant?.meta?.m1_ask_error ?? "").includes(
              `illegal_need_id:${ILLEGAL_NEED}`,
            ),
            true,
          );
          assertNoBusinessSeed(result.session, "illegal_need_parse");
          assert.equal(result.session.intake_protection?.invalid_streak ?? 0, 0);
          console.log(
            `E2B_ILLEGAL_NEED ${JSON.stringify({
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
              ask_error: assistant?.meta?.m1_ask_error ?? null,
              asked: budgetAsked(result.session),
              dc: result.session.decision_context ?? null,
            })}`,
          );
        },
      );
    });

    await check("e2b_later_layer_reject_does_not_leak_facts_or_fallback", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        d1Hooks(
          async (call) => {
            capture.e1_calls += 1;
            const userText =
              call.messages.find((row) => row.role === "user")?.content ?? "";
            const parsed = JSON.parse(userText) as LightInterviewRequest;
            capture.last_e1_request = parsed;
            const output = fixture.d1BuildOpeningSyntheticTurn({
              request: parsed,
              statement: parsed.current_message?.text ?? "",
              locale: "en",
              volunteeredOpening: true,
            });
            const copy = fixture.d1QuestionCopyForNeed(PAST_ATTEMPTS_NEED);
            output.next = {
              need_id: PAST_ATTEMPTS_NEED,
              question: copy.question,
              reason: "synthetic selected need remains material",
            };
            output.suggestions = copy.suggestions;
            output.need_opinions = [
              {
                need_id: PAST_ATTEMPTS_NEED,
                status: "relevant_now",
                rationale: "synthetic selected need remains material",
              },
            ];
            return fixture.fakeLunaResult(output);
          },
          capture,
        ),
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("later");
          const result = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: "e2b_later_first",
            capture,
          });
          assert.equal(capture.e1_calls, 1);
          assert.equal(capture.old_primary_calls, 0);
          const laterCatalog = capture.last_e1_request?.inquiry.catalog.find(
            (row) => row.need_id === PAST_ATTEMPTS_NEED,
          );
          assert.ok(laterCatalog, "DIR-PAST-ATTEMPTS must be present in the opening catalog");
          assert.equal(laterCatalog?.formal_selection_eligible, true);
          assert.equal(
            capture.last_e1_request?.inquiry.material_gaps.includes(PAST_ATTEMPTS_NEED),
            false,
            "DIR-PAST-ATTEMPTS must not be a current opening gap",
          );
          assertNoBusinessSeed(result.session, "later_layer_reject");
          assert.equal(result.session.intake_protection?.invalid_streak ?? 0, 0);
          const laterAssistant = lastAssistant(result.session);
          const laterAskError = String(laterAssistant?.meta?.m1_ask_error ?? "");
          const laterReason = outerRejectReason(result.session);
          assert.equal(
            laterAskError,
            "ask_authorization_rejected:selected_need_outside_current_report_gaps",
            `non-gap need must expose the exact outer reject reason, got ${laterReason}`,
          );
          console.log(
            `E2B_LATER ${JSON.stringify({
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
              asked: budgetAsked(result.session),
              dc: result.session.decision_context ?? null,
              selected_need: PAST_ATTEMPTS_NEED,
              outer_reason: laterReason,
            })}`,
          );
        },
      );
    });

    await check("e2b_persist_fail_does_not_leave_partial_dc_or_auth", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        {
          ...d1Hooks(
            openingE1Caller({
              capture,
              volunteeredOpening: true,
            }),
            capture,
          ),
          dcCollectPersist: async (previous) => ({
            session: previous,
            committed: false,
            error: "e2b_persist_forced_fail",
          }),
        },
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("persist");
          const result = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: "e2b_persist_first",
            capture,
          });
          assert.equal(capture.e1_calls, 1);
          assert.equal(capture.old_primary_calls, 0);
          assertNoBusinessSeed(result.session, "persist_fail");
          const assistant = lastAssistant(result.session);
          assert.equal(assistant?.meta?.m1_fail_closed, true);
          assert.equal(assistant?.content, pivotChatCopy("en").persist_failed);
          console.log(
            `E2B_PERSIST ${JSON.stringify({
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
              fail_message: assistant?.content ?? null,
              dc: result.session.decision_context ?? null,
            })}`,
          );
        },
      );
    });

    await check("e2b_cancel_does_not_commit_or_count_as_violation", async () => {
      const capture = emptyCapture();
      const controller = new AbortController();
      await withIsolatedRoute(
        d1Hooks(
          openingE1Caller({
            capture,
            abort: true,
          }),
          capture,
        ),
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("cancel");
          controller.abort();
          let thrown: unknown = null;
          try {
            await submitFreshFirst({
              session: prepared.session,
              revision: prepared.revision,
              statement: fixture.MARCUS_PUBLIC_FIRST,
              clientTurnId: "e2b_cancel_first",
              capture,
              signal: controller.signal,
            });
          } catch (err) {
            thrown = err;
          }
          assert.equal(capture.e1_calls, 0);
          assert.equal(capture.old_primary_calls, 0);
          assert.ok(thrown instanceof Error);
          assert.equal(
            thrown.name === "AbortError" || /abort/i.test(thrown.message),
            true,
          );
          const server = await requireAuthoritativeSession(prepared.session.session_id);
          assert.equal(server.revision, prepared.revision);
          assert.equal(server.last_committed_turn_id, null);
          console.log(
            `E2B_CANCEL ${JSON.stringify({
              thrown: thrown instanceof Error ? thrown.message : thrown,
              revision: server.revision,
              sse_types: capture.sse_frames.map((row) => row.type),
            })}`,
          );
        },
      );
    });

    await check("e2b_mid_cancel_after_e1_invoke_does_not_commit_opening", async () => {
      const capture = emptyCapture();
      const controller = new AbortController();
      await withIsolatedRoute(
        d1Hooks(
          openingE1Caller({
            capture,
            midAbort: controller,
          }),
          capture,
        ),
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("mid_cancel");
          let thrown: unknown = null;
          try {
            await submitFreshFirst({
              session: prepared.session,
              revision: prepared.revision,
              statement: fixture.MARCUS_PUBLIC_FIRST,
              clientTurnId: "e2b_mid_cancel_first",
              capture,
              signal: controller.signal,
            });
          } catch (err) {
            thrown = err;
          }
          assert.equal(capture.e1_calls, 1);
          assert.equal(capture.old_primary_calls, 0);
          assert.equal(controller.signal.aborted, true);
          assert.ok(thrown instanceof Error);
          assert.equal(
            thrown.name === "AbortError" || /abort/i.test(thrown.message),
            true,
          );
          assert.equal(
            capture.sse_frames.some((row) => row.type === "aborted"),
            true,
          );
          assert.equal(
            capture.sse_frames.some((row) => row.type === "complete"),
            false,
          );
          const server = await requireAuthoritativeSession(prepared.session.session_id);
          assert.equal(server.revision, prepared.revision);
          assert.equal(server.last_committed_turn_id, null);
          console.log(
            `E2B_MID_CANCEL ${JSON.stringify({
              thrown: thrown instanceof Error ? thrown.message : thrown,
              e1_calls: capture.e1_calls,
              revision: server.revision,
              sse_types: capture.sse_frames.map((row) => row.type),
            })}`,
          );
        },
      );
    });

    await check("e2b_replay_does_not_recall_e1_or_duplicate_opening", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        d1Hooks(
          openingE1Caller({
            capture,
            volunteeredOpening: true,
          }),
          capture,
        ),
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("replay");
          const first = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: "e2b_replay_first",
            capture,
          });
          assert.equal(capture.e1_calls, 1);
          const factsAfterFirst = factCount(first.session);
          const replay = await submitFreshFirst({
            session: first.session,
            revision: first.session_revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: "e2b_replay_first",
            capture,
            appendMessage: false,
          });
          assert.equal(replay.turn_idempotent, true);
          assert.equal(capture.e1_calls, 1);
          assert.equal(capture.old_primary_calls, 0);
          assert.equal(factCount(replay.session), factsAfterFirst);
          const server = await requireAuthoritativeSession(prepared.session.session_id);
          assert.equal(server.revision, first.session_revision);
          console.log(
            `E2B_REPLAY ${JSON.stringify({
              e1_calls: capture.e1_calls,
              revision: server.revision,
              facts: factsAfterFirst,
              idempotent: replay.turn_idempotent,
            })}`,
          );
        },
      );
    });

    await check("e2b_version_conflict_does_not_call_e1_or_write", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        d1Hooks(
          openingE1Caller({
            capture,
            volunteeredOpening: true,
          }),
          capture,
        ),
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("conflict");
          let rejected: unknown = null;
          try {
            await submitFreshFirst({
              session: prepared.session,
              revision: prepared.revision,
              statement: fixture.MARCUS_PUBLIC_FIRST,
              clientTurnId: "e2b_conflict_first",
              capture,
              expectedRevision: prepared.revision - 1,
            });
          } catch (err) {
            rejected = err;
          }
          assert.ok(rejected instanceof ClientSessionAuthorityError);
          assert.equal(
            (rejected as ClientSessionAuthorityError).body.code,
            "session_revision_conflict",
          );
          assert.equal(capture.e1_calls, 0);
          assert.equal(capture.old_primary_calls, 0);
          const server = await requireAuthoritativeSession(prepared.session.session_id);
          assert.equal(server.revision, prepared.revision);
          console.log(
            `E2B_CONFLICT ${JSON.stringify({
              code: (rejected as ClientSessionAuthorityError).body.code,
              revision: server.revision,
            })}`,
          );
        },
      );
    });

    await check("e2b_concurrency_and_cross_session_byproducts_stay_isolated", async () => {
      const capture = emptyCapture();
      const restoreFetch = installChatFetchProbe(capture);
      try {
        await runWithSessionAuthorityStore(createMemorySessionAuthorityStore(), () =>
          runWithAuthoritativeChatTestHooks(
            d1Hooks(
              openingE1Caller({
                capture,
                volunteeredOpening: true,
              }),
              capture,
            ),
            async () => {
              const first = await prepareFreshAuthoritativeSession("conc_a");
              const second = await prepareFreshAuthoritativeSession("conc_b");
              const settled = await Promise.allSettled([
                submitFreshFirst({
                  session: first.session,
                  revision: first.revision,
                  statement: fixture.MARCUS_PUBLIC_FIRST,
                  clientTurnId: "e2b_conc_a1",
                  capture,
                }),
                submitFreshFirst({
                  session: first.session,
                  revision: first.revision,
                  statement: fixture.MARCUS_PUBLIC_FIRST,
                  clientTurnId: "e2b_conc_a2",
                  capture,
                }),
              ]);
              const fulfilled = settled.filter(
                (row) => row.status === "fulfilled",
              ) as Array<PromiseFulfilledResult<Awaited<ReturnType<typeof submitFreshFirst>>>>;
              assert.ok(fulfilled.length >= 1, "one concurrent first submit must commit");
              const serverA = await requireAuthoritativeSession(first.session.session_id);
              assert.equal(serverA.revision, 1);
              assert.ok(
                serverA.last_committed_turn_id === "e2b_conc_a1" ||
                  serverA.last_committed_turn_id === "e2b_conc_a2",
              );
              const committedA = fulfilled.find(
                (row) => row.value.session.session_id === first.session.session_id,
              )?.value;
              assert.ok(committedA);
              assert.equal(committedA!.session_revision, 1);
              const other = await submitFreshFirst({
                session: second.session,
                revision: second.revision,
                statement: fixture.ZH_SHORT_FIRST,
                clientTurnId: "e2b_conc_b1",
                capture,
                locale: "zh",
              });
              const marcusQuotes = (committedA!.session.intake_answer_sources ?? [])
                .flatMap((row) => row.volunteered_bindings ?? [])
                .map((row) => row.source_quote);
              const otherQuotes = (other.session.intake_answer_sources ?? [])
                .flatMap((row) => row.volunteered_bindings ?? [])
                .map((row) => row.source_quote);
              for (const quote of marcusQuotes) {
                assert.equal(
                  otherQuotes.includes(quote),
                  false,
                  "opening byproducts must not cross sessions",
                );
              }
              const serverB = await requireAuthoritativeSession(second.session.session_id);
              assert.equal(serverB.revision, 1);
              assert.equal(serverB.last_committed_turn_id, "e2b_conc_b1");
              console.log(
                `E2B_CONCUR ${JSON.stringify({
                  fulfilled: fulfilled.length,
                  rejected: settled.length - fulfilled.length,
                  a_turn: serverA.last_committed_turn_id,
                  b_turn: serverB.last_committed_turn_id,
                  a_quotes: marcusQuotes.length,
                  b_quotes: otherQuotes.length,
                })}`,
              );
            },
          ),
        );
      } finally {
        restoreFetch();
      }
    });

    await check("e2b_default_bootstrap_persist_matches_base_bytes", async () => {
      const source = fs.readFileSync(
        path.join(process.cwd(), "lib/poju/decision-intake/fresh-session-bootstrap.ts"),
        "utf8",
      );
      const marker = "  // Catalog Blueprint scope BEFORE the single C1 write so first persist is complete.";
      const start = source.indexOf(marker);
      assert.ok(start >= 0, "default bootstrap persist marker must exist");
      const persistStart = source.indexOf(
        "  const key = `dc_seed:m1r:${current.session_id}:${input.source_turn_id}`;",
        start,
      );
      assert.ok(persistStart >= 0, "default bootstrap persist key must exist");
      const persistEnd = source.indexOf(
        "  // Re-apply collecting + Catalog Blueprint after C1 restore (DC wins; dirs must remain).",
        persistStart,
      );
      assert.ok(persistEnd > persistStart, "default bootstrap persist block must end before C1 restore");
      const actual = source.slice(persistStart, persistEnd).replace(/\r\n/g, "\n").replace(/\n+$/, "");
      assert.equal(actual, BASE_DEFAULT_BOOTSTRAP_PERSIST);
      assert.equal(source.includes("openingC1ReceiptProvesCommit({"), true);
      console.log(
        `E2B_DEFAULT_PERSIST_BASE ${JSON.stringify({
          bytes: actual.length,
          matches_base: actual === BASE_DEFAULT_BOOTSTRAP_PERSIST,
        })}`,
      );
    });

    await check("e2b_blocked_d1_snapshot_is_not_ready_no_question", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute({}, capture, async () => {
        const prepared = await prepareFreshAuthoritativeSession("blocked_d1");
        assertFreshSessionHasNoInterviewState(prepared.session, "blocked_d1");
        const inspected = await inspectLightInterviewDeliveryReadiness({
          session: prepared.session,
          now: fixture.DI21_SYNTH_NOW,
        });
        assert.equal(inspected.disposition, "blocked");
        assert.equal(inspected.missing.length, 0);
        assert.equal(
          inspected.can_send_another_ordinary_question === false ||
            inspected.material_gap_need_ids.length === 0,
          true,
          "blocked D1 snapshot must show no-send or empty gaps",
        );
        assert.equal(
          d1ProvesReadyNoQuestion({
            outcome: "ready_no_question",
            authorized_question: null,
            plan: null,
            inspected,
          }),
          false,
        );
        console.log(
          `E2B_BLOCKED_D1 ${JSON.stringify({
            disposition: inspected.disposition,
            missing: inspected.missing.length,
            gaps: inspected.material_gap_need_ids,
            can_send: inspected.can_send_another_ordinary_question,
            blocked_reason: inspected.blocked_reason ?? null,
          })}`,
        );
      });
    });

    await check("e2b_default_first_round_stays_on_original_primary", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        {
          primaryQaLunaCaller: createOldPrimaryCaller(capture),
        },
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("default");
          const result = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: "e2b_default_first",
            capture,
          });
          assert.equal(capture.e1_calls, 0);
          assert.equal(capture.old_primary_calls, 1);
          assert.ok(capture.last_old_user);
          assert.equal(
            Object.prototype.hasOwnProperty.call(capture.last_old_user ?? {}, "inquiry"),
            false,
          );
          assert.ok(
            isPlainObject(capture.last_old_user?.report_information_needs),
            "default first round must build the original Primary USER payload",
          );
          assert.equal(result.ok, true);
          console.log(
            `E2B_DEFAULT ${JSON.stringify({
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
              has_inquiry: Object.prototype.hasOwnProperty.call(
                capture.last_old_user ?? {},
                "inquiry",
              ),
              has_report_information_needs: isPlainObject(
                capture.last_old_user?.report_information_needs,
              ),
              revision: result.session_revision,
            })}`,
          );
        },
      );
    });

    await check("e2b_incomplete_candidate_deps_fail_closed_without_old_fallback", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        {
          lightInterviewPrimaryE1: {
            lunaCaller: openingE1Caller({
              capture,
              volunteeredOpening: true,
            }),
          },
          primaryQaLunaCaller: createRejectingOldPrimaryCaller(capture),
        },
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("incomplete");
          const result = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: "e2b_incomplete_first",
            capture,
          });
          assert.equal(capture.e1_calls, 0);
          assert.equal(capture.old_primary_calls, 0);
          assertNoBusinessSeed(result.session, "incomplete_deps");
          console.log(
            `E2B_INCOMPLETE ${JSON.stringify({
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
              dc: result.session.decision_context ?? null,
            })}`,
          );
        },
      );
    });

    await check("e2b_idempotent_skip_receipt_must_not_bootstrap_uncommitted_candidate", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        {
          ...d1Hooks(
            openingE1Caller({
              capture,
              volunteeredOpening: true,
            }),
            capture,
          ),
          dcCollectPersist: async (_previous, next) => ({
            session: next,
            committed: false,
            error: "idempotent_skip",
          }),
        },
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("idempotent_skip");
          assertFreshSessionHasNoInterviewState(prepared.session, "idempotent_skip");
          const result = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: "e2b_idempotent_skip_first",
            capture,
          });
          assertExactPersistFailure({
            session: result.session,
            capture,
            label: "idempotent_skip",
          });
          const server = await requireAuthoritativeSession(prepared.session.session_id);
          assert.equal(server.last_committed_turn_id, "e2b_idempotent_skip_first");
          console.log(
            `E2B_IDEMPOTENT_SKIP ${JSON.stringify({
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
              persist_outcome: lastAssistant(result.session)?.meta?.m1_outcome ?? null,
              dc: result.session.decision_context ?? null,
              asked: budgetAsked(result.session),
              last_sent:
                result.session.decision_understanding?.last_sent_question ?? null,
            })}`,
          );
        },
      );
    });

    await check("e2b_success_receipt_missing_candidate_dc_must_fail_closed", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        {
          ...d1Hooks(
            openingE1Caller({
              capture,
              volunteeredOpening: true,
            }),
            capture,
          ),
          dcCollectPersist: async (previous) => ({
            session: {
              ...previous,
              decision_context: null,
              decision_context_versions: [],
              decision_context_idempotency_keys: [],
            },
            committed: true,
          }),
        },
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("missing_dc_receipt");
          assertFreshSessionHasNoInterviewState(prepared.session, "missing_dc_receipt");
          const result = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: "e2b_missing_dc_receipt_first",
            capture,
          });
          assertExactPersistFailure({
            session: result.session,
            capture,
            label: "missing_dc_receipt",
          });
          const server = await requireAuthoritativeSession(prepared.session.session_id);
          assert.equal(server.last_committed_turn_id, "e2b_missing_dc_receipt_first");
          console.log(
            `E2B_MISSING_DC_RECEIPT ${JSON.stringify({
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
              persist_outcome: lastAssistant(result.session)?.meta?.m1_outcome ?? null,
              dc: result.session.decision_context ?? null,
              asked: budgetAsked(result.session),
              last_sent:
                result.session.decision_understanding?.last_sent_question ?? null,
            })}`,
          );
        },
      );
    });

    await check("e2b_unconfirmed_estimate_still_asks_freeze_blocking_gap", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        d1Hooks(
          openingE1Caller({
            capture,
            volunteeredOpening: true,
            estimatedRoles: ["desired_outcome"],
            selectedNeedId: OUTCOME_NEED,
          }),
          capture,
        ),
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("estimate");
          assertFreshSessionHasNoInterviewState(prepared.session, "estimate");
          const result = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: "e2b_estimate_first",
            capture,
          });
          const catalog = capture.last_e1_request?.inquiry.catalog.find(
            (row) => row.need_id === OUTCOME_NEED,
          );
          assert.ok(catalog, "DIR-DEF-OUTCOME must be present in the opening catalog");
          assert.equal(catalog?.formal_selection_eligible, true);
          assert.equal(
            capture.last_e1_request?.inquiry.material_gaps.includes(OUTCOME_NEED),
            true,
            "desired_outcome must still be an opening material gap before volunteered apply",
          );
          const asked = assertFormalOpeningAsk({
            session: result.session,
            capture,
            sourceTurnId: "e2b_estimate_first",
            beforeRevision: prepared.revision,
            resultRevision: result.session_revision,
          });
          assert.equal(asked.need_ids[0], OUTCOME_NEED);
          const estimate = (result.session.decision_context?.reality_facts ?? []).find(
            (fact) => (fact.fact_roles ?? []).includes("desired_outcome"),
          );
          assert.ok(estimate, "estimated desired_outcome must be written");
          assert.equal(estimate?.verification_level, "user_estimate");
          assert.equal(estimate?.status, "unverified");
          assert.notEqual(estimate?.user_confirmed, true);
          assert.equal(
            (estimate?.related_dir_ids ?? []).includes("DIR-DEF-OUTCOME"),
            true,
          );
          assert.equal(budgetAsked(result.session), 1);
          assert.equal(capture.e1_calls, 1);
          assert.equal(capture.old_primary_calls, 0);
          console.log(
            `E2B_ESTIMATE ${JSON.stringify({
              asked_need_ids: asked.need_ids,
              verification_level: estimate?.verification_level ?? null,
              status: estimate?.status ?? null,
              user_confirmed: estimate?.user_confirmed ?? null,
              asked: budgetAsked(result.session),
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
              catalog_eligible: catalog?.formal_selection_eligible ?? null,
              request_gap: capture.last_e1_request?.inquiry.material_gaps.includes(
                OUTCOME_NEED,
              ),
            })}`,
          );
        },
      );
    });

    await check("e2b_ordinary_incomplete_deps_fail_closed_without_writes", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        {
          lightInterviewPrimaryE1: {
            lunaCaller: createE1Caller({
              capture,
              buildOutput: () => ({}),
            }),
          },
          primaryQaLunaCaller: createRejectingOldPrimaryCaller(capture),
        },
        capture,
        async () => {
          const prepared = await prepareLegalSentQuestion("ordinary_incomplete");
          const answer = ordinaryAnswerForPending(prepared.pending);
          const beforeFacts = factCount(prepared.session);
          const beforeAsked = budgetAsked(prepared.session);
          const sentBefore = lastSentIdentity(prepared.session);
          const result = await submitOrdinary({
            prepared,
            statement: answer.statement,
            clientTurnId: "e2b_ordinary_incomplete",
            capture,
          });
          assert.equal(capture.e1_calls, 0);
          assert.equal(capture.old_primary_calls, 0);
          assert.equal(factCount(result.session), beforeFacts);
          assert.equal(budgetAsked(result.session), beforeAsked);
          assert.deepEqual(lastSentIdentity(result.session), sentBefore);
          console.log(
            `E2B_ORDINARY_INCOMPLETE ${JSON.stringify({
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
              facts: factCount(result.session),
              asked: budgetAsked(result.session),
            })}`,
          );
        },
      );
    });
  }

  await fixture.restoreDi21DateClock();
  console.log(`passed=${passed} failed=${failed}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch(async (err) => {
  try {
    await fixture?.restoreDi21DateClock();
  } catch {
    /* clock restore is best-effort after a hard failure */
  }
  console.error(err);
  process.exitCode = 1;
});

void allowedChatFetch;
void cloneJson;
void denyNetwork;
void STAKES_QUOTE;
