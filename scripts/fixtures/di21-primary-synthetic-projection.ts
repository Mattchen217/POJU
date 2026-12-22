/**
 * DI21 R2-B / R2-B-FU1 synthetic Primary USER capture helpers.
 * scripts/** only. Never import from production modules.
 *
 * Constructs compacted USER payloads through the real production constructors.
 * Does not call OpenRouter / Luna / PFA transport.
 */

import type { DecisionContext, DIR, RealityFact } from "../../lib/poju/decision-context/types";
import type { POJUSessionState } from "../../lib/poju/types";
import { testSessionState } from "./intake-r6-session";

export const DI21_SYNTH_NOW = "2026-12-11T10:00:00.000Z";
export const DI21_PIPELINE_STATEMENT_SLICE = 2000;
export const DI21_PFA_SENTINEL =
  "PFA_SENTINEL_R2B_FU1_MUST_NOT_ENTER_PRIMARY_BODY";
export const DI21_NEED_CONSTRAINTS = "need:dc:DIR-OPT-CONSTRAINTS";
export const DI21_STRUCTURAL_REJECT_NEED = "need:local:02a-profile-relevant";
export const DI21_CONSTRAINT_ROLE = "v1/dir/DIR-OPT-CONSTRAINTS/role/hard_constraint";

export type SyntheticAskMode =
  | "auto"
  | "ask"
  | "no_ask"
  | "must_ask_miss"
  | "structural_reject";

export type CapturedPrimaryRound = {
  label: string;
  coverage: "e2e_constructor" | "local_user_plus_synthetic_context";
  init_only: boolean;
  locale: string;
  statement_utf16: number;
  developerPrompt: string;
  user: Record<string, unknown>;
  messages: Array<{ role: string; content: string }>;
  constructor_captured: boolean;
  parse_ok: boolean | null;
  authorization_result: string | null;
  turn_result: string | null;
  call_count: number;
  active_context: string | null;
  primary_ok: boolean | null;
  constructor_error: string | null;
  authorized_question: string | null;
  selected_need_id: string | null;
  business: {
    fact_ids: string[];
    constraint_ids: string[];
    fact_sources: Array<{ fact_id: string; source_turn_id: string | null }>;
    investigation_selected_need_id: string | null;
    investigation_formal_question: string | null;
    last_sent_plan_id: string | null;
    response_text: string | null;
    suggested_replies: unknown;
    readiness_verdict: string | null;
    can_ask: boolean | null;
    report_coverage: unknown;
  } | null;
};

export function padToUtf16(length: number, seed: string): string {
  if (seed.length === 0) {
    throw new Error("empty_seed");
  }
  let out = "";
  while (out.length < length) out += seed;
  return out.slice(0, length);
}

export function memoryDcPersist(
  _previous: POJUSessionState,
  next: POJUSessionState,
  idempotency_key: string,
): Promise<{ session: POJUSessionState; committed: boolean }> {
  const keys = [...(next.decision_context_idempotency_keys ?? [])];
  if (idempotency_key && !keys.includes(idempotency_key)) {
    keys.push(idempotency_key);
  }
  return Promise.resolve({
    session: { ...next, decision_context_idempotency_keys: keys },
    committed: true,
  });
}

export function fakeLunaResult(content: unknown) {
  return {
    content: JSON.stringify(content),
    model: "offline-synthetic-stub",
    tokens_used: 0,
    finish_reason: "stop" as const,
    provider: null,
  };
}

function dir(input: {
  dir_id: string;
  need: string;
  roles: string[];
  state: DIR["current_state"];
}): DIR {
  return {
    dir_id: input.dir_id,
    need: input.need,
    why: input.need,
    required_fact_roles: input.roles,
    current_state: input.state,
    partial_satisfaction: false,
    agenda_item_ids: [],
    id_lifecycle: "active",
    may_affect_p5_ranking: true,
  };
}

function defaultDirs(): DIR[] {
  return [
    dir({
      dir_id: "DIR-OPT-ON-TABLE",
      need: "Options on the table",
      roles: ["option"],
      state: "unknown",
    }),
    dir({
      dir_id: "DIR-STATUS-QUO",
      need: "Status quo cost",
      roles: ["status_quo"],
      state: "known",
    }),
    dir({
      dir_id: "DIR-OPT-CONSTRAINTS",
      need: "Hard constraints",
      roles: ["hard_constraint"],
      state: "unknown",
    }),
    dir({
      dir_id: "DIR-DEF-QUESTION",
      need: "Decision question clarity",
      roles: ["decision_question"],
      state: "known",
    }),
  ];
}

