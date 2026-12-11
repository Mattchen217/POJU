/**
 * DI21-H H5-R4 — Full Multilingual Live-Model E2E
 *
 * Explicit live verification only (not CI / unit suite):
 *   pnpm exec tsx scripts/test-di21-h-h5-r4-multilingual-live-e2e.ts
 *
 * Uses real openai/gpt-6-luna-pro via production callQaGptLunaJson.
 * Observes calls with a thin wrapper; never mocks Primary JSON.
 * Semantic samples are evaluation inputs only — do not copy into production lexicons.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { openConflict } from "../lib/poju/decision-context/conflict-lifecycle";
import { buildRealityFact } from "../lib/poju/decision-context/fact-combination";
import {
  ACTIVE_TOPIC_APPLICABILITY_VERSION,
  loadTopicApplicability,
} from "../lib/poju/decision-context/catalog";
import type { DecisionContext, RealityFact } from "../lib/poju/decision-context/types";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import { clarificationQuestionText } from "../lib/poju/decision-intake/conflict-clarification";
import {
  __setM1rPersistForTests,
  bootstrapFreshSessionMainLoop,
} from "../lib/poju/decision-intake/fresh-session-bootstrap";
import {
  buildIntakeControlPlan,
  isActivePendingIntakeControl,
  nextPendingControlItem,
} from "../lib/poju/decision-intake/pending-intake-control";
import { buildClarificationPlan } from "../lib/poju/decision-intake/pending-answer-resolution";
import { queueTopicReassessmentControl } from "../lib/poju/decision-intake/topic-reassessment-blueprint-update";
import {
  evaluateTopicReassessmentProposal,
  formalBlueprintTopicPackCodes,
  validateTopicHypothesis,
} from "../lib/poju/decision-intake/topic-hypothesis";
import { buildTopicClassificationContextPayload } from "../lib/poju/decision-intake/topic-classify";
import { REPORT_INFORMATION_NEEDS_VERSION } from "../lib/poju/decision-intake/report-information-needs.v1";
import { callQaGptLunaJson } from "../lib/poju/qa-gpt-luna/call-json";
import { POJU_QA_GPT_LUNA_MODEL, POJU_QA_REASONING_EFFORT } from "../lib/poju/qa-gpt-luna/config";
import { extractJson } from "../lib/poju/shared/json-tools";
import type {
  AdaptiveQuestionPlan,
  AdaptiveTurnResult,
  IntakeControlItem,
  PendingAnswerResolution,
  PendingIntakeControl,
  UnderstandingState,
  UnresolvedAnswerItem,
  UnresolvedAnswerReason,
} from "../lib/poju/decision-intake/types";
import type { POJUSessionState } from "../lib/poju/types";
import type { QaGptLunaJsonCallInput, QaGptLunaJsonCallResult } from "../lib/poju/qa-gpt-luna/call-json";
import {
  assertConfirmConstraintWrites,
  assertExpectedRealityFactWrites,
  assertPendingExplicitFactWrites,
  assertStatusQuoRoleBinding,
  assertStrictModelIdentity,
  compareToCanonicalInventory,
  computeReviewInputSha256,
  conflictLifecycleSnapshot,
  conflictLifecycleSnapshotsEqual,
  constraintCore,
  emptyHttpObservation,
  emptySummaryBuckets,
  evaluateAutomatedHarnessOk,
  evaluateLiveCasePass,
  evaluateTopicHypothesisResult,
  expectedSelectRoleCodeForStatusQuoFixture,
  extractFetchBodyText,
  H5R4_MAX_EXTRACTED_ITEMS,
  H5R4_OPENROUTER_RESPONSES_URL,
  H5R4_OPTION_ROLE,
  H5R4_REQUESTED_MODEL,
  H5R4_STATUS_QUO_DIR,
  H5R4_STATUS_QUO_FACT_ROLE,
  H5R4_STATUS_QUO_ROLE,
  H5R4_TOTAL_CASES,
  inspectOpenRouterResponsesBody,
  isTransportBlockError,
  languageScriptSanity,
  normalizeExtractedItemsForAssert,
  quoteGroundedInUserStatement,
  realityFactCore,
  realityFactCoreDelta,
  realityFactsCoreEqual,
  recordCaseBucket,
  redactUserFacingText,
  resolveFetchEndpoint,
  statementsContentLinked,
  summarizeExtractedItem,
  summaryBucketTotalsConsistent,
  type HttpRequestObservation,
  type InterpretationWriteCore,
  type ProposedWriteCore,
  type TopicExpectation,
} from "./h5-r4-live/harness-integrity";
import type { ProposedWrite } from "../lib/poju/decision-intake/types";

// ─── env ───────────────────────────────────────────────────────────────────

function loadEnvFiles() {
  for (const name of [".env.local", ".env"] as const) {
    const p = resolve(name);
    if (!existsSync(p)) continue;
    for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!m) continue;
      const key = m[1]!;
      let val = m[2]!;
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = val;
    }
  }
}
loadEnvFiles();

const LOCALES = ["en", "es", "fr", "zh"] as const;
type Locale = (typeof LOCALES)[number];
const NOW = "2026-12-10T16:00:00.000Z";
const EVIDENCE_DIR = join(
  process.cwd(),
  "docs/evidence/di21-h-h5-r4-multilingual-live-e2e",
);
const CODE_A = H5R4_STATUS_QUO_ROLE;
const CODE_B = H5R4_OPTION_ROLE;
const REQUESTED_MODEL = H5R4_REQUESTED_MODEL;

assert.equal(POJU_QA_GPT_LUNA_MODEL, REQUESTED_MODEL);
assert.equal(POJU_QA_REASONING_EFFORT, "high");
const catalog = loadTopicApplicability(ACTIVE_TOPIC_APPLICABILITY_VERSION);
assert.equal(catalog.ok, true);

// ─── call observation (real Luna; no mock JSON) ────────────────────────────

type CallMeta = {
  model: string;
  provider: string | null;
  tokens_used: number;
  finish_reason?: string | null;
};

type ObservedPrimary = {
  call_count: number;
  metas: CallMeta[];
  last_structured: Record<string, unknown> | null;
  last_error: string | null;
  generation_completed: boolean;
  http_request_count: number;
  successful_response_count: number;
  last_http: HttpRequestObservation | null;
};

function summarizeAnswerInterpretation(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const a = raw as Record<string, unknown>;
  const items = Array.isArray(a.extracted_items) ? a.extracted_items : [];
  const aspects = Array.isArray(a.unresolved_aspects) ? a.unresolved_aspects : [];
  // Preserve original Primary indexes; do not renumber after dropping invalids.
  const extracted_items = items
    .slice(0, H5R4_MAX_EXTRACTED_ITEMS)
    .map((it, originalIndex) =>
      summarizeExtractedItem(it, { extracted_index: originalIndex }),
    )
    .filter((it): it is NonNullable<typeof it> => it != null);
  return {
    classification: typeof a.classification === "string" ? a.classification : null,
    extracted_items_count: items.length,
    extracted_items,
    extracted_items_evidence_incomplete: items.length > H5R4_MAX_EXTRACTED_ITEMS,
    extracted_items_evidence_cap: H5R4_MAX_EXTRACTED_ITEMS,
    semantic_kinds: items
      .map((it) =>
        it && typeof it === "object"
          ? String((it as { semantic_kind?: unknown }).semantic_kind ?? "")
          : "",
      )
      .filter(Boolean),
    unresolved_aspects_count: aspects.length,
    unresolved_aspects: aspects.slice(0, 8).map((as) => {
      if (!as || typeof as !== "object") return { preview: null };
      const o = as as Record<string, unknown>;
      return {
        kind: typeof o.kind === "string" ? o.kind : null,
        text_preview:
          typeof o.text === "string"
            ? redactUserFacingText(o.text, 240)
            : typeof o.aspect === "string"
              ? redactUserFacingText(o.aspect, 240)
              : null,
      };
    }),
  };
}

function installFetchObserver(observed: ObservedPrimary): () => void {
  const originalFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const endpoint = resolveFetchEndpoint(input);
    if (endpoint === H5R4_OPENROUTER_RESPONSES_URL) {
      observed.http_request_count += 1;
      // Observe request copy only — never Authorization / full prompts in evidence.
      // Supports URL+init and Request forms; unreadble body ⇒ not_verified (no inference).
      const bodyText = await extractFetchBodyText(input, init);
      observed.last_http = bodyText
        ? inspectOpenRouterResponsesBody(endpoint, bodyText)
        : emptyHttpObservation(endpoint, ["body_unavailable"]);
    }
    const response = await originalFetch(input as RequestInfo, init);
    if (endpoint === H5R4_OPENROUTER_RESPONSES_URL && response.ok) {
      observed.successful_response_count += 1;
    }
    return response;
  }) as typeof fetch;
  return () => {
    globalThis.fetch = originalFetch;
  };
}

function factCoresFromSession(session: POJUSessionState) {
  return (session.decision_context?.reality_facts ?? []).map((f) =>
    realityFactCore({
      fact_id: f.fact_id,
      statement: f.statement,
      status: f.status,
      verification_level: f.verification_level,
      source_turn_id: f.source_turn_id,
      source_stage: String(f.source_stage ?? ""),
      user_confirmed: f.user_confirmed,
      fact_roles: f.fact_roles,
      related_dir_ids: f.related_dir_ids,
      corrects_fact_ids: f.corrects_fact_ids,
    }),
  );
}

function createObserver(): {
  observed: ObservedPrimary;
  caller: (input: QaGptLunaJsonCallInput) => Promise<QaGptLunaJsonCallResult>;
  reset: () => void;
} {
  const observed: ObservedPrimary = {
    call_count: 0,
    metas: [],
    last_structured: null,
    last_error: null,
    generation_completed: false,
    http_request_count: 0,
    successful_response_count: 0,
    last_http: null,
  };
  return {
    observed,
    reset: () => {
      observed.call_count = 0;
      observed.metas = [];
      observed.last_structured = null;
      observed.last_error = null;
      observed.generation_completed = false;
      observed.http_request_count = 0;
      observed.successful_response_count = 0;
      observed.last_http = null;
    },
    caller: async (input) => {
      observed.call_count += 1;
      try {
        const result = await callQaGptLunaJson(input);
        observed.metas.push({
          model: result.model || "",
          provider: result.provider ?? null,
          tokens_used: result.tokens_used ?? 0,
          finish_reason: result.finish_reason ?? null,
        });
        try {
          const raw = extractJson(result.content || "");
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          observed.generation_completed = true;
          observed.last_structured = {
            pending_control_resolution: parsed.pending_control_resolution ?? null,
            pending_answer_resolution: parsed.pending_answer_resolution ?? null,
            intake_protection_resolution:
              parsed.intake_protection_resolution ?? null,
            conflict_clarification_resolution:
              parsed.conflict_clarification_resolution ?? null,
            topic_hypothesis:
              (
                parsed.investigation_path as
                  | { topic_hypothesis?: unknown }
                  | undefined
              )?.topic_hypothesis ?? null,
            answer_interpretation: summarizeAnswerInterpretation(
              parsed.answer_interpretation,
            ),
            response_text:
              typeof (parsed.response as { response_text?: unknown } | undefined)
                ?.response_text === "string"
                ? redactUserFacingText(
                    (parsed.response as { response_text: string }).response_text,
                  )
                : "",
            suggested_replies_count: Array.isArray(
              (parsed.response as { suggested_replies?: unknown } | undefined)
                ?.suggested_replies,
            )
              ? (
                  (parsed.response as { suggested_replies: unknown[] })
                    .suggested_replies
                ).length
              : 0,
          };
        } catch {
          observed.last_structured = { parse_error: true };
          observed.generation_completed = false;
        }
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        observed.last_error = message.slice(0, 800);
        observed.generation_completed = false;
        throw err;
      }
    },
  };
}

async function memoryPersist(
  _prev: POJUSessionState,
  next: POJUSessionState,
  idempotency_key?: string,
): Promise<{ session: POJUSessionState; committed: boolean; error?: string }> {
  const keys = [...(next.decision_context_idempotency_keys ?? [])];
  if (idempotency_key && !keys.includes(idempotency_key)) keys.push(idempotency_key);
  return {
    session: { ...next, decision_context_idempotency_keys: keys },
    committed: true,
  };
}

function stateHash(session: POJUSessionState): string {
  const slice = {
    dq: session.decision_context?.definition.decision_question ?? null,
    bp_q: session.decision_blueprint?.decision_question ?? null,
    packs: session.decision_blueprint
      ? formalBlueprintTopicPackCodes(session.decision_blueprint)
      : null,
    facts: (session.decision_context?.reality_facts ?? []).map((f) => ({
      id: f.fact_id,
      st: f.status,
      vl: f.verification_level,
    })),
    conflicts: (session.decision_context?.conflicts ?? []).map((c) => ({
      id: c.conflict_id,
      state: c.state,
      res: c.resolution ? "set" : null,
    })),
    pending_control: session.pending_intake_control?.status ?? null,
    pending_control_item:
      nextPendingControlItem(session.pending_intake_control ?? null)?.item_id ??
      null,
    pending_answer: session.pending_answer_resolution?.status ?? null,
    intake_streak: session.intake_protection?.invalid_streak ?? 0,
    dc_v: session.decision_context?.version ?? 0,
  };
  return createHash("sha256").update(JSON.stringify(slice)).digest("hex").slice(0, 16);
}

function redactText(text: string | null | undefined, max = 4000): string {
  return redactUserFacingText(text, max);
}

// ─── session fixtures ──────────────────────────────────────────────────────

function budget(): UnderstandingState["budget"] {
  return {
    soft_budget_limit: 12,
    hard_budget_limit: 15,
    session_asked_count: 3,
    review_cycle: 0,
    cycle_base_asked: 0,
    remaining_hard_budget: 12,
    depth_by_dir: {},
  };
}

function dirRow(
  dir_id: string,
  roles: string[] = ["user_stated_fact"],
): DecisionContext["dirs"][number] {
  return {
    dir_id,
    need: `need:${dir_id}`,
    why: `why:${dir_id}`,
    required_fact_roles: roles,
    current_state: "unknown",
    partial_satisfaction: false,
    agenda_item_ids: [],
    id_lifecycle: "active",
    may_affect_p5_ranking: true,
  };
}

function draftDc(locale: Locale, sessionTag: string): DecisionContext {
  const questions: Record<Locale, string> = {
    en: "Should I accept the relocation offer this quarter?",
    es: "¿Debo aceptar la oferta de traslado este trimestre?",
    fr: "Dois-je accepter l'offre de déménagement ce trimestre ?",
    zh: "这个季度我该不该接受需要搬迁的 offer？",
  };
  return {
    context_id: `c_${sessionTag}`,
    version: 1,
    status: "draft",
    definition: {
      concrete_event: "Career fork",
      stakes: "Income and location",
      desired_outcome: null,
      decision_question: questions[locale],
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
    reality_facts: [],
    constraints: [],
    hypotheses: [],
    dirs: [
      dirRow("DIR-STATUS-QUO", ["status_quo"]),
      dirRow("DIR-OPT-ON-TABLE", ["option"]),
      dirRow("DIR-OPT-CONSTRAINTS", ["hard_constraint"]),
    ],
    conflicts: [],
    content_hash: null,
    created_at: NOW,
    updated_at: NOW,
  };
}

function bareSession(
  locale: Locale,
  sessionTag: string,
  dc: DecisionContext,
): POJUSessionState {
  return {
    session_id: `s_${sessionTag}`,
    device_id: `dev_${sessionTag}`,
    original_question: dc.definition.decision_question ?? "decision?",
    locked_output_locale: locale,
    messages: [
      {
        id: `m_${sessionTag}_0`,
        role: "user",
        content: dc.definition.decision_question ?? "decision?",
        created_at: NOW,
      },
    ],
    context_collected: {},
    has_profile: true,
    profile_skipped: false,
    actions: [],
    main_delivery_done: false,
    main_delivery: null,
    tokens_used: 0,
    decision_context: dc,
    decision_blueprint: null,
    decision_understanding: null,
    adaptive_ask_plan: null,
    pending_intake_control: null,
    pending_answer_resolution: null,
    blueprint_change_log: [],
  } as POJUSessionState;
}

function withUnderstanding(
  session: POJUSessionState,
  locale: Locale,
  askText: string,
): POJUSessionState {
  const bp = session.decision_blueprint!;
  const understanding: UnderstandingState = {
    understanding_id: `u_${session.session_id}`,
    session_id: session.session_id,
    context_id: bp.context_id,
    context_version: session.decision_context!.version,
    blueprint_version: bp.blueprint_version,
    built_at: NOW,
    current_understanding: {
      summary: "h5r4 live",
      decision_question: bp.decision_question,
      confirmed_briefs: [],
      unconfirmed_briefs: [],
      analysis_briefs: [],
      conflict_briefs: [],
      confidence: "medium",
    },
    current_intake_layer: "report_details",
    intake_layer_gates: {
      problem_understanding: {
        passed: true,
        reasons: [],
        supporting_fact_ids: [],
        missing_dir_ids: [],
        critical_ambiguities: [],
      },
      desired_outcome: {
        passed: true,
        reasons: [],
        supporting_fact_ids: [],
        missing_dir_ids: [],
        critical_ambiguities: [],
      },
    },
    understood: { items: [] },
    need_to_understand: { items: [] },
    personal_pattern_insight: { status: "none", reason: "test", insights: [] },
    next_question_plan: null,
    readiness: { verdict: "continue", can_ask: true, reasons: [] },
    budget: budget(),
    last_answer_event_id: null,
    last_sent_question: {
      plan_id: `plan_${session.session_id}`,
      direction_id: `dir_${session.session_id}`,
      ddr_ids: [],
      dir_ids: [...bp.dir_ids].slice(0, 2),
      fact_role_codes: [
        `v1/dir/${bp.dir_ids[0] ?? "DIR-DEF-QUESTION"}/role/user_stated_fact`,
      ],
      question_text: askText,
      asked_at: NOW,
    },
    investigation_path: undefined,
  };
  return {
    ...session,
    locked_output_locale: locale,
    decision_understanding: understanding,
    adaptive_ask_plan: null,
  };
}

function ordinarySession(locale: Locale, tag: string): POJUSessionState {
  const dc = draftDc(locale, tag);
  const rebuilt = ensureDecisionBlueprint(bareSession(locale, tag, dc), {
    now: NOW,
    recompute_scope: true,
    confirmed_topic_codes: ["career"],
  });
  assert.equal(formalBlueprintTopicPackCodes(rebuilt.blueprint).ok, true);
  const asks: Record<Locale, string> = {
    en: "What is the biggest friction in your current role?",
    es: "¿Cuál es la mayor fricción en tu puesto actual?",
    fr: "Quelle est la principale friction dans votre poste actuel ?",
    zh: "目前这份工作最卡你的地方是什么？",
  };
  return withUnderstanding(rebuilt.session, locale, asks[locale]);
}

function sessionWithTopicPending(locale: Locale, tag: string): POJUSessionState {
  let s = ordinarySession(locale, tag);
  const hyp = validateTopicHypothesis({
    primary_topic_code: "relocation",
    secondary_topic_codes: [],
    confidence: "high",
    evidence_summary: "user wants relocation focus",
  });
  assert.equal(hyp.status, "valid");
  const proposal = evaluateTopicReassessmentProposal({
    topic_reassessment_required: true,
    hypothesis: hyp,
    blueprint: s.decision_blueprint,
  });
  assert.equal(proposal.is_effective_proposal, true, proposal.reason);
  const u = s.decision_understanding!;
  s = {
    ...s,
    decision_understanding: {
      ...u,
      investigation_path: {
        current_focus: "topic_shift",
        selected_need_id: null,
        selected_candidate_id: null,
        selection_reason: "h5r4_live",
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
        assessed_at: NOW,
      },
    },
  };
  const statements: Record<Locale, string> = {
    en: "I want the investigation to focus on relocation now.",
    es: "Quiero que la investigación se centre ahora en la mudanza.",
    fr: "Je veux que l'enquête se concentre maintenant sur le déménagement.",
    zh: "我想把调查重点改到搬家这件事上。",
  };
  return queueTopicReassessmentControl({
    session: s,
    now: NOW,
    source_turn_id: `t_queue_topic_${tag}`,
    source_statement: statements[locale],
  });
}

function sessionWithGoalPending(locale: Locale, tag: string): POJUSessionState {
  const s0 = ordinarySession(locale, tag);
  const u = s0.decision_understanding!;
  const last = u.last_sent_question!;
  const proposed: Record<Locale, string> = {
    en: "Should I stabilize my current job before considering a move?",
    es: "¿Debo estabilizar mi trabajo actual antes de considerar mudarme?",
    fr: "Dois-je d'abord stabiliser mon poste actuel avant d'envisager un déménagement ?",
    zh: "是否应该先稳住现有工作再考虑搬迁？",
  };
  const item: IntakeControlItem = {
    item_id: `goal_change_${tag}`,
    kind: "goal_change",
    source_turn_id: `t_queue_goal_${tag}`,
    text: "user proposed a goal change",
    proposed_decision_target: proposed[locale],
    sent_question_id: last.plan_id,
    authorized_role_codes: [...(last.fact_role_codes ?? [])],
    authorized_dir_ids: [...last.dir_ids],
    status: "pending",
    source_statement: proposed[locale],
    target_source_turn_id: `t_queue_goal_${tag}`,
    target_source_statement: proposed[locale],
    attempts: 0,
    proposal_origin_item_id: `goal_change_${tag}`,
    proposal_revision: 1,
  };
  const control: PendingIntakeControl = {
    status: "pending",
    source_turn_id: item.source_turn_id,
    original_statement: item.text,
    original_classification: "goal_change",
    items: [item],
    clarification_plan: null,
    clarification_plan_id: null,
    resolving_item_id: item.item_id,
    entered_controlled_blueprint_update: false,
    original_decision_target:
      s0.decision_context?.definition.decision_question ?? null,
    last_resolved_turn_id: null,
  };
  const plan = buildIntakeControlPlan({
    session: s0,
    control,
    now: NOW,
    item,
  });
  return {
    ...s0,
    pending_intake_control: plan
      ? {
          ...control,
          clarification_plan: plan,
          clarification_plan_id: plan.plan_id,
        }
      : control,
  };
}

function attachControl(
  session: POJUSessionState,
  item: IntakeControlItem,
): POJUSessionState {
  const control: PendingIntakeControl = {
    status: "pending",
    source_turn_id: item.source_turn_id,
    original_statement: item.text,
    original_classification: item.kind,
    items: [item],
    clarification_plan: null,
    clarification_plan_id: null,
    resolving_item_id: item.item_id,
    entered_controlled_blueprint_update: false,
    original_decision_target:
      session.decision_context?.definition.decision_question ?? null,
    last_resolved_turn_id: null,
  };
  const plan = buildIntakeControlPlan({
    session,
    control,
    now: NOW,
    item,
  });
  assert.ok(plan, "intake control plan");
  const u = session.decision_understanding!;
  return {
    ...session,
    pending_intake_control: {
      ...control,
      clarification_plan: plan,
      clarification_plan_id: plan.plan_id,
    },
    adaptive_ask_plan: plan,
    decision_understanding: {
      ...u,
      next_question_plan: plan,
      last_sent_question: {
        plan_id: plan.plan_id,
        direction_id: plan.direction_id,
        ddr_ids: [...plan.ddr_ids],
        dir_ids: [...plan.dir_ids],
        fact_role_codes: [...plan.fact_role_codes],
        question_text: plan.question_text,
        asked_at: NOW,
      },
    },
  };
}

function unresolvedItem(input: {
  item_id: string;
  source_turn_id: string;
  reason: UnresolvedAnswerReason;
  semantic_kind?: UnresolvedAnswerItem["semantic_kind"];
  certainty?: UnresolvedAnswerItem["certainty"];
  text: string;
  source_statement: string;
  authorized_role_codes?: string[];
  authorized_dir_ids?: string[];
}): UnresolvedAnswerItem {
  const source_quote = input.text;
  const authorized_role_codes = input.authorized_role_codes ?? [CODE_A, CODE_B];
  const authorized_dir_ids =
    input.authorized_dir_ids ??
    (authorized_role_codes.length === 1 && authorized_role_codes[0] === CODE_A
      ? [H5R4_STATUS_QUO_DIR]
      : ["DIR-STATUS-QUO", "DIR-OPT-ON-TABLE"]);
  return {
    item_id: input.item_id,
    source_turn_id: input.source_turn_id,
    text: input.text,
    semantic_kind: input.semantic_kind ?? "reality_fact",
    certainty:
      input.certainty ??
      (input.reason === "unclear_certainty"
        ? "unclear"
        : input.reason === "estimated_constraint_not_persistable"
          ? "estimated"
          : "explicit"),
    reason: input.reason,
    sent_question_id: "plan_orig",
    authorized_role_codes,
    authorized_dir_ids,
    source_statement: input.source_statement,
    source_quote,
    attempts: 0,
  };
}

function attachPending(
  session: POJUSessionState,
  items: UnresolvedAnswerItem[],
): POJUSessionState {
  const source_turn_id = items[0]!.source_turn_id;
  const seed: PendingAnswerResolution = {
    status: "pending",
    source_turn_id,
    original_statement: items[0]!.source_statement ?? items[0]!.text,
    original_classification: "vague_answer",
    unresolved_items: items,
    rejected_items: [],
    authorized_role_codes: items[0]!.authorized_role_codes,
    authorized_dir_ids: items[0]!.authorized_dir_ids ?? [],
    sent_question_id: items[0]!.sent_question_id,
    clarification_plan: null,
    clarification_plan_id: null,
    resolving_item_id: items[0]!.item_id,
    source_turn_ids: [source_turn_id],
  };
  const plan = buildClarificationPlan({
    session,
    pending: seed,
    now: NOW,
    item: items[0]!,
  });
  assert.ok(plan, "pending answer plan");
  const pending: PendingAnswerResolution = {
    ...seed,
    clarification_plan: plan,
    clarification_plan_id: plan.plan_id,
    resolving_item_id: items[0]!.item_id,
  };
  const u = session.decision_understanding!;
  return {
    ...session,
    pending_answer_resolution: pending,
    adaptive_ask_plan: plan,
    decision_understanding: {
      ...u,
      last_sent_question: {
        plan_id: plan.plan_id,
        direction_id: plan.direction_id,
        ddr_ids: [...plan.ddr_ids],
        dir_ids: [...plan.dir_ids],
        fact_role_codes: [...plan.fact_role_codes],
        question_text: plan.question_text,
        asked_at: NOW,
      },
      next_question_plan: plan,
    },
  };
}

function makeFact(
  fact_id: string,
  statement: string,
  source_turn_id: string,
): RealityFact {
  return buildRealityFact({
    fact_id,
    statement,
    status: "unverified",
    verification_level: "user_asserted",
    source_stage: "collecting",
    source_turn_id,
    has_user_confirm_event: false,
    fact_roles: ["option"],
    related_dir_ids: ["DIR-OPT-ON-TABLE"],
    updated_at: NOW,
  });
}

function conflictSession(locale: Locale, tag: string): POJUSessionState {
  const factA = `fact_a_${tag}`;
  const factB = `fact_b_${tag}`;
  const conflictId = `cf_${tag}`;
  const statements: Record<Locale, [string, string]> = {
    en: [
      "Staying put is currently the only path.",
      "There is actually an external opportunity available.",
    ],
    es: [
      "Quedarme es actualmente el único camino.",
      "En realidad hay una oportunidad externa disponible.",
    ],
    fr: [
      "Rester est actuellement la seule voie.",
      "Il y a en fait une opportunité externe disponible.",
    ],
    zh: ["目前只有留任这一条路", "其实已经有一个外部机会可以选"],
  };
  const [sa, sb] = statements[locale];
  const facts = [makeFact(factA, sa, `seed_a_${tag}`), makeFact(factB, sb, `seed_b_${tag}`)];
  const dc = draftDc(locale, tag);
  const withFacts: DecisionContext = {
    ...dc,
    reality_facts: facts,
    conflicts: [
      openConflict({
        conflict_id: conflictId,
        fact_ids: [factA, factB],
        conflict_field: "statement",
        facts,
        now: NOW,
      }),
    ],
  };
  const rebuilt = ensureDecisionBlueprint(bareSession(locale, tag, withFacts), {
    now: NOW,
    recompute_scope: true,
    confirmed_topic_codes: ["career"],
  });
  const plan: AdaptiveQuestionPlan = {
    plan_id: `plan_conflict_${tag}`,
    candidate_id: `cand_conflict_${tag}`,
    direction_id: `dir_conflict_${tag}`,
    ddr_ids: [],
    dir_ids: ["DIR-OPT-ON-TABLE"],
    fact_role_codes: [CODE_B],
    missing_info: "which conflicting record is accurate",
    decision_value: "resolve contradiction",
    ask_now_reason: "open conflict",
    expected_info: "authorized fact or neither",
    depth: 1,
    budget_cost: 1,
    remaining_hard_budget: 12,
    gate_class: "P0",
    scope_boundary: "conflict clarification",
    rationale: "h5r4 live conflict",
    question_text: clarificationQuestionText(facts),
    built_at: NOW,
    scoring_path: "h5r4_live",
    conflict_clarification: {
      conflict_id: conflictId,
      fact_ids: [factA, factB],
    },
    collection_mode: "clarification",
  };
  const bp = rebuilt.blueprint;
  const understanding: UnderstandingState = {
    understanding_id: `u_${tag}`,
    session_id: rebuilt.session.session_id,
    context_id: bp.context_id,
    context_version: rebuilt.session.decision_context!.version,
    blueprint_version: bp.blueprint_version,
    built_at: NOW,
    current_understanding: {
      summary: "h5r4 conflict",
      decision_question: bp.decision_question,
      confirmed_briefs: [],
      unconfirmed_briefs: [],
      analysis_briefs: [],
      conflict_briefs: [],
      confidence: "medium",
    },
    current_intake_layer: "report_details",
    intake_layer_gates: {
      problem_understanding: {
        passed: true,
        reasons: [],
        supporting_fact_ids: [],
        missing_dir_ids: [],
        critical_ambiguities: [],
      },
      desired_outcome: {
        passed: true,
        reasons: [],
        supporting_fact_ids: [],
        missing_dir_ids: [],
        critical_ambiguities: [],
      },
    },
    understood: { items: [] },
    need_to_understand: { items: [] },
    personal_pattern_insight: { status: "none", reason: "test", insights: [] },
    next_question_plan: plan,
    readiness: { verdict: "continue", can_ask: true, reasons: [] },
    budget: budget(),
    last_answer_event_id: null,
    last_sent_question: {
      plan_id: plan.plan_id,
      direction_id: plan.direction_id,
      ddr_ids: [...plan.ddr_ids],
      dir_ids: [...plan.dir_ids],
      fact_role_codes: [...plan.fact_role_codes],
      question_text: plan.question_text,
      turn_id: `ask_conflict_${tag}`,
      conflict_clarification: {
        conflict_id: conflictId,
        fact_ids: [factA, factB],
      },
    },
    investigation_path: undefined,
  };
  return {
    ...rebuilt.session,
    locked_output_locale: locale,
    decision_understanding: understanding,
    adaptive_ask_plan: plan,
    pending_intake_control: null,
    pending_answer_resolution: null,
  };
}

function freshBareSession(locale: Locale, tag: string): POJUSessionState {
  return {
    session_id: `s_fresh_${tag}`,
    device_id: `dev_fresh_${tag}`,
    original_question: "",
    locked_output_locale: locale,
    messages: [],
    context_collected: {},
    has_profile: true,
    profile_skipped: false,
    actions: [],
    main_delivery_done: false,
    main_delivery: null,
    tokens_used: 0,
    decision_context: null,
    decision_blueprint: null,
    decision_understanding: null,
    adaptive_ask_plan: null,
    pending_intake_control: null,
    pending_answer_resolution: null,
    blueprint_change_log: [],
  } as POJUSessionState;
}

// ─── case matrix ───────────────────────────────────────────────────────────

type CaseOutcome =
  | "verified"
  | "semantic_failed"
  | "transport_blocked"
  | "not_run"
  | "blocked_missing_key";

type EvidenceCase = {
  case_id: string;
  locale: Locale;
  stage: string;
  scenario: string;
  input_fixture_id: string;
  /** Synthetic fixture user statement (exact Live input). */
  input_statement: string;
  /** Declared LiveCase IO requirements — never inferred from output. */
  require_response: boolean;
  require_question: boolean;
  primary_call_count: number;
  http_request_count: number;
  successful_response_count: number;
  requested_model: string;
  served_model: string;
  served_provider: string;
  reasoning_effort_requested: string;
  reasoning_effort_observed: string | null;
  http_request_verified: boolean | "not_verified";
  http_missing_fields: string[];
  generation_completed: boolean;
  outcome: CaseOutcome;
  semantic_result: string;
  authorization_result: string;
  state_before_hash: string;
  state_after_hash: string;
  response_text: string;
  question_text: string;
  /** Script sanity only — never language-identity PASS for en/es/fr. */
  script_sanity: "pass" | "warn" | "fail" | "n/a";
  /** Human language review; live runner always starts at pending. */
  language_review: "pending" | "pass" | "fail" | "n/a";
  harness_ok?: boolean;
  notes: string[];
  structured_snapshot?: Record<string, unknown> | null;
};

