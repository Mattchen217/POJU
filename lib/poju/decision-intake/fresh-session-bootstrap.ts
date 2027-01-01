/**
 * M1-R / M2.3 — Fresh-session bootstrap for the adaptive main loop.
 *
 * Production chain:
 *   createPOJUSession → handleUserMessage → runM1ProductionPreLlmTurn
 *   → bootstrapFreshSessionMainLoop → Catalog Blueprint init → AQE → authorized Q
 *
 * M2.3: investigation scope comes from Phase 2 DDR/DIR Catalog + Topic Applicability.
 * M1R_STARTER_DIRS is only an explicit controlled fallback when Catalog scope cannot
 * be built — never the default full scope for every decision question.
 */

import type { DIR } from "@/lib/poju/decision-context/types";
import { buildRealityFact } from "@/lib/poju/decision-context/fact-combination";
import { computeReadinessProgress } from "./understanding-state";
import { reaggregateDirs } from "@/lib/poju/decision-context/dir-aggregator";
import type { POJUSessionState } from "@/lib/poju/types";
import { createInitialAgentState } from "@/lib/poju/agent-state";
import {
  createDefaultControlPlane,
  mergeControlPlanePatch,
} from "@/lib/poju/decision-context/control-plane";
import {
  persistDcLifecycleChange,
  seedOpeningDraftDcOnSession,
} from "@/lib/poju/decision-context/production-dc-lifecycle";
import { ensureDecisionBlueprint } from "./blueprint";
import { runAdaptiveQuestionTurn } from "./adaptive-turn";
import { topicScopeFromValidatedHypothesis } from "./topic-classify";
import { bindPersonalAnalysisProfile } from "./personal-analysis-profile";
import { seedOpeningAssertedFacts } from "./opening-asserted-facts";
import type { AdaptiveTurnResult, UnderstandingState } from "./types";
import {
  type AuthorizedVolunteeredEvidence,
  applyLightInterviewOpeningVolunteeredEvidence,
} from "./light-interview-evidence";
import {
  inspectLightInterviewDeliveryReadiness,
  interviewPrerequisite,
  lightInterviewNeedAllowedByCurrentGaps,
} from "./light-interview-delivery-readiness";
import {
  type LightSpecialInterviewOutput,
  applyLightSpecialOpeningAcceptProtection,
  applyLightSpecialOpeningDiscard,
  buildLightSpecialOpeningSeedCopy,
  decideLightSpecialOpeningCommit,
  inspectLightSpecialOpeningEligibility,
  inspectLightSpecialOpeningResumeRecord,
  lightSpecialOpeningRejectedTurnCannotSeed,
  parseLightSpecialOpeningJudgment,
  reconstructConsecutiveRejectedOpeningTurnIds,
  restoreLightSpecialOpeningAuthoritativeMessages,
} from "./light-interview-special";
import {
  decideOrdinaryFormalAskAuthorization,
  evaluatePrimaryNeedStructuralEligibility,
} from "./report-need-primary-contract";
import {
  intakeProtectionUserMessage,
  readIntakeProtection,
} from "./intake-protection";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Controlled fallback DIR seed only — Catalog-validated ids.
 * NOT the default investigation scope for every decision question (M2.3-B).
 */
export const M1R_STARTER_DIRS: DIR[] = [
  {
    dir_id: "DIR-OPT-ON-TABLE",
    need: "有哪些真实可选方案",
    why: "没有选项清单无法比较去留",
    required_fact_roles: ["option"],
    current_state: "unknown",
    partial_satisfaction: false,
    agenda_item_ids: [],
    id_lifecycle: "active",
    may_affect_p5_ranking: true,
  },
  {
    dir_id: "DIR-STATUS-QUO",
    need: "当前工作与生活基线",
    why: "需要对照维持现状的代价与收益",
    required_fact_roles: ["status_quo"],
    current_state: "unknown",
    partial_satisfaction: false,
    agenda_item_ids: [],
    id_lifecycle: "active",
    may_affect_p5_ranking: false,
  },
  {
    dir_id: "DIR-OPT-CONSTRAINTS",
    need: "硬性约束（钱/时间/责任）",
    why: "硬约束直接砍掉不可行选项",
    required_fact_roles: ["hard_constraint"],
    current_state: "unknown",
    partial_satisfaction: false,
    agenda_item_ids: [],
    id_lifecycle: "active",
    may_affect_p5_ranking: true,
  },
  {
    dir_id: "DIR-RISK-TOLERANCE",
    need: "可承受的最差结果",
    why: "风险边界决定能否推进高不确定选项",
    required_fact_roles: ["risk_tolerance"],
    current_state: "unknown",
    partial_satisfaction: false,
    agenda_item_ids: [],
    id_lifecycle: "active",
    may_affect_p5_ranking: true,
  },
];

export type FreshSessionBootstrapResult = AdaptiveTurnResult & {
  bootstrapped: boolean;
  bootstrap_error?: string;
  blueprint_scope_source?: "catalog" | "starter_fallback";
};

type PersistFn = typeof persistDcLifecycleChange;

/** Test-only seam for fail-closed proof. Never use in production callers. */
let persistOverrideForTests: PersistFn | null = null;

export function __setM1rPersistForTests(fn: PersistFn | null): void {
  persistOverrideForTests = fn;
}

async function persistDc(
  previous: POJUSessionState,
  next: POJUSessionState,
  key: string,
) {
  const impl = persistOverrideForTests ?? persistDcLifecycleChange;
  return impl(previous, next, key);
}

