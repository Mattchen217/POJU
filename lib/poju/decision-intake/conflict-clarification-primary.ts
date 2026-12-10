/**
 * DI21-H H5-R3-FU1 — Primary-owned Conflict Clarification semantics.
 *
 * Natural-language choice among open conflict facts is Primary's job.
 * This module validates structure + binding identity only. It never reads
 * user text for polarity and never mutates Decision Context.
 */

import type { RealityFact } from "@/lib/poju/decision-context/types";
import type { POJUSessionState } from "@/lib/poju/types";
import {
  clarificationQuestionText,
  sameFactIdMembership,
  type ConflictClarificationTarget,
} from "./conflict-clarification";

export const CONFLICT_CLARIFICATION_RESOLUTIONS = [
  "select_fact",
  "uncertain",
  "unrelated",
  "neither_accurate",
  "ambiguous",
] as const;

export const CONFLICT_CLARIFICATION_INTENT_CERTAINTIES = [
  "explicit",
  "qualified",
  "ambiguous",
] as const;

export type ConflictClarificationResolutionValue =
  (typeof CONFLICT_CLARIFICATION_RESOLUTIONS)[number];

export type ConflictClarificationIntentCertainty =
  (typeof CONFLICT_CLARIFICATION_INTENT_CERTAINTIES)[number];

export type ConflictClarificationResolution = {
  conflict_id: string;
  resolution: ConflictClarificationResolutionValue;
  selected_fact_id: string | null;
  intent_certainty: ConflictClarificationIntentCertainty;
  evidence_summary: string;
};

export type ConflictClarificationContextPayload = {
  active: true;
  conflict_id: string;
  authorized_fact_ids: string[];
  options: Array<{ fact_id: string; statement: string }>;
  clarification_question_text: string;
  requires_conflict_clarification_resolution: true;
};

export type ConflictClarificationAuthResult =
  | {
      ok: true;
      kind: "selected";
      fact_id: string;
    }
  | {
      ok: true;
      kind: "ambiguous";
      reason: string;
    }
  | {
      ok: false;
      reason:
        | "conflict_clarification_resolution_missing"
        | "conflict_clarification_resolution_invalid"
        | "conflict_clarification_binding_mismatch"
        | "conflict_clarification_unauthorized_fact"
        | "conflict_clarification_stale"
        | "conflict_clarification_empty_evidence";
    };

function asString(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

export function parseConflictClarificationResolution(
  raw: unknown,
):
  | { ok: true; value: ConflictClarificationResolution | null }
  | { ok: false; reason: string } {
  if (raw == null) return { ok: true, value: null };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "conflict_clarification_resolution_not_object" };
  }
  const o = raw as Record<string, unknown>;
  const conflict_id = asString(o.conflict_id, 160);
  const resolution = asString(o.resolution, 40);
  const intent_certainty = asString(o.intent_certainty, 40);
  const evidence_summary = asString(o.evidence_summary, 600);
  let selected_fact_id: string | null = null;
  if (o.selected_fact_id != null) {
    if (typeof o.selected_fact_id !== "string") {
      return { ok: false, reason: "conflict_clarification_resolution_invalid_fact_id" };
    }
    const trimmed = o.selected_fact_id.trim();
    selected_fact_id = trimmed.length > 0 ? trimmed.slice(0, 160) : null;
  }
  if (!conflict_id) {
    return { ok: false, reason: "conflict_clarification_resolution_missing_conflict_id" };
  }
  if (
    !CONFLICT_CLARIFICATION_RESOLUTIONS.includes(
      resolution as ConflictClarificationResolutionValue,
    )
  ) {
    return { ok: false, reason: "conflict_clarification_resolution_invalid_resolution" };
  }
  if (
    !CONFLICT_CLARIFICATION_INTENT_CERTAINTIES.includes(
      intent_certainty as ConflictClarificationIntentCertainty,
    )
  ) {
    return { ok: false, reason: "conflict_clarification_resolution_invalid_certainty" };
  }
  if (evidence_summary.length < 2) {
    return { ok: false, reason: "conflict_clarification_resolution_empty_evidence" };
  }
  if (resolution === "select_fact") {
    if (!selected_fact_id) {
      return { ok: false, reason: "conflict_clarification_resolution_missing_fact_id" };
    }
  } else if (selected_fact_id) {
    return { ok: false, reason: "conflict_clarification_resolution_fact_id_not_allowed" };
  }
  return {
    ok: true,
    value: {
      conflict_id,
      resolution: resolution as ConflictClarificationResolutionValue,
      selected_fact_id,
      intent_certainty: intent_certainty as ConflictClarificationIntentCertainty,
      evidence_summary,
    },
  };
}

