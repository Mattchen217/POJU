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
  inspectLightInterviewDeliveryReadiness, reviewCoverage,
} from "../lib/poju/decision-intake/light-interview-delivery-readiness";
import {
  createLightInterviewFreezeHandoff,
  inspectD2SummaryEligibility,
} from "../lib/poju/decision-intake/light-interview-freeze-handoff";
import { buildFinalReviewEditReferences } from "../lib/poju/decision-intake/light-interview-final-review";
import {
  createLightInterviewReviewTurn,
  LIGHT_INTERVIEW_REVIEW_UPDATE_BUSY,
  type LightInterviewReviewUpdateHook,
} from "../lib/poju/decision-intake/light-interview-review-turn";
import { correctableFinalReviewPriorAnswers } from "../lib/poju/decision-intake/answer-interpretation";
import {
  buildLightSpecialInterviewRequest,
  createCFinalReviewD1Capability,
  parseLightSpecialInterviewOutputForFinalReview,
  type LightSpecialInterviewRequest,
} from "../lib/poju/decision-intake/light-interview-special";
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
  last_e1_instructions: string | null;
  last_e1_user: string | null;
  last_e1_provider: string | null;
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
    const systemText =
      call.messages.find((row) => row.role === "system")?.content ?? "";
    input.capture.last_e1_instructions = systemText;
    input.capture.last_e1_user = userText;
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
      input.capture.last_e1_provider = null;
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
    const result = fixture.fakeLunaResult(output);
    input.capture.last_e1_provider =
      typeof result.provider === "string" ? result.provider : null;
    return result;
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
  onWaitStatus?: (event:{stage:string;text:string})=>void;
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
  releaseOnPrimary?: boolean;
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
    onWaitStatus: input.onWaitStatus,
    user_message: input.statement,
    client_turn_id: input.clientTurnId,
    expected_revision: input.expectedRevision ?? input.revision,
    locale: input.locale ?? "en",
    signal: input.signal,
    profile: input.profile,
    userProfile: input.profile,
    claimed_stored_profile_id: input.claimed_stored_profile_id,
    releaseOnPrimary: input.releaseOnPrimary,
    onPrimaryComplete: input.onPrimaryComplete,
    onPersonalAnalysisEvent: input.onPersonalAnalysisEvent,
  });
}

async function submitOrdinary(input: {
  prepared: PreparedSession;
  onCheckpointQuota?: () => Promise<boolean>;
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
    onCheckpointQuota: input.onCheckpointQuota,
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
    last_e1_instructions: null,
    last_e1_user: null,
    last_e1_provider: null,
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
  expectedPlain?: string;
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
  assert.equal(artifact?.plain_analysis, input.expectedPlain ?? E2C_PFA_PLAIN);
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
  onCheckpointQuota?: () => Promise<boolean>;
  statement: string;
  clientTurnId: string;
  capture: CapturedRouteTurn;
  expectedRevision?: number;
  signal?: AbortSignal;
  appendMessage?: boolean;
}) {
  return submitOrdinary({
    onCheckpointQuota: input.onCheckpointQuota,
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

const E3B1_SUPPLEMENT_STATEMENT =
  "I reviewed the written Austin offer and asked my manager for a written promotion timeline.";
const E3B1_SUPPLEMENT_QUOTE = "reviewed the written Austin offer";
const E3B1_CORRECTION_STATEMENT =
  "Correction: I now want a path that keeps a stable income first.";
const E3B1_CORRECTION_QUOTE = "keeps a stable income first";
const E3A_POST_STOP_BOUNDARY =
  "Input kept. This review step does not confirm, freeze, or start a report.";
const E3B1_PAST_ATTEMPT_NEED = "need:dc:DIR-PAST-ATTEMPTS";
const E3B1_PAST_ATTEMPT_ROLE = "v1/dir/DIR-PAST-ATTEMPTS/role/past_attempt";
const E3B1_OUTCOME_ROLE = "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome";

type E3B1ReviewUpdatePlan = {
  kind: "supplement" | "correction";
  statement: string;
  quote: string;
  role: string;
  targetFactId?: string;
};

function e3b1Hooks(
  capture: CapturedRouteTurn,
  reviewPlan: { current: E3B1ReviewUpdatePlan | null },
  reviewUpdate?: LightInterviewReviewUpdateHook,
  options?: {
    rawContent?: string;
    abort?: boolean;
    gate?: { wait: Promise<void>; entered?: boolean };
    throwOnReview?: boolean;
    buildReviewOutput?: (
      request: LightInterviewRequest,
      statement: string,
    ) => unknown;
  },
): AdaptiveTurnTestHooks {
  const inner = createE1Caller({
    capture,
    buildOutput: (request, statement) => {
      const plan = reviewPlan.current;
      if (plan && statement === plan.statement && options?.buildReviewOutput) {
        const override = options.buildReviewOutput(request, statement);
        if (override !== undefined) return override;
      }
      if (plan && statement === plan.statement) {
        return fixture.syntheticLightSpecialOutput({
          request: request as Parameters<
            Fixture["syntheticLightSpecialOutput"]
          >[0]["request"],
          statement,
          locale: "en",
          classification:
            plan.kind === "correction" ? "correction" : "supplement",
          protectionKind:
            plan.kind === "correction" ? "valid_correction" : "valid_answer",
          askMode: "no_ask",
          changes: [
            e2dLocatedChange({
              statement,
              quote: plan.quote,
              role: plan.role,
              certainty: "explicit",
            }),
          ],
          next: null,
          correction:
            plan.kind === "correction" && plan.targetFactId
              ? {
                  target_fact_id: plan.targetFactId,
                  role_code: plan.role,
                }
              : null,
        });
      }
      return e3aOpeningOrOrdinaryOutput({
        request,
        statement,
        opening: {
          statement: fixture.MARCUS_PUBLIC_FIRST,
          volunteeredOpening: true,
        },
      });
    },
  });
  const lunaCaller: PrimaryQaLunaCaller = async (call) => {
    const userText =
      call.messages.find((row) => row.role === "user")?.content ?? "";
    let statement = "";
    try {
      const parsed = JSON.parse(userText) as LightInterviewRequest;
      statement = parsed.current_message?.text ?? "";
    } catch {
      statement = "";
    }
    const plan = reviewPlan.current;
    if (plan && statement === plan.statement) {
      if (options?.gate) {
        options.gate.entered = true;
        await options.gate.wait;
      }
      if (options?.abort) {
        capture.e1_calls += 1;
        const err = new Error("aborted");
        err.name = "AbortError";
        throw err;
      }
      if (options?.throwOnReview) {
        capture.e1_calls += 1;
        throw new Error("e3b1_review_caller_threw");
      }
      if (typeof options?.rawContent === "string") {
        capture.e1_calls += 1;
        capture.last_e1_instructions =
          call.messages.find((row) => row.role === "system")?.content ?? "";
        capture.last_e1_user = userText;
        capture.last_e1_output = null;
        capture.last_e1_provider = null;
        return {
          content: options.rawContent,
          model: "offline-e1-stub",
          tokens_used: 0,
          finish_reason: "stop" as const,
          provider: null,
        };
      }
    }
    return inner(call);
  };
  const hooks = d1Hooks(lunaCaller, capture);
  if (reviewUpdate) hooks.lightInterviewReviewUpdate = reviewUpdate;
  return hooks;
}

async function e3b1ProbeReviewAdapter(): Promise<Record<string, unknown>> {
  try {
    const loaded = await import(
      "../lib/poju/decision-intake/light-interview-review-turn"
    );
    const record = loaded as Record<string, unknown>;
    return {
      present: true,
      exports: Object.keys(loaded),
      live_handoff: e3b1LiveHandoffFromUnknown(record) ? true : false,
    };
  } catch (err) {
    return {
      present: false,
      live_handoff: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function e3b1LiveHandoffFromUnknown(value: unknown): {
  nextClickActionId: () => string | null;
  confirmLatestSummary: (args: {
    event: unknown;
  }) => Promise<unknown>;
} | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const candidates = [
    record,
    record.handoff,
    record.d2,
    record.reviewTurn,
    record.liveHandoff,
  ];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "object") continue;
    const handoff = candidate as {
      nextClickActionId?: unknown;
      confirmLatestSummary?: unknown;
    };
    if (
      typeof handoff.nextClickActionId === "function" &&
      typeof handoff.confirmLatestSummary === "function"
    ) {
      return {
        nextClickActionId: () => {
          const actionId = (
            handoff.nextClickActionId as () => unknown
          )();
          return typeof actionId === "string" && actionId.trim()
            ? actionId
            : null;
        },
        confirmLatestSummary: (args) =>
          (
            handoff.confirmLatestSummary as (input: {
              event: unknown;
            }) => Promise<unknown>
          )(args),
      };
    }
  }
  return null;
}

async function e3b1LoadLiveReviewHandoff(): Promise<{
  adapter: Record<string, unknown>;
  live: ReturnType<typeof e3b1LiveHandoffFromUnknown>;
}> {
  const adapter = await e3b1ProbeReviewAdapter();
  if (adapter.present !== true) {
    return { adapter, live: null };
  }
  try {
    const loaded = await import(
      "../lib/poju/decision-intake/light-interview-review-turn"
    );
    return {
      adapter,
      live: e3b1LiveHandoffFromUnknown(loaded),
    };
  } catch {
    return { adapter, live: null };
  }
}

function e3b1EvidenceFingerprint(
  summary:
    | Awaited<
        ReturnType<
          ReturnType<typeof createLightInterviewFreezeHandoff>["buildSummary"]
        >
      >
    | null
    | undefined,
): string | null {
  if (!summary || !summary.ok) return null;
  return JSON.stringify({
    desired_outcome: summary.review.desired_outcome,
    evidence: summary.review.evidence_refs
      .filter((row) => row.current)
      .map((row) => ({
        id: row.id,
        kind: row.kind,
        statement: row.statement,
        roles: [...row.roles],
      })),
  });
}

function e3b1SummarySnap(
  summary:
    | Awaited<
        ReturnType<
          ReturnType<typeof createLightInterviewFreezeHandoff>["buildSummary"]
        >
      >
    | null
    | undefined,
) {
  if (!summary || !summary.ok) {
    return {
      ok: false,
      reason: summary && "reason" in summary ? summary.reason : "summary_missing",
    };
  }
  return {
    ok: true,
    review_id: summary.review.review_id,
    review_revision: summary.review.review_revision,
    operation_id: summary.review.operation_id,
    desired_outcome: summary.review.desired_outcome,
    evidence: summary.review.evidence_refs.map((row) => ({
      id: row.id,
      kind: row.kind,
      current: row.current,
      statement: row.statement,
      roles: [...row.roles],
    })),
  };
}

function e3b1IsolationSnap(input: {
  before: POJUSessionState;
  after: POJUSessionState | null;
  capture: CapturedRouteTurn;
  beforeE1: number;
  thrown: unknown;
}) {
  const assistant = input.after ? lastAssistant(input.after) : null;
  return {
    thrown: input.thrown instanceof Error ? input.thrown.message : input.thrown,
    assistant: assistant?.content ?? null,
    isolated_boundary: assistant?.content === E3A_POST_STOP_BOUNDARY,
    m1_fail_closed: assistant?.meta?.m1_fail_closed ?? null,
    facts_before: factCount(input.before),
    facts_after: input.after ? factCount(input.after) : null,
    e1_before: input.beforeE1,
    e1_after: input.capture.e1_calls,
    old_primary_calls: input.capture.old_primary_calls,
    asr_after: (input.after?.intake_answer_sources ?? []).map((row) => ({
      source_turn_id: row.source_turn_id,
      turn_kind: row.turn_kind,
      raw_user_statement: row.raw_user_statement,
      operation: row.final_review_update?.operation ?? null,
    })),
  };
}

function e3b1Utf8Bytes(value: string | null | undefined): number {
  return Buffer.byteLength(value ?? "", "utf8");
}

function e3b1CallBytes(capture: CapturedRouteTurn): {
  instructions_utf8: number;
  user_utf8: number;
  body_utf8: number;
} {
  return {
    instructions_utf8: e3b1Utf8Bytes(capture.last_e1_instructions),
    user_utf8: e3b1Utf8Bytes(capture.last_e1_user),
    body_utf8: e3b1Utf8Bytes(
      capture.request_body ? JSON.stringify(capture.request_body) : "",
    ),
  };
}

function e3b1TurnFacts(session: POJUSessionState, turnId: string) {
  return (session.decision_context?.reality_facts ?? [])
    .filter((row) => row.source_turn_id === turnId)
    .map((row) => ({
      fact_id: row.fact_id,
      statement: row.statement,
      status: row.status,
      verification_level: row.verification_level,
      user_confirmed: row.user_confirmed === true,
      fact_roles: [...(row.fact_roles ?? [])],
      related_dir_ids: [...(row.related_dir_ids ?? [])],
    }));
}

function e3b1TurnAsr(session: POJUSessionState, turnId: string) {
  const asr = (session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === turnId,
  );
  if (!asr) return null;
  return {
    turn_kind: asr.turn_kind ?? null,
    sent_question_id: asr.sent_question_id,
    raw_user_statement: asr.raw_user_statement,
    classification: asr.interpretation?.classification ?? null,
    writes: asr.interpretation?.writes ?? [],
    locators: (asr.interpretation?.writes ?? []).flatMap((write) => write.locators),
    final_review_update: asr.final_review_update ?? null,
  };
}

async function e3b1AssertIssuedActionUnbound(input: {
  adapter: LightInterviewReviewUpdateHook;
  issuedActionId: string;
  session: POJUSessionState;
  review: {
    review_id: string;
    review_revision: number;
  };
  label: string;
}): Promise<void> {
  assert.equal(
    input.adapter.nextClickActionId(),
    null,
    `${input.label}: nextClickActionId must return null`,
  );
  const consumed = await input.adapter.confirmLatestSummary({
    event: {
      type: "confirm_and_generate_report",
      session_id: input.session.session_id,
      review_id: input.review.review_id,
      review_revision: input.review.review_revision,
      confirmation_action_id: input.issuedActionId,
      occurred_at: fixture.DI21_SYNTH_NOW,
    },
  });
  console.log(
    `E3B1_ACTION_UNBOUND ${JSON.stringify({
      label: input.label,
      issued: input.issuedActionId,
      next: input.adapter.nextClickActionId(),
      consumed,
    })}`,
  );
  assert.equal(
    Boolean(
      consumed &&
        typeof consumed === "object" &&
        "ok" in consumed &&
        consumed.ok === true,
    ),
    false,
    `${input.label}: issued action must not confirm`,
  );
  assert.equal(
    consumed && typeof consumed === "object" && "reason" in consumed
      ? consumed.reason
      : null,
    "review_update_action_unbound",
    `${input.label}: issued action must be review_update_action_unbound`,
  );
}

function e3b1ConstraintCount(session: POJUSessionState): number {
  return (session.decision_context?.constraints ?? []).length;
}

function e3b1CaptureIssuedClick(
  adapter: LightInterviewReviewUpdateHook,
  session: POJUSessionState,
  label: string,
): {
  session_id: string;
  review_id: string;
  review_revision: number;
  confirmation_action_id: string;
  review: {
    review_id: string;
    review_revision: number;
  };
} {
  const review = adapter.currentReview();
  assert.ok(review, `${label}: same-adapter currentReview must exist at issue`);
  const actionId = adapter.nextClickActionId();
  assert.ok(actionId, `${label}: same-adapter action must be issued`);
  return {
    session_id: session.session_id,
    review_id: review!.review_id,
    review_revision: review!.review_revision,
    confirmation_action_id: actionId!,
    review: {
      review_id: review!.review_id,
      review_revision: review!.review_revision,
    },
  };
}

function e3b1ClickEvent(issued: {
  session_id: string;
  review_id: string;
  review_revision: number;
  confirmation_action_id: string;
}) {
  return {
    type: "confirm_and_generate_report" as const,
    session_id: issued.session_id,
    review_id: issued.review_id,
    review_revision: issued.review_revision,
    confirmation_action_id: issued.confirmation_action_id,
    occurred_at: fixture.DI21_SYNTH_NOW,
  };
}

function e3b1CommittedAuthoritySnap(adapter: LightInterviewReviewUpdateHook) {
  const session = adapter.currentCommittedSession();
  if (!session) return null;
  return {
    session_id: session.session_id,
    session_revision: session.session_revision ?? null,
    fact_count: factCount(session),
    asr: (session.intake_answer_sources ?? []).map((row) => ({
      source_turn_id: row.source_turn_id,
      raw_user_statement: row.raw_user_statement,
      locators: (row.interpretation?.writes ?? []).flatMap((write) =>
        (write.locators ?? []).map((locator) => ({
          source_quote: locator.source_quote,
          located_start: locator.located_start ?? null,
          located_end: locator.located_end ?? null,
        })),
      ),
      volunteered: (row.volunteered_bindings ?? []).map((binding) => ({
        source_quote: binding.source_quote,
        source_start: binding.source_start ?? null,
        source_end: binding.source_end ?? null,
      })),
    })),
    assistant: lastAssistant(session)
      ? {
          client_id: lastAssistant(session)?.client_id ?? null,
          content: lastAssistant(session)?.content ?? null,
        }
      : null,
  };
}

function e3b1LastAssistantMessage(session: POJUSessionState) {
  return [...(session.messages ?? [])]
    .reverse()
    .find((row) => row.role === "assistant" && !row.is_rejected) ?? null;
}

function e3b1MutateReceiptBody(session: POJUSessionState): POJUSessionState {
  const next = cloneJson(session);
  const assistant = e3b1LastAssistantMessage(next);
  assert.ok(assistant, "receipt body mutation requires a real assistant message");
  assistant!.content = `${assistant!.content}\nTAMPERED_SUMMARY_APPENDIX`;
  return next;
}

function e3b1MutateReceiptAssistantId(session: POJUSessionState): POJUSessionState {
  const next = cloneJson(session);
  const assistant = e3b1LastAssistantMessage(next);
  assert.ok(assistant, "receipt assistant-id mutation requires a real assistant message");
  assistant!.client_id = "tampered_assistant_id";
  return next;
}

function e3b1MutateReceiptAsrLocator(session: POJUSessionState): POJUSessionState {
  const next = cloneJson(session);
  const writeLocator = (next.intake_answer_sources ?? [])
    .flatMap((row) =>
      (row.interpretation?.writes ?? []).flatMap((write) => write.locators ?? []),
    )
    .find((row) => typeof row.located_start === "number");
  if (writeLocator) {
    writeLocator.located_start = (writeLocator.located_start ?? 0) + 1;
    return next;
  }
  const binding = (next.intake_answer_sources ?? [])
    .flatMap((row) => row.volunteered_bindings ?? [])
    .find((row) => typeof row.source_start === "number");
  if (!binding) {
    throw new Error(
      "STOP: real route receipt missing a mutable ASR locator",
    );
  }
  binding.source_start = (binding.source_start ?? 0) + 1;
  return next;
}

function e3b1MutateInboundFactStatement(
  session: POJUSessionState,
): POJUSessionState {
  const next = cloneJson(session);
  const fact = (next.decision_context?.reality_facts ?? []).find(
    (row) => typeof row.statement === "string" && row.statement.trim().length > 0,
  );
  if (!fact) {
    throw new Error("STOP: accepted Marcus session missing a mutable fact statement");
  }
  fact.statement = `${fact.statement}x`;
  return next;
}

function e3b1PrivateEvidenceSnap(session: POJUSessionState) {
  return {
    facts: (session.decision_context?.reality_facts ?? []).map((row) => ({
      fact_id: row.fact_id,
      statement: row.statement,
      status: row.status,
      source_turn_id: row.source_turn_id ?? null,
    })),
    constraints: (session.decision_context?.constraints ?? []).map((row) => ({
      constraint_id: row.constraint_id,
      statement: row.statement,
      status: row.status,
      source_turn_id: row.source_turn_id ?? null,
    })),
    asr: (session.intake_answer_sources ?? []).map((row) => ({
      source_turn_id: row.source_turn_id,
      raw_user_statement: row.raw_user_statement,
      locators: (row.interpretation?.writes ?? []).flatMap((write) =>
        (write.locators ?? []).map((locator) => ({
          source_quote: locator.source_quote,
          located_start: locator.located_start ?? null,
          located_end: locator.located_end ?? null,
        })),
      ),
      volunteered: (row.volunteered_bindings ?? []).map((binding) => ({
        source_quote: binding.source_quote,
        source_start: binding.source_start ?? null,
        source_end: binding.source_end ?? null,
      })),
    })),
  };
}

function e3b1RouteRejectLocation(err: unknown): Record<string, unknown> {
  if (err instanceof ClientSessionAuthorityError) {
    return {
      kind: "ClientSessionAuthorityError",
      code: err.body?.code ?? null,
      message: err.message,
      current_revision: err.body?.current_revision ?? null,
      expected_revision: err.body?.expected_revision ?? null,
    };
  }
  if (err instanceof Error) {
    return {
      kind: err.name || "Error",
      message: err.message,
    };
  }
  return { kind: "unknown", message: String(err) };
}

function e3b1RequireReceiptIdentity(
  session: POJUSessionState,
  label: string,
): { client_id: string; content: string } {
  const assistant = lastAssistant(session);
  const clientId =
    typeof assistant?.client_id === "string" ? assistant.client_id.trim() : "";
  const content = typeof assistant?.content === "string" ? assistant.content : "";
  if (!clientId || !content) {
    throw new Error(
      `STOP: ${label}: real route receipt missing assistant client_id or content`,
    );
  }
  if (content === E3A_POST_STOP_BOUNDARY) {
    throw new Error(
      `STOP: ${label}: real route receipt did not display a summary assistant`,
    );
  }
  return { client_id: clientId, content };
}

function e3b1MutateReceiptWrongRevision(
  session: POJUSessionState,
  wrongRevision: number,
): { session: POJUSessionState; revision: number } {
  const next = cloneJson(session);
  next.session_revision = wrongRevision;
  return { session: next, revision: wrongRevision };
}

async function e3b1AssertRejectedReceipt(input: {
  adapter: LightInterviewReviewUpdateHook;
  label: string;
  baseline: ReturnType<typeof e3b1CommittedAuthoritySnap>;
  originalClick?: ReturnType<typeof e3b1CaptureIssuedClick>;
}): Promise<void> {
  const nextAction = input.adapter.nextClickActionId();
  const committed = e3b1CommittedAuthoritySnap(input.adapter);
  let original: unknown = null;
  if (input.originalClick) {
    original = await input.adapter.confirmLatestSummary({
      event: e3b1ClickEvent(input.originalClick),
    });
  }
  console.log(
    `E3B1_FU2_RECEIPT ${JSON.stringify({
      label: input.label,
      next_action: nextAction,
      has_accepted_summary: input.adapter.hasAcceptedSummary(),
      baseline: input.baseline,
      committed,
      original,
    })}`,
  );
  assert.equal(
    nextAction,
    null,
    `${input.label}: rejected receipt must not issue a new action`,
  );
  assert.deepEqual(
    committed,
    input.baseline,
    `${input.label}: rejected receipt must not pollute the recovery baseline`,
  );
  if (input.originalClick) {
    assert.equal(
      Boolean(
        original &&
          typeof original === "object" &&
          "ok" in original &&
          original.ok === true,
      ),
      false,
      `${input.label}: original issued action must stay unusable`,
    );
    assert.equal(
      original && typeof original === "object" && "reason" in original
        ? original.reason
        : null,
      "review_update_action_unbound",
      `${input.label}: original issued action must be review_update_action_unbound while disabled`,
    );
  } else {
    assert.equal(
      input.adapter.hasAcceptedSummary(),
      false,
      `${input.label}: first-summary rejection must not publish an accepted summary`,
    );
    assert.equal(
      input.adapter.currentCommittedSession(),
      null,
      `${input.label}: first-summary rejection must keep the committed baseline empty`,
    );
  }
}

function e3b1ObserveAdapter(adapter: LightInterviewReviewUpdateHook): {
  hook: LightInterviewReviewUpdateHook;
  observed: {
    last: Awaited<
      ReturnType<LightInterviewReviewUpdateHook["runPostStopUpdate"]>
    > | null;
  };
} {
  const observed: {
    last: Awaited<
      ReturnType<LightInterviewReviewUpdateHook["runPostStopUpdate"]>
    > | null;
  } = { last: null };
  return {
    observed,
    hook: {
      holdDisplayedSummary: (session) => adapter.holdDisplayedSummary(session),
      hasAcceptedSummary: () => adapter.hasAcceptedSummary(),
      runPostStopUpdate: async (input) => {
        const result = await adapter.runPostStopUpdate(input);
        observed.last = result;
        return result;
      },
      acceptCommitted: (input) => adapter.acceptCommitted(input),
      discardStaging: () => adapter.discardStaging(),
      nextClickActionId: () => adapter.nextClickActionId(),
      confirmLatestSummary: (args) => adapter.confirmLatestSummary(args),
      currentReview: () => adapter.currentReview(),
      currentCommittedSession: () => adapter.currentCommittedSession(),
    },
  };
}

async function e3b1RecoverLegalPastAttemptSupplement(input: {
  adapter: LightInterviewReviewUpdateHook;
  reviewPlan: { current: E3B1ReviewUpdatePlan | null };
  session: POJUSessionState;
  revision: number;
  capture: CapturedRouteTurn;
  label: string;
  originalIssuedActionId: string;
  originalReview: {
    review_id: string;
    review_revision: number;
  };
  originalSessionId: string;
}): Promise<void> {
  input.reviewPlan.current = {
    kind: "supplement",
    statement: E3B1_SUPPLEMENT_STATEMENT,
    quote: E3B1_SUPPLEMENT_QUOTE,
    role: E3B1_PAST_ATTEMPT_ROLE,
  };
  const beforeFacts = factCount(input.session);
  const recovered = await e3b1SubmitReviewFollowup({
    adapter: input.adapter,
    session: input.session,
    revision: input.revision,
    statement: E3B1_SUPPLEMENT_STATEMENT,
    clientTurnId: `${input.label}_recover`,
    capture: input.capture,
  });
  const afterInspect = recovered.ok
    ? await inspectE3ARound({
        session: recovered.session,
        revision: recovered.session_revision,
        label: `${input.label}_recover`,
      })
    : null;
  console.log(
    `E3B1_RECOVER ${JSON.stringify({
      label: input.label,
      ok: recovered.ok,
      facts: e3b1TurnFacts(recovered.session, `${input.label}_recover`),
      asr: e3b1TurnAsr(recovered.session, `${input.label}_recover`),
      summary: e3b1SummarySnap(afterInspect?.summary),
      adapter: e3b1AdapterSnap(input.adapter),
      assistant: lastAssistant(recovered.session)?.content ?? null,
    })}`,
  );
  assert.equal(recovered.ok, true, `${input.label}: later legal supplement must remain reachable`);
  assert.equal(factCount(recovered.session), beforeFacts + 1);
  assert.equal(
    input.capture.last_e1_request?.current_message?.text,
    E3B1_SUPPLEMENT_STATEMENT,
    `${input.label}: recovery caller must receive the legal supplement statement`,
  );
  assert.equal(
    (input.capture.last_e1_output?.answer as { classification?: string } | undefined)
      ?.classification,
    "supplement",
    `${input.label}: recovery caller must emit classification supplement`,
  );
  const recoveredFacts = e3b1TurnFacts(
    recovered.session,
    `${input.label}_recover`,
  );
  const recoveredAsr = e3b1TurnAsr(
    recovered.session,
    `${input.label}_recover`,
  );
  const recoveredOffsets = fixture.quoteOffsetsAgainstTrimmed(
    E3B1_SUPPLEMENT_STATEMENT,
    E3B1_SUPPLEMENT_QUOTE,
  );
  assert.equal(
    recoveredFacts.length >= 1,
    true,
    `${input.label}: recovery must write a real past_attempt fact`,
  );
  assert.ok(recoveredAsr, `${input.label}: recovery dedicated review ASR required`);
  assert.equal(recoveredAsr?.turn_kind, "final_review_update");
  assert.equal(recoveredAsr?.raw_user_statement, E3B1_SUPPLEMENT_STATEMENT);
  assert.equal(recoveredAsr?.classification, "supplement");
  assert.equal(recoveredAsr?.final_review_update?.operation, "supplement");
  const recoveredLocator = (recoveredAsr?.locators ?? []).find(
    (row) => row.source_quote === E3B1_SUPPLEMENT_QUOTE,
  );
  assert.ok(recoveredLocator, `${input.label}: recovery locator required`);
  assert.equal(recoveredLocator?.located_start, recoveredOffsets.source_start);
  assert.equal(recoveredLocator?.located_end, recoveredOffsets.source_end);
  assert.equal(
    lastAssistant(recovered.session)?.content === E3A_POST_STOP_BOUNDARY,
    false,
    `${input.label}: recovered supplement must display a current summary`,
  );
  const recoveredAction = input.adapter.nextClickActionId();
  assert.ok(
    recoveredAction,
    `${input.label}: recovered displayed summary must issue a new action`,
  );
  assert.notEqual(
    recoveredAction,
    input.originalIssuedActionId,
    `${input.label}: recovered click action must not reuse the original issued id`,
  );
  const stale = await input.adapter.confirmLatestSummary({
    event: e3b1ClickEvent({
      session_id: input.originalSessionId,
      review_id: input.originalReview.review_id,
      review_revision: input.originalReview.review_revision,
      confirmation_action_id: input.originalIssuedActionId,
    }),
  });
  assert.equal(
    Boolean(
      stale && typeof stale === "object" && "ok" in stale && stale.ok === true,
    ),
    false,
    `${input.label}: original issued action must stay unusable after recovery`,
  );
  assert.equal(
    stale && typeof stale === "object" && "reason" in stale ? stale.reason : null,
    "confirm_event_binding_mismatch",
    `${input.label}: original same-adapter event must be confirm_event_binding_mismatch after a new summary`,
  );
  assertZeroE3ASideEffects(recovered.session, input.capture, `${input.label}_recover`);
}

function e3b1AdapterSnap(adapter: LightInterviewReviewUpdateHook) {
  const review = adapter.currentReview();
  return {
    has_accepted_summary: adapter.hasAcceptedSummary(),
    action_id: adapter.nextClickActionId(),
    review: review
      ? {
          review_id: review.review_id,
          review_revision: review.review_revision,
          confirmable: review.confirmable,
          desired_outcome: review.desired_outcome,
        }
      : null,
  };
}

const E3B2A_BOUND_VAGUE_STATEMENT =
  "I might have reviewed the written Austin offer, but I am not sure.";
const E3B2A_BOUND_VAGUE_QUOTE = "reviewed the written Austin offer";

function e3b2aBoundVagueOutput(
  request: unknown,
  statement: string,
  mutate?: (output: Record<string, unknown>) => Record<string, unknown>,
  role = E3B1_PAST_ATTEMPT_ROLE,
) {
  const output = fixture.syntheticLightSpecialOutput({
    request: request as Parameters<Fixture["syntheticLightSpecialOutput"]>[0]["request"],
    statement,
    locale: "en",
    classification: "vague_answer",
    protectionKind: "valid_uncertain",
    askMode: "no_ask",
    changes: [
      e2dLocatedChange({
        statement,
        quote: E3B2A_BOUND_VAGUE_QUOTE,
        role,
        certainty: "unclear",
      }),
    ],
    next: null,
  }) as Record<string, unknown>;
  return mutate ? mutate(output) : output;
}

const E3B2A_RECOVERY_ANSWER = "Yes. I reviewed the written Austin offer.";

function e3b2aRecoveryHooks(
  capture: CapturedRouteTurn,
  adapter: LightInterviewReviewUpdateHook,
): AdaptiveTurnTestHooks {
  const lunaCaller = createE1Caller({
    capture,
    buildOutput: (request, statement) => {
      if (statement === E3B2A_BOUND_VAGUE_STATEMENT) {
        return e3b2aBoundVagueOutput(request, statement);
      }
      if (statement === E3B2A_RECOVERY_ANSWER) {
        const specialRequest = e2dSpecialRequest(request);
        if (specialRequest.special?.mode === "pending_answer") {
          return e2dDedicatedStub(request, statement);
        }
        const reviewEdit = (request as { review_edit?: unknown }).review_edit;
        if (reviewEdit) {
          return fixture.syntheticLightSpecialOutput({
            request: request as Parameters<
              Fixture["syntheticLightSpecialOutput"]
            >[0]["request"],
            statement,
            locale: "en",
            classification: "supplement",
            protectionKind: "valid_answer",
            askMode: "no_ask",
            changes: [
              e2dLocatedChange({
                statement,
                quote: E3B2A_BOUND_VAGUE_QUOTE,
                role: E3B1_PAST_ATTEMPT_ROLE,
                certainty: "explicit",
              }),
            ],
            next: null,
          });
        }
      }
      return e3aOpeningOrOrdinaryOutput({
        request,
        statement,
        opening: {
          statement: fixture.MARCUS_PUBLIC_FIRST,
          volunteeredOpening: true,
        },
      });
    },
  });
  const hooks = d1Hooks(lunaCaller, capture);
  hooks.lightInterviewReviewUpdate = adapter;
  return hooks;
}

function e3b2aClarificationWasSent(
  session: POJUSessionState,
  sourceTurnId: string,
): boolean {
  const planId =
    session.pending_answer_resolution?.clarification_plan_id ??
    session.decision_understanding?.last_sent_question?.plan_id ??
    "";
  const sent = session.decision_understanding?.last_sent_question;
  const assistant = lastAssistant(session)?.content ?? "";
  return Boolean(
    planId.startsWith("qp_certainty_clarify_") &&
      planId.includes(sourceTurnId) &&
      sent?.plan_id === planId &&
      sent.question_text === assistant,
  );
}

function e3b1PendingSnap(session: POJUSessionState) {
  return {
    pending_answer: session.pending_answer_resolution
      ? {
          status: session.pending_answer_resolution.status,
          unresolved: (session.pending_answer_resolution.unresolved_items ?? []).map(
            (row) => ({
              item_id: row.item_id,
              source_turn_id: row.source_turn_id,
              source_quote: row.source_quote ?? null,
              located_start: row.located_start ?? null,
              located_end: row.located_end ?? null,
              authorized_role_codes: [...(row.authorized_role_codes ?? [])],
            }),
          ),
        }
      : null,
    pending_control: session.pending_intake_control
      ? {
          status: session.pending_intake_control.status ?? null,
          items: (session.pending_intake_control.items ?? []).map((row) => ({
            item_id: row.item_id,
            kind: row.kind,
            status: row.status,
          })),
        }
      : null,
  };
}

function e3b1HistoryPrefixKept(
  before: POJUSessionState,
  after: POJUSessionState,
): boolean {
  const left = historyIdentity(before);
  const right = historyIdentity(after);
  if (right.length < left.length) return false;
  return left.every(
    (row, index) =>
      right[index]?.role === row.role &&
      right[index]?.client_id === row.client_id &&
      right[index]?.content === row.content,
  );
}

async function e3b1SettleReview(
  adapter: LightInterviewReviewUpdateHook | undefined,
  result: Awaited<ReturnType<typeof submitE3AFollowup>> | null,
): Promise<void> {
  if (!adapter) return;
  if (result?.ok) {
    const accepted = await adapter.acceptCommitted({
      session: result.session,
      revision: result.session_revision,
    });
    assert.equal(
      accepted.ok,
      true,
      accepted.ok ? "" : `e3b1 acceptCommitted failed: ${accepted.reason}`,
    );
    return;
  }
  adapter.discardStaging();
}

async function e3b1SubmitReviewFollowup(input: {
  adapter?: LightInterviewReviewUpdateHook;
  session: POJUSessionState;
  revision: number;
  statement: string;
  clientTurnId: string;
  capture: CapturedRouteTurn;
  expectedRevision?: number;
  signal?: AbortSignal;
  appendMessage?: boolean;
}): Promise<Awaited<ReturnType<typeof submitE3AFollowup>>> {
  try {
    const result = await submitE3AFollowup({
      session: input.session,
      revision: input.revision,
      statement: input.statement,
      clientTurnId: input.clientTurnId,
      capture: input.capture,
      expectedRevision: input.expectedRevision,
      signal: input.signal,
      appendMessage: input.appendMessage,
    });
    await e3b1SettleReview(input.adapter, result);
    return result;
  } catch (err) {
    const busy =
      err instanceof Error &&
      err.message === LIGHT_INTERVIEW_REVIEW_UPDATE_BUSY;
    if (
      !busy &&
      (
        !(err instanceof ClientSessionAuthorityError) ||
        (err as ClientSessionAuthorityError).body?.code ===
          "server_persistence_unavailable"
      )
    ) {
      input.adapter?.discardStaging();
    }
    throw err;
  }
}

async function e3b1ReadyMarcus(input: {
  label: string;
  capture: CapturedRouteTurn;
  adapter?: LightInterviewReviewUpdateHook;
}): Promise<{
  trajectory: E3ATrajectory;
  inspected: Awaited<ReturnType<typeof inspectE3ARound>>;
}> {
  const trajectory = await rebuildE3AReadyMarcus(input.label, input.capture);
  await assertE3AReadySummary({
    trajectory,
    capture: input.capture,
    label: input.label,
  });
  if (input.adapter) {
    const accepted = await input.adapter.acceptCommitted({
      session: trajectory.session,
      revision: trajectory.revision,
    });
    assert.equal(
      accepted.ok,
      true,
      accepted.ok ? "" : `e3b1 ready acceptCommitted failed: ${accepted.reason}`,
    );
  }
  const inspected = await inspectE3ARound({
    session: trajectory.session,
    revision: trajectory.revision,
    label: `${input.label}_ready`,
  });
  if (!inspected.summary?.ok) {
    e2dBlock("e3b1_precondition_blocked", {
      reason: "ready_summary_missing",
      label: input.label,
    });
  }
  return { trajectory, inspected };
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

// Offline only. Exercise the site's normal session init, SSE, IDB and commit requests.
const maxOpening = {
  "answer": null,
  "understanding": "You are weighing an Austin startup role with higher pay and broader responsibilities against your stable Chicago job, where a possible Director opportunity has been mentioned but not confirmed. You want long-term career development without taking risk for its own sake. The specific tradeoff you would prioritize is still unclear.",
  "next": {
    "need_id": "need:dc:DIR-DEF-PRIORITIES",
    "question": "If career growth and security pull in different directions, what would you most want your next few years to deliver, and which tradeoff would you be least willing to make?",
    "reason": "Your broad aims are clear, but knowing how you rank them will help assess which option fits your circumstances."
  },
  "reply": "You’ve described the central tension clearly: a bigger role and higher salary versus stability and an uncertain possibility of advancement where you are. To compare those paths meaningfully, I’d like to understand how you weigh growth against security.",
  "suggestions": [
    {"label":"Prioritize career growth","value":"I’d accept more uncertainty for a stronger growth opportunity."},
    {"label":"Prioritize security","value":"I’d rather protect stability unless the new role’s risks are clearly limited."},
    {"label":"Balance both","value":"I’d consider either path, depending on how the risks and growth prospects compare."}
  ],
  "intake_protection": null,
  "need_opinions": [
    {"need_id":"need:dc:DIR-DEF-OUTCOME","status":"relevant_now","rationale":"You want long-term career development while avoiding unnecessary risk; what success specifically means to you remains open."},
    {"need_id":"need:dc:DIR-DEF-PRIORITIES","status":"relevant_now","rationale":"The choice involves a potential tradeoff between growth and stability, and their relative importance is not yet clear."},
    {"need_id":"need:dc:DIR-RISK-TOLERANCE","status":"relevant_later","rationale":"Your acceptable downside may matter once the risks of each path are clearer."}
  ],
  "volunteered_evidence": [
    {"need_id":"need:dc:DIR-DEF-OUTCOME","role_code":"desired_outcome","kind":"reality_fact","source_quote":"I want to make a decision that supports my long-term career development","certainty":"explicit"},
    {"need_id":"need:dc:DIR-DEF-PRIORITIES","role_code":"goal_priority","kind":"reality_fact","source_quote":"I don't want to take an unnecessary risk just because a new opportunity looks attractive.","certainty":"explicit"},
    {"need_id":"need:dc:DIR-OPT-ON-TABLE","role_code":"option","kind":"reality_fact","source_quote":"I'm torn between staying where I am and taking the new opportunity.","certainty":"explicit"},
    {"need_id":"need:dc:DIR-STATUS-QUO","role_code":"status_quo","kind":"reality_fact","source_quote":"I've been working at the same established software company for about six years, where I currently manage product operations.","certainty":"estimated"},
    {"need_id":"need:dc:DIR-OPT-ON-TABLE","role_code":"option","kind":"reality_fact","source_quote":"My current manager has mentioned that I may have an opportunity to become a Director sometime in the first half of 2027, but nothing has been formally confirmed.","certainty":"unclear"}
  ],
  "opening": {"disposition":"usable","evidence_summary":"You are deciding whether to stay in your stable Chicago role or relocate to Austin for a higher-paid, broader startup role. A possible Director opportunity at your current company is unconfirmed, and you want career development without unnecessary risk."}
};
// MAX's two production outputs that match the visible opening and ranking turn.
// The subsequent clarification output was not captured.
const max3First = {
  "answer": null,
  "understanding": "You’re weighing a higher-paid Head of Product Operations role at an Austin startup, which requires relocating, against staying at your established Chicago employer, where a Director opportunity has been mentioned but is unconfirmed. You want long-term career development without taking risk that isn’t justified. The promotion possibility is uncertain, and the factors that should carry the most weight in your choice are not yet clear.",
  "next": {
    "need_id": "need:dc:DIR-DEF-PRIORITIES",
    "question": "When comparing these paths, which factors matter most to you, and how would you rank them—for example, career growth, stability, compensation, the work itself, or relocating?",
    "reason": "Knowing your priorities will help assess which opportunity better fits your actual circumstances rather than assuming that title or salary should decide."
  },
  "reply": "What matters most to you in this decision, and how would you rank those factors?",
  "suggestions": [
    {"label":"Career growth first","value":"Career growth matters most, followed by compensation, then stability or location."},
    {"label":"Stability first","value":"Stability matters most, followed by career growth, then compensation or location."},
    {"label":"Tell you my own ranking","value":"My priorities are different; I’ll describe and rank them."}
  ],
  "intake_protection": null,
  "need_opinions": [],
  "opening": {
    "disposition": "usable",
    "evidence_summary": "The user is deciding whether to accept an Austin startup offer or stay at their current Chicago employer, seeking long-term career development while avoiding unnecessary risk."
  }
};
const max3Second = {
  "answer": {
    "classification": "clear_answer",
    "changes": [
      {
        "kind": "reality_fact",
        "source_quote": "Career growth matters most, followed by compensation, then stability or location.",
        "role_code_hint": "v1/dir/DIR-DEF-PRIORITIES/role/goal_priority",
        "certainty": "explicit"
      }
    ]
  },
  "understanding": "You are weighing whether to stay in your established Chicago role or take a higher-paid Head of Product Operations role at an Austin startup. You rank career growth first, compensation second, and stability or location after those.",
  "next": {
    "need_id": "need:dc:DIR-RISK-TOLERANCE",
    "question": "What is the worst realistic outcome you could tolerate if you took the startup role—for example, needing to find another job within a year, a pay cut, or having to move back?",
    "reason": "Your concern about taking an unnecessary risk makes your acceptable downside important for comparing the startup offer with your current role."
  },
  "reply": "Thanks—that makes your priorities clear. What is the worst realistic outcome you could tolerate if you took the startup role?",
  "suggestions": [
    {"label":"I could handle finding another job within a year","value":"I could tolerate needing to find another job within a year."},
    {"label":"I could handle a temporary pay cut","value":"I could tolerate a temporary pay cut if the role ended."},
    {"label":"I could not tolerate a major setback","value":"I could not tolerate a major career or financial setback."}
  ],
  "intake_protection": {
    "kind": "valid_answer",
    "evidence_summary": "The user ranked career growth first, compensation second, and stability or location after those."
  },
  "need_opinions": []
};
// Captured response, replayed at the transport boundary without changing any field.
const contextProbe=process.argv.includes("--context-probe");
const repeated=process.argv.includes("--repeat-context");
const contextInput="We currently rent our equipment. Should we buy the machines or keep renting? We need reliable access while keeping cash available.";
const contextBase={
  answer:null, intake_protection:null, need_opinions:[],
  opening:{disposition:"usable",evidence_summary:"Deciding whether to buy or continue renting equipment."},
  acknowledgment:"Ownership could make access more predictable, but it would tie up cash.",
  understanding:"You need reliable equipment access without putting too much pressure on cash flow.",
  next:{need_id:"need:dc:DIR-STATUS-QUO",
    question:repeated?"Do you rent or own your equipment?":"How often do you use the equipment now?",
    reason:"The current use pattern affects the cost comparison."},
  suggestions:repeated ? [
    {label:"Rent",complete_answer:"We currently rent our equipment."},
    {label:"Own",complete_answer:"We own the equipment."},
    {label:"Both",complete_answer:"We use a mix of rented and owned equipment."}
  ] : [
    {label:"Daily",complete_answer:"We use it every working day."},
    {label:"Weekly",complete_answer:"We use it once a week."},
    {label:"Seasonal",complete_answer:"We only use it in high season."}
  ],
  volunteered_evidence:[
    {need_id:"need:dc:DIR-STATUS-QUO",role_code:"status_quo",kind:"reality_fact",source_quote:"We currently rent our equipment.",certainty:"explicit"},
    {need_id:"need:dc:DIR-DEF-OUTCOME",role_code:"desired_outcome",kind:"reality_fact",source_quote:"We need reliable access while keeping cash available.",certainty:"explicit"}
  ]
};
const goalProbe=process.argv.includes("--goal-detail");
const alternateProbe=process.argv.find(arg=>arg.startsWith("--opening-alternate="))?.split("=")[1];
const equipmentDetail={
  next:{need_id:"need:dc:DIR-DEF-OUTCOME",question:"What would reliable access look like in practice?",
    reason:"A target for downtime makes the reliability goal measurable."},
  suggestions:[
    {label:"Same day",complete_answer:repeated?"We need reliable access while keeping cash available!":"I need a replacement the same day."},
    {label:"One day",complete_answer:"I can wait one working day."},
    {label:"Longer",complete_answer:"I can schedule work around a two-day delay."}
  ]
};
const backup={
  next:{need_id:alternateProbe==="outside"?"need:dc:DIR-PAST-ATTEMPTS":"need:dc:DIR-DEF-STAKES",
    question:"What would downtime cost you?",reason:"The consequences of delays affect the decision."},
  suggestions:alternateProbe==="malformed"?[]:[
    {label:"Orders",complete_answer:"I would lose orders."},
    {label:"Staff",complete_answer:"I would still have to pay idle staff."},
    {label:"Time",complete_answer:"I would only lose time."}
  ]
};
const contextTurn=goalProbe ? {...contextBase,...equipmentDetail,
  ...(alternateProbe?{alternative:backup}:{})} : contextBase;
const outcomeReplay=process.argv.includes("--outcome-replay");
const familyReplay = outcomeReplay || process.argv.includes("--family-replay");
const familyInput = `I'm 38 and live in Minneapolis with my husband and our two children. My father has been living alone since my mother passed away last year. Lately, I've been worried about him and feel guilty that I can't be there more often.

I'm considering asking him to move into our home, but I'm also wondering whether it would be better for him to have his own apartment nearby. I want to support him without taking away his independence or putting too much strain on my marriage and family.

I feel torn and don't know what arrangement would be best for everyone. Can you help me figure out what I should do?`;
const familyBackground = {
  "answer": null,
  "understanding": "You’re weighing whether your widowed father should move into your home or live in a nearby apartment. You’re worried about him and feel guilty that you can’t be there more often, while wanting to support him, preserve his independence, and protect your marriage and family from too much strain.",
  "next": {
    "need_id": "need:dc:DIR-STATUS-QUO",
    "question": "What is your father currently managing on his own, and what help, if any, does he need regularly?",
    "reason": "Knowing his current day-to-day support needs will help assess which living arrangement could realistically work."
  },
  "acknowledgment": "You’re trying to care for your father while also protecting the independence and well-being of your household.",
  "suggestions": [
    {"label":"He’s managing independently","complete_answer":"My father is managing his daily tasks on his own and doesn’t currently need regular help."},
    {"label":"He needs some routine help","complete_answer":"My father manages most things independently but needs some regular help with daily tasks."},
    {"label":"He needs substantial support","complete_answer":"My father needs substantial, ongoing help with daily tasks and can’t manage safely on his own."}
  ],
  "intake_protection": null,
  "need_opinions": [],
  "volunteered_evidence": [
    {"need_id":"need:dc:DIR-STATUS-QUO","role_code":"status_quo","kind":"reality_fact","source_quote":"I'm 38 and live in Minneapolis with my husband and our two children.","certainty":"explicit"},
    {"need_id":"need:dc:DIR-STATUS-QUO","role_code":"status_quo","kind":"reality_fact","source_quote":"My father has been living alone since my mother passed away last year.","certainty":"explicit"},
    {"need_id":"need:dc:DIR-OPT-ON-TABLE","role_code":"option","kind":"reality_fact","source_quote":"I'm considering asking him to move into our home","certainty":"explicit"},
    {"need_id":"need:dc:DIR-OPT-ON-TABLE","role_code":"option","kind":"reality_fact","source_quote":"whether it would be better for him to have his own apartment nearby.","certainty":"explicit"},
    {"need_id":"need:dc:DIR-DEF-OUTCOME","role_code":"desired_outcome","kind":"reality_fact","source_quote":"I want to support him without taking away his independence or putting too much strain on my marriage and family.","certainty":"explicit"}
  ],
  "opening":{"disposition":"usable","evidence_summary":"The user is deciding between having her father live in her home and helping him get a nearby apartment. She is worried about him and feels guilty about limited visits, and wants to support him while preserving his independence and avoiding excessive strain on her family."}
};
const familyTurn = !outcomeReplay ? familyBackground : {
  answer:null,
  understanding:"You’re weighing having your widowed father move into your Minneapolis home against helping him find an apartment nearby. You want to support him while preserving his independence and protecting your marriage and family life. You’re worried about him and feel guilty that you can’t be there more often.",
  next:{need_id:"need:dc:DIR-DEF-OUTCOME",question:"If either arrangement worked well, what would you most want it to achieve for your father and your household?",reason:"You’ve named important aims, but clarifying what success would look like will help compare the two arrangements in a way that reflects what matters most to both your father and your family."},
  acknowledgment:"You’re trying to care for your father while also making room for your husband and children’s needs.",
  suggestions:[
    {label:"Connection and independence",complete_answer:"I’d want Dad to feel supported and connected while keeping as much independence as possible, and for our household to remain stable."},
    {label:"More day-to-day support",complete_answer:"I’d want Dad to have regular company and practical help, while making sure the arrangement doesn’t put too much strain on my marriage or children."},
    {label:"A sustainable balance",complete_answer:"I’d want us to find a sustainable balance where Dad feels cared for, our family life stays manageable, and we can adjust if the arrangement isn’t working."}
  ],
  intake_protection:null,need_opinions:[],
  volunteered_evidence:familyBackground.volunteered_evidence,
  opening:{disposition:"usable",evidence_summary:"The user is deciding between inviting their widowed father to live with their family or helping him live in a nearby apartment. They want to support him, preserve his independence, and avoid undue strain on their marriage and family."}
};
const retryProbe=process.argv.find(v=>v.startsWith("--retry="))?.split("=")[1];
const contractProbe = process.argv.includes("--conversation-contract");
const firmness = process.argv.find(x=>x.startsWith("--firmness="))?.split("=")[1];
const timelinePrompt = {need_id:"need:dc:DIR-TIMING-WINDOW",question:"When do you need to decide?", reason:"Planning depends on the deadline."};
const timelineReplies = [
  {label:"This week",value:"I need to decide this week."},
  {label:"Next month",value:"I have until the end of next month."},
  {label:"Flexible",value:"There is no fixed deadline."},
];
const roughLimit = "I could probably spare about ten hours each week.";
const limitLead = "That leaves some time available, but the amount is still an estimate.";
const schoolInput = "Should I transfer my daughter to a smaller school or keep her where she is?";
const schoolTurn = {
  opening:{disposition:"usable",evidence_summary:"The parent is considering changing schools."},
  understanding:"You are deciding whether to transfer your daughter to a smaller school.",
  answer:null,intake_protection:null,need_opinions:[],
  acknowledgment:"A smaller class could offer more attention, while staying would preserve familiar routines.",
  next:{need_id:OUTCOME_NEED,question:"What would you most like school to give your daughter this year?",
    reason:"The desired change will guide the comparison."},
  suggestions:[
    {label:"Support",complete_answer:"I want her to get individual help when she struggles."},
    {label:"Friendships",complete_answer:"I want her to build lasting friendships."},
    {label:"Confidence",complete_answer:"I want her to feel confident participating in class."},
  ],
};
// Captured second turn. The opening and the third (now ordinary) turn use
// equivalent fixtures, not a forged pending item from a different session.
const classEstimate=process.argv.includes("--estimate-free");
const finishEstimate=process.argv.includes("--estimate-finish");
const rejectReviewPair=process.argv.includes("--qa16-invalid-pair");
const resumeReview=process.argv.includes("--qa16-continue") || rejectReviewPair;
const extraExit="I would stop if I lost my regular customers.";
const reviewQuestion="What have you learned from previous attempts to save time?";
const reviewChoices=["I have never tried a change.","Shorter visits helped.","Changing my schedule did not help."];
const incompleteReview=process.argv.includes("--qa16-incomplete");
const moreReview=process.argv.includes("--qa16-more");
const estimateProbe=finishEstimate || classEstimate || process.argv.includes("--estimate-path");
const shopInput="I run a small bike repair business. I'm torn between renting space in a shared workshop a couple of days a week and continuing to do mobile repairs. I want to work fewer hours without losing my regular customers. What should I do?";
// User supplied second reply. The initial question and middle choice are
// known, the remaining opening fields are controlled test inputs.
const shopReply={"answer":{"classification":"estimate","changes":[{"kind":"reality_fact","source_quote":"I work about 35 hours a week: around 20 hours on repairs, 10 hours traveling between customers, and 5 hours on admin.","role_code_hint":"v1/dir/DIR-STATUS-QUO/role/status_quo","certainty":"estimated"}]},"understanding":"You run a small bike repair business and are weighing renting space in a shared workshop a couple of days a week against continuing mobile repairs. You want to reduce your hours without losing regular customers. Your current workload is about 35 hours a week, roughly split into 20 hours of repairs, 10 hours of travel, and 5 hours of admin.","next":{"need_id":"need:dc:DIR-OPT-CONSTRAINTS","question":"What weekly rent and minimum commitment are you considering for the shared workshop, and what limit would feel affordable to you?","reason":"The rent and commitment could determine whether trying the workshop is practical and financially manageable."},"acknowledgment":"Travel takes up a substantial share of your estimated workweek, making the mobile-versus-workshop tradeoff especially concrete.","suggestions":[{"label":"Low cost, flexible","complete_answer":"The space costs $80 a week with a one-month minimum, and I could comfortably afford up to $100 a week."},{"label":"Higher cost, longer commitment","complete_answer":"The space costs $200 a week with a six-month minimum, which is more than I can commit to right now."},{"label":"Still comparing","complete_answer":"I haven't chosen a space yet, but I would consider a month-to-month option costing no more than $150 a week."}],"intake_protection":{"kind":"valid_answer","evidence_summary":"You gave an estimated weekly workload and estimated hours for repairs, travel, and admin."},"need_opinions":[],"personal_analysis":null};
const shopOpening={...schoolTurn,opening:{disposition:"usable",evidence_summary:"Choosing a repair business format."},
  understanding:"You want to reduce your working hours while keeping your customers.",
  acknowledgment:"Keeping regular customers matters as much as freeing up time.",
  volunteered_evidence:[
    {need_id:OUTCOME_NEED,role_code:"desired_outcome",kind:"reality_fact",source_quote:"I want to work fewer hours without losing my regular customers.",certainty:"explicit"},
    {need_id:"need:dc:DIR-OPT-ON-TABLE",role_code:"option",kind:"reality_fact",source_quote:"renting space in a shared workshop a couple of days a week",certainty:"explicit"}],
  next:{need_id:"need:dc:DIR-STATUS-QUO",question:"About how many hours a week do you currently work, and roughly how are those hours divided between repairs, travel, and admin?",reason:"Current workload is the baseline."},
  suggestions:[{label:"20 hours",complete_answer:"About 20 hours, including 10 repairing, 8 driving and 2 on admin."},
    {label:"35 hours",complete_answer:shopReply.answer.changes[0].source_quote},
    {label:"50 hours",complete_answer:"About 50 hours, including 35 repairing, 10 driving and 5 on admin."}]};
const stakeQuote="I could lose my regular customers.";
const estimateInput=finishEstimate ? shopInput+" "+stakeQuote+(resumeReview?" "+extraExit:"") : classEstimate ? schoolInput+" "+schoolTurn.suggestions[0].complete_answer : shopInput;
const estimateOpening=finishEstimate ? {...shopOpening,volunteered_evidence:[
  ...shopOpening.volunteered_evidence,...(resumeReview?[{need_id:"need:dc:DIR-EXIT-CRITERIA",role_code:"exit_criterion",kind:"reality_fact",source_quote:extraExit,certainty:"explicit"}]:[]),{need_id:"need:dc:DIR-DEF-STAKES",role_code:"stakes",kind:"reality_fact",source_quote:stakeQuote,certainty:"explicit"}]} : classEstimate ? {...schoolTurn,
  volunteered_evidence:[{...shopOpening.volunteered_evidence[0],source_quote:schoolTurn.suggestions[0].complete_answer}],
  next:{...shopOpening.next,question:"How large is her current class?",reason:"The comparison depends on the current class size."},
  suggestions:[10,20,30].map(n=>({label:String(n),complete_answer:"There are about "+n+" pupils."})),
} : shopOpening;
const estimateText=classEstimate?"I think her class has around 26 children.":shopOpening.suggestions[1].complete_answer;
const estimateReply=classEstimate ? {...shopReply,understanding:"You want her to get individual help and estimate her class has 26 pupils.",
  acknowledgment:"That gives a rough baseline for comparing class sizes.",
  answer:{...shopReply.answer,changes:[{...shopReply.answer.changes[0],source_quote:estimateText}]},
  intake_protection:{kind:"valid_answer",evidence_summary:"The current class size is an estimate."},
  next:timelinePrompt,suggestions:timelineReplies.map(({label,value})=>({label,complete_answer:value})),
} : shopReply;
const rentInput="My lease is coming up for renewal, and I can't decide whether to stay in my current apartment or move closer to downtown Denver. I'm tired of my commute, but moving would be more expensive. What should I do?";
const rentGoal="I'd like to cut my commute at least in half and have more time for a life outside work, without stretching my budget too much.";
const rentLimit="I mean my housing costs. I can spend up to $2,350 a month, including utilities and parking.";
const rentOpening={...schoolTurn,opening:{disposition:"usable",evidence_summary:"You are deciding whether to renew or move."},
  understanding:"You are weighing a shorter commute against moving costs.",
  acknowledgment:"A shorter commute could give you time back but raise housing costs.",
  next:{...schoolTurn.next,question:"What specific result would make this choice feel worthwhile to you—for example, a meaningfully shorter commute, keeping housing costs below a limit, or a balance of both?"},
  suggestions:[{label:"Time",complete_answer:"I want to save time."},{label:"Cost",complete_answer:"I want to keep costs down."},{label:"Both",complete_answer:"I want to balance time and cost."}]};
const rentSecond={"answer":{"classification":"partial_answer","changes":[{"kind":"reality_fact","source_quote":"cut my commute at least in half and have more time for a life outside work","role_code_hint":"v1/dir/DIR-DEF-OUTCOME/role/desired_outcome","certainty":"explicit"},{"kind":"constraint","source_quote":"without stretching my budget too much","role_code_hint":"v1/dir/DIR-OPT-CONSTRAINTS/role/hard_constraint","certainty":"explicit","constraint_category":"financial","rigidity":"soft"}]},"understanding":"You are deciding whether to renew your current apartment lease or move closer to downtown Denver. You want to at least halve your commute and gain more time outside work, while keeping the added cost manageable; the budget limit is not yet quantified.","next":{"need_id":"need:dc:DIR-OPT-CONSTRAINTS","question":"What is the most you would be comfortable paying in additional monthly housing costs to cut your commute by at least half?","reason":"Your budget concern is clear, but a monthly limit would help distinguish affordable options from ones that would stretch your budget too much."},"acknowledgment":"You’ve set a concrete commute goal while also protecting time for life outside work.","suggestions":[{"label":"No increase","complete_answer":"I would not be comfortable paying more per month than I do now."},{"label":"Up to $200 more","complete_answer":"I would be comfortable paying up to $200 more per month."},{"label":"Up to $500 more","complete_answer":"I would be comfortable paying up to $500 more per month."}],"intake_protection":{"kind":"valid_answer","evidence_summary":"You stated a desired commute reduction, more time outside work, and a soft financial limit."},"need_opinions":[]};
const rentThird={...rentSecond,answer:{classification:"clear_answer",changes:[{...rentSecond.answer.changes[1],source_quote:rentLimit,rigidity:"hard"}]},
  understanding:"You’re weighing renewing your current apartment against moving closer to downtown Denver. You want to cut your commute at least in half and gain more time outside work; your housing-cost limit is $2,350 per month including utilities and parking.",
  acknowledgment:"Thanks—that clarifies that the budget concern is about your total monthly housing costs.",
  intake_protection:{kind:"valid_answer",evidence_summary:"You clarified that the budget concern is about housing costs and gave a monthly limit that includes utilities and parking."},
  next:{"need_id":"need:dc:DIR-DEF-PRIORITIES","question":"If your commute goal and $2,350 monthly housing limit pull in opposite directions, how would you prioritize them?","reason":"Knowing which goal takes priority will help compare staying and moving when an option meets one goal better than the other."},
  suggestions:[{"label":"Protect the budget","complete_answer":"I would prioritize staying under $2,350, even if my commute improves by less than half."},{"label":"Protect the commute goal","complete_answer":"I would prioritize cutting my commute in half, while looking only at options within my $2,350 limit."},{"label":"Balance both","complete_answer":"I would look for the best balance within $2,350, even if neither goal is fully met."}]};
const missingPart=process.argv.includes("--topic-omitted");
const declinedPart=process.argv.includes("--topic-declined");
const mixed=missingPart || declinedPart || process.argv.includes("--topic-mixed");
const bundleProbe=mixed || process.argv.includes("--topic-bundle");
const deadline="I must decide before August.";
const unknownDeadline=declinedPart?"I prefer not to share my deadline.":"I don't yet know the deadline.";
const boundaryStatus=declinedPart?"declined":"unknown";
const combined=rentLimit+" "+(mixed?unknownDeadline:deadline);
if(bundleProbe){
  Object.assign(rentSecond.next,{question:"What total housing cost could you afford, and by when must you decide?",related_need_ids:[timelinePrompt.need_id,"need:dc:FAKE"]});
  rentSecond.suggestions=[combined,"I can pay $1800 and have two months.","I can pay $2200 if I decide this week."].map((complete_answer,i)=>({label:String(i+1),complete_answer}));
  if(mixed) Object.assign(rentThird,{boundaries:[
    {role_code:"v1/dir/DIR-TIMING-WINDOW/role/timing_window",source_quote:unknownDeadline,status:boundaryStatus},
    {role_code:"v1/dir/DIR-DEF-PRIORITIES/role/goal_priority",source_quote:"invented",status:"declined"}]});
  if(mixed) Object.assign(rentThird.answer,{classification:"partial_answer"});
  else Object.assign(rentThird.answer,{changes:[...rentThird.answer.changes,
    {kind:"reality_fact",source_quote:deadline,role_code_hint:"v1/dir/DIR-TIMING-WINDOW/role/timing_window",certainty:"explicit"}]});
}
const rentProbe=bundleProbe || process.argv.includes("--qa12-rent");
const fixConflict=process.argv.includes("--qa12-fix-conflict");
const conflictProbe=fixConflict || process.argv.includes("--qa12-conflict");
const conflictingGoal="Her confidence is my only concern. I'm no longer sure how that fits my earlier answer.";
const tentativeGoal="I think my only goal is more individual help";
const conflictInput=schoolInput+" "+tentativeGoal+", but I am not certain.";
const conflictPrompt="Which of those goals should I use for this comparison?";
const conflictChoices=[
  {label:"Help",value:"I want individual help to be the only goal."},
  {label:"Confidence",value:"I want confidence to be the only goal."},
  {label:"Uncertain",value:"I do not know yet which of these matters more."},
];
const crossProbe=process.argv.includes("--qa12-cross");
const term = "The new term starts in September.";
const legacyProbe=process.argv.includes("--qa12-legacy");
const reviewProbe=process.argv.includes("--qa12-review");
const schoolAnswer = schoolTurn.suggestions[0].complete_answer;
const repeatInvalid = process.argv.includes("--qa14");
const vagueDetail=process.argv.includes("--vague-detail");
const pastDetail=vagueDetail || process.argv.includes("--past-detail");
const pastInput=vagueDetail?"It depends on the circumstances.":"I explored both options, but the results were mixed.";
const pastQuestion="What did you try and how did each option work out?";
const pastChoices=["I tested both and saved time with one.","I tried each briefly without any clear benefit.","I only researched them, and have not tried either."];
const validationQuote="I have two days to run a small trial.";
const reversalQuote="After the trial I can return to the old schedule.";
const budgetHold=process.argv.includes("--budget-hold");
const earlyStop=process.argv.includes("--early-stop");
const editProbe=process.argv.find(v=>v.startsWith("--edit="))?.slice(7);
// Public input supplied by the user. Only the input is historical; model output below is synthetic.
const careInput="He lives alone, I see him about once a week, and he currently manages most day-to-day tasks without regular help.He lives alone and manages most day-to-day tasks without regular help. I call him several times a week and visit him about once a month.";
const careAspect="How often do you see him in person, apart from phone calls?";
const careReplies=[
  {label:"Weekly",complete_answer:"I visit him in person about once a week."},
  {label:"Monthly",complete_answer:"I visit him in person about once a month."},
  {label:"Varies",complete_answer:"My visits vary and I can't give a regular frequency."},
];
const editedStatement=schoolAnswer+" I want group work first. "+schoolAnswer;
const editedAspect="Which should take priority when individual and group activities compete for time?";
const editedChoices=[
  {label:"Individual",complete_answer:"I want individual help to come first."},
  {label:"Group",complete_answer:"I want group activities to come first."},
  {label:"Depends",complete_answer:"I want individual help only when group work is not enough."},
];
const schoolFollowup = {
  understanding:"You want timely individual support when your daughter struggles.",
  answer:{classification:"clear_answer",changes:[{kind:"reality_fact",source_quote:schoolAnswer,
    role_code_hint:"v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",certainty:"explicit"}]},
  intake_protection:{kind:"valid_answer",evidence_summary:schoolAnswer},need_opinions:[],
  acknowledgment:"What matters here is whether someone can notice a difficulty and step in quickly, whatever the class size.",
  next:{need_id:"need:dc:DIR-OPT-ON-TABLE",question:"Which enrollment options are actually open to you?",
    reason:"A comparison depends on whether both schools have a place for her."},
  suggestions:[
    {label:"Both",complete_answer:"She has a place at either school."},
    {label:"Waitlist",complete_answer:"She can stay, but the smaller school has a waitlist."},
    {label:"Transfer only",complete_answer:"Only the smaller school can guarantee her a place."},
  ],
};
const postWrite = process.argv.find(v=>v.startsWith("--post-write="))?.split("=")[1];
const staleFollowupForTiming = {
    next:{need_id:"need:dc:DIR-TIMING-WINDOW",question:"When is enrollment due?",reason:"The deadline affects the choice."},
    suggestions:[
      {label:"Soon",complete_answer:"We have to register this week."},
      {label:"Later",complete_answer:"We have until next term."},
      {label:"Flexible",complete_answer:"Both accept enrollment at any time."},
    ],
  };
const refinementProbe=process.argv.find(v=>v.startsWith("--refinement="))?.slice(13);
// Exact public response from the failed turn. Prior history and the next response are synthetic.
const capturedRefinement = {"answer":{"classification":"partial_answer","changes":[{"kind":"reality_fact","source_quote":"We have a spare room, but I use it as my home office.","role_code_hint":"v1/dir/DIR-OPT-CONSTRAINTS/role/hard_constraint","certainty":"explicit"},{"kind":"reality_fact","source_quote":"My husband is supportive but concerned about privacy and our family routines.","role_code_hint":"v1/dir/DIR-OPT-CONSTRAINTS/role/hard_constraint","certainty":"explicit"},{"kind":"constraint","source_quote":"I can't provide daily hands-on care.","role_code_hint":"v1/dir/DIR-OPT-CONSTRAINTS/role/hard_constraint","certainty":"explicit","constraint_category":"responsibility","rigidity":"hard"},{"kind":"constraint","source_quote":"We could contribute up to $350 a month toward my father's living expenses without using our emergency savings.","role_code_hint":"v1/dir/DIR-OPT-CONSTRAINTS/role/hard_constraint","certainty":"explicit","constraint_category":"financial","rigidity":"hard"}]},"understanding":"You are weighing having your father move into your home against helping him live nearby, with his independence ranked first and your household's space and relationships also important. He lives alone, manages most daily tasks without regular help, and you call several times a week and visit about once a month. Your spare room is your home office, your husband supports helping your father but is concerned about privacy and family routines, you cannot provide daily hands-on care, and you could contribute up to $350 a month without using emergency savings. The clearest remaining detail is which practical limit most shapes the choice.","next":{"need_id":"need:dc:DIR-OPT-CONSTRAINTS","question":"Of the limits you mentioned, which one most determines what arrangement is workable for your household?","reason":"You identified limits involving caregiving, finances, space, and family privacy; knowing which is most decisive will help compare the arrangements."},"acknowledgment":"You have defined a meaningful care boundary and a monthly financial ceiling while also considering the privacy and routines of your household.","suggestions":[{"label":"Caregiving is the deciding limit","complete_answer":"The biggest limit is that I can't provide daily hands-on care."},{"label":"The budget is the deciding limit","complete_answer":"The biggest limit is our budget: we could contribute up to $350 a month without using our emergency savings."},{"label":"Household space and privacy are the deciding limits","complete_answer":"The biggest limit is protecting our household's space and privacy: the spare room is my home office, and my husband is concerned about privacy and family routines."}],"intake_protection":{"kind":"valid_answer","evidence_summary":"The user provided specific space, household, caregiving, and financial limits relevant to which living arrangement is workable."},"need_opinions":[]};
const r6Repair=refinementProbe==="repair-note";
const r6=r6Repair || refinementProbe==="r6";
const careProbe=refinementProbe==="care"||r6;
const r6First="我需要在搬回西雅图照护母亲与留下工作之间做选择。我想既能保障母亲持续获得照护，也能维持工作和经济稳定。";
const r6Input="还是要看情况吧，我想尽量把事情安排好一些。";
// Reported public fields verbatim. Opening and unreported supporting fields are substitutes.
const r6Output={
  answer:{classification:"vague_answer",changes:[],unresolved_aspects:["你说‘要看情况’，但还不清楚哪些情况会让照护可靠性或工作与经济稳定成为更优先的考虑。"]},
  acknowledgment:"你既想照顾好母亲，也希望守住工作和经济稳定，不愿在不了解实际情况时简单地排定先后，这很可以理解。",
  understanding:"你希望在母亲得到持续照护的同时，维持自己的工作和经济稳定。",
  next:{need_id:"need:dc:DIR-DEF-PRIORITIES",question:"你说“要看情况”时，最关键的判断条件是什么？",reason:"了解哪些条件会改变两项目标的优先顺序，才能判断遇到取舍时你会如何权衡。"},
  suggestions:[
    {label:"照护需求",complete_answer:"如果母亲的照护需求无法通过可靠的长期照护安排满足，我会优先保障她得到持续照护；如果能满足，就尽量保住工作并维持经济稳定。"},
    {label:"工作与经济底线",complete_answer:"只要母亲能得到可靠、持续的照护，我会优先保住工作并维持经济稳定；如果照护安排不可靠，我会重新考虑搬回西雅图。"},
    {label:"两项底线",complete_answer:"我会先看两项底线是否都能达到：母亲得到可靠、持续的照护，我也能维持工作与经济稳定；若无法同时达到，我会根据哪项风险更严重来决定。"}],
  intake_protection:{kind:"valid_uncertain",evidence_summary:"仍需说明具体条件。"},
  need_opinions:[{need_id:"need:dc:DIR-DEF-PRIORITIES",status:"insufficient_evidence",rationale:"优先级尚未明确。"}],
  dilemma:{state:"clear",question:"是否搬回西雅图照护母亲？",source_quote:"还是要看情况吧"}
};
const probeOpening=careProbe?{...familyBackground,next:{need_id:capturedRefinement.next.need_id,
  question:"What practical limit would most shape which arrangement is workable for your household—for example, space, caregiving time, or cost?",
  reason:"Compare the practical constraints."},suggestions:["Space","Caregiving time","Cost"].map(label=>({label,complete_answer:label+" would matter most."}))}:schoolTurn;
const probePartial=careProbe?capturedRefinement:{...schoolFollowup,
  answer:{...schoolFollowup.answer,classification:"partial_answer"},
  next:{need_id:schoolTurn.next.need_id,question:"Which type of individual support would help her most?",
    reason:"The type of support matters for comparing available classrooms."},
  suggestions:["Reading","Math","Writing"].map(label=>({label,complete_answer:label+" support would help most."}))};
const probeChoice=probePartial.suggestions[0].complete_answer;
const ranking="I would rank them: 1) my father's independence, 2) protecting my household's space and relationships, 3) his access to day-to-day support.";
const familyPriorities={...familyBackground,
  next:{need_id:"need:dc:DIR-DEF-PRIORITIES",question:"How would you rank the three aims if they conflict?",reason:"Their order changes the trade-off."},
  suggestions:[ranking,"My household comes first, then independence, then support.","Support first, then independence, then household space."].map((complete_answer,i)=>({complete_answer,label:String(i+1)}))};
const priorLimitQuestion={...schoolFollowup,next:probeOpening.next,suggestions:probeOpening.suggestions,
  understanding:ranking,acknowledgment:"His independence comes first for you.",
  answer:{classification:"clear_answer",changes:[{kind:"reality_fact",source_quote:ranking,
    role_code_hint:"v1/dir/DIR-DEF-PRIORITIES/role/goal_priority",certainty:"explicit"}]},
  intake_protection:{kind:"valid_answer",evidence_summary:ranking}};
const probeNext={...schoolFollowup,...staleFollowupForTiming,
  next:timelinePrompt,suggestions:timelineReplies,
  answer:{classification:"clear_answer",changes:[{kind:"reality_fact",source_quote:probeChoice,
    role_code_hint:probePartial.answer.changes[0].role_code_hint,certainty:"explicit"}]},
  intake_protection:{kind:"valid_answer",evidence_summary:probeChoice},
  acknowledgment:"That makes your main consideration clearer.",understanding:probeChoice};
const staleFollowup = postWrite === "prefer-primary" ? {
  ...schoolFollowup,
  alternative: staleFollowupForTiming,
} : {
  ...schoolFollowup, next:schoolTurn.next, suggestions:schoolTurn.suggestions,
  ...(postWrite === "absent" || postWrite === "correct" ? {} : {alternative:{
    next:postWrite==="outside" ? {...schoolFollowup.next,need_id:"need:dc:DIR-PAST-ATTEMPTS"} : schoolFollowup.next,
    suggestions:postWrite==="invalid" ? schoolFollowup.suggestions.slice(1) : schoolFollowup.suggestions,
  }}),
};
const edited = process.argv.includes("--max-edited");
const replayQuality = edited || process.argv.includes("--max-quality");
const replayMax = process.argv.includes("--max-replay");

async function runPreviewInterviewSmoke() {
  const capture = emptyCapture();
  const clean = installChatFetchProbe(capture,{asyncSse: replayMax});
  const held = createE2CReleaseGate();
  const drains:Promise<unknown[]>[]=[];
  const events = Array.from({length:repeatInvalid ? 4 : rentProbe || editProbe ? 3 : 2},()=>createE2CTurnEvidence());
  const waits:string[][] = events.map(()=>[]);
  let pfaCalls=0;
  const triggered=createE2CReleaseGate();
  const stillUnclear=process.argv.includes("--still-unclear");
  const lateClear=stillUnclear || process.argv.includes("--late-clear");
  const delayedGoal=process.argv.includes("--delayed-goal");
  const skipGoal=process.argv.includes("--skip-goal");
  const readingRetry=process.argv.includes("--reading-retry");
  const changedGap=process.argv.includes("--changed-gap");
  const replaceDecision=changedGap || process.argv.includes("--replace-decision");
  const newTarget="whether to share housing or live alone";
  const switchQuestion="Should I change our focus to "+newTarget+"?";
  const switchOptions=["Yes, replace the earlier decision with that choice.","No, keep the initial decision.","I want to revise that description."];
  const uncertainStart="I need to make a decision about housing, but I'm stuck.";
  const identify="Which housing decision do you need to make?";
  const questionAnswers=["Should I move closer to work or stay in my current apartment?",
    "Should I renew my lease now or wait?","Should I share a home or live on my own?"];
  const reading={pattern:E2C_PFA_PLAIN,tension:"You may feel torn between control and flexibility.",
    timing:"Treat timing as a hypothesis rather than a forecast.",checks:"Verify the tradeoffs against actual commitments."};
  const route = globalThis.fetch;
  const requests: string[] = [];
  const repairs: string[] = [];
  const host="www.easternos.com";
  const origin="https://"+host;
  const storage=new Map<string,string>();
  Object.assign(process.env,{VERCEL_ENV:"preview",VERCEL_URL:"generated-deployment.vercel.app"});
  await import("fake-indexeddb/auto");
  const fault=process.argv.find(x=>x.startsWith("--quota="))?.split("=")[1];
  let retries=0, failures=0;
  const quota=()=>new DOMException("offline storage full","QuotaExceededError");
  const storageDescriptor=Object.getOwnPropertyDescriptor(globalThis,"localStorage");
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
    getItem:(k:string)=>storage.get(k),setItem:(k:string,v:string)=>{
      if(fault==="marker") { failures++; throw quota(); }
      storage.set(k,v);
    }}});
  const {previewReviewAction,recoverCheckpoint}=await import("../lib/poju/session-authority/preview-checkpoint");
  const {POST:init}=await import("../app/api/poju/session/route");
  let dropped=0;
  let duringEdit:(()=>Promise<void>)|undefined;
  let retryGate:E2CReleaseGate|undefined;


  let auth="offline-user";
  const baseAuth=require.resolve("../lib/auth/supabase-server");
  const baseKV=require.resolve("../lib/kv/client");
  require(baseAuth);require(baseKV);
  const oldAuth=require.cache[baseAuth]!.exports, oldKV=require.cache[baseKV]!.exports;
  require.cache[baseAuth]!.exports={getServerUser:async()=>auth?{id:auth}:null};
  require.cache[baseKV]!.exports={...oldKV,durableKv:()=>({})};
  const { projectDecisionUnderstandingBox } = await import("../lib/poju/decision-intake/ui-projection");
  process.env.OPENROUTER_API_KEY = "local-transport-only";
  let correctionId = "";
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("/api/poju/chat")) {
      const opts={...init,headers:{...init?.headers,origin}};
      const data=JSON.parse(String(init?.body));
      if (!data.preview_op || data.preview_op==="retry") {
        const response=await route(new URL(String(url),origin).href,opts);
        if (!legacyProbe || requests.length!==1) return response;
        // Fixture for a previous release: issue its exact unversioned format
        // with the isolated test signing key before the first browser CAS.
        const text=await response.text();
        const token=/"preview_ticket":"([^"]+)"/.exec(text)?.[1];
        assert.ok(token);
        const {gunzipSync,gzipSync}=await import("node:zlib");
        const {signAuthorityDomain}=await import("../lib/poju/decision-authority/server/signing");
        const signed=JSON.parse(gunzipSync(Buffer.from(token.split(".")[1],"base64url")).toString());
        assert.equal(signed.dialogue,2);
        delete signed.dialogue;
        const bytes=gzipSync(JSON.stringify(signed)).toString("base64url");
        const prior=signAuthorityDomain("poju-interview-preview-v1",bytes)+"."+bytes;
        return new Response(text.replace(token,prior),{headers:response.headers});
      }
      const send=()=>postChat(new Request(new URL(String(url),origin),opts));
      if(data.preview_op==="commit" && data.expected_revision===3 && failures<2 &&
         (fault==="before-cas" || fault==="lost-receipt")) {
        if(fault==="lost-receipt") assert.equal((await send()).status,200);
        failures++;
        throw new Error("offline_disconnect");
      }
      if(data.preview_op==="commit" && !dropped) {
        auth="other";
        assert.equal((await send()).status,403);
        auth="offline-user";
        const tamper={...data,preview_ticket:data.preview_ticket+"x"};
        assert.equal((await postChat(new Request(new URL(String(url),origin),
          {...opts,body:JSON.stringify(tamper)}))).status,403);
        const applied=await send();
        assert.equal(applied.status,200);
        dropped++;
        throw new Error("offline_lost_response");
      }
      return send();
    }
    assert.equal(String(url), "https://openrouter.ai/api/v1/responses");
    if (duringEdit) { const verify=duringEdit; duringEdit=undefined; await verify(); }
    const b = JSON.parse(String(init?.body));
    assert.equal(b.stream,true);
    if (replayMax && b.model === "openai/gpt-6-luna-pro") {
      assert.equal(b.reasoning.effort,"high");
      const user=JSON.parse(b.input.find((m:{role:string})=>m.role==="user").content);
      assert.deepEqual(b.provider.only,["azure","openai"]);
      assert.equal(b.provider.allow_fallbacks,false);
      assert.ok(user.dilemma?.grounding && user.dilemma?.question);
      assert.ok(Number.isFinite(Date.parse(user.dilemma.consultation_at)));
      assert.equal(user.dilemma.version,replaceDecision ? 1+pfaCalls : 1);
      if (readingRetry && pfaCalls) {
        assert.ok(!JSON.stringify(user.turn).includes(rentSecond.answer.changes[0].source_quote));
        assert.deepEqual(user.dilemma.statements,[]);
      }
      if(replaceDecision && pfaCalls) {
        assert.equal(user.dilemma.question,newTarget);
        assert.deepEqual(user.dilemma.statements,["I want to replace that question with "+newTarget+"."]);
        assert.ok(!JSON.stringify(user.turn).includes(rentInput));
      }
      assert.ok(user.dilemma.annual_cycle?.ganzhi);
      const cycle=user.personal_profile.structured.consultation_year;
      assert.deepEqual(cycle,user.dilemma.annual_cycle);
      const cite="structured.consultation_year.stem";
      const yearTerms=user.personal_profile.allowed_term_manifest.filter((term:{source_fields:string[]})=>term.source_fields.includes(cite));
      assert.equal(yearTerms.length,1);
      const base=pfaAvailableFromUser(user);
      const chapter_basis=Object.fromEntries(Object.keys(reading).map(key=>[key,[{type:"text",text:key+" "},...base.basis_segments as unknown[]]]));
      chapter_basis.timing.push({type:"term",term_id:yearTerms[0].term_id,source_fields:[cite]});
      base.source_fields=[...new Set([...(base.source_fields as string[]),cite])];
      console.log("CONSULTATION",cycle.ganzhi,yearTerms[0].term_id,cite);
      triggered.release();
      if (++pfaCalls===1) await held.promise;
      const response={id:"gen-pfa-"+pfaCalls,status:"completed",model:b.model,provider:"Azure",
        output:[{type:"message",role:"assistant",content:[{type:"output_text",text:JSON.stringify({...base,chapter_basis,reading:readingRetry && pfaCalls===1 ? {...reading,timing:""} : reading})}]}]};
      return new Response("data: "+JSON.stringify({type:"response.completed",response})+
        "\n\ndata: [DONE]\n\n",{headers:{"Content-Type":"text/event-stream"}});
    }
    assert.equal(b.model, "openai/gpt-6-luna");
    assert.equal(b.reasoning.effort, "medium");
    assert.equal(b.max_output_tokens, 20_000);
    assert.deepEqual(b.provider.only, ["azure", "openai"]);
    assert.equal(b.provider.allow_fallbacks, false);
    assert.equal(b.store, false);
    const req = JSON.parse(b.input.find((m: { role: string }) => m.role === "user").content);
    if (earlyStop && JSON.stringify(b).includes("Your proposed stop lacked")) {
      assert.equal(requests.length,7);
      assert.ok(req.accepted_answer.changes.length);
      const need_id="need:dc:DIR-EXIT-CRITERIA";
      console.log("PREMATURE_REVIEW",req.allowed_need_ids);
      assert.ok(req.allowed_need_ids.includes(need_id));
      repairs.push("review");
      return new Response("data: "+JSON.stringify({type:"response.completed",response:{
        id:"gen-continue",status:"completed",model:b.model,provider:"Azure",
        output:[{type:"message",role:"assistant",content:[{type:"output_text",text:JSON.stringify({
          next:{need_id,question:"When would you call off the trial?",reason:"A stopping condition is still needed."},
          suggestions:["If hours increase.","If costs double.","If I lose customers."].map((complete_answer,i)=>({complete_answer,label:String(i+1)})),
        })}]}]}})+"\n\ndata: [DONE]\n\n",{headers:{"Content-Type":"text/event-stream"}});
    }
    if (incompleteReview && JSON.stringify(b).includes("Your proposed stop lacked")) {
      repairs.push("review");
      if (resumeReview) {
        assert.ok(req.allowed_need_ids.includes("need:dc:DIR-PAST-ATTEMPTS"));
        assert.ok(req.accepted_answer.changes.length);
      }
      return new Response("data: "+JSON.stringify({type:"response.completed",response:{
        id:"gen-review-refused",status:"completed",model:b.model,provider:"Azure",
        output:[{type:"message",role:"assistant",content:[{type:"output_text",text:resumeReview?JSON.stringify({
          next:{need_id:rejectReviewPair?"need:dc:DIR-DEF-OUTCOME":"need:dc:DIR-PAST-ATTEMPTS",question:reviewQuestion,reason:"Prior experience could change the choice."},
          suggestions:reviewChoices.map((complete_answer,i)=>({complete_answer,label:String(i+1)})),
        }):"null"}]}]}})+
        "\n\ndata: [DONE]\n\n",{headers:{"Content-Type":"text/event-stream"}});
    }
    if (fixConflict && Array.isArray(req.statements)) {
      assert.equal(requests.length,2);
      assert.ok(req.statements.includes(tentativeGoal));
      assert.ok(req.statements.includes("Her confidence is my only concern."));
      repairs.push("conflict");
      const value={question:conflictPrompt,suggestions:conflictChoices};
      return new Response("data: "+JSON.stringify({type:"response.completed",response:{
        id:"gen-repair-conflict",status:"completed",model:b.model,provider:"Azure",
        output:[{type:"message",role:"assistant",content:[{type:"output_text",text:JSON.stringify(value)}]}]}})+
        "\n\ndata: [DONE]\n\n",{headers:{"Content-Type":"text/event-stream"}});
    }
    const statement = req.current_message.text;
    if (req.allowed_need_ids || JSON.stringify(b).includes("Validation: invalid_json")) {
      const repairMode=req.allowed_need_ids?"question":"root";
      repairs.push(repairMode);
      console.log("CORRECTION",repairMode,requests.length);
      const valid={next:schoolFollowup.next,suggestions:schoolFollowup.suggestions};
      if (skipGoal) assert.ok(req.allowed_need_ids.includes(rentOpening.next.need_id));
      if (changedGap) assert.deepEqual(req.allowed_need_ids,[OUTCOME_NEED]);
      if(stillUnclear) assert.deepEqual(req.allowed_need_ids,["need:dc:DIR-DEF-QUESTION"]);
      const value=r6Repair ? {next:r6Output.next,suggestions:r6Output.suggestions} : stillUnclear ? {next:{need_id:"need:dc:DIR-DEF-QUESTION",question:"Which housing options are you deciding between?",reason:"Clarify the choice."},
        suggestions:questionAnswers.map((complete_answer,i)=>({label:String(i+1),complete_answer}))} : changedGap ? {next:{...rentOpening.next,question:"What would make sharing a home or living alone work well for you?"},
        suggestions:rentOpening.suggestions.map(({label,complete_answer})=>({label,value:complete_answer}))} : delayedGoal ? {next:{...rentOpening.next,question:"Which outcome matters most to you?"},suggestions:rentOpening.suggestions} : skipGoal ? {next:rentOpening.next,suggestions:rentOpening.suggestions} :
        alternateProbe==="repair" ? backup :
        postWrite==="correct" || postWrite==="malformed" ? valid : postWrite==="outside" ?
        {...valid,answer:{classification:"clear_answer",changes:[]}} :
        postWrite==="invalid"?{next:schoolTurn.next,suggestions:schoolTurn.suggestions}:null;
      return new Response("data: "+JSON.stringify({type:"response.completed",response:{
        id:"gen-repair-"+repairs.length,status:"completed",model:b.model,provider:"Azure",
        output:[{type:"message",role:"assistant",content:[{type:"output_text",text:JSON.stringify(value)}]}]}})+
        "\n\ndata: [DONE]\n\n",{headers:{"Content-Type":"text/event-stream"}});
    }
    const mode = req.special?.mode ?? (req.review_edit ? "review_edit" :
      req.init_only ? "opening" : "ordinary");
    requests.push(mode);
    if(retryGate) await waitWithWatchdog(retryGate.promise,"retry_held");
    console.log("ASTRA outbound", mode, JSON.stringify({model:b.model,
      reasoning:b.reasoning, provider:b.provider, stream:b.stream, store:b.store}));
    const resumed = postWrite==="degrade" && requests.length===3;
    if (resumed) {
      assert.equal(statement,schoolFollowup.suggestions[1].complete_answer);
      assert.ok(!req.last_question?.matches_option);
    }
    if (legacyProbe && requests.length===2) {
      assert.doesNotMatch(JSON.stringify(b),/You own one conversation/);
      console.log("QA12 signed legacy policy restored");
    }
    if (estimateProbe && requests.length<=2) {
      assert.equal(statement,requests.length===1?estimateInput:estimateText);
      if (requests.length===2) {
        assert.equal(Boolean(req.last_question.matches_option),!classEstimate);
        assert.equal(req.last_question.text,estimateOpening.next.question);
        assert.ok(req.inquiry.material_gaps.includes(estimateReply.next.need_id));
      }
    }
    if (!estimateProbe && !crossProbe && !conflictProbe && !rentProbe && !resumed && !refinementProbe && contractProbe && !retryProbe && !editProbe) {
      assert.equal(statement,requests.length === 1 ? schoolInput : requests.length === 2
        ? schoolAnswer : schoolFollowup.suggestions[1].complete_answer);
      if (requests.length > 1) {
        assert.equal(req.last_question?.matches_option,true);
        assert.match(JSON.stringify(b),/alternative/);
      }
      if (requests.length === 3) {
        assert.equal(req.last_question.text,schoolFollowup.next.question);
        assert.deepEqual(req.last_question.need_ids,[schoolFollowup.next.need_id]);
      }
      assert.match(JSON.stringify(b),/complete_answer/);
      assert.match(JSON.stringify(b),/acknowledgment/);
    }
    if (familyReplay && !retryProbe && !editProbe) {
      assert.equal(statement,requests.length === 1 ? familyInput : familyTurn.suggestions[1].complete_answer);
      if (requests.length === 2) {
        assert.equal(req.last_question.matches_option,true);
        assert.equal(req.last_question.text,familyTurn.next.question);
        assert.ok(!req.inquiry.material_gaps.includes(familyTurn.next.need_id));
      }
    }
    const failing = retryProbe && requests.length >= (retryProbe.startsWith("follow")?2:1) &&
      requests.length < (retryProbe.startsWith("follow")?2:1)+(retryProbe.endsWith("reload")?2:1);
    const noisy=editProbe==="noise" || editProbe==="offtopic";
    const output = r6 ? requests.length===1 ? {...familyPriorities,
      dilemma:{state:"clear",question:"是否搬回西雅图照护母亲？",source_quote:r6First},
      opening:{disposition:"usable",evidence_summary:r6First},understanding:r6First,
      acknowledgment:"你在考虑如何兼顾母亲的照护需要与工作。",
      next:{...familyPriorities.next,question:"两者冲突时，你更看重什么？"},
      volunteered_evidence:[{need_id:OUTCOME_NEED,role_code:"desired_outcome",kind:"reality_fact",source_quote:r6First.split("。")[1],certainty:"explicit"}]}
      : r6Repair ? {...r6Output,next:null,suggestions:[]} : structuredClone(r6Output) : crossProbe ? (requests.length===1 ? schoolTurn : {
      ...schoolFollowup,answer:{classification:"partial_answer",
        unresolved_aspects:["The start of term does not establish the deadline to decide."],
        changes:[...schoolFollowup.answer.changes,
        {...schoolFollowup.answer.changes[0],role_code_hint:"v1/dir/DIR-TIMING-WINDOW/role/timing_window",source_quote:term}]},
      next:timelinePrompt,suggestions:timelineReplies,
    }) : conflictProbe ? mode==="opening"
      ? {...schoolTurn,volunteered_evidence:[{kind:"reality_fact",role_code:"desired_outcome",
          need_id:OUTCOME_NEED,source_quote:tentativeGoal,certainty:"estimated"}]}
      : mode==="ordinary" ? {...schoolFollowup,next:null,
          acknowledgment:"You are reconsidering which outcome matters for your daughter.",
          answer:{classification:"contradiction",changes:[{...schoolFollowup.answer.changes[0],
            source_quote:"Her confidence is my only concern."}]},
          suggestions:conflictChoices,clarification:fixConflict?undefined:{aspect:conflictPrompt,suggestions:conflictChoices}}
      : {...e2dDedicatedStub(req,statement),reply:"Individual help matters most to you in this comparison.",
          continuation:timelinePrompt,suggestions:timelineReplies}
      : budgetHold && requests.length>=8 ? {
        acknowledgment:"That helps distinguish a useful trial from a costly one.",
        understanding:"The aim is to protect regular customers while reducing work hours.",
        answer:requests.length===8 ? {classification:"clear_answer",changes:[
          {kind:"reality_fact",certainty:"explicit",role_code_hint:req.last_question.role_codes[0],source_quote:statement}]} :
          {classification:"supplement",changes:[]},
        volunteered_evidence:requests.length===9?[{need_id:"need:dc:DIR-EXIT-CRITERIA",role_code:"exit_criterion",
          kind:"reality_fact",source_quote:statement,certainty:"explicit"}]:requests.length===10?[
          {need_id:"need:dc:DIR-VALIDATION-CAPACITY",role_code:"validation_capacity",kind:"reality_fact",source_quote:validationQuote,certainty:"explicit"},
          {need_id:"need:dc:DIR-OPT-IRREV",role_code:"irreversibility",kind:"reality_fact",source_quote:reversalQuote,certainty:"explicit"},
        ]:[],
        review:{decision:"Compare two work arrangements",reason:"The trial boundaries are clear.",not_material:[]},
        next:null,suggestions:[],intake_protection:{kind:"valid_answer",evidence_summary:statement},need_opinions:[],
      }
      : pastDetail && requests.length===5 ? {
          ...e2dDedicatedStub(req,statement),reply:"You tested both options without a clear benefit.",
          continuation:timelinePrompt,suggestions:timelineReplies}
      : pastDetail && requests.length===4 ? {
        acknowledgment:"The mixed results make the differences worth understanding.",
        understanding:"Past experience may help you compare your options.",
        answer:{classification:"partial_answer",
          changes:[{kind:"reality_fact",source_quote:"I explored both options",certainty:"explicit",
            role_code_hint:"v1/dir/DIR-PAST-ATTEMPTS/role/past_attempt"}],
          unresolved_aspects:["The specific attempts and what happened with each are not yet clear."]},
        next:{need_id:"need:dc:DIR-PAST-ATTEMPTS",question:pastQuestion,reason:"The results could affect the comparison."},
        suggestions:pastChoices.map((complete_answer,i)=>({label:String(i+1),complete_answer})),
        intake_protection:{kind:"valid_answer",evidence_summary:"The user has explored both options."},need_opinions:[],
      }
      : estimateProbe && requests.length>2 ? e3aOpeningOrOrdinaryOutput({
          request:req,statement,opening:{statement:estimateInput,volunteeredOpening:true}})
      : estimateProbe ? structuredClone(requests.length===1 ? estimateOpening : estimateReply) : rentProbe ? structuredClone([rentOpening,rentSecond,rentThird][requests.length-1]) : resumed ? {
      ...schoolFollowup, ...staleFollowupForTiming,
      acknowledgment:"The waitlist affects the timing of a transfer.",
      answer:{classification:"supplement",changes:[]},
      intake_protection:{kind:"valid_answer",evidence_summary:statement},
      volunteered_evidence:[{kind:"reality_fact",role_code:"option",need_id:schoolFollowup.next.need_id,
        source_quote:statement,certainty:"explicit"}],
    } : refinementProbe ? structuredClone((careProbe?[familyPriorities,priorLimitQuestion,probePartial,probeNext]:[probeOpening,probePartial,probeNext])[requests.length-1]) : editProbe && (mode==="pending_control" || (noisy && (requests.length===2 || (repeatInvalid && requests.length===3))))
      ? fixture.syntheticLightSpecialOutput({
        request:req,statement,locale:"en",
        classification:noisy?(editProbe==="noise"?"invalid_input":"off_topic"):"clear_answer",
        protectionKind:noisy?(editProbe==="noise"?"invalid_unusable":"invalid_off_topic"):"valid_answer",
        changes:noisy?[]:[e2dLocatedChange({statement,quote:statement,role:req.last_question.role_codes[0],certainty:"explicit"})],
      }) : retryProbe ? (outcomeReplay ? familyTurn : mode==="opening"?schoolTurn:schoolFollowup) : firmness && statement === roughLimit ? fixture.d1BuildOrdinarySyntheticTurn({
      request:req,statement,locale:"en",classification:"estimate",protectionKind:"valid_uncertain",
      changes:[e2dLocatedChange({statement,quote:statement,role:req.last_question!.role_codes[0],certainty:"estimated"})],
      authorizedNeedIds:req.last_question!.need_ids,authorizedRoleCodes:req.last_question!.role_codes,
    }) : repeatInvalid && noisy && requests.length === 4 ? structuredClone(schoolFollowup)
      : contextProbe ? contextTurn : familyReplay && requests.length === 1 ? familyTurn : contractProbe && requests.length <= 2 ? (requests.length === 1 ? schoolTurn : postWrite ? staleFollowup : schoolFollowup) : replayQuality && requests.length===1 ? max3First
      : replayQuality && requests.length===2 ? max3Second
      : replayQuality || familyReplay || contractProbe ? fixture.d1BuildOrdinarySyntheticTurn({
          request:req,statement,locale:"en",classification:"clear_answer",protectionKind:"valid_answer",
          changes:[e2dLocatedChange({statement,quote:statement,role:req.last_question!.role_codes[0],certainty:"explicit"})],
          authorizedNeedIds:req.last_question!.need_ids,authorizedRoleCodes:req.last_question!.role_codes,
        })
      : replayMax && mode === "opening" ? maxOpening : statement === E3B2A_BOUND_VAGUE_STATEMENT
      ? e3b2aBoundVagueOutput(req, statement)
      : mode === "pending_answer" ? e2dDedicatedStub(req, statement)
      : statement === E3B1_CORRECTION_STATEMENT ? fixture.syntheticLightSpecialOutput({
          request: req, statement, locale: "en", classification: "correction",
          protectionKind: "valid_correction", askMode: "no_ask", next: null,
          correction: {target_fact_id: correctionId, role_code: E3B1_OUTCOME_ROLE},
          changes: [e2dLocatedChange({statement, quote: E3B1_CORRECTION_QUOTE,
            role: E3B1_OUTCOME_ROLE, certainty: "explicit"})],
        })
      : e3aOpeningOrOrdinaryOutput({request:req, statement, opening:{
          statement:fixture.MARCUS_PUBLIC_FIRST, volunteeredOpening:true}});
    if(editProbe && mode==="pending_control") {
      assert.match(JSON.stringify(b),/continuation/);
      Object.assign(output,{continuation:timelinePrompt,suggestions:timelineReplies,
        reply:"Individual help matters most when those activities compete for time."});
    }
    if(editProbe==="care" && requests.length===2) {
      assert.equal(statement,careInput);
      assert.ok(!req.last_question.matches_option);
      Object.assign(output,{
        acknowledgment:"Your calls and visits are two different ways of supporting him.",
        understanding:"You stay in touch by phone, and the frequency of visits remains uncertain.",
        answer:{classification:"partial_answer",changes:[{kind:"reality_fact",certainty:"explicit",
          role_code_hint:req.last_question.role_codes[0],source_quote:"manages most day-to-day tasks without regular help."}],
          unresolved_aspects:[careAspect]},
        clarification:{aspect:careAspect,suggestions:careReplies},
        next:null,suggestions:careReplies,
        intake_protection:{kind:"valid_uncertain",evidence_summary:"Two different visit frequencies were given."}
      });
      delete (output as {reply?:string}).reply;
    } else if(editProbe && !noisy && requests.length===2) {
      assert.equal(statement,editedStatement);
      assert.ok(!req.last_question.matches_option);
      const detail=editProbe!=="missing";
      Object.assign(output,{
        acknowledgment:"The two activities can place different demands on the same class time.",
        understanding:"The balance between individual support and group work remains open.",
        answer:{classification:editProbe==="ambiguous"?"vague_answer":"partial_answer",
          changes:[{...schoolFollowup.answer.changes[0],certainty:editProbe==="ambiguous"?"unclear":"explicit",
            source_quote:editProbe==="ambiguous"?schoolAnswer:"I want individual help every week."},
            ...(editProbe==="mixed"?[{...schoolFollowup.answer.changes[0],source_quote:"I want group work first."}]:[])],
          unresolved_aspects:detail?[editedAspect]:[]},
        intake_protection:{kind:"valid_uncertain",evidence_summary:"The tradeoff needs clarification."},
        ...(detail?{clarification:{aspect:editedAspect,suggestions:editedChoices}}:{}),
        ...(process.argv.includes("--qa12-aspect") ? {next:null,clarification:undefined,
          suggestions:editedChoices,answer:{classification:"vague_answer",changes:[],
            unresolved_aspects:[editedAspect]}} : {}),
      });
    }
    if (firmness && statement===roughLimit) Object.assign(output,{reply:limitLead});
    if (firmness && mode==="pending_answer") {
      assert.match(JSON.stringify(b),/continuation/);
      Object.assign(output, {
        reply:"That distinction matters for your planning.",
        continuation:firmness==="outside" ? {...timelinePrompt,need_id:"need:dc:DIR-PAST-ATTEMPTS"} : timelinePrompt,
        suggestions:timelineReplies,
      });
      assert.equal(req.special.context.unresolved_reason,"estimated_constraint_not_persistable");
      const dedicated = output as {answer:object;intake_protection:object;pending_answer_resolution:object};
      if (firmness==="keep_estimate" || firmness==="still_uncertain") {
        Object.assign(dedicated.answer,{classification:firmness==="keep_estimate"?"estimate":"unknown"});
        Object.assign(dedicated.intake_protection,{kind:firmness==="keep_estimate"?"valid_uncertain":"valid_unknown"});
      }
      Object.assign(dedicated.pending_answer_resolution,{
        resolution:firmness==="mismatch" ? "confirm_constraint" : firmness==="outside" ? "keep_estimate" : firmness,
        evidence_summary:statement,
      });
    }
    if (finishEstimate && requests.length===(resumeReview?7:8)) Object.assign(output,{next:null,suggestions:[]});
    if (!estimateProbe && !conflictProbe && !rentProbe && !resumed && !refinementProbe && !editProbe && !retryProbe && contractProbe && requests.length === 3) {
      const {next,suggestions}=staleFollowupForTiming;
      Object.assign(output,{next,suggestions,reply:"The waitlist makes timing relevant."});
    }
    if (!contextProbe && !familyReplay && !contractProbe && !replayQuality && !replayMax && mode === "opening") {
      const rows = (output as {volunteered_evidence:Record<string,unknown>[]}).volunteered_evidence;
      assert.equal(rows.length,3);
      // The text is real, but the model counted offsets incorrectly.
      rows[0].source_start = 0;
      rows[0].source_end = 2;
      delete rows[1].source_start;
      delete rows[1].source_end;
      rows.push({...rows[0],source_quote:"absent quote 77291"}, {...rows[1],source_quote:"the"});
    }
    if (!contextProbe && !familyReplay && !contractProbe && !replayQuality && !replayMax && mode === "ordinary" && requests.length === 2) {
      const {changes} = (output as {answer:{changes:Record<string,unknown>[]}}).answer;
      assert.equal(changes.length,1);
      changes[0].source_start = 1;
      changes[0].source_end = 2;
      changes.push({...changes[0],source_quote:"absent quote 77291",
        ...(reviewProbe ? {role_code_hint:"v1/dir/DIR-DEF-OUTCOME/role/desired_outcome"} : {})});
      if (reviewProbe) {
        changes.push({...changes[0],role_code_hint:"v1/dir/invalid/role/invalid"});
      }
    }
    if (replayQuality && requests.length>1) {
      assert.equal(req.last_question?.matches_option, edited && requests.length === 3 ? undefined : true);
      if(requests.length===3) {
        // The aspect is a different question from the proposed ordinary ask.
        Object.assign(output,{reply:"You have some flexibility, with a limit on how long it can last.",
          clarification:{
            aspect:"What scenario you mean by the role ending, and how large or long a temporary pay cut you could tolerate.",
            suggestions:[
              {label:"Short gap",complete_answer:"If laid off, I could manage a 10% pay cut for three months."},
              {label:"Longer gap",complete_answer:"If laid off, I could handle 5% less for six months."},
              {label:"Uncertain",complete_answer:"If the company closed, I do not know how much less I could manage."},
            ],
          },
        });
        Object.assign((output as {answer:object}).answer,{
          changes:[e2dLocatedChange({statement,quote:statement,role:req.last_question!.role_codes[0],certainty:"explicit"})],
          unresolved_aspects:["What scenario you mean by the role ending, and how large or long a temporary pay cut you could tolerate."],
        });
      }
    }
    if (vagueDetail && requests.length===4) {
      Object.assign(output,{answer:{classification:"vague_answer",changes:[],unresolved_aspects:["It is unclear which options were tried and when."]},
        intake_protection:{kind:"valid_uncertain",evidence_summary:"Experience is unclear."},
        dilemma:{state:"clear",question:"Which work arrangement should I choose?",source_quote:statement}});
    }
    if (pastDetail && requests.length===3) {
      Object.assign(output,{next:{need_id:"need:dc:DIR-PAST-ATTEMPTS",question:reviewQuestion,reason:"Prior experience matters."},
        suggestions:reviewChoices.map((complete_answer,i)=>({label:String(i+1),complete_answer}))});
    }
    if (earlyStop && requests.length===7) {
      Object.assign(output,{next:null,suggestions:[],review:{decision:"Compare two work arrangements",
        reason:"The terms of the trial seem clear.",not_material:["DIR-PAST-ATTEMPTS"]}});
    } else if ((budgetHold || moreReview) && requests.length===7) {
      assert.ok(req.inquiry.material_gaps.includes("need:dc:DIR-PAST-ATTEMPTS"));
      Object.assign(output,{
        next:{need_id:"need:dc:DIR-PAST-ATTEMPTS",question:"What did you learn from trying either option before?",
          reason:"Prior attempts could change whether a trial would be useful."},
        suggestions:["I have not tried either option.","I tried both and the cost was too high.","I tried one and it saved time."].map((value,i)=>({value,label:String(i+1)})),
      });
    }
    if ((reviewProbe || finishEstimate) && requests.length===(resumeReview?7:8)) {
      assert.ok(JSON.stringify(b).includes("not_material"));
      Object.assign(output,{review:{
        decision:finishEstimate ? "Compare two ways to provide repairs" : "Compare the two job paths",
        reason:"Past experience would not affect the current comparison.",
        not_material: incompleteReview ? [] : ["DIR-PAST-ATTEMPTS"],
      }});
    }
    if ((reviewProbe || earlyStop || budgetHold || pastDetail) && mode==="opening") {
      Object.assign(output,{dilemma:{state:"clear",question:reviewProbe?"Which job should I choose?":
        "Which work arrangement should I choose?",source_quote:statement}});
    }
    if (reviewProbe && requests.length===8) {
      assert.equal(mode,"ordinary");
      Object.assign(output,{next:null,suggestions:[]});
    }
    if (requests.length===2 && (postWrite==="malformed" || postWrite==="degrade")) {
      Object.assign(output,{...schoolFollowup,suggestions:schoolFollowup.suggestions.slice(1)});
    }
    if(replayMax) {
      assert.ok(JSON.stringify(b).includes("Return root dilemma"));
      if(changedGap && requests.length===1) Object.assign(output,{
        volunteered_evidence:[{kind:"reality_fact",role_code:"desired_outcome",source_quote:"I’m looking for less travel.",need_id:OUTCOME_NEED,certainty:"explicit"}],
        next:timelinePrompt,suggestions:timelineReplies.map(({label,value})=>({label,complete_answer:value}))});
      if (replaceDecision && requests.length===2) {
        const suggestions=switchOptions.map((complete_answer,i)=>({label:String(i+1),complete_answer}));
        for(const key of Object.keys(output)) delete (output as Record<string,unknown>)[key];
        Object.assign(output,e2dOpeningOrPlannedOutput({request:req,statement,plan:{kind:"goal_change",statement,quote:newTarget}}),
          {reply:"This changes the choice you want to explore.",next:null,clarification:{aspect:switchQuestion,suggestions},suggestions});
      } else if (replaceDecision && requests.length===3) {
        for(const key of Object.keys(output)) delete (output as Record<string,unknown>)[key];
        Object.assign(output,e2dDedicatedStub(req,statement),{continuation:changedGap?timelinePrompt:rentOpening.next,
          reply:"You want to compare sharing a home with living alone.",suggestions:changedGap?timelineReplies:rentOpening.suggestions});
      }
      if (lateClear) {
        assert.ok(req.inquiry.catalog.some((n:{need_id:string})=>n.need_id.endsWith("DIR-DEF-QUESTION")));
        if (requests.length===1) Object.assign(output,{
          understanding:"You feel stuck on a housing choice.",acknowledgment:"It can be hard to find a starting point.",
          opening:{disposition:"usable",evidence_summary:"An open housing decision."},volunteered_evidence:[],
          next:{need_id:"need:dc:DIR-DEF-QUESTION",question:identify,reason:"Identify the decision before discussing goals."},
          suggestions:questionAnswers.map((complete_answer,i)=>({complete_answer,label:String(i+1)}))});
        else Object.assign(output,{understanding:"You are comparing a move with staying.",
          acknowledgment:"The choice is whether to move or stay.",
          answer:{classification:"clear_answer",changes:[{kind:"reality_fact",certainty:"explicit",
            source_quote:statement,role_code_hint:"v1/dir/DIR-DEF-QUESTION/role/decision_question"}]},
          next:rentOpening.next,suggestions:rentOpening.suggestions});
      }
      if((delayedGoal || stillUnclear) && requests.length===2) Object.assign(output,{
        acknowledgment:"The deadline is important to your planning.",
        understanding:"You have a deadline but the desired result is still open.",
        answer:{classification:"supplement",changes:[]},
        volunteered_evidence:[{need_id:timelinePrompt.need_id,role_code:"timing_window",kind:"reality_fact",certainty:"explicit",source_quote:statement}],
        next:rentSecond.next,suggestions:rentSecond.suggestions,
        intake_protection:{kind:"valid_answer",evidence_summary:statement}});
      if(skipGoal && requests.length===1) Object.assign(output,{
        next:timelinePrompt,suggestions:timelineReplies.map(({label,value})=>({label,complete_answer:value})),
      });
      const start=stillUnclear?3:lateClear?2:1;
      Object.assign(output,{dilemma:requests.length===start?
        {state:"clear",question:rentProbe?"Which housing arrangement works better?":"Which alternative fits?",source_quote:statement}:
        {state:requests.length<start?"unclear":"same",question:null,source_quote:null}});
      Object.assign(output,{personal_analysis:requests.length===2 && !editProbe ?
        {source_quote:statement,angle:"New trade-off between protected personal time and financial flexibility"} : null});
    }
    if (repeatInvalid && noisy && requests.length > 1) {
      if (requests.length === 4) {
        assert.equal(req.last_question?.matches_option,true);
        assert.equal(statement,schoolAnswer);
      } else {
        Object.assign(output,{next:null,suggestions:requests.length===2 ? [] : [{label:"ignore",value:"invalid"}],
          personal_analysis:{source_quote:statement,angle:"This proposal must not trigger an analysis"}});
      }
    }
    if (retryProbe==="unclear-button" && !failing) Object.assign(output,{
      understanding:"You are unsure which housing question to address.",acknowledgment:"We can narrow this down together.",
      opening:{disposition:"usable",evidence_summary:"An open housing decision."},volunteered_evidence:[],
      dilemma:{state:"unclear",question:null,source_quote:null},
      next:{need_id:"need:dc:DIR-DEF-QUESTION",question:identify,reason:"Identify the decision first."},
      suggestions:questionAnswers.map((complete_answer,i)=>({complete_answer,label:String(i+1)}))});
    const response = { id:"gen-local-" + requests.length, status:"completed",
      model:b.model, provider:"Azure", usage:{input_tokens:10,output_tokens:3,total_tokens:13},
      output:[{type:"message",role:"assistant",content:[
        {type:"output_text",text:failing ? outcomeReplay ? JSON.stringify({
          ...familyTurn, acknowledgment:undefined, reply:familyTurn.acknowledgment,
          suggestions:familyTurn.suggestions.map(({label,complete_answer})=>({label,value:complete_answer})),
        }) : "{" :JSON.stringify(output)}]}]};
    const signals = replayMax && requests.length===2 ?
      [{type:"response.reasoning_summary_text.delta",delta:"PRIVATE_TEST_VALUE"},
       {type:"response.reasoning_summary_text.delta",delta:"PRIVATE_TEST_VALUE"},
       {type:"response.output_text.delta",delta:response.output[0].content[0].text}]
       .map(row=>"data: "+JSON.stringify(row)+"\n\n").join("") : "";
    return new Response(signals+"data: " + JSON.stringify({type:"response.completed",response}) +
      "\n\ndata: [DONE]\n\n", {headers:{"Content-Type":"text/event-stream"}});
  };
  try {
    await runWithSessionAuthorityStore(createMemorySessionAuthorityStore(),async()=>{
      await fixture.setDi21DateClock(fixture.DI21_SYNTH_NOW);
      const {previewScope}=await import("../lib/poju/session-authority/preview-scope");
      const site=new Request(origin,{headers:{origin}});
      assert.equal(await previewScope(site),undefined);
      process.env.VERCEL_ENV="production";
      assert.equal(await previewScope(new Request(origin)),undefined);
      const other="https://generated-deployment.vercel.app";
      assert.equal(await previewScope(new Request(origin,{headers:{origin:other}})),undefined);
      assert.equal(await previewScope(new Request(other,{headers:{origin:other}})),undefined);
      auth="";
      assert.equal(await previewScope(site),undefined);
      auth="offline-user";
      assert.ok(await previewScope(site));
      const {websiteInterview}=await import("../lib/poju/session-authority/local-interview");
      const legacy=await initializeAuthoritativeSession({original_question:"existing",device_id:"legacy"});
      assert.equal(await websiteInterview(site,{session:legacy.session_snapshot},true),undefined);
      assert.equal((await requireAuthoritativeSession(legacy.session_id)).revision,legacy.revision);
      const res=await init(new Request(origin+"/api/poju/session",{method:"POST",headers:{origin},
        body:JSON.stringify({action:"init",original_question:r6?r6First:lateClear ? uncertainStart : estimateProbe ? estimateInput : conflictProbe ? conflictInput : rentProbe ? rentInput : careProbe ? familyInput : contextProbe ? contextInput : familyReplay ? familyInput : contractProbe ? schoolInput : fixture.MARCUS_PUBLIC_FIRST,device_id:"offline",
          selected_stored_profile_id:replayMax?E2C_MARCUS_PROFILE_ID:undefined})}));
      assert.equal(res.status,200);
      let session:POJUSessionState=(await res.json()).session;
      const probe=(rev:number)=>postChat(new Request(origin+"/api/poju/chat?stream=1",{
        method:"POST", headers:{origin},body:JSON.stringify({session:{...session,unlock_status:"unlocked"},
          expected_revision:rev,client_turn_id:"bad",user_message:"probe"})}));
      assert.equal((await probe(0)).status,403);
      const {ensurePivotUnlockStamp}=await import("../lib/poju/session-authority/lifecycle");
      assert.ok((await ensurePivotUnlockStamp(session.session_id)).ok);
      auth="";
      assert.equal((await probe(1)).status,403);
      auth="offline-user";
      const foreign=await postChat(new Request(origin+"/api/poju/chat?stream=1",{
        method:"POST",headers:{origin:other},body:JSON.stringify({session,expected_revision:1})}));
      assert.equal(foreign.status,403);
      assert.equal(requests.length,0);
      console.log("Development scope: custom host, authentication, origin, Pass, legacy isolation OK");
      const conflict=await probe(0);
      assert.equal(conflict.status,409);
      assert.equal((await conflict.json()).code,"session_revision_conflict");
      let revision=1;
      session={...session,session_revision:revision,unlock_status:"unlocked"};

      assert.ok((await requireAuthoritativeSession(session.session_id)).interview_preview);
      if (rentProbe && replayMax) {
        const {readSseAuthoritativeChat}=await import("../lib/poju/session-authority/chat-client");
        for(const type of ["aborted","error"]) {
          const seen:string[]=[];
          const frames=[{type:"wait_status",stage:"message_received",text:"PRIVATE_TEST_VALUE"},
            {type,message:"stopped"},{type:"wait_status",stage:"model_output_started"}];
          await assert.rejects(readSseAuthoritativeChat(new Response(
            frames.map(value=>"data: "+JSON.stringify(value)+"\n\n").join("")),
            {session,expected_revision:revision,locale:"es",user_message:"offline",client_turn_id:"stopped",
              onWaitStatus:event=>seen.push(event.text)}));
          assert.deepEqual(seen,["Mensaje recibido. Esperando el análisis…"]);
        }
      }
      const button=async()=>(await previewReviewAction(session)).action??null;
      const click=(action:Record<string,unknown>)=>previewReviewAction(session,action);
      async function post(statement: string) {
        const before = requests.length;
        const args = {session,revision,statement,clientTurnId:"local_turn_" + (revision-1),capture,
          onCheckpointQuota:async()=>{
            assert.equal(fault,"prepare");
            assert.equal((await requireAuthoritativeSession(session.session_id)).revision,revision);
            retries++;
            return true;
          }};
        const response = replayMax ? await waitWithWatchdog(submitFreshFirst({
          ...args, releaseOnPrimary:true,profile:buildMarcusChicagoProfile(),
          claimed_stored_profile_id:E2C_MARCUS_PROFILE_ID,
          onWaitStatus:event=>waits[before].push(event.stage),
          onPrimaryComplete:events[before].onPrimaryComplete,
          onPersonalAnalysisEvent:events[before].onPersonalAnalysisEvent,
        }),"primary_before_stream_close") : revision === 1 ? await submitFreshFirst(args) : await submitE3AFollowup(args);
        assert.ok(response.ok);
        if (replayMax) {
          const stream = capture.sse_collect!;
          drains.push(stream.then(()=>capture.sse_frames.map(row=>row.type)));
          assert.equal(events[before].evidence.primary?.session_revision,revision+1);
        } else assert.ok(capture.sse_frames.some(row=>row.type==="interview_candidate"));
        assert.equal(response.session_revision, revision+1);
        revision = response.session_revision;
        session = response.session;
        if (reviewProbe || earlyStop || budgetHold || pastDetail) {
          assert.equal(session.dilemma_analysis?.version,1);
          assert.equal(session.dilemma_analysis?.source,"local_turn_0");
        }
        if (session.dilemma_analysis) {
          const head=await requireAuthoritativeSession(session.session_id);
          assert.equal(head.session_snapshot.dilemma_analysis,undefined);
          assert.equal(head.session_snapshot.messages.length,0);
          assert.ok(head.interview_preview?.analysisWitness);
          assert.ok(!JSON.stringify(head.interview_preview).includes(session.dilemma_analysis.question));
        }
        const message = lastAssistant(session);
        const question = session.decision_understanding?.last_sent_question;
        const reading = await inspectLightInterviewDeliveryReadiness({
          session, now:fixture.DI21_SYNTH_NOW,persist_ok:true});
        const box = projectDecisionUnderstandingBox(session);
        for (const c of session.decision_context?.constraints ?? []) {
          if (c.status !== "unverified" || c.verification_level !== "user_asserted") continue;
          assert.ok(box.already_understood.some(row => row.label===c.statement && row.status==="asserted"));
          console.log("ASSERTED_CONSTRAINT_VISIBLE",revision);
        }
        const status = { revision, mode:requests.at(-1), status:reading.disposition,
          progress:box.progress_percent, focus:box.current_focus_label,
          missing:reading.missing.length, options:message?.options?.length ?? 0,
          facts:factCount(session), asked:session.decision_understanding?.budget?.session_asked_count };
        console.log("ASTRA chat",JSON.stringify(status));
        assert.equal(requests.length,before+1);
        if(refinementProbe) console.log("REFINE",message?.meta?.m1_ask_error,box.current_intake_layer,session.intake_answer_sources?.at(-1)?.interpretation?.classification);
        if (replayQuality) {
          assert.ok(!/[\u3400-\u9fff]/u.test(box.current_focus_label ?? ""));
          if (requests.length === 3) {
            assert.equal(reading.disposition,"dedicated_flow");
            const control = session.pending_intake_control;
            assert.ok(control?.items.some(item => item.text.includes("temporary pay cut")));
            assert.match(message!.content,/temporary pay cut/);
            assert.match(message!.content,/Could you say more/);
            assert.equal(message!.options?.length,3);
            assert.match(message!.options![0],/10% pay cut/);
            assert.equal(await button(), null);
            assert.equal(status.progress,17);
            const {buildIntakeControlPlan}=await import("../lib/poju/decision-intake/pending-intake-control");
            for (const [language, prompt] of [["es","¿Puedes ampliar"],["fr","Pouvez-vous préciser"],["de","Können Sie"],["zh","比较"]] as const) {
              const plan=buildIntakeControlPlan({
                session:{...session,locked_output_locale:language} as POJUSessionState,
                control:{...control!,clarification_plan:null},now:fixture.DI21_SYNTH_NOW,
              });
              assert.ok(plan?.question_text.includes(prompt), language);
            }
            assert.doesNotMatch(message!.content,/[\u3400-\u9fff]/u);
            assert.equal(box.formal_question_sent,question?.question_text);
          } else {
            assert.equal(reading.disposition,"continue_collecting");
            assert.equal(status.options,3);
            assert.equal(new Set(message?.options).size,3);
            assert.ok(question && message?.content.includes(question.question_text));
            const captured = requests.length === 1 ? max3First : max3Second;
            assert.equal(question.question_text,captured.next.question);
            // Historical deferral remains a bad model answer. No invented ranking.
            assert.deepEqual(message.options,captured.suggestions.map(row=>row.value));
            assert.equal(message.content.split("\n\n")[0],captured.understanding);
          }
        } else if (postWrite && requests.length===2) {
          console.log("POST_WRITE",JSON.stringify({status,error:message?.meta?.m1_ask_error,
            sent:message?.meta?.di2_authorized_ask_displayed,areas:box.still_need}));
          assert.ok(message?.content.includes(schoolFollowup.acknowledgment));
          assert.ok(!message?.content.includes(schoolTurn.next.question));
          assert.equal(session.decision_context!.reality_facts.filter(f=>f.statement===schoolAnswer && !f.user_confirmed).length,1);
          assert.deepEqual(repairs,postWrite==="valid"||postWrite==="prefer-primary"?[]:["question"]);
          if (postWrite!=="valid" && postWrite!=="prefer-primary" && postWrite!=="correct" && postWrite!=="malformed") {
            assert.equal(status.options,0);
            assert.equal(status.asked,1);
            assert.equal(box.current_focus_label,null);
            assert.equal(message?.meta?.di2_authorized_ask_displayed,false);
          } else {
            assert.equal(status.asked,2);
            assert.equal(question?.question_text,schoolFollowup.next.question);
            assert.equal(message?.meta?.di2_authorized_ask_displayed,true);
          }
          assert.equal(status.progress,17);
          assert.ok(box.still_need.length>0);
          for (const [locale,title] of [["de","Deine Situation"],["fr","Votre situation"],["es","Tu situación"]] as const) {
            const translated = projectDecisionUnderstandingBox({...session,locked_output_locale:locale});
            assert.ok(translated.still_need_groups.some(group=>group.title===title));
            assert.doesNotMatch(JSON.stringify(translated.still_need_groups),/[\u3400-\u9fff]/u);
          }
          assert.doesNotMatch(JSON.stringify(box.still_need_groups),/[\u3400-\u9fff]/u);
        } else if (firmness==="outside" && requests.at(-1)==="pending_answer") {
          // last_sent can still identify the prior clarification. No new send.
          assert.ok(!message?.meta?.di2_authorized_ask_displayed);
          assert.equal(status.focus,null);
          assert.equal(status.asked,3);
          assert.equal(status.options,0);
        } else if (!retryProbe && question && !e2dPendingActive(session) && !(editProbe && message?.meta?.m1_outcome==="intake_warned")) assert.equal(status.options,3);
        if (reading.disposition === "ready_for_review") assert.equal(status.options,0);
        assert.equal(session.confirmation_events?.length ?? 0,0);
        const server=await requireAuthoritativeSession(session.session_id);
        assert.equal(server.revision,revision);
        assert.equal(server.session_snapshot.messages.length,0);
        assert.ok(!server.session_snapshot.decision_context);
        assert.ok(!server.session_snapshot.dilemma_analysis);
        assert.equal((await recoverCheckpoint(session))?.session?.session_revision,revision);
      }
      if(crossProbe) {
        await post(schoolInput);
        await post(schoolAnswer+" "+term);
        assert.equal(session.intake_answer_sources?.at(-1)?.volunteered_bindings?.[0].source_quote,term);
        assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,timelinePrompt.question);
        assert.deepEqual(lastAssistant(session)?.options,timelineReplies.map(s=>s.value));
        assert.deepEqual(repairs,[]);
        assert.equal(await button(),null);
        return;
      }
      if(conflictProbe) {
        await post(conflictInput);
        await post(conflictingGoal);
        const conflict=session.decision_context?.conflicts.find(c=>c.state==="open");
        const message=lastAssistant(session)!;
        console.log("QA12_CONFLICT",message.content,message.meta?.m1_ask_error);
        assert.ok(conflict && conflict.fact_ids.length===2);
        assert.equal(session.decision_understanding?.last_sent_question?.conflict_clarification?.conflict_id,conflict.conflict_id);
        assert.ok(message.content.endsWith(conflictPrompt));
        assert.deepEqual(message.options,conflictChoices.map(c=>c.value));
        assert.equal(await button(),null);
        const first=session.decision_context!.reality_facts.find(f=>f.fact_id===conflict.fact_ids[0])!;
        await post(message.options![first.statement===tentativeGoal?0:1]);
        assert.equal(session.decision_context!.conflicts.find(c=>c.conflict_id===conflict.conflict_id)?.state,"clarified");
        assert.deepEqual(repairs,fixConflict?["conflict"]:[]);
        assert.deepEqual(requests,["opening","ordinary","conflict_clarification"]);
        assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,timelinePrompt.question);
        assert.deepEqual(lastAssistant(session)?.options,timelineReplies.map(c=>c.value));
        assert.equal(await button(),null);
        return;
      }
      if(estimateProbe) {
        await post(estimateInput);
        const chosen=classEstimate ? estimateText : lastAssistant(session)?.options?.[1];
        assert.equal(chosen,estimateReply.answer.changes[0].source_quote);
        await post(chosen!);
        const state=await inspectLightInterviewDeliveryReadiness({session,now:fixture.DI21_SYNTH_NOW,persist_ok:true});
        console.log("ESTIMATE",state.disposition,state.blocked_reason,state.material_gap_need_ids,state.missing.map(m=>[m.dir_id,m.reason]));
        const fact=session.decision_context!.reality_facts.find(f=>f.statement===chosen)!;
        assert.equal(fact.verification_level,"user_estimate");
        assert.equal(fact.status,"unverified");
        assert.ok(!fact.user_confirmed && !state.confirmable_targets.some(x=>x.id===fact.fact_id));
        assert.equal(await button(),null);
        assert.equal(state.disposition,"continue_collecting");
        assert.ok(state.boundary_dir_ids.includes("DIR-STATUS-QUO"));
        assert.ok(!state.missing.some(m=>m.dir_id==="DIR-STATUS-QUO"));
        assert.ok(!state.material_gap_need_ids.includes(estimateOpening.next.need_id));
        assert.ok(state.material_gap_need_ids.includes(estimateReply.next.need_id));
        assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,estimateReply.next.question);
        assert.ok(lastAssistant(session)?.content.includes(estimateReply.acknowledgment));
        assert.deepEqual(lastAssistant(session)?.options,estimateReply.suggestions.map(row=>row.complete_answer));
        assert.equal(session.confirmation_events?.length??0,0);
        assert.deepEqual(requests,["opening","ordinary"]);
        assert.equal(budgetAsked(session),2);
        assert.deepEqual(repairs,[]);
        if (finishEstimate) {
          const source=session.intake_answer_sources!.find(r=>r.source_turn_id===fact.source_turn_id)!;
          console.log("DIRECT",JSON.stringify(source.interpretation?.writes),session.decision_context!.dirs.find(d=>d.dir_id==="DIR-STATUS-QUO")?.may_affect_p5_ranking);
          for(let i=0;i<6;i++){
            assert.equal(await button(),null);
            await post(ordinaryAnswerForPending(pendingFromSession(session)).statement);
            if (budgetHold && requests.length===7) {
              assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,"What did you learn from trying either option before?");
              await post("I tried a shorter week, but it was not sustainable.");
              console.log("CAP",lastAssistant(session)?.content,budgetAsked(session));
              assert.equal(budgetAsked(session),7);
              assert.equal(await button(),null);
              assert.ok(projectDecisionUnderstandingBox(session).progress_percent!<100);
              await post(extraExit);
              const latest=session.intake_answer_sources?.at(-1);
              console.log("VOLUNTARY",latest?.turn_kind,latest?.volunteered_bindings?.length,lastAssistant(session)?.content.slice(0,120));
              assert.equal(requests.length,9);
              assert.equal(budgetAsked(session),7);
              assert.equal(session.decision_context?.reality_facts.filter(f=>f.statement===extraExit).length,1);
              assert.ok(!latest?.authorized_role_codes.length);
              assert.equal(latest?.volunteered_bindings?.length,1);
              assert.equal(await button(),null);
              await post(validationQuote+" "+reversalQuote);
              console.log("CAP_RECOVERY",session.intake_answer_sources?.at(-1)?.volunteered_bindings?.length,
                (await inspectLightInterviewDeliveryReadiness({session,now:fixture.DI21_SYNTH_NOW,persist_ok:true})).missing);
              assert.equal(session.intake_answer_sources?.at(-1)?.volunteered_bindings?.length,2);
              assert.equal(budgetAsked(session),7);
              assert.equal(projectDecisionUnderstandingBox(session).progress_percent,100);
              assert.ok(await button());
              return;
            }
            if (pastDetail && requests.length===3) {
              assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,reviewQuestion);
              await post(pastInput);
              const msg=lastAssistant(session)!;
              console.log("PARTIAL",msg.content,msg.options,!!session.pending_intake_control);
              assert.ok(msg.content.includes("The mixed results"));
              assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,pastQuestion);
              assert.deepEqual(msg.options,pastChoices);
              assert.deepEqual(repairs,[]);
              assert.equal(requests.length,4);
              await post(pastChoices[1]);
              assert.equal(requests.at(-1),"pending_control");
              assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,timelinePrompt.question);
              assert.deepEqual(lastAssistant(session)?.options,timelineReplies.map(row=>row.value));
              assert.equal(session.decision_context?.reality_facts.filter(f=>f.statement===pastChoices[1]).length,1);
              assert.deepEqual(repairs,[]);
              assert.equal(requests.length,5);
              return;
            }
            if (resumeReview && requests.length===7) {
              const box=projectDecisionUnderstandingBox(session);
              assert.equal(box.progress_percent,92);
              assert.deepEqual(repairs,["review"]);
              const latest=session.intake_answer_sources!.at(-1)!;
              assert.equal(session.intake_answer_sources!.filter(s=>s.source_turn_id===latest.source_turn_id).length,1);
              assert.equal(session.decision_context!.reality_facts.filter(f=>f.source_turn_id===latest.source_turn_id).length,1);
              assert.equal(session.session_revision,8);
              if (rejectReviewPair) {
                assert.ok(!box.formal_question_sent && !lastAssistant(session)?.options?.length);
                assert.equal(await button(),null);
                assert.equal(budgetAsked(session),6);
                return;
              }
              assert.equal(box.formal_question_sent,reviewQuestion);
              assert.deepEqual(lastAssistant(session)?.options,reviewChoices);
              assert.ok(lastAssistant(session)?.content.includes(reviewQuestion));
              assert.ok(!lastAssistant(session)?.content.includes("[System]"));
              assert.equal(await button(),null);
              assert.equal(budgetAsked(session),7);
              assert.equal(session.confirmation_events?.length??0,0);
              return;
            }
            if (earlyStop && requests.length===7) {
              const view=projectDecisionUnderstandingBox(session);
              assert.ok(view.progress_percent!<100);
              assert.equal(view.formal_question_sent,"When would you call off the trial?");
              assert.equal(lastAssistant(session)?.options?.length,3);
              assert.equal(await button(),null);
              assert.deepEqual(repairs,["review"]);
              const latest=session.intake_answer_sources!.at(-1)!;
              assert.equal(session.intake_answer_sources!.filter(s=>s.source_turn_id===latest.source_turn_id).length,1);
              return;
            }
            if (moreReview && requests.length===7) {
              assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,"What did you learn from trying either option before?");
              assert.equal(lastAssistant(session)?.options?.length,3);
              assert.equal(await button(),null);
              assert.deepEqual(repairs,[]);
              return;
            }
          }
          const end=await inspectLightInterviewDeliveryReadiness({session,now:fixture.DI21_SYNTH_NOW,persist_ok:true});
          console.log("END",end.disposition,end.blocked_reason,JSON.stringify(end.missing),end.boundary_dir_ids);
          assert.equal(end.disposition,"ready_for_review");
          const summary = lastAssistant(session)!;
          const snapshot = projectDecisionUnderstandingBox(session);
          console.log("QA16",session.decision_understanding?.readiness_progress,summary.content);
          if(incompleteReview){
            assert.deepEqual(repairs,["review"]);
            assert.equal(snapshot.progress_percent,92);
            assert.notEqual(snapshot.current_intake_layer,"final_understanding_review");
            assert.equal(await button(),null);
            assert.equal(session.confirmation_events?.length??0,0);
            return;
          }
          assert.equal(snapshot.progress_percent,100);
          assert.equal(snapshot.current_intake_layer,"final_understanding_review");
          assert.deepEqual(snapshot.still_need_groups,[]);
          const approved = session.decision_understanding!.review_decision!;
          assert.equal(reviewCoverage(session, {...approved,not_material:["DIR-DEF-OUTCOME"]},end),null);
          assert.equal(reviewCoverage(session, undefined,end),null);
          assert.ok(!reviewCoverage(session,{...approved,not_material:[]},end));
          const {parseReadingBlocks}=await import("../lib/reading/parse-reading-blocks");
          const blocks=parseReadingBlocks(summary.content);
          const estimates=blocks.findIndex(b=>b.type==="h3" && b.content==="Your current situation");
          assert.ok(estimates>=0);
          const estimateList=blocks[estimates+1];
          assert.ok(estimateList?.type==="ul" && estimateList.items.includes("[Estimate, unverified] "+chosen));
          assert.ok(summary.content.includes("Review your decision details"));
          assert.ok(!summary.options?.length);
          assert.ok(end.boundary_dir_ids.includes("DIR-STATUS-QUO"));
          assert.equal(requests.length,8);
          assert.deepEqual(repairs,[]);
          for(const fault of ["source","role","ranking"]){
            const altered=structuredClone(session);
            const record=altered.intake_answer_sources!.find(r=>r.source_turn_id===source.source_turn_id)!;
            if(fault==="source") record.interpretation!.writes[0].locators[0].located_start=1;
            if(fault==="role") record.authorized_role_codes=[];
            if(fault==="ranking") altered.decision_context!.dirs.find(d=>d.dir_id==="DIR-STATUS-QUO")!.may_affect_p5_ranking=true;
            const rejected=await inspectLightInterviewDeliveryReadiness({session:altered,now:fixture.DI21_SYNTH_NOW,persist_ok:true});
            assert.equal(rejected.disposition,"blocked",fault);
            assert.ok(rejected.missing.some(row=>row.dir_id==="DIR-STATUS-QUO"),fault);
          }
          console.log("Estimate negative checks OK; summary includes quote",lastAssistant(session)?.content.includes(chosen!));
          const latest=await button();
          assert.ok(latest);
          const outcome=await click(latest);
          assert.equal(outcome.schema,"m2.2-eight-page-v1");
          const journal=await (await import("idb")).openDB("poju-preview-intake-v1",1);
          const [entry]=await journal.getAll("turns");
          journal.close();
          const frozen:POJUSessionState=JSON.parse(require("node:zlib").gunzipSync(
            Buffer.from(entry.ticket.split(".")[1],"base64url")).toString()).session;
          assert.equal(frozen.decision_context?.status,"final");
          const saved=frozen.decision_context!.reality_facts.find(f=>f.fact_id===fact.fact_id)!;
          assert.equal(saved.verification_level,"user_estimate");
          assert.equal(saved.statement,chosen);
          assert.equal(saved.status,"unverified");
          assert.ok(!saved.user_confirmed);
          assert.deepEqual(frozen.intake_answer_sources?.find(r=>r.source_turn_id===source.source_turn_id),source);
          assert.equal((await click(latest)).ok,false);
          console.log("ESTIMATE FINAL",outcome.schema,requests.length,repairs.length);
        }
        return;
      }
      if(delayedGoal) {
        await post(rentInput);
        await waitWithWatchdog(triggered.promise,"first");
        held.release();
        await capture.sse_collect;
        await post(timelineReplies[0].value);
        await capture.sse_collect;
        const state=await inspectLightInterviewDeliveryReadiness({session,now:fixture.DI21_SYNTH_NOW,persist_ok:true});
        console.log("CROSS",state.material_gap_need_ids,state.missing.map(m=>m.dir_id),repairs);
        assert.ok(state.material_gap_need_ids.includes(OUTCOME_NEED));
        assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,"Which outcome matters most to you?");
        assert.ok(lastAssistant(session)?.content.endsWith("Which outcome matters most to you?"));
        assert.equal(budgetAsked(session),2);
        assert.equal(lastAssistant(session)?.meta?.di2_authorized_ask_plan_id,session.decision_understanding?.last_sent_question?.plan_id);
        assert.deepEqual(lastAssistant(session)?.options,rentOpening.suggestions.map(x=>x.complete_answer));
        assert.deepEqual(repairs,["question"]);
        assert.equal(session.decision_context?.reality_facts.filter(f=>f.statement===timelineReplies[0].value).length,1);
        assert.equal(pfaCalls,1);
        return;
      }
      if (skipGoal) {
        await post(rentInput);
        held.release();
        await capture.sse_collect;
        console.log("GOAL_ORDER",projectDecisionUnderstandingBox(session).formal_question_sent,repairs);
        assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,rentOpening.next.question);
        assert.deepEqual(lastAssistant(session)?.options,rentOpening.suggestions.map(row=>row.complete_answer));
        assert.deepEqual(repairs,["question"]);
        assert.equal(budgetAsked(session),1);
        assert.equal(pfaCalls,1);
        // No volunteered facts here, so there is no opening volunteered ASR.
        assert.equal(session.intake_answer_sources?.length ?? 0,0);
        const decisions=session.decision_context!.reality_facts.filter(f=>f.fact_roles?.includes("decision_question"));
        assert.equal(decisions.length,1);
        assert.equal(decisions[0].source_turn_id,session.dilemma_analysis?.source);
        assert.equal(decisions[0].user_confirmed,false);
        assert.equal(requests.length,1);
        return;
      }
      if (readingRetry) {
        await post(rentInput);
        await waitWithWatchdog(triggered.promise,"v1");
        assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,rentOpening.next.question);
        const topic=session.dilemma_analysis!;
        assert.ok(!held.released && topic);
        held.release();
        await capture.sse_collect;
        assert.equal(events[0].evidence.analysis.at(-1)?.type,"personal_analysis_failed");
        const {checkpointForTurn}=await import("../lib/poju/session-authority/preview-checkpoint");
        const {POST}=await import("../app/api/poju/personal-feature-analysis/route");
        const rate=await import("../lib/poju/decision-intake/personal-feature-analysis-retry-gate");
        const {MemoryKv}=await import("../lib/kv/memory-kv");
        rate.__testOnlySetPersonalFeatureRetryRateLimitStore(new MemoryKv());
        try {
          // Retry after a subsequent answer. Only the original context is eligible.
          await post(rentGoal);
          await capture.sse_collect;
          assert.equal(session.dilemma_analysis?.assistant,topic.assistant);
          const ticket=(await checkpointForTurn(session.session_id,revision))!;
          const call=(token:string)=>POST(new Request(origin+"/api/poju/personal-feature-analysis",{
            method:"POST",headers:{origin,host,"Content-Type":"application/json"},
            body:JSON.stringify({session_id:session.session_id,session:{session_id:session.session_id},
              expected_revision:revision,source_turn_id:topic.source,assistant_message_id:topic.assistant,
              preview_ticket:token,attempt_id:"reading_retry",attempt_seq:2,attempt_started_at:new Date().toISOString(),locale:"en"})}));
          const bad=await call("x"+ticket);
          assert.equal(bad.status,403,await bad.text());
          assert.equal(pfaCalls,1);
          const accepted=await call(ticket);
          const result=await accepted.json();
          assert.equal(accepted.status,200,result.reason);
          assert.equal(result.type,"personal_analysis_completed",result.reason);
          assert.equal(result.session_cas_written,false);
          assert.equal(result.source_turn_id,topic.source);
          assert.equal(result.assistant_message_id,topic.assistant);
          assert.equal(pfaCalls,2);
          assert.equal(requests.length,2);
          assert.deepEqual(repairs,[]);
          console.log("READING_RECOVERY",bad.status,result.type,revision,requests.length,pfaCalls);
        } finally { rate.__testOnlyResetPersonalFeatureRetryRateLimits(); }
        return;
      }
      if (replaceDecision) {
        await post(changedGap?rentInput+" I’m looking for less travel.":rentInput);
        if(changedGap) assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,timelinePrompt.question);
        await waitWithWatchdog(triggered.promise,"v1");
        const topic=structuredClone(session.dilemma_analysis!);
        const {checkpointForTurn}=await import("../lib/poju/session-authority/preview-checkpoint");
        const {verifiedDilemmaRetry}=await import("../lib/poju/session-authority/local-interview");
        const request=new Request(origin+"/api/poju/personal-feature-analysis",{headers:{origin}});
        const ticket=(await checkpointForTurn(session.session_id,revision))!;
        assert.ok((await verifiedDilemmaRetry(request,ticket,session.session_id,topic.assistant,topic.source)).dilemma_analysis);
        await post("I want to replace that question with "+newTarget+".");
        await capture.sse_collect;
        assert.equal(pfaCalls,1);
        assert.deepEqual(session.dilemma_analysis,topic);
        console.log("PROPOSE",lastAssistant(session)?.content,lastAssistant(session)?.options);
        assert.deepEqual(lastAssistant(session)?.options,switchOptions);
        await post(switchOptions[0]);
        await capture.sse_collect;
        console.log("REPLACEMENT",session.dilemma_analysis?.version,session.decision_context?.definition.decision_question,pfaCalls);
        assert.equal(session.dilemma_analysis?.version,2);
        assert.deepEqual(session.dilemma_assistants,[topic.assistant,session.dilemma_analysis!.assistant]);
        assert.equal(session.dilemma_analysis?.question,newTarget);
        assert.equal(pfaCalls,2);
        assert.equal(events[2].evidence.analysis.at(-1)?.type,"personal_analysis_completed");
        await assert.rejects(verifiedDilemmaRetry(request,ticket,session.session_id,topic.assistant,topic.source));
        await assert.rejects(verifiedDilemmaRetry(request,(await checkpointForTurn(session.session_id,revision))!,session.session_id,topic.assistant,topic.source));
        held.release();
        await Promise.all(drains);
        assert.equal(events[0].evidence.analysis.at(-1)?.assistant_message_id,topic.assistant);
        assert.equal(events[2].evidence.analysis.at(-1)?.assistant_message_id,session.dilemma_analysis?.assistant);
        if(changedGap) {
          assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,"What would make sharing a home or living alone work well for you?");
          assert.equal(lastAssistant(session)?.options?.length,3);
          assert.ok(session.decision_context?.reality_facts.some(f=>f.statement==="I’m looking for less travel." && f.status==="not_applicable"));
        }
        assert.deepEqual(repairs,changedGap?["question"]:[]);
        return;
      }
      if (lateClear) {
        await post(uncertainStart);
        await capture.sse_collect;
        assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,identify);
        assert.deepEqual(lastAssistant(session)?.options,questionAnswers);
        assert.equal(session.dilemma_analysis,undefined);
        assert.deepEqual(session.dilemma_assistants,[]);
        assert.equal(pfaCalls,0);
        if(stillUnclear) {
          await post(timelineReplies[0].value);
          await capture.sse_collect;
          assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,"Which housing options are you deciding between?");
          assert.deepEqual(lastAssistant(session)?.options,questionAnswers);
          assert.deepEqual(session.dilemma_assistants,[]);
          assert.deepEqual(repairs,["question"]);
          assert.equal(pfaCalls,0);
          return;
        }
        await post(questionAnswers[0]);
        await waitWithWatchdog(triggered.promise,"after_clear");
        assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,rentOpening.next.question);
        assert.equal(pfaCalls,1);
        held.release();
        await capture.sse_collect;
        assert.equal(events[1].evidence.analysis.at(-1)?.type,"personal_analysis_completed");
        assert.deepEqual(repairs,[]);
        return;
      }
      if(rentProbe) {
        const streams:Promise<void>[]=[];
        for (const [input,expected] of [[rentInput,rentOpening],[rentGoal,rentSecond],[bundleProbe?combined:rentLimit,rentThird]] as const) {
          // Omit the suggested deadline and edit the input. The model
          // still proposes that absent quote; only the supported part may write.
          await post(missingPart && input===combined ? rentLimit : input);
          if(replayMax) {
            const idx=requests.length-1;
            console.log("QA12 milestones",idx,waits[idx],pfaCalls);
            assert.deepEqual(waits[idx],["message_received","model_submitted",
              ...(idx===1?["model_active","model_output_started"]:[]),"saving","saved"]);
            streams.push(capture.sse_collect!);
            const start=0;
            if(idx===start) {
              assert.ok(events[idx].evidence.primary);
              await waitWithWatchdog(triggered.promise,"new_dilemma_after_commit");
              const liveHead=await requireAuthoritativeSession(session.session_id);
              assert.equal(liveHead.revision,revision);
              const saved=await recoverCheckpoint(session);
              assert.ok(saved?.session && !saved.wasPending);
              assert.equal(lastAssistant(saved.session)?.content,lastAssistant(session)?.content);
              assert.equal(lastAssistant(saved.session)?.options?.length,3);
              assert.deepEqual(lastAssistant(saved.session)?.options,lastAssistant(session)?.options);
              assert.equal(requests.length,1);
              console.log("QA18_FU_HELD",revision,requests.length,pfaCalls,held.released,lastAssistant(saved.session)?.options?.length);
              assert.ok(!held.released);
            } else {
              await capture.sse_collect;
              assert.ok(!JSON.stringify(capture.sse_frames).includes("PRIVATE_TEST_VALUE"));
              assert.deepEqual(events[idx].evidence.analysis,[]);
            }
            assert.equal(session.dilemma_analysis?.version,idx<start?undefined:1);
            assert.equal(pfaCalls,idx<start?0:1);
          }
          const msg=lastAssistant(session)!;
          const box=projectDecisionUnderstandingBox(session);
          const src=session.intake_answer_sources?.at(-1);
          console.log("QA12_RECEIPT",JSON.stringify({mode:requests.at(-1),ask:msg.meta?.m1_ask_error,
            formal:src?.authorized_role_codes,bindings:src?.volunteered_bindings,
            limits:session.decision_context?.constraints.map(c=>[c.rigidity,c.statement])}));
          assert.equal(box.formal_question_sent,expected.next.question);
          assert.ok(msg.content.includes(expected.acknowledgment));
          assert.deepEqual(msg.options,expected.suggestions.map(row=>row.complete_answer));
          assert.equal(budgetAsked(session),requests.length);
          assert.ok(!e2dPendingActive(session));
          assert.equal(await button(),null);
          if(bundleProbe && input===rentGoal){
            assert.equal(box.current_focus_label,rentSecond.next.question);
            console.log("TOPIC",session.decision_understanding?.last_sent_question);
            assert.deepEqual(session.decision_understanding?.last_sent_question?.need_ids,[rentSecond.next.need_id,timelinePrompt.need_id]);
          }
          if(bundleProbe && input===combined){
            console.log("TOPIC_ASR",src?.authorized_role_codes);
            assert.ok(src?.authorized_role_codes?.some(code=>code.endsWith("/timing_window")));
            if(mixed){
              const rows=session.decision_context!.reality_facts.filter(f=>f.source_turn_id===src?.source_turn_id);
              assert.deepEqual(rows.map(f=>[f.statement,f.status,f.verification_level,f.fact_roles]),[
                [rentLimit,"unverified","user_asserted",["hard_constraint"]],
                ...(missingPart ? [] : [[unknownDeadline,boundaryStatus,"none",["timing_window"]]])
              ]);
              if (missingPart) {
                assert.equal(box.progress_percent,25);
                assert.ok((await inspectLightInterviewDeliveryReadiness({session,now:fixture.DI21_SYNTH_NOW,persist_ok:true}))
                  .material_gap_need_ids.includes(timelinePrompt.need_id));
              }
              console.log("BOUNDARY",rows[1]?.status??"no source: still open",rows[1]?.verification_level,box.progress_percent);
            } else assert.equal(session.decision_context?.reality_facts.filter(f=>f.statement===deadline).length,1);
          }
          if(input===rentGoal) {
            assert.ok(session.decision_context?.reality_facts.some(f=>f.statement===rentSecond.answer.changes[0].source_quote));
            assert.deepEqual(src?.authorized_role_codes,[rentSecond.answer.changes[0].role_code_hint]);
            assert.equal(src?.volunteered_bindings?.length,1);
            assert.ok(session.decision_context?.constraints.some(c=>c.rigidity==="soft" && c.statement===rentSecond.answer.changes[1].source_quote));
          }
        }
        assert.deepEqual(repairs,[]);
        assert.deepEqual(requests,["opening","ordinary","ordinary"]);
        assert.ok(session.decision_context?.constraints.some(c=>c.rigidity==="hard" && c.statement===rentLimit));
        if(replayMax) {
          held.release();
          await Promise.all(streams);
          assert.deepEqual(events[2].evidence.analysis,[]);
          const idx=0;
          {
            const {evidence}=events[idx];
            const [pending,completed]=evidence.analysis;
            const book=(completed.artifact as {book:{version:number;evidence:string[]}}).book;
            assert.equal(book.version,1);
            assert.equal(book.evidence.length,4);
            Object.keys(reading).forEach((key,i)=>assert.ok(book.evidence[i].startsWith(key)));
            assertAvailablePfaEvent({event:completed,sourceTurnId:"local_turn_"+idx,
              expectedPlain:Object.values(reading).join("\n\n"),
              assistantMessageId:lastAssistant(evidence.primary!.session)!.client_id!,attemptId:pending.attempt_id});
          }
          console.log("DILEMMA single delayed reading + continued Q&A; binding OK");
        }
        return;
      }
      if(r6){
        await post(r6First);
        const before=projectDecisionUnderstandingBox(session).progress_percent;
        const facts=factCount(session);
        await post(r6Input);
        const box=projectDecisionUnderstandingBox(session);
        const message=lastAssistant(session)!;
        assert.equal(box.formal_question_sent,r6Output.next.question);
        assert.equal(box.current_focus_label,r6Output.next.question);
        assert.deepEqual(message.options,r6Output.suggestions.map(s=>s.complete_answer));
        assert.ok(message.content.includes(r6Output.acknowledgment) && !message.content.includes(r6Output.answer.unresolved_aspects[0]));
        assert.equal(factCount(session),facts);
        assert.equal(box.progress_percent,before);
        assert.deepEqual(repairs,r6Repair?["question"]:[]);
        console.log("R6",message.content,box.formal_question_sent,message.options.length,before,box.progress_percent);
        return;
      }
      if(refinementProbe) {
        await post(careProbe?familyInput:schoolInput);
        if (careProbe) await post(ranking);
        const beforeAsked=budgetAsked(session);
        const beforePlan=session.decision_understanding?.last_sent_question?.plan_id;
        const beforeProgress=projectDecisionUnderstandingBox(session).progress_percent;
        assert.equal(session.decision_understanding?.last_sent_question?.question_text,probeOpening.next.question);
        await post(probePartial.answer.changes.map(row=>row.source_quote).join(" "));
        const msg=lastAssistant(session)!;
        const box=projectDecisionUnderstandingBox(session);
        assert.equal(beforeProgress,careProbe?42:8);
        assert.equal(box.progress_percent,careProbe?50:17);
        const sent=session.decision_understanding!.last_sent_question!;
        assert.notEqual(sent.plan_id,beforePlan);
        assert.equal(msg.meta?.di2_authorized_ask_plan_id,sent.plan_id);
        assert.equal(session.intake_answer_sources?.at(-1)?.sent_question_id,beforePlan);
        assert.equal(await button(),null);
        assert.equal(msg.meta?.di2_authorized_ask_displayed,true);
        assert.ok(msg.content.includes(probePartial.acknowledgment));
        assert.ok(msg.content.includes(probePartial.next.question));
        assert.equal(box.formal_question_sent,probePartial.next.question);
        assert.deepEqual(msg.options,probePartial.suggestions.map(row=>row.complete_answer));
        assert.notEqual(box.current_intake_layer,"final_understanding_review");
        assert.equal(budgetAsked(session),beforeAsked+1);
        const dc=session.decision_context!;
        for(const change of probePartial.answer.changes) {
          const rows=change.kind==="constraint"?dc.constraints:dc.reality_facts;
          assert.equal(rows.filter(row=>row.statement===change.source_quote && !row.user_confirmed).length,1);
        }
        await post(probeChoice);
        assert.equal(session.decision_understanding?.last_sent_question?.question_text,probeNext.next.question);
        assert.equal(budgetAsked(session),beforeAsked+2);
        assert.equal(session.intake_answer_sources?.at(-1)?.sent_question_id,sent.plan_id);
        assert.equal(session.decision_context?.reality_facts.filter(f=>f.statement===probeChoice && !f.user_confirmed).length,1);
        assert.equal(requests.length,careProbe?4:3);
        assert.deepEqual(repairs,[]);
        return;
      }
      if(retryProbe) {
        const {failedIntakePair,rewindIntake,ownsIntakeHistory,claimReload,reusableAnalysis}=await import("../lib/poju/session-authority/interview-retry");
        const ordinary=retryProbe.startsWith("follow");
        const reload=retryProbe.endsWith("reload");
        const opening=retryProbe==="unclear-button"?uncertainStart:outcomeReplay?familyInput:schoolInput;
        await post(opening);
        if(ordinary) await post(schoolAnswer);
        const message=ordinary?schoolAnswer:opening;
        assert.deepEqual(repairs,outcomeReplay?[]:["root"]);
        const initial=revision;
        const failed=await recoverCheckpoint(session);
        const before=session;
        console.log("FAILURE",lastAssistant(session)?.meta?.m1_outcome,session.agent_v2?.current_phase,
          failed?.retryAssistant,session.intake_answer_sources?.length);
        assert.ok(failed?.retryAssistant);
        assert.ok(ownsIntakeHistory(session));
        const {sessionToPojuChatMessages}=await import("../lib/poju/chat-transcript-messages");
        const {finalizeSegment2JobFailure}=await import("../lib/poju/phases/segment2/control");
        const polluted=finalizeSegment2JobFailure({session:structuredClone(session),locale:"en",reason:"llm_timeout"});
        assert.equal(polluted.messages.at(-1)?.meta?.core_generation_failed,true);
        assert.equal(sessionToPojuChatMessages({session}).at(-1)?.id,failed.retryAssistant);
        assert.ok(ownsIntakeHistory(polluted));
        assert.equal(claimReload(session,session,true,true),false);
        assert.equal(claimReload({...session,messages:[...session.messages,session.messages.at(-2)!]},session,true),false);
        assert.equal(claimReload(outcomeReplay?polluted:session,session,reload),reload);
        assert.equal(claimReload(session,session,reload),false);
        const pair=failedIntakePair(session)!;
        const attempt={session:rewindIntake(session)!,retryAssistant:failed.retryAssistant,
          user_message:message,locale:"en",client_turn_id:pair.userId,expected_revision:revision};
        assert.equal(attempt.session.messages.at(-1)?.content,message);
        assert.equal(sessionToPojuChatMessages(attempt).at(-1)?.id,pair.userId);
        await assert.rejects(submitAuthoritativeChatTurn({...attempt,user_message:"changed"}));
        assert.equal(requests.length,initial-1);
        await assert.rejects(submitAuthoritativeChatTurn({...attempt,retryAssistant:"not-current"}));
        await assert.rejects(submitAuthoritativeChatTurn({...attempt,retryAssistant:undefined,client_turn_id:"copy"}));
        assert.equal(requests.length,initial-1);
        retryGate=createE2CReleaseGate();
        const running=Promise.allSettled([submitAuthoritativeChatTurn(attempt),submitAuthoritativeChatTurn(attempt)]);
        try {
          await waitUntil(()=>requests.length>=initial,"retry_entered");
          const busy=await recoverCheckpoint(session);
          assert.equal(busy?.retryInFlight,true);
          assert.equal(busy?.retryAssistant,undefined);
          await assert.rejects(submitAuthoritativeChatTurn(attempt));
          assert.equal(requests.length,initial);
        } finally { retryGate.release(); }
        const results=await running;
        const wins=results.filter(x=>x.status==="fulfilled");
        assert.equal(wins.length,1,JSON.stringify(results.map(x=>x.status==="rejected"?String(x.reason):"ok")));
        let completed=wins[0].value.session;
        assert.equal(requests.length,initial);
        assert.equal(completed.messages.length,before.messages.length);
        assert.ok(!completed.messages.some(m=>m.client_id===pair.assistantId));
        assert.equal(completed.messages.filter(m=>m.client_id===pair.userId && m.content===message).length,1);
        if(reload) {
          const again=await recoverCheckpoint(completed);
          assert.ok(again?.retryAssistant);
          assert.equal(claimReload(completed,completed,true),false);
          const second=await submitAuthoritativeChatTurn({...attempt,session:rewindIntake(completed)!,
            retryAssistant:again.retryAssistant,expected_revision:initial+1});
          assert.ok(!second.session.messages.some(m=>m.client_id===again.retryAssistant));
          completed=second.session;
        }
        const fresh=await recoverCheckpoint(before);
        assert.equal(fresh?.retryAssistant,undefined);
        assert.deepEqual(fresh?.session?.messages,completed.messages);
        assert.equal(completed.messages.length,before.messages.length);
        assert.equal(completed.unlock_status,"unlocked");
        assert.deepEqual(completed.dilemma_assistants,[]);
        assert.equal(completed.decision_understanding?.budget?.session_asked_count,ordinary?2:1);
        assert.equal(lastAssistant(completed)?.options?.length,3);
        assert.equal(failedIntakePair(completed),undefined);
        const bubbles=sessionToPojuChatMessages({session:completed});
        assert.equal(bubbles.at(-1)?.id,lastAssistant(completed)?.client_id);
        assert.equal(bubbles.filter(b=>b.id===pair.userId).length,1);
        assert.ok(!bubbles.some(b=>b.id===pair.assistantId || b.content===polluted.messages.at(-1)?.content));
        if (retryProbe==="unclear-button") {
          assert.equal(projectDecisionUnderstandingBox(completed).progress_percent,0);
          assert.equal(projectDecisionUnderstandingBox(completed).formal_question_sent,identify);
          assert.deepEqual(lastAssistant(completed)?.options,questionAnswers);
          assert.equal(completed.dilemma_analysis,undefined);
        } else assert.ok(projectDecisionUnderstandingBox(completed).progress_percent>projectDecisionUnderstandingBox(before).progress_percent);
        assert.equal(claimReload(completed,completed,true),false);
        const prior={status:"available",session_id:before.session_id,source_turn_id:pair.userId,
          assistant_message_id:pair.assistantId,analysis_id:"old",attempt_id:"analysis"};
        const mid=lastAssistant(completed)!.client_id!;
        assert.equal(reusableAnalysis(completed,mid,{[pair.assistantId]:prior}),prior);
        assert.equal(reusableAnalysis(completed,mid,{old:{...prior,source_turn_id:"different"}}),undefined);
        assert.equal(reusableAnalysis(completed,mid,{old:{...prior,session_id:"different"}}),undefined);
        // The progress projection moves to the latest user message.
        const transcript=(s:POJUSessionState)=>structuredClone(s.messages.slice(0,-2)).map(m=>{
          if(m.meta) delete m.meta.decision_understanding_box;
          return m;
        });
        assert.deepEqual(transcript(completed),transcript(before));
        assert.ok(completed.messages.at(-2)?.meta?.decision_understanding_box);
        if(ordinary) {
          assert.equal(completed.intake_answer_sources?.filter(r=>r.source_turn_id===pair.userId).length,1);
          assert.equal(completed.decision_context!.reality_facts.filter(x=>x.statement===message).length,1);
        }
        assert.equal(completed.confirmation_events?.length??0,0);
        await assert.rejects(submitAuthoritativeChatTurn(attempt));
        assert.equal(requests.length,initial+Number(reload));
        const {analysisLineage}=await import("../lib/poju/session-authority/interview-retry");
        const chain=analysisLineage(completed,mid)!;
        assert.equal(chain.source,pair.userId);
        assert.equal(chain.ids.at(-1),pair.assistantId);
        assert.equal(chain.ids.length,reload?3:2);
        const {installIntakeR6TestGlobals}=await import("./fixtures/test-browser-globals");
        installIntakeR6TestGlobals("qa9-offline");
        const store=await import("../lib/poju/decision-intake/personal-feature-analysis-local-store");
        const opts={session_id:completed.session_id,source_turn_id:chain.source,assistant_message_id:mid};
        const current=async()=>reusableAnalysis(completed,mid,
          store.indexPersonalFeatureLocalByMessage(await store.listPersonalFeatureLocalBySession(opts.session_id)));
        const reserve=(prior:Parameters<typeof store.beginLocalPersonalFeatureRetryAttempt>[0]["prior"])=>
          store.beginLocalPersonalFeatureRetryAttempt({...opts,prior,retryLineage:chain.ids});
        assert.equal(await current(),undefined);
        if(!ordinary && !reload) {
          const both=await Promise.allSettled([reserve(null),reserve(null)]);
          assert.equal(both.filter(x=>x.status==="fulfilled").length,1);
          assert.equal((await current())?.assistant_message_id,mid);
          assert.equal((await current())?.status,"pending");
        } else {
          const pending=await store.beginLocalPersonalFeatureRetryAttempt({...opts,assistant_message_id:pair.assistantId});
          assert.equal((await current())?.status,"pending");
          await assert.rejects(reserve(null),/analysis_attempt_changed/);
          const terminal={...pending,status:ordinary?"failed" as const:"interrupted" as const};
          await store.upsertPersonalFeatureLocalRecord(terminal);
          assert.equal((await current())?.status,terminal.status);
          if(ordinary && reload) {
            await store.upsertPersonalFeatureLocalRecord({...pending,status:"available",analysis_id:"late",
              plain_analysis:"Offline analysis",basis_text:"Offline basis"});
            assert.equal((await current())?.status,"available");
            await assert.rejects(reserve(terminal),/analysis_attempt_changed/);
          } else {
            const next=await reserve(terminal);
            assert.equal(next.assistant_message_id,mid);
            assert.equal(next.source_turn_id,pair.userId);
            assert.equal((await current())?.attempt_id,next.attempt_id);
            await assert.rejects(reserve(terminal),/analysis_attempt_changed/);
          }
        }
        assert.equal(requests.length,initial+Number(reload));
        if(!ordinary && !reload) {
          const {handlePersonalFeatureRetryPost,authorizePersonalFeatureRetry}=
            await import("../lib/poju/decision-intake/personal-feature-analysis-retry-gate");
          const pending=(await current())!;
          const {checkpointForTurn}=await import("../lib/poju/session-authority/preview-checkpoint");
          const ticket=await checkpointForTurn(completed.session_id,completed.session_revision!);
          const head=await requireAuthoritativeSession(completed.session_id);
          const postAnalysis=async(assistant_message_id:string,legacy=false)=>handlePersonalFeatureRetryPost(
            new Request(origin+"/api/poju/personal-feature-analysis",{method:"POST",
              headers:{origin,host:new URL(origin).host,"content-type":"application/json"},body:JSON.stringify({
                ...opts,assistant_message_id,preview_ticket:legacy?undefined:ticket,session:store.stripPersonalFeatureAnalysisFromSession(completed),
                expected_revision:completed.session_revision,attempt_id:pending.attempt_id,
                attempt_started_at:pending.attempt_started_at,attempt_seq:pending.attempt_seq,locale:"en",
              })}),{
              authorize:input=>authorizePersonalFeatureRetry({...input,assertRateLimitFn:async()=>({ok:true}),
                ...(legacy?{requireAuthoritativeSessionFn:async()=>({...head,interview_preview:undefined})}:{})}),
              generate:async(input)=>{
                assert.equal(input.source_turn_id,pair.userId);
                throw new Error("offline_manual_failure");
              },
            });
          assert.equal((await postAnalysis(pair.assistantId)).status,403);
          const denied=await postAnalysis(mid);
          assert.equal(denied.status,403);
          assert.equal((await denied.json()).reason,"analysis_version_mismatch");
          // Previous manual retry positive control applies to pre-checkpoint records only.
          const response=await postAnalysis(mid,true);
          const event=await response.json();
          assert.equal(event.reason,"offline_manual_failure",JSON.stringify(event));
          assert.equal(event.assistant_message_id,mid);
          assert.equal(event.session_cas_written,false);
          assert.equal((await requireAuthoritativeSession(completed.session_id)).revision,completed.session_revision);
          console.log("PFA_MANUAL_GATE",event.type,event.session_cas_written);
        }
        console.log("PFA_RETRY",chain.ids.length,(await current())?.status);
        console.log("RETRY_OK",retryProbe,completed.session_revision,requests.length);
        return;
      }
      if (contextProbe) {
        await post(contextInput);
        const msg=lastAssistant(session)!;
        assert.equal(requests.length,1);
        assert.equal(await button(),null);
        if (repeated && alternateProbe!=="repair") {
          assert.equal(msg.meta?.m1_ask_error,"business_result_illegal");
          assertNoBusinessSeed(session,"repeat_context");
          assert.ok(msg.content.includes(contextTurn.acknowledgment),msg.content);
          assert.equal(msg.meta?.di2_authorized_ask_displayed,false);
          assert.equal(msg.meta?.di2_natural_reply_displayed,true);
          assert.equal(msg.options?.length??0,0);
          assert.ok(!msg.content.includes(contextTurn.next.question));
        } else {
          assert.deepEqual(repairs,alternateProbe==="repair"?["question"]:[]);
          const expected=alternateProbe==="valid" || alternateProbe==="repair"?backup:contextTurn;
          assert.equal(msg.content,contextTurn.acknowledgment+"\n\n"+expected.next.question);
          assert.deepEqual(msg.options,expected.suggestions.map(row=>row.complete_answer));
          assert.deepEqual(session.decision_understanding?.last_sent_question?.need_ids,[expected.next.need_id]);
          assert.equal(session.intake_answer_sources?.find(row=>row.turn_kind==="opening")?.volunteered_bindings?.length,2);
          assert.equal(msg.meta?.di2_authorized_ask_displayed,true);
          assert.equal(session.decision_understanding?.budget?.session_asked_count,1);
        }
        return;
      }
      if (familyReplay) {
        await post(familyInput);
        if(editProbe==="care") {
          const before=session;
          await post(careInput);
          const msg=lastAssistant(session)!;
          assert.ok(msg.meta?.di2_authorized_ask_displayed);
          assert.ok(msg.content.includes(careAspect));
          assert.deepEqual(msg.options,careReplies.map(x=>x.complete_answer));
          assert.deepEqual(session.decision_context?.reality_facts,before.decision_context?.reality_facts);
          assert.equal(projectDecisionUnderstandingBox(session).progress_percent,projectDecisionUnderstandingBox(before).progress_percent);
          assert.equal(session.messages.at(-2)?.content,careInput);
          assert.equal(requests.length,2);
          return;
        }
        const msg = lastAssistant(session)!;
        assert.equal(msg.content,familyTurn.acknowledgment+"\n\n"+familyTurn.next.question);
        assert.equal(msg.meta?.di2_natural_reply_displayed,true);
        assert.equal(session.decision_understanding?.budget?.session_asked_count,1);
        assert.deepEqual(session.decision_understanding?.last_sent_question?.need_ids,[familyTurn.next.need_id]);
        assert.deepEqual(msg.options,familyTurn.suggestions.map(row=>row.complete_answer));
        assert.equal(msg.meta?.di2_authorized_ask_displayed,true);
        assert.equal(session.decision_understanding?.last_sent_question?.question_text,familyTurn.next.question);
        for(const item of familyTurn.volunteered_evidence) {
          assert.equal(session.decision_context!.reality_facts.filter(row=>
            row.statement===item.source_quote && row.status==="unverified" && !row.user_confirmed).length,1);
        }
        assert.equal(await button(),null);
        assert.equal(requests.length,1);
        const opening=session.intake_answer_sources?.find(row=>row.turn_kind==="opening");
        assert.equal(opening?.raw_user_statement,familyInput);
        assert.equal(opening?.volunteered_bindings?.length,familyTurn.volunteered_evidence.length);
        for (const row of opening!.volunteered_bindings!) {
          assert.equal(familyInput.slice(row.source_start,row.source_end),row.source_quote);
        }
        const first=session.decision_understanding!.last_sent_question!;
        const chosen=msg.options![1];
        await post(chosen);
        const record=session.intake_answer_sources?.find(row=>row.turn_kind==="ordinary_answer");
        assert.equal(record?.sent_question_id,first.plan_id);
        assert.deepEqual(record?.authorized_need_ids,[familyTurn.next.need_id]);
        assert.equal(record?.raw_user_statement,chosen);
        assert.equal(session.decision_context!.reality_facts.filter(row=>row.statement===chosen &&
          row.source_turn_id===record?.source_turn_id && !row.user_confirmed).length,1);
        assert.deepEqual(session.intake_answer_sources?.find(row=>row.turn_kind==="opening"),opening);
        assert.equal(requests.length,2);
        assert.equal(session.decision_understanding?.budget?.session_asked_count,2);
        assert.equal(await button(),null);
        return;
      }
      if (contractProbe) {
        await post(schoolInput);
        const msg = lastAssistant(session)!;
        assert.equal(msg.content,schoolTurn.acknowledgment+"\n\n"+schoolTurn.next.question);
        assert.deepEqual(msg.options,schoolTurn.suggestions.map(o=>o.complete_answer));
        const beforeSecond=session;
        if(editProbe) {
          const noisy=editProbe==="noise" || editProbe==="offtopic";
          await post(noisy?(editProbe==="noise"?"g%^&/z*4098":"Tell me a joke about cats."):editedStatement);
          const answer=lastAssistant(session)!;
          assert.deepEqual(repairs,[]);
          console.log("EDIT",answer.meta?.m1_outcome,answer.content,answer.options);
          assert.ok(!answer.meta?.m1_fail_closed);
          if(noisy) {
            assert.equal(answer.meta?.m1_outcome,"intake_warned");
            assert.match(answer.content,editProbe==="noise"?/enter your answer again/:/focus on this question/);
            assert.ok(answer.content.includes(schoolTurn.next.question));
            assert.equal(session.intake_protection?.last_kind,editProbe==="noise"?"invalid_unusable":"invalid_off_topic");
            assert.equal(budgetAsked(session),budgetAsked(beforeSecond));
            assert.deepEqual(session.decision_context?.reality_facts,beforeSecond.decision_context?.reality_facts);
            if (repeatInvalid) {
              const {deriveActiveComposerOptions}=await import("../lib/poju/composer-options");
              const {filterVisibleChatMessages}=await import("../lib/poju/chat-transcript-messages");
              for (const streak of [1,2]) {
                if (streak===2) await post(editProbe==="noise"?"#%~&^(*":"Can we discuss another subject?");
                const warning=lastAssistant(session)!;
                assert.equal(warning.meta?.m1_outcome,"intake_warned");
                assert.equal(session.intake_protection?.invalid_streak,streak);
                assert.ok(warning.content.endsWith(schoolTurn.next.question));
                if(streak===2) assert.match(warning.content,/later/);
                assert.deepEqual(session.decision_understanding?.last_sent_question,beforeSecond.decision_understanding?.last_sent_question);
                assert.equal(budgetAsked(session),budgetAsked(beforeSecond));
                assert.deepEqual(session.decision_context,beforeSecond.decision_context);
                assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,schoolTurn.next.question);
                assert.equal(projectDecisionUnderstandingBox(session).progress_percent,projectDecisionUnderstandingBox(beforeSecond).progress_percent);
                const chips=deriveActiveComposerOptions({visibleMessages:filterVisibleChatMessages(session),composerLocked:false,
                  sending:false,understandingGatePending:false,deliveryConfirmPending:false});
                assert.deepEqual(chips,msg.options);
                console.log("QA14",streak,requests.length,budgetAsked(session),chips?.length);
                if(streak===2) await post(chips![0]);
              }
              assert.equal(session.intake_protection?.invalid_streak,0);
              assert.equal(requests.length,4);
              assert.equal(session.decision_context!.reality_facts.filter(f=>f.statement===schoolAnswer).length,1);
              assert.ok(lastAssistant(session)!.content.includes(schoolFollowup.next.question));
              assert.deepEqual(repairs,[]);
              if (replayMax) {
                await capture.sse_collect;
                held.release();
                await Promise.all(drains);
                assert.equal(pfaCalls,1);
                assert.deepEqual(events.slice(1).map(x=>x.evidence.analysis),[[],[],[]]);
              }
              console.log("QA14_RESUMED",budgetAsked(session),pfaCalls);
            }
            return;
          }
          assert.ok(answer.meta?.di2_authorized_ask_displayed);
          assert.ok(session.pending_intake_control);
          assert.ok(answer.content.includes(editProbe==="missing"?schoolTurn.next.question:editedAspect));
          if (process.argv.includes("--qa12-aspect")) {
            assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,editedAspect);
          }
          assert.deepEqual(answer.options,(editProbe==="missing"?schoolTurn.suggestions:editedChoices).map(x=>x.complete_answer));
          assert.deepEqual(session.decision_context?.reality_facts,beforeSecond.decision_context?.reality_facts);
          assert.deepEqual(session.decision_context?.constraints,beforeSecond.decision_context?.constraints);
          assert.equal(projectDecisionUnderstandingBox(session).progress_percent,projectDecisionUnderstandingBox(beforeSecond).progress_percent);
          assert.equal(requests.length,2);
          if(editProbe==="ambiguous") {
            await post(answer.options![0]);
            assert.equal(requests.at(-1),"pending_control");
            if (replayMax) {
              await capture.sse_collect;
              held.release();
              await Promise.all(drains);
              assert.equal(pfaCalls,1);
              assert.deepEqual(events.slice(1).map(x=>x.evidence.analysis),[[],[]]);
              console.log("QA12 clarification and selection skipped PFA");
            }
            assert.equal(requests.length,3);
            assert.equal(session.decision_understanding?.last_sent_question?.question_text,timelinePrompt.question);
            assert.deepEqual(lastAssistant(session)?.options,timelineReplies.map(row=>row.value));
            assert.equal(session.decision_context?.reality_facts.filter(f=>f.statement===answer.options![0]).length,1);
          }
          return;
        }
        const proto=IDBObjectStore.prototype;
        const put=proto.put;
        if (fault) proto.put=function(this:IDBObjectStore,value,key) {
          if (this.name==="turns" && value.revision===3 &&
            ((fault==="promote" && value.committed) ||
             (fault==="prepare" && !value.committed && !failures))) {
            failures++;
            throw quota();
          }
          return put.call(this,value,key);
        };
        try {
          const interrupted=fault==="before-cas" || fault==="lost-receipt";
          if(interrupted) {
            await assert.rejects(post(msg.options![0]),/preview_reload_required/);
            assert.equal(failures,2);
            assert.equal((await requireAuthoritativeSession(session.session_id)).revision,
              fault==="before-cas"?2:3);
          } else await post(msg.options![0]);
          if (fault) {
            assert.equal(retries,fault==="prepare"?1:0);
            assert.ok(failures>0);
            storage.clear();
            // Simulate reload: discard all JS identities, preserving only the IndexedDB database.
            const path=require.resolve("../lib/poju/session-authority/preview-checkpoint");
            const cached=require.cache[path];
            delete require.cache[path];
            const checkpoint=require(path) as typeof import("../lib/poju/session-authority/preview-checkpoint");
            if(cached) require.cache[path]=cached;
            assert.notEqual(checkpoint.recoverCheckpoint,recoverCheckpoint);
            assert.equal(checkpoint.hasCheckpoint(session.session_id),false);
            const restored=await checkpoint.recoverCheckpoint(beforeSecond);
            assert.equal(checkpoint.hasCheckpoint(session.session_id),true);
            assert.ok(restored?.session);
            assert.equal(restored.retryAssistant,undefined);
            if(interrupted) assert.equal(restored.wasPending,true);
            if(interrupted) {
              session=restored.session;
              revision=restored.session.session_revision!;
              assert.equal(session.messages.at(-2)?.content,msg.options![0]);
            }
            const visible=await checkpoint.mirrorVerifiedCheckpoint(restored.session,async()=>{throw quota();});
            assert.deepEqual(visible.messages,session.messages);
            assert.deepEqual(visible.decision_understanding,session.decision_understanding);
            await assert.rejects(checkpoint.mirrorVerifiedCheckpoint(restored.session,async()=>{
              throw new Error("owner_mismatch");
            }),/owner_mismatch/);
            assert.equal(restored?.session?.session_revision,3);
            assert.deepEqual(lastAssistant(restored!.session!),lastAssistant(session));
            assert.equal((await requireAuthoritativeSession(session.session_id)).revision,3);
            assert.ok(await checkpoint.checkpointForTurn(session.session_id,3));
            await assert.rejects(checkpoint.checkpointForTurn(session.session_id,2),/reload_required/);
            assert.equal(requests.length,2);
            console.log("CHECKPOINT_QUOTA",{fault,failures,retries,revision,calls:requests.length});
          }
        } finally { proto.put=put; }
        if (postWrite==="degrade") {
          const saved=lastAssistant(session)!;
          assert.match(saved.content,/Add a relevant detail/);
          assert.equal(await button(),null);
          const detail=schoolFollowup.suggestions[1].complete_answer;
          await post(detail);
          assert.equal(revision,4);
          assert.deepEqual(repairs,["question"]);
          assert.equal(requests.length,3);
          assert.equal(budgetAsked(session),2);
          assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,staleFollowupForTiming.next.question);
          assert.deepEqual(lastAssistant(session)?.options,staleFollowupForTiming.suggestions.map(o=>o.complete_answer));
          for(const text of [schoolAnswer,detail]) {
            assert.equal(session.decision_context!.reality_facts.filter(f=>f.statement===text && !f.user_confirmed).length,1,text);
          }
          assert.equal(await button(),null);
          return;
        }
        if (postWrite && postWrite!=="valid" && postWrite!=="prefer-primary" && postWrite!=="correct" && postWrite!=="malformed") {
          assert.equal(requests.length,2);
          return;
        }
        const following = lastAssistant(session)!;
        assert.equal(following.content,schoolFollowup.acknowledgment+"\n\n"+schoolFollowup.next.question);
        assert.deepEqual(following.options,schoolFollowup.suggestions.map(o=>o.complete_answer));
        assert.equal(session.decision_context!.reality_facts.filter(f=>f.statement===schoolAnswer && !f.user_confirmed).length,1);
        assert.equal(requests.length,2);
        if (postWrite==="valid") {
          const selected = following.options![1];
          await post(selected);
          assert.equal(requests.length,3);
          assert.ok(lastAssistant(session)?.content.includes(staleFollowupForTiming.next.question));
          assert.equal(session.decision_context!.reality_facts.filter(f =>
            f.statement===selected && !f.user_confirmed &&
            f.fact_roles?.some(code => code==="option" || code.endsWith("/role/option"))).length,1);
        }
        return;
      }
      await post(fixture.MARCUS_PUBLIC_FIRST);
      if (replayQuality) {
        const turns=[lastAssistant(session)!];
        console.log("Q3_FIRST",turns[0].content,turns[0].options);
        await post(turns[0].options![0]);
        turns.push(lastAssistant(session)!);
        console.log("Q3_SECOND",turns[1].content,turns[1].options);
        assert.equal(turns[0].options![0],max3Second.answer.changes[0].source_quote);
        assert.equal(turns[1].options![1],max3Second.suggestions[1].value);
        await post(turns[1].options![1]+(edited ? " Depending on the terms." : ""));
        turns.push(lastAssistant(session)!);
        console.log("Q3_THIRD",turns[2].content,turns[2].options);
        if (edited) return;
        assert.match(turns[0].content.split("\n")[0],/Austin.*Chicago/);
        assert.match(turns[1].content.split("\n")[0],/career growth first/);
        assert.equal(turns[0].options![2],max3First.suggestions[2].value);
        for (const value of [turns[0].options![0],turns[1].options![1]]) {
          assert.equal(session.decision_context!.reality_facts.filter(f=> f.statement===value && !f.user_confirmed).length,1);
        }
        for(const turn of turns.slice(0,2)){
          assert.equal((turn.content.match(/[?？]/g)??[]).length,1);
          assert.equal(turn.options?.length,3);
          assert.ok(!/[一-鿿]/.test(turn.content));
        }
        return;
      }
      const openingAsk = session.decision_understanding?.last_sent_question;
      if (replayMax) {
        const facts=session.decision_context?.reality_facts ?? [];
        const reply=lastAssistant(session)!;
        console.log("MAX2",JSON.stringify({content:reply.content,roles:facts.map(x=>[x.fact_roles,x.verification_level]),ask:openingAsk?.need_ids,options:reply.options?.length}));
        assert.equal(openingAsk?.question_text,maxOpening.next.question);
        assert.ok(reply.content.includes(maxOpening.reply));
        assert.equal(reply.options?.length,3);
        assert.equal(requests.length,1);
        assert.equal(await button(),null);
        const box=session.messages.find(m=>m.role==="user")?.meta?.decision_understanding_box;
        assert.ok(box?.current_understanding && box.progress_percent && box.already_understood.length);
        for (const [idx,row] of maxOpening.volunteered_evidence.entries()) {
          assert.ok(fixture.MARCUS_PUBLIC_FIRST.includes(row.source_quote));
          const fact=facts.find(x=>x.statement===row.source_quote);
          if (idx===1 || idx===4) assert.equal(fact,undefined);
          else assert.equal(fact?.verification_level,idx===3?"user_estimate":"user_asserted");
        }
        const firstDrain=capture.sse_collect!;
        await waitWithWatchdog(triggered.promise,"first_reading_after_cas");
        assert.equal(pfaCalls,1);
        assert.equal(events[0].evidence.primary?.session_revision,2);
        assert.equal(events[0].evidence.analysis[0]?.type,"personal_analysis_pending");
        await post(ordinaryAnswerForPending(pendingFromSession(session)).statement);
        await capture.sse_collect;
        assert.equal(events[1].evidence.primary?.session_revision,3);
        assert.equal(events[0].evidence.analysis.length,1);
        held.release();
        await firstDrain;
        for (const stream of drains) assert.ok((await stream).includes("interview_candidate"));
        assert.equal(pfaCalls,1);
        assert.deepEqual(events[1].evidence.analysis,[]);
        for(const [idx,{evidence}] of events.slice(0,1).entries()){
          const [pending,completed]=evidence.analysis;
          assertAvailablePfaEvent({event:completed,sourceTurnId:"local_turn_"+idx,
            expectedPlain:Object.values(reading).join("\n\n"),
            assistantMessageId:lastAssistant(evidence.primary!.session)!.client_id!,attemptId:pending.attempt_id});
          assert.ok(isPlainObject(completed.artifact));
          assert.equal(completed.artifact.attempt_id,pending.attempt_id);
          assert.equal(completed.artifact.session_id,session.session_id);
          assert.equal(completed.artifact.source_turn_id,"local_turn_"+idx);
        }
        console.log("MAX2 primary rev2, rev3 before first reading; single attempt matched");
        return;
      }
      assert.ok(openingAsk && lastAssistant(session)?.meta?.di2_authorized_ask_displayed);
      assert.equal(lastAssistant(session)?.meta?.di2_natural_reply_displayed,true);
      const verified = assertOpeningVolunteeredBindings({session,sourceTurnId:"local_turn_0",
        statement:fixture.MARCUS_PUBLIC_FIRST,minCount:3});
      assert.equal(verified.length,3);
      const stamp = session.messages.find(m=>m.role==="user")?.meta?.decision_understanding_box;
      assert.ok(stamp && stamp.current_intake_layer);
      assert.equal(stamp.progress_percent,session.decision_understanding?.readiness_progress?.percent);
      assert.equal(stamp.formal_question_sent,openingAsk.question_text);
      console.log("FAST opening",stamp.progress_percent,stamp.current_intake_layer,verified.length);
      while (session.decision_understanding?.last_sent_question && revision < 10) {
        assert.equal(await button(),null);
        if (firmness && pendingFromSession(session).fact_role_codes.some(role=>role.endsWith("/hard_constraint"))) {
          await post(roughLimit);
          const msg=lastAssistant(session)!;
          const sent=session.decision_understanding?.last_sent_question!;
          const item=session.pending_answer_resolution?.unresolved_items[0];
          const {deriveActiveComposerOptions}=await import("../lib/poju/composer-options");
          const {filterVisibleChatMessages}=await import("../lib/poju/chat-transcript-messages");
          const chips=deriveActiveComposerOptions({visibleMessages:filterVisibleChatMessages(session),composerLocked:false,
            sending:false,understandingGatePending:false,deliveryConfirmPending:false});
          console.log("LIMIT",msg.content, chips, item?.reason);
          assert.equal(item?.reason,"estimated_constraint_not_persistable");
          assert.equal(projectDecisionUnderstandingBox(session).formal_question_sent,sent.question_text);
          assert.equal(projectDecisionUnderstandingBox(session).current_focus_label,sent.question_text);
          assert.equal(sent.plan_id,msg.meta?.di2_authorized_ask_plan_id);
          assert.equal(msg.content,limitLead+"\n\n"+sent.question_text);
          assert.ok(sent.question_text.includes(roughLimit));
          assert.doesNotMatch(sent.question_text,/1\. |2\. |3\. /);
          assert.equal(chips?.length,3);
          assert.equal(msg.meta?.di2_natural_reply_displayed,true);
          assert.deepEqual(chips,["A definite limit","My estimate","I can’t tell yet"]);
          const choice=firmness==="mismatch" || firmness==="outside" ? 1 : ["confirm_constraint","keep_estimate","still_uncertain"].indexOf(firmness);
          await post(chips![choice]);
          const facts=session.decision_context!.reality_facts.filter(f=>f.statement===roughLimit);
          const constraints=session.decision_context!.constraints.filter(c=>c.statement===roughLimit);
          console.log("BOUND",facts.map(f=>f.verification_level),constraints.length,lastAssistant(session)?.content);
          assert.equal(requests.at(-1),"pending_answer");
          assert.equal(requests.length,4);
          if (firmness==="mismatch") {
            assert.equal(facts.length+constraints.length,0);
            assert.equal(session.pending_answer_resolution?.resolving_item_id,item.item_id);
            assert.ok(e2dPendingActive(session));
            assert.ok(!lastAssistant(session)?.content.includes(timelinePrompt.question));
            return;
          }
          if (firmness==="outside") {
            assert.equal(constraints.length,0);
            assert.equal(facts[0]?.verification_level,"user_estimate");
            assert.ok(!lastAssistant(session)?.content.includes(timelinePrompt.question));
            assert.ok(!lastAssistant(session)?.options?.length);
            return;
          }
          assert.equal(lastAssistant(session)?.content,"That distinction matters for your planning.\n\n"+timelinePrompt.question);
          assert.deepEqual(lastAssistant(session)?.options,timelineReplies.map(row=>row.value));
          assert.equal(constraints.length,choice===0?1:0);
          assert.ok([...facts,...constraints].every(row=>row.source_turn_id===item.source_turn_id &&
            row.status!=="confirmed" && !row.user_confirmed));
          if (choice===2) assert.equal(facts.length,0);
          if (choice===1) assert.equal(facts.length,1);
          assert.equal(await button(),null);
          assert.equal(facts.filter(f=>f.verification_level==="user_estimate"&&!f.user_confirmed).length,choice===1?1:0);
          assert.ok(!e2dPendingActive(session));
          return;
        }
        await post(ordinaryAnswerForPending(pendingFromSession(session)).statement);
      }
      assert.equal(revision,9);
      const secondFacts = session.decision_context!.reality_facts.filter(
        row=>row.source_turn_id==="local_turn_1");
      assert.equal(secondFacts.length,1);
      if (reviewProbe) {
        assert.deepEqual(repairs,[]);
        const src=session.intake_answer_sources?.find(r=>r.source_turn_id==="local_turn_1");
        assert.ok(src);
        assert.equal(src.volunteered_bindings?.length ?? 0,0);
      }
      assert.equal(secondFacts[0].statement,"cost stable income and career development opportunities");
      const {sessionToPojuChatMessages}=await import("../lib/poju/chat-transcript-messages");
      const bubbles=sessionToPojuChatMessages({session,deliveryPageActive:false,paintPendingUser:null});
      assert.equal(bubbles.at(-1)?.id,lastAssistant(session)?.client_id);
      assert.equal(bubbles.at(-1)?.content,lastAssistant(session)?.content);
      const old = await button();
      assert.ok(old);
      if(reviewProbe) assert.equal(projectDecisionUnderstandingBox(session).progress_percent,100);
      duringEdit=async()=>{
        assert.equal((await click(old)).ok,false);
        assert.equal((await requireAuthoritativeSession(session.session_id)).interview_preview?.editing,true);
      };
      const {journey}=await import("../lib/poju/dilemma-journey");
      const phase=()=>journey(session,true,true);
      if(reviewProbe) assert.equal(phase().current,6);
      await post(E3B2A_BOUND_VAGUE_STATEMENT);
      if(reviewProbe) assert.equal(phase().current,5);
      assert.equal(duringEdit,undefined);
      assert.ok(e2dPendingActive(session));
      assert.equal(await button(),null);
      assert.equal((await click(old)).ok,false);
      await post(E3B2A_RECOVERY_ANSWER);
      assert.equal(requests.at(-1),"pending_answer");
      assert.equal(e2dPendingActive(session),false);
      const recovered = await button();
      assert.ok(recovered);
      assert.notEqual(old.confirmation_action_id,recovered.confirmation_action_id);
      correctionId = session.decision_context?.reality_facts.find(f=>
        f.fact_roles?.some(role=>role==="desired_outcome" || role===E3B1_OUTCOME_ROLE))?.fact_id ?? "";
      assert.ok(correctionId);
      await post(E3B1_CORRECTION_STATEMENT);
      assert.equal(session.intake_answer_sources?.at(-1)?.interpretation?.model, "openai/gpt-6-luna");
      const latest = await button();
      assert.ok(latest);
      assert.ok(lastAssistant(session)?.content?.includes(E3B1_CORRECTION_QUOTE));
      if (reviewProbe) {
        assert.equal(projectDecisionUnderstandingBox(session).progress_percent,100);
        assert.ok(lastAssistant(session)?.content.includes("Review your decision details"));
        assert.ok(!lastAssistant(session)?.options?.length);
        const du = session.decision_understanding!;
        assert.deepEqual(du.review_decision?.not_material,[]);
        assert.equal(du.readiness_progress?.collected_count,12);
        assert.equal(du.readiness_progress?.total_count,12);
        const {parseReadingBlocks}=await import("../lib/reading/parse-reading-blocks");
        const blocks=parseReadingBlocks(lastAssistant(session)!.content);
        assert.ok(blocks.some(b=>b.type==="ul" && b.items.includes(E3B2A_BOUND_VAGUE_QUOTE)));
        assert.ok(blocks.some(b=>b.type==="ul" && b.items.includes(E3B1_CORRECTION_QUOTE)));
        assert.deepEqual(phase(),{done:[true,true,true,true,true,false],current:6});
        console.log("QA18_FU_REVIEW 6->5->6",phase());
        console.log("QA16_UPDATED",du.readiness_progress,lastAssistant(session)?.content);
      }
      assert.equal((await click(recovered)).ok,false);

      const outcome = await click(latest);
      assert.equal(outcome.schema,"m2.2-eight-page-v1");
      const resumed=await recoverCheckpoint(session);
      assert.equal(resumed?.schema,outcome.schema);
      assert.equal(resumed?.session,undefined);
      assert.equal(dropped,1);
      const journal=await (await import("idb")).openDB("poju-preview-intake-v1",1);
      const [entry]=await journal.getAll("turns");
      journal.close();
      const finalSession=JSON.parse(require("node:zlib").gunzipSync(
        Buffer.from(entry.ticket.split(".")[1],"base64url")).toString()).session;
      if (reviewProbe) {
        assert.deepEqual(finalSession.dilemma_analysis,session.dilemma_analysis);
        const frozen=journey(finalSession,true,true);
        console.log("QA18_FU_FREEZE",finalSession.decision_context?.status,frozen);
        assert.equal(frozen.current,6);
        assert.equal(frozen.done[5],false);
        assert.deepEqual(journey({...finalSession,main_delivery_done:true},true,true),{done:Array(6).fill(true),current:0});
      }
      const final={decisionContext:finalSession.decision_context};
      assert.equal(final.decisionContext.status,"final");
      const frozenFacts = final.decisionContext.reality_facts;
      const clarified = frozenFacts.filter(f => f.source_turn_id === "local_turn_8");
      assert.equal(clarified.length,1);
      assert.equal(clarified[0]?.statement,E3B2A_BOUND_VAGUE_QUOTE);
      assert.equal(clarified[0]?.user_confirmed,true);
      assert.equal(frozenFacts.find(f=>f.fact_id===correctionId)?.user_confirmed,false);
      assert.equal(frozenFacts.find(f=>f.source_turn_id==="local_turn_10")?.user_confirmed,true);
      assert.equal((await click(latest)).ok,false);
      const head = await requireAuthoritativeSession(session.session_id);
      assert.equal(head.revision,revision+1);
      assert.equal(requests.length,revision-1);
      console.log("ASTRA handoff",JSON.stringify({revision:head.revision,
        schema:outcome.schema,calls:requests.length,live:0,lostResponse:dropped}));
    });
  } finally {
    if (storageDescriptor) Object.defineProperty(globalThis,"localStorage",storageDescriptor);
    else Reflect.deleteProperty(globalThis,"localStorage");
    require.cache[baseAuth]!.exports=oldAuth;
    require.cache[baseKV]!.exports=oldKV;
    held.release();
    delete process.env.OPENROUTER_API_KEY;
    clean();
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
  if (process.argv.includes("--preview-interview-smoke")) {
    try {
      await runPreviewInterviewSmoke();
    } finally {
      await fixture.restoreDi21DateClock();
    }
    return;
  }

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
        const failedBox = result.session.messages.filter(m=>m.role==="user").at(-1)?.meta?.decision_understanding_box;
        assert.ok(failedBox);
        assert.equal(failedBox.formal_question_sent,null);
        assert.equal(failedBox.progress_percent,prepared.session.decision_understanding?.readiness_progress?.percent);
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
          const stopped = result.session.messages.find(m=>m.role==="user")?.meta?.decision_understanding_box;
          assert.equal(stopped?.progress_percent,0);
          assert.equal(stopped?.formal_question_sent,null);
          assert.equal(stopped?.already_understood.length,0);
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

    await check("e3b1_r1_legal_past_attempt_supplement_updates_summary", async () => {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter),
        capture,
        async () => {
        const ready = await e3b1ReadyMarcus({
          label: "e3b1_r1",
          capture,
          adapter,
        });
        const review = ready.inspected.summary!.ok
          ? ready.inspected.summary!.review
          : null;
        assert.ok(review, "e3b1_r1: current D2 summary required");
        const references = buildFinalReviewEditReferences({
          session: ready.trajectory.session,
          review: review!,
          d1Authenticated: true,
        });
        const openPastAttempt = references.filter(
          (row) =>
            row.kind === "open_need" &&
            row.need_id === E3B1_PAST_ATTEMPT_NEED &&
            row.dir_id === "DIR-PAST-ATTEMPTS" &&
            row.fact_role === "past_attempt" &&
            row.role_code === E3B1_PAST_ATTEMPT_ROLE,
        );
        if (openPastAttempt.length !== 1) {
          e2dBlock("e3b1_precondition_blocked", {
            reason: "canonical_past_attempt_open_need_not_unique",
            references,
            open_past_attempt: openPastAttempt,
          });
        }
        const offsets = fixture.quoteOffsetsAgainstTrimmed(
          E3B1_SUPPLEMENT_STATEMENT,
          E3B1_SUPPLEMENT_QUOTE,
        );
        reviewPlan.current = {
          kind: "supplement",
          statement: E3B1_SUPPLEMENT_STATEMENT,
          quote: E3B1_SUPPLEMENT_QUOTE,
          role: E3B1_PAST_ATTEMPT_ROLE,
        };
        const beforeE1 = capture.e1_calls;
        const beforeFacts = factCount(ready.trajectory.session);
        let result: Awaited<ReturnType<typeof submitE3AFollowup>> | null = null;
        let thrown: unknown = null;
        try {
          result = await e3b1SubmitReviewFollowup({
            adapter,
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: E3B1_SUPPLEMENT_STATEMENT,
            clientTurnId: "e3b1_r1_supplement",
            capture,
          });
        } catch (err) {
          thrown = err;
        }
        const after = result?.session ?? null;
        const asr = after
          ? (after.intake_answer_sources ?? []).find(
              (row) => row.source_turn_id === "e3b1_r1_supplement",
            )
          : null;
        const newFact = after
          ? (after.decision_context?.reality_facts ?? []).find(
              (row) =>
                row.source_turn_id === "e3b1_r1_supplement" &&
                row.statement === E3B1_SUPPLEMENT_QUOTE,
            )
          : null;
        console.log(
          `E3B1_R1 ${JSON.stringify({
            ready_revision: ready.trajectory.revision,
            ready_summary: e3b1SummarySnap(ready.inspected.summary),
            authorization: openPastAttempt,
            source: {
              statement: E3B1_SUPPLEMENT_STATEMENT,
              quote: E3B1_SUPPLEMENT_QUOTE,
              source_start: offsets.source_start,
              source_end: offsets.source_end,
              role: "past_attempt",
            },
            isolation: e3b1IsolationSnap({
              before: ready.trajectory.session,
              after,
              capture,
              beforeE1,
              thrown,
            }),
            asr: asr
              ? {
                  turn_kind: asr.turn_kind,
                  raw_user_statement: asr.raw_user_statement,
                  final_review_update: asr.final_review_update ?? null,
                  locators: asr.interpretation?.writes ?? [],
                }
              : null,
            new_fact: newFact
              ? {
                  fact_id: newFact.fact_id,
                  statement: newFact.statement,
                  fact_roles: [...(newFact.fact_roles ?? [])],
                  related_dir_ids: [...(newFact.related_dir_ids ?? [])],
                }
              : null,
            bytes: e3b1CallBytes(capture),
            caller: {
              e1_delta: capture.e1_calls - beforeE1,
              old_primary_calls: capture.old_primary_calls,
              provider: capture.last_e1_provider,
            },
            history_prefix_kept: after
              ? e3b1HistoryPrefixKept(ready.trajectory.session, after)
              : false,
          })}`,
        );
        const afterInspect = after && result
          ? await inspectE3ARound({
              session: after,
              revision: result.session_revision,
              label: "e3b1_r1_after",
            })
          : null;
        console.log(
          `E3B1_R1_AFTER ${JSON.stringify({
            after_summary: e3b1SummarySnap(afterInspect?.summary),
          })}`,
        );
        assert.equal(thrown, null, "e3b1_r1: supplement POST must complete");
        assert.ok(result, "e3b1_r1: supplement must return a route result");
        assert.equal(result?.ok, true);
        assertRealRoute(capture);
        assert.equal(capture.e1_calls, beforeE1 + 1);
        assert.equal(capture.old_primary_calls, 0);
        assert.ok(after, "e3b1_r1: supplement must return a session");
        assert.equal(factCount(after!), beforeFacts + 1);
        assert.ok(newFact, "e3b1_r1: past_attempt fact must be written");
        assert.equal(
          (newFact?.fact_roles ?? []).some(
            (role) => fixture.bareLightInterviewRole(role) === "past_attempt",
          ),
          true,
        );
        assert.ok(asr, "e3b1_r1: dedicated review ASR required");
        assert.equal(asr?.turn_kind, "final_review_update");
        assert.equal(asr?.raw_user_statement, E3B1_SUPPLEMENT_STATEMENT);
        assert.equal(asr?.final_review_update?.operation, "supplement");
        const locator = (asr?.interpretation?.writes ?? [])
          .flatMap((write) => write.locators)
          .find((row) => row.source_quote === E3B1_SUPPLEMENT_QUOTE);
        assert.ok(locator, "e3b1_r1: supplement locator required");
        assert.equal(locator?.located_start, offsets.source_start);
        assert.equal(locator?.located_end, offsets.source_end);
        assert.equal(
          E3B1_SUPPLEMENT_STATEMENT.slice(
            offsets.source_start,
            offsets.source_end,
          ),
          E3B1_SUPPLEMENT_QUOTE,
        );
        assert.equal(afterInspect?.summary?.ok, true);
        assert.notEqual(
          afterInspect?.summary && afterInspect.summary.ok
            ? afterInspect.summary.review.review_id
            : null,
          review!.review_id,
        );
        assert.equal(
          Boolean(
            afterInspect?.summary &&
              afterInspect.summary.ok &&
              afterInspect.summary.review.evidence_refs.some(
                (row) =>
                  row.current && row.statement === E3B1_SUPPLEMENT_QUOTE,
              ),
          ),
          true,
          "e3b1_r1: updated summary must include the new past_attempt evidence",
        );
        assert.equal(
          lastAssistant(after!)?.content === E3A_POST_STOP_BOUNDARY,
          false,
        );
        assertZeroE3ASideEffects(after!, capture, "e3b1_r1");
        const server = await requireAuthoritativeSession(after!.session_id);
        assert.equal(server.revision, result!.session_revision);
        assert.equal(server.last_committed_turn_id, "e3b1_r1_supplement");
        assert.equal(server.revision, ready.trajectory.revision + 1);
        assert.equal(
          e3b1HistoryPrefixKept(ready.trajectory.session, after!),
          true,
        );
      });
    });

    await check("e3b1_r2_legal_desired_outcome_correction_updates_summary", async () => {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter),
        capture,
        async () => {
        const ready = await e3b1ReadyMarcus({
          label: "e3b1_r2",
          capture,
          adapter,
        });
        const review = ready.inspected.summary!.ok
          ? ready.inspected.summary!.review
          : null;
        assert.ok(review, "e3b1_r2: current D2 summary required");
        const references = buildFinalReviewEditReferences({
          session: ready.trajectory.session,
          review: review!,
          d1Authenticated: true,
        });
        const d1 = createCFinalReviewD1Capability();
        const priors = correctableFinalReviewPriorAnswers(
          ready.trajectory.session,
          "e3b1_r2_correction",
          d1,
        );
        const currentOutcomeEvidence = review!.evidence_refs.filter(
          (row) =>
            row.kind === "reality_fact" &&
            row.current &&
            row.roles.some(
              (role) =>
                fixture.bareLightInterviewRole(role) === "desired_outcome",
            ),
        );
        const correctionTargets = references.filter(
          (row) =>
            row.kind === "correction_target" &&
            row.fact_role === "desired_outcome" &&
            row.dir_id === "DIR-DEF-OUTCOME",
        );
        const priorOutcome = priors.filter(
          (row) => row.role_code === E3B1_OUTCOME_ROLE,
        );
        const uniqueIds = [
          ...new Set(
            correctionTargets
              .map((row) => row.fact_id)
              .filter((id): id is string => Boolean(id))
              .filter((id) =>
                currentOutcomeEvidence.some((evidence) => evidence.id === id),
              )
              .filter((id) =>
                priorOutcome.some((prior) => prior.fact_ids.includes(id)),
              ),
          ),
        ];
        if (uniqueIds.length !== 1) {
          e2dBlock("e3b1_precondition_blocked", {
            reason: "desired_outcome_correction_target_not_unique",
            current_outcome_evidence: currentOutcomeEvidence,
            correction_targets: correctionTargets,
            priors: priorOutcome,
            unique_ids: uniqueIds,
          });
        }
        const targetFactId = uniqueIds[0]!;
        const oldFact = (
          ready.trajectory.session.decision_context?.reality_facts ?? []
        ).find((row) => row.fact_id === targetFactId);
        assert.ok(oldFact, "e3b1_r2: unique desired_outcome fact required");
        const offsets = fixture.quoteOffsetsAgainstTrimmed(
          E3B1_CORRECTION_STATEMENT,
          E3B1_CORRECTION_QUOTE,
        );
        reviewPlan.current = {
          kind: "correction",
          statement: E3B1_CORRECTION_STATEMENT,
          quote: E3B1_CORRECTION_QUOTE,
          role: E3B1_OUTCOME_ROLE,
          targetFactId,
        };
        const beforeE1 = capture.e1_calls;
        let result: Awaited<ReturnType<typeof submitE3AFollowup>> | null = null;
        let thrown: unknown = null;
        try {
          result = await e3b1SubmitReviewFollowup({
            adapter,
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: E3B1_CORRECTION_STATEMENT,
            clientTurnId: "e3b1_r2_correction",
            capture,
          });
        } catch (err) {
          thrown = err;
        }
        const after = result?.session ?? null;
        const asr = after
          ? (after.intake_answer_sources ?? []).find(
              (row) => row.source_turn_id === "e3b1_r2_correction",
            )
          : null;
        const replacement = after
          ? (after.decision_context?.reality_facts ?? []).find(
              (row) =>
                row.source_turn_id === "e3b1_r2_correction" &&
                row.statement === E3B1_CORRECTION_QUOTE,
            )
          : null;
        const oldAfter = after
          ? (after.decision_context?.reality_facts ?? []).find(
              (row) => row.fact_id === targetFactId,
            )
          : null;
        console.log(
          `E3B1_R2 ${JSON.stringify({
            ready_revision: ready.trajectory.revision,
            ready_summary: e3b1SummarySnap(ready.inspected.summary),
            definition_desired_outcome:
              ready.trajectory.session.decision_context?.definition
                ?.desired_outcome ?? null,
            current_authorized_outcome: oldFact
              ? {
                  fact_id: oldFact.fact_id,
                  statement: oldFact.statement,
                  source_turn_id: oldFact.source_turn_id,
                }
              : null,
            projected_desired_outcome: review!.desired_outcome,
            authorization: {
              correction_targets: correctionTargets,
              priors: priorOutcome,
              unique_target_fact_id: targetFactId,
            },
            source: {
              statement: E3B1_CORRECTION_STATEMENT,
              quote: E3B1_CORRECTION_QUOTE,
              source_start: offsets.source_start,
              source_end: offsets.source_end,
            },
            isolation: e3b1IsolationSnap({
              before: ready.trajectory.session,
              after,
              capture,
              beforeE1,
              thrown,
            }),
            asr: asr
              ? {
                  turn_kind: asr.turn_kind,
                  raw_user_statement: asr.raw_user_statement,
                  final_review_update: asr.final_review_update ?? null,
                }
              : null,
            replacement: replacement
              ? {
                  fact_id: replacement.fact_id,
                  statement: replacement.statement,
                  corrects_fact_ids: [...(replacement.corrects_fact_ids ?? [])],
                }
              : null,
            old_fact_kept: Boolean(oldAfter),
            after_definition_desired_outcome:
              after?.decision_context?.definition?.desired_outcome ?? null,
            bytes: e3b1CallBytes(capture),
            caller: {
              e1_delta: capture.e1_calls - beforeE1,
              old_primary_calls: capture.old_primary_calls,
              provider: capture.last_e1_provider,
            },
            history_prefix_kept: after
              ? e3b1HistoryPrefixKept(ready.trajectory.session, after)
              : false,
          })}`,
        );
        const afterInspect = after && result
          ? await inspectE3ARound({
              session: after,
              revision: result.session_revision,
              label: "e3b1_r2_after",
            })
          : null;
        console.log(
          `E3B1_R2_AFTER ${JSON.stringify({
            after_summary: e3b1SummarySnap(afterInspect?.summary),
          })}`,
        );
        assert.equal(thrown, null, "e3b1_r2: correction POST must complete");
        assert.ok(result);
        assert.equal(result?.ok, true);
        assertRealRoute(capture);
        assert.equal(capture.e1_calls, beforeE1 + 1);
        assert.equal(capture.old_primary_calls, 0);
        assert.ok(after);
        assert.ok(replacement, "e3b1_r2: correction must write the replacement fact");
        assert.deepEqual(replacement?.corrects_fact_ids ?? [], [targetFactId]);
        assert.ok(oldAfter, "e3b1_r2: original desired_outcome fact must remain");
        assert.ok(asr, "e3b1_r2: dedicated review ASR required");
        assert.equal(asr?.turn_kind, "final_review_update");
        assert.equal(asr?.raw_user_statement, E3B1_CORRECTION_STATEMENT);
        assert.equal(asr?.final_review_update?.operation, "correction");
        assert.equal(afterInspect?.summary?.ok, true);
        const afterOutcome =
          afterInspect?.summary && afterInspect.summary.ok
            ? afterInspect.summary.review.desired_outcome
            : null;
        if (afterOutcome !== E3B1_CORRECTION_QUOTE) {
          console.log(
            `E3B1_R2_OUTCOME_DIAG ${JSON.stringify({
              definition:
                after?.decision_context?.definition?.desired_outcome ?? null,
              current_facts: (after?.decision_context?.reality_facts ?? [])
                .filter((row) =>
                  (row.fact_roles ?? []).some(
                    (role) =>
                      fixture.bareLightInterviewRole(role) === "desired_outcome",
                  ),
                )
                .map((row) => ({
                  fact_id: row.fact_id,
                  statement: row.statement,
                  corrects_fact_ids: [...(row.corrects_fact_ids ?? [])],
                })),
              projected: afterOutcome,
            })}`,
          );
        }
        assert.equal(
          afterOutcome,
          E3B1_CORRECTION_QUOTE,
          "e3b1_r2: regenerated summary must show the corrected desired outcome",
        );
        assert.notEqual(
          afterOutcome,
          review!.desired_outcome,
          "e3b1_r2: stale desired outcome must not remain the current conclusion",
        );
        assert.equal(
          lastAssistant(after!)?.content === E3A_POST_STOP_BOUNDARY,
          false,
        );
        assertZeroE3ASideEffects(after!, capture, "e3b1_r2");
        const server = await requireAuthoritativeSession(after!.session_id);
        assert.equal(server.revision, ready.trajectory.revision + 1);
        assert.equal(server.last_committed_turn_id, "e3b1_r2_correction");
        assert.equal(
          e3b1HistoryPrefixKept(ready.trajectory.session, after!),
          true,
        );
      });
    });

    await check("e3b1_r3_consecutive_updates_invalidate_prior_actions", async () => {
      const loaded = await e3b1LoadLiveReviewHandoff();
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter),
        capture,
        async () => {
        const ready = await e3b1ReadyMarcus({
          label: "e3b1_r3",
          capture,
          adapter,
        });
        const review = ready.inspected.summary!.ok
          ? ready.inspected.summary!.review
          : null;
        assert.ok(review, "e3b1_r3: current D2 summary required");
        const references = buildFinalReviewEditReferences({
          session: ready.trajectory.session,
          review: review!,
          d1Authenticated: true,
        });
        const openPastAttempt = references.filter(
          (row) =>
            row.kind === "open_need" &&
            row.need_id === E3B1_PAST_ATTEMPT_NEED &&
            row.dir_id === "DIR-PAST-ATTEMPTS" &&
            row.fact_role === "past_attempt" &&
            row.role_code === E3B1_PAST_ATTEMPT_ROLE,
        );
        const d1 = createCFinalReviewD1Capability();
        const priors = correctableFinalReviewPriorAnswers(
          ready.trajectory.session,
          "e3b1_r3_correction",
          d1,
        );
        const correctionTargets = references.filter(
          (row) =>
            row.kind === "correction_target" &&
            row.fact_role === "desired_outcome" &&
            row.dir_id === "DIR-DEF-OUTCOME",
        );
        const uniqueOutcomeIds = [
          ...new Set(
            correctionTargets
              .map((row) => row.fact_id)
              .filter((id): id is string => Boolean(id))
              .filter((id) =>
                review!.evidence_refs.some(
                  (evidence) =>
                    evidence.kind === "reality_fact" &&
                    evidence.current &&
                    evidence.id === id,
                ),
              )
              .filter((id) =>
                priors.some(
                  (prior) =>
                    prior.role_code === E3B1_OUTCOME_ROLE &&
                    prior.fact_ids.includes(id),
                ),
              ),
          ),
        ];
        if (openPastAttempt.length !== 1 || uniqueOutcomeIds.length !== 1) {
          e2dBlock("e3b1_precondition_blocked", {
            reason: "r3_authorization_not_unique",
            open_past_attempt: openPastAttempt,
            unique_outcome_ids: uniqueOutcomeIds,
            adapter: loaded.adapter,
          });
        }
        const firstClick = e3b1CaptureIssuedClick(
          adapter,
          ready.trajectory.session,
          "e3b1_r3_first",
        );
        const firstAction = firstClick.confirmation_action_id;
        reviewPlan.current = {
          kind: "supplement",
          statement: E3B1_SUPPLEMENT_STATEMENT,
          quote: E3B1_SUPPLEMENT_QUOTE,
          role: E3B1_PAST_ATTEMPT_ROLE,
        };
        const beforeSupplementE1 = capture.e1_calls;
        let supplemented: Awaited<ReturnType<typeof submitE3AFollowup>> | null =
          null;
        let supplementThrown: unknown = null;
        try {
          supplemented = await e3b1SubmitReviewFollowup({
            adapter,
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: E3B1_SUPPLEMENT_STATEMENT,
            clientTurnId: "e3b1_r3_supplement",
            capture,
          });
        } catch (err) {
          supplementThrown = err;
        }
        const afterSupplement = supplemented?.session ?? null;
        const secondClick =
          afterSupplement && adapter.currentReview()
            ? e3b1CaptureIssuedClick(
                adapter,
                afterSupplement,
                "e3b1_r3_second",
              )
            : null;
        const secondAction = secondClick?.confirmation_action_id ?? null;
        reviewPlan.current = {
          kind: "correction",
          statement: E3B1_CORRECTION_STATEMENT,
          quote: E3B1_CORRECTION_QUOTE,
          role: E3B1_OUTCOME_ROLE,
          targetFactId: uniqueOutcomeIds[0],
        };
        const beforeCorrectionE1 = capture.e1_calls;
        let corrected: Awaited<ReturnType<typeof submitE3AFollowup>> | null =
          null;
        let correctionThrown: unknown = null;
        if (afterSupplement && supplemented) {
          try {
            corrected = await e3b1SubmitReviewFollowup({
              adapter,
              session: afterSupplement,
              revision: supplemented.session_revision,
              statement: E3B1_CORRECTION_STATEMENT,
              clientTurnId: "e3b1_r3_correction",
              capture,
            });
          } catch (err) {
            correctionThrown = err;
          }
        }
        const afterCorrection = corrected?.session ?? null;
        console.log(
          `E3B1_R3 ${JSON.stringify({
            adapter: loaded.adapter,
            first_summary: e3b1SummarySnap(ready.inspected.summary),
            first_action: firstAction,
            supplement_isolation: e3b1IsolationSnap({
              before: ready.trajectory.session,
              after: afterSupplement,
              capture,
              beforeE1: beforeSupplementE1,
              thrown: supplementThrown,
            }),
            second_action: secondAction,
            correction_isolation: afterSupplement
              ? e3b1IsolationSnap({
                  before: afterSupplement,
                  after: afterCorrection,
                  capture,
                  beforeE1: beforeCorrectionE1,
                  thrown: correctionThrown,
                })
              : null,
            facts_after: afterCorrection
              ? (afterCorrection.decision_context?.reality_facts ?? []).map(
                  (row) => ({
                    fact_id: row.fact_id,
                    statement: row.statement,
                    source_turn_id: row.source_turn_id,
                    corrects_fact_ids: [...(row.corrects_fact_ids ?? [])],
                    fact_roles: [...(row.fact_roles ?? [])],
                  }),
                )
              : [],
          })}`,
        );
        const supplementInspect = afterSupplement && supplemented
          ? await inspectE3ARound({
              session: afterSupplement,
              revision: supplemented.session_revision,
              label: "e3b1_r3_supplement",
            })
          : null;
        const correctionInspect = afterCorrection && corrected
          ? await inspectE3ARound({
              session: afterCorrection,
              revision: corrected.session_revision,
              label: "e3b1_r3_correction",
            })
          : null;
        const firstConfirm =
          firstAction && firstClick
            ? await adapter.confirmLatestSummary({
                event: e3b1ClickEvent(firstClick),
              })
            : null;
        const secondConfirm = secondClick
          ? await adapter.confirmLatestSummary({
              event: e3b1ClickEvent(secondClick),
            })
          : null;
        console.log(
          `E3B1_R3_AFTER ${JSON.stringify({
            supplement_summary: e3b1SummarySnap(supplementInspect?.summary),
            correction_summary: e3b1SummarySnap(correctionInspect?.summary),
            first_confirm: firstConfirm,
            second_confirm: secondConfirm,
          })}`,
        );
        assert.equal(supplementThrown, null);
        assert.ok(supplemented);
        assert.equal(supplemented?.ok, true);
        assert.equal(correctionThrown, null);
        assert.ok(corrected);
        assert.equal(corrected?.ok, true);
        assert.ok(afterSupplement);
        assert.ok(afterCorrection);
        assert.equal(
          (afterCorrection?.decision_context?.reality_facts ?? []).some(
            (row) =>
              row.source_turn_id === "e3b1_r3_supplement" &&
              row.statement === E3B1_SUPPLEMENT_QUOTE,
          ),
          true,
          "e3b1_r3: final facts must keep the legal supplement",
        );
        assert.equal(
          (afterCorrection?.decision_context?.reality_facts ?? []).some(
            (row) =>
              row.source_turn_id === "e3b1_r3_correction" &&
              row.statement === E3B1_CORRECTION_QUOTE &&
              (row.corrects_fact_ids ?? []).includes(uniqueOutcomeIds[0]!),
          ),
          true,
          "e3b1_r3: final facts must keep the legal correction",
        );
        const firstFingerprint = e3b1EvidenceFingerprint(ready.inspected.summary);
        const secondFingerprint = e3b1EvidenceFingerprint(
          supplementInspect?.summary,
        );
        const thirdFingerprint = e3b1EvidenceFingerprint(
          correctionInspect?.summary,
        );
        assert.ok(firstFingerprint);
        assert.ok(secondFingerprint);
        assert.ok(thirdFingerprint);
        assert.notEqual(secondFingerprint, firstFingerprint);
        assert.notEqual(thirdFingerprint, firstFingerprint);
        assert.notEqual(thirdFingerprint, secondFingerprint);
        assert.ok(
          firstAction,
          "e3b1_r3: first live summary action must be issued by the conversation D2",
        );
        assert.ok(
          secondAction,
          "e3b1_r3: second live summary action must be issued by the same conversation D2",
        );
        assert.equal(
          Boolean(
            firstConfirm &&
              typeof firstConfirm === "object" &&
              "ok" in firstConfirm &&
              firstConfirm.ok === true,
          ),
          false,
          "e3b1_r3: the first issued action must be invalid after later updates",
        );
        assert.equal(
          Boolean(
            secondConfirm &&
              typeof secondConfirm === "object" &&
              "ok" in secondConfirm &&
              secondConfirm.ok === true,
          ),
          false,
          "e3b1_r3: the second issued action must be invalid after the correction",
        );
        assert.equal(
          firstConfirm &&
            typeof firstConfirm === "object" &&
            "reason" in firstConfirm
            ? firstConfirm.reason
            : null,
          "confirm_event_binding_mismatch",
          "e3b1_r3: original first same-adapter event must be confirm_event_binding_mismatch",
        );
        assert.equal(
          secondConfirm &&
            typeof secondConfirm === "object" &&
            "reason" in secondConfirm
            ? secondConfirm.reason
            : null,
          "confirm_event_binding_mismatch",
          "e3b1_r3: original second same-adapter event must be confirm_event_binding_mismatch",
        );
        const thirdClick = afterCorrection
          ? e3b1CaptureIssuedClick(
              adapter,
              afterCorrection,
              "e3b1_r3_third",
            )
          : null;
        assert.ok(
          thirdClick,
          "e3b1_r3: the latest summary must issue an independent action",
        );
        assert.notEqual(
          thirdClick?.confirmation_action_id,
          firstClick.confirmation_action_id,
        );
        assert.notEqual(
          thirdClick?.confirmation_action_id,
          secondClick?.confirmation_action_id,
        );
        assertZeroE3ASideEffects(afterCorrection!, capture, "e3b1_r3");
      });
    });

    async function e3b1WaitUntil(
      pred: () => boolean,
      label: string,
    ): Promise<void> {
      for (let i = 0; i < 200; i += 1) {
        if (pred()) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error(label);
    }

    await check("e3b1_edit_wait_invalidates_issued_action_before_caller_release", async () => {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      let releaseGate: () => void = () => undefined;
      const gate = {
        wait: new Promise<void>((resolve) => {
          releaseGate = resolve;
        }),
        entered: false,
      };
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter, { gate }),
        capture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b1_wait",
            capture,
            adapter,
          });
          const review = ready.inspected.summary!.ok
            ? ready.inspected.summary!.review
            : null;
          assert.ok(review);
          const issuedClick = e3b1CaptureIssuedClick(
            adapter,
            ready.trajectory.session,
            "e3b1_wait",
          );
          const actionId = issuedClick.confirmation_action_id;
          assert.ok(actionId, "wait: live action must be issued before edit");
          reviewPlan.current = {
            kind: "supplement",
            statement: E3B1_SUPPLEMENT_STATEMENT,
            quote: E3B1_SUPPLEMENT_QUOTE,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          const pending = e3b1SubmitReviewFollowup({
            adapter,
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: E3B1_SUPPLEMENT_STATEMENT,
            clientTurnId: "e3b1_wait_supplement",
            capture,
          });
          await e3b1WaitUntil(
            () => gate.entered === true,
            "e3b1_wait: caller did not enter the wait gate",
          );
          const during = await adapter.confirmLatestSummary({
            event: e3b1ClickEvent(issuedClick),
          });
          assert.equal(
            Boolean(
              during &&
                typeof during === "object" &&
                "ok" in during &&
                during.ok === true,
            ),
            false,
            "wait: issued action must be invalid while caller is held",
          );
          assert.equal(
            during && typeof during === "object" && "reason" in during
              ? during.reason
              : null,
            "review_update_action_unbound",
            "wait: issued action must be review_update_action_unbound while caller is held",
          );
          assert.equal(adapter.nextClickActionId(), null);
          releaseGate();
          const result = await pending;
          assert.equal(result.ok, true);
          assert.equal(
            factCount(result.session),
            factCount(ready.trajectory.session) + 1,
          );
          const nextClick = e3b1CaptureIssuedClick(
            adapter,
            result.session,
            "e3b1_wait_after",
          );
          assert.notEqual(
            nextClick.confirmation_action_id,
            issuedClick.confirmation_action_id,
            "wait: new summary must issue an independent action",
          );
          const stale = await adapter.confirmLatestSummary({
            event: e3b1ClickEvent(issuedClick),
          });
          assert.equal(
            Boolean(
              stale &&
                typeof stale === "object" &&
                "ok" in stale &&
                stale.ok === true,
            ),
            false,
            "wait: original issued action must stay unusable after the new summary",
          );
          assert.equal(
            stale && typeof stale === "object" && "reason" in stale
              ? stale.reason
              : null,
            "confirm_event_binding_mismatch",
            "wait: original same-adapter event must be confirm_event_binding_mismatch after the new summary",
          );
          assertZeroE3ASideEffects(result.session, capture, "e3b1_wait");
        },
      );
    });

    await check("e3b1_typed_confirm_texts_never_confirm_or_freeze", async () => {
      const texts = [
        "yes",
        "确认",
        "确认并生成报告",
        deliveryConfirmButtonLabel("en"),
      ];
      for (const [index, text] of texts.entries()) {
        const capture = emptyCapture();
        const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
          current: null,
        };
        const adapter = createLightInterviewReviewTurn();
        await withIsolatedRoute(
          e3b1Hooks(capture, reviewPlan, adapter, {
            buildReviewOutput: (request, statement) =>
              fixture.syntheticLightSpecialOutput({
                request: request as Parameters<
                  Fixture["syntheticLightSpecialOutput"]
                >[0]["request"],
                statement,
                locale: "en",
                classification: "off_topic",
                protectionKind: "invalid_off_topic",
                askMode: "no_ask",
                changes: [],
                next: null,
              }),
          }),
          capture,
          async () => {
            const ready = await e3b1ReadyMarcus({
              label: `e3b1_confirm_${index}`,
              capture,
              adapter,
            });
            reviewPlan.current = {
              kind: "supplement",
              statement: text,
              quote: text,
              role: E3B1_PAST_ATTEMPT_ROLE,
            };
            const beforeFacts = factCount(ready.trajectory.session);
            const beforeE1 = capture.e1_calls;
            const result = await e3b1SubmitReviewFollowup({
              adapter,
              session: ready.trajectory.session,
              revision: ready.trajectory.revision,
              statement: text,
              clientTurnId: `e3b1_confirm_${index}_text`,
              capture,
            });
            assert.equal(result.ok, true);
            assert.equal(capture.e1_calls, beforeE1 + 1);
            assert.equal(factCount(result.session), beforeFacts);
            assertZeroE3ASideEffects(
              result.session,
              capture,
              `e3b1_confirm_${index}`,
            );
          },
        );
      }
    });

    await check("e3b1_confirm_sentence_with_supplement_writes_fact_never_confirms", async () => {
      const statement =
        "Yes, I reviewed the written Austin offer and asked my manager for a written promotion timeline.";
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(e3b1Hooks(capture, reviewPlan, adapter), capture, async () => {
        const ready = await e3b1ReadyMarcus({
          label: "e3b1_yes_supplement",
          capture,
          adapter,
        });
        reviewPlan.current = {
          kind: "supplement",
          statement,
          quote: E3B1_SUPPLEMENT_QUOTE,
          role: E3B1_PAST_ATTEMPT_ROLE,
        };
        const result = await e3b1SubmitReviewFollowup({
          adapter,
          session: ready.trajectory.session,
          revision: ready.trajectory.revision,
          statement,
          clientTurnId: "e3b1_yes_supplement",
          capture,
        });
        assert.equal(result.ok, true);
        assert.equal(
          (result.session.decision_context?.reality_facts ?? []).some(
            (row) =>
              row.source_turn_id === "e3b1_yes_supplement" &&
              row.statement === E3B1_SUPPLEMENT_QUOTE,
          ),
          true,
        );
        assertZeroE3ASideEffects(result.session, capture, "e3b1_yes_supplement");
      });
    });

    await check("e3b1_estimate_unknown_refuse_keep_original_grade", async () => {
      const estimateStatement = "I think I reviewed the written Austin offer.";
      const estimateQuote = "reviewed the written Austin offer";
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter, {
          buildReviewOutput: (request, statement) =>
            fixture.syntheticLightSpecialOutput({
              request: request as Parameters<
                Fixture["syntheticLightSpecialOutput"]
              >[0]["request"],
              statement,
              locale: "en",
              classification: "estimate",
              protectionKind: "valid_uncertain",
              askMode: "no_ask",
              changes: [
                e2dLocatedChange({
                  statement,
                  quote: estimateQuote,
                  role: E3B1_PAST_ATTEMPT_ROLE,
                  certainty: "estimated",
                }),
              ],
              next: null,
            }),
        }),
        capture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b1_estimate",
            capture,
            adapter,
          });
          reviewPlan.current = {
            kind: "supplement",
            statement: estimateStatement,
            quote: estimateQuote,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          const beforePromoted = promotedFactCount(ready.trajectory.session);
          const result = await e3b1SubmitReviewFollowup({
            adapter,
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: estimateStatement,
            clientTurnId: "e3b1_estimate",
            capture,
          });
          const afterInspect = result.ok
            ? await inspectE3ARound({
                session: result.session,
                revision: result.session_revision,
                label: "e3b1_estimate_after",
              })
            : null;
          const facts = e3b1TurnFacts(result.session, "e3b1_estimate");
          const asr = e3b1TurnAsr(result.session, "e3b1_estimate");
          const offsets = fixture.quoteOffsetsAgainstTrimmed(
            estimateStatement,
            estimateQuote,
          );
          console.log(
            `E3B1_GRADE ${JSON.stringify({
              label: "estimate",
              ok: result.ok,
              facts,
              asr,
              protection_output: capture.last_e1_output?.intake_protection ?? null,
              session_protection: result.session.intake_protection ?? null,
              classification_output:
                (capture.last_e1_output?.answer as { classification?: string } | undefined)
                  ?.classification ?? null,
              summary: e3b1SummarySnap(afterInspect?.summary),
              adapter: e3b1AdapterSnap(adapter),
            })}`,
          );
          assert.equal(result.ok, true);
          assert.equal(promotedFactCount(result.session), beforePromoted);
          assert.equal(facts.length >= 1, true, "estimate: bound supplement must write a graded fact");
          for (const fact of facts) {
            assert.equal(fact.status, "unverified");
            assert.equal(fact.verification_level, "user_estimate");
            assert.equal(fact.user_confirmed, false);
            assert.notEqual(fact.verification_level, "user_asserted");
          }
          assert.ok(asr, "estimate: dedicated review ASR required");
          assert.equal(asr?.turn_kind, "final_review_update");
          assert.equal(asr?.classification, "estimate");
          const locator = (asr?.locators ?? []).find(
            (row) => row.source_quote === estimateQuote,
          );
          assert.ok(locator, "estimate: locator required");
          assert.equal(locator?.located_start, offsets.source_start);
          assert.equal(locator?.located_end, offsets.source_end);
          assertZeroE3ASideEffects(result.session, capture, "e3b1_estimate");
        },
      );
    });

    await check("e3b1_unknown_declined_summary_supplement_rejects_without_rebinding", async () => {
      const cases = [
        {
          label: "unknown_with_changes",
          statement: "I cannot determine whether I reviewed the written Austin offer.",
          quote: "reviewed the written Austin offer",
          classification: "unknown" as const,
          protectionKind: "valid_unknown",
          changes: "quote" as const,
          parse_reason: "boundary_answer_carries_changes",
        },
        {
          label: "declined_with_changes",
          statement: "I decline to say whether I reviewed the written Austin offer.",
          quote: "reviewed the written Austin offer",
          classification: "declined" as const,
          protectionKind: "valid_declined",
          changes: "quote" as const,
          parse_reason: "boundary_answer_carries_changes",
        },
        {
          label: "unknown_full_negative_quote",
          statement: "I cannot determine whether I reviewed the written Austin offer.",
          quote: "I cannot determine whether I reviewed the written Austin offer.",
          classification: "unknown" as const,
          protectionKind: "valid_unknown",
          changes: "quote" as const,
          parse_reason: "boundary_answer_carries_changes",
        },
        {
          label: "declined_full_negative_quote",
          statement: "I decline to say whether I reviewed the written Austin offer.",
          quote: "I decline to say whether I reviewed the written Austin offer.",
          classification: "declined" as const,
          protectionKind: "valid_declined",
          changes: "quote" as const,
          parse_reason: "boundary_answer_carries_changes",
        },
        {
          label: "unknown_empty_changes",
          statement: "I cannot determine whether I reviewed the written Austin offer.",
          quote: "reviewed the written Austin offer",
          classification: "unknown" as const,
          protectionKind: "valid_unknown",
          changes: "empty" as const,
          parse_reason: null,
        },
        {
          label: "declined_empty_changes",
          statement: "I decline to say whether I reviewed the written Austin offer.",
          quote: "reviewed the written Austin offer",
          classification: "declined" as const,
          protectionKind: "valid_declined",
          changes: "empty" as const,
          parse_reason: null,
        },
      ];
      const failures: Array<Record<string, unknown>> = [];
      for (const row of cases) {
        const capture = emptyCapture();
        const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
          current: null,
        };
        const adapter = createLightInterviewReviewTurn();
        const observedAdapter = e3b1ObserveAdapter(adapter);
        try {
          await withIsolatedRoute(
            e3b1Hooks(capture, reviewPlan, observedAdapter.hook, {
              buildReviewOutput: (request, statement) => {
                if (statement !== row.statement) return undefined;
                return fixture.syntheticLightSpecialOutput({
                  request: request as Parameters<
                    Fixture["syntheticLightSpecialOutput"]
                  >[0]["request"],
                  statement,
                  locale: "en",
                  classification: row.classification,
                  protectionKind: row.protectionKind,
                  askMode: "no_ask",
                  changes:
                    row.changes === "empty"
                      ? []
                      : [
                          e2dLocatedChange({
                            statement,
                            quote: row.quote,
                            role: E3B1_PAST_ATTEMPT_ROLE,
                            certainty: "unclear",
                          }),
                        ],
                  next: null,
                });
              },
            }),
            capture,
            async () => {
              const ready = await e3b1ReadyMarcus({
                label: `e3b1_${row.label}`,
                capture,
                adapter,
              });
              const review = ready.inspected.summary!.ok
                ? ready.inspected.summary!.review
                : null;
              assert.ok(review, `${row.label}: current D2 summary required`);
              const references = buildFinalReviewEditReferences({
                session: ready.trajectory.session,
                review: review!,
                d1Authenticated: true,
              });
              const openPastAttempt = references.filter(
                (item) =>
                  item.kind === "open_need" &&
                  item.need_id === E3B1_PAST_ATTEMPT_NEED &&
                  item.role_code === E3B1_PAST_ATTEMPT_ROLE,
              );
              assert.equal(
                openPastAttempt.length,
                1,
                `${row.label}: unique past_attempt must not authorize unknown/declined`,
              );
              const issuedClick = e3b1CaptureIssuedClick(
                adapter,
                ready.trajectory.session,
                row.label,
              );
              const issued = issuedClick.confirmation_action_id;
              assert.ok(issued, `${row.label}: ready summary must issue an action`);
              reviewPlan.current = {
                kind: "supplement",
                statement: row.statement,
                quote: row.quote,
                role: E3B1_PAST_ATTEMPT_ROLE,
              };
              const beforeFacts = factCount(ready.trajectory.session);
              const beforeConstraints = e3b1ConstraintCount(ready.trajectory.session);
              const beforeBudget = budgetAsked(ready.trajectory.session);
              const beforeAsr = (ready.trajectory.session.intake_answer_sources ?? []).length;
              const result = await e3b1SubmitReviewFollowup({
                adapter,
                session: ready.trajectory.session,
                revision: ready.trajectory.revision,
                statement: row.statement,
                clientTurnId: `e3b1_${row.label}`,
                capture,
              });
              const expectedLiveReason =
                row.changes === "empty"
                  ? "boundary_requires_explicit_target"
                  : "b2_parse_invalid:boundary_answer_carries_changes";
              assert.ok(
                observedAdapter.observed.last,
                `${row.label}: live post-stop result required`,
              );
              assert.equal(observedAdapter.observed.last?.ok, false);
              assert.equal(
                observedAdapter.observed.last?.reason,
                expectedLiveReason,
                `${row.label}: live reject reason`,
              );
              let parseProbe: Record<string, unknown> | null = null;
              assert.ok(result.session.decision_understanding);
              assert.ok(capture.last_e1_user, `${row.label}: live E1 request required`);
              const built = buildLightSpecialInterviewRequest({
                session: result.session,
                understanding: result.session.decision_understanding!,
                locale: "en",
                init_only: false,
                current_message: {
                  id: `e3b1_${row.label}`,
                  text: row.statement,
                },
                d1_authenticated_final_review: true,
              });
              assert.equal(
                built.ok,
                true,
                `${row.label}: parser probe request must rebuild from the real turn`,
              );
              if (built.ok) {
                const liveRequest = JSON.parse(
                  capture.last_e1_user!,
                ) as LightSpecialInterviewRequest;
                const parsed = parseLightSpecialInterviewOutputForFinalReview(
                  capture.last_e1_output,
                  liveRequest,
                  result.session,
                  built.binding,
                  result.session.decision_understanding!,
                  createCFinalReviewD1Capability(),
                );
                parseProbe = {
                  ok: parsed.ok,
                  status: parsed.ok ? null : parsed.status,
                  reason: parsed.ok ? null : parsed.reason,
                  live_reason: observedAdapter.observed.last?.reason ?? null,
                };
                if (row.parse_reason) {
                  assert.equal(parsed.ok, false);
                  if (!parsed.ok) {
                    assert.equal(parsed.status, "invalid");
                    assert.equal(parsed.reason, row.parse_reason);
                  }
                } else {
                  assert.equal(parsed.ok, true, `${row.label}: empty-changes unknown/declined must parse`);
                  if (parsed.ok) {
                    assert.equal(parsed.output.answer?.changes.length ?? -1, 0);
                    assert.equal(parsed.output.next, null);
                  }
                }
              }
              console.log(
                `E3B1_BOUNDARY_REJECT ${JSON.stringify({
                  label: row.label,
                  expected_parse: row.parse_reason,
                  expected_c: expectedLiveReason,
                  parse_probe: parseProbe,
                  authorization: openPastAttempt,
                  facts: e3b1TurnFacts(result.session, `e3b1_${row.label}`),
                  asr: e3b1TurnAsr(result.session, `e3b1_${row.label}`),
                  adapter: e3b1AdapterSnap(adapter),
                  assistant: lastAssistant(result.session)?.content ?? null,
                  user_kept: (result.session.messages ?? []).some(
                    (msg) =>
                      msg.role === "user" &&
                      msg.client_id === `e3b1_${row.label}` &&
                      msg.content === row.statement,
                  ),
                })}`,
              );
              assert.equal(result.ok, true);
              assert.equal(factCount(result.session), beforeFacts);
              assert.equal(e3b1ConstraintCount(result.session), beforeConstraints);
              assert.equal(budgetAsked(result.session), beforeBudget);
              assert.equal(
                (result.session.intake_answer_sources ?? []).length,
                beforeAsr,
              );
              assert.equal(e3b1TurnAsr(result.session, `e3b1_${row.label}`), null);
              assert.equal(
                (result.session.messages ?? []).some(
                  (msg) =>
                    msg.role === "user" &&
                    msg.client_id === `e3b1_${row.label}` &&
                    msg.content === row.statement,
                ),
                true,
              );
              assert.equal(
                lastAssistant(result.session)?.content,
                E3A_POST_STOP_BOUNDARY,
              );
              await e3b1AssertIssuedActionUnbound({
                adapter,
                issuedActionId: issued!,
                session: result.session,
                review: issuedClick.review,
                label: row.label,
              });
              assertZeroE3ASideEffects(result.session, capture, `e3b1_${row.label}`);
              await e3b1RecoverLegalPastAttemptSupplement({
                adapter,
                reviewPlan,
                session: result.session,
                revision: result.session_revision,
                capture,
                label: `e3b1_${row.label}`,
                originalIssuedActionId: issued!,
                originalReview: issuedClick.review,
                originalSessionId: issuedClick.session_id,
              });
            },
          );
        } catch (err) {
          const failure = {
            label: row.label,
            error: err instanceof Error ? err.message : String(err),
          };
          failures.push(failure);
          console.error(`E3B1_BOUNDARY_FAIL ${JSON.stringify(failure)}`);
        }
      }
      assert.equal(
        failures.length,
        0,
        `e3b1 unknown/declined reject cases failed: ${JSON.stringify(failures)}`,
      );
    });

    await check("e3b1_forged_target_quote_offset_and_mixed_source_reject", async () => {
      const cases = [
        {
          label: "forged_target",
          plan: {
            kind: "correction" as const,
            statement: E3B1_CORRECTION_STATEMENT,
            quote: E3B1_CORRECTION_QUOTE,
            role: E3B1_OUTCOME_ROLE,
            targetFactId: "fact_forged_not_authorized",
          },
        },
        {
          label: "wrong_quote",
          plan: {
            kind: "supplement" as const,
            statement: E3B1_SUPPLEMENT_STATEMENT,
            quote: "not in the current message",
            role: E3B1_PAST_ATTEMPT_ROLE,
          },
        },
        {
          label: "wrong_offset",
          plan: {
            kind: "supplement" as const,
            statement: E3B1_SUPPLEMENT_STATEMENT,
            quote: E3B1_SUPPLEMENT_QUOTE,
            role: E3B1_PAST_ATTEMPT_ROLE,
          },
          mutate: (output: Record<string, unknown>) => {
            const answer = output.answer as {
              changes?: Array<{ source_start?: number; source_end?: number }>;
            };
            if (answer?.changes?.[0]) {
              answer.changes[0].source_start = 0;
              answer.changes[0].source_end = 4;
            }
            return output;
          },
        },
        {
          label: "mixed_source",
          plan: {
            kind: "supplement" as const,
            statement: E3B1_SUPPLEMENT_STATEMENT,
            quote: "Head of Product Operations",
            role: E3B1_PAST_ATTEMPT_ROLE,
          },
        },
      ];
      for (const row of cases) {
        const capture = emptyCapture();
        const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
          current: null,
        };
        const adapter = createLightInterviewReviewTurn();
        await withIsolatedRoute(
          e3b1Hooks(capture, reviewPlan, adapter, {
            buildReviewOutput: (request, statement) => {
              const output = fixture.syntheticLightSpecialOutput({
                request: request as Parameters<
                  Fixture["syntheticLightSpecialOutput"]
                >[0]["request"],
                statement,
                locale: "en",
                classification:
                  row.plan.kind === "correction" ? "correction" : "supplement",
                protectionKind:
                  row.plan.kind === "correction"
                    ? "valid_correction"
                    : "valid_answer",
                askMode: "no_ask",
                changes: [
                  e2dLocatedChange({
                    statement,
                    quote:
                      row.label === "wrong_quote" || row.label === "mixed_source"
                        ? E3B1_SUPPLEMENT_QUOTE
                        : row.plan.quote,
                    role: row.plan.role,
                    certainty: "explicit",
                  }),
                ],
                next: null,
                correction:
                  row.plan.kind === "correction"
                    ? {
                        target_fact_id: row.plan.targetFactId!,
                        role_code: row.plan.role,
                      }
                    : null,
              });
              if (row.label === "wrong_quote" || row.label === "mixed_source") {
                const answer = output.answer as {
                  changes?: Array<{ source_quote?: string; text?: string }>;
                };
                if (answer?.changes?.[0]) {
                  answer.changes[0].source_quote = row.plan.quote;
                  answer.changes[0].text = row.plan.quote;
                }
              }
              return row.mutate ? row.mutate(output) : output;
            },
          }),
          capture,
          async () => {
            const ready = await e3b1ReadyMarcus({
              label: `e3b1_${row.label}`,
              capture,
              adapter,
            });
            const review = ready.inspected.summary!.ok
              ? ready.inspected.summary!.review
              : null;
            assert.ok(review, `${row.label}: current D2 summary required`);
            const issuedClick = e3b1CaptureIssuedClick(
              adapter,
              ready.trajectory.session,
              row.label,
            );
            const issued = issuedClick.confirmation_action_id;
            assert.ok(issued, `${row.label}: ready summary must issue an action`);
            reviewPlan.current = row.plan;
            const beforeFacts = factCount(ready.trajectory.session);
            const result = await e3b1SubmitReviewFollowup({
              adapter,
              session: ready.trajectory.session,
              revision: ready.trajectory.revision,
              statement: row.plan.statement,
              clientTurnId: `e3b1_${row.label}`,
              capture,
            });
            assert.equal(result.ok, true);
            assert.equal(
              (result.session.decision_context?.reality_facts ?? []).some(
                (fact) => fact.source_turn_id === `e3b1_${row.label}`,
              ),
              false,
              `${row.label}: unauthorized write must not persist`,
            );
            assert.equal(factCount(result.session) >= beforeFacts, true);
            await e3b1AssertIssuedActionUnbound({
              adapter,
              issuedActionId: issued!,
              session: result.session,
              review: issuedClick.review,
              label: `e3b1_${row.label}`,
            });
            assertZeroE3ASideEffects(
              result.session,
              capture,
              `e3b1_${row.label}`,
            );
          },
        );
      }
    });

    await check("e3b1_vague_and_special_flow_keep_pending_without_false_summary", async () => {
      const reexpressionStatement = "Maybe later, I am not sure about that yet.";
      const boundVagueStatement =
        "I might have reviewed the written Austin offer, but I am not sure.";
      const boundVagueQuote = "reviewed the written Austin offer";
      const specialStatement = "I now want a different decision about leaving Austin.";

      {
        const capture = emptyCapture();
        const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
          current: null,
        };
        const adapter = createLightInterviewReviewTurn();
        await withIsolatedRoute(
          e3b1Hooks(capture, reviewPlan, adapter, {
            buildReviewOutput: (request, statement) =>
              fixture.syntheticLightSpecialOutput({
                request: request as Parameters<
                  Fixture["syntheticLightSpecialOutput"]
                >[0]["request"],
                statement,
                locale: "en",
                classification: "vague_answer",
                protectionKind: "valid_uncertain",
                askMode: "no_ask",
                changes: [],
                unresolvedAspects: ["past_attempt"],
                next: null,
              }),
          }),
          capture,
          async () => {
            const ready = await e3b1ReadyMarcus({
              label: "e3b1_vague_reexpression",
              capture,
              adapter,
            });
            const review = ready.inspected.summary!.ok
              ? ready.inspected.summary!.review
              : null;
            assert.ok(review, "no-target reexpression: current D2 summary required");
            const issuedClick = e3b1CaptureIssuedClick(
              adapter,
              ready.trajectory.session,
              "e3b1_vague_reexpression",
            );
            const beforeAction = issuedClick.confirmation_action_id;
            assert.ok(beforeAction, "no-target reexpression: ready summary must issue an action");
            reviewPlan.current = {
              kind: "supplement",
              statement: reexpressionStatement,
              quote: reexpressionStatement,
              role: E3B1_PAST_ATTEMPT_ROLE,
            };
            const beforeFacts = factCount(ready.trajectory.session);
            const beforeE1 = capture.e1_calls;
            const result = await e3b1SubmitReviewFollowup({
              adapter,
              session: ready.trajectory.session,
              revision: ready.trajectory.revision,
              statement: reexpressionStatement,
              clientTurnId: "e3b1_vague_reexpression",
              capture,
            });
            console.log(
              `E3B1_VAGUE_REEXPRESSION ${JSON.stringify({
                request: capture.last_e1_request,
                raw_output: capture.last_e1_output,
                adapter: e3b1AdapterSnap(adapter),
                pending: e3b1PendingSnap(result.session),
                facts: e3b1TurnFacts(result.session, "e3b1_vague_reexpression"),
                asr: e3b1TurnAsr(result.session, "e3b1_vague_reexpression"),
                assistant: lastAssistant(result.session)?.content ?? null,
                before_action: beforeAction,
              })}`,
            );
            assert.equal(result.ok, true);
            assert.equal(capture.e1_calls, beforeE1 + 1);
            assert.equal(capture.old_primary_calls, 0);
            assert.equal(factCount(result.session), beforeFacts);
            assert.equal(
              e3b1TurnFacts(result.session, "e3b1_vague_reexpression").length,
              0,
              "no-target vague must not invent a fact",
            );
            assert.equal(
              lastAssistant(result.session)?.content,
              E3A_POST_STOP_BOUNDARY,
              "no-target reexpression must not present a current summary",
            );
            await e3b1AssertIssuedActionUnbound({
              adapter,
              issuedActionId: beforeAction!,
              session: result.session,
              review: issuedClick.review,
              label: "e3b1_vague_reexpression",
            });
            assertZeroE3ASideEffects(
              result.session,
              capture,
              "e3b1_vague_reexpression",
            );
          },
        );
      }

      {
        const capture = emptyCapture();
        const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
          current: null,
        };
        const adapter = createLightInterviewReviewTurn();
        await withIsolatedRoute(
          e3b1Hooks(capture, reviewPlan, adapter, {
            buildReviewOutput: (request, statement) =>
              fixture.syntheticLightSpecialOutput({
                request: request as Parameters<
                  Fixture["syntheticLightSpecialOutput"]
                >[0]["request"],
                statement,
                locale: "en",
                classification: "vague_answer",
                protectionKind: "valid_uncertain",
                askMode: "no_ask",
                changes: [
                  e2dLocatedChange({
                    statement,
                    quote: boundVagueQuote,
                    role: E3B1_PAST_ATTEMPT_ROLE,
                    certainty: "unclear",
                  }),
                ],
                next: null,
              }),
          }),
          capture,
          async () => {
            const ready = await e3b1ReadyMarcus({
              label: "e3b1_bound_vague",
              capture,
              adapter,
            });
            const review = ready.inspected.summary!.ok
              ? ready.inspected.summary!.review
              : null;
            assert.ok(review, "bound vague: current D2 summary required");
            const references = buildFinalReviewEditReferences({
              session: ready.trajectory.session,
              review: review!,
              d1Authenticated: true,
            });
            const openPastAttempt = references.filter(
              (row) =>
                row.kind === "open_need" &&
                row.need_id === E3B1_PAST_ATTEMPT_NEED &&
                row.dir_id === "DIR-PAST-ATTEMPTS" &&
                row.fact_role === "past_attempt" &&
                row.role_code === E3B1_PAST_ATTEMPT_ROLE,
            );
            if (openPastAttempt.length !== 1) {
              e2dBlock("e3b1_precondition_blocked", {
                reason: "bound_vague_past_attempt_open_need_not_unique",
                references,
                open_past_attempt: openPastAttempt,
              });
            }
            const offsets = fixture.quoteOffsetsAgainstTrimmed(
              boundVagueStatement,
              boundVagueQuote,
            );
            const issuedClick = e3b1CaptureIssuedClick(
              adapter,
              ready.trajectory.session,
              "e3b1_bound_vague",
            );
            const issued = issuedClick.confirmation_action_id;
            assert.ok(issued, "bound vague: ready summary must issue an action");
            reviewPlan.current = {
              kind: "supplement",
              statement: boundVagueStatement,
              quote: boundVagueQuote,
              role: E3B1_PAST_ATTEMPT_ROLE,
            };
            const beforeFacts = factCount(ready.trajectory.session);
            const beforeAsked = budgetAsked(ready.trajectory.session);
            const beforeE1 = capture.e1_calls;
            const result = await e3b1SubmitReviewFollowup({
              adapter,
              session: ready.trajectory.session,
              revision: ready.trajectory.revision,
              statement: boundVagueStatement,
              clientTurnId: "e3b1_bound_vague",
              capture,
            });
            const pending = result.session.pending_answer_resolution;
            const item = pending?.unresolved_items?.[0] ?? null;
            const plan = pending?.clarification_plan ?? null;
            const sent =
              result.session.decision_understanding?.last_sent_question ?? null;
            const matchingClaim = e2dFuClaimRows(result.session).find(
              (row) =>
                row.plan_id === (plan?.plan_id ?? pending?.clarification_plan_id) &&
                row.status === "confirmed",
            );
            console.log(
              `E3B1_BOUND_VAGUE ${JSON.stringify({
                authorization: openPastAttempt,
                source: {
                  statement: boundVagueStatement,
                  quote: boundVagueQuote,
                  source_start: offsets.source_start,
                  source_end: offsets.source_end,
                },
                request: capture.last_e1_request,
                raw_output: capture.last_e1_output,
                adapter: e3b1AdapterSnap(adapter),
                pending: e3b1PendingSnap(result.session),
                facts: e3b1TurnFacts(result.session, "e3b1_bound_vague"),
                asr: e3b1TurnAsr(result.session, "e3b1_bound_vague"),
                assistant: lastAssistant(result.session)?.content ?? null,
              })}`,
            );
            assert.equal(result.ok, true);
            assert.equal(capture.e1_calls, beforeE1 + 1);
            assert.equal(capture.old_primary_calls, 0);
            assert.equal(factCount(result.session), beforeFacts);
            assert.equal(
              e3b1TurnFacts(result.session, "e3b1_bound_vague").length,
              0,
              "bound vague must not invent an explicit fact",
            );
            assert.ok(
              pending,
              "bound vague: existing C contract requires pending_answer_resolution",
            );
            assert.equal((pending?.unresolved_items.length ?? 0) >= 1, true);
            assert.equal(item?.source_turn_id, "e3b1_bound_vague");
            assert.equal(item?.source_quote, boundVagueQuote);
            assert.equal(item?.located_start, offsets.source_start);
            assert.equal(item?.located_end, offsets.source_end);
            assert.equal(
              (item?.authorized_role_codes ?? []).includes(E3B1_PAST_ATTEMPT_ROLE),
              true,
            );
            const asr = e3b1TurnAsr(result.session, "e3b1_bound_vague");
            assert.ok(asr, "bound vague: dedicated review ASR required");
            assert.equal(asr?.turn_kind, "final_review_update");
            assert.ok(
              plan?.plan_id && plan.question_text,
              "bound vague: legal clarification_plan required",
            );
            assert.equal(sent?.plan_id, plan!.plan_id);
            assert.equal(sent?.question_text, plan!.question_text);
            assert.equal(
              lastAssistant(result.session)?.content,
              plan!.question_text,
            );
            assert.notEqual(
              lastAssistant(result.session)?.content,
              E3A_POST_STOP_BOUNDARY,
            );
            assert.equal(budgetAsked(result.session), beforeAsked + 1);
            assert.ok(
              matchingClaim,
              "bound vague: matching confirmed send claim required",
            );
            assert.equal(adapter.nextClickActionId(), null);
            await e3b1AssertIssuedActionUnbound({
              adapter,
              issuedActionId: issued!,
              session: result.session,
              review: issuedClick.review,
              label: "e3b1_bound_vague",
            });
            assertZeroE3ASideEffects(result.session, capture, "e3b1_bound_vague");
          },
        );
      }

      {
        const capture = emptyCapture();
        const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
          current: null,
        };
        const adapter = createLightInterviewReviewTurn();
        const observedAdapter = e3b1ObserveAdapter(adapter);
        await withIsolatedRoute(
          e3b1Hooks(capture, reviewPlan, observedAdapter.hook, {
            buildReviewOutput: (request, statement) => {
              if (statement !== specialStatement) return undefined;
              return fixture.syntheticLightSpecialOutput({
                request: request as Parameters<
                  Fixture["syntheticLightSpecialOutput"]
                >[0]["request"],
                statement,
                locale: "en",
                classification: "goal_change",
                protectionKind: "valid_answer",
                askMode: "no_ask",
                changes: [],
                next: null,
                goal_change_target_quote: "different decision about leaving Austin",
              });
            },
          }),
          capture,
          async () => {
            const ready = await e3b1ReadyMarcus({
              label: "e3b1_special_goal_change",
              capture,
              adapter,
            });
            const review = ready.inspected.summary!.ok
              ? ready.inspected.summary!.review
              : null;
            assert.ok(review, "goal_change: current D2 summary required");
            const issuedClick = e3b1CaptureIssuedClick(
              adapter,
              ready.trajectory.session,
              "e3b1_special_goal_change",
            );
            const issued = issuedClick.confirmation_action_id;
            assert.ok(issued, "goal_change: ready summary must issue an action");
            reviewPlan.current = {
              kind: "supplement",
              statement: specialStatement,
              quote: specialStatement,
              role: E3B1_PAST_ATTEMPT_ROLE,
            };
            const beforeFacts = factCount(ready.trajectory.session);
            const beforeE1 = capture.e1_calls;
            const result = await e3b1SubmitReviewFollowup({
              adapter,
              session: ready.trajectory.session,
              revision: ready.trajectory.revision,
              statement: specialStatement,
              clientTurnId: "e3b1_special_goal_change",
              capture,
            });
            console.log(
              `E3B1_SPECIAL ${JSON.stringify({
                request: capture.last_e1_request,
                raw_output: capture.last_e1_output,
                live: observedAdapter.observed.last
                  ? {
                      ok: observedAdapter.observed.last.ok,
                      status: observedAdapter.observed.last.status,
                      reason: observedAdapter.observed.last.reason,
                    }
                  : null,
                adapter: e3b1AdapterSnap(adapter),
                pending: e3b1PendingSnap(result.session),
                facts: e3b1TurnFacts(result.session, "e3b1_special_goal_change"),
                asr: e3b1TurnAsr(result.session, "e3b1_special_goal_change"),
                assistant: lastAssistant(result.session)?.content ?? null,
                dc_status: result.session.decision_context?.status ?? null,
              })}`,
            );
            assert.equal(result.ok, true);
            assert.equal(capture.e1_calls, beforeE1 + 1);
            assert.equal(capture.old_primary_calls, 0);
            assert.equal(factCount(result.session), beforeFacts);
            assert.equal(
              e3b1TurnFacts(result.session, "e3b1_special_goal_change").length,
              0,
            );
            assert.equal(
              lastAssistant(result.session)?.content,
              E3A_POST_STOP_BOUNDARY,
              "goal_change must stay isolated without a fake summary",
            );
            assert.equal(
              (capture.last_e1_output?.answer as { classification?: string } | undefined)
                ?.classification,
              "goal_change",
            );
            assert.equal(observedAdapter.observed.last?.ok, true);
            assert.equal(observedAdapter.observed.last?.status, "special_flow");
            assert.equal(result.session.decision_context?.status, "draft");
            await e3b1AssertIssuedActionUnbound({
              adapter,
              issuedActionId: issued!,
              session: result.session,
              review: issuedClick.review,
              label: "e3b1_special_goal_change",
            });
            assertZeroE3ASideEffects(
              result.session,
              capture,
              "e3b1_special_goal_change",
            );
            await e3b1RecoverLegalPastAttemptSupplement({
              adapter,
              reviewPlan,
              session: result.session,
              revision: result.session_revision,
              capture,
              label: "e3b1_special_goal_change",
              originalIssuedActionId: issued!,
              originalReview: issuedClick.review,
              originalSessionId: issuedClick.session_id,
            });
          },
        );
      }
    });

    await check("e3b1_async_invalid_json_throw_and_cancel_publish_nothing", async () => {
      const cases: Array<{
        label: string;
        options: {
          rawContent?: string;
          throwOnReview?: boolean;
          abort?: boolean;
        };
        signal?: AbortSignal;
      }> = [
        { label: "invalid_json", options: { rawContent: "{not-json" } },
        { label: "caller_throw", options: { throwOnReview: true } },
      ];
      for (const row of cases) {
        const capture = emptyCapture();
        const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
          current: null,
        };
        const adapter = createLightInterviewReviewTurn();
        await withIsolatedRoute(
          e3b1Hooks(capture, reviewPlan, adapter, row.options),
          capture,
          async () => {
            const ready = await e3b1ReadyMarcus({
              label: `e3b1_${row.label}`,
              capture,
              adapter,
            });
            const review = ready.inspected.summary!.ok
              ? ready.inspected.summary!.review
              : null;
            assert.ok(review, `${row.label}: current D2 summary required`);
            const issuedClick = e3b1CaptureIssuedClick(
              adapter,
              ready.trajectory.session,
              row.label,
            );
            const issued = issuedClick.confirmation_action_id;
            assert.ok(issued, `${row.label}: ready summary must issue an action`);
            reviewPlan.current = {
              kind: "supplement",
              statement: E3B1_SUPPLEMENT_STATEMENT,
              quote: E3B1_SUPPLEMENT_QUOTE,
              role: E3B1_PAST_ATTEMPT_ROLE,
            };
            const beforeFacts = factCount(ready.trajectory.session);
            let result: Awaited<ReturnType<typeof submitE3AFollowup>> | null =
              null;
            let thrown: unknown = null;
            try {
              result = await e3b1SubmitReviewFollowup({
                adapter,
                session: ready.trajectory.session,
                revision: ready.trajectory.revision,
                statement: E3B1_SUPPLEMENT_STATEMENT,
                clientTurnId: `e3b1_${row.label}`,
                capture,
              });
            } catch (err) {
              thrown = err;
            }
            const after = result?.session ?? ready.trajectory.session;
            assert.equal(factCount(after), beforeFacts);
            assert.equal(
              (after.intake_answer_sources ?? []).some(
                (asr) => asr.source_turn_id === `e3b1_${row.label}`,
              ),
              false,
            );
            await e3b1AssertIssuedActionUnbound({
              adapter,
              issuedActionId: issued!,
              session: after,
              review: issuedClick.review,
              label: `e3b1_${row.label}`,
            });
            assertZeroE3ASideEffects(after, capture, `e3b1_${row.label}`);
            void thrown;
          },
        );
      }

      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      const controller = new AbortController();
      let releaseGate: () => void = () => undefined;
      const gate = {
        wait: new Promise<void>((resolve) => {
          releaseGate = resolve;
        }),
        entered: false,
      };
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter, { gate }),
        capture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b1_cancel_wait",
            capture,
            adapter,
          });
          const review = ready.inspected.summary!.ok
            ? ready.inspected.summary!.review
            : null;
          assert.ok(review, "cancel: current D2 summary required");
          const issuedClick = e3b1CaptureIssuedClick(
            adapter,
            ready.trajectory.session,
            "e3b1_cancel_wait",
          );
          const issued = issuedClick.confirmation_action_id;
          assert.ok(issued, "cancel: ready summary must issue an action");
          reviewPlan.current = {
            kind: "supplement",
            statement: E3B1_SUPPLEMENT_STATEMENT,
            quote: E3B1_SUPPLEMENT_QUOTE,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          const pending = e3b1SubmitReviewFollowup({
            adapter,
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: E3B1_SUPPLEMENT_STATEMENT,
            clientTurnId: "e3b1_cancel_wait",
            capture,
            signal: controller.signal,
          });
          await e3b1WaitUntil(
            () => gate.entered === true,
            "e3b1_cancel_wait: caller did not enter the wait gate",
          );
          controller.abort();
          releaseGate();
          let thrown: unknown = null;
          try {
            await pending;
          } catch (err) {
            thrown = err;
          }
          assert.ok(thrown instanceof Error);
          const server = await requireAuthoritativeSession(
            ready.trajectory.session.session_id,
          );
          assert.equal(server.revision, ready.trajectory.revision);
          assert.equal(
            server.last_committed_turn_id,
            ready.trajectory.lastTurnId,
          );
          assert.equal(
            factCount(ready.trajectory.session),
            factCount(
              adapter.currentCommittedSession() ?? ready.trajectory.session,
            ),
          );
          await e3b1AssertIssuedActionUnbound({
            adapter,
            issuedActionId: issued!,
            session: ready.trajectory.session,
            review: issuedClick.review,
            label: "e3b1_cancel_wait",
          });
        },
      );
    });

    await check("e3b1_discard_staging_does_not_restore_old_actions", async () => {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter),
        capture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b1_discard",
            capture,
            adapter,
          });
          const review = ready.inspected.summary!.ok
            ? ready.inspected.summary!.review
            : null;
          assert.ok(review, "discard: current D2 summary required");
          const issuedClick = e3b1CaptureIssuedClick(
            adapter,
            ready.trajectory.session,
            "e3b1_discard",
          );
          const issued = issuedClick.confirmation_action_id;
          assert.ok(issued, "discard: ready summary must issue an action");
          adapter.discardStaging();
          await e3b1AssertIssuedActionUnbound({
            adapter,
            issuedActionId: issued!,
            session: ready.trajectory.session,
            review: issuedClick.review,
            label: "e3b1_discard",
          });
          await e3b1RecoverLegalPastAttemptSupplement({
            adapter,
            reviewPlan,
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            capture,
            label: "e3b1_discard",
            originalIssuedActionId: issued!,
            originalReview: issuedClick.review,
            originalSessionId: issuedClick.session_id,
          });
        },
      );
    });

    await check("e3b1_concurrent_replay_and_stale_revision_are_rejected", async () => {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(e3b1Hooks(capture, reviewPlan, adapter), capture, async () => {
        const ready = await e3b1ReadyMarcus({
          label: "e3b1_concurrency",
          capture,
          adapter,
        });
        const originalClick = e3b1CaptureIssuedClick(
          adapter,
          ready.trajectory.session,
          "e3b1_concurrency",
        );
        const beforeFacts = factCount(ready.trajectory.session);
        reviewPlan.current = {
          kind: "supplement",
          statement: E3B1_SUPPLEMENT_STATEMENT,
          quote: E3B1_SUPPLEMENT_QUOTE,
          role: E3B1_PAST_ATTEMPT_ROLE,
        };
        const first = e3b1SubmitReviewFollowup({
          adapter,
          session: ready.trajectory.session,
          revision: ready.trajectory.revision,
          statement: E3B1_SUPPLEMENT_STATEMENT,
          clientTurnId: "e3b1_concurrent_a",
          capture,
        });
        const second = e3b1SubmitReviewFollowup({
          adapter,
          session: ready.trajectory.session,
          revision: ready.trajectory.revision,
          statement: E3B1_SUPPLEMENT_STATEMENT,
          clientTurnId: "e3b1_concurrent_b",
          capture,
        });
        const settled = await Promise.allSettled([first, second]);
        const wins = settled.filter(
          (row) => row.status === "fulfilled" && row.value.ok,
        );
        assert.equal(wins.length, 1, "same revision must have at most one success");
        const winner = wins[0];
        assert.ok(winner && winner.status === "fulfilled");
        const after = winner.value.session;
        const loser = settled.find(
          (row) => !(row.status === "fulfilled" && row.value.ok),
        );
        assert.ok(loser, "ungated concurrency: loser result required");
        assert.equal(loser?.status, "rejected");
        const loserThrown =
          loser && loser.status === "rejected" ? loser.reason : null;
        const loserBusy =
          loserThrown instanceof Error &&
          loserThrown.message === LIGHT_INTERVIEW_REVIEW_UPDATE_BUSY;
        const loserStaleConflict =
          loserThrown instanceof ClientSessionAuthorityError;
        assert.equal(
          loserBusy || loserStaleConflict,
          true,
          "ungated concurrency: loser must be review_update_busy or an authoritative stale conflict",
        );
        const winnerTurnId =
          after.messages.find(
            (msg) =>
              msg.role === "user" && msg.content === E3B1_SUPPLEMENT_STATEMENT,
          )?.client_id ?? "";
        assert.ok(winnerTurnId, "ungated concurrency: winner turn id required");
        assert.equal(factCount(after), beforeFacts + 1);
        assert.equal(
          (after.decision_context?.reality_facts ?? []).some(
            (row) =>
              row.source_turn_id === winnerTurnId &&
              row.statement === E3B1_SUPPLEMENT_QUOTE,
          ),
          true,
          "ungated concurrency: winner must write the supplement fact",
        );
        const winnerAsr = e3b1TurnAsr(after, winnerTurnId);
        assert.ok(winnerAsr, "ungated concurrency: winner dedicated ASR required");
        assert.equal(winnerAsr?.turn_kind, "final_review_update");
        assert.equal(winnerAsr?.raw_user_statement, E3B1_SUPPLEMENT_STATEMENT);
        assert.equal(
          lastAssistant(after)?.content === E3A_POST_STOP_BOUNDARY,
          false,
          "ungated concurrency: winner must display the new summary",
        );
        const winnerClick = e3b1CaptureIssuedClick(
          adapter,
          after,
          "e3b1_concurrency_after",
        );
        assert.notEqual(
          winnerClick.confirmation_action_id,
          originalClick.confirmation_action_id,
        );
        const staleOriginal = await adapter.confirmLatestSummary({
          event: e3b1ClickEvent(originalClick),
        });
        assert.equal(
          Boolean(
            staleOriginal &&
              typeof staleOriginal === "object" &&
              "ok" in staleOriginal &&
              staleOriginal.ok === true,
          ),
          false,
          "ungated concurrency: original action must stay unusable after the winner summary",
        );
        assert.equal(
          staleOriginal &&
            typeof staleOriginal === "object" &&
            "reason" in staleOriginal
            ? staleOriginal.reason
            : null,
          "confirm_event_binding_mismatch",
        );
        const replay = await submitE3AFollowup({
          session: after,
          revision: winner.value.session_revision,
          statement: E3B1_SUPPLEMENT_STATEMENT,
          clientTurnId: winnerTurnId,
          appendMessage: false,
          capture,
        });
        assert.equal(replay.turn_idempotent, true);
        assert.equal(
          factCount(replay.session),
          factCount(after),
        );
        let stale: unknown = null;
        try {
          await submitE3AFollowup({
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: E3B1_CORRECTION_STATEMENT,
            clientTurnId: "e3b1_stale_correction",
            expectedRevision: ready.trajectory.revision,
            capture,
          });
        } catch (err) {
          stale = err;
        }
        assert.ok(stale instanceof ClientSessionAuthorityError);
        const server = await requireAuthoritativeSession(after.session_id);
        assert.equal(server.revision, winner.value.session_revision);
      });
    });

    await check("e3b1_gated_concurrent_loser_cannot_clobber_winner_staging", async () => {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      let releaseHeld: () => void = () => undefined;
      const gate = {
        wait: new Promise<void>((resolve) => {
          releaseHeld = resolve;
        }),
        entered: false,
      };
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter, { gate }),
        capture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b1_gated_concurrency",
            capture,
            adapter,
          });
          const originalClick = e3b1CaptureIssuedClick(
            adapter,
            ready.trajectory.session,
            "e3b1_gated_concurrency",
          );
          const beforeFacts = factCount(ready.trajectory.session);
          const beforeAsr = (ready.trajectory.session.intake_answer_sources ?? [])
            .length;
          reviewPlan.current = {
            kind: "supplement",
            statement: E3B1_SUPPLEMENT_STATEMENT,
            quote: E3B1_SUPPLEMENT_QUOTE,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          const held = submitE3AFollowup({
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: E3B1_SUPPLEMENT_STATEMENT,
            clientTurnId: "e3b1_gated_concurrent_held",
            capture,
          });
          let winner: Awaited<ReturnType<typeof submitE3AFollowup>> | null =
            null;
          try {
            await e3b1WaitUntil(
              () => gate.entered === true,
              "e3b1_gated_concurrency: held request did not enter the route gate",
            );
            assert.equal(adapter.currentReview(), null);
            assert.equal(adapter.nextClickActionId(), null);
            const heldDuring = await adapter.confirmLatestSummary({
              event: e3b1ClickEvent(originalClick),
            });
            assert.equal(
              heldDuring &&
                typeof heldDuring === "object" &&
                "reason" in heldDuring
                ? heldDuring.reason
                : null,
              "review_update_action_unbound",
              "gated concurrency: original action must stay unbound while the first request is held",
            );
            const beforeLoser = await requireAuthoritativeSession(
              ready.trajectory.session.session_id,
            );
            const beforeLoserE1 = capture.e1_calls;
            let loserThrown: unknown = null;
            let loser: Awaited<ReturnType<typeof submitE3AFollowup>> | null =
              null;
            let loserSettled = false;
            const loserPending = submitE3AFollowup({
              session: ready.trajectory.session,
              revision: ready.trajectory.revision,
              statement: E3B1_SUPPLEMENT_STATEMENT,
              clientTurnId: "e3b1_gated_concurrent_loser",
              capture,
            })
              .then((result) => {
                loser = result;
                loserSettled = true;
                return result;
              })
              .catch((err) => {
                loserThrown = err;
                loserSettled = true;
                return null;
              });
            await e3b1WaitUntil(
              () => loserSettled,
              "e3b1_gated_concurrency: second request did not settle while the owner was gated",
            );
            await loserPending;
            assert.ok(
              loserThrown,
              "gated concurrency: second request must fail at the route while the owner is gated",
            );
            assert.equal(
              Boolean(loser && loser.ok === true),
              false,
              "gated concurrency: second request must not commit while the owner is gated",
            );
            const afterLoser = await requireAuthoritativeSession(
              ready.trajectory.session.session_id,
            );
            assert.equal(afterLoser.revision, beforeLoser.revision);
            assert.equal(
              afterLoser.last_committed_turn_id,
              beforeLoser.last_committed_turn_id,
            );
            assert.equal(afterLoser.snapshot_hash, beforeLoser.snapshot_hash);
            assert.equal(
              capture.e1_calls,
              beforeLoserE1,
              "gated concurrency: rejected second request must not add a caller",
            );
            assert.equal(adapter.currentReview(), null);
            assert.equal(adapter.nextClickActionId(), null);
          } finally {
            releaseHeld();
          }
          winner = await held;
          assert.equal(winner.ok, true);
          assert.equal(factCount(winner.session), beforeFacts + 1);
          assert.equal(
            (winner.session.decision_context?.reality_facts ?? []).some(
              (row) =>
                row.source_turn_id === "e3b1_gated_concurrent_held" &&
                row.statement === E3B1_SUPPLEMENT_QUOTE,
            ),
            true,
            "gated concurrency: owner must write the supplement fact",
          );
          const ownerAsr = e3b1TurnAsr(
            winner.session,
            "e3b1_gated_concurrent_held",
          );
          assert.ok(ownerAsr, "gated concurrency: owner dedicated ASR required");
          assert.equal(ownerAsr?.turn_kind, "final_review_update");
          assert.equal(ownerAsr?.raw_user_statement, E3B1_SUPPLEMENT_STATEMENT);
          assert.equal(
            lastAssistant(winner.session)?.content === E3A_POST_STOP_BOUNDARY,
            false,
            "gated concurrency: owner must display the new summary",
          );
          const server = await requireAuthoritativeSession(
            ready.trajectory.session.session_id,
          );
          assert.equal(server.revision, winner.session_revision);
          assert.equal(
            server.last_committed_turn_id,
            "e3b1_gated_concurrent_held",
          );
          const accepted = await adapter.acceptCommitted({
            session: winner.session,
            revision: winner.session_revision,
          });
          assert.equal(
            accepted.ok,
            true,
            accepted.ok
              ? ""
              : `gated concurrency: owner acceptCommitted failed: ${accepted.reason}`,
          );
          const latest = adapter.currentCommittedSession();
          assert.ok(latest, "gated concurrency: owner baseline required");
          assert.equal(factCount(latest!), beforeFacts + 1);
          assert.equal(
            (latest?.intake_answer_sources ?? []).length,
            beforeAsr + 1,
          );
          assert.equal(
            (latest?.decision_context?.reality_facts ?? []).some(
              (row) => row.source_turn_id === "e3b1_gated_concurrent_loser",
            ),
            false,
            "gated concurrency: loser must not add a fact",
          );
          assert.equal(
            e3b1TurnAsr(latest!, "e3b1_gated_concurrent_loser"),
            null,
            "gated concurrency: loser must not add ASR",
          );
          const ownerClick = e3b1CaptureIssuedClick(
            adapter,
            latest!,
            "e3b1_gated_concurrency_after",
          );
          assert.notEqual(
            ownerClick.confirmation_action_id,
            originalClick.confirmation_action_id,
          );
          const staleOriginal = await adapter.confirmLatestSummary({
            event: e3b1ClickEvent(originalClick),
          });
          assert.equal(
            Boolean(
              staleOriginal &&
                typeof staleOriginal === "object" &&
                "ok" in staleOriginal &&
                staleOriginal.ok === true,
            ),
            false,
            "gated concurrency: original action must stay unusable after the owner summary",
          );
          assert.equal(
            staleOriginal &&
              typeof staleOriginal === "object" &&
              "reason" in staleOriginal
              ? staleOriginal.reason
              : null,
            "confirm_event_binding_mismatch",
          );
        },
      );
    });

    await check("e3b1_outer_cas_fault_does_not_publish_staged_update", async () => {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      const armed = { current: false };
      const sessionId = { current: "" };
      const expectedRevision = { current: 8 };
      const log: Array<Record<string, unknown>> = [];
      const hits = { count: 0 };
      const store = wrapMemoryStoreWithIntakeCasOutageLive({
        armed,
        sessionId,
        expectedRevision,
        turnId: "e3b1_cas_fault",
        log,
        hits,
      });
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter),
        capture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b1_cas_fault",
            capture,
            adapter,
          });
          const issuedClick = e3b1CaptureIssuedClick(
            adapter,
            ready.trajectory.session,
            "e3b1_cas_fault",
          );
          sessionId.current = ready.trajectory.session.session_id;
          expectedRevision.current = ready.trajectory.revision;
          const before = await requireAuthoritativeSession(
            ready.trajectory.session.session_id,
          );
          const beforeBaseline = e3b1CommittedAuthoritySnap(adapter);
          armed.current = true;
          reviewPlan.current = {
            kind: "supplement",
            statement: E3B1_SUPPLEMENT_STATEMENT,
            quote: E3B1_SUPPLEMENT_QUOTE,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          let thrown: unknown = null;
          try {
            await e3b1SubmitReviewFollowup({
              adapter,
              session: ready.trajectory.session,
              revision: ready.trajectory.revision,
              statement: E3B1_SUPPLEMENT_STATEMENT,
              clientTurnId: "e3b1_cas_fault",
              capture,
            });
          } catch (err) {
            thrown = err;
          }
          const server = await requireAuthoritativeSession(
            ready.trajectory.session.session_id,
          );
          assert.ok(thrown instanceof ClientSessionAuthorityError);
          assert.equal(hits.count, 1);
          assert.equal(server.revision, before.revision);
          assert.equal(server.last_committed_turn_id, before.last_committed_turn_id);
          assert.equal(server.snapshot_hash, before.snapshot_hash);
          assert.equal(
            factCount(adapter.currentCommittedSession() ?? ready.trajectory.session),
            factCount(ready.trajectory.session),
          );
          assert.equal(
            adapter.nextClickActionId(),
            null,
            "cas fault: no action may remain after the failed write",
          );
          assert.deepEqual(
            e3b1CommittedAuthoritySnap(adapter),
            beforeBaseline,
            "cas fault: committed authority must stay unchanged",
          );
          const faultClick = await adapter.confirmLatestSummary({
            event: e3b1ClickEvent(issuedClick),
          });
          assert.equal(
            Boolean(
              faultClick &&
                typeof faultClick === "object" &&
                "ok" in faultClick &&
                faultClick.ok === true,
            ),
            false,
            "cas fault: original issued action must stay unusable",
          );
          assert.equal(
            faultClick &&
              typeof faultClick === "object" &&
              "reason" in faultClick
              ? faultClick.reason
              : null,
            "review_update_action_unbound",
            "cas fault: original issued action must be review_update_action_unbound",
          );
          armed.current = false;
          const retry = await e3b1SubmitReviewFollowup({
            adapter,
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: E3B1_SUPPLEMENT_STATEMENT,
            clientTurnId: "e3b1_cas_retry",
            capture,
          });
          assert.equal(retry.ok, true);
          const retryFact = (retry.session.decision_context?.reality_facts ?? []).find(
            (row) =>
              row.source_turn_id === "e3b1_cas_retry" &&
              row.statement === E3B1_SUPPLEMENT_QUOTE,
          );
          const retryAsr = e3b1TurnAsr(retry.session, "e3b1_cas_retry");
          assert.ok(retryFact, "cas retry: legal supplement must write the new fact");
          assert.ok(retryAsr, "cas retry: dedicated review ASR required");
          assert.equal(retryAsr?.turn_kind, "final_review_update");
          assert.equal(retryAsr?.raw_user_statement, E3B1_SUPPLEMENT_STATEMENT);
          assert.equal(
            lastAssistant(retry.session)?.content === E3A_POST_STOP_BOUNDARY,
            false,
            "cas retry: displayed summary must be regenerated",
          );
          const retryClick = e3b1CaptureIssuedClick(
            adapter,
            retry.session,
            "e3b1_cas_retry",
          );
          assert.notEqual(
            retryClick.confirmation_action_id,
            issuedClick.confirmation_action_id,
            "cas retry: restored summary must issue an independent action",
          );
          const staleAfterRetry = await adapter.confirmLatestSummary({
            event: e3b1ClickEvent(issuedClick),
          });
          assert.equal(
            Boolean(
              staleAfterRetry &&
                typeof staleAfterRetry === "object" &&
                "ok" in staleAfterRetry &&
                staleAfterRetry.ok === true,
            ),
            false,
            "cas retry: original issued action must stay unusable after the new summary",
          );
          assert.equal(
            staleAfterRetry &&
              typeof staleAfterRetry === "object" &&
              "reason" in staleAfterRetry
              ? staleAfterRetry.reason
              : null,
            "confirm_event_binding_mismatch",
            "cas retry: original same-adapter event must be confirm_event_binding_mismatch",
          );
        },
        store,
      );
    });

    async function e3b1RunReceiptMutation(input: {
      label: string;
      mutate: (session: POJUSessionState, revision: number) => {
        session: POJUSessionState;
        revision: number;
      };
      firstSummary: boolean;
    }): Promise<void> {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter),
        capture,
        async () => {
          if (input.firstSummary) {
            const trajectory = await rebuildE3AReadyMarcus(
              input.label,
              capture,
            );
            await assertE3AReadySummary({
              trajectory,
              capture,
              label: input.label,
            });
            e3b1RequireReceiptIdentity(trajectory.session, input.label);
            assertRealRoute(capture);
            assert.equal(adapter.currentCommittedSession(), null);
            assert.equal(adapter.nextClickActionId(), null);
            assert.equal(adapter.hasAcceptedSummary(), false);
            const mutated = input.mutate(
              trajectory.session,
              trajectory.revision,
            );
            await adapter.acceptCommitted({
              session: mutated.session,
              revision: mutated.revision,
            });
            await e3b1AssertRejectedReceipt({
              adapter,
              label: input.label,
              baseline: null,
            });
            return;
          }
          const ready = await e3b1ReadyMarcus({
            label: `${input.label}_ready`,
            capture,
            adapter,
          });
          const originalClick = e3b1CaptureIssuedClick(
            adapter,
            ready.trajectory.session,
            `${input.label}_ready`,
          );
          const baseline = e3b1CommittedAuthoritySnap(adapter);
          assert.ok(baseline, `${input.label}: accepted first-summary baseline required`);
          reviewPlan.current = {
            kind: "supplement",
            statement: E3B1_SUPPLEMENT_STATEMENT,
            quote: E3B1_SUPPLEMENT_QUOTE,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          const followup = await submitE3AFollowup({
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: E3B1_SUPPLEMENT_STATEMENT,
            clientTurnId: `${input.label}_supplement`,
            capture,
          });
          assert.equal(followup.ok, true);
          assertRealRoute(capture);
          e3b1RequireReceiptIdentity(followup.session, input.label);
          assert.equal(
            (followup.session.decision_context?.reality_facts ?? []).some(
              (row) =>
                row.source_turn_id === `${input.label}_supplement` &&
                row.statement === E3B1_SUPPLEMENT_QUOTE,
            ),
            true,
            `${input.label}: real update receipt must write the supplement fact`,
          );
          const asr = e3b1TurnAsr(
            followup.session,
            `${input.label}_supplement`,
          );
          assert.ok(asr, `${input.label}: real update receipt must keep dedicated ASR`);
          assert.equal(asr?.turn_kind, "final_review_update");
          assert.equal(adapter.hasAcceptedSummary(), false);
          assert.equal(adapter.nextClickActionId(), null);
          assert.deepEqual(
            e3b1CommittedAuthoritySnap(adapter),
            baseline,
            `${input.label}: update receipt must remain unaccepted before mutation`,
          );
          const mutated = input.mutate(
            followup.session,
            followup.session_revision,
          );
          await adapter.acceptCommitted({
            session: mutated.session,
            revision: mutated.revision,
          });
          await e3b1AssertRejectedReceipt({
            adapter,
            label: input.label,
            baseline,
            originalClick,
          });
        },
      );
    }

    const e3b1Fu2Mutations: Array<{
      suffix: string;
      mutate: (session: POJUSessionState, revision: number) => {
        session: POJUSessionState;
        revision: number;
      };
    }> = [
      {
        suffix: "appended_body",
        mutate: (session, revision) => ({
          session: e3b1MutateReceiptBody(session),
          revision,
        }),
      },
      {
        suffix: "assistant_id",
        mutate: (session, revision) => ({
          session: e3b1MutateReceiptAssistantId(session),
          revision,
        }),
      },
      {
        suffix: "wrong_revision",
        mutate: (session, revision) =>
          e3b1MutateReceiptWrongRevision(session, revision + 7),
      },
      {
        suffix: "prior_revision",
        mutate: (session, revision) => {
          assert.equal(
            revision >= 1,
            true,
            "prior-revision mutation requires a positive authentic receipt revision",
          );
          return e3b1MutateReceiptWrongRevision(session, revision - 1);
        },
      },
      {
        suffix: "asr_locator",
        mutate: (session, revision) => ({
          session: e3b1MutateReceiptAsrLocator(session),
          revision,
        }),
      },
    ];

    for (const row of e3b1Fu2Mutations) {
      await check(`e3b1_fu2_first_summary_${row.suffix}_must_not_authorize`, async () => {
        await e3b1RunReceiptMutation({
          label: `e3b1_fu2_first_${row.suffix}`,
          mutate: row.mutate,
          firstSummary: true,
        });
      });
      await check(`e3b1_fu2_update_${row.suffix}_must_not_authorize`, async () => {
        await e3b1RunReceiptMutation({
          label: `e3b1_fu2_update_${row.suffix}`,
          mutate: row.mutate,
          firstSummary: false,
        });
      });
    }

    await check("e3b1_fu2_first_summary_discard_during_rebuild_must_not_authorize", async () => {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter),
        capture,
        async () => {
          const trajectory = await rebuildE3AReadyMarcus(
            "e3b1_fu2_first_discard_rebuild",
            capture,
          );
          await assertE3AReadySummary({
            trajectory,
            capture,
            label: "e3b1_fu2_first_discard_rebuild",
          });
          e3b1RequireReceiptIdentity(
            trajectory.session,
            "e3b1_fu2_first_discard_rebuild",
          );
          assertRealRoute(capture);
          const pendingAccept = adapter.acceptCommitted({
            session: trajectory.session,
            revision: trajectory.revision,
          });
          adapter.discardStaging();
          await pendingAccept;
          await e3b1AssertRejectedReceipt({
            adapter,
            label: "e3b1_fu2_first_discard_rebuild",
            baseline: null,
          });
        },
      );
    });

    await check("e3b1_fu2_update_discard_during_rebuild_must_not_authorize", async () => {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter),
        capture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b1_fu2_update_discard_rebuild",
            capture,
            adapter,
          });
          const originalClick = e3b1CaptureIssuedClick(
            adapter,
            ready.trajectory.session,
            "e3b1_fu2_update_discard_rebuild",
          );
          const baseline = e3b1CommittedAuthoritySnap(adapter);
          assert.ok(
            baseline,
            "e3b1_fu2_update_discard_rebuild: accepted first-summary baseline required",
          );
          reviewPlan.current = {
            kind: "supplement",
            statement: E3B1_SUPPLEMENT_STATEMENT,
            quote: E3B1_SUPPLEMENT_QUOTE,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          const followup = await submitE3AFollowup({
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: E3B1_SUPPLEMENT_STATEMENT,
            clientTurnId: "e3b1_fu2_update_discard_rebuild_supplement",
            capture,
          });
          assert.equal(followup.ok, true);
          assertRealRoute(capture);
          e3b1RequireReceiptIdentity(
            followup.session,
            "e3b1_fu2_update_discard_rebuild",
          );
          assert.equal(adapter.hasAcceptedSummary(), false);
          assert.deepEqual(
            e3b1CommittedAuthoritySnap(adapter),
            baseline,
            "e3b1_fu2_update_discard_rebuild: update receipt must remain unaccepted before discard",
          );
          const pendingAccept = adapter.acceptCommitted({
            session: followup.session,
            revision: followup.session_revision,
          });
          adapter.discardStaging();
          await pendingAccept;
          await e3b1AssertRejectedReceipt({
            adapter,
            label: "e3b1_fu2_update_discard_rebuild",
            baseline,
            originalClick,
          });
        },
      );
    });

    async function e3b1RunInboundBaselineTamper(input: {
      label: string;
      mutate: (session: POJUSessionState) => POJUSessionState;
    }): Promise<void> {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      const observedAdapter = e3b1ObserveAdapter(adapter);
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, observedAdapter.hook),
        capture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: input.label,
            capture,
            adapter,
          });
          const originalClick = e3b1CaptureIssuedClick(
            adapter,
            ready.trajectory.session,
            input.label,
          );
          const baseline = e3b1CommittedAuthoritySnap(adapter);
          const originalEvidence = e3b1PrivateEvidenceSnap(
            ready.trajectory.session,
          );
          assert.ok(baseline, `${input.label}: accepted first-summary baseline required`);
          const uploaded = input.mutate(ready.trajectory.session);
          assert.equal(
            uploaded.session_revision ?? ready.trajectory.revision,
            ready.trajectory.revision,
            `${input.label}: inbound tamper must keep the legal revision`,
          );
          assert.notDeepEqual(
            e3b1PrivateEvidenceSnap(uploaded),
            originalEvidence,
            `${input.label}: uploaded session must actually change one existing evidence field`,
          );
          reviewPlan.current = {
            kind: "supplement",
            statement: E3B1_SUPPLEMENT_STATEMENT,
            quote: E3B1_SUPPLEMENT_QUOTE,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          const beforeFacts = factCount(ready.trajectory.session);
          const beforeE1 = capture.e1_calls;
          const beforeServer = await requireAuthoritativeSession(
            ready.trajectory.session.session_id,
          );
          let thrown: unknown = null;
          let result: Awaited<ReturnType<typeof submitE3AFollowup>> | null =
            null;
          try {
            result = await submitE3AFollowup({
              session: uploaded,
              revision: ready.trajectory.revision,
              statement: E3B1_SUPPLEMENT_STATEMENT,
              clientTurnId: `${input.label}_tamper`,
              capture,
            });
          } catch (err) {
            thrown = err;
          }
          const afterServer = await requireAuthoritativeSession(
            ready.trajectory.session.session_id,
          );
          console.log(
            `E3B1_FU3 ${JSON.stringify({
              label: input.label,
              thrown: thrown ? e3b1RouteRejectLocation(thrown) : null,
              ok: result?.ok ?? null,
              e1_delta: capture.e1_calls - beforeE1,
              live: observedAdapter.observed.last
                ? {
                    ok: observedAdapter.observed.last.ok,
                    status: observedAdapter.observed.last.status,
                    reason: observedAdapter.observed.last.reason,
                  }
                : null,
              adapter: e3b1AdapterSnap(adapter),
              assistant: result ? lastAssistant(result.session)?.content ?? null : null,
              facts: result ? factCount(result.session) : null,
              server_before: {
                revision: beforeServer.revision,
                last_committed_turn_id: beforeServer.last_committed_turn_id,
                snapshot_hash: beforeServer.snapshot_hash,
              },
              server_after: {
                revision: afterServer.revision,
                last_committed_turn_id: afterServer.last_committed_turn_id,
                snapshot_hash: afterServer.snapshot_hash,
              },
            })}`,
          );
          if (thrown) {
            assert.equal(
              afterServer.revision,
              beforeServer.revision,
              `${input.label}: early route reject must keep the remote revision`,
            );
            assert.equal(
              afterServer.last_committed_turn_id,
              beforeServer.last_committed_turn_id,
              `${input.label}: early route reject must keep the committed turn`,
            );
            assert.equal(
              afterServer.snapshot_hash,
              beforeServer.snapshot_hash,
              `${input.label}: early route reject must keep the remote snapshot`,
            );
            assert.deepEqual(
              e3b1CommittedAuthoritySnap(adapter),
              baseline,
              `${input.label}: early route reject must keep the adapter baseline`,
            );
            return;
          }
          assert.ok(result, `${input.label}: accepted tamper turn must return a real route receipt`);
          assert.equal(result!.ok, true);
          assertRealRoute(capture);
          assert.equal(
            capture.e1_calls,
            beforeE1,
            `${input.label}: inbound evidence reject must add zero model calls`,
          );
          assert.equal(
            factCount(result!.session),
            beforeFacts,
            `${input.label}: inbound evidence reject must add zero facts`,
          );
          assert.equal(
            e3b1TurnFacts(result!.session, `${input.label}_tamper`).length,
            0,
            `${input.label}: tamper turn must not write a new fact`,
          );
          assert.equal(
            e3b1TurnAsr(result!.session, `${input.label}_tamper`),
            null,
            `${input.label}: tamper turn must not write dedicated review ASR`,
          );
          await e3b1AssertIssuedActionUnbound({
            adapter,
            issuedActionId: originalClick.confirmation_action_id,
            session: result!.session,
            review: originalClick.review,
            label: input.label,
          });
          const accepted = await adapter.acceptCommitted({
            session: result!.session,
            revision: result!.session_revision,
          });
          console.log(
            `E3B1_FU3_ACCEPT ${JSON.stringify({
              label: input.label,
              accepted,
              committed: adapter.currentCommittedSession()
                ? e3b1PrivateEvidenceSnap(adapter.currentCommittedSession()!)
                : null,
              original: originalEvidence,
            })}`,
          );
          const committed = adapter.currentCommittedSession();
          assert.ok(committed, `${input.label}: recovery baseline required after inbound reject`);
          assert.deepEqual(
            e3b1PrivateEvidenceSnap(committed!),
            originalEvidence,
            `${input.label}: adapter must not admit the tampered inbound ASR or fact body`,
          );
          assert.equal(
            adapter.nextClickActionId(),
            null,
            `${input.label}: tampered inbound receipt must not publish a new action`,
          );
          const confirm = await adapter.confirmLatestSummary({
            event: e3b1ClickEvent(originalClick),
          });
          assert.equal(
            Boolean(
              confirm &&
                typeof confirm === "object" &&
                "ok" in confirm &&
                confirm.ok === true,
            ),
            false,
            `${input.label}: tampered inbound turn must not confirm`,
          );
          const recoverFrom = adapter.currentCommittedSession();
          assert.ok(recoverFrom, `${input.label}: correct recovery session required`);
          await e3b1RecoverLegalPastAttemptSupplement({
            adapter,
            reviewPlan,
            session: recoverFrom!,
            revision: afterServer.revision,
            capture,
            label: input.label,
            originalIssuedActionId: originalClick.confirmation_action_id,
            originalReview: originalClick.review,
            originalSessionId: originalClick.session_id,
          });
        },
      );
    }

    await check("e3b1_fu3_inbound_asr_locator_must_not_replace_recovery_baseline", async () => {
      await e3b1RunInboundBaselineTamper({
        label: "e3b1_fu3_inbound_asr_locator",
        mutate: e3b1MutateReceiptAsrLocator,
      });
    });

    await check("e3b1_fu3_inbound_fact_statement_must_not_replace_recovery_baseline", async () => {
      await e3b1RunInboundBaselineTamper({
        label: "e3b1_fu3_inbound_fact_statement",
        mutate: e3b1MutateInboundFactStatement,
      });
    });

    await check("e3b2a_bound_vague_clarification_must_be_sent", async () => {
      const boundVagueStatement =
        "I might have reviewed the written Austin offer, but I am not sure.";
      const boundVagueQuote = "reviewed the written Austin offer";
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter, {
          buildReviewOutput: (request, statement) =>
            fixture.syntheticLightSpecialOutput({
              request: request as Parameters<
                Fixture["syntheticLightSpecialOutput"]
              >[0]["request"],
              statement,
              locale: "en",
              classification: "vague_answer",
              protectionKind: "valid_uncertain",
              askMode: "no_ask",
              changes: [
                e2dLocatedChange({
                  statement,
                  quote: boundVagueQuote,
                  role: E3B1_PAST_ATTEMPT_ROLE,
                  certainty: "unclear",
                }),
              ],
              next: null,
            }),
        }),
        capture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b2a_bound_vague_send",
            capture,
            adapter,
          });
          const review = ready.inspected.summary!.ok
            ? ready.inspected.summary!.review
            : null;
          assert.ok(review, "e3b2a: current D2 summary required");
          const references = buildFinalReviewEditReferences({
            session: ready.trajectory.session,
            review: review!,
            d1Authenticated: true,
          });
          const openPastAttempt = references.filter(
            (row) =>
              row.kind === "open_need" &&
              row.need_id === E3B1_PAST_ATTEMPT_NEED &&
              row.dir_id === "DIR-PAST-ATTEMPTS" &&
              row.fact_role === "past_attempt" &&
              row.role_code === E3B1_PAST_ATTEMPT_ROLE,
          );
          if (openPastAttempt.length !== 1) {
            e2dBlock("e3b2a_precondition_blocked", {
              reason: "bound_vague_past_attempt_open_need_not_unique",
              references,
              open_past_attempt: openPastAttempt,
            });
          }
          const offsets = fixture.quoteOffsetsAgainstTrimmed(
            boundVagueStatement,
            boundVagueQuote,
          );
          const issuedClick = e3b1CaptureIssuedClick(
            adapter,
            ready.trajectory.session,
            "e3b2a_bound_vague_send",
          );
          const issued = issuedClick.confirmation_action_id;
          assert.ok(issued, "e3b2a: ready summary must issue an action");
          reviewPlan.current = {
            kind: "supplement",
            statement: boundVagueStatement,
            quote: boundVagueQuote,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          const beforeFacts = factCount(ready.trajectory.session);
          const beforeAsr = (ready.trajectory.session.intake_answer_sources ?? [])
            .length;
          const beforeAsked = budgetAsked(ready.trajectory.session);
          const beforeClaims = e2dFuClaimRows(ready.trajectory.session).length;
          const beforeSent =
            ready.trajectory.session.decision_understanding?.last_sent_question
              ?.plan_id ?? null;
          const beforeE1 = capture.e1_calls;
          const result = await e3b1SubmitReviewFollowup({
            adapter,
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: boundVagueStatement,
            clientTurnId: "e3b2a_bound_vague_send",
            capture,
          });
          const pending = result.session.pending_answer_resolution;
          const item = pending?.unresolved_items?.[0] ?? null;
          const plan = pending?.clarification_plan ?? null;
          const asr = e3b1TurnAsr(result.session, "e3b2a_bound_vague_send");
          const sent =
            result.session.decision_understanding?.last_sent_question ?? null;
          const claims = e2dFuClaimRows(result.session);
          const matchingClaim = claims.find(
            (row) =>
              row.plan_id === (plan?.plan_id ?? pending?.clarification_plan_id) &&
              row.status === "confirmed",
          );
          console.log(
            `E3B2A_SEND ${JSON.stringify({
              authorization: openPastAttempt,
              source: {
                statement: boundVagueStatement,
                quote: boundVagueQuote,
                source_start: offsets.source_start,
                source_end: offsets.source_end,
              },
              request: capture.last_e1_request,
              raw_output: capture.last_e1_output,
              pending: e3b1PendingSnap(result.session),
              clarification_plan: plan
                ? {
                    plan_id: plan.plan_id,
                    question_text: plan.question_text,
                    need_ids: [...(plan.need_ids ?? [])],
                    dir_ids: [...(plan.dir_ids ?? [])],
                    fact_role_codes: [...(plan.fact_role_codes ?? [])],
                  }
                : null,
              clarification_plan_id: pending?.clarification_plan_id ?? null,
              resolving_item_id: pending?.resolving_item_id ?? null,
              final_review_c_bind: pending?.final_review_c_bind ?? null,
              asr,
              last_sent: sent
                ? {
                    plan_id: sent.plan_id,
                    question_text: sent.question_text,
                    dir_ids: [...(sent.dir_ids ?? [])],
                    ddr_ids: [...(sent.ddr_ids ?? [])],
                  }
                : null,
              revision_before: ready.trajectory.revision,
              revision_after: result.session_revision,
              asked_before: beforeAsked,
              asked_after: budgetAsked(result.session),
              claims_before: beforeClaims,
              claims_after: claims.map((row) => ({
                plan_id: row.plan_id,
                status: row.status,
              })),
              assistant: lastAssistant(result.session)?.content ?? null,
              adapter: e3b1AdapterSnap(adapter),
            })}`,
          );
          assert.equal(result.ok, true);
          const complete = assertRealRoute(capture);
          assert.equal(
            result.session_revision,
            ready.trajectory.revision + 1,
            "e3b2a: CAS must advance exactly one revision",
          );
          assert.equal(complete.session_revision, result.session_revision);
          const server = await requireAuthoritativeSession(
            result.session.session_id,
          );
          assert.equal(server.revision, result.session_revision);
          assert.equal(capture.e1_calls, beforeE1 + 1);
          assert.equal(capture.old_primary_calls, 0);
          assert.equal(factCount(result.session), beforeFacts);
          assert.equal(
            e3b1TurnFacts(result.session, "e3b2a_bound_vague_send").length,
            0,
            "e3b2a: bound vague must not invent an explicit fact",
          );
          assert.ok(
            pending,
            "e3b2a: real pending_answer_resolution required",
          );
          assert.equal(pending?.status, "pending");
          assert.equal((pending?.unresolved_items.length ?? 0) >= 1, true);
          assert.equal(item?.source_turn_id, "e3b2a_bound_vague_send");
          assert.equal(item?.source_quote, boundVagueQuote);
          assert.equal(item?.located_start, offsets.source_start);
          assert.equal(item?.located_end, offsets.source_end);
          assert.equal(
            (item?.authorized_role_codes ?? []).includes(E3B1_PAST_ATTEMPT_ROLE),
            true,
          );
          assert.ok(asr, "e3b2a: dedicated review ASR required");
          assert.equal(asr?.turn_kind, "final_review_update");
          assert.equal(asr?.raw_user_statement, boundVagueStatement);
          assert.ok(
            asr?.final_review_update,
            "e3b2a: dedicated review ASR bind required",
          );
          assert.equal(
            (result.session.intake_answer_sources ?? []).length,
            beforeAsr + 1,
          );
          assert.equal(item?.reason, "unclear_certainty");
          assert.ok(
            pending?.final_review_c_bind,
            "e3b2a: real final_review_c_bind required",
          );
          assert.equal(
            pending?.final_review_c_bind?.source_turn_id,
            "e3b2a_bound_vague_send",
          );
          if (
            !plan ||
            typeof plan.plan_id !== "string" ||
            !plan.plan_id.trim() ||
            typeof plan.question_text !== "string" ||
            !plan.question_text.trim() ||
            pending?.clarification_plan_id !== plan.plan_id ||
            pending?.resolving_item_id !== item?.item_id ||
            plan.collection_mode !== "clarification"
          ) {
            throw new Error(
              `STOP: e3b2a actual pending has no legal clarification_plan ${JSON.stringify({
                pending_status: pending?.status ?? null,
                clarification_plan_id: pending?.clarification_plan_id ?? null,
                clarification_plan: plan,
                resolving_item_id: pending?.resolving_item_id ?? null,
                pending_authorized_dir_ids: pending?.authorized_dir_ids ?? null,
                pending_authorized_role_codes:
                  pending?.authorized_role_codes ?? null,
                item,
                item_reason: item?.reason ?? null,
                item_authorized_dir_ids: item?.authorized_dir_ids ?? null,
                item_authorized_ddr_ids: item?.authorized_ddr_ids ?? null,
                last_sent: sent
                  ? {
                      plan_id: sent.plan_id,
                      question_text: sent.question_text,
                      dir_ids: [...(sent.dir_ids ?? [])],
                      ddr_ids: [...(sent.ddr_ids ?? [])],
                    }
                  : null,
                asr,
                final_review_c_bind: pending?.final_review_c_bind ?? null,
                assistant: lastAssistant(result.session)?.content ?? null,
              })}`,
            );
          }
          assert.equal(
            sent?.plan_id,
            plan.plan_id,
            "e3b2a: clarification plan must actually be sent",
          );
          assert.equal(
            sent?.question_text,
            plan.question_text,
            "e3b2a: sent question must reuse the existing plan text",
          );
          assert.notEqual(
            sent?.plan_id,
            beforeSent,
            "e3b2a: clarification send must not reuse the prior sent plan",
          );
          assert.equal(
            lastAssistant(result.session)?.content,
            plan.question_text,
            "e3b2a: assistant must display the authorized clarification question",
          );
          assert.notEqual(
            lastAssistant(result.session)?.content,
            E3A_POST_STOP_BOUNDARY,
            "e3b2a: protection copy must not replace the clarification send",
          );
          assert.equal(
            budgetAsked(result.session),
            beforeAsked + 1,
            "e3b2a: clarification send must consume one question budget",
          );
          assert.ok(
            matchingClaim,
            "e3b2a: matching confirmed send claim required",
          );
          assert.equal(
            adapter.nextClickActionId(),
            null,
            "e3b2a: clarification must not issue a confirmable summary action",
          );
          await e3b1AssertIssuedActionUnbound({
            adapter,
            issuedActionId: issued!,
            session: result.session,
            review: issuedClick.review,
            label: "e3b2a_bound_vague_send",
          });
          assertZeroE3ASideEffects(
            result.session,
            capture,
            "e3b2a_bound_vague_send",
          );
        },
      );
    });

    await check("e3b2a_reject_unauthorized_source_does_not_send", async () => {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter, {
          buildReviewOutput: (request, statement) =>
            e3b2aBoundVagueOutput(
              request,
              statement,
              undefined,
              "v1/dir/DIR-UNAUTHORIZED/role/past_attempt",
            ),
        }),
        capture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b2a_reject_unauthorized",
            capture,
            adapter,
          });
          const issuedClick = e3b1CaptureIssuedClick(
            adapter,
            ready.trajectory.session,
            "e3b2a_reject_unauthorized",
          );
          reviewPlan.current = {
            kind: "supplement",
            statement: E3B2A_BOUND_VAGUE_STATEMENT,
            quote: E3B2A_BOUND_VAGUE_QUOTE,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          const beforeAsked = budgetAsked(ready.trajectory.session);
          const beforeClaims = e2dFuClaimRows(ready.trajectory.session).length;
          const result = await e3b1SubmitReviewFollowup({
            adapter,
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: E3B2A_BOUND_VAGUE_STATEMENT,
            clientTurnId: "e3b2a_reject_unauthorized",
            capture,
          });
          assert.equal(result.ok, true);
          assert.equal(
            e3b2aClarificationWasSent(
              result.session,
              "e3b2a_reject_unauthorized",
            ),
            false,
            "unauthorized source must not send clarification",
          );
          assert.equal(
            lastAssistant(result.session)?.content,
            E3A_POST_STOP_BOUNDARY,
          );
          assert.equal(budgetAsked(result.session), beforeAsked);
          assert.equal(e2dFuClaimRows(result.session).length, beforeClaims);
          assert.equal(adapter.nextClickActionId(), null);
          await e3b1AssertIssuedActionUnbound({
            adapter,
            issuedActionId: issuedClick.confirmation_action_id!,
            session: result.session,
            review: issuedClick.review,
            label: "e3b2a_reject_unauthorized",
          });
          assertZeroE3ASideEffects(
            result.session,
            capture,
            "e3b2a_reject_unauthorized",
          );
        },
      );
    });

    await check("e3b2a_reject_locator_damage_does_not_send", async () => {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter, {
          buildReviewOutput: (request, statement) =>
            e3b2aBoundVagueOutput(request, statement, (output) => {
              const answer = output.answer as {
                changes?: Array<{ source_start?: number; source_end?: number }>;
              };
              if (answer?.changes?.[0]) {
                answer.changes[0].source_start = 0;
                answer.changes[0].source_end = 4;
              }
              return output;
            }),
        }),
        capture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b2a_reject_locator",
            capture,
            adapter,
          });
          const issuedClick = e3b1CaptureIssuedClick(
            adapter,
            ready.trajectory.session,
            "e3b2a_reject_locator",
          );
          reviewPlan.current = {
            kind: "supplement",
            statement: E3B2A_BOUND_VAGUE_STATEMENT,
            quote: E3B2A_BOUND_VAGUE_QUOTE,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          const beforeAsked = budgetAsked(ready.trajectory.session);
          const beforeClaims = e2dFuClaimRows(ready.trajectory.session).length;
          const result = await e3b1SubmitReviewFollowup({
            adapter,
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: E3B2A_BOUND_VAGUE_STATEMENT,
            clientTurnId: "e3b2a_reject_locator",
            capture,
          });
          assert.equal(result.ok, true);
          assert.equal(
            e3b2aClarificationWasSent(result.session, "e3b2a_reject_locator"),
            false,
            "damaged locator must not send clarification",
          );
          assert.equal(
            lastAssistant(result.session)?.content,
            E3A_POST_STOP_BOUNDARY,
          );
          assert.equal(budgetAsked(result.session), beforeAsked);
          assert.equal(e2dFuClaimRows(result.session).length, beforeClaims);
          assert.equal(adapter.nextClickActionId(), null);
          await e3b1AssertIssuedActionUnbound({
            adapter,
            issuedActionId: issuedClick.confirmation_action_id!,
            session: result.session,
            review: issuedClick.review,
            label: "e3b2a_reject_locator",
          });
          assertZeroE3ASideEffects(
            result.session,
            capture,
            "e3b2a_reject_locator",
          );
        },
      );
    });

    await check("e3b2a_reject_budget_exhausted_does_not_send", async () => {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter, {
          buildReviewOutput: (request, statement) =>
            e3b2aBoundVagueOutput(request, statement),
        }),
        capture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b2a_reject_budget",
            capture,
            adapter,
          });
          const issuedClick = e3b1CaptureIssuedClick(
            adapter,
            ready.trajectory.session,
            "e3b2a_reject_budget",
          );
          const hardLimit =
            ready.trajectory.session.decision_understanding?.budget
              .hard_budget_limit;
          assert.equal(typeof hardLimit, "number");
          const tampered = e2dFuWithBudgetPatch(
            ready.trajectory.session,
            (budget) => ({
              ...budget,
              session_asked_count: hardLimit!,
            }),
          );
          reviewPlan.current = {
            kind: "supplement",
            statement: E3B2A_BOUND_VAGUE_STATEMENT,
            quote: E3B2A_BOUND_VAGUE_QUOTE,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          const beforeClaims = e2dFuClaimRows(tampered).length;
          const result = await e3b1SubmitReviewFollowup({
            adapter,
            session: tampered,
            revision: ready.trajectory.revision,
            statement: E3B2A_BOUND_VAGUE_STATEMENT,
            clientTurnId: "e3b2a_reject_budget",
            capture,
          });
          assert.equal(result.ok, true);
          assert.equal(
            e3b2aClarificationWasSent(result.session, "e3b2a_reject_budget"),
            false,
            "exhausted budget must not send clarification",
          );
          assert.equal(
            lastAssistant(result.session)?.content,
            E3A_POST_STOP_BOUNDARY,
          );
          assert.equal(budgetAsked(result.session), hardLimit);
          assert.equal(e2dFuClaimRows(result.session).length, beforeClaims);
          assert.equal(adapter.nextClickActionId(), null);
          await e3b1AssertIssuedActionUnbound({
            adapter,
            issuedActionId: issuedClick.confirmation_action_id!,
            session: result.session,
            review: issuedClick.review,
            label: "e3b2a_reject_budget",
          });
          assertZeroE3ASideEffects(
            result.session,
            capture,
            "e3b2a_reject_budget",
          );
        },
      );
    });

    await check("e3b2a_reject_existing_claim_does_not_send", async () => {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const adapter = createLightInterviewReviewTurn();
      const turnId = "e3b2a_reject_claimed";
      const existingPlanId = `qp_certainty_clarify_${turnId}_${turnId}#0`;
      await withIsolatedRoute(
        e3b1Hooks(capture, reviewPlan, adapter, {
          buildReviewOutput: (request, statement) =>
            e3b2aBoundVagueOutput(request, statement),
        }),
        capture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b2a_reject_claimed",
            capture,
            adapter,
          });
          const issuedClick = e3b1CaptureIssuedClick(
            adapter,
            ready.trajectory.session,
            "e3b2a_reject_claimed",
          );
          const tampered = e2dFuWithBudgetPatch(
            ready.trajectory.session,
            (budget) => ({
              ...budget,
              clarification_claims: [
                ...(budget.clarification_claims ?? []),
                {
                  plan_id: existingPlanId,
                  status: "confirmed",
                  claimed_at: fixture.DI21_SYNTH_NOW,
                  confirmed_at: fixture.DI21_SYNTH_NOW,
                  send_event_id: "e3b2a_foreign_send",
                },
              ],
            }),
          );
          reviewPlan.current = {
            kind: "supplement",
            statement: E3B2A_BOUND_VAGUE_STATEMENT,
            quote: E3B2A_BOUND_VAGUE_QUOTE,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          const beforeAsked = budgetAsked(tampered);
          const result = await e3b1SubmitReviewFollowup({
            adapter,
            session: tampered,
            revision: ready.trajectory.revision,
            statement: E3B2A_BOUND_VAGUE_STATEMENT,
            clientTurnId: turnId,
            capture,
          });
          const kept = e2dFuClaimRows(result.session).find(
            (row) => row.plan_id === existingPlanId,
          );
          assert.equal(result.ok, true);
          assert.equal(
            e3b2aClarificationWasSent(result.session, turnId),
            false,
            "existing claim must not send clarification again",
          );
          assert.equal(
            lastAssistant(result.session)?.content,
            E3A_POST_STOP_BOUNDARY,
          );
          assert.equal(budgetAsked(result.session), beforeAsked);
          assert.equal(kept?.status, "confirmed");
          assert.equal(kept?.send_event_id, "e3b2a_foreign_send");
          assert.equal(adapter.nextClickActionId(), null);
          await e3b1AssertIssuedActionUnbound({
            adapter,
            issuedActionId: issuedClick.confirmation_action_id!,
            session: result.session,
            review: issuedClick.review,
            label: "e3b2a_reject_claimed",
          });
          assertZeroE3ASideEffects(
            result.session,
            capture,
            "e3b2a_reject_claimed",
          );
        },
      );
    });

    await check("e3b2a_cancel_replay_and_cas_fail_do_not_publish_send", async () => {
      const cancelCapture = emptyCapture();
      const cancelPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const cancelAdapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(
        e3b1Hooks(cancelCapture, cancelPlan, cancelAdapter, {
          buildReviewOutput: (request, statement) =>
            e3b2aBoundVagueOutput(request, statement),
        }),
        cancelCapture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b2a_cancel",
            capture: cancelCapture,
            adapter: cancelAdapter,
          });
          cancelPlan.current = {
            kind: "supplement",
            statement: E3B2A_BOUND_VAGUE_STATEMENT,
            quote: E3B2A_BOUND_VAGUE_QUOTE,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          const before = await requireAuthoritativeSession(
            ready.trajectory.session.session_id,
          );
          const controller = new AbortController();
          controller.abort();
          let thrown: unknown = null;
          try {
            await e3b1SubmitReviewFollowup({
              adapter: cancelAdapter,
              session: ready.trajectory.session,
              revision: ready.trajectory.revision,
              statement: E3B2A_BOUND_VAGUE_STATEMENT,
              clientTurnId: "e3b2a_cancel",
              capture: cancelCapture,
              signal: controller.signal,
            });
          } catch (err) {
            thrown = err;
          }
          const server = await requireAuthoritativeSession(
            ready.trajectory.session.session_id,
          );
          assert.ok(thrown instanceof Error);
          assert.equal(
            cancelCapture.sse_frames.some((row) => row.type === "complete"),
            false,
          );
          assert.equal(server.revision, before.revision);
          assert.equal(server.last_committed_turn_id, before.last_committed_turn_id);
          assert.equal(cancelAdapter.nextClickActionId(), null);
        },
      );

      const replayCapture = emptyCapture();
      const replayPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const replayAdapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(
        e3b1Hooks(replayCapture, replayPlan, replayAdapter, {
          buildReviewOutput: (request, statement) =>
            e3b2aBoundVagueOutput(request, statement),
        }),
        replayCapture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b2a_replay",
            capture: replayCapture,
            adapter: replayAdapter,
          });
          replayPlan.current = {
            kind: "supplement",
            statement: E3B2A_BOUND_VAGUE_STATEMENT,
            quote: E3B2A_BOUND_VAGUE_QUOTE,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          const first = await e3b1SubmitReviewFollowup({
            adapter: replayAdapter,
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: E3B2A_BOUND_VAGUE_STATEMENT,
            clientTurnId: "e3b2a_replay",
            capture: replayCapture,
          });
          assert.equal(first.ok, true);
          assert.equal(
            e3b2aClarificationWasSent(first.session, "e3b2a_replay"),
            true,
          );
          const askedAfterFirst = budgetAsked(first.session);
          const claimsAfterFirst = e2dFuClaimRows(first.session).length;
          const beforeReplayE1 = replayCapture.e1_calls;
          const replay = await submitE3AFollowup({
            session: first.session,
            revision: first.session_revision,
            statement: E3B2A_BOUND_VAGUE_STATEMENT,
            clientTurnId: "e3b2a_replay",
            capture: replayCapture,
            appendMessage: false,
          });
          assert.equal(replay.turn_idempotent, true);
          assert.equal(replayCapture.e1_calls, beforeReplayE1);
          assert.equal(budgetAsked(replay.session), askedAfterFirst);
          assert.equal(e2dFuClaimRows(replay.session).length, claimsAfterFirst);
          const server = await requireAuthoritativeSession(
            first.session.session_id,
          );
          assert.equal(server.revision, first.session_revision);
          assert.equal(replayAdapter.nextClickActionId(), null);
        },
      );

      const persistCapture = emptyCapture();
      const persistPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      const persistAdapter = createLightInterviewReviewTurn();
      const armed = { current: false };
      const sessionId = { current: "" };
      const expectedRevision = { current: 8 };
      const log: Array<Record<string, unknown>> = [];
      const hits = { count: 0 };
      const store = wrapMemoryStoreWithIntakeCasOutageLive({
        armed,
        sessionId,
        expectedRevision,
        turnId: "e3b2a_cas_fault",
        log,
        hits,
      });
      await withIsolatedRoute(
        e3b1Hooks(persistCapture, persistPlan, persistAdapter, {
          buildReviewOutput: (request, statement) =>
            e3b2aBoundVagueOutput(request, statement),
        }),
        persistCapture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b2a_cas_fault",
            capture: persistCapture,
            adapter: persistAdapter,
          });
          sessionId.current = ready.trajectory.session.session_id;
          expectedRevision.current = ready.trajectory.revision;
          const before = await requireAuthoritativeSession(
            ready.trajectory.session.session_id,
          );
          const beforeBaseline = e3b1CommittedAuthoritySnap(persistAdapter);
          armed.current = true;
          persistPlan.current = {
            kind: "supplement",
            statement: E3B2A_BOUND_VAGUE_STATEMENT,
            quote: E3B2A_BOUND_VAGUE_QUOTE,
            role: E3B1_PAST_ATTEMPT_ROLE,
          };
          let thrown: unknown = null;
          try {
            await e3b1SubmitReviewFollowup({
              adapter: persistAdapter,
              session: ready.trajectory.session,
              revision: ready.trajectory.revision,
              statement: E3B2A_BOUND_VAGUE_STATEMENT,
              clientTurnId: "e3b2a_cas_fault",
              capture: persistCapture,
            });
          } catch (err) {
            thrown = err;
          }
          const server = await requireAuthoritativeSession(
            ready.trajectory.session.session_id,
          );
          assert.ok(thrown instanceof ClientSessionAuthorityError);
          assert.equal(hits.count, 1);
          assert.equal(server.revision, before.revision);
          assert.equal(server.last_committed_turn_id, before.last_committed_turn_id);
          assert.equal(server.snapshot_hash, before.snapshot_hash);
          assert.equal(persistAdapter.nextClickActionId(), null);
          assert.deepEqual(
            e3b1CommittedAuthoritySnap(persistAdapter),
            beforeBaseline,
          );
          armed.current = false;
          const retry = await e3b1SubmitReviewFollowup({
            adapter: persistAdapter,
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: E3B2A_BOUND_VAGUE_STATEMENT,
            clientTurnId: "e3b2a_cas_retry",
            capture: persistCapture,
          });
          assert.equal(retry.ok, true);
          assert.equal(
            e3b2aClarificationWasSent(retry.session, "e3b2a_cas_retry"),
            true,
          );
          assert.equal(persistAdapter.nextClickActionId(), null);
        },
        store,
      );
    });

    await check("e3b2a_recovery_from_successful_send_pending_answer_red", async () => {
      const capture = emptyCapture();
      const adapter = createLightInterviewReviewTurn();
      await withIsolatedRoute(
        e3b2aRecoveryHooks(capture, adapter),
        capture,
        async () => {
          const ready = await e3b1ReadyMarcus({
            label: "e3b2a_recovery",
            capture,
            adapter,
          });
          const issuedClick = e3b1CaptureIssuedClick(
            adapter,
            ready.trajectory.session,
            "e3b2a_recovery",
          );
          const send = await e3b1SubmitReviewFollowup({
            adapter,
            session: ready.trajectory.session,
            revision: ready.trajectory.revision,
            statement: E3B2A_BOUND_VAGUE_STATEMENT,
            clientTurnId: "e3b2a_recovery_send",
            capture,
          });
          const sendPending = send.session.pending_answer_resolution;
          const sendPlan = sendPending?.clarification_plan ?? null;
          if (
            send.ok !== true ||
            !e3b2aClarificationWasSent(send.session, "e3b2a_recovery_send") ||
            !sendPlan?.question_text ||
            sendPending?.status !== "pending" ||
            !sendPending.final_review_c_bind
          ) {
            throw new Error(
              `STOP: e3b2a recovery diagnostic requires a real successful send ${JSON.stringify({
                send_ok: send.ok,
                pending: e3b1PendingSnap(send.session),
                last_sent:
                  send.session.decision_understanding?.last_sent_question ?? null,
                assistant: lastAssistant(send.session)?.content ?? null,
                adapter: e3b1AdapterSnap(adapter),
              })}`,
            );
          }
          const originalItem = sendPending.unresolved_items[0] ?? null;
          const beforeRecoveryE1 = capture.e1_calls;
          const beforeRecoveryFacts = factCount(send.session);
          const beforeRecoveryAsr = (send.session.intake_answer_sources ?? [])
            .length;
          capture.last_e1_request = null;
          capture.last_e1_output = null;
          let recovery: Awaited<ReturnType<typeof e3b1SubmitReviewFollowup>> | null =
            null;
          let thrown: unknown = null;
          try {
            recovery = await e3b1SubmitReviewFollowup({
              adapter,
              session: send.session,
              revision: send.session_revision,
              statement: E3B2A_RECOVERY_ANSWER,
              clientTurnId: "e3b2a_recovery_answer",
              capture,
            });
          } catch (err) {
            thrown = err;
          }
          const after = recovery?.session ?? send.session;
          const recoveryAsr = e3b1TurnAsr(after, "e3b2a_recovery_answer");
          const originalAsr = e3b1TurnAsr(after, "e3b2a_recovery_send");
          const boundFact = (after.decision_context?.reality_facts ?? []).find(
            (row) => row.source_turn_id === "e3b2a_recovery_send",
          );
          const recoveryFact = (after.decision_context?.reality_facts ?? []).find(
            (row) => row.source_turn_id === "e3b2a_recovery_answer",
          );
          const request = capture.last_e1_request as
            | {
                special?: { mode?: string; context?: Record<string, unknown> };
                review_edit?: unknown;
              }
            | null;
          let inspected: Awaited<ReturnType<typeof inspectE3ARound>> | null =
            null;
          let inspectError: string | null = null;
          if (recovery?.ok) {
            try {
              inspected = await inspectE3ARound({
                session: after,
                revision: recovery.session_revision,
                label: "e3b2a_recovery_after",
              });
            } catch (err) {
              inspectError = err instanceof Error ? err.message : String(err);
            }
          }
          const dump = {
            send: {
              plan_id: sendPlan.plan_id,
              question_text: sendPlan.question_text,
              pending_status: sendPending.status,
              item_id: originalItem?.item_id ?? null,
              source_turn_id: originalItem?.source_turn_id ?? null,
              revision: send.session_revision,
            },
            recovery_statement: E3B2A_RECOVERY_ANSWER,
            thrown: thrown instanceof Error ? thrown.message : thrown,
            recovery_ok: recovery?.ok ?? false,
            revision_after: recovery?.session_revision ?? null,
            e1_delta: capture.e1_calls - beforeRecoveryE1,
            old_primary_calls: capture.old_primary_calls,
            request_special_mode: request?.special?.mode ?? null,
            request_special_context: request?.special?.context ?? null,
            request_has_review_edit: Boolean(request?.review_edit),
            raw_output: capture.last_e1_output,
            classification:
              (capture.last_e1_output?.answer as { classification?: string } | undefined)
                ?.classification ??
              recoveryAsr?.classification ??
              null,
            pending_after: e3b1PendingSnap(after),
            pending_status: after.pending_answer_resolution?.status ?? null,
            recovery_asr: recoveryAsr,
            original_asr: originalAsr,
            asr_count_before: beforeRecoveryAsr,
            asr_count_after: (after.intake_answer_sources ?? []).length,
            facts_before: beforeRecoveryFacts,
            facts_after: factCount(after),
            bound_original_fact: boundFact
              ? {
                  fact_id: boundFact.fact_id,
                  statement: boundFact.statement,
                  source_turn_id: boundFact.source_turn_id ?? null,
                }
              : null,
            recovery_turn_fact: recoveryFact
              ? {
                  fact_id: recoveryFact.fact_id,
                  statement: recoveryFact.statement,
                  source_turn_id: recoveryFact.source_turn_id ?? null,
                }
              : null,
            assistant: lastAssistant(after)?.content ?? null,
            adapter: e3b1AdapterSnap(adapter),
            has_accepted_summary: adapter.hasAcceptedSummary(),
            next_action: adapter.nextClickActionId(),
            inspected_summary_ok: inspected?.summary?.ok ?? null,
            inspect_error: inspectError,
            last_sent:
              after.decision_understanding?.last_sent_question?.plan_id ?? null,
          };
          console.log(`E3B2A_RECOVERY ${JSON.stringify(dump)}`);
          if (thrown || !recovery?.ok) {
            throw new Error(
              `RED: e3b2a recovery POST did not complete ${JSON.stringify(dump)}`,
            );
          }
          assertRealRoute(capture);
          const server = await requireAuthoritativeSession(after.session_id);
          assert.equal(server.revision, recovery.session_revision);
          const enteredDedicatedPending =
            dump.e1_delta === 1 &&
            dump.old_primary_calls === 0 &&
            dump.request_special_mode === "pending_answer";
          if (!enteredDedicatedPending) {
            throw new Error(
              `RED: e3b2a recovery did not enter E2-D pending_answer E1 ${JSON.stringify(dump)}`,
            );
          }
          assert.equal(
            request?.special?.context?.item_id,
            originalItem?.item_id,
            `RED: pending_answer item identity mismatch ${JSON.stringify(dump)}`,
          );
          assert.equal(
            request?.special?.context?.source_turn_id,
            originalItem?.source_turn_id,
            `RED: pending_answer source identity mismatch ${JSON.stringify(dump)}`,
          );
          if (!recoveryAsr) {
            throw new Error(
              `RED: e3b2a recovery missing dedicated ASR ${JSON.stringify(dump)}`,
            );
          }
          assert.equal(recoveryAsr.raw_user_statement, E3B2A_RECOVERY_ANSWER);
          assert.equal(recovery.session_revision, send.session_revision + 1);
          assert.equal(recoveryAsr.sent_question_id, sendPlan.plan_id);
          assert.equal(recoveryAsr.turn_kind, "pending_clarification");
          assert.equal(recoveryAsr.locators[0]?.source_turn_id, "e3b2a_recovery_send");
          assert.equal(recoveryAsr.locators[0]?.source_quote, E3B2A_BOUND_VAGUE_QUOTE);
          assert.equal(originalAsr?.writes.length, 0);
          assert.equal(boundFact?.statement, E3B2A_BOUND_VAGUE_QUOTE);
          assert.equal(originalAsr?.raw_user_statement, E3B2A_BOUND_VAGUE_STATEMENT);
          assert.equal(inspected?.summary?.ok, true);
          if (!boundFact || e2dPendingActive(after)) {
            throw new Error(
              `RED: e3b2a recovery did not write the original pending item ${JSON.stringify(dump)}`,
            );
          }
          if (
            adapter.nextClickActionId() == null ||
            adapter.hasAcceptedSummary() !== true ||
            lastAssistant(after)?.content === E3A_POST_STOP_BOUNDARY
          ) {
            throw new Error(
              `RED: e3b2a recovery D2 hold/summary/action not restored ${JSON.stringify(dump)}`,
            );
          }
          assert.notEqual(
            adapter.nextClickActionId(),
            issuedClick.confirmation_action_id,
            `RED: recovered summary must issue a new action ${JSON.stringify(dump)}`,
          );
          assertZeroE3ASideEffects(after, capture, "e3b2a_recovery");
        },
      );
    });

    await check("e3b1_uninjected_candidate_path_stays_isolated", async () => {
      const capture = emptyCapture();
      const reviewPlan: { current: E3B1ReviewUpdatePlan | null } = {
        current: null,
      };
      await withIsolatedRoute(e3b1Hooks(capture, reviewPlan), capture, async () => {
        const ready = await e3b1ReadyMarcus({
          label: "e3b1_uninjected",
          capture,
        });
        reviewPlan.current = {
          kind: "supplement",
          statement: E3B1_SUPPLEMENT_STATEMENT,
          quote: E3B1_SUPPLEMENT_QUOTE,
          role: E3B1_PAST_ATTEMPT_ROLE,
        };
        const beforeFacts = factCount(ready.trajectory.session);
        const beforeE1 = capture.e1_calls;
        const result = await submitE3AFollowup({
          session: ready.trajectory.session,
          revision: ready.trajectory.revision,
          statement: E3B1_SUPPLEMENT_STATEMENT,
          clientTurnId: "e3b1_uninjected_supplement",
          capture,
        });
        assert.equal(result.ok, true);
        assert.equal(factCount(result.session), beforeFacts);
        assert.equal(capture.e1_calls, beforeE1);
        assert.equal(
          lastAssistant(result.session)?.content,
          E3A_POST_STOP_BOUNDARY,
        );
        assertZeroE3ASideEffects(result.session, capture, "e3b1_uninjected");
      });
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
