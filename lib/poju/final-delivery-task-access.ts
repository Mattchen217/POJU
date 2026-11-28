/**
 * Unit B-R1 — browser task credential gate for legacy Phase-4 final-delivery
 * user-facing routes. Internal continue/task relays keep their own secrets.
 */

import { NextResponse } from "next/server";

import {
  assertBrowserTaskCredential,
  bindBrowserTaskCredential,
  isBrowserTaskCredentialFormat,
  type TaskCredentialGateFailure,
} from "@/lib/poju/decision-intake/browser-task-credential";

export function credentialFromFinalDeliveryRequest(input: {
  body?: Record<string, unknown> | null;
  searchParams?: URLSearchParams | null;
  headers?: Headers | null;
}): string {
  const fromBody =
    typeof input.body?.browser_task_credential === "string"
      ? input.body.browser_task_credential.trim()
      : typeof input.body?.task_credential === "string"
        ? input.body.task_credential.trim()
        : "";
  if (fromBody) return fromBody;
  const fromQuery = input.searchParams?.get("browser_task_credential")?.trim() ?? "";
  if (fromQuery) return fromQuery;
  const fromHeader =
    input.headers?.get("x-poju-browser-task-credential")?.trim() ||
    input.headers?.get("x-browser-task-credential")?.trim() ||
    "";
  return fromHeader;
}

export function taskCredentialGateJson(f: TaskCredentialGateFailure): NextResponse {
  return NextResponse.json(
    { ok: false, code: f.code, error: f.error, retryable: false },
    { status: f.status },
  );
}

/** Gate user reads / continue / cancel. Missing binding fail-closes (no job_id bypass). */
export async function requireFinalDeliveryTaskCredential(input: {
  job_id: string;
  session_id: string;
  credential: unknown;
}): Promise<NextResponse | null> {
  const gate = await assertBrowserTaskCredential({
    job_id: input.job_id,
    session_id: input.session_id,
    credential: input.credential,
  });
  if (!gate.ok) return taskCredentialGateJson(gate);
  return null;
}

/** Bind at create / first user attach. */
export async function bindFinalDeliveryTaskCredential(input: {
  job_id: string;
  session_id: string;
  credential: unknown;
}): Promise<NextResponse | null> {
  if (!isBrowserTaskCredentialFormat(input.credential)) {
    return taskCredentialGateJson({
      ok: false,
      status: 401,
      code: "TASK_CREDENTIAL_REQUIRED",
      error: "browser_task_credential required",
    });
  }
  const bound = await bindBrowserTaskCredential({
    job_id: input.job_id,
    session_id: input.session_id,
    credential: String(input.credential),
  });
  if (!bound.ok) return taskCredentialGateJson(bound);
  return null;
}
