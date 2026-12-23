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
 * E2-D dedicated cases collect a real route precondition, then submit
 * the dedicated answer through submitAuthoritativeChatTurn. Conflict setup
 * reuses the approved B2 helper chain because the D1 route can write an open
 * conflict and still fail ordinary plan authorization. Dedicated answers
 * must not hand-write pending, conflict, last_sent_question, ASR, budget, or
 * resolved state. Synthetic JSON sits only at lunaCaller. No live OpenRouter.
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
import { getBaziChart } from "shunshi-bazi-core";
import { POST as postChat } from "../app/api/poju/chat/route";
import {
  createMemorySessionAuthorityStore,
  runWithSessionAuthorityStore,
  SessionPersistenceUnavailableError,
  type SessionAuthorityStore,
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
  type AuthoritativeChatClientSuccess,
} from "../lib/poju/session-authority/chat-client";
import { ClientSessionAuthorityError } from "../lib/poju/session-authority/client";
import {
  createLightInterviewDeliveryPolicyHook,
  inspectLightInterviewDeliveryReadiness,
} from "../lib/poju/decision-intake/light-interview-delivery-readiness";
import {
  createLightInterviewFreezeHandoff,
  inspectD2SummaryEligibility,
} from "../lib/poju/decision-intake/light-interview-freeze-handoff";
import { deliveryConfirmButtonLabel } from "../lib/poju/delivery-confirm-reply";
import { understandingGateConfirmButtonLabel } from "../lib/poju/understanding-gate-reply";
import { d1ProvesReadyNoQuestion } from "../lib/poju/decision-intake/fresh-session-bootstrap";
import { pivotChatCopy } from "../lib/poju/pivot-chat-copy";
import {
  finalizeClarificationClaimsForDurableCommit,
  runAdaptiveQuestionTurn,
  type AdaptiveTurnTestHooks,
} from "../lib/poju/decision-intake/adaptive-turn";
import {
  bindConflictClarificationToPlan,
  clarificationQuestionText,
  sameFactIdMembership,
} from "../lib/poju/decision-intake/conflict-clarification";
import {
  REPORT_INFORMATION_NEEDS,
  reportInformationNeedById,
} from "../lib/poju/decision-intake/report-information-needs.v1";
import { evaluatePrimaryNeedStructuralEligibility } from "../lib/poju/decision-intake/report-need-primary-contract";
import type { AdaptiveTurnResult } from "../lib/poju/decision-intake/types";
import type { LightInterviewRequest } from "../lib/poju/decision-intake/light-interview";
import type { PrimaryQaLunaCaller } from "../lib/poju/decision-intake/primary-qa-model";
import type { POJUSessionState } from "../lib/poju/types";
import type { QaGptLunaJsonCallInput } from "../lib/poju/qa-gpt-luna/call-json";
import type {
  QaPersonalFeatureArtifact,
  QaPersonalFeatureLunaCaller,
} from "../lib/poju/decision-intake/qa-personal-feature-analysis";
import {
  attachPersonalFeatureMetaToMessage,
  recordFromArtifact,
} from "../lib/poju/decision-intake/personal-feature-analysis-local-store";
import {
  createPersonalFeatureAnalysisBridge,
  getPersonalFeatureAnalysisBridge,
  runWithPersonalFeatureAnalysisBridgeAsync,
  type PersonalFeatureAnalysisBridge,
} from "../lib/poju/decision-intake/personal-feature-analysis-bridge";
import { persistDcLifecycleChange } from "../lib/poju/decision-context/production-dc-lifecycle";
import { shunshiParamsFromBirthInfo } from "../lib/profile/birth-info-utils";
import type { UserProfile } from "../lib/profile/types";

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
const PRIORITIES_NEED = "need:dc:DIR-DEF-PRIORITIES";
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
  sse_collect: Promise<void> | null;
  e1_calls: number;
  old_primary_calls: number;
  last_e1_request: LightInterviewRequest | null;
  last_e1_output: Record<string, unknown> | null;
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
      input.capture.last_e1_output = null;
      return {
        content: input.rawContent,
        model: "offline-e1-stub",
        tokens_used: 0,
        finish_reason: "stop" as const,
        provider: null,
      };
    }
    const statement = parsed.current_message?.text ?? "";
    const output = input.buildOutput(parsed, statement);
    input.capture.last_e1_output = isPlainObject(output) ? output : null;
    return fixture.fakeLunaResult(output);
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

function installChatFetchProbe(
  capture: CapturedRouteTurn,
  options?: {
    asyncSse?: boolean;
    captureForBody?: (
      body: Record<string, unknown> | null,
    ) => CapturedRouteTurn;
  },
): () => void {
  const originalFetch = globalThis.fetch;
  allowedChatFetch = true;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/poju/chat")) {
      let parsedBody: Record<string, unknown> | null = null;
      if (typeof init?.body === "string") {
        try {
          const parsed = JSON.parse(init.body) as unknown;
          parsedBody = isPlainObject(parsed) ? parsed : null;
        } catch {
          parsedBody = null;
        }
      }
      const target = options?.captureForBody
        ? options.captureForBody(parsedBody)
        : capture;
      target.request_url = url;
      target.request_body = parsedBody;
      const req = new Request(url.startsWith("http") ? url : `http://localhost${url}`, {
        method: init?.method ?? "POST",
        headers: init?.headers,
        body: init?.body,
        signal: init?.signal,
      });
      const res = await postChat(req);
      const clone = res.clone();
      if (options?.asyncSse) {
        target.sse_collect = clone.text().then((text) => {
          target.sse_frames = parseSseFrames(text);
        });
        return res;
      }
      target.sse_frames = parseSseFrames(await clone.text());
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
  profile?: UserProfile | null;
  claimed_stored_profile_id?: string | null;
  onPrimaryComplete?: (success: AuthoritativeChatClientSuccess) => void;
  onPersonalAnalysisEvent?: NonNullable<
    Parameters<typeof submitAuthoritativeChatTurn>[0]["onPersonalAnalysisEvent"]
  >;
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
    profile: input.profile,
    userProfile: input.profile,
    claimed_stored_profile_id: input.claimed_stored_profile_id,
    onPrimaryComplete: input.onPrimaryComplete,
    onPersonalAnalysisEvent: input.onPersonalAnalysisEvent,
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
  profile?: UserProfile | null;
  claimed_stored_profile_id?: string | null;
  onPrimaryComplete?: (success: AuthoritativeChatClientSuccess) => void;
  onPersonalAnalysisEvent?: NonNullable<
    Parameters<typeof submitAuthoritativeChatTurn>[0]["onPersonalAnalysisEvent"]
  >;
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
    profile: input.profile,
    userProfile: input.profile,
    claimed_stored_profile_id: input.claimed_stored_profile_id,
    onPrimaryComplete: input.onPrimaryComplete,
    onPersonalAnalysisEvent: input.onPersonalAnalysisEvent,
  });
}

async function withIsolatedRoute<T>(
  hooks: AdaptiveTurnTestHooks,
  capture: CapturedRouteTurn,
  fn: () => Promise<T>,
  store: SessionAuthorityStore = createMemorySessionAuthorityStore(),
): Promise<T> {
  const restoreFetch = installChatFetchProbe(capture);
  try {
    return await runWithSessionAuthorityStore(store, () =>
      runWithAuthoritativeChatTestHooks(hooks, fn),
    );
  } finally {
    restoreFetch();
  }
}

function wrapMemoryStoreWithIntakeCasOutage(input: {
  armed: { current: boolean };
  sessionId: { current: string };
  expectedRevision: number;
  turnId: string;
  log: Array<Record<string, unknown>>;
  hits: { count: number };
}): SessionAuthorityStore {
  const inner = createMemorySessionAuthorityStore();
  return {
    get: (sessionId) => inner.get(sessionId),
    createNx: (record) => inner.createNx(record),
    compareAndSet: (sessionId, expectedRevision, next, opts) =>
      inner.compareAndSet(sessionId, expectedRevision, next, opts),
    compareAndSetDetailed: async (sessionId, expectedRevision, next, opts) => {
      input.log.push({
        sessionId,
        expectedRevision,
        intakeCommit: opts?.intakeCommit === true,
        last_committed_turn_id: next.last_committed_turn_id,
      });
      if (
        input.armed.current &&
        sessionId === input.sessionId.current &&
        expectedRevision === input.expectedRevision &&
        opts?.intakeCommit === true &&
        next.last_committed_turn_id === input.turnId
      ) {
        input.hits.count += 1;
        throw new SessionPersistenceUnavailableError("e3a_injected_store_outage");
      }
      return inner.compareAndSetDetailed(sessionId, expectedRevision, next, opts);
    },
  };
}

function wrapMemoryStoreWithIntakeCasOutageLive(input: {
  armed: { current: boolean };
  sessionId: { current: string };
  expectedRevision: { current: number };
  turnId: string;
  log: Array<Record<string, unknown>>;
  hits: { count: number };
}): SessionAuthorityStore {
  const inner = createMemorySessionAuthorityStore();
  return {
    get: (sessionId) => inner.get(sessionId),
    createNx: (record) => inner.createNx(record),
    compareAndSet: (sessionId, expectedRevision, next, opts) =>
      inner.compareAndSet(sessionId, expectedRevision, next, opts),
    compareAndSetDetailed: async (sessionId, expectedRevision, next, opts) => {
      input.log.push({
        sessionId,
        expectedRevision,
        intakeCommit: opts?.intakeCommit === true,
        last_committed_turn_id: next.last_committed_turn_id,
      });
      if (
        input.armed.current &&
        sessionId === input.sessionId.current &&
        expectedRevision === input.expectedRevision.current &&
        opts?.intakeCommit === true &&
        next.last_committed_turn_id === input.turnId
      ) {
        input.hits.count += 1;
        throw new SessionPersistenceUnavailableError("e2d_fu_injected_store_outage");
      }
      return inner.compareAndSetDetailed(sessionId, expectedRevision, next, opts);
    },
  };
}