function localeCopy(locale: string): {
  response: string;
  replies: Array<{ label: string; value: string }>;
  formal: string;
} {
  if (locale.startsWith("zh")) {
    return {
      response:
        "我先把不能突破的硬约束钉住，然后再比较剩下的真实选项。",
      replies: [
        { label: "时间", value: "硬限制是当前审查窗口" },
        { label: "资金", value: "我不能接受超过三个月没有收入" },
        { label: "家庭", value: "家庭照护责任是硬约束" },
      ],
      formal: "眼下有哪些硬性约束绝对不能突破？",
    };
  }
  return {
    response:
      "I will first pin the constraints that cannot move, then the remaining options can be compared.",
    replies: [
      { label: "Time", value: "The hard limit is the time window" },
      { label: "Money", value: "I cannot accept more than three months without income" },
      { label: "Family", value: "Family responsibility is a hard constraint" },
    ],
    formal: "Which hard constraints cannot move right now?",
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function turnControlOf(user: Record<string, unknown>): {
  can_ask: boolean;
  must_ask: boolean;
} {
  const tc = user.turn_control;
  if (!isPlainObject(tc)) return { can_ask: true, must_ask: false };
  return {
    can_ask: tc.can_ask !== false,
    must_ask: tc.must_ask === true,
  };
}

function dedicatedActive(user: Record<string, unknown>): boolean {
  return (
    (user.pending_control_context != null &&
      typeof user.pending_control_context === "object") ||
    (user.pending_answer_context != null &&
      typeof user.pending_answer_context === "object") ||
    (user.conflict_clarification_context != null &&
      typeof user.conflict_clarification_context === "object")
  );
}

function pickEligibleNeedId(user: Record<string, unknown>): string | null {
  const block = user.report_information_needs;
  if (!isPlainObject(block) || !Array.isArray(block.needs)) return null;
  const preferred = block.needs.find(
    (row) =>
      isPlainObject(row) &&
      row.need_id === DI21_NEED_CONSTRAINTS &&
      row.formal_selection_eligible === true,
  );
  if (isPlainObject(preferred) && typeof preferred.need_id === "string") {
    return preferred.need_id;
  }
  for (const row of block.needs) {
    if (
      isPlainObject(row) &&
      row.formal_selection_eligible === true &&
      typeof row.need_id === "string"
    ) {
      return row.need_id;
    }
  }
  return null;
}

export function syntheticJointOutput(input: {
  initOnly: boolean;
  user?: Record<string, unknown>;
  statement?: string;
  locale?: string;
  askMode?: SyntheticAskMode;
  omitPlainCompatFields?: boolean;
  extractConstraint?: boolean;
}): Record<string, unknown> {
  const user = input.user ?? {};
  const locale = input.locale ?? "en";
  const copy = localeCopy(locale);
  const pendingControl = user.pending_control_context;
  const pendingAnswer = user.pending_answer_context;
  const conflict = user.conflict_clarification_context;
  const dedicated = dedicatedActive(user);

  const pendingControlObj = isPlainObject(pendingControl) ? pendingControl : null;
  const pendingAnswerObj = isPlainObject(pendingAnswer) ? pendingAnswer : null;
  const conflictObj = isPlainObject(conflict) ? conflict : null;
  const control = turnControlOf(user);
  const askMode = input.askMode ?? "auto";

  let selected_need_id: string | null = null;
  let formal_question: string | null = null;
  if (!dedicated && control.can_ask) {
    if (askMode === "must_ask_miss" || askMode === "no_ask") {
      selected_need_id = null;
      formal_question = null;
    } else if (askMode === "structural_reject") {
      selected_need_id = DI21_STRUCTURAL_REJECT_NEED;
      formal_question = copy.formal;
    } else if (askMode === "ask" || (askMode === "auto" && control.must_ask)) {
      selected_need_id = pickEligibleNeedId(user);
      formal_question = selected_need_id ? copy.formal : null;
    }
  }

  const statement = input.statement ?? "";
  const extracted =
    input.extractConstraint && statement.trim()
      ? [
          {
            text: statement.trim(),
            semantic_kind: "constraint",
            role_code_hint: DI21_CONSTRAINT_ROLE,
            role_hint: null,
            certainty: "explicit",
            source_quote: statement.trim(),
            constraint_category: "financial",
            rigidity: "hard",
          },
        ]
      : [];

  const understanding: Record<string, unknown> = {
    current_understanding_narrative:
      "Synthetic collecting narrative used only to satisfy local parse after USER capture.",
    understood_labels: [],
    need_to_understand: [
      {
        label: "constraints",
        priority: "P0",
        necessity: "required",
        why_it_matters: "blocks decision",
        related_dir_ids: ["DIR-OPT-CONSTRAINTS"],
      },
    ],
    problem_understanding_assessment: {
      statement: "role change decision",
      supporting_fact_ids: [],
      unresolved_ambiguities: [],
      sufficient_proposal: true,
    },
    desired_outcome_assessment: {
      statement: "sustainable next step",
      supporting_fact_ids: [],
      unresolved_ambiguities: [],
      sufficient_proposal: true,
    },
    report_coverage_assessment: {
      missing_required_sections: [],
      notes: "r2b",
    },
    current_intake_layer: "report_details",
  };
  if (input.omitPlainCompatFields) {
    delete understanding.problem_understanding_assessment;
    delete understanding.desired_outcome_assessment;
    delete understanding.report_coverage_assessment;
    delete understanding.current_intake_layer;
  }

  const assessment = selected_need_id
    ? [
        {
          need_id: selected_need_id,
          status: "relevant_now",
          rationale: "synthetic selected need remains material",
        },
      ]
    : [];

  return {
    answer_interpretation: input.initOnly
      ? null
      : {
          classification: "clear_answer",
          extracted_items: extracted,
          unresolved_aspects: [],
          explanation: "synthetic_r2b_offline",
          goal_change_target_quote: null,
        },
    understanding,
    report_need_assessment: assessment,
    investigation_path: {
      current_focus: "constraints",
      selected_need_id,
      formal_question,
      selection_reason: selected_need_id
        ? "synthetic_r2b_selected"
        : "synthetic_r2b_no_selection",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      next_focus_hints: [],
      topic_hypothesis: null,
    },
    question_preferences: [],
    response: {
      response_text: copy.response,
      suggested_replies: copy.replies,
    },
    pending_control_resolution:
      pendingControlObj &&
      pendingControlObj.requires_pending_control_resolution === true
        ? {
            control_id: pendingControlObj.item_id,
            control_kind: pendingControlObj.control_kind ?? pendingControlObj.kind,
            resolution: "uncertain",
            intent_certainty: "qualified",
            evidence_summary: "synthetic pending control",
          }
        : null,
    pending_answer_resolution:
      pendingAnswerObj &&
      pendingAnswerObj.requires_pending_answer_resolution === true
        ? {
            item_id: pendingAnswerObj.item_id,
            source_turn_id: pendingAnswerObj.source_turn_id,
            resolution: "unclear",
            role_code: null,
            evidence_summary: "synthetic pending answer",
          }
        : null,
    intake_protection_resolution: input.initOnly
      ? null
      : {
          kind: "valid_answer",
          evidence_summary: "r2b_valid",
        },
    conflict_clarification_resolution:
      conflictObj &&
      conflictObj.requires_conflict_clarification_resolution === true
        ? {
            conflict_id: conflictObj.conflict_id,
            resolution: "uncertain",
            selected_fact_id: null,
            intent_certainty: "ambiguous",
            evidence_summary: "synthetic conflict clarify",
          }
        : null,
  };
}

export function parseCapturedUser(content: string): Record<string, unknown> {
  return JSON.parse(content) as Record<string, unknown>;
}

export function firstTurnSession(input: {
  sessionId: string;
  statement: string;
  sourceTurnId: string;
  locale: string;
}): POJUSessionState {
  return testSessionState(input.sessionId, DI21_SYNTH_NOW, {
    original_question: input.statement,
    locked_output_locale: input.locale,
    has_profile: false,
    messages: [
      {
        role: "user",
        content: input.statement,
        timestamp: DI21_SYNTH_NOW,
        client_id: input.sourceTurnId,
      },
    ],
  });
}

function matchingLastSentFromBlueprint(
  session: POJUSessionState,
  lastQuestion: string,
): NonNullable<
  NonNullable<POJUSessionState["decision_understanding"]>["last_sent_question"]
> {
  const blueprint = session.decision_blueprint;
  const direction =
    blueprint?.directions.find((d) => d.dir_ids.includes("DIR-OPT-CONSTRAINTS")) ??
    blueprint?.directions[0];
  if (!direction) {
    throw new Error("missing_blueprint_direction_for_constraints");
  }
  const ddr_ids = (direction.ddr_ids ?? []).filter(
    (id) => typeof id === "string" && id.length > 0 && !id.startsWith("DDR_FOR_"),
  );
  if (ddr_ids.length === 0) {
    throw new Error("missing_real_ddr_ids_for_constraints");
  }
  return {
    question_text: lastQuestion,
    plan_id: `qp_${session.session_id}`,
    direction_id: direction.direction_id,
    dir_ids: ["DIR-OPT-CONSTRAINTS"],
    ddr_ids,
    fact_role_codes: [DI21_CONSTRAINT_ROLE],
    turn_id: "turn_last",
    conflict_clarification: null,
  };
}

export async function buildAnswerSession(input: {
  sessionId: string;
  locale: string;
  originalQuestion: string;
  lastQuestion: string;
  facts?: RealityFact[];
  constraints?: DecisionContext["constraints"];
  conflicts?: DecisionContext["conflicts"];
  history?: POJUSessionState["messages"];
  dirs?: DIR[];
}): Promise<POJUSessionState> {
  const { createInitialAgentState } = await import("../../lib/poju/agent-state");
  const { createDefaultControlPlane } = await import(
    "../../lib/poju/decision-context/control-plane"
  );
  const { ensureDecisionBlueprint } = await import(
    "../../lib/poju/decision-intake/blueprint"
  );
  const { buildUnderstandingState, refreshDecisionUnderstanding } = await import(
    "../../lib/poju/decision-intake/understanding-state"
  );

  const agent = createInitialAgentState({
    original_question: input.originalQuestion,
  });
  agent.current_phase = "collecting_context";
  const event =
    input.facts?.[0]?.statement ??
    padToUtf16(
      140,
      "Synthetic concrete event: the current role review already started and the written offer window is still open ",
    );
  const question = padToUtf16(
    140,
    "Synthetic decision question: should the current role be left before the written review window closes ",
  );
  const aicFact = padToUtf16(
    96,
    "synthetic authorized constraint fact still awaiting confirmation this quarter ",
  );
  const withBp = ensureDecisionBlueprint(
    testSessionState(input.sessionId, DI21_SYNTH_NOW, {
      original_question: input.originalQuestion,
      locked_output_locale: input.locale,
      has_profile: false,
      agent_v2: agent,
      control_plane: createDefaultControlPlane("collecting_context"),
      messages: input.history ?? [
        {
          role: "user",
          content: input.originalQuestion,
          timestamp: DI21_SYNTH_NOW,
          client_id: "u_open",
        },
        {
          role: "assistant",
          content: input.lastQuestion,
          timestamp: DI21_SYNTH_NOW,
          client_id: "a_ask",
        },
      ],
      decision_context: {
        context_id: `ctx_${input.sessionId}`,
        version: 1,
        status: "draft",
        content_hash: "h_r2b",
        created_at: DI21_SYNTH_NOW,
        updated_at: DI21_SYNTH_NOW,
        reality_facts: input.facts ?? [
          {
            fact_id: "fact_r2b_1",
            statement: event,
            status: "unverified",
            verification_level: "user_asserted",
            source_stage: "collecting",
            source_turn_id: "turn_r2b_a",
            user_confirmed: false,
            fact_roles: ["status_quo"],
            related_dir_ids: ["DIR-STATUS-QUO"],
          },
          {
            fact_id: "fact_r2b_constraint_share",
            statement: aicFact,
            status: "unverified",
            verification_level: "user_asserted",
            source_stage: "collecting",
            source_turn_id: "turn_r2b_share",
            user_confirmed: false,
            fact_roles: ["hard_constraint"],
            related_dir_ids: ["DIR-OPT-CONSTRAINTS"],
          },
        ],
        constraints: input.constraints ?? [
          {
            constraint_id: "c_r2b_share",
            statement: padToUtf16(
              96,
              "synthetic hard cash constraint that cannot be crossed this quarter ",
            ),
            category: "financial",
            status: "unverified",
            verification_level: "user_asserted",
            source_stage: "collecting",
            source_turn_id: "turn_c_share",
            rigidity: "hard",
            user_confirmed: false,
            related_dir_ids: ["DIR-OPT-CONSTRAINTS"],
          },
        ],
        hypotheses: [],
        conflicts: input.conflicts ?? [],
        dirs: input.dirs ?? defaultDirs(),
        definition: {
          concrete_event: event,
          stakes: "synthetic stakes",
          desired_outcome: "Find a sustainable next step",
          decision_question: question,
          goal_priorities: [],
          unacceptable_outcomes: [],
        },
      },
    }),
    { now: DI21_SYNTH_NOW },
  );
  const blueprint = withBp.session.decision_blueprint!;
  const understanding = buildUnderstandingState({
    session: withBp.session,
    blueprint,
    now: DI21_SYNTH_NOW,
  });
  const lastSent = matchingLastSentFromBlueprint(
    withBp.session,
    input.lastQuestion,
  );
  const plan = {
    plan_id: lastSent.plan_id,
    candidate_id: "cq_dir_DIR-OPT-CONSTRAINTS",
    direction_id: lastSent.direction_id,
    ddr_ids: lastSent.ddr_ids,
    dir_ids: lastSent.dir_ids,
    fact_role_codes: lastSent.fact_role_codes,
    missing_info: "constraints",
    decision_value: "decision_critical",
    ask_now_reason: "seed",
    expected_info: "constraints",
    depth: 1,
    budget_cost: 1,
    remaining_hard_budget: 14,
    gate_class: "P0" as const,
    scope_boundary: "test",
    rationale: "seed",
    question_text: input.lastQuestion,
    built_at: DI21_SYNTH_NOW,
    scoring_path: "test_seed",
    need_ids: [DI21_NEED_CONSTRAINTS],
  };
  return refreshDecisionUnderstanding(
    {
      ...withBp.session,
      adaptive_ask_plan: plan,
      decision_understanding: {
        ...understanding,
        current_intake_layer: "report_details",
        next_question_plan: plan,
        last_sent_question: lastSent,
        readiness: {
          ...understanding.readiness,
          can_ask: true,
          verdict: "continue",
        },
      },
    },
    { now: DI21_SYNTH_NOW },
  );
}

function activeContextLabel(user: Record<string, unknown>): string | null {
  if (user.pending_control_context != null) return "pending_control_context";
  if (user.pending_answer_context != null) return "pending_answer_context";
  if (user.conflict_clarification_context != null) {
    return "conflict_clarification_context";
  }
  return user.init_only === true ? "init_only" : "ordinary";
}

async function parseCapturedStub(input: {
  stub: unknown;
  session: POJUSessionState;
  initOnly: boolean;
}): Promise<boolean> {
  const { parsePrimaryQaModelOutput } = await import(
    "../../lib/poju/decision-intake/primary-qa-model"
  );
  const { computeMustAsk } = await import(
    "../../lib/poju/decision-intake/report-need-primary-contract"
  );
  const { REPORT_INFORMATION_NEEDS } = await import(
    "../../lib/poju/decision-intake/report-information-needs.v1"
  );
  const understanding = input.session.decision_understanding;
  if (!understanding) return false;
  const canAsk = understanding.readiness.can_ask !== false;
  const unresolved_conflict = Boolean(
    input.session.decision_context?.conflicts?.some(
      (c) => c.state === "open" || c.state === "unresolved_in_final",
    ),
  );
  const parsed = parsePrimaryQaModelOutput(input.stub, {
    legalCandidateIds: new Set<string>(),
    readinessCanAsk: canAsk,
    mustAsk: computeMustAsk({
      can_ask: canAsk,
      understanding,
      unresolved_conflict,
      blueprint: input.session.decision_blueprint,
      dc: input.session.decision_context,
    }),
    ssotNeedIds: new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id)),
    candidateNeedIds: new Map(),
    session: input.session,
    codeLayer: understanding.current_intake_layer ?? null,
    init_only: input.initOnly,
  });
  return parsed.ok;
}