function ensureCollectingAgent(
  session: POJUSessionState,
  statement: string,
): POJUSessionState {
  const q =
    session.original_question?.trim() ||
    session.agent_v2?.original_question?.trim() ||
    statement.trim();
  const base =
    session.agent_v2 ??
    createInitialAgentState({
      original_question: q || statement.trim() || "decision",
    });
  const agent = {
    ...base,
    current_phase: "collecting_context" as const,
    original_question: q || base.original_question,
    delivery_mode: base.delivery_mode ?? ("full" as const),
    stall_offer_pending: false,
    core_dilemma: base.core_dilemma ?? {
      concrete_event: (statement || q).slice(0, 200) || null,
      stakes: null,
      sticking_point: null,
    },
    desired_direction: base.desired_direction ?? {
      wants: null,
      priority: null,
    },
  };
  const control =
    session.control_plane ??
    createDefaultControlPlane("collecting_context");
  return {
    ...session,
    original_question: q || session.original_question,
    agent_v2: agent,
    control_plane: mergeControlPlanePatch(control, {
      current_phase: "collecting_context",
    }),
  };
}


function seedDecisionQuestionFact(
  session: POJUSessionState,
  statement: string,
  source_turn_id: string,
  now: string,
): POJUSessionState {
  const dc = session.decision_context;
  if (!dc || dc.status !== "draft") return session;
  const q =
    dc.definition.decision_question?.trim() ||
    session.original_question?.trim() ||
    statement.trim();
  if (!q) return session;
  const hasRole = (dc.reality_facts ?? []).some((f) =>
    (f.fact_roles ?? []).includes("decision_question"),
  );
  if (hasRole) return session;
  if (!dc.dirs.some((d) => d.dir_id === "DIR-DEF-QUESTION")) return session;
  const fact = buildRealityFact({
    fact_id: `fact_dq_${dc.context_id}`,
    statement: q.slice(0, 500),
    status: "unverified",
    verification_level: "user_asserted",
    source_stage: "opening",
    source_turn_id,
    fact_roles: ["decision_question"],
    related_dir_ids: ["DIR-DEF-QUESTION"],
    updated_at: now,
  });
  const reality_facts = [...(dc.reality_facts ?? []), fact];
  const dirs = reaggregateDirs(
    dc.dirs,
    reality_facts,
    dc.conflicts ?? [],
  );
  return {
    ...session,
    decision_context: {
      ...dc,
      reality_facts,
      dirs,
      updated_at: now,
    },
  };
}

/** Last-resort only: attach starter DIRs when DC has zero active dirs after Catalog init. */
function attachStarterDirsFallback(
  session: POJUSessionState,
  now: string,
): POJUSessionState {
  const dc = session.decision_context;
  if (!dc || dc.status !== "draft") return session;
  if (dc.dirs.some((d) => d.id_lifecycle === "active")) return session;
  return {
    ...session,
    decision_context: {
      ...dc,
      dirs: M1R_STARTER_DIRS.map((d) => ({ ...d })),
      updated_at: now,
    },
  };
}

function withDecisionQuestion(
  session: POJUSessionState,
  statement: string,
  now: string,
): POJUSessionState {
  const dc = session.decision_context;
  if (!dc || dc.status !== "draft") return session;
  const q =
    dc.definition.decision_question?.trim() ||
    session.original_question?.trim() ||
    session.agent_v2?.original_question?.trim() ||
    statement.trim() ||
    null;
  if (!q) return session;
  if (dc.definition.decision_question === q) return session;
  return {
    ...session,
    decision_context: {
      ...dc,
      definition: {
        ...dc.definition,
        decision_question: q,
      },
      updated_at: now,
    },
    original_question: session.original_question || q,
  };
}

/**
 * H5-R3: after the single init_only Primary call, expand core-only scope when
 * that same output carries a high-confidence Catalog topic hypothesis.
 * Does not call Primary again. Low / missing / invalid stays core-only.
 */
function rebaseBlueprintFromInitialTopicHypothesis(
  session: POJUSessionState,
  understanding: UnderstandingState | null | undefined,
  now: string,
): POJUSessionState {
  const hyp =
    understanding?.investigation_path?.topic_hypothesis ??
    session.decision_understanding?.investigation_path?.topic_hypothesis ??
    null;
  const scoped = topicScopeFromValidatedHypothesis(hyp);
  if (
    !hyp ||
    scoped.used_uncertain_fallback ||
    scoped.topic_dir_ids.length === 0 ||
    hyp.validated_topic_codes.length === 0
  ) {
    return session;
  }
  try {
    const bp = ensureDecisionBlueprint(session, {
      now,
      recompute_scope: true,
      initial_topic_codes: hyp.validated_topic_codes,
      stakeholder_relevance: hyp.stakeholder_relevance ?? "uncertain",
    });
    return bp.session;
  } catch {
    return session;
  }
}

function cloneSession(session: POJUSessionState): POJUSessionState {
  return JSON.parse(JSON.stringify(session)) as POJUSessionState;
}

function lightInterviewOpeningCandidateEnabled(
  hooks: import("./adaptive-turn").AdaptiveTurnTestHooks | undefined,
): boolean {
  return Boolean(hooks?.lightInterviewPrimaryE1);
}

function lightInterviewOpeningCandidateComplete(
  hooks: import("./adaptive-turn").AdaptiveTurnTestHooks | undefined,
): boolean {
  return Boolean(
    hooks?.lightInterviewPrimaryE1?.lunaCaller &&
      hooks.lightInterviewDeliveryPolicy &&
      hooks.lightInterviewD1Candidate,
  );
}

