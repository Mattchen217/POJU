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

export async function loadReportLifecycle(job_id: string): Promise<ReportLifecycleRecord | null> {
  const got = await durableKv().get<ReportLifecycleRecord>(reportLifecycleKey(job_id));
  if (!got || got.v !== 1 || got.job_id !== job_id) return null;
  return got;
}

export class ReportLifecycleError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ReportLifecycleError";
    this.code = code;
  }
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

/**
 * Register job against Freeze + session leases before the job is executable.
 *
 * - drain `pending`: reclaim (clear drain, add holder) so a concurrent last-holder
 *   cannot delete live Authority.
 * - drain `purging`: must NOT reclaim. Wait briefly for lease completion, then create
 *   a fresh lease; if still purging, throw AUTH_REF_DRAIN_PURGING (retryable — no deadlock).
 */
export async function registerAuthorityJobRefs(input: {
  job_id: string;
  session_id: string;
  freeze_id: string;
}): Promise<void> {
  const store = durableKv() as unknown as AuthRefCasStore;
  const fKey = freezeAuthRefKey(input.session_id, input.freeze_id);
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
    if (prior?.holders.includes(input.job_id) && prior.drain == null) break;
    const next: FreezeAuthorityLease = {
      v: 2,
      session_id: input.session_id,
      freeze_id: input.freeze_id,
      holders: prior?.holders.includes(input.job_id)
        ? [...prior.holders]
        : [...(prior?.holders ?? []), input.job_id],
      // Reclaim only while pending (or no drain). Never clear a purging drain.
      drain: null,
    };
    const expected = priorRaw == null ? null : JSON.stringify(priorRaw);
    const ok = await casSetExact(fKey, expected, next);
    if (ok) break;
    if (attempt === 23) {
      throw new AuthorityRefError("AUTH_REF_REGISTER_CONFLICT", "freeze authority lease CAS exhausted");
    }
  }

  const sKey = sessionJobRefKey(input.session_id);
  let sessionPurgingWaits = 0;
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
}

export type AuthorityRefReleaseResult =
  | {
      ok: true;
      freeze_remaining: number;
      session_remaining: number;
      freeze_drain_token: string | null;
      session_drain_token: string | null;
      freeze_record_present: true;
      session_record_present: true;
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
 * Missing lease (never registered / lost) fail-closed as AUTH_REF_MISSING.
 * Empty holders + existing drain = recoverable "released, purge pending" (not missing).
 */
export async function releaseAuthorityJobRefs(input: {
  job_id: string;
  session_id: string;
  freeze_id: string;
  now?: string;
}): Promise<AuthorityRefReleaseResult> {
  const now = input.now ?? new Date().toISOString();
  const store = durableKv() as unknown as AuthRefCasStore;
  const fKey = freezeAuthRefKey(input.session_id, input.freeze_id);
  const sKey = sessionJobRefKey(input.session_id);

  let freeze_remaining = 0;
  let freeze_drain_token: string | null = null;
  let freezeDone = false;
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const priorRaw = await store.get<unknown>(fKey);
    const prior = normalizeFreezeLease(priorRaw, input.session_id, input.freeze_id);
    if (prior === null) {
      return {
        ok: false,
        code: "AUTH_REF_MISSING",
        error: "freeze authority lease missing; refuse to treat as empty",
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

  let session_remaining = 0;
  let session_drain_token: string | null = null;
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const priorRaw = await store.get<unknown>(sKey);
    const prior = normalizeSessionLease(priorRaw, input.session_id);
    if (prior === null) {
      // Freeze lease still present ⇒ session lease was cleared on a prior partial purge.
      // Treat as session already done (not AUTH_REF_MISSING), so freeze drain can resume.
      if (freezeDone) {
        return {
          ok: true,
          freeze_remaining,
          session_remaining: 0,
          freeze_drain_token: freeze_remaining === 0 ? freeze_drain_token : null,
          session_drain_token: null,
          freeze_record_present: true,
          session_record_present: true,
        };
      }
      return {
        ok: false,
        code: "AUTH_REF_MISSING",
        error: "session authority lease missing; refuse to treat as empty",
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
        freeze_record_present: true,
        session_record_present: true,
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
        freeze_record_present: true,
        session_record_present: true,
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
  const authority = {
    freeze_released: false,
    freeze_purged: false,
    profile_purged: false,
    ledger_purged: false,
    shared_freeze_retained: false,
    shared_session_retained: false,
  };

  // Unit D-R4 — content keys first; release → pending drain → CAS purging → Authority delete → complete.
  const content_failed = outcomes.some((o) => o.status === "failed");
  if (freeze_id && !content_failed) {
    const refs = await releaseAuthorityJobRefs({
      job_id: input.job_id,
      session_id: input.session_id,
      freeze_id,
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
      authority.shared_freeze_retained = refs.freeze_remaining > 0 || !refs.freeze_drain_token;
      authority.shared_session_retained = refs.session_remaining > 0 || !refs.session_drain_token;

      if (refs.freeze_drain_token) {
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
          // Should be unreachable once purging CAS succeeded (register cannot reclaim).
          authority.shared_freeze_retained = true;
        } else {
          await __authorityLifecycleHookForTests?.beforeFreezeAuthorityDelete?.({
            session_id: input.session_id,
            freeze_id,
            drain_token: refs.freeze_drain_token,
          });
          // Re-confirm after the test hook / any await gap: purging fence still held.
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
              // phase remains purging; lease stays for ACK retry (partial Freeze/Profile ok).
            } else {
              const done = await completeFreezeDrain({
                session_id: input.session_id,
                freeze_id,
                drain_token: refs.freeze_drain_token,
              });
              authority.freeze_purged = done === "completed";
              authority.profile_purged = authority.freeze_purged;
              authority.shared_freeze_retained = done === "reclaimed";
              if (done === "conflict") {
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

      if (refs.session_drain_token) {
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
            } else {
              const done = await completeSessionDrain({
                session_id: input.session_id,
                drain_token: refs.session_drain_token,
              });
              authority.ledger_purged = done === "completed";
              authority.shared_session_retained = done === "reclaimed";
              if (done === "conflict") {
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
  } else if (freeze_id && content_failed) {
    authority.shared_freeze_retained = true;
    authority.shared_session_retained = true;
  }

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
  };

  if (ok) {
    await durableKv().set(reportLifecycleKey(input.job_id), tombstone, {
      ex: REPORT_JOB_ABSOLUTE_TTL_SECONDS,
    });
  } else if (input.reason === "ack") {
    // Keep acked-purge-pending semantics: ACK happened, purge incomplete.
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
