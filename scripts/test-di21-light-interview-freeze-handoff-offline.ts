/**
 * DI21 R3-C freeze-handoff feasibility gate — offline measurement only.
 *
 *   node --import tsx scripts/test-di21-light-interview-freeze-handoff-offline.ts
 *
 * Genuine existing C special-interview collection, legal stop, original
 * evaluateDecisionSufficiency and DIR/NA/role authority. Does not freeze,
 * run old text confirm, generate reports, or write a core freeze-handoff module.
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

const OFFLINE_BLOCK = "di21_light_interview_freeze_handoff_offline_network_blocked";
const GATE_BASE = "7d2601a4ea466b040772f18667dc9b88d4a66bb1";
const GATE_MARKER = "DI21_FREEZE_HANDOFF_FEASIBILITY_GATE";
const TIMING_DIR = "DIR-TIMING-WINDOW";
const TIMING_ROLE = "timing_window";
const TIMING_NEED = "need:dc:DIR-TIMING-WINDOW";
const TIMING_ROLE_CODE = "v1/dir/DIR-TIMING-WINDOW/role/timing_window";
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
    injectOutput: ({ request, statement: openingStatement, locale }) =>
      input.fixture.d1BuildOpeningSyntheticTurn({
        request,
        statement: openingStatement,
        locale,
        volunteeredOpening: input.volunteeredOpening === true,
        claims: input.claims,
        questionOverride: input.questionOverride,
      }),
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
}): Promise<D1CollectResult> {
  const sessionId = input.sessionId;
  const boot = await d1BootstrapSession({
    fixture: input.fixture,
    refreshDecisionUnderstanding: input.refreshDecisionUnderstanding,
    sessionId,
    volunteeredOpening: input.volunteeredOpening === true,
    statement: input.statement,
    claims: input.claims,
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

main().catch((err) => {
  const fallback = emptyGate(
    "sess_r3c_freeze_gate",
    err instanceof Error ? err.message : "main_threw",
  );
  emitGate(fallback);
  console.error(err);
  process.exitCode = 1;
});
