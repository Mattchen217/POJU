/**
 * DI21 R3-B2 dedicated / correction / opening light interview — offline acceptance.
 *
 *   node --import tsx scripts/test-di21-light-interview-special-offline.ts
 *
 * Synthetic fixtures only. Uses the real AdaptiveTurn / Primary parser /
 * authorization / DC write chain via primaryQaModel. B1 entry points stay
 * unsupported for dedicated flows. No live model, real storage, or secrets.
 */

import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import type { POJUSessionState } from "../lib/poju/types";

const OFFLINE_BLOCK = "di21_light_interview_special_offline_network_blocked";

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
  remaining: number;
} {
  const understanding = session.decision_understanding;
  if (!understanding?.budget) throw new Error("missing_budget");
  return {
    asked: understanding.budget.session_asked_count,
    effective: understanding.budget.core_effective_answer_rounds ?? 0,
    clarification_rounds: understanding.budget.clarification_rounds ?? 0,
    remaining: understanding.budget.remaining_hard_budget,
  };
}

function addedFacts(before: POJUSessionState, after: POJUSessionState) {
  const beforeIds = new Set(
    (before.decision_context?.reality_facts ?? []).map((row) => row.fact_id),
  );
  return (after.decision_context?.reality_facts ?? []).filter(
    (row) => !beforeIds.has(row.fact_id),
  );
}

function lastRole(session: POJUSessionState): string {
  const role = session.decision_understanding?.last_sent_question?.fact_role_codes?.[0];
  if (!role) throw new Error("missing_last_sent_role");
  return role;
}

function quoteOffsets(statement: string, quote: string) {
  const trimmed = statement.trim();
  const start = trimmed.indexOf(quote);
  if (start < 0) throw new Error("quote_not_in_trimmed_statement");
  return { source_start: start, source_end: start + quote.length };
}

function protectionSnapshot(session: POJUSessionState) {
  return {
    invalid_streak: session.intake_protection?.invalid_streak ?? 0,
    status: session.intake_protection?.status ?? "active",
    last_processed_turn_id: session.intake_protection?.last_processed_turn_id ?? null,
  };
}

function assertUnchangedAuthority(
  before: POJUSessionState,
  after: POJUSessionState,
  label: string,
) {
  assert.deepEqual(
    after.decision_context?.reality_facts ?? [],
    before.decision_context?.reality_facts ?? [],
    `${label}_facts`,
  );
  assert.deepEqual(
    after.decision_context?.constraints ?? [],
    before.decision_context?.constraints ?? [],
    `${label}_constraints`,
  );
  assert.deepEqual(
    after.decision_context?.conflicts ?? [],
    before.decision_context?.conflicts ?? [],
    `${label}_conflicts`,
  );
  assert.deepEqual(
    after.pending_answer_resolution ?? null,
    before.pending_answer_resolution ?? null,
    `${label}_pending_answer`,
  );
  assert.deepEqual(
    after.pending_intake_control ?? null,
    before.pending_intake_control ?? null,
    `${label}_pending_control`,
  );
  assert.equal(
    after.decision_understanding?.budget.session_asked_count,
    before.decision_understanding?.budget.session_asked_count,
    `${label}_asked`,
  );
  assert.equal(
    after.intake_protection?.invalid_streak ?? 0,
    before.intake_protection?.invalid_streak ?? 0,
    `${label}_protection`,
  );
}

