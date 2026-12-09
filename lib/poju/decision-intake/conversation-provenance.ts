/**
 * DI21-H H2 — conversation history provenance for Primary USER projection.
 * Source tags are written at message creation; legacy messages stay legacy_unknown.
 */

import type { POJUMessage } from "@/lib/poju/types";

export const CONVERSATION_PROVENANCE_KINDS = [
  "user_authored",
  "assistant_natural_response",
  "assistant_formal_question",
  "system_welcome",
  "local_profile_introduction",
  "system_status",
  "report_delivery",
  "pfa_display_only",
  "legacy_unknown",
] as const;

export type ConversationProvenanceKind =
  (typeof CONVERSATION_PROVENANCE_KINDS)[number];

export type ConversationProvenance = {
  kind: ConversationProvenanceKind;
  /** Fact authority for Primary — never elevate assistant/system to user fact. */
  fact_authority: "user" | "non_user" | "unknown";
};

export function provenanceForKind(
  kind: ConversationProvenanceKind,
): ConversationProvenance {
  if (kind === "user_authored") {
    return { kind, fact_authority: "user" };
  }
  if (kind === "legacy_unknown") {
    return { kind, fact_authority: "unknown" };
  }
  return { kind, fact_authority: "non_user" };
}

/**
 * Resolve provenance without guessing from content keywords.
 * Missing tag → legacy_unknown. PFA meta alone → pfa_display_only (content still
 * excluded from Primary when empty / stripped upstream).
 */
export function resolveMessageProvenance(
  message: POJUMessage,
): ConversationProvenance {
  const meta = message.meta;
  const tagged = meta?.conversation_provenance;
  if (
    tagged &&
    typeof tagged === "object" &&
    typeof (tagged as { kind?: unknown }).kind === "string" &&
    (CONVERSATION_PROVENANCE_KINDS as readonly string[]).includes(
      (tagged as { kind: string }).kind,
    )
  ) {
    const kind = (tagged as { kind: ConversationProvenanceKind }).kind;
    return provenanceForKind(kind);
  }

  // Reliable structural markers already on the message — not content regex.
  if (meta?.kind === "welcome" || meta?.matrix_welcome === true) {
    return provenanceForKind("system_welcome");
  }
  if (meta?.kind === "report" || meta?.contains_delivery === true) {
    return provenanceForKind("report_delivery");
  }
  if (
    meta?.kind === "infra_busy" ||
    meta?.kind === "generation_empty" ||
    meta?.kind === "generation_incomplete" ||
    meta?.kind === "scope_mismatch" ||
    meta?.kind === "unsupported_language_notice" ||
    meta?.kind === "paywall" ||
    meta?.kind === "joint_pass_gate" ||
    Boolean(meta?.m1_fail_closed) ||
    Boolean(meta?.m1_planner_blocked) ||
    Boolean(meta?.di2_input_rejection)
  ) {
    return provenanceForKind("system_status");
  }
  if (meta?.personal_feature || meta?.personal_feature_analysis_id) {
    return provenanceForKind("pfa_display_only");
  }
  if (message.role === "user") {
    // Untagged user messages are still user-authored content; mark legacy only
    // when we cannot distinguish system-injected user rows (none today).
    return provenanceForKind("user_authored");
  }
  if (message.role === "assistant") {
    if (meta?.m1_authorized_question || meta?.di2_authorized_ask_displayed) {
      return provenanceForKind("assistant_formal_question");
    }
    if (
      meta?.di2_natural_reply_displayed ||
      meta?.di2_understanding_model_reply ||
      meta?.m1_skipped_generic_chat_llm
    ) {
      return provenanceForKind("assistant_natural_response");
    }
  }
  return provenanceForKind("legacy_unknown");
}

/** Primary must never receive PFA body via history content. */
export function shouldOmitHistoryContentForPrimary(
  provenance: ConversationProvenance,
): boolean {
  return provenance.kind === "pfa_display_only";
}
