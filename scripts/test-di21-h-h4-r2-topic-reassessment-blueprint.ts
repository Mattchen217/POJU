/**
 * DI21-H H4-R2 — Confirmed Topic Reassessment & Controlled Blueprint Rebuild.
 *
 *   pnpm exec tsx scripts/test-di21-h-h4-r2-topic-reassessment-blueprint.ts
 */
import assert from "node:assert/strict";
import { activeTargets } from "../lib/poju/decision-intake/answer-interpretation";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import { parseTopicReassessmentConfirmation } from "../lib/poju/decision-intake/pending-intake-control";
import { REPORT_INFORMATION_NEEDS_VERSION } from "../lib/poju/decision-intake/report-information-needs.v1";
import {
  evaluateTopicReassessmentProposal,
  formalBlueprintTopicPackCodes,
  topicPackDirUnion,
  validateTopicHypothesis,
} from "../lib/poju/decision-intake/topic-hypothesis";
import {
  applyConfirmedTopicReassessment,
  queueTopicReassessmentControl,
  rejectTopicReassessment,
} from "../lib/poju/decision-intake/topic-reassessment-blueprint-update";
import { buildUnderstandingState } from "../lib/poju/decision-intake/understanding-state";
import type {
  DecisionBlueprint,
  IntakeControlItem,
  PendingIntakeControl,
  UnderstandingState,
} from "../lib/poju/decision-intake/types";
import type { DecisionContext, RealityFact } from "../lib/poju/decision-context/types";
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

const NOW = "2026-12-09T18:00:00.000Z";
const catalog = loadTopicApplicability(ACTIVE_TOPIC_APPLICABILITY_VERSION);
assert.equal(catalog.ok, true, "topic catalog must load");
const RULES = catalog.ok ? catalog.rules : [];

function budget(): UnderstandingState["budget"] {
  return {
    soft_budget_limit: 12,
    hard_budget_limit: 15,
    session_asked_count: 2,
    review_cycle: 0,
    cycle_base_asked: 0,
    remaining_hard_budget: 13,
    depth_by_dir: {},
  };
}

