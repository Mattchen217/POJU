/**
 * DI21 P1 / P1-FU1 / P1-FU2 — Primary natural response salvage must reach chat UI.
 *
 * Reproduces: valid response.response_text + unrelated already_sufficient
 * evidence → parser salvage → adaptive-turn → collecting-dc-turn → agent
 * assistant message → SSE complete → production sessionToPojuChatMessages →
 * PojuChat props. Must NOT collapse to understanding_model_failed-only.
 *
 *   pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di21-p1-natural-response-salvage-ui.ts
 *
 * Offline only — no live Provider. No browser rendering (component props only).
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import {
  parsePrimaryQaModelOutput,
  validatePrimaryNaturalResponse,
} from "../lib/poju/decision-intake/primary-qa-model";
import {
  REPORT_INFORMATION_NEEDS,
} from "../lib/poju/decision-intake/report-information-needs.v1";
import {
  composeCollectingAssistantContent,
  localizedM1AskFailClosedNote,
  localizedM1UnderstandingModelFailedBubble,
} from "../lib/poju/decision-intake/resolve-authorized-ask-bubble";
import { makePrimaryPartialSubstatus } from "../lib/poju/decision-intake/invalidate-unauthorized-ask-plan";
import type { CollectingDcTurnResult } from "../lib/poju/collecting-dc-turn";
import { runCollectingDcTurn } from "../lib/poju/collecting-dc-turn";
import {
  __setM1rPersistForTests,
} from "../lib/poju/decision-intake/fresh-session-bootstrap";
import type {
  AdaptiveQuestionPlan,
  UnderstandingState,
} from "../lib/poju/decision-intake/types";
import type { DecisionContext } from "../lib/poju/decision-context/types";
import type { POJUSessionState } from "../lib/poju/types";
import type { POJULLMResponse } from "../lib/llm/poju-llm";
import { createInitialAgentState } from "../lib/poju/agent-state";
import { createDefaultControlPlane } from "../lib/poju/decision-context/control-plane";
import { pojuLlmToChatPayload } from "../lib/poju/serialize-chat-payload";
import { sessionToPojuChatMessages } from "../lib/poju/chat-transcript-messages";
import {
  readSseAuthoritativeChat,
  shouldApplyAuthoritativeSessionAfterSseDrain,
  type AuthoritativeChatClientSuccess,
} from "../lib/poju/session-authority/chat-client";
import { testSessionState } from "./fixtures/intake-r6-session";
import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { bindClarificationCasApi } from "../lib/poju/decision-intake/clarification-cas-bridge";
import {
  releaseClarificationClaimCas,
  reserveClarificationClaimCas,
} from "../lib/poju/decision-intake/clarification-claim-cas";

type PersistCall = {
  source: "m1r_bootstrap" | "dc_collect";
  idempotency_key: string;
  previous: POJUSessionState;
  next: POJUSessionState;
};

function isBootstrapSeedKey(key: string): boolean {
  return key.startsWith("dc_seed:");
}

function isCollectKey(key: string): boolean {
  return key.startsWith("dc_collect:");
}

function askAuthSideEffects(next: POJUSessionState): {
  last_sent_question: boolean;
  adaptive_ask_plan: boolean;
  session_asked_count: number | null;
  remaining_hard_budget: number | null;
} {
  const u = next.decision_understanding ?? null;
  return {
    last_sent_question: Boolean(u?.last_sent_question),
    adaptive_ask_plan: Boolean(next.adaptive_ask_plan),
    session_asked_count: u ? u.budget.session_asked_count : null,
    remaining_hard_budget: u ? u.budget.remaining_hard_budget : null,
  };
}

installIntakeR6TestGlobals("dev_di21_p1_salvage_ui");
bindClarificationCasApi({
  reserveClarificationClaimCas,
  releaseClarificationClaimCas,
});

const NOW = "2026-12-17T06:00:00.000Z";
const OPTION_ROLE = "v1/dir/DIR-OPT-ON-TABLE/role/option";
const OPENING_FACT_ID =
  "fact_opening_0_ac3f6b6e-8d18-4797-a32a-cf0dc6196d90";
const DQ_FACT_ID = "fact_dq_dc_93511ee3-4720-46e2-a912-d50552a962a8";
const NEED_OPT = "need:dc:DIR-OPT-ON-TABLE";
const NEED_DQ = "need:dc:DIR-DEF-QUESTION";
const NATURAL =
  "You're weighing a stable path against a broader-scope move, so the next useful cut is which options are really on the table and what constraints are non-negotiable.";
const STATEMENT =
  "I'm torn between staying and taking a startup offer with relocation.";

let passed = 0;
let failed = 0;

async function check(label: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (e) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    console.error(e);
  }
}

function ssotIds(): Set<string> {
  return new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id));
}

function openingDc(): DecisionContext {
  return {
    context_id: "c_p1",
    session_id: "s_p1",
    status: "draft",
    version: 1,
    created_at: NOW,
    updated_at: NOW,
    definition: {
      concrete_event: null,
      stakes: null,
      desired_outcome: null,
      decision_question: STATEMENT,
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
    reality_facts: [
      {
        fact_id: OPENING_FACT_ID,
        statement: STATEMENT,
        source: "user_stated",
        status: "active",
        verification_level: "user_asserted",
        created_at: NOW,
        updated_at: NOW,
        fact_roles: ["opening_user_statement"],
        // Intentionally no related_dir_ids — mirrors live opening seed.
      },
      {
        fact_id: DQ_FACT_ID,
        statement: STATEMENT,
        source: "user_stated",
        status: "active",
        verification_level: "user_asserted",
        created_at: NOW,
        updated_at: NOW,
        fact_roles: ["decision_question"],
        related_dir_ids: ["DIR-DEF-QUESTION"],
      },
    ],
    constraints: [],
    hypotheses: [],
    conflicts: [],
    dirs: [
      { dir_id: "DIR-DEF-QUESTION", need: "decision_question", current_state: "known" },
      { dir_id: "DIR-OPT-ON-TABLE", need: "options", current_state: "unknown" },
    ],
  } as DecisionContext;
}

function collectingSession(): POJUSessionState {
  const agent = createInitialAgentState({ original_question: STATEMENT });
  agent.current_phase = "collecting_context";
  const dc = openingDc();
  return testSessionState("s_p1_salvage", NOW, {
    original_question: STATEMENT,
    agent_v2: agent,
    decision_context: dc,
    control_plane: createDefaultControlPlane(),
    locked_output_locale: "en",
    expires_at: "2099-01-01T00:00:00.000Z",
  });
}

/** Fresh session (no draft DC) → production bootstrap init_only Primary path. */
function freshSessionNoDc(sessionId = "s_p1_fu1_fresh"): POJUSessionState {
  const agent = createInitialAgentState({ original_question: STATEMENT });
  agent.current_phase = "collecting_context";
  return testSessionState(sessionId, NOW, {
    original_question: STATEMENT,
    agent_v2: agent,
    decision_context: null,
    decision_blueprint: null,
    decision_understanding: null,
    adaptive_ask_plan: null,
    control_plane: createDefaultControlPlane(),
    locked_output_locale: "en",
    expires_at: "2099-01-01T00:00:00.000Z",
    session_revision: 0,
  });
}

