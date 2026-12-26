/**
 * DI21 R3-D2/D3 — latest-summary click confirmation, legal promotion, in-memory
 * freeze, and freeze-bound report handoff.
 *
 * Wraps the existing C final-review controller, confirmation-event authority, and
 * sufficiency freeze wire. D3 hands a real D2 freeze to the existing report
 * snapshot interfaces. Does not invent a fact ledger, call models, generate
 * reports, or persist to production storage. Production barrels must not import this.
 */

import {
  appendConfirmationEventWithProvenance,
  assertAuthoritativeConfirmationEvent,
  deriveUserConfirmedFromEvents,
  isConfirmationEventError,
  makeFactConfirmEventId,
  validateUserConfirmationAction,
  type ConfirmationEvent,
} from "@/lib/poju/decision-context/confirmation-event";
import { computeContentHash } from "@/lib/poju/decision-context/content-hash";
import { isLegalFactCombination } from "@/lib/poju/decision-context/fact-combination";
import { reaggregateDirsOnSession } from "@/lib/poju/decision-context/na-validation-from-session";
import {
  applySufficiencyFreezeToSession,
  type FreezeWireResult,
} from "@/lib/poju/decision-context/production-freeze-wire";
import { evaluateDecisionSufficiency } from "@/lib/poju/decision-context/stop-criteria";
import type {
  Constraint,
  DecisionContext,
  DecisionContextBinding,
  RealityFact,
} from "@/lib/poju/decision-context/types";
import type { POJUSessionState } from "@/lib/poju/types";
import {
  M22_REPORT_SCHEMA_VERSION,
  M22_SNAPSHOT_SCHEMA_VERSION,
  FreezeBoundReportError,
  buildReportIdempotencyKey,
  createFrozenReportSnapshot,
  deepFreezeValue,
  freezeIdFromBinding,
  loadAuthoritativeFreeze,
  reportBindingFromSnapshot,
  verifyFrozenSnapshot,
  type FrozenReportSnapshot,
  type ReportBinding,
} from "./freeze-bound-report";
import { resolveAwaitingConflictClarificationTarget } from "./conflict-clarification-primary";
import {
  evaluateDesiredOutcomeGate,
  evaluateProblemUnderstandingGate,
} from "./intake-layer-gates";
import { inspectIntakeProtectionGate, readIntakeProtection } from "./intake-protection";
import {
  createLightInterviewFinalReviewController,
  type FinalReviewConfirmEvent,
  type FinalReviewInterpret,
  type FinalReviewPersist,
  type FinalReviewProjection,
} from "./light-interview-final-review";
import {
  inspectLightInterviewDeliveryReadiness,
  type LightInterviewConfirmableTarget,
  type LightInterviewDeliveryReadiness,
} from "./light-interview-delivery-readiness";
import { isActivePendingAnswerResolution } from "./pending-answer-resolution";
import { isActivePendingIntakeControl } from "./pending-intake-control";
import { lightInterviewFactHasBeenCorrected } from "./light-interview";
import {
  findValidatedVolunteeredBinding,
  isGenuineOpeningDecisionQuestionSeed,
  validateLightInterviewD1CorrectionInheritance,
} from "./light-interview-evidence";
import { refreshDecisionUnderstanding } from "./understanding-state";
import type { AnswerSourceRecord } from "./types";

export const LIGHT_INTERVIEW_FREEZE_HANDOFF_VERSION =
  "di21_r3d2_light_interview_freeze_handoff_v1" as const;

export type LightInterviewFreezeHandoffPersist = FinalReviewPersist;

export type D2DisplayedEvidenceBinding = {
  kind: "reality_fact" | "constraint";
  id: string;
  source_turn_id: string | null;
  statement: string;
  status: string;
  verification_level: string;
  user_confirmed: boolean;
  classification: string;
  current: boolean;
};

export type D2ImmutableEvidenceSnapshot = {
  session_id: string;
  review_id: string;
  review_revision: number;
  context_id: string;
  context_version: number;
  blueprint_id: string;
  blueprint_version: number;
  understanding_id: string;
  decision_question: string | null;
  desired_outcome: string | null;
  information_boundaries: string[];
  displayed: D2DisplayedEvidenceBinding[];
  asr: Array<{
    source_turn_id: string;
    raw_user_statement: string;
    authorized_role_codes: string[];
    volunteered_bindings: AnswerSourceRecord["volunteered_bindings"];
  }>;
};

export type D2HandoffFailure = {
  ok: false;
  reason: string;
  session: POJUSessionState;
  detail?: unknown;
};

export type D2SummaryBuildResult =
  | {
      ok: true;
      review: FinalReviewProjection;
      session: POJUSessionState;
      snapshot: D2ImmutableEvidenceSnapshot;
      readiness: LightInterviewDeliveryReadiness;
    }
  | D2HandoffFailure;

export type D2ConfirmClickEvent = FinalReviewConfirmEvent & {
  confirmation_action_id: string;
  occurred_at: string;
};

export type D2ConfirmSuccess = {
  ok: true;
  session: POJUSessionState;
  review: FinalReviewProjection;
  confirmation_events: ConfirmationEvent[];
  promoted_fact_ids: string[];
  promoted_constraint_ids: string[];
  sufficiency: ReturnType<typeof evaluateDecisionSufficiency>;
  freeze: FreezeWireResult;
};

export type D3ReportHandoffSuccess = {
  ok: true;
  snapshot: FrozenReportSnapshot;
  binding: ReportBinding;
  idempotency_key: string;
};

export type D3ReportHandoffFailure = {
  ok: false;
  reason: string;
};

export type D3ReportHandoffResult = D3ReportHandoffSuccess | D3ReportHandoffFailure;

type D3HandoffAuthority = {
  session_id: string;
  review_id: string;
  review_revision: number;
  confirmation_action_id: string;
  binding: DecisionContextBinding;
  expected_freeze: POJUSessionState;
  evidence_fingerprint: string;
};

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function refreshLoadedSession(session: POJUSessionState, now: string): POJUSessionState {
  if (!session.decision_context || !session.decision_blueprint) return session;
  return refreshDecisionUnderstanding(session, { now });
}

function fail(
  reason: string,
  session: POJUSessionState,
  detail?: unknown,
): D2HandoffFailure {
  return detail === undefined
    ? { ok: false, reason, session }
    : { ok: false, reason, session, detail };
}

function identityMismatch(session: POJUSessionState): string | null {
  const dc = session.decision_context;
  const blueprint = session.decision_blueprint;
  const understanding = session.decision_understanding;
  if (!dc || dc.status !== "draft") return "dc_not_draft";
  if (!blueprint) return "blueprint_missing";
  if (!understanding) return "understanding_missing";
  if (blueprint.session_id !== session.session_id) return "blueprint_session_mismatch";
  if (blueprint.context_id !== dc.context_id) return "blueprint_context_mismatch";
  if (understanding.session_id !== session.session_id) {
    return "understanding_session_mismatch";
  }
  if (understanding.context_id !== dc.context_id) {
    return "understanding_context_mismatch";
  }
  if (understanding.context_version !== dc.version) {
    return "understanding_context_version_mismatch";
  }
  if (understanding.blueprint_version !== blueprint.blueprint_version) {
    return "understanding_blueprint_version_mismatch";
  }
  return null;
}

function liveBlock(session: POJUSessionState, nowMs: number): string | null {
  if (isActivePendingAnswerResolution(session.pending_answer_resolution)) {
    return "pending_answer";
  }
  if (isActivePendingIntakeControl(session.pending_intake_control)) {
    return "pending_control";
  }
  if (resolveAwaitingConflictClarificationTarget(session)) {
    return "conflict_clarification";
  }
  if (!Number.isFinite(nowMs)) return "invalid_clock";
  const gate = inspectIntakeProtectionGate(readIntakeProtection(session), nowMs);
  if (gate.block_model) return `protection_${gate.action}`;
  if (session.decision_understanding?.next_question_plan) {
    return "pending_question_plan";
  }
  return null;
}

function displayedBindings(review: FinalReviewProjection): D2DisplayedEvidenceBinding[] {
  const refs = new Map(
    review.evidence_refs.map((row) => [`${row.kind}:${row.id}`, row] as const),
  );
  const displayed: D2DisplayedEvidenceBinding[] = [];
  for (const detail of review.key_details) {
    for (let i = 0; i < detail.evidence_ids.length; i += 1) {
      const id = detail.evidence_ids[i]!;
      const fact = refs.get(`reality_fact:${id}`);
      const constraint = refs.get(`constraint:${id}`);
      const ref = fact ?? constraint;
      if (!ref) continue;
      displayed.push({
        kind: ref.kind,
        id: ref.id,
        source_turn_id: ref.source_turn_id,
        statement: detail.display_text,
        status: ref.status,
        verification_level: ref.verification_level,
        user_confirmed: ref.user_confirmed,
        classification: detail.classifications[i] ?? ref.classification,
        current: ref.current,
      });
    }
  }
  return displayed;
}

