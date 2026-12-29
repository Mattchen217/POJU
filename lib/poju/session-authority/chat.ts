/**
 * M9 — shared server Session authority for both production chat entries.
 * Non-stream (POST /api/poju/chat) and stream (createPojuChatStreamResponse)
 * must use these same validation and write rules.
 *
 * The existing handleUserMessage() path remains the only Q&A state machine.
 * This module loads the authoritative Session, binds the new user turn, runs
 * handleUserMessage, and CAS-commits the result before the client is told
 * the turn completed.
 */

import { handleUserMessage } from "@/lib/poju/agent";
import { runWithMemorySessionPersist } from "@/lib/poju/session-authority/memory-persist";
import { runWithInProcessDecisionAuthority } from "@/lib/poju/decision-authority/server/in-process-transport";
import type { POJULLMResponse } from "@/lib/llm/poju-llm";
import {
  getAuthoritativeChatTestHooks,
  getAuthoritativeCommitTestHook,
  noteAuthoritativeModelInputs,
  runWithLlmCapture,
} from "@/lib/poju/session-authority/chat-hooks";
import {
  getAuthoritativeRevisionAnchor,
  runWithAuthoritativeRevisionAnchor,
} from "@/lib/poju/session-authority/authoritative-revision-anchor";
import { adoptLedgerHeadIntoSessionIfAhead } from "@/lib/poju/session-authority/ledger-head-catchup";
import { resolveAuthoritativeChatProfileInputs } from "@/lib/poju/session-authority/chat-profile-inputs";
import { applyAuthoritativeFirstTurnDisplayTitle } from "@/lib/poju/session-list-label";
import type { POJUActionRecommendationsData } from "@/lib/archive/archive-service";
import type { POJUSessionState } from "@/lib/poju/types";
import type { UserProfile } from "@/lib/profile/types";
import {
  SessionAuthorityError,
  assertRecordAllowsIntake,
  bindAuthoritativeChatSession,
  commitAuthoritativeSessionUpdate,
  extractIncomingUserTurn,
  requireAuthoritativeSession,
  toAuthoritativeEnvelope,
} from "@/lib/poju/session-authority/lifecycle";
import {
  SERVER_SESSION_CONTENT_POLICY,
  applyServerOwnedSessionFields,
  sessionHasLocalPrivateContent,
} from "@/lib/poju/session-authority/privacy-boundary";
import type { AuthoritativeSessionEnvelope } from "@/lib/poju/session-authority/types";
import {
  runWithQaReasoningSummarySink,
  type QaReasoningSummarySink,
} from "@/lib/poju/qa-gpt-luna/reasoning-summary-als";

export type AuthoritativeChatBody = {
  locale?: string;
  userProfile?: UserProfile | null;
  session?: POJUSessionState;
  profile?: UserProfile | null;
  base_analysis?: unknown | null;
  /** Local load attestation — must match authoritative Session binding when payloads are present. */
  claimed_stored_profile_id?: string | null;
  archive_data?: POJUActionRecommendationsData | null;
  tool_injection_context?: string | null;
  attachment?: import("@/lib/poju/attachments/types").PojuChatAttachment | null;
  user_message?: string | null;
  client_turn_id?: string | null;
  expected_revision?: number | null;
};

export type AuthoritativeChatSuccess = {
  ok: true;
  idempotent: boolean;
  llm: POJULLMResponse;
  previewTicket?: string;
  session: POJUSessionState;
  envelope: AuthoritativeSessionEnvelope;
  aborted: false;
};

export type AuthoritativeChatAbort = {
  ok: false;
  aborted: true;
  reason: "aborted";
};

export { runWithTestChatModel, getTestChatModel, captureAuthoritativeLlmResult } from "@/lib/poju/session-authority/chat-hooks";
export type { TestChatModel } from "@/lib/poju/session-authority/chat-hooks";

function requestedRevision(body: AuthoritativeChatBody): number | null {
  if (typeof body.expected_revision === "number" && Number.isFinite(body.expected_revision)) {
    return body.expected_revision;
  }
  const hint = body.session?.session_revision;
  if (typeof hint === "number" && Number.isFinite(hint)) return hint;
  return null;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const error = new Error("aborted");
    error.name = "AbortError";
    throw error;
  }
}

function isAbortError(error: unknown): boolean {
  if (!error) return false;
  if (typeof error === "object" && (error as { name?: string }).name === "AbortError") return true;
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("abort") || message.includes("AbortError");
}