function candidateFailClosed(
  session: POJUSessionState,
  reason: string,
): FreshSessionBootstrapResult {
  return {
    session,
    outcome: "understanding_model_failed",
    answer_event: null,
    understanding: null,
    plan: null,
    authorized_question: null,
    persist_error: reason,
    ask_error: `understanding_model_failed:${reason}`,
    understanding_model_status: "model_failed",
    bootstrapped: false,
    bootstrap_error: reason,
  };
}

function discardOpeningCandidate(input: {
  inbound: POJUSessionState;
  statement: string;
  source_turn_id: string;
  now: string;
  locale?: string;
  protection_kind: "invalid_off_topic" | "invalid_unusable";
  reason: string;
}): FreshSessionBootstrapResult {
  const discarded = applyLightSpecialOpeningDiscard({
    inbound: markOpeningUserTurnRejected(input.inbound, input.source_turn_id),
    source_turn_id: input.source_turn_id,
    now: input.now,
    protection_kind: input.protection_kind,
    discarded_statement: input.statement,
  });
  const protection = readIntakeProtection(discarded);
  const mapped =
    protection.status === "locked"
      ? "intake_locked"
      : protection.status === "terminated"
        ? "intake_terminated"
        : protection.status === "expired"
          ? "intake_expired"
          : "intake_warned";
  return {
    session: discarded,
    outcome: mapped,
    answer_event: null,
    understanding: null,
    plan: null,
    authorized_question: null,
    persist_error: input.reason,
    user_visible_message: intakeProtectionUserMessage(
      {
        state: protection,
        action:
          mapped === "intake_locked"
            ? "lock"
            : mapped === "intake_terminated"
              ? "terminate"
              : mapped === "intake_expired"
                ? "expire"
                : "warn_and_reask",
        kind: input.protection_kind,
        block_model: mapped !== "intake_warned",
        block_dc_write: true,
        block_pass_charge: true,
        allow_continue: mapped === "intake_warned",
        idempotent_replay: false,
        recoverable: mapped !== "intake_terminated",
      },
      input.locale ?? discarded.locked_output_locale ?? "en",
      null,
    ),
    bootstrapped: false,
  };
}

function markOpeningUserTurnRejected(
  session: POJUSessionState,
  source_turn_id: string,
): POJUSessionState {
  return {
    ...session,
    messages: (session.messages ?? []).map((message) =>
      message.role === "user" && message.client_id === source_turn_id
        ? { ...message, is_rejected: true }
        : message,
    ),
  };
}

function persistFailClosed(
  session: POJUSessionState,
  reason: string,
  thrown = false,
): FreshSessionBootstrapResult {
  return {
    session,
    outcome: thrown ? "dc_persist_threw" : "dc_persist_failed",
    answer_event: null,
    understanding: null,
    plan: null,
    authorized_question: null,
    persist_error: reason,
    bootstrapped: false,
    bootstrap_error: reason,
  };
}

function independentCommittedOpeningProof(input: {
  inbound: POJUSessionState;
  accepted: POJUSessionState;
  persisted: { session: POJUSessionState; committed: boolean; error?: string };
  idempotency_key: string;
}): boolean {
  const inboundDc = input.inbound.decision_context;
  if (!inboundDc) return false;
  if (input.inbound.session_id !== input.accepted.session_id) return false;
  if (!(input.inbound.decision_context_idempotency_keys ?? []).includes(input.idempotency_key)) {
    return false;
  }
  const persistedDc = input.persisted.session.decision_context;
  if (!persistedDc) return false;
  if (input.persisted.session.session_id !== input.inbound.session_id) return false;
  if (persistedDc.context_id !== inboundDc.context_id) return false;
  if (persistedDc.version !== inboundDc.version) return false;
  return (input.persisted.session.decision_context_idempotency_keys ?? []).includes(
    input.idempotency_key,
  );
}

function openingC1ReceiptProvesCommit(input: {
  inbound: POJUSessionState;
  accepted: POJUSessionState;
  persisted: { session: POJUSessionState; committed: boolean; error?: string };
  idempotency_key: string;
}): boolean {
  if (input.persisted.committed === true) {
    const candidateDc = input.accepted.decision_context;
    const persistedDc = input.persisted.session.decision_context;
    if (!candidateDc || !persistedDc) return false;
    if (input.persisted.session.session_id !== input.accepted.session_id) return false;
    if (input.persisted.session.session_id !== input.inbound.session_id) return false;
    if (persistedDc.context_id !== candidateDc.context_id) return false;
    if (persistedDc.version !== candidateDc.version) return false;
    return (input.persisted.session.decision_context_idempotency_keys ?? []).includes(
      input.idempotency_key,
    );
  }
  if (input.persisted.error === "idempotent_skip") {
    return independentCommittedOpeningProof(input);
  }
  return false;
}

export function d1ProvesReadyNoQuestion(input: {
  outcome: string;
  authorized_question: string | null;
  plan: unknown;
  inspected: Awaited<ReturnType<typeof inspectLightInterviewDeliveryReadiness>> | null;
}): boolean {
  if (input.outcome !== "ready_no_question") return false;
  if (input.authorized_question) return false;
  if (input.plan) return false;
  if (!input.inspected) return false;
  if (input.inspected.disposition !== "ready_for_review") return false;
  return input.inspected.missing.length === 0;
}

