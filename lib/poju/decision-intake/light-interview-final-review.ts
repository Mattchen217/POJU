/**
 * DI21 R3-C — final review projection and explicit click authorization.
 *
 * Independent offline module. Builds a traceable summary from committed B2
 * authority, invalidates confirmation on chat input, applies a review-scoped
 * edit through the original AnswerEvent / DC writer path, and grants a
 * single-use handoff only after a structured latest-button event.
 *
 * Does not call models, production routes, confirmUnderstandingAndFreeze,
 * Freeze, report jobs, or billing. Production barrels must not import this.
 */

import { dirDefinitionById } from "@/lib/poju/decision-context/catalog/dir-definition-catalog.v1";
import type {
  DecisionContext,
  RealityFact,
} from "@/lib/poju/decision-context/types";
import type { POJUSessionState } from "@/lib/poju/types";
import {
  FACT_STATEMENT_MAX_CHARS,
  answerEventFromFinalReviewDraft,
  answerEventFromModelDraft,
  correctableFactIds,
  correctablePriorAnswers,
  locateSourceQuote,
} from "./answer-interpretation";
import { recordAnswerInterpretation } from "./answer-source-record";
import { applyAnswerEventToSessionDc } from "./apply-answer-to-dc";
import { resolveDdrIdsForDir } from "./blueprint";
import {
  bumpCoreAfterMaterialWrite,
  isMaterialDcWrite,
} from "./budget-ledger";
import { sessionReadyForFinalConfirm } from "./confirm-and-freeze";
import { resolveAwaitingConflictClarificationTarget } from "./conflict-clarification-primary";
import { evaluateDesiredOutcomeGate } from "./intake-layer-gates";
import {
  inspectIntakeProtectionGate,
  readIntakeProtection,
} from "./intake-protection";
import { lightInterviewFactHasBeenCorrected } from "./light-interview";
import {
  buildLightSpecialInterviewRequest,
  latestValidLightSpecialUserMessage,
  parseLightSpecialInterviewOutput,
  selectLightSpecialFlow,
  type LightSpecialInterviewOutput,
  type LightSpecialInterviewRequest,
} from "./light-interview-special";
import {
  continuableUnresolvedItems,
  isActivePendingAnswerResolution,
  pendingFromAnswerEvent,
  withPendingAnswerResolution,
} from "./pending-answer-resolution";
import { isActivePendingIntakeControl } from "./pending-intake-control";
import {
  REPORT_INFORMATION_NEEDS,
  reportInformationNeedById,
} from "./report-information-needs.v1";
import { evaluatePrimaryNeedStructuralEligibility } from "./report-need-primary-contract";
import type {
  AnswerSourceRecord,
  FinalReviewUpdateBinding,
  ModelAnswerDraft,
} from "./types";
import { refreshDecisionUnderstanding } from "./understanding-state";

const ROLE_CODE_RE = /^v1\/dir\/([^/]+)\/role\/([^/]+)$/;
let finalReviewControllerSeq = 0;

export const LIGHT_INTERVIEW_FINAL_REVIEW_VERSION =
  "di21_r3c_light_interview_final_review_v1" as const;

export type FinalReviewEvidenceStatus =
  | "user_asserted"
  | "user_confirmed"
  | "independently_verified"
  | "user_estimate"
  | "unknown"
  | "declined"
  | "not_applicable"
  | "unverified";

export type FinalReviewEvidenceRef = {
  kind: "reality_fact" | "constraint";
  id: string;
  source_turn_id: string | null;
  status: string;
  verification_level: string;
  user_confirmed: boolean;
  classification: FinalReviewEvidenceStatus;
  statement: string;
  roles: string[];
  related_dir_ids: string[];
  corrects_ids: string[];
  conflict_ids: string[];
  current: boolean;
};

export type FinalReviewKeyDetail = {
  display_text: string;
  evidence_ids: string[];
  classifications: FinalReviewEvidenceStatus[];
};

export type FinalReviewProjection = {
  session_id: string;
  context_id: string;
  context_version: number;
  blueprint_id: string;
  blueprint_version: number;
  understanding_id: string;
  review_revision: number;
  review_id: string;
  operation_id: number;
  decision_question: string | null;
  desired_outcome: string | null;
  key_details: FinalReviewKeyDetail[];
  information_boundaries: string[];
  evidence_refs: FinalReviewEvidenceRef[];
  confirmable: boolean;
};

export type FinalReviewEditReference = {
  kind: "historical_role" | "open_need" | "correction_target";
  role_code: string;
  dir_id: string;
  fact_role: string;
  fact_id?: string;
  need_id?: string;
  source_turn_id?: string | null;
};

export type FinalReviewConfirmEvent = {
  type: "confirm_and_generate_report";
  session_id: string;
  review_id: string;
  review_revision: number;
};

export type FinalReviewHandoff = {
  outcome: "confirmed_for_handoff";
  session_id: string;
  review_id: string;
  review_revision: number;
  context_id: string;
  context_version: number;
  blueprint_version: number;
  understanding_id: string;
};

export type FinalReviewFailure = {
  ok: false;
  reason: string;
  session: POJUSessionState;
};

export type FinalReviewBuildResult =
  | { ok: true; review: FinalReviewProjection; session: POJUSessionState }
  | FinalReviewFailure;

export type FinalReviewPersist = (
  previous: POJUSessionState,
  next: POJUSessionState,
  idempotency_key: string,
) => Promise<{ session: POJUSessionState; committed: boolean; error?: string }>;

