/**
 * DI21 R3-D1 — light-interview delivery readiness projection.
 *
 * Pure code eligibility over current Session/DC authority. Does not persist,
 * mutate DIR/fact/NA/budget state, invent confirmation events, or grant write
 * authority. Final freeze still uses the original sufficiency contract.
 */

import { dirIntakeAnswerCoverage } from "./intake-answer-coverage";
import { buildProductionNaValidationContextFromSession } from "@/lib/poju/decision-context/na-validation-from-session";
import { aggregateDirStateIntake } from "@/lib/poju/decision-context/dir-aggregator-intake";
import { resolveDirRoleEvidence } from "@/lib/poju/decision-context/role-resolver";
import {
  conflictAffectsPreferredPath,
  dirUnknownAffectsP5Ranking,
  evaluateDecisionSufficiency,
} from "@/lib/poju/decision-context/stop-criteria";
import type {
  Constraint,
  DecisionContext,
  DIR,
  RealityFact,
} from "@/lib/poju/decision-context/types";
import { isLegalFactCombination } from "@/lib/poju/decision-context/fact-combination";
import type { POJUSessionState } from "@/lib/poju/types";
import { canAskOrdinary } from "./budget-ledger";
import {
  evaluateDesiredOutcomeGate,
  evaluateProblemUnderstandingGate,
} from "./intake-layer-gates";
import { inspectIntakeProtectionGate, readIntakeProtection } from "./intake-protection";
import { isActivePendingAnswerResolution } from "./pending-answer-resolution";
import { isActivePendingIntakeControl } from "./pending-intake-control";
import { evaluatePrimaryNeedStructuralEligibility } from "./report-need-primary-contract";
import {
  REPORT_INFORMATION_NEEDS,
  type ReportInformationNeed,
} from "./report-information-needs.v1";
import { computeInformationCollectionProgress } from "./information-collection-progress";
import type { ReviewDecision } from "./types";
import { computeReportSectionCoverage } from "./report-section-coverage";
import {
  findValidatedVolunteeredBinding,
  validateLightInterviewD1CorrectionInheritance,
  volunteeredConstraintLooksLikeD1Evidence,
  volunteeredFactLooksLikeD1Evidence,
} from "./light-interview-evidence";

export type LightInterviewDeliveryDisposition =
  | "continue_collecting"
  | "ready_for_review"
  | "dedicated_flow"
  | "blocked";

export type LightInterviewDeliveryBlockedReason =
  | "insufficient_required_information"
  | "budget_exhausted"
  | "no_authorized_need"
  | "evidence_not_admissible";

export type LightInterviewDeliveryMissing = {
  dir_id: string;
  role_code: string;
  need_ids: string[];
  reason: string;
};

export type LightInterviewConfirmableTarget = {
  kind: "fact" | "constraint";
  id: string;
  source_turn_id: string;
};

export type LightInterviewDeliveryReadiness = {
  disposition: LightInterviewDeliveryDisposition;
  missing: LightInterviewDeliveryMissing[];
  confirmable_targets: LightInterviewConfirmableTarget[];
  boundary_dir_ids: string[];
  blocking_conflict_ids: string[];
  blocked_reason?: LightInterviewDeliveryBlockedReason;
  material_gap_need_ids: string[];
  /** A live sent question may still be answered. Independent of sending the next question. */
  can_accept_existing_answer: boolean;
  /** Another ordinary question may be sent. Cap reached makes this false even while a last answer is pending. */
  can_send_another_ordinary_question: boolean;
};

export type InspectLightInterviewDeliveryReadinessInput = {
  session: POJUSessionState;
  now: string;
  persist_ok?: boolean;
  refinement?: PartialAnswerRefinement;
  answered_source_turn_id?: string | null;
};

const CONSTRAINT_ROLES = new Set(["hard_constraint", "soft_constraint"]);

function parseBareRole(roleCode: string): string {
  const match = /^v1\/dir\/[^/]+\/role\/(.+)$/.exec(roleCode);
  return match?.[1] ?? roleCode;
}

function userMessageExists(session: POJUSessionState, sourceTurnId: string): boolean {
  return (session.messages ?? []).some(
    (row) =>
      row.role === "user" &&
      row.client_id === sourceTurnId &&
      row.content.trim().length > 0 &&
      row.is_rejected !== true,
  );
}

export function lightInterviewNeedAllowedByCurrentGaps(
  needId: string,
  gapNeedIds: readonly string[],
): boolean {
  if (gapNeedIds.includes(needId)) return true;
  const selected = REPORT_INFORMATION_NEEDS.find((row) => row.need_id === needId);
  if (!selected) return false;
  const selectedKeys = new Set(
    (selected.fact_role_refs ?? []).map((row) => `${row.dir_id}:${row.fact_role}`),
  );
  if (selectedKeys.size === 0) return false;
  return gapNeedIds.some((gapId) => {
    const gap = REPORT_INFORMATION_NEEDS.find((row) => row.need_id === gapId);
    return (gap?.fact_role_refs ?? []).some((row) =>
      selectedKeys.has(`${row.dir_id}:${row.fact_role}`),
    );
  });
}

