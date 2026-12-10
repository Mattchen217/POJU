/**
 * H4-R2 — Confirmed Topic Reassessment & Controlled Blueprint Rebuild.
 *
 * Separate product event from goal_change. User must explicitly accept an
 * effective H4-R1 Topic Reassessment Proposal before formal Topic Scope changes.
 * Pending proposals never mutate Blueprint / DIR / Readiness.
 */

import { reaggregateDirsOnSession } from "@/lib/poju/decision-context/na-validation-from-session";
import type { DIR } from "@/lib/poju/decision-context/types";
import type { POJUSessionState } from "@/lib/poju/types";
import { ensureDecisionBlueprint } from "./blueprint";
import {
  isDerivedJudgmentCurrent,
  type StoredInvestigationPath,
} from "./report-need-primary-contract";
import {
  evaluateTopicReassessmentProposal,
  formalBlueprintTopicPackCodes,
  validateTopicHypothesis,
  type StakeholderRelevance,
  type TopicHypothesisConfidence,
  type TopicReassessmentProposal,
  type ValidatedTopicHypothesis,
} from "./topic-hypothesis";
import type {
  BlueprintChangeRecord,
  IntakeControlItem,
  PendingIntakeControl,
  UnderstandingState,
} from "./types";
import {
  appliedProposalProvenance,
  buildIntakeControlPlan,
  hasAttributableTopicProposalProvenance,
  isActivePendingIntakeControl,
  isSyntheticPrimarySourceTurnId,
  mintRevisedProposalItemId,
  originalDecisionTargetOf,
  updateControlItemStatus,
  withControlSourceTurn,
} from "./pending-intake-control";
import { REPORT_INFORMATION_NEEDS_VERSION as RIN_VERSION } from "./report-information-needs.v1";

type PersistFn = (
  previous: POJUSessionState,
  nextDcSession: POJUSessionState,
  idempotency_key: string,
) => Promise<{ session: POJUSessionState; committed: boolean; error?: string }>;

export type TopicReassessmentApplyResult =
  | {
      ok: true;
      session: POJUSessionState;
      change: BlueprintChangeRecord;
      replayed: boolean;
    }
  | { ok: false; reason: string };

export function topicReassessmentPersistKey(
  sessionId: string,
  itemId: string,
): string {
  return `dc_topic_reassessment:${sessionId}:${itemId}`;
}

/** Binding snapshot stored on the intake-control item at queue time. */
export type TopicReassessmentBinding = {
  context_id: string;
  context_version: number;
  blueprint_version: number;
  report_information_needs_version: string;
  validated_topic_codes: string[];
  topic_proposal_dir_ids: string[];
  proposal_reason: string;
};

export function getEffectiveTopicReassessmentFromPath(
  path: StoredInvestigationPath | null | undefined,
  session: POJUSessionState,
): {
  proposal: TopicReassessmentProposal;
  hypothesis: ValidatedTopicHypothesis;
  path: StoredInvestigationPath;
} | null {
  if (!path?.topic_reassessment_proposal?.is_effective_proposal) return null;
  if (!path.topic_hypothesis || path.topic_hypothesis.status !== "valid") {
    return null;
  }
  const u = session.decision_understanding;
  const bp = session.decision_blueprint;
  if (!u || !bp) return null;
  if (
    !isDerivedJudgmentCurrent({
      stored: path,
      context_id: u.context_id,
      context_version: u.context_version,
      blueprint_version: u.blueprint_version,
    })
  ) {
    return null;
  }
  // Re-evaluate against live Blueprint (fail-closed if packs unavailable).
  const live = evaluateTopicReassessmentProposal({
    topic_reassessment_required: path.topic_reassessment_required === true,
    hypothesis: path.topic_hypothesis,
    blueprint: bp,
  });
  if (!live.is_effective_proposal) return null;
  return {
    proposal: live,
    hypothesis: path.topic_hypothesis,
    path,
  };
}