export type FinalReviewInterpret = (input: {
  request: LightSpecialInterviewRequest;
  session: POJUSessionState;
  statement: string;
  source_turn_id: string;
  locale: string;
  references: FinalReviewEditReference[];
}) => unknown;

type ControllerState = {
  session_id: string;
  review: FinalReviewProjection | null;
  snapshot: string | null;
  review_revision: number;
  operation_id: number;
  confirm_consumed: boolean;
  destroyed: boolean;
  update_open: boolean;
  last_success: boolean;
  baseline: {
    operation_id: number;
    review_id: string | null;
    snapshot: string;
    session: POJUSessionState;
  } | null;
};

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function fail(
  reason: string,
  session: POJUSessionState,
): FinalReviewFailure {
  return { ok: false, reason, session };
}

function classificationOf(input: {
  status: string;
  verification_level: string;
  user_confirmed: boolean;
}): FinalReviewEvidenceStatus {
  if (input.status === "unknown") return "unknown";
  if (input.status === "declined") return "declined";
  if (input.status === "not_applicable") return "not_applicable";
  if (input.verification_level === "independently_verified") {
    return "independently_verified";
  }
  if (input.user_confirmed || input.status === "confirmed") return "user_confirmed";
  if (input.verification_level === "user_estimate") return "user_estimate";
  if (input.verification_level === "user_asserted") return "user_asserted";
  return "unverified";
}

function conflictIdsForFact(dc: DecisionContext, factId: string): string[] {
  return dc.conflicts
    .filter((row) => (row.fact_ids ?? []).includes(factId))
    .map((row) => row.conflict_id);
}

function currentFact(dc: DecisionContext, fact: RealityFact): boolean {
  if (fact.status === "not_applicable") return false;
  return !lightInterviewFactHasBeenCorrected(dc, fact.fact_id);
}

function desiredOutcomeText(dc: DecisionContext): string | null {
  const gate = evaluateDesiredOutcomeGate(dc);
  const defined = (dc.definition.desired_outcome ?? "").trim();
  if (defined) return defined;
  const supporting = new Set(gate.supporting_fact_ids);
  const fact = dc.reality_facts.find(
    (row) =>
      supporting.has(row.fact_id) &&
      currentFact(dc, row) &&
      ((row.related_dir_ids ?? []).includes("DIR-DEF-OUTCOME") ||
        (row.fact_roles ?? []).includes("desired_outcome")),
  );
  return fact?.statement?.trim() || null;
}

function decisionQuestionText(dc: DecisionContext): string | null {
  const current = (dc.definition.decision_question ?? "").trim();
  return current || null;
}

function projectEvidence(dc: DecisionContext): FinalReviewEvidenceRef[] {
  const refs: FinalReviewEvidenceRef[] = [];
  for (const fact of dc.reality_facts) {
    refs.push({
      kind: "reality_fact",
      id: fact.fact_id,
      source_turn_id: fact.source_turn_id ?? null,
      status: fact.status,
      verification_level: fact.verification_level,
      user_confirmed: fact.user_confirmed === true,
      classification: classificationOf(fact),
      statement: fact.statement,
      roles: [...(fact.fact_roles ?? [])],
      related_dir_ids: [...(fact.related_dir_ids ?? [])],
      corrects_ids: [...(fact.corrects_fact_ids ?? [])],
      conflict_ids: conflictIdsForFact(dc, fact.fact_id),
      current: currentFact(dc, fact),
    });
  }
  for (const constraint of dc.constraints) {
    refs.push({
      kind: "constraint",
      id: constraint.constraint_id,
      source_turn_id: constraint.source_turn_id ?? null,
      status: constraint.status,
      verification_level: constraint.verification_level,
      user_confirmed: constraint.user_confirmed === true,
      classification: classificationOf(constraint),
      statement: constraint.statement,
      roles: [],
      related_dir_ids: [...(constraint.related_dir_ids ?? [])],
      corrects_ids: [],
      conflict_ids: [],
      current:
        constraint.status !== "not_applicable" && constraint.status !== "declined",
    });
  }
  return refs;
}

function projectKeyDetails(refs: FinalReviewEvidenceRef[]): FinalReviewKeyDetail[] {
  const groups = new Map<string, FinalReviewKeyDetail>();
  for (const ref of refs) {
    if (!ref.current) continue;
    const key = ref.statement;
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        display_text: ref.statement,
        evidence_ids: [ref.id],
        classifications: [ref.classification],
      });
      continue;
    }
    existing.evidence_ids.push(ref.id);
    existing.classifications.push(ref.classification);
  }
  return [...groups.values()];
}

function informationBoundaries(
  dc: DecisionContext,
  refs: FinalReviewEvidenceRef[],
): string[] {
  const out: string[] = [...(dc.information_boundaries ?? [])];
  for (const ref of refs) {
    if (!ref.current) continue;
    if (ref.classification === "unknown" || ref.classification === "declined") {
      out.push(`${ref.classification}:${ref.id}`);
    }
  }
  if (!desiredOutcomeText(dc)) out.push("desired_outcome_unspecified");
  if (!decisionQuestionText(dc)) out.push("decision_question_unspecified");
  return [...new Set(out)];
}

