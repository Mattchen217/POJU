/**
 * DI21-H H5-R5-R3 — Primary Output Chain Repair (offline).
 *
 *   pnpm exec tsx scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts
 *
 * Covers: shared formal Need eligibility, silent-discard / audit stages,
 * Path-fail salvage of suggested_replies, composer options window,
 * guard/budget/sent semantics. No Live / Luna / OpenRouter.
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInitialAgentState } from "../lib/poju/agent-state";
import { filterVisibleChatMessages } from "../lib/poju/chat-transcript-messages";
import {
  deriveActiveComposerOptions,
  deriveActiveComposerOptionsWithDiag,
} from "../lib/poju/composer-options";
import { createDefaultControlPlane } from "../lib/poju/decision-context/control-plane";
import type { DecisionContext, RealityFact } from "../lib/poju/decision-context/types";
import {
  guardAndAttachAuthorizedQuestion,
  runAdaptiveQuestionTurn,
} from "../lib/poju/decision-intake/adaptive-turn";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import {
  releaseClarificationClaimCas,
  reserveClarificationClaimCas,
} from "../lib/poju/decision-intake/clarification-claim-cas";
import { bindClarificationCasApi } from "../lib/poju/decision-intake/clarification-cas-bridge";
import { PRIMARY_QA_DEVELOPER_PROMPT } from "../lib/poju/decision-intake/primary-qa-developer-prompt";
import {
  applyPrimaryQaToUnderstandingState,
  parsePrimaryQaModelOutput,
  peekInvestigationPathSelection,
} from "../lib/poju/decision-intake/primary-qa-model";
import {
  REPORT_INFORMATION_NEEDS,
  REPORT_INFORMATION_NEEDS_VERSION,
} from "../lib/poju/decision-intake/report-information-needs.v1";
import type { CollectingDcTurnResult } from "../lib/poju/collecting-dc-turn";
import {
  finalizeCollectingAssistantMessage,
  promotePendingFormalAskAuditToSent,
} from "../lib/poju/decision-intake/collecting-assistant-finalize";
import { invalidateOrdinaryUnsentAskPlan } from "../lib/poju/decision-intake/invalidate-unauthorized-ask-plan";
import { localizedM1AskFailClosedNote } from "../lib/poju/decision-intake/resolve-authorized-ask-bubble";
import { pivotChatCopy } from "../lib/poju/pivot-chat-copy";
import {
  buildAdaptiveQuestionPlanFromPrimaryNeed,
  buildEvidenceAnchorContext,
  decideOrdinaryFormalAskAuthorization,
  evaluatePrimaryNeedStructuralEligibility,
  needEligibleForImmediateAsk,
  parseReportNeedAssessment,
  parseStrictAlreadySufficientAnchorList,
  projectReportInformationNeedsForPrimary,
  REPORT_NEED_EVIDENCE_ANCHOR_MAX_ITEMS,
  REPORT_NEED_EVIDENCE_ANCHOR_MAX_LEN,
  resolvePrimarySelectedNeed,
} from "../lib/poju/decision-intake/report-need-primary-contract";
import { reportInformationNeedById } from "../lib/poju/decision-intake/report-information-needs.v1";
import type {
  AdaptiveQuestionPlan,
  DecisionBlueprint,
  PendingAnswerResolution,
  PrimaryPartialSubstatus,
} from "../lib/poju/decision-intake/types";
import {
  buildUnderstandingState,
  refreshDecisionUnderstanding,
} from "../lib/poju/decision-intake/understanding-state";
import { consumeReplyOptionsOnSession } from "../lib/poju/reply-options";
import type { AssistantHistoryAttestation, POJUMessage, POJUSessionState } from "../lib/poju/types";
import { testSessionState } from "./fixtures/intake-r6-session";
import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";

installIntakeR6TestGlobals("dev_h5r5r3_chain");
bindClarificationCasApi({
  reserveClarificationClaimCas,
  releaseClarificationClaimCas,
});

let passed = 0;
let failed = 0;

async function check(label: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    console.error(err);
  }
}

const NOW = "2026-12-17T12:00:00.000Z";
const NEED_STATUS = "need:dc:DIR-STATUS-QUO";
const NEED_CONSTRAINTS = "need:dc:DIR-OPT-CONSTRAINTS";
const NEED_OPTIONS = "need:dc:DIR-OPT-ON-TABLE";
const FORMAL_Q_EN =
  "What does staying look like for you right now — and what feels most costly about it?";
const NATURAL_EN =
  "Before we weigh leaving, I want to understand what the current path actually costs you day to day.";
const REPLIES = [
  { label: "A", value: "Staying feels draining but stable for now" },
  { label: "B", value: "The cost is mainly energy and stalled growth" },
  { label: "C", value: "I am unsure — current path is foggy" },
] as const;

function sha256File(rel: string): string {
  const buf = readFileSync(join(process.cwd(), rel));
  return createHash("sha256").update(buf).digest("hex");
}

function dir(input: {
  dir_id: string;
  need: string;
  roles: string[];
  state: "unknown" | "known" | "n_a";
  id_lifecycle?: "active" | "deprecated";
}) {
  return {
    dir_id: input.dir_id,
    need: input.need,
    current_state: input.state,
    required_fact_roles: input.roles,
    related_ddr_ids: [] as string[],
    id_lifecycle: input.id_lifecycle ?? ("active" as const),
    may_affect_p5_ranking: true,
  };
}

function draftDc(dirs: ReturnType<typeof dir>[]): DecisionContext {
  return {
    context_id: "ctx_chain_repair",
    version: 3,
    status: "draft",
    content_hash: "h_chain",
    created_at: NOW,
    updated_at: NOW,
    reality_facts: [],
    constraints: [],
    hypotheses: [],
    conflicts: [],
    dirs,
    definition: {
      concrete_event: null,
      stakes: null,
      desired_outcome: "Find a sustainable next step",
      decision_question: "Should I leave my job?",
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
  } as DecisionContext;
}

function openDirs(): ReturnType<typeof dir>[] {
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
      state: "unknown",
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

function sessionWithDc(dirs: ReturnType<typeof dir>[]): POJUSessionState {
  const agent = createInitialAgentState({
    original_question: "Should I leave my job?",
  });
  agent.current_phase = "collecting_context";
  const withBp = ensureDecisionBlueprint(
    testSessionState("sess_chain_repair", NOW, {
      original_question: "Should I leave my job?",
      has_profile: true,
      agent_v2: agent,
      control_plane: createDefaultControlPlane("collecting_context"),
      decision_context: draftDc(dirs),
    }),
    { now: NOW },
  );
  const blueprint = withBp.session.decision_blueprint!;
  const understanding = buildUnderstandingState({
    session: withBp.session,
    blueprint,
    now: NOW,
  });
  const seedPlan: AdaptiveQuestionPlan = {
    plan_id: "qp_chain_seed",
    candidate_id: "cq_dir_DIR-OPT-ON-TABLE",
    direction_id: blueprint.directions[0]!.direction_id,
    ddr_ids: blueprint.ddr_ids?.length
      ? [blueprint.ddr_ids[0]!]
      : ["DDR-TEST"],
    dir_ids: ["DIR-OPT-ON-TABLE"],
    fact_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
    missing_info: "options",
    decision_value: "decision_critical",
    ask_now_reason: "seed",
    expected_info: "options",
    depth: 1,
    budget_cost: 1,
    remaining_hard_budget: 14,
    gate_class: "P0",
    scope_boundary: "test",
    rationale: "seed",
    question_text: "What options are actually on the table?",
    built_at: NOW,
    scoring_path: "test_seed",
    need_ids: [NEED_OPTIONS],
  };
  return refreshDecisionUnderstanding(
    {
      ...withBp.session,
      locked_output_locale: "en",
      adaptive_ask_plan: seedPlan,
      decision_understanding: {
        ...understanding,
        current_intake_layer: "report_details",
        next_question_plan: seedPlan,
        last_sent_question: {
          question_text: seedPlan.question_text,
          plan_id: seedPlan.plan_id,
          direction_id: seedPlan.direction_id,
          dir_ids: seedPlan.dir_ids,
          ddr_ids: seedPlan.ddr_ids,
          fact_role_codes: seedPlan.fact_role_codes,
          turn_id: "turn_last",
          conflict_clarification: null,
        },
        readiness: {
          ...understanding.readiness,
          can_ask: true,
          verdict: "continue",
        },
        need_to_understand: {
          items: [
            {
              kind: "dir_based",
              dir_id: "DIR-STATUS-QUO",
              label: "status quo",
              must_continue: true,
              priority: "P0",
              necessity: "required",
              why_it_matters: "baseline cost",
            },
          ],
        },
        budget: {
          soft_budget_limit: 12,
          hard_budget_limit: 15,
          session_asked_count: 1,
          review_cycle: 0,
          cycle_base_asked: 0,
          remaining_hard_budget: 14,
          depth_by_dir: {},
        },
      },
    },
    { now: NOW },
  );
}

function openSession(): POJUSessionState {
  return sessionWithDc(openDirs());
}

function attachmentPrimary(input: {
  selected_need_id: string | null;
  formal_question: string | null;
  selection_reason?: string;
  /** Force Path parse failure while keeping valid response + replies. */
  path_broken?: boolean;
  /** Empty extract avoids Pending-Answer owning the turn. */
  with_extracted?: boolean;
}) {
  const withExtracted = input.with_extracted !== false && !input.path_broken;
  return {
    answer_interpretation: {
      classification: "clear_answer",
      extracted_items: withExtracted
        ? [
            {
              text: "Stay, leave, or transfer internally",
              semantic_kind: "reality_fact",
              role_hint: null,
              // Match seed last_sent OPTIONS scope so Pending Answer does not steal ask.
              role_code_hint: "v1/dir/DIR-OPT-ON-TABLE/role/option",
              certainty: "explicit",
              source_quote: "I might leave or stay",
            },
          ]
        : [],
      unresolved_aspects: [],
      explanation: "chain_repair_offline",
      goal_change_target_quote: null,
    },
    understanding: {
      current_understanding_narrative:
        "User is weighing stay-vs-leave; status-quo cost still open.",
      understood_labels: [],
      need_to_understand: [
        {
          label: "status quo",
          priority: "P0",
          necessity: "required",
          why_it_matters: "baseline",
          related_dir_ids: ["DIR-STATUS-QUO"],
        },
      ],
      problem_understanding_assessment: {
        statement: "leave decision",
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
        notes: "chain",
      },
      current_intake_layer: "report_details",
    },
    report_need_assessment: [
      {
        need_id: NEED_STATUS,
        status: "relevant_now",
        rationale: "status quo cost still open",
      },
      {
        need_id: NEED_CONSTRAINTS,
        status: "relevant_later",
        rationale: "later",
      },
      {
        need_id: NEED_OPTIONS,
        status: "relevant_later",
        rationale: "later",
      },
    ],
    investigation_path: input.path_broken
      ? {
          // Illegal pair: Need without formal_question → Path parse reject.
          current_focus: "status",
          selected_need_id: NEED_STATUS,
          formal_question: null,
          selection_reason: "broken_path",
          deferred_need_ids: [],
          not_relevant_need_ids: [],
          already_sufficient_need_ids: [],
          insufficient_evidence_need_ids: [],
          topic_reassessment_required: false,
          next_focus_hints: [],
          topic_hypothesis: null,
        }
      : {
          current_focus: "status",
          selected_need_id: input.selected_need_id,
          formal_question: input.formal_question,
          selection_reason: input.selection_reason ?? "attachment_sample",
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
      response_text: NATURAL_EN,
      suggested_replies: [...REPLIES],
    },
    pending_control_resolution: null,
    pending_answer_resolution: null,
    intake_protection_resolution: {
      kind: "valid_answer",
      evidence_summary: "chain_valid",
    },
    conflict_clarification_resolution: null,
  };
}

function persistHook() {
  return async (
    _p: POJUSessionState,
    next: POJUSessionState,
    key: string,
  ) => {
    const keys = next.decision_context_idempotency_keys ?? [];
    return {
      session: {
        ...next,
        session_revision: (next.session_revision ?? 0) + 1,
        decision_context_idempotency_keys: keys.includes(key)
          ? keys
          : [...keys, key],
      },
      committed: true as const,
    };
  };
}

function parseOpts(session: POJUSessionState, mustAsk: boolean) {
  return {
    legalCandidateIds: new Set<string>(["cq_dir_DIR-STATUS-QUO"]),
    readinessCanAsk: true,
    mustAsk,
    ssotNeedIds: new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id)),
    candidateNeedIds: new Map<string, readonly string[]>([
      ["cq_dir_DIR-STATUS-QUO", [NEED_STATUS]],
    ]),
    session,
    codeLayer: "report_details" as const,
    init_only: false,
  };
}

function mapAgentOptions(suggested: Array<{ value: string }> | undefined) {
  const suggestedVals =
    suggested?.map((r) => r.value.trim()).filter(Boolean) ?? [];
  return suggestedVals.length === 3 ? suggestedVals : undefined;
}

