/**
 * Unit B — originating-browser storage for the raw task credential.
 * IndexedDB only; never localStorage / URL / analytics.
 *
 * B-R1: pending credentials are persisted to IndexedDB BEFORE the server start
 * request, so a tab close after create but before job association does not lose
 * the only recoverable secret.
 */

import { getPojuDb, ensurePojuDbReady } from "@/lib/db/poju-db";

export type ReportTaskCredentialRow = {
  /** `${session_id}:${job_id}` — pending uses job_id `__pending__`. */
  id: string;
  session_id: string;
  job_id: string;
  /** Raw browser task credential (256-bit). */
  credential: string;
  created_at: number;
  updated_at: number;
};

/** Stable pending slot until server returns job_id. */
export const PENDING_REPORT_JOB_ID = "__pending__";

function rowId(session_id: string, job_id: string): string {
  return `${session_id}:${job_id}`;
}

/** Browser-safe 256-bit credential (base64url). */
export function generateBrowserTaskCredentialClient(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function saveReportTaskCredential(input: {
  session_id: string;
  job_id: string;
  credential: string;
}): Promise<void> {
  const db = await ensurePojuDbReady();
  const now = Date.now();
  const id = rowId(input.session_id, input.job_id);
  const prior = await db.report_task_credentials.get(id);
  const row: ReportTaskCredentialRow = {
    id,
    session_id: input.session_id,
    job_id: input.job_id,
    credential: input.credential.trim(),
    created_at: prior?.created_at ?? now,
    updated_at: now,
  };
  await db.report_task_credentials.put(row);
}

export async function loadReportTaskCredential(
  session_id: string,
  job_id: string,
): Promise<string | null> {
  const db = await ensurePojuDbReady();
  const row = await db.report_task_credentials.get(rowId(session_id, job_id));
  const c = row?.credential?.trim() ?? "";
  return c.length > 0 ? c : null;
}

export async function deleteReportTaskCredential(session_id: string, job_id: string): Promise<void> {
  const db = await ensurePojuDbReady();
  await db.report_task_credentials.delete(rowId(session_id, job_id));
}

/**
 * Resolve credential for start: reuse prior job credential when resuming,
 * otherwise mint and persist to IndexedDB pending slot BEFORE any network call.
 */
export async function resolveCredentialForReportStart(input: {
  session_id: string;
  pending_job_id?: string | null;
}): Promise<string> {
  const pendingJob = input.pending_job_id?.trim() || "";
  if (pendingJob) {
    const existing = await loadReportTaskCredential(input.session_id, pendingJob);
    if (existing) return existing;
  }
  const pendingSlot = await loadReportTaskCredential(input.session_id, PENDING_REPORT_JOB_ID);
  if (pendingSlot) return pendingSlot;

  const minted = generateBrowserTaskCredentialClient();
  await saveReportTaskCredential({
    session_id: input.session_id,
    job_id: PENDING_REPORT_JOB_ID,
    credential: minted,
  });
  // Confirm durable write before the caller may hit the network.
  const confirmed = await loadReportTaskCredential(input.session_id, PENDING_REPORT_JOB_ID);
  if (!confirmed || confirmed !== minted) {
    throw new Error("FAILED_TO_PERSIST_PENDING_BROWSER_TASK_CREDENTIAL");
  }
  return minted;
}

/**
 * After server returns job_id, associate the pending credential with that job.
 * Idempotent across tabs / retries that reuse the same credential.
 */
export async function persistCredentialAfterStart(input: {
  session_id: string;
  job_id: string;
  credential: string;
}): Promise<void> {
  await saveReportTaskCredential(input);
  const confirmed = await loadReportTaskCredential(input.session_id, input.job_id);
  if (!confirmed || confirmed !== input.credential.trim()) {
    throw new Error("FAILED_TO_ASSOCIATE_BROWSER_TASK_CREDENTIAL");
  }
  const pending = await loadReportTaskCredential(input.session_id, PENDING_REPORT_JOB_ID);
  if (pending && pending === input.credential.trim()) {
    await deleteReportTaskCredential(input.session_id, PENDING_REPORT_JOB_ID);
  }
}
