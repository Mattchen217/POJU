/**
 * DI21-E-FU4/FU5/FU6 — durable proof that a Pivot PASS debit occurred for a ref_id.
 * Unlock stamp recovery must verify this — never trust a client boolean alone.
 *
 * FU5/FU6:
 * - Receipts are only written after authoritative debits (not admin_unconfigured).
 * - Household peers recover only with via:"household" receipt that carries a
 *   non-empty household_id matching the caller's household, OR pass_usage rows
 *   marked debit_pool=household_shared for that household.
 * - Legacy FU4 via:household receipts without household_id must not authorize peers.
 */
import { durableKv } from "@/lib/kv/client";
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from "@/lib/auth/supabase";
import { findHouseholdForUser } from "@/lib/passes/household";

export const PIVOT_UNLOCK_DEBIT_RECEIPT_TTL_SEC = 60 * 60 * 24 * 40;

export type PivotUnlockDebitReceipt = {
  v: 1;
  user_id: string;
  product: "pivot";
  ref_id: string;
  via: "user" | "household";
  /** Present when via=household — binds recovery to that household id. */
  household_id?: string | null;
  created_at: string;
};

export function pivotUnlockDebitReceiptKey(refId: string): string {
  return `pivot:unlock:debit:${refId.trim()}`;
}

export type PivotDebitReceiptStore = {
  get: <T = unknown>(key: string) => Promise<T | null>;
  set: (
    key: string,
    value: unknown,
    opts?: { ex?: number },
  ) => Promise<unknown>;
};

let testStore: PivotDebitReceiptStore | null = null;

/** @internal */
export function __testOnlySetPivotDebitReceiptStore(
  store: PivotDebitReceiptStore | null,
): void {
  testStore = store;
}

function resolveStore(): PivotDebitReceiptStore {
  if (testStore) return testStore;
  return durableKv() as PivotDebitReceiptStore;
}

export async function recordPivotUnlockDebitReceipt(input: {
  userId: string;
  refId: string;
  via?: "user" | "household";
  householdId?: string | null;
  store?: PivotDebitReceiptStore;
}): Promise<PivotUnlockDebitReceipt> {
  const refId = input.refId.trim();
  let via: "user" | "household" = input.via ?? "user";
  const householdId =
    typeof input.householdId === "string" && input.householdId.trim()
      ? input.householdId.trim()
      : null;
  // FU6: never persist a peer-capable household receipt without household_id.
  if (via === "household" && !householdId) {
    via = "user";
  }
  const receipt: PivotUnlockDebitReceipt = {
    v: 1,
    user_id: input.userId,
    product: "pivot",
    ref_id: refId,
    via,
    household_id: via === "household" ? householdId : null,
    created_at: new Date().toISOString(),
  };
  const store = input.store ?? resolveStore();
  await store.set(pivotUnlockDebitReceiptKey(refId), receipt, {
    ex: PIVOT_UNLOCK_DEBIT_RECEIPT_TTL_SEC,
  });
  return receipt;
}

async function passUsageExistsForUser(input: {
  userId: string;
  refId: string;
}): Promise<boolean> {
  if (!isSupabaseAdminConfigured()) return false;
  try {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("pass_usage")
      .select("id")
      .eq("user_id", input.userId)
      .eq("product", "pivot")
      .eq("ref_id", input.refId.trim())
      .maybeSingle();
    if (error) {
      console.error(
        "[pivot-debit-receipt] pass_usage",
        error.code ?? error.message,
      );
      return false;
    }
    return Boolean(data?.id);
  } catch {
    return false;
  }
}

/**
 * True when any seat recorded a household_shared debit for this household+ref.
 * Personal PASS rows (debit_pool=personal / null) must never match.
 */
