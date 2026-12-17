/**
 * Collecting-phase DC turn orchestration for `handleUserMessage`.
 *
 * M1 / M1-R: delegates to adaptive loop so the production order is:
 *   (Fresh session) Bootstrap DC+Blueprint+first plan
 *   OR Answer Interpretation → DC Update → Understanding → Question Plan
 *   → authorized question (drives assistant), not post-hoc whole-statement dump.
 *
 * Adoption rule unchanged: caller Session takes new DC only when C1 committed
 * (or idempotent_skip). Planning failure keeps committed DC.
 *
 * Fail-closed: persist_failed / persist_threw must NOT silently fall back to
 * old free-form Agent questioning (caller must surface an explicit error).
 */

import type { POJUSessionState } from "@/lib/poju/types";
import type {
  AdaptiveQuestionPlan,
  AdaptiveTurnSuggestedReply,
  AnswerEvent,
  FormalAskAudit,
  PrimaryPartialSubstatus,
  UnderstandingState,
} from "@/lib/poju/decision-intake/types";
import type {
  AdaptiveTurnTestHooks,
} from "@/lib/poju/decision-intake/adaptive-turn";
import { resolveEffectiveAskPlan } from "@/lib/poju/decision-intake/resolve-effective-ask-plan";

export type CollectingDcTurnOutcome =
  /** DC committed by C1 (or prior commit via idempotent_skip) and adopted. */
  | "dc_committed"
  /** Collecting mapper skipped this turn (no draft DC, empty / duplicate turn). */
  | "not_applied"
  /** C1 rolled back; caller Session returned unchanged, no planning. */
  | "persist_failed"
  /** DC mapper / persist threw; caller Session returned unchanged, no planning. */
  | "persist_threw"
  /**
   * Planner could not authorize a Catalog-scoped question while open Blueprint
   * P0/P1 obligations remain and hard budget remains. Nonterminal — do not
   * treat as investigation-complete / final-confirm.
   */
  | "planner_blocked"
  /** Understanding / response model failed; do not fall back to template chat. */
  | "understanding_model_failed"
  /**
   * Primary natural reply / Understanding ok; formal ask authorization rejected.
   * Must keep validated reply + understanding; must not revive rejected plan.
   */
  | "ask_authorization_rejected"
  /** Model answer interpretation call failed (timeout / transport / throw). */
  | "answer_interpretation_failed"
  /** Model returned invalid JSON or a schema-invalid draft. */
  | "answer_interpretation_invalid_schema"
  | "intake_warned"
  | "intake_locked"
  | "intake_terminated"
  | "intake_expired"
  | "intake_continued";

export type CollectingDcTurnResult = {
  session: POJUSessionState;
  outcome: CollectingDcTurnOutcome;
  /** True when a next-ask plan (or readiness stop) was written onto `session`. */
  ask_planned: boolean;
  /** Persist error, mapper skip reason, or `idempotent_skip`. */
  persist_error?: string;
  /** Set when next-ask planning threw (DC stays as adopted). */
  ask_error?: string;
  /** M1: authorized question text that MUST drive the assistant turn. */
  authorized_question?: string | null;
  plan?: AdaptiveQuestionPlan | null;
  understanding?: UnderstandingState | null;
  answer_event?: AnswerEvent | null;
  /** M1-R: true when this turn created draft DC from a brand-new session. */
  bootstrapped?: boolean;
  user_visible_message?: string;
  /** Model-authored chat reply for ordinary investigation turns. */
  model_response_text?: string;
  suggested_replies?: AdaptiveTurnSuggestedReply[];
  profile_hash?: string | null;
  understanding_model_status?:
    | "model_success"
    | "model_retry_succeeded"
    | "model_failed";
  /** DI21-G-R1 partial-success audit (never includes chart/PFA bodies). */
  primary_partial?: PrimaryPartialSubstatus;
  /** Privacy-safe formal-ask stage / reason audit. */
  formal_ask_audit?: FormalAskAudit;
};

