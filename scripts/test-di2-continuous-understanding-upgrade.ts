/**
 * Continuous history integrity (final USER JSON) + collection progress edges.
 *
 *   pnpm exec tsx --require ./scripts/fixtures/register-server-only.cjs scripts/test-di2-continuous-understanding-upgrade.ts
 */
import assert from "node:assert/strict";
import { buildUnderstandingUserPayload } from "../lib/poju/decision-intake/understanding-context-payload";
import { computeReadinessProgress } from "../lib/poju/decision-intake/understanding-state";
import { applyUnderstandingModelToState } from "../lib/poju/decision-intake/understanding-response-model";
import {
  projectAdaptiveQuestionForUi,
  projectDecisionUnderstandingBox,
  projectFormalQuestionSent,
} from "../lib/poju/decision-intake/ui-projection";
import { provenanceForKind } from "../lib/poju/decision-intake/conversation-provenance";
import type { PersonalProfileContext } from "../lib/poju/decision-intake/personal-profile-context";
import type { POJUSessionState } from "../lib/poju/types";
import type { DecisionBlueprint, UnderstandingState } from "../lib/poju/decision-intake/types";
import type { DecisionContext } from "../lib/poju/decision-context/types";

function emptyProfile(): PersonalProfileContext {
  return {
    profile_id: null,
    profile_hash: null,
    calculated_at: null,
    data_availability: { bazi: "missing", ziwei: "missing" },
    structured: null,
    ziwei_closed_set: null,
    field_coverage: {
      four_pillars: false,
      pillars_detail: false,
      day_master: false,
      strength: false,
      pattern: false,
      yong_xi_ji: false,
      da_yun: false,
      bazi_enrichment: false,
      ziwei_closed_set: false,
    },
    personalization_incomplete: false,
    qa_binding: {
      profile_id: null,
      profile_version: "test",
      profile_hash: null,
      source: "unavailable",
      calculated_at: null,
      bazi_engine: null,
      ziwei_engine: null,
      data_availability: { bazi: "missing", ziwei: "missing" },
      birth_present: false,
    },
  };
}

function baseUnderstanding(): UnderstandingState {
  return {
    understanding_id: "u",
    session_id: "s",
    context_id: "c",
    context_version: 1,
    blueprint_version: 1,
    built_at: new Date().toISOString(),
    current_understanding: {
      summary: "s",
      decision_question: "两项目择一",
      confirmed_briefs: [],
      unconfirmed_briefs: [],
      analysis_briefs: [],
      conflict_briefs: [],
      confidence: "low",
    },
    understood: { items: [] },
    need_to_understand: { items: [] },
    answered_pending_confirmation: { items: [] },
    personal_pattern_insight: { status: "none", insights: [] },
    next_question_plan: null,
    readiness: { verdict: "continue", can_ask: true, reasons: [] },
    budget: {
      soft_budget_limit: 6,
      hard_budget_limit: 10,
      session_asked_count: 0,
      review_cycle: 1,
      cycle_base_asked: 0,
      remaining_hard_budget: 10,
      depth_by_dir: {},
    },
    last_sent_question: null,
  } as UnderstandingState;
}

console.log("C1 final USER JSON keeps full multi-turn history (no compression)");
{
  const longUser = "用户补充细节：".repeat(80); // >500 chars
  const longAssistant = "助手完整回应：".repeat(80); // >500 chars
  assert.ok(longUser.length > 500);
  assert.ok(longAssistant.length > 500);
  const messages = [];
  for (let i = 0; i < 16; i++) {
    messages.push({
      role: i % 2 === 0 ? "user" : "assistant",
      content: i % 2 === 0 ? `${longUser}-turn-${i}` : `${longAssistant}-turn-${i}`,
      timestamp: `2026-11-22T12:00:${String(i).padStart(2, "0")}.000Z`,
      client_id: `cid_${i}`,
    });
  }
  const session = {
    session_id: "s1",
    original_question: "原始决策问题：两项目择一",
    messages,
    decision_context: {
      context_id: "c1",
      version: 3,
      status: "draft",
      content_hash: "h",
      created_at: "t0",
      updated_at: "t0",
      definition: {
        concrete_event: null,
        stakes: null,
        desired_outcome: null,
        decision_question: "两项目择一",
        goal_priorities: [],
        unacceptable_outcomes: [],
      },
      reality_facts: [],
      constraints: [],
      hypotheses: [],
      conflicts: [],
      dirs: [],
    },
    decision_blueprint: {
      blueprint_id: "bp",
      blueprint_version: 1,
      ddr_version: "1",
      dir_catalog_version: "1",
      session_id: "s1",
      context_id: "c1",
      decision_question: "两项目择一",
      definition_snapshot: {
        concrete_event: null,
        stakes: null,
        desired_outcome: null,
        decision_question: "两项目择一",
        goal_priorities: [],
        unacceptable_outcomes: [],
      },
      directions: [],
      dir_ids: ["DIR_A"],
      scope_locked: true,
      question_budget: { soft: 8, hard: 20, depth_per_direction: 2 },
      created_at: "t0",
      updated_at: "t0",
    },
  } as unknown as POJUSessionState;

  const built = buildUnderstandingUserPayload({
    locale: "zh",
    init_only: false,
    user_statement: "本轮补充",
    understanding: baseUnderstanding(),
    legal_candidates: [],
    profile: emptyProfile(),
    session,
    readiness_can_ask: true,
    source_turn_id: null,
  });
  const parsed = JSON.parse(built.text) as {
    conversation_history: Array<{ content: string; turn_id: string | null }>;
  };
  assert.equal(parsed.conversation_history.length, 16);
  assert.equal(parsed.conversation_history[0]?.turn_id, "cid_0");
  assert.equal(parsed.conversation_history[15]?.turn_id, "cid_15");
  assert.ok(parsed.conversation_history[0]!.content.length > 500);
  assert.ok(parsed.conversation_history[1]!.content.length > 500);
  assert.match(parsed.conversation_history[0]!.content, /-turn-0$/);
  assert.doesNotMatch(built.text, /budget_chars|compressed_turn|…\(truncated\)/);
}