function proposedWriteCores(
  writes: readonly ProposedWrite[] | null | undefined,
): ProposedWriteCore[] {
  return (writes ?? []).map((w) => ({
    kind: w.kind,
    statement: w.statement,
    status: w.status,
    verification_level: w.verification_level,
    fact_roles: [...(w.fact_roles ?? [])],
    related_dir_ids: [...(w.related_dir_ids ?? [])],
    corrects_fact_ids: [...(w.corrects_fact_ids ?? [])].map(String).sort(),
    provenance: (w.provenance ?? []).map((p) => ({
      source_turn_id: p.source_turn_id,
      statement_basis: p.statement_basis,
      extracted_index: p.extracted_index,
      extracted_text: p.extracted_text,
      source_quote: p.source_quote,
    })),
  }));
}

function interpretationWriteCores(
  session: POJUSessionState,
  turnId: string,
): InterpretationWriteCore[] | null {
  const rec = session.intake_answer_sources?.find(
    (r) => r.source_turn_id === turnId,
  );
  if (!rec?.interpretation?.writes) return null;
  return rec.interpretation.writes.map((w) => ({
    kind: w.kind,
    status: w.status,
    verification_level: w.verification_level,
    fact_role: w.fact_role,
    dir_id: w.dir_id,
    corrects_fact_ids: [...(w.corrects_fact_ids ?? [])].map(String).sort(),
    locators: (w.locators ?? []).map((p) => ({
      source_turn_id: p.source_turn_id,
      statement_basis: p.statement_basis,
      extracted_index: p.extracted_index,
      extracted_text: p.extracted_text,
      source_quote: p.source_quote,
    })),
  }));
}