function mapAdaptiveOutcome(turn: {
  session: POJUSessionState;
  outcome: string;
  persist_error?: string;
  ask_error?: string;
  authorized_question: string | null;
  plan: AdaptiveQuestionPlan | null;
  understanding: UnderstandingState | null;
  answer_event: AnswerEvent | null;
  bootstrapped?: boolean;
  user_visible_message?: string;
  model_response_text?: string;
  suggested_replies?: AdaptiveTurnSuggestedReply[];
  profile_hash?: string | null;
  understanding_model_status?:
    | "model_success"
    | "model_retry_succeeded"
    | "model_failed";
  primary_partial?: PrimaryPartialSubstatus;
  formal_ask_audit?: FormalAskAudit;
}, initOnly: boolean): CollectingDcTurnResult {
  const session = {
    ...turn.session,
    last_answer_event: turn.answer_event ?? turn.session.last_answer_event ?? null,
  };
  const common = {
    authorized_question: turn.authorized_question,
    plan: turn.plan,
    understanding: turn.understanding,
    answer_event: turn.answer_event,
    ask_error: turn.ask_error,
    bootstrapped: turn.bootstrapped,
    user_visible_message: turn.user_visible_message,
    model_response_text: turn.model_response_text,
    suggested_replies: turn.suggested_replies,
    profile_hash: turn.profile_hash,
    understanding_model_status: turn.understanding_model_status,
    primary_partial: turn.primary_partial,
    formal_ask_audit: turn.formal_ask_audit,
  };

  if (turn.outcome === "dc_persist_failed") {
    return {
      session,
      outcome: "persist_failed",
      ask_planned: false,
      persist_error: turn.persist_error,
      ...common,
      authorized_question: null,
      plan: null,
      understanding: null,
    };
  }
  if (turn.outcome === "dc_persist_threw") {
    return {
      session,
      outcome: "persist_threw",
      ask_planned: false,
      persist_error: turn.persist_error,
      ...common,
      authorized_question: null,
      plan: null,
      understanding: null,
    };
  }
  if (turn.outcome === "not_applicable_phase") {
    return {
      session,
      outcome: "not_applied",
      ask_planned: false,
      persist_error: turn.persist_error,
      ...common,
    };
  }
  // M2.3-R2-FU2: planner_blocked must win over any replay/mapping ambiguity.
  if (
    turn.outcome === "answer_interpretation_failed" ||
    turn.outcome === "answer_interpretation_invalid_schema"
  ) {
    return {
      session,
      outcome: turn.outcome,
      ask_planned: false,
      persist_error: turn.persist_error,
      ...common,
      authorized_question: null,
      plan: null,
      understanding: null,
    };
  }
  if (
    turn.outcome === "intake_warned" ||
    turn.outcome === "intake_locked" ||
    turn.outcome === "intake_terminated" ||
    turn.outcome === "intake_expired" ||
    turn.outcome === "intake_continued"
  ) {
    return {
      session,
      outcome: turn.outcome,
      ask_planned: turn.outcome === "intake_warned" || turn.outcome === "intake_continued",
      persist_error: turn.persist_error ?? turn.outcome,
      ...common,
    };
  }
  if (turn.outcome === "planner_blocked") {
    return {
      session,
      outcome: "planner_blocked",
      ask_planned: false,
      persist_error: turn.persist_error,
      ...common,
      ask_error: turn.ask_error ?? "planner_blocked",
      authorized_question: null,
      plan: null,
      model_response_text: undefined,
      suggested_replies: undefined,
    };
  }
  if (turn.outcome === "understanding_model_failed") {
    // Keep independently validated Primary salvage (common.model_response_text).
    // Wiping it forced agent into understanding_model_failed-only UI even when
    // validatePrimaryNaturalResponse had already passed. Formal ask stays null.
    return {
      session,
      outcome: "understanding_model_failed",
      ask_planned: false,
      persist_error: turn.persist_error,
      ...common,
      ask_error: turn.ask_error ?? "understanding_model_failed",
      authorized_question: null,
    };
  }
  if (turn.outcome === "ask_authorization_rejected") {
    // Keep validated Primary natural reply + Understanding; never revive the
    // rejected plan via resolveEffectiveAskPlan recovery below.
    return {
      session,
      outcome: "ask_authorization_rejected",
      ask_planned: false,
      persist_error: turn.persist_error,
      ...common,
      ask_error: turn.ask_error ?? "ask_authorization_rejected",
      authorized_question: null,
      plan: null,
    };
  }
  if (turn.outcome === "idempotent_replay") {
    // Do not treat understanding!=null alone as successful question planning.
    // Prefer an actual plan, or an explicit readiness-stop (can_ask=false terminal verdict).
    const readinessStop =
      turn.understanding != null &&
      turn.understanding.readiness.can_ask === false &&
      (turn.understanding.readiness.verdict === "ready_for_final_confirm" ||
        turn.understanding.readiness.verdict === "hard_budget_exhausted");
    return {
      session,
      outcome: "not_applied",
      ask_planned: Boolean(turn.plan) || (readinessStop && !turn.ask_error),
      persist_error: turn.persist_error ?? "turn_already_mapped",
      ...common,
    };
  }
  const skipWrite =
    turn.persist_error === "off_topic" ||
    turn.persist_error === "invalid_input" ||
    turn.persist_error === "no_writes" ||
    turn.persist_error === "empty_statement";

  // Recover only currently authorized plans (active pending clarification /
  // intake-control, or next_question_plan still bound to last_sent / adaptive).
  const recoveredPlan = resolveEffectiveAskPlan({
    turn_plan: turn.plan,
    session,
  });
  const recoveredAuthorized = recoveredPlan
    ? turn.authorized_question ?? recoveredPlan.question_text ?? null
    : null;

  return {
    session: recoveredPlan
      ? {
          ...session,
          adaptive_ask_plan: session.adaptive_ask_plan ?? recoveredPlan,
          decision_understanding: session.decision_understanding
            ? {
                ...session.decision_understanding,
                next_question_plan:
                  session.decision_understanding.next_question_plan ?? recoveredPlan,
              }
            : session.decision_understanding,
        }
      : session,
    outcome: skipWrite && !initOnly ? "not_applied" : "dc_committed",
    ask_planned:
      Boolean(recoveredPlan) ||
      (turn.outcome === "ready_no_question" && !turn.ask_error),
    persist_error: turn.persist_error,
    ...common,
    plan: recoveredPlan,
    authorized_question: recoveredAuthorized,
  };
}

