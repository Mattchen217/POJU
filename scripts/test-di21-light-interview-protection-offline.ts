/**
 * DI21 R3-B1 ordinary interview input protection — offline acceptance.
 *
 *   node --import tsx scripts/test-di21-light-interview-protection-offline.ts
 *
 * Synthetic fixtures only. Test doubles replace model return values.
 * Protection outcomes are read from the real AdaptiveTurnResult and session.
 * No live model, real storage, production wiring, or user data.
 */

import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import type { POJUSessionState } from "../lib/poju/types";
import type { AdaptiveQuestionPlan } from "../lib/poju/decision-intake/types";

const OFFLINE_BLOCK = "di21_light_interview_protection_offline_network_blocked";

function denyNetwork(): never {
  throw new Error(OFFLINE_BLOCK);
}

function installOfflineNetworkGuard(): void {
  const g = globalThis as typeof globalThis & {
    fetch?: typeof fetch;
    XMLHttpRequest?: unknown;
  };
  g.fetch = denyNetwork as typeof fetch;
  if ("XMLHttpRequest" in g) {
    g.XMLHttpRequest = denyNetwork;
  }
  const proto = net.Socket.prototype as net.Socket & {
    connect: (...args: unknown[]) => unknown;
  };
  proto.connect = denyNetwork as typeof proto.connect;
  (net as unknown as { connect: typeof denyNetwork }).connect = denyNetwork;
  (tls as unknown as { connect: typeof denyNetwork }).connect = denyNetwork;
  (http as unknown as { request: typeof denyNetwork; get: typeof denyNetwork }).request =
    denyNetwork;
  (http as unknown as { get: typeof denyNetwork }).get = denyNetwork;
  (https as unknown as { request: typeof denyNetwork; get: typeof denyNetwork }).request =
    denyNetwork;
  (https as unknown as { get: typeof denyNetwork }).get = denyNetwork;
  (dns as unknown as { lookup: typeof denyNetwork; resolve: typeof denyNetwork }).lookup =
    denyNetwork;
  (dns as unknown as { resolve: typeof denyNetwork }).resolve = denyNetwork;
}

installOfflineNetworkGuard();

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
    if (err instanceof Error) console.error(err.message);
    else console.error("non_error_failure");
  }
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function requireSession(
  round: { session: POJUSessionState | null; constructor_error: string | null },
  label: string,
): POJUSessionState {
  if (!round.session) {
    throw new Error(`${label}_missing_session:${round.constructor_error ?? "null"}`);
  }
  return round.session;
}

function budgetOf(session: POJUSessionState): {
  asked: number;
  effective: number;
  clarification_rounds: number;
  last_plan: string | null;
} {
  const understanding = session.decision_understanding;
  if (!understanding?.budget) throw new Error("missing_budget");
  return {
    asked: understanding.budget.session_asked_count,
    effective: understanding.budget.core_effective_answer_rounds ?? 0,
    clarification_rounds: understanding.budget.clarification_rounds ?? 0,
    last_plan: understanding.last_sent_question?.plan_id ?? null,
  };
}

function lastSentPlanId(session: POJUSessionState): string {
  const planId = session.decision_understanding?.last_sent_question?.plan_id;
  if (!planId) throw new Error("missing_last_sent_plan_id");
  return planId;
}

function addedFacts(before: POJUSessionState, after: POJUSessionState) {
  const beforeIds = new Set(
    (before.decision_context?.reality_facts ?? []).map((row) => row.fact_id),
  );
  return (after.decision_context?.reality_facts ?? []).filter(
    (row) => !beforeIds.has(row.fact_id),
  );
}

function addedConstraints(before: POJUSessionState, after: POJUSessionState) {
  const beforeIds = new Set(
    (before.decision_context?.constraints ?? []).map((row) => row.constraint_id),
  );
  return (after.decision_context?.constraints ?? []).filter(
    (row) => !beforeIds.has(row.constraint_id),
  );
}

function quoteOffsets(statement: string, quote: string): {
  source_start: number;
  source_end: number;
} {
  const start = statement.indexOf(quote);
  if (start < 0) throw new Error("quote_not_in_statement");
  return { source_start: start, source_end: start + quote.length };
}