/**
 * A first question may seek a missing detail of a contextual report need
 * even when the opening supplies background for that same role. A match on
 * role alone is not a previous answer to a question that has never been sent.
 * Never reopen a prior answer, resolved DIR or closed budget.
 */
async function openingContextStillAskable(input: {
  turn: AdaptiveTurnResult;
  session: POJUSessionState;
  now: string;
  source: string;
  selected: string;
  failure: string;
  accepted: readonly AuthorizedVolunteeredEvidence[];
  model: LightSpecialInterviewOutput | null;
}): Promise<boolean> {
  const { turn, session, source, selected, model } = input;
  const plan = turn.plan;
  const before = turn.session;
  const dc = session.decision_context;
  const id = plan?.dir_ids[0];
  const dir = dc?.dirs.find(row => row.dir_id === id);
  if (!id || !dc || !plan || plan.dir_ids.length !== 1 || plan.need_ids?.length !== 1 ||
      !dir || dir.id_lifecycle !== "active" ||
      dir.current_state === "conflict" || input.failure !== "dir_answered_for_intake:" + id ||
      before.decision_understanding?.last_sent_question ||
      before.decision_understanding?.budget?.session_asked_count !== 0 ||
      model?.next?.need_id !== selected || model.next.question !== plan.question_text ||
      !model.next.reason.trim() || turn.authorized_question !== plan.question_text) return false;

  // Ranking impact governs downstream use, not whether a broad aim specifies
  // success. Allow one first elicitation of that definition, never a re-ranking
  // or a new limit. All ordinary pre/post gates and source checks still apply.
  if (dir.may_affect_p5_ranking !== false) {
    if (dir.may_affect_p5_ranking !== true || id !== "DIR-DEF-OUTCOME" ||
        !model.opening_direct_choices || plan.fact_role_codes.length !== 1 ||
        plan.fact_role_codes[0] !== "v1/dir/" + id + "/role/desired_outcome" ||
        turn.suggested_replies?.length !== 3 ||
        turn.suggested_replies.some((answer,i) =>
          answer.value !== model.suggestions[i]?.value ||
          answer.label !== model.suggestions[i]?.label)) return false;
    // Cosmetic changes do not make a quoted answer or question new.
    const fold = (text:string) => text.normalize("NFKC").toLowerCase()
      .replace(/[\p{P}\s]+/gu, "");
    const choices = model.suggestions.map(choice => fold(choice.value));
    const original = fold(session.intake_answer_sources?.find(row =>
      row.turn_kind === "opening" && row.source_turn_id === source)?.raw_user_statement ?? "");
    if (!original || new Set(choices).size !== 3 || original.includes(fold(plan.question_text)) ||
        choices.some(value => original.includes(value)) ||
        fold(model.next.reason) === fold(plan.question_text)) return false;
  }
  const rows = input.accepted.filter(row => row.dir_id === id);
  if (!rows.length || rows.some(row => row.need_id !== selected ||
      row.item.kind !== "reality_fact" || row.item.certainty !== "explicit" ||
      !plan.fact_role_codes.includes("v1/dir/" + id + "/role/" + row.role_code))) return false;
  const facts = dc.reality_facts.filter(fact => fact.related_dir_ids?.includes(id));
  if (facts.length !== rows.length || facts.some(fact =>
      fact.source_stage !== "opening" || fact.source_turn_id !== source ||
      fact.status !== "unverified" || fact.verification_level !== "user_asserted" ||
      fact.user_confirmed || !rows.some(row => row.quote === fact.statement))) return false;

  // This extra scope cannot be used to solicit an answer already present
  // verbatim in the opening, or to ask the user's own question back.
  const opening = session.intake_answer_sources?.find(row =>
    row.turn_kind === "opening" && row.source_turn_id === source);
  if (!opening || opening.raw_user_statement.includes(plan.question_text) ||
      model.suggestions.some(choice => opening.raw_user_statement.includes(choice.value))) return false;

  const initial = await inspectLightInterviewDeliveryReadiness({
    session: before, now: input.now, persist_ok: true,
  });
  return initial.can_send_another_ordinary_question &&
    initial.material_gap_need_ids.includes(selected) &&
    evaluatePrimaryNeedStructuralEligibility({
      need_id: selected, blueprint: session.decision_blueprint, dc: before.decision_context,
    }).eligible;
}