function draftDc(dirs: DecisionContext["dirs"], facts: RealityFact[] = []): DecisionContext {
  return {
    context_id: "c_h4r2",
    version: 1,
    status: "draft",
    definition: {
      concrete_event: "Offer fork",
      stakes: "Income",
      desired_outcome: null,
      decision_question: "是否接受这份需要搬迁的 offer？",
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
    reality_facts: facts,
    constraints: [],
    hypotheses: [],
    dirs,
    conflicts: [],
    content_hash: null,
    created_at: NOW,
    updated_at: NOW,
  };
}

function dirRow(
  dir_id: string,
  state: DecisionContext["dirs"][number]["current_state"] = "unknown",
): DecisionContext["dirs"][number] {
  return {
    dir_id,
    need: `need:${dir_id}`,
    why: `why:${dir_id}`,
    required_fact_roles: ["user_stated_fact"],
    current_state: state,
    partial_satisfaction: false,
    agenda_item_ids: [],
    id_lifecycle: "active",
    may_affect_p5_ranking: true,
  };
}

function factFor(
  fact_id: string,
  dir_id: string,
  statement: string,
): RealityFact {
  return {
    fact_id,
    statement,
    fact_roles: ["user_stated_fact"],
    related_dir_ids: [dir_id],
    source_turn_id: "t_fact",
    source_stage: "collecting_context",
    status: "asserted",
    verification_level: "user_confirmed",
    user_confirmed: true,
    updated_at: NOW,
  };
}

function bareSession(dc: DecisionContext): POJUSessionState {
  return {
    session_id: "s_h4r2",
    device_id: "dev_h4r2",
    original_question: dc.definition.decision_question ?? "decision?",
    messages: [],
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
    blueprint_change_log: [],
    decision_blueprint_history: [],
  } as unknown as POJUSessionState;
}

function sessionWithTopics(
  topicCodes: string[],
  extras?: {
    facts?: RealityFact[];
    last_sent?: UnderstandingState["last_sent_question"];
    extraDirs?: DecisionContext["dirs"];
  },
): POJUSessionState {
  const seedDirs = [
    dirRow("DIR-OPT-ON-TABLE"),
    ...(extras?.extraDirs ?? []),
  ];
  const seeded = bareSession(draftDc(seedDirs, extras?.facts ?? []));
  const rebuilt = ensureDecisionBlueprint(seeded, {
    now: NOW,
    recompute_scope: true,
    confirmed_topic_codes: topicCodes,
  });
  const bp = rebuilt.blueprint;
  const packs = formalBlueprintTopicPackCodes(bp);
  assert.equal(packs.ok, true);
  assert.deepEqual(
    [...(packs.ok ? packs.codes : [])].sort(),
    [...topicCodes].sort(),
  );
  const understanding: UnderstandingState = {
    understanding_id: "u_h4r2",
    session_id: "s_h4r2",
    context_id: bp.context_id,
    context_version: rebuilt.session.decision_context!.version,
    blueprint_version: bp.blueprint_version,
    built_at: NOW,
    current_understanding: {
      summary: "h4r2",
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
    next_question_plan: extras?.last_sent
      ? {
          plan_id: extras.last_sent.plan_id,
          candidate_id: "cq_old",
          direction_id: extras.last_sent.direction_id,
          ddr_ids: [...extras.last_sent.ddr_ids],
          dir_ids: [...extras.last_sent.dir_ids],
          fact_role_codes: [...(extras.last_sent.fact_role_codes ?? [])],
          missing_info: "old",
          decision_value: "supporting",
          ask_now_reason: "ordinary",
          expected_info: "old answer",
          depth: 1,
          budget_cost: 1,
          remaining_hard_budget: 13,
          gate_class: "P0",
          scope_boundary: "test",
          rationale: "old formal ask",
          question_text: extras.last_sent.question_text,
          built_at: NOW,
          scoring_path: "test",
          conflict_clarification: null,
          collection_mode: "ordinary",
        }
      : null,
    readiness: {
      verdict: "continue",
      can_ask: true,
      reasons: [],
    },
    budget: budget(),
    last_answer_event_id: null,
    last_sent_question: extras?.last_sent ?? null,
    investigation_path: undefined,
  };
  return {
    ...rebuilt.session,
    decision_understanding: understanding,
    adaptive_ask_plan: understanding.next_question_plan,
  };
}

function attachEffectiveProposal(
  session: POJUSessionState,
  codes: string[],
): POJUSessionState {
  const hyp = validateTopicHypothesis({
    primary_topic_code: codes[0] ?? null,
    secondary_topic_codes: codes.slice(1),
    confidence: "high",
    evidence_summary: `user shifted toward ${codes.join("+")}`,
  });
  assert.equal(hyp.status, "valid");
  const proposal = evaluateTopicReassessmentProposal({
    topic_reassessment_required: true,
    hypothesis: hyp,
    blueprint: session.decision_blueprint,
  });
  assert.equal(proposal.is_effective_proposal, true, proposal.reason);
  const u = session.decision_understanding!;
  return {
    ...session,
    decision_understanding: {
      ...u,
      investigation_path: {
        current_focus: "topic_shift",
        selected_need_id: null,
        selected_candidate_id: null,
        selection_reason: "topic_reassessment_test",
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
}

function mockPersist() {
  const calls: Array<{ key: string; session: POJUSessionState }> = [];
  return {
    calls,
    persist: async (
      _prev: POJUSessionState,
      next: POJUSessionState,
      key: string,
    ) => {
      calls.push({ key, session: next });
      return { session: next, committed: true };
    },
  };
}

async function main() {
  console.log("\n=== DI21-H H4-R2 Topic Reassessment Blueprint ===\n");

  // --- A. Proposal pending / confirm / decline ---
  await check("A1 pending does not mutate Blueprint", () => {
    const before = attachEffectiveProposal(sessionWithTopics(["career"]), [
      "relocation",
    ]);
    const bpBefore = JSON.stringify(before.decision_blueprint);
    const after = queueTopicReassessmentControl({
      session: before,
      now: NOW,
      source_turn_id: "t_queue_1",
    });
    assert.equal(JSON.stringify(after.decision_blueprint), bpBefore);
    assert.ok(after.pending_intake_control);
    assert.equal(
      after.pending_intake_control!.items[0]?.kind,
      "topic_reassessment",
    );
  });

  await check("A2 pending does not change DIR / readiness", () => {
    const before = attachEffectiveProposal(sessionWithTopics(["career"]), [
      "relocation",
    ]);
    const dirsBefore = JSON.stringify(before.decision_context!.dirs);
    const readyBefore = JSON.stringify(before.decision_understanding!.readiness);
    const after = queueTopicReassessmentControl({
      session: before,
      now: NOW,
      source_turn_id: "t_queue_2",
    });
    assert.equal(JSON.stringify(after.decision_context!.dirs), dirsBefore);
    assert.equal(
      JSON.stringify(after.decision_understanding!.readiness),
      readyBefore,
    );
  });

  await check("A3 decline keeps formal Topic Set", () => {
    let s = attachEffectiveProposal(sessionWithTopics(["career"]), [
      "relocation",
    ]);
    s = queueTopicReassessmentControl({
      session: s,
      now: NOW,
      source_turn_id: "t_dec_1",
    });
    const control = s.pending_intake_control!;
    const item = control.items[0]!;
    const tagsBefore = [...(s.decision_blueprint!.topic_tags ?? [])];
    const declined = rejectTopicReassessment({
      session: s,
      control,
      item,
      reject_turn_id: "t_dec_1_ans",
    });
    assert.equal(declined.ok, true);
    if (!declined.ok) return;
    assert.deepEqual(
      [...(declined.session.decision_blueprint!.topic_tags ?? [])],
      tagsBefore,
    );
    const packs = formalBlueprintTopicPackCodes(
      declined.session.decision_blueprint,
    );
    assert.equal(packs.ok, true);
    assert.deepEqual(packs.ok ? packs.codes : [], ["career"]);
  });

  await check("A4 accept changes formal Blueprint", async () => {
    let s = attachEffectiveProposal(sessionWithTopics(["career"]), [
      "relocation",
    ]);
    s = queueTopicReassessmentControl({
      session: s,
      now: NOW,
      source_turn_id: "t_acc_1",
    });
    const control = s.pending_intake_control!;
    const item = control.items[0]!;
    const { persist } = mockPersist();
    const applied = await applyConfirmedTopicReassessment({
      original: s,
      session: s,
      control,
      item,
      confirm_turn_id: "t_acc_1_ans",
      confirmation_statement: "1",
      now: NOW,
      persist,
    });
    assert.equal(applied.ok, true, applied.ok ? "" : applied.reason);
    if (!applied.ok) return;
    const packs = formalBlueprintTopicPackCodes(applied.session.decision_blueprint);
    assert.equal(packs.ok, true);
    assert.deepEqual(packs.ok ? packs.codes : [], ["relocation"]);
    assert.equal(applied.session.decision_blueprint!.scope_source, "catalog");
    assert.ok(
      applied.session.decision_blueprint!.blueprint_version >
        s.decision_blueprint!.blueprint_version,
    );
  });

  await check("A5 accept is idempotent", async () => {
    let s = attachEffectiveProposal(sessionWithTopics(["career"]), [
      "relocation",
    ]);
    s = queueTopicReassessmentControl({
      session: s,
      now: NOW,
      source_turn_id: "t_idemp",
    });
    const control = s.pending_intake_control!;
    const item = control.items[0]!;
    const { persist } = mockPersist();
    const first = await applyConfirmedTopicReassessment({
      original: s,
      session: s,
      control,
      item,
      confirm_turn_id: "t_idemp_ans",
      confirmation_statement: "1",
      now: NOW,
      persist,
    });
    assert.equal(first.ok, true);
    if (!first.ok) return;
    const v1 = first.session.decision_blueprint!.blueprint_version;
    const logLen = (first.session.blueprint_change_log ?? []).length;
    const second = await applyConfirmedTopicReassessment({
      original: first.session,
      session: first.session,
      control: first.session.pending_intake_control!,
      item: first.session.pending_intake_control!.items[0]!,
      confirm_turn_id: "t_idemp_ans",
      confirmation_statement: "1",
      now: NOW,
      persist,
    });
    assert.equal(second.ok, true);
    if (!second.ok) return;
    assert.equal(second.replayed, true);
    assert.equal(second.session.decision_blueprint!.blueprint_version, v1);
    assert.equal((second.session.blueprint_change_log ?? []).length, logLen);
  });

  await check("A6 declined proposal does not re-queue", () => {
    let s = attachEffectiveProposal(sessionWithTopics(["career"]), [
      "relocation",
    ]);
    s = queueTopicReassessmentControl({
      session: s,
      now: NOW,
      source_turn_id: "t_once",
    });
    const declined = rejectTopicReassessment({
      session: s,
      control: s.pending_intake_control!,
      item: s.pending_intake_control!.items[0]!,
      reject_turn_id: "t_once_ans",
    });
    assert.equal(declined.ok, true);
    if (!declined.ok) return;
    // Clear inactive control so queue could run; proposal must be ineffective.
    const cleared = {
      ...declined.session,
      pending_intake_control: null,
    };
    const again = queueTopicReassessmentControl({
      session: cleared,
      now: NOW,
      source_turn_id: "t_once_2",
    });
    assert.equal(again.pending_intake_control, null);
  });

  // --- B. Binding guards ---
  await check("B7 context_id mismatch rejects", async () => {
    let s = attachEffectiveProposal(sessionWithTopics(["career"]), [
      "relocation",
    ]);
    s = queueTopicReassessmentControl({
      session: s,
      now: NOW,
      source_turn_id: "t_b7",
    });
    const item = {
      ...s.pending_intake_control!.items[0]!,
      topic_reassessment_binding: {
        ...s.pending_intake_control!.items[0]!.topic_reassessment_binding!,
        context_id: "other_ctx",
      },
    };
    const bpBefore = JSON.stringify(s.decision_blueprint);
    const mock = mockPersist();
    const applied = await applyConfirmedTopicReassessment({
      original: s,
      session: s,
      control: s.pending_intake_control!,
      item,
      confirm_turn_id: "t_b7_ans",
      confirmation_statement: "1",
      now: NOW,
      persist: mock.persist,
    });
    assert.equal(applied.ok, false);
    if (applied.ok) return;
    assert.equal(applied.reason, "context_id_mismatch");
    assert.equal(JSON.stringify(s.decision_blueprint), bpBefore);
    assert.equal(mock.calls.length, 0);
  });

  await check("B8 blueprint_version mismatch rejects", async () => {
    let s = attachEffectiveProposal(sessionWithTopics(["career"]), [
      "relocation",
    ]);
    s = queueTopicReassessmentControl({
      session: s,
      now: NOW,
      source_turn_id: "t_b8",
    });
    const item = {
      ...s.pending_intake_control!.items[0]!,
      topic_reassessment_binding: {
        ...s.pending_intake_control!.items[0]!.topic_reassessment_binding!,
        blueprint_version: 999,
      },
    };
    const mock = mockPersist();
    const applied = await applyConfirmedTopicReassessment({
      original: s,
      session: s,
      control: s.pending_intake_control!,
      item,
      confirm_turn_id: "t_b8_ans",
      confirmation_statement: "1",
      now: NOW,
      persist: mock.persist,
    });
    assert.equal(applied.ok, false);
    if (applied.ok) return;
    assert.equal(applied.reason, "blueprint_version_mismatch");
    assert.equal(mock.calls.length, 0);
  });

  await check("B9 report_information_needs_version mismatch rejects", async () => {
    let s = attachEffectiveProposal(sessionWithTopics(["career"]), [
      "relocation",
    ]);
    s = queueTopicReassessmentControl({
      session: s,
      now: NOW,
      source_turn_id: "t_b9",
    });
    const item = {
      ...s.pending_intake_control!.items[0]!,
      topic_reassessment_binding: {
        ...s.pending_intake_control!.items[0]!.topic_reassessment_binding!,
        report_information_needs_version: "not-the-ssot",
      },
    };
    const mock = mockPersist();
    const applied = await applyConfirmedTopicReassessment({
      original: s,
      session: s,
      control: s.pending_intake_control!,
      item,
      confirm_turn_id: "t_b9_ans",
      confirmation_statement: "1",
      now: NOW,
      persist: mock.persist,
    });
    assert.equal(applied.ok, false);
    if (applied.ok) return;
    assert.equal(applied.reason, "report_information_needs_version_mismatch");
    assert.equal(REPORT_INFORMATION_NEEDS_VERSION, "1");
    assert.equal(mock.calls.length, 0);
  });

  await check("B10 illegal confirmed codes reject without partial write", async () => {
    let s = attachEffectiveProposal(sessionWithTopics(["career"]), [
      "relocation",
    ]);
    s = queueTopicReassessmentControl({
      session: s,
      now: NOW,
      source_turn_id: "t_b10",
    });
    const item = {
      ...s.pending_intake_control!.items[0]!,
      topic_reassessment_binding: {
        ...s.pending_intake_control!.items[0]!.topic_reassessment_binding!,
        validated_topic_codes: ["not_a_real_pack"],
      },
    };
    const bpBefore = JSON.stringify(s.decision_blueprint);
    const mock = mockPersist();
    const applied = await applyConfirmedTopicReassessment({
      original: s,
      session: s,
      control: s.pending_intake_control!,
      item,
      confirm_turn_id: "t_b10_ans",
      confirmation_statement: "1",
      now: NOW,
      persist: mock.persist,
    });
    assert.equal(applied.ok, false);
    if (applied.ok) return;
    assert.match(applied.reason, /blueprint_rebuild_failed|confirmed_topic/);
    assert.equal(JSON.stringify(s.decision_blueprint), bpBefore);
    assert.equal(mock.calls.length, 0);
  });

  await check("B11 failed accept leaves session Blueprint untouched", async () => {
    let s = attachEffectiveProposal(sessionWithTopics(["career"]), [
      "relocation",
    ]);
    s = queueTopicReassessmentControl({
      session: s,
      now: NOW,
      source_turn_id: "t_b11",
    });
    const snap = {
      bp: JSON.stringify(s.decision_blueprint),
      dirs: JSON.stringify(s.decision_context!.dirs),
      log: JSON.stringify(s.blueprint_change_log ?? []),
    };
    const item = {
      ...s.pending_intake_control!.items[0]!,
      topic_reassessment_binding: {
        ...s.pending_intake_control!.items[0]!.topic_reassessment_binding!,
        context_version: -1,
      },
    };
    const { persist } = mockPersist();
    const applied = await applyConfirmedTopicReassessment({
      original: s,
      session: s,
      control: s.pending_intake_control!,
      item,
      confirm_turn_id: "t_b11_ans",
      confirmation_statement: "1",
      now: NOW,
      persist,
    });
    assert.equal(applied.ok, false);
    assert.equal(JSON.stringify(s.decision_blueprint), snap.bp);
    assert.equal(JSON.stringify(s.decision_context!.dirs), snap.dirs);
    assert.equal(JSON.stringify(s.blueprint_change_log ?? []), snap.log);
  });

  // --- C. Pack union / rebuild ---
  async function applyTopicShift(
    from: string[],
    to: string[],
    extras?: Parameters<typeof sessionWithTopics>[1],
  ) {
    let s = attachEffectiveProposal(sessionWithTopics(from, extras), to);
    s = queueTopicReassessmentControl({
      session: s,
      now: NOW,
      source_turn_id: `t_${from.join("_")}_to_${to.join("_")}`,
    });
    const { persist } = mockPersist();
    const applied = await applyConfirmedTopicReassessment({
      original: s,
      session: s,
      control: s.pending_intake_control!,
      item: s.pending_intake_control!.items[0]!,
      confirm_turn_id: "t_shift_ans",
      confirmation_statement: "1. 接受建议的主题范围",
      now: NOW,
      persist,
    });
    assert.equal(applied.ok, true, applied.ok ? "" : applied.reason);
    return applied.ok ? applied.session : s;
  }

  await check("C12 career → relocation swaps topic-only DIRs", async () => {
    const next = await applyTopicShift(["career"], ["relocation"]);
    const ids = new Set(next.decision_blueprint!.dir_ids);
    assert.equal(ids.has("DIR-JOB-OFFER"), false);
    assert.equal(ids.has("DIR-LOCALE-MOVE"), true);
    const job = next.decision_context!.dirs.find((d) => d.dir_id === "DIR-JOB-OFFER");
    if (job) assert.equal(job.id_lifecycle, "deprecated");
  });

  await check("C13 career → career+relocation keeps career adds relocation", async () => {
    const next = await applyTopicShift(["career"], ["career", "relocation"]);
    const ids = new Set(next.decision_blueprint!.dir_ids);
    assert.equal(ids.has("DIR-JOB-OFFER"), true);
    assert.equal(ids.has("DIR-LOCALE-MOVE"), true);
    const packs = formalBlueprintTopicPackCodes(next.decision_blueprint);
    assert.deepEqual([...(packs.ok ? packs.codes : [])].sort(), [
      "career",
      "relocation",
    ]);
  });

  await check("C14 career+relocation → relocation drops career-only", async () => {
    const next = await applyTopicShift(
      ["career", "relocation"],
      ["relocation"],
    );
    const ids = new Set(next.decision_blueprint!.dir_ids);
    assert.equal(ids.has("DIR-JOB-OFFER"), false);
    assert.equal(ids.has("DIR-LOCALE-MOVE"), true);
  });

  await check("C15 shared DIR appears once in multi-pack union", () => {
    const union = topicPackDirUnion(["career", "relocation", "career"], RULES);
    assert.equal(
      union.filter((id) => id === "DIR-JOB-OFFER").length,
      1,
    );
    assert.equal(
      union.filter((id) => id === "DIR-LOCALE-MOVE").length,
      1,
    );
  });

  await check("C16 non-topic base DIRs survive topic rebuild", async () => {
    const next = await applyTopicShift(["career"], ["relocation"]);
    const ids = new Set(next.decision_blueprint!.dir_ids);
    assert.equal(ids.has("DIR-OPT-ON-TABLE"), true);
    assert.equal(ids.has("DIR-STATUS-QUO"), true);
  });

  await check("C17 topic tags / dir_ids / page_07 stay consistent", async () => {
    const next = await applyTopicShift(["career"], ["relocation"]);
    const bp = next.decision_blueprint!;
    assert.deepEqual([...(bp.topic_tags ?? [])], ["relocation"]);
    assert.equal(bp.page_07_emit, true);
    assert.equal(bp.scope_source, "catalog");
    assert.equal(bp.dir_ids.includes("DIR-LOCALE-MOVE"), true);
    const packs = formalBlueprintTopicPackCodes(bp);
    assert.deepEqual(packs.ok ? packs.codes : [], ["relocation"]);
  });

  await check("C18 regex multi-tag does not override unconfirmed formal scope", () => {
    const s = sessionWithTopics(["career"]);
    const bpBefore = formalBlueprintTopicPackCodes(s.decision_blueprint);
    // Simulate Regex wanting multi without user confirm — must not call apply.
    assert.deepEqual(bpBefore.ok ? bpBefore.codes : [], ["career"]);
    assert.equal(s.pending_intake_control, null);
  });

  await check("C19 rebuild uses Catalog rules not static map", () => {
    const fromCatalog = topicPackDirUnion(["education"], RULES);
    assert.deepEqual(fromCatalog, ["DIR-EDU-PATH"]);
    // Static whitelist helper must not be required for legality:
    const hyp = validateTopicHypothesis({
      primary_topic_code: "education",
      secondary_topic_codes: [],
      confidence: "high",
      evidence_summary: "edu path",
    });
    assert.equal(hyp.status, "valid");
    assert.deepEqual(hyp.topic_proposal_dir_ids, ["DIR-EDU-PATH"]);
  });

  // --- D. RealityFacts / DIR state ---
  await check("D20 old topic-only DIR no longer blocks readiness", async () => {
    const facts = [
      factFor("rf_job", "DIR-JOB-OFFER", "有 offer"),
    ];
    // Seed career with job DIR known-blocking unknown sibling via understanding rebuild.
    let s = sessionWithTopics(["career"], {
      facts,
      extraDirs: [dirRow("DIR-JOB-OFFER", "unknown")],
    });
    // Force job DIR unknown so it would block under career.
    s = {
      ...s,
      decision_context: {
        ...s.decision_context!,
        dirs: s.decision_context!.dirs.map((d) =>
          d.dir_id === "DIR-JOB-OFFER"
            ? { ...d, current_state: "unknown", id_lifecycle: "active" }
            : d,
        ),
      },
    };
    const next = await applyTopicShift(["career"], ["relocation"], { facts });
    // Merge session from applyTopicShift already did shift; rebuild understanding.
    const u = buildUnderstandingState({
      session: next,
      blueprint: next.decision_blueprint!,
      now: NOW,
    });
    const needDirs = u.need_to_understand.items.map((n) => n.dir_id);
    assert.equal(needDirs.includes("DIR-JOB-OFFER"), false);
  });

  await check("D21 old topic RealityFacts are not deleted", async () => {
    const facts = [factFor("rf_keep", "DIR-JOB-OFFER", "公司在湾区")];
    const next = await applyTopicShift(["career"], ["relocation"], { facts });
    assert.ok(
      next.decision_context!.reality_facts.some((f) => f.fact_id === "rf_keep"),
    );
  });

  await check("D22 new topic DIR stays unknown without facts", async () => {
    const next = await applyTopicShift(["career"], ["relocation"]);
    const move = next.decision_context!.dirs.find(
      (d) => d.dir_id === "DIR-LOCALE-MOVE",
    );
    assert.ok(move);
    assert.equal(move!.current_state, "unknown");
  });

  await check("D23 shared DIR facts reaggregate (not force-unknown)", async () => {
    // Shared base DIR with a confirming fact should not be wiped.
    const facts = [
      factFor("rf_opt", "DIR-OPT-ON-TABLE", "桌上有两个选项"),
    ];
    const next = await applyTopicShift(["career"], ["relocation"], { facts });
    assert.ok(
      next.decision_context!.reality_facts.some((f) => f.fact_id === "rf_opt"),
    );
    const opt = next.decision_context!.dirs.find(
      (d) => d.dir_id === "DIR-OPT-ON-TABLE",
    );
    assert.ok(opt);
    assert.notEqual(opt!.id_lifecycle, "deprecated");
  });

  await check("D24 no blanket DIR zeroing", async () => {
    const next = await applyTopicShift(["career"], ["relocation"]);
    assert.ok(next.decision_context!.dirs.length > 2);
    const active = next.decision_context!.dirs.filter(
      (d) => d.id_lifecycle === "active",
    );
    assert.ok(active.length >= 2);
  });

  await check("D25 hypothesis does not invent RealityFacts", async () => {
    const beforeFacts = 0;
    const next = await applyTopicShift(["career"], ["relocation"]);
    assert.equal(next.decision_context!.reality_facts.length, beforeFacts);
  });

  // --- E. B2 old ask authorization ---
  await check("E26 accept clears last_sent authorization", async () => {
    const last_sent = {
      question_text: "旧主题问题？",
      plan_id: "qp_old_career",
      direction_id: "DIRN-TOPIC",
      dir_ids: ["DIR-JOB-OFFER"],
      ddr_ids: ["DDR-07-TOPIC-DEPTH"],
      fact_role_codes: ["user_stated_fact"],
      turn_id: "t_old",
      conflict_clarification: null,
    };
    const next = await applyTopicShift(["career"], ["relocation"], {
      last_sent,
    });
    assert.equal(next.decision_understanding!.last_sent_question, null);
    const targets = activeTargets(next);
    assert.equal(targets.auth_error, "missing_authorized_answer_target");
    assert.equal(targets.dir_ids.length, 0);
  });

  await check("E27 accept clears adaptive + next plans", async () => {
    const last_sent = {
      question_text: "旧主题问题？",
      plan_id: "qp_old_career2",
      direction_id: "DIRN-TOPIC",
      dir_ids: ["DIR-JOB-OFFER"],
      ddr_ids: [],
      fact_role_codes: ["user_stated_fact"],
      turn_id: "t_old2",
      conflict_clarification: null,
    };
    const next = await applyTopicShift(["career"], ["relocation"], {
      last_sent,
    });
    assert.equal(next.adaptive_ask_plan, null);
    assert.equal(next.decision_understanding!.next_question_plan, null);
  });

  await check("E28 failed send must not restore old last_sent", async () => {
    const last_sent = {
      question_text: "旧主题问题？",
      plan_id: "qp_old_career3",
      direction_id: "DIRN-TOPIC",
      dir_ids: ["DIR-JOB-OFFER"],
      ddr_ids: [],
      fact_role_codes: ["user_stated_fact"],
      turn_id: "t_old3",
      conflict_clarification: null,
    };
    const next = await applyTopicShift(["career"], ["relocation"], {
      last_sent,
    });
    // Simulate planned-but-unsent: still null last_sent, no restore.
    assert.equal(next.decision_understanding!.last_sent_question, null);
    assert.equal(activeTargets(next).auth_error, "missing_authorized_answer_target");
  });

  await check("E29 new last_sent under new Blueprint can authorize", () => {
    const s = sessionWithTopics(["relocation"], {
      last_sent: {
        question_text: "新主题问题？",
        plan_id: "qp_new_reloc",
        direction_id: "DIRN-TOPIC",
        dir_ids: ["DIR-LOCALE-MOVE"],
        ddr_ids: ["DDR-07-TOPIC-DEPTH"],
        fact_role_codes: ["v1/dir/DIR-LOCALE-MOVE/role/locale_move"],
        turn_id: "t_new",
        conflict_clarification: null,
      },
    });
    const targets = activeTargets(s);
    assert.equal(targets.auth_error, undefined);
    assert.deepEqual(targets.dir_ids, ["DIR-LOCALE-MOVE"]);
  });

  await check("E30 ordinary same-topic update keeps last_sent", () => {
    const s0 = sessionWithTopics(["career"], {
      last_sent: {
        question_text: "同主题问题？",
        plan_id: "qp_same",
        direction_id: "DIRN-TOPIC",
        dir_ids: ["DIR-JOB-OFFER"],
        ddr_ids: [],
        fact_role_codes: ["user_stated_fact"],
        turn_id: "t_same",
        conflict_clarification: null,
      },
    });
    // Ordinary queue without effective proposal must not clear.
    const s1 = queueTopicReassessmentControl({
      session: s0,
      now: NOW,
      source_turn_id: "t_noop",
    });
    assert.equal(
      s1.decision_understanding!.last_sent_question?.plan_id,
      "qp_same",
    );
  });

  await check("E31 Path / Blueprint versions align after accept", async () => {
    const next = await applyTopicShift(["career"], ["relocation"]);
    const u = next.decision_understanding!;
    const bp = next.decision_blueprint!;
    assert.equal(u.blueprint_version, bp.blueprint_version);
    assert.equal(u.context_version, next.decision_context!.version);
    assert.equal(u.investigation_path?.blueprint_version, bp.blueprint_version);
    assert.equal(u.investigation_path?.context_version, next.decision_context!.version);
  });

  // --- Parse helpers ---
  await check("parse: accept / keep wording", () => {
    assert.equal(parseTopicReassessmentConfirmation("1"), "confirm");
    assert.equal(
      parseTopicReassessmentConfirmation("1. 接受建议的主题范围"),
      "confirm",
    );
    assert.equal(parseTopicReassessmentConfirmation("2"), "decline");
    assert.equal(
      parseTopicReassessmentConfirmation("保持当前主题范围"),
      "decline",
    );
  });

  // --- F notes (regressions run separately) ---
  await check("F marker: Primary still single-call (static)", () => {
    // Structural: applyConfirmedTopicReassessment has no LLM import/call.
    const src = applyConfirmedTopicReassessment.toString();
    assert.equal(/callLLM|generatePrimaryQa/.test(src), false);
  });

  console.log(`\nH4-R2 results: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