console.log("P1 empty Blueprint scope hides progress (no all-DIR fallback)");
{
  const progress = computeReadinessProgress({
    dc: {
      context_id: "c",
      version: 1,
      dirs: [
        {
          dir_id: "DIR_A",
          need: "a",
          current_state: "unknown",
          id_lifecycle: "active",
          required_fact_roles: ["r1"],
        },
      ],
      reality_facts: [],
      constraints: [],
      conflicts: [],
    } as unknown as DecisionContext,
    blueprint: {
      blueprint_version: 1,
      directions: [],
      dir_ids: [],
    } as unknown as DecisionBlueprint,
    sufficiency: { verdict: "sufficient", canStop: true, reasons: [] } as never,
  });
  assert.equal(progress.total_count, 0);
  assert.equal(progress.substantive_coverage_started, false);
}

console.log("P2 unanswered required roles stay 0%; sufficiency does not inflate");
{
  const progress = computeReadinessProgress({
    dc: {
      context_id: "c",
      version: 1,
      dirs: [
        {
          dir_id: "DIR_A",
          need: "a",
          current_state: "unknown",
          id_lifecycle: "active",
          required_fact_roles: ["r1"],
        },
      ],
      reality_facts: [],
      constraints: [],
      conflicts: [],
    } as unknown as DecisionContext,
    blueprint: {
      blueprint_version: 1,
      directions: [{ direction_id: "D1", priority: "P0", dir_ids: ["DIR_A"] }],
      dir_ids: ["DIR_A"],
    } as unknown as DecisionBlueprint,
    sufficiency: { verdict: "sufficient", canStop: true, reasons: [] } as never,
  });
  assert.equal(progress.basis, "active_required_dir_roles");
  assert.equal(progress.percent, 0);
  assert.equal(progress.total_count, 1);
  assert.equal(progress.collected_count, 0);
}

console.log("P3 DIR without required roles is excluded even with unrelated facts");
{
  const progress = computeReadinessProgress({
    dc: {
      context_id: "c",
      version: 2,
      dirs: [
        {
          dir_id: "DIR_NO_ROLES",
          need: "x",
          current_state: "unknown",
          id_lifecycle: "active",
          required_fact_roles: [],
        },
        {
          dir_id: "DIR_A",
          need: "a",
          current_state: "unknown",
          id_lifecycle: "active",
          required_fact_roles: ["r1", "r2"],
        },
      ],
      reality_facts: [
        {
          fact_id: "f_noise",
          statement: "无关陈述",
          related_dir_ids: ["DIR_NO_ROLES"],
          fact_roles: ["noise"],
          status: "unverified",
          verification_level: "user_asserted",
          user_confirmed: false,
          source_turn_id: "t1",
        },
        {
          fact_id: "f1",
          statement: "半答",
          related_dir_ids: ["DIR_A"],
          fact_roles: ["r1"],
          status: "unverified",
          verification_level: "user_asserted",
          user_confirmed: false,
          source_turn_id: "t1",
        },
      ],
      constraints: [],
      conflicts: [],
    } as unknown as DecisionContext,
    blueprint: {
      blueprint_version: 2,
      directions: [
        {
          direction_id: "D1",
          priority: "P0",
          dir_ids: ["DIR_NO_ROLES", "DIR_A"],
        },
      ],
      dir_ids: ["DIR_NO_ROLES", "DIR_A"],
    } as unknown as DecisionBlueprint,
    sufficiency: { verdict: "insufficient", canStop: false, reasons: [] } as never,
  });
  assert.equal(progress.total_count, 2);
  assert.equal(progress.collected_count, 1);
  assert.equal(progress.percent, 50);
}

console.log("U1 understood_labels overlay keeps valid fact_ids");
{
  const understanding = baseUnderstanding();
  understanding.understood = {
    items: [
      {
        dir_id: "DIR-BIZ-MODEL",
        label: "方向一",
        fact_ids: ["fact_open_1"],
        status: "known",
        user_confirmed_any: false,
      },
      {
        dir_id: "DIR-BIZ-MODEL",
        label: "方向二",
        fact_ids: ["fact_open_2"],
        status: "known",
        user_confirmed_any: false,
      },
    ],
  };
  const applied = applyUnderstandingModelToState(
    understanding,
    null,
    {
      current_understanding_narrative: "用户在两个创业方向间选择。",
      understood_labels: [
        { label: "小SaaS咨询", fact_ids: ["fact_open_1"] },
        { label: "AI原生组织平台", fact_ids: ["fact_open_2"] },
        { label: "伪造", fact_ids: ["fact_missing"] },
      ],
      need_to_understand: [],
      personal_pattern_insight: { status: "none", insights: [] },
      problem_understanding_assessment: {
        statement: "s",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: false,
      },
      desired_outcome_assessment: {
        statement: "s",
        supporting_fact_ids: [],
        unresolved_ambiguities: [],
        sufficient_proposal: false,
      },
      report_coverage_assessment: { missing_required_sections: [], notes: "" },
      current_intake_layer: "desired_outcome",
      next_question: {
        formal_question: null,
        question_text: null,
        rationale: "",
      },
      suggested_replies: [
        { label: "a", value: "回答A" },
        { label: "b", value: "回答B" },
        { label: "c", value: "回答C" },
      ],
      response_text: "先确认你的成功标准。",
    } as never,
  );
  assert.ok(applied.understanding.understood.items.length >= 2);
  assert.ok(
    applied.understanding.understood.items.some((i) => i.fact_ids.includes("fact_open_1")),
  );
  assert.ok(
    !applied.understanding.understood.items.some((i) => i.fact_ids.includes("fact_missing")),
  );
}

