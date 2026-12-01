/**
 * Unit C/D — temporary cloud personal-content lifecycle for report jobs.
 *
 * Running jobs: absolute max 14 days from bind/create (does not extend on read).
 * Completed, unacked: max 7 days from completion.
 * ACK: immediate cleanup via purgeReportPersonalContent (Unit D).
 */

import { randomBytes } from "node:crypto";

import { durableKv, kv, KV_TTL } from "@/lib/kv/client";
import {
  di2AnalysisKey,
  di2CompletedReportKey,
  di2DispatchKey,
  di2PageKey,
} from "./decision-report-store";
import { DECISION_PAGE_IDS } from "@/lib/llm/pro/delivery/page-feed-matrix";

/** Absolute ceiling for an in-flight / unclaimed report job (seconds). */
export const REPORT_JOB_ABSOLUTE_TTL_SECONDS = 60 * 60 * 24 * 14;

/** Completed report personal content retention until ACK (seconds). */
export const REPORT_COMPLETED_UNACKED_TTL_SECONDS = 60 * 60 * 24 * 7;

export type ReportLifecycleState =
  | "running"
  | "completed_unacked"
  | "acked"
  | "expired"
  | "purged";

/**
 * Unit D-R5 — independent Freeze vs Session authority lifecycle stages.
 * ACK retry continues from durable stages; never infer "already clean" from a missing lease alone.
 */
export type AuthorityLifecycleStage = "none" | "registered" | "released" | "purged";

export type AuthorityPurgeProgress = {
  freeze: AuthorityLifecycleStage;
  session: AuthorityLifecycleStage;
};

/** D-R6/R8 — Freeze holder written but Session register / rollback not confirmed. */
export type AuthorityRegisterPartial = {
  job_id: string;
  freeze_id: string;
  at: string;
  reason: string;
  /** D-R8 — unique identity so clear cannot wipe a superseding concurrent marker. */
  token: string;
};

function sameAuthorityRegisterPartial(
  a: AuthorityRegisterPartial,
  b: AuthorityRegisterPartial,
): boolean {
  return (
    a.job_id === b.job_id &&
    a.freeze_id === b.freeze_id &&
    a.at === b.at &&
    a.token === b.token
  );
}

/**
 * D-R12 — lifecycle / marker timestamps.
 * Writers use `Date#toISOString()` (UTC, optional fractional seconds, trailing Z) or
 * RFC3339 numeric offsets. Rejects non-ISO strings and calendar overflow (e.g. Feb 31).
 */
const LIFECYCLE_ISO_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

export function isLifecycleIsoTimestamp(v: unknown): v is string {
  if (typeof v !== "string" || !LIFECYCLE_ISO_RE.test(v)) return false;
  const ms = Date.parse(v);
  if (!Number.isFinite(ms)) return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(v);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const day = Number(m[3]);
  const h = Number(m[4]);
  const mi = Number(m[5]);
  const sec = Number(m[6]);
  if (
    mo < 1 ||
    mo > 12 ||
    day < 1 ||
    day > 31 ||
    h > 23 ||
    mi > 59 ||
    sec > 59
  ) {
    return false;
  }
  const probe = new Date(Date.UTC(y, mo - 1, day, h, mi, sec));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === mo - 1 &&
    probe.getUTCDate() === day &&
    probe.getUTCHours() === h &&
    probe.getUTCMinutes() === mi &&
    probe.getUTCSeconds() === sec
  );
}

function isNullableLifecycleTimestamp(v: unknown): v is string | null {
  return v === null || isLifecycleIsoTimestamp(v);
}

/**
 * D-R9/R12 — parse durable register-partial marker. Missing fields / missing token /
 * invalid `at` / empty reason → corrupt. Callers must fail closed.
 */
export function parseAuthorityRegisterPartial(
  raw: unknown,
): AuthorityRegisterPartial | "corrupt" | null {
  if (raw == null) return null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "corrupt";
  const o = raw as Record<string, unknown>;
  if (
    typeof o.job_id !== "string" ||
    !o.job_id.trim() ||
    typeof o.freeze_id !== "string" ||
    !o.freeze_id.trim() ||
    !isLifecycleIsoTimestamp(o.at) ||
    typeof o.reason !== "string" ||
    !o.reason.trim() ||
    typeof o.token !== "string" ||
    !o.token.trim()
  ) {
    return "corrupt";
  }
  return {
    job_id: o.job_id,
    freeze_id: o.freeze_id,
    at: o.at,
    reason: o.reason,
    token: o.token,
  };
}

export type ReportLifecycleRecord = {
  v: 1;
  job_id: string;
  session_id: string;
  state: ReportLifecycleState;
  created_at: string;
  completed_at: string | null;
  acked_at: string | null;
  absolute_expires_at: string;
  content_expires_at: string | null;
  last_purge_at: string | null;
  pass_charge_ref: string | null;
  /** Bound Freeze for shared authority lifetime (Unit D-R1). */
  freeze_id?: string | null;
  /** D-R5 durable Freeze/Session purge stages for independent ACK resume. */
  authority_purge?: AuthorityPurgeProgress | null;
  /** D-R6 durable half-register marker when Freeze rollback is unconfirmed. */
  authority_register_partial?: AuthorityRegisterPartial | null;
};

export type PurgeKeyOutcome = {
  key: string;
  status: "deleted" | "already_absent" | "failed";
  error?: string;
};

export type PurgePersonalContentResult = {
  ok: boolean;
  outcomes: PurgeKeyOutcome[];
  purged_keys: string[];
  failed_keys: string[];
  lifecycle: ReportLifecycleRecord | null;
  authority: {
    freeze_released: boolean;
    freeze_purged: boolean;
    profile_purged: boolean;
    ledger_purged: boolean;
    shared_freeze_retained: boolean;
    shared_session_retained: boolean;
  };
};

/**
 * Unit D-R3/R4 — Authority lease with drain fence.
 *
 * Last holder exit keeps the lease and opens drain `pending` (reclaimable).
 * Atomic CAS pending → `purging` is the irreversible delete fence: ordinary register
 * must not reclaim, and the draining job may delete Authority only after that commit.
 * Failed Authority deletes leave `purging` intact for ACK retry.
 */
export type AuthorityDrainPhase = "pending" | "purging";

export type AuthorityDrainState = {
  token: string;
  requested_by: string;
  requested_at: string;
  /** pending = reclaimable; purging = delete in progress (not reclaimable). */
  phase: AuthorityDrainPhase;
};

export type FreezeAuthorityLease = {
  v: 2;
  session_id: string;
  freeze_id: string;
  holders: string[];
  drain: AuthorityDrainState | null;
};

export type SessionAuthorityLease = {
  v: 2;
  session_id: string;
  holders: string[];
  drain: AuthorityDrainState | null;
};

/** Legacy D-R1/R2 shape — normalized to v2 on read. */
type LegacyAuthorityJobRefRecord = {
  v: 1;
  session_id: string;
  freeze_id: string;
  job_ids: string[];
};

type LegacySessionJobRefRecord = {
  v: 1;
  session_id: string;
  job_ids: string[];
};

function freezeAuthRefKey(session_id: string, freeze_id: string): string {
  return `poju-di2:auth-ref:${safe(session_id)}:${safe(freeze_id)}`;
}

function sessionJobRefKey(session_id: string): string {
  return `poju-di2:session-jobs:${safe(session_id)}`;
}

export function freezeAuthorityLeaseKey(session_id: string, freeze_id: string): string {
  return freezeAuthRefKey(session_id, freeze_id);
}

export function sessionAuthorityLeaseKey(session_id: string): string {
  return sessionJobRefKey(session_id);
}

function safe(s: string): string {
  return s.replace(/[^a-zA-Z0-9@_.:-]/g, "_");
}

export function reportLifecycleKey(job_id: string): string {
  return `poju-di2:lifecycle:${safe(job_id)}`;
}

function addSecondsIso(iso: string, seconds: number): string {
  return new Date(Date.parse(iso) + seconds * 1000).toISOString();
}

export class ReportLifecycleError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ReportLifecycleError";
    this.code = code;
  }
}

/**
 * Unit D-R10–R12 — three-way lifecycle probe.
 *
 * Distinguishes key absence from a present-but-untrusted record. Callers that
 * must fail closed (register) must not collapse "corrupt" into "absent".
 * Known fields are fully validated; unknown fields are preserved on the raw object.
 */
export type ReportLifecycleInspection =
  | { status: "absent" }
  | { status: "ok"; record: ReportLifecycleRecord }
  | {
      status: "corrupt";
      reason: "invalid_shape" | "version_mismatch" | "job_id_mismatch";
    };

const REPORT_LIFECYCLE_STATES: ReadonlySet<string> = new Set([
  "running",
  "completed_unacked",
  "acked",
  "expired",
  "purged",
]);