function factHasRole(fact: RealityFact, dirId: string, role: string): boolean {
  const bare = parseBareRole(role);
  const roles = fact.fact_roles ?? [];
  return (
    (fact.related_dir_ids ?? []).includes(dirId) &&
    (roles.includes(bare) || roles.includes(`v1/dir/${dirId}/role/${bare}`))
  );
}

function factHasBeenCorrected(dc: DecisionContext, factId: string): boolean {
  return dc.reality_facts.some((row) => (row.corrects_fact_ids ?? []).includes(factId));
}

function needIdsForDir(dirId: string): string[] {
  return REPORT_INFORMATION_NEEDS.filter((need) => need.dir_ids.includes(dirId)).map(
    (need) => need.need_id,
  );
}

function isHardReportNeed(need: ReportInformationNeed): boolean {
  if (need.source_kind !== "decision_context") return false;
  if (need.ask_policy !== "ask_if_material") return false;
  return need.readiness_effect === "block_when_missing" || need.necessity === "required";
}

function dedicatedFlowReason(session: POJUSessionState, now: string): string | null {
  if (isActivePendingAnswerResolution(session.pending_answer_resolution)) {
    return "pending_answer";
  }
  if (isActivePendingIntakeControl(session.pending_intake_control)) {
    return "pending_control";
  }
  const gate = inspectIntakeProtectionGate(readIntakeProtection(session), Date.parse(now));
  if (gate.block_model) return `protection_${gate.action}`;
  return null;
}

function blockingConflictIds(dc: DecisionContext): string[] {
  return dc.conflicts
    .filter(
      (row) =>
        (row.state === "open" || row.state === "unresolved_in_final") &&
        conflictAffectsPreferredPath(row),
    )
    .map((row) => row.conflict_id);
}

const REPRESENTABLE_ANSWER_CLASSES = new Set(["invalid_input", "off_topic"]);

function lastSentAssistantIndex(session: POJUSessionState): number {
  const last = session.decision_understanding?.last_sent_question;
  if (!last?.plan_id) return -1;
  const messages = session.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const row = messages[i]!;
    if (row.role !== "assistant") continue;
    const stamped = row.meta?.di2_authorized_ask_plan_id;
    if (stamped && stamped === last.plan_id) return i;
    if (last.question_text && row.content.includes(last.question_text)) return i;
  }
  return -1;
}

function answerSourceForTurn(session: POJUSessionState, sourceTurnId: string) {
  return (session.intake_answer_sources ?? []).find((row) => row.source_turn_id === sourceTurnId);
}

function sourceTurnConsumedSentQuestion(
  session: POJUSessionState,
  sourceTurnId: string,
): boolean {
  const record = answerSourceForTurn(session, sourceTurnId);
  const classification = record?.interpretation?.classification;
  if (classification && !REPRESENTABLE_ANSWER_CLASSES.has(classification)) return true;
  const dc = session.decision_context;
  if (!dc) return false;
  return (
    dc.reality_facts.some((row) => row.source_turn_id === sourceTurnId) ||
    dc.constraints.some((row) => row.source_turn_id === sourceTurnId)
  );
}

/**
 * True when a successfully sent ordinary question still needs a legal answer.
 * A later invalid/off-topic reply re-presents the same plan, so it does not
 * consume the sent question. Budget exhaustion must not flip this to false.
 */
export function lastSentAwaitingOrdinaryAnswer(
  session: POJUSessionState,
  answeredSourceTurnId?: string | null,
): boolean {
  const last = session.decision_understanding?.last_sent_question;
  if (!last) return false;
  const assistantIndex = lastSentAssistantIndex(session);
  if (assistantIndex < 0) return false;
  if (answeredSourceTurnId) {
    if (sourceTurnConsumedSentQuestion(session, answeredSourceTurnId)) return false;
    const boundUser = (session.messages ?? []).some(
      (row) => row.role === "user" && row.client_id === answeredSourceTurnId,
    );
    if (boundUser) return true;
  }
  const usersAfter = (session.messages ?? [])
    .slice(assistantIndex + 1)
    .filter((row) => row.role === "user" && Boolean(row.client_id));
  if (usersAfter.length === 0) return true;
  const latest = usersAfter[usersAfter.length - 1]!;
  return !sourceTurnConsumedSentQuestion(session, latest.client_id!);
}

export type LightInterviewAnswerAcceptResult = {
  ok: boolean;
  reason: string | null;
};

/**
 * Accept a reply to an already-sent question. Reaching the ordinary send cap
 * does not revoke this right. Sending the next question is a separate check.
 */
