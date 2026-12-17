/**
 * Production finalization for collecting-phase Assistant messages.
 * Agent and offline tests must call this same helper — no parallel stamp logic.
 */

import { provenanceForKind } from "@/lib/poju/decision-intake/conversation-provenance";
import type {
  FormalAskAudit,
  PrimaryPartialSubstatus,
} from "@/lib/poju/decision-intake/types";
import type {
  AssistantHistoryAttestation,
  POJUMessage,
  POJUSessionState,
} from "@/lib/poju/types";

export type CollectingAssistantFinalizeInput = {
  session: POJUSessionState;
  session_id: string;
  /** True only when the final displayed content is an authorized formal ask. */
  authorized_ask_displayed: boolean;
  /** True when the final displayed content is the validated natural reply. */
  natural_reply_displayed: boolean;
  primary_partial?: PrimaryPartialSubstatus | null;
  formal_ask_audit?: FormalAskAudit | null;
  /**
   * When true, audit stage/status become sent (ordinary / clarification that
   * actually displayed an authorized ask).
   */
  mark_audit_sent?: boolean;
  /** Injected signer — production passes server HMAC; tests may inject a stub. */
  sign?: (
    sessionId: string,
    content: string,
  ) => AssistantHistoryAttestation | null | undefined;
};

function deriveProvenance(input: {
  authorized_ask_displayed: boolean;
  natural_reply_displayed: boolean;
  content: string;
}): ReturnType<typeof provenanceForKind> {
  if (input.authorized_ask_displayed) {
    return provenanceForKind("assistant_formal_question");
  }
  if (input.natural_reply_displayed) {
    return provenanceForKind("assistant_natural_response");
  }
  // Fail-closed / readiness / system shell.
  return provenanceForKind("system_status");
}

/**
 * Stamp the last assistant message after content + authority are settled.
 * Does not mutate budget or last_sent_question.
 */
export function finalizeCollectingAssistantMessage(
  input: CollectingAssistantFinalizeInput,
): POJUSessionState {
  const messages = input.session.messages ?? [];
  const lastIdx = messages.length - 1;
  const lastMsg = messages[lastIdx];
  if (!lastMsg || lastMsg.role !== "assistant") {
    return input.session;
  }

  const authorized = input.authorized_ask_displayed === true;
  const natural = input.natural_reply_displayed === true && !authorized;
  const provenance = deriveProvenance({
    authorized_ask_displayed: authorized,
    natural_reply_displayed: natural,
    content: lastMsg.content,
  });

  let audit = input.formal_ask_audit ?? null;
  if (authorized && input.mark_audit_sent !== false && audit) {
    audit = {
      ...audit,
      stage: "sent",
      status: "sent",
      reason: null,
    };
  }

  let attestation: AssistantHistoryAttestation | undefined;
  if (input.sign) {
    try {
      attestation =
        input.sign(input.session_id, lastMsg.content) ?? undefined;
    } catch {
      attestation = undefined;
    }
  }

  const primaryPartial = input.primary_partial
    ? {
        ...input.primary_partial,
        formal_ask: authorized
          ? ("authorized" as const)
          : input.primary_partial.formal_ask === "pending_send"
            ? ("rejected" as const)
            : input.primary_partial.formal_ask,
      }
    : null;

  const stamped: POJUMessage = {
    ...lastMsg,
    meta: {
      ...(lastMsg.meta ?? {}),
      conversation_provenance: provenance,
      di2_natural_reply_displayed: natural,
      di2_authorized_ask_displayed: authorized,
      ...(authorized
        ? { m1_authorized_question: true as const }
        : {}),
      ...(primaryPartial ? { di2_primary_partial: primaryPartial } : {}),
      ...(audit ? { di2_formal_ask_audit: audit } : {}),
      ...(attestation
        ? { assistant_history_attestation: attestation }
        : {}),
    },
  };

  if (!authorized && stamped.meta) {
    const { m1_authorized_question: _drop, ...rest } = stamped.meta as Record<
      string,
      unknown
    > & { m1_authorized_question?: unknown };
    stamped.meta = rest as POJUMessage["meta"];
  }

  return {
    ...input.session,
    messages: [...messages.slice(0, lastIdx), stamped],
  };
}