async function householdSharedPassUsageExists(input: {
  householdId: string;
  refId: string;
}): Promise<boolean> {
  if (!isSupabaseAdminConfigured()) return false;
  try {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin
      .from("pass_usage")
      .select("id")
      .eq("product", "pivot")
      .eq("ref_id", input.refId.trim())
      .eq("debit_pool", "household_shared")
      .eq("household_id", input.householdId)
      .limit(1)
      .maybeSingle();
    if (error) {
      console.error(
        "[pivot-debit-receipt] household_shared usage",
        error.code ?? error.message,
      );
      return false;
    }
    return Boolean(data?.id);
  } catch {
    return false;
  }
}

/**
 * Prove a prior Pivot PASS debit for this ref before allowing stamp recovery.
 *
 * - Payer: own receipt or own pass_usage.
 * - Household peer: via=household receipt for same household, OR durable
 *   pass_usage with debit_pool=household_shared for that household.
 * - Never authorize a peer from a partner's personal pass_usage alone.
 */
export async function verifyPivotPassDebitForRecovery(input: {
  userId: string;
  refId: string;
  store?: PivotDebitReceiptStore;
  passUsageExistsFn?: (userId: string, refId: string) => Promise<boolean>;
  householdSharedUsageExistsFn?: (
    householdId: string,
    refId: string,
  ) => Promise<boolean>;
  findHouseholdFn?: typeof findHouseholdForUser;
}): Promise<
  | {
      ok: true;
      source:
        | "receipt"
        | "pass_usage"
        | "household_receipt"
        | "household_shared_usage";
    }
  | { ok: false; reason: "debit_not_found" | "debit_user_mismatch" }
> {
  const refId = input.refId.trim();
  const store = input.store ?? resolveStore();
  const usageFn =
    input.passUsageExistsFn ??
    ((userId: string, rid: string) =>
      passUsageExistsForUser({ userId, refId: rid }));
  const sharedUsageFn =
    input.householdSharedUsageExistsFn ??
    ((householdId: string, rid: string) =>
      householdSharedPassUsageExists({ householdId, refId: rid }));
  const findHh = input.findHouseholdFn ?? findHouseholdForUser;

  const raw = await store.get<PivotUnlockDebitReceipt>(
    pivotUnlockDebitReceiptKey(refId),
  );
  if (
    raw &&
    typeof raw === "object" &&
    raw.v === 1 &&
    raw.product === "pivot" &&
    raw.ref_id === refId &&
    typeof raw.user_id === "string"
  ) {
    // Payer may recover from their own receipt even if legacy/missing household_id.
    if (raw.user_id === input.userId) {
      return { ok: true, source: "receipt" };
    }
    if (raw.via === "household") {
      const receiptHh =
        typeof raw.household_id === "string" && raw.household_id.trim()
          ? raw.household_id.trim()
          : "";
      // FU6: legacy FU4 household receipts without household_id cannot authorize peers.
      if (!receiptHh) {
        return { ok: false, reason: "debit_user_mismatch" };
      }
      const hh = await findHh(input.userId);
      if (
        hh &&
        receiptHh === hh.id &&
        (hh.seat_a_user_id === input.userId ||
          hh.seat_b_user_id === input.userId) &&
        (hh.seat_a_user_id === raw.user_id ||
          hh.seat_b_user_id === raw.user_id)
      ) {
        return { ok: true, source: "household_receipt" };
      }
    }
    return { ok: false, reason: "debit_user_mismatch" };
  }

  // Payer's own personal (or any) usage row — never grants peer access.
  if (await usageFn(input.userId, refId)) {
    return { ok: true, source: "pass_usage" };
  }

  // Household peer: only explicit shared-pool ledger proof.
  const hh = await findHh(input.userId);
  if (
    hh &&
    (hh.seat_a_user_id === input.userId || hh.seat_b_user_id === input.userId) &&
    (await sharedUsageFn(hh.id, refId))
  ) {
    return { ok: true, source: "household_shared_usage" };
  }

  return { ok: false, reason: "debit_not_found" };
}