export function resolveAwaitingConflictClarificationTarget(
  session: POJUSessionState,
): ConflictClarificationTarget | null {
  const last = session.decision_understanding?.last_sent_question?.conflict_clarification;
  if (
    last &&
    typeof last.conflict_id === "string" &&
    Array.isArray(last.fact_ids) &&
    last.fact_ids.length >= 2
  ) {
    return {
      conflict_id: last.conflict_id,
      fact_ids: [...last.fact_ids],
    };
  }
  return null;
}

export function buildConflictClarificationContextPayload(
  session: POJUSessionState,
  target?: ConflictClarificationTarget | null,
): ConflictClarificationContextPayload | null {
  const active = target ?? resolveAwaitingConflictClarificationTarget(session);
  if (!active) return null;
  const dc = session.decision_context;
  if (!dc) return null;
  const conflict = dc.conflicts.find((c) => c.conflict_id === active.conflict_id);
  if (!conflict || conflict.state !== "open") return null;
  if (!sameFactIdMembership(conflict.fact_ids, active.fact_ids)) return null;
  const orderedIds = [...active.fact_ids];
  const facts = orderedIds
    .map((id) => dc.reality_facts.find((f) => f.fact_id === id))
    .filter((f): f is RealityFact => Boolean(f));
  if (facts.length !== orderedIds.length || facts.length < 2) return null;
  return {
    active: true,
    conflict_id: active.conflict_id,
    authorized_fact_ids: orderedIds,
    options: facts.map((f) => ({
      fact_id: f.fact_id,
      statement: f.statement.slice(0, 2000),
    })),
    clarification_question_text: clarificationQuestionText(facts),
    requires_conflict_clarification_resolution: true,
  };
}

/**
 * Structural authorization only. Returns selected fact_id or safe ambiguous.
 * Fail-closed reasons are schema/binding failures (caller must not mutate).
 */
export function authorizeConflictClarificationResolution(
  judgment: ConflictClarificationResolution | null | undefined,
  session: POJUSessionState,
  target: ConflictClarificationTarget,
): ConflictClarificationAuthResult {
  if (!judgment) {
    return { ok: false, reason: "conflict_clarification_resolution_missing" };
  }
  if (judgment.evidence_summary.trim().length < 2) {
    return { ok: false, reason: "conflict_clarification_empty_evidence" };
  }
  if (judgment.conflict_id !== target.conflict_id) {
    return { ok: false, reason: "conflict_clarification_binding_mismatch" };
  }
  const dc = session.decision_context;
  if (!dc) {
    return { ok: false, reason: "conflict_clarification_stale" };
  }
  const conflict = dc.conflicts.find((c) => c.conflict_id === target.conflict_id);
  if (!conflict || conflict.state !== "open") {
    return { ok: false, reason: "conflict_clarification_stale" };
  }
  if (!sameFactIdMembership(conflict.fact_ids, target.fact_ids)) {
    return { ok: false, reason: "conflict_clarification_stale" };
  }
  const authorized = new Set(target.fact_ids);
  if (judgment.resolution !== "select_fact") {
    return {
      ok: true,
      kind: "ambiguous",
      reason:
        judgment.resolution === "neither_accurate"
          ? "both_inaccurate"
          : judgment.resolution === "unrelated"
            ? "unrelated"
            : judgment.resolution === "uncertain"
              ? "uncertain"
              : "user_choice_not_explicit",
    };
  }
  if (judgment.intent_certainty !== "explicit") {
    return { ok: true, kind: "ambiguous", reason: "hedged_choice" };
  }
  const factId = judgment.selected_fact_id?.trim() ?? "";
  if (!factId || !authorized.has(factId)) {
    return { ok: false, reason: "conflict_clarification_unauthorized_fact" };
  }
  return { ok: true, kind: "selected", fact_id: factId };
}