function emptyCapture(
  input: {
    label: string;
    locale: string;
    statement: string;
    init_only: boolean;
  },
  error: string,
): CapturedPrimaryRound {
  return {
    label: input.label,
    coverage: "e2e_constructor",
    init_only: input.init_only,
    locale: input.locale,
    statement_utf16: input.statement.length,
    developerPrompt: "",
    user: {},
    messages: [],
    constructor_captured: false,
    parse_ok: false,
    authorization_result: null,
    turn_result: error,
    call_count: 0,
    active_context: null,
    primary_ok: false,
    constructor_error: error,
    authorized_question: null,
    selected_need_id: null,
    business: null,
  };
}

function businessFromTurn(turn: {
  session: POJUSessionState;
  authorized_question: string | null;
  model_response_text?: string;
  suggested_replies?: unknown;
}): CapturedPrimaryRound["business"] {
  const dc = turn.session.decision_context;
  const understanding = turn.session.decision_understanding;
  return {
    fact_ids: (dc?.reality_facts ?? []).map((f) => f.fact_id),
    constraint_ids: (dc?.constraints ?? []).map((c) => c.constraint_id),
    fact_sources: (dc?.reality_facts ?? []).map((f) => ({
      fact_id: f.fact_id,
      source_turn_id: f.source_turn_id ?? null,
    })),
    investigation_selected_need_id:
      understanding?.investigation_path?.selected_need_id ?? null,
    investigation_formal_question:
      understanding?.investigation_path?.formal_question ?? null,
    last_sent_plan_id: understanding?.last_sent_question?.plan_id ?? null,
    response_text: turn.model_response_text ?? null,
    suggested_replies: turn.suggested_replies ?? null,
    readiness_verdict: understanding?.readiness?.verdict ?? null,
    can_ask: understanding?.readiness?.can_ask ?? null,
    report_coverage: understanding?.report_coverage ?? null,
  };
}