export function d2AuthoritativeEvidenceFingerprint(session: POJUSessionState): string {
  const dc = session.decision_context;
  return JSON.stringify({
    session_id: session.session_id,
    session_revision: session.session_revision ?? null,
    context_id: dc?.context_id ?? null,
    context_version: dc?.version ?? null,
    dc_status: dc?.status ?? null,
    definition: dc?.definition ?? null,
    information_boundaries: [...(dc?.information_boundaries ?? [])],
    facts: (dc?.reality_facts ?? []).map((fact) => ({
      fact_id: fact.fact_id,
      statement: fact.statement,
      status: fact.status,
      verification_level: fact.verification_level,
      source_turn_id: fact.source_turn_id ?? null,
      user_confirmed: fact.user_confirmed === true,
      fact_roles: [...(fact.fact_roles ?? [])],
      related_dir_ids: [...(fact.related_dir_ids ?? [])],
      corrects_fact_ids: [...(fact.corrects_fact_ids ?? [])],
    })),
    constraints: (dc?.constraints ?? []).map((constraint) => ({
      constraint_id: constraint.constraint_id,
      statement: constraint.statement,
      status: constraint.status,
      verification_level: constraint.verification_level,
      source_turn_id: constraint.source_turn_id ?? null,
      user_confirmed: constraint.user_confirmed === true,
      related_dir_ids: [...(constraint.related_dir_ids ?? [])],
    })),
    asr: (session.intake_answer_sources ?? []).map((row) => ({
      source_turn_id: row.source_turn_id,
      sent_question_id: row.sent_question_id,
      sent_question_text: row.sent_question_text,
      raw_user_statement: row.raw_user_statement,
      authorized_need_ids: [...(row.authorized_need_ids ?? [])],
      authorized_dir_ids: [...(row.authorized_dir_ids ?? [])],
      authorized_ddr_ids: [...(row.authorized_ddr_ids ?? [])],
      authorized_role_codes: [...(row.authorized_role_codes ?? [])],
      volunteered_bindings: row.volunteered_bindings ?? [],
      turn_kind: row.turn_kind ?? null,
      final_review_update: row.final_review_update ?? null,
      interpretation: row.interpretation ?? null,
    })),
    messages: (session.messages ?? [])
      .filter((message) => message.role === "user" && !message.is_rejected)
      .map((message) => ({
        id: typeof message.client_id === "string" ? message.client_id : null,
        text: String(message.content ?? ""),
      })),
  });
}

function classificationOf(row: {
  status: string;
  verification_level: string;
  user_confirmed: boolean;
}): string {
  if (row.status === "unknown") return "unknown";
  if (row.status === "declined") return "declined";
  if (row.status === "not_applicable") return "not_applicable";
  if (row.verification_level === "independently_verified") return "independently_verified";
  if (row.verification_level === "user_estimate") return "user_estimate";
  if (row.user_confirmed || row.status === "confirmed") return "user_confirmed";
  if (row.verification_level === "user_asserted") return "user_asserted";
  return "unverified";
}

function selectedFactIdFromClarifiedConflict(
  conflict: DecisionContext["conflicts"][number],
): string | null {
  if (conflict.state !== "clarified") return null;
  if (conflict.user_confirmation !== true) return null;
  if (!conflict.resolution) return null;
  try {
    const parsed = JSON.parse(conflict.resolution) as { selected_fact_id?: unknown };
    const selected = parsed.selected_fact_id;
    if (typeof selected !== "string" || !selected) return null;
    if (!(conflict.fact_ids ?? []).includes(selected)) return null;
    return selected;
  } catch {
    return null;
  }
}

function liveFactCurrent(dc: DecisionContext, fact: RealityFact): boolean {
  if (fact.status === "not_applicable") return false;
  if (lightInterviewFactHasBeenCorrected(dc, fact.fact_id)) return false;
  for (const conflict of dc.conflicts) {
    if (!(conflict.fact_ids ?? []).includes(fact.fact_id)) continue;
    if (conflict.state !== "clarified") continue;
    const selected = selectedFactIdFromClarifiedConflict(conflict);
    if (!selected || selected !== fact.fact_id) return false;
  }
  return true;
}

function liveDesiredOutcomeText(session: POJUSessionState): string | null {
  const dc = session.decision_context;
  if (!dc) return null;
  const defined = (dc.definition.desired_outcome ?? "").trim();
  if (defined) return defined;
  const supporting = new Set(evaluateDesiredOutcomeGate(dc).supporting_fact_ids);
  const fact = dc.reality_facts.find(
    (row) =>
      supporting.has(row.fact_id) &&
      liveFactCurrent(dc, row) &&
      row.status !== "unknown" &&
      row.status !== "declined" &&
      ((row.related_dir_ids ?? []).includes("DIR-DEF-OUTCOME") ||
        (row.fact_roles ?? []).includes("desired_outcome")),
  );
  return fact?.statement?.trim() || null;
}

function liveInformationBoundaries(session: POJUSessionState): string[] {
  const dc = session.decision_context;
  if (!dc) return [];
  const out: string[] = [...(dc.information_boundaries ?? [])];
  for (const fact of dc.reality_facts) {
    if (!liveFactCurrent(dc, fact)) continue;
    const classification = classificationOf({
      status: fact.status,
      verification_level: fact.verification_level,
      user_confirmed: fact.user_confirmed === true,
    });
    if (classification === "unknown" || classification === "declined") {
      out.push(`${classification}:${fact.fact_id}`);
    }
  }
  for (const constraint of dc.constraints) {
    const current =
      constraint.status !== "not_applicable" && constraint.status !== "declined";
    if (!current) continue;
    const classification = classificationOf({
      status: constraint.status,
      verification_level: constraint.verification_level,
      user_confirmed: constraint.user_confirmed === true,
    });
    if (classification === "unknown" || classification === "declined") {
      out.push(`${classification}:${constraint.constraint_id}`);
    }
  }
  if (!liveDesiredOutcomeText(session)) out.push("desired_outcome_unspecified");
  if (!(dc.definition.decision_question ?? "").trim()) {
    out.push("decision_question_unspecified");
  }
  return [...new Set(out)];
}

function liveDisplayedBindings(session: POJUSessionState): D2DisplayedEvidenceBinding[] {
  const dc = session.decision_context;
  if (!dc) return [];
  const currentRows: D2DisplayedEvidenceBinding[] = [];
  for (const fact of dc.reality_facts) {
    const current = liveFactCurrent(dc, fact);
    if (!current) continue;
    currentRows.push({
      kind: "reality_fact",
      id: fact.fact_id,
      source_turn_id: fact.source_turn_id ?? null,
      statement: fact.statement,
      status: fact.status,
      verification_level: fact.verification_level,
      user_confirmed: fact.user_confirmed === true,
      classification: classificationOf({
        status: fact.status,
        verification_level: fact.verification_level,
        user_confirmed: fact.user_confirmed === true,
      }),
      current: true,
    });
  }
  for (const constraint of dc.constraints) {
    const current =
      constraint.status !== "not_applicable" && constraint.status !== "declined";
    if (!current) continue;
    currentRows.push({
      kind: "constraint",
      id: constraint.constraint_id,
      source_turn_id: constraint.source_turn_id ?? null,
      statement: constraint.statement,
      status: constraint.status,
      verification_level: constraint.verification_level,
      user_confirmed: constraint.user_confirmed === true,
      classification: classificationOf({
        status: constraint.status,
        verification_level: constraint.verification_level,
        user_confirmed: constraint.user_confirmed === true,
      }),
      current: true,
    });
  }
  const groups = new Map<string, D2DisplayedEvidenceBinding[]>();
  for (const row of currentRows) {
    const existing = groups.get(row.statement);
    if (!existing) groups.set(row.statement, [row]);
    else existing.push(row);
  }
  return [...groups.values()].flat();
}

function asrBindings(session: POJUSessionState): D2ImmutableEvidenceSnapshot["asr"] {
  return (session.intake_answer_sources ?? []).map((row) => ({
    source_turn_id: row.source_turn_id,
    raw_user_statement: row.raw_user_statement,
    authorized_role_codes: [...(row.authorized_role_codes ?? [])],
    volunteered_bindings: cloneJson(row.volunteered_bindings ?? []),
  }));
}

function snapshotFromReview(
  session: POJUSessionState,
  review: FinalReviewProjection,
): D2ImmutableEvidenceSnapshot {
  return {
    session_id: session.session_id,
    review_id: review.review_id,
    review_revision: review.review_revision,
    context_id: review.context_id,
    context_version: review.context_version,
    blueprint_id: review.blueprint_id,
    blueprint_version: review.blueprint_version,
    understanding_id: review.understanding_id,
    decision_question: review.decision_question,
    desired_outcome: review.desired_outcome,
    information_boundaries: [...review.information_boundaries],
    displayed: displayedBindings(review),
    asr: asrBindings(session),
  };
}