function llmFromLastAssistant(session: POJUSessionState): POJULLMResponse {
  const last = [...(session.messages ?? [])]
    .reverse()
    .find((m) => m.role === "assistant");
  return {
    response: last?.content ?? "",
    model: typeof last?.meta?.llm_model === "string" ? last.meta.llm_model : "",
    tokens_used:
      typeof last?.meta?.tokens_used === "number" ? last.meta.tokens_used : 0,
    user_intent: "unclear",
    current_state: "collecting_context",
    topic_drift_detected: false,
    context_updates: {},
    contains_delivery: false,
  };
}

function sseFrame(payload: Record<string, unknown>): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function streamFromFrames(frames: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (i >= frames.length) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(frames[i]!));
      i += 1;
    },
  });
}

function unrelatedEvidenceHook(counter: { n: number }) {
  return async (input: { session: POJUSessionState }) => {
    counter.n += 1;
    const facts = input.session.decision_context?.reality_facts ?? [];
    const bare =
      facts.find((f) => !(f.related_dir_ids && f.related_dir_ids.length)) ??
      facts.find(
        (f) => !(f.related_dir_ids ?? []).includes("DIR-OPT-ON-TABLE"),
      ) ??
      facts[0];
    assert.ok(bare?.fact_id, "bootstrap must seed at least one RealityFact");
    // FU5: invalid OPT already_sufficient degrades locally. Keep Path unselected
    // so contradictory Path lists do not mask the assessment isolation.
    return jointPrimaryJson({
      response_text: NATURAL,
      decision_question_anchor: null,
      already_sufficient_need_id: NEED_OPT,
      already_sufficient_anchor: bare!.fact_id,
      selected_need_id: null,
      formal_question: null,
    });
  };
}

function narrative(): string {
  return (
    "User is comparing a stable role against a higher-scope startup move with " +
    "relocation, and still needs concrete options and hard constraints clarified."
  );
}