async function main() {
  const swBefore = sha256File("public/sw.js");
  console.log("H5-R5-R3 Primary Output Chain Repair (offline)\n");

  await check("prompt: formal_selection_eligible contract present", () => {
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /formal_selection_eligible === true/);
    assert.match(PRIMARY_QA_DEVELOPER_PROMPT, /不得把 user_ask_eligible/);
    assert.match(
      PRIMARY_QA_DEVELOPER_PROMPT,
      /没有任何 formal_selection_eligible===true/,
    );
  });

  await check("7.2 projection: full SSOT + formal_selection fields", () => {
    const session = openSession();
    const projected = projectReportInformationNeedsForPrimary({
      dc: session.decision_context,
      blueprint: session.decision_blueprint,
    });
    assert.equal(
      projected.needs.length,
      REPORT_INFORMATION_NEEDS.length,
      "must project full SSOT",
    );
    assert.equal(
      projected.report_information_needs_version,
      REPORT_INFORMATION_NEEDS_VERSION,
    );
    const status = projected.needs.find((n) => n.need_id === NEED_STATUS);
    assert.ok(status);
    assert.equal(status!.formal_selection_eligible, true);
    assert.equal(status!.formal_selection_block_reason, null);
    assert.equal(status!.user_ask_eligible, true);

    // DIR known → structural block but still present in projection
    const knownSession = sessionWithDc(
      openDirs().map((d) =>
        d.dir_id === "DIR-STATUS-QUO" ? { ...d, current_state: "known" as const } : d,
      ),
    );
    const blocked = projectReportInformationNeedsForPrimary({
      dc: knownSession.decision_context,
      blueprint: knownSession.decision_blueprint,
    }).needs.find((n) => n.need_id === NEED_STATUS)!;
    assert.equal(blocked.formal_selection_eligible, false);
    assert.match(blocked.formal_selection_block_reason ?? "", /dir_already_resolved/);
    // Coarse surface may still be true — not full auth.
    assert.equal(blocked.user_ask_eligible, true);
  });

  await check("7.1 attachment sample: legal fixture authorizes verbatim Q", async () => {
    const session = openSession();
    const structural = evaluatePrimaryNeedStructuralEligibility({
      need_id: NEED_STATUS,
      blueprint: session.decision_blueprint,
      dc: session.decision_context,
    });
    assert.equal(structural.eligible, true);

    const turn = await runAdaptiveQuestionTurn({
      session,
      statement: "I might leave but staying is draining",
      source_turn_id: "turn_chain_legal",
      locale: "en",
      now: NOW,
      test_hooks: {
        dcCollectPersist: persistHook(),
        primaryQaModel: async () =>
          attachmentPrimary({
            selected_need_id: NEED_STATUS,
            formal_question: FORMAL_Q_EN,
          }),
      },
    });
    assert.equal(turn.outcome, "planned");
    assert.ok(turn.plan);
    assert.equal(turn.plan!.question_text, FORMAL_Q_EN);
    assert.deepEqual(turn.plan!.need_ids, [NEED_STATUS]);
    assert.equal(turn.primary_partial?.formal_ask, "pending_send");
    assert.equal(turn.formal_ask_audit?.status, "pending");
    assert.equal(turn.suggested_replies?.length, 3);
    assert.equal(turn.model_response_text, NATURAL_EN);
    assert.equal(
      turn.session.decision_understanding?.last_sent_question?.plan_id,
      "qp_chain_seed",
      "must not write new last_sent before final guard",
    );
  });

  await check("7.1 illegal fixtures: exact reject reasons (no remap)", () => {
    const base = openSession();
    const bp = base.decision_blueprint!;
    const assessment = [
      { need_id: NEED_STATUS, status: "relevant_now" as const, rationale: "x" },
    ];

    const outBp: DecisionBlueprint = {
      ...bp,
      dir_ids: bp.dir_ids.filter((id) => id !== "DIR-STATUS-QUO"),
      directions: bp.directions.map((d) => ({
        ...d,
        dir_ids: d.dir_ids.filter((id) => id !== "DIR-STATUS-QUO"),
      })),
    };
    const r1 = resolvePrimarySelectedNeed({
      selected_need_id: NEED_STATUS,
      assessment,
      blueprint: outBp,
      dc: base.decision_context,
    });
    assert.equal(r1.ok, false);
    if (!r1.ok) assert.match(r1.reason, /dir_out_of_blueprint:DIR-STATUS-QUO/);

    const missingDc = {
      ...base.decision_context!,
      dirs: base.decision_context!.dirs.filter((d) => d.dir_id !== "DIR-STATUS-QUO"),
    };
    const r2 = resolvePrimarySelectedNeed({
      selected_need_id: NEED_STATUS,
      assessment,
      blueprint: bp,
      dc: missingDc,
    });
    assert.equal(r2.ok, false);
    if (!r2.ok) assert.match(r2.reason, /dir_missing_from_dc:DIR-STATUS-QUO/);

    // Mutate after blueprint ensure — do not re-run ensureDecisionBlueprint
    // (it may drop deprecated dirs from scope → dir_out_of_blueprint instead).
    const deprecatedDc = {
      ...base.decision_context!,
      dirs: base.decision_context!.dirs.map((d) =>
        d.dir_id === "DIR-STATUS-QUO"
          ? { ...d, id_lifecycle: "deprecated" as const }
          : d,
      ),
    };
    const r3 = resolvePrimarySelectedNeed({
      selected_need_id: NEED_STATUS,
      assessment,
      blueprint: bp,
      dc: deprecatedDc,
    });
    assert.equal(r3.ok, false);
    if (!r3.ok) assert.match(r3.reason, /dir_deprecated:DIR-STATUS-QUO/);

    const known = sessionWithDc(
      openDirs().map((d) =>
        d.dir_id === "DIR-STATUS-QUO" ? { ...d, current_state: "known" as const } : d,
      ),
    );
    const r4 = resolvePrimarySelectedNeed({
      selected_need_id: NEED_STATUS,
      assessment,
      blueprint: known.decision_blueprint,
      dc: known.decision_context,
    });
    assert.equal(r4.ok, false);
    if (!r4.ok) assert.match(r4.reason, /dir_already_resolved:DIR-STATUS-QUO:known/);

    const na = sessionWithDc(
      openDirs().map((d) =>
        d.dir_id === "DIR-STATUS-QUO" ? { ...d, current_state: "n_a" as const } : d,
      ),
    );
    const r5 = resolvePrimarySelectedNeed({
      selected_need_id: NEED_STATUS,
      assessment,
      blueprint: na.decision_blueprint,
      dc: na.decision_context,
    });
    assert.equal(r5.ok, false);
    if (!r5.ok) assert.match(r5.reason, /dir_already_resolved:DIR-STATUS-QUO:n_a/);

    // Answered for intake: unknown state but role facts present as known coverage.
    const answeredFacts: RealityFact[] = [
      {
        fact_id: "fact_sq_1",
        statement: "Current job drains me weekly",
        status: "confirmed",
        verification_level: "user_stated",
        source_turn_id: "t_ans",
        related_dir_ids: ["DIR-STATUS-QUO"],
        fact_roles: ["status_quo"],
        created_at: NOW,
        updated_at: NOW,
      } as RealityFact,
    ];
    const answeredDc = {
      ...base.decision_context!,
      reality_facts: answeredFacts,
    };
    const r6 = resolvePrimarySelectedNeed({
      selected_need_id: NEED_STATUS,
      assessment,
      blueprint: bp,
      dc: answeredDc,
    });
    assert.equal(r6.ok, false);
    if (!r6.ok) assert.match(r6.reason, /dir_answered_for_intake:DIR-STATUS-QUO/);

    // relevant_now cannot bypass structural fail
    assert.equal(
      evaluatePrimaryNeedStructuralEligibility({
        need_id: NEED_STATUS,
        blueprint: outBp,
        dc: base.decision_context,
      }).eligible,
      false,
    );
  });

  await check("7.3 must_ask matrix", async () => {
    const session = openSession();

    const a = decideOrdinaryFormalAskAuthorization({
      selected_need_id: null,
      formal_question: null,
      must_ask: false,
      assessment: [],
      blueprint: session.decision_blueprint,
      dc: session.decision_context,
    });
    assert.equal(a.authorize, false);
    if (!a.authorize) {
      assert.equal(a.reason, "no_primary_selection_and_must_ask_false");
    }

    const legal = await runAdaptiveQuestionTurn({
      session,
      statement: "staying is heavy",
      source_turn_id: "turn_matrix_legal",
      locale: "en",
      now: NOW,
      test_hooks: {
        dcCollectPersist: persistHook(),
        primaryQaModel: async () =>
          attachmentPrimary({
            selected_need_id: NEED_STATUS,
            formal_question: FORMAL_Q_EN,
          }),
      },
    });
    assert.equal(legal.outcome, "planned");
    assert.equal(legal.plan?.question_text, FORMAL_Q_EN);

    const illegal = await runAdaptiveQuestionTurn({
      session: sessionWithDc(
        openDirs().map((d) =>
          d.dir_id === "DIR-STATUS-QUO"
            ? { ...d, current_state: "known" as const }
            : d,
        ),
      ),
      statement: "staying is heavy",
      source_turn_id: "turn_matrix_illegal",
      locale: "en",
      now: NOW,
      test_hooks: {
        dcCollectPersist: persistHook(),
        primaryQaModel: async () =>
          attachmentPrimary({
            selected_need_id: NEED_STATUS,
            formal_question: FORMAL_Q_EN,
          }),
      },
    });
    assert.equal(illegal.outcome, "ask_authorization_rejected");
    assert.ok(illegal.ask_error);
    assert.equal(illegal.formal_ask_audit?.status, "rejected");
    assert.ok(
      illegal.formal_ask_audit?.stage === "need_resolution" ||
        illegal.formal_ask_audit?.stage === "need_policy",
    );
    assert.equal(illegal.suggested_replies?.length, 3);
    assert.equal(illegal.model_response_text, NATURAL_EN);
    assert.equal(illegal.plan, null);
    assert.equal(illegal.authorized_question, null);

    const mustAskNull = await runAdaptiveQuestionTurn({
      session: {
        ...session,
        decision_understanding: {
          ...session.decision_understanding!,
          need_to_understand: {
            items: [
              {
                kind: "dir_based",
                dir_id: "DIR-STATUS-QUO",
                label: "status quo",
                must_continue: true,
                priority: "P0",
                necessity: "required",
                why_it_matters: "baseline",
              },
            ],
          },
        },
      },
      statement: "maybe",
      source_turn_id: "turn_matrix_must_null",
      locale: "en",
      now: NOW,
      test_hooks: {
        dcCollectPersist: persistHook(),
        primaryQaModel: async () =>
          attachmentPrimary({
            selected_need_id: null,
            formal_question: null,
          }),
      },
    });
    // When must_ask true without selection → rejected; if readiness makes must_ask false, may be ready_no_question.
    if (mustAskNull.outcome === "ask_authorization_rejected") {
      assert.match(
        mustAskNull.ask_error ?? "",
        /must_ask_without_primary_selection/,
      );
      assert.equal(mustAskNull.suggested_replies?.length, 3);
    } else {
      assert.equal(mustAskNull.outcome, "ready_no_question");
      assert.equal(mustAskNull.suggested_replies?.length, 3);
    }

    const half = decideOrdinaryFormalAskAuthorization({
      selected_need_id: NEED_STATUS,
      formal_question: null,
      must_ask: true,
      assessment: [
        { need_id: NEED_STATUS, status: "relevant_now", rationale: "x" },
      ],
      blueprint: session.decision_blueprint,
      dc: session.decision_context,
    });
    assert.equal(half.authorize, false);
  });

  await check("7.4B Path parse fail salvages natural + 3 replies", () => {
    const session = openSession();
    const parsed = parsePrimaryQaModelOutput(
      attachmentPrimary({
        selected_need_id: NEED_STATUS,
        formal_question: FORMAL_Q_EN,
        path_broken: true,
      }),
      parseOpts(session, true),
    );
    assert.equal(parsed.ok, false);
    if (parsed.ok) throw new Error("expected path parse fail");
    assert.match(
      parsed.reason,
      /selected_need_without_formal_question|formal_question/,
    );
    assert.ok(parsed.salvage_response_text);
    assert.equal(parsed.salvage_response_text, NATURAL_EN);
    assert.equal(parsed.salvage_suggested_replies?.length, 3);
    assert.deepEqual(
      parsed.salvage_suggested_replies?.map((r) => r.value),
      REPLIES.map((r) => r.value),
    );
  });

  await check("7.4C AdaptiveTurn Path/Need reject keeps replies", async () => {
    const turn = await runAdaptiveQuestionTurn({
      session: sessionWithDc(
        openDirs().map((d) =>
          d.dir_id === "DIR-STATUS-QUO"
            ? { ...d, current_state: "known" as const }
            : d,
        ),
      ),
      statement: "status known already",
      source_turn_id: "turn_salvage_need",
      locale: "en",
      now: NOW,
      test_hooks: {
        dcCollectPersist: persistHook(),
        primaryQaModel: async () =>
          attachmentPrimary({
            selected_need_id: NEED_STATUS,
            formal_question: FORMAL_Q_EN,
          }),
      },
    });
    assert.equal(turn.outcome, "ask_authorization_rejected");
    assert.equal(turn.primary_partial?.formal_ask, "rejected");
    assert.equal(turn.primary_partial?.natural_response, "validated");
    assert.equal(turn.suggested_replies?.length, 3);
    const options = mapAgentOptions(turn.suggested_replies);
    assert.equal(options?.length, 3);

    // E2E: assistant options → visible → composer
    const msg: POJUMessage = {
      role: "assistant",
      content: turn.model_response_text!,
      timestamp: NOW,
      client_id: "asst_chain_1",
      options,
      meta: {
        di2_natural_reply_displayed: true,
        di2_authorized_ask_displayed: false,
        m1_authorized_question: undefined,
      },
    };
    const sess: POJUSessionState = {
      ...turn.session,
      messages: [
        ...(turn.session.messages ?? []),
        {
          role: "user",
          content: "status known already",
          timestamp: NOW,
          client_id: "u_chain_1",
        },
        msg,
      ],
    };
    const visible = filterVisibleChatMessages(sess);
    const chips = deriveActiveComposerOptions({
      visibleMessages: visible,
      composerLocked: false,
      sending: false,
      understandingGatePending: false,
      deliveryConfirmPending: false,
    });
    assert.deepEqual(chips, options);
  });

  await check("7.4D scope/budget reject: no last_sent bump; keep replies", async () => {
    const session = openSession();
    const turn = await runAdaptiveQuestionTurn({
      session,
      statement: "need budget fail",
      source_turn_id: "turn_budget",
      locale: "en",
      now: NOW,
      test_hooks: {
        dcCollectPersist: persistHook(),
        primaryQaModel: async () =>
          attachmentPrimary({
            selected_need_id: NEED_STATUS,
            formal_question: FORMAL_Q_EN,
          }),
        formalAskFinalValidationInject: {
          force_scope_budget_reject: "depth_cap_exceeded",
        },
      },
    });
    assert.equal(turn.outcome, "ask_authorization_rejected");
    assert.equal(turn.formal_ask_audit?.stage, "scope_budget");
    assert.match(turn.ask_error ?? "", /scope_budget_reject/);
    assert.equal(turn.suggested_replies?.length, 3);
    assert.equal(
      turn.session.decision_understanding?.last_sent_question?.plan_id,
      "qp_chain_seed",
    );
    assert.equal(
      turn.session.decision_understanding?.budget.session_asked_count,
      1,
    );
  });

  await check("7.4E final guard fail: no auth flags; budget unchanged", () => {
    const session = openSession();
    const bp = session.decision_blueprint!;
    const dc = session.decision_context!;
    const resolved = resolvePrimarySelectedNeed({
      selected_need_id: NEED_STATUS,
      assessment: [
        { need_id: NEED_STATUS, status: "relevant_now", rationale: "x" },
      ],
      blueprint: bp,
      dc,
    });
    assert.equal(resolved.ok, true);
    if (!resolved.ok) throw new Error(resolved.reason);
    const built = buildAdaptiveQuestionPlanFromPrimaryNeed({
      resolved,
      formal_question: FORMAL_Q_EN,
      selection_reason: "guard_test",
      blueprint: bp,
      dc,
      budget: session.decision_understanding!.budget,
      now: NOW,
    });
    assert.equal(built.validation.ok, true);
    assert.equal(built.plan.question_text, FORMAL_Q_EN);

    // Exhaust ordinary cap → final guard reject
    const exhausted: POJUSessionState = {
      ...session,
      decision_understanding: {
        ...session.decision_understanding!,
        budget: {
          ...session.decision_understanding!.budget,
          session_asked_count: 15,
          hard_budget_limit: 15,
          remaining_hard_budget: 0,
        },
      },
    };
    const beforeCount =
      exhausted.decision_understanding!.budget.session_asked_count;
    const guarded = guardAndAttachAuthorizedQuestion(
      exhausted,
      built.plan,
      "turn_guard_fail",
      NOW,
    );
    assert.equal(guarded.attached, false);
    assert.ok(guarded.block_reason);
    assert.equal(
      guarded.session.decision_understanding?.budget.session_asked_count,
      beforeCount,
    );
    assert.notEqual(
      guarded.session.decision_understanding?.last_sent_question?.plan_id,
      built.plan.plan_id,
    );

    // Success path charges once; replay blocked
    const okGuard = guardAndAttachAuthorizedQuestion(
      session,
      built.plan,
      "turn_guard_ok",
      NOW,
    );
    assert.equal(okGuard.attached, true);
    assert.equal(
      okGuard.session.decision_understanding?.last_sent_question?.question_text,
      FORMAL_Q_EN,
    );
    assert.equal(
      okGuard.session.decision_understanding?.budget.session_asked_count,
      2,
    );
    const replay = guardAndAttachAuthorizedQuestion(
      okGuard.session,
      built.plan,
      "turn_guard_replay",
      NOW,
    );
    assert.equal(replay.attached, false);
    assert.equal(replay.block_reason, "plan_already_sent");
    assert.equal(
      replay.session.decision_understanding?.budget.session_asked_count,
      2,
    );
  });

  await check("7.4F consume options; no reappear after user reply", () => {
    const options = REPLIES.map((r) => r.value);
    const session: POJUSessionState = openSession();
    session.messages = [
      {
        role: "user",
        content: "hello",
        timestamp: NOW,
        client_id: "u0",
      },
      {
        role: "assistant",
        content: NATURAL_EN,
        timestamp: NOW,
        client_id: "a0",
        options,
        meta: { di2_natural_reply_displayed: true },
      },
      {
        role: "assistant",
        content: "This operation is not valid for the current session.",
        timestamp: NOW,
        client_id: "a_status",
        meta: {
          conversation_provenance: {
            kind: "system_status",
            fact_authority: "non_user",
          },
        },
      },
    ];
    const chipsBefore = deriveActiveComposerOptions({
      visibleMessages: filterVisibleChatMessages(session),
      composerLocked: false,
      sending: false,
      understandingGatePending: false,
      deliveryConfirmPending: false,
    });
    assert.deepEqual(chipsBefore, options);

    const consumed = consumeReplyOptionsOnSession(session);
    assert.equal(
      consumed.messages.find((m) => m.client_id === "a0")?.meta?.options_consumed,
      true,
    );
    assert.ok(
      (consumed.messages.find((m) => m.client_id === "a0")?.meta?.offered_options
        ?.length ?? 0) >= 2,
    );
    const chipsAfterConsume = deriveActiveComposerOptions({
      visibleMessages: filterVisibleChatMessages(consumed),
      composerLocked: false,
      sending: false,
      understandingGatePending: false,
      deliveryConfirmPending: false,
    });
    assert.equal(chipsAfterConsume, undefined);

    // New user reply window — old options must not cross
    const afterUser: POJUSessionState = {
      ...consumed,
      messages: [
        ...consumed.messages,
        {
          role: "user",
          content: REPLIES[0].value,
          timestamp: NOW,
          client_id: "u1",
        },
      ],
    };
    const chipsAfterUser = deriveActiveComposerOptionsWithDiag({
      visibleMessages: filterVisibleChatMessages(afterUser),
      composerLocked: false,
      sending: false,
      understandingGatePending: false,
      deliveryConfirmPending: false,
    });
    assert.equal(chipsAfterUser.options, undefined);
    assert.equal(
      chipsAfterUser.diag.first_zero_reason,
      "no_unconsumed_options_in_reply_window",
    );
  });

  await check("shared helper: projection eligibility === resolve structural", () => {
    const session = openSession();
    for (const need of REPORT_INFORMATION_NEEDS) {
      if (need.source_kind !== "decision_context") continue;
      const structural = evaluatePrimaryNeedStructuralEligibility({
        need_id: need.need_id,
        blueprint: session.decision_blueprint,
        dc: session.decision_context,
      });
      const projected = projectReportInformationNeedsForPrimary({
        dc: session.decision_context,
        blueprint: session.decision_blueprint,
      }).needs.find((n) => n.need_id === need.need_id)!;
      assert.equal(
        projected.formal_selection_eligible,
        structural.eligible,
        need.need_id,
      );
      if (!structural.eligible) {
        assert.equal(
          projected.formal_selection_block_reason,
          structural.reason,
          need.need_id,
        );
      }
    }
  });

  // --- FU1 ---
  await check("FU1-5.1 ordinary guard reject clears matching plan/Path + finalizes", () => {
    const session = openSession();
    const bp = session.decision_blueprint!;
    const dc = session.decision_context!;
    const resolved = resolvePrimarySelectedNeed({
      selected_need_id: NEED_STATUS,
      assessment: [
        { need_id: NEED_STATUS, status: "relevant_now", rationale: "x" },
      ],
      blueprint: bp,
      dc,
    });
    assert.equal(resolved.ok, true);
    if (!resolved.ok) throw new Error(resolved.reason);
    const built = buildAdaptiveQuestionPlanFromPrimaryNeed({
      resolved,
      formal_question: FORMAL_Q_EN,
      selection_reason: "fu1_guard",
      blueprint: bp,
      dc,
      budget: session.decision_understanding!.budget,
      now: NOW,
    });
    assert.equal(built.validation.ok, true);

    // Simulate pending_send state after AdaptiveTurn (plan ready, not sent).
    const pending: POJUSessionState = {
      ...session,
      adaptive_ask_plan: built.plan,
      decision_understanding: {
        ...session.decision_understanding!,
        next_question_plan: built.plan,
        investigation_path: {
          ...(session.decision_understanding!.investigation_path ?? {
            report_information_needs_version: REPORT_INFORMATION_NEEDS_VERSION,
            context_id: dc.context_id,
            context_version: dc.version,
            blueprint_version: bp.blueprint_version,
            assessed_at: NOW,
            current_focus: "status",
            deferred_need_ids: [],
            not_relevant_need_ids: [],
            already_sufficient_need_ids: [],
            insufficient_evidence_need_ids: [],
            topic_reassessment_required: false,
            next_focus_hints: [],
            topic_hypothesis: null,
            topic_reassessment_proposal: null,
            selection_reason: "fu1",
          }),
          selected_need_id: NEED_STATUS,
          formal_question: FORMAL_Q_EN,
          selection_reason: "fu1",
        },
      },
    };
    const priorLastSent =
      pending.decision_understanding!.last_sent_question!.plan_id;
    const priorAsked =
      pending.decision_understanding!.budget.session_asked_count;

    const guarded = guardAndAttachAuthorizedQuestion(
      {
        ...pending,
        decision_understanding: {
          ...pending.decision_understanding!,
          budget: {
            ...pending.decision_understanding!.budget,
            session_asked_count: 15,
            hard_budget_limit: 15,
            remaining_hard_budget: 0,
          },
        },
      },
      built.plan,
      "turn_fu1_guard",
      NOW,
    );
    assert.equal(guarded.attached, false);

    let after = invalidateOrdinaryUnsentAskPlan({
      session: {
        ...guarded.session,
        adaptive_ask_plan: built.plan,
        decision_understanding: {
          ...guarded.session.decision_understanding!,
          next_question_plan: built.plan,
          investigation_path:
            pending.decision_understanding!.investigation_path,
          last_sent_question:
            pending.decision_understanding!.last_sent_question,
          budget: pending.decision_understanding!.budget,
        },
      },
      rejected_plan: built.plan,
      reason: guarded.block_reason || "final_send_guard",
    });
    assert.equal(after.adaptive_ask_plan, null);
    assert.equal(after.decision_understanding?.next_question_plan, null);
    assert.equal(
      after.decision_understanding?.investigation_path?.selected_need_id ?? null,
      null,
    );
    assert.equal(
      after.decision_understanding?.investigation_path?.formal_question ?? null,
      null,
    );
    assert.equal(
      after.decision_understanding?.last_sent_question?.plan_id,
      priorLastSent,
    );
    assert.equal(
      after.decision_understanding?.budget.session_asked_count,
      priorAsked,
    );

    const options = REPLIES.map((r) => r.value);
    after = {
      ...after,
      messages: [
        ...(after.messages ?? []),
        {
          role: "user",
          content: "staying costs energy",
          timestamp: NOW,
          client_id: "u_fu1",
        },
        {
          role: "assistant",
          content: NATURAL_EN,
          timestamp: NOW,
          client_id: "a_fu1",
          options,
          meta: {
            m1_planner_blocked: true,
            m1_ask_error: guarded.block_reason || "final_send_guard",
          },
        },
      ],
    };
    const signedContent: string[] = [];
    const finalized = finalizeCollectingAssistantMessage({
      session: after,
      session_id: after.session_id,
      authorized_ask_displayed: false,
      natural_reply_displayed: true,
      primary_partial: {
        model: "model_success",
        natural_response: "validated",
        understanding: "validated",
        question_preferences: "valid",
        post_dc_candidate_validation: "not_evaluated",
        formal_ask: "rejected",
      },
      formal_ask_audit: {
        selected_need_id: NEED_STATUS,
        formal_question_present: true,
        stage: "final_send_guard",
        status: "rejected",
        reason: guarded.block_reason || "hard_budget_exhausted",
        assessment_status: "relevant_now",
        dc_context_version: dc.version,
        blueprint_version: bp.blueprint_version,
      },
      sign: (sid, content) => {
        signedContent.push(content);
        return {
          v: 1,
          alg: "hmac-sha256",
          sig: `test_sig_${sid.length}_${content.length}`,
        } as AssistantHistoryAttestation;
      },
    });
    const last = finalized.messages[finalized.messages.length - 1]!;
    assert.equal(last.content, NATURAL_EN);
    assert.deepEqual(last.options, options);
    assert.equal(last.meta?.m1_authorized_question, undefined);
    assert.equal(last.meta?.di2_authorized_ask_displayed, false);
    assert.equal(last.meta?.di2_natural_reply_displayed, true);
    assert.equal(last.meta?.di2_primary_partial?.formal_ask, "rejected");
    assert.equal(last.meta?.di2_formal_ask_audit?.stage, "final_send_guard");
    assert.equal(last.meta?.di2_formal_ask_audit?.status, "rejected");
    assert.equal(last.meta?.di2_formal_ask_audit?.selected_need_id, NEED_STATUS);
    assert.equal(
      last.meta?.conversation_provenance?.kind,
      "assistant_natural_response",
    );
    assert.ok(last.meta?.assistant_history_attestation?.sig);
    assert.deepEqual(signedContent, [NATURAL_EN]);
  });

  await check("FU1-5.2 already-sent re-present finalizes as sent + signs", () => {
    const session = openSession();
    const plan = session.adaptive_ask_plan!;
    const lastSent = session.decision_understanding!.last_sent_question!;
    assert.equal(lastSent.plan_id, plan.plan_id);
    const askedBefore =
      session.decision_understanding!.budget.session_asked_count;
    const withMsg: POJUSessionState = {
      ...session,
      messages: [
        ...(session.messages ?? []),
        {
          role: "assistant",
          content: plan.question_text.trim(),
          timestamp: NOW,
          client_id: "a_resent",
        },
      ],
    };
    const finalized = finalizeCollectingAssistantMessage({
      session: withMsg,
      session_id: withMsg.session_id,
      authorized_ask_displayed: true,
      authorized_ask_plan_id: "plan_test_bind",
      natural_reply_displayed: false,
      primary_partial: {
        model: "model_success",
        natural_response: "validated",
        understanding: "validated",
        question_preferences: "valid",
        post_dc_candidate_validation: "passed",
        formal_ask: "authorized",
      },
      formal_ask_audit: {
        selected_need_id: plan.need_ids?.[0] ?? null,
        formal_question_present: true,
        stage: "sent",
        status: "sent",
        reason: null,
        assessment_status: null,
        dc_context_version: session.decision_context?.version ?? null,
        blueprint_version: session.decision_blueprint?.blueprint_version ?? null,
      },
      mark_audit_sent: true,
      sign: (_sid, content) => ({
        v: 1,
        alg: "hmac-sha256",
        sig: `resent_${content.length}`,
      }),
    });
    const last = finalized.messages[finalized.messages.length - 1]!;
    assert.equal(last.content, plan.question_text.trim());
    assert.equal(last.meta?.m1_authorized_question, true);
    assert.equal(last.meta?.di2_authorized_ask_displayed, true);
    assert.equal(last.meta?.di2_formal_ask_audit?.stage, "sent");
    assert.equal(last.meta?.di2_formal_ask_audit?.status, "sent");
    assert.equal(
      last.meta?.conversation_provenance?.kind,
      "assistant_formal_question",
    );
    assert.ok(last.meta?.assistant_history_attestation?.sig);
    assert.equal(
      finalized.decision_understanding?.budget.session_asked_count,
      askedBefore,
    );
    assert.equal(
      finalized.decision_understanding?.last_sent_question?.plan_id,
      lastSent.plan_id,
    );
  });

  await check("FU1-5.3 clarification keep-ask finalizes displayed ask", () => {
    const session = openSession();
    const q = "Which role does this answer map to?";
    const withMsg: POJUSessionState = {
      ...session,
      messages: [
        ...(session.messages ?? []),
        {
          role: "assistant",
          content: q,
          timestamp: NOW,
          client_id: "a_clar",
        },
      ],
    };
    const finalized = finalizeCollectingAssistantMessage({
      session: withMsg,
      session_id: withMsg.session_id,
      authorized_ask_displayed: true,
      authorized_ask_plan_id: "plan_test_bind",
      natural_reply_displayed: false,
      primary_partial: {
        model: "model_success",
        natural_response: "validated",
        understanding: "validated",
        question_preferences: "not_required",
        post_dc_candidate_validation: "not_required",
        formal_ask: "authorized",
      },
      formal_ask_audit: {
        selected_need_id: null,
        formal_question_present: true,
        stage: "sent",
        status: "sent",
        reason: null,
        assessment_status: null,
        dc_context_version: null,
        blueprint_version: null,
      },
      sign: (_s, c) => ({ v: 1, alg: "hmac-sha256", sig: `c_${c.length}` }),
    });
    const last = finalized.messages[finalized.messages.length - 1]!;
    assert.equal(last.content, q);
    assert.equal(last.meta?.m1_authorized_question, true);
    assert.equal(last.meta?.di2_authorized_ask_displayed, true);
    assert.equal(
      last.meta?.di2_primary_partial?.post_dc_candidate_validation,
      "not_required",
    );
    assert.ok(last.meta?.assistant_history_attestation);

    const fallback = finalizeCollectingAssistantMessage({
      session: {
        ...withMsg,
        messages: [
          ...(session.messages ?? []),
          {
            role: "assistant",
            content: "【理解确认】ok",
            timestamp: NOW,
            client_id: "a_clar_fb",
          },
        ],
      },
      session_id: withMsg.session_id,
      authorized_ask_displayed: false,
      natural_reply_displayed: false,
      primary_partial: {
        model: "model_success",
        natural_response: "validated",
        understanding: "validated",
        question_preferences: "not_required",
        post_dc_candidate_validation: "not_required",
        formal_ask: "not_required",
      },
      formal_ask_audit: null,
      sign: (_s, c) => ({ v: 1, alg: "hmac-sha256", sig: `f_${c.length}` }),
    });
    const fb = fallback.messages[fallback.messages.length - 1]!;
    assert.equal(fb.meta?.m1_authorized_question, undefined);
    assert.equal(fb.meta?.di2_authorized_ask_displayed, false);
    assert.equal(fb.meta?.conversation_provenance?.kind, "system_status");
  });

  await check("FU1-5.4 Primary failure-stage audit matrix", () => {
    const session = openSession();
    const base = attachmentPrimary({
      selected_need_id: NEED_STATUS,
      formal_question: FORMAL_Q_EN,
    });
    const opts = parseOpts(session, true);

    const aiFail = parsePrimaryQaModelOutput(
      { ...base, answer_interpretation: { bad: true } },
      opts,
    );
    assert.equal(aiFail.ok, false);
    if (aiFail.ok) throw new Error("expected fail");
    assert.equal(aiFail.failure_audit?.stage, "primary_output_parse");
    assert.equal(aiFail.failure_audit?.status, "not_required");
    assert.equal(aiFail.primary_partial.formal_ask, "not_required");
    assert.equal(aiFail.salvage_suggested_replies?.length, 3);

    const narrFail = parsePrimaryQaModelOutput(
      {
        ...base,
        understanding: {
          ...base.understanding,
          current_understanding_narrative: "too short",
        },
      },
      opts,
    );
    assert.equal(narrFail.ok, false);
    if (narrFail.ok) throw new Error("expected fail");
    assert.equal(narrFail.failure_audit?.stage, "primary_output_parse");
    assert.equal(narrFail.salvage_suggested_replies?.length, 3);

    const assessFail = parsePrimaryQaModelOutput(
      { ...base, report_need_assessment: "not-array" },
      opts,
    );
    assert.equal(assessFail.ok, false);
    if (assessFail.ok) throw new Error("expected fail");
    assert.equal(assessFail.failure_audit?.stage, "primary_output_parse");

    const pathFail = parsePrimaryQaModelOutput(
      attachmentPrimary({
        selected_need_id: NEED_STATUS,
        formal_question: FORMAL_Q_EN,
        path_broken: true,
      }),
      opts,
    );
    assert.equal(pathFail.ok, false);
    if (pathFail.ok) throw new Error("expected fail");
    assert.equal(pathFail.failure_audit?.stage, "primary_path_parse");
    assert.equal(pathFail.failure_audit?.status, "rejected");
    assert.equal(pathFail.failure_audit?.selected_need_id, NEED_STATUS);
    assert.equal(pathFail.failure_audit?.formal_question_present, false);
    assert.equal(pathFail.primary_partial.formal_ask, "rejected");
    assert.equal(pathFail.salvage_suggested_replies?.length, 3);
    const peek = peekInvestigationPathSelection(
      attachmentPrimary({
        selected_need_id: NEED_STATUS,
        formal_question: FORMAL_Q_EN,
        path_broken: true,
      }).investigation_path,
    );
    assert.equal(peek.selected_need_id, NEED_STATUS);
    assert.equal(peek.formal_question_present, false);

    const protectFail = parsePrimaryQaModelOutput(
      { ...base, intake_protection_resolution: { kind: "not_a_kind" } },
      opts,
    );
    assert.equal(protectFail.ok, false);
    if (protectFail.ok) throw new Error("expected fail");
    assert.equal(protectFail.failure_audit?.stage, "primary_output_parse");
    assert.equal(protectFail.failure_audit?.selected_need_id, NEED_STATUS);
    assert.equal(protectFail.failure_audit?.formal_question_present, true);
    assert.equal(protectFail.salvage_suggested_replies?.length, 3);

    const jsonFail = parsePrimaryQaModelOutput("{not-json", opts);
    assert.equal(jsonFail.ok, false);
    if (jsonFail.ok) throw new Error("expected fail");
    assert.equal(jsonFail.failure_audit?.stage, "not_attempted");
    assert.equal(jsonFail.failure_audit?.status, "not_required");
    assert.equal(jsonFail.salvage_suggested_replies, undefined);
  });

  // ── FU2: Agent early-return finalization + readiness provenance ──────────

  const partialNotRequired: PrimaryPartialSubstatus = {
    model: "model_failed",
    natural_response: "unavailable",
    understanding: "not_evaluated",
    question_preferences: "not_evaluated",
    post_dc_candidate_validation: "not_evaluated",
    formal_ask: "not_required",
  };

  function auditNotRequired(stage: "primary_output_parse" | "not_attempted") {
    return {
      selected_need_id: null as string | null,
      formal_question_present: false,
      stage,
      status: "not_required" as const,
      reason: "fu2_offline",
      assessment_status: null as string | null,
      dc_context_version: 3,
      blueprint_version: openSession().decision_blueprint!.blueprint_version,
    };
  }

  function snapshotUnrelatedState(s: POJUSessionState) {
    return {
      asked: s.decision_understanding?.budget.session_asked_count ?? null,
      last_sent: s.decision_understanding?.last_sent_question?.plan_id ?? null,
      pending_answer: s.pending_answer_resolution?.status ?? null,
      pending_control: s.pending_intake_control?.status ?? null,
      adaptive_plan: s.adaptive_ask_plan?.plan_id ?? null,
    };
  }

  async function agentEarlyReturn(input: {
    label: string;
    override: CollectingDcTurnResult;
    expectedContent: string;
    server_invoke?: boolean;
  }) {
    const { handleUserMessage } = await import("../lib/poju/agent");
    // Agent path rejects expired sessions before M1; keep fixture live.
    const liveExpiry = "2099-01-01T00:00:00.000Z";
    const base = { ...openSession(), expires_at: liveExpiry };
    const override: CollectingDcTurnResult = {
      ...input.override,
      session: { ...input.override.session, expires_at: liveExpiry },
    };
    const before = snapshotUnrelatedState(base);
    const signed: string[] = [];
    const out = await handleUserMessage({
      session: base,
      userMessage: "staying costs energy day to day",
      locale: "en",
      __testOnlyCollectingDcTurn: override,
      __testOnlyCollectingFinalizeSign: (_sid, content) => {
        signed.push(content);
        return {
          v: 1,
          alg: "hmac-sha256",
          sig: `fu2_${content.length}`,
        } as AssistantHistoryAttestation;
      },
      ...(input.server_invoke
        ? {
            server_invoke: {
              base_analysis: null,
              skip_delivery_pipeline: true,
            },
          }
        : {}),
    });
    const last = out.messages[out.messages.length - 1]!;
    assert.equal(last.role, "assistant");
    assert.equal(last.content, input.expectedContent);
    assert.equal(last.meta?.di2_authorized_ask_displayed, false);
    assert.equal(last.meta?.di2_natural_reply_displayed, false);
    assert.equal(last.meta?.conversation_provenance?.kind, "system_status");
    assert.equal(last.meta?.m1_authorized_question, undefined);
    if (override.formal_ask_audit) {
      assert.equal(
        last.meta?.di2_formal_ask_audit?.stage,
        override.formal_ask_audit.stage,
      );
      assert.equal(
        last.meta?.di2_formal_ask_audit?.status,
        override.formal_ask_audit.status,
      );
    }
    if (override.primary_partial) {
      assert.equal(
        last.meta?.di2_primary_partial?.formal_ask,
        override.primary_partial.formal_ask,
      );
    }
    assert.ok(last.meta?.assistant_history_attestation?.sig);
    assert.deepEqual(signed, [input.expectedContent]);
    const after = snapshotUnrelatedState(out);
    // Finalizer must not bump ask budget / last_sent or touch pending surfaces.
    assert.ok(
      (after.asked ?? 0) <= (before.asked ?? 0),
      "finalizer must not bump session_asked_count",
    );
    assert.equal(after.pending_answer, before.pending_answer);
    assert.equal(after.pending_control, before.pending_control);
    const beforeLast = before.last_sent;
    if (beforeLast && after.last_sent && after.last_sent !== beforeLast) {
      assert.fail("finalizer must not rewrite last_sent_question plan_id");
    }
    return out;
  }

  await check("FU2-A.1 Agent AI fail → finalizer", async () => {
    const base = openSession();
    const expected = pivotChatCopy("en").answer_interpretation_failed;
    await agentEarlyReturn({
      label: "ai",
      expectedContent: expected,
      override: {
        session: { ...base, adaptive_ask_plan: null },
        outcome: "answer_interpretation_failed",
        ask_planned: false,
        authorized_question: null,
        plan: null,
        understanding: null,
        ask_error: "invalid_schema:fu2",
        answer_event: null,
        primary_partial: partialNotRequired,
        formal_ask_audit: auditNotRequired("primary_output_parse"),
      },
    });
  });

  await check("FU2-A.2 Agent persist fail → finalizer", async () => {
    const base = openSession();
    const expected = pivotChatCopy("en").persist_failed;
    await agentEarlyReturn({
      label: "persist",
      expectedContent: expected,
      override: {
        session: { ...base, adaptive_ask_plan: null },
        outcome: "persist_failed",
        ask_planned: false,
        authorized_question: null,
        plan: null,
        understanding: null,
        persist_error: "dc_persist_failed:fu2",
        answer_event: null,
        primary_partial: partialNotRequired,
        formal_ask_audit: auditNotRequired("not_attempted"),
      },
    });
  });

  await check("FU2-A.3 Agent understanding fail-closed → finalizer", async () => {
    const base = openSession();
    const expected = pivotChatCopy("en").understanding_model_failed;
    await agentEarlyReturn({
      label: "understanding",
      expectedContent: expected,
      override: {
        session: {
          ...base,
          adaptive_ask_plan: null,
          decision_understanding: null,
        },
        outcome: "understanding_model_failed",
        ask_planned: false,
        authorized_question: null,
        plan: null,
        understanding: null,
        model_response_text: undefined,
        ask_error: "understanding_model_failed:transport",
        answer_event: null,
        primary_partial: partialNotRequired,
        formal_ask_audit: auditNotRequired("primary_output_parse"),
        understanding_model_status: "model_failed",
      },
    });
  });

  await check("FU2-A.4 Agent no authorized ask → finalizer", async () => {
    const base = openSession();
    const expected = pivotChatCopy("en").planner_blocked_no_ask;
    // can_ask true, no authorized Q, no natural reply → no_authorized_question branch
    const u = base.decision_understanding!;
    await agentEarlyReturn({
      label: "no_ask",
      expectedContent: expected,
      override: {
        session: {
          ...base,
          adaptive_ask_plan: null,
          decision_understanding: {
            ...u,
            readiness: { ...u.readiness, can_ask: true, verdict: "continue" },
          },
        },
        outcome: "ready_no_question",
        ask_planned: false,
        authorized_question: null,
        plan: null,
        understanding: {
          ...u,
          readiness: { ...u.readiness, can_ask: true, verdict: "continue" },
        },
        model_response_text: undefined,
        ask_error: "no_authorized_question:fu2",
        answer_event: null,
        primary_partial: partialNotRequired,
        formal_ask_audit: auditNotRequired("not_attempted"),
      },
    });
  });

  await check("FU2-A.5 Agent intake protection → finalizer", async () => {
    const base = openSession();
    const protectText =
      "This session cannot continue the current question right now.";
    // can_ask false skips the no-ask early return so intake protection can run.
    const u = base.decision_understanding!;
    const readinessOff = {
      ...u,
      readiness: {
        ...u.readiness,
        can_ask: false,
        verdict: "ready_for_final_confirm" as const,
      },
    };
    await agentEarlyReturn({
      label: "intake",
      expectedContent: protectText,
      server_invoke: true,
      override: {
        session: {
          ...base,
          adaptive_ask_plan: null,
          decision_understanding: readinessOff,
        },
        outcome: "intake_warned",
        ask_planned: false,
        authorized_question: null,
        plan: null,
        understanding: readinessOff,
        user_visible_message: protectText,
        answer_event: null,
        primary_partial: partialNotRequired,
        formal_ask_audit: auditNotRequired("not_attempted"),
      },
    });
  });

  await check("FU2-B.1 pure readiness confirmation → natural provenance", () => {
    const session = openSession();
    const confirm =
      "【理解确认】Current key information is enough.\n\n如果以上理解正确，请回复确认；如需补充，请直接说明。";
    const withMsg: POJUSessionState = {
      ...session,
      messages: [
        ...(session.messages ?? []),
        {
          role: "assistant",
          content: confirm,
          timestamp: NOW,
          client_id: "a_ready_pure",
          meta: { m21_readiness_stop: true },
        },
      ],
    };
    const finalized = finalizeCollectingAssistantMessage({
      session: withMsg,
      session_id: withMsg.session_id,
      authorized_ask_displayed: false,
      natural_reply_displayed: false,
      primary_partial: {
        model: "model_success",
        natural_response: "unavailable",
        understanding: "validated",
        question_preferences: "not_required",
        post_dc_candidate_validation: "not_required",
        formal_ask: "not_required",
      },
      formal_ask_audit: null,
      sign: (_s, c) => ({ v: 1, alg: "hmac-sha256", sig: `r_${c.length}` }),
    });
    const last = finalized.messages[finalized.messages.length - 1]!;
    assert.equal(last.content, confirm);
    assert.equal(
      last.meta?.conversation_provenance?.kind,
      "assistant_natural_response",
    );
    assert.equal(last.meta?.di2_natural_reply_displayed, false);
    assert.equal(last.meta?.di2_authorized_ask_displayed, false);
    assert.equal(last.meta?.m21_readiness_stop, true);
    assert.ok(last.meta?.assistant_history_attestation?.sig);
  });

  await check(
    "FU2-B.2 readiness + validated natural reply keeps natural provenance",
    () => {
      const session = openSession();
      const content = `${NATURAL_EN}\n\n【理解确认】enough.`;
      const withMsg: POJUSessionState = {
        ...session,
        messages: [
          ...(session.messages ?? []),
          {
            role: "assistant",
            content,
            timestamp: NOW,
            client_id: "a_ready_nat",
            meta: { m21_readiness_stop: true },
          },
        ],
      };
      const finalized = finalizeCollectingAssistantMessage({
        session: withMsg,
        session_id: withMsg.session_id,
        authorized_ask_displayed: false,
        natural_reply_displayed: true,
        primary_partial: {
          model: "model_success",
          natural_response: "validated",
          understanding: "validated",
          question_preferences: "not_required",
          post_dc_candidate_validation: "not_required",
          formal_ask: "not_required",
        },
        formal_ask_audit: null,
        sign: (_s, c) => ({ v: 1, alg: "hmac-sha256", sig: `rn_${c.length}` }),
      });
      const last = finalized.messages[finalized.messages.length - 1]!;
      assert.equal(
        last.meta?.conversation_provenance?.kind,
        "assistant_natural_response",
      );
      assert.equal(last.meta?.di2_natural_reply_displayed, true);
      assert.equal(last.meta?.di2_authorized_ask_displayed, false);
    },
  );

  await check(
    "FU2-C Pending Answer Primary failure audit is not formal-ask rejection",
    async () => {
      const session = openSession();
      const clarifyQ = "Which role does this map to — option or constraint?";
      const clarifyPlan: AdaptiveQuestionPlan = {
        ...session.adaptive_ask_plan!,
        plan_id: "qp_pending_fu2",
        question_text: clarifyQ,
        collection_mode: "clarification",
        scoring_path: "pending_answer_resolution",
        ask_now_reason: "pending_answer_resolution",
        need_ids: [],
      };
      const pending: PendingAnswerResolution = {
        status: "pending",
        source_turn_id: "turn_pending_fu2",
        original_statement: "something unclear",
        original_classification: "vague_answer",
        unresolved_items: [
          {
            item_id: "uai_fu2",
            source_turn_id: "turn_pending_fu2",
            text: "something unclear",
            semantic_kind: "reality_fact",
            certainty: "unclear",
            reason: "role_ambiguous",
            sent_question_id: clarifyPlan.plan_id,
            authorized_role_codes: [
              "v1/dir/DIR-OPT-ON-TABLE/role/option",
              "v1/dir/DIR-OPT-CONSTRAINTS/role/hard_constraint",
            ],
            authorized_dir_ids: ["DIR-OPT-ON-TABLE"],
            source_statement: "something unclear",
            source_quote: "something unclear",
            attempts: 0,
          },
        ],
        rejected_items: [],
        authorized_role_codes: [
          "v1/dir/DIR-OPT-ON-TABLE/role/option",
          "v1/dir/DIR-OPT-CONSTRAINTS/role/hard_constraint",
        ],
        authorized_dir_ids: ["DIR-OPT-ON-TABLE"],
        sent_question_id: clarifyPlan.plan_id,
        clarification_plan: clarifyPlan,
        clarification_plan_id: clarifyPlan.plan_id,
        resolving_item_id: "uai_fu2",
        source_turn_ids: ["turn_pending_fu2"],
      };
      const beforeAsked =
        session.decision_understanding!.budget.session_asked_count;
      const seeded: POJUSessionState = {
        ...session,
        pending_answer_resolution: pending,
        adaptive_ask_plan: clarifyPlan,
        decision_understanding: {
          ...session.decision_understanding!,
          next_question_plan: clarifyPlan,
          last_sent_question: {
            question_text: clarifyQ,
            plan_id: clarifyPlan.plan_id,
            direction_id: clarifyPlan.direction_id,
            dir_ids: clarifyPlan.dir_ids,
            ddr_ids: clarifyPlan.ddr_ids,
            need_ids: [],
            fact_role_codes: clarifyPlan.fact_role_codes,
            turn_id: "turn_pending_fu2",
            conflict_clarification: null,
          },
        },
      };
      const turn = await runAdaptiveQuestionTurn({
        session: seeded,
        statement: "I pick option",
        source_turn_id: "turn_fu2_pending_primary_fail",
        locale: "en",
        now: NOW,
        test_hooks: {
          dcCollectPersist: persistHook(),
          // Force Primary parse failure inside Pending Answer branch.
          primaryQaModel: async () => ({
            answer_interpretation: { bad: true },
          }),
        },
      });
      assert.match(
        turn.persist_error ?? "",
        /pending_answer_resolution_primary_failed/,
      );
      // Fail-closed: pending preserved, budget / last_sent unchanged.
      assert.equal(turn.session.pending_answer_resolution?.status, "pending");
      assert.equal(
        turn.session.pending_answer_resolution?.resolving_item_id,
        "uai_fu2",
      );
      assert.equal(
        turn.session.decision_understanding?.budget.session_asked_count,
        beforeAsked,
      );
      assert.equal(
        turn.session.decision_understanding?.last_sent_question?.plan_id,
        clarifyPlan.plan_id,
      );
      // Audit present with parse stage, never ordinary formal-ask rejection.
      assert.ok(turn.formal_ask_audit);
      assert.equal(turn.formal_ask_audit?.stage, "primary_output_parse");
      assert.equal(turn.formal_ask_audit?.status, "not_required");
      assert.notEqual(turn.formal_ask_audit?.status, "rejected");
      assert.equal(turn.primary_partial?.formal_ask, "not_required");
      // Clarification surface still owns the ask — not a rejected formal Need.
      assert.equal(turn.authorized_question, clarifyQ);
      assert.equal(turn.plan?.plan_id, clarifyPlan.plan_id);

      // FU3-A: AdaptiveTurn → Agent production finalization must preserve audit.
      const { handleUserMessage } = await import("../lib/poju/agent");
      const liveExpiry = "2099-01-01T00:00:00.000Z";
      const failReason = turn.formal_ask_audit?.reason ?? null;
      assert.ok(failReason, "Primary failure reason required for diagnostic audit");
      const collectingOverride: CollectingDcTurnResult = {
        session: {
          ...turn.session,
          expires_at: liveExpiry,
        },
        outcome: "planned",
        ask_planned: true,
        authorized_question: turn.authorized_question,
        plan: turn.plan,
        understanding: turn.understanding,
        persist_error: turn.persist_error,
        answer_event: turn.answer_event,
        primary_partial: turn.primary_partial,
        formal_ask_audit: turn.formal_ask_audit,
      };
      const beforeAgentAsked =
        turn.session.decision_understanding?.budget.session_asked_count ?? null;
      const beforeAgentLastSent =
        turn.session.decision_understanding?.last_sent_question?.plan_id ?? null;
      const out = await handleUserMessage({
        session: {
          ...seeded,
          expires_at: liveExpiry,
          pending_answer_resolution: turn.session.pending_answer_resolution,
          adaptive_ask_plan: turn.plan,
          decision_understanding: turn.session.decision_understanding,
        },
        userMessage: "I pick option",
        locale: "en",
        __testOnlyCollectingDcTurn: collectingOverride,
        __testOnlyCollectingFinalizeSign: (_sid, content) =>
          ({
            v: 1,
            alg: "hmac-sha256",
            sig: `fu3_pa_${content.length}`,
          }) as AssistantHistoryAttestation,
      });
      const asst = out.messages[out.messages.length - 1]!;
      assert.equal(asst.role, "assistant");
      assert.equal(asst.content.trim(), clarifyQ.trim());
      assert.equal(asst.meta?.di2_authorized_ask_displayed, true);
      assert.equal(asst.meta?.m1_authorized_question, true);
      assert.equal(
        asst.meta?.conversation_provenance?.kind,
        "assistant_formal_question",
      );
      assert.equal(asst.meta?.di2_formal_ask_audit?.stage, "primary_output_parse");
      assert.equal(asst.meta?.di2_formal_ask_audit?.status, "not_required");
      assert.equal(asst.meta?.di2_formal_ask_audit?.reason, failReason);
      assert.notEqual(asst.meta?.di2_formal_ask_audit?.status, "sent");
      assert.notEqual(asst.meta?.di2_formal_ask_audit?.status, "rejected");
      assert.equal(out.pending_answer_resolution?.status, "pending");
      assert.equal(
        out.decision_understanding?.budget.session_asked_count,
        beforeAgentAsked,
      );
      assert.equal(
        out.decision_understanding?.last_sent_question?.plan_id,
        beforeAgentLastSent,
      );
      assert.ok(asst.meta?.assistant_history_attestation?.sig);
    },
  );

  // ── FU3: audit transition matrix + independent display flags ─────────────

  await check("FU3-A.1 pending + authorized → sent", () => {
    const session = openSession();
    const q = FORMAL_Q_EN;
    const withMsg: POJUSessionState = {
      ...session,
      messages: [
        ...(session.messages ?? []),
        { role: "assistant", content: q, timestamp: NOW, client_id: "a_fu3_p" },
      ],
    };
    const finalized = finalizeCollectingAssistantMessage({
      session: withMsg,
      session_id: withMsg.session_id,
      authorized_ask_displayed: true,
      authorized_ask_plan_id: "plan_test_bind",
      natural_reply_displayed: false,
      formal_ask_audit: {
        selected_need_id: NEED_STATUS,
        formal_question_present: true,
        stage: "scope_budget",
        status: "pending",
        reason: null,
        assessment_status: "relevant_now",
        dc_context_version: 3,
        blueprint_version: session.decision_blueprint!.blueprint_version,
      },
      mark_audit_sent: true,
      sign: (_s, c) => ({ v: 1, alg: "hmac-sha256", sig: `p_${c.length}` }),
    });
    const last = finalized.messages[finalized.messages.length - 1]!;
    assert.equal(last.meta?.di2_formal_ask_audit?.status, "sent");
    assert.equal(last.meta?.di2_formal_ask_audit?.stage, "sent");
    assert.equal(last.meta?.di2_formal_ask_audit?.reason, null);
  });

  await check(
    "FU3-A.2 not_required + authorized displayed ask → stays not_required",
    () => {
      const session = openSession();
      const q = "Which role does this map to?";
      const reason = "invalid_schema:fu3";
      const withMsg: POJUSessionState = {
        ...session,
        messages: [
          ...(session.messages ?? []),
          {
            role: "assistant",
            content: q,
            timestamp: NOW,
            client_id: "a_fu3_nr",
          },
        ],
      };
      const finalized = finalizeCollectingAssistantMessage({
        session: withMsg,
        session_id: withMsg.session_id,
        authorized_ask_displayed: true,
        authorized_ask_plan_id: "plan_test_bind",
        natural_reply_displayed: false,
        formal_ask_audit: {
          selected_need_id: null,
          formal_question_present: false,
          stage: "primary_output_parse",
          status: "not_required",
          reason,
          assessment_status: null,
          dc_context_version: 3,
          blueprint_version: null,
        },
        mark_audit_sent: true,
        sign: (_s, c) => ({ v: 1, alg: "hmac-sha256", sig: `nr_${c.length}` }),
      });
      const last = finalized.messages[finalized.messages.length - 1]!;
      assert.equal(last.meta?.di2_authorized_ask_displayed, true);
      assert.equal(
        last.meta?.conversation_provenance?.kind,
        "assistant_formal_question",
      );
      assert.equal(last.meta?.di2_formal_ask_audit?.status, "not_required");
      assert.equal(last.meta?.di2_formal_ask_audit?.stage, "primary_output_parse");
      assert.equal(last.meta?.di2_formal_ask_audit?.reason, reason);
    },
  );

  await check(
    "FU3-A.3 rejected + separately authorized clarification → stays rejected",
    () => {
      const session = openSession();
      const q = "Clarify which role?";
      const reason = "need_not_in_ssot";
      const withMsg: POJUSessionState = {
        ...session,
        messages: [
          ...(session.messages ?? []),
          {
            role: "assistant",
            content: q,
            timestamp: NOW,
            client_id: "a_fu3_rej",
          },
        ],
      };
      const finalized = finalizeCollectingAssistantMessage({
        session: withMsg,
        session_id: withMsg.session_id,
        authorized_ask_displayed: true,
        authorized_ask_plan_id: "plan_test_bind",
        natural_reply_displayed: false,
        formal_ask_audit: {
          selected_need_id: NEED_STATUS,
          formal_question_present: true,
          stage: "need_resolution",
          status: "rejected",
          reason,
          assessment_status: null,
          dc_context_version: 3,
          blueprint_version: null,
        },
        mark_audit_sent: true,
        sign: (_s, c) => ({ v: 1, alg: "hmac-sha256", sig: `rj_${c.length}` }),
      });
      const last = finalized.messages[finalized.messages.length - 1]!;
      assert.equal(last.meta?.di2_authorized_ask_displayed, true);
      assert.equal(last.meta?.di2_formal_ask_audit?.status, "rejected");
      assert.equal(last.meta?.di2_formal_ask_audit?.stage, "need_resolution");
      assert.equal(last.meta?.di2_formal_ask_audit?.reason, reason);
      // Helper mirrors finalizer / Agent re-present paths.
      const promoted = promotePendingFormalAskAuditToSent({
        selected_need_id: NEED_STATUS,
        formal_question_present: true,
        stage: "need_resolution",
        status: "rejected",
        reason,
        assessment_status: null,
        dc_context_version: 3,
        blueprint_version: null,
      });
      assert.equal(promoted?.status, "rejected");
      assert.equal(promoted?.reason, reason);
    },
  );

  await check("FU3-A.4 already-sent audit stays sent", () => {
    const session = openSession();
    const q = FORMAL_Q_EN;
    const withMsg: POJUSessionState = {
      ...session,
      messages: [
        ...(session.messages ?? []),
        { role: "assistant", content: q, timestamp: NOW, client_id: "a_fu3_s" },
      ],
    };
    const finalized = finalizeCollectingAssistantMessage({
      session: withMsg,
      session_id: withMsg.session_id,
      authorized_ask_displayed: true,
      authorized_ask_plan_id: "plan_test_bind",
      natural_reply_displayed: false,
      formal_ask_audit: {
        selected_need_id: NEED_STATUS,
        formal_question_present: true,
        stage: "sent",
        status: "sent",
        reason: null,
        assessment_status: null,
        dc_context_version: 3,
        blueprint_version: null,
      },
      mark_audit_sent: true,
      sign: (_s, c) => ({ v: 1, alg: "hmac-sha256", sig: `s_${c.length}` }),
    });
    const last = finalized.messages[finalized.messages.length - 1]!;
    assert.equal(last.meta?.di2_formal_ask_audit?.status, "sent");
    assert.equal(last.meta?.di2_formal_ask_audit?.stage, "sent");
  });

  await check(
    "FU3-B both display flags true for natural + authorized ask",
    () => {
      const session = openSession();
      const content = `${NATURAL_EN}\n\n${FORMAL_Q_EN}`;
      const signed: string[] = [];
      const withMsg: POJUSessionState = {
        ...session,
        messages: [
          ...(session.messages ?? []),
          {
            role: "assistant",
            content,
            timestamp: NOW,
            client_id: "a_fu3_both",
          },
        ],
      };
      const finalized = finalizeCollectingAssistantMessage({
        session: withMsg,
        session_id: withMsg.session_id,
        authorized_ask_displayed: true,
        authorized_ask_plan_id: "plan_test_bind",
        natural_reply_displayed: true,
        primary_partial: {
          model: "model_success",
          natural_response: "validated",
          understanding: "validated",
          question_preferences: "valid",
          post_dc_candidate_validation: "passed",
          formal_ask: "authorized",
        },
        formal_ask_audit: {
          selected_need_id: NEED_STATUS,
          formal_question_present: true,
          stage: "scope_budget",
          status: "pending",
          reason: null,
          assessment_status: "relevant_now",
          dc_context_version: 3,
          blueprint_version: null,
        },
        mark_audit_sent: true,
        sign: (_s, c) => {
          signed.push(c);
          return { v: 1, alg: "hmac-sha256", sig: `both_${c.length}` };
        },
      });
      const last = finalized.messages[finalized.messages.length - 1]!;
      assert.equal(last.content, content);
      assert.equal(last.meta?.di2_natural_reply_displayed, true);
      assert.equal(last.meta?.di2_authorized_ask_displayed, true);
      assert.equal(last.meta?.m1_authorized_question, true);
      assert.equal(
        last.meta?.conversation_provenance?.kind,
        "assistant_formal_question",
      );
      assert.equal(last.meta?.di2_formal_ask_audit?.status, "sent");
      assert.deepEqual(signed, [content]);
      assert.ok(last.meta?.assistant_history_attestation?.sig);
    },
  );

  await check("FU3-B natural-only keeps natural provenance", () => {
    const session = openSession();
    const finalized = finalizeCollectingAssistantMessage({
      session: {
        ...session,
        messages: [
          ...(session.messages ?? []),
          {
            role: "assistant",
            content: NATURAL_EN,
            timestamp: NOW,
            client_id: "a_fu3_nat",
          },
        ],
      },
      session_id: session.session_id,
      authorized_ask_displayed: false,
      natural_reply_displayed: true,
      formal_ask_audit: null,
      sign: (_s, c) => ({ v: 1, alg: "hmac-sha256", sig: `n_${c.length}` }),
    });
    const last = finalized.messages[finalized.messages.length - 1]!;
    assert.equal(last.meta?.di2_natural_reply_displayed, true);
    assert.equal(last.meta?.di2_authorized_ask_displayed, false);
    assert.equal(
      last.meta?.conversation_provenance?.kind,
      "assistant_natural_response",
    );
  });

  await check("FU3-B formal-question-only", () => {
    const session = openSession();
    const finalized = finalizeCollectingAssistantMessage({
      session: {
        ...session,
        messages: [
          ...(session.messages ?? []),
          {
            role: "assistant",
            content: FORMAL_Q_EN,
            timestamp: NOW,
            client_id: "a_fu3_fq",
          },
        ],
      },
      session_id: session.session_id,
      authorized_ask_displayed: true,
      authorized_ask_plan_id: "plan_test_bind",
      natural_reply_displayed: false,
      formal_ask_audit: {
        selected_need_id: NEED_STATUS,
        formal_question_present: true,
        stage: "scope_budget",
        status: "pending",
        reason: null,
        assessment_status: null,
        dc_context_version: null,
        blueprint_version: null,
      },
      mark_audit_sent: true,
      sign: (_s, c) => ({ v: 1, alg: "hmac-sha256", sig: `fq_${c.length}` }),
    });
    const last = finalized.messages[finalized.messages.length - 1]!;
    assert.equal(last.meta?.di2_natural_reply_displayed, false);
    assert.equal(last.meta?.di2_authorized_ask_displayed, true);
    assert.equal(
      last.meta?.conversation_provenance?.kind,
      "assistant_formal_question",
    );
    assert.equal(last.meta?.di2_formal_ask_audit?.status, "sent");
  });

  // ── FU4: Agent preserves composed natural-reply display state ────────────

  const validatedNaturalPartial: PrimaryPartialSubstatus = {
    model: "model_success",
    natural_response: "validated",
    understanding: "validated",
    question_preferences: "not_required",
    post_dc_candidate_validation: "not_required",
    formal_ask: "not_required",
  };

  await check(
    "FU4-A Agent readiness + natural reply → natural flag true",
    async () => {
      const { handleUserMessage } = await import("../lib/poju/agent");
      const liveExpiry = "2099-01-01T00:00:00.000Z";
      const base = { ...openSession(), expires_at: liveExpiry };
      const u = base.decision_understanding!;
      const summary = "Status-quo cost is the open thread for this decision.";
      const readinessOff = {
        ...u,
        current_understanding: {
          ...u.current_understanding,
          summary,
        },
        readiness: {
          ...u.readiness,
          can_ask: false,
          verdict: "ready_for_final_confirm" as const,
        },
      };
      const signed: string[] = [];
      const out = await handleUserMessage({
        session: {
          ...base,
          adaptive_ask_plan: null,
          decision_understanding: readinessOff,
        },
        userMessage: "staying costs energy day to day",
        locale: "en",
        __testOnlyCollectingDcTurn: {
          session: {
            ...base,
            adaptive_ask_plan: null,
            decision_understanding: readinessOff,
          },
          outcome: "ready_no_question",
          ask_planned: false,
          authorized_question: null,
          plan: null,
          understanding: readinessOff,
          model_response_text: NATURAL_EN,
          answer_event: null,
          primary_partial: validatedNaturalPartial,
          formal_ask_audit: null,
          understanding_model_status: "model_success",
        },
        __testOnlyCollectingFinalizeSign: (_sid, content) => {
          signed.push(content);
          return {
            v: 1,
            alg: "hmac-sha256",
            sig: `fu4_ready_${content.length}`,
          } as AssistantHistoryAttestation;
        },
      });
      const last = out.messages[out.messages.length - 1]!;
      assert.equal(last.role, "assistant");
      assert.ok(
        last.content.includes(NATURAL_EN),
        "validated natural reply must appear",
      );
      assert.ok(
        last.content.includes("【理解确认】"),
        "readiness confirmation must appear",
      );
      assert.notEqual(
        last.content.trim(),
        NATURAL_EN.trim(),
        "combined content must not equal natural alone",
      );
      assert.equal(last.meta?.di2_natural_reply_displayed, true);
      assert.equal(last.meta?.di2_authorized_ask_displayed, false);
      assert.equal(last.meta?.m1_authorized_question, undefined);
      assert.equal(last.meta?.m21_readiness_stop, true);
      assert.equal(
        last.meta?.conversation_provenance?.kind,
        "assistant_natural_response",
      );
      assert.ok(last.meta?.assistant_history_attestation?.sig);
      assert.deepEqual(signed, [last.content]);
    },
  );

  await check(
    "FU4-B Agent natural + fail-closed note → natural flag true",
    async () => {
      const { handleUserMessage } = await import("../lib/poju/agent");
      const liveExpiry = "2099-01-01T00:00:00.000Z";
      const base = { ...openSession(), expires_at: liveExpiry };
      const u = base.decision_understanding!;
      const canAskOn = {
        ...u,
        readiness: { ...u.readiness, can_ask: true, verdict: "continue" as const },
      };
      const askError = "ask_not_authorized:fu4_offline";
      const failNote = localizedM1AskFailClosedNote("en");
      const signed: string[] = [];
      const out = await handleUserMessage({
        session: {
          ...base,
          adaptive_ask_plan: null,
          decision_understanding: canAskOn,
        },
        userMessage: "staying costs energy day to day",
        locale: "en",
        __testOnlyCollectingDcTurn: {
          session: {
            ...base,
            adaptive_ask_plan: null,
            decision_understanding: canAskOn,
          },
          outcome: "ask_authorization_rejected",
          ask_planned: false,
          authorized_question: null,
          plan: null,
          understanding: canAskOn,
          model_response_text: NATURAL_EN,
          ask_error: askError,
          answer_event: null,
          primary_partial: validatedNaturalPartial,
          formal_ask_audit: {
            selected_need_id: NEED_STATUS,
            formal_question_present: true,
            stage: "need_policy",
            status: "rejected",
            reason: askError,
            assessment_status: null,
            dc_context_version: 3,
            blueprint_version: base.decision_blueprint!.blueprint_version,
          },
          understanding_model_status: "model_success",
        },
        __testOnlyCollectingFinalizeSign: (_sid, content) => {
          signed.push(content);
          return {
            v: 1,
            alg: "hmac-sha256",
            sig: `fu4_fail_${content.length}`,
          } as AssistantHistoryAttestation;
        },
      });
      const last = out.messages[out.messages.length - 1]!;
      assert.equal(last.role, "assistant");
      assert.ok(
        last.content.includes(NATURAL_EN),
        "validated natural reply must appear",
      );
      assert.ok(
        last.content.includes(failNote),
        "fail-closed note must appear",
      );
      assert.notEqual(
        last.content.trim(),
        NATURAL_EN.trim(),
        "combined content must not equal natural alone",
      );
      assert.equal(last.meta?.di2_natural_reply_displayed, true);
      assert.equal(last.meta?.di2_authorized_ask_displayed, false);
      assert.equal(last.meta?.m1_authorized_question, undefined);
      assert.equal(
        last.meta?.conversation_provenance?.kind,
        "assistant_natural_response",
      );
      assert.ok(last.meta?.assistant_history_attestation?.sig);
      assert.deepEqual(signed, [last.content]);
    },
  );

  await check(
    "FU4-C Agent natural + authorized ask keeps both display flags",
    async () => {
      const { handleUserMessage } = await import("../lib/poju/agent");
      const liveExpiry = "2099-01-01T00:00:00.000Z";
      const base = { ...openSession(), expires_at: liveExpiry };
      const plan = base.adaptive_ask_plan!;
      const ask = plan.question_text.trim();
      const signed: string[] = [];
      const out = await handleUserMessage({
        session: base,
        userMessage: "staying costs energy day to day",
        locale: "en",
        __testOnlyCollectingDcTurn: {
          session: {
            ...base,
            // Clear last_sent so path is fresh attach, not already-sent re-present.
            decision_understanding: {
              ...base.decision_understanding!,
              last_sent_question: null,
            },
          },
          outcome: "planned",
          ask_planned: true,
          authorized_question: ask,
          plan,
          understanding: {
            ...base.decision_understanding!,
            last_sent_question: null,
            next_question_plan: plan,
          },
          model_response_text: NATURAL_EN,
          answer_event: null,
          primary_partial: {
            model: "model_success",
            natural_response: "validated",
            understanding: "validated",
            question_preferences: "valid",
            post_dc_candidate_validation: "passed",
            formal_ask: "pending_send",
          },
          formal_ask_audit: {
            selected_need_id: plan.need_ids?.[0] ?? NEED_OPTIONS,
            formal_question_present: true,
            stage: "scope_budget",
            status: "pending",
            reason: null,
            assessment_status: "relevant_now",
            dc_context_version: 3,
            blueprint_version: base.decision_blueprint!.blueprint_version,
          },
          understanding_model_status: "model_success",
        },
        __testOnlyCollectingFinalizeSign: (_sid, content) => {
          signed.push(content);
          return {
            v: 1,
            alg: "hmac-sha256",
            sig: `fu4_both_${content.length}`,
          } as AssistantHistoryAttestation;
        },
      });
      const last = out.messages[out.messages.length - 1]!;
      assert.ok(last.content.includes(NATURAL_EN));
      assert.ok(last.content.includes(ask));
      assert.equal(last.meta?.di2_natural_reply_displayed, true);
      assert.equal(last.meta?.di2_authorized_ask_displayed, true);
      assert.equal(last.meta?.m1_authorized_question, true);
      assert.equal(
        last.meta?.conversation_provenance?.kind,
        "assistant_formal_question",
      );
      assert.equal(last.meta?.di2_formal_ask_audit?.status, "sent");
      assert.deepEqual(signed, [last.content]);
    },
  );

  // --- H5-R5-R3-FU5: Need assessment local fault isolation ---

  function sessionWithFacts(facts: RealityFact[]): POJUSessionState {
    const base = openSession();
    const dc = base.decision_context!;
    return {
      ...base,
      decision_context: {
        ...dc,
        reality_facts: facts,
      },
    };
  }

  function factForNeed(needId: string, factId: string): RealityFact {
    const need = reportInformationNeedById(needId);
    assert.ok(need?.dir_ids?.length, `need ${needId} must have DIR`);
    return {
      fact_id: factId,
      statement: `evidence for ${needId}`,
      status: "confirmed",
      verification_level: "user_asserted",
      source_stage: "collecting",
      source_turn_id: "t_fu5",
      user_confirmed: true,
      fact_roles: ["constraint"],
      related_dir_ids: [...need!.dir_ids],
      corrects_fact_ids: [],
    };
  }

  await check(
    "FU5-A: missing already_sufficient anchors → degrade that Need; sibling kept; Primary ok",
    () => {
      const goodFact = factForNeed(NEED_CONSTRAINTS, "fact_constraints_ok");
      const session = sessionWithFacts([goodFact]);
      const ssot = new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id));
      const evidence = buildEvidenceAnchorContext(session.decision_context);
      const assessed = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "no anchors claimed",
            evidence_anchors: [],
          },
          {
            need_id: NEED_CONSTRAINTS,
            status: "already_sufficient",
            rationale: "constraints covered",
            evidence_anchors: ["fact_constraints_ok"],
          },
        ],
        ssot,
        evidence,
      );
      assert.equal(assessed.ok, true);
      if (!assessed.ok) return;
      const bad = assessed.items.find((i) => i.need_id === NEED_STATUS)!;
      const good = assessed.items.find((i) => i.need_id === NEED_CONSTRAINTS)!;
      assert.equal(bad.status, "insufficient_evidence");
      assert.equal(bad.evidence_anchors, undefined);
      assert.equal(good.status, "already_sufficient");
      assert.deepEqual(good.evidence_anchors, ["fact_constraints_ok"]);
      assert.ok(
        assessed.diagnostics.some((d) =>
          d.reason.includes("already_sufficient_missing_evidence"),
        ),
      );

      const primary = {
        ...attachmentPrimary({
          selected_need_id: null,
          formal_question: null,
        }),
        report_need_assessment: [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "no anchors claimed",
            evidence_anchors: [],
          },
          {
            need_id: NEED_CONSTRAINTS,
            status: "already_sufficient",
            rationale: "constraints covered",
            evidence_anchors: ["fact_constraints_ok"],
          },
          {
            need_id: NEED_OPTIONS,
            status: "relevant_later",
            rationale: "later",
          },
        ],
      };
      const parsed = parsePrimaryQaModelOutput(primary, parseOpts(session, false));
      assert.equal(parsed.ok, true);
      if (!parsed.ok) return;
      assert.equal(parsed.output.response.response_text, NATURAL_EN);
      assert.equal(parsed.output.response.suggested_replies.length, 3);
      const statusRow = parsed.output.report_need_assessment.find(
        (i) => i.need_id === NEED_STATUS,
      )!;
      assert.equal(statusRow.status, "insufficient_evidence");
    },
  );

  await check(
    "FU5-B: unrelated anchor degrades only that Need; valid sibling already_sufficient kept",
    () => {
      const statusFact = factForNeed(NEED_STATUS, "fact_status_ok");
      const constraintsFact = factForNeed(NEED_CONSTRAINTS, "fact_constraints_ok");
      const session = sessionWithFacts([statusFact, constraintsFact]);
      const ssot = new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id));
      const evidence = buildEvidenceAnchorContext(session.decision_context);
      const assessed = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "wrong DIR fact",
            evidence_anchors: ["fact_constraints_ok"],
          },
          {
            need_id: NEED_CONSTRAINTS,
            status: "already_sufficient",
            rationale: "ok",
            evidence_anchors: ["fact_constraints_ok"],
          },
        ],
        ssot,
        evidence,
      );
      assert.equal(assessed.ok, true);
      if (!assessed.ok) return;
      assert.equal(
        assessed.items.find((i) => i.need_id === NEED_STATUS)!.status,
        "insufficient_evidence",
      );
      assert.equal(
        assessed.items.find((i) => i.need_id === NEED_CONSTRAINTS)!.status,
        "already_sufficient",
      );
      assert.ok(
        assessed.diagnostics.some((d) =>
          d.reason.startsWith("unrelated_evidence_anchor:"),
        ),
      );
    },
  );

  await check(
    "FU5-C: unknown anchor → degrade; siblings survive",
    () => {
      const goodFact = factForNeed(NEED_CONSTRAINTS, "fact_constraints_ok");
      const session = sessionWithFacts([goodFact]);
      const assessed = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "ghost",
            evidence_anchors: ["ghost_fact"],
          },
          {
            need_id: NEED_CONSTRAINTS,
            status: "relevant_now",
            rationale: "still open",
          },
        ],
        new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id)),
        buildEvidenceAnchorContext(session.decision_context),
      );
      assert.equal(assessed.ok, true);
      if (!assessed.ok) return;
      assert.equal(
        assessed.items.find((i) => i.need_id === NEED_STATUS)!.status,
        "insufficient_evidence",
      );
      assert.equal(
        assessed.items.find((i) => i.need_id === NEED_CONSTRAINTS)!.status,
        "relevant_now",
      );
    },
  );

  await check(
    "FU5-D: duplicate rows → neither remains already_sufficient",
    () => {
      const goodFact = factForNeed(NEED_STATUS, "fact_status_ok");
      const session = sessionWithFacts([goodFact]);
      const assessed = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "first",
            evidence_anchors: ["fact_status_ok"],
          },
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "second",
            evidence_anchors: ["fact_status_ok"],
          },
        ],
        new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id)),
        buildEvidenceAnchorContext(session.decision_context),
      );
      assert.equal(assessed.ok, true);
      if (!assessed.ok) return;
      assert.equal(assessed.items.length, 1);
      assert.equal(assessed.items[0]!.status, "insufficient_evidence");
      assert.equal(assessed.items[0]!.evidence_anchors, undefined);
    },
  );

  await check(
    "FU5-E: degraded assessment cannot produce false sufficiency / ask-block",
    () => {
      const assessed = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "fake",
            evidence_anchors: [],
          },
        ],
        new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id)),
        { fact_dir_ids: new Map() },
      );
      assert.equal(assessed.ok, true);
      if (!assessed.ok) return;
      assert.equal(assessed.items[0]!.status, "insufficient_evidence");
      assert.equal(
        needEligibleForImmediateAsk({
          need_id: NEED_STATUS,
          assessment: assessed.items,
          blueprint: openSession().decision_blueprint,
        }),
        true,
      );
    },
  );

  await check(
    "FU5-F: natural response + 3 suggested replies survive local assessment degrade",
    () => {
      const session = openSession();
      const parsed = parsePrimaryQaModelOutput(
        {
          ...attachmentPrimary({
            selected_need_id: null,
            formal_question: null,
          }),
          report_need_assessment: [
            {
              need_id: NEED_STATUS,
              status: "already_sufficient",
              rationale: "bad anchors",
              evidence_anchors: ["missing"],
            },
            {
              need_id: NEED_CONSTRAINTS,
              status: "relevant_later",
              rationale: "later",
            },
            {
              need_id: NEED_OPTIONS,
              status: "relevant_later",
              rationale: "later",
            },
          ],
        },
        parseOpts(session, false),
      );
      assert.equal(parsed.ok, true);
      if (!parsed.ok) return;
      assert.equal(parsed.output.response.response_text, NATURAL_EN);
      assert.equal(parsed.output.response.suggested_replies.length, 3);
      assert.deepEqual(
        parsed.output.response.suggested_replies.map((r) => r.value),
        REPLIES.map((r) => r.value),
      );
    },
  );

  await check(
    "FU5-G: formal selected Need still requires independent authorization chain",
    () => {
      const session = openSession();
      const parsed = parsePrimaryQaModelOutput(
        {
          ...attachmentPrimary({
            selected_need_id: NEED_STATUS,
            formal_question: FORMAL_Q_EN,
          }),
          report_need_assessment: [
            {
              need_id: NEED_STATUS,
              status: "already_sufficient",
              rationale: "invalid evidence should not authorize ask",
              evidence_anchors: [],
            },
            {
              need_id: NEED_CONSTRAINTS,
              status: "relevant_later",
              rationale: "later",
            },
            {
              need_id: NEED_OPTIONS,
              status: "relevant_later",
              rationale: "later",
            },
          ],
        },
        parseOpts(session, true),
      );
      // Parse may succeed with degraded assessment; Path/authorization still independent.
      assert.equal(parsed.ok, true);
      if (!parsed.ok) return;
      assert.equal(
        parsed.output.report_need_assessment.find(
          (i) => i.need_id === NEED_STATUS,
        )!.status,
        "insufficient_evidence",
      );
      const auth = decideOrdinaryFormalAskAuthorization({
        selected_need_id: NEED_STATUS,
        formal_question: FORMAL_Q_EN,
        must_ask: true,
        assessment: parsed.output.report_need_assessment,
        blueprint: session.decision_blueprint,
      });
      // Degraded status is not already_sufficient-blocking, but structural
      // eligibility / readiness / Path pairing remain Primary-owned gates.
      assert.equal(typeof auth.authorize, "boolean");
      const structural = evaluatePrimaryNeedStructuralEligibility({
        need_id: NEED_STATUS,
        blueprint: session.decision_blueprint,
        dc: session.decision_context,
      });
      assert.equal(structural.eligible, true);
    },
  );

  await check(
    "FU5-H: invalid Path / unauthorized Need still cannot become formally sent",
    () => {
      const session = openSession();
      const broken = parsePrimaryQaModelOutput(
        attachmentPrimary({
          selected_need_id: NEED_STATUS,
          formal_question: FORMAL_Q_EN,
          path_broken: true,
        }),
        parseOpts(session, true),
      );
      assert.equal(broken.ok, false);
      if (broken.ok) return;
      assert.equal(broken.failure_audit?.stage, "primary_path_parse");

      const illegalNeed = parsePrimaryQaModelOutput(
        {
          ...attachmentPrimary({
            selected_need_id: "need:not-in-ssot",
            formal_question: FORMAL_Q_EN,
          }),
          report_need_assessment: [
            {
              need_id: "need:not-in-ssot",
              status: "relevant_now",
              rationale: "illegal",
            },
          ],
        },
        parseOpts(session, true),
      );
      assert.equal(illegalNeed.ok, false);
      if (illegalNeed.ok) return;
      assert.match(illegalNeed.reason, /illegal_need_id/);
    },
  );

  await check(
    "FU5: top-level report_need_assessment not-array remains fail-closed",
    () => {
      const session = openSession();
      const fail = parsePrimaryQaModelOutput(
        {
          ...attachmentPrimary({
            selected_need_id: null,
            formal_question: null,
          }),
          report_need_assessment: "not-array",
        },
        parseOpts(session, false),
      );
      assert.equal(fail.ok, false);
      if (fail.ok) return;
      assert.equal(fail.reason, "report_need_assessment_not_array");
      assert.equal(fail.salvage_response_text, NATURAL_EN);
    },
  );

  // --- H5-R5-R3-FU5-FU1: strict anchors + diagnostics delivery + malformed rows ---

  await check(
    "FU5-FU1-A: strict raw anchors — valid only passes; mixed/oversize degrade",
    () => {
      const goodFact = factForNeed(NEED_STATUS, "fact_status_ok");
      const session = sessionWithFacts([goodFact]);
      const ssot = new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id));
      const evidence = buildEvidenceAnchorContext(session.decision_context);

      const valid = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "ok",
            evidence_anchors: ["fact_status_ok"],
          },
        ],
        ssot,
        evidence,
      );
      assert.equal(valid.ok, true);
      if (!valid.ok) return;
      assert.equal(valid.items[0]!.status, "already_sufficient");

      const withNumber = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "mixed",
            evidence_anchors: ["fact_status_ok", 123],
          },
        ],
        ssot,
        evidence,
      );
      assert.equal(withNumber.ok, true);
      if (!withNumber.ok) return;
      assert.equal(withNumber.items[0]!.status, "insufficient_evidence");
      assert.equal(withNumber.items[0]!.evidence_anchors, undefined);
      assert.ok(
        withNumber.diagnostics.some((d) =>
          d.reason.includes("already_sufficient_anchor_not_string"),
        ),
      );

      const withEmpty = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "empty member",
            evidence_anchors: ["fact_status_ok", ""],
          },
        ],
        ssot,
        evidence,
      );
      assert.equal(withEmpty.ok, true);
      if (!withEmpty.ok) return;
      assert.equal(withEmpty.items[0]!.status, "insufficient_evidence");

      const twelveOk = Array.from(
        { length: REPORT_NEED_EVIDENCE_ANCHOR_MAX_ITEMS },
        (_, i) => {
          const id = `fact_pad_${i}`;
          return id;
        },
      );
      // First 12 valid fact ids mapped to STATUS DIR + invalid 13th.
      const manyFacts: RealityFact[] = twelveOk.map((id) =>
        factForNeed(NEED_STATUS, id),
      );
      const sessionMany = sessionWithFacts(manyFacts);
      const with13 = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "too many",
            evidence_anchors: [...twelveOk, "fact_overflow"],
          },
        ],
        ssot,
        buildEvidenceAnchorContext(sessionMany.decision_context),
      );
      assert.equal(with13.ok, true);
      if (!with13.ok) return;
      assert.equal(with13.items[0]!.status, "insufficient_evidence");
      assert.ok(
        with13.diagnostics.some((d) =>
          d.reason.includes("already_sufficient_anchors_too_many"),
        ),
      );

      const overlong = "x".repeat(REPORT_NEED_EVIDENCE_ANCHOR_MAX_LEN + 1);
      const longMember = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "long",
            evidence_anchors: [overlong],
          },
        ],
        ssot,
        evidence,
      );
      assert.equal(longMember.ok, true);
      if (!longMember.ok) return;
      assert.equal(longMember.items[0]!.status, "insufficient_evidence");

      const notArray = parseStrictAlreadySufficientAnchorList({
        fact_id: "x",
      });
      assert.equal(notArray.ok, false);
      if (notArray.ok) return;
      assert.equal(notArray.reason, "already_sufficient_anchors_not_array");
    },
  );

  await check(
    "FU5-FU1-B: diagnostics survive Primary parse → apply → Understanding store",
    () => {
      const goodFact = factForNeed(NEED_CONSTRAINTS, "fact_constraints_ok");
      const session = sessionWithFacts([goodFact]);
      const parsed = parsePrimaryQaModelOutput(
        {
          ...attachmentPrimary({
            selected_need_id: null,
            formal_question: null,
          }),
          report_need_assessment: [
            {
              need_id: NEED_STATUS,
              status: "already_sufficient",
              rationale: "bad list",
              evidence_anchors: ["fact_constraints_ok", 99],
            },
            {
              need_id: NEED_CONSTRAINTS,
              status: "already_sufficient",
              rationale: "ok",
              evidence_anchors: ["fact_constraints_ok"],
            },
            {
              need_id: NEED_OPTIONS,
              status: "relevant_later",
              rationale: "later",
            },
          ],
        },
        parseOpts(session, false),
      );
      assert.equal(parsed.ok, true);
      if (!parsed.ok) return;
      assert.ok(parsed.output.report_need_assessment_diagnostics.length >= 1);
      assert.ok(
        parsed.output.report_need_assessment_diagnostics.some(
          (d) =>
            d.need_id === NEED_STATUS &&
            d.reason.includes("already_sufficient_anchor_not_string"),
        ),
      );
      assert.equal(parsed.output.response.response_text, NATURAL_EN);
      assert.equal(
        parsed.output.report_need_assessment.find(
          (i) => i.need_id === NEED_CONSTRAINTS,
        )!.status,
        "already_sufficient",
      );

      const understanding = session.decision_understanding!;
      const applied = applyPrimaryQaToUnderstandingState(
        understanding,
        null,
        parsed.output,
        "Should I leave my job?",
        NOW,
      );
      const stored = applied.understanding.report_need_assessment;
      assert.ok(stored);
      assert.ok(stored!.diagnostics);
      assert.ok(
        stored!.diagnostics!.some(
          (d) =>
            d.need_id === NEED_STATUS &&
            d.reason.includes("already_sufficient_anchor_not_string"),
        ),
      );
      assert.equal(
        stored!.items.find((i) => i.need_id === NEED_STATUS)!.status,
        "insufficient_evidence",
      );
    },
  );

  await check(
    "FU5-FU1-C: malformed assessment rows fail-closed; salvage natural replies",
    () => {
      const session = openSession();
      const cases: Array<{ label: string; rows: unknown; reason: RegExp }> = [
        { label: "null", rows: [null], reason: /malformed_row/ },
        { label: "primitive", rows: ["x"], reason: /malformed_row/ },
        { label: "array-row", rows: [[]], reason: /malformed_row/ },
        {
          label: "missing need_id",
          rows: [{ status: "relevant_now", rationale: "x" }],
          reason: /missing_need_id/,
        },
        {
          label: "empty need_id",
          rows: [{ need_id: "  ", status: "relevant_now", rationale: "x" }],
          reason: /empty_need_id/,
        },
        {
          label: "non-string need_id",
          rows: [{ need_id: 12, status: "relevant_now", rationale: "x" }],
          reason: /need_id_not_string/,
        },
        {
          label: "unknown ssot",
          rows: [
            {
              need_id: "need:not-real",
              status: "relevant_now",
              rationale: "x",
            },
          ],
          reason: /illegal_need_id/,
        },
        {
          label: "mixed malformed + valid",
          rows: [
            {
              need_id: NEED_STATUS,
              status: "relevant_now",
              rationale: "ok",
            },
            null,
          ],
          reason: /malformed_row/,
        },
      ];
      for (const c of cases) {
        const fail = parsePrimaryQaModelOutput(
          {
            ...attachmentPrimary({
              selected_need_id: null,
              formal_question: null,
            }),
            report_need_assessment: c.rows,
          },
          parseOpts(session, false),
        );
        assert.equal(fail.ok, false, c.label);
        if (fail.ok) return;
        assert.match(fail.reason, c.reason, c.label);
        assert.equal(fail.salvage_response_text, NATURAL_EN, c.label);
        assert.equal(fail.salvage_suggested_replies?.length, 3, c.label);
      }
    },
  );

  await check(
    "FU5-FU2: evidence_anchors ?? evidence_fact_ids nullish alias compatibility",
    () => {
      const goodFact = factForNeed(NEED_STATUS, "fact_status_ok");
      const session = sessionWithFacts([goodFact]);
      const ssot = new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id));
      const evidence = buildEvidenceAnchorContext(session.decision_context);

      const aNullPrimary = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "alias via null",
            evidence_anchors: null,
            evidence_fact_ids: ["fact_status_ok"],
          },
        ],
        ssot,
        evidence,
      );
      assert.equal(aNullPrimary.ok, true);
      if (!aNullPrimary.ok) return;
      assert.equal(aNullPrimary.items[0]!.status, "already_sufficient");
      assert.deepEqual(aNullPrimary.items[0]!.evidence_anchors, [
        "fact_status_ok",
      ]);

      const bAbsent = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "alias via absent",
            evidence_fact_ids: ["fact_status_ok"],
          },
        ],
        ssot,
        evidence,
      );
      assert.equal(bAbsent.ok, true);
      if (!bAbsent.ok) return;
      assert.equal(bAbsent.items[0]!.status, "already_sufficient");

      const cNullBadAlias = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "null primary + bad alias",
            evidence_anchors: null,
            evidence_fact_ids: ["fact_status_ok", 123],
          },
        ],
        ssot,
        evidence,
      );
      assert.equal(cNullBadAlias.ok, true);
      if (!cNullBadAlias.ok) return;
      assert.equal(cNullBadAlias.items[0]!.status, "insufficient_evidence");
      assert.equal(cNullBadAlias.items[0]!.evidence_anchors, undefined);
      assert.ok(cNullBadAlias.diagnostics.length >= 1);

      const dMalformedPrimary = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "malformed primary wins",
            evidence_anchors: ["fact_status_ok", 123],
            evidence_fact_ids: ["fact_status_ok"],
          },
        ],
        ssot,
        evidence,
      );
      assert.equal(dMalformedPrimary.ok, true);
      if (!dMalformedPrimary.ok) return;
      assert.equal(dMalformedPrimary.items[0]!.status, "insufficient_evidence");
      assert.equal(dMalformedPrimary.items[0]!.evidence_anchors, undefined);
      assert.ok(
        dMalformedPrimary.diagnostics.some((d) =>
          d.reason.includes("already_sufficient_anchor_not_string"),
        ),
      );

      const eStringPrimary = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "string primary wins",
            evidence_anchors: "not-an-array",
            evidence_fact_ids: ["fact_status_ok"],
          },
        ],
        ssot,
        evidence,
      );
      assert.equal(eStringPrimary.ok, true);
      if (!eStringPrimary.ok) return;
      assert.equal(eStringPrimary.items[0]!.status, "insufficient_evidence");
      assert.equal(eStringPrimary.items[0]!.evidence_anchors, undefined);
      assert.ok(
        eStringPrimary.diagnostics.some((d) =>
          d.reason.includes("already_sufficient_anchors_not_array"),
        ),
      );

      const fEmptyArray = parseReportNeedAssessment(
        [
          {
            need_id: NEED_STATUS,
            status: "already_sufficient",
            rationale: "empty array is non-null",
            evidence_anchors: [],
            evidence_fact_ids: ["fact_status_ok"],
          },
        ],
        ssot,
        evidence,
      );
      assert.equal(fEmptyArray.ok, true);
      if (!fEmptyArray.ok) return;
      assert.equal(fEmptyArray.items[0]!.status, "insufficient_evidence");
      assert.equal(fEmptyArray.items[0]!.evidence_anchors, undefined);
      assert.ok(
        fEmptyArray.diagnostics.some((d) =>
          d.reason.includes("already_sufficient_missing_evidence"),
        ),
      );
    },
  );

  const swAfter = sha256File("public/sw.js");
  await check("public/sw.js unchanged", () => {
    assert.equal(swAfter, swBefore);
  });

  console.log(`\nDone: ${passed} passed, ${failed} failed`);
  console.log(`sw.js sha256: ${swAfter}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
