/**
 * DI21-E-FU4/FU5 — recover Pivot durable-shell unlock after a proven PASS debit.
 */
import { ensurePivotUnlockStamp } from "@/lib/poju/session-authority/lifecycle";
import {
  verifyPivotPassDebitForRecovery,
  type PivotDebitReceiptStore,
} from "@/lib/passes/pivot-unlock-debit-receipt";

export type RecoverPivotUnlockResult =
  | {
      ok: true;
      reason: "stamp_recovered";
      debit_source:
        | "receipt"
        | "pass_usage"
        | "household_receipt"
        | "household_shared_usage";
    }
  | {
      ok: false;
      error: "recover_requires_pass_debit" | "unlock_stamp_failed";
      reason: string;
      status: 403 | 503;
      pass_already_consumed: boolean;
    };

/**
 * Verify durable debit for (user, pivot, ref), then stamp shell unlocked.
 * Idempotent when already unlocked. Never debits PASS.
 */
export async function recoverPivotUnlockStamp(input: {
  userId: string;
  refId: string;
  store?: PivotDebitReceiptStore;
  passUsageExistsFn?: (userId: string, refId: string) => Promise<boolean>;
  householdSharedUsageExistsFn?: (
    householdId: string,
    refId: string,
  ) => Promise<boolean>;
  findHouseholdFn?: Parameters<
    typeof verifyPivotPassDebitForRecovery
  >[0]["findHouseholdFn"];
  stampFn?: typeof ensurePivotUnlockStamp;
}): Promise<RecoverPivotUnlockResult> {
  const debit = await verifyPivotPassDebitForRecovery({
    userId: input.userId,
    refId: input.refId,
    store: input.store,
    passUsageExistsFn: input.passUsageExistsFn,
    householdSharedUsageExistsFn: input.householdSharedUsageExistsFn,
    findHouseholdFn: input.findHouseholdFn,
  });
  if (!debit.ok) {
    return {
      ok: false,
      error: "recover_requires_pass_debit",
      reason: debit.reason,
      status: 403,
      pass_already_consumed: false,
    };
  }
  const stampFn = input.stampFn ?? ensurePivotUnlockStamp;
  const stamp = await stampFn(input.refId);
  if (!stamp.ok) {
    return {
      ok: false,
      error: "unlock_stamp_failed",
      reason: stamp.reason,
      status: 503,
      pass_already_consumed: true,
    };
  }
  return {
    ok: true,
    reason: "stamp_recovered",
    debit_source: debit.source,
  };
}
