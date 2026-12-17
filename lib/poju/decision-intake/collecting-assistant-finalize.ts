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

export type CollectingAssistantSigner = (
  sessionId: string,
  content: string,
) => AssistantHistoryAttestation | null | undefined;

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
   * When true and the incoming audit status is `pending`, transition that audit
   * to sent after an authorized formal ask is displayed. Never rewrites
   * `not_required` / `rejected` / already-`sent` diagnostic records.
   */
  mark_audit_sent?: boolean;
  /** Injected signer — production passes server HMAC; tests may inject a stub. */
  sign?: CollectingAssistantSigner;
};

function deriveProvenance(input: {
  authorized_ask_displayed: boolean;
  natural_reply_displayed: boolean;
  readiness_stop: boolean;
}): ReturnType<typeof provenanceForKind> {
  if (input.authorized_ask_displayed) {
    return provenanceForKind("assistant_formal_question");
  }
  // Validated natural reply OR pure readiness confirmation (structural meta).
  // Readiness is not a system error / status shell — prior collecting behavior
  // classified it as assistant_natural_response even when no Primary natural
  // reply was displayed.
  if (input.natural_reply_displayed || input.readiness_stop) {
    return provenanceForKind("assistant_natural_response");
  }
  // Fail-closed / system shell.
  return provenanceForKind("system_status");
}

/**
 * Resolve the server-only HMAC signer when available.
 * Keeps dynamic import behind webpackIgnore so browser bundles never pull crypto.
 */
export async function resolveCollectingAssistantSigner(input: {
  attempt_server_sign?: boolean;
  sign?: CollectingAssistantSigner;
}): Promise<CollectingAssistantSigner | undefined> {
  if (input.sign) return input.sign;
  if (!input.attempt_server_sign) return undefined;
  try {
    const { signAssistantHistoryAttestation } = await import(
      /* webpackIgnore: true */
      "@/lib/poju/decision-authority/server/assistant-history-attestation",
    );
    return signAssistantHistoryAttestation;
  } catch {
    return undefined;
  }
}

/**
 * Transition only a pending formal-ask audit to sent after authorized display.
 * Preserves not_required (diagnostic), rejected, and already-sent records —
 * including their stage / reason — so Agent re-present paths cannot erase
 * Pending Answer Primary-failure audits.
 */
export function promotePendingFormalAskAuditToSent(
  audit: FormalAskAudit | null | undefined,
): FormalAskAudit | null {
  if (!audit) return null;
  if (audit.status !== "pending") return audit;
  return {
    ...audit,
    stage: "sent",
    status: "sent",
    reason: null,
  };
}

/**
 * Shared production finalization entry: resolve signer then stamp.
 * All M1 collecting Assistant returns (success + early fail/status) must use this.
 */
export async function finalizeCollectingAssistantTurn(
  input: CollectingAssistantFinalizeInput & {
    attempt_server_sign?: boolean;
  },
): Promise<POJUSessionState> {
  const sign = await resolveCollectingAssistantSigner({
    attempt_server_sign: input.attempt_server_sign,
    sign: input.sign,
  });
  return finalizeCollectingAssistantMessage({
    ...input,
    sign,
  });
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
  // Display flags are independent: natural reply and formal ask may both appear
  // in one Assistant message. Provenance still prefers formal ask when both.
  const natural = input.natural_reply_displayed === true;
  const readinessStop =
    !authorized && lastMsg.meta?.m21_readiness_stop === true;
  const provenance = deriveProvenance({
    authorized_ask_displayed: authorized,
    natural_reply_displayed: natural,
    readiness_stop: readinessStop,
  });

  let audit = input.formal_ask_audit ?? null;
  // Only a pending ordinary/clarification formal-ask audit may become sent.
  // Preserve not_required (e.g. Pending Answer Primary-failure diagnostic),
  // rejected, and already-sent records — including their reason fields.
  if (authorized && input.mark_audit_sent !== false && audit) {
    audit = promotePendingFormalAskAuditToSent(audit);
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