const AUTHORITY_PURGE_STAGES: ReadonlySet<string> = new Set([
  "none",
  "registered",
  "released",
  "purged",
]);

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function parseReportLifecycleRecord(
  raw: unknown,
  expectedJobId: string,
): ReportLifecycleInspection {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) {
    return { status: "corrupt", reason: "invalid_shape" };
  }
  const o = raw as Record<string, unknown>;
  if (o.v !== 1) {
    return { status: "corrupt", reason: "version_mismatch" };
  }
  if (typeof o.job_id !== "string" || !o.job_id.trim() || o.job_id !== expectedJobId) {
    return { status: "corrupt", reason: "job_id_mismatch" };
  }
  if (!isNonEmptyString(o.session_id)) {
    return { status: "corrupt", reason: "invalid_shape" };
  }
  if (typeof o.state !== "string" || !REPORT_LIFECYCLE_STATES.has(o.state)) {
    return { status: "corrupt", reason: "invalid_shape" };
  }
  if (!isLifecycleIsoTimestamp(o.created_at) || !isLifecycleIsoTimestamp(o.absolute_expires_at)) {
    return { status: "corrupt", reason: "invalid_shape" };
  }
  if (
    !isNullableLifecycleTimestamp(o.completed_at) ||
    !isNullableLifecycleTimestamp(o.acked_at) ||
    !isNullableLifecycleTimestamp(o.content_expires_at) ||
    !isNullableLifecycleTimestamp(o.last_purge_at)
  ) {
    return { status: "corrupt", reason: "invalid_shape" };
  }
  // pass_charge_ref: null or non-empty string (empty string is corrupt).
  if (!(o.pass_charge_ref === null || isNonEmptyString(o.pass_charge_ref))) {
    return { status: "corrupt", reason: "invalid_shape" };
  }
  // Optional fields: absent/undefined OK; if present must be typed (no defaults).
  if ("freeze_id" in o && o.freeze_id !== undefined) {
    if (!(o.freeze_id === null || isNonEmptyString(o.freeze_id))) {
      return { status: "corrupt", reason: "invalid_shape" };
    }
  }
  if ("authority_purge" in o && o.authority_purge !== undefined) {
    if (o.authority_purge != null) {
      if (typeof o.authority_purge !== "object" || Array.isArray(o.authority_purge)) {
        return { status: "corrupt", reason: "invalid_shape" };
      }
      const ap = o.authority_purge as Record<string, unknown>;
      if (
        !("freeze" in ap) ||
        !("session" in ap) ||
        typeof ap.freeze !== "string" ||
        !AUTHORITY_PURGE_STAGES.has(ap.freeze) ||
        typeof ap.session !== "string" ||
        !AUTHORITY_PURGE_STAGES.has(ap.session)
      ) {
        return { status: "corrupt", reason: "invalid_shape" };
      }
    }
  }
  if ("authority_register_partial" in o && o.authority_register_partial !== undefined) {
    const partial = parseAuthorityRegisterPartial(o.authority_register_partial);
    if (partial === "corrupt") {
      return { status: "corrupt", reason: "invalid_shape" };
    }
  }

  // Preserve unknown fields: return the validated raw object, do not rebuild.
  return { status: "ok", record: o as ReportLifecycleRecord };
}

/** True when the durable KV key is present (Redis EXISTS / MemoryKv.exists). */
async function durableKvKeyExists(key: string): Promise<boolean> {
  const store = durableKv() as { exists?: (...keys: string[]) => Promise<number> };
  if (typeof store.exists !== "function") {
    throw new ReportLifecycleError(
      "LIFECYCLE_KV_EXISTS_UNAVAILABLE",
      "durable KV backend lacks exists(); cannot distinguish absent vs null lifecycle",
    );
  }
  let n: number;
  try {
    n = await store.exists(key);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    throw new ReportLifecycleError(
      "LIFECYCLE_KV_EXISTS_UNAVAILABLE",
      `durable KV exists() failed for ${key}: ${detail}`,
    );
  }
  return n > 0;
}

export async function inspectReportLifecycle(
  job_id: string,
): Promise<ReportLifecycleInspection> {
  const key = reportLifecycleKey(job_id);
  // D-R11/R12: key missing ≠ key present with JSON null (get collapses both).
  if (!(await durableKvKeyExists(key))) {
    return { status: "absent" };
  }
  let got: unknown;
  try {
    got = await durableKv().get<unknown>(key);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    throw new ReportLifecycleError(
      "LIFECYCLE_KV_READ_FAILED",
      `durable KV get() failed for ${key}: ${detail}`,
    );
  }
  // EXISTS confirmed presence: never collapse a subsequent unreadable/null into absent.
  return parseReportLifecycleRecord(got, job_id);
}

export async function loadReportLifecycle(job_id: string): Promise<ReportLifecycleRecord | null> {
  const got = await inspectReportLifecycle(job_id);
  return got.status === "ok" ? got.record : null;
}

function normalizeAuthorityPurgeProgress(raw: unknown): AuthorityPurgeProgress {
  const stages: AuthorityLifecycleStage[] = ["none", "registered", "released", "purged"];
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const freeze = stages.includes(o?.freeze as AuthorityLifecycleStage)
    ? (o!.freeze as AuthorityLifecycleStage)
    : "none";
  const session = stages.includes(o?.session as AuthorityLifecycleStage)
    ? (o!.session as AuthorityLifecycleStage)
    : "none";
  return { freeze, session };
}

function authorityStageRank(stage: AuthorityLifecycleStage): number {
  switch (stage) {
    case "none":
      return 0;
    case "registered":
      return 1;
    case "released":
      return 2;
    case "purged":
      return 3;
    default:
      return 0;
  }
}

/** Stages only advance; concurrent patches must not regress the other axis. */
function advanceAuthorityStage(
  current: AuthorityLifecycleStage,
  proposed: AuthorityLifecycleStage,
): AuthorityLifecycleStage {
  return authorityStageRank(proposed) >= authorityStageRank(current) ? proposed : current;
}

/**
 * Unit D-R6 — atomic CAS patch of authority_purge with readback confirmation.
 * Missing / corrupt lifecycle → fail closed (never pretend the stage was persisted).
 */
export async function patchLifecycleAuthorityPurge(
  job_id: string,
  patch: Partial<AuthorityPurgeProgress>,
): Promise<AuthorityPurgeProgress> {
  const key = reportLifecycleKey(job_id);
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const curRaw = await durableKv().get<unknown>(key);
    if (curRaw == null) {
      throw new ReportLifecycleError(
        "LIFECYCLE_MISSING",
        `authority_purge patch refused: lifecycle record missing for ${job_id}`,
      );
    }
    if (!curRaw || typeof curRaw !== "object") {
      throw new ReportLifecycleError(
        "LIFECYCLE_CORRUPT",
        `authority_purge patch refused: lifecycle record corrupt for ${job_id}`,
      );
    }
    const cur = curRaw as ReportLifecycleRecord;
    if (cur.v !== 1 || cur.job_id !== job_id) {
      throw new ReportLifecycleError(
        "LIFECYCLE_CORRUPT",
        `authority_purge patch refused: lifecycle identity mismatch for ${job_id}`,
      );
    }
    const prev = normalizeAuthorityPurgeProgress(cur.authority_purge);
    const next: AuthorityPurgeProgress = {
      freeze:
        patch.freeze !== undefined ? advanceAuthorityStage(prev.freeze, patch.freeze) : prev.freeze,
      session:
        patch.session !== undefined
          ? advanceAuthorityStage(prev.session, patch.session)
          : prev.session,
    };
    if (next.freeze === prev.freeze && next.session === prev.session) {
      // Idempotent: confirm durable state already satisfies the requested advances.
      if (
        (patch.freeze !== undefined &&
          authorityStageRank(prev.freeze) < authorityStageRank(patch.freeze)) ||
        (patch.session !== undefined &&
          authorityStageRank(prev.session) < authorityStageRank(patch.session))
      ) {
        throw new ReportLifecycleError(
          "LIFECYCLE_PURGE_STAGE_UNCONFIRMED",
          `authority_purge could not advance for ${job_id}`,
        );
      }
      return prev;
    }
    const written: ReportLifecycleRecord = { ...cur, authority_purge: next };
    const ok = await casSetExact(key, JSON.stringify(curRaw), written);
    if (!ok) continue;

    const back = await loadReportLifecycle(job_id);
    if (!back) {
      throw new ReportLifecycleError(
        "LIFECYCLE_PURGE_STAGE_UNCONFIRMED",
        `authority_purge write not readable for ${job_id}`,
      );
    }
    const confirmed = normalizeAuthorityPurgeProgress(back.authority_purge);
    if (
      (patch.freeze !== undefined &&
        authorityStageRank(confirmed.freeze) < authorityStageRank(patch.freeze)) ||
      (patch.session !== undefined &&
        authorityStageRank(confirmed.session) < authorityStageRank(patch.session))
    ) {
      throw new ReportLifecycleError(
        "LIFECYCLE_PURGE_STAGE_UNCONFIRMED",
        `authority_purge readback did not confirm patch for ${job_id}`,
      );
    }
    return confirmed;
  }
  throw new ReportLifecycleError(
    "LIFECYCLE_PURGE_STAGE_CONFLICT",
    `authority_purge CAS exhausted for ${job_id}`,
  );
}

async function markAuthorityRegisterPartial(input: {
  job_id: string;
  freeze_id: string;
  reason: string;
}): Promise<AuthorityRegisterPartial> {
  const key = reportLifecycleKey(input.job_id);
  const at = new Date().toISOString();
  const token = randomBytes(16).toString("hex");
  const partial: AuthorityRegisterPartial = {
    job_id: input.job_id,
    freeze_id: input.freeze_id,
    at,
    reason: input.reason,
    token,
  };
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const curRaw = await durableKv().get<unknown>(key);
    if (curRaw == null || typeof curRaw !== "object") {
      throw new AuthorityRefError(
        "AUTH_REF_ROLLBACK_UNMARKED",
        `cannot persist register-partial marker; lifecycle missing for ${input.job_id}`,
      );
    }
    const cur = curRaw as ReportLifecycleRecord;
    if (cur.v !== 1 || cur.job_id !== input.job_id) {
      throw new AuthorityRefError(
        "AUTH_REF_ROLLBACK_UNMARKED",
        `cannot persist register-partial marker; lifecycle corrupt for ${input.job_id}`,
      );
    }
    const written: ReportLifecycleRecord = { ...cur, authority_register_partial: partial };
    const ok = await casSetExact(key, JSON.stringify(curRaw), written);
    if (!ok) continue;
    const back = await loadReportLifecycle(input.job_id);
    if (
      back?.authority_register_partial &&
      sameAuthorityRegisterPartial(back.authority_register_partial, partial)
    ) {
      return partial;
    }
  }
  throw new AuthorityRefError(
    "AUTH_REF_ROLLBACK_UNMARKED",
    `register-partial marker CAS exhausted for ${input.job_id}`,
  );
}