async function bootstrapLightInterviewOpeningCandidate(input: {
  session: POJUSessionState;
  statement: string;
  source_turn_id: string;
  now: string;
  test_hooks?: import("./adaptive-turn").AdaptiveTurnTestHooks;
  locale?: string;
  signal?: AbortSignal;
}): Promise<FreshSessionBootstrapResult> {
  const inbound = cloneSession(input.session);
  if (input.signal?.aborted) {
    return candidateFailClosed(inbound, "aborted");
  }
  if (!lightInterviewOpeningCandidateComplete(input.test_hooks)) {
    return candidateFailClosed(
      inbound,
      "light_interview_opening_candidate_incomplete",
    );
  }

  const preblock = inspectLightSpecialOpeningEligibility({
    session: inbound,
    source_turn_id: input.source_turn_id,
    now: input.now,
  });
  if (preblock) {
    return {
      session: inbound,
      outcome: "not_applicable_phase",
      answer_event: null,
      understanding: null,
      plan: null,
      authorized_question: null,
      persist_error: preblock.reason,
      bootstrapped: false,
      bootstrap_error: preblock.reason,
    };
  }

  const reconstructed = reconstructConsecutiveRejectedOpeningTurnIds(inbound);
  if (!reconstructed.ok) {
    return candidateFailClosed(inbound, "opening_rejected_record_unproven");
  }
  const resume = inspectLightSpecialOpeningResumeRecord({
    session: inbound,
    stash: {
      session_id: inbound.session_id,
      rejected_turn_ids: reconstructed.ids,
    },
    stash_provided: true,
  });
  if (!resume.ok) {
    return candidateFailClosed(inbound, resume.reason);
  }
  if (
    lightSpecialOpeningRejectedTurnCannotSeed({
      source_turn_id: input.source_turn_id,
      rejected_turn_ids: reconstructed.ids,
    })
  ) {
    return candidateFailClosed(inbound, "opening_rejected_turn_cannot_seed");
  }

  let seed: POJUSessionState;
  try {
    seed = buildLightSpecialOpeningSeedCopy({
      inbound,
      statement: input.statement,
      source_turn_id: input.source_turn_id,
      rejected_turn_ids: reconstructed.ids,
    });
  } catch (error) {
    return candidateFailClosed(
      inbound,
      error instanceof Error ? error.message : "opening_seed_failed",
    );
  }

  let current = bindPersonalAnalysisProfile(
    ensureCollectingAgent(seed, input.statement),
    input.now,
  );
  const seeded = seedOpeningDraftDcOnSession(current, { now: input.now });
  if (!seeded.created && !seeded.session.decision_context) {
    return {
      session: inbound,
      outcome: "dc_persist_failed",
      answer_event: null,
      understanding: null,
      plan: null,
      authorized_question: null,
      persist_error: seeded.skipped_reason ?? "seed_failed",
      bootstrapped: false,
      bootstrap_error: seeded.skipped_reason ?? "seed_failed",
    };
  }
  current = ensureCollectingAgent(seeded.session, input.statement);
  const appliedInit = applyBlueprintInit(
    current,
    input.statement,
    input.now,
    true,
    input.source_turn_id,
    !!input.test_hooks?.lightInterviewPrimaryE1?.modelLed,
  );
  current = appliedInit.session;

  const openingCapture: NonNullable<import("./adaptive-turn").AdaptiveTurnTestHooks["lightInterviewOpeningCapture"]> = {
    light_output: null as unknown,
    primary_parse_ok: false,
    volunteered_evidence: [] as import("./light-interview-evidence").LightInterviewVolunteeredEvidenceItem[],
    e1_ok: false,
  };
  let turn = await runAdaptiveQuestionTurn({
    session: current,
    statement: input.statement,
    source_turn_id: input.source_turn_id,
    now: input.now,
    init_only: true,
    test_hooks: {
      ...input.test_hooks,
      lightInterviewOpeningCapture: openingCapture,
    },
    locale: input.locale,
    signal: input.signal,
  });

  if (input.signal?.aborted) {
    return candidateFailClosed(inbound, "aborted");
  }

  // Parse / adapt / cancel / system failure must never punish the user.
  // Diagnostic light_output from a failed E1 call is not a write or discard authority.
  if (openingCapture.e1_ok !== true || openingCapture.primary_parse_ok !== true) {
    return {
      session: inbound,
      outcome: "understanding_model_failed",
      answer_event: null,
      understanding: null,
      plan: null,
      authorized_question: null,
      persist_error: turn.persist_error ?? "primary_parse_failed",
      ask_error: turn.ask_error ?? "understanding_model_failed:primary_parse_failed",
      understanding_model_status: "model_failed",
      bootstrapped: false,
      bootstrap_error: turn.ask_error ?? "primary_parse_failed",
    };
  }

  const openingJudgment = parseLightSpecialOpeningJudgment(
    openingCapture.light_output,
  );
  if (!openingJudgment.ok) {
    return {
      session: inbound,
      outcome: "understanding_model_failed",
      answer_event: null,
      understanding: null,
      plan: null,
      authorized_question: null,
      persist_error: openingJudgment.reason,
      ask_error: `understanding_model_failed:${openingJudgment.reason}`,
      understanding_model_status: "model_failed",
      bootstrapped: false,
      bootstrap_error: openingJudgment.reason,
    };
  }
  if (
    openingJudgment.opening.disposition === "off_topic" ||
    openingJudgment.opening.disposition === "unusable"
  ) {
    return discardOpeningCandidate({
      inbound,
      statement: input.statement,
      source_turn_id: input.source_turn_id,
      now: input.now,
      locale: input.locale,
      protection_kind:
        openingJudgment.opening.disposition === "off_topic"
          ? "invalid_off_topic"
          : "invalid_unusable",
      reason: openingJudgment.opening.disposition,
    });
  }

  let candidate = turn.session;
  // The raw opening is context, not proof that a choice has been identified.
  // Do not pre-fill a question role before the primary can ask for it.
  const modelLed=input.test_hooks?.lightInterviewPrimaryE1?.modelLed;
  if (modelLed && turn.plan?.need_ids?.[0]!=="need:dc:DIR-DEF-QUESTION") {
    candidate=seedDecisionQuestionFact(candidate,input.statement,input.source_turn_id,input.now);
  }
  let openingFacts: AuthorizedVolunteeredEvidence[] = [];
  if (
    openingCapture.volunteered_evidence.length > 0 &&
    candidate.decision_context
  ) {
    const applied = applyLightInterviewOpeningVolunteeredEvidence({
      session: candidate,
      statement: input.statement,
      source_turn_id: input.source_turn_id,
      now: input.now,
      items: openingCapture.volunteered_evidence,
    });
    candidate = applied.session;
    openingFacts = applied.accepted;
  }

  candidate = rebaseBlueprintFromInitialTopicHypothesis(
    candidate,
    turn.understanding,
    input.now,
  );

  const inspected = candidate.decision_context
    ? await inspectLightInterviewDeliveryReadiness({
        session: candidate,
        now: input.now,
        persist_ok: true,
      })
    : null;
  const prerequisite=inspected && modelLed ? interviewPrerequisite(
    candidate,inspected.material_gap_need_ids,
  ) : undefined;
  async function inspectProposal() {
    const selected = turn.plan?.need_ids?.[0] ?? null;
    const structural = selected && evaluatePrimaryNeedStructuralEligibility({
      need_id: selected, blueprint: candidate.decision_blueprint, dc: candidate.decision_context,
    });
    const stillOpen = Boolean(selected && (!prerequisite || selected===prerequisite) && inspected?.can_send_another_ordinary_question &&
      structural && (structural.eligible
        ? lightInterviewNeedAllowedByCurrentGaps(selected, inspected.material_gap_need_ids)
        : await openingContextStillAskable({
            turn, session: candidate, selected, now: input.now,
            source: input.source_turn_id, failure: structural.reason, accepted: openingFacts,
            model: openingCapture.light_output as LightSpecialInterviewOutput | null,
          })));
    return {selected, structural, stillOpen};
  }
  let {selected, structural, stillOpen} = await inspectProposal();
  if (!stillOpen && openingCapture.repairPlan && inspected?.can_send_another_ordinary_question &&
      inspected.material_gap_need_ids.length && (turn.outcome === "planned" ||
        turn.outcome === "ask_authorization_rejected" || turn.outcome === "ready_no_question")) {
    const repaired = await openingCapture.repairPlan(candidate,prerequisite ? [prerequisite] : inspected.material_gap_need_ids);
    if (input.signal?.aborted) return candidateFailClosed(inbound,"aborted");
    if (repaired?.plan && repaired.authorized_question) {
      turn = repaired;
      candidate = repaired.session;
      ({selected, structural, stillOpen} = await inspectProposal());
    }
  }
  const authorized =
    selected && turn.plan?.question_text
      ? decideOrdinaryFormalAskAuthorization({
          selected_need_id: selected,
          formal_question: turn.plan.question_text,
          must_ask: (inspected?.material_gap_need_ids.length ?? 0) > 0,
          assessment:
            candidate.decision_understanding?.report_need_assessment?.items ?? [],
          blueprint: candidate.decision_blueprint,
          dc: candidate.decision_context ?? null,
        })
      : { authorize: false as const };
  const revalidationFailed = Boolean(selected) && (!stillOpen || !authorized.authorize);

  const persistReady =
    Boolean(candidate.decision_context) && Boolean(candidate.decision_blueprint);
  const formalRequired =
    inspected != null &&
    inspected.can_send_another_ordinary_question &&
    inspected.material_gap_need_ids.length > 0;
  const authorizedPlanOk =
    Boolean(turn.authorized_question) &&
    Boolean(turn.plan?.question_text) &&
    turn.authorized_question === turn.plan?.question_text &&
    stillOpen &&
    authorized.authorize === true;
  const plannedLegal =
    turn.outcome === "planned" &&
    persistReady &&
    Boolean(candidate.decision_understanding) &&
    authorizedPlanOk === true &&
    revalidationFailed !== true;
  const readyNoQuestionLegal =
    persistReady &&
    Boolean(candidate.decision_understanding) &&
    d1ProvesReadyNoQuestion({
      outcome: turn.outcome,
      authorized_question: turn.authorized_question,
      plan: turn.plan,
      inspected,
    }) &&
    formalRequired !== true;
  const businessOk = plannedLegal === true || readyNoQuestionLegal === true;

  if (businessOk !== true) {
    // A rejected proposal is not a failed model call. Keep only an independently
    // validated acknowledgment. No draft, choices, sent plan or readiness grant.
    const parsed = openingCapture.light_output as LightSpecialInterviewOutput | null;
    const lead = turn.model_response_text?.trim();
    if (turn.outcome === "planned" && revalidationFailed && persistReady &&
        turn.primary_partial?.natural_response === "validated" &&
        parsed?.opening_direct_choices && lead && lead === parsed.reply.trim() &&
        !/[?？؟]/u.test(lead) && !lead.includes(turn.plan!.question_text)) {
      const rejection = structural && !structural.eligible
        ? structural.reason : "opening_need_not_authorized_after_evidence";
      return {
        session: inbound, outcome: "ask_authorization_rejected",
        answer_event: null, understanding: null, plan: null, authorized_question: null,
        model_response_text: lead, suggested_replies: [],
        primary_partial: {...turn.primary_partial, post_dc_candidate_validation:"rejected", formal_ask:"rejected"},
        formal_ask_audit: turn.formal_ask_audit ? {
          ...turn.formal_ask_audit, stage:"need_resolution", status:"rejected", reason:rejection,
        } : undefined,
        ask_error: "business_result_illegal", understanding_model_status:"model_success",
        bootstrapped:false, bootstrap_error:"business_result_illegal",
      };
    }
    const parseFailed =
      turn.outcome === "understanding_model_failed" ||
      openingCapture.primary_parse_ok !== true;
    const reason =
      turn.outcome === "ask_authorization_rejected"
        ? (turn.ask_error ?? "ask_authorization_rejected")
        : parseFailed
          ? (turn.ask_error ?? "understanding_model_failed")
          : "business_result_illegal";
    return {
      session: inbound,
      outcome: parseFailed
        ? "understanding_model_failed"
        : turn.outcome === "ask_authorization_rejected"
          ? "ask_authorization_rejected"
          : "understanding_model_failed",
      answer_event: null,
      understanding: null,
      plan: null,
      authorized_question: null,
      persist_error: reason,
      ask_error: turn.ask_error ?? reason,
      understanding_model_status: "model_failed",
      bootstrapped: false,
      bootstrap_error: reason,
    };
  }

  const accepted = applyLightSpecialOpeningAcceptProtection({
    session: restoreLightSpecialOpeningAuthoritativeMessages({
      candidate,
      inbound,
    }),
    source_turn_id: input.source_turn_id,
    now: input.now,
  });
  const persistFn =
    input.test_hooks?.dcCollectPersist ?? persistDcLifecycleChange;
  const key = `dc_seed:m1r:${accepted.session_id}:${input.source_turn_id}`;
  try {
    const persisted = await persistFn(inbound, accepted, key);
    const persistOk = openingC1ReceiptProvesCommit({
      inbound,
      accepted,
      persisted,
      idempotency_key: key,
    });
    const decision = decideLightSpecialOpeningCommit({
      session: inbound,
      source_turn_id: input.source_turn_id,
      now: input.now,
      model_output: openingCapture.light_output,
      bootstrap_ok: true,
      primary_parse_ok: true,
      persist_ok: persistOk === true,
      business_ok: true,
      formal_question_required: formalRequired === true,
      authorized_plan_ok: authorizedPlanOk === true,
    });
    if (persistOk !== true || decision.action !== "accept") {
      return persistFailClosed(
        inbound,
        persisted.error ?? decision.reason ?? "persist_failed",
      );
    }
    const persistedDc = persisted.session.decision_context;
    if (!persistedDc) {
      return persistFailClosed(inbound, "persist_failed");
    }
    const session = {
      ...accepted,
      decision_context: persistedDc,
      decision_context_versions: persisted.session.decision_context_versions ?? [],
      decision_context_idempotency_keys:
        persisted.session.decision_context_idempotency_keys ?? [],
      control_plane: persisted.session.control_plane ?? accepted.control_plane,
      session_revision: persisted.session.session_revision,
      dc_write_revision: persisted.session.dc_write_revision,
    };
    if (modelLed && session.decision_understanding && session.decision_blueprint) {
      session.decision_understanding={...session.decision_understanding,
        readiness_progress:computeReadinessProgress({dc:persistedDc,blueprint:session.decision_blueprint})};
    }
    return {
      ...turn,
      session,
      understanding:session.decision_understanding ?? turn.understanding,
      bootstrapped: true,
      blueprint_scope_source:
        session.decision_blueprint?.scope_source ?? appliedInit.scope_source,
    };
  } catch (error) {
    return persistFailClosed(inbound, errorText(error), true);
  }
}

