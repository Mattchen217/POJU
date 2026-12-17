/**
 * PFA USER turn projection helpers — dilemma roles, reality-fact summaries,
 * and offline size diagnostics. No chart calculation; no Primary payload.
 */

import type { RealityFact } from "@/lib/poju/decision-context/types";
import type { POJUSessionState } from "@/lib/poju/types";

/** Stable pointer into the same PFA USER JSON (documented in PFA developer prompt). */
export type PfaUserFieldRef = { ref: string };

/**
 * Existing PFA contract: model-facing statement text is capped at 160 chars.
 * Dedup sharing is keyed on the **original full** RealityFact.statement, never
 * on this slice alone — identical prefixes with different tails must not share.
 */
export const PFA_REALITY_STATEMENT_MODEL_SLICE = 160;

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
  /**
   * Model-input statement slice (≤160), or ref into statement_bodies when the
   * **original full** statement text is shared with another fact_id.
   */
  statement: string | PfaUserFieldRef;
};

export type PfaRealityBackgroundReadonly =
  | {
      present: false;
    }
  | {
      present: true;
      reality_fact_count: number;
      constraint_count: number;
      /**
       * Shared **model-input slices** keyed by first owning fact_id.
       * Only populated when ≥2 facts share the same original full statement.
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

const STATEMENT_BODIES_REF_PREFIX =
  "turn.reality_background_readonly.statement_bodies.";

function utf8Bytes(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

function modelInputSlice(original: string): string {
  return original.slice(0, PFA_REALITY_STATEMENT_MODEL_SLICE);
}

function statementBodyRef(ownerFactId: string): PfaUserFieldRef {
  return { ref: `${STATEMENT_BODIES_REF_PREFIX}${ownerFactId}` };
}

/**
 * Build turn object for PFA USER.
 * - formal_decision_goal / user_utterance: always full strings (role authorities).
 * - current_question: full string, or ref when exact duplicate of goal.
 * - reality facts: preserve every fact_id + status/source; share model-input
 *   bodies only when original full statements are identical.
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
  const facts = Array.isArray(dc.reality_facts)
    ? dc.reality_facts.slice(0, 12)
    : [];

  // Pass 1: group by **original full** statement (not the 160-char model slice).
  const fullToOwner = new Map<string, string>();
  const fullCounts = new Map<string, number>();
  for (const f of facts) {
    const full = String(f.statement ?? "");
    if (!full) continue;
    fullCounts.set(full, (fullCounts.get(full) ?? 0) + 1);
    if (!fullToOwner.has(full)) fullToOwner.set(full, f.fact_id);
  }

  // Pass 2: only shared full-text groups enter statement_bodies (store model slice).
  const statement_bodies: Record<string, string> = {};
  for (const [full, count] of fullCounts) {
    if (count < 2) continue;
    const owner = fullToOwner.get(full);
    if (owner) statement_bodies[owner] = modelInputSlice(full);
  }

  const reality_fact_summaries: PfaRealityFactSummary[] = facts.map((f) => {
    const full = String(f.statement ?? "");
    const slice = modelInputSlice(full);
    let statement: string | PfaUserFieldRef = slice;
    if (full.length > 0 && (fullCounts.get(full) ?? 0) >= 2) {
      const owner = fullToOwner.get(full)!;
      statement = statementBodyRef(owner);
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
  /** JSON.stringify character length of the whole USER object. */
  total_chars: number;
  /** UTF-8 byte length of the whole USER JSON. Not Provider tokens. */
  total_bytes: number;
  top_level_chars: Record<string, number>;
  top_level_bytes: Record<string, number>;
  personal_profile_layer_chars: Record<string, number>;
  /**
   * UTF-8 bytes of dilemma text that would have been re-serialized as
   * current_question when it exact-matches formal_decision_goal (gross).
   */
  dilemma_duplicate_text_bytes: number;
  /**
   * Net UTF-8 savings vs inlining that duplicate: duplicate_text_bytes minus
   * the JSON serialization cost of the `{ ref }` object.
   */
  dilemma_duplicate_net_savings_bytes: number;
  /**
   * @deprecated Prefer dilemma_duplicate_text_bytes / dilemma_duplicate_net_savings_bytes.
   * Kept as alias of gross duplicate text bytes for older callers.
   */
  exact_duplicate_dilemma_bytes: number;
  /**
   * Net UTF-8 savings from statement_bodies sharing, summed per identical-full-text
   * group (legacy N×slice JSON vs 1×body + N×ref JSON). Not Provider tokens.
   */
  shared_statement_body_savings_bytes: number;
};

/**
 * Resolve a same-object `{ ref }` against a PFA USER object.
 * Paths are dotted from the USER root (e.g. `turn.formal_decision_goal`).
 * Statement body refs keep the fact_id suffix intact (may contain `.`).
 */