function validateTopicControlItem(
  control: PendingIntakeControl,
  item: IntakeControlItem,
): string | null {
  if (item.kind !== "topic_reassessment") return "item_not_topic_reassessment";
  if (item.status !== "pending" && item.status !== "uncertain") {
    return "item_not_pending";
  }
  if (!control.items.some((row) => row.item_id === item.item_id)) {
    return "item_not_in_control";
  }
  if (control.resolving_item_id && control.resolving_item_id !== item.item_id) {
    return "item_not_current_pending";
  }
  const bind = item.topic_reassessment_binding;
  if (!bind) return "topic_binding_missing";
  if (!bind.validated_topic_codes?.length) return "topic_codes_missing";
  return null;
}

function bindingMatchesSession(
  bind: TopicReassessmentBinding,
  session: POJUSessionState,
): string | null {
  const u = session.decision_understanding;
  const bp = session.decision_blueprint;
  const dc = session.decision_context;
  if (!u || !bp || !dc) return "session_missing_authority";
  // Reality authority: live Decision Context, not Understanding cache alone.
  if (bind.context_id !== dc.context_id || bind.context_id !== u.context_id) {
    return "context_id_mismatch";
  }
  if (bp.context_id !== dc.context_id || bp.context_id !== u.context_id) {
    return "blueprint_context_id_mismatch";
  }
  const dcVersion = dc.version ?? 1;
  if (bind.context_version !== dcVersion) {
    return "context_version_mismatch";
  }
  if (bind.context_version !== u.context_version) {
    return "context_version_mismatch";
  }
  if (bind.blueprint_version !== bp.blueprint_version) {
    return "blueprint_version_mismatch";
  }
  if (bind.blueprint_version !== u.blueprint_version) {
    return "blueprint_version_mismatch";
  }
  if (bind.report_information_needs_version !== RIN_VERSION) {
    return "report_information_needs_version_mismatch";
  }
  return null;
}

/**
 * Promote an effective Path proposal into pending intake-control (no Blueprint mutate).
 * No-op when another control is already active or proposal is absent/stale.
 */
