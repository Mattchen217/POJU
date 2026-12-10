/**
 * DI21-H H5-R1 — Primary-owned pending control semantic resolution.
 *
 * Semantics (accept / decline / hesitate / revise / unrelated) come from Primary.
 * This module only validates structure + binding identity and maps to the
 * existing confirm / decline / uncertain control outcomes. It never reads
 * user natural language for polarity.
 */

import type { POJUSessionState } from "@/lib/poju/types";
import {
  hasResolvedProposedDecisionTarget,
  isActivePendingIntakeControl,
  nextPendingControlItem,
} from "./pending-intake-control";
import type { IntakeControlItem, PendingIntakeControl } from "./types";

export const PENDING_CONTROL_RESOLUTIONS = [
  "accept",
  "decline",
  "uncertain",
  "revise",
  "unrelated",
] as const;

export const PENDING_CONTROL_INTENT_CERTAINTIES = [
  "explicit",
  "qualified",
  "ambiguous",
] as const;

export type PendingControlResolutionKind = "goal_change" | "topic_reassessment";

export type PendingControlResolutionValue =
  (typeof PENDING_CONTROL_RESOLUTIONS)[number];

export type PendingControlIntentCertainty =
  (typeof PENDING_CONTROL_INTENT_CERTAINTIES)[number];

/** Language-agnostic structured judgment from Primary (null when no awaiting confirm). */
export type PendingControlResolution = {
  control_id: string;
  control_kind: PendingControlResolutionKind;
  resolution: PendingControlResolutionValue;
  intent_certainty: PendingControlIntentCertainty;
  /** Short, auditable rationale — not a private chain of thought. */
  evidence_summary: string;
};

export type PendingControlContextPhase =
  | "awaiting_target"
  | "awaiting_confirmation";

/** USER payload fragment: current pending control (read-only). */
export type PendingControlContextPayload = {
  active: true;
  item_id: string;
  control_kind: IntakeControlItem["kind"];
  phase: PendingControlContextPhase | "clarification";
  status: IntakeControlItem["status"];
  control_prompt_text: string;
  source_statement: string | null;
  proposed_decision_target: string | null;
  validated_topic_codes: string[] | null;
  requires_pending_control_resolution: boolean;
  /**
   * H5-R3: question the user is answering during insight_mismatch /
   * unresolved_aspect. Null on goal/topic confirmation phases.
   * requires_pending_control_resolution stays false for clarification.
   */
  clarification_question_text: string | null;
  /** H5-R1-FU2: current proposal identity for authorize binding. */
  proposal_origin_item_id: string | null;
  proposal_revision: number | null;
};

function asString(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

export function parsePendingControlResolution(
  raw: unknown,
):
  | { ok: true; value: PendingControlResolution | null }
  | { ok: false; reason: string } {
  if (raw == null) return { ok: true, value: null };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "pending_control_resolution_not_object" };
  }
  const o = raw as Record<string, unknown>;
  const control_id = asString(o.control_id, 160);
  const control_kind = asString(o.control_kind, 40);
  const resolution = asString(o.resolution, 40);
  const intent_certainty = asString(o.intent_certainty, 40);
  const evidence_summary = asString(o.evidence_summary, 600);
  if (!control_id) return { ok: false, reason: "pending_control_resolution_missing_control_id" };
  if (control_kind !== "goal_change" && control_kind !== "topic_reassessment") {
    return { ok: false, reason: "pending_control_resolution_invalid_kind" };
  }
  if (
    !PENDING_CONTROL_RESOLUTIONS.includes(
      resolution as PendingControlResolutionValue,
    )
  ) {
    return { ok: false, reason: "pending_control_resolution_invalid_resolution" };
  }
  if (
    !PENDING_CONTROL_INTENT_CERTAINTIES.includes(
      intent_certainty as PendingControlIntentCertainty,
    )
  ) {
    return { ok: false, reason: "pending_control_resolution_invalid_certainty" };
  }
  if (evidence_summary.length < 2) {
    return { ok: false, reason: "pending_control_resolution_empty_evidence" };
  }
  return {
    ok: true,
    value: {
      control_id,
      control_kind,
      resolution: resolution as PendingControlResolutionValue,
      intent_certainty: intent_certainty as PendingControlIntentCertainty,
      evidence_summary,
    },
  };
}