async function main() {
  const { installIntakeR6TestGlobals } = await import("./fixtures/test-browser-globals");
  installIntakeR6TestGlobals("dev_r3b1_protect");
  const {
    releaseClarificationClaimCas,
    reserveClarificationClaimCas,
  } = await import("../lib/poju/decision-intake/clarification-claim-cas");
  const { bindClarificationCasApi } = await import(
    "../lib/poju/decision-intake/clarification-cas-bridge"
  );
  bindClarificationCasApi({
    reserveClarificationClaimCas,
    releaseClarificationClaimCas,
  });

  const fixture = await import("./fixtures/di21-light-interview");
  const light = await import("../lib/poju/decision-intake/light-interview");
  const {
    INTAKE_CONTINUE_TOKEN,
    INTAKE_LOCKOUT_COOLDOWN_MS,
  } = await import("../lib/poju/decision-intake/intake-protection");
  const {
    confirmAuthorizedQuestionSend,
    guardAndAttachAuthorizedQuestion,
    releaseAuthorizedQuestionClaim,
  } = await import("../lib/poju/decision-intake/adaptive-turn");
  const { isIntakeControlPlan } = await import(
    "../lib/poju/decision-intake/pending-intake-control"
  );
  const { isPendingClarificationPlan } = await import(
    "../lib/poju/decision-intake/pending-answer-resolution"
  );
  const { isActivePendingIntakeControl } = await import(
    "../lib/poju/decision-intake/pending-intake-control"
  );
  const { isActivePendingAnswerResolution } = await import(
    "../lib/poju/decision-intake/pending-answer-resolution"
  );
  const {
    computeReportSectionCoverage,
    needActivelyBlocking,
    resolveReportNeed,
  } = await import("../lib/poju/decision-intake/report-section-coverage");
  const { reportInformationNeedById } = await import(
    "../lib/poju/decision-intake/report-information-needs.v1"
  );
  const { dirIntakeAnswerCoverage } = await import(
    "../lib/poju/decision-intake/intake-answer-coverage"
  );
  const { MAX_ASPECT_TEXT_LENGTH, MAX_UNRESOLVED_ASPECTS } = await import(
    "../lib/poju/decision-intake/answer-interpretation-model"
  );

  console.log("DI21 light interview R3-B1 protection (offline)\n");
  console.log(
    "NOTE  model judgments are synthetic; this suite only proves program handling after a judgment\n",
  );

  await fixture.enableDi21DateClock(fixture.DI21_SYNTH_NOW);

  const volumeRows: Array<Record<string, unknown>> = [];

  async function ordinaryStart(sessionId: string, locale: string) {
    return fixture.buildAnswerSession({
      sessionId,
      locale,
      originalQuestion: locale.startsWith("zh")
        ? fixture.DI21_S2_COMPLEX_FIRST_STATEMENT
        : "Should I stay or take the offer?",
      lastQuestion: locale.startsWith("zh")
        ? "眼下有哪些硬性约束绝对不能突破？"
        : "Which hard constraints cannot move right now?",
    });
  }

  async function cleanBoundaryStart(sessionId: string) {
    return fixture.buildAnswerSession({
      sessionId,
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
      facts: [
        {
          fact_id: "fact_b1_status",
          statement: "I currently manage product operations.",
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_b1_status",
          user_confirmed: false,
          fact_roles: ["status_quo"],
          related_dir_ids: ["DIR-STATUS-QUO"],
        },
      ],
      constraints: [],
    });
  }

  function constraintRoleFacts(session: POJUSessionState) {
    return (session.decision_context?.reality_facts ?? []).filter(
      (fact) =>
        (fact.related_dir_ids ?? []).includes("DIR-OPT-CONSTRAINTS") &&
        (fact.fact_roles ?? []).includes("hard_constraint"),
    );
  }

  function constraintNeedResolution(session: POJUSessionState) {
    const constraintNeed = reportInformationNeedById(fixture.DI21_NEED_CONSTRAINTS);
    if (!constraintNeed) throw new Error("missing_constraint_need");
    if (!session.decision_context) throw new Error("missing_dc_for_need");
    return resolveReportNeed(
      constraintNeed,
      session.decision_context,
      session.decision_blueprint,
      false,
      session.decision_understanding?.report_need_assessment ?? null,
    );
  }

  await check("invalid_sequence_warn_lock_zero_calls_resume_terminate", async () => {
    const start = await ordinaryStart("sess_r3b1_invalid_seq", "en");
    const before = budgetOf(start);
    const first = await fixture.captureLightOrdinary({
      label: "invalid_first",
      session: start,
      statement: "tell me a joke about cats",
      sourceTurnId: "turn_invalid_1",
      locale: "en",
      askMode: "ask",
      classification: "off_topic",
      protectionKind: "invalid_off_topic",
    });
    const afterFirst = requireSession(first, "invalid_first");
    assert.equal(first.constructor_error, null, String(first.constructor_error));
    assert.equal(first.call_count, 1);
    assert.equal(first.turn_result, "intake_warned");
    const firstOutput = first.light_output as {
      next?: unknown;
      answer?: { changes?: unknown; unresolved_aspects?: unknown };
      need_opinions?: unknown;
    } | null;
    assert.equal(firstOutput?.next ?? null, null);
    assert.deepEqual(firstOutput?.answer?.changes ?? null, []);
    assert.deepEqual(firstOutput?.answer?.unresolved_aspects ?? null, []);
    assert.deepEqual(firstOutput?.need_opinions ?? null, []);
    const adaptedInvalid = first.adapted as {
      investigation_path?: { selected_need_id?: unknown; formal_question?: unknown };
    } | null;
    assert.equal(adaptedInvalid?.investigation_path?.selected_need_id ?? null, null);
    assert.equal(adaptedInvalid?.investigation_path?.formal_question ?? null, null);
    assert.equal(afterFirst.intake_protection?.invalid_streak, 1);
    assert.equal(afterFirst.intake_protection?.status, "warned");
    assert.equal(lastSentPlanId(afterFirst), before.last_plan);
    assert.equal(budgetOf(afterFirst).asked, before.asked);
    assert.equal(budgetOf(afterFirst).effective, before.effective);
    assert.equal(budgetOf(afterFirst).clarification_rounds, before.clarification_rounds);
    assert.equal(addedFacts(start, afterFirst).length, 0);
    assert.equal(addedConstraints(start, afterFirst).length, 0);

    const second = await fixture.captureLightOrdinary({
      label: "invalid_second",
      session: afterFirst,
      statement: "asdfjkl; qwer zxcv",
      sourceTurnId: "turn_invalid_2",
      locale: "en",
      askMode: "ask",
      classification: "invalid_input",
      protectionKind: "invalid_unusable",
    });
    const afterSecond = requireSession(second, "invalid_second");
    assert.equal(second.constructor_error, null, String(second.constructor_error));
    assert.equal(second.turn_result, "intake_locked");
    assert.equal(afterSecond.intake_protection?.lockout_count, 1);
    assert.equal(afterSecond.intake_protection?.status, "locked");
    assert.equal(addedFacts(start, afterSecond).length, 0);

    const mid = new Date(
      Date.parse(fixture.DI21_SYNTH_NOW) + 5 * 60 * 1000,
    ).toISOString();
    await fixture.setDi21DateClock(mid);
    const locked = await fixture.captureLightOrdinary({
      label: "invalid_locked_probe",
      session: afterSecond,
      statement: "still locked?",
      sourceTurnId: "turn_invalid_locked",
      locale: "en",
      now: mid,
      classification: "clear_answer",
      protectionKind: "valid_answer",
    });
    const afterLocked = requireSession(locked, "invalid_locked_probe");
    assert.equal(locked.call_count, 0);
    assert.equal(locked.turn_result, "intake_locked");
    assert.equal(afterLocked.intake_protection?.status, "locked");

    const later = new Date(
      Date.parse(fixture.DI21_SYNTH_NOW) + INTAKE_LOCKOUT_COOLDOWN_MS,
    ).toISOString();
    await fixture.setDi21DateClock(later);
    const resumed = await fixture.captureLightOrdinary({
      label: "invalid_continue",
      session: afterSecond,
      statement: INTAKE_CONTINUE_TOKEN,
      sourceTurnId: "turn_invalid_continue",
      locale: "en",
      now: later,
    });
    const afterResume = requireSession(resumed, "invalid_continue");
    assert.equal(resumed.call_count, 0);
    assert.equal(resumed.turn_result, "intake_continued");
    assert.equal(afterResume.intake_protection?.status, "active");
    assert.equal(afterResume.intake_protection?.lockout_count, 1);

    let cursor = afterResume;
    let lockout = afterResume.intake_protection?.lockout_count ?? 0;
    for (let cycle = 2; cycle <= 3; cycle += 1) {
      const warnAt = new Date(
        Date.parse(later) + (cycle - 1) * (INTAKE_LOCKOUT_COOLDOWN_MS + 2000),
      ).toISOString();
      await fixture.setDi21DateClock(warnAt);
      const warn = await fixture.captureLightOrdinary({
        label: `invalid_cycle_${cycle}_warn`,
        session: cursor,
        statement: "tell me a joke about cats",
        sourceTurnId: `turn_invalid_cycle_${cycle}_a`,
        locale: "en",
        now: warnAt,
        classification: "off_topic",
        protectionKind: "invalid_off_topic",
      });
      const warned = requireSession(warn, `invalid_cycle_${cycle}_warn`);
      assert.equal(warn.turn_result, "intake_warned");
      const lockAt = new Date(Date.parse(warnAt) + 1000).toISOString();
      const lock = await fixture.captureLightOrdinary({
        label: `invalid_cycle_${cycle}_lock`,
        session: warned,
        statement: "asdfjkl; qwer zxcv",
        sourceTurnId: `turn_invalid_cycle_${cycle}_b`,
        locale: "en",
        now: lockAt,
        classification: "invalid_input",
        protectionKind: "invalid_unusable",
      });
      const lockedCycle = requireSession(lock, `invalid_cycle_${cycle}_lock`);
      lockout = lockedCycle.intake_protection?.lockout_count ?? 0;
      if (cycle < 3) {
        assert.equal(lock.turn_result, "intake_locked");
        assert.equal(lockout, cycle);
        const resumeAt = new Date(
          Date.parse(lockAt) + INTAKE_LOCKOUT_COOLDOWN_MS,
        ).toISOString();
        const cycleResume = await fixture.captureLightOrdinary({
          label: `invalid_cycle_${cycle}_continue`,
          session: lockedCycle,
          statement: INTAKE_CONTINUE_TOKEN,
          sourceTurnId: `turn_invalid_cycle_${cycle}_continue`,
          locale: "en",
          now: resumeAt,
        });
        cursor = requireSession(cycleResume, `invalid_cycle_${cycle}_continue`);
        assert.equal(cycleResume.turn_result, "intake_continued");
      } else {
        assert.equal(lock.turn_result, "intake_terminated");
        assert.equal(lockedCycle.intake_protection?.status, "terminated");
        assert.equal(lockedCycle.intake_protection?.terminal_reason, "third_lockout");
        assert.equal(lockout, 3);
      }
    }
  });

  await check("expired_session_is_terminal_without_model", async () => {
    const start = await ordinaryStart("sess_r3b1_expired", "en");
    const expired = fixture.cloneSession(start);
    expired.intake_protection = {
      invalid_streak: 0,
      lockout_count: 1,
      lockout_started_at: fixture.DI21_SYNTH_NOW,
      lockout_until: fixture.DI21_SYNTH_NOW,
      session_expires_at: "2026-12-10T10:00:00.000Z",
      status: "locked",
    };
    const round = await fixture.captureLightOrdinary({
      label: "expired",
      session: expired,
      statement: "The hard limit is the review window.",
      sourceTurnId: "turn_expired",
      locale: "en",
      extractConstraint: true,
    });
    const session = requireSession(round, "expired");
    assert.equal(round.call_count, 0);
    assert.equal(round.turn_result, "intake_expired");
    assert.equal(session.intake_protection?.status, "expired");
    assert.equal(addedFacts(start, session).length, 0);
  });

  await check("replay_same_source_turn_does_not_bump_streak_or_rewrite", async () => {
    const start = await ordinaryStart("sess_r3b1_replay", "en");
    const first = await fixture.captureLightOrdinary({
      label: "replay_first",
      session: start,
      statement: "tell me a joke about cats",
      sourceTurnId: "turn_replay",
      locale: "en",
      classification: "off_topic",
      protectionKind: "invalid_off_topic",
    });
    const afterFirst = requireSession(first, "replay_first");
    assert.equal(first.turn_result, "intake_warned");
    const replay = await fixture.captureLightOrdinary({
      label: "replay_second",
      session: afterFirst,
      statement: "tell me a joke about cats",
      sourceTurnId: "turn_replay",
      locale: "en",
      appendMessage: false,
      classification: "off_topic",
      protectionKind: "invalid_off_topic",
    });
    const afterReplay = requireSession(replay, "replay_second");
    assert.equal(replay.call_count, 0);
    assert.equal(afterReplay.intake_protection?.invalid_streak, 1);
    assert.equal(addedFacts(start, afterReplay).length, 0);
    assert.equal(lastSentPlanId(afterReplay), lastSentPlanId(start));
    assert.equal(budgetOf(afterReplay).asked, budgetOf(start).asked);
  });

  await check("valid_answer_after_warn_clears_streak_and_keeps_lockout_count", async () => {
    const start = await ordinaryStart("sess_r3b1_recover", "en");
    const warned = await fixture.captureLightOrdinary({
      label: "recover_warn",
      session: start,
      statement: "tell me a joke about cats",
      sourceTurnId: "turn_recover_warn",
      locale: "en",
      classification: "off_topic",
      protectionKind: "invalid_off_topic",
    });
    const afterWarn = requireSession(warned, "recover_warn");
    const stamped = fixture.cloneSession(afterWarn);
    stamped.intake_protection = {
      ...(stamped.intake_protection ?? {
        invalid_streak: 1,
        lockout_count: 0,
        lockout_started_at: null,
        lockout_until: null,
        session_expires_at: null,
        status: "warned",
      }),
      lockout_count: 1,
    };
    const recovered = await fixture.captureLightOrdinary({
      label: "recover_answer",
      session: stamped,
      statement: "The hard limit is the current review window.",
      sourceTurnId: "turn_recover_answer",
      locale: "en",
      extractConstraint: true,
      askMode: "ask",
    });
    const after = requireSession(recovered, "recover_answer");
    assert.equal(recovered.constructor_error, null, String(recovered.constructor_error));
    assert.notEqual(recovered.turn_result, "intake_warned");
    assert.equal(after.intake_protection?.invalid_streak ?? 0, 0);
    assert.equal(after.intake_protection?.lockout_count, 1);
    assert.ok(addedConstraints(stamped, after).length >= 1);
  });

  await check("structural_model_errors_do_not_punish_or_write", async () => {
    const start = await ordinaryStart("sess_r3b1_struct", "en");
    const understanding = await fixture.buildUnderstandingFromSession(start);
    const built = light.buildLightInterviewRequest({
      session: start,
      understanding,
      locale: "en",
      init_only: false,
      current_message: {
        id: "turn_struct_base",
        text: "The hard limit is the current review window.",
      },
    });
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error("struct_build_failed");
    const legal = fixture.syntheticLightOutput({
      request: built.request,
      statement: "The hard limit is the current review window.",
      locale: "en",
      askMode: "ask",
      extractConstraint: true,
    });

    const cases: Array<{ label: string; inject: unknown; turnId: string }> = [
      { label: "malformed_json", inject: "{not-json", turnId: "turn_struct_json" },
      {
        label: "missing_protection",
        inject: { ...legal, intake_protection: null },
        turnId: "turn_struct_missing",
      },
      {
        label: "protection_conflict",
        inject: {
          ...legal,
          answer: { classification: "off_topic", changes: [] },
          intake_protection: {
            kind: "valid_answer",
            evidence_summary: "conflicted protection judgment",
          },
        },
        turnId: "turn_struct_conflict",
      },
      {
        label: "overlong_evidence",
        inject: {
          ...legal,
          intake_protection: {
            kind: "valid_answer",
            evidence_summary: `x${"e".repeat(600)}`,
          },
        },
        turnId: "turn_struct_long",
      },
    ];
    for (const row of cases) {
      const round = await fixture.captureLightOrdinary({
        label: row.label,
        session: fixture.cloneSession(start),
        statement: "The hard limit is the current review window.",
        sourceTurnId: row.turnId,
        locale: "en",
        injectOutput: row.inject,
      });
      const session = requireSession(round, row.label);
      assert.ok(round.constructor_error, `${row.label}_expected_structure_failure`);
      assert.equal(session.intake_protection?.invalid_streak ?? 0, 0, row.label);
      assert.equal(session.intake_protection?.status ?? "active", "active", row.label);
      assert.equal(addedFacts(start, session).length, 0, row.label);
      assert.equal(addedConstraints(start, session).length, 0, row.label);
      assert.notEqual(round.turn_result, "intake_warned", row.label);
      assert.notEqual(round.turn_result, "intake_terminated", row.label);
      assert.notEqual(session.decision_understanding?.readiness.verdict, "ready_for_final_confirm");
    }

    const overAspects = light.parseLightInterviewOutput(
      {
        ...legal,
        answer: {
          classification: "vague_answer",
          changes: [],
          unresolved_aspects: Array.from(
            { length: MAX_UNRESOLVED_ASPECTS + 1 },
            (_, index) => `aspect ${index + 1}`,
          ),
        },
        intake_protection: {
          kind: "valid_uncertain",
          evidence_summary: "too many unresolved aspects",
        },
      },
      built.request,
      start,
    );
    assert.equal(overAspects.ok, false);
    const longAspect = light.parseLightInterviewOutput(
      {
        ...legal,
        answer: {
          classification: "vague_answer",
          changes: [],
          unresolved_aspects: ["a".repeat(MAX_ASPECT_TEXT_LENGTH + 1)],
        },
        intake_protection: {
          kind: "valid_uncertain",
          evidence_summary: "aspect text exceeds limit",
        },
      },
      built.request,
      start,
    );
    assert.equal(longAspect.ok, false);
    const illegalAspect = light.parseLightInterviewOutput(
      {
        ...legal,
        answer: {
          classification: "vague_answer",
          changes: [],
          unresolved_aspects: [12],
        },
        intake_protection: {
          kind: "valid_uncertain",
          evidence_summary: "illegal unresolved member",
        },
      },
      built.request,
      start,
    );
    assert.equal(illegalAspect.ok, false);
  });

  await check("invalid_must_ask_empty_selection_enters_protection", async () => {
    const start = await ordinaryStart("sess_r3b1_must_ask", "en");
    const understanding = await fixture.buildUnderstandingFromSession(start);
    const built = light.buildLightInterviewRequest({
      session: start,
      understanding,
      locale: "en",
      init_only: false,
      current_message: {
        id: "turn_must_ask_invalid",
        text: "tell me a joke about cats",
      },
    });
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error("must_ask_build_failed");
    assert.equal(built.request.inquiry.must_ask, true);
    const round = await fixture.captureLightOrdinary({
      label: "must_ask_invalid",
      session: start,
      statement: "tell me a joke about cats",
      sourceTurnId: "turn_must_ask_invalid",
      locale: "en",
      askMode: "ask",
      classification: "off_topic",
      protectionKind: "invalid_off_topic",
    });
    const session = requireSession(round, "must_ask_invalid");
    assert.equal(round.constructor_error, null, String(round.constructor_error));
    assert.equal(round.call_count, 1);
    assert.equal(
      (round.light_output as { next?: unknown } | null)?.next ?? null,
      null,
    );
    const adapted = round.adapted as {
      investigation_path?: { selected_need_id?: unknown; formal_question?: unknown };
    } | null;
    assert.equal(adapted?.investigation_path?.selected_need_id ?? null, null);
    assert.equal(adapted?.investigation_path?.formal_question ?? null, null);
    assert.equal(round.turn_result, "intake_warned");
    assert.equal(session.intake_protection?.invalid_streak, 1);
    assert.equal(addedFacts(start, session).length, 0);
    assert.equal(lastSentPlanId(session), lastSentPlanId(start));
  });

  await check("invalid_carrying_new_question_is_structure_reject_not_abuse", async () => {
    const start = await ordinaryStart("sess_r3b1_invalid_next", "en");
    const understanding = await fixture.buildUnderstandingFromSession(start);
    const built = light.buildLightInterviewRequest({
      session: start,
      understanding,
      locale: "en",
      init_only: false,
      current_message: {
        id: "turn_invalid_next",
        text: "tell me a joke about cats",
      },
    });
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error("invalid_next_build_failed");
    const legalAsk = fixture.syntheticLightOutput({
      request: built.request,
      statement: "The hard limit is the current review window.",
      locale: "en",
      askMode: "ask",
    });
    assert.ok(legalAsk.next);
    const injected = {
      ...legalAsk,
      answer: {
        classification: "off_topic",
        changes: [],
        unresolved_aspects: [],
      },
      intake_protection: {
        kind: "invalid_off_topic",
        evidence_summary: "unrelated joke request",
      },
      need_opinions: [],
    };
    const parsed = light.parseLightInterviewOutput(injected, built.request, start);
    assert.equal(parsed.ok, false);
    if (!parsed.ok) {
      assert.equal(parsed.status, "invalid");
      assert.equal(parsed.reason, "invalid_input_carries_next");
    }
    const round = await fixture.captureLightOrdinary({
      label: "invalid_next",
      session: start,
      statement: "tell me a joke about cats",
      sourceTurnId: "turn_invalid_next",
      locale: "en",
      injectOutput: injected,
    });
    const session = requireSession(round, "invalid_next");
    assert.ok(round.constructor_error);
    assert.match(String(round.constructor_error), /invalid_input_carries_next/);
    assert.equal(session.intake_protection?.invalid_streak ?? 0, 0);
    assert.notEqual(round.turn_result, "intake_warned");
    assert.equal(addedFacts(start, session).length, 0);
    assert.equal(addedConstraints(start, session).length, 0);
  });

  async function assertBoundary(input: {
    label: string;
    classification: "unknown" | "declined";
    protectionKind: "valid_unknown" | "valid_declined";
    statement: string;
    sessionId: string;
    sourceTurnId: string;
  }) {
    const start = await cleanBoundaryStart(input.sessionId);
    const startDir = (start.decision_context?.dirs ?? []).find(
      (row) => row.dir_id === "DIR-OPT-CONSTRAINTS",
    );
    assert.ok(startDir);
    const initialRoleFacts = constraintRoleFacts(start);
    const initialValidRoleFacts = initialRoleFacts.filter(
      (fact) => fact.status !== "unknown" && fact.status !== "declined",
    );
    assert.equal(
      initialValidRoleFacts.length,
      0,
      `${input.label}_initial_roleFacts:${JSON.stringify(initialRoleFacts)}`,
    );
    const initialCoverage = dirIntakeAnswerCoverage(start.decision_context!, startDir!);
    assert.equal(
      initialCoverage.answered,
      false,
      `${input.label}_initial_coverage:${JSON.stringify(initialCoverage)}`,
    );
    assert.equal(constraintNeedResolution(start), "missing_collectable");
    const authorizedRoles =
      start.decision_understanding?.last_sent_question?.fact_role_codes ?? [];
    const round = await fixture.captureLightOrdinary({
      label: input.label,
      session: start,
      statement: input.statement,
      sourceTurnId: input.sourceTurnId,
      locale: "en",
      askMode: "ask",
      classification: input.classification,
      protectionKind: input.protectionKind,
    });
    const session = requireSession(round, input.label);
    assert.equal(round.constructor_error, null, String(round.constructor_error));
    const added = addedFacts(start, session);
    assert.ok(added.length >= 1, `${input.label}_missing_status_marker`);
    for (const fact of added) {
      assert.equal(fact.source_turn_id, input.sourceTurnId);
      assert.equal(fact.status, input.classification);
      assert.equal(fact.verification_level, "none");
      assert.equal(fact.user_confirmed, false);
      assert.equal(fact.statement, input.statement);
      for (const role of fact.fact_roles ?? []) {
        assert.equal(
          authorizedRoles.some((code) => code.endsWith(`/role/${role}`)),
          true,
        );
      }
    }
    assert.equal(
      added.some((fact) => fact.verification_level === "user_asserted"),
      false,
    );
    assert.equal(
      (session.decision_understanding?.investigation_path?.already_sufficient_need_ids ?? [])
        .length,
      0,
    );
    const page07 = false;
    const constraintNeed = reportInformationNeedById(fixture.DI21_NEED_CONSTRAINTS);
    assert.ok(constraintNeed);
    const resolution = resolveReportNeed(
      constraintNeed!,
      session.decision_context!,
      session.decision_blueprint,
      page07,
      session.decision_understanding?.report_need_assessment ?? null,
    );
    assert.equal(
      resolution,
      "boundary_unknown_declined",
      `${input.label}_roleFacts:${JSON.stringify(constraintRoleFacts(session))}_coverage:${JSON.stringify(
        dirIntakeAnswerCoverage(
          session.decision_context!,
          (session.decision_context?.dirs ?? []).find(
            (row) => row.dir_id === "DIR-OPT-CONSTRAINTS",
          )!,
        ),
      )}`,
    );
    const coverage = computeReportSectionCoverage({
      dc: session.decision_context!,
      blueprint: session.decision_blueprint,
      now: fixture.DI21_SYNTH_NOW,
      model_report_need_assessment:
        session.decision_understanding?.report_need_assessment ?? null,
    });
    assert.ok(coverage.items.length >= 1);
    assert.equal(
      needActivelyBlocking(constraintNeed!, resolution, page07),
      constraintNeed!.missing_behavior === "keep_blocking_after_boundary",
    );
  }

  await check("unknown_keeps_marker_identity_and_coverage_boundary", async () => {
    await assertBoundary({
      label: "unknown",
      classification: "unknown",
      protectionKind: "valid_unknown",
      statement: fixture.UNKNOWN_WHOLE_QUESTION_ANSWER,
      sessionId: "sess_r3b1_unknown",
      sourceTurnId: "turn_unknown",
    });
  });

  await check("declined_keeps_marker_identity_and_coverage_boundary", async () => {
    await assertBoundary({
      label: "declined",
      classification: "declined",
      protectionKind: "valid_declined",
      statement: fixture.DECLINED_WHOLE_QUESTION_ANSWER,
      sessionId: "sess_r3b1_declined",
      sourceTurnId: "turn_declined",
    });
  });

  await check("historical_constraint_unknown_keeps_prior_satisfied_statement", async () => {
    const start = await ordinaryStart("sess_r3b1_unknown_history", "en");
    const prior = (start.decision_context?.reality_facts ?? []).find(
      (row) => row.fact_id === "fact_r2b_constraint_share",
    );
    assert.ok(prior);
    assert.equal(constraintNeedResolution(start), "satisfied");
    const round = await fixture.captureLightOrdinary({
      label: "unknown_history",
      session: start,
      statement: fixture.UNKNOWN_WHOLE_QUESTION_ANSWER,
      sourceTurnId: "turn_unknown_history",
      locale: "en",
      askMode: "ask",
      classification: "unknown",
      protectionKind: "valid_unknown",
    });
    const session = requireSession(round, "unknown_history");
    assert.equal(round.constructor_error, null, String(round.constructor_error));
    const kept = (session.decision_context?.reality_facts ?? []).find(
      (row) => row.fact_id === "fact_r2b_constraint_share",
    );
    assert.ok(kept);
    assert.equal(kept?.statement, prior!.statement);
    assert.equal(kept?.verification_level, prior!.verification_level);
    assert.equal(kept?.user_confirmed, prior!.user_confirmed);
    assert.equal(kept?.status, prior!.status);
    const added = addedFacts(start, session);
    assert.ok(added.length >= 1);
    for (const fact of added) {
      assert.equal(fact.status, "unknown");
      assert.equal(fact.verification_level, "none");
      assert.equal(fact.user_confirmed, false);
    }
    assert.equal(constraintNeedResolution(session), "satisfied");
  });

  await check("skip_is_valid_with_zero_new_facts_and_no_sufficiency", async () => {
    const start = await ordinaryStart("sess_r3b1_skip", "en");
    const round = await fixture.captureLightOrdinary({
      label: "skip",
      session: start,
      statement: "Please skip this question for now.",
      sourceTurnId: "turn_skip",
      locale: "en",
      askMode: "ask",
      classification: "clear_answer",
      protectionKind: "valid_skip",
    });
    const session = requireSession(round, "skip");
    assert.equal(round.constructor_error, null, String(round.constructor_error));
    assert.notEqual(round.turn_result, "intake_warned");
    assert.equal(session.intake_protection?.last_kind, "valid_skip");
    assert.equal(addedFacts(start, session).length, 0);
    assert.equal(addedConstraints(start, session).length, 0);
    assert.equal(
      (session.decision_understanding?.investigation_path?.already_sufficient_need_ids ?? [])
        .length,
      0,
    );
    const lightAnswer = (
      round.light_output as {
        answer?: { classification?: string; changes?: unknown[]; unresolved_aspects?: unknown[] };
        next?: { need_id?: string } | null;
      } | null
    )?.answer;
    assert.equal(lightAnswer?.classification, "clear_answer");
    assert.deepEqual(lightAnswer?.changes ?? [], []);
    assert.deepEqual(lightAnswer?.unresolved_aspects ?? [], []);
    assert.ok(
      (round.light_output as { next?: { need_id?: string } | null } | null)?.next
        ?.need_id,
    );
    assert.notEqual(lightAnswer?.classification, "unknown");
    assert.notEqual(lightAnswer?.classification, "declined");
  });

  async function assertContradictionRejected(input: {
    label: string;
    statement: string;
    sourceTurnId: string;
    mutate: (legal: Record<string, unknown>) => Record<string, unknown>;
  }) {
    const start = await ordinaryStart(`sess_r3b1_${input.label}`, "en");
    const before = budgetOf(start);
    const understanding = await fixture.buildUnderstandingFromSession(start);
    const built = light.buildLightInterviewRequest({
      session: start,
      understanding,
      locale: "en",
      init_only: false,
      current_message: { id: input.sourceTurnId, text: input.statement },
    });
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(`${input.label}_build_failed`);
    const legal = fixture.syntheticLightOutput({
      request: built.request,
      statement: input.statement,
      locale: "en",
      askMode: "ask",
      classification: "clear_answer",
      protectionKind: "valid_skip",
    });
    const injected = input.mutate(cloneJson(legal));
    const parsed = light.parseLightInterviewOutput(injected, built.request, start);
    assert.equal(parsed.ok, false, `${input.label}_expected_parse_reject`);
    const round = await fixture.captureLightOrdinary({
      label: input.label,
      session: start,
      statement: input.statement,
      sourceTurnId: input.sourceTurnId,
      locale: "en",
      injectOutput: injected,
    });
    const session = requireSession(round, input.label);
    assert.ok(round.constructor_error, `${input.label}_expected_structure_failure`);
    assert.equal(session.intake_protection?.invalid_streak ?? 0, 0, input.label);
    assert.equal(session.intake_protection?.status ?? "active", "active", input.label);
    assert.notEqual(round.turn_result, "intake_warned", input.label);
    assert.equal(addedFacts(start, session).length, 0, input.label);
    assert.equal(addedConstraints(start, session).length, 0, input.label);
    assert.equal(isActivePendingIntakeControl(session.pending_intake_control), false);
    assert.equal(isActivePendingAnswerResolution(session.pending_answer_resolution), false);
    assert.equal(budgetOf(session).asked, before.asked, input.label);
    assert.equal(lastSentPlanId(session), before.last_plan, input.label);
    assert.notEqual(
      session.decision_understanding?.readiness.verdict,
      "ready_for_final_confirm",
      input.label,
    );
  }

  await check("skip_contradictions_fail_before_protection_commit", async () => {
    await assertContradictionRejected({
      label: "skip_vague",
      statement: "Please skip this question for now.",
      sourceTurnId: "turn_skip_vague",
      mutate: (legal) => ({
        ...legal,
        answer: {
          classification: "vague_answer",
          changes: [],
          unresolved_aspects: ["the skip still leaves the constraint unnamed"],
        },
        intake_protection: {
          kind: "valid_skip",
          evidence_summary: "skip combined with vague unresolved aspect",
        },
      }),
    });
    await assertContradictionRejected({
      label: "skip_unresolved",
      statement: "Please skip this question for now.",
      sourceTurnId: "turn_skip_unresolved",
      mutate: (legal) => ({
        ...legal,
        answer: {
          classification: "clear_answer",
          changes: [],
          unresolved_aspects: ["skip still carries an unresolved aspect"],
        },
      }),
    });
    await assertContradictionRejected({
      label: "skip_insight",
      statement: "Please skip this question for now.",
      sourceTurnId: "turn_skip_insight",
      mutate: (legal) => ({
        ...legal,
        answer: {
          classification: "insight_mismatch",
          changes: [],
          unresolved_aspects: [],
        },
      }),
    });
    await assertContradictionRejected({
      label: "skip_changes",
      statement: "Please skip this question for now.",
      sourceTurnId: "turn_skip_changes",
      mutate: (legal) => ({
        ...legal,
        answer: {
          classification: "clear_answer",
          changes: [
            {
              kind: "constraint",
              source_quote: "Please skip this question for now.",
              role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
              certainty: "explicit",
              text: "Please skip this question for now.",
              constraint_category: "time",
              rigidity: "hard",
            },
          ],
          unresolved_aspects: [],
        },
      }),
    });
  });

  await check("vague_harvestable_mix_fails_before_protection_commit", async () => {
    await assertContradictionRejected({
      label: "vague_explicit",
      statement: "The hard limit is the current review window.",
      sourceTurnId: "turn_vague_explicit",
      mutate: (legal) => ({
        ...legal,
        answer: {
          classification: "vague_answer",
          changes: [
            {
              kind: "constraint",
              source_quote: "The hard limit is the current review window.",
              role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
              certainty: "explicit",
              text: "The hard limit is the current review window.",
              constraint_category: "time",
              rigidity: "hard",
              ...quoteOffsets(
                "The hard limit is the current review window.",
                "The hard limit is the current review window.",
              ),
            },
          ],
          unresolved_aspects: ["the reply is still incomplete"],
        },
        intake_protection: {
          kind: "valid_uncertain",
          evidence_summary: "vague answer still carrying an explicit constraint",
        },
      }),
    });
    await assertContradictionRejected({
      label: "vague_mixed_certainty",
      statement: "The hard limit is the current review window, maybe.",
      sourceTurnId: "turn_vague_mixed_certainty",
      mutate: (legal) => ({
        ...legal,
        answer: {
          classification: "vague_answer",
          changes: [
            {
              kind: "constraint",
              source_quote: "The hard limit is the current review window",
              role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
              certainty: "explicit",
              text: "The hard limit is the current review window",
              constraint_category: "time",
              rigidity: "hard",
              ...quoteOffsets(
                "The hard limit is the current review window, maybe.",
                "The hard limit is the current review window",
              ),
            },
            {
              kind: "constraint",
              source_quote: "maybe",
              role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
              certainty: "unclear",
              text: "maybe",
              constraint_category: "time",
              rigidity: "hard",
              ...quoteOffsets(
                "The hard limit is the current review window, maybe.",
                "maybe",
              ),
            },
          ],
          unresolved_aspects: ["the binding limit is still unclear"],
        },
        intake_protection: {
          kind: "valid_uncertain",
          evidence_summary: "vague answer mixed with harvestable explicit content",
        },
      }),
    });
  });

  await check("vague_without_quote_creates_real_unresolved_aspect_control", async () => {
    const start = await ordinaryStart("sess_r3b1_vague_aspect", "en");
    const round = await fixture.captureLightOrdinary({
      label: "vague_aspect",
      session: start,
      statement: "It depends, I am not sure how to put it.",
      sourceTurnId: "turn_vague_aspect",
      locale: "en",
      askMode: "ask",
      classification: "vague_answer",
      protectionKind: "valid_uncertain",
      unresolvedAspects: ["which constraint is actually binding"],
    });
    const session = requireSession(round, "vague_aspect");
    assert.equal(round.constructor_error, null, String(round.constructor_error));
    assert.equal(isActivePendingIntakeControl(session.pending_intake_control), true);
    const kinds = (session.pending_intake_control?.items ?? []).map((row) => row.kind);
    assert.equal(kinds.includes("unresolved_aspect"), true);
    assert.equal(addedFacts(start, session).length, 0);
    assert.ok(round.plan);
    assert.equal(isIntakeControlPlan(round.plan), true);
    const follow = light.buildLightInterviewRequest({
      session,
      understanding: session.decision_understanding!,
      locale: "en",
      init_only: false,
      current_message: { id: "turn_after_vague", text: "The cash limit is firm." },
    });
    assert.equal(follow.ok, false);
    if (!follow.ok) assert.equal(follow.status, "unsupported");
  });

  await check("locatable_unclear_creates_real_pending_answer_resolution", async () => {
    const start = await ordinaryStart("sess_r3b1_unclear", "en");
    const statement = "Maybe the review window is the hard limit.";
    const quote = "the review window is the hard limit";
    const round = await fixture.captureLightOrdinary({
      label: "unclear",
      session: start,
      statement,
      sourceTurnId: "turn_unclear",
      locale: "en",
      askMode: "ask",
      classification: "vague_answer",
      protectionKind: "valid_uncertain",
      changes: [
        {
          kind: "constraint",
          source_quote: quote,
          role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
          certainty: "unclear",
          text: quote,
          constraint_category: "time",
          rigidity: "hard",
          ...quoteOffsets(statement, quote),
        },
      ],
    });
    const session = requireSession(round, "unclear");
    assert.equal(round.constructor_error, null, String(round.constructor_error));
    assert.equal(isActivePendingAnswerResolution(session.pending_answer_resolution), true);
    const reasons = (session.pending_answer_resolution?.unresolved_items ?? []).map(
      (row) => row.reason,
    );
    assert.equal(reasons.includes("unclear_certainty"), true);
    assert.equal(addedConstraints(start, session).length, 0);
    assert.ok(round.plan);
    assert.equal(isPendingClarificationPlan(round.plan), true);
  });

  await check("estimate_fact_keeps_user_estimate_and_constraint_stays_unpersisted", async () => {
    const startFact = await ordinaryStart("sess_r3b1_est_fact", "en");
    const factRound = await fixture.captureLightOrdinary({
      label: "estimate_fact",
      session: startFact,
      statement: "I estimate the review window is the hard limit.",
      sourceTurnId: "turn_est_fact",
      locale: "en",
      askMode: "ask",
      classification: "estimate",
      protectionKind: "valid_uncertain",
      extractQuote: "the review window is the hard limit",
      changes: [
        {
          kind: "reality_fact",
          source_quote: "the review window is the hard limit",
          role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
          certainty: "estimated",
          text: "the review window is the hard limit",
        },
      ],
    });
    const factSession = requireSession(factRound, "estimate_fact");
    assert.equal(factRound.constructor_error, null, String(factRound.constructor_error));
    const estimatedFacts = addedFacts(startFact, factSession);
    assert.ok(estimatedFacts.length >= 1);
    for (const fact of estimatedFacts) {
      assert.equal(fact.verification_level, "user_estimate");
      assert.equal(fact.user_confirmed, false);
    }

    const startConstraint = await ordinaryStart("sess_r3b1_est_constraint", "en");
    const constraintRound = await fixture.captureLightOrdinary({
      label: "estimate_constraint",
      session: startConstraint,
      statement: "I estimate the cash floor is about three months.",
      sourceTurnId: "turn_est_constraint",
      locale: "en",
      askMode: "ask",
      classification: "estimate",
      protectionKind: "valid_uncertain",
      changes: [
        {
          kind: "constraint",
          source_quote: "the cash floor is about three months",
          role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
          certainty: "estimated",
          text: "the cash floor is about three months",
          constraint_category: "financial",
          rigidity: "hard",
        },
      ],
    });
    const constraintSession = requireSession(constraintRound, "estimate_constraint");
    assert.equal(
      constraintRound.constructor_error,
      null,
      String(constraintRound.constructor_error),
    );
    assert.equal(addedConstraints(startConstraint, constraintSession).length, 0);
    assert.equal(
      isActivePendingAnswerResolution(constraintSession.pending_answer_resolution),
      true,
    );
    const reasons = (
      constraintSession.pending_answer_resolution?.unresolved_items ?? []
    ).map((row) => row.reason);
    assert.equal(reasons.includes("estimated_constraint_not_persistable"), true);
  });

  await check("mixed_supplement_keeps_located_write_and_unresolved_aspect", async () => {
    const start = await ordinaryStart("sess_r3b1_mixed", "zh");
    const statement = "硬限制是当前审查窗口，搬家时间我还说不清。";
    const quote = "硬限制是当前审查窗口";
    const offsets = quoteOffsets(statement, quote);
    const round = await fixture.captureLightOrdinary({
      label: "mixed",
      session: start,
      statement,
      sourceTurnId: "turn_mixed",
      locale: "zh",
      askMode: "ask",
      classification: "partial_answer",
      protectionKind: "valid_answer",
      unresolvedAspects: ["搬家时间仍未确定"],
      changes: [
        {
          kind: "constraint",
          source_quote: quote,
          role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
          certainty: "explicit",
          text: quote,
          constraint_category: "time",
          rigidity: "hard",
          ...offsets,
        },
      ],
    });
    const session = requireSession(round, "mixed");
    assert.equal(round.constructor_error, null, String(round.constructor_error));
    const written = addedConstraints(start, session);
    assert.ok(written.length >= 1);
    for (const constraint of written) {
      assert.equal(constraint.statement, statement);
      assert.equal(constraint.category, "time");
      assert.equal(constraint.source_turn_id, "turn_mixed");
    }
    const source = round.answer_source;
    assert.ok(source);
    const locator = source?.interpretation?.writes[0]?.locators[0];
    assert.ok(locator);
    assert.equal(locator?.source_quote, quote);
    assert.equal(locator?.located_start, offsets.source_start);
    assert.equal(locator?.located_end, offsets.source_end);
    assert.equal(source?.raw_user_statement, statement);
    assert.equal(isActivePendingIntakeControl(session.pending_intake_control), true);
    assert.ok(round.plan);
    assert.equal(isIntakeControlPlan(round.plan), true);
    assert.equal(
      session.adaptive_ask_plan && !isIntakeControlPlan(session.adaptive_ask_plan)
        ? session.adaptive_ask_plan.plan_id
        : round.plan?.plan_id,
      round.plan?.plan_id,
    );
  });

  await check("mixed_locator_chinese_and_emoji_utf16_and_reject_malformed", async () => {
    const start = await ordinaryStart("sess_r3b1_locator", "zh");
    const understanding = await fixture.buildUnderstandingFromSession(start);
    const chinese = "硬限制是当前审查窗口，搬家时间我还说不清。";
    const chineseQuote = "硬限制是当前审查窗口";
    const chineseOffsets = fixture.quoteOffsetsAgainstTrimmed(chinese, chineseQuote);
    const chineseBuilt = light.buildLightInterviewRequest({
      session: start,
      understanding,
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_locator_zh", text: `  ${chinese}  ` },
    });
    assert.equal(chineseBuilt.ok, true);
    if (!chineseBuilt.ok) throw new Error("locator_zh_build_failed");
    assert.equal(chineseBuilt.request.current_message.text, `  ${chinese}  `);
    const chineseLegal = fixture.encodeLightInterviewSemantics({
      request: chineseBuilt.request,
      locale: "zh",
      semantics: {
        classification: "partial_answer",
        protectionKind: "valid_answer",
        selectQuestion: true,
        preferredNeedId: fixture.DI21_NEED_CONSTRAINTS,
        changes: [
          {
            kind: "constraint",
            source_quote: chineseQuote,
            role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
            certainty: "explicit",
            text: chineseQuote,
            constraint_category: "time",
            rigidity: "hard",
            ...chineseOffsets,
          },
        ],
        unresolved_aspects: ["搬家时间仍未确定"],
        evidence_summary: "chinese mixed locator",
      },
    });
    const chineseParsed = light.parseLightInterviewOutput(
      chineseLegal,
      chineseBuilt.request,
      start,
    );
    assert.equal(chineseParsed.ok, true);
    if (!chineseParsed.ok) throw new Error("locator_zh_parse_failed");
    assert.equal(chineseParsed.output.answer?.changes[0]?.source_start, chineseOffsets.source_start);
    assert.equal(chineseParsed.output.answer?.changes[0]?.source_end, chineseOffsets.source_end);
    const chineseRound = await fixture.captureLightOrdinary({
      label: "locator_zh",
      session: start,
      statement: chinese,
      sourceTurnId: "turn_locator_zh",
      locale: "zh",
      injectOutput: (hook) =>
        fixture.encodeLightInterviewSemantics({
          request: hook.request,
          locale: hook.locale,
          semantics: {
            classification: "partial_answer",
            protectionKind: "valid_answer",
            selectQuestion: true,
            preferredNeedId: fixture.DI21_NEED_CONSTRAINTS,
            changes: [
              {
                kind: "constraint",
                source_quote: chineseQuote,
                role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
                certainty: "explicit",
                text: chineseQuote,
                constraint_category: "time",
                rigidity: "hard",
                ...chineseOffsets,
              },
            ],
            unresolved_aspects: ["搬家时间仍未确定"],
            evidence_summary: "chinese mixed locator",
          },
        }),
    });
    const chineseSession = requireSession(chineseRound, "locator_zh");
    assert.equal(chineseRound.constructor_error, null, String(chineseRound.constructor_error));
    const chineseWritten = addedConstraints(start, chineseSession);
    assert.ok(chineseWritten.length >= 1);
    assert.equal(chineseWritten[0]?.category, "time");
    const chineseLocator = chineseRound.answer_source?.interpretation?.writes[0]?.locators[0];
    assert.equal(chineseLocator?.source_quote, chineseQuote);
    assert.equal(chineseLocator?.located_start, chineseOffsets.source_start);
    assert.equal(chineseLocator?.located_end, chineseOffsets.source_end);

    const emojiStart = await ordinaryStart("sess_r3b1_locator_emoji", "zh");
    const emojiStatement = "硬限制是当前审查窗口😀，搬家时间我还说不清。";
    const emojiQuote = "硬限制是当前审查窗口😀";
    const emojiOffsets = fixture.quoteOffsetsAgainstTrimmed(emojiStatement, emojiQuote);
    assert.equal(emojiOffsets.source_end - emojiOffsets.source_start, emojiQuote.length);
    const emojiRound = await fixture.captureLightOrdinary({
      label: "locator_emoji",
      session: emojiStart,
      statement: emojiStatement,
      sourceTurnId: "turn_locator_emoji",
      locale: "zh",
      injectOutput: (hook) =>
        fixture.encodeLightInterviewSemantics({
          request: hook.request,
          locale: hook.locale,
          semantics: {
            classification: "partial_answer",
            protectionKind: "valid_answer",
            selectQuestion: true,
            preferredNeedId: fixture.DI21_NEED_CONSTRAINTS,
            changes: [
              {
                kind: "constraint",
                source_quote: emojiQuote,
                role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
                certainty: "explicit",
                text: emojiQuote,
                constraint_category: "time",
                rigidity: "hard",
                ...emojiOffsets,
              },
            ],
            unresolved_aspects: ["搬家时间仍未确定"],
            evidence_summary: "emoji mixed locator",
          },
        }),
    });
    const emojiSession = requireSession(emojiRound, "locator_emoji");
    assert.equal(emojiRound.constructor_error, null, String(emojiRound.constructor_error));
    const emojiWritten = addedConstraints(emojiStart, emojiSession);
    assert.ok(emojiWritten.length >= 1);
    assert.equal(emojiWritten[0]?.category, "time");
    const emojiLocator = emojiRound.answer_source?.interpretation?.writes[0]?.locators[0];
    assert.equal(emojiLocator?.source_quote, emojiQuote);
    assert.equal(emojiLocator?.located_start, emojiOffsets.source_start);
    assert.equal(emojiLocator?.located_end, emojiOffsets.source_end);

    const emojiBuilt = light.buildLightInterviewRequest({
      session: emojiStart,
      understanding: await fixture.buildUnderstandingFromSession(emojiStart),
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_locator_emoji_reject", text: emojiStatement },
    });
    assert.equal(emojiBuilt.ok, true);
    if (!emojiBuilt.ok) throw new Error("locator_emoji_build_failed");
    const emojiLegal = fixture.encodeLightInterviewSemantics({
      request: emojiBuilt.request,
      locale: "zh",
      semantics: {
        classification: "partial_answer",
        protectionKind: "valid_answer",
        selectQuestion: true,
        preferredNeedId: fixture.DI21_NEED_CONSTRAINTS,
        changes: [
          {
            kind: "constraint",
            source_quote: emojiQuote,
            role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
            certainty: "explicit",
            text: emojiQuote,
            constraint_category: "time",
            rigidity: "hard",
            ...emojiOffsets,
          },
        ],
        unresolved_aspects: ["搬家时间仍未确定"],
        evidence_summary: "emoji mixed locator reject base",
      },
    });
    const rejectCases: Array<{ label: string; mutate: (row: Record<string, unknown>) => void }> = [
      {
        label: "missing_end",
        mutate: (row) => {
          const change = ((row.answer as { changes: Array<Record<string, unknown>> }).changes[0]);
          delete change.source_end;
        },
      },
      {
        label: "wrong_type",
        mutate: (row) => {
          const change = ((row.answer as { changes: Array<Record<string, unknown>> }).changes[0]);
          change.source_start = String(emojiOffsets.source_start);
        },
      },
      {
        label: "wrong_range",
        mutate: (row) => {
          const change = ((row.answer as { changes: Array<Record<string, unknown>> }).changes[0]);
          change.source_start = 0;
          change.source_end = emojiStatement.length + 8;
        },
      },
      {
        label: "unicode_cluster_cut",
        mutate: (row) => {
          const change = ((row.answer as { changes: Array<Record<string, unknown>> }).changes[0]);
          const emojiIndex = emojiStatement.indexOf("😀");
          change.source_start = emojiIndex;
          change.source_end = emojiIndex + 1;
          change.source_quote = emojiQuote;
        },
      },
    ];
    for (const row of rejectCases) {
      const injected = cloneJson(emojiLegal);
      row.mutate(injected);
      const parsed = light.parseLightInterviewOutput(injected, emojiBuilt.request, emojiStart);
      assert.equal(parsed.ok, false, `${row.label}_expected_reject`);
      const rejected = await fixture.captureLightOrdinary({
        label: `locator_${row.label}`,
        session: fixture.cloneSession(emojiStart),
        statement: emojiStatement,
        sourceTurnId: `turn_locator_${row.label}`,
        locale: "zh",
        injectOutput: injected,
      });
      const rejectedSession = requireSession(rejected, `locator_${row.label}`);
      assert.ok(rejected.constructor_error, `${row.label}_expected_structure_failure`);
      assert.equal(addedConstraints(emojiStart, rejectedSession).length, 0, row.label);
      assert.equal(addedFacts(emojiStart, rejectedSession).length, 0, row.label);
      assert.equal(rejectedSession.intake_protection?.invalid_streak ?? 0, 0, row.label);
    }

    const missingStart = cloneJson(emojiLegal);
    delete ((missingStart.answer as { changes: Array<Record<string, unknown>> }).changes[0])
      .source_start;
    assert.equal(
      light.parseLightInterviewOutput(missingStart, emojiBuilt.request, emojiStart).ok,
      false,
    );
  });

  await check("prompt_requires_mixed_offsets_and_invalid_empty_fields", async () => {
    const start = await ordinaryStart("sess_r3b1_prompt", "en");
    const understanding = await fixture.buildUnderstandingFromSession(start);
    const built = light.buildLightInterviewRequest({
      session: start,
      understanding,
      locale: "en",
      init_only: false,
      current_message: { id: "turn_prompt", text: "The hard limit is the current review window." },
    });
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error("prompt_build_failed");
    assert.equal(built.instructions.includes("UTF-16"), true);
    assert.equal(built.instructions.includes("source_start"), true);
    assert.equal(built.instructions.includes("source_end"), true);
    assert.equal(built.instructions.includes("clear_answer"), true);
    assert.equal(built.instructions.includes("valid_skip"), true);
    assert.equal(built.instructions.includes("next=null"), true);
    assert.equal(built.instructions.includes("changes=[]"), true);
    assert.equal(built.instructions.includes("unresolved_aspects=[]"), true);
    assert.equal(built.instructions.includes("need_opinions=[]"), true);
    assert.equal(
      built.instructions.includes("may also include text, constraint_category, rigidity, source_start, source_end"),
      false,
    );
  });

  await check("clarification_plan_guard_attach_claim_confirm_release", async () => {
    const start = await ordinaryStart("sess_r3b1_auth", "en");
    const round = await fixture.captureLightOrdinary({
      label: "auth_vague",
      session: start,
      statement: "It depends, I am not sure how to put it.",
      sourceTurnId: "turn_auth_vague",
      locale: "en",
      askMode: "ask",
      classification: "vague_answer",
      protectionKind: "valid_uncertain",
      unresolvedAspects: ["which constraint is actually binding"],
    });
    const session = requireSession(round, "auth_vague");
    assert.ok(round.plan);
    const plan = round.plan as AdaptiveQuestionPlan;
    assert.equal(isIntakeControlPlan(plan) || isPendingClarificationPlan(plan), true);
    const beforeAsked = budgetOf(session).asked;
    const firstAttach = guardAndAttachAuthorizedQuestion(
      session,
      plan,
      "turn_auth_vague",
      fixture.DI21_SYNTH_NOW,
    );
    assert.equal(firstAttach.attached, true, firstAttach.block_reason);
    const afterAttach = firstAttach.session;
    const claims = afterAttach.decision_understanding?.budget.clarification_claims ?? [];
    const claim = claims.find((row) => row.plan_id === plan.plan_id);
    assert.ok(claim);
    assert.equal(claim?.status, "claimed");
    assert.equal(budgetOf(afterAttach).asked, beforeAsked + 1);
    const duplicate = guardAndAttachAuthorizedQuestion(
      afterAttach,
      plan,
      "turn_auth_vague_dup",
      fixture.DI21_SYNTH_NOW,
    );
    assert.equal(duplicate.attached, false);
    assert.equal(duplicate.block_reason, "plan_already_sent");
    assert.equal(budgetOf(duplicate.session).asked, beforeAsked + 1);

    const confirmed = confirmAuthorizedQuestionSend(
      afterAttach,
      plan.plan_id,
      "turn_auth_vague",
      "asst_auth_send",
      fixture.DI21_SYNTH_NOW,
    );
    const confirmedClaim = (
      confirmed.decision_understanding?.budget.clarification_claims ?? []
    ).find((row) => row.plan_id === plan.plan_id);
    assert.equal(confirmedClaim?.status, "confirmed");
    assert.equal(budgetOf(confirmed).asked, beforeAsked + 1);

    const releaseStart = await fixture.captureLightOrdinary({
      label: "auth_release_seed",
      session: await ordinaryStart("sess_r3b1_auth_release", "en"),
      statement: "It depends, I am not sure how to put it.",
      sourceTurnId: "turn_auth_release",
      locale: "en",
      classification: "vague_answer",
      protectionKind: "valid_uncertain",
      unresolvedAspects: ["which constraint is actually binding"],
    });
    const releaseSession = requireSession(releaseStart, "auth_release_seed");
    assert.ok(releaseStart.plan);
    const releasePlan = releaseStart.plan as AdaptiveQuestionPlan;
    const claimed = guardAndAttachAuthorizedQuestion(
      releaseSession,
      releasePlan,
      "turn_auth_release",
      fixture.DI21_SYNTH_NOW,
    );
    assert.equal(claimed.attached, true, claimed.block_reason);
    const released = releaseAuthorizedQuestionClaim(
      claimed.session,
      releasePlan.plan_id,
      fixture.DI21_SYNTH_NOW,
    );
    const releasedClaim = (
      released.decision_understanding?.budget.clarification_claims ?? []
    ).find((row) => row.plan_id === releasePlan.plan_id);
    assert.equal(releasedClaim?.status, "released");
    assert.equal(budgetOf(released).asked, budgetOf(releaseSession).asked);
  });

  await check("five_locales_share_structure_and_short_text_is_not_keyword_forced", async () => {
    const structures: string[] = [];
    for (const locale of fixture.LIGHT_LOCALES) {
      const start = await ordinaryStart(`sess_r3b1_locale_${locale}`, locale);
      const round = await fixture.captureLightOrdinary({
        label: `locale_${locale}`,
        session: start,
        statement: "ok",
        sourceTurnId: `turn_locale_${locale}`,
        locale,
        classification: "off_topic",
        protectionKind: "invalid_off_topic",
      });
      const session = requireSession(round, `locale_${locale}`);
      assert.equal(round.constructor_error, null, String(round.constructor_error));
      assert.equal(round.turn_result, "intake_warned");
      structures.push(
        JSON.stringify({
          classification: (
            round.light_output as { answer?: { classification?: string } } | null
          )?.answer?.classification,
          protection: (
            round.light_output as { intake_protection?: { kind?: string } } | null
          )?.intake_protection?.kind,
          streak: session.intake_protection?.invalid_streak,
        }),
      );
    }
    assert.equal(new Set(structures).size, 1);

    const startA = await ordinaryStart("sess_r3b1_short_a", "en");
    const startB = await ordinaryStart("sess_r3b1_short_b", "en");
    const asAnswer = await fixture.captureLightOrdinary({
      label: "short_as_answer",
      session: startA,
      statement: "ok",
      sourceTurnId: "turn_short_a",
      locale: "en",
      askMode: "ask",
      classification: "clear_answer",
      protectionKind: "valid_answer",
      changes: [
        {
          kind: "constraint",
          source_quote: "ok",
          role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
          certainty: "explicit",
          text: "ok",
          constraint_category: "time",
          rigidity: "hard",
        },
      ],
    });
    const asVague = await fixture.captureLightOrdinary({
      label: "short_as_vague",
      session: startB,
      statement: "ok",
      sourceTurnId: "turn_short_b",
      locale: "en",
      classification: "vague_answer",
      protectionKind: "valid_uncertain",
      unresolvedAspects: ["the short reply does not yet name the constraint"],
    });
    const answerSession = requireSession(asAnswer, "short_as_answer");
    const vagueSession = requireSession(asVague, "short_as_vague");
    assert.equal(asAnswer.constructor_error, null, String(asAnswer.constructor_error));
    assert.equal(asVague.constructor_error, null, String(asVague.constructor_error));
    assert.notEqual(asAnswer.turn_result, "intake_warned");
    assert.ok(addedConstraints(startA, answerSession).length >= 1);
    assert.equal(isActivePendingIntakeControl(vagueSession.pending_intake_control), true);
    assert.equal(addedConstraints(startB, vagueSession).length, 0);
  });

  await check("invalid_at_budget_boundary_returns_protection_not_completion", async () => {
    const start = await ordinaryStart("sess_r3b1_budget_end", "en");
    const nearEnd = fixture.cloneSession(start);
    const understanding = nearEnd.decision_understanding;
    if (!understanding) throw new Error("budget_end_missing_understanding");
    nearEnd.decision_understanding = {
      ...understanding,
      budget: {
        ...understanding.budget,
        session_asked_count: understanding.budget.hard_budget_limit,
        remaining_hard_budget: 0,
      },
      readiness: {
        ...understanding.readiness,
        verdict: "hard_budget_exhausted",
        can_ask: false,
      },
    };
    const round = await fixture.captureLightOrdinary({
      label: "budget_end_invalid",
      session: nearEnd,
      statement: "tell me a joke about cats",
      sourceTurnId: "turn_budget_end",
      locale: "en",
      classification: "off_topic",
      protectionKind: "invalid_off_topic",
    });
    const session = requireSession(round, "budget_end_invalid");
    assert.equal(round.constructor_error, null, String(round.constructor_error));
    assert.equal(round.turn_result, "intake_warned");
    assert.equal(session.intake_protection?.invalid_streak, 1);
    assert.notEqual(session.decision_understanding?.readiness.verdict, "ready_for_final_confirm");
    assert.notEqual(session.decision_context?.status, "final");
    assert.equal(addedFacts(nearEnd, session).length, 0);
    assert.equal(budgetOf(session).asked, understanding.budget.hard_budget_limit);
  });

  function sortedCopy(values: string[] | undefined): string[] {
    return [...(values ?? [])].sort();
  }

  function projectAddedFact(row: {
    statement: string;
    status: string;
    verification_level: string;
    user_confirmed: boolean;
    source_turn_id: string | null;
    fact_roles?: string[];
    related_dir_ids?: string[];
    fact_id: string;
  }) {
    return {
      statement: row.statement,
      status: row.status,
      verification_level: row.verification_level,
      user_confirmed: row.user_confirmed,
      source_turn_id: row.source_turn_id,
      roles: sortedCopy(row.fact_roles),
      related_dir_ids: sortedCopy(row.related_dir_ids),
    };
  }

  function projectAddedConstraint(row: {
    statement: string;
    category: string;
    rigidity: string;
    status: string;
    verification_level: string;
    user_confirmed: boolean;
    source_turn_id: string | null;
    related_dir_ids?: string[];
    constraint_id: string;
  }) {
    return {
      statement: row.statement,
      category: row.category,
      rigidity: row.rigidity,
      status: row.status,
      verification_level: row.verification_level,
      user_confirmed: row.user_confirmed,
      source_turn_id: row.source_turn_id,
      related_dir_ids: sortedCopy(row.related_dir_ids),
    };
  }

  function identityKey(row: Record<string, unknown>): string {
    return JSON.stringify(row);
  }

  function mapDynamicIds<T extends { id: string }>(
    rows: T[],
    project: (row: T) => Record<string, unknown>,
  ): Array<{ identity: string; id: string }> {
    const mapped = rows.map((row) => ({
      identity: identityKey(project(row)),
      id: row.id,
    }));
    mapped.sort((left, right) => {
      const byIdentity = left.identity.localeCompare(right.identity);
      return byIdentity !== 0 ? byIdentity : left.id.localeCompare(right.id);
    });
    return mapped;
  }

  function projectPending(session: POJUSessionState) {
    const control = session.pending_intake_control;
    const answer = session.pending_answer_resolution;
    return {
      control: isActivePendingIntakeControl(control)
        ? {
            status: control?.status ?? null,
            source_turn_id: control?.source_turn_id ?? null,
            original_statement: control?.original_statement ?? null,
            original_classification: control?.original_classification ?? null,
            items: (control?.items ?? []).map((item) => ({
              kind: item.kind,
              source_turn_id: item.source_turn_id,
              text: item.text,
              status: item.status,
            })),
          }
        : null,
      answer: isActivePendingAnswerResolution(answer)
        ? {
            status: answer?.status ?? null,
            source_turn_id: answer?.source_turn_id ?? null,
            original_statement: answer?.original_statement ?? null,
            original_classification: answer?.original_classification ?? null,
            unresolved_items: (answer?.unresolved_items ?? []).map((item) => ({
              source_turn_id: item.source_turn_id,
              text: item.text,
              semantic_kind: item.semantic_kind,
              certainty: item.certainty,
              reason: item.reason,
              source_quote: item.source_quote ?? null,
              located_start: item.located_start ?? null,
              located_end: item.located_end ?? null,
              constraint_category: item.constraint_category ?? null,
              rigidity: item.rigidity ?? null,
            })),
          }
        : null,
    };
  }

  function projectAsr(source: {
    source_turn_id?: string;
    raw_user_statement?: string;
    sent_question_id?: string;
    sent_question_text?: string;
    authorized_need_ids?: string[];
    authorized_dir_ids?: string[];
    authorized_role_codes?: string[];
    interpretation?: {
      classification?: string;
      writes?: Array<{
        kind: string;
        status: string;
        verification_level: string;
        fact_role: string;
        dir_id: string;
        locators: Array<{
          source_quote: string | null;
          located_start: number | null;
          located_end: number | null;
          model_source_start: number | null;
          model_source_end: number | null;
        }>;
      }>;
    };
  } | null) {
    if (!source) return null;
    return {
      source_turn_id: source.source_turn_id ?? null,
      raw_user_statement: source.raw_user_statement ?? null,
      sent_question_id: source.sent_question_id ?? null,
      sent_question_text: source.sent_question_text ?? null,
      authorized_need_ids: [...(source.authorized_need_ids ?? [])],
      authorized_dir_ids: [...(source.authorized_dir_ids ?? [])],
      authorized_role_codes: [...(source.authorized_role_codes ?? [])],
      classification: source.interpretation?.classification ?? null,
      writes: (source.interpretation?.writes ?? []).map((row) => ({
        kind: row.kind,
        status: row.status,
        verification_level: row.verification_level,
        fact_role: row.fact_role,
        dir_id: row.dir_id,
        locators: row.locators.map((locator) => ({
          source_quote: locator.source_quote,
          located_start: locator.located_start,
          located_end: locator.located_end,
          model_source_start: locator.model_source_start,
          model_source_end: locator.model_source_end,
        })),
      })),
    };
  }

  function projectHomologousBusiness(input: {
    before: POJUSessionState;
    after: POJUSessionState;
    round: {
      turn_result: string | null;
      answer_source: unknown;
    };
  }) {
    const addedFactRows = addedFacts(input.before, input.after);
    const addedConstraintRows = addedConstraints(input.before, input.after);
    return {
      turn_result: input.round.turn_result,
      protection: {
        status: input.after.intake_protection?.status ?? "active",
        invalid_streak: input.after.intake_protection?.invalid_streak ?? 0,
        lockout_count: input.after.intake_protection?.lockout_count ?? 0,
        last_kind: input.after.intake_protection?.last_kind ?? null,
      },
      budget: {
        asked: budgetOf(input.after).asked,
        effective: budgetOf(input.after).effective,
        clarification_rounds: budgetOf(input.after).clarification_rounds,
        remaining_hard_budget:
          input.after.decision_understanding?.budget.remaining_hard_budget ?? null,
        last_sent_need_ids: [
          ...(input.after.decision_understanding?.last_sent_question?.need_ids ?? []),
        ],
        last_sent_dir_ids: [
          ...(input.after.decision_understanding?.last_sent_question?.dir_ids ?? []),
        ],
        last_sent_role_codes: [
          ...(input.after.decision_understanding?.last_sent_question?.fact_role_codes ??
            []),
        ],
        last_sent_question_text:
          input.after.decision_understanding?.last_sent_question?.question_text ?? null,
      },
      added_facts: addedFactRows
        .map((row) => projectAddedFact(row))
        .sort((left, right) => identityKey(left).localeCompare(identityKey(right))),
      added_constraints: addedConstraintRows
        .map((row) => projectAddedConstraint(row))
        .sort((left, right) => identityKey(left).localeCompare(identityKey(right))),
      fact_identity_map: mapDynamicIds(
        addedFactRows.map((row) => ({ ...row, id: row.fact_id })),
        (row) => projectAddedFact(row),
      ).map((row) => row.identity),
      constraint_identity_map: mapDynamicIds(
        addedConstraintRows.map((row) => ({ ...row, id: row.constraint_id })),
        (row) => projectAddedConstraint(row),
      ).map((row) => row.identity),
      pending: projectPending(input.after),
      asr: projectAsr(
        input.round.answer_source as Parameters<typeof projectAsr>[0],
      ),
    };
  }

  async function compareHomologous(input: {
    label: string;
    statement: string;
    semantics: fixture.IndependentInterviewSemantics;
  }) {
    const seed = await ordinaryStart(`sess_r3b1_cmp_${input.label}`, "en");
    const clones = fixture.cloneAndAssertSameSeed(seed);
    const sharedNeedId = input.semantics.selectQuestion
      ? await fixture.pickSharedFormalNeedId({
          session: clones.left,
          statement: input.statement,
          sourceTurnId: `turn_cmp_${input.label}`,
          locale: "en",
        })
      : null;
    if (input.semantics.selectQuestion) assert.ok(sharedNeedId);
    const semantics: fixture.IndependentInterviewSemantics = {
      ...input.semantics,
      selectedNeedId: sharedNeedId,
      preferredNeedId: fixture.DI21_NEED_CONSTRAINTS,
    };
    const lightRound = await fixture.captureLightOrdinary({
      label: `${input.label}_light`,
      session: clones.left,
      statement: input.statement,
      sourceTurnId: `turn_cmp_${input.label}`,
      locale: "en",
      injectOutput: (hook) =>
        fixture.encodeLightInterviewSemantics({
          request: hook.request,
          locale: hook.locale,
          semantics,
        }),
    });
    const legacyRound = await fixture.captureLegacyOrdinary({
      label: `${input.label}_legacy`,
      session: clones.right,
      statement: input.statement,
      sourceTurnId: `turn_cmp_${input.label}`,
      locale: "en",
      injectLegacyOutput: (hook) =>
        fixture.encodeLegacyInterviewSemantics({
          initOnly: false,
          user: hook.user,
          locale: hook.locale,
          semantics,
          previousAssessment: hook.previousAssessment,
        }),
    });
    const lightSession = requireSession(lightRound, `${input.label}_light`);
    const legacySession = requireSession(legacyRound, `${input.label}_legacy`);
    assert.equal(lightRound.constructor_error, null, String(lightRound.constructor_error));
    assert.equal(legacyRound.constructor_error, null, String(legacyRound.constructor_error));
    const lightProjection = projectHomologousBusiness({
      before: clones.left,
      after: lightSession,
      round: lightRound,
    });
    const legacyProjection = projectHomologousBusiness({
      before: clones.right,
      after: legacySession,
      round: legacyRound,
    });
    assert.deepEqual(lightProjection, legacyProjection);
    return {
      lightProjection,
      legacyProjection,
      lightSession,
      legacySession,
      statement: input.statement,
    };
  }

  await check("legacy_and_light_homologous_invalid_unknown_declined_legal_mixed", async () => {
    await compareHomologous({
      label: "invalid",
      statement: "tell me a joke about cats",
      semantics: {
        classification: "off_topic",
        protectionKind: "invalid_off_topic",
        selectQuestion: false,
        changes: [],
        unresolved_aspects: [],
        evidence_summary: "synthetic protection judgment from this turn",
      },
    });
    await compareHomologous({
      label: "unknown",
      statement: fixture.UNKNOWN_WHOLE_QUESTION_ANSWER,
      semantics: {
        classification: "unknown",
        protectionKind: "valid_unknown",
        selectQuestion: true,
        changes: [],
        unresolved_aspects: [],
        evidence_summary: "synthetic protection judgment from this turn",
      },
    });
    await compareHomologous({
      label: "declined",
      statement: fixture.DECLINED_WHOLE_QUESTION_ANSWER,
      semantics: {
        classification: "declined",
        protectionKind: "valid_declined",
        selectQuestion: true,
        changes: [],
        unresolved_aspects: [],
        evidence_summary: "synthetic protection judgment from this turn",
      },
    });
    const legalStatement = "The hard limit is the current review window.";
    await compareHomologous({
      label: "legal",
      statement: legalStatement,
      semantics: {
        classification: "clear_answer",
        protectionKind: "valid_answer",
        selectQuestion: true,
        changes: [
          {
            kind: "constraint",
            source_quote: legalStatement,
            role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
            certainty: "explicit",
            text: legalStatement,
            constraint_category: "financial",
            rigidity: "hard",
          },
        ],
        unresolved_aspects: [],
        evidence_summary: "synthetic protection judgment from this turn",
      },
    });
    const mixedStatement =
      "The hard limit is the review window, and the move date is still unclear.";
    const mixedQuote = "The hard limit is the review window";
    const mixedOffsets = fixture.quoteOffsetsAgainstTrimmed(mixedStatement, mixedQuote);
    const mixed = await compareHomologous({
      label: "mixed",
      statement: mixedStatement,
      semantics: {
        classification: "partial_answer",
        protectionKind: "valid_answer",
        selectQuestion: true,
        changes: [
          {
            kind: "constraint",
            source_quote: mixedQuote,
            role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
            certainty: "explicit",
            text: mixedQuote,
            constraint_category: "time",
            rigidity: "hard",
            ...mixedOffsets,
          },
        ],
        unresolved_aspects: ["move date is still unclear"],
        evidence_summary: "synthetic protection judgment from this turn",
      },
    });
    const lightMixedConstraints = (mixed.lightSession.decision_context?.constraints ?? []).filter(
      (row) => row.source_turn_id === "turn_cmp_mixed",
    );
    const legacyMixedConstraints = (
      mixed.legacySession.decision_context?.constraints ?? []
    ).filter((row) => row.source_turn_id === "turn_cmp_mixed");
    assert.ok(lightMixedConstraints.length >= 1);
    assert.ok(legacyMixedConstraints.length >= 1);
    for (const row of [...lightMixedConstraints, ...legacyMixedConstraints]) {
      assert.equal(row.category, "time");
      assert.equal(row.rigidity, "hard");
    }
    const lightMixedLocator =
      (mixed.lightSession.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === "turn_cmp_mixed",
      )?.interpretation?.writes[0]?.locators[0];
    const legacyMixedLocator =
      (mixed.legacySession.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === "turn_cmp_mixed",
      )?.interpretation?.writes[0]?.locators[0];
    assert.equal(lightMixedLocator?.source_quote, mixedQuote);
    assert.equal(legacyMixedLocator?.source_quote, mixedQuote);
    assert.equal(lightMixedLocator?.located_start, mixedOffsets.source_start);
    assert.equal(legacyMixedLocator?.located_start, mixedOffsets.source_start);
    assert.equal(lightMixedLocator?.located_end, mixedOffsets.source_end);
    assert.equal(legacyMixedLocator?.located_end, mixedOffsets.source_end);

    const tamperedCategory = cloneJson(mixed.lightProjection);
    assert.ok(tamperedCategory.added_constraints[0]);
    tamperedCategory.added_constraints[0]!.category = "financial";
    assert.throws(() => {
      assert.deepEqual(tamperedCategory, mixed.legacyProjection);
    });
    const tamperedLocator = cloneJson(mixed.lightProjection);
    assert.ok(tamperedLocator.asr?.writes[0]?.locators[0]);
    tamperedLocator.asr!.writes[0]!.locators[0]!.source_quote = mixedStatement;
    tamperedLocator.asr!.writes[0]!.locators[0]!.located_end = mixedStatement.length;
    assert.throws(() => {
      assert.deepEqual(tamperedLocator, mixed.legacyProjection);
    });
  });

  await check("r3a_missing_unresolved_aspects_remains_compatible", async () => {
    const start = await ordinaryStart("sess_r3b1_compat", "en");
    const understanding = await fixture.buildUnderstandingFromSession(start);
    const statement = "The hard limit is the current review window.";
    const built = light.buildLightInterviewRequest({
      session: start,
      understanding,
      locale: "en",
      init_only: false,
      current_message: { id: "turn_compat", text: statement },
    });
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error("compat_build_failed");
    const output = fixture.syntheticLightOutput({
      request: built.request,
      statement,
      locale: "en",
      extractConstraint: true,
      askMode: "ask",
    });
    const answer = output.answer as { unresolved_aspects?: unknown };
    assert.equal("unresolved_aspects" in (answer ?? {}), false);
    const parsed = light.parseLightInterviewOutput(output, built.request, start);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) throw new Error("compat_parse_failed");
    assert.deepEqual(parsed.output.answer?.unresolved_aspects ?? [], []);
    const adapted = light.adaptLightInterviewOutput({
      parsed: parsed.output,
      request: built.request,
      session: start,
      understanding,
    });
    assert.equal(adapted.ok, true);
    if (!adapted.ok) throw new Error("compat_adapt_failed");
    const interpretation = adapted.primary.answer_interpretation as {
      unresolved_aspects?: unknown;
    };
    assert.deepEqual(interpretation.unresolved_aspects, []);
  });

  const marcusStart = fixture.firstTurnSession({
    sessionId: "sess_r3b1_marcus",
    statement: fixture.MARCUS_PUBLIC_FIRST,
    sourceTurnId: "turn_marcus_r1",
    locale: "en",
  });
  const marcusLegacy = await fixture.captureLegacyFirstTurn({
    label: "marcus_legacy",
    statement: fixture.MARCUS_PUBLIC_FIRST,
    locale: "en",
    sessionId: "sess_r3b1_marcus",
    sourceTurnId: "turn_marcus_r1",
    session: fixture.cloneSession(marcusStart),
  });
  const marcusLight = await fixture.captureLightFirstTurn({
    label: "marcus_light",
    statement: fixture.MARCUS_PUBLIC_FIRST,
    locale: "en",
    sessionId: "sess_r3b1_marcus",
    sourceTurnId: "turn_marcus_r1",
    session: fixture.cloneSession(marcusStart),
  });
  const zhLegacy = await fixture.captureLegacyFirstTurn({
    label: "zh_legacy",
    statement: fixture.ZH_SHORT_FIRST,
    locale: "zh",
    sessionId: "sess_r3b1_zh_short",
    sourceTurnId: "turn_zh_short",
    session: fixture.firstTurnSession({
      sessionId: "sess_r3b1_zh_short",
      statement: fixture.ZH_SHORT_FIRST,
      sourceTurnId: "turn_zh_short",
      locale: "zh",
    }),
  });
  const zhLight = await fixture.captureLightFirstTurn({
    label: "zh_light",
    statement: fixture.ZH_SHORT_FIRST,
    locale: "zh",
    sessionId: "sess_r3b1_zh_short",
    sourceTurnId: "turn_zh_short",
  });
  const s2Legacy = await fixture.captureLegacyFirstTurn({
    label: "s2_legacy",
    statement: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
    locale: "zh",
    sessionId: "sess_r3b1_s2",
    sourceTurnId: "turn_s2",
    session: fixture.firstTurnSession({
      sessionId: "sess_r3b1_s2",
      statement: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      sourceTurnId: "turn_s2",
      locale: "zh",
    }),
  });
  const s2Light = await fixture.captureLightFirstTurn({
    label: "s2_light",
    statement: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
    locale: "zh",
    sessionId: "sess_r3b1_s2",
    sourceTurnId: "turn_s2",
  });
  const ordinaryBase = await ordinaryStart("sess_r3b1_ordinary_vol", "zh");
  const ordinaryClones = fixture.cloneAndAssertSameSeed(ordinaryBase);
  const ordinaryStatement = "硬限制是当前审查窗口，不能拖过这个月。";
  const ordinaryLegacy = await fixture.captureLegacyOrdinary({
    label: "ordinary_legacy",
    session: ordinaryClones.left,
    statement: ordinaryStatement,
    sourceTurnId: "turn_ordinary",
    locale: "zh",
    extractConstraint: true,
  });
  const ordinaryLight = await fixture.captureLightOrdinary({
    label: "ordinary_light",
    session: ordinaryClones.right,
    statement: ordinaryStatement,
    sourceTurnId: "turn_ordinary",
    locale: "zh",
    extractConstraint: true,
  });

  async function attachBodies(
    legacy: Awaited<ReturnType<typeof fixture.captureLegacyFirstTurn>>,
    lightRound: Awaited<ReturnType<typeof fixture.captureLightFirstTurn>>,
    sessionId: string,
  ) {
    legacy.request_body = await fixture.buildMeasuredResponsesBody({
      messages: legacy.messages,
      sessionId,
    });
    lightRound.request_body = await fixture.buildMeasuredResponsesBody({
      messages: lightRound.messages,
      sessionId,
    });
  }
  await attachBodies(marcusLegacy, marcusLight, "sess_r3b1_marcus");
  await attachBodies(zhLegacy, zhLight, "sess_r3b1_zh_short");
  await attachBodies(s2Legacy, s2Light, "sess_r3b1_s2");
  await attachBodies(ordinaryLegacy, ordinaryLight, "sess_r3b1_ordinary_vol");

  function recordVolume(input: {
    scene: string;
    legacy: Awaited<ReturnType<typeof fixture.captureLegacyFirstTurn>>;
    lightRound: Awaited<ReturnType<typeof fixture.captureLightFirstTurn>>;
  }) {
    const legacyParts = fixture.legacyHistoryAndCurrent(input.legacy.user);
    assert.ok(input.lightRound.request, `${input.scene}_missing_light_request`);
    assert.ok(input.legacy.request_body, `${input.scene}_missing_legacy_body`);
    assert.ok(input.lightRound.request_body, `${input.scene}_missing_light_body`);
    const lightHistory = input.lightRound.request.history;
    const lightCurrent = input.lightRound.request.current_message;
    const legacyMeasure = fixture.measureLogicalFixed({
      instructions: input.legacy.instructions,
      user: input.legacy.user,
      history: legacyParts.history,
      current_message: legacyParts.current_message,
    });
    const lightMeasure = fixture.measureLogicalFixed({
      instructions: input.lightRound.instructions,
      user: input.lightRound.request,
      history: lightHistory,
      current_message: lightCurrent,
    });
    const reduction =
      legacyMeasure.fixed_utf8 === 0
        ? 0
        : ((legacyMeasure.fixed_utf8 - lightMeasure.fixed_utf8) /
            legacyMeasure.fixed_utf8) *
          100;
    const row = {
      scene: input.scene,
      legacy_fixed_utf8: legacyMeasure.fixed_utf8,
      light_fixed_utf8: lightMeasure.fixed_utf8,
      light_instructions_utf8: lightMeasure.instructions_utf8,
      light_user_utf8: lightMeasure.user_utf8,
      fixed_reduction_percent: Number(reduction.toFixed(2)),
      legacy_request_body_utf8: fixture.utf8Bytes(
        JSON.stringify(input.legacy.request_body),
      ),
      light_request_body_utf8: fixture.utf8Bytes(
        JSON.stringify(input.lightRound.request_body),
      ),
    };
    volumeRows.push(row);
    return row;
  }

  function assertVolumeSceneReady(input: {
    scene: string;
    statement: string;
    sessionId: string;
    turnId: string;
    legacy: Awaited<ReturnType<typeof fixture.captureLegacyFirstTurn>>;
    lightRound: Awaited<ReturnType<typeof fixture.captureLightFirstTurn>>;
  }) {
    assert.equal(
      input.legacy.constructor_error,
      null,
      `${input.scene}_legacy:${input.legacy.constructor_error}`,
    );
    assert.equal(
      input.lightRound.constructor_error,
      null,
      `${input.scene}_light:${input.lightRound.constructor_error}`,
    );
    assert.equal(input.legacy.call_count, 1, `${input.scene}_legacy_calls`);
    assert.equal(input.lightRound.call_count, 1, `${input.scene}_light_calls`);
    assert.ok(input.legacy.instructions.length > 0, `${input.scene}_legacy_instructions`);
    assert.ok(input.lightRound.instructions.length > 0, `${input.scene}_light_instructions`);
    assert.ok(input.legacy.messages.length >= 2, `${input.scene}_legacy_messages`);
    assert.ok(input.lightRound.messages.length >= 2, `${input.scene}_light_messages`);
    assert.ok(Object.keys(input.legacy.user).length > 0, `${input.scene}_legacy_user`);
    assert.ok(input.lightRound.request, `${input.scene}_light_request`);
    assert.ok(input.legacy.request_body, `${input.scene}_legacy_body`);
    assert.ok(input.lightRound.request_body, `${input.scene}_light_body`);
    assert.ok(
      fixture.utf8Bytes(JSON.stringify(input.legacy.request_body)) > 2,
      `${input.scene}_legacy_body_bytes`,
    );
    assert.ok(
      fixture.utf8Bytes(JSON.stringify(input.lightRound.request_body)) > 2,
      `${input.scene}_light_body_bytes`,
    );
    assert.equal(input.legacy.statement, input.statement);
    assert.equal(input.lightRound.statement, input.statement);
    assert.equal(input.legacy.session?.session_id, input.sessionId);
    assert.equal(input.lightRound.session?.session_id, input.sessionId);
    assert.equal(input.legacy.request_body?.session_id, input.sessionId);
    assert.equal(input.lightRound.request_body?.session_id, input.sessionId);
    const legacyCurrent = fixture.legacyHistoryAndCurrent(input.legacy.user)
      .current_message as { text?: string; id?: string } | null;
    assert.equal(legacyCurrent?.text, input.statement);
    assert.equal(input.lightRound.request?.current_message.text, input.statement);
    assert.equal(input.lightRound.request?.current_message.id, input.turnId);
    assert.notEqual(JSON.stringify(input.legacy.user), "{}");
    assert.notEqual(JSON.stringify(input.lightRound.user), "{}");
  }

  await check("volume_four_scenes_keep_sixty_percent_and_report_bytes", () => {
    const ready = [
      {
        scene: "marcus_en_first",
        statement: fixture.MARCUS_PUBLIC_FIRST,
        sessionId: "sess_r3b1_marcus",
        turnId: "turn_marcus_r1",
        legacy: marcusLegacy,
        lightRound: marcusLight,
      },
      {
        scene: "zh_short_first",
        statement: fixture.ZH_SHORT_FIRST,
        sessionId: "sess_r3b1_zh_short",
        turnId: "turn_zh_short",
        legacy: zhLegacy,
        lightRound: zhLight,
      },
      {
        scene: "zh_s2_first",
        statement: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
        sessionId: "sess_r3b1_s2",
        turnId: "turn_s2",
        legacy: s2Legacy,
        lightRound: s2Light,
      },
      {
        scene: "zh_ordinary_collecting",
        statement: ordinaryStatement,
        sessionId: "sess_r3b1_ordinary_vol",
        turnId: "turn_ordinary",
        legacy: ordinaryLegacy,
        lightRound: ordinaryLight,
      },
    ];
    const scenes = ready.map((item) => {
      assertVolumeSceneReady(item);
      return recordVolume({
        scene: item.scene,
        legacy: item.legacy,
        lightRound: item.lightRound,
      });
    });
    for (const row of scenes) {
      assert.ok(
        Number(row.fixed_reduction_percent) >= 60,
        `${row.scene}_fixed_reduction:${row.fixed_reduction_percent}`,
      );
      assert.ok(Number(row.legacy_request_body_utf8) > 2, `${row.scene}_legacy_body_utf8`);
      assert.ok(Number(row.light_request_body_utf8) > 2, `${row.scene}_light_body_utf8`);
    }
  });

  await fixture.restoreDi21DateClock();

  console.log("\nVOLUME_TABLE");
  console.log(JSON.stringify(volumeRows, null, 2));
  console.log("NOTE  FU2 increment is the difference versus the prior light-interview instruction bytes recorded by the coordinator baseline.");
  console.log(`\n${passed} passed, ${failed} failed`);
  console.log(
    "LIMITS  synthetic judgments do not prove live-model accuracy for noise or vague language; dedicated clarification replies remain unsupported in this phase.",
  );
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