export function canAcceptExistingAnswer(input: {
  session: POJUSessionState;
  now: string;
  source_turn_id?: string | null;
}): LightInterviewAnswerAcceptResult {
  const dedicated = dedicatedFlowReason(input.session, input.now);
  if (dedicated) return { ok: false, reason: dedicated };
  const last = input.session.decision_understanding?.last_sent_question;
  if (!last?.plan_id) return { ok: false, reason: "missing_sent_plan" };
  const assistantIndex = lastSentAssistantIndex(input.session);
  if (assistantIndex < 0) return { ok: false, reason: "missing_assistant_message" };
  const assistant = (input.session.messages ?? [])[assistantIndex];
  const stamped = assistant?.meta?.di2_authorized_ask_plan_id;
  if (stamped && stamped !== last.plan_id) return { ok: false, reason: "stale_plan" };
  if (input.source_turn_id) {
    if (!userMessageExists(input.session, input.source_turn_id)) {
      return { ok: false, reason: "missing_user_answer" };
    }
    const usersAfter = (input.session.messages ?? [])
      .slice(assistantIndex + 1)
      .filter((row) => row.role === "user");
    if (!usersAfter.some((row) => row.client_id === input.source_turn_id)) {
      return { ok: false, reason: "answer_not_bound_to_sent_question" };
    }
    if (sourceTurnConsumedSentQuestion(input.session, input.source_turn_id)) {
      return { ok: false, reason: "answer_already_consumed" };
    }
    return { ok: true, reason: null };
  }
  if (!lastSentAwaitingOrdinaryAnswer(input.session, null)) {
    return { ok: false, reason: "no_awaiting_sent_question" };
  }
  return { ok: true, reason: null };
}

function lastSentUnprocessed(
  session: POJUSessionState,
  answeredSourceTurnId: string | null | undefined,
): boolean {
  return lastSentAwaitingOrdinaryAnswer(session, answeredSourceTurnId);
}

// The same non-ranking boundary as volunteered estimates, with the
// ordinary sent plan and the audited write as the independent proof.
function directEstimateSource(session: POJUSessionState, fact: RealityFact, dir: string, role: string): boolean {
  const source = fact.source_turn_id;
  if (!source || !fact.statement.trim() || volunteeredFactLooksLikeD1Evidence(session, fact)) return false;
  const record = answerSourceForTurn(session, source);
  const bare = parseBareRole(role);
  if (record?.turn_kind !== "ordinary_answer" || !record.sent_question_id ||
      !record.sent_question_text || !record.authorized_dir_ids.includes(dir) ||
      !record.authorized_role_codes.includes("v1/dir/"+dir+"/role/"+bare) ||
      !record.authorized_need_ids?.some(id => needIdsForDir(dir).includes(id))) return false;
  const index = session.messages.findIndex(m => m.role === "user" && !m.is_rejected &&
    m.client_id === source && m.content.trim() === record.raw_user_statement);
  const sent = session.messages[index-1];
  if (sent?.role !== "assistant" || sent.is_rejected || !sent.meta?.di2_authorized_ask_displayed ||
      sent.meta.di2_authorized_ask_plan_id !== record.sent_question_id ||
      !sent.content.includes(record.sent_question_text)) return false;
  return record.interpretation?.writes.some(w =>
    w.kind === "reality_fact" && w.dir_id === dir && w.fact_role === bare &&
    w.status === "unverified" && w.verification_level === "user_estimate" &&
    !w.corrects_fact_ids.length && w.locators.some(loc =>
      loc.source_turn_id === source && loc.source_quote === fact.statement &&
      loc.located_start != null && loc.located_start >= 0 && loc.located_end != null &&
      loc.located_end <= record.raw_user_statement.length &&
      record.raw_user_statement.slice(loc.located_start, loc.located_end) === fact.statement)) === true;
}

function explicitFactConfirmable(
  session: POJUSessionState,
  dc: DecisionContext,
  fact: RealityFact,
  dirId: string,
  role: string,
): boolean {
  if (!factHasRole(fact, dirId, role)) return false;
  if (fact.status !== "unverified" || fact.verification_level !== "user_asserted") return false;
  if (fact.user_confirmed === true) return false;
  if (!isLegalFactCombination(fact.status, fact.verification_level)) return false;
  const source = fact.source_turn_id?.trim() ?? "";
  if (!source || !userMessageExists(session, source)) return false;
  if (!fact.statement.trim()) return false;
  const inherited = validateLightInterviewD1CorrectionInheritance({
    session,
    fact,
    dir_id: dirId,
    role: parseBareRole(role),
  });
  if (!inherited.ok && volunteeredFactLooksLikeD1Evidence(session, fact)) {
    const binding = findValidatedVolunteeredBinding({
      session,
      source_turn_id: source,
      dir_id: dirId,
      role: parseBareRole(role),
      statement: fact.statement,
      fact,
    });
    if (!binding) return false;
  }
  if (factHasBeenCorrected(dc, fact.fact_id)) return false;
  const blocked = dc.conflicts.some(
    (row) =>
      (row.state === "open" || row.state === "unresolved_in_final") &&
      conflictAffectsPreferredPath(row) &&
      row.fact_ids.includes(fact.fact_id),
  );
  return !blocked;
}

