/**
 * Unit B-R2 — browser task credential gate for legacy Phase-4 final-delivery
 * user-facing routes. Credential is Header-only (never URL / query / path).
 * Internal continue/task relays keep their own secrets.
 *
 * Server-only: do not import from client components / browser bundles.
 * Header helpers for the browser live in `final-delivery-task-credential-header.ts`.
 */

import "server-only";

import { NextResponse } from "next/server";

import {
  assertBrowserTaskCredential,
  bindBrowserTaskCredential,
  isBrowserTaskCredentialFormat,
  type TaskCredentialGateFailure,
} from "@/lib/poju/decision-intake/browser-task-credential";
import {
  FINAL_DELIVERY_TASK_CREDENTIAL_HEADER,
  credentialFromFinalDeliveryRequest,
  taskCredentialHeaders,
} from "@/lib/poju/final-delivery-task-credential-header";

export {
  FINAL_DELIVERY_TASK_CREDENTIAL_HEADER,
  credentialFromFinalDeliveryRequest,
  taskCredentialHeaders,
};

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
