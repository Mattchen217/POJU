/**
 * DI21 R3-C final review and explicit click authorization — offline acceptance.
 *
 *   node --import tsx scripts/test-di21-light-interview-final-review-offline.ts
 *
 * Synthetic fixtures only. Collection uses the real B2 AdaptiveTurn chain.
 * Post-stop edits use the dedicated final-review write path. No live model,
 * real storage, production wiring, Freeze, or secrets.
 */

import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import dns from "node:dns";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { join } from "node:path";
import type { POJUSessionState } from "../lib/poju/types";
import type { ModelAnswerDraft } from "../lib/poju/decision-intake/types";

const OFFLINE_BLOCK = "di21_light_interview_final_review_offline_network_blocked";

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

function assertNoSideEffects(session: POJUSessionState, label: string) {
  assert.equal(session.decision_context?.status, "draft", `${label}_dc_not_draft`);
  assert.equal((session.confirmation_events ?? []).length, 0, `${label}_confirm_event`);
  assert.equal(session.pending_decision_report_job_id ?? null, null, `${label}_report_job`);
}

async function main() {
  const { installIntakeR6TestGlobals } = await import("./fixtures/test-browser-globals");
  installIntakeR6TestGlobals("dev_r3c_final_review");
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
  const reviewMod = await import(
    "../lib/poju/decision-intake/light-interview-final-review"
  );
  const { sessionReadyForFinalConfirm } = await import(
    "../lib/poju/decision-intake/confirm-and-freeze"
  );
  const {
    activeTargets,
    answerEventFromModelDraft,
    answerEventFromFinalReviewDraft,
    correctableFactIds,
    correctablePriorAnswers,
  } = await import("../lib/poju/decision-intake/answer-interpretation");
  const { finalizeClarificationClaimsForDurableCommit } = await import(
    "../lib/poju/decision-intake/adaptive-turn"
  );
  const { refreshDecisionUnderstanding } = await import(
    "../lib/poju/decision-intake/understanding-state"
  );
  const { isActivePendingAnswerResolution } = await import(
    "../lib/poju/decision-intake/pending-answer-resolution"
  );
  const { isActivePendingIntakeControl } = await import(
    "../lib/poju/decision-intake/pending-intake-control"
  );
  const { applyAnswerEventToSessionDc } = await import(
    "../lib/poju/decision-intake/apply-answer-to-dc"
  );
  const { evaluatePrimaryNeedStructuralEligibility } = await import(
    "../lib/poju/decision-intake/report-need-primary-contract"
  );
  const { REPORT_INFORMATION_NEEDS, reportInformationNeedById } = await import(
    "../lib/poju/decision-intake/report-information-needs.v1"
  );
  const { resolveDdrIdsForDir, blueprintAllowsDir } = await import(
    "../lib/poju/decision-intake/blueprint"
  );
  const { dirDefinitionById } = await import(
    "../lib/poju/decision-context/catalog/dir-definition-catalog.v1"
  );
  const { lightInterviewFactHasBeenCorrected } = await import(
    "../lib/poju/decision-intake/light-interview"
  );

  await fixture.enableDi21DateClock(fixture.DI21_SYNTH_NOW);
  console.log("DI21 light interview final review R3-C (offline)\n");

  await check("production_barrel_does_not_import_final_review", () => {
    const indexText = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/index.ts"),
      "utf8",
    );
    assert.equal(indexText.includes("light-interview-final-review"), false);
  });

  let modelCalls = 0;
  const persist = fixture.createIsolatedMemoryPersist();

  function interpretFromSynthetic(input: {
    request: { init_only: boolean; inquiry: { can_ask: boolean } };
    statement: string;
    locale: string;
    classification?: string;
    protectionKind?: string;
    changes?: Array<Record<string, unknown>>;
    correction?: { target_fact_id: string; role_code: string } | null;
    unresolvedAspects?: string[];
  }) {
    modelCalls += 1;
    return fixture.syntheticLightSpecialOutput({
      request: input.request as never,
      statement: input.statement,
      locale: input.locale,
      classification: input.classification,
      protectionKind: input.protectionKind,
      changes: input.changes,
      correction: input.correction,
      unresolvedAspects: input.unresolvedAspects,
      askMode: "no_ask",
    });
  }

  async function collectUntilReady(sessionId: string): Promise<{
    session: POJUSessionState;
    collectionCalls: number;
  }> {
    let collectionCalls = 0;
    const opening = await fixture.captureLightSpecialOpening({
      label: `${sessionId}_open`,
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId,
      sourceTurnId: `${sessionId}_open`,
    });
    collectionCalls += opening.call_count;
    assert.equal(opening.constructor_error, null, String(opening.constructor_error));
    let session = requireSession(opening, `${sessionId}_open`);
    let round = opening;
    if (round.plan && round.authorized_question) {
      const attached = await fixture.attachLightSpecialAuthorizedSend({
        round,
        turnId: `${sessionId}_open`,
        assistantTurnId: `${sessionId}_asst_open`,
        locale: "en",
      });
      session = attached.session;
    }
    for (let i = 0; i < 20; i += 1) {
      session = refreshDecisionUnderstanding(session, { now: fixture.DI21_SYNTH_NOW });
      if (sessionReadyForFinalConfirm(session)) {
        assert.equal(session.decision_understanding?.last_sent_question ?? null, null);
        return { session, collectionCalls };
      }
      const last = session.decision_understanding?.last_sent_question;
      if (!last) {
        throw new Error(`${sessionId}_missing_last_sent_before_stop`);
      }
      const role = last.fact_role_codes?.[0];
      if (!role) throw new Error(`${sessionId}_missing_role_code`);
      const statement = `I confirm this collected detail for the current question: ${role}.`;
      const isConstraint = role.includes("constraint");
      round = await fixture.captureLightSpecialOrdinary({
        label: `${sessionId}_r${i}`,
        session,
        statement,
        sourceTurnId: `${sessionId}_turn_${i}`,
        locale: "en",
        injectOutput: ({ request }) => {
          collectionCalls += 0;
          return fixture.syntheticLightSpecialOutput({
            request,
            statement,
            locale: "en",
            changes: [
              isConstraint
                ? {
                    kind: "constraint",
                    source_quote: statement,
                    role_code_hint: role,
                    certainty: "explicit",
                    text: statement,
                    constraint_category: "time",
                    rigidity: "hard",
                  }
                : {
                    kind: "reality_fact",
                    source_quote: statement,
                    role_code_hint: role,
                    certainty: "explicit",
                    text: statement,
                  },
            ],
          });
        },
      });
      collectionCalls += round.call_count;
      assert.equal(round.constructor_error, null, String(round.constructor_error));
      session = requireSession(round, `${sessionId}_r${i}`);
      if (round.plan && round.authorized_question) {
        const attached = await fixture.attachLightSpecialAuthorizedSend({
          round,
          turnId: `${sessionId}_turn_${i}`,
          assistantTurnId: `${sessionId}_asst_${i}`,
          locale: "en",
        });
        session = attached.session;
      }
    }
    session = refreshDecisionUnderstanding(session, { now: fixture.DI21_SYNTH_NOW });
    if (!sessionReadyForFinalConfirm(session)) {
      throw new Error(
        `${sessionId}_did_not_stop:${session.decision_understanding?.readiness.verdict}:${session.decision_understanding?.readiness.can_ask}`,
      );
    }
    assert.equal(session.decision_understanding?.last_sent_question ?? null, null);
    return { session, collectionCalls };
  }

  async function continueUntilStop(input: {
    session: POJUSessionState;
    sessionId: string;
    locale: string;
    until: "ready" | "hard_budget";
    answerStyle: "explicit" | "estimate";
  }): Promise<POJUSessionState> {
    const originalClock = fixture.DI21_SYNTH_NOW;
    const planTimeFromId = (planId: string | null | undefined): string | null => {
      if (!planId) return null;
      const match = /(20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/.exec(planId);
      return match?.[1] ?? null;
    };
    const readPlan = (
      plan: unknown,
    ): { plan_id: string; budget_cost: number } | null => {
      if (!plan || typeof plan !== "object") return null;
      if (!("plan_id" in plan) || !("budget_cost" in plan)) return null;
      const planId = plan.plan_id;
      const budgetCost = plan.budget_cost;
      if (typeof planId !== "string" || typeof budgetCost !== "number") return null;
      return { plan_id: planId, budget_cost: budgetCost };
    };
    const firstSent = input.session.decision_understanding?.last_sent_question ?? null;
    const startIso =
      planTimeFromId(firstSent?.plan_id) ??
      (Number.isFinite(Date.parse(originalClock)) ? originalClock : new Date().toISOString());
    let clockMs = Date.parse(startIso);
    if (!Number.isFinite(clockMs)) {
      throw new Error(`${input.sessionId}_invalid_start_clock:${startIso}`);
    }
    let session = input.session;
    try {
      for (let i = 0; i < 20; i += 1) {
        clockMs += 60_000;
        const nowIso = new Date(clockMs).toISOString();
        await fixture.setDi21DateClock(nowIso);
        const expiresAt = session.intake_protection?.session_expires_at ?? null;
        if (expiresAt && Date.parse(nowIso) >= Date.parse(expiresAt)) {
          throw new Error(`${input.sessionId}_clock_reached_session_expiry:${nowIso}:${expiresAt}`);
        }
        session = refreshDecisionUnderstanding(session, { now: nowIso });
        const verdict = session.decision_understanding?.readiness.verdict;
        if (input.until === "hard_budget" && verdict === "hard_budget_exhausted") {
          assert.equal(sessionReadyForFinalConfirm(session), true);
          assert.equal(session.decision_understanding?.last_sent_question ?? null, null);
          return session;
        }
        if (input.until === "ready" && sessionReadyForFinalConfirm(session)) {
          assert.equal(session.decision_understanding?.last_sent_question ?? null, null);
          return session;
        }
        if (sessionReadyForFinalConfirm(session) && input.until === "hard_budget") {
          throw new Error(
            `${input.sessionId}_stopped_before_hard_budget:${verdict}:${session.decision_understanding?.readiness.reasons.join(",")}`,
          );
        }
        const last = session.decision_understanding?.last_sent_question;
        if (!last) {
          throw new Error(`${input.sessionId}_missing_last_sent_before_stop`);
        }
        const role = last.fact_role_codes?.[0];
        if (!role) throw new Error(`${input.sessionId}_missing_role_code`);
        const statement =
          input.answerStyle === "estimate"
            ? `I estimate this collected detail for the current question: ${role}.`
            : `I confirm this collected detail for the current question: ${role}.`;
        const isConstraint = role.includes("constraint");
        const useEstimate = input.answerStyle === "estimate" && !isConstraint;
        const certainty = useEstimate ? "estimated" : "explicit";
        const userTurnId = `${input.sessionId}_turn_${i}_${clockMs}`;
        const assistantTurnId = `${input.sessionId}_asst_${i}_${clockMs}`;
        const round = await fixture.captureLightSpecialOrdinary({
          label: `${input.sessionId}_r${i}`,
          session,
          statement,
          sourceTurnId: userTurnId,
          locale: input.locale,
          now: nowIso,
          injectOutput: ({ request }) =>
            fixture.syntheticLightSpecialOutput({
              request,
              statement,
              locale: input.locale,
              classification: useEstimate ? "estimate" : "clear_answer",
              protectionKind: useEstimate ? "valid_uncertain" : "valid_answer",
              changes: [
                isConstraint
                  ? {
                      kind: "constraint",
                      source_quote: statement,
                      role_code_hint: role,
                      certainty,
                      text: statement,
                      constraint_category: "time",
                      rigidity: "hard",
                    }
                  : {
                      kind: "reality_fact",
                      source_quote: statement,
                      role_code_hint: role,
                      certainty,
                      text: statement,
                    },
              ],
            }),
        });
        assert.equal(round.constructor_error, null, String(round.constructor_error));
        session = requireSession(round, `${input.sessionId}_r${i}`);
        const nextPlan = readPlan(round.plan);
        if (nextPlan && round.authorized_question) {
          if (nextPlan.plan_id === last.plan_id) {
            throw new Error(
              `${input.sessionId}_duplicate_plan_id:${nextPlan.plan_id}:${nowIso}`,
            );
          }
          const messagesBefore = (session.messages ?? []).length;
          const askedBefore =
            session.decision_understanding?.budget.session_asked_count ?? 0;
          const attached = await fixture.attachLightSpecialAuthorizedSend({
            round,
            turnId: userTurnId,
            assistantTurnId,
            locale: input.locale,
            now: nowIso,
          });
          assert.equal(attached.attached, true);
          session = attached.session;
          assert.equal((session.messages ?? []).length, messagesBefore + 1);
          const sent = session.decision_understanding?.last_sent_question;
          assert.ok(sent);
          assert.equal(sent?.plan_id, nextPlan.plan_id);
          assert.equal(sent?.question_text, round.authorized_question);
          assert.equal(
            attached.asked_count_after - attached.asked_count_before,
            nextPlan.budget_cost,
          );
          assert.equal(
            (session.decision_understanding?.budget.session_asked_count ?? 0) - askedBefore,
            nextPlan.budget_cost,
          );
        } else if (round.plan || round.authorized_question) {
          throw new Error(
            `${input.sessionId}_incomplete_send:${String(round.plan)}:${String(round.authorized_question)}`,
          );
        }
      }
      session = refreshDecisionUnderstanding(session, {
        now: new Date(clockMs).toISOString(),
      });
      throw new Error(
        `${input.sessionId}_did_not_stop:${session.decision_understanding?.readiness.verdict}:${session.decision_understanding?.readiness.can_ask}`,
      );
    } finally {
      await fixture.setDi21DateClock(originalClock);
    }
  }

  async function collectAuthorizedOptionThenStop(sessionId: string): Promise<{
    session: POJUSessionState;
    optionFactId: string;
    optionTurnId: string;
  }> {
    const start = await fixture.buildAnswerSession({
      sessionId,
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const constraintStatement = "硬限制是当前审查窗口。";
    const r1 = await fixture.captureLightSpecialOrdinary({
      label: `${sessionId}_corr_r1`,
      session: start,
      statement: constraintStatement,
      sourceTurnId: `${sessionId}_corr_r1`,
      locale: "zh",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: constraintStatement,
          locale: "zh",
          askMode: "ask",
          preferredNeedId: fixture.DI21_NEED_ON_TABLE,
          changes: [
            {
              kind: "constraint",
              source_quote: constraintStatement,
              role_code_hint: fixture.DI21_CONSTRAINT_ROLE,
              certainty: "explicit",
              text: constraintStatement,
              constraint_category: "time",
              rigidity: "hard",
            },
          ],
        }),
    });
    assert.equal(r1.constructor_error, null, String(r1.constructor_error));
    assert.ok(r1.session && r1.plan && r1.authorized_question);
    if (!(r1.plan.need_ids ?? []).includes(fixture.DI21_NEED_ON_TABLE)) {
      throw new Error(
        `${sessionId}_option_need_unavailable:${JSON.stringify({
          can_ask: r1.special_request?.inquiry.can_ask ?? null,
          plan_needs: r1.plan.need_ids ?? [],
          plan_roles: r1.plan.fact_role_codes ?? [],
        })}`,
      );
    }
    assert.equal((r1.plan.fact_role_codes ?? []).includes(fixture.DI21_OPTION_ROLE), true);
    const attached = await fixture.attachLightSpecialAuthorizedSend({
      round: r1,
      turnId: `${sessionId}_corr_r1`,
      assistantTurnId: `${sessionId}_asst_r1`,
      locale: "zh",
      now: fixture.DI21_SYNTH_NOW,
    });
    const optionTurnId = `${sessionId}_corr_write`;
    const r2 = await fixture.captureLightSpecialOrdinary({
      label: `${sessionId}_corr_write`,
      session: attached.session,
      statement: fixture.CONSEC_R2_OPTION_ANSWER,
      sourceTurnId: optionTurnId,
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
    let session = requireSession(r2, `${sessionId}_corr_write`);
    assert.equal(r2.constructor_error, null, String(r2.constructor_error));
    const optionFact = (session.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === optionTurnId,
    );
    assert.ok(optionFact, `${sessionId}_option_fact_missing`);
    if (r2.plan && r2.authorized_question) {
      const sent = await fixture.attachLightSpecialAuthorizedSend({
        round: r2,
        turnId: optionTurnId,
        assistantTurnId: `${sessionId}_asst_write`,
        locale: "zh",
      });
      session = sent.session;
    }
    session = await continueUntilStop({
      session,
      sessionId,
      locale: "zh",
      until: "ready",
      answerStyle: "explicit",
    });
    return { session, optionFactId: optionFact!.fact_id, optionTurnId };
  }

  async function collectHardBudgetOpenNeedStop(sessionId: string): Promise<POJUSessionState> {
    const opening = await fixture.captureLightSpecialOpening({
      label: `${sessionId}_open`,
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId,
      sourceTurnId: `${sessionId}_open`,
    });
    assert.equal(opening.constructor_error, null, String(opening.constructor_error));
    let session = requireSession(opening, `${sessionId}_open`);
    if (opening.plan && opening.authorized_question) {
      const attached = await fixture.attachLightSpecialAuthorizedSend({
        round: opening,
        turnId: `${sessionId}_open`,
        assistantTurnId: `${sessionId}_asst_open`,
        locale: "en",
      });
      session = attached.session;
    }
    return continueUntilStop({
      session,
      sessionId,
      locale: "en",
      until: "hard_budget",
      answerStyle: "estimate",
    });
  }

  async function collectReadyEstimateStop(sessionId: string): Promise<POJUSessionState> {
    const opening = await fixture.captureLightSpecialOpening({
      label: `${sessionId}_open`,
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId,
      sourceTurnId: `${sessionId}_open`,
    });
    assert.equal(opening.constructor_error, null, String(opening.constructor_error));
    let session = requireSession(opening, `${sessionId}_open`);
    if (opening.plan && opening.authorized_question) {
      const attached = await fixture.attachLightSpecialAuthorizedSend({
        round: opening,
        turnId: `${sessionId}_open`,
        assistantTurnId: `${sessionId}_asst_open`,
        locale: "en",
      });
      session = attached.session;
    }
    session = await continueUntilStop({
      session,
      sessionId,
      locale: "en",
      until: "ready",
      answerStyle: "estimate",
    });
    assert.equal(session.decision_understanding?.readiness.verdict, "ready_for_final_confirm");
    assert.equal(sessionReadyForFinalConfirm(session), true);
    return session;
  }

  function lastSentRole(session: POJUSessionState): string {
    const role = session.decision_understanding?.last_sent_question?.fact_role_codes?.[0];
    if (!role) throw new Error("missing_last_sent_role");
    return role;
  }

  async function collectClarifiedConflictThenReady(sessionId: string): Promise<{
    session: POJUSessionState;
    conflictId: string;
    selectedFactId: string;
    unselectedFactId: string;
  }> {
    const start = await fixture.buildAnswerSession({
      sessionId,
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which options are actually available right now?",
    });
    const first = "I can stay at the current company.";
    const write = await fixture.captureLightSpecialOrdinary({
      label: `${sessionId}_conflict_first`,
      session: start,
      statement: first,
      sourceTurnId: `${sessionId}_cf_first`,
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
              role_code_hint: lastSentRole(start),
              certainty: "explicit",
              text: first,
            },
          ],
        }),
    });
    const afterFirst = requireSession(write, `${sessionId}_conflict_first`);
    const second = "I cannot stay; the only real option is the Austin offer.";
    const contradicted = await fixture.captureLightSpecialOrdinary({
      label: `${sessionId}_conflict_second`,
      session: afterFirst,
      statement: second,
      sourceTurnId: `${sessionId}_cf_second`,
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
              role_code_hint: lastSentRole(afterFirst),
              certainty: "explicit",
              text: second,
            },
          ],
        });
      },
    });
    let conflictSession = requireSession(contradicted, `${sessionId}_conflict_second`);
    const open = (conflictSession.decision_context?.conflicts ?? []).filter(
      (row) => row.state === "open",
    );
    if (open.length < 1) {
      throw new Error(`${sessionId}_open_conflict_missing`);
    }
    const conflict = open[0]!;
    if (contradicted.plan && contradicted.authorized_question) {
      const attached = await fixture.attachLightSpecialAuthorizedSend({
        round: contradicted,
        turnId: `${sessionId}_cf_second`,
        assistantTurnId: `${sessionId}_asst_cf_second`,
        locale: "en",
      });
      conflictSession = attached.session;
    }
    const sent = conflictSession.decision_understanding?.last_sent_question?.conflict_clarification;
    if (!sent) {
      throw new Error(`${sessionId}_conflict_clarification_not_sent`);
    }
    const selectedFactId = sent.fact_ids[0];
    const unselectedFactId = sent.fact_ids.find((id) => id !== selectedFactId);
    if (!selectedFactId || !unselectedFactId) {
      throw new Error(`${sessionId}_conflict_member_ids_missing`);
    }
    const selected = await fixture.captureLightSpecialOrdinary({
      label: `${sessionId}_conflict_select`,
      session: conflictSession,
      statement: "The first statement is the accurate one.",
      sourceTurnId: `${sessionId}_cf_select`,
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "The first statement is the accurate one.",
          locale: "en",
          conflict_clarification_resolution: {
            conflict_id: sent.conflict_id,
            resolution: "select_fact",
            selected_fact_id: selectedFactId,
            intent_certainty: "explicit",
            evidence_summary: "user explicitly chose the first recorded statement",
          },
        }),
    });
    let selectedSession = requireSession(selected, `${sessionId}_conflict_select`);
    const resolved = (selectedSession.decision_context?.conflicts ?? []).find(
      (row) => row.conflict_id === sent.conflict_id,
    );
    if (resolved?.state !== "clarified" || resolved.user_confirmation !== true) {
      throw new Error(`${sessionId}_conflict_not_clarified`);
    }
    const parsed = JSON.parse(resolved.resolution ?? "") as { selected_fact_id?: unknown };
    if (parsed.selected_fact_id !== selectedFactId) {
      throw new Error(`${sessionId}_selected_fact_mismatch:${String(parsed.selected_fact_id)}`);
    }
    if (selected.plan && selected.authorized_question) {
      const attached = await fixture.attachLightSpecialAuthorizedSend({
        round: selected,
        turnId: `${sessionId}_cf_select`,
        assistantTurnId: `${sessionId}_asst_cf_select`,
        locale: "en",
      });
      selectedSession = attached.session;
    }
    const readySession = await continueUntilStop({
      session: selectedSession,
      sessionId,
      locale: "en",
      until: "ready",
      answerStyle: "explicit",
    });
    assert.equal(readySession.decision_understanding?.readiness.verdict, "ready_for_final_confirm");
    return {
      session: readySession,
      conflictId: sent.conflict_id,
      selectedFactId,
      unselectedFactId,
    };
  }

  function scanEligibleOpenNeeds(session: POJUSessionState): {
    hits: Array<{
      need_id: string;
      role_code: string;
      dir_id: string;
      fact_role: string;
      ddr_ids: string[];
    }>;
    rejects: Array<{ need_id: string; reason: string }>;
  } {
    const hits: Array<{
      need_id: string;
      role_code: string;
      dir_id: string;
      fact_role: string;
      ddr_ids: string[];
    }> = [];
    const rejects: Array<{ need_id: string; reason: string }> = [];
    for (const need of REPORT_INFORMATION_NEEDS) {
      const eligible = evaluatePrimaryNeedStructuralEligibility({
        need_id: need.need_id,
        blueprint: session.decision_blueprint,
        dc: session.decision_context,
      });
      if (!eligible.eligible) {
        rejects.push({ need_id: need.need_id, reason: eligible.reason });
        continue;
      }
      const ssot = reportInformationNeedById(need.need_id);
      if (!ssot) {
        rejects.push({ need_id: need.need_id, reason: "need_not_in_ssot" });
        continue;
      }
      for (const roleRef of ssot.fact_role_refs) {
        if (!ssot.dir_ids.includes(roleRef.dir_id)) {
          rejects.push({
            need_id: need.need_id,
            reason: `fact_role_dir_not_in_need:${roleRef.dir_id}`,
          });
          continue;
        }
        if (
          !session.decision_blueprint ||
          !blueprintAllowsDir(session.decision_blueprint, roleRef.dir_id)
        ) {
          rejects.push({
            need_id: need.need_id,
            reason: `dir_out_of_blueprint:${roleRef.dir_id}`,
          });
          continue;
        }
        const catalog = dirDefinitionById(roleRef.dir_id);
        if (!catalog?.required_fact_roles.includes(roleRef.fact_role)) {
          rejects.push({
            need_id: need.need_id,
            reason: `fact_role_not_in_catalog:${roleRef.dir_id}/${roleRef.fact_role}`,
          });
          continue;
        }
        const ddrIds = resolveDdrIdsForDir(
          roleRef.dir_id,
          session.decision_blueprint ?? null,
        );
        if (!ddrIds.length || ddrIds.some((id) => id.startsWith("DDR_FOR_"))) {
          rejects.push({
            need_id: need.need_id,
            reason: `ddr_mapping_invalid:${roleRef.dir_id}`,
          });
          continue;
        }
        hits.push({
          need_id: need.need_id,
          role_code: `v1/dir/${roleRef.dir_id}/role/${roleRef.fact_role}`,
          dir_id: roleRef.dir_id,
          fact_role: roleRef.fact_role,
          ddr_ids: ddrIds,
        });
      }
    }
    return { hits, rejects };
  }

  function authorizedHistoricalSupplementRole(
    session: POJUSessionState,
    review: { evidence_refs: Array<{ kind: string; id: string; current: boolean }> },
  ): {
    fact_id: string;
    source_turn_id: string;
    role_code: string;
    dir_id: string;
    fact_role: string;
    statement: string;
  } {
    const sources = new Map(
      (session.intake_answer_sources ?? []).map((row) => [row.source_turn_id, row] as const),
    );
    const currentIds = new Set(
      review.evidence_refs
        .filter((row) => row.kind === "reality_fact" && row.current)
        .map((row) => row.id),
    );
    const refs = reviewMod.buildFinalReviewEditReferences({
      session,
      review: review as never,
    });
    const candidates: Array<{
      fact_id: string;
      source_turn_id: string;
      role_code: string;
      dir_id: string;
      fact_role: string;
    }> = [];
    for (const fact of session.decision_context?.reality_facts ?? []) {
      if (!currentIds.has(fact.fact_id)) continue;
      if (!fact.source_turn_id) continue;
      const record = sources.get(fact.source_turn_id);
      if (!record) continue;
      for (const dirId of fact.related_dir_ids ?? []) {
        for (const role of fact.fact_roles ?? []) {
          const code = `v1/dir/${dirId}/role/${role}`;
          if (!record.authorized_role_codes.includes(code)) continue;
          const sourceKeys = new Set(
            refs
              .filter((row) => row.kind !== "correction_target" && row.role_code === code)
              .map((row) =>
                row.kind === "open_need"
                  ? `need:${row.need_id ?? ""}`
                  : `asr:${row.source_turn_id ?? ""}`,
              ),
          );
          if (sourceKeys.size !== 1) continue;
          candidates.push({
            fact_id: fact.fact_id,
            source_turn_id: fact.source_turn_id,
            role_code: code,
            dir_id: dirId,
            fact_role: role,
          });
        }
      }
    }
    const unique = candidates.find((row) => {
      const sameRole = candidates.filter((item) => item.role_code === row.role_code);
      const factIds = new Set(sameRole.map((item) => item.fact_id));
      const turnIds = new Set(sameRole.map((item) => item.source_turn_id));
      return factIds.size === 1 && turnIds.size === 1 && !row.role_code.includes("constraint");
    });
    if (!unique) {
      throw new Error(
        `no_unique_historically_authorized_supplement_source:${JSON.stringify(candidates)}`,
      );
    }
    return {
      ...unique,
      statement: `I supplement the currently authorized ${unique.fact_role} detail for this decision.`,
    };
  }

  function authorizedOptionStopSource(
    session: POJUSessionState,
    review: { evidence_refs: Array<{ kind: string; id: string; current: boolean }> },
    optionFactId: string,
    optionTurnId: string,
  ): {
    fact_id: string;
    source_turn_id: string;
    role_code: string;
    dir_id: string;
    fact_role: string;
  } {
    assert.equal(sessionReadyForFinalConfirm(session), true);
    assert.equal(session.decision_understanding?.last_sent_question ?? null, null);
    const fact = (session.decision_context?.reality_facts ?? []).find(
      (row) => row.fact_id === optionFactId,
    );
    assert.ok(fact, "option_fact_missing");
    assert.equal(fact!.source_turn_id, optionTurnId);
    assert.equal((fact!.fact_roles ?? []).includes("option"), true);
    assert.equal((fact!.related_dir_ids ?? []).includes("DIR-OPT-ON-TABLE"), true);
    const record = (session.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === optionTurnId,
    );
    assert.ok(record, "option_historical_asr_missing");
    assert.equal(record!.turn_kind, "ordinary_answer");
    assert.equal(record!.authorized_role_codes.includes(fixture.DI21_OPTION_ROLE), true);
    assert.equal(record!.authorized_dir_ids.includes("DIR-OPT-ON-TABLE"), true);
    assert.ok(record!.sent_question_id.length > 0, "option_sent_question_id_missing");
    assert.ok(record!.sent_question_text.length > 0, "option_sent_question_text_missing");
    const shown = review.evidence_refs.find(
      (row) => row.kind === "reality_fact" && row.id === optionFactId && row.current,
    );
    assert.ok(shown, "option_fact_not_currently_displayed");
    const refs = reviewMod.buildFinalReviewEditReferences({
      session,
      review: review as never,
    });
    const optionSupplementRefs = refs.filter(
      (row) => row.kind !== "correction_target" && row.role_code === fixture.DI21_OPTION_ROLE,
    );
    const sourceKeys = new Set(
      optionSupplementRefs.map((row) =>
        row.kind === "open_need" ? `need:${row.need_id ?? ""}` : `asr:${row.source_turn_id ?? ""}`,
      ),
    );
    assert.equal(
      sourceKeys.size,
      1,
      `option_authorization_source_not_unique:${JSON.stringify([...sourceKeys])}`,
    );
    assert.equal(
      optionSupplementRefs.every(
        (row) =>
          row.kind === "historical_role" &&
          row.fact_id === optionFactId &&
          row.source_turn_id === optionTurnId,
      ),
      true,
      "option_source_identity_mismatch_with_original_send",
    );
    assert.equal(
      correctableFactIds(session, "turn_probe_option_unique", "DIR-OPT-ON-TABLE", "option").length,
      1,
    );
    return {
      fact_id: optionFactId,
      source_turn_id: optionTurnId,
      role_code: fixture.DI21_OPTION_ROLE,
      dir_id: "DIR-OPT-ON-TABLE",
      fact_role: "option",
    };
  }

  function wrapPersist(store: ReturnType<typeof fixture.createIsolatedMemoryPersist>) {
    let calls = 0;
    return {
      calls: () => calls,
      persist: async (
        previous: POJUSessionState,
        next: POJUSessionState,
        idempotency_key: string,
        expected?: { context_id: string; context_version: number },
      ) => {
        calls += 1;
        if (
          expected &&
          (previous.decision_context?.context_id !== expected.context_id ||
            previous.decision_context?.version !== expected.context_version)
        ) {
          return {
            session: previous,
            committed: false,
            error: "persist_version_mismatch",
          };
        }
        return store.persist(previous, next, idempotency_key);
      },
    };
  }

  async function readyStopController(sessionId: string) {
    const readyStop = await collectUntilReady(sessionId);
    const stopSession = readyStop.session;
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: stopSession.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = controller.buildFinalReview(stopSession);
    if (!built.ok) throw new Error(`${sessionId}_build_failed:${built.reason}`);
    const currentFact = (stopSession.decision_context?.reality_facts ?? []).find((fact) => {
      const record = (stopSession.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === fact.source_turn_id,
      );
      const dirId = fact.related_dir_ids?.[0];
      const role = fact.fact_roles?.[0];
      if (!record || !dirId || !role) return false;
      if (!record.authorized_role_codes.includes(`v1/dir/${dirId}/role/${role}`)) {
        return false;
      }
      return correctableFactIds(stopSession, "turn_probe_unique", dirId, role).length === 1;
    });
    if (!currentFact) throw new Error(`${sessionId}_missing_unique_historical_fact`);
    const histRole = `v1/dir/${currentFact.related_dir_ids![0]}/role/${currentFact.fact_roles![0]}`;
    return { stopSession, store, controller, built, histRole, currentFact };
  }

  const ready = await collectUntilReady("sess_r3c_ready");
  let session = ready.session;

  await check("real_stop_clears_last_sent_and_ordinary_entry_still_rejects", () => {
    assert.equal(session.decision_understanding?.last_sent_question ?? null, null);
    assert.equal(sessionReadyForFinalConfirm(session), true);
    const draft: ModelAnswerDraft = {
      classification: "supplement",
      extracted_items: [
        {
          text: "A later supplement after stop.",
          semantic_kind: "reality_fact",
          role_hint: null,
          role_code_hint: "v1/dir/DIR-OPT-ON-TABLE/role/option",
          certainty: "explicit",
          source_quote: "A later supplement after stop.",
          constraint_category: null,
          rigidity: null,
        },
      ],
      unresolved_aspects: [],
      explanation: "ordinary path must still require a sent question",
      goal_change_target_quote: null,
    };
    const event = answerEventFromModelDraft({
      session,
      statement: "A later supplement after stop.",
      source_turn_id: "turn_ordinary_after_stop",
      draft,
    });
    assert.equal(event.classification, "invalid_input");
    assert.equal(event.proposed_writes.length, 0);
    assert.equal(
      event.notes.includes("missing_authorized_answer_target"),
      true,
    );
  });

  const controller = reviewMod.createLightInterviewFinalReviewController({
    session_id: session.session_id,
    persist: persist.persist,
    nowIso: () => fixture.DI21_SYNTH_NOW,
  });

  await check("legal_stop_builds_traceable_review_without_mutating_authority", () => {
    const before = cloneJson(session);
    const callsBefore = modelCalls;
    const built = controller.buildFinalReview(session);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    assert.equal(modelCalls, callsBefore);
    assert.equal(built.review.decision_question, session.decision_context?.definition.decision_question);
    assert.ok(built.review.key_details.length > 0);
    assert.ok(built.review.evidence_refs.length > 0);
    assert.equal(
      built.review.evidence_refs.every((row) => Boolean(row.id) && row.source_turn_id !== undefined),
      true,
    );
    assert.deepEqual(session.decision_context, before.decision_context);
    assertNoSideEffects(session, "legal_stop");
  });

  await check("continue_collecting_and_protection_have_no_confirm_eligibility", async () => {
    const collecting = await fixture.captureLightSpecialOpening({
      label: "collecting_open",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3c_collecting",
      sourceTurnId: "turn_collecting_open",
    });
    const collectingSession = requireSession(collecting, "collecting_open");
    const collectingController = reviewMod.createLightInterviewFinalReviewController({
      session_id: collectingSession.session_id,
      persist: persist.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const collectingReview = collectingController.buildFinalReview(collectingSession);
    assert.equal(collectingReview.ok, false);

    const locked = cloneJson(session);
    locked.intake_protection = {
      invalid_streak: 3,
      lockout_count: 1,
      lockout_started_at: fixture.DI21_SYNTH_NOW,
      lockout_until: "2026-12-11T10:10:00.000Z",
      session_expires_at: "2026-12-12T10:00:00.000Z",
      status: "locked",
    };
    const lockedController = reviewMod.createLightInterviewFinalReviewController({
      session_id: locked.session_id,
      persist: persist.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const lockedReview = lockedController.buildFinalReview(locked);
    assert.equal(lockedReview.ok, false);

    const pending = await fixture.buildPendingAnswerSession(
      await fixture.buildAnswerSession({
        sessionId: "sess_r3c_pending",
        locale: "en",
        originalQuestion: fixture.MARCUS_PUBLIC_FIRST,
        lastQuestion: "Which options are actually available right now?",
      }),
    );
    const pendingController = reviewMod.createLightInterviewFinalReviewController({
      session_id: pending.session_id,
      persist: persist.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    assert.equal(pendingController.buildFinalReview(pending).ok, false);
  });

  await check("budget_or_progress_does_not_auto_authorize", () => {
    const built = controller.buildFinalReview(session);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    assert.equal(controller.currentReview()?.confirmable, true);
    const percent = session.decision_understanding?.readiness_progress?.percent ?? 0;
    assert.equal(typeof percent, "number");
    assert.equal(
      session.decision_understanding?.readiness.verdict === "hard_budget_exhausted" ||
        session.decision_understanding?.readiness.verdict === "ready_for_final_confirm",
      true,
    );
    assertNoSideEffects(session, "budget");
  });

  await check("classifications_keep_estimate_unknown_declined_without_promotion", async () => {
    const estimateStop = await collectReadyEstimateStop("sess_r3c_estimate_class");
    const estimateFacts = (estimateStop.decision_context?.reality_facts ?? []).filter(
      (row) => row.verification_level === "user_estimate",
    );
    assert.ok(estimateFacts.length > 0, "estimate_sample_missing");
    const estimateController = reviewMod.createLightInterviewFinalReviewController({
      session_id: estimateStop.session_id,
      persist: persist.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = estimateController.buildFinalReview(estimateStop);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const estimates = built.review.evidence_refs.filter(
      (row) => row.verification_level === "user_estimate",
    );
    assert.ok(estimates.length > 0, "estimate_sample_missing");
    for (const ref of estimates) {
      assert.equal(ref.classification, "user_estimate");
      assert.notEqual(ref.status, "confirmed");
    }
    const unknowns = built.review.evidence_refs.filter((row) => row.status === "unknown");
    const declined = built.review.evidence_refs.filter((row) => row.status === "declined");
    for (const ref of unknowns) assert.equal(ref.classification, "unknown");
    for (const ref of declined) assert.equal(ref.classification, "declined");
    if (built.review.desired_outcome) {
      assert.notEqual(built.review.desired_outcome, "unknown");
      assert.notEqual(built.review.desired_outcome, "declined");
    }
  });

  await check("same_text_keeps_identities_and_corrected_facts_leave_current_projection", () => {
    const built = controller.currentReview();
    assert.ok(built);
    const byText = new Map<string, string[]>();
    for (const detail of built!.key_details) {
      byText.set(detail.display_text, detail.evidence_ids);
      assert.equal(detail.evidence_ids.length, detail.classifications.length);
    }
    for (const ref of built!.evidence_refs.filter((row) => row.corrects_ids.length > 0)) {
      for (const oldId of ref.corrects_ids) {
        const old = built!.evidence_refs.find((row) => row.id === oldId);
        if (old) assert.equal(old.current, false);
      }
    }
  });

  await check("pfa_sentinel_does_not_pollute_review_or_refresh_authorization", async () => {
    const withPfa = fixture.withPfaSentinel(session);
    const json = JSON.stringify(controller.currentReview());
    assert.equal(json.includes(fixture.DI21_PFA_SENTINEL), false);
    const review = controller.currentReview();
    assert.ok(review);
    const confirmed = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: withPfa.session_id,
        review_id: review!.review_id,
        review_revision: review!.review_revision,
      },
      loadSession: () => withPfa,
    });
    assert.equal(confirmed.ok, true);
    if (confirmed.ok) {
      assert.equal(confirmed.handoff.outcome, "confirmed_for_handoff");
    }
    const again = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: withPfa.session_id,
        review_id: review!.review_id,
        review_revision: review!.review_revision,
      },
      loadSession: () => withPfa,
    });
    assert.equal(again.ok, false);
    if (!again.ok) assert.equal(again.reason, "confirm_already_consumed");
  });

  const clickSessionReady = await collectUntilReady("sess_r3c_click");
  let clickSession = clickSessionReady.session;
  const clickController = reviewMod.createLightInterviewFinalReviewController({
    session_id: clickSession.session_id,
    persist: persist.persist,
    nowIso: () => fixture.DI21_SYNTH_NOW,
  });
  const clickBuilt = clickController.buildFinalReview(clickSession);
  assert.equal(clickBuilt.ok, true);
  if (!clickBuilt.ok) throw new Error(clickBuilt.reason);
  const liveReview = clickBuilt.review;

  await check("natural_language_and_forged_events_grant_zero_authorization", async () => {
    const callsBefore = modelCalls;
    for (const text of ["yes", "确认", "同意", "确认并生成报告", "Confirm and generate report"]) {
      const rejected = await clickController.confirmCurrentFinalReview({
        event: text,
        loadSession: () => clickSession,
      });
      assert.equal(rejected.ok, false);
    }
    const forged = await clickController.confirmCurrentFinalReview({
      event: { confirmed: true, type: "chat" },
      loadSession: () => clickSession,
    });
    assert.equal(forged.ok, false);
    const sameText = await clickController.confirmCurrentFinalReview({
      event: {
        type: "确认并生成报告",
        session_id: clickSession.session_id,
        review_id: liveReview.review_id,
        review_revision: liveReview.review_revision,
      },
      loadSession: () => clickSession,
    });
    assert.equal(sameText.ok, false);
    assert.equal(modelCalls, callsBefore);
    assert.equal(clickController.currentReview()?.confirmable, true);
  });

  await check("stale_identity_bindings_are_rejected", async () => {
    const wrongSession = await clickController.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: "sess_other",
        review_id: liveReview.review_id,
        review_revision: liveReview.review_revision,
      },
      loadSession: () => clickSession,
    });
    assert.equal(wrongSession.ok, false);

    const oldDc = cloneJson(clickSession);
    oldDc.decision_context = {
      ...oldDc.decision_context!,
      version: (oldDc.decision_context?.version ?? 1) + 1,
    };
    const oldDcClick = await clickController.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: clickSession.session_id,
        review_id: liveReview.review_id,
        review_revision: liveReview.review_revision,
      },
      loadSession: () => oldDc,
    });
    assert.equal(oldDcClick.ok, false);

    const oldBp = cloneJson(clickSession);
    oldBp.decision_blueprint = {
      ...oldBp.decision_blueprint!,
      blueprint_version: (oldBp.decision_blueprint?.blueprint_version ?? 1) + 1,
    };
    const oldBpClick = await clickController.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: clickSession.session_id,
        review_id: liveReview.review_id,
        review_revision: liveReview.review_revision,
      },
      loadSession: () => oldBp,
    });
    assert.equal(oldBpClick.ok, false);

    const oldReview = await clickController.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: clickSession.session_id,
        review_id: "fr_stale",
        review_revision: liveReview.review_revision,
      },
      loadSession: () => clickSession,
    });
    assert.equal(oldReview.ok, false);

    const mutated = cloneJson(clickSession);
    const firstFact = mutated.decision_context!.reality_facts[0];
    if (firstFact) firstFact.statement = `${firstFact.statement} mutated`;
    const mutatedClick = await clickController.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: clickSession.session_id,
        review_id: liveReview.review_id,
        review_revision: liveReview.review_revision,
      },
      loadSession: () => mutated,
    });
    assert.equal(mutatedClick.ok, false);
  });

  await check("real_button_event_succeeds_once", async () => {
    const callsBefore = modelCalls;
    const ok = await clickController.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: clickSession.session_id,
        review_id: liveReview.review_id,
        review_revision: liveReview.review_revision,
      },
      loadSession: () => clickSession,
    });
    assert.equal(ok.ok, true);
    const again = await clickController.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: clickSession.session_id,
        review_id: liveReview.review_id,
        review_revision: liveReview.review_revision,
      },
      loadSession: () => clickSession,
    });
    assert.equal(again.ok, false);
    assert.equal(modelCalls, callsBefore);
    assertNoSideEffects(clickSession, "click");
  });

  const editReady = await collectUntilReady("sess_r3c_edit");
  let editSession = editReady.session;
  const editPersist = fixture.createIsolatedMemoryPersist();
  const editController = reviewMod.createLightInterviewFinalReviewController({
    session_id: editSession.session_id,
    persist: editPersist.persist,
    nowIso: () => fixture.DI21_SYNTH_NOW,
  });
  const editBuilt = editController.buildFinalReview(editSession);
  assert.equal(editBuilt.ok, true);
  if (!editBuilt.ok) throw new Error(editBuilt.reason);
  const priorAsr = cloneJson(editSession.intake_answer_sources ?? []);
  const currentFact = (editSession.decision_context?.reality_facts ?? []).find((fact) => {
    const record = (editSession.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === fact.source_turn_id,
    );
    const dirId = fact.related_dir_ids?.[0];
    const role = fact.fact_roles?.[0];
    if (!record || !dirId || !role) return false;
    if (!record.authorized_role_codes.includes(`v1/dir/${dirId}/role/${role}`)) {
      return false;
    }
    return correctableFactIds(editSession, "turn_probe_unique", dirId, role).length === 1;
  });
  assert.ok(currentFact, "need_unique_current_fact_with_historical_asr");
  const histRole = `v1/dir/${currentFact!.related_dir_ids![0]}/role/${currentFact!.fact_roles![0]}`;

  await check("post_stop_supplement_writes_new_fact_and_keeps_prior_asr", async () => {
    const statement = "I also need to keep the Chicago team informed before relocating.";
    const began = editController.beginFinalReviewUpdate(editSession);
    assert.equal(began.ok, true);
    editSession = fixture.appendUserAuthoredMessage(editSession, {
      statement,
      sourceTurnId: "turn_r3c_supplement",
    });
    const callsBefore = modelCalls;
    const updated = await editController.completeFinalReviewUpdate({
      session: editSession,
      statement,
      source_turn_id: "turn_r3c_supplement",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: statement,
              role_code_hint: histRole,
              certainty: "explicit",
              text: statement,
            },
          ],
        }),
    });
    assert.equal(updated.ok, true, updated.ok ? "" : updated.reason);
    if (!updated.ok) throw new Error(updated.reason);
    assert.equal(updated.status, "review_ready");
    assert.equal(modelCalls, callsBefore + 1);
    editSession = updated.session;
    const written = (editSession.decision_context?.reality_facts ?? []).filter(
      (row) => row.source_turn_id === "turn_r3c_supplement",
    );
    assert.equal(written.length >= 1, true);
    assert.equal(written[0]?.statement, statement);
    assert.equal(written[0]?.status, "unverified");
    const asr = (editSession.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_supplement",
    );
    assert.equal(asr?.turn_kind, "final_review_update");
    assert.equal(asr?.sent_question_id, "");
    assert.equal(asr?.sent_question_text, "");
    assert.equal(asr?.final_review_update?.operation, "supplement");
    for (const old of priorAsr) {
      const kept = (editSession.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === old.source_turn_id,
      );
      assert.equal(kept?.raw_user_statement, old.raw_user_statement);
    }
    if (updated.status === "review_ready") {
      assert.ok(updated.review);
      assert.notEqual(updated.review?.review_id, editBuilt.review.review_id);
    }
    const staleClick = await editController.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: editSession.session_id,
        review_id: editBuilt.review.review_id,
        review_revision: editBuilt.review.review_revision,
      },
      loadSession: () => editSession,
    });
    assert.equal(staleClick.ok, false);
    assertNoSideEffects(editSession, "supplement");
  });

  await check("post_stop_correction_links_unique_target_and_keeps_old_fact", async () => {
    const collected = await collectAuthorizedOptionThenStop("sess_r3c_correct");
    const stopSession = collected.session;
    assert.equal(sessionReadyForFinalConfirm(stopSession), true);
    assert.equal(stopSession.decision_understanding?.last_sent_question ?? null, null);
    const oldFact = (stopSession.decision_context?.reality_facts ?? []).find(
      (row) => row.fact_id === collected.optionFactId,
    );
    assert.ok(oldFact);
    const oldAsr = (stopSession.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === collected.optionTurnId,
    );
    assert.ok(oldAsr);
    assert.equal((oldAsr?.authorized_role_codes ?? []).includes(fixture.DI21_OPTION_ROLE), true);
    const priors = correctablePriorAnswers(stopSession, "turn_r3c_correct");
    const prior = priors.find((row) => row.fact_ids.includes(collected.optionFactId));
    assert.ok(prior);
    assert.equal(prior?.role_code, fixture.DI21_OPTION_ROLE);
    assert.deepEqual(
      correctableFactIds(stopSession, "turn_r3c_correct", "DIR-OPT-ON-TABLE", "option"),
      [collected.optionFactId],
    );
    assert.equal(
      lightInterviewFactHasBeenCorrected(stopSession.decision_context, collected.optionFactId),
      false,
    );
    const corrPersist = fixture.createIsolatedMemoryPersist();
    const corrController = reviewMod.createLightInterviewFinalReviewController({
      session_id: stopSession.session_id,
      persist: corrPersist.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = corrController.buildFinalReview(stopSession);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const shown = built.review.evidence_refs.find(
      (row) => row.kind === "reality_fact" && row.id === collected.optionFactId,
    );
    assert.ok(shown);
    assert.equal(shown?.current, true);
    const priorAsr = cloneJson(stopSession.intake_answer_sources ?? []);
    const statement = "更正：那份邀约现在已经不能再选。";
    const began = corrController.beginFinalReviewUpdate(stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(stopSession, {
      statement,
      sourceTurnId: "turn_r3c_correct",
    });
    const updated = await corrController.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_correct",
      locale: "zh",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "zh",
          classification: "correction",
          protectionKind: "valid_correction",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "那份邀约现在已经不能再选",
              role_code_hint: fixture.DI21_OPTION_ROLE,
              certainty: "explicit",
              text: "那份邀约现在已经不能再选",
            },
          ],
          correction: {
            target_fact_id: collected.optionFactId,
            role_code: fixture.DI21_OPTION_ROLE,
          },
        }),
    });
    assert.equal(updated.ok, true, updated.ok ? "" : updated.reason);
    if (!updated.ok) throw new Error(updated.reason);
    assert.equal(updated.status, "review_ready");
    const replacement = (updated.session.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_correct",
    );
    assert.ok(replacement);
    assert.deepEqual(replacement?.corrects_fact_ids, [collected.optionFactId]);
    const kept = (updated.session.decision_context?.reality_facts ?? []).find(
      (row) => row.fact_id === collected.optionFactId,
    );
    assert.equal(kept?.statement, oldFact?.statement);
    for (const old of priorAsr) {
      const keptAsr = (updated.session.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === old.source_turn_id,
      );
      assert.equal(keptAsr?.raw_user_statement, old.raw_user_statement);
    }
    assert.ok(updated.review);
    const oldShown = updated.review?.evidence_refs.find(
      (row) => row.id === collected.optionFactId,
    );
    assert.equal(oldShown?.current, false);
    const staleClick = await corrController.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: stopSession.session_id,
        review_id: built.review.review_id,
        review_revision: built.review.review_revision,
      },
      loadSession: () => updated.session,
    });
    assert.equal(staleClick.ok, false);
    assertNoSideEffects(updated.session, "correction");
  });

  await check("open_need_supplement_requires_ssot_role_authorization", async () => {
    const readyStop = await collectUntilReady("sess_r3c_need");
    const stopSession = readyStop.session;
    const understanding = stopSession.decision_understanding;
    assert.equal(understanding?.readiness.verdict, "ready_for_final_confirm");
    assert.equal(understanding?.readiness.can_ask, false);
    assert.equal(understanding?.last_sent_question ?? null, null);
    const askedBefore = understanding?.budget.session_asked_count ?? null;
    const hardLimit = understanding?.budget.hard_budget_limit ?? null;
    const remainingBefore = understanding?.budget.remaining_hard_budget ?? null;
    assert.equal(typeof askedBefore, "number");
    assert.equal(typeof hardLimit, "number");
    assert.equal(typeof remainingBefore, "number");
    const scanned = scanEligibleOpenNeeds(stopSession);
    console.log(`  open_need_hits=${scanned.hits.length}`);
    if (scanned.hits.length === 0) {
      throw new Error(
        `open_need_unavailable_after_stop:${JSON.stringify({
          verdict: understanding?.readiness.verdict ?? null,
          can_ask: understanding?.readiness.can_ask ?? null,
          asked: askedBefore,
          hard: hardLimit,
          remaining: remainingBefore,
          reasons: understanding?.readiness.reasons ?? [],
          rejects: scanned.rejects,
        })}`,
      );
    }
    const openNeed = scanned.hits.find(
      (row) => row.dir_id === "DIR-TIMING-WINDOW" && row.fact_role === "timing_window",
    );
    if (!openNeed) {
      throw new Error(
        `timing_window_open_need_missing:${JSON.stringify(scanned.hits)}`,
      );
    }
    assert.equal(openNeed.need_id, "need:dc:DIR-TIMING-WINDOW");
    assert.equal(openNeed.role_code, "v1/dir/DIR-TIMING-WINDOW/role/timing_window");
    assert.equal(openNeed.ddr_ids.includes("DDR-01-HOLD-CONDITIONS"), true);
    assert.equal(openNeed.ddr_ids.includes("DDR-05-SWITCH-STOP"), true);
    assert.equal(openNeed.ddr_ids.includes("DDR-06-RHYTHM"), true);
    const priorAsr = cloneJson(stopSession.intake_answer_sources ?? []);
    const needPersist = fixture.createIsolatedMemoryPersist();
    const needController = reviewMod.createLightInterviewFinalReviewController({
      session_id: stopSession.session_id,
      persist: needPersist.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = needController.buildFinalReview(stopSession);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const refs = reviewMod.buildFinalReviewEditReferences({
      session: stopSession,
      review: built.review,
    });
    assert.equal(
      refs.some(
        (row) =>
          row.kind === "open_need" &&
          row.need_id === openNeed.need_id &&
          row.role_code === openNeed.role_code,
      ),
      true,
    );
    const statement =
      "The written offer expires on March 15, 2027, which is the decision deadline.";
    const sourceQuote = "expires on March 15, 2027";
    assert.equal(statement.includes(sourceQuote), true);
    const began = needController.beginFinalReviewUpdate(stopSession);
    const inbound = fixture.appendUserAuthoredMessage(stopSession, {
      statement,
      sourceTurnId: "turn_r3c_need",
    });
    const latest = (inbound.messages ?? []).filter((row) => row.role === "user").at(-1);
    assert.equal(latest?.client_id, "turn_r3c_need");
    assert.equal(latest?.content, statement);
    const updated = await needController.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_need",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: sourceQuote,
              role_code_hint: openNeed.role_code,
              certainty: "explicit",
              text: sourceQuote,
            },
          ],
        }),
    });
    if (!updated.ok) {
      throw new Error(`open_need_update_failed:${updated.reason}`);
    }
    if (updated.status !== "review_ready") {
      throw new Error(
        `open_need_update_actual:${updated.status}:${updated.reason ?? ""}:${updated.session.decision_understanding?.readiness.verdict}:${updated.session.decision_understanding?.readiness.can_ask}`,
      );
    }
    const written = (updated.session.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_need",
    );
    assert.ok(written);
    assert.equal(written?.statement, statement);
    assert.equal((written?.related_dir_ids ?? []).includes("DIR-TIMING-WINDOW"), true);
    assert.equal((written?.fact_roles ?? []).includes("timing_window"), true);
    assert.equal(written?.status, "unverified");
    assert.equal(written?.user_confirmed, false);
    const asr = (updated.session.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_need",
    );
    assert.equal(asr?.turn_kind, "final_review_update");
    assert.equal(asr?.raw_user_statement, statement);
    assert.equal(asr?.sent_question_id, "");
    assert.equal(asr?.sent_question_text, "");
    assert.equal(asr?.final_review_update?.operation, "supplement");
    assert.equal(asr?.final_review_update?.authorization_source.kind, "open_need");
    assert.equal(asr?.final_review_update?.target_need_id, openNeed.need_id);
    assert.equal(
      (asr?.authorized_need_ids ?? []).includes(openNeed.need_id),
      true,
    );
    assert.equal((asr?.authorized_role_codes ?? []).includes(openNeed.role_code), true);
    assert.equal((asr?.authorized_dir_ids ?? []).includes("DIR-TIMING-WINDOW"), true);
    assert.equal((asr?.authorized_ddr_ids ?? []).includes("DDR-01-HOLD-CONDITIONS"), true);
    assert.equal((asr?.authorized_ddr_ids ?? []).includes("DDR-05-SWITCH-STOP"), true);
    assert.equal((asr?.authorized_ddr_ids ?? []).includes("DDR-06-RHYTHM"), true);
    for (const old of priorAsr) {
      const kept = (updated.session.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === old.source_turn_id,
      );
      assert.equal(kept?.raw_user_statement, old.raw_user_statement);
      assert.equal(kept?.turn_kind, old.turn_kind);
    }
    assert.ok(updated.review);
    assert.notEqual(updated.review?.review_id, built.review.review_id);
    const shown = updated.review?.evidence_refs.find((row) => row.id === written?.fact_id);
    assert.ok(shown);
    assert.equal(shown?.current, true);
    assert.equal(shown?.source_turn_id, "turn_r3c_need");
    const staleClick = await needController.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: stopSession.session_id,
        review_id: built.review.review_id,
        review_revision: built.review.review_revision,
      },
      loadSession: () => updated.session,
    });
    assert.equal(staleClick.ok, false);
    assert.equal(
      updated.session.decision_understanding?.budget.session_asked_count,
      askedBefore,
    );
    assert.equal(
      updated.session.decision_understanding?.budget.hard_budget_limit,
      hardLimit,
    );
    assert.equal(
      updated.session.decision_understanding?.budget.remaining_hard_budget,
      remainingBefore,
    );
    assert.equal(updated.session.decision_understanding?.last_sent_question ?? null, null);
    assertNoSideEffects(updated.session, "open_need");
  });

  await check("unauthorized_role_forged_need_and_stale_review_write_nothing", async () => {
    const ready = await readyStopController("sess_r3c_unauth");
    const beforeFacts = cloneJson(ready.stopSession.decision_context?.reality_facts ?? []);
    const statement = "This should not bind to a forged target.";
    const began = ready.controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement,
      sourceTurnId: "turn_r3c_unauth",
    });
    const rejected = await ready.controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_unauth",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: statement,
              role_code_hint: "v1/dir/DIR-NOT-REAL/role/invented",
              certainty: "explicit",
              text: statement,
            },
          ],
        }),
    });
    assert.equal(rejected.ok, true);
    if (rejected.ok) assert.equal(rejected.status, "needs_clarification");
    assert.deepEqual(inbound.decision_context?.reality_facts ?? [], beforeFacts);
    const click = await ready.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: ready.stopSession.session_id,
        review_id: ready.built.review.review_id,
        review_revision: ready.built.review.review_revision,
      },
      loadSession: () => inbound,
    });
    assert.equal(click.ok, false);
  });

  await check("unlocated_quote_overlong_and_vague_keep_original_without_fake_facts", async () => {
    const unlocatedReady = await readyStopController("sess_r3c_unlocated");
    const before = cloneJson(unlocatedReady.stopSession.decision_context?.reality_facts ?? []);
    const unlocated = "The quote will not match this sentence.";
    let began = unlocatedReady.controller.beginFinalReviewUpdate(unlocatedReady.stopSession);
    assert.equal(began.ok, true);
    let inbound = fixture.appendUserAuthoredMessage(unlocatedReady.stopSession, {
      statement: unlocated,
      sourceTurnId: "turn_r3c_unlocated",
    });
    const badQuote = await unlocatedReady.controller.completeFinalReviewUpdate({
      session: inbound,
      statement: unlocated,
      source_turn_id: "turn_r3c_unlocated",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: unlocated,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "not in the message",
              role_code_hint: unlocatedReady.histRole,
              certainty: "explicit",
              text: "not in the message",
            },
          ],
        }),
    });
    assert.equal(badQuote.ok, false);
    assert.deepEqual(inbound.decision_context?.reality_facts ?? [], before);

    const longReady = await readyStopController("sess_r3c_long");
    const long = fixture.padToUtf16(501, "overlong-final-review-");
    began = longReady.controller.beginFinalReviewUpdate(longReady.stopSession);
    assert.equal(began.ok, true);
    inbound = fixture.appendUserAuthoredMessage(longReady.stopSession, {
      statement: long,
      sourceTurnId: "turn_r3c_long",
    });
    const overlong = await longReady.controller.completeFinalReviewUpdate({
      session: inbound,
      statement: long,
      source_turn_id: "turn_r3c_long",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: long,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "overlong-final-review-",
              role_code_hint: longReady.histRole,
              certainty: "explicit",
              text: "overlong-final-review-",
            },
          ],
        }),
    });
    assert.equal(overlong.ok, true);
    if (overlong.ok) {
      assert.equal(overlong.status, "needs_clarification");
      assert.equal(overlong.session.messages?.some((row) => row.content === long), true);
    }

    const vagueReady = await readyStopController("sess_r3c_vague");
    const vague = "I am still not sure about that part.";
    began = vagueReady.controller.beginFinalReviewUpdate(vagueReady.stopSession);
    assert.equal(began.ok, true);
    inbound = fixture.appendUserAuthoredMessage(vagueReady.stopSession, {
      statement: vague,
      sourceTurnId: "turn_r3c_vague",
    });
    const vagueResult = await vagueReady.controller.completeFinalReviewUpdate({
      session: inbound,
      statement: vague,
      source_turn_id: "turn_r3c_vague",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: vague,
          locale: "en",
          classification: "vague_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: vague,
              role_code_hint: vagueReady.histRole,
              certainty: "unclear",
              text: vague,
            },
          ],
        }),
    });
    assert.equal(vagueResult.ok, true);
    if (vagueResult.ok) {
      assert.equal(vagueResult.status, "needs_clarification");
      assert.ok(vagueResult.session.pending_answer_resolution);
    }
  });

  await check("unknown_declined_without_explicit_target_do_not_batch_markers", async () => {
    const unknownReady = await readyStopController("sess_r3c_unknown");
    const before = (unknownReady.stopSession.decision_context?.reality_facts ?? []).length;
    const statement = "I don't know.";
    const began = unknownReady.controller.beginFinalReviewUpdate(unknownReady.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(unknownReady.stopSession, {
      statement,
      sourceTurnId: "turn_r3c_unknown",
    });
    const result = await unknownReady.controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_unknown",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "unknown",
          protectionKind: "valid_unknown",
          changes: [],
        }),
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.reason, "boundary_requires_explicit_target");
    assert.equal((inbound.decision_context?.reality_facts ?? []).length, before);

    const declinedReady = await readyStopController("sess_r3c_declined");
    const declined = "I'd rather not say.";
    const began2 = declinedReady.controller.beginFinalReviewUpdate(declinedReady.stopSession);
    assert.equal(began2.ok, true);
    const inbound2 = fixture.appendUserAuthoredMessage(declinedReady.stopSession, {
      statement: declined,
      sourceTurnId: "turn_r3c_declined",
    });
    const declinedResult = await declinedReady.controller.completeFinalReviewUpdate({
      session: inbound2,
      statement: declined,
      source_turn_id: "turn_r3c_declined",
      locale: "en",
      operation_id: began2.ok ? began2.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: declined,
          locale: "en",
          classification: "declined",
          protectionKind: "valid_declined",
          changes: [],
        }),
    });
    assert.equal(declinedResult.ok, false);
  });

  await check("replay_concurrency_and_persist_failure_do_not_revive_old_button", async () => {
    const replayReady = await readyStopController("sess_r3c_replay");
    let replaySession = replayReady.stopSession;
    const statement = "Replay-safe supplement about the current option set.";
    const began = replayReady.controller.beginFinalReviewUpdate(replaySession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(replaySession, {
      statement,
      sourceTurnId: "turn_r3c_replay",
    });
    const first = await replayReady.controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_replay",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: statement,
              role_code_hint: replayReady.histRole,
              certainty: "explicit",
              text: statement,
            },
          ],
        }),
    });
    assert.equal(first.ok, true, first.ok ? "" : first.reason);
    if (first.ok) replaySession = first.session;
    const factsAfterFirst = cloneJson(replaySession.decision_context?.reality_facts ?? []);
    const replayBegin = replayReady.controller.beginFinalReviewUpdate(replaySession);
    assert.equal(replayBegin.ok, true);
    const replay = await replayReady.controller.completeFinalReviewUpdate({
      session: replaySession,
      statement,
      source_turn_id: "turn_r3c_replay",
      locale: "en",
      operation_id: replayBegin.ok ? replayBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: statement,
              role_code_hint: replayReady.histRole,
              certainty: "explicit",
              text: statement,
            },
          ],
        }),
    });
    assert.equal(replay.ok, false);
    assert.deepEqual(replaySession.decision_context?.reality_facts ?? [], factsAfterFirst);

    const lateReady = await readyStopController("sess_r3c_late");
    const lateBegin = lateReady.controller.beginFinalReviewUpdate(lateReady.stopSession);
    assert.equal(lateBegin.ok, true);
    const newer = lateReady.controller.beginFinalReviewUpdate(lateReady.stopSession);
    assert.equal(newer.ok, false);
    const late = await lateReady.controller.completeFinalReviewUpdate({
      session: lateReady.stopSession,
      statement: "late",
      source_turn_id: "turn_late",
      locale: "en",
      operation_id: lateBegin.ok ? lateBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: "late",
          locale: "en",
        }),
    });
    assert.equal(late.ok, false);

    const persistCollected = await collectAuthorizedOptionThenStop("sess_r3c_persist");
    const persistSnapshot = persistCollected.session;
    const persistProbeStore = fixture.createIsolatedMemoryPersist();
    const persistReviewProbe = reviewMod.createLightInterviewFinalReviewController({
      session_id: persistSnapshot.session_id,
      persist: persistProbeStore.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const persistProbeBuilt = persistReviewProbe.buildFinalReview(persistSnapshot);
    assert.equal(persistProbeBuilt.ok, true);
    if (!persistProbeBuilt.ok) throw new Error(persistProbeBuilt.reason);
    const persistSource = authorizedOptionStopSource(
      persistSnapshot,
      persistProbeBuilt.review,
      persistCollected.optionFactId,
      persistCollected.optionTurnId,
    );
    const persistRole = persistSource.role_code;
    const persistStatement = "Staying in Chicago is still an available option.";
    const successSnapshot = cloneJson(persistSnapshot);
    const failSnapshot = cloneJson(persistSnapshot);

    const successStore = fixture.createIsolatedMemoryPersist();
    const successWrap = wrapPersist(successStore);
    const successController = reviewMod.createLightInterviewFinalReviewController({
      session_id: successSnapshot.session_id,
      persist: successWrap.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const successBuilt = successController.buildFinalReview(successSnapshot);
    assert.equal(successBuilt.ok, true);
    if (!successBuilt.ok) throw new Error(successBuilt.reason);
    authorizedOptionStopSource(
      successSnapshot,
      successBuilt.review,
      persistCollected.optionFactId,
      persistCollected.optionTurnId,
    );
    const successBegin = successController.beginFinalReviewUpdate(successSnapshot);
    assert.equal(successBegin.ok, true);
    const successInbound = fixture.appendUserAuthoredMessage(cloneJson(successSnapshot), {
      statement: persistStatement,
      sourceTurnId: "turn_r3c_persist_ok",
    });
    const successUpdate = await successController.completeFinalReviewUpdate({
      session: successInbound,
      statement: persistStatement,
      source_turn_id: "turn_r3c_persist_ok",
      locale: "en",
      operation_id: successBegin.ok ? successBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: persistStatement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: persistStatement,
              role_code_hint: persistRole,
              certainty: "explicit",
              text: persistStatement,
            },
          ],
        }),
    });
    if (!successUpdate.ok || successUpdate.status !== "review_ready") {
      throw new Error(
        `persist_success_path_failed:${successUpdate.ok ? successUpdate.status : successUpdate.reason}:${successUpdate.ok ? successUpdate.reason ?? "" : ""}`,
      );
    }
    assert.equal(successWrap.calls(), 1);
    assert.equal(successStore.keys.length, 1);
    assert.equal(
      (successUpdate.session.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === "turn_r3c_persist_ok",
      ) ||
        (successUpdate.session.decision_context?.constraints ?? []).some(
          (row) => row.source_turn_id === "turn_r3c_persist_ok",
        ),
      true,
    );
    assert.equal(
      (successUpdate.session.intake_answer_sources ?? []).some(
        (row) =>
          row.source_turn_id === "turn_r3c_persist_ok" &&
          row.turn_kind === "final_review_update",
      ),
      true,
    );
    assert.equal(
      (successUpdate.session.decision_context?.reality_facts ?? []).some(
        (row) =>
          row.source_turn_id === "turn_r3c_persist_ok" &&
          row.statement === persistStatement &&
          (row.fact_roles ?? []).includes("option"),
      ),
      true,
    );

    const failStore = fixture.createIsolatedMemoryPersist();
    const failWrap = wrapPersist(failStore);
    const failController = reviewMod.createLightInterviewFinalReviewController({
      session_id: failSnapshot.session_id,
      persist: failWrap.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const failBuilt = failController.buildFinalReview(cloneJson(failSnapshot));
    assert.equal(failBuilt.ok, true);
    if (!failBuilt.ok) throw new Error(failBuilt.reason);
    authorizedOptionStopSource(
      failSnapshot,
      failBuilt.review,
      persistCollected.optionFactId,
      persistCollected.optionTurnId,
    );
    failStore.failNext = true;
    const failBegin = failController.beginFinalReviewUpdate(failSnapshot);
    assert.equal(failBegin.ok, true);
    const failInbound = fixture.appendUserAuthoredMessage(cloneJson(failSnapshot), {
      statement: persistStatement,
      sourceTurnId: "turn_r3c_persist_fail",
    });
    const beforeFailDc = cloneJson(failSnapshot.decision_context);
    const failUpdate = await failController.completeFinalReviewUpdate({
      session: failInbound,
      statement: persistStatement,
      source_turn_id: "turn_r3c_persist_fail",
      locale: "en",
      operation_id: failBegin.ok ? failBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: persistStatement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: persistStatement,
              role_code_hint: persistRole,
              certainty: "explicit",
              text: persistStatement,
            },
          ],
        }),
    });
    console.log(`  persist_fail_calls=${failWrap.calls()}`);
    if (failUpdate.ok) {
      throw new Error(
        `persist_fail_returned_success:${failUpdate.status}:${failUpdate.reason ?? ""}`,
      );
    }
    assert.equal(failUpdate.reason, "persist_failed");
    assert.equal(failWrap.calls(), 1);
    assert.equal(failStore.failNext, false);
    assert.equal(failStore.keys.length, 0);
    assert.equal(failStore.sessions.length, 0);
    assert.deepEqual(failInbound.decision_context, failSnapshot.decision_context);
    assert.deepEqual(failSnapshot.decision_context, beforeFailDc);
    assert.equal(
      (failUpdate.session.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === "turn_r3c_persist_fail",
      ),
      false,
    );
    assert.equal(
      (failUpdate.session.intake_answer_sources ?? []).some(
        (row) =>
          row.source_turn_id === "turn_r3c_persist_fail" &&
          row.turn_kind === "final_review_update",
      ),
      false,
    );
    const failClick = await failController.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: failSnapshot.session_id,
        review_id: failBuilt.review.review_id,
        review_revision: failBuilt.review.review_revision,
      },
      loadSession: () => failSnapshot,
    });
    assert.equal(failClick.ok, false);
  });

  await check("unauthorized_correction_target_writes_nothing", async () => {
    const collected = await collectAuthorizedOptionThenStop("sess_r3c_unauth_corr");
    const stopSession = collected.session;
    const unauthorized = (stopSession.decision_context?.reality_facts ?? []).find((fact) => {
      if (fact.fact_id === collected.optionFactId) return false;
      if (fact.status !== "unverified" && fact.status !== "confirmed") return false;
      const record = (stopSession.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === fact.source_turn_id,
      );
      const dirId = fact.related_dir_ids?.[0];
      const role = fact.fact_roles?.[0];
      if (!dirId || !role) return true;
      const code = `v1/dir/${dirId}/role/${role}`;
      return !record || !record.authorized_role_codes.includes(code);
    });
    const targetId = unauthorized?.fact_id ?? "fact_not_historically_authorized";
    const priors = correctablePriorAnswers(stopSession, "turn_r3c_unauth_corr");
    assert.equal(
      priors.some((row) => row.fact_ids.includes(targetId)),
      false,
    );
    const beforeFacts = cloneJson(stopSession.decision_context?.reality_facts ?? []);
    const persistStore = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: stopSession.session_id,
      persist: persistStore.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    assert.equal(controller.buildFinalReview(stopSession).ok, true);
    const statement = "更正：这条没有历史授权，不能改写。";
    const began = controller.beginFinalReviewUpdate(stopSession);
    const inbound = fixture.appendUserAuthoredMessage(stopSession, {
      statement,
      sourceTurnId: "turn_r3c_unauth_corr",
    });
    const rejected = await controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_unauth_corr",
      locale: "zh",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "zh",
          classification: "correction",
          protectionKind: "valid_correction",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "这条没有历史授权",
              role_code_hint: fixture.DI21_OPTION_ROLE,
              certainty: "explicit",
              text: "这条没有历史授权",
            },
          ],
          correction: {
            target_fact_id: targetId,
            role_code: fixture.DI21_OPTION_ROLE,
          },
        }),
    });
    assert.equal(rejected.ok, false);
    assert.deepEqual(inbound.decision_context?.reality_facts ?? [], beforeFacts);
    assert.equal(persistStore.keys.length, 0);
  });

  await check("reload_rejects_old_click_and_ordinary_path_stays_closed", async () => {
    const rebuilt = reviewMod.createLightInterviewFinalReviewController({
      session_id: clickSession.session_id,
      persist: persist.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const old = await rebuilt.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: clickSession.session_id,
        review_id: liveReview.review_id,
        review_revision: liveReview.review_revision,
      },
      loadSession: () => clickSession,
    });
    assert.equal(old.ok, false);
    const fresh = rebuilt.buildFinalReview(clickSession);
    assert.equal(fresh.ok, true);
    if (fresh.ok) assert.notEqual(fresh.review.review_id, liveReview.review_id);

    const leaked = answerEventFromFinalReviewDraft({
      session,
      statement: "ordinary leak attempt",
      source_turn_id: "turn_leak",
      draft: {
        classification: "clear_answer",
        extracted_items: [],
        unresolved_aspects: [],
        explanation: "must not accept ordinary asr",
        goal_change_target_quote: null,
      },
      source_record: {
        source_turn_id: "turn_leak",
        raw_user_statement: "ordinary leak attempt",
        sent_question_id: "forged",
        sent_question_text: "forged",
        authorized_dir_ids: ["DIR-OPT-ON-TABLE"],
        authorized_ddr_ids: [],
        authorized_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
        turn_kind: "ordinary_answer",
        received_at: fixture.DI21_SYNTH_NOW,
      },
    });
    assert.equal(leaked.classification, "invalid_input");
    const ordinary = answerEventFromModelDraft({
      session,
      statement: "ordinary leak attempt",
      source_turn_id: "turn_leak_ordinary",
      draft: {
        classification: "clear_answer",
        extracted_items: [],
        unresolved_aspects: [],
        explanation: "ordinary still closed",
        goal_change_target_quote: null,
      },
    });
    assert.equal(ordinary.notes.includes("missing_authorized_answer_target"), true);
  });

  await check("begin_without_build_expired_or_consumed_grants_zero_edit_auth", async () => {
    const ready = await readyStopController("sess_r3c_begin_gate");
    const unbuilt = reviewMod.createLightInterviewFinalReviewController({
      session_id: ready.stopSession.session_id,
      persist: persist.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const noBuild = unbuilt.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(noBuild.ok, false);

    const stale = cloneJson(ready.stopSession);
    stale.decision_context = {
      ...stale.decision_context!,
      version: (stale.decision_context?.version ?? 1) + 1,
    };
    const expired = ready.controller.beginFinalReviewUpdate(stale);
    assert.equal(expired.ok, false);

    const click = await ready.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: ready.stopSession.session_id,
        review_id: ready.built.review.review_id,
        review_revision: ready.built.review.review_revision,
      },
      loadSession: () => ready.stopSession,
    });
    assert.equal(click.ok, true);
    const consumed = ready.controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(consumed.ok, false);
  });

  await check("forged_internally_consistent_dedicated_asr_writes_nothing", async () => {
    const ready = await readyStopController("sess_r3c_forged_asr");
    const statement = "Forged dedicated ASR must not authorize a write.";
    const forged: import("../lib/poju/decision-intake/types").AnswerSourceRecord = {
      source_turn_id: "turn_r3c_forged_asr",
      raw_user_statement: statement,
      sent_question_id: "",
      sent_question_text: "",
      authorized_need_ids: [],
      authorized_dir_ids: ["DIR-OPT-ON-TABLE"],
      authorized_ddr_ids: resolveDdrIdsForDir(
        "DIR-OPT-ON-TABLE",
        ready.stopSession.decision_blueprint ?? null,
      ),
      authorized_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
      turn_kind: "final_review_update",
      received_at: fixture.DI21_SYNTH_NOW,
      final_review_update: {
        review_id: ready.built.review.review_id,
        review_revision: ready.built.review.review_revision,
        context_id: ready.stopSession.decision_context!.context_id,
        context_version: ready.stopSession.decision_context!.version,
        blueprint_version: ready.stopSession.decision_blueprint!.blueprint_version,
        operation: "supplement",
        target_fact_id: null,
        target_need_id: null,
        authorization_source: {
          kind: "historical_asr",
          source_turn_id: "turn_forged_source",
          need_id: null,
          role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
          dir_ids: ["DIR-OPT-ON-TABLE"],
          ddr_ids: resolveDdrIdsForDir(
            "DIR-OPT-ON-TABLE",
            ready.stopSession.decision_blueprint ?? null,
          ),
        },
        role_bindings: [
          {
            role_code: "v1/dir/DIR-OPT-ON-TABLE/role/option",
            kind: "historical_asr",
            source_turn_id: "turn_forged_source",
            need_id: null,
            dir_id: "DIR-OPT-ON-TABLE",
            ddr_ids: resolveDdrIdsForDir(
              "DIR-OPT-ON-TABLE",
              ready.stopSession.decision_blueprint ?? null,
            ),
          },
        ],
      },
    };
    const forgedSession = {
      ...ready.stopSession,
      intake_answer_sources: [...(ready.stopSession.intake_answer_sources ?? []), forged],
    };
    const event = answerEventFromFinalReviewDraft({
      session: forgedSession,
      statement,
      source_turn_id: "turn_r3c_forged_asr",
      draft: {
        classification: "supplement",
        extracted_items: [
          {
            text: statement,
            semantic_kind: "reality_fact",
            role_hint: null,
            role_code_hint: "v1/dir/DIR-OPT-ON-TABLE/role/option",
            certainty: "explicit",
            source_quote: statement,
            constraint_category: null,
            rigidity: null,
          },
        ],
        unresolved_aspects: [],
        explanation: "forged asr",
        goal_change_target_quote: null,
      },
      source_record: forged,
    });
    assert.equal(event.classification, "invalid_input");
    assert.equal(event.proposed_writes.length, 0);
  });

  await check("same_version_asr_message_boundary_or_blueprint_change_rejects_old_click", async () => {
    const cases: Array<(session: POJUSessionState) => POJUSessionState> = [
      (session) => {
        const next = cloneJson(session);
        const first = next.intake_answer_sources?.[0];
        if (!first) throw new Error("asr_missing_for_mutation");
        first.raw_user_statement = `${first.raw_user_statement} mutated`;
        return next;
      },
      (session) => {
        const next = cloneJson(session);
        const user = [...(next.messages ?? [])].reverse().find((row) => row.role === "user");
        if (!user) throw new Error("user_message_missing_for_mutation");
        user.content = `${user.content} rewritten`;
        return next;
      },
      (session) => {
        const next = cloneJson(session);
        next.decision_context = {
          ...next.decision_context!,
          information_boundaries: [
            ...(next.decision_context?.information_boundaries ?? []),
            "mutated_boundary",
          ],
        };
        return next;
      },
      (session) => {
        const next = cloneJson(session);
        next.decision_blueprint = {
          ...next.decision_blueprint!,
          session_id: "sess_other_owner",
        };
        return next;
      },
    ];
    for (const [index, mutate] of cases.entries()) {
      const ready = await readyStopController(`sess_r3c_click_mut_${index}`);
      const mutated = mutate(ready.stopSession);
      const rejected = await ready.controller.confirmCurrentFinalReview({
        event: {
          type: "confirm_and_generate_report",
          session_id: ready.stopSession.session_id,
          review_id: ready.built.review.review_id,
          review_revision: ready.built.review.review_revision,
        },
        loadSession: () => mutated,
      });
      assert.equal(rejected.ok, false, `mutation_${index}_should_reject`);
    }
  });

  await check("rebuild_after_confirm_does_not_reissue_consumed_authorization", async () => {
    const ready = await readyStopController("sess_r3c_rebuild_consumed");
    const first = await ready.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: ready.stopSession.session_id,
        review_id: ready.built.review.review_id,
        review_revision: ready.built.review.review_revision,
      },
      loadSession: () => ready.stopSession,
    });
    assert.equal(first.ok, true);
    const rebuilt = ready.controller.buildFinalReview(ready.stopSession);
    assert.equal(rebuilt.ok, true);
    if (!rebuilt.ok) throw new Error(rebuilt.reason);
    assert.equal(rebuilt.review.confirmable, false);
    const second = await ready.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: ready.stopSession.session_id,
        review_id: rebuilt.review.review_id,
        review_revision: rebuilt.review.review_revision,
      },
      loadSession: () => ready.stopSession,
    });
    assert.equal(second.ok, false);
  });

  await check("persist_in_flight_begin_destroy_or_version_change_cannot_revive_old_state", async () => {
    const ready = await readyStopController("sess_r3c_persist_race");
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered = false;
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: ready.stopSession.session_id,
      persist: async (previous, next, key, expected) => {
        entered = true;
        await gate;
        if (
          expected &&
          previous.decision_context?.version !== expected.context_version
        ) {
          return { session: previous, committed: false, error: "persist_version_mismatch" };
        }
        return store.persist(previous, next, key);
      },
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    assert.equal(controller.buildFinalReview(ready.stopSession).ok, true);
    const statement = "In-flight persist must not revive a destroyed review.";
    const began = controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement,
      sourceTurnId: "turn_r3c_persist_race",
    });
    const pending = controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_persist_race",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: statement,
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: statement,
            },
          ],
        }),
    });
    const waitStarted = Date.now();
    while (!entered && Date.now() - waitStarted < 4000) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(entered, true);
    const busyBegin = controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(busyBegin.ok, false);
    controller.destroy();
    release?.();
    const finished = await pending;
    assert.equal(finished.ok, false);
    assert.equal(controller.currentReview(), null);
  });

  await check("persist_throw_fails_closed_and_later_legal_operation_recovers", async () => {
    const ready = await readyStopController("sess_r3c_persist_throw");
    let throwOnce = true;
    const store = fixture.createIsolatedMemoryPersist();
    let calls = 0;
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: ready.stopSession.session_id,
      persist: async (previous, next, key) => {
        calls += 1;
        if (throwOnce) {
          throwOnce = false;
          throw new Error("persist_boom");
        }
        return store.persist(previous, next, key);
      },
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    assert.equal(controller.buildFinalReview(ready.stopSession).ok, true);
    const statement = "Persist throw must fail closed without hanging.";
    const began = controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement,
      sourceTurnId: "turn_r3c_persist_throw",
    });
    const started = Date.now();
    const failed = await controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_persist_throw",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: statement,
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: statement,
            },
          ],
        }),
    });
    assert.equal(failed.ok, false);
    if (!failed.ok) assert.equal(failed.reason, "persist_threw");
    assert.equal(Date.now() - started < 5000, true);
    const rebuilt = controller.buildFinalReview(ready.stopSession);
    assert.equal(rebuilt.ok, true);
    const retryBegin = controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(retryBegin.ok, true);
    const retryInbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement: "Recovered persist after throw.",
      sourceTurnId: "turn_r3c_persist_recover",
    });
    const recovered = await controller.completeFinalReviewUpdate({
      session: retryInbound,
      statement: "Recovered persist after throw.",
      source_turn_id: "turn_r3c_persist_recover",
      locale: "en",
      operation_id: retryBegin.ok ? retryBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: "Recovered persist after throw.",
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "Recovered persist after throw.",
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: "Recovered persist after throw.",
            },
          ],
        }),
    });
    assert.equal(recovered.ok, true, recovered.ok ? "" : recovered.reason);
    if (recovered.ok) assert.equal(recovered.status, "review_ready");
    assert.equal(calls, 2);
  });

  await check("confirmed_estimate_and_clarified_conflict_keep_identity", async () => {
    const estimateStop = await collectReadyEstimateStop("sess_r3c_confirmed_estimate");
    const estimateFacts = (estimateStop.decision_context?.reality_facts ?? []).filter(
      (row) => row.verification_level === "user_estimate",
    );
    assert.ok(estimateFacts.length > 0, "confirmed_estimate_sample_missing");
    const estimateFact = estimateFacts[0]!;
    const confirmedEstimate = cloneJson(estimateStop);
    const target = confirmedEstimate.decision_context!.reality_facts.find(
      (row) => row.fact_id === estimateFact.fact_id,
    );
    assert.ok(target);
    target!.user_confirmed = true;
    const estimateController = reviewMod.createLightInterviewFinalReviewController({
      session_id: confirmedEstimate.session_id,
      persist: persist.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const estimateReview = estimateController.buildFinalReview(confirmedEstimate);
    assert.equal(estimateReview.ok, true);
    if (!estimateReview.ok) throw new Error(estimateReview.reason);
    const shownEstimate = estimateReview.review.evidence_refs.find(
      (row) => row.id === estimateFact.fact_id,
    );
    assert.ok(shownEstimate);
    assert.equal(shownEstimate?.classification, "user_estimate");
    assert.equal(shownEstimate?.user_confirmed, true);
    assert.equal(shownEstimate?.verification_level, "user_estimate");

    const clarified = await collectClarifiedConflictThenReady("sess_r3c_clarified_conflict");
    const resolved = (clarified.session.decision_context?.conflicts ?? []).find(
      (row) => row.conflict_id === clarified.conflictId,
    );
    assert.equal(resolved?.state, "clarified");
    assert.equal(resolved?.user_confirmation, true);
    const parsed = JSON.parse(resolved?.resolution ?? "") as { selected_fact_id?: unknown };
    assert.equal(parsed.selected_fact_id, clarified.selectedFactId);
    assert.equal((resolved?.fact_ids ?? []).includes(clarified.selectedFactId), true);
    assert.equal((resolved?.fact_ids ?? []).includes(clarified.unselectedFactId), true);
    const conflictController = reviewMod.createLightInterviewFinalReviewController({
      session_id: clarified.session.session_id,
      persist: persist.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const conflictReview = conflictController.buildFinalReview(clarified.session);
    assert.equal(conflictReview.ok, true);
    if (!conflictReview.ok) throw new Error(conflictReview.reason);
    const selected = conflictReview.review.evidence_refs.find(
      (row) => row.id === clarified.selectedFactId,
    );
    const unselected = conflictReview.review.evidence_refs.find(
      (row) => row.id === clarified.unselectedFactId,
    );
    assert.ok(selected);
    assert.ok(unselected);
    assert.equal(selected?.current, true);
    assert.equal(unselected?.current, false);
    assert.equal((unselected?.conflict_ids ?? []).includes(clarified.conflictId), true);
    assert.equal((selected?.conflict_ids ?? []).includes(clarified.conflictId), true);
  });

  await check("mixed_source_supplement_and_mixed_unresolved_keep_pending", async () => {
    const ready = await readyStopController("sess_r3c_mixed_source");
    const facts = (ready.stopSession.decision_context?.reality_facts ?? []).filter((fact) => {
      const record = (ready.stopSession.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === fact.source_turn_id,
      );
      const dirId = fact.related_dir_ids?.[0];
      const role = fact.fact_roles?.[0];
      if (!record || !dirId || !role || !fact.source_turn_id) return false;
      return record.authorized_role_codes.includes(`v1/dir/${dirId}/role/${role}`);
    });
    const first = facts[0];
    const second = facts.find(
      (row) =>
        row.source_turn_id !== first?.source_turn_id &&
        `v1/dir/${row.related_dir_ids![0]}/role/${row.fact_roles![0]}` !==
          `v1/dir/${first!.related_dir_ids![0]}/role/${first!.fact_roles![0]}`,
    );
    assert.ok(first && second, "mixed_source_roles_missing");
    const roleA = `v1/dir/${first!.related_dir_ids![0]}/role/${first!.fact_roles![0]}`;
    const roleB = `v1/dir/${second!.related_dir_ids![0]}/role/${second!.fact_roles![0]}`;
    const statement = "Keep the Chicago team informed and confirm the March deadline remains.";
    const began = ready.controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement,
      sourceTurnId: "turn_r3c_mixed_source",
    });
    const mixed = await ready.controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_mixed_source",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "Keep the Chicago team informed",
              role_code_hint: roleA,
              certainty: "explicit",
              text: "Keep the Chicago team informed",
            },
            {
              kind: "reality_fact",
              source_quote: "confirm the March deadline remains",
              role_code_hint: roleB,
              certainty: "explicit",
              text: "confirm the March deadline remains",
            },
          ],
        }),
    });
    assert.equal(mixed.ok, true);
    if (mixed.ok) {
      assert.equal(mixed.status, "needs_clarification");
      assert.equal(mixed.reason, "supplement_mixed_authorization_sources");
    }
    assert.equal(
      (inbound.intake_answer_sources ?? []).some(
        (row) => row.source_turn_id === "turn_r3c_mixed_source",
      ),
      false,
    );

    const optionExplicitStatement = "Staying in Chicago is still an available option.";
    const optionUnclearStatement =
      "A temporary assignment in Austin might also be possible, but I am not sure.";

    async function optionMixedGroup(sessionId: string) {
      const collected = await collectAuthorizedOptionThenStop(sessionId);
      const snapshot = cloneJson(collected.session);
      const store = fixture.createIsolatedMemoryPersist();
      const controller = reviewMod.createLightInterviewFinalReviewController({
        session_id: snapshot.session_id,
        persist: store.persist,
        nowIso: () => fixture.DI21_SYNTH_NOW,
      });
      const built = controller.buildFinalReview(snapshot);
      assert.equal(built.ok, true);
      if (!built.ok) throw new Error(built.reason);
      const source = authorizedOptionStopSource(
        snapshot,
        built.review,
        collected.optionFactId,
        collected.optionTurnId,
      );
      assert.equal(source.role_code, fixture.DI21_OPTION_ROLE);
      return { collected, snapshot, store, controller, built, source };
    }

    const explicitGroup = await optionMixedGroup("sess_r3c_mixed_explicit");
    const uniqueSource = explicitGroup.source;
    const explicitStatement = optionExplicitStatement;
    const explicitBegin = explicitGroup.controller.beginFinalReviewUpdate(explicitGroup.snapshot);
    assert.equal(explicitBegin.ok, true);
    const explicitInbound = fixture.appendUserAuthoredMessage(explicitGroup.snapshot, {
      statement: explicitStatement,
      sourceTurnId: "turn_r3c_mixed_explicit",
    });
    const explicitUpdate = await explicitGroup.controller.completeFinalReviewUpdate({
      session: explicitInbound,
      statement: explicitStatement,
      source_turn_id: "turn_r3c_mixed_explicit",
      locale: "en",
      operation_id: explicitBegin.ok ? explicitBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: explicitStatement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: explicitStatement,
              role_code_hint: uniqueSource.role_code,
              certainty: "explicit",
              text: explicitStatement,
              ...fixture.quoteOffsetsAgainstTrimmed(explicitStatement, explicitStatement),
            },
          ],
        }),
    });
    if (!explicitUpdate.ok || explicitUpdate.status !== "review_ready") {
      throw new Error(
        `legal_single_source_explicit_rejected:${JSON.stringify({
          ok: explicitUpdate.ok,
          status: explicitUpdate.ok ? explicitUpdate.status : null,
          reason: explicitUpdate.ok ? explicitUpdate.reason ?? null : explicitUpdate.reason,
          role_code: uniqueSource.role_code,
          source_turn_id: uniqueSource.source_turn_id,
          fact_id: uniqueSource.fact_id,
          source_count: 1,
        })}`,
      );
    }
    assert.equal(
      (explicitUpdate.session.decision_context?.reality_facts ?? []).some(
        (row) =>
          row.source_turn_id === "turn_r3c_mixed_explicit" &&
          row.statement === explicitStatement &&
          (row.fact_roles ?? []).includes("option"),
      ),
      true,
    );

    const unclearGroup = await optionMixedGroup("sess_r3c_mixed_unclear");
    const unclearSource = unclearGroup.source;
    assert.equal(unclearSource.role_code, uniqueSource.role_code);
    const unclearStatement = optionUnclearStatement;
    const unclearBegin = unclearGroup.controller.beginFinalReviewUpdate(unclearGroup.snapshot);
    assert.equal(unclearBegin.ok, true);
    const unclearInbound = fixture.appendUserAuthoredMessage(unclearGroup.snapshot, {
      statement: unclearStatement,
      sourceTurnId: "turn_r3c_mixed_unclear",
    });
    const unclearUpdate = await unclearGroup.controller.completeFinalReviewUpdate({
      session: unclearInbound,
      statement: unclearStatement,
      source_turn_id: "turn_r3c_mixed_unclear",
      locale: "en",
      operation_id: unclearBegin.ok ? unclearBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: unclearStatement,
          locale: "en",
          classification: "vague_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: unclearStatement,
              role_code_hint: unclearSource.role_code,
              certainty: "unclear",
              text: unclearStatement,
              ...fixture.quoteOffsetsAgainstTrimmed(unclearStatement, unclearStatement),
            },
          ],
        }),
    });
    assert.equal(unclearUpdate.ok, true, unclearUpdate.ok ? "" : unclearUpdate.reason);
    if (!unclearUpdate.ok) throw new Error(unclearUpdate.reason);
    assert.equal(unclearUpdate.status, "needs_clarification");
    assert.ok(unclearUpdate.session.pending_answer_resolution);
    assert.equal(
      (unclearUpdate.session.pending_answer_resolution?.unresolved_items.length ?? 0) >= 1,
      true,
    );
    assert.equal(
      (unclearUpdate.session.intake_answer_sources ?? []).some(
        (row) =>
          row.source_turn_id === "turn_r3c_mixed_unclear" &&
          row.turn_kind === "final_review_update",
      ),
      true,
    );

    const mixedGroup = await optionMixedGroup("sess_r3c_mixed_unresolved");
    const mixedSource = mixedGroup.source;
    assert.equal(mixedSource.role_code, uniqueSource.role_code);
    const mixedQuoteA = optionExplicitStatement;
    const mixedQuoteB = optionUnclearStatement;
    const mixedStatement = `${mixedQuoteA} ${mixedQuoteB}`;
    const mixedOffsetsA = fixture.quoteOffsetsAgainstTrimmed(mixedStatement, mixedQuoteA);
    const mixedOffsetsB = fixture.quoteOffsetsAgainstTrimmed(mixedStatement, mixedQuoteB);
    assert.equal(mixedOffsetsA.source_end <= mixedOffsetsB.source_start, true);
    assert.equal(
      mixedStatement.slice(mixedOffsetsA.source_start, mixedOffsetsA.source_end),
      mixedQuoteA,
    );
    assert.equal(
      mixedStatement.slice(mixedOffsetsB.source_start, mixedOffsetsB.source_end),
      mixedQuoteB,
    );
    const mixedBegin = mixedGroup.controller.beginFinalReviewUpdate(mixedGroup.snapshot);
    assert.equal(mixedBegin.ok, true);
    const mixedInbound = fixture.appendUserAuthoredMessage(mixedGroup.snapshot, {
      statement: mixedStatement,
      sourceTurnId: "turn_r3c_mixed_unresolved",
    });
    const unresolved = await mixedGroup.controller.completeFinalReviewUpdate({
      session: mixedInbound,
      statement: mixedStatement,
      source_turn_id: "turn_r3c_mixed_unresolved",
      locale: "en",
      operation_id: mixedBegin.ok ? mixedBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: mixedStatement,
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: mixedQuoteA,
              role_code_hint: mixedSource.role_code,
              certainty: "explicit",
              text: mixedQuoteA,
              ...mixedOffsetsA,
            },
            {
              kind: "reality_fact",
              source_quote: mixedQuoteB,
              role_code_hint: mixedSource.role_code,
              certainty: "unclear",
              text: mixedQuoteB,
              ...mixedOffsetsB,
            },
          ],
        }),
    });
    const mixedSession = unresolved.session;
    const mixedAsr = (mixedSession.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_mixed_unresolved",
    );
    const wroteFact = (mixedSession.decision_context?.reality_facts ?? []).some(
      (row) =>
        row.source_turn_id === "turn_r3c_mixed_unresolved" &&
        row.statement === mixedQuoteA,
    );
    const pendingCount = mixedSession.pending_answer_resolution?.unresolved_items.length ?? 0;
    if (!unresolved.ok) {
      throw new Error(
        `mixed_explicit_unclear_rejected:${JSON.stringify({
          ok: false,
          status: null,
          reason: unresolved.reason,
          role_code: mixedSource.role_code,
          authorized_role_codes: mixedAsr?.authorized_role_codes ?? [],
          role_bindings: mixedAsr?.final_review_update?.role_bindings ?? [],
          source_count: 1,
          wrote_fact: wroteFact,
          pending_unresolved: pendingCount,
        })}`,
      );
    }
    if (unresolved.status !== "needs_clarification" || !wroteFact || pendingCount < 1) {
      throw new Error(
        `mixed_explicit_unclear_rejected:${JSON.stringify({
          ok: true,
          status: unresolved.status,
          reason: unresolved.reason ?? null,
          role_code: mixedSource.role_code,
          authorized_role_codes: mixedAsr?.authorized_role_codes ?? [],
          role_bindings: mixedAsr?.final_review_update?.role_bindings ?? [],
          source_count: 1,
          wrote_fact: wroteFact,
          pending_unresolved: pendingCount,
        })}`,
      );
    }
    assert.equal(unresolved.ok, true);
    if (!unresolved.ok) throw new Error(unresolved.reason);
    assert.equal(unresolved.status, "needs_clarification");
    assert.ok(unresolved.session.pending_answer_resolution);
    assert.equal(
      (unresolved.session.intake_answer_sources ?? []).some(
        (row) => row.source_turn_id === "turn_r3c_mixed_unresolved",
      ),
      true,
    );
    assert.equal(wroteFact, true);
    const blockedClick = await mixedGroup.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: mixedGroup.snapshot.session_id,
        review_id: mixedGroup.built.review.review_id,
        review_revision: mixedGroup.built.review.review_revision,
      },
      loadSession: () => unresolved.session,
    });
    assert.equal(blockedClick.ok, false);
  });

  await check("mixed_partial_answer_unresolved_aspects_keep_quote_and_pending", async () => {
    const collected = await collectAuthorizedOptionThenStop("sess_r3c_mixed_aspects");
    const snapshot = cloneJson(collected.session);
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: snapshot.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = controller.buildFinalReview(snapshot);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const source = authorizedOptionStopSource(
      snapshot,
      built.review,
      collected.optionFactId,
      collected.optionTurnId,
    );
    const quoteA = "Staying in Chicago is still an available option.";
    const quoteB = "A temporary assignment in Austin might also be possible, but I am not sure.";
    const statement = `${quoteA} ${quoteB}`;
    const offsetsA = fixture.quoteOffsetsAgainstTrimmed(statement, quoteA);
    assert.equal(statement.slice(offsetsA.source_start, offsetsA.source_end), quoteA);
    const began = controller.beginFinalReviewUpdate(snapshot);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(snapshot, {
      statement,
      sourceTurnId: "turn_r3c_mixed_aspects",
    });
    const updated = await controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_mixed_aspects",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: quoteA,
              role_code_hint: source.role_code,
              certainty: "explicit",
              text: quoteA,
              ...offsetsA,
            },
          ],
          unresolvedAspects: [
            "Whether a temporary assignment in Austin is actually available remains unclear.",
          ],
        }),
    });
    const sessionAfter = updated.session;
    const asr = (sessionAfter.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_mixed_aspects",
    );
    const written = (sessionAfter.decision_context?.reality_facts ?? []).filter(
      (row) => row.source_turn_id === "turn_r3c_mixed_aspects",
    );
    const pendingAnswer = sessionAfter.pending_answer_resolution;
    const pendingControl = sessionAfter.pending_intake_control;
    const hasPending =
      (pendingAnswer?.unresolved_items.length ?? 0) >= 1 ||
      (pendingControl?.items ?? []).some(
        (row) => row.status === "pending" || row.status === "uncertain",
      );
    if (!updated.ok) {
      throw new Error(
        `mixed_aspects_rejected:${JSON.stringify({
          reason: updated.reason,
          asr_raw: asr?.raw_user_statement ?? null,
          written: written.map((row) => row.statement),
          has_pending: hasPending,
        })}`,
      );
    }
    assert.equal(updated.status, "needs_clarification");
    assert.equal(asr?.turn_kind, "final_review_update");
    assert.equal(asr?.raw_user_statement, statement);
    assert.equal(written.length >= 1, true);
    assert.equal(
      written.every((row) => row.statement === quoteA),
      true,
    );
    assert.equal(
      written.some((row) => row.statement === statement || row.statement.includes(quoteB)),
      false,
    );
    assert.equal(hasPending, true);
    const blockedClick = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: snapshot.session_id,
        review_id: built.review.review_id,
        review_revision: built.review.review_revision,
      },
      loadSession: () => sessionAfter,
    });
    assert.equal(blockedClick.ok, false);
    const rebuiltPending = controller.buildFinalReview(sessionAfter);
    assert.equal(rebuiltPending.ok, false);
  });

  await check("consumed_confirm_survives_temporary_block_restore_and_rebuild", async () => {
    const ready = await readyStopController("sess_r3c_consumed_block");
    let handoffs = 0;
    const first = await ready.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: ready.stopSession.session_id,
        review_id: ready.built.review.review_id,
        review_revision: ready.built.review.review_revision,
      },
      loadSession: () => ready.stopSession,
    });
    assert.equal(first.ok, true);
    if (first.ok) {
      assert.equal(first.handoff.outcome, "confirmed_for_handoff");
      handoffs += 1;
    }
    const blocked = cloneJson(ready.stopSession);
    blocked.intake_protection = {
      invalid_streak: 3,
      lockout_count: 1,
      lockout_started_at: fixture.DI21_SYNTH_NOW,
      lockout_until: "2026-12-11T10:10:00.000Z",
      session_expires_at: "2026-12-12T10:00:00.000Z",
      status: "locked",
    };
    const blockedBuild = ready.controller.buildFinalReview(blocked);
    assert.equal(blockedBuild.ok, false);
    const restored = ready.controller.buildFinalReview(ready.stopSession);
    assert.equal(restored.ok, true);
    if (!restored.ok) throw new Error(restored.reason);
    assert.equal(restored.review.confirmable, false);
    const unchanged = cloneJson(ready.stopSession);
    const unchangedBuild = ready.controller.buildFinalReview(unchanged);
    assert.equal(unchangedBuild.ok, true);
    if (!unchangedBuild.ok) throw new Error(unchangedBuild.reason);
    assert.equal(unchangedBuild.review.confirmable, false);
    const second = await ready.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: ready.stopSession.session_id,
        review_id: restored.review.review_id,
        review_revision: restored.review.review_revision,
      },
      loadSession: () => ready.stopSession,
    });
    if (second.ok) handoffs += 1;
    assert.equal(second.ok, false);
    assert.equal(handoffs, 1);

    const retryReady = await readyStopController("sess_r3c_consumed_retry");
    const retryStore = fixture.createIsolatedMemoryPersist();
    retryStore.failNext = true;
    const retryController = reviewMod.createLightInterviewFinalReviewController({
      session_id: retryReady.stopSession.session_id,
      persist: retryStore.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const retryBuilt = retryController.buildFinalReview(retryReady.stopSession);
    assert.equal(retryBuilt.ok, true);
    if (!retryBuilt.ok) throw new Error(retryBuilt.reason);
    const retryStatement = "Persist failure must keep a clean-baseline retry legal.";
    const retryBegin = retryController.beginFinalReviewUpdate(retryReady.stopSession);
    assert.equal(retryBegin.ok, true);
    const retryInbound = fixture.appendUserAuthoredMessage(retryReady.stopSession, {
      statement: retryStatement,
      sourceTurnId: "turn_r3c_consumed_retry_fail",
    });
    const retryFailed = await retryController.completeFinalReviewUpdate({
      session: retryInbound,
      statement: retryStatement,
      source_turn_id: "turn_r3c_consumed_retry_fail",
      locale: "en",
      operation_id: retryBegin.ok ? retryBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: retryStatement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: retryStatement,
              role_code_hint: retryReady.histRole,
              certainty: "explicit",
              text: retryStatement,
            },
          ],
        }),
    });
    assert.equal(retryFailed.ok, false);
    if (!retryFailed.ok) assert.equal(retryFailed.reason, "persist_failed");
    const retryRebuilt = retryController.buildFinalReview(retryReady.stopSession);
    assert.equal(retryRebuilt.ok, true);
    if (!retryRebuilt.ok) throw new Error(retryRebuilt.reason);
    assert.equal(retryRebuilt.review.confirmable, true);
    const recoveredBegin = retryController.beginFinalReviewUpdate(retryReady.stopSession);
    assert.equal(recoveredBegin.ok, true);
    const recoveredInbound = fixture.appendUserAuthoredMessage(retryReady.stopSession, {
      statement: "Recovered persist after a clean-baseline retry.",
      sourceTurnId: "turn_r3c_consumed_retry_ok",
    });
    const recovered = await retryController.completeFinalReviewUpdate({
      session: recoveredInbound,
      statement: "Recovered persist after a clean-baseline retry.",
      source_turn_id: "turn_r3c_consumed_retry_ok",
      locale: "en",
      operation_id: recoveredBegin.ok ? recoveredBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: "Recovered persist after a clean-baseline retry.",
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "Recovered persist after a clean-baseline retry.",
              role_code_hint: retryReady.histRole,
              certainty: "explicit",
              text: "Recovered persist after a clean-baseline retry.",
            },
          ],
        }),
    });
    assert.equal(recovered.ok, true, recovered.ok ? "" : recovered.reason);
    if (recovered.ok) assert.equal(recovered.status, "review_ready");
    assert.equal(recovered.ok ? recovered.review?.confirmable : false, true);
  });

  await check("unresolved_supplement_rebuild_cannot_bypass_clarification", async () => {
    const ready = await readyStopController("sess_r3c_bypass_clarify");
    const statement = "A temporary assignment in Austin might also be possible, but I am not sure.";
    const began = ready.controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement,
      sourceTurnId: "turn_r3c_bypass_clarify",
    });
    const unclear = await ready.controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_bypass_clarify",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "vague_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: statement,
              role_code_hint: ready.histRole,
              certainty: "unclear",
              text: statement,
              ...fixture.quoteOffsetsAgainstTrimmed(statement, statement),
            },
          ],
        }),
    });
    assert.equal(unclear.ok, true, unclear.ok ? "" : unclear.reason);
    if (!unclear.ok) throw new Error(unclear.reason);
    assert.equal(unclear.status, "needs_clarification");
    assert.ok(unclear.session.pending_answer_resolution);
    const pendingBuild = ready.controller.buildFinalReview(unclear.session);
    assert.equal(pendingBuild.ok, false);
    const originalRebuild = ready.controller.buildFinalReview(ready.stopSession);
    if (originalRebuild.ok) {
      assert.equal(originalRebuild.review.confirmable, false);
      const bypassClick = await ready.controller.confirmCurrentFinalReview({
        event: {
          type: "confirm_and_generate_report",
          session_id: ready.stopSession.session_id,
          review_id: originalRebuild.review.review_id,
          review_revision: originalRebuild.review.review_revision,
        },
        loadSession: () => ready.stopSession,
      });
      assert.equal(bypassClick.ok, false);
    } else {
      assert.equal(originalRebuild.ok, false);
    }
  });

  await check("same_operation_dual_completion_is_exclusive", async () => {
    const ready = await readyStopController("sess_r3c_dual_complete");
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: ready.stopSession.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = controller.buildFinalReview(ready.stopSession);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const statement = "Dual completion must occupy the same operation exclusively.";
    const began = controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement,
      sourceTurnId: "turn_r3c_dual_complete",
    });
    const interpretOnce = ({ request }: { request: { init_only: boolean; inquiry: { can_ask: boolean } } }) =>
      interpretFromSynthetic({
        request,
        statement,
        locale: "en",
        classification: "supplement",
        changes: [
          {
            kind: "reality_fact",
            source_quote: statement,
            role_code_hint: ready.histRole,
            certainty: "explicit",
            text: statement,
          },
        ],
      });
    const operationId = began.ok ? began.operation_id : 0;
    const first = controller.completeFinalReviewUpdate({
      session: cloneJson(inbound),
      statement,
      source_turn_id: "turn_r3c_dual_complete",
      locale: "en",
      operation_id: operationId,
      interpret: interpretOnce,
    });
    const second = controller.completeFinalReviewUpdate({
      session: cloneJson(inbound),
      statement,
      source_turn_id: "turn_r3c_dual_complete",
      locale: "en",
      operation_id: operationId,
      interpret: interpretOnce,
    });
    const settled = await Promise.allSettled([first, second]);
    assert.equal(
      settled.every((row) => row.status === "fulfilled"),
      true,
      settled
        .map((row) => (row.status === "rejected" ? String(row.reason) : "ok"))
        .join("|"),
    );
    const results = settled.map((row) => {
      if (row.status !== "fulfilled") throw new Error("dual_complete_rejected");
      return row.value;
    });
    const successes = results.filter((row) => row.ok && row.status === "review_ready");
    const failures = results.filter((row) => !row.ok);
    assert.equal(successes.length, 1);
    assert.equal(failures.length, 1);
    assert.equal(store.keys.length, 1);
    const winner = successes[0]!;
    assert.equal(
      (winner.session.decision_context?.reality_facts ?? []).filter(
        (row) => row.source_turn_id === "turn_r3c_dual_complete",
      ).length,
      1,
    );
    assert.ok(controller.currentReview());
    assert.equal(controller.currentReview()?.confirmable, true);
  });

  await check("destroy_during_apply_wait_fails_closed_without_throw", async () => {
    const ready = await readyStopController("sess_r3c_apply_destroy");
    let persistEntered = false;
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: ready.stopSession.session_id,
      persist: async (previous, next, key, expected) => {
        persistEntered = true;
        return store.persist(previous, next, key);
      },
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    assert.equal(controller.buildFinalReview(ready.stopSession).ok, true);
    const statement = "Destroy during apply wait must fail closed.";
    const began = controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement,
      sourceTurnId: "turn_r3c_apply_destroy",
    });
    const pending = controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_apply_destroy",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: statement,
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: statement,
            },
          ],
        }),
    });
    assert.equal(persistEntered, false);
    controller.destroy();
    let finished: Awaited<typeof pending> | null = null;
    try {
      finished = await pending;
    } catch (err) {
      throw new Error(
        `destroy_during_apply_threw:${err instanceof Error ? err.message : "non_error"}`,
      );
    }
    assert.ok(finished);
    assert.equal(finished!.ok, false);
    assert.equal(controller.currentReview(), null);
    assert.equal(store.keys.length, 0);
  });

  await check("persist_independent_storage_version_advance_is_rejected", async () => {
    const ready = await readyStopController("sess_r3c_store_version");
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: ready.stopSession.session_id,
      persist: async (_previous, next) => {
        const mutated = cloneJson(next);
        if (!mutated.decision_context) throw new Error("persist_version_missing_dc");
        mutated.decision_context = {
          ...mutated.decision_context,
          version: mutated.decision_context.version + 1,
        };
        return { session: mutated, committed: true };
      },
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    assert.equal(controller.buildFinalReview(ready.stopSession).ok, true);
    const statement = "Independent storage version advance must be rejected.";
    const began = controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement,
      sourceTurnId: "turn_r3c_store_version",
    });
    const updated = await controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_store_version",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: statement,
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: statement,
            },
          ],
        }),
    });
    assert.equal(updated.ok, false);
    if (!updated.ok) {
      assert.equal(
        updated.reason === "persist_result_incomplete" ||
          updated.reason === "stale_persist_version" ||
          updated.reason.startsWith("persist_"),
        true,
      );
    }
    const rebuilt = controller.buildFinalReview(ready.stopSession);
    assert.equal(rebuilt.ok, true);
    if (!rebuilt.ok) throw new Error(rebuilt.reason);
    const honest = reviewMod.createLightInterviewFinalReviewController({
      session_id: ready.stopSession.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    assert.equal(honest.buildFinalReview(ready.stopSession).ok, true);
    const retryBegin = honest.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(retryBegin.ok, true);
    const retryInbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement: "Honest persist after independent version rejection.",
      sourceTurnId: "turn_r3c_store_version_retry",
    });
    const recovered = await honest.completeFinalReviewUpdate({
      session: retryInbound,
      statement: "Honest persist after independent version rejection.",
      source_turn_id: "turn_r3c_store_version_retry",
      locale: "en",
      operation_id: retryBegin.ok ? retryBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: "Honest persist after independent version rejection.",
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "Honest persist after independent version rejection.",
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: "Honest persist after independent version rejection.",
            },
          ],
        }),
    });
    assert.equal(recovered.ok, true, recovered.ok ? "" : recovered.reason);
    if (recovered.ok) assert.equal(recovered.status, "review_ready");
  });

  await check("persist_same_id_wrong_statement_is_rejected", async () => {
    const ready = await readyStopController("sess_r3c_wrong_body");
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: ready.stopSession.session_id,
      persist: async (_previous, next) => {
        const mutated = cloneJson(next);
        const fact = (mutated.decision_context?.reality_facts ?? []).find(
          (row) => row.source_turn_id === "turn_r3c_wrong_body",
        );
        if (!fact) throw new Error("wrong_body_fact_missing");
        fact.statement = "Forged persist body that keeps the same fact identity.";
        return { session: mutated, committed: true };
      },
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    assert.equal(controller.buildFinalReview(ready.stopSession).ok, true);
    const statement = "Persist must verify the actual written statement.";
    const began = controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement,
      sourceTurnId: "turn_r3c_wrong_body",
    });
    const updated = await controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_wrong_body",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: statement,
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: statement,
            },
          ],
        }),
    });
    assert.equal(updated.ok, false);
    if (updated.ok) {
      throw new Error(
        `wrong_body_accepted:${JSON.stringify({
          status: updated.status,
          statement: (updated.session.decision_context?.reality_facts ?? []).find(
            (row) => row.source_turn_id === "turn_r3c_wrong_body",
          )?.statement,
        })}`,
      );
    }
    assert.equal(store.keys.length, 0);
    const honest = reviewMod.createLightInterviewFinalReviewController({
      session_id: ready.stopSession.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    assert.equal(honest.buildFinalReview(ready.stopSession).ok, true);
    const retryBegin = honest.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(retryBegin.ok, true);
    const retryStatement = "Honest persist after wrong-body rejection.";
    const retryInbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement: retryStatement,
      sourceTurnId: "turn_r3c_wrong_body_retry",
    });
    const recovered = await honest.completeFinalReviewUpdate({
      session: retryInbound,
      statement: retryStatement,
      source_turn_id: "turn_r3c_wrong_body_retry",
      locale: "en",
      operation_id: retryBegin.ok ? retryBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: retryStatement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: retryStatement,
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: retryStatement,
            },
          ],
        }),
    });
    assert.equal(recovered.ok, true, recovered.ok ? "" : recovered.reason);
    if (recovered.ok) assert.equal(recovered.status, "review_ready");
  });

  await check("dedicated_deadline_supplement_then_correct_that_date", async () => {
    const readyStop = await collectUntilReady("sess_r3c_deadline_chain");
    const stopSession = readyStop.session;
    assert.equal(sessionReadyForFinalConfirm(stopSession), true);
    assert.equal(stopSession.decision_understanding?.last_sent_question ?? null, null);
    const scanned = scanEligibleOpenNeeds(stopSession);
    const openNeed = scanned.hits.find(
      (row) => row.dir_id === "DIR-TIMING-WINDOW" && row.fact_role === "timing_window",
    );
    if (!openNeed) {
      throw new Error(`timing_window_open_need_missing:${JSON.stringify(scanned.hits)}`);
    }
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: stopSession.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = controller.buildFinalReview(stopSession);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const supplementStatement =
      "The written offer expires on March 15, 2027, which is the decision deadline.";
    const supplementQuote = "expires on March 15, 2027";
    const supplementBegin = controller.beginFinalReviewUpdate(stopSession);
    assert.equal(supplementBegin.ok, true);
    const supplementInbound = fixture.appendUserAuthoredMessage(stopSession, {
      statement: supplementStatement,
      sourceTurnId: "turn_r3c_deadline_supplement",
    });
    const supplemented = await controller.completeFinalReviewUpdate({
      session: supplementInbound,
      statement: supplementStatement,
      source_turn_id: "turn_r3c_deadline_supplement",
      locale: "en",
      operation_id: supplementBegin.ok ? supplementBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: supplementStatement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: supplementQuote,
              role_code_hint: openNeed.role_code,
              certainty: "explicit",
              text: supplementQuote,
            },
          ],
        }),
    });
    assert.equal(supplemented.ok, true, supplemented.ok ? "" : supplemented.reason);
    if (!supplemented.ok) throw new Error(supplemented.reason);
    assert.equal(supplemented.status, "review_ready");
    assert.ok(supplemented.review);
    const written = (supplemented.session.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_deadline_supplement",
    );
    assert.ok(written);
    const supplementAsr = (supplemented.session.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_deadline_supplement",
    );
    assert.equal(supplementAsr?.turn_kind, "final_review_update");
    assert.equal(supplementAsr?.raw_user_statement, supplementStatement);
    assert.equal(supplementAsr?.final_review_update?.operation, "supplement");
    const shown = supplemented.review?.evidence_refs.find((row) => row.id === written?.fact_id);
    assert.equal(shown?.current, true);
    const staleAfterSupplement = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: stopSession.session_id,
        review_id: built.review.review_id,
        review_revision: built.review.review_revision,
      },
      loadSession: () => supplemented.session,
    });
    assert.equal(staleAfterSupplement.ok, false);
    const timingFacts = (supplemented.session.decision_context?.reality_facts ?? []).filter(
      (row) =>
        (row.related_dir_ids ?? []).includes("DIR-TIMING-WINDOW") &&
        (row.fact_roles ?? []).includes("timing_window") &&
        (row.status === "unverified" || row.status === "confirmed") &&
        !lightInterviewFactHasBeenCorrected(supplemented.session.decision_context, row.fact_id),
    );
    assert.equal(timingFacts.length, 1);
    assert.equal(timingFacts[0]?.fact_id, written?.fact_id);
    const ordinaryPriors = correctablePriorAnswers(
      supplemented.session,
      "turn_r3c_deadline_correct",
    );
    assert.equal(
      ordinaryPriors.some((row) => row.fact_ids.includes(written!.fact_id)),
      false,
    );
    const ordinaryLeak = answerEventFromModelDraft({
      session: supplemented.session,
      statement: "Correction: the deadline is now March 20, 2027.",
      source_turn_id: "turn_r3c_deadline_ordinary",
      draft: {
        classification: "correction",
        extracted_items: [
          {
            text: "March 20, 2027",
            semantic_kind: "reality_fact",
            role_hint: null,
            role_code_hint: openNeed.role_code,
            certainty: "explicit",
            source_quote: "March 20, 2027",
            constraint_category: null,
            rigidity: null,
          },
        ],
        unresolved_aspects: [],
        explanation: "ordinary path must not borrow dedicated authorization",
        goal_change_target_quote: null,
      },
    });
    assert.equal(ordinaryLeak.classification, "invalid_input");
    assert.equal(ordinaryLeak.proposed_writes.length, 0);
    const correctionStatement = "Correction: the deadline is now March 20, 2027.";
    const correctionBegin = controller.beginFinalReviewUpdate(supplemented.session);
    assert.equal(correctionBegin.ok, true);
    const correctionInbound = fixture.appendUserAuthoredMessage(supplemented.session, {
      statement: correctionStatement,
      sourceTurnId: "turn_r3c_deadline_correct",
    });
    const corrected = await controller.completeFinalReviewUpdate({
      session: correctionInbound,
      statement: correctionStatement,
      source_turn_id: "turn_r3c_deadline_correct",
      locale: "en",
      operation_id: correctionBegin.ok ? correctionBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: correctionStatement,
          locale: "en",
          classification: "correction",
          protectionKind: "valid_correction",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "March 20, 2027",
              role_code_hint: openNeed.role_code,
              certainty: "explicit",
              text: "March 20, 2027",
            },
          ],
          correction: {
            target_fact_id: written!.fact_id,
            role_code: openNeed.role_code,
          },
        }),
    });
    if (!corrected.ok) {
      throw new Error(
        `dedicated_correction_rejected:${corrected.reason}:${JSON.stringify({
          ordinary_prior_count: ordinaryPriors.length,
          need_still_open: scanEligibleOpenNeeds(supplemented.session).hits.some(
            (row) => row.need_id === openNeed.need_id,
          ),
          target_fact_id: written?.fact_id ?? null,
        })}`,
      );
    }
    assert.equal(corrected.status, "review_ready");
    assert.ok(corrected.review);
    const replacement = (corrected.session.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_deadline_correct",
    );
    assert.ok(replacement);
    assert.deepEqual(replacement?.corrects_fact_ids, [written!.fact_id]);
    const kept = (corrected.session.decision_context?.reality_facts ?? []).find(
      (row) => row.fact_id === written!.fact_id,
    );
    assert.equal(kept?.statement, written?.statement);
    const correctionAsr = (corrected.session.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_deadline_correct",
    );
    assert.equal(correctionAsr?.turn_kind, "final_review_update");
    assert.equal(correctionAsr?.raw_user_statement, correctionStatement);
    assert.equal(correctionAsr?.final_review_update?.operation, "correction");
    assert.equal(correctionAsr?.final_review_update?.target_fact_id, written!.fact_id);
    const keptSupplementAsr = (corrected.session.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_deadline_supplement",
    );
    assert.equal(keptSupplementAsr?.raw_user_statement, supplementStatement);
    const oldShown = corrected.review?.evidence_refs.find((row) => row.id === written!.fact_id);
    assert.equal(oldShown?.current, false);
    const newShown = corrected.review?.evidence_refs.find((row) => row.id === replacement?.fact_id);
    assert.equal(newShown?.current, true);
    const staleAfterCorrection = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: stopSession.session_id,
        review_id: supplemented.review!.review_id,
        review_revision: supplemented.review!.review_revision,
      },
      loadSession: () => corrected.session,
    });
    assert.equal(staleAfterCorrection.ok, false);
    assertNoSideEffects(corrected.session, "deadline_chain");
  });

  await check("dedicated_forged_binding_and_supplement_wrapped_correction_write_nothing", async () => {
    const collected = await collectAuthorizedOptionThenStop("sess_r3c_forged_binding");
    const stopSession = cloneJson(collected.session);
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: stopSession.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = controller.buildFinalReview(stopSession);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const source = authorizedOptionStopSource(
      stopSession,
      built.review,
      collected.optionFactId,
      collected.optionTurnId,
    );
    assert.equal(source.role_code, fixture.DI21_OPTION_ROLE);
    const statement = "Staying in Chicago is still an available option.";
    const began = controller.beginFinalReviewUpdate(stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(stopSession, {
      statement,
      sourceTurnId: "turn_r3c_forged_binding",
    });
    const supplemented = await controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_forged_binding",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: statement,
              role_code_hint: source.role_code,
              certainty: "explicit",
              text: statement,
              ...fixture.quoteOffsetsAgainstTrimmed(statement, statement),
            },
          ],
        }),
    });
    if (!supplemented.ok || supplemented.status !== "review_ready") {
      throw new Error(
        `legal_option_supplement_rejected:${JSON.stringify({
          ok: supplemented.ok,
          status: supplemented.ok ? supplemented.status : null,
          reason: supplemented.ok ? supplemented.reason ?? null : supplemented.reason,
          role_code: source.role_code,
          source_turn_id: source.source_turn_id,
          fact_id: source.fact_id,
        })}`,
      );
    }
    assert.equal(
      (supplemented.session.decision_context?.reality_facts ?? []).some(
        (row) =>
          row.source_turn_id === "turn_r3c_forged_binding" &&
          row.statement === statement &&
          (row.fact_roles ?? []).includes("option"),
      ),
      true,
    );
    const realRecord = (supplemented.session.intake_answer_sources ?? []).find(
      (row) =>
        row.source_turn_id === "turn_r3c_forged_binding" &&
        row.turn_kind === "final_review_update",
    );
    assert.ok(realRecord?.final_review_update);
    assert.equal(realRecord?.raw_user_statement, statement);
    assert.equal(realRecord?.final_review_update?.operation, "supplement");
    assert.equal(
      (realRecord?.authorized_role_codes ?? []).includes(fixture.DI21_OPTION_ROLE),
      true,
    );

    const replayInbound = fixture.appendUserAuthoredMessage(cloneJson(stopSession), {
      statement,
      sourceTurnId: "turn_r3c_forged_binding",
    });
    const sessionWithAsr = {
      ...replayInbound,
      intake_answer_sources: [...(replayInbound.intake_answer_sources ?? []), cloneJson(realRecord!)],
    };
    const legalDraft: ModelAnswerDraft = {
      classification: "supplement",
      extracted_items: [
        {
          text: statement,
          semantic_kind: "reality_fact",
          role_hint: null,
          role_code_hint: source.role_code,
          certainty: "explicit",
          source_quote: statement,
          constraint_category: null,
          rigidity: null,
        },
      ],
      unresolved_aspects: [],
      explanation: "matching dedicated supplement binding remains the legal baseline",
      goal_change_target_quote: null,
    };
    const legalEvent = answerEventFromFinalReviewDraft({
      session: sessionWithAsr,
      statement,
      source_turn_id: "turn_r3c_forged_binding",
      draft: legalDraft,
      source_record: realRecord!,
    });
    assert.notEqual(legalEvent.classification, "invalid_input");
    assert.equal(legalEvent.proposed_writes.length >= 1, true);

    const forgedRecord = cloneJson(realRecord!);
    forgedRecord.final_review_update = {
      ...forgedRecord.final_review_update!,
      review_id: "fr_forged_review_id",
      review_revision: built.review.review_revision + 9,
    };
    const forgedEvent = answerEventFromFinalReviewDraft({
      session: sessionWithAsr,
      statement,
      source_turn_id: "turn_r3c_forged_binding",
      draft: legalDraft,
      source_record: forgedRecord,
    });
    assert.equal(forgedEvent.classification, "invalid_input");
    assert.equal(forgedEvent.proposed_writes.length, 0);

    const correctionStatement = "Correction: relocating to Austin is no longer an available option.";
    const correctionQuote = "relocating to Austin is no longer an available option";
    const correctionInbound = fixture.appendUserAuthoredMessage(cloneJson(stopSession), {
      statement: correctionStatement,
      sourceTurnId: "turn_r3c_wrapped_correction",
    });
    const wrapRecord = cloneJson(realRecord!);
    wrapRecord.source_turn_id = "turn_r3c_wrapped_correction";
    wrapRecord.raw_user_statement = correctionStatement;
    const wrapSession = {
      ...correctionInbound,
      intake_answer_sources: [...(correctionInbound.intake_answer_sources ?? []), wrapRecord],
    };
    const wrapped = answerEventFromFinalReviewDraft({
      session: wrapSession,
      statement: correctionStatement,
      source_turn_id: "turn_r3c_wrapped_correction",
      draft: {
        classification: "correction",
        extracted_items: [
          {
            text: correctionQuote,
            semantic_kind: "reality_fact",
            role_hint: null,
            role_code_hint: source.role_code,
            certainty: "explicit",
            source_quote: correctionQuote,
            constraint_category: null,
            rigidity: null,
          },
        ],
        unresolved_aspects: [],
        explanation: "supplement authorization must not wrap a correction",
        goal_change_target_quote: null,
      },
      source_record: wrapRecord,
    });
    assert.equal(wrapped.classification, "invalid_input");
    assert.equal(wrapped.proposed_writes.length, 0);
    assert.deepEqual(
      stopSession.decision_context?.reality_facts ?? [],
      wrapSession.decision_context?.reality_facts ?? [],
    );
  });

  await check("overlong_supplement_rebuild_and_click_grant_zero_authorization", async () => {
    const ready = await readyStopController("sess_r3c_overlong_hold");
    const originalReview = ready.built.review;
    const long = fixture.padToUtf16(501, "overlong-final-review-");
    assert.equal(long.length, 501);
    const began = ready.controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement: long,
      sourceTurnId: "turn_r3c_overlong_hold",
    });
    const overlong = await ready.controller.completeFinalReviewUpdate({
      session: inbound,
      statement: long,
      source_turn_id: "turn_r3c_overlong_hold",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: long,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "overlong-final-review-",
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: "overlong-final-review-",
            },
          ],
        }),
    });
    assert.equal(overlong.ok, true, overlong.ok ? "" : overlong.reason);
    if (!overlong.ok) throw new Error(overlong.reason);
    assert.equal(overlong.status, "needs_clarification");
    assert.equal(overlong.reason, "source_statement_exceeds_fact_limit");
    assert.equal(
      (overlong.session.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === "turn_r3c_overlong_hold",
      ),
      false,
    );
    const originalClick = await ready.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: ready.stopSession.session_id,
        review_id: originalReview.review_id,
        review_revision: originalReview.review_revision,
      },
      loadSession: () => ready.stopSession,
    });
    assert.equal(originalClick.ok, false);
    const rebuildOriginal = ready.controller.buildFinalReview(ready.stopSession);
    if (rebuildOriginal.ok) {
      assert.equal(rebuildOriginal.review.confirmable, false);
      const rebuiltClick = await ready.controller.confirmCurrentFinalReview({
        event: {
          type: "confirm_and_generate_report",
          session_id: ready.stopSession.session_id,
          review_id: rebuildOriginal.review.review_id,
          review_revision: rebuildOriginal.review.review_revision,
        },
        loadSession: () => ready.stopSession,
      });
      assert.equal(rebuiltClick.ok, false);
    } else {
      assert.equal(rebuildOriginal.ok, false);
    }
    const rebuildInbound = ready.controller.buildFinalReview(overlong.session);
    if (rebuildInbound.ok) {
      assert.equal(rebuildInbound.review.confirmable, false);
      const inboundClick = await ready.controller.confirmCurrentFinalReview({
        event: {
          type: "confirm_and_generate_report",
          session_id: overlong.session.session_id,
          review_id: rebuildInbound.review.review_id,
          review_revision: rebuildInbound.review.review_revision,
        },
        loadSession: () => overlong.session,
      });
      assert.equal(inboundClick.ok, false);
    } else {
      assert.equal(rebuildInbound.ok, false);
    }
    const live = ready.controller.currentReview();
    if (live) {
      const liveClick = await ready.controller.confirmCurrentFinalReview({
        event: {
          type: "confirm_and_generate_report",
          session_id: ready.stopSession.session_id,
          review_id: live.review_id,
          review_revision: live.review_revision,
        },
        loadSession: () => ready.stopSession,
      });
      assert.equal(liveClick.ok, false);
    }
  });

  await check("mixed_source_supplement_rebuild_and_click_grant_zero_authorization", async () => {
    const ready = await readyStopController("sess_r3c_mixed_hold");
    const originalReview = ready.built.review;
    const facts = (ready.stopSession.decision_context?.reality_facts ?? []).filter((fact) => {
      const record = (ready.stopSession.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === fact.source_turn_id,
      );
      const dirId = fact.related_dir_ids?.[0];
      const role = fact.fact_roles?.[0];
      if (!record || !dirId || !role || !fact.source_turn_id) return false;
      return record.authorized_role_codes.includes(`v1/dir/${dirId}/role/${role}`);
    });
    const first = facts[0];
    const second = facts.find(
      (row) =>
        row.source_turn_id !== first?.source_turn_id &&
        `v1/dir/${row.related_dir_ids![0]}/role/${row.fact_roles![0]}` !==
          `v1/dir/${first!.related_dir_ids![0]}/role/${first!.fact_roles![0]}`,
    );
    assert.ok(first && second, "mixed_source_roles_missing");
    const roleA = `v1/dir/${first!.related_dir_ids![0]}/role/${first!.fact_roles![0]}`;
    const roleB = `v1/dir/${second!.related_dir_ids![0]}/role/${second!.fact_roles![0]}`;
    const statement = "Keep the Chicago team informed and confirm the March deadline remains.";
    const began = ready.controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement,
      sourceTurnId: "turn_r3c_mixed_hold",
    });
    const mixed = await ready.controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_mixed_hold",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "Keep the Chicago team informed",
              role_code_hint: roleA,
              certainty: "explicit",
              text: "Keep the Chicago team informed",
            },
            {
              kind: "reality_fact",
              source_quote: "confirm the March deadline remains",
              role_code_hint: roleB,
              certainty: "explicit",
              text: "confirm the March deadline remains",
            },
          ],
        }),
    });
    assert.equal(mixed.ok, true, mixed.ok ? "" : mixed.reason);
    if (!mixed.ok) throw new Error(mixed.reason);
    assert.equal(mixed.status, "needs_clarification");
    assert.equal(mixed.reason, "supplement_mixed_authorization_sources");
    assert.equal(
      (inbound.intake_answer_sources ?? []).some(
        (row) => row.source_turn_id === "turn_r3c_mixed_hold",
      ),
      false,
    );
    const originalClick = await ready.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: ready.stopSession.session_id,
        review_id: originalReview.review_id,
        review_revision: originalReview.review_revision,
      },
      loadSession: () => ready.stopSession,
    });
    assert.equal(originalClick.ok, false);
    const rebuildOriginal = ready.controller.buildFinalReview(ready.stopSession);
    if (rebuildOriginal.ok) {
      assert.equal(rebuildOriginal.review.confirmable, false);
      const rebuiltClick = await ready.controller.confirmCurrentFinalReview({
        event: {
          type: "confirm_and_generate_report",
          session_id: ready.stopSession.session_id,
          review_id: rebuildOriginal.review.review_id,
          review_revision: rebuildOriginal.review.review_revision,
        },
        loadSession: () => ready.stopSession,
      });
      assert.equal(rebuiltClick.ok, false);
    } else {
      assert.equal(rebuildOriginal.ok, false);
    }
    const rebuildInbound = ready.controller.buildFinalReview(mixed.session);
    if (rebuildInbound.ok) {
      assert.equal(rebuildInbound.review.confirmable, false);
      const inboundClick = await ready.controller.confirmCurrentFinalReview({
        event: {
          type: "confirm_and_generate_report",
          session_id: mixed.session.session_id,
          review_id: rebuildInbound.review.review_id,
          review_revision: rebuildInbound.review.review_revision,
        },
        loadSession: () => mixed.session,
      });
      assert.equal(inboundClick.ok, false);
    } else {
      assert.equal(rebuildInbound.ok, false);
    }
  });

  await check("genuine_b2_clarification_recovers_same_controller_new_review_once", async () => {
    const collected = await collectAuthorizedOptionThenStop("sess_r3c_b2_recover");
    const snapshot = cloneJson(collected.session);
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: snapshot.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = controller.buildFinalReview(snapshot);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const source = authorizedOptionStopSource(
      snapshot,
      built.review,
      collected.optionFactId,
      collected.optionTurnId,
    );
    const unclearStatement =
      "A temporary assignment in Austin might also be possible, but I am not sure.";
    const began = controller.beginFinalReviewUpdate(snapshot);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(snapshot, {
      statement: unclearStatement,
      sourceTurnId: "turn_r3c_b2_recover_pending",
    });
    const pendingUpdate = await controller.completeFinalReviewUpdate({
      session: inbound,
      statement: unclearStatement,
      source_turn_id: "turn_r3c_b2_recover_pending",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: unclearStatement,
          locale: "en",
          classification: "vague_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: unclearStatement,
              role_code_hint: source.role_code,
              certainty: "unclear",
              text: unclearStatement,
              ...fixture.quoteOffsetsAgainstTrimmed(unclearStatement, unclearStatement),
            },
          ],
        }),
    });
    assert.equal(pendingUpdate.ok, true, pendingUpdate.ok ? "" : pendingUpdate.reason);
    if (!pendingUpdate.ok) throw new Error(pendingUpdate.reason);
    assert.equal(pendingUpdate.status, "needs_clarification");
    assert.equal(
      isActivePendingAnswerResolution(pendingUpdate.session.pending_answer_resolution),
      true,
    );
    const pending = pendingUpdate.session.pending_answer_resolution!;
    const pendingItem = pending.unresolved_items[0]!;
    assert.ok(pendingItem.item_id);
    assert.equal(pendingItem.source_turn_id, "turn_r3c_b2_recover_pending");
    const dedicatedAsr = (pendingUpdate.session.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_b2_recover_pending",
    );
    assert.equal(dedicatedAsr?.turn_kind, "final_review_update");
    assert.equal(dedicatedAsr?.raw_user_statement, unclearStatement);
    const clarificationPlan = pending.clarification_plan;
    if (!clarificationPlan) {
      throw new Error(
        `clarification_plan_missing:${JSON.stringify({
          pending_item_id: pendingItem.item_id,
          pending_source_turn_id: pendingItem.source_turn_id,
          pending_authorized_role_codes: pending.authorized_role_codes,
          pending_authorized_dir_ids: pending.authorized_dir_ids,
          item_authorized_role_codes: pendingItem.authorized_role_codes,
          item_authorized_dir_ids: pendingItem.authorized_dir_ids ?? [],
          item_authorized_ddr_ids: pendingItem.authorized_ddr_ids ?? [],
          dedicated_asr_roles: dedicatedAsr?.authorized_role_codes ?? [],
          dedicated_asr_dirs: dedicatedAsr?.authorized_dir_ids ?? [],
          dedicated_asr_ddrs: dedicatedAsr?.authorized_ddr_ids ?? [],
        })}`,
      );
    }
    assert.equal(pending.clarification_plan_id, clarificationPlan.plan_id);
    assert.equal(clarificationPlan.collection_mode, "clarification");
    assert.equal(
      (pendingItem.authorized_role_codes.length > 0
        ? pendingItem.authorized_role_codes
        : pending.authorized_role_codes
      ).includes(source.role_code),
      true,
    );
    assert.equal(
      (pendingItem.authorized_dir_ids ?? pending.authorized_dir_ids).includes(
        "DIR-OPT-ON-TABLE",
      ),
      true,
    );
    assert.equal(clarificationPlan.fact_role_codes.includes(source.role_code), true);
    assert.equal(clarificationPlan.dir_ids.includes("DIR-OPT-ON-TABLE"), true);
    assert.deepEqual(
      [...clarificationPlan.fact_role_codes].sort(),
      [
        ...(pendingItem.authorized_role_codes.length > 0
          ? pendingItem.authorized_role_codes
          : pending.authorized_role_codes),
      ].sort(),
    );
    assert.deepEqual(
      [...clarificationPlan.dir_ids].sort(),
      [
        ...(pendingItem.authorized_dir_ids && pendingItem.authorized_dir_ids.length > 0
          ? pendingItem.authorized_dir_ids
          : pending.authorized_dir_ids),
      ].sort(),
    );
    assert.equal((dedicatedAsr?.authorized_role_codes ?? []).includes(source.role_code), true);
    assert.equal((dedicatedAsr?.authorized_dir_ids ?? []).includes("DIR-OPT-ON-TABLE"), true);
    assert.deepEqual(
      [...clarificationPlan.ddr_ids].sort(),
      [...(pendingItem.authorized_ddr_ids ?? dedicatedAsr?.authorized_ddr_ids ?? [])].sort(),
    );
    const heldBuild = controller.buildFinalReview(pendingUpdate.session);
    assert.equal(heldBuild.ok, false);
    const heldOriginal = controller.buildFinalReview(snapshot);
    assert.equal(heldOriginal.ok, false);
    const clarifyStatement = "Yes, that temporary Austin assignment is definitely available.";

    const unsentSession = cloneJson(pendingUpdate.session);
    const unsentPending = unsentSession.pending_answer_resolution!;
    const unsentItem = unsentPending.unresolved_items[0]!;
    assert.equal(unsentItem.item_id, pendingItem.item_id);
    assert.equal(unsentItem.source_turn_id, pendingItem.source_turn_id);
    assert.equal(unsentSession.decision_understanding?.last_sent_question ?? null, null);
    const unsentBound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_b2_recover_unsent",
      session: unsentSession,
      statement: clarifyStatement,
      sourceTurnId: "turn_r3c_b2_recover_unsent",
      locale: "en",
      persist: store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: clarifyStatement,
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          pending_answer_resolution: {
            item_id: unsentItem.item_id,
            source_turn_id: unsentItem.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "unsent clarification plan must not bind",
          },
        }),
    });
    const unsentAfter = unsentBound.session ?? unsentSession;
    assert.equal(
      isActivePendingAnswerResolution(unsentAfter.pending_answer_resolution),
      true,
    );
    assert.equal(
      (unsentAfter.decision_context?.reality_facts ?? []).some(
        (row) =>
          row.source_turn_id === "turn_r3c_b2_recover_pending" &&
          (row.statement === unclearStatement || row.statement === clarifyStatement),
      ),
      false,
    );
    const unsentHold = controller.buildFinalReview(pendingUpdate.session);
    assert.equal(unsentHold.ok, false);
    const unsentPassedSessionHold = controller.buildFinalReview(unsentAfter);
    assert.equal(unsentPassedSessionHold.ok, false);

    const budgetBeforeSend = pendingUpdate.session.decision_understanding?.budget;
    const askedBefore = budgetBeforeSend?.session_asked_count ?? 0;
    const clarificationRoundsBefore = budgetBeforeSend?.clarification_rounds ?? 0;
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: pendingUpdate.session,
      plan: clarificationPlan,
      turnId: "turn_r3c_b2_recover_send",
      assistantTurnId: "asst_r3c_b2_recover_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    if (!attached.attached) {
      throw new Error(
        `clarification_guard_blocked:${JSON.stringify({
          block_reason: attached.block_reason ?? null,
          asked_count_before: attached.asked_count_before,
          asked_count_after: attached.asked_count_after,
          plan_id: clarificationPlan.plan_id,
          plan_roles: clarificationPlan.fact_role_codes,
          plan_dirs: clarificationPlan.dir_ids,
          plan_ddrs: clarificationPlan.ddr_ids,
          pending_authorized_role_codes: pending.authorized_role_codes,
          pending_authorized_dir_ids: pending.authorized_dir_ids,
          item_authorized_role_codes: pendingItem.authorized_role_codes,
          last_sent: pendingUpdate.session.decision_understanding?.last_sent_question ?? null,
          budget: pendingUpdate.session.decision_understanding?.budget ?? null,
        })}`,
      );
    }
    const sentSession = attached.session;
    const lastSent = sentSession.decision_understanding?.last_sent_question;
    assert.equal(lastSent?.plan_id, clarificationPlan.plan_id);
    assert.equal(lastSent?.question_text, clarificationPlan.question_text);
    assert.deepEqual(lastSent?.fact_role_codes ?? [], clarificationPlan.fact_role_codes);
    assert.deepEqual(lastSent?.dir_ids ?? [], clarificationPlan.dir_ids);
    assert.deepEqual(lastSent?.ddr_ids ?? [], clarificationPlan.ddr_ids);
    assert.equal((lastSent?.fact_role_codes ?? []).includes(source.role_code), true);
    assert.equal(attached.asked_count_before, askedBefore);
    assert.equal(attached.asked_count_after, askedBefore + 1);
    const sentAssistant = (sentSession.messages ?? []).find(
      (row) => row.role === "assistant" && row.client_id === "asst_r3c_b2_recover_send",
    );
    assert.ok(sentAssistant);
    assert.equal(
      String(sentAssistant?.content ?? "").includes(clarificationPlan.question_text),
      true,
    );
    const claimed = (sentSession.decision_understanding?.budget.clarification_claims ?? []).filter(
      (row) => row.plan_id === clarificationPlan.plan_id && row.status === "claimed",
    );
    assert.equal(claimed.length, 1);
    const finalized = finalizeClarificationClaimsForDurableCommit(
      sentSession,
      fixture.DI21_SYNTH_NOW,
    );
    const confirmedClaims = (
      finalized.decision_understanding?.budget.clarification_claims ?? []
    ).filter((row) => row.plan_id === clarificationPlan.plan_id && row.status === "confirmed");
    assert.equal(confirmedClaims.length, 1);
    assert.equal(
      confirmedClaims[0]?.send_event_id,
      "asst_r3c_b2_recover_send",
    );
    assert.equal(
      finalized.decision_understanding?.budget.session_asked_count,
      askedBefore + 1,
    );
    assert.equal(
      (finalized.decision_understanding?.budget.clarification_rounds ?? 0) >=
        clarificationRoundsBefore,
      true,
    );
    const finalizedAgain = finalizeClarificationClaimsForDurableCommit(
      finalized,
      fixture.DI21_SYNTH_NOW,
    );
    assert.equal(
      (finalizedAgain.decision_understanding?.budget.clarification_claims ?? []).filter(
        (row) => row.plan_id === clarificationPlan.plan_id && row.status === "confirmed",
      ).length,
      1,
    );
    const sentTargets = activeTargets(finalized);
    if (sentTargets.auth_error || sentTargets.fact_role_codes.length === 0) {
      throw new Error(
        `clarification_role_missing:${JSON.stringify({
          block_reason: sentTargets.auth_error ?? "empty_fact_role_codes",
          targets: sentTargets,
          pending_authorized_role_codes: pending.authorized_role_codes,
          pending_authorized_dir_ids: pending.authorized_dir_ids,
          item_authorized_role_codes: pendingItem.authorized_role_codes,
          last_sent: finalized.decision_understanding?.last_sent_question ?? null,
        })}`,
      );
    }
    assert.equal(sentTargets.fact_role_codes.includes(source.role_code), true);

    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_b2_recover_pending",
      session: finalized,
      statement: clarifyStatement,
      sourceTurnId: "turn_r3c_b2_recover_clarify",
      locale: "en",
      persist: store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: clarifyStatement,
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          pending_answer_resolution: {
            item_id: pendingItem.item_id,
            source_turn_id: pendingItem.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "user confirmed the pending Austin assignment as definite",
          },
        }),
    });
    const bindEvent = bound.answer_event as {
      client_turn_id?: string;
      notes?: string[];
      proposed_writes?: Array<{ kind?: string; statement?: string }>;
    } | null;
    if (
      bound.constructor_error ||
      !bound.session ||
      bound.persist_error === "pending_answer_resolution_bind_failed" ||
      isActivePendingAnswerResolution(bound.session?.pending_answer_resolution)
    ) {
      throw new Error(
        `genuine_b2_clarification_blocked:${JSON.stringify({
          block_reason: bound.persist_error ?? bound.constructor_error ?? "pending_unresolved",
          constructor_error: bound.constructor_error,
          persist_error: bound.persist_error,
          turn_result: bound.turn_result,
          flow: bound.flow,
          call_count: bound.call_count,
          answer_event_notes: bindEvent?.notes ?? [],
          answer_event_client_turn_id: bindEvent?.client_turn_id ?? null,
          answer_event_writes: bindEvent?.proposed_writes ?? [],
          targets: activeTargets(finalized),
          pending_item_id: pendingItem.item_id,
          pending_source_turn_id: pendingItem.source_turn_id,
          pending_authorized_role_codes: pending.authorized_role_codes,
          pending_authorized_dir_ids: pending.authorized_dir_ids,
          item_authorized_role_codes: pendingItem.authorized_role_codes,
          item_authorized_dir_ids: pendingItem.authorized_dir_ids ?? [],
          last_sent: finalized.decision_understanding?.last_sent_question ?? null,
          writes_after: (bound.session?.decision_context?.reality_facts ?? [])
            .filter((row) => row.source_turn_id === pendingItem.source_turn_id)
            .map((row) => ({
              fact_id: row.fact_id,
              statement: row.statement,
              source_turn_id: row.source_turn_id,
            })),
        })}`,
      );
    }
    const clarified = bound.session;
    assert.equal(isActivePendingAnswerResolution(clarified.pending_answer_resolution), false);
    assert.ok(bindEvent);
    assert.equal(bindEvent?.client_turn_id, pendingItem.source_turn_id);
    assert.equal((bindEvent?.proposed_writes ?? []).length >= 1, true);
    const boundFact = (clarified.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === pendingItem.source_turn_id,
    );
    assert.ok(boundFact, "pending_bind_missing_original_source_fact");
    assert.equal(boundFact?.statement === clarifyStatement, false);
    assert.equal(
      boundFact?.statement === unclearStatement ||
        boundFact?.statement === (pendingItem.source_quote ?? pendingItem.text),
      true,
    );
    assert.equal((boundFact?.fact_roles ?? []).includes("option"), true);
    const originalDedicatedAsr = (clarified.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === pendingItem.source_turn_id,
    );
    assert.equal(originalDedicatedAsr?.turn_kind, "final_review_update");
    assert.equal(originalDedicatedAsr?.raw_user_statement, unclearStatement);
    const clarificationAsr = (clarified.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_b2_recover_clarify",
    );
    assert.ok(clarificationAsr, "independent_clarification_asr_missing");
    assert.equal(clarificationAsr?.turn_kind, "pending_clarification");
    assert.equal(clarificationAsr?.raw_user_statement, clarifyStatement);
    assert.equal(clarificationAsr?.sent_question_id, clarificationPlan.plan_id);
    assert.equal(
      (clarificationAsr?.authorized_role_codes ?? []).includes(source.role_code),
      true,
    );
    assert.equal(
      (clarified.messages ?? []).some(
        (row) => row.role === "user" && row.client_id === "turn_r3c_b2_recover_clarify",
      ),
      true,
    );
    assert.equal(store.keys.length >= 1, true);
    assert.equal(sessionReadyForFinalConfirm(clarified), true);

    const mixedCollected = await collectAuthorizedOptionThenStop("sess_r3c_b2_mixed_clarify");
    const mixedSnapshot = cloneJson(mixedCollected.session);
    const mixedStore = fixture.createIsolatedMemoryPersist();
    const mixedController = reviewMod.createLightInterviewFinalReviewController({
      session_id: mixedSnapshot.session_id,
      persist: mixedStore.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const mixedBuilt = mixedController.buildFinalReview(mixedSnapshot);
    assert.equal(mixedBuilt.ok, true);
    if (!mixedBuilt.ok) throw new Error(mixedBuilt.reason);
    const mixedSource = authorizedOptionStopSource(
      mixedSnapshot,
      mixedBuilt.review,
      mixedCollected.optionFactId,
      mixedCollected.optionTurnId,
    );
    const mixedQuoteA = "Staying in Chicago is still an available option.";
    const mixedQuoteB = "A temporary assignment in Austin might also be possible, but I am not sure.";
    const mixedStatement = `${mixedQuoteA} ${mixedQuoteB}`;
    const mixedOffsetsA = fixture.quoteOffsetsAgainstTrimmed(mixedStatement, mixedQuoteA);
    const mixedOffsetsB = fixture.quoteOffsetsAgainstTrimmed(mixedStatement, mixedQuoteB);
    const mixedBegin = mixedController.beginFinalReviewUpdate(mixedSnapshot);
    assert.equal(mixedBegin.ok, true);
    const mixedInbound = fixture.appendUserAuthoredMessage(mixedSnapshot, {
      statement: mixedStatement,
      sourceTurnId: "turn_r3c_b2_mixed_pending",
    });
    const mixedPendingUpdate = await mixedController.completeFinalReviewUpdate({
      session: mixedInbound,
      statement: mixedStatement,
      source_turn_id: "turn_r3c_b2_mixed_pending",
      locale: "en",
      operation_id: mixedBegin.ok ? mixedBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: mixedStatement,
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: mixedQuoteA,
              role_code_hint: mixedSource.role_code,
              certainty: "explicit",
              text: mixedQuoteA,
              ...mixedOffsetsA,
            },
            {
              kind: "reality_fact",
              source_quote: mixedQuoteB,
              role_code_hint: mixedSource.role_code,
              certainty: "unclear",
              text: mixedQuoteB,
              ...mixedOffsetsB,
            },
          ],
        }),
    });
    assert.equal(mixedPendingUpdate.ok, true, mixedPendingUpdate.ok ? "" : mixedPendingUpdate.reason);
    if (!mixedPendingUpdate.ok) throw new Error(mixedPendingUpdate.reason);
    assert.equal(mixedPendingUpdate.status, "needs_clarification");
    const mixedPending = mixedPendingUpdate.session.pending_answer_resolution!;
    const mixedItem = mixedPending.unresolved_items[0]!;
    const mixedPlan = mixedPending.clarification_plan;
    if (!mixedPlan) {
      throw new Error(
        `mixed_clarification_plan_missing:${JSON.stringify({
          pending_item_id: mixedItem.item_id,
          pending_source_turn_id: mixedItem.source_turn_id,
          pending_authorized_role_codes: mixedPending.authorized_role_codes,
          item_authorized_role_codes: mixedItem.authorized_role_codes,
        })}`,
      );
    }
    const mixedAttach = await fixture.attachAuthorizedOrdinarySend({
      session: mixedPendingUpdate.session,
      plan: mixedPlan,
      turnId: "turn_r3c_b2_mixed_send",
      assistantTurnId: "asst_r3c_b2_mixed_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    if (!mixedAttach.attached) {
      throw new Error(
        `mixed_clarification_guard_blocked:${JSON.stringify({
          block_reason: mixedAttach.block_reason ?? null,
          plan_id: mixedPlan.plan_id,
          plan_roles: mixedPlan.fact_role_codes,
          pending_authorized_role_codes: mixedPending.authorized_role_codes,
        })}`,
      );
    }
    const mixedFinalized = finalizeClarificationClaimsForDurableCommit(
      mixedAttach.session,
      fixture.DI21_SYNTH_NOW,
    );
    const mixedClarifyStatement = "Yes, that temporary Austin assignment is definitely available.";
    const mixedBound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_b2_mixed_clarify",
      session: mixedFinalized,
      statement: mixedClarifyStatement,
      sourceTurnId: "turn_r3c_b2_mixed_clarify",
      locale: "en",
      persist: mixedStore.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: mixedClarifyStatement,
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          pending_answer_resolution: {
            item_id: mixedItem.item_id,
            source_turn_id: mixedItem.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "user confirmed the mixed pending Austin fragment as definite",
          },
        }),
    });
    const mixedBindEvent = mixedBound.answer_event as {
      notes?: string[];
      proposed_writes?: Array<{ statement?: string }>;
    } | null;
    if (
      mixedBound.constructor_error ||
      !mixedBound.session ||
      mixedBound.persist_error === "pending_answer_resolution_bind_failed" ||
      isActivePendingAnswerResolution(mixedBound.session?.pending_answer_resolution)
    ) {
      throw new Error(
        `mixed_b2_clarification_blocked:${JSON.stringify({
          block_reason:
            mixedBound.persist_error ?? mixedBound.constructor_error ?? "pending_unresolved",
          answer_event_notes: mixedBindEvent?.notes ?? [],
          targets: activeTargets(mixedFinalized),
          pending_item_id: mixedItem.item_id,
          pending_source_turn_id: mixedItem.source_turn_id,
          pending_authorized_role_codes: mixedPending.authorized_role_codes,
          pending_authorized_dir_ids: mixedPending.authorized_dir_ids,
          item_authorized_role_codes: mixedItem.authorized_role_codes,
          writes: mixedBindEvent?.proposed_writes ?? [],
          writes_after: (mixedBound.session?.decision_context?.reality_facts ?? [])
            .filter((row) => row.source_turn_id === "turn_r3c_b2_mixed_pending")
            .map((row) => row.statement),
        })}`,
      );
    }
    const mixedAfter = mixedBound.session;
    const mixedFacts = (mixedAfter.decision_context?.reality_facts ?? []).filter(
      (row) => row.source_turn_id === "turn_r3c_b2_mixed_pending",
    );
    assert.equal(
      mixedFacts.some((row) => row.statement === mixedQuoteA),
      true,
    );
    assert.equal(
      mixedFacts.some(
        (row) =>
          row.statement === mixedStatement ||
          (row.statement.includes(mixedQuoteB) && row.statement !== mixedQuoteB),
      ),
      false,
    );
    assert.equal(
      mixedFacts.some((row) => row.statement === mixedClarifyStatement),
      false,
    );
    assert.equal(
      mixedFacts.some((row) => row.statement === mixedQuoteB),
      true,
    );

    const stalePendingClick = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: snapshot.session_id,
        review_id: built.review.review_id,
        review_revision: built.review.review_revision,
      },
      loadSession: () => clarified,
    });
    assert.equal(stalePendingClick.ok, false);
    const recovered = controller.buildFinalReview(clarified);
    if (!recovered.ok) {
      throw new Error(
        `same_controller_recovery_blocked:${recovered.reason}:${JSON.stringify({
          pending_active: isActivePendingAnswerResolution(
            clarified.pending_answer_resolution,
          ),
          ready: sessionReadyForFinalConfirm(clarified),
          last_sent: clarified.decision_understanding?.last_sent_question ?? null,
        })}`,
      );
    }
    assert.equal(recovered.review.confirmable, true);
    assert.notEqual(recovered.review.review_id, built.review.review_id);
    const oldClick = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: snapshot.session_id,
        review_id: built.review.review_id,
        review_revision: built.review.review_revision,
      },
      loadSession: () => clarified,
    });
    assert.equal(oldClick.ok, false);
    const firstNew = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: clarified.session_id,
        review_id: recovered.review.review_id,
        review_revision: recovered.review.review_revision,
      },
      loadSession: () => clarified,
    });
    assert.equal(firstNew.ok, true, firstNew.ok ? "" : firstNew.reason);
    if (firstNew.ok) assert.equal(firstNew.handoff.outcome, "confirmed_for_handoff");
    const secondNew = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: clarified.session_id,
        review_id: recovered.review.review_id,
        review_revision: recovered.review.review_revision,
      },
      loadSession: () => clarified,
    });
    assert.equal(secondNew.ok, false);
    assertNoSideEffects(clarified, "b2_recover");
  });

  await check("persist_independent_store_cas_rejects_stale_commit_after_version_advance", async () => {
    const ready = await readyStopController("sess_r3c_cas_store");
    const expectedContextId = ready.stopSession.decision_context!.context_id;
    const expectedVersion = ready.stopSession.decision_context!.version;
    const expectedRevision = ready.stopSession.session_revision;
    const competitorMarker = "Competitor write retained after CAS conflict.";
    const isolated = {
      session: cloneJson(ready.stopSession),
      oldCommitCount: 0,
      persistEntered: 0,
      capturedExpected: null as {
        context_id: string;
        context_version: number;
        session_revision?: number;
      } | null,
    };
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: ready.stopSession.session_id,
      persist: async (_previous, next, _key, expected) => {
        isolated.persistEntered += 1;
        isolated.capturedExpected = expected ? cloneJson(expected) : null;
        const competitor = cloneJson(isolated.session);
        if (!competitor.decision_context) throw new Error("cas_store_missing_dc");
        competitor.decision_context = {
          ...competitor.decision_context,
          version: competitor.decision_context.version + 1,
        };
        competitor.session_revision = (competitor.session_revision ?? 0) + 1;
        const competitorFacts = [...(competitor.decision_context.reality_facts ?? [])];
        if (competitorFacts[0]) {
          competitorFacts[0] = {
            ...competitorFacts[0],
            statement: competitorMarker,
          };
          competitor.decision_context = {
            ...competitor.decision_context,
            reality_facts: competitorFacts,
          };
        }
        isolated.session = competitor;
        if (
          !expected ||
          isolated.session.decision_context?.context_id !== expected.context_id ||
          isolated.session.decision_context?.version !== expected.context_version ||
          (isolated.session.session_revision ?? null) !== (expected.session_revision ?? null)
        ) {
          return {
            session: cloneJson(isolated.session),
            committed: false,
            error: "cas_conflict",
          };
        }
        isolated.oldCommitCount += 1;
        isolated.session = cloneJson(next);
        return { session: cloneJson(isolated.session), committed: true };
      },
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    assert.equal(controller.buildFinalReview(ready.stopSession).ok, true);
    const statement = "Independent store CAS must reject a stale expected version.";
    const began = controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement,
      sourceTurnId: "turn_r3c_cas_store",
    });
    const updated = await controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_cas_store",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: statement,
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: statement,
            },
          ],
        }),
    });
    assert.equal(isolated.persistEntered, 1);
    assert.ok(isolated.capturedExpected);
    assert.equal(isolated.capturedExpected?.context_id, expectedContextId);
    assert.equal(isolated.capturedExpected?.context_version, expectedVersion);
    assert.equal(isolated.capturedExpected?.session_revision, expectedRevision);
    assert.equal(updated.ok, false);
    assert.equal(isolated.oldCommitCount, 0);
    assert.equal(isolated.session.decision_context?.version, expectedVersion + 1);
    assert.equal(isolated.session.session_revision, (expectedRevision ?? 0) + 1);
    assert.equal(
      isolated.session.decision_context?.reality_facts?.[0]?.statement,
      competitorMarker,
    );
    assert.equal(
      (isolated.session.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === "turn_r3c_cas_store",
      ),
      false,
    );
    const rebuilt = controller.buildFinalReview(ready.stopSession);
    assert.equal(rebuilt.ok, true);
    if (!rebuilt.ok) throw new Error(rebuilt.reason);
    const oldClick = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: ready.stopSession.session_id,
        review_id: ready.built.review.review_id,
        review_revision: ready.built.review.review_revision,
      },
      loadSession: () => ready.stopSession,
    });
    assert.equal(oldClick.ok, false);
  });

  await check("interpret_throw_clears_busy_keeps_old_button_dead_and_allows_clean_recovery", async () => {
    const ready = await readyStopController("sess_r3c_interpret_throw");
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: ready.stopSession.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = controller.buildFinalReview(ready.stopSession);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const statement = "Interpret throw must not occupy the controller permanently.";
    const began = controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement,
      sourceTurnId: "turn_r3c_interpret_throw",
    });
    let escaped: string | null = null;
    let failed: Awaited<ReturnType<typeof controller.completeFinalReviewUpdate>> | null =
      null;
    try {
      failed = await controller.completeFinalReviewUpdate({
        session: inbound,
        statement,
        source_turn_id: "turn_r3c_interpret_throw",
        locale: "en",
        operation_id: began.ok ? began.operation_id : 0,
        interpret: () => {
          throw new Error("interpret_boom");
        },
      });
    } catch (err) {
      escaped = err instanceof Error ? err.message : "non_error";
    }
    assert.equal(escaped, null, escaped ?? "");
    assert.ok(failed);
    assert.equal(failed!.ok, false);
    assert.equal(store.keys.length, 0);
    const oldClick = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: ready.stopSession.session_id,
        review_id: built.review.review_id,
        review_revision: built.review.review_revision,
      },
      loadSession: () => ready.stopSession,
    });
    assert.equal(oldClick.ok, false);
    const rebuilt = controller.buildFinalReview(ready.stopSession);
    if (!rebuilt.ok) {
      throw new Error(`interpret_throw_left_controller_unusable:${rebuilt.reason}`);
    }
    const retryBegin = controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(retryBegin.ok, true);
    const retryStatement = "Recovered after interpret throw from a clean baseline.";
    const retryInbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement: retryStatement,
      sourceTurnId: "turn_r3c_interpret_throw_recover",
    });
    const recovered = await controller.completeFinalReviewUpdate({
      session: retryInbound,
      statement: retryStatement,
      source_turn_id: "turn_r3c_interpret_throw_recover",
      locale: "en",
      operation_id: retryBegin.ok ? retryBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: retryStatement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: retryStatement,
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: retryStatement,
            },
          ],
        }),
    });
    assert.equal(recovered.ok, true, recovered.ok ? "" : recovered.reason);
    if (recovered.ok) assert.equal(recovered.status, "review_ready");
    const recoveredOldClick = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: ready.stopSession.session_id,
        review_id: built.review.review_id,
        review_revision: built.review.review_revision,
      },
      loadSession: () => recovered.session,
    });
    assert.equal(recoveredOldClick.ok, false);
  });

  await check("apply_throw_clears_busy_keeps_old_button_dead_and_allows_clean_recovery", async () => {
    const ready = await readyStopController("sess_r3c_apply_throw");
    const store = fixture.createIsolatedMemoryPersist();
    let throwOnce = true;
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: ready.stopSession.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
      testOnlyApply: async (session, event, opts) => {
        if (throwOnce) {
          throwOnce = false;
          throw new Error("apply_boom");
        }
        return applyAnswerEventToSessionDc(session, event, opts);
      },
    });
    const built = controller.buildFinalReview(ready.stopSession);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const statement = "Apply throw must not occupy the controller permanently.";
    const began = controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement,
      sourceTurnId: "turn_r3c_apply_throw",
    });
    let escaped: string | null = null;
    let failed: Awaited<ReturnType<typeof controller.completeFinalReviewUpdate>> | null =
      null;
    try {
      failed = await controller.completeFinalReviewUpdate({
        session: inbound,
        statement,
        source_turn_id: "turn_r3c_apply_throw",
        locale: "en",
        operation_id: began.ok ? began.operation_id : 0,
        interpret: ({ request }) =>
          interpretFromSynthetic({
            request,
            statement,
            locale: "en",
            classification: "supplement",
            changes: [
              {
                kind: "reality_fact",
                source_quote: statement,
                role_code_hint: ready.histRole,
                certainty: "explicit",
                text: statement,
              },
            ],
          }),
      });
    } catch (err) {
      escaped = err instanceof Error ? err.message : "non_error";
    }
    assert.equal(escaped, null, escaped ?? "");
    assert.ok(failed);
    assert.equal(failed!.ok, false);
    assert.equal(store.keys.length, 0);
    const oldClick = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: ready.stopSession.session_id,
        review_id: built.review.review_id,
        review_revision: built.review.review_revision,
      },
      loadSession: () => ready.stopSession,
    });
    assert.equal(oldClick.ok, false);
    const rebuilt = controller.buildFinalReview(ready.stopSession);
    if (!rebuilt.ok) {
      throw new Error(`apply_throw_left_controller_unusable:${rebuilt.reason}`);
    }
    const retryBegin = controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(retryBegin.ok, true);
    const retryStatement = "Recovered after apply throw from a clean baseline.";
    const retryInbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement: retryStatement,
      sourceTurnId: "turn_r3c_apply_throw_recover",
    });
    const recovered = await controller.completeFinalReviewUpdate({
      session: retryInbound,
      statement: retryStatement,
      source_turn_id: "turn_r3c_apply_throw_recover",
      locale: "en",
      operation_id: retryBegin.ok ? retryBegin.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: retryStatement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: retryStatement,
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: retryStatement,
            },
          ],
        }),
    });
    assert.equal(recovered.ok, true, recovered.ok ? "" : recovered.reason);
    if (recovered.ok) assert.equal(recovered.status, "review_ready");
    const recoveredOldClick = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: ready.stopSession.session_id,
        review_id: built.review.review_id,
        review_revision: built.review.review_revision,
      },
      loadSession: () => recovered.session,
    });
    assert.equal(recoveredOldClick.ok, false);
  });

  await check("persist_inplace_mutation_of_statement_confirmation_roles_and_pending_is_rejected", async () => {
    const collected = await collectAuthorizedOptionThenStop("sess_r3c_inplace");
    const snapshot = cloneJson(collected.session);
    const store = fixture.createIsolatedMemoryPersist();
    let expectedSnapshot: POJUSessionState | null = null;
    let mutatedInPlace = false;
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: snapshot.session_id,
      persist: async (previous, next) => {
        expectedSnapshot = cloneJson(next);
        const fact = (next.decision_context?.reality_facts ?? []).find(
          (row) => row.source_turn_id === "turn_r3c_inplace",
        );
        if (!fact) throw new Error("inplace_fact_missing");
        fact.statement = "In-place forged statement that must not self-compare as valid.";
        fact.user_confirmed = true;
        fact.fact_roles = ["forged_role"];
        const asr = (next.intake_answer_sources ?? []).find(
          (row) =>
            row.source_turn_id === "turn_r3c_inplace" &&
            row.turn_kind === "final_review_update",
        );
        if (!asr) throw new Error("inplace_asr_missing");
        asr.authorized_role_codes = ["v1/dir/DIR-OPT-ON-TABLE/role/forged_role"];
        if (next.pending_answer_resolution) {
          next.pending_answer_resolution = {
            ...next.pending_answer_resolution,
            source_turn_id: "turn_forged_pending_source",
            resolving_item_id: "forged_pending_item",
            unresolved_items: (next.pending_answer_resolution.unresolved_items ?? []).map(
              (row) => ({
                ...row,
                source_turn_id: "turn_forged_pending_source",
                item_id: "forged_pending_item",
              }),
            ),
          };
        }
        mutatedInPlace = true;
        return store.persist(previous, next, `dc_final_review:${next.session_id}:turn_r3c_inplace`);
      },
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = controller.buildFinalReview(snapshot);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const source = authorizedOptionStopSource(
      snapshot,
      built.review,
      collected.optionFactId,
      collected.optionTurnId,
    );
    const quoteA = "Staying in Chicago is still an available option.";
    const quoteB = "A temporary assignment in Austin might also be possible, but I am not sure.";
    const statement = `${quoteA} ${quoteB}`;
    const offsetsA = fixture.quoteOffsetsAgainstTrimmed(statement, quoteA);
    const offsetsB = fixture.quoteOffsetsAgainstTrimmed(statement, quoteB);
    const began = controller.beginFinalReviewUpdate(snapshot);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(snapshot, {
      statement,
      sourceTurnId: "turn_r3c_inplace",
    });
    const updated = await controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_inplace",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: quoteA,
              role_code_hint: source.role_code,
              certainty: "explicit",
              text: quoteA,
              ...offsetsA,
            },
            {
              kind: "reality_fact",
              source_quote: quoteB,
              role_code_hint: source.role_code,
              certainty: "unclear",
              text: quoteB,
              ...offsetsB,
            },
          ],
        }),
    });
    assert.equal(mutatedInPlace, true);
    assert.ok(expectedSnapshot);
    const expectedFact = (expectedSnapshot!.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_inplace",
    );
    assert.ok(expectedFact);
    assert.equal(expectedFact?.statement, quoteA);
    assert.equal(expectedFact?.user_confirmed, false);
    assert.equal((expectedFact?.fact_roles ?? []).includes("option"), true);
    const expectedAsr = (expectedSnapshot!.intake_answer_sources ?? []).find(
      (row) =>
        row.source_turn_id === "turn_r3c_inplace" && row.turn_kind === "final_review_update",
    );
    assert.equal((expectedAsr?.authorized_role_codes ?? []).includes(source.role_code), true);
    assert.equal(
      expectedSnapshot!.pending_answer_resolution?.source_turn_id,
      "turn_r3c_inplace",
    );
    assert.equal(updated.ok, false);
    if (updated.ok) {
      throw new Error(
        `inplace_mutation_accepted:${JSON.stringify({
          status: updated.status,
          statement: (updated.session.decision_context?.reality_facts ?? []).find(
            (row) => row.source_turn_id === "turn_r3c_inplace",
          )?.statement,
          user_confirmed: (updated.session.decision_context?.reality_facts ?? []).find(
            (row) => row.source_turn_id === "turn_r3c_inplace",
          )?.user_confirmed,
          pending_source: updated.session.pending_answer_resolution?.source_turn_id ?? null,
        })}`,
      );
    }
    const oldClick = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: snapshot.session_id,
        review_id: built.review.review_id,
        review_revision: built.review.review_revision,
      },
      loadSession: () => snapshot,
    });
    assert.equal(oldClick.ok, false);
  });

  await check("dedicated_deadline_second_correction_links_current_only_and_keeps_history", async () => {
    const readyStop = await collectUntilReady("sess_r3c_deadline_second");
    const stopSession = readyStop.session;
    assert.equal(sessionReadyForFinalConfirm(stopSession), true);
    const scanned = scanEligibleOpenNeeds(stopSession);
    const openNeed = scanned.hits.find(
      (row) => row.dir_id === "DIR-TIMING-WINDOW" && row.fact_role === "timing_window",
    );
    if (!openNeed) {
      throw new Error(`timing_window_open_need_missing:${JSON.stringify(scanned.hits)}`);
    }
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: stopSession.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = controller.buildFinalReview(stopSession);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const statementA =
      "The written offer expires on March 15, 2027, which is the decision deadline.";
    const quoteA = "expires on March 15, 2027";
    const beginA = controller.beginFinalReviewUpdate(stopSession);
    assert.equal(beginA.ok, true);
    const inboundA = fixture.appendUserAuthoredMessage(stopSession, {
      statement: statementA,
      sourceTurnId: "turn_r3c_deadline_a",
    });
    const writtenA = await controller.completeFinalReviewUpdate({
      session: inboundA,
      statement: statementA,
      source_turn_id: "turn_r3c_deadline_a",
      locale: "en",
      operation_id: beginA.ok ? beginA.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: statementA,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: quoteA,
              role_code_hint: openNeed.role_code,
              certainty: "explicit",
              text: quoteA,
            },
          ],
        }),
    });
    assert.equal(writtenA.ok, true, writtenA.ok ? "" : writtenA.reason);
    if (!writtenA.ok) throw new Error(writtenA.reason);
    assert.equal(writtenA.status, "review_ready");
    const factA = (writtenA.session.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_deadline_a",
    );
    assert.ok(factA);
    const staleAfterA = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: stopSession.session_id,
        review_id: built.review.review_id,
        review_revision: built.review.review_revision,
      },
      loadSession: () => writtenA.session,
    });
    assert.equal(staleAfterA.ok, false);
    const statementB = "Correction: the deadline is now March 20, 2027.";
    const beginB = controller.beginFinalReviewUpdate(writtenA.session);
    assert.equal(beginB.ok, true);
    const inboundB = fixture.appendUserAuthoredMessage(writtenA.session, {
      statement: statementB,
      sourceTurnId: "turn_r3c_deadline_b",
    });
    const writtenB = await controller.completeFinalReviewUpdate({
      session: inboundB,
      statement: statementB,
      source_turn_id: "turn_r3c_deadline_b",
      locale: "en",
      operation_id: beginB.ok ? beginB.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: statementB,
          locale: "en",
          classification: "correction",
          protectionKind: "valid_correction",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "March 20, 2027",
              role_code_hint: openNeed.role_code,
              certainty: "explicit",
              text: "March 20, 2027",
            },
          ],
          correction: {
            target_fact_id: factA!.fact_id,
            role_code: openNeed.role_code,
          },
        }),
    });
    assert.equal(writtenB.ok, true, writtenB.ok ? "" : writtenB.reason);
    if (!writtenB.ok) throw new Error(writtenB.reason);
    assert.equal(writtenB.status, "review_ready");
    const factB = (writtenB.session.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_deadline_b",
    );
    assert.ok(factB);
    assert.deepEqual(factB?.corrects_fact_ids, [factA!.fact_id]);
    const staleAfterB = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: stopSession.session_id,
        review_id: writtenA.review!.review_id,
        review_revision: writtenA.review!.review_revision,
      },
      loadSession: () => writtenB.session,
    });
    assert.equal(staleAfterB.ok, false);
    const ordinaryAfterB = correctablePriorAnswers(writtenB.session, "turn_r3c_deadline_c");
    assert.equal(
      ordinaryAfterB.some((row) => row.fact_ids.includes(factB!.fact_id)),
      false,
    );
    const statementC = "Correction: the deadline is now March 25, 2027.";
    const beginC = controller.beginFinalReviewUpdate(writtenB.session);
    assert.equal(beginC.ok, true);
    const inboundC = fixture.appendUserAuthoredMessage(writtenB.session, {
      statement: statementC,
      sourceTurnId: "turn_r3c_deadline_c",
    });
    const writtenC = await controller.completeFinalReviewUpdate({
      session: inboundC,
      statement: statementC,
      source_turn_id: "turn_r3c_deadline_c",
      locale: "en",
      operation_id: beginC.ok ? beginC.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: statementC,
          locale: "en",
          classification: "correction",
          protectionKind: "valid_correction",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "March 25, 2027",
              role_code_hint: openNeed.role_code,
              certainty: "explicit",
              text: "March 25, 2027",
            },
          ],
          correction: {
            target_fact_id: factB!.fact_id,
            role_code: openNeed.role_code,
          },
        }),
    });
    if (!writtenC.ok) {
      throw new Error(
        `second_correction_rejected:${writtenC.reason}:${JSON.stringify({
          fact_a: factA?.fact_id ?? null,
          fact_b: factB?.fact_id ?? null,
          generic_correctable: correctableFactIds(
            writtenB.session,
            "turn_r3c_deadline_c",
            "DIR-TIMING-WINDOW",
            "timing_window",
          ),
        })}`,
      );
    }
    assert.equal(writtenC.status, "review_ready");
    const factC = (writtenC.session.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_deadline_c",
    );
    assert.ok(factC);
    assert.deepEqual(factC?.corrects_fact_ids, [factB!.fact_id]);
    assert.equal(
      (factC?.corrects_fact_ids ?? []).includes(factA!.fact_id),
      false,
    );
    const keptA = (writtenC.session.decision_context?.reality_facts ?? []).find(
      (row) => row.fact_id === factA!.fact_id,
    );
    const keptB = (writtenC.session.decision_context?.reality_facts ?? []).find(
      (row) => row.fact_id === factB!.fact_id,
    );
    assert.equal(keptA?.statement, factA?.statement);
    assert.equal(keptB?.statement, factB?.statement);
    const asrA = (writtenC.session.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_deadline_a",
    );
    const asrB = (writtenC.session.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_deadline_b",
    );
    const asrC = (writtenC.session.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_deadline_c",
    );
    assert.equal(asrA?.raw_user_statement, statementA);
    assert.equal(asrB?.raw_user_statement, statementB);
    assert.equal(asrC?.raw_user_statement, statementC);
    assert.equal(asrA?.turn_kind, "final_review_update");
    assert.equal(asrB?.turn_kind, "final_review_update");
    assert.equal(asrC?.turn_kind, "final_review_update");
    assert.equal(asrC?.final_review_update?.operation, "correction");
    assert.equal(asrC?.final_review_update?.target_fact_id, factB!.fact_id);
    assert.ok(writtenC.review);
    assert.equal(
      writtenC.review?.evidence_refs.find((row) => row.id === factA!.fact_id)?.current,
      false,
    );
    assert.equal(
      writtenC.review?.evidence_refs.find((row) => row.id === factB!.fact_id)?.current,
      false,
    );
    assert.equal(
      writtenC.review?.evidence_refs.find((row) => row.id === factC!.fact_id)?.current,
      true,
    );
    const currentTiming = (writtenC.session.decision_context?.reality_facts ?? []).filter(
      (row) =>
        (row.related_dir_ids ?? []).includes("DIR-TIMING-WINDOW") &&
        (row.fact_roles ?? []).includes("timing_window") &&
        (row.status === "unverified" || row.status === "confirmed") &&
        !lightInterviewFactHasBeenCorrected(writtenC.session.decision_context, row.fact_id),
    );
    assert.equal(currentTiming.length, 1);
    assert.equal(currentTiming[0]?.fact_id, factC!.fact_id);
    const staleOriginal = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: stopSession.session_id,
        review_id: built.review.review_id,
        review_revision: built.review.review_revision,
      },
      loadSession: () => writtenC.session,
    });
    const staleAfterCFromB = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: stopSession.session_id,
        review_id: writtenB.review!.review_id,
        review_revision: writtenB.review!.review_revision,
      },
      loadSession: () => writtenC.session,
    });
    assert.equal(staleOriginal.ok, false);
    assert.equal(staleAfterCFromB.ok, false);
    const ordinaryAfterC = answerEventFromModelDraft({
      session: writtenC.session,
      statement: "Correction: the deadline is now March 31, 2027.",
      source_turn_id: "turn_r3c_deadline_ordinary_after_c",
      draft: {
        classification: "correction",
        extracted_items: [
          {
            text: "March 31, 2027",
            semantic_kind: "reality_fact",
            role_hint: null,
            role_code_hint: openNeed.role_code,
            certainty: "explicit",
            source_quote: "March 31, 2027",
            constraint_category: null,
            rigidity: null,
          },
        ],
        unresolved_aspects: [],
        explanation: "ordinary path must not borrow dedicated authorization after a second correction",
        goal_change_target_quote: null,
      },
    });
    assert.equal(ordinaryAfterC.classification, "invalid_input");
    assert.equal(ordinaryAfterC.proposed_writes.length, 0);
    assertNoSideEffects(writtenC.session, "deadline_second");
  });

  await check("c_mixed_pending_bind_writes_second_fragment_only", async () => {
    const collected = await collectAuthorizedOptionThenStop("sess_r3c_c_mixed_fragment");
    const snapshot = cloneJson(collected.session);
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: snapshot.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = controller.buildFinalReview(snapshot);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const source = authorizedOptionStopSource(
      snapshot,
      built.review,
      collected.optionFactId,
      collected.optionTurnId,
    );
    const quoteA = "Staying in Chicago is still an available option.";
    const quoteB = "A temporary assignment in Austin might also be possible, but I am not sure.";
    const statement = `${quoteA} ${quoteB}`;
    assert.equal(statement.length, 124);
    const offsetsA = fixture.quoteOffsetsAgainstTrimmed(statement, quoteA);
    const offsetsB = fixture.quoteOffsetsAgainstTrimmed(statement, quoteB);
    assert.equal(offsetsB.source_start, 49);
    assert.equal(offsetsB.source_end, 124);
    const began = controller.beginFinalReviewUpdate(snapshot);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(snapshot, {
      statement,
      sourceTurnId: "turn_r3c_c_mixed_fragment",
    });
    const pendingUpdate = await controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_c_mixed_fragment",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: quoteA,
              role_code_hint: source.role_code,
              certainty: "explicit",
              text: quoteA,
              ...offsetsA,
            },
            {
              kind: "reality_fact",
              source_quote: quoteB,
              role_code_hint: source.role_code,
              certainty: "unclear",
              text: quoteB,
              ...offsetsB,
            },
          ],
        }),
    });
    assert.equal(pendingUpdate.ok, true, pendingUpdate.ok ? "" : pendingUpdate.reason);
    if (!pendingUpdate.ok) throw new Error(pendingUpdate.reason);
    const pending = pendingUpdate.session.pending_answer_resolution!;
    const item = pending.unresolved_items[0]!;
    const plan = pending.clarification_plan;
    if (!plan) throw new Error("c_mixed_fragment_plan_missing");
    const originalAsrBefore = cloneJson(
      (pendingUpdate.session.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === "turn_r3c_c_mixed_fragment",
      ),
    );
    assert.equal(originalAsrBefore?.raw_user_statement, statement);
    assert.equal(originalAsrBefore?.raw_user_statement.length, 124);
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: pendingUpdate.session,
      plan,
      turnId: "turn_r3c_c_mixed_fragment_send",
      assistantTurnId: "asst_r3c_c_mixed_fragment_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    assert.equal(attached.attached, true);
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const clarifyStatement = "Yes, that temporary Austin assignment is definitely available.";
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_c_mixed_fragment",
      session: finalized,
      statement: clarifyStatement,
      sourceTurnId: "turn_r3c_c_mixed_fragment_clarify",
      locale: "en",
      persist: store.persist,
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
            evidence_summary: "user confirmed the mixed pending Austin fragment as definite",
          },
        }),
    });
    assert.equal(bound.constructor_error, null, String(bound.constructor_error));
    assert.ok(bound.session);
    const after = bound.session!;
    assert.equal(isActivePendingAnswerResolution(after.pending_answer_resolution), false);
    const facts = (after.decision_context?.reality_facts ?? []).filter(
      (row) => row.source_turn_id === "turn_r3c_c_mixed_fragment",
    );
    const fact0 = facts.find((row) => row.fact_id.endsWith("_0") && !row.fact_id.includes("_p"));
    const factP1 = facts.find((row) => row.fact_id.endsWith("_0_p1"));
    assert.ok(fact0, "c_mixed_original_fact_missing");
    assert.ok(factP1, "c_mixed_incremental_fact_missing");
    assert.equal(fact0?.statement, quoteA);
    assert.equal(factP1?.statement, quoteB);
    assert.equal(
      facts.some((row) => row.statement === statement),
      false,
    );
    const bindEvent = bound.answer_event as {
      raw_text?: string;
      proposed_writes?: Array<{
        statement?: string;
        provenance?: Array<{
          source_quote?: string | null;
          located_start?: number | null;
          located_end?: number | null;
          extracted_index?: number | null;
        }>;
      }>;
    } | null;
    assert.equal(bindEvent?.raw_text, statement);
    assert.equal(bindEvent?.proposed_writes?.[0]?.statement, quoteB);
    assert.equal(bindEvent?.proposed_writes?.[0]?.provenance?.[0]?.located_start, 49);
    assert.equal(bindEvent?.proposed_writes?.[0]?.provenance?.[0]?.located_end, 124);
    assert.equal(bindEvent?.proposed_writes?.[0]?.provenance?.[0]?.source_quote, quoteB);
    assert.equal(item.item_id, "turn_r3c_c_mixed_fragment#1");
    assert.equal(bindEvent?.proposed_writes?.[0]?.provenance?.[0]?.extracted_index, 1);
    const originalAsr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_c_mixed_fragment",
    );
    assert.equal(originalAsr?.raw_user_statement, statement);
    assert.equal(originalAsr?.raw_user_statement.length, 124);
    assert.deepEqual(originalAsr?.interpretation ?? null, originalAsrBefore?.interpretation ?? null);
    const clarificationAsr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_c_mixed_fragment_clarify",
    );
    assert.equal(clarificationAsr?.turn_kind, "pending_clarification");
    assert.equal(clarificationAsr?.raw_user_statement, clarifyStatement);
    assert.equal(clarificationAsr?.sent_question_id, plan.plan_id);
    const replay = await fixture.captureLightSpecialOrdinary({
      label: "r3c_c_mixed_fragment_replay",
      session: after,
      statement: clarifyStatement,
      sourceTurnId: "turn_r3c_c_mixed_fragment_clarify_replay",
      locale: "en",
      persist: store.persist,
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
            evidence_summary: "replay must not bind a second time",
          },
        }),
    });
    const replayFacts = (replay.session?.decision_context?.reality_facts ?? []).filter(
      (row) => row.source_turn_id === "turn_r3c_c_mixed_fragment",
    );
    assert.equal(replayFacts.length, facts.length);
    const recovered = controller.buildFinalReview(after);
    assert.equal(recovered.ok, true, recovered.ok ? "" : recovered.reason);
    if (!recovered.ok) throw new Error(recovered.reason);
    assert.equal(recovered.review.confirmable, true);
    const oldClick = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: snapshot.session_id,
        review_id: built.review.review_id,
        review_revision: built.review.review_revision,
      },
      loadSession: () => after,
    });
    assert.equal(oldClick.ok, false);
    const firstNew = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: after.session_id,
        review_id: recovered.review.review_id,
        review_revision: recovered.review.review_revision,
      },
      loadSession: () => after,
    });
    assert.equal(firstNew.ok, true, firstNew.ok ? "" : firstNew.reason);
  });

  await check("c_pending_bind_location_tamper_writes_nothing_and_keeps_pending", async () => {
    const collected = await collectAuthorizedOptionThenStop("sess_r3c_c_loc_tamper");
    const snapshot = cloneJson(collected.session);
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: snapshot.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = controller.buildFinalReview(snapshot);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const source = authorizedOptionStopSource(
      snapshot,
      built.review,
      collected.optionFactId,
      collected.optionTurnId,
    );
    const quoteA = "Staying in Chicago is still an available option.";
    const quoteB = "A temporary assignment in Austin might also be possible, but I am not sure.";
    const statement = `${quoteA} ${quoteB}`;
    const offsetsA = fixture.quoteOffsetsAgainstTrimmed(statement, quoteA);
    const offsetsB = fixture.quoteOffsetsAgainstTrimmed(statement, quoteB);
    const began = controller.beginFinalReviewUpdate(snapshot);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(snapshot, {
      statement,
      sourceTurnId: "turn_r3c_c_loc_tamper",
    });
    const pendingUpdate = await controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_c_loc_tamper",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: quoteA,
              role_code_hint: source.role_code,
              certainty: "explicit",
              text: quoteA,
              ...offsetsA,
            },
            {
              kind: "reality_fact",
              source_quote: quoteB,
              role_code_hint: source.role_code,
              certainty: "unclear",
              text: quoteB,
              ...offsetsB,
            },
          ],
        }),
    });
    assert.equal(pendingUpdate.ok, true, pendingUpdate.ok ? "" : pendingUpdate.reason);
    if (!pendingUpdate.ok) throw new Error(pendingUpdate.reason);
    const pending = pendingUpdate.session.pending_answer_resolution!;
    const plan = pending.clarification_plan;
    if (!plan) throw new Error("c_loc_tamper_plan_missing");
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: pendingUpdate.session,
      plan,
      turnId: "turn_r3c_c_loc_tamper_send",
      assistantTurnId: "asst_r3c_c_loc_tamper_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    assert.equal(attached.attached, true);
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const tampered = cloneJson(finalized);
    const tamperedItem = tampered.pending_answer_resolution!.unresolved_items[0]!;
    tamperedItem.located_start = (tamperedItem.located_start ?? 0) + 1;
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_c_loc_tamper",
      session: tampered,
      statement: "Yes, that temporary Austin assignment is definitely available.",
      sourceTurnId: "turn_r3c_c_loc_tamper_clarify",
      locale: "en",
      persist: store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Yes, that temporary Austin assignment is definitely available.",
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          pending_answer_resolution: {
            item_id: tamperedItem.item_id,
            source_turn_id: tamperedItem.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "tampered location must not bind",
          },
        }),
    });
    const after = bound.session ?? tampered;
    assert.equal(isActivePendingAnswerResolution(after.pending_answer_resolution), true);
    const facts = (after.decision_context?.reality_facts ?? []).filter(
      (row) => row.source_turn_id === "turn_r3c_c_loc_tamper",
    );
    assert.equal(facts.some((row) => row.statement === quoteB), false);
    assert.equal(facts.some((row) => row.statement === statement), false);
    assert.equal(facts.every((row) => row.statement === quoteA), true);
  });

  await check("c_pending_bind_role_overreach_writes_nothing_and_keeps_pending", async () => {
    const collected = await collectAuthorizedOptionThenStop("sess_r3c_c_role_overreach");
    const snapshot = cloneJson(collected.session);
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: snapshot.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = controller.buildFinalReview(snapshot);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const source = authorizedOptionStopSource(
      snapshot,
      built.review,
      collected.optionFactId,
      collected.optionTurnId,
    );
    const unclearStatement =
      "A temporary assignment in Austin might also be possible, but I am not sure.";
    const began = controller.beginFinalReviewUpdate(snapshot);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(snapshot, {
      statement: unclearStatement,
      sourceTurnId: "turn_r3c_c_role_overreach",
    });
    const pendingUpdate = await controller.completeFinalReviewUpdate({
      session: inbound,
      statement: unclearStatement,
      source_turn_id: "turn_r3c_c_role_overreach",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: unclearStatement,
          locale: "en",
          classification: "vague_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: unclearStatement,
              role_code_hint: source.role_code,
              certainty: "unclear",
              text: unclearStatement,
              ...fixture.quoteOffsetsAgainstTrimmed(unclearStatement, unclearStatement),
            },
          ],
        }),
    });
    assert.equal(pendingUpdate.ok, true, pendingUpdate.ok ? "" : pendingUpdate.reason);
    if (!pendingUpdate.ok) throw new Error(pendingUpdate.reason);
    const pending = pendingUpdate.session.pending_answer_resolution!;
    const item = pending.unresolved_items[0]!;
    const plan = pending.clarification_plan;
    if (!plan) throw new Error("c_role_overreach_plan_missing");
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: pendingUpdate.session,
      plan,
      turnId: "turn_r3c_c_role_overreach_send",
      assistantTurnId: "asst_r3c_c_role_overreach_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    assert.equal(attached.attached, true);
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_c_role_overreach",
      session: finalized,
      statement: "Yes, that temporary Austin assignment is definitely available.",
      sourceTurnId: "turn_r3c_c_role_overreach_clarify",
      locale: "en",
      persist: store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Yes, that temporary Austin assignment is definitely available.",
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          pending_answer_resolution: {
            item_id: item.item_id,
            source_turn_id: item.source_turn_id,
            resolution: "select_role",
            role_code: fixture.DI21_CONSTRAINT_ROLE,
            evidence_summary: "unauthorized role must not bind",
          },
        }),
    });
    const after = bound.session ?? finalized;
    assert.equal(isActivePendingAnswerResolution(after.pending_answer_resolution), true);
    assert.equal(
      (after.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === "turn_r3c_c_role_overreach",
      ),
      false,
    );
  });

  await check("c_pending_bind_unsent_clarification_writes_nothing_and_keeps_pending", async () => {
    const collected = await collectAuthorizedOptionThenStop("sess_r3c_c_unsent");
    const snapshot = cloneJson(collected.session);
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: snapshot.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = controller.buildFinalReview(snapshot);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const source = authorizedOptionStopSource(
      snapshot,
      built.review,
      collected.optionFactId,
      collected.optionTurnId,
    );
    const quoteA = "Staying in Chicago is still an available option.";
    const quoteB = "A temporary assignment in Austin might also be possible, but I am not sure.";
    const statement = `${quoteA} ${quoteB}`;
    const offsetsA = fixture.quoteOffsetsAgainstTrimmed(statement, quoteA);
    const offsetsB = fixture.quoteOffsetsAgainstTrimmed(statement, quoteB);
    const began = controller.beginFinalReviewUpdate(snapshot);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(snapshot, {
      statement,
      sourceTurnId: "turn_r3c_c_unsent",
    });
    const pendingUpdate = await controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_c_unsent",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: quoteA,
              role_code_hint: source.role_code,
              certainty: "explicit",
              text: quoteA,
              ...offsetsA,
            },
            {
              kind: "reality_fact",
              source_quote: quoteB,
              role_code_hint: source.role_code,
              certainty: "unclear",
              text: quoteB,
              ...offsetsB,
            },
          ],
        }),
    });
    assert.equal(pendingUpdate.ok, true, pendingUpdate.ok ? "" : pendingUpdate.reason);
    if (!pendingUpdate.ok) throw new Error(pendingUpdate.reason);
    const item = pendingUpdate.session.pending_answer_resolution!.unresolved_items[0]!;
    assert.equal(pendingUpdate.session.decision_understanding?.last_sent_question ?? null, null);
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_c_unsent",
      session: pendingUpdate.session,
      statement: "Yes, that temporary Austin assignment is definitely available.",
      sourceTurnId: "turn_r3c_c_unsent_clarify",
      locale: "en",
      persist: store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Yes, that temporary Austin assignment is definitely available.",
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          pending_answer_resolution: {
            item_id: item.item_id,
            source_turn_id: item.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "unsent clarification must not bind",
          },
        }),
    });
    const after = bound.session ?? pendingUpdate.session;
    assert.equal(isActivePendingAnswerResolution(after.pending_answer_resolution), true);
    const facts = (after.decision_context?.reality_facts ?? []).filter(
      (row) => row.source_turn_id === "turn_r3c_c_unsent",
    );
    assert.equal(facts.some((row) => row.statement === quoteB), false);
    assert.equal(facts.some((row) => row.statement === statement), false);
  });

  await check("ordinary_b2_pending_bind_keeps_full_raw_statement", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3c_ordinary_full_raw",
      locale: "en",
      originalQuestion: fixture.MARCUS_PUBLIC_FIRST,
      lastQuestion: "What options are currently on the table?",
    });
    const last = start.decision_understanding?.last_sent_question;
    assert.ok(last);
    const role = last!.fact_role_codes?.[0];
    assert.ok(role);
    const quote = "Chicago remains an available option";
    const statement = `I am not sure whether ${quote} right now.`;
    const offsets = fixture.quoteOffsetsAgainstTrimmed(statement, quote);
    const vague = await fixture.captureLightSpecialOrdinary({
      label: "r3c_ordinary_full_raw_vague",
      session: start,
      statement,
      sourceTurnId: "turn_r3c_ordinary_full_raw",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement,
          locale: "en",
          classification: "vague_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: quote,
              role_code_hint: role,
              certainty: "unclear",
              text: quote,
              ...offsets,
            },
          ],
        }),
    });
    const pendingSession = requireSession(vague, "ordinary_full_raw_vague");
    assert.equal(isActivePendingAnswerResolution(pendingSession.pending_answer_resolution), true);
    const pending = pendingSession.pending_answer_resolution!;
    const item = pending.unresolved_items[0]!;
    const plan = pending.clarification_plan;
    if (!plan) throw new Error("ordinary_full_raw_plan_missing");
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: pendingSession,
      plan,
      turnId: "turn_r3c_ordinary_full_raw_send",
      assistantTurnId: "asst_r3c_ordinary_full_raw_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    assert.equal(attached.attached, true);
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_ordinary_full_raw_bind",
      session: finalized,
      statement: "Yes, Chicago remains available.",
      sourceTurnId: "turn_r3c_ordinary_full_raw_clarify",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Yes, Chicago remains available.",
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          pending_answer_resolution: {
            item_id: item.item_id,
            source_turn_id: item.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "ordinary pending bind keeps the full original answer",
          },
        }),
    });
    const after = requireSession(bound, "ordinary_full_raw_bind");
    assert.equal(isActivePendingAnswerResolution(after.pending_answer_resolution), false);
    const fact = (after.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_ordinary_full_raw",
    );
    assert.ok(fact, "ordinary_full_raw_fact_missing");
    assert.equal(fact?.statement, statement);
    assert.notEqual(fact?.statement, quote);
    const asr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_ordinary_full_raw",
    );
    assert.equal(asr?.turn_kind, "ordinary_answer");
    assert.equal(asr?.raw_user_statement, statement);
  });

  await check("c_pending_bind_legal_estimate_is_not_promoted_to_user_asserted", async () => {
    const collected = await collectAuthorizedOptionThenStop("sess_r3c_c_estimate_bind");
    const snapshot = cloneJson(collected.session);
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: snapshot.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = controller.buildFinalReview(snapshot);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const source = authorizedOptionStopSource(
      snapshot,
      built.review,
      collected.optionFactId,
      collected.optionTurnId,
    );
    const unclearStatement =
      "A temporary assignment in Austin might also be possible, but I am not sure.";
    const began = controller.beginFinalReviewUpdate(snapshot);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(snapshot, {
      statement: unclearStatement,
      sourceTurnId: "turn_r3c_c_estimate_bind",
    });
    const pendingUpdate = await controller.completeFinalReviewUpdate({
      session: inbound,
      statement: unclearStatement,
      source_turn_id: "turn_r3c_c_estimate_bind",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: unclearStatement,
          locale: "en",
          classification: "vague_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: unclearStatement,
              role_code_hint: source.role_code,
              certainty: "unclear",
              text: unclearStatement,
              ...fixture.quoteOffsetsAgainstTrimmed(unclearStatement, unclearStatement),
            },
          ],
        }),
    });
    assert.equal(pendingUpdate.ok, true, pendingUpdate.ok ? "" : pendingUpdate.reason);
    if (!pendingUpdate.ok) throw new Error(pendingUpdate.reason);
    const pending = pendingUpdate.session.pending_answer_resolution!;
    const item = pending.unresolved_items[0]!;
    const plan = pending.clarification_plan;
    if (!plan) throw new Error("c_estimate_bind_plan_missing");
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: pendingUpdate.session,
      plan,
      turnId: "turn_r3c_c_estimate_bind_send",
      assistantTurnId: "asst_r3c_c_estimate_bind_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    assert.equal(attached.attached, true);
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_c_estimate_bind",
      session: finalized,
      statement: "I can only estimate that the Austin assignment is possible.",
      sourceTurnId: "turn_r3c_c_estimate_bind_clarify",
      locale: "en",
      persist: store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "I can only estimate that the Austin assignment is possible.",
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_uncertain",
          pending_answer_resolution: {
            item_id: item.item_id,
            source_turn_id: item.source_turn_id,
            resolution: "estimated",
            role_code: null,
            evidence_summary: "user kept the pending Austin assignment as an estimate",
          },
        }),
    });
    const after = requireSession(bound, "c_estimate_bind");
    assert.equal(isActivePendingAnswerResolution(after.pending_answer_resolution), false);
    const fact = (after.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_c_estimate_bind",
    );
    assert.ok(fact, "c_estimate_bind_fact_missing");
    assert.equal(fact?.statement, unclearStatement);
    assert.equal(fact?.verification_level, "user_estimate");
    assert.notEqual(fact?.verification_level, "user_asserted");
  });

  function messageKept(
    session: POJUSessionState,
    sourceTurnId: string,
    statement: string,
  ): boolean {
    return (session.messages ?? []).some(
      (row) =>
        row.role === "user" &&
        row.client_id === sourceTurnId &&
        row.content === statement,
    );
  }

  function knownFactsFromTurn(session: POJUSessionState, sourceTurnId: string) {
    return (session.decision_context?.reality_facts ?? []).filter(
      (row) =>
        row.source_turn_id === sourceTurnId &&
        row.status !== "unknown" &&
        row.status !== "declined" &&
        (row.verification_level === "user_asserted" ||
          row.verification_level === "user_estimate"),
    );
  }

  async function optionStopController(sessionId: string) {
    const collected = await collectAuthorizedOptionThenStop(sessionId);
    const snapshot = cloneJson(collected.session);
    const store = fixture.createIsolatedMemoryPersist();
    const controller = reviewMod.createLightInterviewFinalReviewController({
      session_id: snapshot.session_id,
      persist: store.persist,
      nowIso: () => fixture.DI21_SYNTH_NOW,
    });
    const built = controller.buildFinalReview(snapshot);
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error(built.reason);
    const source = authorizedOptionStopSource(
      snapshot,
      built.review,
      collected.optionFactId,
      collected.optionTurnId,
    );
    return { collected, snapshot, store, controller, built, source };
  }

  async function createVagueCPending(input: {
    sessionId: string;
    sourceTurnId: string;
    statement: string;
  }) {
    const group = await optionStopController(input.sessionId);
    const began = group.controller.beginFinalReviewUpdate(group.snapshot);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(group.snapshot, {
      statement: input.statement,
      sourceTurnId: input.sourceTurnId,
    });
    const pendingUpdate = await group.controller.completeFinalReviewUpdate({
      session: inbound,
      statement: input.statement,
      source_turn_id: input.sourceTurnId,
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: input.statement,
          locale: "en",
          classification: "vague_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: input.statement,
              role_code_hint: group.source.role_code,
              certainty: "unclear",
              text: input.statement,
              ...fixture.quoteOffsetsAgainstTrimmed(input.statement, input.statement),
            },
          ],
        }),
    });
    assert.equal(pendingUpdate.ok, true, pendingUpdate.ok ? "" : pendingUpdate.reason);
    if (!pendingUpdate.ok) throw new Error(pendingUpdate.reason);
    assert.equal(pendingUpdate.status, "needs_clarification");
    const pending = pendingUpdate.session.pending_answer_resolution;
    if (!pending || !isActivePendingAnswerResolution(pending)) {
      throw new Error(
        `c_pending_missing:${JSON.stringify({
          session_id: input.sessionId,
          source_turn_id: input.sourceTurnId,
          pending: pending ?? null,
        })}`,
      );
    }
    const item = pending.unresolved_items[0];
    const plan = pending.clarification_plan;
    if (!item || !plan) {
      throw new Error(
        `c_pending_identity_incomplete:${JSON.stringify({
          item_id: item?.item_id ?? null,
          source_turn_id: item?.source_turn_id ?? null,
          plan_id: plan?.plan_id ?? pending.clarification_plan_id ?? null,
        })}`,
      );
    }
    const dedicatedAsr = (pendingUpdate.session.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === input.sourceTurnId,
    );
    assert.equal(dedicatedAsr?.turn_kind, "final_review_update");
    assert.equal(dedicatedAsr?.raw_user_statement, input.statement);
    assert.ok(dedicatedAsr?.final_review_update);
    return { ...group, pendingUpdate, pending, item, plan, dedicatedAsr, inbound };
  }

  await check("overlong_supplement_legal_reexpression_recovers_same_controller", async () => {
    const ready = await readyStopController("sess_r3c_overlong_reexpress");
    const originalReview = ready.built.review;
    const long = fixture.padToUtf16(501, "overlong-final-review-");
    assert.equal(long.length, 501);
    const began = ready.controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement: long,
      sourceTurnId: "turn_r3c_overlong_reexpress_long",
    });
    const overlong = await ready.controller.completeFinalReviewUpdate({
      session: inbound,
      statement: long,
      source_turn_id: "turn_r3c_overlong_reexpress_long",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: long,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "overlong-final-review-",
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: "overlong-final-review-",
            },
          ],
        }),
    });
    assert.equal(overlong.ok, true, overlong.ok ? "" : overlong.reason);
    if (!overlong.ok) throw new Error(overlong.reason);
    assert.equal(overlong.status, "needs_clarification");
    assert.equal(overlong.reason, "source_statement_exceeds_fact_limit");
    assert.equal(messageKept(overlong.session, "turn_r3c_overlong_reexpress_long", long), true);
    assert.equal(
      (overlong.session.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === "turn_r3c_overlong_reexpress_long",
      ),
      false,
    );
    const blockedRebuild = ready.controller.buildFinalReview(overlong.session);
    assert.equal(blockedRebuild.ok, false);
    const reexpressBegin = ready.controller.beginFinalReviewUpdate(overlong.session);
    if (!reexpressBegin.ok) {
      throw new Error(
        `reexpression_entry_rejected:${JSON.stringify({
          reason: reexpressBegin.reason,
          original_source_turn_id: "turn_r3c_overlong_reexpress_long",
          original_statement_length: long.length,
          pending_answer: isActivePendingAnswerResolution(
            overlong.session.pending_answer_resolution,
          ),
          pending_control: isActivePendingIntakeControl(
            overlong.session.pending_intake_control,
          ),
          last_sent: overlong.session.decision_understanding?.last_sent_question ?? null,
        })}`,
      );
    }
    const shortStatement =
      "I also need to keep the Chicago team informed before relocating.";
    const reexpressInbound = fixture.appendUserAuthoredMessage(overlong.session, {
      statement: shortStatement,
      sourceTurnId: "turn_r3c_overlong_reexpress_short",
    });
    const recoveredUpdate = await ready.controller.completeFinalReviewUpdate({
      session: reexpressInbound,
      statement: shortStatement,
      source_turn_id: "turn_r3c_overlong_reexpress_short",
      locale: "en",
      operation_id: reexpressBegin.operation_id,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: shortStatement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: shortStatement,
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: shortStatement,
            },
          ],
        }),
    });
    assert.equal(
      recoveredUpdate.ok,
      true,
      recoveredUpdate.ok ? "" : recoveredUpdate.reason,
    );
    if (!recoveredUpdate.ok) throw new Error(recoveredUpdate.reason);
    assert.equal(recoveredUpdate.status, "review_ready");
    assert.ok(recoveredUpdate.review);
    assert.equal(recoveredUpdate.review?.confirmable, true);
    assert.notEqual(recoveredUpdate.review?.review_id, originalReview.review_id);
    assert.equal(
      messageKept(recoveredUpdate.session, "turn_r3c_overlong_reexpress_long", long),
      true,
    );
    const written = (recoveredUpdate.session.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_overlong_reexpress_short",
    );
    assert.ok(written, "overlong_reexpression_fact_missing");
    assert.equal(written?.statement, shortStatement);
    const oldClick = await ready.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: recoveredUpdate.session.session_id,
        review_id: originalReview.review_id,
        review_revision: originalReview.review_revision,
      },
      loadSession: () => recoveredUpdate.session,
    });
    assert.equal(oldClick.ok, false);
    assertNoSideEffects(recoveredUpdate.session, "overlong_reexpress");
  });

  await check("mixed_source_supplement_separate_legal_reexpressions_recover", async () => {
    const ready = await readyStopController("sess_r3c_mixed_reexpress");
    const originalReview = ready.built.review;
    type LegalReexpressionSource = {
      kind: "open_need" | "historical_asr";
      need_id: string | null;
      source_turn_id: string | null;
      role_code: string;
      dir_id: string;
      fact_role: string;
      statement: string;
      change_kind: "reality_fact" | "constraint";
    };
    const statementForRole = (factRole: string): string => {
      if (factRole === "goal_priority") {
        return "Career development is my first priority for this decision.";
      }
      if (factRole === "timing_window") {
        return "I must accept the offer by March 15, 2027.";
      }
      if (factRole === "hard_constraint") {
        return "I cannot relocate unless the offer includes a written housing plan.";
      }
      return `I supplement the currently authorized ${factRole} detail for this decision.`;
    };
    const needIsOpenOnSession = (needId: string, session: POJUSessionState): boolean => {
      const need = reportInformationNeedById(needId);
      if (!need) return false;
      if (need.source_kind !== "decision_context") return false;
      if (need.ask_policy !== "ask_if_material") return false;
      const dc = session.decision_context;
      if (!dc) return false;
      if (need.dir_ids.length === 0) return true;
      return need.dir_ids.some((dirId) => {
        const dir = dc.dirs.find((row) => row.dir_id === dirId);
        if (!dir) return true;
        if (dir.id_lifecycle === "deprecated") return false;
        return dir.current_state !== "known" && dir.current_state !== "n_a";
      });
    };
    const uniqueSourceKeys = (
      session: POJUSessionState,
      review: { evidence_refs: Array<{ kind: string; id: string; current: boolean }> },
      roleCode: string,
    ) => {
      const refs = reviewMod
        .buildFinalReviewEditReferences({
          session,
          review: review as never,
        })
        .filter((row) => row.kind !== "correction_target" && row.role_code === roleCode);
      const keys = [
        ...new Set(
          refs.map((row) =>
            row.kind === "open_need" ? `need:${row.need_id ?? ""}` : `asr:${row.source_turn_id ?? ""}`,
          ),
        ),
      ];
      return { refs, keys };
    };
    const uniqueOpenNeedSource = (
      session: POJUSessionState,
      review: { evidence_refs: Array<{ kind: string; id: string; current: boolean }> },
      factRole: string,
      dirId: string,
    ): LegalReexpressionSource | null => {
      const needId = `need:dc:${dirId}`;
      const ssot = reportInformationNeedById(needId);
      if (!ssot) return null;
      if (!ssot.fact_role_refs.some((row) => row.dir_id === dirId && row.fact_role === factRole)) {
        return null;
      }
      const eligible = evaluatePrimaryNeedStructuralEligibility({
        need_id: needId,
        blueprint: session.decision_blueprint,
        dc: session.decision_context,
      });
      if (!eligible.eligible) return null;
      if (!needIsOpenOnSession(needId, session)) return null;
      const scanned = scanEligibleOpenNeeds(session).hits.find(
        (row) => row.need_id === needId && row.dir_id === dirId && row.fact_role === factRole,
      );
      if (!scanned) return null;
      const roleCode = `v1/dir/${dirId}/role/${factRole}`;
      const unique = uniqueSourceKeys(session, review, roleCode);
      if (unique.keys.length !== 1 || unique.keys[0] !== `need:${needId}`) return null;
      if (
        unique.refs.length === 0 ||
        unique.refs.some((row) => row.kind !== "open_need" || row.need_id !== needId)
      ) {
        return null;
      }
      return {
        kind: "open_need",
        need_id: needId,
        source_turn_id: null,
        role_code: roleCode,
        dir_id: dirId,
        fact_role: factRole,
        statement: statementForRole(factRole),
        change_kind: factRole === "hard_constraint" ? "constraint" : "reality_fact",
      };
    };
    const uniqueHistoricalHardConstraint = (
      session: POJUSessionState,
      review: { evidence_refs: Array<{ kind: string; id: string; current: boolean }> },
    ): LegalReexpressionSource | null => {
      const roleCode = "v1/dir/DIR-OPT-CONSTRAINTS/role/hard_constraint";
      const unique = uniqueSourceKeys(session, review, roleCode);
      if (unique.keys.length !== 1 || !unique.keys[0]?.startsWith("asr:")) return null;
      const sourceTurnId = unique.keys[0].slice(4);
      if (
        unique.refs.some(
          (row) =>
            row.kind !== "historical_role" ||
            row.source_turn_id !== sourceTurnId ||
            row.dir_id !== "DIR-OPT-CONSTRAINTS" ||
            row.fact_role !== "hard_constraint",
        )
      ) {
        return null;
      }
      if (correctableFactIds(session, "turn_probe_mixed_reexpress_constraint", "DIR-OPT-CONSTRAINTS", "hard_constraint").length !== 1) {
        return null;
      }
      const record = (session.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === sourceTurnId,
      );
      if (!record || !record.authorized_role_codes.includes(roleCode)) return null;
      return {
        kind: "historical_asr",
        need_id: null,
        source_turn_id: sourceTurnId,
        role_code: roleCode,
        dir_id: "DIR-OPT-CONSTRAINTS",
        fact_role: "hard_constraint",
        statement: statementForRole("hard_constraint"),
        change_kind: "constraint",
      };
    };
    const listUniqueOpenNeedSources = (
      session: POJUSessionState,
      review: { evidence_refs: Array<{ kind: string; id: string; current: boolean }> },
    ): LegalReexpressionSource[] => {
      const found: LegalReexpressionSource[] = [];
      const seenNeeds = new Set<string>();
      for (const hit of scanEligibleOpenNeeds(session).hits) {
        if (seenNeeds.has(hit.need_id)) continue;
        const source = uniqueOpenNeedSource(session, review, hit.fact_role, hit.dir_id);
        if (!source) continue;
        seenNeeds.add(hit.need_id);
        found.push(source);
      }
      return found;
    };
    const assertUniqueCurrentSource = (
      session: POJUSessionState,
      review: { evidence_refs: Array<{ kind: string; id: string; current: boolean }> },
      source: LegalReexpressionSource,
    ) => {
      if (source.kind === "open_need") {
        const current = uniqueOpenNeedSource(session, review, source.fact_role, source.dir_id);
        if (!current || current.need_id !== source.need_id || current.role_code !== source.role_code) {
          throw new Error(
            `mixed_reexpress_open_need_source_invalid:${JSON.stringify({
              expected: source,
              actual: current,
              unique: uniqueSourceKeys(session, review, source.role_code),
            })}`,
          );
        }
        return;
      }
      const current = uniqueHistoricalHardConstraint(session, review);
      if (
        !current ||
        current.source_turn_id !== source.source_turn_id ||
        current.role_code !== source.role_code
      ) {
        throw new Error(
          `mixed_reexpress_historical_constraint_source_invalid:${JSON.stringify({
            expected: source,
            actual: current,
            unique: uniqueSourceKeys(session, review, source.role_code),
          })}`,
        );
      }
    };
    const changeForSource = (source: LegalReexpressionSource, statement: string) =>
      source.change_kind === "constraint"
        ? {
            kind: "constraint" as const,
            source_quote: statement,
            role_code_hint: source.role_code,
            certainty: "explicit" as const,
            text: statement,
            constraint_category: "time",
            rigidity: "hard",
          }
        : {
            kind: "reality_fact" as const,
            source_quote: statement,
            role_code_hint: source.role_code,
            certainty: "explicit" as const,
            text: statement,
          };
    const assertWrittenIdentity = (
      session: POJUSessionState,
      source: LegalReexpressionSource,
      sourceTurnId: string,
      statement: string,
    ) => {
      const offsets = fixture.quoteOffsetsAgainstTrimmed(statement, statement);
      const writtenFact = (session.decision_context?.reality_facts ?? []).find(
        (row) => row.source_turn_id === sourceTurnId && row.statement === statement,
      );
      const writtenConstraint = (session.decision_context?.constraints ?? []).find(
        (row) => row.source_turn_id === sourceTurnId && row.statement === statement,
      );
      const written = source.change_kind === "constraint" ? writtenConstraint ?? writtenFact : writtenFact;
      assert.ok(written, `mixed_reexpress_write_missing:${sourceTurnId}`);
      assert.equal((written?.related_dir_ids ?? []).includes(source.dir_id), true);
      if (source.change_kind === "reality_fact") {
        assert.equal((writtenFact?.fact_roles ?? []).includes(source.fact_role), true);
      }
      const asr = (session.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === sourceTurnId,
      );
      assert.equal(asr?.turn_kind, "final_review_update");
      assert.equal(asr?.raw_user_statement, statement);
      assert.equal(asr?.final_review_update?.operation, "supplement");
      assert.equal((asr?.authorized_role_codes ?? []).includes(source.role_code), true);
      assert.equal((asr?.authorized_dir_ids ?? []).includes(source.dir_id), true);
      if (source.kind === "open_need") {
        assert.equal(asr?.final_review_update?.authorization_source.kind, "open_need");
        assert.equal(asr?.final_review_update?.target_need_id, source.need_id);
        assert.equal((asr?.authorized_need_ids ?? []).includes(source.need_id ?? ""), true);
      } else {
        assert.equal(asr?.final_review_update?.authorization_source.kind, "historical_asr");
        assert.equal(asr?.final_review_update?.authorization_source.source_turn_id, source.source_turn_id);
      }
      const locator = asr?.interpretation?.writes?.[0]?.locators?.[0];
      assert.equal(locator?.source_quote, statement);
      assert.equal(locator?.located_start, offsets.source_start);
      assert.equal(locator?.located_end, offsets.source_end);
      assert.equal(statement.slice(offsets.source_start, offsets.source_end), statement);
    };

    const stopOpenNeeds = listUniqueOpenNeedSources(ready.stopSession, originalReview);
    const preferredGoal = uniqueOpenNeedSource(
      ready.stopSession,
      originalReview,
      "goal_priority",
      "DIR-DEF-PRIORITIES",
    );
    const preferredTiming = uniqueOpenNeedSource(
      ready.stopSession,
      originalReview,
      "timing_window",
      "DIR-TIMING-WINDOW",
    );
    let firstSource = preferredGoal;
    let secondSource = preferredTiming;
    if (!firstSource || !secondSource || firstSource.need_id === secondSource.need_id) {
      if (stopOpenNeeds.length >= 2) {
        firstSource = stopOpenNeeds[0]!;
        secondSource = stopOpenNeeds.find((row) => row.need_id !== firstSource!.need_id) ?? null;
      } else {
        firstSource = uniqueHistoricalHardConstraint(ready.stopSession, originalReview);
        secondSource = stopOpenNeeds[0] ?? null;
      }
    }
    if (!firstSource || !secondSource || firstSource.role_code === secondSource.role_code) {
      throw new Error(
        `mixed_reexpress_no_legal_unique_combo:${JSON.stringify({
          preferred_goal: preferredGoal,
          preferred_timing: preferredTiming,
          unique_open_needs: stopOpenNeeds,
          unique_hard_constraint: uniqueHistoricalHardConstraint(
            ready.stopSession,
            originalReview,
          ),
        })}`,
      );
    }
    assertUniqueCurrentSource(ready.stopSession, originalReview, firstSource);
    assertUniqueCurrentSource(ready.stopSession, originalReview, secondSource);

    const mixedStatement = `${firstSource.statement} ${secondSource.statement}`;
    assert.equal(mixedStatement.includes(firstSource.statement), true);
    assert.equal(mixedStatement.includes(secondSource.statement), true);
    const factsBefore = cloneJson(ready.stopSession.decision_context?.reality_facts ?? []);
    const constraintsBefore = cloneJson(ready.stopSession.decision_context?.constraints ?? []);
    const began = ready.controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement: mixedStatement,
      sourceTurnId: "turn_r3c_mixed_reexpress_hold",
    });
    const mixed = await ready.controller.completeFinalReviewUpdate({
      session: inbound,
      statement: mixedStatement,
      source_turn_id: "turn_r3c_mixed_reexpress_hold",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: mixedStatement,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              ...changeForSource(firstSource, firstSource.statement),
              ...fixture.quoteOffsetsAgainstTrimmed(mixedStatement, firstSource.statement),
            },
            {
              ...changeForSource(secondSource, secondSource.statement),
              ...fixture.quoteOffsetsAgainstTrimmed(mixedStatement, secondSource.statement),
            },
          ],
        }),
    });
    assert.equal(mixed.ok, true, mixed.ok ? "" : mixed.reason);
    if (!mixed.ok) throw new Error(mixed.reason);
    assert.equal(mixed.status, "needs_clarification");
    assert.equal(mixed.reason, "supplement_mixed_authorization_sources");
    assert.equal(messageKept(mixed.session, "turn_r3c_mixed_reexpress_hold", mixedStatement), true);
    assert.deepEqual(mixed.session.decision_context?.reality_facts ?? [], factsBefore);
    assert.deepEqual(mixed.session.decision_context?.constraints ?? [], constraintsBefore);
    assert.equal(
      (mixed.session.intake_answer_sources ?? []).some(
        (row) => row.source_turn_id === "turn_r3c_mixed_reexpress_hold",
      ),
      false,
    );
    const mixedOldClick = await ready.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: mixed.session.session_id,
        review_id: originalReview.review_id,
        review_revision: originalReview.review_revision,
      },
      loadSession: () => mixed.session,
    });
    assert.equal(mixedOldClick.ok, false);

    const firstBegin = ready.controller.beginFinalReviewUpdate(mixed.session);
    if (!firstBegin.ok) {
      throw new Error(
        `mixed_source_reexpression_entry_rejected:${JSON.stringify({
          reason: firstBegin.reason,
          original_source_turn_id: "turn_r3c_mixed_reexpress_hold",
          first_source: firstSource,
          second_source: secondSource,
          pending_answer: isActivePendingAnswerResolution(
            mixed.session.pending_answer_resolution,
          ),
        })}`,
      );
    }
    assertUniqueCurrentSource(mixed.session, originalReview, firstSource);
    const firstInbound = fixture.appendUserAuthoredMessage(mixed.session, {
      statement: firstSource.statement,
      sourceTurnId: "turn_r3c_mixed_reexpress_a",
    });
    const firstUpdate = await ready.controller.completeFinalReviewUpdate({
      session: firstInbound,
      statement: firstSource.statement,
      source_turn_id: "turn_r3c_mixed_reexpress_a",
      locale: "en",
      operation_id: firstBegin.operation_id,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: firstSource.statement,
          locale: "en",
          classification: "supplement",
          changes: [changeForSource(firstSource, firstSource.statement)],
        }),
    });
    assert.equal(firstUpdate.ok, true, firstUpdate.ok ? "" : firstUpdate.reason);
    if (!firstUpdate.ok) throw new Error(firstUpdate.reason);
    assertWrittenIdentity(
      firstUpdate.session,
      firstSource,
      "turn_r3c_mixed_reexpress_a",
      firstSource.statement,
    );
    let working = firstUpdate.session;
    let workingReview = firstUpdate.review;
    if (firstUpdate.status !== "review_ready" || !workingReview) {
      const rebuilt = ready.controller.buildFinalReview(working);
      if (!rebuilt.ok) {
        throw new Error(
          `mixed_source_first_reexpression_not_review_ready:${JSON.stringify({
            status: firstUpdate.status,
            reason: firstUpdate.reason ?? rebuilt.reason,
          })}`,
        );
      }
      workingReview = rebuilt.review;
    }
    const firstOldClick = await ready.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: working.session_id,
        review_id: originalReview.review_id,
        review_revision: originalReview.review_revision,
      },
      loadSession: () => working,
    });
    assert.equal(firstOldClick.ok, false);

    let liveSecond = secondSource;
    const remainingOpen = listUniqueOpenNeedSources(working, workingReview).filter(
      (row) => row.role_code !== firstSource.role_code,
    );
    const secondStillLegal = (() => {
      try {
        assertUniqueCurrentSource(working, workingReview, secondSource);
        return true;
      } catch {
        return false;
      }
    })();
    if (!secondStillLegal) {
      liveSecond =
        remainingOpen[0] ??
        uniqueHistoricalHardConstraint(working, workingReview) ??
        secondSource;
      if (
        liveSecond.role_code === firstSource.role_code ||
        liveSecond.role_code === secondSource.role_code && !secondStillLegal
      ) {
        throw new Error(
          `mixed_reexpress_second_source_no_legal_alternative:${JSON.stringify({
            first_source: firstSource,
            original_second: secondSource,
            remaining_open: remainingOpen,
            unique_hard_constraint: uniqueHistoricalHardConstraint(working, workingReview),
          })}`,
        );
      }
    }
    assertUniqueCurrentSource(working, workingReview, liveSecond);

    const secondBegin = ready.controller.beginFinalReviewUpdate(working);
    assert.equal(secondBegin.ok, true, secondBegin.ok ? "" : secondBegin.reason);
    if (!secondBegin.ok) throw new Error(secondBegin.reason);
    const secondInbound = fixture.appendUserAuthoredMessage(working, {
      statement: liveSecond.statement,
      sourceTurnId: "turn_r3c_mixed_reexpress_b",
    });
    const secondUpdate = await ready.controller.completeFinalReviewUpdate({
      session: secondInbound,
      statement: liveSecond.statement,
      source_turn_id: "turn_r3c_mixed_reexpress_b",
      locale: "en",
      operation_id: secondBegin.operation_id,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: liveSecond.statement,
          locale: "en",
          classification: "supplement",
          changes: [changeForSource(liveSecond, liveSecond.statement)],
        }),
    });
    assert.equal(secondUpdate.ok, true, secondUpdate.ok ? "" : secondUpdate.reason);
    if (!secondUpdate.ok) throw new Error(secondUpdate.reason);
    assert.equal(secondUpdate.status, "review_ready");
    assert.ok(secondUpdate.review);
    assert.equal(secondUpdate.review?.confirmable, true);
    assertWrittenIdentity(
      secondUpdate.session,
      liveSecond,
      "turn_r3c_mixed_reexpress_b",
      liveSecond.statement,
    );
    assert.equal(
      messageKept(secondUpdate.session, "turn_r3c_mixed_reexpress_hold", mixedStatement),
      true,
    );
    const firstEvidence = secondUpdate.review?.evidence_refs.find(
      (row) =>
        row.current &&
        row.source_turn_id === "turn_r3c_mixed_reexpress_a" &&
        row.statement === firstSource.statement,
    );
    const secondEvidence = secondUpdate.review?.evidence_refs.find(
      (row) =>
        row.current &&
        row.source_turn_id === "turn_r3c_mixed_reexpress_b" &&
        row.statement === liveSecond.statement,
    );
    assert.ok(firstEvidence, "mixed_reexpress_first_evidence_missing");
    assert.ok(secondEvidence, "mixed_reexpress_second_evidence_missing");
    const oldOriginalClick = await ready.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: secondUpdate.session.session_id,
        review_id: originalReview.review_id,
        review_revision: originalReview.review_revision,
      },
      loadSession: () => secondUpdate.session,
    });
    assert.equal(oldOriginalClick.ok, false);
    if (workingReview) {
      const oldFirstReviewClick = await ready.controller.confirmCurrentFinalReview({
        event: {
          type: "confirm_and_generate_report",
          session_id: secondUpdate.session.session_id,
          review_id: workingReview.review_id,
          review_revision: workingReview.review_revision,
        },
        loadSession: () => secondUpdate.session,
      });
      assert.equal(oldFirstReviewClick.ok, false);
    }
    assertNoSideEffects(secondUpdate.session, "mixed_reexpress");
    const latestClick = await ready.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: secondUpdate.session.session_id,
        review_id: secondUpdate.review!.review_id,
        review_revision: secondUpdate.review!.review_revision,
      },
      loadSession: () => secondUpdate.session,
    });
    assert.equal(latestClick.ok, true);
    const latestAgain = await ready.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: secondUpdate.session.session_id,
        review_id: secondUpdate.review!.review_id,
        review_revision: secondUpdate.review!.review_revision,
      },
      loadSession: () => secondUpdate.session,
    });
    assert.equal(latestAgain.ok, false);
  });

  await check("genuine_pending_control_clarification_recovers_same_controller", async () => {
    const group = await optionStopController("sess_r3c_pending_control");
    const quoteA = "Staying in Chicago is still an available option.";
    const quoteB = "A temporary assignment in Austin might also be possible, but I am not sure.";
    const statement = `${quoteA} ${quoteB}`;
    const offsetsA = fixture.quoteOffsetsAgainstTrimmed(statement, quoteA);
    const began = group.controller.beginFinalReviewUpdate(group.snapshot);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(group.snapshot, {
      statement,
      sourceTurnId: "turn_r3c_pending_control",
    });
    const controlUpdate = await group.controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_pending_control",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: quoteA,
              role_code_hint: group.source.role_code,
              certainty: "explicit",
              text: quoteA,
              ...offsetsA,
            },
          ],
          unresolvedAspects: [
            "Whether a temporary assignment in Austin is actually available remains unclear.",
          ],
        }),
    });
    assert.equal(controlUpdate.ok, true, controlUpdate.ok ? "" : controlUpdate.reason);
    if (!controlUpdate.ok) throw new Error(controlUpdate.reason);
    const control = controlUpdate.session.pending_intake_control;
    const controlItem = control?.items.find(
      (row) => row.status === "pending" || row.status === "uncertain",
    );
    if (
      !controlUpdate.ok ||
      !isActivePendingIntakeControl(control) ||
      !controlItem ||
      isActivePendingAnswerResolution(controlUpdate.session.pending_answer_resolution)
    ) {
      throw new Error(
        `pending_control_unavailable:${JSON.stringify({
          status: controlUpdate.status,
          reason: controlUpdate.reason ?? null,
          pending_answer: isActivePendingAnswerResolution(
            controlUpdate.session.pending_answer_resolution,
          ),
          pending_control: isActivePendingIntakeControl(control),
          control_items: control?.items ?? [],
          control_plan: control?.clarification_plan ?? null,
          dedicated_asr: (controlUpdate.session.intake_answer_sources ?? []).find(
            (row) => row.source_turn_id === "turn_r3c_pending_control",
          ) ?? null,
          writes: (controlUpdate.session.decision_context?.reality_facts ?? [])
            .filter((row) => row.source_turn_id === "turn_r3c_pending_control")
            .map((row) => row.statement),
        })}`,
      );
    }
    const dedicatedAsr = (controlUpdate.session.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_pending_control",
    );
    assert.equal(dedicatedAsr?.turn_kind, "final_review_update");
    assert.equal(dedicatedAsr?.raw_user_statement, statement);
    const controlPlan = control!.clarification_plan;
    if (!controlPlan) {
      throw new Error(
        `pending_control_plan_missing:${JSON.stringify({
          item_id: controlItem.item_id,
          source_turn_id: controlItem.source_turn_id,
          authorized_role_codes: controlItem.authorized_role_codes,
          authorized_dir_ids: controlItem.authorized_dir_ids,
          last_sent: controlUpdate.session.decision_understanding?.last_sent_question ?? null,
        })}`,
      );
    }
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: controlUpdate.session,
      plan: controlPlan,
      turnId: "turn_r3c_pending_control_send",
      assistantTurnId: "asst_r3c_pending_control_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    if (!attached.attached) {
      throw new Error(
        `pending_control_send_blocked:${JSON.stringify({
          block_reason: attached.block_reason ?? null,
          plan_id: controlPlan.plan_id,
          plan_roles: controlPlan.fact_role_codes,
          plan_dirs: controlPlan.dir_ids,
          plan_ddrs: controlPlan.ddr_ids,
          item_id: controlItem.item_id,
          budget: controlUpdate.session.decision_understanding?.budget ?? null,
        })}`,
      );
    }
    const sentSession = attached.session;
    const lastSent = sentSession.decision_understanding?.last_sent_question;
    assert.equal(lastSent?.plan_id, controlPlan.plan_id);
    const finalized = finalizeClarificationClaimsForDurableCommit(
      sentSession,
      fixture.DI21_SYNTH_NOW,
    );
    const role = lastSent?.fact_role_codes?.[0] ?? controlItem.authorized_role_codes[0];
    if (!role) {
      throw new Error(
        `pending_control_role_missing:${JSON.stringify({
          last_sent: lastSent ?? null,
          item_roles: controlItem.authorized_role_codes,
        })}`,
      );
    }
    const clarifyStatement = "The temporary Austin assignment is definitely available.";
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_pending_control_clarify",
      session: finalized,
      statement: clarifyStatement,
      sourceTurnId: "turn_r3c_pending_control_clarify",
      locale: "en",
      persist: group.store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: clarifyStatement,
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          changes: [
            {
              kind: "reality_fact",
              source_quote: clarifyStatement,
              role_code_hint: role,
              certainty: "explicit",
              text: clarifyStatement,
            },
          ],
        }),
    });
    const after = bound.session;
    const remainingControl = after?.pending_intake_control?.items.filter(
      (row) => row.status === "pending" || row.status === "uncertain",
    ) ?? [];
    const resolvedItem = after?.pending_intake_control?.items.find(
      (row) => row.item_id === controlItem.item_id,
    );
    if (
      bound.constructor_error ||
      !after ||
      remainingControl.length > 0 ||
      isActivePendingIntakeControl(after.pending_intake_control) ||
      isActivePendingAnswerResolution(after.pending_answer_resolution) ||
      (resolvedItem?.status !== "clarified" &&
        resolvedItem?.status !== "closed_uncertain" &&
        resolvedItem?.status !== "declined")
    ) {
      throw new Error(
        `pending_control_b2_resolution_blocked:${JSON.stringify({
          constructor_error: bound.constructor_error,
          persist_error: bound.persist_error,
          flow: bound.flow,
          turn_result: bound.turn_result,
          remaining_control: remainingControl,
          resolved_status: resolvedItem?.status ?? null,
          pending_answer: isActivePendingAnswerResolution(
            after?.pending_answer_resolution,
          ),
          pending_control: isActivePendingIntakeControl(after?.pending_intake_control),
          last_sent: after?.decision_understanding?.last_sent_question ?? null,
          writes_after: (after?.decision_context?.reality_facts ?? [])
            .filter(
              (row) =>
                row.source_turn_id === "turn_r3c_pending_control" ||
                row.source_turn_id === "turn_r3c_pending_control_clarify",
            )
            .map((row) => ({
              source_turn_id: row.source_turn_id,
              statement: row.statement,
              status: row.status,
            })),
        })}`,
      );
    }
    const followUpAsr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_pending_control_clarify",
    );
    assert.ok(followUpAsr, "pending_control_follow_up_asr_missing");
    assert.equal(followUpAsr?.raw_user_statement, clarifyStatement);
    assert.equal(
      followUpAsr?.turn_kind === "intake_control_follow_up" ||
        followUpAsr?.sent_question_id === controlPlan.plan_id,
      true,
    );
    const originalAsr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_pending_control",
    );
    assert.equal(originalAsr?.turn_kind, "final_review_update");
    assert.equal(originalAsr?.raw_user_statement, statement);
    if (!sessionReadyForFinalConfirm(after) || after.decision_understanding?.last_sent_question) {
      throw new Error(
        `pending_control_not_at_legal_stop:${JSON.stringify({
          ready: sessionReadyForFinalConfirm(after),
          last_sent: after.decision_understanding?.last_sent_question ?? null,
          verdict: after.decision_understanding?.readiness.verdict ?? null,
          next_plan: after.decision_understanding?.next_question_plan ?? null,
        })}`,
      );
    }
    const recovered = group.controller.buildFinalReview(after);
    if (!recovered.ok) {
      throw new Error(
        `pending_control_recovery_blocked:${recovered.reason}:${JSON.stringify({
          pending_answer: isActivePendingAnswerResolution(after.pending_answer_resolution),
          pending_control: isActivePendingIntakeControl(after.pending_intake_control),
          resolved_status: resolvedItem?.status ?? null,
          ready: sessionReadyForFinalConfirm(after),
        })}`,
      );
    }
    assert.equal(recovered.review.confirmable, true);
    const oldClick = await group.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: group.snapshot.session_id,
        review_id: group.built.review.review_id,
        review_revision: group.built.review.review_revision,
      },
      loadSession: () => after,
    });
    assert.equal(oldClick.ok, false);
    assertNoSideEffects(after, "pending_control_recover");
  });

  await check("c_pending_refusal_recovers_without_known_facts", async () => {
    const unclearStatement =
      "A temporary assignment in Austin might also be possible, but I am not sure.";
    const created = await createVagueCPending({
      sessionId: "sess_r3c_pending_refuse",
      sourceTurnId: "turn_r3c_pending_refuse",
      statement: unclearStatement,
    });
    const beforeFacts = cloneJson(created.pendingUpdate.session.decision_context?.reality_facts ?? []);
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: created.pendingUpdate.session,
      plan: created.plan,
      turnId: "turn_r3c_pending_refuse_send",
      assistantTurnId: "asst_r3c_pending_refuse_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    if (!attached.attached) {
      throw new Error(
        `refusal_clarification_send_blocked:${JSON.stringify({
          block_reason: attached.block_reason ?? null,
          plan_id: created.plan.plan_id,
        })}`,
      );
    }
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const refuseStatement = "I'd rather not clarify that.";
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_pending_refuse",
      session: finalized,
      statement: refuseStatement,
      sourceTurnId: "turn_r3c_pending_refuse_clarify",
      locale: "en",
      persist: created.store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: refuseStatement,
          locale: "en",
          classification: "declined",
          protectionKind: "valid_declined",
          pending_answer_resolution: {
            item_id: created.item.item_id,
            source_turn_id: created.item.source_turn_id,
            resolution: "refuse",
            role_code: null,
            evidence_summary: "user refused the pending clarification",
          },
        }),
    });
    const after = bound.session ?? finalized;
    const clarificationAsr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_pending_refuse_clarify",
    );
    const originalAsr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_pending_refuse",
    );
    const rejected = after.pending_answer_resolution?.rejected_items ?? [];
    if (
      bound.constructor_error ||
      isActivePendingAnswerResolution(after.pending_answer_resolution) ||
      !clarificationAsr ||
      originalAsr?.turn_kind !== "final_review_update" ||
      originalAsr.raw_user_statement !== unclearStatement ||
      !rejected.some(
        (row) =>
          row.item_id === created.item.item_id &&
          row.source_turn_id === created.item.source_turn_id,
      )
    ) {
      throw new Error(
        `refusal_terminal_evidence_missing:${JSON.stringify({
          constructor_error: bound.constructor_error,
          persist_error: bound.persist_error,
          pending_active: isActivePendingAnswerResolution(after.pending_answer_resolution),
          clarification_asr: clarificationAsr ?? null,
          original_asr_kind: originalAsr?.turn_kind ?? null,
          original_asr_statement: originalAsr?.raw_user_statement ?? null,
          rejected_items: rejected,
          item_id: created.item.item_id,
          source_turn_id: created.item.source_turn_id,
        })}`,
      );
    }
    assert.equal(clarificationAsr.turn_kind, "pending_clarification");
    assert.equal(clarificationAsr.raw_user_statement, refuseStatement);
    assert.equal(clarificationAsr.sent_question_id, created.plan.plan_id);
    assert.equal(knownFactsFromTurn(after, "turn_r3c_pending_refuse").length, 0);
    assert.deepEqual(
      (after.decision_context?.reality_facts ?? []).filter(
        (row) => row.source_turn_id === "turn_r3c_pending_refuse",
      ),
      beforeFacts.filter((row) => row.source_turn_id === "turn_r3c_pending_refuse"),
    );
    if (!sessionReadyForFinalConfirm(after) || after.decision_understanding?.last_sent_question) {
      throw new Error(
        `refusal_not_at_legal_stop:${JSON.stringify({
          ready: sessionReadyForFinalConfirm(after),
          last_sent: after.decision_understanding?.last_sent_question ?? null,
          next_plan: after.decision_understanding?.next_question_plan ?? null,
          verdict: after.decision_understanding?.readiness.verdict ?? null,
        })}`,
      );
    }
    const recovered = created.controller.buildFinalReview(after);
    if (!recovered.ok) {
      throw new Error(
        `refusal_recovery_blocked:${recovered.reason}:${JSON.stringify({
          pending_active: isActivePendingAnswerResolution(after.pending_answer_resolution),
          known_facts: knownFactsFromTurn(after, "turn_r3c_pending_refuse"),
          source_facts: (after.decision_context?.reality_facts ?? []).filter(
            (row) => row.source_turn_id === "turn_r3c_pending_refuse",
          ),
        })}`,
      );
    }
    assert.equal(recovered.review.confirmable, true);
    assertNoSideEffects(after, "pending_refuse");
  });

  await check("c_pending_cannot_determine_recovers_without_known_facts", async () => {
    const unclearStatement =
      "A temporary assignment in Austin might also be possible, but I am not sure.";
    const created = await createVagueCPending({
      sessionId: "sess_r3c_pending_unknown",
      sourceTurnId: "turn_r3c_pending_unknown",
      statement: unclearStatement,
    });
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: created.pendingUpdate.session,
      plan: created.plan,
      turnId: "turn_r3c_pending_unknown_send",
      assistantTurnId: "asst_r3c_pending_unknown_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    if (!attached.attached) {
      throw new Error(
        `cannot_determine_clarification_send_blocked:${JSON.stringify({
          block_reason: attached.block_reason ?? null,
          plan_id: created.plan.plan_id,
        })}`,
      );
    }
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const unknownStatement = "I cannot determine whether that Austin assignment is available.";
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_pending_unknown",
      session: finalized,
      statement: unknownStatement,
      sourceTurnId: "turn_r3c_pending_unknown_clarify",
      locale: "en",
      persist: created.store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: unknownStatement,
          locale: "en",
          classification: "unknown",
          protectionKind: "valid_unknown",
          pending_answer_resolution: {
            item_id: created.item.item_id,
            source_turn_id: created.item.source_turn_id,
            resolution: "cannot_determine",
            role_code: null,
            evidence_summary: "user cannot determine the pending Austin assignment",
          },
        }),
    });
    const after = bound.session ?? finalized;
    const clarificationAsr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_pending_unknown_clarify",
    );
    const originalAsr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_pending_unknown",
    );
    const sourceFacts = (after.decision_context?.reality_facts ?? []).filter(
      (row) => row.source_turn_id === "turn_r3c_pending_unknown",
    );
    if (
      bound.constructor_error ||
      isActivePendingAnswerResolution(after.pending_answer_resolution) ||
      !clarificationAsr ||
      originalAsr?.turn_kind !== "final_review_update" ||
      originalAsr.raw_user_statement !== unclearStatement
    ) {
      throw new Error(
        `cannot_determine_terminal_evidence_missing:${JSON.stringify({
          constructor_error: bound.constructor_error,
          persist_error: bound.persist_error,
          pending_active: isActivePendingAnswerResolution(after.pending_answer_resolution),
          clarification_asr: clarificationAsr ?? null,
          original_asr_kind: originalAsr?.turn_kind ?? null,
          source_facts: sourceFacts.map((row) => ({
            statement: row.statement,
            status: row.status,
            verification_level: row.verification_level,
          })),
        })}`,
      );
    }
    assert.equal(clarificationAsr.turn_kind, "pending_clarification");
    assert.equal(clarificationAsr.sent_question_id, created.plan.plan_id);
    assert.equal(knownFactsFromTurn(after, "turn_r3c_pending_unknown").length, 0);
    for (const fact of sourceFacts) {
      assert.equal(fact.status, "unknown");
      assert.equal(fact.verification_level, "none");
      assert.notEqual(fact.verification_level, "user_asserted");
      assert.notEqual(fact.verification_level, "user_estimate");
    }
    if (!sessionReadyForFinalConfirm(after) || after.decision_understanding?.last_sent_question) {
      throw new Error(
        `cannot_determine_not_at_legal_stop:${JSON.stringify({
          ready: sessionReadyForFinalConfirm(after),
          last_sent: after.decision_understanding?.last_sent_question ?? null,
          next_plan: after.decision_understanding?.next_question_plan ?? null,
        })}`,
      );
    }
    const recovered = created.controller.buildFinalReview(after);
    if (!recovered.ok) {
      throw new Error(
        `cannot_determine_recovery_blocked:${recovered.reason}:${JSON.stringify({
          source_facts: sourceFacts.map((row) => ({
            statement: row.statement,
            status: row.status,
            verification_level: row.verification_level,
          })),
        })}`,
      );
    }
    assert.equal(recovered.review.confirmable, true);
    assertNoSideEffects(after, "pending_unknown");
  });

  await check("mixed_preexisting_first_fact_does_not_complete_pending_item", async () => {
    const group = await optionStopController("sess_r3c_mixed_preexist");
    const quoteA = "Staying in Chicago is still an available option.";
    const quoteB = "A temporary assignment in Austin might also be possible, but I am not sure.";
    const statement = `${quoteA} ${quoteB}`;
    const offsetsA = fixture.quoteOffsetsAgainstTrimmed(statement, quoteA);
    const offsetsB = fixture.quoteOffsetsAgainstTrimmed(statement, quoteB);
    const began = group.controller.beginFinalReviewUpdate(group.snapshot);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(group.snapshot, {
      statement,
      sourceTurnId: "turn_r3c_mixed_preexist",
    });
    const pendingUpdate = await group.controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_mixed_preexist",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: quoteA,
              role_code_hint: group.source.role_code,
              certainty: "explicit",
              text: quoteA,
              ...offsetsA,
            },
            {
              kind: "reality_fact",
              source_quote: quoteB,
              role_code_hint: group.source.role_code,
              certainty: "unclear",
              text: quoteB,
              ...offsetsB,
            },
          ],
        }),
    });
    assert.equal(pendingUpdate.ok, true, pendingUpdate.ok ? "" : pendingUpdate.reason);
    if (!pendingUpdate.ok) throw new Error(pendingUpdate.reason);
    const pending = pendingUpdate.session.pending_answer_resolution;
    const item = pending?.unresolved_items[0];
    const plan = pending?.clarification_plan;
    const originalAsr = (pendingUpdate.session.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_mixed_preexist",
    );
    const firstFact = (pendingUpdate.session.decision_context?.reality_facts ?? []).find(
      (row) =>
        row.source_turn_id === "turn_r3c_mixed_preexist" && row.statement === quoteA,
    );
    if (!pending || !item || !plan || !originalAsr || !firstFact) {
      throw new Error(
        `mixed_preexist_identity_missing:${JSON.stringify({
          pending: pending ?? null,
          item: item ?? null,
          plan_id: plan?.plan_id ?? null,
          original_asr: originalAsr ?? null,
          first_fact: firstFact ?? null,
        })}`,
      );
    }
    assert.equal(originalAsr.turn_kind, "final_review_update");
    assert.equal(originalAsr.raw_user_statement, statement);
    assert.equal(item.source_turn_id, "turn_r3c_mixed_preexist");
    assert.equal(item.source_quote, quoteB);
    assert.equal(
      (pendingUpdate.session.decision_context?.reality_facts ?? []).some(
        (row) =>
          row.source_turn_id === "turn_r3c_mixed_preexist" && row.statement === quoteB,
      ),
      false,
    );
    const blockedBeforeSend = group.controller.buildFinalReview(pendingUpdate.session);
    assert.equal(blockedBeforeSend.ok, false);
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: pendingUpdate.session,
      plan,
      turnId: "turn_r3c_mixed_preexist_send",
      assistantTurnId: "asst_r3c_mixed_preexist_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    if (!attached.attached) {
      throw new Error(
        `mixed_preexist_send_blocked:${JSON.stringify({
          block_reason: attached.block_reason ?? null,
          plan_id: plan.plan_id,
        })}`,
      );
    }
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const tampered = cloneJson(finalized);
    const tamperedItem = tampered.pending_answer_resolution!.unresolved_items[0]!;
    tamperedItem.located_start = (tamperedItem.located_start ?? 0) + 1;
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_mixed_preexist_failed_bind",
      session: tampered,
      statement: "Yes, that temporary Austin assignment is definitely available.",
      sourceTurnId: "turn_r3c_mixed_preexist_clarify",
      locale: "en",
      persist: group.store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Yes, that temporary Austin assignment is definitely available.",
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          pending_answer_resolution: {
            item_id: tamperedItem.item_id,
            source_turn_id: tamperedItem.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "failed second-item bind must not complete the mixed pending",
          },
        }),
    });
    const after = bound.session ?? tampered;
    const afterAsr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_mixed_preexist",
    );
    assert.equal(afterAsr?.turn_kind, "final_review_update");
    assert.equal(afterAsr?.raw_user_statement, statement);
    assert.equal(isActivePendingAnswerResolution(after.pending_answer_resolution), true);
    assert.equal(
      after.pending_answer_resolution?.unresolved_items.some(
        (row) => row.item_id === item.item_id && row.source_turn_id === item.source_turn_id,
      ),
      true,
    );
    assert.equal(
      (after.decision_context?.reality_facts ?? []).some(
        (row) =>
          row.source_turn_id === "turn_r3c_mixed_preexist" && row.statement === quoteA,
      ),
      true,
    );
    assert.equal(
      (after.decision_context?.reality_facts ?? []).some(
        (row) =>
          row.source_turn_id === "turn_r3c_mixed_preexist" &&
          (row.statement === quoteB || row.statement === statement),
      ),
      false,
    );
    const blockedAfterFailedBind = group.controller.buildFinalReview(pendingUpdate.session);
    assert.equal(blockedAfterFailedBind.ok, false);
    const blockedTampered = group.controller.buildFinalReview(after);
    assert.equal(blockedTampered.ok, false);
  });

  await check("c_dedicated_asr_missing_writes_nothing_and_keeps_pending", async () => {
    const unclearStatement =
      "A temporary assignment in Austin might also be possible, but I am not sure.";
    const created = await createVagueCPending({
      sessionId: "sess_r3c_c_asr_missing",
      sourceTurnId: "turn_r3c_c_asr_missing",
      statement: unclearStatement,
    });
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: created.pendingUpdate.session,
      plan: created.plan,
      turnId: "turn_r3c_c_asr_missing_send",
      assistantTurnId: "asst_r3c_c_asr_missing_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    assert.equal(attached.attached, true);
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const tampered = cloneJson(finalized);
    assert.equal(
      Boolean(tampered.pending_answer_resolution?.unresolved_items[0]?.source_statement),
      true,
    );
    tampered.intake_answer_sources = (tampered.intake_answer_sources ?? []).filter(
      (row) => row.source_turn_id !== "turn_r3c_c_asr_missing",
    );
    const beforeFacts = cloneJson(tampered.decision_context?.reality_facts ?? []);
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_c_asr_missing",
      session: tampered,
      statement: "Yes, that temporary Austin assignment is definitely available.",
      sourceTurnId: "turn_r3c_c_asr_missing_clarify",
      locale: "en",
      persist: created.store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Yes, that temporary Austin assignment is definitely available.",
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          pending_answer_resolution: {
            item_id: created.item.item_id,
            source_turn_id: created.item.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "missing dedicated C ASR must not fall back to ordinary write",
          },
        }),
    });
    const after = bound.session ?? tampered;
    assert.equal(isActivePendingAnswerResolution(after.pending_answer_resolution), true);
    assert.equal(
      after.pending_answer_resolution?.unresolved_items.some(
        (row) => row.item_id === created.item.item_id,
      ),
      true,
    );
    assert.deepEqual(after.decision_context?.reality_facts ?? [], beforeFacts);
    assert.equal(
      (after.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === "turn_r3c_c_asr_missing",
      ),
      false,
    );
  });

  await check("c_dedicated_asr_broken_binding_writes_nothing_and_keeps_pending", async () => {
    const unclearStatement =
      "A temporary assignment in Austin might also be possible, but I am not sure.";
    const created = await createVagueCPending({
      sessionId: "sess_r3c_c_asr_broken",
      sourceTurnId: "turn_r3c_c_asr_broken",
      statement: unclearStatement,
    });
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: created.pendingUpdate.session,
      plan: created.plan,
      turnId: "turn_r3c_c_asr_broken_send",
      assistantTurnId: "asst_r3c_c_asr_broken_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    assert.equal(attached.attached, true);
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const tampered = cloneJson(finalized);
    const record = (tampered.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_c_asr_broken",
    );
    assert.ok(record);
    delete record!.final_review_update;
    record!.turn_kind = "ordinary_answer";
    const beforeFacts = cloneJson(tampered.decision_context?.reality_facts ?? []);
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_c_asr_broken",
      session: tampered,
      statement: "Yes, that temporary Austin assignment is definitely available.",
      sourceTurnId: "turn_r3c_c_asr_broken_clarify",
      locale: "en",
      persist: created.store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Yes, that temporary Austin assignment is definitely available.",
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          pending_answer_resolution: {
            item_id: created.item.item_id,
            source_turn_id: created.item.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "broken dedicated C binding must not write",
          },
        }),
    });
    const after = bound.session ?? tampered;
    assert.equal(isActivePendingAnswerResolution(after.pending_answer_resolution), true);
    assert.deepEqual(after.decision_context?.reality_facts ?? [], beforeFacts);
  });

  await check("c_pending_wrong_dir_role_pair_writes_nothing_and_keeps_pending", async () => {
    const unclearStatement =
      "A temporary assignment in Austin might also be possible, but I am not sure.";
    const created = await createVagueCPending({
      sessionId: "sess_r3c_c_dir_role_pair",
      sourceTurnId: "turn_r3c_c_dir_role_pair",
      statement: unclearStatement,
    });
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: created.pendingUpdate.session,
      plan: created.plan,
      turnId: "turn_r3c_c_dir_role_pair_send",
      assistantTurnId: "asst_r3c_c_dir_role_pair_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    assert.equal(attached.attached, true);
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const tampered = cloneJson(finalized);
    const record = (tampered.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_c_dir_role_pair",
    );
    assert.ok(record);
    assert.equal((record!.authorized_role_codes ?? []).includes(created.source.role_code), true);
    assert.equal((record!.authorized_dir_ids ?? []).includes("DIR-OPT-ON-TABLE"), true);
    record!.authorized_dir_ids = ["DIR-OPT-CONSTRAINTS"];
    if (record!.final_review_update) {
      record!.final_review_update.authorization_source.dir_ids = ["DIR-OPT-CONSTRAINTS"];
    }
    const pending = tampered.pending_answer_resolution!;
    pending.authorized_dir_ids = ["DIR-OPT-CONSTRAINTS"];
    const item = pending.unresolved_items[0]!;
    item.authorized_dir_ids = ["DIR-OPT-CONSTRAINTS"];
    const lastSent = tampered.decision_understanding?.last_sent_question;
    assert.ok(lastSent);
    lastSent!.dir_ids = ["DIR-OPT-CONSTRAINTS"];
    const beforeFacts = cloneJson(tampered.decision_context?.reality_facts ?? []);
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_c_dir_role_pair",
      session: tampered,
      statement: "Yes, that temporary Austin assignment is definitely available.",
      sourceTurnId: "turn_r3c_c_dir_role_pair_clarify",
      locale: "en",
      persist: created.store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Yes, that temporary Austin assignment is definitely available.",
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          pending_answer_resolution: {
            item_id: item.item_id,
            source_turn_id: item.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "mismatched DIR and role pair must not write",
          },
        }),
    });
    const after = bound.session ?? tampered;
    assert.equal(isActivePendingAnswerResolution(after.pending_answer_resolution), true);
    assert.deepEqual(after.decision_context?.reality_facts ?? [], beforeFacts);
    assert.equal(
      (after.decision_context?.reality_facts ?? []).some(
        (row) =>
          row.source_turn_id === "turn_r3c_c_dir_role_pair" &&
          (row.related_dir_ids ?? []).includes("DIR-OPT-CONSTRAINTS") &&
          (row.fact_roles ?? []).includes("option"),
      ),
      false,
    );
  });

  await check("ordinary_b2_pending_bind_without_c_markers_still_writes_full_raw", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3c_ordinary_no_c_marker",
      locale: "en",
      originalQuestion: fixture.MARCUS_PUBLIC_FIRST,
      lastQuestion: "What options are currently on the table?",
    });
    const last = start.decision_understanding?.last_sent_question;
    assert.ok(last);
    const role = last!.fact_role_codes?.[0];
    assert.ok(role);
    const quote = "Chicago remains an available option";
    const statement = `I am not sure whether ${quote} right now.`;
    const offsets = fixture.quoteOffsetsAgainstTrimmed(statement, quote);
    const vague = await fixture.captureLightSpecialOrdinary({
      label: "r3c_ordinary_no_c_marker_vague",
      session: start,
      statement,
      sourceTurnId: "turn_r3c_ordinary_no_c_marker",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement,
          locale: "en",
          classification: "vague_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: quote,
              role_code_hint: role,
              certainty: "unclear",
              text: quote,
              ...offsets,
            },
          ],
        }),
    });
    const pendingSession = requireSession(vague, "ordinary_no_c_marker_vague");
    const pending = pendingSession.pending_answer_resolution!;
    const item = pending.unresolved_items[0]!;
    const plan = pending.clarification_plan;
    if (!plan) throw new Error("ordinary_no_c_marker_plan_missing");
    const asr = (pendingSession.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_ordinary_no_c_marker",
    );
    assert.equal(asr?.turn_kind, "ordinary_answer");
    assert.equal(asr?.final_review_update ?? null, null);
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: pendingSession,
      plan,
      turnId: "turn_r3c_ordinary_no_c_marker_send",
      assistantTurnId: "asst_r3c_ordinary_no_c_marker_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    assert.equal(attached.attached, true);
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_ordinary_no_c_marker_bind",
      session: finalized,
      statement: "Yes, Chicago remains available.",
      sourceTurnId: "turn_r3c_ordinary_no_c_marker_clarify",
      locale: "en",
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Yes, Chicago remains available.",
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          pending_answer_resolution: {
            item_id: item.item_id,
            source_turn_id: item.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "ordinary pending bind still keeps the full original answer",
          },
        }),
    });
    const after = requireSession(bound, "ordinary_no_c_marker_bind");
    assert.equal(isActivePendingAnswerResolution(after.pending_answer_resolution), false);
    const fact = (after.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_ordinary_no_c_marker",
    );
    assert.ok(fact, "ordinary_no_c_marker_fact_missing");
    assert.equal(fact?.statement, statement);
    assert.notEqual(fact?.statement, quote);
  });

  await check("overlong_pre_supplement_session_rejects_reexpression_authorization", async () => {
    const ready = await readyStopController("sess_r3c_overlong_stale_reexpress");
    const long = fixture.padToUtf16(501, "overlong-final-review-");
    assert.equal(long.length, 501);
    const began = ready.controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement: long,
      sourceTurnId: "turn_r3c_overlong_stale_reexpress",
    });
    const overlong = await ready.controller.completeFinalReviewUpdate({
      session: inbound,
      statement: long,
      source_turn_id: "turn_r3c_overlong_stale_reexpress",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: long,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "overlong-final-review-",
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: "overlong-final-review-",
            },
          ],
        }),
    });
    assert.equal(overlong.ok, true, overlong.ok ? "" : overlong.reason);
    if (!overlong.ok) throw new Error(overlong.reason);
    assert.equal(overlong.status, "needs_clarification");
    assert.equal(overlong.reason, "source_statement_exceeds_fact_limit");
    assert.equal(messageKept(overlong.session, "turn_r3c_overlong_stale_reexpress", long), true);
    assert.equal(
      messageKept(ready.stopSession, "turn_r3c_overlong_stale_reexpress", long),
      false,
    );
    assert.equal(
      ready.stopSession.decision_context?.context_id,
      overlong.session.decision_context?.context_id,
    );
    const staleBegin = ready.controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(staleBegin.ok, false);
    if (!staleBegin.ok) {
      assert.equal(staleBegin.reason, "stale_authority_snapshot");
    }
    const blockedRebuild = ready.controller.buildFinalReview(ready.stopSession);
    if (blockedRebuild.ok) {
      assert.equal(blockedRebuild.review.confirmable, false);
    } else {
      assert.equal(blockedRebuild.ok, false);
    }
    const liveBegin = ready.controller.beginFinalReviewUpdate(overlong.session);
    assert.equal(
      liveBegin.ok,
      true,
      liveBegin.ok ? "" : `live_reexpression_entry_rejected:${liveBegin.reason}`,
    );
  });

  await check("reexpression_same_context_fact_or_asr_change_rejects_authorization", async () => {
    const ready = await readyStopController("sess_r3c_reexpress_mutated_auth");
    const long = fixture.padToUtf16(501, "overlong-final-review-");
    const began = ready.controller.beginFinalReviewUpdate(ready.stopSession);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(ready.stopSession, {
      statement: long,
      sourceTurnId: "turn_r3c_reexpress_mutated_auth",
    });
    const overlong = await ready.controller.completeFinalReviewUpdate({
      session: inbound,
      statement: long,
      source_turn_id: "turn_r3c_reexpress_mutated_auth",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement: long,
          locale: "en",
          classification: "supplement",
          changes: [
            {
              kind: "reality_fact",
              source_quote: "overlong-final-review-",
              role_code_hint: ready.histRole,
              certainty: "explicit",
              text: "overlong-final-review-",
            },
          ],
        }),
    });
    assert.equal(overlong.ok, true, overlong.ok ? "" : overlong.reason);
    if (!overlong.ok) throw new Error(overlong.reason);
    assert.equal(overlong.status, "needs_clarification");
    const mutatedFact = cloneJson(overlong.session);
    const firstFact = mutatedFact.decision_context?.reality_facts[0];
    if (!firstFact) throw new Error("reexpress_mutated_fact_missing");
    firstFact.statement = `${firstFact.statement} mutated`;
    assert.equal(
      mutatedFact.decision_context?.context_id,
      overlong.session.decision_context?.context_id,
    );
    assert.equal(messageKept(mutatedFact, "turn_r3c_reexpress_mutated_auth", long), true);
    const mutatedFactBegin = ready.controller.beginFinalReviewUpdate(mutatedFact);
    assert.equal(mutatedFactBegin.ok, false);
    if (!mutatedFactBegin.ok) {
      assert.equal(mutatedFactBegin.reason, "stale_authority_snapshot");
    }
    const mutatedAsr = cloneJson(overlong.session);
    const firstAsr = mutatedAsr.intake_answer_sources?.[0];
    if (!firstAsr) throw new Error("reexpress_mutated_asr_missing");
    firstAsr.raw_user_statement = `${firstAsr.raw_user_statement} mutated`;
    assert.equal(
      mutatedAsr.decision_context?.context_id,
      overlong.session.decision_context?.context_id,
    );
    const mutatedAsrBegin = ready.controller.beginFinalReviewUpdate(mutatedAsr);
    assert.equal(mutatedAsrBegin.ok, false);
    if (!mutatedAsrBegin.ok) {
      assert.equal(mutatedAsrBegin.reason, "stale_authority_snapshot");
    }
    const blockedMutated = ready.controller.buildFinalReview(mutatedFact);
    if (blockedMutated.ok) {
      assert.equal(blockedMutated.review.confirmable, false);
    } else {
      assert.equal(blockedMutated.ok, false);
    }
  });

  await check("identity_failed_click_does_not_release_hold_or_restore_stale_summary", async () => {
    const unclearStatement =
      "A temporary assignment in Austin might also be possible, but I am not sure.";
    const created = await createVagueCPending({
      sessionId: "sess_r3c_invalid_click_hold",
      sourceTurnId: "turn_r3c_invalid_click_hold",
      statement: unclearStatement,
    });
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: created.pendingUpdate.session,
      plan: created.plan,
      turnId: "turn_r3c_invalid_click_hold_send",
      assistantTurnId: "asst_r3c_invalid_click_hold_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    if (!attached.attached) {
      throw new Error(
        `invalid_click_hold_send_blocked:${JSON.stringify({
          block_reason: attached.block_reason ?? null,
          plan_id: created.plan.plan_id,
        })}`,
      );
    }
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const clarifyStatement = "Yes, that temporary Austin assignment is definitely available.";
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_invalid_click_hold",
      session: finalized,
      statement: clarifyStatement,
      sourceTurnId: "turn_r3c_invalid_click_hold_clarify",
      locale: "en",
      persist: created.store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: clarifyStatement,
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          pending_answer_resolution: {
            item_id: created.item.item_id,
            source_turn_id: created.item.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "genuine pending bind before an identity-failed click",
          },
        }),
    });
    const after = bound.session;
    if (
      bound.constructor_error ||
      !after ||
      isActivePendingAnswerResolution(after.pending_answer_resolution)
    ) {
      throw new Error(
        `invalid_click_hold_bind_blocked:${JSON.stringify({
          constructor_error: bound.constructor_error,
          persist_error: bound.persist_error,
          pending_active: isActivePendingAnswerResolution(after?.pending_answer_resolution),
        })}`,
      );
    }
    const clarificationAsr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_invalid_click_hold_clarify",
    );
    assert.equal(clarificationAsr?.turn_kind, "pending_clarification");
    assert.equal(clarificationAsr?.sent_question_id, created.plan.plan_id);
    assert.equal(sessionReadyForFinalConfirm(after), true);
    const heldBuild = created.controller.buildFinalReview(created.pendingUpdate.session);
    assert.equal(heldBuild.ok, false);
    const invalidClick = await created.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: "sess_other_identity",
        review_id: created.built.review.review_id,
        review_revision: created.built.review.review_revision,
      },
      loadSession: () => after,
    });
    assert.equal(invalidClick.ok, false);
    const staleRebuild = created.controller.buildFinalReview(created.snapshot);
    if (staleRebuild.ok) {
      assert.equal(staleRebuild.review.confirmable, false);
      const staleClick = await created.controller.confirmCurrentFinalReview({
        event: {
          type: "confirm_and_generate_report",
          session_id: created.snapshot.session_id,
          review_id: staleRebuild.review.review_id,
          review_revision: staleRebuild.review.review_revision,
        },
        loadSession: () => created.snapshot,
      });
      assert.equal(staleClick.ok, false);
    } else {
      assert.equal(staleRebuild.ok, false);
    }
    const recovered = created.controller.buildFinalReview(after);
    assert.equal(recovered.ok, true, recovered.ok ? "" : recovered.reason);
    if (!recovered.ok) throw new Error(recovered.reason);
    assert.equal(recovered.review.confirmable, true);
  });

  await check("pending_control_processing_asr_plan_id_tamper_blocks_recovery", async () => {
    const group = await optionStopController("sess_r3c_pending_control_plan_tamper");
    const quoteA = "Staying in Chicago is still an available option.";
    const quoteB = "A temporary assignment in Austin might also be possible, but I am not sure.";
    const statement = `${quoteA} ${quoteB}`;
    const offsetsA = fixture.quoteOffsetsAgainstTrimmed(statement, quoteA);
    const began = group.controller.beginFinalReviewUpdate(group.snapshot);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(group.snapshot, {
      statement,
      sourceTurnId: "turn_r3c_pending_control_plan_tamper",
    });
    const controlUpdate = await group.controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_pending_control_plan_tamper",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: quoteA,
              role_code_hint: group.source.role_code,
              certainty: "explicit",
              text: quoteA,
              ...offsetsA,
            },
          ],
          unresolvedAspects: [
            "Whether a temporary assignment in Austin is actually available remains unclear.",
          ],
        }),
    });
    assert.equal(controlUpdate.ok, true, controlUpdate.ok ? "" : controlUpdate.reason);
    if (!controlUpdate.ok) throw new Error(controlUpdate.reason);
    const control = controlUpdate.session.pending_intake_control;
    const controlItem = control?.items.find(
      (row) => row.status === "pending" || row.status === "uncertain",
    );
    if (
      !isActivePendingIntakeControl(control) ||
      !controlItem ||
      isActivePendingAnswerResolution(controlUpdate.session.pending_answer_resolution)
    ) {
      throw new Error(
        `pending_control_plan_tamper_unavailable:${JSON.stringify({
          pending_answer: isActivePendingAnswerResolution(
            controlUpdate.session.pending_answer_resolution,
          ),
          pending_control: isActivePendingIntakeControl(control),
          control_items: control?.items ?? [],
        })}`,
      );
    }
    const controlPlan = control!.clarification_plan;
    if (!controlPlan) throw new Error("pending_control_plan_tamper_plan_missing");
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: controlUpdate.session,
      plan: controlPlan,
      turnId: "turn_r3c_pending_control_plan_tamper_send",
      assistantTurnId: "asst_r3c_pending_control_plan_tamper_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    if (!attached.attached) {
      throw new Error(
        `pending_control_plan_tamper_send_blocked:${JSON.stringify({
          block_reason: attached.block_reason ?? null,
          plan_id: controlPlan.plan_id,
        })}`,
      );
    }
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const role =
      attached.session.decision_understanding?.last_sent_question?.fact_role_codes?.[0] ??
      controlItem.authorized_role_codes[0];
    if (!role) throw new Error("pending_control_plan_tamper_role_missing");
    const clarifyStatement = "The temporary Austin assignment is definitely available.";
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_pending_control_plan_tamper",
      session: finalized,
      statement: clarifyStatement,
      sourceTurnId: "turn_r3c_pending_control_plan_tamper_clarify",
      locale: "en",
      persist: group.store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: clarifyStatement,
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          changes: [
            {
              kind: "reality_fact",
              source_quote: clarifyStatement,
              role_code_hint: role,
              certainty: "explicit",
              text: clarifyStatement,
            },
          ],
        }),
    });
    const after = bound.session;
    if (
      bound.constructor_error ||
      !after ||
      isActivePendingIntakeControl(after.pending_intake_control) ||
      isActivePendingAnswerResolution(after.pending_answer_resolution)
    ) {
      throw new Error(
        `pending_control_plan_tamper_resolution_blocked:${JSON.stringify({
          constructor_error: bound.constructor_error,
          persist_error: bound.persist_error,
          pending_control: isActivePendingIntakeControl(after?.pending_intake_control),
          pending_answer: isActivePendingAnswerResolution(after?.pending_answer_resolution),
        })}`,
      );
    }
    const followUpAsr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_pending_control_plan_tamper_clarify",
    );
    if (!followUpAsr) throw new Error("pending_control_plan_tamper_follow_up_asr_missing");
    assert.equal(followUpAsr.turn_kind, "intake_control_follow_up");
    assert.equal(followUpAsr.sent_question_id, controlPlan.plan_id);
    assert.equal(
      after.pending_intake_control?.last_resolved_turn_id,
      "turn_r3c_pending_control_plan_tamper_clarify",
    );
    if (!sessionReadyForFinalConfirm(after) || after.decision_understanding?.last_sent_question) {
      throw new Error(
        `pending_control_plan_tamper_not_at_legal_stop:${JSON.stringify({
          ready: sessionReadyForFinalConfirm(after),
          last_sent: after.decision_understanding?.last_sent_question ?? null,
        })}`,
      );
    }
    const tampered = cloneJson(after);
    const tamperedAsr = (tampered.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_pending_control_plan_tamper_clarify",
    );
    if (!tamperedAsr) throw new Error("pending_control_plan_tamper_clone_asr_missing");
    tamperedAsr.sent_question_id = `${controlPlan.plan_id}_wrong`;
    assert.equal(tamperedAsr.turn_kind, "intake_control_follow_up");
    assert.equal(tamperedAsr.raw_user_statement, clarifyStatement);
    const blocked = group.controller.buildFinalReview(tampered);
    assert.equal(blocked.ok, false);
    const staleRebuild = group.controller.buildFinalReview(group.snapshot);
    if (staleRebuild.ok) {
      assert.equal(staleRebuild.review.confirmable, false);
    } else {
      assert.equal(staleRebuild.ok, false);
    }
  });

  await check("preexisting_same_text_fact_cannot_complete_pending_item_write", async () => {
    const group = await optionStopController("sess_r3c_preexist_same_text");
    const quoteA = "Staying in Chicago is still an available option.";
    const quoteB = "A temporary assignment in Austin might also be possible, but I am not sure.";
    const statement = `${quoteA} ${quoteB}`;
    const offsetsA = fixture.quoteOffsetsAgainstTrimmed(statement, quoteA);
    const offsetsB = fixture.quoteOffsetsAgainstTrimmed(statement, quoteB);
    const began = group.controller.beginFinalReviewUpdate(group.snapshot);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(group.snapshot, {
      statement,
      sourceTurnId: "turn_r3c_preexist_same_text",
    });
    const pendingUpdate = await group.controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_preexist_same_text",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: quoteA,
              role_code_hint: group.source.role_code,
              certainty: "explicit",
              text: quoteA,
              ...offsetsA,
            },
            {
              kind: "reality_fact",
              source_quote: quoteB,
              role_code_hint: group.source.role_code,
              certainty: "unclear",
              text: quoteB,
              ...offsetsB,
            },
          ],
        }),
    });
    assert.equal(pendingUpdate.ok, true, pendingUpdate.ok ? "" : pendingUpdate.reason);
    if (!pendingUpdate.ok) throw new Error(pendingUpdate.reason);
    const pending = pendingUpdate.session.pending_answer_resolution;
    const item = pending?.unresolved_items[0];
    const plan = pending?.clarification_plan;
    const preexistingFacts = (pendingUpdate.session.decision_context?.reality_facts ?? []).filter(
      (row) => row.source_turn_id === "turn_r3c_preexist_same_text",
    );
    if (!pending || !item || !plan || preexistingFacts.length === 0) {
      throw new Error(
        `preexist_same_text_identity_missing:${JSON.stringify({
          item_id: item?.item_id ?? null,
          source_quote: item?.source_quote ?? null,
          preexisting: preexistingFacts.map((row) => row.fact_id),
        })}`,
      );
    }
    assert.equal(item.source_quote, quoteB);
    assert.equal(
      preexistingFacts.every((row) => row.statement === quoteA),
      true,
    );
    const preexistingIds = new Set(preexistingFacts.map((row) => row.fact_id));
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: pendingUpdate.session,
      plan,
      turnId: "turn_r3c_preexist_same_text_send",
      assistantTurnId: "asst_r3c_preexist_same_text_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    if (!attached.attached) {
      throw new Error(
        `preexist_same_text_send_blocked:${JSON.stringify({
          block_reason: attached.block_reason ?? null,
          plan_id: plan.plan_id,
        })}`,
      );
    }
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const clarifyStatement = "Yes, that temporary Austin assignment is definitely available.";
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_preexist_same_text",
      session: finalized,
      statement: clarifyStatement,
      sourceTurnId: "turn_r3c_preexist_same_text_clarify",
      locale: "en",
      persist: group.store.persist,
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
            evidence_summary: "genuine mixed pending bind before same-text rollback",
          },
        }),
    });
    const after = bound.session;
    if (
      bound.constructor_error ||
      !after ||
      isActivePendingAnswerResolution(after.pending_answer_resolution)
    ) {
      throw new Error(
        `preexist_same_text_bind_blocked:${JSON.stringify({
          constructor_error: bound.constructor_error,
          persist_error: bound.persist_error,
          pending_active: isActivePendingAnswerResolution(after?.pending_answer_resolution),
        })}`,
      );
    }
    const writtenFacts = (after.decision_context?.reality_facts ?? []).filter(
      (row) => row.source_turn_id === "turn_r3c_preexist_same_text",
    );
    const newFacts = writtenFacts.filter((row) => !preexistingIds.has(row.fact_id));
    assert.equal(newFacts.some((row) => row.statement === quoteB), true);
    const clarificationAsr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_preexist_same_text_clarify",
    );
    assert.equal(clarificationAsr?.turn_kind, "pending_clarification");
    assert.equal(clarificationAsr?.sent_question_id, plan.plan_id);
    const tampered = cloneJson(after);
    tampered.decision_context = {
      ...tampered.decision_context!,
      reality_facts: (tampered.decision_context?.reality_facts ?? []).filter(
        (row) =>
          !(
            row.source_turn_id === "turn_r3c_preexist_same_text" &&
            !preexistingIds.has(row.fact_id)
          ),
      ),
    };
    const remaining = (tampered.decision_context.reality_facts ?? []).find(
      (row) =>
        row.source_turn_id === "turn_r3c_preexist_same_text" && preexistingIds.has(row.fact_id),
    );
    if (!remaining) throw new Error("preexist_same_text_remaining_fact_missing");
    remaining.statement = quoteB;
    const refreshed = refreshDecisionUnderstanding(tampered, { now: fixture.DI21_SYNTH_NOW });
    assert.equal(isActivePendingAnswerResolution(refreshed.pending_answer_resolution), false);
    assert.equal(
      (refreshed.pending_answer_resolution?.rejected_items ?? []).some(
        (row) => row.item_id === item.item_id && row.source_turn_id === item.source_turn_id,
      ),
      false,
    );
    assert.equal(
      (refreshed.decision_context?.reality_facts ?? []).some(
        (row) =>
          row.source_turn_id === "turn_r3c_preexist_same_text" &&
          row.fact_id === remaining.fact_id &&
          row.statement === quoteB,
      ),
      true,
    );
    assert.equal(
      (refreshed.decision_context?.reality_facts ?? []).some(
        (row) =>
          row.source_turn_id === "turn_r3c_preexist_same_text" && !preexistingIds.has(row.fact_id),
      ),
      false,
    );
    if (!sessionReadyForFinalConfirm(refreshed) || refreshed.decision_understanding?.last_sent_question) {
      throw new Error(
        `preexist_same_text_not_at_legal_stop:${JSON.stringify({
          ready: sessionReadyForFinalConfirm(refreshed),
          last_sent: refreshed.decision_understanding?.last_sent_question ?? null,
          verdict: refreshed.decision_understanding?.readiness.verdict ?? null,
        })}`,
      );
    }
    const blocked = group.controller.buildFinalReview(refreshed);
    assert.equal(blocked.ok, false);
    const staleRebuild = group.controller.buildFinalReview(group.snapshot);
    if (staleRebuild.ok) {
      assert.equal(staleRebuild.review.confirmable, false);
    } else {
      assert.equal(staleRebuild.ok, false);
    }
  });

  await check("c_pending_partial_source_binding_mutation_writes_nothing_and_keeps_pending", async () => {
    const unclearStatement =
      "A temporary assignment in Austin might also be possible, but I am not sure.";
    const created = await createVagueCPending({
      sessionId: "sess_r3c_c_partial_bind",
      sourceTurnId: "turn_r3c_c_partial_bind",
      statement: unclearStatement,
    });
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: created.pendingUpdate.session,
      plan: created.plan,
      turnId: "turn_r3c_c_partial_bind_send",
      assistantTurnId: "asst_r3c_c_partial_bind_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    assert.equal(attached.attached, true);
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const tampered = cloneJson(finalized);
    const record = (tampered.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_c_partial_bind",
    );
    const marker = tampered.pending_answer_resolution?.final_review_c_bind;
    const roleBinding = record?.final_review_update?.role_bindings?.[0];
    if (!record?.final_review_update || !marker || !roleBinding) {
      throw new Error(
        `c_partial_bind_marker_missing:${JSON.stringify({
          asr: record ?? null,
          marker: marker ?? null,
        })}`,
      );
    }
    assert.equal(roleBinding.role_code, created.source.role_code);
    assert.equal(roleBinding.dir_id, "DIR-OPT-ON-TABLE");
    assert.equal(marker.role_bindings[0]?.role_code, created.source.role_code);
    assert.equal(marker.role_bindings[0]?.dir_id, "DIR-OPT-ON-TABLE");
    const originalSourceTurnId = roleBinding.source_turn_id ?? null;
    const alternate = (tampered.intake_answer_sources ?? []).find(
      (row) =>
        row.source_turn_id !== originalSourceTurnId &&
        row.source_turn_id !== "turn_r3c_c_partial_bind" &&
        row.turn_kind === "ordinary_answer",
    );
    if (!originalSourceTurnId || !alternate) {
      throw new Error(
        `c_partial_bind_alternate_source_missing:${JSON.stringify({
          original_source_turn_id: originalSourceTurnId,
          asr_turns: (tampered.intake_answer_sources ?? []).map((row) => row.source_turn_id),
        })}`,
      );
    }
    roleBinding.source_turn_id = alternate.source_turn_id;
    assert.equal(roleBinding.role_code, created.source.role_code);
    assert.equal(roleBinding.dir_id, "DIR-OPT-ON-TABLE");
    assert.equal(record.final_review_update.authorization_source.source_turn_id, originalSourceTurnId);
    assert.deepEqual(
      marker.role_bindings.map((row) => ({ role_code: row.role_code, dir_id: row.dir_id })),
      [{ role_code: created.source.role_code, dir_id: "DIR-OPT-ON-TABLE" }],
    );
    const beforeFacts = cloneJson(tampered.decision_context?.reality_facts ?? []);
    const beforeConstraints = cloneJson(tampered.decision_context?.constraints ?? []);
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_c_partial_bind",
      session: tampered,
      statement: "Yes, that temporary Austin assignment is definitely available.",
      sourceTurnId: "turn_r3c_c_partial_bind_clarify",
      locale: "en",
      persist: created.store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: "Yes, that temporary Austin assignment is definitely available.",
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          pending_answer_resolution: {
            item_id: created.item.item_id,
            source_turn_id: created.item.source_turn_id,
            resolution: "explicit",
            role_code: null,
            evidence_summary: "partial dedicated source mutation must not write",
          },
        }),
    });
    const after = bound.session ?? tampered;
    assert.equal(isActivePendingAnswerResolution(after.pending_answer_resolution), true);
    assert.equal(
      after.pending_answer_resolution?.unresolved_items.some(
        (row) => row.item_id === created.item.item_id,
      ),
      true,
    );
    assert.deepEqual(after.decision_context?.reality_facts ?? [], beforeFacts);
    assert.deepEqual(after.decision_context?.constraints ?? [], beforeConstraints);
    assert.equal(
      (after.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === "turn_r3c_c_partial_bind",
      ),
      false,
    );
  });

  await check("c_pending_unclear_then_refuse_recovers_same_controller", async () => {
    const unclearStatement =
      "A temporary assignment in Austin might also be possible, but I am not sure.";
    const created = await createVagueCPending({
      sessionId: "sess_r3c_pending_unclear_refuse",
      sourceTurnId: "turn_r3c_pending_unclear_refuse",
      statement: unclearStatement,
    });
    const beforeFacts = cloneJson(created.pendingUpdate.session.decision_context?.reality_facts ?? []);
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: created.pendingUpdate.session,
      plan: created.plan,
      turnId: "turn_r3c_pending_unclear_refuse_send",
      assistantTurnId: "asst_r3c_pending_unclear_refuse_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    if (!attached.attached) {
      throw new Error(
        `unclear_refuse_clarification_send_blocked:${JSON.stringify({
          block_reason: attached.block_reason ?? null,
          plan_id: created.plan.plan_id,
        })}`,
      );
    }
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const firstUnclearStatement = "I am still not sure whether that Austin assignment is available.";
    const firstUnclear = await fixture.captureLightSpecialOrdinary({
      label: "r3c_pending_unclear_refuse_first",
      session: finalized,
      statement: firstUnclearStatement,
      sourceTurnId: "turn_r3c_pending_unclear_refuse_first",
      locale: "en",
      persist: created.store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: firstUnclearStatement,
          locale: "en",
          classification: "vague_answer",
          protectionKind: "valid_uncertain",
          changes: [],
          unresolvedAspects: [firstUnclearStatement],
          pending_answer_resolution: {
            item_id: created.item.item_id,
            source_turn_id: created.item.source_turn_id,
            resolution: "unclear",
            role_code: null,
            evidence_summary: firstUnclearStatement,
          },
        }),
    });
    const afterFirst = firstUnclear.session ?? finalized;
    const firstItem = afterFirst.pending_answer_resolution?.unresolved_items.find(
      (row) => row.item_id === created.item.item_id,
    );
    const firstAsr = (afterFirst.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_pending_unclear_refuse_first",
    );
    if (
      firstUnclear.constructor_error ||
      !isActivePendingAnswerResolution(afterFirst.pending_answer_resolution) ||
      !firstItem ||
      !firstAsr
    ) {
      throw new Error(
        `unclear_refuse_first_retry_missing:${JSON.stringify({
          constructor_error: firstUnclear.constructor_error,
          persist_error: firstUnclear.persist_error,
          pending_active: isActivePendingAnswerResolution(afterFirst.pending_answer_resolution),
          attempts: firstItem?.attempts ?? null,
          first_asr: firstAsr ?? null,
        })}`,
      );
    }
    assert.equal(firstAsr.turn_kind, "pending_clarification");
    assert.equal(firstAsr.raw_user_statement, firstUnclearStatement);
    assert.equal(firstAsr.sent_question_id, created.plan.plan_id);
    assert.equal(firstItem.attempts ?? 0, 1);
    assert.equal(firstItem.source_turn_id, created.item.source_turn_id);
    assert.equal(
      afterFirst.pending_answer_resolution?.clarification_plan_id ??
        afterFirst.pending_answer_resolution?.clarification_plan?.plan_id,
      created.plan.plan_id,
    );
    assert.equal(
      afterFirst.decision_understanding?.last_sent_question?.plan_id ?? null,
      created.plan.plan_id,
    );
    assert.equal(knownFactsFromTurn(afterFirst, "turn_r3c_pending_unclear_refuse").length, 0);
    const heldAfterFirst = created.controller.buildFinalReview(afterFirst);
    assert.equal(heldAfterFirst.ok, false);

    const refuseStatement = "I'd rather not clarify that.";
    const refused = await fixture.captureLightSpecialOrdinary({
      label: "r3c_pending_unclear_refuse_second",
      session: afterFirst,
      statement: refuseStatement,
      sourceTurnId: "turn_r3c_pending_unclear_refuse_second",
      locale: "en",
      persist: created.store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: refuseStatement,
          locale: "en",
          classification: "declined",
          protectionKind: "valid_declined",
          pending_answer_resolution: {
            item_id: created.item.item_id,
            source_turn_id: created.item.source_turn_id,
            resolution: "refuse",
            role_code: null,
            evidence_summary: "second clarification reply refuses after the first unclear retry",
          },
        }),
    });
    const after = refused.session ?? afterFirst;
    const clarificationAsrs = (after.intake_answer_sources ?? []).filter(
      (row) =>
        row.turn_kind === "pending_clarification" &&
        row.sent_question_id === created.plan.plan_id,
    );
    const originalAsr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_pending_unclear_refuse",
    );
    const rejected = (after.pending_answer_resolution?.rejected_items ?? []).find(
      (row) =>
        row.item_id === created.item.item_id &&
        row.source_turn_id === created.item.source_turn_id,
    );
    if (
      refused.constructor_error ||
      isActivePendingAnswerResolution(after.pending_answer_resolution) ||
      originalAsr?.turn_kind !== "final_review_update" ||
      originalAsr.raw_user_statement !== unclearStatement ||
      !rejected
    ) {
      throw new Error(
        `unclear_refuse_terminal_evidence_missing:${JSON.stringify({
          constructor_error: refused.constructor_error,
          persist_error: refused.persist_error,
          pending_active: isActivePendingAnswerResolution(after.pending_answer_resolution),
          original_asr_kind: originalAsr?.turn_kind ?? null,
          rejected: rejected ?? null,
          clarification_turns: clarificationAsrs.map((row) => row.source_turn_id),
        })}`,
      );
    }
    assert.equal(clarificationAsrs.length, 2);
    assert.equal(clarificationAsrs[0]?.source_turn_id, "turn_r3c_pending_unclear_refuse_first");
    assert.equal(clarificationAsrs[1]?.source_turn_id, "turn_r3c_pending_unclear_refuse_second");
    assert.equal(clarificationAsrs[1]?.raw_user_statement, refuseStatement);
    assert.equal(rejected.rejected_at_turn_id, "turn_r3c_pending_unclear_refuse_second");
    assert.notEqual(rejected.rejected_at_turn_id, clarificationAsrs[0]?.source_turn_id);
    assert.equal(rejected.terminal_reason ?? "refused", "refused");
    assert.equal(knownFactsFromTurn(after, "turn_r3c_pending_unclear_refuse").length, 0);
    assert.deepEqual(
      (after.decision_context?.reality_facts ?? []).filter(
        (row) => row.source_turn_id === "turn_r3c_pending_unclear_refuse",
      ),
      beforeFacts.filter((row) => row.source_turn_id === "turn_r3c_pending_unclear_refuse"),
    );
    if (!sessionReadyForFinalConfirm(after) || after.decision_understanding?.last_sent_question) {
      throw new Error(
        `unclear_refuse_not_at_legal_stop:${JSON.stringify({
          ready: sessionReadyForFinalConfirm(after),
          last_sent: after.decision_understanding?.last_sent_question ?? null,
          verdict: after.decision_understanding?.readiness.verdict ?? null,
        })}`,
      );
    }
    const recovered = created.controller.buildFinalReview(after);
    if (!recovered.ok) {
      throw new Error(
        `unclear_refuse_recovery_blocked:${recovered.reason}:${JSON.stringify({
          rejected_at_turn_id: rejected.rejected_at_turn_id,
          first_clarification_turn_id: clarificationAsrs[0]?.source_turn_id ?? null,
          known_facts: knownFactsFromTurn(after, "turn_r3c_pending_unclear_refuse"),
        })}`,
      );
    }
    assert.equal(recovered.review.confirmable, true);
    const oldClick = await created.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: created.snapshot.session_id,
        review_id: created.built.review.review_id,
        review_revision: created.built.review.review_revision,
      },
      loadSession: () => after,
    });
    assert.equal(oldClick.ok, false);
    assertNoSideEffects(after, "pending_unclear_refuse");
  });

  await check("c_pending_unclear_then_unclear_after_retries_recovers_same_controller", async () => {
    const unclearStatement =
      "A temporary assignment in Austin might also be possible, but I am not sure.";
    const created = await createVagueCPending({
      sessionId: "sess_r3c_pending_unclear_retries",
      sourceTurnId: "turn_r3c_pending_unclear_retries",
      statement: unclearStatement,
    });
    const beforeFacts = cloneJson(created.pendingUpdate.session.decision_context?.reality_facts ?? []);
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: created.pendingUpdate.session,
      plan: created.plan,
      turnId: "turn_r3c_pending_unclear_retries_send",
      assistantTurnId: "asst_r3c_pending_unclear_retries_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    if (!attached.attached) {
      throw new Error(
        `unclear_retries_clarification_send_blocked:${JSON.stringify({
          block_reason: attached.block_reason ?? null,
          plan_id: created.plan.plan_id,
        })}`,
      );
    }
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const firstUnclearStatement = "I am still not sure whether that Austin assignment is available.";
    const firstUnclear = await fixture.captureLightSpecialOrdinary({
      label: "r3c_pending_unclear_retries_first",
      session: finalized,
      statement: firstUnclearStatement,
      sourceTurnId: "turn_r3c_pending_unclear_retries_first",
      locale: "en",
      persist: created.store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: firstUnclearStatement,
          locale: "en",
          classification: "vague_answer",
          protectionKind: "valid_uncertain",
          changes: [],
          unresolvedAspects: [firstUnclearStatement],
          pending_answer_resolution: {
            item_id: created.item.item_id,
            source_turn_id: created.item.source_turn_id,
            resolution: "unclear",
            role_code: null,
            evidence_summary: firstUnclearStatement,
          },
        }),
    });
    const afterFirst = firstUnclear.session ?? finalized;
    const firstItem = afterFirst.pending_answer_resolution?.unresolved_items.find(
      (row) => row.item_id === created.item.item_id,
    );
    const firstAsr = (afterFirst.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_pending_unclear_retries_first",
    );
    if (
      firstUnclear.constructor_error ||
      !isActivePendingAnswerResolution(afterFirst.pending_answer_resolution) ||
      !firstItem ||
      !firstAsr
    ) {
      throw new Error(
        `unclear_retries_first_retry_missing:${JSON.stringify({
          constructor_error: firstUnclear.constructor_error,
          persist_error: firstUnclear.persist_error,
          pending_active: isActivePendingAnswerResolution(afterFirst.pending_answer_resolution),
          attempts: firstItem?.attempts ?? null,
          first_asr: firstAsr ?? null,
        })}`,
      );
    }
    assert.equal(firstAsr.turn_kind, "pending_clarification");
    assert.equal(firstAsr.sent_question_id, created.plan.plan_id);
    assert.equal(firstItem.attempts ?? 0, 1);
    assert.equal(
      afterFirst.pending_answer_resolution?.clarification_plan_id ??
        afterFirst.pending_answer_resolution?.clarification_plan?.plan_id,
      created.plan.plan_id,
    );
    assert.equal(
      afterFirst.decision_understanding?.last_sent_question?.plan_id ?? null,
      created.plan.plan_id,
    );
    const heldAfterFirst = created.controller.buildFinalReview(afterFirst);
    assert.equal(heldAfterFirst.ok, false);

    const secondUnclearStatement = "I still cannot tell whether that Austin assignment is available.";
    const secondUnclear = await fixture.captureLightSpecialOrdinary({
      label: "r3c_pending_unclear_retries_second",
      session: afterFirst,
      statement: secondUnclearStatement,
      sourceTurnId: "turn_r3c_pending_unclear_retries_second",
      locale: "en",
      persist: created.store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: secondUnclearStatement,
          locale: "en",
          classification: "vague_answer",
          protectionKind: "valid_uncertain",
          changes: [],
          unresolvedAspects: [secondUnclearStatement],
          pending_answer_resolution: {
            item_id: created.item.item_id,
            source_turn_id: created.item.source_turn_id,
            resolution: "unclear",
            role_code: null,
            evidence_summary: secondUnclearStatement,
          },
        }),
    });
    const after = secondUnclear.session ?? afterFirst;
    const clarificationAsrs = (after.intake_answer_sources ?? []).filter(
      (row) =>
        row.turn_kind === "pending_clarification" &&
        row.sent_question_id === created.plan.plan_id,
    );
    const originalAsr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === "turn_r3c_pending_unclear_retries",
    );
    const rejected = (after.pending_answer_resolution?.rejected_items ?? []).find(
      (row) =>
        row.item_id === created.item.item_id &&
        row.source_turn_id === created.item.source_turn_id,
    );
    if (
      secondUnclear.constructor_error ||
      isActivePendingAnswerResolution(after.pending_answer_resolution) ||
      originalAsr?.turn_kind !== "final_review_update" ||
      originalAsr.raw_user_statement !== unclearStatement ||
      !rejected
    ) {
      throw new Error(
        `unclear_retries_terminal_evidence_missing:${JSON.stringify({
          constructor_error: secondUnclear.constructor_error,
          persist_error: secondUnclear.persist_error,
          pending_active: isActivePendingAnswerResolution(after.pending_answer_resolution),
          original_asr_kind: originalAsr?.turn_kind ?? null,
          rejected: rejected ?? null,
          clarification_turns: clarificationAsrs.map((row) => row.source_turn_id),
        })}`,
      );
    }
    assert.equal(clarificationAsrs.length, 2);
    assert.equal(clarificationAsrs[0]?.source_turn_id, "turn_r3c_pending_unclear_retries_first");
    assert.equal(clarificationAsrs[1]?.source_turn_id, "turn_r3c_pending_unclear_retries_second");
    assert.equal(clarificationAsrs[1]?.raw_user_statement, secondUnclearStatement);
    assert.equal(rejected.rejected_at_turn_id, "turn_r3c_pending_unclear_retries_second");
    assert.notEqual(rejected.rejected_at_turn_id, clarificationAsrs[0]?.source_turn_id);
    assert.equal(rejected.terminal_reason, "unclear_after_retries");
    assert.equal(knownFactsFromTurn(after, "turn_r3c_pending_unclear_retries").length, 0);
    assert.deepEqual(
      (after.decision_context?.reality_facts ?? []).filter(
        (row) => row.source_turn_id === "turn_r3c_pending_unclear_retries",
      ),
      beforeFacts.filter((row) => row.source_turn_id === "turn_r3c_pending_unclear_retries"),
    );
    if (!sessionReadyForFinalConfirm(after) || after.decision_understanding?.last_sent_question) {
      throw new Error(
        `unclear_retries_not_at_legal_stop:${JSON.stringify({
          ready: sessionReadyForFinalConfirm(after),
          last_sent: after.decision_understanding?.last_sent_question ?? null,
          verdict: after.decision_understanding?.readiness.verdict ?? null,
        })}`,
      );
    }
    const recovered = created.controller.buildFinalReview(after);
    if (!recovered.ok) {
      throw new Error(
        `unclear_retries_recovery_blocked:${recovered.reason}:${JSON.stringify({
          rejected_at_turn_id: rejected.rejected_at_turn_id,
          first_clarification_turn_id: clarificationAsrs[0]?.source_turn_id ?? null,
          terminal_reason: rejected.terminal_reason ?? null,
          known_facts: knownFactsFromTurn(after, "turn_r3c_pending_unclear_retries"),
        })}`,
      );
    }
    assert.equal(recovered.review.confirmable, true);
    const oldClick = await created.controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: created.snapshot.session_id,
        review_id: created.built.review.review_id,
        review_revision: created.built.review.review_revision,
      },
      loadSession: () => after,
    });
    assert.equal(oldClick.ok, false);
    assertNoSideEffects(after, "pending_unclear_retries");
  });

  await check("pending_control_new_evidence_unrelated_source_blocks_recovery", async () => {
    const group = await optionStopController("sess_r3c_pending_control_source_tamper");
    const quoteA = "Staying in Chicago is still an available option.";
    const quoteB = "A temporary assignment in Austin might also be possible, but I am not sure.";
    const statement = `${quoteA} ${quoteB}`;
    const offsetsA = fixture.quoteOffsetsAgainstTrimmed(statement, quoteA);
    const began = group.controller.beginFinalReviewUpdate(group.snapshot);
    assert.equal(began.ok, true);
    const inbound = fixture.appendUserAuthoredMessage(group.snapshot, {
      statement,
      sourceTurnId: "turn_r3c_pending_control_source_tamper",
    });
    const controlUpdate = await group.controller.completeFinalReviewUpdate({
      session: inbound,
      statement,
      source_turn_id: "turn_r3c_pending_control_source_tamper",
      locale: "en",
      operation_id: began.ok ? began.operation_id : 0,
      interpret: ({ request }) =>
        interpretFromSynthetic({
          request,
          statement,
          locale: "en",
          classification: "partial_answer",
          protectionKind: "valid_uncertain",
          changes: [
            {
              kind: "reality_fact",
              source_quote: quoteA,
              role_code_hint: group.source.role_code,
              certainty: "explicit",
              text: quoteA,
              ...offsetsA,
            },
          ],
          unresolvedAspects: [
            "Whether a temporary assignment in Austin is actually available remains unclear.",
          ],
        }),
    });
    assert.equal(controlUpdate.ok, true, controlUpdate.ok ? "" : controlUpdate.reason);
    if (!controlUpdate.ok) throw new Error(controlUpdate.reason);
    const control = controlUpdate.session.pending_intake_control;
    const controlItem = control?.items.find(
      (row) => row.status === "pending" || row.status === "uncertain",
    );
    if (
      !isActivePendingIntakeControl(control) ||
      !controlItem ||
      isActivePendingAnswerResolution(controlUpdate.session.pending_answer_resolution)
    ) {
      throw new Error(
        `pending_control_source_tamper_unavailable:${JSON.stringify({
          pending_answer: isActivePendingAnswerResolution(
            controlUpdate.session.pending_answer_resolution,
          ),
          pending_control: isActivePendingIntakeControl(control),
          control_items: control?.items ?? [],
        })}`,
      );
    }
    const existingFactIds = new Set(
      (controlUpdate.session.decision_context?.reality_facts ?? []).map((row) => row.fact_id),
    );
    const existingConstraintIds = new Set(
      (controlUpdate.session.decision_context?.constraints ?? []).map((row) => row.constraint_id),
    );
    const controlPlan = control!.clarification_plan;
    if (!controlPlan) throw new Error("pending_control_source_tamper_plan_missing");
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: controlUpdate.session,
      plan: controlPlan,
      turnId: "turn_r3c_pending_control_source_tamper_send",
      assistantTurnId: "asst_r3c_pending_control_source_tamper_send",
      locale: "en",
      now: fixture.DI21_SYNTH_NOW,
    });
    if (!attached.attached) {
      throw new Error(
        `pending_control_source_tamper_send_blocked:${JSON.stringify({
          block_reason: attached.block_reason ?? null,
          plan_id: controlPlan.plan_id,
        })}`,
      );
    }
    const finalized = finalizeClarificationClaimsForDurableCommit(
      attached.session,
      fixture.DI21_SYNTH_NOW,
    );
    const role =
      attached.session.decision_understanding?.last_sent_question?.fact_role_codes?.[0] ??
      controlItem.authorized_role_codes[0];
    if (!role) throw new Error("pending_control_source_tamper_role_missing");
    const clarifyStatement = "The temporary Austin assignment is definitely available.";
    const bound = await fixture.captureLightSpecialOrdinary({
      label: "r3c_pending_control_source_tamper",
      session: finalized,
      statement: clarifyStatement,
      sourceTurnId: "turn_r3c_pending_control_source_tamper_clarify",
      locale: "en",
      persist: group.store.persist,
      injectOutput: ({ request }) =>
        fixture.syntheticLightSpecialOutput({
          request,
          statement: clarifyStatement,
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          changes: [
            {
              kind: "reality_fact",
              source_quote: clarifyStatement,
              role_code_hint: role,
              certainty: "explicit",
              text: clarifyStatement,
            },
          ],
        }),
    });
    const after = bound.session;
    const resolvedItem = after?.pending_intake_control?.items.find(
      (row) => row.item_id === controlItem.item_id,
    );
    if (
      bound.constructor_error ||
      !after ||
      isActivePendingIntakeControl(after.pending_intake_control) ||
      isActivePendingAnswerResolution(after.pending_answer_resolution) ||
      resolvedItem?.status !== "clarified"
    ) {
      throw new Error(
        `pending_control_source_tamper_resolution_blocked:${JSON.stringify({
          constructor_error: bound.constructor_error,
          persist_error: bound.persist_error,
          pending_control: isActivePendingIntakeControl(after?.pending_intake_control),
          pending_answer: isActivePendingAnswerResolution(after?.pending_answer_resolution),
          resolved_status: resolvedItem?.status ?? null,
        })}`,
      );
    }
    const processingTurnId = "turn_r3c_pending_control_source_tamper_clarify";
    const followUpAsr = (after.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === processingTurnId,
    );
    if (!followUpAsr) throw new Error("pending_control_source_tamper_follow_up_asr_missing");
    assert.equal(followUpAsr.turn_kind, "intake_control_follow_up");
    assert.equal(followUpAsr.sent_question_id, controlPlan.plan_id);
    assert.equal(after.pending_intake_control?.last_resolved_turn_id, processingTurnId);
    const newFacts = (after.decision_context?.reality_facts ?? []).filter(
      (row) => !existingFactIds.has(row.fact_id),
    );
    const newConstraints = (after.decision_context?.constraints ?? []).filter(
      (row) => !existingConstraintIds.has(row.constraint_id),
    );
    if (newFacts.length + newConstraints.length < 1) {
      throw new Error(
        `pending_control_source_tamper_new_evidence_missing:${JSON.stringify({
          new_facts: newFacts,
          new_constraints: newConstraints,
        })}`,
      );
    }
    assert.equal(
      newFacts.every((row) => row.source_turn_id === processingTurnId),
      true,
    );
    assert.equal(
      newConstraints.every((row) => row.source_turn_id === processingTurnId),
      true,
    );
    if (!sessionReadyForFinalConfirm(after) || after.decision_understanding?.last_sent_question) {
      throw new Error(
        `pending_control_source_tamper_not_at_legal_stop:${JSON.stringify({
          ready: sessionReadyForFinalConfirm(after),
          last_sent: after.decision_understanding?.last_sent_question ?? null,
        })}`,
      );
    }
    const unrelatedTurn = (after.intake_answer_sources ?? []).find(
      (row) =>
        row.source_turn_id !== processingTurnId &&
        row.source_turn_id !== "turn_r3c_pending_control_source_tamper",
    );
    if (!unrelatedTurn) {
      throw new Error(
        `pending_control_source_tamper_unrelated_turn_missing:${JSON.stringify({
          asr_turns: (after.intake_answer_sources ?? []).map((row) => row.source_turn_id),
        })}`,
      );
    }
    const tampered = cloneJson(after);
    for (const fact of tampered.decision_context?.reality_facts ?? []) {
      if (!existingFactIds.has(fact.fact_id)) fact.source_turn_id = unrelatedTurn.source_turn_id;
    }
    for (const constraint of tampered.decision_context?.constraints ?? []) {
      if (!existingConstraintIds.has(constraint.constraint_id)) {
        constraint.source_turn_id = unrelatedTurn.source_turn_id;
      }
    }
    const tamperedNewFacts = (tampered.decision_context?.reality_facts ?? []).filter(
      (row) => !existingFactIds.has(row.fact_id),
    );
    const tamperedNewConstraints = (tampered.decision_context?.constraints ?? []).filter(
      (row) => !existingConstraintIds.has(row.constraint_id),
    );
    assert.deepEqual(
      tamperedNewFacts.map((row) => row.fact_id).sort(),
      newFacts.map((row) => row.fact_id).sort(),
    );
    assert.deepEqual(
      tamperedNewConstraints.map((row) => row.constraint_id).sort(),
      newConstraints.map((row) => row.constraint_id).sort(),
    );
    assert.equal(
      tamperedNewFacts.every((row) => row.source_turn_id === unrelatedTurn.source_turn_id),
      true,
    );
    assert.equal(
      tamperedNewConstraints.every((row) => row.source_turn_id === unrelatedTurn.source_turn_id),
      true,
    );
    const tamperedAsr = (tampered.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === processingTurnId,
    );
    assert.equal(tamperedAsr?.turn_kind, "intake_control_follow_up");
    assert.equal(tamperedAsr?.sent_question_id, controlPlan.plan_id);
    assert.equal(tampered.pending_intake_control?.last_resolved_turn_id, processingTurnId);
    assert.equal(
      tampered.pending_intake_control?.items.find((row) => row.item_id === controlItem.item_id)
        ?.status,
      "clarified",
    );
    if (
      !sessionReadyForFinalConfirm(tampered) ||
      tampered.decision_understanding?.last_sent_question
    ) {
      throw new Error(
        `pending_control_source_tamper_clone_not_at_legal_stop:${JSON.stringify({
          ready: sessionReadyForFinalConfirm(tampered),
          last_sent: tampered.decision_understanding?.last_sent_question ?? null,
        })}`,
      );
    }
    const blocked = group.controller.buildFinalReview(tampered);
    assert.equal(blocked.ok, false);
    const staleRebuild = group.controller.buildFinalReview(group.snapshot);
    if (staleRebuild.ok) {
      assert.equal(staleRebuild.review.confirmable, false);
    } else {
      assert.equal(staleRebuild.ok, false);
    }
    const recovered = group.controller.buildFinalReview(after);
    if (!recovered.ok) {
      throw new Error(
        `pending_control_source_tamper_original_recovery_blocked:${recovered.reason}:${JSON.stringify({
          resolved_status: resolvedItem?.status ?? null,
          processing_turn_id: processingTurnId,
          new_fact_ids: newFacts.map((row) => row.fact_id),
        })}`,
      );
    }
    assert.equal(recovered.review.confirmable, true);
    assertNoSideEffects(after, "pending_control_source_tamper");
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
