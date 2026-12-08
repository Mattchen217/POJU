/**
 * DI21-E-FU6 — household_id-bound receipts + idempotent debit household binding.
 *
 *   pnpm exec tsx scripts/test-di21-e-fu6-household-bound-recovery.ts
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryKv } from "../lib/kv/memory-kv";
import {
  isAuthoritativePassDebit,
  isAdminUnconfiguredPassResult,
} from "../lib/passes/authoritative-pass-debit";
import {
  __testOnlySetPivotDebitReceiptStore,
  pivotUnlockDebitReceiptKey,
  recordPivotUnlockDebitReceipt,
  verifyPivotPassDebitForRecovery,
  type PivotUnlockDebitReceipt,
} from "../lib/passes/pivot-unlock-debit-receipt";
import { recoverPivotUnlockStamp } from "../lib/passes/recover-pivot-unlock-stamp";
import {
  initializeAuthoritativeSession,
  readAuthoritativeSession,
} from "../lib/poju/session-authority/lifecycle";
import type { HouseholdRow } from "../lib/passes/household-types";

let passed = 0;
let failed = 0;

async function check(label: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (e) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    console.error(e);
  }
}

function rootRead(...parts: string[]): string {
  return readFileSync(join(process.cwd(), ...parts), "utf8");
}

function fakeHousehold(
  id: string,
  seatA: string,
  seatB: string | null,
): HouseholdRow {
  return {
    id,
    plan: "duo",
    status: "active",
    seat_a_user_id: seatA,
    seat_b_user_id: seatB,
    shared_sub_balance: 10,
    quota: 30,
    stripe_subscription_id: null,
    current_period_end: null,
    seat_invite_token: null,
    seat_invite_email: null,
    seat_invite_expires_at: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
}

async function main() {
  console.log("DI21-E-FU6 household-bound recovery\n");
  const store = new MemoryKv();
  __testOnlySetPivotDebitReceiptStore(store);

  await check("legacy FU4 via:household without household_id: peer rejected; payer allowed", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "legacy receipt",
    });
    // Simulate FU4-era receipt written directly into KV (bypass record helper).
    const legacy: PivotUnlockDebitReceipt = {
      v: 1,
      user_id: "seat_a",
      product: "pivot",
      ref_id: created.session_id,
      via: "household",
      created_at: new Date().toISOString(),
    };
    await store.set(pivotUnlockDebitReceiptKey(created.session_id), legacy, {
      ex: 3600,
    });

    const peer = await recoverPivotUnlockStamp({
      userId: "seat_b",
      refId: created.session_id,
      store,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () => fakeHousehold("hh_now", "seat_a", "seat_b"),
    });
    assert.equal(peer.ok, false);

    const payer = await recoverPivotUnlockStamp({
      userId: "seat_a",
      refId: created.session_id,
      store,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () => fakeHousehold("hh_now", "seat_a", "seat_b"),
    });
    assert.equal(payer.ok, true);
  });

  await check("household receipt with matching household_id: peer allowed", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "match hh",
    });
    await recordPivotUnlockDebitReceipt({
      userId: "seat_a",
      refId: created.session_id,
      via: "household",
      householdId: "hh_1",
      store,
    });
    const peer = await recoverPivotUnlockStamp({
      userId: "seat_b",
      refId: created.session_id,
      store,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () => fakeHousehold("hh_1", "seat_a", "seat_b"),
    });
    assert.equal(peer.ok, true);
    if (peer.ok) assert.equal(peer.debit_source, "household_receipt");
  });

  await check("household receipt with mismatched household_id: peer rejected", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "mismatch hh",
    });
    await recordPivotUnlockDebitReceipt({
      userId: "seat_a",
      refId: created.session_id,
      via: "household",
      householdId: "hh_1",
      store,
    });
    const peer = await recoverPivotUnlockStamp({
      userId: "seat_b",
      refId: created.session_id,
      store,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () => fakeHousehold("hh_2", "seat_a", "seat_b"),
    });
    assert.equal(peer.ok, false);
  });

  await check("H1 shared debit → H2 retry must not mint H2 peer receipt", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "h1 to h2",
    });
    // Simulate consumePassSmart after RPC returns already_consumed flex (foreign hh).
    const consumed = {
      ok: true as const,
      reason: "already_consumed",
      debitPool: "personal" as const,
      householdId: null as string | null,
    };
    assert.equal(isAuthoritativePassDebit(consumed), true);
    const shared =
      consumed.debitPool === "household_shared" &&
      typeof consumed.householdId === "string" &&
      Boolean(consumed.householdId.trim());
    const receipt = await recordPivotUnlockDebitReceipt({
      userId: "seat_a",
      refId: created.session_id,
      via: shared ? "household" : "user",
      householdId: shared ? consumed.householdId : null,
      store,
    });
    assert.equal(receipt.via, "user");
    assert.equal(receipt.household_id, null);

    const h2Peer = await recoverPivotUnlockStamp({
      userId: "seat_b_h2",
      refId: created.session_id,
      store,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async (hhId) => hhId === "hh_2",
      findHouseholdFn: async () =>
        fakeHousehold("hh_2", "seat_a", "seat_b_h2"),
    });
    assert.equal(h2Peer.ok, false);

    // Payer still recovers via own receipt / usage.
    const payer = await recoverPivotUnlockStamp({
      userId: "seat_a",
      refId: created.session_id,
      store,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () =>
        fakeHousehold("hh_2", "seat_a", "seat_b_h2"),
    });
    assert.equal(payer.ok, true);
  });

  await check("same-household idempotent shared: peer still allowed via ledger", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "same hh idem",
    });
    const r = await recoverPivotUnlockStamp({
      userId: "seat_b",
      refId: created.session_id,
      store: new MemoryKv(),
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async (hhId, rid) =>
        hhId === "hh_1" && rid === created.session_id,
      findHouseholdFn: async () => fakeHousehold("hh_1", "seat_a", "seat_b"),
    });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.debit_source, "household_shared_usage");
  });

  await check("personal debit by household payer: peer rejected", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "personal peer deny",
    });
    const r = await recoverPivotUnlockStamp({
      userId: "seat_b",
      refId: created.session_id,
      store: new MemoryKv(),
      passUsageExistsFn: async (uid, rid) =>
        uid === "seat_a" && rid === created.session_id,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () => fakeHousehold("hh_1", "seat_a", "seat_b"),
    });
    assert.equal(r.ok, false);
  });

  await check("recordPivotUnlockDebitReceipt refuses household without id", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "coerce",
    });
    const receipt = await recordPivotUnlockDebitReceipt({
      userId: "seat_a",
      refId: created.session_id,
      via: "household",
      householdId: null,
      store,
    });
    assert.equal(receipt.via, "user");
    assert.equal(receipt.household_id, null);
  });

  await check("admin_unconfigured: no receipt / no unlock", async () => {
    const soft = { ok: true as const, reason: "admin_unconfigured" };
    assert.equal(isAuthoritativePassDebit(soft), false);
    assert.equal(isAdminUnconfiguredPassResult(soft), true);
    const created = await initializeAuthoritativeSession({
      original_question: "admin soft",
    });
    if (isAuthoritativePassDebit(soft)) {
      await recordPivotUnlockDebitReceipt({
        userId: "u",
        refId: created.session_id,
        store,
      });
    }
    const r = await verifyPivotPassDebitForRecovery({
      userId: "u",
      refId: created.session_id,
      store,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
    });
    assert.equal(r.ok, false);
    const shell = await readAuthoritativeSession(created.session_id);
    assert.equal(shell?.session_snapshot.unlock_status, "preview");
  });

  await check("repeated valid recovery idempotent", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "idem",
    });
    await recordPivotUnlockDebitReceipt({
      userId: "user_c",
      refId: created.session_id,
      store,
    });
    const a = await recoverPivotUnlockStamp({
      userId: "user_c",
      refId: created.session_id,
      store,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
    });
    const b = await recoverPivotUnlockStamp({
      userId: "user_c",
      refId: created.session_id,
      store,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
    });
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
  });

  await check("FU6 migration binds already_consumed to household_id (source)", () => {
    const sql = rootRead(
      "supabase",
      "migrations",
      "20261208_pass_usage_household_idempotency_bind.sql",
    );
    assert.match(sql, /existing_hh/);
    assert.match(sql, /debit_household_id/);
    assert.match(sql, /existing_hh = target_household_id/);
  });

  await check("consumePassSmart requires debitHouseholdId === current hh (source)", () => {
    const src = rootRead("lib", "passes", "consume-pass-smart.ts");
    assert.match(src, /debitHouseholdId === hh\.id/);
  });

  __testOnlySetPivotDebitReceiptStore(null);

  console.log(`\nDI21-E-FU6 done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
