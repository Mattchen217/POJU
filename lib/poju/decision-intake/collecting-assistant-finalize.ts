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
  /**
   * Plan id of the formal ask actually selected for this Assistant display.
   * Stamped as `meta.di2_authorized_ask_plan_id` when authorized — UI binds
   * formal_question_sent to last_sent_question via exact plan_id equality.
   * Display-provenance metadata only; does not change send-guard policy.
   */
  authorized_ask_plan_id?: string | null;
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
 * Valid display-binding plan id: non-empty and not whitespace-only.
 * Returns the original string bytes (no trim/rewrite) when valid; else null.
 */
export function resolveAuthorizedAskPlanIdForStamp(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length === 0) return null;
  if (raw.trim().length === 0) return null;
  return raw;
}

/**
 * Stamp the last assistant message after content + authority are settled.
 * Does not mutate budget or last_sent_question.
 *
 * D1-FU2: association metadata is recomputed from this call's inputs only —
 * never inherit stale `di2_authorized_ask_plan_id` / `m1_authorized_question`
 * from the provisional Assistant row. New messages without a valid plan id
 * must not look like legacy rows (no m1_authorized_question stamp).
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
  const authorizedPlanId = authorized
    ? resolveAuthorizedAskPlanIdForStamp(input.authorized_ask_plan_id)
    : null;
  // Formal UI binding (plan_id + legacy m1) requires a valid plan id on newly
  // finalized messages. Without it: do not stamp m1_authorized_question so a
  // new row cannot enter the legacy turn_id fallback path.
  const formalBindingOk = authorized && authorizedPlanId != null;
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
        // Authorization result follows actual authorized display — never plan-id
        // binding completeness. formalBindingOk only controls UI association keys.
        formal_ask: authorized
          ? ("authorized" as const)
          : input.primary_partial.formal_ask === "pending_send"
            ? ("rejected" as const)
            : input.primary_partial.formal_ask,
      }
    : null;

  // Strip prior association keys before merge so this finalization cannot
  // inherit a stale plan id or legacy m1 marker from the provisional row.
  const {
    di2_authorized_ask_plan_id: _dropPriorPlanId,
    m1_authorized_question: _dropPriorLegacy,
    ...priorMetaRest
  } = (lastMsg.meta ?? {}) as Record<string, unknown> & {
    di2_authorized_ask_plan_id?: unknown;
    m1_authorized_question?: unknown;
  };

  const stamped: POJUMessage = {
    ...lastMsg,
    meta: {
      ...(priorMetaRest as POJUMessage["meta"]),
      conversation_provenance: provenance,
      di2_natural_reply_displayed: natural,
      // Display-intent flag follows the caller (authorized). Association keys
      // (plan id + m1 legacy) only when formalBindingOk.
      di2_authorized_ask_displayed: authorized,
      ...(formalBindingOk
        ? {
            m1_authorized_question: true as const,
            di2_authorized_ask_plan_id: authorizedPlanId,
          }
        : {}),
      ...(primaryPartial ? { di2_primary_partial: primaryPartial } : {}),
      ...(audit ? { di2_formal_ask_audit: audit } : {}),
      ...(attestation
        ? { assistant_history_attestation: attestation }
        : {}),
    },
  };

  return {
    ...input.session,
    messages: [...messages.slice(0, lastIdx), stamped],
  };
}
