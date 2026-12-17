/**
 * PFA USER turn projection helpers — dilemma roles, reality-fact summaries,
 * and offline size diagnostics. No chart calculation; no Primary payload.
 */

import type { RealityFact } from "@/lib/poju/decision-context/types";
import type { POJUSessionState } from "@/lib/poju/types";

/** Stable pointer into the same PFA USER JSON (documented in PFA developer prompt). */
export type PfaUserFieldRef = { ref: string };

export type PfaRealityFactSummary = {
  fact_id: string;
  status: RealityFact["status"];
  verification_level: RealityFact["verification_level"];
  source_stage: RealityFact["source_stage"];
  source_turn_id: string | null;
  user_confirmed: boolean;
  fact_roles: string[];
  related_dir_ids: string[];
  corrects_fact_ids: string[];
  /** Full statement, or ref into statement_bodies when text is shared. */
  statement: string | PfaUserFieldRef;
};

export type PfaRealityBackgroundReadonly = {
  present: false;
} | {
  present: true;
  reality_fact_count: number;
  constraint_count: number;
  /**
   * Deduplicated statement bodies keyed by first owning fact_id.
   * Summaries with identical text point here via `{ ref }`.
   */
  statement_bodies: Record<string, string>;
  reality_fact_summaries: PfaRealityFactSummary[];
};

export type PfaTurnProjection = {
  source_turn_id: string | null;
  attempt_id: string;
  /** Canonical full formal decision goal text. */
  formal_decision_goal: string;
  intake_stage: string | null;
  /**
   * Current investigation question. When identical to formal_decision_goal,
   * emitted as `{ ref: "turn.formal_decision_goal" }` so role stays distinct
   * without re-serializing the same essay.
   */
  current_question: string | PfaUserFieldRef;
  /** Canonical this-turn user expression — always full text. */
  user_utterance: string;
  reality_background_readonly: PfaRealityBackgroundReadonly;
};

const STATEMENT_SLICE = 160;

