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
 * Dedup sharing is keyed on the **original full** RealityFact.statement.
 * A group is shared only when applying it strictly shrinks the full
 * `reality_background_readonly` UTF-8 JSON (including outer `statement_bodies`
 * property cost). Empty `statement_bodies` is omitted entirely.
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
   * original full statement is shared with positive full-object JSON savings.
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
       * Present only when ≥1 group was shared with positive full-object savings.
       * Omitted entirely when empty — never serialized as `{}`.
       */
      statement_bodies?: Record<string, string>;
      reality_fact_summaries: PfaRealityFactSummary[];
    };

export type PfaTurnProjection = {
  source_turn_id: string | null;
  attempt_id: string;
  formal_decision_goal: string;
  intake_stage: string | null;
  current_question: string | PfaUserFieldRef;
  /** Full utterance, or ref to formal_decision_goal when exact + net-positive. */
  user_utterance: string | PfaUserFieldRef;
  reality_background_readonly: PfaRealityBackgroundReadonly;
};

/** Canonical dilemma body path inside the same PFA USER JSON. */
export const PFA_FORMAL_DECISION_GOAL_REF = "turn.formal_decision_goal";

const STATEMENT_BODIES_REF_PREFIX =
  "turn.reality_background_readonly.statement_bodies.";

function utf8Bytes(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

function formalDecisionGoalRef(): PfaUserFieldRef {
  return { ref: PFA_FORMAL_DECISION_GOAL_REF };
}

/**
 * UTF-8 JSON byte savings of replacing `plain` with
 * `{ "ref": "turn.formal_decision_goal" }`. May be negative for short strings.
 */
export function measureDilemmaFieldRefNetSavings(plain: string): number {
  return (
    utf8Bytes(JSON.stringify(plain)) -
    utf8Bytes(JSON.stringify(formalDecisionGoalRef()))
  );
}

/**
 * Exact-text dilemma dedupe: keep role field, share body only when identical to
 * canonical goal AND ref JSON is strictly smaller than the plain string JSON.
 */
export function maybeRefFormalDecisionGoal(
  plain: string,
  goal: string,
): string | PfaUserFieldRef {
  if (!plain || !goal || plain !== goal) return plain;
  if (measureDilemmaFieldRefNetSavings(plain) > 0) {
    return formalDecisionGoalRef();
  }
  return plain;
}

function isFormalDecisionGoalRef(value: unknown): value is PfaUserFieldRef {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    (value as PfaUserFieldRef).ref === PFA_FORMAL_DECISION_GOAL_REF
  );
}

function dilemmaFieldPlainValue(
  field: unknown,
  goal: string,
): string {
  if (typeof field === "string") return field;
  if (isFormalDecisionGoalRef(field)) return goal;
  return "";
}

function modelInputSlice(original: string): string {
  return original.slice(0, PFA_REALITY_STATEMENT_MODEL_SLICE);
}

function statementBodyRef(ownerFactId: string): PfaUserFieldRef {
  return { ref: `${STATEMENT_BODIES_REF_PREFIX}${ownerFactId}` };
}

function metaFromFact(f: RealityFact): Omit<PfaRealityFactSummary, "statement"> {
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
  };
}

/**
 * Serialize a present reality_background for byte comparison.
 * Omits `statement_bodies` when absent or empty.
 */
export function serializePfaRealityBackgroundReadonly(
  bg: Extract<PfaRealityBackgroundReadonly, { present: true }>,
): string {
  const out: Record<string, unknown> = {
    present: true,
    reality_fact_count: bg.reality_fact_count,
    reality_fact_included_count: bg.reality_fact_included_count,
    reality_fact_omitted_count: bg.reality_fact_omitted_count,
    constraint_count: bg.constraint_count,
    reality_fact_summaries: bg.reality_fact_summaries,
  };
  if (bg.statement_bodies && Object.keys(bg.statement_bodies).length > 0) {
    out.statement_bodies = bg.statement_bodies;
  }
  return JSON.stringify(out);
}

function buildSummaries(
  facts: RealityFact[],
  sharedOwnerByFull: Map<string, string>,
): PfaRealityFactSummary[] {
  return facts.map((f) => {
    const full = String(f.statement ?? "");
    const slice = modelInputSlice(full);
    const shareOwner = full ? sharedOwnerByFull.get(full) : undefined;
    return {
      ...metaFromFact(f),
      statement: shareOwner ? statementBodyRef(shareOwner) : slice,
    };
  });
}