export async function captureFirstTurn(input: {
  label: string;
  statement: string;
  locale: string;
  sessionId: string;
  sourceTurnId: string;
  askMode?: SyntheticAskMode;
}): Promise<CapturedPrimaryRound> {
  const { bootstrapFreshSessionMainLoop, __setM1rPersistForTests } = await import(
    "../../lib/poju/decision-intake/fresh-session-bootstrap"
  );
  const { getPersonalFeatureAnalysisBridge } = await import(
    "../../lib/poju/decision-intake/personal-feature-analysis-bridge"
  );
  if (getPersonalFeatureAnalysisBridge()) {
    throw new Error("pfa_bridge_must_not_be_installed");
  }

  let capturedUser = "";
  let capturedDeveloper = "";
  let capturedMessages: Array<{ role: string; content: string }> = [];
  let stub: unknown = null;
  let callCount = 0;
  let constructorError: string | null = null;
  let parseOk: boolean | null = null;
  let turnResult: string | null = null;
  let authorization: string | null = null;
  let authorizedQuestion: string | null = null;
  let parseSession: POJUSessionState | null = null;
  let business: CapturedPrimaryRound["business"] = null;
  __setM1rPersistForTests(memoryDcPersist);
  try {
    const session = firstTurnSession(input);
    if (session.decision_context) {
      throw new Error("first_turn_must_start_without_draft_dc");
    }
    const turn = await bootstrapFreshSessionMainLoop({
      session,
      statement: input.statement,
      source_turn_id: input.sourceTurnId,
      now: DI21_SYNTH_NOW,
      locale: input.locale,
      test_hooks: {
        dcCollectPersist: memoryDcPersist,
        primaryQaLunaCaller: async ({ messages }) => {
          callCount += 1;
          const typed = messages as Array<{ role: string; content: string }>;
          capturedMessages = typed.map((m) => ({ role: m.role, content: m.content }));
          capturedDeveloper =
            typed.find((m) => m.role === "system")?.content ?? "";
          capturedUser = typed.find((m) => m.role === "user")?.content ?? "";
          const user = capturedUser ? parseCapturedUser(capturedUser) : {};
          stub = syntheticJointOutput({
            initOnly: true,
            user,
            statement: input.statement,
            locale: input.locale,
            askMode: input.askMode ?? "auto",
          });
          return fakeLunaResult(stub);
        },
      },
    });
    parseSession = turn.session;
    business = businessFromTurn(turn);
    turnResult = turn.outcome;
    authorizedQuestion = turn.authorized_question;
    authorization = turn.authorized_question
      ? "authorized"
      : turn.outcome === "ask_authorization_rejected"
        ? `rejected:${turn.ask_error ?? "unknown"}`
        : turn.outcome === "ready_no_question"
          ? "legal_no_ask"
          : turn.ask_error ?? turn.outcome;
    if (!capturedUser) {
      constructorError =
        turn.bootstrap_error ?? turn.persist_error ?? "missing_captured_user";
    }
  } catch (err) {
    constructorError = err instanceof Error ? err.message : "first_turn_threw";
    parseOk = false;
  } finally {
    __setM1rPersistForTests(null);
  }

  if (parseOk !== false && stub && parseSession) {
    parseOk = await parseCapturedStub({
      stub,
      session: parseSession,
      initOnly: true,
    });
  } else if (parseOk == null) {
    parseOk = false;
  }

  const user = capturedUser ? parseCapturedUser(capturedUser) : {};
  return {
    label: input.label,
    coverage: "e2e_constructor",
    init_only: true,
    locale: input.locale,
    statement_utf16: input.statement.length,
    developerPrompt: capturedDeveloper,
    user,
    messages: capturedMessages,
    constructor_captured: Boolean(capturedUser) && !constructorError,
    parse_ok: parseOk,
    authorization_result: authorization,
    turn_result: turnResult,
    call_count: callCount,
    active_context: capturedUser ? activeContextLabel(user) : null,
    primary_ok: parseOk === true,
    constructor_error: constructorError,
    authorized_question: authorizedQuestion,
    selected_need_id:
      isPlainObject(user.investigation_path) &&
      typeof (user.investigation_path as { selected_need_id?: unknown })
        .selected_need_id === "string"
        ? ((user.investigation_path as { selected_need_id: string }).selected_need_id)
        : null,
    business,
  };
}

