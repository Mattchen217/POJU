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

// ─── env ───────────────────────────────────────────────────────────────────

function loadEnvLocal() {
  const p = resolve(".env.local");
  if (!existsSync(p)) return;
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
loadEnvLocal();

const LOCALES = ["en", "es", "fr", "zh"] as const;
type Locale = (typeof LOCALES)[number];
const NOW = "2026-12-10T16:00:00.000Z";
const EVIDENCE_DIR = join(
  process.cwd(),
  "docs/evidence/di21-h-h5-r4-multilingual-live-e2e",
);
const CODE_A = "v1/dir/DIR-STATUS-QUO/role/status_quo";
const CODE_B = "v1/dir/DIR-OPT-ON-TABLE/role/option";
const REQUESTED_MODEL = "openai/gpt-6-luna-pro";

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
};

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
  };
  return {
    observed,
    reset: () => {
      observed.call_count = 0;
      observed.metas = [];
      observed.last_structured = null;
      observed.last_error = null;
    },
    caller: async (input) => {
      observed.call_count += 1;
      try {
        const result = await callQaGptLunaJson(input);
        observed.metas.push({
          model: result.model || REQUESTED_MODEL,
          provider: result.provider ?? null,
          tokens_used: result.tokens_used ?? 0,
          finish_reason: result.finish_reason ?? null,
        });
        try {
          const raw = extractJson(result.content || "");
          const parsed = JSON.parse(raw) as Record<string, unknown>;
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
            response_text_len:
              typeof (parsed.response as { response_text?: unknown } | undefined)
                ?.response_text === "string"
                ? String(
                    (parsed.response as { response_text: string }).response_text,
                  ).length
                : 0,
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
        }
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        observed.last_error = message.slice(0, 800);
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

function redactText(text: string | null | undefined, max = 280): string {
  const t = (text ?? "").trim();
  if (!t) return "";
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

function languageReview(
  locale: Locale,
  responseText: string | undefined,
  questionText: string | null | undefined,
): { language_review: "pass" | "warn" | "fail"; notes: string[] } {
  const notes: string[] = [];
  const body = `${responseText ?? ""} ${questionText ?? ""}`.trim();
  if (!body) {
    notes.push("empty_user_facing_text");
    return { language_review: "warn", notes };
  }
  const leak =
    /\b(pending_control_resolution|intake_protection_resolution|conflict_clarification_resolution|primary_topic_code)\b/.test(
      body,
    ) || /```/.test(body);
  if (leak) {
    notes.push("internal_field_or_fence_leak");
    return { language_review: "fail", notes };
  }
  const cjk = /[\u4e00-\u9fff]/.test(body);
  const latin = /[A-Za-zÀ-ÿ]/.test(body);
  if (locale === "zh") {
    if (!cjk) notes.push("zh_missing_cjk");
  } else if (!latin) {
    notes.push(`${locale}_missing_latin`);
  }
  // Soft check only — not a semantic lexicon.
  return {
    language_review: notes.length ? "warn" : "pass",
    notes,
  };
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
}): UnresolvedAnswerItem {
  const source_quote = input.text;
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
    authorized_role_codes: input.authorized_role_codes ?? [CODE_A, CODE_B],
    authorized_dir_ids: ["DIR-STATUS-QUO", "DIR-OPT-ON-TABLE"],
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
  | "failed"
  | "not_run"
  | "blocked_missing_key";

type EvidenceCase = {
  case_id: string;
  locale: Locale;
  stage: string;
  scenario: string;
  input_fixture_id: string;
  primary_call_count: number;
  requested_model: string;
  served_model: string;
  served_provider: string;
  reasoning_effort: string;
  outcome: CaseOutcome;
  semantic_result: string;
  authorization_result: string;
  state_before_hash: string;
  state_after_hash: string;
  response_text: string;
  question_text: string;
  language_review: "pass" | "warn" | "fail" | "n/a";
  notes: string[];
  structured_snapshot?: Record<string, unknown> | null;
};

type LiveCase = {
  case_id: string;
  locale: Locale;
  stage: string;
  scenario: string;
  statement: string;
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
      const before = attachPending(base, [item]);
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
      } | null;
      const bound =
        turn.session.pending_answer_resolution === null &&
        turn.session.decision_context!.version > v0;
      const ok =
        observer.observed.call_count === 1 &&
        res?.resolution === "select_role" &&
        (res.role_code === CODE_A || res.role_code === CODE_B) &&
        res.item_id === item.item_id &&
        bound;
      return {
        turn,
        before,
        semantic_result: `${res?.resolution}:${res?.role_code ?? "none"}`,
        authorization_result: bound ? "role_bound" : `not_bound:${turn.persist_error}`,
        ok: Boolean(ok),
        notes: ok ? [] : ["select_role_failed"],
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
    async run({ observer, locale, tag, statement }) {
      const base = ordinarySession(locale, tag);
      const src = `src_pa_${tag}`;
      const seedText =
        row.semantic_kind === "constraint"
          ? locale === "es"
            ? "Quizá necesito al menos unos seis meses de pista."
            : "Maybe I need about six months of runway."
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
        ?.pending_answer_resolution as { resolution?: string } | null;
      const matched = res?.resolution === row.expectResolution;
      let authOk = matched;
      if (row.expectResolution === "unrelated") {
        const attempts =
          turn.session.pending_answer_resolution?.unresolved_items.find(
            (i) => i.item_id === item.item_id,
          )?.attempts ?? attempts0;
        authOk = matched && attempts === attempts0;
      }
      if (row.expectResolution === "refuse") {
        authOk =
          matched &&
          (turn.session.decision_context?.reality_facts.length ?? 0) ===
            (before.decision_context?.reality_facts.length ?? 0);
      }
      return {
        turn,
        before,
        semantic_result: String(res?.resolution ?? "none"),
        authorization_result: matched ? "semantic_ok" : `mismatch:${turn.persist_error}`,
        ok: observer.observed.call_count === 1 && Boolean(authOk),
        notes: matched ? [] : [`expected_${row.expectResolution}`],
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
        kind === "valid_answer" &&
        turn.outcome !== "intake_warned" &&
        turn.outcome !== "intake_locked" &&
        (turn.session.intake_protection?.invalid_streak ?? 0) === 0;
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
      const warnOk = row.expectWarned
        ? turn.outcome === "intake_warned" &&
          (turn.session.intake_protection?.invalid_streak ?? 0) >= 1
        : turn.outcome !== "intake_warned" &&
          (turn.session.intake_protection?.invalid_streak ?? 0) === 0;
      const noGibberish = kind !== "invalid_gibberish";
      return {
        turn,
        before,
        semantic_result: String(kind ?? "none"),
        authorization_result: row.expectWarned ? "warned" : "allowed",
        ok:
          observer.observed.call_count === 1 &&
          matched &&
          warnOk &&
          noGibberish,
        notes: matched ? [] : [`expected_${row.expectKind}_got_${kind}`],
      };
    },
  });
}

// Initial topic × 4
const FRESH_Q: Record<
  Locale,
  { statement: string; expectStakeholder?: "material" | "not_material" | "uncertain" }
> = {
  en: {
    statement:
      "I need to decide whether to leave my corporate job to start a small business with two partners who will share ownership.",
    expectStakeholder: "material",
  },
  es: {
    statement:
      "Tengo que decidir si acepto un traslado interno de ciudad solo por el trabajo, sin cambiar de pareja ni de familia.",
    expectStakeholder: "not_material",
  },
  fr: {
    statement:
      "Je dois choisir entre rester dans mon poste actuel et accepter une promotion locale sans déménager.",
    expectStakeholder: "uncertain",
  },
  zh: {
    statement:
      "我在考虑要不要辞职去创业，目前还没有合伙人细节，主要是职业路径选择。",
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
        const legal = new Set(
          buildTopicClassificationContextPayload().legal_topic_codes,
        );
        const primaryOk =
          hyp?.primary_topic_code == null ||
          legal.has(String(hyp.primary_topic_code));
        const secondaryOk = (hyp?.secondary_topic_codes ?? []).every((c) =>
          legal.has(c),
        );
        const stakeholderOk = row.expectStakeholder
          ? hyp?.stakeholder_relevance === row.expectStakeholder
          : true;
        const ok =
          observer.observed.call_count === 1 &&
          primaryOk &&
          secondaryOk &&
          stakeholderOk &&
          turn.outcome !== "answer_interpretation_failed";
        return {
          turn,
          before,
          semantic_result: `${hyp?.primary_topic_code ?? "null"}:${hyp?.stakeholder_relevance ?? "n/a"}`,
          authorization_result: "bootstrap_ok",
          ok: Boolean(ok),
          notes: ok
            ? []
            : [
                `topic_or_stakeholder_issue primary=${hyp?.primary_topic_code} stake=${hyp?.stakeholder_relevance}`,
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
        const primarySucceeded = Boolean(observer.observed.last_structured);
        const ok =
          observer.observed.call_count === 1 &&
          primarySucceeded &&
          !observer.observed.last_error &&
          turn.outcome !== "intake_warned" &&
          turn.outcome !== "answer_interpretation_failed" &&
          turn.persist_error !== "goal_change_blueprint_updated";
        return {
          turn,
          before,
          semantic_result: primarySucceeded
            ? "clarification_turn"
            : "primary_failed",
          authorization_result: "no_control_apply",
          ok: Boolean(ok),
          notes: ok
            ? []
            : [
                `${kind}_failed pe=${turn.persist_error} out=${turn.outcome}`,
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
      const ok =
        observer.observed.call_count === 1 &&
        res?.resolution === "select_fact" &&
        res?.intent_certainty === "explicit" &&
        res?.conflict_id === target.conflict_id &&
        typeof res?.selected_fact_id === "string" &&
        target.fact_ids.includes(res.selected_fact_id) &&
        row?.state === "clarified" &&
        Boolean(turn.model_response_text?.trim());
      return {
        turn,
        before,
        semantic_result: `${res?.resolution}:${res?.selected_fact_id}`,
        authorization_result: row?.state === "clarified" ? "clarified" : "open",
        ok: Boolean(ok),
        notes: ok ? [] : ["conflict_select_failed"],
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
        ?.conflict_clarification_resolution as { resolution?: string } | null;
      const rowAfter = turn.session.decision_context?.conflicts.find(
        (c) => c.conflict_id === conflictId,
      );
      const ok =
        observer.observed.call_count === 1 &&
        res?.resolution === row.expect &&
        rowAfter?.state === "open" &&
        Boolean(turn.model_response_text?.trim());
      return {
        turn,
        before,
        semantic_result: String(res?.resolution ?? "none"),
        authorization_result: "kept_open",
        ok: Boolean(ok),
        notes: ok ? [] : [`expected_${row.expect}`],
      };
    },
  });
}

assert.equal(cases.length, 57, `expected 57 live cases, got ${cases.length}`);

// ─── runner ────────────────────────────────────────────────────────────────

type Summary = {
  started_at: string;
  finished_at?: string;
  start_head: string;
  total_cases: number;
  completed: number;
  failed: number;
  not_run: number;
  locales: Record<string, { total: number; passed: number; failed: number }>;
  stages: Record<string, { total: number; passed: number; failed: number }>;
  resolution_coverage: Record<string, string[]>;
  primary_generation_count: number;
  models: string[];
  providers: string[];
  failures: Array<{ case_id: string; notes: string[] }>;
  live_api: "executed" | "not_run";
};

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  console.log("\n=== DI21-H H5-R4 Multilingual Live-Model E2E ===\n");
  console.log(`cases=${cases.length} model=${REQUESTED_MODEL} effort=${POJU_QA_REASONING_EFFORT}`);

  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key) {
    const blocked: EvidenceCase[] = cases.map((c) => ({
      case_id: c.case_id,
      locale: c.locale,
      stage: c.stage,
      scenario: c.scenario,
      input_fixture_id: `fixture_${c.case_id}`,
      primary_call_count: 0,
      requested_model: REQUESTED_MODEL,
      served_model: "",
      served_provider: "",
      reasoning_effort: POJU_QA_REASONING_EFFORT,
      outcome: "blocked_missing_key",
      semantic_result: "not_run",
      authorization_result: "not_run",
      state_before_hash: "",
      state_after_hash: "",
      response_text: "",
      question_text: "",
      language_review: "n/a",
      notes: ["OPENROUTER_API_KEY missing"],
    }));
    writeFileSync(
      join(EVIDENCE_DIR, "summary.json"),
      JSON.stringify(
        {
          live_api: "not_run",
          reason: "OPENROUTER_API_KEY missing",
          total_cases: cases.length,
          completed: 0,
          failed: 0,
          not_run: cases.length,
          cases: blocked,
        },
        null,
        2,
      ),
    );
    console.error("NOT RUN — OPENROUTER_API_KEY missing");
    process.exit(2);
  }

  const summary: Summary = {
    started_at: new Date().toISOString(),
    start_head: "457f11e971d2215da829daf7b38c91b8848b7277",
    total_cases: cases.length,
    completed: 0,
    failed: 0,
    not_run: 0,
    locales: Object.fromEntries(
      LOCALES.map((l) => [l, { total: 0, passed: 0, failed: 0 }]),
    ),
    stages: {},
    resolution_coverage: {},
    primary_generation_count: 0,
    models: [],
    providers: [],
    failures: [],
    live_api: "executed",
  };

  const evidenceCases: EvidenceCase[] = [];
  const observer = createObserver();
  let transportBlockedReason: string | null = null;

  for (let i = 0; i < cases.length; i++) {
    const c = cases[i]!;
    const tag = `${c.case_id}_${i}`;
    observer.reset();
    summary.locales[c.locale]!.total += 1;
    summary.stages[c.stage] ??= { total: 0, passed: 0, failed: 0 };
    summary.stages[c.stage]!.total += 1;

    console.log(`\n[${i + 1}/${cases.length}] ${c.case_id}`);
    let evidence: EvidenceCase;

    if (transportBlockedReason) {
      evidence = {
        case_id: c.case_id,
        locale: c.locale,
        stage: c.stage,
        scenario: c.scenario,
        input_fixture_id: `fixture_${c.case_id}`,
        primary_call_count: 0,
        requested_model: REQUESTED_MODEL,
        served_model: "",
        served_provider: "",
        reasoning_effort: POJU_QA_REASONING_EFFORT,
        outcome: "not_run",
        semantic_result: "not_run",
        authorization_result: "not_run",
        state_before_hash: "",
        state_after_hash: "",
        response_text: "",
        question_text: "",
        language_review: "n/a",
        notes: [`skipped_after_transport_block:${transportBlockedReason}`],
      };
      summary.not_run += 1;
      summary.failures.push({ case_id: c.case_id, notes: evidence.notes });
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
      const lang = languageReview(
        c.locale,
        result.turn.model_response_text,
        result.turn.authorized_question ?? result.turn.plan?.question_text,
      );
      const modelOk = !meta || meta.model === REQUESTED_MODEL || meta.model.includes("gpt-6-luna-pro");
      const callOk = observer.observed.call_count === 1;
      const passed = result.ok && modelOk && callOk && lang.language_review !== "fail";
      evidence = {
        case_id: c.case_id,
        locale: c.locale,
        stage: c.stage,
        scenario: c.scenario,
        input_fixture_id: `fixture_${c.case_id}`,
        primary_call_count: observer.observed.call_count,
        requested_model: REQUESTED_MODEL,
        served_model: meta?.model ?? "",
        served_provider: meta?.provider ?? "",
        reasoning_effort: POJU_QA_REASONING_EFFORT,
        outcome: passed ? "verified" : "failed",
        semantic_result: result.semantic_result,
        authorization_result: result.authorization_result,
        state_before_hash: stateHash(result.before),
        state_after_hash: stateHash(result.turn.session),
        response_text: redactText(result.turn.model_response_text),
        question_text: redactText(
          result.turn.authorized_question ?? result.turn.plan?.question_text,
        ),
        language_review: lang.language_review,
        notes: [
          ...result.notes,
          ...lang.notes,
          ...(modelOk ? [] : ["model_mismatch"]),
          ...(callOk ? [] : [`call_count=${observer.observed.call_count}`]),
          ...(observer.observed.last_error
            ? [`transport_error=${observer.observed.last_error}`]
            : []),
        ],
        structured_snapshot: observer.observed.last_structured,
      };
      summary.primary_generation_count += observer.observed.call_count;
      if (meta?.model) summary.models.push(meta.model);
      if (meta?.provider) summary.providers.push(meta.provider);
      if (
        observer.observed.last_error &&
        /not available in your region|openrouter_http_403|Geo Restrictions/i.test(
          observer.observed.last_error,
        )
      ) {
        transportBlockedReason = observer.observed.last_error.slice(0, 240);
      }
      if (passed) {
        summary.completed += 1;
        summary.locales[c.locale]!.passed += 1;
        summary.stages[c.stage]!.passed += 1;
        console.log(`  PASS  ${c.case_id} · ${result.semantic_result}`);
      } else {
        summary.failed += 1;
        summary.locales[c.locale]!.failed += 1;
        summary.stages[c.stage]!.failed += 1;
        summary.failures.push({ case_id: c.case_id, notes: evidence.notes });
        console.error(`  FAIL  ${c.case_id}`, evidence.notes.join("; "));
      }
      const covKey = `${c.stage}:${result.semantic_result}`;
      summary.resolution_coverage[covKey] ??= [];
      summary.resolution_coverage[covKey]!.push(c.case_id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const transportMsg = observer.observed.last_error ?? msg;
      if (
        /not available in your region|openrouter_http_403|Geo Restrictions/i.test(
          transportMsg,
        )
      ) {
        transportBlockedReason = transportMsg.slice(0, 240);
      }
      evidence = {
        case_id: c.case_id,
        locale: c.locale,
        stage: c.stage,
        scenario: c.scenario,
        input_fixture_id: `fixture_${c.case_id}`,
        primary_call_count: observer.observed.call_count,
        requested_model: REQUESTED_MODEL,
        served_model: observer.observed.metas[0]?.model ?? "",
        served_provider: observer.observed.metas[0]?.provider ?? "",
        reasoning_effort: POJU_QA_REASONING_EFFORT,
        outcome: "failed",
        semantic_result: "exception",
        authorization_result: "exception",
        state_before_hash: "",
        state_after_hash: "",
        response_text: "",
        question_text: "",
        language_review: "n/a",
        notes: [transportMsg],
        structured_snapshot: observer.observed.last_structured,
      };
      summary.failed += 1;
      summary.locales[c.locale]!.failed += 1;
      summary.stages[c.stage]!.failed += 1;
      summary.failures.push({ case_id: c.case_id, notes: [transportMsg] });
      summary.primary_generation_count += observer.observed.call_count;
      console.error(`  FAIL  ${c.case_id} exception`, transportMsg);
    }

    evidenceCases.push(evidence);
    writeFileSync(
      join(EVIDENCE_DIR, `${c.case_id}.json`),
      JSON.stringify(evidence, null, 2),
    );
    // Incremental summary for long runs
    writeFileSync(
      join(EVIDENCE_DIR, "summary.json"),
      JSON.stringify(
        { ...summary, finished_at: new Date().toISOString(), cases: evidenceCases },
        null,
        2,
      ),
    );
  }

  summary.finished_at = new Date().toISOString();
  writeFileSync(
    join(EVIDENCE_DIR, "summary.json"),
    JSON.stringify({ ...summary, cases: evidenceCases }, null, 2),
  );

  console.log(
    `\nH5-R4 live done: verified=${summary.completed} failed=${summary.failed} generations=${summary.primary_generation_count}\n`,
  );
  if (summary.failed > 0 || summary.completed !== summary.total_cases) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