function buildPresentBackground(input: {
  facts: RealityFact[];
  constraint_count: number;
  sharedOwnerByFull: Map<string, string>;
  plannedBodies: Record<string, string>;
}): Extract<PfaRealityBackgroundReadonly, { present: true }> {
  const bodies =
    Object.keys(input.plannedBodies).length > 0
      ? { ...input.plannedBodies }
      : undefined;
  return {
    present: true,
    reality_fact_count: input.facts.length,
    reality_fact_included_count: input.facts.length,
    reality_fact_omitted_count: 0,
    constraint_count: input.constraint_count,
    ...(bodies ? { statement_bodies: bodies } : {}),
    reality_fact_summaries: buildSummaries(
      input.facts,
      input.sharedOwnerByFull,
    ),
  };
}

export type PfaStatementShareDecision = {
  background: Extract<PfaRealityBackgroundReadonly, { present: true }>;
  /** Incremental full-object UTF-8 savings per adopted owner fact_id. */
  group_savings_bytes: Record<string, number>;
  /** Sum of group_savings_bytes; equals inlined JSON − compact JSON. */
  total_savings_bytes: number;
};

/**
 * Decide which identical-full-text groups to share by comparing the complete
 * `reality_background_readonly` JSON after each candidate (stable first-seen order).
 */
export function decidePfaStatementSharing(input: {
  facts: RealityFact[];
  constraint_count: number;
}): PfaStatementShareDecision {
  const facts = input.facts;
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

  let sharedOwnerByFull = new Map<string, string>();
  let plannedBodies: Record<string, string> = {};
  let current = buildPresentBackground({
    facts,
    constraint_count: input.constraint_count,
    sharedOwnerByFull,
    plannedBodies,
  });
  let currentBytes = utf8Bytes(serializePfaRealityBackgroundReadonly(current));
  const group_savings_bytes: Record<string, number> = {};

  const candidates = [...groupsByFull.values()]
    .filter((g) => g.count >= 2)
    .sort((a, b) => a.firstIndex - b.firstIndex);

  for (const g of candidates) {
    const trialOwners = new Map(sharedOwnerByFull);
    trialOwners.set(g.full, g.owner);
    const trialBodies = { ...plannedBodies, [g.owner]: g.slice };
    const trial = buildPresentBackground({
      facts,
      constraint_count: input.constraint_count,
      sharedOwnerByFull: trialOwners,
      plannedBodies: trialBodies,
    });
    const trialBytes = utf8Bytes(serializePfaRealityBackgroundReadonly(trial));
    const delta = currentBytes - trialBytes;
    if (delta > 0) {
      sharedOwnerByFull = trialOwners;
      plannedBodies = trialBodies;
      current = trial;
      currentBytes = trialBytes;
      group_savings_bytes[g.owner] = delta;
    }
  }

  const total_savings_bytes = Object.values(group_savings_bytes).reduce(
    (a, b) => a + b,
    0,
  );

  return {
    background: current,
    group_savings_bytes,
    total_savings_bytes,
  };
}

/**
 * @deprecated Prefer decidePfaStatementSharing / full-object gating.
 * Kept for callers that only need a quick inner-map estimate — not used for
 * production share decisions.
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

  return {
    source_turn_id: input.source_turn_id,
    attempt_id: input.attempt_id,
    formal_decision_goal: goal,
    intake_stage: input.intake_stage,
    current_question: maybeRefFormalDecisionGoal(question, goal),
    user_utterance: maybeRefFormalDecisionGoal(utterance, goal),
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
  const facts = Array.isArray(dc.reality_facts) ? [...dc.reality_facts] : [];
  const decision = decidePfaStatementSharing({
    facts,
    constraint_count: Array.isArray(dc.constraints) ? dc.constraints.length : 0,
  });
  return decision.background;
}

export type PfaDilemmaFieldSavings = {
  /** Raw UTF-8 bytes of the duplicated plain text (goal body), 0 if not a goal dup. */
  text_bytes: number;
  /** Actual JSON UTF-8 savings vs keeping the plain string; 0 if not using ref. */
  net_savings_bytes: number;
  uses_ref: boolean;
};