export async function captureOrdinaryAnswer(input: {
  label: string;
  session: POJUSessionState;
  statement: string;
  sourceTurnId: string;
  locale: string;
  askMode?: SyntheticAskMode;
  extractConstraint?: boolean;
  omitPlainCompatFields?: boolean;
}): Promise<CapturedPrimaryRound> {
  const { runAdaptiveQuestionTurn } = await import(
    "../../lib/poju/decision-intake/adaptive-turn"
  );
  const { getPersonalFeatureAnalysisBridge } = await import(
    "../../lib/poju/decision-intake/personal-feature-analysis-bridge"
  );
  if (getPersonalFeatureAnalysisBridge()) {
    throw new Error("pfa_bridge_must_not_be_installed");
  }

  let capturedUser = "";
  let capturedDeveloper = "";
  let capturedMessages: Array<{ role: string; content: string }> = [];
  let stub: unknown = null;
  let callCount = 0;
  let constructorError: string | null = null;
  let parseOk: boolean | null = null;
  let turnResult: string | null = null;
  let authorization: string | null = null;
  let authorizedQuestion: string | null = null;
  let business: CapturedPrimaryRound["business"] = null;
  try {
    const turn = await runAdaptiveQuestionTurn({
      session: input.session,
      statement: input.statement,
      source_turn_id: input.sourceTurnId,
      now: DI21_SYNTH_NOW,
      locale: input.locale,
      test_hooks: {
        dcCollectPersist: memoryDcPersist,
        pendingBindPersist: memoryDcPersist,
        intakeControlPersist: memoryDcPersist,
        conflictClarifyPersist: memoryDcPersist,
        primaryQaLunaCaller: async ({ messages }) => {
          callCount += 1;
          const typed = messages as Array<{ role: string; content: string }>;
          capturedMessages = typed.map((m) => ({ role: m.role, content: m.content }));
          capturedDeveloper =
            typed.find((m) => m.role === "system")?.content ?? "";
          capturedUser = typed.find((m) => m.role === "user")?.content ?? "";
          const user = capturedUser ? parseCapturedUser(capturedUser) : {};
          stub = syntheticJointOutput({
            initOnly: false,
            user,
            statement: input.statement,
            locale: input.locale,
            askMode: input.askMode ?? "auto",
            extractConstraint: input.extractConstraint,
            omitPlainCompatFields: input.omitPlainCompatFields,
          });
          return fakeLunaResult(stub);
        },
      },
    });
    turnResult = turn.outcome;
    authorizedQuestion = turn.authorized_question;
    business = businessFromTurn(turn);
    authorization = turn.authorized_question
      ? "authorized"
      : turn.outcome === "ask_authorization_rejected"
        ? `rejected:${turn.ask_error ?? "unknown"}`
        : turn.outcome === "ready_no_question"
          ? "legal_no_ask"
          : turn.ask_error ?? turn.outcome;
    if (!capturedUser) {
      constructorError = "missing_captured_user";
    }
    if (stub) {
      parseOk = await parseCapturedStub({
        stub,
        session: input.session,
        initOnly: false,
      });
    } else {
      parseOk = false;
    }
  } catch (err) {
    constructorError = err instanceof Error ? err.message : "answer_turn_threw";
    parseOk = false;
  }

  if (constructorError && !capturedUser) {
    return emptyCapture(
      {
        label: input.label,
        locale: input.locale,
        statement: input.statement,
        init_only: false,
      },
      constructorError,
    );
  }

  const user = capturedUser ? parseCapturedUser(capturedUser) : {};
  return {
    label: input.label,
    coverage: "e2e_constructor",
    init_only: false,
    locale: input.locale,
    statement_utf16: input.statement.length,
    developerPrompt: capturedDeveloper,
    user,
    messages: capturedMessages,
    constructor_captured: Boolean(capturedUser),
    parse_ok: parseOk,
    authorization_result: authorization,
    turn_result: turnResult,
    call_count: callCount,
    active_context: capturedUser ? activeContextLabel(user) : null,
    primary_ok: parseOk === true,
    constructor_error: constructorError,
    authorized_question: authorizedQuestion,
    selected_need_id: business?.investigation_selected_need_id ?? null,
    business,
  };
}