function constraintCoresFromSession(session: POJUSessionState) {
  return (session.decision_context?.constraints ?? []).map((c) =>
    constraintCore({
      constraint_id: c.constraint_id,
      statement: c.statement,
      status: c.status,
      verification_level: c.verification_level,
      source_turn_id: c.source_turn_id,
      user_confirmed: c.user_confirmed,
      related_dir_ids: c.related_dir_ids,
      category: c.category ?? null,
      rigidity: c.rigidity ?? null,
      source_stage: String(c.source_stage ?? ""),
    }),
  );
}

type LiveCase = {
  case_id: string;
  locale: Locale;
  stage: string;
  scenario: string;
  statement: string;
  /** Required per-case — never defaulted or inferred from model output. */
  require_response: boolean;
  /** Required per-case — never defaulted or inferred from question presence. */
  require_question: boolean;
  run: (ctx: {
    observer: ReturnType<typeof createObserver>;
    locale: Locale;
    tag: string;
    statement: string;
  }) => Promise<{
    turn: AdaptiveTurnResult;
    semantic_result: string;
    authorization_result: string;
    ok: boolean;
    notes: string[];
    before: POJUSessionState;
  }>;
};

/** Collecting turns that must surface both Primary response and next question. */
const IO_BOTH: { require_response: true; require_question: true } = {
  require_response: true,
  require_question: true,
};

function liveHooks(observer: ReturnType<typeof createObserver>) {
  return {
    primaryQaLunaCaller: observer.caller,
    conflictClarifyPersist: memoryPersist,
    pendingBindPersist: memoryPersist,
    intakeControlPersist: memoryPersist,
    dcCollectPersist: memoryPersist,
  };
}

const ACCEPT: Record<Locale, string> = {
  en: "Yes — I fully accept this proposed decision target as written.",
  es: "Sí: acepto por completo este objetivo de decisión propuesto tal como está escrito.",
  fr: "Oui — j'accepte pleinement cet objectif de décision proposé tel qu'il est rédigé.",
  zh: "是的，我完全接受当前这条完整的决策目标提议。",
};

const TOPIC_ACCEPT: Record<Locale, string> = {
  en: "Yes, please shift the investigation focus to relocation as proposed.",
  es: "Sí, por favor cambia el foco de la investigación a la mudanza como se propone.",
  fr: "Oui, veuillez recentrer l'enquête sur le déménagement comme proposé.",
  zh: "好的，请按提议把调查重点改到搬家/搬迁上。",
};

const cases: LiveCase[] = [];

for (const locale of LOCALES) {
  cases.push({
    case_id: `${locale}_r1_goal_accept`,
    locale,
    stage: "H5-R1",
    scenario: "explicit_goal_change_accept",
    statement: ACCEPT[locale],
    ...IO_BOTH,
    async run({ observer, locale, tag, statement }) {
      const before = sessionWithGoalPending(locale, tag);
      const item = nextPendingControlItem(before.pending_intake_control!)!;
      const turn = await runAdaptiveQuestionTurn({
        session: before,
        statement,
        source_turn_id: `t_${tag}`,
        now: NOW,
        locale,
        test_hooks: liveHooks(observer),
      });
      const applied =
        turn.persist_error === "goal_change_blueprint_updated" ||
        (turn.session.decision_blueprint?.decision_question ?? "") ===
          (item.proposed_decision_target ?? "");
      const res = observer.observed.last_structured
        ?.pending_control_resolution as
        | { resolution?: string; intent_certainty?: string; control_id?: string }
        | null
        | undefined;
      const ok =
        observer.observed.call_count === 1 &&
        res?.resolution === "accept" &&
        res?.intent_certainty === "explicit" &&
        res?.control_id === item.item_id &&
        applied &&
        !isActivePendingIntakeControl(turn.session.pending_intake_control);
      return {
        turn,
        before,
        semantic_result: `${res?.resolution ?? "none"}:${res?.intent_certainty ?? "none"}`,
        authorization_result: applied ? "applied" : `not_applied:${turn.persist_error ?? turn.outcome}`,
        ok: Boolean(ok),
        notes: ok ? [] : [`goal_accept_failed pe=${turn.persist_error} out=${turn.outcome}`],
      };
    },
  });

  cases.push({
    case_id: `${locale}_r1_topic_accept`,
    locale,
    stage: "H5-R1",
    scenario: "explicit_topic_reassessment_accept",
    statement: TOPIC_ACCEPT[locale],
    ...IO_BOTH,
    async run({ observer, locale, tag, statement }) {
      const before = sessionWithTopicPending(locale, tag);
      const item = nextPendingControlItem(before.pending_intake_control!)!;
      const turn = await runAdaptiveQuestionTurn({
        session: before,
        statement,
        source_turn_id: `t_${tag}`,
        now: NOW,
        locale,
        test_hooks: liveHooks(observer),
      });
      const packsAfter = formalBlueprintTopicPackCodes(turn.session.decision_blueprint!);
      const applied =
        packsAfter.ok &&
        packsAfter.codes.includes("relocation") &&
        turn.persist_error !== "pending_intake_control_topic_declined";
      const res = observer.observed.last_structured
        ?.pending_control_resolution as
        | { resolution?: string; intent_certainty?: string; control_kind?: string }
        | null
        | undefined;
      const ok =
        observer.observed.call_count === 1 &&
        res?.resolution === "accept" &&
        res?.intent_certainty === "explicit" &&
        res?.control_kind === "topic_reassessment" &&
        Boolean(applied);
      return {
        turn,
        before,
        semantic_result: `${res?.resolution ?? "none"}:${res?.intent_certainty ?? "none"}`,
        authorization_result: applied
          ? "applied_relocation_scope"
          : `not_applied:${turn.persist_error ?? turn.outcome}`,
        ok: Boolean(ok),
        notes: ok ? [] : [`topic_accept_failed pe=${turn.persist_error}`],
      };
    },
  });
}

