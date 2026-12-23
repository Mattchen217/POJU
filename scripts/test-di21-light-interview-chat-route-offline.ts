/**
 * DI21 R3-E2-A — ordinary collecting turn through the real chat route.
 *
 *   tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-light-interview-chat-route-offline.ts
 *
 * Path under test:
 *   submitAuthoritativeChatTurn
 *   → POST /api/poju/chat?stream=1
 *   → executeAuthoritativeChatTurn
 *   → handleUserMessage
 *   → runAdaptiveQuestionTurn
 *   → E1 generateLightInterviewPrimaryTurn
 *   → original writer / guard
 *   → CAS / SSE complete
 *
 * D1 opening + attach is only the legal sent-question precondition.
 * The ordinary answer under test always travels the real stream route.
 * Synthetic JSON sits only at lunaCaller. No live OpenRouter.
 */

import "fake-indexeddb/auto";
import assert from "node:assert/strict";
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
import { createLightInterviewDeliveryPolicyHook } from "../lib/poju/decision-intake/light-interview-delivery-readiness";
import { pivotChatCopy } from "../lib/poju/pivot-chat-copy";
import type { AdaptiveTurnTestHooks } from "../lib/poju/decision-intake/adaptive-turn";
import type { LightInterviewRequest } from "../lib/poju/decision-intake/light-interview";
import type { PrimaryQaLunaCaller } from "../lib/poju/decision-intake/primary-qa-model";
import type { POJUSessionState } from "../lib/poju/types";
import type { QaGptLunaJsonCallInput } from "../lib/poju/qa-gpt-luna/call-json";

const OFFLINE_BLOCK = "di21_light_interview_chat_route_offline_network_blocked";
const STAKES_NEED = "need:dc:DIR-DEF-STAKES";
const TIMING_NEED = "need:dc:DIR-TIMING-WINDOW";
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
        initOnly: false,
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

async function main() {
  console.log("DI21 R3-E2-A ordinary chat-route offline");
  if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
    process.env.POJU_AUTHORITY_SIGNING_SECRET = "di21-e2a-chat-route-test-secret";
  }
  fixture = await import("./fixtures/di21-light-interview");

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
