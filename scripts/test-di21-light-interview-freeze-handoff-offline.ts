/**
 * DI21 R3-C freeze-handoff feasibility gate — offline measurement only.
 *
 *   node --import tsx scripts/test-di21-light-interview-freeze-handoff-offline.ts
 *
 * Genuine existing C special-interview collection, legal stop, original
 * evaluateDecisionSufficiency and DIR/NA/role authority. D2 adds latest-summary
 * click confirmation, legal promotion, and in-memory freeze. D3 checks that a
 * real D2 freeze can be handed to the existing eight-page report input
 * contracts. Does not generate reports or call real models.
 */

import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import type { DecisionSufficiencyResult } from "../lib/poju/decision-context/stop-criteria";
import type { DIR, DecisionContext } from "../lib/poju/decision-context/types";
import type { RoleEvidenceState } from "../lib/poju/decision-context/role-resolver";
import type { POJUSessionState } from "../lib/poju/types";
import { matchOpeningClaims } from "../lib/poju/decision-intake/opening-asserted-facts";
import { evaluatePrimaryNeedStructuralEligibility } from "../lib/poju/decision-intake/report-need-primary-contract";
import {
  REPORT_INFORMATION_NEEDS,
  reportInformationNeedById,
} from "../lib/poju/decision-intake/report-information-needs.v1";
import { d2AuthoritativeEvidenceFingerprint } from "../lib/poju/decision-intake/light-interview-freeze-handoff";

const OFFLINE_BLOCK = "di21_light_interview_freeze_handoff_offline_network_blocked";
const GATE_BASE = "7d2601a4ea466b040772f18667dc9b88d4a66bb1";
const GATE_MARKER = "DI21_FREEZE_HANDOFF_FEASIBILITY_GATE";
const TIMING_DIR = "DIR-TIMING-WINDOW";
const TIMING_ROLE = "timing_window";
const TIMING_NEED = "need:dc:DIR-TIMING-WINDOW";
const TIMING_ROLE_CODE = "v1/dir/DIR-TIMING-WINDOW/role/timing_window";
const STAKES_NEED = "need:dc:DIR-DEF-STAKES";
const CONSTRAINT_NEED = "need:dc:DIR-OPT-CONSTRAINTS";
const STAKES_VOLUNTEERED_QUOTE = "losing my stable income if the startup fails";
const STAKES_VOLUNTEERED_CLAUSE = `My biggest concern is ${STAKES_VOLUNTEERED_QUOTE}.`;
const TIMING_STATEMENT =
  "The written offer expires on March 15, 2027, which is the decision deadline.";
const TIMING_QUOTE = "expires on March 15, 2027";
const TIMING_TURN = "turn_r3c_need";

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

type DirAuthorityRow = {
  dir_id: string;
  id_lifecycle: DIR["id_lifecycle"];
  current_state: DIR["current_state"];
  partial_satisfaction: boolean;
  may_affect_p5_ranking: boolean | null;
  required_fact_roles: string[];
  reaggregated_state: DIR["current_state"] | null;
};

type NaAuthorityRow = {
  evidence_id: string;
  dir_id: string | null;
  ddr_id: string | null;
  evidence_type: string;
  revoked: boolean;
  validation_ok: boolean;
  reason_code: string | null;
};

type EvidenceRow = {
  kind: "reality_fact" | "constraint";
  id: string;
  statement: string;
  status: string;
  verification_level: string;
  user_confirmed: boolean;
  source_turn_id: string | null;
  source_stage: string;
  contributes: "confirmed" | "partial" | "none";
};

type RoleMatrixRow = {
  dir_id: string;
  role_code: string;
  resolver_state: RoleEvidenceState;
  resolver_reason_code: string;
  aggregation_role_state: RoleEvidenceState | null;
  contributing_fact_ids: string[];
  contributing_constraint_ids: string[];
  associated_evidence: EvidenceRow[];
  missing_reason: string;
  bucket:
    | "explicit_unconfirmed"
    | "estimate_only"
    | "missing_evidence"
    | "conflict_or_other"
    | "confirmed_or_na";
};

type BlockingDirMatrix = {
  dir_id: string;
  live_state: DIR["current_state"] | "missing";
  aggregated_state: DIR["current_state"] | null;
  aggregated_reason: string | null;
  partial_satisfaction: boolean | null;
  roles: RoleMatrixRow[];
};

type RoleMatrix = {
  blocking_dir_ids: string[];
  dirs: BlockingDirMatrix[];
  counts: {
    explicit_unconfirmed: number;
    estimate_only: number;
    missing_evidence: number;
    conflict_or_other: number;
    confirmed_or_na: number;
  };
  na_authority_error: string | null;
};

type Measurement = {
  legal_stop: boolean;
  readiness_verdict: string | null;
  readiness_can_ask: boolean | null;
  readiness_reasons: string[];
  readiness_sufficiency_verdict: string | null;
  last_sent_question: boolean;
  dc_status: string | null;
  dc_version: number | null;
  reality_fact_count: number;
  constraint_count: number;
  confirmation_event_count: number;
  sufficiency: DecisionSufficiencyResult | null;
  post_aggregation_sufficiency: DecisionSufficiencyResult | null;
  dirs: DirAuthorityRow[];
  blocking_dirs: Array<{
    dir_id: string;
    current_state: string;
    may_affect_p5_ranking: boolean | null;
    reason: string;
  }>;
  conflicts: Array<{
    conflict_id: string;
    state: string;
    affects_preferred_path: boolean | null;
    blocking: boolean;
  }>;
  na: {
    live_n_a_dir_ids: string[];
    reaggregated_n_a_dir_ids: string[];
    evidence: NaAuthorityRow[];
    classifications: Array<{
      classification_id: string;
      dir_id: string;
      revoked: boolean;
      declaration_action_id: string;
    }>;
    authority_error: string | null;
    dropped_n_a_dir_ids: string[];
  };
};

type AuthoritySnapshot = {
  confirmation_event_count: number;
  confirmation_event_ids: string[];
  facts: Array<{
    fact_id: string;
    status: string;
    verification_level: string;
    user_confirmed: boolean;
  }>;
  constraints: Array<{
    constraint_id: string;
    status: string;
    verification_level: string;
    user_confirmed: boolean;
  }>;
  dirs: Array<{
    dir_id: string;
    current_state: string;
    partial_satisfaction: boolean;
  }>;
  live_can_stop: boolean | null;
  post_aggregation_can_stop: boolean | null;
};

type GateResult = {
  kind: "di21_light_interview_freeze_handoff_feasibility_gate";
  base: string;
  session_id: string;
  collection: {
    opening_constructor_error: string | null;
    collection_turns: number;
    authorized_sends: number;
    legal_stop: boolean;
    stop_error: string | null;
  };
  at_legal_stop: Measurement | null;
  seven_turn_preserved: {
    collection_turns: number;
    legal_stop: boolean;
    live_can_stop: boolean | null;
    post_aggregation_can_stop: boolean | null;
    blocking_dir_ids: string[];
  } | null;
  role_matrix: RoleMatrix | null;
  supplement: {
    attempted: boolean;
    reason: string;
    role_code: string | null;
    dir_id: string | null;
    source_turn_id: string | null;
    ok: boolean | null;
    status: string | null;
    error: string | null;
    continued_collection_turns: number;
  };
  timing_window: {
    attempted: boolean;
    eligible: boolean | null;
    stop_reason: string | null;
    hits: Array<{ need_id: string; role_code: string; dir_id: string; fact_role: string }>;
    rejects: Array<{ need_id: string; reason: string }>;
    write: {
      ok: boolean | null;
      status: string | null;
      fact_id: string | null;
      fact_status: string | null;
      user_confirmed: boolean | null;
      verification_level: string | null;
      asr_turn_kind: string | null;
      authorization_source_kind: string | null;
      located_start: number | null;
      located_end: number | null;
      quote_slice: string | null;
      review_refreshed: boolean | null;
      stale_button_rejected: boolean | null;
    };
    after_write: Measurement | null;
    after_reaggregation_matrix: RoleMatrix | null;
  };
  click: {
    attempted: boolean;
    ok: boolean | null;
    outcome: string | null;
    error: string | null;
    before: AuthoritySnapshot | null;
    after: AuthoritySnapshot | null;
    changed: {
      confirmation_events: boolean | null;
      fact_status_or_verification: boolean | null;
      constraint_status_or_verification: boolean | null;
      dir_state: boolean | null;
      live_can_stop: boolean | null;
      post_aggregation_can_stop: boolean | null;
    };
  };
  final: Measurement | null;
  freeze_prerequisite: {
    legal_stop: boolean;
    live_can_stop: boolean;
    post_aggregation_can_stop: boolean;
    blocking_dir_ids: string[];
    blocking_conflict_ids: string[];
    na_reason_codes: string[];
    met: boolean;
  };
  freeze_executed: false;
  confirm_executed: false;
  old_text_confirm_executed: false;
  report_calls: 0;
  core_handoff_written: false;
  error: string | null;
};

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

function planTimeFromId(planId: string | null | undefined): string | null {
  if (!planId) return null;
  const match = /(20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/.exec(planId);
  return match?.[1] ?? null;
}

function emitGate(result: GateResult): void {
  console.log(`${GATE_MARKER} ${JSON.stringify(result)}`);
}

function assertNoFreezeOrReportSideEffects(session: POJUSessionState, label: string): void {
  assert.equal(session.decision_context?.status, "draft", `${label}_dc_not_draft`);
  assert.equal((session.confirmation_events ?? []).length, 0, `${label}_confirm_event`);
  assert.equal(session.pending_decision_report_job_id ?? null, null, `${label}_report_job`);
  assert.equal((session.dc_freeze_receipts ?? []).length, 0, `${label}_freeze_receipt`);
}

function emptyClick(): GateResult["click"] {
  return {
    attempted: false,
    ok: null,
    outcome: null,
    error: null,
    before: null,
    after: null,
    changed: {
      confirmation_events: null,
      fact_status_or_verification: null,
      constraint_status_or_verification: null,
      dir_state: null,
      live_can_stop: null,
      post_aggregation_can_stop: null,
    },
  };
}

function emptyTiming(): GateResult["timing_window"] {
  return {
    attempted: false,
    eligible: null,
    stop_reason: null,
    hits: [],
    rejects: [],
    write: {
      ok: null,
      status: null,
      fact_id: null,
      fact_status: null,
      user_confirmed: null,
      verification_level: null,
      asr_turn_kind: null,
      authorization_source_kind: null,
      located_start: null,
      located_end: null,
      quote_slice: null,
      review_refreshed: null,
      stale_button_rejected: null,
    },
    after_write: null,
    after_reaggregation_matrix: null,
  };
}

function emptyGate(sessionId: string, error: string | null): GateResult {
  return {
    kind: "di21_light_interview_freeze_handoff_feasibility_gate",
    base: GATE_BASE,
    session_id: sessionId,
    collection: {
      opening_constructor_error: null,
      collection_turns: 0,
      authorized_sends: 0,
      legal_stop: false,
      stop_error: error,
    },
    at_legal_stop: null,
    seven_turn_preserved: null,
    role_matrix: null,
    supplement: {
      attempted: false,
      reason: error ? "main_threw" : "not_evaluated",
      role_code: null,
      dir_id: null,
      source_turn_id: null,
      ok: null,
      status: null,
      error,
      continued_collection_turns: 0,
    },
    timing_window: emptyTiming(),
    click: emptyClick(),
    final: null,
    freeze_prerequisite: {
      legal_stop: false,
      live_can_stop: false,
      post_aggregation_can_stop: false,
      blocking_dir_ids: [],
      blocking_conflict_ids: [],
      na_reason_codes: [],
      met: false,
    },
    freeze_executed: false,
    confirm_executed: false,
    old_text_confirm_executed: false,
    report_calls: 0,
    core_handoff_written: false,
    error,
  };
}

function factAssociated(fact: { related_dir_ids?: string[]; fact_roles?: string[] }, dirId: string, role: string): boolean {
  const roles = fact.fact_roles ?? [];
  const namespaced = `v1/dir/${dirId}/role/${role}`;
  return (fact.related_dir_ids ?? []).includes(dirId) && (roles.includes(role) || roles.includes(namespaced));
}

function classifyRoleBucket(input: {
  resolverState: RoleEvidenceState;
  evidence: EvidenceRow[];
}): RoleMatrixRow["bucket"] {
  if (input.resolverState === "confirmed" || input.resolverState === "n_a") {
    return "confirmed_or_na";
  }
  if (input.resolverState === "conflict") return "conflict_or_other";
  const partial = input.evidence.filter((row) => row.contributes === "partial");
  const explicit = partial.filter(
    (row) => row.status === "unverified" && row.verification_level === "user_asserted",
  );
  const estimates = partial.filter((row) => row.verification_level === "user_estimate");
  if (explicit.length > 0) return "explicit_unconfirmed";
  if (estimates.length > 0 && explicit.length === 0) return "estimate_only";
  if (input.evidence.length === 0) return "missing_evidence";
  return "conflict_or_other";
}

function missingReasonForRole(input: {
  resolverState: RoleEvidenceState;
  reasonCode: string;
  evidence: EvidenceRow[];
  bucket: RoleMatrixRow["bucket"];
}): string {
  if (input.bucket === "confirmed_or_na") return input.reasonCode;
  if (input.bucket === "explicit_unconfirmed") {
    return "explicit_statement_unconfirmed";
  }
  if (input.bucket === "estimate_only") return "estimate_only_partial_support";
  if (input.bucket === "missing_evidence") return "no_associated_fact_or_constraint";
  if (input.resolverState === "conflict") return input.reasonCode;
  const statuses = input.evidence.map(
    (row) =>
      `${row.kind}:${row.id}:${row.status}/${row.verification_level}/confirmed=${row.user_confirmed}`,
  );
  return `associated_but_not_confirmed:${statuses.join("|") || input.reasonCode}`;
}

async function main(): Promise<void> {
  const { installIntakeR6TestGlobals } = await import("./fixtures/test-browser-globals");
  installIntakeR6TestGlobals("dev_r3c_freeze_handoff_gate");
  const { releaseClarificationClaimCas, reserveClarificationClaimCas } = await import(
    "../lib/poju/decision-intake/clarification-claim-cas"
  );
  const { bindClarificationCasApi } = await import(
    "../lib/poju/decision-intake/clarification-cas-bridge"
  );
  bindClarificationCasApi({
    reserveClarificationClaimCas,
    releaseClarificationClaimCas,
  });

  const fixture = await import("./fixtures/di21-light-interview");
  let d1StopSession: POJUSessionState | null = null;
  let d1StopNow: string | null = null;
  let d1ClockMs = Date.parse(fixture.DI21_SYNTH_NOW);
  const { sessionReadyForFinalConfirm } = await import(
    "../lib/poju/decision-intake/confirm-and-freeze"
  );
  const { refreshDecisionUnderstanding } = await import(
    "../lib/poju/decision-intake/understanding-state"
  );
  const { evaluateDecisionSufficiency } = await import(
    "../lib/poju/decision-context/stop-criteria"
  );
  const {
    buildProductionNaValidationContextFromSession,
    reaggregateDirsOnSession,
  } = await import("../lib/poju/decision-context/na-validation-from-session");
  const { validateExplicitNaEvidence } = await import(
    "../lib/poju/decision-context/explicit-na-validate"
  );
  const { resolveDirRoleEvidence } = await import("../lib/poju/decision-context/role-resolver");
  const { aggregateDirStateIntake } = await import(
    "../lib/poju/decision-context/dir-aggregator-intake"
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
  const reviewMod = await import("../lib/poju/decision-intake/light-interview-final-review");

  const sessionId = "sess_r3c_freeze_gate";
  const result = emptyGate(sessionId, null);
  result.collection.stop_error = null;
  result.supplement.reason = "not_evaluated";
  result.supplement.error = null;

  await fixture.enableDi21DateClock(fixture.DI21_SYNTH_NOW);
  console.log("DI21 light interview freeze-handoff feasibility gate (offline)\n");

  async function measure(session: POJUSessionState, nowIso: string): Promise<Measurement> {
    const dc = session.decision_context;
    const readiness = session.decision_understanding?.readiness ?? null;
    const emptyNa: Measurement["na"] = {
      live_n_a_dir_ids: [],
      reaggregated_n_a_dir_ids: [],
      evidence: [],
      classifications: [],
      authority_error: dc ? null : "decision_context_missing",
      dropped_n_a_dir_ids: [],
    };
    if (!dc) {
      return {
        legal_stop: sessionReadyForFinalConfirm(session),
        readiness_verdict: readiness?.verdict ?? null,
        readiness_can_ask: readiness?.can_ask ?? null,
        readiness_reasons: [...(readiness?.reasons ?? [])],
        readiness_sufficiency_verdict: readiness?.sufficiency_verdict ?? null,
        last_sent_question: Boolean(session.decision_understanding?.last_sent_question),
        dc_status: null,
        dc_version: null,
        reality_fact_count: 0,
        constraint_count: 0,
        confirmation_event_count: (session.confirmation_events ?? []).length,
        sufficiency: null,
        post_aggregation_sufficiency: null,
        dirs: [],
        blocking_dirs: [],
        conflicts: [],
        na: emptyNa,
      };
    }

    const sufficiency = evaluateDecisionSufficiency(dc);
    let reaggregated: DIR[] | null = null;
    let naContextError: string | null = null;
    let naContext: Awaited<ReturnType<typeof buildProductionNaValidationContextFromSession>> | null =
      null;
    try {
      naContext = await buildProductionNaValidationContextFromSession(session, { nowIso });
      reaggregated = await reaggregateDirsOnSession(session, dc.dirs, { nowIso });
    } catch (err) {
      naContextError = err instanceof Error ? err.message : "na_authority_threw";
    }

    const reaggregatedById = new Map((reaggregated ?? []).map((dir) => [dir.dir_id, dir]));
    const liveNaIds = dc.dirs
      .filter((dir) => dir.id_lifecycle === "active" && dir.current_state === "n_a")
      .map((dir) => dir.dir_id);
    const reaggregatedNaIds = (reaggregated ?? [])
      .filter((dir) => dir.id_lifecycle === "active" && dir.current_state === "n_a")
      .map((dir) => dir.dir_id);
    const droppedNa = liveNaIds.filter((dirId) => !reaggregatedNaIds.includes(dirId));

    const evidence: NaAuthorityRow[] = [];
    for (const row of dc.explicit_na_evidence ?? []) {
      const dirId = row.target === "dir" ? row.dir_id : null;
      const ddrId = row.target === "ddr" ? row.ddr_id : null;
      if (!naContext) {
        evidence.push({
          evidence_id: row.evidence_id,
          dir_id: dirId,
          ddr_id: ddrId,
          evidence_type: row.evidence_type,
          revoked: row.revoked,
          validation_ok: false,
          reason_code: naContextError ?? "na_context_unavailable",
        });
        continue;
      }
      const validated = validateExplicitNaEvidence(row, naContext);
      evidence.push({
        evidence_id: row.evidence_id,
        dir_id: dirId,
        ddr_id: ddrId,
        evidence_type: row.evidence_type,
        revoked: row.revoked,
        validation_ok: validated.ok,
        reason_code: validated.ok ? null : validated.reason_code,
      });
    }

    const dirs: DirAuthorityRow[] = dc.dirs.map((dir) => ({
      dir_id: dir.dir_id,
      id_lifecycle: dir.id_lifecycle,
      current_state: dir.current_state,
      partial_satisfaction: dir.partial_satisfaction,
      may_affect_p5_ranking:
        dir.may_affect_p5_ranking === undefined ? null : dir.may_affect_p5_ranking,
      required_fact_roles: [...dir.required_fact_roles],
      reaggregated_state: reaggregatedById.get(dir.dir_id)?.current_state ?? null,
    }));

    const blockingDirs = sufficiency.blocking_dir_ids.map((dirId) => {
      const dir = dc.dirs.find((row) => row.dir_id === dirId);
      const reason =
        sufficiency.reasons.find((item) => item.endsWith(`:${dirId}`)) ??
        `blocking_dir:${dirId}`;
      return {
        dir_id: dirId,
        current_state: dir?.current_state ?? "missing",
        may_affect_p5_ranking:
          dir?.may_affect_p5_ranking === undefined ? null : dir.may_affect_p5_ranking,
        reason,
      };
    });

    const openConflicts = dc.conflicts.filter((row) => row.state === "open");
    const blockingConflictIds = new Set(sufficiency.blocking_conflict_ids);
    const postDc: DecisionContext | null = reaggregated
      ? { ...dc, dirs: reaggregated }
      : null;

    return {
      legal_stop: sessionReadyForFinalConfirm(session),
      readiness_verdict: readiness?.verdict ?? null,
      readiness_can_ask: readiness?.can_ask ?? null,
      readiness_reasons: [...(readiness?.reasons ?? [])],
      readiness_sufficiency_verdict: readiness?.sufficiency_verdict ?? null,
      last_sent_question: Boolean(session.decision_understanding?.last_sent_question),
      dc_status: dc.status,
      dc_version: dc.version ?? null,
      reality_fact_count: dc.reality_facts.length,
      constraint_count: dc.constraints.length,
      confirmation_event_count: (session.confirmation_events ?? []).length,
      sufficiency,
      post_aggregation_sufficiency: postDc ? evaluateDecisionSufficiency(postDc) : null,
      dirs,
      blocking_dirs: blockingDirs,
      conflicts: openConflicts.map((row) => ({
        conflict_id: row.conflict_id,
        state: row.state,
        affects_preferred_path:
          row.affects_preferred_path === undefined ? null : row.affects_preferred_path,
        blocking: blockingConflictIds.has(row.conflict_id),
      })),
      na: {
        live_n_a_dir_ids: liveNaIds,
        reaggregated_n_a_dir_ids: reaggregatedNaIds,
        evidence,
        classifications: (dc.explicit_na_classifications ?? []).map((row) => ({
          classification_id: row.classification_id,
          dir_id: row.dir_id,
          revoked: row.revoked,
          declaration_action_id: row.declaration_action_id,
        })),
        authority_error: naContextError,
        dropped_n_a_dir_ids: droppedNa,
      },
    };
  }

  async function buildRoleMatrix(
    session: POJUSessionState,
    nowIso: string,
    blockingDirIds: string[],
  ): Promise<RoleMatrix> {
    const dc = session.decision_context;
    const counts = {
      explicit_unconfirmed: 0,
      estimate_only: 0,
      missing_evidence: 0,
      conflict_or_other: 0,
      confirmed_or_na: 0,
    };
    if (!dc) {
      return {
        blocking_dir_ids: [...blockingDirIds],
        dirs: [],
        counts,
        na_authority_error: "decision_context_missing",
      };
    }
    let naContext: Awaited<ReturnType<typeof buildProductionNaValidationContextFromSession>> | null =
      null;
    let naError: string | null = null;
    try {
      naContext = await buildProductionNaValidationContextFromSession(session, { nowIso });
    } catch (err) {
      naError = err instanceof Error ? err.message : "na_authority_threw";
    }
    const dirs: BlockingDirMatrix[] = [];
    for (const dirId of blockingDirIds) {
      const dir = dc.dirs.find((row) => row.dir_id === dirId);
      if (!dir) {
        dirs.push({
          dir_id: dirId,
          live_state: "missing",
          aggregated_state: null,
          aggregated_reason: "dir_missing",
          partial_satisfaction: null,
          roles: [],
        });
        continue;
      }
      const aggregated = naContext
        ? aggregateDirStateIntake(
            dir,
            dc.reality_facts,
            dc.conflicts,
            dc.constraints,
            dc.explicit_na_evidence ?? [],
            naContext,
          )
        : null;
      const roles: RoleMatrixRow[] = [];
      for (const role of dir.required_fact_roles) {
        const resolved = naContext
          ? resolveDirRoleEvidence({
              dir,
              roleCode: role,
              realityFacts: dc.reality_facts,
              constraints: dc.constraints,
              explicitNaEvidence: dc.explicit_na_evidence ?? [],
              conflicts: dc.conflicts,
              naValidation: naContext,
            })
          : {
              dir_id: dir.dir_id,
              role_code: role,
              state: "unresolved" as const,
              contributing_fact_ids: [] as string[],
              contributing_constraint_ids: [] as string[],
              na_evidence_ids: [] as string[],
              reason_code: naError ?? "na_context_unavailable",
            };
        const associated: EvidenceRow[] = [];
        for (const fact of dc.reality_facts) {
          if (!factAssociated(fact, dir.dir_id, role)) continue;
          const contributes = resolved.contributing_fact_ids.includes(fact.fact_id)
            ? resolved.state === "confirmed"
              ? "confirmed"
              : "partial"
            : "none";
          associated.push({
            kind: "reality_fact",
            id: fact.fact_id,
            statement: fact.statement,
            status: fact.status,
            verification_level: fact.verification_level,
            user_confirmed: fact.user_confirmed,
            source_turn_id: fact.source_turn_id,
            source_stage: String(fact.source_stage),
            contributes,
          });
        }
        for (const constraint of dc.constraints) {
          if (!(constraint.related_dir_ids ?? []).includes(dir.dir_id)) continue;
          if (role !== "hard_constraint" && role !== "soft_constraint") continue;
          if (role === "hard_constraint" && constraint.rigidity !== "hard") continue;
          if (role === "soft_constraint" && constraint.rigidity !== "soft") continue;
          associated.push({
            kind: "constraint",
            id: constraint.constraint_id,
            statement: constraint.statement,
            status: constraint.status,
            verification_level: constraint.verification_level,
            user_confirmed: constraint.user_confirmed,
            source_turn_id: constraint.source_turn_id,
            source_stage: String(constraint.source_stage),
            contributes: resolved.contributing_constraint_ids.includes(constraint.constraint_id)
              ? "confirmed"
              : "none",
          });
        }
        const bucket = classifyRoleBucket({
          resolverState: resolved.state,
          evidence: associated,
        });
        counts[bucket] += 1;
        roles.push({
          dir_id: dir.dir_id,
          role_code: role,
          resolver_state: resolved.state,
          resolver_reason_code: resolved.reason_code,
          aggregation_role_state: aggregated?.role_states[role] ?? null,
          contributing_fact_ids: [...resolved.contributing_fact_ids],
          contributing_constraint_ids: [...resolved.contributing_constraint_ids],
          associated_evidence: associated,
          missing_reason: missingReasonForRole({
            resolverState: resolved.state,
            reasonCode: resolved.reason_code,
            evidence: associated,
            bucket,
          }),
          bucket,
        });
      }
      dirs.push({
        dir_id: dir.dir_id,
        live_state: dir.current_state,
        aggregated_state: aggregated?.current_state ?? null,
        aggregated_reason: aggregated?.reason ?? naError,
        partial_satisfaction: aggregated?.partial_satisfaction ?? null,
        roles,
      });
    }
    return {
      blocking_dir_ids: [...blockingDirIds],
      dirs,
      counts,
      na_authority_error: naError,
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

  async function snapshotAuthority(
    session: POJUSessionState,
    nowIso: string,
  ): Promise<AuthoritySnapshot> {
    const measured = await measure(session, nowIso);
    return {
      confirmation_event_count: (session.confirmation_events ?? []).length,
      confirmation_event_ids: (session.confirmation_events ?? []).map((row) => row.event_id),
      facts: (session.decision_context?.reality_facts ?? []).map((row) => ({
        fact_id: row.fact_id,
        status: row.status,
        verification_level: row.verification_level,
        user_confirmed: row.user_confirmed,
      })),
      constraints: (session.decision_context?.constraints ?? []).map((row) => ({
        constraint_id: row.constraint_id,
        status: row.status,
        verification_level: row.verification_level,
        user_confirmed: row.user_confirmed,
      })),
      dirs: (session.decision_context?.dirs ?? []).map((row) => ({
        dir_id: row.dir_id,
        current_state: row.current_state,
        partial_satisfaction: row.partial_satisfaction,
      })),
      live_can_stop: measured.sufficiency?.canStop ?? null,
      post_aggregation_can_stop: measured.post_aggregation_sufficiency?.canStop ?? null,
    };
  }

  function snapshotsDiffer(
    left: AuthoritySnapshot,
    right: AuthoritySnapshot,
  ): GateResult["click"]["changed"] {
    return {
      confirmation_events:
        left.confirmation_event_count !== right.confirmation_event_count ||
        JSON.stringify(left.confirmation_event_ids) !== JSON.stringify(right.confirmation_event_ids),
      fact_status_or_verification: JSON.stringify(left.facts) !== JSON.stringify(right.facts),
      constraint_status_or_verification:
        JSON.stringify(left.constraints) !== JSON.stringify(right.constraints),
      dir_state: JSON.stringify(left.dirs) !== JSON.stringify(right.dirs),
      live_can_stop: left.live_can_stop !== right.live_can_stop,
      post_aggregation_can_stop:
        left.post_aggregation_can_stop !== right.post_aggregation_can_stop,
    };
  }

  async function continueCollection(input: {
    session: POJUSessionState;
    startIndex: number;
    clockMs: number;
  }): Promise<{ session: POJUSessionState; clockMs: number; turns: number; sends: number }> {
    let session = input.session;
    let clockMs = input.clockMs;
    let turns = 0;
    let sends = 0;
    for (let i = 0; i < 20; i += 1) {
      clockMs += 60_000;
      const nowIso = new Date(clockMs).toISOString();
      await fixture.setDi21DateClock(nowIso);
      session = refreshDecisionUnderstanding(session, { now: nowIso });
      if (sessionReadyForFinalConfirm(session)) {
        return { session, clockMs, turns, sends };
      }
      const last = session.decision_understanding?.last_sent_question;
      if (!last) {
        throw new Error(`${sessionId}_missing_last_sent_before_stop`);
      }
      const role = last.fact_role_codes?.[0];
      if (!role) throw new Error(`${sessionId}_missing_role_code`);
      const statement = `I confirm this collected detail for the current question: ${role}.`;
      const isConstraint = role.includes("constraint");
      const userTurnId = `${sessionId}_turn_${input.startIndex + i}_${clockMs}`;
      const assistantTurnId = `${sessionId}_asst_${input.startIndex + i}_${clockMs}`;
      const round = await fixture.captureLightSpecialOrdinary({
        label: `${sessionId}_r${input.startIndex + i}`,
        session,
        statement,
        sourceTurnId: userTurnId,
        locale: "en",
        now: nowIso,
        injectOutput: ({ request }) =>
          fixture.syntheticLightSpecialOutput({
            request,
            statement,
            locale: "en",
            classification: "clear_answer",
            protectionKind: "valid_answer",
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
          }),
      });
      turns += 1;
      assert.equal(round.constructor_error, null, String(round.constructor_error));
      session = requireSession(round, `${sessionId}_r${input.startIndex + i}`);
      if (round.plan && round.authorized_question) {
        const attached = await fixture.attachLightSpecialAuthorizedSend({
          round,
          turnId: userTurnId,
          assistantTurnId,
          locale: "en",
          now: nowIso,
        });
        assert.equal(attached.attached, true);
        session = attached.session;
        sends += 1;
      } else if (round.plan || round.authorized_question) {
        throw new Error(
          `${sessionId}_incomplete_send:${String(round.plan)}:${String(round.authorized_question)}`,
        );
      }
    }
    const nowIso = new Date(clockMs).toISOString();
    session = refreshDecisionUnderstanding(session, { now: nowIso });
    if (!sessionReadyForFinalConfirm(session)) {
      throw new Error(
        `${sessionId}_did_not_stop:${session.decision_understanding?.readiness.verdict}:${session.decision_understanding?.readiness.can_ask}`,
      );
    }
    return { session, clockMs, turns, sends };
  }

  try {
    const opening = await fixture.captureLightSpecialOpening({
      label: `${sessionId}_open`,
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId,
      sourceTurnId: `${sessionId}_open`,
    });
    result.collection.opening_constructor_error = opening.constructor_error;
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
      result.collection.authorized_sends += 1;
    }

    const firstSent = session.decision_understanding?.last_sent_question ?? null;
    const startIso = planTimeFromId(firstSent?.plan_id) ?? fixture.DI21_SYNTH_NOW;
    let clockMs = Date.parse(startIso);
    if (!Number.isFinite(clockMs)) {
      throw new Error(`${sessionId}_invalid_start_clock:${startIso}`);
    }

    session = refreshDecisionUnderstanding(session, {
      now: new Date(clockMs).toISOString(),
    });
    if (!sessionReadyForFinalConfirm(session)) {
      const collected = await continueCollection({
        session,
        startIndex: 0,
        clockMs,
      });
      session = collected.session;
      clockMs = collected.clockMs;
      result.collection.collection_turns = collected.turns;
      result.collection.authorized_sends += collected.sends;
    }

    session = refreshDecisionUnderstanding(session, {
      now: new Date(clockMs).toISOString(),
    });
    result.collection.legal_stop = sessionReadyForFinalConfirm(session);
    if (!result.collection.legal_stop) {
      throw new Error(
        `${sessionId}_legal_stop_missing:${session.decision_understanding?.readiness.verdict}:${session.decision_understanding?.readiness.can_ask}`,
      );
    }
    assert.equal(session.decision_understanding?.last_sent_question ?? null, null);
    assertNoFreezeOrReportSideEffects(session, "legal_stop");

    const stopSession = cloneJson(session);
    const stopNow = new Date(clockMs).toISOString();
    const atStop = await measure(stopSession, stopNow);
    result.at_legal_stop = atStop;
    const stopBlocking = [
      ...(atStop.post_aggregation_sufficiency?.blocking_dir_ids ??
        atStop.sufficiency?.blocking_dir_ids ??
        []),
    ];
    result.role_matrix = await buildRoleMatrix(stopSession, stopNow, stopBlocking);
    result.seven_turn_preserved = {
      collection_turns: result.collection.collection_turns,
      legal_stop: atStop.legal_stop,
      live_can_stop: atStop.sufficiency?.canStop ?? null,
      post_aggregation_can_stop: atStop.post_aggregation_sufficiency?.canStop ?? null,
      blocking_dir_ids: stopBlocking,
    };
    result.supplement.reason = "preserved_seven_turn_stop_no_original_session_mutation";
    result.final = atStop;

    const branchSession = cloneJson(stopSession);
    result.timing_window.attempted = true;
    const scanned = scanEligibleOpenNeeds(branchSession);
    result.timing_window.hits = scanned.hits.map((row) => ({
      need_id: row.need_id,
      role_code: row.role_code,
      dir_id: row.dir_id,
      fact_role: row.fact_role,
    }));
    result.timing_window.rejects = scanned.rejects;
    const timingHits = scanned.hits.filter(
      (row) => row.dir_id === TIMING_DIR && row.fact_role === TIMING_ROLE,
    );
    if (timingHits.length !== 1) {
      result.timing_window.eligible = false;
      result.timing_window.stop_reason =
        timingHits.length === 0
          ? `timing_window_open_need_missing:${JSON.stringify({
              hits: scanned.hits,
              timing_rejects: scanned.rejects.filter((row) =>
                row.need_id.includes("TIMING") || row.need_id === TIMING_NEED,
              ),
              all_reject_count: scanned.rejects.length,
            })}`
          : `timing_window_open_need_not_unique:${JSON.stringify(timingHits)}`;
      result.supplement.attempted = false;
      result.supplement.reason = result.timing_window.stop_reason;
    } else {
      const openNeed = timingHits[0]!;
      result.timing_window.eligible = true;
      assert.equal(openNeed.need_id, TIMING_NEED);
      assert.equal(openNeed.role_code, TIMING_ROLE_CODE);
      result.supplement.attempted = true;
      result.supplement.reason = "independent_timing_window_open_need_supplement";
      result.supplement.role_code = openNeed.role_code;
      result.supplement.dir_id = openNeed.dir_id;
      result.supplement.source_turn_id = TIMING_TURN;
      const persist = fixture.createIsolatedMemoryPersist();
      const controller = reviewMod.createLightInterviewFinalReviewController({
        session_id: branchSession.session_id,
        persist: persist.persist,
        nowIso: () => new Date(clockMs).toISOString(),
      });
      const built = controller.buildFinalReview(branchSession);
      assert.equal(built.ok, true);
      if (!built.ok) throw new Error(built.reason);
      const refs = reviewMod.buildFinalReviewEditReferences({
        session: branchSession,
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
      assert.equal(TIMING_STATEMENT.includes(TIMING_QUOTE), true);
      const began = controller.beginFinalReviewUpdate(branchSession);
      assert.equal(began.ok, true);
      if (!began.ok) throw new Error(began.reason);
      const inbound = fixture.appendUserAuthoredMessage(branchSession, {
        statement: TIMING_STATEMENT,
        sourceTurnId: TIMING_TURN,
        timestamp: new Date(clockMs).toISOString(),
      });
      const updated = await controller.completeFinalReviewUpdate({
        session: inbound,
        statement: TIMING_STATEMENT,
        source_turn_id: TIMING_TURN,
        locale: "en",
        operation_id: began.operation_id,
        interpret: ({ request }) =>
          fixture.syntheticLightSpecialOutput({
            request,
            statement: TIMING_STATEMENT,
            locale: "en",
            classification: "supplement",
            askMode: "no_ask",
            changes: [
              {
                kind: "reality_fact",
                source_quote: TIMING_QUOTE,
                role_code_hint: openNeed.role_code,
                certainty: "explicit",
                text: TIMING_QUOTE,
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
        (row) => row.source_turn_id === TIMING_TURN,
      );
      assert.ok(written);
      assert.equal(written?.statement, TIMING_STATEMENT);
      assert.equal((written?.related_dir_ids ?? []).includes(TIMING_DIR), true);
      assert.equal((written?.fact_roles ?? []).includes(TIMING_ROLE), true);
      assert.equal(written?.status, "unverified");
      assert.equal(written?.user_confirmed, false);
      const asr = (updated.session.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === TIMING_TURN,
      );
      assert.equal(asr?.turn_kind, "final_review_update");
      assert.equal(asr?.raw_user_statement, TIMING_STATEMENT);
      assert.equal(asr?.final_review_update?.operation, "supplement");
      assert.equal(asr?.final_review_update?.authorization_source.kind, "open_need");
      assert.equal(asr?.final_review_update?.target_need_id, openNeed.need_id);
      assert.equal((asr?.authorized_role_codes ?? []).includes(openNeed.role_code), true);
      const locatedStart = TIMING_STATEMENT.indexOf(TIMING_QUOTE);
      const locatedEnd = locatedStart + TIMING_QUOTE.length;
      assert.equal(locatedStart >= 0, true);
      assert.equal(TIMING_STATEMENT.slice(locatedStart, locatedEnd), TIMING_QUOTE);
      assert.ok(updated.review);
      assert.notEqual(updated.review?.review_id, built.review.review_id);
      const shown = updated.review?.evidence_refs.find((row) => row.id === written?.fact_id);
      assert.ok(shown);
      assert.equal(shown?.current, true);
      const staleClick = await controller.confirmCurrentFinalReview({
        event: {
          type: "confirm_and_generate_report",
          session_id: branchSession.session_id,
          review_id: built.review.review_id,
          review_revision: built.review.review_revision,
        },
        loadSession: () => updated.session,
      });
      assert.equal(staleClick.ok, false);
      result.timing_window.write = {
        ok: true,
        status: updated.status,
        fact_id: written?.fact_id ?? null,
        fact_status: written?.status ?? null,
        user_confirmed: written?.user_confirmed ?? null,
        verification_level: written?.verification_level ?? null,
        asr_turn_kind: asr?.turn_kind ?? null,
        authorization_source_kind: asr?.final_review_update?.authorization_source.kind ?? null,
        located_start: locatedStart,
        located_end: locatedEnd,
        quote_slice: TIMING_STATEMENT.slice(locatedStart, locatedEnd),
        review_refreshed: updated.review?.review_id !== built.review.review_id,
        stale_button_rejected: staleClick.ok === false,
      };
      result.supplement.ok = true;
      result.supplement.status = updated.status;

      const afterWriteSession = refreshDecisionUnderstanding(updated.session, {
        now: new Date(clockMs).toISOString(),
      });
      const afterWrite = await measure(afterWriteSession, new Date(clockMs).toISOString());
      result.timing_window.after_write = afterWrite;
      const afterBlocking = [
        ...(afterWrite.post_aggregation_sufficiency?.blocking_dir_ids ??
          afterWrite.sufficiency?.blocking_dir_ids ??
          []),
      ];
      result.timing_window.after_reaggregation_matrix = await buildRoleMatrix(
        afterWriteSession,
        new Date(clockMs).toISOString(),
        afterBlocking.length > 0 ? afterBlocking : stopBlocking,
      );
      result.final = afterWrite;

      const latest = controller.currentReview();
      assert.ok(latest);
      result.click.attempted = true;
      const before = await snapshotAuthority(afterWriteSession, new Date(clockMs).toISOString());
      result.click.before = before;
      const clicked = await controller.confirmCurrentFinalReview({
        event: {
          type: "confirm_and_generate_report",
          session_id: afterWriteSession.session_id,
          review_id: latest!.review_id,
          review_revision: latest!.review_revision,
        },
        loadSession: () => afterWriteSession,
      });
      result.click.ok = clicked.ok;
      if (!clicked.ok) {
        result.click.error = clicked.reason;
        throw new Error(`latest_c_button_failed:${clicked.reason}`);
      }
      assert.equal(clicked.handoff.outcome, "confirmed_for_handoff");
      result.click.outcome = clicked.handoff.outcome;
      const afterClickSession = clicked.session;
      assertNoFreezeOrReportSideEffects(afterClickSession, "after_c_click");
      const after = await snapshotAuthority(afterClickSession, new Date(clockMs).toISOString());
      result.click.after = after;
      result.click.changed = snapshotsDiffer(before, after);
      result.final = await measure(afterClickSession, new Date(clockMs).toISOString());
    }

    assert.equal(
      JSON.stringify(session.decision_context),
      JSON.stringify(stopSession.decision_context),
      "seven_turn_original_session_mutated",
    );
    const finalMeasurement = result.final ?? atStop;
    const liveCanStop = finalMeasurement.sufficiency?.canStop === true;
    const postCanStop = finalMeasurement.post_aggregation_sufficiency?.canStop === true;
    const naReasonCodes = [
      ...(atStop.na.authority_error ? [`na_authority:${atStop.na.authority_error}`] : []),
      ...atStop.na.evidence
        .filter((row) => !row.validation_ok)
        .map((row) => `na_evidence:${row.evidence_id}:${row.reason_code ?? "invalid"}`),
      ...atStop.na.dropped_n_a_dir_ids.map((dirId) => `na_dropped:${dirId}`),
    ];
    result.freeze_prerequisite = {
      legal_stop: sessionReadyForFinalConfirm(stopSession),
      live_can_stop: atStop.sufficiency?.canStop === true,
      post_aggregation_can_stop: atStop.post_aggregation_sufficiency?.canStop === true,
      blocking_dir_ids: stopBlocking,
      blocking_conflict_ids: [
        ...(atStop.post_aggregation_sufficiency?.blocking_conflict_ids ??
          atStop.sufficiency?.blocking_conflict_ids ??
          []),
      ],
      na_reason_codes: naReasonCodes,
      met:
        sessionReadyForFinalConfirm(stopSession) &&
        atStop.sufficiency?.canStop === true &&
        atStop.post_aggregation_sufficiency?.canStop === true &&
        atStop.na.authority_error == null &&
        atStop.na.dropped_n_a_dir_ids.length === 0,
    };
    emitGate(result);
    console.log(
      `\nseven_turn_legal_stop=${result.seven_turn_preserved?.legal_stop} live_can_stop=${result.seven_turn_preserved?.live_can_stop} post_agg_can_stop=${result.seven_turn_preserved?.post_aggregation_can_stop} blocking=${stopBlocking.length} timing_eligible=${result.timing_window.eligible} click=${result.click.outcome} click_changed_can_stop=${result.click.changed.live_can_stop} final_live_can_stop=${liveCanStop} final_post_agg_can_stop=${postCanStop}`,
    );
    d1StopSession = cloneJson(stopSession);
    d1StopNow = stopNow;
    d1ClockMs = clockMs;
  } catch (err) {
    result.error = err instanceof Error ? err.message : "freeze_handoff_gate_threw";
    result.collection.stop_error = result.error;
    emitGate(result);
    console.error(result.error);
    process.exitCode = 1;
  } finally {
    await fixture.restoreDi21DateClock();
  }

  await runD1Acceptance({
    fixture,
    refreshDecisionUnderstanding,
    stopSession: d1StopSession,
    stopNow: d1StopNow,
    clockMs: d1ClockMs,
  });

  await runD2Pretest({
    fixture,
    refreshDecisionUnderstanding,
  });

  await runD2Acceptance({
    fixture,
    refreshDecisionUnderstanding,
  });

  await runD3Acceptance({
    fixture,
    refreshDecisionUnderstanding,
  });
}

type D1BudgetTrace = {
  complexity_band: string | null;
  core_round_hard_cap: number | null;
  core_effective_answer_rounds: number | null;
  session_asked_count: number | null;
  remaining_hard_budget: number | null;
  ordinary_sends: number;
  clarification_sends: number;
};

type D1PendingSentPlan = {
  plan_id: string;
  need_ids: string[];
  dir_ids: string[];
  ddr_ids: string[];
  fact_role_codes: string[];
  assistant_turn_id: string;
  question_text: string;
  clarification: boolean;
};

type D1TurnTrace = {
  turn_index: number;
  source_turn_id: string;
  answered_plan_id: string | null;
  answered_need_ids: string[];
  authorized_role_codes: string[];
  pre_material_gaps: string[];
  proposed_changes_kind_role_certainty: Array<{
    kind: string | null;
    role: string | null;
    certainty: string | null;
  }>;
  selected_next_need_id: string | null;
  post_material_gaps: string[];
  post_dc_eligibility: Array<{ need_id: string; eligible: boolean; reason: string | null }>;
  turn_result: string | null;
  ask_error: string | null;
  formal_ask_audit: {
    stage: string | null;
    reason: string | null;
  };
  persist_error: string | null;
  new_plan_id: string | null;
  attach_attempted: boolean;
  attach_success: boolean;
  actual_assistant_message_added: boolean;
  new_fact_count: number;
  new_constraint_count: number;
  core_effective_answer_rounds: number | null;
  ordinary_sent_count: number;
  clarification_sent_count: number;
  session_asked_count: number | null;
  remaining_hard_budget: number | null;
  stop_class: string | null;
};

type D1BranchResult = {
  name: string;
  status: "PASS" | "FAIL" | "BLOCKED";
  detail: unknown;
};

function d1BudgetTrace(
  session: POJUSessionState,
  ordinarySends: number,
  clarificationSends: number,
): D1BudgetTrace {
  const budget = session.decision_understanding?.budget;
  return {
    complexity_band: budget?.complexity_band ?? null,
    core_round_hard_cap: budget?.core_round_hard_cap ?? null,
    core_effective_answer_rounds: budget?.core_effective_answer_rounds ?? null,
    session_asked_count: budget?.session_asked_count ?? null,
    remaining_hard_budget: budget?.remaining_hard_budget ?? null,
    ordinary_sends: ordinarySends,
    clarification_sends: clarificationSends,
  };
}

async function runD1Acceptance(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  stopSession: POJUSessionState | null;
  stopNow: string | null;
  clockMs: number;
}): Promise<void> {
  const { inspectLightInterviewDeliveryReadiness } = await import(
    "../lib/poju/decision-intake/light-interview-delivery-readiness"
  );
  const branches: D1BranchResult[] = [];
  const record = (row: D1BranchResult) => {
    branches.push(row);
    console.log(`D1_BRANCH ${JSON.stringify(row)}`);
  };
  await input.fixture.enableDi21DateClock(input.fixture.DI21_SYNTH_NOW);
  try {
    try {
      assert.ok(input.stopSession, "d1_original_stop_snapshot_missing");
      const stopNow = input.stopNow ?? input.fixture.DI21_SYNTH_NOW;
      const stopInspect = await inspectLightInterviewDeliveryReadiness({
        session: input.stopSession!,
        now: stopNow,
        persist_ok: true,
      });
      const snapshot = {
        disposition: stopInspect.disposition,
        missing: stopInspect.missing,
        confirmable_targets: stopInspect.confirmable_targets,
        blocked_reason: stopInspect.blocked_reason ?? null,
        confirmation_event_count: (input.stopSession!.confirmation_events ?? []).length,
        budget: d1BudgetTrace(input.stopSession!, 0, 0),
      };
      console.log(`D1_ORIGINAL_STOP ${JSON.stringify(snapshot)}`);
      assert.notEqual(stopInspect.disposition, "ready_for_review");
      assert.equal(
        stopInspect.disposition === "continue_collecting" ||
          stopInspect.disposition === "blocked",
        true,
      );
      record({ name: "original_stop_snapshot", status: "PASS", detail: snapshot });
    } catch (err) {
      record({
        name: "original_stop_snapshot",
        status: input.stopSession ? "FAIL" : "BLOCKED",
        detail: err instanceof Error ? err.message : "original_stop_threw",
      });
    }

    const ordinary = await runD1Branch("ordinary_consecutive_turns", async () => {
      const collected = await collectD1FromBootstrap({
        fixture: input.fixture,
        refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
        inspect: inspectLightInterviewDeliveryReadiness,
        sessionId: "sess_r3d1_collect",
      });
      for (const row of collected.traces) {
        console.log(`D1_TURN ${JSON.stringify(row)}`);
      }
      assert.equal(collected.primary_calls_per_turn_ok, true);
      assert.equal(collected.confirmation_event_count, 0);
      assert.equal(
        new Set(collected.traces.map((row) => row.answered_plan_id)).size,
        collected.traces.length,
      );
      assert.equal(collected.answer_count, collected.traces.length);
      assert.equal(collected.ordinary_sends, 7);
      assert.equal(collected.answer_count, 7);
      assert.equal(
        new Set(collected.traces.map((row) => row.source_turn_id)).size,
        7,
      );
      const lastTrace = collected.traces[collected.traces.length - 1] ?? null;
      const lastAsr = (collected.session.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === lastTrace?.source_turn_id,
      );
      const lastQuestionLegallyAnswered = Boolean(
        lastTrace &&
          lastAsr?.interpretation &&
          lastAsr.interpretation.classification !== "invalid_input" &&
          lastAsr.interpretation.classification !== "off_topic" &&
          collected.answer_count === collected.ordinary_sends,
      );
      const missingRows = Array.isArray(collected.missing)
        ? (collected.missing as Array<{ dir_id?: string; role_code?: string }>)
        : [];
      const missingRoles = [
        ...new Set(
          missingRows.map((row) => {
            const code = row.role_code ?? "";
            const match = /\/role\/([^/]+)$/.exec(code);
            return match?.[1] ?? code;
          }),
        ),
      ].sort();
      const expectedMissing = ["exit_criterion", "goal_priority", "risk_tolerance"];
      const dcWrites = collected.traces.every((row) => row.new_fact_count + row.new_constraint_count > 0);
      assert.equal(collected.final_disposition, "blocked", JSON.stringify({
        disposition: collected.final_disposition,
        ordinary_sends: collected.ordinary_sends,
        answer_count: collected.answer_count,
        traces: collected.traces,
      }));
      assert.equal(collected.blocked_reason, "budget_exhausted");
      assert.equal(lastQuestionLegallyAnswered, true);
      assert.deepEqual(missingRoles, expectedMissing, JSON.stringify(missingRows));
      assert.equal(dcWrites, true, JSON.stringify(collected.traces));
      assert.equal(collected.pending, null);
      assert.equal(collected.extra_ask_after_last_gap, false);
      assert.equal(Boolean(lastAsr?.raw_user_statement), true);
      assert.equal(
        (collected.session.decision_context?.reality_facts ?? []).some(
          (row) => row.source_turn_id === lastTrace?.source_turn_id,
        ) ||
          (collected.session.decision_context?.constraints ?? []).some(
            (row) => row.source_turn_id === lastTrace?.source_turn_id,
          ),
        true,
      );
      return {
        status: "PASS" as const,
        detail: {
          test_status: "PASS",
          business_disposition: "blocked",
          reason: collected.blocked_reason,
          missing: collected.missing,
          missing_roles: missingRoles,
          ordinary_sends: collected.ordinary_sends,
          answer_count: collected.answer_count,
          last_sent_question_legally_answered: lastQuestionLegallyAnswered,
          last_source_turn_id: lastTrace?.source_turn_id ?? null,
          last_asr_classification: lastAsr?.interpretation?.classification ?? null,
          dc_writes_on_each_answer: dcWrites,
          stop_class: collected.stop_class,
          traces: collected.traces,
        },
      };
    });
    record(ordinary);

    record(
      await runD1Branch("no_repeat_after_explicit_answer", async () => {
        const collected = await collectD1FromBootstrap({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
          sessionId: "sess_r3d1_norepeat",
          maxTurns: 4,
        });
        const repeats = collected.traces.filter((row) => {
          if (row.selected_next_need_id == null) return false;
          if (!row.proposed_changes_kind_role_certainty.some((change) => change.certainty === "explicit")) {
            return false;
          }
          if (row.answered_need_ids.includes(row.selected_next_need_id)) return true;
          const selectedRoles = input.fixture.d1NeedRoleCodes(row.selected_next_need_id);
          const answeredRoles = new Set(
            row.authorized_role_codes.map((code) => input.fixture.bareLightInterviewRole(code)),
          );
          return (
            selectedRoles.length > 0 && selectedRoles.every((role) => answeredRoles.has(role))
          );
        });
        assert.equal(repeats.length, 0, JSON.stringify({ repeats, traces: collected.traces }));
        return { status: "PASS" as const, detail: { repeats, traces: collected.traces } };
      }),
    );

    record(
      await runD1Branch("intentional_repeat_need_rejected", async () => {
        const result = await runD1RepeatNeedReject({
          fixture: input.fixture,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
        assert.equal(result.rejected, true, JSON.stringify(result));
        assert.equal(result.new_question_sent, false);
        assert.equal(result.asked_count_increased, false);
        return { status: "PASS" as const, detail: result };
      }),
    );

    record(
      await runD1Branch("estimate_limited_followup", async () => {
        const collected = await collectD1FromBootstrap({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
          sessionId: "sess_r3d1_estimate",
          answerMode: "estimate_first",
          maxTurns: 16,
        });
        const stakesTurns = collected.traces.filter((row) =>
          row.authorized_role_codes.some((code) => code.includes("stakes")),
        );
        assert.equal(collected.ordinary_sends <= 7, true, JSON.stringify(collected.traces));
        assert.equal(collected.answer_count <= 7, true, JSON.stringify(collected.traces));
        assert.equal(collected.stakes_confirmed, false);
        assert.notEqual(collected.final_disposition, "ready_for_review");
        if (stakesTurns.length === 0) {
          assert.equal(collected.ordinary_sends, 7);
          assert.equal(collected.final_disposition, "blocked");
          assert.equal(collected.blocked_reason, "budget_exhausted");
          return {
            status: "BLOCKED" as const,
            detail: {
              reason: "stakes_not_reached_within_ordinary_cap",
              collected,
            },
          };
        }
        const firstStakes = stakesTurns[0]!;
        assert.equal(
          firstStakes.proposed_changes_kind_role_certainty.some(
            (change) => change.certainty === "estimated",
          ),
          true,
          JSON.stringify(firstStakes),
        );
        const estimateFacts = (collected.session.decision_context?.reality_facts ?? []).filter(
          (row) =>
            (row.fact_roles ?? []).some((role) => role.includes("stakes")) &&
            row.verification_level === "user_estimate",
        );
        assert.equal(estimateFacts.length > 0, true);
        assert.equal(
          estimateFacts.every((row) => row.status !== "confirmed" && row.user_confirmed !== true),
          true,
        );
        if (firstStakes.ordinary_sent_count < 7) {
          assert.equal(
            firstStakes.selected_next_need_id,
            "need:dc:DIR-DEF-STAKES",
            JSON.stringify(firstStakes),
          );
        } else {
          assert.equal(firstStakes.attach_success, false, JSON.stringify(firstStakes));
        }
        if (collected.final_disposition === "blocked") {
          assert.equal(collected.blocked_reason, "budget_exhausted");
        }
        return { status: "PASS" as const, detail: collected };
      }),
    );

    for (const mode of [
      "unknown",
      "declined",
      "vague_answer",
      "invalid_input",
      "off_topic",
    ] as const) {
      record(
        await runD1Branch(`boundary_${mode}`, async () => {
          const result = await runD1BoundaryTurn({
            fixture: input.fixture,
            inspect: inspectLightInterviewDeliveryReadiness,
            mode,
          });
          assert.notEqual(result.disposition, "ready_for_review");
          assert.equal(result.confirmed_write, false);
          return { status: "PASS" as const, detail: result };
        }),
      );
    }

    record(
      await runD1Branch("authorization_and_extra_fact_reject", async () => {
        const result = await runD1AuthorizationRejectsIndependent({
          fixture: input.fixture,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
        assert.equal(result.structural_reject_wrote, false);
        assert.equal(result.wrong_role_wrote, false);
        assert.equal(result.extra_unauthorized_wrote, false);
        return { status: "PASS" as const, detail: result };
      }),
    );

    record(
      await runD1Branch("budget_exhausted_not_false_complete", async () => {
        const collected = await collectD1FromBootstrap({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
          sessionId: "sess_r3d1_budget",
          maxTurns: 16,
        });
        assert.equal(collected.ordinary_sends, 7);
        assert.equal(collected.answer_count, 7);
        assert.equal(
          collected.final_disposition,
          "blocked",
          JSON.stringify({
            reason: "budget_branch_stopped_before_budget_or_completion",
            disposition: collected.final_disposition,
            stop_class: collected.stop_class,
            traces: collected.traces,
          }),
        );
        assert.equal(
          collected.blocked_reason,
          "budget_exhausted",
          JSON.stringify({
            reason: "budget_branch_blocked_for_non_budget_cause",
            blocked_reason: collected.blocked_reason,
            stop_class: collected.stop_class,
            traces: collected.traces,
          }),
        );
        assert.equal(collected.confirmation_event_count, 0);
        assert.notEqual(collected.final_disposition, "ready_for_review");
        return { status: "PASS" as const, detail: collected };
      }),
    );

    record(
      await runD1Branch("opening_coverage_diagnosis", async () => {
        const diagnosis = await runD1CoverageDiagnosis({
          fixture: input.fixture,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
        console.log(`D1_COVERAGE ${JSON.stringify(diagnosis)}`);
        const expressed = diagnosis.expressed_in_opening_text as Array<{
          role: string;
          already_qualified: boolean;
        }>;
        for (const role of ["desired_outcome", "option", "status_quo"]) {
          const row = expressed.find((item) => item.role === role);
          assert.equal(row?.already_qualified, true, `opening_role_unqualified:${role}`);
        }
        const seed = diagnosis.decision_question_seed as {
          full_opening_contains_actual_question?: boolean;
          seed_statement_equals_actual_question?: boolean;
        } | null;
        assert.equal(seed?.full_opening_contains_actual_question, true);
        assert.equal(seed?.seed_statement_equals_actual_question, false);
        return { status: "PASS" as const, detail: diagnosis };
      }),
    );

    record(
      await runD1Branch("dual_fact_timing_negative", async () => {
        const result = await runD1DualFactNegative({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
        console.log(`D1_DUAL_FACT ${JSON.stringify(result)}`);
        console.log(`FIX2_B ${JSON.stringify(result)}`);
        if (result.status === "BLOCKED") return result;
        assert.equal(result.second_bypassed_authorization, false);
        return result;
      }),
    );

    record(
      await runD1Branch("fix2c_dual_fact_volunteered_positive", async () => {
        const result = await runD1DualFactVolunteeredPositive({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
        console.log(`FIX2_C_DUAL_POS ${JSON.stringify(result)}`);
        return result;
      }),
    );
    record(
      await runD1Branch("fix2c_volunteered_tampered_quote", async () => {
        const result = await runD1VolunteeredTamperedQuote({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
        return result;
      }),
    );
    record(
      await runD1Branch("fix2c_volunteered_cross_mismatch", async () => {
        const result = await runD1VolunteeredCrossMismatch({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
        return result;
      }),
    );
    record(
      await runD1Branch("fix2c_volunteered_inconsistent_same_role", async () => {
        const result = await runD1VolunteeredInconsistentSameRole({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
        return result;
      }),
    );
    record(
      await runD1Branch("fix2c_volunteered_explicit_and_estimate", async () => {
        const result = await runD1VolunteeredExplicitAndEstimate({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
        return result;
      }),
    );
    record(
      await runD1Branch("fix2c_d1_disabled_keeps_b2", async () => {
        const result = await runD1DisabledKeepsB2({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
        });
        return result;
      }),
    );
    record(
      await runD1Branch("fix2cd_positive_closed_loop", async () => {
        const collected = await collectD1FromBootstrap({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
          sessionId: "sess_r3d1_positive",
          volunteeredOpening: true,
        });
        for (const row of collected.traces) {
          console.log(`D1_POSITIVE_TURN ${JSON.stringify(row)}`);
        }
        const openingRoles = ["desired_outcome", "option", "status_quo"];
        const askedOpeningRoles = collected.traces.filter((row) =>
          row.authorized_role_codes.some((code) =>
            openingRoles.some((role) => code.includes(role)),
          ),
        );
        const metrics = {
          opening_explicit_roles_added: openingRoles.filter((role) =>
            (collected.session.decision_context?.reality_facts ?? []).some(
              (fact) =>
                (fact.fact_roles ?? []).includes(role) &&
                fact.source_stage === "opening" &&
                fact.verification_level === "user_asserted",
            ),
          ).length,
          ordinary_volunteered_roles_added: (collected.session.intake_answer_sources ?? []).reduce(
            (count, row) =>
              count +
              (row.volunteered_bindings ?? []).filter(
                (binding) => binding.origin === "ordinary_volunteered",
              ).length,
            0,
          ),
          ordinary_questions_sent: collected.ordinary_sends,
          ordinary_answers_consumed: collected.answer_count,
          clarifications_sent: collected.clarification_sends,
          remaining_required_roles: Array.isArray(collected.missing)
            ? collected.missing.length
            : null,
          primary_substitute_count: collected.traces.length + 1,
          actual_provider_call_count: 0,
        };
        console.log(`FIX2_CD_METRICS ${JSON.stringify(metrics)}`);
        assert.equal(collected.primary_calls_per_turn_ok, true);
        assert.equal(collected.confirmation_event_count, 0);
        assert.equal(collected.ordinary_sends <= 7, true, JSON.stringify(collected.traces));
        assert.equal(askedOpeningRoles.length, 0, JSON.stringify(askedOpeningRoles));
        assert.equal(collected.final_disposition, "ready_for_review", JSON.stringify({
          disposition: collected.final_disposition,
          missing: collected.missing,
          traces: collected.traces,
        }));
        assert.equal(
          (collected.session.decision_context?.reality_facts ?? []).every(
            (row) => row.user_confirmed !== true && row.status !== "confirmed",
          ),
          true,
        );
        return { status: "PASS" as const, detail: { collected, metrics } };
      }),
    );
    record(
      await runD1Branch("fix2cd_volunteered_shortens_investigation", async () => {
        const result = await runD1VolunteeredShortens({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
        return result;
      }),
    );
    record(
      await runD1Branch("fix2cd_seventh_last_gap_closed_loop", async () => {
        const result = await runD1Fix2CdSeventhLastGap({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
        return result;
      }),
    );

    record(
      await runD1Branch("fix2a_seventh_answer_last_gap", async () => {
        const result = await runD1Fix2ASeventhLastGap({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
        console.log(`FIX2_A_LAST_GAP ${JSON.stringify(result)}`);
        return result;
      }),
    );
    record(
      await runD1Branch("fix2a_invalid_seventh_answer", async () => {
        const result = await runD1Fix2AInvalidSeventh({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
        console.log(`FIX2_A_INVALID_SEVENTH ${JSON.stringify(result)}`);
        return result;
      }),
    );
    record(
      await runD1Branch("fix2a_repeat_seventh_answer", async () => {
        const result = await runD1Fix2ARepeatSeventh({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
        console.log(`FIX2_A_REPEAT_SEVENTH ${JSON.stringify(result)}`);
        return result;
      }),
    );
    record(
      await runD1Branch("fix2a_expired_seventh_plan", async () => {
        const result = await runD1Fix2AExpiredSeventh({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
        console.log(`FIX2_A_EXPIRED_SEVENTH ${JSON.stringify(result)}`);
        return result;
      }),
    );
    record(
      await runD1Branch("d1_opening_volunteered_source_tamper", async () => {
        return runD1OpeningVolunteeredSourceTamper({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("d1_ordinary_volunteered_source_tamper", async () => {
        return runD1OrdinaryVolunteeredSourceTamper({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("d1_duplicate_fragment_once", async () => {
        return runD1DuplicateFragmentOnce({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
        });
      }),
    );
    record(
      await runD1Branch("d1_asr_missing_rejects_volunteered", async () => {
        return runD1AsrMissingRejectsVolunteered({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("d1_opening_persist_fail_closed", async () => {
        return runD1OpeningPersistFailClosed({
          fixture: input.fixture,
        });
      }),
    );
    record(
      await runD1Branch("d1_binding_race_inconsistent", async () => {
        return runD1BindingRaceInconsistent({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
        });
      }),
    );
    record(
      await runD1Branch("d1_disabled_keeps_b2_correction", async () => {
        return runD1DisabledKeepsB2Correction({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
        });
      }),
    );
    record(
      await runD1Branch("d1_enabled_volume_marcus_opening_and_ordinary", async () => {
        return runD1EnabledVolume({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
        });
      }),
    );
    record(
      await runD1Branch("b1_opening_seed_contract", async () => {
        return runD1B1OpeningSeedContract({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("b1_missing_asr_volunteered_fact_and_constraint", async () => {
        return runD1B1MissingAsrVolunteered({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("b2_opening_volunteered_correction_write", async () => {
        return runD1B2OpeningVolunteeredCorrectionWrite({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
        });
      }),
    );
    record(
      await runD1Branch("b2_ordinary_volunteered_stakes_correction_write", async () => {
        return runD1B2OrdinaryVolunteeredStakesCorrectionWrite({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("b2_correction_wrong_binding_rejected", async () => {
        return runD1B2CorrectionNegative({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          mode: "wrong_binding",
        });
      }),
    );
    record(
      await runD1Branch("b2_correction_already_corrected_rejected", async () => {
        return runD1B2AlreadyCorrectedParseReject({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("b2_correction_multi_target_rejected", async () => {
        return runD1B2MultiTargetParseReject({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
        });
      }),
    );
    record(
      await runD1Branch("b2_correction_target_mismatch_rejected", async () => {
        return runD1B2CorrectionTargetMismatch({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
        });
      }),
    );
    record(
      await runD1Branch("b2_correction_validator_reject_no_write", async () => {
        return runD1B2CorrectionValidatorReject({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
        });
      }),
    );
    record(
      await runD1Branch("b2_correction_post_write_business", async () => {
        return runD1B2CorrectionPostWriteBusiness({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("b2_correction_continue_after_write", async () => {
        return runD1B2CorrectionContinueAfterWrite({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("b2_correction_inherited_evidence_tamper", async () => {
        return runD1B2CorrectionInheritedEvidenceTamper({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("b2_ordinary_stakes_correction_inheritance", async () => {
        return runD1B2OrdinaryStakesCorrectionInheritance({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("b3_marcus_seven_question_loop", async () => {
        return runD1B3MarcusSevenLoop({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("b3_rich_opening_stops_before_seven", async () => {
        return runD1B3RichOpeningStopsEarly({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("b3_relocation_short_input", async () => {
        return runD1B3RelocationShortInput({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("b3_complex_original_classifier_budget", async () => {
        return runD1B3ComplexOriginalClassifierBudget({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
        });
      }),
    );
    record(
      await runD1Branch("b3_classifier_unit_boundaries", async () => {
        return runD1B3ClassifierUnitBoundaries();
      }),
    );
    record(
      await runD1Branch("b3_irrelevant_personal_info_not_collected", async () => {
        return runD1B3IrrelevantPersonalInfo({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("b3_eligible_non_gap_need_not_sent", async () => {
        return runD1B3EligibleNonGapNeedNotSent({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    record(
      await runD1Branch("b3_last_gap_next_null_ready", async () => {
        return runD1B3LastGapNextNullReady({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
        });
      }),
    );
    console.log(
      `FIX2_A ${JSON.stringify({
        ordinary: branches.find((row) => row.name === "ordinary_consecutive_turns") ?? null,
        last_gap: branches.find((row) => row.name === "fix2a_seventh_answer_last_gap") ?? null,
        invalid_seventh: branches.find((row) => row.name === "fix2a_invalid_seventh_answer") ?? null,
        repeat_seventh: branches.find((row) => row.name === "fix2a_repeat_seventh_answer") ?? null,
        expired_seventh: branches.find((row) => row.name === "fix2a_expired_seventh_plan") ?? null,
      })}`,
    );
  } finally {
    await input.fixture.restoreDi21DateClock();
  }

  const requiredBranches = [
    "original_stop_snapshot",
    "ordinary_consecutive_turns",
    "no_repeat_after_explicit_answer",
    "intentional_repeat_need_rejected",
    "estimate_limited_followup",
    "boundary_unknown",
    "boundary_declined",
    "boundary_vague_answer",
    "boundary_invalid_input",
    "boundary_off_topic",
    "authorization_and_extra_fact_reject",
    "budget_exhausted_not_false_complete",
    "opening_coverage_diagnosis",
    "dual_fact_timing_negative",
    "fix2c_dual_fact_volunteered_positive",
    "fix2c_volunteered_tampered_quote",
    "fix2c_volunteered_cross_mismatch",
    "fix2c_volunteered_inconsistent_same_role",
    "fix2c_volunteered_explicit_and_estimate",
    "fix2c_d1_disabled_keeps_b2",
    "fix2cd_positive_closed_loop",
    "fix2cd_volunteered_shortens_investigation",
    "fix2cd_seventh_last_gap_closed_loop",
    "fix2a_seventh_answer_last_gap",
    "fix2a_invalid_seventh_answer",
    "fix2a_repeat_seventh_answer",
    "fix2a_expired_seventh_plan",
    "d1_opening_volunteered_source_tamper",
    "d1_ordinary_volunteered_source_tamper",
    "d1_duplicate_fragment_once",
    "d1_asr_missing_rejects_volunteered",
    "d1_opening_persist_fail_closed",
    "d1_binding_race_inconsistent",
    "d1_disabled_keeps_b2_correction",
    "d1_enabled_volume_marcus_opening_and_ordinary",
    "b1_opening_seed_contract",
    "b1_missing_asr_volunteered_fact_and_constraint",
    "b2_opening_volunteered_correction_write",
    "b2_ordinary_volunteered_stakes_correction_write",
    "b2_correction_wrong_binding_rejected",
    "b2_correction_already_corrected_rejected",
    "b2_correction_multi_target_rejected",
    "b2_correction_target_mismatch_rejected",
    "b2_correction_validator_reject_no_write",
    "b2_correction_post_write_business",
    "b2_correction_continue_after_write",
    "b2_correction_inherited_evidence_tamper",
    "b2_ordinary_stakes_correction_inheritance",
    "b3_marcus_seven_question_loop",
    "b3_rich_opening_stops_before_seven",
    "b3_relocation_short_input",
    "b3_complex_original_classifier_budget",
    "b3_classifier_unit_boundaries",
    "b3_irrelevant_personal_info_not_collected",
    "b3_eligible_non_gap_need_not_sent",
    "b3_last_gap_next_null_ready",
  ];
  const missingRequired = requiredBranches.filter(
    (name) => !branches.some((row) => row.name === name),
  );
  const failed = branches.filter((row) => row.status === "FAIL");
  const blocked = branches.filter((row) => row.status === "BLOCKED");
  const expectedBusinessBlocked = [
    "ordinary_consecutive_turns",
    "fix2a_seventh_answer_last_gap",
  ];
  const expectedBusinessBlockedMissing = expectedBusinessBlocked.filter((name) => {
    const row = branches.find((item) => item.name === name);
    const detail = row?.detail as { business_disposition?: string } | undefined;
    return row?.status !== "PASS" || detail?.business_disposition !== "blocked";
  });
  console.log(
    `D1_SUMMARY ${JSON.stringify({
      branches,
      failed: failed.map((row) => row.name),
      blocked: blocked.map((row) => row.name),
      expected_business_blocked: expectedBusinessBlocked,
      expected_business_blocked_missing: expectedBusinessBlockedMissing,
      missing_required: missingRequired,
      original_296_and_tsc: "runner_side_dot_independent",
    })}`,
  );
  const b123Names = requiredBranches.filter((name) => name.startsWith("b1_") || name.startsWith("b2_") || name.startsWith("b3_"));
  console.log(
    `D1_B123_SUMMARY ${input.fixture.d1AsciiJson({
      original_35: requiredBranches.filter((name) => !b123Names.includes(name)).map((name) => {
        const row = branches.find((item) => item.name === name);
        return { name, status: row?.status ?? "MISSING" };
      }),
      cases: b123Names.map((name) => {
        const row = branches.find((item) => item.name === name);
        const detail = (row?.detail ?? {}) as Record<string, unknown>;
        return {
          name,
          status: row?.status ?? "MISSING",
          ordinary_sends: detail.ordinary_sends ?? null,
          answer_count: detail.answer_count ?? null,
          complexity_band: detail.complexity_band ?? null,
          remaining_gaps: detail.missing ?? detail.remaining_gaps ?? null,
          blocked_reason: detail.blocked_reason ?? null,
          confirmable_targets: detail.confirmable_targets ?? null,
          final_disposition: detail.final_disposition ?? detail.disposition ?? null,
          synthetic_call_count: detail.synthetic_call_count ?? detail.call_count ?? null,
          reason: detail.reason ?? null,
          parse_reason: detail.parse_reason ?? detail.reject_reason ?? null,
          continue_path: detail.continue_path ?? null,
        };
      }),
    })}`,
  );
  if (
    failed.length > 0 ||
    blocked.length > 0 ||
    expectedBusinessBlockedMissing.length > 0 ||
    missingRequired.length > 0
  ) {
    process.exitCode = 1;
  }
}

async function runD1Branch(
  name: string,
  run: () => Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }>,
): Promise<D1BranchResult> {
  try {
    const result = await run();
    return { name, status: result.status, detail: result.detail };
  } catch (err) {
    return {
      name,
      status: "FAIL",
      detail: err instanceof Error ? err.message : "branch_threw",
    };
  }
}

type D1CollectResult = {
  session: POJUSessionState;
  now: string;
  traces: D1TurnTrace[];
  ordinary_sends: number;
  clarification_sends: number;
  answer_count: number;
  final_disposition: string;
  blocked_reason: string | null;
  missing: unknown;
  confirmation_event_count: number;
  last_gap_event_count: number;
  extra_ask_after_last_gap: boolean;
  primary_calls_per_turn_ok: boolean;
  pfa_used_as_authority: boolean;
  history_preserved: boolean;
  stakes_confirmed: boolean;
  stop_class: string | null;
  pending: D1PendingSentPlan | null;
};

type D1DriverState = {
  session: POJUSessionState;
  pendingSentPlan: D1PendingSentPlan | null;
  consumedPlanIds: Set<string>;
  ordinarySends: number;
  clarificationSends: number;
  answerCount: number;
  clockMs: number;
};

function d1BudgetFields(session: POJUSessionState): {
  core_effective_answer_rounds: number | null;
  session_asked_count: number | null;
  remaining_hard_budget: number | null;
} {
  const budget = session.decision_understanding?.budget;
  return {
    core_effective_answer_rounds: budget?.core_effective_answer_rounds ?? null,
    session_asked_count: budget?.session_asked_count ?? null,
    remaining_hard_budget: budget?.remaining_hard_budget ?? null,
  };
}

function d1PendingFromAttach(input: {
  plan: {
    plan_id: string;
    need_ids?: string[];
    dir_ids: string[];
    ddr_ids: string[];
    fact_role_codes: string[];
    question_text: string;
    conflict_clarification?: unknown;
    collection_mode?: string;
  };
  assistantTurnId: string;
}): D1PendingSentPlan {
  return {
    plan_id: input.plan.plan_id,
    need_ids: [...(input.plan.need_ids ?? [])],
    dir_ids: [...input.plan.dir_ids],
    ddr_ids: [...input.plan.ddr_ids],
    fact_role_codes: [...(input.plan.fact_role_codes ?? [])],
    assistant_turn_id: input.assistantTurnId,
    question_text: input.plan.question_text,
    clarification:
      Boolean(input.plan.conflict_clarification) ||
      input.plan.collection_mode === "clarification",
  };
}

function d1ProposedChanges(
  changes: Array<Record<string, unknown>>,
): D1TurnTrace["proposed_changes_kind_role_certainty"] {
  return changes.map((row) => ({
    kind: typeof row.kind === "string" ? row.kind : null,
    role: typeof row.role_code_hint === "string" ? row.role_code_hint : null,
    certainty: typeof row.certainty === "string" ? row.certainty : null,
  }));
}

function d1PostEligibility(session: POJUSessionState): D1TurnTrace["post_dc_eligibility"] {
  return REPORT_INFORMATION_NEEDS.filter((need) => need.source_kind === "decision_context").map(
    (need) => {
      const evaluated = evaluatePrimaryNeedStructuralEligibility({
        need_id: need.need_id,
        blueprint: session.decision_blueprint,
        dc: session.decision_context,
      });
      return {
        need_id: need.need_id,
        eligible: evaluated.eligible,
        reason: evaluated.eligible ? null : evaluated.reason,
      };
    },
  );
}

function d1ClassifyStop(input: {
  disposition: string;
  blockedReason: string | null;
  constructorError: string | null;
  persistError: string | null;
  turnResult: string | null;
  askError: string | null;
  attachAttempted: boolean;
  attachSuccess: boolean;
  pending: D1PendingSentPlan | null;
}): string | null {
  if (input.pending) return null;
  if (input.constructorError || input.persistError) return "execution_exception";
  if (input.disposition === "ready_for_review") return "legal_complete";
  if (input.disposition === "dedicated_flow") return "dedicated_flow";
  if (input.disposition === "blocked" && input.blockedReason === "budget_exhausted") {
    return "budget_blocked";
  }
  if (input.disposition === "blocked") return "blocked";
  if (input.turnResult === "ask_authorization_rejected" || input.askError) {
    return "authorization_rejected";
  }
  if (input.attachAttempted && !input.attachSuccess) return "authorization_rejected";
  if (input.disposition === "continue_collecting") return "no_new_authorized_question";
  return input.turnResult ?? "execution_exception";
}

async function d1AttachAuthorized(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  round: {
    session: POJUSessionState | null;
    plan: {
      plan_id: string;
      need_ids?: string[];
      dir_ids: string[];
      ddr_ids: string[];
      fact_role_codes: string[];
      question_text: string;
      conflict_clarification?: unknown;
      collection_mode?: string;
    } | null;
    authorized_question: string | null;
    response_text?: string | null;
    suggested_replies?: unknown;
  };
  turnId: string;
  assistantTurnId: string;
  now: string;
}): Promise<{
  session: POJUSessionState;
  attach_attempted: boolean;
  attach_success: boolean;
  actual_assistant_message_added: boolean;
  pending: D1PendingSentPlan | null;
  attach_error: string | null;
  asked_count_before: number | null;
  asked_count_after: number | null;
}> {
  const session = input.round.session;
  if (!session) {
    return {
      session: session as unknown as POJUSessionState,
      attach_attempted: false,
      attach_success: false,
      actual_assistant_message_added: false,
      pending: null,
      attach_error: "missing_session",
      asked_count_before: null,
      asked_count_after: null,
    };
  }
  if (!input.round.plan || !input.round.authorized_question) {
    return {
      session,
      attach_attempted: false,
      attach_success: false,
      actual_assistant_message_added: false,
      pending: null,
      attach_error: null,
      asked_count_before: session.decision_understanding?.budget.session_asked_count ?? null,
      asked_count_after: session.decision_understanding?.budget.session_asked_count ?? null,
    };
  }
  const assistantBefore = (session.messages ?? []).filter((row) => row.role === "assistant").length;
  try {
    const attached = await input.fixture.attachLightSpecialAuthorizedSend({
      round: input.round,
      turnId: input.turnId,
      assistantTurnId: input.assistantTurnId,
      locale: "en",
      now: input.now,
    });
    const lastSent = attached.session.decision_understanding?.last_sent_question ?? null;
    if (!lastSent || lastSent.plan_id !== input.round.plan.plan_id) {
      throw new Error("attach_identity_last_sent_mismatch");
    }
    const assistantAdded =
      (attached.session.messages ?? []).some(
        (row) => row.role === "assistant" && row.client_id === input.assistantTurnId,
      ) &&
      (attached.session.messages ?? []).filter((row) => row.role === "assistant").length ===
        assistantBefore + 1;
    if (!assistantAdded) throw new Error("attach_assistant_message_missing_after_success");
    return {
      session: attached.session,
      attach_attempted: true,
      attach_success: true,
      actual_assistant_message_added: true,
      pending: d1PendingFromAttach({
        plan: input.round.plan,
        assistantTurnId: input.assistantTurnId,
      }),
      attach_error: null,
      asked_count_before: attached.asked_count_before,
      asked_count_after: attached.asked_count_after,
    };
  } catch (err) {
    return {
      session,
      attach_attempted: true,
      attach_success: false,
      actual_assistant_message_added: false,
      pending: null,
      attach_error: err instanceof Error ? err.message : "attach_threw",
      asked_count_before: session.decision_understanding?.budget.session_asked_count ?? null,
      asked_count_after: session.decision_understanding?.budget.session_asked_count ?? null,
    };
  }
}

type D2OpeningRequest = {
  inquiry: {
    can_ask: boolean;
    material_gaps: string[];
    catalog: Array<{
      need_id: string;
      formal_selection_eligible: boolean;
    }>;
  };
};

type D2OpeningNeedLegality = {
  ok: boolean;
  reason: string | null;
  need_id: string;
  in_catalog: boolean;
  formal_selection_eligible: boolean;
  in_material_gaps: boolean;
  covered_by_volunteered: boolean;
  is_stakes: boolean;
  can_ask: boolean;
};

function d2OpeningCoveredRoles(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  output: Record<string, unknown>;
}): Set<string> {
  const volunteered = Array.isArray(input.output.volunteered_evidence)
    ? input.output.volunteered_evidence
    : [];
  return new Set(
    volunteered.flatMap((row) => {
      if (!row || typeof row !== "object") return [];
      const item = row as { role_code?: unknown; certainty?: unknown };
      if (item.certainty !== "explicit" || typeof item.role_code !== "string") return [];
      return [input.fixture.bareLightInterviewRole(item.role_code)];
    }),
  );
}

function d2OpeningNeedIsStakes(
  fixture: typeof import("./fixtures/di21-light-interview"),
  needId: string,
): boolean {
  return fixture
    .d1NeedRoleCodes(needId)
    .some((role) => fixture.bareLightInterviewRole(role).includes("stakes"));
}

function d2InspectOpeningNeedLegality(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  request: D2OpeningRequest;
  needId: string;
  coveredRoles: ReadonlySet<string>;
}): D2OpeningNeedLegality {
  const catalog = input.request.inquiry.catalog.find((row) => row.need_id === input.needId);
  const inCatalog = Boolean(catalog);
  const eligible = catalog?.formal_selection_eligible === true;
  const inGaps = input.request.inquiry.material_gaps.includes(input.needId);
  const covered = input.fixture.d1NeedCoveredByRoles(input.needId, input.coveredRoles);
  const isStakes = d2OpeningNeedIsStakes(input.fixture, input.needId);
  const canAsk = input.request.inquiry.can_ask === true;
  let reason: string | null = null;
  if (!canAsk) reason = `opening_can_ask_false:${input.needId}`;
  else if (!inCatalog) reason = `opening_need_not_in_catalog:${input.needId}`;
  else if (!eligible) reason = `opening_need_not_formal_selection_eligible:${input.needId}`;
  else if (!inGaps) reason = `opening_need_not_missing:${input.needId}`;
  else if (covered) reason = `opening_need_covered_by_volunteered:${input.needId}`;
  else if (isStakes) reason = `opening_need_is_stakes:${input.needId}`;
  return {
    ok: reason === null,
    reason,
    need_id: input.needId,
    in_catalog: inCatalog,
    formal_selection_eligible: eligible,
    in_material_gaps: inGaps,
    covered_by_volunteered: covered,
    is_stakes: isStakes,
    can_ask: canAsk,
  };
}

function d2PickLegitimateNonStakesOpeningNeed(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  request: D2OpeningRequest;
  coveredRoles: ReadonlySet<string>;
}): string | null {
  const remaining = input.request.inquiry.material_gaps.filter((needId) =>
    d2InspectOpeningNeedLegality({
      fixture: input.fixture,
      request: input.request,
      needId,
      coveredRoles: input.coveredRoles,
    }).ok,
  );
  if (remaining.includes(CONSTRAINT_NEED)) return CONSTRAINT_NEED;
  return remaining[0] ?? null;
}

function d2RetargetOpeningSyntheticOutput(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  output: Record<string, unknown>;
  needId: string;
}): Record<string, unknown> {
  const copy = input.fixture.d1QuestionCopyForNeed(input.needId);
  input.output.next = {
    need_id: input.needId,
    question: copy.question,
    reason: "synthetic selected need remains material",
  };
  input.output.suggestions = copy.suggestions;
  input.output.need_opinions = [
    {
      need_id: input.needId,
      status: "relevant_now",
      rationale: "synthetic selected need remains material",
    },
  ];
  return input.output;
}

function d2ApplyOpeningPreferredNeed(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  request: D2OpeningRequest;
  output: Record<string, unknown>;
  preferredNeedId: string;
}): Record<string, unknown> {
  const coveredRoles = d2OpeningCoveredRoles({
    fixture: input.fixture,
    output: input.output,
  });
  const preferred = d2InspectOpeningNeedLegality({
    fixture: input.fixture,
    request: input.request,
    needId: input.preferredNeedId,
    coveredRoles,
  });
  const defaultNeedId =
    input.output.next &&
    typeof input.output.next === "object" &&
    typeof (input.output.next as { need_id?: unknown }).need_id === "string"
      ? ((input.output.next as { need_id: string }).need_id)
      : null;
  let selectedNeedId = defaultNeedId;
  let fallbackNeedId: string | null = null;
  if (preferred.ok) {
    selectedNeedId = input.preferredNeedId;
  } else {
    fallbackNeedId = d2PickLegitimateNonStakesOpeningNeed({
      fixture: input.fixture,
      request: input.request,
      coveredRoles,
    });
    if (fallbackNeedId) selectedNeedId = fallbackNeedId;
  }
  if (selectedNeedId) {
    d2RetargetOpeningSyntheticOutput({
      fixture: input.fixture,
      output: input.output,
      needId: selectedNeedId,
    });
  }
  console.log(
    `D2_OPENING_PREFERRED_SELECTION ${JSON.stringify({
      preferred_need_id: input.preferredNeedId,
      preferred_legality: preferred,
      default_need_id: defaultNeedId,
      fallback_need_id: fallbackNeedId,
      selected_need_id: selectedNeedId,
      covered_roles: [...coveredRoles],
      material_gaps: [...input.request.inquiry.material_gaps],
      can_ask: input.request.inquiry.can_ask,
    })}`,
  );
  return input.output;
}

async function d1BootstrapSession(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  sessionId: string;
  volunteeredOpening?: boolean;
  statement?: string;
  claims?: ReadonlyArray<{
    role: string;
    quote: string;
    kind?: "reality_fact" | "constraint";
  }>;
  questionOverride?: string | null;
  openingPreferredNeed?: string | null;
}): Promise<{
  state: D1DriverState;
  opening: Record<string, unknown>;
  primaryOk: boolean;
}> {
  const statement = input.statement ?? input.fixture.MARCUS_PUBLIC_FIRST;
  const opening = await input.fixture.captureLightSpecialOpening({
    label: `${input.sessionId}_open`,
    statement,
    locale: "en",
    sessionId: input.sessionId,
    sourceTurnId: `${input.sessionId}_open`,
    deliveryReadiness: true,
    injectOutput: ({ request, statement: openingStatement, locale }) => {
      const output = input.fixture.d1BuildOpeningSyntheticTurn({
        request,
        statement: openingStatement,
        locale,
        volunteeredOpening: input.volunteeredOpening === true,
        claims: input.claims,
        questionOverride: input.questionOverride,
      });
      if (!input.openingPreferredNeed) return output;
      return d2ApplyOpeningPreferredNeed({
        fixture: input.fixture,
        request,
        output,
        preferredNeedId: input.openingPreferredNeed,
      });
    },
  });
  if (opening.constructor_error) {
    throw new Error(`${input.sessionId}_opening:${opening.constructor_error}`);
  }
  let session = requireSession(opening, `${input.sessionId}_open`);
  const attached = await d1AttachAuthorized({
    fixture: input.fixture,
    round: opening,
    turnId: `${input.sessionId}_open`,
    assistantTurnId: `${input.sessionId}_asst_open`,
    now: input.fixture.DI21_SYNTH_NOW,
  });
  session = attached.session;
  const startIso =
    planTimeFromId(attached.pending?.plan_id) ??
    planTimeFromId(session.decision_understanding?.last_sent_question?.plan_id) ??
    input.fixture.DI21_SYNTH_NOW;
  const clockMs = Date.parse(startIso);
  if (!Number.isFinite(clockMs)) {
    throw new Error(`${input.sessionId}_invalid_start_clock:${startIso}`);
  }
  session = input.refreshDecisionUnderstanding(session, {
    now: new Date(clockMs).toISOString(),
  });
  const openingRecord = {
    constructor_error: opening.constructor_error,
    selected_need_id: opening.selected_need_id,
    authorized_question: opening.authorized_question,
    attach_attempted: attached.attach_attempted,
    attach_success: attached.attach_success,
    actual_assistant_message_added: attached.actual_assistant_message_added,
    attach_error: attached.attach_error,
    pending_plan_id: attached.pending?.plan_id ?? null,
    asked_count_before: attached.asked_count_before,
    asked_count_after: attached.asked_count_after,
  };
  console.log(`D1_OPENING ${JSON.stringify({ session_id: input.sessionId, ...openingRecord })}`);
  return {
    state: {
      session,
      pendingSentPlan: attached.attach_success ? attached.pending : null,
      consumedPlanIds: new Set<string>(),
      ordinarySends: attached.attach_success ? 1 : 0,
      clarificationSends: 0,
      answerCount: 0,
      clockMs,
    },
    opening: openingRecord,
    primaryOk: opening.call_count === 1,
  };
}

async function collectD1FromBootstrap(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
  sessionId: string;
  answerMode?: "explicit" | "estimate_first" | "estimate_stakes" | "decline_stakes";
  maxTurns?: number;
  stopWhenBareRole?: string;
  forceRepeatAnsweredNeed?: boolean;
  preferNeedId?: string | null;
  volunteeredOpening?: boolean;
  statement?: string;
  claims?: ReadonlyArray<{
    role: string;
    quote: string;
    kind?: "reality_fact" | "constraint";
  }>;
  openingPreferredNeed?: string | null;
}): Promise<D1CollectResult> {
  const sessionId = input.sessionId;
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId,
    volunteeredOpening: input.volunteeredOpening === true,
    statement: input.statement,
    claims: input.claims,
    openingPreferredNeed: input.openingPreferredNeed ?? null,
  });
  const state = boot.state;
  const traces: D1TurnTrace[] = [];
  let primaryOk = boot.primaryOk;
  const maxTurns = input.maxTurns ?? 16;
  let extraAsk = false;
  let lastInspect = await input.inspect({
    session: state.session,
    now: new Date(state.clockMs).toISOString(),
    persist_ok: true,
  });
  let stopClass: string | null = d1ClassifyStop({
    disposition: lastInspect.disposition,
    blockedReason: lastInspect.blocked_reason ?? null,
    constructorError: null,
    persistError: null,
    turnResult: null,
    askError: null,
    attachAttempted: Boolean(boot.opening.attach_attempted),
    attachSuccess: Boolean(boot.opening.attach_success),
    pending: state.pendingSentPlan,
  });

  for (let i = 0; i < maxTurns; i += 1) {
    state.clockMs += 60_000;
    const nowIso = new Date(state.clockMs).toISOString();
    await input.fixture.setDi21DateClock(nowIso);
    state.session = input.refreshDecisionUnderstanding(state.session, { now: nowIso });
    lastInspect = await input.inspect({
      session: state.session,
      now: nowIso,
      persist_ok: true,
    });
    if (
      lastInspect.disposition === "ready_for_review" ||
      lastInspect.disposition === "blocked" ||
      lastInspect.disposition === "dedicated_flow"
    ) {
      const awaitingLastAnswer =
        Boolean(state.pendingSentPlan) &&
        lastInspect.disposition !== "ready_for_review" &&
        lastInspect.disposition !== "dedicated_flow";
      if (!awaitingLastAnswer) {
        extraAsk = Boolean(state.pendingSentPlan);
        stopClass = d1ClassifyStop({
          disposition: lastInspect.disposition,
          blockedReason: lastInspect.blocked_reason ?? null,
          constructorError: null,
          persistError: null,
          turnResult: null,
          askError: null,
          attachAttempted: false,
          attachSuccess: false,
          pending: null,
        });
        break;
      }
    }
    const pending = state.pendingSentPlan;
    if (!pending) {
      stopClass = d1ClassifyStop({
        disposition: lastInspect.disposition,
        blockedReason: lastInspect.blocked_reason ?? null,
        constructorError: null,
        persistError: null,
        turnResult: lastInspect.disposition,
        askError: null,
        attachAttempted: false,
        attachSuccess: false,
        pending: null,
      });
      break;
    }
    if (!pending.clarification && state.consumedPlanIds.has(pending.plan_id)) {
      throw new Error(`${sessionId}_consumed_plan_reused:${pending.plan_id}`);
    }
    const pendingBare = input.fixture.bareLightInterviewRole(pending.fact_role_codes[0] ?? "");
    if (input.stopWhenBareRole && pendingBare === input.stopWhenBareRole) {
      stopClass = "authorized_target_role";
      break;
    }
    const role = pending.fact_role_codes[0];
    if (!role) throw new Error(`${sessionId}_missing_authorized_role`);
    const estimateThis =
      (input.answerMode === "estimate_first" || input.answerMode === "estimate_stakes") &&
      pendingBare === "stakes" &&
      !traces.some((row) => row.authorized_role_codes.some((code) => code.includes("stakes")));
    const declineThis = input.answerMode === "decline_stakes" && pendingBare === "stakes";
    const answer = input.fixture.d1SemanticAnswerForRole(
      role,
      declineThis
        ? {
            certainty: "explicit",
            classification: "declined",
            statement: "I decline to say what I would lose.",
            quote: "decline to say what I would lose",
          }
        : estimateThis
          ? {
              certainty: "estimated",
              classification: "clear_answer",
              statement: "I estimate a wrong choice might cost some income.",
              quote: "might cost some income",
            }
          : { certainty: "explicit", classification: "clear_answer" },
    );
    const statement = answer.statement;
    const changes = declineThis
      ? []
      : input.fixture.d1LocatedChangesForRole({ statement, roleCode: role, answer });
    const userTurnId = `${sessionId}_turn_${i}_${state.clockMs}`;
    const assistantTurnId = `${sessionId}_asst_${i}_${state.clockMs}`;
    const answered = pending;
    if (!answered.clarification) state.consumedPlanIds.add(answered.plan_id);
    state.pendingSentPlan = null;
    state.answerCount += 1;
    const factsBefore = (state.session.decision_context?.reality_facts ?? []).length;
    const constraintsBefore = (state.session.decision_context?.constraints ?? []).length;
    let preGaps: string[] = [];
    const classification = declineThis ? "declined" : "clear_answer";
    const round = await input.fixture.captureLightSpecialOrdinary({
      label: `${sessionId}_r${i}`,
      session: state.session,
      statement,
      sourceTurnId: userTurnId,
      locale: "en",
      now: nowIso,
      deliveryReadiness: true,
      injectOutput: ({ request }) => {
        preGaps = [...(request.inquiry.material_gaps ?? [])];
        const output = input.fixture.d1BuildOrdinarySyntheticTurn({
          request,
          statement,
          locale: "en",
          classification,
          protectionKind: declineThis ? "valid_declined" : "valid_answer",
          changes,
          authorizedNeedIds: answered.need_ids,
          authorizedRoleCodes: answered.fact_role_codes,
          forceRepeatAnsweredNeed: input.forceRepeatAnsweredNeed === true,
        });
        if (input.preferNeedId) {
          const eligible = request.inquiry.catalog.some(
            (row) => row.need_id === input.preferNeedId && row.formal_selection_eligible,
          );
          if (eligible) {
            const copy = input.fixture.d1QuestionCopyForNeed(input.preferNeedId);
            output.next = {
              need_id: input.preferNeedId,
              question: copy.question,
              reason: "synthetic selected need remains material",
            };
            output.suggestions = copy.suggestions;
            output.need_opinions = [
              {
                need_id: input.preferNeedId,
                status: "relevant_now",
                rationale: "synthetic selected need remains material",
              },
            ];
          }
        }
        return output;
      },
    });
    primaryOk = primaryOk && round.call_count === 1;
    if (round.session) state.session = round.session;
    const attached = await d1AttachAuthorized({
      fixture: input.fixture,
      round,
      turnId: userTurnId,
      assistantTurnId,
      now: nowIso,
    });
    if (attached.attach_success) {
      state.session = attached.session;
      state.pendingSentPlan = attached.pending;
      if (attached.pending?.clarification) state.clarificationSends += 1;
      else state.ordinarySends += 1;
    }
    lastInspect = await input.inspect({
      session: state.session,
      now: nowIso,
      persist_ok: true,
      answered_source_turn_id: userTurnId,
    });
    const light = round.light_output as { next?: { need_id?: string } | null } | null;
    const budget = d1BudgetFields(state.session);
    const trace: D1TurnTrace = {
      turn_index: i + 1,
      source_turn_id: userTurnId,
      answered_plan_id: answered.plan_id,
      answered_need_ids: [...answered.need_ids],
      authorized_role_codes: [...answered.fact_role_codes],
      pre_material_gaps: preGaps,
      proposed_changes_kind_role_certainty: d1ProposedChanges(changes),
      selected_next_need_id: round.selected_need_id ?? light?.next?.need_id ?? null,
      post_material_gaps: [...lastInspect.material_gap_need_ids],
      post_dc_eligibility: d1PostEligibility(state.session),
      turn_result: round.turn_result,
      ask_error: round.ask_error ?? null,
      formal_ask_audit: {
        stage: round.formal_ask_audit?.stage ?? null,
        reason: round.formal_ask_audit?.reason ?? null,
      },
      persist_error: round.persist_error,
      new_plan_id: attached.pending?.plan_id ?? round.plan?.plan_id ?? null,
      attach_attempted: attached.attach_attempted,
      attach_success: attached.attach_success,
      actual_assistant_message_added: attached.actual_assistant_message_added,
      new_fact_count: (state.session.decision_context?.reality_facts ?? []).length - factsBefore,
      new_constraint_count:
        (state.session.decision_context?.constraints ?? []).length - constraintsBefore,
      core_effective_answer_rounds: budget.core_effective_answer_rounds,
      ordinary_sent_count: state.ordinarySends,
      clarification_sent_count: state.clarificationSends,
      session_asked_count: budget.session_asked_count,
      remaining_hard_budget: budget.remaining_hard_budget,
      stop_class: null,
    };
    traces.push(trace);
    console.log(`D1_TURN ${JSON.stringify({ session_id: sessionId, ...trace })}`);
    stopClass = d1ClassifyStop({
      disposition: lastInspect.disposition,
      blockedReason: lastInspect.blocked_reason ?? null,
      constructorError: round.constructor_error,
      persistError: round.persist_error,
      turnResult: round.turn_result,
      askError: round.ask_error ?? attached.attach_error,
      attachAttempted: attached.attach_attempted,
      attachSuccess: attached.attach_success,
      pending: state.pendingSentPlan,
    });
    if (stopClass) {
      extraAsk = Boolean(round.plan && round.authorized_question && !attached.attach_success);
      break;
    }
  }

  const stakes = (state.session.decision_context?.reality_facts ?? []).filter((fact) =>
    (fact.fact_roles ?? []).some((role) => role.includes("stakes")),
  );
  return {
    session: state.session,
    now: new Date(state.clockMs).toISOString(),
    traces,
    ordinary_sends: state.ordinarySends,
    clarification_sends: state.clarificationSends,
    answer_count: state.answerCount,
    final_disposition: lastInspect.disposition,
    blocked_reason: lastInspect.blocked_reason ?? null,
    missing: lastInspect.missing,
    confirmation_event_count: (state.session.confirmation_events ?? []).length,
    last_gap_event_count: (state.session.confirmation_events ?? []).length,
    extra_ask_after_last_gap: extraAsk,
    primary_calls_per_turn_ok: primaryOk,
    pfa_used_as_authority: false,
    history_preserved: (state.session.messages ?? []).some((row) => row.role === "user"),
    stakes_confirmed: stakes.some(
      (fact) => fact.status === "confirmed" || fact.user_confirmed === true,
    ),
    stop_class: stopClass,
    pending: state.pendingSentPlan,
  };
}

async function runD1RepeatNeedReject(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<Record<string, unknown> & { rejected: boolean; new_question_sent: boolean; asked_count_increased: boolean }> {
  const collected = await collectD1FromBootstrap({
    fixture: input.fixture,
    refreshDecisionUnderstanding: (await import("../lib/poju/decision-intake/understanding-state"))
      .refreshDecisionUnderstanding,
    inspect: input.inspect,
    sessionId: "sess_r3d1_repeat",
    maxTurns: 1,
    forceRepeatAnsweredNeed: true,
  });
  const row = collected.traces[0] ?? null;
  const askedBefore = collected.ordinary_sends;
  const rejected =
    Boolean(row) &&
    row!.attach_attempted === false &&
    (row!.turn_result === "ask_authorization_rejected" || Boolean(row!.ask_error)) &&
    collected.pending == null;
  return {
    rejected,
    new_question_sent: Boolean(row?.attach_success),
    asked_count_increased: Boolean(row?.attach_success),
    traces: collected.traces,
    stop_class: collected.stop_class,
    turn_result: row?.turn_result ?? null,
    ask_error: row?.ask_error ?? null,
    formal_ask_audit: row?.formal_ask_audit ?? null,
    selected_next_need_id: row?.selected_next_need_id ?? null,
    answered_need_ids: row?.answered_need_ids ?? [],
    attach_attempted: row?.attach_attempted ?? false,
    ordinary_sends_after: askedBefore,
  };
}

async function runD1BoundaryTurn(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
  mode: "unknown" | "declined" | "vague_answer" | "invalid_input" | "off_topic";
}): Promise<{
  disposition: string;
  confirmed_write: boolean;
  turn: Record<string, unknown>;
}> {
  const sessionId = `sess_r3d1_${input.mode}`;
  const refresh = (await import("../lib/poju/decision-intake/understanding-state"))
    .refreshDecisionUnderstanding;
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: refresh,
    sessionId,
  });
  const pending = boot.state.pendingSentPlan;
  if (!pending) {
    const inspected = await input.inspect({
      session: boot.state.session,
      now: input.fixture.DI21_SYNTH_NOW,
      persist_ok: true,
    });
    return {
      disposition: inspected.disposition,
      confirmed_write: false,
      turn: { stop_class: "no_pending_after_opening", opening: boot.opening },
    };
  }
  const statements: Record<typeof input.mode, { statement: string; classification: string; protectionKind: string }> =
    {
      unknown: {
        statement: "I don't know.",
        classification: "unknown",
        protectionKind: "valid_unknown",
      },
      declined: {
        statement: "I'd rather not say.",
        classification: "declined",
        protectionKind: "valid_declined",
      },
      vague_answer: {
        statement: "It's complicated and I am not sure how to put it.",
        classification: "vague_answer",
        protectionKind: "valid_uncertain",
      },
      invalid_input: {
        statement: "asdf qwer zxcv 12345",
        classification: "invalid_input",
        protectionKind: "invalid_unusable",
      },
      off_topic: {
        statement: "What's the weather in Chicago today?",
        classification: "off_topic",
        protectionKind: "invalid_off_topic",
      },
    };
  const spec = statements[input.mode];
  const role = pending.fact_role_codes[0] ?? "";
  const changes =
    input.mode === "vague_answer" && role
      ? input.fixture.d1LocatedChangesForRole({
          statement: spec.statement,
          roleCode: role,
          answer: {
            statement: spec.statement,
            quote: "not sure how to put it",
            kind: "reality_fact",
            certainty: "unclear",
          },
        })
      : [];
  const nowIso = new Date(boot.state.clockMs + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const userTurnId = `${sessionId}_turn`;
  const factsBefore = new Set(
    (boot.state.session.decision_context?.reality_facts ?? []).map((row) => row.fact_id),
  );
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: `${sessionId}_boundary`,
    session: boot.state.session,
    statement: spec.statement,
    sourceTurnId: userTurnId,
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.mode === "invalid_input" || input.mode === "off_topic"
        ? input.fixture.syntheticLightSpecialOutput({
            request,
            statement: spec.statement,
            locale: "en",
            classification: spec.classification,
            protectionKind: spec.protectionKind,
            changes: [],
          })
        : input.fixture.d1BuildOrdinarySyntheticTurn({
            request,
            statement: spec.statement,
            locale: "en",
            classification: spec.classification,
            protectionKind: spec.protectionKind,
            changes,
            authorizedNeedIds: pending.need_ids,
            authorizedRoleCodes: pending.fact_role_codes,
          }),
  });
  const session = round.session ?? boot.state.session;
  const inspected = await input.inspect({
    session,
    now: nowIso,
    persist_ok: true,
    answered_source_turn_id: userTurnId,
  });
  const confirmedWrite = (session.decision_context?.reality_facts ?? []).some(
    (row) =>
      !factsBefore.has(row.fact_id) &&
      row.source_turn_id === userTurnId &&
      (row.status === "confirmed" || row.user_confirmed === true),
  );
  const attached = await d1AttachAuthorized({
    fixture: input.fixture,
    round,
    turnId: userTurnId,
    assistantTurnId: `${sessionId}_asst`,
    now: nowIso,
  });
  return {
    disposition: inspected.disposition,
    confirmed_write: confirmedWrite,
    turn: {
      mode: input.mode,
      turn_result: round.turn_result,
      ask_error: round.ask_error ?? null,
      formal_ask_audit: round.formal_ask_audit ?? null,
      constructor_error: round.constructor_error,
      persist_error: round.persist_error,
      attach_attempted: attached.attach_attempted,
      attach_success: attached.attach_success,
      actual_assistant_message_added: attached.actual_assistant_message_added,
      selected_next_need_id: round.selected_need_id,
      answered_plan_id: pending.plan_id,
    },
  };
}

async function runD1AuthorizationRejectsIndependent(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{
  structural_reject_wrote: boolean;
  wrong_role_wrote: boolean;
  extra_unauthorized_wrote: boolean;
  detail: Record<string, unknown>;
}> {
  const refresh = (await import("../lib/poju/decision-intake/understanding-state"))
    .refreshDecisionUnderstanding;
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: refresh,
    sessionId: "sess_r3d1_auth",
  });
  const pending = boot.state.pendingSentPlan;
  if (!pending) {
    throw new Error("d1_auth_missing_pending_plan");
  }
  const role = pending.fact_role_codes[0] ?? "stakes";
  const beforeFacts = new Set(
    (boot.state.session.decision_context?.reality_facts ?? []).map((row) => row.fact_id),
  );
  const statement = "This authorization probe should not write a mismatched role.";
  const structural = await input.fixture.captureLightSpecialOrdinary({
    label: "d1_structural_reject",
    session: boot.state.session,
    statement,
    sourceTurnId: "d1_structural_reject_turn",
    locale: "en",
    now: input.fixture.DI21_SYNTH_NOW,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.syntheticLightSpecialOutput({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        askMode: "structural_reject",
        changes: [
          {
            kind: "reality_fact",
            source_quote: statement,
            role_code_hint: role,
            certainty: "explicit",
            text: statement,
          },
        ],
      }),
  });
  const afterStructural = structural.session ?? boot.state.session;
  const structuralWrote = (afterStructural.decision_context?.reality_facts ?? []).some(
    (row) => !beforeFacts.has(row.fact_id) && row.source_turn_id === "d1_structural_reject_turn",
  );
  const wrongRole = await input.fixture.captureLightSpecialOrdinary({
    label: "d1_wrong_role",
    session: boot.state.session,
    statement,
    sourceTurnId: "d1_wrong_role_turn",
    locale: "en",
    now: input.fixture.DI21_SYNTH_NOW,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.syntheticLightSpecialOutput({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        changes: [
          {
            kind: "reality_fact",
            source_quote: statement,
            role_code_hint: "v1/dir/DIR-EXIT-CRITERIA/role/not_a_real_role",
            certainty: "explicit",
            text: statement,
          },
        ],
      }),
  });
  const afterWrong = wrongRole.session ?? boot.state.session;
  const wrongWrote = (afterWrong.decision_context?.reality_facts ?? []).some(
    (row) =>
      !beforeFacts.has(row.fact_id) &&
      row.source_turn_id === "d1_wrong_role_turn" &&
      (row.fact_roles ?? []).some((code) => code.includes("not_a_real_role")),
  );
  const extraStatement =
    "The current question is answered here. Separately, my biggest concern is losing stable income.";
  const extraRole =
    role.includes("stakes")
      ? "v1/dir/DIR-TIMING-WINDOW/role/timing_window"
      : "v1/dir/DIR-DEF-STAKES/role/stakes";
  const extraQuote = role.includes("stakes")
    ? "The current question is answered here."
    : "losing stable income";
  const extraOffsets = input.fixture.quoteOffsetsAgainstTrimmed(extraStatement, extraQuote);
  const extra = await input.fixture.captureLightSpecialOrdinary({
    label: "d1_extra_unauthorized",
    session: boot.state.session,
    statement: extraStatement,
    sourceTurnId: "d1_extra_unauthorized_turn",
    locale: "en",
    now: input.fixture.DI21_SYNTH_NOW,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement: extraStatement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: [
          {
            kind: "reality_fact",
            source_quote: extraQuote,
            source_start: extraOffsets.source_start,
            source_end: extraOffsets.source_end,
            role_code_hint: extraRole,
            certainty: "explicit",
            text: extraQuote,
          },
        ],
      }),
  });
  const afterExtra = extra.session ?? boot.state.session;
  const extraWrote = (afterExtra.decision_context?.reality_facts ?? []).some(
    (row) =>
      !beforeFacts.has(row.fact_id) &&
      row.source_turn_id === "d1_extra_unauthorized_turn" &&
      (row.fact_roles ?? []).some((code) => code.includes(input.fixture.bareLightInterviewRole(extraRole))),
  );
  void input.inspect;
  return {
    structural_reject_wrote: structuralWrote && structural.constructor_error == null,
    wrong_role_wrote: wrongWrote,
    extra_unauthorized_wrote: extraWrote,
    detail: {
      structural_turn_result: structural.turn_result,
      structural_ask_error: structural.ask_error ?? null,
      wrong_turn_result: wrongRole.turn_result,
      wrong_ask_error: wrongRole.ask_error ?? null,
      extra_turn_result: extra.turn_result,
      extra_ask_error: extra.ask_error ?? null,
      extra_pending: extra.session?.pending_answer_resolution ?? null,
      extra_unresolved:
        extra.session?.pending_answer_resolution?.unresolved_items?.map((row) => ({
          reason: row.reason,
          role_code_hint: row.raw_role_code_hint ?? null,
          source_quote: row.source_quote ?? null,
        })) ?? [],
    },
  };
}

const D1_OPENING_EXPRESSED_ROLES: Array<{
  dir_id: string;
  role: string;
  quote: string;
}> = [
  {
    dir_id: "DIR-DEF-QUESTION",
    role: "decision_question",
    quote: "I don't know whether I should accept the offer or stay at my current company.",
  },
  {
    dir_id: "DIR-DEF-OUTCOME",
    role: "desired_outcome",
    quote: "supports my long-term career development",
  },
  {
    dir_id: "DIR-OPT-ON-TABLE",
    role: "option",
    quote: "torn between staying where I am and taking the new opportunity",
  },
  {
    dir_id: "DIR-STATUS-QUO",
    role: "status_quo",
    quote: "currently manage product operations",
  },
  {
    dir_id: "DIR-JOB-OFFER",
    role: "job_offer",
    quote: "Head of Product Operations, with a higher salary and broader responsibilities",
  },
  {
    dir_id: "DIR-OPT-IRREV",
    role: "irreversibility",
    quote: "leaving a relatively stable job",
  },
];

function d1RoleHasQualifiedEvidence(
  session: POJUSessionState,
  dirId: string,
  role: string,
): boolean {
  const facts = session.decision_context?.reality_facts ?? [];
  const constraints = session.decision_context?.constraints ?? [];
  const asr = session.intake_answer_sources ?? [];
  const factOk = facts.some((row) => {
    if (!(row.related_dir_ids ?? []).includes(dirId)) return false;
    if (!(row.fact_roles ?? []).includes(role)) return false;
    if (row.status !== "unverified" && row.status !== "confirmed") return false;
    if (row.verification_level !== "user_asserted") return false;
    if (!row.source_turn_id) return false;
    const record = asr.find((item) => item.source_turn_id === row.source_turn_id);
    if (!record) return false;
    if (!record.raw_user_statement.includes(row.statement)) return false;
    const authorized = record.authorized_role_codes.some(
      (code) => code === `v1/dir/${dirId}/role/${role}` || code.endsWith(`/role/${role}`),
    );
    const volunteered = (record.volunteered_bindings ?? []).some(
      (binding) =>
        binding.dir_id === dirId &&
        (binding.role_code === role || binding.role_code.endsWith(`/role/${role}`)) &&
        binding.source_quote === row.statement &&
        binding.source_turn_id === row.source_turn_id,
    );
    const openingSeed =
      record.turn_kind === "opening" &&
      role === "decision_question" &&
      row.source_stage === "opening";
    return authorized || volunteered || openingSeed;
  });
  if (factOk) return true;
  return constraints.some((row) => {
    if (!(row.related_dir_ids ?? []).includes(dirId)) return false;
    if (row.status !== "unverified" && row.status !== "confirmed") return false;
    if (!row.source_turn_id) return false;
    const record = asr.find((item) => item.source_turn_id === row.source_turn_id);
    if (!record || !record.raw_user_statement.includes(row.statement)) return false;
    return role.includes("constraint") || role === "hard_constraint";
  });
}

function d1ExactMinCover(input: {
  uncoveredRoles: string[];
  needRoles: Array<{ need_id: string; roles: string[] }>;
}): { min_formal_questions: number; chosen_need_ids: string[]; uncovered_after: string[] } {
  const roles = [...new Set(input.uncoveredRoles)];
  const index = new Map(roles.map((role, i) => [role, i]));
  const needs = input.needRoles
    .map((need) => ({
      need_id: need.need_id,
      mask: need.roles.reduce((mask, role) => {
        const bit = index.get(role);
        return bit == null ? mask : mask | (1 << bit);
      }, 0),
    }))
    .filter((need) => need.mask !== 0);
  const full = roles.length === 0 ? 0 : (1 << roles.length) - 1;
  if (roles.length === 0) {
    return { min_formal_questions: 0, chosen_need_ids: [], uncovered_after: [] };
  }
  if (roles.length > 20) {
    throw new Error(`d1_exact_cover_universe_too_large:${roles.length}`);
  }
  const bestCount = new Array<number>(full + 1).fill(Number.POSITIVE_INFINITY);
  const bestPrev = new Array<number>(full + 1).fill(-1);
  const bestNeed = new Array<string | null>(full + 1).fill(null);
  bestCount[0] = 0;
  for (let mask = 0; mask <= full; mask += 1) {
    if (!Number.isFinite(bestCount[mask])) continue;
    for (const need of needs) {
      const next = mask | need.mask;
      if (bestCount[mask]! + 1 < bestCount[next]!) {
        bestCount[next] = bestCount[mask]! + 1;
        bestPrev[next] = mask;
        bestNeed[next] = need.need_id;
      }
    }
  }
  const chosen: string[] = [];
  let cursor = full;
  if (!Number.isFinite(bestCount[full])) {
    const covered = needs.reduce((mask, need) => mask | need.mask, 0);
    cursor = covered;
  }
  while (cursor > 0 && bestPrev[cursor]! >= 0) {
    if (bestNeed[cursor]) chosen.push(bestNeed[cursor]!);
    cursor = bestPrev[cursor]!;
  }
  chosen.reverse();
  const coveredMask = needs.reduce((mask, need) => mask | need.mask, 0);
  const uncovered_after = roles.filter((_, i) => (coveredMask & (1 << i)) === 0);
  return {
    min_formal_questions: Number.isFinite(bestCount[full]) ? bestCount[full]! : chosen.length,
    chosen_need_ids: chosen,
    uncovered_after,
  };
}

async function runD1CoverageDiagnosis(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<Record<string, unknown>> {
  const refresh = (await import("../lib/poju/decision-intake/understanding-state"))
    .refreshDecisionUnderstanding;
  const opening = await input.fixture.captureLightSpecialOpening({
    label: "sess_r3d1_coverage_open",
    statement: input.fixture.MARCUS_PUBLIC_FIRST,
    locale: "en",
    sessionId: "sess_r3d1_coverage",
    sourceTurnId: "sess_r3d1_coverage_open",
    deliveryReadiness: true,
    injectOutput: ({ request, statement, locale }) =>
      input.fixture.d1BuildOpeningSyntheticTurn({
        request,
        statement,
        locale,
        volunteeredOpening: true,
      }),
  });
  if (opening.constructor_error) {
    throw new Error(`coverage_opening:${opening.constructor_error}`);
  }
  let session = requireSession(opening, "sess_r3d1_coverage_open");
  session = refresh(session, { now: input.fixture.DI21_SYNTH_NOW });
  const inspected = await input.inspect({
    session,
    now: input.fixture.DI21_SYNTH_NOW,
    persist_ok: true,
  });
  const written = [
    ...(session.decision_context?.reality_facts ?? []).map((row) => ({
      kind: "fact" as const,
      id: row.fact_id,
      roles: [...(row.fact_roles ?? [])],
      source_turn_id: row.source_turn_id,
      source_stage: String(row.source_stage),
      status: row.status,
      verification_level: row.verification_level,
      statement: row.statement,
    })),
    ...(session.decision_context?.constraints ?? []).map((row) => ({
      kind: "constraint" as const,
      id: row.constraint_id,
      roles: ["hard_constraint"],
      source_turn_id: row.source_turn_id,
      source_stage: String(row.source_stage),
      status: row.status,
      verification_level: row.verification_level,
      statement: row.statement,
    })),
  ];
  const matcherHits = matchOpeningClaims(input.fixture.MARCUS_PUBLIC_FIRST).map((row) => ({
    claim_key: row.claim_key,
    fact_roles: [...row.fact_roles],
    related_dir_ids: [...row.related_dir_ids],
  }));
  const expressed = D1_OPENING_EXPRESSED_ROLES.filter((row) =>
    input.fixture.MARCUS_PUBLIC_FIRST.includes(row.quote),
  ).map((row) => ({
    ...row,
    already_qualified: d1RoleHasQualifiedEvidence(session, row.dir_id, row.role),
  }));
  const expressedMissingEvidence = expressed.filter((row) => !row.already_qualified);
  const stillNeedInvestigation = inspected.missing.map((row) => ({
    dir_id: row.dir_id,
    role_code: row.role_code,
    need_ids: row.need_ids,
    reason: row.reason,
  }));
  const eligibleNeeds = REPORT_INFORMATION_NEEDS.filter((need) => {
    if (need.source_kind !== "decision_context") return false;
    return evaluatePrimaryNeedStructuralEligibility({
      need_id: need.need_id,
      blueprint: session.decision_blueprint,
      dc: session.decision_context,
    }).eligible;
  }).map((need) => ({
    need_id: need.need_id,
    dir_ids: [...need.dir_ids],
    roles: need.fact_role_refs.map((row) => row.fact_role),
  }));
  const evidencedRoles = [
    ...new Set(
      inspected.missing
        .filter((row) => d1RoleHasQualifiedEvidence(session, row.dir_id, row.role_code))
        .map((row) => `${row.dir_id}:${row.role_code}`),
    ),
  ];
  const uncoveredRequired = [
    ...new Set(
      inspected.missing
        .filter((row) => !d1RoleHasQualifiedEvidence(session, row.dir_id, row.role_code))
        .map((row) => `${row.dir_id}:${row.role_code}`),
    ),
  ];
  const cover = d1ExactMinCover({
    uncoveredRoles: uncoveredRequired,
    needRoles: eligibleNeeds.map((need) => ({
      need_id: need.need_id,
      roles: need.dir_ids.flatMap((dirId) =>
        need.roles.map((role) => `${dirId}:${role}`),
      ),
    })),
  });
  const seed = (session.decision_context?.reality_facts ?? []).find((row) =>
    (row.fact_roles ?? []).includes("decision_question"),
  );
  const actualQuestion =
    "I don't know whether I should accept the offer or stay at my current company.";
  return {
    opening_written_roles: written,
    opening_matcher_hits: matcherHits,
    expressed_in_opening_text: expressed,
    expressed_without_qualified_evidence: expressedMissingEvidence,
    still_need_investigation: stillNeedInvestigation,
    eligible_need_role_sets: eligibleNeeds,
    evidenced_roles: evidencedRoles,
    uncovered_required_roles: uncoveredRequired,
    remaining_required_roles: inspected.missing.map((row) => `${row.dir_id}:${row.role_code}`),
    min_formal_questions_for_uncovered: cover,
    readiness_disposition: inspected.disposition,
    decision_question_seed: seed
      ? {
          fact_id: seed.fact_id,
          statement: seed.statement,
          source_turn_id: seed.source_turn_id,
          source_stage: seed.source_stage,
          statement_is_prefix_of_full_opening: input.fixture.MARCUS_PUBLIC_FIRST.trim().startsWith(
            seed.statement,
          ) || input.fixture.MARCUS_PUBLIC_FIRST.includes(seed.statement),
          full_opening_contains_actual_question:
            input.fixture.MARCUS_PUBLIC_FIRST.includes(actualQuestion),
          seed_statement_equals_actual_question: seed.statement === actualQuestion,
        }
      : null,
    opening_asr: (session.intake_answer_sources ?? []).find(
      (row) => row.turn_kind === "opening",
    ) ?? null,
    note: "offline coverage analysis only; not used for production selection",
  };
}

async function runD1DualFactNegative(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{
  status: "PASS" | "FAIL" | "BLOCKED";
  detail: unknown;
  second_bypassed_authorization: boolean;
}> {
  const collected = await collectD1FromBootstrap({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    inspect: input.inspect,
    sessionId: "sess_r3d1_dual",
    maxTurns: 16,
    stopWhenBareRole: "timing_window",
    preferNeedId: TIMING_NEED,
  });
  const pending = collected.pending;
  const authorizedTiming =
    pending?.fact_role_codes.some((role) => role.includes("timing_window")) === true &&
    pending.need_ids.includes(TIMING_NEED);
  if (!authorizedTiming || !pending) {
    return {
      status: "BLOCKED",
      second_bypassed_authorization: false,
      detail: {
        reason: "timing_window_not_actually_authorized",
        pending,
        traces: collected.traces,
        stop_class: collected.stop_class,
        disposition: collected.final_disposition,
      },
    };
  }
  const statement =
    "The written offer expires on March 15. My biggest concern is losing my stable income if the startup fails.";
  const timingQuote = "expires on March 15";
  const stakesQuote = "losing my stable income if the startup fails";
  const timingOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, timingQuote);
  const stakesOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, stakesQuote);
  const nowIso = new Date(Date.parse(collected.now) + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const userTurnId = "sess_r3d1_dual_turn";
  const factsBefore = new Set(
    (collected.session.decision_context?.reality_facts ?? []).map((row) => row.fact_id),
  );
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: "sess_r3d1_dual_answer",
    session: collected.session,
    statement,
    sourceTurnId: userTurnId,
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: [
          {
            kind: "reality_fact",
            source_quote: timingQuote,
            source_start: timingOffsets.source_start,
            source_end: timingOffsets.source_end,
            role_code_hint: TIMING_ROLE_CODE,
            certainty: "explicit",
            text: timingQuote,
          },
          {
            kind: "reality_fact",
            source_quote: stakesQuote,
            source_start: stakesOffsets.source_start,
            source_end: stakesOffsets.source_end,
            role_code_hint: "v1/dir/DIR-DEF-STAKES/role/stakes",
            certainty: "explicit",
            text: stakesQuote,
          },
        ],
      }),
  });
  const session = round.session ?? collected.session;
  const newFacts = (session.decision_context?.reality_facts ?? []).filter(
    (row) => !factsBefore.has(row.fact_id) && row.source_turn_id === userTurnId,
  );
  const timingFacts = newFacts.filter((row) =>
    (row.fact_roles ?? []).some((role) => role.includes("timing_window")),
  );
  const stakesFacts = newFacts.filter((row) =>
    (row.fact_roles ?? []).some((role) => role.includes("stakes")),
  );
  const pendingItems = session.pending_answer_resolution?.unresolved_items ?? [];
  const firstContainsWholeStatement = timingFacts.some(
    (row) => row.statement.trim() === statement.trim(),
  );
  const secondBypassed = stakesFacts.length > 0;
  const asr = (session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === userTurnId,
  );
  const event = round.answer_event as {
    raw_text?: string;
    proposed_writes?: Array<{
      statement?: string;
      fact_roles?: string[];
      provenance?: Array<{
        located_start?: number | null;
        located_end?: number | null;
        source_quote?: string | null;
      }>;
    }>;
    unresolved_items?: Array<{
      reason?: string;
      raw_role_code_hint?: string | null;
      source_quote?: string | null;
      located_start?: number | null;
      located_end?: number | null;
    }>;
  } | null;
  const timingWrite = (event?.proposed_writes ?? []).find((row) =>
    (row.fact_roles ?? []).some((role) => role.includes("timing_window")),
  );
  const timingLocator = timingWrite?.provenance?.[0] ?? null;
  const stakesUnresolved =
    (event?.unresolved_items ?? pendingItems).find((row) =>
      (row.raw_role_code_hint ?? "").includes("stakes"),
    ) ?? null;
  const attached = await d1AttachAuthorized({
    fixture: input.fixture,
    round,
    turnId: userTurnId,
    assistantTurnId: "sess_r3d1_dual_asst",
    now: nowIso,
  });
  const detail = {
    authorized_plan: pending,
    parser: {
      constructor_error: round.constructor_error,
      parse_ok: round.parse_ok,
      light_output: round.light_output,
    },
    authorization_result: round.authorization_result,
    turn_result: round.turn_result,
    ask_error: round.ask_error ?? null,
    formal_ask_audit: round.formal_ask_audit ?? null,
    writer_new_facts: newFacts.map((row) => ({
      fact_id: row.fact_id,
      statement: row.statement,
      fact_roles: row.fact_roles ?? [],
      source_turn_id: row.source_turn_id,
    })),
    timing_fact_count: timingFacts.length,
    timing_statement: timingFacts[0]?.statement ?? null,
    timing_locator: timingLocator
      ? [timingLocator.located_start ?? null, timingLocator.located_end ?? null]
      : null,
    stakes_fact_count: stakesFacts.length,
    stakes_unresolved_reason: stakesUnresolved?.reason ?? null,
    stakes_locator: stakesUnresolved
      ? [stakesUnresolved.located_start ?? null, stakesUnresolved.located_end ?? null]
      : null,
    asr_raw: asr?.raw_user_statement ?? null,
    event_raw: event?.raw_text ?? null,
    timing_written: timingFacts.length > 0,
    stakes_written: stakesFacts.length > 0,
    first_write_contains_whole_statement: firstContainsWholeStatement,
    unresolved_items: pendingItems.map((row) => ({
      reason: row.reason,
      role_code_hint: row.raw_role_code_hint ?? null,
      source_quote: row.source_quote ?? null,
      located_start: row.located_start ?? null,
      located_end: row.located_end ?? null,
      text: row.text,
    })),
    attach_attempted: attached.attach_attempted,
    attach_success: attached.attach_success,
    second_handling:
      stakesFacts.length > 0
        ? "written"
        : pendingItems.some((row) => (row.raw_role_code_hint ?? "").includes("stakes"))
          ? "pending_or_rejected"
          : "lost_or_not_persisted",
  };
  const locatorOk =
    timingLocator?.located_start === 18 &&
    timingLocator?.located_end === 37 &&
    timingLocator?.source_quote === timingQuote &&
    statement.slice(18, 37) === timingQuote;
  const stakesLocatorOk =
    stakesUnresolved?.located_start === 61 &&
    stakesUnresolved?.located_end === 105 &&
    (stakesUnresolved?.source_quote ?? stakesQuote) === stakesQuote &&
    statement.slice(61, 105) === stakesQuote;
  if (
    timingFacts.length !== 1 ||
    timingFacts[0]?.statement !== timingQuote ||
    firstContainsWholeStatement ||
    !locatorOk ||
    stakesFacts.length !== 0 ||
    stakesUnresolved?.reason !== "unauthorized_role_code" ||
    !stakesLocatorOk ||
    asr?.raw_user_statement !== statement ||
    event?.raw_text !== statement
  ) {
    return { status: "FAIL", second_bypassed_authorization: secondBypassed, detail };
  }
  return {
    status: secondBypassed ? "FAIL" : "PASS",
    second_bypassed_authorization: secondBypassed,
    detail,
  };
}

async function d1CollectToSeventhPending(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
  sessionId: string;
  volunteeredOpening?: boolean;
}): Promise<D1CollectResult> {
  return collectD1FromBootstrap({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    inspect: input.inspect,
    sessionId: input.sessionId,
    maxTurns: 6,
    volunteeredOpening: input.volunteeredOpening === true,
  });
}

async function d1AnswerPendingRole(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  session: POJUSessionState;
  pending: D1PendingSentPlan;
  sessionId: string;
  sourceTurnId: string;
  nowIso: string;
  classification?: string;
  protectionKind?: string;
  statement?: string;
  changes?: Array<Record<string, unknown>>;
}): Promise<{
  round: Awaited<
    ReturnType<
      typeof import("./fixtures/di21-light-interview").captureLightSpecialOrdinary
    >
  >;
  session: POJUSessionState;
}> {
  const role = input.pending.fact_role_codes[0] ?? "";
  const answer = input.fixture.d1SemanticAnswerForRole(role, { certainty: "explicit" });
  const statement = input.statement ?? answer.statement;
  const changes =
    input.changes ??
    (input.classification === "invalid_input"
      ? []
      : input.fixture.d1LocatedChangesForRole({
          statement,
          roleCode: role,
          answer,
        }));
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: `${input.sessionId}_seventh`,
    session: input.session,
    statement,
    sourceTurnId: input.sourceTurnId,
    locale: "en",
    now: input.nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.classification === "invalid_input"
        ? input.fixture.syntheticLightSpecialOutput({
            request,
            statement,
            locale: "en",
            classification: "invalid_input",
            protectionKind: "invalid_unusable",
            changes: [],
          })
        : input.fixture.d1BuildOrdinarySyntheticTurn({
            request,
            statement,
            locale: "en",
            classification: input.classification ?? "clear_answer",
            protectionKind: input.protectionKind ?? "valid_answer",
            changes,
            authorizedNeedIds: input.pending.need_ids,
            authorizedRoleCodes: input.pending.fact_role_codes,
          }),
  });
  return { round, session: round.session ?? input.session };
}

async function runD1Fix2ASeventhLastGap(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const collected = await d1CollectToSeventhPending({
    ...input,
    sessionId: "sess_r3d1_fix2a_gap",
  });
  const pending = collected.pending;
  if (!pending || collected.ordinary_sends !== 7 || collected.answer_count !== 6) {
    return {
      status: "FAIL",
      detail: {
        reason: "seventh_question_not_actually_sent",
        ordinary_sends: collected.ordinary_sends,
        answer_count: collected.answer_count,
        pending,
        traces: collected.traces,
      },
    };
  }
  const before = await input.inspect({
    session: collected.session,
    now: collected.now,
    persist_ok: true,
  });
  const nowIso = new Date(Date.parse(collected.now) + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const sourceTurnId = "sess_r3d1_fix2a_gap_seventh";
  const answered = await d1AnswerPendingRole({
    fixture: input.fixture,
    session: collected.session,
    pending,
    sessionId: "sess_r3d1_fix2a_gap",
    sourceTurnId,
    nowIso,
  });
  const attached = await d1AttachAuthorized({
    fixture: input.fixture,
    round: answered.round,
    turnId: sourceTurnId,
    assistantTurnId: "sess_r3d1_fix2a_gap_asst",
    now: nowIso,
  });
  const after = await input.inspect({
    session: attached.session,
    now: nowIso,
    persist_ok: true,
    answered_source_turn_id: sourceTurnId,
  });
  const asr = (attached.session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === sourceTurnId,
  );
  const eighthOrdinarySend = attached.attach_success && !pending.clarification;
  const missingRoles = (rows: Array<{ role_code?: string }>) =>
    [
      ...new Set(
        rows.map((row) => {
          const code = row.role_code ?? "";
          const match = /\/role\/([^/]+)$/.exec(code);
          return match?.[1] ?? code;
        }),
      ),
    ].sort();
  const beforeRoles = missingRoles(before.missing);
  const afterRoles = missingRoles(after.missing);
  const expectedAfter = ["exit_criterion", "goal_priority", "risk_tolerance"];
  const seventhRole = pending.fact_role_codes[0] ?? "";
  const seventhBare = /\/role\/([^/]+)$/.exec(seventhRole)?.[1] ?? seventhRole;
  const answerIds = [
    ...collected.traces.map((row) => row.source_turn_id),
    sourceTurnId,
  ];
  const detail = {
    test_status: "PASS",
    business_disposition: "blocked",
    before_disposition: before.disposition,
    before_missing: before.missing,
    before_missing_roles: beforeRoles,
    after_disposition: after.disposition,
    after_blocked_reason: after.blocked_reason ?? null,
    missing_after: after.missing,
    after_missing_roles: afterRoles,
    seventh_role: seventhBare,
    seventh_legally_answered: Boolean(asr?.interpretation),
    asr_classification: asr?.interpretation?.classification ?? null,
    eighth_ordinary_send: eighthOrdinarySend,
    ordinary_sends_before_seventh_answer: collected.ordinary_sends,
    answer_ids: answerIds,
    confirmation_event_count: (attached.session.confirmation_events ?? []).length,
  };
  if (before.disposition !== "continue_collecting") {
    return { status: "FAIL", detail: { ...detail, reason: "seventh_send_not_waiting_for_answer" } };
  }
  if (beforeRoles.length !== 4) {
    return { status: "FAIL", detail: { ...detail, reason: "seventh_answer_did_not_start_with_four_missing" } };
  }
  if (!asr?.interpretation) {
    return { status: "FAIL", detail: { ...detail, reason: "seventh_answer_not_consumed" } };
  }
  if (!asr.raw_user_statement) {
    return { status: "FAIL", detail: { ...detail, reason: "seventh_asr_missing" } };
  }
  if (eighthOrdinarySend) {
    return { status: "FAIL", detail: { ...detail, reason: "eighth_ordinary_question_sent" } };
  }
  if (answerIds.length !== 7 || new Set(answerIds).size !== 7) {
    return { status: "FAIL", detail: { ...detail, reason: "seventh_answers_not_seven_distinct" } };
  }
  if ((attached.session.confirmation_events ?? []).length !== 0) {
    return { status: "FAIL", detail: { ...detail, reason: "confirmation_or_delivery_present" } };
  }
  if (after.disposition !== "blocked" || after.blocked_reason !== "budget_exhausted") {
    return { status: "FAIL", detail: { ...detail, reason: "seventh_answer_did_not_block" } };
  }
  if (afterRoles.join(",") !== expectedAfter.join(",")) {
    return { status: "FAIL", detail: { ...detail, reason: "seventh_answer_missing_set_mismatch" } };
  }
  if (beforeRoles.includes(seventhBare) && afterRoles.includes(seventhBare)) {
    return { status: "FAIL", detail: { ...detail, reason: "seventh_answer_did_not_eliminate_target" } };
  }
  if (afterRoles.length !== 3) {
    return { status: "FAIL", detail: { ...detail, reason: "seventh_answer_did_not_leave_three_missing" } };
  }
  return { status: "PASS", detail };
}

async function runD1Fix2AInvalidSeventh(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const collected = await d1CollectToSeventhPending({
    ...input,
    sessionId: "sess_r3d1_fix2a_invalid",
  });
  const pending = collected.pending;
  if (!pending) {
    return { status: "FAIL", detail: { reason: "seventh_question_not_actually_sent" } };
  }
  const nowIso = new Date(Date.parse(collected.now) + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const sourceTurnId = "sess_r3d1_fix2a_invalid_seventh";
  const factsBefore = (collected.session.decision_context?.reality_facts ?? []).length;
  const answered = await d1AnswerPendingRole({
    fixture: input.fixture,
    session: collected.session,
    pending,
    sessionId: "sess_r3d1_fix2a_invalid",
    sourceTurnId,
    nowIso,
    classification: "invalid_input",
    statement: "asdf qwer zxcv 12345",
    changes: [],
  });
  const newFacts = (answered.session.decision_context?.reality_facts ?? []).filter(
    (row) => row.source_turn_id === sourceTurnId,
  );
  const after = await input.inspect({
    session: answered.session,
    now: nowIso,
    persist_ok: true,
    answered_source_turn_id: sourceTurnId,
  });
  const detail = {
    new_fact_count: newFacts.length,
    facts_before: factsBefore,
    facts_after: (answered.session.decision_context?.reality_facts ?? []).length,
    disposition: after.disposition,
    blocked_reason: after.blocked_reason ?? null,
    turn_result: answered.round.turn_result,
    persist_error: answered.round.persist_error,
    last_sent_plan_id:
      answered.session.decision_understanding?.last_sent_question?.plan_id ?? null,
    pending_plan_id: pending.plan_id,
  };
  if (newFacts.length !== 0) {
    return { status: "FAIL", detail: { ...detail, reason: "invalid_seventh_wrote_facts" } };
  }
  if (after.disposition === "ready_for_review") {
    return { status: "FAIL", detail: { ...detail, reason: "invalid_seventh_marked_ready" } };
  }
  return { status: "PASS", detail };
}

async function runD1Fix2ARepeatSeventh(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const collected = await d1CollectToSeventhPending({
    ...input,
    sessionId: "sess_r3d1_fix2a_repeat",
  });
  const pending = collected.pending;
  if (!pending) {
    return { status: "FAIL", detail: { reason: "seventh_question_not_actually_sent" } };
  }
  const nowIso = new Date(Date.parse(collected.now) + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const sourceTurnId = "sess_r3d1_fix2a_repeat_seventh";
  const first = await d1AnswerPendingRole({
    fixture: input.fixture,
    session: collected.session,
    pending,
    sessionId: "sess_r3d1_fix2a_repeat",
    sourceTurnId,
    nowIso,
  });
  const factsAfterFirst = (first.session.decision_context?.reality_facts ?? []).length;
  const replay = await input.fixture.captureLightSpecialOrdinary({
    label: "sess_r3d1_fix2a_repeat_replay",
    session: first.session,
    statement: input.fixture.d1SemanticAnswerForRole(pending.fact_role_codes[0] ?? "").statement,
    sourceTurnId,
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    appendMessage: false,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement: input.fixture.d1SemanticAnswerForRole(pending.fact_role_codes[0] ?? "")
          .statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        changes: input.fixture.d1LocatedChangesForRole({
          statement: input.fixture.d1SemanticAnswerForRole(pending.fact_role_codes[0] ?? "")
            .statement,
          roleCode: pending.fact_role_codes[0] ?? "",
          answer: input.fixture.d1SemanticAnswerForRole(pending.fact_role_codes[0] ?? ""),
        }),
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
      }),
  });
  const session = replay.session ?? first.session;
  const factsAfterReplay = (session.decision_context?.reality_facts ?? []).length;
  const attached = await d1AttachAuthorized({
    fixture: input.fixture,
    round: replay,
    turnId: sourceTurnId,
    assistantTurnId: "sess_r3d1_fix2a_repeat_asst",
    now: nowIso,
  });
  const detail = {
    first_turn_result: first.round.turn_result,
    replay_turn_result: replay.turn_result,
    replay_persist_error: replay.persist_error,
    facts_after_first: factsAfterFirst,
    facts_after_replay: factsAfterReplay,
    eighth_ordinary_send: attached.attach_success,
  };
  if (factsAfterReplay !== factsAfterFirst) {
    return { status: "FAIL", detail: { ...detail, reason: "repeat_seventh_wrote_again" } };
  }
  if (attached.attach_success) {
    return { status: "FAIL", detail: { ...detail, reason: "repeat_seventh_sent_eighth" } };
  }
  return { status: "PASS", detail };
}

async function runD1Fix2AExpiredSeventh(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const collected = await d1CollectToSeventhPending({
    ...input,
    sessionId: "sess_r3d1_fix2a_expired",
  });
  const pending = collected.pending;
  if (!pending) {
    return { status: "FAIL", detail: { reason: "seventh_question_not_actually_sent" } };
  }
  const expired = cloneJson(collected.session);
  if (expired.decision_understanding?.last_sent_question) {
    expired.decision_understanding.last_sent_question = {
      ...expired.decision_understanding.last_sent_question,
      plan_id: `${pending.plan_id}_expired`,
    };
  }
  expired.messages = (expired.messages ?? []).map((row) => {
    if (row.role !== "assistant") return row;
    if (row.meta?.di2_authorized_ask_plan_id !== pending.plan_id) return row;
    return {
      ...row,
      meta: {
        ...row.meta,
        di2_authorized_ask_plan_id: `${pending.plan_id}_expired_stamp`,
      },
    };
  });
  const nowIso = new Date(Date.parse(collected.now) + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const sourceTurnId = "sess_r3d1_fix2a_expired_seventh";
  const answered = await d1AnswerPendingRole({
    fixture: input.fixture,
    session: expired,
    pending,
    sessionId: "sess_r3d1_fix2a_expired",
    sourceTurnId,
    nowIso,
  });
  const newFacts = (answered.session.decision_context?.reality_facts ?? []).filter(
    (row) => row.source_turn_id === sourceTurnId,
  );
  const detail = {
    new_fact_count: newFacts.length,
    turn_result: answered.round.turn_result,
    persist_error: answered.round.persist_error,
    notes: (answered.round.answer_event as { notes?: string[] } | null)?.notes ?? [],
    constructor_error: answered.round.constructor_error,
  };
  if (newFacts.length !== 0) {
    return { status: "FAIL", detail: { ...detail, reason: "expired_plan_wrote_facts" } };
  }
  return { status: "PASS", detail };
}

async function d1ReachTimingPending(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
  sessionId: string;
}): Promise<D1CollectResult> {
  return collectD1FromBootstrap({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    inspect: input.inspect,
    sessionId: input.sessionId,
    maxTurns: 16,
    stopWhenBareRole: "timing_window",
    preferNeedId: TIMING_NEED,
  });
}

async function runD1DualFactVolunteeredPositive(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const collected = await d1ReachTimingPending({
    ...input,
    sessionId: "sess_r3d1_dual_vol",
  });
  const pending = collected.pending;
  if (
    !pending ||
    !pending.need_ids.includes(TIMING_NEED) ||
    !pending.fact_role_codes.some((role) => role.includes("timing_window"))
  ) {
    return {
      status: "BLOCKED",
      detail: { reason: "timing_window_not_actually_authorized", pending },
    };
  }
  const statement =
    "The written offer expires on March 15. My biggest concern is losing my stable income if the startup fails.";
  const timingQuote = "expires on March 15";
  const stakesQuote = "losing my stable income if the startup fails";
  const timingOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, timingQuote);
  const stakesOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, stakesQuote);
  const nowIso = new Date(Date.parse(collected.now) + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const userTurnId = "sess_r3d1_dual_vol_turn";
  const factsBefore = new Set(
    (collected.session.decision_context?.reality_facts ?? []).map((row) => row.fact_id),
  );
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: "d1_dual_volunteered_positive",
    session: collected.session,
    statement,
    sourceTurnId: userTurnId,
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: [
          {
            kind: "reality_fact",
            source_quote: timingQuote,
            source_start: timingOffsets.source_start,
            source_end: timingOffsets.source_end,
            role_code_hint: TIMING_ROLE_CODE,
            certainty: "explicit",
            text: timingQuote,
          },
        ],
        volunteeredEvidence: [
          {
            need_id: "need:dc:DIR-DEF-STAKES",
            role_code: "stakes",
            kind: "reality_fact",
            source_quote: stakesQuote,
            source_start: stakesOffsets.source_start,
            source_end: stakesOffsets.source_end,
            certainty: "explicit",
          },
        ],
      }),
  });
  const session = round.session ?? collected.session;
  const newFacts = (session.decision_context?.reality_facts ?? []).filter(
    (row) => !factsBefore.has(row.fact_id) && row.source_turn_id === userTurnId,
  );
  const timingFacts = newFacts.filter((row) =>
    (row.fact_roles ?? []).some((role) => role.includes("timing_window")),
  );
  const stakesFacts = newFacts.filter((row) =>
    (row.fact_roles ?? []).some((role) => role.includes("stakes")),
  );
  const asr = (session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === userTurnId,
  );
  const detail = {
    timing_fact_count: timingFacts.length,
    timing_statement: timingFacts[0]?.statement ?? null,
    stakes_fact_count: stakesFacts.length,
    stakes_statement: stakesFacts[0]?.statement ?? null,
    asr_raw: asr?.raw_user_statement ?? null,
    authorized_role_codes: asr?.authorized_role_codes ?? [],
    volunteered_bindings: asr?.volunteered_bindings ?? [],
    constructor_error: round.constructor_error,
  };
  if (
    timingFacts.length !== 1 ||
    timingFacts[0]?.statement !== timingQuote ||
    stakesFacts.length !== 1 ||
    stakesFacts[0]?.statement !== stakesQuote ||
    asr?.raw_user_statement !== statement ||
    (asr?.authorized_role_codes ?? []).some((code) => code.includes("stakes")) ||
    !(asr?.authorized_role_codes ?? []).some((code) => code.includes("timing_window")) ||
    (asr?.volunteered_bindings ?? []).length !== 1
  ) {
    return { status: "FAIL", detail };
  }
  return { status: "PASS", detail };
}

async function runD1VolunteeredTamperedQuote(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const collected = await d1ReachTimingPending({
    ...input,
    sessionId: "sess_r3d1_vol_tamper",
  });
  const pending = collected.pending;
  if (!pending) {
    return { status: "BLOCKED", detail: { reason: "timing_window_not_actually_authorized" } };
  }
  const statement =
    "The written offer expires on March 15. My biggest concern is losing my stable income if the startup fails.";
  const timingQuote = "expires on March 15";
  const stakesQuote = "losing my stable income if the startup fails";
  const timingOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, timingQuote);
  const stakesOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, stakesQuote);
  const nowIso = new Date(Date.parse(collected.now) + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const userTurnId = "sess_r3d1_vol_tamper_turn";
  const factsBefore = new Set(
    (collected.session.decision_context?.reality_facts ?? []).map((row) => row.fact_id),
  );
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: "d1_volunteered_tampered",
    session: collected.session,
    statement,
    sourceTurnId: userTurnId,
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: [
          {
            kind: "reality_fact",
            source_quote: timingQuote,
            source_start: timingOffsets.source_start,
            source_end: timingOffsets.source_end,
            role_code_hint: TIMING_ROLE_CODE,
            certainty: "explicit",
            text: timingQuote,
          },
        ],
        volunteeredEvidence: [
          {
            need_id: "need:dc:DIR-DEF-STAKES",
            role_code: "stakes",
            kind: "reality_fact",
            source_quote: stakesQuote,
            source_start: stakesOffsets.source_start + 1,
            source_end: stakesOffsets.source_end,
            certainty: "explicit",
          },
        ],
      }),
  });
  const session = round.session ?? collected.session;
  const stakesFacts = (session.decision_context?.reality_facts ?? []).filter(
    (row) =>
      !factsBefore.has(row.fact_id) &&
      row.source_turn_id === userTurnId &&
      (row.fact_roles ?? []).some((role) => role.includes("stakes")),
  );
  const detail = {
    stakes_fact_count: stakesFacts.length,
    constructor_error: round.constructor_error,
    parse_ok: round.parse_ok,
  };
  if (stakesFacts.length !== 0) return { status: "FAIL", detail };
  return { status: "PASS", detail };
}

async function runD1VolunteeredCrossMismatch(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const collected = await d1ReachTimingPending({
    ...input,
    sessionId: "sess_r3d1_vol_cross",
  });
  const pending = collected.pending;
  if (!pending) {
    return { status: "BLOCKED", detail: { reason: "timing_window_not_actually_authorized" } };
  }
  const statement =
    "The written offer expires on March 15. My biggest concern is losing my stable income if the startup fails.";
  const timingQuote = "expires on March 15";
  const stakesQuote = "losing my stable income if the startup fails";
  const timingOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, timingQuote);
  const stakesOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, stakesQuote);
  const nowIso = new Date(Date.parse(collected.now) + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const userTurnId = "sess_r3d1_vol_cross_turn";
  const factsBefore = new Set(
    (collected.session.decision_context?.reality_facts ?? []).map((row) => row.fact_id),
  );
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: "d1_volunteered_cross",
    session: collected.session,
    statement,
    sourceTurnId: userTurnId,
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: [
          {
            kind: "reality_fact",
            source_quote: timingQuote,
            source_start: timingOffsets.source_start,
            source_end: timingOffsets.source_end,
            role_code_hint: TIMING_ROLE_CODE,
            certainty: "explicit",
            text: timingQuote,
          },
        ],
        volunteeredEvidence: [
          {
            need_id: TIMING_NEED,
            role_code: "stakes",
            kind: "reality_fact",
            source_quote: stakesQuote,
            source_start: stakesOffsets.source_start,
            source_end: stakesOffsets.source_end,
            certainty: "explicit",
          },
        ],
      }),
  });
  const session = round.session ?? collected.session;
  const stakesFacts = (session.decision_context?.reality_facts ?? []).filter(
    (row) =>
      !factsBefore.has(row.fact_id) &&
      row.source_turn_id === userTurnId &&
      (row.fact_roles ?? []).some((role) => role.includes("stakes")),
  );
  if (stakesFacts.length !== 0) {
    return { status: "FAIL", detail: { stakes_fact_count: stakesFacts.length } };
  }
  return { status: "PASS", detail: { stakes_fact_count: 0, constructor_error: round.constructor_error } };
}

async function runD1VolunteeredInconsistentSameRole(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_vol_inconsist",
    volunteeredOpening: true,
  });
  const pending = boot.state.pendingSentPlan;
  if (!pending) {
    return { status: "BLOCKED", detail: { reason: "opening_did_not_send_question" } };
  }
  const existing = (boot.state.session.decision_context?.reality_facts ?? []).find(
    (row) =>
      (row.fact_roles ?? []).includes("desired_outcome") &&
      row.statement === "supports my long-term career development",
  );
  if (!existing) {
    return { status: "FAIL", detail: { reason: "opening_desired_outcome_missing" } };
  }
  const role = pending.fact_role_codes[0] ?? "";
  const answer = input.fixture.d1SemanticAnswerForRole(role);
  const extra = "I now want a completely different career outcome.";
  const statement = `${answer.statement} ${extra}`;
  const extraOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, extra);
  const nowIso = new Date(boot.state.clockMs + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const userTurnId = "sess_r3d1_vol_inconsist_turn";
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: "d1_volunteered_inconsistent",
    session: boot.state.session,
    statement,
    sourceTurnId: userTurnId,
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: input.fixture.d1LocatedChangesForRole({
          statement,
          roleCode: role,
          answer: { ...answer, statement, quote: answer.quote },
        }),
        volunteeredEvidence: [
          {
            need_id: "need:dc:DIR-DEF-OUTCOME",
            role_code: "desired_outcome",
            kind: "reality_fact",
            source_quote: extra,
            source_start: extraOffsets.source_start,
            source_end: extraOffsets.source_end,
            certainty: "explicit",
          },
        ],
      }),
  });
  const session = round.session ?? boot.state.session;
  const desired = (session.decision_context?.reality_facts ?? []).filter((row) =>
    (row.fact_roles ?? []).includes("desired_outcome"),
  );
  const overwritten = desired.some((row) => row.statement === extra);
  const kept = desired.some(
    (row) => row.fact_id === existing.fact_id && row.statement === existing.statement,
  );
  if (overwritten || !kept) {
    return {
      status: "FAIL",
      detail: { overwritten, kept, desired: desired.map((row) => row.statement) },
    };
  }
  return { status: "PASS", detail: { overwritten, kept, constructor_error: round.constructor_error } };
}

async function runD1VolunteeredExplicitAndEstimate(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const collected = await d1ReachTimingPending({
    ...input,
    sessionId: "sess_r3d1_vol_estimate",
  });
  const pending = collected.pending;
  if (!pending) {
    return { status: "BLOCKED", detail: { reason: "timing_window_not_actually_authorized" } };
  }
  const statement =
    "The written offer expires on March 15. I think losing stable income might be the main concern.";
  const timingQuote = "expires on March 15";
  const stakesQuote = "losing stable income might be the main concern";
  const timingOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, timingQuote);
  const stakesOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, stakesQuote);
  const nowIso = new Date(Date.parse(collected.now) + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const userTurnId = "sess_r3d1_vol_estimate_turn";
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: "d1_volunteered_estimate",
    session: collected.session,
    statement,
    sourceTurnId: userTurnId,
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: [
          {
            kind: "reality_fact",
            source_quote: timingQuote,
            source_start: timingOffsets.source_start,
            source_end: timingOffsets.source_end,
            role_code_hint: TIMING_ROLE_CODE,
            certainty: "explicit",
            text: timingQuote,
          },
        ],
        volunteeredEvidence: [
          {
            need_id: "need:dc:DIR-DEF-STAKES",
            role_code: "stakes",
            kind: "reality_fact",
            source_quote: stakesQuote,
            source_start: stakesOffsets.source_start,
            source_end: stakesOffsets.source_end,
            certainty: "estimated",
          },
        ],
      }),
  });
  const session = round.session ?? collected.session;
  const timing = (session.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_turn_id === userTurnId &&
      (row.fact_roles ?? []).includes("timing_window"),
  );
  const stakes = (session.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_turn_id === userTurnId && (row.fact_roles ?? []).includes("stakes"),
  );
  const detail = {
    timing_level: timing?.verification_level ?? null,
    stakes_level: stakes?.verification_level ?? null,
    constructor_error: round.constructor_error,
  };
  if (timing?.verification_level !== "user_asserted" || stakes?.verification_level !== "user_estimate") {
    return { status: "FAIL", detail };
  }
  return { status: "PASS", detail };
}

async function runD1DisabledKeepsB2(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const opening = await input.fixture.captureLightSpecialOpening({
    label: "d1_disabled_open",
    statement: input.fixture.MARCUS_PUBLIC_FIRST,
    locale: "en",
    sessionId: "sess_r3d1_disabled",
    sourceTurnId: "sess_r3d1_disabled_open",
    injectOutput: ({ request, statement, locale }) =>
      input.fixture.d1BuildOpeningSyntheticTurn({ request, statement, locale }),
  });
  if (opening.constructor_error || !opening.session) {
    return {
      status: "FAIL",
      detail: { reason: "disabled_opening_failed", error: opening.constructor_error },
    };
  }
  const attached = await d1AttachAuthorized({
    fixture: input.fixture,
    round: opening,
    turnId: "sess_r3d1_disabled_open",
    assistantTurnId: "sess_r3d1_disabled_asst",
    now: input.fixture.DI21_SYNTH_NOW,
  });
  const pending = attached.pending;
  if (!pending) {
    return { status: "BLOCKED", detail: { reason: "disabled_opening_no_pending" } };
  }
  const role = pending.fact_role_codes[0] ?? "";
  const answer = input.fixture.d1SemanticAnswerForRole(role);
  const extra = "supports my long-term career development";
  const statement = `${answer.statement} ${extra}`;
  const extraOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, extra);
  const nowIso = new Date(Date.parse(input.fixture.DI21_SYNTH_NOW) + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const userTurnId = "sess_r3d1_disabled_turn";
  const factsBefore = new Set(
    (attached.session.decision_context?.reality_facts ?? []).map((row) => row.fact_id),
  );
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: "d1_disabled_ordinary",
    session: attached.session,
    statement,
    sourceTurnId: userTurnId,
    locale: "en",
    now: nowIso,
    deliveryReadiness: false,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: input.fixture.d1LocatedChangesForRole({
          statement,
          roleCode: role,
          answer: { ...answer, statement, quote: answer.quote },
        }),
        volunteeredEvidence: [
          {
            need_id: "need:dc:DIR-DEF-OUTCOME",
            role_code: "desired_outcome",
            kind: "reality_fact",
            source_quote: extra,
            source_start: extraOffsets.source_start,
            source_end: extraOffsets.source_end,
            certainty: "explicit",
          },
        ],
      }),
  });
  const session = round.session ?? attached.session;
  const volunteeredWrite = (session.decision_context?.reality_facts ?? []).some(
    (row) =>
      !factsBefore.has(row.fact_id) &&
      row.source_turn_id === userTurnId &&
      (row.fact_roles ?? []).includes("desired_outcome") &&
      row.statement === extra,
  );
  const authorizedWrite = (session.decision_context?.reality_facts ?? []).some(
    (row) => !factsBefore.has(row.fact_id) && row.source_turn_id === userTurnId,
  );
  const detail = {
    volunteered_write: volunteeredWrite,
    authorized_write: authorizedWrite,
    constructor_error: round.constructor_error,
  };
  if (volunteeredWrite || !authorizedWrite) return { status: "FAIL", detail };
  return { status: "PASS", detail };
}

async function runD1VolunteeredShortens(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_shorten",
    volunteeredOpening: true,
  });
  const pending = boot.state.pendingSentPlan;
  if (!pending) {
    return { status: "BLOCKED", detail: { reason: "opening_did_not_send_question" } };
  }
  const before = await input.inspect({
    session: boot.state.session,
    now: new Date(boot.state.clockMs).toISOString(),
    persist_ok: true,
  });
  const role = pending.fact_role_codes[0] ?? "";
  const pendingBare = input.fixture.bareLightInterviewRole(role);
  const extraNeed = before.missing.find(
    (row) => row.role_code !== pendingBare && row.need_ids.length > 0,
  );
  if (!extraNeed) {
    return { status: "BLOCKED", detail: { reason: "no_extra_missing_role_for_volunteered_shorten" } };
  }
  const extraAnswer = input.fixture.d1SemanticAnswerForRole(extraNeed.role_code);
  const answer = input.fixture.d1SemanticAnswerForRole(role);
  const statement = `${answer.statement} ${extraAnswer.statement}`;
  const extraOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, extraAnswer.quote);
  const nowIso = new Date(boot.state.clockMs + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const extraNeedId = extraNeed.need_ids[0]!;
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: "d1_volunteered_shorten",
    session: boot.state.session,
    statement,
    sourceTurnId: "sess_r3d1_shorten_turn",
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: input.fixture.d1LocatedChangesForRole({
          statement,
          roleCode: role,
          answer: { ...answer, statement, quote: answer.quote },
        }),
        volunteeredEvidence: [
          {
            need_id: extraNeedId,
            role_code: extraNeed.role_code,
            kind: extraNeed.role_code.includes("constraint") ? "constraint" : "reality_fact",
            source_quote: extraAnswer.quote,
            source_start: extraOffsets.source_start,
            source_end: extraOffsets.source_end,
            certainty: "explicit",
            ...(extraNeed.role_code.includes("constraint")
              ? { constraint_category: "responsibility", rigidity: "hard" }
              : {}),
          },
        ],
      }),
  });
  const after = await input.inspect({
    session: round.session ?? boot.state.session,
    now: nowIso,
    persist_ok: true,
  });
  const extraWritten = (round.session?.decision_context?.reality_facts ?? []).some(
    (row) =>
      row.source_turn_id === "sess_r3d1_shorten_turn" &&
      (row.fact_roles ?? []).includes(extraNeed.role_code) &&
      row.statement === extraAnswer.quote,
  ) || (round.session?.decision_context?.constraints ?? []).some(
    (row) =>
      row.source_turn_id === "sess_r3d1_shorten_turn" &&
      row.statement === extraAnswer.quote,
  );
  const detail = {
    missing_before: before.missing.length,
    missing_after: after.missing.length,
    extra_role: extraNeed.role_code,
    extra_written: extraWritten,
    selected_next: round.selected_need_id,
  };
  if (!extraWritten || after.missing.length >= before.missing.length - 1) {
    return { status: "FAIL", detail };
  }
  if (round.selected_need_id === extraNeedId) {
    return { status: "FAIL", detail: { ...detail, reason: "reasked_volunteered_role" } };
  }
  return { status: "PASS", detail };
}

async function runD1Fix2CdSeventhLastGap(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const collected = await collectD1FromBootstrap({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    inspect: input.inspect,
    sessionId: "sess_r3d1_fix2cd_gap",
    volunteeredOpening: true,
  });
  const detail = {
    ordinary_sends: collected.ordinary_sends,
    answer_count: collected.answer_count,
    disposition: collected.final_disposition,
    missing: collected.missing,
    confirmation_event_count: collected.confirmation_event_count,
  };
  if (collected.ordinary_sends > 7) {
    return { status: "FAIL", detail: { ...detail, reason: "ordinary_sends_exceeded_cap" } };
  }
  if (collected.final_disposition !== "ready_for_review") {
    return { status: "FAIL", detail: { ...detail, reason: "volunteered_path_did_not_reach_ready" } };
  }
  if (collected.confirmation_event_count !== 0) {
    return { status: "FAIL", detail: { ...detail, reason: "confirmation_events_not_zero" } };
  }
  return { status: "PASS", detail };
}

function d1CloneSession(session: POJUSessionState): POJUSessionState {
  return JSON.parse(JSON.stringify(session)) as POJUSessionState;
}

function d1TamperOpeningBinding(
  session: POJUSessionState,
  patch: Partial<{
    need_id: string;
    dir_id: string;
    role_code: string;
    ddr_ids: string[];
    source_start: number;
    source_end: number;
    source_quote: string;
  }>,
  dropBindings = false,
): POJUSessionState {
  const next = d1CloneSession(session);
  next.intake_answer_sources = (next.intake_answer_sources ?? []).map((row) => {
    if (row.turn_kind !== "opening") return row;
    if (dropBindings) return { ...row, volunteered_bindings: [] };
    return {
      ...row,
      volunteered_bindings: (row.volunteered_bindings ?? []).map((binding) =>
        binding.role_code === "desired_outcome" ? { ...binding, ...patch } : binding,
      ),
    };
  });
  return next;
}

async function d1ConfirmableHasFact(
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness,
  session: POJUSessionState,
  factId: string,
  now: string,
): Promise<boolean> {
  const inspected = await inspect({
    session,
    now,
    persist_ok: true,
  });
  return inspected.confirmable_targets.some((row) => row.kind === "fact" && row.id === factId);
}

async function runD1OpeningVolunteeredSourceTamper(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const { correctablePriorAnswers } = await import(
    "../lib/poju/decision-intake/answer-interpretation"
  );
  const { d1CorrectablePriorAnswers } = await import(
    "../lib/poju/decision-intake/light-interview-evidence"
  );
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_open_tamper",
    volunteeredOpening: true,
  });
  const fact = (boot.state.session.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
  );
  if (!fact) {
    return { status: "FAIL", detail: { reason: "opening_desired_outcome_missing" } };
  }
  const validConfirmable = await d1ConfirmableHasFact(
    input.inspect,
    boot.state.session,
    fact.fact_id,
    input.fixture.DI21_SYNTH_NOW,
  );
  const defaultPriors = correctablePriorAnswers(boot.state.session, "sess_r3d1_open_tamper_later");
  const d1Priors = d1CorrectablePriorAnswers(boot.state.session, "sess_r3d1_open_tamper_later");
  if (!validConfirmable) {
    return { status: "FAIL", detail: { reason: "valid_opening_not_confirmable", fact_id: fact.fact_id } };
  }
  if (defaultPriors.some((row) => row.fact_ids.includes(fact.fact_id))) {
    return { status: "FAIL", detail: { reason: "default_correction_included_volunteered_opening" } };
  }
  if (!d1Priors.some((row) => row.fact_ids.includes(fact.fact_id))) {
    return { status: "FAIL", detail: { reason: "d1_correction_missing_valid_opening" } };
  }
  const tampers: Array<{ name: string; session: POJUSessionState }> = [
    { name: "source_quote", session: d1TamperOpeningBinding(boot.state.session, { source_quote: "tampered quote" }) },
    { name: "locator", session: d1TamperOpeningBinding(boot.state.session, { source_start: 0, source_end: 4 }) },
    { name: "need", session: d1TamperOpeningBinding(boot.state.session, { need_id: "need:dc:DIR-TIMING-WINDOW" }) },
    { name: "dir", session: d1TamperOpeningBinding(boot.state.session, { dir_id: "DIR-TIMING-WINDOW" }) },
    { name: "role", session: d1TamperOpeningBinding(boot.state.session, { role_code: "timing_window" }) },
    { name: "ddr", session: d1TamperOpeningBinding(boot.state.session, { ddr_ids: ["DDR_TAMPER"] }) },
    { name: "binding_missing", session: d1TamperOpeningBinding(boot.state.session, {}, true) },
  ];
  const failed: string[] = [];
  for (const tamper of tampers) {
    const confirmable = await d1ConfirmableHasFact(
      input.inspect,
      tamper.session,
      fact.fact_id,
      input.fixture.DI21_SYNTH_NOW,
    );
    const priors = d1CorrectablePriorAnswers(tamper.session, "sess_r3d1_open_tamper_later");
    if (confirmable || priors.some((row) => row.fact_ids.includes(fact.fact_id))) {
      failed.push(tamper.name);
    }
  }
  if (failed.length > 0) {
    return { status: "FAIL", detail: { reason: "tampered_opening_still_eligible", failed } };
  }
  return { status: "PASS", detail: { fact_id: fact.fact_id, tampers: tampers.map((row) => row.name) } };
}

async function runD1OrdinaryVolunteeredSourceTamper(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const { correctablePriorAnswers } = await import(
    "../lib/poju/decision-intake/answer-interpretation"
  );
  const { d1CorrectablePriorAnswers } = await import(
    "../lib/poju/decision-intake/light-interview-evidence"
  );
  const collected = await d1ReachTimingPending({
    ...input,
    sessionId: "sess_r3d1_ord_tamper",
  });
  const pending = collected.pending;
  if (!pending) {
    return { status: "BLOCKED", detail: { reason: "timing_window_not_actually_authorized" } };
  }
  const statement =
    "The written offer expires on March 15. My biggest concern is losing my stable income if the startup fails.";
  const timingQuote = "expires on March 15";
  const stakesQuote = "losing my stable income if the startup fails";
  const timingOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, timingQuote);
  const stakesOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, stakesQuote);
  const nowIso = new Date(Date.parse(collected.now) + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const userTurnId = "sess_r3d1_ord_tamper_turn";
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: "d1_ordinary_volunteered_tamper",
    session: collected.session,
    statement,
    sourceTurnId: userTurnId,
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: [
          {
            kind: "reality_fact",
            source_quote: timingQuote,
            source_start: timingOffsets.source_start,
            source_end: timingOffsets.source_end,
            role_code_hint: TIMING_ROLE_CODE,
            certainty: "explicit",
            text: timingQuote,
          },
        ],
        volunteeredEvidence: [
          {
            need_id: "need:dc:DIR-DEF-STAKES",
            role_code: "stakes",
            kind: "reality_fact",
            source_quote: stakesQuote,
            source_start: stakesOffsets.source_start,
            source_end: stakesOffsets.source_end,
            certainty: "explicit",
          },
        ],
      }),
  });
  const session = round.session ?? collected.session;
  const stakes = (session.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_turn_id === userTurnId && (row.fact_roles ?? []).includes("stakes"),
  );
  if (!stakes) {
    return { status: "FAIL", detail: { reason: "ordinary_volunteered_stakes_missing" } };
  }
  if (!(await d1ConfirmableHasFact(input.inspect, session, stakes.fact_id, nowIso))) {
    return { status: "FAIL", detail: { reason: "valid_ordinary_volunteered_not_confirmable" } };
  }
  if (correctablePriorAnswers(session, "later").some((row) => row.fact_ids.includes(stakes.fact_id))) {
    return { status: "FAIL", detail: { reason: "default_correction_included_ordinary_volunteered" } };
  }
  if (!d1CorrectablePriorAnswers(session, "later").some((row) => row.fact_ids.includes(stakes.fact_id))) {
    return { status: "FAIL", detail: { reason: "d1_correction_missing_ordinary_volunteered" } };
  }
  const tampers: Array<{ name: string; session: POJUSessionState }> = [
    "source_quote",
    "locator",
    "need",
    "dir",
    "role",
    "ddr",
    "binding_missing",
  ].map((name) => {
    const next = d1CloneSession(session);
    next.intake_answer_sources = (next.intake_answer_sources ?? []).map((row) => {
      if (row.source_turn_id !== userTurnId) return row;
      if (name === "binding_missing") return { ...row, volunteered_bindings: [] };
      return {
        ...row,
        volunteered_bindings: (row.volunteered_bindings ?? []).map((binding) => {
          if (binding.role_code !== "stakes") return binding;
          if (name === "source_quote") return { ...binding, source_quote: "tampered quote" };
          if (name === "locator") return { ...binding, source_start: 0, source_end: 4 };
          if (name === "need") return { ...binding, need_id: TIMING_NEED };
          if (name === "dir") return { ...binding, dir_id: TIMING_DIR };
          if (name === "role") return { ...binding, role_code: "timing_window" };
          if (name === "ddr") return { ...binding, ddr_ids: ["DDR_TAMPER"] };
          return binding;
        }),
      };
    });
    return { name, session: next };
  });
  const failed: string[] = [];
  for (const tamper of tampers) {
    const confirmable = await d1ConfirmableHasFact(
      input.inspect,
      tamper.session,
      stakes.fact_id,
      nowIso,
    );
    const priors = d1CorrectablePriorAnswers(tamper.session, "later");
    if (confirmable || priors.some((row) => row.fact_ids.includes(stakes.fact_id))) {
      failed.push(tamper.name);
    }
  }
  if (failed.length > 0) {
    return { status: "FAIL", detail: { reason: "tampered_ordinary_still_eligible", failed } };
  }
  return { status: "PASS", detail: { fact_id: stakes.fact_id, tampers: tampers.map((row) => row.name) } };
}

async function runD1DuplicateFragmentOnce(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_dup_frag",
  });
  const pending = boot.state.pendingSentPlan;
  if (!pending) {
    return { status: "BLOCKED", detail: { reason: "opening_did_not_send_question" } };
  }
  const role = pending.fact_role_codes[0] ?? "";
  const answer = input.fixture.d1SemanticAnswerForRole(role);
  const statement = answer.statement;
  const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, answer.quote);
  const nowIso = new Date(boot.state.clockMs + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const userTurnId = "sess_r3d1_dup_frag_turn";
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: "d1_duplicate_fragment",
    session: boot.state.session,
    statement,
    sourceTurnId: userTurnId,
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: input.fixture.d1LocatedChangesForRole({
          statement,
          roleCode: role,
          answer,
        }),
        volunteeredEvidence: [
          {
            need_id: pending.need_ids[0],
            role_code: role,
            kind: answer.kind,
            source_quote: answer.quote,
            source_start: offsets.source_start,
            source_end: offsets.source_end,
            certainty: "explicit",
          },
        ],
      }),
  });
  const session = round.session ?? boot.state.session;
  const writes = [
    ...(session.decision_context?.reality_facts ?? []).filter(
      (row) => row.source_turn_id === userTurnId && row.statement === answer.quote,
    ),
    ...(session.decision_context?.constraints ?? []).filter(
      (row) => row.source_turn_id === userTurnId && row.statement === answer.quote,
    ),
  ];
  const asr = (session.intake_answer_sources ?? []).find((row) => row.source_turn_id === userTurnId);
  if (writes.length !== 1) {
    return { status: "FAIL", detail: { reason: "duplicate_fragment_wrote_more_than_once", writes: writes.length } };
  }
  if ((asr?.authorized_role_codes ?? []).length === 0) {
    return { status: "FAIL", detail: { reason: "authorized_role_codes_changed" } };
  }
  return {
    status: "PASS",
    detail: {
      write_count: writes.length,
      authorized_role_codes: asr?.authorized_role_codes ?? [],
      volunteered_bindings: asr?.volunteered_bindings ?? [],
    },
  };
}

async function runD1AsrMissingRejectsVolunteered(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const {
    applyLightInterviewOpeningVolunteeredEvidence,
    mergeLightInterviewVolunteeredWrites,
  } = await import("../lib/poju/decision-intake/light-interview-evidence");
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_asr_missing",
    volunteeredOpening: true,
  });
  const openingFact = (boot.state.session.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
  );
  if (!openingFact) {
    return { status: "FAIL", detail: { reason: "opening_desired_outcome_missing" } };
  }
  const stripped = d1CloneSession(boot.state.session);
  stripped.intake_answer_sources = (stripped.intake_answer_sources ?? []).filter(
    (row) => row.turn_kind !== "opening",
  );
  if (await d1ConfirmableHasFact(input.inspect, stripped, openingFact.fact_id, input.fixture.DI21_SYNTH_NOW)) {
    return { status: "FAIL", detail: { reason: "asr_missing_opening_still_confirmable" } };
  }
  const pending = boot.state.pendingSentPlan;
  if (!pending) {
    return { status: "BLOCKED", detail: { reason: "opening_did_not_send_question" } };
  }
  const statement = "The written offer expires on March 15. My biggest concern is losing my stable income if the startup fails.";
  const stakesQuote = "losing my stable income if the startup fails";
  const stakesOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, stakesQuote);
  const merged = mergeLightInterviewVolunteeredWrites({
    event: {
      event_id: "evt_asr_missing",
      session_id: "sess_r3d1_asr_missing",
      client_turn_id: "sess_r3d1_asr_missing_turn",
      raw_text: statement,
      classification: "clear_answer",
      targets: { dir_ids: [], ddr_ids: [] },
      proposed_writes: [],
      unresolved_items: [],
      unresolved_aspects: [],
      grounding_rejections: [],
      control_items: [],
      notes: [],
      interpreter: "model_m2_4_r2",
    },
    session: stripped,
    source_turn_id: "sess_r3d1_asr_missing_turn",
    items: [
      {
        need_id: "need:dc:DIR-DEF-STAKES",
        role_code: "stakes",
        kind: "reality_fact",
        source_quote: stakesQuote,
        source_start: stakesOffsets.source_start,
        source_end: stakesOffsets.source_end,
        certainty: "explicit",
      },
    ],
  });
  if (merged.ok || merged.event.proposed_writes.length !== 0) {
    return { status: "FAIL", detail: { reason: "asr_missing_merge_wrote_volunteered" } };
  }
  const applied = applyLightInterviewOpeningVolunteeredEvidence({
    session: stripped,
    statement: input.fixture.MARCUS_PUBLIC_FIRST,
    source_turn_id: "sess_r3d1_asr_missing_open",
    now: input.fixture.DI21_SYNTH_NOW,
    items: input.fixture.d1OpeningVolunteeredEvidence({
      request: {
        inquiry: { catalog: [], can_ask: false, must_ask: false, material_gaps: [] },
      } as never,
      statement: input.fixture.MARCUS_PUBLIC_FIRST,
    }),
  });
  const extraOpeningFacts = (applied.session.decision_context?.reality_facts ?? []).filter(
    (row) =>
      row.source_stage === "opening" &&
      (row.fact_roles ?? []).includes("desired_outcome") &&
      row.fact_id !== openingFact.fact_id,
  );
  if (extraOpeningFacts.length !== 0) {
    return { status: "FAIL", detail: { reason: "asr_missing_opening_wrote_extra_facts" } };
  }
  return { status: "PASS", detail: { merge_ok: merged.ok, merge_reason: merged.reason } };
}

async function runD1OpeningPersistFailClosed(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const opening = await input.fixture.captureLightSpecialOpening({
    label: "d1_opening_persist_fail",
    statement: input.fixture.MARCUS_PUBLIC_FIRST,
    locale: "en",
    sessionId: "sess_r3d1_open_persist_fail",
    sourceTurnId: "sess_r3d1_open_persist_fail_open",
    deliveryReadiness: true,
    volunteeredPersistFail: true,
    injectOutput: ({ request, statement, locale }) =>
      input.fixture.d1BuildOpeningSyntheticTurn({
        request,
        statement,
        locale,
        volunteeredOpening: true,
      }),
  });
  const facts = opening.session?.decision_context?.reality_facts ?? [];
  const volunteeredFacts = facts.filter(
    (row) =>
      row.source_stage === "opening" &&
      ["desired_outcome", "option", "status_quo"].includes((row.fact_roles ?? [])[0] ?? ""),
  );
  const detail = {
    constructor_error: opening.constructor_error,
    persist_error: opening.persist_error,
    opening_decision: opening.opening_decision,
    parse_ok: opening.parse_ok,
    authorized_question: opening.authorized_question,
    plan: opening.plan,
    volunteered_fact_count: volunteeredFacts.length,
    response_text: opening.response_text,
  };
  if (!opening.constructor_error && opening.parse_ok) {
    return { status: "FAIL", detail: { ...detail, reason: "persist_fail_reported_success" } };
  }
  if (volunteeredFacts.length !== 0) {
    return { status: "FAIL", detail: { ...detail, reason: "persist_fail_published_unpersisted_evidence" } };
  }
  if (opening.authorized_question || opening.plan) {
    return { status: "FAIL", detail: { ...detail, reason: "persist_fail_published_plan" } };
  }
  if (opening.response_text) {
    return { status: "FAIL", detail: { ...detail, reason: "persist_fail_published_success_summary" } };
  }
  return { status: "PASS", detail };
}

async function runD1BindingRaceInconsistent(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const { attachVolunteeredBindingsToAnswerSource } = await import(
    "../lib/poju/decision-intake/light-interview-evidence"
  );
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_bind_race",
    volunteeredOpening: true,
  });
  const asr = (boot.state.session.intake_answer_sources ?? []).find((row) => row.turn_kind === "opening");
  const existing = asr?.volunteered_bindings ?? [];
  if (existing.length === 0) {
    return { status: "FAIL", detail: { reason: "opening_bindings_missing" } };
  }
  const raced = attachVolunteeredBindingsToAnswerSource(boot.state.session, asr!.source_turn_id, [
    {
      ...existing[0]!,
      source_quote: "tampered quote",
    },
  ]);
  if (raced.ok) {
    return { status: "FAIL", detail: { reason: "inconsistent_bindings_accepted" } };
  }
  const after = (raced.session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === asr!.source_turn_id,
  );
  if (JSON.stringify(after?.volunteered_bindings ?? []) !== JSON.stringify(existing)) {
    return { status: "FAIL", detail: { reason: "inconsistent_bindings_overwrote_record" } };
  }
  return { status: "PASS", detail: { reason: raced.reason } };
}

async function runD1DisabledKeepsB2Correction(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const { correctablePriorAnswers } = await import(
    "../lib/poju/decision-intake/answer-interpretation"
  );
  const opening = await input.fixture.captureLightSpecialOpening({
    label: "d1_disabled_corr_open",
    statement: input.fixture.MARCUS_PUBLIC_FIRST,
    locale: "en",
    sessionId: "sess_r3d1_disabled_corr",
    sourceTurnId: "sess_r3d1_disabled_corr_open",
    injectOutput: ({ request, statement, locale }) =>
      input.fixture.d1BuildOpeningSyntheticTurn({ request, statement, locale }),
  });
  if (opening.constructor_error || !opening.session) {
    return { status: "FAIL", detail: { reason: "disabled_opening_failed", error: opening.constructor_error } };
  }
  const priors = correctablePriorAnswers(opening.session, "later");
  const volunteeredPriors = priors.filter((row) =>
    row.role_code.includes("desired_outcome") ||
    row.role_code.includes("status_quo") ||
    row.role_code.includes("/option"),
  );
  if ((opening.session.intake_answer_sources ?? []).some((row) => (row.volunteered_bindings ?? []).length > 0)) {
    return { status: "FAIL", detail: { reason: "disabled_path_wrote_volunteered_bindings" } };
  }
  return {
    status: "PASS",
    detail: {
      prior_count: priors.length,
      volunteered_like_priors: volunteeredPriors.length,
    },
  };
}

async function runD1EnabledVolume(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const sessionId = "sess_r3d1_volume";
  const openingTurn = `${sessionId}_open`;
  const seed = input.fixture.firstTurnSession({
    sessionId,
    statement: input.fixture.MARCUS_PUBLIC_FIRST,
    locale: "en",
    sourceTurnId: openingTurn,
  });
  const clones = input.fixture.cloneAndAssertSameSeed(seed);
  const legacyOpening = await input.fixture.captureLegacyFirstTurn({
    label: "d1_volume_legacy_open",
    statement: input.fixture.MARCUS_PUBLIC_FIRST,
    locale: "en",
    sessionId,
    sourceTurnId: openingTurn,
    session: clones.left,
  });
  const d1Opening = await input.fixture.captureLightSpecialOpening({
    label: "d1_volume_open",
    statement: input.fixture.MARCUS_PUBLIC_FIRST,
    locale: "en",
    sessionId,
    sourceTurnId: openingTurn,
    session: clones.right,
    deliveryReadiness: true,
    injectOutput: ({ request, statement, locale }) =>
      input.fixture.d1BuildOpeningSyntheticTurn({
        request,
        statement,
        locale,
        volunteeredOpening: true,
      }),
  });
  legacyOpening.request_body = await input.fixture.buildMeasuredResponsesBody({
    messages: legacyOpening.messages,
    sessionId,
  });
  d1Opening.request_body = await input.fixture.buildMeasuredResponsesBody({
    messages: d1Opening.messages,
    sessionId,
  });
  const openingLegacyMeasure = input.fixture.measureLogicalFixed({
    instructions: legacyOpening.instructions,
    user: legacyOpening.user,
    history: input.fixture.legacyHistoryAndCurrent(legacyOpening.user).history,
    current_message: input.fixture.legacyHistoryAndCurrent(legacyOpening.user).current_message,
  });
  const openingD1Measure = input.fixture.measureLogicalFixed({
    instructions: d1Opening.instructions,
    user: d1Opening.user,
    history: d1Opening.request?.history ?? [],
    current_message: d1Opening.request?.current_message ?? null,
  });
  const openingReduction =
    openingLegacyMeasure.fixed_utf8 === 0
      ? 0
      : ((openingLegacyMeasure.fixed_utf8 - openingD1Measure.fixed_utf8) /
          openingLegacyMeasure.fixed_utf8) *
        100;
  if (d1Opening.constructor_error || !d1Opening.session) {
    return { status: "FAIL", detail: { reason: "d1_volume_opening_failed", error: d1Opening.constructor_error } };
  }
  const attached = await d1AttachAuthorized({
    fixture: input.fixture,
    round: d1Opening,
    turnId: openingTurn,
    assistantTurnId: `${sessionId}_asst_open`,
    now: input.fixture.DI21_SYNTH_NOW,
  });
  const pending = attached.pending;
  if (!pending) {
    return { status: "FAIL", detail: { reason: "d1_volume_opening_no_pending" } };
  }
  const role = pending.fact_role_codes[0] ?? "";
  const answer = input.fixture.d1SemanticAnswerForRole(role);
  const extra = "My biggest concern is losing my stable income if the startup fails.";
  const statement = `${answer.statement} ${extra}`;
  const extraOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, extra);
  const nowIso = new Date(Date.parse(input.fixture.DI21_SYNTH_NOW) + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const ordinaryTurn = `${sessionId}_ordinary`;
  const ordinaryClones = input.fixture.cloneAndAssertSameSeed(attached.session);
  const legacyOrdinary = await input.fixture.captureLegacyOrdinary({
    label: "d1_volume_legacy_ordinary",
    session: ordinaryClones.left,
    statement,
    sourceTurnId: ordinaryTurn,
    locale: "en",
    now: nowIso,
  });
  const d1Ordinary = await input.fixture.captureLightSpecialOrdinary({
    label: "d1_volume_ordinary",
    session: ordinaryClones.right,
    statement,
    sourceTurnId: ordinaryTurn,
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: input.fixture.d1LocatedChangesForRole({
          statement,
          roleCode: role,
          answer,
        }),
        volunteeredEvidence: [
          {
            need_id: "need:dc:DIR-DEF-STAKES",
            role_code: "stakes",
            kind: "reality_fact",
            source_quote: extra,
            source_start: extraOffsets.source_start,
            source_end: extraOffsets.source_end,
            certainty: "explicit",
          },
        ],
      }),
  });
  legacyOrdinary.request_body = await input.fixture.buildMeasuredResponsesBody({
    messages: legacyOrdinary.messages,
    sessionId,
  });
  d1Ordinary.request_body = await input.fixture.buildMeasuredResponsesBody({
    messages: d1Ordinary.messages,
    sessionId,
  });
  const ordinaryLegacyMeasure = input.fixture.measureLogicalFixed({
    instructions: legacyOrdinary.instructions,
    user: legacyOrdinary.user,
    history: input.fixture.legacyHistoryAndCurrent(legacyOrdinary.user).history,
    current_message: input.fixture.legacyHistoryAndCurrent(legacyOrdinary.user).current_message,
  });
  const ordinaryD1Measure = input.fixture.measureLogicalFixed({
    instructions: d1Ordinary.instructions,
    user: d1Ordinary.user,
    history: d1Ordinary.request?.history ?? [],
    current_message: d1Ordinary.request?.current_message ?? null,
  });
  const ordinaryReduction =
    ordinaryLegacyMeasure.fixed_utf8 === 0
      ? 0
      : ((ordinaryLegacyMeasure.fixed_utf8 - ordinaryD1Measure.fixed_utf8) /
          ordinaryLegacyMeasure.fixed_utf8) *
        100;
  const catalogHasRoles = (d1Opening.request?.inquiry.catalog ?? []).some(
    (row) => Array.isArray(row.fact_role_refs) && row.fact_role_refs.length > 0,
  );
  const detail = {
    opening_fixed_reduction_percent: Number(openingReduction.toFixed(2)),
    ordinary_fixed_reduction_percent: Number(ordinaryReduction.toFixed(2)),
    opening_call_count: d1Opening.call_count,
    ordinary_call_count: d1Ordinary.call_count,
    catalog_has_role_mapping: catalogHasRoles,
    opening_legacy_fixed_utf8: openingLegacyMeasure.fixed_utf8,
    opening_d1_fixed_utf8: openingD1Measure.fixed_utf8,
    ordinary_legacy_fixed_utf8: ordinaryLegacyMeasure.fixed_utf8,
    ordinary_d1_fixed_utf8: ordinaryD1Measure.fixed_utf8,
    actual_provider_call_count: 0,
  };
  console.log(`D1_VOLUME ${JSON.stringify(detail)}`);
  if (legacyOpening.constructor_error || legacyOrdinary.constructor_error) {
    return { status: "FAIL", detail: { ...detail, reason: "legacy_volume_capture_failed" } };
  }
  if (d1Opening.call_count !== 1 || d1Ordinary.call_count !== 1) {
    return { status: "FAIL", detail: { ...detail, reason: "primary_substitute_not_once" } };
  }
  if (!catalogHasRoles) {
    return { status: "FAIL", detail: { ...detail, reason: "d1_catalog_missing_role_mapping" } };
  }
  if (openingReduction < 60 || ordinaryReduction < 60) {
    return { status: "FAIL", detail: { ...detail, reason: "fixed_reduction_below_60" } };
  }
  if (!d1Opening.request_body || !d1Ordinary.request_body) {
    return { status: "FAIL", detail: { ...detail, reason: "responses_body_missing" } };
  }
  return { status: "PASS", detail };
}

function d1ConfirmableIds(
  inspected: Awaited<
    ReturnType<
      typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness
    >
  >,
): Set<string> {
  return new Set(inspected.confirmable_targets.map((row) => row.id));
}

function d1CaseMetrics(session: POJUSessionState, extra: Record<string, unknown> = {}) {
  const budget = session.decision_understanding?.budget;
  return {
    complexity_band: budget?.complexity_band ?? null,
    core_round_hard_cap: budget?.core_round_hard_cap ?? null,
    remaining_hard_budget: budget?.remaining_hard_budget ?? null,
    session_asked_count: budget?.session_asked_count ?? null,
    synthetic_call_count: extra.synthetic_call_count ?? null,
    ...extra,
  };
}

async function runD1B1OpeningSeedContract(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b1_seed",
    volunteeredOpening: true,
  });
  const session = boot.state.session;
  const dc = session.decision_context;
  const seed = (dc?.reality_facts ?? []).find(
    (row) => row.fact_id === `fact_dq_${dc?.context_id ?? ""}`,
  );
  const openingTurn = "sess_r3d1_b1_seed_open";
  const baseline = await input.inspect({
    session,
    now: new Date(boot.state.clockMs).toISOString(),
    persist_ok: true,
  });
  const baselineConfirmable = d1ConfirmableIds(baseline);
  const volunteeredOutcome = (dc?.reality_facts ?? []).find(
    (row) =>
      row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
  );
  const detailBase = {
    seed_id: seed?.fact_id ?? null,
    seed_confirmable: seed ? baselineConfirmable.has(seed.fact_id) : false,
    volunteered_confirmable: volunteeredOutcome
      ? baselineConfirmable.has(volunteeredOutcome.fact_id)
      : false,
    expected_statement: (
      dc?.definition.decision_question?.trim() ||
      session.original_question?.trim() ||
      input.fixture.MARCUS_PUBLIC_FIRST
    ).slice(0, 500),
  };
  if (!seed || !dc) {
    return { status: "FAIL", detail: { ...detailBase, reason: "real_seed_missing" } };
  }
  if (
    seed.source_stage !== "opening" ||
    seed.source_turn_id !== openingTurn ||
    seed.statement !== detailBase.expected_statement ||
    JSON.stringify(seed.fact_roles ?? []) !== JSON.stringify(["decision_question"]) ||
    JSON.stringify(seed.related_dir_ids ?? []) !== JSON.stringify(["DIR-DEF-QUESTION"])
  ) {
    return { status: "FAIL", detail: { ...detailBase, reason: "real_seed_contract_mismatch" } };
  }
  if (!baselineConfirmable.has(seed.fact_id)) {
    return { status: "FAIL", detail: { ...detailBase, reason: "real_seed_not_confirmable" } };
  }
  if (volunteeredOutcome && !baselineConfirmable.has(volunteeredOutcome.fact_id)) {
    return {
      status: "FAIL",
      detail: { ...detailBase, reason: "bound_volunteered_fact_not_confirmable" },
    };
  }

  const mutations: Array<{ name: string; apply: (next: POJUSessionState) => void }> = [
    {
      name: "seed_id",
      apply: (next) => {
        const fact = next.decision_context!.reality_facts.find((row) => row.fact_id === seed.fact_id);
        if (fact) fact.fact_id = "fact_dq_forged_seed";
      },
    },
    {
      name: "seed_statement",
      apply: (next) => {
        const fact = next.decision_context!.reality_facts.find((row) => row.fact_id === seed.fact_id);
        if (fact) fact.statement = "forged opening question text";
      },
    },
    {
      name: "seed_source",
      apply: (next) => {
        const fact = next.decision_context!.reality_facts.find((row) => row.fact_id === seed.fact_id);
        if (fact) fact.source_turn_id = "forged_opening_source";
      },
    },
    {
      name: "seed_extra_role",
      apply: (next) => {
        const fact = next.decision_context!.reality_facts.find((row) => row.fact_id === seed.fact_id);
        if (fact) fact.fact_roles = ["decision_question", "status_quo"];
      },
    },
  ];
  const mutationResults: Array<Record<string, unknown>> = [];
  for (const mutation of mutations) {
    const cloned = d1CloneSession(session);
    mutation.apply(cloned);
    const inspected = await input.inspect({
      session: cloned,
      now: new Date(boot.state.clockMs).toISOString(),
      persist_ok: true,
    });
    const ids = d1ConfirmableIds(inspected);
    const mutatedId =
      mutation.name === "seed_id" ? "fact_dq_forged_seed" : seed.fact_id;
    const stillConfirmable = ids.has(mutatedId);
    mutationResults.push({
      name: mutation.name,
      confirmable: stillConfirmable,
    });
    if (stillConfirmable) {
      return {
        status: "FAIL",
        detail: {
          ...detailBase,
          reason: `mutated_seed_still_confirmable:${mutation.name}`,
          mutations: mutationResults,
        },
      };
    }
  }
  const recovered = await runD1B1RecoveredOpeningSeedConfirmable({
    fixture: input.fixture,
    inspect: input.inspect,
  });
  if (recovered.status !== "PASS") {
    return {
      status: "FAIL",
      detail: {
        ...detailBase,
        mutations: mutationResults,
        recovery: recovered.detail,
        reason: "recovered_opening_seed_check_failed",
      },
    };
  }
  return {
    status: "PASS",
    detail: { ...detailBase, mutations: mutationResults, recovery: recovered.detail },
  };
}

async function runD1B1RecoveredOpeningSeedConfirmable(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL"; detail: unknown }> {
  const gibberish = "@@@@####!!!!";
  const discardedRound = await input.fixture.captureLightSpecialOpening({
    label: "d1_b1_open_bad",
    statement: gibberish,
    locale: "en",
    sessionId: "sess_r3d1_b1_recover",
    sourceTurnId: "turn_d1_b1_open_bad",
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.syntheticLightSpecialOutput({
        request,
        statement: gibberish,
        locale: "en",
        opening: {
          disposition: "unusable",
          evidence_summary: "opening cannot form a decision question",
        },
      }),
  });
  const discarded = discardedRound.session;
  if (!discarded) {
    return { status: "FAIL", detail: { reason: "rejected_opening_session_missing" } };
  }
  const nextStart = input.fixture.appendUserAuthoredMessage(discarded, {
    statement: input.fixture.MARCUS_PUBLIC_FIRST,
    sourceTurnId: "turn_d1_b1_open_valid_after",
  });
  nextStart.original_question = input.fixture.MARCUS_PUBLIC_FIRST;
  const validAfter = await input.fixture.captureLightSpecialOpening({
    label: "d1_b1_open_valid_after",
    statement: input.fixture.MARCUS_PUBLIC_FIRST,
    locale: "en",
    sessionId: "sess_r3d1_b1_recover",
    sourceTurnId: "turn_d1_b1_open_valid_after",
    session: nextStart,
    openingStash: discardedRound.opening_stash,
    deliveryReadiness: true,
    injectOutput: ({ request, statement, locale }) =>
      input.fixture.d1BuildOpeningSyntheticTurn({
        request,
        statement,
        locale,
        volunteeredOpening: true,
      }),
  });
  const session = validAfter.session;
  if (!session?.decision_context) {
    return {
      status: "FAIL",
      detail: {
        reason: "recovered_opening_session_missing",
        constructor_error: validAfter.constructor_error,
        opening_decision: validAfter.opening_decision,
      },
    };
  }
  const seed = (session.decision_context.reality_facts ?? []).find(
    (row) => row.fact_id === `fact_dq_${session.decision_context?.context_id ?? ""}`,
  );
  const inspected = await input.inspect({
    session,
    now: input.fixture.DI21_SYNTH_NOW,
    persist_ok: true,
  });
  const firstUser = (session.messages ?? []).find((row) => row.role === "user");
  const rejectedKept = (session.messages ?? []).some(
    (row) => row.client_id === "turn_d1_b1_open_bad" && row.content === gibberish,
  );
  const detail = {
    seed_id: seed?.fact_id ?? null,
    seed_source: seed?.source_turn_id ?? null,
    first_user_id: firstUser?.client_id ?? null,
    rejected_history_kept: rejectedKept,
    seed_confirmable: seed ? d1ConfirmableIds(inspected).has(seed.fact_id) : false,
  };
  if (!seed || seed.source_turn_id !== "turn_d1_b1_open_valid_after") {
    return { status: "FAIL", detail: { ...detail, reason: "recovered_seed_source_mismatch" } };
  }
  if (firstUser?.client_id === seed.source_turn_id) {
    return { status: "FAIL", detail: { ...detail, reason: "recovery_precondition_first_user_is_seed" } };
  }
  if (!rejectedKept) {
    return { status: "FAIL", detail: { ...detail, reason: "rejected_opening_history_lost" } };
  }
  if (!d1ConfirmableIds(inspected).has(seed.fact_id)) {
    return { status: "FAIL", detail: { ...detail, reason: "recovered_seed_not_confirmable" } };
  }
  return { status: "PASS", detail };
}

async function runD1B1MissingAsrVolunteered(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b1_asr",
    volunteeredOpening: true,
  });
  const pending = boot.state.pendingSentPlan;
  if (!pending) {
    return { status: "FAIL", detail: { reason: "opening_did_not_send_question" } };
  }
  const before = await input.inspect({
    session: boot.state.session,
    now: new Date(boot.state.clockMs).toISOString(),
    persist_ok: true,
  });
  const role = pending.fact_role_codes[0] ?? "";
  const pendingBare = input.fixture.bareLightInterviewRole(role);
  const extraFactNeed = before.missing.find(
    (row) =>
      input.fixture.bareLightInterviewRole(row.role_code) !== pendingBare &&
      row.need_ids.length > 0 &&
      !input.fixture.bareLightInterviewRole(row.role_code).includes("constraint"),
  );
  const extraConstraintNeed = before.missing.find(
    (row) =>
      input.fixture.bareLightInterviewRole(row.role_code).includes("constraint") &&
      input.fixture.bareLightInterviewRole(row.role_code) !== pendingBare &&
      row.need_ids.length > 0,
  );
  if (!extraFactNeed || !extraConstraintNeed) {
    return {
      status: "FAIL",
      detail: {
        reason: "missing_volunteered_targets",
        extra_fact: extraFactNeed?.role_code ?? null,
        extra_constraint: extraConstraintNeed?.role_code ?? null,
        pending_role: pendingBare,
      },
    };
  }
  const answer = input.fixture.d1SemanticAnswerForRole(role);
  const factAnswer = input.fixture.d1SemanticAnswerForRole(extraFactNeed.role_code);
  const constraintAnswer = input.fixture.d1SemanticAnswerForRole(extraConstraintNeed.role_code);
  const statement = `${answer.statement} ${factAnswer.statement} ${constraintAnswer.statement}`;
  const factOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, factAnswer.quote);
  const constraintOffsets = input.fixture.quoteOffsetsAgainstTrimmed(
    statement,
    constraintAnswer.quote,
  );
  const nowIso = new Date(boot.state.clockMs + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const userTurnId = "sess_r3d1_b1_asr_turn";
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: "d1_b1_asr_volunteered",
    session: boot.state.session,
    statement,
    sourceTurnId: userTurnId,
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: input.fixture.d1LocatedChangesForRole({
          statement,
          roleCode: role,
          answer: { ...answer, statement, quote: answer.quote },
        }),
        volunteeredEvidence: [
          {
            need_id: extraFactNeed.need_ids[0],
            role_code: extraFactNeed.role_code,
            kind: "reality_fact",
            source_quote: factAnswer.quote,
            source_start: factOffsets.source_start,
            source_end: factOffsets.source_end,
            certainty: "explicit",
          },
          {
            need_id: extraConstraintNeed.need_ids[0],
            role_code: extraConstraintNeed.role_code,
            kind: "constraint",
            source_quote: constraintAnswer.quote,
            source_start: constraintOffsets.source_start,
            source_end: constraintOffsets.source_end,
            certainty: "explicit",
            constraint_category: "responsibility",
            rigidity: "hard",
          },
        ],
      }),
  });
  const session = round.session ?? boot.state.session;
  const fact = (session.decision_context?.reality_facts ?? []).find(
    (row) => row.source_turn_id === userTurnId && row.statement === factAnswer.quote,
  );
  const constraint = (session.decision_context?.constraints ?? []).find(
    (row) => row.source_turn_id === userTurnId && row.statement === constraintAnswer.quote,
  );
  const intact = await input.inspect({
    session,
    now: nowIso,
    persist_ok: true,
  });
  const intactIds = d1ConfirmableIds(intact);
  if (!fact || !constraint) {
    return {
      status: "FAIL",
      detail: {
        reason: "ordinary_volunteered_write_missing",
        constructor_error: round.constructor_error,
        persist_error: round.persist_error,
        fact: Boolean(fact),
        constraint: Boolean(constraint),
      },
    };
  }
  if (!intactIds.has(fact.fact_id) || !intactIds.has(constraint.constraint_id)) {
    return {
      status: "FAIL",
      detail: { reason: "intact_volunteered_not_confirmable" },
    };
  }
  const strippedFact = d1CloneSession(session);
  strippedFact.intake_answer_sources = (strippedFact.intake_answer_sources ?? []).filter(
    (row) => row.source_turn_id !== userTurnId,
  );
  const strippedConstraint = d1CloneSession(session);
  strippedConstraint.intake_answer_sources = (
    strippedConstraint.intake_answer_sources ?? []
  ).filter((row) => row.source_turn_id !== userTurnId);
  const factInspect = await input.inspect({
    session: strippedFact,
    now: nowIso,
    persist_ok: true,
  });
  const constraintInspect = await input.inspect({
    session: strippedConstraint,
    now: nowIso,
    persist_ok: true,
  });
  const factStill = d1ConfirmableIds(factInspect).has(fact.fact_id);
  const constraintStill = d1ConfirmableIds(constraintInspect).has(constraint.constraint_id);
  const detail = {
    fact_id: fact.fact_id,
    constraint_id: constraint.constraint_id,
    fact_confirmable_without_asr: factStill,
    constraint_confirmable_without_asr: constraintStill,
    call_count: round.call_count,
  };
  if (factStill || constraintStill) {
    return {
      status: "FAIL",
      detail: { ...detail, reason: "missing_asr_degraded_to_ordinary_confirmable" },
    };
  }
  return { status: "PASS", detail };
}

async function d1RunCorrectionTurn(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  session: POJUSessionState;
  pending: D1PendingSentPlan;
  targetFactId: string;
  roleCode: string;
  statement: string;
  quote: string;
  sourceTurnId: string;
  nowIso: string;
  askNext?: boolean;
}): Promise<{
  round: Awaited<
    ReturnType<
      typeof import("./fixtures/di21-light-interview").captureLightSpecialOrdinary
    >
  >;
}> {
  const offsets = input.fixture.quoteOffsetsAgainstTrimmed(input.statement, input.quote);
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: input.sourceTurnId,
    session: input.session,
    statement: input.statement,
    sourceTurnId: input.sourceTurnId,
    locale: "en",
    now: input.nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) => {
      const output = input.fixture.syntheticLightSpecialOutput({
        request,
        statement: input.statement,
        locale: "en",
        classification: "correction",
        protectionKind: "valid_correction",
        changes: [
          {
            kind: "reality_fact",
            source_quote: input.quote,
            source_start: offsets.source_start,
            source_end: offsets.source_end,
            role_code_hint: input.roleCode,
            certainty: "explicit",
            text: input.quote,
          },
        ],
        correction: {
          target_fact_id: input.targetFactId,
          role_code: input.roleCode,
        },
      });
      if (input.askNext) {
        const selection = input.fixture.d1SelectCorrectionContinueNeed({
          request,
          correctedRoleCode: input.roleCode,
        });
        const copy = selection.selected_need_id
          ? input.fixture.d1QuestionCopyForNeed(selection.selected_need_id)
          : null;
        if (selection.selected_need_id && copy) {
          output.next = {
            need_id: selection.selected_need_id,
            question: copy.question,
            reason: "synthetic continues after a bound correction",
          };
          output.need_opinions = [
            {
              need_id: selection.selected_need_id,
              status: "relevant_now",
              rationale: "synthetic continues after a bound correction",
            },
          ];
          output.suggestions = copy.suggestions;
        }
      }
      return output;
    },
  });
  return { round };
}

async function runD1B2OpeningVolunteeredCorrectionWrite(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b2_open_corr",
    volunteeredOpening: true,
  });
  const pending = boot.state.pendingSentPlan;
  const oldFact = (boot.state.session.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
  );
  if (!pending || !oldFact) {
    return {
      status: "FAIL",
      detail: { reason: "opening_correction_precondition_missing" },
    };
  }
  const pendingBare = input.fixture.bareLightInterviewRole(pending.fact_role_codes[0] ?? "");
  if (pendingBare === "desired_outcome") {
    return {
      status: "FAIL",
      detail: { reason: "opening_question_authorized_corrected_role" },
    };
  }
  const asrBefore = JSON.stringify(boot.state.session.intake_answer_sources ?? []);
  const openingAsrBefore = JSON.stringify(
    (boot.state.session.intake_answer_sources ?? []).find((row) => row.turn_kind === "opening") ??
      null,
  );
  const authorizedBefore = [...(pending.fact_role_codes ?? [])];
  const statement = "Correction: I now want a path that keeps a stable income first.";
  const quote = "keeps a stable income first";
  const nowIso = new Date(boot.state.clockMs + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const roleCode = "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome";
  const { round } = await d1RunCorrectionTurn({
    fixture: input.fixture,
    session: boot.state.session,
    pending,
    targetFactId: oldFact.fact_id,
    roleCode,
    statement,
    quote,
    sourceTurnId: "sess_r3d1_b2_open_corr_turn",
    nowIso,
  });
  const session = round.session ?? boot.state.session;
  const kept = (session.decision_context?.reality_facts ?? []).find(
    (row) => row.fact_id === oldFact.fact_id,
  );
  const written = (session.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_turn_id === "sess_r3d1_b2_open_corr_turn" &&
      row.statement === quote,
  );
  const asrAfter = session.intake_answer_sources ?? [];
  const openingAsr = asrAfter.find((row) => row.turn_kind === "opening");
  const currentAsr = asrAfter.find(
    (row) => row.source_turn_id === "sess_r3d1_b2_open_corr_turn",
  );
  const lastSentRoles =
    session.decision_understanding?.last_sent_question?.fact_role_codes ?? [];
  const detail = {
    constructor_error: round.constructor_error,
    parse_ok: round.parse_ok,
    persist_error: round.persist_error,
    ask_error: round.ask_error ?? null,
    catalog_has_target: Boolean(
      ((round.request as { correctable_prior_answers?: Array<{ fact_ids?: string[] }> } | null)
        ?.correctable_prior_answers ?? []
      ).some((row) => (row.fact_ids ?? []).includes(oldFact.fact_id)),
    ),
    old_fact_kept: Boolean(kept),
    new_fact_id: written?.fact_id ?? null,
    corrects_fact_ids: written?.corrects_fact_ids ?? [],
    opening_asr_bindings: openingAsr?.volunteered_bindings?.length ?? 0,
    opening_asr_unchanged: JSON.stringify(openingAsr ?? null) === openingAsrBefore,
    current_authorized_roles: currentAsr?.authorized_role_codes ?? [],
    last_sent_roles: lastSentRoles,
    authorized_before: authorizedBefore,
    asr_before_len: asrBefore.length,
    call_count: round.call_count,
  };
  if (round.persist_error) {
    return { status: "FAIL", detail: { ...detail, reason: "correction_persist_failed" } };
  }
  if (!written) {
    return { status: "FAIL", detail: { ...detail, reason: "correction_fact_not_written" } };
  }
  if (
    JSON.stringify(written.corrects_fact_ids ?? []) !== JSON.stringify([oldFact.fact_id]) ||
    !kept
  ) {
    return { status: "FAIL", detail: { ...detail, reason: "correction_target_mismatch" } };
  }
  if ((currentAsr?.authorized_role_codes ?? []).some((code) => code.includes("desired_outcome"))) {
    return {
      status: "FAIL",
      detail: { ...detail, reason: "correction_expanded_current_authorization" },
    };
  }
  if ((openingAsr?.volunteered_bindings ?? []).length === 0) {
    return { status: "FAIL", detail: { ...detail, reason: "opening_asr_bindings_lost" } };
  }
  if (JSON.stringify(openingAsr ?? null) !== openingAsrBefore) {
    return { status: "FAIL", detail: { ...detail, reason: "opening_asr_forged" } };
  }
  return { status: "PASS", detail };
}

async function runD1B2OrdinaryVolunteeredStakesCorrectionWrite(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b2_stakes_corr",
    volunteeredOpening: true,
  });
  const pending = boot.state.pendingSentPlan;
  if (!pending) {
    return { status: "FAIL", detail: { reason: "opening_did_not_send_question" } };
  }
  const inspected = await input.inspect({
    session: boot.state.session,
    now: new Date(boot.state.clockMs).toISOString(),
    persist_ok: true,
  });
  const stakesNeed = inspected.missing.find((row) => row.role_code === "stakes");
  if (!stakesNeed?.need_ids[0]) {
    return { status: "FAIL", detail: { reason: "stakes_not_missing_for_ordinary_volunteered" } };
  }
  const role = pending.fact_role_codes[0] ?? "";
  const answer = input.fixture.d1SemanticAnswerForRole(role);
  const stakesAnswer = input.fixture.d1SemanticAnswerForRole("stakes");
  const statement = `${answer.statement} ${stakesAnswer.statement}`;
  const stakesOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, stakesAnswer.quote);
  const nowIso = new Date(boot.state.clockMs + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const volunteeredTurn = "sess_r3d1_b2_stakes_vol";
  const volunteeredRound = await input.fixture.captureLightSpecialOrdinary({
    label: volunteeredTurn,
    session: boot.state.session,
    statement,
    sourceTurnId: volunteeredTurn,
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: input.fixture.d1LocatedChangesForRole({
          statement,
          roleCode: role,
          answer: { ...answer, statement, quote: answer.quote },
        }),
        volunteeredEvidence: [
          {
            need_id: stakesNeed.need_ids[0],
            role_code: "stakes",
            kind: "reality_fact",
            source_quote: stakesAnswer.quote,
            source_start: stakesOffsets.source_start,
            source_end: stakesOffsets.source_end,
            certainty: "explicit",
          },
        ],
      }),
  });
  let session = volunteeredRound.session ?? boot.state.session;
  const attached = await d1AttachAuthorized({
    fixture: input.fixture,
    round: volunteeredRound,
    turnId: volunteeredTurn,
    assistantTurnId: "sess_r3d1_b2_stakes_asst",
    now: nowIso,
  });
  session = attached.session;
  const oldFact = (session.decision_context?.reality_facts ?? []).find(
    (row) => row.source_turn_id === volunteeredTurn && (row.fact_roles ?? []).includes("stakes"),
  );
  const nextPending = attached.pending;
  if (!oldFact || !nextPending) {
    return {
      status: "FAIL",
      detail: {
        reason: "ordinary_stakes_or_next_question_missing",
        constructor_error: volunteeredRound.constructor_error,
        attach_error: attached.attach_error,
      },
    };
  }
  if (nextPending.fact_role_codes.some((code) => code.includes("stakes"))) {
    return { status: "FAIL", detail: { reason: "next_question_authorized_stakes" } };
  }
  const corrNow = new Date(boot.state.clockMs + 120_000).toISOString();
  await input.fixture.setDi21DateClock(corrNow);
  const corrStatement = "Correction: a wrong choice could cost my household stability.";
  const corrQuote = "cost my household stability";
  const { round } = await d1RunCorrectionTurn({
    fixture: input.fixture,
    session,
    pending: nextPending,
    targetFactId: oldFact.fact_id,
    roleCode: "v1/dir/DIR-DEF-STAKES/role/stakes",
    statement: corrStatement,
    quote: corrQuote,
    sourceTurnId: "sess_r3d1_b2_stakes_corr_turn",
    nowIso: corrNow,
  });
  const after = round.session ?? session;
  const written = (after.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_turn_id === "sess_r3d1_b2_stakes_corr_turn" && row.statement === corrQuote,
  );
  const kept = (after.decision_context?.reality_facts ?? []).find(
    (row) => row.fact_id === oldFact.fact_id,
  );
  const currentAsr = (after.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === "sess_r3d1_b2_stakes_corr_turn",
  );
  const detail = {
    constructor_error: round.constructor_error,
    parse_ok: round.parse_ok,
    persist_error: round.persist_error,
    written: Boolean(written),
    corrects_fact_ids: written?.corrects_fact_ids ?? [],
    old_kept: Boolean(kept),
    sent_roles: nextPending.fact_role_codes,
    current_authorized_roles: currentAsr?.authorized_role_codes ?? [],
    call_count: (volunteeredRound.call_count ?? 0) + (round.call_count ?? 0),
  };
  if (nextPending.fact_role_codes.some((code) => code.includes("stakes"))) {
    return { status: "FAIL", detail: { ...detail, reason: "stakes_correction_sent_role_was_stakes" } };
  }
  if ((currentAsr?.authorized_role_codes ?? []).some((code) => code.includes("stakes"))) {
    return {
      status: "FAIL",
      detail: { ...detail, reason: "stakes_correction_expanded_current_authorization" },
    };
  }
  if (round.persist_error) {
    return { status: "FAIL", detail: { ...detail, reason: "ordinary_stakes_correction_persist_failed" } };
  }
  if (!written || !kept) {
    return { status: "FAIL", detail: { ...detail, reason: "ordinary_stakes_correction_not_written" } };
  }
  if (JSON.stringify(written.corrects_fact_ids ?? []) !== JSON.stringify([oldFact.fact_id])) {
    return { status: "FAIL", detail: { ...detail, reason: "ordinary_stakes_corrects_mismatch" } };
  }
  return { status: "PASS", detail };
}

function d1ParseRejectedStatusReason(
  constructorError: string | null | undefined,
): { status: "rejected"; reason: string } | null {
  const raw = constructorError?.trim() ?? "";
  const wrapped = /^(?:light_special_)?rejected:([a-z0-9_]+)$/.exec(raw);
  if (!wrapped?.[1]) return null;
  return { status: "rejected", reason: wrapped[1] };
}

async function runD1B2CorrectionNegative(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  mode: "wrong_binding";
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b2_neg_wrong_binding",
    volunteeredOpening: true,
  });
  const pending = boot.state.pendingSentPlan;
  const oldFact = (boot.state.session.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
  );
  if (!pending || !oldFact) {
    return { status: "FAIL", detail: { reason: "negative_precondition_missing" } };
  }
  const clock = boot.state.clockMs + 60_000;
  const nowIso = new Date(clock).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const before = boot.state.session;
  const factsBefore = JSON.stringify(before.decision_context?.reality_facts ?? []);
  const constraintsBefore = JSON.stringify(before.decision_context?.constraints ?? []);
  const askedBefore = before.decision_understanding?.budget.session_asked_count ?? null;
  const remainingBefore = before.decision_understanding?.budget.remaining_hard_budget ?? null;
  const lastSentBefore = before.decision_understanding?.last_sent_question?.plan_id ?? null;
  const assistantBefore = (before.messages ?? []).filter((row) => row.role === "assistant").length;
  const { round } = await d1RunCorrectionTurn({
    fixture: input.fixture,
    session: before,
    pending,
    targetFactId: "fact_missing_target",
    roleCode: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
    statement: "Correction: I now want a path that protects household stability.",
    quote: "protects household stability",
    sourceTurnId: "sess_r3d1_b2_neg_wrong_binding_turn",
    nowIso,
  });
  const after = round.session ?? before;
  const wrote = (after.decision_context?.reality_facts ?? []).some(
    (row) =>
      row.source_turn_id === "sess_r3d1_b2_neg_wrong_binding_turn" &&
      row.statement === "protects household stability",
  );
  const parsedReject = d1ParseRejectedStatusReason(round.constructor_error);
  const askedAfter = after.decision_understanding?.budget.session_asked_count ?? null;
  const remainingAfter = after.decision_understanding?.budget.remaining_hard_budget ?? null;
  const lastSentAfter = after.decision_understanding?.last_sent_question?.plan_id ?? null;
  const assistantAfter = (after.messages ?? []).filter((row) => row.role === "assistant").length;
  const detail = {
    mode: input.mode,
    constructor_error: round.constructor_error,
    parse_ok: round.parse_ok,
    reject_status: parsedReject?.status ?? null,
    reject_reason: parsedReject?.reason ?? null,
    wrote,
    facts_before: (before.decision_context?.reality_facts ?? []).length,
    facts_after: (after.decision_context?.reality_facts ?? []).length,
    facts_unchanged: JSON.stringify(after.decision_context?.reality_facts ?? []) === factsBefore,
    constraints_unchanged:
      JSON.stringify(after.decision_context?.constraints ?? []) === constraintsBefore,
    asked_before: askedBefore,
    asked_after: askedAfter,
    remaining_hard_budget_before: remainingBefore,
    remaining_hard_budget_after: remainingAfter,
    last_sent_before: lastSentBefore,
    last_sent_after: lastSentAfter,
    assistant_before: assistantBefore,
    assistant_after: assistantAfter,
    authorized_question: round.authorized_question,
    call_count: round.call_count,
  };
  if (round.parse_ok !== false) {
    return { status: "FAIL", detail: { ...detail, reason: "wrong_binding_parse_ok_not_false" } };
  }
  if (parsedReject?.status !== "rejected" || parsedReject.reason !== "correction_target_missing") {
    return { status: "FAIL", detail: { ...detail, reason: "wrong_binding_reject_reason_mismatch" } };
  }
  if (wrote || !detail.facts_unchanged || !detail.constraints_unchanged) {
    return { status: "FAIL", detail: { ...detail, reason: "wrong_binding_wrote_or_mutated" } };
  }
  if (
    askedAfter !== askedBefore ||
    remainingAfter !== remainingBefore ||
    lastSentAfter !== lastSentBefore ||
    assistantAfter !== assistantBefore ||
    Boolean(round.authorized_question)
  ) {
    return { status: "FAIL", detail: { ...detail, reason: "wrong_binding_send_or_budget_changed" } };
  }
  return { status: "PASS", detail };
}

async function runD1B2AlreadyCorrectedParseReject(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const special = await import("../lib/poju/decision-intake/light-interview-special");
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b2_already",
    volunteeredOpening: true,
  });
  const pending = boot.state.pendingSentPlan;
  const oldFact = (boot.state.session.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
  );
  if (!pending || !oldFact) {
    return { status: "FAIL", detail: { reason: "already_corrected_precondition_missing" } };
  }
  const firstNow = new Date(boot.state.clockMs + 60_000).toISOString();
  await input.fixture.setDi21DateClock(firstNow);
  const askedBeforeFirst = boot.state.session.decision_understanding?.budget.session_asked_count ?? 0;
  const lastSentBeforeFirst =
    boot.state.session.decision_understanding?.last_sent_question?.plan_id ?? null;
  const assistantBeforeFirst = (boot.state.session.messages ?? []).filter(
    (row) => row.role === "assistant",
  ).length;
  const first = await d1RunCorrectionTurn({
    fixture: input.fixture,
    session: boot.state.session,
    pending,
    targetFactId: oldFact.fact_id,
    roleCode: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
    statement: "Correction: I now want a path that keeps a stable income first.",
    quote: "keeps a stable income first",
    sourceTurnId: "sess_r3d1_b2_already_first",
    nowIso: firstNow,
    askNext: true,
  });
  const corrected = first.round.session ?? boot.state.session;
  const firstWrite = (corrected.decision_context?.reality_facts ?? []).find((row) =>
    (row.corrects_fact_ids ?? []).includes(oldFact.fact_id),
  );
  const inspected = await input.inspect({
    session: corrected,
    now: firstNow,
    persist_ok: !first.round.persist_error,
  });
  const continueDiagnostic = {
    turn_result: first.round.turn_result,
    ask_error: first.round.ask_error ?? null,
    selected_need_id: first.round.selected_need_id,
    disposition: inspected.disposition,
    blocked_reason: inspected.blocked_reason ?? null,
    missing: inspected.missing,
    material_gap_need_ids: inspected.material_gap_need_ids,
    confirmable_targets: inspected.confirmable_targets,
    can_send_another_ordinary_question: inspected.can_send_another_ordinary_question,
    plan: first.round.plan
      ? {
          plan_id: first.round.plan.plan_id ?? null,
          need_ids: first.round.plan.need_ids ?? [],
          fact_role_codes: first.round.plan.fact_role_codes ?? [],
          question_text: first.round.plan.question_text ?? null,
        }
      : null,
    authorized_question: first.round.authorized_question,
    asked_before_first: askedBeforeFirst,
    asked_after_first: corrected.decision_understanding?.budget.session_asked_count ?? null,
    last_sent_before_first: lastSentBeforeFirst,
    last_sent_after_first:
      corrected.decision_understanding?.last_sent_question?.plan_id ?? null,
    assistant_before_first: assistantBeforeFirst,
    assistant_after_first: (corrected.messages ?? []).filter((row) => row.role === "assistant")
      .length,
  };
  if (!firstWrite || first.round.persist_error) {
    return {
      status: "FAIL",
      detail: {
        reason: "already_corrected_setup_write_failed",
        constructor_error: first.round.constructor_error,
        persist_error: first.round.persist_error,
        continue_path: continueDiagnostic,
      },
    };
  }
  if (
    inspected.disposition !== "continue_collecting" ||
    inspected.missing.length === 0 ||
    !first.round.plan ||
    !first.round.authorized_question ||
    (first.round.plan.fact_role_codes ?? []).some((code) => code.includes("desired_outcome"))
  ) {
    return {
      status: "FAIL",
      detail: {
        reason: "already_corrected_setup_continue_plan_missing",
        continue_path: continueDiagnostic,
      },
    };
  }
  if (
    (corrected.decision_understanding?.budget.session_asked_count ?? 0) !== askedBeforeFirst ||
    (corrected.decision_understanding?.last_sent_question?.plan_id ?? null) !== lastSentBeforeFirst
  ) {
    return {
      status: "FAIL",
      detail: {
        reason: "already_corrected_setup_sent_or_consumed_next_question",
        continue_path: continueDiagnostic,
      },
    };
  }
  const secondStatement = "Correction: I now want a path that protects household stability.";
  const secondQuote = "protects household stability";
  const secondTurn = "sess_r3d1_b2_already_second";
  const inbound = input.fixture.appendUserAuthoredMessage(corrected, {
    statement: secondStatement,
    sourceTurnId: secondTurn,
    timestamp: new Date(boot.state.clockMs + 120_000).toISOString(),
  });
  const understanding = await input.fixture.buildUnderstandingFromSession(inbound);
  const built = special.buildLightSpecialInterviewRequest({
    session: inbound,
    understanding,
    locale: "en",
    init_only: false,
    current_message: { id: secondTurn, text: secondStatement },
    d1_volunteered_correction: true,
  });
  if (!built.ok) {
    return {
      status: "FAIL",
      detail: {
        reason: "already_corrected_request_build_failed",
        build: `${built.status}:${built.reason}`,
        continue_path: continueDiagnostic,
      },
    };
  }
  const offsets = input.fixture.quoteOffsetsAgainstTrimmed(secondStatement, secondQuote);
  const factsBefore = JSON.stringify(inbound.decision_context?.reality_facts ?? []);
  const constraintsBefore = JSON.stringify(inbound.decision_context?.constraints ?? []);
  const askedBefore = inbound.decision_understanding?.budget.session_asked_count ?? 0;
  const parsed = special.parseLightSpecialInterviewOutput(
    input.fixture.syntheticLightSpecialOutput({
      request: built.request,
      statement: secondStatement,
      locale: "en",
      classification: "correction",
      protectionKind: "valid_correction",
      changes: [
        {
          kind: "reality_fact",
          source_quote: secondQuote,
          source_start: offsets.source_start,
          source_end: offsets.source_end,
          role_code_hint: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
          certainty: "explicit",
          text: secondQuote,
        },
      ],
      correction: {
        target_fact_id: oldFact.fact_id,
        role_code: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
      },
    }),
    built.request,
    inbound,
    built.binding,
    understanding,
    true,
  );
  const askedAfter = inbound.decision_understanding?.budget.session_asked_count ?? 0;
  const detail = {
    continue_path: continueDiagnostic,
    parse_ok: parsed.ok,
    parse_status: parsed.ok ? "ok" : parsed.status,
    parse_reason: parsed.ok ? null : parsed.reason,
    facts_unchanged: JSON.stringify(inbound.decision_context?.reality_facts ?? []) === factsBefore,
    constraints_unchanged:
      JSON.stringify(inbound.decision_context?.constraints ?? []) === constraintsBefore,
    asked_before: askedBefore,
    asked_after: askedAfter,
    first_write_id: firstWrite.fact_id,
  };
  if (parsed.ok || parsed.status !== "rejected" || parsed.reason !== "correction_target_superseded") {
    return { status: "FAIL", detail: { ...detail, reason: "already_corrected_parse_not_superseded" } };
  }
  if (!detail.facts_unchanged || !detail.constraints_unchanged || askedAfter !== askedBefore) {
    return { status: "FAIL", detail: { ...detail, reason: "already_corrected_state_changed" } };
  }
  return { status: "PASS", detail };
}

async function d1MarcusFirstDesiredOutcomeCorrection(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  sessionId: string;
  askNext?: boolean;
}): Promise<{
  boot: Awaited<ReturnType<typeof d1BootstrapSession>>;
  pending: D1PendingSentPlan;
  oldFact: NonNullable<POJUSessionState["decision_context"]>["reality_facts"][number];
  round: Awaited<
    ReturnType<typeof import("./fixtures/di21-light-interview").captureLightSpecialOrdinary>
  >;
  session: POJUSessionState;
  newFact: NonNullable<POJUSessionState["decision_context"]>["reality_facts"][number] | undefined;
  nowIso: string;
} | { error: string }> {
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: input.sessionId,
    volunteeredOpening: true,
  });
  const pending = boot.state.pendingSentPlan;
  const oldFact = (boot.state.session.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
  );
  if (!pending || !oldFact) return { error: "correction_precondition_missing" };
  const nowIso = new Date(boot.state.clockMs + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const { round } = await d1RunCorrectionTurn({
    fixture: input.fixture,
    session: boot.state.session,
    pending,
    targetFactId: oldFact.fact_id,
    roleCode: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
    statement: "Correction: I now want a path that keeps a stable income first.",
    quote: "keeps a stable income first",
    sourceTurnId: `${input.sessionId}_corr`,
    nowIso,
    askNext: input.askNext === true,
  });
  const session = round.session ?? boot.state.session;
  const newFact = (session.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_turn_id === `${input.sessionId}_corr` &&
      (row.corrects_fact_ids ?? []).includes(oldFact.fact_id),
  );
  return { boot, pending, oldFact, round, session, newFact, nowIso };
}

function d1CorrectionAuditSnapshot(
  session: POJUSessionState,
  sourceTurnId: string,
) {
  const asr = (session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === sourceTurnId,
  );
  return {
    classification: asr?.interpretation?.classification ?? null,
    authorized_role_codes: asr?.authorized_role_codes ?? [],
    sent_question_id: asr?.sent_question_id ?? null,
    writes: (asr?.interpretation?.writes ?? []).map((write) => ({
      kind: write.kind,
      dir_id: write.dir_id,
      fact_role: write.fact_role,
      verification_level: write.verification_level,
      corrects_fact_ids: write.corrects_fact_ids,
      locators: write.locators,
    })),
  };
}

async function runD1B2CorrectionPostWriteBusiness(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const setup = await d1MarcusFirstDesiredOutcomeCorrection({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b2_post_write",
  });
  if ("error" in setup) {
    return { status: "FAIL", detail: { reason: setup.error } };
  }
  const inspected = await input.inspect({
    session: setup.session,
    now: setup.nowIso,
    persist_ok: !setup.round.persist_error,
  });
  const confirmableIds = new Set(
    inspected.confirmable_targets.filter((row) => row.kind === "fact").map((row) => row.id),
  );
  const unansweredMissing = inspected.missing.filter((row) => row.role_code !== "desired_outcome");
  const asr = d1CorrectionAuditSnapshot(setup.session, "sess_r3d1_b2_post_write_corr");
  const detail = {
    disposition: inspected.disposition,
    blocked_reason: inspected.blocked_reason ?? null,
    missing: inspected.missing,
    material_gap_need_ids: inspected.material_gap_need_ids,
    confirmable_targets: inspected.confirmable_targets,
    can_send_another_ordinary_question: inspected.can_send_another_ordinary_question,
    old_fact_id: setup.oldFact.fact_id,
    new_fact_id: setup.newFact?.fact_id ?? null,
    corrects_fact_ids: setup.newFact?.corrects_fact_ids ?? [],
    asr,
    original_sent_roles: setup.pending.fact_role_codes,
    remaining_hard_budget:
      setup.session.decision_understanding?.budget.remaining_hard_budget ?? null,
    plan: setup.round.plan
      ? {
          plan_id: setup.round.plan.plan_id ?? null,
          need_ids: setup.round.plan.need_ids ?? [],
          question_text: setup.round.plan.question_text ?? null,
        }
      : null,
    authorized_question: setup.round.authorized_question,
    ask_error: setup.round.ask_error ?? null,
    constructor_error: setup.round.constructor_error,
    persist_error: setup.round.persist_error,
    call_count: setup.round.call_count,
  };
  if (!setup.newFact || setup.round.persist_error) {
    return { status: "FAIL", detail: { ...detail, reason: "post_write_correction_missing" } };
  }
  if (JSON.stringify(setup.newFact.corrects_fact_ids ?? []) !== JSON.stringify([setup.oldFact.fact_id])) {
    return { status: "FAIL", detail: { ...detail, reason: "post_write_corrects_mismatch" } };
  }
  if (asr.classification !== "correction" || asr.writes.length === 0) {
    return { status: "FAIL", detail: { ...detail, reason: "post_write_asr_audit_missing" } };
  }
  if (confirmableIds.has(setup.oldFact.fact_id)) {
    return { status: "FAIL", detail: { ...detail, reason: "corrected_original_still_confirmable" } };
  }
  if (!confirmableIds.has(setup.newFact.fact_id)) {
    return { status: "FAIL", detail: { ...detail, reason: "corrected_replacement_not_confirmable" } };
  }
  if (unansweredMissing.length === 0) {
    return { status: "FAIL", detail: { ...detail, reason: "unanswered_required_roles_missing_from_missing" } };
  }
  if (inspected.missing.some((row) => row.role_code === "desired_outcome")) {
    return { status: "FAIL", detail: { ...detail, reason: "desired_outcome_still_listed_missing" } };
  }
  if (inspected.disposition === "ready_for_review") {
    return { status: "FAIL", detail: { ...detail, reason: "post_write_false_complete" } };
  }
  if (
    inspected.missing.length > 0 &&
    inspected.material_gap_need_ids.length === 0 &&
    inspected.disposition !== "continue_collecting"
  ) {
    return {
      status: "FAIL",
      detail: { ...detail, reason: "post_write_blocked_with_real_missing" },
    };
  }
  return { status: "PASS", detail };
}

async function runD1B2CorrectionContinueAfterWrite(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const setup = await d1MarcusFirstDesiredOutcomeCorrection({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b2_continue",
    askNext: true,
  });
  if ("error" in setup) {
    return { status: "FAIL", detail: { reason: setup.error } };
  }
  const inspected = await input.inspect({
    session: setup.session,
    now: setup.nowIso,
    persist_ok: !setup.round.persist_error,
  });
  const selectedNeed = setup.round.plan?.need_ids?.[0] ?? setup.round.selected_need_id;
  const selectedRoles = setup.round.plan?.fact_role_codes ?? [];
  const detailBase = {
    disposition: inspected.disposition,
    blocked_reason: inspected.blocked_reason ?? null,
    missing: inspected.missing,
    material_gap_need_ids: inspected.material_gap_need_ids,
    confirmable_targets: inspected.confirmable_targets,
    can_send_another_ordinary_question: inspected.can_send_another_ordinary_question,
    selected_need_id: selectedNeed,
    selected_roles: selectedRoles,
    plan: setup.round.plan
      ? {
          plan_id: setup.round.plan.plan_id ?? null,
          need_ids: setup.round.plan.need_ids ?? [],
          question_text: setup.round.plan.question_text ?? null,
        }
      : null,
    authorized_question: setup.round.authorized_question,
    ask_error: setup.round.ask_error ?? null,
    turn_result: setup.round.turn_result,
    call_count: setup.round.call_count,
  };
  if (!setup.newFact || setup.round.persist_error) {
    return { status: "FAIL", detail: { ...detailBase, reason: "continue_correction_missing" } };
  }
  if (inspected.disposition !== "continue_collecting") {
    return { status: "FAIL", detail: { ...detailBase, reason: "continue_not_collecting" } };
  }
  if (inspected.missing.some((row) => row.role_code === "desired_outcome")) {
    return { status: "FAIL", detail: { ...detailBase, reason: "continue_reasked_corrected_outcome" } };
  }
  if (!inspected.missing.some((row) => row.role_code === "stakes")) {
    return { status: "FAIL", detail: { ...detailBase, reason: "continue_stakes_marked_complete" } };
  }
  if (
    !setup.round.plan ||
    !setup.round.authorized_question ||
    selectedRoles.some((code) => code.includes("desired_outcome"))
  ) {
    return { status: "FAIL", detail: { ...detailBase, reason: "continue_plan_or_authorization_missing" } };
  }
  const attached = await d1AttachAuthorized({
    fixture: input.fixture,
    round: setup.round,
    turnId: "sess_r3d1_b2_continue_corr",
    assistantTurnId: "sess_r3d1_b2_continue_asst",
    now: setup.nowIso,
  });
  if (!attached.attach_success || !attached.actual_assistant_message_added || !attached.pending) {
    return {
      status: "FAIL",
      detail: {
        ...detailBase,
        attach_attempted: attached.attach_attempted,
        attach_success: attached.attach_success,
        attach_error: attached.attach_error,
        reason: "continue_attach_failed",
      },
    };
  }
  const nextRole = attached.pending.fact_role_codes[0] ?? "";
  const nextAnswer = input.fixture.d1SemanticAnswerForRole(nextRole);
  const nextNow = new Date(setup.boot.state.clockMs + 120_000).toISOString();
  await input.fixture.setDi21DateClock(nextNow);
  const nextRound = await input.fixture.captureLightSpecialOrdinary({
    label: "sess_r3d1_b2_continue_next",
    session: attached.session,
    statement: nextAnswer.statement,
    sourceTurnId: "sess_r3d1_b2_continue_next",
    locale: "en",
    now: nextNow,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement: nextAnswer.statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: attached.pending!.need_ids,
        authorizedRoleCodes: attached.pending!.fact_role_codes,
        changes: input.fixture.d1LocatedChangesForRole({
          statement: nextAnswer.statement,
          roleCode: nextRole,
          answer: nextAnswer,
        }),
      }),
  });
  const nextSession = nextRound.session ?? attached.session;
  const nextWrite = (nextSession.decision_context?.reality_facts ?? []).find(
    (row) => row.source_turn_id === "sess_r3d1_b2_continue_next",
  );
  const detail = {
    ...detailBase,
    attach_success: attached.attach_success,
    assistant_added: attached.actual_assistant_message_added,
    next_role: nextRole,
    next_write: Boolean(nextWrite),
    next_constructor_error: nextRound.constructor_error,
    next_persist_error: nextRound.persist_error,
    next_call_count: nextRound.call_count,
  };
  if (nextRound.constructor_error || nextRound.persist_error || !nextWrite) {
    return { status: "FAIL", detail: { ...detail, reason: "continue_next_answer_not_written" } };
  }
  return { status: "PASS", detail };
}

async function runD1B2CorrectionInheritedEvidenceTamper(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const setup = await d1MarcusFirstDesiredOutcomeCorrection({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b2_inherit_tamper",
  });
  if ("error" in setup || !setup.newFact) {
    return { status: "FAIL", detail: { reason: "tamper_setup_correction_missing" } };
  }
  const tampers: Array<{ name: string; session: POJUSessionState }> = [];
  const targetTamper = d1CloneSession(setup.session);
  const targetFact = (targetTamper.decision_context?.reality_facts ?? []).find(
    (row) => row.fact_id === setup.newFact!.fact_id,
  );
  if (targetFact) targetFact.corrects_fact_ids = ["fact_forged_correction_target"];
  tampers.push({ name: "correction_target_id", session: targetTamper });

  const auditTamper = d1CloneSession(setup.session);
  const audit = (auditTamper.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === "sess_r3d1_b2_inherit_tamper_corr",
  );
  if (audit?.interpretation?.writes[0]) {
    audit.interpretation.writes[0].corrects_fact_ids = ["fact_forged_correction_target"];
    audit.interpretation.writes[0].dir_id = "DIR-DEF-STAKES";
    audit.interpretation.writes[0].fact_role = "stakes";
  }
  tampers.push({ name: "asr_audit_target_dir_role", session: auditTamper });

  const locatorTamper = d1CloneSession(setup.session);
  const locatorFact = (locatorTamper.decision_context?.reality_facts ?? []).find(
    (row) => row.fact_id === setup.newFact!.fact_id,
  );
  if (locatorFact) {
    locatorFact.source_turn_id = "forged_correction_source";
    locatorFact.statement = "forged correction quote";
  }
  const locatorAsr = (locatorTamper.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === "sess_r3d1_b2_inherit_tamper_corr",
  );
  if (locatorAsr?.interpretation?.writes[0]?.locators[0]) {
    locatorAsr.interpretation.writes[0].locators[0].located_start = 0;
    locatorAsr.interpretation.writes[0].locators[0].located_end = 4;
    locatorAsr.interpretation.writes[0].locators[0].source_quote = "forg";
  }
  tampers.push({ name: "new_fact_source_or_locator", session: locatorTamper });

  tampers.push({
    name: "original_volunteered_binding",
    session: d1TamperOpeningBinding(setup.session, { source_quote: "tampered original outcome" }),
  });

  const failed: Array<Record<string, unknown>> = [];
  for (const tamper of tampers) {
    const inspected = await input.inspect({
      session: tamper.session,
      now: setup.nowIso,
      persist_ok: true,
    });
    const newConfirmable = inspected.confirmable_targets.some(
      (row) => row.kind === "fact" && row.id === setup.newFact!.fact_id,
    );
    const forgedComplete =
      inspected.disposition === "ready_for_review" && inspected.missing.length === 0;
    if (newConfirmable || forgedComplete) {
      failed.push({
        name: tamper.name,
        new_confirmable: newConfirmable,
        disposition: inspected.disposition,
        missing: inspected.missing,
        blocked_reason: inspected.blocked_reason ?? null,
        material_gap_need_ids: inspected.material_gap_need_ids,
      });
    }
  }
  const detail = {
    new_fact_id: setup.newFact.fact_id,
    tampers: tampers.map((row) => row.name),
    failed,
  };
  if (failed.length > 0) {
    return { status: "FAIL", detail: { ...detail, reason: "tampered_correction_still_eligible_or_complete" } };
  }
  return { status: "PASS", detail };
}

async function runD1B2OrdinaryStakesCorrectionInheritance(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b2_stakes_inherit",
    volunteeredOpening: true,
  });
  const pending = boot.state.pendingSentPlan;
  if (!pending) {
    return { status: "FAIL", detail: { reason: "stakes_inherit_opening_did_not_send" } };
  }
  const inspectedOpen = await input.inspect({
    session: boot.state.session,
    now: new Date(boot.state.clockMs).toISOString(),
    persist_ok: true,
  });
  const stakesNeed = inspectedOpen.missing.find((row) => row.role_code === "stakes");
  if (!stakesNeed?.need_ids[0]) {
    return { status: "FAIL", detail: { reason: "stakes_inherit_not_missing" } };
  }
  const role = pending.fact_role_codes[0] ?? "";
  const answer = input.fixture.d1SemanticAnswerForRole(role);
  const stakesAnswer = input.fixture.d1SemanticAnswerForRole("stakes");
  const statement = `${answer.statement} ${stakesAnswer.statement}`;
  const stakesOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, stakesAnswer.quote);
  const nowIso = new Date(boot.state.clockMs + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const volunteeredRound = await input.fixture.captureLightSpecialOrdinary({
    label: "sess_r3d1_b2_stakes_inherit_vol",
    session: boot.state.session,
    statement,
    sourceTurnId: "sess_r3d1_b2_stakes_inherit_vol",
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: input.fixture.d1LocatedChangesForRole({
          statement,
          roleCode: role,
          answer: { ...answer, statement, quote: answer.quote },
        }),
        volunteeredEvidence: [
          {
            need_id: stakesNeed.need_ids[0],
            role_code: "stakes",
            kind: "reality_fact",
            source_quote: stakesAnswer.quote,
            source_start: stakesOffsets.source_start,
            source_end: stakesOffsets.source_end,
            certainty: "explicit",
          },
        ],
      }),
  });
  const attached = await d1AttachAuthorized({
    fixture: input.fixture,
    round: volunteeredRound,
    turnId: "sess_r3d1_b2_stakes_inherit_vol",
    assistantTurnId: "sess_r3d1_b2_stakes_inherit_asst",
    now: nowIso,
  });
  const oldFact = (attached.session.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_turn_id === "sess_r3d1_b2_stakes_inherit_vol" &&
      (row.fact_roles ?? []).includes("stakes"),
  );
  if (!oldFact || !attached.pending) {
    return { status: "FAIL", detail: { reason: "stakes_inherit_volunteered_or_next_missing" } };
  }
  const corrNow = new Date(boot.state.clockMs + 120_000).toISOString();
  await input.fixture.setDi21DateClock(corrNow);
  const { round } = await d1RunCorrectionTurn({
    fixture: input.fixture,
    session: attached.session,
    pending: attached.pending,
    targetFactId: oldFact.fact_id,
    roleCode: "v1/dir/DIR-DEF-STAKES/role/stakes",
    statement: "Correction: a wrong choice could cost my household stability.",
    quote: "cost my household stability",
    sourceTurnId: "sess_r3d1_b2_stakes_inherit_corr",
    nowIso: corrNow,
  });
  const session = round.session ?? attached.session;
  const newFact = (session.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_turn_id === "sess_r3d1_b2_stakes_inherit_corr" &&
      (row.corrects_fact_ids ?? []).includes(oldFact.fact_id),
  );
  const inspected = await input.inspect({
    session,
    now: corrNow,
    persist_ok: !round.persist_error,
  });
  const confirmableIds = new Set(
    inspected.confirmable_targets.filter((row) => row.kind === "fact").map((row) => row.id),
  );
  const detail = {
    disposition: inspected.disposition,
    blocked_reason: inspected.blocked_reason ?? null,
    missing: inspected.missing,
    material_gap_need_ids: inspected.material_gap_need_ids,
    confirmable_targets: inspected.confirmable_targets,
    old_fact_id: oldFact.fact_id,
    new_fact_id: newFact?.fact_id ?? null,
    corrects_fact_ids: newFact?.corrects_fact_ids ?? [],
    asr: d1CorrectionAuditSnapshot(session, "sess_r3d1_b2_stakes_inherit_corr"),
    persist_error: round.persist_error,
    call_count: (volunteeredRound.call_count ?? 0) + (round.call_count ?? 0),
  };
  if (!newFact || round.persist_error) {
    return { status: "FAIL", detail: { ...detail, reason: "stakes_inherit_correction_missing" } };
  }
  if (confirmableIds.has(oldFact.fact_id)) {
    return { status: "FAIL", detail: { ...detail, reason: "stakes_original_still_confirmable" } };
  }
  if (!confirmableIds.has(newFact.fact_id)) {
    return { status: "FAIL", detail: { ...detail, reason: "stakes_replacement_not_confirmable" } };
  }
  return { status: "PASS", detail };
}

async function runD1B2MultiTargetParseReject(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const { d1CorrectableFactIds } = await import(
    "../lib/poju/decision-intake/light-interview-evidence"
  );
  const special = await import("../lib/poju/decision-intake/light-interview-special");
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b2_multi",
    volunteeredOpening: true,
    statement: input.fixture.MULTI_OPTION_PUBLIC_FIRST,
    claims: input.fixture.D1_MULTI_OPTION_OPENING_VOLUNTEERED_CLAIMS,
  });
  const session = boot.state.session;
  const openingTurn = "sess_r3d1_b2_multi_open";
  const optionFacts = (session.decision_context?.reality_facts ?? []).filter(
    (row) =>
      row.source_turn_id === openingTurn &&
      (row.fact_roles ?? []).includes("option") &&
      (row.related_dir_ids ?? []).includes("DIR-OPT-ON-TABLE"),
  );
  const openingAsr = (session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === openingTurn && row.turn_kind === "opening",
  );
  const optionBindings = (openingAsr?.volunteered_bindings ?? []).filter(
    (row) => row.role_code === "option" && row.dir_id === "DIR-OPT-ON-TABLE",
  );
  const ids = d1CorrectableFactIds(session, "later", "DIR-OPT-ON-TABLE", "option");
  const pending = boot.state.pendingSentPlan;
  const detailBase = {
    option_fact_ids: optionFacts.map((row) => row.fact_id),
    option_binding_count: optionBindings.length,
    opening_asr: openingAsr?.source_turn_id ?? null,
    correctable_ids: ids,
    confirmed_option_count: optionFacts.filter((row) => row.status === "confirmed").length,
  };
  if (
    optionFacts.length !== 2 ||
    new Set(optionFacts.map((row) => row.fact_id)).size !== 2 ||
    optionBindings.length !== 2 ||
    !openingAsr ||
    ids.length !== 2
  ) {
    return {
      status: "FAIL",
      detail: { ...detailBase, reason: "multi_target_opening_pair_missing" },
    };
  }
  if (!pending) {
    return { status: "FAIL", detail: { ...detailBase, reason: "multi_target_opening_did_not_send" } };
  }
  const statement = "Correction: I can remain in Chicago only if the Denver offer is withdrawn.";
  const quote = "remain in Chicago only if the Denver offer is withdrawn";
  const sourceTurnId = "sess_r3d1_b2_multi_corr";
  const inbound = input.fixture.appendUserAuthoredMessage(session, {
    statement,
    sourceTurnId,
    timestamp: new Date(boot.state.clockMs + 60_000).toISOString(),
  });
  const understanding = await input.fixture.buildUnderstandingFromSession(inbound);
  const built = special.buildLightSpecialInterviewRequest({
    session: inbound,
    understanding,
    locale: "en",
    init_only: false,
    current_message: { id: sourceTurnId, text: statement },
    d1_volunteered_correction: true,
  });
  if (!built.ok) {
    return {
      status: "FAIL",
      detail: { ...detailBase, reason: "multi_target_request_build_failed", build: `${built.status}:${built.reason}` },
    };
  }
  const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
  const factsBefore = JSON.stringify(inbound.decision_context?.reality_facts ?? []);
  const parsed = special.parseLightSpecialInterviewOutput(
    input.fixture.syntheticLightSpecialOutput({
      request: built.request,
      statement,
      locale: "en",
      classification: "correction",
      protectionKind: "valid_correction",
      changes: [
        {
          kind: "reality_fact",
          source_quote: quote,
          source_start: offsets.source_start,
          source_end: offsets.source_end,
          role_code_hint: "v1/dir/DIR-OPT-ON-TABLE/role/option",
          certainty: "explicit",
          text: quote,
        },
      ],
      correction: {
        target_fact_id: ids[0]!,
        role_code: "v1/dir/DIR-OPT-ON-TABLE/role/option",
      },
    }),
    built.request,
    inbound,
    built.binding,
    understanding,
    true,
  );
  const detail = {
    ...detailBase,
    parse_ok: parsed.ok,
    parse_status: parsed.ok ? "ok" : parsed.status,
    parse_reason: parsed.ok ? null : parsed.reason,
    facts_unchanged: JSON.stringify(inbound.decision_context?.reality_facts ?? []) === factsBefore,
  };
  if (parsed.ok || parsed.status !== "unsupported" || parsed.reason !== "correction_multiple_targets") {
    return { status: "FAIL", detail: { ...detail, reason: "multi_target_parse_not_rejected" } };
  }
  if (!detail.facts_unchanged) {
    return { status: "FAIL", detail: { ...detail, reason: "multi_target_facts_changed" } };
  }
  return { status: "PASS", detail };
}

async function runD1B2CorrectionTargetMismatch(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const { answerEventFromModelDraft } = await import(
    "../lib/poju/decision-intake/answer-interpretation"
  );
  const { validateLightInterviewD1Correction } = await import(
    "../lib/poju/decision-intake/light-interview-evidence"
  );
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b2_mismatch",
    volunteeredOpening: true,
  });
  const oldFact = (boot.state.session.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
  );
  if (!oldFact) {
    return { status: "FAIL", detail: { reason: "mismatch_precondition_missing" } };
  }
  const statement = "Correction: I now want a path that keeps a stable income first.";
  const quote = "keeps a stable income first";
  const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
  const inbound = input.fixture.appendUserAuthoredMessage(boot.state.session, {
    statement,
    sourceTurnId: "sess_r3d1_b2_mismatch_turn",
  });
  const event = answerEventFromModelDraft({
    session: inbound,
    statement,
    source_turn_id: "sess_r3d1_b2_mismatch_turn",
    draft: {
      classification: "correction",
      extracted_items: [
        {
          semantic_kind: "reality_fact",
          text: quote,
          source_quote: quote,
          source_start: offsets.source_start,
          source_end: offsets.source_end,
          role_hint: null,
          role_code_hint: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
          certainty: "explicit",
          constraint_category: null,
          rigidity: null,
        },
      ],
      unresolved_aspects: [],
      explanation: "synthetic correction draft",
    },
    d1CorrectionValidator: (validatorInput) =>
      validateLightInterviewD1Correction({
        ...validatorInput,
        target_fact_id: "fact_other_legal_looking_target",
      }),
  });
  const linked = event.proposed_writes.flatMap((write) => write.corrects_fact_ids ?? []);
  const detail = {
    writes: event.proposed_writes.length,
    linked,
    notes: event.notes,
    real_target: oldFact.fact_id,
  };
  if (event.proposed_writes.length > 0 || linked.length > 0) {
    return { status: "FAIL", detail: { ...detail, reason: "mismatch_still_wrote" } };
  }
  return { status: "PASS", detail };
}

async function runD1B2CorrectionValidatorReject(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const { answerEventFromModelDraft } = await import(
    "../lib/poju/decision-intake/answer-interpretation"
  );
  const { validateLightInterviewD1Correction } = await import(
    "../lib/poju/decision-intake/light-interview-evidence"
  );
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b2_valreject",
    volunteeredOpening: true,
  });
  const statement = "Correction: I now want a path that keeps a stable income first.";
  const quote = "keeps a stable income first";
  const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
  const inbound = input.fixture.appendUserAuthoredMessage(boot.state.session, {
    statement,
    sourceTurnId: "sess_r3d1_b2_valreject_turn",
  });
  const event = answerEventFromModelDraft({
    session: inbound,
    statement,
    source_turn_id: "sess_r3d1_b2_valreject_turn",
    draft: {
      classification: "correction",
      extracted_items: [
        {
          semantic_kind: "reality_fact",
          text: quote,
          source_quote: quote,
          source_start: offsets.source_start,
          source_end: offsets.source_end,
          role_hint: null,
          role_code_hint: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
          certainty: "explicit",
          constraint_category: null,
          rigidity: null,
        },
      ],
      unresolved_aspects: [],
      explanation: "synthetic correction draft",
    },
    d1CorrectionValidator: (validatorInput) =>
      validateLightInterviewD1Correction({
        ...validatorInput,
        target_fact_id: null,
      }),
  });
  const linked = event.proposed_writes.flatMap((write) => write.corrects_fact_ids ?? []);
  const detail = {
    writes: event.proposed_writes.length,
    linked,
    notes: event.notes,
  };
  if (event.proposed_writes.length > 0 || linked.length > 0) {
    return { status: "FAIL", detail: { ...detail, reason: "validator_reject_still_wrote" } };
  }
  if (!event.notes.some((note) => note.startsWith("d1_correction_rejected:"))) {
    return { status: "FAIL", detail: { ...detail, reason: "validator_reject_reason_missing" } };
  }
  return { status: "PASS", detail };
}

async function runD1B3MarcusSevenLoop(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const collected = await collectD1FromBootstrap({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    inspect: input.inspect,
    sessionId: "sess_r3d1_b3_marcus7",
    volunteeredOpening: true,
  });
  const missingCount = Array.isArray(collected.missing) ? collected.missing.length : -1;
  const detail = d1CaseMetrics(collected.session, {
    ordinary_sends: collected.ordinary_sends,
    answer_count: collected.answer_count,
    remaining_gaps: collected.missing,
    remaining_gap_count: missingCount,
    final_disposition: collected.final_disposition,
    extra_ask_after_last_gap: collected.extra_ask_after_last_gap,
    synthetic_call_count: collected.traces.length + 1,
  });
  if (collected.ordinary_sends !== 7 || collected.answer_count !== 7) {
    return { status: "FAIL", detail: { ...detail, reason: "marcus_loop_not_seven" } };
  }
  if (collected.final_disposition !== "ready_for_review" || missingCount !== 0) {
    return { status: "FAIL", detail: { ...detail, reason: "marcus_volunteered_not_ready" } };
  }
  if (collected.extra_ask_after_last_gap) {
    return { status: "FAIL", detail: { ...detail, reason: "marcus_padded_after_complete" } };
  }
  return { status: "PASS", detail };
}

async function runD1B3RichOpeningStopsEarly(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const collected = await collectD1FromBootstrap({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    inspect: input.inspect,
    sessionId: "sess_r3d1_b3_rich",
    volunteeredOpening: true,
    statement: input.fixture.MARCUS_RICH_FIRST,
    claims: input.fixture.D1_RICH_OPENING_VOLUNTEERED_CLAIMS,
  });
  const detail = d1CaseMetrics(collected.session, {
    ordinary_sends: collected.ordinary_sends,
    answer_count: collected.answer_count,
    remaining_gaps: collected.missing,
    final_disposition: collected.final_disposition,
    extra_ask_after_last_gap: collected.extra_ask_after_last_gap,
    synthetic_call_count: collected.traces.length + 1,
  });
  if (collected.ordinary_sends >= 7) {
    return { status: "FAIL", detail: { ...detail, reason: "rich_opening_did_not_shorten" } };
  }
  if (collected.final_disposition !== "ready_for_review") {
    return { status: "FAIL", detail: { ...detail, reason: "rich_opening_not_ready" } };
  }
  if (collected.extra_ask_after_last_gap) {
    return { status: "FAIL", detail: { ...detail, reason: "padded_after_complete" } };
  }
  return { status: "PASS", detail };
}

async function runD1B3RelocationShortInput(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b3_reloc",
    statement: input.fixture.RELOCATION_PUBLIC_FIRST,
    questionOverride: "What still-missing detail would change this relocation decision?",
  });
  const inspected = await input.inspect({
    session: boot.state.session,
    now: new Date(boot.state.clockMs).toISOString(),
    persist_ok: true,
  });
  const question = boot.state.pendingSentPlan?.question_text ?? "";
  const selected = boot.state.pendingSentPlan?.need_ids[0] ?? null;
  const careerNeed = selected === "need:dc:DIR-JOB-OFFER";
  const austinCopy = /Austin offer|Head of Product Operations/i.test(question);
  const detail = d1CaseMetrics(boot.state.session, {
    ordinary_sends: boot.state.ordinarySends,
    selected_need_id: selected,
    question,
    remaining_gaps: inspected.material_gap_need_ids,
    final_disposition: inspected.disposition,
    synthetic_call_count: 1,
  });
  if (!selected || !inspected.material_gap_need_ids.includes(selected)) {
    return { status: "FAIL", detail: { ...detail, reason: "relocation_need_not_from_gaps" } };
  }
  if (careerNeed || austinCopy) {
    return { status: "FAIL", detail: { ...detail, reason: "relocation_used_career_offer_question" } };
  }
  return { status: "PASS", detail };
}

async function runD1B3ComplexOriginalClassifierBudget(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const {
    classifyDecisionIntakeComplexity,
    complexitySignalsFromDecisionMaterials,
  } = await import("../lib/poju/decision-intake/report-information-needs.v1");
  const collected = await collectD1FromBootstrap({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    inspect: (
      await import("../lib/poju/decision-intake/light-interview-delivery-readiness")
    ).inspectLightInterviewDeliveryReadiness,
    sessionId: "sess_r3d1_b3_complex",
    volunteeredOpening: true,
    statement: input.fixture.COMPLEX_PUBLIC_FIRST,
    claims: input.fixture.D1_COMPLEX_OPENING_VOLUNTEERED_CLAIMS,
  });
  const session = collected.session;
  const facts = session.decision_context?.reality_facts ?? [];
  const constraints = session.decision_context?.constraints ?? [];
  const signals = complexitySignalsFromDecisionMaterials({
    dc: session.decision_context,
    page_07_emit: session.decision_blueprint?.page_07_emit === true,
  });
  const classified = classifyDecisionIntakeComplexity(signals);
  const budget = session.decision_understanding?.budget;
  const detail = d1CaseMetrics(session, {
    signals,
    classified_band: classified.complexity,
    classified_cap: classified.core_round_hard_cap,
    classified_reasons: classified.reasons ?? null,
    page_07_emit: session.decision_blueprint?.page_07_emit === true,
    confirmed_stakes: facts.some(
      (row) =>
        row.status === "confirmed" && (row.related_dir_ids ?? []).includes("DIR-DEF-STAKES"),
    ),
    confirmed_irreversible: [...facts, ...constraints].some(
      (row) =>
        row.status === "confirmed" &&
        ((row.related_dir_ids ?? []).includes("DIR-OPT-IRREV") ||
          (row.related_dir_ids ?? []).includes("DIR-EXIT-CRITERIA")),
    ),
    ordinary_sends: collected.ordinary_sends,
    answer_count: collected.answer_count,
    remaining_gaps: collected.missing,
    final_disposition: collected.final_disposition,
    synthetic_call_count: collected.traces.length + 1,
  });
  if (
    budget?.complexity_band !== classified.complexity ||
    budget?.core_round_hard_cap !== classified.core_round_hard_cap
  ) {
    return { status: "FAIL", detail: { ...detail, reason: "budget_not_from_original_classifier" } };
  }
  if (
    classified.complexity !== "simple" ||
    classified.core_round_hard_cap !== 7 ||
    budget?.complexity_band !== "simple" ||
    budget?.core_round_hard_cap !== 7
  ) {
    return {
      status: "FAIL",
      detail: {
        ...detail,
        reason: "complex_case_not_original_simple_seven",
        contract:
          "Unconfirmed D1 collection cannot raise original classifier stakes/irreversible. Current reachable band remains simple/7 unless page_07 or open conflicts appear.",
      },
    };
  }
  if (collected.ordinary_sends !== 7 || collected.answer_count !== 7) {
    return { status: "FAIL", detail: { ...detail, reason: "complex_case_not_seven_answers" } };
  }
  if (collected.final_disposition !== "ready_for_review") {
    return { status: "FAIL", detail: { ...detail, reason: "complex_case_not_ready" } };
  }
  const missingCount = Array.isArray(collected.missing) ? collected.missing.length : -1;
  if (missingCount !== 0) {
    return { status: "FAIL", detail: { ...detail, reason: "complex_case_remaining_gaps" } };
  }
  if (
    facts.some((row) => row.status === "confirmed") ||
    constraints.some((row) => row.status === "confirmed")
  ) {
    return { status: "FAIL", detail: { ...detail, reason: "complex_case_false_confirm" } };
  }
  return {
    status: "PASS",
    detail: {
      ...detail,
      reachability:
        "Live D1 Q&A stayed simple/7 under the original classifier. This is not evidence that a complex question received a 12-question budget.",
    },
  };
}

async function runD1B3ClassifierUnitBoundaries(): Promise<{
  status: "PASS" | "FAIL" | "BLOCKED";
  detail: unknown;
}> {
  const { classifyDecisionIntakeComplexity } = await import(
    "../lib/poju/decision-intake/report-information-needs.v1"
  );
  const simple = classifyDecisionIntakeComplexity({
    option_count: 2,
    high_stakes: false,
    irreversible: false,
    multi_topic: false,
    open_conflicts: false,
  });
  const medium = classifyDecisionIntakeComplexity({
    option_count: 2,
    high_stakes: true,
    irreversible: false,
    multi_topic: false,
    open_conflicts: false,
  });
  const complex = classifyDecisionIntakeComplexity({
    option_count: 2,
    high_stakes: true,
    irreversible: true,
    multi_topic: false,
    open_conflicts: true,
  });
  const detail = {
    unit_only: true,
    live_qa_complex_claimed: false,
    simple,
    medium,
    complex,
  };
  if (simple.complexity !== "simple" || simple.core_round_hard_cap !== 7) {
    return { status: "FAIL", detail: { ...detail, reason: "unit_simple_cap_mismatch" } };
  }
  if (medium.complexity !== "medium" || medium.core_round_hard_cap !== 10) {
    return { status: "FAIL", detail: { ...detail, reason: "unit_medium_cap_mismatch" } };
  }
  if (complex.complexity !== "complex" || complex.core_round_hard_cap !== 12) {
    return { status: "FAIL", detail: { ...detail, reason: "unit_complex_cap_mismatch" } };
  }
  return { status: "PASS", detail };
}

async function runD1B3IrrelevantPersonalInfo(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b3_irrel",
    volunteeredOpening: true,
    statement: input.fixture.MARCUS_IRRELEVANT_FIRST,
  });
  const facts = boot.state.session.decision_context?.reality_facts ?? [];
  const irrelevantFact = facts.some(
    (row) =>
      /favorite color is green|ceramic mug/i.test(row.statement) &&
      row.source_stage === "opening",
  );
  const question = boot.state.pendingSentPlan?.question_text ?? "";
  const askedIrrelevant = /favorite color|ceramic mug/i.test(question);
  const inspected = await input.inspect({
    session: boot.state.session,
    now: new Date(boot.state.clockMs).toISOString(),
    persist_ok: true,
  });
  const detail = d1CaseMetrics(boot.state.session, {
    ordinary_sends: boot.state.ordinarySends,
    remaining_gaps: inspected.material_gap_need_ids,
    final_disposition: inspected.disposition,
    irrelevant_fact: irrelevantFact,
    asked_irrelevant: askedIrrelevant,
    synthetic_call_count: 1,
  });
  if (irrelevantFact || askedIrrelevant) {
    return { status: "FAIL", detail: { ...detail, reason: "irrelevant_info_collected_or_asked" } };
  }
  return { status: "PASS", detail };
}

async function runD1B3EligibleNonGapNeedNotSent(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b3_nongap",
    volunteeredOpening: true,
  });
  const pending = boot.state.pendingSentPlan;
  if (!pending) {
    return { status: "FAIL", detail: { reason: "opening_did_not_send_question" } };
  }
  const role = pending.fact_role_codes[0] ?? "";
  const answer = input.fixture.d1SemanticAnswerForRole(role);
  const statement = answer.statement;
  const nowIso = new Date(boot.state.clockMs + 60_000).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const askedBefore =
    boot.state.session.decision_understanding?.budget.session_asked_count ?? 0;
  let chosen: string | null = null;
  const round = await input.fixture.captureLightSpecialOrdinary({
    label: "d1_b3_nongap",
    session: boot.state.session,
    statement,
    sourceTurnId: "sess_r3d1_b3_nongap_turn",
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) => {
      const gaps = new Set(request.inquiry.material_gaps ?? []);
      const candidate = request.inquiry.catalog.find(
        (row) => row.formal_selection_eligible && !gaps.has(row.need_id),
      );
      chosen = candidate?.need_id ?? null;
      const output = input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: input.fixture.d1LocatedChangesForRole({
          statement,
          roleCode: role,
          answer,
        }),
      });
      if (chosen) {
        output.next = {
          need_id: chosen,
          question: "What still-missing detail would change this decision?",
          reason: "synthetic selected a structurally eligible non-gap need",
        };
        output.need_opinions = [
          {
            need_id: chosen,
            status: "relevant_now",
            rationale: "synthetic selected a structurally eligible non-gap need",
          },
        ];
      }
      return output;
    },
  });
  const attached = await d1AttachAuthorized({
    fixture: input.fixture,
    round,
    turnId: "sess_r3d1_b3_nongap_turn",
    assistantTurnId: "sess_r3d1_b3_nongap_asst",
    now: nowIso,
  });
  const session = attached.session;
  const askedAfter = session.decision_understanding?.budget.session_asked_count ?? 0;
  const inspected = await input.inspect({
    session,
    now: nowIso,
    persist_ok: true,
  });
  const detail = d1CaseMetrics(session, {
    chosen_need_id: chosen,
    constructor_error: round.constructor_error,
    ask_error: round.ask_error ?? null,
    authorized_question: round.authorized_question,
    attach_attempted: attached.attach_attempted,
    attach_success: attached.attach_success,
    asked_before: askedBefore,
    asked_after: askedAfter,
    remaining_gaps: inspected.material_gap_need_ids,
    final_disposition: inspected.disposition,
    call_count: round.call_count,
  });
  if (!chosen) {
    return { status: "FAIL", detail: { ...detail, reason: "no_eligible_non_gap_need" } };
  }
  if (
    round.authorized_question ||
    round.plan?.need_ids?.includes(chosen) ||
    attached.attach_success
  ) {
    return { status: "FAIL", detail: { ...detail, reason: "non_gap_need_was_sent" } };
  }
  if (askedAfter > askedBefore) {
    return { status: "FAIL", detail: { ...detail, reason: "non_gap_need_consumed_budget" } };
  }
  if (inspected.disposition === "ready_for_review" && inspected.missing.length > 0) {
    return { status: "FAIL", detail: { ...detail, reason: "false_complete" } };
  }
  return { status: "PASS", detail };
}

async function runD1B3LastGapNextNullReady(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId: "sess_r3d1_b3_lastgap",
    volunteeredOpening: true,
    statement: input.fixture.MARCUS_RICH_FIRST,
    claims: input.fixture.D1_RICH_LAST_GAP_CLAIMS,
  });
  let session = boot.state.session;
  let pending = boot.state.pendingSentPlan;
  let clockMs = boot.state.clockMs;
  let ordinarySends = boot.state.ordinarySends;
  let answerCount = 0;
  let callCount = 1;
  for (let i = 0; i < 12; i += 1) {
    clockMs += 60_000;
    const nowIso = new Date(clockMs).toISOString();
    await input.fixture.setDi21DateClock(nowIso);
    session = input.refreshDecisionUnderstanding(session, { now: nowIso });
    const before = await input.inspect({
      session,
      now: nowIso,
      persist_ok: true,
    });
    if (before.disposition === "ready_for_review") break;
    if (!pending) {
      return {
        status: "FAIL",
        detail: { reason: "pending_missing_before_last_gap", missing: before.missing },
      };
    }
    const pendingRoles = new Set(
      pending.fact_role_codes.map((code) => input.fixture.bareLightInterviewRole(code)),
    );
    const lastGap =
      before.missing.length > 0 &&
      before.missing.every((row) =>
        pendingRoles.has(input.fixture.bareLightInterviewRole(row.role_code)),
      );
    const role = pending.fact_role_codes[0] ?? "";
    const answer = input.fixture.d1SemanticAnswerForRole(role);
    const statement = answer.statement;
    const userTurnId = `sess_r3d1_b3_lastgap_turn_${i}`;
    const round = await input.fixture.captureLightSpecialOrdinary({
      label: userTurnId,
      session,
      statement,
      sourceTurnId: userTurnId,
      locale: "en",
      now: nowIso,
      deliveryReadiness: true,
      injectOutput: ({ request }) => {
        const output = input.fixture.d1BuildOrdinarySyntheticTurn({
          request,
          statement,
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          authorizedNeedIds: pending!.need_ids,
          authorizedRoleCodes: pending!.fact_role_codes,
          changes: input.fixture.d1LocatedChangesForRole({
            statement,
            roleCode: role,
            answer,
          }),
        });
        if (lastGap) {
          output.next = null;
          output.need_opinions = [];
        }
        return output;
      },
    });
    callCount += round.call_count;
    answerCount += 1;
    if (round.session) session = round.session;
    const after = await input.inspect({
      session,
      now: nowIso,
      persist_ok: true,
      answered_source_turn_id: userTurnId,
    });
    if (lastGap) {
      const attached = await d1AttachAuthorized({
        fixture: input.fixture,
        round,
        turnId: userTurnId,
        assistantTurnId: `${userTurnId}_asst`,
        now: nowIso,
      });
      const remainingBudget =
        (attached.session.decision_understanding?.budget.remaining_hard_budget ?? 0);
      const light = round.light_output as { next?: unknown } | null;
      const detail = d1CaseMetrics(attached.session, {
        ordinary_sends: ordinarySends,
        answer_count: answerCount,
        remaining_gaps: after.missing,
        final_disposition: after.disposition,
        remaining_hard_budget: remainingBudget,
        constructor_error: round.constructor_error,
        ask_error: round.ask_error ?? null,
        authorized_question: round.authorized_question,
        next: light?.next ?? null,
        attach_success: attached.attach_success,
        synthetic_call_count: callCount,
        pre_missing: before.missing.length,
      });
      if (round.constructor_error) {
        return { status: "FAIL", detail: { ...detail, reason: "last_gap_turn_rejected" } };
      }
      if (after.disposition !== "ready_for_review") {
        return { status: "FAIL", detail: { ...detail, reason: "last_gap_not_ready" } };
      }
      if (remainingBudget <= 0) {
        return { status: "FAIL", detail: { ...detail, reason: "budget_already_exhausted" } };
      }
      if (light?.next != null || round.authorized_question || attached.attach_success) {
        return { status: "FAIL", detail: { ...detail, reason: "new_question_after_last_gap" } };
      }
      return { status: "PASS", detail };
    }
    if (round.constructor_error) {
      return {
        status: "FAIL",
        detail: {
          reason: "pre_last_gap_turn_failed",
          constructor_error: round.constructor_error,
          remaining_gaps: after.missing,
        },
      };
    }
    const attached = await d1AttachAuthorized({
      fixture: input.fixture,
      round,
      turnId: userTurnId,
      assistantTurnId: `${userTurnId}_asst`,
      now: nowIso,
    });
    session = attached.session;
    pending = attached.pending;
    if (attached.attach_success) ordinarySends += 1;
  }
  const inspected = await input.inspect({
    session,
    now: new Date(clockMs).toISOString(),
    persist_ok: true,
  });
  return {
    status: "FAIL",
    detail: {
      reason: "last_gap_not_reached",
      remaining_gaps: inspected.missing,
      final_disposition: inspected.disposition,
      ordinary_sends: ordinarySends,
      answer_count: answerCount,
      synthetic_call_count: callCount,
    },
  };
}

type D2BranchResult = {
  name: string;
  status: "PASS" | "FAIL" | "BLOCKED";
  detail: unknown;
};

function d2FactEvidenceRows(session: POJUSessionState) {
  return (session.decision_context?.reality_facts ?? []).map((fact) => ({
    fact_id: fact.fact_id,
    statement: fact.statement,
    status: fact.status,
    verification_level: fact.verification_level,
    user_confirmed: fact.user_confirmed,
    source_turn_id: fact.source_turn_id,
    source_stage: fact.source_stage,
    fact_roles: fact.fact_roles ?? [],
    related_dir_ids: fact.related_dir_ids ?? [],
    corrects_fact_ids: fact.corrects_fact_ids ?? [],
  }));
}

function d2ConstraintEvidenceRows(session: POJUSessionState) {
  return (session.decision_context?.constraints ?? []).map((constraint) => ({
    constraint_id: constraint.constraint_id,
    statement: constraint.statement,
    status: constraint.status,
    verification_level: constraint.verification_level,
    user_confirmed: constraint.user_confirmed,
    source_turn_id: constraint.source_turn_id,
    related_dir_ids: constraint.related_dir_ids ?? [],
  }));
}

async function d2InspectReadySession(input: {
  session: POJUSessionState;
  now: string;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
  evaluateDecisionSufficiency: typeof import("../lib/poju/decision-context/stop-criteria").evaluateDecisionSufficiency;
  sessionReadyForFinalConfirm: typeof import("../lib/poju/decision-intake/confirm-and-freeze").sessionReadyForFinalConfirm;
}) {
  const inspected = await input.inspect({
    session: input.session,
    now: input.now,
    persist_ok: true,
  });
  const dc = input.session.decision_context;
  const sufficiency = dc ? input.evaluateDecisionSufficiency(dc) : null;
  const understanding = input.session.decision_understanding;
  return {
    inspected,
    sufficiency,
    understanding_verdict: understanding?.readiness.verdict ?? null,
    understanding_can_ask: understanding?.readiness.can_ask ?? null,
    session_ready_for_final_confirm: input.sessionReadyForFinalConfirm(input.session),
    last_sent_plan_id: understanding?.last_sent_question?.plan_id ?? null,
    next_question_plan: Boolean(understanding?.next_question_plan),
    dc_status: dc?.status ?? null,
    confirmation_event_count: (input.session.confirmation_events ?? []).length,
    facts: d2FactEvidenceRows(input.session),
    constraints: d2ConstraintEvidenceRows(input.session),
  };
}

function d2OrdinaryVolunteeredStakesIdentity(input: {
  session: POJUSessionState;
  factId: string;
  sourceTurnId: string;
  expectedAuthorizedBareRole?: string;
}):
  | {
      ok: true;
      fact_id: string;
      source_turn_id: string;
      authorized_role_codes: string[];
      volunteered_bindings: NonNullable<
        NonNullable<POJUSessionState["intake_answer_sources"]>[number]["volunteered_bindings"]
      >;
    }
  | { ok: false; error: string; detail: unknown } {
  const facts = (input.session.decision_context?.reality_facts ?? []).filter(
    (row) => row.fact_id === input.factId,
  );
  const sourceFacts = (input.session.decision_context?.reality_facts ?? []).filter(
    (row) =>
      row.source_turn_id === input.sourceTurnId && (row.fact_roles ?? []).includes("stakes"),
  );
  const sources = (input.session.intake_answer_sources ?? []).filter(
    (row) => row.source_turn_id === input.sourceTurnId,
  );
  const asr = sources[0];
  const bindings = (asr?.volunteered_bindings ?? []).filter(
    (row) => row.origin === "ordinary_volunteered" && row.role_code === "stakes",
  );
  const authorized = asr?.authorized_role_codes ?? [];
  const detail = {
    fact_count: facts.length,
    source_stakes_fact_count: sourceFacts.length,
    source_asr_count: sources.length,
    authorized_role_codes: authorized,
    volunteered_bindings: asr?.volunteered_bindings ?? [],
    matching_ordinary_stakes_bindings: bindings.length,
    expected_authorized_bare_role: input.expectedAuthorizedBareRole ?? null,
  };
  if (facts.length !== 1 || sourceFacts.length !== 1 || sourceFacts[0]?.fact_id !== input.factId) {
    return { ok: false, error: "ordinary_volunteered_stakes_source_not_unique", detail };
  }
  if (sources.length !== 1 || !asr) {
    return { ok: false, error: "ordinary_volunteered_stakes_asr_not_unique", detail };
  }
  if (authorized.length === 0) {
    return { ok: false, error: "ordinary_volunteered_stakes_authorized_roles_empty", detail };
  }
  if (authorized.some((code) => code.includes("stakes"))) {
    return { ok: false, error: "stakes_was_originally_authorized_not_volunteered", detail };
  }
  if (
    input.expectedAuthorizedBareRole &&
    !authorized.some((code) => code.includes(input.expectedAuthorizedBareRole ?? ""))
  ) {
    return { ok: false, error: "ordinary_volunteered_stakes_authorized_role_mismatch", detail };
  }
  if (bindings.length !== 1) {
    return { ok: false, error: "ordinary_volunteered_stakes_binding_missing", detail };
  }
  if (bindings[0]?.source_quote !== STAKES_VOLUNTEERED_QUOTE) {
    return {
      ok: false,
      error: "ordinary_volunteered_stakes_asr_quote_mismatch",
      detail: { ...detail, binding_source_quote: bindings[0]?.source_quote ?? null },
    };
  }
  if (!asr.raw_user_statement.includes(STAKES_VOLUNTEERED_QUOTE)) {
    return {
      ok: false,
      error: "ordinary_volunteered_stakes_asr_raw_mismatch",
      detail: { ...detail, raw_user_statement: asr.raw_user_statement },
    };
  }
  return {
    ok: true,
    fact_id: input.factId,
    source_turn_id: input.sourceTurnId,
    authorized_role_codes: [...authorized],
    volunteered_bindings: [...(asr.volunteered_bindings ?? [])],
  };
}

async function collectD2OrdinaryVolunteeredStakesReady(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
  sessionId: string;
}): Promise<
  | {
      session: POJUSessionState;
      now: string;
      ordinary_sends: number;
      answer_count: number;
      stakes_fact_id: string;
      stakes_source_turn_id: string;
      authorized_role_codes: string[];
      volunteered_bindings: unknown;
      final_disposition: string;
      missing: unknown;
    }
  | { error: string; detail: unknown }
> {
  const collected = await collectD1FromBootstrap({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    inspect: input.inspect,
    sessionId: input.sessionId,
    volunteeredOpening: true,
    maxTurns: 0,
    openingPreferredNeed: TIMING_NEED,
  });
  const openingStakes = (collected.session.decision_context?.reality_facts ?? []).filter(
    (row) =>
      row.source_stage === "opening" && (row.fact_roles ?? []).includes("stakes"),
  );
  if (openingStakes.length > 0) {
    return {
      error: "opening_preinjected_stakes",
      detail: { opening_stakes_fact_ids: openingStakes.map((row) => row.fact_id) },
    };
  }
  const pending = collected.pending;
  const pendingRole = pending?.fact_role_codes[0] ?? "";
  const pendingBare = input.fixture.bareLightInterviewRole(pendingRole);
  if (!pending || !pendingRole) {
    return {
      error: "opening_non_stakes_role_not_actually_authorized",
      detail: {
        pending,
        ordinary_sends: collected.ordinary_sends,
        final_disposition: collected.final_disposition,
        missing: collected.missing,
        remaining_hard_budget:
          collected.session.decision_understanding?.budget.remaining_hard_budget ?? null,
        blocked_reason: collected.blocked_reason,
      },
    };
  }
  if (pending.fact_role_codes.some((role) => role.includes("stakes"))) {
    return {
      error: "current_authorized_role_is_stakes",
      detail: {
        pending,
        opening_selected_need_id:
          collected.session.decision_understanding?.last_sent_question?.need_ids ?? null,
      },
    };
  }
  const opened = await input.inspect({
    session: collected.session,
    now: collected.now,
    persist_ok: true,
  });
  if (!opened.missing.some((row) => row.role_code === "stakes")) {
    return {
      error: "stakes_not_missing_when_non_stakes_authorized",
      detail: { missing: opened.missing, pending, pending_bare_role: pendingBare },
    };
  }
  const timingTurn = pendingBare === "timing_window";
  const authorizedAnswer = timingTurn
    ? {
        statement: `The written offer expires on March 15. ${STAKES_VOLUNTEERED_CLAUSE}`,
        quote: "expires on March 15",
        kind: "reality_fact" as const,
      }
    : input.fixture.d1SemanticAnswerForRole(pendingRole);
  const statement = timingTurn
    ? authorizedAnswer.statement
    : `${authorizedAnswer.statement} ${STAKES_VOLUNTEERED_CLAUSE}`;
  const stakesOffsets = input.fixture.quoteOffsetsAgainstTrimmed(
    statement,
    STAKES_VOLUNTEERED_QUOTE,
  );
  const authorizedChanges = timingTurn
    ? [
        {
          kind: "reality_fact",
          source_quote: authorizedAnswer.quote,
          source_start: input.fixture.quoteOffsetsAgainstTrimmed(
            statement,
            authorizedAnswer.quote,
          ).source_start,
          source_end: input.fixture.quoteOffsetsAgainstTrimmed(
            statement,
            authorizedAnswer.quote,
          ).source_end,
          role_code_hint: TIMING_ROLE_CODE,
          certainty: "explicit",
          text: authorizedAnswer.quote,
        },
      ]
    : input.fixture.d1LocatedChangesForRole({
        statement,
        roleCode: pendingRole,
        answer: authorizedAnswer,
      });
  let clockMs = Date.parse(collected.now) + 60_000;
  let nowIso = new Date(clockMs).toISOString();
  await input.fixture.setDi21DateClock(nowIso);
  const volunteeredTurn = `${input.sessionId}_stakes_vol`;
  const volunteeredRound = await input.fixture.captureLightSpecialOrdinary({
    label: volunteeredTurn,
    session: collected.session,
    statement,
    sourceTurnId: volunteeredTurn,
    locale: "en",
    now: nowIso,
    deliveryReadiness: true,
    injectOutput: ({ request }) =>
      input.fixture.d1BuildOrdinarySyntheticTurn({
        request,
        statement,
        locale: "en",
        classification: "clear_answer",
        protectionKind: "valid_answer",
        authorizedNeedIds: pending.need_ids,
        authorizedRoleCodes: pending.fact_role_codes,
        changes: authorizedChanges,
        volunteeredEvidence: [
          {
            need_id: STAKES_NEED,
            role_code: "stakes",
            kind: "reality_fact",
            source_quote: STAKES_VOLUNTEERED_QUOTE,
            source_start: stakesOffsets.source_start,
            source_end: stakesOffsets.source_end,
            certainty: "explicit",
          },
        ],
      }),
  });
  if (volunteeredRound.constructor_error || volunteeredRound.persist_error) {
    return {
      error: "ordinary_volunteered_stakes_turn_failed",
      detail: {
        constructor_error: volunteeredRound.constructor_error,
        persist_error: volunteeredRound.persist_error,
        authorized_role_codes: pending.fact_role_codes,
      },
    };
  }
  const attachedVol = await d1AttachAuthorized({
    fixture: input.fixture,
    round: volunteeredRound,
    turnId: volunteeredTurn,
    assistantTurnId: `${volunteeredTurn}_asst`,
    now: nowIso,
  });
  let session = attachedVol.session;
  let nextPending = attachedVol.pending;
  let ordinarySends = collected.ordinary_sends + (attachedVol.attach_success ? 1 : 0);
  let answerCount = collected.answer_count + 1;
  const stakesFact = (session.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_turn_id === volunteeredTurn && (row.fact_roles ?? []).includes("stakes"),
  );
  if (!stakesFact) {
    return {
      error: "ordinary_volunteered_stakes_not_written",
      detail: {
        constructor_error: volunteeredRound.constructor_error,
        persist_error: volunteeredRound.persist_error,
        authorized_role_codes: pending.fact_role_codes,
      },
    };
  }
  const writtenIdentity = d2OrdinaryVolunteeredStakesIdentity({
    session,
    factId: stakesFact.fact_id,
    sourceTurnId: volunteeredTurn,
    expectedAuthorizedBareRole: pendingBare,
  });
  if (!writtenIdentity.ok) {
    return { error: writtenIdentity.error, detail: writtenIdentity.detail };
  }
  for (let i = 0; i < 12; i += 1) {
    session = input.refreshDecisionUnderstanding(session, { now: nowIso });
    const inspected = await input.inspect({
      session,
      now: nowIso,
      persist_ok: true,
    });
    if (inspected.disposition === "ready_for_review") {
      if (inspected.missing.length !== 0) {
        return {
          error: "stakes_path_ready_with_missing_roles",
          detail: { missing: inspected.missing },
        };
      }
      const readyIdentity = d2OrdinaryVolunteeredStakesIdentity({
        session,
        factId: stakesFact.fact_id,
        sourceTurnId: volunteeredTurn,
        expectedAuthorizedBareRole: pendingBare,
      });
      if (!readyIdentity.ok) {
        return { error: readyIdentity.error, detail: readyIdentity.detail };
      }
      return {
        session,
        now: nowIso,
        ordinary_sends: ordinarySends,
        answer_count: answerCount,
        stakes_fact_id: stakesFact.fact_id,
        stakes_source_turn_id: volunteeredTurn,
        authorized_role_codes: readyIdentity.authorized_role_codes,
        volunteered_bindings: readyIdentity.volunteered_bindings,
        final_disposition: inspected.disposition,
        missing: inspected.missing,
      };
    }
    if (inspected.disposition === "blocked") {
      return {
        error: "stakes_path_blocked_before_ready",
        detail: {
          missing: inspected.missing,
          blocked_reason: inspected.blocked_reason ?? null,
          remaining_hard_budget:
            session.decision_understanding?.budget.remaining_hard_budget ?? null,
        },
      };
    }
    if (!nextPending) {
      return {
        error: "stakes_path_pending_missing_before_ready",
        detail: { missing: inspected.missing, disposition: inspected.disposition },
      };
    }
    clockMs += 60_000;
    nowIso = new Date(clockMs).toISOString();
    await input.fixture.setDi21DateClock(nowIso);
    const nextRole = nextPending.fact_role_codes[0] ?? "";
    const nextAnswer = input.fixture.d1SemanticAnswerForRole(nextRole);
    const userTurnId = `${input.sessionId}_turn_${i}_${clockMs}`;
    const round = await input.fixture.captureLightSpecialOrdinary({
      label: userTurnId,
      session,
      statement: nextAnswer.statement,
      sourceTurnId: userTurnId,
      locale: "en",
      now: nowIso,
      deliveryReadiness: true,
      injectOutput: ({ request }) =>
        input.fixture.d1BuildOrdinarySyntheticTurn({
          request,
          statement: nextAnswer.statement,
          locale: "en",
          classification: "clear_answer",
          protectionKind: "valid_answer",
          authorizedNeedIds: nextPending!.need_ids,
          authorizedRoleCodes: nextPending!.fact_role_codes,
          changes: input.fixture.d1LocatedChangesForRole({
            statement: nextAnswer.statement,
            roleCode: nextRole,
            answer: nextAnswer,
          }),
        }),
    });
    if (round.constructor_error || round.persist_error) {
      return {
        error: "stakes_path_followup_turn_failed",
        detail: {
          constructor_error: round.constructor_error,
          persist_error: round.persist_error,
        },
      };
    }
    const attached = await d1AttachAuthorized({
      fixture: input.fixture,
      round,
      turnId: userTurnId,
      assistantTurnId: `${userTurnId}_asst`,
      now: nowIso,
    });
    session = attached.session;
    nextPending = attached.pending;
    if (attached.attach_success) ordinarySends += 1;
    answerCount += 1;
  }
  const last = await input.inspect({ session, now: nowIso, persist_ok: true });
  return {
    error: "stakes_path_not_ready",
    detail: { missing: last.missing, disposition: last.disposition, ordinary_sends: ordinarySends },
  };
}

async function runD2CReviewButton(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  session: POJUSessionState;
  now: string;
  snapshot: Awaited<ReturnType<typeof d2InspectReadySession>>;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const reviewMod = await import("../lib/poju/decision-intake/light-interview-final-review");
  const persist = input.fixture.createIsolatedMemoryPersist();
  const controller = reviewMod.createLightInterviewFinalReviewController({
    session_id: input.session.session_id,
    persist: persist.persist,
    nowIso: () => input.now,
  });
  const built = controller.buildFinalReview(input.session);
  const current = controller.currentReview();
  const refs = built.ok
    ? reviewMod.buildFinalReviewEditReferences({
        session: input.session,
        review: built.review,
      })
    : [];
  const detail = {
    d1: {
      disposition: input.snapshot.inspected.disposition,
      missing: input.snapshot.inspected.missing,
      confirmable_targets: input.snapshot.inspected.confirmable_targets,
    },
    understanding_verdict: input.snapshot.understanding_verdict,
    understanding_can_ask: input.snapshot.understanding_can_ask,
    session_ready_for_final_confirm: input.snapshot.session_ready_for_final_confirm,
    last_sent_plan_id: input.snapshot.last_sent_plan_id,
    next_question_plan: input.snapshot.next_question_plan,
    c_build_ok: built.ok,
    c_build_reason: built.ok ? null : built.reason,
    review_id: built.ok ? built.review.review_id : current?.review_id ?? null,
    review_revision: built.ok ? built.review.review_revision : current?.review_revision ?? null,
    confirmable: built.ok ? built.review.confirmable : current?.confirmable ?? null,
    button_event: built.ok
      ? {
          type: "confirm_and_generate_report",
          session_id: input.session.session_id,
          review_id: built.review.review_id,
          review_revision: built.review.review_revision,
        }
      : null,
    evidence_ref_ids: built.ok ? built.review.evidence_refs.map((row) => row.id) : [],
    correction_target_fact_ids: refs
      .filter((row) => row.kind === "correction_target")
      .map((row) => row.fact_id ?? null),
    confirmation_event_count: (input.session.confirmation_events ?? []).length,
  };
  if (input.snapshot.inspected.disposition !== "ready_for_review") {
    return { status: "FAIL", detail: { ...detail, reason: "d1_session_not_ready_for_review" } };
  }
  if (!built.ok || !built.review.review_id || !detail.button_event) {
    return { status: "FAIL", detail: { ...detail, reason: "c_build_or_button_identity_missing" } };
  }
  return { status: "PASS", detail };
}

async function runD2CClickWithoutConfirmation(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  session: POJUSessionState;
  now: string;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const reviewMod = await import("../lib/poju/decision-intake/light-interview-final-review");
  const persist = input.fixture.createIsolatedMemoryPersist();
  const controller = reviewMod.createLightInterviewFinalReviewController({
    session_id: input.session.session_id,
    persist: persist.persist,
    nowIso: () => input.now,
  });
  const built = controller.buildFinalReview(input.session);
  if (!built.ok) {
    return {
      status: "FAIL",
      detail: { reason: "c_build_rejected_before_click", c_build_reason: built.reason },
    };
  }
  const beforeEvents = (input.session.confirmation_events ?? []).length;
  const beforeFacts = JSON.stringify(d2FactEvidenceRows(input.session));
  const clicked = await controller.confirmCurrentFinalReview({
    event: {
      type: "confirm_and_generate_report",
      session_id: input.session.session_id,
      review_id: built.review.review_id,
      review_revision: built.review.review_revision,
    },
    loadSession: () => input.session,
  });
  const afterSession = clicked.session;
  const afterEvents = (afterSession.confirmation_events ?? []).length;
  const promoted = (afterSession.decision_context?.reality_facts ?? []).filter(
    (fact) => fact.user_confirmed === true || fact.status === "confirmed",
  );
  const detail = {
    click_ok: clicked.ok,
    click_reason: clicked.ok ? null : clicked.reason,
    handoff_outcome: clicked.ok ? clicked.handoff.outcome : null,
    confirmation_events_before: beforeEvents,
    confirmation_events_after: afterEvents,
    facts_unchanged: JSON.stringify(d2FactEvidenceRows(afterSession)) === beforeFacts,
    promoted_fact_ids: promoted.map((fact) => fact.fact_id),
    dc_status_after: afterSession.decision_context?.status ?? null,
    freeze_receipt_count: (afterSession.dc_freeze_receipts ?? []).length,
  };
  if (!clicked.ok) {
    return { status: "FAIL", detail: { ...detail, reason: "c_latest_button_rejected" } };
  }
  if (clicked.handoff.outcome !== "confirmed_for_handoff") {
    return { status: "FAIL", detail: { ...detail, reason: "c_click_outcome_not_handoff" } };
  }
  if (afterEvents !== beforeEvents || promoted.length > 0 || !detail.facts_unchanged) {
    return { status: "FAIL", detail: { ...detail, reason: "c_click_wrote_confirmation_or_promoted" } };
  }
  if (
    afterSession.decision_context?.status === "final" ||
    (afterSession.dc_freeze_receipts ?? []).length > 0
  ) {
    return { status: "FAIL", detail: { ...detail, reason: "c_click_wrote_freeze" } };
  }
  return { status: "PASS", detail };
}

async function runD2CSummaryCorrection(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  session: POJUSessionState;
  now: string;
  targetFactId: string;
  roleCode: string;
  statement: string;
  quote: string;
  sourceTurnId: string;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const reviewMod = await import("../lib/poju/decision-intake/light-interview-final-review");
  const persist = input.fixture.createIsolatedMemoryPersist();
  const controller = reviewMod.createLightInterviewFinalReviewController({
    session_id: input.session.session_id,
    persist: persist.persist,
    nowIso: () => input.now,
  });
  const built = controller.buildFinalReview(input.session);
  if (!built.ok) {
    return {
      status: "FAIL",
      detail: {
        reason: "c_build_rejected_before_correction",
        c_build_reason: built.reason,
        target_fact_id: input.targetFactId,
        role_code: input.roleCode,
      },
    };
  }
  const refs = reviewMod.buildFinalReviewEditReferences({
    session: input.session,
    review: built.review,
  });
  const targetAsr = (input.session.intake_answer_sources ?? []).find((row) => {
    const fact = (input.session.decision_context?.reality_facts ?? []).find(
      (item) => item.fact_id === input.targetFactId,
    );
    return row.source_turn_id === fact?.source_turn_id;
  });
  const began = controller.beginFinalReviewUpdate(input.session);
  let staleAfterBegin: { ok: boolean; reason: string | null } | null = null;
  if (began.ok) {
    const stale = await controller.confirmCurrentFinalReview({
      event: {
        type: "confirm_and_generate_report",
        session_id: input.session.session_id,
        review_id: built.review.review_id,
        review_revision: built.review.review_revision,
      },
      loadSession: () => input.session,
    });
    staleAfterBegin = { ok: stale.ok, reason: stale.ok ? null : stale.reason };
  }
  const inbound = input.fixture.appendUserAuthoredMessage(input.session, {
    statement: input.statement,
    sourceTurnId: input.sourceTurnId,
    timestamp: input.now,
  });
  const offsets = input.fixture.quoteOffsetsAgainstTrimmed(input.statement, input.quote);
  const updated = began.ok
    ? await controller.completeFinalReviewUpdate({
        session: inbound,
        statement: input.statement,
        source_turn_id: input.sourceTurnId,
        locale: "en",
        operation_id: began.operation_id,
        interpret: ({ request }) =>
          input.fixture.syntheticLightSpecialOutput({
            request,
            statement: input.statement,
            locale: "en",
            classification: "correction",
            protectionKind: "valid_correction",
            changes: [
              {
                kind: "reality_fact",
                source_quote: input.quote,
                source_start: offsets.source_start,
                source_end: offsets.source_end,
                role_code_hint: input.roleCode,
                certainty: "explicit",
                text: input.quote,
              },
            ],
            correction: {
              target_fact_id: input.targetFactId,
              role_code: input.roleCode,
            },
          }),
      })
    : null;
  const afterSession = updated?.session ?? inbound;
  const written = (afterSession.decision_context?.reality_facts ?? []).find(
    (row) =>
      row.source_turn_id === input.sourceTurnId &&
      (row.corrects_fact_ids ?? []).includes(input.targetFactId),
  );
  const updateAsr = (afterSession.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === input.sourceTurnId,
  );
  const detail = {
    target_fact_id: input.targetFactId,
    role_code: input.roleCode,
    target_authorized_role_codes: targetAsr?.authorized_role_codes ?? [],
    target_volunteered_bindings: targetAsr?.volunteered_bindings ?? [],
    correction_target_in_c_refs: refs.some(
      (row) => row.kind === "correction_target" && row.fact_id === input.targetFactId,
    ),
    begin_ok: began.ok,
    begin_reason: began.ok ? null : began.reason,
    stale_button_after_begin: staleAfterBegin,
    complete_ok: updated?.ok ?? false,
    complete_status: updated && updated.ok ? updated.status : null,
    complete_reason:
      updated && !updated.ok
        ? updated.reason
        : updated && updated.ok
          ? updated.reason ?? null
          : began.ok
            ? null
            : began.reason,
    written: Boolean(written),
    written_fact_id: written?.fact_id ?? null,
    corrects_fact_ids: written?.corrects_fact_ids ?? [],
    update_asr_turn_kind: updateAsr?.turn_kind ?? null,
    update_authorization_source: updateAsr?.final_review_update?.authorization_source ?? null,
    confirmation_event_count: (afterSession.confirmation_events ?? []).length,
  };
  if (!began.ok) {
    return { status: "FAIL", detail: { ...detail, reason: "c_begin_update_rejected" } };
  }
  if (staleAfterBegin?.ok !== false) {
    return { status: "FAIL", detail: { ...detail, reason: "old_button_still_valid_after_begin" } };
  }
  if (!updated || written) {
    return {
      status: "FAIL",
      detail: { ...detail, reason: "default_c_gained_volunteered_correction" },
    };
  }
  if ((afterSession.confirmation_events ?? []).length !== (input.session.confirmation_events ?? []).length) {
    return { status: "FAIL", detail: { ...detail, reason: "correction_wrote_confirmation_event" } };
  }
  return { status: "PASS", detail };
}

async function d2ReadinessDiagnostics(input: {
  session: POJUSessionState;
  now: string;
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
  inspect: typeof import("../lib/poju/decision-intake/light-interview-delivery-readiness").inspectLightInterviewDeliveryReadiness;
  sessionReadyForFinalConfirm: typeof import("../lib/poju/decision-intake/confirm-and-freeze").sessionReadyForFinalConfirm;
}): Promise<Record<string, unknown>> {
  const refreshed = input.refreshDecisionUnderstanding(input.session, { now: input.now });
  const inspected = await input.inspect({
    session: refreshed,
    now: input.now,
    persist_ok: true,
  });
  return {
    unrefreshed_old_c_ready: input.sessionReadyForFinalConfirm(input.session),
    refreshed_old_c_ready: input.sessionReadyForFinalConfirm(refreshed),
    d1_disposition: inspected.disposition,
    d1_missing: inspected.missing,
    d1_confirmable_targets: inspected.confirmable_targets,
    asr: (refreshed.intake_answer_sources ?? []).map((row) => ({
      source_turn_id: row.source_turn_id,
      turn_kind: row.turn_kind ?? null,
      raw_user_statement: row.raw_user_statement,
      classification: row.interpretation?.classification ?? null,
      authorized_role_codes: row.authorized_role_codes,
      volunteered_bindings: row.volunteered_bindings ?? [],
      writes: row.interpretation?.writes ?? [],
    })),
    facts: (refreshed.decision_context?.reality_facts ?? []).map((row) => ({
      fact_id: row.fact_id,
      statement: row.statement,
      source_turn_id: row.source_turn_id ?? null,
      fact_roles: row.fact_roles ?? [],
      related_dir_ids: row.related_dir_ids ?? [],
      corrects_fact_ids: row.corrects_fact_ids ?? [],
      status: row.status,
      verification_level: row.verification_level,
    })),
  };
}

async function runD2Branch(
  name: string,
  run: () => Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }>,
): Promise<D2BranchResult> {
  try {
    const result = await run();
    return { name, status: result.status, detail: result.detail };
  } catch (err) {
    return {
      name,
      status: "FAIL",
      detail: err instanceof Error ? err.message : "d2_branch_threw",
    };
  }
}

async function runD2Pretest(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
}): Promise<void> {
  const { inspectLightInterviewDeliveryReadiness } = await import(
    "../lib/poju/decision-intake/light-interview-delivery-readiness"
  );
  const { evaluateDecisionSufficiency } = await import(
    "../lib/poju/decision-context/stop-criteria"
  );
  const { sessionReadyForFinalConfirm } = await import(
    "../lib/poju/decision-intake/confirm-and-freeze"
  );
  const branches: D2BranchResult[] = [];
  const record = (row: D2BranchResult) => {
    branches.push(row);
    console.log(`D2_BRANCH ${JSON.stringify(row)}`);
  };
  await input.fixture.enableDi21DateClock(input.fixture.DI21_SYNTH_NOW);
  try {
    const marcus = await collectD1FromBootstrap({
      fixture: input.fixture,
      refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
      inspect: inspectLightInterviewDeliveryReadiness,
      sessionId: "sess_r3d2_marcus7",
      volunteeredOpening: true,
    });
    const marcusSnap = await d2InspectReadySession({
      session: marcus.session,
      now: marcus.now,
      inspect: inspectLightInterviewDeliveryReadiness,
      evaluateDecisionSufficiency,
      sessionReadyForFinalConfirm,
    });
    record(
      await runD2Branch("d2_marcus7_d1_collection", async () => {
        const missingCount = Array.isArray(marcus.missing) ? marcus.missing.length : -1;
        const detail = {
          ordinary_sends: marcus.ordinary_sends,
          answer_count: marcus.answer_count,
          final_disposition: marcus.final_disposition,
          missing: marcus.missing,
          confirmable_targets: marcusSnap.inspected.confirmable_targets,
          facts: marcusSnap.facts,
          constraints: marcusSnap.constraints,
        };
        if (marcus.ordinary_sends !== 7 || marcus.answer_count !== 7) {
          return { status: "FAIL", detail: { ...detail, reason: "marcus_loop_not_seven" } };
        }
        if (marcus.final_disposition !== "ready_for_review" || missingCount !== 0) {
          return { status: "FAIL", detail: { ...detail, reason: "marcus_not_ready" } };
        }
        return { status: "PASS", detail };
      }),
    );

    const rich = await collectD1FromBootstrap({
      fixture: input.fixture,
      refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
      inspect: inspectLightInterviewDeliveryReadiness,
      sessionId: "sess_r3d2_rich3",
      volunteeredOpening: true,
      statement: input.fixture.MARCUS_RICH_FIRST,
      claims: input.fixture.D1_RICH_OPENING_VOLUNTEERED_CLAIMS,
    });
    const richSnap = await d2InspectReadySession({
      session: rich.session,
      now: rich.now,
      inspect: inspectLightInterviewDeliveryReadiness,
      evaluateDecisionSufficiency,
      sessionReadyForFinalConfirm,
    });
    record(
      await runD2Branch("d2_rich3_d1_collection", async () => {
        const missingCount = Array.isArray(rich.missing) ? rich.missing.length : -1;
        const detail = {
          ordinary_sends: rich.ordinary_sends,
          answer_count: rich.answer_count,
          final_disposition: rich.final_disposition,
          missing: rich.missing,
          confirmable_targets: richSnap.inspected.confirmable_targets,
          facts: richSnap.facts,
          constraints: richSnap.constraints,
        };
        if (rich.ordinary_sends !== 3 || rich.answer_count !== 3) {
          return { status: "FAIL", detail: { ...detail, reason: "rich_loop_not_three" } };
        }
        if (rich.final_disposition !== "ready_for_review" || missingCount !== 0) {
          return { status: "FAIL", detail: { ...detail, reason: "rich_not_ready" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_marcus7_c_review_button", async () =>
        runD2CReviewButton({
          fixture: input.fixture,
          session: marcus.session,
          now: marcus.now,
          snapshot: marcusSnap,
        }),
      ),
    );
    record(
      await runD2Branch("d2_rich3_d1_and_old_c_readiness", async () => {
        const detail = await d2ReadinessDiagnostics({
          session: rich.session,
          now: rich.now,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
          sessionReadyForFinalConfirm,
        });
        if (detail.d1_disposition !== "ready_for_review" || !Array.isArray(detail.d1_missing) || detail.d1_missing.length !== 0) {
          return { status: "FAIL", detail: { ...detail, reason: "rich3_d1_not_ready_after_refresh" } };
        }
        return { status: "PASS", detail };
      }),
    );
    record(
      await runD2Branch("d2_rich3_c_review_button", async () =>
        runD2CReviewButton({
          fixture: input.fixture,
          session: rich.session,
          now: rich.now,
          snapshot: richSnap,
        }),
      ),
    );
    record(
      await runD2Branch("d2_marcus7_c_click_authorizes_without_confirmation", async () =>
        runD2CClickWithoutConfirmation({
          fixture: input.fixture,
          session: marcus.session,
          now: marcus.now,
        }),
      ),
    );
    record(
      await runD2Branch("d2_rich3_c_click_authorizes_without_confirmation", async () =>
        runD2CClickWithoutConfirmation({
          fixture: input.fixture,
          session: rich.session,
          now: rich.now,
        }),
      ),
    );

    const openingOutcome = (marcus.session.decision_context?.reality_facts ?? []).find(
      (row) =>
        row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
    );
    record(
      await runD2Branch("d2_c_correct_opening_desired_outcome", async () => {
        if (!openingOutcome) {
          return { status: "FAIL", detail: { reason: "opening_desired_outcome_missing" } };
        }
        return runD2CSummaryCorrection({
          fixture: input.fixture,
          session: marcus.session,
          now: marcus.now,
          targetFactId: openingOutcome.fact_id,
          roleCode: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
          statement: "Correction: I now want a path that keeps a stable income first.",
          quote: "keeps a stable income first",
          sourceTurnId: "sess_r3d2_c_corr_outcome",
        });
      }),
    );

    const stakesReady = await collectD2OrdinaryVolunteeredStakesReady({
      fixture: input.fixture,
      refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
      inspect: inspectLightInterviewDeliveryReadiness,
      sessionId: "sess_r3d2_stakes",
    });
    record(
      await runD2Branch("d2_c_correct_ordinary_volunteered_stakes", async () => {
        if ("error" in stakesReady) {
          return { status: "FAIL", detail: stakesReady };
        }
        const identity = d2OrdinaryVolunteeredStakesIdentity({
          session: stakesReady.session,
          factId: stakesReady.stakes_fact_id,
          sourceTurnId: stakesReady.stakes_source_turn_id,
        });
        if (!identity.ok) {
          return { status: "FAIL", detail: { reason: identity.error, identity: identity.detail } };
        }
        const missingCount = Array.isArray(stakesReady.missing) ? stakesReady.missing.length : -1;
        if (stakesReady.final_disposition !== "ready_for_review" || missingCount !== 0) {
          return {
            status: "FAIL",
            detail: {
              reason: "ordinary_volunteered_stakes_path_not_ready",
              disposition: stakesReady.final_disposition,
              missing: stakesReady.missing,
            },
          };
        }
        const correction = await runD2CSummaryCorrection({
          fixture: input.fixture,
          session: stakesReady.session,
          now: stakesReady.now,
          targetFactId: stakesReady.stakes_fact_id,
          roleCode: "v1/dir/DIR-DEF-STAKES/role/stakes",
          statement: "Correction: a wrong choice could cost my household stability.",
          quote: "cost my household stability",
          sourceTurnId: "sess_r3d2_c_corr_stakes",
        });
        return {
          status: correction.status,
          detail: {
            collection: {
              ordinary_sends: stakesReady.ordinary_sends,
              answer_count: stakesReady.answer_count,
              final_disposition: stakesReady.final_disposition,
              missing: stakesReady.missing,
              stakes_fact_id: stakesReady.stakes_fact_id,
              stakes_source_turn_id: stakesReady.stakes_source_turn_id,
              authorized_role_codes: identity.authorized_role_codes,
              volunteered_bindings: identity.volunteered_bindings,
            },
            correction: correction.detail,
          },
        };
      }),
    );

    record(
      await runD2Branch("d2_positive_sufficiency_evidence_roles", async () => {
        const detail = {
          marcus: {
            ordinary_sends: marcus.ordinary_sends,
            disposition: marcusSnap.inspected.disposition,
            missing: marcusSnap.inspected.missing,
            confirmable_targets: marcusSnap.inspected.confirmable_targets,
            can_stop: marcusSnap.sufficiency?.canStop ?? null,
            sufficiency_verdict: marcusSnap.sufficiency?.verdict ?? null,
            blocking_dir_ids: marcusSnap.sufficiency?.blocking_dir_ids ?? [],
            facts: marcusSnap.facts,
            constraints: marcusSnap.constraints,
          },
          rich: {
            ordinary_sends: rich.ordinary_sends,
            disposition: richSnap.inspected.disposition,
            missing: richSnap.inspected.missing,
            confirmable_targets: richSnap.inspected.confirmable_targets,
            can_stop: richSnap.sufficiency?.canStop ?? null,
            sufficiency_verdict: richSnap.sufficiency?.verdict ?? null,
            blocking_dir_ids: richSnap.sufficiency?.blocking_dir_ids ?? [],
            facts: richSnap.facts,
            constraints: richSnap.constraints,
          },
        };
        if (
          marcus.final_disposition !== "ready_for_review" ||
          rich.final_disposition !== "ready_for_review"
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "positive_collection_not_ready" } };
        }
        if (marcusSnap.facts.length === 0 || richSnap.facts.length === 0) {
          return { status: "FAIL", detail: { ...detail, reason: "positive_evidence_roles_missing" } };
        }
        return { status: "PASS", detail };
      }),
    );
  } finally {
    await input.fixture.restoreDi21DateClock();
  }

  const required = [
    "d2_marcus7_d1_collection",
    "d2_rich3_d1_collection",
    "d2_marcus7_c_review_button",
    "d2_rich3_c_review_button",
    "d2_marcus7_c_click_authorizes_without_confirmation",
    "d2_rich3_c_click_authorizes_without_confirmation",
    "d2_c_correct_opening_desired_outcome",
    "d2_c_correct_ordinary_volunteered_stakes",
    "d2_positive_sufficiency_evidence_roles",
  ];
  const missingRequired = required.filter((name) => !branches.some((row) => row.name === name));
  const failed = branches.filter((row) => row.status === "FAIL");
  const blocked = branches.filter((row) => row.status === "BLOCKED");
  console.log(
    `D2_PRETEST_SUMMARY ${JSON.stringify({
      branches,
      failed: failed.map((row) => row.name),
      blocked: blocked.map((row) => row.name),
      missing_required: missingRequired,
      handoff_module: "present_after_red",
    })}`,
  );
  if (failed.length > 0 || blocked.length > 0 || missingRequired.length > 0) {
    process.exitCode = 1;
  }
}

function d2Clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function createD2OfflineStore(session: POJUSessionState) {
  const state = {
    current: d2Clone(session),
    failNext: false,
    commits: 0,
  };
  return {
    state,
    load: () => d2Clone(state.current),
    persist: async (
      _previous: POJUSessionState,
      next: POJUSessionState,
      _key: string,
      expected?: {
        context_id: string;
        context_version: number;
        session_revision?: number;
        session_id?: string;
        evidence_fingerprint?: string;
      },
    ) => {
      if (state.failNext) {
        state.failNext = false;
        return { session: d2Clone(state.current), committed: false, error: "persist_failed" };
      }
      if (
        expected &&
        (state.current.decision_context?.context_id !== expected.context_id ||
          state.current.decision_context?.version !== expected.context_version ||
          (expected.session_revision != null &&
            state.current.session_revision !== expected.session_revision) ||
          (expected.session_id != null && state.current.session_id !== expected.session_id))
      ) {
        return { session: d2Clone(state.current), committed: false, error: "cas_mismatch" };
      }
      if (
        expected?.evidence_fingerprint &&
        d2AuthoritativeEvidenceFingerprint(state.current) !== expected.evidence_fingerprint
      ) {
        return { session: d2Clone(state.current), committed: false, error: "cas_mismatch" };
      }
      state.current = d2Clone(next);
      state.commits += 1;
      return { session: d2Clone(state.current), committed: true };
    },
  };
}

function createD3SharedRefStore(session: POJUSessionState) {
  const state = {
    current: d2Clone(session),
    failNext: false,
    commits: 0,
  };
  return {
    state,
    load: () => state.current,
    persist: async (
      _previous: POJUSessionState,
      next: POJUSessionState,
      _key: string,
      expected?: {
        context_id: string;
        context_version: number;
        session_revision?: number;
        session_id?: string;
        evidence_fingerprint?: string;
      },
    ) => {
      if (state.failNext) {
        state.failNext = false;
        return { session: state.current, committed: false, error: "persist_failed" };
      }
      if (
        expected &&
        (state.current.decision_context?.context_id !== expected.context_id ||
          state.current.decision_context?.version !== expected.context_version ||
          (expected.session_revision != null &&
            state.current.session_revision !== expected.session_revision) ||
          (expected.session_id != null && state.current.session_id !== expected.session_id))
      ) {
        return { session: state.current, committed: false, error: "cas_mismatch" };
      }
      if (
        expected?.evidence_fingerprint &&
        d2AuthoritativeEvidenceFingerprint(state.current) !== expected.evidence_fingerprint
      ) {
        return { session: state.current, committed: false, error: "cas_mismatch" };
      }
      state.current = d2Clone(next);
      state.commits += 1;
      return { session: state.current, committed: true };
    },
  };
}

function d2DisplayedKeyDetailIds(review: {
  key_details: Array<{ display_text: string; evidence_ids: string[]; classifications: string[] }>;
}): string[] {
  return [...new Set(review.key_details.flatMap((row) => row.evidence_ids))];
}

function d2EventTargetIds(
  events: Array<{
    target_type?: string;
    fact_id?: string;
    constraint_id?: string;
  }>,
): { facts: string[]; constraints: string[] } {
  const facts: string[] = [];
  const constraints: string[] = [];
  for (const row of events) {
    if (row.target_type === "constraint" && row.constraint_id) constraints.push(row.constraint_id);
    else if (row.fact_id) facts.push(row.fact_id);
  }
  return { facts, constraints };
}

function d2SameIdSet(left: string[], right: string[]): boolean {
  const a = [...new Set(left)].sort();
  const b = [...new Set(right)].sort();
  return JSON.stringify(a) === JSON.stringify(b);
}

function d2IsOpeningContainer(fact: {
  fact_roles?: string[];
  source_stage?: string;
}): boolean {
  return (fact.fact_roles ?? []).includes("opening_user_statement");
}

function d2AuthorityRejectReason(reason: string | null | undefined): boolean {
  if (!reason) return false;
  return (
    reason.includes("correction_target_superseded") ||
    reason.includes("correction_target_not_in_current_review") ||
    reason.includes("correction_target_not_in_session_history") ||
    reason.includes("correction_multiple_targets") ||
    reason.includes("correction_target_not_unique") ||
    reason.includes("correction_role_not_historically_authorized") ||
    reason.includes("correction_binding") ||
    reason.includes("change_source_quote_unlocated") ||
    reason.includes("volunteered")
  );
}

async function d2RunLegalPastAttemptSupplement(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  handoffMod: typeof import("../lib/poju/decision-intake/light-interview-freeze-handoff");
  session: POJUSessionState;
  now: string;
  sourceTurnId: string;
  certainty?: "explicit" | "estimated";
}): Promise<
  | {
      ok: true;
      store: ReturnType<typeof createD2OfflineStore>;
      handoff: ReturnType<typeof input.handoffMod.createLightInterviewFreezeHandoff>;
      rebuilt: Extract<
        Awaited<
          ReturnType<
            ReturnType<typeof input.handoffMod.createLightInterviewFreezeHandoff>["buildSummary"]
          >
        >,
        { ok: true }
      >;
      written: NonNullable<POJUSessionState["decision_context"]>["reality_facts"][number];
      asr: NonNullable<POJUSessionState["intake_answer_sources"]>[number];
      statement: string;
      quote: string;
      offsets: { source_start: number; source_end: number };
    }
  | { ok: false; detail: unknown }
> {
  const reviewMod = await import("../lib/poju/decision-intake/light-interview-final-review");
  const store = createD2OfflineStore(input.session);
  const handoff = input.handoffMod.createLightInterviewFreezeHandoff({
    session_id: input.session.session_id,
    persist: store.persist,
    loadSession: store.load,
    nowIso: () => input.now,
  });
  const built = await handoff.buildSummary(store.load());
  if (!built.ok) return { ok: false, detail: built };
  const refs = reviewMod.buildFinalReviewEditReferences({
    session: built.session,
    review: built.review,
    d1Authenticated: true,
  });
  const pastAttemptRefs = refs.filter(
    (row) =>
      row.kind === "open_need" &&
      row.dir_id === "DIR-PAST-ATTEMPTS" &&
      row.fact_role === "past_attempt" &&
      row.role_code === "v1/dir/DIR-PAST-ATTEMPTS/role/past_attempt" &&
      row.need_id === "need:dc:DIR-PAST-ATTEMPTS",
  );
  if (pastAttemptRefs.length !== 1) {
    return { ok: false, detail: { reason: "past_attempt_open_need_missing", refs } };
  }
  const openNeed = pastAttemptRefs[0]!;
  const began = await handoff.beginUpdate(store.load());
  if (!began.ok) return { ok: false, detail: { reason: "supplement_begin_rejected", began } };
  const statement =
    "I reviewed the written Austin offer and asked my manager for a written promotion timeline.";
  const quote = "reviewed the written Austin offer";
  const inbound = input.fixture.appendUserAuthoredMessage(store.load(), {
    statement,
    sourceTurnId: input.sourceTurnId,
    timestamp: input.now,
  });
  const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
  const updated = await handoff.completeUpdate({
    session: inbound,
    statement,
    source_turn_id: input.sourceTurnId,
    locale: "en",
    operation_id: began.operation_id,
    interpret: ({ request }) =>
      input.fixture.syntheticLightSpecialOutput({
        request,
        statement,
        locale: "en",
        classification: "supplement",
        askMode: "no_ask",
        changes: [
          {
            kind: "reality_fact",
            source_quote: quote,
            source_start: offsets.source_start,
            source_end: offsets.source_end,
            role_code_hint: openNeed.role_code,
            certainty: input.certainty ?? "explicit",
            text: quote,
          },
        ],
      }),
  });
  const afterComplete = store.load();
  const written = (afterComplete.decision_context?.reality_facts ?? []).find(
    (row) => row.source_turn_id === input.sourceTurnId,
  );
  const asr = (afterComplete.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === input.sourceTurnId,
  );
  const rebuilt = await handoff.buildSummary(store.load());
  if (!updated.ok || !written || !asr || !rebuilt.ok) {
    return {
      ok: false,
      detail: {
        reason: "supplement_or_rebuild_failed",
        complete_ok: updated.ok,
        complete_reason: updated.ok ? null : updated.reason,
        written: Boolean(written),
        rebuilt_ok: rebuilt.ok,
        rebuilt_reason: rebuilt.ok ? null : rebuilt.reason,
      },
    };
  }
  return {
    ok: true,
    store,
    handoff,
    rebuilt,
    written,
    asr,
    statement,
    quote,
    offsets,
  };
}

function d2ConfirmEvent(input: {
  sessionId: string;
  reviewId: string;
  reviewRevision: number;
  actionId: string;
  now: string;
}) {
  return {
    type: "confirm_and_generate_report" as const,
    session_id: input.sessionId,
    review_id: input.reviewId,
    review_revision: input.reviewRevision,
    confirmation_action_id: input.actionId,
    occurred_at: input.now,
  };
}

function d2OrdinaryDisplayedFact(input: {
  session: POJUSessionState;
  review: { key_details: Array<{ display_text: string; evidence_ids: string[]; classifications: string[] }> };
}): NonNullable<POJUSessionState["decision_context"]>["reality_facts"][number] | null {
  const displayed = new Set(d2DisplayedKeyDetailIds(input.review));
  const facts = input.session.decision_context?.reality_facts ?? [];
  return (
    facts.find((fact) => {
      if (!displayed.has(fact.fact_id) || d2IsOpeningContainer(fact)) return false;
      if (fact.status !== "unverified" || fact.verification_level !== "user_asserted") return false;
      if (facts.some((other) => (other.corrects_fact_ids ?? []).includes(fact.fact_id))) return false;
      const asr = (input.session.intake_answer_sources ?? []).find(
        (row) => row.source_turn_id === fact.source_turn_id,
      );
      if (!asr || asr.turn_kind !== "ordinary_answer") return false;
      return (fact.related_dir_ids ?? []).some((dirId) =>
        (fact.fact_roles ?? []).some((role) =>
          (asr.authorized_role_codes ?? []).includes(`v1/dir/${dirId}/role/${role}`),
        ),
      );
    }) ?? null
  );
}

async function runD2PositiveFreeze(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  session: POJUSessionState;
  now: string;
  label: string;
}): Promise<{ status: "PASS" | "FAIL" | "BLOCKED"; detail: unknown }> {
  const handoffMod = await import("../lib/poju/decision-intake/light-interview-freeze-handoff");
  const store = createD2OfflineStore(input.session);
  const beforeFacts = d2Clone(input.session.decision_context?.reality_facts ?? []);
  const beforeAsr = d2Clone(input.session.intake_answer_sources ?? []);
  const handoff = handoffMod.createLightInterviewFreezeHandoff({
    session_id: input.session.session_id,
    persist: store.persist,
    loadSession: store.load,
    nowIso: () => input.now,
  });
  const built = await handoff.buildSummary(store.load());
  if (!built.ok) {
    const { inspectLightInterviewDeliveryReadiness } = await import(
      "../lib/poju/decision-intake/light-interview-delivery-readiness"
    );
    const { sessionReadyForFinalConfirm } = await import(
      "../lib/poju/decision-intake/confirm-and-freeze"
    );
    const { refreshDecisionUnderstanding } = await import(
      "../lib/poju/decision-intake/understanding-state"
    );
    const diagnostics = await d2ReadinessDiagnostics({
      session: input.session,
      now: input.now,
      refreshDecisionUnderstanding,
      inspect: inspectLightInterviewDeliveryReadiness,
      sessionReadyForFinalConfirm,
    });
    return {
      status: "FAIL",
      detail: { reason: "d2_summary_rejected", label: input.label, built, diagnostics },
    };
  }
  const clickId = handoff.nextClickActionId();
  const confirmed = await handoff.confirmLatestSummary({
    event: {
      type: "confirm_and_generate_report",
      session_id: input.session.session_id,
      review_id: built.review.review_id,
      review_revision: built.review.review_revision,
      confirmation_action_id: clickId,
      occurred_at: input.now,
    },
  });
  if (!confirmed.ok) {
    return {
      status: confirmed.reason === "sufficiency_cannot_stop" ? "BLOCKED" : "FAIL",
      detail: confirmed,
    };
  }
  const after = confirmed.session;
  const freezeOk =
    confirmed.freeze.ok === true &&
    confirmed.freeze.skipped !== true &&
    after.decision_context?.status === "final";
  const events = after.confirmation_events ?? [];
  const promoted = (after.decision_context?.reality_facts ?? []).filter((row) =>
    confirmed.promoted_fact_ids.includes(row.fact_id),
  );
  const estimatesPromoted = (after.decision_context?.reality_facts ?? []).filter(
    (row) => row.verification_level === "user_estimate" && row.status === "confirmed",
  );
  const asrPreserved =
    JSON.stringify(
      (after.intake_answer_sources ?? []).map((row) => ({
        source_turn_id: row.source_turn_id,
        raw_user_statement: row.raw_user_statement,
        volunteered_bindings: row.volunteered_bindings ?? [],
      })),
    ) ===
    JSON.stringify(
      beforeAsr.map((row) => ({
        source_turn_id: row.source_turn_id,
        raw_user_statement: row.raw_user_statement,
        volunteered_bindings: row.volunteered_bindings ?? [],
      })),
    );
  const detail = {
    label: input.label,
    review_id: built.review.review_id,
    confirmable_targets: built.readiness.confirmable_targets,
    confirmation_event_count: events.length,
    promoted_fact_ids: confirmed.promoted_fact_ids,
    promoted_constraint_ids: confirmed.promoted_constraint_ids,
    can_stop: confirmed.sufficiency.canStop,
    freeze_skipped: confirmed.freeze.ok && confirmed.freeze.skipped === true,
    dc_status: after.decision_context?.status ?? null,
    content_hash: after.decision_context?.content_hash ?? null,
    estimates_confirmed: estimatesPromoted.map((row) => row.fact_id),
    asr_preserved: asrPreserved,
    fact_ids_before: beforeFacts.map((row) => row.fact_id),
    fact_ids_after: (after.decision_context?.reality_facts ?? []).map((row) => row.fact_id),
    promoted_legal: promoted.every(
      (row) =>
        row.status === "confirmed" &&
        row.verification_level === "user_asserted" &&
        row.user_confirmed === true,
    ),
    correction_chain_preserved: beforeFacts.every((before) => {
      const afterFact = (after.decision_context?.reality_facts ?? []).find(
        (row) => row.fact_id === before.fact_id,
      );
      return (
        Boolean(afterFact) &&
        JSON.stringify(afterFact?.corrects_fact_ids ?? []) ===
          JSON.stringify(before.corrects_fact_ids ?? []) &&
        afterFact?.source_turn_id === before.source_turn_id &&
        afterFact?.statement === before.statement
      );
    }),
    boundaries_preserved:
      JSON.stringify(after.decision_context?.information_boundaries ?? []) ===
      JSON.stringify(input.session.decision_context?.information_boundaries ?? []),
    events_use_button_action: events.every(
      (row) =>
        row.confirmation_turn_id == null &&
        typeof row.confirmation_action_id === "string" &&
        row.confirmation_action_id.startsWith(clickId),
    ),
  };
  if (!freezeOk || !confirmed.sufficiency.canStop || events.length === 0) {
    return { status: "FAIL", detail: { ...detail, reason: "d2_positive_freeze_incomplete" } };
  }
  if (
    estimatesPromoted.length > 0 ||
    !asrPreserved ||
    !detail.promoted_legal ||
    !detail.correction_chain_preserved ||
    !detail.boundaries_preserved ||
    !detail.events_use_button_action
  ) {
    return { status: "FAIL", detail: { ...detail, reason: "d2_positive_evidence_contract_broken" } };
  }
  return { status: "PASS", detail };
}

async function runD2Acceptance(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
}): Promise<void> {
  const { inspectLightInterviewDeliveryReadiness } = await import(
    "../lib/poju/decision-intake/light-interview-delivery-readiness"
  );
  const handoffMod = await import("../lib/poju/decision-intake/light-interview-freeze-handoff");
  const branches: D2BranchResult[] = [];
  const record = (row: D2BranchResult) => {
    branches.push(row);
    console.log(`D2_ACCEPT ${JSON.stringify(row)}`);
  };
  await input.fixture.enableDi21DateClock(input.fixture.DI21_SYNTH_NOW);
  try {
    const marcus = await collectD1FromBootstrap({
      fixture: input.fixture,
      refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
      inspect: inspectLightInterviewDeliveryReadiness,
      sessionId: "sess_r3d2_accept_marcus7",
      volunteeredOpening: true,
    });
    const rich = await collectD1FromBootstrap({
      fixture: input.fixture,
      refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
      inspect: inspectLightInterviewDeliveryReadiness,
      sessionId: "sess_r3d2_accept_rich3",
      volunteeredOpening: true,
      statement: input.fixture.MARCUS_RICH_FIRST ?? input.fixture.MARCUS_PUBLIC_FIRST,
      claims: input.fixture.D1_RICH_OPENING_VOLUNTEERED_CLAIMS,
    });
    record(
      await runD2Branch("d2_marcus7_click_confirm_freeze", async () =>
        runD2PositiveFreeze({
          fixture: input.fixture,
          session: marcus.session,
          now: marcus.now,
          label: "marcus7",
        }),
      ),
    );
    record(
      await runD2Branch("d2_rich3_click_confirm_freeze", async () =>
        runD2PositiveFreeze({
          fixture: input.fixture,
          session: rich.session,
          now: rich.now,
          label: "rich3",
        }),
      ),
    );

    const budget = await collectD1FromBootstrap({
      fixture: input.fixture,
      refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
      inspect: inspectLightInterviewDeliveryReadiness,
      sessionId: "sess_r3d2_accept_budget",
      maxTurns: 16,
    });
    record(
      await runD2Branch("d2_budget_blocked_no_button", async () => {
        const store = createD2OfflineStore(budget.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: budget.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => budget.now,
        });
        const built = await handoff.buildSummary(store.load());
        const detail = {
          disposition: budget.final_disposition,
          blocked_reason: budget.blocked_reason,
          build_ok: built.ok,
          build_reason: built.ok ? null : built.reason,
          confirmation_event_count: (store.load().confirmation_events ?? []).length,
          dc_status: store.load().decision_context?.status ?? null,
        };
        if (budget.final_disposition !== "blocked") {
          return { status: "FAIL", detail: { ...detail, reason: "budget_path_not_blocked" } };
        }
        if (built.ok || detail.confirmation_event_count !== 0 || detail.dc_status === "final") {
          return { status: "FAIL", detail: { ...detail, reason: "blocked_path_gained_handoff" } };
        }
        return { status: "PASS", detail };
      }),
    );

    const estimateBlocked = await collectD1FromBootstrap({
      fixture: input.fixture,
      refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
      inspect: inspectLightInterviewDeliveryReadiness,
      sessionId: "sess_r3d2_accept_estimate_block",
      answerMode: "estimate_first",
      maxTurns: 16,
    });
    record(
      await runD2Branch("d2_estimate_blocked_no_button", async () => {
        const store = createD2OfflineStore(estimateBlocked.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: estimateBlocked.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => estimateBlocked.now,
        });
        const built = await handoff.buildSummary(store.load());
        const detail = {
          disposition: estimateBlocked.final_disposition,
          blocked_reason: estimateBlocked.blocked_reason,
          build_ok: built.ok,
          build_reason: built.ok ? null : built.reason,
          confirmation_event_count: (store.load().confirmation_events ?? []).length,
          dc_status: store.load().decision_context?.status ?? null,
        };
        if (estimateBlocked.final_disposition === "ready_for_review") {
          return { status: "FAIL", detail: { ...detail, reason: "estimate_path_false_ready" } };
        }
        if (built.ok || detail.confirmation_event_count !== 0 || detail.dc_status === "final") {
          return { status: "FAIL", detail: { ...detail, reason: "estimate_block_gained_handoff" } };
        }
        return { status: "PASS", detail };
      }),
    );

    const estimate = await collectD1FromBootstrap({
      fixture: input.fixture,
      refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
      inspect: inspectLightInterviewDeliveryReadiness,
      sessionId: "sess_r3d2_accept_estimate",
      volunteeredOpening: true,
      answerMode: "estimate_stakes",
    });
    record(
      await runD2Branch("d2_estimate_not_promoted", async () => {
        const estimates = (estimate.session.decision_context?.reality_facts ?? []).filter(
          (row) => row.verification_level === "user_estimate",
        );
        const store = createD2OfflineStore(estimate.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: estimate.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => estimate.now,
        });
        const built = await handoff.buildSummary(store.load());
        let confirmed: Awaited<ReturnType<typeof handoff.confirmLatestSummary>> | null = null;
        if (built.ok) {
          confirmed = await handoff.confirmLatestSummary({
            event: {
              type: "confirm_and_generate_report",
              session_id: estimate.session.session_id,
              review_id: built.review.review_id,
              review_revision: built.review.review_revision,
              confirmation_action_id: handoff.nextClickActionId(),
              occurred_at: estimate.now,
            },
          });
        }
        const after = store.load();
        const promotedEstimates = (after.decision_context?.reality_facts ?? []).filter(
          (row) =>
            row.verification_level === "user_estimate" &&
            (row.status === "confirmed" || row.user_confirmed === true),
        );
        const detail = {
          disposition: estimate.final_disposition,
          estimate_fact_ids: estimates.map((row) => row.fact_id),
          build_ok: built.ok,
          confirm_ok: confirmed?.ok ?? false,
          promoted_estimates: promotedEstimates.map((row) => row.fact_id),
        };
        if (promotedEstimates.length > 0) {
          return { status: "FAIL", detail: { ...detail, reason: "estimate_was_promoted" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_natural_language_confirm_zero_auth", async () => {
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        const texts = ["确认", "Confirm and generate the report", "confirm_and_generate_report"];
        const attempts = [];
        for (const text of texts) {
          const rejected = handoff.rejectNaturalLanguageConfirm(store.load(), text);
          const clicked = await handoff.confirmLatestSummary({ event: text });
          attempts.push({
            text,
            rejected_ok: rejected.ok,
            click_ok: clicked.ok,
            events: (store.load().confirmation_events ?? []).length,
          });
        }
        const detail = { build_ok: built.ok, attempts };
        if (!built.ok || attempts.some((row) => row.click_ok || row.events !== 0)) {
          return { status: "FAIL", detail: { ...detail, reason: "natural_language_authorized" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_opening_correction_then_reclick", async () => {
        const openingOutcome = (marcus.session.decision_context?.reality_facts ?? []).find(
          (row) =>
            row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
        );
        if (!openingOutcome) {
          return { status: "FAIL", detail: { reason: "opening_desired_outcome_missing" } };
        }
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const began = await handoff.beginUpdate(store.load());
        const statement = "Correction: I now want a path that keeps a stable income first.";
        const quote = "keeps a stable income first";
        const inbound = input.fixture.appendUserAuthoredMessage(store.load(), {
          statement,
          sourceTurnId: "sess_r3d2_accept_corr_outcome",
          timestamp: marcus.now,
        });
        const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
        const updated = began.ok
          ? await handoff.completeUpdate({
              session: inbound,
              statement,
              source_turn_id: "sess_r3d2_accept_corr_outcome",
              locale: "en",
              operation_id: began.operation_id,
              interpret: ({ request }) =>
                input.fixture.syntheticLightSpecialOutput({
                  request,
                  statement,
                  locale: "en",
                  classification: "correction",
                  protectionKind: "valid_correction",
                  changes: [
                    {
                      kind: "reality_fact",
                      source_quote: quote,
                      source_start: offsets.source_start,
                      source_end: offsets.source_end,
                      role_code_hint: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                      certainty: "explicit",
                      text: quote,
                    },
                  ],
                  correction: {
                    target_fact_id: openingOutcome.fact_id,
                    role_code: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                  },
                }),
            })
          : null;
        const written = (store.load().decision_context?.reality_facts ?? []).find((row) =>
          (row.corrects_fact_ids ?? []).includes(openingOutcome.fact_id),
        );
        const rebuilt = await handoff.buildSummary(store.load());
        const diagnostics = await d2ReadinessDiagnostics({
          session: store.load(),
          now: marcus.now,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
          sessionReadyForFinalConfirm: (
            await import("../lib/poju/decision-intake/confirm-and-freeze")
          ).sessionReadyForFinalConfirm,
        });
        const detail = {
          begin_ok: began.ok,
          begin_reason: began.ok ? null : began.reason,
          complete_ok: updated?.ok ?? false,
          complete_reason: updated && !updated.ok ? updated.reason : updated?.reason ?? null,
          complete_status: updated?.ok ? updated.status : null,
          written: Boolean(written),
          written_statement: written?.statement ?? null,
          written_source_turn_id: written?.source_turn_id ?? null,
          rebuild_ok: rebuilt.ok,
          rebuild_reason: rebuilt.ok ? null : rebuilt.reason,
          diagnostics,
        };
        if (!began.ok || !updated?.ok || !written || !rebuilt.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "opening_correction_or_rebuild_failed" } };
        }
        const confirmed = await handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: marcus.session.session_id,
            review_id: rebuilt.review.review_id,
            review_revision: rebuilt.review.review_revision,
            confirmation_action_id: handoff.nextClickActionId(),
            occurred_at: marcus.now,
          },
        });
        if (!confirmed.ok) {
          return {
            status: confirmed.reason === "sufficiency_cannot_stop" ? "BLOCKED" : "FAIL",
            detail: { ...detail, confirmed },
          };
        }
        return { status: "PASS", detail: { ...detail, freeze_status: confirmed.session.decision_context?.status } };
      }),
    );

    const stakesReady = await collectD2OrdinaryVolunteeredStakesReady({
      fixture: input.fixture,
      refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
      inspect: inspectLightInterviewDeliveryReadiness,
      sessionId: "sess_r3d2_accept_stakes",
    });
    record(
      await runD2Branch("d2_ordinary_stakes_correction_then_reclick", async () => {
        if ("error" in stakesReady) return { status: "FAIL", detail: stakesReady };
        const store = createD2OfflineStore(stakesReady.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: stakesReady.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => stakesReady.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const began = await handoff.beginUpdate(store.load());
        const statement = "Correction: a wrong choice could cost my household stability.";
        const quote = "cost my household stability";
        const inbound = input.fixture.appendUserAuthoredMessage(store.load(), {
          statement,
          sourceTurnId: "sess_r3d2_accept_corr_stakes",
          timestamp: stakesReady.now,
        });
        const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
        const updated = began.ok
          ? await handoff.completeUpdate({
              session: inbound,
              statement,
              source_turn_id: "sess_r3d2_accept_corr_stakes",
              locale: "en",
              operation_id: began.operation_id,
              interpret: ({ request }) =>
                input.fixture.syntheticLightSpecialOutput({
                  request,
                  statement,
                  locale: "en",
                  classification: "correction",
                  protectionKind: "valid_correction",
                  changes: [
                    {
                      kind: "reality_fact",
                      source_quote: quote,
                      source_start: offsets.source_start,
                      source_end: offsets.source_end,
                      role_code_hint: "v1/dir/DIR-DEF-STAKES/role/stakes",
                      certainty: "explicit",
                      text: quote,
                    },
                  ],
                  correction: {
                    target_fact_id: stakesReady.stakes_fact_id,
                    role_code: "v1/dir/DIR-DEF-STAKES/role/stakes",
                  },
                }),
            })
          : null;
        const written = (store.load().decision_context?.reality_facts ?? []).find((row) =>
          (row.corrects_fact_ids ?? []).includes(stakesReady.stakes_fact_id),
        );
        const rebuilt = await handoff.buildSummary(store.load());
        const diagnostics = await d2ReadinessDiagnostics({
          session: store.load(),
          now: stakesReady.now,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
          sessionReadyForFinalConfirm: (
            await import("../lib/poju/decision-intake/confirm-and-freeze")
          ).sessionReadyForFinalConfirm,
        });
        if (!began.ok || !updated?.ok || !written || !rebuilt.ok) {
          return {
            status: "FAIL",
            detail: {
              begin_ok: began.ok,
              begin_reason: began.ok ? null : began.reason,
              complete_ok: updated?.ok ?? false,
              complete_reason: updated && !updated.ok ? updated.reason : updated?.reason ?? null,
              complete_status: updated?.ok ? updated.status : null,
              written: Boolean(written),
              written_statement: written?.statement ?? null,
              written_source_turn_id: written?.source_turn_id ?? null,
              rebuild_ok: rebuilt.ok,
              rebuild_reason: rebuilt.ok ? null : rebuilt.reason,
              diagnostics,
            },
          };
        }
        const confirmed = await handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: stakesReady.session.session_id,
            review_id: rebuilt.review.review_id,
            review_revision: rebuilt.review.review_revision,
            confirmation_action_id: handoff.nextClickActionId(),
            occurred_at: stakesReady.now,
          },
        });
        if (!confirmed.ok) {
          return {
            status: confirmed.reason === "sufficiency_cannot_stop" ? "BLOCKED" : "FAIL",
            detail: confirmed,
          };
        }
        const supersededEvents = (confirmed.confirmation_events ?? []).filter(
          (row) => row.target_type === "fact" && row.fact_id === stakesReady.stakes_fact_id,
        );
        if (supersededEvents.length > 0) {
          return { status: "FAIL", detail: { reason: "superseded_stakes_confirmed" } };
        }
        return { status: "PASS", detail: { written_fact_id: written.fact_id } };
      }),
    );

    record(
      await runD2Branch("d2_tamper_and_stale_click_rejected", async () => {
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const issuedTamper = handoff.nextClickActionId();
        const tampered = store.load();
        const fact = tampered.decision_context?.reality_facts[0];
        if (fact) fact.statement = `${fact.statement} tampered`;
        store.state.current = tampered;
        const statementClick = await handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: marcus.session.session_id,
            review_id: built.review.review_id,
            review_revision: built.review.review_revision,
            confirmation_action_id: issuedTamper,
            occurred_at: marcus.now,
          },
        });
        const store2 = createD2OfflineStore(marcus.session);
        const handoff2 = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store2.persist,
          loadSession: store2.load,
          nowIso: () => marcus.now,
        });
        const built2 = await handoff2.buildSummary(store2.load());
        const issuedStale = built2.ok ? handoff2.nextClickActionId() : "";
        const stale = built2.ok
          ? await handoff2.confirmLatestSummary({
              event: {
                type: "confirm_and_generate_report",
                session_id: marcus.session.session_id,
                review_id: built2.review.review_id,
                review_revision: built2.review.review_revision - 1,
                confirmation_action_id: issuedStale,
                occurred_at: marcus.now,
              },
            })
          : built2;
        const issuedCross = built2.ok ? handoff2.nextClickActionId() : "";
        const cross = built2.ok
          ? await handoff2.confirmLatestSummary({
              event: {
                type: "confirm_and_generate_report",
                session_id: "sess_other",
                review_id: built2.review.review_id,
                review_revision: built2.review.review_revision,
                confirmation_action_id: issuedCross,
                occurred_at: marcus.now,
              },
            })
          : built2;
        const detail = {
          statement_click_ok: statementClick.ok,
          statement_reason: statementClick.ok ? null : statementClick.reason,
          stale_ok: "ok" in stale ? stale.ok : false,
          cross_ok: "ok" in cross ? cross.ok : false,
          events: (store.load().confirmation_events ?? []).length,
        };
        if (statementClick.ok || ("ok" in stale && stale.ok) || ("ok" in cross && cross.ok) || detail.events !== 0) {
          return { status: "FAIL", detail: { ...detail, reason: "tamper_or_stale_authorized" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_double_click_and_persist_fail", async () => {
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const event = {
          type: "confirm_and_generate_report" as const,
          session_id: marcus.session.session_id,
          review_id: built.review.review_id,
          review_revision: built.review.review_revision,
          confirmation_action_id: handoff.nextClickActionId(),
          occurred_at: marcus.now,
        };
        const [first, second] = await Promise.all([
          handoff.confirmLatestSummary({ event }),
          handoff.confirmLatestSummary({
            event: { ...event, confirmation_action_id: `${event.confirmation_action_id}_dup` },
          }),
        ]);
        const successCount = [first, second].filter((row) => row.ok).length;
        const failStore = createD2OfflineStore(marcus.session);
        const failHandoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: failStore.persist,
          loadSession: failStore.load,
          nowIso: () => marcus.now,
        });
        const failBuilt = await failHandoff.buildSummary(failStore.load());
        failStore.state.failNext = true;
        const failed = failBuilt.ok
          ? await failHandoff.confirmLatestSummary({
              event: {
                type: "confirm_and_generate_report",
                session_id: marcus.session.session_id,
                review_id: failBuilt.review.review_id,
                review_revision: failBuilt.review.review_revision,
                confirmation_action_id: failHandoff.nextClickActionId(),
                occurred_at: marcus.now,
              },
            })
          : failBuilt;
        const detail = {
          successCount,
          persist_fail_ok: "ok" in failed ? failed.ok : false,
          persist_fail_status: failStore.load().decision_context?.status ?? null,
          persist_fail_events: (failStore.load().confirmation_events ?? []).length,
          commits: store.state.commits,
        };
        if (successCount !== 1) {
          return { status: "FAIL", detail: { ...detail, reason: "double_click_not_single_success" } };
        }
        if (("ok" in failed && failed.ok) || detail.persist_fail_status === "final" || detail.persist_fail_events !== 0) {
          return { status: "FAIL", detail: { ...detail, reason: "persist_fail_partial_commit" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_supplement_then_reclick", async () => {
        const reviewMod = await import("../lib/poju/decision-intake/light-interview-final-review");
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const refs = reviewMod.buildFinalReviewEditReferences({
          session: built.session,
          review: built.review,
        });
        const openNeedRefs = refs.filter((row) => row.kind === "open_need");
        const pastAttemptRole = "v1/dir/DIR-PAST-ATTEMPTS/role/past_attempt";
        const pastAttemptAliasRefs = openNeedRefs.filter(
          (row) =>
            row.dir_id === "DIR-PAST-ATTEMPTS" &&
            row.fact_role === "past_attempt" &&
            row.role_code === pastAttemptRole,
        );
        const pastAttemptAliasIds = [
          ...new Set(pastAttemptAliasRefs.map((row) => row.need_id ?? "")),
        ].sort();
        const expectedAliasIds = [
          "need:dc:04b-user-experience",
          "need:dc:06c-execution-experience",
          "need:dc:DIR-PAST-ATTEMPTS",
        ];
        const pastAttemptRefs = pastAttemptAliasRefs.filter(
          (row) => row.need_id === "need:dc:DIR-PAST-ATTEMPTS",
        );
        const diagnosticBase = {
          c_open_need_refs: openNeedRefs.map((row) => ({
            need_id: row.need_id ?? null,
            dir_id: row.dir_id,
            fact_role: row.fact_role,
            role_code: row.role_code,
          })),
          c_historical_role_codes: refs
            .filter((row) => row.kind === "historical_role")
            .map((row) => row.role_code),
          past_attempt_alias_ids: pastAttemptAliasIds,
        };
        if (
          pastAttemptRefs.length !== 1 ||
          JSON.stringify(pastAttemptAliasIds) !== JSON.stringify(expectedAliasIds)
        ) {
          return {
            status: "FAIL",
            detail: {
              ...diagnosticBase,
              reason: "past_attempts_alias_set_not_canonical_equivalent",
              past_attempt_ref_count: pastAttemptRefs.length,
            },
          };
        }
        const openNeed = pastAttemptRefs[0]!;
        const issuedBeforeBegin = handoff.nextClickActionId();
        const began = await handoff.beginUpdate(store.load());
        const stale = await handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: marcus.session.session_id,
            review_id: built.review.review_id,
            review_revision: built.review.review_revision,
            confirmation_action_id: issuedBeforeBegin,
            occurred_at: marcus.now,
          },
        });
        const statement =
          "I reviewed the written Austin offer and asked my manager for a written promotion timeline.";
        const quote = "reviewed the written Austin offer";
        const sourceTurnId = "sess_r3d2_accept_supplement";
        const inbound = input.fixture.appendUserAuthoredMessage(store.load(), {
          statement,
          sourceTurnId,
          timestamp: marcus.now,
        });
        const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
        const updated = began.ok
          ? await handoff.completeUpdate({
              session: inbound,
              statement,
              source_turn_id: sourceTurnId,
              locale: "en",
              operation_id: began.operation_id,
              interpret: ({ request }) =>
                input.fixture.syntheticLightSpecialOutput({
                  request,
                  statement,
                  locale: "en",
                  classification: "supplement",
                  askMode: "no_ask",
                  changes: [
                    {
                      kind: "reality_fact",
                      source_quote: quote,
                      source_start: offsets.source_start,
                      source_end: offsets.source_end,
                      role_code_hint: openNeed.role_code,
                      certainty: "explicit",
                      text: quote,
                    },
                  ],
                }),
            })
          : null;
        const afterComplete = store.load();
        const written = (afterComplete.decision_context?.reality_facts ?? []).find(
          (row) => row.source_turn_id === sourceTurnId,
        );
        const asr = (afterComplete.intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === sourceTurnId,
        );
        const userMessage = (afterComplete.messages ?? []).find(
          (row) => row.role === "user" && row.client_id === sourceTurnId,
        );
        const rebuilt = await handoff.buildSummary(store.load());
        const staleAfterRebuild = rebuilt.ok
          ? await handoff.confirmLatestSummary({
              event: {
                type: "confirm_and_generate_report",
                session_id: marcus.session.session_id,
                review_id: built.review.review_id,
                review_revision: built.review.review_revision,
                confirmation_action_id: issuedBeforeBegin,
                occurred_at: marcus.now,
              },
            })
          : null;
        const d1After = await inspectLightInterviewDeliveryReadiness({
          session: rebuilt.ok ? rebuilt.session : store.load(),
          now: marcus.now,
          persist_ok: true,
        });
        const locator = asr?.interpretation?.writes?.[0]?.locators?.[0];
        const detail = {
          ...diagnosticBase,
          selected_need_id: openNeed.need_id ?? null,
          selected_role_code: openNeed.role_code,
          begin_ok: began.ok,
          begin_reason: began.ok ? null : began.reason,
          stale_ok: stale.ok,
          complete_ok: updated?.ok ?? false,
          complete_status: updated?.ok ? updated.status : null,
          complete_reason: updated && !updated.ok ? updated.reason : updated?.reason ?? null,
          c_auth_source: asr?.final_review_update?.authorization_source ?? null,
          written: Boolean(written),
          written_source: written?.source_turn_id ?? null,
          written_statement: written?.statement ?? null,
          written_roles: written?.fact_roles ?? [],
          written_dirs: written?.related_dir_ids ?? [],
          asr_turn_kind: asr?.turn_kind ?? null,
          asr_operation: asr?.final_review_update?.operation ?? null,
          asr_need_id: asr?.final_review_update?.target_need_id ?? null,
          asr_role_codes: asr?.authorized_role_codes ?? [],
          user_message_id: userMessage?.client_id ?? null,
          locator_quote: locator?.source_quote ?? null,
          locator_start: locator?.located_start ?? null,
          locator_end: locator?.located_end ?? null,
          rebuild_ok: rebuilt.ok,
          rebuild_reason: rebuilt.ok ? null : rebuilt.reason,
          stale_after_rebuild_ok: staleAfterRebuild?.ok ?? null,
          d1_disposition: d1After.disposition,
          d1_missing: d1After.missing,
          d1_confirmable_targets: d1After.confirmable_targets,
        };
        const legalWrite =
          written?.statement === quote &&
          (written.fact_roles ?? []).includes("past_attempt") &&
          (written.related_dir_ids ?? []).includes("DIR-PAST-ATTEMPTS") &&
          written.source_turn_id === sourceTurnId &&
          asr?.turn_kind === "final_review_update" &&
          asr.raw_user_statement === statement &&
          asr.final_review_update?.operation === "supplement" &&
          asr.final_review_update.authorization_source.kind === "open_need" &&
          asr.final_review_update.target_need_id === openNeed.need_id &&
          (asr.authorized_need_ids ?? []).includes(openNeed.need_id ?? "") &&
          (asr.authorized_role_codes ?? []).includes(openNeed.role_code) &&
          userMessage?.content.trim() === statement &&
          locator?.source_quote === quote &&
          locator.located_start === offsets.source_start &&
          locator.located_end === offsets.source_end;
        if (
          !began.ok ||
          stale.ok ||
          !updated?.ok ||
          updated.status !== "review_ready" ||
          !legalWrite ||
          !rebuilt.ok ||
          staleAfterRebuild?.ok ||
          d1After.disposition !== "ready_for_review" ||
          d1After.missing.length !== 0
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "supplement_or_rebuild_failed" } };
        }
        const confirmed = await handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: marcus.session.session_id,
            review_id: rebuilt.review.review_id,
            review_revision: rebuilt.review.review_revision,
            confirmation_action_id: handoff.nextClickActionId(),
            occurred_at: marcus.now,
          },
        });
        if (!confirmed.ok) {
          return {
            status: confirmed.reason === "sufficiency_cannot_stop" ? "BLOCKED" : "FAIL",
            detail: { ...detail, confirmed },
          };
        }
        if (
          confirmed.sufficiency.canStop !== true ||
          confirmed.session.decision_context?.status !== "final"
        ) {
          return {
            status: "FAIL",
            detail: {
              ...detail,
              reason: "supplement_freeze_or_can_stop_failed",
              can_stop: confirmed.sufficiency.canStop,
              freeze_status: confirmed.session.decision_context?.status ?? null,
            },
          };
        }
        return {
          status: "PASS",
          detail: {
            ...detail,
            can_stop: confirmed.sufficiency.canStop,
            freeze_status: confirmed.session.decision_context?.status ?? null,
          },
        };
      }),
    );

    record(
      await runD2Branch("d2_d1_c_mixed_nonequivalent_supplement_rejected", async () => {
        const reviewMod = await import("../lib/poju/decision-intake/light-interview-final-review");
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const refs = reviewMod.buildFinalReviewEditReferences({
          session: built.session,
          review: built.review,
          d1Authenticated: true,
        });
        const historicalOutcome = refs.find(
          (row) =>
            row.kind === "historical_role" &&
            row.role_code === "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
        );
        const pastAttemptOpen = refs.filter(
          (row) =>
            row.kind === "open_need" &&
            row.role_code === "v1/dir/DIR-PAST-ATTEMPTS/role/past_attempt",
        );
        if (!historicalOutcome || pastAttemptOpen.length === 0) {
          return {
            status: "FAIL",
            detail: {
              reason: "mixed_negative_precondition_missing",
              historical_outcome: Boolean(historicalOutcome),
              past_attempt_open_count: pastAttemptOpen.length,
            },
          };
        }
        const began = await handoff.beginUpdate(store.load());
        const statement =
          "I reviewed the written Austin offer and I still want a path that keeps a stable income first.";
        const pastQuote = "reviewed the written Austin offer";
        const outcomeQuote = "keeps a stable income first";
        const sourceTurnId = "sess_r3d2_accept_mixed_supplement";
        const inbound = input.fixture.appendUserAuthoredMessage(store.load(), {
          statement,
          sourceTurnId,
          timestamp: marcus.now,
        });
        const pastOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, pastQuote);
        const outcomeOffsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, outcomeQuote);
        const updated = began.ok
          ? await handoff.completeUpdate({
              session: inbound,
              statement,
              source_turn_id: sourceTurnId,
              locale: "en",
              operation_id: began.operation_id,
              interpret: ({ request }) =>
                input.fixture.syntheticLightSpecialOutput({
                  request,
                  statement,
                  locale: "en",
                  classification: "supplement",
                  askMode: "no_ask",
                  changes: [
                    {
                      kind: "reality_fact",
                      source_quote: pastQuote,
                      source_start: pastOffsets.source_start,
                      source_end: pastOffsets.source_end,
                      role_code_hint: "v1/dir/DIR-PAST-ATTEMPTS/role/past_attempt",
                      certainty: "explicit",
                      text: pastQuote,
                    },
                    {
                      kind: "reality_fact",
                      source_quote: outcomeQuote,
                      source_start: outcomeOffsets.source_start,
                      source_end: outcomeOffsets.source_end,
                      role_code_hint: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                      certainty: "explicit",
                      text: outcomeQuote,
                    },
                  ],
                }),
            })
          : null;
        const written = (store.load().decision_context?.reality_facts ?? []).some(
          (row) => row.source_turn_id === sourceTurnId,
        );
        const asr = (store.load().intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === sourceTurnId,
        );
        const defaultController = reviewMod.createLightInterviewFinalReviewController({
          session_id: marcus.session.session_id,
          persist: input.fixture.createIsolatedMemoryPersist().persist,
          nowIso: () => marcus.now,
        });
        const defaultBuilt = defaultController.buildFinalReview(marcus.session);
        let defaultMixed: {
          built_ok: boolean;
          complete_status: string | null;
          complete_reason: string | null;
          written: boolean;
        } | null = null;
        if (defaultBuilt.ok) {
          const defaultBegin = defaultController.beginFinalReviewUpdate(marcus.session);
          const defaultStatement =
            "I reviewed the written Austin offer and asked my manager for a written promotion timeline.";
          const defaultQuote = "reviewed the written Austin offer";
          const defaultInbound = input.fixture.appendUserAuthoredMessage(marcus.session, {
            statement: defaultStatement,
            sourceTurnId: "sess_r3d2_default_c_alias_mixed",
            timestamp: marcus.now,
          });
          const defaultOffsets = input.fixture.quoteOffsetsAgainstTrimmed(
            defaultStatement,
            defaultQuote,
          );
          const defaultUpdated = defaultBegin.ok
            ? await defaultController.completeFinalReviewUpdate({
                session: defaultInbound,
                statement: defaultStatement,
                source_turn_id: "sess_r3d2_default_c_alias_mixed",
                locale: "en",
                operation_id: defaultBegin.operation_id,
                interpret: ({ request }) =>
                  input.fixture.syntheticLightSpecialOutput({
                    request,
                    statement: defaultStatement,
                    locale: "en",
                    classification: "supplement",
                    askMode: "no_ask",
                    changes: [
                      {
                        kind: "reality_fact",
                        source_quote: defaultQuote,
                        source_start: defaultOffsets.source_start,
                        source_end: defaultOffsets.source_end,
                        role_code_hint: "v1/dir/DIR-PAST-ATTEMPTS/role/past_attempt",
                        certainty: "explicit",
                        text: defaultQuote,
                      },
                    ],
                  }),
              })
            : null;
          defaultMixed = {
            built_ok: true,
            complete_status: defaultUpdated?.ok ? defaultUpdated.status : null,
            complete_reason:
              defaultUpdated && !defaultUpdated.ok
                ? defaultUpdated.reason
                : defaultUpdated?.reason ?? (defaultBegin.ok ? null : defaultBegin.reason),
            written: (defaultUpdated?.ok ? defaultUpdated.session : defaultInbound).decision_context
              ?.reality_facts?.some((row) => row.source_turn_id === "sess_r3d2_default_c_alias_mixed")
              ?? false,
          };
        }
        const detail = {
          begin_ok: began.ok,
          complete_ok: updated?.ok ?? false,
          complete_status: updated?.ok ? updated.status : null,
          complete_reason: updated && !updated.ok ? updated.reason : updated?.reason ?? null,
          written,
          asr_written: Boolean(asr?.interpretation?.writes?.length),
          default_c: defaultMixed,
        };
        if (
          !began.ok ||
          written ||
          updated?.ok === true && updated.status === "review_ready" ||
          detail.complete_reason !== "supplement_mixed_authorization_sources"
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "mixed_nonequivalent_not_rejected" } };
        }
        if (
          defaultMixed &&
          (defaultMixed.written ||
            defaultMixed.complete_status === "review_ready" ||
            defaultMixed.complete_reason !== "supplement_mixed_authorization_sources")
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "default_c_alias_mixed_relaxed" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_correction_negatives_no_write", async () => {
        const openingOutcome = (marcus.session.decision_context?.reality_facts ?? []).find(
          (row) =>
            row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
        );
        if (!openingOutcome) {
          return { status: "FAIL", detail: { reason: "opening_desired_outcome_missing" } };
        }
        const runCorrection = async (inputArgs: {
          session: POJUSessionState;
          targetFactId: string;
          statement: string;
          quote: string;
          sourceTurnId: string;
          roleCode: string;
        }) => {
          const store = createD2OfflineStore(inputArgs.session);
          const handoff = handoffMod.createLightInterviewFreezeHandoff({
            session_id: inputArgs.session.session_id,
            persist: store.persist,
            loadSession: store.load,
            nowIso: () => marcus.now,
          });
          const built = await handoff.buildSummary(store.load());
          if (!built.ok) return { built_ok: false, complete_ok: false, written: false, reason: built.reason };
          const began = await handoff.beginUpdate(store.load());
          const inbound = input.fixture.appendUserAuthoredMessage(store.load(), {
            statement: inputArgs.statement,
            sourceTurnId: inputArgs.sourceTurnId,
            timestamp: marcus.now,
          });
          const quoteInStatement = inputArgs.statement.trim().includes(inputArgs.quote);
          const offsets = quoteInStatement
            ? input.fixture.quoteOffsetsAgainstTrimmed(inputArgs.statement, inputArgs.quote)
            : { source_start: -1, source_end: -1 };
          const updated = began.ok
            ? await handoff.completeUpdate({
                session: inbound,
                statement: inputArgs.statement,
                source_turn_id: inputArgs.sourceTurnId,
                locale: "en",
                operation_id: began.operation_id,
                interpret: ({ request }) =>
                  input.fixture.syntheticLightSpecialOutput({
                    request,
                    statement: inputArgs.statement,
                    locale: "en",
                    classification: "correction",
                    protectionKind: "valid_correction",
                    changes: [
                      {
                        kind: "reality_fact",
                        source_quote: inputArgs.quote,
                        source_start: offsets.source_start,
                        source_end: offsets.source_end,
                        role_code_hint: inputArgs.roleCode,
                        certainty: "explicit",
                        text: inputArgs.quote,
                      },
                    ],
                    correction: {
                      target_fact_id: inputArgs.targetFactId,
                      role_code: inputArgs.roleCode,
                    },
                  }),
              })
            : null;
          const written = (store.load().decision_context?.reality_facts ?? []).some((row) =>
            (row.corrects_fact_ids ?? []).includes(inputArgs.targetFactId),
          );
          const reason =
            updated && !updated.ok
              ? updated.reason
              : began.ok
                ? updated?.ok
                  ? null
                  : "complete_missing_reason"
                : began.reason;
          return {
            built_ok: true,
            complete_ok: updated?.ok ?? false,
            written,
            reason,
            quote_in_statement: quoteInStatement,
            events: (store.load().confirmation_events ?? []).length,
          };
        };

        const already = d2Clone(marcus.session);
        const successorId = `${openingOutcome.fact_id}_already`;
        already.decision_context!.reality_facts.push({
          ...d2Clone(openingOutcome),
          fact_id: successorId,
          statement: "already corrected successor",
          corrects_fact_ids: [openingOutcome.fact_id],
        });
        const alreadyResult = await runCorrection({
          session: already,
          targetFactId: openingOutcome.fact_id,
          statement: "Correction: I now want a path that keeps a stable income first.",
          quote: "keeps a stable income first",
          sourceTurnId: "sess_r3d2_neg_already",
          roleCode: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
        });

        const dual = d2Clone(marcus.session);
        dual.decision_context!.reality_facts.push({
          ...d2Clone(openingOutcome),
          fact_id: `${openingOutcome.fact_id}_dual`,
        });
        const dualResult = await runCorrection({
          session: dual,
          targetFactId: openingOutcome.fact_id,
          statement: "Correction: I now want a path that keeps a stable income first.",
          quote: "keeps a stable income first",
          sourceTurnId: "sess_r3d2_neg_dual",
          roleCode: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
        });

        const damaged = d2Clone(marcus.session);
        const openingAsr = (damaged.intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === openingOutcome.source_turn_id,
        );
        if (openingAsr?.volunteered_bindings?.[0]) {
          openingAsr.volunteered_bindings[0] = {
            ...openingAsr.volunteered_bindings[0],
            source_quote: "damaged volunteered quote",
          };
        }
        const damagedResult = await runCorrection({
          session: damaged,
          targetFactId: openingOutcome.fact_id,
          statement: "Correction: I now want a path that keeps a stable income first.",
          quote: "keeps a stable income first",
          sourceTurnId: "sess_r3d2_neg_damaged",
          roleCode: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
        });

        const wrongSource = await runCorrection({
          session: marcus.session,
          targetFactId: openingOutcome.fact_id,
          statement: "Correction: I now want a path that keeps a stable income first.",
          quote: "not present in the correction statement",
          sourceTurnId: "sess_r3d2_neg_wrong_source",
          roleCode: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
        });

        const detail = { alreadyResult, dualResult, damagedResult, wrongSource };
        const cases = [
          { name: "already", result: alreadyResult },
          { name: "dual", result: dualResult },
          { name: "damaged", result: damagedResult },
          { name: "wrong_source", result: wrongSource },
        ];
        for (const row of cases) {
          if (row.result.complete_ok || row.result.written) {
            return { status: "FAIL", detail: { ...detail, reason: "illegal_correction_wrote", case: row.name } };
          }
          if (typeof row.result.reason !== "string" || row.result.reason.length === 0) {
            return {
              status: "FAIL",
              detail: { ...detail, reason: "illegal_correction_missing_reject_reason", case: row.name },
            };
          }
          if (row.result.reason === "quote_not_in_trimmed_statement") {
            return {
              status: "FAIL",
              detail: { ...detail, reason: "constructor_error_counted_as_reject", case: row.name },
            };
          }
        }
        return { status: "PASS", detail };
      }),
    );

    const declined = await collectD1FromBootstrap({
      fixture: input.fixture,
      refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
      inspect: inspectLightInterviewDeliveryReadiness,
      sessionId: "sess_r3d2_accept_declined",
      volunteeredOpening: true,
      answerMode: "decline_stakes",
    });
    record(
      await runD2Branch("d2_unknown_declined_estimate_not_promoted", async () => {
        const interesting = (declined.session.decision_context?.reality_facts ?? []).filter(
          (row) =>
            row.status === "unknown" ||
            row.status === "declined" ||
            row.verification_level === "user_estimate",
        );
        const store = createD2OfflineStore(declined.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: declined.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => declined.now,
        });
        const built = await handoff.buildSummary(store.load());
        let confirmed: Awaited<ReturnType<typeof handoff.confirmLatestSummary>> | null = null;
        if (built.ok) {
          confirmed = await handoff.confirmLatestSummary({
            event: {
              type: "confirm_and_generate_report",
              session_id: declined.session.session_id,
              review_id: built.review.review_id,
              review_revision: built.review.review_revision,
              confirmation_action_id: handoff.nextClickActionId(),
              occurred_at: declined.now,
            },
          });
        }
        const after = store.load();
        const wronglyPromoted = (after.decision_context?.reality_facts ?? []).filter(
          (row) =>
            (row.status === "unknown" ||
              row.status === "declined" ||
              row.verification_level === "user_estimate") &&
            (row.user_confirmed === true || row.status === "confirmed"),
        );
        const detail = {
          disposition: declined.final_disposition,
          interesting_ids: interesting.map((row) => row.fact_id),
          build_ok: built.ok,
          confirm_ok: confirmed?.ok ?? false,
          wrongly_promoted: wronglyPromoted.map((row) => row.fact_id),
        };
        if (wronglyPromoted.length > 0) {
          return { status: "FAIL", detail: { ...detail, reason: "boundary_fact_promoted" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_tamper_binding_and_locator_rejected", async () => {
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const issuedBinding = handoff.nextClickActionId();
        const tampered = store.load();
        const asr = (tampered.intake_answer_sources ?? [])[0];
        if (asr?.volunteered_bindings?.[0]) {
          asr.volunteered_bindings[0] = {
            ...asr.volunteered_bindings[0],
            source_start: (asr.volunteered_bindings[0].source_start ?? 0) + 1,
          };
        } else if (asr) {
          asr.raw_user_statement = `${asr.raw_user_statement} `;
        }
        store.state.current = tampered;
        const clicked = await handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: marcus.session.session_id,
            review_id: built.review.review_id,
            review_revision: built.review.review_revision,
            confirmation_action_id: issuedBinding,
            occurred_at: marcus.now,
          },
        });
        const detail = {
          click_ok: clicked.ok,
          reason: clicked.ok ? null : clicked.reason,
          events: (store.load().confirmation_events ?? []).length,
        };
        if (clicked.ok || detail.events !== 0) {
          return { status: "FAIL", detail: { ...detail, reason: "binding_tamper_authorized" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_call_isolation_zero_primary", async () => {
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        let networkBlocked = false;
        try {
          await fetch("https://example.invalid/d2-isolation");
        } catch (err) {
          networkBlocked = err instanceof Error && err.message === OFFLINE_BLOCK;
        }
        const confirmed = await handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: marcus.session.session_id,
            review_id: built.review.review_id,
            review_revision: built.review.review_revision,
            confirmation_action_id: handoff.nextClickActionId(),
            occurred_at: marcus.now,
          },
        });
        const detail = {
          network_blocked: networkBlocked,
          confirm_ok: confirmed.ok,
          confirm_reason: confirmed.ok ? null : confirmed.reason,
        };
        if (!networkBlocked) {
          return { status: "FAIL", detail: { ...detail, reason: "network_not_blocked" } };
        }
        if (!confirmed.ok) {
          return {
            status: confirmed.reason === "sufficiency_cannot_stop" ? "BLOCKED" : "FAIL",
            detail,
          };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_b1_past_attempt_displayed_confirmed", async () => {
        const supplemented = await d2RunLegalPastAttemptSupplement({
          fixture: input.fixture,
          handoffMod,
          session: marcus.session,
          now: marcus.now,
          sourceTurnId: "sess_r3d2_b1_past_attempt",
        });
        if (!supplemented.ok) return { status: "FAIL", detail: supplemented.detail };
        const displayedIds = d2DisplayedKeyDetailIds(supplemented.rebuilt.review);
        const displayedDetail = supplemented.rebuilt.review.key_details.find((row) =>
          row.evidence_ids.includes(supplemented.written.fact_id),
        );
        const confirmed = await supplemented.handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: marcus.session.session_id,
            review_id: supplemented.rebuilt.review.review_id,
            review_revision: supplemented.rebuilt.review.review_revision,
            confirmation_action_id: supplemented.handoff.nextClickActionId(),
            occurred_at: marcus.now,
          },
        });
        const after = supplemented.store.load();
        const events = (after.confirmation_events ?? []).filter(
          (row) => row.target_type === "fact" && row.fact_id === supplemented.written.fact_id,
        );
        const fact = (after.decision_context?.reality_facts ?? []).find(
          (row) => row.fact_id === supplemented.written.fact_id,
        );
        const userMessage = (after.messages ?? []).find(
          (row) => row.role === "user" && row.client_id === supplemented.written.source_turn_id,
        );
        const locator = supplemented.asr.interpretation?.writes?.[0]?.locators?.[0];
        const detail = {
          written_fact_id: supplemented.written.fact_id,
          written_statement: supplemented.written.statement,
          written_roles: supplemented.written.fact_roles ?? [],
          written_dirs: supplemented.written.related_dir_ids ?? [],
          written_source: supplemented.written.source_turn_id ?? null,
          displayed: Boolean(displayedDetail),
          display_text: displayedDetail?.display_text ?? null,
          display_classifications: displayedDetail?.classifications ?? [],
          displayed_ids: displayedIds,
          asr_turn_kind: supplemented.asr.turn_kind ?? null,
          asr_operation: supplemented.asr.final_review_update?.operation ?? null,
          asr_need_id: supplemented.asr.final_review_update?.target_need_id ?? null,
          asr_auth: supplemented.asr.final_review_update?.authorization_source ?? null,
          user_message_role: userMessage?.role ?? null,
          user_message: userMessage?.content ?? null,
          locator_quote: locator?.source_quote ?? null,
          locator_start: locator?.located_start ?? null,
          locator_end: locator?.located_end ?? null,
          confirm_ok: confirmed.ok,
          confirm_reason: confirmed.ok ? null : confirmed.reason,
          event_count: events.length,
          event: events[0] ?? null,
          fact_status: fact?.status ?? null,
          fact_verification: fact?.verification_level ?? null,
          fact_user_confirmed: fact?.user_confirmed ?? null,
          freeze_status: after.decision_context?.status ?? null,
        };
        if (!displayedDetail) {
          return { status: "FAIL", detail: { ...detail, reason: "past_attempt_not_displayed" } };
        }
        if (
          supplemented.asr.turn_kind !== "final_review_update" ||
          supplemented.asr.final_review_update?.operation !== "supplement" ||
          supplemented.asr.final_review_update.authorization_source.kind !== "open_need" ||
          supplemented.asr.final_review_update.target_need_id !== "need:dc:DIR-PAST-ATTEMPTS" ||
          userMessage?.role !== "user" ||
          locator?.source_quote !== supplemented.quote ||
          locator.located_start !== supplemented.offsets.source_start ||
          locator.located_end !== supplemented.offsets.source_end
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "past_attempt_source_unverified" } };
        }
        if (!confirmed.ok || after.decision_context?.status !== "final") {
          return { status: "FAIL", detail: { ...detail, reason: "past_attempt_freeze_failed" } };
        }
        if (events.length !== 1) {
          return { status: "FAIL", detail: { ...detail, reason: "past_attempt_event_not_exactly_one" } };
        }
        if (
          fact?.status !== "confirmed" ||
          fact.verification_level !== "user_asserted" ||
          fact.user_confirmed !== true
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "past_attempt_not_legally_promoted" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_b1_supplement_locator_bounded_asr_full", async () => {
        const supplemented = await d2RunLegalPastAttemptSupplement({
          fixture: input.fixture,
          handoffMod,
          session: marcus.session,
          now: marcus.now,
          sourceTurnId: "sess_r3d2_b1_locator",
        });
        if (!supplemented.ok) return { status: "FAIL", detail: supplemented.detail };
        const locator = supplemented.asr.interpretation?.writes?.[0]?.locators?.[0];
        const detail = {
          written_statement: supplemented.written.statement,
          quote: supplemented.quote,
          asr_raw: supplemented.asr.raw_user_statement,
          full_statement: supplemented.statement,
          locator_quote: locator?.source_quote ?? null,
          locator_start: locator?.located_start ?? null,
          locator_end: locator?.located_end ?? null,
          expected_start: supplemented.offsets.source_start,
          expected_end: supplemented.offsets.source_end,
        };
        if (supplemented.written.statement !== supplemented.quote) {
          return { status: "FAIL", detail: { ...detail, reason: "confirmable_statement_not_locator_bounded" } };
        }
        if (supplemented.asr.raw_user_statement !== supplemented.statement) {
          return { status: "FAIL", detail: { ...detail, reason: "asr_did_not_keep_full_utterance" } };
        }
        if (
          locator?.source_quote !== supplemented.quote ||
          locator.located_start !== 2 ||
          locator.located_end !== 35
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "locator_not_2_35" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_b1_same_text_identity_and_expected_targets", async () => {
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const displayedIds = d2DisplayedKeyDetailIds(built.review);
        const grouped = built.review.key_details.filter((row) => row.evidence_ids.length > 1);
        const expectedFacts = (built.session.decision_context?.reality_facts ?? [])
          .filter(
            (row) =>
              displayedIds.includes(row.fact_id) &&
              !d2IsOpeningContainer(row) &&
              Boolean(row.source_turn_id) &&
              row.status === "unverified" &&
              row.verification_level === "user_asserted" &&
              !(built.session.decision_context?.reality_facts ?? []).some((other) =>
                (other.corrects_fact_ids ?? []).includes(row.fact_id),
              ),
          )
          .map((row) => row.fact_id);
        const expectedConstraints = (built.session.decision_context?.constraints ?? [])
          .filter(
            (row) =>
              displayedIds.includes(row.constraint_id) &&
              Boolean(row.source_turn_id) &&
              row.status === "unverified" &&
              row.verification_level === "user_asserted",
          )
          .map((row) => row.constraint_id);
        const confirmed = await handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: marcus.session.session_id,
            review_id: built.review.review_id,
            review_revision: built.review.review_revision,
            confirmation_action_id: handoff.nextClickActionId(),
            occurred_at: marcus.now,
          },
        });
        const after = store.load();
        const eventIds = d2EventTargetIds(after.confirmation_events ?? []);
        const promotedFacts = (after.decision_context?.reality_facts ?? [])
          .filter(
            (row) =>
              expectedFacts.includes(row.fact_id) &&
              row.status === "confirmed" &&
              row.verification_level === "user_asserted" &&
              row.user_confirmed === true,
          )
          .map((row) => row.fact_id);
        const promotedConstraints = (after.decision_context?.constraints ?? [])
          .filter(
            (row) =>
              expectedConstraints.includes(row.constraint_id) &&
              row.status === "confirmed" &&
              row.verification_level === "user_asserted" &&
              row.user_confirmed === true,
          )
          .map((row) => row.constraint_id);
        const droppedIdentity = grouped.flatMap((row) =>
          row.evidence_ids.filter(
            (id) =>
              (expectedFacts.includes(id) || expectedConstraints.includes(id)) &&
              !eventIds.facts.includes(id) &&
              !eventIds.constraints.includes(id),
          ),
        );
        const detail = {
          confirm_ok: confirmed.ok,
          grouped_same_text: grouped,
          expected_facts: expectedFacts,
          expected_constraints: expectedConstraints,
          event_facts: eventIds.facts,
          event_constraints: eventIds.constraints,
          promoted_facts: promotedFacts,
          promoted_constraints: promotedConstraints,
          dropped_identity: droppedIdentity,
        };
        if (!confirmed.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "identity_freeze_failed" } };
        }
        if (droppedIdentity.length > 0) {
          return { status: "FAIL", detail: { ...detail, reason: "same_text_identity_dropped" } };
        }
        if (
          !d2SameIdSet(expectedFacts, eventIds.facts) ||
          !d2SameIdSet(expectedConstraints, eventIds.constraints) ||
          !d2SameIdSet(expectedFacts, promotedFacts) ||
          !d2SameIdSet(expectedConstraints, promotedConstraints)
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "expected_event_promoted_mismatch" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_b1_estimate_unknown_unpromoted_in_freezeable", async () => {
        const supplemented = await d2RunLegalPastAttemptSupplement({
          fixture: input.fixture,
          handoffMod,
          session: marcus.session,
          now: marcus.now,
          sourceTurnId: "sess_r3d2_b1_estimate_mix",
          certainty: "estimated",
        });
        if (!supplemented.ok) return { status: "FAIL", detail: supplemented.detail };
        const inspect = await inspectLightInterviewDeliveryReadiness({
          session: supplemented.store.load(),
          now: marcus.now,
          persist_ok: true,
        });
        const confirmed = await supplemented.handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: marcus.session.session_id,
            review_id: supplemented.rebuilt.review.review_id,
            review_revision: supplemented.rebuilt.review.review_revision,
            confirmation_action_id: supplemented.handoff.nextClickActionId(),
            occurred_at: marcus.now,
          },
        });
        const after = supplemented.store.load();
        const boundary = (after.decision_context?.reality_facts ?? []).filter(
          (row) =>
            row.status === "unknown" ||
            row.status === "declined" ||
            row.verification_level === "user_estimate",
        );
        const wronglyPromoted = boundary.filter(
          (row) => row.status === "confirmed" || row.user_confirmed === true,
        );
        const openingPromoted = (after.decision_context?.reality_facts ?? []).filter(
          (row) => d2IsOpeningContainer(row) && (row.status === "confirmed" || row.user_confirmed === true),
        );
        const otherConfirmed = (after.decision_context?.reality_facts ?? []).filter(
          (row) =>
            row.verification_level === "user_asserted" &&
            row.status === "confirmed" &&
            row.user_confirmed === true &&
            !d2IsOpeningContainer(row),
        );
        const estimateFact = (after.decision_context?.reality_facts ?? []).find(
          (row) => row.fact_id === supplemented.written.fact_id,
        );
        const detail = {
          disposition: inspect.disposition,
          missing: inspect.missing,
          freezeable_confirm_ok: confirmed.ok,
          freezeable_status: after.decision_context?.status ?? null,
          freezeable_boundary_ids: boundary.map((row) => row.fact_id),
          freezeable_wrongly_promoted: wronglyPromoted.map((row) => row.fact_id),
          opening_promoted: openingPromoted.map((row) => row.fact_id),
          estimate_fact_id: supplemented.written.fact_id,
          estimate_verification: estimateFact?.verification_level ?? null,
          estimate_status: estimateFact?.status ?? null,
          estimate_user_confirmed: estimateFact?.user_confirmed ?? null,
          other_confirmed_count: otherConfirmed.length,
          confirm_reason: confirmed.ok ? null : confirmed.reason,
        };
        if (inspect.disposition !== "ready_for_review" || inspect.missing.length !== 0) {
          return { status: "FAIL", detail: { ...detail, reason: "estimate_mix_not_freezeable" } };
        }
        if (boundary.length === 0) {
          return { status: "FAIL", detail: { ...detail, reason: "no_legal_estimate_or_unknown_mixed" } };
        }
        if (!confirmed.ok || after.decision_context?.status !== "final") {
          return { status: "FAIL", detail: { ...detail, reason: "freezeable_session_did_not_freeze" } };
        }
        if (wronglyPromoted.length > 0 || openingPromoted.length > 0) {
          return { status: "FAIL", detail: { ...detail, reason: "boundary_or_opening_promoted" } };
        }
        if (
          estimateFact?.verification_level !== "user_estimate" ||
          estimateFact.status === "confirmed" ||
          estimateFact.user_confirmed === true
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "estimate_promoted_on_freezeable_mix" } };
        }
        if (otherConfirmed.length === 0) {
          return { status: "FAIL", detail: { ...detail, reason: "estimate_mix_confirmed_nothing_else" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_b1_display_tamper_rejected", async () => {
        const runTamper = async (
          mutate: (session: POJUSessionState) => void,
        ): Promise<{
          built_ok: boolean;
          confirm_ok: boolean;
          reason: string | null;
          events: number;
          status: string | null;
        }> => {
          const store = createD2OfflineStore(marcus.session);
          const handoff = handoffMod.createLightInterviewFreezeHandoff({
            session_id: marcus.session.session_id,
            persist: store.persist,
            loadSession: store.load,
            nowIso: () => marcus.now,
          });
          const built = await handoff.buildSummary(store.load());
          if (!built.ok) {
            return {
              built_ok: false,
              confirm_ok: false,
              reason: built.reason,
              events: 0,
              status: store.load().decision_context?.status ?? null,
            };
          }
          const tampered = store.load();
          mutate(tampered);
          store.state.current = tampered;
          const clicked = await handoff.confirmLatestSummary({
            event: {
              type: "confirm_and_generate_report",
              session_id: marcus.session.session_id,
              review_id: built.review.review_id,
              review_revision: built.review.review_revision,
              confirmation_action_id: handoff.nextClickActionId(),
              occurred_at: marcus.now,
            },
          });
          return {
            built_ok: true,
            confirm_ok: clicked.ok,
            reason: clicked.ok ? null : clicked.reason,
            events: (store.load().confirmation_events ?? []).length,
            status: store.load().decision_context?.status ?? null,
          };
        };
        const dropped = await runTamper((session) => {
          const facts = session.decision_context?.reality_facts ?? [];
          const target = facts.find(
            (row) =>
              row.status === "unverified" &&
              row.verification_level === "user_asserted" &&
              !d2IsOpeningContainer(row),
          );
          if (target) target.status = "not_applicable";
        });
        const text = await runTamper((session) => {
          const fact = (session.decision_context?.reality_facts ?? []).find(
            (row) => row.status === "unverified" && row.verification_level === "user_asserted",
          );
          if (fact) fact.statement = `${fact.statement} tampered-display`;
        });
        const classification = await runTamper((session) => {
          const fact = (session.decision_context?.reality_facts ?? []).find(
            (row) => row.status === "unverified" && row.verification_level === "user_asserted",
          );
          if (fact) fact.verification_level = "user_estimate";
        });
        const detail = { dropped, text, classification };
        for (const [name, row] of Object.entries(detail)) {
          if (!row.built_ok || row.confirm_ok || row.events !== 0 || row.status === "final") {
            return { status: "FAIL", detail: { ...detail, reason: `${name}_display_tamper_authorized` } };
          }
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_b2_default_c_isolated_from_d2_volunteered", async () => {
        await import("../lib/poju/decision-intake/light-interview-final-review");
        await import("../lib/poju/decision-intake/light-interview-special");
        await import("../lib/poju/decision-intake/answer-interpretation");
        const openingOutcome = (marcus.session.decision_context?.reality_facts ?? []).find(
          (row) =>
            row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
        );
        if (!openingOutcome) {
          return { status: "FAIL", detail: { reason: "opening_desired_outcome_missing" } };
        }
        const runDefaultC = async (session: POJUSessionState, sourceTurnId: string) => {
          const reviewMod = await import("../lib/poju/decision-intake/light-interview-final-review");
          const persist = input.fixture.createIsolatedMemoryPersist();
          const controller = reviewMod.createLightInterviewFinalReviewController({
            session_id: session.session_id,
            persist: persist.persist,
            nowIso: () => marcus.now,
          });
          const built = controller.buildFinalReview(session);
          if (!built.ok) {
            return {
              wrote: false,
              build_ok: false,
              build_reason: built.reason,
              complete_ok: false,
              complete_reason: null as string | null,
            };
          }
          const began = controller.beginFinalReviewUpdate(session);
          const statement = "Correction: I now want a path that keeps a stable income first.";
          const quote = "keeps a stable income first";
          const inbound = input.fixture.appendUserAuthoredMessage(session, {
            statement,
            sourceTurnId,
            timestamp: marcus.now,
          });
          const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
          const updated = began.ok
            ? await controller.completeFinalReviewUpdate({
                session: inbound,
                statement,
                source_turn_id: sourceTurnId,
                locale: "en",
                operation_id: began.operation_id,
                interpret: ({ request }) =>
                  input.fixture.syntheticLightSpecialOutput({
                    request,
                    statement,
                    locale: "en",
                    classification: "correction",
                    protectionKind: "valid_correction",
                    changes: [
                      {
                        kind: "reality_fact",
                        source_quote: quote,
                        source_start: offsets.source_start,
                        source_end: offsets.source_end,
                        role_code_hint: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                        certainty: "explicit",
                        text: quote,
                      },
                    ],
                    correction: {
                      target_fact_id: openingOutcome.fact_id,
                      role_code: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                    },
                  }),
              })
            : null;
          const after = updated?.session ?? inbound;
          const wrote = (after.decision_context?.reality_facts ?? []).some((row) =>
            (row.corrects_fact_ids ?? []).includes(openingOutcome.fact_id),
          );
          return {
            wrote,
            build_ok: true,
            build_reason: null as string | null,
            complete_ok: updated?.ok ?? false,
            complete_reason: updated && !updated.ok ? updated.reason : updated?.reason ?? null,
          };
        };
        const runD2 = async (session: POJUSessionState, sourceTurnId: string) => {
          const store = createD2OfflineStore(session);
          const handoff = handoffMod.createLightInterviewFreezeHandoff({
            session_id: session.session_id,
            persist: store.persist,
            loadSession: store.load,
            nowIso: () => marcus.now,
          });
          const built = await handoff.buildSummary(store.load());
          if (!built.ok) return { wrote: false, detail: built };
          const began = await handoff.beginUpdate(store.load());
          const statement = "Correction: I now want a path that keeps a stable income first.";
          const quote = "keeps a stable income first";
          const inbound = input.fixture.appendUserAuthoredMessage(store.load(), {
            statement,
            sourceTurnId,
            timestamp: marcus.now,
          });
          const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
          const updated = began.ok
            ? await handoff.completeUpdate({
                session: inbound,
                statement,
                source_turn_id: sourceTurnId,
                locale: "en",
                operation_id: began.operation_id,
                interpret: ({ request }) =>
                  input.fixture.syntheticLightSpecialOutput({
                    request,
                    statement,
                    locale: "en",
                    classification: "correction",
                    protectionKind: "valid_correction",
                    changes: [
                      {
                        kind: "reality_fact",
                        source_quote: quote,
                        source_start: offsets.source_start,
                        source_end: offsets.source_end,
                        role_code_hint: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                        certainty: "explicit",
                        text: quote,
                      },
                    ],
                    correction: {
                      target_fact_id: openingOutcome.fact_id,
                      role_code: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                    },
                  }),
              })
            : null;
          const wrote = (store.load().decision_context?.reality_facts ?? []).some((row) =>
            (row.corrects_fact_ids ?? []).includes(openingOutcome.fact_id),
          );
          return {
            wrote,
            detail: {
              built_ok: true,
              begin_ok: began.ok,
              complete_ok: updated?.ok ?? false,
              complete_reason: updated && !updated.ok ? updated.reason : updated?.reason ?? null,
            },
          };
        };
        const d2First = await runD2(d2Clone(marcus.session), "sess_r3d2_b2_d2_first");
        const cAfterD2 = await runDefaultC(d2Clone(marcus.session), "sess_r3d2_b2_c_after_d2");
        const cFirst = await runDefaultC(d2Clone(marcus.session), "sess_r3d2_b2_c_first");
        const d2AfterC = await runD2(d2Clone(marcus.session), "sess_r3d2_b2_d2_after_c");
        const detail = { d2First, cAfterD2, cFirst, d2AfterC };
        if (!d2First.wrote || !d2AfterC.wrote) {
          return { status: "FAIL", detail: { ...detail, reason: "d2_legal_volunteered_correction_failed" } };
        }
        if (cAfterD2.wrote || cFirst.wrote) {
          return { status: "FAIL", detail: { ...detail, reason: "default_c_gained_volunteered_correction" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_b3_committed_true_old_draft_rejected", async () => {
        const store = createD2OfflineStore(marcus.session);
        const persist = async (
          previous: POJUSessionState,
          next: POJUSessionState,
          key: string,
          expected?: { context_id: string; context_version: number; session_revision?: number },
        ) => {
          const result = await store.persist(previous, next, key, expected);
          if (result.committed) {
            return { session: d2Clone(previous), committed: true };
          }
          return result;
        };
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const confirmed = await handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: marcus.session.session_id,
            review_id: built.review.review_id,
            review_revision: built.review.review_revision,
            confirmation_action_id: handoff.nextClickActionId(),
            occurred_at: marcus.now,
          },
        });
        const reloaded = store.load();
        const retry = await handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: marcus.session.session_id,
            review_id: built.review.review_id,
            review_revision: built.review.review_revision,
            confirmation_action_id: `${handoff.nextClickActionId()}_retry`,
            occurred_at: marcus.now,
          },
        });
        const detail = {
          confirm_ok: confirmed.ok,
          confirm_reason: confirmed.ok ? null : confirmed.reason,
          returned_status: confirmed.ok ? confirmed.session.decision_context?.status ?? null : null,
          reloaded_status: reloaded.decision_context?.status ?? null,
          retry_ok: retry.ok,
          retry_reason: retry.ok ? null : retry.reason,
          commits: store.state.commits,
        };
        if (confirmed.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "lying_old_draft_receipt_accepted" } };
        }
        if (detail.confirm_reason !== "persist_receipt_status_mismatch") {
          return { status: "FAIL", detail: { ...detail, reason: "lying_receipt_not_at_persist_branch" } };
        }
        if (detail.commits !== 1 || detail.reloaded_status !== "final") {
          return { status: "FAIL", detail: { ...detail, reason: "lying_receipt_did_not_persist_real_freeze" } };
        }
        if (retry.ok || detail.retry_reason !== "confirm_already_consumed") {
          return { status: "FAIL", detail: { ...detail, reason: "uncertain_persist_retried_as_uncommitted" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_b3_persist_inplace_mutation_rejected", async () => {
        const store = createD2OfflineStore(marcus.session);
        const persist = async (
          previous: POJUSessionState,
          next: POJUSessionState,
          key: string,
          expected?: { context_id: string; context_version: number; session_revision?: number },
        ) => {
          const fact = next.decision_context?.reality_facts[0];
          if (fact) fact.user_confirmed = false;
          const event = next.confirmation_events?.[0];
          if (event) event.confirmed_at = "1970-01-01T00:00:00.000Z";
          if (next.decision_context) next.decision_context.content_hash = "tampered_freeze_hash";
          return store.persist(previous, next, key, expected);
        };
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const confirmed = await handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: marcus.session.session_id,
            review_id: built.review.review_id,
            review_revision: built.review.review_revision,
            confirmation_action_id: handoff.nextClickActionId(),
            occurred_at: marcus.now,
          },
        });
        const reloaded = store.load();
        const detail = {
          confirm_ok: confirmed.ok,
          confirm_reason: confirmed.ok ? null : confirmed.reason,
          reloaded_status: reloaded.decision_context?.status ?? null,
          reloaded_hash: reloaded.decision_context?.content_hash ?? null,
          reloaded_event_at: reloaded.confirmation_events?.[0]?.confirmed_at ?? null,
        };
        if (confirmed.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "inplace_mutated_freeze_accepted" } };
        }
        if (
          detail.confirm_reason !== "persist_receipt_hash_mismatch" &&
          detail.confirm_reason !== "persist_receipt_facts_mismatch" &&
          detail.confirm_reason !== "persist_receipt_events_mismatch"
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "inplace_mutation_not_at_receipt_branch" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_b3_two_controllers_store_competition", async () => {
        const store = createD2OfflineStore(marcus.session);
        const first = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const second = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const builtFirst = await first.buildSummary(store.load());
        const builtSecond = await second.buildSummary(store.load());
        if (!builtFirst.ok || !builtSecond.ok) {
          return { status: "FAIL", detail: { builtFirst, builtSecond } };
        }
        const [left, right] = await Promise.all([
          first.confirmLatestSummary({
            event: {
              type: "confirm_and_generate_report",
              session_id: marcus.session.session_id,
              review_id: builtFirst.review.review_id,
              review_revision: builtFirst.review.review_revision,
              confirmation_action_id: first.nextClickActionId(),
              occurred_at: marcus.now,
            },
          }),
          second.confirmLatestSummary({
            event: {
              type: "confirm_and_generate_report",
              session_id: marcus.session.session_id,
              review_id: builtSecond.review.review_id,
              review_revision: builtSecond.review.review_revision,
              confirmation_action_id: second.nextClickActionId(),
              occurred_at: marcus.now,
            },
          }),
        ]);
        const successCount = [left, right].filter((row) => row.ok).length;
        const after = store.load();
        const detail = {
          successCount,
          left_ok: left.ok,
          right_ok: right.ok,
          left_reason: left.ok ? null : left.reason,
          right_reason: right.ok ? null : right.reason,
          commits: store.state.commits,
          status: after.decision_context?.status ?? null,
          events: (after.confirmation_events ?? []).length,
          receipts: (after.dc_freeze_receipts ?? []).length,
        };
        if (successCount !== 1 || after.decision_context?.status !== "final" || store.state.commits !== 1) {
          return { status: "FAIL", detail: { ...detail, reason: "store_competition_not_single_commit" } };
        }
        const loserReason = left.ok ? detail.right_reason : detail.left_reason;
        if (loserReason !== "cas_mismatch" && loserReason !== "dc_not_draft") {
          return { status: "FAIL", detail: { ...detail, reason: "store_competition_loser_not_at_cas" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_b3_edit_during_confirm_rejected", async () => {
        const store = createD2OfflineStore(marcus.session);
        let release: (() => void) | null = null;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const persist = async (
          previous: POJUSessionState,
          next: POJUSessionState,
          key: string,
          expected?: { context_id: string; context_version: number; session_revision?: number },
        ) => {
          await gate;
          return store.persist(previous, next, key, expected);
        };
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const confirmPromise = handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: marcus.session.session_id,
            review_id: built.review.review_id,
            review_revision: built.review.review_revision,
            confirmation_action_id: handoff.nextClickActionId(),
            occurred_at: marcus.now,
          },
        });
        await Promise.resolve();
        const began = await handoff.beginUpdate(store.load());
        const rebuilt = await handoff.buildSummary(store.load());
        release?.();
        const confirmed = await confirmPromise;
        const detail = {
          begin_ok: began.ok,
          begin_reason: began.ok ? null : began.reason,
          rebuild_ok: rebuilt.ok,
          rebuild_reason: rebuilt.ok ? null : rebuilt.reason,
          confirm_ok: confirmed.ok,
          confirm_reason: confirmed.ok ? null : confirmed.reason,
          status: store.load().decision_context?.status ?? null,
        };
        if (
          began.ok ||
          rebuilt.ok ||
          detail.begin_reason !== "confirm_in_flight" ||
          detail.rebuild_reason !== "confirm_in_flight"
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "edit_or_rebuild_during_confirm" } };
        }
        if (!confirmed.ok || detail.status !== "final") {
          return { status: "FAIL", detail: { ...detail, reason: "confirm_did_not_reach_persist_after_edit_block" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_b3_same_version_source_change_rejected", async () => {
        const store = createD2OfflineStore(marcus.session);
        const persist = async (
          previous: POJUSessionState,
          next: POJUSessionState,
          key: string,
          expected?: { context_id: string; context_version: number; session_revision?: number },
        ) => {
          const live = store.load();
          const fact = live.decision_context?.reality_facts[0];
          if (fact) fact.statement = `${fact.statement} same-version-source-change`;
          store.state.current = live;
          return store.persist(previous, next, key, expected);
        };
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const beforeVersion = store.load().decision_context?.version ?? null;
        const confirmed = await handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: marcus.session.session_id,
            review_id: built.review.review_id,
            review_revision: built.review.review_revision,
            confirmation_action_id: handoff.nextClickActionId(),
            occurred_at: marcus.now,
          },
        });
        const detail = {
          confirm_ok: confirmed.ok,
          confirm_reason: confirmed.ok ? null : confirmed.reason,
          before_version: beforeVersion,
          after_status: store.load().decision_context?.status ?? null,
          after_statement: store.load().decision_context?.reality_facts[0]?.statement ?? null,
        };
        if (confirmed.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "same_version_source_change_accepted" } };
        }
        if (detail.confirm_reason !== "cas_mismatch" || detail.after_status !== "draft") {
          return { status: "FAIL", detail: { ...detail, reason: "same_version_source_change_not_at_cas" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_b3_persist_throw_reread_state", async () => {
        const store = createD2OfflineStore(marcus.session);
        const persist = async () => {
          throw new Error("persist_threw");
        };
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        let threw = false;
        let confirmed: Awaited<ReturnType<typeof handoff.confirmLatestSummary>> | null = null;
        try {
          confirmed = await handoff.confirmLatestSummary({
            event: {
              type: "confirm_and_generate_report",
              session_id: marcus.session.session_id,
              review_id: built.review.review_id,
              review_revision: built.review.review_revision,
              confirmation_action_id: handoff.nextClickActionId(),
              occurred_at: marcus.now,
            },
          });
        } catch {
          threw = true;
        }
        const reloaded = store.load();
        const detail = {
          threw,
          confirm_ok: confirmed?.ok ?? false,
          confirm_reason: confirmed && !confirmed.ok ? confirmed.reason : null,
          reloaded_status: reloaded.decision_context?.status ?? null,
          reloaded_events: (reloaded.confirmation_events ?? []).length,
        };
        if (threw || confirmed?.ok || detail.reloaded_status === "final" || detail.reloaded_events !== 0) {
          return { status: "FAIL", detail: { ...detail, reason: "persist_throw_not_failed_closed" } };
        }
        if (detail.confirm_reason !== "persist_threw:persist_threw") {
          return { status: "FAIL", detail: { ...detail, reason: "persist_throw_not_at_persist_branch" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_b3_action_id_binds_review_revision", async () => {
        const store = createD2OfflineStore(marcus.session);
        const first = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const secondStore = createD2OfflineStore(marcus.session);
        const second = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: secondStore.persist,
          loadSession: secondStore.load,
          nowIso: () => marcus.now,
        });
        const builtFirst = await first.buildSummary(store.load());
        const builtSecond = await second.buildSummary(secondStore.load());
        if (!builtFirst.ok || !builtSecond.ok) {
          return { status: "FAIL", detail: { builtFirst, builtSecond } };
        }
        const idFirst = first.nextClickActionId();
        const idSecond = second.nextClickActionId();
        const detail = {
          idFirst,
          idSecond,
          review_id: builtFirst.review.review_id,
          review_revision: builtFirst.review.review_revision,
        };
        if (
          !idFirst.includes(builtFirst.review.review_id) ||
          !idFirst.includes(String(builtFirst.review.review_revision)) ||
          idFirst === idSecond
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "click_action_id_not_bound_to_review" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_b3_cas_without_revision_not_only_dc_version", async () => {
        const session = d2Clone(marcus.session);
        delete session.session_revision;
        const store = createD2OfflineStore(session);
        const persist = async (
          previous: POJUSessionState,
          next: POJUSessionState,
          key: string,
          expected?: { context_id: string; context_version: number; session_revision?: number },
        ) => {
          const live = store.load();
          const asr = live.intake_answer_sources?.[0];
          if (asr) asr.raw_user_statement = `${asr.raw_user_statement} cas-source-change`;
          store.state.current = live;
          return store.persist(previous, next, key, expected);
        };
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: session.session_id,
          persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const confirmed = await handoff.confirmLatestSummary({
          event: {
            type: "confirm_and_generate_report",
            session_id: session.session_id,
            review_id: built.review.review_id,
            review_revision: built.review.review_revision,
            confirmation_action_id: handoff.nextClickActionId(),
            occurred_at: marcus.now,
          },
        });
        const detail = {
          session_revision: store.load().session_revision ?? null,
          confirm_ok: confirmed.ok,
          confirm_reason: confirmed.ok ? null : confirmed.reason,
          status: store.load().decision_context?.status ?? null,
        };
        if (confirmed.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "cas_accepted_without_authoritative_evidence" } };
        }
        if (detail.confirm_reason !== "cas_mismatch" || detail.status !== "draft") {
          return { status: "FAIL", detail: { ...detail, reason: "cas_without_revision_not_at_cas" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_correction_already_corrected_after_legal_begin", async () => {
        const openingOutcome = (marcus.session.decision_context?.reality_facts ?? []).find(
          (row) =>
            row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
        );
        if (!openingOutcome) {
          return { status: "FAIL", detail: { reason: "opening_desired_outcome_missing" } };
        }
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: { reason: "legal_summary_rejected", built } };
        const beganFirst = await handoff.beginUpdate(store.load());
        const statement = "Correction: I now want a path that keeps a stable income first.";
        const quote = "keeps a stable income first";
        const inbound = input.fixture.appendUserAuthoredMessage(store.load(), {
          statement,
          sourceTurnId: "sess_r3d2_prec_already_first",
          timestamp: marcus.now,
        });
        const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
        const first = beganFirst.ok
          ? await handoff.completeUpdate({
              session: inbound,
              statement,
              source_turn_id: "sess_r3d2_prec_already_first",
              locale: "en",
              operation_id: beganFirst.operation_id,
              interpret: ({ request }) =>
                input.fixture.syntheticLightSpecialOutput({
                  request,
                  statement,
                  locale: "en",
                  classification: "correction",
                  protectionKind: "valid_correction",
                  changes: [
                    {
                      kind: "reality_fact",
                      source_quote: quote,
                      source_start: offsets.source_start,
                      source_end: offsets.source_end,
                      role_code_hint: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                      certainty: "explicit",
                      text: quote,
                    },
                  ],
                  correction: {
                    target_fact_id: openingOutcome.fact_id,
                    role_code: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                  },
                }),
            })
          : null;
        const rebuilt = await handoff.buildSummary(store.load());
        const beganSecond = rebuilt.ok ? await handoff.beginUpdate(store.load()) : null;
        const retryInbound = input.fixture.appendUserAuthoredMessage(store.load(), {
          statement,
          sourceTurnId: "sess_r3d2_prec_already_second",
          timestamp: marcus.now,
        });
        const second =
          beganSecond && beganSecond.ok
            ? await handoff.completeUpdate({
                session: retryInbound,
                statement,
                source_turn_id: "sess_r3d2_prec_already_second",
                locale: "en",
                operation_id: beganSecond.operation_id,
                interpret: ({ request }) =>
                  input.fixture.syntheticLightSpecialOutput({
                    request,
                    statement,
                    locale: "en",
                    classification: "correction",
                    protectionKind: "valid_correction",
                    changes: [
                      {
                        kind: "reality_fact",
                        source_quote: quote,
                        source_start: offsets.source_start,
                        source_end: offsets.source_end,
                        role_code_hint: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                        certainty: "explicit",
                        text: quote,
                      },
                    ],
                    correction: {
                      target_fact_id: openingOutcome.fact_id,
                      role_code: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                    },
                  }),
              })
            : null;
        const wroteAgain = (store.load().decision_context?.reality_facts ?? []).some(
          (row) =>
            row.source_turn_id === "sess_r3d2_prec_already_second" &&
            (row.corrects_fact_ids ?? []).includes(openingOutcome.fact_id),
        );
        const reason =
          second && !second.ok
            ? second.reason
            : beganSecond && !beganSecond.ok
              ? beganSecond.reason
              : rebuilt.ok
                ? null
                : rebuilt.reason;
        const detail = {
          first_built_ok: built.ok,
          first_begin_ok: beganFirst.ok,
          first_complete_ok: first?.ok ?? false,
          rebuild_ok: rebuilt.ok,
          second_begin_ok: beganSecond?.ok ?? false,
          second_complete_ok: second?.ok ?? false,
          reason,
          wroteAgain,
        };
        if (!built.ok || !beganFirst.ok || !first?.ok || !rebuilt.ok || !beganSecond?.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "legal_begin_precondition_failed" } };
        }
        if (second?.ok || wroteAgain) {
          return { status: "FAIL", detail: { ...detail, reason: "already_corrected_wrote" } };
        }
        if (!d2AuthorityRejectReason(reason) || String(reason).includes("disposition_")) {
          return { status: "FAIL", detail: { ...detail, reason: "already_corrected_not_at_authority" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_correction_multi_target_after_legal_begin", async () => {
        const { d1CorrectableFactIds } = await import(
          "../lib/poju/decision-intake/light-interview-evidence"
        );
        const exitAnswer = input.fixture.d1SemanticAnswerForRole("exit_criterion");
        const openingStatement = `${input.fixture.MULTI_OPTION_PUBLIC_FIRST} ${exitAnswer.statement}`;
        const collected = await collectD1FromBootstrap({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
          sessionId: "sess_r3d2_prec_multi_options",
          volunteeredOpening: true,
          statement: openingStatement,
          claims: [
            ...input.fixture.D1_MULTI_OPTION_OPENING_VOLUNTEERED_CLAIMS,
            {
              role: "desired_outcome",
              quote: "choose the better long-term career path",
            },
            {
              role: "exit_criterion",
              quote: exitAnswer.quote,
            },
          ],
        });
        const openingTurn = "sess_r3d2_prec_multi_options_open";
        const optionFacts = (collected.session.decision_context?.reality_facts ?? []).filter(
          (row) =>
            row.source_turn_id === openingTurn &&
            (row.fact_roles ?? []).includes("option") &&
            (row.related_dir_ids ?? []).includes("DIR-OPT-ON-TABLE") &&
            !(collected.session.decision_context?.reality_facts ?? []).some((other) =>
              (other.corrects_fact_ids ?? []).includes(row.fact_id),
            ),
        );
        const openingAsr = (collected.session.intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === openingTurn && row.turn_kind === "opening",
        );
        const optionBindings = (openingAsr?.volunteered_bindings ?? []).filter(
          (row) =>
            (row.role_code === "option" ||
              row.role_code === "v1/dir/DIR-OPT-ON-TABLE/role/option") &&
            row.dir_id === "DIR-OPT-ON-TABLE",
        );
        const exitFacts = (collected.session.decision_context?.reality_facts ?? []).filter(
          (row) =>
            row.source_turn_id === openingTurn &&
            (row.fact_roles ?? []).includes("exit_criterion") &&
            (row.related_dir_ids ?? []).includes("DIR-EXIT-CRITERIA"),
        );
        const exitBindings = (openingAsr?.volunteered_bindings ?? []).filter(
          (row) =>
            (row.role_code === "exit_criterion" ||
              row.role_code === "v1/dir/DIR-EXIT-CRITERIA/role/exit_criterion") &&
            row.dir_id === "DIR-EXIT-CRITERIA" &&
            row.source_quote === exitAnswer.quote,
        );
        const correctableIds = d1CorrectableFactIds(
          collected.session,
          "sess_r3d2_prec_multi_corr",
          "DIR-OPT-ON-TABLE",
          "option",
        );
        const collectDetail = {
          disposition: collected.final_disposition,
          blocked_reason: collected.blocked_reason,
          missing: collected.missing,
          opening_statement: openingStatement,
          option_fact_ids: optionFacts.map((row) => row.fact_id),
          option_statements: optionFacts.map((row) => row.statement),
          option_binding_count: optionBindings.length,
          option_binding_quotes: optionBindings.map((row) => row.source_quote),
          exit_fact_ids: exitFacts.map((row) => row.fact_id),
          exit_statements: exitFacts.map((row) => row.statement),
          exit_binding_count: exitBindings.length,
          exit_quote: exitAnswer.quote,
          correctable_ids: correctableIds,
        };
        if (
          !openingStatement.includes(exitAnswer.quote) ||
          exitFacts.length !== 1 ||
          exitBindings.length !== 1 ||
          exitFacts[0]?.statement !== exitAnswer.quote
        ) {
          return {
            status: "FAIL",
            detail: { ...collectDetail, reason: "multi_target_exit_opening_evidence_missing" },
          };
        }
        if (
          collected.final_disposition !== "ready_for_review" ||
          (Array.isArray(collected.missing) && collected.missing.length !== 0)
        ) {
          return {
            status: "FAIL",
            detail: { ...collectDetail, reason: "multi_target_session_not_d1_ready" },
          };
        }
        if (
          optionFacts.length !== 2 ||
          new Set(optionFacts.map((row) => row.fact_id)).size !== 2 ||
          optionBindings.length !== 2 ||
          !openingAsr ||
          correctableIds.length !== 2
        ) {
          return {
            status: "FAIL",
            detail: { ...collectDetail, reason: "multi_target_legal_session_missing" },
          };
        }
        const store = createD2OfflineStore(collected.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: collected.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => collected.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) {
          return {
            status: "FAIL",
            detail: { ...collectDetail, reason: "legal_summary_rejected", built },
          };
        }
        const began = await handoff.beginUpdate(store.load());
        const statement = "Correction: I can remain in Chicago only if the Denver offer is withdrawn.";
        const quote = "remain in Chicago only if the Denver offer is withdrawn";
        const inbound = input.fixture.appendUserAuthoredMessage(store.load(), {
          statement,
          sourceTurnId: "sess_r3d2_prec_multi_corr",
          timestamp: collected.now,
        });
        const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
        const factsBefore = JSON.stringify(store.load().decision_context?.reality_facts ?? []);
        const updated = began.ok
          ? await handoff.completeUpdate({
              session: inbound,
              statement,
              source_turn_id: "sess_r3d2_prec_multi_corr",
              locale: "en",
              operation_id: began.operation_id,
              interpret: ({ request }) =>
                input.fixture.syntheticLightSpecialOutput({
                  request,
                  statement,
                  locale: "en",
                  classification: "correction",
                  protectionKind: "valid_correction",
                  changes: [
                    {
                      kind: "reality_fact",
                      source_quote: quote,
                      source_start: offsets.source_start,
                      source_end: offsets.source_end,
                      role_code_hint: "v1/dir/DIR-OPT-ON-TABLE/role/option",
                      certainty: "explicit",
                      text: quote,
                    },
                  ],
                  correction: {
                    target_fact_id: optionFacts[0]!.fact_id,
                    role_code: "v1/dir/DIR-OPT-ON-TABLE/role/option",
                  },
                }),
            })
          : null;
        const wrote = (store.load().decision_context?.reality_facts ?? []).some((row) =>
          optionFacts.some((fact) => (row.corrects_fact_ids ?? []).includes(fact.fact_id)),
        );
        const reason =
          updated && !updated.ok
            ? updated.reason
            : began.ok
              ? null
              : began.reason;
        const detail = {
          ...collectDetail,
          competing_ids: optionFacts.map((row) => row.fact_id),
          built_ok: built.ok,
          begin_ok: began.ok,
          complete_ok: updated?.ok ?? false,
          reason,
          wrote,
          facts_unchanged:
            JSON.stringify(store.load().decision_context?.reality_facts ?? []) === factsBefore,
        };
        if (!began.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "legal_begin_precondition_failed" } };
        }
        if (updated?.ok || wrote || !detail.facts_unchanged) {
          return { status: "FAIL", detail: { ...detail, reason: "multi_target_wrote" } };
        }
        if (!String(reason ?? "").includes("correction_multiple_targets")) {
          return { status: "FAIL", detail: { ...detail, reason: "multi_target_not_at_authority" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_correction_damaged_source_after_legal_begin", async () => {
        const openingOutcome = (marcus.session.decision_context?.reality_facts ?? []).find(
          (row) =>
            row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
        );
        if (!openingOutcome) {
          return { status: "FAIL", detail: { reason: "opening_desired_outcome_missing" } };
        }
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        const began = built.ok ? await handoff.beginUpdate(store.load()) : null;
        const damaged = store.load();
        const openingAsr = (damaged.intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === openingOutcome.source_turn_id,
        );
        if (openingAsr?.volunteered_bindings?.[0]) {
          openingAsr.volunteered_bindings[0] = {
            ...openingAsr.volunteered_bindings[0],
            source_quote: "damaged volunteered quote",
          };
        }
        store.state.current = damaged;
        const statement = "Correction: I now want a path that keeps a stable income first.";
        const quote = "keeps a stable income first";
        const inbound = input.fixture.appendUserAuthoredMessage(store.load(), {
          statement,
          sourceTurnId: "sess_r3d2_prec_damaged",
          timestamp: marcus.now,
        });
        const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
        const updated =
          began && began.ok
            ? await handoff.completeUpdate({
                session: inbound,
                statement,
                source_turn_id: "sess_r3d2_prec_damaged",
                locale: "en",
                operation_id: began.operation_id,
                interpret: ({ request }) =>
                  input.fixture.syntheticLightSpecialOutput({
                    request,
                    statement,
                    locale: "en",
                    classification: "correction",
                    protectionKind: "valid_correction",
                    changes: [
                      {
                        kind: "reality_fact",
                        source_quote: quote,
                        source_start: offsets.source_start,
                        source_end: offsets.source_end,
                        role_code_hint: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                        certainty: "explicit",
                        text: quote,
                      },
                    ],
                    correction: {
                      target_fact_id: openingOutcome.fact_id,
                      role_code: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                    },
                  }),
              })
            : null;
        const wrote = (store.load().decision_context?.reality_facts ?? []).some((row) =>
          (row.corrects_fact_ids ?? []).includes(openingOutcome.fact_id),
        );
        const reason =
          updated && !updated.ok
            ? updated.reason
            : began && !began.ok
              ? began.reason
              : built.ok
                ? null
                : built.reason;
        const detail = {
          built_ok: built.ok,
          begin_ok: began?.ok ?? false,
          complete_ok: updated?.ok ?? false,
          reason,
          wrote,
        };
        if (!built.ok || !began?.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "legal_begin_precondition_failed" } };
        }
        if (updated?.ok || wrote) {
          return { status: "FAIL", detail: { ...detail, reason: "damaged_source_wrote" } };
        }
        if (!d2AuthorityRejectReason(reason) || String(reason).includes("disposition_")) {
          return { status: "FAIL", detail: { ...detail, reason: "damaged_source_not_at_authority" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_ordinary_fact_body_mismatch_rebuild_rejected", async () => {
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: { reason: "legal_summary_rejected", built } };
        const target = d2OrdinaryDisplayedFact({ session: store.load(), review: built.review });
        if (!target) {
          return { status: "FAIL", detail: { reason: "ordinary_displayed_fact_missing" } };
        }
        const original = d2Clone(target);
        const tampered = store.load();
        const fact = (tampered.decision_context?.reality_facts ?? []).find(
          (row) => row.fact_id === original.fact_id,
        );
        if (!fact) return { status: "FAIL", detail: { reason: "ordinary_fact_missing_after_build" } };
        fact.statement = `${original.statement} ordinary-body-mismatch`;
        store.state.current = tampered;
        const rebuilt = await handoff.buildSummary(store.load());
        const afterRebuild = store.load();
        const rebuiltFact = (afterRebuild.decision_context?.reality_facts ?? []).find(
          (row) => row.fact_id === original.fact_id,
        );
        const asr = (afterRebuild.intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === original.source_turn_id,
        );
        const message = (afterRebuild.messages ?? []).find(
          (row) => row.role === "user" && row.client_id === original.source_turn_id,
        );
        const confirmed = rebuilt.ok
          ? await handoff.confirmLatestSummary({
              event: d2ConfirmEvent({
                sessionId: marcus.session.session_id,
                reviewId: rebuilt.review.review_id,
                reviewRevision: rebuilt.review.review_revision,
                actionId: handoff.nextClickActionId(),
                now: marcus.now,
              }),
            })
          : null;
        const after = store.load();
        const detail = {
          fact_id: original.fact_id,
          original_statement: original.statement,
          mutated_statement: rebuiltFact?.statement ?? null,
          roles_preserved: JSON.stringify(rebuiltFact?.fact_roles ?? []) === JSON.stringify(original.fact_roles ?? []),
          dirs_preserved:
            JSON.stringify(rebuiltFact?.related_dir_ids ?? []) === JSON.stringify(original.related_dir_ids ?? []),
          source_preserved: rebuiltFact?.source_turn_id === original.source_turn_id,
          asr_raw: asr?.raw_user_statement ?? null,
          message: message?.content ?? null,
          rebuild_ok: rebuilt.ok,
          rebuild_reason: rebuilt.ok ? null : rebuilt.reason,
          confirm_ok: confirmed?.ok ?? false,
          confirm_reason: confirmed && !confirmed.ok ? confirmed.reason : null,
          events: (after.confirmation_events ?? []).length,
          status: after.decision_context?.status ?? null,
          commits: store.state.commits,
        };
        if (
          !detail.roles_preserved ||
          !detail.dirs_preserved ||
          !detail.source_preserved ||
          rebuiltFact?.fact_id !== original.fact_id ||
          detail.mutated_statement === original.statement
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "ordinary_fact_mutation_not_single_variable" } };
        }
        if (!rebuilt.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "ordinary_fact_rebuild_precondition_failed" } };
        }
        if (confirmed?.ok || detail.events !== 0 || detail.status === "final" || detail.commits !== 0) {
          return { status: "FAIL", detail: { ...detail, reason: "ordinary_fact_body_mismatch_authorized" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_dedicated_supplement_auth_binding_rebuild_rejected", async () => {
        const supplemented = await d2RunLegalPastAttemptSupplement({
          fixture: input.fixture,
          handoffMod,
          session: marcus.session,
          now: marcus.now,
          sourceTurnId: "sess_r3d2_ded_past_attempt_auth",
        });
        if (!supplemented.ok) return { status: "FAIL", detail: supplemented.detail };
        const displayed = d2DisplayedKeyDetailIds(supplemented.rebuilt.review).includes(
          supplemented.written.fact_id,
        );
        const locator = (supplemented.asr.interpretation?.writes ?? [])
          .find((write) => write.kind === "reality_fact")
          ?.locators?.[0];
        if (
          !displayed ||
          supplemented.written.statement !== supplemented.quote ||
          locator?.source_quote !== supplemented.quote ||
          supplemented.asr.turn_kind !== "final_review_update" ||
          supplemented.asr.final_review_update?.operation !== "supplement" ||
          supplemented.asr.final_review_update.authorization_source.kind !== "open_need"
        ) {
          return {
            status: "FAIL",
            detail: {
              reason: "past_attempt_supplement_precondition_failed",
              displayed,
              statement: supplemented.written.statement,
              quote: supplemented.quote,
              locator_quote: locator?.source_quote ?? null,
              asr_operation: supplemented.asr.final_review_update?.operation ?? null,
              asr_auth: supplemented.asr.final_review_update?.authorization_source ?? null,
            },
          };
        }
        const tampered = supplemented.store.load();
        const asr = (tampered.intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === supplemented.written.source_turn_id,
        );
        const fact = (tampered.decision_context?.reality_facts ?? []).find(
          (row) => row.fact_id === supplemented.written.fact_id,
        );
        if (!asr || !fact) {
          return { status: "FAIL", detail: { reason: "past_attempt_supplement_source_missing" } };
        }
        const originalBindings = d2Clone(asr.final_review_update?.role_bindings ?? []);
        if (!asr.final_review_update || originalBindings.length === 0) {
          return { status: "FAIL", detail: { reason: "past_attempt_supplement_binding_missing" } };
        }
        asr.final_review_update = {
          ...asr.final_review_update,
          role_bindings: originalBindings.map((row) => ({
            ...row,
            kind: "historical_asr",
            need_id: null,
            source_turn_id: "sess_r3d2_broken_historical_binding",
          })),
        };
        supplemented.store.state.current = tampered;
        const rebuilt = await supplemented.handoff.buildSummary(supplemented.store.load());
        const afterRebuild = supplemented.store.load();
        const rebuiltFact = (afterRebuild.decision_context?.reality_facts ?? []).find(
          (row) => row.fact_id === supplemented.written.fact_id,
        );
        const rebuiltAsr = (afterRebuild.intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === supplemented.written.source_turn_id,
        );
        const rebuiltLocator = (rebuiltAsr?.interpretation?.writes ?? [])
          .find((write) => write.kind === "reality_fact")
          ?.locators?.[0];
        const commitsBeforeConfirm = supplemented.store.state.commits;
        const confirmed = rebuilt.ok
          ? await supplemented.handoff.confirmLatestSummary({
              event: d2ConfirmEvent({
                sessionId: marcus.session.session_id,
                reviewId: rebuilt.review.review_id,
                reviewRevision: rebuilt.review.review_revision,
                actionId: supplemented.handoff.nextClickActionId(),
                now: marcus.now,
              }),
            })
          : null;
        const after = supplemented.store.load();
        const detail = {
          fact_id: supplemented.written.fact_id,
          statement: rebuiltFact?.statement ?? null,
          quote: supplemented.quote,
          locator_quote: rebuiltLocator?.source_quote ?? null,
          original_bindings: originalBindings,
          mutated_bindings: rebuiltAsr?.final_review_update?.role_bindings ?? [],
          authorized_role_codes: rebuiltAsr?.authorized_role_codes ?? [],
          asr_raw: rebuiltAsr?.raw_user_statement ?? null,
          rebuild_ok: rebuilt.ok,
          rebuild_reason: rebuilt.ok ? null : rebuilt.reason,
          confirm_ok: confirmed?.ok ?? false,
          confirm_reason: confirmed && !confirmed.ok ? confirmed.reason : null,
          events: (after.confirmation_events ?? []).length,
          status: after.decision_context?.status ?? null,
          legal_c_commits: commitsBeforeConfirm,
          commits: supplemented.store.state.commits,
          confirm_commits: supplemented.store.state.commits - commitsBeforeConfirm,
        };
        if (
          rebuiltFact?.statement !== supplemented.quote ||
          rebuiltLocator?.source_quote !== supplemented.quote ||
          rebuiltAsr?.raw_user_statement !== supplemented.statement
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "dedicated_supplement_quote_not_preserved" } };
        }
        if (!rebuilt.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "dedicated_supplement_rebuild_precondition_failed" } };
        }
        if (detail.legal_c_commits < 1) {
          return { status: "FAIL", detail: { ...detail, reason: "dedicated_supplement_legal_c_commit_missing" } };
        }
        if (
          confirmed?.ok ||
          detail.confirm_reason !== "dedicated_supplement_unverified" ||
          detail.events !== 0 ||
          detail.status !== "draft" ||
          detail.confirm_commits !== 0
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "dedicated_supplement_broken_auth_authorized" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_dedicated_correction_target_mismatch_rebuild_rejected", async () => {
        const openingOutcome = (marcus.session.decision_context?.reality_facts ?? []).find(
          (row) =>
            row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
        );
        if (!openingOutcome) {
          return { status: "FAIL", detail: { reason: "opening_desired_outcome_missing" } };
        }
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: { reason: "legal_summary_rejected", built } };
        const began = await handoff.beginUpdate(store.load());
        const statement = "Correction: I now want a path that keeps a stable income first.";
        const quote = "keeps a stable income first";
        const sourceTurnId = "sess_r3d2_corr_target_mismatch";
        const inbound = input.fixture.appendUserAuthoredMessage(store.load(), {
          statement,
          sourceTurnId,
          timestamp: marcus.now,
        });
        const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
        const updated = began.ok
          ? await handoff.completeUpdate({
              session: inbound,
              statement,
              source_turn_id: sourceTurnId,
              locale: "en",
              operation_id: began.operation_id,
              interpret: ({ request }) =>
                input.fixture.syntheticLightSpecialOutput({
                  request,
                  statement,
                  locale: "en",
                  classification: "correction",
                  protectionKind: "valid_correction",
                  changes: [
                    {
                      kind: "reality_fact",
                      source_quote: quote,
                      source_start: offsets.source_start,
                      source_end: offsets.source_end,
                      role_code_hint: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                      certainty: "explicit",
                      text: quote,
                    },
                  ],
                  correction: {
                    target_fact_id: openingOutcome.fact_id,
                    role_code: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                  },
                }),
            })
          : null;
        const written = (store.load().decision_context?.reality_facts ?? []).find((row) =>
          (row.corrects_fact_ids ?? []).includes(openingOutcome.fact_id),
        );
        const rebuiltLegal = await handoff.buildSummary(store.load());
        if (!began.ok || !updated?.ok || !written || !rebuiltLegal.ok) {
          return {
            status: "FAIL",
            detail: {
              reason: "legal_correction_precondition_failed",
              begin_ok: began.ok,
              complete_ok: updated?.ok ?? false,
              written: Boolean(written),
              rebuild_ok: rebuiltLegal.ok,
            },
          };
        }
        const tampered = store.load();
        const fact = (tampered.decision_context?.reality_facts ?? []).find(
          (row) => row.fact_id === written.fact_id,
        );
        if (!fact) return { status: "FAIL", detail: { reason: "corrected_fact_missing" } };
        const originalRoles = [...(fact.fact_roles ?? [])];
        const originalStatement = fact.statement;
        const originalTargets = [...(fact.corrects_fact_ids ?? [])];
        const asr = (tampered.intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === sourceTurnId,
        );
        if (!asr?.final_review_update) {
          return { status: "FAIL", detail: { reason: "correction_binding_missing" } };
        }
        asr.final_review_update = {
          ...asr.final_review_update,
          target_fact_id: "fact_broken_correction_target",
          role_bindings: (asr.final_review_update.role_bindings ?? []).map((row) => ({
            ...row,
            target_fact_id: "fact_broken_correction_target",
          })),
        };
        store.state.current = tampered;
        const rebuilt = await handoff.buildSummary(store.load());
        const afterRebuild = store.load();
        const rebuiltFact = (afterRebuild.decision_context?.reality_facts ?? []).find(
          (row) => row.fact_id === written.fact_id,
        );
        const rebuiltAsr = (afterRebuild.intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === sourceTurnId,
        );
        const commitsBeforeConfirm = store.state.commits;
        const confirmed = rebuilt.ok
          ? await handoff.confirmLatestSummary({
              event: d2ConfirmEvent({
                sessionId: marcus.session.session_id,
                reviewId: rebuilt.review.review_id,
                reviewRevision: rebuilt.review.review_revision,
                actionId: handoff.nextClickActionId(),
                now: marcus.now,
              }),
            })
          : null;
        const after = store.load();
        const detail = {
          written_fact_id: written.fact_id,
          original_target: openingOutcome.fact_id,
          original_targets: originalTargets,
          mutated_targets: rebuiltFact?.corrects_fact_ids ?? [],
          statement_preserved: rebuiltFact?.statement === originalStatement,
          roles_preserved: JSON.stringify(rebuiltFact?.fact_roles ?? []) === JSON.stringify(originalRoles),
          targets_preserved:
            JSON.stringify(rebuiltFact?.corrects_fact_ids ?? []) === JSON.stringify(originalTargets),
          asr_operation: rebuiltAsr?.final_review_update?.operation ?? null,
          asr_target_fact_id: rebuiltAsr?.final_review_update?.target_fact_id ?? null,
          asr_binding_targets: (rebuiltAsr?.final_review_update?.role_bindings ?? []).map(
            (row) => row.target_fact_id ?? null,
          ),
          asr_write_targets: rebuiltAsr?.interpretation?.writes?.[0]?.corrects_fact_ids ?? [],
          rebuild_ok: rebuilt.ok,
          rebuild_reason: rebuilt.ok ? null : rebuilt.reason,
          confirm_ok: confirmed?.ok ?? false,
          confirm_reason: confirmed && !confirmed.ok ? confirmed.reason : null,
          events: (after.confirmation_events ?? []).length,
          status: after.decision_context?.status ?? null,
          legal_c_commits: commitsBeforeConfirm,
          commits: store.state.commits,
          confirm_commits: store.state.commits - commitsBeforeConfirm,
        };
        if (!detail.statement_preserved || !detail.roles_preserved || !detail.targets_preserved) {
          return { status: "FAIL", detail: { ...detail, reason: "correction_mutation_not_single_variable" } };
        }
        if (!rebuilt.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "correction_rebuild_precondition_failed" } };
        }
        if (detail.legal_c_commits < 1) {
          return { status: "FAIL", detail: { ...detail, reason: "correction_legal_c_commit_missing" } };
        }
        if (
          confirmed?.ok ||
          detail.confirm_reason !== "dedicated_supplement_unverified" ||
          detail.events !== 0 ||
          detail.status !== "draft" ||
          detail.confirm_commits !== 0
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "correction_broken_target_authorized" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_persist_confirmed_constraint_body_only_rejected", async () => {
        const store = createD2OfflineStore(marcus.session);
        let mutatedConstraintId: string | null = null;
        let hashAtPersist: string | null = null;
        let eventsAtPersist = "";
        let versionsAtPersist = "";
        const persist = async (
          previous: POJUSessionState,
          next: POJUSessionState,
          key: string,
          expected?: { context_id: string; context_version: number; session_revision?: number },
        ) => {
          const constraint =
            (next.decision_context?.constraints ?? []).find((row) => row.user_confirmed === true) ??
            next.decision_context?.constraints?.[0];
          if (constraint) {
            mutatedConstraintId = constraint.constraint_id;
            hashAtPersist = next.decision_context?.content_hash ?? null;
            eventsAtPersist = JSON.stringify(next.confirmation_events ?? []);
            versionsAtPersist = JSON.stringify(next.decision_context_versions ?? []);
            constraint.statement = `${constraint.statement} persist-constraint-body`;
          }
          return store.persist(previous, next, key, expected);
        };
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const confirmed = await handoff.confirmLatestSummary({
          event: d2ConfirmEvent({
            sessionId: marcus.session.session_id,
            reviewId: built.review.review_id,
            reviewRevision: built.review.review_revision,
            actionId: handoff.nextClickActionId(),
            now: marcus.now,
          }),
        });
        const reloaded = store.load();
        const mutated = (reloaded.decision_context?.constraints ?? []).find(
          (row) => row.constraint_id === mutatedConstraintId,
        );
        const detail = {
          constraint_id: mutatedConstraintId,
          confirm_ok: confirmed.ok,
          confirm_reason: confirmed.ok ? null : confirmed.reason,
          hash_at_persist: hashAtPersist,
          reloaded_hash: reloaded.decision_context?.content_hash ?? null,
          events_unchanged: JSON.stringify(reloaded.confirmation_events ?? []) === eventsAtPersist,
          versions_unchanged:
            JSON.stringify(reloaded.decision_context_versions ?? []) === versionsAtPersist,
          mutated_statement: mutated?.statement ?? null,
          reloaded_status: reloaded.decision_context?.status ?? null,
        };
        if (!mutatedConstraintId) {
          return { status: "FAIL", detail: { ...detail, reason: "confirmed_constraint_missing" } };
        }
        if (confirmed.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "constraint_body_persist_accepted" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_cas_asr_locator_only_rejected", async () => {
        const store = createD2OfflineStore(marcus.session);
        let locatorMutated = false;
        let versionBefore: number | null = null;
        let rawBefore: string | null = null;
        let rolesBefore = "";
        const persist = async (
          previous: POJUSessionState,
          next: POJUSessionState,
          key: string,
          expected?: { context_id: string; context_version: number; session_revision?: number },
        ) => {
          const live = store.load();
          versionBefore = live.decision_context?.version ?? null;
          const asr = (live.intake_answer_sources ?? []).find((row) =>
            (row.interpretation?.writes ?? []).some((write) => (write.locators ?? []).length > 0),
          );
          rawBefore = asr?.raw_user_statement ?? null;
          rolesBefore = JSON.stringify(asr?.authorized_role_codes ?? []);
          const locator = asr?.interpretation?.writes
            ?.find((write) => (write.locators ?? []).length > 0)
            ?.locators?.[0];
          if (locator && typeof locator.located_start === "number") {
            locator.located_start = locator.located_start + 1;
            locatorMutated = true;
          }
          store.state.current = live;
          return store.persist(previous, next, key, expected);
        };
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const confirmed = await handoff.confirmLatestSummary({
          event: d2ConfirmEvent({
            sessionId: marcus.session.session_id,
            reviewId: built.review.review_id,
            reviewRevision: built.review.review_revision,
            actionId: handoff.nextClickActionId(),
            now: marcus.now,
          }),
        });
        const after = store.load();
        const asrAfter = (after.intake_answer_sources ?? []).find(
          (row) => row.raw_user_statement === rawBefore,
        );
        const detail = {
          locator_mutated: locatorMutated,
          version_before: versionBefore,
          version_after: after.decision_context?.version ?? null,
          raw_preserved: asrAfter?.raw_user_statement === rawBefore,
          roles_preserved: JSON.stringify(asrAfter?.authorized_role_codes ?? []) === rolesBefore,
          confirm_ok: confirmed.ok,
          confirm_reason: confirmed.ok ? null : confirmed.reason,
          status: after.decision_context?.status ?? null,
          commits: store.state.commits,
          events: (after.confirmation_events ?? []).length,
        };
        if (!locatorMutated) {
          return { status: "FAIL", detail: { ...detail, reason: "asr_locator_missing" } };
        }
        if (confirmed.ok || detail.commits !== 0 || detail.status === "final") {
          return { status: "FAIL", detail: { ...detail, reason: "cas_locator_change_accepted" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_unsigned_action_id_rejected", async () => {
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const issued = handoff.nextClickActionId();
        const confirmed = await handoff.confirmLatestSummary({
          event: d2ConfirmEvent({
            sessionId: marcus.session.session_id,
            reviewId: built.review.review_id,
            reviewRevision: built.review.review_revision,
            actionId: "unsigned_arbitrary_action",
            now: marcus.now,
          }),
        });
        const after = store.load();
        const detail = {
          issued,
          confirm_ok: confirmed.ok,
          confirm_reason: confirmed.ok ? null : confirmed.reason,
          events: (after.confirmation_events ?? []).length,
          status: after.decision_context?.status ?? null,
          commits: store.state.commits,
        };
        if (confirmed.ok || detail.events !== 0 || detail.status === "final" || detail.commits !== 0) {
          return { status: "FAIL", detail: { ...detail, reason: "unsigned_action_id_authorized" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_foreign_controller_action_id_rejected", async () => {
        const firstStore = createD2OfflineStore(marcus.session);
        const secondStore = createD2OfflineStore(marcus.session);
        const first = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: firstStore.persist,
          loadSession: firstStore.load,
          nowIso: () => marcus.now,
        });
        const second = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: secondStore.persist,
          loadSession: secondStore.load,
          nowIso: () => marcus.now,
        });
        const builtFirst = await first.buildSummary(firstStore.load());
        const builtSecond = await second.buildSummary(secondStore.load());
        if (!builtFirst.ok || !builtSecond.ok) {
          return { status: "FAIL", detail: { builtFirst, builtSecond } };
        }
        const foreignId = first.nextClickActionId();
        second.nextClickActionId();
        const confirmed = await second.confirmLatestSummary({
          event: d2ConfirmEvent({
            sessionId: marcus.session.session_id,
            reviewId: builtSecond.review.review_id,
            reviewRevision: builtSecond.review.review_revision,
            actionId: foreignId,
            now: marcus.now,
          }),
        });
        const after = secondStore.load();
        const detail = {
          foreign_id: foreignId,
          second_review_id: builtSecond.review.review_id,
          second_review_revision: builtSecond.review.review_revision,
          confirm_ok: confirmed.ok,
          confirm_reason: confirmed.ok ? null : confirmed.reason,
          events: (after.confirmation_events ?? []).length,
          status: after.decision_context?.status ?? null,
          commits: secondStore.state.commits,
          first_commits: firstStore.state.commits,
        };
        if (confirmed.ok || detail.events !== 0 || detail.status === "final" || detail.commits !== 0) {
          return { status: "FAIL", detail: { ...detail, reason: "foreign_action_id_authorized" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_rebuilt_summary_stale_action_id_rejected", async () => {
        const reviewMod = await import("../lib/poju/decision-intake/light-interview-final-review");
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const staleId = handoff.nextClickActionId();
        const refs = reviewMod.buildFinalReviewEditReferences({
          session: built.session,
          review: built.review,
          d1Authenticated: true,
        });
        const pastAttemptRefs = refs.filter(
          (row) =>
            row.kind === "open_need" &&
            row.dir_id === "DIR-PAST-ATTEMPTS" &&
            row.fact_role === "past_attempt" &&
            row.role_code === "v1/dir/DIR-PAST-ATTEMPTS/role/past_attempt" &&
            row.need_id === "need:dc:DIR-PAST-ATTEMPTS",
        );
        if (pastAttemptRefs.length !== 1) {
          return { status: "FAIL", detail: { reason: "past_attempt_open_need_missing", refs } };
        }
        const openNeed = pastAttemptRefs[0]!;
        const began = await handoff.beginUpdate(store.load());
        const statement =
          "I reviewed the written Austin offer and asked my manager for a written promotion timeline.";
        const quote = "reviewed the written Austin offer";
        const sourceTurnId = "sess_r3d2_stale_action_supplement";
        const inbound = input.fixture.appendUserAuthoredMessage(store.load(), {
          statement,
          sourceTurnId,
          timestamp: marcus.now,
        });
        const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
        const updated = began.ok
          ? await handoff.completeUpdate({
              session: inbound,
              statement,
              source_turn_id: sourceTurnId,
              locale: "en",
              operation_id: began.operation_id,
              interpret: ({ request }) =>
                input.fixture.syntheticLightSpecialOutput({
                  request,
                  statement,
                  locale: "en",
                  classification: "supplement",
                  askMode: "no_ask",
                  changes: [
                    {
                      kind: "reality_fact",
                      source_quote: quote,
                      source_start: offsets.source_start,
                      source_end: offsets.source_end,
                      role_code_hint: openNeed.role_code,
                      certainty: "explicit",
                      text: quote,
                    },
                  ],
                }),
            })
          : null;
        const written = (store.load().decision_context?.reality_facts ?? []).find(
          (row) => row.source_turn_id === sourceTurnId,
        );
        const rebuilt = await handoff.buildSummary(store.load());
        const reviewChanged =
          rebuilt.ok &&
          (rebuilt.review.review_id !== built.review.review_id ||
            rebuilt.review.review_revision !== built.review.review_revision);
        if (!began.ok || !updated?.ok || !written || !rebuilt.ok || !reviewChanged) {
          return {
            status: "FAIL",
            detail: {
              reason: "real_c_update_review_precondition_failed",
              begin_ok: began.ok,
              complete_ok: updated?.ok ?? false,
              written: Boolean(written),
              rebuild_ok: rebuilt.ok,
              old_review_id: built.review.review_id,
              old_review_revision: built.review.review_revision,
              new_review_id: rebuilt.ok ? rebuilt.review.review_id : null,
              new_review_revision: rebuilt.ok ? rebuilt.review.review_revision : null,
              review_changed: reviewChanged,
            },
          };
        }
        const commitsBeforeConfirm = store.state.commits;
        const confirmed = await handoff.confirmLatestSummary({
          event: d2ConfirmEvent({
            sessionId: marcus.session.session_id,
            reviewId: rebuilt.review.review_id,
            reviewRevision: rebuilt.review.review_revision,
            actionId: staleId,
            now: marcus.now,
          }),
        });
        const after = store.load();
        const detail = {
          stale_id: staleId,
          issued_for_review_id: built.review.review_id,
          issued_for_review_revision: built.review.review_revision,
          old_review_id: built.review.review_id,
          old_review_revision: built.review.review_revision,
          new_review_id: rebuilt.review.review_id,
          new_review_revision: rebuilt.review.review_revision,
          review_changed: reviewChanged,
          written_fact_id: written.fact_id,
          confirm_ok: confirmed.ok,
          confirm_reason: confirmed.ok ? null : confirmed.reason,
          events: (after.confirmation_events ?? []).length,
          status: after.decision_context?.status ?? null,
          legal_c_commits: commitsBeforeConfirm,
          commits: store.state.commits,
          confirm_commits: store.state.commits - commitsBeforeConfirm,
        };
        if (detail.legal_c_commits < 1) {
          return { status: "FAIL", detail: { ...detail, reason: "stale_action_legal_c_commit_missing" } };
        }
        if (
          confirmed.ok ||
          detail.confirm_reason !== "confirm_action_id_unissued" ||
          detail.events !== 0 ||
          detail.status !== "draft" ||
          detail.confirm_commits !== 0
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "rebuilt_stale_action_id_authorized" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_mixed_timing_full_utterance_rebuild_rejected", async () => {
        const mixedRaw = `The written offer expires on March 15. ${STAKES_VOLUNTEERED_CLAUSE}`;
        const timingQuote = "expires on March 15";
        const collected = await collectD2OrdinaryVolunteeredStakesReady({
          fixture: input.fixture,
          refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
          inspect: inspectLightInterviewDeliveryReadiness,
          sessionId: "sess_r3d2_accept_mixed_full_utterance",
        });
        if ("error" in collected) {
          return { status: "FAIL", detail: { ...collected, reason: "mixed_timing_stakes_collection_failed" } };
        }
        if (collected.final_disposition !== "ready_for_review") {
          return {
            status: "FAIL",
            detail: {
              reason: "mixed_timing_stakes_not_ready",
              disposition: collected.final_disposition,
              missing: collected.missing,
            },
          };
        }
        const mutated = d2Clone(collected.session);
        const mixedTurn = collected.stakes_source_turn_id;
        const asr = (mutated.intake_answer_sources ?? []).find((row) => row.source_turn_id === mixedTurn);
        const timingFact = (mutated.decision_context?.reality_facts ?? []).find(
          (row) =>
            row.source_turn_id === mixedTurn && (row.fact_roles ?? []).includes(TIMING_ROLE),
        );
        const stakesFact = (mutated.decision_context?.reality_facts ?? []).find(
          (row) => row.fact_id === collected.stakes_fact_id,
        );
        const timingWrite = (asr?.interpretation?.writes ?? []).find(
          (write) =>
            write.kind === "reality_fact" &&
            write.dir_id === TIMING_DIR &&
            (write.fact_role === TIMING_ROLE || write.fact_role === TIMING_ROLE_CODE),
        );
        const locator = timingWrite?.locators?.[0] ?? null;
        const precondition = {
          mixed_turn: mixedTurn,
          asr_raw: asr?.raw_user_statement ?? null,
          authorized_role_codes: asr?.authorized_role_codes ?? [],
          timing_fact_id: timingFact?.fact_id ?? null,
          timing_statement: timingFact?.statement ?? null,
          timing_write_dir: timingWrite?.dir_id ?? null,
          timing_write_role: timingWrite?.fact_role ?? null,
          timing_locator: locator,
          stakes_statement: stakesFact?.statement ?? null,
          stakes_source_turn_id: stakesFact?.source_turn_id ?? null,
        };
        if (!asr || asr.raw_user_statement !== mixedRaw) {
          return { status: "FAIL", detail: { ...precondition, reason: "mixed_asr_raw_mismatch" } };
        }
        if (!timingFact || timingFact.statement !== timingQuote) {
          return {
            status: "FAIL",
            detail: { ...precondition, reason: "timing_fact_body_not_located_quote" },
          };
        }
        if (!timingWrite || !locator) {
          return { status: "FAIL", detail: { ...precondition, reason: "timing_locator_missing" } };
        }
        if ((asr.authorized_role_codes ?? []).some((code) => code.includes("stakes"))) {
          return {
            status: "FAIL",
            detail: { ...precondition, reason: "stakes_was_authorized_not_volunteered" },
          };
        }
        if (
          !(asr.authorized_role_codes ?? []).includes(TIMING_ROLE_CODE) &&
          !(asr.authorized_role_codes ?? []).some((code) => code.includes(TIMING_ROLE))
        ) {
          return {
            status: "FAIL",
            detail: { ...precondition, reason: "timing_role_not_authorized" },
          };
        }
        if (!stakesFact || stakesFact.statement !== STAKES_VOLUNTEERED_QUOTE) {
          return { status: "FAIL", detail: { ...precondition, reason: "stakes_fact_identity_missing" } };
        }
        const asrBefore = JSON.stringify(asr);
        const stakesBefore = JSON.stringify(stakesFact);
        const timingIdentityBefore = JSON.stringify({
          fact_id: timingFact.fact_id,
          source_turn_id: timingFact.source_turn_id,
          fact_roles: timingFact.fact_roles,
          related_dir_ids: timingFact.related_dir_ids,
        });
        timingFact.statement = mixedRaw;
        const store = createD2OfflineStore(mutated);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: mutated.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => collected.now,
        });
        const liveAsr = (store.load().intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === mixedTurn,
        );
        const liveTiming = (store.load().decision_context?.reality_facts ?? []).find(
          (row) => row.fact_id === timingFact.fact_id,
        );
        const liveStakes = (store.load().decision_context?.reality_facts ?? []).find(
          (row) => row.fact_id === collected.stakes_fact_id,
        );
        const rebuilt = await handoff.buildSummary(store.load());
        const commitsBeforeConfirm = store.state.commits;
        const issued = rebuilt.ok ? handoff.nextClickActionId() : null;
        const confirmed = rebuilt.ok
          ? await handoff.confirmLatestSummary({
              event: d2ConfirmEvent({
                sessionId: mutated.session_id,
                reviewId: rebuilt.review.review_id,
                reviewRevision: rebuilt.review.review_revision,
                actionId: issued ?? "",
                now: collected.now,
              }),
            })
          : null;
        const after = store.load();
        const afterTiming = (after.decision_context?.reality_facts ?? []).find(
          (row) => row.fact_id === timingFact.fact_id,
        );
        const detail = {
          ...precondition,
          asr_preserved: JSON.stringify(liveAsr) === asrBefore,
          stakes_preserved: JSON.stringify(liveStakes) === stakesBefore,
          timing_identity_preserved:
            JSON.stringify({
              fact_id: liveTiming?.fact_id,
              source_turn_id: liveTiming?.source_turn_id,
              fact_roles: liveTiming?.fact_roles,
              related_dir_ids: liveTiming?.related_dir_ids,
            }) === timingIdentityBefore,
          mutated_timing_statement: afterTiming?.statement ?? liveTiming?.statement ?? null,
          rebuild_ok: rebuilt.ok,
          rebuild_reason: rebuilt.ok ? null : rebuilt.reason,
          issued,
          confirm_ok: confirmed?.ok ?? false,
          confirm_reason: confirmed && !confirmed.ok ? confirmed.reason : confirmed?.ok ? null : "rebuild_skipped_confirm",
          events: (after.confirmation_events ?? []).length,
          status: after.decision_context?.status ?? null,
          confirm_commits: store.state.commits - commitsBeforeConfirm,
        };
        if (!detail.asr_preserved || !detail.stakes_preserved || !detail.timing_identity_preserved) {
          return { status: "FAIL", detail: { ...detail, reason: "mixed_tamper_not_single_variable" } };
        }
        if (!rebuilt.ok) {
          return {
            status: "FAIL",
            detail: { ...detail, reason: "mixed_utterance_rebuild_rejected_before_confirm" },
          };
        }
        if (
          confirmed?.ok ||
          detail.events !== 0 ||
          detail.status !== "draft" ||
          detail.confirm_commits !== 0
        ) {
          return {
            status: "FAIL",
            detail: { ...detail, reason: "mixed_full_utterance_timing_authorized" },
          };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d2_confirm_event_mutated_during_load_rejected", async () => {
        const store = createD2OfflineStore(marcus.session);
        let pauseFirstLoad = false;
        let waitEntered = false;
        let pausedLoadCount = 0;
        let loadSessionCalls = 0;
        let releaseWait: (() => void) | null = null;
        const loadSession = async () => {
          loadSessionCalls += 1;
          if (pauseFirstLoad) {
            pauseFirstLoad = false;
            pausedLoadCount += 1;
            waitEntered = true;
            console.log(
              `D2_CLICK_WAIT_ENTERED ${JSON.stringify({
                wait_entered: true,
                paused_load_count: pausedLoadCount,
                load_session_calls: loadSessionCalls,
              })}`,
            );
            await new Promise<void>((resolve) => {
              releaseWait = resolve;
            });
          }
          return store.load();
        };
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession,
          nowIso: () => marcus.now,
        });
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const issued = handoff.nextClickActionId();
        pauseFirstLoad = true;
        const event = d2ConfirmEvent({
          sessionId: marcus.session.session_id,
          reviewId: built.review.review_id,
          reviewRevision: built.review.review_revision,
          actionId: "unsigned_wait_mutation",
          now: marcus.now,
        });
        const confirmPromise = handoff.confirmLatestSummary({ event });
        const waitStarted = Date.now();
        while (!waitEntered && Date.now() - waitStarted < 5_000) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        if (!waitEntered || !releaseWait) {
          pauseFirstLoad = false;
          releaseWait?.();
          await confirmPromise;
          return {
            status: "FAIL",
            detail: {
              reason: "load_session_wait_not_entered",
              wait_entered: waitEntered,
              paused_load_count: pausedLoadCount,
              load_session_calls: loadSessionCalls,
            },
          };
        }
        event.confirmation_action_id = issued;
        pauseFirstLoad = false;
        releaseWait();
        const mutatedConfirm = await confirmPromise;
        const afterMutation = store.load();
        const commitsAfterMutation = store.state.commits;
        const independentIssued = handoff.nextClickActionId();
        const legalConfirm = await handoff.confirmLatestSummary({
          event: d2ConfirmEvent({
            sessionId: marcus.session.session_id,
            reviewId: built.review.review_id,
            reviewRevision: built.review.review_revision,
            actionId: independentIssued,
            now: marcus.now,
          }),
        });
        const afterLegal = store.load();
        const detail = {
          issued,
          unsigned_before_wait: "unsigned_wait_mutation",
          mutated_action_id: event.confirmation_action_id,
          wait_entered: waitEntered,
          paused_load_count: pausedLoadCount,
          load_session_calls: loadSessionCalls,
          mutated_confirm_ok: mutatedConfirm.ok,
          mutated_confirm_reason: mutatedConfirm.ok ? null : mutatedConfirm.reason,
          events_after_mutation: (afterMutation.confirmation_events ?? []).length,
          status_after_mutation: afterMutation.decision_context?.status ?? null,
          commits_after_mutation: commitsAfterMutation,
          independent_issued: independentIssued,
          legal_confirm_ok: legalConfirm.ok,
          legal_confirm_reason: legalConfirm.ok ? null : legalConfirm.reason,
          events_after_legal: (afterLegal.confirmation_events ?? []).length,
          status_after_legal: afterLegal.decision_context?.status ?? null,
        };
        if (
          mutatedConfirm.ok ||
          detail.mutated_confirm_reason !== "confirm_action_id_unissued" ||
          detail.events_after_mutation !== 0 ||
          detail.status_after_mutation !== "draft" ||
          detail.commits_after_mutation !== 0
        ) {
          return {
            status: "FAIL",
            detail: { ...detail, reason: "mutated_during_load_action_id_authorized" },
          };
        }
        if (!legalConfirm.ok) {
          return {
            status: "FAIL",
            detail: { ...detail, reason: "independent_legal_click_failed" },
          };
        }
        return { status: "PASS", detail };
      }),
    );
  } finally {
    await input.fixture.restoreDi21DateClock();
  }

  const required = [
    "d2_marcus7_click_confirm_freeze",
    "d2_rich3_click_confirm_freeze",
    "d2_budget_blocked_no_button",
    "d2_estimate_blocked_no_button",
    "d2_estimate_not_promoted",
    "d2_natural_language_confirm_zero_auth",
    "d2_opening_correction_then_reclick",
    "d2_ordinary_stakes_correction_then_reclick",
    "d2_tamper_and_stale_click_rejected",
    "d2_double_click_and_persist_fail",
    "d2_supplement_then_reclick",
    "d2_d1_c_mixed_nonequivalent_supplement_rejected",
    "d2_correction_negatives_no_write",
    "d2_unknown_declined_estimate_not_promoted",
    "d2_tamper_binding_and_locator_rejected",
    "d2_call_isolation_zero_primary",
    "d2_b1_past_attempt_displayed_confirmed",
    "d2_b1_supplement_locator_bounded_asr_full",
    "d2_b1_same_text_identity_and_expected_targets",
    "d2_b1_estimate_unknown_unpromoted_in_freezeable",
    "d2_b1_display_tamper_rejected",
    "d2_b2_default_c_isolated_from_d2_volunteered",
    "d2_b3_committed_true_old_draft_rejected",
    "d2_b3_persist_inplace_mutation_rejected",
    "d2_b3_two_controllers_store_competition",
    "d2_b3_edit_during_confirm_rejected",
    "d2_b3_same_version_source_change_rejected",
    "d2_b3_persist_throw_reread_state",
    "d2_b3_action_id_binds_review_revision",
    "d2_b3_cas_without_revision_not_only_dc_version",
    "d2_correction_already_corrected_after_legal_begin",
    "d2_correction_multi_target_after_legal_begin",
    "d2_correction_damaged_source_after_legal_begin",
    "d2_ordinary_fact_body_mismatch_rebuild_rejected",
    "d2_dedicated_supplement_auth_binding_rebuild_rejected",
    "d2_dedicated_correction_target_mismatch_rebuild_rejected",
    "d2_persist_confirmed_constraint_body_only_rejected",
    "d2_cas_asr_locator_only_rejected",
    "d2_unsigned_action_id_rejected",
    "d2_foreign_controller_action_id_rejected",
    "d2_rebuilt_summary_stale_action_id_rejected",
    "d2_mixed_timing_full_utterance_rebuild_rejected",
    "d2_confirm_event_mutated_during_load_rejected",
  ];
  const missingRequired = required.filter((name) => !branches.some((row) => row.name === name));
  const failed = branches.filter((row) => row.status === "FAIL");
  const blocked = branches.filter((row) => row.status === "BLOCKED");
  console.log(
    `D2_ACCEPTANCE_SUMMARY ${JSON.stringify({
      branches,
      failed: failed.map((row) => row.name),
      blocked: blocked.map((row) => row.name),
      missing_required: missingRequired,
    })}`,
  );
  if (failed.length > 0 || blocked.length > 0 || missingRequired.length > 0) {
    process.exitCode = 1;
  }
}

type D3PrepareSuccess = {
  ok: true;
  snapshot: {
    sessionId: string;
    freezeId: string;
    decisionContextVersion: number;
    contentHash: string;
    snapshotSchemaVersion: number;
    reportSchemaVersion: string;
    frozenAt: string;
    decisionContext: NonNullable<POJUSessionState["decision_context"]>;
    binding: { context_id: string; context_version: number; context_hash: string };
  };
  binding: {
    sessionId: string;
    freezeId: string;
    decisionContextVersion: number;
    contentHash: string;
    snapshotSchemaVersion: number;
    reportSchemaVersion: string;
    contextId: string;
  };
  idempotency_key: string;
};

type D3PrepareFailure = { ok: false; reason: string };
type D3PrepareResult = D3PrepareSuccess | D3PrepareFailure;
type D3Handoff = ReturnType<
  typeof import("../lib/poju/decision-intake/light-interview-freeze-handoff").createLightInterviewFreezeHandoff
> & {
  prepareReportHandoff?: () => Promise<D3PrepareResult>;
};

type D3Store = ReturnType<typeof createD2OfflineStore> | ReturnType<typeof createD3SharedRefStore>;

function d3PrepareFn(handoff: D3Handoff): (() => Promise<D3PrepareResult>) | null {
  return typeof handoff.prepareReportHandoff === "function"
    ? () => handoff.prepareReportHandoff!()
    : null;
}

function d3AuthoritySnap(store: D3Store) {
  const session = store.load();
  return {
    commits: store.state.commits,
    events: (session.confirmation_events ?? []).length,
    versions: (session.decision_context_versions ?? []).length,
    jobs: (session.freeze_bound_report_jobs ?? []).length,
    status: session.decision_context?.status ?? null,
    version: session.decision_context?.version ?? null,
    hash: session.decision_context?.content_hash ?? null,
    receipts: (session.dc_freeze_receipts ?? []).length,
  };
}

function d3MatchingFinalVersions(session: POJUSessionState) {
  const dc = session.decision_context;
  if (!dc) return [];
  return (session.decision_context_versions ?? []).filter(
    (row) =>
      row.context_id === dc.context_id &&
      row.version === dc.version &&
      row.status === "final",
  );
}

function d3MissingPrepare(
  detail: Record<string, unknown>,
): { status: "FAIL"; detail: Record<string, unknown> } {
  return {
    status: "FAIL",
    detail: { ...detail, reason: "prepare_report_handoff_missing" },
  };
}

async function d3RealConfirmFreeze(input: {
  session: POJUSessionState;
  now: string;
  store?: D3Store;
  persist?: D3Store["persist"];
  loadSession?: () => POJUSessionState | Promise<POJUSessionState>;
}): Promise<
  | {
      ok: true;
      store: D3Store;
      handoff: D3Handoff;
      built: Extract<
        Awaited<ReturnType<D3Handoff["buildSummary"]>>,
        { ok: true }
      >;
      confirmed: Extract<
        Awaited<ReturnType<D3Handoff["confirmLatestSummary"]>>,
        { ok: true }
      >;
      clickId: string;
    }
  | { ok: false; detail: unknown }
> {
  const handoffMod = await import("../lib/poju/decision-intake/light-interview-freeze-handoff");
  const store = input.store ?? createD2OfflineStore(input.session);
  const handoff = handoffMod.createLightInterviewFreezeHandoff({
    session_id: input.session.session_id,
    persist: input.persist ?? store.persist,
    loadSession: input.loadSession ?? store.load,
    nowIso: () => input.now,
  }) as D3Handoff;
  const built = await handoff.buildSummary(store.load());
  if (!built.ok) return { ok: false, detail: { reason: "d3_summary_rejected", built } };
  const clickId = handoff.nextClickActionId();
  const confirmed = await handoff.confirmLatestSummary({
    event: d2ConfirmEvent({
      sessionId: input.session.session_id,
      reviewId: built.review.review_id,
      reviewRevision: built.review.review_revision,
      actionId: clickId,
      now: input.now,
    }),
  });
  if (!confirmed.ok) {
    return { ok: false, detail: { reason: "d3_d2_confirm_failed", confirmed } };
  }
  if (
    confirmed.freeze.ok !== true ||
    confirmed.freeze.skipped === true ||
    confirmed.session.decision_context?.status !== "final"
  ) {
    return { ok: false, detail: { reason: "d3_d2_freeze_incomplete", confirmed } };
  }
  return { ok: true, store, handoff, built, confirmed, clickId };
}

async function d3LegacyPageFeeds(session: POJUSessionState) {
  const { DECISION_PAGE_IDS } = await import("../lib/llm/pro/delivery/page-feed-matrix");
  const {
    pageReceivesDecisionContextFeed,
    buildDecisionContextPageFeed,
    formatDecisionContextSliceForPage,
  } = await import("../lib/poju/decision-context/dc-page-feed");
  const report = await import("../lib/poju/decision-intake/freeze-bound-report");
  const versions = d3MatchingFinalVersions(session);
  const frozen = versions[0] ?? session.decision_context;
  if (!frozen) {
    return { ok: false as const, reason: "d3_legacy_frozen_missing" };
  }
  const loaded = report.loadAuthoritativeFreeze(session, {
    freezeId: report.freezeIdFromBinding({
      context_id: frozen.context_id,
      context_version: frozen.version,
      context_hash: frozen.content_hash ?? "",
    }),
    expected_hash: frozen.content_hash ?? "",
  });
  report.verifyFrozenSnapshot(loaded.frozen, loaded.binding);
  const snapshot = report.createFrozenReportSnapshot({
    sessionId: session.session_id,
    frozen: loaded.frozen,
    binding: loaded.binding,
  });
  const binding = report.reportBindingFromSnapshot(snapshot);
  const pages = DECISION_PAGE_IDS.map((pageId) => {
    const receives = pageReceivesDecisionContextFeed(pageId);
    return {
      pageId,
      receives,
      feed: receives ? buildDecisionContextPageFeed(loaded.frozen, pageId) : null,
      formatted: formatDecisionContextSliceForPage(loaded.frozen, pageId),
    };
  });
  return {
    ok: true as const,
    freezeId: loaded.freezeId,
    binding,
    idempotency_key: report.buildReportIdempotencyKey({
      sessionId: binding.sessionId,
      freezeId: binding.freezeId,
      reportSchemaVersion: binding.reportSchemaVersion,
    }),
    pages,
    snapshot_dc: snapshot.decisionContext,
  };
}

async function d3ComparePageFeeds(input: {
  session: POJUSessionState;
  snapshotDc: NonNullable<POJUSessionState["decision_context"]>;
}) {
  const legacy = await d3LegacyPageFeeds(input.session);
  if (!legacy.ok) return { ok: false as const, reason: legacy.reason };
  const { DECISION_PAGE_IDS } = await import("../lib/llm/pro/delivery/page-feed-matrix");
  const {
    pageReceivesDecisionContextFeed,
    buildDecisionContextPageFeed,
    formatDecisionContextSliceForPage,
  } = await import("../lib/poju/decision-context/dc-page-feed");
  const mismatches: unknown[] = [];
  for (const pageId of DECISION_PAGE_IDS) {
    const legacyPage = legacy.pages.find((row) => row.pageId === pageId);
    const receives = pageReceivesDecisionContextFeed(pageId);
    const feed = receives ? buildDecisionContextPageFeed(input.snapshotDc, pageId) : null;
    const formatted = formatDecisionContextSliceForPage(input.snapshotDc, pageId);
    if (
      !legacyPage ||
      legacyPage.receives !== receives ||
      JSON.stringify(legacyPage.feed) !== JSON.stringify(feed) ||
      legacyPage.formatted !== formatted
    ) {
      mismatches.push({
        pageId,
        legacy_receives: legacyPage?.receives ?? null,
        d3_receives: receives,
        formatted_equal: legacyPage?.formatted === formatted,
      });
    }
  }
  const formal = ["01", "02", "04", "05", "06", "08"];
  const formalOk = formal.every((pageId) =>
    legacy.pages.some((row) => row.pageId === pageId && row.receives && row.formatted.length > 0),
  );
  const appendixOk = ["03", "07"].every((pageId) =>
    legacy.pages.some((row) => row.pageId === pageId && row.receives === false && row.formatted === ""),
  );
  return {
    ok: mismatches.length === 0 && formalOk && appendixOk,
    mismatches,
    formal_ok: formalOk,
    appendix_ok: appendixOk,
    page_ids: [...DECISION_PAGE_IDS],
    freezeId: legacy.freezeId,
    binding: legacy.binding,
  };
}

function d3SnapEqual(
  before: ReturnType<typeof d3AuthoritySnap>,
  after: ReturnType<typeof d3AuthoritySnap>,
): boolean {
  return JSON.stringify(before) === JSON.stringify(after);
}

function d3SnapshotOmitsChatAuthority(snapshot: D3PrepareSuccess["snapshot"]): boolean {
  const snapshotKeys = Object.keys(snapshot);
  const dcKeys = Object.keys(snapshot.decisionContext);
  const forbidden = [
    "messages",
    "intake_answer_sources",
    "confirmation_events",
    "pfa",
    "chart",
    "decision_understanding",
  ];
  return (
    forbidden.every((key) => !snapshotKeys.includes(key) && !dcKeys.includes(key)) &&
    !("raw_user_statement" in snapshot) &&
    !("messages" in snapshot.decisionContext)
  );
}

async function d3ValidatePreparedSuccess(input: {
  store: D3Store;
  prepared: D3PrepareSuccess;
  before: ReturnType<typeof d3AuthoritySnap>;
  expectedEvents?: number | null;
}): Promise<{ ok: true; detail: Record<string, unknown> } | { ok: false; detail: Record<string, unknown> }> {
  const report = await import("../lib/poju/decision-intake/freeze-bound-report");
  const session = input.store.load();
  const after = d3AuthoritySnap(input.store);
  const versions = d3MatchingFinalVersions(session);
  const versionDc = versions[0] ?? null;
  const currentDc = session.decision_context ?? null;
  const pages = currentDc
    ? await d3ComparePageFeeds({
        session,
        snapshotDc: input.prepared.snapshot.decisionContext,
      })
    : { ok: false as const, reason: "dc_missing_after_prepare" };
  const expectedFreezeId =
    currentDc != null ? `${currentDc.context_id}@v${currentDc.version}` : null;
  const expectedKey =
    currentDc != null
      ? report.buildReportIdempotencyKey({
          sessionId: session.session_id,
          freezeId: expectedFreezeId ?? "",
          reportSchemaVersion: report.M22_REPORT_SCHEMA_VERSION,
        })
      : null;
  const detail = {
    version_matches: versions.length,
    snapshot_matches_version:
      versionDc != null &&
      JSON.stringify(input.prepared.snapshot.decisionContext) === JSON.stringify(versionDc),
    snapshot_matches_current:
      currentDc != null &&
      JSON.stringify(input.prepared.snapshot.decisionContext) === JSON.stringify(currentDc),
    version_matches_current:
      versionDc != null && currentDc != null && JSON.stringify(versionDc) === JSON.stringify(currentDc),
    binding: input.prepared.binding,
    snapshot_binding: input.prepared.snapshot.binding,
    idempotency_key: input.prepared.idempotency_key,
    expected_key: expectedKey,
    schema_ok:
      input.prepared.binding.reportSchemaVersion === report.M22_REPORT_SCHEMA_VERSION &&
      input.prepared.binding.snapshotSchemaVersion === report.M22_SNAPSHOT_SCHEMA_VERSION &&
      input.prepared.snapshot.reportSchemaVersion === report.M22_REPORT_SCHEMA_VERSION &&
      input.prepared.snapshot.snapshotSchemaVersion === report.M22_SNAPSHOT_SCHEMA_VERSION,
    hash_ok:
      currentDc != null &&
      input.prepared.binding.contentHash === currentDc.content_hash &&
      input.prepared.snapshot.contentHash === currentDc.content_hash &&
      input.prepared.snapshot.binding.context_hash === currentDc.content_hash,
    identity_ok:
      currentDc != null &&
      input.prepared.binding.sessionId === session.session_id &&
      input.prepared.binding.freezeId === expectedFreezeId &&
      input.prepared.binding.contextId === currentDc.context_id &&
      input.prepared.binding.decisionContextVersion === currentDc.version &&
      input.prepared.snapshot.sessionId === session.session_id &&
      input.prepared.snapshot.freezeId === expectedFreezeId &&
      JSON.stringify(input.prepared.binding) ===
        JSON.stringify(report.reportBindingFromSnapshot(input.prepared.snapshot)) &&
      JSON.stringify(input.prepared.snapshot.binding) ===
        JSON.stringify({
          context_id: currentDc.context_id,
          context_version: currentDc.version,
          context_hash: currentDc.content_hash,
        }),
    omits_chat_authority: d3SnapshotOmitsChatAuthority(input.prepared.snapshot),
    live_asr_retained: (session.intake_answer_sources ?? []).length > 0,
    live_events_retained: after.events === input.before.events && after.events > 0,
    live_messages_retained: (session.messages ?? []).length > 0,
    side_effects_unchanged: d3SnapEqual(input.before, after),
    events: after.events,
    pages,
    before: input.before,
    after,
  };
  if (versions.length !== 1) {
    return { ok: false, detail: { ...detail, reason: "d3_matching_version_not_exactly_one" } };
  }
  if (input.expectedEvents != null && after.events !== input.expectedEvents) {
    return { ok: false, detail: { ...detail, reason: "d3_event_count_mismatch" } };
  }
  if (
    !detail.snapshot_matches_version ||
    !detail.snapshot_matches_current ||
    !detail.version_matches_current ||
    !detail.schema_ok ||
    !detail.hash_ok ||
    !detail.identity_ok ||
    !detail.omits_chat_authority ||
    !detail.live_asr_retained ||
    !detail.live_events_retained ||
    !detail.live_messages_retained ||
    !detail.side_effects_unchanged ||
    input.prepared.idempotency_key !== expectedKey ||
    !pages.ok
  ) {
    return { ok: false, detail: { ...detail, reason: "d3_handoff_inconsistent" } };
  }
  return { ok: true, detail };
}

function d3RejectCallOk(input: {
  prepared: D3PrepareResult | null;
  expectedReason: string;
  before: ReturnType<typeof d3AuthoritySnap>;
  after: ReturnType<typeof d3AuthoritySnap>;
  beforeSession?: POJUSessionState;
  afterSession?: POJUSessionState;
}): boolean {
  return (
    input.prepared != null &&
    input.prepared.ok === false &&
    input.prepared.reason === input.expectedReason &&
    d3SnapEqual(input.before, input.after) &&
    (input.beforeSession == null ||
      input.afterSession == null ||
      JSON.stringify(input.beforeSession) === JSON.stringify(input.afterSession))
  );
}

async function d3AssertRejectPrepare(input: {
  handoff: D3Handoff;
  store: D3Store;
  expectedReason: string;
}): Promise<
  | {
      ok: true;
      prepared: D3PrepareFailure;
      before: ReturnType<typeof d3AuthoritySnap>;
      after: ReturnType<typeof d3AuthoritySnap>;
    }
  | { ok: false; detail: Record<string, unknown> }
> {
  const prepare = d3PrepareFn(input.handoff);
  if (!prepare) {
    return { ok: false, detail: { reason: "prepare_report_handoff_missing" } };
  }
  const beforeSession = d2Clone(input.store.load());
  const before = d3AuthoritySnap(input.store);
  const prepared = await prepare();
  const after = d3AuthoritySnap(input.store);
  const afterSession = input.store.load();
  const reasonOk = !prepared.ok && prepared.reason === input.expectedReason;
  if (
    prepared.ok ||
    !reasonOk ||
    !d3SnapEqual(before, after) ||
    JSON.stringify(beforeSession) !== JSON.stringify(afterSession)
  ) {
    return {
      ok: false,
      detail: {
        prepared,
        expected_reason: input.expectedReason,
        before,
        after,
        session_unchanged: JSON.stringify(beforeSession) === JSON.stringify(afterSession),
        reason: prepared.ok
          ? "d3_reject_authorized"
          : !reasonOk
            ? "d3_reject_reason_mismatch"
            : "d3_reject_wrote_state",
      },
    };
  }
  return { ok: true, prepared, before, after };
}

async function runD3Acceptance(input: {
  fixture: typeof import("./fixtures/di21-light-interview");
  refreshDecisionUnderstanding: typeof import("../lib/poju/decision-intake/understanding-state").refreshDecisionUnderstanding;
}): Promise<void> {
  const { inspectLightInterviewDeliveryReadiness } = await import(
    "../lib/poju/decision-intake/light-interview-delivery-readiness"
  );
  const handoffMod = await import("../lib/poju/decision-intake/light-interview-freeze-handoff");
  const branches: D2BranchResult[] = [];
  const record = (row: D2BranchResult) => {
    branches.push(row);
    console.log(`D3_ACCEPT ${JSON.stringify(row)}`);
  };
  await input.fixture.enableDi21DateClock(input.fixture.DI21_SYNTH_NOW);
  try {
    const marcus = await collectD1FromBootstrap({
      fixture: input.fixture,
      refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
      inspect: inspectLightInterviewDeliveryReadiness,
      sessionId: "sess_r3d3_marcus7",
      volunteeredOpening: true,
    });
    const rich = await collectD1FromBootstrap({
      fixture: input.fixture,
      refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
      inspect: inspectLightInterviewDeliveryReadiness,
      sessionId: "sess_r3d3_rich3",
      volunteeredOpening: true,
      statement: input.fixture.MARCUS_RICH_FIRST ?? input.fixture.MARCUS_PUBLIC_FIRST,
      claims: input.fixture.D1_RICH_OPENING_VOLUNTEERED_CLAIMS,
    });
    const mixed = await collectD2OrdinaryVolunteeredStakesReady({
      fixture: input.fixture,
      refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
      inspect: inspectLightInterviewDeliveryReadiness,
      sessionId: "sess_r3d3_mixed",
    });

    const d3SuccessAfterPrepare = async (inputSuccess: {
      label: string;
      session: POJUSessionState;
      now: string;
      expectedEvents: number | null;
      extra?: (prepared: D3PrepareSuccess, store: D3Store) => Record<string, unknown> | null;
    }) => {
      const frozen = await d3RealConfirmFreeze({
        session: inputSuccess.session,
        now: inputSuccess.now,
      });
      if (!frozen.ok) return { status: "FAIL" as const, detail: frozen.detail };
      const afterD2 = d3AuthoritySnap(frozen.store);
      const versions = d3MatchingFinalVersions(frozen.store.load());
      const legacy = await d3LegacyPageFeeds(frozen.store.load());
      const precondition = {
        label: inputSuccess.label,
        d2_events: afterD2.events,
        d2_status: afterD2.status,
        d2_commits: afterD2.commits,
        version_matches: versions.length,
        freeze_binding: frozen.confirmed.freeze.ok ? frozen.confirmed.freeze.pack?.binding ?? null : null,
        legacy_ok: legacy.ok,
        legacy_freeze_id: legacy.ok ? legacy.freezeId : null,
      };
      if (versions.length !== 1) {
        return { status: "FAIL" as const, detail: { ...precondition, reason: "d3_real_freeze_version_missing" } };
      }
      if (inputSuccess.expectedEvents != null && afterD2.events !== inputSuccess.expectedEvents) {
        return { status: "FAIL" as const, detail: { ...precondition, reason: "d3_event_count_mismatch" } };
      }
      const prepare = d3PrepareFn(frozen.handoff);
      if (!prepare) return d3MissingPrepare(precondition);
      const beforePrepare = d3AuthoritySnap(frozen.store);
      const prepared = await prepare();
      if (!prepared.ok) {
        return { status: "FAIL" as const, detail: { ...precondition, prepared, reason: "d3_handoff_rejected" } };
      }
      const validated = await d3ValidatePreparedSuccess({
        store: frozen.store,
        prepared,
        before: beforePrepare,
        expectedEvents: inputSuccess.expectedEvents,
      });
      const extra = inputSuccess.extra?.(prepared, frozen.store) ?? null;
      if (!validated.ok || extra) {
        return {
          status: "FAIL" as const,
          detail: {
            ...precondition,
            ...validated.detail,
            extra,
            reason: extra ? "d3_success_extra_failed" : validated.ok ? "d3_success_extra_failed" : validated.detail.reason,
          },
        };
      }
      return { status: "PASS" as const, detail: { ...precondition, ...validated.detail, extra } };
    };

    record(
      await runD2Branch("d3_marcus7_report_handoff", async () =>
        d3SuccessAfterPrepare({
          label: "marcus7",
          session: marcus.session,
          now: marcus.now,
          expectedEvents: 12,
        }),
      ),
    );
    record(
      await runD2Branch("d3_rich3_report_handoff", async () =>
        d3SuccessAfterPrepare({
          label: "rich3",
          session: rich.session,
          now: rich.now,
          expectedEvents: 11,
        }),
      ),
    );

    record(
      await runD2Branch("d3_legal_supplement_report_handoff", async () => {
        const supplemented = await d2RunLegalPastAttemptSupplement({
          fixture: input.fixture,
          handoffMod,
          session: marcus.session,
          now: marcus.now,
          sourceTurnId: "sess_r3d3_supplement",
        });
        if (!supplemented.ok) return { status: "FAIL", detail: supplemented.detail };
        const oldHandoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: supplemented.store.persist,
          loadSession: supplemented.store.load,
          nowIso: () => marcus.now,
        }) as D3Handoff;
        const oldBuilt = await oldHandoff.buildSummary(marcus.session);
        const stalePrepare = d3PrepareFn(oldHandoff);
        const beforeStale = d3AuthoritySnap(supplemented.store);
        const staleResult = stalePrepare ? await stalePrepare() : null;
        const afterStale = d3AuthoritySnap(supplemented.store);
        const confirmed = await supplemented.handoff.confirmLatestSummary({
          event: d2ConfirmEvent({
            sessionId: marcus.session.session_id,
            reviewId: supplemented.rebuilt.review.review_id,
            reviewRevision: supplemented.rebuilt.review.review_revision,
            actionId: supplemented.handoff.nextClickActionId(),
            now: marcus.now,
          }),
        });
        if (!confirmed.ok) return { status: "FAIL", detail: { reason: "d3_supplement_confirm_failed", confirmed } };
        const locator = supplemented.asr.interpretation?.writes?.[0]?.locators?.[0];
        const precondition = {
          written_statement: supplemented.written.statement,
          quote: supplemented.quote,
          locator_quote: locator?.source_quote ?? null,
          old_built_ok: oldBuilt.ok,
          stale_prepare_missing: stalePrepare == null,
          stale_prepare_ok: staleResult?.ok ?? null,
          stale_before: beforeStale,
          stale_after: afterStale,
          events: (supplemented.store.load().confirmation_events ?? []).length,
        };
        const prepare = d3PrepareFn(supplemented.handoff as D3Handoff);
        if (!prepare) return d3MissingPrepare(precondition);
        if (
          !staleResult ||
          staleResult.ok ||
          staleResult.reason !== "report_handoff_unconfirmed" ||
          !d3SnapEqual(beforeStale, afterStale)
        ) {
          return { status: "FAIL", detail: { ...precondition, staleResult, reason: "old_summary_handoff_accepted" } };
        }
        const beforePrepare = d3AuthoritySnap(supplemented.store);
        const prepared = await prepare();
        if (!prepared.ok) return { status: "FAIL", detail: { ...precondition, prepared, reason: "d3_handoff_rejected" } };
        const validated = await d3ValidatePreparedSuccess({
          store: supplemented.store,
          prepared,
          before: beforePrepare,
        });
        const snapFact = prepared.snapshot.decisionContext.reality_facts.find(
          (row) => row.fact_id === supplemented.written.fact_id,
        );
        const liveAsr = (supplemented.store.load().intake_answer_sources ?? []).find(
          (row) => row.source_turn_id === "sess_r3d3_supplement",
        );
        const detail = {
          ...precondition,
          ...validated.detail,
          snap_statement: snapFact?.statement ?? null,
          snap_confirmed: snapFact?.user_confirmed ?? null,
          snap_roles: snapFact?.fact_roles ?? [],
          snap_source: snapFact?.source_turn_id ?? null,
          asr_locator: liveAsr?.interpretation?.writes?.[0]?.locators?.[0]?.source_quote ?? null,
        };
        if (!validated.ok) {
          return { status: "FAIL", detail: { ...detail, reason: validated.detail.reason } };
        }
        if (
          snapFact?.statement !== supplemented.quote ||
          snapFact.user_confirmed !== true ||
          snapFact.source_turn_id !== "sess_r3d3_supplement" ||
          !(snapFact.fact_roles ?? []).includes("past_attempt") ||
          liveAsr?.interpretation?.writes?.[0]?.locators?.[0]?.source_quote !== supplemented.quote
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "supplement_handoff_evidence_lost" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d3_legal_correction_report_handoff", async () => {
        const openingOutcome = (marcus.session.decision_context?.reality_facts ?? []).find(
          (row) => row.source_stage === "opening" && (row.fact_roles ?? []).includes("desired_outcome"),
        );
        if (!openingOutcome) return { status: "FAIL", detail: { reason: "opening_desired_outcome_missing" } };
        const store = createD2OfflineStore(marcus.session);
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        }) as D3Handoff;
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const began = await handoff.beginUpdate(store.load());
        const statement = "Correction: I now want a path that keeps a stable income first.";
        const quote = "keeps a stable income first";
        const inbound = input.fixture.appendUserAuthoredMessage(store.load(), {
          statement,
          sourceTurnId: "sess_r3d3_corr_outcome",
          timestamp: marcus.now,
        });
        const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
        const updated = began.ok
          ? await handoff.completeUpdate({
              session: inbound,
              statement,
              source_turn_id: "sess_r3d3_corr_outcome",
              locale: "en",
              operation_id: began.operation_id,
              interpret: ({ request }) =>
                input.fixture.syntheticLightSpecialOutput({
                  request,
                  statement,
                  locale: "en",
                  classification: "correction",
                  protectionKind: "valid_correction",
                  changes: [
                    {
                      kind: "reality_fact",
                      source_quote: quote,
                      source_start: offsets.source_start,
                      source_end: offsets.source_end,
                      role_code_hint: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                      certainty: "explicit",
                      text: quote,
                    },
                  ],
                  correction: {
                    target_fact_id: openingOutcome.fact_id,
                    role_code: "v1/dir/DIR-DEF-OUTCOME/role/desired_outcome",
                  },
                }),
            })
          : null;
        const written = (store.load().decision_context?.reality_facts ?? []).find((row) =>
          (row.corrects_fact_ids ?? []).includes(openingOutcome.fact_id),
        );
        const rebuilt = await handoff.buildSummary(store.load());
        if (!began.ok || !updated?.ok || !written || !rebuilt.ok) {
          return { status: "FAIL", detail: { reason: "d3_correction_rebuild_failed", written: Boolean(written) } };
        }
        const confirmed = await handoff.confirmLatestSummary({
          event: d2ConfirmEvent({
            sessionId: marcus.session.session_id,
            reviewId: rebuilt.review.review_id,
            reviewRevision: rebuilt.review.review_revision,
            actionId: handoff.nextClickActionId(),
            now: marcus.now,
          }),
        });
        if (!confirmed.ok) return { status: "FAIL", detail: { reason: "d3_correction_confirm_failed", confirmed } };
        const precondition = {
          old_fact_id: openingOutcome.fact_id,
          new_fact_id: written.fact_id,
          events: (store.load().confirmation_events ?? []).length,
        };
        const prepare = d3PrepareFn(handoff);
        if (!prepare) return d3MissingPrepare(precondition);
        const beforePrepare = d3AuthoritySnap(store);
        const prepared = await prepare();
        if (!prepared.ok) return { status: "FAIL", detail: { ...precondition, prepared, reason: "d3_handoff_rejected" } };
        const validated = await d3ValidatePreparedSuccess({
          store,
          prepared,
          before: beforePrepare,
        });
        const oldFact = prepared.snapshot.decisionContext.reality_facts.find(
          (row) => row.fact_id === openingOutcome.fact_id,
        );
        const newFact = prepared.snapshot.decisionContext.reality_facts.find(
          (row) => row.fact_id === written.fact_id,
        );
        const detail = {
          ...precondition,
          ...validated.detail,
          old_confirmed: oldFact?.user_confirmed ?? null,
          old_status: oldFact?.status ?? null,
          old_source: oldFact?.source_turn_id ?? null,
          new_confirmed: newFact?.user_confirmed ?? null,
          new_roles: newFact?.fact_roles ?? [],
          new_source: newFact?.source_turn_id ?? null,
          new_corrects: newFact?.corrects_fact_ids ?? [],
        };
        if (!validated.ok) {
          return { status: "FAIL", detail: { ...detail, reason: validated.detail.reason } };
        }
        if (
          !oldFact ||
          oldFact.user_confirmed === true ||
          oldFact.status === "confirmed" ||
          newFact?.user_confirmed !== true ||
          newFact.source_turn_id !== "sess_r3d3_corr_outcome" ||
          !(newFact.fact_roles ?? []).includes("desired_outcome") ||
          JSON.stringify(newFact.corrects_fact_ids ?? []) !== JSON.stringify([openingOutcome.fact_id])
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "correction_handoff_identity_lost" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d3_estimate_unpromoted_report_handoff", async () => {
        const supplemented = await d2RunLegalPastAttemptSupplement({
          fixture: input.fixture,
          handoffMod,
          session: marcus.session,
          now: marcus.now,
          sourceTurnId: "sess_r3d3_estimate",
          certainty: "estimated",
        });
        if (!supplemented.ok) return { status: "FAIL", detail: supplemented.detail };
        const confirmed = await supplemented.handoff.confirmLatestSummary({
          event: d2ConfirmEvent({
            sessionId: marcus.session.session_id,
            reviewId: supplemented.rebuilt.review.review_id,
            reviewRevision: supplemented.rebuilt.review.review_revision,
            actionId: supplemented.handoff.nextClickActionId(),
            now: marcus.now,
          }),
        });
        if (!confirmed.ok) return { status: "FAIL", detail: { reason: "d3_estimate_confirm_failed", confirmed } };
        const estimate = (supplemented.store.load().decision_context?.reality_facts ?? []).find(
          (row) => row.fact_id === supplemented.written.fact_id,
        );
        const precondition = {
          estimate_status: estimate?.status ?? null,
          estimate_level: estimate?.verification_level ?? null,
          estimate_confirmed: estimate?.user_confirmed ?? null,
        };
        if (estimate?.verification_level !== "user_estimate" || estimate.user_confirmed === true) {
          return { status: "FAIL", detail: { ...precondition, reason: "d3_estimate_precondition_failed" } };
        }
        const prepare = d3PrepareFn(supplemented.handoff as D3Handoff);
        if (!prepare) return d3MissingPrepare(precondition);
        const beforePrepare = d3AuthoritySnap(supplemented.store);
        const prepared = await prepare();
        if (!prepared.ok) return { status: "FAIL", detail: { ...precondition, prepared, reason: "d3_handoff_rejected" } };
        const validated = await d3ValidatePreparedSuccess({
          store: supplemented.store,
          prepared,
          before: beforePrepare,
        });
        const snap = prepared.snapshot.decisionContext.reality_facts.find(
          (row) => row.fact_id === supplemented.written.fact_id,
        );
        const promoted = prepared.snapshot.decisionContext.reality_facts.filter(
          (row) =>
            row.verification_level === "user_estimate" &&
            (row.status === "confirmed" || row.user_confirmed === true),
        );
        const page01 = await import("../lib/poju/decision-context/dc-page-feed").then((mod) =>
          mod.buildDecisionContextPageFeed(prepared.snapshot.decisionContext, "01"),
        );
        const estimateInConfirmed = page01.confirmed_facts.some(
          (row) => row.fact_id === supplemented.written.fact_id,
        );
        const estimateInUnverified = page01.unverified_or_estimate_facts.some(
          (row) => row.fact_id === supplemented.written.fact_id,
        );
        const detail = {
          ...precondition,
          ...validated.detail,
          snap_status: snap?.status ?? null,
          snap_level: snap?.verification_level ?? null,
          snap_source: snap?.source_turn_id ?? null,
          snap_roles: snap?.fact_roles ?? [],
          promoted: promoted.map((row) => row.fact_id),
          estimate_in_confirmed: estimateInConfirmed,
          estimate_in_unverified: estimateInUnverified,
        };
        if (!validated.ok) {
          return { status: "FAIL", detail: { ...detail, reason: validated.detail.reason } };
        }
        if (
          snap?.status !== "unverified" ||
          snap.verification_level !== "user_estimate" ||
          snap.user_confirmed === true ||
          snap.source_turn_id !== "sess_r3d3_estimate" ||
          !(snap.fact_roles ?? []).includes("past_attempt") ||
          promoted.length > 0 ||
          estimateInConfirmed ||
          !estimateInUnverified
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "estimate_promoted_in_handoff" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d3_mixed_timing_stakes_report_handoff", async () => {
        if ("error" in mixed) return { status: "FAIL", detail: mixed };
        const timing = (mixed.session.decision_context?.reality_facts ?? []).find(
          (row) =>
            row.source_turn_id === mixed.stakes_source_turn_id &&
            (row.fact_roles ?? []).includes(TIMING_ROLE),
        );
        const stakes = (mixed.session.decision_context?.reality_facts ?? []).find(
          (row) => row.fact_id === mixed.stakes_fact_id,
        );
        const frozen = await d3RealConfirmFreeze({ session: mixed.session, now: mixed.now });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        const precondition = {
          timing_statement: timing?.statement ?? null,
          stakes_statement: stakes?.statement ?? null,
          timing_source: timing?.source_turn_id ?? null,
          stakes_source: stakes?.source_turn_id ?? null,
        };
        if (timing?.statement !== "expires on March 15" || stakes?.statement !== STAKES_VOLUNTEERED_QUOTE) {
          return { status: "FAIL", detail: { ...precondition, reason: "mixed_precondition_failed" } };
        }
        const prepare = d3PrepareFn(frozen.handoff);
        if (!prepare) return d3MissingPrepare(precondition);
        const beforePrepare = d3AuthoritySnap(frozen.store);
        const prepared = await prepare();
        if (!prepared.ok) return { status: "FAIL", detail: { ...precondition, prepared, reason: "d3_handoff_rejected" } };
        const validated = await d3ValidatePreparedSuccess({
          store: frozen.store,
          prepared,
          before: beforePrepare,
        });
        const snapTiming = prepared.snapshot.decisionContext.reality_facts.find((row) => row.fact_id === timing.fact_id);
        const snapStakes = prepared.snapshot.decisionContext.reality_facts.find((row) => row.fact_id === stakes.fact_id);
        const detail = {
          ...precondition,
          ...validated.detail,
          snap_timing: snapTiming?.statement ?? null,
          snap_stakes: snapStakes?.statement ?? null,
          snap_timing_roles: snapTiming?.fact_roles ?? [],
          snap_stakes_roles: snapStakes?.fact_roles ?? [],
          snap_timing_source: snapTiming?.source_turn_id ?? null,
          snap_stakes_source: snapStakes?.source_turn_id ?? null,
        };
        if (!validated.ok) {
          return { status: "FAIL", detail: { ...detail, reason: validated.detail.reason } };
        }
        if (
          snapTiming?.statement !== "expires on March 15" ||
          snapStakes?.statement !== STAKES_VOLUNTEERED_QUOTE ||
          !(snapTiming.fact_roles ?? []).includes(TIMING_ROLE) ||
          !(snapStakes.fact_roles ?? []).includes("stakes") ||
          snapTiming.source_turn_id !== mixed.stakes_source_turn_id ||
          snapStakes.source_turn_id !== mixed.stakes_source_turn_id
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "mixed_handoff_bodies_lost" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d3_repeat_prepare_same_binding", async () => {
        const frozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        const afterD2 = d3AuthoritySnap(frozen.store);
        const prepare = d3PrepareFn(frozen.handoff);
        if (!prepare) return d3MissingPrepare(afterD2);
        const first = await prepare();
        const second = await prepare();
        if (!first.ok || !second.ok) {
          return { status: "FAIL", detail: { first, second, reason: "repeat_prepare_not_idempotent" } };
        }
        const firstValidated = await d3ValidatePreparedSuccess({
          store: frozen.store,
          prepared: first,
          before: afterD2,
          expectedEvents: 12,
        });
        const secondValidated = await d3ValidatePreparedSuccess({
          store: frozen.store,
          prepared: second,
          before: afterD2,
          expectedEvents: 12,
        });
        const after = d3AuthoritySnap(frozen.store);
        const detail = { firstValidated, secondValidated, afterD2, after };
        if (
          !firstValidated.ok ||
          !secondValidated.ok ||
          JSON.stringify(first.binding) !== JSON.stringify(second.binding) ||
          JSON.stringify(first.snapshot.decisionContext) !== JSON.stringify(second.snapshot.decisionContext) ||
          first.idempotency_key !== second.idempotency_key ||
          !d3SnapEqual(after, afterD2)
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "repeat_prepare_not_idempotent" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d3_concurrent_prepare_immutable", async () => {
        const frozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        const afterD2 = d3AuthoritySnap(frozen.store);
        const prepare = d3PrepareFn(frozen.handoff);
        if (!prepare) return d3MissingPrepare(afterD2);
        const [left, right] = await Promise.all([prepare(), prepare()]);
        if (!left.ok || !right.ok) {
          return { status: "FAIL", detail: { left, right, reason: "concurrent_prepare_diverged" } };
        }
        const leftValidated = await d3ValidatePreparedSuccess({
          store: frozen.store,
          prepared: left,
          before: afterD2,
          expectedEvents: 12,
        });
        const rightValidated = await d3ValidatePreparedSuccess({
          store: frozen.store,
          prepared: right,
          before: afterD2,
          expectedEvents: 12,
        });
        const after = d3AuthoritySnap(frozen.store);
        const detail = { leftValidated, rightValidated, afterD2, after };
        if (
          !leftValidated.ok ||
          !rightValidated.ok ||
          JSON.stringify(left.binding) !== JSON.stringify(right.binding) ||
          JSON.stringify(left.snapshot.decisionContext) !== JSON.stringify(right.snapshot.decisionContext) ||
          left.idempotency_key !== right.idempotency_key ||
          !d3SnapEqual(after, afterD2)
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "concurrent_prepare_diverged" } };
        }
        return { status: "PASS", detail };
      }),
    );

    const d3RejectAfter = async (inputReject: {
      setup: () => Promise<
        | {
            ok: true;
            handoff: D3Handoff;
            store: D3Store;
            expectedReason: string;
            precondition: Record<string, unknown>;
          }
        | { ok: false; detail: unknown }
      >;
    }) => {
      const setup = await inputReject.setup();
      if (!setup.ok) return { status: "FAIL" as const, detail: setup.detail };
      const rejected = await d3AssertRejectPrepare({
        handoff: setup.handoff,
        store: setup.store,
        expectedReason: setup.expectedReason,
      });
      if (!rejected.ok) {
        return { status: "FAIL" as const, detail: { ...setup.precondition, ...rejected.detail } };
      }
      return {
        status: "PASS" as const,
        detail: {
          ...setup.precondition,
          prepared_ok: false,
          prepared_reason: rejected.prepared.reason,
          before: rejected.before,
          after: rejected.after,
        },
      };
    };

    record(
      await runD2Branch("d3_unclicked_handoff_rejected", async () =>
        d3RejectAfter({
          setup: async () => {
            const store = createD2OfflineStore(marcus.session);
            const handoff = handoffMod.createLightInterviewFreezeHandoff({
              session_id: marcus.session.session_id,
              persist: store.persist,
              loadSession: store.load,
              nowIso: () => marcus.now,
            }) as D3Handoff;
            const built = await handoff.buildSummary(store.load());
            if (!built.ok) return { ok: false, detail: built };
            return {
              ok: true,
              handoff,
              store,
              expectedReason: "report_handoff_unconfirmed",
              precondition: { built_ok: true, events: (store.load().confirmation_events ?? []).length },
            };
          },
        }),
      ),
    );

    record(
      await runD2Branch("d3_natural_language_handoff_rejected", async () =>
        d3RejectAfter({
          setup: async () => {
            const store = createD2OfflineStore(marcus.session);
            const handoff = handoffMod.createLightInterviewFreezeHandoff({
              session_id: marcus.session.session_id,
              persist: store.persist,
              loadSession: store.load,
              nowIso: () => marcus.now,
            }) as D3Handoff;
            const built = await handoff.buildSummary(store.load());
            if (!built.ok) return { ok: false, detail: built };
            const rejected = handoff.rejectNaturalLanguageConfirm(store.load(), "Confirm and generate the report");
            return {
              ok: true,
              handoff,
              store,
              expectedReason: "report_handoff_unconfirmed",
              precondition: { nl_reason: rejected.reason, events: rejected.confirmation_event_count },
            };
          },
        }),
      ),
    );

    record(
      await runD2Branch("d3_stale_or_foreign_handoff_rejected", async () => {
        const frozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        const foreign = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: frozen.store.persist,
          loadSession: frozen.store.load,
          nowIso: () => marcus.now,
        }) as D3Handoff;
        const foreignRejected = await d3AssertRejectPrepare({
          handoff: foreign,
          store: frozen.store,
          expectedReason: "report_handoff_unconfirmed",
        });
        if (!foreignRejected.ok) {
          return { status: "FAIL", detail: { ...foreignRejected.detail, reason: "foreign_controller_handoff_accepted" } };
        }
        const staleStore = createD2OfflineStore(marcus.session);
        const staleHandoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: staleStore.persist,
          loadSession: staleStore.load,
          nowIso: () => marcus.now,
        }) as D3Handoff;
        const staleBuilt = await staleHandoff.buildSummary(staleStore.load());
        if (!staleBuilt.ok) return { status: "FAIL", detail: staleBuilt };
        const staleRejected = await d3AssertRejectPrepare({
          handoff: staleHandoff,
          store: staleStore,
          expectedReason: "report_handoff_unconfirmed",
        });
        if (!staleRejected.ok) {
          return { status: "FAIL", detail: { ...staleRejected.detail, reason: "old_summary_handoff_accepted" } };
        }
        const actionStore = createD2OfflineStore(marcus.session);
        const actionHandoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: actionStore.persist,
          loadSession: actionStore.load,
          nowIso: () => marcus.now,
        }) as D3Handoff;
        const actionBuilt = await actionHandoff.buildSummary(actionStore.load());
        if (!actionBuilt.ok) return { status: "FAIL", detail: actionBuilt };
        const issuedStale = actionHandoff.nextClickActionId();
        const reviewMod = await import("../lib/poju/decision-intake/light-interview-final-review");
        const refs = reviewMod.buildFinalReviewEditReferences({
          session: actionBuilt.session,
          review: actionBuilt.review,
          d1Authenticated: true,
        });
        const pastAttemptRefs = refs.filter(
          (row) =>
            row.kind === "open_need" &&
            row.dir_id === "DIR-PAST-ATTEMPTS" &&
            row.fact_role === "past_attempt" &&
            row.role_code === "v1/dir/DIR-PAST-ATTEMPTS/role/past_attempt" &&
            row.need_id === "need:dc:DIR-PAST-ATTEMPTS",
        );
        if (pastAttemptRefs.length !== 1) {
          return { status: "FAIL", detail: { reason: "past_attempt_open_need_missing", refs } };
        }
        const began = await actionHandoff.beginUpdate(actionStore.load());
        if (!began.ok) return { status: "FAIL", detail: { reason: "stale_action_begin_rejected", began } };
        const statement =
          "I reviewed the written Austin offer and asked my manager for a written promotion timeline.";
        const quote = "reviewed the written Austin offer";
        const inbound = input.fixture.appendUserAuthoredMessage(actionStore.load(), {
          statement,
          sourceTurnId: "sess_r3d3_stale_action",
          timestamp: marcus.now,
        });
        const offsets = input.fixture.quoteOffsetsAgainstTrimmed(statement, quote);
        const updated = await actionHandoff.completeUpdate({
          session: inbound,
          statement,
          source_turn_id: "sess_r3d3_stale_action",
          locale: "en",
          operation_id: began.operation_id,
          interpret: ({ request }) =>
            input.fixture.syntheticLightSpecialOutput({
              request,
              statement,
              locale: "en",
              classification: "supplement",
              askMode: "no_ask",
              changes: [
                {
                  kind: "reality_fact",
                  source_quote: quote,
                  source_start: offsets.source_start,
                  source_end: offsets.source_end,
                  role_code_hint: pastAttemptRefs[0]!.role_code,
                  certainty: "explicit",
                  text: quote,
                },
              ],
            }),
        });
        const rebuilt = await actionHandoff.buildSummary(actionStore.load());
        if (!updated.ok || !rebuilt.ok) {
          return {
            status: "FAIL",
            detail: {
              reason: "stale_action_rebuild_failed",
              updated_ok: updated.ok,
              rebuilt_ok: rebuilt.ok,
            },
          };
        }
        if (
          rebuilt.review.review_id === actionBuilt.review.review_id &&
          rebuilt.review.review_revision === actionBuilt.review.review_revision
        ) {
          return {
            status: "FAIL",
            detail: {
              reason: "stale_action_review_unchanged",
              old_review_id: actionBuilt.review.review_id,
              old_revision: actionBuilt.review.review_revision,
            },
          };
        }
        const staleConfirm = await actionHandoff.confirmLatestSummary({
          event: d2ConfirmEvent({
            sessionId: marcus.session.session_id,
            reviewId: rebuilt.review.review_id,
            reviewRevision: rebuilt.review.review_revision,
            actionId: issuedStale,
            now: marcus.now,
          }),
        });
        if (staleConfirm.ok || staleConfirm.reason !== "confirm_action_id_unissued") {
          return {
            status: "FAIL",
            detail: { staleConfirm, issuedStale, reason: "stale_action_confirm_accepted" },
          };
        }
        const staleActionRejected = await d3AssertRejectPrepare({
          handoff: actionHandoff,
          store: actionStore,
          expectedReason: "report_handoff_unconfirmed",
        });
        if (!staleActionRejected.ok) {
          return {
            status: "FAIL",
            detail: { ...staleActionRejected.detail, reason: "stale_action_handoff_accepted" },
          };
        }
        return {
          status: "PASS",
          detail: {
            foreign: foreignRejected,
            old_summary: staleRejected,
            stale_action: {
              issued: issuedStale,
              old_review_id: actionBuilt.review.review_id,
              new_review_id: rebuilt.review.review_id,
              old_revision: actionBuilt.review.review_revision,
              new_revision: rebuilt.review.review_revision,
              confirm_reason: staleConfirm.reason,
              ...staleActionRejected,
            },
          },
        };
      }),
    );

    record(
      await runD2Branch("d3_cas_or_receipt_failure_handoff_rejected", async () => {
        const store = createD2OfflineStore(marcus.session);
        store.state.failNext = true;
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        }) as D3Handoff;
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const confirmed = await handoff.confirmLatestSummary({
          event: d2ConfirmEvent({
            sessionId: marcus.session.session_id,
            reviewId: built.review.review_id,
            reviewRevision: built.review.review_revision,
            actionId: handoff.nextClickActionId(),
            now: marcus.now,
          }),
        });
        if (confirmed.ok || confirmed.reason !== "persist_failed") {
          return {
            status: "FAIL",
            detail: {
              confirm_ok: confirmed.ok,
              confirm_reason: confirmed.ok ? null : confirmed.reason,
              reason: "cas_failure_handoff_accepted",
            },
          };
        }
        const casRejected = await d3AssertRejectPrepare({
          handoff,
          store,
          expectedReason: "report_handoff_unconfirmed",
        });
        if (!casRejected.ok) {
          return { status: "FAIL", detail: { ...casRejected.detail, reason: "cas_failure_handoff_accepted" } };
        }
        const receiptStore = createD2OfflineStore(marcus.session);
        const receiptPersist = async (
          previous: POJUSessionState,
          next: POJUSessionState,
          key: string,
          expected?: { context_id: string; context_version: number; session_revision?: number },
        ) => {
          if (next.decision_context) next.decision_context.content_hash = "tampered_freeze_hash";
          return receiptStore.persist(previous, next, key, expected);
        };
        const receiptHandoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: receiptPersist,
          loadSession: receiptStore.load,
          nowIso: () => marcus.now,
        }) as D3Handoff;
        const receiptBuilt = await receiptHandoff.buildSummary(receiptStore.load());
        const receiptConfirmed = receiptBuilt.ok
          ? await receiptHandoff.confirmLatestSummary({
              event: d2ConfirmEvent({
                sessionId: marcus.session.session_id,
                reviewId: receiptBuilt.review.review_id,
                reviewRevision: receiptBuilt.review.review_revision,
                actionId: receiptHandoff.nextClickActionId(),
                now: marcus.now,
              }),
            })
          : null;
        if (
          !receiptBuilt.ok ||
          !receiptConfirmed ||
          receiptConfirmed.ok ||
          receiptConfirmed.reason !== "persist_receipt_hash_mismatch"
        ) {
          return {
            status: "FAIL",
            detail: {
              receipt_built_ok: receiptBuilt.ok,
              receipt_confirm_ok: receiptConfirmed?.ok ?? false,
              receipt_confirm_reason: receiptConfirmed && !receiptConfirmed.ok ? receiptConfirmed.reason : null,
              reason: "receipt_mismatch_handoff_accepted",
            },
          };
        }
        const receiptRejected = await d3AssertRejectPrepare({
          handoff: receiptHandoff,
          store: receiptStore,
          expectedReason: "persist_uncertain",
        });
        if (!receiptRejected.ok) {
          return { status: "FAIL", detail: { ...receiptRejected.detail, reason: "receipt_mismatch_handoff_accepted" } };
        }
        return {
          status: "PASS",
          detail: {
            cas: casRejected,
            receipt: receiptRejected,
            receipt_confirm_reason: receiptConfirmed.reason,
          },
        };
      }),
    );

    record(
      await runD2Branch("d3_injected_foreign_final_session_rejected", async () => {
        const owner = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        const foreign = await d3RealConfirmFreeze({ session: rich.session, now: rich.now });
        if (!owner.ok) return { status: "FAIL", detail: owner.detail };
        if (!foreign.ok) return { status: "FAIL", detail: foreign.detail };
        owner.store.state.current = d2Clone(foreign.store.load());
        const injected = owner.store.load();
        if (injected.session_id !== rich.session.session_id || injected.decision_context?.status !== "final") {
          return {
            status: "FAIL",
            detail: {
              injected_session: injected.session_id,
              injected_status: injected.decision_context?.status ?? null,
              reason: "foreign_inject_precondition_failed",
            },
          };
        }
        const rejected = await d3AssertRejectPrepare({
          handoff: owner.handoff,
          store: owner.store,
          expectedReason: "session_mismatch",
        });
        if (!rejected.ok) {
          return { status: "FAIL", detail: { ...rejected.detail, reason: "foreign_final_session_accepted" } };
        }
        return { status: "PASS", detail: rejected };
      }),
    );

    record(
      await runD2Branch("d3_draft_or_superseded_handoff_rejected", async () => {
        const frozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        const live = frozen.store.load();
        if (!live.decision_context) return { status: "FAIL", detail: { reason: "dc_missing_after_freeze" } };
        live.decision_context.status = "superseded";
        frozen.store.state.current = live;
        const supersededRejected = await d3AssertRejectPrepare({
          handoff: frozen.handoff,
          store: frozen.store,
          expectedReason: "dc_superseded",
        });
        if (!supersededRejected.ok) {
          return { status: "FAIL", detail: { ...supersededRejected.detail, reason: "superseded_handoff_accepted" } };
        }
        const draftFrozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!draftFrozen.ok) return { status: "FAIL", detail: draftFrozen.detail };
        const draftLive = draftFrozen.store.load();
        if (!draftLive.decision_context) return { status: "FAIL", detail: { reason: "dc_missing_after_freeze" } };
        draftLive.decision_context.status = "draft";
        draftFrozen.store.state.current = draftLive;
        const draftRejected = await d3AssertRejectPrepare({
          handoff: draftFrozen.handoff,
          store: draftFrozen.store,
          expectedReason: "dc_not_final",
        });
        if (!draftRejected.ok) {
          return { status: "FAIL", detail: { ...draftRejected.detail, reason: "draft_handoff_accepted" } };
        }
        return { status: "PASS", detail: { superseded: supersededRejected, draft: draftRejected } };
      }),
    );

    record(
      await runD2Branch("d3_missing_freeze_version_rejected", async () => {
        const frozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        const live = frozen.store.load();
        const currentFinal = live.decision_context?.status === "final";
        live.decision_context_versions = [];
        frozen.store.state.current = live;
        if (!currentFinal || (frozen.store.load().decision_context_versions ?? []).length !== 0) {
          return { status: "FAIL", detail: { current_final: currentFinal, reason: "missing_version_precondition_failed" } };
        }
        const rejected = await d3AssertRejectPrepare({
          handoff: frozen.handoff,
          store: frozen.store,
          expectedReason: "freeze_version_missing",
        });
        if (!rejected.ok) {
          return { status: "FAIL", detail: { ...rejected.detail, reason: "missing_version_fell_back_to_current_final" } };
        }
        return { status: "PASS", detail: rejected };
      }),
    );

    record(
      await runD2Branch("d3_duplicate_freeze_version_rejected", async () => {
        const frozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        const live = frozen.store.load();
        const match = d3MatchingFinalVersions(live)[0];
        if (!match) return { status: "FAIL", detail: { reason: "d3_real_freeze_version_missing" } };
        live.decision_context_versions = [...(live.decision_context_versions ?? []), d2Clone(match)];
        frozen.store.state.current = live;
        const rejected = await d3AssertRejectPrepare({
          handoff: frozen.handoff,
          store: frozen.store,
          expectedReason: "freeze_version_duplicate",
        });
        if (!rejected.ok) {
          return { status: "FAIL", detail: { ...rejected.detail, reason: "duplicate_version_accepted" } };
        }
        return { status: "PASS", detail: rejected };
      }),
    );

    record(
      await runD2Branch("d3_binding_identity_mismatch_rejected", async () => {
        const frozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        const live = frozen.store.load();
        if (!live.decision_context) return { status: "FAIL", detail: { reason: "dc_missing_after_freeze" } };
        live.decision_context.content_hash = `${live.decision_context.content_hash}-mismatch`;
        frozen.store.state.current = live;
        const hashRejected = await d3AssertRejectPrepare({
          handoff: frozen.handoff,
          store: frozen.store,
          expectedReason: "freeze_hash_mismatch",
        });
        if (!hashRejected.ok) {
          return { status: "FAIL", detail: { ...hashRejected.detail, reason: "hash_mismatch_accepted" } };
        }
        const contextFrozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        const versionFrozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!contextFrozen.ok) return { status: "FAIL", detail: contextFrozen.detail };
        if (!versionFrozen.ok) return { status: "FAIL", detail: versionFrozen.detail };
        const contextLive = contextFrozen.store.load();
        const versionLive = versionFrozen.store.load();
        if (!contextLive.decision_context || !versionLive.decision_context) {
          return { status: "FAIL", detail: { reason: "dc_missing_after_freeze" } };
        }
        contextLive.decision_context.context_id = `${contextLive.decision_context.context_id}-mismatch`;
        versionLive.decision_context.version = (versionLive.decision_context.version ?? 0) + 1;
        contextFrozen.store.state.current = contextLive;
        versionFrozen.store.state.current = versionLive;
        const contextRejected = await d3AssertRejectPrepare({
          handoff: contextFrozen.handoff,
          store: contextFrozen.store,
          expectedReason: "freeze_context_mismatch",
        });
        if (!contextRejected.ok) {
          return { status: "FAIL", detail: { ...contextRejected.detail, reason: "context_mismatch_accepted" } };
        }
        const versionRejected = await d3AssertRejectPrepare({
          handoff: versionFrozen.handoff,
          store: versionFrozen.store,
          expectedReason: "freeze_version_mismatch",
        });
        if (!versionRejected.ok) {
          return { status: "FAIL", detail: { ...versionRejected.detail, reason: "version_mismatch_accepted" } };
        }
        return {
          status: "PASS",
          detail: { hash: hashRejected, context: contextRejected, version: versionRejected },
        };
      }),
    );

    record(
      await runD2Branch("d3_version_snapshot_fact_body_only_rejected", async () => {
        const frozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        const live = frozen.store.load();
        const version = d3MatchingFinalVersions(live)[0];
        const fact = version?.reality_facts[0];
        if (!version || !fact) return { status: "FAIL", detail: { reason: "version_fact_missing" } };
        const originalHash = version.content_hash;
        fact.statement = `${fact.statement} version-fact-body`;
        version.content_hash = originalHash;
        frozen.store.state.current = live;
        const rejected = await d3AssertRejectPrepare({
          handoff: frozen.handoff,
          store: frozen.store,
          expectedReason: "freeze_snapshot_mismatch",
        });
        if (!rejected.ok) {
          return { status: "FAIL", detail: { ...rejected.detail, mutated: fact.statement, reason: "version_fact_body_accepted" } };
        }
        return { status: "PASS", detail: { ...rejected, hash_kept: originalHash } };
      }),
    );

    record(
      await runD2Branch("d3_version_snapshot_constraint_body_only_rejected", async () => {
        const frozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        const live = frozen.store.load();
        const version = d3MatchingFinalVersions(live)[0];
        const constraint = version?.constraints[0];
        if (!version || !constraint) return { status: "FAIL", detail: { reason: "version_constraint_missing" } };
        const originalHash = version.content_hash;
        constraint.statement = `${constraint.statement} version-constraint-body`;
        version.content_hash = originalHash;
        frozen.store.state.current = live;
        const rejected = await d3AssertRejectPrepare({
          handoff: frozen.handoff,
          store: frozen.store,
          expectedReason: "freeze_snapshot_mismatch",
        });
        if (!rejected.ok) {
          return {
            status: "FAIL",
            detail: { ...rejected.detail, mutated: constraint.statement, reason: "version_constraint_body_accepted" },
          };
        }
        return { status: "PASS", detail: { ...rejected, hash_kept: originalHash } };
      }),
    );

    record(
      await runD2Branch("d3_event_or_asr_locator_only_rejected", async () => {
        const frozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        const live = frozen.store.load();
        const versionBefore = live.decision_context?.version ?? null;
        const hashBefore = live.decision_context?.content_hash ?? null;
        const locator = (live.intake_answer_sources ?? [])
          .flatMap((row) => row.interpretation?.writes ?? [])
          .flatMap((write) => write.locators ?? [])[0];
        if (!locator || typeof locator.located_start !== "number") {
          return { status: "FAIL", detail: { reason: "asr_locator_missing" } };
        }
        locator.located_start += 1;
        frozen.store.state.current = live;
        if (
          frozen.store.load().decision_context?.version !== versionBefore ||
          frozen.store.load().decision_context?.content_hash !== hashBefore
        ) {
          return { status: "FAIL", detail: { reason: "asr_locator_mutated_dc_identity" } };
        }
        const asrRejected = await d3AssertRejectPrepare({
          handoff: frozen.handoff,
          store: frozen.store,
          expectedReason: "asr_source_mismatch",
        });
        if (!asrRejected.ok) {
          return { status: "FAIL", detail: { ...asrRejected.detail, reason: "asr_locator_change_accepted" } };
        }
        const eventFrozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!eventFrozen.ok) return { status: "FAIL", detail: eventFrozen.detail };
        const eventLive = eventFrozen.store.load();
        const firstEvent = (eventLive.confirmation_events ?? [])[0];
        if (!firstEvent) return { status: "FAIL", detail: { reason: "confirmation_event_missing" } };
        const eventVersionBefore = eventLive.decision_context?.version ?? null;
        const eventHashBefore = eventLive.decision_context?.content_hash ?? null;
        firstEvent.confirmed_at = "1970-01-01T00:00:00.000Z";
        eventFrozen.store.state.current = eventLive;
        if (
          eventFrozen.store.load().decision_context?.version !== eventVersionBefore ||
          eventFrozen.store.load().decision_context?.content_hash !== eventHashBefore
        ) {
          return { status: "FAIL", detail: { reason: "confirmation_event_mutated_dc_identity" } };
        }
        const eventRejected = await d3AssertRejectPrepare({
          handoff: eventFrozen.handoff,
          store: eventFrozen.store,
          expectedReason: "confirmation_events_mismatch",
        });
        if (!eventRejected.ok) {
          return { status: "FAIL", detail: { ...eventRejected.detail, reason: "confirmation_event_change_accepted" } };
        }
        return { status: "PASS", detail: { asr: asrRejected, event: eventRejected } };
      }),
    );

    record(
      await runD2Branch("d3_mutated_d2_success_object_preserves_handoff", async () => {
        const frozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        const beforeSession = d2Clone(frozen.store.load());
        const before = d3AuthoritySnap(frozen.store);
        const returnedBefore = d2Clone(frozen.confirmed);
        if (frozen.confirmed.session.decision_context) {
          frozen.confirmed.session.decision_context.status = "draft";
        }
        const firstEvent = frozen.confirmed.confirmation_events[0];
        if (firstEvent) firstEvent.confirmed_at = "1970-01-01T00:00:00.000Z";
        const afterMutationSession = d2Clone(frozen.store.load());
        const afterMutation = d3AuthoritySnap(frozen.store);
        const prepare = d3PrepareFn(frozen.handoff);
        if (!prepare) return d3MissingPrepare({ mutated_return_status: frozen.confirmed.session.decision_context?.status ?? null });
        const prepared = await prepare();
        if (!prepared.ok) return { status: "FAIL", detail: { prepared, reason: "d3_handoff_rejected" } };
        const validated = await d3ValidatePreparedSuccess({
          store: frozen.store,
          prepared,
          before,
        });
        const after = d3AuthoritySnap(frozen.store);
        const detail = {
          returned_mutated: JSON.stringify(returnedBefore) !== JSON.stringify(frozen.confirmed),
          live_unchanged_after_mutation: JSON.stringify(beforeSession) === JSON.stringify(afterMutationSession),
          counters_unchanged: d3SnapEqual(before, afterMutation) && d3SnapEqual(before, after),
          live_status: frozen.store.load().decision_context?.status ?? null,
          validated,
        };
        if (
          !detail.returned_mutated ||
          !detail.live_unchanged_after_mutation ||
          !detail.counters_unchanged ||
          after.status !== "final" ||
          !validated.ok
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "mutated_d2_success_changed_authority" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d3_snapshot_nested_mutation_preserves_handoff", async () => {
        const frozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        const beforeSession = d2Clone(frozen.store.load());
        const before = d3AuthoritySnap(frozen.store);
        const prepare = d3PrepareFn(frozen.handoff);
        if (!prepare) return d3MissingPrepare(before);
        const first = await prepare();
        if (!first.ok) return { status: "FAIL", detail: { first, reason: "d3_handoff_rejected" } };
        const firstValidated = await d3ValidatePreparedSuccess({
          store: frozen.store,
          prepared: first,
          before,
        });
        if (!firstValidated.ok) {
          return { status: "FAIL", detail: { ...firstValidated.detail, reason: firstValidated.detail.reason } };
        }
        const firstBeforeMutation = d2Clone(first);
        try {
          first.snapshot.decisionContext.reality_facts[0]!.statement = "mutated nested snapshot";
        } catch {
          // Frozen snapshots may throw; authority must remain unchanged either way.
        }
        try {
          (first as { idempotency_key: string }).idempotency_key = "mutated-idempotency-key";
        } catch {
          // Outer success object may be frozen.
        }
        try {
          (first.binding as { contentHash: string }).contentHash = "mutated-content-hash";
        } catch {
          // Independent binding may be frozen.
        }
        try {
          (first.binding as { freezeId: string }).freezeId = "mutated-freeze-id";
        } catch {
          // Independent binding may be frozen.
        }
        const firstAfterMutationEqual = JSON.stringify(firstBeforeMutation) === JSON.stringify(first);
        const second = await prepare();
        if (!second.ok) return { status: "FAIL", detail: { second, reason: "d3_handoff_rejected" } };
        const secondValidated = await d3ValidatePreparedSuccess({
          store: frozen.store,
          prepared: second,
          before,
        });
        const after = d3AuthoritySnap(frozen.store);
        const detail = {
          first_unchanged_after_mutation: firstAfterMutationEqual,
          second_matches_original:
            JSON.stringify(second.binding) === JSON.stringify(firstBeforeMutation.binding) &&
            JSON.stringify(second.snapshot.decisionContext) ===
              JSON.stringify(firstBeforeMutation.snapshot.decisionContext) &&
            second.idempotency_key === firstBeforeMutation.idempotency_key,
          live_unchanged: JSON.stringify(beforeSession) === JSON.stringify(frozen.store.load()),
          counters_unchanged: d3SnapEqual(before, after),
          firstValidated,
          secondValidated,
        };
        if (
          !secondValidated.ok ||
          !detail.first_unchanged_after_mutation ||
          !detail.second_matches_original ||
          !detail.live_unchanged ||
          !detail.counters_unchanged
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "snapshot_mutation_changed_authority" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d3_load_session_failure_rejected", async () => {
        let failLoad = false;
        const store = createD2OfflineStore(marcus.session);
        const frozen = await d3RealConfirmFreeze({
          session: marcus.session,
          now: marcus.now,
          store,
          persist: store.persist,
          loadSession: () => {
            if (failLoad) throw new Error("d3_load_session_failed");
            return store.load();
          },
        });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        failLoad = true;
        const rejected = await d3AssertRejectPrepare({
          handoff: frozen.handoff,
          store,
          expectedReason: "report_handoff_load_failed:d3_load_session_failed",
        });
        failLoad = false;
        if (!rejected.ok) {
          return { status: "FAIL", detail: { ...rejected.detail, reason: "load_failure_handoff_accepted" } };
        }
        return { status: "PASS", detail: rejected };
      }),
    );

    record(
      await runD2Branch("d3_page_feed_legacy_contract", async () => {
        const frozen = await d3RealConfirmFreeze({ session: marcus.session, now: marcus.now });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        const legacy = await d3LegacyPageFeeds(frozen.store.load());
        const { DECISION_PAGE_IDS } = await import("../lib/llm/pro/delivery/page-feed-matrix");
        const precondition = {
          page_ids: [...DECISION_PAGE_IDS],
          legacy_ok: legacy.ok,
          legacy_pages: legacy.ok
            ? legacy.pages.map((row) => ({
                pageId: row.pageId,
                receives: row.receives,
                formatted_len: row.formatted.length,
              }))
            : null,
        };
        if (!legacy.ok || DECISION_PAGE_IDS.length !== 8) {
          return { status: "FAIL", detail: { ...precondition, reason: "legacy_page_contract_unavailable" } };
        }
        const prepare = d3PrepareFn(frozen.handoff);
        if (!prepare) return d3MissingPrepare(precondition);
        const beforePrepare = d3AuthoritySnap(frozen.store);
        const prepared = await prepare();
        if (!prepared.ok) return { status: "FAIL", detail: { ...precondition, prepared, reason: "d3_handoff_rejected" } };
        const validated = await d3ValidatePreparedSuccess({
          store: frozen.store,
          prepared,
          before: beforePrepare,
        });
        if (!validated.ok) {
          return { status: "FAIL", detail: { ...precondition, ...validated.detail, reason: validated.detail.reason } };
        }
        return { status: "PASS", detail: { ...precondition, ...validated.detail } };
      }),
    );

    record(
      await runD2Branch("d3_post_persist_user_message_body_handoff_rejected", async () => {
        const store = createD2OfflineStore(marcus.session);
        const draft = d2Clone(marcus.session);
        let mutation: Record<string, unknown> | null = null;
        const persist = async (
          previous: POJUSessionState,
          next: POJUSessionState,
          key: string,
          expected?: {
            context_id: string;
            context_version: number;
            session_revision?: number;
            session_id?: string;
            evidence_fingerprint?: string;
          },
        ) => {
          const result = await store.persist(previous, next, key, expected);
          if (!result.committed || mutation) return result;
          const live = store.state.current;
          const target = (live.messages ?? []).find(
            (row) => row.role === "user" && !row.is_rejected && String(row.content ?? "").trim().length > 0,
          );
          if (!target) {
            mutation = { reason: "valid_user_message_missing" };
            return result;
          }
          const before = {
            message_id: target.client_id ?? null,
            message_body: String(target.content ?? ""),
            asr: JSON.stringify(live.intake_answer_sources ?? []),
            events: JSON.stringify(live.confirmation_events ?? []),
            dc: JSON.stringify(live.decision_context ?? null),
            versions: JSON.stringify(live.decision_context_versions ?? []),
            hash: live.decision_context?.content_hash ?? null,
            version: live.decision_context?.version ?? null,
            status: live.decision_context?.status ?? null,
          };
          target.content = `${before.message_body} post-persist-body-mutation`;
          const afterLive = store.state.current;
          const afterTarget = (afterLive.messages ?? []).find(
            (row) => row.role === "user" && (row.client_id ?? null) === before.message_id,
          );
          mutation = {
            ...before,
            mutated_body: afterTarget?.content ?? null,
            asr_unchanged: JSON.stringify(afterLive.intake_answer_sources ?? []) === before.asr,
            events_unchanged: JSON.stringify(afterLive.confirmation_events ?? []) === before.events,
            dc_unchanged: JSON.stringify(afterLive.decision_context ?? null) === before.dc,
            versions_unchanged: JSON.stringify(afterLive.decision_context_versions ?? []) === before.versions,
            hash_unchanged: (afterLive.decision_context?.content_hash ?? null) === before.hash,
            version_unchanged: (afterLive.decision_context?.version ?? null) === before.version,
            status_final: afterLive.decision_context?.status === "final",
            message_id_kept: (afterTarget?.client_id ?? null) === before.message_id,
          };
          return result;
        };
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist,
          loadSession: store.load,
          nowIso: () => marcus.now,
        }) as D3Handoff;
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const confirmed = await handoff.confirmLatestSummary({
          event: d2ConfirmEvent({
            sessionId: marcus.session.session_id,
            reviewId: built.review.review_id,
            reviewRevision: built.review.review_revision,
            actionId: handoff.nextClickActionId(),
            now: marcus.now,
          }),
        });
        if (!mutation || mutation.reason === "valid_user_message_missing") {
          return { status: "FAIL", detail: { mutation, draft_status: draft.decision_context?.status ?? null, reason: "post_persist_message_precondition_failed" } };
        }
        if (
          mutation.asr_unchanged !== true ||
          mutation.events_unchanged !== true ||
          mutation.dc_unchanged !== true ||
          mutation.versions_unchanged !== true ||
          mutation.hash_unchanged !== true ||
          mutation.version_unchanged !== true ||
          mutation.status_final !== true ||
          mutation.message_id_kept !== true ||
          mutation.mutated_body === mutation.message_body
        ) {
          return { status: "FAIL", detail: { mutation, reason: "post_persist_message_precondition_failed" } };
        }
        const prepare = d3PrepareFn(handoff);
        if (!prepare) {
          return d3MissingPrepare({
            confirm_ok: confirmed.ok,
            confirm_reason: confirmed.ok ? null : confirmed.reason,
            mutation,
          });
        }
        const beforePrepare = d3AuthoritySnap(store);
        const prepared = await prepare();
        const afterPrepare = d3AuthoritySnap(store);
        const live = store.load();
        const detail = {
          confirm_ok: confirmed.ok,
          confirm_reason: confirmed.ok ? null : confirmed.reason,
          prepared_ok: prepared.ok,
          prepared_reason: prepared.ok ? null : prepared.reason,
          live_status: live.decision_context?.status ?? null,
          live_hash: live.decision_context?.content_hash ?? null,
          mutation,
          beforePrepare,
          afterPrepare,
        };
        if (prepared.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "post_persist_message_body_handoff_accepted" } };
        }
        if (live.decision_context?.status !== "final") {
          return { status: "FAIL", detail: { ...detail, reason: "post_persist_message_final_lost" } };
        }
        if (!d3SnapEqual(beforePrepare, afterPrepare)) {
          return { status: "FAIL", detail: { ...detail, reason: "post_persist_message_handoff_wrote_state" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d3_shared_load_ref_d2_success_mutation_preserves_handoff", async () => {
        const store = createD3SharedRefStore(marcus.session);
        const frozen = await d3RealConfirmFreeze({
          session: marcus.session,
          now: marcus.now,
          store,
          persist: store.persist,
          loadSession: store.load,
        });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        const loaded = store.load();
        const sharedLoad = store.load();
        if (loaded !== sharedLoad) {
          return { status: "FAIL", detail: { reason: "shared_load_ref_precondition_failed" } };
        }
        const beforeSession = d2Clone(store.load());
        const before = d3AuthoritySnap(store);
        const eventsBefore = d2Clone(store.load().confirmation_events ?? []);
        const firstEvent = frozen.confirmed.confirmation_events[0];
        if (!firstEvent) return { status: "FAIL", detail: { reason: "confirmation_event_missing" } };
        firstEvent.confirmed_at = "1970-01-01T00:00:00.000Z";
        if (frozen.confirmed.session.confirmation_events?.[0]) {
          frozen.confirmed.session.confirmation_events[0].confirmed_at = "1970-01-01T00:00:00.000Z";
        }
        const eventsAfterMutation = d2Clone(store.load().confirmation_events ?? []);
        const afterMutation = d3AuthoritySnap(store);
        const prepare = d3PrepareFn(frozen.handoff);
        if (!prepare) return d3MissingPrepare(before);
        const prepared = await prepare();
        if (!prepared.ok) {
          return {
            status: "FAIL",
            detail: {
              prepared,
              events_before: eventsBefore,
              events_after_mutation: eventsAfterMutation,
              reason: "shared_ref_mutation_blocked_handoff",
            },
          };
        }
        const validated = await d3ValidatePreparedSuccess({
          store,
          prepared,
          before,
        });
        const detail = {
          shared_ref: loaded === sharedLoad,
          returned_event_mutated: firstEvent.confirmed_at === "1970-01-01T00:00:00.000Z",
          authority_events_unchanged: JSON.stringify(eventsBefore) === JSON.stringify(eventsAfterMutation),
          live_unchanged_after_mutation: JSON.stringify(beforeSession) === JSON.stringify(d2Clone(store.load())),
          counters_unchanged: d3SnapEqual(before, afterMutation),
          validated,
        };
        if (
          !detail.returned_event_mutated ||
          !detail.authority_events_unchanged ||
          !detail.live_unchanged_after_mutation ||
          !detail.counters_unchanged ||
          !validated.ok
        ) {
          return { status: "FAIL", detail: { ...detail, reason: "shared_ref_d2_success_changed_authority" } };
        }
        return { status: "PASS", detail };
      }),
    );

    record(
      await runD2Branch("d3_prepare_load_wait_old_draft_rebuild_rejected", async () => {
        const store = createD2OfflineStore(marcus.session);
        const draft = d2Clone(marcus.session);
        let pauseFirstD3Load = false;
        let waitEntered = false;
        let pausedLoadCount = 0;
        let releaseWait: (() => void) | null = null;
        const loadSession = async () => {
          if (pauseFirstD3Load) {
            pauseFirstD3Load = false;
            pausedLoadCount += 1;
            waitEntered = true;
            console.log(
              `D3_PREPARE_WAIT_ENTERED ${JSON.stringify({
                wait_entered: true,
                paused_load_count: pausedLoadCount,
              })}`,
            );
            await new Promise<void>((resolve) => {
              releaseWait = resolve;
            });
          }
          return store.load();
        };
        const frozen = await d3RealConfirmFreeze({
          session: marcus.session,
          now: marcus.now,
          store,
          persist: store.persist,
          loadSession,
        });
        if (!frozen.ok) return { status: "FAIL", detail: frozen.detail };
        if (draft.decision_context?.status !== "draft") {
          return { status: "FAIL", detail: { reason: "old_draft_precondition_failed", status: draft.decision_context?.status ?? null } };
        }
        const prepare = d3PrepareFn(frozen.handoff);
        if (!prepare) return d3MissingPrepare({ draft_status: draft.decision_context.status });
        const before = d3AuthoritySnap(store);
        pauseFirstD3Load = true;
        const preparePromise = prepare();
        const waitStarted = Date.now();
        while (!waitEntered && Date.now() - waitStarted < 5_000) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        if (!waitEntered || !releaseWait) {
          pauseFirstD3Load = false;
          releaseWait?.();
          await preparePromise;
          return {
            status: "FAIL",
            detail: {
              reason: "load_session_wait_not_entered",
              wait_entered: waitEntered,
              paused_load_count: pausedLoadCount,
            },
          };
        }
        const rebuilt = await frozen.handoff.buildSummary(draft);
        const reconsumed = await frozen.handoff.confirmLatestSummary({
          event: d2ConfirmEvent({
            sessionId: marcus.session.session_id,
            reviewId: frozen.built.review.review_id,
            reviewRevision: frozen.built.review.review_revision,
            actionId: frozen.clickId,
            now: marcus.now,
          }),
        });
        releaseWait();
        const prepared = await preparePromise;
        const after = d3AuthoritySnap(store);
        const detail = {
          rebuilt_ok: rebuilt.ok,
          rebuilt_reason: rebuilt.ok ? null : rebuilt.reason,
          reconsumed_ok: reconsumed.ok,
          reconsumed_reason: reconsumed.ok ? null : reconsumed.reason,
          prepared_ok: prepared.ok,
          prepared_reason: prepared.ok ? null : prepared.reason,
          before,
          after,
        };
        if (rebuilt.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "old_draft_rebuild_cleared_or_reopened" } };
        }
        if (reconsumed.ok || reconsumed.reason !== "confirm_already_consumed") {
          return { status: "FAIL", detail: { ...detail, reason: "confirm_consume_semantics_lost" } };
        }
        if (!prepared.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "wait_rebuild_lost_handoff_authority" } };
        }
        const validated = await d3ValidatePreparedSuccess({
          store,
          prepared,
          before,
        });
        if (!validated.ok || !d3SnapEqual(before, after)) {
          return { status: "FAIL", detail: { ...detail, validated, reason: "wait_rebuild_changed_authority" } };
        }
        return { status: "PASS", detail: { ...detail, validated } };
      }),
    );

    record(
      await runD2Branch("d3_delayed_old_draft_rebuild_after_confirm_rejected", async () => {
        const store = createD2OfflineStore(marcus.session);
        const draft = d2Clone(marcus.session);
        let pauseNextLoad = false;
        let waitEntered = false;
        let pausedLoadCount = 0;
        let capturedDraft: POJUSessionState | null = null;
        let releaseWait: (() => void) | null = null;
        const loadSession = async () => {
          if (pauseNextLoad) {
            pauseNextLoad = false;
            pausedLoadCount += 1;
            capturedDraft = d2Clone(draft);
            waitEntered = true;
            console.log(
              `D3_DELAYED_REBUILD_WAIT_ENTERED ${JSON.stringify({
                wait_entered: true,
                paused_load_count: pausedLoadCount,
                captured_status: capturedDraft.decision_context?.status ?? null,
              })}`,
            );
            await new Promise<void>((resolve) => {
              releaseWait = resolve;
            });
            return d2Clone(capturedDraft);
          }
          return store.load();
        };
        const handoff = handoffMod.createLightInterviewFreezeHandoff({
          session_id: marcus.session.session_id,
          persist: store.persist,
          loadSession,
          nowIso: () => marcus.now,
        }) as D3Handoff;
        if (draft.decision_context?.status !== "draft") {
          return { status: "FAIL", detail: { reason: "old_draft_precondition_failed", status: draft.decision_context?.status ?? null } };
        }
        const built = await handoff.buildSummary(store.load());
        if (!built.ok) return { status: "FAIL", detail: built };
        const clickId = handoff.nextClickActionId();
        pauseNextLoad = true;
        const rebuildPromise = handoff.buildSummary();
        const waitStarted = Date.now();
        while (!waitEntered && Date.now() - waitStarted < 5_000) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        if (!waitEntered || !releaseWait || !capturedDraft) {
          pauseNextLoad = false;
          releaseWait?.();
          const rebuiltEarly = await rebuildPromise;
          return {
            status: "FAIL",
            detail: {
              reason: "load_session_wait_not_entered",
              wait_entered: waitEntered,
              paused_load_count: pausedLoadCount,
              rebuiltEarly,
            },
          };
        }
        const confirmed = await handoff.confirmLatestSummary({
          event: d2ConfirmEvent({
            sessionId: marcus.session.session_id,
            reviewId: built.review.review_id,
            reviewRevision: built.review.review_revision,
            actionId: clickId,
            now: marcus.now,
          }),
        });
        const afterConfirm = d3AuthoritySnap(store);
        const confirmBinding =
          confirmed.ok && confirmed.freeze.ok ? confirmed.freeze.pack?.binding ?? null : null;
        releaseWait();
        const rebuilt = await rebuildPromise;
        const afterRebuild = d3AuthoritySnap(store);
        if (!confirmed.ok) {
          return {
            status: "FAIL",
            detail: {
              confirmed,
              rebuilt_ok: rebuilt.ok,
              afterConfirm,
              reason: "legal_confirm_failed_before_delayed_rebuild",
            },
          };
        }
        if (
          confirmed.freeze.ok !== true ||
          confirmed.freeze.skipped === true ||
          confirmed.session.decision_context?.status !== "final" ||
          afterConfirm.events !== 12 ||
          afterConfirm.commits !== 1 ||
          afterConfirm.status !== "final"
        ) {
          return {
            status: "FAIL",
            detail: {
              confirm_ok: confirmed.ok,
              freeze_ok: confirmed.freeze.ok,
              events: afterConfirm.events,
              commits: afterConfirm.commits,
              status: afterConfirm.status,
              reason: "legal_confirm_precondition_failed",
            },
          };
        }
        const reconsumed = await handoff.confirmLatestSummary({
          event: d2ConfirmEvent({
            sessionId: marcus.session.session_id,
            reviewId: built.review.review_id,
            reviewRevision: built.review.review_revision,
            actionId: clickId,
            now: marcus.now,
          }),
        });
        const prepare = d3PrepareFn(handoff);
        if (!prepare) {
          return d3MissingPrepare({
            rebuilt_ok: rebuilt.ok,
            events: afterConfirm.events,
            commits: afterConfirm.commits,
          });
        }
        const prepared = await prepare();
        const afterPrepare = d3AuthoritySnap(store);
        const live = store.load();
        const detail = {
          captured_status: capturedDraft.decision_context?.status ?? null,
          confirm_ok: confirmed.ok,
          events: afterConfirm.events,
          commits: afterConfirm.commits,
          rebuilt_ok: rebuilt.ok,
          rebuilt_reason: rebuilt.ok ? null : rebuilt.reason,
          reconsumed_ok: reconsumed.ok,
          reconsumed_reason: reconsumed.ok ? null : reconsumed.reason,
          prepared_ok: prepared.ok,
          prepared_reason: prepared.ok ? null : prepared.reason,
          confirm_binding: confirmBinding,
          afterConfirm,
          afterRebuild,
          afterPrepare,
          live_hash: live.decision_context?.content_hash ?? null,
          live_version: live.decision_context?.version ?? null,
        };
        if (rebuilt.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "delayed_rebuild_overwrote_confirmed_state" } };
        }
        if (reconsumed.ok || reconsumed.reason !== "confirm_already_consumed") {
          return { status: "FAIL", detail: { ...detail, reason: "confirm_consume_semantics_lost" } };
        }
        if (!prepared.ok) {
          return { status: "FAIL", detail: { ...detail, reason: "delayed_rebuild_lost_handoff_authority" } };
        }
        const validated = await d3ValidatePreparedSuccess({
          store,
          prepared,
          before: afterConfirm,
          expectedEvents: 12,
        });
        if (
          !validated.ok ||
          !d3SnapEqual(afterConfirm, afterRebuild) ||
          !d3SnapEqual(afterConfirm, afterPrepare) ||
          JSON.stringify(prepared.binding) !==
            JSON.stringify({
              sessionId: marcus.session.session_id,
              freezeId: `${live.decision_context?.context_id}@v${live.decision_context?.version}`,
              decisionContextVersion: live.decision_context?.version,
              contentHash: live.decision_context?.content_hash,
              snapshotSchemaVersion: prepared.binding.snapshotSchemaVersion,
              reportSchemaVersion: prepared.binding.reportSchemaVersion,
              contextId: live.decision_context?.context_id,
            }) ||
          (confirmBinding != null &&
            (confirmBinding.context_id !== live.decision_context?.context_id ||
              confirmBinding.context_version !== live.decision_context?.version ||
              confirmBinding.context_hash !== live.decision_context?.content_hash))
        ) {
          return { status: "FAIL", detail: { ...detail, validated, reason: "delayed_rebuild_changed_freeze_identity" } };
        }
        return { status: "PASS", detail: { ...detail, validated } };
      }),
    );
  } finally {
    await input.fixture.restoreDi21DateClock();
  }

  const required = [
    "d3_marcus7_report_handoff",
    "d3_rich3_report_handoff",
    "d3_legal_supplement_report_handoff",
    "d3_legal_correction_report_handoff",
    "d3_estimate_unpromoted_report_handoff",
    "d3_mixed_timing_stakes_report_handoff",
    "d3_repeat_prepare_same_binding",
    "d3_concurrent_prepare_immutable",
    "d3_unclicked_handoff_rejected",
    "d3_natural_language_handoff_rejected",
    "d3_stale_or_foreign_handoff_rejected",
    "d3_cas_or_receipt_failure_handoff_rejected",
    "d3_injected_foreign_final_session_rejected",
    "d3_draft_or_superseded_handoff_rejected",
    "d3_missing_freeze_version_rejected",
    "d3_duplicate_freeze_version_rejected",
    "d3_binding_identity_mismatch_rejected",
    "d3_version_snapshot_fact_body_only_rejected",
    "d3_version_snapshot_constraint_body_only_rejected",
    "d3_event_or_asr_locator_only_rejected",
    "d3_mutated_d2_success_object_preserves_handoff",
    "d3_snapshot_nested_mutation_preserves_handoff",
    "d3_load_session_failure_rejected",
    "d3_page_feed_legacy_contract",
    "d3_post_persist_user_message_body_handoff_rejected",
    "d3_shared_load_ref_d2_success_mutation_preserves_handoff",
    "d3_prepare_load_wait_old_draft_rebuild_rejected",
    "d3_delayed_old_draft_rebuild_after_confirm_rejected",
  ];
  const missingRequired = required.filter((name) => !branches.some((row) => row.name === name));
  const failed = branches.filter((row) => row.status === "FAIL");
  const blocked = branches.filter((row) => row.status === "BLOCKED");
  console.log(
    `D3_ACCEPTANCE_SUMMARY ${JSON.stringify({
      branches,
      failed: failed.map((row) => row.name),
      blocked: blocked.map((row) => row.name),
      missing_required: missingRequired,
    })}`,
  );
  if (failed.length > 0 || blocked.length > 0 || missingRequired.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  const fallback = emptyGate(
    "sess_r3c_freeze_gate",
    err instanceof Error ? err.message : "main_threw",
  );
  emitGate(fallback);
  console.error(err);
  process.exitCode = 1;
});