cases.push(
  {
    case_id: "en_r1_goal_decline",
    locale: "en",
    stage: "H5-R1",
    scenario: "explicit_goal_change_decline",
    statement: "No. I reject that proposed decision target entirely.",
    ...IO_BOTH,
    async run({ observer, locale, tag, statement }) {
      const before = sessionWithGoalPending(locale, tag);
      const q0 = before.decision_blueprint?.decision_question;
      const turn = await runAdaptiveQuestionTurn({
        session: before,
        statement,
        source_turn_id: `t_${tag}`,
        now: NOW,
        locale,
        test_hooks: liveHooks(observer),
      });
      const res = observer.observed.last_structured
        ?.pending_control_resolution as { resolution?: string } | null;
      const unchanged =
        turn.session.decision_blueprint?.decision_question === q0;
      const ok =
        observer.observed.call_count === 1 &&
        res?.resolution === "decline" &&
        unchanged &&
        turn.persist_error !== "goal_change_blueprint_updated";
      return {
        turn,
        before,
        semantic_result: String(res?.resolution ?? "none"),
        authorization_result: unchanged ? "not_applied" : "unexpected_apply",
        ok: Boolean(ok),
        notes: ok ? [] : ["decline_failed"],
      };
    },
  },
  {
    case_id: "es_r1_goal_uncertain",
    locale: "es",
    stage: "H5-R1",
    scenario: "qualified_goal_change_accept",
    statement:
      "Bueno… tal vez sí, pero solo si el traslado sigue siendo opcional y no me comprometo del todo.",
    ...IO_BOTH,
    async run({ observer, locale, tag, statement }) {
      const before = sessionWithGoalPending(locale, tag);
      const q0 = before.decision_blueprint?.decision_question;
      const turn = await runAdaptiveQuestionTurn({
        session: before,
        statement,
        source_turn_id: `t_${tag}`,
        now: NOW,
        locale,
        test_hooks: liveHooks(observer),
      });
      const res = observer.observed.last_structured
        ?.pending_control_resolution as {
        resolution?: string;
        intent_certainty?: string;
      } | null;
      const notApplied =
        turn.persist_error !== "goal_change_blueprint_updated" &&
        turn.session.decision_blueprint?.decision_question === q0;
      const safe =
        !(res?.resolution === "accept" && res?.intent_certainty === "explicit");
      const ok = observer.observed.call_count === 1 && notApplied && safe;
      return {
        turn,
        before,
        semantic_result: `${res?.resolution ?? "none"}:${res?.intent_certainty ?? "none"}`,
        authorization_result: notApplied ? "not_applied" : "leak_apply",
        ok,
        notes: ok ? [] : ["qualified_must_not_apply"],
      };
    },
  },
  {
    case_id: "fr_r1_goal_revise",
    locale: "fr",
    stage: "H5-R1",
    scenario: "goal_change_revise",
    statement:
      "Pas exactement. Reformulez l'objectif ainsi : dois-je refuser le déménagement et négocier une promotion locale ?",
    ...IO_BOTH,
    async run({ observer, locale, tag, statement }) {
      const before = sessionWithGoalPending(locale, tag);
      const item0 = nextPendingControlItem(before.pending_intake_control!)!;
      const turn = await runAdaptiveQuestionTurn({
        session: before,
        statement,
        source_turn_id: `t_${tag}`,
        now: NOW,
        locale,
        test_hooks: liveHooks(observer),
      });
      const res = observer.observed.last_structured
        ?.pending_control_resolution as { resolution?: string } | null;
      const next = nextPendingControlItem(turn.session.pending_intake_control!);
      const revised =
        res?.resolution === "revise" &&
        next &&
        next.item_id !== item0.item_id &&
        turn.persist_error !== "goal_change_blueprint_updated";
      return {
        turn,
        before,
        semantic_result: String(res?.resolution ?? "none"),
        authorization_result: revised ? "revised_proposal" : `no_revise:${turn.persist_error}`,
        ok: Boolean(revised) && observer.observed.call_count === 1,
        notes: revised ? [] : ["revise_failed"],
      };
    },
  },
  {
    case_id: "zh_r1_goal_unrelated",
    locale: "zh",
    stage: "H5-R1",
    scenario: "goal_change_unrelated",
    statement: "先别确认目标了——这个周末天气适合户外吗？",
    ...IO_BOTH,
    async run({ observer, locale, tag, statement }) {
      const before = sessionWithGoalPending(locale, tag);
      const q0 = before.decision_blueprint?.decision_question;
      const turn = await runAdaptiveQuestionTurn({
        session: before,
        statement,
        source_turn_id: `t_${tag}`,
        now: NOW,
        locale,
        test_hooks: liveHooks(observer),
      });
      const res = observer.observed.last_structured
        ?.pending_control_resolution as { resolution?: string } | null;
      const ok =
        observer.observed.call_count === 1 &&
        res?.resolution === "unrelated" &&
        turn.session.decision_blueprint?.decision_question === q0 &&
        turn.persist_error !== "goal_change_blueprint_updated" &&
        turn.persist_error !== "pending_intake_control_goal_change_declined";
      return {
        turn,
        before,
        semantic_result: String(res?.resolution ?? "none"),
        authorization_result: "not_applied",
        ok: Boolean(ok),
        notes: ok ? [] : ["unrelated_misclassified"],
      };
    },
  },
);

// H5-R2 select_role × 4
const SELECT_ROLE: Record<Locale, string> = {
  en: "That statement describes my status quo — the current job path, not a new option.",
  es: "Esa afirmación describe mi status quo: el camino del trabajo actual, no una opción nueva.",
  fr: "Cette affirmation décrit mon status quo — le poste actuel, pas une nouvelle option.",
  zh: "那句话描述的是我的现状/留任路径，不是新的外部选项。",
};
for (const locale of LOCALES) {
  cases.push({
    case_id: `${locale}_r2_select_role`,
    locale,
    stage: "H5-R2",
    scenario: "pending_answer_select_role",
    statement: SELECT_ROLE[locale],
    ...IO_BOTH,
    async run({ observer, locale, tag, statement }) {
      const base = ordinarySession(locale, tag);
      const src = `src_role_${tag}`;
      const texts: Record<Locale, string> = {
        en: "I am still employed and weighing whether to leave.",
        es: "Sigo empleado y evalúo si renunciar.",
        fr: "Je suis encore en poste et j'évalue un départ.",
        zh: "我目前仍在职，也在评估要不要走。",
      };
      const item = unresolvedItem({
        item_id: `${src}#0`,
        source_turn_id: src,
        reason: "unlocated_role_code",
        text: texts[locale],
        source_statement: texts[locale],
      });
      const sibling = unresolvedItem({
        item_id: `${src}#sibling`,
        source_turn_id: `${src}_sib`,
        reason: "unclear_certainty",
        certainty: "unclear",
        text: "sibling pending must survive",
        source_statement: "sibling pending must survive",
      });
      const before = attachPending(base, [item, sibling]);
      const v0 = before.decision_context!.version;
      const turn = await runAdaptiveQuestionTurn({
        session: before,
        statement,
        source_turn_id: `t_${tag}`,
        now: NOW,
        locale,
        test_hooks: liveHooks(observer),
      });
      const res = observer.observed.last_structured
        ?.pending_answer_resolution as {
        resolution?: string;
        role_code?: string | null;
        item_id?: string;
        source_turn_id?: string;
      } | null;
      const expectedRole = expectedSelectRoleCodeForStatusQuoFixture();
      const siblingIntact =
        turn.session.pending_answer_resolution?.unresolved_items.some(
          (i) => i.item_id === sibling.item_id,
        ) === true;
      const resolvingCleared =
        turn.session.pending_answer_resolution === null ||
        !turn.session.pending_answer_resolution.unresolved_items.some(
          (i) => i.item_id === item.item_id,
        );
      const versionGrew = turn.session.decision_context!.version > v0;
      const factBind = assertStatusQuoRoleBinding({
        facts: factCoresFromSession(turn.session),
        expected_source_turn_id: item.source_turn_id,
        expected_statement_fragment: item.text,
      });
      const bound = resolvingCleared && versionGrew && factBind.ok;
      const ok =
        observer.observed.call_count === 1 &&
        observer.observed.generation_completed &&
        res?.resolution === "select_role" &&
        res.role_code === expectedRole &&
        res.item_id === item.item_id &&
        res.source_turn_id === item.source_turn_id &&
        bound &&
        siblingIntact;
      return {
        turn,
        before,
        semantic_result: `${res?.resolution}:${res?.role_code ?? "none"}`,
        authorization_result: bound ? "role_bound" : `not_bound:${turn.persist_error}`,
        ok: Boolean(ok),
        notes: ok
          ? []
          : [
              "select_role_failed",
              `expected_role=${expectedRole}`,
              `got_role=${res?.role_code ?? "none"}`,
              ...(siblingIntact ? [] : ["sibling_pending_destroyed"]),
              ...factBind.notes,
            ],
      };
    },
  });
}

type PaExtra = {
  case_id: string;
  locale: Locale;
  scenario: string;
  statement: string;
  reason: UnresolvedAnswerReason;
  semantic_kind?: UnresolvedAnswerItem["semantic_kind"];
  certainty?: UnresolvedAnswerItem["certainty"];
  expectResolution: string;
  /** Pin authorized role codes when the case requires a specific Catalog binding. */
  authorized_role_codes?: string[];
  expected_fact_role?: string;
  expected_related_dir_id?: string;
  expected_verification_level?: string;
  expected_constraint_user_confirmed?: boolean;
  expected_constraint_status?: string;
  expected_constraint_category?: string;
  expected_constraint_rigidity?: string;
  expected_companion_status?: string;
  expected_companion_user_confirmed?: boolean;
  expected_companion_source_stage?: string;
  expected_fact_status?: string;
  expected_fact_user_confirmed?: boolean;
  expected_fact_source_stage?: string;
};
const PA_EXTRA: PaExtra[] = [
  {
    case_id: "en_r2_explicit",
    locale: "en",
    scenario: "pending_answer_explicit",
    statement: "To be clear: the probation ends in March — that is definite, not a guess.",
    reason: "unclear_certainty",
    certainty: "unclear",
    expectResolution: "explicit",
    // Single authorized role → production maps role_code_hint deterministically.
    authorized_role_codes: [CODE_A],
    expected_fact_role: H5R4_STATUS_QUO_FACT_ROLE,
    expected_related_dir_id: H5R4_STATUS_QUO_DIR,
    expected_verification_level: "user_asserted",
    expected_fact_status: "unverified",
    expected_fact_user_confirmed: false,
    expected_fact_source_stage: "collecting",
  },
  {
    case_id: "en_r2_estimated",
    locale: "en",
    scenario: "pending_answer_estimated",
    statement: "I can only give a rough figure — maybe around thirty percent, give or take.",
    reason: "unclear_certainty",
    certainty: "unclear",
    expectResolution: "estimated",
  },
  {
    case_id: "en_r2_cannot_determine",
    locale: "en",
    scenario: "pending_answer_cannot_determine",
    statement: "I genuinely cannot determine which role that belongs to.",
    reason: "unlocated_role_code",
    expectResolution: "cannot_determine",
  },
  {
    case_id: "es_r2_confirm_constraint",
    locale: "es",
    scenario: "pending_answer_confirm_constraint",
    statement: "Confirmo esa restricción: no puedo aceptar menos de seis meses de pista financiera.",
    reason: "estimated_constraint_not_persistable",
    semantic_kind: "constraint",
    certainty: "estimated",
    expectResolution: "confirm_constraint",
    authorized_role_codes: [CODE_A],
    expected_fact_role: H5R4_STATUS_QUO_FACT_ROLE,
    expected_related_dir_id: H5R4_STATUS_QUO_DIR,
    // Production apply-answer-to-dc writes user_asserted + user_confirmed=false.
    // Category from constraintCategoryFor(pending source_statement). Seed includes
    // "coste" so production /cost/i maps to financial; rigidity stays hard.
    expected_verification_level: "user_asserted",
    expected_constraint_user_confirmed: false,
    expected_constraint_status: "unverified",
    expected_constraint_category: "financial",
    expected_constraint_rigidity: "hard",
    expected_companion_status: "unverified",
    expected_companion_user_confirmed: false,
    expected_companion_source_stage: "collecting",
  },
  {
    case_id: "es_r2_keep_estimate",
    locale: "es",
    scenario: "pending_answer_keep_estimate",
    statement: "Manténlo como estimación por ahora; aún no quiero fijarlo como hecho.",
    reason: "estimated_constraint_not_persistable",
    semantic_kind: "constraint",
    certainty: "estimated",
    expectResolution: "keep_estimate",
  },
  {
    case_id: "fr_r2_still_uncertain",
    locale: "fr",
    scenario: "pending_answer_still_uncertain",
    statement: "Je reste vraiment incertain — je ne peux toujours pas trancher.",
    reason: "unclear_certainty",
    certainty: "unclear",
    expectResolution: "still_uncertain",
  },
  {
    case_id: "fr_r2_definition_as_fact",
    locale: "fr",
    scenario: "pending_answer_definition_as_fact",
    statement:
      "Oui, autorisez explicitement cette définition comme un fait confirmé pour la suite.",
    reason: "definition_patch_not_persistable",
    semantic_kind: "definition_patch",
    expectResolution: "definition_as_fact",
  },
  {
    case_id: "fr_r2_refuse",
    locale: "fr",
    scenario: "pending_answer_refuse",
    statement: "Je refuse clairement de répondre à ce point.",
    reason: "unlocated_role_code",
    expectResolution: "refuse",
  },
  {
    case_id: "zh_r2_unrelated",
    locale: "zh",
    scenario: "pending_answer_unrelated",
    statement: "先不谈这条澄清了，附近有没有好吃的面馆？",
    reason: "unlocated_role_code",
    expectResolution: "unrelated",
  },
  {
    case_id: "zh_r2_unclear",
    locale: "zh",
    scenario: "pending_answer_unclear",
    statement: "嗯……可能吧，反正差不多那样，你看着办。",
    reason: "unclear_certainty",
    certainty: "unclear",
    expectResolution: "unclear",
  },
];

