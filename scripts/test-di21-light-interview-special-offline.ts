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
    const coexistUnderstanding = await fixture.buildUnderstandingFromSession(coexist);
    const coexistBuilt = special.buildLightSpecialInterviewRequest({
      session: coexist,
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
    const answerUnderstanding = await fixture.buildUnderstandingFromSession(pendingAnswer);
    const answerBuilt = special.buildLightSpecialInterviewRequest({
      session: pendingAnswer,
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
    const controlUnderstanding = await fixture.buildUnderstandingFromSession(pendingControl);
    const controlBuilt = special.buildLightSpecialInterviewRequest({
      session: pendingControl,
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
    const conflictUnderstanding = await fixture.buildUnderstandingFromSession(conflictOnly);
    const conflictBuilt = special.buildLightSpecialInterviewRequest({
      session: conflictOnly,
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
    assert.ok(
      (boundSession.decision_context?.constraints ?? []).some(
        (row) => row.source_turn_id === "turn_b2_pending_explicit" || row.source_turn_id === item.source_turn_id,
      ) || (boundSession.decision_context?.reality_facts ?? []).length >=
        (pendingSession.decision_context?.reality_facts ?? []).length,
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
    const emptySession = emptyClarify.session ?? aspectSession;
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
      uncertainSession = round.session ?? uncertainSession;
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
          conflict_clarification_resolution: {
            conflict_id: sent!.conflict_id,
            resolution: "uncertain",
            selected_fact_id: null,
            intent_certainty: "ambiguous",
            evidence_summary: "user did not choose a fact",
          },
        }),
    });
    const ambiguousSession = ambiguous.session ?? finalized;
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
    const validAfter = await fixture.captureLightSpecialOpening({
      label: "open_valid_after",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3b2_open_bad",
      sourceTurnId: "turn_open_valid_after",
      session: nextStart,
      rejectedOpeningTurnIds: ["turn_open_bad"],
    });
    const validSession = requireSession(validAfter, "open_valid_after");
    assert.equal(validAfter.opening_decision, "accept:usable");
    assert.ok(validSession.decision_context);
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
      rejectedOpeningTurnIds: ["turn_same_a"],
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

    const planMut = cloneJson(inbound);
    assert.ok(planMut.decision_understanding?.last_sent_question?.plan_id);
    planMut.decision_understanding.last_sent_question = {
      ...planMut.decision_understanding.last_sent_question,
      plan_id: "plan_changed",
    };
    const stalePlan = special.parseLightSpecialInterviewOutput(
      output,
      built.request,
      planMut,
      built.binding,
      understanding,
    );
    assert.equal(stalePlan.ok, false);
    if (!stalePlan.ok) {
      assert.equal(stalePlan.status, "rejected");
      assert.equal(stalePlan.reason, "stale_plan");
    }
    if (legal.ok) {
      const staleAdapt = special.adaptLightSpecialInterviewOutput({
        parsed: legal.output,
        request: built.request,
        session: planMut,
        understanding,
        binding: built.binding,
      });
      assert.equal(staleAdapt.ok, false);
      if (!staleAdapt.ok) {
        assert.equal(staleAdapt.status, "rejected");
        assert.equal(staleAdapt.reason, "stale_plan");
      }
    }
    const missingPlan = cloneJson(inbound);
    if (missingPlan.decision_understanding) {
      missingPlan.decision_understanding.last_sent_question = null;
    }
    const staleMissing = special.parseLightSpecialInterviewOutput(
      output,
      built.request,
      missingPlan,
      built.binding,
      understanding,
    );
    assert.equal(staleMissing.ok, false);
    if (!staleMissing.ok) assert.equal(staleMissing.reason, "stale_plan");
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
    const after = invalid.session ?? pending;
    assert.equal(isActivePendingAnswerResolution(after.pending_answer_resolution), true);
    assert.equal(addedFacts(pending, after).length, 0);
    const afterBudget = after.decision_understanding?.budget
      ? budgetOf(after)
      : before;
    assert.equal(afterBudget.asked, before.asked);
    assert.ok(afterBudget.effective <= before.effective + 0);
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
    const marcusLight = await fixture.captureLightFirstTurn({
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
      lightRound: await fixture.captureLightFirstTurn({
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
      lightRound: await fixture.captureLightFirstTurn({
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
      lightRound: await fixture.captureLightOrdinary({
        label: "vol_ord_light",
        session: ordinaryClones.right,
        statement: ordinaryStatement,
        sourceTurnId: "turn_ordinary",
        locale: "zh",
        askMode: "ask",
        extractConstraint: true,
      }),
    });
    for (const item of scenes) {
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
        fixed_reduction_percent: Number(reduction.toFixed(2)),
        call_count: item.lightRound.call_count,
      });
      assert.ok(reduction >= 60, `${item.scene}_fixed_reduction:${reduction}`);
      assert.equal(item.lightRound.call_count, 1);
    }

    const pending = await fixture.buildPendingAnswerSession(ordinaryBase);
    const pendingUnderstanding = await fixture.buildUnderstandingFromSession(pending);
    const pendingBuilt = special.buildLightSpecialInterviewRequest({
      session: pending,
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