export function overlayDedicatedContext(
  user: Record<string, unknown>,
  kind:
    | "pending_control_context"
    | "pending_answer_context"
    | "conflict_clarification_context",
  value: Record<string, unknown>,
): Record<string, unknown> {
  return { ...user, [kind]: value };
}

export async function buildPendingControlSession(
  base: POJUSessionState,
): Promise<POJUSessionState> {
  const { validateTopicHypothesis, evaluateTopicReassessmentProposal } =
    await import("../../lib/poju/decision-intake/topic-hypothesis");
  const { queueTopicReassessmentControl } = await import(
    "../../lib/poju/decision-intake/topic-reassessment-blueprint-update"
  );
  const { REPORT_INFORMATION_NEEDS_VERSION } = await import(
    "../../lib/poju/decision-intake/report-information-needs.v1"
  );
  const hyp = validateTopicHypothesis({
    primary_topic_code: "relocation",
    secondary_topic_codes: [],
    confidence: "high",
    evidence_summary: "synthetic topic shift",
  });
  if (hyp.status !== "valid") {
    throw new Error(`topic_hypothesis_invalid:${hyp.status}`);
  }
  const proposal = evaluateTopicReassessmentProposal({
    topic_reassessment_required: true,
    hypothesis: hyp,
    blueprint: base.decision_blueprint,
  });
  if (!proposal.is_effective_proposal) {
    throw new Error(`topic_proposal_ineffective:${proposal.reason}`);
  }
  const u = base.decision_understanding!;
  const withPath = {
    ...base,
    decision_understanding: {
      ...u,
      investigation_path: {
        current_focus: "topic_shift",
        selected_need_id: null,
        formal_question: null,
        selection_reason: "r2b",
        deferred_need_ids: [],
        not_relevant_need_ids: [],
        already_sufficient_need_ids: [],
        insufficient_evidence_need_ids: [],
        topic_reassessment_required: true,
        next_focus_hints: [],
        topic_hypothesis: hyp,
        topic_reassessment_proposal: proposal,
        report_information_needs_version: REPORT_INFORMATION_NEEDS_VERSION,
        context_id: u.context_id,
        context_version: u.context_version,
        blueprint_version: u.blueprint_version,
        assessed_at: DI21_SYNTH_NOW,
      },
    },
  };
  const queued = queueTopicReassessmentControl({
    session: withPath,
    now: DI21_SYNTH_NOW,
    source_turn_id: "turn_queue_r2b",
    source_statement: "我想把调查重点改到搬家这件事上",
  });
  if (!queued.pending_intake_control) {
    throw new Error("pending_control_not_queued");
  }
  return queued;
}

