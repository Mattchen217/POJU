/**
 * DI21 R2-B synthetic Primary USER capture helpers.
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

export type CapturedPrimaryRound = {
  label: string;
  coverage: "e2e_constructor" | "local_user_plus_synthetic_context";
  init_only: boolean;
  locale: string;
  statement_utf16: number;
  developerPrompt: string;
  user: Record<string, unknown>;
  messages: Array<{ role: string; content: string }>;
  primary_ok: boolean | null;
  constructor_error: string | null;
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

export function syntheticJointOutput(input: {
  initOnly: boolean;
  user?: Record<string, unknown>;
  statement?: string;
}): Record<string, unknown> {
  const user = input.user ?? {};
  const pendingControl = user.pending_control_context;
  const pendingAnswer = user.pending_answer_context;
  const conflict = user.conflict_clarification_context;
  const dedicated =
    (pendingControl != null && typeof pendingControl === "object") ||
    (pendingAnswer != null && typeof pendingAnswer === "object") ||
    (conflict != null && typeof conflict === "object");

  const pendingControlObj =
    pendingControl && typeof pendingControl === "object"
      ? (pendingControl as Record<string, unknown>)
      : null;
  const pendingAnswerObj =
    pendingAnswer && typeof pendingAnswer === "object"
      ? (pendingAnswer as Record<string, unknown>)
      : null;
  const conflictObj =
    conflict && typeof conflict === "object"
      ? (conflict as Record<string, unknown>)
      : null;

  return {
    answer_interpretation: input.initOnly
      ? null
      : {
          classification: "clear_answer",
          extracted_items: [],
          unresolved_aspects: [],
          explanation: "synthetic_r2b_offline",
          goal_change_target_quote: null,
        },
    understanding: {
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
    },
    report_need_assessment: [],
    investigation_path: {
      current_focus: "constraints",
      selected_need_id: dedicated ? null : null,
      formal_question: null,
      selection_reason: "synthetic_r2b",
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
      response_text:
        "I will first pin the constraints that cannot move, then the remaining options can be compared.",
      suggested_replies: [
        { label: "Time", value: "The hard limit is the time window" },
        { label: "Money", value: "I cannot accept more than three months without income" },
        { label: "Family", value: "Family responsibility is a hard constraint" },
      ],
    },
    pending_control_resolution:
      pendingControlObj &&
      pendingControlObj.requires_pending_control_resolution === true
        ? {
            control_id: pendingControlObj.item_id,
            control_kind: pendingControlObj.kind,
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

export async function buildAnswerSession(input: {
  sessionId: string;
  locale: string;
  originalQuestion: string;
  lastQuestion: string;
  facts?: RealityFact[];
  constraints?: DecisionContext["constraints"];
  conflicts?: DecisionContext["conflicts"];
  history?: POJUSessionState["messages"];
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
        ],
        constraints: input.constraints ?? [],
        hypotheses: [],
        conflicts: input.conflicts ?? [],
        dirs: defaultDirs(),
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
  const plan = {
    plan_id: `qp_${input.sessionId}`,
    candidate_id: "cq_dir_DIR-OPT-CONSTRAINTS",
    direction_id: blueprint.directions[0]!.direction_id,
    ddr_ids: blueprint.ddr_ids?.length ? [blueprint.ddr_ids[0]!] : ["DDR-TEST"],
    dir_ids: ["DIR-OPT-CONSTRAINTS"],
    fact_role_codes: ["v1/dir/DIR-OPT-CONSTRAINTS/role/hard_constraint"],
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
    need_ids: ["need:dc:DIR-OPT-CONSTRAINTS"],
  };
  return refreshDecisionUnderstanding(
    {
      ...withBp.session,
      adaptive_ask_plan: plan,
      decision_understanding: {
        ...understanding,
        current_intake_layer: "report_details",
        next_question_plan: plan,
        last_sent_question: {
          question_text: input.lastQuestion,
          plan_id: plan.plan_id,
          direction_id: plan.direction_id,
          dir_ids: plan.dir_ids,
          ddr_ids: plan.ddr_ids,
          fact_role_codes: plan.fact_role_codes,
          turn_id: "turn_last",
          conflict_clarification: null,
        },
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

export async function captureFirstTurn(input: {
  label: string;
  statement: string;
  locale: string;
  sessionId: string;
  sourceTurnId: string;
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
  let constructorError: string | null = null;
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
          const typed = messages as Array<{ role: string; content: string }>;
          capturedMessages = typed.map((m) => ({ role: m.role, content: m.content }));
          capturedDeveloper =
            typed.find((m) => m.role === "system")?.content ?? "";
          capturedUser = typed.find((m) => m.role === "user")?.content ?? "";
          const user = capturedUser ? parseCapturedUser(capturedUser) : {};
          return fakeLunaResult(
            syntheticJointOutput({
              initOnly: true,
              user,
              statement: input.statement,
            }),
          );
        },
      },
    });
    if (!capturedUser) {
      constructorError =
        turn.bootstrap_error ?? turn.persist_error ?? "missing_captured_user";
    }
  } catch (err) {
    constructorError = err instanceof Error ? err.message : "first_turn_threw";
  } finally {
    __setM1rPersistForTests(null);
  }

  return {
    label: input.label,
    coverage: "e2e_constructor",
    init_only: true,
    locale: input.locale,
    statement_utf16: input.statement.length,
    developerPrompt: capturedDeveloper,
    user: capturedUser ? parseCapturedUser(capturedUser) : {},
    messages: capturedMessages,
    primary_ok: constructorError ? false : true,
    constructor_error: constructorError,
  };
}

export async function captureOrdinaryAnswer(input: {
  label: string;
  session: POJUSessionState;
  statement: string;
  sourceTurnId: string;
  locale: string;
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
  let constructorError: string | null = null;
  try {
    await runAdaptiveQuestionTurn({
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
          const typed = messages as Array<{ role: string; content: string }>;
          capturedMessages = typed.map((m) => ({ role: m.role, content: m.content }));
          capturedDeveloper =
            typed.find((m) => m.role === "system")?.content ?? "";
          capturedUser = typed.find((m) => m.role === "user")?.content ?? "";
          const user = capturedUser ? parseCapturedUser(capturedUser) : {};
          return fakeLunaResult(
            syntheticJointOutput({
              initOnly: false,
              user,
              statement: input.statement,
            }),
          );
        },
      },
    });
    if (!capturedUser) {
      constructorError = "missing_captured_user";
    }
  } catch (err) {
    constructorError = err instanceof Error ? err.message : "answer_turn_threw";
  }

  return {
    label: input.label,
    coverage: "e2e_constructor",
    init_only: false,
    locale: input.locale,
    statement_utf16: input.statement.length,
    developerPrompt: capturedDeveloper,
    user: capturedUser ? parseCapturedUser(capturedUser) : {},
    messages: capturedMessages,
    primary_ok: constructorError ? false : true,
    constructor_error: constructorError,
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