export type PfaUserPayloadSizeReport = {
  total_chars: number;
  total_bytes: number;
  top_level_chars: Record<string, number>;
  top_level_bytes: Record<string, number>;
  personal_profile_layer_chars: Record<string, number>;
  dilemma_current_question: PfaDilemmaFieldSavings;
  dilemma_user_utterance: PfaDilemmaFieldSavings;
  /** Sum of per-field text_bytes for fields that match goal (ref or inline dup). */
  dilemma_duplicate_text_bytes: number;
  /** Sum of per-field net_savings_bytes (adopted refs only). */
  dilemma_duplicate_net_savings_bytes: number;
  /**
   * Full turn JSON with dilemma fields inlined − compact turn JSON (UTF-8).
   * Must equal dilemma_duplicate_net_savings_bytes.
   */
  dilemma_turn_net_savings_bytes: number;
  /** @deprecated Prefer dilemma_duplicate_text_bytes. */
  exact_duplicate_dilemma_bytes: number;
  /**
   * Full reality_background inlined JSON − compact JSON (UTF-8).
   * 0 when no statement_bodies (never negative from empty `{}`).
   */
  shared_statement_body_savings_bytes: number;
  /** Incremental full-object savings per adopted owner; sum === total. */
  shared_statement_body_group_savings_bytes: Record<string, number>;
};

function measureDilemmaFieldSavings(
  field: unknown,
  goal: string,
): PfaDilemmaFieldSavings {
  if (!goal) {
    return { text_bytes: 0, net_savings_bytes: 0, uses_ref: false };
  }
  if (isFormalDecisionGoalRef(field)) {
    const net = measureDilemmaFieldRefNetSavings(goal);
    return {
      text_bytes: utf8Bytes(goal),
      net_savings_bytes: net,
      uses_ref: true,
    };
  }
  if (typeof field === "string" && field === goal) {
    return {
      text_bytes: utf8Bytes(goal),
      net_savings_bytes: 0,
      uses_ref: false,
    };
  }
  return { text_bytes: 0, net_savings_bytes: 0, uses_ref: false };
}

/** Turn copy with dilemma refs expanded to plain goal strings (facts unchanged). */
export function buildInlinedDilemmaTurnForSizeCompare(
  turn: Record<string, unknown>,
): Record<string, unknown> {
  const goal =
    typeof turn.formal_decision_goal === "string"
      ? turn.formal_decision_goal
      : "";
  return {
    ...turn,
    current_question: dilemmaFieldPlainValue(turn.current_question, goal),
    user_utterance: dilemmaFieldPlainValue(turn.user_utterance, goal),
  };
}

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

export function collectPfaUserRefs(
  userObject: Record<string, unknown>,
): string[] {
  const refs: string[] = [];
  const turn =
    userObject.turn && typeof userObject.turn === "object"
      ? (userObject.turn as Record<string, unknown>)
      : null;
  if (!turn) return refs;
  for (const key of ["current_question", "user_utterance"] as const) {
    const field = turn[key];
    if (
      field &&
      typeof field === "object" &&
      typeof (field as PfaUserFieldRef).ref === "string"
    ) {
      refs.push((field as PfaUserFieldRef).ref);
    }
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
  bodies: Record<string, string> | undefined,
): string {
  if (typeof row.statement === "string") return row.statement;
  const ref = row.statement.ref;
  if (!ref.startsWith(STATEMENT_BODIES_REF_PREFIX)) return "";
  const owner = ref.slice(STATEMENT_BODIES_REF_PREFIX.length);
  return bodies?.[owner] ?? "";
}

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
            ...metaFromFact(f),
            statement: modelInputSlice(String(f.statement ?? "")),
          })),
        }
      : { present: false },
  };
}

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

  const dilemma_current_question = measureDilemmaFieldSavings(
    turn.current_question,
    goal,
  );
  const dilemma_user_utterance = measureDilemmaFieldSavings(
    turn.user_utterance,
    goal,
  );
  const dilemma_duplicate_text_bytes =
    dilemma_current_question.text_bytes + dilemma_user_utterance.text_bytes;
  const dilemma_duplicate_net_savings_bytes =
    dilemma_current_question.net_savings_bytes +
    dilemma_user_utterance.net_savings_bytes;
  const dilemma_turn_net_savings_bytes =
    utf8Bytes(JSON.stringify(buildInlinedDilemmaTurnForSizeCompare(turn))) -
    utf8Bytes(JSON.stringify(turn));

  const bg = turn.reality_background_readonly as
    | PfaRealityBackgroundReadonly
    | undefined;
  let shared_statement_body_savings_bytes = 0;
  let shared_statement_body_group_savings_bytes: Record<string, number> = {};
  if (bg && bg.present === true) {
    const hasBodies =
      Boolean(bg.statement_bodies) &&
      Object.keys(bg.statement_bodies!).length > 0;
    if (!hasBodies) {
      shared_statement_body_savings_bytes = 0;
      shared_statement_body_group_savings_bytes = {};
    } else {
      const compactJson = serializePfaRealityBackgroundReadonly(bg);
      const inlinedJson = JSON.stringify(
        buildInlinedRealityBackgroundForSizeCompare(bg),
      );
      shared_statement_body_savings_bytes =
        utf8Bytes(inlinedJson) - utf8Bytes(compactJson);
      shared_statement_body_group_savings_bytes =
        replayGroupSavingsFromBackground(bg);
    }
  }

  return {
    total_chars: text.length,
    total_bytes: utf8Bytes(text),
    top_level_chars,
    top_level_bytes,
    personal_profile_layer_chars,
    dilemma_current_question,
    dilemma_user_utterance,
    dilemma_duplicate_text_bytes,
    dilemma_duplicate_net_savings_bytes,
    dilemma_turn_net_savings_bytes,
    exact_duplicate_dilemma_bytes: dilemma_duplicate_text_bytes,
    shared_statement_body_savings_bytes,
    shared_statement_body_group_savings_bytes,
  };
}