console.log("U2 UI projects asserted statuses from unified understanding");
{
  const session = {
    session_id: "s",
    messages: [],
    decision_context: {
      reality_facts: [
        {
          fact_id: "fact_open_x",
          statement: "创业失败过多次",
          related_dir_ids: [],
          fact_roles: ["past"],
          status: "unverified",
          verification_level: "user_asserted",
          user_confirmed: false,
          source_turn_id: "t",
        },
      ],
      dirs: [],
      conflicts: [],
      constraints: [],
      definition: { decision_question: "两项目择一" },
    },
    decision_understanding: {
      understanding_id: "u",
      current_understanding: {
        summary: "两项目择一且厌恶失败",
        decision_question: "两项目择一",
        confirmed_briefs: [],
        unconfirmed_briefs: [],
        analysis_briefs: [],
        conflict_briefs: [],
        confidence: "low",
      },
      understood: {
        items: [
          {
            dir_id: "",
            label: "创业失败过多次",
            fact_ids: ["fact_open_x"],
            status: "user_asserted",
            user_confirmed_any: false,
            canonical_requirement_id: "fact_open_x",
          },
        ],
      },
      need_to_understand: {
        items: [
          {
            kind: "dir_based",
            dir_id: "DIR-DESIRED-OUTCOME",
            ddr_ids: ["DDR_X"],
            direction_id: "DIRN",
            priority: "P0",
            why: "need outcome",
            missing_content: "期望达成的结果",
            may_affect_p5_ranking: true,
            gap_type: "unknown",
            must_continue: true,
          },
        ],
      },
      personal_pattern_insight: { status: "none", insights: [] },
      readiness: { verdict: "continue", can_ask: true, reasons: [] },
      readiness_progress: {
        percent: 25,
        complete: false,
        basis: "active_required_dir_roles",
        substantive_coverage_started: true,
        total_count: 4,
        collected_count: 1,
        components: {
          collected_count: 1,
          total_count: 4,
        },
      },
      budget: {
        soft_budget_limit: 6,
        hard_budget_limit: 10,
        session_asked_count: 0,
        review_cycle: 1,
        cycle_base_asked: 0,
        remaining_hard_budget: 10,
        depth_by_dir: {},
      },
      last_sent_question: null,
      next_question_plan: null,
    },
  } as unknown as POJUSessionState;
  const box = projectDecisionUnderstandingBox(session);
  assert.equal(box.progress_percent, 25);
  assert.ok(box.already_understood.some((i) => i.status === "asserted"));
  assert.ok(box.still_need.includes("期望达成的结果"));
}

function duBudget() {
  return {
    soft_budget_limit: 6,
    hard_budget_limit: 10,
    session_asked_count: 1,
    review_cycle: 1,
    cycle_base_asked: 0,
    remaining_hard_budget: 9,
    depth_by_dir: {},
  };
}

function phaseDBaseUnderstanding(
  overrides: Partial<UnderstandingState> = {},
): UnderstandingState {
  return {
    ...baseUnderstanding(),
    current_understanding: {
      summary: "phase-d understanding",
      decision_question: "两项目择一",
      confirmed_briefs: [],
      unconfirmed_briefs: [],
      analysis_briefs: [],
      conflict_briefs: [],
      confidence: "low",
    },
    need_to_understand: {
      items: [
        {
          kind: "dir_based",
          dir_id: "DIR-DEF-OUTCOME",
          need_id: "need:dc:DIR-DEF-OUTCOME",
          ddr_ids: [],
          direction_id: "DIRN_OUTCOME",
          priority: "P0",
          why: "outcome domain",
          missing_content: "Alpha domain marker for outcomes",
          may_affect_p5_ranking: true,
          gap_type: "unknown",
          must_continue: true,
        },
        {
          kind: "dir_based",
          dir_id: "DIR-OPT-CONSTRAINTS",
          need_id: "need:dc:DIR-OPT-CONSTRAINTS",
          ddr_ids: [],
          direction_id: "DIRN_CONSTRAINTS",
          priority: "P1",
          why: "constraint domain",
          missing_content: "Bravo domain marker for limits",
          may_affect_p5_ranking: true,
          gap_type: "unknown",
          must_continue: true,
        },
      ],
    },
    readiness: { verdict: "continue", can_ask: true, reasons: [] },
    budget: duBudget(),
    ...overrides,
  } as UnderstandingState;
}

function phaseDSession(input: {
  messages: POJUSessionState["messages"];
  understanding?: UnderstandingState;
  adaptive_ask_plan?: POJUSessionState["adaptive_ask_plan"];
  locked_output_locale?: string;
}): POJUSessionState {
  return {
    session_id: "phase-d",
    original_question: "两项目择一",
    locked_output_locale: input.locked_output_locale ?? "en",
    messages: input.messages,
    adaptive_ask_plan: input.adaptive_ask_plan ?? null,
    decision_context: {
      context_id: "c",
      version: 1,
      status: "draft",
      content_hash: "h",
      created_at: "t0",
      updated_at: "t0",
      definition: {
        concrete_event: null,
        stakes: null,
        desired_outcome: null,
        decision_question: "两项目择一",
        goal_priorities: [],
        unacceptable_outcomes: [],
      },
      reality_facts: [],
      dirs: [
        {
          dir_id: "DIR-DEF-OUTCOME",
          need: "Alpha domain marker for outcomes",
          current_state: "unknown",
          id_lifecycle: "active",
          may_affect_p5_ranking: true,
        },
        {
          dir_id: "DIR-OPT-CONSTRAINTS",
          need: "Bravo domain marker for limits",
          current_state: "unknown",
          id_lifecycle: "active",
          may_affect_p5_ranking: true,
        },
        {
          dir_id: "DIR-OPT-ON-TABLE",
          need: "Charlie domain marker for alternatives",
          current_state: "unknown",
          id_lifecycle: "active",
          may_affect_p5_ranking: true,
        },
      ],
      conflicts: [],
      constraints: [],
    },
    decision_understanding: input.understanding ?? phaseDBaseUnderstanding(),
  } as unknown as POJUSessionState;
}