function explicitConstraintConfirmable(
  session: POJUSessionState,
  constraint: Constraint,
  dirId: string,
  role: string,
): boolean {
  const bare = parseBareRole(role);
  if (!CONSTRAINT_ROLES.has(bare)) return false;
  if (bare === "hard_constraint" && constraint.rigidity !== "hard") return false;
  if (bare === "soft_constraint" && constraint.rigidity !== "soft") return false;
  if (!(constraint.related_dir_ids ?? []).includes(dirId)) return false;
  if (constraint.status !== "unverified" || constraint.verification_level !== "user_asserted") {
    return false;
  }
  if (constraint.user_confirmed === true) return false;
  if (!isLegalFactCombination(constraint.status, constraint.verification_level)) return false;
  const source = constraint.source_turn_id?.trim() ?? "";
  if (!source || !userMessageExists(session, source)) return false;
  if (!constraint.statement.trim()) return false;
  if (volunteeredConstraintLooksLikeD1Evidence(session, constraint)) {
    const binding = findValidatedVolunteeredBinding({
      session,
      source_turn_id: source,
      dir_id: dirId,
      role: bare,
      statement: constraint.statement,
      constraint,
    });
    if (!binding) return false;
  }
  return true;
}

function missingReasonForRole(input: {
  facts: RealityFact[];
  constraints: Constraint[];
  dirId: string;
  role: string;
}): string {
  const facts = input.facts.filter((row) => factHasRole(row, input.dirId, input.role));
  if (facts.some((row) => row.verification_level === "user_estimate")) {
    return "estimate_only";
  }
  if (facts.some((row) => row.status === "unknown" || row.status === "declined")) {
    return "unknown_or_declined";
  }
  if (facts.some((row) => row.status === "unverified" && row.verification_level !== "user_asserted")) {
    return "unverified_not_explicit";
  }
  if (
    input.constraints.some(
      (row) =>
        (row.related_dir_ids ?? []).includes(input.dirId) &&
        (row.status === "unknown" ||
          row.status === "declined" ||
          row.verification_level === "user_estimate"),
    )
  ) {
    return "constraint_boundary_or_estimate";
  }
  if (facts.length === 0 && input.constraints.length === 0) return "no_legal_evidence";
  return "evidence_not_admissible";
}

function ordinaryAskBudgetAvailable(session: POJUSessionState): boolean {
  const budget = session.decision_understanding?.budget;
  if (!budget) return false;
  if ((budget.remaining_hard_budget ?? 0) <= 0) return false;
  if (!canAskOrdinary(budget)) return false;
  const cap = budget.core_round_hard_cap ?? 7;
  const clarification = budget.clarification_rounds ?? 0;
  const ordinaryAsked = Math.max(0, (budget.session_asked_count ?? 0) - clarification);
  if (ordinaryAsked >= cap) return false;
  return true;
}

/** Whether another ordinary question may be sent. Independent of answering a live send. */
export function canSendAnotherOrdinaryQuestion(session: POJUSessionState): boolean {
  return ordinaryAskBudgetAvailable(session);
}

// An intake role can have grounded evidence and still need one specific
// detail. This capability lives only through planning the current turn.
// Never deserialize one from the model, client history, or a stored plan.
const verifiedPartial = Symbol("verified partial answer");
export type PartialAnswerRefinement = {
  readonly [verifiedPartial]: true;
  readonly dc: DecisionContext;
  readonly need: string;
  readonly dir: string;
  readonly role: string;
  readonly source: string;
  readonly question: string;
};