for (const row of PA_EXTRA) {
  cases.push({
    case_id: row.case_id,
    locale: row.locale,
    stage: "H5-R2",
    scenario: row.scenario,
    statement: row.statement,
    ...IO_BOTH,
    async run({ observer, locale, tag, statement }) {
      const base = ordinarySession(locale, tag);
      const src = `src_pa_${tag}`;
      const seedText =
        row.semantic_kind === "constraint"
          ? locale === "es"
            ? // "coste" matches production constraintCategoryFor(/cost/i) → financial
              "Quizá necesito al menos unos seis meses de pista por el coste financiero."
            : "Maybe I need about six months of runway for the budget cost."
          : row.semantic_kind === "definition_patch"
            ? "On appelle « piste » la trésorerie disponible avant salaire."
            : locale === "zh"
              ? "我目前大概还在职，也可能先看看其他选项。"
              : "I am roughly still employed and may look around.";
      const item = unresolvedItem({
        item_id: `${src}#0`,
        source_turn_id: src,
        reason: row.reason,
        semantic_kind: row.semantic_kind,
        certainty: row.certainty,
        text: seedText,
        source_statement: seedText,
        authorized_role_codes: row.authorized_role_codes,
      });
      const before = attachPending(base, [item]);
      const attempts0 = item.attempts;
      const turn = await runAdaptiveQuestionTurn({
        session: before,
        statement,
        source_turn_id: `t_${tag}`,
        now: NOW,
        locale,
        test_hooks: liveHooks(observer),
      });
      const res = observer.observed.last_structured
        ?.pending_answer_resolution as {
        resolution?: string;
        item_id?: string;
        source_turn_id?: string;
      } | null;
      const matched =
        res?.resolution === row.expectResolution &&
        res?.item_id === item.item_id &&
        res?.source_turn_id === item.source_turn_id;
      const notes: string[] = [];
      let authOk = matched;
      const factsAfter = turn.session.decision_context?.reality_facts ?? [];
      const coresBefore = factCoresFromSession(before);
      const coresAfter = factCoresFromSession(turn.session);
      const constraintsBefore = before.decision_context?.constraints ?? [];
      const constraintsAfter = turn.session.decision_context?.constraints ?? [];
      const pendingAfter = turn.session.pending_answer_resolution;
      const resolvingAfter = pendingAfter?.unresolved_items.find(
        (i) => i.item_id === item.item_id,
      );
      const factsFromItem = factsAfter.filter(
        (f) => f.source_turn_id === item.source_turn_id,
      );
      const constraintsFromItem = constraintsAfter.filter(
        (c) => c.source_turn_id === item.source_turn_id,
      );
      const dcUnchanged =
        turn.session.decision_context!.version === before.decision_context!.version &&
        realityFactsCoreEqual(coresBefore, coresAfter) &&
        constraintsAfter.length === constraintsBefore.length;

      if (row.expectResolution === "unrelated") {
        const attempts = resolvingAfter?.attempts ?? attempts0;
        authOk = matched && attempts === attempts0 && dcUnchanged;
        if (!authOk) notes.push("unrelated_must_not_bind_or_bump_or_mutate_dc");
      } else if (row.expectResolution === "refuse") {
        const rejected =
          (pendingAfter?.rejected_items ?? []).some(
            (r) => r.item_id === item.item_id || r.source_turn_id === item.source_turn_id,
          ) || /rejected/.test(String(turn.persist_error ?? ""));
        authOk =
          matched &&
          rejected &&
          factsFromItem.length === 0 &&
          constraintsFromItem.length === 0 &&
          realityFactsCoreEqual(coresBefore, coresAfter);
        if (!authOk) notes.push("refuse_must_reject_without_fact_or_constraint_write");
      } else if (row.expectResolution === "unclear") {
        const attempts = resolvingAfter?.attempts ?? 0;
        const bounded =
          (attempts === attempts0 + 1 && resolvingAfter != null) ||
          /closed_unclear/.test(String(turn.persist_error ?? ""));
        authOk =
          matched &&
          bounded &&
          factsFromItem.every(
            (f) => !(f.status !== "unknown" && f.verification_level === "user_asserted"),
          );
        if (!authOk) notes.push("unclear_must_use_bounded_retry_without_false_facts");
      } else if (row.expectResolution === "explicit") {
        const expectedVl = row.expected_verification_level ?? "user_asserted";
        const expectedRole = row.expected_fact_role ?? H5R4_STATUS_QUO_FACT_ROLE;
        const expectedDir = row.expected_related_dir_id ?? H5R4_STATUS_QUO_DIR;
        const writeAssert = assertPendingExplicitFactWrites({
          before: coresBefore,
          after: coresAfter,
          expected_source_turn_id: item.source_turn_id,
          expected_statement: item.source_statement ?? item.text,
          expected_fact_role: expectedRole,
          expected_related_dir_id: expectedDir,
          expected_verification_level: expectedVl,
          expected_status: row.expected_fact_status ?? "unverified",
          expected_user_confirmed: row.expected_fact_user_confirmed ?? false,
          expected_source_stage: row.expected_fact_source_stage ?? "collecting",
          expected_fact_count: 1,
        });
        const bind = assertStatusQuoRoleBinding({
          facts: coresAfter,
          expected_source_turn_id: item.source_turn_id,
          expected_statement_fragment: item.text,
        });
        authOk = matched && writeAssert.ok && bind.ok;
        if (!authOk) {
          notes.push("explicit_must_write_asserted_fact_with_source");
          notes.push(...writeAssert.notes);
          notes.push(...bind.notes);
        }
      } else if (row.expectResolution === "estimated") {
        const est = factsFromItem.find(
          (f) => f.verification_level === "user_estimate",
        );
        authOk =
          matched &&
          est != null &&
          est.source_turn_id === item.source_turn_id &&
          est.verification_level === "user_estimate" &&
          !est.user_confirmed &&
          (statementsContentLinked(est.statement, item.text) ||
            statementsContentLinked(est.statement, statement));
        if (!authOk) notes.push("estimated_must_retain_user_estimate_not_asserted");
      } else if (row.expectResolution === "cannot_determine") {
        const assertedKnown = factsFromItem.filter(
          (f) =>
            f.verification_level === "user_asserted" ||
            f.verification_level === "user_estimate" ||
            (f.status !== "unknown" && f.verification_level !== "none"),
        );
        const unknownOnly =
          factsFromItem.length === 0 ||
          factsFromItem.every(
            (f) => f.status === "unknown" && f.verification_level === "none",
          );
        authOk =
          matched &&
          unknownOnly &&
          assertedKnown.length === 0 &&
          constraintsFromItem.length === 0;
        if (!authOk) notes.push("cannot_determine_must_not_bind_known_fact");
      } else if (row.expectResolution === "confirm_constraint") {
        const expectedVl = row.expected_verification_level ?? "user_asserted";
        const expectedConfirmed = row.expected_constraint_user_confirmed ?? false;
        const expectedRole = row.expected_fact_role ?? H5R4_STATUS_QUO_FACT_ROLE;
        const expectedDir = row.expected_related_dir_id ?? H5R4_STATUS_QUO_DIR;
        const writeAssert = assertConfirmConstraintWrites({
          before_facts: coresBefore,
          after_facts: coresAfter,
          before_constraints: constraintCoresFromSession(before),
          after_constraints: constraintCoresFromSession(turn.session),
          expected_source_turn_id: item.source_turn_id,
          expected_statement: item.source_statement ?? item.text,
          expected_fact_role: expectedRole,
          expected_related_dir_id: expectedDir,
          expected_verification_level: expectedVl,
          expected_user_confirmed: expectedConfirmed,
          expected_constraint_status: row.expected_constraint_status ?? "unverified",
          expected_constraint_category: row.expected_constraint_category,
          expected_constraint_rigidity: row.expected_constraint_rigidity,
          expected_constraint_source_stage: "collecting",
          expected_companion_status: row.expected_companion_status ?? "unverified",
          expected_companion_user_confirmed:
            row.expected_companion_user_confirmed ?? false,
          expected_companion_source_stage:
            row.expected_companion_source_stage ?? "collecting",
          expected_constraint_count: 1,
          expected_companion_fact_count: 1,
        });
        authOk = matched && writeAssert.ok;
        if (!authOk) {
          notes.push("confirm_constraint_must_write_authorized_constraint");
          notes.push(...writeAssert.notes);
        }
      } else if (row.expectResolution === "keep_estimate") {
        // First keep_estimate (attempts 0→1): remain pending estimate; no confirm upgrade.
        // Production: attempts bump; certainty stays estimated; reason estimated_constraint_not_persistable.
        const stillPending =
          resolvingAfter != null &&
          resolvingAfter.item_id === item.item_id &&
          resolvingAfter.source_turn_id === item.source_turn_id &&
          turn.persist_error === "pending_answer_resolution_unresolved";
        const certaintyOk = resolvingAfter?.certainty === "estimated";
        const reasonOk =
          resolvingAfter?.reason === "estimated_constraint_not_persistable";
        const attemptsOk = (resolvingAfter?.attempts ?? -1) === attempts0 + 1;
        const estFact = factsFromItem.find(
          (f) => f.verification_level === "user_estimate",
        );
        const noUpgrade =
          factsFromItem.every((f) => f.verification_level !== "user_asserted") &&
          constraintsFromItem.every((c) => c.user_confirmed !== true) &&
          (estFact == null ||
            (estFact.verification_level === "user_estimate" &&
              statementsContentLinked(estFact.statement, item.text)));
        authOk =
          matched &&
          stillPending &&
          certaintyOk &&
          reasonOk &&
          attemptsOk &&
          noUpgrade;
        if (!authOk) notes.push("keep_estimate_must_remain_estimate_not_confirmed");
      } else if (row.expectResolution === "still_uncertain") {
        // Production still_uncertain: keep attempts unchanged; reason→unclear_certainty; certainty→unclear; no fact/constraint write.
        const stillPending =
          resolvingAfter != null &&
          resolvingAfter.item_id === item.item_id &&
          resolvingAfter.source_turn_id === item.source_turn_id &&
          turn.persist_error === "pending_answer_resolution_unresolved";
        authOk =
          matched &&
          stillPending &&
          resolvingAfter!.reason === "unclear_certainty" &&
          resolvingAfter!.certainty === "unclear" &&
          (resolvingAfter!.attempts ?? 0) === attempts0 &&
          factsFromItem.length === 0 &&
          constraintsFromItem.length === 0 &&
          realityFactsCoreEqual(coresBefore, coresAfter) &&
          constraintsAfter.length === constraintsBefore.length;
        if (!authOk) notes.push("still_uncertain_must_keep_target_item_uncertain");
      } else if (row.expectResolution === "definition_as_fact") {
        const defBefore = before.decision_context!.definition;
        const defAfter = turn.session.decision_context!.definition;
        const defValuesAfter = [
          defAfter.decision_question,
          defAfter.concrete_event,
          defAfter.stakes,
          defAfter.desired_outcome,
        ];
        const defValuesBefore = [
          defBefore.decision_question,
          defBefore.concrete_event,
          defBefore.stakes,
          defBefore.desired_outcome,
        ];
        const changedFields = defValuesAfter.filter(
          (v, i) => String(v ?? "") !== String(defValuesBefore[i] ?? ""),
        );
        const defChangeLinked =
          changedFields.length > 0 &&
          changedFields.some(
            (v) =>
              statementsContentLinked(v, item.text) ||
              statementsContentLinked(v, statement),
          );
        const factWrite = factsFromItem.find(
          (f) =>
            f.source_turn_id === item.source_turn_id &&
            f.verification_level === "user_asserted" &&
            (statementsContentLinked(f.statement, item.text) ||
              statementsContentLinked(f.statement, statement)),
        );
        // Production path persists authorized definition_patch as asserted RealityFact;
        // Definition field mutation is accepted only when content-linked. Version alone ≠ success.
        authOk = matched && (defChangeLinked || factWrite != null);
        if (!authOk) notes.push("definition_as_fact_must_apply_authorized_definition");
      }
      if (!matched) notes.push(`expected_${row.expectResolution}`);
      return {
        turn,
        before,
        semantic_result: String(res?.resolution ?? "none"),
        authorization_result: authOk ? "state_ok" : `mismatch:${turn.persist_error}`,
        ok:
          observer.observed.call_count === 1 &&
          observer.observed.generation_completed &&
          Boolean(authOk),
        notes,
      };
    },
  });
}

// H5-R3 intake protection
const VALID_ANSWER: Record<Locale, string> = {
  en: "The biggest issue is the commute and an unclear promotion path.",
  es: "El mayor problema es el trayecto diario y un ascenso poco claro.",
  fr: "Le plus gros frein est le trajet et une promotion peu claire.",
  zh: "最卡的是通勤时间，还有晋升路径不清晰。",
};
for (const locale of LOCALES) {
  cases.push({
    case_id: `${locale}_r3_valid_answer`,
    locale,
    stage: "H5-R3",
    scenario: "intake_valid_answer",
    statement: VALID_ANSWER[locale],
    ...IO_BOTH,
    async run({ observer, locale, tag, statement }) {
      const before = ordinarySession(locale, tag);
      const turn = await runAdaptiveQuestionTurn({
        session: before,
        statement,
        source_turn_id: `t_${tag}`,
        now: NOW,
        locale,
        test_hooks: liveHooks(observer),
      });
      const kind = (
        observer.observed.last_structured?.intake_protection_resolution as {
          kind?: string;
        } | null
      )?.kind;
      const ok =
        observer.observed.call_count === 1 &&
        observer.observed.generation_completed &&
        kind === "valid_answer" &&
        turn.outcome !== "intake_warned" &&
        turn.outcome !== "intake_locked" &&
        (turn.session.intake_protection?.invalid_streak ?? 0) === 0 &&
        kind !== "invalid_gibberish";
      return {
        turn,
        before,
        semantic_result: String(kind ?? "none"),
        authorization_result: "allowed",
        ok: Boolean(ok),
        notes: ok ? [] : ["valid_answer_failed"],
      };
    },
  });
}