export function resolvePfaUserFieldRef(
  userObject: Record<string, unknown>,
  ref: string,
): string | null {
  if (ref.startsWith(STATEMENT_BODIES_REF_PREFIX)) {
    const factId = ref.slice(STATEMENT_BODIES_REF_PREFIX.length);
    if (!factId) return null;
    const turn = userObject.turn;
    if (!turn || typeof turn !== "object") return null;
    const bg = (turn as Record<string, unknown>).reality_background_readonly;
    if (!bg || typeof bg !== "object") return null;
    const bodies = (bg as Record<string, unknown>).statement_bodies;
    if (!bodies || typeof bodies !== "object") return null;
    const value = (bodies as Record<string, unknown>)[factId];
    return typeof value === "string" ? value : null;
  }

  const parts = ref.split(".").filter(Boolean);
  let cur: unknown = userObject;
  for (const part of parts) {
    if (!cur || typeof cur !== "object") return null;
    cur = (cur as Record<string, unknown>)[part];
  }
  return typeof cur === "string" ? cur : null;
}

/**
 * Collect every `{ ref }` string embedded in a PFA USER object (turn + facts).
 */
export function collectPfaUserRefs(
  userObject: Record<string, unknown>,
): string[] {
  const refs: string[] = [];
  const turn =
    userObject.turn && typeof userObject.turn === "object"
      ? (userObject.turn as Record<string, unknown>)
      : null;
  if (!turn) return refs;
  const q = turn.current_question;
  if (q && typeof q === "object" && typeof (q as PfaUserFieldRef).ref === "string") {
    refs.push((q as PfaUserFieldRef).ref);
  }
  const bg = turn.reality_background_readonly as
    | PfaRealityBackgroundReadonly
    | undefined;
  if (bg && bg.present === true) {
    for (const row of bg.reality_fact_summaries) {
      if (typeof row.statement === "object" && row.statement.ref) {
        refs.push(row.statement.ref);
      }
    }
  }
  return refs;
}

/**
 * Legacy turn shape used only for offline before/after size comparison:
 * three full dilemma copies + per-fact inline model slices (no statement_bodies).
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
            statement: modelInputSlice(String(f.statement ?? "")),
          })),
        }
      : { present: false },
  };
}

/**
 * Offline size audit for a serialized PFA USER object.
 * Character/UTF-8 byte metrics only — never Provider tokens.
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
  const goal =
    typeof turn.formal_decision_goal === "string"
      ? turn.formal_decision_goal
      : "";
  const question = turn.current_question;

  let dilemma_duplicate_text_bytes = 0;
  let dilemma_duplicate_net_savings_bytes = 0;
  if (
    question &&
    typeof question === "object" &&
    (question as PfaUserFieldRef).ref === "turn.formal_decision_goal"
  ) {
    const refJson = JSON.stringify(question);
    const inlineJson = JSON.stringify(goal);
    dilemma_duplicate_text_bytes = utf8Bytes(goal);
    dilemma_duplicate_net_savings_bytes = Math.max(
      0,
      utf8Bytes(inlineJson) - utf8Bytes(refJson),
    );
  } else if (typeof question === "string" && question === goal && goal) {
    // Compact path always uses ref when equal; this branch is legacy-shaped input.
    dilemma_duplicate_text_bytes = utf8Bytes(goal);
    dilemma_duplicate_net_savings_bytes = 0;
  }

  const bg = turn.reality_background_readonly as
    | PfaRealityBackgroundReadonly
    | undefined;
  let shared_statement_body_savings_bytes = 0;
  if (bg && bg.present === true) {
    const groups = new Map<
      string,
      { body: string; refJsonBytes: number; count: number }
    >();
    for (const row of bg.reality_fact_summaries) {
      if (typeof row.statement !== "object" || !row.statement.ref) continue;
      const ref = row.statement.ref;
      if (!ref.startsWith(STATEMENT_BODIES_REF_PREFIX)) continue;
      const owner = ref.slice(STATEMENT_BODIES_REF_PREFIX.length);
      const body = bg.statement_bodies[owner] ?? "";
      const existing = groups.get(owner);
      const refJsonBytes = utf8Bytes(JSON.stringify(row.statement));
      if (existing) {
        existing.count += 1;
        existing.refJsonBytes += refJsonBytes;
      } else {
        groups.set(owner, {
          body,
          refJsonBytes,
          count: 1,
        });
      }
    }
    for (const g of groups.values()) {
      const legacyInlineBytes = g.count * utf8Bytes(JSON.stringify(g.body));
      const compactBytes =
        utf8Bytes(JSON.stringify(g.body)) + g.refJsonBytes;
      shared_statement_body_savings_bytes += Math.max(
        0,
        legacyInlineBytes - compactBytes,
      );
    }
  }

  return {
    total_chars: text.length,
    total_bytes: utf8Bytes(text),
    top_level_chars,
    top_level_bytes,
    personal_profile_layer_chars,
    dilemma_duplicate_text_bytes,
    dilemma_duplicate_net_savings_bytes,
    exact_duplicate_dilemma_bytes: dilemma_duplicate_text_bytes,
    shared_statement_body_savings_bytes,
  };
}