/**
 * Unit D-R7/R8 — CAS-clear a specific register-partial marker with identity binding.
 * Never clears a superseding concurrent marker. Missing/corrupt/superseded → fail closed.
 */
export async function clearAuthorityRegisterPartial(
  job_id: string,
  expected: AuthorityRegisterPartial,
): Promise<void> {
  const key = reportLifecycleKey(job_id);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const curRaw = await durableKv().get<unknown>(key);
    if (curRaw == null) {
      throw new AuthorityRefError(
        "AUTH_REF_PARTIAL_CLEAR_MISSING",
        `cannot clear register-partial; lifecycle missing for ${job_id}`,
      );
    }
    if (typeof curRaw !== "object") {
      throw new AuthorityRefError(
        "AUTH_REF_PARTIAL_CLEAR_CORRUPT",
        `cannot clear register-partial; lifecycle corrupt for ${job_id}`,
      );
    }
    const cur = curRaw as ReportLifecycleRecord;
    if (cur.v !== 1 || cur.job_id !== job_id) {
      throw new AuthorityRefError(
        "AUTH_REF_PARTIAL_CLEAR_CORRUPT",
        `cannot clear register-partial; lifecycle identity mismatch for ${job_id}`,
      );
    }
    const marker = cur.authority_register_partial;
    if (!marker) {
      // Expected marker already gone — treated as cleared by a legitimate recovery.
      return;
    }
    if (!sameAuthorityRegisterPartial(marker, expected)) {
      throw new AuthorityRefError(
        "AUTH_REF_PARTIAL_CLEAR_SUPERSEDED",
        `register-partial clear refused: marker superseded for ${job_id} (expected token ${expected.token})`,
      );
    }
    const written: ReportLifecycleRecord = { ...cur, authority_register_partial: null };
    const ok = await casSetExact(key, JSON.stringify(curRaw), written);
    if (!ok) continue;
    const back = await loadReportLifecycle(job_id);
    if (!back) {
      throw new AuthorityRefError(
        "AUTH_REF_PARTIAL_CLEAR_UNCONFIRMED",
        `register-partial clear not readable for ${job_id}`,
      );
    }
    if (back.authority_register_partial == null) return;
    if (!sameAuthorityRegisterPartial(back.authority_register_partial, expected)) {
      // A newer marker appeared after our clear attempt — do not wipe it; fail closed.
      throw new AuthorityRefError(
        "AUTH_REF_PARTIAL_CLEAR_SUPERSEDED",
        `register-partial clear refused after readback: newer marker present for ${job_id}`,
      );
    }
    // Same expected marker still present (lost race) — retry.
  }
  throw new AuthorityRefError(
    "AUTH_REF_PARTIAL_CLEAR_CONFLICT",
    `register-partial clear CAS exhausted for ${job_id}`,
  );
}

export async function ensureReportLifecycleStarted(input: {
  job_id: string;
  session_id: string;
  now?: string;
  pass_charge_ref?: string | null;
}): Promise<ReportLifecycleRecord> {
  const existing = await loadReportLifecycle(input.job_id);
  if (existing) return existing;
  const now = input.now ?? new Date().toISOString();
  const record: ReportLifecycleRecord = {
    v: 1,
    job_id: input.job_id,
    session_id: input.session_id,
    state: "running",
    created_at: now,
    completed_at: null,
    acked_at: null,
    absolute_expires_at: addSecondsIso(now, REPORT_JOB_ABSOLUTE_TTL_SECONDS),
    content_expires_at: null,
    last_purge_at: null,
    pass_charge_ref: input.pass_charge_ref ?? null,
  };
  await durableKv().set(reportLifecycleKey(input.job_id), record, {
    ex: REPORT_JOB_ABSOLUTE_TTL_SECONDS,
    nx: true,
  });
  const back = await loadReportLifecycle(input.job_id);
  if (!back || back.job_id !== input.job_id || back.session_id !== input.session_id) {
    throw new ReportLifecycleError(
      "LIFECYCLE_START_UNCONFIRMED",
      "report lifecycle start record could not be read back",
    );
  }
  return back;
}

export async function markReportLifecycleCompleted(input: {
  job_id: string;
  now?: string;
}): Promise<ReportLifecycleRecord> {
  let cur = await loadReportLifecycle(input.job_id);
  if (!cur) {
    // Heal: start then complete under the same job_id (no new PASS / job).
    throw new ReportLifecycleError(
      "LIFECYCLE_MISSING",
      "report lifecycle record missing; retry after ensureReportLifecycleStarted",
    );
  }
  if (cur.state === "acked" || cur.state === "purged" || cur.state === "expired") return cur;
  if (cur.state === "completed_unacked" && cur.content_expires_at) return cur;
  const now = input.now ?? new Date().toISOString();
  const next: ReportLifecycleRecord = {
    ...cur,
    state: "completed_unacked",
    completed_at: cur.completed_at ?? now,
    content_expires_at: addSecondsIso(now, REPORT_COMPLETED_UNACKED_TTL_SECONDS),
  };
  await durableKv().set(reportLifecycleKey(input.job_id), next, {
    ex: REPORT_COMPLETED_UNACKED_TTL_SECONDS,
  });
  const back = await loadReportLifecycle(input.job_id);
  if (!back || back.state !== "completed_unacked" || !back.content_expires_at) {
    throw new ReportLifecycleError(
      "LIFECYCLE_COMPLETE_UNCONFIRMED",
      "report lifecycle completed_unacked state could not be read back",
    );
  }
  return back;
}

/** Idempotent heal used after durable report commit when lifecycle lagged. */
export async function confirmReportLifecycleCompleted(input: {
  job_id: string;
  session_id: string;
  now?: string;
  freeze_id?: string | null;
}): Promise<ReportLifecycleRecord> {
  await ensureReportLifecycleStarted({
    job_id: input.job_id,
    session_id: input.session_id,
    now: input.now,
  });
  if (input.freeze_id) {
    const cur = await loadReportLifecycle(input.job_id);
    if (cur && !cur.freeze_id) {
      await durableKv().set(
        reportLifecycleKey(input.job_id),
        { ...cur, freeze_id: input.freeze_id },
        { ex: REPORT_JOB_ABSOLUTE_TTL_SECONDS },
      );
    }
    await registerAuthorityJobRefs({
      job_id: input.job_id,
      session_id: input.session_id,
      freeze_id: input.freeze_id,
    });
  }
  return markReportLifecycleCompleted({ job_id: input.job_id, now: input.now });
}

const AUTH_REF_CAS_LUA = `
local cur = redis.call("GET", KEYS[1])
local expected = ARGV[1]
if expected == "__ABSENT__" then
  if cur ~= false and cur ~= nil then return 0 end
else
  if cur == false or cur == nil then return 0 end
  if cur ~= expected then return 0 end
end
redis.call("SET", KEYS[1], ARGV[2], "EX", tonumber(ARGV[3]))
return 1
`;

const AUTH_REF_CAS_DEL_LUA = `
local cur = redis.call("GET", KEYS[1])
local expected = ARGV[1]
if cur == false or cur == nil then return 1 end
if cur ~= expected then return 0 end
redis.call("DEL", KEYS[1])
return 1
`;

type AuthRefCasStore = {
  get: <T>(key: string) => Promise<T | null>;
  set: (key: string, value: unknown, opts?: { ex?: number }) => Promise<unknown>;
  del: (...keys: string[]) => Promise<number>;
  compareAndSetExact?: (
    key: string,
    expectedJson: string | null,
    next: unknown,
    opts?: { ex?: number },
  ) => Promise<boolean>;
  compareAndDeleteExact?: (key: string, expectedJson: string) => Promise<boolean>;
  eval?: (script: string, keys: string[], args: string[]) => Promise<unknown>;
};

export class AuthorityRefError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "AuthorityRefError";
    this.code = code;
  }
}

type AuthorityLifecycleHook = {
  /** After last-holder drain token exists (still `pending`) and before pending→purging. */
  afterFreezeDrainClaimed?: (ctx: {
    session_id: string;
    freeze_id: string;
    drain_token: string;
  }) => Promise<void>;
  afterSessionDrainClaimed?: (ctx: {
    session_id: string;
    drain_token: string;
  }) => Promise<void>;
  /**
   * D-R4 critical window: after pending→purging commit (ownership confirmed),
   * before Freeze/Profile Authority delete.
   */
  beforeFreezeAuthorityDelete?: (ctx: {
    session_id: string;
    freeze_id: string;
    drain_token: string;
  }) => Promise<void>;
  /** Same window for session drain → DC Ledger delete. */
  beforeSessionAuthorityDelete?: (ctx: {
    session_id: string;
    drain_token: string;
  }) => Promise<void>;
};

let __authorityLifecycleHookForTests: AuthorityLifecycleHook | null = null;

/** @internal tests only — deterministic interleaving around drain / Authority delete. */
export function __setAuthorityLifecycleHookForTests(hook: AuthorityLifecycleHook | null): void {
  __authorityLifecycleHookForTests = hook;
}

function newDrainToken(): string {
  return randomBytes(16).toString("hex");
}

/** Bounded wait when register hits an in-flight purging drain (avoids permanent deadlock). */
const DRAIN_PURGING_REGISTER_ATTEMPTS = 8;
const DRAIN_PURGING_REGISTER_DELAY_MS = 25;

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeDrainState(raw: unknown): AuthorityDrainState | "corrupt" | null {
  if (raw == null) return null;
  if (!raw || typeof raw !== "object") return "corrupt";
  const d = raw as Record<string, unknown>;
  if (
    typeof d.token !== "string" ||
    typeof d.requested_by !== "string" ||
    typeof d.requested_at !== "string"
  ) {
    return "corrupt";
  }
  let phase: AuthorityDrainPhase | null = null;
  if (d.phase === "pending" || d.phase === "purging") {
    phase = d.phase;
  } else if (typeof d.content_purged === "boolean") {
    // D-R3 on-disk shape: content_purged false|true → pending|purging
    phase = d.content_purged ? "purging" : "pending";
  }
  if (!phase) return "corrupt";
  return {
    token: d.token,
    requested_by: d.requested_by,
    requested_at: d.requested_at,
    phase,
  };
}