function authoritySnapshot(session: POJUSessionState): string {
  const dc = session.decision_context;
  const u = session.decision_understanding;
  const payload = {
    session_id: session.session_id,
    dc_status: dc?.status ?? null,
    context_id: dc?.context_id ?? null,
    context_version: dc?.version ?? null,
    definition: dc?.definition ?? null,
    facts: (dc?.reality_facts ?? []).map((fact) => ({
      fact_id: fact.fact_id,
      statement: fact.statement,
      status: fact.status,
      verification_level: fact.verification_level,
      source_turn_id: fact.source_turn_id,
      user_confirmed: fact.user_confirmed,
      fact_roles: fact.fact_roles ?? [],
      related_dir_ids: fact.related_dir_ids ?? [],
      corrects_fact_ids: fact.corrects_fact_ids ?? [],
    })),
    constraints: (dc?.constraints ?? []).map((constraint) => ({
      constraint_id: constraint.constraint_id,
      statement: constraint.statement,
      status: constraint.status,
      verification_level: constraint.verification_level,
      source_turn_id: constraint.source_turn_id,
      user_confirmed: constraint.user_confirmed,
      related_dir_ids: constraint.related_dir_ids ?? [],
      category: constraint.category,
      rigidity: constraint.rigidity,
    })),
    conflicts: (dc?.conflicts ?? []).map((conflict) => ({
      conflict_id: conflict.conflict_id,
      state: conflict.state,
      fact_ids: conflict.fact_ids,
      resolution: conflict.resolution,
      user_confirmation: conflict.user_confirmation,
    })),
    confirmation_event_ids: (session.confirmation_events ?? []).map(
      (row) => row.event_id ?? null,
    ),
    readiness: u?.readiness ?? null,
    last_sent_plan_id: u?.last_sent_question?.plan_id ?? null,
    understanding_id: u?.understanding_id ?? null,
    blueprint_id: session.decision_blueprint?.blueprint_id ?? null,
    blueprint_version: session.decision_blueprint?.blueprint_version ?? null,
    pending_answer: isActivePendingAnswerResolution(session.pending_answer_resolution),
    pending_control: isActivePendingIntakeControl(session.pending_intake_control),
    pending_conflict: Boolean(resolveAwaitingConflictClarificationTarget(session)),
    protection: readIntakeProtection(session).status,
  };
  return JSON.stringify(payload);
}

function identityConsistent(session: POJUSessionState): string | null {
  const dc = session.decision_context;
  const blueprint = session.decision_blueprint;
  const u = session.decision_understanding;
  if (!dc || dc.status !== "draft") return "dc_not_draft";
  if (!blueprint) return "blueprint_missing";
  if (!u) return "understanding_missing";
  if (u.session_id !== session.session_id) return "understanding_session_mismatch";
  if (u.context_id !== dc.context_id) return "understanding_context_mismatch";
  if (u.context_version !== dc.version) return "understanding_context_version_mismatch";
  if (u.blueprint_version !== blueprint.blueprint_version) {
    return "understanding_blueprint_version_mismatch";
  }
  return null;
}

function blockedByLiveState(
  session: POJUSessionState,
  nowMs: number,
): string | null {
  if (isActivePendingAnswerResolution(session.pending_answer_resolution)) {
    return "pending_answer";
  }
  if (isActivePendingIntakeControl(session.pending_intake_control)) {
    return "pending_control";
  }
  if (resolveAwaitingConflictClarificationTarget(session)) {
    return "conflict_clarification";
  }
  const gate = inspectIntakeProtectionGate(readIntakeProtection(session), nowMs);
  if (gate.block_model) return `protection_${gate.action}`;
  const u = session.decision_understanding;
  if (u?.next_question_plan && u.readiness.can_ask !== false) {
    return "pending_question_plan";
  }
  return null;
}

function reviewEligible(
  session: POJUSessionState,
  lastSuccess: boolean,
  nowMs: number,
): string | null {
  const identity = identityConsistent(session);
  if (identity) return identity;
  if (!lastSuccess) return "operation_incomplete";
  if (!sessionReadyForFinalConfirm(session)) return "not_ready_for_final_review";
  return blockedByLiveState(session, nowMs);
}

function needIsOpenForUser(needId: string, session: POJUSessionState): boolean {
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
}

function catalogRoleLegal(dirId: string, role: string): boolean {
  const def = dirDefinitionById(dirId);
  return Boolean(def?.required_fact_roles.includes(role));
}

