import { OpenRouterProviderQueueError } from "@/lib/llm/openrouter-retry";
import { logPojuError } from "@/lib/poju/base-analysis-diagnostics";
import { resolveStreamedCompleteResponse } from "@/lib/llm/phases/phase-transport";
import { pojuLlmToChatPayload } from "@/lib/poju/serialize-chat-payload";
import { attestChatPayload } from "@/lib/poju/decision-authority/server/assistant-history-attestation";
import { attachDevStateLedger } from "@/lib/poju/dev-state-ledger";
import { resolvePivotSessionLang } from "@/lib/poju/session-lang";
import type { POJUActionRecommendationsData } from "@/lib/archive/archive-service";
import type { POJUSessionState } from "@/lib/poju/types";
import type { UserProfile } from "@/lib/profile/types";
import { POJUIntakeTerminalError } from "@/lib/poju/intake-terminal";
import { executeAuthoritativeChatTurn } from "@/lib/poju/session-authority/chat";
import { SessionAuthorityError } from "@/lib/poju/session-authority/lifecycle";
import { buildQaWaitStatusText } from "@/lib/poju/qa-gpt-luna/wait-status";
import {
  createPersonalFeatureAnalysisBridge,
  runWithPersonalFeatureAnalysisBridgeAsync,
} from "@/lib/poju/decision-intake/personal-feature-analysis-bridge";

type ChatBody = {
  locale?: string;
  userProfile?: UserProfile | null;
  session?: POJUSessionState;
  profile?: UserProfile | null;
  base_analysis?: unknown | null;
  claimed_stored_profile_id?: string | null;
  archive_data?: POJUActionRecommendationsData | null;
  tool_injection_context?: string | null;
  attachment?: import("@/lib/poju/attachments/types").PojuChatAttachment | null;
  user_message?: string | null;
  client_turn_id?: string | null;
  expected_revision?: number | null;
};

function sseEncode(encoder: TextEncoder, payload: Record<string, unknown>): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
}