function normalizeFreezeLease(
  raw: unknown,
  session_id: string,
  freeze_id: string,
): FreezeAuthorityLease | "corrupt" | null {
  if (raw == null) return null;
  if (!raw || typeof raw !== "object") return "corrupt";
  const o = raw as Record<string, unknown>;
  if (o.v === 2) {
    if (
      typeof o.session_id !== "string" ||
      typeof o.freeze_id !== "string" ||
      !Array.isArray(o.holders) ||
      o.holders.some((h) => typeof h !== "string")
    ) {
      return "corrupt";
    }
    const drainNorm = normalizeDrainState(o.drain);
    if (drainNorm === "corrupt") return "corrupt";
    return {
      v: 2,
      session_id: o.session_id,
      freeze_id: o.freeze_id,
      holders: o.holders as string[],
      drain: drainNorm,
    };
  }
  if (o.v === 1) {
    const legacy = o as unknown as LegacyAuthorityJobRefRecord;
    if (
      typeof legacy.session_id !== "string" ||
      typeof legacy.freeze_id !== "string" ||
      !Array.isArray(legacy.job_ids) ||
      legacy.job_ids.some((h) => typeof h !== "string")
    ) {
      return "corrupt";
    }
    return {
      v: 2,
      session_id: legacy.session_id || session_id,
      freeze_id: legacy.freeze_id || freeze_id,
      holders: [...legacy.job_ids],
      drain: null,
    };
  }
  return "corrupt";
}

function normalizeSessionLease(raw: unknown, session_id: string): SessionAuthorityLease | "corrupt" | null {
  if (raw == null) return null;
  if (!raw || typeof raw !== "object") return "corrupt";
  const o = raw as Record<string, unknown>;
  if (o.v === 2) {
    if (
      typeof o.session_id !== "string" ||
      !Array.isArray(o.holders) ||
      o.holders.some((h) => typeof h !== "string")
    ) {
      return "corrupt";
    }
    const drainNorm = normalizeDrainState(o.drain);
    if (drainNorm === "corrupt") return "corrupt";
    return {
      v: 2,
      session_id: o.session_id,
      holders: o.holders as string[],
      drain: drainNorm,
    };
  }
  if (o.v === 1) {
    const legacy = o as unknown as LegacySessionJobRefRecord;
    if (
      typeof legacy.session_id !== "string" ||
      !Array.isArray(legacy.job_ids) ||
      legacy.job_ids.some((h) => typeof h !== "string")
    ) {
      return "corrupt";
    }
    return {
      v: 2,
      session_id: legacy.session_id || session_id,
      holders: [...legacy.job_ids],
      drain: null,
    };
  }
  return "corrupt";
}

async function casSetExact(
  key: string,
  expectedJson: string | null,
  next: unknown,
): Promise<boolean> {
  const store = durableKv() as unknown as AuthRefCasStore;
  const ex = REPORT_JOB_ABSOLUTE_TTL_SECONDS;
  if (typeof store.compareAndSetExact === "function") {
    return store.compareAndSetExact(key, expectedJson, next, { ex });
  }
  if (typeof store.eval === "function") {
    const r = await store.eval(AUTH_REF_CAS_LUA, [key], [
      expectedJson === null ? "__ABSENT__" : expectedJson,
      JSON.stringify(next),
      String(ex),
    ]);
    return r === 1 || r === true;
  }
  throw new AuthorityRefError(
    "AUTH_REF_CAS_UNAVAILABLE",
    "authority ref CAS unavailable (need compareAndSetExact or eval)",
  );
}

async function casDeleteExact(key: string, expectedJson: string): Promise<boolean> {
  const store = durableKv() as unknown as AuthRefCasStore;
  if (typeof store.compareAndDeleteExact === "function") {
    return store.compareAndDeleteExact(key, expectedJson);
  }
  if (typeof store.eval === "function") {
    const r = await store.eval(AUTH_REF_CAS_DEL_LUA, [key], [expectedJson]);
    return r === 1 || r === true;
  }
  throw new AuthorityRefError(
    "AUTH_REF_CAS_UNAVAILABLE",
    "authority ref CAS delete unavailable (need compareAndDeleteExact or eval)",
  );
}

export type FreezeRegisterRollbackResult =
  | { ok: true; outcome: "restored" | "removed" | "already_clean" }
  | {
      ok: false;
      code:
        | "AUTH_REF_ROLLBACK_CONFLICT"
        | "AUTH_REF_ROLLBACK_CORRUPT"
        | "AUTH_REF_ROLLBACK_MISSING";
      error: string;
    };

/**
 * Roll back a Freeze lease write after Session register fails (D-R5/R6/R7 integrity).
 * Always returns an explicit result — never silent success on conflict/corrupt.
 *
 * D-R7: when `prior === null`, delete the lease only if this job is the sole holder.
 * Shared leases must never be wholesale-deleted during rollback/recovery.
 */
export async function rollbackFreezeRegister(input: {
  job_id: string;
  session_id: string;
  freeze_id: string;
  written: FreezeAuthorityLease;
  priorRaw: unknown;
  prior: FreezeAuthorityLease | null;
}): Promise<FreezeRegisterRollbackResult> {
  const fKey = freezeAuthRefKey(input.session_id, input.freeze_id);
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const curRaw = await durableKv().get<unknown>(fKey);
    const cur = normalizeFreezeLease(curRaw, input.session_id, input.freeze_id);
    if (cur === "corrupt") {
      return {
        ok: false,
        code: "AUTH_REF_ROLLBACK_CORRUPT",
        error: `freeze lease corrupt during rollback at ${fKey}`,
      };
    }
    if (cur === null) {
      // Lease absent: cannot prove our write was rolled back vs lost — fail closed.
      return {
        ok: false,
        code: "AUTH_REF_ROLLBACK_MISSING",
        error: `freeze lease missing during rollback at ${fKey}; refuse to treat as clean`,
      };
    }
    if (!cur.holders.includes(input.job_id)) {
      return { ok: true, outcome: "already_clean" };
    }

    // Prefer exact restore of pre-register snapshot when we still own the written shape.
    if (JSON.stringify(curRaw) === JSON.stringify(input.written)) {
      if (input.prior == null) {
        // Sole-holder create-from-absent only. Never delete a shared lease.
        const soleSelf =
          cur.holders.length === 1 && cur.holders[0] === input.job_id;
        if (soleSelf) {
          const ok = await casDeleteExact(fKey, JSON.stringify(curRaw));
          if (ok) return { ok: true, outcome: "restored" };
          continue;
        }
        // Shared lease matched "written" (e.g. unsafe recovery snapshot) → remove only this job.
      } else {
        const ok = await casSetExact(fKey, JSON.stringify(curRaw), input.prior);
        if (ok) return { ok: true, outcome: "restored" };
        continue;
      }
    }

    const nextHolders = cur.holders.filter((id) => id !== input.job_id);
    let drain: AuthorityDrainState | null = null;
    if (nextHolders.length === 0) {
      if (input.prior?.drain?.phase === "pending") {
        drain = input.prior.drain;
      } else if (cur.drain?.phase === "purging") {
        drain = cur.drain;
      } else {
        drain = {
          token: newDrainToken(),
          requested_by: input.job_id,
          requested_at: new Date().toISOString(),
          phase: "pending",
        };
      }
    }
    const next: FreezeAuthorityLease = {
      v: 2,
      session_id: input.session_id,
      freeze_id: input.freeze_id,
      holders: nextHolders,
      drain,
    };
    const ok = await casSetExact(fKey, JSON.stringify(curRaw), next);
    if (ok) return { ok: true, outcome: "removed" };
  }
  return {
    ok: false,
    code: "AUTH_REF_ROLLBACK_CONFLICT",
    error: `freeze register rollback CAS exhausted at ${fKey}`,
  };
}

/**
 * D-R7 — recover a register-partial by removing only `job_id` from the Freeze lease.
 * Never deletes a lease that still has other holders.
 */
export async function recoverFreezeRegisterPartialHolders(input: {
  job_id: string;
  session_id: string;
  freeze_id: string;
}): Promise<FreezeRegisterRollbackResult> {
  const fKey = freezeAuthRefKey(input.session_id, input.freeze_id);
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const curRaw = await durableKv().get<unknown>(fKey);
    const cur = normalizeFreezeLease(curRaw, input.session_id, input.freeze_id);
    if (cur === "corrupt") {
      return {
        ok: false,
        code: "AUTH_REF_ROLLBACK_CORRUPT",
        error: `freeze lease corrupt during partial recovery at ${fKey}`,
      };
    }
    if (cur === null) {
      // No lease ⇒ this job cannot be a holder; treat as already clean for recovery.
      return { ok: true, outcome: "already_clean" };
    }
    if (!cur.holders.includes(input.job_id)) {
      return { ok: true, outcome: "already_clean" };
    }
    const nextHolders = cur.holders.filter((id) => id !== input.job_id);
    let drain: AuthorityDrainState | null = cur.drain;
    if (nextHolders.length === 0) {
      if (cur.drain?.phase === "purging") {
        drain = cur.drain;
      } else if (cur.drain?.phase === "pending") {
        drain = cur.drain;
      } else {
        drain = {
          token: newDrainToken(),
          requested_by: input.job_id,
          requested_at: new Date().toISOString(),
          phase: "pending",
        };
      }
    } else {
      // Other holders remain — keep drain cleared (active shared use).
      drain = null;
    }
    const next: FreezeAuthorityLease = {
      v: 2,
      session_id: input.session_id,
      freeze_id: input.freeze_id,
      holders: nextHolders,
      drain,
    };
    const ok = await casSetExact(fKey, JSON.stringify(curRaw), next);
    if (ok) return { ok: true, outcome: "removed" };
  }
  return {
    ok: false,
    code: "AUTH_REF_ROLLBACK_CONFLICT",
    error: `partial recovery CAS exhausted at ${fKey}`,
  };
}

