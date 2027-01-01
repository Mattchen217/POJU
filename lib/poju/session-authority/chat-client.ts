import { chatMilestone } from "../qa-gpt-luna/wait-status";
import {hasCheckpoint, checkpointForTurn, acceptCandidate} from "./preview-checkpoint";
/**
 * Browser transport for the server-authoritative DI2 chat path.
 * The UI must not run Answer Interpretation / adaptive planning locally.
 *
 * Production path uses `/api/poju/chat?stream=1` so GPT-6 Luna
 * reasoning_summary_text deltas can paint beside the avatar in real time.
 */

import type { POJUActionRecommendationsData } from "@/lib/archive/archive-service";
import type { PojuChatAttachment } from "@/lib/poju/attachments/types";
import { stripPersonalFeatureAnalysisFromSession } from "@/lib/poju/decision-intake/personal-feature-analysis-local-store";
import type { POJUSessionState } from "@/lib/poju/types";
import type { UserProfile } from "@/lib/profile/types";
import type {
  AuthoritativeSessionEnvelope,
  SessionAuthorityConflictBody,
  SessionAuthorityErrorCode,
} from "@/lib/poju/session-authority/types";
import { ClientSessionAuthorityError } from "@/lib/poju/session-authority/client";

export const AUTHORITATIVE_CHAT_ROUTE = "/api/poju/chat";
export const AUTHORITATIVE_CHAT_STREAM_ROUTE = "/api/poju/chat?stream=1";

export type AuthoritativeChatClientInput = {
  retryAssistant?: string;
  onCheckpointQuota?: () => Promise<boolean>;
  session: POJUSessionState;
  user_message: string;
  client_turn_id: string;
  expected_revision: number;
  locale: string;
  profile?: UserProfile | null;
  userProfile?: UserProfile | null;
  base_analysis?: unknown | null;
  /**
   * Attests which local stored-profile row the browser loaded.
   * Required when profile or base_analysis is supplied; must match the
   * authoritative Session binding on the server.
   */
  claimed_stored_profile_id?: string | null;
  archive_data?: POJUActionRecommendationsData | null;
  tool_injection_context?: string | null;
  attachment?: PojuChatAttachment | null;
  signal?: AbortSignal;
  /** Live GPT-6 Luna reasoning summary (display only — never model history). */
  onReasoningSummaryDelta?: (event: {
    call_id: string;
    phase_name: string;
    delta: string;
    request_id?: string | null;
    item_id?: string | null;
    summary_index?: number | null;
    mode?: "append" | "replace";
  }) => void;
  onReasoningSummaryDone?: (event: {
    call_id: string;
    phase_name: string;
    request_id?: string | null;
  }) => void;
  onReasoningSummaryReset?: (event: {
    call_id: string;
    phase_name: string;
    request_id?: string | null;
  }) => void;
  /** Real backend model-call lifecycle (Answer Interpretation / Understanding…). */
  onModelCallLifecycle?: (event: {
    call_id: string;
    phase_name: string;
    request_id?: string | null;
    status: "started" | "completed" | "failed";
  }) => void;
  /** Layer-1 execution status (real phase only). */
  onWaitStatus?: (event: {
    stage: string;
    text: string;
    request_id?: string | null;
    call_id?: string | null;
    phase_name?: string | null;
  }) => void;
  /**
   * DI21-D Lifecycle A — fired when SSE `complete` arrives (Primary + CAS ok).
   * Must unlock compose here; do not wait for stream close / analysis.
   */
  onPrimaryComplete?: (success: AuthoritativeChatClientSuccess) => void;
  /** Resolve the UI send at journal commit, keeping the SSE reader alive for analysis. */
  releaseOnPrimary?: boolean;
  /** Lifecycle B has drained (including early disconnect before pending). */
  onAnalysisSettled?: () => void;
  /**
   * DI21-D Lifecycle B — personal analysis events after Primary complete.
   * Must not flip a successful Primary into failure.
   */
  onPersonalAnalysisEvent?: (event: {
    type: string;
    source_turn_id: string | null;
    analysis_id: string | null;
    attempt_id: string | null;
    attempt_started_at?: string | null;
    attempt_seq?: number | null;
    assistant_message_id: string | null;
    status: string;
    artifact?: unknown;
    reason?: string | null;
  }) => void;
};

export type AuthoritativeChatClientSuccess = {
  ok: true;
  session: POJUSessionState;
  envelope: AuthoritativeSessionEnvelope;
  session_revision: number;
  turn_idempotent: boolean;
  response: string;
};