/**
 * Code-facing outcome after binding checks. Preserves revise/unrelated so the
 * orchestrator does not collapse them into uncertainAttempt (which can close
 * the pending item after CONTROL_ITEM_MAX_UNCERTAIN_ATTEMPTS).
 */
export type PendingControlAuthOutcome =
  | "confirm"
  | "decline"
  | "uncertain"
  | "revise"
  | "unrelated";

/**
 * Map Primary structured judgment → control outcome.
 * Only explicit accept authorizes Apply; explicit decline declines;
 * revise / unrelated stay distinct; hedges and missing structure → uncertain.
 */
export function authorizePendingControlResolution(
  resolution: PendingControlResolution | null | undefined,
  expected: { item_id: string; kind: PendingControlResolutionKind },
): PendingControlAuthOutcome {
  if (!resolution) return "uncertain";
  if (resolution.control_id !== expected.item_id) return "uncertain";
  if (resolution.control_kind !== expected.kind) return "uncertain";
  if (
    resolution.resolution === "accept" &&
    resolution.intent_certainty === "explicit"
  ) {
    return "confirm";
  }
  if (
    resolution.resolution === "decline" &&
    resolution.intent_certainty === "explicit"
  ) {
    return "decline";
  }
  if (resolution.resolution === "revise") return "revise";
  if (resolution.resolution === "unrelated") return "unrelated";
  return "uncertain";
}

export function resolveAwaitingConfirmationControl(
  session: POJUSessionState,
): { item_id: string; kind: PendingControlResolutionKind } | null {
  const control = session.pending_intake_control;
  if (!isActivePendingIntakeControl(control)) return null;
  const item = nextPendingControlItem(control as PendingIntakeControl);
  if (!item) return null;
  if (item.kind === "topic_reassessment") {
    return { item_id: item.item_id, kind: "topic_reassessment" };
  }
  if (item.kind === "goal_change" && hasResolvedProposedDecisionTarget(item)) {
    return { item_id: item.item_id, kind: "goal_change" };
  }
  return null;
}

export function buildPendingControlContextPayload(
  session: POJUSessionState,
): PendingControlContextPayload | null {
  const control = session.pending_intake_control;
  if (!isActivePendingIntakeControl(control)) return null;
  const item = nextPendingControlItem(control as PendingIntakeControl);
  if (!item) return null;

  const identity = {
    proposal_origin_item_id: item.proposal_origin_item_id ?? item.item_id,
    proposal_revision: item.proposal_revision ?? 1,
  };

  if (item.kind === "goal_change") {
    const awaitingTarget = !hasResolvedProposedDecisionTarget(item);
    return {
      active: true,
      item_id: item.item_id,
      control_kind: item.kind,
      phase: awaitingTarget ? "awaiting_target" : "awaiting_confirmation",
      status: item.status,
      control_prompt_text: item.text.slice(0, 2000),
      source_statement: item.source_statement?.slice(0, 2000) ?? null,
      proposed_decision_target: item.proposed_decision_target?.slice(0, 2000) ?? null,
      validated_topic_codes: null,
      requires_pending_control_resolution: !awaitingTarget,
      clarification_question_text: null,
      ...identity,
    };
  }

  if (item.kind === "topic_reassessment") {
    return {
      active: true,
      item_id: item.item_id,
      control_kind: item.kind,
      phase: "awaiting_confirmation",
      status: item.status,
      control_prompt_text: item.text.slice(0, 2000),
      source_statement: item.source_statement?.slice(0, 2000) ?? null,
      proposed_decision_target: null,
      validated_topic_codes: [
        ...(item.topic_reassessment_binding?.validated_topic_codes ?? []),
      ],
      requires_pending_control_resolution: true,
      clarification_question_text: null,
      ...identity,
    };
  }

  return {
    active: true,
    item_id: item.item_id,
    control_kind: item.kind,
    phase: "clarification",
    status: item.status,
    control_prompt_text: item.text.slice(0, 2000),
    source_statement: item.source_statement?.slice(0, 2000) ?? null,
    proposed_decision_target: null,
    validated_topic_codes: null,
    requires_pending_control_resolution: false,
    clarification_question_text: (
      control?.clarification_plan?.question_text?.trim() || item.text
    ).slice(0, 2000),
    ...identity,
  };
}
