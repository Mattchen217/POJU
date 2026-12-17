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
 * Sharing is applied only when JSON net savings for that group are strictly > 0.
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
   * **original full** statement text is shared and sharing has positive net
   * JSON savings.
   */
  statement: string | PfaUserFieldRef;
};

export type PfaRealityBackgroundReadonly =
  | {
      present: false;
    }
  | {
      present: true;
      /** Total RealityFact count in DC (same as summaries length — no silent drop). */
      reality_fact_count: number;
      /** Always equals reality_fact_count for PFA (no omit path). */
      reality_fact_included_count: number;
      reality_fact_omitted_count: 0;
      constraint_count: number;
      /**
       * Shared **model-input slices** keyed by first owning fact_id.
       * Only groups with positive JSON net savings are present.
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
 * Net UTF-8 JSON savings of sharing one group into `plannedBodies`.
 * Includes body key/value serialization (escape + property commas) and all refs.
 * Positive ⇒ sharing shrinks payload; ≤0 ⇒ keep inline.
 */
export function measureStatementShareGroupNetSavings(input: {
  ownerFactId: string;
  modelSlice: string;
  factCount: number;
  plannedBodies: Record<string, string>;
}): number {
  const { ownerFactId, modelSlice, factCount, plannedBodies } = input;
  if (factCount < 2) return 0;
  const legacyBytes = factCount * utf8Bytes(JSON.stringify(modelSlice));
  const beforeBodies = utf8Bytes(JSON.stringify(plannedBodies));
  const afterBodies = utf8Bytes(
    JSON.stringify({ ...plannedBodies, [ownerFactId]: modelSlice }),
  );
  const bodiesDelta = afterBodies - beforeBodies;
  const refBytes =
    factCount * utf8Bytes(JSON.stringify(statementBodyRef(ownerFactId)));
  return legacyBytes - (refBytes + bodiesDelta);
}

/**
 * Build turn object for PFA USER.
 * - formal_decision_goal / user_utterance: always full strings (role authorities).
 * - current_question: full string, or ref when exact duplicate of goal.
 * - reality facts: **all** DC facts (no silent 12-cap); share bodies only when
 *   original full text matches AND JSON net savings > 0.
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
  // No silent truncation — DC has no verified hard cap of 12 RealityFacts.
  const facts = Array.isArray(dc.reality_facts) ? [...dc.reality_facts] : [];

  type Group = {
    full: string;
    owner: string;
    slice: string;
    count: number;
    firstIndex: number;
  };
  const groupsByFull = new Map<string, Group>();
  facts.forEach((f, index) => {
    const full = String(f.statement ?? "");
    if (!full) return;
    const existing = groupsByFull.get(full);
    if (existing) {
      existing.count += 1;
    } else {
      groupsByFull.set(full, {
        full,
        owner: f.fact_id,
        slice: modelInputSlice(full),
        count: 1,
        firstIndex: index,
      });
    }
  });

  // Decide sharing per group only when net JSON savings > 0 (order by first appearance).
  const plannedBodies: Record<string, string> = {};
  const sharedOwnerByFull = new Map<string, string>();
  const candidates = [...groupsByFull.values()]
    .filter((g) => g.count >= 2)
    .sort((a, b) => a.firstIndex - b.firstIndex);
  for (const g of candidates) {
    const net = measureStatementShareGroupNetSavings({
      ownerFactId: g.owner,
      modelSlice: g.slice,
      factCount: g.count,
      plannedBodies,
    });
    if (net > 0) {
      plannedBodies[g.owner] = g.slice;
      sharedOwnerByFull.set(g.full, g.owner);
    }
  }

  const reality_fact_summaries: PfaRealityFactSummary[] = facts.map((f) => {
    const full = String(f.statement ?? "");
    const slice = modelInputSlice(full);
    const shareOwner = full ? sharedOwnerByFull.get(full) : undefined;
    const statement: string | PfaUserFieldRef = shareOwner
      ? statementBodyRef(shareOwner)
      : slice;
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
    reality_fact_count: facts.length,
    reality_fact_included_count: facts.length,
    reality_fact_omitted_count: 0,
    constraint_count: Array.isArray(dc.constraints) ? dc.constraints.length : 0,
    statement_bodies: plannedBodies,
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
   * Net UTF-8 savings vs inlining that duplicate: inline JSON minus `{ ref }` JSON.
   */
  dilemma_duplicate_net_savings_bytes: number;
  /**
   * @deprecated Prefer dilemma_duplicate_text_bytes / dilemma_duplicate_net_savings_bytes.
   */
  exact_duplicate_dilemma_bytes: number;
  /**
   * Net UTF-8 savings from statement sharing vs fully-inlined model slices,
   * measured on the real `reality_background_readonly` JSON object (includes
   * statement_bodies keys, escapes, and all refs). Not Provider tokens.
   */
  shared_statement_body_savings_bytes: number;
  /** Per owner fact_id net savings; omitted or ≤0 groups are absent. */
  shared_statement_body_group_savings_bytes: Record<string, number>;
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

function inlineStatementFromSummary(
  row: PfaRealityFactSummary,
  bodies: Record<string, string>,
): string {
  if (typeof row.statement === "string") return row.statement;
  const ref = row.statement.ref;
  if (!ref.startsWith(STATEMENT_BODIES_REF_PREFIX)) return "";
  const owner = ref.slice(STATEMENT_BODIES_REF_PREFIX.length);
  return bodies[owner] ?? "";
}

/**
 * Rebuild reality_background_readonly with all statements inlined and no
 * statement_bodies — used for exact JSON byte comparison.
 */
export function buildInlinedRealityBackgroundForSizeCompare(
  bg: Extract<PfaRealityBackgroundReadonly, { present: true }>,
): Record<string, unknown> {
  return {
    present: true,
    reality_fact_count: bg.reality_fact_count,
    reality_fact_included_count: bg.reality_fact_included_count,
    reality_fact_omitted_count: bg.reality_fact_omitted_count,
    constraint_count: bg.constraint_count,
    reality_fact_summaries: bg.reality_fact_summaries.map((row) => ({
      fact_id: row.fact_id,
      status: row.status,
      verification_level: row.verification_level,
      source_stage: row.source_stage,
      source_turn_id: row.source_turn_id,
      user_confirmed: row.user_confirmed,
      fact_roles: row.fact_roles,
      related_dir_ids: row.related_dir_ids,
      corrects_fact_ids: row.corrects_fact_ids,
      statement: inlineStatementFromSummary(row, bg.statement_bodies),
    })),
  };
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
          reality_fact_included_count: facts.length,
          reality_fact_omitted_count: 0,
          constraint_count: Array.isArray(dc.constraints)
            ? dc.constraints.length
            : 0,
          reality_fact_summaries: facts.map((f) => ({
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
    dilemma_duplicate_text_bytes = utf8Bytes(goal);
    dilemma_duplicate_net_savings_bytes = 0;
  }

  const bg = turn.reality_background_readonly as
    | PfaRealityBackgroundReadonly
    | undefined;
  let shared_statement_body_savings_bytes = 0;
  const shared_statement_body_group_savings_bytes: Record<string, number> = {};
  if (bg && bg.present === true) {
    const compactJson = JSON.stringify(bg);
    const inlinedJson = JSON.stringify(
      buildInlinedRealityBackgroundForSizeCompare(bg),
    );
    // True object-level delta (may be 0 when no sharing or sharing skipped).
    // Do not clamp negatives — if compact somehow larger, report the truth.
    shared_statement_body_savings_bytes =
      utf8Bytes(inlinedJson) - utf8Bytes(compactJson);

    // Per-group: replay share decisions against empty→growing bodies.
    const ownerCounts = new Map<string, { slice: string; count: number }>();
    for (const row of bg.reality_fact_summaries) {
      if (typeof row.statement !== "object" || !row.statement.ref) continue;
      const ref = row.statement.ref;
      if (!ref.startsWith(STATEMENT_BODIES_REF_PREFIX)) continue;
      const owner = ref.slice(STATEMENT_BODIES_REF_PREFIX.length);
      const slice = bg.statement_bodies[owner] ?? "";
      const cur = ownerCounts.get(owner);
      if (cur) cur.count += 1;
      else ownerCounts.set(owner, { slice, count: 1 });
    }
    const planned: Record<string, string> = {};
    for (const [owner, meta] of ownerCounts) {
      const net = measureStatementShareGroupNetSavings({
        ownerFactId: owner,
        modelSlice: meta.slice,
        factCount: meta.count,
        plannedBodies: planned,
      });
      planned[owner] = meta.slice;
      shared_statement_body_group_savings_bytes[owner] = net;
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
    shared_statement_body_group_savings_bytes,
  };
}
