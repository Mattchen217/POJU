/**
 * Unit C/D — temporary cloud personal-content lifecycle for report jobs.
 *
 * Running jobs: absolute max 14 days from bind/create (does not extend on read).
 * Completed, unacked: max 7 days from completion.
 * ACK: immediate cleanup via purgeReportPersonalContent (Unit D).
 */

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

type AuthorityJobRefRecord = {
  v: 1;
  session_id: string;
  freeze_id: string;
  job_ids: string[];
};

type SessionJobRefRecord = {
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

function isAuthorityJobRefRecord(v: unknown): v is AuthorityJobRefRecord {
  if (!v || typeof v !== "object") return false;
  const r = v as AuthorityJobRefRecord;
  return r.v === 1 && typeof r.session_id === "string" && typeof r.freeze_id === "string" && Array.isArray(r.job_ids);
}

function isSessionJobRefRecord(v: unknown): v is SessionJobRefRecord {
  if (!v || typeof v !== "object") return false;
  const r = v as SessionJobRefRecord;
  return r.v === 1 && typeof r.session_id === "string" && Array.isArray(r.job_ids);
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
 * Atomically register job_id against Freeze + session authority refs.
 * Must succeed before the report job is considered executable.
 */
export async function registerAuthorityJobRefs(input: {
  job_id: string;
  session_id: string;
  freeze_id: string;
}): Promise<void> {
  const store = durableKv() as unknown as AuthRefCasStore;
  const fKey = freezeAuthRefKey(input.session_id, input.freeze_id);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const priorRaw = await store.get<unknown>(fKey);
    if (priorRaw != null && !isAuthorityJobRefRecord(priorRaw)) {
      throw new AuthorityRefError("AUTH_REF_CORRUPT", `corrupt freeze authority ref at ${fKey}`);
    }
    const prior = priorRaw as AuthorityJobRefRecord | null;
    if (prior?.job_ids.includes(input.job_id)) break;
    const next: AuthorityJobRefRecord = {
      v: 1,
      session_id: input.session_id,
      freeze_id: input.freeze_id,
      job_ids: [...(prior?.job_ids ?? []), input.job_id],
    };
    const ok = await casSetExact(fKey, prior == null ? null : JSON.stringify(prior), next);
    if (ok) break;
    if (attempt === 11) {
      throw new AuthorityRefError("AUTH_REF_REGISTER_CONFLICT", "freeze authority ref CAS exhausted");
    }
  }

  const sKey = sessionJobRefKey(input.session_id);
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const priorRaw = await store.get<unknown>(sKey);
    if (priorRaw != null && !isSessionJobRefRecord(priorRaw)) {
      throw new AuthorityRefError("AUTH_REF_CORRUPT", `corrupt session authority ref at ${sKey}`);
    }
    const prior = priorRaw as SessionJobRefRecord | null;
    if (prior?.job_ids.includes(input.job_id)) return;
    const next: SessionJobRefRecord = {
      v: 1,
      session_id: input.session_id,
      job_ids: [...(prior?.job_ids ?? []), input.job_id],
    };
    const ok = await casSetExact(sKey, prior == null ? null : JSON.stringify(prior), next);
    if (ok) return;
    if (attempt === 11) {
      throw new AuthorityRefError("AUTH_REF_REGISTER_CONFLICT", "session authority ref CAS exhausted");
    }
  }
}

export type AuthorityRefReleaseResult =
  | {
      ok: true;
      freeze_remaining: number;
      session_remaining: number;
      freeze_record_present: true;
      session_record_present: true;
    }
  | {
      ok: false;
      code: "AUTH_REF_MISSING" | "AUTH_REF_CORRUPT" | "AUTH_REF_CAS_UNAVAILABLE" | "AUTH_REF_RELEASE_CONFLICT";
      error: string;
      freeze_remaining: null;
      session_remaining: null;
    };

/**
 * Atomically release job_id from Freeze + session refs.
 * Missing/corrupt records fail closed — never treat absence as empty.
 */