async function main() {
  const { installIntakeR6TestGlobals } = await import("./fixtures/test-browser-globals");
  installIntakeR6TestGlobals("dev_r3b2_special");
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
  const special = await import("../lib/poju/decision-intake/light-interview-special");
  const { isActivePendingAnswerResolution } = await import(
    "../lib/poju/decision-intake/pending-answer-resolution"
  );
  const { isActivePendingIntakeControl } = await import(
    "../lib/poju/decision-intake/pending-intake-control"
  );
  const { parsePrimaryQaModelOutput } = await import(
    "../lib/poju/decision-intake/primary-qa-model"
  );
  const { REPORT_INFORMATION_NEEDS } = await import(
    "../lib/poju/decision-intake/report-information-needs.v1"
  );
  const {
    correctableFactIds,
    correctablePriorAnswers,
    extractGroundedProposedDecisionTarget,
  } = await import("../lib/poju/decision-intake/answer-interpretation");
  const { nextPendingControlItem } = await import(
    "../lib/poju/decision-intake/pending-intake-control"
  );
  const {
    bindConflictClarificationToPlan,
    clarificationQuestionText,
    sameFactIdMembership,
  } = await import("../lib/poju/decision-intake/conflict-clarification");
  const { finalizeClarificationClaimsForDurableCommit } = await import(
    "../lib/poju/decision-intake/adaptive-turn"
  );
  const { authorizePendingControlResolution } = await import(
    "../lib/poju/decision-intake/pending-control-resolution"
  );

  await fixture.enableDi21DateClock(fixture.DI21_SYNTH_NOW);
  console.log("DI21 light interview special R3-B2 (offline)\n");

  const callCounts: Record<string, number> = {};
  const volumeRows: Array<Record<string, unknown>> = [];

  await check("b1_entry_still_rejects_dedicated_flows", async () => {
    const base = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_b1_keep",
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const pendingAnswer = await fixture.buildPendingAnswerSession(base);
    const understanding = await fixture.buildUnderstandingFromSession(pendingAnswer);
    const built = light.buildLightInterviewRequest({
      session: pendingAnswer,
      understanding,
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_b1_keep", text: "我目前仍在职。" },
    });
    assert.equal(built.ok, false);
    if (!built.ok) {
      assert.equal(built.status, "unsupported");
      assert.equal(built.reason, "pending_answer");
    }
    const loaded = await light.loadLightInterviewSpecialOfflineEntry();
    assert.equal(typeof loaded.buildLightSpecialInterviewRequest, "function");
  });

  await check("dedicated_priority_matches_adaptive_turn_and_does_not_downgrade", async () => {
    const base = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_priority",
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const pendingControl = await fixture.buildPendingControlSession(base);
    const pendingAnswer = await fixture.buildPendingAnswerSession(base);
    const coexist = fixture.withCoexistingDedicatedFlows(fixture.cloneSession(base));
    const conflictOnly = fixture.withConflictClarification(
      fixture.cloneSession(base),
      "conflict_priority",
      ["fact_conflict_a", "fact_conflict_b"],
    );
    assert.equal(
      special.selectLightSpecialFlow({
        session: coexist,
        init_only: false,
        source_turn_id: "turn_coexist",
      }),
      "conflict_clarification",
    );
    const coexistInbound = fixture.appendUserAuthoredMessage(coexist, {
      statement: "这些都先停在专用流程。",
      sourceTurnId: "turn_coexist",
    });
    const coexistUnderstanding = await fixture.buildUnderstandingFromSession(coexistInbound);
    const coexistBuilt = special.buildLightSpecialInterviewRequest({
      session: coexistInbound,
      understanding: coexistUnderstanding,
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_coexist", text: "这些都先停在专用流程。" },
    });
    assert.equal(coexistBuilt.ok, false);
    if (!coexistBuilt.ok) {
      assert.equal(coexistBuilt.status, "rejected");
      assert.match(coexistBuilt.reason, /conflict_clarification_context_unavailable/);
    }
    const pendingAnswerInbound = fixture.appendUserAuthoredMessage(pendingAnswer, {
      statement: "角色是现状。",
      sourceTurnId: "turn_pending_answer",
    });
    const answerUnderstanding = await fixture.buildUnderstandingFromSession(pendingAnswerInbound);
    const answerBuilt = special.buildLightSpecialInterviewRequest({
      session: pendingAnswerInbound,
      understanding: answerUnderstanding,
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_pending_answer", text: "角色是现状。" },
    });
    assert.equal(answerBuilt.ok, true);
    if (answerBuilt.ok) {
      assert.equal(answerBuilt.flow, "pending_answer");
      assert.equal(answerBuilt.request.special?.mode, "pending_answer");
      assert.equal(answerBuilt.request.inquiry.catalog.length, 0);
    }
    const pendingControlInbound = fixture.appendUserAuthoredMessage(pendingControl, {
      statement: "先保持原主题。",
      sourceTurnId: "turn_pending_control",
    });
    const controlUnderstanding = await fixture.buildUnderstandingFromSession(pendingControlInbound);
    const controlBuilt = special.buildLightSpecialInterviewRequest({
      session: pendingControlInbound,
      understanding: controlUnderstanding,
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_pending_control", text: "先保持原主题。" },
    });
    assert.equal(controlBuilt.ok, true);
    if (controlBuilt.ok) {
      assert.equal(controlBuilt.flow, "pending_control");
      assert.equal(controlBuilt.request.inquiry.catalog.length, 0);
    }
    const conflictInbound = fixture.appendUserAuthoredMessage(conflictOnly, {
      statement: "以第一句为准。",
      sourceTurnId: "turn_conflict_missing",
    });
    const conflictUnderstanding = await fixture.buildUnderstandingFromSession(conflictInbound);
    const conflictBuilt = special.buildLightSpecialInterviewRequest({
      session: conflictInbound,
      understanding: conflictUnderstanding,
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_conflict_missing", text: "以第一句为准。" },
    });
    assert.equal(conflictBuilt.ok, false);
    if (!conflictBuilt.ok) {
      assert.equal(conflictBuilt.reason, "conflict_clarification_context_unavailable");
    }
    const staleConflict = fixture.withConflictClarification(
      fixture.cloneSession(base),
      "conflict_missing_facts",
      ["fact_missing_a", "fact_missing_b"],
    );
    const staleRound = await fixture.captureLightSpecialOrdinary({
      label: "stale_conflict_no_ordinary_write",
      session: staleConflict,
      statement: "硬限制是当前审查窗口。",
      sourceTurnId: "turn_stale_conflict",
      locale: "zh",
    });
    const after = staleRound.session ?? staleConflict;
    assert.equal(
      (after.decision_context?.reality_facts ?? []).filter(
        (row) => row.source_turn_id === "turn_stale_conflict",
      ).length,
      0,
    );
    assert.equal(
      (after.decision_context?.constraints ?? []).filter(
        (row) => row.source_turn_id === "turn_stale_conflict",
      ).length,
      0,
    );
  });

  await check("pending_answer_from_real_vague_then_bind_and_reject_mismatch", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_pending_en",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
    });
    const vagueStatement = "Maybe the review window is the hard limit.";
    const quote = "the review window is the hard limit";
    const vague = await fixture.captureLightOrdinary({
      label: "b1_vague_creates_pending",
      session: start,
      statement: vagueStatement,
      sourceTurnId: "turn_b2_vague",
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
          ...quoteOffsets(vagueStatement, quote),
        },
      ],
    });
    const pendingSession = requireSession(vague, "vague");
    callCounts.pending_create = vague.call_count;
    assert.equal(isActivePendingAnswerResolution(pendingSession.pending_answer_resolution), true);
    const item = pendingSession.pending_answer_resolution!.unresolved_items[0]!;
    const clarifyStatement = "Yes, that window is definite.";
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "pending_explicit",
      session: pendingSession,
      statement: clarifyStatement,
      sourceTurnId: "turn_b2_pending_explicit",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: clarifyStatement,
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          pending_answer_resolution: {
            item_id: item.item_id,
            source_turn_id: item.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "user confirmed the pending window as definite",
          },
        }),
    });
    callCounts.pending_bind = bound.call_count;
    assert.equal(bound.call_count, 1);
    assert.equal(bound.constructor_error, null, String(bound.constructor_error));
    const boundSession = requireSession(bound, "pending_bind");
    assert.equal(isActivePendingAnswerResolution(boundSession.pending_answer_resolution), false);
    const originalStatement = item.source_statement ?? item.text ?? vagueStatement;
    const boundConstraint = (boundSession.decision_context?.constraints ?? []).find(
      (row) =>
        row.source_turn_id === item.source_turn_id &&
        (row.statement === originalStatement || row.statement === vagueStatement || row.statement === quote),
    );
    const boundFact = (boundSession.decision_context?.reality_facts ?? []).find(
      (row) =>
        row.source_turn_id === item.source_turn_id &&
        (row.statement === originalStatement || row.statement === vagueStatement || row.statement === quote),
    );
    assert.ok(boundConstraint, "pending_bind_missing_constraint");
    assert.ok(boundFact, "pending_bind_missing_companion_fact");
    assert.equal(boundConstraint?.statement, boundFact?.statement);
    assert.equal(boundConstraint?.category, "time");
    assert.equal(boundConstraint?.rigidity, "hard");
    assert.equal(boundConstraint?.verification_level, "user_asserted");
    assert.equal(boundConstraint?.user_confirmed, false);
    assert.equal(boundConstraint?.status, "unverified");
    assert.equal((boundConstraint?.related_dir_ids ?? []).includes("DIR-OPT-CONSTRAINTS"), true);
    assert.equal(boundFact?.verification_level, "user_asserted");
    assert.equal(boundFact?.user_confirmed, false);
    assert.equal(boundFact?.status, "unverified");
    assert.equal((boundFact?.fact_roles ?? []).includes("hard_constraint"), true);
    assert.equal((boundFact?.related_dir_ids ?? []).includes("DIR-OPT-CONSTRAINTS"), true);
    const originalAsr = (boundSession.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === item.source_turn_id,
    );
    assert.ok(originalAsr);
    assert.equal(originalAsr?.raw_user_statement, vagueStatement);
    assert.ok(
      (boundSession.messages ?? []).some(
        (row) => row.role === "user" && row.client_id === "turn_b2_pending_explicit",
      ),
    );
    const bindEvent = bound.answer_event as { client_turn_id?: string; notes?: string[] } | null;
    assert.ok(bindEvent);
    assert.equal(bindEvent?.client_turn_id, item.source_turn_id);
    const replayBind = await fixture.captureLightSpecialOrdinary({
      label: "pending_bind_replay",
      session: boundSession,
      statement: clarifyStatement,
      sourceTurnId: "turn_b2_pending_explicit",
      locale: "en",
      appendMessage: false,
    });
    const replaySession = requireSession(replayBind, "pending_bind_replay");
    assert.equal(
      (replaySession.decision_context?.constraints ?? []).filter(
        (row) => row.source_turn_id === item.source_turn_id && row.statement === boundConstraint?.statement,
      ).length,
      1,
    );
    assert.equal(
      (replaySession.decision_context?.reality_facts ?? []).filter(
        (row) => row.source_turn_id === item.source_turn_id && row.statement === boundFact?.statement,
      ).length,
      1,
    );

    const mismatch = await fixture.captureLightSpecialOrdinary({
      label: "pending_wrong_id",
      session: pendingSession,
      statement: clarifyStatement,
      sourceTurnId: "turn_b2_pending_wrong_id",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: clarifyStatement,
          locale: "en",
          pending_answer_resolution: {
            item_id: "wrong_item",
            source_turn_id: item.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "mismatched pending identity",
          },
        }),
    });
    assert.match(String(mismatch.constructor_error), /pending_answer_binding_mismatch|pending_answer_/);
    const mismatchSession = mismatch.session ?? pendingSession;
    assert.equal(isActivePendingAnswerResolution(mismatchSession.pending_answer_resolution), true);

    const wrongRole = await fixture.captureLightSpecialOrdinary({
      label: "pending_wrong_role",
      session: pendingSession,
      statement: "Bind this to a different role.",
      sourceTurnId: "turn_b2_pending_wrong_role",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Bind this to a different role.",
          locale: "en",
          pending_answer_resolution: {
            item_id: item.item_id,
            source_turn_id: item.source_turn_id,
            resolution: "select_role",
            role_code: fixture.DI21_OPTION_ROLE,
            evidence_summary: "unauthorized role selection",
          },
        }),
    });
    assert.ok(wrongRole.constructor_error);

    const cross = await fixture.captureLightSpecialOrdinary({
      label: "pending_cross_source",
      session: pendingSession,
      statement: clarifyStatement,
      sourceTurnId: "turn_b2_pending_cross",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: clarifyStatement,
          locale: "en",
          pending_answer_resolution: {
            item_id: item.item_id,
            source_turn_id: "turn_other_source",
            resolution: "explicit",
            role_code: null,
            evidence_summary: "cross source pending bind",
          },
        }),
    });
    assert.ok(cross.constructor_error);

    const zhStart = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_pending_zh",
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const zhVague = "也许硬限制是当前审查窗口。";
    const zhQuote = "硬限制是当前审查窗口";
    const zhPendingRound = await fixture.captureLightOrdinary({
      label: "zh_vague",
      session: zhStart,
      statement: zhVague,
      sourceTurnId: "turn_b2_zh_vague",
      locale: "zh",
      classification: "vague_answer",
      protectionKind: "valid_uncertain",
      changes: [
        {
          kind: "constraint",
          source_quote: zhQuote,
          role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
          certainty: "unclear",
          text: zhQuote,
          constraint_category: "time",
          rigidity: "hard",
          ...quoteOffsets(zhVague, zhQuote),
        },
      ],
    });
    const zhPending = requireSession(zhPendingRound, "zh_vague");
    assert.equal(isActivePendingAnswerResolution(zhPending.pending_answer_resolution), true);
  });

  await check("pending_control_clarification_writes_only_substantial_answers", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_control",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
    });
    const aspectStatement = "The hard limit depends on something I still need to check.";
    const aspectRound = await fixture.captureLightSpecialOrdinary({
      label: "create_unresolved_aspect",
      session: start,
      statement: aspectStatement,
      sourceTurnId: "turn_b2_aspect",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: aspectStatement,
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          unresolvedAspects: ["the binding time limit is still unchecked"],
          changes: [],
        }),
    });
    const aspectSession = requireSession(aspectRound, "aspect");
    assert.equal(aspectRound.constructor_error, null, String(aspectRound.constructor_error));
    assert.equal(isActivePendingIntakeControl(aspectSession.pending_intake_control), true);
    const emptyClarify = await fixture.captureLightSpecialOrdinary({
      label: "control_empty",
      session: aspectSession,
      statement: "I am still not sure.",
      sourceTurnId: "turn_b2_aspect_empty",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "I am still not sure.",
          locale: "en",
          classification: "vague_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "I am still not sure.",
              role_code_hint: lastRole(aspectSession),
              certainty: "unclear",
              text: "I am still not sure.",
            },
          ],
        }),
    });
    assert.equal(emptyClarify.constructor_error, null, String(emptyClarify.constructor_error));
    const emptySession = requireSession(emptyClarify, "control_empty");
    assert.equal(
      addedFacts(aspectSession, emptySession).length,
      0,
    );
    const substantial = "The written offer expires in three weeks.";
    const clarified = await fixture.captureLightSpecialOrdinary({
      label: "control_substantial",
      session: aspectSession,
      statement: substantial,
      sourceTurnId: "turn_b2_aspect_ok",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: substantial,
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          changes: [
            {
              kind: "reality_fact",
              source_quote: substantial,
              role_code_hint: lastRole(aspectSession),
              certainty: "explicit",
              text: substantial,
            },
          ],
        }),
    });
    const clarifiedSession = requireSession(clarified, "control_substantial");
    assert.equal(clarified.constructor_error, null, String(clarified.constructor_error));
    assert.ok(addedFacts(aspectSession, clarifiedSession).length >= 1);

    let uncertainSession = aspectSession;
    for (let i = 0; i < 3; i += 1) {
      const round = await fixture.captureLightSpecialOrdinary({
        label: `control_uncertain_${i}`,
        session: uncertainSession,
        statement: "I am still not sure.",
        sourceTurnId: `turn_b2_aspect_unc_${i}`,
        locale: "en",
        injectOutput: ({ request }) =>
          fixture.syntheticLightSpecialOutput({
            request,
            statement: "I am still not sure.",
            locale: "en",
            classification: "vague_answer",
            protectionKind: "valid_uncertain",
            changes: [
              {
                kind: "reality_fact",
                source_quote: "I am still not sure.",
                role_code_hint: lastRole(uncertainSession),
                certainty: "unclear",
                text: "I am still not sure.",
              },
            ],
          }),
      });
      assert.equal(round.constructor_error, null, String(round.constructor_error));
      uncertainSession = requireSession(round, `control_uncertain_${i}`);
    }
    const remaining = uncertainSession.pending_intake_control?.items.filter(
      (row) => row.status === "pending" || row.status === "uncertain",
    ) ?? [];
    assert.equal(remaining.length, 0);
  });

  await check("correction_binds_unique_history_and_keeps_old_asr", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_corr_en",
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const r1 = await fixture.captureLightSpecialOrdinary({
      label: "corr_r1",
      session: start,
      statement: "硬限制是当前审查窗口。",
      sourceTurnId: "turn_corr_r1",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "硬限制是当前审查窗口。",
          locale: "zh",
          askMode: "ask",
          preferredNeedId: fixture.DI21_NEED_ON_TABLE,
          changes: [
            {
              kind: "constraint",
              source_quote: "硬限制是当前审查窗口。",
              role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
              certainty: "explicit",
              text: "硬限制是当前审查窗口。",
              constraint_category: "time",
              rigidity: "hard",
            },
          ],
        }),
    });
    assert.equal(r1.constructor_error, null, String(r1.constructor_error));
    assert.ok(r1.session && r1.plan && r1.authorized_question);
    const r1Eligible = (r1.special_request?.inquiry.catalog ?? []).filter(
      (row) => row.formal_selection_eligible,
    );
    if (!(r1.plan.need_ids ?? []).includes(fixture.DI21_NEED_ON_TABLE)) {
      throw new Error(
        `corr_r1_need_unavailable:${JSON.stringify({
          can_ask: r1.special_request?.inquiry.can_ask ?? null,
          must_ask: r1.special_request?.inquiry.must_ask ?? null,
          eligible: r1Eligible.map((row) => row.need_id),
          plan_needs: r1.plan.need_ids ?? [],
          plan_dirs: r1.plan.dir_ids,
          authorization: r1.authorization_result,
        })}`,
      );
    }
    assert.equal((r1.plan.fact_role_codes ?? []).includes(fixture.DI21_OPTION_ROLE), true);
    const attached = await fixture.attachLightSpecialAuthorizedSend({
      round: r1,
      turnId: "turn_corr_r1",
      assistantTurnId: "asst_corr_r1",
      locale: "zh",
      now: fixture.DI21_SYNTH_NOW,
    });
    const r2 = await fixture.captureLightSpecialOrdinary({
      label: "corr_write",
      session: attached.session,
      statement: fixture.CONSEC_R2_OPTION_ANSWER,
      sourceTurnId: "turn_corr_write",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: fixture.CONSEC_R2_OPTION_ANSWER,
          locale: "zh",
          changes: [
            {
              kind: "reality_fact",
              source_quote: fixture.CONSEC_R2_OPTION_ANSWER,
              role_code_hint: fixture.DI21_OPTION_ROLE,
              certainty: "explicit",
              text: fixture.CONSEC_R2_OPTION_ANSWER,
            },
          ],
        }),
    });
    const writtenSession = requireSession(r2, "corr_write");
    assert.equal(r2.constructor_error, null, String(r2.constructor_error));
    const oldFact = (writtenSession.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === "turn_corr_write",
    );
    assert.ok(oldFact);
    assert.equal((oldFact?.fact_roles ?? []).includes("option"), true);
    assert.equal((oldFact?.related_dir_ids ?? []).includes("DIR-OPT-ON-TABLE"), true);
    const oldAsr = (writtenSession.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_corr_write",
    );
    assert.ok(oldAsr);
    assert.equal(
      (oldAsr?.authorized_role_codes ?? []).includes(fixture.DI21_OPTION_ROLE),
      true,
    );
    const priors = correctablePriorAnswers(writtenSession, "turn_corr_apply");
    const prior = priors.find((row) => row.fact_ids.includes(oldFact!.fact_id));
    assert.ok(prior);
    assert.equal(prior?.role_code, fixture.DI21_OPTION_ROLE);
    const uniqueIds = correctableFactIds(
      writtenSession,
      "turn_corr_apply",
      "DIR-OPT-ON-TABLE",
      "option",
    );
    assert.deepEqual(uniqueIds, [oldFact!.fact_id]);
    const uniqueUnderstanding = await fixture.buildUnderstandingFromSession(writtenSession);
    const uniqueInbound = fixture.appendUserAuthoredMessage(writtenSession, {
      statement: "更正：这句话并不在原文里核对。",
      sourceTurnId: "turn_corr_bad_quote",
    });
    const uniqueBuilt = special.buildLightSpecialInterviewRequest({
      session: uniqueInbound,
      understanding: uniqueUnderstanding,
      locale: "zh",
      init_only: false,
      current_message: {
        id: "turn_corr_bad_quote",
        text: "更正：这句话并不在原文里核对。",
      },
    });
    assert.equal(uniqueBuilt.ok, true);
    if (!uniqueBuilt.ok) throw new Error("corr_unique_build");
    const badQuoteFactsBefore = cloneJson(
      uniqueInbound.decision_context?.reality_facts ?? [],
    );
    const badQuote = special.parseLightSpecialInterviewOutput(
      fixture.syntheticLightSpecialOutput({
        request: uniqueBuilt.request,
        statement: "更正：这句话并不在原文里核对。",
        locale: "zh",
        classification: "correction",
        protectionKind: "valid_correction",
        changes: [
          {
            kind: "reality_fact",
            source_quote: "this quote is not in the message",
            role_code_hint: fixture.DI21_OPTION_ROLE,
            certainty: "explicit",
            text: "this quote is not in the message",
          },
        ],
        correction: {
          target_fact_id: oldFact!.fact_id,
          role_code: fixture.DI21_OPTION_ROLE,
        },
      }),
      uniqueBuilt.request,
      uniqueInbound,
      uniqueBuilt.binding,
      uniqueUnderstanding,
    );
    assert.equal(badQuote.ok, false);
    if (!badQuote.ok) {
      assert.equal(badQuote.status, "invalid");
      assert.equal(badQuote.reason, "change_source_quote_unlocated");
    }
    assert.deepEqual(
      uniqueInbound.decision_context?.reality_facts ?? [],
      badQuoteFactsBefore,
    );
    const correctionText = "更正：我手里其实没有可以接受的新工作邀约。";
    const quote = "我手里其实没有可以接受的新工作邀约";
    const corrected = await fixture.captureLightSpecialOrdinary({
      label: "corr_apply",
      session: writtenSession,
      statement: correctionText,
      sourceTurnId: "turn_corr_apply",
      locale: "zh",
      injectOutput: ({ request }) => {
        const listed = (request.correctable_prior_answers ?? []).find((row) =>
          row.fact_ids.includes(oldFact!.fact_id),
        );
        assert.ok(listed);
        return fixture.syntheticLightSpecialOutput({
          request,
          statement: correctionText,
          locale: "zh",
          classification: "correction",
          protectionKind: "valid_correction",
          changes: [
            {
              kind: "reality_fact",
              source_quote: quote,
              role_code_hint: listed!.role_code,
              certainty: "explicit",
              text: quote,
              ...quoteOffsets(correctionText, quote),
            },
          ],
          correction: {
            target_fact_id: oldFact!.fact_id,
            role_code: listed!.role_code,
          },
        });
      },
    });
    const correctedSession = requireSession(corrected, "corr_apply");
    assert.equal(corrected.constructor_error, null, String(corrected.constructor_error));
    const newFact = addedFacts(writtenSession, correctedSession)[0];
    assert.ok(newFact);
    assert.notEqual(newFact.fact_id, oldFact!.fact_id);
    assert.deepEqual(newFact.corrects_fact_ids, [oldFact!.fact_id]);
    const kept = (correctedSession.decision_context?.reality_facts ?? []).find(
      (row) => row.fact_id === oldFact!.fact_id,
    );
    assert.equal(kept?.statement, oldFact!.statement);
    assert.equal(kept?.source_turn_id, oldFact!.source_turn_id);
    assert.ok(
      (correctedSession.intake_answer_sources ?? []).some(
        (row) =>
          row.source_turn_id === "turn_corr_write" &&
          row.raw_user_statement === fixture.CONSEC_R2_OPTION_ANSWER,
      ),
    );
    const supersededUnderstanding = await fixture.buildUnderstandingFromSession(correctedSession);
    const supersededInbound = fixture.appendUserAuthoredMessage(correctedSession, {
      statement: "再更正一次原先那条选项。",
      sourceTurnId: "turn_corr_superseded",
    });
    const supersededBuilt = special.buildLightSpecialInterviewRequest({
      session: supersededInbound,
      understanding: supersededUnderstanding,
      locale: "zh",
      init_only: false,
      current_message: {
        id: "turn_corr_superseded",
        text: "再更正一次原先那条选项。",
      },
    });
    assert.equal(supersededBuilt.ok, true);
    if (supersededBuilt.ok) {
      const superseded = special.parseLightSpecialInterviewOutput(
        fixture.syntheticLightSpecialOutput({
          request: supersededBuilt.request,
          statement: "再更正一次原先那条选项。",
          locale: "zh",
          classification: "correction",
          protectionKind: "valid_correction",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "原先那条选项",
              role_code_hint: fixture.DI21_OPTION_ROLE,
              certainty: "explicit",
              text: "原先那条选项",
              ...quoteOffsets("再更正一次原先那条选项。", "原先那条选项"),
            },
          ],
          correction: {
            target_fact_id: oldFact!.fact_id,
            role_code: fixture.DI21_OPTION_ROLE,
          },
        }),
        supersededBuilt.request,
        supersededInbound,
        supersededBuilt.binding,
        supersededUnderstanding,
      );
      assert.equal(superseded.ok, false);
      if (!superseded.ok) {
        assert.equal(superseded.status, "rejected");
        assert.equal(superseded.reason, "correction_target_superseded");
      }
    }

    const marcusOpening = await fixture.captureLightSpecialOpening({
      label: "corr_open_marcus",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_corr_marcus",
      sourceTurnId: "turn_corr_open_marcus",
    });
    assert.equal(marcusOpening.opening_decision, "accept:usable");
    const zhOpening = await fixture.captureLightSpecialOpening({
      label: "corr_open_zh",
      statement: fixture.ZH_SHORT_FIRST,
      locale: "zh",
      sessionId: "sess_r3b2_corr_zh",
      sourceTurnId: "turn_corr_open_zh",
    });
    assert.equal(zhOpening.opening_decision, "accept:usable");
  });

  await check("correction_negatives_reject_without_batch_or_forged_quotes", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_corr_neg",
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const r1 = await fixture.captureLightSpecialOrdinary({
      label: "neg_r1",
      session: start,
      statement: "硬限制是当前审查窗口。",
      sourceTurnId: "turn_neg_r1",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "硬限制是当前审查窗口。",
          locale: "zh",
          askMode: "ask",
          preferredNeedId: fixture.DI21_NEED_ON_TABLE,
          changes: [
            {
              kind: "constraint",
              source_quote: "硬限制是当前审查窗口。",
              role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
              certainty: "explicit",
              text: "硬限制是当前审查窗口。",
              constraint_category: "time",
              rigidity: "hard",
            },
          ],
        }),
    });
    assert.ok(r1.session && r1.plan && r1.authorized_question);
    if (!(r1.plan.need_ids ?? []).includes(fixture.DI21_NEED_ON_TABLE)) {
      throw new Error("neg_r1_need_unavailable");
    }
    const attached = await fixture.attachLightSpecialAuthorizedSend({
      round: r1,
      turnId: "turn_neg_r1",
      assistantTurnId: "asst_neg_r1",
      locale: "zh",
    });
    const first = fixture.CONSEC_R2_OPTION_ANSWER;
    const written = await fixture.captureLightSpecialOrdinary({
      label: "neg_write",
      session: attached.session,
      statement: first,
      sourceTurnId: "turn_neg_write",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: first,
          locale: "zh",
          changes: [
            {
              kind: "reality_fact",
              source_quote: first,
              role_code_hint: fixture.DI21_OPTION_ROLE,
              certainty: "explicit",
              text: first,
            },
          ],
        }),
    });
    const writtenSession = requireSession(written, "neg_write");
    const second = "我也可以继续留在现在的公司。";
    const written2 = await fixture.captureLightSpecialOrdinary({
      label: "neg_write2",
      session: writtenSession,
      statement: second,
      sourceTurnId: "turn_neg_write2",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: second,
          locale: "zh",
          changes: [
            {
              kind: "reality_fact",
              source_quote: second,
              role_code_hint: fixture.DI21_OPTION_ROLE,
              certainty: "explicit",
              text: second,
            },
          ],
        }),
    });
    const multiSession = requireSession(written2, "neg_write2");
    const sameRoleFacts = (multiSession.decision_context?.reality_facts ?? []).filter(
      (row) =>
        (row.fact_roles ?? []).includes("option") &&
        (row.related_dir_ids ?? []).includes("DIR-OPT-ON-TABLE") &&
        row.source_turn_id !== "turn_neg_corr_multi",
    );
    assert.ok(sameRoleFacts.length >= 2);
    const target = sameRoleFacts[0]!;
    const targetAsr = (multiSession.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === target.source_turn_id,
    );
    assert.ok(targetAsr);
    assert.equal((targetAsr?.authorized_role_codes ?? []).includes(fixture.DI21_OPTION_ROLE), true);
    assert.equal((target.related_dir_ids ?? []).includes("DIR-OPT-ON-TABLE"), true);
    assert.equal((target.fact_roles ?? []).includes("option"), true);
    assert.equal(
      (multiSession.decision_context?.reality_facts ?? []).some((row) =>
        (row.corrects_fact_ids ?? []).includes(target.fact_id),
      ),
      false,
    );
    const multiIds = correctableFactIds(
      multiSession,
      "turn_neg_corr_multi",
      "DIR-OPT-ON-TABLE",
      "option",
    );
    assert.ok(multiIds.length > 1);
    assert.equal(multiIds.includes(target.fact_id), true);
    const understanding = await fixture.buildUnderstandingFromSession(multiSession);
    const inbound = fixture.appendUserAuthoredMessage(multiSession, {
      statement: "更正：新邀约其实已经撤回。",
      sourceTurnId: "turn_neg_corr_multi",
    });
    const built = special.buildLightSpecialInterviewRequest({
      session: inbound,
      understanding: await fixture.buildUnderstandingFromSession(inbound),
      locale: "zh",
      init_only: false,
      current_message: {
        id: "turn_neg_corr_multi",
        text: "更正：新邀约其实已经撤回。",
      },
    });
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error("corr_neg_build");
    const parsed = special.parseLightSpecialInterviewOutput(
      fixture.syntheticLightSpecialOutput({
        request: built.request,
        statement: "更正：新邀约其实已经撤回。",
        locale: "zh",
        classification: "correction",
        protectionKind: "valid_correction",
        changes: [
          {
            kind: "reality_fact",
            source_quote: "新邀约其实已经撤回",
            role_code_hint: fixture.DI21_OPTION_ROLE,
            certainty: "explicit",
            text: "新邀约其实已经撤回",
            ...quoteOffsets("更正：新邀约其实已经撤回。", "新邀约其实已经撤回"),
          },
        ],
        correction: {
          target_fact_id: target.fact_id,
          role_code: fixture.DI21_OPTION_ROLE,
        },
      }),
      built.request,
      inbound,
      built.binding,
      understanding,
    );
    assert.equal(parsed.ok, false);
    if (!parsed.ok) {
      assert.equal(parsed.status, "unsupported");
      assert.equal(parsed.reason, "correction_multiple_targets");
    }

    const uniqueStart = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_corr_forged",
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const uniqueR1 = await fixture.captureLightSpecialOrdinary({
      label: "forged_r1",
      session: uniqueStart,
      statement: "硬限制是当前审查窗口。",
      sourceTurnId: "turn_forged_r1",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "硬限制是当前审查窗口。",
          locale: "zh",
          askMode: "ask",
          preferredNeedId: fixture.DI21_NEED_ON_TABLE,
          changes: [
            {
              kind: "constraint",
              source_quote: "硬限制是当前审查窗口。",
              role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
              certainty: "explicit",
              text: "硬限制是当前审查窗口。",
              constraint_category: "time",
              rigidity: "hard",
            },
          ],
        }),
    });
    assert.ok(uniqueR1.session && uniqueR1.plan && uniqueR1.authorized_question);
    if (!(uniqueR1.plan.need_ids ?? []).includes(fixture.DI21_NEED_ON_TABLE)) {
      throw new Error("forged_r1_need_unavailable");
    }
    const uniqueAttached = await fixture.attachLightSpecialAuthorizedSend({
      round: uniqueR1,
      turnId: "turn_forged_r1",
      assistantTurnId: "asst_forged_r1",
      locale: "zh",
    });
    const uniqueWritten = await fixture.captureLightSpecialOrdinary({
      label: "forged_write",
      session: uniqueAttached.session,
      statement: fixture.CONSEC_R2_OPTION_ANSWER,
      sourceTurnId: "turn_forged_write",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: fixture.CONSEC_R2_OPTION_ANSWER,
          locale: "zh",
          changes: [
            {
              kind: "reality_fact",
              source_quote: fixture.CONSEC_R2_OPTION_ANSWER,
              role_code_hint: fixture.DI21_OPTION_ROLE,
              certainty: "explicit",
              text: fixture.CONSEC_R2_OPTION_ANSWER,
            },
          ],
        }),
    });
    const uniqueWrittenSession = requireSession(uniqueWritten, "forged_write");
    const uniqueOldFact = (uniqueWrittenSession.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === "turn_forged_write",
    );
    assert.ok(uniqueOldFact);
    const uniqueCorrText = "更正：我手里其实没有可以接受的新工作邀约。";
    const uniqueQuote = "我手里其实没有可以接受的新工作邀约";
    const uniqueCorrInbound = fixture.appendUserAuthoredMessage(uniqueWrittenSession, {
      statement: uniqueCorrText,
      sourceTurnId: "turn_forged_corr",
    });
    const uniqueCorrUnderstanding = await fixture.buildUnderstandingFromSession(
      uniqueCorrInbound,
    );
    const uniqueCorrBuilt = special.buildLightSpecialInterviewRequest({
      session: uniqueCorrInbound,
      understanding: uniqueCorrUnderstanding,
      locale: "zh",
      init_only: false,
      current_message: {
        id: "turn_forged_corr",
        text: uniqueCorrText,
      },
    });
    assert.equal(uniqueCorrBuilt.ok, true);
    if (!uniqueCorrBuilt.ok) throw new Error("forged_unique_build");
    const legalCorrection = fixture.syntheticLightSpecialOutput({
      request: uniqueCorrBuilt.request,
      statement: uniqueCorrText,
      locale: "zh",
      classification: "correction",
      protectionKind: "valid_correction",
      changes: [
        {
          kind: "reality_fact",
          source_quote: uniqueQuote,
          role_code_hint: fixture.DI21_OPTION_ROLE,
          certainty: "explicit",
          text: uniqueQuote,
          ...quoteOffsets(uniqueCorrText, uniqueQuote),
        },
      ],
      correction: {
        target_fact_id: uniqueOldFact!.fact_id,
        role_code: fixture.DI21_OPTION_ROLE,
      },
    });
    const legalParsed = special.parseLightSpecialInterviewOutput(
      legalCorrection,
      uniqueCorrBuilt.request,
      uniqueCorrInbound,
      uniqueCorrBuilt.binding,
      uniqueCorrUnderstanding,
    );
    assert.equal(legalParsed.ok, true);
    const forgedOutput = cloneJson(legalCorrection);
    const forgedCorrection = forgedOutput.correction;
    assert.ok(
      forgedCorrection &&
        typeof forgedCorrection === "object" &&
        !Array.isArray(forgedCorrection) &&
        "target_fact_id" in forgedCorrection,
    );
    forgedCorrection.target_fact_id = "fact_forged";
    const forgedFactsBefore = cloneJson(
      uniqueCorrInbound.decision_context?.reality_facts ?? [],
    );
    const forged = special.parseLightSpecialInterviewOutput(
      forgedOutput,
      uniqueCorrBuilt.request,
      uniqueCorrInbound,
      uniqueCorrBuilt.binding,
      uniqueCorrUnderstanding,
    );
    assert.equal(forged.ok, false);
    if (!forged.ok) {
      assert.equal(forged.status, "rejected");
      assert.equal(forged.reason, "correction_target_missing");
    }
    assert.deepEqual(
      uniqueCorrInbound.decision_context?.reality_facts ?? [],
      forgedFactsBefore,
    );

    const other = cloneJson(inbound);
    other.session_id = "sess_other";
    const cross = special.parseLightSpecialInterviewOutput(
      fixture.syntheticLightSpecialOutput({
        request: built.request,
        statement: "更正：新邀约其实已经撤回。",
        locale: "zh",
        classification: "correction",
        protectionKind: "valid_correction",
        correction: {
          target_fact_id: target.fact_id,
          role_code: fixture.DI21_OPTION_ROLE,
        },
      }),
      built.request,
      other,
      built.binding,
      understanding,
    );
    assert.equal(cross.ok, false);
    if (!cross.ok) assert.equal(cross.reason, "stale_session");
  });

  await check("conflict_from_real_statements_then_explicit_select_only", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_conflict",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which options are actually available right now?",
    });
    const first = "I can stay at the current company.";
    const write = await fixture.captureLightSpecialOrdinary({
      label: "conflict_first",
      session: start,
      statement: first,
      sourceTurnId: "turn_cf_first",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: first,
          locale: "en",
          changes: [
            {
              kind: "reality_fact",
              source_quote: first,
              role_code_hint: lastRole(start),
              certainty: "explicit",
              text: first,
            },
          ],
        }),
    });
    const afterFirst = requireSession(write, "conflict_first");
    const second = "I cannot stay; the only real option is the Austin offer.";
    const contradicted = await fixture.captureLightSpecialOrdinary({
      label: "conflict_second",
      session: afterFirst,
      statement: second,
      sourceTurnId: "turn_cf_second",
      locale: "en",
      injectOutput: ({ request }) => {
        const lastDirs = new Set(request.last_question?.dir_ids ?? []);
        const associated = request.inquiry.catalog.find((row) => {
          if (!row.formal_selection_eligible) return false;
          const need = REPORT_INFORMATION_NEEDS.find((item) => item.need_id === row.need_id);
          return (need?.dir_ids ?? []).some((dirId) => lastDirs.has(dirId));
        });
        return fixture.syntheticLightSpecialOutput({
          request,
          statement: second,
          locale: "en",
          classification: "contradiction",
          protectionKind: "valid_answer",
          askMode: "ask",
          preferredNeedId: associated?.need_id ?? fixture.DI21_NEED_CONSTRAINTS,
          changes: [
            {
              kind: "reality_fact",
              source_quote: second,
              role_code_hint: lastRole(afterFirst),
              certainty: "explicit",
              text: second,
            },
          ],
        });
      },
    });
    const conflictSession = requireSession(contradicted, "conflict_second");
    assert.equal(contradicted.constructor_error, null, String(contradicted.constructor_error));
    const open = (conflictSession.decision_context?.conflicts ?? []).filter(
      (row) => row.state === "open",
    );
    assert.ok(open.length >= 1);
    const conflict = open[0]!;
    const conflictDirs = new Set(
      conflict.fact_ids.flatMap((factId) => {
        const fact = (conflictSession.decision_context?.reality_facts ?? []).find(
          (row) => row.fact_id === factId,
        );
        return fact?.related_dir_ids ?? [];
      }),
    );
    const plan = contradicted.plan;
    const eligible = (contradicted.special_request?.inquiry.catalog ?? []).filter(
      (row) => row.formal_selection_eligible,
    );
    const planDirs = plan?.dir_ids ?? [];
    const dirMatch = planDirs.some((dirId) => conflictDirs.has(dirId));
    if (!plan || !dirMatch) {
      throw new Error(
        `conflict_plan_unmatched:${JSON.stringify({
          can_ask: contradicted.special_request?.inquiry.can_ask ?? null,
          must_ask: contradicted.special_request?.inquiry.must_ask ?? null,
          eligible_need_ids: eligible.map((row) => row.need_id),
          plan_need_ids: plan?.need_ids ?? [],
          plan_dir_ids: planDirs,
          conflict_dir_ids: [...conflictDirs],
          authorization_result: contradicted.authorization_result,
          planner_block: contradicted.turn_result,
          persist_error: contradicted.persist_error,
        })}`,
      );
    }
    const boundPlan = bindConflictClarificationToPlan(conflictSession, plan);
    assert.equal(boundPlan.conflict_clarification?.conflict_id, conflict.conflict_id);
    assert.equal(
      sameFactIdMembership(boundPlan.conflict_clarification?.fact_ids ?? [], conflict.fact_ids),
      true,
    );
    assert.equal(boundPlan.collection_mode, "clarification");
    const conflictFacts = conflict.fact_ids
      .map((id) =>
        (conflictSession.decision_context?.reality_facts ?? []).find((row) => row.fact_id === id),
      )
      .filter((row): row is NonNullable<typeof row> => Boolean(row));
    assert.equal(boundPlan.question_text, clarificationQuestionText(conflictFacts));
    const attached = await fixture.attachLightSpecialAuthorizedSend({
      round: {
        session: conflictSession,
        plan: boundPlan,
        authorized_question: boundPlan.question_text,
        response_text: contradicted.response_text,
        suggested_replies: contradicted.suggested_replies,
      },
      turnId: "turn_cf_second",
      assistantTurnId: "asst_cf_second",
      locale: "en",
    });
    const sentSession = attached.session;
    const sent = sentSession.decision_understanding?.last_sent_question?.conflict_clarification;
    assert.ok(sent);
    assert.equal(sent!.conflict_id, conflict.conflict_id);
    const finalized = finalizeClarificationClaimsForDurableCommit(
      sentSession,
      fixture.DI21_SYNTH_NOW,
    );
    const claimsAfter = finalized.decision_understanding?.budget.clarification_claims ?? [];
    const confirmed = claimsAfter.filter(
      (row) => row.plan_id === boundPlan.plan_id && row.status === "confirmed",
    );
    assert.equal(confirmed.length, 1);
    const finalizedAgain = finalizeClarificationClaimsForDurableCommit(
      finalized,
      fixture.DI21_SYNTH_NOW,
    );
    assert.equal(
      (finalizedAgain.decision_understanding?.budget.clarification_claims ?? []).filter(
        (row) => row.plan_id === boundPlan.plan_id && row.status === "confirmed",
      ).length,
      1,
    );
    const targetFact = sent!.fact_ids[0]!;
    const selected = await fixture.captureLightSpecialOrdinary({
      label: "conflict_select",
      session: finalized,
      statement: "The first statement is the accurate one.",
      sourceTurnId: "turn_cf_select",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "The first statement is the accurate one.",
          locale: "en",
          conflict_clarification_resolution: {
            conflict_id: sent!.conflict_id,
            resolution: "select_fact",
            selected_fact_id: targetFact,
            intent_certainty: "explicit",
            evidence_summary: "user explicitly chose the first recorded statement",
          },
        }),
    });
    const selectedSession = requireSession(selected, "conflict_select");
    assert.equal(selected.constructor_error, null, String(selected.constructor_error));
    const resolved = (selectedSession.decision_context?.conflicts ?? []).find(
      (row) => row.conflict_id === sent!.conflict_id,
    );
    assert.equal(resolved?.state, "clarified");

    const replay = await fixture.captureLightSpecialOrdinary({
      label: "conflict_replay",
      session: selectedSession,
      statement: "The first statement is the accurate one.",
      sourceTurnId: "turn_cf_select",
      locale: "en",
      appendMessage: false,
    });
    assert.equal(replay.call_count, 0);

    const ambiguous = await fixture.captureLightSpecialOrdinary({
      label: "conflict_ambiguous",
      session: finalized,
      statement: "I am not sure which one is right.",
      sourceTurnId: "turn_cf_ambiguous",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "I am not sure which one is right.",
          locale: "en",
          classification: "vague_answer",
          protectionKind: "valid_uncertain",
          unresolvedAspects: ["which recorded statement is accurate is still unclear"],
          conflict_clarification_resolution: {
            conflict_id: sent!.conflict_id,
            resolution: "uncertain",
            selected_fact_id: null,
            intent_certainty: "ambiguous",
            evidence_summary: "user did not choose a fact",
          },
        }),
    });
    assert.equal(ambiguous.constructor_error, null, String(ambiguous.constructor_error));
    const ambiguousSession = requireSession(ambiguous, "conflict_ambiguous");
    const still = (ambiguousSession.decision_context?.conflicts ?? []).find(
      (row) => row.conflict_id === sent!.conflict_id,
    );
    assert.equal(still?.state, "open");

    const unauthorized = await fixture.captureLightSpecialOrdinary({
      label: "conflict_unauthorized",
      session: finalized,
      statement: "Use a fact that was never in this conflict.",
      sourceTurnId: "turn_cf_unauth",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Use a fact that was never in this conflict.",
          locale: "en",
          conflict_clarification_resolution: {
            conflict_id: sent!.conflict_id,
            resolution: "select_fact",
            selected_fact_id: "fact_not_authorized",
            intent_certainty: "explicit",
            evidence_summary: "selected an unauthorized fact",
          },
        }),
    });
    assert.ok(unauthorized.constructor_error);
  });

  await check("goal_change_two_step_confirm_decline_revise_and_stale_revision", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_goal",
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const beforeDc = start.decision_context?.version ?? 0;
    const beforeBp = start.decision_blueprint?.blueprint_version ?? 0;
    const propose = "我想改成决定是否现在就搬去奥斯汀。";
    const quote = "是否现在就搬去奥斯汀";
    const proposed = await fixture.captureLightSpecialOrdinary({
      label: "goal_propose",
      session: start,
      statement: propose,
      sourceTurnId: "turn_goal_propose",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: propose,
          locale: "zh",
          classification: "goal_change",
          protectionKind: "valid_answer",
          goal_change_target_quote: quote,
        }),
    });
    const proposedSession = requireSession(proposed, "goal_propose");
    assert.equal(proposed.constructor_error, null, String(proposed.constructor_error));
    assert.equal(isActivePendingIntakeControl(proposedSession.pending_intake_control), true);
    assert.equal(
      proposedSession.pending_intake_control?.items[0]?.proposed_decision_target,
      quote,
    );
    assert.equal(proposedSession.decision_context?.definition?.decision_question, start.decision_context?.definition?.decision_question);
    assert.equal(proposedSession.decision_blueprint?.blueprint_version, beforeBp);

    const missing = await fixture.captureLightSpecialOrdinary({
      label: "goal_missing_target",
      session: start,
      statement: "我想换一个目标，但还没说清楚。",
      sourceTurnId: "turn_goal_missing",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "我想换一个目标，但还没说清楚。",
          locale: "zh",
          classification: "goal_change",
          protectionKind: "valid_uncertain",
          goal_change_target_quote: null,
        }),
    });
    const missingSession = requireSession(missing, "goal_missing");
    assert.equal(isActivePendingIntakeControl(missingSession.pending_intake_control), true);
    assert.equal(
      missingSession.pending_intake_control?.items[0]?.proposed_decision_target ?? null,
      null,
    );
    const waitQuote = "是否先把房贷再评估一遍";
    const waited = await fixture.captureLightSpecialOrdinary({
      label: "goal_wait_target",
      session: missingSession,
      statement: waitQuote,
      sourceTurnId: "turn_goal_wait",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: waitQuote,
          locale: "zh",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          goal_change_target_quote: waitQuote,
        }),
    });
    const waitedSession = requireSession(waited, "goal_wait");
    assert.equal(waitedSession.pending_intake_control?.items[0]?.proposed_decision_target, waitQuote);

    const accepted = await fixture.captureLightSpecialOrdinary({
      label: "goal_accept",
      session: proposedSession,
      statement: "确认更换决策目标。",
      sourceTurnId: "turn_goal_accept",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "确认更换决策目标。",
          locale: "zh",
          pending_control_resolution: {
            control_id: proposedSession.pending_intake_control!.items[0]!.item_id,
            control_kind: "goal_change",
            resolution: "accept",
            intent_certainty: "explicit",
            evidence_summary: "user explicitly accepted the proposed goal",
          },
        }),
    });
    const acceptedSession = requireSession(accepted, "goal_accept");
    assert.equal(accepted.constructor_error, null, String(accepted.constructor_error));
    assert.notEqual(
      acceptedSession.decision_blueprint?.blueprint_version,
      beforeBp,
    );
    assert.ok((acceptedSession.decision_context?.version ?? 0) >= beforeDc);

    const declined = await fixture.captureLightSpecialOrdinary({
      label: "goal_decline",
      session: proposedSession,
      statement: "保持原来的决策目标。",
      sourceTurnId: "turn_goal_decline",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "保持原来的决策目标。",
          locale: "zh",
          pending_control_resolution: {
            control_id: proposedSession.pending_intake_control!.items[0]!.item_id,
            control_kind: "goal_change",
            resolution: "decline",
            intent_certainty: "explicit",
            evidence_summary: "user declined the proposed goal",
          },
        }),
    });
    const declinedSession = requireSession(declined, "goal_decline");
    assert.equal(
      declinedSession.decision_context?.definition?.decision_question,
      start.decision_context?.definition?.decision_question,
    );

    const revisedQuote = "是否先谈妥搬迁补偿再决定";
    const originalItem = proposedSession.pending_intake_control!.items[0]!;
    const reviseJudgment = {
      control_id: originalItem.item_id,
      control_kind: "goal_change" as const,
      resolution: "revise" as const,
      intent_certainty: "explicit" as const,
      evidence_summary: "user revised the proposed goal",
    };
    assert.equal(
      authorizePendingControlResolution(reviseJudgment, {
        item_id: originalItem.item_id,
        kind: "goal_change",
      }),
      "revise",
    );
    const grounded = extractGroundedProposedDecisionTarget(
      {
        classification: "goal_change",
        extracted_items: [],
        unresolved_aspects: [],
        explanation: "revise",
        goal_change_target_quote: revisedQuote,
      },
      revisedQuote,
    );
    assert.equal(grounded.proposed_decision_target, revisedQuote);
    const revised = await fixture.captureLightSpecialOrdinary({
      label: "goal_revise",
      session: proposedSession,
      statement: revisedQuote,
      sourceTurnId: "turn_goal_revise",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: revisedQuote,
          locale: "zh",
          goal_change_target_quote: revisedQuote,
          pending_control_resolution: reviseJudgment,
        }),
    });
    const revisedSession = requireSession(revised, "goal_revise");
    assert.equal(revised.constructor_error, null, String(revised.constructor_error));
    const adaptedQuote = (
      revised.adapted as {
        answer_interpretation?: { goal_change_target_quote?: string | null };
      } | null
    )?.answer_interpretation?.goal_change_target_quote;
    assert.equal(adaptedQuote, revisedQuote);
    assert.equal(revised.persist_error, "pending_intake_control_goal_change_revised");
    const nextItem = nextPendingControlItem(revisedSession.pending_intake_control!);
    assert.ok(nextItem);
    assert.notEqual(nextItem!.item_id, originalItem.item_id);
    assert.equal((nextItem!.proposal_revision ?? 1), (originalItem.proposal_revision ?? 1) + 1);
    assert.equal(
      nextItem!.proposal_origin_item_id ?? nextItem!.item_id,
      originalItem.proposal_origin_item_id ?? originalItem.item_id,
    );
    assert.equal(nextItem!.target_source_turn_id, "turn_goal_revise");
    assert.equal(nextItem!.source_turn_id, originalItem.source_turn_id);
    assert.equal(nextItem!.proposed_decision_target, revisedQuote);
    assert.equal(
      revisedSession.decision_context?.definition?.decision_question,
      start.decision_context?.definition?.decision_question,
    );
    assert.equal(revisedSession.decision_blueprint?.blueprint_version, beforeBp);

    const unresolvedStatement = "我想改，但还没说清楚新目标。";
    const unresolved = await fixture.captureLightSpecialOrdinary({
      label: "goal_revise_unquoted",
      session: proposedSession,
      statement: unresolvedStatement,
      sourceTurnId: "turn_goal_revise_unquoted",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: unresolvedStatement,
          locale: "zh",
          goal_change_target_quote: null,
          pending_control_resolution: {
            control_id: originalItem.item_id,
            control_kind: "goal_change",
            resolution: "revise",
            intent_certainty: "explicit",
            evidence_summary: "user asked to revise without a reliable target quote",
          },
        }),
    });
    const unresolvedSession = requireSession(unresolved, "goal_revise_unquoted");
    assert.equal(
      unresolvedSession.pending_intake_control?.items[0]?.proposed_decision_target,
      originalItem.proposed_decision_target,
    );
    assert.equal(
      unresolvedSession.pending_intake_control?.items[0]?.item_id,
      originalItem.item_id,
    );
    assert.equal(
      unresolvedSession.decision_blueprint?.blueprint_version,
      beforeBp,
    );
    assert.notEqual(
      unresolved.persist_error,
      "pending_intake_control_goal_change_revised",
    );
    const staleConfirm = await fixture.captureLightSpecialOrdinary({
      label: "goal_stale_revision",
      session: revisedSession,
      statement: "确认更换决策目标。",
      sourceTurnId: "turn_goal_stale",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "确认更换决策目标。",
          locale: "zh",
          pending_control_resolution: {
            control_id: proposedSession.pending_intake_control!.items[0]!.item_id,
            control_kind: "goal_change",
            resolution: "accept",
            intent_certainty: "explicit",
            evidence_summary: "stale revision confirmation",
          },
        }),
    });
    const staleSession = staleConfirm.session ?? revisedSession;
    assert.equal(
      staleSession.decision_context?.definition?.decision_question,
      start.decision_context?.definition?.decision_question,
    );
    const reconfirm = await fixture.captureLightSpecialOrdinary({
      label: "goal_reconfirm",
      session: revisedSession,
      statement: "确认更换决策目标。",
      sourceTurnId: "turn_goal_reconfirm",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "确认更换决策目标。",
          locale: "zh",
          pending_control_resolution: {
            control_id: nextPendingControlItem(revisedSession.pending_intake_control!)!.item_id,
            control_kind: "goal_change",
            resolution: "accept",
            intent_certainty: "explicit",
            evidence_summary: "user confirmed the revised goal",
          },
        }),
    });
    const reconfirmSession = requireSession(reconfirm, "goal_reconfirm");
    assert.notEqual(
      reconfirmSession.decision_blueprint?.blueprint_version,
      beforeBp,
    );
  });

  await check("invalid_opening_isolated_and_valid_opening_starts_clean", async () => {
    const gibberish = "@@@@####!!!!";
    const gibberishRound = await fixture.captureLightSpecialOpening({
      label: "open_unusable",
      statement: gibberish,
      locale: "en",
      sessionId: "sess_r3b2_open_bad",
      sourceTurnId: "turn_open_bad",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: gibberish,
          locale: "en",
          opening: {
            disposition: "unusable",
            evidence_summary: "opening cannot form a decision question",
          },
        }),
    });
    callCounts.opening_unusable = gibberishRound.call_count;
    assert.equal(gibberishRound.opening_decision, "discard:unusable");
    const discarded = requireSession(gibberishRound, "open_unusable");
    assert.equal(discarded.decision_context ?? null, null);
    assert.equal(
      (discarded.messages ?? []).some((row) => row.content === gibberish),
      true,
    );
    assert.notEqual(discarded.original_question, gibberish);

    const unrelated = await fixture.captureLightSpecialOpening({
      label: "open_off_topic",
      statement: "What is the weather in Lisbon today?",
      locale: "en",
      sessionId: "sess_r3b2_open_off",
      sourceTurnId: "turn_open_off",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "What is the weather in Lisbon today?",
          locale: "en",
          opening: {
            disposition: "off_topic",
            evidence_summary: "opening is unrelated to a decision",
          },
        }),
    });
    assert.equal(unrelated.opening_decision, "discard:off_topic");

    const structural = await fixture.captureLightSpecialOpening({
      label: "open_structural",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_open_struct",
      sourceTurnId: "turn_open_struct",
      injectOutput: ({ request }) => ({
        ...fixture.syntheticLightSpecialOutput({
          request,
          statement: fixture.MARCUS_PUBLIC_FIRST,
          locale: "en",
        }),
        opening: null,
      }),
    });
    assert.equal(structural.opening_decision?.startsWith("reject:"), true);
    const structuralSession = requireSession(structural, "open_structural");
    assert.equal(structuralSession.intake_protection?.invalid_streak ?? 0, 0);

    const lockedStart = fixture.firstTurnSession({
      sessionId: "sess_r3b2_open_lock",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sourceTurnId: "turn_open_lock",
    });
    lockedStart.intake_protection = {
      invalid_streak: 3,
      lockout_count: 1,
      lockout_started_at: fixture.DI21_SYNTH_NOW,
      lockout_until: "2026-12-11T10:10:00.000Z",
      session_expires_at: "2026-12-12T10:00:00.000Z",
      status: "locked",
    };
    const locked = await fixture.captureLightSpecialOpening({
      label: "open_locked",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_open_lock",
      sourceTurnId: "turn_open_lock",
      session: lockedStart,
    });
    assert.equal(locked.call_count, 0);
    assert.equal(locked.opening_decision, "preblock:locked");

    const replayStart = requireSession(gibberishRound, "replay_base");
    const replay = await fixture.captureLightSpecialOpening({
      label: "open_replay",
      statement: gibberish,
      locale: "en",
      sessionId: "sess_r3b2_open_bad",
      sourceTurnId: "turn_open_bad",
      session: replayStart,
    });
    assert.equal(replay.call_count, 0);
    assert.equal(replay.opening_decision, "preblock:already_processed");

    const nextStart = fixture.appendUserAuthoredMessage(discarded, {
      statement: fixture.MARCUS_PUBLIC_FIRST,
      sourceTurnId: "turn_open_valid_after",
    });
    nextStart.original_question = fixture.MARCUS_PUBLIC_FIRST;
    const restoredStash = fixture.restoreLightSpecialOpeningStash(
      fixture.serializeLightSpecialOpeningStash(
        gibberishRound.opening_stash ?? fixture.emptyLightSpecialOpeningStash("sess_r3b2_open_bad"),
      ),
    );
    assert.ok(restoredStash);
    assert.deepEqual(restoredStash?.rejected_turn_ids, ["turn_open_bad"]);
    const validAfter = await fixture.captureLightSpecialOpening({
      label: "open_valid_after",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_open_bad",
      sourceTurnId: "turn_open_valid_after",
      session: nextStart,
      openingStash: restoredStash,
    });
    const validSession = requireSession(validAfter, "open_valid_after");
    assert.equal(validAfter.opening_decision, "accept:usable");
    assert.ok(validSession.decision_context);
    assert.equal(validSession.intake_protection?.invalid_streak ?? 0, 0);
    assert.equal(validSession.intake_protection?.status ?? "active", "active");
    const leaked = (session: POJUSessionState, turnId: string) => {
      const facts = (session.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === turnId,
      );
      const constraints = (session.decision_context?.constraints ?? []).some(
        (row) => row.source_turn_id === turnId,
      );
      const definition = JSON.stringify(session.decision_context?.definition ?? {});
      const blueprint = JSON.stringify(session.decision_blueprint ?? {});
      const versions = JSON.stringify(session.decision_context_versions ?? []);
      const evidence = JSON.stringify(validAfter.special_request?.evidence ?? []);
      return (
        facts ||
        constraints ||
        definition.includes(turnId) ||
        blueprint.includes(turnId) ||
        versions.includes(turnId) ||
        evidence.includes(turnId)
      );
    };
    assert.equal(leaked(validSession, "turn_open_bad"), false);
    assert.equal(
      (validSession.decision_context?.reality_facts ?? []).some(
        (row) => row.statement === gibberish || row.source_turn_id === "turn_open_bad",
      ),
      false,
    );
    assert.ok(
      (validSession.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === "turn_open_valid_after",
      ),
    );
    assert.equal(
      (validSession.messages ?? []).some((row) => row.content === gibberish),
      true,
    );
    const restoredBad = (validSession.messages ?? []).find(
      (row) => row.client_id === "turn_open_bad",
    );
    assert.equal(restoredBad?.content, gibberish);
    assert.notEqual(restoredBad?.is_rejected, true);

    const sameTextStart = fixture.firstTurnSession({
      sessionId: "sess_r3b2_open_same_text",
      statement: gibberish,
      locale: "en",
      sourceTurnId: "turn_same_a",
    });
    const sameTextDiscard = await fixture.captureLightSpecialOpening({
      label: "open_same_text_a",
      statement: gibberish,
      locale: "en",
      sessionId: "sess_r3b2_open_same_text",
      sourceTurnId: "turn_same_a",
      session: sameTextStart,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: gibberish,
          locale: "en",
          opening: {
            disposition: "unusable",
            evidence_summary: "opening cannot form a decision question",
          },
        }),
    });
    const sameDiscarded = requireSession(sameTextDiscard, "open_same_text_a");
    const sameTextDup = fixture.appendUserAuthoredMessage(sameDiscarded, {
      statement: gibberish,
      sourceTurnId: "turn_same_b",
    });
    const sameTextValid = fixture.appendUserAuthoredMessage(sameTextDup, {
      statement: fixture.MARCUS_PUBLIC_FIRST,
      sourceTurnId: "turn_same_valid",
    });
    sameTextValid.original_question = fixture.MARCUS_PUBLIC_FIRST;
    const sameTextAfter = await fixture.captureLightSpecialOpening({
      label: "open_same_text_after",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_open_same_text",
      sourceTurnId: "turn_same_valid",
      session: sameTextValid,
      openingStash: sameTextDiscard.opening_stash,
    });
    const sameTextSession = requireSession(sameTextAfter, "open_same_text_after");
    assert.equal(sameTextAfter.opening_decision, "accept:usable");
    assert.equal(
      (sameTextSession.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === "turn_same_a",
      ),
      false,
    );
    assert.equal(
      (sameTextSession.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === "turn_same_b",
      ),
      true,
    );

    const acceptedReplay = await fixture.captureLightSpecialOpening({
      label: "open_accept_replay",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_open_bad",
      sourceTurnId: "turn_open_valid_after",
      session: validSession,
      openingStash: validAfter.opening_stash,
    });
    assert.equal(acceptedReplay.call_count, 0);
    assert.equal(acceptedReplay.opening_decision, "preblock:existing_dc");
    assert.deepEqual(
      acceptedReplay.session?.decision_context ?? null,
      validSession.decision_context ?? null,
    );

    const existingDc = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_open_existing_dc",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
    });
    const existingDcOpening = await fixture.captureLightSpecialOpening({
      label: "open_existing_dc",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_open_existing_dc",
      sourceTurnId: "turn_open_existing_dc",
      session: existingDc,
    });
    assert.equal(existingDcOpening.call_count, 0);
    assert.equal(existingDcOpening.opening_decision, "preblock:existing_dc");
    assert.equal(
      existingDcOpening.session?.decision_context?.context_id,
      existingDc.decision_context?.context_id,
    );

    const parserReject = await fixture.captureLightSpecialOpening({
      label: "open_primary_parser_reject",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_open_parser",
      sourceTurnId: "turn_open_parser",
      injectOutput: ({ request }) => ({
        ...fixture.syntheticLightSpecialOutput({
          request,
          statement: fixture.MARCUS_PUBLIC_FIRST,
          locale: "en",
        }),
        reply: '{"ok":true,"note":"usable opening reply"}',
      }),
    });
    assert.equal(parserReject.opening_decision?.startsWith("reject:"), true);
    assert.equal(parserReject.session?.decision_context ?? null, null);

    const persistFail = await fixture.captureLightSpecialOpening({
      label: "open_seed_persist_fail",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_open_persist",
      sourceTurnId: "turn_open_persist",
      seedPersistFail: true,
    });
    assert.notEqual(persistFail.opening_decision, "accept:usable");
    assert.equal(persistFail.session?.decision_context ?? null, null);
  });

  await check("opening_usable_requires_real_proofs_and_rejected_ids_stay_isolated", async () => {
    const proofSession = fixture.firstTurnSession({
      sessionId: "sess_r3b2_fu2_proof",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sourceTurnId: "turn_fu2_proof",
    });
    const usableOutput = {
      opening: {
        disposition: "usable" as const,
        evidence_summary: "opening is a usable decision question",
      },
    };
    const completeProofs = {
      session: proofSession,
      source_turn_id: "turn_fu2_proof",
      now: fixture.DI21_SYNTH_NOW,
      model_output: usableOutput,
      bootstrap_ok: true,
      primary_parse_ok: true,
      persist_ok: true,
      business_ok: true,
      formal_question_required: true,
      authorized_plan_ok: true,
    };
    const accepted = special.decideLightSpecialOpeningCommit(completeProofs);
    assert.equal(accepted.action, "accept");
    for (const key of [
      "bootstrap_ok",
      "primary_parse_ok",
      "persist_ok",
      "business_ok",
      "formal_question_required",
      "authorized_plan_ok",
    ] as const) {
      const incomplete = { ...completeProofs } as Record<string, unknown>;
      delete incomplete[key];
      const missing = special.decideLightSpecialOpeningCommit(
        incomplete as typeof completeProofs,
      );
      assert.equal(missing.action, "reject");
      if (missing.action === "reject") {
        assert.equal(missing.reason, `opening_proof_missing:${key}`);
      }
    }
    const missingPlan = special.decideLightSpecialOpeningCommit({
      ...completeProofs,
      authorized_plan_ok: false,
    });
    assert.equal(missingPlan.action, "reject");
    if (missingPlan.action === "reject") {
      assert.equal(missingPlan.reason, "formal_question_missing");
    }

    const gibberish = "@@@@####!!!!";
    const rejectedA = await fixture.captureLightSpecialOpening({
      label: "fu2_open_reject_a",
      statement: gibberish,
      locale: "en",
      sessionId: "sess_r3b2_fu2_resume",
      sourceTurnId: "turn_fu2_reject_a",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: gibberish,
          locale: "en",
          opening: {
            disposition: "unusable",
            evidence_summary: "opening cannot form a decision question",
          },
        }),
    });
    assert.equal(rejectedA.opening_decision, "discard:unusable");
    const discardedA = requireSession(rejectedA, "fu2_open_reject_a");
    const nextB = fixture.appendUserAuthoredMessage(discardedA, {
      statement: fixture.MARCUS_PUBLIC_FIRST,
      sourceTurnId: "turn_fu2_valid_b",
    });
    nextB.original_question = fixture.MARCUS_PUBLIC_FIRST;

    const missingRecord = await fixture.captureLightSpecialOpening({
      label: "fu2_open_missing_record",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_fu2_resume",
      sourceTurnId: "turn_fu2_valid_b",
      session: nextB,
    });
    assert.equal(missingRecord.call_count, 0);
    assert.equal(missingRecord.opening_decision, "reject:opening_rejected_record_missing");
    assert.equal(missingRecord.session?.decision_context ?? null, null);

    const damagedRecord = await fixture.captureLightSpecialOpening({
      label: "fu2_open_damaged_record",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_fu2_resume",
      sourceTurnId: "turn_fu2_valid_b",
      session: nextB,
      openingStash: "{not-json",
    });
    assert.equal(damagedRecord.call_count, 0);
    assert.equal(damagedRecord.opening_decision, "reject:opening_rejected_record_damaged");

    const crossRecord = await fixture.captureLightSpecialOpening({
      label: "fu2_open_cross_record",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_fu2_resume",
      sourceTurnId: "turn_fu2_valid_b",
      session: nextB,
      openingStash: {
        session_id: "sess_other",
        rejected_turn_ids: ["turn_fu2_reject_a"],
      },
    });
    assert.equal(crossRecord.call_count, 0);
    assert.equal(crossRecord.opening_decision, "reject:opening_rejected_record_cross_session");

    const omittedRecord = await fixture.captureLightSpecialOpening({
      label: "fu2_open_omitted_id",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_fu2_resume",
      sourceTurnId: "turn_fu2_valid_b",
      session: nextB,
      openingStash: {
        session_id: "sess_r3b2_fu2_resume",
        rejected_turn_ids: [],
      },
    });
    assert.equal(omittedRecord.call_count, 0);
    assert.equal(omittedRecord.opening_decision, "reject:opening_rejected_record_omits_known_id");

    const restoredA = fixture.restoreLightSpecialOpeningStash(
      fixture.serializeLightSpecialOpeningStash(
        rejectedA.opening_stash ?? fixture.emptyLightSpecialOpeningStash("sess_r3b2_fu2_resume"),
      ),
    );
    assert.ok(restoredA);
    const validB = await fixture.captureLightSpecialOpening({
      label: "fu2_open_valid_b",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_fu2_resume",
      sourceTurnId: "turn_fu2_valid_b",
      session: nextB,
      openingStash: restoredA,
    });
    const validBSession = requireSession(validB, "fu2_open_valid_b");
    assert.equal(validB.opening_decision, "accept:usable");
    assert.equal(
      (validBSession.messages ?? []).some((row) => row.client_id === "turn_fu2_reject_a"),
      true,
    );
    assert.equal(
      (validBSession.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === "turn_fu2_reject_a" || row.statement === gibberish,
      ),
      false,
    );
    assert.equal(
      JSON.stringify(validBSession.decision_blueprint ?? {}).includes("turn_fu2_reject_a"),
      false,
    );
    assert.equal(
      JSON.stringify(validBSession.decision_context?.definition ?? {}).includes("turn_fu2_reject_a"),
      false,
    );
    assert.equal(
      (validBSession.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === "turn_fu2_valid_b",
      ),
      true,
    );

    const rejectedA2 = await fixture.captureLightSpecialOpening({
      label: "fu2_open_reject_a2",
      statement: gibberish,
      locale: "en",
      sessionId: "sess_r3b2_fu2_ab",
      sourceTurnId: "turn_fu2_a2",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: gibberish,
          locale: "en",
          opening: {
            disposition: "unusable",
            evidence_summary: "opening cannot form a decision question",
          },
        }),
    });
    const discardedA2 = requireSession(rejectedA2, "fu2_open_reject_a2");
    const afterA2 = fixture.appendUserAuthoredMessage(discardedA2, {
      statement: "What is the weather in Lisbon today?",
      sourceTurnId: "turn_fu2_b2",
    });
    const rejectedB2 = await fixture.captureLightSpecialOpening({
      label: "fu2_open_reject_b2",
      statement: "What is the weather in Lisbon today?",
      locale: "en",
      sessionId: "sess_r3b2_fu2_ab",
      sourceTurnId: "turn_fu2_b2",
      session: afterA2,
      openingStash: rejectedA2.opening_stash,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "What is the weather in Lisbon today?",
          locale: "en",
          opening: {
            disposition: "off_topic",
            evidence_summary: "opening is unrelated to a decision",
          },
        }),
    });
    assert.equal(rejectedB2.opening_decision, "discard:off_topic");
    assert.deepEqual(
      rejectedB2.opening_stash?.rejected_turn_ids,
      ["turn_fu2_a2", "turn_fu2_b2"],
    );
    const discardedB2 = requireSession(rejectedB2, "fu2_open_reject_b2");
    assert.equal(discardedB2.intake_protection?.status, "locked");
    const lockedReuse = await fixture.captureLightSpecialOpening({
      label: "fu2_open_reuse_rejected_id_locked",
      statement: gibberish,
      locale: "en",
      sessionId: "sess_r3b2_fu2_ab",
      sourceTurnId: "turn_fu2_a2",
      session: discardedB2,
      openingStash: rejectedB2.opening_stash,
    });
    assert.equal(lockedReuse.call_count, 0);
    assert.equal(lockedReuse.opening_decision, "preblock:locked");

    const snapshotSession = cloneJson(discardedB2);
    const snapshotStash = cloneJson(rejectedB2.opening_stash);
    const lockoutUntil = snapshotSession.intake_protection?.lockout_until;
    const sessionExpiresAt = snapshotSession.intake_protection?.session_expires_at;
    const lockoutCountAfterRejects = snapshotSession.intake_protection?.lockout_count ?? 0;
    if (!lockoutUntil || !sessionExpiresAt) {
      throw new Error("fu2_lockout_window_missing");
    }
    const afterExpiryMs = Date.parse(lockoutUntil) + 1;
    if (!Number.isFinite(afterExpiryMs) || afterExpiryMs >= Date.parse(sessionExpiresAt)) {
      throw new Error("fu2_lockout_expiry_not_before_session_expiry");
    }
    const afterExpiry = new Date(afterExpiryMs).toISOString();
    try {
      await fixture.setDi21DateClock(afterExpiry);

      const reusedRejected = await fixture.captureLightSpecialOpening({
        label: "fu2_open_reuse_rejected_id",
        statement: gibberish,
        locale: "en",
        sessionId: "sess_r3b2_fu2_ab",
        sourceTurnId: "turn_fu2_a2",
        session: cloneJson(snapshotSession),
        openingStash: cloneJson(snapshotStash),
        now: afterExpiry,
      });
      assert.equal(reusedRejected.call_count, 0);
      assert.equal(
        reusedRejected.opening_decision,
        "reject:opening_rejected_turn_cannot_seed",
      );
      assert.deepEqual(reusedRejected.session, snapshotSession);
      assert.deepEqual(reusedRejected.opening_stash, snapshotStash);

      const afterPartialC = fixture.appendUserAuthoredMessage(cloneJson(snapshotSession), {
        statement: fixture.MARCUS_PUBLIC_FIRST,
        sourceTurnId: "turn_fu2_c2",
        timestamp: afterExpiry,
      });
      afterPartialC.original_question = fixture.MARCUS_PUBLIC_FIRST;
      const partialRecordC = await fixture.captureLightSpecialOpening({
        label: "fu2_open_partial_record_c",
        statement: fixture.MARCUS_PUBLIC_FIRST,
        locale: "en",
        sessionId: "sess_r3b2_fu2_ab",
        sourceTurnId: "turn_fu2_c2",
        session: afterPartialC,
        openingStash: {
          session_id: snapshotSession.session_id,
          rejected_turn_ids: ["turn_fu2_b2"],
        },
        now: afterExpiry,
      });
      assert.equal(partialRecordC.call_count, 0);
      assert.deepEqual(partialRecordC.persist_keys, []);
      assert.equal(
        partialRecordC.opening_decision,
        "reject:opening_rejected_record_omits_known_id",
      );
      assert.deepEqual(partialRecordC.session, afterPartialC);
      assert.equal(partialRecordC.session?.decision_context ?? null, null);

      const afterB2 = fixture.appendUserAuthoredMessage(cloneJson(snapshotSession), {
        statement: fixture.MARCUS_PUBLIC_FIRST,
        sourceTurnId: "turn_fu2_c2",
        timestamp: afterExpiry,
      });
      afterB2.original_question = fixture.MARCUS_PUBLIC_FIRST;
      const validC = await fixture.captureLightSpecialOpening({
        label: "fu2_open_valid_c",
        statement: fixture.MARCUS_PUBLIC_FIRST,
        locale: "en",
        sessionId: "sess_r3b2_fu2_ab",
        sourceTurnId: "turn_fu2_c2",
        session: afterB2,
        openingStash: cloneJson(snapshotStash),
        now: afterExpiry,
      });
      const validCSession = requireSession(validC, "fu2_open_valid_c");
      assert.equal(validC.opening_decision, "accept:usable");
      assert.equal(validC.call_count, 1);
      assert.equal(
        (validCSession.messages ?? []).some((row) => row.client_id === "turn_fu2_a2"),
        true,
      );
      assert.equal(
        (validCSession.messages ?? []).some((row) => row.client_id === "turn_fu2_b2"),
        true,
      );
      for (const turnId of ["turn_fu2_a2", "turn_fu2_b2"]) {
        assert.equal(
          (validCSession.decision_context?.reality_facts ?? []).some(
            (row) => row.source_turn_id === turnId,
          ),
          false,
        );
        assert.equal(JSON.stringify(validCSession.decision_blueprint ?? {}).includes(turnId), false);
        assert.equal(
          JSON.stringify(validCSession.decision_context?.definition ?? {}).includes(turnId),
          false,
        );
      }
      assert.equal(
        (validCSession.decision_context?.reality_facts ?? []).some(
          (row) => row.source_turn_id === "turn_fu2_c2",
        ),
        true,
      );
      assert.equal(validCSession.intake_protection?.status ?? "active", "active");
      assert.equal(validCSession.intake_protection?.invalid_streak ?? 0, 0);
      assert.equal(
        validCSession.intake_protection?.lockout_count ?? 0,
        lockoutCountAfterRejects,
      );
    } finally {
      await fixture.setDi21DateClock(fixture.DI21_SYNTH_NOW);
    }

    const sameTextA = await fixture.captureLightSpecialOpening({
      label: "fu2_open_same_text_a",
      statement: gibberish,
      locale: "en",
      sessionId: "sess_r3b2_fu2_same",
      sourceTurnId: "turn_fu2_same_a",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: gibberish,
          locale: "en",
          opening: {
            disposition: "unusable",
            evidence_summary: "opening cannot form a decision question",
          },
        }),
    });
    const sameDiscarded = requireSession(sameTextA, "fu2_open_same_text_a");
    const sameNext = fixture.appendUserAuthoredMessage(sameDiscarded, {
      statement: gibberish,
      sourceTurnId: "turn_fu2_same_b",
    });
    sameNext.original_question = gibberish;
    const sameReplay = await fixture.captureLightSpecialOpening({
      label: "fu2_open_same_text_b",
      statement: gibberish,
      locale: "en",
      sessionId: "sess_r3b2_fu2_same",
      sourceTurnId: "turn_fu2_same_b",
      session: sameNext,
      openingStash: sameTextA.opening_stash,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: gibberish,
          locale: "en",
          opening: {
            disposition: "usable",
            evidence_summary: "same text with a new legal turn id",
          },
        }),
    });
    assert.notEqual(
      sameReplay.opening_decision,
      "reject:opening_rejected_turn_cannot_seed",
    );
  });

  await check("stale_binding_and_persist_failure_do_not_report_success", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_stale",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
    });
    const understanding = await fixture.buildUnderstandingFromSession(start);
    const inbound = fixture.appendUserAuthoredMessage(start, {
      statement: "The hard limit is the review window.",
      sourceTurnId: "turn_stale_bind",
    });
    const built = special.buildLightSpecialInterviewRequest({
      session: inbound,
      understanding,
      locale: "en",
      init_only: false,
      current_message: {
        id: "turn_stale_bind",
        text: "The hard limit is the review window.",
      },
    });
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error("stale_build");
    const originalLast = inbound.decision_understanding?.last_sent_question ?? null;
    assert.ok(originalLast?.plan_id);
    assert.equal(built.binding.sent_plan_id, originalLast.plan_id);
    const output = fixture.syntheticLightSpecialOutput({
      request: built.request,
      statement: "The hard limit is the review window.",
      locale: "en",
    });
    const bindingSnapshot = cloneJson(built.binding);
    const inboundSnapshot = cloneJson(inbound);
    const legal = special.parseLightSpecialInterviewOutput(
      output,
      built.request,
      inbound,
      built.binding,
      understanding,
    );
    assert.equal(legal.ok, true);
    const mutated = fixture.bumpDecisionContextVersion(inbound);
    const stale = special.parseLightSpecialInterviewOutput(
      output,
      built.request,
      mutated,
      built.binding,
      understanding,
    );
    assert.equal(stale.ok, false);
    if (!stale.ok) assert.equal(stale.reason, "stale_dc");

    const sessionMut = cloneJson(inbound);
    sessionMut.session_id = "sess_changed";
    const staleSession = special.parseLightSpecialInterviewOutput(
      output,
      built.request,
      sessionMut,
      built.binding,
      understanding,
    );
    assert.equal(staleSession.ok, false);

    const turnMut = cloneJson(built.request);
    turnMut.current_message = { id: "turn_other", text: built.request.current_message.text };
    const staleTurn = special.parseLightSpecialInterviewOutput(
      output,
      turnMut,
      inbound,
      built.binding,
      understanding,
    );
    assert.equal(staleTurn.ok, false);
    if (!staleTurn.ok) {
      assert.equal(staleTurn.status, "rejected");
      assert.equal(staleTurn.reason, "stale_current_message");
    }

    assert.equal(legal.ok, true);
    if (!legal.ok) throw new Error("stale_legal_parse");

    const planMutA = cloneJson(inbound);
    assert.ok(planMutA.decision_understanding?.last_sent_question?.plan_id);
    planMutA.decision_understanding.last_sent_question = {
      ...planMutA.decision_understanding.last_sent_question,
      plan_id: "plan_changed",
    };
    const staleParseA = special.parseLightSpecialInterviewOutput(
      output,
      built.request,
      planMutA,
      built.binding,
      understanding,
    );
    assert.equal(staleParseA.ok, false);
    if (!staleParseA.ok) {
      assert.equal(staleParseA.status, "rejected");
      assert.equal(staleParseA.reason, "stale_understanding_plan");
    }
    const staleAdaptA = special.adaptLightSpecialInterviewOutput({
      parsed: legal.output,
      request: built.request,
      session: planMutA,
      understanding,
      binding: built.binding,
    });
    assert.equal(staleAdaptA.ok, false);
    if (!staleAdaptA.ok) {
      assert.equal(staleAdaptA.status, "rejected");
      assert.equal(staleAdaptA.reason, "stale_understanding_plan");
    }

    const planMutB = cloneJson(inbound);
    assert.ok(planMutB.decision_understanding?.last_sent_question?.plan_id);
    planMutB.decision_understanding.last_sent_question = {
      ...planMutB.decision_understanding.last_sent_question,
      plan_id: "plan_changed",
    };
    const understandingB = cloneJson(understanding);
    assert.ok(understandingB.last_sent_question?.plan_id);
    understandingB.last_sent_question = {
      ...understandingB.last_sent_question,
      plan_id: "plan_changed",
    };
    const staleParseB = special.parseLightSpecialInterviewOutput(
      output,
      built.request,
      planMutB,
      built.binding,
      understandingB,
    );
    assert.equal(staleParseB.ok, false);
    if (!staleParseB.ok) {
      assert.equal(staleParseB.status, "rejected");
      assert.equal(staleParseB.reason, "stale_plan");
    }
    const staleAdaptB = special.adaptLightSpecialInterviewOutput({
      parsed: legal.output,
      request: built.request,
      session: planMutB,
      understanding: understandingB,
      binding: built.binding,
    });
    assert.equal(staleAdaptB.ok, false);
    if (!staleAdaptB.ok) {
      assert.equal(staleAdaptB.status, "rejected");
      assert.equal(staleAdaptB.reason, "stale_plan");
    }

    const missingPlanC = cloneJson(inbound);
    assert.ok(missingPlanC.decision_understanding);
    missingPlanC.decision_understanding.last_sent_question = null;
    const staleParseC = special.parseLightSpecialInterviewOutput(
      output,
      built.request,
      missingPlanC,
      built.binding,
      understanding,
    );
    assert.equal(staleParseC.ok, false);
    if (!staleParseC.ok) {
      assert.equal(staleParseC.status, "rejected");
      assert.equal(staleParseC.reason, "stale_understanding_plan");
    }
    const staleAdaptC = special.adaptLightSpecialInterviewOutput({
      parsed: legal.output,
      request: built.request,
      session: missingPlanC,
      understanding,
      binding: built.binding,
    });
    assert.equal(staleAdaptC.ok, false);
    if (!staleAdaptC.ok) {
      assert.equal(staleAdaptC.status, "rejected");
      assert.equal(staleAdaptC.reason, "stale_understanding_plan");
    }

    const missingPlanD = cloneJson(inbound);
    assert.ok(missingPlanD.decision_understanding);
    missingPlanD.decision_understanding.last_sent_question = null;
    const understandingD = cloneJson(understanding);
    understandingD.last_sent_question = null;
    const staleParseD = special.parseLightSpecialInterviewOutput(
      output,
      built.request,
      missingPlanD,
      built.binding,
      understandingD,
    );
    assert.equal(staleParseD.ok, false);
    if (!staleParseD.ok) {
      assert.equal(staleParseD.status, "rejected");
      assert.equal(staleParseD.reason, "stale_plan");
    }
    const staleAdaptD = special.adaptLightSpecialInterviewOutput({
      parsed: legal.output,
      request: built.request,
      session: missingPlanD,
      understanding: understandingD,
      binding: built.binding,
    });
    assert.equal(staleAdaptD.ok, false);
    if (!staleAdaptD.ok) {
      assert.equal(staleAdaptD.status, "rejected");
      assert.equal(staleAdaptD.reason, "stale_plan");
    }
    assert.deepEqual(built.binding, bindingSnapshot);
    assert.deepEqual(
      inbound.decision_understanding?.last_sent_question,
      inboundSnapshot.decision_understanding?.last_sent_question,
    );
    assert.equal(
      (inbound.decision_context?.reality_facts ?? []).length,
      (inboundSnapshot.decision_context?.reality_facts ?? []).length,
    );
    assert.equal(inbound.pending_answer_resolution ?? null, inboundSnapshot.pending_answer_resolution ?? null);
    assert.equal(
      inbound.decision_understanding?.budget.session_asked_count,
      inboundSnapshot.decision_understanding?.budget.session_asked_count,
    );
    assert.equal(
      inbound.intake_protection?.invalid_streak ?? 0,
      inboundSnapshot.intake_protection?.invalid_streak ?? 0,
    );

    const isolated = fixture.createIsolatedMemoryPersist();
    isolated.failNext = true;
    const failed = await fixture.captureLightSpecialOrdinary({
      label: "persist_fail",
      session: start,
      statement: "The hard limit is the review window.",
      sourceTurnId: "turn_persist_fail",
      locale: "en",
      persist: isolated.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "The hard limit is the review window.",
          locale: "en",
          changes: [
            {
              kind: "constraint",
              source_quote: "The hard limit is the review window.",
              role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
              certainty: "explicit",
              text: "The hard limit is the review window.",
              constraint_category: "time",
              rigidity: "hard",
            },
          ],
        }),
    });
    assert.notEqual(failed.turn_result, "planned");
    assert.ok(failed.persist_error || failed.constructor_error);
  });

  await check("invalid_dedicated_reply_does_not_resolve_or_spend_success_budget", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_protect",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
    });
    const pending = await fixture.buildPendingAnswerSession(start);
    const before = budgetOf(pending);
    const invalid = await fixture.captureLightSpecialOrdinary({
      label: "pending_invalid",
      session: pending,
      statement: "What is the weather today?",
      sourceTurnId: "turn_pending_invalid",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "What is the weather today?",
          locale: "en",
          classification: "off_topic",
          protectionKind: "invalid_off_topic",
        }),
    });
    assert.equal(invalid.constructor_error, null, String(invalid.constructor_error));
    const after = requireSession(invalid, "pending_invalid");
    assert.equal(isActivePendingAnswerResolution(after.pending_answer_resolution), true);
    assert.equal(addedFacts(pending, after).length, 0);
    const afterBudget = budgetOf(after);
    assert.equal(afterBudget.asked, before.asked);
    assert.ok(afterBudget.effective <= before.effective + 0);
    assert.ok((after.intake_protection?.invalid_streak ?? 0) > (pending.intake_protection?.invalid_streak ?? 0));
  });

  await check("invalid_dedicated_reply_cannot_carry_resolution", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_fu2_invalid_carry",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
    });
    const pending = await fixture.buildPendingAnswerSession(start);
    const pendingItem = pending.pending_answer_resolution!.unresolved_items[0]!;
    const pendingBefore = protectionSnapshot(pending);
    const pendingCarry = await fixture.captureLightSpecialOrdinary({
      label: "fu2_pending_invalid_carry",
      session: pending,
      statement: "What is the weather today?",
      sourceTurnId: "turn_fu2_pending_carry",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "What is the weather today?",
          locale: "en",
          classification: "off_topic",
          protectionKind: "invalid_off_topic",
          pending_answer_resolution: {
            item_id: pendingItem.item_id,
            source_turn_id: pendingItem.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "invalid reply must not bind the pending fact",
          },
        }),
    });
    assert.match(
      String(pendingCarry.constructor_error),
      /invalid:invalid_carries_dedicated_resolution/,
    );
    const pendingAfter = pendingCarry.session ?? pending;
    assertUnchangedAuthority(pending, pendingAfter, "fu2_pending_carry");
    assert.equal(isActivePendingAnswerResolution(pendingAfter.pending_answer_resolution), true);
    assert.equal(addedFacts(pending, pendingAfter).length, 0);
    assert.equal(budgetOf(pendingAfter).asked, budgetOf(pending).asked);
    assert.deepEqual(protectionSnapshot(pendingAfter), pendingBefore);

    const proposed = await fixture.captureLightSpecialOrdinary({
      label: "fu2_goal_propose_for_carry",
      session: start,
      statement: "I want to decide whether to move to Austin now.",
      sourceTurnId: "turn_fu2_goal_propose",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "I want to decide whether to move to Austin now.",
          locale: "en",
          classification: "goal_change",
          protectionKind: "valid_answer",
          goal_change_target_quote: "whether to move to Austin now",
        }),
    });
    const proposedSession = requireSession(proposed, "fu2_goal_propose_for_carry");
    const controlBefore = protectionSnapshot(proposedSession);
    const controlCarry = await fixture.captureLightSpecialOrdinary({
      label: "fu2_control_invalid_carry",
      session: proposedSession,
      statement: "What is the weather today?",
      sourceTurnId: "turn_fu2_control_carry",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "What is the weather today?",
          locale: "en",
          classification: "off_topic",
          protectionKind: "invalid_off_topic",
          pending_control_resolution: {
            control_id: proposedSession.pending_intake_control!.items[0]!.item_id,
            control_kind: "goal_change",
            resolution: "accept",
            intent_certainty: "explicit",
            evidence_summary: "invalid reply must not accept the goal change",
          },
        }),
    });
    assert.match(
      String(controlCarry.constructor_error),
      /invalid:invalid_carries_dedicated_resolution/,
    );
    const controlAfter = controlCarry.session ?? proposedSession;
    assertUnchangedAuthority(proposedSession, controlAfter, "fu2_control_carry");
    assert.equal(
      controlAfter.pending_intake_control?.items[0]?.proposed_decision_target,
      proposedSession.pending_intake_control?.items[0]?.proposed_decision_target,
    );
    assert.equal(
      controlAfter.decision_blueprint?.blueprint_version,
      proposedSession.decision_blueprint?.blueprint_version,
    );
    assert.equal(budgetOf(controlAfter).asked, budgetOf(proposedSession).asked);
    assert.deepEqual(protectionSnapshot(controlAfter), controlBefore);

    const awaiting = fixture.withAwaitingTargetControl(start);
    const awaitingInbound = fixture.appendUserAuthoredMessage(awaiting, {
      statement: "What is the weather today?",
      sourceTurnId: "turn_fu2_awaiting_carry",
    });
    const awaitingUnderstanding = await fixture.buildUnderstandingFromSession(awaitingInbound);
    const awaitingBuilt = special.buildLightSpecialInterviewRequest({
      session: awaitingInbound,
      understanding: awaitingUnderstanding,
      locale: "en",
      init_only: false,
      current_message: {
        id: "turn_fu2_awaiting_carry",
        text: "What is the weather today?",
      },
    });
    assert.equal(awaitingBuilt.ok, true);
    if (!awaitingBuilt.ok) throw new Error("awaiting_carry_build");
    const awaitingCarryParse = special.parseLightSpecialInterviewOutput(
      {
        ...fixture.syntheticLightSpecialOutput({
          request: awaitingBuilt.request,
          statement: "What is the weather today?",
          locale: "en",
          classification: "off_topic",
          protectionKind: "invalid_off_topic",
        }),
        answer: {
          ...(fixture.syntheticLightSpecialOutput({
            request: awaitingBuilt.request,
            statement: "What is the weather today?",
            locale: "en",
            classification: "off_topic",
            protectionKind: "invalid_off_topic",
          }).answer as Record<string, unknown>),
          goal_change_target_quote: "whether to move to Austin now",
        },
      },
      awaitingBuilt.request,
      awaitingInbound,
      awaitingBuilt.binding,
      awaitingUnderstanding,
    );
    assert.equal(awaitingCarryParse.ok, false);
    if (!awaitingCarryParse.ok) {
      assert.equal(awaitingCarryParse.status, "invalid");
      assert.equal(awaitingCarryParse.reason, "invalid_carries_dedicated_resolution");
    }
    const awaitingCarry = await fixture.captureLightSpecialOrdinary({
      label: "fu2_awaiting_invalid_carry",
      session: awaiting,
      statement: "What is the weather today?",
      sourceTurnId: "turn_fu2_awaiting_carry_run",
      locale: "en",
      injectOutput: ({ request }) => ({
        ...fixture.syntheticLightSpecialOutput({
          request,
          statement: "What is the weather today?",
          locale: "en",
          classification: "off_topic",
          protectionKind: "invalid_off_topic",
        }),
        goal_change_target_quote: "whether to move to Austin now",
      }),
    });
    assert.match(
      String(awaitingCarry.constructor_error),
      /invalid:invalid_carries_dedicated_resolution/,
    );
    const awaitingAfter = awaitingCarry.session ?? awaiting;
    assert.equal(
      awaitingAfter.pending_intake_control?.items[0]?.proposed_decision_target ?? null,
      awaiting.pending_intake_control?.items[0]?.proposed_decision_target ?? null,
    );
    assert.equal(addedFacts(awaiting, awaitingAfter).length, 0);
    assert.equal(
      awaitingAfter.intake_protection?.invalid_streak ?? 0,
      awaiting.intake_protection?.invalid_streak ?? 0,
    );

    const conflictSeed = fixture.withConflictClarification(
      fixture.cloneSession(start),
      "conflict_fu2_carry",
      ["fact_fu2_a", "fact_fu2_b"],
    );
    conflictSeed.decision_context = {
      ...conflictSeed.decision_context!,
      reality_facts: [
        ...(conflictSeed.decision_context?.reality_facts ?? []),
        {
          fact_id: "fact_fu2_a",
          statement: "I can stay at the current company.",
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_fu2_a",
          user_confirmed: false,
        },
        {
          fact_id: "fact_fu2_b",
          statement: "I cannot stay; the only real option is the Austin offer.",
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_fu2_b",
          user_confirmed: false,
        },
      ],
      conflicts: [
        ...(conflictSeed.decision_context?.conflicts ?? []),
        {
          conflict_id: "conflict_fu2_carry",
          fact_ids: ["fact_fu2_a", "fact_fu2_b"],
          conflict_field: "statement",
          statements_snapshot: [
            "I can stay at the current company.",
            "I cannot stay; the only real option is the Austin offer.",
          ],
          source_refs: [
            { fact_id: "fact_fu2_a", source_stage: "collecting", source_turn_id: "turn_fu2_a" },
            { fact_id: "fact_fu2_b", source_stage: "collecting", source_turn_id: "turn_fu2_b" },
          ],
          state: "open",
          resolution: null,
          user_confirmation: false,
          affects_preferred_path: true,
        },
      ],
    };
    const conflictBefore = protectionSnapshot(conflictSeed);
    const conflictCarry = await fixture.captureLightSpecialOrdinary({
      label: "fu2_conflict_invalid_carry",
      session: conflictSeed,
      statement: "What is the weather today?",
      sourceTurnId: "turn_fu2_conflict_carry",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "What is the weather today?",
          locale: "en",
          classification: "off_topic",
          protectionKind: "invalid_off_topic",
          conflict_clarification_resolution: {
            conflict_id: "conflict_fu2_carry",
            resolution: "select_fact",
            selected_fact_id: "fact_fu2_a",
            intent_certainty: "explicit",
            evidence_summary: "invalid reply must not select a conflict fact",
          },
        }),
    });
    assert.match(
      String(conflictCarry.constructor_error),
      /invalid:invalid_carries_dedicated_resolution/,
    );
    const conflictAfter = conflictCarry.session ?? conflictSeed;
    const conflictRow = (conflictAfter.decision_context?.conflicts ?? []).find(
      (row) => row.conflict_id === "conflict_fu2_carry",
    );
    assert.equal(conflictRow?.state, "open");
    assert.equal(conflictRow?.user_confirmation, false);
    assert.equal(addedFacts(conflictSeed, conflictAfter).length, 0);
    assert.equal(budgetOf(conflictAfter).asked, budgetOf(conflictSeed).asked);
    assert.deepEqual(protectionSnapshot(conflictAfter), conflictBefore);
  });

  await check("volume_legacy_reduction_and_dedicated_payload_limits", async () => {
    const marcusSeed = fixture.firstTurnSession({
      sessionId: "sess_r3b2_vol_marcus",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      sourceTurnId: "turn_marcus_r1",
      locale: "en",
    });
    const clones = fixture.cloneAndAssertSameSeed(marcusSeed);
    const marcusLegacy = await fixture.captureLegacyFirstTurn({
      label: "vol_marcus_legacy",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_vol_marcus",
      sourceTurnId: "turn_marcus_r1",
      session: clones.left,
    });
    const marcusLight = await fixture.captureLightSpecialOpening({
      label: "vol_marcus_light",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_vol_marcus",
      sourceTurnId: "turn_marcus_r1",
      session: clones.right,
    });
    const scenes = [
      {
        scene: "marcus_en_first",
        legacy: marcusLegacy,
        lightRound: marcusLight,
      },
    ];
    const zhSeed = fixture.firstTurnSession({
      sessionId: "sess_r3b2_vol_zh",
      statement: fixture.ZH_SHORT_FIRST,
      sourceTurnId: "turn_zh_short",
      locale: "zh",
    });
    const zhClones = fixture.cloneAndAssertSameSeed(zhSeed);
    scenes.push({
      scene: "zh_short_first",
      legacy: await fixture.captureLegacyFirstTurn({
        label: "vol_zh_legacy",
        statement: fixture.ZH_SHORT_FIRST,
        locale: "zh",
        sessionId: "sess_r3b2_vol_zh",
        sourceTurnId: "turn_zh_short",
        session: zhClones.left,
      }),
      lightRound: await fixture.captureLightSpecialOpening({
        label: "vol_zh_light",
        statement: fixture.ZH_SHORT_FIRST,
        locale: "zh",
        sessionId: "sess_r3b2_vol_zh",
        sourceTurnId: "turn_zh_short",
        session: zhClones.right,
      }),
    });
    const s2Seed = fixture.firstTurnSession({
      sessionId: "sess_r3b2_vol_s2",
      statement: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      sourceTurnId: "turn_s2",
      locale: "zh",
    });
    const s2Clones = fixture.cloneAndAssertSameSeed(s2Seed);
    scenes.push({
      scene: "zh_s2_first",
      legacy: await fixture.captureLegacyFirstTurn({
        label: "vol_s2_legacy",
        statement: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
        locale: "zh",
        sessionId: "sess_r3b2_vol_s2",
        sourceTurnId: "turn_s2",
        session: s2Clones.left,
      }),
      lightRound: await fixture.captureLightSpecialOpening({
        label: "vol_s2_light",
        statement: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
        locale: "zh",
        sessionId: "sess_r3b2_vol_s2",
        sourceTurnId: "turn_s2",
        session: s2Clones.right,
      }),
    });
    const ordinaryBase = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_vol_ordinary",
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const ordinaryClones = fixture.cloneAndAssertSameSeed(ordinaryBase);
    const ordinaryStatement = "硬限制是当前审查窗口，不能拖过这个月。";
    scenes.push({
      scene: "zh_ordinary_collecting",
      legacy: await fixture.captureLegacyOrdinary({
        label: "vol_ord_legacy",
        session: ordinaryClones.left,
        statement: ordinaryStatement,
        sourceTurnId: "turn_ordinary",
        locale: "zh",
        askMode: "ask",
        extractConstraint: true,
      }),
      lightRound: await fixture.captureLightSpecialOrdinary({
        label: "vol_ord_light",
        session: ordinaryClones.right,
        statement: ordinaryStatement,
        sourceTurnId: "turn_ordinary",
        locale: "zh",
        injectOutput: ({ request }) =>
          fixture.syntheticLightSpecialOutput({
            request,
            statement: ordinaryStatement,
            locale: "zh",
            askMode: "ask",
            changes: [
              {
                kind: "constraint",
                source_quote: ordinaryStatement,
                role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
                certainty: "explicit",
                text: ordinaryStatement,
                constraint_category: "time",
                rigidity: "hard",
              },
            ],
          }),
      }),
    });
    for (const item of scenes) {
      assert.equal(item.lightRound.constructor_error, null, String(item.lightRound.constructor_error));
      assert.ok(item.lightRound.request);
      assert.ok(item.lightRound.instructions);
      assert.equal(item.lightRound.instructions.includes("classification must be one of"), true);
      assert.equal(item.lightRound.instructions.includes("intake_protection"), true);
      const legacyParts = fixture.legacyHistoryAndCurrent(item.legacy.user);
      const legacyMeasure = fixture.measureLogicalFixed({
        instructions: item.legacy.instructions,
        user: item.legacy.user,
        history: legacyParts.history,
        current_message: legacyParts.current_message,
      });
      const lightMeasure = fixture.measureLogicalFixed({
        instructions: item.lightRound.instructions,
        user: item.lightRound.user,
        history: item.lightRound.request?.history ?? [],
        current_message: item.lightRound.request?.current_message ?? null,
      });
      const reduction =
        legacyMeasure.fixed_utf8 === 0
          ? 0
          : ((legacyMeasure.fixed_utf8 - lightMeasure.fixed_utf8) /
              legacyMeasure.fixed_utf8) *
            100;
      volumeRows.push({
        scene: item.scene,
        entry: "b2",
        fixed_reduction_percent: Number(reduction.toFixed(2)),
        call_count: item.lightRound.call_count,
      });
      assert.ok(reduction >= 60, `${item.scene}_fixed_reduction:${reduction}`);
      assert.equal(item.lightRound.call_count, 1);
    }

    const pending = await fixture.buildPendingAnswerSession(ordinaryBase);
    const pendingInbound = fixture.appendUserAuthoredMessage(pending, {
      statement: "角色是现状。",
      sourceTurnId: "turn_vol_pending",
    });
    const pendingUnderstanding = await fixture.buildUnderstandingFromSession(pendingInbound);
    const pendingBuilt = special.buildLightSpecialInterviewRequest({
      session: pendingInbound,
      understanding: pendingUnderstanding,
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_vol_pending", text: "角色是现状。" },
    });
    assert.equal(pendingBuilt.ok, true);
    if (pendingBuilt.ok) {
      const json = JSON.stringify(pendingBuilt.request);
      volumeRows.push({
        scene: "pending_answer_construct",
        request_utf8: fixture.utf8Bytes(json),
        catalog: pendingBuilt.request.inquiry.catalog.length,
      });
      assert.equal(pendingBuilt.request.inquiry.catalog.length, 0);
      assert.equal(json.includes("report_information_needs"), false);
      assert.equal(json.includes("decision_blueprint"), false);
      assert.equal(json.includes("decision_context"), false);
      assert.equal(json.includes(fixture.DI21_PFA_SENTINEL), false);
      assert.ok(pendingBuilt.request.inquiry.catalog.length < REPORT_INFORMATION_NEEDS.length);
      assert.equal(pendingBuilt.instructions.includes("pending_answer_resolution"), true);
    }

    const controlStart = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_vol_control",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
    });
    const controlAspect = await fixture.captureLightSpecialOrdinary({
      label: "vol_control_aspect",
      session: controlStart,
      statement: "The hard limit depends on something I still need to check.",
      sourceTurnId: "turn_vol_control_aspect",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "The hard limit depends on something I still need to check.",
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          unresolvedAspects: ["the binding time limit is still unchecked"],
        }),
    });
    const controlSession = requireSession(controlAspect, "vol_control_aspect");
    const controlInbound = fixture.appendUserAuthoredMessage(controlSession, {
      statement: "The written offer expires in three weeks.",
      sourceTurnId: "turn_vol_control",
    });
    const controlBuilt = special.buildLightSpecialInterviewRequest({
      session: controlInbound,
      understanding: await fixture.buildUnderstandingFromSession(controlInbound),
      locale: "en",
      init_only: false,
      current_message: {
        id: "turn_vol_control",
        text: "The written offer expires in three weeks.",
      },
    });
    assert.equal(controlBuilt.ok, true);
    if (controlBuilt.ok) {
      const json = JSON.stringify(controlBuilt.request);
      volumeRows.push({
        scene: "pending_control_construct",
        request_utf8: fixture.utf8Bytes(json),
        catalog: controlBuilt.request.inquiry.catalog.length,
      });
      assert.equal(controlBuilt.flow, "pending_control");
      assert.equal(controlBuilt.request.inquiry.catalog.length, 0);
      assert.equal(controlBuilt.instructions.includes("pending_control_resolution"), true);
    }
  });

  await check("dedicated_unsupported_classifications_and_judgment_consistency", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_fu11",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
    });
    const aspect = await fixture.captureLightSpecialOrdinary({
      label: "fu11_aspect",
      session: start,
      statement: "The hard limit depends on something I still need to check.",
      sourceTurnId: "turn_fu11_aspect",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "The hard limit depends on something I still need to check.",
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          unresolvedAspects: ["the binding time limit is still unchecked"],
        }),
    });
    const aspectSession = requireSession(aspect, "fu11_aspect");
    const beforeProtect = protectionSnapshot(aspectSession);
    const correctionAttempt = await fixture.captureLightSpecialOrdinary({
      label: "fu11_clarification_correction",
      session: aspectSession,
      statement: "Correction: the written offer expires in three weeks.",
      sourceTurnId: "turn_fu11_corr",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Correction: the written offer expires in three weeks.",
          locale: "en",
          classification: "correction",
          protectionKind: "valid_correction",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "the written offer expires in three weeks",
              role_code_hint: lastRole(aspectSession),
              certainty: "explicit",
              text: "the written offer expires in three weeks",
            },
          ],
        }),
    });
    assert.match(String(correctionAttempt.constructor_error), /unsupported:correction/);
    const afterCorr = correctionAttempt.session ?? aspectSession;
    assertUnchangedAuthority(aspectSession, afterCorr, "fu11_corr");
    assert.deepEqual(protectionSnapshot(afterCorr), beforeProtect);

    const pending = await fixture.buildPendingAnswerSession(start);
    const pendingCorr = await fixture.captureLightSpecialOrdinary({
      label: "fu11_pending_correction",
      session: pending,
      statement: "Correction: I am still employed.",
      sourceTurnId: "turn_fu11_pending_corr",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Correction: I am still employed.",
          locale: "zh",
          classification: "correction",
          protectionKind: "valid_correction",
        }),
    });
    assert.match(String(pendingCorr.constructor_error), /unsupported:correction/);
    assert.equal(
      isActivePendingAnswerResolution((pendingCorr.session ?? pending).pending_answer_resolution),
      true,
    );

    const skipAcceptStart = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_fu11_goal",
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const proposed = await fixture.captureLightSpecialOrdinary({
      label: "fu11_goal_propose",
      session: skipAcceptStart,
      statement: "我想改成决定是否现在就搬去奥斯汀。",
      sourceTurnId: "turn_fu11_goal",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "我想改成决定是否现在就搬去奥斯汀。",
          locale: "zh",
          classification: "goal_change",
          protectionKind: "valid_answer",
          goal_change_target_quote: "是否现在就搬去奥斯汀",
        }),
    });
    const proposedSession = requireSession(proposed, "fu11_goal_propose");
    const skipAccept = await fixture.captureLightSpecialOrdinary({
      label: "fu11_skip_accept",
      session: proposedSession,
      statement: "先跳过，但确认更换决策目标。",
      sourceTurnId: "turn_fu11_skip_accept",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "先跳过，但确认更换决策目标。",
          locale: "zh",
          classification: "clear_answer",
          protectionKind: "valid_skip",
          pending_control_resolution: {
            control_id: proposedSession.pending_intake_control!.items[0]!.item_id,
            control_kind: "goal_change",
            resolution: "accept",
            intent_certainty: "explicit",
            evidence_summary: "skip cannot confirm the proposed goal",
          },
        }),
    });
    assert.match(String(skipAccept.constructor_error), /dedicated_judgment_inconsistent/);
    const afterSkip = skipAccept.session ?? proposedSession;
    assert.equal(
      afterSkip.pending_intake_control?.items[0]?.proposed_decision_target,
      proposedSession.pending_intake_control?.items[0]?.proposed_decision_target,
    );
    assert.equal(
      afterSkip.decision_blueprint?.blueprint_version,
      proposedSession.decision_blueprint?.blueprint_version,
    );
    assert.equal(afterSkip.intake_protection?.invalid_streak ?? 0, proposedSession.intake_protection?.invalid_streak ?? 0);

    const topicSession = await fixture.buildPendingControlSession(start);
    const topicItem = topicSession.pending_intake_control!.items[0]!;
    assert.equal(topicItem.kind, "topic_reassessment");
    assert.ok((topicItem.topic_reassessment_binding?.validated_topic_codes ?? []).includes("relocation"));
    assert.equal(
      authorizePendingControlResolution(
        {
          control_id: topicItem.item_id,
          control_kind: "topic_reassessment",
          resolution: "accept",
          intent_certainty: "explicit",
          evidence_summary: "explicit topic acceptance",
        },
        { item_id: topicItem.item_id, kind: "topic_reassessment" },
      ),
      "confirm",
    );
    const topicBeforeBp = topicSession.decision_blueprint?.blueprint_version ?? 0;
    const topicBeforeDirs = [...(topicSession.decision_blueprint?.dir_ids ?? [])];
    const topicAccept = await fixture.captureLightSpecialOrdinary({
      label: "fu11_topic_accept",
      session: topicSession,
      statement: "I accept shifting the investigation focus to the relocation.",
      sourceTurnId: "turn_fu11_topic_accept",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "I accept shifting the investigation focus to the relocation.",
          locale: "en",
          pending_control_resolution: {
            control_id: topicItem.item_id,
            control_kind: "topic_reassessment",
            resolution: "accept",
            intent_certainty: "explicit",
            evidence_summary: "user explicitly accepted the queued topic proposal",
          },
        }),
    });
    assert.equal(topicAccept.constructor_error, null, String(topicAccept.constructor_error));
    const topicAcceptSession = requireSession(topicAccept, "fu11_topic_accept");
    assert.ok(
      (topicAcceptSession.decision_blueprint?.blueprint_version ?? 0) > topicBeforeBp,
    );
    assert.notDeepEqual(
      topicAcceptSession.decision_blueprint?.dir_ids ?? [],
      topicSession.decision_blueprint?.dir_ids ?? [],
    );
    assert.ok(
      (topicAcceptSession.blueprint_change_log ?? []).some(
        (row) => row.kind === "topic_reassessment" && row.control_item_id === topicItem.item_id,
      ),
    );
    assert.equal(isActivePendingIntakeControl(topicAcceptSession.pending_intake_control), false);

    const topicDecline = await fixture.captureLightSpecialOrdinary({
      label: "fu11_topic_decline",
      session: topicSession,
      statement: "Keep the original investigation topic.",
      sourceTurnId: "turn_fu11_topic_decline",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Keep the original investigation topic.",
          locale: "en",
          pending_control_resolution: {
            control_id: topicItem.item_id,
            control_kind: "topic_reassessment",
            resolution: "decline",
            intent_certainty: "explicit",
            evidence_summary: "user explicitly declined the queued topic proposal",
          },
        }),
    });
    assert.equal(topicDecline.constructor_error, null, String(topicDecline.constructor_error));
    const topicDeclineSession = requireSession(topicDecline, "fu11_topic_decline");
    assert.equal(
      topicDeclineSession.decision_blueprint?.blueprint_version,
      topicSession.decision_blueprint?.blueprint_version,
    );
    assert.deepEqual(
      topicDeclineSession.decision_blueprint?.dir_ids ?? [],
      topicBeforeDirs,
    );
    assert.equal(isActivePendingIntakeControl(topicDeclineSession.pending_intake_control), false);

    const topicUncertain = await fixture.captureLightSpecialOrdinary({
      label: "fu11_topic_uncertain",
      session: topicSession,
      statement: "I am not sure about changing the topic yet.",
      sourceTurnId: "turn_fu11_topic_uncertain",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "I am not sure about changing the topic yet.",
          locale: "en",
          pending_control_resolution: {
            control_id: topicItem.item_id,
            control_kind: "topic_reassessment",
            resolution: "uncertain",
            intent_certainty: "ambiguous",
            evidence_summary: "user has not decided on the topic proposal",
          },
        }),
    });
    assert.equal(topicUncertain.constructor_error, null, String(topicUncertain.constructor_error));
    const topicUncertainSession = requireSession(topicUncertain, "fu11_topic_uncertain");
    assert.equal(
      topicUncertainSession.decision_blueprint?.blueprint_version,
      topicSession.decision_blueprint?.blueprint_version,
    );
    assert.equal(isActivePendingIntakeControl(topicUncertainSession.pending_intake_control), true);

    const topicUnrelated = await fixture.captureLightSpecialOrdinary({
      label: "fu11_topic_unrelated",
      session: topicSession,
      statement: "The weather is cold today.",
      sourceTurnId: "turn_fu11_topic_unrelated",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "The weather is cold today.",
          locale: "en",
          pending_control_resolution: {
            control_id: topicItem.item_id,
            control_kind: "topic_reassessment",
            resolution: "unrelated",
            intent_certainty: "explicit",
            evidence_summary: "reply does not address the topic proposal",
          },
        }),
    });
    assert.equal(topicUnrelated.constructor_error, null, String(topicUnrelated.constructor_error));
    const topicUnrelatedSession = requireSession(topicUnrelated, "fu11_topic_unrelated");
    assert.equal(
      topicUnrelatedSession.decision_blueprint?.blueprint_version,
      topicSession.decision_blueprint?.blueprint_version,
    );
    assert.equal(isActivePendingIntakeControl(topicUnrelatedSession.pending_intake_control), true);

    const topicRevise = await fixture.captureLightSpecialOrdinary({
      label: "fu11_topic_revise",
      session: topicSession,
      statement: "Change the proposal to a different topic instead.",
      sourceTurnId: "turn_fu11_topic_revise",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Change the proposal to a different topic instead.",
          locale: "en",
          pending_control_resolution: {
            control_id: topicItem.item_id,
            control_kind: "topic_reassessment",
            resolution: "revise",
            intent_certainty: "explicit",
            evidence_summary: "user wants a different topic proposal",
          },
        }),
    });
    assert.match(String(topicRevise.constructor_error), /unsupported:topic_change/);
    assert.equal(
      (topicRevise.session ?? topicSession).decision_blueprint?.blueprint_version,
      topicSession.decision_blueprint?.blueprint_version,
    );

    const topicInbound = fixture.appendUserAuthoredMessage(topicSession, {
      statement: "I accept shifting the investigation focus to the relocation.",
      sourceTurnId: "turn_fu11_topic_stale",
    });
    const topicUnderstanding = await fixture.buildUnderstandingFromSession(topicInbound);
    const topicBuilt = special.buildLightSpecialInterviewRequest({
      session: topicInbound,
      understanding: topicUnderstanding,
      locale: "en",
      init_only: false,
      current_message: {
        id: "turn_fu11_topic_stale",
        text: "I accept shifting the investigation focus to the relocation.",
      },
    });
    assert.equal(topicBuilt.ok, true);
    if (!topicBuilt.ok) throw new Error("topic_stale_build");
    const topicStaleSession = cloneJson(topicInbound);
    topicStaleSession.pending_intake_control!.items[0]!.proposal_revision =
      (topicItem.proposal_revision ?? 1) + 1;
    const topicStaleParse = special.parseLightSpecialInterviewOutput(
      fixture.syntheticLightSpecialOutput({
        request: topicBuilt.request,
        statement: "I accept shifting the investigation focus to the relocation.",
        locale: "en",
        pending_control_resolution: {
          control_id: topicItem.item_id,
          control_kind: "topic_reassessment",
          resolution: "accept",
          intent_certainty: "explicit",
          evidence_summary: "stale revision must not apply",
        },
      }),
      topicBuilt.request,
      topicStaleSession,
      topicBuilt.binding,
      topicUnderstanding,
    );
    assert.equal(topicStaleParse.ok, false);
    if (!topicStaleParse.ok) {
      assert.equal(topicStaleParse.status, "rejected");
      assert.equal(topicStaleParse.reason, "stale_proposal_revision");
    }
  });

  await check("length_unicode_mixed_short_and_legacy_homology", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_len",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
    });
    for (const length of [500, 501, 2000]) {
      const statement = fixture.padToUtf16(length, "constraint-window-");
      const round = await fixture.captureLightSpecialOrdinary({
        label: `len_${length}`,
        session: start,
        statement,
        sourceTurnId: `turn_len_${length}`,
        locale: "en",
        injectOutput: ({ request }) =>
          fixture.syntheticLightSpecialOutput({
            request,
            statement,
            locale: "en",
            changes: [
              {
                kind: "constraint",
                source_quote: length === 500 ? statement : "constraint-window-",
                role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
                certainty: "explicit",
                text: length === 500 ? statement : "constraint-window-",
                constraint_category: "time",
                rigidity: "hard",
              },
            ],
          }),
      });
      const session = round.session ?? start;
      const written = (session.decision_context?.constraints ?? []).filter(
        (row) => row.source_turn_id === `turn_len_${length}`,
      );
      if (length === 500) {
        assert.equal(written[0]?.statement.length, 500);
      } else {
        assert.equal(
          written.some((row) => row.statement === statement.slice(0, 500)),
          false,
        );
      }
    }

    const mixed = "The deadline 是下周五, and relocation 还没确认。";
    const mixedQuote = "deadline 是下周五";
    const mixedRound = await fixture.captureLightSpecialOrdinary({
      label: "mixed",
      session: start,
      statement: mixed,
      sourceTurnId: "turn_mixed",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: mixed,
          locale: "en",
          changes: [
            {
              kind: "constraint",
              source_quote: mixedQuote,
              role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
              certainty: "explicit",
              text: mixedQuote,
              constraint_category: "time",
              rigidity: "hard",
              ...quoteOffsets(mixed, mixedQuote),
            },
          ],
        }),
    });
    assert.equal(mixedRound.constructor_error, null, String(mixedRound.constructor_error));

    const unicode = "窗口截止于 3月🧭。";
    const unicodeQuote = "3月🧭";
    const unicodeRound = await fixture.captureLightSpecialOrdinary({
      label: "unicode",
      session: start,
      statement: unicode,
      sourceTurnId: "turn_unicode",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: unicode,
          locale: "zh",
          changes: [
            {
              kind: "reality_fact",
              source_quote: unicodeQuote,
              role_code_hint: lastRole(start),
              certainty: "explicit",
              text: unicodeQuote,
              ...quoteOffsets(unicode, unicodeQuote),
            },
          ],
        }),
    });
    assert.equal(unicodeRound.constructor_error, null, String(unicodeRound.constructor_error));

    const short = "This month.";
    const shortRound = await fixture.captureLightSpecialOrdinary({
      label: "short",
      session: start,
      statement: short,
      sourceTurnId: "turn_short",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: short,
          locale: "en",
          changes: [
            {
              kind: "reality_fact",
              source_quote: short,
              role_code_hint: lastRole(start),
              certainty: "explicit",
              text: short,
            },
          ],
        }),
    });
    assert.equal(shortRound.call_count, 1);

    const homologyStart = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_homology",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
    });
    const clones = fixture.cloneAndAssertSameSeed(homologyStart);
    const statement = "The hard limit is the review window.";
    const lightRound = await fixture.captureLightSpecialOrdinary({
      label: "homology_light",
      session: clones.left,
      statement,
      sourceTurnId: "turn_homology",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement,
          locale: "en",
          changes: [
            {
              kind: "constraint",
              source_quote: statement,
              role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
              certainty: "explicit",
              text: statement,
              constraint_category: "time",
              rigidity: "hard",
            },
          ],
        }),
    });
    const legacyRound = await fixture.captureLegacyOrdinary({
      label: "homology_legacy",
      session: clones.right,
      statement,
      sourceTurnId: "turn_homology",
      locale: "en",
      injectLegacyOutput: ({ previousAssessment }) => ({
        answer_interpretation: {
          classification: "clear_answer",
          extracted_items: [
            {
              text: statement,
              semantic_kind: "constraint",
              role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
              role_hint: null,
              certainty: "explicit",
              source_quote: statement,
              constraint_category: "time",
              rigidity: "hard",
            },
          ],
          unresolved_aspects: [],
          explanation: "The user stated a current hard time constraint.",
          goal_change_target_quote: null,
        },
        understanding: {
          current_understanding_narrative:
            "The user is comparing staying and taking the new offer, and hard constraints are still unstated.",
          understood_labels: [],
          need_to_understand: [],
        },
        report_need_assessment: previousAssessment,
        investigation_path: {
          current_focus: "",
          selected_need_id: null,
          formal_question: null,
          selection_reason: "synthetic_no_selection",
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
          response_text: "I will first pin the constraints that cannot move, then compare the remaining real options.",
          suggested_replies: [
            { label: "Time", value: "The hard limit is the time window" },
            { label: "Money", value: "I cannot accept more than three months without income" },
            { label: "Family", value: "Family responsibility is a hard constraint" },
          ],
        },
        pending_control_resolution: null,
        pending_answer_resolution: null,
        intake_protection_resolution: {
          kind: "valid_answer",
          evidence_summary: "synthetic protection judgment from this turn",
        },
        conflict_clarification_resolution: null,
      }),
    });
    const lightSession = requireSession(lightRound, "homology_light");
    const legacySession = requireSession(legacyRound, "homology_legacy");
    const lightFact = addedFacts(homologyStart, lightSession)[0];
    const legacyFact = addedFacts(homologyStart, legacySession)[0];
    assert.ok(lightFact);
    assert.ok(legacyFact);
    assert.equal(lightFact.source_turn_id, "turn_homology");
    assert.equal(legacyFact.source_turn_id, "turn_homology");
    assert.equal(lightFact.statement, statement);
    assert.equal(legacyFact.statement, statement);
    assert.ok(
      (lightSession.intake_answer_sources ?? []).some(
        (row) => row.source_turn_id === "turn_homology",
      ),
    );
    assert.equal(
      isActivePendingAnswerResolution(lightSession.pending_answer_resolution),
      isActivePendingAnswerResolution(legacySession.pending_answer_resolution),
    );
    assert.equal(
      lightSession.intake_protection?.invalid_streak ?? 0,
      legacySession.intake_protection?.invalid_streak ?? 0,
    );
    assert.equal(
      lightSession.decision_understanding?.budget.session_asked_count,
      legacySession.decision_understanding?.budget.session_asked_count,
    );
    if (lightRound.adapted) {
      const parsed = parsePrimaryQaModelOutput(lightRound.adapted, {
        session: fixture.appendUserAuthoredMessage(homologyStart, {
          statement,
          sourceTurnId: "turn_homology",
        }),
        legalCandidateIds: new Set<string>(),
        readinessCanAsk: true,
        mustAsk: false,
        ssotNeedIds: new Set(REPORT_INFORMATION_NEEDS.map((row) => row.need_id)),
        candidateNeedIds: new Map(),
        codeLayer: null,
        init_only: false,
      });
      assert.equal(parsed.ok, true);
    }
  });

  await check("current_input_and_dedicated_target_binding_rejects_precisely", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_fu12",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
    });
    const inbound = fixture.appendUserAuthoredMessage(start, {
      statement: "The hard limit is the review window.",
      sourceTurnId: "turn_fu12_current",
    });
    const understanding = await fixture.buildUnderstandingFromSession(inbound);
    const built = special.buildLightSpecialInterviewRequest({
      session: inbound,
      understanding,
      locale: "en",
      init_only: false,
      current_message: {
        id: "turn_fu12_current",
        text: "The hard limit is the review window.",
      },
    });
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error("fu12_build");
    const output = fixture.syntheticLightSpecialOutput({
      request: built.request,
      statement: "The hard limit is the review window.",
      locale: "en",
    });
    const legal = special.parseLightSpecialInterviewOutput(
      output,
      built.request,
      inbound,
      built.binding,
      understanding,
    );
    assert.equal(legal.ok, true);

    const appended = fixture.appendUserAuthoredMessage(inbound, {
      statement: "A later user message arrived.",
      sourceTurnId: "turn_fu12_later",
    });
    const staleAppendBuild = special.buildLightSpecialInterviewRequest({
      session: appended,
      understanding,
      locale: "en",
      init_only: false,
      current_message: built.request.current_message,
    });
    assert.equal(staleAppendBuild.ok, false);
    if (!staleAppendBuild.ok) {
      assert.equal(staleAppendBuild.status, "rejected");
      assert.equal(staleAppendBuild.reason, "stale_current_message");
    }
    const staleAppendParse = special.parseLightSpecialInterviewOutput(
      output,
      built.request,
      appended,
      built.binding,
      understanding,
    );
    assert.equal(staleAppendParse.ok, false);
    if (!staleAppendParse.ok) {
      assert.equal(staleAppendParse.status, "rejected");
      assert.equal(staleAppendParse.reason, "stale_current_message");
    }
    if (legal.ok) {
      const staleAppendAdapt = special.adaptLightSpecialInterviewOutput({
        parsed: legal.output,
        request: built.request,
        session: appended,
        understanding,
        binding: built.binding,
      });
      assert.equal(staleAppendAdapt.ok, false);
      if (!staleAppendAdapt.ok) {
        assert.equal(staleAppendAdapt.status, "rejected");
        assert.equal(staleAppendAdapt.reason, "stale_current_message");
      }
    }

    const textChanged = cloneJson(inbound);
    const lastUser = [...(textChanged.messages ?? [])].reverse().find((row) => row.role === "user");
    assert.ok(lastUser);
    lastUser!.content = "The hard limit is a different window.";
    const staleTextParse = special.parseLightSpecialInterviewOutput(
      output,
      built.request,
      textChanged,
      built.binding,
      understanding,
    );
    assert.equal(staleTextParse.ok, false);
    if (!staleTextParse.ok) {
      assert.equal(staleTextParse.status, "rejected");
      assert.equal(staleTextParse.reason, "stale_current_text");
    }

    const pending = await fixture.buildPendingAnswerSession(start);
    const pendingInbound = fixture.appendUserAuthoredMessage(pending, {
      statement: "Yes, that is definite.",
      sourceTurnId: "turn_fu12_pending",
    });
    const pendingUnderstanding = await fixture.buildUnderstandingFromSession(pendingInbound);
    const pendingBuilt = special.buildLightSpecialInterviewRequest({
      session: pendingInbound,
      understanding: pendingUnderstanding,
      locale: "en",
      init_only: false,
      current_message: { id: "turn_fu12_pending", text: "Yes, that is definite." },
    });
    assert.equal(pendingBuilt.ok, true);
    if (!pendingBuilt.ok) throw new Error("fu12_pending_build");
    const pendingItem = pendingInbound.pending_answer_resolution!.unresolved_items[0]!;
    const pendingOutput = fixture.syntheticLightSpecialOutput({
      request: pendingBuilt.request,
      statement: "Yes, that is definite.",
      locale: "en",
      pending_answer_resolution: {
        item_id: pendingItem.item_id,
        source_turn_id: pendingItem.source_turn_id,
        resolution: "explicit",
        role_code: null,
        evidence_summary: "user confirmed the pending item",
      },
    });
    const pendingLegal = special.parseLightSpecialInterviewOutput(
      pendingOutput,
      pendingBuilt.request,
      pendingInbound,
      pendingBuilt.binding,
      pendingUnderstanding,
    );
    assert.equal(pendingLegal.ok, true);
    const pendingSourceChanged = cloneJson(pendingInbound);
    pendingSourceChanged.pending_answer_resolution!.unresolved_items[0]!.source_turn_id =
      "turn_changed_source";
    const stalePendingParse = special.parseLightSpecialInterviewOutput(
      pendingOutput,
      pendingBuilt.request,
      pendingSourceChanged,
      pendingBuilt.binding,
      pendingUnderstanding,
    );
    assert.equal(stalePendingParse.ok, false);
    if (!stalePendingParse.ok) {
      assert.equal(stalePendingParse.status, "rejected");
      assert.equal(stalePendingParse.reason, "stale_pending_source_turn");
    }
    if (pendingLegal.ok) {
      const stalePendingAdapt = special.adaptLightSpecialInterviewOutput({
        parsed: pendingLegal.output,
        request: pendingBuilt.request,
        session: pendingSourceChanged,
        understanding: pendingUnderstanding,
        binding: pendingBuilt.binding,
      });
      assert.equal(stalePendingAdapt.ok, false);
      if (!stalePendingAdapt.ok) {
        assert.equal(stalePendingAdapt.reason, "stale_pending_source_turn");
      }
    }

    const conflictSession = fixture.withConflictClarification(
      fixture.cloneSession(start),
      "conflict_fu12",
      ["fact_fu12_a", "fact_fu12_b"],
    );
    const conflictDc = cloneJson(conflictSession);
    conflictDc.decision_context = {
      ...conflictDc.decision_context!,
      reality_facts: [
        ...(conflictDc.decision_context?.reality_facts ?? []),
        {
          fact_id: "fact_fu12_a",
          statement: "I can stay.",
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_fu12_a",
          user_confirmed: false,
        },
        {
          fact_id: "fact_fu12_b",
          statement: "I cannot stay.",
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_fu12_b",
          user_confirmed: false,
        },
      ],
      conflicts: [
        ...(conflictDc.decision_context?.conflicts ?? []),
        {
          conflict_id: "conflict_fu12",
          fact_ids: ["fact_fu12_a", "fact_fu12_b"],
          conflict_field: "statement",
          statements_snapshot: ["I can stay.", "I cannot stay."],
          source_refs: [],
          state: "open",
          resolution: null,
          user_confirmation: false,
          affects_preferred_path: true,
        },
      ],
    };
    const conflictInbound = fixture.appendUserAuthoredMessage(conflictDc, {
      statement: "The first statement is accurate.",
      sourceTurnId: "turn_fu12_conflict",
    });
    const conflictUnderstanding = await fixture.buildUnderstandingFromSession(conflictInbound);
    const conflictBuilt = special.buildLightSpecialInterviewRequest({
      session: conflictInbound,
      understanding: conflictUnderstanding,
      locale: "en",
      init_only: false,
      current_message: {
        id: "turn_fu12_conflict",
        text: "The first statement is accurate.",
      },
    });
    assert.equal(conflictBuilt.ok, true, conflictBuilt.ok ? "" : conflictBuilt.reason);
    if (!conflictBuilt.ok) throw new Error("fu12_conflict_build");
    volumeRows.push({
      scene: "conflict_construct",
      request_utf8: fixture.utf8Bytes(JSON.stringify(conflictBuilt.request)),
      catalog: conflictBuilt.request.inquiry.catalog.length,
    });
    const factsChanged = cloneJson(conflictInbound);
    factsChanged.decision_understanding!.last_sent_question!.conflict_clarification = {
      conflict_id: "conflict_fu12",
      fact_ids: ["fact_fu12_a", "fact_fu12_c"],
    };
    const staleFactsParse = special.parseLightSpecialInterviewOutput(
      fixture.syntheticLightSpecialOutput({
        request: conflictBuilt.request,
        statement: "The first statement is accurate.",
        locale: "en",
        conflict_clarification_resolution: {
          conflict_id: "conflict_fu12",
          resolution: "uncertain",
          selected_fact_id: null,
          intent_certainty: "ambiguous",
          evidence_summary: "user did not choose",
        },
      }),
      conflictBuilt.request,
      factsChanged,
      conflictBuilt.binding,
      conflictUnderstanding,
    );
    assert.equal(staleFactsParse.ok, false);
    if (!staleFactsParse.ok) {
      assert.equal(staleFactsParse.status, "rejected");
      assert.equal(staleFactsParse.reason, "stale_conflict_facts");
    }
  });

  await check("dedicated_legacy_homology_pending_control_and_conflict", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3b2_ded_hom",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
    });
    const pending = await fixture.buildPendingAnswerSession(start);
    const pendingClones = fixture.cloneAndAssertSameSeed(pending);
    const pendingStatement = "Yes, I am currently employed.";
    const pendingItem = pending.pending_answer_resolution!.unresolved_items[0]!;
    const lightPending = await fixture.captureLightSpecialOrdinary({
      label: "hom_pending_light",
      session: pendingClones.left,
      statement: pendingStatement,
      sourceTurnId: "turn_hom_pending",
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: pendingStatement,
          locale: "zh",
          pending_answer_resolution: {
            item_id: pendingItem.item_id,
            source_turn_id: pendingItem.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "user confirmed the pending employment fact",
          },
        }),
    });
    const legacyPending = await fixture.captureLegacyOrdinary({
      label: "hom_pending_legacy",
      session: pendingClones.right,
      statement: pendingStatement,
      sourceTurnId: "turn_hom_pending",
      locale: "zh",
      injectLegacyOutput: () => ({
        answer_interpretation: {
          classification: "clear_answer",
          extracted_items: [],
          unresolved_aspects: [],
          explanation: "The user confirmed the pending employment statement.",
          goal_change_target_quote: null,
        },
        understanding: {
          current_understanding_narrative:
            "The user is clarifying a previously unclear employment statement.",
          understood_labels: [],
          need_to_understand: [],
        },
        report_need_assessment: [],
        investigation_path: {
          current_focus: "",
          selected_need_id: null,
          formal_question: null,
          selection_reason: "synthetic_no_selection",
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
          response_text: "I recorded the clarified employment statement and will continue from there.",
          suggested_replies: [
            { label: "Stay", value: "I want to stay" },
            { label: "Leave", value: "I want to leave" },
            { label: "Unsure", value: "I am still comparing" },
          ],
        },
        pending_control_resolution: null,
        pending_answer_resolution: {
          item_id: pendingItem.item_id,
          source_turn_id: pendingItem.source_turn_id,
          resolution: "explicit",
          role_code: null,
          evidence_summary: "user confirmed the pending employment fact",
        },
        intake_protection_resolution: {
          kind: "valid_answer",
          evidence_summary: "synthetic protection judgment from this turn",
        },
        conflict_clarification_resolution: null,
      }),
    });
    const lightPendingSession = requireSession(lightPending, "hom_pending_light");
    const legacyPendingSession = requireSession(legacyPending, "hom_pending_legacy");
    assert.equal(lightPending.constructor_error, null, String(lightPending.constructor_error));
    assert.equal(legacyPending.constructor_error, null, String(legacyPending.constructor_error));
    assert.equal(isActivePendingAnswerResolution(lightPendingSession.pending_answer_resolution), false);
    assert.equal(isActivePendingAnswerResolution(legacyPendingSession.pending_answer_resolution), false);
    const lightPendingFacts = (lightPendingSession.decision_context?.reality_facts ?? []).filter(
      (row) => row.source_turn_id === pendingItem.source_turn_id,
    );
    const legacyPendingFacts = (legacyPendingSession.decision_context?.reality_facts ?? []).filter(
      (row) => row.source_turn_id === pendingItem.source_turn_id,
    );
    assert.ok(lightPendingFacts.length >= 1);
    assert.ok(legacyPendingFacts.length >= 1);
    assert.equal(lightPendingFacts[0]?.source_turn_id, pendingItem.source_turn_id);
    assert.equal(legacyPendingFacts[0]?.source_turn_id, pendingItem.source_turn_id);
    assert.equal(lightPendingFacts[0]?.statement, legacyPendingFacts[0]?.statement);
    assert.ok((lightPendingFacts[0]?.statement ?? "").includes(pendingItem.source_quote ?? "仍在职"));
    assert.deepEqual(
      [...(lightPendingFacts[0]?.fact_roles ?? [])].sort(),
      [...(legacyPendingFacts[0]?.fact_roles ?? [])].sort(),
    );
    assert.ok((lightPendingFacts[0]?.fact_roles ?? []).length >= 1);
    assert.equal(lightPendingFacts[0]?.user_confirmed, legacyPendingFacts[0]?.user_confirmed);
    assert.equal(
      lightPendingSession.intake_protection?.invalid_streak ?? 0,
      legacyPendingSession.intake_protection?.invalid_streak ?? 0,
    );
    assert.equal(
      lightPendingSession.decision_understanding?.budget.session_asked_count,
      legacyPendingSession.decision_understanding?.budget.session_asked_count,
    );

    const aspect = await fixture.captureLightSpecialOrdinary({
      label: "hom_control_aspect",
      session: start,
      statement: "The hard limit depends on something I still need to check.",
      sourceTurnId: "turn_hom_aspect",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "The hard limit depends on something I still need to check.",
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          unresolvedAspects: ["the binding time limit is still unchecked"],
        }),
    });
    const aspectSession = requireSession(aspect, "hom_control_aspect");
    const controlClones = fixture.cloneAndAssertSameSeed(aspectSession);
    const controlStatement = "The written offer expires in three weeks.";
    const lightControl = await fixture.captureLightSpecialOrdinary({
      label: "hom_control_light",
      session: controlClones.left,
      statement: controlStatement,
      sourceTurnId: "turn_hom_control",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: controlStatement,
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          changes: [
            {
              kind: "reality_fact",
              source_quote: controlStatement,
              role_code_hint: lastRole(aspectSession),
              certainty: "explicit",
              text: controlStatement,
            },
          ],
        }),
    });
    const legacyControl = await fixture.captureLegacyOrdinary({
      label: "hom_control_legacy",
      session: controlClones.right,
      statement: controlStatement,
      sourceTurnId: "turn_hom_control",
      locale: "en",
      injectLegacyOutput: ({ previousAssessment }) => ({
        answer_interpretation: {
          classification: "clear_answer",
          extracted_items: [
            {
              text: controlStatement,
              semantic_kind: "reality_fact",
              role_code_hint: lastRole(aspectSession),
              role_hint: null,
              certainty: "explicit",
              source_quote: controlStatement,
            },
          ],
          unresolved_aspects: [],
          explanation: "The user stated the written offer expiry.",
          goal_change_target_quote: null,
        },
        understanding: {
          current_understanding_narrative:
            "The user clarified the previously unresolved time limit.",
          understood_labels: [],
          need_to_understand: [],
        },
        report_need_assessment: previousAssessment,
        investigation_path: {
          current_focus: "",
          selected_need_id: null,
          formal_question: null,
          selection_reason: "synthetic_no_selection",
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
          response_text: "I recorded the clarified time limit and will continue the comparison.",
          suggested_replies: [
            { label: "Time", value: "The hard limit is the time window" },
            { label: "Money", value: "I cannot accept more than three months without income" },
            { label: "Family", value: "Family responsibility is a hard constraint" },
          ],
        },
        pending_control_resolution: null,
        pending_answer_resolution: null,
        intake_protection_resolution: {
          kind: "valid_answer",
          evidence_summary: "synthetic protection judgment from this turn",
        },
        conflict_clarification_resolution: null,
      }),
    });
    const lightControlSession = requireSession(lightControl, "hom_control_light");
    const legacyControlSession = requireSession(legacyControl, "hom_control_legacy");
    assert.equal(lightControl.constructor_error, null, String(lightControl.constructor_error));
    assert.equal(legacyControl.constructor_error, null, String(legacyControl.constructor_error));
    const lightControlFacts = addedFacts(aspectSession, lightControlSession);
    const legacyControlFacts = addedFacts(aspectSession, legacyControlSession);
    assert.ok(lightControlFacts.length >= 1);
    assert.ok(legacyControlFacts.length >= 1);
    assert.equal(lightControlFacts[0]?.source_turn_id, "turn_hom_control");
    assert.equal(legacyControlFacts[0]?.source_turn_id, "turn_hom_control");
    assert.equal(lightControlFacts[0]?.statement, controlStatement);
    assert.equal(legacyControlFacts[0]?.statement, controlStatement);
    const expectedControlRole = lastRole(aspectSession).split("/role/")[1] ?? "";
    assert.ok(expectedControlRole);
    assert.ok((lightControlFacts[0]?.fact_roles ?? []).includes(expectedControlRole));
    assert.ok((legacyControlFacts[0]?.fact_roles ?? []).includes(expectedControlRole));
    assert.equal(isActivePendingIntakeControl(lightControlSession.pending_intake_control), false);
    assert.equal(isActivePendingIntakeControl(legacyControlSession.pending_intake_control), false);
    assert.equal(
      lightControlSession.decision_understanding?.budget.session_asked_count,
      legacyControlSession.decision_understanding?.budget.session_asked_count,
    );

    const conflictSeed = fixture.withConflictClarification(
      fixture.cloneSession(start),
      "conflict_hom",
      ["fact_hom_a", "fact_hom_b"],
    );
    conflictSeed.decision_context = {
      ...conflictSeed.decision_context!,
      reality_facts: [
        ...(conflictSeed.decision_context?.reality_facts ?? []),
        {
          fact_id: "fact_hom_a",
          statement: "I can stay at the current company.",
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_hom_a",
          user_confirmed: false,
        },
        {
          fact_id: "fact_hom_b",
          statement: "I cannot stay; the only real option is the Austin offer.",
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_hom_b",
          user_confirmed: false,
        },
      ],
      conflicts: [
        ...(conflictSeed.decision_context?.conflicts ?? []),
        {
          conflict_id: "conflict_hom",
          fact_ids: ["fact_hom_a", "fact_hom_b"],
          conflict_field: "statement",
          statements_snapshot: [
            "I can stay at the current company.",
            "I cannot stay; the only real option is the Austin offer.",
          ],
          source_refs: [
            { fact_id: "fact_hom_a", source_stage: "collecting", source_turn_id: "turn_hom_a" },
            { fact_id: "fact_hom_b", source_stage: "collecting", source_turn_id: "turn_hom_b" },
          ],
          state: "open",
          resolution: null,
          user_confirmation: false,
          affects_preferred_path: true,
        },
      ],
    };
    const conflictClones = fixture.cloneAndAssertSameSeed(conflictSeed);
    const conflictStatement = "The first statement is the accurate one.";
    const lightConflict = await fixture.captureLightSpecialOrdinary({
      label: "hom_conflict_light",
      session: conflictClones.left,
      statement: conflictStatement,
      sourceTurnId: "turn_hom_conflict",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: conflictStatement,
          locale: "en",
          conflict_clarification_resolution: {
            conflict_id: "conflict_hom",
            resolution: "select_fact",
            selected_fact_id: "fact_hom_a",
            intent_certainty: "explicit",
            evidence_summary: "user explicitly chose the first recorded statement",
          },
        }),
    });
    const legacyConflict = await fixture.captureLegacyOrdinary({
      label: "hom_conflict_legacy",
      session: conflictClones.right,
      statement: conflictStatement,
      sourceTurnId: "turn_hom_conflict",
      locale: "en",
      injectLegacyOutput: () => ({
        answer_interpretation: {
          classification: "clear_answer",
          extracted_items: [],
          unresolved_aspects: [],
          explanation: "The user selected the first recorded statement.",
          goal_change_target_quote: null,
        },
        understanding: {
          current_understanding_narrative:
            "The user resolved which of the two recorded statements is accurate.",
          understood_labels: [],
          need_to_understand: [],
        },
        report_need_assessment: [],
        investigation_path: {
          current_focus: "",
          selected_need_id: null,
          formal_question: null,
          selection_reason: "synthetic_no_selection",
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
          response_text: "I kept the selected statement and closed that clarification.",
          suggested_replies: [
            { label: "Stay", value: "I want to stay" },
            { label: "Leave", value: "I want to leave" },
            { label: "Unsure", value: "I am still comparing" },
          ],
        },
        pending_control_resolution: null,
        pending_answer_resolution: null,
        intake_protection_resolution: {
          kind: "valid_answer",
          evidence_summary: "synthetic protection judgment from this turn",
        },
        conflict_clarification_resolution: {
          conflict_id: "conflict_hom",
          resolution: "select_fact",
          selected_fact_id: "fact_hom_a",
          intent_certainty: "explicit",
          evidence_summary: "user explicitly chose the first recorded statement",
        },
      }),
    });
    assert.equal(lightConflict.constructor_error, null, String(lightConflict.constructor_error));
    assert.equal(legacyConflict.constructor_error, null, String(legacyConflict.constructor_error));
    const lightConflictSession = requireSession(lightConflict, "hom_conflict_light");
    const legacyConflictSession = requireSession(legacyConflict, "hom_conflict_legacy");
    const lightResolved = (lightConflictSession.decision_context?.conflicts ?? []).find(
      (row) => row.conflict_id === "conflict_hom",
    );
    const legacyResolved = (legacyConflictSession.decision_context?.conflicts ?? []).find(
      (row) => row.conflict_id === "conflict_hom",
    );
    assert.equal(lightResolved?.conflict_id, "conflict_hom");
    assert.equal(legacyResolved?.conflict_id, "conflict_hom");
    assert.equal(lightResolved?.state, "clarified");
    assert.equal(legacyResolved?.state, "clarified");
    assert.equal(lightResolved?.user_confirmation, true);
    assert.equal(legacyResolved?.user_confirmation, true);
    assert.deepEqual(lightResolved?.fact_ids, ["fact_hom_a", "fact_hom_b"]);
    assert.deepEqual(legacyResolved?.fact_ids, ["fact_hom_a", "fact_hom_b"]);
    assert.match(String(lightResolved?.resolution ?? ""), /fact_hom_a/);
    assert.match(String(legacyResolved?.resolution ?? ""), /fact_hom_a/);
    assert.equal(
      lightConflictSession.intake_protection?.invalid_streak ?? 0,
      legacyConflictSession.intake_protection?.invalid_streak ?? 0,
    );
    assert.equal(
      lightConflictSession.decision_understanding?.budget.session_asked_count,
      legacyConflictSession.decision_understanding?.budget.session_asked_count,
    );
  });

  await fixture.restoreDi21DateClock();
  console.log("\nCALL_COUNTS");
  console.log(JSON.stringify(callCounts, null, 2));
  console.log("VOLUME_TABLE");
  console.log(JSON.stringify(volumeRows, null, 2));
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