/**
 * Production collecting turn — M1 adaptive loop.
 * `init_only` builds Blueprint + first question without interpreting an answer.
 */
export async function runCollectingDcTurn(
  session: POJUSessionState,
  input: {
    statement: string;
    source_turn_id: string;
    now: string;
    init_only?: boolean;
    test_hooks?: AdaptiveTurnTestHooks;
    locale?: string;
    signal?: AbortSignal;
  },
): Promise<CollectingDcTurnResult> {
  const { runAdaptiveQuestionTurn } = await import(
    "@/lib/poju/decision-intake/adaptive-turn"
  );
  const turn = await runAdaptiveQuestionTurn({
    session,
    statement: input.statement,
    source_turn_id: input.source_turn_id,
    now: input.now,
    init_only: input.init_only,
    test_hooks: input.test_hooks,
    locale: input.locale,
    signal: input.signal,
  });
  return mapAdaptiveOutcome(turn, Boolean(input.init_only));
}

/**
 * M1-R production pre-LLM entry.
 *
 * - No draft DC → fresh-session bootstrap (DC + Blueprint + first adaptive Q).
 * - Draft DC + no last_sent_question yet → init_only first Q (does not treat statement as answer).
 * - Draft DC + prior sent Q → answer interpretation path.
 */
export async function runM1ProductionPreLlmTurn(
  session: POJUSessionState,
  input: {
    statement: string;
    source_turn_id: string;
    now: string;
    test_hooks?: AdaptiveTurnTestHooks;
    locale?: string;
    signal?: AbortSignal;
  },
): Promise<CollectingDcTurnResult> {
  const dc = session.decision_context;
  const hasDraft = dc?.status === "draft" || dc?.status === "final";

  // Brand-new session: no draft DC → bootstrap DC + Blueprint + first adaptive Q.
  // Do not interpret the decision question as an answer to a prior investigate ask.
  if (!hasDraft) {
    const { bootstrapFreshSessionMainLoop } = await import(
      "@/lib/poju/decision-intake/fresh-session-bootstrap"
    );
    const turn = await bootstrapFreshSessionMainLoop({
      session,
      statement: input.statement,
      source_turn_id: input.source_turn_id,
      now: input.now,
      test_hooks: input.test_hooks,
      locale: input.locale,
      signal: input.signal,
    });
    return mapAdaptiveOutcome(turn, true);
  }

  // Draft DC already present (seeded tests, Call B, or prior bootstrap): answer path.
  return runCollectingDcTurn(session, {
    ...input,
    test_hooks: input.test_hooks,
  });
}
