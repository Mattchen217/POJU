/**
 * DI21-E-FU4 — server-mint Session capability + PASS debit-proven stamp recovery.
 *
 *   pnpm exec tsx scripts/test-di21-e-fu4-session-mint-debit-recovery.ts
 *
 * Kind: function / route-source + MemoryKv. Not live Luna / Upstash / Supabase E2E.
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryKv } from "../lib/kv/memory-kv";
import {
  __testOnlyClearServerMintReservations,
  ensurePivotUnlockStamp,
  initializeAuthoritativeSession,
  mintServerSessionCapabilityId,
  readAuthoritativeSession,
  SessionAuthorityError,
} from "../lib/poju/session-authority/lifecycle";
import {
  __testOnlySetPivotDebitReceiptStore,
  recordPivotUnlockDebitReceipt,
  verifyPivotPassDebitForRecovery,
} from "../lib/passes/pivot-unlock-debit-receipt";
import { recoverPivotUnlockStamp } from "../lib/passes/recover-pivot-unlock-stamp";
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
  seatA: string,
  seatB: string | null,
): HouseholdRow {
  return {
    id: "hh_fu4",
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
  console.log("DI21-E-FU4 server mint + debit-proven recovery\n");
  __testOnlyClearServerMintReservations();

  // ——— P1-A ———
  await check("server init ignores client-proposed predictable UUID", async () => {
    const predictable = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const record = await initializeAuthoritativeSession({
      session_id: predictable,
      original_question: "ignore me",
    });
    assert.notEqual(record.session_id, predictable);
    assert.match(
      record.session_id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  await check("predictable UUID is not accepted as prebound_server_mint", async () => {
    await assert.rejects(
      () =>
        initializeAuthoritativeSession({
          prebound_server_mint: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
          original_question: "no",
        }),
      (e: unknown) =>
        e instanceof SessionAuthorityError &&
        e.code === "invalid_session_request",
    );
  });

  await check("omit session_id → server mints capability", async () => {
    const record = await initializeAuthoritativeSession({
      original_question: "mint",
    });
    assert.ok(record.session_id);
    assert.notEqual(record.session_id, "pending_server_mint");
  });

  await check("prebound mint from mintServerSessionCapabilityId is adopted", async () => {
    const minted = mintServerSessionCapabilityId();
    const record = await initializeAuthoritativeSession({
      prebound_server_mint: minted,
      original_question: "joint-like",
    });
    assert.equal(record.session_id, minted);
  });

  await check("prebound mint cannot be reused (single consumption)", async () => {
    const minted = mintServerSessionCapabilityId();
    await initializeAuthoritativeSession({
      prebound_server_mint: minted,
      original_question: "once",
    });
    await assert.rejects(
      () =>
        initializeAuthoritativeSession({
          prebound_server_mint: minted,
          original_question: "twice",
        }),
      (e: unknown) => e instanceof SessionAuthorityError,
    );
  });

  await check("session route init ignores body.session_id (source)", () => {
    const src = rootRead("app", "api", "poju", "session", "route.ts");
    assert.match(src, /never adopt client-proposed session_id/i);
    assert.ok(!/initializeAuthoritativeSession\(\{\s*session_id:\s*body\.session_id/.test(src));
  });

  await check("createPOJUSession ordinary path omits client mint (source)", () => {
    const src = rootRead("lib", "poju", "session-manager.ts");
    assert.match(src, /pending_server_mint|serverIssuedOverride/);
    assert.match(src, /session_id:\s*null/);
    // Must not call safeRandomUUID for Session bearer ids (comment mentions OK).
    assert.ok(!/=\s*safeRandomUUID\(\)/.test(src));
    assert.ok(!/safeRandomUUID\(\)\s*;/.test(src));
  });

  await check("browser adopts server-returned id (createPOJUSession merge)", async () => {
    // Node path: ordinary create without override mints server id.
    const { createPOJUSession, loadPOJUSession } = await import(
      "../lib/poju/session-manager"
    );
    const { installIntakeR6TestGlobals } = await import(
      "./fixtures/test-browser-globals"
    );
    installIntakeR6TestGlobals("dev_di21_e_fu4");
    const { __resetPojuDbForTests, ensurePojuDbReady } = await import(
      "../lib/db/poju-db"
    );
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    const sid = await createPOJUSession({
      payment_id: "pay_fu4",
      original_question: "adopt server id",
    });
    assert.match(
      sid,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    const loaded = await loadPOJUSession(sid);
    assert.equal(loaded?.session_id, sid);
  });

  // ——— P1-B ———
  const receiptStore = new MemoryKv();
  __testOnlySetPivotDebitReceiptStore(receiptStore);

  await check("no prior PASS usage → recovery rejected; shell stays preview", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "no debit",
    });
    assert.equal(created.session_snapshot.unlock_status, "preview");
    const recovered = await recoverPivotUnlockStamp({
      userId: "user_a",
      refId: created.session_id,
      store: receiptStore,
      passUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
    });
    assert.equal(recovered.ok, false);
    if (!recovered.ok) {
      assert.equal(recovered.error, "recover_requires_pass_debit");
      assert.equal(recovered.status, 403);
    }
    const again = await readAuthoritativeSession(created.session_id);
    assert.equal(again?.session_snapshot.unlock_status, "preview");
  });

  await check("matching debit receipt → recovery unlocks shell", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "has debit",
    });
    await recordPivotUnlockDebitReceipt({
      userId: "user_a",
      refId: created.session_id,
      via: "user",
      store: receiptStore,
    });
    const recovered = await recoverPivotUnlockStamp({
      userId: "user_a",
      refId: created.session_id,
      store: receiptStore,
      passUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
    });
    assert.equal(recovered.ok, true);
    if (recovered.ok) assert.equal(recovered.debit_source, "receipt");
    const shell = await readAuthoritativeSession(created.session_id);
    assert.equal(shell?.session_snapshot.unlock_status, "unlocked");
  });

  await check("wrong user debit receipt → recovery rejected", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "wrong user",
    });
    await recordPivotUnlockDebitReceipt({
      userId: "user_payer",
      refId: created.session_id,
      via: "user",
      store: receiptStore,
    });
    const recovered = await recoverPivotUnlockStamp({
      userId: "user_attacker",
      refId: created.session_id,
      store: receiptStore,
      passUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
    });
    assert.equal(recovered.ok, false);
    if (!recovered.ok) {
      assert.equal(recovered.error, "recover_requires_pass_debit");
      assert.equal(recovered.reason, "debit_user_mismatch");
    }
    const shell = await readAuthoritativeSession(created.session_id);
    assert.equal(shell?.session_snapshot.unlock_status, "preview");
  });

  await check("pass_usage for caller → recovery succeeds", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "usage row",
    });
    const recovered = await recoverPivotUnlockStamp({
      userId: "user_b",
      refId: created.session_id,
      store: new MemoryKv(),
      passUsageExistsFn: async (uid, rid) =>
        uid === "user_b" && rid === created.session_id,
      findHouseholdFn: async () => null,
    });
    assert.equal(recovered.ok, true);
    if (recovered.ok) assert.equal(recovered.debit_source, "pass_usage");
  });

  await check("household via receipt: authorized member succeeds", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "hh ok",
    });
    await recordPivotUnlockDebitReceipt({
      userId: "seat_a",
      refId: created.session_id,
      via: "household",
      householdId: "hh_fu4",
      store: receiptStore,
    });
    const recovered = await recoverPivotUnlockStamp({
      userId: "seat_b",
      refId: created.session_id,
      store: receiptStore,
      passUsageExistsFn: async () => false,
      findHouseholdFn: async (uid) =>
        uid === "seat_b" || uid === "seat_a"
          ? fakeHousehold("seat_a", "seat_b")
          : null,
    });
    assert.equal(recovered.ok, true);
    if (recovered.ok) assert.equal(recovered.debit_source, "household_receipt");
  });

  await check("household via receipt: stranger rejected", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "hh deny",
    });
    await recordPivotUnlockDebitReceipt({
      userId: "seat_a",
      refId: created.session_id,
      via: "household",
      householdId: "hh_fu4",
      store: receiptStore,
    });
    const recovered = await recoverPivotUnlockStamp({
      userId: "stranger",
      refId: created.session_id,
      store: receiptStore,
      passUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
    });
    assert.equal(recovered.ok, false);
  });

  await check("repeated valid recovery is idempotent (no re-debit)", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "idempotent",
    });
    await recordPivotUnlockDebitReceipt({
      userId: "user_c",
      refId: created.session_id,
      store: receiptStore,
    });
    const first = await recoverPivotUnlockStamp({
      userId: "user_c",
      refId: created.session_id,
      store: receiptStore,
      passUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
    });
    const second = await recoverPivotUnlockStamp({
      userId: "user_c",
      refId: created.session_id,
      store: receiptStore,
      passUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
    });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    const shell = await readAuthoritativeSession(created.session_id);
    assert.equal(shell?.session_snapshot.unlock_status, "unlocked");
  });

  await check("stamp failure after debit still allows later recovery", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "stamp fail then recover",
    });
    await recordPivotUnlockDebitReceipt({
      userId: "user_d",
      refId: created.session_id,
      store: receiptStore,
    });
    let calls = 0;
    const failOnce = async (sid: string) => {
      calls += 1;
      if (calls === 1) {
        return { ok: false as const, reason: "stamp_failed" as const };
      }
      return ensurePivotUnlockStamp(sid);
    };
    const first = await recoverPivotUnlockStamp({
      userId: "user_d",
      refId: created.session_id,
      store: receiptStore,
      passUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
      stampFn: failOnce,
    });
    assert.equal(first.ok, false);
    if (!first.ok) {
      assert.equal(first.error, "unlock_stamp_failed");
      assert.equal(first.pass_already_consumed, true);
    }
    const second = await recoverPivotUnlockStamp({
      userId: "user_d",
      refId: created.session_id,
      store: receiptStore,
      passUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
      stampFn: failOnce,
    });
    assert.equal(second.ok, true);
  });

  await check("verify rejects client boolean as evidence (source route)", () => {
    const route = rootRead("app", "api", "passes", "unlock", "route.ts");
    const recover = rootRead("lib", "passes", "recover-pivot-unlock-stamp.ts");
    assert.match(route, /recoverPivotUnlockStamp/);
    assert.match(route, /recordPivotUnlockDebitReceipt/);
    assert.match(recover, /recover_requires_pass_debit/);
    assert.match(recover, /verifyPivotPassDebitForRecovery/);
  });

  await check("verifyPivotPassDebitForRecovery: no evidence → debit_not_found", async () => {
    const r = await verifyPivotPassDebitForRecovery({
      userId: "x",
      refId: crypto.randomUUID(),
      store: new MemoryKv(),
      passUsageExistsFn: async () => false,
      findHouseholdFn: async () => null,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, "debit_not_found");
  });

  __testOnlySetPivotDebitReceiptStore(null);

  console.log(`\nDI21-E-FU4 done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