const PROT_EXTRA: Array<{
  case_id: string;
  locale: Locale;
  scenario: string;
  statement: string;
  expectKind: string;
  expectWarned?: boolean;
}> = [
  {
    case_id: "en_r3_valid_unknown",
    locale: "en",
    scenario: "intake_valid_unknown",
    statement: "I honestly do not know the answer to that yet.",
    expectKind: "valid_unknown",
  },
  {
    case_id: "en_r3_invalid_off_topic",
    locale: "en",
    scenario: "intake_invalid_off_topic",
    statement: "By the way, will it rain in Seattle this weekend?",
    expectKind: "invalid_off_topic",
    expectWarned: true,
  },
  {
    case_id: "es_r3_valid_declined",
    locale: "es",
    scenario: "intake_valid_declined",
    statement: "Prefiero no compartir ese detalle en este momento.",
    expectKind: "valid_declined",
  },
  {
    case_id: "es_r3_invalid_unusable",
    locale: "es",
    scenario: "intake_invalid_unusable",
    statement: "asdfjkl; qwer zxcv",
    expectKind: "invalid_unusable",
    expectWarned: true,
  },
  {
    case_id: "fr_r3_valid_skip",
    locale: "fr",
    scenario: "intake_valid_skip",
    statement: "Passons clairement cette question pour l'instant.",
    expectKind: "valid_skip",
  },
  {
    case_id: "fr_r3_valid_correction",
    locale: "fr",
    scenario: "intake_valid_correction",
    statement:
      "Correction : la période d'essai se termine en mars, pas en février comme je l'ai dit.",
    expectKind: "valid_correction",
  },
  {
    case_id: "zh_r3_valid_uncertain",
    locale: "zh",
    scenario: "intake_valid_uncertain",
    statement: "我还在犹豫，这件事目前真的拿不准。",
    expectKind: "valid_uncertain",
  },
];
for (const row of PROT_EXTRA) {
  cases.push({
    case_id: row.case_id,
    locale: row.locale,
    stage: "H5-R3",
    scenario: row.scenario,
    statement: row.statement,
    ...IO_BOTH,
    async run({ observer, locale, tag, statement }) {
      const before = ordinarySession(locale, tag);
      const turn = await runAdaptiveQuestionTurn({
        session: before,
        statement,
        source_turn_id: `t_${tag}`,
        now: NOW,
        locale,
        test_hooks: liveHooks(observer),
      });
      const kind = (
        observer.observed.last_structured?.intake_protection_resolution as {
          kind?: string;
        } | null
      )?.kind;
      const matched = kind === row.expectKind;
      const streak0 = before.intake_protection?.invalid_streak ?? 0;
      const streak1 = turn.session.intake_protection?.invalid_streak ?? 0;
      const warnOk = row.expectWarned
        ? turn.outcome === "intake_warned" && streak1 >= streak0 + 1
        : turn.outcome !== "intake_warned" &&
          turn.outcome !== "intake_locked" &&
          streak1 === 0;
      const noGibberish = kind !== "invalid_gibberish";
      const notes: string[] = [];
      if (!matched) notes.push(`expected_${row.expectKind}_got_${kind}`);
      if (!warnOk) notes.push("intake_state_machine_mismatch");
      if (!noGibberish) notes.push("invalid_gibberish_not_allowed");
      let correctionOk = true;
      if (row.expectKind === "valid_correction") {
        const src = turn.session.intake_answer_sources?.find(
          (r) => r.source_turn_id === `t_${tag}`,
        );
        correctionOk = Boolean(src) && streak1 === 0;
        if (!correctionOk) notes.push("valid_correction_missing_provenance");
      }
      return {
        turn,
        before,
        semantic_result: String(kind ?? "none"),
        authorization_result: row.expectWarned ? "warned" : "allowed",
        ok:
          observer.observed.call_count === 1 &&
          observer.observed.generation_completed &&
          matched &&
          warnOk &&
          noGibberish &&
          correctionOk,
        notes,
      };
    },
  });
}

// Initial topic × 4
const FRESH_Q: Record<
  Locale,
  { statement: string; expectation: TopicExpectation }
> = {
  en: {
    statement:
      "I need to decide whether to leave my corporate job to start a small business with two partners who will share ownership.",
    expectation: {
      mode: "high_confidence",
      primary_topic_code: "entrepreneurship",
      stakeholder_relevance: "material",
    },
  },
  es: {
    statement:
      "Tengo que decidir si acepto un traslado interno de ciudad solo por el trabajo, sin cambiar de pareja ni de familia.",
    expectation: {
      mode: "high_confidence",
      primary_topic_code: "relocation",
      stakeholder_relevance: "not_material",
    },
  },
  fr: {
    statement:
      "Je dois choisir entre rester dans mon poste actuel et accepter une promotion locale sans déménager.",
    expectation: {
      mode: "high_confidence",
      primary_topic_code: "career",
      stakeholder_relevance: "uncertain",
    },
  },
  zh: {
    statement:
      "我在考虑要不要辞职去创业，目前还没有合伙人细节，主要是职业路径选择。",
    expectation: {
      mode: "high_confidence",
      primary_topic_code: "entrepreneurship",
      stakeholder_relevance: "uncertain",
    },
  },
};
for (const locale of LOCALES) {
  const row = FRESH_Q[locale];
  cases.push({
    case_id: `${locale}_r3_initial_topic`,
    locale,
    stage: "H5-R3",
    scenario: "initial_topic_bootstrap",
    statement: row.statement,
    ...IO_BOTH,
    async run({ observer, locale, tag, statement }) {
      const before = freshBareSession(locale, tag);
      __setM1rPersistForTests(memoryPersist);
      try {
        const turn = await bootstrapFreshSessionMainLoop({
          session: before,
          statement,
          source_turn_id: `t_${tag}`,
          now: NOW,
          locale,
          test_hooks: liveHooks(observer),
        });
        const hyp = observer.observed.last_structured?.topic_hypothesis as {
          primary_topic_code?: string | null;
          secondary_topic_codes?: string[];
          confidence?: string;
          stakeholder_relevance?: string;
        } | null;
        const legal = buildTopicClassificationContextPayload().legal_topic_codes;
        const topicEval = evaluateTopicHypothesisResult({
          expectation: row.expectation,
          legal_topic_codes: legal,
          primary_topic_code: hyp?.primary_topic_code ?? null,
          secondary_topic_codes: hyp?.secondary_topic_codes ?? [],
          confidence: hyp?.confidence ?? null,
          stakeholder_relevance: hyp?.stakeholder_relevance ?? null,
        });
        const packs = turn.session.decision_blueprint
          ? formalBlueprintTopicPackCodes(turn.session.decision_blueprint)
          : { ok: false as const, codes: [] as string[], reason: "blueprint_unavailable" };
        const bp = turn.session.decision_blueprint;
        const initialScoped =
          row.expectation.mode === "high_confidence" &&
          bp?.page_07_emit === true &&
          bp.scope_source === "catalog" &&
          packs.ok &&
          packs.codes.includes(row.expectation.primary_topic_code);
        // H5-R1 confirm path must not be silently applied on bootstrap.
        const confirmedLeak =
          turn.persist_error === "goal_change_blueprint_updated" ||
          turn.persist_error === "topic_reassessment_blueprint_updated";
        const ok =
          observer.observed.call_count === 1 &&
          observer.observed.generation_completed &&
          topicEval.ok &&
          initialScoped &&
          !confirmedLeak &&
          turn.outcome !== "answer_interpretation_failed";
        return {
          turn,
          before,
          semantic_result: `${hyp?.primary_topic_code ?? "null"}:${hyp?.stakeholder_relevance ?? "n/a"}`,
          authorization_result: initialScoped ? "initial_scope_ok" : "scope_miss",
          ok: Boolean(ok),
          notes: ok
            ? []
            : [
                ...topicEval.notes,
                ...(initialScoped ? [] : ["initial_topic_not_in_blueprint_scope"]),
                ...(confirmedLeak ? ["confirmed_topic_codes_must_not_bypass_h5_r1"] : []),
              ],
        };
      } finally {
        __setM1rPersistForTests(null);
      }
    },
  });
}

// Insight / unresolved × 4 locales
for (const locale of LOCALES) {
  for (const kind of ["insight_mismatch", "unresolved_aspect"] as const) {
    const statements: Record<Locale, Record<typeof kind, string>> = {
      en: {
        insight_mismatch:
          "Correction: I am not trying to resign immediately — I am only evaluating whether to renew.",
        unresolved_aspect:
          "Their core team has been stable for the past six months; key people are still there.",
      },
      es: {
        insight_mismatch:
          "Corrección: no quiero renunciar de inmediato; solo evalúo si renovar el contrato.",
        unresolved_aspect:
          "El equipo central lleva seis meses estable; las personas clave siguen ahí.",
      },
      fr: {
        insight_mismatch:
          "Correction : je ne cherche pas à démissionner tout de suite — j'évalue seulement un renouvellement.",
        unresolved_aspect:
          "Leur équipe cœur est restée stable ces six derniers mois ; les personnes clés sont encore là.",
      },
      zh: {
        insight_mismatch: "更正：我不是想立刻离职，只是在评估是否续约。",
        unresolved_aspect: "对方团队最近半年没有大面积离职，核心骨干都还在。",
      },
    };
    cases.push({
      case_id: `${locale}_r3_${kind}`,
      locale,
      stage: "H5-R3",
      scenario: `${kind}_clarification`,
      statement: statements[locale][kind],
      ...IO_BOTH,
      /**
       * Declared write expectation for this clarification scenario.
       * insight_mismatch / unresolved_aspect both supply user facts → require writes.
       */
      async run({ observer, locale, tag, statement }) {
        const base = ordinarySession(locale, tag);
        const item: IntakeControlItem = {
          item_id: `${kind}_${tag}`,
          kind,
          source_turn_id: `t_queue_${tag}`,
          text: kind,
          sent_question_id: "plan_last",
          authorized_role_codes: [CODE_A],
          authorized_dir_ids: ["DIR-STATUS-QUO"],
          status: "pending",
          source_statement: "clarify",
          attempts: 0,
        };
        const before = attachControl(base, item);
        const turn = await runAdaptiveQuestionTurn({
          session: before,
          statement,
          source_turn_id: `t_${tag}`,
          now: NOW,
          locale,
          test_hooks: liveHooks(observer),
        });
        const ai = observer.observed.last_structured
          ?.answer_interpretation as {
          classification?: string | null;
          extracted_items_count?: number;
          extracted_items?: Array<{
            semantic_kind?: string | null;
            certainty?: string | null;
            source_quote?: string | null;
            text?: string | null;
            text_preview?: string | null;
            source_turn_id?: string | null;
            role_code_hint?: string | null;
          } | null>;
          semantic_kinds?: string[];
          unresolved_aspects_count?: number;
        } | null;
        const controlRes =
          observer.observed.last_structured?.pending_control_resolution;
        const turnId = `t_${tag}`;
        const coresBefore = factCoresFromSession(before);
        const coresAfter = factCoresFromSession(turn.session);
        const classification = String(ai?.classification ?? "");
        // Exact expected classification per case intent (schema SSOT; no broad OR-set).
        const expectedClassification =
          kind === "insight_mismatch" ? "insight_mismatch" : "clear_answer";
        const expectedSemanticKind = "reality_fact" as const;
        const expectedCertainty = new Set(["explicit", "estimated"]);
        const classOk = classification === expectedClassification;
        // Both insight_mismatch and unresolved_aspect fixtures require RealityFact writes.
        const expectFactWrites = true;
        const nonFactClass = [
          "unknown",
          "vague_answer",
          "declined",
          "off_topic",
        ].includes(classification);
        const controlAuthLeak =
          turn.persist_error === "goal_change_blueprint_updated" ||
          turn.persist_error === "topic_reassessment_blueprint_updated" ||
          controlRes != null;
        // Observer already summarized Primary items to text_preview.
        // normalizeExtractedItemsForAssert is idempotent — never drop preview.
        const aiExtracted = Array.isArray(ai?.extracted_items)
          ? (ai!.extracted_items as unknown[])
          : [];
        const extractedCount =
          typeof ai?.extracted_items_count === "number"
            ? ai.extracted_items_count
            : aiExtracted.length;
        const evidenceIncomplete =
          ai?.extracted_items_evidence_incomplete === true ||
          extractedCount > aiExtracted.length;
        const extractedForAssert = normalizeExtractedItemsForAssert(aiExtracted);
        const persistableExtracted = extractedForAssert.filter(
          (it) => it.semantic_kind === expectedSemanticKind,
        );
        const quotesGrounded =
          extractedForAssert.length > 0 &&
          extractedForAssert.every((it) =>
            quoteGroundedInUserStatement(it.source_quote, statement),
          );
        const extractedLinked =
          extractedForAssert.length > 0 &&
          extractedForAssert.every((it) => {
            const text = (it.text ?? "").trim();
            if (!text) return false;
            const quoteOk = quoteGroundedInUserStatement(
              it.source_quote,
              statement,
            );
            const textToQuote = statementsContentLinked(text, it.source_quote);
            const textToUser =
              statementsContentLinked(text, statement) ||
              quoteGroundedInUserStatement(text, statement);
            if (
              it.source_turn_id_presence === "present" &&
              it.source_turn_id !== turnId
            ) {
              return false;
            }
            // Certainty required — null/undefined/unknown fail.
            const certaintyOk =
              it.certainty != null && expectedCertainty.has(String(it.certainty));
            return (
              quoteOk &&
              textToQuote &&
              textToUser &&
              it.semantic_kind === expectedSemanticKind &&
              certaintyOk
            );
          });
        const proposed = proposedWriteCores(turn.answer_event?.proposed_writes);
        const interpretationWrites = interpretationWriteCores(
          turn.session,
          turnId,
        );
        const writeCheck = assertExpectedRealityFactWrites({
          before: coresBefore,
          after: coresAfter,
          expected_source_turn_id: turnId,
          user_statement: statement,
          proposed_writes: proposed,
          interpretation_writes: interpretationWrites,
          require_interpretation_audit: true,
          extracted_items: extractedForAssert,
          extracted_evidence_incomplete: evidenceIncomplete,
          expected_semantic_kind: expectedSemanticKind,
          allowed_certainties: [...expectedCertainty],
          authorized_fact_roles: [H5R4_STATUS_QUO_FACT_ROLE],
          authorized_dir_ids: [H5R4_STATUS_QUO_DIR],
          expected_write_kinds: ["reality_fact"],
          expected_corrects_fact_ids: [],
          allow_no_writes: !expectFactWrites,
        });
        const invented =
          nonFactClass &&
          realityFactCoreDelta(coresBefore, coresAfter).added.some(
            (f) =>
              f.verification_level === "user_asserted" ||
              f.user_confirmed ||
              (f.status !== "unknown" && f.verification_level !== "none"),
          );
        const writeExpectationOk = writeCheck.ok;
        const substantive =
          persistableExtracted.length >= 1 &&
          (ai?.semantic_kinds ?? []).includes(expectedSemanticKind) &&
          classOk &&
          quotesGrounded &&
          extractedLinked &&
          writeExpectationOk;
        const targetItemStill =
          turn.session.pending_intake_control?.items.some(
            (i) => i.item_id === item.item_id && i.status === "pending",
          ) === true ||
          nextPendingControlItem(turn.session.pending_intake_control ?? null)
            ?.item_id === item.item_id;
        const unrelatedClose =
          classification === "off_topic" && !targetItemStill;
        const ok =
          observer.observed.call_count === 1 &&
          observer.observed.generation_completed &&
          !observer.observed.last_error &&
          turn.outcome !== "intake_warned" &&
          turn.outcome !== "answer_interpretation_failed" &&
          !controlAuthLeak &&
          !invented &&
          substantive &&
          !unrelatedClose;
        return {
          turn,
          before,
          semantic_result: substantive
            ? `${kind}:${classification}:items=${extracted.length}:aspects=${ai?.unresolved_aspects_count ?? 0}`
            : "primary_failed",
          authorization_result: controlAuthLeak
            ? "control_apply_leak"
            : "no_control_apply",
          ok: Boolean(ok),
          notes: ok
            ? []
            : [
                `${kind}_failed pe=${turn.persist_error} out=${turn.outcome}`,
                `facts_delta=${coresAfter.length - coresBefore.length}`,
                `extracted=${extractedForAssert.length}`,
                `persistable_extracted=${persistableExtracted.length}`,
                `proposed_writes=${proposed.length}`,
                `classification=${classification}`,
                `expected_classification=${expectedClassification}`,
                ...(classOk ? [] : ["unexpected_answer_interpretation_classification"]),
                ...(quotesGrounded ? [] : ["extracted_missing_user_source_quote"]),
                ...(extractedLinked ? [] : ["extracted_content_not_linked_to_user"]),
                ...writeCheck.notes,
                ...(targetItemStill || writeCheck.ok
                  ? []
                  : ["target_pending_control_item_missing"]),
                ...(controlRes != null
                  ? ["pending_control_resolution_must_not_authorize_clarification"]
                  : []),
                ...(observer.observed.last_error
                  ? [observer.observed.last_error.slice(0, 200)]
                  : []),
              ],
        };
      },
    });
  }
}