function applyBlueprintInit(
  session: POJUSessionState,
  statement: string,
  now: string,
  recompute: boolean,
  source_turn_id?: string,
  deferOpening = false,
): { session: POJUSessionState; scope_source: "catalog" | "starter_fallback" } {
  let current = withDecisionQuestion(session, statement, now);
  try {
    const bp = ensureDecisionBlueprint(current, {
      now,
      recompute_scope: recompute,
    });
    current = bp.session;
    if (!deferOpening) current = seedOpeningAssertedFacts(
      current,
      statement,
      source_turn_id ?? `open_${now}`,
      now,
      current.locked_output_locale ?? "zh",
    );
    if (!deferOpening) current = seedDecisionQuestionFact(
      current,
      statement,
      source_turn_id ?? `opening:${current.session_id}`,
      now,
    );
    // If Catalog path somehow left zero active dirs, controlled starter fallback.
    if (
      !(current.decision_context?.dirs ?? []).some(
        (d) => d.id_lifecycle === "active",
      )
    ) {
      current = attachStarterDirsFallback(current, now);
      const bp2 = ensureDecisionBlueprint(current, {
        now,
        recompute_scope: true,
      });
      current = bp2.session;
      return {
        session: current,
        scope_source: current.decision_blueprint?.scope_source ?? "starter_fallback",
      };
    }
    return {
      session: current,
      scope_source: bp.meta.scope_source,
    };
  } catch {
    current = attachStarterDirsFallback(current, now);
    const bp = ensureDecisionBlueprint(current, {
      now,
      recompute_scope: true,
    });
    let fallbackSession = bp.session;
    if (!deferOpening) fallbackSession = seedOpeningAssertedFacts(
      fallbackSession,
      statement,
      source_turn_id ?? `open_${now}`,
      now,
      fallbackSession.locked_output_locale ?? "zh",
    );
    if (!deferOpening) fallbackSession = seedDecisionQuestionFact(
      fallbackSession,
      statement,
      source_turn_id ?? `opening:${fallbackSession.session_id}`,
      now,
    );
    return {
      session: fallbackSession,
      scope_source: "starter_fallback",
    };
  }
}