function jointPrimaryJson(opts: {
  response_text: string;
  already_sufficient_need_id?: string;
  already_sufficient_anchor?: string;
  /** When set, replaces the default NEED_DQ already_sufficient row. */
  decision_question_anchor?: string | null;
  selected_need_id?: string | null;
  formal_question?: string | null;
  path_broken?: boolean;
}) {
  const assessment: Array<{
    need_id: string;
    status: string;
    rationale: string;
    evidence_anchors: string[];
  }> = [];
  if (opts.decision_question_anchor !== null) {
    assessment.push({
      need_id: NEED_DQ,
      status: "already_sufficient",
      rationale: "Decision question stated in opening.",
      evidence_anchors: [
        opts.decision_question_anchor?.trim() || DQ_FACT_ID,
      ],
    });
  }
  if (opts.already_sufficient_need_id && opts.already_sufficient_anchor) {
    assessment.push({
      need_id: opts.already_sufficient_need_id,
      status: "already_sufficient",
      rationale: "Opening mentions two paths.",
      evidence_anchors: [opts.already_sufficient_anchor],
    });
  } else {
    assessment.push({
      need_id: NEED_OPT,
      status: "relevant_now",
      rationale: "Options still need confirmation.",
      evidence_anchors: [],
    });
  }

  const investigation_path = opts.path_broken
    ? {
        selected_need_id: "need:dc:NOT-A-REAL-NEED",
        formal_question: "Illegal path question?",
        selection_reason: "broken",
        relevant_now_need_ids: [NEED_OPT],
        relevant_later_need_ids: [],
        deferred_need_ids: [],
        already_sufficient_need_ids: [],
        not_relevant_need_ids: [],
      }
    : {
        selected_need_id:
          opts.selected_need_id !== undefined
            ? opts.selected_need_id
            : NEED_OPT,
        formal_question:
          opts.formal_question !== undefined
            ? opts.formal_question
            : "Which concrete options are actually on the table right now?",
        selection_reason: "Need options next.",
        relevant_now_need_ids: [NEED_OPT],
        relevant_later_need_ids: [],
        deferred_need_ids: [],
        already_sufficient_need_ids: assessment
          .filter((a) => a.status === "already_sufficient")
          .map((a) => a.need_id),
        not_relevant_need_ids: [],
      };

  return {
    answer_interpretation: {
      classification: "clear_answer",
      extracted_items: [],
      unresolved_aspects: [],
      explanation: "init_only / clear",
    },
    understanding: {
      current_understanding_narrative: narrative(),
      understood_labels: [],
      need_to_understand: [
        {
          label: "Concrete options on the table",
          priority: "P0",
          necessity: "required",
          why_it_matters: "Without real options the tradeoff stays abstract.",
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
        },
      ],
      problem_understanding_assessment: {
        statement: "career move tradeoff",
        supporting_fact_ids: [OPENING_FACT_ID],
        unresolved_ambiguities: [],
        sufficient_proposal: false,
      },
      desired_outcome_assessment: {
        statement: "long-term career development without unnecessary risk",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: false,
      },
      report_coverage_assessment: {
        missing_required_sections: [],
        notes: "",
      },
      current_intake_layer: "problem_understanding",
    },
    report_need_assessment: assessment,
    investigation_path,
    response: {
      response_text: opts.response_text,
      suggested_replies: [
        { label: "A", value: "Stay and wait for director path" },
        { label: "B", value: "Take the Austin startup offer" },
        { label: "C", value: "Compare constraints first" },
      ],
    },
  };
}

function parseOpts(session: POJUSessionState) {
  return {
    legalCandidateIds: new Set(["cq_dir_DIR-OPT-ON-TABLE"]),
    readinessCanAsk: true,
    mustAsk: true,
    ssotNeedIds: ssotIds(),
    candidateNeedIds: new Map<string, readonly string[]>([
      ["cq_dir_DIR-OPT-ON-TABLE", [NEED_OPT]],
    ]),
    session,
    codeLayer: "problem_understanding" as const,
    init_only: true,
  };
}

function commitPersist() {
  return async (input: {
    session: POJUSessionState;
    writes: unknown;
  }) => ({
    ok: true as const,
    session: input.session,
    idempotent_skip: false,
  });
}