export function bindPartialAnswerRefinement(
  session: POJUSessionState, source: string, next: {need_id:string; question:string; reason:string},
  allowVolunteered = false,
): PartialAnswerRefinement | undefined {
  const dc = session.decision_context;
  const last = session.decision_understanding?.last_sent_question;
  const record = answerSourceForTurn(session, source);
  const audit = record?.interpretation;
  const dir = last?.dir_ids[0];
  const need = next.need_id;
  if (!dc || !last || !dir || last.conflict_clarification ||
      last.need_ids?.length !== 1 ||
      record?.turn_kind !== "ordinary_answer" || record.sent_question_id !== last.plan_id ||
      record.sent_question_text !== last.question_text ||
      record.authorized_need_ids?.length !== 1 || record.authorized_need_ids[0] !== last.need_ids[0] ||
      audit?.classification !== "partial_answer" || audit.rejections.length || audit.unresolved.length ||
      !session.messages.some(m => m.role === "user" && m.client_id === source &&
        !m.is_rejected && m.content.trim() === record.raw_user_statement)) return;

  const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\p{P}\s]+/gu,"");
  const q = fold(next.question);
  if (!q || !next.reason.trim() || q === fold(next.reason) ||
      session.intake_answer_sources?.some(r => fold(r.sent_question_text) === q)) return;
  // A partial answer may refine a different, newly volunteered direction.
  // Require its own signed source binding, not the previous question's grant.
  // Only the question can use this proof; coverage and confirmation cannot.
  const direct = last.need_ids[0] === need;
  if (!direct && !allowVolunteered) return;
  for (const write of audit.writes) {
    const role = "v1/dir/" + write.dir_id + "/role/" + write.fact_role;
    if (write.status !== "unverified" || write.verification_level !== "user_asserted" ||
        write.corrects_fact_ids.length) continue;
    if (direct && (!last.dir_ids.includes(write.dir_id) || !record.authorized_dir_ids.includes(write.dir_id) ||
        !last.fact_role_codes?.includes(role) || !record.authorized_role_codes.includes(role))) continue;
    for (const loc of write.locators) {
      if (loc.source_turn_id !== source || !loc.source_quote || loc.located_start == null ||
          loc.located_end == null || record.raw_user_statement.slice(loc.located_start,loc.located_end) !== loc.source_quote) continue;
      if (!direct && !record.volunteered_bindings?.some(b=>
          b.origin==="ordinary_volunteered" && b.source_turn_id===source && b.need_id===need &&
          b.dir_id===write.dir_id && b.role_code===write.fact_role && b.source_quote===loc.source_quote &&
          b.source_start===loc.located_start && b.source_end===loc.located_end)) continue;
      const matches = (row: RealityFact | Constraint) =>
        row.source_turn_id === source && row.statement === loc.source_quote;
      if (write.kind === "reality_fact" ? dc.reality_facts.some(f =>
          matches(f) && explicitFactConfirmable(session,dc,f,write.dir_id,role)) :
          write.kind === "constraint" && dc.constraints.some(c =>
          matches(c) && explicitConstraintConfirmable(session,c,write.dir_id,role))) {
        return { [verifiedPartial]:true, dc, need, dir:write.dir_id, role, source, question:next.question };
      }
    }
  }
}

function authorizedNeedIds(
  session: POJUSessionState,
  missing: LightInterviewDeliveryMissing[],
  refinement?: PartialAnswerRefinement,
): string[] {
  // A missing role is not necessarily askable (e.g. an unconfirmed estimate).
  // Its evidence still blocks review, but it cannot veto an independent Need.
  const needIds = new Set<string>();
  for (const row of missing) {
    const candidates = row.need_ids.length > 0 ? row.need_ids : needIdsForDir(row.dir_id);
    for (const needId of candidates) {
      const eligible = evaluatePrimaryNeedStructuralEligibility({
        need_id: needId,
        refinement,
        blueprint: session.decision_blueprint,
        dc: session.decision_context,
      });
      if (!eligible.eligible) continue;
      needIds.add(needId);
    }
  }
  return [...needIds];
}

function applicableRequiredDirs(session: POJUSessionState, dc: DecisionContext): DIR[] {
  const blueprintIds = new Set(session.decision_blueprint?.dir_ids ?? []);
  return dc.dirs.filter((dir) => {
    if (dir.id_lifecycle !== "active") return false;
    if (blueprintIds.size > 0 && !blueprintIds.has(dir.dir_id)) return false;
    const hardNeed = REPORT_INFORMATION_NEEDS.some(
      (need) => isHardReportNeed(need) && need.dir_ids.includes(dir.dir_id),
    );
    return hardNeed || dirUnknownAffectsP5Ranking(dir);
  });
}

// Only optional active directions can be excluded by the model.
export function conditionalReviewScope(session: POJUSessionState) {
  const dc = session.decision_context;
  const ids = session.decision_blueprint?.dir_ids;
  if (!dc || !ids?.length) return [];
  const required = new Set(applicableRequiredDirs(session, dc));
  return dc.dirs.filter(dir => dir.id_lifecycle === "active" && ids.includes(dir.dir_id) &&
    dir.required_fact_roles.length && !required.has(dir)).map(dir => dir.dir_id);
}

export function conditionalQuestionIds(session: POJUSessionState) {
  const dirs = conditionalReviewScope(session);
  return REPORT_INFORMATION_NEEDS.filter(n => n.source_kind === "decision_context" &&
    n.ask_policy === "ask_if_material" && n.dir_ids.some(id => dirs.includes(id)) &&
    evaluatePrimaryNeedStructuralEligibility({need_id:n.need_id, blueprint:session.decision_blueprint,
      dc:session.decision_context}).eligible).map(n => n.need_id);
}

