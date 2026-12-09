/**
 * DI21-H H3-R1 — End-to-end Intake Layer soft-open.
 *
 *   pnpm exec tsx scripts/test-di21-h-h3-r1-layer-soft-open.ts
 *
 * Layer is metadata / Gate progress — not a hard candidate allowlist.
 * INPUT 8 protocol unchanged; completeness is H3-R2.
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { createInitialAgentState } from "../lib/poju/agent-state";
import {
  buildLegalCandidatesForUnderstanding,
  runAdaptiveQuestionTurn,
  tryCatalogFallbackForOpenBlocking,
} from "../lib/poju/decision-intake/adaptive-turn";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import { createDefaultControlPlane } from "../lib/poju/decision-context/control-plane";
import type { DecisionContext } from "../lib/poju/decision-context/types";
import { bindClarificationCasApi } from "../lib/poju/decision-intake/clarification-cas-bridge";
import {
  releaseClarificationClaimCas,
  reserveClarificationClaimCas,
} from "../lib/poju/decision-intake/clarification-claim-cas";
import { intakeLayerForDir } from "../lib/poju/decision-intake/investigation-report-map";
import { needEligibleForImmediateAsk } from "../lib/poju/decision-intake/report-need-primary-contract";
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
import fs from "node:fs";
import path from "node:path";

installIntakeR6TestGlobals("dev_di21_h_h3_r1");
bindClarificationCasApi({
  reserveClarificationClaimCas,
  releaseClarificationClaimCas,
});

const NOW = "2026-12-09T16:00:00.000Z";
const OPTION_ROLE = "v1/dir/DIR-OPT-ON-TABLE/role/option";
const STATEMENT = "可选方案是留任、离职，或者内部转岗。";
const NATURAL = "H3R1_NATURAL:先把关键约束说清楚。";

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
    context_id: "ctx_di21_h_h3_r1",
    version: 1,
    status: "draft",
    content_hash: "h_h3_r1",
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
    plan_id: "qp_di21_h_h3_r1",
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

function collectingSession(opts?: {
  layer?: UnderstandingState["current_intake_layer"];
  dirs?: ReturnType<typeof dir>[];
}): POJUSessionState {
  const agent = createInitialAgentState({
    original_question: "Should I leave my job?",
  });
  agent.current_phase = "collecting_context";
  const dirs =
    opts?.dirs ??
    [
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
        dir_id: "DIR-DEF-PRIORITIES",
        need: "Priorities",
        roles: ["priority"],
        state: "unknown",
      }),
    ];
  const withBp = ensureDecisionBlueprint(
    testSessionState("sess_di21_h_h3_r1", NOW, {
      original_question: "Should I leave my job?",
      has_profile: true,
      agent_v2: agent,
      control_plane: createDefaultControlPlane("collecting_context"),
      decision_context: {
        ...draftDc(dirs),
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
        ...(opts?.layer ? { current_intake_layer: opts.layer } : {}),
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
          current_intake_layer:
            opts?.layer ??
            refreshed.decision_understanding.current_intake_layer ??
            "report_details",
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
  intake_layer?: string | null;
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
      const intake_layer =
        typeof o.intake_layer === "string" ? o.intake_layer : null;
      return { candidate_id, dir_ids, need_ids, intake_layer };
    })
    .filter((x): x is LegalCand => Boolean(x));
}

function jointJson(args: {
  prefs: Array<{
    candidate_id: string;
    question_text: string;
    rationale: string;
  }>;
  path?: {
    selected_candidate_id: string | null;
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
      selected_candidate_id: args.path?.selected_candidate_id ?? null,
      selection_reason: args.path?.selection_reason ?? "",
      deferred_need_ids: ["need:dc:DIR-DEF-UNACCEPTABLE"],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      next_focus_hints: ["hint-h3"],
    },
    question_preferences: args.prefs,
    response: {
      response_text: NATURAL,
      suggested_replies: [
        { label: "财务", value: "财务缓冲" },
        { label: "成长", value: "成长空间" },
        { label: "不清楚", value: "还不清楚" },
      ],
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

function pickByLayer(
  cands: LegalCand[],
  layer: string,
): LegalCand {
  const hit = cands.find(
    (c) =>
      c.need_ids.length > 0 &&
      (c.intake_layer === layer ||
        c.dir_ids.some((d) => intakeLayerForDir(d) === layer)),
  );
  assert.ok(hit, `precondition: legal candidate for layer ${layer}`);
  return hit!;
}

function assertSessionPathEqualsReturned(turn: {
  understanding: UnderstandingState | null;
  session: POJUSessionState;
}) {
  const path = turn.understanding?.investigation_path;
  assert.ok(path, "returned Path must exist");
  const sessionPath = turn.session.decision_understanding?.investigation_path;
  assert.ok(sessionPath, "Session Path must exist");
  assert.equal(sessionPath.selected_candidate_id, path.selected_candidate_id);
  assert.equal(sessionPath.selected_need_id, path.selected_need_id);
  assert.equal(sessionPath.current_focus, path.current_focus);
  assert.equal(sessionPath.context_id, path.context_id);
  assert.equal(sessionPath.context_version, path.context_version);
  assert.equal(sessionPath.blueprint_version, path.blueprint_version);
  assert.equal(
    sessionPath.report_information_needs_version,
    path.report_information_needs_version,
  );
}

async function main() {
  console.log("DI21-H H3-R1 Intake Layer soft-open");

  await check("static: adaptive-turn has no candidateAllowedForIntakeLayer calls", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "lib/poju/decision-intake/adaptive-turn.ts"),
      "utf8",
    );
    assert.equal(
      source.includes("candidateAllowedForIntakeLayer"),
      false,
      "production adaptive-turn must not call candidateAllowedForIntakeLayer",
    );
    assert.equal(
      source.includes("intake_layer_mismatch"),
      false,
      "intake_layer_mismatch reject path must be removed",
    );
  });

  await check("A1: soft-open legal set includes desired_outcome under problem layer", () => {
    const session = collectingSession({ layer: "problem_understanding" });
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan: session.adaptive_ask_plan ?? null,
      intake_layer: "problem_understanding",
      locale: "zh",
    });
    assert.ok(legal.length > 0);
    assert.ok(legal.length <= 8, `INPUT 8 violated: ${legal.length}`);
    const desired = legal.filter(
      (c) =>
        c.intake_layer === "desired_outcome" ||
        c.dir_ids.some((d) => intakeLayerForDir(d) === "desired_outcome"),
    );
    assert.ok(
      desired.length > 0,
      "desired_outcome candidates must remain under problem_understanding layer",
    );
  });

  await check("A2: soft-open legal set includes report_details under desired layer", () => {
    const session = collectingSession({ layer: "desired_outcome" });
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan: session.adaptive_ask_plan ?? null,
      intake_layer: "desired_outcome",
      locale: "zh",
    });
    assert.ok(legal.length <= 8);
    const details = legal.filter(
      (c) =>
        c.intake_layer === "report_details" ||
        c.dir_ids.some((d) => intakeLayerForDir(d) === "report_details"),
    );
    assert.ok(
      details.length > 0,
      "report_details candidates must remain under desired_outcome layer",
    );
  });

  await check("A3: production path — cross-layer desired under problem authorizes", async () => {
    let sawCross = false;
    let codeLayer: string | null = null;
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession({ layer: "problem_understanding" }),
      statement: STATEMENT,
      source_turn_id: "turn_h3_r1_a3",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          const tc = payload.turn_control as Record<string, unknown> | undefined;
          codeLayer =
            typeof tc?.current_intake_layer === "string"
              ? tc.current_intake_layer
              : null;
          const cands = legalCands(payload);
          assert.ok(cands.length <= 8);
          const pick = pickByLayer(cands, "desired_outcome");
          if (codeLayer && pick.intake_layer && pick.intake_layer !== codeLayer) {
            sawCross = true;
          } else if (
            pick.dir_ids.some((d) => intakeLayerForDir(d) === "desired_outcome")
          ) {
            // Soft-open proof even if code layer already advanced post-DC.
            sawCross = true;
          }
          const needId = pick.need_ids[0]!;
          return lunaOk(
            JSON.stringify(
              jointJson({
                prefs: [
                  {
                    candidate_id: pick.candidate_id,
                    question_text: `跨层追问 ${pick.candidate_id}`,
                    rationale: "h3_r1_cross_layer",
                  },
                ],
                path: {
                  selected_candidate_id: pick.candidate_id,
                  selected_need_id: needId,
                  selection_reason: "primary_selected",
                },
              }),
            ),
          );
        },
      },
    });
    assert.equal(sawCross, true);
    assert.ok(turn.authorized_question, "cross-layer ask must authorize");
    assert.ok(turn.plan);
    const path = turn.understanding?.investigation_path;
    assert.ok(path?.selected_candidate_id);
    assert.ok(path?.selected_need_id);
    assert.equal(path!.selected_candidate_id, turn.plan!.candidate_id);
    assert.equal(
      needEligibleForImmediateAsk({
        need_id: path!.selected_need_id!,
        assessment: turn.understanding?.report_need_assessment?.items ?? [],
        blueprint: turn.session.decision_blueprint,
      }),
      true,
    );
    assertSessionPathEqualsReturned(turn);
  });

  await check("A4: production path — cross-layer report_details under desired authorizes", async () => {
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession({
        layer: "desired_outcome",
        // Keep OPT-ON-TABLE unknown; do not fill options via STATEMENT.
        dirs: [
          dir({
            dir_id: "DIR-OPT-ON-TABLE",
            need: "Options",
            roles: ["option"],
            state: "unknown",
          }),
          dir({
            dir_id: "DIR-DEF-PRIORITIES",
            need: "Priorities",
            roles: ["priority"],
            state: "unknown",
          }),
          dir({
            dir_id: "DIR-STATUS-QUO",
            need: "Status",
            roles: ["status_quo"],
            state: "known",
          }),
        ],
      }),
      statement: "我还不确定优先级怎么排。",
      source_turn_id: "turn_h3_r1_a4",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          const cands = legalCands(payload);
          const pick =
            cands.find(
              (c) =>
                c.need_ids.length > 0 &&
                (c.intake_layer === "report_details" ||
                  c.dir_ids.some(
                    (d) => intakeLayerForDir(d) === "report_details",
                  )),
            ) ??
            cands.find(
              (c) =>
                c.need_ids.length > 0 &&
                c.dir_ids.includes("DIR-OPT-ON-TABLE"),
            );
          assert.ok(pick && pick.need_ids[0]);
          return lunaOk(
            JSON.stringify(
              jointJson({
                prefs: [
                  {
                    candidate_id: pick!.candidate_id,
                    question_text: `细节层追问 ${pick!.candidate_id}`,
                    rationale: "h3_r1_desired_to_details",
                  },
                ],
                path: {
                  selected_candidate_id: pick!.candidate_id,
                  selected_need_id: pick!.need_ids[0]!,
                  selection_reason: "primary_selected",
                },
              }),
            ),
          );
        },
      },
    });
    assert.ok(turn.authorized_question, "desired→details cross-layer must authorize");
    assert.ok(turn.plan);
    assertSessionPathEqualsReturned(turn);
  });

  await check("B1: illegal Primary candidate never becomes authorized plan", async () => {
    const illegalId = "cand_not_in_blueprint_xyz";
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession({ layer: "report_details" }),
      statement: STATEMENT,
      source_turn_id: "turn_h3_r1_b1",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async () =>
          lunaOk(
            JSON.stringify(
              jointJson({
                prefs: [
                  {
                    candidate_id: illegalId,
                    question_text: "非法候选提问？",
                    rationale: "should_fail",
                  },
                ],
                path: {
                  selected_candidate_id: illegalId,
                  selected_need_id: "need:dc:DIR-OPT-CONSTRAINTS",
                  selection_reason: "primary_selected",
                },
              }),
            ),
          ),
      },
    });
    assert.notEqual(
      turn.plan?.candidate_id,
      illegalId,
      "illegal Primary id must not become the authorized plan",
    );
    assert.notEqual(
      turn.understanding?.investigation_path?.selected_candidate_id,
      illegalId,
    );
    if (turn.authorized_question) {
      // Code Gate may still authorize a legal candidate; Path must stay consistent.
      assertSessionPathEqualsReturned(turn);
    }
  });

  await check("B2: final_understanding_review readiness still sets can_ask=false", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "lib/poju/decision-intake/understanding-state.ts"),
      "utf8",
    );
    assert.match(source, /final_understanding_review/);
    assert.match(source, /intake_layer_final_review/);
    assert.match(source, /can_ask = false/);
    const gates = fs.readFileSync(
      path.join(process.cwd(), "lib/poju/decision-intake/intake-layer-gates.ts"),
      "utf8",
    );
    assert.match(gates, /validateModelIntakeLayer/);
    assert.match(gates, /intake_layer_ahead_of_gates/);
    // Soft-open must not rely on candidateAllowedForIntakeLayer(final_review).
    const map = fs.readFileSync(
      path.join(
        process.cwd(),
        "lib/poju/decision-intake/investigation-report-map.ts",
      ),
      "utf8",
    );
    assert.match(map, /final_understanding_review/);
  });

  await check("C: conflict clarification path still dedicated (source presence)", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "lib/poju/decision-intake/adaptive-turn.ts"),
      "utf8",
    );
    assert.match(source, /conflict_clarification/);
    assert.match(source, /dedicatedAuthorityPlan|isPendingClarificationPlan/);
  });

  await check("D1: catalog fallback P0/P1/P2 must_continue keeps SSOT needs", () => {
    const session = collectingSession();
    const dc = session.decision_context!;
    const blueprint = session.decision_blueprint!;
    const baseUnderstanding = session.decision_understanding!;
    for (const priority of ["P0", "P1", "P2"] as const) {
      const understanding = {
        ...baseUnderstanding,
        need_to_understand: {
          items: [
            {
              kind: "dir_based" as const,
              dir_id: "DIR-OPT-CONSTRAINTS",
              ddr_ids: blueprint.ddr_ids?.slice(0, 1) ?? ["DDR-TEST"],
              direction_id: "DIRN-OPTIONS",
              priority,
              why: "blocking",
              missing_content: "constraints unknown",
              may_affect_p5_ranking: true,
              gap_type: "unknown" as const,
              must_continue: true,
              need_id: "need:dc:DIR-OPT-CONSTRAINTS",
            },
          ],
        },
      } as UnderstandingState;
      const fb = tryCatalogFallbackForOpenBlocking({
        dc,
        blueprint,
        understanding,
        budget: understanding.budget,
        now: NOW,
        scoring_path: `test→catalog_fallback→${priority}`,
      });
      assert.ok(
        fb.plan || fb.last_reject,
        `${priority} must attempt fallback`,
      );
      if (fb.plan) {
        assert.ok(fb.plan.need_ids?.length, `${priority} plan needs SSOT need_ids`);
        assert.equal(fb.plan.candidate_id.startsWith("cq_fallback_"), true);
      }
    }
  });

  await check("D2: Primary authorized pick is not catalog fallback id", async () => {
    const turn = await runAdaptiveQuestionTurn({
      session: collectingSession({ layer: "report_details" }),
      statement: STATEMENT,
      source_turn_id: "turn_h3_r1_d2",
      now: NOW,
      locale: "zh",
      test_hooks: {
        dcCollectPersist: commitPersist(),
        primaryQaLunaCaller: async (input) => {
          const payload = parseUser(
            input.messages as Array<{ role: string; content: string }>,
          );
          const pick = legalCands(payload).find(
            (c) =>
              c.need_ids.length > 0 &&
              c.dir_ids.includes("DIR-OPT-CONSTRAINTS"),
          );
          assert.ok(pick);
          return lunaOk(
            JSON.stringify(
              jointJson({
                prefs: [
                  {
                    candidate_id: pick!.candidate_id,
                    question_text: `Primary 选题 ${pick!.candidate_id}`,
                    rationale: "primary_beats_catalog",
                  },
                ],
                path: {
                  selected_candidate_id: pick!.candidate_id,
                  selected_need_id: pick!.need_ids[0]!,
                  selection_reason: "primary_selected",
                },
              }),
            ),
          );
        },
      },
    });
    assert.ok(turn.authorized_question);
    assert.ok(turn.plan);
    assert.equal(
      turn.plan!.candidate_id.startsWith("cq_fallback_"),
      false,
      "authorized Primary pick must not be overwritten by catalog fallback",
    );
    assertSessionPathEqualsReturned(turn);
  });

  await check("E1: INPUT 8 cap — ranked list longer than 8", () => {
    const session = collectingSession({ layer: "report_details" });
    const ranked = Array.from({ length: 12 }, (_, i) => `cand_fake_${i}`);
    // Keep real plan id first so inject path is exercised with overflow ranked.
    const planId = session.adaptive_ask_plan?.candidate_id ?? "cand_seed";
    session.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "test",
      selected_candidate_id: planId,
      ranked_candidate_ids: [planId, ...ranked],
      unresolved_counts: {},
      gap_types: {},
    };
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan: session.adaptive_ask_plan ?? null,
      intake_layer: "report_details",
      locale: "zh",
    });
    assert.ok(legal.length <= 8, `cap exceeded: ${legal.length}`);
    const ids = legal.map((c) => c.candidate_id);
    assert.equal(new Set(ids).size, ids.length, "no duplicate candidate ids");
  });

  await check("E2: INPUT 8 — plan omitted from ranked is injected once", () => {
    const session = collectingSession({ layer: "report_details" });
    const plan = session.adaptive_ask_plan!;
    session.intake_ask_plan = {
      scored_at: NOW,
      scoring_path: "test",
      selected_candidate_id: null,
      ranked_candidate_ids: Array.from({ length: 10 }, (_, i) => `other_${i}`),
      unresolved_counts: {},
      gap_types: {},
    };
    const legal = buildLegalCandidatesForUnderstanding({
      session,
      plan,
      intake_layer: "report_details",
      locale: "zh",
    });
    assert.ok(legal.length <= 8);
    const hits = legal.filter((c) => c.candidate_id === plan.candidate_id);
    assert.equal(hits.length, 1, "current plan must appear exactly once");
  });

  console.log(
    `\nDI21-H H3-R1 layer soft-open done: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
}

main();
