/**
 * DI21-E-FU5 — distinguish real PASS debits from soft "ok" paths.
 * `admin_unconfigured` is not a debit and must never mint unlock receipts.
 */
import type { ConsumePassResult } from "@/lib/passes/consume-pass";

/** Reasons that mean a durable ledger debit happened (or already did). */
const AUTHORITATIVE_DEBIT_REASONS = new Set([
  "consumed",
  "already_consumed",
]);

/**
 * True only when the consume result proves a real (or prior) PASS debit.
 * `ok: true` alone is insufficient — excludes admin_unconfigured and similar.
 */
export function isAuthoritativePassDebit(
  result: Pick<ConsumePassResult, "ok" | "reason">,
): boolean {
  if (!result.ok) return false;
  const reason = typeof result.reason === "string" ? result.reason.trim() : "";
  return AUTHORITATIVE_DEBIT_REASONS.has(reason);
}

export function isAdminUnconfiguredPassResult(
  result: Pick<ConsumePassResult, "ok" | "reason">,
): boolean {
  return result.ok === true && result.reason === "admin_unconfigured";
}