const UNSENT_PLAN_QUESTION =
  "Unsent plan text that must never become Current focus or formal question?";
const SENT_FORMAL_QUESTION =
  "Exact formal question already authorized and displayed to the user?";

console.log("D1-A no formal question sent — unsent plan / layer / open needs");
{
  const layers = [
    "problem_understanding",
    "desired_outcome",
    "report_details",
  ] as const;
  for (const layer of layers) {
    const session = phaseDSession({
      messages: [
        {
          role: "user",
          content: "latest user turn",
          timestamp: "2026-12-17T10:00:00.000Z",
          client_id: "u_latest",
        },
      ],
      adaptive_ask_plan: {
        plan_id: "plan_unsent",
        question_text: UNSENT_PLAN_QUESTION,
        direction_id: "DIRN_OUTCOME",
        dir_ids: ["DIR-DEF-OUTCOME"],
        need_ids: ["need:dc:DIR-DEF-OUTCOME"],
        missing_info: "Alpha domain marker for outcomes",
        expected_info: null,
        decision_value: null,
      } as never,
      understanding: phaseDBaseUnderstanding({
        current_intake_layer: layer,
        next_question_plan: {
          plan_id: "plan_next_unsent",
          question_text: "Next plan also unsent — ignore me",
          direction_id: "DIRN_OUTCOME",
          dir_ids: ["DIR-DEF-OUTCOME"],
          need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          missing_info: "Alpha domain marker for outcomes",
        } as never,
        last_sent_question: null,
      }),
    });
    const box = projectDecisionUnderstandingBox(session);
    const ui = projectAdaptiveQuestionForUi(session);
    assert.equal(box.formal_question_sent, null);
    assert.equal(box.current_question, null);
    assert.equal(box.current_focus_label, null);
    assert.equal(ui.formal_question_sent, null);
    assert.equal(ui.current_question, null);
    assert.equal(projectFormalQuestionSent(session), null);
    assert.ok(box.still_need.length > 0);
  }
}

console.log("D1-A/B stale last_sent_question and pre-turn formal ask do not qualify");
{
  const staleQ = "Stale last-sent question from an older turn?";
  const sessionNatural = phaseDSession({
    messages: [
      {
        role: "user",
        content: "older user",
        timestamp: "2026-12-17T09:00:00.000Z",
        client_id: "u_old",
      },
      {
        role: "assistant",
        content: staleQ,
        timestamp: "2026-12-17T09:01:00.000Z",
        client_id: "a_old_formal",
        meta: {
          di2_authorized_ask_displayed: true,
          conversation_provenance: provenanceForKind("assistant_formal_question"),
        },
      },
      {
        role: "user",
        content: "newer user turn",
        timestamp: "2026-12-17T10:00:00.000Z",
        client_id: "u_new",
      },
      {
        role: "assistant",
        content: "Natural acknowledgment only.",
        timestamp: "2026-12-17T10:01:00.000Z",
        client_id: "a_natural",
        meta: {
          di2_natural_reply_displayed: true,
          conversation_provenance: provenanceForKind("assistant_natural_response"),
        },
      },
    ],
    understanding: phaseDBaseUnderstanding({
      last_sent_question: {
        question_text: staleQ,
        plan_id: "plan_stale",
        direction_id: "DIRN_OUTCOME",
        dir_ids: ["DIR-DEF-OUTCOME"],
        ddr_ids: [],
        need_ids: ["need:dc:DIR-DEF-OUTCOME"],
        turn_id: "old_turn",
      },
      next_question_plan: {
        plan_id: "plan_stale",
        question_text: staleQ,
        direction_id: "DIRN_OUTCOME",
        dir_ids: ["DIR-DEF-OUTCOME"],
        need_ids: ["need:dc:DIR-DEF-OUTCOME"],
        missing_info: "Alpha domain marker for outcomes",
      } as never,
    }),
  });
  const box = projectDecisionUnderstandingBox(sessionNatural);
  assert.equal(box.formal_question_sent, null);
  assert.equal(box.current_question, null);
  assert.equal(box.current_focus_label, null);
}

console.log("D1-C natural-only / system-status / conflicting markers never project formal ask");
{
  const cases: Array<{
    name: string;
    meta: Record<string, unknown>;
  }> = [
    {
      name: "natural_only",
      meta: {
        di2_natural_reply_displayed: true,
        conversation_provenance: provenanceForKind("assistant_natural_response"),
      },
    },
    {
      name: "system_status",
      meta: {
        m1_fail_closed: true,
        conversation_provenance: provenanceForKind("system_status"),
      },
    },
    {
      name: "marker_without_formal_provenance",
      meta: {
        di2_authorized_ask_displayed: true,
        conversation_provenance: provenanceForKind("assistant_natural_response"),
      },
    },
    {
      name: "formal_provenance_without_marker",
      meta: {
        conversation_provenance: provenanceForKind("assistant_formal_question"),
      },
    },
  ];
  for (const c of cases) {
    const session = phaseDSession({
      messages: [
        {
          role: "user",
          content: "user",
          timestamp: "2026-12-17T10:00:00.000Z",
          client_id: `u_${c.name}`,
        },
        {
          role: "assistant",
          content: "assistant body",
          timestamp: "2026-12-17T10:01:00.000Z",
          client_id: `a_${c.name}`,
          meta: c.meta,
        },
      ],
      understanding: phaseDBaseUnderstanding({
        last_sent_question: {
          question_text: SENT_FORMAL_QUESTION,
          plan_id: "plan_sent",
          direction_id: "DIRN_OUTCOME",
          dir_ids: ["DIR-DEF-OUTCOME"],
          ddr_ids: [],
          need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          turn_id: "t1",
        },
      }),
    });
    const box = projectDecisionUnderstandingBox(session);
    assert.equal(box.formal_question_sent, null, c.name);
    assert.equal(box.current_focus_label, null, c.name);
  }
}

