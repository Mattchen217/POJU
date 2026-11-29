/**
 * Unit B-R2 — browser task credential gate for legacy Phase-4 final-delivery
 * user-facing routes. Credential is Header-only (never URL / query / path).
 * Internal continue/task relays keep their own secrets.
 */

import { NextResponse } from "next/server";

import {
  assertBrowserTaskCredential,
  bindBrowserTaskCredential,
  isBrowserTaskCredentialFormat,
  type TaskCredentialGateFailure,
} from "@/lib/poju/decision-intake/browser-task-credential";

/** Canonical user-API header. HTTP header names are case-insensitive. */
export const FINAL_DELIVERY_TASK_CREDENTIAL_HEADER = "X-POJU-Task-Credential";

/**
 * Read browser task credential from request Header only.
 * Ignores query string, path, and body — even if present (no URL/body fallback).
 */
export function credentialFromFinalDeliveryRequest(input: {
  headers?: Headers | null;
  /** @deprecated Ignored — query credentials are never accepted (Unit B-R2). */
  searchParams?: URLSearchParams | null;
  /** @deprecated Ignored — body credentials are never accepted (Unit B-R2). */
  body?: Record<string, unknown> | null;
}): string {
  void input.searchParams;
  void input.body;
  const header =
    input.headers?.get(FINAL_DELIVERY_TASK_CREDENTIAL_HEADER)?.trim() ||
    input.headers?.get("x-poju-task-credential")?.trim() ||
    "";
  return header;
}

export function taskCredentialHeaders(credential: string): Record<string, string> {
  return { [FINAL_DELIVERY_TASK_CREDENTIAL_HEADER]: credential.trim() };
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