function liveSnapshotFromSession(
  session: POJUSessionState,
  review: FinalReviewProjection,
): D2ImmutableEvidenceSnapshot {
  const dc = session.decision_context;
  return {
    session_id: session.session_id,
    review_id: review.review_id,
    review_revision: review.review_revision,
    context_id: dc?.context_id ?? review.context_id,
    context_version: dc?.version ?? review.context_version,
    blueprint_id: session.decision_blueprint?.blueprint_id ?? review.blueprint_id,
    blueprint_version:
      session.decision_blueprint?.blueprint_version ?? review.blueprint_version,
    understanding_id: session.decision_understanding?.understanding_id ?? review.understanding_id,
    decision_question: (dc?.definition.decision_question ?? "").trim() || null,
    desired_outcome: review.desired_outcome,
    information_boundaries: liveInformationBoundaries(session),
    displayed: liveDisplayedBindings(session),
    asr: asrBindings(session),
  };
}

function snapshotsEqual(
  left: D2ImmutableEvidenceSnapshot,
  right: D2ImmutableEvidenceSnapshot,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export async function inspectD2SummaryEligibility(input: {
  session: POJUSessionState;
  now: string;
}): Promise<
  | { ok: true; readiness: LightInterviewDeliveryReadiness }
  | { ok: false; reason: string; readiness: LightInterviewDeliveryReadiness | null }
> {
  const identity = identityMismatch(input.session);
  if (identity) return { ok: false, reason: identity, readiness: null };
  const nowMs = Date.parse(input.now);
  const blocked = liveBlock(input.session, nowMs);
  if (blocked) return { ok: false, reason: blocked, readiness: null };
  const dc = input.session.decision_context!;
  const problem = evaluateProblemUnderstandingGate(dc);
  const desired = evaluateDesiredOutcomeGate(dc);
  if (!problem.passed) {
    return { ok: false, reason: "problem_understanding_gate_failed", readiness: null };
  }
  if (!desired.passed) {
    return { ok: false, reason: "desired_outcome_gate_failed", readiness: null };
  }
  const readiness = await inspectLightInterviewDeliveryReadiness({
    session: input.session,
    now: input.now,
    persist_ok: true,
  });
  if (readiness.disposition !== "ready_for_review") {
    return {
      ok: false,
      reason: `disposition_${readiness.disposition}`,
      readiness,
    };
  }
  if (readiness.missing.length !== 0) {
    return { ok: false, reason: "missing_roles_remain", readiness };
  }
  return { ok: true, readiness };
}

function uniqueCurrentLegalTarget(
  session: POJUSessionState,
  target: LightInterviewConfirmableTarget,
): { ok: true; source_turn_id: string } | { ok: false; reason: string } {
  const dc = session.decision_context;
  if (!dc) return { ok: false, reason: "dc_missing" };
  if (target.kind === "fact") {
    const matches = (dc.reality_facts ?? []).filter((row) => row.fact_id === target.id);
    if (matches.length !== 1) return { ok: false, reason: "fact_identity_not_unique" };
    const fact = matches[0]!;
    if (fact.status !== "unverified" || fact.verification_level !== "user_asserted") {
      return { ok: false, reason: "fact_not_user_asserted" };
    }
    if (!isLegalFactCombination(fact.status, fact.verification_level)) {
      return { ok: false, reason: "fact_combination_illegal" };
    }
    const source = fact.source_turn_id?.trim() ?? "";
    if (!source || source !== target.source_turn_id) {
      return { ok: false, reason: "fact_source_mismatch" };
    }
    const current = !(dc.reality_facts ?? []).some((row) =>
      (row.corrects_fact_ids ?? []).includes(fact.fact_id),
    );
    if (!current) return { ok: false, reason: "fact_superseded" };
    return { ok: true, source_turn_id: source };
  }
  const matches = (dc.constraints ?? []).filter((row) => row.constraint_id === target.id);
  if (matches.length !== 1) return { ok: false, reason: "constraint_identity_not_unique" };
  const constraint = matches[0]!;
  if (constraint.status !== "unverified" || constraint.verification_level !== "user_asserted") {
    return { ok: false, reason: "constraint_not_user_asserted" };
  }
  if (!isLegalFactCombination(constraint.status, constraint.verification_level)) {
    return { ok: false, reason: "constraint_combination_illegal" };
  }
  const source = constraint.source_turn_id?.trim() ?? "";
  if (!source || source !== target.source_turn_id) {
    return { ok: false, reason: "constraint_source_mismatch" };
  }
  return { ok: true, source_turn_id: source };
}

function displayedCurrentIds(snapshot: D2ImmutableEvidenceSnapshot): Set<string> {
  return new Set(
    snapshot.displayed.filter((row) => row.current).map((row) => `${row.kind}:${row.id}`),
  );
}

function userMessageText(session: POJUSessionState, sourceTurnId: string): string | null {
  const message = (session.messages ?? []).find(
    (row) =>
      row.role === "user" &&
      !row.is_rejected &&
      typeof row.client_id === "string" &&
      row.client_id === sourceTurnId,
  );
  if (!message) return null;
  const text = String(message.content ?? "");
  return text.trim().length > 0 ? text : null;
}

function asrForTurn(session: POJUSessionState, sourceTurnId: string): AnswerSourceRecord | undefined {
  return (session.intake_answer_sources ?? []).find((row) => row.source_turn_id === sourceTurnId);
}

function locatorBoundsStatement(
  raw: string,
  statement: string,
  locator: { source_quote?: string | null; located_start?: number | null; located_end?: number | null },
): boolean {
  if (locator.source_quote !== statement) return false;
  const start = locator.located_start;
  const end = locator.located_end;
  if (!Number.isInteger(start) || !Number.isInteger(end)) return false;
  if (start! < 0 || end! > raw.length || start! >= end!) return false;
  return raw.slice(start!, end!) === statement;
}

function writeMatchesAuthorizedRole(
  write: { kind?: string; dir_id?: string; fact_role?: string },
  input: { kind: "reality_fact" | "constraint"; dirIds: string[]; roles: string[] },
): boolean {
  return (
    write.kind === input.kind &&
    typeof write.dir_id === "string" &&
    input.dirIds.includes(write.dir_id) &&
    typeof write.fact_role === "string" &&
    input.roles.includes(write.fact_role)
  );
}

function locatorIsNarrowerThanRaw(
  raw: string,
  locator: { source_quote?: string | null; located_start?: number | null; located_end?: number | null },
): boolean {
  const quote = typeof locator.source_quote === "string" ? locator.source_quote : "";
  if (!quote) return true;
  if (quote === raw || quote === raw.trim()) {
    const start = locator.located_start;
    const end = locator.located_end;
    if (!Number.isInteger(start) || !Number.isInteger(end)) return false;
    const coversRaw = start === 0 && end === raw.length && raw.slice(start, end) === quote;
    const coversTrimmed =
      start === 0 && end === raw.trim().length && raw.trim().slice(start, end) === quote;
    return !(coversRaw || coversTrimmed);
  }
  return true;
}

function statementMatchesAuthorizedSource(input: {
  asr: AnswerSourceRecord;
  statement: string;
  kind: "reality_fact" | "constraint";
  dirIds: string[];
  roles: string[];
}): boolean {
  const raw = input.asr.raw_user_statement;
  const writes = input.asr.interpretation?.writes ?? [];
  const matchingWrites = writes.filter((write) => writeMatchesAuthorizedRole(write, input));
  const hasNarrowerLocator = matchingWrites.some((write) =>
    (write.locators ?? []).some((locator) => locatorIsNarrowerThanRaw(raw, locator)),
  );
  if (
    !hasNarrowerLocator &&
    (input.statement === raw || input.statement === raw.trim())
  ) {
    return true;
  }
  if (
    matchingWrites.some((write) =>
      (write.locators ?? []).some((locator) =>
        locatorBoundsStatement(raw, input.statement, locator),
      ),
    )
  ) {
    return true;
  }
  return (input.asr.volunteered_bindings ?? []).some(
    (binding) =>
      binding.source_quote === input.statement &&
      input.dirIds.includes(binding.dir_id) &&
      input.roles.some(
        (role) =>
          binding.role_code === role ||
          binding.role_code === `v1/dir/${binding.dir_id}/role/${role}`,
      ) &&
      raw.slice(binding.source_start, binding.source_end) === input.statement,
  );
}

function dedicatedFinalReviewSourceVerified(input: {
  session: POJUSessionState;
  sourceTurnId: string;
  statement: string;
  dirIds: string[];
  roles: string[];
  kind: "reality_fact" | "constraint";
  correctsFactIds?: string[];
}): boolean {
  const asr = asrForTurn(input.session, input.sourceTurnId);
  const message = userMessageText(input.session, input.sourceTurnId);
  if (!asr || !message) return false;
  if (asr.turn_kind !== "final_review_update" || !asr.final_review_update) return false;
  if (asr.raw_user_statement !== message.trim() && asr.raw_user_statement !== message) return false;
  const binding = asr.final_review_update;
  if (binding.operation !== "supplement" && binding.operation !== "correction") return false;
  // A vague review supplement may have no original write. Only a separately
  // audited resolution of that very item can supply its missing provenance.
  const resolved = binding.operation !== "supplement" ? [] :
    (input.session.intake_answer_sources ?? []).flatMap((reply) => {
      if (reply.turn_kind !== "pending_clarification" || !reply.interpretation ||
          !reply.sent_question_id || !reply.sent_question_text ||
          reply.raw_user_statement !== userMessageText(input.session, reply.source_turn_id)?.trim()) return [];
      const claims = input.session.decision_understanding?.budget.clarification_claims ?? [];
      if (!claims.some(row => row.status === "confirmed" && row.plan_id === reply.sent_question_id)) return [];
      const history = input.session.messages ?? [];
      const sourceIndex = history.findIndex(row => row.role === "user" && row.client_id === input.sourceTurnId);
      const replyIndex = history.findIndex(row => row.role === "user" && row.client_id === reply.source_turn_id);
      if (sourceIndex < 0 || replyIndex <= sourceIndex + 1 ||
          !history.slice(sourceIndex + 1, replyIndex).some(row => row.role === "assistant" &&
            !row.is_rejected && row.content === reply.sent_question_text)) return [];
      return reply.interpretation.writes.filter(write =>
        reply.authorized_dir_ids.includes(write.dir_id) &&
        reply.authorized_role_codes.includes(`v1/dir/${write.dir_id}/role/${write.fact_role}`) &&
        write.locators.some(loc => {
          if (loc.source_turn_id !== input.sourceTurnId || loc.extracted_index == null ||
              !locatorBoundsStatement(asr.raw_user_statement, input.statement, loc)) return false;
          const item = `${input.sourceTurnId}#${loc.extracted_index}`;
          return asr.interpretation?.unresolved.some(u =>
            u.reason === "unclear_certainty" && u.item_id === item &&
            reply.sent_question_id === `qp_certainty_clarify_${input.sourceTurnId}_${item}`.slice(0, 120));
        }));
    });
  const writes = [...(asr.interpretation?.writes ?? []), ...resolved];
  const matchingWrite = writes.find(
    (write) =>
      write.kind === input.kind &&
      input.dirIds.includes(write.dir_id) &&
      input.roles.includes(write.fact_role) &&
      (write.locators ?? []).some((locator) =>
        locatorBoundsStatement(asr.raw_user_statement, input.statement, locator),
      ),
  );
  if (!matchingWrite) return false;
  const roleCode = `v1/dir/${matchingWrite.dir_id}/role/${matchingWrite.fact_role}`;
  if (!(asr.authorized_role_codes ?? []).includes(roleCode)) return false;
  if (
    (asr.authorized_dir_ids ?? []).length > 0 &&
    !(asr.authorized_dir_ids ?? []).includes(matchingWrite.dir_id)
  ) {
    return false;
  }
  const roleBinding = (binding.role_bindings ?? []).find((row) => row.role_code === roleCode);
  if (!roleBinding) return false;
  if (roleBinding.dir_id !== matchingWrite.dir_id) return false;
  if (
    (binding.authorization_source.role_codes ?? []).length > 0 &&
    !(binding.authorization_source.role_codes ?? []).includes(roleCode)
  ) {
    return false;
  }
  if (
    (binding.authorization_source.dir_ids ?? []).length > 0 &&
    !(binding.authorization_source.dir_ids ?? []).includes(matchingWrite.dir_id)
  ) {
    return false;
  }
  if (binding.operation === "supplement") {
    if (roleBinding.kind === "open_need") {
      if (!roleBinding.need_id || binding.target_need_id !== roleBinding.need_id) return false;
      if (binding.authorization_source.kind !== "open_need") return false;
      if (binding.authorization_source.need_id !== roleBinding.need_id) return false;
      if (!(asr.authorized_need_ids ?? []).includes(roleBinding.need_id)) return false;
    } else if (roleBinding.kind === "historical_asr") {
      const historicalTurnId = roleBinding.source_turn_id?.trim() ?? "";
      if (!historicalTurnId || historicalTurnId === input.sourceTurnId) return false;
      if (binding.authorization_source.kind !== "historical_asr") return false;
      if ((binding.authorization_source.source_turn_id ?? "") !== historicalTurnId) return false;
      const historical = asrForTurn(input.session, historicalTurnId);
      if (!historical || historical.raw_user_statement.trim().length === 0) return false;
      if (!(historical.authorized_role_codes ?? []).includes(roleCode)) {
        const volunteered = (historical.volunteered_bindings ?? []).some(
          (row) =>
            row.dir_id === matchingWrite.dir_id &&
            (row.role_code === matchingWrite.fact_role || row.role_code === roleCode),
        );
        if (!volunteered) return false;
      }
    } else {
      return false;
    }
  }
  if (binding.operation === "correction") {
    if (input.kind !== "reality_fact") return false;
    if (binding.authorization_source.kind !== "correction_target") return false;
    if (roleBinding.kind !== "correction_target") return false;
    const writeTargets = matchingWrite.corrects_fact_ids ?? [];
    const factTargets = input.correctsFactIds ?? [];
    if (writeTargets.length !== 1 || factTargets.length !== 1) return false;
    const targetId = writeTargets[0]!;
    if (factTargets[0] !== targetId) return false;
    if ((binding.target_fact_id ?? "") !== targetId) return false;
    if ((roleBinding.target_fact_id ?? "") !== targetId) return false;
    const target = (input.session.decision_context?.reality_facts ?? []).find(
      (row) => row.fact_id === targetId,
    );
    if (!target) return false;
  }
  return true;
}

function displayedFactSourceVerified(
  session: POJUSessionState,
  fact: RealityFact,
): { ok: true } | { ok: false; reason: string } {
  if ((fact.fact_roles ?? []).includes("opening_user_statement")) {
    return { ok: false, reason: "opening_container_excluded" };
  }
  const source = fact.source_turn_id?.trim() ?? "";
  if (!source) return { ok: false, reason: "fact_source_missing" };
  const message = userMessageText(session, source);
  if (!message) return { ok: false, reason: "fact_source_message_missing" };
  const asr = asrForTurn(session, source);
  if (!asr || asr.raw_user_statement.trim().length === 0) {
    return { ok: false, reason: "fact_asr_missing" };
  }
  if (asr.raw_user_statement !== message && asr.raw_user_statement !== message.trim()) {
    return { ok: false, reason: "fact_asr_message_mismatch" };
  }
  if (asr.turn_kind === "final_review_update" || asr.final_review_update) {
    const verified = dedicatedFinalReviewSourceVerified({
      session,
      sourceTurnId: source,
      statement: fact.statement,
      dirIds: fact.related_dir_ids ?? [],
      roles: fact.fact_roles ?? [],
      kind: "reality_fact",
      correctsFactIds: fact.corrects_fact_ids ?? [],
    });
    return verified ? { ok: true } : { ok: false, reason: "dedicated_supplement_unverified" };
  }
  if (isGenuineOpeningDecisionQuestionSeed(session, fact)) {
    return { ok: true };
  }
  for (const dirId of fact.related_dir_ids ?? []) {
    for (const role of fact.fact_roles ?? []) {
      const inherited = validateLightInterviewD1CorrectionInheritance({
        session,
        fact,
        dir_id: dirId,
        role,
      });
      if (inherited.ok) return { ok: true };
      const volunteered = findValidatedVolunteeredBinding({
        session,
        source_turn_id: source,
        dir_id: dirId,
        role,
        statement: fact.statement,
        fact,
      });
      if (volunteered) return { ok: true };
      const code = `v1/dir/${dirId}/role/${role}`;
      if (
        (asr.authorized_role_codes ?? []).includes(code) &&
        statementMatchesAuthorizedSource({
          asr,
          statement: fact.statement,
          kind: "reality_fact",
          dirIds: fact.related_dir_ids ?? [],
          roles: fact.fact_roles ?? [],
        })
      ) {
        return { ok: true };
      }
    }
  }
  return { ok: false, reason: "fact_source_unverified" };
}

function displayedConstraintSourceVerified(
  session: POJUSessionState,
  constraint: Constraint,
): { ok: true } | { ok: false; reason: string } {
  const source = constraint.source_turn_id?.trim() ?? "";
  if (!source) return { ok: false, reason: "constraint_source_missing" };
  const message = userMessageText(session, source);
  if (!message) return { ok: false, reason: "constraint_source_message_missing" };
  const asr = asrForTurn(session, source);
  if (!asr || asr.raw_user_statement.trim().length === 0) {
    return { ok: false, reason: "constraint_asr_missing" };
  }
  if (asr.raw_user_statement !== message && asr.raw_user_statement !== message.trim()) {
    return { ok: false, reason: "constraint_asr_message_mismatch" };
  }
  const roles =
    constraint.rigidity === "soft"
      ? ["soft_constraint"]
      : constraint.rigidity === "hard"
        ? ["hard_constraint"]
        : ["hard_constraint", "soft_constraint"];
  if (asr.turn_kind === "final_review_update" || asr.final_review_update) {
    const verified = dedicatedFinalReviewSourceVerified({
      session,
      sourceTurnId: source,
      statement: constraint.statement,
      dirIds: constraint.related_dir_ids ?? [],
      roles,
      kind: "constraint",
    });
    return verified ? { ok: true } : { ok: false, reason: "dedicated_constraint_unverified" };
  }
  for (const dirId of constraint.related_dir_ids ?? []) {
    for (const role of roles) {
      const volunteered = findValidatedVolunteeredBinding({
        session,
        source_turn_id: source,
        dir_id: dirId,
        role,
        statement: constraint.statement,
        constraint,
      });
      if (volunteered) return { ok: true };
      const code = `v1/dir/${dirId}/role/${role}`;
      if (
        (asr.authorized_role_codes ?? []).includes(code) &&
        statementMatchesAuthorizedSource({
          asr,
          statement: constraint.statement,
          kind: "constraint",
          dirIds: constraint.related_dir_ids ?? [],
          roles,
        })
      ) {
        return { ok: true };
      }
    }
  }
  return { ok: false, reason: "constraint_source_unverified" };
}

function extraDisplayedConfirmable(
  session: POJUSessionState,
  displayed: D2DisplayedEvidenceBinding,
): LightInterviewConfirmableTarget | null {
  const dc = session.decision_context;
  if (!dc || !displayed.current) return null;
  if (displayed.classification !== "user_asserted") return null;
  if (displayed.status !== "unverified" || displayed.verification_level !== "user_asserted") {
    return null;
  }
  if (displayed.kind === "reality_fact") {
    const fact = (dc.reality_facts ?? []).find((row) => row.fact_id === displayed.id);
    if (!fact) return null;
    if ((fact.fact_roles ?? []).includes("opening_user_statement")) return null;
    if (!liveFactCurrent(dc, fact)) return null;
    const verified = displayedFactSourceVerified(session, fact);
    if (!verified.ok) return null;
    return {
      kind: "fact",
      id: fact.fact_id,
      source_turn_id: fact.source_turn_id ?? "",
    };
  }
  const constraint = (dc.constraints ?? []).find((row) => row.constraint_id === displayed.id);
  if (!constraint) return null;
  const verified = displayedConstraintSourceVerified(session, constraint);
  if (!verified.ok) return null;
  return {
    kind: "constraint",
    id: constraint.constraint_id,
    source_turn_id: constraint.source_turn_id ?? "",
  };
}

function freezeReceiptMismatch(
  expected: POJUSessionState,
  actual: POJUSessionState,
): string | null {
  const expectedDc = expected.decision_context;
  const actualDc = actual.decision_context;
  if (!expectedDc || !actualDc) return "persist_receipt_dc_missing";
  if (actual.session_id !== expected.session_id) return "persist_receipt_session_mismatch";
  if (actualDc.status !== "final" || expectedDc.status !== "final") {
    return "persist_receipt_status_mismatch";
  }
  if (actualDc.context_id !== expectedDc.context_id) return "persist_receipt_context_mismatch";
  if (actualDc.version !== expectedDc.version) return "persist_receipt_version_mismatch";
  if ((actualDc.content_hash ?? null) !== (expectedDc.content_hash ?? null)) {
    return "persist_receipt_hash_mismatch";
  }
  const expectedRecomputed = computeContentHash(expectedDc);
  const actualRecomputed = computeContentHash(actualDc);
  if ((expectedDc.content_hash ?? null) !== expectedRecomputed) {
    return "persist_receipt_hash_mismatch";
  }
  if (actualRecomputed !== expectedRecomputed || (actualDc.content_hash ?? null) !== actualRecomputed) {
    return "persist_receipt_hash_mismatch";
  }
  if (JSON.stringify(actualDc) !== JSON.stringify(expectedDc)) {
    return "persist_receipt_dc_mismatch";
  }
  if (
    JSON.stringify(actual.decision_context_versions ?? []) !==
    JSON.stringify(expected.decision_context_versions ?? [])
  ) {
    return "persist_receipt_versions_mismatch";
  }
  if (
    JSON.stringify(actual.dc_freeze_receipts ?? []) !==
    JSON.stringify(expected.dc_freeze_receipts ?? [])
  ) {
    return "persist_receipt_freeze_record_mismatch";
  }
  if (
    JSON.stringify(actual.confirmation_events ?? []) !==
    JSON.stringify(expected.confirmation_events ?? [])
  ) {
    return "persist_receipt_events_mismatch";
  }
  const expectedFacts = (expectedDc.reality_facts ?? []).map((row) => ({
    fact_id: row.fact_id,
    statement: row.statement,
    status: row.status,
    verification_level: row.verification_level,
    user_confirmed: row.user_confirmed === true,
    source_turn_id: row.source_turn_id ?? null,
    corrects_fact_ids: [...(row.corrects_fact_ids ?? [])],
  }));
  const actualFacts = (actualDc.reality_facts ?? []).map((row) => ({
    fact_id: row.fact_id,
    statement: row.statement,
    status: row.status,
    verification_level: row.verification_level,
    user_confirmed: row.user_confirmed === true,
    source_turn_id: row.source_turn_id ?? null,
    corrects_fact_ids: [...(row.corrects_fact_ids ?? [])],
  }));
  if (JSON.stringify(actualFacts) !== JSON.stringify(expectedFacts)) {
    return "persist_receipt_facts_mismatch";
  }
  if (
    JSON.stringify(actualDc.constraints ?? []) !== JSON.stringify(expectedDc.constraints ?? [])
  ) {
    return "persist_receipt_constraints_mismatch";
  }
  if (
    JSON.stringify(actual.intake_answer_sources ?? []) !==
    JSON.stringify(expected.intake_answer_sources ?? [])
  ) {
    return "persist_receipt_asr_mismatch";
  }
  if (
    JSON.stringify(effectiveUserMessageSources(actual)) !==
    JSON.stringify(effectiveUserMessageSources(expected))
  ) {
    return "persist_receipt_user_message_mismatch";
  }
  return null;
}

function effectiveUserMessageSources(session: POJUSessionState): Array<{
  id: string | null;
  text: string;
}> {
  return (session.messages ?? [])
    .filter((message) => message.role === "user" && !message.is_rejected)
    .map((message) => ({
      id: typeof message.client_id === "string" ? message.client_id : null,
      text: String(message.content ?? ""),
    }));
}

function promoteLegalTargets(input: {
  dc: DecisionContext;
  events: ConfirmationEvent[];
  factIds: ReadonlySet<string>;
  constraintIds: ReadonlySet<string>;
  now: string;
}): {
  reality_facts: RealityFact[];
  constraints: Constraint[];
  promoted_fact_ids: string[];
  promoted_constraint_ids: string[];
} {
  const promoted_fact_ids: string[] = [];
  const promoted_constraint_ids: string[] = [];
  const reality_facts = input.dc.reality_facts.map((fact) => {
    if (!input.factIds.has(fact.fact_id)) return fact;
    if (fact.verification_level !== "user_asserted") return fact;
    if (fact.status !== "unverified" && fact.status !== "confirmed") return fact;
    const user_confirmed = deriveUserConfirmedFromEvents({
      status: "confirmed",
      verification_level: "user_asserted",
      events: input.events,
      target: { type: "fact", fact_id: fact.fact_id },
      source_turn_id: fact.source_turn_id,
    });
    if (!user_confirmed) return fact;
    promoted_fact_ids.push(fact.fact_id);
    return {
      ...fact,
      status: "confirmed" as const,
      verification_level: "user_asserted" as const,
      user_confirmed: true,
      updated_at: input.now,
    };
  });
  const constraints = input.dc.constraints.map((constraint) => {
    if (!input.constraintIds.has(constraint.constraint_id)) return constraint;
    if (constraint.verification_level !== "user_asserted") return constraint;
    if (constraint.status !== "unverified" && constraint.status !== "confirmed") {
      return constraint;
    }
    const user_confirmed = deriveUserConfirmedFromEvents({
      status: "confirmed",
      verification_level: "user_asserted",
      events: input.events,
      target: { type: "constraint", constraint_id: constraint.constraint_id },
      source_turn_id: constraint.source_turn_id,
    });
    if (!user_confirmed) return constraint;
    promoted_constraint_ids.push(constraint.constraint_id);
    return {
      ...constraint,
      status: "confirmed" as const,
      verification_level: "user_asserted" as const,
      user_confirmed: true,
      updated_at: input.now,
    };
  });
  return { reality_facts, constraints, promoted_fact_ids, promoted_constraint_ids };
}

export function createLightInterviewFreezeHandoff(input: {
  session_id: string;
  persist: LightInterviewFreezeHandoffPersist;
  loadSession: () => POJUSessionState | Promise<POJUSessionState>;
  nowIso?: () => string;
}) {
  const nowIso = input.nowIso ?? (() => new Date().toISOString());
  const makeController = () =>
    createLightInterviewFinalReviewController({
      session_id: input.session_id,
      persist: input.persist,
      nowIso,
      d1AuthenticatedReadiness: true,
    });
  let reviewController = makeController();
  let boundSnapshot: D2ImmutableEvidenceSnapshot | null = null;
  let confirmInFlight = false;
  let confirmSucceeded = false;
  let persistUncertain = false;
  let clickSeq = 0;
  let handoffAuthority: D3HandoffAuthority | null = null;
  let instanceNonce = `i${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const issuedClicks = new Map<
    string,
    {
      action_id: string;
      review_id: string;
      review_revision: number;
      instance_id: string;
      consumed: boolean;
    }
  >();

  const currentBoundReview = (): FinalReviewProjection | null =>
    reviewController.currentReview();

  const invalidateIssuedClicks = () => {
    issuedClicks.clear();
  };

  const recoverAfterFailedConfirm = () => {
    reviewController.destroy();
    reviewController = makeController();
    boundSnapshot = null;
    confirmSucceeded = false;
    handoffAuthority = null;
    invalidateIssuedClicks();
  };

  const rejectIfConfirmLifecycleBlocksSummary = (
    session: POJUSessionState,
  ): D2HandoffFailure | null => {
    if (confirmInFlight) return fail("confirm_in_flight", session);
    if (confirmSucceeded || persistUncertain) {
      return fail("confirm_already_consumed", session);
    }
    return null;
  };

  const buildSummary = async (
    sessionInput?: POJUSessionState,
  ): Promise<D2SummaryBuildResult> => {
    if (confirmInFlight) {
      const loaded = refreshLoadedSession(await input.loadSession(), nowIso());
      return fail("confirm_in_flight", loaded);
    }
    if (confirmSucceeded || persistUncertain) {
      const loaded = refreshLoadedSession(
        sessionInput ?? (await input.loadSession()),
        nowIso(),
      );
      return fail("confirm_already_consumed", loaded);
    }
    const loadedRaw = sessionInput ?? (await input.loadSession());
    const loaded = refreshLoadedSession(loadedRaw, nowIso());
    const blockedAfterLoad = rejectIfConfirmLifecycleBlocksSummary(loaded);
    if (blockedAfterLoad) return blockedAfterLoad;
    if (loaded.session_id !== input.session_id) {
      return fail("session_mismatch", loaded);
    }
    const eligible = await inspectD2SummaryEligibility({
      session: loaded,
      now: nowIso(),
    });
    const blockedAfterEligibility = rejectIfConfirmLifecycleBlocksSummary(loaded);
    if (blockedAfterEligibility) return blockedAfterEligibility;
    if (!eligible.ok) {
      boundSnapshot = null;
      invalidateIssuedClicks();
      return fail(eligible.reason, loaded, eligible.readiness);
    }
    const built = await reviewController.buildFinalReviewD1Authenticated(loaded);
    const blockedAfterBuild = rejectIfConfirmLifecycleBlocksSummary(
      built.ok ? built.session : loaded,
    );
    if (blockedAfterBuild) return blockedAfterBuild;
    if (!built.ok) {
      boundSnapshot = null;
      invalidateIssuedClicks();
      return fail(built.reason, built.session);
    }
    const snapshot = snapshotFromReview(built.session, built.review);
    boundSnapshot = cloneJson(snapshot);
    invalidateIssuedClicks();
    return {
      ok: true,
      review: built.review,
      session: built.session,
      snapshot,
      readiness: eligible.readiness,
    };
  };

  const beginUpdate = async (session: POJUSessionState) => {
    if (confirmInFlight) {
      const loaded = refreshLoadedSession(session, nowIso());
      return fail("confirm_in_flight", loaded);
    }
    if (confirmSucceeded || persistUncertain) {
      const loaded = refreshLoadedSession(session, nowIso());
      return fail("confirm_already_consumed", loaded);
    }
    boundSnapshot = null;
    invalidateIssuedClicks();
    const loaded = refreshLoadedSession(session, nowIso());
    const eligible = await inspectD2SummaryEligibility({
      session: loaded,
      now: nowIso(),
    });
    if (!eligible.ok) return fail(eligible.reason, loaded, eligible.readiness);
    return reviewController.beginFinalReviewUpdate(loaded);
  };

  const completeUpdate = async (args: {
    session: POJUSessionState;
    statement: string;
    source_turn_id: string;
    locale: string;
    interpret: FinalReviewInterpret;
    operation_id: number;
  }) => {
    if (confirmInFlight) {
      return fail("confirm_in_flight", args.session);
    }
    if (confirmSucceeded || persistUncertain) {
      return fail("confirm_already_consumed", args.session);
    }
    const completed = await reviewController.completeFinalReviewUpdate({
      ...args,
      session: refreshLoadedSession(args.session, nowIso()),
    });
    boundSnapshot = null;
    invalidateIssuedClicks();
    return completed;
  };

  const discardUncommittedClarification = (
    session: POJUSessionState, operationId: number, sourceTurnId: string,
  ) => {
    reviewController.discardUncommittedClarificationHold(session, operationId, sourceTurnId);
    boundSnapshot = null;
    invalidateIssuedClicks();
  };

  const confirmLatestSummary = async (args: {
    event: unknown;
  }): Promise<D2ConfirmSuccess | D2HandoffFailure> => {
    const eventSnapshot =
      args.event && typeof args.event === "object" && !Array.isArray(args.event)
        ? cloneJson(args.event)
        : args.event;
    if (confirmInFlight) {
      const loaded = refreshLoadedSession(await input.loadSession(), nowIso());
      return fail("confirm_in_flight", loaded);
    }
    if (confirmSucceeded || persistUncertain) {
      const loaded = refreshLoadedSession(await input.loadSession(), nowIso());
      return fail("confirm_already_consumed", loaded);
    }
    confirmInFlight = true;
    let cConsumed = false;
    try {
      const loaded = refreshLoadedSession(await input.loadSession(), nowIso());
      if (!eventSnapshot || typeof eventSnapshot !== "object" || Array.isArray(eventSnapshot)) {
        return fail("confirm_event_invalid", loaded);
      }
      const typed = eventSnapshot as Record<string, unknown>;
      if (typed.type !== "confirm_and_generate_report") {
        return fail("confirm_event_type_invalid", loaded);
      }
      if (typeof typed.confirmation_action_id !== "string" || !typed.confirmation_action_id.trim()) {
        return fail("confirm_action_id_missing", loaded);
      }
      const review = currentBoundReview();
      if (!review || !boundSnapshot) return fail("no_current_review", loaded);
      if (
        typed.session_id !== input.session_id ||
        typed.review_id !== review.review_id ||
        typed.review_revision !== review.review_revision
      ) {
        return fail("confirm_event_binding_mismatch", loaded);
      }
      const clickActionId = typed.confirmation_action_id.trim();
      const issued = issuedClicks.get(clickActionId);
      if (
        !issued ||
        issued.consumed ||
        issued.action_id !== clickActionId ||
        issued.instance_id !== instanceNonce ||
        issued.review_id !== review.review_id ||
        issued.review_revision !== review.review_revision
      ) {
        return fail("confirm_action_id_unissued", loaded);
      }
      issued.consumed = true;
      const eligible = await inspectD2SummaryEligibility({
        session: loaded,
        now: nowIso(),
      });
      if (!eligible.ok) return fail(eligible.reason, loaded, eligible.readiness);
      const liveSnapshot = liveSnapshotFromSession(loaded, review);
      if (!snapshotsEqual(boundSnapshot, liveSnapshot)) {
        return fail("immutable_evidence_snapshot_mismatch", loaded);
      }
      const cConfirm = await reviewController.confirmCurrentFinalReview({
        event: {
          type: "confirm_and_generate_report",
          session_id: String(typed.session_id),
          review_id: String(typed.review_id),
          review_revision: Number(typed.review_revision),
        },
        loadSession: () => loaded,
      });
      if (!cConfirm.ok) {
        return fail(cConfirm.reason, cConfirm.session, {
          authority_stage: "confirmCurrentFinalReview",
        });
      }
      cConsumed = true;

      const displayed = displayedCurrentIds(boundSnapshot);
      const intersection: LightInterviewConfirmableTarget[] = [];
      const seenTargets = new Set<string>();
      for (const target of eligible.readiness.confirmable_targets) {
        const displayedKey =
          target.kind === "fact" ? `reality_fact:${target.id}` : `constraint:${target.id}`;
        if (!displayed.has(displayedKey)) {
          return fail("required_confirm_target_undisplayed", loaded, { target });
        }
        const legal = uniqueCurrentLegalTarget(loaded, target);
        if (!legal.ok) {
          return fail(legal.reason, loaded, { target });
        }
        if (target.kind === "fact") {
          const fact = (loaded.decision_context?.reality_facts ?? []).find(
            (row) => row.fact_id === target.id,
          );
          if (!fact) return fail("required_confirm_target_missing", loaded, { target });
          if ((fact.fact_roles ?? []).includes("opening_user_statement")) {
            return fail("opening_container_excluded", loaded, { target });
          }
          const verified = displayedFactSourceVerified(loaded, fact);
          if (!verified.ok) {
            return fail(verified.reason, loaded, { target });
          }
        } else {
          const constraint = (loaded.decision_context?.constraints ?? []).find(
            (row) => row.constraint_id === target.id,
          );
          if (!constraint) return fail("required_confirm_target_missing", loaded, { target });
          const verified = displayedConstraintSourceVerified(loaded, constraint);
          if (!verified.ok) {
            return fail(verified.reason, loaded, { target });
          }
        }
        intersection.push(target);
        seenTargets.add(`${target.kind}:${target.id}`);
      }
      for (const row of boundSnapshot.displayed) {
        if (!row.current) continue;
        if (row.classification !== "user_asserted") continue;
        if (row.status !== "unverified" || row.verification_level !== "user_asserted") continue;
        if (row.kind === "reality_fact") {
          const fact = (loaded.decision_context?.reality_facts ?? []).find(
            (item) => item.fact_id === row.id,
          );
          if (!fact) return fail("displayed_confirm_target_missing", loaded, { displayed: row });
          if ((fact.fact_roles ?? []).includes("opening_user_statement")) continue;
          if (!liveFactCurrent(loaded.decision_context!, fact)) continue;
          const verified = displayedFactSourceVerified(loaded, fact);
          if (!verified.ok) {
            return fail(verified.reason, loaded, { displayed: row });
          }
        } else {
          const constraint = (loaded.decision_context?.constraints ?? []).find(
            (item) => item.constraint_id === row.id,
          );
          if (!constraint) {
            return fail("displayed_confirm_target_missing", loaded, { displayed: row });
          }
          const verified = displayedConstraintSourceVerified(loaded, constraint);
          if (!verified.ok) {
            return fail(verified.reason, loaded, { displayed: row });
          }
        }
        const extra = extraDisplayedConfirmable(loaded, row);
        if (!extra) continue;
        const key = `${extra.kind}:${extra.id}`;
        if (seenTargets.has(key)) continue;
        const legal = uniqueCurrentLegalTarget(loaded, extra);
        if (!legal.ok) {
          return fail(legal.reason, loaded, { displayed: row, extra });
        }
        intersection.push(extra);
        seenTargets.add(key);
      }

      const now = nowIso();
      let events = [...(loaded.confirmation_events ?? [])];
      const provenance = {
        session_id: loaded.session_id,
        expected_session_id: loaded.session_id,
        messages: loaded.messages,
        decision_context: loaded.decision_context,
      };
      try {
        for (const target of intersection) {
          const actionId = `${clickActionId}:${target.kind}:${target.id}`;
          const action = validateUserConfirmationAction({
            confirmation_action_id: actionId,
            session_id: loaded.session_id,
            target_type: target.kind,
            target_id: target.id,
            control_id: "confirm_and_generate_report",
            anchor_id: review.review_id,
            occurred_at: typeof typed.occurred_at === "string" ? typed.occurred_at : now,
          });
          const rawEvent =
            target.kind === "fact"
              ? {
                  event_id: makeFactConfirmEventId(action.confirmation_action_id),
                  target_type: "fact" as const,
                  fact_id: target.id,
                  source_turn_id: target.source_turn_id,
                  confirmation_turn_id: null,
                  confirmation_action_id: action.confirmation_action_id,
                  event_type: "confirm_fact" as const,
                  actor: "user" as const,
                  confirmed_at: action.occurred_at,
                  event_version: 1 as const,
                }
              : {
                  event_id: `constraint_confirm_event_${action.confirmation_action_id}`,
                  target_type: "constraint" as const,
                  constraint_id: target.id,
                  source_turn_id: target.source_turn_id,
                  confirmation_turn_id: null,
                  confirmation_action_id: action.confirmation_action_id,
                  event_type: "confirm_constraint" as const,
                  actor: "user" as const,
                  confirmed_at: action.occurred_at,
                  event_version: 1 as const,
                };
          const appended = appendConfirmationEventWithProvenance(
            provenance,
            events,
            rawEvent,
          );
          events = appended.events;
          assertAuthoritativeConfirmationEvent(provenance, rawEvent);
        }
      } catch (err) {
        const reason = isConfirmationEventError(err)
          ? `confirmation_authority_rejected:${err.code}:${err.message}`
          : err instanceof Error
            ? `confirmation_authority_rejected:${err.message}`
            : "confirmation_authority_rejected";
        return fail(reason, loaded, {
          authority_stage: "assertAuthoritativeConfirmationEvent",
        });
      }

      const beforeDc = loaded.decision_context!;
      const promoted = promoteLegalTargets({
        dc: beforeDc,
        events,
        factIds: new Set(intersection.filter((row) => row.kind === "fact").map((row) => row.id)),
        constraintIds: new Set(
          intersection.filter((row) => row.kind === "constraint").map((row) => row.id),
        ),
        now,
      });
      const versionBump = promoted.promoted_fact_ids.length > 0 ||
        promoted.promoted_constraint_ids.length > 0 ||
        events.length !== (loaded.confirmation_events ?? []).length;
      let working: POJUSessionState = {
        ...loaded,
        confirmation_events: events,
        decision_context: {
          ...beforeDc,
          reality_facts: promoted.reality_facts,
          constraints: promoted.constraints,
          updated_at: versionBump ? now : beforeDc.updated_at,
          version: versionBump ? (beforeDc.version ?? 1) + 1 : beforeDc.version,
        },
      };
      const dirs = await reaggregateDirsOnSession(working, working.decision_context!.dirs, {
        realityFacts: promoted.reality_facts,
        constraints: promoted.constraints,
        nowIso: now,
      });
      working = {
        ...working,
        decision_context: {
          ...working.decision_context!,
          dirs,
          updated_at: now,
        },
      };
      const sufficiency = evaluateDecisionSufficiency(working.decision_context!);
      if (!sufficiency.canStop) {
        return fail("sufficiency_cannot_stop", loaded, {
          blocking_dir_ids: sufficiency.blocking_dir_ids,
          reasons: sufficiency.reasons,
          promoted_fact_ids: promoted.promoted_fact_ids,
          promoted_constraint_ids: promoted.promoted_constraint_ids,
          confirmable_targets: eligible.readiness.confirmable_targets,
          intersection,
        });
      }
      const frozen = await applySufficiencyFreezeToSession(working, { now });
      if (!frozen.ok) {
        return fail(`freeze_failed:${frozen.reason}`, loaded, frozen);
      }
      if (frozen.skipped) {
        return fail(`freeze_skipped:${frozen.reason}`, loaded, frozen);
      }
      if (frozen.session.decision_context?.status !== "final") {
        return fail("freeze_status_not_final", loaded, frozen);
      }
      const expectedFreeze = cloneJson(frozen.session);
      const expectedFingerprint = d2AuthoritativeEvidenceFingerprint(loaded);
      const markUncertainIfPersisted = async (): Promise<POJUSessionState> => {
        const reloaded = refreshLoadedSession(await input.loadSession(), nowIso());
        if (
          reloaded.decision_context?.status === "final" ||
          (reloaded.confirmation_events ?? []).length > (loaded.confirmation_events ?? []).length ||
          (reloaded.dc_freeze_receipts ?? []).length > (loaded.dc_freeze_receipts ?? []).length
        ) {
          persistUncertain = true;
        }
        return reloaded;
      };
      let persistResult: Awaited<ReturnType<LightInterviewFreezeHandoffPersist>>;
      try {
        persistResult = await input.persist(
          loaded,
          cloneJson(expectedFreeze),
          `d2_freeze:${loaded.session_id}:${clickActionId}`,
          {
            context_id: beforeDc.context_id,
            context_version: beforeDc.version,
            session_revision: loaded.session_revision,
            session_id: loaded.session_id,
            evidence_fingerprint: expectedFingerprint,
          },
        );
      } catch (err) {
        const reloaded = await markUncertainIfPersisted();
        return fail(
          err instanceof Error ? `persist_threw:${err.message}` : "persist_threw",
          reloaded,
        );
      }
      const afterPersist = await input.loadSession();
      if (!confirmInFlight) {
        return fail("confirm_ownership_lost", afterPersist);
      }
      if (!persistResult.committed) {
        return fail(persistResult.error ?? "persist_failed", afterPersist);
      }
      const returnedMismatch = freezeReceiptMismatch(expectedFreeze, persistResult.session);
      const reloaded = await input.loadSession();
      const reloadedMismatch = freezeReceiptMismatch(expectedFreeze, reloaded);
      if (returnedMismatch || reloadedMismatch) {
        await markUncertainIfPersisted();
        return fail(returnedMismatch ?? reloadedMismatch ?? "persist_receipt_mismatch", reloaded, {
          returnedMismatch,
          reloadedMismatch,
        });
      }
      const confirmationBaseline = cloneJson(expectedFreeze);
      confirmationBaseline.session_revision = reloaded.session_revision;
      confirmSucceeded = true;
      boundSnapshot = null;
      invalidateIssuedClicks();
      clickSeq += 1;
      handoffAuthority = {
        session_id: confirmationBaseline.session_id,
        review_id: review.review_id,
        review_revision: review.review_revision,
        confirmation_action_id: clickActionId,
        binding: cloneJson(frozen.pack.binding),
        expected_freeze: confirmationBaseline,
        evidence_fingerprint: d2AuthoritativeEvidenceFingerprint(confirmationBaseline),
      };
      return {
        ok: true,
        session: cloneJson(reloaded),
        review: { ...cloneJson(review), confirmable: false },
        confirmation_events: cloneJson(reloaded.confirmation_events ?? events),
        promoted_fact_ids: [...promoted.promoted_fact_ids],
        promoted_constraint_ids: [...promoted.promoted_constraint_ids],
        sufficiency: cloneJson(sufficiency),
        freeze: cloneJson(frozen),
      };
    } finally {
      if (cConsumed && !confirmSucceeded) recoverAfterFailedConfirm();
      confirmInFlight = false;
    }
  };

  const prepareReportHandoff = async (): Promise<D3ReportHandoffResult> => {
    const failHandoff = (reason: string): D3ReportHandoffFailure => ({ ok: false, reason });
    if (confirmInFlight) return failHandoff("confirm_in_flight");
    if (persistUncertain) return failHandoff("persist_uncertain");
    if (!confirmSucceeded || !handoffAuthority) return failHandoff("report_handoff_unconfirmed");
    const authority = handoffAuthority;
    let loaded: POJUSessionState;
    try {
      loaded = await input.loadSession();
    } catch (err) {
      return failHandoff(
        err instanceof Error ? `report_handoff_load_failed:${err.message}` : "report_handoff_load_failed",
      );
    }
    if (confirmInFlight) return failHandoff("confirm_in_flight");
    if (persistUncertain) return failHandoff("persist_uncertain");
    if (!confirmSucceeded || !handoffAuthority) return failHandoff("report_handoff_unconfirmed");
    if (handoffAuthority !== authority) return failHandoff("report_handoff_authority_mismatch");
    if (loaded.session_id !== authority.session_id || loaded.session_id !== input.session_id) {
      return failHandoff("session_mismatch");
    }
    const dc = loaded.decision_context;
    if (!dc) return failHandoff("dc_missing");
    if (dc.status === "superseded") return failHandoff("dc_superseded");
    if (dc.status !== "final") return failHandoff("dc_not_final");
    if (dc.context_id !== authority.binding.context_id) return failHandoff("freeze_context_mismatch");
    if (dc.version !== authority.binding.context_version) return failHandoff("freeze_version_mismatch");
    if ((dc.content_hash ?? null) !== authority.binding.context_hash) {
      return failHandoff("freeze_hash_mismatch");
    }
    if (computeContentHash(dc) !== authority.binding.context_hash) {
      return failHandoff("freeze_hash_mismatch");
    }
    const matchingVersions = (loaded.decision_context_versions ?? []).filter(
      (row) =>
        row.context_id === authority.binding.context_id &&
        row.version === authority.binding.context_version,
    );
    if (matchingVersions.length === 0) return failHandoff("freeze_version_missing");
    if (matchingVersions.length !== 1) return failHandoff("freeze_version_duplicate");
    const version = matchingVersions[0]!;
    if (version.status !== "final") return failHandoff("freeze_version_not_final");
    if ((version.content_hash ?? null) !== authority.binding.context_hash) {
      return failHandoff("freeze_hash_mismatch");
    }
    if (computeContentHash(version) !== authority.binding.context_hash) {
      return failHandoff("freeze_snapshot_mismatch");
    }
    const receiptMismatch = freezeReceiptMismatch(authority.expected_freeze, loaded);
    if (receiptMismatch) {
      if (receiptMismatch === "persist_receipt_events_mismatch") {
        return failHandoff("confirmation_events_mismatch");
      }
      if (receiptMismatch === "persist_receipt_asr_mismatch") {
        return failHandoff("asr_source_mismatch");
      }
      if (receiptMismatch === "persist_receipt_user_message_mismatch") {
        return failHandoff("user_message_source_mismatch");
      }
      return failHandoff(receiptMismatch);
    }
    const loadedBaseline = cloneJson(authority.expected_freeze);
    loadedBaseline.session_revision = loaded.session_revision;
    if (d2AuthoritativeEvidenceFingerprint(loaded) !== authority.evidence_fingerprint) {
      return failHandoff("evidence_fingerprint_mismatch");
    }
    if (
      d2AuthoritativeEvidenceFingerprint(loadedBaseline) !== authority.evidence_fingerprint
    ) {
      return failHandoff("evidence_fingerprint_mismatch");
    }
    if (
      JSON.stringify(loaded.confirmation_events ?? []) !==
      JSON.stringify(authority.expected_freeze.confirmation_events ?? [])
    ) {
      return failHandoff("confirmation_events_mismatch");
    }
    try {
      const expectedBinding = cloneJson(authority.binding);
      const freezeLoaded = loadAuthoritativeFreeze(loaded, {
        freezeId: freezeIdFromBinding(expectedBinding),
        expected_hash: expectedBinding.context_hash,
      });
      verifyFrozenSnapshot(freezeLoaded.frozen, expectedBinding);
      const snapshot = createFrozenReportSnapshot({
        sessionId: loaded.session_id,
        frozen: freezeLoaded.frozen,
        binding: expectedBinding,
      });
      const binding = reportBindingFromSnapshot(snapshot);
      const idempotency_key = buildReportIdempotencyKey({
        sessionId: binding.sessionId,
        freezeId: binding.freezeId,
        reportSchemaVersion: binding.reportSchemaVersion,
      });
      if (
        binding.sessionId !== authority.session_id ||
        binding.freezeId !== freezeIdFromBinding(expectedBinding) ||
        binding.decisionContextVersion !== expectedBinding.context_version ||
        binding.contentHash !== expectedBinding.context_hash ||
        binding.contextId !== expectedBinding.context_id ||
        binding.reportSchemaVersion !== M22_REPORT_SCHEMA_VERSION ||
        binding.snapshotSchemaVersion !== M22_SNAPSHOT_SCHEMA_VERSION ||
        idempotency_key !==
          buildReportIdempotencyKey({
            sessionId: authority.session_id,
            freezeId: freezeIdFromBinding(expectedBinding),
            reportSchemaVersion: M22_REPORT_SCHEMA_VERSION,
          })
      ) {
        return failHandoff("report_binding_mismatch");
      }
      return deepFreezeValue({
        ok: true as const,
        snapshot,
        binding,
        idempotency_key,
      });
    } catch (err) {
      if (err instanceof FreezeBoundReportError) return failHandoff(err.code);
      return failHandoff(err instanceof Error ? err.message : "report_handoff_failed");
    }
  };

  return {
    buildSummary,
    beginUpdate,
    completeUpdate,
    confirmLatestSummary,
    prepareReportHandoff,
    currentReview: currentBoundReview,
    exportIdleState() {
      if (confirmInFlight || confirmSucceeded || persistUncertain)
        throw new Error("freeze_not_checkpointable");
      return cloneJson({ controller: reviewController.exportIdleState(), boundSnapshot,
        instanceNonce, clickSeq, clicks: Array.from(issuedClicks.entries()) });
    },
    restoreIdleState(saved: {
      controller: ReturnType<typeof reviewController.exportIdleState>;
      boundSnapshot: D2ImmutableEvidenceSnapshot | null;
      instanceNonce: string; clickSeq: number; clicks: ReturnType<typeof issuedClicks.entries> extends IterableIterator<infer T> ? T[] : never;
    }) {
      if (clickSeq || boundSnapshot || confirmInFlight || confirmSucceeded || persistUncertain)
        throw new Error("freeze_invalid_checkpoint");
      reviewController.restoreIdleState(saved.controller);
      boundSnapshot = cloneJson(saved.boundSnapshot);
      instanceNonce = saved.instanceNonce;
      clickSeq = saved.clickSeq;
      for (const [id, click] of saved.clicks) issuedClicks.set(id, cloneJson(click));
    },
    discardUncommittedClarification,
    currentSnapshot: () => (boundSnapshot ? cloneJson(boundSnapshot) : null),
    rejectNaturalLanguageConfirm: (session: POJUSessionState, statement: string) => ({
      ok: false as const,
      reason: "natural_language_confirm_unauthorized",
      session,
      statement,
      confirmation_event_count: (session.confirmation_events ?? []).length,
    }),
    nextClickActionId: () => {
      clickSeq += 1;
      const review = currentBoundReview();
      const actionId = `d2_click_${review?.review_id ?? "unbound"}_r${review?.review_revision ?? 0}_${instanceNonce}_${clickSeq}`;
      if (review) {
        issuedClicks.set(actionId, {
          action_id: actionId,
          review_id: review.review_id,
          review_revision: review.review_revision,
          instance_id: instanceNonce,
          consumed: false,
        });
      }
      return actionId;
    },
  };
}