// Use only post-write, authorized gaps. Resolved boundaries and dedicated
// clarifications never grant a new ordinary ask.
export function interviewPrerequisite(session: POJUSessionState, gaps: readonly string[]): string | undefined {
  const dc=session.decision_context;
  if (!dc) return;
  for (const id of ["DIR-DEF-QUESTION","DIR-DEF-OUTCOME"]) {
    const need="need:dc:"+id;
    const dir=dc.dirs.find(row=>row.dir_id===id && row.id_lifecycle==="active");
    if (dir && gaps.includes(need) && !dirIntakeAnswerCoverage(dc,dir).answered) return need;
  }
}

export type ReviewProposal = {
  dilemma?: {state:"clear"|"changed"; question:string; quote:string; proposal?:string};
  selected?: string;
  boundaries?: unknown[];
  topic?: {anchor:string; question:string; related:string[]};
  decision?: unknown;
  repair?: (allowed?: string[]) => Promise<unknown>;
  repairedQuestion?: import("./light-interview-primary").LightInterviewPrimaryByproducts["alternative"];
};

// Recount applicable roles on the post-write snapshot after the independent
// evidence, conflict and unknown checks. Never trust a proposed percentage.
export function reviewCoverage(session: POJUSessionState, proposal: unknown,
  inspected: LightInterviewDeliveryReadiness) {
  const dc = session.decision_context, blueprint = session.decision_blueprint;
  if (!dc || !blueprint || inspected.disposition !== "ready_for_review" ||
      inspected.missing.length || inspected.blocking_conflict_ids.length ||
      !proposal || typeof proposal !== "object") return null;
  const {decision,reason,not_material} = proposal as Partial<ReviewDecision>;
  const optional = conditionalReviewScope(session);
  if (typeof decision !== "string" || !decision.trim() || decision.length > 480 ||
      typeof reason !== "string" || !reason.trim() || reason.length > 800 ||
      !Array.isArray(not_material) || !not_material.every(id => optional.includes(id))) return null;
  const count = (dir_ids: string[]) => computeInformationCollectionProgress({
    dc, blueprint:{...blueprint,dir_ids},
    verifiedConstraint: (id,role) => dc.constraints.some(c =>
      explicitConstraintConfirmable(session,c,id,role)),
  });
  // A later supplement may now answer a previously excluded direction.
  const omitted = new Set(not_material.filter(id => !count([id]).complete));
  const progress = count(blueprint.dir_ids.filter(id => !omitted.has(id)));
  if (!progress.complete || !progress.total_count || progress.collected_count !== progress.total_count) return null;
  return { readiness_progress: progress, review_decision: {
    decision:decision.trim(), reason:reason.trim(), not_material:[...omitted],
  }, current_intake_layer:"final_understanding_review" as const };
}

function stampDeliveryAskGates(
  session: POJUSessionState,
  now: string,
  answeredSourceTurnId: string | null | undefined,
  partial: Omit<
    LightInterviewDeliveryReadiness,
    "can_accept_existing_answer" | "can_send_another_ordinary_question"
  >,
): LightInterviewDeliveryReadiness {
  const accept = canAcceptExistingAnswer({
    session,
    now,
    source_turn_id: answeredSourceTurnId,
  });
  return {
    ...partial,
    can_accept_existing_answer: accept.ok,
    can_send_another_ordinary_question:
      partial.disposition === "continue_collecting" && canSendAnotherOrdinaryQuestion(session),
  };
}

