/**
 * Client-safe Final Delivery task-credential header helpers.
 *
 * Must stay free of `next/server`, `node:*`, and durable KV — browser poll /
 * create paths import this module. Server gates live in
 * `final-delivery-task-access.ts`.
 */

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