function isAuthoritativeEnvelope(value: unknown): value is AuthoritativeSessionEnvelope {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const env = value as Record<string, unknown>;
  return (
    env.authority === "server" &&
    typeof env.session_id === "string" &&
    typeof env.revision === "number" &&
    !!env.session &&
    typeof env.session === "object"
  );
}

function buildRequestBody(input: AuthoritativeChatClientInput): Record<string, unknown> {
  // DI21-E / F12 / F20 — never upload Personal Feature Analysis bodies or meta.
  const sessionForUpload = stripPersonalFeatureAnalysisFromSession({
    ...input.session,
    session_revision: input.expected_revision,
  });
  return {
    // Client snapshot is only for turn identity / revision hint. The server
    // loads its own stored Session and binds the turn onto that snapshot.
    session: sessionForUpload,
    ...(input.retryAssistant ? {preview_op:"retry",assistant:input.retryAssistant} : {}),
    user_message: input.user_message,
    client_turn_id: input.client_turn_id,
    expected_revision: input.expected_revision,
    locale: input.locale,
    profile: input.profile ?? input.userProfile ?? null,
    userProfile: input.userProfile ?? input.profile ?? null,
    base_analysis: input.base_analysis ?? null,
    claimed_stored_profile_id: input.claimed_stored_profile_id ?? null,
    archive_data: input.archive_data ?? null,
    tool_injection_context: input.tool_injection_context ?? null,
    attachment: input.attachment ?? null,
  };
}

function throwFromErrorPayload(
  data: Record<string, unknown>,
  httpStatus: number,
): never {
  const errorCode = typeof data.error === "string" ? data.error : undefined;

  if (
    errorCode === "openrouter_provider_queue" ||
    errorCode === "provider_queue" ||
    (httpStatus === 503 && errorCode !== "session_authority")
  ) {
    const err = new Error("openrouter_provider_queue");
    err.name = "OpenRouterProviderQueueError";
    throw err;
  }

  if (errorCode === "session_authority") {
    throw new ClientSessionAuthorityError(data as SessionAuthorityConflictBody);
  }

  const err = new Error(
    (typeof data.message === "string" && data.message) ||
      errorCode ||
      `/api/poju/chat returned HTTP ${httpStatus}`,
  );
  if (typeof data.code === "string") {
    (err as Error & { code?: string }).code = data.code;
    err.name = "SessionAuthorityError";
  }
  throw err;
}

function successFromCompletePayload(
  data: Record<string, unknown>,
  sessionId: string,
): AuthoritativeChatClientSuccess {
  const errorCode = typeof data.error === "string" ? data.error : undefined;
  if (errorCode && errorCode !== "session_authority") {
    throw new Error(errorCode);
  }

  const envelope = data.session_authority;
  const authoritative = data.authoritative_session;
  if (!isAuthoritativeEnvelope(envelope) || !authoritative || typeof authoritative !== "object") {
    throw new Error(
      "authoritative chat response missing authoritative_session / session_authority",
    );
  }
  if (envelope.session_id !== sessionId) {
    throw new Error("authoritative chat response session_id mismatch");
  }
  if (typeof data.session_revision !== "number" || !Number.isFinite(data.session_revision)) {
    throw new Error("authoritative chat response missing session_revision");
  }

  const text =
    typeof data.response === "string"
      ? data.response
      : typeof data.reply === "string"
        ? data.reply
        : "";

  return {
    ok: true,
    session: {
      ...(authoritative as POJUSessionState),
      session_revision: data.session_revision,
    },
    envelope,
    session_revision: data.session_revision,
    turn_idempotent: data.turn_idempotent === true,
    response: text,
  };
}

/**
 * DI21-D-FU1 — gate for post-drain Session apply in the chat UI.
 * Stale generations must never re-apply an older authoritative.session.
 */
export function shouldApplyAuthoritativeSessionAfterSseDrain(input: {
  aborted: boolean;
  turnGeneration: number;
  currentGeneration: number;
}): boolean {
  if (input.aborted) return false;
  if (input.turnGeneration !== input.currentGeneration) return false;
  return true;
}