async function main() {
  console.log("DI21 P1 natural-response salvage → UI");

  await check(
    "1: parser — unrelated opening evidence → local degrade; Primary stays ok (FU5)",
    () => {
      const session = collectingSession();
      const raw = jointPrimaryJson({
        response_text: NATURAL,
        already_sufficient_need_id: NEED_OPT,
        already_sufficient_anchor: OPENING_FACT_ID,
        // Isolate assessment degrade from Path selection contradictions.
        selected_need_id: null,
        formal_question: null,
      });
      const early = validatePrimaryNaturalResponse(NATURAL);
      assert.equal(early.ok, true);
      const parsed = parsePrimaryQaModelOutput(raw, parseOpts(session));
      // H5-R5-R3-FU5: invalid already_sufficient for one Need must not fail Primary.
      assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.reason);
      if (!parsed.ok) return;
      assert.equal(parsed.output.response.response_text, NATURAL);
      const opt = parsed.output.report_need_assessment.find(
        (i) => i.need_id === NEED_OPT,
      );
      assert.ok(opt);
      assert.equal(opt!.status, "insufficient_evidence");
      assert.equal(opt!.evidence_anchors, undefined);
    },
  );

  await check(
    "2: parser — valid response + broken investigation_path still salvages",
    () => {
      const session = collectingSession();
      const parsed = parsePrimaryQaModelOutput(
        jointPrimaryJson({
          response_text: NATURAL,
          path_broken: true,
        }),
        parseOpts(session),
      );
      assert.equal(parsed.ok, false);
      if (parsed.ok) return;
      assert.equal(parsed.salvage_response_text, NATURAL);
      assert.equal(parsed.primary_partial.natural_response, "validated");
    },
  );

  await check(
    "3: parser — invalid response_text → no salvage / fail-closed",
    () => {
      const session = collectingSession();
      const parsed = parsePrimaryQaModelOutput(
        jointPrimaryJson({
          response_text: '{"candidate_id":"x"}',
          already_sufficient_need_id: NEED_OPT,
          already_sufficient_anchor: OPENING_FACT_ID,
        }),
        parseOpts(session),
      );
      // May fail at evidence first (salvage would exist) or at response —
      // force response-only failure with no assessment crash by using valid path
      // and invalid body after assessment would pass... Use empty-ish JSON lookalike.
      // For this case: evidence fails first with salvage; separately assert validator.
      const invalid = validatePrimaryNaturalResponse('{"candidate_id":"x"}');
      assert.equal(invalid.ok, false);
      if (!parsed.ok) {
        // Evidence fails before final response gate when anchors are bad.
        // Independent invalid response covered by validatePrimaryNaturalResponse above
        // and by dedicated parse without already_sufficient misuse:
      }
      const parsedInvalid = parsePrimaryQaModelOutput(
        jointPrimaryJson({ response_text: '{"candidate_id":"x"}' }),
        parseOpts(session),
      );
      assert.equal(parsedInvalid.ok, false);
      if (parsedInvalid.ok) return;
      assert.equal(parsedInvalid.salvage_response_text, undefined);
      assert.notEqual(parsedInvalid.primary_partial.natural_response, "validated");
    },
  );

  await check(
    "4: adaptive-turn — unrelated evidence degrades Need; natural reply kept (FU5)",
    async () => {
      const turn = await runAdaptiveQuestionTurn({
        session: collectingSession(),
        statement: STATEMENT,
        source_turn_id: "turn_p1_evidence",
        now: NOW,
        locale: "en",
        init_only: true,
        test_hooks: {
          dcCollectPersist: commitPersist(),
          primaryQaModel: async () =>
            jointPrimaryJson({
              response_text: NATURAL,
              already_sufficient_need_id: NEED_OPT,
              already_sufficient_anchor: OPENING_FACT_ID,
              selected_need_id: null,
              formal_question: null,
            }),
        },
      });
      assert.notEqual(
        turn.outcome,
        "understanding_model_failed",
        turn.ask_error ?? turn.outcome,
      );
      assert.equal(turn.model_response_text, NATURAL);
      const opt = turn.understanding?.report_need_assessment?.items.find(
        (i) => i.need_id === NEED_OPT,
      );
      assert.ok(opt);
      assert.equal(opt!.status, "insufficient_evidence");
    },
  );

  await check(
    "5: collecting-dc-turn — FU5 degrade still surfaces natural reply",
    async () => {
      const turn = await runCollectingDcTurn(collectingSession(), {
        statement: STATEMENT,
        source_turn_id: "turn_p1_mapper",
        now: NOW,
        locale: "en",
        init_only: true,
        test_hooks: {
          dcCollectPersist: commitPersist(),
          primaryQaModel: async () =>
            jointPrimaryJson({
              response_text: NATURAL,
              already_sufficient_need_id: NEED_OPT,
              already_sufficient_anchor: OPENING_FACT_ID,
              selected_need_id: null,
              formal_question: null,
            }),
        },
      });
      assert.notEqual(
        turn.outcome,
        "understanding_model_failed",
        turn.ask_error ?? turn.outcome,
      );
      assert.equal(
        turn.model_response_text,
        NATURAL,
        "natural reply must survive local Need assessment degrade",
      );
    },
  );

  await check(
    "6: compose — natural + fail_closed note; not understanding_model_failed-only",
    () => {
      const note = localizedM1AskFailClosedNote("en");
      const failOnly = localizedM1UnderstandingModelFailedBubble("en");
      const composed = composeCollectingAssistantContent({
        model_response_text: NATURAL,
        ask_bubble: {
          kind: "fail_closed",
          reason: "understanding_model_failed:unrelated_evidence_anchor",
        },
        locale: "en",
      });
      assert.equal(composed.natural_reply_displayed, true);
      assert.equal(composed.authorized_ask_displayed, false);
      assert.ok(composed.content.includes(NATURAL));
      assert.ok(composed.content.includes(note));
      assert.equal(composed.content.includes(failOnly), false);
      assert.notEqual(composed.content, failOnly);
    },
  );

  await check(
    "7: agent handleUserMessage — salvage reaches assistant content",
    async () => {
      const { handleUserMessage } = await import("../lib/poju/agent");
      const base = collectingSession();
      const understanding = {
        understanding_id: "u_p1",
        session_id: base.session_id,
        context_id: "c_p1",
        context_version: 1,
        blueprint_version: 1,
        built_at: NOW,
        current_understanding: {
          summary: "career tradeoff",
          decision_question: STATEMENT,
          confirmed_briefs: [],
          unconfirmed_briefs: [],
          analysis_briefs: [],
          conflict_briefs: [],
          confidence: "medium",
        },
        current_understanding_narrative: narrative(),
        understood: { items: [] },
        need_to_understand: { items: [] },
        personal_pattern_insight: {
          available: false,
          status: "unavailable",
          items: [],
        },
        next_question_plan: null,
        readiness: { verdict: "continue", can_ask: true, reasons: [] },
        budget: {
          soft_budget_limit: 12,
          hard_budget_limit: 16,
          session_asked_count: 0,
          review_cycle: 0,
          cycle_base_asked: 0,
          remaining_hard_budget: 16,
          depth_by_dir: {},
        },
        last_answer_event_id: null,
        last_sent_question: null,
      } as UnderstandingState;

      const partial = makePrimaryPartialSubstatus({
        model: "model_failed",
        natural_response: "validated",
        understanding: "validated",
        question_preferences: "not_evaluated",
        post_dc_candidate_validation: "not_evaluated",
        formal_ask: "not_required",
      });

      const collectingOverride: CollectingDcTurnResult = {
        session: {
          ...base,
          decision_understanding: understanding,
          adaptive_ask_plan: null,
        },
        outcome: "understanding_model_failed",
        ask_planned: false,
        plan: null,
        authorized_question: null,
        understanding,
        model_response_text: NATURAL,
        ask_error:
          `understanding_model_failed:unrelated_evidence_anchor:${OPENING_FACT_ID}:${NEED_OPT}`,
        answer_event: null,
        primary_partial: partial,
        understanding_model_status: "model_failed",
      };

      const out = await handleUserMessage({
        session: base,
        userMessage: STATEMENT,
        locale: "en",
        __testOnlyCollectingDcTurn: collectingOverride,
      });
      const asst = [...out.messages].reverse().find((m) => m.role === "assistant");
      assert.ok(asst, "assistant message required");
      const failOnly = localizedM1UnderstandingModelFailedBubble("en");
      const note = localizedM1AskFailClosedNote("en");
      assert.ok(
        asst!.content.includes(NATURAL),
        "natural reply must appear in assistant content",
      );
      assert.ok(
        asst!.content.includes(note),
        "unauthorized-ask note should accompany salvage",
      );
      assert.equal(
        asst!.content.trim() === failOnly.trim(),
        false,
        "must not replace salvage with understanding_model_failed-only bubble",
      );
      assert.equal(asst!.meta?.di2_natural_reply_displayed, true);
      assert.equal(asst!.meta?.di2_authorized_ask_displayed, false);
      assert.deepEqual(asst!.meta?.di2_primary_partial, partial);
      // No formal ask / budget write from this failed structured path.
      assert.equal(out.adaptive_ask_plan, null);
      assert.equal(
        out.decision_understanding?.last_sent_question ?? null,
        null,
      );
    },
  );

  await check(
    "8: agent — no salvage → still understanding_model_failed-only",
    async () => {
      const { handleUserMessage } = await import("../lib/poju/agent");
      const base = collectingSession();
      const collectingOverride: CollectingDcTurnResult = {
        session: {
          ...base,
          adaptive_ask_plan: null,
          decision_understanding: null,
        },
        outcome: "understanding_model_failed",
        ask_planned: false,
        plan: null,
        authorized_question: null,
        understanding: null,
        model_response_text: undefined,
        ask_error: "understanding_model_failed:transport",
        answer_event: null,
        primary_partial: makePrimaryPartialSubstatus({
          model: "model_failed",
          natural_response: "unavailable",
          understanding: "not_evaluated",
          question_preferences: "not_evaluated",
          post_dc_candidate_validation: "not_evaluated",
          formal_ask: "not_required",
        }),
        understanding_model_status: "model_failed",
      };
      const out = await handleUserMessage({
        session: base,
        userMessage: STATEMENT,
        locale: "en",
        __testOnlyCollectingDcTurn: collectingOverride,
      });
      const asst = [...out.messages].reverse().find((m) => m.role === "assistant");
      assert.ok(asst);
      assert.equal(
        asst!.content.trim(),
        localizedM1UnderstandingModelFailedBubble("en").trim(),
      );
      assert.notEqual(asst!.meta?.di2_natural_reply_displayed, true);
    },
  );

  await check(
    "9: agent — full Primary success still shows natural + authorized ask",
    async () => {
      const { handleUserMessage } = await import("../lib/poju/agent");
      const ask =
        "Which concrete options are actually on the table right now?";
      const plan: AdaptiveQuestionPlan = {
        plan_id: "plan_p1_ok",
        candidate_id: "cq_dir_DIR-OPT-ON-TABLE",
        direction_id: "dir_main",
        ddr_ids: ["ddr_1"],
        dir_ids: ["DIR-OPT-ON-TABLE"],
        need_ids: [NEED_OPT],
        fact_role_codes: [OPTION_ROLE],
        missing_info: "primary_selected_need",
        decision_value: "high",
        ask_now_reason: "gap",
        expected_info: "options",
        depth: 1,
        budget_cost: 1,
        remaining_hard_budget: 8,
        gate_class: "P0",
        scope_boundary: "collecting",
        rationale: "p1",
        question_text: ask,
        built_at: NOW,
        scoring_path: "primary_selected_need",
      };
      const base = collectingSession();
      const understanding = {
        understanding_id: "u_p1_ok",
        session_id: base.session_id,
        context_id: "c_p1",
        context_version: 1,
        blueprint_version: 1,
        built_at: NOW,
        current_understanding: {
          summary: "career tradeoff",
          decision_question: STATEMENT,
          confirmed_briefs: [],
          unconfirmed_briefs: [],
          analysis_briefs: [],
          conflict_briefs: [],
          confidence: "medium",
        },
        current_understanding_narrative: narrative(),
        understood: { items: [] },
        need_to_understand: { items: [] },
        personal_pattern_insight: {
          available: false,
          status: "unavailable",
          items: [],
        },
        next_question_plan: plan,
        readiness: { verdict: "continue", can_ask: true, reasons: [] },
        budget: {
          soft_budget_limit: 12,
          hard_budget_limit: 16,
          session_asked_count: 0,
          review_cycle: 0,
          cycle_base_asked: 0,
          remaining_hard_budget: 8,
          depth_by_dir: {},
        },
        last_answer_event_id: null,
        last_sent_question: null,
      } as UnderstandingState;

      const collectingOverride: CollectingDcTurnResult = {
        session: {
          ...base,
          decision_understanding: understanding,
          adaptive_ask_plan: plan,
        },
        outcome: "dc_committed",
        ask_planned: true,
        plan,
        authorized_question: ask,
        understanding,
        model_response_text: NATURAL,
        answer_event: null,
        primary_partial: makePrimaryPartialSubstatus({
          model: "model_success",
          natural_response: "validated",
          understanding: "validated",
          question_preferences: "valid",
          post_dc_candidate_validation: "passed",
          formal_ask: "authorized",
        }),
        understanding_model_status: "model_success",
      };

      const out = await handleUserMessage({
        session: base,
        userMessage: STATEMENT,
        locale: "en",
        __testOnlyCollectingDcTurn: collectingOverride,
      });
      const asst = [...out.messages].reverse().find((m) => m.role === "assistant");
      assert.ok(asst);
      assert.ok(asst!.content.includes(NATURAL));
      assert.ok(asst!.content.includes(ask));
      assert.equal(asst!.meta?.di2_natural_reply_displayed, true);
      assert.equal(asst!.meta?.di2_authorized_ask_displayed, true);
      assert.equal(
        out.decision_understanding?.last_sent_question?.plan_id,
        plan.plan_id,
      );
    },
  );

  await check(
    "10: source guard — collecting-dc-turn no longer force-clears salvage",
    async () => {
      const { readFile } = await import("node:fs/promises");
      const src = await readFile(
        new URL("../lib/poju/collecting-dc-turn.ts", import.meta.url),
        "utf8",
      );
      const block = src.slice(
        src.indexOf('turn.outcome === "understanding_model_failed"'),
        src.indexOf('turn.outcome === "ask_authorization_rejected"'),
      );
      assert.ok(block.includes("...common"));
      assert.equal(
        /model_response_text:\s*undefined/.test(block),
        false,
        "understanding_model_failed branch must not assign model_response_text: undefined",
      );
      assert.equal(
        /suggested_replies:\s*undefined/.test(block),
        false,
        "understanding_model_failed branch must not assign suggested_replies: undefined",
      );
    },
  );

  await check(
    "11-FU1/FU2: real mapper→agent→SSE→production PojuChat props + DC spy",
    async () => {
      const { handleUserMessage } = await import("../lib/poju/agent");
      const note = localizedM1AskFailClosedNote("en");
      const failOnly = localizedM1UnderstandingModelFailedBubble("en");
      const primaryCounter = { n: 0 };
      const persistLog: PersistCall[] = [];
      const base = freshSessionNoDc("s_p1_fu2_int");
      const beforeMsgs = base.messages.length;

      const recordPersist =
        (source: PersistCall["source"]) =>
        async (
          previous: POJUSessionState,
          next: POJUSessionState,
          idempotency_key: string,
        ) => {
          persistLog.push({ source, idempotency_key, previous, next });
          return { session: next, committed: true as const };
        };

      __setM1rPersistForTests(recordPersist("m1r_bootstrap"));
      let out: POJUSessionState;
      try {
        out = await handleUserMessage({
          session: base,
          userMessage: STATEMENT,
          locale: "en",
          __testOnlyM1Hooks: {
            dcCollectPersist: recordPersist("dc_collect"),
            primaryQaModel: unrelatedEvidenceHook(primaryCounter),
            // Guard: legacy free-form / dual-call paths must not fire.
            interpretAnswerModel: async () => {
              throw new Error("legacy interpretAnswerModel must not run");
            },
            understandingResponseModel: async () => {
              throw new Error("legacy understandingResponseModel must not run");
            },
          },
        });
      } finally {
        __setM1rPersistForTests(null);
      }

      assert.equal(primaryCounter.n, 1, "exactly one Primary model call");

      const assistants = (out.messages ?? []).filter((m) => m.role === "assistant");
      const users = (out.messages ?? []).filter(
        (m) => m.role === "user" && !m.is_rejected,
      );
      assert.equal(assistants.length, 1, "exactly one assistant bubble");
      assert.ok(users.length >= 1, "user turn persisted");
      assert.ok(
        out.messages.length > beforeMsgs,
        "session gained the user+assistant turn",
      );

      const asst = assistants[0]!;
      assert.ok(asst.content.includes(NATURAL));
      assert.notEqual(asst.content.trim(), failOnly.trim());
      assert.equal(asst.meta?.di2_natural_reply_displayed, true);
      assert.equal(asst.meta?.m1_skipped_generic_chat_llm, true);
      assert.equal(asst.meta?.di2_primary_partial?.natural_response, "validated");
      // FU5: invalid OPT evidence must not surface as assessment parse failure.
      assert.equal(
        /unrelated_evidence_anchor/.test(String(asst.meta?.m1_ask_error ?? "")),
        false,
      );
      const optRow = out.decision_understanding?.report_need_assessment?.items.find(
        (i) => i.need_id === NEED_OPT,
      );
      assert.ok(optRow, "OPT assessment should be stored after local degrade");
      assert.equal(optRow!.status, "insufficient_evidence");
      assert.equal(optRow!.evidence_anchors, undefined);
      // Init-only with no formal Path may still show the unauthorized-ask note;
      // that is independent of assessment fault isolation.
      void note;

      // --- DC persistence side effects (observed writes, not mirror guesses) ---
      assert.ok(
        persistLog.length >= 1,
        "bootstrap seed persist must run (legitimate DC write)",
      );
      const seedCalls = persistLog.filter(
        (c) =>
          c.source === "m1r_bootstrap" && isBootstrapSeedKey(c.idempotency_key),
      );
      assert.ok(
        seedCalls.length >= 1,
        "at least one dc_seed:* bootstrap persist is allowed",
      );
      for (const seed of seedCalls) {
        assert.ok(
          seed.next.decision_context,
          "bootstrap seed must carry Decision Context",
        );
        assert.ok(
          (seed.next.decision_context?.reality_facts?.length ?? 0) >= 1,
          "bootstrap may persist opening user facts",
        );
      }

      // Final session: Understanding present; false sufficiency must not appear for OPT.
      assert.ok(
        out.decision_understanding,
        "decision_understanding must exist after bootstrap (budget checks not vacuous)",
      );
      const understanding = out.decision_understanding!;
      assert.equal(
        understanding.report_need_assessment?.items.some(
          (i) =>
            i.need_id === NEED_OPT && i.status === "already_sufficient",
        ) ?? false,
        false,
      );

      // SSE complete payload retains assistant content + authoritative session.
      const llm = llmFromLastAssistant(out);
      assert.ok(llm.response.includes(NATURAL));
      const chatPayload = pojuLlmToChatPayload(llm);
      assert.equal(chatPayload.response, asst.content);

      const revision = 1;
      const completeEvent: Record<string, unknown> = {
        type: "complete",
        ...chatPayload,
        authoritative_session: { ...out, session_revision: revision },
        session_authority: {
          authority: "server",
          session_id: out.session_id,
          revision,
          session: { ...out, session_revision: revision },
        },
        session_revision: revision,
        turn_idempotent: false,
      };

      let primaryCb: AuthoritativeChatClientSuccess | null = null;
      const response = new Response(streamFromFrames([sseFrame(completeEvent)]), {
        headers: { "Content-Type": "text/event-stream" },
      });
      const sseResult = await readSseAuthoritativeChat(response, {
        session: base,
        user_message: STATEMENT,
        client_turn_id: "turn_fu2_sse",
        expected_revision: 0,
        locale: "en",
        onPrimaryComplete: (s) => {
          primaryCb = s;
        },
      });
      assert.ok(primaryCb);
      assert.equal(sseResult.response, asst.content);
      assert.ok(sseResult.session.messages.some((m) => m.content === asst.content));
      assert.equal(
        shouldApplyAuthoritativeSessionAfterSseDrain({
          aborted: false,
          turnGeneration: 1,
          currentGeneration: 1,
        }),
        true,
      );

      // Production SSOT: sessionToPojuChatMessages (same helper POJUChatUI uses).
      const props = sessionToPojuChatMessages({
        session: sseResult.session,
        deliveryPageActive: false,
        paintPendingUser: null,
      });
      const asstProps = props.filter((p) => p.role === "assistant");
      assert.equal(asstProps.length, 1);
      assert.equal(asstProps[0]!.content, asst.content);
      assert.ok(asstProps[0]!.content.includes(NATURAL));
      assert.ok(asstProps[0]!.content.includes(note));
      // Browser DOM paint is not executed — props only.
    },
  );

  await check(
    "13-FU2: production helper is wired in POJUChatUI (source guard)",
    async () => {
      const { readFile } = await import("node:fs/promises");
      const ui = await readFile(
        new URL("../components/poju/POJUChatUI.tsx", import.meta.url),
        "utf8",
      );
      assert.match(ui, /sessionToPojuChatMessages/);
      assert.match(ui, /filterVisibleChatMessages/);
      assert.match(
        ui,
        /from ["']@\/lib\/poju\/chat-transcript-messages["']/,
      );
      // Must not keep a parallel inline pojuMessages filter/map of content.
      assert.equal(
        /const pojuMessages = useMemo\(\(\) => \{\s*if \(deliveryPageActive\) return \[\]/.test(
          ui,
        ),
        false,
      );
    },
  );

  await check(
    "12-FU1: invalid response still fail-closed (no forged salvage) end-to-end",
    async () => {
      const { handleUserMessage } = await import("../lib/poju/agent");
      const primaryCounter = { n: 0 };
      __setM1rPersistForTests(async (_prev, next) => ({
        session: next,
        committed: true,
      }));
      let out: POJUSessionState;
      try {
        out = await handleUserMessage({
          session: freshSessionNoDc("s_p1_fu1_invalid"),
          userMessage: STATEMENT,
          locale: "en",
          __testOnlyM1Hooks: {
            dcCollectPersist: commitPersist(),
            primaryQaModel: async (input) => {
              primaryCounter.n += 1;
              const facts = input.session.decision_context?.reality_facts ?? [];
              const bare = facts[0];
              assert.ok(bare?.fact_id);
              return jointPrimaryJson({
                response_text: '{"candidate_id":"x"}',
                already_sufficient_need_id: NEED_OPT,
                already_sufficient_anchor: bare!.fact_id,
              });
            },
          },
        });
      } finally {
        __setM1rPersistForTests(null);
      }
      assert.equal(primaryCounter.n, 1);
      const asst = [...out.messages].reverse().find((m) => m.role === "assistant");
      assert.ok(asst);
      assert.equal(
        asst!.content.trim(),
        localizedM1UnderstandingModelFailedBubble("en").trim(),
      );
      assert.equal(out.decision_understanding?.last_sent_question ?? null, null);
      assert.equal(out.adaptive_ask_plan, null);
    },
  );

  // Stable fingerprint for receipt (not a secret).
  const fingerprint = createHash("sha256")
    .update(`${NATURAL}|${OPENING_FACT_ID}|${NEED_OPT}`)
    .digest("hex")
    .slice(0, 12);
  console.log(`\nfixture_fingerprint=${fingerprint}`);
  console.log(
    `\nbrowser_rendering_executed=false (props/source-level only)`,
  );
  console.log(
    `\nDI21 P1 salvage→UI done: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