/**
 * Register job against Freeze + session leases before the job is executable.
 *
 * - drain `pending`: reclaim (clear drain, add holder) so a concurrent last-holder
 *   cannot delete live Authority.
 * - drain `purging`: must NOT reclaim. Wait briefly for lease completion, then create
 *   a fresh lease; if still purging, throw AUTH_REF_DRAIN_PURGING (retryable — no deadlock).
 * - D-R5: Freeze+Session must succeed together; Session failure rolls back Freeze write.
 */
export async function registerAuthorityJobRefs(input: {
  job_id: string;
  session_id: string;
  freeze_id: string;
}): Promise<void> {
  // D-R12 gate order: exists → full parse → corrupt reject → session → bound freeze
  // → partial marker → recovery → only then mutate Authority leases.
  let lifeProbe: ReportLifecycleInspection;
  try {
    lifeProbe = await inspectReportLifecycle(input.job_id);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    const nested =
      e instanceof ReportLifecycleError ? e.code : "LIFECYCLE_KV_PROBE_FAILED";
    throw new AuthorityRefError(
      "AUTH_REF_LIFECYCLE_KV_UNAVAILABLE",
      `register refused: lifecycle KV probe failed (${nested}): ${detail}`,
    );
  }
  if (lifeProbe.status === "corrupt") {
    throw new AuthorityRefError(
      "AUTH_REF_LIFECYCLE_CORRUPT",
      `register refused: lifecycle record corrupt (${lifeProbe.reason}) for ${input.job_id}; raw record left untouched`,
    );
  }

  const life = lifeProbe.status === "ok" ? lifeProbe.record : null;
  if (life) {
    if (life.session_id !== input.session_id) {
      throw new AuthorityRefError(
        "AUTH_REF_LIFECYCLE_SESSION_MISMATCH",
        `register refused: lifecycle session_id=${life.session_id} does not match request session_id=${input.session_id}`,
      );
    }
    if (
      life.freeze_id != null &&
      life.freeze_id !== "" &&
      life.freeze_id !== input.freeze_id
    ) {
      throw new AuthorityRefError(
        "AUTH_REF_LIFECYCLE_FREEZE_MISMATCH",
        `register refused: lifecycle freeze_id=${life.freeze_id} does not match request freeze_id=${input.freeze_id}`,
      );
    }
  }

  // D-R6–R9: any durable register-partial must be validated before new register proceeds.
  // Nested partial shape is already schema-validated on inspect; re-parse for typed recovery.
  if (life && "authority_register_partial" in life && life.authority_register_partial != null) {
    const partial = parseAuthorityRegisterPartial(life.authority_register_partial);
    if (partial === "corrupt" || partial == null) {
      throw new AuthorityRefError(
        "AUTH_REF_PARTIAL_MARKER_CORRUPT",
        `register refused: authority_register_partial is corrupt for ${input.job_id}`,
      );
    }
    if (partial.job_id !== input.job_id || partial.freeze_id !== input.freeze_id) {
      throw new AuthorityRefError(
        "AUTH_REF_PARTIAL_MARKER_MISMATCH",
        `register refused: outstanding partial marker job=${partial.job_id} freeze=${partial.freeze_id} does not match request job=${input.job_id} freeze=${input.freeze_id}`,
      );
    }
    const fKeyPartial = freezeAuthRefKey(input.session_id, input.freeze_id);
    const raw = await durableKv().get<unknown>(fKeyPartial);
    const lease = normalizeFreezeLease(raw, input.session_id, input.freeze_id);
    if (lease === "corrupt") {
      throw new AuthorityRefError(
        "AUTH_REF_ROLLBACK_CORRUPT",
        `prior register-partial recovery refused: corrupt freeze lease at ${fKeyPartial}`,
      );
    }
    const rb = await recoverFreezeRegisterPartialHolders({
      job_id: input.job_id,
      session_id: input.session_id,
      freeze_id: input.freeze_id,
    });
    if (!rb.ok) {
      throw new AuthorityRefError(
        rb.code,
        `prior register-partial recovery failed: ${rb.error}`,
      );
    }
    // Marker clear is identity-bound — never wipe a concurrent superseding marker (D-R8).
    await clearAuthorityRegisterPartial(input.job_id, partial);
  }

  const store = durableKv() as unknown as AuthRefCasStore;
  const fKey = freezeAuthRefKey(input.session_id, input.freeze_id);

  let freezeWritten: FreezeAuthorityLease | null = null;
  let freezePriorRaw: unknown = undefined;
  let freezePrior: FreezeAuthorityLease | null = null;
  let freezeMutated = false;

  let freezePurgingWaits = 0;
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const priorRaw = await store.get<unknown>(fKey);
    const prior = normalizeFreezeLease(priorRaw, input.session_id, input.freeze_id);
    if (prior === "corrupt") {
      throw new AuthorityRefError("AUTH_REF_CORRUPT", `corrupt freeze authority lease at ${fKey}`);
    }
    if (prior?.drain?.phase === "purging") {
      freezePurgingWaits += 1;
      if (freezePurgingWaits > DRAIN_PURGING_REGISTER_ATTEMPTS) {
        throw new AuthorityRefError(
          "AUTH_REF_DRAIN_PURGING",
          `freeze authority lease is purging; register refused until drain completes (${fKey})`,
        );
      }
      await sleepMs(DRAIN_PURGING_REGISTER_DELAY_MS);
      continue;
    }
    if (prior?.holders.includes(input.job_id) && prior.drain == null) {
      freezeMutated = false;
      freezeWritten = prior;
      freezePriorRaw = priorRaw;
      freezePrior = prior;
      break;
    }
    const next: FreezeAuthorityLease = {
      v: 2,
      session_id: input.session_id,
      freeze_id: input.freeze_id,
      holders: prior?.holders.includes(input.job_id)
        ? [...prior.holders]
        : [...(prior?.holders ?? []), input.job_id],
      drain: null,
    };
    const expected = priorRaw == null ? null : JSON.stringify(priorRaw);
    const ok = await casSetExact(fKey, expected, next);
    if (ok) {
      freezeMutated = true;
      freezeWritten = next;
      freezePriorRaw = priorRaw;
      freezePrior = prior;
      break;
    }
    if (attempt === 23) {
      throw new AuthorityRefError("AUTH_REF_REGISTER_CONFLICT", "freeze authority lease CAS exhausted");
    }
  }

  const sKey = sessionJobRefKey(input.session_id);
  let sessionPurgingWaits = 0;
  try {
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const priorRaw = await store.get<unknown>(sKey);
      const prior = normalizeSessionLease(priorRaw, input.session_id);
      if (prior === "corrupt") {
        throw new AuthorityRefError("AUTH_REF_CORRUPT", `corrupt session authority lease at ${sKey}`);
      }
      if (prior?.drain?.phase === "purging") {
        sessionPurgingWaits += 1;
        if (sessionPurgingWaits > DRAIN_PURGING_REGISTER_ATTEMPTS) {
          throw new AuthorityRefError(
            "AUTH_REF_DRAIN_PURGING",
            `session authority lease is purging; register refused until drain completes (${sKey})`,
          );
        }
        await sleepMs(DRAIN_PURGING_REGISTER_DELAY_MS);
        continue;
      }
      if (prior?.holders.includes(input.job_id) && prior.drain == null) return;
      const next: SessionAuthorityLease = {
        v: 2,
        session_id: input.session_id,
        holders: prior?.holders.includes(input.job_id)
          ? [...prior.holders]
          : [...(prior?.holders ?? []), input.job_id],
        drain: null,
      };
      const expected = priorRaw == null ? null : JSON.stringify(priorRaw);
      const ok = await casSetExact(sKey, expected, next);
      if (ok) return;
      if (attempt === 23) {
        throw new AuthorityRefError("AUTH_REF_REGISTER_CONFLICT", "session authority lease CAS exhausted");
      }
    }
  } catch (e) {
    if (freezeMutated && freezeWritten) {
      const rb = await rollbackFreezeRegister({
        job_id: input.job_id,
        session_id: input.session_id,
        freeze_id: input.freeze_id,
        written: freezeWritten,
        priorRaw: freezePriorRaw,
        prior: freezePrior,
      });
      if (rb.ok) {
        throw e;
      }
      try {
        await markAuthorityRegisterPartial({
          job_id: input.job_id,
          freeze_id: input.freeze_id,
          reason: `${rb.code}: ${rb.error}`,
        });
      } catch (markErr) {
        const markDetail = markErr instanceof Error ? markErr.message : String(markErr);
        throw new AuthorityRefError(
          "AUTH_REF_ROLLBACK_UNMARKED",
          `session register failed; freeze rollback unconfirmed (${rb.code}); partial marker failed: ${markDetail}; cause: ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      throw new AuthorityRefError(
        rb.code,
        `session register failed and freeze rollback unconfirmed (${rb.error}); partial marker persisted; cause: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    throw e;
  }
}

export type AuthorityRefReleaseResult =
  | {
      ok: true;
      freeze_remaining: number;
      session_remaining: number;
      freeze_drain_token: string | null;
      session_drain_token: string | null;
      freeze_record_present: boolean;
      session_record_present: boolean;
      /** Freeze side already completed per durable stage (lease may be absent). */
      freeze_already_purged: boolean;
      session_already_purged: boolean;
    }
  | {
      ok: false;
      code:
        | "AUTH_REF_MISSING"
        | "AUTH_REF_CORRUPT"
        | "AUTH_REF_CAS_UNAVAILABLE"
        | "AUTH_REF_RELEASE_CONFLICT";
      error: string;
      freeze_remaining: null;
      session_remaining: null;
    };

/**
 * Release job from Freeze + session leases.
 * Last holder does NOT delete the lease — it opens a drain fence with a token.
 * Missing lease without durable `authority_purge.freeze/session === "purged"` fail-closes.
 * D-R5: when Freeze is durably purged, Session resume proceeds even if Freeze lease is gone.
 */
export async function releaseAuthorityJobRefs(input: {
  job_id: string;
  session_id: string;
  freeze_id: string;
  now?: string;
  /** Durable stages from ReportLifecycleRecord.authority_purge (D-R5). */
  authority_purge?: AuthorityPurgeProgress | null;
}): Promise<AuthorityRefReleaseResult> {
  const now = input.now ?? new Date().toISOString();
  const progress = normalizeAuthorityPurgeProgress(input.authority_purge);
  const store = durableKv() as unknown as AuthRefCasStore;
  const fKey = freezeAuthRefKey(input.session_id, input.freeze_id);
  const sKey = sessionJobRefKey(input.session_id);

  let freeze_remaining = 0;
  let freeze_drain_token: string | null = null;
  let freezeDone = false;
  let freeze_record_present = false;
  const freeze_already_purged = progress.freeze === "purged";
  const session_already_purged = progress.session === "purged";

  if (freeze_already_purged) {
    // Durable proof Freeze side finished — do not require the lease key to still exist.
    freezeDone = true;
    freeze_remaining = 0;
    freeze_drain_token = null;
    const priorRaw = await store.get<unknown>(fKey);
    const prior = normalizeFreezeLease(priorRaw, input.session_id, input.freeze_id);
    if (prior && prior !== "corrupt") {
      freeze_record_present = true;
      // Unexpected leftover lease after purged stage: if we are still a holder, release it;
      // if empty+drain, resume that drain token (should be rare).
      const nextHolders = prior.holders.filter((id) => id !== input.job_id);
      if (nextHolders.length !== prior.holders.length) {
        const next: FreezeAuthorityLease = {
          v: 2,
          session_id: input.session_id,
          freeze_id: input.freeze_id,
          holders: nextHolders,
          drain:
            nextHolders.length === 0
              ? {
                  token: newDrainToken(),
                  requested_by: input.job_id,
                  requested_at: now,
                  phase: "pending",
                }
              : null,
        };
        await casSetExact(fKey, JSON.stringify(priorRaw), next);
        if (next.drain) freeze_drain_token = next.drain.token;
      } else if (nextHolders.length === 0 && prior.drain) {
        freeze_drain_token = prior.drain.token;
      }
    }
  } else {
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const priorRaw = await store.get<unknown>(fKey);
      const prior = normalizeFreezeLease(priorRaw, input.session_id, input.freeze_id);
      if (prior === null) {
        return {
          ok: false,
          code: "AUTH_REF_MISSING",
          error: "freeze authority lease missing; refuse to treat as empty without purged stage",
          freeze_remaining: null,
          session_remaining: null,
        };
      }
      if (prior === "corrupt") {
        return {
          ok: false,
          code: "AUTH_REF_CORRUPT",
          error: "freeze authority lease corrupt",
          freeze_remaining: null,
          session_remaining: null,
        };
      }
      freeze_record_present = true;
      const nextHolders = prior.holders.filter((id) => id !== input.job_id);
      freeze_remaining = nextHolders.length;

      // Already released: resume outstanding drain (pending or purging awaiting completion).
      if (nextHolders.length === prior.holders.length) {
        if (nextHolders.length === 0 && prior.drain) {
          freeze_drain_token = prior.drain.token;
        }
        freezeDone = true;
        break;
      }

      const next: FreezeAuthorityLease = {
        v: 2,
        session_id: input.session_id,
        freeze_id: input.freeze_id,
        holders: nextHolders,
        drain:
          nextHolders.length === 0
            ? {
                token: newDrainToken(),
                requested_by: input.job_id,
                requested_at: now,
                phase: "pending",
              }
            : null,
      };
      if (next.drain) freeze_drain_token = next.drain.token;
      const ok = await casSetExact(fKey, JSON.stringify(priorRaw), next);
      if (ok) {
        freezeDone = true;
        break;
      }
      if (attempt === 15) {
        return {
          ok: false,
          code: "AUTH_REF_RELEASE_CONFLICT",
          error: "freeze authority lease release CAS exhausted",
          freeze_remaining: null,
          session_remaining: null,
        };
      }
    }
    if (!freezeDone) {
      return {
        ok: false,
        code: "AUTH_REF_RELEASE_CONFLICT",
        error: "freeze authority lease release incomplete",
        freeze_remaining: null,
        session_remaining: null,
      };
    }
  }

  let session_remaining = 0;
  let session_drain_token: string | null = null;
  let session_record_present = false;

  if (session_already_purged) {
    return {
      ok: true,
      freeze_remaining,
      session_remaining: 0,
      freeze_drain_token: freeze_remaining === 0 ? freeze_drain_token : null,
      session_drain_token: null,
      freeze_record_present,
      session_record_present: false,
      freeze_already_purged,
      session_already_purged: true,
    };
  }

  for (let attempt = 0; attempt < 16; attempt += 1) {
    const priorRaw = await store.get<unknown>(sKey);
    const prior = normalizeSessionLease(priorRaw, input.session_id);
    if (prior === null) {
      // Session lease gone: only OK when Freeze side still has work (session cleared earlier),
      // or Freeze was durably purged and Session stage is also purged (handled above).
      // Freeze lease still present / freeze drain in progress ⇒ session already done.
      if (freeze_record_present && !freeze_already_purged) {
        return {
          ok: true,
          freeze_remaining,
          session_remaining: 0,
          freeze_drain_token: freeze_remaining === 0 ? freeze_drain_token : null,
          session_drain_token: null,
          freeze_record_present,
          session_record_present: false,
          freeze_already_purged,
          session_already_purged: false,
        };
      }
      // Freeze already purged but session lease missing without session purged stage → fail closed.
      return {
        ok: false,
        code: "AUTH_REF_MISSING",
        error: "session authority lease missing; refuse to treat as empty without purged stage",
        freeze_remaining: null,
        session_remaining: null,
      };
    }
    if (prior === "corrupt") {
      return {
        ok: false,
        code: "AUTH_REF_CORRUPT",
        error: "session authority lease corrupt",
        freeze_remaining: null,
        session_remaining: null,
      };
    }
    session_record_present = true;
    const nextHolders = prior.holders.filter((id) => id !== input.job_id);
    session_remaining = nextHolders.length;

    if (nextHolders.length === prior.holders.length) {
      if (nextHolders.length === 0 && prior.drain) {
        session_drain_token = prior.drain.token;
      }
      return {
        ok: true,
        freeze_remaining,
        session_remaining,
        freeze_drain_token: freeze_remaining === 0 ? freeze_drain_token : null,
        session_drain_token: session_remaining === 0 ? session_drain_token : null,
        freeze_record_present,
        session_record_present,
        freeze_already_purged,
        session_already_purged: false,
      };
    }

    const next: SessionAuthorityLease = {
      v: 2,
      session_id: input.session_id,
      holders: nextHolders,
      drain:
        nextHolders.length === 0
          ? {
              token: newDrainToken(),
              requested_by: input.job_id,
              requested_at: now,
              phase: "pending",
            }
          : null,
    };
    if (next.drain) session_drain_token = next.drain.token;
    const ok = await casSetExact(sKey, JSON.stringify(priorRaw), next);
    if (ok) {
      return {
        ok: true,
        freeze_remaining,
        session_remaining,
        freeze_drain_token: freeze_remaining === 0 ? freeze_drain_token : null,
        session_drain_token: session_remaining === 0 ? session_drain_token : null,
        freeze_record_present,
        session_record_present,
        freeze_already_purged,
        session_already_purged: false,
      };
    }
    if (attempt === 15) {
      return {
        ok: false,
        code: "AUTH_REF_RELEASE_CONFLICT",
        error: "session authority lease release CAS exhausted",
        freeze_remaining: null,
        session_remaining: null,
      };
    }
  }
  return {
    ok: false,
    code: "AUTH_REF_RELEASE_CONFLICT",
    error: "session authority lease release incomplete",
    freeze_remaining: null,
    session_remaining: null,
  };
}

/**
 * Re-check freeze lease ownership before Authority delete.
 * Requires empty holders + matching token in `purging` phase (post pending→purging CAS).
 */
export async function freezeDrainStillOwned(input: {
  session_id: string;
  freeze_id: string;
  drain_token: string;
}): Promise<boolean> {
  const raw = await durableKv().get<unknown>(freezeAuthRefKey(input.session_id, input.freeze_id));
  const lease = normalizeFreezeLease(raw, input.session_id, input.freeze_id);
  if (lease === null || lease === "corrupt") return false;
  return (
    lease.holders.length === 0 &&
    lease.drain != null &&
    lease.drain.token === input.drain_token &&
    lease.drain.phase === "purging"
  );
}

export async function sessionDrainStillOwned(input: {
  session_id: string;
  drain_token: string;
}): Promise<boolean> {
  const raw = await durableKv().get<unknown>(sessionJobRefKey(input.session_id));
  const lease = normalizeSessionLease(raw, input.session_id);
  if (lease === null || lease === "corrupt") return false;
  return (
    lease.holders.length === 0 &&
    lease.drain != null &&
    lease.drain.token === input.drain_token &&
    lease.drain.phase === "purging"
  );
}

/**
 * Atomic CAS: drain pending → purging (irreversible delete fence).
 * Register reclaim while still pending makes this return "reclaimed".
 * Once purging, register cannot clear the drain; ACK retries see purging and finish delete.
 */
export async function beginFreezeDrainPurge(input: {
  session_id: string;
  freeze_id: string;
  drain_token: string;
}): Promise<"committed" | "reclaimed" | "conflict"> {
  const fKey = freezeAuthRefKey(input.session_id, input.freeze_id);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const priorRaw = await durableKv().get<unknown>(fKey);
    const prior = normalizeFreezeLease(priorRaw, input.session_id, input.freeze_id);
    if (prior === null || prior === "corrupt") return "reclaimed";
    if (prior.holders.length > 0 || !prior.drain || prior.drain.token !== input.drain_token) {
      return "reclaimed";
    }
    if (prior.drain.phase === "purging") return "committed";
    const next: FreezeAuthorityLease = {
      ...prior,
      drain: { ...prior.drain, phase: "purging" },
    };
    const ok = await casSetExact(fKey, JSON.stringify(priorRaw), next);
    if (ok) return "committed";
  }
  return "conflict";
}