function emptyCapture(): CapturedRouteTurn {
  return {
    request_url: "",
    request_body: null,
    sse_frames: [],
    sse_collect: null,
    e1_calls: 0,
    old_primary_calls: 0,
    last_e1_request: null,
    last_e1_output: null,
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

function e3aBareRole(role: string): string {
  return fixture.bareLightInterviewRole(role);
}

function e3aRoleFilled(session: POJUSessionState, role: string): boolean {
  const present = presentFactRoles(session);
  const bare = e3aBareRole(role);
  if (present.has(role) || present.has(bare)) return true;
  for (const item of present) {
    if (e3aBareRole(item) === bare) return true;
  }
  return false;
}

function e3aBareRoleList(roles: readonly string[]): string[] {
  return [...new Set(roles.map((role) => e3aBareRole(role)))].sort();
}

function e3aRoundStringList(
  round: Record<string, unknown>,
  key: string,
): string[] {
  const value = round[key];
  if (!Array.isArray(value)) return [];
  return value.filter((role): role is string => typeof role === "string");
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

const E2C_MARCUS_PROFILE_ID = "prof_e2c_marcus_chicago";
const E2C_PFA_PLAIN =
  "You tend to keep a workable fallback before changing course.";

type E2CAnalysisEvent = {
  type: string;
  source_turn_id: string | null;
  analysis_id: string | null;
  attempt_id: string | null;
  assistant_message_id: string | null;
  status: string;
  artifact?: unknown;
  reason?: string | null;
};

type E2CTurnEvidence = {
  primary: AuthoritativeChatClientSuccess | null;
  analysis: E2CAnalysisEvent[];
  order: string[];
};

type E2CReleaseGate = {
  promise: Promise<void>;
  release: () => void;
  readonly released: boolean;
};

type E2CEnteredGate = {
  promise: Promise<void>;
  mark: () => void;
  readonly entered: boolean;
};

type E2CPfaTally = {
  calls: number;
  usersByTurn: Map<string, Record<string, unknown>>;
};

function createE2CReleaseGate(): E2CReleaseGate {
  let released = false;
  let resolve!: () => void;
  const promise = new Promise<void>((next) => {
    resolve = next;
  });
  return {
    promise,
    release: () => {
      if (released) return;
      released = true;
      resolve();
    },
    get released() {
      return released;
    },
  };
}

function createE2CEnteredGate(): E2CEnteredGate {
  let entered = false;
  let resolve!: () => void;
  const promise = new Promise<void>((next) => {
    resolve = next;
  });
  return {
    promise,
    mark: () => {
      if (entered) return;
      entered = true;
      resolve();
    },
    get entered() {
      return entered;
    },
  };
}

function createE2CTurnEvidence(): {
  evidence: E2CTurnEvidence;
  primaryReady: Promise<AuthoritativeChatClientSuccess>;
  onPrimaryComplete: (success: AuthoritativeChatClientSuccess) => void;
  onPersonalAnalysisEvent: (event: E2CAnalysisEvent) => void;
} {
  const evidence: E2CTurnEvidence = {
    primary: null,
    analysis: [],
    order: [],
  };
  let resolvePrimary!: (success: AuthoritativeChatClientSuccess) => void;
  const primaryReady = new Promise<AuthoritativeChatClientSuccess>((resolve) => {
    resolvePrimary = resolve;
  });
  return {
    evidence,
    primaryReady,
    onPrimaryComplete: (success) => {
      evidence.primary = success;
      evidence.order.push("primary_complete");
      resolvePrimary(success);
    },
    onPersonalAnalysisEvent: (event) => {
      evidence.analysis.push({
        type: event.type,
        source_turn_id: event.source_turn_id,
        analysis_id: event.analysis_id,
        attempt_id: event.attempt_id,
        assistant_message_id: event.assistant_message_id,
        status: event.status,
        artifact: event.artifact,
        reason: event.reason,
      });
      evidence.order.push(event.type);
    },
  };
}

async function waitAbortable(
  promise: Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (!signal) {
    await promise;
    return;
  }
  if (signal.aborted) {
    const err = new Error("aborted");
    err.name = "AbortError";
    throw err;
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      const err = new Error("aborted");
      err.name = "AbortError";
      reject(err);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

async function waitUntil(pred: () => boolean, label: string): Promise<void> {
  if (pred()) return;
  await waitWithWatchdog(
    new Promise<void>((resolve) => {
      const tick = () => {
        if (pred()) {
          resolve();
          return;
        }
        setImmediate(tick);
      };
      tick();
    }),
    label,
  );
}

async function waitWithWatchdog<T>(
  promise: Promise<T>,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label}_watchdog`)), 20000);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function buildMarcusChicagoProfile(): UserProfile {
  const birth = {
    year: 1991,
    month: 8,
    day: 14,
    hour_period: "chen" as const,
    hour: 7,
    minute: 42,
    gender: "M" as const,
    timezone: "America/Chicago",
    birth_location: {
      name: "Chicago, Illinois, USA",
      latitude: 41.8781,
      longitude: -87.6298,
      timezone: "America/Chicago",
      use_defaults: false,
    },
  };
  const params = shunshiParamsFromBirthInfo(birth);
  assert.equal(params.hour, 7);
  assert.equal(params.minute, 42);
  assert.equal(birth.timezone, "America/Chicago");
  assert.equal(birth.birth_location.timezone, "America/Chicago");
  const chart = getBaziChart({
    year: params.year,
    month: params.month,
    day: params.day,
    hour: params.hour,
    minute: params.minute,
    gender: params.gender,
    city: params.city,
    latitude: params.latitude,
    longitude: params.longitude,
    standardMeridian: params.standardMeridian,
    useTrueSolarTime: true,
    sect: 1,
  });
  const pillars = chart.八字?.柱位详细;
  return {
    id: E2C_MARCUS_PROFILE_ID,
    birth,
    bazi: {
      yearPillar: pillars?.年柱?.干支 ?? "?",
      monthPillar: pillars?.月柱?.干支 ?? "?",
      dayPillar: pillars?.日柱?.干支 ?? "?",
      hourPillar: pillars?.时柱?.干支 ?? "?",
    },
    diagnosis: {
      dayMaster: chart.八字?.日主 ?? "?",
      favorableElements: [String(chart.八字?.五行分值?.日主五行 ?? "unknown")],
      challengingElements: [],
      patternSummary: `day master ${chart.八字?.日主 ?? "?"}`,
    },
    createdAt: Date.now(),
    updatedAt: Date.now(),
    source: "shunshi",
    used_true_solar_time: params.usedTrueSolarTime,
  };
}

async function prepareFreshChartSession(
  label: string,
  profile: UserProfile,
): Promise<{
  record: Awaited<ReturnType<typeof initializeAuthoritativeSession>>;
  session: POJUSessionState;
  revision: number;
}> {
  const record = await initializeAuthoritativeSession({
    original_question: fixture.MARCUS_PUBLIC_FIRST,
    device_id: `dev_e2c_${label}`,
    selected_stored_profile_id: profile.id,
  });
  await fixture.setDi21DateClock(fixture.DI21_SYNTH_NOW);
  const session = {
    ...record.session_snapshot,
    session_id: record.session_id,
    session_revision: record.revision,
  };
  return { record, session, revision: record.revision };
}

function d1ChartHooks(
  lunaCaller: PrimaryQaLunaCaller,
  pfaCaller: QaPersonalFeatureLunaCaller,
  capture: CapturedRouteTurn,
): AdaptiveTurnTestHooks {
  return {
    lightInterviewPrimaryE1: {
      lunaCaller,
      personalFeatureLunaCaller: pfaCaller,
    },
    primaryQaLunaCaller: createRejectingOldPrimaryCaller(capture),
    lightInterviewDeliveryPolicy: createLightInterviewDeliveryPolicyHook(),
    lightInterviewD1Candidate: fixture.createLightInterviewD1CandidateHook(),
  };
}

function assertLowestSubstitutesInstalled(hooks: AdaptiveTurnTestHooks): void {
  assert.equal(typeof hooks.lightInterviewPrimaryE1?.lunaCaller, "function");
  assert.equal(
    typeof hooks.lightInterviewPrimaryE1?.personalFeatureLunaCaller,
    "function",
  );
}

function assertE1RequestHasNoChartOrPfa(request: LightInterviewRequest): void {
  const raw = JSON.stringify(request);
  for (const marker of [
    '"structured"',
    '"allowed_term_manifest"',
    '"ziwei_closed_set"',
    '"plain_analysis"',
    '"basis_segments"',
    '"personal_feature"',
    '"four_pillars"',
  ]) {
    assert.equal(
      raw.includes(marker),
      false,
      `E1 request must not include ${marker}`,
    );
  }
}

function assertPfaReceivedCompleteProfile(
  user: Record<string, unknown>,
  turnId: string,
): void {
  assert.equal(isPlainObject(user.turn) ? user.turn.source_turn_id : null, turnId);
  const profile = isPlainObject(user.personal_profile)
    ? user.personal_profile
    : null;
  assert.ok(profile, "PFA must receive personal_profile");
  assert.equal(profile?.status, "available");
  const structured = isPlainObject(profile?.structured)
    ? profile.structured
    : null;
  assert.ok(structured, "PFA must receive structured chart");
  assert.equal(typeof structured?.day_master, "string");
  assert.ok(String(structured?.day_master ?? "").trim().length > 0);
  assert.ok(isPlainObject(structured?.four_pillars), "PFA structured four_pillars");
  assert.ok(
    isPlainObject(profile?.semantic_interpretation),
    "PFA must receive semantic_interpretation",
  );
  assert.ok(
    Array.isArray(profile?.allowed_term_manifest) &&
      profile.allowed_term_manifest.length > 0,
    "PFA must receive allowed_term_manifest",
  );
}

function pfaAvailableFromUser(user: Record<string, unknown>): Record<string, unknown> {
  const profile = isPlainObject(user.personal_profile)
    ? user.personal_profile
    : {};
  const manifest = Array.isArray(profile.allowed_term_manifest)
    ? profile.allowed_term_manifest
    : [];
  const terms = manifest.filter(
    (row): row is { term_id: string; source_fields: string[] } =>
      isPlainObject(row) &&
      typeof row.term_id === "string" &&
      Array.isArray(row.source_fields) &&
      row.source_fields.every((field) => typeof field === "string") &&
      row.source_fields.length > 0,
  );
  const preferred =
    terms.find(
      (row) =>
        row.term_id === "day_master" &&
        row.source_fields.includes("structured.day_master"),
    ) ?? terms[0];
  if (!preferred) {
    throw new Error("e2c_pfa_manifest_missing_usable_term");
  }
  const field = preferred.source_fields[0]!;
  return {
    status: "available",
    plain_analysis: E2C_PFA_PLAIN,
    basis_segments: [
      { type: "text", text: "This reading uses " },
      {
        type: "term",
        term_id: preferred.term_id,
        source_fields: [field],
      },
      { type: "text", text: " from the local chart." },
    ],
    source_fields: [field],
    analysis_notes: [],
  };
}

function createChartE1Caller(input: {
  tally: CapturedRouteTurn;
  buildOutput: (request: LightInterviewRequest, statement: string) => unknown;
  enteredByTurn?: Map<string, E2CEnteredGate>;
  holdByTurn?: Map<string, E2CReleaseGate>;
}): PrimaryQaLunaCaller {
  return async (call: QaGptLunaJsonCallInput) => {
    input.tally.e1_calls += 1;
    const userText = call.messages.find((row) => row.role === "user")?.content ?? "";
    const parsed = JSON.parse(userText) as LightInterviewRequest;
    input.tally.last_e1_request = parsed;
    assertE1RequestHasNoChartOrPfa(parsed);
    const turnId = parsed.current_message?.id ?? "";
    input.enteredByTurn?.get(turnId)?.mark();
    const hold = input.holdByTurn?.get(turnId);
    if (hold) {
      await waitAbortable(hold.promise, call.signal);
    }
    const statement = parsed.current_message?.text ?? "";
    return fixture.fakeLunaResult(input.buildOutput(parsed, statement));
  };
}

function createChartPfaCaller(input: {
  tally: E2CPfaTally;
  enteredByTurn?: Map<string, E2CEnteredGate>;
  holdByTurn?: Map<string, E2CReleaseGate>;
  returnedByTurn?: Map<string, E2CEnteredGate>;
  throwError?: string;
}): QaPersonalFeatureLunaCaller {
  return async (call: QaGptLunaJsonCallInput) => {
    input.tally.calls += 1;
    const userText = call.messages.find((row) => row.role === "user")?.content ?? "";
    const parsed = JSON.parse(userText) as Record<string, unknown>;
    const turn = isPlainObject(parsed.turn) ? parsed.turn : {};
    const turnId = typeof turn.source_turn_id === "string" ? turn.source_turn_id : "";
    input.tally.usersByTurn.set(turnId, parsed);
    input.enteredByTurn?.get(turnId)?.mark();
    if (input.throwError) {
      throw new Error(input.throwError);
    }
    const hold = input.holdByTurn?.get(turnId);
    if (hold) {
      await waitAbortable(hold.promise, call.signal);
    }
    const output = pfaAvailableFromUser(parsed);
    input.returnedByTurn?.get(turnId)?.mark();
    return fixture.fakeLunaResult(output);
  };
}

function e2cOpeningOrOrdinaryOutput(
  request: LightInterviewRequest,
  statement: string,
): unknown {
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
}

function assertUploadedMarcusBirth(body: Record<string, unknown> | null): void {
  assert.ok(body, "chart turn must upload a chat body");
  const profile = isPlainObject(body?.profile) ? body.profile : null;
  assert.ok(profile, "chart turn must upload UserProfile");
  assert.equal(profile?.id, E2C_MARCUS_PROFILE_ID);
  const birth = isPlainObject(profile?.birth) ? profile.birth : null;
  assert.ok(birth, "uploaded profile must keep birth");
  assert.equal(birth?.year, 1991);
  assert.equal(birth?.month, 8);
  assert.equal(birth?.day, 14);
  assert.equal(birth?.hour, 7);
  assert.equal(birth?.minute, 42);
  assert.equal(birth?.gender, "M");
  assert.equal(birth?.timezone, "America/Chicago");
  const location = isPlainObject(birth?.birth_location)
    ? birth.birth_location
    : null;
  assert.equal(location?.timezone, "America/Chicago");
  assert.equal(location?.name, "Chicago, Illinois, USA");
  assert.equal(body?.claimed_stored_profile_id, E2C_MARCUS_PROFILE_ID);
}

function assertNoPfaLeak(input: {
  session: POJUSessionState;
  requestBody?: Record<string, unknown> | null;
}): void {
  const sessionRaw = JSON.stringify(input.session);
  assert.equal(sessionRaw.includes(E2C_PFA_PLAIN), false);
  assert.equal(
    JSON.stringify(input.session.decision_context?.reality_facts ?? []).includes(
      E2C_PFA_PLAIN,
    ),
    false,
  );
  assert.equal(
    String(
      input.session.decision_understanding?.last_sent_question?.question_text ?? "",
    ).includes(E2C_PFA_PLAIN),
    false,
  );
  if (input.requestBody) {
    assert.equal(JSON.stringify(input.requestBody).includes(E2C_PFA_PLAIN), false);
  }
  assert.equal(input.session.main_delivery_done, false);
  assert.equal(input.session.pending_decision_report_job_id ?? null, null);
}

function assertAvailablePfaEvent(input: {
  event: E2CAnalysisEvent;
  sourceTurnId: string;
  assistantMessageId: string | null;
  attemptId: string | null;
}): void {
  assert.equal(input.event.type, "personal_analysis_completed");
  assert.equal(input.event.status, "available");
  assert.equal(input.event.source_turn_id, input.sourceTurnId);
  assert.equal(input.event.assistant_message_id, input.assistantMessageId);
  assert.equal(input.event.attempt_id, input.attemptId);
  const artifact = isPlainObject(input.event.artifact)
    ? input.event.artifact
    : null;
  assert.ok(artifact, "completed PFA must carry a real parser artifact");
  assert.equal(artifact?.status, "available");
  assert.equal(artifact?.plain_analysis, E2C_PFA_PLAIN);
  assert.equal(typeof artifact?.basis_text, "string");
  assert.ok(String(artifact?.basis_text ?? "").trim().length > 0);
  assert.ok(Array.isArray(artifact?.basis_segments));
  const terms = (artifact?.basis_segments as unknown[]).filter(
    (row) => isPlainObject(row) && row.type === "term",
  );
  assert.ok(terms.length > 0, "available PFA must keep legal term segments");
  assert.ok(Array.isArray(artifact?.source_fields));
  assert.ok((artifact?.source_fields as unknown[]).length > 0);
}

async function withIsolatedRouteAsync<T>(
  hooks: AdaptiveTurnTestHooks,
  capture: CapturedRouteTurn,
  fn: () => Promise<T>,
  options?: {
    captureForBody?: (
      body: Record<string, unknown> | null,
    ) => CapturedRouteTurn;
  },
): Promise<T> {
  assertLowestSubstitutesInstalled(hooks);
  const restoreFetch = installChatFetchProbe(capture, {
    asyncSse: true,
    captureForBody: options?.captureForBody,
  });
  try {
    return await runWithSessionAuthorityStore(createMemorySessionAuthorityStore(), () =>
      runWithAuthoritativeChatTestHooks(hooks, fn),
    );
  } finally {
    restoreFetch();
  }
}

async function finishAsyncCapture(capture: CapturedRouteTurn): Promise<void> {
  if (capture.sse_collect) await capture.sse_collect;
}

function releaseE2CGates(
  holds: Array<Map<string, E2CReleaseGate> | undefined>,
): void {
  for (const map of holds) {
    if (!map) continue;
    for (const gate of map.values()) gate.release();
  }
}

async function settleE2CSubmit(pending: Promise<unknown> | null): Promise<void> {
  if (!pending) return;
  try {
    await pending;
  } catch {
    /* failure cleanup must still drain the real stream */
  }
}

async function finishE2CCaptures(
  captures: Array<CapturedRouteTurn | undefined>,
): Promise<void> {
  for (const capture of captures) {
    if (!capture) continue;
    try {
      await finishAsyncCapture(capture);
    } catch {
      /* clone collect failure must not leave the isolated probe hanging */
    }
  }
}

type BridgeForwardCapture = {
  source_turn_id: string | null;
  testLunaCaller: QaPersonalFeatureLunaCaller | undefined;
};

function emptyOpeningCapture(): NonNullable<
  AdaptiveTurnTestHooks["lightInterviewOpeningCapture"]
> {
  return {
    light_output: null,
    primary_parse_ok: false,
    volunteered_evidence: [],
    e1_ok: false,
  };
}

function adaptiveTurnDiagnostic(result: AdaptiveTurnResult): Record<string, unknown> {
  return {
    outcome: result.outcome,
    persist_error: result.persist_error ?? null,
    ask_error: result.ask_error ?? null,
    plan_id: result.plan?.plan_id ?? null,
    authorized_question: result.authorized_question,
    readiness: result.understanding?.readiness ?? null,
  };
}

function assertNoChartSession(session: POJUSessionState, label: string): void {
  const profile = session.personal_analysis_profile ?? null;
  if (profile == null) return;
  assert.equal(
    profile.source,
    "unavailable",
    `${label}: no-chart profile source must be unavailable`,
  );
  assert.equal(
    profile.birth_present,
    false,
    `${label}: no-chart profile must not have birth data`,
  );
  assert.equal(
    profile.profile_id,
    null,
    `${label}: no-chart profile_id must be null`,
  );
  assert.equal(
    profile.profile_hash,
    null,
    `${label}: no-chart profile_hash must be null`,
  );
  assert.equal(
    profile.bazi_engine,
    null,
    `${label}: no-chart bazi_engine must be null`,
  );
  assert.equal(
    profile.ziwei_engine,
    null,
    `${label}: no-chart ziwei_engine must be null`,
  );
  assert.equal(
    profile.data_availability?.bazi,
    "missing",
    `${label}: no-chart bazi availability must be missing`,
  );
  assert.equal(
    profile.data_availability?.ziwei,
    "missing",
    `${label}: no-chart ziwei availability must be missing`,
  );
}

async function captureUnattachedOpeningDraft(label: string): Promise<{
  session: POJUSessionState;
  sourceTurnId: string;
  statement: string;
}> {
  const record = await initializeAuthoritativeSession({
    original_question: fixture.MARCUS_PUBLIC_FIRST,
    device_id: `dev_e2c_${label}`,
  });
  await fixture.setDi21DateClock(fixture.DI21_SYNTH_NOW);
  const sourceTurnId = `${record.session_id}_open`;
  const opening = await fixture.captureLightSpecialOpening({
    label: `${label}_open`,
    statement: fixture.MARCUS_PUBLIC_FIRST,
    locale: "en",
    sessionId: record.session_id,
    sourceTurnId,
    deliveryReadiness: true,
    injectOutput: ({ request, statement, locale }) =>
      fixture.d1BuildOpeningSyntheticTurn({
        request,
        statement,
        locale,
        volunteeredOpening: true,
      }),
  });
  if (opening.constructor_error || !opening.session) {
    throw new Error(
      `${label}_opening_draft_failed:${opening.constructor_error ?? "no_session"}:${JSON.stringify({
        outcome: opening.turn_result,
        persist_error: opening.persist_error,
        plan: opening.plan?.plan_id ?? null,
      })}`,
    );
  }
  const session = cloneJson(opening.session);
  assert.equal(
    session.decision_context?.status ?? null,
    "draft",
    `${label}: captured opening must keep a real draft DC`,
  );
  assert.ok(session.decision_blueprint, `${label}: captured opening must keep Blueprint`);
  assert.equal(
    session.decision_understanding?.last_sent_question ?? null,
    null,
    `${label}: unattached opening must not have an actually sent question`,
  );
  assert.equal(
    (session.messages ?? []).filter((row) => row.role === "assistant").length,
    0,
    `${label}: unattached opening must not attach an assistant send`,
  );
  assertNoChartSession(session, label);
  return {
    session,
    sourceTurnId,
    statement: fixture.MARCUS_PUBLIC_FIRST,
  };
}

async function runAdaptiveWithObservedBridge<T>(input: {
  kicks: BridgeForwardCapture[];
  label: string;
  run: () => Promise<T>;
}): Promise<T> {
  const observedBridge: PersonalFeatureAnalysisBridge =
    createPersonalFeatureAnalysisBridge();
  const originalBegin = observedBridge.beginParallel.bind(observedBridge);
  observedBridge.beginParallel = (beginInput) => {
    input.kicks.push({
      source_turn_id: beginInput.source_turn_id ?? null,
      testLunaCaller: beginInput.testLunaCaller,
    });
    originalBegin(beginInput);
  };
  return runWithPersonalFeatureAnalysisBridgeAsync(observedBridge, async () => {
    assert.equal(
      getPersonalFeatureAnalysisBridge(),
      observedBridge,
      `${input.label}: request-scoped bridge identity must equal the observed instance`,
    );
    try {
      return await input.run();
    } finally {
      await observedBridge.drainForSse();
    }
  });
}

function assertExactObservedKick(input: {
  kicks: BridgeForwardCapture[];
  sourceTurnId: string;
  expectedCaller: QaPersonalFeatureLunaCaller | undefined;
  result: AdaptiveTurnResult;
  label: string;
}): void {
  assert.equal(
    input.kicks.length,
    1,
    `${input.label}: adaptive turn must produce exactly one real PFA kick ${JSON.stringify({
      kicks: input.kicks.map((row) => ({
        source_turn_id: row.source_turn_id,
        forwarded: row.testLunaCaller != null,
      })),
      ...adaptiveTurnDiagnostic(input.result),
    })}`,
  );
  assert.equal(
    input.kicks[0]?.source_turn_id,
    input.sourceTurnId,
    `${input.label}: kicked source_turn_id must match the adaptive turn`,
  );
  assert.equal(
    input.kicks[0]?.testLunaCaller,
    input.expectedCaller,
    `${input.label}: forwarded PFA caller must match the installed substitute by reference`,
  );
}

const E3A_OLD_CONFIRM_PROMPT = "如果以上理解正确，请回复确认";
const E3A_MISLEADING_READY = [
  "当前关键信息已足够",
  "可以生成报告",
  "信息已经充分",
];

type E3AOpeningSpec = {
  statement: string;
  volunteeredOpening: boolean;
  claims?: ReadonlyArray<{
    role: string;
    quote: string;
    kind?: "reality_fact" | "constraint";
  }>;
};

type E3ATrajectory = {
  session: POJUSessionState;
  revision: number;
  questions: number;
  answers: number;
  e1_calls: number;
  old_primary_calls: number;
  lastTurnId: string;
  lastStatement: string;
  planIds: string[];
  rounds: Array<Record<string, unknown>>;
};

function e3aOpeningOrOrdinaryOutput(input: {
  request: LightInterviewRequest;
  statement: string;
  opening: E3AOpeningSpec;
}): unknown {
  if (input.request.init_only) {
    return fixture.d1BuildOpeningSyntheticTurn({
      request: input.request,
      statement: input.statement,
      locale: "en",
      volunteeredOpening: input.opening.volunteeredOpening,
      claims: input.opening.claims,
    });
  }
  const pendingNeed = input.request.last_question?.need_ids ?? [];
  const pendingRole = input.request.last_question?.role_codes ?? [];
  const answer = ordinaryAnswerForPending(
    {
      need_ids: pendingNeed,
      fact_role_codes: pendingRole,
      question_text: input.request.last_question?.text ?? "",
    },
    input.statement,
  );
  return fixture.d1BuildOrdinarySyntheticTurn({
    request: input.request,
    statement: input.statement,
    locale: "en",
    classification: "clear_answer",
    protectionKind: "valid_answer",
    changes: answer.changes,
    authorizedNeedIds: pendingNeed,
    authorizedRoleCodes: pendingRole,
  });
}

function e3aHooks(
  opening: E3AOpeningSpec,
  capture: CapturedRouteTurn,
): AdaptiveTurnTestHooks {
  return d1Hooks(
    createE1Caller({
      capture,
      buildOutput: (request, statement) =>
        e3aOpeningOrOrdinaryOutput({ request, statement, opening }),
    }),
    capture,
  );
}

type E2DRouteState = {
  session: POJUSessionState;
  revision: number;
};

type E2DTurnPlan = {
  classification: string;
  protectionKind: string;
  changes: Array<Record<string, unknown>>;
  unresolvedAspects?: string[];
  statement: string;
};

function e2dHooks(
  capture: CapturedRouteTurn,
  buildOutput: (request: LightInterviewRequest, statement: string) => unknown,
): AdaptiveTurnTestHooks {
  return {
    lightInterviewPrimaryE1: {
      lunaCaller: createE1Caller({ capture, buildOutput }),
    },
    primaryQaLunaCaller: createRejectingOldPrimaryCaller(capture),
    lightInterviewDeliveryPolicy: createLightInterviewDeliveryPolicyHook(),
    lightInterviewD1Candidate: fixture.createLightInterviewD1CandidateHook(),
  };
}

function e2dIncompleteHooks(capture: CapturedRouteTurn): AdaptiveTurnTestHooks {
  return {
    lightInterviewPrimaryE1: {
      lunaCaller: createE1Caller({
        capture,
        buildOutput: () => ({}),
      }),
    },
    primaryQaLunaCaller: createRejectingOldPrimaryCaller(capture),
  };
}

function e2dUninjectedHooks(capture: CapturedRouteTurn): AdaptiveTurnTestHooks {
  return {
    primaryQaLunaCaller: createOldPrimaryCaller(capture),
  };
}

function e2dResetCapture(capture: CapturedRouteTurn): void {
  capture.request_url = "";
  capture.request_body = null;
  capture.sse_frames = [];
  capture.sse_collect = null;
  capture.e1_calls = 0;
  capture.old_primary_calls = 0;
  capture.last_e1_request = null;
  capture.last_e1_output = null;
  capture.last_old_user = null;
}

function e2dLastRole(session: POJUSessionState): string {
  const role = session.decision_understanding?.last_sent_question?.fact_role_codes?.[0];
  if (!role) {
    throw new Error("e2d_precondition_blocked:missing_last_sent_role");
  }
  return role;
}

function e2dLocatedChange(input: {
  statement: string;
  quote: string;
  role: string;
  certainty: string;
}): Record<string, unknown> {
  const offsets = fixture.quoteOffsetsAgainstTrimmed(input.statement, input.quote);
  const bare = fixture.bareLightInterviewRole(input.role);
  if (bare.includes("constraint")) {
    return {
      kind: "constraint",
      source_quote: input.quote,
      source_start: offsets.source_start,
      source_end: offsets.source_end,
      role_code_hint: input.role,
      certainty: input.certainty,
      text: input.quote,
      constraint_category: "time",
      rigidity: "hard",
    };
  }
  return {
    kind: "reality_fact",
    source_quote: input.quote,
    source_start: offsets.source_start,
    source_end: offsets.source_end,
    role_code_hint: input.role,
    certainty: input.certainty,
    text: input.quote,
  };
}

function e2dOrdinaryOutput(input: {
  request: LightInterviewRequest;
  statement: string;
  classification: string;
  protectionKind: string;
  changes: Array<Record<string, unknown>>;
  unresolvedAspects?: string[];
}): Record<string, unknown> {
  return fixture.d1BuildOrdinarySyntheticTurn({
    request: input.request,
    statement: input.statement,
    locale: "en",
    classification: input.classification,
    protectionKind: input.protectionKind,
    changes: input.changes,
    authorizedNeedIds: input.request.last_question?.need_ids ?? [],
    authorizedRoleCodes: input.request.last_question?.role_codes ?? [],
    unresolvedAspects: input.unresolvedAspects,
  });
}

function e2dSpecialRequest(
  request: LightInterviewRequest,
): Parameters<Fixture["syntheticLightSpecialOutput"]>[0]["request"] {
  return request as Parameters<Fixture["syntheticLightSpecialOutput"]>[0]["request"];
}

function e2dDedicatedStub(
  request: LightInterviewRequest,
  statement: string,
): Record<string, unknown> {
  const specialRequest = e2dSpecialRequest(request);
  const special = specialRequest.special;
  const context = (special?.context ?? {}) as Record<string, unknown>;
  if (special?.mode === "conflict_clarification") {
    const factIds = Array.isArray(context.authorized_fact_ids)
      ? context.authorized_fact_ids.filter(
          (row): row is string => typeof row === "string",
        )
      : [];
    return fixture.syntheticLightSpecialOutput({
      request: specialRequest,
      statement,
      locale: "en",
      conflict_clarification_resolution: {
        conflict_id: typeof context.conflict_id === "string" ? context.conflict_id : "",
        resolution: "select_fact",
        selected_fact_id: factIds[0] ?? null,
        intent_certainty: "explicit",
        evidence_summary: "user explicitly chose the first recorded statement",
      },
    });
  }
  if (special?.mode === "pending_answer") {
    return fixture.syntheticLightSpecialOutput({
      request: specialRequest,
      statement,
      locale: "en",
      classification: "clear_answer",
      protectionKind: "valid_answer",
      pending_answer_resolution: {
        item_id: typeof context.item_id === "string" ? context.item_id : "",
        source_turn_id:
          typeof context.source_turn_id === "string" ? context.source_turn_id : "",
        resolution: "explicit",
        role_code: null,
        evidence_summary: "user confirmed the pending item as definite",
      },
    });
  }
  if (special?.mode === "pending_control") {
    const phase = typeof context.phase === "string" ? context.phase : "";
    if (phase === "awaiting_confirmation") {
      return fixture.syntheticLightSpecialOutput({
        request: specialRequest,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        pending_control_resolution: {
          control_id: typeof context.item_id === "string" ? context.item_id : "",
          control_kind:
            typeof context.control_kind === "string"
              ? context.control_kind
              : "goal_change",
          resolution: "accept",
          intent_certainty: "explicit",
          evidence_summary: "user explicitly accepted the proposed goal",
        },
      });
    }
    const role = request.last_question?.role_codes?.[0];
    return fixture.syntheticLightSpecialOutput({
      request: specialRequest,
      statement,
      locale: "en",
      classification: "clear_answer",
      protectionKind: "valid_answer",
      changes: role
        ? [
            e2dLocatedChange({
              statement,
              quote: statement,
              role,
              certainty: "explicit",
            }),
          ]
        : [],
    });
  }
  return e2dOrdinaryOutput({
    request,
    statement,
    classification: "clear_answer",
    protectionKind: "valid_answer",
    changes: [],
  });
}

type E2DPlanCurrent =
  | E2DTurnPlan
  | { kind: "dedicated" }
  | { kind: "opening" }
  | { kind: "goal_change"; statement: string; quote: string };

function e2dOpeningOrPlannedOutput(input: {
  request: LightInterviewRequest;
  statement: string;
  plan: E2DPlanCurrent;
}): unknown {
  if (input.request.init_only || input.plan.kind === "opening") {
    return fixture.d1BuildOpeningSyntheticTurn({
      request: input.request,
      statement: input.statement,
      locale: "en",
      volunteeredOpening: false,
    });
  }
  if (input.plan.kind === "dedicated") {
    return e2dDedicatedStub(input.request, input.statement);
  }
  if (input.plan.kind === "goal_change") {
    return fixture.syntheticLightSpecialOutput({
      request: e2dSpecialRequest(input.request),
      statement: input.statement,
      locale: "en",
      classification: "goal_change",
      protectionKind: "valid_answer",
      goal_change_target_quote: input.plan.quote,
      askMode: "ask",
      preferredNeedId:
        input.request.inquiry.material_gaps[0] ??
        input.request.last_question?.need_ids?.[0] ??
        fixture.DI21_NEED_CONSTRAINTS,
    });
  }
  return e2dOrdinaryOutput({
    request: input.request,
    statement: input.statement,
    classification: input.plan.classification,
    protectionKind: input.plan.protectionKind,
    changes: input.plan.changes,
    unresolvedAspects: input.plan.unresolvedAspects,
  });
}

function e2dBlock(label: string, detail: Record<string, unknown>): never {
  throw new Error(`${label}:${JSON.stringify(detail)}`);
}

function e2dOpenConflicts(session: POJUSessionState) {
  return (session.decision_context?.conflicts ?? []).filter(
    (row) => row.state === "open",
  );
}

function e2dPendingActive(session: POJUSessionState): boolean {
  const pending = session.pending_answer_resolution;
  return Boolean(
    pending &&
      pending.status === "pending" &&
      (pending.unresolved_items ?? []).length > 0,
  );
}

function e2dControlActive(session: POJUSessionState): boolean {
  const control = session.pending_intake_control;
  return Boolean(
    control &&
      control.status === "pending" &&
      (control.items ?? []).some(
        (item) => item.status === "pending" || item.status === "uncertain",
      ),
  );
}

function e2dFactRecords(session: POJUSessionState) {
  return {
    facts: (session.decision_context?.reality_facts ?? []).map((row) => ({
      fact_id: row.fact_id,
      statement: row.statement,
      source_turn_id: row.source_turn_id,
      user_confirmed: row.user_confirmed ?? false,
      status: row.status ?? null,
    })),
    constraints: (session.decision_context?.constraints ?? []).map((row) => ({
      constraint_id: row.constraint_id,
      statement: row.statement,
      source_turn_id: row.source_turn_id,
      user_confirmed: row.user_confirmed ?? false,
      status: row.status ?? null,
    })),
  };
}

function e2dAsrRecords(session: POJUSessionState) {
  return (session.intake_answer_sources ?? []).map((row) => ({
    source_turn_id: row.source_turn_id,
    raw_user_statement: row.raw_user_statement,
  }));
}

function e2dHistoryRecords(session: POJUSessionState) {
  return (session.messages ?? []).map((row) => ({
    role: row.role,
    client_id: row.client_id ?? null,
    content: row.content,
  }));
}

function e2dDedicatedIdentity(session: POJUSessionState) {
  return {
    open_conflicts: e2dOpenConflicts(session).map((row) => ({
      conflict_id: row.conflict_id,
      state: row.state,
      fact_ids: [...row.fact_ids],
    })),
    last_sent_conflict:
      session.decision_understanding?.last_sent_question?.conflict_clarification ??
      null,
    pending: session.pending_answer_resolution
      ? {
          status: session.pending_answer_resolution.status,
          clarification_plan_id:
            session.pending_answer_resolution.clarification_plan_id ?? null,
          items: (session.pending_answer_resolution.unresolved_items ?? []).map(
            (item) => ({
              item_id: item.item_id,
              source_turn_id: item.source_turn_id,
            }),
          ),
        }
      : null,
    control: session.pending_intake_control
      ? {
          status: session.pending_intake_control.status,
          clarification_plan_id:
            session.pending_intake_control.clarification_plan_id ?? null,
          items: (session.pending_intake_control.items ?? []).map((item) => ({
            item_id: item.item_id,
            kind: item.kind,
            status: item.status,
          })),
        }
      : null,
  };
}

function e2dBudgetSnapshot(session: POJUSessionState) {
  return {
    asked: budgetAsked(session),
    claims: [
      ...(session.decision_understanding?.budget.clarification_claims ?? []),
    ].map((row) => ({
      plan_id: row.plan_id,
      status: row.status,
    })),
  };
}

function e2dFailEvidence(session: POJUSessionState) {
  const assistant = lastAssistant(session);
  const audit = assistant?.meta?.di2_formal_ask_audit as
    | { reason?: string | null }
    | undefined;
  return {
    fail_copy: assistant?.content ?? null,
    m1_fail_closed: assistant?.meta?.m1_fail_closed ?? null,
    m1_outcome: assistant?.meta?.m1_outcome ?? null,
    m1_ask_error: assistant?.meta?.m1_ask_error ?? null,
    m1_persist_error: assistant?.meta?.m1_persist_error ?? null,
    formal_ask_reason: audit?.reason ?? null,
    protection: session.intake_protection ?? null,
  };
}

function e2dObservableFailText(evidence: ReturnType<typeof e2dFailEvidence>): string {
  return [
    evidence.fail_copy,
    evidence.m1_outcome,
    evidence.m1_ask_error,
    evidence.m1_persist_error,
    evidence.formal_ask_reason,
  ]
    .filter((row): row is string => typeof row === "string" && row.length > 0)
    .join(" ");
}

async function e2dStartCollecting(input: {
  label: string;
  capture: CapturedRouteTurn;
}): Promise<E2DRouteState> {
  const prepared = await prepareFreshAuthoritativeSession(input.label);
  const first = await submitFreshFirst({
    session: prepared.session,
    revision: prepared.revision,
    statement: fixture.MARCUS_PUBLIC_FIRST,
    clientTurnId: `${input.label}_first`,
    capture: input.capture,
  });
  assert.equal(first.ok, true, `${input.label}: opening must succeed`);
  assert.equal(input.capture.e1_calls, 1, `${input.label}: opening must call E1 once`);
  assert.equal(
    input.capture.old_primary_calls,
    0,
    `${input.label}: opening must not call old Primary`,
  );
  assert.ok(
    first.session.decision_understanding?.last_sent_question?.question_text,
    `${input.label}: opening must send a real question`,
  );
  return { session: first.session, revision: first.session_revision };
}

async function e2dSubmitOrdinaryAnswer(input: {
  label: string;
  state: E2DRouteState;
  statement: string;
  clientTurnId: string;
  capture: CapturedRouteTurn;
}): Promise<E2DRouteState> {
  const beforeE1 = input.capture.e1_calls;
  const beforeOld = input.capture.old_primary_calls;
  const result = await submitOrdinary({
    prepared: {
      session: input.state.session,
      revision: input.state.revision,
      pending: pendingFromSession(input.state.session),
    },
    statement: input.statement,
    clientTurnId: input.clientTurnId,
    capture: input.capture,
  });
  if (!result.ok) {
    e2dBlock(`${input.label}_ordinary_submit_failed`, {
      assistant: lastAssistant(result.session)?.content ?? null,
      m1: lastAssistant(result.session)?.meta ?? null,
    });
  }
  assert.equal(
    input.capture.e1_calls,
    beforeE1 + 1,
    `${input.label}: ordinary precondition must call E1 once`,
  );
  assert.equal(
    input.capture.old_primary_calls,
    beforeOld,
    `${input.label}: ordinary precondition must not call old Primary`,
  );
  return { session: result.session, revision: result.session_revision };
}

type E2DFuPolicyEvent = {
  phase: "pre_primary_refresh" | "post_dc_rejudge" | "pre_ask_authorization";
  answered_source_turn_id: string | null;
  persist_ok: boolean;
  disposition: string | null;
  continue_ordinary_ask: boolean | null;
  stop_ordinary_ask: boolean | null;
  material_gap_need_ids: string[];
  open_conflict_ids: string[];
  next_question_plan: ReturnType<typeof e2dFuPlanSnap>;
  adaptive_ask_plan: ReturnType<typeof e2dFuPlanSnap>;
};

function e2dFuPlanSnap(
  plan:
    | POJUSessionState["adaptive_ask_plan"]
    | NonNullable<POJUSessionState["decision_understanding"]>["next_question_plan"]
    | null
    | undefined,
) {
  if (!plan) return null;
  return {
    plan_id: plan.plan_id,
    dir_ids: [...(plan.dir_ids ?? [])],
    need_ids: [...(plan.need_ids ?? [])],
    fact_role_codes: [...(plan.fact_role_codes ?? [])],
    collection_mode: plan.collection_mode ?? null,
    question_text: plan.question_text ?? null,
    conflict_clarification: plan.conflict_clarification ?? null,
  };
}

function e2dFuLastSentSnap(session: POJUSessionState) {
  const last = session.decision_understanding?.last_sent_question ?? null;
  if (!last) return null;
  return {
    plan_id: last.plan_id,
    question_text: last.question_text,
    need_ids: [...(last.need_ids ?? [])],
    dir_ids: [...(last.dir_ids ?? [])],
    fact_role_codes: [...(last.fact_role_codes ?? [])],
    turn_id: last.turn_id,
    conflict_clarification: last.conflict_clarification ?? null,
  };
}

function e2dFuFactSnap(session: POJUSessionState) {
  return (session.decision_context?.reality_facts ?? []).map((row) => ({
    fact_id: row.fact_id,
    statement: row.statement,
    source_turn_id: row.source_turn_id,
    fact_roles: [...(row.fact_roles ?? [])],
    related_dir_ids: [...(row.related_dir_ids ?? [])],
    status: row.status ?? null,
    verification_level: row.verification_level ?? null,
    user_confirmed: row.user_confirmed ?? false,
  }));
}

function e2dFuDesiredOutcomeFact(session: POJUSessionState) {
  return (
    (session.decision_context?.reality_facts ?? []).find((fact) =>
      (fact.fact_roles ?? []).some(
        (role) => fixture.bareLightInterviewRole(role) === "desired_outcome",
      ),
    ) ?? null
  );
}

async function e2dFuDiagnoseE2BOpeningSample(): Promise<Record<string, unknown>> {
  const capture = emptyCapture();
  try {
    let evidence: Record<string, unknown> = {};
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
        const prepared = await prepareFreshAuthoritativeSession("e2d_fu_e2b_sample");
        const result = await submitFreshFirst({
          session: prepared.session,
          revision: prepared.revision,
          statement: fixture.MARCUS_PUBLIC_FIRST,
          clientTurnId: "e2d_fu_e2b_sample_first",
          capture,
        });
        const estimate = e2dFuDesiredOutcomeFact(result.session);
        evidence = {
          ok: result.ok,
          e1_calls: capture.e1_calls,
          old_primary_calls: capture.old_primary_calls,
          asked: budgetAsked(result.session),
          last_sent: e2dFuLastSentSnap(result.session),
          estimate: estimate
            ? {
                fact_id: estimate.fact_id,
                statement: estimate.statement,
                verification_level: estimate.verification_level ?? null,
                status: estimate.status ?? null,
                user_confirmed: estimate.user_confirmed ?? false,
                related_dir_ids: [...(estimate.related_dir_ids ?? [])],
              }
            : null,
          assistant: lastAssistant(result.session)?.content ?? null,
        };
      },
    );
    return evidence;
  } catch (err) {
    return {
      thrown: err instanceof Error ? err.message : String(err),
      e1_calls: capture.e1_calls,
      old_primary_calls: capture.old_primary_calls,
    };
  }
}

const E2D_FU_OPENING_STATEMENT =
  "I'm deciding whether to stay in Chicago or accept the Austin offer. I think my only acceptable outcome is staying in Chicago, but I'm not certain yet.";
const E2D_FU_OPENING_QUOTE = "my only acceptable outcome is staying in Chicago";
const E2D_FU_CONTRADICTION_STATEMENT =
  "My only acceptable outcome is relocating to Austin. That conflicts with what I said earlier, and I haven't resolved the conflict.";
const E2D_FU_CONTRADICTION_QUOTE = "My only acceptable outcome is relocating to Austin.";
const E2D_FU_DEDICATED_STATEMENT = "The first statement is the accurate one.";

function e2dFuCandidateHooks(
  capture: CapturedRouteTurn,
  policyEvents?: E2DFuPolicyEvent[],
): AdaptiveTurnTestHooks {
  const innerPolicy = createLightInterviewDeliveryPolicyHook();
  return {
    lightInterviewPrimaryE1: {
      lunaCaller: createE1Caller({
        capture,
        buildOutput: (request, statement) => {
          const special = (
            request as LightInterviewRequest & {
              special?: { mode?: string };
            }
          ).special;
          if (special?.mode) {
            return e2dDedicatedStub(request, statement);
          }
          if (request.init_only) {
            const output = fixture.d1BuildOpeningSyntheticTurn({
              request,
              statement,
              locale: "en",
              volunteeredOpening: true,
              claims: [
                {
                  role: "desired_outcome",
                  quote: E2D_FU_OPENING_QUOTE,
                },
              ],
            });
            if (Array.isArray(output.volunteered_evidence)) {
              output.volunteered_evidence = (
                output.volunteered_evidence as Array<Record<string, unknown>>
              ).map((row) =>
                String(row.role_code ?? "") === "desired_outcome"
                  ? { ...row, certainty: "estimated" }
                  : row,
              );
            }
            const copy = fixture.d1QuestionCopyForNeed(OUTCOME_NEED);
            const next =
              output.next && typeof output.next === "object"
                ? (output.next as Record<string, unknown>)
                : {
                    need_id: OUTCOME_NEED,
                    question: copy.question,
                    reason: "synthetic selected need remains material",
                  };
            next.need_id = OUTCOME_NEED;
            next.question = copy.question;
            output.next = next;
            output.suggestions = copy.suggestions;
            output.need_opinions = [
              {
                need_id: OUTCOME_NEED,
                status: "relevant_now",
                rationale: "synthetic selected need remains material",
              },
            ];
            return output;
          }
          const role = request.last_question?.role_codes?.[0] ?? "";
          return e2dOrdinaryOutput({
            request,
            statement,
            classification: "contradiction",
            protectionKind: "valid_answer",
            changes: role
              ? [
                  e2dLocatedChange({
                    statement,
                    quote: E2D_FU_CONTRADICTION_QUOTE,
                    role,
                    certainty: "explicit",
                  }),
                ]
              : [],
          });
        },
      }),
    },
    primaryQaLunaCaller: createRejectingOldPrimaryCaller(capture),
    lightInterviewDeliveryPolicy: async (input) => {
      const result = await innerPolicy(input);
      policyEvents?.push({
        phase: input.phase,
        answered_source_turn_id: input.answered_source_turn_id,
        persist_ok: input.persist_ok,
        disposition: result?.disposition ?? null,
        continue_ordinary_ask: result?.continue_ordinary_ask ?? null,
        stop_ordinary_ask: result?.stop_ordinary_ask ?? null,
        material_gap_need_ids: [...(result?.material_gap_need_ids ?? [])],
        open_conflict_ids: e2dOpenConflicts(input.session).map(
          (row) => row.conflict_id,
        ),
        next_question_plan: e2dFuPlanSnap(
          input.session.decision_understanding?.next_question_plan,
        ),
        adaptive_ask_plan: e2dFuPlanSnap(input.session.adaptive_ask_plan),
      });
      return result;
    },
    lightInterviewD1Candidate: fixture.createLightInterviewD1CandidateHook(),
  };
}

function e2dFuClaimRows(session: POJUSessionState) {
  return [...(session.decision_understanding?.budget.clarification_claims ?? [])];
}

function e2dFuClaimIdentitySnap(
  session: POJUSessionState | null | undefined,
  planId?: string,
) {
  const rows = [...(session?.decision_understanding?.budget.clarification_claims ?? [])].map((row) => ({
    plan_id: row.plan_id,
    status: row.status,
    claimed_at: row.claimed_at ?? null,
    confirmed_at: row.confirmed_at ?? null,
    released_at: row.released_at ?? null,
    send_event_id: row.send_event_id ?? null,
    boundary_reason: row.boundary_reason ?? null,
  }));
  if (!planId) return rows;
  return rows.filter((row) => row.plan_id === planId);
}

function e2dFuOwnershipBudgetSnap(session: POJUSessionState | null | undefined) {
  const budget = session?.decision_understanding?.budget ?? null;
  if (!budget) return null;
  return {
    session_asked_count: budget.session_asked_count,
    remaining_hard_budget: budget.remaining_hard_budget,
    depth_by_dir: { ...(budget.depth_by_dir ?? {}) },
    ineffective_plan_ids: [...(budget.ineffective_plan_ids ?? [])],
  };
}

function e2dFuBudgetEventSnap(session: POJUSessionState | null | undefined) {
  const budget = session?.decision_understanding?.budget ?? null;
  if (!budget) return null;
  return {
    session_asked_count: budget.session_asked_count,
    hard_budget_limit: budget.hard_budget_limit,
    remaining_hard_budget: budget.remaining_hard_budget,
    clarification_rounds: budget.clarification_rounds ?? null,
    clarification_allowance: budget.clarification_allowance ?? null,
    core_counted_source_turn_ids: [...(budget.core_counted_source_turn_ids ?? [])],
    core_counted_answer_event_ids: [
      ...(budget.core_counted_answer_event_ids ?? []),
    ],
    ineffective_plan_ids: [...(budget.ineffective_plan_ids ?? [])],
    claims: [...(budget.clarification_claims ?? [])].map((row) => ({
      plan_id: row.plan_id,
      status: row.status,
      send_event_id: row.send_event_id ?? null,
    })),
  };
}

function e2dFuSelectedFactId(
  conflict: { resolution?: string | null } | null | undefined,
): string | null {
  const raw = conflict?.resolution?.trim() ?? "";
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { selected_fact_id?: unknown };
    return typeof parsed.selected_fact_id === "string"
      ? parsed.selected_fact_id
      : null;
  } catch {
    return null;
  }
}

function e2dFuUploadedAsrIds(capture: CapturedRouteTurn): string[] {
  const session = capture.request_body?.session;
  if (!session || typeof session !== "object") return [];
  const sources = (session as { intake_answer_sources?: unknown })
    .intake_answer_sources;
  if (!Array.isArray(sources)) return [];
  return sources
    .map((row) =>
      row && typeof row === "object" && "source_turn_id" in row
        ? String((row as { source_turn_id?: unknown }).source_turn_id ?? "")
        : "",
    )
    .filter((id) => id.length > 0);
}

function e2dFuAsrSnap(session: POJUSessionState | null | undefined) {
  return (session?.intake_answer_sources ?? []).map((row) => ({
    source_turn_id: row.source_turn_id,
    turn_kind: row.turn_kind ?? null,
    classification: row.interpretation?.classification ?? null,
    authorized_need_ids: [...(row.authorized_need_ids ?? [])],
    authorized_role_codes: [...(row.authorized_role_codes ?? [])],
    sent_question_id: row.sent_question_id ?? null,
  }));
}

async function assertE2DFuPrivacyShell(
  sessionId: string,
  label: string,
): Promise<void> {
  const server = await requireAuthoritativeSession(sessionId);
  assert.equal(
    server.content_policy ?? "local_private",
    "local_private",
    `${label}: server content_policy`,
  );
  assert.equal(
    server.session_snapshot.decision_understanding ?? null,
    null,
    `${label}: privacy shell must not store DU`,
  );
  assert.equal(
    server.session_snapshot.decision_context ?? null,
    null,
    `${label}: privacy shell must not store DC`,
  );
  assert.deepEqual(
    server.session_snapshot.messages ?? [],
    [],
    `${label}: privacy shell must not store messages`,
  );
  assert.equal(
    (server.session_snapshot.intake_answer_sources ?? []).length,
    0,
    `${label}: privacy shell must not store ASR`,
  );
}

function e2dFuOpeningBlocked(input: {
  opening: Awaited<ReturnType<typeof submitFreshFirst>>;
  capture: CapturedRouteTurn;
  estimate: ReturnType<typeof e2dFuDesiredOutcomeFact>;
  openingAsr: ReturnType<typeof e2dAsrForTurn>;
  openingTurn: string;
}): boolean {
  const openingBindings = [...(input.openingAsr?.volunteered_bindings ?? [])];
  const openingSent = e2dFuLastSentSnap(input.opening.session);
  return (
    !input.opening.ok ||
    input.capture.e1_calls !== 1 ||
    input.capture.old_primary_calls !== 0 ||
    !input.estimate ||
    input.estimate.verification_level !== "user_estimate" ||
    input.estimate.status !== "unverified" ||
    input.estimate.user_confirmed === true ||
    !(input.estimate.related_dir_ids ?? []).includes("DIR-DEF-OUTCOME") ||
    !input.openingAsr ||
    input.openingAsr.raw_user_statement !== E2D_FU_OPENING_STATEMENT ||
    input.openingAsr.turn_kind !== "opening" ||
    openingBindings.length < 1 ||
    !openingBindings.some(
      (row) =>
        fixture.bareLightInterviewRole(row.role_code) === "desired_outcome" &&
        row.source_quote === E2D_FU_OPENING_QUOTE,
    ) ||
    openingSent?.need_ids[0] !== OUTCOME_NEED ||
    !(openingSent?.dir_ids ?? []).includes("DIR-DEF-OUTCOME") ||
    !(openingSent?.fact_role_codes ?? []).some(
      (role) => fixture.bareLightInterviewRole(role) === "desired_outcome",
    ) ||
    budgetAsked(input.opening.session) !== 1 ||
    e2dOpenConflicts(input.opening.session).length !== 0
  );
}

async function e2dFuOpenEstimate(input: {
  label: string;
  capture: CapturedRouteTurn;
  openingTurn: string;
}): Promise<{
  opening: Awaited<ReturnType<typeof submitFreshFirst>>;
  estimate: NonNullable<ReturnType<typeof e2dFuDesiredOutcomeFact>>;
  openingAsr: NonNullable<ReturnType<typeof e2dAsrForTurn>>;
  openingSent: NonNullable<ReturnType<typeof e2dFuLastSentSnap>>;
  openingEvidence: Record<string, unknown>;
}> {
  const prepared = await prepareFreshAuthoritativeSession(
    input.label,
    E2D_FU_OPENING_STATEMENT,
  );
  const opening = await submitFreshFirst({
    session: prepared.session,
    revision: prepared.revision,
    statement: E2D_FU_OPENING_STATEMENT,
    clientTurnId: input.openingTurn,
    capture: input.capture,
  });
  const openingAsr = e2dAsrForTurn(opening.session, input.openingTurn);
  const openingBindings = [...(openingAsr?.volunteered_bindings ?? [])];
  const estimate = e2dFuDesiredOutcomeFact(opening.session);
  const openingSent = e2dFuLastSentSnap(opening.session);
  const openingEvidence = {
    ok: opening.ok,
    e1_calls: input.capture.e1_calls,
    old_primary_calls: input.capture.old_primary_calls,
    asked: budgetAsked(opening.session),
    last_sent: openingSent,
    estimate: estimate
      ? {
          fact_id: estimate.fact_id,
          statement: estimate.statement,
          source_turn_id: estimate.source_turn_id,
          verification_level: estimate.verification_level ?? null,
          status: estimate.status ?? null,
          user_confirmed: estimate.user_confirmed ?? false,
          fact_roles: [...(estimate.fact_roles ?? [])],
          related_dir_ids: [...(estimate.related_dir_ids ?? [])],
        }
      : null,
    asr: openingAsr
      ? {
          source_turn_id: openingAsr.source_turn_id,
          raw_user_statement: openingAsr.raw_user_statement,
          turn_kind: openingAsr.turn_kind ?? null,
          volunteered_bindings: openingBindings,
        }
      : null,
    open_conflicts: e2dOpenConflicts(opening.session),
    assistant: lastAssistant(opening.session)?.content ?? null,
  };
  console.log(`E2D_FU_OPENING ${JSON.stringify(openingEvidence)}`);
  if (
    e2dFuOpeningBlocked({
      opening,
      capture: input.capture,
      estimate,
      openingAsr,
      openingTurn: input.openingTurn,
    })
  ) {
    const e2bSample = await e2dFuDiagnoseE2BOpeningSample();
    e2dBlock("e2d_fu_conflict_precondition_blocked", {
      reason: "opening_estimate_or_formal_ask_precondition_failed",
      opening: openingEvidence,
      e2b_sample: e2bSample,
    });
  }
  return {
    opening,
    estimate: estimate!,
    openingAsr: openingAsr!,
    openingSent: openingSent!,
    openingEvidence,
  };
}

async function e2dFuSubmitContradiction(input: {
  opening: Awaited<ReturnType<typeof submitFreshFirst>>;
  statement?: string;
  clientTurnId: string;
  capture: CapturedRouteTurn;
  session?: POJUSessionState;
  expectedRevision?: number;
  signal?: AbortSignal;
  appendMessage?: boolean;
}): Promise<Awaited<ReturnType<typeof submitOrdinary>>> {
  const session = input.session ?? input.opening.session;
  return submitOrdinary({
    prepared: {
      session,
      revision: input.opening.session_revision,
      pending: pendingFromSession(session),
    },
    statement: input.statement ?? E2D_FU_CONTRADICTION_STATEMENT,
    clientTurnId: input.clientTurnId,
    expectedRevision: input.expectedRevision,
    signal: input.signal,
    appendMessage: input.appendMessage,
    capture: input.capture,
  });
}

function e2dFuInspectContradiction(input: {
  contradicted: Awaited<ReturnType<typeof submitOrdinary>>;
  capture: CapturedRouteTurn;
  beforeE1: number;
  beforeOld: number;
  estimate: NonNullable<ReturnType<typeof e2dFuDesiredOutcomeFact>>;
  openingTurn: string;
  contradictionTurn: string;
}) {
  const contradictionAsr = e2dAsrForTurn(
    input.contradicted.session,
    input.contradictionTurn,
  );
  const estimateAfter = (
    input.contradicted.session.decision_context?.reality_facts ?? []
  ).find((row) => row.fact_id === input.estimate.fact_id);
  const newFact = (
    input.contradicted.session.decision_context?.reality_facts ?? []
  ).find((row) => row.source_turn_id === input.contradictionTurn);
  const open = e2dOpenConflicts(input.contradicted.session);
  const conflict = open[0] ?? null;
  const contradictionEvidence = {
    ok: input.contradicted.ok,
    e1_calls: input.capture.e1_calls - input.beforeE1,
    old_primary_calls: input.capture.old_primary_calls - input.beforeOld,
    request_last_question: input.capture.last_e1_request?.last_question ?? null,
    asr: contradictionAsr
      ? {
          source_turn_id: contradictionAsr.source_turn_id,
          raw_user_statement: contradictionAsr.raw_user_statement,
          classification:
            contradictionAsr.interpretation?.classification ?? null,
          authorized_need_ids: contradictionAsr.authorized_need_ids ?? [],
          authorized_role_codes: contradictionAsr.authorized_role_codes ?? [],
        }
      : null,
    estimate_after: estimateAfter
      ? {
          fact_id: estimateAfter.fact_id,
          statement: estimateAfter.statement,
          source_turn_id: estimateAfter.source_turn_id,
          verification_level: estimateAfter.verification_level ?? null,
          status: estimateAfter.status ?? null,
        }
      : null,
    new_fact: newFact
      ? {
          fact_id: newFact.fact_id,
          statement: newFact.statement,
          source_turn_id: newFact.source_turn_id,
          fact_roles: [...(newFact.fact_roles ?? [])],
          related_dir_ids: [...(newFact.related_dir_ids ?? [])],
        }
      : null,
    open_conflicts: open.map((row) => ({
      conflict_id: row.conflict_id,
      fact_ids: [...row.fact_ids],
      state: row.state,
    })),
    last_sent: e2dFuLastSentSnap(input.contradicted.session),
    assistant: lastAssistant(input.contradicted.session)?.content ?? null,
    output_correction:
      input.capture.last_e1_output?.correction ??
      input.capture.last_e1_output?.conflict_clarification_resolution ??
      null,
  };
  const contradictionBlocked =
    !input.contradicted.ok ||
    input.capture.e1_calls !== input.beforeE1 + 1 ||
    input.capture.old_primary_calls !== input.beforeOld ||
    !contradictionAsr ||
    contradictionAsr.raw_user_statement !== E2D_FU_CONTRADICTION_STATEMENT ||
    contradictionAsr.interpretation?.classification !== "contradiction" ||
    !(contradictionAsr.authorized_need_ids ?? []).includes(OUTCOME_NEED) ||
    !(contradictionAsr.authorized_role_codes ?? []).some(
      (role) => fixture.bareLightInterviewRole(role) === "desired_outcome",
    ) ||
    input.capture.last_e1_request?.last_question?.need_ids?.[0] !==
      OUTCOME_NEED ||
    !estimateAfter ||
    estimateAfter.statement !== input.estimate.statement ||
    estimateAfter.source_turn_id !== input.openingTurn ||
    !newFact ||
    newFact.source_turn_id === estimateAfter.source_turn_id ||
    !(newFact.related_dir_ids ?? []).includes("DIR-DEF-OUTCOME") ||
    !(newFact.fact_roles ?? []).some(
      (role) => fixture.bareLightInterviewRole(role) === "desired_outcome",
    ) ||
    !conflict ||
    conflict.fact_ids.length < 2 ||
    !conflict.fact_ids.includes(estimateAfter.fact_id) ||
    !conflict.fact_ids.includes(newFact.fact_id) ||
    input.capture.last_e1_output?.correction != null ||
    input.capture.last_e1_output?.conflict_clarification_resolution != null;
  return {
    contradictionAsr,
    estimateAfter,
    newFact,
    open,
    conflict,
    contradictionEvidence,
    contradictionBlocked,
  };
}

function assertE2DFuRound2Send(input: {
  label: string;
  openingSent: NonNullable<ReturnType<typeof e2dFuLastSentSnap>>;
  contradicted: Awaited<ReturnType<typeof submitOrdinary>>;
  conflict: NonNullable<ReturnType<typeof e2dOpenConflicts>[number]>;
  estimate: NonNullable<ReturnType<typeof e2dFuDesiredOutcomeFact>>;
  newFact: NonNullable<
    POJUSessionState["decision_context"]
  >["reality_facts"][number];
}): void {
  const assistant = lastAssistant(input.contradicted.session);
  const sent =
    input.contradicted.session.decision_understanding?.last_sent_question ??
    null;
  const claims = e2dFuClaimRows(input.contradicted.session);
  const confirmed = claims.filter(
    (row) => row.plan_id === sent?.plan_id && row.status === "confirmed",
  );
  assert.equal(
    Boolean(sent?.conflict_clarification?.conflict_id),
    true,
    `${input.label}: ordinary route must actually send conflict clarification after a legal open conflict`,
  );
  assert.notEqual(
    sent?.plan_id,
    input.openingSent.plan_id,
    `${input.label}: clarification must be a new plan, not the opening outcome ask`,
  );
  assert.equal(
    sent?.conflict_clarification?.conflict_id,
    input.conflict.conflict_id,
  );
  assert.equal(
    sameFactIdMembership(
      sent?.conflict_clarification?.fact_ids ?? [],
      input.conflict.fact_ids,
    ),
    true,
  );
  assert.equal(
    assistant?.meta?.di2_authorized_ask_displayed,
    true,
    `${input.label}: final guard must display the conflict clarification ask`,
  );
  assert.equal(assistant?.meta?.di2_authorized_ask_plan_id, sent?.plan_id);
  assert.equal(
    Boolean(assistant?.content?.includes(sent?.question_text ?? "")),
    true,
    `${input.label}: assistant must display the real clarification question`,
  );
  assert.equal(
    Boolean(sent?.question_text?.includes(input.estimate.statement)),
    true,
    `${input.label}: clarification question must include the opening estimate statement`,
  );
  assert.equal(
    Boolean(sent?.question_text?.includes(input.newFact.statement)),
    true,
    `${input.label}: clarification question must include the contradiction statement`,
  );
  assert.equal(
    budgetAsked(input.contradicted.session),
    2,
    `${input.label}: asked must advance 1→2`,
  );
  assert.equal(
    confirmed.length,
    1,
    `${input.label}: unique confirmed clarification claim required`,
  );
  assert.equal(
    confirmed[0]?.send_event_id,
    assistant?.client_id,
    `${input.label}: confirmed claim send event must match the real assistant message`,
  );
}

function e2dFuClarificationWasSent(session: POJUSessionState): boolean {
  const sent = session.decision_understanding?.last_sent_question ?? null;
  const assistant = lastAssistant(session);
  return Boolean(
    sent?.conflict_clarification?.conflict_id &&
      assistant?.meta?.di2_authorized_ask_displayed === true &&
      assistant?.content?.includes(sent.question_text ?? ""),
  );
}

async function e2dFuObserveLegalClarificationPlanId(
  label: string,
): Promise<string> {
  const capture = emptyCapture();
  let planId = "";
  await withIsolatedRoute(e2dFuCandidateHooks(capture), capture, async () => {
    const opened = await e2dFuOpenEstimate({
      label: `${label}_observe`,
      capture,
      openingTurn: `${label}_observe_open`,
    });
    const beforeE1 = capture.e1_calls;
    const beforeOld = capture.old_primary_calls;
    const contradicted = await e2dFuSubmitContradiction({
      opening: opened.opening,
      clientTurnId: `${label}_observe_contradiction`,
      capture,
    });
    const inspected = e2dFuInspectContradiction({
      contradicted,
      capture,
      beforeE1,
      beforeOld,
      estimate: opened.estimate,
      openingTurn: `${label}_observe_open`,
      contradictionTurn: `${label}_observe_contradiction`,
    });
    if (inspected.contradictionBlocked) {
      e2dBlock("e2d_fu_conflict_precondition_blocked", {
        reason: "observe_legal_clarification_plan_failed",
        contradiction: inspected.contradictionEvidence,
      });
    }
    const sent =
      contradicted.session.decision_understanding?.last_sent_question ?? null;
    if (!sent?.plan_id || !sent.conflict_clarification) {
      e2dBlock("e2d_fu_conflict_precondition_blocked", {
        reason: "observe_legal_clarification_plan_missing",
        last_sent: e2dFuLastSentSnap(contradicted.session),
      });
    }
    planId = sent!.plan_id;
  });
  return planId;
}

function e2dFuWithBudgetPatch(
  session: POJUSessionState,
  patch: (
    budget: NonNullable<
      POJUSessionState["decision_understanding"]
    >["budget"],
  ) => NonNullable<POJUSessionState["decision_understanding"]>["budget"],
): POJUSessionState {
  const understanding = session.decision_understanding;
  if (!understanding?.budget) {
    e2dBlock("e2d_fu_conflict_precondition_blocked", {
      reason: "opening_working_session_missing_budget",
    });
  }
  return {
    ...session,
    decision_understanding: {
      ...understanding!,
      budget: patch(understanding!.budget),
    },
  };
}

async function e2dAdvanceToFactRole(input: {
  label: string;
  state: E2DRouteState;
  capture: CapturedRouteTurn;
  plan: { current: E2DTurnPlan | { kind: "dedicated" } | { kind: "opening" } };
}): Promise<E2DRouteState> {
  let state = input.state;
  for (let i = 0; i < 4; i += 1) {
    const role = e2dLastRole(state.session);
    if (!fixture.bareLightInterviewRole(role).includes("constraint")) {
      return state;
    }
    const answer = ordinaryAnswerForPending(pendingFromSession(state.session));
    input.plan.current = {
      classification: "clear_answer",
      protectionKind: "valid_answer",
      changes: answer.changes,
      statement: answer.statement,
    };
    state = await e2dSubmitOrdinaryAnswer({
      label: `${input.label}_advance_${i + 1}`,
      state,
      statement: answer.statement,
      clientTurnId: `${input.label}_advance_${i + 1}`,
      capture: input.capture,
    });
  }
  e2dBlock(`${input.label}_precondition_blocked`, {
    reason: "no_fact_role_question",
    role: state.session.decision_understanding?.last_sent_question?.fact_role_codes ?? [],
  });
}

async function e2dBindClarificationCas(): Promise<void> {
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
}

async function prepareE2DConflictClarificationAuthority(label: string): Promise<{
  session: POJUSessionState;
  revision: number;
  helper_calls: Record<string, number>;
  conflict_id: string;
  fact_ids: string[];
}> {
  // Route+D1 cannot legally send the conflict clarification: after the
  // contradiction write, dedicated_flow clears material_gap_need_ids, ordinary
  // need authorization fails, and bindConflictClarificationToPlan never runs.
  // Astra-authorized fallback: reuse the existing B2 helper chain, then commit
  // that real session into the authority store. Dedicated answer still goes
  // through submitAuthoritativeChatTurn.
  await e2dBindClarificationCas();
  const record = await initializeAuthoritativeSession({
    original_question: "Should I stay or take the offer?",
    device_id: `dev_e2d_${label}`,
  });
  await fixture.setDi21DateClock(fixture.DI21_SYNTH_NOW);
  const start = await fixture.buildAnswerSession({
    sessionId: record.session_id,
    locale: "en",
    originalQuestion: "Should I stay or take the offer?",
    lastQuestion: "Which options are actually available right now?",
  });
  const first = "I can stay at the current company.";
  const write = await fixture.captureLightSpecialOrdinary({
    label: `${label}_first`,
    session: start,
    statement: first,
    sourceTurnId: `${label}_first`,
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
            role_code_hint: e2dLastRole(start),
            certainty: "explicit",
            text: first,
          },
        ],
      }),
  });
  if (write.constructor_error || !write.session) {
    e2dBlock(`${label}_helper_first_blocked`, {
      constructor_error: write.constructor_error,
      persist_error: write.persist_error ?? null,
    });
  }
  const afterFirst = write.session;
  const second = "I cannot stay; the only real option is the Austin offer.";
  const contradicted = await fixture.captureLightSpecialOrdinary({
    label: `${label}_second`,
    session: afterFirst,
    statement: second,
    sourceTurnId: `${label}_second`,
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
            role_code_hint: e2dLastRole(afterFirst),
            certainty: "explicit",
            text: second,
          },
        ],
      });
    },
  });
  if (contradicted.constructor_error || !contradicted.session) {
    e2dBlock(`${label}_helper_second_blocked`, {
      constructor_error: contradicted.constructor_error,
      persist_error: contradicted.persist_error ?? null,
    });
  }
  const conflictSession = contradicted.session;
  const open = e2dOpenConflicts(conflictSession);
  if (open.length < 1) {
    e2dBlock(`${label}_helper_conflict_blocked`, {
      reason: "real_open_conflict_missing",
      conflicts: conflictSession.decision_context?.conflicts ?? [],
    });
  }
  const conflict = open[0]!;
  const conflictFacts = conflict.fact_ids
    .map((id) =>
      (conflictSession.decision_context?.reality_facts ?? []).find(
        (row) => row.fact_id === id,
      ),
    )
    .filter((row): row is NonNullable<typeof row> => Boolean(row));
  const conflictDirs = new Set(
    conflictFacts.flatMap((fact) => fact.related_dir_ids ?? []),
  );
  const plan = contradicted.plan;
  const planDirs = plan?.dir_ids ?? [];
  const dirMatch = planDirs.some((dirId) => conflictDirs.has(dirId));
  if (!plan || !dirMatch) {
    e2dBlock(`${label}_helper_plan_unmatched`, {
      plan_need_ids: plan?.need_ids ?? [],
      plan_dir_ids: planDirs,
      conflict_dir_ids: [...conflictDirs],
      persist_error: contradicted.persist_error ?? null,
    });
  }
  const boundPlan = bindConflictClarificationToPlan(conflictSession, plan);
  if (
    boundPlan.conflict_clarification?.conflict_id !== conflict.conflict_id ||
    !sameFactIdMembership(
      boundPlan.conflict_clarification?.fact_ids ?? [],
      conflict.fact_ids,
    ) ||
    boundPlan.collection_mode !== "clarification" ||
    boundPlan.question_text !== clarificationQuestionText(conflictFacts)
  ) {
    e2dBlock(`${label}_helper_bind_blocked`, {
      bound: boundPlan.conflict_clarification ?? null,
      collection_mode: boundPlan.collection_mode,
      question_text: boundPlan.question_text,
    });
  }
  const attached = await fixture.attachLightSpecialAuthorizedSend({
    round: {
      session: conflictSession,
      plan: boundPlan,
      authorized_question: boundPlan.question_text,
      response_text: contradicted.response_text,
      suggested_replies: contradicted.suggested_replies,
    },
    turnId: `${label}_second`,
    assistantTurnId: `${label}_asst_second`,
    locale: "en",
    now: fixture.DI21_SYNTH_NOW,
  });
  const sent =
    attached.session.decision_understanding?.last_sent_question
      ?.conflict_clarification ?? null;
  if (!sent || sent.conflict_id !== conflict.conflict_id) {
    e2dBlock(`${label}_helper_attach_blocked`, {
      last_sent:
        attached.session.decision_understanding?.last_sent_question ?? null,
    });
  }
  const finalized = finalizeClarificationClaimsForDurableCommit(
    attached.session,
    fixture.DI21_SYNTH_NOW,
  );
  const confirmed = (
    finalized.decision_understanding?.budget.clarification_claims ?? []
  ).filter((row) => row.plan_id === boundPlan.plan_id && row.status === "confirmed");
  if (confirmed.length !== 1) {
    e2dBlock(`${label}_helper_claim_blocked`, {
      claims: finalized.decision_understanding?.budget.clarification_claims ?? [],
    });
  }
  const snapshot = {
    ...finalized,
    session_id: record.session_id,
    session_revision: record.revision,
  };
  const seeded = await commitAuthoritativeSessionUpdate({
    sessionId: record.session_id,
    expectedRevision: record.revision,
    expectedGeneration: record.session_generation,
    snapshot,
    last_committed_turn_id: `${label}_second`,
  });
  const helper_calls = {
    first: write.call_count,
    second: contradicted.call_count,
  };
  console.log(
    `E2D_CONFLICT_HELPER ${JSON.stringify({
      helper_calls,
      conflict_id: conflict.conflict_id,
      fact_ids: conflict.fact_ids,
      plan_id: boundPlan.plan_id,
      last_sent:
        snapshot.decision_understanding?.last_sent_question?.conflict_clarification ??
        null,
      revision: seeded.revision,
    })}`,
  );
  return {
    session: { ...snapshot, session_revision: seeded.revision },
    revision: seeded.revision,
    helper_calls,
    conflict_id: conflict.conflict_id,
    fact_ids: [...conflict.fact_ids],
  };
}

async function e2dSubmitDedicatedAnswer(input: {
  label: string;
  state: E2DRouteState;
  statement: string;
  clientTurnId: string;
  capture: CapturedRouteTurn;
  expectedRevision?: number;
  signal?: AbortSignal;
  allowZeroCalls?: boolean;
  appendMessage?: boolean;
}): Promise<{
  result: Awaited<ReturnType<typeof submitOrdinary>> | null;
  thrown: unknown;
}> {
  e2dResetCapture(input.capture);
  let result: Awaited<ReturnType<typeof submitOrdinary>> | null = null;
  let thrown: unknown = null;
  try {
    result = await submitOrdinary({
      prepared: {
        session: input.state.session,
        revision: input.state.revision,
        pending: pendingFromSession(input.state.session),
      },
      statement: input.statement,
      clientTurnId: input.clientTurnId,
      expectedRevision: input.expectedRevision,
      signal: input.signal,
      appendMessage: input.appendMessage,
      capture: input.capture,
    });
  } catch (err) {
    thrown = err;
  }
  console.log(
    `${input.label} ${JSON.stringify({
      e1_calls: input.capture.e1_calls,
      old_primary_calls: input.capture.old_primary_calls,
      thrown: thrown instanceof Error ? thrown.message : thrown,
      result_ok: result?.ok ?? false,
      sse_complete: input.capture.sse_frames.some((row) => row.type === "complete"),
      last_e1_special:
        (
          input.capture.last_e1_request as
            | (LightInterviewRequest & { special?: { mode?: string } })
            | null
        )?.special?.mode ?? null,
      old_user_keys: input.capture.last_old_user
        ? Object.keys(input.capture.last_old_user)
        : [],
    })}`,
  );
  if (
    input.allowZeroCalls !== true &&
    input.capture.e1_calls === 0 &&
    input.capture.old_primary_calls === 0
  ) {
    e2dBlock(`${input.label}_dedicated_entry_blocked`, {
      thrown: thrown instanceof Error ? thrown.message : thrown,
      assistant: result ? lastAssistant(result.session)?.content ?? null : null,
      pending: result?.session.pending_answer_resolution ?? input.state.session.pending_answer_resolution ?? null,
      control: result?.session.pending_intake_control ?? input.state.session.pending_intake_control ?? null,
      conflict:
        input.state.session.decision_understanding?.last_sent_question
          ?.conflict_clarification ?? null,
    });
  }
  return { result, thrown };
}

type E2DSpecialView = LightInterviewRequest & {
  special?: {
    mode?: string;
    context?: Record<string, unknown>;
  };
};

function e2dSpecialView(capture: CapturedRouteTurn): E2DSpecialView | null {
  return (capture.last_e1_request as E2DSpecialView | null) ?? null;
}

function e2dAsrForTurn(session: POJUSessionState, turnId: string) {
  return (session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === turnId,
  );
}

function assertE2DZeroReportSideEffects(
  session: POJUSessionState,
  label: string,
): void {
  assert.equal(confirmationEventCount(session), 0, `${label}: 0 confirmation events`);
  assert.equal(
    session.decision_context?.status ?? null,
    "draft",
    `${label}: 0 freeze, DC must stay draft`,
  );
  assert.equal(
    (session.dc_freeze_receipts ?? []).length,
    0,
    `${label}: 0 freeze receipts`,
  );
  assert.equal(
    (session.freeze_bound_report_jobs ?? []).length,
    0,
    `${label}: 0 report jobs`,
  );
  assert.equal(
    session.pending_decision_report_job_id ?? null,
    null,
    `${label}: 0 pending report job`,
  );
  assert.equal(
    session.main_delivery_done ?? false,
    false,
    `${label}: 0 billing/delivery completion`,
  );
}

async function assertE2DDedicatedSuccess(input: {
  label: string;
  capture: CapturedRouteTurn;
  before: POJUSessionState;
  result: Awaited<ReturnType<typeof submitOrdinary>> | null;
  thrown: unknown;
  statement: string;
  clientTurnId: string;
  mode: "conflict_clarification" | "pending_answer" | "pending_control";
}): Promise<POJUSessionState> {
  assert.equal(input.thrown, null, `${input.label}: dedicated turn must not throw`);
  assert.ok(input.result, `${input.label}: dedicated turn must return a route result`);
  assertRealRoute(input.capture);
  assert.equal(input.capture.e1_calls, 1, `${input.label}: E1 once`);
  assert.equal(input.capture.old_primary_calls, 0, `${input.label}: old Primary zero`);
  const request = e2dSpecialView(input.capture);
  assert.ok(request, `${input.label}: E1 dedicated request required`);
  assert.equal(request?.special?.mode, input.mode, `${input.label}: special.mode`);
  assert.deepEqual(request?.inquiry.catalog ?? null, [], `${input.label}: catalog=[]`);
  assert.deepEqual(
    request?.inquiry.material_gaps ?? null,
    [],
    `${input.label}: material_gaps=[]`,
  );
  assert.equal(request?.inquiry.can_ask, false, `${input.label}: can_ask=false`);
  assert.equal(request?.inquiry.must_ask, false, `${input.label}: must_ask=false`);
  assert.equal(request?.current_message?.text, input.statement);
  assert.equal(request?.current_message?.id, input.clientTurnId);
  assert.ok(
    Array.isArray(request?.history) && request!.history.length > 0,
    `${input.label}: history must be present`,
  );
  const output = input.capture.last_e1_output;
  assert.ok(output, `${input.label}: dedicated model output required`);
  assert.equal(output?.next ?? null, null, `${input.label}: next=null`);
  assert.deepEqual(output?.need_opinions ?? null, [], `${input.label}: need_opinions=[]`);
  if (input.mode === "conflict_clarification") {
    const sent =
      input.before.decision_understanding?.last_sent_question?.conflict_clarification;
    assert.equal(request?.special?.context?.conflict_id, sent?.conflict_id);
    assert.deepEqual(
      request?.special?.context?.authorized_fact_ids ?? null,
      sent?.fact_ids ?? null,
    );
  }
  if (input.mode === "pending_answer") {
    const item = input.before.pending_answer_resolution?.unresolved_items?.[0];
    assert.equal(request?.special?.context?.item_id, item?.item_id);
    assert.equal(request?.special?.context?.source_turn_id, item?.source_turn_id);
  }
  if (input.mode === "pending_control") {
    const item = input.before.pending_intake_control?.items?.[0];
    assert.equal(request?.special?.context?.item_id, item?.item_id);
    assert.equal(request?.special?.context?.control_kind, item?.kind);
  }
  const after = input.result!.session;
  const asr = e2dAsrForTurn(after, input.clientTurnId);
  assert.ok(asr, `${input.label}: dedicated ASR required`);
  assert.equal(asr?.raw_user_statement, input.statement);
  const server = await requireAuthoritativeSession(after.session_id);
  assert.equal(server.revision, input.result!.session_revision);
  assertE2DZeroReportSideEffects(after, input.label);
  assert.equal(
    input.capture.sse_frames.some((row) => row.type === "personal_analysis_pending"),
    false,
    `${input.label}: dedicated turn must not start PFA`,
  );
  return after;
}

async function e2dPreparePendingClarification(input: {
  label: string;
  capture: CapturedRouteTurn;
  plan: { current: E2DTurnPlan | { kind: "dedicated" } | { kind: "opening" } | { kind: "goal_change"; statement: string; quote: string } };
}): Promise<E2DRouteState> {
  let state = await e2dStartCollecting({
    label: input.label,
    capture: input.capture,
  });
  const role = e2dLastRole(state.session);
  const semantic = fixture.d1SemanticAnswerForRole(role);
  const quote = semantic.quote;
  const vagueStatement = `Maybe ${quote} is still the open point.`;
  input.plan.current = {
    classification: "vague_answer",
    protectionKind: "valid_uncertain",
    changes: [
      e2dLocatedChange({
        statement: vagueStatement,
        quote,
        role,
        certainty: "unclear",
      }),
    ],
    statement: vagueStatement,
  };
  state = await e2dSubmitOrdinaryAnswer({
    label: `${input.label}_vague`,
    state,
    statement: vagueStatement,
    clientTurnId: `${input.label}_vague`,
    capture: input.capture,
  });
  const pendingItem =
    state.session.pending_answer_resolution?.unresolved_items?.[0] ?? null;
  const sentPlanId =
    state.session.decision_understanding?.last_sent_question?.plan_id ?? null;
  const clarificationPlanId =
    state.session.pending_answer_resolution?.clarification_plan_id ?? null;
  if (
    !e2dPendingActive(state.session) ||
    !pendingItem ||
    !sentPlanId ||
    !clarificationPlanId ||
    sentPlanId !== clarificationPlanId ||
    !state.session.decision_understanding?.last_sent_question?.question_text
  ) {
    e2dBlock(`${input.label}_precondition_blocked`, {
      reason: "vague_answer_did_not_create_and_send_pending_clarification",
      pending: state.session.pending_answer_resolution ?? null,
      last_sent: state.session.decision_understanding?.last_sent_question ?? null,
    });
  }
  return state;
}

async function e2dPrepareControlClarification(input: {
  label: string;
  capture: CapturedRouteTurn;
  plan: { current: E2DTurnPlan | { kind: "dedicated" } | { kind: "opening" } | { kind: "goal_change"; statement: string; quote: string } };
}): Promise<E2DRouteState> {
  let state = await e2dStartCollecting({
    label: input.label,
    capture: input.capture,
  });
  const aspectStatement =
    "The hard limit depends on something I still need to check.";
  input.plan.current = {
    classification: "partial_answer",
    protectionKind: "valid_uncertain",
    changes: [],
    unresolvedAspects: ["the binding time limit is still unchecked"],
    statement: aspectStatement,
  };
  state = await e2dSubmitOrdinaryAnswer({
    label: `${input.label}_aspect`,
    state,
    statement: aspectStatement,
    clientTurnId: `${input.label}_aspect`,
    capture: input.capture,
  });
  const controlItem = state.session.pending_intake_control?.items?.[0] ?? null;
  const sentPlanId =
    state.session.decision_understanding?.last_sent_question?.plan_id ?? null;
  const clarificationPlanId =
    state.session.pending_intake_control?.clarification_plan_id ?? null;
  if (
    !e2dControlActive(state.session) ||
    !controlItem ||
    !sentPlanId ||
    !clarificationPlanId ||
    sentPlanId !== clarificationPlanId ||
    !state.session.decision_understanding?.last_sent_question?.question_text
  ) {
    e2dBlock(`${input.label}_precondition_blocked`, {
      reason: "unresolved_aspect_did_not_create_and_send_control_plan",
      control: state.session.pending_intake_control ?? null,
      last_sent: state.session.decision_understanding?.last_sent_question ?? null,
    });
  }
  return state;
}

async function e2dPrepareGoalChangeControl(input: {
  label: string;
  capture: CapturedRouteTurn;
  plan: { current: E2DTurnPlan | { kind: "dedicated" } | { kind: "opening" } | { kind: "goal_change"; statement: string; quote: string } };
}): Promise<E2DRouteState> {
  let state = await e2dStartCollecting({
    label: input.label,
    capture: input.capture,
  });
  const statement = "I want to change this decision to whether I should move to Austin now.";
  const quote = "whether I should move to Austin now";
  input.plan.current = { kind: "goal_change", statement, quote };
  state = await e2dSubmitOrdinaryAnswer({
    label: `${input.label}_goal`,
    state,
    statement,
    clientTurnId: `${input.label}_goal`,
    capture: input.capture,
  });
  const item = state.session.pending_intake_control?.items?.[0] ?? null;
  if (
    !e2dControlActive(state.session) ||
    item?.kind !== "goal_change" ||
    item.proposed_decision_target !== quote
  ) {
    e2dBlock(`${input.label}_precondition_blocked`, {
      reason: "goal_change_did_not_queue_control",
      control: state.session.pending_intake_control ?? null,
      last_sent: state.session.decision_understanding?.last_sent_question ?? null,
    });
  }
  return state;
}

function confirmationEventCount(session: POJUSessionState): number {
  return (session.confirmation_events ?? []).length;
}

function promotedFactCount(session: POJUSessionState): number {
  const facts = session.decision_context?.reality_facts ?? [];
  const constraints = session.decision_context?.constraints ?? [];
  return (
    facts.filter((row) => row.user_confirmed === true || row.status === "confirmed")
      .length +
    constraints.filter(
      (row) => row.user_confirmed === true || row.status === "confirmed",
    ).length
  );
}

function assertZeroE3ASideEffects(
  session: POJUSessionState,
  capture: CapturedRouteTurn,
  label: string,
): void {
  assert.equal(confirmationEventCount(session), 0, `${label}: 0 confirmation events`);
  assert.equal(promotedFactCount(session), 0, `${label}: 0 fact promotions`);
  assert.equal(
    session.decision_context?.status ?? null,
    "draft",
    `${label}: 0 freeze, DC must stay draft`,
  );
  assert.equal(
    (session.dc_freeze_receipts ?? []).length,
    0,
    `${label}: 0 freeze receipts`,
  );
  assert.equal(
    (session.freeze_bound_report_jobs ?? []).length,
    0,
    `${label}: 0 report jobs`,
  );
  assert.equal(
    session.pending_decision_report_job_id ?? null,
    null,
    `${label}: 0 pending report job`,
  );
  assert.equal(
    session.main_delivery_done ?? false,
    false,
    `${label}: 0 billing/delivery completion`,
  );
  assert.equal(capture.old_primary_calls, 0, `${label}: 0 old Primary`);
  const assistant = lastAssistant(session);
  assert.notEqual(
    assistant?.meta?.m21_confirm_freeze,
    true,
    `${label}: assistant must not mark confirm/freeze`,
  );
}

function assistantHasOldConfirmPrompt(session: POJUSessionState): boolean {
  const text = lastAssistant(session)?.content ?? "";
  return (
    text.includes(E3A_OLD_CONFIRM_PROMPT) ||
    E3A_MISLEADING_READY.some((marker) => text.includes(marker))
  );
}

async function inspectE3ARound(input: {
  session: POJUSessionState;
  revision: number;
  label: string;
}): Promise<{
  readiness: Awaited<ReturnType<typeof inspectLightInterviewDeliveryReadiness>>;
  d2: Awaited<ReturnType<typeof inspectD2SummaryEligibility>>;
  persistCalls: number;
  summary:
    | Awaited<
        ReturnType<
          ReturnType<typeof createLightInterviewFreezeHandoff>["buildSummary"]
        >
      >
    | null;
}> {
  assert.equal(
    input.session.session_revision,
    input.revision,
    `${input.label}: D2 must bind the real completed revision`,
  );
  assert.ok(
    input.session.decision_context,
    `${input.label}: D2 must read the full local session, not a privacy shell`,
  );
  const readiness = await inspectLightInterviewDeliveryReadiness({
    session: cloneJson(input.session),
    now: fixture.DI21_SYNTH_NOW,
    persist_ok: true,
  });
  const d2 = await inspectD2SummaryEligibility({
    session: cloneJson(input.session),
    now: fixture.DI21_SYNTH_NOW,
  });
  let persistCalls = 0;
  const latest = {
    session: cloneJson(input.session),
    revision: input.revision,
  };
  const handoff = createLightInterviewFreezeHandoff({
    session_id: input.session.session_id,
    nowIso: () => fixture.DI21_SYNTH_NOW,
    loadSession: () => {
      assert.equal(latest.session.session_id, input.session.session_id);
      assert.equal(latest.session.session_revision, latest.revision);
      assert.ok(
        latest.session.decision_context,
        `${input.label}: loadSession must not use the server privacy shell`,
      );
      return cloneJson(latest.session);
    },
    persist: async (previous) => {
      persistCalls += 1;
      return {
        session: previous,
        committed: false,
        error: "e3a_summary_must_not_persist",
      };
    },
  });
  const summary = await handoff.buildSummary();
  return { readiness, d2, persistCalls, summary };
}

async function runE3ACollectingTrajectory(input: {
  label: string;
  opening: E3AOpeningSpec;
  capture: CapturedRouteTurn;
  maxAnswers: number;
}): Promise<E3ATrajectory> {
  const prepared = await prepareFreshAuthoritativeSession(
    input.label,
    input.opening.statement,
  );
  assertFreshSessionHasNoInterviewState(prepared.session, input.label);
  assert.equal(
    Boolean((prepared.session as { profile?: unknown }).profile),
    false,
    `${input.label}: must not inject a hidden profile`,
  );
  const firstTurnId = `${input.label}_first`;
  const first = await submitFreshFirst({
    session: prepared.session,
    revision: prepared.revision,
    statement: input.opening.statement,
    clientTurnId: firstTurnId,
    capture: input.capture,
  });
  assert.equal(first.ok, true);
  assert.equal(Boolean(input.capture.request_body?.profile), false);
  const firstAsked = assertFormalOpeningAsk({
    session: first.session,
    capture: input.capture,
    sourceTurnId: firstTurnId,
    beforeRevision: prepared.revision,
    resultRevision: first.session_revision,
  });
  const planIds = [first.session.decision_understanding!.last_sent_question!.plan_id];
  const seenRoles = new Set(firstAsked.fact_role_codes);
  let session = first.session;
  let revision = first.session_revision;
  let questions = 1;
  let answers = 0;
  let lastTurnId = firstTurnId;
  let lastStatement = input.opening.statement;
  const rounds: Array<Record<string, unknown>> = [];
  const firstInspect = await inspectE3ARound({
    session,
    revision,
    label: `${input.label}_r0`,
  });
  rounds.push({
    turn: firstTurnId,
    revision,
    asked_need_ids: firstAsked.need_ids,
    asked_roles: firstAsked.fact_role_codes,
    consumed_roles: [],
    disposition: firstInspect.readiness.disposition,
    missing: firstInspect.readiness.missing.length,
    missing_roles: firstInspect.readiness.missing.map((row) => row.role_code),
    d2_ok: firstInspect.d2.ok,
    persist_calls: firstInspect.persistCalls,
  });
  assert.equal(
    firstInspect.summary?.ok ?? false,
    false,
    `${input.label}: opening must not build a confirmable summary`,
  );

  while (answers < input.maxAnswers) {
    const pendingQuestion =
      session.decision_understanding?.last_sent_question?.question_text ?? "";
    if (!pendingQuestion) break;
    const inspected = await inspectLightInterviewDeliveryReadiness({
      session: cloneJson(session),
      now: fixture.DI21_SYNTH_NOW,
      persist_ok: true,
    });
    if (inspected.disposition === "dedicated_flow") {
      throw new Error(
        `${input.label}: dedicated_flow blocked E3-A trajectory ${JSON.stringify({
          revision,
          missing: inspected.missing,
          blocked_reason: inspected.blocked_reason ?? null,
        })}`,
      );
    }
    if (
      inspected.disposition === "ready_for_review" ||
      inspected.disposition === "blocked"
    ) {
      break;
    }
    const pending = pendingFromSession(session);
    const answer = ordinaryAnswerForPending(pending);
    const beforeFacts = factCount(session);
    const beforeAsr = (session.intake_answer_sources ?? []).map(
      (row) => row.source_turn_id,
    );
    const beforePlan = session.decision_understanding!.last_sent_question!;
    const turnId = `${input.label}_a${answers + 1}`;
    const beforeE1 = input.capture.e1_calls;
    const next = await submitOrdinary({
      prepared: { session, revision, pending },
      statement: answer.statement,
      clientTurnId: turnId,
      capture: input.capture,
    });
    assert.equal(next.ok, true);
    assert.equal(input.capture.e1_calls, beforeE1 + 1);
    assert.equal(input.capture.old_primary_calls, 0);
    assert.equal(Boolean(input.capture.request_body?.profile), false);
    const asr = (next.session.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === turnId,
    );
    assert.ok(asr, `${input.label}: answer ${turnId} must write ASR`);
    assert.equal(asr?.sent_question_text, beforePlan.question_text);
    assert.deepEqual(asr?.authorized_need_ids ?? [], beforePlan.need_ids ?? []);
    assert.ok(factCount(next.session) >= beforeFacts);
    for (const prior of beforeAsr) {
      assert.equal(
        (next.session.intake_answer_sources ?? []).some(
          (row) => row.source_turn_id === prior,
        ),
        true,
        `${input.label}: original ASR ${prior} must be preserved`,
      );
    }
    const sent = next.session.decision_understanding?.last_sent_question;
    if (sent?.plan_id && sent.plan_id !== beforePlan.plan_id) {
      assert.equal(
        planIds.includes(sent.plan_id),
        false,
        `${input.label}: a plan may be consumed only once`,
      );
      planIds.push(sent.plan_id);
      questions += 1;
      const nextRoles = sent.fact_role_codes ?? [];
      const covered = presentFactRoles(next.session);
      assert.equal(
        nextRoles.some((role) => covered.has(role) && seenRoles.has(role)),
        false,
        `${input.label}: answered roles must not be re-asked`,
      );
      for (const role of nextRoles) seenRoles.add(role);
      assert.equal((lastAssistant(next.session)?.options ?? []).length, 3);
    }
    session = next.session;
    revision = next.session_revision;
    answers += 1;
    lastTurnId = turnId;
    lastStatement = answer.statement;
    const roundInspect = await inspectE3ARound({
      session,
      revision,
      label: `${input.label}_r${answers}`,
    });
    if (roundInspect.readiness.disposition === "continue_collecting") {
      assert.ok(
        session.decision_understanding?.last_sent_question?.plan_id,
        `${input.label}: an unanswered sent question must keep the live last_sent_question pointer`,
      );
    }
    if (questions === 7 && answers === 6) {
      assert.ok(
        session.decision_understanding?.last_sent_question?.question_text,
        `${input.label}: the seventh question may still accept an answer after it is sent`,
      );
    }
    rounds.push({
      turn: turnId,
      revision,
      asked_need_ids: sent?.need_ids ?? [],
      asked_roles: sent?.fact_role_codes ?? [],
      answered_roles: beforePlan.fact_role_codes ?? [],
      consumed_roles: asr?.authorized_role_codes ?? [],
      disposition: roundInspect.readiness.disposition,
      missing: roundInspect.readiness.missing.length,
      missing_roles: roundInspect.readiness.missing.map((row) => row.role_code),
      last_sent_plan_id:
        session.decision_understanding?.last_sent_question?.plan_id ?? null,
      d2_ok: roundInspect.d2.ok,
      persist_calls: roundInspect.persistCalls,
      e1_calls: input.capture.e1_calls,
    });
    assertZeroE3ASideEffects(session, input.capture, `${input.label}_r${answers}`);
  }

  return {
    session,
    revision,
    questions,
    answers,
    e1_calls: input.capture.e1_calls,
    old_primary_calls: input.capture.old_primary_calls,
    lastTurnId,
    lastStatement,
    planIds,
    rounds,
  };
}

async function assertE3AReadySummary(input: {
  trajectory: E3ATrajectory;
  capture: CapturedRouteTurn;
  label: string;
}): Promise<void> {
  const inspected = await inspectE3ARound({
    session: input.trajectory.session,
    revision: input.trajectory.revision,
    label: input.label,
  });
  assert.equal(inspected.readiness.disposition, "ready_for_review");
  assert.deepEqual(inspected.readiness.missing, []);
  assert.equal(inspected.d2.ok, true);
  assert.equal(inspected.summary?.ok, true);
  assert.equal(inspected.persistCalls, 0, `${input.label}: summary build must not persist`);
  if (!inspected.summary || !inspected.summary.ok) {
    throw new Error(`${input.label}: D2 summary must succeed on the real ready session`);
  }
  const review = inspected.summary.review;
  assert.ok(review.decision_question?.trim(), `${input.label}: summary must keep the real question`);
  assert.ok(review.desired_outcome?.trim(), `${input.label}: summary must keep the real desired outcome`);
  assert.ok(review.key_details.length > 0, `${input.label}: summary must keep key details`);
  assert.ok(review.evidence_refs.length > 0, `${input.label}: summary must keep evidence IDs`);
  for (const ref of review.evidence_refs) {
    assert.ok(ref.id, `${input.label}: evidence ref must have an id`);
    assert.ok(ref.statement.trim(), `${input.label}: evidence ref must keep a source statement`);
  }
  const quotes = (input.trajectory.session.intake_answer_sources ?? []).flatMap(
    (row) => [
      ...(row.volunteered_bindings ?? []).map((binding) => binding.source_quote),
      row.raw_user_statement,
    ],
  );
  assert.ok(
    quotes.some((quote) => Boolean(quote && quote.trim())),
    `${input.label}: summary evidence must remain traceable to source quotes`,
  );
  const estimated = (input.trajectory.session.decision_context?.reality_facts ?? []).some(
    (row) => row.verification_level === "user_estimate",
  );
  const unknown = (input.trajectory.session.decision_context?.reality_facts ?? []).some(
    (row) => row.status === "unknown" || row.status === "declined",
  );
  if (estimated || unknown) {
    assert.ok(
      review.information_boundaries.length > 0,
      `${input.label}: estimate/unknown facts must remain bounded`,
    );
  }
  assert.equal(
    (input.trajectory.session.intake_answer_sources ?? []).length > 0,
    true,
    `${input.label}: original ASR must remain`,
  );
  assertCandidateTerminalConsumed({
    session: input.trajectory.session,
    lastTurnId: input.trajectory.lastTurnId,
    label: input.label,
  });
  assert.equal(
    assistantHasOldConfirmPrompt(input.trajectory.session),
    false,
    `${input.label}: ready candidate must not ask the user to reply confirm`,
  );
  const assistantText = lastAssistant(input.trajectory.session)?.content ?? "";
  assert.ok(
    assistantText.includes(review.decision_question!.trim()),
    `${input.label}: ready candidate must display the actual D2 question projection`,
  );
  assert.ok(
    review.key_details.some(
      (detail) =>
        Boolean(detail.display_text.trim()) &&
        assistantText.includes(detail.display_text.trim()),
    ),
    `${input.label}: ready candidate must display actual D2 key details`,
  );
  for (const ref of review.evidence_refs) {
    assert.equal(
      assistantText.includes(`${ref.id}:`),
      false,
      `${input.label}: user summary must not display internal evidence IDs`,
    );
  }
  assert.notEqual(
    input.trajectory.session.agent_v2?.current_phase,
    "awaiting_confirmation",
    `${input.label}: ready candidate must wait for summary without old confirm phase`,
  );
  const outer = await requireAuthoritativeSession(
    input.trajectory.session.session_id,
  );
  assert.equal(outer.revision, input.trajectory.revision);
  assert.equal(
    outer.last_committed_turn_id,
    input.trajectory.lastTurnId,
    `${input.label}: outer authority must bind the real stopping turn`,
  );
  assertZeroE3ASideEffects(
    input.trajectory.session,
    input.capture,
    input.label,
  );
}

function assertCandidateTerminalConsumed(input: {
  session: POJUSessionState;
  lastTurnId: string;
  label: string;
}): void {
  const asrMatches = (input.session.intake_answer_sources ?? []).filter(
    (row) => row.source_turn_id === input.lastTurnId,
  );
  assert.equal(
    asrMatches.length,
    1,
    `${input.label}: terminal turn must keep a unique ordinary ASR`,
  );
  assert.equal(asrMatches[0]?.turn_kind, "ordinary_answer");
  assert.equal(
    input.session.decision_understanding?.last_sent_question ?? null,
    null,
    `${input.label}: consumed last question activity pointer must be cleared`,
  );
  assert.equal(
    input.session.decision_understanding?.next_question_plan ?? null,
    null,
    `${input.label}: terminal output must not keep an old pending plan`,
  );
  assert.equal(
    input.session.adaptive_ask_plan ?? null,
    null,
    `${input.label}: terminal output must not keep an old adaptive plan`,
  );
}

async function rebuildE3AReadyMarcus(
  label: string,
  capture: CapturedRouteTurn,
): Promise<E3ATrajectory> {
  const trajectory = await runE3ACollectingTrajectory({
    label,
    opening: {
      statement: fixture.MARCUS_PUBLIC_FIRST,
      volunteeredOpening: true,
    },
    capture,
    maxAnswers: 8,
  });
  const inspected = await inspectE3ARound({
    session: trajectory.session,
    revision: trajectory.revision,
    label,
  });
  assert.equal(inspected.readiness.disposition, "ready_for_review");
  assert.equal(inspected.d2.ok, true);
  assert.equal(inspected.summary?.ok, true);
  return trajectory;
}

async function submitE3AFollowup(input: {
  session: POJUSessionState;
  revision: number;
  statement: string;
  clientTurnId: string;
  capture: CapturedRouteTurn;
  expectedRevision?: number;
  signal?: AbortSignal;
  appendMessage?: boolean;
}) {
  return submitOrdinary({
    prepared: {
      session: cloneJson(input.session),
      revision: input.revision,
      pending: {
        need_ids: [],
        fact_role_codes: [],
        question_text: "",
      },
    },
    statement: input.statement,
    clientTurnId: input.clientTurnId,
    expectedRevision: input.expectedRevision,
    signal: input.signal,
    appendMessage: input.appendMessage,
    capture: input.capture,
  });
}

function historyIdentity(session: POJUSessionState): Array<{
  role: string;
  client_id: string | null;
  content: string;
}> {
  return (session.messages ?? []).map((row) => ({
    role: row.role,
    client_id: row.client_id ?? null,
    content: row.content,
  }));
}

function assertBlobHasNoPfaArtifact(
  blob: unknown,
  artifact: QaPersonalFeatureArtifact,
  label: string,
): void {
  const raw = JSON.stringify(blob);
  for (const marker of [
    artifact.plain_analysis,
    artifact.basis_text,
    artifact.basis_text_marked,
    artifact.analysis_id,
    "personal_feature_analysis_id",
    "personal_feature_status",
    '"personal_feature"',
  ]) {
    if (!marker) continue;
    assert.equal(raw.includes(marker), false, `${label} must not include ${marker}`);
  }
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

    await check("e2c_slow_pfa_first_round_unlocks_primary_before_analysis", async () => {
      const profile = buildMarcusChicagoProfile();
      const tally = emptyCapture();
      const capture = emptyCapture();
      const pfaTally: E2CPfaTally = { calls: 0, usersByTurn: new Map() };
      const firstTurn = "e2c_slow_first";
      const e1Entered = new Map([[firstTurn, createE2CEnteredGate()]]);
      const pfaEntered = new Map([[firstTurn, createE2CEnteredGate()]]);
      const e1Hold = new Map([[firstTurn, createE2CReleaseGate()]]);
      const pfaHold = new Map([[firstTurn, createE2CReleaseGate()]]);
      const hooks = d1ChartHooks(
        createChartE1Caller({
          tally,
          buildOutput: e2cOpeningOrOrdinaryOutput,
          enteredByTurn: e1Entered,
          holdByTurn: e1Hold,
        }),
        createChartPfaCaller({
          tally: pfaTally,
          enteredByTurn: pfaEntered,
          holdByTurn: pfaHold,
        }),
        tally,
      );
      await withIsolatedRouteAsync(hooks, capture, async () => {
        const prepared = await prepareFreshChartSession("slow", profile);
        assert.equal(prepared.revision, 0);
        assert.equal(
          (prepared.session.messages ?? []).length,
          (prepared.record.session_snapshot.messages ?? []).length,
        );
        const evidence = createE2CTurnEvidence();
        let submitPromise: ReturnType<typeof submitFreshFirst> | null = null;
        try {
          submitPromise = submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: firstTurn,
            capture,
            profile,
            claimed_stored_profile_id: profile.id,
            onPrimaryComplete: evidence.onPrimaryComplete,
            onPersonalAnalysisEvent: evidence.onPersonalAnalysisEvent,
          });
          await waitWithWatchdog(e1Entered.get(firstTurn)!.promise, "slow_e1_entered");
          await waitWithWatchdog(pfaEntered.get(firstTurn)!.promise, "slow_pfa_entered");
          assert.equal(tally.e1_calls, 1);
          assert.equal(pfaTally.calls, 1);
          assert.equal(tally.old_primary_calls, 0);
          assert.equal(pfaHold.get(firstTurn)!.released, false);
          const pfaUser = pfaTally.usersByTurn.get(firstTurn);
          assert.ok(pfaUser, "slow first round PFA must receive a USER payload");
          assertPfaReceivedCompleteProfile(pfaUser, firstTurn);
          assert.ok(tally.last_e1_request);
          assertE1RequestHasNoChartOrPfa(tally.last_e1_request);
          e1Hold.get(firstTurn)!.release();
          const primary = await waitWithWatchdog(
            evidence.primaryReady,
            "slow_primary_complete",
          );
          assert.equal(pfaHold.get(firstTurn)!.released, false);
          assert.equal(primary.session_revision, 1);
          const serverAfterPrimary = await requireAuthoritativeSession(
            prepared.session.session_id,
          );
          assert.equal(serverAfterPrimary.revision, 1);
          assert.equal(serverAfterPrimary.last_committed_turn_id, firstTurn);
          await waitUntil(
            () =>
              evidence.evidence.analysis.some(
                (row) => row.type === "personal_analysis_pending",
              ),
            "slow_pending",
          );
          const pending = evidence.evidence.analysis.find(
            (row) => row.type === "personal_analysis_pending",
          );
          assert.ok(pending);
          assert.equal(pending?.source_turn_id, firstTurn);
          assert.equal(
            pending?.analysis_id == null || typeof pending?.analysis_id === "string",
            true,
          );
          assert.equal(
            evidence.evidence.analysis.some(
              (row) => row.type === "personal_analysis_completed",
            ),
            false,
          );
          assert.deepEqual(evidence.evidence.order.slice(0, 2), [
            "primary_complete",
            "personal_analysis_pending",
          ]);
          const assistant = lastAssistant(primary.session);
          assert.ok(assistant?.content);
          assert.equal((assistant?.options ?? []).length, 3);
          const asked = primary.session.decision_understanding?.last_sent_question;
          assert.ok(asked?.question_text, "slow PFA must still unlock a formal question");
          assertNoPfaLeak({ session: primary.session, requestBody: capture.request_body });
          assertUploadedMarcusBirth(capture.request_body);
          pfaHold.get(firstTurn)!.release();
          const result = await submitPromise;
          await finishAsyncCapture(capture);
          assert.equal(result.session_revision, 1);
          const completed = evidence.evidence.analysis.find(
            (row) => row.type === "personal_analysis_completed",
          );
          assert.ok(completed);
          assertAvailablePfaEvent({
            event: completed!,
            sourceTurnId: firstTurn,
            assistantMessageId: lastAssistant(result.session)?.client_id ?? null,
            attemptId: pending?.attempt_id ?? null,
          });
          assert.equal(tally.e1_calls, 1);
          assert.equal(pfaTally.calls, 1);
          assert.equal(tally.old_primary_calls, 0);
          console.log(
            `E2C_SLOW ${JSON.stringify({
              revision: result.session_revision,
              e1_calls: tally.e1_calls,
              pfa_calls: pfaTally.calls,
              old_primary_calls: tally.old_primary_calls,
              event_order: evidence.evidence.order,
              pending_analysis_id: pending?.analysis_id ?? null,
              question: asked?.question_text ?? null,
              suggestions: assistant?.options ?? [],
            })}`,
          );
        } finally {
          releaseE2CGates([e1Hold, pfaHold]);
          await settleE2CSubmit(submitPromise);
          await finishE2CCaptures([capture]);
        }
      });
    });

    await check("e2c_continue_fast_pfa_and_cross_round_reverse_pairing", async () => {
      const profile = buildMarcusChicagoProfile();
      const tally = emptyCapture();
      const dummy = emptyCapture();
      const captures = new Map<string, CapturedRouteTurn>();
      const pfaTally: E2CPfaTally = { calls: 0, usersByTurn: new Map() };
      const firstTurn = "e2c_chain_first";
      const secondTurn = "e2c_chain_second";
      const e1Entered = new Map([
        [firstTurn, createE2CEnteredGate()],
        [secondTurn, createE2CEnteredGate()],
      ]);
      const pfaEntered = new Map([
        [firstTurn, createE2CEnteredGate()],
        [secondTurn, createE2CEnteredGate()],
      ]);
      const pfaReturned = new Map([
        [firstTurn, createE2CEnteredGate()],
        [secondTurn, createE2CEnteredGate()],
      ]);
      const e1Hold = new Map([
        [firstTurn, createE2CReleaseGate()],
        [secondTurn, createE2CReleaseGate()],
      ]);
      const pfaHold = new Map([[firstTurn, createE2CReleaseGate()]]);
      const hooks = d1ChartHooks(
        createChartE1Caller({
          tally,
          buildOutput: e2cOpeningOrOrdinaryOutput,
          enteredByTurn: e1Entered,
          holdByTurn: e1Hold,
        }),
        createChartPfaCaller({
          tally: pfaTally,
          enteredByTurn: pfaEntered,
          holdByTurn: pfaHold,
          returnedByTurn: pfaReturned,
        }),
        tally,
      );
      await withIsolatedRouteAsync(
        hooks,
        dummy,
        async () => {
          const prepared = await prepareFreshChartSession("chain", profile);
          const firstEvidence = createE2CTurnEvidence();
          const secondEvidence = createE2CTurnEvidence();
          let firstSubmit: ReturnType<typeof submitFreshFirst> | null = null;
          let secondSubmit: ReturnType<typeof submitOrdinary> | null = null;
          try {
            firstSubmit = submitFreshFirst({
              session: prepared.session,
              revision: prepared.revision,
              statement: fixture.MARCUS_PUBLIC_FIRST,
              clientTurnId: firstTurn,
              capture: dummy,
              profile,
              claimed_stored_profile_id: profile.id,
              onPrimaryComplete: firstEvidence.onPrimaryComplete,
              onPersonalAnalysisEvent: firstEvidence.onPersonalAnalysisEvent,
            });
            await waitWithWatchdog(e1Entered.get(firstTurn)!.promise, "chain_first_e1");
            await waitWithWatchdog(pfaEntered.get(firstTurn)!.promise, "chain_first_pfa");
            e1Hold.get(firstTurn)!.release();
            const firstPrimary = await waitWithWatchdog(
              firstEvidence.primaryReady,
              "chain_first_primary",
            );
            assert.equal(firstPrimary.session_revision, 1);
            assert.equal(tally.e1_calls, 1);
            assert.equal(pfaTally.calls, 1);
            assert.equal(tally.old_primary_calls, 0);
            assert.equal(pfaHold.get(firstTurn)!.released, false);
            const firstCaptureEarly = captures.get(firstTurn);
            assert.ok(firstCaptureEarly);
            assertUploadedMarcusBirth(firstCaptureEarly?.request_body ?? null);
            await waitUntil(
              () =>
                firstEvidence.evidence.analysis.some(
                  (row) => row.type === "personal_analysis_pending",
                ),
              "chain_first_pending",
            );
            const firstPending = firstEvidence.evidence.analysis.find(
              (row) => row.type === "personal_analysis_pending",
            );
            const pending = pendingFromSession(firstPrimary.session);
            const answer = ordinaryAnswerForPending(pending);
            const beforeFacts = factCount(firstPrimary.session);
            const beforeAsked = budgetAsked(firstPrimary.session);
            secondSubmit = submitOrdinary({
              prepared: {
                session: firstPrimary.session,
                revision: firstPrimary.session_revision,
                pending,
              },
              statement: answer.statement,
              clientTurnId: secondTurn,
              capture: dummy,
              profile,
              claimed_stored_profile_id: profile.id,
              onPrimaryComplete: secondEvidence.onPrimaryComplete,
              onPersonalAnalysisEvent: secondEvidence.onPersonalAnalysisEvent,
            });
            await waitWithWatchdog(
              e1Entered.get(secondTurn)!.promise,
              "chain_second_e1",
            );
            await waitWithWatchdog(
              pfaEntered.get(secondTurn)!.promise,
              "chain_second_pfa",
            );
            await waitWithWatchdog(
              pfaReturned.get(secondTurn)!.promise,
              "chain_second_pfa_returned",
            );
            await new Promise<void>((resolve) => setImmediate(resolve));
            assert.equal(secondEvidence.evidence.primary, null);
            assert.equal(pfaHold.get(firstTurn)!.released, false);
            e1Hold.get(secondTurn)!.release();
            const secondPrimary = await waitWithWatchdog(
              secondEvidence.primaryReady,
              "chain_second_primary",
            );
            assert.equal(secondPrimary.session_revision, 2);
            await waitUntil(
              () =>
                secondEvidence.evidence.analysis.some(
                  (row) => row.type === "personal_analysis_completed",
                ),
              "chain_second_completed",
            );
            assert.deepEqual(secondEvidence.evidence.order.slice(0, 3), [
              "primary_complete",
              "personal_analysis_pending",
              "personal_analysis_completed",
            ]);
            const secondResult = await secondSubmit;
            const secondCapture = captures.get(secondTurn);
            assert.ok(secondCapture);
            await finishAsyncCapture(secondCapture!);
            assert.equal(secondResult.session_revision, 2);
            const asr = (secondResult.session.intake_answer_sources ?? []).find(
              (row) => row.source_turn_id === secondTurn,
            );
            assert.ok(asr, "second round ASR must exist while first PFA is unfinished");
            assert.equal(asr?.interpretation?.classification, "clear_answer");
            assert.ok(factCount(secondResult.session) > beforeFacts);
            assert.ok(budgetAsked(secondResult.session) > beforeAsked);
            const next = secondResult.session.decision_understanding?.last_sent_question;
            assert.ok(next?.question_text);
            assert.notEqual(next?.question_text, pending.question_text);
            assert.equal((lastAssistant(secondResult.session)?.options ?? []).length, 3);
            const secondPending = secondEvidence.evidence.analysis.find(
              (row) => row.type === "personal_analysis_pending",
            );
            const secondCompleted = secondEvidence.evidence.analysis.find(
              (row) => row.type === "personal_analysis_completed",
            );
            assert.ok(secondPending);
            assert.ok(secondCompleted);
            assertAvailablePfaEvent({
              event: secondCompleted!,
              sourceTurnId: secondTurn,
              assistantMessageId: lastAssistant(secondResult.session)?.client_id ?? null,
              attemptId: secondPending?.attempt_id ?? null,
            });
            assertNoPfaLeak({
              session: secondResult.session,
              requestBody: secondCapture?.request_body ?? null,
            });
            assertUploadedMarcusBirth(secondCapture?.request_body ?? null);
            assert.equal(tally.e1_calls, 2);
            assert.equal(pfaTally.calls, 2);
            assert.equal(
              firstEvidence.evidence.analysis.some(
                (row) => row.type === "personal_analysis_completed",
              ),
              false,
            );
            pfaHold.get(firstTurn)!.release();
            const firstResult = await firstSubmit;
            const firstCapture = captures.get(firstTurn);
            assert.ok(firstCapture);
            await finishAsyncCapture(firstCapture!);
            await waitUntil(
              () =>
                firstEvidence.evidence.analysis.some(
                  (row) => row.type === "personal_analysis_completed",
                ),
              "chain_first_completed",
            );
            const firstCompleted = firstEvidence.evidence.analysis.find(
              (row) => row.type === "personal_analysis_completed",
            );
            assert.ok(firstCompleted);
            assertAvailablePfaEvent({
              event: firstCompleted!,
              sourceTurnId: firstTurn,
              assistantMessageId: lastAssistant(firstResult.session)?.client_id ?? null,
              attemptId: firstPending?.attempt_id ?? null,
            });
            assert.notEqual(firstCompleted?.attempt_id, secondCompleted?.attempt_id);
            assert.notEqual(
              firstCompleted?.assistant_message_id,
              secondCompleted?.assistant_message_id,
            );
            assert.equal(tally.e1_calls, 2);
            assert.equal(pfaTally.calls, 2);
            assert.equal(tally.old_primary_calls, 0);
            const firstUser = pfaTally.usersByTurn.get(firstTurn);
            const secondUser = pfaTally.usersByTurn.get(secondTurn);
            assert.ok(firstUser);
            assert.ok(secondUser);
            assertPfaReceivedCompleteProfile(firstUser!, firstTurn);
            assertPfaReceivedCompleteProfile(secondUser!, secondTurn);
            console.log(
              `E2C_CHAIN ${JSON.stringify({
                first_revision: firstResult.session_revision,
                second_revision: secondResult.session_revision,
                e1_calls: tally.e1_calls,
                pfa_calls: pfaTally.calls,
                first_order: firstEvidence.evidence.order,
                second_order: secondEvidence.evidence.order,
                first_attempt: firstCompleted?.attempt_id ?? null,
                second_attempt: secondCompleted?.attempt_id ?? null,
                first_assistant: firstCompleted?.assistant_message_id ?? null,
                second_assistant: secondCompleted?.assistant_message_id ?? null,
                facts_after_second: factCount(secondResult.session),
              })}`,
            );
          } finally {
            releaseE2CGates([e1Hold, pfaHold]);
            await settleE2CSubmit(secondSubmit);
            await settleE2CSubmit(firstSubmit);
            await finishE2CCaptures([dummy, ...captures.values()]);
          }
        },
        {
          captureForBody: (body) => {
            const turnId =
              typeof body?.client_turn_id === "string"
                ? body.client_turn_id
                : "unknown";
            const existing = captures.get(turnId);
            if (existing) return existing;
            const created = emptyCapture();
            captures.set(turnId, created);
            return created;
          },
        },
      );
    });

    await check("e2c_pfa_failure_does_not_rollback_primary", async () => {
      const profile = buildMarcusChicagoProfile();
      const tally = emptyCapture();
      const capture = emptyCapture();
      const pfaTally: E2CPfaTally = { calls: 0, usersByTurn: new Map() };
      const firstTurn = "e2c_fail_first";
      const hooks = d1ChartHooks(
        createChartE1Caller({
          tally,
          buildOutput: e2cOpeningOrOrdinaryOutput,
        }),
        createChartPfaCaller({
          tally: pfaTally,
          throwError: "e2c_pfa_lowest_caller_failed",
        }),
        tally,
      );
      await withIsolatedRouteAsync(hooks, capture, async () => {
        const prepared = await prepareFreshChartSession("fail", profile);
        const evidence = createE2CTurnEvidence();
        let submitPromise: ReturnType<typeof submitFreshFirst> | null = null;
        try {
          submitPromise = submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: firstTurn,
            capture,
            profile,
            claimed_stored_profile_id: profile.id,
            onPrimaryComplete: evidence.onPrimaryComplete,
            onPersonalAnalysisEvent: evidence.onPersonalAnalysisEvent,
          });
          const result = await submitPromise;
          await finishAsyncCapture(capture);
          assert.equal(result.ok, true);
          assert.equal(result.session_revision, 1);
          assert.ok(evidence.evidence.primary);
          assert.equal(evidence.evidence.order[0], "primary_complete");
          const failed = evidence.evidence.analysis.find(
            (row) => row.type === "personal_analysis_failed",
          );
          assert.ok(failed, "lowest PFA caller throw must surface personal_analysis_failed");
          assert.equal(failed?.source_turn_id, firstTurn);
          const asked = result.session.decision_understanding?.last_sent_question;
          assert.ok(asked?.question_text);
          assert.equal((lastAssistant(result.session)?.options ?? []).length, 3);
          assert.ok(result.session.decision_context);
          const server = await requireAuthoritativeSession(prepared.session.session_id);
          assert.equal(server.revision, 1);
          assert.equal(server.last_committed_turn_id, firstTurn);
          assert.equal(tally.e1_calls, 1);
          assert.equal(pfaTally.calls, 1);
          assert.equal(tally.old_primary_calls, 0);
          assertNoPfaLeak({ session: result.session, requestBody: capture.request_body });
          console.log(
            `E2C_FAIL ${JSON.stringify({
              revision: result.session_revision,
              e1_calls: tally.e1_calls,
              pfa_calls: pfaTally.calls,
              event_order: evidence.evidence.order,
              fail_reason: failed?.reason ?? null,
              asked: budgetAsked(result.session),
              facts: factCount(result.session),
            })}`,
          );
        } finally {
          await settleE2CSubmit(submitPromise);
          await finishE2CCaptures([capture]);
        }
      });
    });

    await check("e2c_cancel_before_commit_has_no_erroneous_commit", async () => {
      const profile = buildMarcusChicagoProfile();
      const tally = emptyCapture();
      const capture = emptyCapture();
      const pfaTally: E2CPfaTally = { calls: 0, usersByTurn: new Map() };
      const firstTurn = "e2c_cancel_first";
      const controller = new AbortController();
      const e1Entered = new Map([[firstTurn, createE2CEnteredGate()]]);
      const pfaEntered = new Map([[firstTurn, createE2CEnteredGate()]]);
      const e1Hold = new Map([[firstTurn, createE2CReleaseGate()]]);
      const pfaHold = new Map([[firstTurn, createE2CReleaseGate()]]);
      const hooks = d1ChartHooks(
        createChartE1Caller({
          tally,
          buildOutput: e2cOpeningOrOrdinaryOutput,
          enteredByTurn: e1Entered,
          holdByTurn: e1Hold,
        }),
        createChartPfaCaller({
          tally: pfaTally,
          enteredByTurn: pfaEntered,
          holdByTurn: pfaHold,
        }),
        tally,
      );
      await withIsolatedRouteAsync(hooks, capture, async () => {
        const prepared = await prepareFreshChartSession("cancel", profile);
        const evidence = createE2CTurnEvidence();
        let submitPromise: ReturnType<typeof submitFreshFirst> | null = null;
        try {
          submitPromise = submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: firstTurn,
            capture,
            profile,
            claimed_stored_profile_id: profile.id,
            signal: controller.signal,
            onPrimaryComplete: evidence.onPrimaryComplete,
            onPersonalAnalysisEvent: evidence.onPersonalAnalysisEvent,
          });
          await waitWithWatchdog(e1Entered.get(firstTurn)!.promise, "cancel_e1");
          await waitWithWatchdog(pfaEntered.get(firstTurn)!.promise, "cancel_pfa");
          controller.abort();
          let thrown: unknown = null;
          try {
            await submitPromise;
          } catch (err) {
            thrown = err;
          }
          e1Hold.get(firstTurn)!.release();
          pfaHold.get(firstTurn)!.release();
          await finishAsyncCapture(capture);
          assert.equal(evidence.evidence.primary, null);
          assert.ok(thrown instanceof Error);
          assert.equal(
            thrown.name === "AbortError" || /abort/i.test(thrown.message),
            true,
          );
          const server = await requireAuthoritativeSession(prepared.session.session_id);
          assert.equal(server.revision, 0);
          assert.equal(server.last_committed_turn_id, null);
          console.log(
            `E2C_CANCEL ${JSON.stringify({
              thrown: thrown instanceof Error ? thrown.message : thrown,
              revision: server.revision,
              e1_calls: tally.e1_calls,
              pfa_calls: pfaTally.calls,
              primary_complete: evidence.evidence.primary,
              event_order: evidence.evidence.order,
            })}`,
          );
        } finally {
          if (!controller.signal.aborted) controller.abort();
          releaseE2CGates([e1Hold, pfaHold]);
          await settleE2CSubmit(submitPromise);
          await finishE2CCaptures([capture]);
        }
      });
    });

    await check("e2c_fresh_route_incomplete_opening_deps_rejected_before_kick", async () => {
      const capture = emptyCapture();
      const pfaTally: E2CPfaTally = { calls: 0, usersByTurn: new Map() };
      await withIsolatedRoute(
        {
          lightInterviewPrimaryE1: {
            lunaCaller: openingE1Caller({
              capture,
              volunteeredOpening: true,
            }),
            personalFeatureLunaCaller: createChartPfaCaller({
              tally: pfaTally,
            }),
          },
          primaryQaLunaCaller: createOldPrimaryCaller(capture),
        },
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession(
            "fresh_route_incomplete_opening_deps",
          );
          let thrown: unknown = null;
          let result: Awaited<ReturnType<typeof submitFreshFirst>> | null = null;
          try {
            result = await submitFreshFirst({
              session: prepared.session,
              revision: prepared.revision,
              statement: fixture.MARCUS_PUBLIC_FIRST,
              clientTurnId: "e2c_fresh_route_incomplete_opening_deps",
              capture,
            });
          } catch (err) {
            thrown = err;
          }
          assert.equal(Boolean(capture.request_body?.profile), false);
          assert.equal(capture.e1_calls, 0);
          assert.equal(capture.old_primary_calls, 0);
          assert.equal(pfaTally.calls, 0);
          if (result) {
            assertNoBusinessSeed(result.session, "fresh_route_incomplete_opening_deps");
          }
          console.log(
            `E2C_FRESH_ROUTE_INCOMPLETE ${JSON.stringify({
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
              pfa_calls: pfaTally.calls,
              thrown: thrown instanceof Error ? thrown.message : thrown,
              dc: result?.session.decision_context ?? null,
            })}`,
          );
        },
      );
    });

    let openingForwardDraft: Awaited<
      ReturnType<typeof captureUnattachedOpeningDraft>
    > | null = null;

    await check("e2c_opening_forward_draft_ready", async () => {
      openingForwardDraft = await captureUnattachedOpeningDraft(
        "opening_forward_draft",
      );
    });

    await check("e2c_missing_opening_capture_does_not_forward_pfa_substitute", async () => {
      assert.ok(
        openingForwardDraft,
        "openingForwardDraft prepare failed; refusing to invent draft state",
      );
      const draft = openingForwardDraft;
      const session = cloneJson(draft.session);
      const capture = emptyCapture();
      const pfaTally: E2CPfaTally = { calls: 0, usersByTurn: new Map() };
      const pfaCaller = createChartPfaCaller({ tally: pfaTally });
      const kicks: BridgeForwardCapture[] = [];
      const hooks: AdaptiveTurnTestHooks = {
        lightInterviewPrimaryE1: {
          lunaCaller: openingE1Caller({
            capture,
            volunteeredOpening: true,
          }),
          personalFeatureLunaCaller: pfaCaller,
        },
        primaryQaLunaCaller: createOldPrimaryCaller(capture),
        lightInterviewDeliveryPolicy: createLightInterviewDeliveryPolicyHook(),
        lightInterviewD1Candidate: fixture.createLightInterviewD1CandidateHook(),
      };
      const result = await runAdaptiveWithObservedBridge({
        kicks,
        label: "missing_opening_capture",
        run: () =>
          runAdaptiveQuestionTurn({
            session,
            statement: draft.statement,
            source_turn_id: draft.sourceTurnId,
            now: fixture.DI21_SYNTH_NOW,
            init_only: true,
            locale: "en",
            test_hooks: hooks,
          }),
      });
      assertExactObservedKick({
        kicks,
        sourceTurnId: draft.sourceTurnId,
        expectedCaller: undefined,
        result,
        label: "missing_opening_capture",
      });
      assert.equal(capture.e1_calls, 0);
      assert.equal(capture.old_primary_calls, 1);
      assert.equal(pfaTally.calls, 0);
      console.log(
        `E2C_MISSING_CAPTURE ${JSON.stringify({
          kicks: kicks.map((row) => ({
            source_turn_id: row.source_turn_id,
            forwarded: row.testLunaCaller != null,
          })),
          pfa_calls: pfaTally.calls,
          e1_calls: capture.e1_calls,
          old_primary_calls: capture.old_primary_calls,
          ...adaptiveTurnDiagnostic(result),
        })}`,
      );
    });

    await check("e2c_opening_capture_forwards_pfa_substitute_by_reference", async () => {
      assert.ok(
        openingForwardDraft,
        "openingForwardDraft prepare failed; refusing to invent draft state",
      );
      const draft = openingForwardDraft;
      const capture = emptyCapture();
      const pfaTally: E2CPfaTally = { calls: 0, usersByTurn: new Map() };
      const pfaCaller = createChartPfaCaller({ tally: pfaTally });
      const kicks: BridgeForwardCapture[] = [];
      const session = cloneJson(draft.session);
      const openingCapture = emptyOpeningCapture();
      const hooks: AdaptiveTurnTestHooks = {
        lightInterviewPrimaryE1: {
          lunaCaller: openingE1Caller({
            capture,
            volunteeredOpening: true,
          }),
          personalFeatureLunaCaller: pfaCaller,
        },
        primaryQaLunaCaller: createOldPrimaryCaller(capture),
        lightInterviewDeliveryPolicy: createLightInterviewDeliveryPolicyHook(),
        lightInterviewD1Candidate: fixture.createLightInterviewD1CandidateHook(),
        lightInterviewOpeningCapture: openingCapture,
      };
      const result = await runAdaptiveWithObservedBridge({
        kicks,
        label: "opening_capture_forward",
        run: () =>
          runAdaptiveQuestionTurn({
            session,
            statement: draft.statement,
            source_turn_id: draft.sourceTurnId,
            now: fixture.DI21_SYNTH_NOW,
            init_only: true,
            locale: "en",
            test_hooks: hooks,
          }),
      });
      assertExactObservedKick({
        kicks,
        sourceTurnId: draft.sourceTurnId,
        expectedCaller: pfaCaller,
        result,
        label: "opening_capture_forward",
      });
      assert.equal(kicks[0]?.testLunaCaller, pfaCaller);
      assert.equal(capture.e1_calls, 1);
      assert.equal(capture.old_primary_calls, 0);
      assert.equal(
        pfaTally.calls,
        0,
        "no-chart PFA may skip the substitute after a successful forward",
      );
      console.log(
        `E2C_OPENING_CAPTURE_FORWARD ${JSON.stringify({
          kicks: kicks.map((row) => ({
            source_turn_id: row.source_turn_id,
            forwarded_same_ref: row.testLunaCaller === pfaCaller,
          })),
          pfa_calls: pfaTally.calls,
          e1_calls: capture.e1_calls,
          old_primary_calls: capture.old_primary_calls,
          opening_e1_ok: openingCapture.e1_ok,
          ...adaptiveTurnDiagnostic(result),
        })}`,
      );
    });

    await check("e2c_ordinary_incomplete_deps_do_not_forward_pfa_substitute", async () => {
      const prepared = await prepareLegalSentQuestion(
        "ordinary_incomplete_pfa_forward",
      );
      const answer = ordinaryAnswerForPending(prepared.pending);
      const sourceTurnId = "e2c_ordinary_incomplete_pfa_forward";
      const inbound = fixture.appendUserAuthoredMessage(cloneJson(prepared.session), {
        statement: answer.statement,
        sourceTurnId,
        timestamp: fixture.DI21_SYNTH_NOW,
      });
      const beforeFacts = factCount(prepared.session);
      const beforeAsked = budgetAsked(prepared.session);
      const sentBefore = lastSentIdentity(prepared.session);
      const beforePlanId =
        prepared.session.adaptive_ask_plan?.plan_id ??
        prepared.session.decision_understanding?.next_question_plan?.plan_id ??
        null;
      assertNoChartSession(prepared.session, "ordinary_incomplete_pfa_forward");
      const capture = emptyCapture();
      const pfaTally: E2CPfaTally = { calls: 0, usersByTurn: new Map() };
      const pfaCaller = createChartPfaCaller({ tally: pfaTally });
      const kicks: BridgeForwardCapture[] = [];
      const hooks: AdaptiveTurnTestHooks = {
        lightInterviewPrimaryE1: {
          lunaCaller: createE1Caller({
            capture,
            buildOutput: () => ({}),
          }),
          personalFeatureLunaCaller: pfaCaller,
        },
        primaryQaLunaCaller: createRejectingOldPrimaryCaller(capture),
      };
      const result = await runAdaptiveWithObservedBridge({
        kicks,
        label: "ordinary_incomplete_deps",
        run: () =>
          runAdaptiveQuestionTurn({
            session: inbound,
            statement: answer.statement,
            source_turn_id: sourceTurnId,
            now: fixture.DI21_SYNTH_NOW,
            locale: "en",
            test_hooks: hooks,
          }),
      });
      assertExactObservedKick({
        kicks,
        sourceTurnId,
        expectedCaller: undefined,
        result,
        label: "ordinary_incomplete_deps",
      });
      assert.equal(capture.e1_calls, 0);
      assert.equal(capture.old_primary_calls, 0);
      assert.equal(pfaTally.calls, 0);
      assert.equal(result.outcome, "answer_interpretation_failed");
      assert.equal(
        result.ask_error,
        "call_failed:light_interview_candidate_incomplete",
      );
      assert.equal(result.plan, null);
      assert.equal(result.authorized_question, null);
      assert.equal(factCount(result.session), beforeFacts);
      assert.equal(budgetAsked(result.session), beforeAsked);
      assert.deepEqual(lastSentIdentity(result.session), sentBefore);
      assert.equal(
        result.session.adaptive_ask_plan?.plan_id ??
          result.session.decision_understanding?.next_question_plan?.plan_id ??
          null,
        beforePlanId,
        "ordinary incomplete deps must not write a new plan",
      );
      console.log(
        `E2C_ORDINARY_INCOMPLETE_FORWARD ${JSON.stringify({
          kicks: kicks.map((row) => ({
            source_turn_id: row.source_turn_id,
            forwarded: row.testLunaCaller != null,
          })),
          pfa_calls: pfaTally.calls,
          e1_calls: capture.e1_calls,
          old_primary_calls: capture.old_primary_calls,
          facts: factCount(result.session),
          asked: budgetAsked(result.session),
          ...adaptiveTurnDiagnostic(result),
        })}`,
      );
    });

    await check("e2c_completed_pfa_attachment_is_stripped_on_real_upload", async () => {
      const profile = buildMarcusChicagoProfile();
      const tally = emptyCapture();
      const capture = emptyCapture();
      const pfaTally: E2CPfaTally = { calls: 0, usersByTurn: new Map() };
      const hooks = d1ChartHooks(
        createChartE1Caller({
          tally,
          buildOutput: e2cOpeningOrOrdinaryOutput,
        }),
        createChartPfaCaller({ tally: pfaTally }),
        tally,
      );
      assertLowestSubstitutesInstalled(hooks);
      await withIsolatedRoute(hooks, capture, async () => {
        const prepared = await prepareFreshChartSession("pfa_upload", profile);
        const firstTurn = "e2c_pfa_upload_first";
        const first = await submitFreshFirst({
          session: prepared.session,
          revision: prepared.revision,
          statement: fixture.MARCUS_PUBLIC_FIRST,
          clientTurnId: firstTurn,
          capture,
          profile,
          claimed_stored_profile_id: profile.id,
        });
        assert.equal(first.ok, true);
        assert.equal(first.session_revision, 1);
        assert.equal(tally.e1_calls, 1);
        assert.equal(pfaTally.calls, 1);
        assert.equal(tally.old_primary_calls, 0);
        const completed = capture.sse_frames.find(
          (row) => row.type === "personal_analysis_completed",
        );
        const artifact = isPlainObject(completed?.artifact)
          ? (completed.artifact as QaPersonalFeatureArtifact)
          : null;
        assert.ok(artifact, "first round must yield a parser-available PFA artifact");
        assert.equal(artifact.status, "available");
        assert.equal(artifact.plain_analysis, E2C_PFA_PLAIN);
        assert.ok(artifact.basis_text.trim().length > 0);
        const assistant = lastAssistant(first.session);
        assert.ok(assistant?.client_id, "first assistant identity required");
        const record = recordFromArtifact({
          artifact,
          assistant_message_id: assistant!.client_id!,
          owner_key: first.session.session_id,
          status: "available",
          attempt_started_at:
            typeof completed?.attempt_started_at === "string"
              ? completed.attempt_started_at
              : undefined,
          attempt_seq:
            typeof completed?.attempt_seq === "number"
              ? completed.attempt_seq
              : 1,
        });
        const attachedMessages = (first.session.messages ?? []).map((row) =>
          row.role === "assistant" && row.client_id === assistant!.client_id
            ? attachPersonalFeatureMetaToMessage(row, record)
            : row,
        );
        const attachedSession: POJUSessionState = {
          ...first.session,
          messages: attachedMessages,
        };
        const attachedAssistant = lastAssistant(attachedSession);
        assert.equal(
          attachedAssistant?.meta?.personal_feature?.plain_analysis,
          artifact.plain_analysis,
        );
        assert.equal(
          attachedAssistant?.meta?.personal_feature?.basis_text,
          artifact.basis_text,
        );
        assert.equal(
          attachedAssistant?.meta?.personal_feature?.analysis_id,
          artifact.analysis_id,
        );
        assert.equal(
          attachedAssistant?.meta?.personal_feature_analysis_id,
          artifact.analysis_id,
        );
        const historyBefore = historyIdentity(attachedSession);
        const originalAssistant = historyBefore.find(
          (row) => row.role === "assistant" && row.client_id === assistant!.client_id,
        );
        assert.ok(originalAssistant);
        const pending = pendingFromSession(first.session);
        const answer = ordinaryAnswerForPending(pending);
        const beforeFacts = factCount(first.session);
        const secondTurn = "e2c_pfa_upload_second";
        const second = await submitOrdinary({
          prepared: {
            session: attachedSession,
            revision: first.session_revision,
            pending,
          },
          statement: answer.statement,
          clientTurnId: secondTurn,
          capture,
          profile,
          claimed_stored_profile_id: profile.id,
        });
        assert.equal(second.ok, true);
        assert.equal(second.session_revision, 2);
        assert.equal(tally.e1_calls, 2);
        assert.equal(pfaTally.calls, 2);
        assert.equal(tally.old_primary_calls, 0);
        assertBlobHasNoPfaArtifact(
          capture.request_body,
          artifact,
          "uploaded chat body",
        );
        assertBlobHasNoPfaArtifact(
          tally.last_e1_request,
          artifact,
          "E1 request",
        );
        assertBlobHasNoPfaArtifact(
          second.session.decision_context?.reality_facts ?? [],
          artifact,
          "authoritative facts",
        );
        assertBlobHasNoPfaArtifact(
          second.session.decision_understanding?.last_sent_question ?? null,
          artifact,
          "question authorization",
        );
        const historyAfter = historyIdentity(second.session);
        assert.deepEqual(
          historyAfter.slice(0, historyBefore.length).map((row) => ({
            role: row.role,
            client_id: row.client_id,
            content: row.content,
          })),
          historyBefore,
        );
        const preservedAssistant = historyAfter.find(
          (row) => row.role === "assistant" && row.client_id === assistant!.client_id,
        );
        assert.equal(preservedAssistant?.content, originalAssistant?.content);
        const asr = (second.session.intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === secondTurn,
        );
        assert.ok(asr, "second round ASR must exist after attached PFA upload");
        assert.equal(asr?.interpretation?.classification, "clear_answer");
        assert.ok(factCount(second.session) > beforeFacts);
        const next = second.session.decision_understanding?.last_sent_question;
        assert.ok(next?.question_text);
        assert.notEqual(next?.question_text, pending.question_text);
        const server = await requireAuthoritativeSession(prepared.session.session_id);
        assert.equal(server.revision, 2);
        assert.equal(server.last_committed_turn_id, secondTurn);
        console.log(
          `E2C_PFA_UPLOAD ${JSON.stringify({
            first_revision: first.session_revision,
            second_revision: second.session_revision,
            analysis_id: artifact.analysis_id,
            assistant_id: assistant?.client_id ?? null,
            attached_plain: attachedAssistant?.meta?.personal_feature?.plain_analysis ?? null,
            e1_calls: tally.e1_calls,
            pfa_calls: pfaTally.calls,
            facts_before: beforeFacts,
            facts_after: factCount(second.session),
            history_prefix: historyAfter.slice(0, historyBefore.length),
          })}`,
        );
      });
    });

    await check("e3a_marcus_public_collects_to_ready_and_builds_d2_summary", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        e3aHooks(
          {
            statement: fixture.MARCUS_PUBLIC_FIRST,
            volunteeredOpening: true,
          },
          capture,
        ),
        capture,
        async () => {
          const trajectory = await runE3ACollectingTrajectory({
            label: "e3a_marcus",
            opening: {
              statement: fixture.MARCUS_PUBLIC_FIRST,
              volunteeredOpening: true,
            },
            capture,
            maxAnswers: 8,
          });
          assert.equal(trajectory.questions, 7);
          assert.equal(trajectory.answers, 7);
          assert.equal(trajectory.e1_calls, 8);
          assert.equal(trajectory.old_primary_calls, 0);
          const bindings = assertOpeningVolunteeredBindings({
            session: trajectory.session,
            sourceTurnId: "e3a_marcus_first",
            statement: fixture.MARCUS_PUBLIC_FIRST,
            minCount: 3,
          });
          assert.ok(bindings.length >= 3);
          await assertE3AReadySummary({
            trajectory,
            capture,
            label: "e3a_marcus",
          });
          console.log(
            `E3A_MARCUS ${JSON.stringify({
              questions: trajectory.questions,
              answers: trajectory.answers,
              e1_calls: trajectory.e1_calls,
              revision: trajectory.revision,
              rounds: trajectory.rounds,
            })}`,
          );
        },
      );
    });

    await check("e3a_rich_opening_stops_early_and_builds_d2_summary", async () => {
      const capture = emptyCapture();
      const opening: E3AOpeningSpec = {
        statement: fixture.MARCUS_RICH_FIRST,
        volunteeredOpening: true,
        claims: fixture.D1_RICH_OPENING_VOLUNTEERED_CLAIMS,
      };
      await withIsolatedRoute(e3aHooks(opening, capture), capture, async () => {
        const trajectory = await runE3ACollectingTrajectory({
          label: "e3a_rich",
          opening,
          capture,
          maxAnswers: 8,
        });
        assert.equal(trajectory.questions, 3);
        assert.equal(trajectory.answers, 3);
        assert.equal(trajectory.e1_calls, 4);
        assert.equal(trajectory.old_primary_calls, 0);
        await assertE3AReadySummary({
          trajectory,
          capture,
          label: "e3a_rich",
        });
        console.log(
          `E3A_RICH ${JSON.stringify({
            questions: trajectory.questions,
            answers: trajectory.answers,
            e1_calls: trajectory.e1_calls,
            revision: trajectory.revision,
            rounds: trajectory.rounds,
          })}`,
        );
      });
    });

    await check("e3a_single_fact_budget_blocks_without_summary", async () => {
      const capture = emptyCapture();
      const opening: E3AOpeningSpec = {
        statement: fixture.MARCUS_PUBLIC_FIRST,
        volunteeredOpening: false,
      };
      await withIsolatedRoute(e3aHooks(opening, capture), capture, async () => {
        const trajectory = await runE3ACollectingTrajectory({
          label: "e3a_single_fact",
          opening,
          capture,
          maxAnswers: 8,
        });
        assert.equal(trajectory.questions, 7);
        assert.equal(trajectory.answers, 7);
        const inspected = await inspectE3ARound({
          session: trajectory.session,
          revision: trajectory.revision,
          label: "e3a_single_fact",
        });
        assert.equal(inspected.readiness.disposition, "blocked");
        assert.equal(inspected.readiness.blocked_reason, "budget_exhausted");
        assert.equal(inspected.readiness.missing.length, 3);
        assert.deepEqual(
          [
            ...new Set(
              inspected.readiness.missing.map((row) =>
                fixture.bareLightInterviewRole(row.role_code),
              ),
            ),
          ].sort(),
          ["exit_criterion", "goal_priority", "risk_tolerance"],
        );
        assertCandidateTerminalConsumed({
          session: trajectory.session,
          lastTurnId: trajectory.lastTurnId,
          label: "e3a_single_fact",
        });
        console.log(
          `E3A_SINGLE_FACT_MISSING ${JSON.stringify({
            missing: inspected.readiness.missing,
            rounds: trajectory.rounds,
            can_ask:
              trajectory.session.decision_understanding?.readiness.can_ask ?? null,
          })}`,
        );
        assert.equal(inspected.d2.ok, false);
        assert.equal(inspected.summary?.ok ?? false, false);
        assert.equal(
          inspected.readiness.can_send_another_ordinary_question,
          false,
          "budget block must not allow an eighth question",
        );
        assert.equal(budgetAsked(trajectory.session), 7);
        assert.equal(
          assistantHasOldConfirmPrompt(trajectory.session),
          false,
          "blocked candidate must not present a confirmable summary",
        );
        assertZeroE3ASideEffects(
          trajectory.session,
          capture,
          "e3a_single_fact",
        );
        const blockedE1 = capture.e1_calls;
        const beforeBudget = budgetAsked(trajectory.session);
        const beforeFacts = factCount(trajectory.session);
        const blockedFollowup = await submitE3AFollowup({
          session: trajectory.session,
          revision: trajectory.revision,
          statement: "yes",
          clientTurnId: "e3a_single_fact_blocked_yes",
          capture,
        });
        const blockedOuter = await requireAuthoritativeSession(
          trajectory.session.session_id,
        );
        assert.equal(blockedFollowup.ok, true);
        assert.equal(blockedOuter.revision, blockedFollowup.session_revision);
        assert.equal(
          blockedOuter.last_committed_turn_id,
          "e3a_single_fact_blocked_yes",
        );
        assert.equal(capture.e1_calls, blockedE1);
        assert.equal(capture.old_primary_calls, 0);
        assert.equal(budgetAsked(blockedFollowup.session), beforeBudget);
        assert.equal(factCount(blockedFollowup.session), beforeFacts);
        assert.equal(
          (blockedFollowup.session.messages ?? []).some(
            (row) =>
              row.role === "user" &&
              row.client_id === "e3a_single_fact_blocked_yes" &&
              row.content === "yes",
          ),
          true,
        );
        assert.equal(
          assistantHasOldConfirmPrompt(blockedFollowup.session),
          false,
        );
        assertZeroE3ASideEffects(
          blockedFollowup.session,
          capture,
          "e3a_single_fact_blocked_followup",
        );
        const secondBlocked = await submitE3AFollowup({
          session: blockedFollowup.session,
          revision: blockedFollowup.session_revision,
          statement: "I also need a written start date.",
          clientTurnId: "e3a_single_fact_blocked_second",
          capture,
        });
        const secondOuter = await requireAuthoritativeSession(
          trajectory.session.session_id,
        );
        assert.equal(secondBlocked.ok, true);
        assert.equal(secondOuter.revision, secondBlocked.session_revision);
        assert.equal(capture.e1_calls, blockedE1);
        assert.equal(budgetAsked(secondBlocked.session), beforeBudget);
        assert.equal(factCount(secondBlocked.session), beforeFacts);
        assertZeroE3ASideEffects(
          secondBlocked.session,
          capture,
          "e3a_single_fact_blocked_second",
        );
        console.log(
          `E3A_SINGLE_FACT ${JSON.stringify({
            questions: trajectory.questions,
            answers: trajectory.answers,
            missing: inspected.readiness.missing.length,
            missing_ids: inspected.readiness.missing,
            disposition: inspected.readiness.disposition,
            blocked_reason: inspected.readiness.blocked_reason ?? null,
            can_ask: trajectory.session.decision_understanding?.readiness.can_ask ?? null,
            d2_ok: inspected.d2.ok,
            rounds: trajectory.rounds,
          })}`,
        );
      });
    });

    await check("e3a_single_volunteered_fact_budget_blocks_with_two_gaps", async () => {
      const capture = emptyCapture();
      const opening: E3AOpeningSpec = {
        statement: fixture.MARCUS_PUBLIC_FIRST,
        volunteeredOpening: true,
        claims: [fixture.D1_OPENING_VOLUNTEERED_CLAIMS[0]!],
      };
      await withIsolatedRoute(e3aHooks(opening, capture), capture, async () => {
        const trajectory = await runE3ACollectingTrajectory({
          label: "e3a_single_volunteered",
          opening,
          capture,
          maxAnswers: 8,
        });
        assert.equal(trajectory.questions, 7);
        assert.equal(trajectory.answers, 7);
        const inspected = await inspectE3ARound({
          session: trajectory.session,
          revision: trajectory.revision,
          label: "e3a_single_volunteered",
        });
        console.log(
          `E3A_SINGLE_VOLUNTEERED_MISSING ${JSON.stringify({
            missing: inspected.readiness.missing,
            rounds: trajectory.rounds,
          })}`,
        );
        assert.equal(inspected.readiness.disposition, "blocked");
        assert.equal(inspected.readiness.blocked_reason, "budget_exhausted");
        const firstRound = trajectory.rounds[0];
        assert.ok(firstRound, "volunteered control must record the opening readiness");
        const initialMissing = e3aBareRoleList(
          e3aRoundStringList(firstRound, "missing_roles"),
        );
        assert.equal(
          firstRound.missing,
          9,
          "opening volunteered desired_outcome must leave the original 9 missing roles",
        );
        assert.equal(initialMissing.length, 9);
        const consumedFilled = new Set<string>();
        for (const round of trajectory.rounds.slice(1)) {
          const answered = e3aRoundStringList(round, "answered_roles");
          const consumed = e3aRoundStringList(round, "consumed_roles");
          assert.ok(
            consumed.length > 0,
            "each volunteered-control answer must record consumed authorized roles",
          );
          for (const role of [...answered, ...consumed]) {
            assert.equal(
              e3aRoleFilled(trajectory.session, role),
              true,
              `asked and consumed role ${role} must be filled`,
            );
          }
          for (const role of consumed) {
            if (e3aRoleFilled(trajectory.session, role)) {
              consumedFilled.add(e3aBareRole(role));
            }
          }
        }
        const remainder = initialMissing.filter((role) => !consumedFilled.has(role));
        const terminalMissing = e3aBareRoleList(
          inspected.readiness.missing.map((row) => row.role_code),
        );
        for (const role of terminalMissing) {
          assert.equal(
            e3aRoleFilled(trajectory.session, role),
            false,
            `volunteered control missing role ${role} must remain unfilled`,
          );
        }
        console.log(
          `E3A_SINGLE_VOLUNTEERED_DIFF ${JSON.stringify({
            initial_missing: initialMissing,
            consumed_filled: [...consumedFilled].sort(),
            remainder,
            terminal_missing: terminalMissing,
          })}`,
        );
        assert.deepEqual(
          remainder,
          terminalMissing,
          "volunteered control missing set must match the opening-missing minus consumed-filled remainder",
        );
        assert.equal(inspected.readiness.missing.length, 2);
        assert.deepEqual(terminalMissing, ["exit_criterion", "goal_priority"]);
        assert.equal(
          trajectory.rounds[trajectory.rounds.length - 1]?.missing,
          2,
          "seven answers must leave exactly 2 missing roles",
        );
        assert.equal(inspected.d2.ok, false);
        assert.equal(inspected.summary?.ok ?? false, false);
        assert.equal(
          inspected.readiness.can_send_another_ordinary_question,
          false,
        );
        assert.equal(budgetAsked(trajectory.session), 7);
        assertCandidateTerminalConsumed({
          session: trajectory.session,
          lastTurnId: trajectory.lastTurnId,
          label: "e3a_single_volunteered",
        });
        assert.equal(assistantHasOldConfirmPrompt(trajectory.session), false);
        assertZeroE3ASideEffects(
          trajectory.session,
          capture,
          "e3a_single_volunteered",
        );
      });
    });

    await check("e3a_ready_text_confirm_labels_have_zero_side_effects", async () => {
      const texts = [
        "yes",
        "确认",
        "确认并生成报告",
        deliveryConfirmButtonLabel("en"),
        deliveryConfirmButtonLabel("zh"),
        understandingGateConfirmButtonLabel("en"),
        understandingGateConfirmButtonLabel("zh"),
      ];
      for (const [index, text] of texts.entries()) {
        const capture = emptyCapture();
        await withIsolatedRoute(
          e3aHooks(
            {
              statement: fixture.MARCUS_PUBLIC_FIRST,
              volunteeredOpening: true,
            },
            capture,
          ),
          capture,
          async () => {
            const ready = await rebuildE3AReadyMarcus(
              `e3a_confirm_${index}`,
              capture,
            );
            const beforeFacts = factCount(ready.session);
            const beforeBudget = budgetAsked(ready.session);
            const beforeEvents = confirmationEventCount(ready.session);
            const beforePromoted = promotedFactCount(ready.session);
            const beforeE1 = capture.e1_calls;
            const result = await submitE3AFollowup({
              session: ready.session,
              revision: ready.revision,
              statement: text,
              clientTurnId: `e3a_confirm_${index}_text`,
              capture,
            });
            const outer = await requireAuthoritativeSession(
              ready.session.session_id,
            );
            assert.equal(result.ok, true);
            assert.equal(outer.revision, result.session_revision);
            assert.equal(outer.last_committed_turn_id, `e3a_confirm_${index}_text`);
            const session = result.session;
            assert.equal(confirmationEventCount(session), beforeEvents);
            assert.equal(promotedFactCount(session), beforePromoted);
            assert.equal(factCount(session), beforeFacts);
            assert.equal(budgetAsked(session), beforeBudget);
            assert.equal(capture.old_primary_calls, 0);
            assert.equal(capture.e1_calls, beforeE1);
            assertZeroE3ASideEffects(session, capture, `e3a_confirm_${index}`);
            assert.equal(
              (session.messages ?? []).some(
                (row) =>
                  row.role === "user" &&
                  row.client_id === `e3a_confirm_${index}_text` &&
                  row.content === text,
              ),
              true,
              "confirm text must be preserved on the post-submit local session",
            );
            assert.notEqual(session.agent_v2?.current_phase, "awaiting_confirmation");
            console.log(
              `E3A_CONFIRM_TEXT ${JSON.stringify({
                text,
                revision: result.session_revision,
                outer_revision: outer.revision,
                e1_calls: capture.e1_calls,
                old_primary_calls: capture.old_primary_calls,
              })}`,
            );
          },
        );
      }
    });

    await check("e3a_ready_supplement_text_keeps_candidate_boundary", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        e3aHooks(
          {
            statement: fixture.MARCUS_PUBLIC_FIRST,
            volunteeredOpening: true,
          },
          capture,
        ),
        capture,
        async () => {
          const ready = await rebuildE3AReadyMarcus("e3a_supplement", capture);
          const supplement =
            "I also need to keep a written Austin start date before I resign.";
          const beforeFacts = factCount(ready.session);
          const beforeBudget = budgetAsked(ready.session);
          const beforeE1 = capture.e1_calls;
          const result = await submitE3AFollowup({
            session: ready.session,
            revision: ready.revision,
            statement: supplement,
            clientTurnId: "e3a_supplement_text",
            capture,
          });
          const outer = await requireAuthoritativeSession(
            ready.session.session_id,
          );
          assert.equal(result.ok, true);
          assert.equal(outer.revision, result.session_revision);
          assert.equal(outer.last_committed_turn_id, "e3a_supplement_text");
          const session = result.session;
          assert.equal(factCount(session), beforeFacts);
          assert.equal(budgetAsked(session), beforeBudget);
          assert.equal(capture.e1_calls, beforeE1);
          assertZeroE3ASideEffects(session, capture, "e3a_supplement");
          assert.equal(
            (session.messages ?? []).some(
              (row) =>
                row.role === "user" &&
                row.client_id === "e3a_supplement_text" &&
                row.content === supplement,
            ),
            true,
            "supplement input must be preserved on the post-submit local session",
          );
          assert.notEqual(
            session.agent_v2?.current_phase,
            "awaiting_confirmation",
          );
          const second = await submitE3AFollowup({
            session,
            revision: result.session_revision,
            statement: "yes",
            clientTurnId: "e3a_supplement_second",
            capture,
          });
          const secondOuter = await requireAuthoritativeSession(
            ready.session.session_id,
          );
          assert.equal(second.ok, true);
          assert.equal(secondOuter.revision, second.session_revision);
          assert.equal(secondOuter.last_committed_turn_id, "e3a_supplement_second");
          assert.equal(capture.e1_calls, beforeE1);
          assert.equal(factCount(second.session), beforeFacts);
          assert.equal(budgetAsked(second.session), beforeBudget);
          assert.equal(
            (second.session.messages ?? []).some(
              (row) =>
                row.role === "user" &&
                row.client_id === "e3a_supplement_second" &&
                row.content === "yes",
            ),
            true,
          );
          assertZeroE3ASideEffects(second.session, capture, "e3a_supplement_second");
          console.log(
            `E3A_SUPPLEMENT ${JSON.stringify({
              phase: session.agent_v2?.current_phase ?? null,
              facts: factCount(session),
              revision: result.session_revision,
              outer_revision: outer.revision,
              second_revision: second.session_revision,
              e1_calls: capture.e1_calls,
            })}`,
          );
        },
      );
    });

    await check("e3a_ready_replay_stale_revision_cancel_persist_fail_have_zero_side_effects", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        e3aHooks(
          {
            statement: fixture.MARCUS_PUBLIC_FIRST,
            volunteeredOpening: true,
          },
          capture,
        ),
        capture,
        async () => {
          const ready = await rebuildE3AReadyMarcus("e3a_ready_guard", capture);
          const replay = await submitE3AFollowup({
            session: ready.session,
            revision: ready.revision,
            statement: ready.lastStatement,
            clientTurnId: ready.lastTurnId,
            appendMessage: false,
            capture,
          });
          assert.equal(replay.turn_idempotent, true);
          const afterReplay = await requireAuthoritativeSession(
            ready.session.session_id,
          );
          assert.equal(afterReplay.revision, ready.revision);
          assert.equal(afterReplay.last_committed_turn_id, ready.lastTurnId);
          assertZeroE3ASideEffects(replay.session, capture, "e3a_replay");

          let stale: unknown = null;
          try {
            await submitE3AFollowup({
              session: ready.session,
              revision: ready.revision,
              statement: "yes",
              clientTurnId: "e3a_stale_yes",
              expectedRevision: ready.revision - 1,
              capture,
            });
          } catch (err) {
            stale = err;
          }
          assert.ok(stale instanceof ClientSessionAuthorityError);
          const afterStale = await requireAuthoritativeSession(
            ready.session.session_id,
          );
          assert.equal(afterStale.revision, ready.revision);

          const controller = new AbortController();
          controller.abort();
          let cancelled: unknown = null;
          try {
            await submitE3AFollowup({
              session: ready.session,
              revision: ready.revision,
              statement: "确认",
              clientTurnId: "e3a_cancel_confirm",
              signal: controller.signal,
              capture,
            });
          } catch (err) {
            cancelled = err;
          }
          assert.ok(cancelled instanceof Error);
          const afterCancel = await requireAuthoritativeSession(
            ready.session.session_id,
          );
          assert.equal(afterCancel.revision, ready.revision);
          assert.equal(afterCancel.last_committed_turn_id, ready.lastTurnId);
          assertZeroE3ASideEffects(ready.session, capture, "e3a_cancel");
        },
      );

      const persistCapture = emptyCapture();
      const persistArmed = { current: false };
      const persistSessionId = { current: "" };
      const persistCasLog: Array<Record<string, unknown>> = [];
      const persistHits = { count: 0 };
      const persistStore = wrapMemoryStoreWithIntakeCasOutage({
        armed: persistArmed,
        sessionId: persistSessionId,
        expectedRevision: 8,
        turnId: "e3a_persist_yes",
        log: persistCasLog,
        hits: persistHits,
      });
      await withIsolatedRoute(
        e3aHooks(
          {
            statement: fixture.MARCUS_PUBLIC_FIRST,
            volunteeredOpening: true,
          },
          persistCapture,
        ),
        persistCapture,
        async () => {
          const ready = await rebuildE3AReadyMarcus(
            "e3a_persist_fail",
            persistCapture,
          );
          persistSessionId.current = ready.session.session_id;
          const before = await requireAuthoritativeSession(
            ready.session.session_id,
          );
          assert.equal(ready.revision, 8);
          assert.equal(before.revision, 8);
          persistArmed.current = true;
          const beforeE1 = persistCapture.e1_calls;
          let thrown: unknown = null;
          try {
            await submitE3AFollowup({
              session: ready.session,
              revision: ready.revision,
              statement: "yes",
              clientTurnId: "e3a_persist_yes",
              capture: persistCapture,
            });
          } catch (err) {
            thrown = err;
          }
          const server = await requireAuthoritativeSession(
            ready.session.session_id,
          );
          const errorFrame = persistCapture.sse_frames.find(
            (row) => row.type === "error",
          );
          assert.equal(persistHits.count, 1);
          assert.ok(errorFrame, "CAS outage must emit an SSE error frame");
          assert.equal(errorFrame?.code, "server_persistence_unavailable");
          assert.equal(
            persistCapture.sse_frames.some((row) => row.type === "complete"),
            false,
          );
          assert.ok(thrown instanceof ClientSessionAuthorityError);
          assert.equal(
            (thrown as ClientSessionAuthorityError).body.code,
            "server_persistence_unavailable",
          );
          assert.equal(server.revision, before.revision);
          assert.equal(server.last_committed_turn_id, before.last_committed_turn_id);
          assert.equal(server.snapshot_hash, before.snapshot_hash);
          assert.equal(persistCapture.e1_calls, beforeE1);
          assert.equal(persistCapture.old_primary_calls, 0);
          assertZeroE3ASideEffects(
            ready.session,
            persistCapture,
            "e3a_persist_fail",
          );
          console.log(
            `E3A_READY_GUARDS ${JSON.stringify({
              persist_thrown: thrown instanceof Error ? thrown.message : thrown,
              persist_code:
                thrown instanceof ClientSessionAuthorityError
                  ? thrown.body.code
                  : null,
              cas_hits: persistHits.count,
              cas_log: persistCasLog,
              revision: server.revision,
              snapshot_hash: server.snapshot_hash,
            })}`,
          );
        },
        persistStore,
      );
    });

    await check("e2d_conflict_clarification_route_must_use_e1_not_old_primary", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        e2dHooks(capture, (request, statement) =>
          e2dDedicatedStub(request, statement),
        ),
        capture,
        async () => {
          const prepared = await prepareE2DConflictClarificationAuthority(
            "e2d_conflict",
          );
          const sent =
            prepared.session.decision_understanding?.last_sent_question
              ?.conflict_clarification ?? null;
          if (
            e2dOpenConflicts(prepared.session).length < 1 ||
            !sent?.conflict_id ||
            (sent.fact_ids ?? []).length < 2
          ) {
            e2dBlock("e2d_conflict_precondition_blocked", {
              reason: "helper_did_not_bind_conflict_clarification",
              open_conflicts: e2dOpenConflicts(prepared.session),
              last_sent:
                prepared.session.decision_understanding?.last_sent_question ??
                null,
              helper_calls: prepared.helper_calls,
            });
          }
          console.log(
            `E2D_CONFLICT_ROUTE_LEFTOVER ${JSON.stringify({
              observation:
                "actual_route_can_write_open_conflict_but_cannot_ordinary_plan_authorize_under_d1",
              setup: "approved_b2_helper_chain",
              conflict_id: prepared.conflict_id,
              fact_ids: prepared.fact_ids,
            })}`,
          );
          const beforeFacts = [
            ...(prepared.session.decision_context?.reality_facts ?? []),
          ].map((row) => row.fact_id);
          const submitted = await e2dSubmitDedicatedAnswer({
            label: "E2D_CONFLICT_CALLS",
            state: {
              session: prepared.session,
              revision: prepared.revision,
            },
            statement: "The first statement is the accurate one.",
            clientTurnId: "e2d_conflict_select",
            capture,
          });
          const after = await assertE2DDedicatedSuccess({
            label: "e2d_conflict_select",
            capture,
            before: prepared.session,
            result: submitted.result,
            thrown: submitted.thrown,
            statement: "The first statement is the accurate one.",
            clientTurnId: "e2d_conflict_select",
            mode: "conflict_clarification",
          });
          const resolved = (after.decision_context?.conflicts ?? []).find(
            (row) => row.conflict_id === sent!.conflict_id,
          );
          assert.equal(resolved?.state, "clarified");
          assert.equal(
            (resolved?.fact_ids ?? []).every((id) => beforeFacts.includes(id)),
            true,
          );
          assert.equal(
            beforeFacts.every((id) =>
              (after.decision_context?.reality_facts ?? []).some(
                (row) => row.fact_id === id,
              ),
            ),
            true,
          );
        },
      );
    });

    await check("e2d_pending_answer_route_must_use_e1_not_old_primary", async () => {
      const capture = emptyCapture();
      const plan: { current: E2DPlanCurrent } = { current: { kind: "opening" } };
      await withIsolatedRoute(
        e2dHooks(capture, (request, statement) =>
          e2dOpeningOrPlannedOutput({
            request,
            statement,
            plan: plan.current,
          }),
        ),
        capture,
        async () => {
          const state = await e2dPreparePendingClarification({
            label: "e2d_pending",
            capture,
            plan,
          });
          const item =
            state.session.pending_answer_resolution?.unresolved_items?.[0] ?? null;
          const originalAsr = e2dAsrForTurn(
            state.session,
            item?.source_turn_id ?? "",
          );
          plan.current = { kind: "dedicated" };
          const submitted = await e2dSubmitDedicatedAnswer({
            label: "E2D_PENDING_CALLS",
            state,
            statement: "Yes, that window is definite.",
            clientTurnId: "e2d_pending_explicit",
            capture,
          });
          const after = await assertE2DDedicatedSuccess({
            label: "e2d_pending_explicit",
            capture,
            before: state.session,
            result: submitted.result,
            thrown: submitted.thrown,
            statement: "Yes, that window is definite.",
            clientTurnId: "e2d_pending_explicit",
            mode: "pending_answer",
          });
          assert.equal(e2dPendingActive(after), false);
          const kept = e2dAsrForTurn(after, item?.source_turn_id ?? "");
          assert.equal(kept?.raw_user_statement, originalAsr?.raw_user_statement);
          const boundFact = (after.decision_context?.reality_facts ?? []).find(
            (row) => row.source_turn_id === item?.source_turn_id,
          );
          const boundConstraint = (after.decision_context?.constraints ?? []).find(
            (row) => row.source_turn_id === item?.source_turn_id,
          );
          assert.ok(boundFact || boundConstraint, "pending bind must write the original item");
          assert.equal(boundFact?.user_confirmed ?? boundConstraint?.user_confirmed, false);
        },
      );
    });

    await check("e2d_pending_control_route_must_use_e1_not_old_primary", async () => {
      const capture = emptyCapture();
      const plan: { current: E2DPlanCurrent } = { current: { kind: "opening" } };
      await withIsolatedRoute(
        e2dHooks(capture, (request, statement) =>
          e2dOpeningOrPlannedOutput({
            request,
            statement,
            plan: plan.current,
          }),
        ),
        capture,
        async () => {
          const state = await e2dPrepareControlClarification({
            label: "e2d_control",
            capture,
            plan,
          });
          const beforeFacts = factCount(state.session);
          plan.current = { kind: "dedicated" };
          const submitted = await e2dSubmitDedicatedAnswer({
            label: "E2D_CONTROL_CALLS",
            state,
            statement: "The written offer expires in three weeks.",
            clientTurnId: "e2d_control_substantial",
            capture,
          });
          const after = await assertE2DDedicatedSuccess({
            label: "e2d_control_substantial",
            capture,
            before: state.session,
            result: submitted.result,
            thrown: submitted.thrown,
            statement: "The written offer expires in three weeks.",
            clientTurnId: "e2d_control_substantial",
            mode: "pending_control",
          });
          assert.ok(
            factCount(after) > beforeFacts,
            "substantial control clarification must write the corresponding evidence",
          );
        },
      );
    });

    await check("e2d_conflict_ambiguous_does_not_resolve", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        e2dHooks(capture, (request, statement) => {
          const special = e2dSpecialRequest(request);
          const context = (special.special?.context ?? {}) as Record<string, unknown>;
          return fixture.syntheticLightSpecialOutput({
            request: special,
            statement,
            locale: "en",
            classification: "vague_answer",
            protectionKind: "valid_uncertain",
            conflict_clarification_resolution: {
              conflict_id:
                typeof context.conflict_id === "string" ? context.conflict_id : "",
              resolution: "uncertain",
              selected_fact_id: null,
              intent_certainty: "ambiguous",
              evidence_summary: "user did not choose a fact",
            },
          });
        }),
        capture,
        async () => {
          const prepared = await prepareE2DConflictClarificationAuthority(
            "e2d_conflict_ambiguous",
          );
          const beforeFacts = factCount(prepared.session);
          const submitted = await e2dSubmitDedicatedAnswer({
            label: "E2D_CONFLICT_AMBIGUOUS",
            state: { session: prepared.session, revision: prepared.revision },
            statement: "I am still not sure which statement is accurate.",
            clientTurnId: "e2d_conflict_ambiguous",
            capture,
          });
          const after = await assertE2DDedicatedSuccess({
            label: "e2d_conflict_ambiguous",
            capture,
            before: prepared.session,
            result: submitted.result,
            thrown: submitted.thrown,
            statement: "I am still not sure which statement is accurate.",
            clientTurnId: "e2d_conflict_ambiguous",
            mode: "conflict_clarification",
          });
          assert.equal(e2dOpenConflicts(after).length >= 1, true);
          assert.equal(factCount(after), beforeFacts);
        },
      );
    });

    await check("e2d_conflict_unauthorized_identity_does_not_resolve", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        e2dHooks(capture, (request, statement) => {
          const special = e2dSpecialRequest(request);
          const context = (special.special?.context ?? {}) as Record<string, unknown>;
          return fixture.syntheticLightSpecialOutput({
            request: special,
            statement,
            locale: "en",
            conflict_clarification_resolution: {
              conflict_id:
                typeof context.conflict_id === "string" ? context.conflict_id : "",
              resolution: "select_fact",
              selected_fact_id: "fact_not_authorized",
              intent_certainty: "explicit",
              evidence_summary: "selected an unauthorized fact",
            },
          });
        }),
        capture,
        async () => {
          const prepared = await prepareE2DConflictClarificationAuthority(
            "e2d_conflict_unauth",
          );
          const beforeFacts = factCount(prepared.session);
          const submitted = await e2dSubmitDedicatedAnswer({
            label: "E2D_CONFLICT_UNAUTH",
            state: { session: prepared.session, revision: prepared.revision },
            statement: "Use a fact that was never in this conflict.",
            clientTurnId: "e2d_conflict_unauth",
            capture,
          });
          assert.equal(capture.e1_calls, 1);
          assert.equal(capture.old_primary_calls, 0);
          const after = submitted.result?.session ?? prepared.session;
          const conflict = (after.decision_context?.conflicts ?? []).find(
            (row) => row.conflict_id === prepared.conflict_id,
          );
          assert.equal(conflict?.state, "open");
          assert.equal(factCount(after), beforeFacts);
          assertE2DZeroReportSideEffects(after, "e2d_conflict_unauth");
        },
      );
    });

    await check("e2d_pending_unclear_keeps_item_without_known_fact", async () => {
      const capture = emptyCapture();
      const plan: { current: E2DPlanCurrent } = { current: { kind: "opening" } };
      await withIsolatedRoute(
        e2dHooks(capture, (request, statement) => {
          if (plan.current.kind !== "dedicated") {
            return e2dOpeningOrPlannedOutput({
              request,
              statement,
              plan: plan.current,
            });
          }
          const special = e2dSpecialRequest(request);
          const context = (special.special?.context ?? {}) as Record<string, unknown>;
          return fixture.syntheticLightSpecialOutput({
            request: special,
            statement,
            locale: "en",
            classification: "vague_answer",
            protectionKind: "valid_uncertain",
            pending_answer_resolution: {
              item_id: typeof context.item_id === "string" ? context.item_id : "",
              source_turn_id:
                typeof context.source_turn_id === "string"
                  ? context.source_turn_id
                  : "",
              resolution: "unclear",
              role_code: null,
              evidence_summary: "user did not clarify the pending item",
            },
          });
        }),
        capture,
        async () => {
          const state = await e2dPreparePendingClarification({
            label: "e2d_pending_unclear",
            capture,
            plan,
          });
          const beforeFacts = factCount(state.session);
          plan.current = { kind: "dedicated" };
          const submitted = await e2dSubmitDedicatedAnswer({
            label: "E2D_PENDING_UNCLEAR",
            state,
            statement: "I am still not sure.",
            clientTurnId: "e2d_pending_unclear",
            capture,
          });
          const after = await assertE2DDedicatedSuccess({
            label: "e2d_pending_unclear",
            capture,
            before: state.session,
            result: submitted.result,
            thrown: submitted.thrown,
            statement: "I am still not sure.",
            clientTurnId: "e2d_pending_unclear",
            mode: "pending_answer",
          });
          assert.equal(e2dPendingActive(after), true);
          assert.equal(factCount(after), beforeFacts);
        },
      );
    });

    await check("e2d_pending_refuse_follows_original_refuse_rules", async () => {
      const capture = emptyCapture();
      const plan: { current: E2DPlanCurrent } = { current: { kind: "opening" } };
      await withIsolatedRoute(
        e2dHooks(capture, (request, statement) => {
          if (plan.current.kind !== "dedicated") {
            return e2dOpeningOrPlannedOutput({
              request,
              statement,
              plan: plan.current,
            });
          }
          const special = e2dSpecialRequest(request);
          const context = (special.special?.context ?? {}) as Record<string, unknown>;
          return fixture.syntheticLightSpecialOutput({
            request: special,
            statement,
            locale: "en",
            classification: "declined",
            protectionKind: "valid_declined",
            pending_answer_resolution: {
              item_id: typeof context.item_id === "string" ? context.item_id : "",
              source_turn_id:
                typeof context.source_turn_id === "string"
                  ? context.source_turn_id
                  : "",
              resolution: "refuse",
              role_code: null,
              evidence_summary: "user refused to clarify the pending item",
            },
          });
        }),
        capture,
        async () => {
          const state = await e2dPreparePendingClarification({
            label: "e2d_pending_refuse",
            capture,
            plan,
          });
          const item =
            state.session.pending_answer_resolution?.unresolved_items?.[0] ?? null;
          const beforeFacts = factCount(state.session);
          plan.current = { kind: "dedicated" };
          const submitted = await e2dSubmitDedicatedAnswer({
            label: "E2D_PENDING_REFUSE",
            state,
            statement: "I will not clarify that.",
            clientTurnId: "e2d_pending_refuse",
            capture,
          });
          const after = await assertE2DDedicatedSuccess({
            label: "e2d_pending_refuse",
            capture,
            before: state.session,
            result: submitted.result,
            thrown: submitted.thrown,
            statement: "I will not clarify that.",
            clientTurnId: "e2d_pending_refuse",
            mode: "pending_answer",
          });
          const refuseWrites = [
            ...(after.decision_context?.reality_facts ?? []),
            ...(after.decision_context?.constraints ?? []),
          ].filter((row) => row.source_turn_id === "e2d_pending_refuse");
          assert.equal(refuseWrites.length, 0);
          assert.equal(factCount(after), beforeFacts);
          const original = [
            ...(after.decision_context?.reality_facts ?? []),
            ...(after.decision_context?.constraints ?? []),
          ].filter((row) => row.source_turn_id === item?.source_turn_id);
          assert.equal(
            original.every((row) => row.user_confirmed !== true),
            true,
          );
        },
      );
    });

    await check("e2d_control_goal_change_accept_applies_after_explicit_confirm", async () => {
      const capture = emptyCapture();
      const plan: { current: E2DPlanCurrent } = { current: { kind: "opening" } };
      await withIsolatedRoute(
        e2dHooks(capture, (request, statement) =>
          e2dOpeningOrPlannedOutput({
            request,
            statement,
            plan: plan.current,
          }),
        ),
        capture,
        async () => {
          const state = await e2dPrepareGoalChangeControl({
            label: "e2d_goal_accept",
            capture,
            plan,
          });
          const beforeQuestion =
            state.session.decision_context?.definition?.decision_question ?? null;
          const beforeBp = state.session.decision_blueprint?.blueprint_version ?? 0;
          plan.current = { kind: "dedicated" };
          const submitted = await e2dSubmitDedicatedAnswer({
            label: "E2D_GOAL_ACCEPT",
            state,
            statement: "Yes, replace the decision with that new target.",
            clientTurnId: "e2d_goal_accept",
            capture,
          });
          const after = await assertE2DDedicatedSuccess({
            label: "e2d_goal_accept",
            capture,
            before: state.session,
            result: submitted.result,
            thrown: submitted.thrown,
            statement: "Yes, replace the decision with that new target.",
            clientTurnId: "e2d_goal_accept",
            mode: "pending_control",
          });
          assert.notEqual(
            after.decision_context?.definition?.decision_question ?? null,
            beforeQuestion,
          );
          assert.ok(
            (after.decision_blueprint?.blueprint_version ?? 0) > beforeBp,
          );
          assert.equal(confirmationEventCount(after), 0);
        },
      );
    });

    await check("e2d_control_goal_change_decline_does_not_apply", async () => {
      const capture = emptyCapture();
      const plan: { current: E2DPlanCurrent } = { current: { kind: "opening" } };
      await withIsolatedRoute(
        e2dHooks(capture, (request, statement) => {
          if (plan.current.kind !== "dedicated") {
            return e2dOpeningOrPlannedOutput({
              request,
              statement,
              plan: plan.current,
            });
          }
          const special = e2dSpecialRequest(request);
          const context = (special.special?.context ?? {}) as Record<string, unknown>;
          return fixture.syntheticLightSpecialOutput({
            request: special,
            statement,
            locale: "en",
            classification: "clear_answer",
            protectionKind: "valid_answer",
            pending_control_resolution: {
              control_id: typeof context.item_id === "string" ? context.item_id : "",
              control_kind: "goal_change",
              resolution: "decline",
              intent_certainty: "explicit",
              evidence_summary: "user declined the proposed goal",
            },
          });
        }),
        capture,
        async () => {
          const state = await e2dPrepareGoalChangeControl({
            label: "e2d_goal_decline",
            capture,
            plan,
          });
          const beforeQuestion =
            state.session.decision_context?.definition?.decision_question ?? null;
          plan.current = { kind: "dedicated" };
          const submitted = await e2dSubmitDedicatedAnswer({
            label: "E2D_GOAL_DECLINE",
            state,
            statement: "Keep the original decision target.",
            clientTurnId: "e2d_goal_decline",
            capture,
          });
          const after = await assertE2DDedicatedSuccess({
            label: "e2d_goal_decline",
            capture,
            before: state.session,
            result: submitted.result,
            thrown: submitted.thrown,
            statement: "Keep the original decision target.",
            clientTurnId: "e2d_goal_decline",
            mode: "pending_control",
          });
          assert.equal(
            after.decision_context?.definition?.decision_question ?? null,
            beforeQuestion,
          );
        },
      );
    });

    await check("e2d_control_goal_change_stale_identity_does_not_apply", async () => {
      const capture = emptyCapture();
      const plan: { current: E2DPlanCurrent } = { current: { kind: "opening" } };
      await withIsolatedRoute(
        e2dHooks(capture, (request, statement) => {
          if (plan.current.kind !== "dedicated") {
            return e2dOpeningOrPlannedOutput({
              request,
              statement,
              plan: plan.current,
            });
          }
          const special = e2dSpecialRequest(request);
          return fixture.syntheticLightSpecialOutput({
            request: special,
            statement,
            locale: "en",
            classification: "clear_answer",
            protectionKind: "valid_answer",
            pending_control_resolution: {
              control_id: "stale_control_id",
              control_kind: "goal_change",
              resolution: "accept",
              intent_certainty: "explicit",
              evidence_summary: "stale control identity",
            },
          });
        }),
        capture,
        async () => {
          const state = await e2dPrepareGoalChangeControl({
            label: "e2d_goal_stale",
            capture,
            plan,
          });
          const beforeQuestion =
            state.session.decision_context?.definition?.decision_question ?? null;
          plan.current = { kind: "dedicated" };
          const submitted = await e2dSubmitDedicatedAnswer({
            label: "E2D_GOAL_STALE",
            state,
            statement: "Yes, replace the decision with that new target.",
            clientTurnId: "e2d_goal_stale",
            capture,
          });
          assert.equal(capture.e1_calls, 1);
          assert.equal(capture.old_primary_calls, 0);
          const after = submitted.result?.session ?? state.session;
          assert.equal(
            after.decision_context?.definition?.decision_question ?? null,
            beforeQuestion,
          );
          assertE2DZeroReportSideEffects(after, "e2d_goal_stale");
        },
      );
    });

    await check("e2d_dedicated_illegal_json_has_no_ordinary_fallback", async () => {
      const cases: Array<{
        label: string;
        setup: "conflict" | "pending" | "control";
      }> = [
        { label: "e2d_json_conflict", setup: "conflict" },
        { label: "e2d_json_pending", setup: "pending" },
        { label: "e2d_json_control", setup: "control" },
      ];
      for (const row of cases) {
        const capture = emptyCapture();
        const plan: { current: E2DPlanCurrent } = { current: { kind: "opening" } };
        await withIsolatedRoute(
          e2dHooks(capture, (request, statement) =>
            e2dOpeningOrPlannedOutput({
              request,
              statement,
              plan: plan.current,
            }),
          ),
          capture,
          async () => {
            let state: E2DRouteState;
            if (row.setup === "conflict") {
              const prepared = await prepareE2DConflictClarificationAuthority(
                row.label,
              );
              state = { session: prepared.session, revision: prepared.revision };
            } else if (row.setup === "pending") {
              state = await e2dPreparePendingClarification({
                label: row.label,
                capture,
                plan,
              });
            } else {
              state = await e2dPrepareControlClarification({
                label: row.label,
                capture,
                plan,
              });
            }
            const beforeFacts = factCount(state.session);
            const beforeConflict = e2dOpenConflicts(state.session).length;
            const beforePending = e2dPendingActive(state.session);
            const beforeControl = e2dControlActive(state.session);
            let submitted: Awaited<ReturnType<typeof e2dSubmitDedicatedAnswer>> | null =
              null;
            await runWithAuthoritativeChatTestHooks(
              {
                ...e2dHooks(capture, () => ({})),
                lightInterviewPrimaryE1: {
                  lunaCaller: createE1Caller({
                    capture,
                    rawContent: "{not-json",
                    buildOutput: () => ({}),
                  }),
                },
              },
              async () => {
                submitted = await e2dSubmitDedicatedAnswer({
                  label: row.label.toUpperCase(),
                  state,
                  statement: "The first statement is the accurate one.",
                  clientTurnId: `${row.label}_turn`,
                  capture,
                });
              },
            );
            assert.ok(submitted, `${row.label}: dedicated illegal JSON must submit`);
            assert.equal(capture.e1_calls, 1, `${row.label}: E1 once`);
            assert.equal(capture.old_primary_calls, 0, `${row.label}: no old fallback`);
            const after = submitted!.result?.session ?? state.session;
            assert.equal(factCount(after), beforeFacts);
            assert.equal(e2dOpenConflicts(after).length, beforeConflict);
            assert.equal(e2dPendingActive(after), beforePending);
            assert.equal(e2dControlActive(after), beforeControl);
            assertE2DZeroReportSideEffects(after, row.label);
          },
        );
      }
    });

    await check("e2d_dedicated_incomplete_deps_fail_closed", async () => {
      const cases: Array<{
        label: string;
        setup: "conflict" | "pending" | "control";
      }> = [
        { label: "e2d_incomplete_conflict", setup: "conflict" },
        { label: "e2d_incomplete_pending", setup: "pending" },
        { label: "e2d_incomplete_control", setup: "control" },
      ];
      const ran: string[] = [];
      const failures: Array<{ label: string; error: string }> = [];
      for (const row of cases) {
        const capture = emptyCapture();
        const plan: { current: E2DPlanCurrent } = { current: { kind: "opening" } };
        try {
          await withIsolatedRoute(
            e2dHooks(capture, (request, statement) =>
              e2dOpeningOrPlannedOutput({
                request,
                statement,
                plan: plan.current,
              }),
            ),
            capture,
            async () => {
              let state: E2DRouteState;
              if (row.setup === "conflict") {
                const prepared = await prepareE2DConflictClarificationAuthority(
                  row.label,
                );
                state = { session: prepared.session, revision: prepared.revision };
              } else if (row.setup === "pending") {
                state = await e2dPreparePendingClarification({
                  label: row.label,
                  capture,
                  plan,
                });
              } else {
                state = await e2dPrepareControlClarification({
                  label: row.label,
                  capture,
                  plan,
                });
              }
              const beforeSession = cloneJson(state.session);
              assert.ok(
                beforeSession.decision_context,
                `${row.label}: before session must be the full local session`,
              );
              const beforeFacts = e2dFactRecords(beforeSession);
              const beforeIdentity = e2dDedicatedIdentity(beforeSession);
              const beforeAsr = e2dAsrRecords(beforeSession);
              const beforeHistory = e2dHistoryRecords(beforeSession);
              const beforeBudget = e2dBudgetSnapshot(beforeSession);
              const beforeProtection = beforeSession.intake_protection ?? null;
              let submitted: Awaited<
                ReturnType<typeof e2dSubmitDedicatedAnswer>
              > | null = null;
              await runWithAuthoritativeChatTestHooks(
                e2dIncompleteHooks(capture),
                async () => {
                  submitted = await e2dSubmitDedicatedAnswer({
                    label: row.label.toUpperCase(),
                    state,
                    statement: "The first statement is the accurate one.",
                    clientTurnId: `${row.label}_turn`,
                    capture,
                    allowZeroCalls: true,
                  });
                },
              );
              if (row.setup === "pending") {
                const pendingAfter = submitted?.result?.session ?? null;
                const pendingComplete =
                  capture.sse_frames.find((frame) => frame.type === "complete") ??
                  null;
                let pendingServerRev: number | null = null;
                let pendingServerCommitted: string | null = null;
                try {
                  const pendingServer = await requireAuthoritativeSession(
                    state.session.session_id,
                  );
                  pendingServerRev = pendingServer.revision;
                  pendingServerCommitted =
                    pendingServer.last_committed_turn_id ?? null;
                } catch (serverErr) {
                  pendingServerRev = null;
                  pendingServerCommitted =
                    serverErr instanceof Error
                      ? serverErr.message
                      : String(serverErr);
                }
                console.log(
                  `E2D_INCOMPLETE_PENDING_DIAG ${JSON.stringify({
                    label: row.label,
                    prep_pending_active: e2dPendingActive(beforeSession),
                    prep_pending: beforeIdentity.pending,
                    thrown:
                      submitted?.thrown instanceof Error
                        ? submitted.thrown.message
                        : submitted?.thrown ?? null,
                    result_ok: submitted?.result?.ok ?? false,
                    facts_before: factCount(beforeSession),
                    facts_after: pendingAfter ? factCount(pendingAfter) : null,
                    identity_before: beforeIdentity,
                    identity_after: pendingAfter
                      ? e2dDedicatedIdentity(pendingAfter)
                      : null,
                    budget_before: beforeBudget,
                    budget_after: pendingAfter
                      ? e2dBudgetSnapshot(pendingAfter)
                      : null,
                    asr_before: beforeAsr.length,
                    asr_after: pendingAfter
                      ? e2dAsrRecords(pendingAfter).length
                      : null,
                    history_before: beforeHistory.length,
                    history_after: pendingAfter
                      ? e2dHistoryRecords(pendingAfter).length
                      : null,
                    fail_evidence: pendingAfter
                      ? e2dFailEvidence(pendingAfter)
                      : null,
                    m1_reason: pendingAfter
                      ? lastAssistant(pendingAfter)?.meta?.m1_ask_error ??
                        lastAssistant(pendingAfter)?.meta?.m1_outcome ??
                        null
                      : null,
                    sse_complete: pendingComplete?.type ?? null,
                    sse_revision: pendingComplete?.session_revision ?? null,
                    client_revision: submitted?.result?.session_revision ?? null,
                    server_revision: pendingServerRev,
                    last_committed_turn_id: pendingServerCommitted,
                    after_pending_active: pendingAfter
                      ? e2dPendingActive(pendingAfter)
                      : null,
                    e1_calls: capture.e1_calls,
                    old_primary_calls: capture.old_primary_calls,
                  })}`,
                );
              }
              assert.equal(capture.e1_calls, 0, `${row.label}: incomplete E1 zero`);
              assert.equal(
                capture.old_primary_calls,
                0,
                `${row.label}: incomplete old zero`,
              );
              assert.equal(
                submitted?.thrown ?? null,
                null,
                `${row.label}: incomplete dedicated turn must return a client result`,
              );
              assert.ok(
                submitted?.result,
                `${row.label}: incomplete dedicated turn must return the full local session`,
              );
              const result = submitted!.result!;
              assert.equal(result.ok, true, `${row.label}: route result must be ok`);
              const after = result.session;
              assert.ok(
                after.decision_context,
                `${row.label}: returned session must be the full local session, not a privacy shell`,
              );
              assert.deepEqual(
                e2dFactRecords(after),
                beforeFacts,
                `${row.label}: fact identity and content must stay unchanged`,
              );
              assert.deepEqual(
                e2dDedicatedIdentity(after),
                beforeIdentity,
                `${row.label}: dedicated identity and unresolved state must stay unchanged`,
              );
              const afterAsr = e2dAsrRecords(after);
              for (const rowAsr of beforeAsr) {
                assert.deepEqual(
                  afterAsr.find(
                    (item) => item.source_turn_id === rowAsr.source_turn_id,
                  ) ?? null,
                  rowAsr,
                  `${row.label}: original ASR ${rowAsr.source_turn_id} must stay`,
                );
              }
              const afterHistory = e2dHistoryRecords(after);
              assert.deepEqual(
                afterHistory.slice(0, beforeHistory.length),
                beforeHistory,
                `${row.label}: original history must stay`,
              );
              assert.deepEqual(
                e2dBudgetSnapshot(after),
                beforeBudget,
                `${row.label}: budget must stay unchanged`,
              );
              assertE2DZeroReportSideEffects(after, row.label);
              if (row.setup === "conflict") {
                assert.equal(e2dOpenConflicts(after).length >= 1, true);
                assert.equal(
                  after.decision_understanding?.last_sent_question
                    ?.conflict_clarification?.conflict_id,
                  beforeIdentity.last_sent_conflict?.conflict_id,
                );
              }
              if (row.setup === "pending") {
                assert.equal(e2dPendingActive(after), true);
                const pendingAssistant = lastAssistant(after);
                const audit = pendingAssistant?.meta?.di2_formal_ask_audit;
                assert.equal(
                  audit?.reason,
                  "call_failed:light_interview_candidate_incomplete",
                );
                assert.equal(audit?.status, "not_required");
                const pendingBody = pendingAssistant?.content ?? "";
                assert.equal(
                  pendingBody.includes("light_interview_candidate_incomplete"),
                  false,
                  `${row.label}: user-visible body must not contain internal incomplete code`,
                );
                assert.equal(
                  pendingBody.includes("call_failed"),
                  false,
                  `${row.label}: user-visible body must not contain internal call_failed code`,
                );
              }
              if (row.setup === "control") {
                assert.equal(e2dControlActive(after), true);
              }
              const failEvidence = e2dFailEvidence(after);
              const failText = e2dObservableFailText(failEvidence);
              assert.equal(
                failText.includes("light_interview_candidate_incomplete"),
                true,
                `${row.label}: incomplete deps must surface light_interview_candidate_incomplete`,
              );
              const complete = assertRealRoute(capture);
              const server = await requireAuthoritativeSession(
                state.session.session_id,
              );
              assert.equal(server.content_policy ?? "local_private", "local_private");
              assert.equal(server.session_snapshot.decision_context ?? null, null);
              assert.deepEqual(server.session_snapshot.messages ?? [], []);
              assert.equal(
                (server.session_snapshot.intake_answer_sources ?? []).length,
                0,
              );
              assert.equal(server.revision, result.session_revision);
              assert.equal(complete.session_revision, result.session_revision);
              assert.equal(after.session_revision, result.session_revision);
              assert.equal(
                server.last_committed_turn_id,
                `${row.label}_turn`,
              );
              assert.ok(
                typeof server.snapshot_hash === "string" &&
                  server.snapshot_hash.length > 0,
                `${row.label}: server snapshot hash required`,
              );
              console.log(
                `E2D_INCOMPLETE ${JSON.stringify({
                  label: row.label,
                  e1_calls: capture.e1_calls,
                  old_primary_calls: capture.old_primary_calls,
                  facts_before: factCount(beforeSession),
                  facts_after: factCount(after),
                  identity_before: beforeIdentity,
                  identity_after: e2dDedicatedIdentity(after),
                  budget_before: beforeBudget,
                  budget_after: e2dBudgetSnapshot(after),
                  fail_copy_present:
                    failEvidence.fail_copy ===
                    pivotChatCopy("en").answer_interpretation_failed,
                  protection_before: beforeProtection,
                  protection_after: failEvidence.protection,
                  fail_evidence: failEvidence,
                  client_revision: result.session_revision,
                  server_revision: server.revision,
                  last_committed_turn_id: server.last_committed_turn_id,
                  snapshot_hash: server.snapshot_hash,
                  sse_complete: complete.type,
                })}`,
              );
            },
          );
          ran.push(row.label);
        } catch (err) {
          console.log(
            `E2D_INCOMPLETE_CATCH ${JSON.stringify({
              label: row.label,
              message: err instanceof Error ? err.message : String(err),
              stack: err instanceof Error ? err.stack ?? null : null,
            })}`,
          );
          failures.push({
            label: row.label,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      assert.deepEqual(
        ran.concat(failures.map((row) => row.label)).sort(),
        cases.map((row) => row.label).sort(),
        "all three incomplete-deps cases must run",
      );
      assert.equal(ran.length, 3, `incomplete cases ran: ${ran.join(",")}`);
      assert.deepEqual(failures, []);
    });

    await check("e2d_dedicated_uninjected_keeps_old_primary", async () => {
      const cases: Array<{
        label: string;
        setup: "conflict" | "pending" | "control";
        contextKey: string;
      }> = [
        {
          label: "e2d_uninjected_conflict",
          setup: "conflict",
          contextKey: "conflict_clarification_context",
        },
        {
          label: "e2d_uninjected_pending",
          setup: "pending",
          contextKey: "pending_answer_context",
        },
        {
          label: "e2d_uninjected_control",
          setup: "control",
          contextKey: "pending_control_context",
        },
      ];
      for (const row of cases) {
        const capture = emptyCapture();
        const plan: { current: E2DPlanCurrent } = { current: { kind: "opening" } };
        await withIsolatedRoute(
          e2dHooks(capture, (request, statement) =>
            e2dOpeningOrPlannedOutput({
              request,
              statement,
              plan: plan.current,
            }),
          ),
          capture,
          async () => {
            let state: E2DRouteState;
            if (row.setup === "conflict") {
              const prepared = await prepareE2DConflictClarificationAuthority(
                row.label,
              );
              state = { session: prepared.session, revision: prepared.revision };
            } else if (row.setup === "pending") {
              state = await e2dPreparePendingClarification({
                label: row.label,
                capture,
                plan,
              });
            } else {
              state = await e2dPrepareControlClarification({
                label: row.label,
                capture,
                plan,
              });
            }
            await runWithAuthoritativeChatTestHooks(
              e2dUninjectedHooks(capture),
              async () => {
                await e2dSubmitDedicatedAnswer({
                  label: row.label.toUpperCase(),
                  state,
                  statement: "The first statement is the accurate one.",
                  clientTurnId: `${row.label}_turn`,
                  capture,
                });
              },
            );
            assert.equal(capture.e1_calls, 0, `${row.label}: uninjected E1 zero`);
            assert.equal(capture.old_primary_calls, 1, `${row.label}: old Primary reachable`);
            assert.equal(
              Object.prototype.hasOwnProperty.call(
                capture.last_old_user ?? {},
                row.contextKey,
              ),
              true,
              `${row.label}: old request must carry ${row.contextKey}`,
            );
          },
        );
      }
    });

    await check("e2d_dedicated_replay_stale_cancel_have_zero_second_call", async () => {
      const cases: Array<{
        label: string;
        setup: "conflict" | "pending" | "control";
        statement: string;
      }> = [
        {
          label: "e2d_life_conflict",
          setup: "conflict",
          statement: "The first statement is the accurate one.",
        },
        {
          label: "e2d_life_pending",
          setup: "pending",
          statement: "Yes, that window is definite.",
        },
        {
          label: "e2d_life_control",
          setup: "control",
          statement: "The written offer expires in three weeks.",
        },
      ];
      for (const row of cases) {
        const capture = emptyCapture();
        const plan: { current: E2DPlanCurrent } = { current: { kind: "opening" } };
        await withIsolatedRoute(
          e2dHooks(capture, (request, statement) =>
            row.setup === "conflict"
              ? e2dDedicatedStub(request, statement)
              : e2dOpeningOrPlannedOutput({
                  request,
                  statement,
                  plan: plan.current,
                }),
          ),
          capture,
          async () => {
            let state: E2DRouteState;
            if (row.setup === "conflict") {
              const prepared = await prepareE2DConflictClarificationAuthority(
                row.label,
              );
              state = { session: prepared.session, revision: prepared.revision };
            } else if (row.setup === "pending") {
              state = await e2dPreparePendingClarification({
                label: row.label,
                capture,
                plan,
              });
            } else {
              state = await e2dPrepareControlClarification({
                label: row.label,
                capture,
                plan,
              });
            }
            if (row.setup !== "conflict") plan.current = { kind: "dedicated" };

            const controller = new AbortController();
            controller.abort();
            await e2dSubmitDedicatedAnswer({
              label: `${row.label}_CANCEL`,
              state,
              statement: row.statement,
              clientTurnId: `${row.label}_cancel`,
              capture,
              signal: controller.signal,
              allowZeroCalls: true,
            });
            assert.equal(capture.e1_calls, 0);
            assert.equal(capture.old_primary_calls, 0);
            const afterCancel = await requireAuthoritativeSession(
              state.session.session_id,
            );
            assert.equal(afterCancel.revision, state.revision);

            const stale = await e2dSubmitDedicatedAnswer({
              label: `${row.label}_STALE`,
              state,
              statement: row.statement,
              clientTurnId: `${row.label}_stale`,
              capture,
              expectedRevision: state.revision - 1,
              allowZeroCalls: true,
            });
            assert.ok(stale.thrown instanceof ClientSessionAuthorityError);
            assert.equal(
              (stale.thrown as ClientSessionAuthorityError).body.code,
              "session_revision_conflict",
            );
            assert.equal(capture.e1_calls, 0);
            assert.equal(capture.old_primary_calls, 0);
            const afterStale = await requireAuthoritativeSession(
              state.session.session_id,
            );
            assert.equal(afterStale.revision, state.revision);

            const first = await e2dSubmitDedicatedAnswer({
              label: `${row.label}_FIRST`,
              state,
              statement: row.statement,
              clientTurnId: `${row.label}_first`,
              capture,
            });
            assert.equal(capture.e1_calls, 1);
            assert.equal(capture.old_primary_calls, 0);
            assert.ok(first.result);
            const factsAfterFirst = factCount(first.result!.session);
            const replay = await e2dSubmitDedicatedAnswer({
              label: `${row.label}_REPLAY`,
              state: {
                session: first.result!.session,
                revision: first.result!.session_revision,
              },
              statement: row.statement,
              clientTurnId: `${row.label}_first`,
              capture,
              appendMessage: false,
              allowZeroCalls: true,
            });
            assert.equal(capture.e1_calls, 0);
            assert.equal(capture.old_primary_calls, 0);
            assert.equal(
              factCount(replay.result?.session ?? first.result!.session),
              factsAfterFirst,
            );
          },
        );
      }
    });

    await check("e2d_fu_ordinary_route_conflict_must_send_clarification", async () => {
      const openingTurn = "e2d_fu_conflict_open";
      const contradictionTurn = "e2d_fu_conflict_contradiction";
      const dedicatedTurn = "e2d_fu_conflict_select";
      const capture = emptyCapture();
      const policyEvents: E2DFuPolicyEvent[] = [];
      await withIsolatedRoute(
        e2dFuCandidateHooks(capture, policyEvents),
        capture,
        async () => {
          const opened = await e2dFuOpenEstimate({
            label: "e2d_fu_conflict",
            capture,
            openingTurn,
          });
          const beforeContradiction = cloneJson(opened.opening.session);
          const beforeE1 = capture.e1_calls;
          const beforeOld = capture.old_primary_calls;
          const contradicted = await e2dFuSubmitContradiction({
            opening: opened.opening,
            clientTurnId: contradictionTurn,
            capture,
          });
          const inspected = e2dFuInspectContradiction({
            contradicted,
            capture,
            beforeE1,
            beforeOld,
            estimate: opened.estimate,
            openingTurn,
            contradictionTurn,
          });
          console.log(
            `E2D_FU_CONTRADICTION ${JSON.stringify(inspected.contradictionEvidence)}`,
          );
          if (inspected.contradictionBlocked) {
            e2dBlock("e2d_fu_conflict_precondition_blocked", {
              reason: "contradiction_did_not_open_legal_two_fact_conflict",
              opening: opened.openingEvidence,
              contradiction: inspected.contradictionEvidence,
              facts_before: e2dFuFactSnap(beforeContradiction),
              facts_after: e2dFuFactSnap(contradicted.session),
            });
          }
          const turnEvents = policyEvents.filter(
            (row) => row.answered_source_turn_id === contradictionTurn,
          );
          const postDc = turnEvents.filter((row) => row.phase === "post_dc_rejudge");
          const preAsk = turnEvents.filter(
            (row) => row.phase === "pre_ask_authorization",
          );
          const planForBind =
            contradicted.session.adaptive_ask_plan ??
            contradicted.session.decision_understanding?.next_question_plan ??
            null;
          const bindReplay = planForBind
            ? bindConflictClarificationToPlan(contradicted.session, {
                ...planForBind,
                conflict_clarification: null,
              })
            : null;
          const assistant = lastAssistant(contradicted.session);
          const sent =
            contradicted.session.decision_understanding?.last_sent_question ??
            null;
          const claims = e2dBudgetSnapshot(contradicted.session).claims;
          const diag = {
            opening: opened.openingEvidence,
            contradiction: inspected.contradictionEvidence,
            post_dc_rejudge: postDc,
            planFromState: {
              seam: "missing",
              note: "planFromState is not a test hook; pre_ask session plan is only a proxy",
              pre_ask_proxy_next_question_plan:
                preAsk.at(-1)?.next_question_plan ?? null,
              pre_ask_proxy_adaptive_ask_plan:
                preAsk.at(-1)?.adaptive_ask_plan ?? null,
            },
            bindConflictClarificationToPlan: {
              seam: "replay_only",
              note: "runtime bind is not hooked; this is a test-side replay of the exported binder and is not send evidence",
              observed_plan: e2dFuPlanSnap(planForBind),
              replay: e2dFuPlanSnap(bindReplay),
            },
            pre_ask_authorization: preAsk,
            final_guard: {
              last_sent: e2dFuLastSentSnap(contradicted.session),
              authorized_ask_displayed:
                assistant?.meta?.di2_authorized_ask_displayed ?? null,
              authorized_ask_plan_id:
                assistant?.meta?.di2_authorized_ask_plan_id ?? null,
              formal_ask_audit: assistant?.meta?.di2_formal_ask_audit ?? null,
              assistant: assistant?.content ?? null,
              m1_outcome: assistant?.meta?.m1_outcome ?? null,
              m1_ask_error: assistant?.meta?.m1_ask_error ?? null,
            },
            claim: e2dBudgetSnapshot(contradicted.session),
            policy_events: turnEvents,
          };
          console.log(`E2D_FU_CONFLICT_TURN ${JSON.stringify(diag)}`);
          assert.equal(
            Boolean(sent?.conflict_clarification?.conflict_id),
            true,
            "e2d_fu: ordinary route must actually send conflict clarification after a legal open conflict",
          );
          assert.notEqual(
            sent?.plan_id,
            opened.openingSent.plan_id,
            "e2d_fu: clarification must be a new plan, not the opening outcome ask",
          );
          assert.equal(
            sent?.conflict_clarification?.conflict_id,
            inspected.conflict!.conflict_id,
          );
          assert.equal(
            sameFactIdMembership(
              sent?.conflict_clarification?.fact_ids ?? [],
              inspected.conflict!.fact_ids,
            ),
            true,
          );
          assert.equal(
            assistant?.meta?.di2_authorized_ask_displayed,
            true,
            "e2d_fu: final guard must display the conflict clarification ask",
          );
          assert.equal(
            assistant?.meta?.di2_authorized_ask_plan_id,
            sent?.plan_id,
          );
          assert.equal(
            Boolean(assistant?.content?.includes(sent?.question_text ?? "")),
            true,
            "e2d_fu: assistant must display the real clarification question",
          );
          assert.equal(
            claims.some(
              (row) =>
                row.plan_id === sent?.plan_id && row.status === "confirmed",
            ),
            true,
            "e2d_fu: durable clarification claim must match the sent plan",
          );
          assertE2DFuRound2Send({
            label: "e2d_fu",
            openingSent: opened.openingSent,
            contradicted,
            conflict: inspected.conflict!,
            estimate: inspected.estimateAfter!,
            newFact: inspected.newFact!,
          });
          await assertE2DFuPrivacyShell(
            contradicted.session.session_id,
            "e2d_fu_round2",
          );
          const dedicated = await e2dSubmitDedicatedAnswer({
            label: "E2D_FU_CONFLICT_SELECT",
            state: {
              session: contradicted.session,
              revision: contradicted.session_revision,
            },
            statement: E2D_FU_DEDICATED_STATEMENT,
            clientTurnId: dedicatedTurn,
            capture,
          });
          const after = await assertE2DDedicatedSuccess({
            label: "e2d_fu_conflict_select",
            capture,
            before: contradicted.session,
            result: dedicated.result,
            thrown: dedicated.thrown,
            statement: E2D_FU_DEDICATED_STATEMENT,
            clientTurnId: dedicatedTurn,
            mode: "conflict_clarification",
          });
          const resolved = (after.decision_context?.conflicts ?? []).find(
            (row) => row.conflict_id === inspected.conflict!.conflict_id,
          );
          assert.equal(resolved?.state, "clarified");
          assert.equal(resolved?.user_confirmation, true);
          assert.equal(
            (after.intake_answer_sources ?? []).some(
              (row) => row.source_turn_id === openingTurn,
            ),
            true,
          );
          assert.equal(
            (after.intake_answer_sources ?? []).some(
              (row) => row.source_turn_id === contradictionTurn,
            ),
            true,
          );
          assert.equal(
            (after.intake_answer_sources ?? []).some(
              (row) => row.source_turn_id === dedicatedTurn,
            ),
            true,
          );
          const estimateAfterSelect = (
            after.decision_context?.reality_facts ?? []
          ).find((row) => row.fact_id === opened.estimate.fact_id);
          assert.equal(Boolean(estimateAfterSelect), true);
          assert.equal(
            estimateAfterSelect?.verification_level,
            "user_estimate",
          );
          assert.equal(
            (after.decision_context?.reality_facts ?? []).some(
              (row) => row.fact_id === inspected.newFact!.fact_id,
            ),
            true,
          );
          const thirdAssistant = lastAssistant(after);
          const thirdSent =
            after.decision_understanding?.last_sent_question ?? null;
          const round2Claim = e2dFuClaimRows(contradicted.session).find(
            (row) =>
              row.plan_id ===
                contradicted.session.decision_understanding?.last_sent_question
                  ?.plan_id && row.status === "confirmed",
          );
          const remainingBefore =
            contradicted.session.decision_understanding?.budget
              .remaining_hard_budget ?? null;
          const remainingAfter =
            after.decision_understanding?.budget.remaining_hard_budget ?? null;
          const clarificationRoundsAfter =
            after.decision_understanding?.budget.clarification_rounds ?? null;
          const round3Readiness = await inspectLightInterviewDeliveryReadiness({
            session: after,
            now: fixture.DI21_SYNTH_NOW,
            persist_ok: true,
          });
          const prioritiesNeed = reportInformationNeedById(PRIORITIES_NEED);
          const prioritiesEligibility = evaluatePrimaryNeedStructuralEligibility({
            need_id: PRIORITIES_NEED,
            blueprint: after.decision_blueprint,
            dc: after.decision_context,
          });
          const selectedFactId = e2dFuSelectedFactId(resolved);
          const firstClarificationFactId =
            sent?.conflict_clarification?.fact_ids?.[0] ?? null;
          console.log(
            `E2D_FU_ROUND3_ASK ${JSON.stringify({
              asked_before: budgetAsked(contradicted.session),
              asked_after: budgetAsked(after),
              remaining_before: remainingBefore,
              remaining_after: remainingAfter,
              clarification_rounds_after: clarificationRoundsAfter,
              last_sent: e2dFuLastSentSnap(after),
              plan_id: thirdSent?.plan_id ?? null,
              authorized_ask_displayed:
                thirdAssistant?.meta?.di2_authorized_ask_displayed ?? null,
              authorized_ask_plan_id:
                thirdAssistant?.meta?.di2_authorized_ask_plan_id ?? null,
              assistant: thirdAssistant?.content ?? null,
              claims: e2dFuClaimRows(after).map((row) => ({
                plan_id: row.plan_id,
                status: row.status,
                send_event_id: row.send_event_id ?? null,
              })),
              selected_fact_id: selectedFactId,
              first_clarification_fact_id: firstClarificationFactId,
              priorities_need: prioritiesNeed
                ? {
                    need_id: prioritiesNeed.need_id,
                    dir_ids: [...prioritiesNeed.dir_ids],
                    fact_role_refs: [...prioritiesNeed.fact_role_refs],
                  }
                : null,
              priorities_eligibility: prioritiesEligibility,
              readiness_missing: round3Readiness.missing,
              readiness_material_gaps: round3Readiness.material_gap_need_ids,
              asr: e2dFuAsrSnap(after),
              budget: e2dFuBudgetEventSnap(after),
              last_answer_event_id:
                after.decision_understanding?.last_answer_event_id ?? null,
              last_answer_classification:
                after.last_answer_event?.classification ?? null,
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
              dedicated_ok: dedicated.result?.ok ?? false,
              dedicated_thrown:
                dedicated.thrown instanceof Error
                  ? dedicated.thrown.message
                  : dedicated.thrown,
            })}`,
          );
          assert.equal(resolved?.state, "clarified");
          assert.equal(resolved?.user_confirmation, true);
          assert.equal(selectedFactId, firstClarificationFactId);
          assert.equal(Boolean(selectedFactId), true);
          assert.equal(
            (after.decision_context?.reality_facts ?? []).some(
              (row) => row.fact_id === selectedFactId,
            ),
            true,
            "e2d_fu_conflict_select: selected fact identity must remain in DC",
          );
          assert.equal(
            estimateAfterSelect?.verification_level,
            "user_estimate",
            "e2d_fu_conflict_select: original estimate must not be upgraded",
          );
          assert.equal(estimateAfterSelect?.user_confirmed === true, false);
          assert.equal(budgetAsked(contradicted.session), 2);
          assert.equal(remainingBefore, 13);
          assert.equal(
            contradicted.session.decision_understanding?.budget
              .clarification_rounds ?? null,
            1,
          );
          assert.ok(round2Claim, "e2d_fu_conflict_select: round-2 confirmed claim required");
          assert.equal(Boolean(thirdSent?.plan_id), true);
          assert.notEqual(thirdSent?.plan_id, opened.openingSent.plan_id);
          assert.notEqual(
            thirdSent?.plan_id,
            contradicted.session.decision_understanding?.last_sent_question
              ?.plan_id,
          );
          assert.equal(thirdSent?.conflict_clarification ?? null, null);
          assert.equal(
            (thirdSent?.need_ids ?? []).includes(PRIORITIES_NEED),
            true,
            "e2d_fu_conflict_select: third ordinary ask must target DIR-DEF-PRIORITIES",
          );
          assert.equal(
            (thirdSent?.dir_ids ?? []).includes("DIR-DEF-PRIORITIES"),
            true,
          );
          assert.equal(
            (thirdSent?.fact_role_codes ?? []).some(
              (role) => fixture.bareLightInterviewRole(role) === "goal_priority",
            ),
            true,
          );
          assert.equal(thirdSent?.turn_id, dedicatedTurn);
          assert.ok(prioritiesNeed, "DIR-DEF-PRIORITIES must exist in report-need SSOT");
          assert.equal(prioritiesNeed?.need_id, PRIORITIES_NEED);
          assert.equal(
            (prioritiesNeed?.dir_ids ?? []).includes("DIR-DEF-PRIORITIES"),
            true,
          );
          assert.equal(
            (prioritiesNeed?.fact_role_refs ?? []).some(
              (row) =>
                row.dir_id === "DIR-DEF-PRIORITIES" &&
                row.fact_role === "goal_priority",
            ),
            true,
          );
          assert.equal(prioritiesEligibility.eligible, true);
          assert.equal(
            (after.decision_blueprint?.dir_ids ?? []).includes(
              "DIR-DEF-PRIORITIES",
            ),
            true,
          );
          assert.equal(
            (after.decision_context?.reality_facts ?? []).some((row) =>
              (row.fact_roles ?? []).some(
                (role) =>
                  fixture.bareLightInterviewRole(role) === "goal_priority",
              ),
            ),
            false,
            "e2d_fu_conflict_select: goal_priority must still be uncollected on DC",
          );
          assert.equal(
            (after.decision_context?.dirs ?? []).find(
              (row) => row.dir_id === "DIR-DEF-PRIORITIES",
            )?.current_state === "known",
            false,
          );
          assert.equal(
            round3Readiness.missing.some(
              (row) =>
                row.dir_id === "DIR-DEF-PRIORITIES" &&
                row.role_code === "goal_priority",
            ) ||
              round3Readiness.material_gap_need_ids.includes(PRIORITIES_NEED),
            true,
            "e2d_fu_conflict_select: readiness SSOT must still treat goal_priority as an applicable uncollected need",
          );
          assert.equal(thirdAssistant?.meta?.di2_authorized_ask_displayed, true);
          assert.equal(
            thirdAssistant?.meta?.di2_authorized_ask_plan_id,
            thirdSent?.plan_id,
          );
          assert.equal(
            Boolean(thirdAssistant?.content?.includes(thirdSent?.question_text ?? "")),
            true,
            "e2d_fu_conflict_select: assistant must display the new ordinary question",
          );
          assert.equal(budgetAsked(after), 3);
          assert.equal(remainingAfter, 12);
          assert.equal(clarificationRoundsAfter, 1);
          const round3Claim = e2dFuClaimRows(after).find(
            (row) => row.plan_id === round2Claim!.plan_id,
          );
          assert.equal(round3Claim?.plan_id, round2Claim?.plan_id);
          assert.equal(round3Claim?.status, round2Claim?.status);
          assert.equal(
            round3Claim?.send_event_id ?? null,
            round2Claim?.send_event_id ?? null,
          );
          assert.equal(
            e2dFuClaimRows(after).filter((row) => row.status === "confirmed")
              .length,
            1,
          );
          assert.equal(capture.e1_calls, 1);
          assert.equal(capture.old_primary_calls, 0);
          assert.equal(e2dOpenConflicts(after).length, 0);
          assert.equal(
            Boolean(
              after.decision_understanding?.last_sent_question
                ?.conflict_clarification,
            ),
            false,
          );
          assertE2DZeroReportSideEffects(after, "e2d_fu_conflict_select");
          await assertE2DFuPrivacyShell(
            after.session_id,
            "e2d_fu_round3",
          );
        },
      );
    });

    await check("e2d_fu_conflict_concurrent_same_revision_at_most_one_commit", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(e2dFuCandidateHooks(capture), capture, async () => {
        const opened = await e2dFuOpenEstimate({
          label: "e2d_fu_conc",
          capture,
          openingTurn: "e2d_fu_conc_open",
        });
        const before = await requireAuthoritativeSession(
          opened.opening.session.session_id,
        );
        const askedBefore = budgetAsked(opened.opening.session);
        const settled = await Promise.allSettled([
          e2dFuSubmitContradiction({
            opening: opened.opening,
            clientTurnId: "e2d_fu_conc_a",
            capture,
          }),
          e2dFuSubmitContradiction({
            opening: opened.opening,
            clientTurnId: "e2d_fu_conc_b",
            capture,
          }),
        ]);
        const fulfilled = settled.filter(
          (row) => row.status === "fulfilled",
        ) as Array<
          PromiseFulfilledResult<Awaited<ReturnType<typeof submitOrdinary>>>
        >;
        const server = await requireAuthoritativeSession(
          opened.opening.session.session_id,
        );
        assert.equal(
          fulfilled.length <= 1,
          true,
          "e2d_fu_conc: same revision must commit at most one request",
        );
        assert.ok(fulfilled.length === 1, "e2d_fu_conc: one request must commit");
        assert.equal(server.revision, before.revision + 1);
        assert.ok(
          server.last_committed_turn_id === "e2d_fu_conc_a" ||
            server.last_committed_turn_id === "e2d_fu_conc_b",
        );
        const winner = fulfilled[0]!.value;
        assert.equal(winner.session_revision, server.revision);
        const winnerFacts = winner.session.decision_context?.reality_facts ?? [];
        const winnerEstimate = winnerFacts.find(
          (row) => row.fact_id === opened.estimate.fact_id,
        );
        const winnerNewFact = winnerFacts.find(
          (row) => row.source_turn_id === server.last_committed_turn_id,
        );
        assert.ok(winnerEstimate);
        assert.ok(winnerNewFact);
        assertE2DFuRound2Send({
          label: "e2d_fu_conc",
          openingSent: opened.openingSent,
          contradicted: winner,
          conflict: e2dOpenConflicts(winner.session)[0]!,
          estimate: winnerEstimate!,
          newFact: winnerNewFact!,
        });
        assert.equal(budgetAsked(winner.session), askedBefore + 1);
        await assertE2DFuPrivacyShell(
          winner.session.session_id,
          "e2d_fu_conc",
        );
        console.log(
          `E2D_FU_CONC ${JSON.stringify({
            fulfilled: fulfilled.length,
            rejected: settled.length - fulfilled.length,
            revision: server.revision,
            turn: server.last_committed_turn_id,
            asked: budgetAsked(winner.session),
          })}`,
        );
      });
    });

    await check("e2d_fu_conflict_cas_fail_cancel_replay_do_not_publish", async () => {
      const persistCapture = emptyCapture();
      const persistArmed = { current: false };
      const persistSessionId = { current: "" };
      const persistCasLog: Array<Record<string, unknown>> = [];
      const persistHits = { count: 0 };
      const persistRevision = { current: 0 };
      const persistStore = wrapMemoryStoreWithIntakeCasOutageLive({
        armed: persistArmed,
        sessionId: persistSessionId,
        expectedRevision: persistRevision,
        turnId: "e2d_fu_cas_contradiction",
        log: persistCasLog,
        hits: persistHits,
      });
      await withIsolatedRoute(
        e2dFuCandidateHooks(persistCapture),
        persistCapture,
        async () => {
          const opened = await e2dFuOpenEstimate({
            label: "e2d_fu_cas",
            capture: persistCapture,
            openingTurn: "e2d_fu_cas_open",
          });
          persistSessionId.current = opened.opening.session.session_id;
          persistRevision.current = opened.opening.session_revision;
          const before = await requireAuthoritativeSession(
            opened.opening.session.session_id,
          );
          persistArmed.current = true;
          persistCapture.sse_frames = [];
          let thrown: unknown = null;
          try {
            await e2dFuSubmitContradiction({
              opening: opened.opening,
              clientTurnId: "e2d_fu_cas_contradiction",
              capture: persistCapture,
            });
          } catch (err) {
            thrown = err;
          }
          const server = await requireAuthoritativeSession(
            opened.opening.session.session_id,
          );
          assert.equal(persistHits.count, 1);
          assert.ok(thrown instanceof ClientSessionAuthorityError);
          assert.equal(
            (thrown as ClientSessionAuthorityError).body.code,
            "server_persistence_unavailable",
          );
          assert.equal(
            persistCapture.sse_frames.some((row) => row.type === "complete"),
            false,
          );
          assert.equal(server.revision, before.revision);
          assert.equal(
            server.last_committed_turn_id,
            before.last_committed_turn_id,
          );
          await assertE2DFuPrivacyShell(
            opened.opening.session.session_id,
            "e2d_fu_cas",
          );
        },
        persistStore,
      );

      const cancelCapture = emptyCapture();
      await withIsolatedRoute(
        e2dFuCandidateHooks(cancelCapture),
        cancelCapture,
        async () => {
          const opened = await e2dFuOpenEstimate({
            label: "e2d_fu_cancel",
            capture: cancelCapture,
            openingTurn: "e2d_fu_cancel_open",
          });
          const before = await requireAuthoritativeSession(
            opened.opening.session.session_id,
          );
          cancelCapture.sse_frames = [];
          const controller = new AbortController();
          controller.abort();
          let thrown: unknown = null;
          try {
            await e2dFuSubmitContradiction({
              opening: opened.opening,
              clientTurnId: "e2d_fu_cancel_contradiction",
              capture: cancelCapture,
              signal: controller.signal,
            });
          } catch (err) {
            thrown = err;
          }
          const server = await requireAuthoritativeSession(
            opened.opening.session.session_id,
          );
          assert.ok(thrown instanceof Error);
          assert.equal(
            thrown.name === "AbortError" || /abort/i.test(thrown.message),
            true,
          );
          assert.equal(
            cancelCapture.sse_frames.some((row) => row.type === "complete"),
            false,
          );
          assert.equal(server.revision, before.revision);
          assert.equal(
            server.last_committed_turn_id,
            before.last_committed_turn_id,
          );
        },
      );

      const midCapture = emptyCapture();
      const midController = new AbortController();
      await withIsolatedRoute(
        e2dFuCandidateHooks(midCapture),
        midCapture,
        async () => {
          const opened = await e2dFuOpenEstimate({
            label: "e2d_fu_mid_cancel",
            capture: midCapture,
            openingTurn: "e2d_fu_mid_open",
          });
          const before = await requireAuthoritativeSession(
            opened.opening.session.session_id,
          );
          midCapture.sse_frames = [];
          let thrown: unknown = null;
          await runWithAuthoritativeChatTestHooks(
            {
              ...e2dFuCandidateHooks(midCapture),
              lightInterviewPrimaryE1: {
                lunaCaller: createE1Caller({
                  capture: midCapture,
                  midAbort: midController,
                  buildOutput: () => ({}),
                }),
              },
            },
            async () => {
              try {
                await e2dFuSubmitContradiction({
                  opening: opened.opening,
                  clientTurnId: "e2d_fu_mid_contradiction",
                  capture: midCapture,
                  signal: midController.signal,
                });
              } catch (err) {
                thrown = err;
              }
            },
          );
          const server = await requireAuthoritativeSession(
            opened.opening.session.session_id,
          );
          assert.ok(thrown instanceof Error);
          assert.equal(midController.signal.aborted, true);
          assert.equal(
            midCapture.sse_frames.some((row) => row.type === "complete"),
            false,
          );
          assert.equal(server.revision, before.revision);
          assert.equal(
            server.last_committed_turn_id,
            before.last_committed_turn_id,
          );
        },
      );

      const replayCapture = emptyCapture();
      await withIsolatedRoute(
        e2dFuCandidateHooks(replayCapture),
        replayCapture,
        async () => {
          const opened = await e2dFuOpenEstimate({
            label: "e2d_fu_replay",
            capture: replayCapture,
            openingTurn: "e2d_fu_replay_open",
          });
          const contradicted = await e2dFuSubmitContradiction({
            opening: opened.opening,
            clientTurnId: "e2d_fu_replay_contradiction",
            capture: replayCapture,
          });
          const asked = budgetAsked(contradicted.session);
          const claims = e2dFuClaimRows(contradicted.session);
          const asrCount = (contradicted.session.intake_answer_sources ?? [])
            .length;
          const e1AfterSend = replayCapture.e1_calls;
          const replay = await e2dFuSubmitContradiction({
            opening: {
              ...opened.opening,
              session: contradicted.session,
              session_revision: contradicted.session_revision,
            },
            session: contradicted.session,
            clientTurnId: "e2d_fu_replay_contradiction",
            capture: replayCapture,
            appendMessage: false,
          });
          assert.equal(replay.turn_idempotent, true);
          assert.equal(replayCapture.e1_calls, e1AfterSend);
          assert.equal(budgetAsked(replay.session), asked);
          assert.deepEqual(e2dFuClaimRows(replay.session), claims);
          assert.equal(
            (replay.session.intake_answer_sources ?? []).length,
            asrCount,
          );
          const server = await requireAuthoritativeSession(
            replay.session.session_id,
          );
          assert.equal(server.revision, contradicted.session_revision);
          assert.equal(
            server.last_committed_turn_id,
            "e2d_fu_replay_contradiction",
          );
        },
      );
    });

    await check("e2d_fu_conflict_reject_existing_claim_budget_identity_source", async () => {
      const observedPlanId = await e2dFuObserveLegalClarificationPlanId(
        "e2d_fu_reject",
      );

      const runReject = async (input: {
        label: string;
        tamper: (session: POJUSessionState) => POJUSessionState;
        extra?: (ctx: {
          opened: Awaited<ReturnType<typeof e2dFuOpenEstimate>>;
          tampered: POJUSessionState;
          capture: CapturedRouteTurn;
          contradicted: Awaited<ReturnType<typeof submitOrdinary>> | null;
          thrown: unknown;
          resultSession: POJUSessionState | null;
        }) => Promise<void> | void;
      }) => {
        const capture = emptyCapture();
        await withIsolatedRoute(e2dFuCandidateHooks(capture), capture, async () => {
          const opened = await e2dFuOpenEstimate({
            label: input.label,
            capture,
            openingTurn: `${input.label}_open`,
          });
          const before = await requireAuthoritativeSession(
            opened.opening.session.session_id,
          );
          const originalAsked = budgetAsked(opened.opening.session);
          const originalClaims = e2dFuClaimRows(opened.opening.session).map(
            (row) => ({
              plan_id: row.plan_id,
              status: row.status,
              send_event_id: row.send_event_id ?? null,
            }),
          );
          const originalLastSent = e2dFuLastSentSnap(opened.opening.session);
          const tampered = input.tamper(cloneJson(opened.opening.session));
          const askedBefore = budgetAsked(tampered);
          const tamperedClaims = e2dFuClaimRows(tampered).map((row) => ({
            plan_id: row.plan_id,
            status: row.status,
            send_event_id: row.send_event_id ?? null,
          }));
          const tamperedLastSent = e2dFuLastSentSnap(tampered);
          let contradicted: Awaited<ReturnType<typeof submitOrdinary>> | null =
            null;
          let thrown: unknown = null;
          try {
            contradicted = await e2dFuSubmitContradiction({
              opening: opened.opening,
              session: tampered,
              clientTurnId: `${input.label}_contradiction`,
              capture,
            });
          } catch (err) {
            thrown = err;
          }
          const server = await requireAuthoritativeSession(
            opened.opening.session.session_id,
          );
          const resultSession = contradicted?.session ?? null;
          const askedAfter = resultSession ? budgetAsked(resultSession) : null;
          const sentClarification = resultSession
            ? e2dFuClarificationWasSent(resultSession)
            : false;
          const resultAssistant = resultSession
            ? lastAssistant(resultSession)
            : null;
          console.log(
            `E2D_FU_REJECT ${JSON.stringify({
              label: input.label,
              sent_clarification: sentClarification,
              original_asked: originalAsked,
              asked_before: askedBefore,
              asked_after: askedAfter,
              original_last_sent: originalLastSent,
              tampered_last_sent: tamperedLastSent,
              last_sent: resultSession
                ? e2dFuLastSentSnap(resultSession)
                : null,
              original_claims: originalClaims,
              tampered_claims: tamperedClaims,
              claims: resultSession
                ? e2dFuClaimRows(resultSession).map((row) => ({
                    plan_id: row.plan_id,
                    status: row.status,
                    send_event_id: row.send_event_id ?? null,
                  }))
                : [],
              assistant: resultAssistant?.content ?? null,
              authorized_ask_displayed:
                resultAssistant?.meta?.di2_authorized_ask_displayed ?? null,
              thrown: thrown instanceof Error ? thrown.message : thrown,
              authority_revision_before: before.revision,
              authority_revision_after: server.revision,
              last_committed_turn_id_before: before.last_committed_turn_id,
              last_committed_turn_id_after: server.last_committed_turn_id,
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
            })}`,
          );
          assert.equal(
            sentClarification,
            false,
            `${input.label}: illegal condition must not publish conflict clarification`,
          );
          if (resultSession) {
            assert.equal(
              resultAssistant?.meta?.di2_authorized_ask_displayed === true &&
                Boolean(
                  resultAssistant?.content?.includes(
                    resultSession.decision_understanding?.last_sent_question
                      ?.question_text ?? "",
                  ) &&
                    resultSession.decision_understanding?.last_sent_question
                      ?.conflict_clarification,
                ),
              false,
            );
            assert.equal(
              askedAfter,
              askedBefore,
              `${input.label}: rejected send must keep the tampered asked count`,
            );
          }
          if (server.revision === before.revision) {
            assert.equal(
              server.last_committed_turn_id,
              before.last_committed_turn_id,
            );
          } else if (resultSession) {
            assert.equal(e2dFuClarificationWasSent(resultSession), false);
            assert.equal(
              askedAfter,
              askedBefore,
              `${input.label}: rejected send must keep the tampered asked count`,
            );
          } else {
            e2dBlock("e2d_fu_conflict_precondition_blocked", {
              reason: "reject_threw_after_authority_advanced",
              label: input.label,
              thrown: thrown instanceof Error ? thrown.message : thrown,
              revision: server.revision,
            });
          }
          await assertE2DFuPrivacyShell(
            opened.opening.session.session_id,
            input.label,
          );
          if (input.extra) {
            await input.extra({
              opened,
              tampered,
              capture,
              contradicted,
              thrown,
              resultSession,
            });
          }
        });
      };

      const rejectFailures: Array<{ label: string; error: string }> = [];
      const rejectCases: Array<{
        label: string;
        tamper: (session: POJUSessionState) => POJUSessionState;
        extra?: (ctx: {
          opened: Awaited<ReturnType<typeof e2dFuOpenEstimate>>;
          tampered: POJUSessionState;
          capture: CapturedRouteTurn;
          contradicted: Awaited<ReturnType<typeof submitOrdinary>> | null;
          thrown: unknown;
          resultSession: POJUSessionState | null;
        }) => Promise<void> | void;
      }> = [
        {
          label: "e2d_fu_reject_claimed",
          tamper: (session) =>
            e2dFuWithBudgetPatch(session, (budget) => ({
              ...budget,
              clarification_claims: [
                ...(budget.clarification_claims ?? []),
                {
                  plan_id: observedPlanId,
                  status: "claimed",
                  claimed_at: fixture.DI21_SYNTH_NOW,
                },
              ],
            })),
        },
        {
          label: "e2d_fu_reject_confirmed",
          tamper: (session) =>
            e2dFuWithBudgetPatch(session, (budget) => ({
              ...budget,
              clarification_claims: [
                ...(budget.clarification_claims ?? []),
                {
                  plan_id: observedPlanId,
                  status: "confirmed",
                  claimed_at: fixture.DI21_SYNTH_NOW,
                  confirmed_at: fixture.DI21_SYNTH_NOW,
                  send_event_id: "e2d_fu_foreign_send",
                },
              ],
            })),
        },
        {
          label: "e2d_fu_reject_allowance",
          tamper: (session) =>
            e2dFuWithBudgetPatch(session, (budget) => {
              const allowance = budget.clarification_allowance ?? 3;
              return {
                ...budget,
                clarification_claims: Array.from(
                  { length: allowance },
                  (_, i) => ({
                    plan_id: `e2d_fu_allowance_${i}`,
                    status: "confirmed" as const,
                    claimed_at: fixture.DI21_SYNTH_NOW,
                    confirmed_at: fixture.DI21_SYNTH_NOW,
                    send_event_id: `e2d_fu_allowance_send_${i}`,
                  }),
                ),
              };
            }),
        },
        {
          label: "e2d_fu_reject_hard_budget",
          tamper: (session) =>
            e2dFuWithBudgetPatch(session, (budget) => ({
              ...budget,
              session_asked_count: budget.hard_budget_limit,
            })),
        },
        {
          label: "e2d_fu_reject_missing_source",
          tamper: (session) => {
            const openingSources = (session.intake_answer_sources ?? []).filter(
              (row) => row.turn_kind === "opening",
            );
            if (openingSources.length !== 1) {
              e2dBlock("e2d_fu_conflict_precondition_blocked", {
                reason: "missing_source_opening_asr_not_unique",
                asr: e2dFuAsrSnap(session),
              });
            }
            const openingAsr = openingSources[0]!;
            const openingBindings = [...(openingAsr.volunteered_bindings ?? [])];
            if (
              openingAsr.raw_user_statement !== E2D_FU_OPENING_STATEMENT ||
              openingBindings.length < 1 ||
              !openingBindings.some(
                (row) =>
                  fixture.bareLightInterviewRole(row.role_code) ===
                    "desired_outcome" &&
                  row.source_quote === E2D_FU_OPENING_QUOTE,
              )
            ) {
              e2dBlock("e2d_fu_conflict_precondition_blocked", {
                reason: "missing_source_opening_asr_illegal",
                asr: e2dFuAsrSnap(session),
              });
            }
            return {
              ...session,
              intake_answer_sources: (session.intake_answer_sources ?? []).filter(
                (row) => row.source_turn_id !== openingAsr.source_turn_id,
              ),
            };
          },
          extra: async (ctx) => {
            const openingTurn = `${"e2d_fu_reject_missing_source"}_open`;
            const contradictionTurn = `${"e2d_fu_reject_missing_source"}_contradiction`;
            const uploadedIds = e2dFuUploadedAsrIds(ctx.capture);
            const server = await requireAuthoritativeSession(
              ctx.opened.opening.session.session_id,
            );
            const resultAsr = e2dFuAsrSnap(ctx.resultSession);
            const recoveredOpening = (ctx.resultSession?.intake_answer_sources ??
              []).some((row) => row.source_turn_id === openingTurn);
            console.log(
              `E2D_FU_MISSING_SOURCE ${JSON.stringify({
                opening_asr_before_tamper: e2dFuAsrSnap(
                  ctx.opened.opening.session,
                ),
                tampered_asr: e2dFuAsrSnap(ctx.tampered),
                uploaded_asr_ids: uploadedIds,
                server_shell_asr:
                  server.session_snapshot.intake_answer_sources ?? [],
                result_asr: resultAsr,
                recovered_opening_asr: recoveredOpening,
                open_conflicts: ctx.resultSession
                  ? e2dOpenConflicts(ctx.resultSession).map((row) => ({
                      conflict_id: row.conflict_id,
                      fact_ids: [...row.fact_ids],
                      state: row.state,
                    }))
                  : [],
                last_sent: ctx.resultSession
                  ? e2dFuLastSentSnap(ctx.resultSession)
                  : null,
                asked: ctx.resultSession ? budgetAsked(ctx.resultSession) : null,
                claims: ctx.resultSession
                  ? e2dFuClaimRows(ctx.resultSession)
                  : [],
                thrown:
                  ctx.thrown instanceof Error
                    ? ctx.thrown.message
                    : ctx.thrown,
                ok: ctx.contradicted?.ok ?? false,
              })}`,
            );
            if (recoveredOpening) {
              throw new Error(
                "e2d_fu_reject_missing_source: opening ASR reappeared after deletion; stop and inspect recovery before changing the negative",
              );
            }
            assert.equal(ctx.thrown, null);
            assert.ok(ctx.contradicted, "missing_source must return a route result");
            assert.equal(ctx.contradicted?.ok, true);
            assert.ok(ctx.resultSession, "missing_source must return a session");
            assert.equal(
              (ctx.opened.opening.session.intake_answer_sources ?? []).some(
                (row) => row.source_turn_id === openingTurn,
              ),
              true,
            );
            assert.equal(
              (ctx.tampered.intake_answer_sources ?? []).some(
                (row) => row.source_turn_id === openingTurn,
              ),
              false,
            );
            assert.equal(uploadedIds.includes(openingTurn), false);
            assert.deepEqual(
              server.session_snapshot.intake_answer_sources ?? [],
              [],
            );
            assert.equal(
              (ctx.resultSession?.intake_answer_sources ?? []).some(
                (row) => row.source_turn_id === openingTurn,
              ),
              false,
            );
            assert.equal(
              (ctx.resultSession?.intake_answer_sources ?? []).some(
                (row) => row.source_turn_id === contradictionTurn,
              ),
              true,
              "missing_source: current contradiction ASR may exist and must not stand in for the deleted opening source",
            );
            assert.equal(e2dOpenConflicts(ctx.resultSession!).length >= 1, true);
            assert.equal(e2dFuClarificationWasSent(ctx.resultSession!), false);
            assert.equal(budgetAsked(ctx.resultSession!), 1);
            assert.equal(e2dFuClaimRows(ctx.resultSession!).length, 0);
            assert.equal(
              Boolean(
                ctx.resultSession?.decision_understanding?.last_sent_question
                  ?.conflict_clarification,
              ),
              false,
            );
            assert.equal(
              ctx.resultSession?.decision_understanding?.last_sent_question
                ?.plan_id ?? null,
              ctx.opened.openingSent.plan_id,
              "missing_source: last_sent must remain the opening plan, not a conflict clarification",
            );
          },
        },
        {
          label: "e2d_fu_reject_opening_locator",
          tamper: (session) => {
            const openingSources = (session.intake_answer_sources ?? []).filter(
              (row) => row.turn_kind === "opening",
            );
            if (openingSources.length !== 1) {
              e2dBlock("e2d_fu_conflict_precondition_blocked", {
                reason: "opening_locator_asr_not_unique",
                asr: e2dFuAsrSnap(session),
              });
            }
            const openingAsr = openingSources[0]!;
            const bindings = [...(openingAsr.volunteered_bindings ?? [])];
            const targetIndex = bindings.findIndex(
              (row) =>
                fixture.bareLightInterviewRole(row.role_code) ===
                  "desired_outcome" &&
                row.source_quote === E2D_FU_OPENING_QUOTE,
            );
            if (targetIndex < 0) {
              e2dBlock("e2d_fu_conflict_precondition_blocked", {
                reason: "opening_locator_binding_missing",
                asr: e2dFuAsrSnap(session),
              });
            }
            const original = bindings[targetIndex]!;
            const raw = openingAsr.raw_user_statement;
            let nextStart = original.source_start;
            let nextEnd = original.source_end + 1;
            if (nextEnd > raw.length || raw.slice(nextStart, nextEnd) === original.source_quote) {
              nextStart = original.source_start > 0 ? original.source_start - 1 : original.source_start;
              nextEnd = original.source_end;
            }
            if (
              nextStart === original.source_start &&
              nextEnd === original.source_end
            ) {
              e2dBlock("e2d_fu_conflict_precondition_blocked", {
                reason: "opening_locator_could_not_corrupt",
              });
            }
            if (raw.slice(nextStart, nextEnd) === original.source_quote) {
              e2dBlock("e2d_fu_conflict_precondition_blocked", {
                reason: "opening_locator_corruption_still_matches_quote",
              });
            }
            const nextBindings = bindings.map((row, index) =>
              index === targetIndex
                ? { ...row, source_start: nextStart, source_end: nextEnd }
                : row,
            );
            return {
              ...session,
              intake_answer_sources: (session.intake_answer_sources ?? []).map(
                (row) =>
                  row.source_turn_id === openingAsr.source_turn_id
                    ? { ...row, volunteered_bindings: nextBindings }
                    : row,
              ),
            };
          },
          extra: async (ctx) => {
            const openingTurn = "e2d_fu_reject_opening_locator_open";
            const resultAsr = (ctx.resultSession?.intake_answer_sources ?? []).find(
              (row) => row.source_turn_id === openingTurn,
            );
            const tamperedAsr = (ctx.tampered.intake_answer_sources ?? []).find(
              (row) => row.source_turn_id === openingTurn,
            );
            const originalAsr = (
              ctx.opened.opening.session.intake_answer_sources ?? []
            ).find((row) => row.source_turn_id === openingTurn);
            console.log(
              `E2D_FU_OPENING_LOCATOR ${JSON.stringify({
                original_binding:
                  originalAsr?.volunteered_bindings?.find(
                    (row) =>
                      fixture.bareLightInterviewRole(row.role_code) ===
                      "desired_outcome",
                  ) ?? null,
                tampered_binding:
                  tamperedAsr?.volunteered_bindings?.find(
                    (row) =>
                      fixture.bareLightInterviewRole(row.role_code) ===
                      "desired_outcome",
                  ) ?? null,
                result_binding:
                  resultAsr?.volunteered_bindings?.find(
                    (row) =>
                      fixture.bareLightInterviewRole(row.role_code) ===
                      "desired_outcome",
                  ) ?? null,
                uploaded_asr_ids: e2dFuUploadedAsrIds(ctx.capture),
                open_conflicts: ctx.resultSession
                  ? e2dOpenConflicts(ctx.resultSession).map((row) => ({
                      conflict_id: row.conflict_id,
                      fact_ids: [...row.fact_ids],
                      state: row.state,
                    }))
                  : [],
                last_sent: ctx.resultSession
                  ? e2dFuLastSentSnap(ctx.resultSession)
                  : null,
                asked: ctx.resultSession ? budgetAsked(ctx.resultSession) : null,
                thrown:
                  ctx.thrown instanceof Error
                    ? ctx.thrown.message
                    : ctx.thrown,
                ok: ctx.contradicted?.ok ?? false,
              })}`,
            );
            assert.equal(ctx.thrown, null);
            assert.ok(ctx.contradicted);
            assert.equal(ctx.contradicted?.ok, true);
            assert.ok(ctx.resultSession);
            const originalBinding = originalAsr?.volunteered_bindings?.find(
              (row) =>
                fixture.bareLightInterviewRole(row.role_code) ===
                  "desired_outcome" &&
                row.source_quote === E2D_FU_OPENING_QUOTE,
            );
            const tamperedBinding = tamperedAsr?.volunteered_bindings?.find(
              (row) =>
                fixture.bareLightInterviewRole(row.role_code) ===
                  "desired_outcome" &&
                row.source_quote === E2D_FU_OPENING_QUOTE,
            );
            assert.ok(originalBinding);
            assert.ok(tamperedBinding);
            assert.equal(tamperedBinding?.source_quote, originalBinding?.source_quote);
            assert.equal(tamperedBinding?.need_id, originalBinding?.need_id);
            assert.equal(tamperedBinding?.dir_id, originalBinding?.dir_id);
            assert.equal(tamperedBinding?.role_code, originalBinding?.role_code);
            assert.notEqual(
              `${tamperedBinding?.source_start}:${tamperedBinding?.source_end}`,
              `${originalBinding?.source_start}:${originalBinding?.source_end}`,
            );
            assert.equal(
              tamperedAsr?.raw_user_statement,
              originalAsr?.raw_user_statement,
            );
            assert.equal(
              e2dFuDesiredOutcomeFact(ctx.tampered)?.fact_id,
              ctx.opened.estimate.fact_id,
            );
            assert.equal(e2dOpenConflicts(ctx.resultSession!).length >= 1, true);
            assert.equal(e2dFuClarificationWasSent(ctx.resultSession!), false);
            assert.equal(budgetAsked(ctx.resultSession!), 1);
            assert.equal(e2dFuClaimRows(ctx.resultSession!).length, 0);
            assert.equal(
              Boolean(
                ctx.resultSession?.decision_understanding?.last_sent_question
                  ?.conflict_clarification,
              ),
              false,
            );
          },
        },
        {
          label: "e2d_fu_reject_dir_mismatch",
          tamper: (session) => {
            const facts = session.decision_context?.reality_facts ?? [];
            const estimate = e2dFuDesiredOutcomeFact(session);
            if (!estimate || !session.decision_context) {
              e2dBlock("e2d_fu_conflict_precondition_blocked", {
                reason: "dir_mismatch_missing_estimate",
              });
            }
            return {
              ...session,
              decision_context: {
                ...session.decision_context!,
                reality_facts: facts.map((row) =>
                  row.fact_id === estimate!.fact_id
                    ? { ...row, related_dir_ids: ["DIR-DEF-STAKES"] }
                    : row,
                ),
              },
            };
          },
        },
        {
          label: "e2d_fu_reject_role_mismatch",
          tamper: (session) => {
            const facts = session.decision_context?.reality_facts ?? [];
            const estimate = e2dFuDesiredOutcomeFact(session);
            if (!estimate || !session.decision_context) {
              e2dBlock("e2d_fu_conflict_precondition_blocked", {
                reason: "role_mismatch_missing_estimate",
              });
            }
            return {
              ...session,
              decision_context: {
                ...session.decision_context!,
                reality_facts: facts.map((row) =>
                  row.fact_id === estimate!.fact_id
                    ? { ...row, fact_roles: ["stakes"] }
                    : row,
                ),
              },
            };
          },
        },
      ];
      for (const row of rejectCases) {
        try {
          await runReject(row);
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          rejectFailures.push({ label: row.label, error });
          console.log(
            `E2D_FU_REJECT_FAIL ${JSON.stringify({
              label: row.label,
              error,
            })}`,
          );
        }
      }
      if (rejectFailures.length > 0) {
        console.log(
          `E2D_FU_REJECT_AGGREGATE ${JSON.stringify(rejectFailures)}`,
        );
        throw new Error(
          `e2d_fu_reject_aggregate:${JSON.stringify(rejectFailures)}`,
        );
      }
    });

    await check("e2d_fu_conflict_reject_claimed_and_missing_source", async () => {
      const observedPlanId = await e2dFuObserveLegalClarificationPlanId(
        "e2d_fu_claimed_missing",
      );
      const openingTurn = "e2d_fu_claimed_missing_open";
      const contradictionTurn = "e2d_fu_claimed_missing_contradiction";
      const capture = emptyCapture();
      await withIsolatedRoute(e2dFuCandidateHooks(capture), capture, async () => {
        const opened = await e2dFuOpenEstimate({
          label: "e2d_fu_claimed_missing",
          capture,
          openingTurn,
        });
        const openingAsr = e2dAsrForTurn(opened.opening.session, openingTurn);
        if (
          !openingAsr ||
          openingAsr.turn_kind !== "opening" ||
          openingAsr.raw_user_statement !== E2D_FU_OPENING_STATEMENT
        ) {
          e2dBlock("e2d_fu_conflict_precondition_blocked", {
            reason: "claimed_missing_opening_asr_illegal",
            asr: e2dFuAsrSnap(opened.opening.session),
          });
        }
        const originalClaims = e2dFuClaimIdentitySnap(opened.opening.session);
        if (originalClaims.length !== 0) {
          e2dBlock("e2d_fu_conflict_precondition_blocked", {
            reason: "claimed_missing_opening_already_had_claims",
            claims: originalClaims,
          });
        }
        const withoutOpeningAsr: POJUSessionState = {
          ...cloneJson(opened.opening.session),
          intake_answer_sources: (
            opened.opening.session.intake_answer_sources ?? []
          ).filter((row) => row.source_turn_id !== openingTurn),
        };
        const tampered = e2dFuWithBudgetPatch(withoutOpeningAsr, (budget) => ({
          ...budget,
          clarification_claims: [
            ...(budget.clarification_claims ?? []),
            {
              plan_id: observedPlanId,
              status: "claimed",
              claimed_at: fixture.DI21_SYNTH_NOW,
            },
          ],
        }));
        const submittedClaim = e2dFuClaimIdentitySnap(tampered, observedPlanId);
        const submittedBudget = e2dFuOwnershipBudgetSnap(tampered);
        const submittedAsrIds = (tampered.intake_answer_sources ?? []).map(
          (row) => row.source_turn_id,
        );
        if (
          submittedClaim.length !== 1 ||
          submittedClaim[0]?.status !== "claimed" ||
          submittedClaim[0]?.claimed_at !== fixture.DI21_SYNTH_NOW ||
          submittedAsrIds.includes(openingTurn) ||
          !submittedBudget
        ) {
          e2dBlock("e2d_fu_conflict_precondition_blocked", {
            reason: "claimed_missing_combination_not_submitted",
            submitted_claim: submittedClaim,
            submitted_asr_ids: submittedAsrIds,
            submitted_budget: submittedBudget,
          });
        }
        const before = await requireAuthoritativeSession(
          opened.opening.session.session_id,
        );
        const beforeE1 = capture.e1_calls;
        const beforeOld = capture.old_primary_calls;
        let contradicted: Awaited<ReturnType<typeof submitOrdinary>> | null =
          null;
        let thrown: unknown = null;
        try {
          contradicted = await e2dFuSubmitContradiction({
            opening: opened.opening,
            session: tampered,
            clientTurnId: contradictionTurn,
            capture,
          });
        } catch (err) {
          thrown = err;
        }
        const resultSession = contradicted?.session ?? null;
        const uploadedSession = capture.request_body?.session as
          | POJUSessionState
          | undefined;
        const uploadedClaim = e2dFuClaimIdentitySnap(
          uploadedSession ?? null,
          observedPlanId,
        );
        const uploadedBudget = e2dFuOwnershipBudgetSnap(uploadedSession ?? null);
        const uploadedAsrIds = e2dFuUploadedAsrIds(capture);
        const afterClaim = e2dFuClaimIdentitySnap(resultSession, observedPlanId);
        const afterBudget = e2dFuOwnershipBudgetSnap(resultSession);
        const assistant = resultSession ? lastAssistant(resultSession) : null;
        const inspected = resultSession
          ? e2dFuInspectContradiction({
              contradicted: contradicted!,
              capture,
              beforeE1,
              beforeOld,
              estimate: opened.estimate,
              openingTurn,
              contradictionTurn,
            })
          : null;
        const server = await requireAuthoritativeSession(
          opened.opening.session.session_id,
        );
        console.log(
          `E2D_FU_CLAIMED_MISSING_SOURCE ${JSON.stringify({
            observed_plan_id: observedPlanId,
            submitted_claim: submittedClaim,
            submitted_budget: submittedBudget,
            submitted_asr_ids: submittedAsrIds,
            uploaded_claim: uploadedClaim,
            uploaded_budget: uploadedBudget,
            uploaded_asr_ids: uploadedAsrIds,
            after_claim: afterClaim,
            after_all_claims: e2dFuClaimIdentitySnap(resultSession),
            after_budget: afterBudget,
            last_sent: resultSession ? e2dFuLastSentSnap(resultSession) : null,
            sent_clarification: resultSession
              ? e2dFuClarificationWasSent(resultSession)
              : false,
            open_conflicts: resultSession
              ? e2dOpenConflicts(resultSession).map((row) => ({
                  conflict_id: row.conflict_id,
                  fact_ids: [...row.fact_ids],
                  state: row.state,
                }))
              : [],
            contradiction: inspected?.contradictionEvidence ?? null,
            assistant: assistant?.content ?? null,
            authorized_ask_displayed:
              assistant?.meta?.di2_authorized_ask_displayed ?? null,
            authorized_ask_plan_id:
              assistant?.meta?.di2_authorized_ask_plan_id ?? null,
            m1_outcome: assistant?.meta?.m1_outcome ?? null,
            m1_ask_error: assistant?.meta?.m1_ask_error ?? null,
            thrown: thrown instanceof Error ? thrown.message : thrown,
            ok: contradicted?.ok ?? false,
            e1_calls: capture.e1_calls - beforeE1,
            old_primary_calls: capture.old_primary_calls - beforeOld,
            authority_revision_before: before.revision,
            authority_revision_after: server.revision,
            last_committed_turn_id_after: server.last_committed_turn_id,
            server_shell_asr: server.session_snapshot.intake_answer_sources ?? [],
          })}`,
        );
        assert.equal(thrown, null, "claimed+missing_source POST must complete");
        assert.ok(contradicted, "claimed+missing_source must return a route result");
        assert.equal(contradicted?.ok, true);
        assert.ok(resultSession, "claimed+missing_source must return a session");
        assertRealRoute(capture);
        assert.equal(capture.e1_calls, beforeE1 + 1);
        assert.equal(capture.old_primary_calls, beforeOld);
        assert.equal(uploadedAsrIds.includes(openingTurn), false);
        assert.deepEqual(uploadedClaim, submittedClaim);
        assert.deepEqual(uploadedBudget, submittedBudget);
        assert.equal(
          (resultSession?.intake_answer_sources ?? []).some(
            (row) => row.source_turn_id === openingTurn,
          ),
          false,
        );
        assert.equal(
          inspected?.contradictionBlocked ?? true,
          false,
          "claimed+missing_source must still form a real open two-fact conflict",
        );
        assert.equal(e2dOpenConflicts(resultSession!).length >= 1, true);
        assert.equal(
          (e2dOpenConflicts(resultSession!)[0]?.state ?? null),
          "open",
        );
        assert.equal(e2dFuClarificationWasSent(resultSession!), false);
        assert.equal(
          Boolean(
            resultSession?.decision_understanding?.last_sent_question
              ?.conflict_clarification,
          ),
          false,
        );
        assert.equal(
          assistant?.meta?.di2_authorized_ask_displayed === true &&
            Boolean(
              resultSession?.decision_understanding?.last_sent_question
                ?.conflict_clarification,
            ),
          false,
        );
        assert.deepEqual(
          afterClaim,
          submittedClaim,
          "claimed+missing_source must keep the external claim identity/time/status",
        );
        assert.equal(afterClaim[0]?.status, "claimed");
        assert.equal(afterClaim[0]?.claimed_at, fixture.DI21_SYNTH_NOW);
        assert.equal(afterClaim[0]?.released_at ?? null, null);
        assert.equal(afterClaim[0]?.confirmed_at ?? null, null);
        assert.equal(
          e2dFuClaimIdentitySnap(resultSession).some(
            (row) =>
              row.plan_id === observedPlanId && row.status === "confirmed",
          ),
          false,
          "claimed+missing_source must not acquire the external claim",
        );
        assert.deepEqual(
          afterBudget,
          submittedBudget,
          "claimed+missing_source must not refund asked/remaining/DIR depth/ineffective IDs",
        );
        assert.equal(
          afterBudget?.session_asked_count,
          submittedBudget?.session_asked_count,
        );
        assert.equal(
          afterBudget?.remaining_hard_budget,
          submittedBudget?.remaining_hard_budget,
        );
        assert.deepEqual(
          afterBudget?.depth_by_dir ?? null,
          submittedBudget?.depth_by_dir ?? null,
        );
        assert.deepEqual(
          afterBudget?.ineffective_plan_ids ?? null,
          submittedBudget?.ineffective_plan_ids ?? null,
        );
        await assertE2DFuPrivacyShell(
          opened.opening.session.session_id,
          "e2d_fu_claimed_missing",
        );
      });
    });

    await check("e2d_fu_uninjected_keeps_old_primary_without_e1", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        {
          primaryQaLunaCaller: createOldPrimaryCaller(capture),
        },
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession(
            "e2d_fu_uninjected",
            E2D_FU_OPENING_STATEMENT,
          );
          const opening = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: E2D_FU_OPENING_STATEMENT,
            clientTurnId: "e2d_fu_uninjected_open",
            capture,
          });
          assert.equal(capture.e1_calls, 0);
          assert.equal(capture.old_primary_calls, 1);
          assert.ok(capture.last_old_user);
          assert.equal(opening.ok, true);
          assert.ok(
            opening.session.decision_understanding?.last_sent_question
              ?.question_text,
            "e2d_fu_uninjected: old path must actually send a first question",
          );
          await submitOrdinary({
            prepared: {
              session: opening.session,
              revision: opening.session_revision,
              pending: pendingFromSession(opening.session),
            },
            statement: E2D_FU_CONTRADICTION_STATEMENT,
            clientTurnId: "e2d_fu_uninjected_second",
            capture,
          });
          assert.equal(capture.e1_calls, 0);
          assert.equal(capture.old_primary_calls, 2);
          console.log(
            `E2D_FU_UNINJECTED ${JSON.stringify({
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
            })}`,
          );
        },
      );
    });


    await check("e3a_uninjected_default_path_stays_isolated", async () => {
      const capture = emptyCapture();
      await withIsolatedRoute(
        {
          primaryQaLunaCaller: createOldPrimaryCaller(capture),
        },
        capture,
        async () => {
          const prepared = await prepareFreshAuthoritativeSession("e3a_default");
          const result = await submitFreshFirst({
            session: prepared.session,
            revision: prepared.revision,
            statement: fixture.MARCUS_PUBLIC_FIRST,
            clientTurnId: "e3a_default_first",
            capture,
          });
          assert.equal(capture.e1_calls, 0);
          assert.equal(capture.old_primary_calls, 1);
          assert.equal(result.ok, true);
          assert.equal(
            Object.prototype.hasOwnProperty.call(
              capture.last_old_user ?? {},
              "inquiry",
            ),
            false,
          );
          console.log(
            `E3A_DEFAULT ${JSON.stringify({
              e1_calls: capture.e1_calls,
              old_primary_calls: capture.old_primary_calls,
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