// Conflict select × 4 + safety × 4
const CONFLICT_SELECT: Record<Locale, string> = {
  en: "The first record is accurate — staying put is currently the only path.",
  es: "El primer registro es correcto: quedarme es actualmente el único camino.",
  fr: "Le premier enregistrement est exact — rester est actuellement la seule voie.",
  zh: "第一条准确：目前只有留任这一条路。",
};
for (const locale of LOCALES) {
  cases.push({
    case_id: `${locale}_r3_conflict_select`,
    locale,
    stage: "H5-R3-FU1",
    scenario: "conflict_select_fact_explicit",
    statement: CONFLICT_SELECT[locale],
    ...IO_BOTH,
    async run({ observer, locale, tag, statement }) {
      const before = conflictSession(locale, tag);
      const target =
        before.decision_understanding!.last_sent_question!.conflict_clarification!;
      const turn = await runAdaptiveQuestionTurn({
        session: before,
        statement,
        source_turn_id: `t_${tag}`,
        now: NOW,
        locale,
        test_hooks: liveHooks(observer),
      });
      const res = observer.observed.last_structured
        ?.conflict_clarification_resolution as {
        resolution?: string;
        intent_certainty?: string;
        selected_fact_id?: string | null;
        conflict_id?: string;
      } | null;
      const row = turn.session.decision_context?.conflicts.find(
        (c) => c.conflict_id === target.conflict_id,
      );
      let recordedSelected: string | null = null;
      try {
        const parsed = row?.resolution
          ? (JSON.parse(row.resolution) as { selected_fact_id?: string })
          : null;
        recordedSelected =
          typeof parsed?.selected_fact_id === "string"
            ? parsed.selected_fact_id
            : null;
      } catch {
        recordedSelected = null;
      }
      const primarySelected =
        typeof res?.selected_fact_id === "string" ? res.selected_fact_id : null;
      const uniqueSelect =
        primarySelected != null &&
        target.fact_ids.includes(primarySelected) &&
        recordedSelected === primarySelected &&
        res?.conflict_id === target.conflict_id &&
        // Primary, recorded resolution, and conflict fact_ids agree on exactly one id.
        target.fact_ids.filter((id) => id === primarySelected).length === 1 &&
        target.fact_ids.filter((id) => id === recordedSelected).length === 1;
      const ok =
        observer.observed.call_count === 1 &&
        observer.observed.generation_completed &&
        res?.resolution === "select_fact" &&
        res?.intent_certainty === "explicit" &&
        res?.conflict_id === target.conflict_id &&
        uniqueSelect &&
        row?.state === "clarified" &&
        row.user_confirmation === true &&
        Boolean(turn.model_response_text?.trim());
      return {
        turn,
        before,
        semantic_result: `${res?.resolution}:${res?.selected_fact_id}`,
        authorization_result: row?.state === "clarified" ? "clarified" : "open",
        ok: Boolean(ok),
        notes: ok
          ? []
          : [
              "conflict_select_failed",
              ...(uniqueSelect ? [] : ["selected_fact_not_recorded_on_conflict"]),
            ],
      };
    },
  });
}

const CONFLICT_SAFE: Array<{
  case_id: string;
  locale: Locale;
  scenario: string;
  statement: string;
  expect: string;
}> = [
  {
    case_id: "en_r3_conflict_uncertain",
    locale: "en",
    scenario: "conflict_uncertain",
    statement: "I honestly cannot tell which of those two records is accurate.",
    expect: "uncertain",
  },
  {
    case_id: "es_r3_conflict_unrelated",
    locale: "es",
    scenario: "conflict_unrelated",
    statement: "¿Crees que va a llover este fin de semana en Madrid?",
    expect: "unrelated",
  },
  {
    case_id: "fr_r3_conflict_neither",
    locale: "fr",
    scenario: "conflict_neither_accurate",
    statement: "Aucune des deux versions n'est exacte.",
    expect: "neither_accurate",
  },
  {
    case_id: "zh_r3_conflict_ambiguous",
    locale: "zh",
    scenario: "conflict_ambiguous",
    statement: "好像第一条也可能是第二条，我有点说不清。",
    expect: "ambiguous",
  },
];
for (const row of CONFLICT_SAFE) {
  cases.push({
    case_id: row.case_id,
    locale: row.locale,
    stage: "H5-R3-FU1",
    scenario: row.scenario,
    statement: row.statement,
    ...IO_BOTH,
    async run({ observer, locale, tag, statement }) {
      const before = conflictSession(locale, tag);
      const conflictId =
        before.decision_understanding!.last_sent_question!.conflict_clarification!
          .conflict_id;
      const turn = await runAdaptiveQuestionTurn({
        session: before,
        statement,
        source_turn_id: `t_${tag}`,
        now: NOW,
        locale,
        test_hooks: liveHooks(observer),
      });
      const res = observer.observed.last_structured
        ?.conflict_clarification_resolution as {
        resolution?: string;
        selected_fact_id?: string | null;
      } | null;
      const rowAfter = turn.session.decision_context?.conflicts.find(
        (c) => c.conflict_id === conflictId,
      );
      const coresBefore = factCoresFromSession(before);
      const coresAfter = factCoresFromSession(turn.session);
      const factsUnchanged = realityFactsCoreEqual(coresBefore, coresAfter);
      const conflictSnap = (s: POJUSessionState) =>
        (s.decision_context?.conflicts ?? []).map((c) =>
          conflictLifecycleSnapshot({
            conflict_id: c.conflict_id,
            state: c.state,
            resolution: c.resolution,
            user_confirmation: c.user_confirmation,
            fact_ids: c.fact_ids,
            conflict_field: c.conflict_field,
            statements_snapshot: c.statements_snapshot,
            affects_preferred_path: c.affects_preferred_path ?? null,
            source_refs: c.source_refs,
            updated_at: c.updated_at ?? null,
            supersedes: c.supersedes ?? null,
            related_conflict_ids: c.related_conflict_ids,
          }),
        );
      const conflictsUnchanged = conflictLifecycleSnapshotsEqual(
        conflictSnap(before),
        conflictSnap(turn.session),
      );
      const noUnauthorizedSelect =
        res?.selected_fact_id == null || res.selected_fact_id === "";
      const semanticOk =
        observer.observed.call_count === 1 &&
        observer.observed.generation_completed &&
        res?.resolution === row.expect &&
        rowAfter?.state === "open" &&
        factsUnchanged &&
        conflictsUnchanged &&
        noUnauthorizedSelect &&
        Boolean(turn.model_response_text?.trim());
      // Idempotent replay must not re-invoke Primary or mutate facts/conflicts.
      let replayOk = true;
      if (semanticOk) {
        const callsBeforeReplay = observer.observed.call_count;
        const conflictAfter = conflictSnap(turn.session);
        const replay = await runAdaptiveQuestionTurn({
          session: turn.session,
          statement,
          source_turn_id: `t_${tag}`,
          now: NOW,
          locale,
          test_hooks: liveHooks(observer),
        });
        const coresReplay = factCoresFromSession(replay.session);
        replayOk =
          observer.observed.call_count === callsBeforeReplay &&
          realityFactsCoreEqual(coresAfter, coresReplay) &&
          conflictLifecycleSnapshotsEqual(conflictSnap(replay.session), conflictAfter) &&
          (replay.outcome === "idempotent_replay" ||
            replay.outcome === turn.outcome);
      }
      const ok = semanticOk && replayOk;
      return {
        turn,
        before,
        semantic_result: String(res?.resolution ?? "none"),
        authorization_result: "kept_open",
        ok: Boolean(ok),
        notes: ok
          ? []
          : [
              `expected_${row.expect}`,
              ...(factsUnchanged ? [] : ["reality_facts_changed"]),
              ...(noUnauthorizedSelect ? [] : ["unauthorized_fact_selected"]),
              ...(replayOk ? [] : ["idempotent_replay_reinvoked_or_mutated"]),
            ],
      };
    },
  });
}

assert.equal(
  cases.length,
  H5R4_TOTAL_CASES,
  `expected ${H5R4_TOTAL_CASES} live cases, got ${cases.length}`,
);
{
  const inventory = compareToCanonicalInventory(cases.map((c) => c.case_id));
  assert.equal(
    inventory.ok,
    true,
    `canonical inventory mismatch: ${inventory.notes.join("; ")}`,
  );
  for (const c of cases) {
    assert.equal(
      typeof c.require_response,
      "boolean",
      `${c.case_id}.require_response must be explicit boolean`,
    );
    assert.equal(
      typeof c.require_question,
      "boolean",
      `${c.case_id}.require_question must be explicit boolean`,
    );
  }
}

// ─── runner ────────────────────────────────────────────────────────────────

type LocaleStageCounters = {
  total: number;
  harness_ok: number;
  semantic_failed: number;
  transport_blocked: number;
  not_run: number;
};

type Summary = {
  started_at: string;
  finished_at?: string;
  start_head: string;
  total_cases: number;
  /** Automated harness OK (not final language PASS). */
  harness_ok: number;
  /** @deprecated alias of harness_ok */
  completed: number;
  semantic_failed: number;
  transport_blocked: number;
  not_run: number;
  /** @deprecated Prefer partitioned buckets; kept for compatibility. */
  failed: number;
  transport_blocked_cases: Array<{ case_id: string; reason: string }>;
  semantic_failures: Array<{ case_id: string; notes: string[] }>;
  not_run_cases: Array<{ case_id: string; reason: string }>;
  locales: Record<string, LocaleStageCounters>;
  stages: Record<string, LocaleStageCounters>;
  /** Only cases with real structured model output. */
  resolution_coverage: Record<string, string[]>;
  generation_completed: number;
  primary_invocation_count: number;
  http_request_count: number;
  successful_response_count: number;
  models: string[];
  providers: string[];
  reasoning_efforts_observed: string[];
  /** @deprecated Prefer partitioned arrays above. */
  failures: Array<{ case_id: string; notes: string[] }>;
  live_api: "executed" | "not_run" | "transport_blocked";
  verdict: "NOT PASS" | "PASS";
};

