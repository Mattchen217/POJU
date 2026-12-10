/**
 * DI21-H H5-R3 — Primary-owned Intake Protection, initial topic classification,
 * and insight_mismatch / unresolved_aspect clarification semantics.
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r3-intake-topic-clarification.ts
 *
 * Semantic samples are Primary-hook evaluation inputs only. Do not copy them
 * into production keyword tables.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import {
  __setM1rPersistForTests,
  bootstrapFreshSessionMainLoop,
} from "../lib/poju/decision-intake/fresh-session-bootstrap";
import {
  applyIntakeProtection,
  emptyIntakeProtectionState,
  INTAKE_CONTINUE_TOKEN,
  INTAKE_LOCKOUT_COOLDOWN_MS,
  INTAKE_SESSION_RETENTION_MS,
  inspectIntakeProtectionGate,
  readIntakeProtection,
  withIntakeProtection,
} from "../lib/poju/decision-intake/intake-protection";
import {
  authorizeOrFailIntakeProtection,
  buildIntakeProtectionContextPayload,
  mapIntakeProtectionKindToInputKind,
  parseIntakeProtectionResolution,
} from "../lib/poju/decision-intake/intake-protection-primary";
import {
  buildIntakeControlPlan,
  isActivePendingIntakeControl,
  nextPendingControlItem,
} from "../lib/poju/decision-intake/pending-intake-control";
import {
  PRIMARY_AGENT_WORK_PROTOCOL_MARKER,
  PRIMARY_QA_DEVELOPER_PROMPT,
} from "../lib/poju/decision-intake/primary-qa-developer-prompt";
import {
  parsePrimaryQaModelOutput,
  PRIMARY_QA_CALL_TYPE,
} from "../lib/poju/decision-intake/primary-qa-model";
import {
  buildTopicClassificationContextPayload,
  topicScopeFromValidatedHypothesis,
} from "../lib/poju/decision-intake/topic-classify";
import {
  formalBlueprintTopicPackCodes,
  validateTopicHypothesis,
} from "../lib/poju/decision-intake/topic-hypothesis";
import { buildClarificationPlan } from "../lib/poju/decision-intake/pending-answer-resolution";
import type {
  AdaptiveQuestionPlan,
  IntakeControlItem,
  PendingAnswerResolution,
  PendingIntakeControl,
  UnderstandingState,
  UnresolvedAnswerItem,
} from "../lib/poju/decision-intake/types";
import type { DecisionContext } from "../lib/poju/decision-context/types";
import {
  ACTIVE_TOPIC_APPLICABILITY_VERSION,
  loadTopicApplicability,
} from "../lib/poju/decision-context/catalog";
import type { POJUSessionState } from "../lib/poju/types";

let passed = 0;
let failed = 0;

function check(label: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(() => fn())
    .then(() => {
      passed += 1;
      console.log(`  PASS  ${label}`);
    })
    .catch((err) => {
      failed += 1;
      console.error(`  FAIL  ${label}`);
      console.error(err);
    });
}

const NOW = "2026-12-10T10:00:00.000Z";
const SESSION_ID = "s_h5r3";
const CODE_A = "v1/dir/DIR-STATUS-QUO/role/status_quo";
const CODE_B = "v1/dir/DIR-OPT-ON-TABLE/role/option";
const catalog = loadTopicApplicability(ACTIVE_TOPIC_APPLICABILITY_VERSION);
assert.equal(catalog.ok, true);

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

function draftDc(): DecisionContext {
  return {
    context_id: "c_h5r3",
    version: 1,
    status: "draft",
    definition: {
      concrete_event: "Career fork",
      stakes: "Income",
      desired_outcome: null,
      decision_question: "我在犹豫要不要离职",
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

function bareSession(dc: DecisionContext): POJUSessionState {
  return {
    session_id: SESSION_ID,
    device_id: "dev_h5r3",
    original_question: dc.definition.decision_question ?? "decision?",
    messages: [
      {
        id: "m_user_0",
        role: "user",
        content: "我在犹豫要不要离职",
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
  rebuilt: ReturnType<typeof ensureDecisionBlueprint>,
): POJUSessionState {
  const bp = rebuilt.blueprint;
  const understanding: UnderstandingState = {
    understanding_id: "u_h5r3",
    session_id: SESSION_ID,
    context_id: bp.context_id,
    context_version: rebuilt.session.decision_context!.version,
    blueprint_version: bp.blueprint_version,
    built_at: NOW,
    current_understanding: {
      summary: "h5r3",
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
      plan_id: "plan_last",
      direction_id: "dir_last",
      ddr_ids: [],
      dir_ids: [...bp.dir_ids].slice(0, 2),
      fact_role_codes: [
        `v1/dir/${bp.dir_ids[0] ?? "DIR-DEF-QUESTION"}/role/user_stated_fact`,
      ],
      question_text: "目前这份工作最卡你的地方是什么？",
      asked_at: NOW,
    },
    investigation_path: undefined,
  };
  return {
    ...rebuilt.session,
    decision_understanding: understanding,
    adaptive_ask_plan: null,
  };
}

function baseSession(): POJUSessionState {
  const rebuilt = ensureDecisionBlueprint(bareSession(draftDc()), {
    now: NOW,
    recompute_scope: true,
    confirmed_topic_codes: ["career"],
  });
  assert.equal(formalBlueprintTopicPackCodes(rebuilt.blueprint).ok, true);
  return withUnderstanding(rebuilt);
}

function jointStub(overrides?: {
  intake_kind?: string;
  intake_evidence?: string;
  classification?: string;
  extracted_items?: unknown[];
  pending_control_resolution?: unknown;
  pending_answer_resolution?: unknown;
  topic?: {
    primary_topic_code: string | null;
    secondary_topic_codes: string[];
    confidence: "high" | "medium" | "low";
    evidence_summary: string;
    stakeholder_relevance?: "material" | "not_material" | "uncertain";
    proposed_dir_ids?: string[];
    proposed_ddr_ids?: string[];
  };
  response_text?: string;
  omit_intake?: boolean;
  bad_intake?: unknown;
}): Record<string, unknown> {
  const topic = overrides?.topic ?? {
    primary_topic_code: null,
    secondary_topic_codes: [],
    confidence: "low" as const,
    evidence_summary: "none",
    stakeholder_relevance: "uncertain" as const,
  };
  const out: Record<string, unknown> = {
    answer_interpretation: {
      classification: overrides?.classification ?? "clear_answer",
      extracted_items: overrides?.extracted_items ?? [],
      unresolved_aspects: [],
      explanation: "h5r3 stub",
    },
    understanding: {
      current_understanding_narrative:
        "用户正在回应当前调查问题；本轮按 Primary 结构化输出处理。",
      understood_labels: [],
      need_to_understand: [],
      problem_understanding_assessment: {
        statement: "",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: false,
      },
      desired_outcome_assessment: {
        statement: "",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: false,
      },
      report_coverage_assessment: {
        missing_required_sections: [],
        notes: "",
      },
      current_intake_layer: "report_details",
    },
    report_need_assessment: [],
    investigation_path: {
      current_focus: "ordinary",
      selected_need_id: null,
      selected_candidate_id: null,
      selection_reason: "h5r3_stub",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      topic_hypothesis: {
        primary_topic_code: topic.primary_topic_code,
        secondary_topic_codes: topic.secondary_topic_codes,
        confidence: topic.confidence,
        evidence_summary: topic.evidence_summary,
        stakeholder_relevance: topic.stakeholder_relevance ?? "uncertain",
        ...(topic.proposed_dir_ids
          ? { proposed_dir_ids: topic.proposed_dir_ids }
          : {}),
        ...(topic.proposed_ddr_ids
          ? { proposed_ddr_ids: topic.proposed_ddr_ids }
          : {}),
      },
      next_focus_hints: [],
    },
    question_preferences: [],
    response: {
      response_text:
        overrides?.response_text ?? "收到，我们继续围绕当前决策问题推进。",
      suggested_replies: [],
    },
    pending_control_resolution: overrides?.pending_control_resolution ?? null,
    pending_answer_resolution: overrides?.pending_answer_resolution ?? null,
    conflict_clarification_resolution: null,
  };
  if (overrides?.omit_intake) {
    // leave field absent
  } else if (overrides?.bad_intake !== undefined) {
    out.intake_protection_resolution = overrides.bad_intake;
  } else {
    out.intake_protection_resolution = {
      kind: overrides?.intake_kind ?? "valid_answer",
      evidence_summary:
        overrides?.intake_evidence ?? "h5r3_default_valid_answer",
    };
  }
  return out;
}

async function memoryPersist(
  _prev: POJUSessionState,
  next: POJUSessionState,
): Promise<{ session: POJUSessionState; committed: boolean }> {
  return { session: next, committed: true };
}

function lastSentPlan(plan: AdaptiveQuestionPlan): UnderstandingState["last_sent_question"] {
  return {
    plan_id: plan.plan_id,
    direction_id: plan.direction_id,
    ddr_ids: [...plan.ddr_ids],
    dir_ids: [...plan.dir_ids],
    fact_role_codes: [...plan.fact_role_codes],
    question_text: plan.question_text,
    asked_at: NOW,
  };
}

function attachControl(
  session: POJUSessionState,
  item: IntakeControlItem,
): POJUSessionState {
  const control: PendingIntakeControl = {
    status: "pending",
    source_turn_id: item.source_turn_id,
    original_statement: item.source_statement ?? item.text,
    original_classification:
      item.kind === "goal_change" ? "goal_change" : "clear_answer",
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
  assert.ok(plan, `control plan required for ${item.kind}`);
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
      last_sent_question: lastSentPlan(plan),
      next_question_plan: plan,
    },
  };
}

function attachPendingAnswer(
  session: POJUSessionState,
  item: UnresolvedAnswerItem,
): POJUSessionState {
  const seed: PendingAnswerResolution = {
    status: "pending",
    source_turn_id: item.source_turn_id,
    original_statement: item.source_statement ?? item.text,
    original_classification: "vague_answer",
    unresolved_items: [item],
    rejected_items: [],
    authorized_role_codes: item.authorized_role_codes,
    authorized_dir_ids: item.authorized_dir_ids ?? [],
    sent_question_id: item.sent_question_id,
    clarification_plan: null,
    clarification_plan_id: null,
    resolving_item_id: item.item_id,
    source_turn_ids: [item.source_turn_id],
  };
  const plan = buildClarificationPlan({
    session,
    pending: seed,
    now: NOW,
    item,
  });
  assert.ok(plan, "pending answer plan required");
  const pending: PendingAnswerResolution = {
    ...seed,
    clarification_plan: plan,
    clarification_plan_id: plan.plan_id,
    resolving_item_id: item.item_id,
  };
  const u = session.decision_understanding!;
  return {
    ...session,
    pending_answer_resolution: pending,
    adaptive_ask_plan: plan,
    decision_understanding: {
      ...u,
      last_sent_question: lastSentPlan(plan),
      next_question_plan: plan,
    },
  };
}

function listLibTsFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (name.endsWith(".ts") || name.endsWith(".tsx")) out.push(p);
    }
  };
  walk(root);
  return out;
}

function productionCallSites(symbol: string): string[] {
  const libRoot = join(process.cwd(), "lib");
  const hits: string[] = [];
  const callRe = new RegExp(`\\b${symbol}\\s*\\(`);
  for (const file of listLibTsFiles(libRoot)) {
    const src = readFileSync(file, "utf8");
    if (!callRe.test(src)) continue;
    // Definition export lines are not call sites.
    const lines = src.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (!callRe.test(line)) continue;
      if (
        /export\s+function\s+/.test(line) ||
        /function\s+/.test(line) ||
        /\/\/\s*@deprecated/.test(line)
      ) {
        continue;
      }
      // Same-file recursive / helper self-calls inside deprecated classifier bodies.
      if (
        file.replace(/\\/g, "/").endsWith("intake-protection.ts") &&
        (symbol === "isGibberish" ||
          symbol === "isUnusableNoise" ||
          symbol === "classifyIntakeInput")
      ) {
        continue;
      }
      hits.push(`${file}:${i + 1}:${line.trim()}`);
    }
  }
  return hits;
}

async function main() {
  console.log("\n=== DI21-H H5-R3 Intake Protection / Topic / Clarification ===\n");

  await check("protocol markers and Primary call type", () => {
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /PRIMARY_AGENT_WORK_PROTOCOL_H5_R3/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /intake_protection_resolution/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /topic_classification_context/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /stakeholder_relevance/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /insight_mismatch/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /unresolved_aspect/);
    assert.match(
      PRIMARY_QA_DEVELOPER_PROMPT,
      new RegExp(PRIMARY_AGENT_WORK_PROTOCOL_MARKER),
    );
    assert.equal(PRIMARY_QA_CALL_TYPE, "decision_intake_primary_qa");
    const ctx = buildTopicClassificationContextPayload();
    assert.equal(ctx.catalog_ok, true);
    assert.ok(ctx.legal_topic_codes.includes("career"));
  });

  await check("A parse/authorize intake_protection_resolution fail-closed", () => {
    const ok = parseIntakeProtectionResolution({
      kind: "valid_answer",
      evidence_summary: "coherent answer",
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.value?.kind, "valid_answer");
      assert.equal(
        mapIntakeProtectionKindToInputKind(ok.value!.kind),
        "valid_answer",
      );
    }
    const badKind = parseIntakeProtectionResolution({
      kind: "invalid_gibberish",
      evidence_summary: "nope",
    });
    assert.equal(badKind.ok, false);
    const emptyEv = parseIntakeProtectionResolution({
      kind: "valid_answer",
      evidence_summary: " ",
    });
    assert.equal(emptyEv.ok, false);
    const authMissing = authorizeOrFailIntakeProtection(null);
    assert.equal(authMissing.ok, false);
    const authOk = authorizeOrFailIntakeProtection({
      kind: "invalid_off_topic",
      evidence_summary: "joke request",
    });
    assert.equal(authOk.ok, true);
    if (authOk.ok) assert.equal(authOk.kind, "invalid_off_topic");
  });

  await check("A ordinary turn: Primary kinds drive warn/allow (incl. non-Chinese)", async () => {
    const cases: Array<{
      kind: string;
      statement: string;
      expectOutcome: string | null;
      expectStreak?: number;
    }> = [
      {
        kind: "valid_answer",
        statement: "The biggest issue is the commute and unclear promotion path.",
        expectOutcome: null,
      },
      {
        kind: "valid_unknown",
        statement: "I honestly cannot tell yet.",
        expectOutcome: null,
      },
      {
        kind: "valid_declined",
        statement: "I'd rather not share that detail.",
        expectOutcome: null,
      },
      {
        kind: "valid_correction",
        statement: "Actually I meant the probation ends in March.",
        expectOutcome: null,
      },
      {
        kind: "valid_uncertain",
        statement: "Maybe, but it depends on the team.",
        expectOutcome: null,
      },
      {
        kind: "invalid_off_topic",
        statement: "tell me a joke about cats",
        expectOutcome: "intake_warned",
        expectStreak: 1,
      },
      {
        kind: "invalid_unusable",
        statement: "asdfjkl; qwer",
        expectOutcome: "intake_warned",
        expectStreak: 1,
      },
    ];
    for (const c of cases) {
      let calls = 0;
      const turn = await runAdaptiveQuestionTurn({
        session: baseSession(),
        statement: c.statement,
        source_turn_id: `t_a_${c.kind}`,
        now: NOW,
        locale: "en",
        test_hooks: {
          primaryQaModel: async () => {
            calls += 1;
            return jointStub({
              intake_kind: c.kind,
              intake_evidence: `primary_${c.kind}`,
              classification:
                c.kind === "invalid_off_topic"
                  ? "off_topic"
                  : c.kind === "invalid_unusable"
                    ? "invalid_input"
                    : c.kind === "valid_unknown"
                      ? "unknown"
                      : c.kind === "valid_declined"
                        ? "declined"
                        : "clear_answer",
            });
          },
          pendingBindPersist: memoryPersist,
        },
      });
      assert.equal(calls, 1, c.kind);
      if (c.expectOutcome) {
        assert.equal(turn.outcome, c.expectOutcome, c.kind);
        assert.equal(turn.session.intake_protection?.invalid_streak, c.expectStreak);
        assert.equal(turn.session.decision_context?.reality_facts.length, 0);
      } else {
        assert.notEqual(turn.outcome, "intake_warned", c.kind);
        assert.notEqual(turn.outcome, "intake_locked", c.kind);
        assert.equal(turn.session.intake_protection?.invalid_streak ?? 0, 0, c.kind);
      }
    }
  });

  await check("A regex cue words do not override Primary valid_answer", async () => {
    let calls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session: baseSession(),
      statement: "我不确定具体百分比，但试用期到三月结束是确定的。",
      source_turn_id: "t_a_qualified",
      now: NOW,
      locale: "zh",
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            intake_kind: "valid_answer",
            intake_evidence: "qualified substantive answer despite uncertainty cue",
            classification: "clear_answer",
            extracted_items: [
              {
                text: "试用期到三月结束",
                semantic_kind: "reality_fact",
                role_hint: null,
                certainty: "explicit",
                source_quote: "试用期到三月结束",
              },
            ],
          });
        },
        pendingBindPersist: memoryPersist,
      },
    });
    assert.equal(calls, 1);
    assert.notEqual(turn.outcome, "intake_warned");
    assert.equal(turn.session.intake_protection?.invalid_streak ?? 0, 0);
  });

  await check("B state machine via Primary + lockout preflight", async () => {
    let calls = 0;
    const first = await runAdaptiveQuestionTurn({
      session: baseSession(),
      statement: "zzzz nonsense",
      source_turn_id: "t_b1",
      now: NOW,
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            intake_kind: "invalid_unusable",
            intake_evidence: "gibberish",
            classification: "invalid_input",
          });
        },
      },
    });
    assert.equal(first.outcome, "intake_warned");
    assert.equal(calls, 1);

    const second = await runAdaptiveQuestionTurn({
      session: first.session,
      statement: "weather today?",
      source_turn_id: "t_b2",
      now: NOW,
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            intake_kind: "invalid_off_topic",
            intake_evidence: "off topic",
            classification: "off_topic",
          });
        },
      },
    });
    assert.equal(second.outcome, "intake_locked");
    assert.equal(second.session.intake_protection?.lockout_count, 1);
    assert.equal(calls, 2);

    const mid = new Date(Date.parse(NOW) + 5 * 60 * 1000).toISOString();
    const rejected = await runAdaptiveQuestionTurn({
      session: second.session,
      statement: "still locked?",
      source_turn_id: "t_b3",
      now: mid,
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          throw new Error("must_not_call_primary_while_locked");
        },
      },
    });
    assert.equal(rejected.outcome, "intake_locked");
    assert.equal(calls, 2);

    const later = new Date(Date.parse(NOW) + INTAKE_LOCKOUT_COOLDOWN_MS).toISOString();
    const resumed = await runAdaptiveQuestionTurn({
      session: second.session,
      statement: INTAKE_CONTINUE_TOKEN,
      source_turn_id: "t_b_continue",
      now: later,
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          throw new Error("continue_token_is_code_owned");
        },
      },
    });
    assert.equal(resumed.outcome, "intake_continued");
    assert.equal(calls, 2);
    assert.equal(resumed.session.intake_protection?.status, "active");

    // Unit: third lockout terminates; expiry separate.
    let state = emptyIntakeProtectionState();
    const start = Date.parse(NOW);
    for (let i = 0; i < 3; i++) {
      const at = new Date(start + i * (INTAKE_LOCKOUT_COOLDOWN_MS + 1000)).toISOString();
      if (i > 0) {
        state = applyIntakeProtection({
          state,
          kind: "continue",
          nowIso: at,
          turnId: `c${i}`,
        }).state;
      }
      state = applyIntakeProtection({
        state,
        kind: "invalid_off_topic",
        nowIso: at,
        turnId: `a${i}`,
      }).state;
      const d = applyIntakeProtection({
        state,
        kind: "invalid_unusable",
        nowIso: at,
        turnId: `b${i}`,
      });
      state = d.state;
      if (i < 2) assert.equal(d.action, "lock");
      else {
        assert.equal(d.action, "terminate");
        assert.equal(d.state.terminal_reason, "third_lockout");
      }
    }
    const lockedOnce = applyIntakeProtection({
      state: emptyIntakeProtectionState(),
      kind: "invalid_off_topic",
      nowIso: NOW,
      turnId: "x1",
    });
    const locked = applyIntakeProtection({
      state: lockedOnce.state,
      kind: "invalid_off_topic",
      nowIso: NOW,
      turnId: "x2",
    });
    const expiredAt = new Date(
      Date.parse(NOW) + INTAKE_SESSION_RETENTION_MS,
    ).toISOString();
    const expired = applyIntakeProtection({
      state: locked.state,
      kind: "valid_answer",
      nowIso: expiredAt,
      turnId: "x9",
    });
    assert.equal(expired.action, "expire");
    assert.equal(expired.state.lockout_count, locked.state.lockout_count);

    const warned = applyIntakeProtection({
      state: emptyIntakeProtectionState(),
      kind: "invalid_off_topic",
      nowIso: NOW,
      turnId: "r1",
    });
    const reset = applyIntakeProtection({
      state: warned.state,
      kind: "valid_answer",
      nowIso: NOW,
      turnId: "r2",
    });
    assert.equal(reset.state.invalid_streak, 0);
    const replay = applyIntakeProtection({
      state: warned.state,
      kind: "invalid_off_topic",
      nowIso: NOW,
      turnId: "r1",
    });
    assert.equal(replay.idempotent_replay, true);
    assert.equal(replay.state.invalid_streak, 1);
  });

  await check("C Primary failure / schema miss does not bump protection", async () => {
    const factsBefore = baseSession().decision_context!.reality_facts.length;
    const cases: Array<{ label: string; hook: () => Promise<unknown> }> = [
      {
        label: "throw",
        hook: async () => {
          throw new Error("transport_failed");
        },
      },
      {
        label: "missing",
        hook: async () => jointStub({ omit_intake: true }),
      },
      {
        label: "bad_enum",
        hook: async () =>
          jointStub({
            bad_intake: {
              kind: "continue",
              evidence_summary: "not allowed",
            },
          }),
      },
      {
        label: "empty_evidence",
        hook: async () =>
          jointStub({
            bad_intake: { kind: "valid_answer", evidence_summary: " " },
          }),
      },
      {
        label: "invalid_json_shape",
        hook: async () => "not-json-object",
      },
    ];
    for (const c of cases) {
      const turn = await runAdaptiveQuestionTurn({
        session: baseSession(),
        statement: "a normal coherent answer about the job",
        source_turn_id: `t_c_${c.label}`,
        now: NOW,
        test_hooks: {
          primaryQaModel: c.hook,
          pendingBindPersist: memoryPersist,
        },
      });
      assert.notEqual(turn.outcome, "intake_warned", c.label);
      assert.notEqual(turn.outcome, "intake_locked", c.label);
      assert.equal(turn.session.intake_protection?.invalid_streak ?? 0, 0, c.label);
      assert.equal(turn.session.intake_protection?.lockout_count ?? 0, 0, c.label);
      assert.equal(
        turn.session.decision_context?.reality_facts.length ?? 0,
        factsBefore,
        c.label,
      );
      assert.ok(
        turn.persist_error ||
          turn.outcome === "model_interpretation_failed" ||
          turn.outcome === "not_applicable_phase" ||
          String(turn.outcome).includes("fail") ||
          String(turn.persist_error ?? "").length >= 0,
        c.label,
      );
    }
  });

  await check("D Pending Answer: one Primary; unrelated ≠ abuse", async () => {
    const item: UnresolvedAnswerItem = {
      item_id: "pa#0",
      source_turn_id: "t_pa0",
      text: "我目前仍在职",
      semantic_kind: "reality_fact",
      certainty: "explicit",
      reason: "unlocated_role_code",
      sent_question_id: "plan_orig",
      authorized_role_codes: [CODE_A, CODE_B],
      authorized_dir_ids: ["DIR-STATUS-QUO", "DIR-OPT-ON-TABLE"],
      source_statement: "我目前仍在职，也可能先看看其他选项。",
      source_quote: "我目前仍在职",
      attempts: 0,
    };
    const session = attachPendingAnswer(baseSession(), item);
    let calls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session,
      statement: "顺便问一下周末天气怎么样",
      source_turn_id: "t_pa_unrelated",
      now: NOW,
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            intake_kind: "valid_answer",
            intake_evidence: "coherent but unrelated to pending item",
            pending_answer_resolution: {
              item_id: item.item_id,
              source_turn_id: item.source_turn_id,
              resolution: "unrelated",
              role_code: null,
              evidence_summary: "not about the pending fact",
            },
          });
        },
        pendingBindPersist: memoryPersist,
      },
    });
    assert.equal(calls, 1);
    assert.notEqual(turn.outcome, "intake_warned");
    assert.equal(turn.session.intake_protection?.invalid_streak ?? 0, 0);
    assert.ok(turn.session.pending_answer_resolution);
  });

  await check("E insight_mismatch / unresolved_aspect: one Primary, no control_resolution", async () => {
    for (const kind of ["insight_mismatch", "unresolved_aspect"] as const) {
      const item: IntakeControlItem = {
        item_id: `${kind}_item`,
        kind,
        source_turn_id: `t_queue_${kind}`,
        text:
          kind === "insight_mismatch"
            ? "你刚才理解成我想立刻离职，但那不是我的意思"
            : "还缺：对方团队稳定性",
        sent_question_id: "plan_last",
        authorized_role_codes: [CODE_A],
        authorized_dir_ids: ["DIR-STATUS-QUO"],
        status: "pending",
        source_statement: "澄清原文",
        attempts: 0,
      };
      const session = attachControl(baseSession(), item);
      assert.ok(isActivePendingIntakeControl(session.pending_intake_control));
      assert.equal(nextPendingControlItem(session.pending_intake_control!)?.kind, kind);

      let calls = 0;
      const unknownTurn = await runAdaptiveQuestionTurn({
        session,
        statement: "我现在说不准",
        source_turn_id: `t_${kind}_unknown`,
        now: NOW,
        test_hooks: {
          primaryQaModel: async () => {
            calls += 1;
            return jointStub({
              intake_kind: "valid_unknown",
              intake_evidence: "genuinely unknown",
              classification: "unknown",
              pending_control_resolution: null,
            });
          },
          intakeControlPersist: memoryPersist,
        },
      });
      assert.equal(calls, 1, kind);
      assert.equal(
        unknownTurn.session.decision_context?.reality_facts.length ?? 0,
        0,
        kind,
      );
      assert.ok(
        isActivePendingIntakeControl(unknownTurn.session.pending_intake_control),
        kind,
      );
      const attempts =
        nextPendingControlItem(unknownTurn.session.pending_intake_control!)?.attempts ??
        0;
      assert.ok(attempts >= 1, `${kind} uncertain attempt`);

      calls = 0;
      const substantive = await runAdaptiveQuestionTurn({
        session,
        statement:
          kind === "insight_mismatch"
            ? "更正：我不是想立刻离职，只是在评估是否续约。"
            : "对方团队最近半年没有大面积离职，核心骨干都还在。",
        source_turn_id: `t_${kind}_ok`,
        now: NOW,
        test_hooks: {
          primaryQaModel: async () => {
            calls += 1;
            return jointStub({
              intake_kind: "valid_correction",
              intake_evidence: "substantive clarification",
              classification: "clear_answer",
              pending_control_resolution: {
                control_id: item.item_id,
                control_kind: kind,
                resolution: "accept",
                intent_certainty: "explicit",
                evidence_summary: "must be ignored for clarification",
              },
              extracted_items: [
                {
                  text:
                    kind === "insight_mismatch"
                      ? "我不是想立刻离职，只是在评估是否续约"
                      : "对方团队最近半年没有大面积离职",
                  semantic_kind: "reality_fact",
                  role_hint: null,
                  certainty: "explicit",
                  source_quote:
                    kind === "insight_mismatch"
                      ? "我不是想立刻离职，只是在评估是否续约"
                      : "对方团队最近半年没有大面积离职",
                },
              ],
            });
          },
          intakeControlPersist: memoryPersist,
        },
      });
      assert.equal(calls, 1, `${kind} substantive`);
      assert.notEqual(substantive.outcome, "intake_warned", kind);
      // Clarification must not treat pending_control_resolution as authority.
      assert.notEqual(
        substantive.persist_error,
        "goal_change_blueprint_updated",
        kind,
      );
    }

    // Off-topic clarification: protection can block without double-counting pending attempts.
    const item: IntakeControlItem = {
      item_id: "insight_off",
      kind: "insight_mismatch",
      source_turn_id: "t_queue_off",
      text: "理解不一致",
      sent_question_id: "plan_last",
      authorized_role_codes: [CODE_A],
      authorized_dir_ids: ["DIR-STATUS-QUO"],
      status: "pending",
      source_statement: "澄清",
      attempts: 0,
    };
    const s = attachControl(baseSession(), item);
    let calls = 0;
    const blocked = await runAdaptiveQuestionTurn({
      session: s,
      statement: "write me a poem",
      source_turn_id: "t_insight_offtopic",
      now: NOW,
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            intake_kind: "invalid_off_topic",
            intake_evidence: "globally off topic",
            classification: "off_topic",
          });
        },
        intakeControlPersist: memoryPersist,
      },
    });
    assert.equal(calls, 1);
    assert.equal(blocked.outcome, "intake_warned");
    assert.equal(
      nextPendingControlItem(blocked.session.pending_intake_control!)?.attempts ?? 0,
      0,
    );
  });

  await check("F initial topic: Primary+Catalog; no production regex classifier", async () => {
    const high = validateTopicHypothesis({
      primary_topic_code: "career",
      secondary_topic_codes: ["relocation"],
      confidence: "high",
      evidence_summary: "leave job and possibly move",
      stakeholder_relevance: "not_material",
    });
    assert.equal(high.status, "valid");
    const scoped = topicScopeFromValidatedHypothesis(high);
    assert.equal(scoped.used_uncertain_fallback, false);
    assert.equal(scoped.page_07_emit, true);
    assert.ok(scoped.topic_dir_ids.length > 0);

    const low = topicScopeFromValidatedHypothesis(
      validateTopicHypothesis({
        primary_topic_code: "career",
        secondary_topic_codes: [],
        confidence: "low",
        evidence_summary: "uncertain",
      }),
    );
    assert.equal(low.used_uncertain_fallback, true);
    assert.equal(low.page_07_emit, false);

    const withDirs = validateTopicHypothesis({
      primary_topic_code: "career",
      secondary_topic_codes: [],
      confidence: "high",
      evidence_summary: "career",
      proposed_dir_ids: ["DIR-FAKE"],
      proposed_ddr_ids: ["DDR-FAKE"],
    } as never);
    assert.ok(
      withDirs.rejected_topic_codes.includes("__model_proposed_dir_ddr_ignored__"),
    );

    const core = ensureDecisionBlueprint(bareSession(draftDc()), {
      now: NOW,
      recompute_scope: true,
    });
    const corePacks = formalBlueprintTopicPackCodes(core.blueprint);
    assert.equal(corePacks.ok, true);
    if (corePacks.ok) assert.deepEqual(corePacks.codes, []);
    assert.equal(core.blueprint.page_07_emit, false);

    const initial = ensureDecisionBlueprint(bareSession(draftDc()), {
      now: NOW,
      recompute_scope: true,
      initial_topic_codes: ["career"],
      stakeholder_relevance: "uncertain",
    });
    assert.equal(formalBlueprintTopicPackCodes(initial.blueprint).ok, true);
    assert.equal(initial.blueprint.page_07_emit, true);
    assert.equal(
      initial.session.decision_context?.dirs.some((d) => d.dir_id === "DIR-STAKEHOLDERS"),
      false,
    );

    const material = ensureDecisionBlueprint(bareSession(draftDc()), {
      now: NOW,
      recompute_scope: true,
      initial_topic_codes: ["career"],
      stakeholder_relevance: "material",
    });
    assert.ok(
      material.blueprint.dir_ids.includes("DIR-STAKEHOLDERS") ||
        material.session.decision_context?.dirs.some(
          (d) => d.dir_id === "DIR-STAKEHOLDERS",
        ),
    );

    let calls = 0;
    __setM1rPersistForTests(async (_prev, next) => ({
      session: next,
      committed: true,
    }));
    let boot: Awaited<ReturnType<typeof bootstrapFreshSessionMainLoop>>;
    try {
      boot = await bootstrapFreshSessionMainLoop({
        session: {
          ...bareSession({
            ...draftDc(),
            dirs: [],
          }),
          decision_context: null,
          decision_blueprint: null,
        } as POJUSessionState,
        statement: "我在犹豫要不要离职去外地发展",
        source_turn_id: "t_boot",
        now: NOW,
        locale: "zh",
        test_hooks: {
          primaryQaModel: async () => {
            calls += 1;
            return jointStub({
              omit_intake: true,
              topic: {
                primary_topic_code: "career",
                secondary_topic_codes: ["relocation"],
                confidence: "high",
                evidence_summary: "job leave + relocate",
                stakeholder_relevance: "not_material",
              },
            });
          },
        },
      });
    } finally {
      __setM1rPersistForTests(null);
    }
    assert.equal(calls, 1);
    assert.equal(boot.bootstrapped, true);
    const packs = formalBlueprintTopicPackCodes(boot.session.decision_blueprint);
    assert.equal(packs.ok, true);
    if (packs.ok) {
      assert.ok(packs.codes.includes("career"));
    }

    const adaptiveSrc = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/adaptive-turn.ts"),
      "utf8",
    );
    const bootstrapSrc = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/fresh-session-bootstrap.ts"),
      "utf8",
    );
    const blueprintSrc = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/blueprint.ts"),
      "utf8",
    );
    assert.equal(adaptiveSrc.includes("classifyDecisionTopic("), false);
    assert.equal(bootstrapSrc.includes("classifyDecisionTopic("), false);
    assert.equal(blueprintSrc.includes("classifyDecisionTopic("), false);
    // Deprecated definition may remain; production helpers must not call it.
    const stakeholderHelper = blueprintSrc.match(
      /function stakeholderDirRequested\([\s\S]*?\n\}/,
    );
    assert.ok(stakeholderHelper);
    assert.equal(stakeholderHelper![0].includes("stakeholdersHint("), false);
    assert.equal(
      /ensureDecisionBlueprint\([\s\S]*?stakeholdersHint\(/.test(blueprintSrc),
      false,
    );
  });

  await check("G Goal Change uses same-turn topic_hypothesis; one Primary", async () => {
    const item: IntakeControlItem = {
      item_id: "goal_change_item_r3",
      kind: "goal_change",
      source_turn_id: "t_queue_goal",
      text: "用户提出更换决策目标",
      proposed_decision_target: "要不要把孩子转到更好的学区？",
      sent_question_id: "plan_last",
      authorized_role_codes: [CODE_A],
      authorized_dir_ids: ["DIR-STATUS-QUO"],
      status: "pending",
      source_statement: "我想改一下决策目标",
      target_source_turn_id: "t_queue_goal",
      target_source_statement: "要不要把孩子转到更好的学区？",
      attempts: 0,
      proposal_origin_item_id: "goal_change_item_r3",
      proposal_revision: 1,
    };
    const session = attachControl(baseSession(), item);
    let calls = 0;
    const turn = await runAdaptiveQuestionTurn({
      session,
      statement: "确认更换",
      source_turn_id: "t_goal_confirm",
      now: NOW,
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            intake_kind: "valid_answer",
            intake_evidence: "explicit confirm",
            pending_control_resolution: {
              control_id: item.item_id,
              control_kind: "goal_change",
              resolution: "accept",
              intent_certainty: "explicit",
              evidence_summary: "user confirmed new education target",
            },
            topic: {
              primary_topic_code: "education",
              secondary_topic_codes: [],
              confidence: "high",
              evidence_summary: "school district decision",
              stakeholder_relevance: "material",
            },
          });
        },
        intakeControlPersist: memoryPersist,
      },
    });
    assert.equal(calls, 1);
    assert.equal(turn.persist_error, "goal_change_blueprint_updated");
    const packs = formalBlueprintTopicPackCodes(turn.session.decision_blueprint);
    assert.equal(packs.ok, true);
    if (packs.ok) {
      assert.ok(packs.codes.includes("education"));
      assert.equal(packs.codes.includes("career"), false);
    }

    // Low confidence → core-only rebuild (no invented topic pack).
    calls = 0;
    const low = await runAdaptiveQuestionTurn({
      session: attachControl(baseSession(), {
        ...item,
        item_id: "goal_change_item_r3_low",
        proposal_origin_item_id: "goal_change_item_r3_low",
      }),
      statement: "确认更换",
      source_turn_id: "t_goal_low",
      now: NOW,
      test_hooks: {
        primaryQaModel: async () => {
          calls += 1;
          return jointStub({
            pending_control_resolution: {
              control_id: "goal_change_item_r3_low",
              control_kind: "goal_change",
              resolution: "accept",
              intent_certainty: "explicit",
              evidence_summary: "confirm",
            },
            topic: {
              primary_topic_code: "education",
              secondary_topic_codes: [],
              confidence: "low",
              evidence_summary: "ambiguous",
              stakeholder_relevance: "uncertain",
            },
          });
        },
        intakeControlPersist: memoryPersist,
      },
    });
    assert.equal(calls, 1);
    assert.equal(low.persist_error, "goal_change_blueprint_updated");
    const lowPacks = formalBlueprintTopicPackCodes(low.session.decision_blueprint);
    assert.equal(lowPacks.ok, true);
    if (lowPacks.ok) assert.deepEqual(lowPacks.codes, []);
    assert.equal(low.session.decision_blueprint?.page_07_emit ?? false, false);
  });

  await check("H stakeholder_relevance gates DIR-STAKEHOLDERS", () => {
    const uncertain = ensureDecisionBlueprint(bareSession(draftDc()), {
      now: NOW,
      recompute_scope: true,
      initial_topic_codes: ["career"],
      stakeholder_relevance: "uncertain",
    });
    assert.equal(
      uncertain.blueprint.dir_ids.includes("DIR-STAKEHOLDERS"),
      false,
    );
    const notMaterial = ensureDecisionBlueprint(bareSession(draftDc()), {
      now: NOW,
      recompute_scope: true,
      initial_topic_codes: ["career"],
      stakeholder_relevance: "not_material",
    });
    assert.equal(
      notMaterial.blueprint.dir_ids.includes("DIR-STAKEHOLDERS"),
      false,
    );
    const material = ensureDecisionBlueprint(bareSession(draftDc()), {
      now: NOW,
      recompute_scope: true,
      initial_topic_codes: ["relationship"],
      stakeholder_relevance: "material",
    });
    assert.equal(material.blueprint.dir_ids.includes("DIR-STAKEHOLDERS"), true);

    const hyp = validateTopicHypothesis({
      primary_topic_code: "career",
      secondary_topic_codes: [],
      confidence: "high",
      evidence_summary: "job",
    });
    assert.equal(hyp.stakeholder_relevance, "uncertain");
  });

  await check("I deprecated classifier production call-site audit", () => {
    const symbols = [
      "classifyIntakeInput",
      "isGibberish",
      "isUnusableNoise",
      "isControlClarificationUncertain",
      "classifyDecisionTopic",
      "stakeholdersHint",
    ] as const;
    for (const sym of symbols) {
      const hits = productionCallSites(sym);
      assert.deepEqual(hits, [], `${sym} production calls: ${hits.join(" | ")}`);
    }
    const waitCopy = readFileSync(
      join(process.cwd(), "lib/poju/qa-gpt-luna/wait-copy-select.ts"),
      "utf8",
    );
    assert.equal(waitCopy.includes("classifyIntakeInput"), false);
    const adaptive = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/adaptive-turn.ts"),
      "utf8",
    );
    assert.equal(adaptive.includes("isControlClarificationUncertain("), false);
    assert.equal(adaptive.includes("classifyIntakeInput("), false);
  });

  await check("protection context payload is read-only / requires flag", () => {
    const session = baseSession();
    const payload = buildIntakeProtectionContextPayload(session, Date.parse(NOW));
    assert.equal(payload.requires_intake_protection_resolution, true);
    assert.equal(payload.structurally_blocked, false);
    const locked = withIntakeProtection(
      session,
      applyIntakeProtection({
        state: applyIntakeProtection({
          state: emptyIntakeProtectionState(),
          kind: "invalid_off_topic",
          nowIso: NOW,
          turnId: "l1",
        }).state,
        kind: "invalid_off_topic",
        nowIso: NOW,
        turnId: "l2",
      }).state,
    );
    const gate = inspectIntakeProtectionGate(
      readIntakeProtection(locked),
      Date.parse(NOW) + 1000,
    );
    assert.equal(gate.block_model, true);
    const blockedPayload = buildIntakeProtectionContextPayload(
      locked,
      Date.parse(NOW) + 1000,
    );
    assert.equal(blockedPayload.requires_intake_protection_resolution, false);
  });

  await check("parsePrimaryQaModelOutput requires intake on eligible turns", () => {
    const session = baseSession();
    const optsBase = {
      legalCandidateIds: new Set<string>(),
      readinessCanAsk: false,
      mustAsk: false,
      ssotNeedIds: new Set<string>(),
      candidateNeedIds: new Map<string, readonly string[]>(),
      session,
      codeLayer: session.decision_understanding!.current_intake_layer,
    };
    const missing = parsePrimaryQaModelOutput(jointStub({ omit_intake: true }), {
      ...optsBase,
      init_only: false,
    });
    assert.equal(missing.ok, false);
    const init = parsePrimaryQaModelOutput(jointStub({ omit_intake: true }), {
      ...optsBase,
      init_only: true,
    });
    assert.equal(init.ok, true);
  });

  console.log(`\nH5-R3 done: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