/**
 * Replay incremental full-object savings for groups already adopted in `bg`.
 * Applies owners in first-ref appearance order by membership (which rows ref
 * that owner in the final compact), not by statement text equality — avoids
 * prefix-collision false groups.
 */
export function replayGroupSavingsFromBackground(
  bg: Extract<PfaRealityBackgroundReadonly, { present: true }>,
): Record<string, number> {
  const bodies = bg.statement_bodies ?? {};
  if (Object.keys(bodies).length === 0) return {};

  const ownersInOrder: string[] = [];
  const seen = new Set<string>();
  const membersByOwner = new Map<string, Set<string>>();
  for (const row of bg.reality_fact_summaries) {
    if (typeof row.statement !== "object" || !row.statement.ref) continue;
    const ref = row.statement.ref;
    if (!ref.startsWith(STATEMENT_BODIES_REF_PREFIX)) continue;
    const owner = ref.slice(STATEMENT_BODIES_REF_PREFIX.length);
    if (!(owner in bodies)) continue;
    if (!seen.has(owner)) {
      seen.add(owner);
      ownersInOrder.push(owner);
      membersByOwner.set(owner, new Set());
    }
    membersByOwner.get(owner)!.add(row.fact_id);
  }

  // Start from fully inlined (no statement_bodies).
  let current: Extract<PfaRealityBackgroundReadonly, { present: true }> = {
    present: true,
    reality_fact_count: bg.reality_fact_count,
    reality_fact_included_count: bg.reality_fact_included_count,
    reality_fact_omitted_count: 0,
    constraint_count: bg.constraint_count,
    reality_fact_summaries: bg.reality_fact_summaries.map((row) => ({
      ...row,
      statement: inlineStatementFromSummary(row, bodies),
    })),
  };
  let currentBytes = utf8Bytes(serializePfaRealityBackgroundReadonly(current));
  const plannedBodies: Record<string, string> = {};
  const out: Record<string, number> = {};

  for (const owner of ownersInOrder) {
    plannedBodies[owner] = bodies[owner]!;
    const members = membersByOwner.get(owner) ?? new Set();
    const trialSummaries = current.reality_fact_summaries.map((row) => {
      if (members.has(row.fact_id)) {
        return { ...row, statement: statementBodyRef(owner) };
      }
      return row;
    });
    // Also convert any previously inlined rows that should already be refs from
    // earlier owners — trialSummaries already carries prior refs from `current`.
    const trial: Extract<PfaRealityBackgroundReadonly, { present: true }> = {
      present: true,
      reality_fact_count: bg.reality_fact_count,
      reality_fact_included_count: bg.reality_fact_included_count,
      reality_fact_omitted_count: 0,
      constraint_count: bg.constraint_count,
      statement_bodies: { ...plannedBodies },
      reality_fact_summaries: trialSummaries,
    };
    const trialBytes = utf8Bytes(serializePfaRealityBackgroundReadonly(trial));
    out[owner] = currentBytes - trialBytes;
    current = trial;
    currentBytes = trialBytes;
  }
  return out;
}
