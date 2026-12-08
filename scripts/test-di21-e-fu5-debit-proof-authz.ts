/**
 * DI21-E-FU5 — authoritative debit proof + household shared-pool recovery authz.
 *
 *   pnpm exec tsx scripts/test-di21-e-fu5-debit-proof-authz.ts
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryKv } from "../lib/kv/memory-kv";
import {
  isAdminUnconfiguredPassResult,
  isAuthoritativePassDebit,
} from "../lib/passes/authoritative-pass-debit";
import {
  __testOnlySetPivotDebitReceiptStore,
  recordPivotUnlockDebitReceipt,
  verifyPivotPassDebitForRecovery,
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

function fakeHousehold(seatA: string, seatB: string | null): HouseholdRow {
  return {
    id: "hh_fu5",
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
  console.log("DI21-E-FU5 debit proof / household authz\n");

  // ——— P1-B1 ———
  await check("admin_unconfigured is not an authoritative debit", () => {
    assert.equal(
      isAuthoritativePassDebit({ ok: true, reason: "admin_unconfigured" }),
      false,
    );
    assert.equal(isAdminUnconfiguredPassResult({ ok: true, reason: "admin_unconfigured" }), true);
    assert.equal(isAuthoritativePassDebit({ ok: true, reason: "consumed" }), true);
    assert.equal(isAuthoritativePassDebit({ ok: true, reason: "already_consumed" }), true);
    assert.equal(isAuthoritativePassDebit({ ok: false, reason: "consumed" }), false);
  });

  await check("unlock route rejects admin_unconfigured before receipt (source)", () => {
    const src = rootRead("app", "api", "passes", "unlock", "route.ts");
    assert.match(src, /isAuthoritativePassDebit/);
    assert.match(src, /debit_service_unavailable/);
    assert.match(src, /admin_unconfigured/);
    assert.match(src, /recordPivotUnlockDebitReceipt/);
  });

  await check("simulated admin_unconfigured cannot mint receipt or unlock", async () => {
    const store = new MemoryKv();
    __testOnlySetPivotDebitReceiptStore(store);
    const created = await initializeAuthoritativeSession({
      original_question: "admin_unconfigured gate",
    });
    // Mimic unlock gate: do not write receipt when not authoritative.
    const soft = { ok: true as const, reason: "admin_unconfigured" };
    assert.equal(isAuthoritativePassDebit(soft), false);
    if (isAuthoritativePassDebit(soft)) {
      await recordPivotUnlockDebitReceipt({
        userId: "user_x",
        refId: created.session_id,
        store,
      });
    }
    const debit = await verifyPivotPassDebitForRecovery({
      userId: "user_x",
      refId: created.session_id,
      store,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
    });
    assert.equal(debit.ok, false);
    const recovered = await recoverPivotUnlockStamp({
      userId: "user_x",
      refId: created.session_id,
      store,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
    });
    assert.equal(recovered.ok, false);
    const shell = await readAuthoritativeSession(created.session_id);
    assert.equal(shell?.session_snapshot.unlock_status, "preview");
    __testOnlySetPivotDebitReceiptStore(null);
  });

  // ——— P1-B2 ———
  const receiptStore = new MemoryKv();
  __testOnlySetPivotDebitReceiptStore(receiptStore);

  await check("no debit evidence → rejected", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "none",
    });
    const r = await recoverPivotUnlockStamp({
      userId: "a",
      refId: created.session_id,
      store: receiptStore,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
    });
    assert.equal(r.ok, false);
  });

  await check("personal debit by A: A recovers; peer B rejected when receipt absent", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "personal A",
    });
    // No KV receipt — only personal pass_usage for A.
    const forA = await recoverPivotUnlockStamp({
      userId: "seat_a",
      refId: created.session_id,
      store: new MemoryKv(),
      passUsageExistsFn: async (uid, rid) =>
        uid === "seat_a" && rid === created.session_id,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async (uid) =>
        uid === "seat_a" || uid === "seat_b"
          ? fakeHousehold("seat_a", "seat_b")
          : null,
    });
    assert.equal(forA.ok, true);

    const created2 = await initializeAuthoritativeSession({
      original_question: "personal A peer B",
    });
    const forB = await recoverPivotUnlockStamp({
      userId: "seat_b",
      refId: created2.session_id,
      store: new MemoryKv(),
      // A has personal usage; B does not. Shared-pool proof absent.
      passUsageExistsFn: async (uid, rid) =>
        uid === "seat_a" && rid === created2.session_id,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async (uid) =>
        uid === "seat_a" || uid === "seat_b"
          ? fakeHousehold("seat_a", "seat_b")
          : null,
    });
    assert.equal(forB.ok, false);
    if (!forB.ok) assert.equal(forB.status, 403);
    const shell = await readAuthoritativeSession(created2.session_id);
    assert.equal(shell?.session_snapshot.unlock_status, "preview");
  });

  await check("shared household debit: authorized B recovers via household_shared usage", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "shared pool",
    });
    const r = await recoverPivotUnlockStamp({
      userId: "seat_b",
      refId: created.session_id,
      store: new MemoryKv(),
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async (hhId, rid) =>
        hhId === "hh_fu5" && rid === created.session_id,
      findHouseholdFn: async (uid) =>
        uid === "seat_a" || uid === "seat_b"
          ? fakeHousehold("seat_a", "seat_b")
          : null,
    });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.debit_source, "household_shared_usage");
  });

  await check("shared household via receipt: authorized B recovers", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "hh receipt",
    });
    await recordPivotUnlockDebitReceipt({
      userId: "seat_a",
      refId: created.session_id,
      via: "household",
      householdId: "hh_fu5",
      store: receiptStore,
    });
    const r = await recoverPivotUnlockStamp({
      userId: "seat_b",
      refId: created.session_id,
      store: receiptStore,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () => fakeHousehold("seat_a", "seat_b"),
    });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.debit_source, "household_receipt");
  });

  await check("unrelated household member rejected", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "stranger hh",
    });
    await recordPivotUnlockDebitReceipt({
      userId: "seat_a",
      refId: created.session_id,
      via: "household",
      householdId: "hh_fu5",
      store: receiptStore,
    });
    const r = await recoverPivotUnlockStamp({
      userId: "other_hh_member",
      refId: created.session_id,
      store: receiptStore,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () => fakeHousehold("x", "other_hh_member"),
    });
    assert.equal(r.ok, false);
  });

  await check("repeated authorized recovery idempotent", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "idem",
    });
    await recordPivotUnlockDebitReceipt({
      userId: "user_c",
      refId: created.session_id,
      store: receiptStore,
    });
    const a = await recoverPivotUnlockStamp({
      userId: "user_c",
      refId: created.session_id,
      store: receiptStore,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
    });
    const b = await recoverPivotUnlockStamp({
      userId: "user_c",
      refId: created.session_id,
      store: receiptStore,
      passUsageExistsFn: async () => false,
      householdSharedUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
    });
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
  });

  await check("migration marks household_shared distinctly (source)", () => {
    const sql = rootRead(
      "supabase",
      "migrations",
      "20261208_pass_usage_debit_pool.sql",
    );
    assert.match(sql, /household_shared/);
    assert.match(sql, /debit_pool/);
    assert.match(sql, /household_id/);
  });

  await check("consumePassSmart exposes debitPool shared vs personal (source)", () => {
    const src = rootRead("lib", "passes", "consume-pass-smart.ts");
    assert.match(src, /household_shared/);
    assert.match(src, /debitPool/);
  });

  __testOnlySetPivotDebitReceiptStore(null);

  console.log(`\nDI21-E-FU5 done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