/** @internal Exported for DI21-D dual-lifecycle SSE reader tests. */
export async function readSseAuthoritativeChat(
  response: Response,
  input: AuthoritativeChatClientInput,
): Promise<AuthoritativeChatClientSuccess> {
  if (!response.body) {
    throw new Error("authoritative chat stream missing body");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let completePayload: Record<string, unknown> | null = null;
  let primarySuccess: AuthoritativeChatClientSuccess | null = null;
  let primaryCompleteNotified = false;
  let aborted = false;
  let streamError: Record<string, unknown> | null = null;
  let sawAnalysisPending = false;
  let sawAnalysisTerminal = false;
  /** DI21-E-FU2 — last complete pending identity for synthesized terminals. */
  let lastPendingIdentity: {
    source_turn_id: string | null;
    analysis_id: string | null;
    attempt_id: string;
    attempt_started_at: string | null;
    attempt_seq: number | null;
    assistant_message_id: string;
  } | null = null;

  const notifyPrimaryComplete = (payload: Record<string, unknown>) => {
    if (primaryCompleteNotified) return;
    primarySuccess = successFromCompletePayload(payload, input.session.session_id);
    primaryCompleteNotified = true;
    try {
      input.onPrimaryComplete?.(primarySuccess);
    } catch {
      /* UI unlock errors must not fail the stream reader */
    }
  };

  const emitAnalysisTerminalIfNeeded = (
    type: "personal_analysis_failed" | "personal_analysis_interrupted",
    reason: string,
  ) => {
    if (sawAnalysisTerminal) return;
    // FU2: never forge a terminal without a prior pending identity.
    if (!lastPendingIdentity) return;
    sawAnalysisTerminal = true;
    try {
      input.onPersonalAnalysisEvent?.({
        type,
        source_turn_id: lastPendingIdentity.source_turn_id,
        analysis_id: lastPendingIdentity.analysis_id,
        attempt_id: lastPendingIdentity.attempt_id,
        attempt_started_at: lastPendingIdentity.attempt_started_at,
        attempt_seq: lastPendingIdentity.attempt_seq,
        assistant_message_id: lastPendingIdentity.assistant_message_id,
        status: type === "personal_analysis_interrupted" ? "interrupted" : "failed",
        artifact: null,
        reason,
      });
    } catch {
      /* ignore */
    }
  };

  const handleEvent = (payload: Record<string, unknown>) => {
    const type = typeof payload.type === "string" ? payload.type : "";
    if (!primarySuccess && (streamError || aborted || input.signal?.aborted)) return;
    if (type === "reasoning_summary_delta") {
      const call_id = typeof payload.call_id === "string" ? payload.call_id : "";
      const phase_name = typeof payload.phase_name === "string" ? payload.phase_name : "";
      const delta = typeof payload.delta === "string" ? payload.delta : "";
      if (delta) {
        input.onReasoningSummaryDelta?.({
          call_id,
          phase_name,
          delta,
          request_id:
            typeof payload.request_id === "string" ? payload.request_id : null,
          item_id: typeof payload.item_id === "string" ? payload.item_id : null,
          summary_index:
            typeof payload.summary_index === "number"
              ? payload.summary_index
              : null,
          mode: payload.mode === "replace" ? "replace" : "append",
        });
      }
      return;
    }
    if (type === "reasoning_summary_done") {
      input.onReasoningSummaryDone?.({
        call_id: typeof payload.call_id === "string" ? payload.call_id : "",
        phase_name: typeof payload.phase_name === "string" ? payload.phase_name : "",
        request_id:
          typeof payload.request_id === "string" ? payload.request_id : null,
      });
      return;
    }
    if (type === "reasoning_summary_reset") {
      input.onReasoningSummaryReset?.({
        call_id: typeof payload.call_id === "string" ? payload.call_id : "",
        phase_name: typeof payload.phase_name === "string" ? payload.phase_name : "",
        request_id:
          typeof payload.request_id === "string" ? payload.request_id : null,
      });
      return;
    }
    if (
      type === "model_call_started" ||
      type === "model_call_completed" ||
      type === "model_call_failed"
    ) {
      const status =
        type === "model_call_started"
          ? "started"
          : type === "model_call_completed"
            ? "completed"
            : "failed";
      input.onModelCallLifecycle?.({
        call_id: typeof payload.call_id === "string" ? payload.call_id : "",
        phase_name: typeof payload.phase_name === "string" ? payload.phase_name : "",
        request_id:
          typeof payload.request_id === "string" ? payload.request_id : null,
        status,
      });
      return;
    }
    if (type === "wait_status") {
      const stage = String(payload.stage ?? "");
      if (!primarySuccess && !input.signal?.aborted &&
          ["message_received","model_submitted","model_active","model_output_started"].includes(stage))
        input.onWaitStatus?.({stage,text:chatMilestone(stage,input.locale)});
      return;
    }
    if (type === "complete") {
      completePayload = payload;
      // Lifecycle A: unlock compose immediately — do not wait for stream close.
      notifyPrimaryComplete(payload);
      return;
    }
    if (
      type === "personal_analysis_pending" ||
      type === "personal_analysis_completed" ||
      type === "personal_analysis_none" ||
      type === "personal_analysis_failed" ||
      type === "personal_analysis_interrupted"
    ) {
      const source_turn_id =
        typeof payload.source_turn_id === "string"
          ? payload.source_turn_id
          : null;
      const analysis_id =
        typeof payload.analysis_id === "string" ? payload.analysis_id : null;
      const attempt_id =
        typeof payload.attempt_id === "string" ? payload.attempt_id.trim() : "";
      const attempt_started_at =
        typeof payload.attempt_started_at === "string"
          ? payload.attempt_started_at
          : null;
      const attempt_seq =
        typeof payload.attempt_seq === "number" &&
        Number.isFinite(payload.attempt_seq)
          ? Math.trunc(payload.attempt_seq)
          : null;
      const assistant_message_id =
        typeof payload.assistant_message_id === "string"
          ? payload.assistant_message_id.trim()
          : "";
      if (type === "personal_analysis_pending") {
        sawAnalysisPending = true;
        // Only remember a complete identity — never invent ids.
        if (attempt_id && assistant_message_id) {
          lastPendingIdentity = {
            source_turn_id,
            analysis_id,
            attempt_id,
            attempt_started_at,
            attempt_seq,
            assistant_message_id,
          };
        }
      } else {
        sawAnalysisTerminal = true;
      }
      try {
        input.onPersonalAnalysisEvent?.({
          type,
          source_turn_id,
          analysis_id,
          attempt_id: attempt_id || null,
          attempt_started_at,
          attempt_seq,
          assistant_message_id: assistant_message_id || null,
          status: typeof payload.status === "string" ? payload.status : type,
          artifact: payload.artifact ?? null,
          reason: typeof payload.reason === "string" ? payload.reason : null,
        });
      } catch {
        /* analysis UI errors must not fail Primary */
      }
      return;
    }
    if (type === "aborted") {
      aborted = true;
      return;
    }
    if (type === "error") {
      // After Primary complete, transport errors must not roll Primary back.
      if (primarySuccess) {
        emitAnalysisTerminalIfNeeded(
          "personal_analysis_failed",
          typeof payload.message === "string"
            ? payload.message
            : "stream_error_after_primary_complete",
        );
        return;
      }
      streamError = payload;
    }
  };

  try {
    while (true) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (readErr) {
        // DI21-D-FU1 P1-B: after Primary complete, reader/network/abort must not
        // reject the whole turn as a Primary failure.
        if (primarySuccess) {
          const abortedRead =
            input.signal?.aborted ||
            (readErr instanceof Error &&
              (readErr.name === "AbortError" || /abort/i.test(readErr.message)));
          emitAnalysisTerminalIfNeeded(
            abortedRead
              ? "personal_analysis_interrupted"
              : "personal_analysis_failed",
            abortedRead
              ? "sse_reader_aborted_after_primary_complete"
              : readErr instanceof Error
                ? readErr.message
                : "sse_reader_error_after_primary_complete",
          );
          return primarySuccess;
        }
        throw readErr;
      }
      const { done, value } = chunk;
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
      while (true) {
        const sep = buffer.indexOf("\n\n");
        if (sep < 0) break;
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        if (!block.trim() || block.startsWith(":")) continue;
        const dataLines: string[] = [];
        for (const line of block.split("\n")) {
          if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
        }
        if (dataLines.length === 0) continue;
        let parsed:Record<string,unknown>;
        try { parsed=JSON.parse(dataLines.join("\n")); } catch {continue;}
        if(parsed?.type==="interview_candidate") {
          if(primarySuccess || streamError || aborted || input.signal?.aborted || typeof parsed.preview_ticket!=="string" ||
              parsed.session_revision!==input.expected_revision+1)
            throw new Error("preview_invalid_frame");
          input.onWaitStatus?.({stage:"saving",text:chatMilestone("saving",input.locale)});
          const receipt=await acceptCandidate(input.session.session_id,parsed.preview_ticket,
            parsed.session_revision, (parsed.session_authority as AuthoritativeSessionEnvelope).expires_at, input.onCheckpointQuota);
          if(!receipt.session || receipt.schema) throw new Error("preview_invalid_session");
          if (!input.signal?.aborted) input.onWaitStatus?.({stage:"saved",text:chatMilestone("saved",input.locale)});
          handleEvent({...parsed,type:"complete",authoritative_session:receipt.session,
            session_authority:receipt.envelope});
        } else {
          try {handleEvent(parsed);} catch { /* preserve legacy event handling */ }
        }
      }
    }
  } catch (loopErr) {
    if (primarySuccess) {
      emitAnalysisTerminalIfNeeded(
        "personal_analysis_failed",
        loopErr instanceof Error
          ? loopErr.message
          : "sse_loop_error_after_primary_complete",
      );
      return primarySuccess;
    }
    throw loopErr;
  }

  // Stream closed while analysis was still pending → interrupted (never eternal pending).
  // If Task B never started (no pending event), do not invent an interrupted state.
  if (primarySuccess && sawAnalysisPending && !sawAnalysisTerminal) {
    emitAnalysisTerminalIfNeeded(
      "personal_analysis_interrupted",
      "sse_reader_closed_while_pending",
    );
  }

  if (primarySuccess) {
    // Lifecycle A already succeeded — abort/error after complete must not fail it.
    if (aborted || input.signal?.aborted) {
      emitAnalysisTerminalIfNeeded(
        "personal_analysis_interrupted",
        "aborted_after_primary_complete",
      );
      return primarySuccess;
    }
    return primarySuccess;
  }

  if (aborted || input.signal?.aborted) {
    const err = new Error("aborted");
    err.name = "AbortError";
    throw err;
  }
  if (streamError) {
    throwFromErrorPayload(streamError, response.status || 500);
  }
  if (!completePayload) {
    throw new Error("authoritative chat stream ended without complete event");
  }
  return successFromCompletePayload(completePayload, input.session.session_id);
}