function utf8Bytes(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

/**
 * Build turn object for PFA USER.
 * - formal_decision_goal / user_utterance: always full strings (role authorities).
 * - current_question: full string, or ref when exact duplicate of goal.
 * - reality facts: preserve every fact_id + status/source; share statement bodies.
 */
export function buildPfaTurnProjection(input: {
  session: POJUSessionState;
  formal_decision_goal: string;
  current_question: string;
  user_utterance: string;
  source_turn_id: string | null;
  attempt_id: string;
  intake_stage: string | null;
}): PfaTurnProjection {
  const goal = input.formal_decision_goal.trim();
  const question = input.current_question.trim();
  const utterance = input.user_utterance;
  const current_question: string | PfaUserFieldRef =
    question.length > 0 && goal.length > 0 && question === goal
      ? { ref: "turn.formal_decision_goal" }
      : question;

  return {
    source_turn_id: input.source_turn_id,
    attempt_id: input.attempt_id,
    formal_decision_goal: goal,
    intake_stage: input.intake_stage,
    current_question,
    user_utterance: utterance,
    reality_background_readonly: buildPfaRealityBackgroundReadonly(
      input.session,
    ),
  };
}

export function buildPfaRealityBackgroundReadonly(
  session: POJUSessionState,
): PfaRealityBackgroundReadonly {
  const dc = session.decision_context;
  if (!dc) return { present: false };
  const facts = Array.isArray(dc.reality_facts) ? dc.reality_facts.slice(0, 12) : [];

  // Pass 1: detect identical statement text (exact) across distinct fact_ids.
  const textToOwner = new Map<string, string>();
  const textCounts = new Map<string, number>();
  for (const f of facts) {
    const raw = String(f.statement ?? "").slice(0, STATEMENT_SLICE);
    if (!raw) continue;
    textCounts.set(raw, (textCounts.get(raw) ?? 0) + 1);
    if (!textToOwner.has(raw)) textToOwner.set(raw, f.fact_id);
  }

  // Pass 2: unique statements stay inline; shared text lives once in statement_bodies
  // and every sharing fact (including the first owner) uses `{ ref }`.
  const statement_bodies: Record<string, string> = {};
  for (const [raw, count] of textCounts) {
    if (count < 2) continue;
    const owner = textToOwner.get(raw);
    if (owner) statement_bodies[owner] = raw;
  }

  const reality_fact_summaries: PfaRealityFactSummary[] = facts.map((f) => {
    const raw = String(f.statement ?? "").slice(0, STATEMENT_SLICE);
    let statement: string | PfaUserFieldRef = raw;
    if (raw.length > 0 && (textCounts.get(raw) ?? 0) >= 2) {
      const owner = textToOwner.get(raw)!;
      statement = {
        ref: `turn.reality_background_readonly.statement_bodies.${owner}`,
      };
    }
    return {
      fact_id: f.fact_id,
      status: f.status,
      verification_level: f.verification_level,
      source_stage: f.source_stage,
      source_turn_id: f.source_turn_id ?? null,
      user_confirmed: Boolean(f.user_confirmed),
      fact_roles: Array.isArray(f.fact_roles) ? [...f.fact_roles] : [],
      related_dir_ids: Array.isArray(f.related_dir_ids)
        ? [...f.related_dir_ids]
        : [],
      corrects_fact_ids: Array.isArray(f.corrects_fact_ids)
        ? [...f.corrects_fact_ids]
        : [],
      statement,
    };
  });
  return {
    present: true,
    reality_fact_count: Array.isArray(dc.reality_facts)
      ? dc.reality_facts.length
      : 0,
    constraint_count: Array.isArray(dc.constraints) ? dc.constraints.length : 0,
    statement_bodies,
    reality_fact_summaries,
  };
}

export type PfaUserPayloadSizeReport = {
  total_chars: number;
  total_bytes: number;
  top_level_chars: Record<string, number>;
  top_level_bytes: Record<string, number>;
  personal_profile_layer_chars: Record<string, number>;
  exact_duplicate_dilemma_bytes: number;
  shared_statement_body_savings_bytes: number;
};

/**
 * Resolve a same-object `{ ref }` against a PFA USER object.
 * Paths are dotted from the USER root (e.g. `turn.formal_decision_goal`).
 */
export function resolvePfaUserFieldRef(
  userObject: Record<string, unknown>,
  ref: string,
): string | null {
  const parts = ref.split(".").filter(Boolean);
  let cur: unknown = userObject;
  for (const part of parts) {
    if (!cur || typeof cur !== "object") return null;
    cur = (cur as Record<string, unknown>)[part];
  }
  return typeof cur === "string" ? cur : null;
}

/**
 * Legacy turn shape used only for offline before/after size comparison:
 * three full dilemma copies + per-fact inline statements (no statement_bodies).
 */
export function buildLegacyPfaTurnForSizeCompare(input: {
  session: POJUSessionState;
  formal_decision_goal: string;
  current_question: string;
  user_utterance: string;
  source_turn_id: string | null;
  attempt_id: string;
  intake_stage: string | null;
}): Record<string, unknown> {
  const dc = input.session.decision_context;
  const facts = Array.isArray(dc?.reality_facts) ? dc!.reality_facts : [];
  return {
    source_turn_id: input.source_turn_id,
    attempt_id: input.attempt_id,
    formal_decision_goal: input.formal_decision_goal.trim(),
    intake_stage: input.intake_stage,
    current_question: input.current_question.trim(),
    user_utterance: input.user_utterance,
    reality_background_readonly: dc
      ? {
          present: true,
          reality_fact_count: facts.length,
          constraint_count: Array.isArray(dc.constraints)
            ? dc.constraints.length
            : 0,
          reality_fact_summaries: facts.slice(0, 12).map((f) => ({
            fact_id: f.fact_id,
            status: f.status,
            verification_level: f.verification_level,
            source_stage: f.source_stage,
            source_turn_id: f.source_turn_id ?? null,
            user_confirmed: Boolean(f.user_confirmed),
            fact_roles: Array.isArray(f.fact_roles) ? [...f.fact_roles] : [],
            related_dir_ids: Array.isArray(f.related_dir_ids)
              ? [...f.related_dir_ids]
              : [],
            corrects_fact_ids: Array.isArray(f.corrects_fact_ids)
              ? [...f.corrects_fact_ids]
              : [],
            statement: String(f.statement ?? "").slice(0, STATEMENT_SLICE),
          })),
        }
      : { present: false },
  };
}

/**
 * Offline size audit for a serialized PFA USER object.
 * Character/byte metrics only — not Provider tokens.
 */
export function measurePfaUserPayloadSizes(
  userObject: Record<string, unknown>,
): PfaUserPayloadSizeReport {
  const text = JSON.stringify(userObject);
  const top_level_chars: Record<string, number> = {};
  const top_level_bytes: Record<string, number> = {};
  for (const [k, v] of Object.entries(userObject)) {
    const s = JSON.stringify(v);
    top_level_chars[k] = s.length;
    top_level_bytes[k] = utf8Bytes(s);
  }
  const profile =
    userObject.personal_profile &&
    typeof userObject.personal_profile === "object"
      ? (userObject.personal_profile as Record<string, unknown>)
      : {};
  const personal_profile_layer_chars: Record<string, number> = {};
  for (const key of [
    "structured",
    "semantic_interpretation",
    "allowed_term_manifest",
    "ziwei_closed_set",
    "data_availability",
    "field_coverage",
  ]) {
    if (key in profile) {
      personal_profile_layer_chars[key] = JSON.stringify(profile[key]).length;
    }
  }

  const turn =
    userObject.turn && typeof userObject.turn === "object"
      ? (userObject.turn as Record<string, unknown>)
      : {};
  const goal = typeof turn.formal_decision_goal === "string"
    ? turn.formal_decision_goal
    : "";
  const question = turn.current_question;
  const utterance = typeof turn.user_utterance === "string"
    ? turn.user_utterance
    : "";
  let exact_duplicate_dilemma_bytes = 0;
  if (
    question &&
    typeof question === "object" &&
    (question as PfaUserFieldRef).ref === "turn.formal_decision_goal"
  ) {
    exact_duplicate_dilemma_bytes += utf8Bytes(goal);
  } else if (typeof question === "string" && question === goal && goal) {
    exact_duplicate_dilemma_bytes += utf8Bytes(goal);
  }
  if (utterance && goal && utterance === goal) {
    // Still serialized twice by contract (goal vs utterance roles).
    exact_duplicate_dilemma_bytes += 0;
  }

  const bg = turn.reality_background_readonly as
    | PfaRealityBackgroundReadonly
    | undefined;
  let shared_statement_body_savings_bytes = 0;
  if (bg && bg.present === true) {
    // Legacy would serialize each statement inline; compact keeps one body + N refs.
    const refRows = bg.reality_fact_summaries.filter(
      (row) => typeof row.statement === "object" && row.statement.ref,
    );
    const accounted = new Set<string>();
    let bodyBytes = 0;
    let refBytes = 0;
    for (const row of refRows) {
      const ref = (row.statement as PfaUserFieldRef).ref;
      const owner = ref.split(".").pop() ?? "";
      refBytes += utf8Bytes(JSON.stringify(row.statement));
      if (!accounted.has(owner)) {
        accounted.add(owner);
        bodyBytes += utf8Bytes(bg.statement_bodies[owner] ?? "");
      }
    }
    const legacyInlineBytes = refRows.length * (bodyBytes / Math.max(accounted.size, 1));
    shared_statement_body_savings_bytes = Math.max(
      0,
      Math.round(legacyInlineBytes - bodyBytes - refBytes),
    );
  }

  return {
    total_chars: text.length,
    total_bytes: utf8Bytes(text),
    top_level_chars,
    top_level_bytes,
    personal_profile_layer_chars,
    exact_duplicate_dilemma_bytes,
    shared_statement_body_savings_bytes,
  };
}
