/**
 * DI21-E-FU4 — durable proof that a Pivot PASS debit occurred for a ref_id.
 * Unlock stamp recovery must verify this (or pass_usage) — never trust a client
 * `recover_unlock_stamp: true` boolean alone.
 */
import { durableKv } from "@/lib/kv/client";
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from "@/lib/auth/supabase";
import {
  findHouseholdForUser,
  householdPeerUserId,
} from "@/lib/passes/household";

export const PIVOT_UNLOCK_DEBIT_RECEIPT_TTL_SEC = 60 * 60 * 24 * 40;

export type PivotUnlockDebitReceipt = {
  v: 1;
  user_id: string;
  product: "pivot";
  ref_id: string;
  via: "user" | "household";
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
  store?: PivotDebitReceiptStore;
}): Promise<PivotUnlockDebitReceipt> {
  const refId = input.refId.trim();
  const receipt: PivotUnlockDebitReceipt = {
    v: 1,
    user_id: input.userId,
    product: "pivot",
    ref_id: refId,
    via: input.via ?? "user",
    created_at: new Date().toISOString(),
  };
  const store = input.store ?? resolveStore();
  await store.set(pivotUnlockDebitReceiptKey(refId), receipt, {
    ex: PIVOT_UNLOCK_DEBIT_RECEIPT_TTL_SEC,
  });
  return receipt;
}

async function passUsageExists(input: {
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
 * Prove a prior Pivot PASS debit for this ref before allowing stamp recovery.
 * Bound to authenticated user_id + product pivot + ref_id.
 * Household debits still land in pass_usage / receipt under the paying seat —
 * only that seat (or a test-authorized household member mapped onto the same
 * payer id) may recover. Wrong users are rejected.
 */
export async function verifyPivotPassDebitForRecovery(input: {
  userId: string;
  refId: string;
  store?: PivotDebitReceiptStore;
  /** Test hook — skip live Supabase. */
  passUsageExistsFn?: (userId: string, refId: string) => Promise<boolean>;
  findHouseholdFn?: typeof findHouseholdForUser;
}): Promise<
  | { ok: true; source: "receipt" | "pass_usage" | "household_receipt" }
  | { ok: false; reason: "debit_not_found" | "debit_user_mismatch" }
> {
  const refId = input.refId.trim();
  const store = input.store ?? resolveStore();
  const usageFn =
    input.passUsageExistsFn ??
    ((userId: string, rid: string) =>
      passUsageExists({ userId, refId: rid }));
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
    if (raw.user_id === input.userId) {
      return { ok: true, source: "receipt" };
    }
    if (raw.via === "household") {
      const hh = await findHh(input.userId);
      if (
        hh &&
        (hh.seat_a_user_id === raw.user_id || hh.seat_b_user_id === raw.user_id) &&
        (hh.seat_a_user_id === input.userId || hh.seat_b_user_id === input.userId)
      ) {
        return { ok: true, source: "household_receipt" };
      }
    }
    return { ok: false, reason: "debit_user_mismatch" };
  }

  if (await usageFn(input.userId, refId)) {
    return { ok: true, source: "pass_usage" };
  }

  // Household: peer seat paid; caller is authorized household member.
  const hh = await findHh(input.userId);
  const peer = hh ? householdPeerUserId(hh, input.userId) : null;
  if (peer && (await usageFn(peer, refId))) {
    return { ok: true, source: "pass_usage" };
  }

  return { ok: false, reason: "debit_not_found" };
}