/**
 * Shared production entry used by both chat routes.
 * On CAS conflict the model is not retried and the lost write is not applied.
 */
export async function executeAuthoritativeChatTurn(
  body: AuthoritativeChatBody,
  opts?: {
    interview?: import("./local-interview").WebsiteRunner;
    signal?: AbortSignal;
    /** SSE sink for GPT-6 Luna reasoning_summary_text deltas (production stream only). */
    reasoning_summary?: QaReasoningSummarySink;
  },
): Promise<AuthoritativeChatSuccess | AuthoritativeChatAbort> {
  if (!body.session || typeof body.session !== "object" || typeof body.session.session_id !== "string") {
    throw new SessionAuthorityError("invalid_session_request", "v4 session required: send { session: POJUSessionState }");
  }

  // Production Q&A always runs under GPT-6 Luna ALS (model + optional summary sink).
  const sink: QaReasoningSummarySink = opts?.reasoning_summary ?? {
    onDelta: () => undefined,
  };
  return runWithQaReasoningSummarySink(sink, () =>
    executeAuthoritativeChatTurnInner(body, { signal: opts?.signal, interview: opts?.interview }),
  );
}

async function executeAuthoritativeChatTurnInner(
  body: AuthoritativeChatBody,
  opts?: { signal?: AbortSignal; interview?: import("./local-interview").WebsiteRunner },
): Promise<AuthoritativeChatSuccess | AuthoritativeChatAbort> {
  // session already validated by outer wrapper
  if (!body.session || typeof body.session !== "object" || typeof body.session.session_id !== "string") {
    throw new SessionAuthorityError("invalid_session_request", "v4 session required: send { session: POJUSessionState }");
  }

  const sessionId = body.session.session_id;
  const {
    runWithTurnTiming,
    beginTurnTiming,
    markTurnTiming,
    beginTurnSpan,
    endTurnSpan,
    finishTurnTiming,
  } = await import("@/lib/poju/perf/turn-timing");

  return runWithTurnTiming(async () => {
    beginTurnTiming();
    try {
      return await executeAuthoritativeChatTurnTimed(body, opts, {
        sessionId,
        markTurnTiming,
        beginTurnSpan,
        endTurnSpan,
      });
    } finally {
      // Always close this request's frame (success / abort / throw / idempotent).
      // Timing failures must not alter business results.
      try {
        finishTurnTiming({ log: true });
      } catch {
        /* timing best-effort */
      }
    }
  });
}