/** SSE stream for POJU chat — live GPT-6 Luna reasoning summary + final authoritative payload. */
export function createPojuChatStreamResponse(body: ChatBody, reqSignal?: AbortSignal,
  interview?: import("./session-authority/local-interview").WebsiteRunner,
): Response {
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        try {
          controller.enqueue(sseEncode(encoder, payload));
        } catch {
          /* client gone */
        }
      };

      if (!body.session || typeof body.session.session_id !== "string") {
        send({ type: "error", message: "session required" });
        controller.close();
        return;
      }

      let analysisBridge: ReturnType<
        typeof createPersonalFeatureAnalysisBridge
      > | null = null;
      try {
        let lastContentText = "";
        const sessionLang = resolvePivotSessionLang(
          body.session,
          String(body.locale ?? "en"),
        );
        const userStatement =
          typeof body.user_message === "string" ? body.user_message : "";
        // Layer-1: immediate real phase — message accepted by this invoke.
        send({
          type: "wait_status",
          stage: "message_received",
          text: buildQaWaitStatusText({
            stage: "message_received",
            locale: sessionLang,
            user_statement: userStatement,
          }),
          request_id: body.session.session_id,
          call_id: null,
          phase_name: "chat_turn",
        });
        let emittedModelOutputStarted = false;
        analysisBridge = createPersonalFeatureAnalysisBridge();
        // Replaying the same signed input only replaces the failed Primary.
        if (interview?.retry) analysisBridge.beginParallel = () => {};
        const turn = await runWithPersonalFeatureAnalysisBridgeAsync(
          analysisBridge,
          () =>
            executeAuthoritativeChatTurn(body, {
              interview,
              signal: reqSignal,
              reasoning_summary: {
                onDelta: (event) => {
                  // Summary deltas update the single-line UI only after client-side
                  // filter accepts them. Do NOT emit a Layer-1 stage that claims
                  // "final answer started" — that belongs to model_output_started.
                  send({
                    type: "reasoning_summary_delta",
                    call_id: event.call_id,
                    phase_name: event.phase_name,
                    request_id: event.request_id ?? null,
                    delta: event.delta,
                    item_id: event.item_id ?? null,
                    summary_index:
                      typeof event.summary_index === "number"
                        ? event.summary_index
                        : null,
                    mode: event.mode ?? "append",
                  });
                },
                onDone: (event) => {
                  send({
                    type: "reasoning_summary_done",
                    call_id: event.call_id,
                    phase_name: event.phase_name,
                    request_id: event.request_id ?? null,
                  });
                },
                onReset: (event) => {
                  send({
                    type: "reasoning_summary_reset",
                    call_id: event.call_id,
                    phase_name: event.phase_name,
                    request_id: event.request_id ?? null,
                  });
                },
                onModelCall: (event) => {
                  send({
                    type:
                      event.status === "started"
                        ? "model_call_started"
                        : event.status === "completed"
                          ? "model_call_completed"
                          : "model_call_failed",
                    call_id: event.call_id,
                    phase_name: event.phase_name,
                    request_id: event.request_id ?? null,
                    status: event.status,
                  });
                  if (event.status === "started") {
                    send({
                      type: "wait_status",
                      stage: "model_submitted",
                      text: buildQaWaitStatusText({
                        stage: "model_submitted",
                        locale: sessionLang,
                        user_statement: userStatement,
                      }),
                      request_id: event.request_id ?? null,
                      call_id: event.call_id,
                      phase_name: event.phase_name,
                    });
                  }
                },
                onModelOutputStarted: (event) => {
                  if (emittedModelOutputStarted) return;
                  emittedModelOutputStarted = true;
                  send({
                    type: "wait_status",
                    stage: "model_output_started",
                    text: buildQaWaitStatusText({
                      stage: "model_output_started",
                      locale: sessionLang,
                      user_statement: userStatement,
                    }),
                    request_id: event.request_id ?? null,
                    call_id: event.call_id,
                    phase_name: event.phase_name,
                  });
                },
                onWaitStatus: (event) => {
                  send({
                    type: "wait_status",
                    stage: event.stage,
                    text: event.text,
                    request_id: event.request_id ?? null,
                    call_id: event.call_id ?? null,
                    phase_name: event.phase_name ?? null,
                  });
                },
              },
            }),
        );
        if (!turn.ok) {
          analysisBridge.abandon("primary_or_cas_aborted");
          send({ type: "aborted" });
          return;
        }
        const llm = turn.llm;

        // Bind Task B to the committed assistant bubble (never cloud-persist artifact).
        const lastAssistant = [...(turn.session.messages ?? [])]
          .reverse()
          .find((m) => m.role === "assistant" && !m.is_rejected);
        const assistantMessageId =
          lastAssistant?.client_id?.trim() ||
          lastAssistant?.timestamp?.trim() ||
          null;
        analysisBridge.attachAssistantMessageId(assistantMessageId);

        // Lifecycle A — Primary + CAS succeeded. Unlock chat HERE; do not wait for Task B.
        send({
          type: turn.previewTicket ? "interview_candidate" : "complete",
          ...(turn.previewTicket ? { preview_ticket: turn.previewTicket } : {}),
          ...attachDevStateLedger(
            attestChatPayload(
              pojuLlmToChatPayload(llm, {
                response: resolveStreamedCompleteResponse(
                  llm.response,
                  lastContentText,
                  sessionLang,
                ),
              }),
              body.session.session_id,
            ),
            turn.session,
          ),
          authoritative_session: turn.session,
          session_authority: turn.envelope,
          session_revision: turn.envelope.revision,
          turn_idempotent: turn.idempotent,
        });

        // Lifecycle B — analysis may still be running; emit then close.
        // Failures here must never roll back the Primary complete above.
        if (analysisBridge.started()) {
          // DI21-E-FU1: pending must carry server-minted attempt_id (analysis_id may still be null).
          const pendingFields = analysisBridge.getPendingSseFields();
          send({
            type: "personal_analysis_pending",
            source_turn_id:
              pendingFields.source_turn_id ??
              (typeof body.client_turn_id === "string"
                ? body.client_turn_id
                : null),
            analysis_id: null,
            attempt_id: pendingFields.attempt_id,
            attempt_started_at: pendingFields.attempt_started_at,
            attempt_seq: pendingFields.attempt_seq,
            assistant_message_id: assistantMessageId,
            status: "pending",
            artifact: null,
            reason: null,
          });
          try {
            const analysisEvents = await analysisBridge.drainForSse();
            for (const ev of analysisEvents) {
              send({ ...ev });
            }
          } catch (analysisErr) {
            const failFields = analysisBridge.getPendingSseFields();
            send({
              type: "personal_analysis_failed",
              source_turn_id:
                failFields.source_turn_id ??
                (typeof body.client_turn_id === "string"
                  ? body.client_turn_id
                  : null),
              analysis_id: failFields.analysis_id,
              attempt_id: failFields.attempt_id,
              attempt_started_at: failFields.attempt_started_at,
              attempt_seq: failFields.attempt_seq,
              assistant_message_id: assistantMessageId,
              status: "failed",
              artifact: null,
              reason:
                analysisErr instanceof Error
                  ? analysisErr.message
                  : String(analysisErr),
            });
          }
        }
      } catch (e) {
        analysisBridge?.abandon("primary_or_cas_error");
        logPojuError("poju-chat-stream:callPOJULLM", e);
        if (e instanceof SessionAuthorityError) {
          send({ type: "error", ...e.toBody() });
          controller.close();
          return;
        }
        if (e instanceof POJUIntakeTerminalError) {
          send({ type: "error", code: "poju_intake_terminal", reason: e.reason });
          controller.close();
          return;
        }
        const message = e instanceof Error ? e.message : String(e);
        if (message.includes("abort") || message.includes("AbortError")) {
          send({ type: "aborted" });
        } else if (e instanceof OpenRouterProviderQueueError) {
          send({ type: "error", code: "provider_queue", message: e.message });
        } else {
          send({ type: "error", message });
        }
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