export async function inspectLightInterviewDeliveryReadiness(
  input: InspectLightInterviewDeliveryReadinessInput,
): Promise<LightInterviewDeliveryReadiness> {
  const session = input.session;
  const finish = (
    partial: Omit<
      LightInterviewDeliveryReadiness,
      "can_accept_existing_answer" | "can_send_another_ordinary_question"
    >,
  ) => stampDeliveryAskGates(session, input.now, input.answered_source_turn_id, partial);
  const empty = finish({
    disposition: "blocked",
    missing: [],
    confirmable_targets: [],
    boundary_dir_ids: [],
    blocking_conflict_ids: [],
    blocked_reason: "evidence_not_admissible",
    material_gap_need_ids: [],
  });
  const dc = session.decision_context;
  if (!dc || !session.decision_blueprint) return empty;
  if (input.persist_ok === false) {
    return finish({
      disposition: "blocked",
      missing: [],
      confirmable_targets: [],
      boundary_dir_ids: [],
      blocking_conflict_ids: [],
      blocked_reason: "evidence_not_admissible",
      material_gap_need_ids: [],
    });
  }

  const dedicated = dedicatedFlowReason(session, input.now);
  const blocking = blockingConflictIds(dc);
  if (dedicated || blocking.length > 0) {
    return finish({
      disposition: "dedicated_flow",
      missing: [],
      confirmable_targets: [],
      boundary_dir_ids: [],
      blocking_conflict_ids: blocking,
      material_gap_need_ids: [],
    });
  }

  const problem = evaluateProblemUnderstandingGate(dc);
  const desired = evaluateDesiredOutcomeGate(dc);
  void computeReportSectionCoverage({
    dc,
    blueprint: session.decision_blueprint,
    now: input.now,
  });
  void evaluateDecisionSufficiency(dc);

  let na;
  try {
    na = await buildProductionNaValidationContextFromSession(session, {
      nowIso: input.now,
    });
  } catch {
    return empty;
  }

  const refinement = input.refinement?.dc === dc && input.refinement.source === input.answered_source_turn_id
    ? input.refinement : undefined;
  const missing: LightInterviewDeliveryMissing[] = [];
  const confirmable: LightInterviewConfirmableTarget[] = [];
  const boundaryDirIds: string[] = [];
  const seenConfirmable = new Set<string>();
  const seenMissingSource = new Set<string>();

  for (const dir of applicableRequiredDirs(session, dc)) {
    const aggregated = aggregateDirStateIntake(
      dir,
      dc.reality_facts,
      dc.conflicts,
      dc.constraints,
      dc.explicit_na_evidence ?? [],
      na,
    );
    if (aggregated.current_state === "n_a" || aggregated.current_state === "known") {
      continue;
    }
    if (aggregated.current_state === "conflict") {
      return finish({
        disposition: "dedicated_flow",
        missing: [],
        confirmable_targets: [],
        boundary_dir_ids: [],
        blocking_conflict_ids: blockingConflictIds(dc),
        material_gap_need_ids: [],
      });
    }
    if (!dirUnknownAffectsP5Ranking(dir)) {
      const hard = REPORT_INFORMATION_NEEDS.some(
        (need) => isHardReportNeed(need) && need.dir_ids.includes(dir.dir_id),
      );
      if (!hard) {
        boundaryDirIds.push(dir.dir_id);
        continue;
      }
    }
    for (const role of dir.required_fact_roles) {
      const resolved = resolveDirRoleEvidence({
        dir,
        roleCode: role,
        realityFacts: dc.reality_facts,
        constraints: dc.constraints,
        explicitNaEvidence: dc.explicit_na_evidence ?? [],
        conflicts: dc.conflicts,
        naValidation: na,
      });
      if (resolved.state === "confirmed" || resolved.state === "n_a") continue;
      if (resolved.state === "conflict") {
        return finish({
          disposition: "dedicated_flow",
          missing: [],
          confirmable_targets: [],
          boundary_dir_ids: [],
          blocking_conflict_ids: blockingConflictIds(dc),
          material_gap_need_ids: [],
        });
      }
      const factTargets = dc.reality_facts.filter((fact) =>
        explicitFactConfirmable(session, dc, fact, dir.dir_id, role),
      );
      const constraintTargets = dc.constraints.filter((constraint) =>
        explicitConstraintConfirmable(session, constraint, dir.dir_id, role),
      );
      if (factTargets.length > 0 || constraintTargets.length > 0) {
        // Preserve actual evidence/coverage. Only this proposal stays open,
        // not every other Need or alias sharing this report role.
        if (refinement?.dir === dir.dir_id && parseBareRole(refinement.role) === parseBareRole(role)) {
          missing.push({dir_id:dir.dir_id, role_code:role,
            need_ids:[refinement.need], reason:"partial_answer_detail"});
        }
        for (const fact of factTargets) {
          const key = `fact:${fact.fact_id}`;
          if (seenConfirmable.has(key)) continue;
          seenConfirmable.add(key);
          confirmable.push({
            kind: "fact",
            id: fact.fact_id,
            source_turn_id: fact.source_turn_id ?? "",
          });
        }
        for (const constraint of constraintTargets) {
          const key = `constraint:${constraint.constraint_id}`;
          if (seenConfirmable.has(key)) continue;
          seenConfirmable.add(key);
          confirmable.push({
            kind: "constraint",
            id: constraint.constraint_id,
            source_turn_id: constraint.source_turn_id ?? "",
          });
        }
        continue;
      }
      // Intake cannot ask an already answered non-ranking role again.
      // Keep a source-verified estimate as an explicit information
      // boundary only. It never enters the confirmation target set.
      if (!dirUnknownAffectsP5Ranking(dir) && dc.reality_facts.some(fact =>
        factHasRole(fact, dir.dir_id, role) &&
        fact.status === "unverified" && fact.verification_level === "user_estimate" &&
        !fact.user_confirmed && !factHasBeenCorrected(dc, fact.fact_id) &&
        (directEstimateSource(session, fact, dir.dir_id, role) || findValidatedVolunteeredBinding({
          session, source_turn_id: fact.source_turn_id ?? "", dir_id: dir.dir_id,
          role: parseBareRole(role), statement: fact.statement, fact,
        }) !== null)
      )) {
        if (!boundaryDirIds.includes(dir.dir_id)) boundaryDirIds.push(dir.dir_id);
        continue;
      }
      const companionTurn =
        dc.reality_facts.find((fact) => factHasRole(fact, dir.dir_id, role))?.source_turn_id ??
        dc.constraints.find((row) => (row.related_dir_ids ?? []).includes(dir.dir_id))
          ?.source_turn_id ??
        null;
      const missingKey = companionTurn ? `${companionTurn}:${dir.dir_id}` : `${dir.dir_id}:${role}`;
      if (seenMissingSource.has(missingKey)) continue;
      seenMissingSource.add(missingKey);
      missing.push({
        dir_id: dir.dir_id,
        role_code: role,
        need_ids: needIdsForDir(dir.dir_id),
        reason: missingReasonForRole({
          facts: dc.reality_facts,
          constraints: dc.constraints,
          dirId: dir.dir_id,
          role,
        }),
      });
    }
  }

  const layerOk = problem.passed && desired.passed;
  const unprocessed = lastSentUnprocessed(session, input.answered_source_turn_id);
  const authorized = authorizedNeedIds(session, missing, refinement);
  const acceptExisting = canAcceptExistingAnswer({
    session,
    now: input.now,
    source_turn_id: input.answered_source_turn_id,
  });

  if (!layerOk || unprocessed) {
    if (unprocessed && acceptExisting.ok) {
      return finish({
        disposition: "continue_collecting",
        missing,
        confirmable_targets: confirmable,
        boundary_dir_ids: boundaryDirIds,
        blocking_conflict_ids: [],
        material_gap_need_ids: authorized,
      });
    }
    if (missing.length > 0 && !canSendAnotherOrdinaryQuestion(session) && layerOk) {
      return finish({
        disposition: "blocked",
        missing,
        confirmable_targets: confirmable,
        boundary_dir_ids: boundaryDirIds,
        blocking_conflict_ids: [],
        blocked_reason: "budget_exhausted",
        material_gap_need_ids: [],
      });
    }
    return finish({
      disposition: "continue_collecting",
      missing,
      confirmable_targets: confirmable,
      boundary_dir_ids: boundaryDirIds,
      blocking_conflict_ids: [],
      material_gap_need_ids: authorized,
    });
  }

  if (missing.length === 0) {
    return finish({
      disposition: "ready_for_review",
      missing: [],
      confirmable_targets: confirmable,
      boundary_dir_ids: boundaryDirIds,
      blocking_conflict_ids: [],
      material_gap_need_ids: [],
    });
  }

  if (!canSendAnotherOrdinaryQuestion(session)) {
    return finish({
      disposition: "blocked",
      missing,
      confirmable_targets: confirmable,
      boundary_dir_ids: boundaryDirIds,
      blocking_conflict_ids: [],
      blocked_reason: "budget_exhausted",
      material_gap_need_ids: [],
    });
  }
  if (authorized.length === 0) {
    return finish({
      disposition: "blocked",
      missing,
      confirmable_targets: confirmable,
      boundary_dir_ids: boundaryDirIds,
      blocking_conflict_ids: [],
      blocked_reason: "no_authorized_need",
      material_gap_need_ids: [],
    });
  }
  return finish({
    disposition: "continue_collecting",
    missing,
    confirmable_targets: confirmable,
    boundary_dir_ids: boundaryDirIds,
    blocking_conflict_ids: [],
    material_gap_need_ids: authorized,
  });
}

export function createLightInterviewDeliveryPolicyHook() {
  return async (input: {
    session: POJUSessionState;
    now: string;
    persist_ok: boolean;
    refinement?: PartialAnswerRefinement;
    answered_source_turn_id: string | null;
  }) => {
    const inspected = await inspectLightInterviewDeliveryReadiness({
      session: input.session,
      now: input.now,
      persist_ok: input.persist_ok,
      refinement: input.refinement,
      answered_source_turn_id: input.answered_source_turn_id,
    });
    const canSendNext =
      inspected.disposition === "continue_collecting" &&
      inspected.can_send_another_ordinary_question;
    return {
      disposition: inspected.disposition,
      continue_ordinary_ask: canSendNext,
      stop_ordinary_ask: inspected.disposition !== "dedicated_flow" && !canSendNext,
      material_gap_need_ids: inspected.material_gap_need_ids,
      missing: inspected.missing,
      blocked_reason: inspected.blocked_reason,
      can_accept_existing_answer: inspected.can_accept_existing_answer,
      can_send_another_ordinary_question: inspected.can_send_another_ordinary_question,
    };
  };
}