console.log("D1-D authorized formal question projects exact text + Need/DIR focus");
{
  const session = phaseDSession({
    messages: [
      {
        role: "user",
        content: "user",
        timestamp: "2026-12-17T10:00:00.000Z",
        client_id: "u_formal",
      },
      {
        role: "assistant",
        content: `${SENT_FORMAL_QUESTION}\n\nNatural note stays separate.`,
        timestamp: "2026-12-17T10:01:00.000Z",
        client_id: "a_formal",
        meta: {
          di2_authorized_ask_displayed: true,
          di2_authorized_ask_plan_id: "plan_sent_match",
          di2_natural_reply_displayed: true,
          conversation_provenance: provenanceForKind("assistant_formal_question"),
        },
      },
    ],
    adaptive_ask_plan: {
      plan_id: "plan_other_unrelated",
      question_text: UNSENT_PLAN_QUESTION,
      direction_id: "DIRN_CONSTRAINTS",
      dir_ids: ["DIR-OPT-CONSTRAINTS"],
      need_ids: ["need:dc:DIR-OPT-CONSTRAINTS"],
      missing_info: "Bravo domain marker for limits",
    } as never,
    understanding: phaseDBaseUnderstanding({
      last_sent_question: {
        question_text: SENT_FORMAL_QUESTION,
        plan_id: "plan_sent_match",
        direction_id: "DIRN_OUTCOME",
        dir_ids: ["DIR-DEF-OUTCOME"],
        ddr_ids: [],
        need_ids: ["need:dc:DIR-DEF-OUTCOME"],
        turn_id: "t_sent",
      },
      next_question_plan: {
        plan_id: "plan_sent_match",
        question_text: SENT_FORMAL_QUESTION,
        direction_id: "DIRN_OUTCOME",
        dir_ids: ["DIR-DEF-OUTCOME"],
        need_ids: ["need:dc:DIR-DEF-OUTCOME"],
        missing_info: "Alpha domain marker for outcomes",
      } as never,
    }),
  });
  const box = projectDecisionUnderstandingBox(session);
  assert.equal(box.formal_question_sent, SENT_FORMAL_QUESTION);
  assert.equal(box.current_question, SENT_FORMAL_QUESTION);
  assert.ok(box.current_focus_label);
  assert.match(box.current_focus_label ?? "", /Alpha domain marker for outcomes/i);
  assert.doesNotMatch(box.current_focus_label ?? "", /Bravo|Unsent plan/i);
  // Natural + authorized both true on the assistant meta — formal projection still works.
  assert.equal(
    session.messages[1]?.meta?.di2_natural_reply_displayed,
    true,
  );
}