export function queueTopicReassessmentControl(input: {
  session: POJUSessionState;
  now: string;
  source_turn_id: string;
  /** Raw user statement for this source turn — never a model evidence summary. */
  source_statement?: string;
}): POJUSessionState {
  if (isActivePendingIntakeControl(input.session.pending_intake_control)) {
    return input.session;
  }
  // H5-R1-FU4: fail closed — no confirmable Topic control without real user provenance.
  const sourceTurnId = String(input.source_turn_id ?? "").trim();
  const rawStatement = (input.source_statement ?? "").trim().slice(0, 2000);
  if (
    !sourceTurnId ||
    !rawStatement ||
    isSyntheticPrimarySourceTurnId(sourceTurnId)
  ) {
    return input.session;
  }
  const hit = getEffectiveTopicReassessmentFromPath(
    input.session.decision_understanding?.investigation_path,
    input.session,
  );
  if (!hit) return input.session;
  const u = input.session.decision_understanding!;
  const last = u.last_sent_question;
  const itemId = `topic_reassess_${sourceTurnId}_${hit.path.assessed_at}`.replace(
    /[^A-Za-z0-9_#:-]/g,
    "_",
  ).slice(0, 100);
  const item: IntakeControlItem = {
    item_id: itemId,
    kind: "topic_reassessment",
    source_turn_id: sourceTurnId,
    text: `建议调整正式调查主题：${hit.proposal.validated_topic_codes.join("、")}`,
    sent_question_id: last?.plan_id ?? "",
    authorized_role_codes: last?.fact_role_codes ? [...last.fact_role_codes] : [],
    authorized_dir_ids: last?.dir_ids ? [...last.dir_ids] : [...(input.session.decision_blueprint?.dir_ids ?? [])].slice(0, 4),
    status: "pending",
    // H5-R1-FU3/FU4: raw user provenance only; model evidence stays analytical.
    source_statement: rawStatement,
    proposal_origin_item_id: itemId,
    proposal_revision: 1,
    topic_reassessment_binding: {
      context_id: u.context_id,
      context_version: u.context_version,
      blueprint_version: u.blueprint_version,
      report_information_needs_version: RIN_VERSION,
      validated_topic_codes: [...hit.proposal.validated_topic_codes],
      topic_proposal_dir_ids: [...hit.proposal.topic_proposal_dir_ids],
      proposal_reason: hit.proposal.reason,
    },
  };
  const control: PendingIntakeControl = {
    status: "pending",
    source_turn_id: sourceTurnId,
    original_statement: item.text,
    original_classification: "supplement",
    items: [item],
    clarification_plan: null,
    clarification_plan_id: null,
    resolving_item_id: item.item_id,
    entered_controlled_blueprint_update: false,
    original_decision_target: originalDecisionTargetOf(input.session),
    last_resolved_turn_id: null,
  };
  const plan = buildIntakeControlPlan({
    session: input.session,
    control,
    now: input.now,
    item,
  });
  const withPlan: PendingIntakeControl = plan
    ? {
        ...control,
        clarification_plan: plan,
        clarification_plan_id: plan.plan_id,
      }
    : control;
  return {
    ...input.session,
    pending_intake_control: withPlan,
  };
}

/**
 * H5-R1-FU1: revise an in-flight topic proposal from Primary hypothesis.
 * Updates the pending item binding and restarts confirmation — never Applies Blueprint.
 */
export function reviseTopicReassessmentPending(input: {
  session: POJUSessionState;
  control: PendingIntakeControl;
  item: IntakeControlItem;
  primary_topic_code: string | null;
  secondary_topic_codes: string[];
  confidence: TopicHypothesisConfidence | string;
  evidence_summary: string;
  revise_turn_id: string;
  /** Raw user statement for this revise turn — never model evidence_summary. */
  revise_statement: string;
}):
  | { ok: true; control: PendingIntakeControl; item: IntakeControlItem }
  | { ok: false; reason: string } {
  const invalid = validateTopicControlItem(input.control, input.item);
  if (invalid) return { ok: false, reason: invalid };
  const reviseStatement = String(input.revise_statement ?? "").trim();
  if (!reviseStatement || isSyntheticPrimarySourceTurnId(input.revise_turn_id)) {
    return { ok: false, reason: "revise_statement_missing" };
  }
  const u = input.session.decision_understanding;
  const bp = input.session.decision_blueprint;
  if (!u || !bp) return { ok: false, reason: "session_missing_authority" };

  const confidence: TopicHypothesisConfidence =
    input.confidence === "high" ||
    input.confidence === "medium" ||
    input.confidence === "low"
      ? input.confidence
      : "low";
  const hyp = validateTopicHypothesis({
    primary_topic_code: input.primary_topic_code,
    secondary_topic_codes: input.secondary_topic_codes,
    confidence,
    evidence_summary: input.evidence_summary || "revised topic proposal",
  });
  if (hyp.status !== "valid") {
    return { ok: false, reason: `hypothesis_${hyp.status}` };
  }
  const proposal = evaluateTopicReassessmentProposal({
    topic_reassessment_required: true,
    hypothesis: hyp,
    blueprint: bp,
  });
  if (!proposal.is_effective_proposal) {
    return { ok: false, reason: proposal.reason || "proposal_not_effective" };
  }

  const nextRevision = (input.item.proposal_revision ?? 1) + 1;
  const origin = input.item.proposal_origin_item_id ?? input.item.item_id;
  const revisedId = mintRevisedProposalItemId({
    proposal_origin_item_id: origin,
    proposal_revision: nextRevision,
  });
  const updatedItem: IntakeControlItem = {
    ...input.item,
    item_id: revisedId,
    proposal_origin_item_id: origin,
    proposal_revision: nextRevision,
    last_revise_turn_id: input.revise_turn_id,
    last_revise_statement: reviseStatement.slice(0, 2000),
    // Keep original proposal turn + raw statement; model evidence is analytical only.
    source_turn_id: input.item.source_turn_id,
    source_statement: input.item.source_statement,
    text: `建议调整正式调查主题：${proposal.validated_topic_codes.join("、")}`,
    status: "pending",
    attempts: 0,
    topic_reassessment_binding: {
      context_id: u.context_id,
      context_version: u.context_version,
      blueprint_version: u.blueprint_version,
      report_information_needs_version: RIN_VERSION,
      validated_topic_codes: [...proposal.validated_topic_codes],
      topic_proposal_dir_ids: [...proposal.topic_proposal_dir_ids],
      // Analytical: Catalog reason + model evidence (not raw user provenance).
      proposal_reason: [
        proposal.reason,
        hyp.evidence_summary ? `evidence:${hyp.evidence_summary}` : "",
      ]
        .filter(Boolean)
        .join(" | ")
        .slice(0, 2000),
    },
  };
  const items = input.control.items.map((row) =>
    row.item_id === input.item.item_id ? updatedItem : row,
  );
  const control = withControlSourceTurn(
    {
      ...input.control,
      items,
      clarification_plan: null,
      clarification_plan_id: null,
      resolving_item_id: updatedItem.item_id,
      status: "pending",
    },
    input.revise_turn_id,
  );
  return { ok: true, control, item: updatedItem };
}

/**
 * Decline: mark control declined; clear effective proposal noise; Blueprint untouched.
 */
export function rejectTopicReassessment(input: {
  session: POJUSessionState;
  control: PendingIntakeControl;
  item: IntakeControlItem;
  reject_turn_id: string;
}):
  | { ok: true; session: POJUSessionState }
  | { ok: false; reason: string } {
  const invalid = validateTopicControlItem(input.control, input.item);
  if (invalid) return { ok: false, reason: invalid };
  const declined = updateControlItemStatus(
    input.control,
    input.item.item_id,
    "declined",
    {
      entered_controlled_blueprint_update: false,
      last_resolved_turn_id: input.reject_turn_id,
    },
  );
  let understanding = input.session.decision_understanding ?? null;
  if (understanding?.investigation_path) {
    understanding = {
      ...understanding,
      investigation_path: {
        ...understanding.investigation_path,
        topic_reassessment_required: false,
        topic_reassessment_proposal: understanding.investigation_path
          .topic_reassessment_proposal
          ? {
              ...understanding.investigation_path.topic_reassessment_proposal,
              is_effective_proposal: false,
              reason: "topic_reassessment_declined",
            }
          : null,
      },
    };
  }
  const ctlPlanId =
    input.control.clarification_plan_id ??
    input.control.clarification_plan?.plan_id ??
    null;
  let adaptive = input.session.adaptive_ask_plan;
  if (
    adaptive &&
    (ctlPlanId === adaptive.plan_id ||
      String(adaptive.ask_now_reason ?? "").includes("pending_intake_control"))
  ) {
    adaptive = null;
  }
  if (understanding) {
    const nqp = understanding.next_question_plan;
    const last = understanding.last_sent_question;
    understanding = {
      ...understanding,
      next_question_plan:
        nqp &&
        (ctlPlanId === nqp.plan_id ||
          String(nqp.ask_now_reason ?? "").includes("pending_intake_control"))
          ? null
          : nqp,
      // Only drop last_sent when it was the topic-confirm surface itself.
      last_sent_question:
        last && ctlPlanId && last.plan_id === ctlPlanId ? null : last,
    };
  }
  return {
    ok: true,
    session: {
      ...input.session,
      pending_intake_control: declined,
      decision_understanding: understanding,
      adaptive_ask_plan: adaptive,
    },
  };
}

/**
 * Accept confirmed Topic Reassessment — rebuild formal Topic Scope via Catalog.
 * Clears last_sent_question + ask plans (H4-A0 B2). Does not call goal_change.
 */
export async function applyConfirmedTopicReassessment(input: {
  original: POJUSessionState;
  session: POJUSessionState;
  control: PendingIntakeControl;
  item: IntakeControlItem;
  confirm_turn_id: string;
  confirmation_statement: string;
  now: string;
  persist: PersistFn;
  /**
   * H5-R3: from the confirming Primary turn. Only material adds
   * DIR-STAKEHOLDERS. Does not start another Primary call.
   */
  stakeholder_relevance?: StakeholderRelevance;
}): Promise<TopicReassessmentApplyResult> {
  const session = input.session;
  const priorChange = (session.blueprint_change_log ?? []).find(
    (row) =>
      row.control_item_id === input.item.item_id &&
      row.kind === "topic_reassessment",
  );
  if (priorChange) {
    return { ok: true, session, change: priorChange, replayed: true };
  }

  const invalid = validateTopicControlItem(input.control, input.item);
  if (invalid) return { ok: false, reason: invalid };
  // H5-R1-FU4: refuse Apply when raw user provenance is missing (incl. legacy
  // empty source_statement). A successful revise with last_revise_* can recover.
  if (!hasAttributableTopicProposalProvenance(input.item)) {
    return { ok: false, reason: "topic_proposal_provenance_missing" };
  }
  const appliedProposal = appliedProposalProvenance(input.item);
  if (
    !appliedProposal.proposal_source_turn_id.trim() ||
    !appliedProposal.proposal_statement.trim() ||
    isSyntheticPrimarySourceTurnId(appliedProposal.proposal_source_turn_id)
  ) {
    return { ok: false, reason: "topic_proposal_provenance_missing" };
  }
  const bind = input.item.topic_reassessment_binding!;
  const bindErr = bindingMatchesSession(bind, session);
  if (bindErr) return { ok: false, reason: bindErr };

  const dc0 = session.decision_context;
  const oldBlueprint = session.decision_blueprint;
  if (!dc0 || dc0.status !== "draft") return { ok: false, reason: "no_draft_dc" };
  if (!oldBlueprint) return { ok: false, reason: "no_blueprint" };

  const formalBefore = formalBlueprintTopicPackCodes(oldBlueprint);
  if (!formalBefore.ok) {
    return { ok: false, reason: formalBefore.reason };
  }

  // Re-validate confirmed codes still form an effective change vs live Blueprint.
  const codes = [...bind.validated_topic_codes];
  const sameSet =
    codes.length === formalBefore.codes.length &&
    codes.every((c) => formalBefore.codes.includes(c));
  if (sameSet) {
    return { ok: false, reason: "topic_set_unchanged" };
  }

  let rebuilt: ReturnType<typeof ensureDecisionBlueprint>;
  try {
    rebuilt = ensureDecisionBlueprint(session, {
      now: input.now,
      recompute_scope: true,
      confirmed_topic_codes: codes,
      stakeholder_relevance: input.stakeholder_relevance ?? "uncertain",
    });
  } catch (e) {
    return {
      ok: false,
      reason: `blueprint_rebuild_failed:${e instanceof Error ? e.message : String(e)}`,
    };
  }

  if (rebuilt.meta.scope_source !== "catalog") {
    return { ok: false, reason: "blueprint_scope_not_catalog" };
  }

  // ensureDecisionBlueprint already bumped version once; pin relative to old.
  const newBlueprint = {
    ...rebuilt.blueprint,
    blueprint_version: oldBlueprint.blueprint_version + 1,
  };
  const dcSeeded = rebuilt.session.decision_context!;
  const newScope = new Set(newBlueprint.dir_ids);

  const deprecated_dir_ids: string[] = [];
  const reactivated_dir_ids: string[] = [];
  const added_dir_ids = dcSeeded.dirs
    .filter((d) => !dc0.dirs.some((old) => old.dir_id === d.dir_id))
    .map((d) => d.dir_id);

  let dirs: DIR[] = dcSeeded.dirs.map((dir) => {
    if (!newScope.has(dir.dir_id)) {
      if (dir.id_lifecycle === "active") deprecated_dir_ids.push(dir.dir_id);
      return dir.id_lifecycle === "active"
        ? { ...dir, id_lifecycle: "deprecated" as const }
        : dir;
    }
    if (dir.id_lifecycle === "deprecated") {
      reactivated_dir_ids.push(dir.dir_id);
      return { ...dir, id_lifecycle: "active" as const };
    }
    return dir;
  });

  // Topic change: keep RealityFacts; reaggregate from evidence (no goal-target supersession).
  dirs = await reaggregateDirsOnSession(rebuilt.session, dirs, {
    realityFacts: dcSeeded.reality_facts,
    constraints: dcSeeded.constraints,
    conflicts: dcSeeded.conflicts,
    nowIso: input.now,
  });

  const dcNext = {
    ...dcSeeded,
    dirs,
    updated_at: input.now,
    version: (dc0.version ?? 1) + 1,
  };
  const blueprintFinal = {
    ...newBlueprint,
    definition_snapshot: { ...dcNext.definition },
    updated_at: input.now,
  };

  const prevUnderstanding = session.decision_understanding ?? null;
  const change: BlueprintChangeRecord = {
    change_id: `bpt_${input.item.item_id}`.slice(0, 120),
    kind: "topic_reassessment",
    from_blueprint_version: oldBlueprint.blueprint_version,
    to_blueprint_version: blueprintFinal.blueprint_version,
    old_decision_target: oldBlueprint.decision_question,
    new_decision_target: blueprintFinal.decision_question ?? "",
    // H5-R1-FU3/FU4: audit attributable raw user provenance only.
    proposal_statement: appliedProposal.proposal_statement,
    proposal_source_turn_id: appliedProposal.proposal_source_turn_id,
    control_item_id: input.item.item_id,
    confirmed_by_turn_id: input.confirm_turn_id,
    confirmation_statement: input.confirmation_statement.slice(0, 2000),
    changed_at: input.now,
    dc_version_before: dc0.version ?? 1,
    dc_version_after: dcNext.version,
    added_dir_ids,
    deprecated_dir_ids,
    reactivated_dir_ids,
    reopened_dir_ids: [],
    superseded_fact_ids: [],
    superseded_fact_prior_states: [],
    new_decision_question_fact_id: null,
    invalidated_understanding_id: prevUnderstanding?.understanding_id ?? null,
    invalidated_plan_id:
      prevUnderstanding?.next_question_plan?.plan_id ??
      session.adaptive_ask_plan?.plan_id ??
      null,
    old_topic_codes: [...formalBefore.codes],
    new_topic_codes: [...codes],
  };

  let understanding: UnderstandingState | null = prevUnderstanding;
  if (understanding) {
    const depth_by_dir = { ...understanding.budget.depth_by_dir };
    for (const dirId of [...added_dir_ids, ...reactivated_dir_ids]) {
      delete depth_by_dir[dirId];
    }
    understanding = {
      ...understanding,
      context_version: dcNext.version,
      blueprint_version: blueprintFinal.blueprint_version,
      next_question_plan: null,
      last_sent_question: null,
      investigation_path: understanding.investigation_path
        ? {
            ...understanding.investigation_path,
            context_version: dcNext.version,
            blueprint_version: blueprintFinal.blueprint_version,
            topic_reassessment_required: false,
            topic_reassessment_proposal: {
              is_effective_proposal: false,
              reason: "topic_reassessment_applied",
              validated_topic_codes: [...codes],
              topic_proposal_dir_ids: [...(bind.topic_proposal_dir_ids ?? [])],
              blueprint_pack_topic_codes: [...codes],
            },
            assessed_at: input.now,
          }
        : undefined,
      budget: {
        ...understanding.budget,
        depth_by_dir,
        review_cycle: understanding.budget.review_cycle + 1,
        cycle_base_asked: understanding.budget.session_asked_count,
      },
    };
  }

  const control = updateControlItemStatus(
    input.control,
    input.item.item_id,
    "confirmed",
    {
      entered_controlled_blueprint_update: true,
      last_resolved_turn_id: input.confirm_turn_id,
      blueprint_update: {
        change_id: change.change_id,
        from_blueprint_version: change.from_blueprint_version,
        to_blueprint_version: change.to_blueprint_version,
      },
    },
  );

  const nextSession: POJUSessionState = {
    ...rebuilt.session,
    decision_context: dcNext,
    decision_blueprint: blueprintFinal,
    decision_blueprint_history: [
      ...(session.decision_blueprint_history ?? []),
      oldBlueprint,
    ],
    blueprint_change_log: [...(session.blueprint_change_log ?? []), change],
    decision_understanding: understanding,
    adaptive_ask_plan: null,
    pending_intake_control: control,
  };

  const persisted = await input.persist(
    input.original,
    nextSession,
    topicReassessmentPersistKey(session.session_id, input.item.item_id),
  );
  if (persisted.error === "idempotent_skip") {
    return { ok: true, session: persisted.session, change, replayed: true };
  }
  if (!persisted.committed) {
    return {
      ok: false,
      reason: `persist_failed:${persisted.error ?? "unknown"}`,
    };
  }
  return {
    ok: true,
    session: {
      ...nextSession,
      ...persisted.session,
      decision_context:
        persisted.session.decision_context ?? nextSession.decision_context,
      decision_blueprint:
        persisted.session.decision_blueprint ?? nextSession.decision_blueprint,
      decision_understanding:
        persisted.session.decision_understanding ??
        nextSession.decision_understanding,
      pending_intake_control:
        persisted.session.pending_intake_control ??
        nextSession.pending_intake_control,
      adaptive_ask_plan: null,
    },
    change,
    replayed: false,
  };
}
