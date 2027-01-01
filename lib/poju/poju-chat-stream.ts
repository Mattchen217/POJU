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
import { chatMilestone } from "@/lib/poju/qa-gpt-luna/wait-status";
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

/** SSE stream for POJU chat — public milestones and final authoritative payload only. */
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
        const milestone = (stage: string) => send({
          type: "wait_status", stage, text: chatMilestone(stage,sessionLang),
          request_id:body.session!.session_id,
        });
        milestone("message_received");
        let activeCall: string | undefined;
        let active = false;
        let writing = false;
        analysisBridge = createPersonalFeatureAnalysisBridge();
        // A legacy retry only replaces Primary. A newly successful
        // model-led retry may instead establish the first clear decision.
        const startReading=analysisBridge.beginParallel;
        if (interview?.retry) analysisBridge.beginParallel=()=>{};
        const turn = await runWithPersonalFeatureAnalysisBridgeAsync(
          analysisBridge,
          () =>
            executeAuthoritativeChatTurn(body, {
              interview,
              signal: reqSignal,
              reasoning_summary: {
                onModelCall: (event) => {
                  if (event.status === "started") {
                    activeCall = event.call_id;
                    active = writing = false;
                    milestone("model_submitted");
                  } else if (event.call_id === activeCall) activeCall = undefined;
                },
                onDelta: (event) => {
                  if (!active && !writing && activeCall && event.call_id === activeCall && event.delta.trim()) {
                    active = true;
                    milestone("model_active");
                  }
                },
                onModelOutputStarted: (event) => {
                  if (!writing && activeCall && event.call_id === activeCall) {
                    writing = true;
                    milestone("model_output_started");
                  }
                },
                onDone: () => {},
                onReset: () => {},
              },
            }),
        );
        if (!turn.ok) {
          analysisBridge.abandon("primary_or_cas_aborted");
          send({ type: "aborted" });
          return;
        }
        const llm = turn.llm;

        const lastAssistant = [...(turn.session.messages ?? [])]
          .reverse()
          .find((m) => m.role === "assistant" && !m.is_rejected);
        const assistantMessageId =
          lastAssistant?.client_id?.trim() ||
          lastAssistant?.timestamp?.trim() ||
          null;
        const topic=turn.session.dilemma_analysis;
        if (analysisBridge.started()) analysisBridge.attachAssistantMessageId(assistantMessageId);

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

        if (interview && turn.previewTicket && topic && topic.assistant===assistantMessageId &&
            topic.source===body.client_turn_id && !turn.idempotent) {
          const {awaitDilemmaReceipt}=await import("./session-authority/local-interview");
          const accepted=await awaitDilemmaReceipt(turn.session.session_id,turn.previewTicket,turn.envelope.revision)
            .catch(()=>false);
          if (accepted) {
            startReading({session:turn.session,source_turn_id:topic.source,
              user_statement:turn.session.messages.at(-2)?.content,current_question:topic.question,locale:sessionLang});
            analysisBridge.attachAssistantMessageId(assistantMessageId);
          }
        }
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