console.log("D1-FU1 formal display must bind to last_sent_question record");
{
  const assertAllNull = (box: ReturnType<typeof projectDecisionUnderstandingBox>, label: string) => {
    assert.equal(box.formal_question_sent, null, label);
    assert.equal(box.current_question, null, label);
    assert.equal(box.current_focus_label, null, label);
  };

  // A. Formal marker + formal provenance + stale last_sent (different plan_id) → null
  {
    const session = phaseDSession({
      messages: [
        {
          role: "user",
          content: "user",
          timestamp: "2026-12-17T10:00:00.000Z",
          client_id: "u_fu1_a",
        },
        {
          role: "assistant",
          content: "Fresh formal display shell",
          timestamp: "2026-12-17T10:01:00.000Z",
          client_id: "a_fu1_a",
          meta: {
            di2_authorized_ask_displayed: true,
            di2_authorized_ask_plan_id: "plan_displayed_now",
            conversation_provenance: provenanceForKind("assistant_formal_question"),
          },
        },
      ],
      understanding: phaseDBaseUnderstanding({
        last_sent_question: {
          question_text: "Stale question that must not project",
          plan_id: "plan_stale_other",
          direction_id: "DIRN_OUTCOME",
          dir_ids: ["DIR-DEF-OUTCOME"],
          ddr_ids: [],
          need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          turn_id: "old_turn",
        },
      }),
    });
    assertAllNull(projectDecisionUnderstandingBox(session), "A stale plan_id");
  }

  // B. Matching message plan_id + sent record plan_id → exact stored question
  {
    const exact = "Bound exact formal question text — preserve bytes!";
    const session = phaseDSession({
      messages: [
        {
          role: "user",
          content: "user",
          timestamp: "2026-12-17T10:00:00.000Z",
          client_id: "u_fu1_b",
        },
        {
          role: "assistant",
          content: exact,
          timestamp: "2026-12-17T10:01:00.000Z",
          client_id: "a_fu1_b",
          meta: {
            di2_authorized_ask_displayed: true,
            di2_authorized_ask_plan_id: "plan_bound",
            conversation_provenance: provenanceForKind("assistant_formal_question"),
          },
        },
      ],
      understanding: phaseDBaseUnderstanding({
        last_sent_question: {
          question_text: exact,
          plan_id: "plan_bound",
          direction_id: "DIRN_OUTCOME",
          dir_ids: ["DIR-DEF-OUTCOME"],
          ddr_ids: [],
          need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          turn_id: "u_fu1_b",
        },
        next_question_plan: {
          plan_id: "plan_bound",
          question_text: exact,
          direction_id: "DIRN_OUTCOME",
          dir_ids: ["DIR-DEF-OUTCOME"],
          need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          missing_info: "Alpha domain marker for outcomes",
        } as never,
      }),
    });
    const box = projectDecisionUnderstandingBox(session);
    assert.equal(box.formal_question_sent, exact);
    assert.equal(box.current_question, exact);
    assert.match(box.current_focus_label ?? "", /Alpha domain marker for outcomes/i);
  }

  // C. Formal marker + missing last_sent → null
  {
    const session = phaseDSession({
      messages: [
        {
          role: "user",
          content: "user",
          timestamp: "2026-12-17T10:00:00.000Z",
          client_id: "u_fu1_c",
        },
        {
          role: "assistant",
          content: "displayed",
          timestamp: "2026-12-17T10:01:00.000Z",
          client_id: "a_fu1_c",
          meta: {
            di2_authorized_ask_displayed: true,
            di2_authorized_ask_plan_id: "plan_orphan",
            conversation_provenance: provenanceForKind("assistant_formal_question"),
          },
        },
      ],
      understanding: phaseDBaseUnderstanding({ last_sent_question: null }),
    });
    assertAllNull(projectDecisionUnderstandingBox(session), "C missing last_sent");
  }

  // D. Formal marker + empty/invalid sent record → null
  {
    const session = phaseDSession({
      messages: [
        {
          role: "user",
          content: "user",
          timestamp: "2026-12-17T10:00:00.000Z",
          client_id: "u_fu1_d",
        },
        {
          role: "assistant",
          content: "displayed",
          timestamp: "2026-12-17T10:01:00.000Z",
          client_id: "a_fu1_d",
          meta: {
            di2_authorized_ask_displayed: true,
            di2_authorized_ask_plan_id: "plan_x",
            conversation_provenance: provenanceForKind("assistant_formal_question"),
          },
        },
      ],
      understanding: phaseDBaseUnderstanding({
        last_sent_question: {
          question_text: "",
          plan_id: "plan_x",
          direction_id: "DIRN_OUTCOME",
          dir_ids: ["DIR-DEF-OUTCOME"],
          ddr_ids: [],
          need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          turn_id: "u_fu1_d",
        },
      }),
    });
    assertAllNull(projectDecisionUnderstandingBox(session), "D empty question_text");

    const sessionEmptyPlan = phaseDSession({
      messages: [
        {
          role: "user",
          content: "user",
          timestamp: "2026-12-17T10:00:00.000Z",
          client_id: "u_fu1_d2",
        },
        {
          role: "assistant",
          content: "displayed",
          timestamp: "2026-12-17T10:01:00.000Z",
          client_id: "a_fu1_d2",
          meta: {
            di2_authorized_ask_displayed: true,
            di2_authorized_ask_plan_id: "plan_y",
            conversation_provenance: provenanceForKind("assistant_formal_question"),
          },
        },
      ],
      understanding: phaseDBaseUnderstanding({
        last_sent_question: {
          question_text: "has text",
          plan_id: "",
          direction_id: "DIRN_OUTCOME",
          dir_ids: ["DIR-DEF-OUTCOME"],
          ddr_ids: [],
          need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          turn_id: "u_fu1_d2",
        },
      }),
    });
    assertAllNull(
      projectDecisionUnderstandingBox(sessionEmptyPlan),
      "D empty plan_id",
    );
  }

  // E. Natural-only / system-status / conflicts remain null (even with matching last_sent)
  {
    const lastSent = {
      question_text: SENT_FORMAL_QUESTION,
      plan_id: "plan_e",
      direction_id: "DIRN_OUTCOME",
      dir_ids: ["DIR-DEF-OUTCOME"],
      ddr_ids: [],
      need_ids: ["need:dc:DIR-DEF-OUTCOME"],
      turn_id: "u_fu1_e",
    };
    const cases: Array<{ name: string; meta: Record<string, unknown> }> = [
      {
        name: "natural_only",
        meta: {
          di2_natural_reply_displayed: true,
          conversation_provenance: provenanceForKind("assistant_natural_response"),
        },
      },
      {
        name: "system_status",
        meta: {
          m1_fail_closed: true,
          conversation_provenance: provenanceForKind("system_status"),
        },
      },
      {
        name: "marker_natural_provenance",
        meta: {
          di2_authorized_ask_displayed: true,
          di2_authorized_ask_plan_id: "plan_e",
          conversation_provenance: provenanceForKind("assistant_natural_response"),
        },
      },
      {
        name: "formal_provenance_no_marker",
        meta: {
          di2_authorized_ask_plan_id: "plan_e",
          conversation_provenance: provenanceForKind("assistant_formal_question"),
        },
      },
    ];
    for (const c of cases) {
      const session = phaseDSession({
        messages: [
          {
            role: "user",
            content: "user",
            timestamp: "2026-12-17T10:00:00.000Z",
            client_id: "u_fu1_e",
          },
          {
            role: "assistant",
            content: "body",
            timestamp: "2026-12-17T10:01:00.000Z",
            client_id: `a_fu1_e_${c.name}`,
            meta: c.meta,
          },
        ],
        understanding: phaseDBaseUnderstanding({ last_sent_question: lastSent }),
      });
      assertAllNull(projectDecisionUnderstandingBox(session), `E ${c.name}`);
    }
  }

  // F. Same-plan idempotent re-present: project only when plan association proven
  {
    const exact = "Idempotent same-plan re-present exact text";
    // Proven: display plan_id matches last_sent (turn_id may be from an older send)
    const sessionOk = phaseDSession({
      messages: [
        {
          role: "user",
          content: "newer user",
          timestamp: "2026-12-17T11:00:00.000Z",
          client_id: "u_fu1_f_new",
        },
        {
          role: "assistant",
          content: exact,
          timestamp: "2026-12-17T11:01:00.000Z",
          client_id: "a_fu1_f",
          meta: {
            di2_authorized_ask_displayed: true,
            di2_authorized_ask_plan_id: "plan_idem",
            conversation_provenance: provenanceForKind("assistant_formal_question"),
          },
        },
      ],
      understanding: phaseDBaseUnderstanding({
        last_sent_question: {
          question_text: exact,
          plan_id: "plan_idem",
          direction_id: "DIRN_OUTCOME",
          dir_ids: ["DIR-DEF-OUTCOME"],
          ddr_ids: [],
          need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          turn_id: "u_fu1_f_old",
        },
        next_question_plan: {
          plan_id: "plan_idem",
          question_text: exact,
          direction_id: "DIRN_OUTCOME",
          dir_ids: ["DIR-DEF-OUTCOME"],
          need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          missing_info: "Alpha domain marker for outcomes",
        } as never,
      }),
    });
    const boxOk = projectDecisionUnderstandingBox(sessionOk);
    assert.equal(boxOk.formal_question_sent, exact);
    assert.match(boxOk.current_focus_label ?? "", /Alpha/);

    // Unproven: formal marker without plan_id meta and turn_id ≠ user client_id
    const sessionFail = phaseDSession({
      messages: [
        {
          role: "user",
          content: "newer user",
          timestamp: "2026-12-17T11:00:00.000Z",
          client_id: "u_fu1_f_new2",
        },
        {
          role: "assistant",
          content: exact,
          timestamp: "2026-12-17T11:01:00.000Z",
          client_id: "a_fu1_f2",
          meta: {
            di2_authorized_ask_displayed: true,
            m1_authorized_question: true,
            conversation_provenance: provenanceForKind("assistant_formal_question"),
          },
        },
      ],
      understanding: phaseDBaseUnderstanding({
        last_sent_question: {
          question_text: exact,
          plan_id: "plan_idem",
          direction_id: "DIRN_OUTCOME",
          dir_ids: ["DIR-DEF-OUTCOME"],
          ddr_ids: [],
          need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          turn_id: "u_fu1_f_old",
        },
      }),
    });
    assertAllNull(
      projectDecisionUnderstandingBox(sessionFail),
      "F unproven idempotent without plan meta",
    );
  }

  // G. Legacy m1_authorized_question only when turn_id === latest user client_id
  {
    const exact = "Legacy m1 formal question exact";
    const sessionOk = phaseDSession({
      messages: [
        {
          role: "user",
          content: "user",
          timestamp: "2026-12-17T10:00:00.000Z",
          client_id: "u_fu1_g",
        },
        {
          role: "assistant",
          content: exact,
          timestamp: "2026-12-17T10:01:00.000Z",
          client_id: "a_fu1_g",
          meta: {
            m1_authorized_question: true,
            conversation_provenance: provenanceForKind("assistant_formal_question"),
          },
        },
      ],
      understanding: phaseDBaseUnderstanding({
        last_sent_question: {
          question_text: exact,
          plan_id: "plan_legacy",
          direction_id: "DIRN_OUTCOME",
          dir_ids: ["DIR-DEF-OUTCOME"],
          ddr_ids: [],
          need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          turn_id: "u_fu1_g",
        },
        next_question_plan: {
          plan_id: "plan_legacy",
          question_text: exact,
          direction_id: "DIRN_OUTCOME",
          dir_ids: ["DIR-DEF-OUTCOME"],
          need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          missing_info: "Alpha domain marker for outcomes",
        } as never,
      }),
    });
    const boxOk = projectDecisionUnderstandingBox(sessionOk);
    assert.equal(boxOk.formal_question_sent, exact);
    assert.match(boxOk.current_focus_label ?? "", /Alpha/);

    const sessionFail = phaseDSession({
      messages: [
        {
          role: "user",
          content: "user",
          timestamp: "2026-12-17T10:00:00.000Z",
          client_id: "u_fu1_g_new",
        },
        {
          role: "assistant",
          content: exact,
          timestamp: "2026-12-17T10:01:00.000Z",
          client_id: "a_fu1_g2",
          meta: {
            m1_authorized_question: true,
            conversation_provenance: provenanceForKind("assistant_formal_question"),
          },
        },
      ],
      understanding: phaseDBaseUnderstanding({
        last_sent_question: {
          question_text: exact,
          plan_id: "plan_legacy",
          direction_id: "DIRN_OUTCOME",
          dir_ids: ["DIR-DEF-OUTCOME"],
          ddr_ids: [],
          need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          turn_id: "u_fu1_g_old",
        },
      }),
    });
    assertAllNull(
      projectDecisionUnderstandingBox(sessionFail),
      "G legacy turn_id mismatch",
    );
  }

  // H. Focus only from matching sent plan / Need-DIR — unrelated plan must not leak
  {
    const exact = "Focus binding formal question";
    const session = phaseDSession({
      messages: [
        {
          role: "user",
          content: "user",
          timestamp: "2026-12-17T10:00:00.000Z",
          client_id: "u_fu1_h",
        },
        {
          role: "assistant",
          content: exact,
          timestamp: "2026-12-17T10:01:00.000Z",
          client_id: "a_fu1_h",
          meta: {
            di2_authorized_ask_displayed: true,
            di2_authorized_ask_plan_id: "plan_focus",
            conversation_provenance: provenanceForKind("assistant_formal_question"),
          },
        },
      ],
      adaptive_ask_plan: {
        plan_id: "plan_unrelated_live",
        question_text: UNSENT_PLAN_QUESTION,
        direction_id: "DIRN_CONSTRAINTS",
        dir_ids: ["DIR-OPT-CONSTRAINTS"],
        need_ids: ["need:dc:DIR-OPT-CONSTRAINTS"],
        missing_info: "Bravo domain marker for limits",
      } as never,
      understanding: phaseDBaseUnderstanding({
        last_sent_question: {
          question_text: exact,
          plan_id: "plan_focus",
          direction_id: "DIRN_OUTCOME",
          dir_ids: ["DIR-DEF-OUTCOME"],
          ddr_ids: [],
          need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          turn_id: "u_fu1_h",
        },
        next_question_plan: {
          plan_id: "plan_focus",
          question_text: exact,
          direction_id: "DIRN_OUTCOME",
          dir_ids: ["DIR-DEF-OUTCOME"],
          need_ids: ["need:dc:DIR-DEF-OUTCOME"],
          missing_info: "Alpha domain marker for outcomes",
        } as never,
      }),
    });
    const box = projectDecisionUnderstandingBox(session);
    assert.equal(box.formal_question_sent, exact);
    assert.match(box.current_focus_label ?? "", /Alpha domain marker for outcomes/i);
    assert.doesNotMatch(box.current_focus_label ?? "", /Bravo|Unsent|约束/i);
  }
}

