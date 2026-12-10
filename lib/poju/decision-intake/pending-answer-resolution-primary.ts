/**
 * DI21-H H5-R2 — Primary-owned Pending Answer semantic resolution.
 *
 * Semantics for clarification replies come from Primary. This module only
 * validates structure + binding identity and maps to existing PendingBindChoice
 * / refuse / unclear / unrelated outcomes. It never reads user NL for polarity.
 */

import type { POJUSessionState } from "@/lib/poju/types";
import {
  authorizedRoleOptions,
  clarificationQuestionTextForItem,
  isActivePendingAnswerResolution,
  isRoleBindingReason,
  nextResolvingItem,
  type PendingBindChoice,
} from "./pending-answer-resolution";
import type {
  PendingAnswerResolution,
  UnresolvedAnswerItem,
  UnresolvedAnswerReason,
} from "./types";

export const PENDING_ANSWER_RESOLUTIONS = [
  "select_role",
  "explicit",
  "estimated",
  "cannot_determine",
  "confirm_constraint",
  "keep_estimate",
  "still_uncertain",
  "definition_as_fact",
  "refuse",
  "unclear",
  "unrelated",
] as const;

export type PendingAnswerResolutionValue =
  (typeof PENDING_ANSWER_RESOLUTIONS)[number];

/** Language-agnostic structured judgment from Primary (null when no pending answer). */
export type PendingAnswerResolutionJudgment = {
  item_id: string;
  source_turn_id: string;
  resolution: PendingAnswerResolutionValue;
  /** Exact authorized role_code when resolution=select_role; else null. */
  role_code: string | null;
  /** Short, auditable rationale — not a private chain of thought. */
  evidence_summary: string;
};

/** USER payload fragment: current pending answer item (read-only). */
export type PendingAnswerContextPayload = {
  active: true;
  requires_pending_answer_resolution: true;
  item_id: string;
  source_turn_id: string;
  unresolved_reason: UnresolvedAnswerReason;
  semantic_kind: UnresolvedAnswerItem["semantic_kind"];
  certainty: UnresolvedAnswerItem["certainty"];
  extracted_text: string;
  source_statement: string | null;
  source_quote: string | null;
  clarification_question_text: string;
  attempts: number;
  max_unclear_attempts: number;
  authorized_role_options: Array<{
    index: number;
    role_code: string;
    role: string;
    dir_id: string;
    need: string;
  }>;
  sibling_pending_item_ids: string[];
};

function asString(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

export function resolveAwaitingPendingAnswerItem(
  session: POJUSessionState,
): UnresolvedAnswerItem | null {
  const pending = session.pending_answer_resolution;
  if (!isActivePendingAnswerResolution(pending)) return null;
  return nextResolvingItem(pending as PendingAnswerResolution);
}

export function parsePendingAnswerResolution(
  raw: unknown,
):
  | { ok: true; value: PendingAnswerResolutionJudgment | null }
  | { ok: false; reason: string } {
  if (raw == null) return { ok: true, value: null };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "pending_answer_resolution_not_object" };
  }
  const o = raw as Record<string, unknown>;
  const item_id = asString(o.item_id, 200);
  const source_turn_id = asString(o.source_turn_id, 160);
  const resolution = asString(o.resolution, 40);
  const evidence_summary = asString(o.evidence_summary, 600);

  if (!item_id) {
    return { ok: false, reason: "pending_answer_resolution_missing_item_id" };
  }
  if (!source_turn_id) {
    return {
      ok: false,
      reason: "pending_answer_resolution_missing_source_turn_id",
    };
  }
  if (
    !PENDING_ANSWER_RESOLUTIONS.includes(
      resolution as PendingAnswerResolutionValue,
    )
  ) {
    return { ok: false, reason: "pending_answer_resolution_invalid_resolution" };
  }
  if (evidence_summary.length < 2) {
    return { ok: false, reason: "pending_answer_resolution_empty_evidence" };
  }

  // Fail-closed role_code: must be an explicit own property that is either a
  // non-empty string or exactly null. Never coerce missing / wrong types /
  // whitespace into a valid semantic null.
  if (!Object.prototype.hasOwnProperty.call(o, "role_code")) {
    return { ok: false, reason: "pending_answer_resolution_missing_role_code" };
  }
  const roleRaw = o.role_code;
  let role_code: string | null;
  if (roleRaw === null) {
    role_code = null;
  } else if (typeof roleRaw === "string") {
    if (roleRaw.length === 0 || roleRaw.trim().length === 0) {
      return {
        ok: false,
        reason: "pending_answer_resolution_invalid_role_code",
      };
    }
    if (roleRaw.length > 200) {
      return {
        ok: false,
        reason: "pending_answer_resolution_invalid_role_code",
      };
    }
    role_code = roleRaw;
  } else {
    return { ok: false, reason: "pending_answer_resolution_invalid_role_code" };
  }

  const value: PendingAnswerResolutionJudgment = {
    item_id,
    source_turn_id,
    resolution: resolution as PendingAnswerResolutionValue,
    role_code,
    evidence_summary,
  };

  // Detectable invalid combinations (structure only).
  if (value.resolution === "select_role") {
    if (value.role_code === null) {
      return { ok: false, reason: "pending_answer_resolution_role_required" };
    }
  } else if (value.role_code !== null) {
    return { ok: false, reason: "pending_answer_resolution_role_not_allowed" };
  }

  return { ok: true, value };
}

