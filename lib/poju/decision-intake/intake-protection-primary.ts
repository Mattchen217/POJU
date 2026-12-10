/**
 * DI21-H H5-R3 — Primary-owned intake protection semantics.
 *
 * Off-topic / unusable / unknown / decline / skip / uncertain / correction /
 * answer are judged by Primary. This module validates structure only and maps
 * onto the existing IntakeInputKind streak machine. It never reads user text.
 * Primary must not emit invalid_gibberish; unusable noise is invalid_unusable.
 */

import type { POJUSessionState } from "@/lib/poju/types";
import {
  inspectIntakeProtectionGate,
  readIntakeProtection,
  type IntakeInputKind,
  type IntakeProtectionStatus,
  type IntakeProtectionTerminalReason,
} from "./intake-protection";
import { resolveAwaitingPendingAnswerItem } from "./pending-answer-resolution-primary";
import {
  buildPendingControlContextPayload,
  type PendingControlContextPhase,
} from "./pending-control-resolution";
import type { IntakeControlItem } from "./types";

export const INTAKE_PROTECTION_RESOLUTION_KINDS = [
  "invalid_off_topic",
  "invalid_unusable",
  "valid_unknown",
  "valid_declined",
  "valid_skip",
  "valid_uncertain",
  "valid_correction",
  "valid_answer",
] as const;

export type IntakeProtectionResolutionKind =
  (typeof INTAKE_PROTECTION_RESOLUTION_KINDS)[number];

/** Language-agnostic structured judgment from Primary (null on init_only). */
export type IntakeProtectionResolution = {
  kind: IntakeProtectionResolutionKind;
  /** Short, auditable rationale — not a private chain of thought. */
  evidence_summary: string;
};

/** Read-only USER payload: streak / status / pending. Not an authorization. */
export type IntakeProtectionContextPayload = {
  status: IntakeProtectionStatus;
  invalid_streak: number;
  lockout_count: number;
  lockout_until: string | null;
  session_expires_at: string | null;
  terminal_reason: IntakeProtectionTerminalReason | null;
  structurally_blocked: boolean;
  /**
   * True when this session is not locked / terminated / expired.
   * init_only may still send null; non-init eligible turns must answer.
   */
  requires_intake_protection_resolution: boolean;
  pending_answer_active: boolean;
  pending_answer_item_id: string | null;
  pending_control_active: boolean;
  pending_control_item_id: string | null;
  pending_control_kind: IntakeControlItem["kind"] | null;
  pending_control_phase: PendingControlContextPhase | "clarification" | null;
};

export type IntakeProtectionAuthResult =
  | { ok: true; kind: IntakeInputKind; resolution: IntakeProtectionResolution }
  | {
      ok: false;
      reason:
        | "intake_protection_resolution_missing"
        | "intake_protection_resolution_invalid"
        | "intake_protection_resolution_empty_evidence";
    };

function isResolutionKind(value: string): value is IntakeProtectionResolutionKind {
  return (INTAKE_PROTECTION_RESOLUTION_KINDS as readonly string[]).includes(value);
}

/**
 * Fail-closed structural parse. Null is a valid absence (init_only).
 * Does not coerce missing fields, aliases, or invalid_gibberish into a kind.
 */
export function parseIntakeProtectionResolution(
  raw: unknown,
):
  | { ok: true; value: IntakeProtectionResolution | null }
  | { ok: false; reason: string } {
  if (raw == null) return { ok: true, value: null };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "intake_protection_resolution_not_object" };
  }
  const o = raw as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(o, "kind")) {
    return { ok: false, reason: "intake_protection_resolution_missing_kind" };
  }
  if (!Object.prototype.hasOwnProperty.call(o, "evidence_summary")) {
    return { ok: false, reason: "intake_protection_resolution_missing_evidence" };
  }
  const kindRaw = o.kind;
  const evidenceRaw = o.evidence_summary;
  if (typeof kindRaw !== "string" || !isResolutionKind(kindRaw)) {
    return { ok: false, reason: "intake_protection_resolution_invalid_kind" };
  }
  if (typeof evidenceRaw !== "string") {
    return { ok: false, reason: "intake_protection_resolution_invalid_evidence" };
  }
  const evidence_summary = evidenceRaw.trim();
  if (evidence_summary.length < 2) {
    return { ok: false, reason: "intake_protection_resolution_empty_evidence" };
  }
  if (evidence_summary.length > 600) {
    return { ok: false, reason: "intake_protection_resolution_evidence_too_long" };
  }
  return {
    ok: true,
    value: { kind: kindRaw, evidence_summary },
  };
}

/**
 * Map a Primary kind onto the streak machine.
 * invalid_unusable stays invalid_unusable. Never emits invalid_gibberish.
 */
export function mapIntakeProtectionKindToInputKind(
  kind: IntakeProtectionResolutionKind,
): IntakeInputKind {
  switch (kind) {
    case "invalid_off_topic":
      return "invalid_off_topic";
    case "invalid_unusable":
      return "invalid_unusable";
    case "valid_unknown":
      return "valid_unknown";
    case "valid_declined":
      return "valid_declined";
    case "valid_skip":
      return "valid_skip";
    case "valid_uncertain":
      return "valid_uncertain";
    case "valid_correction":
      return "valid_correction";
    case "valid_answer":
      return "valid_answer";
  }
}

export function sessionRequiresIntakeProtectionResolution(
  session: POJUSessionState,
  initOnly: boolean,
  nowMs: number = Date.now(),
): boolean {
  if (initOnly) return false;
  const gate = inspectIntakeProtectionGate(readIntakeProtection(session), nowMs);
  return !gate.block_model;
}

export function buildIntakeProtectionContextPayload(
  session: POJUSessionState,
  nowMs: number = Date.now(),
): IntakeProtectionContextPayload {
  const state = readIntakeProtection(session);
  const gate = inspectIntakeProtectionGate(state, nowMs);
  const answerItem = resolveAwaitingPendingAnswerItem(session);
  const control = buildPendingControlContextPayload(session);
  return {
    status: state.status,
    invalid_streak: state.invalid_streak,
    lockout_count: state.lockout_count,
    lockout_until: state.lockout_until,
    session_expires_at: state.session_expires_at,
    terminal_reason: state.terminal_reason ?? null,
    structurally_blocked: gate.block_model,
    requires_intake_protection_resolution: !gate.block_model,
    pending_answer_active: Boolean(answerItem),
    pending_answer_item_id: answerItem?.item_id ?? null,
    pending_control_active: Boolean(control),
    pending_control_item_id: control?.item_id ?? null,
    pending_control_kind: control?.control_kind ?? null,
    pending_control_phase: control?.phase ?? null,
  };
}

/** Structural authorization only. Missing / empty evidence fails closed. */
export function authorizeOrFailIntakeProtection(
  judgment: IntakeProtectionResolution | null | undefined,
): IntakeProtectionAuthResult {
  if (!judgment) {
    return { ok: false, reason: "intake_protection_resolution_missing" };
  }
  if (!isResolutionKind(judgment.kind)) {
    return { ok: false, reason: "intake_protection_resolution_invalid" };
  }
  if (judgment.evidence_summary.trim().length < 2) {
    return { ok: false, reason: "intake_protection_resolution_empty_evidence" };
  }
  return {
    ok: true,
    kind: mapIntakeProtectionKindToInputKind(judgment.kind),
    resolution: judgment,
  };
}