console.log("D1-E SSOT collection_cluster grouping independent of label language");
{
  // Empty DC dirs so projected labels come from missing_content (no cue-word leakage).
  const session = {
    ...phaseDSession({
      locked_output_locale: "en",
      messages: [],
      understanding: phaseDBaseUnderstanding({
        need_to_understand: {
          items: [
            {
              kind: "dir_based",
              dir_id: "DIR-DEF-OUTCOME",
              need_id: "need:dc:DIR-DEF-OUTCOME",
              ddr_ids: [],
              direction_id: "D1",
              priority: "P0",
              why: "x",
              missing_content: "Alpha domain marker without cue words",
              may_affect_p5_ranking: true,
              gap_type: "unknown",
              must_continue: true,
            },
            {
              kind: "dir_based",
              dir_id: "DIR-OPT-CONSTRAINTS",
              need_id: "need:dc:DIR-OPT-CONSTRAINTS",
              ddr_ids: [],
              direction_id: "D2",
              priority: "P0",
              why: "x",
              missing_content: "Bravo domain marker without cue words",
              may_affect_p5_ranking: true,
              gap_type: "unknown",
              must_continue: true,
            },
            {
              kind: "dir_based",
              dir_id: "DIR-DEF-UNACCEPTABLE",
              need_id: "need:dc:DIR-DEF-UNACCEPTABLE",
              ddr_ids: [],
              direction_id: "D3",
              priority: "P1",
              why: "x",
              missing_content: "Delta domain marker without cue words",
              may_affect_p5_ranking: true,
              gap_type: "unknown",
              must_continue: true,
            },
            {
              kind: "dir_based",
              dir_id: "DIR-STATUS-QUO",
              need_id: "need:dc:DIR-STATUS-QUO",
              ddr_ids: [],
              direction_id: "D4",
              priority: "P1",
              why: "x",
              missing_content: "Echo domain marker without cue words",
              may_affect_p5_ranking: true,
              gap_type: "unknown",
              must_continue: true,
            },
            {
              kind: "dir_based",
              dir_id: "DIR-OPT-ON-TABLE",
              need_id: "need:dc:DIR-OPT-ON-TABLE",
              ddr_ids: [],
              direction_id: "D5",
              priority: "P1",
              why: "x",
              missing_content: "Foxtrot domain marker without cue words",
              may_affect_p5_ranking: true,
              gap_type: "unknown",
              must_continue: true,
            },
            {
              kind: "dir_based",
              dir_id: "DIR-STAKEHOLDERS",
              need_id: "need:dc:DIR-STAKEHOLDERS",
              ddr_ids: [],
              direction_id: "D6",
              priority: "P2",
              why: "x",
              missing_content: "Golf domain marker without cue words",
              may_affect_p5_ranking: false,
              gap_type: "unknown",
              must_continue: false,
            },
            // DIR-only lookup (no need_id) — resolve via SSOT dir ownership.
            {
              kind: "dir_based",
              dir_id: "DIR-JOB-OFFER",
              ddr_ids: [],
              direction_id: "D7",
              priority: "P2",
              why: "x",
              missing_content: "India domain marker via exact association id",
              may_affect_p5_ranking: false,
              gap_type: "unknown",
              must_continue: false,
            },
            {
              kind: "dir_based",
              dir_id: "DIR-NOT-IN-SSOT-XYZ",
              ddr_ids: [],
              direction_id: "D8",
              priority: "P2",
              why: "x",
              missing_content: "Hotel unknown inventory row",
              may_affect_p5_ranking: false,
              gap_type: "unknown",
              must_continue: false,
            },
          ],
        },
      }),
    }),
    decision_context: {
      ...phaseDSession({ messages: [] }).decision_context,
      dirs: [],
    },
  } as POJUSessionState;
  const ui = projectAdaptiveQuestionForUi(session);
  const byLabel = new Map(ui.need_details.map((d) => [d.label, d]));
  assert.equal(
    byLabel.get("Alpha domain marker without cue words")?.collection_cluster,
    "desired_outcome",
  );
  assert.equal(
    byLabel.get("Bravo domain marker without cue words")?.collection_cluster,
    "constraints_and_resources",
  );
  assert.equal(
    byLabel.get("Delta domain marker without cue words")?.collection_cluster,
    "risk_and_exit",
  );
  assert.equal(
    byLabel.get("Echo domain marker without cue words")?.collection_cluster,
    "problem_and_current_state",
  );
  assert.equal(
    byLabel.get("Foxtrot domain marker without cue words")?.collection_cluster,
    "options_and_tradeoffs",
  );
  assert.equal(
    byLabel.get("Golf domain marker without cue words")?.collection_cluster,
    "topic_specific",
  );
  assert.equal(
    byLabel.get("India domain marker via exact association id")?.need_id,
    null,
  );
  assert.equal(
    byLabel.get("India domain marker via exact association id")?.collection_cluster,
    "topic_specific",
  );
  assert.equal(
    byLabel.get("Hotel unknown inventory row")?.collection_cluster,
    null,
  );

  const box = projectDecisionUnderstandingBox(session);
  const want = box.still_need_groups.find((g) => g.id === "want");
  const bear = box.still_need_groups.find((g) => g.id === "bear");
  const face = box.still_need_groups.find((g) => g.id === "face");
  assert.ok(want?.items.some((i) => /Alpha/.test(i)));
  assert.ok(bear?.items.some((i) => /Bravo/.test(i)));
  assert.ok(bear?.items.some((i) => /Delta/.test(i)));
  assert.ok(face?.items.some((i) => /Echo/.test(i)));
  assert.ok(face?.items.some((i) => /Foxtrot/.test(i)));
  assert.ok(face?.items.some((i) => /Golf/.test(i)));
  assert.ok(face?.items.some((i) => /India/.test(i)));
  assert.ok(face?.items.some((i) => /Hotel/.test(i)));
  // Labels deliberately avoid goal/outcome/risk/constraint/want/bear cue words.
  for (const item of box.still_need) {
    assert.doesNotMatch(item, /\b(goal|outcome|risk|constraint|want|bear)\b/i);
  }
}

console.log("ALL continuous understanding upgrade checks passed");