export async function buildPendingAnswerSession(
  base: POJUSessionState,
): Promise<POJUSessionState> {
  const { buildClarificationPlan } = await import(
    "../../lib/poju/decision-intake/pending-answer-resolution"
  );
  const last = base.decision_understanding?.last_sent_question;
  if (!last) throw new Error("pending_answer_requires_last_sent");
  const item = {
    item_id: "turn_src_pending#0",
    source_turn_id: "turn_src_pending",
    text: "我目前仍在职，也可能先看看其他选项。",
    semantic_kind: "reality_fact" as const,
    certainty: "unclear" as const,
    reason: "unclear_certainty" as const,
    sent_question_id: last.plan_id,
    authorized_role_codes: [...last.fact_role_codes],
    authorized_dir_ids: [...last.dir_ids],
    authorized_ddr_ids: [...last.ddr_ids],
    source_statement: "我目前仍在职，也可能先看看其他选项。",
    source_quote: "我目前仍在职",
    attempts: 0,
  };
  const seed = {
    status: "pending" as const,
    source_turn_id: item.source_turn_id,
    original_statement: item.source_statement,
    original_classification: "vague_answer" as const,
    unresolved_items: [item],
    rejected_items: [],
    authorized_role_codes: item.authorized_role_codes,
    authorized_dir_ids: item.authorized_dir_ids,
    sent_question_id: item.sent_question_id,
    clarification_plan: null,
    clarification_plan_id: null,
    resolving_item_id: item.item_id,
    source_turn_ids: [item.source_turn_id],
  };
  const plan = buildClarificationPlan({
    session: base,
    pending: seed,
    now: DI21_SYNTH_NOW,
    item,
  });
  if (!plan) throw new Error("pending_answer_plan_missing");
  return {
    ...base,
    pending_answer_resolution: {
      ...seed,
      clarification_plan: plan,
      clarification_plan_id: plan.plan_id,
    },
    adaptive_ask_plan: plan,
    decision_understanding: {
      ...base.decision_understanding!,
      last_sent_question: {
        question_text: plan.question_text,
        plan_id: plan.plan_id,
        direction_id: plan.direction_id,
        dir_ids: plan.dir_ids,
        ddr_ids: plan.ddr_ids,
        fact_role_codes: plan.fact_role_codes,
        turn_id: "turn_pending_answer",
        conflict_clarification: null,
      },
    },
  };
}

export function markBlockingDirsKnown(session: POJUSessionState): POJUSessionState {
  const dc = session.decision_context;
  if (!dc) return session;
  const existing = new Set(dc.dirs.map((row) => row.dir_id));
  const extra: DIR[] = [];
  for (const dirId of session.decision_blueprint?.dir_ids ?? []) {
    if (existing.has(dirId)) continue;
    extra.push({
      dir_id: dirId,
      need: dirId,
      why: dirId,
      required_fact_roles: [],
      current_state: "known",
      partial_satisfaction: false,
      agenda_item_ids: [],
      id_lifecycle: "active",
      may_affect_p5_ranking: false,
    });
  }
  return {
    ...session,
    decision_context: {
      ...dc,
      dirs: [
        ...dc.dirs.map((row) => ({
          ...row,
          current_state:
            row.current_state === "unknown" ? ("known" as const) : row.current_state,
        })),
        ...extra,
      ],
    },
  };
}