export function buildFinalReviewEditReferences(input: {
  session: POJUSessionState;
  review: FinalReviewProjection;
}): FinalReviewEditReference[] {
  const refs: FinalReviewEditReference[] = [];
  const seen = new Set<string>();
  const currentFactIds = new Set(
    input.review.evidence_refs
      .filter((row) => row.kind === "reality_fact" && row.current)
      .map((row) => row.id),
  );
  const sources = new Map(
    (input.session.intake_answer_sources ?? []).map(
      (row) => [row.source_turn_id, row] as const,
    ),
  );
  for (const fact of input.session.decision_context?.reality_facts ?? []) {
    if (!currentFactIds.has(fact.fact_id)) continue;
    const record = fact.source_turn_id ? sources.get(fact.source_turn_id) : undefined;
    if (!record) continue;
    for (const dirId of fact.related_dir_ids ?? []) {
      for (const role of fact.fact_roles ?? []) {
        const code = `v1/dir/${dirId}/role/${role}`;
        if (!record.authorized_role_codes.includes(code)) continue;
        const key = `hist:${code}:${fact.fact_id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        refs.push({
          kind: "historical_role",
          role_code: code,
          dir_id: dirId,
          fact_role: role,
          fact_id: fact.fact_id,
          source_turn_id: fact.source_turn_id,
        });
        refs.push({
          kind: "correction_target",
          role_code: code,
          dir_id: dirId,
          fact_role: role,
          fact_id: fact.fact_id,
          source_turn_id: fact.source_turn_id,
        });
      }
    }
  }
  for (const need of REPORT_INFORMATION_NEEDS) {
    const eligible = evaluatePrimaryNeedStructuralEligibility({
      need_id: need.need_id,
      blueprint: input.session.decision_blueprint,
      dc: input.session.decision_context,
    });
    if (!eligible.eligible) continue;
    if (!needIsOpenForUser(need.need_id, input.session)) continue;
    for (const roleRef of need.fact_role_refs) {
      if (!need.dir_ids.includes(roleRef.dir_id)) continue;
      if (!catalogRoleLegal(roleRef.dir_id, roleRef.fact_role)) continue;
      const ddrs = resolveDdrIdsForDir(
        roleRef.dir_id,
        input.session.decision_blueprint ?? null,
      );
      if (!ddrs.length || ddrs.some((id) => id.startsWith("DDR_FOR_"))) continue;
      const code = `v1/dir/${roleRef.dir_id}/role/${roleRef.fact_role}`;
      const key = `need:${need.need_id}:${code}`;
      if (seen.has(key)) continue;
      seen.add(key);
      refs.push({
        kind: "open_need",
        role_code: code,
        dir_id: roleRef.dir_id,
        fact_role: roleRef.fact_role,
        need_id: need.need_id,
      });
    }
  }
  return refs;
}

function draftFromSpecialOutput(
  parsed: LightSpecialInterviewOutput,
): ModelAnswerDraft | null {
  if (!parsed.answer) return null;
  return {
    classification: parsed.answer.classification,
    extracted_items: parsed.answer.changes.map((change) => ({
      text: (change.text ?? change.source_quote).trim(),
      semantic_kind: change.kind,
      role_hint: null,
      role_code_hint: change.role_code_hint,
      certainty: change.certainty,
      source_quote: change.source_quote,
      source_start: change.source_start ?? null,
      source_end: change.source_end ?? null,
      constraint_category:
        (change.constraint_category as ModelAnswerDraft["extracted_items"][number]["constraint_category"]) ??
        null,
      rigidity:
        (change.rigidity as ModelAnswerDraft["extracted_items"][number]["rigidity"]) ??
        null,
    })),
    unresolved_aspects: [...(parsed.answer.unresolved_aspects ?? [])],
    explanation: parsed.understanding,
    goal_change_target_quote: parsed.goal_change_target_quote,
  };
}

function appendDedicatedAsr(
  session: POJUSessionState,
  record: AnswerSourceRecord,
): POJUSessionState {
  const existing = (session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === record.source_turn_id,
  );
  if (existing) return session;
  return {
    ...session,
    intake_answer_sources: [...(session.intake_answer_sources ?? []), record],
  };
}

function validateCorrectionForReview(input: {
  session: POJUSessionState;
  review: FinalReviewProjection;
  statement: string;
  source_turn_id: string;
  parsed: LightSpecialInterviewOutput;
}): { ok: true; target_fact_id: string; role_code: string } | { ok: false; reason: string } {
  const correction = input.parsed.correction;
  if (!correction) return { ok: false, reason: "correction_binding_missing" };
  const inReview = input.review.evidence_refs.some(
    (row) =>
      row.kind === "reality_fact" &&
      row.current &&
      row.id === correction.target_fact_id,
  );
  if (!inReview) return { ok: false, reason: "correction_target_not_in_current_review" };
  const priors = correctablePriorAnswers(input.session, input.source_turn_id);
  const prior = priors.find((row) => row.role_code === correction.role_code);
  if (!prior) return { ok: false, reason: "correction_role_not_historically_authorized" };
  if (!prior.fact_ids.includes(correction.target_fact_id)) {
    return { ok: false, reason: "correction_target_not_in_session_history" };
  }
  const oldFact = (input.session.decision_context?.reality_facts ?? []).find(
    (row) => row.fact_id === correction.target_fact_id,
  );
  if (!oldFact) return { ok: false, reason: "correction_target_missing" };
  const roleMatch = ROLE_CODE_RE.exec(correction.role_code);
  if (!roleMatch) return { ok: false, reason: "correction_role_illegal" };
  if (
    !(oldFact.related_dir_ids ?? []).includes(roleMatch[1]!) ||
    !(oldFact.fact_roles ?? []).includes(roleMatch[2]!)
  ) {
    return { ok: false, reason: "correction_role_mismatch" };
  }
  if (lightInterviewFactHasBeenCorrected(input.session.decision_context, oldFact.fact_id)) {
    return { ok: false, reason: "correction_target_superseded" };
  }
  const corrected = correctableFactIds(
    input.session,
    input.source_turn_id,
    roleMatch[1]!,
    roleMatch[2]!,
  );
  if (corrected.length > 1) return { ok: false, reason: "correction_multiple_targets" };
  if (corrected.length !== 1 || corrected[0] !== correction.target_fact_id) {
    return { ok: false, reason: "correction_target_not_unique" };
  }
  const changes = input.parsed.answer?.changes ?? [];
  if (changes.length !== 1) return { ok: false, reason: "correction_requires_single_replacement" };
  const change = changes[0]!;
  if (change.kind !== "reality_fact") {
    return { ok: false, reason: "correction_constraint_overwrite_unsupported" };
  }
  if (change.role_code_hint !== correction.role_code) {
    return { ok: false, reason: "correction_role_mismatch" };
  }
  const located = locateSourceQuote(
    change.source_quote,
    input.statement.trim(),
    change.source_start != null && change.source_end != null
      ? { source_start: change.source_start, source_end: change.source_end }
      : undefined,
  );
  if (!located.ok) return { ok: false, reason: `correction_source_${located.reason}` };
  return {
    ok: true,
    target_fact_id: correction.target_fact_id,
    role_code: correction.role_code,
  };
}

function authorizeSupplementTargets(input: {
  session: POJUSessionState;
  review: FinalReviewProjection;
  references: FinalReviewEditReference[];
  draft: ModelAnswerDraft;
}):
  | {
      ok: true;
      role_codes: string[];
      dir_ids: string[];
      ddr_ids: string[];
      need_id: string | null;
      source_kind: "historical_asr" | "open_need";
      source_turn_id: string | null;
    }
  | { ok: false; reason: string } {
  if (input.draft.extracted_items.length === 0) {
    return { ok: false, reason: "supplement_missing_explicit_target" };
  }
  const allowed = new Map<string, FinalReviewEditReference>();
  for (const ref of input.references) {
    if (ref.kind === "correction_target") continue;
    if (!allowed.has(ref.role_code)) allowed.set(ref.role_code, ref);
  }
  const role_codes: string[] = [];
  const dir_ids: string[] = [];
  const ddr_ids: string[] = [];
  let need_id: string | null = null;
  let source_kind: "historical_asr" | "open_need" = "historical_asr";
  let source_turn_id: string | null = null;
  for (const item of input.draft.extracted_items) {
    const code = item.role_code_hint ?? null;
    if (!code) return { ok: false, reason: "supplement_role_unbound" };
    const ref = allowed.get(code);
    if (!ref) return { ok: false, reason: `supplement_role_unauthorized:${code}` };
    if (ref.kind === "open_need") {
      const need = reportInformationNeedById(ref.need_id ?? "");
      if (!need) return { ok: false, reason: "supplement_need_not_in_ssot" };
      const eligible = evaluatePrimaryNeedStructuralEligibility({
        need_id: need.need_id,
        blueprint: input.session.decision_blueprint,
        dc: input.session.decision_context,
      });
      if (!eligible.eligible) {
        return { ok: false, reason: `supplement_need_ineligible:${eligible.reason}` };
      }
      source_kind = "open_need";
      need_id = need.need_id;
    } else {
      source_turn_id = ref.source_turn_id ?? source_turn_id;
    }
    if (!role_codes.includes(code)) role_codes.push(code);
    if (!dir_ids.includes(ref.dir_id)) dir_ids.push(ref.dir_id);
    for (const ddr of resolveDdrIdsForDir(
      ref.dir_id,
      input.session.decision_blueprint ?? null,
    )) {
      if (!ddr_ids.includes(ddr)) ddr_ids.push(ddr);
    }
  }
  if (role_codes.length === 0) return { ok: false, reason: "supplement_missing_explicit_target" };
  return { ok: true, role_codes, dir_ids, ddr_ids, need_id, source_kind, source_turn_id };
}

function projectReview(input: {
  session: POJUSessionState;
  revision: number;
  operation_id: number;
  instance_id: string;
}): FinalReviewProjection {
  const dc = input.session.decision_context!;
  const blueprint = input.session.decision_blueprint!;
  const u = input.session.decision_understanding!;
  const evidence_refs = projectEvidence(dc);
  const review_id = `fr_${input.session.session_id}_${input.instance_id}_${input.revision}_${dc.version}`;
  return {
    session_id: input.session.session_id,
    context_id: dc.context_id,
    context_version: dc.version,
    blueprint_id: blueprint.blueprint_id,
    blueprint_version: blueprint.blueprint_version,
    understanding_id: u.understanding_id,
    review_revision: input.revision,
    review_id,
    operation_id: input.operation_id,
    decision_question: decisionQuestionText(dc),
    desired_outcome: desiredOutcomeText(dc),
    key_details: projectKeyDetails(evidence_refs),
    information_boundaries: informationBoundaries(dc, evidence_refs),
    evidence_refs,
    confirmable: true,
  };
}

export function createLightInterviewFinalReviewController(input: {
  session_id: string;
  persist: FinalReviewPersist;
  nowIso?: () => string;
}) {
  const nowIso = input.nowIso ?? (() => "2026-12-11T10:00:00.000Z");
  finalReviewControllerSeq += 1;
  const instanceId = `c${finalReviewControllerSeq}`;
  const state: ControllerState = {
    session_id: input.session_id,
    review: null,
    snapshot: null,
    review_revision: 0,
    operation_id: 0,
    confirm_consumed: false,
    destroyed: false,
    update_open: false,
    last_success: true,
    baseline: null,
  };
  let persistChain: Promise<void> = Promise.resolve();

  const nowMs = () => {
    const parsed = Date.parse(nowIso());
    return Number.isFinite(parsed) ? parsed : Date.parse("2026-12-11T10:00:00.000Z");
  };

  const currentSession = (session: POJUSessionState): POJUSessionState => {
    if (session.decision_understanding) return session;
    return refreshDecisionUnderstanding(session, { now: nowIso() });
  };

  const buildFinalReview = (sessionInput: POJUSessionState): FinalReviewBuildResult => {
    if (state.destroyed) return fail("controller_destroyed", sessionInput);
    if (sessionInput.session_id !== state.session_id) {
      return fail("session_mismatch", sessionInput);
    }
    const session = currentSession(sessionInput);
    const blocked = reviewEligible(session, state.last_success && !state.update_open, nowMs());
    if (blocked) {
      state.review = null;
      state.snapshot = null;
      state.confirm_consumed = false;
      return fail(blocked, session);
    }
    state.review_revision += 1;
    const review = projectReview({
      session,
      revision: state.review_revision,
      operation_id: state.operation_id,
      instance_id: instanceId,
    });
    state.review = cloneJson(review);
    state.snapshot = authoritySnapshot(session);
    state.confirm_consumed = false;
    return { ok: true, review: cloneJson(review), session };
  };

  const beginFinalReviewUpdate = (sessionInput: POJUSessionState): {
    ok: true;
    operation_id: number;
    session: POJUSessionState;
  } | FinalReviewFailure => {
    if (state.destroyed) return fail("controller_destroyed", sessionInput);
    if (sessionInput.session_id !== state.session_id) {
      return fail("session_mismatch", sessionInput);
    }
    const session = currentSession(sessionInput);
    state.operation_id += 1;
    state.update_open = true;
    state.confirm_consumed = false;
    state.review = state.review
      ? { ...cloneJson(state.review), confirmable: false }
      : null;
    state.baseline = {
      operation_id: state.operation_id,
      review_id: state.review?.review_id ?? null,
      snapshot: authoritySnapshot(session),
      session: cloneJson(session),
    };
    return { ok: true, operation_id: state.operation_id, session };
  };

  const completeFinalReviewUpdate = async (args: {
    session: POJUSessionState;
    statement: string;
    source_turn_id: string;
    locale: string;
    interpret: FinalReviewInterpret;
    operation_id?: number;
  }): Promise<
    | {
        ok: true;
        status: "review_ready" | "collecting" | "needs_clarification" | "special_flow";
        session: POJUSessionState;
        review: FinalReviewProjection | null;
        reason?: string;
      }
    | FinalReviewFailure
  > => {
    if (state.destroyed) return fail("controller_destroyed", args.session);
    const operationId = args.operation_id ?? state.operation_id;
    if (!state.baseline || state.baseline.operation_id !== operationId) {
      return fail("stale_update_operation", args.session);
    }
    if (operationId !== state.operation_id) {
      return fail("late_update_rejected", args.session);
    }
    let session = currentSession(args.session);
    const statement = args.statement.trim();
    if (!statement) return fail("empty_statement", args.session);
    if (session.session_id !== state.session_id) {
      return fail("session_mismatch", args.session);
    }
    if (authoritySnapshot(session) !== state.baseline.snapshot) {
      return fail("stale_authority_snapshot", args.session);
    }
    if (
      (session.decision_context?.reality_facts ?? []).some(
        (row) => row.source_turn_id === args.source_turn_id,
      ) ||
      (session.decision_context?.constraints ?? []).some(
        (row) => row.source_turn_id === args.source_turn_id,
      )
    ) {
      state.last_success = false;
      state.review = null;
      return fail("replay_rejected", args.session);
    }

    const latest = latestValidLightSpecialUserMessage(session);
    if (!latest || latest.id !== args.source_turn_id || latest.text !== statement) {
      return fail("current_message_unbound", args.session);
    }

    const flow = selectLightSpecialFlow({
      session,
      init_only: false,
      source_turn_id: args.source_turn_id,
    });
    if (flow !== "ordinary") {
      state.update_open = false;
      state.last_success = false;
      state.review = null;
      return {
        ok: true,
        status: "special_flow",
        session,
        review: null,
        reason: flow,
      };
    }

    const understanding = session.decision_understanding;
    if (!understanding) return fail("understanding_missing", args.session);
    const built = buildLightSpecialInterviewRequest({
      session,
      understanding,
      locale: args.locale,
      init_only: false,
      current_message: { id: args.source_turn_id, text: statement },
    });
    if (!built.ok) {
      state.last_success = false;
      state.review = null;
      return fail(`b2_${built.status}:${built.reason}`, args.session);
    }
    const reviewForRefs =
      state.review ??
      projectReview({
        session: state.baseline.session,
        revision: Math.max(state.review_revision, 1),
        operation_id: operationId,
        instance_id: instanceId,
      });
    const references = buildFinalReviewEditReferences({
      session: state.baseline.session,
      review: reviewForRefs,
    });
    const lightOutput = args.interpret({
      request: built.request,
      session,
      statement,
      source_turn_id: args.source_turn_id,
      locale: args.locale,
      references,
    });
    const parsed = parseLightSpecialInterviewOutput(
      lightOutput,
      built.request,
      session,
      built.binding,
      understanding,
    );
    if (!parsed.ok) {
      state.last_success = false;
      state.review = null;
      return fail(`b2_parse_${parsed.status}:${parsed.reason}`, args.session);
    }

    const classification = parsed.output.answer?.classification ?? "invalid_input";
    if (classification === "goal_change" || classification === "insight_mismatch") {
      state.update_open = false;
      state.last_success = false;
      state.review = null;
      return {
        ok: true,
        status: "special_flow",
        session,
        review: null,
        reason: classification,
      };
    }
    if (classification === "off_topic" || classification === "invalid_input") {
      state.last_success = false;
      state.review = null;
      return fail(`update_${classification}`, args.session);
    }

    const draft = draftFromSpecialOutput(parsed.output);
    if (!draft) {
      state.last_success = false;
      state.review = null;
      return fail("missing_answer_draft", args.session);
    }

    if (statement.length > FACT_STATEMENT_MAX_CHARS) {
      state.last_success = false;
      state.review = null;
      return {
        ok: true,
        status: "needs_clarification",
        session: args.session,
        review: null,
        reason: "source_statement_exceeds_fact_limit",
      };
    }

    let binding: FinalReviewUpdateBinding;
    if (classification === "correction") {
      const checked = validateCorrectionForReview({
        session,
        review: reviewForRefs,
        statement,
        source_turn_id: args.source_turn_id,
        parsed: parsed.output,
      });
      if (!checked.ok) {
        state.last_success = false;
        state.review = null;
        return fail(checked.reason, args.session);
      }
      const match = ROLE_CODE_RE.exec(checked.role_code)!;
      const ddrs = resolveDdrIdsForDir(
        match[1]!,
        session.decision_blueprint ?? null,
      );
      binding = {
        review_id: reviewForRefs.review_id,
        review_revision: reviewForRefs.review_revision,
        context_id: session.decision_context!.context_id,
        context_version: session.decision_context!.version,
        blueprint_version: session.decision_blueprint!.blueprint_version,
        operation: "correction",
        target_fact_id: checked.target_fact_id,
        target_need_id: null,
        authorization_source: {
          kind: "correction_target",
          source_turn_id:
            session.decision_context?.reality_facts.find(
              (row) => row.fact_id === checked.target_fact_id,
            )?.source_turn_id ?? null,
          role_codes: [checked.role_code],
          dir_ids: [match[1]!],
          ddr_ids: ddrs,
        },
      };
    } else {
      if (
        (classification === "unknown" || classification === "declined") &&
        draft.extracted_items.length === 0
      ) {
        state.last_success = false;
        state.review = null;
        return fail("boundary_requires_explicit_target", args.session);
      }
      const authorized = authorizeSupplementTargets({
        session: state.baseline.session,
        review: reviewForRefs,
        references,
        draft,
      });
      if (!authorized.ok) {
        state.last_success = false;
        state.review = null;
        return {
          ok: true,
          status: "needs_clarification",
          session: args.session,
          review: null,
          reason: authorized.reason,
        };
      }
      binding = {
        review_id: reviewForRefs.review_id,
        review_revision: reviewForRefs.review_revision,
        context_id: session.decision_context!.context_id,
        context_version: session.decision_context!.version,
        blueprint_version: session.decision_blueprint!.blueprint_version,
        operation: "supplement",
        target_fact_id: null,
        target_need_id: authorized.need_id,
        authorization_source: {
          kind: authorized.source_kind,
          source_turn_id: authorized.source_turn_id,
          need_id: authorized.need_id,
          role_codes: authorized.role_codes,
          dir_ids: authorized.dir_ids,
          ddr_ids: authorized.ddr_ids,
        },
      };
    }

    const record: AnswerSourceRecord = {
      source_turn_id: args.source_turn_id,
      raw_user_statement: statement,
      sent_question_id: "",
      sent_question_text: "",
      authorized_need_ids: binding.target_need_id ? [binding.target_need_id] : [],
      authorized_dir_ids: [...binding.authorization_source.dir_ids],
      authorized_ddr_ids: [...binding.authorization_source.ddr_ids],
      authorized_role_codes: [...binding.authorization_source.role_codes],
      turn_kind: "final_review_update",
      final_review_update: binding,
      received_at: nowIso(),
    };
    session = appendDedicatedAsr(session, record);
    const event = answerEventFromFinalReviewDraft({
      session,
      statement,
      source_turn_id: args.source_turn_id,
      draft,
      source_record: record,
      model_call: { provider: null, model: "offline-synthetic-stub" },
    });
    session = recordAnswerInterpretation(session, args.source_turn_id, event, nowIso());

    if (classification === "correction") {
      const links = event.proposed_writes
        .filter((row) => row.kind === "reality_fact")
        .flatMap((row) => row.corrects_fact_ids ?? []);
      if (
        links.length !== 1 ||
        links[0] !== binding.target_fact_id
      ) {
        state.last_success = false;
        state.review = null;
        return fail("correction_link_mismatch", args.session);
      }
    }

    const unresolved = continuableUnresolvedItems(event.unresolved_items);
    if (
      event.classification === "invalid_input" ||
      (event.proposed_writes.length === 0 && unresolved.length === 0)
    ) {
      state.last_success = false;
      state.review = null;
      const reason =
        event.notes.find((note) => note.startsWith("missing_")) ??
        event.notes[0] ??
        "no_authorized_write";
      return fail(reason, args.session);
    }

    if (unresolved.length > 0 && event.proposed_writes.length === 0) {
      const pending = pendingFromAnswerEvent({
        session,
        event,
        statement,
        now: nowIso(),
      });
      if (pending) {
        session = withPendingAnswerResolution(session, {
          ...pending,
          authorized_role_codes:
            pending.authorized_role_codes.length > 0
              ? pending.authorized_role_codes
              : [...record.authorized_role_codes],
          authorized_dir_ids:
            pending.authorized_dir_ids.length > 0
              ? pending.authorized_dir_ids
              : [...record.authorized_dir_ids],
        });
      }
      state.update_open = false;
      state.last_success = false;
      state.review = null;
      return {
        ok: true,
        status: "needs_clarification",
        session: args.session,
        review: null,
        reason: "unresolved_supplement",
      };
    }

    const applied = await applyAnswerEventToSessionDc(session, event, {
      now: nowIso(),
    });
    if (!applied.applied) {
      state.last_success = false;
      state.review = null;
      return fail(applied.skipped_reason ?? "write_not_applied", args.session);
    }

    let working = applied.session;
    if (
      isMaterialDcWrite({
        fact_ids_written: applied.fact_ids_written,
        constraint_ids_written: applied.constraint_ids_written,
        session: working,
        answer: { classification: event.classification },
      }) &&
      working.decision_understanding
    ) {
      working = {
        ...working,
        decision_understanding: {
          ...working.decision_understanding,
          budget: bumpCoreAfterMaterialWrite(working.decision_understanding.budget, {
            source_turn_id: args.source_turn_id,
            answer_event_id: event.event_id,
          }),
        },
      };
    }

    const key = `dc_final_review:${working.session_id}:${args.source_turn_id}`;
    const persistResult = await new Promise<{
      session: POJUSessionState;
      committed: boolean;
      error?: string;
    }>((resolve, reject) => {
      persistChain = persistChain.then(async () => {
        if (operationId !== state.operation_id) {
          resolve({
            session: args.session,
            committed: false,
            error: "late_update_rejected",
          });
          return;
        }
        const currentVersion = state.baseline?.session.decision_context?.version;
        const inboundVersion = args.session.decision_context?.version;
        if (currentVersion !== inboundVersion && state.baseline) {
          resolve({
            session: args.session,
            committed: false,
            error: "stale_persist_version",
          });
          return;
        }
        resolve(await input.persist(state.baseline?.session ?? args.session, working, key));
      }, reject);
    });
    if (!persistResult.committed) {
      state.update_open = false;
      state.last_success = false;
      state.review = null;
      return fail(persistResult.error ?? "persist_failed", args.session);
    }

    session = refreshDecisionUnderstanding(persistResult.session, { now: nowIso() });
    state.update_open = false;
    state.baseline = null;
    const eligible = reviewEligible(session, true, nowMs());
    if (eligible) {
      state.last_success = sessionReadyForFinalConfirm(session);
      state.review = null;
      state.snapshot = null;
      return {
        ok: true,
        status: eligible.startsWith("pending") || eligible.startsWith("protection")
          ? "special_flow"
          : "collecting",
        session,
        review: null,
        reason: eligible,
      };
    }
    state.last_success = true;
    const rebuilt = buildFinalReview(session);
    if (!rebuilt.ok) {
      return {
        ok: true,
        status: "collecting",
        session,
        review: null,
        reason: rebuilt.reason,
      };
    }
    return {
      ok: true,
      status: "review_ready",
      session: rebuilt.session,
      review: rebuilt.review,
    };
  };

  const confirmCurrentFinalReview = async (args: {
    event: unknown;
    loadSession: () => POJUSessionState | Promise<POJUSessionState>;
  }): Promise<
    | { ok: true; handoff: FinalReviewHandoff; session: POJUSessionState }
    | FinalReviewFailure
  > => {
    const loaded = await args.loadSession();
    if (state.destroyed) return fail("controller_destroyed", loaded);
    if (state.update_open) return fail("update_in_progress", loaded);
    if (state.confirm_consumed) return fail("confirm_already_consumed", loaded);
    if (!state.review || !state.snapshot) return fail("no_current_review", loaded);
    const event = args.event;
    if (!event || typeof event !== "object" || Array.isArray(event)) {
      return fail("confirm_event_invalid", loaded);
    }
    const typed = event as Record<string, unknown>;
    if (typed.type !== "confirm_and_generate_report") {
      return fail("confirm_event_type_invalid", loaded);
    }
    if (
      typed.session_id !== state.session_id ||
      typed.review_id !== state.review.review_id ||
      typed.review_revision !== state.review.review_revision
    ) {
      return fail("confirm_event_binding_mismatch", loaded);
    }
    const session = currentSession(loaded);
    if (session.session_id !== state.session_id) {
      return fail("session_mismatch", session);
    }
    const blocked = reviewEligible(session, state.last_success, nowMs());
    if (blocked) return fail(blocked, session);
    const snapshot = authoritySnapshot(session);
    if (snapshot !== state.snapshot) return fail("authority_snapshot_mismatch", session);
    if (
      session.decision_context?.context_id !== state.review.context_id ||
      session.decision_context.version !== state.review.context_version ||
      session.decision_blueprint?.blueprint_version !== state.review.blueprint_version ||
      session.decision_understanding?.understanding_id !== state.review.understanding_id
    ) {
      return fail("review_identity_mismatch", session);
    }
    state.confirm_consumed = true;
    state.review = { ...cloneJson(state.review), confirmable: false };
    return {
      ok: true,
      handoff: {
        outcome: "confirmed_for_handoff",
        session_id: session.session_id,
        review_id: state.review.review_id,
        review_revision: state.review.review_revision,
        context_id: state.review.context_id,
        context_version: state.review.context_version,
        blueprint_version: state.review.blueprint_version,
        understanding_id: state.review.understanding_id,
      },
      session,
    };
  };

  return {
    buildFinalReview,
    beginFinalReviewUpdate,
    completeFinalReviewUpdate,
    confirmCurrentFinalReview,
    currentReview: () => (state.review ? cloneJson(state.review) : null),
    destroy: () => {
      state.destroyed = true;
      state.review = null;
      state.snapshot = null;
      state.confirm_consumed = false;
      state.baseline = null;
    },
    ordinaryAnswerEventFromModelDraft: answerEventFromModelDraft,
  };
}

export function isFinalReviewConfirmEvent(
  value: unknown,
): value is FinalReviewConfirmEvent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return (
    row.type === "confirm_and_generate_report" &&
    typeof row.session_id === "string" &&
    typeof row.review_id === "string" &&
    typeof row.review_revision === "number"
  );
}