export async function beginSessionDrainPurge(input: {
  session_id: string;
  drain_token: string;
}): Promise<"committed" | "reclaimed" | "conflict"> {
  const sKey = sessionJobRefKey(input.session_id);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const priorRaw = await durableKv().get<unknown>(sKey);
    const prior = normalizeSessionLease(priorRaw, input.session_id);
    if (prior === null || prior === "corrupt") return "reclaimed";
    if (prior.holders.length > 0 || !prior.drain || prior.drain.token !== input.drain_token) {
      return "reclaimed";
    }
    if (prior.drain.phase === "purging") return "committed";
    const next: SessionAuthorityLease = {
      ...prior,
      drain: { ...prior.drain, phase: "purging" },
    };
    const ok = await casSetExact(sKey, JSON.stringify(priorRaw), next);
    if (ok) return "committed";
  }
  return "conflict";
}

/** After Authority content delete, remove the drained empty lease. */
export async function completeFreezeDrain(input: {
  session_id: string;
  freeze_id: string;
  drain_token: string;
}): Promise<"completed" | "reclaimed" | "conflict"> {
  const fKey = freezeAuthRefKey(input.session_id, input.freeze_id);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const priorRaw = await durableKv().get<unknown>(fKey);
    const prior = normalizeFreezeLease(priorRaw, input.session_id, input.freeze_id);
    if (prior === null || prior === "corrupt") return "reclaimed";
    if (
      prior.holders.length > 0 ||
      !prior.drain ||
      prior.drain.token !== input.drain_token ||
      prior.drain.phase !== "purging"
    ) {
      return "reclaimed";
    }
    const ok = await casDeleteExact(fKey, JSON.stringify(priorRaw));
    if (ok) return "completed";
  }
  return "conflict";
}