export async function releaseAuthorityJobRefs(input: {
  job_id: string;
  session_id: string;
  freeze_id: string;
}): Promise<AuthorityRefReleaseResult> {
  const store = durableKv() as unknown as AuthRefCasStore;
  const fKey = freezeAuthRefKey(input.session_id, input.freeze_id);
  const sKey = sessionJobRefKey(input.session_id);

  let freeze_remaining = 0;
  let freezeDone = false;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const priorRaw = await store.get<unknown>(fKey);
    if (priorRaw == null) {
      return {
        ok: false,
        code: "AUTH_REF_MISSING",
        error: "freeze authority ref record missing; refuse to treat as empty",
        freeze_remaining: null,
        session_remaining: null,
      };
    }
    if (!isAuthorityJobRefRecord(priorRaw)) {
      return {
        ok: false,
        code: "AUTH_REF_CORRUPT",
        error: "freeze authority ref record corrupt",
        freeze_remaining: null,
        session_remaining: null,
      };
    }
    const prior = priorRaw;
    const nextIds = prior.job_ids.filter((id) => id !== input.job_id);
    freeze_remaining = nextIds.length;
    if (nextIds.length === prior.job_ids.length) {
      // Idempotent: job already absent.
      freezeDone = true;
      break;
    }
    const expected = JSON.stringify(prior);
    if (nextIds.length === 0) {
      const ok = await casDeleteExact(fKey, expected);
      if (ok) {
        freezeDone = true;
        break;
      }
    } else {
      const next: AuthorityJobRefRecord = { ...prior, job_ids: nextIds };
      const ok = await casSetExact(fKey, expected, next);
      if (ok) {
        freezeDone = true;
        break;
      }
    }
    if (attempt === 11) {
      return {
        ok: false,
        code: "AUTH_REF_RELEASE_CONFLICT",
        error: "freeze authority ref release CAS exhausted",
        freeze_remaining: null,
        session_remaining: null,
      };
    }
  }
  if (!freezeDone) {
    return {
      ok: false,
      code: "AUTH_REF_RELEASE_CONFLICT",
      error: "freeze authority ref release incomplete",
      freeze_remaining: null,
      session_remaining: null,
    };
  }

  let session_remaining = 0;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const priorRaw = await store.get<unknown>(sKey);
    if (priorRaw == null) {
      return {
        ok: false,
        code: "AUTH_REF_MISSING",
        error: "session authority ref record missing; refuse to treat as empty",
        freeze_remaining: null,
        session_remaining: null,
      };
    }
    if (!isSessionJobRefRecord(priorRaw)) {
      return {
        ok: false,
        code: "AUTH_REF_CORRUPT",
        error: "session authority ref record corrupt",
        freeze_remaining: null,
        session_remaining: null,
      };
    }
    const prior = priorRaw;
    const nextIds = prior.job_ids.filter((id) => id !== input.job_id);
    session_remaining = nextIds.length;
    if (nextIds.length === prior.job_ids.length) {
      return {
        ok: true,
        freeze_remaining,
        session_remaining,
        freeze_record_present: true,
        session_record_present: true,
      };
    }
    const expected = JSON.stringify(prior);
    if (nextIds.length === 0) {
      const ok = await casDeleteExact(sKey, expected);
      if (ok) {
        return {
          ok: true,
          freeze_remaining,
          session_remaining: 0,
          freeze_record_present: true,
          session_record_present: true,
        };
      }
    } else {
      const next: SessionJobRefRecord = { ...prior, job_ids: nextIds };
      const ok = await casSetExact(sKey, expected, next);
      if (ok) {
        return {
          ok: true,
          freeze_remaining,
          session_remaining,
          freeze_record_present: true,
          session_record_present: true,
        };
      }
    }
    if (attempt === 11) {
      return {
        ok: false,
        code: "AUTH_REF_RELEASE_CONFLICT",
        error: "session authority ref release CAS exhausted",
        freeze_remaining: null,
        session_remaining: null,
      };
    }
  }
  return {
    ok: false,
    code: "AUTH_REF_RELEASE_CONFLICT",
    error: "session authority ref release incomplete",
    freeze_remaining: null,
    session_remaining: null,
  };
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

  // Unit D-R2 — never release Authority refs until job personal-content keys are confirmed gone.
  // Early release would leave a retry unable to prove shared lifetime (AUTH_REF_MISSING).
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
      // Fail closed: keep Authority content when refs cannot be proven safe.
      authority.shared_freeze_retained = true;
      authority.shared_session_retained = true;
    } else {
      authority.freeze_released = true;
      authority.shared_freeze_retained = refs.freeze_remaining > 0;
      authority.shared_session_retained = refs.session_remaining > 0;

      if (refs.freeze_remaining === 0) {
        const { purgeFreezeAuthorityRecord } = await import(
          "@/lib/poju/decision-authority/server/freeze-authority"
        );
        const { purgeProfileAuthorityRecord } = await import(
          "@/lib/poju/decision-authority/server/profile-authority"
        );
        const fz = await purgeFreezeAuthorityRecord(input.session_id, freeze_id);
        outcomes.push(fz);
        authority.freeze_purged = fz.status !== "failed";
        const pf = await purgeProfileAuthorityRecord(input.session_id, freeze_id);
        outcomes.push(pf);
        authority.profile_purged = pf.status !== "failed";
      }

      if (refs.session_remaining === 0) {
        const { purgeDcLedgerPersonalContent } = await import(
          "@/lib/poju/decision-authority/server/ledger-store"
        );
        const ledger = await purgeDcLedgerPersonalContent(input.session_id);
        outcomes.push(...ledger.outcomes);
        authority.ledger_purged = ledger.ok;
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