async function executeAuthoritativeChatTurnTimed(
  body: AuthoritativeChatBody,
  opts: { signal?: AbortSignal; interview?: import("./local-interview").WebsiteRunner } | undefined,
  timing: {
    sessionId: string;
    markTurnTiming: (name: string) => void;
    beginTurnSpan: (name: string) => void;
    endTurnSpan: (name: string) => void;
  },
): Promise<AuthoritativeChatSuccess | AuthoritativeChatAbort> {
  const { sessionId, markTurnTiming, beginTurnSpan, endTurnSpan } = timing;

  beginTurnSpan("authoritative_session_load");
  let record: Awaited<ReturnType<typeof requireAuthoritativeSession>>;
  try {
    record = await requireAuthoritativeSession(sessionId);
  } finally {
    endTurnSpan("authoritative_session_load");
  }
  markTurnTiming("authority_session_loaded");
  if (record.interview_preview && !opts?.interview)
    throw new SessionAuthorityError("invalid_session_request", "Preview context required", {session_id:sessionId});

  // Unit A: durable server snapshot is a privacy shell. Idempotency is keyed by
  // last_committed_turn_id; private content for the response comes from the client.
  const explicitTurnId =
    typeof body.client_turn_id === "string" && body.client_turn_id.trim()
      ? body.client_turn_id.trim()
      : null;
  if (
    explicitTurnId &&
    !opts?.interview?.retry && record.last_committed_turn_id === explicitTurnId &&
    sessionHasLocalPrivateContent(body.session!)
  ) {
    const idempotentSession = applyServerOwnedSessionFields(body.session!, record);
    markTurnTiming("idempotent_return");
    return {
      ok: true,
      idempotent: true,
      llm: llmFromCommittedSession(idempotentSession),
      session: idempotentSession,
      envelope: toAuthoritativeEnvelope(record),
      aborted: false,
    };
  }

  // Turn identity checks must use the durable server snapshot (privacy shell /
  // last_committed_turn_id), never the client body — the client already contains
  // the new user message and would false-trigger idempotency.
  const incoming = extractIncomingUserTurn({
    serverSnapshot: record.session_snapshot,
    clientSession: body.session,
    user_message: body.user_message,
    client_turn_id: body.client_turn_id,
  });
  if (incoming != null && "idempotent" in incoming && incoming.idempotent) {
    const idempotentSession = sessionHasLocalPrivateContent(body.session!)
      ? applyServerOwnedSessionFields(body.session!, record)
      : record.session_snapshot;
    markTurnTiming("idempotent_return");
    return {
      ok: true,
      idempotent: true,
      llm: llmFromCommittedSession(idempotentSession),
      session: idempotentSession,
      envelope: toAuthoritativeEnvelope(record),
      aborted: false,
    };
  }
  const expectedRevision = requestedRevision(body);
  await assertRecordAllowsIntake(record, expectedRevision, Date.now());
  throwIfAborted(opts?.signal);

  if (!incoming || "idempotent" in incoming) {
    throw new SessionAuthorityError(
      "session_turn_missing",
      "a user turn bound to the current session is required",
      { session_id: sessionId, current_revision: record.revision },
    );
  }

  // Ledger may be ahead of Session Authority after an aborted/conflicted prior
  // turn. Adopt the durable head into the working snapshot before binding.
  // Unit A: when the server shell has no private DC, catch-up is a no-op until
  // report-start seals the first ledger entry.
  const contentBase = sessionHasLocalPrivateContent(body.session!)
    ? applyServerOwnedSessionFields(body.session!, record)
    : record.session_snapshot;
  const catchup = await adoptLedgerHeadIntoSessionIfAhead(contentBase);
  const serverSnapshotForTurn = catchup.session;
  const boundSession = bindAuthoritativeChatSession(
    { ...record, session_snapshot: serverSnapshotForTurn },
    incoming,
    body.session!,
  );
  const profileInputs = resolveAuthoritativeChatProfileInputs({
    serverSnapshot: serverSnapshotForTurn,
    profile: body.profile,
    userProfile: body.userProfile,
    base_analysis: body.base_analysis,
    claimed_stored_profile_id: body.claimed_stored_profile_id,
  });
  noteAuthoritativeModelInputs({
    profile: profileInputs.profile,
    base_analysis: profileInputs.base_analysis,
    claimed_stored_profile_id: profileInputs.claimed_stored_profile_id,
    session_selected_stored_profile_id:
      serverSnapshotForTurn.selected_stored_profile_id?.trim() ||
      serverSnapshotForTurn.agent_v2?.selected_profile_id?.trim() ||
      null,
  });

  // Request-scoped only. HTTP body cannot grant this; legacy_full / shell-with-DU
  // / missing local content stay on the original clarification CAS path.
  const localPrivateTurn =
    record.content_policy === SERVER_SESSION_CONTENT_POLICY &&
    record.session_snapshot.decision_understanding == null &&
    sessionHasLocalPrivateContent(boundSession) &&
    boundSession.session_id === sessionId &&
    incoming.client_turn_id.trim().length > 0 &&
    Number.isFinite(record.session_generation) &&
    Number.isFinite(record.revision)
      ? {
          session_id: sessionId,
          session_generation: record.session_generation,
          start_revision: record.revision,
          incoming_turn_id: incoming.client_turn_id,
        }
      : undefined;

  // Server-only route: normal dynamic `@/` import (webpack rewrites). Bind the
  // reserve/release API for agent so it does not re-import CAS (client graphs
  // cannot safely follow CAS → lifecycle → node:crypto).
  const {
    runWithClarificationClaimRequestScope,
    clearClarificationClaimsReservedThisRequest,
    listClarificationClaimReservationsThisRequest,
    releaseClarificationClaimCas,
    isDefiniteClarificationReleaseFailure,
    reserveClarificationClaimCas,
  } = await import("@/lib/poju/decision-intake/clarification-claim-cas");
  const { bindClarificationCasApi } = await import(
    "@/lib/poju/decision-intake/clarification-cas-bridge"
  );
  bindClarificationCasApi({
    reserveClarificationClaimCas,
    releaseClarificationClaimCas,
  });

  const releaseReservedClaimsIfDefinite = async (
    working: POJUSessionState | undefined,
    cause: unknown,
  ): Promise<void> => {
    if (!isDefiniteClarificationReleaseFailure(cause) && cause !== "aborted") {
      return;
    }
    const reservations = listClarificationClaimReservationsThisRequest();
    if (!reservations.length) return;
    const now = new Date().toISOString();
    const base: POJUSessionState = working ?? {
      ...boundSession,
      session_id: sessionId,
    };
    for (const reservation of reservations) {
      try {
        await releaseClarificationClaimCas({
          session: { ...base, session_id: sessionId },
          plan_id: reservation.plan_id,
          claimed_at: reservation.claimed_at,
          now,
        });
      } catch (releaseError) {
        console.warn("[poju/chat] clarification claim durable release failed", {
          sessionId,
          plan_id: reservation.plan_id,
          error:
            releaseError instanceof Error ? releaseError.message : String(releaseError),
        });
      }
    }
  };

  const runTurn = (
    interviewServices?: import("./local-interview").InterviewServices,
  ): Promise<AuthoritativeChatSuccess | AuthoritativeChatAbort> => runWithClarificationClaimRequestScope(async () => {
    const capture: { current?: POJULLMResponse } = {};
    let sessionOut: POJUSessionState | undefined;
    // Captured before leaving the ALS frame — memory bumps must not become CAS expected.
    let authoritativeExpectedRevision = record.revision;
    try {
      // Anchor starts at the turn-start Authority revision. Memory persist may
      // bump working session_revision; only a real server CAS (e.g. clarification
      // reserve) advances this anchor via noteAuthoritativeSessionCasRevision.
      beginTurnSpan("handle_user_message");
      markTurnTiming("handle_user_message_start");
      try {
        sessionOut = await runWithAuthoritativeRevisionAnchor(record.revision, async () => {
          const out = await runWithInProcessDecisionAuthority(() =>
            runWithMemorySessionPersist(boundSession, () =>
              runWithLlmCapture(capture, () =>
                handleUserMessage({
                  session: boundSession,
                  userMessage: incoming.content,
                  locale: String(body.locale ?? "en"),
                  userAlreadyAppended: true,
                  signal: opts?.signal,
                  attachment: body.attachment ?? null,
                  server_invoke: {
                    base_analysis: profileInputs.base_analysis,
                    profile: profileInputs.profile,
                  },
                  interviewServices,
                  __testOnlyM1Hooks: interviewServices ? undefined : getAuthoritativeChatTestHooks(),
                  __authoritativeLocalPrivateTurn: localPrivateTurn,
                }),
              ),
            ),
          );
          authoritativeExpectedRevision =
            getAuthoritativeRevisionAnchor() ?? record.revision;
          return out;
        });
      } finally {
        endTurnSpan("handle_user_message");
        markTurnTiming("handle_user_message_done");
      }
    } catch (error) {
      if (isAbortError(error) || opts?.signal?.aborted) {
        await releaseReservedClaimsIfDefinite(sessionOut, "aborted");
        markTurnTiming("aborted_after_handle");
        return { ok: false, aborted: true, reason: "aborted" };
      }
      if (isDefiniteClarificationReleaseFailure(error)) {
        await releaseReservedClaimsIfDefinite(sessionOut, error);
      }
      throw error;
    }

    try {
      throwIfAborted(opts?.signal);
    } catch {
      await releaseReservedClaimsIfDefinite(sessionOut, "aborted");
      markTurnTiming("aborted_before_cas");
      return { ok: false, aborted: true, reason: "aborted" };
    }

    // Display title for a first real user turn must be CAS-committed — never
    // invented only in the browser after a successful authoritative response.
    sessionOut = applyAuthoritativeFirstTurnDisplayTitle(sessionOut, incoming.content);

    // Understanding / adaptive models already ran above. If Redis CAS times out,
    // retry ONLY the commit — never re-run the model (that was the user-visible
    // failure mode: OpenRouter had a valid JSON, the page still showed 连接异常).
    //
    // Final CAS expectedRevision is the authoritative anchor (turn-start revision,
    // or the head after a successful clarification reservation CAS) — never the
    // working_session_revision produced by request-scoped memory persist.
    const commitExpectedRevision = (): number => authoritativeExpectedRevision;
    const COMMIT_ATTEMPTS = 3;
    let committed: Awaited<ReturnType<typeof commitAuthoritativeSessionUpdate>> | null =
      null;
    let lastCommitError: unknown = null;
    beginTurnSpan("authoritative_session_cas");
    markTurnTiming("authoritative_session_cas_start");
    try {
      for (let attempt = 1; attempt <= COMMIT_ATTEMPTS; attempt += 1) {
        try {
          throwIfAborted(opts?.signal);
        } catch {
          await releaseReservedClaimsIfDefinite(sessionOut, "aborted");
          markTurnTiming("aborted_during_cas");
          return { ok: false, aborted: true, reason: "aborted" };
        }
        const expectedRevision = commitExpectedRevision();
        try {
          const { finalizeClarificationClaimsForDurableCommit } = await import(
            "@/lib/poju/decision-intake/adaptive-turn"
          );
          sessionOut = finalizeClarificationClaimsForDurableCommit(
            sessionOut,
            new Date().toISOString(),
          );
          const commitHook = getAuthoritativeCommitTestHook();
          if (commitHook) {
            await commitHook({
              sessionId,
              expectedRevision,
              session: sessionOut,
            });
          }
          throwIfAborted(opts?.signal);
          committed = await commitAuthoritativeSessionUpdate({
            preview: opts?.interview?.draft,
            sessionId,
            expectedRevision,
            expectedGeneration: record.session_generation,
            snapshot: sessionOut,
            last_committed_turn_id: incoming.client_turn_id,
          });
          lastCommitError = null;
          break;
        } catch (error) {
          lastCommitError = error;
          if (isAbortError(error) || opts?.signal?.aborted) {
            await releaseReservedClaimsIfDefinite(sessionOut, "aborted");
            markTurnTiming("aborted_during_cas");
            return { ok: false, aborted: true, reason: "aborted" };
          }
          const timedOut =
            error instanceof SessionAuthorityError &&
            error.code === "server_persistence_unavailable" &&
            /timed out|BUSY|SCRIPT/i.test(error.message);
          if (!timedOut || attempt >= COMMIT_ATTEMPTS) {
            break;
          }
          console.warn(
            `[poju/chat] session CAS timed out after model success — commit-only retry ${attempt}/${COMMIT_ATTEMPTS}`,
            { sessionId, revision: expectedRevision },
          );
          await new Promise<void>((resolve) => setTimeout(resolve, 80 * attempt));
        }
      }
    } finally {
      endTurnSpan("authoritative_session_cas");
      markTurnTiming("authoritative_session_cas_done");
    }
    if (!committed) {
      const err =
        lastCommitError instanceof Error
          ? lastCommitError
          : new SessionAuthorityError(
              "server_persistence_unavailable",
              "session CAS failed after model success",
              { session_id: sessionId, expected_revision: commitExpectedRevision() },
            );
      // Uncertain persistence: keep claim for reconcile. Definite CAS/abort: release.
      if (isDefiniteClarificationReleaseFailure(err)) {
        await releaseReservedClaimsIfDefinite(sessionOut, err);
      }
      markTurnTiming("cas_failed");
      throw err;
    }

    clearClarificationClaimsReservedThisRequest();
    // Return the full in-memory turn Session (transient). Durable KV holds only
    // the redacted shell inside `committed`.
    const authoritativeSession = applyServerOwnedSessionFields(sessionOut, committed);
    const llm = capture.current ?? llmFromCommittedSession(authoritativeSession);
    markTurnTiming("turn_committed");
    return {
      ok: true,
      idempotent: false,
      llm,
      session: authoritativeSession,
      envelope: toAuthoritativeEnvelope(committed),
      aborted: false,
    };
  });
  if (opts?.interview) return opts.interview(boundSession, record.session_generation, runTurn);
  return runTurn();
}

function llmFromCommittedSession(session: POJUSessionState): POJULLMResponse {
  const last = [...(session.messages ?? [])].reverse().find((message) => message.role === "assistant");
  return {
    response: last?.content ?? "",
    model: typeof last?.meta?.llm_model === "string" ? last.meta.llm_model : "",
    tokens_used: typeof last?.meta?.tokens_used === "number" ? last.meta.tokens_used : 0,
    user_intent: last?.meta?.user_intent ?? "unclear",
    current_state: last?.meta?.current_state ?? "collecting_context",
    topic_drift_detected: Boolean(last?.meta?.topic_drift_detected),
    context_updates: {},
    contains_delivery: Boolean(last?.meta?.contains_delivery),
  };
}