/**
 * Brand-new session entry: create/persist draft DC + Catalog Blueprint + first adaptive plan.
 * Does NOT interpret `statement` as an answer to a prior investigate question
 * (that is the decision question / opening statement).
 */
export async function bootstrapFreshSessionMainLoop(input: {
  session: POJUSessionState;
  statement: string;
  source_turn_id: string;
  now: string;
  test_hooks?: import("./adaptive-turn").AdaptiveTurnTestHooks;
  locale?: string;
  signal?: AbortSignal;
}): Promise<FreshSessionBootstrapResult> {
  const statement = input.statement.trim();
  if (!statement) {
    return {
      session: input.session,
      outcome: "not_applicable_phase",
      answer_event: null,
      understanding: null,
      plan: null,
      authorized_question: null,
      persist_error: "empty_statement",
      bootstrapped: false,
      bootstrap_error: "empty_statement",
    };
  }

  let current = bindPersonalAnalysisProfile(ensureCollectingAgent({ ...input.session }, statement), input.now);
  let scope_source: "catalog" | "starter_fallback" = "catalog";

  const existing = current.decision_context;
  if (existing && (existing.status === "draft" || existing.status === "final")) {
    const applied = applyBlueprintInit(current, statement, input.now, false, input.source_turn_id);
    current = applied.session;
    scope_source = applied.scope_source;
    const turn = await runAdaptiveQuestionTurn({
      session: current,
      statement,
      source_turn_id: input.source_turn_id,
      now: input.now,
      init_only: true,
      test_hooks: input.test_hooks,
      locale: input.locale,
      signal: input.signal,
    });
    const session = rebaseBlueprintFromInitialTopicHypothesis(
      turn.session,
      turn.understanding,
      input.now,
    );
    return {
      ...turn,
      session,
      bootstrapped: false,
      blueprint_scope_source:
        session.decision_blueprint?.scope_source ?? scope_source,
    };
  }

  if (lightInterviewOpeningCandidateEnabled(input.test_hooks)) {
    return bootstrapLightInterviewOpeningCandidate({
      session: input.session,
      statement,
      source_turn_id: input.source_turn_id,
      now: input.now,
      test_hooks: input.test_hooks,
      locale: input.locale,
      signal: input.signal,
    });
  }

  const seeded = seedOpeningDraftDcOnSession(current, { now: input.now });
  if (!seeded.created && !seeded.session.decision_context) {
    return {
      session: current,
      outcome: "dc_persist_failed",
      answer_event: null,
      understanding: null,
      plan: null,
      authorized_question: null,
      persist_error: seeded.skipped_reason ?? "seed_failed",
      bootstrapped: false,
      bootstrap_error: seeded.skipped_reason ?? "seed_failed",
    };
  }

  // Catalog Blueprint scope BEFORE the single C1 write so first persist is complete.
  current = ensureCollectingAgent(seeded.session, statement);
  {
    const applied = applyBlueprintInit(current, statement, input.now, true, input.source_turn_id);
    current = applied.session;
    scope_source = applied.scope_source;
  }

  const key = `dc_seed:m1r:${current.session_id}:${input.source_turn_id}`;
  try {
    const persisted = await persistDc(input.session, current, key);
    if (!persisted.committed && persisted.error !== "idempotent_skip") {
      return {
        session: input.session,
        outcome: "dc_persist_failed",
        answer_event: null,
        understanding: null,
        plan: null,
        authorized_question: null,
        persist_error: persisted.error ?? "persist_failed",
        bootstrapped: false,
        bootstrap_error: persisted.error ?? "persist_failed",
      };
    }
    current = {
      ...current,
      ...persisted.session,
      decision_context:
        persisted.session.decision_context ?? current.decision_context,
      decision_context_versions:
        persisted.session.decision_context_versions ??
        current.decision_context_versions,
      decision_context_idempotency_keys:
        persisted.session.decision_context_idempotency_keys ??
        current.decision_context_idempotency_keys,
      control_plane: persisted.session.control_plane ?? current.control_plane,
      // Keep bootstrap phase / blueprint / messages — C1 restores DC authority only.
      agent_v2: current.agent_v2,
      decision_blueprint: current.decision_blueprint,
      messages: current.messages,
      session_revision: persisted.session.session_revision,
      dc_write_revision: persisted.session.dc_write_revision,
    };
  } catch (e) {
    return {
      session: input.session,
      outcome: "dc_persist_threw",
      answer_event: null,
      understanding: null,
      plan: null,
      authorized_question: null,
      persist_error: errorText(e),
      bootstrapped: false,
      bootstrap_error: errorText(e),
    };
  }

  // Re-apply collecting + Catalog Blueprint after C1 restore (DC wins; dirs must remain).
  current = ensureCollectingAgent(current, statement);
  {
    const applied = applyBlueprintInit(
      current,
      statement,
      input.now,
      !(current.decision_context?.dirs ?? []).some(
        (d) => d.id_lifecycle === "active",
      ),
      input.source_turn_id,
    );
    current = applied.session;
    scope_source = applied.scope_source;
  }

  const turn = await runAdaptiveQuestionTurn({
    session: current,
    // Keep statement for Understanding model context; init_only skips answer write.
    statement: statement,
    source_turn_id: input.source_turn_id,
    now: input.now,
    init_only: true,
    test_hooks: input.test_hooks,
    locale: input.locale,
    signal: input.signal,
  });
  const session = rebaseBlueprintFromInitialTopicHypothesis(
    turn.session,
    turn.understanding,
    input.now,
  );

  return {
    ...turn,
    session,
    bootstrapped: true,
    blueprint_scope_source:
      session.decision_blueprint?.scope_source ?? scope_source,
  };
}