export type PendingAnswerAuthResult =
  | { ok: true; choice: PendingBindChoice }
  | {
      ok: false;
      reason:
        | "unclear"
        | "refused"
        | "unauthorized"
        | "unrelated"
        | "primary_missing"
        | "binding_mismatch"
        | "invalid_combination";
    };

function reasonAllowsResolution(
  reason: UnresolvedAnswerReason,
  resolution: PendingAnswerResolutionValue,
): boolean {
  if (
    resolution === "refuse" ||
    resolution === "unclear" ||
    resolution === "unrelated"
  ) {
    return true;
  }
  if (isRoleBindingReason(reason)) {
    return resolution === "select_role" || resolution === "cannot_determine";
  }
  if (reason === "unclear_certainty") {
    return (
      resolution === "explicit" ||
      resolution === "estimated" ||
      resolution === "cannot_determine"
    );
  }
  if (reason === "estimated_constraint_not_persistable") {
    return (
      resolution === "confirm_constraint" ||
      resolution === "keep_estimate" ||
      resolution === "still_uncertain"
    );
  }
  if (reason === "definition_patch_not_persistable") {
    return resolution === "definition_as_fact";
  }
  return false;
}

/**
 * Map Primary structured judgment → PendingBindChoice or non-bind outcomes.
 * Never NL-parses. Fail-closed on missing / mismatched / invalid combinations.
 */
export function authorizePendingAnswerResolution(
  judgment: PendingAnswerResolutionJudgment | null | undefined,
  expected: UnresolvedAnswerItem,
): PendingAnswerAuthResult {
  if (!judgment) return { ok: false, reason: "primary_missing" };
  if (judgment.item_id !== expected.item_id) {
    return { ok: false, reason: "binding_mismatch" };
  }
  if (judgment.source_turn_id !== expected.source_turn_id) {
    return { ok: false, reason: "binding_mismatch" };
  }
  if (!reasonAllowsResolution(expected.reason, judgment.resolution)) {
    return { ok: false, reason: "invalid_combination" };
  }

  switch (judgment.resolution) {
    case "refuse":
      return { ok: false, reason: "refused" };
    case "unclear":
      return { ok: false, reason: "unclear" };
    case "unrelated":
      return { ok: false, reason: "unrelated" };
    case "select_role": {
      const code = judgment.role_code?.trim() ?? "";
      if (!code || !expected.authorized_role_codes.includes(code)) {
        return { ok: false, reason: "unauthorized" };
      }
      return { ok: true, choice: { type: "role", role_code: code } };
    }
    case "explicit":
      return { ok: true, choice: { type: "certainty", certainty: "explicit" } };
    case "estimated":
      return { ok: true, choice: { type: "certainty", certainty: "estimated" } };
    case "cannot_determine":
      return { ok: true, choice: { type: "cannot_determine" } };
    case "confirm_constraint":
      return {
        ok: true,
        choice: {
          type: "constraint_confirm",
          confirmed: true,
          still_uncertain: false,
        },
      };
    case "keep_estimate":
      return {
        ok: true,
        choice: {
          type: "constraint_confirm",
          confirmed: false,
          still_uncertain: false,
        },
      };
    case "still_uncertain":
      return {
        ok: true,
        choice: {
          type: "constraint_confirm",
          confirmed: false,
          still_uncertain: true,
        },
      };
    case "definition_as_fact":
      return { ok: true, choice: { type: "definition_as_fact" } };
    default:
      return { ok: false, reason: "invalid_combination" };
  }
}

export function buildPendingAnswerContextPayload(
  session: POJUSessionState,
): PendingAnswerContextPayload | null {
  const pending = session.pending_answer_resolution;
  if (!isActivePendingAnswerResolution(pending)) return null;
  const item = nextResolvingItem(pending as PendingAnswerResolution);
  if (!item) return null;

  const options = authorizedRoleOptions(session, item.authorized_role_codes).map(
    (opt) => ({
      index: opt.index,
      role_code: opt.role_code,
      role: opt.role,
      dir_id: opt.dir_id,
      need: opt.need,
    }),
  );
  const clarification_question_text = (
    clarificationQuestionTextForItem({
      session,
      pending: pending as PendingAnswerResolution,
      item,
    }) ?? ""
  ).slice(0, 2000);
  const siblings = (pending as PendingAnswerResolution).unresolved_items
    .map((row) => row.item_id)
    .filter((id) => id !== item.item_id);

  return {
    active: true,
    requires_pending_answer_resolution: true,
    item_id: item.item_id,
    source_turn_id: item.source_turn_id,
    unresolved_reason: item.reason,
    semantic_kind: item.semantic_kind,
    certainty: item.certainty,
    extracted_text: item.text.slice(0, 2000),
    source_statement: item.source_statement?.slice(0, 2000) ?? null,
    source_quote: item.source_quote?.slice(0, 2000) ?? null,
    clarification_question_text,
    attempts: item.attempts ?? 0,
    max_unclear_attempts: 2,
    authorized_role_options: options,
    sibling_pending_item_ids: siblings.slice(0, 20),
  };
}
