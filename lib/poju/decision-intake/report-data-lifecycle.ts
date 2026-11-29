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

/** Track jobs that share a Freeze / session so ACK purge does not delete live inputs. */
export async function registerAuthorityJobRefs(input: {
  job_id: string;
  session_id: string;
  freeze_id: string;
}): Promise<void> {
  const store = durableKv();
  const fKey = freezeAuthRefKey(input.session_id, input.freeze_id);
  const prior =
    (await store.get<AuthorityJobRefRecord>(fKey)) ??
    ({
      v: 1 as const,
      session_id: input.session_id,
      freeze_id: input.freeze_id,
      job_ids: [],
    } satisfies AuthorityJobRefRecord);
  if (!prior.job_ids.includes(input.job_id)) {
    const next: AuthorityJobRefRecord = {
      ...prior,
      job_ids: [...prior.job_ids, input.job_id],
    };
    await store.set(fKey, next, { ex: REPORT_JOB_ABSOLUTE_TTL_SECONDS });
  }
  const sKey = sessionJobRefKey(input.session_id);
  const sPrior =
    (await store.get<SessionJobRefRecord>(sKey)) ??
    ({ v: 1 as const, session_id: input.session_id, job_ids: [] } satisfies SessionJobRefRecord);
  if (!sPrior.job_ids.includes(input.job_id)) {
    await store.set(
      sKey,
      { ...sPrior, job_ids: [...sPrior.job_ids, input.job_id] },
      { ex: REPORT_JOB_ABSOLUTE_TTL_SECONDS },
    );
  }
}

export async function releaseAuthorityJobRefs(input: {
  job_id: string;
  session_id: string;
  freeze_id: string;
}): Promise<{ freeze_remaining: number; session_remaining: number }> {
  const store = durableKv();
  const fKey = freezeAuthRefKey(input.session_id, input.freeze_id);
  const prior = await store.get<AuthorityJobRefRecord>(fKey);
  const freeze_ids = (prior?.job_ids ?? []).filter((id) => id !== input.job_id);
  if (freeze_ids.length === 0) await store.del(fKey);
  else {
    await store.set(
      fKey,
      { v: 1 as const, session_id: input.session_id, freeze_id: input.freeze_id, job_ids: freeze_ids },
      { ex: REPORT_JOB_ABSOLUTE_TTL_SECONDS },
    );
  }
  const sKey = sessionJobRefKey(input.session_id);
  const sPrior = await store.get<SessionJobRefRecord>(sKey);
  const session_ids = (sPrior?.job_ids ?? []).filter((id) => id !== input.job_id);
  if (session_ids.length === 0) await store.del(sKey);
  else {
    await store.set(
      sKey,
      { v: 1 as const, session_id: input.session_id, job_ids: session_ids },
      { ex: REPORT_JOB_ABSOLUTE_TTL_SECONDS },
    );
  }
  return { freeze_remaining: freeze_ids.length, session_remaining: session_ids.length };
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

  if (freeze_id) {
    const refs = await releaseAuthorityJobRefs({
      job_id: input.job_id,
      session_id: input.session_id,
      freeze_id,
    });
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