export async function completeSessionDrain(input: {
  session_id: string;
  drain_token: string;
}): Promise<"completed" | "reclaimed" | "conflict"> {
  const sKey = sessionJobRefKey(input.session_id);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const priorRaw = await durableKv().get<unknown>(sKey);
    const prior = normalizeSessionLease(priorRaw, input.session_id);
    if (prior === null || prior === "corrupt") return "reclaimed";
    if (
      prior.holders.length > 0 ||
      !prior.drain ||
      prior.drain.token !== input.drain_token ||
      prior.drain.phase !== "purging"
    ) {
      return "reclaimed";
    }
    const ok = await casDeleteExact(sKey, JSON.stringify(priorRaw));
    if (ok) return "completed";
  }
  return "conflict";
}

export async function markReportLifecycleAcked(input: {
  job_id: string;
  now?: string;
}): Promise<ReportLifecycleRecord | null> {
  const cur = await loadReportLifecycle(input.job_id);
  if (!cur) return null;
  const now = input.now ?? new Date().toISOString();
  const next: ReportLifecycleRecord = {
    ...cur,
    state: "acked",
    acked_at: cur.acked_at ?? now,
  };
  await durableKv().set(reportLifecycleKey(input.job_id), next, {
    ex: REPORT_JOB_ABSOLUTE_TTL_SECONDS,
  });
  return next;
}

export function isReportLifecycleContentExpired(
  record: ReportLifecycleRecord,
  nowMs = Date.now(),
): boolean {
  if (record.state === "acked" || record.state === "purged" || record.state === "expired") return true;
  if (Date.parse(record.absolute_expires_at) <= nowMs) return true;
  if (record.content_expires_at && Date.parse(record.content_expires_at) <= nowMs) return true;
  return false;
}