/**
 * Submit one user turn to `/api/poju/chat?stream=1`. The server loads its own
 * Session snapshot, runs `executeAuthoritativeChatTurn`, CAS-commits, then
 * returns the committed envelope. Client session state never replaces server
 * authority. Reasoning summary deltas are display-only.
 */
export async function submitAuthoritativeChatTurn(
  input: AuthoritativeChatClientInput,
): Promise<AuthoritativeChatClientSuccess> {
  const body = buildRequestBody(input);
  const ticket=await checkpointForTurn(input.session.session_id,input.expected_revision);
  if(ticket) body.preview_ticket=ticket;

  const response = await fetch(AUTHORITATIVE_CHAT_STREAM_ROUTE, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",

    },
    credentials: "same-origin",
    body: JSON.stringify(body),
    signal: input.signal,
  });

  const contentType = response.headers.get("content-type") || "";
  const isSse = contentType.includes("text/event-stream");

  if (!response.ok && !isSse) {
    const raw = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    throwFromErrorPayload(raw, response.status);
  }

  if (isSse) {
    if (input.releaseOnPrimary && input.onPrimaryComplete) {
      // Only the journal-backed website may detach. The existing reader
      // notifies after the browser has committed and verified the receipt.
      return new Promise((resolve, reject) => {
        void readSseAuthoritativeChat(response, {
          ...input,
          onPrimaryComplete(success) {
            if (hasCheckpoint(success.session.session_id)) resolve(success);
            input.onPrimaryComplete?.(success);
          },
        }).then(resolve, reject).finally(input.onAnalysisSettled);
      });
    }
    return readSseAuthoritativeChat(response, input);
  }

  // Fallback: non-stream JSON (should not happen for production stream route).
  const raw = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throwFromErrorPayload(raw, response.status);
  }
  return successFromCompletePayload(raw, input.session.session_id);
}

export function isRecoverableSessionAuthorityCode(
  code: SessionAuthorityErrorCode | string | undefined,
  opts?: { recoverable?: boolean },
): boolean {
  if (
    code === "session_revision_conflict" ||
    code === "session_cas_conflict" ||
    code === "ledger_integrity_failure" ||
    code === "ledger_probe_incomplete" ||
    code === "ledger_snapshot_changed" ||
    code === "session_snapshot_changed"
  ) {
    return true;
  }
  // Redis Lua script timeout is marked recoverable on the server.
  return code === "server_persistence_unavailable" && opts?.recoverable === true;
}
