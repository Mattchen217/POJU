/**
 * DI21-H H2-R5/R6 — actual ranked-set / scope-budget validators on production path.
 *
 *   pnpm exec tsx scripts/test-di21-h-h2-r3-final-ask-path.ts
 *
 * Injects mutate validator inputs/outputs after real calls — never short-circuit
 * to askAuthFailed before ranked lookup / buildAdaptiveQuestionPlan.
 * A–F each have one expected outcome — no permissive if/else PASS.
 * R6: Session Path must fully equal returned Path (selected pair + identity).
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { createInitialAgentState } from "../lib/poju/agent-state";
import { runAdaptiveQuestionTurn } from "../lib/poju/decision-intake/adaptive-turn";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import { createDefaultControlPlane } from "../lib/poju/decision-context/control-plane";
import type { DecisionContext } from "../lib/poju/decision-context/types";
import { bindClarificationCasApi } from "../lib/poju/decision-intake/clarification-cas-bridge";
import {
  releaseClarificationClaimCas,
  reserveClarificationClaimCas,
} from "../lib/poju/decision-intake/clarification-claim-cas";
import {
  needEligibleForImmediateAsk,
  primaryNeedInternalCandidateId,
} from "../lib/poju/decision-intake/report-need-primary-contract";
import type {
  AdaptiveQuestionPlan,
  DecisionBlueprint,
  UnderstandingState,
} from "../lib/poju/decision-intake/types";
import {
  buildUnderstandingState,
  refreshDecisionUnderstanding,
} from "../lib/poju/decision-intake/understanding-state";
import type { POJUSessionState } from "../lib/poju/types";
import { testSessionState } from "./fixtures/intake-r6-session";
import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";

installIntakeR6TestGlobals("dev_di21_h_h2_r6");
bindClarificationCasApi({
  reserveClarificationClaimCas,
  releaseClarificationClaimCas,
});

const NOW = "2026-12-09T15:00:00.000Z";
const OPTION_ROLE = "v1/dir/DIR-OPT-ON-TABLE/role/option";
const STATEMENT = "可选方案是留任、离职，或者内部转岗。";
const NATURAL_MARKER = "R5_NATURAL:";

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

function dir(input: {
  dir_id: string;
  need: string;
  roles: string[];
  state: "unknown" | "known";
}) {
  return {
    dir_id: input.dir_id,
    need: input.need,
    why: `Needed for ${input.dir_id}`,
    required_fact_roles: input.roles,
    current_state: input.state,
    partial_satisfaction: false,
    agenda_item_ids: [] as string[],
    id_lifecycle: "active" as const,
    may_affect_p5_ranking: true,
  };
}

function draftDc(dirs: ReturnType<typeof dir>[]): DecisionContext {
  return {
    context_id: "ctx_di21_h_r4",
    version: 1,
    status: "draft",
    content_hash: "h_r4",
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
      desired_outcome: null,
      decision_question: "Should I leave my job?",
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
  } as DecisionContext;
}

function planShell(blueprint: DecisionBlueprint): AdaptiveQuestionPlan {
  const direction = blueprint.directions[0]!;
  const dirId = direction.dir_ids[0] ?? blueprint.dir_ids[0]!;
  return {
    plan_id: "qp_di21_h_r4",
    candidate_id: "cand_seed",
    direction_id: direction.direction_id,
    ddr_ids: blueprint.ddr_ids?.length ? [blueprint.ddr_ids[0]!] : ["DDR-TEST"],
    dir_ids: [dirId],
    fact_role_codes: [OPTION_ROLE],
    missing_info: "unknown",
    decision_value: "decision_critical",
    ask_now_reason: "test",
    expected_info: "options",
    depth: 1,
    budget_cost: 1,
    remaining_hard_budget: 15,
    gate_class: "P0",
    scope_boundary: "test",
    rationale: "test",
    question_text: "关于「Should I leave my job?」——有哪些真实可选方案？",
    built_at: NOW,
    scoring_path: "test",
    need_ids: ["need:dc:DIR-OPT-ON-TABLE"],
  };
}

function collectingSession(): POJUSessionState {
  const agent = createInitialAgentState({
    original_question: "Should I leave my job?",
  });
  agent.current_phase = "collecting_context";
  const withBp = ensureDecisionBlueprint(
    testSessionState("sess_di21_h_r4", NOW, {
      original_question: "Should I leave my job?",
      has_profile: true,
      agent_v2: agent,
      control_plane: createDefaultControlPlane("collecting_context"),
      decision_context: {
        ...draftDc([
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
        ]),
        definition: {
          concrete_event: null,
          stakes: null,
          desired_outcome: "Find a sustainable next step without burning out",
          decision_question: "Should I leave my job?",
          goal_priorities: [],
          unacceptable_outcomes: [],
        },
        reality_facts: [
          {
            fact_id: "rf_status_seed",
            statement: "Current role is high pressure with limited growth",
            status: "confirmed",
            verification_level: "user_stated",
            source_turn_id: "turn_seed_status",
            related_dir_ids: ["DIR-STATUS-QUO"],
            fact_roles: ["status_quo"],
            created_at: NOW,
            updated_at: NOW,
          } as never,
        ],
      },
    }),
    { now: NOW },
  );
  const blueprint = withBp.session.decision_blueprint!;
  const plan = planShell(blueprint);
  const understanding = buildUnderstandingState({
    session: withBp.session,
    blueprint,
    now: NOW,
  });
  const refreshed = refreshDecisionUnderstanding(
    {
      ...withBp.session,
      locked_output_locale: "zh",
      decision_understanding: {
        ...understanding,
        last_sent_question: {
          question_text: plan.question_text,
          plan_id: plan.plan_id,
          direction_id: plan.direction_id,
          dir_ids: plan.dir_ids,
          ddr_ids: plan.ddr_ids,
          fact_role_codes: plan.fact_role_codes,
          turn_id: "turn_last",
          conflict_clarification: null,
        },
        next_question_plan: plan,
      },
      adaptive_ask_plan: plan,
    },
    { now: NOW },
  );
  return {
    ...refreshed,
    decision_understanding: refreshed.decision_understanding
      ? {
          ...refreshed.decision_understanding,
          current_intake_layer: "report_details",
        }
      : refreshed.decision_understanding,
  };
}

function commitPersist() {
  return async (_p: POJUSessionState, next: POJUSessionState, key: string) => {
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

function parseUser(messages: Array<{ role: string; content: string }>) {
  const user = messages.find((m) => m.role === "user")?.content ?? "";
  const jsonStart = user.indexOf("{");
  if (jsonStart < 0) return {};
  try {
    return JSON.parse(user.slice(jsonStart)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

type LegalCand = {
  candidate_id: string;
  dir_ids: string[];
  need_ids: string[];
};

function legalCands(payload: Record<string, unknown>): LegalCand[] {
  const block = payload.legal_candidates;
  if (!Array.isArray(block)) return [];
  return block
    .map((c) => {
      if (!c || typeof c !== "object") return null;
      const o = c as Record<string, unknown>;
      const candidate_id = String(o.candidate_id ?? "").trim();
      if (!candidate_id) return null;
      const dir_ids = Array.isArray(o.dir_ids)
        ? o.dir_ids.map((d) => String(d))
        : [];
      const need_ids = Array.isArray(o.need_ids)
        ? o.need_ids.map((d) => String(d)).filter(Boolean)
        : [];
      return { candidate_id, dir_ids, need_ids };
    })
    .filter((x): x is LegalCand => Boolean(x));
}

function jointJson(args: {
  responseMarker: string;
  path?: {
    formal_question: string | null;
    selected_need_id: string | null;
    selection_reason: string;
  };
}) {
  return {
    answer_interpretation: {
      classification: "clear_answer",
      extracted_items: [
        {
          text: "Stay, leave, or transfer internally",
          semantic_kind: "reality_fact",
          role_hint: null,
          role_code_hint: OPTION_ROLE,
          certainty: "explicit",
          source_quote: STATEMENT,
        },
      ],
      unresolved_aspects: [],
      explanation: "User named options.",
    },
    understanding: {
      current_understanding_narrative:
        "用户正在比较留任、离职与内部转岗，关键约束与风险仍需继续澄清。",
      understood_labels: [],
      need_to_understand: [],
      problem_understanding_assessment: {
        statement: "问题边界已较清楚",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: true,
      },
      desired_outcome_assessment: {
        statement: "期望仍需澄清",
        supporting_fact_ids: [],
        unresolved_ambiguities: ["desired_outcome"],
        sufficient_proposal: false,
      },
      report_coverage_assessment: { missing_required_sections: [], notes: "" },
      current_intake_layer: "report_details",
    },
    report_need_assessment: [],
    investigation_path: {
      current_focus: "keep-focus",
      selected_need_id: args.path?.selected_need_id ?? null,
      formal_question: args.path?.formal_question ?? null,
      selection_reason: args.path?.selection_reason ?? "",
      deferred_need_ids: ["need:dc:DIR-DEF-UNACCEPTABLE"],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      next_focus_hints: ["hint-r4"],
    },
    question_preferences: [],
    response: {
      response_text: `${args.responseMarker}${NATURAL_MARKER}先把硬约束说清楚。`,
      suggested_replies: [
        { label: "财务", value: "财务缓冲" },
        { label: "成长", value: "成长空间" },
        { label: "不清楚", value: "还不清楚" },
      ],
    },
    pending_control_resolution: null,
    pending_answer_resolution: null,
    intake_protection_resolution: {
      kind: "valid_answer",
      evidence_summary: "h2_r3_default_valid_answer",
    },
  };
}

function lunaOk(content: string) {
  return {
    content,
    provider: "Azure",
    model: "openai/gpt-6-luna-pro",
    finish_reason: "stop",
    tokens_used: 24,
  };
}

function assertRejectClearedPath(turn: {
  outcome: string;
  plan: AdaptiveQuestionPlan | null;
  authorized_question: string | null;
  ask_error?: string;
  model_response_text?: string;
  understanding: UnderstandingState | null;
  session: POJUSessionState;
}, askErrorNeedle: string) {
  assert.equal(turn.outcome, "ask_authorization_rejected");
  assert.equal(turn.plan, null);
  assert.equal(turn.authorized_question, null);
  assert.ok(
    String(turn.ask_error ?? "").includes(askErrorNeedle),
    `ask_error missing ${askErrorNeedle}: ${turn.ask_error}`,
  );
  assert.ok(
    turn.model_response_text?.includes(NATURAL_MARKER),
    "natural response must be preserved",
  );
  const path = turn.understanding?.investigation_path;
  assert.ok(path, "investigation_path must remain (version identity)");
  assert.equal(path.formal_question, null);
  assert.equal(path.selected_need_id, null);
  assert.equal(path.current_focus, "keep-focus");
  assert.ok(path.report_information_needs_version);
  assert.ok(path.context_id);
  assert.equal(typeof path.context_version, "number");
  assert.equal(typeof path.blueprint_version, "number");
  assert.ok(path.assessed_at);
  const sessionPath = turn.session.decision_understanding?.investigation_path;
  assert.ok(
    sessionPath,
    "Session investigation_path must exist (not optional silent pass)",
  );
  assert.equal(sessionPath.formal_question, null);
  assert.equal(sessionPath.selected_need_id, null);
  assert.equal(sessionPath.current_focus, path.current_focus);
  assert.equal(sessionPath.context_id, path.context_id);
  assert.equal(sessionPath.context_version, path.context_version);
  assert.equal(sessionPath.blueprint_version, path.blueprint_version);
  assert.equal(
    sessionPath.report_information_needs_version,
    path.report_information_needs_version,
  );
  assert.equal(turn.session.adaptive_ask_plan, null);
}

function pickEligibleNeed(payload: Record<string, unknown>): {
  need_id: string;
  formal_question: string;
} {
  assert.equal(payload.legal_candidates, undefined);
  assert.equal(payload.investigation_selection_bound_to_legal_candidates, undefined);
  const rin = payload.report_information_needs as
    | { needs?: Array<{ need_id: string; source_kind?: string; ask_policy?: string }> }
    | undefined;
  const needs = rin?.needs ?? [];
  const hit =
    needs.find(
      (n) =>
        n.need_id === "need:dc:DIR-OPT-CONSTRAINTS" &&
        n.source_kind === "decision_context" &&
        n.ask_policy === "ask_if_material",
    ) ??
    needs.find(
      (n) =>
        n.source_kind === "decision_context" && n.ask_policy === "ask_if_material",
    );
  assert.ok(hit, "precondition: askable need in Primary USER report_information_needs");
  return {
    need_id: hit!.need_id,
    formal_question: "你目前有哪些不能退让的硬约束？",
  };
}

async function main() {
  console.log("DI21-H H2-R6 Session Path equality / final ask production");

  await check("A: Ordinary Primary Path then scope/budget reject", async () => {
    let sawNeedPick = false;
    const observe: NonNullable<
      import("../lib/poju/decision-intake/adaptive-turn").AdaptiveTurnTestHooks["formalAskFinalValidationInject"]
    >["__observe"] = {};
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r5_a_scope",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        formalAskFinalValidationInject: {
          force_scope_budget_reject: "budget_exhausted",
          __observe: observe,
        },
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          const pick = pickEligibleNeed(payload);
          sawNeedPick = true;
          return lunaOk(
            JSON.stringify(
              jointJson({
                responseMarker: "R5_A:",
                path: {
                  selected_need_id: pick.need_id,
                  formal_question: pick.formal_question,
                  selection_reason: "primary_selected",
                },
              }),
            ),
          );
        },
      },
    });
    assert.equal(sawNeedPick, true);
    assert.equal(observe.need_authorized, true);
    assert.equal(observe.ranked_ran, false);
    assert.equal(observe.plan_builder_ran, true);
    assert.equal(observe.plan_validation_ok, false);
    assert.equal(observe.plan_validation_reason, "budget_exhausted");
    assertRejectClearedPath(turn, "scope_budget_reject:budget_exhausted");
  });

  await check("B: must_ask without Primary Path fails closed", async () => {
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r5_b_must_ask",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          pickEligibleNeed(payload);
          return lunaOk(
            JSON.stringify(
              jointJson({
                responseMarker: "R5_B:",
                path: {
                  formal_question: null,
                  selected_need_id: null,
                  selection_reason: "",
                },
              }),
            ),
          );
        },
      },
    });
    assertRejectClearedPath(turn, "must_ask_without_primary_selection");
  });

  await check("C: Init Primary Path then scope/budget reject", async () => {
    const observe: NonNullable<
      import("../lib/poju/decision-intake/adaptive-turn").AdaptiveTurnTestHooks["formalAskFinalValidationInject"]
    >["__observe"] = {};
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: "",
      source_turn_id: "turn_r5_c_init",
      now: NOW,
      locale: "zh",
      init_only: true,
      test_hooks: {
        dcCollectPersist: commitPersist(),
        formalAskFinalValidationInject: {
          force_scope_budget_reject: "depth_exhausted",
          __observe: observe,
        },
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          const pick = pickEligibleNeed(payload);
          return lunaOk(
            JSON.stringify(
              jointJson({
                responseMarker: "R5_C:",
                path: {
                  selected_need_id: pick.need_id,
                  formal_question: pick.formal_question,
                  selection_reason: "primary_selected",
                },
              }),
            ),
          );
        },
      },
    });
    assert.equal(observe.need_authorized, true);
    assert.equal(observe.ranked_ran, false);
    assert.equal(observe.plan_builder_ran, true);
    assert.equal(observe.plan_validation_ok, false);
    assert.equal(observe.plan_validation_reason, "depth_exhausted");
    assertRejectClearedPath(turn, "scope_budget_reject:depth_exhausted");
  });

  await check("D: Primary Path success — formal_question verbatim + internal plan id", async () => {
    let picked: { need_id: string; formal_question: string } | null = null;
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r5_d_primary_ok",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          picked = pickEligibleNeed(payload);
          return lunaOk(
            JSON.stringify(
              jointJson({
                responseMarker: "R5_D:",
                path: {
                  formal_question: picked.formal_question,
                  selected_need_id: picked.need_id,
                  selection_reason: "primary_selected",
                },
              }),
            ),
          );
        },
      },
    });
    assert.ok(picked);
    assert.ok(
      turn.model_response_text?.includes(NATURAL_MARKER),
      "natural preserved",
    );
    assert.ok(
      turn.authorized_question,
      "precondition failed: Primary Path must authorize a formal ask",
    );
    assert.equal(turn.authorized_question, picked!.formal_question);
    assert.ok(turn.plan, "plan must exist on Primary success");
    const path = turn.understanding?.investigation_path;
    assert.ok(path);
    assert.equal(path!.selected_need_id, picked!.need_id);
    assert.equal(path!.formal_question, picked!.formal_question);
    assert.equal(
      turn.plan!.candidate_id,
      primaryNeedInternalCandidateId(picked!.need_id),
    );
    const legalNeedOk = needEligibleForImmediateAsk({
      need_id: path!.selected_need_id!,
      assessment: turn.understanding?.report_need_assessment?.items ?? [],
      blueprint: turn.session.decision_blueprint,
    });
    assert.equal(legalNeedOk, true);
    const sessionPath = turn.session.decision_understanding?.investigation_path;
    assert.ok(
      sessionPath,
      "Session investigation_path must exist on Primary success",
    );
    assert.equal(sessionPath.formal_question, path.formal_question);
    assert.equal(sessionPath.selected_need_id, path.selected_need_id);
    assert.equal(sessionPath.context_id, path.context_id);
    assert.equal(sessionPath.context_version, path.context_version);
    assert.equal(sessionPath.blueprint_version, path.blueprint_version);
    assert.equal(
      sessionPath.report_information_needs_version,
      path.report_information_needs_version,
    );
  });

  await check("E: Primary Path then plan validator reject", async () => {
    const observe: NonNullable<
      import("../lib/poju/decision-intake/adaptive-turn").AdaptiveTurnTestHooks["formalAskFinalValidationInject"]
    >["__observe"] = {};
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r5_e_gate_reject",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        formalAskFinalValidationInject: {
          force_code_gate_final_reject: "gate_post_auth_inject",
          __observe: observe,
        },
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          const pick = pickEligibleNeed(payload);
          return lunaOk(
            JSON.stringify(
              jointJson({
                responseMarker: "R5_E:",
                path: {
                  formal_question: pick.formal_question,
                  selected_need_id: pick.need_id,
                  selection_reason: "primary_selected",
                },
              }),
            ),
          );
        },
      },
    });
    assert.equal(
      turn.authorized_question,
      null,
      "Primary-authorized plan must not remain authorized",
    );
    assert.equal(observe.need_authorized, true);
    assert.equal(observe.ranked_ran, false);
    assert.equal(observe.plan_builder_ran, true);
    assert.equal(observe.plan_validation_ok, false);
    assert.equal(observe.plan_validation_reason, "gate_post_auth_inject");
    assertRejectClearedPath(turn, "scope_budget_reject:gate_post_auth_inject");
  });

  await check("F: no formal ask — empty prefs + force_no_formal_ask", async () => {
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession(),
      statement: STATEMENT,
      source_turn_id: "turn_r6_f_no_ask",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        formalAskFinalValidationInject: {
          force_no_formal_ask: true,
        },
        primaryQaLunaCaller: async () =>
          lunaOk(
            JSON.stringify(
              jointJson({
                responseMarker: "R6_F:",
                path: {
                  formal_question: null,
                  selected_need_id: null,
                  selection_reason: "",
                },
              }),
            ),
          ),
      },
    });
    assert.equal(
      turn.authorized_question,
      null,
      "must not authorize a formal ask",
    );
    assert.equal(turn.plan, null);
    assert.ok(turn.model_response_text?.includes(NATURAL_MARKER));
    const path = turn.understanding?.investigation_path;
    assert.ok(path, "returned investigation_path must exist");
    assert.equal(path.formal_question, null);
    assert.equal(path.selected_need_id, null);
    const sessionPath = turn.session.decision_understanding?.investigation_path;
    assert.ok(
      sessionPath,
      "Session investigation_path must exist (not optional silent pass)",
    );
    assert.equal(sessionPath.formal_question, null);
    assert.equal(sessionPath.selected_need_id, null);
    assert.equal(sessionPath.current_focus, path.current_focus);
    assert.equal(sessionPath.context_id, path.context_id);
    assert.equal(sessionPath.context_version, path.context_version);
    assert.equal(sessionPath.blueprint_version, path.blueprint_version);
    assert.equal(
      sessionPath.report_information_needs_version,
      path.report_information_needs_version,
    );
  });

  console.log(
    `\nDI21-H H2-R6 Session Path equality final ask path done: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
}

main();