async function deleteKeyConfirmed(key: string): Promise<PurgeKeyOutcome> {
  try {
    const store = durableKv();
    const prior = await store.get(key);
    await store.del(key);
    await kv.del(key).catch(() => undefined);
    const still = await store.get(key);
    if (still != null) {
      return { key, status: "failed", error: "key still present after delete" };
    }
    return { key, status: prior == null ? "already_absent" : "deleted" };
  } catch (e) {
    return { key, status: "failed", error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Delete personal content keys for a job. Truthful: ok only when every required key
 * is confirmed absent. Keeps credential verifier + minimal lifecycle tombstone.
 */
export async function purgeReportPersonalContent(input: {
  job_id: string;
  session_id: string;
  analysis_idempotency_key?: string | null;
  freeze_id?: string | null;
  reason: "ack" | "ttl" | "absolute";
  now?: string;
}): Promise<PurgePersonalContentResult> {
  const keys: string[] = [
    di2CompletedReportKey(input.session_id, input.job_id),
    di2DispatchKey(input.job_id),
  ];
  // Browser task credential verifier (HMAC only) is retained until absolute TTL so
  // idempotent ACK can still authenticate; it is not personal report content.
  for (const page_id of DECISION_PAGE_IDS) {
    keys.push(di2PageKey(input.job_id, page_id));
  }
  if (input.analysis_idempotency_key) {
    keys.push(di2AnalysisKey(input.analysis_idempotency_key));
  }

  const outcomes: PurgeKeyOutcome[] = [];
  for (const key of keys) {
    outcomes.push(await deleteKeyConfirmed(key));
  }

  const cur = await loadReportLifecycle(input.job_id);
  const freeze_id = input.freeze_id ?? cur?.freeze_id ?? null;
  let authorityPurge = normalizeAuthorityPurgeProgress(cur?.authority_purge);
  const authority = {
    freeze_released: false,
    freeze_purged: authorityPurge.freeze === "purged",
    profile_purged: authorityPurge.freeze === "purged",
    ledger_purged: authorityPurge.session === "purged",
    shared_freeze_retained: false,
    shared_session_retained: false,
  };

  // Unit D-R5 — content first; independent Freeze/Session stages; release uses durable progress.
  const content_failed = outcomes.some((o) => o.status === "failed");
  if (freeze_id && !content_failed) {
    const refs = await releaseAuthorityJobRefs({
      job_id: input.job_id,
      session_id: input.session_id,
      freeze_id,
      authority_purge: authorityPurge,
    });
    if (!refs.ok) {
      outcomes.push({
        key: freezeAuthRefKey(input.session_id, freeze_id),
        status: "failed",
        error: `${refs.code}: ${refs.error}`,
      });
      authority.shared_freeze_retained = true;
      authority.shared_session_retained = true;
    } else {
      authority.freeze_released = true;
      let stagesWritable = true;
      if (!refs.freeze_already_purged || !refs.session_already_purged) {
        try {
          authorityPurge = await patchLifecycleAuthorityPurge(input.job_id, {
            freeze: refs.freeze_already_purged ? "purged" : "released",
            session: refs.session_already_purged ? "purged" : "released",
          });
        } catch (e) {
          stagesWritable = false;
          outcomes.push({
            key: reportLifecycleKey(input.job_id),
            status: "failed",
            error: e instanceof Error ? e.message : String(e),
          });
          authority.shared_freeze_retained = true;
          authority.shared_session_retained = true;
        }
      }
      if (stagesWritable && refs.freeze_already_purged) {
        authority.shared_freeze_retained = false;
        authority.freeze_purged = true;
        authority.profile_purged = true;
      } else if (stagesWritable) {
        authority.shared_freeze_retained = refs.freeze_remaining > 0 || !refs.freeze_drain_token;
      }
      if (stagesWritable && refs.session_already_purged) {
        authority.shared_session_retained = false;
        authority.ledger_purged = true;
      } else if (stagesWritable) {
        authority.shared_session_retained = refs.session_remaining > 0 || !refs.session_drain_token;
      }

      if (stagesWritable && refs.freeze_drain_token && !refs.freeze_already_purged) {
        await __authorityLifecycleHookForTests?.afterFreezeDrainClaimed?.({
          session_id: input.session_id,
          freeze_id,
          drain_token: refs.freeze_drain_token,
        });
        const begin = await beginFreezeDrainPurge({
          session_id: input.session_id,
          freeze_id,
          drain_token: refs.freeze_drain_token,
        });
        if (begin === "reclaimed") {
          authority.shared_freeze_retained = true;
        } else if (begin === "conflict") {
          authority.shared_freeze_retained = true;
          outcomes.push({
            key: freezeAuthRefKey(input.session_id, freeze_id),
            status: "failed",
            error: "freeze drain begin CAS conflict",
          });
        } else if (
          !(await freezeDrainStillOwned({
            session_id: input.session_id,
            freeze_id,
            drain_token: refs.freeze_drain_token,
          }))
        ) {
          authority.shared_freeze_retained = true;
        } else {
          await __authorityLifecycleHookForTests?.beforeFreezeAuthorityDelete?.({
            session_id: input.session_id,
            freeze_id,
            drain_token: refs.freeze_drain_token,
          });
          if (
            !(await freezeDrainStillOwned({
              session_id: input.session_id,
              freeze_id,
              drain_token: refs.freeze_drain_token,
            }))
          ) {
            authority.shared_freeze_retained = true;
          } else {
            const { purgeFreezeAuthorityRecord } = await import(
              "@/lib/poju/decision-authority/server/freeze-authority"
            );
            const { purgeProfileAuthorityRecord } = await import(
              "@/lib/poju/decision-authority/server/profile-authority"
            );
            const fz = await purgeFreezeAuthorityRecord(input.session_id, freeze_id);
            outcomes.push(fz);
            const pf = await purgeProfileAuthorityRecord(input.session_id, freeze_id);
            outcomes.push(pf);
            if (fz.status === "failed" || pf.status === "failed") {
              authority.freeze_purged = fz.status !== "failed";
              authority.profile_purged = pf.status !== "failed";
              authority.shared_freeze_retained = true;
            } else {
              // Persist Freeze purged BEFORE deleting the lease so ACK retry can resume Session alone.
              let freezeStagePersisted = false;
              try {
                authorityPurge = await patchLifecycleAuthorityPurge(input.job_id, { freeze: "purged" });
                freezeStagePersisted = authorityPurge.freeze === "purged";
              } catch (e) {
                authority.shared_freeze_retained = true;
                outcomes.push({
                  key: reportLifecycleKey(input.job_id),
                  status: "failed",
                  error: e instanceof Error ? e.message : String(e),
                });
                // Fail closed: do NOT completeFreezeDrain without durable purged stage.
              }
              if (freezeStagePersisted) {
                const done = await completeFreezeDrain({
                  session_id: input.session_id,
                  freeze_id,
                  drain_token: refs.freeze_drain_token,
                });
                authority.freeze_purged = done === "completed" || done === "reclaimed";
                authority.profile_purged = authority.freeze_purged;
                authority.shared_freeze_retained = false;
                if (done === "conflict") {
                  authority.freeze_purged = true; // content gone; stage already purged
                  authority.profile_purged = true;
                  outcomes.push({
                    key: freezeAuthRefKey(input.session_id, freeze_id),
                    status: "failed",
                    error: "freeze drain completion CAS conflict",
                  });
                }
              }
            }
          }
        }
      }

      if (stagesWritable && refs.session_drain_token && !refs.session_already_purged) {
        await __authorityLifecycleHookForTests?.afterSessionDrainClaimed?.({
          session_id: input.session_id,
          drain_token: refs.session_drain_token,
        });
        const begin = await beginSessionDrainPurge({
          session_id: input.session_id,
          drain_token: refs.session_drain_token,
        });
        if (begin === "reclaimed") {
          authority.shared_session_retained = true;
        } else if (begin === "conflict") {
          authority.shared_session_retained = true;
          outcomes.push({
            key: sessionJobRefKey(input.session_id),
            status: "failed",
            error: "session drain begin CAS conflict",
          });
        } else if (
          !(await sessionDrainStillOwned({
            session_id: input.session_id,
            drain_token: refs.session_drain_token,
          }))
        ) {
          authority.shared_session_retained = true;
        } else {
          await __authorityLifecycleHookForTests?.beforeSessionAuthorityDelete?.({
            session_id: input.session_id,
            drain_token: refs.session_drain_token,
          });
          if (
            !(await sessionDrainStillOwned({
              session_id: input.session_id,
              drain_token: refs.session_drain_token,
            }))
          ) {
            authority.shared_session_retained = true;
          } else {
            const { purgeDcLedgerPersonalContent } = await import(
              "@/lib/poju/decision-authority/server/ledger-store"
            );
            const ledger = await purgeDcLedgerPersonalContent(input.session_id);
            outcomes.push(...ledger.outcomes);
            if (!ledger.ok) {
              authority.ledger_purged = false;
              authority.shared_session_retained = true;
              // Keep session stage at released so retry resumes; Freeze may already be purged.
              try {
                authorityPurge = await patchLifecycleAuthorityPurge(input.job_id, {
                  freeze: authorityPurge.freeze === "purged" ? "purged" : authorityPurge.freeze,
                  session: "released",
                });
              } catch (e) {
                outcomes.push({
                  key: reportLifecycleKey(input.job_id),
                  status: "failed",
                  error: e instanceof Error ? e.message : String(e),
                });
              }
            } else {
              let sessionStageOk = false;
              try {
                authorityPurge = await patchLifecycleAuthorityPurge(input.job_id, { session: "purged" });
                sessionStageOk = authorityPurge.session === "purged";
              } catch (e) {
                outcomes.push({
                  key: reportLifecycleKey(input.job_id),
                  status: "failed",
                  error: e instanceof Error ? e.message : String(e),
                });
                authority.shared_session_retained = true;
              }
              if (sessionStageOk) {
                const done = await completeSessionDrain({
                  session_id: input.session_id,
                  drain_token: refs.session_drain_token,
                });
                authority.ledger_purged = done === "completed" || done === "reclaimed";
                authority.shared_session_retained = false;
                if (done === "conflict") {
                  authority.ledger_purged = true;
                  outcomes.push({
                    key: sessionJobRefKey(input.session_id),
                    status: "failed",
                    error: "session drain completion CAS conflict",
                  });
                }
              }
            }
          }
        }
      }
    }
  } else if (freeze_id && content_failed) {
    authority.shared_freeze_retained = true;
    authority.shared_session_retained = true;
  }

  // Re-load stages after mid-purge patches.
  const latest = await loadReportLifecycle(input.job_id);
  authorityPurge = normalizeAuthorityPurgeProgress(latest?.authority_purge ?? authorityPurge);

  const purged_keys = outcomes.filter((o) => o.status === "deleted").map((o) => o.key);
  const failed_keys = outcomes.filter((o) => o.status === "failed").map((o) => o.key);
  const ok = failed_keys.length === 0;

  const now = input.now ?? new Date().toISOString();
  const tombstone: ReportLifecycleRecord = {
    v: 1,
    job_id: input.job_id,
    session_id: input.session_id,
    state: ok
      ? "purged"
      : input.reason === "ack"
        ? "acked"
        : cur?.state === "completed_unacked"
          ? "completed_unacked"
          : (cur?.state ?? "expired"),
    created_at: cur?.created_at ?? now,
    completed_at: cur?.completed_at ?? null,
    acked_at: input.reason === "ack" ? (cur?.acked_at ?? now) : cur?.acked_at ?? null,
    absolute_expires_at: cur?.absolute_expires_at ?? addSecondsIso(now, REPORT_JOB_ABSOLUTE_TTL_SECONDS),
    content_expires_at: cur?.content_expires_at ?? null,
    last_purge_at: ok ? now : cur?.last_purge_at ?? null,
    pass_charge_ref: cur?.pass_charge_ref ?? null,
    freeze_id,
    authority_purge: ok
      ? { freeze: "purged", session: "purged" }
      : authorityPurge,
  };

  if (ok) {
    await durableKv().set(reportLifecycleKey(input.job_id), tombstone, {
      ex: REPORT_JOB_ABSOLUTE_TTL_SECONDS,
    });
  } else if (input.reason === "ack") {
    // Keep acked-purge-pending semantics: ACK happened, purge incomplete — stages retained.
    await durableKv().set(
      reportLifecycleKey(input.job_id),
      { ...tombstone, state: "acked", last_purge_at: null },
      { ex: REPORT_JOB_ABSOLUTE_TTL_SECONDS },
    );
  }

  return {
    ok,
    outcomes,
    purged_keys,
    failed_keys,
    lifecycle: ok ? tombstone : { ...tombstone, state: "acked" },
    authority,
  };
}

/** Retention used by CompletedReport / durable DI2 personal blobs (Unit C). */
export function reportCompletedContentTtlSeconds(): number {
  return REPORT_COMPLETED_UNACKED_TTL_SECONDS;
}

/** Absolute job ceiling (also used for credential verifier retention). */
export function reportAbsoluteTtlSeconds(): number {
  return REPORT_JOB_ABSOLUTE_TTL_SECONDS;
}

/**
 * Identity-only Inngest Batch2 event fields (code SSOT from batch2/types.ts).
 * Platform step-output retention is NOT controlled by app KV TTL.
 */
export const REPORT_BATCH2_INNGEST_EVENT_FIELDS = {
  orchestrate: ["report_id", "generation_id", "locale", "generation_epoch"] as const,
  generate: [
    "report_id",
    "generation_id",
    "page_id",
    "locale",
    "input_fingerprint",
    "upstream_output_fingerprints",
    "generation_epoch",
  ] as const,
  repair: [
    "report_id",
    "generation_id",
    "page_id",
    "locale",
    "input_fingerprint",
    "generation_epoch",
  ] as const,
  applicability: [
    "report_id",
    "generation_id",
    "page_id",
    "locale",
    "upstream_output_fingerprints",
    "generation_epoch",
  ] as const,
  recover: ["report_id", "generation_id", "generation_epoch", "locale"] as const,
  forbidden_personal_content_fields: [
    "full_text",
    "decision_context",
    "decision_blueprint",
    "profile",
    "freeze",
    "browser_task_credential",
    "actions",
    "streamed_segments",
    "main_delivery",
  ] as const,
} as const;

/** Document platform limits that cannot be fully enforced in-app. */
export const REPORT_LIFECYCLE_PLATFORM_LIMITS = {
  inngest_step_output_retention:
    "Managed by Inngest platform retention policy — NOT by application KV TTL. App must keep event/step payloads identity-only (see REPORT_BATCH2_INNGEST_EVENT_FIELDS).",
  batch2_execution_ttl_seconds: KV_TTL.REPORT_BATCH2_JOB,
  xhigh_execution_ttl_seconds: KV_TTL.POJU_XHIGH_JOB,
  authority_retention_seconds: KV_TTL.DECISION_AUTHORITY_RETENTION,
  completed_report_ttl_seconds: REPORT_COMPLETED_UNACKED_TTL_SECONDS,
  job_absolute_ttl_seconds: REPORT_JOB_ABSOLUTE_TTL_SECONDS,
  note:
    "Execution KV (2h) covers in-flight page workers. Durable personal content uses 7d unacked / 14d absolute. Freeze/Profile/DC Ledger use DECISION_AUTHORITY_RETENTION (7d). Inngest event/step payloads must stay identity-only; platform retention is not app-TTL-controlled.",
} as const;