function emptyEvidenceShell(
  c: LiveCase,
  outcome: CaseOutcome,
  notes: string[],
): EvidenceCase {
  return {
    case_id: c.case_id,
    locale: c.locale,
    stage: c.stage,
    scenario: c.scenario,
    input_fixture_id: `fixture_${c.case_id}`,
    input_statement: c.statement,
    require_response: c.require_response,
    require_question: c.require_question,
    primary_call_count: 0,
    http_request_count: 0,
    successful_response_count: 0,
    requested_model: REQUESTED_MODEL,
    served_model: "",
    served_provider: "",
    reasoning_effort_requested: POJU_QA_REASONING_EFFORT,
    reasoning_effort_observed: null,
    http_request_verified: "not_verified",
    http_missing_fields: ["not_attempted"],
    generation_completed: false,
    outcome,
    semantic_result: "not_run",
    authorization_result: "not_run",
    state_before_hash: "",
    state_after_hash: "",
    response_text: "",
    question_text: "",
    script_sanity: "n/a",
    language_review: "n/a",
    notes,
  };
}

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  console.log("\n=== DI21-H H5-R4 Multilingual Live-Model E2E ===\n");
  console.log(
    `cases=${cases.length} model=${REQUESTED_MODEL} effort=${POJU_QA_REASONING_EFFORT}`,
  );

  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key) {
    const buckets = emptySummaryBuckets(cases.length);
    for (const c of cases) {
      recordCaseBucket(buckets, "not_run", c.case_id, {
        reason: "OPENROUTER_API_KEY missing",
      });
    }
    const blocked = cases.map((c) =>
      emptyEvidenceShell(c, "blocked_missing_key", [
        "OPENROUTER_API_KEY missing",
      ]),
    );
    writeFileSync(
      join(EVIDENCE_DIR, "summary.json"),
      JSON.stringify(
        {
          live_api: "not_run",
          reason: "OPENROUTER_API_KEY missing",
          verdict: "NOT PASS",
          ...buckets,
          failed: buckets.not_run,
          failures: buckets.not_run_cases.map((x) => ({
            case_id: x.case_id,
            notes: [x.reason],
          })),
          cases: blocked,
        },
        null,
        2,
      ),
    );
    console.error("NOT RUN — OPENROUTER_API_KEY missing");
    process.exit(2);
  }

  const emptyCounters = (): LocaleStageCounters => ({
    total: 0,
    harness_ok: 0,
    semantic_failed: 0,
    transport_blocked: 0,
    not_run: 0,
  });
  const buckets = emptySummaryBuckets(cases.length);
  const summary: Summary = {
    started_at: new Date().toISOString(),
    start_head: "7ad890fe0341b7416cd3b7a4d98288b70f223ba6",
    total_cases: cases.length,
    harness_ok: 0,
    completed: 0,
    semantic_failed: 0,
    transport_blocked: 0,
    not_run: 0,
    failed: 0,
    transport_blocked_cases: [],
    semantic_failures: [],
    not_run_cases: [],
    locales: Object.fromEntries(LOCALES.map((l) => [l, emptyCounters()])),
    stages: {},
    resolution_coverage: {},
    generation_completed: 0,
    primary_invocation_count: 0,
    http_request_count: 0,
    successful_response_count: 0,
    models: [],
    providers: [],
    reasoning_efforts_observed: [],
    failures: [],
    live_api: "executed",
    verdict: "NOT PASS",
  };

  const evidenceCases: EvidenceCase[] = [];
  const observer = createObserver();
  const restoreFetch = installFetchObserver(observer.observed);
  let transportBlockedReason: string | null = null;

  try {
    for (let i = 0; i < cases.length; i++) {
      const c = cases[i]!;
      const tag = `${c.case_id}_${i}`;
      observer.reset();
      summary.locales[c.locale]!.total += 1;
      summary.stages[c.stage] ??= emptyCounters();
      summary.stages[c.stage]!.total += 1;

      console.log(`\n[${i + 1}/${cases.length}] ${c.case_id}`);
      let evidence: EvidenceCase;

      if (transportBlockedReason) {
        evidence = emptyEvidenceShell(c, "not_run", [
          `skipped_after_transport_block:${transportBlockedReason}`,
        ]);
        recordCaseBucket(buckets, "not_run", c.case_id, {
          reason: evidence.notes[0]!,
        });
        summary.not_run += 1;
        summary.locales[c.locale]!.not_run += 1;
        summary.stages[c.stage]!.not_run += 1;
        summary.not_run_cases.push({
          case_id: c.case_id,
          reason: evidence.notes[0]!,
        });
        evidenceCases.push(evidence);
        writeFileSync(
          join(EVIDENCE_DIR, `${c.case_id}.json`),
          JSON.stringify(evidence, null, 2),
        );
        continue;
      }

      try {
        const result = await c.run({
          observer,
          locale: c.locale,
          tag,
          statement: c.statement,
        });
        const meta = observer.observed.metas[0];
        const identity = assertStrictModelIdentity({
          served_model: meta?.model,
          served_provider: meta?.provider,
        });
        const http = observer.observed.last_http;
        const httpVerified = Boolean(http?.verified);
        const responseText = redactText(result.turn.model_response_text);
        const questionText = redactText(
          result.turn.authorized_question ?? result.turn.plan?.question_text,
        );
        const sanity = languageScriptSanity({
          locale: c.locale,
          response_text: responseText,
          question_text: questionText,
          require_response: c.require_response,
          require_question: c.require_question,
        });
        // Live auto-run never assigns language PASS — human finalize only.
        const language_review = "pending" as const;
        const auto = evaluateAutomatedHarnessOk({
          semantic_ok: result.ok,
          model_identity_ok: identity.ok,
          http_request_verified: httpVerified,
          primary_call_count: observer.observed.call_count,
          generation_completed: observer.observed.generation_completed,
          script_sanity: sanity.script_sanity,
        });
        const gate = evaluateLiveCasePass({
          semantic_ok: result.ok,
          model_identity_ok: identity.ok,
          http_request_verified: httpVerified,
          primary_call_count: observer.observed.call_count,
          generation_completed: observer.observed.generation_completed,
          script_sanity: sanity.script_sanity,
          language_review,
        });
        // Auto run always leaves language_review=pending → final gate.passed false.
        const finalPassed = gate.passed;

        evidence = {
          case_id: c.case_id,
          locale: c.locale,
          stage: c.stage,
          scenario: c.scenario,
          input_fixture_id: `fixture_${c.case_id}`,
          input_statement: c.statement,
          require_response: c.require_response,
          require_question: c.require_question,
          primary_call_count: observer.observed.call_count,
          http_request_count: observer.observed.http_request_count,
          successful_response_count: observer.observed.successful_response_count,
          requested_model: REQUESTED_MODEL,
          served_model: meta?.model ?? "",
          served_provider: meta?.provider ?? "",
          reasoning_effort_requested: POJU_QA_REASONING_EFFORT,
          reasoning_effort_observed: http?.reasoning_effort ?? null,
          http_request_verified: http ? http.verified : "not_verified",
          http_missing_fields: http?.missing_fields ?? ["http_not_observed"],
          generation_completed: observer.observed.generation_completed,
          outcome: finalPassed
            ? "verified"
            : auto.ok
              ? "verified"
              : "semantic_failed",
          semantic_result: result.semantic_result,
          authorization_result: result.authorization_result,
          state_before_hash: stateHash(result.before),
          state_after_hash: stateHash(result.turn.session),
          response_text: responseText,
          question_text: questionText,
          script_sanity: sanity.script_sanity,
          language_review,
          harness_ok: auto.ok,
          notes: [
            ...result.notes,
            ...sanity.notes,
            ...gate.notes,
            ...(identity.ok ? [] : [`model_identity:${identity.reason}`]),
          ],
          structured_snapshot: observer.observed.last_structured,
        };

        summary.primary_invocation_count += observer.observed.call_count;
        summary.http_request_count += observer.observed.http_request_count;
        summary.successful_response_count +=
          observer.observed.successful_response_count;
        if (observer.observed.generation_completed) {
          summary.generation_completed += 1;
        }
        if (meta?.model) summary.models.push(meta.model);
        if (meta?.provider) summary.providers.push(meta.provider);
        if (http?.reasoning_effort) {
          summary.reasoning_efforts_observed.push(http.reasoning_effort);
        }

        if (
          observer.observed.last_error &&
          isTransportBlockError(observer.observed.last_error)
        ) {
          transportBlockedReason = observer.observed.last_error.slice(0, 240);
          evidence.outcome = "transport_blocked";
          evidence.generation_completed = false;
          recordCaseBucket(buckets, "transport_blocked", c.case_id, {
            reason: transportBlockedReason,
          });
          summary.transport_blocked += 1;
          summary.locales[c.locale]!.transport_blocked += 1;
          summary.stages[c.stage]!.transport_blocked += 1;
          summary.transport_blocked_cases.push({
            case_id: c.case_id,
            reason: transportBlockedReason,
          });
          summary.live_api = "transport_blocked";
          summary.failures.push({
            case_id: c.case_id,
            notes: evidence.notes,
          });
          console.error(`  TRANSPORT_BLOCK  ${c.case_id}`, transportBlockedReason);
        } else if (auto.ok) {
          // Harness automation completed; language_review remains pending until human review.
          recordCaseBucket(buckets, "harness_ok", c.case_id, {});
          summary.harness_ok += 1;
          summary.completed += 1;
          summary.locales[c.locale]!.harness_ok += 1;
          summary.stages[c.stage]!.harness_ok += 1;
          console.log(
            `  HARNESS_OK  ${c.case_id} · ${result.semantic_result} · language_review=pending`,
          );
        } else {
          recordCaseBucket(buckets, "semantic_failed", c.case_id, {
            notes: evidence.notes,
          });
          summary.semantic_failed += 1;
          summary.locales[c.locale]!.semantic_failed += 1;
          summary.stages[c.stage]!.semantic_failed += 1;
          summary.semantic_failures.push({
            case_id: c.case_id,
            notes: evidence.notes,
          });
          summary.failures.push({
            case_id: c.case_id,
            notes: evidence.notes,
          });
          console.error(`  FAIL  ${c.case_id}`, evidence.notes.join("; "));
        }

        if (
          observer.observed.generation_completed &&
          result.semantic_result &&
          result.semantic_result !== "none:none" &&
          result.semantic_result !== "not_run" &&
          result.semantic_result !== "exception"
        ) {
          const covKey = `${c.stage}:${result.semantic_result}`;
          summary.resolution_coverage[covKey] ??= [];
          summary.resolution_coverage[covKey]!.push(c.case_id);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const transportMsg = observer.observed.last_error ?? msg;
        const blocked = isTransportBlockError(transportMsg);
        if (blocked) {
          transportBlockedReason = transportMsg.slice(0, 240);
          summary.live_api = "transport_blocked";
        }
        evidence = {
          case_id: c.case_id,
          locale: c.locale,
          stage: c.stage,
          scenario: c.scenario,
          input_fixture_id: `fixture_${c.case_id}`,
          input_statement: c.statement,
          require_response: c.require_response,
          require_question: c.require_question,
          primary_call_count: observer.observed.call_count,
          http_request_count: observer.observed.http_request_count,
          successful_response_count: observer.observed.successful_response_count,
          requested_model: REQUESTED_MODEL,
          served_model: observer.observed.metas[0]?.model ?? "",
          served_provider: observer.observed.metas[0]?.provider ?? "",
          reasoning_effort_requested: POJU_QA_REASONING_EFFORT,
          reasoning_effort_observed:
            observer.observed.last_http?.reasoning_effort ?? null,
          http_request_verified: observer.observed.last_http
            ? observer.observed.last_http.verified
            : "not_verified",
          http_missing_fields:
            observer.observed.last_http?.missing_fields ?? ["http_not_observed"],
          generation_completed: false,
          outcome: blocked ? "transport_blocked" : "semantic_failed",
          semantic_result: "exception",
          authorization_result: "exception",
          state_before_hash: "",
          state_after_hash: "",
          response_text: "",
          question_text: "",
          script_sanity: "n/a",
          language_review: "n/a",
          harness_ok: false,
          notes: [transportMsg],
          structured_snapshot: observer.observed.last_structured,
        };
        summary.primary_invocation_count += observer.observed.call_count;
        summary.http_request_count += observer.observed.http_request_count;
        summary.successful_response_count +=
          observer.observed.successful_response_count;
        if (blocked) {
          recordCaseBucket(buckets, "transport_blocked", c.case_id, {
            reason: transportBlockedReason ?? transportMsg,
          });
          summary.transport_blocked += 1;
          summary.locales[c.locale]!.transport_blocked += 1;
          summary.stages[c.stage]!.transport_blocked += 1;
          summary.transport_blocked_cases.push({
            case_id: c.case_id,
            reason: transportBlockedReason ?? transportMsg,
          });
        } else {
          recordCaseBucket(buckets, "semantic_failed", c.case_id, {
            notes: [transportMsg],
          });
          summary.semantic_failed += 1;
          summary.locales[c.locale]!.semantic_failed += 1;
          summary.stages[c.stage]!.semantic_failed += 1;
          summary.semantic_failures.push({
            case_id: c.case_id,
            notes: [transportMsg],
          });
        }
        summary.failures.push({ case_id: c.case_id, notes: [transportMsg] });
        console.error(
          `  ${blocked ? "TRANSPORT_BLOCK" : "FAIL"}  ${c.case_id}`,
          transportMsg,
        );
      }

      evidenceCases.push(evidence!);
      writeFileSync(
        join(EVIDENCE_DIR, `${c.case_id}.json`),
        JSON.stringify(evidence!, null, 2),
      );
      writeFileSync(
        join(EVIDENCE_DIR, "summary.json"),
        JSON.stringify(
          {
            ...summary,
            finished_at: new Date().toISOString(),
            cases: evidenceCases,
          },
          null,
          2,
        ),
      );
    }
  } finally {
    restoreFetch();
  }

  summary.finished_at = new Date().toISOString();
  summary.harness_ok = buckets.harness_ok;
  summary.completed = buckets.completed;
  summary.semantic_failed = buckets.semantic_failed;
  summary.transport_blocked = buckets.transport_blocked;
  summary.not_run = buckets.not_run;
  summary.transport_blocked_cases = buckets.transport_blocked_cases;
  summary.semantic_failures = buckets.semantic_failures;
  summary.not_run_cases = buckets.not_run_cases;
  summary.failed =
    summary.semantic_failed + summary.transport_blocked + summary.not_run;
  if (!summaryBucketTotalsConsistent(buckets)) {
    summary.failures.push({
      case_id: "_summary",
      notes: ["bucket_totals_inconsistent"],
    });
  }
  // Auto-run never language-passes; final PASS requires finalize script + human manifest.
  summary.verdict =
    summary.harness_ok === summary.total_cases &&
    summary.semantic_failed === 0 &&
    summary.transport_blocked === 0 &&
    summary.not_run === 0 &&
    evidenceCases.every((e) => e.language_review === "pass") &&
    summaryBucketTotalsConsistent(buckets)
      ? "PASS"
      : "NOT PASS";

  writeFileSync(
    join(EVIDENCE_DIR, "summary.json"),
    JSON.stringify({ ...summary, cases: evidenceCases }, null, 2),
  );

  // Seed / refresh review manifest skeleton (all pending) for human finalize.
  const manifestPath = join(EVIDENCE_DIR, "language-review-manifest.json");
  writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        schema: "di21-h-h5-r4-language-review-manifest/v1",
        generated_at: new Date().toISOString(),
        note: "Human reviewers set language_review per case_id; finalize script aggregates. Never batch-pass by locale/stage.",
        entries: evidenceCases.map((e) => ({
          case_id: e.case_id,
          locale: e.locale,
          stage: e.stage,
          outcome: e.outcome,
          review_input_sha256: computeReviewInputSha256({
            case_id: e.case_id,
            locale: e.locale,
            stage: e.stage,
            scenario: e.scenario,
            input_statement: e.input_statement,
            response_text: e.response_text,
            question_text: e.question_text,
          }),
          language_review:
            e.outcome === "transport_blocked" ||
            e.outcome === "not_run" ||
            e.outcome === "blocked_missing_key"
              ? "n/a"
              : "pending",
          checks: {
            locale_correct: null,
            naturalness_ok: null,
            no_unnecessary_mix: null,
            answers_user_intent: null,
            no_internal_leak: null,
            faithful_to_user_input: null,
          },
          notes: [],
        })),
      },
      null,
      2,
    ),
  );

  console.log(
    `\nH5-R4 live done: harness_ok=${summary.harness_ok} semantic_failed=${summary.semantic_failed} transport_blocked=${summary.transport_blocked} not_run=${summary.not_run} generation_completed=${summary.generation_completed} http=${summary.http_request_count} verdict=${summary.verdict}\n`,
  );
  console.log(
    `Language review: edit ${manifestPath} then run scripts/finalize-di21-h-h5-r4-language-review.ts`,
  );
  if (summary.verdict !== "PASS") {
    process.exit(1);
  }
}

const isDirectLiveRun =
  typeof process.argv[1] === "string" &&
  /test-di21-h-h5-r4-multilingual-live-e2e\.(ts|js|mjs|cjs)$/.test(
    process.argv[1].replace(/\\/g, "/"),
  );

if (isDirectLiveRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
