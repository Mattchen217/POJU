/**
 * Unit D-R4 — pending→purging fence: register cannot reclaim after delete commit.
 *
 *   pnpm test:unit-d-r4-authority-purging
 */
import assert from "node:assert/strict";

import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { durableKv } from "../lib/kv/client";
import { MemoryKv } from "../lib/kv/memory-kv";
import {
  bindBrowserTaskCredential,
  generateBrowserTaskCredential,
} from "../lib/poju/decision-intake/browser-task-credential";
import {
  acknowledgeReportDelivery,
  deliveryAckKey,
  loadDeliveryAck,
} from "../lib/poju/decision-intake/delivery-ack";
import { di2CompletedReportKey } from "../lib/poju/decision-intake/decision-report-store";
import {
  AuthorityRefError,
  __setAuthorityLifecycleHookForTests,
  ensureReportLifecycleStarted,
  freezeAuthorityLeaseKey,
  purgeReportPersonalContent,
  registerAuthorityJobRefs,
  sessionAuthorityLeaseKey,
} from "../lib/poju/decision-intake/report-data-lifecycle";
import { freezeAuthorityKey } from "../lib/poju/decision-authority/server/freeze-authority";
import { profileAuthorityKey } from "../lib/poju/decision-authority/server/profile-authority";
import { dcLedgerHeadKey } from "../lib/poju/decision-authority/server/ledger-store";

installIntakeR6TestGlobals("dev_unit_d_r4");
if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
  process.env.POJU_AUTHORITY_SIGNING_SECRET = "unit-d-r4-authority-purging-test-secret";
}

const asyncTest = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`PASS ${name}`);
};

function installEvalOnlyCasFacade(): () => void {
  const store = durableKv() as MemoryKv & {
    compareAndSetExact?: unknown;
    compareAndDeleteExact?: unknown;
    eval?: (script: string, keys: string[], args: string[]) => Promise<unknown>;
  };
  const hadSet = store.compareAndSetExact;
  const hadDel = store.compareAndDeleteExact;
  const rawGet = store.get.bind(store);
  const rawSet = store.set.bind(store);
  const rawDel = store.del.bind(store);

  delete store.compareAndSetExact;
  delete store.compareAndDeleteExact;

  store.eval = async (script: string, keys: string[], args: string[]) => {
    const key = keys[0]!;
    const cur = await rawGet(key);
    const curJson = cur == null ? null : JSON.stringify(cur);
    if (script.includes('redis.call("DEL"')) {
      const expected = args[0]!;
      if (curJson == null) return 1;
      if (curJson !== expected) return 0;
      await rawDel(key);
      return 1;
    }
    const expected = args[0]!;
    const nextJson = args[1]!;
    const ex = Number(args[2] ?? "0");
    if (expected === "__ABSENT__") {
      if (curJson != null) return 0;
    } else if (curJson == null || curJson !== expected) {
      return 0;
    }
    await rawSet(key, JSON.parse(nextJson), ex > 0 ? { ex } : undefined);
    return 1;
  };

  return () => {
    delete store.eval;
    if (hadSet) store.compareAndSetExact = hadSet;
    if (hadDel) store.compareAndDeleteExact = hadDel;
  };
}

async function main() {
  console.log("Unit D-R4 authority purging fence tests starting");

  await asyncTest(
    "1. Critical window: after purging CAS / stillOwned, B cannot register then lose Authority to A",
    async () => {
      const session_id = "sess_d_r4_crit";
      const freeze_id = "fz_d_r4_crit";
      const job_a = "job_d_r4_crit_a";
      const job_b = "job_d_r4_crit_b";
      await registerAuthorityJobRefs({ job_id: job_a, session_id, freeze_id });
      await durableKv().set(
        freezeAuthorityKey(session_id, freeze_id),
        { freeze_id, secret: "MUST_NOT_DIE_UNDER_B" },
        { ex: 3600 },
      );
      await durableKv().set(
        profileAuthorityKey(session_id, freeze_id),
        { freeze_id, secret: "PF" },
        { ex: 3600 },
      );
      await ensureReportLifecycleStarted({ job_id: job_a, session_id });

      let bRegisterError: unknown = null;
      let bBecameHolderDuringPurging = false;
      __setAuthorityLifecycleHookForTests({
        beforeFreezeAuthorityDelete: async () => {
          // Deterministic interleave in the D-R3 gap: after stillOwned, before Authority delete.
          try {
            await registerAuthorityJobRefs({ job_id: job_b, session_id, freeze_id });
            const lease = await durableKv().get<{ holders?: string[]; drain?: { phase?: string } }>(
              freezeAuthorityLeaseKey(session_id, freeze_id),
            );
            if (lease?.holders?.includes(job_b) && lease.drain == null) {
              bBecameHolderDuringPurging = true;
            }
          } catch (e) {
            bRegisterError = e;
          }
        },
      });

      try {
        const purged = await purgeReportPersonalContent({
          job_id: job_a,
          session_id,
          freeze_id,
          reason: "ack",
        });
        assert.equal(bBecameHolderDuringPurging, false, "B must not reclaim during purging");
        assert.ok(bRegisterError instanceof AuthorityRefError);
        assert.equal((bRegisterError as AuthorityRefError).code, "AUTH_REF_DRAIN_PURGING");
        assert.equal(purged.ok, true);
        assert.equal(purged.authority.freeze_purged, true);
        assert.equal(await durableKv().get(freezeAuthorityKey(session_id, freeze_id)), null);
        assert.equal(await durableKv().get(profileAuthorityKey(session_id, freeze_id)), null);
        assert.equal(await durableKv().get(freezeAuthorityLeaseKey(session_id, freeze_id)), null);
      } finally {
        __setAuthorityLifecycleHookForTests(null);
      }

      // After drain completes, B can register a fresh lease (re-establish path).
      await registerAuthorityJobRefs({ job_id: job_b, session_id, freeze_id });
      const lease = await durableKv().get<{ holders?: string[]; drain?: unknown }>(
        freezeAuthorityLeaseKey(session_id, freeze_id),
      );
      assert.deepEqual(lease?.holders, [job_b]);
      assert.equal(lease?.drain, null);
    },
  );

  await asyncTest(
    "2. Session/DC Ledger: same purging window blocks register reclaim",
    async () => {
      const session_id = "sess_d_r4_ledger";
      const freeze_id = "fz_d_r4_ledger";
      const job_id = "job_d_r4_ledger_a";
      await registerAuthorityJobRefs({ job_id, session_id, freeze_id });
      const ledgerHead = dcLedgerHeadKey(session_id);
      await durableKv().set(ledgerHead, { commit_version: 1 }, { ex: 3600 });
      await durableKv().set(freezeAuthorityKey(session_id, freeze_id), { x: 1 }, { ex: 3600 });
      await durableKv().set(profileAuthorityKey(session_id, freeze_id), { x: 1 }, { ex: 3600 });
      await ensureReportLifecycleStarted({ job_id, session_id });

      let sessionRegisterCode: string | null = null;
      __setAuthorityLifecycleHookForTests({
        beforeSessionAuthorityDelete: async () => {
          // Different freeze so Freeze register can succeed; Session lease is shared and purging.
          try {
            await registerAuthorityJobRefs({ job_id: "job_d_r4_ledger_b", session_id, freeze_id: "fz_other" });
          } catch (e) {
            if (e instanceof AuthorityRefError) sessionRegisterCode = e.code;
          }
        },
      });

      try {
        const purged = await purgeReportPersonalContent({
          job_id,
          session_id,
          freeze_id,
          reason: "ack",
        });
        assert.equal(sessionRegisterCode, "AUTH_REF_DRAIN_PURGING");
        assert.equal(purged.authority.ledger_purged, true);
        assert.equal(await durableKv().get(sessionAuthorityLeaseKey(session_id)), null);
        assert.equal(await durableKv().get(ledgerHead), null);
      } finally {
        __setAuthorityLifecycleHookForTests(null);
      }
    },
  );

  await asyncTest(
    "3. Freeze delete ok + Profile delete fail → ACK retry finishes Profile + lease",
    async () => {
      const session_id = "sess_d_r4_partial";
      const job_id = "job_d_r4_partial";
      const freeze_id = "fz_d_r4_partial";
      const credential = generateBrowserTaskCredential();
      await bindBrowserTaskCredential({ job_id, session_id, credential, freeze_id });
      const { confirmReportLifecycleCompleted } = await import(
        "../lib/poju/decision-intake/report-data-lifecycle"
      );
      await confirmReportLifecycleCompleted({ job_id, session_id, freeze_id });
      const freezeKey = freezeAuthorityKey(session_id, freeze_id);
      const profileKey = profileAuthorityKey(session_id, freeze_id);
      await durableKv().set(freezeKey, { freeze_id, body: "FZ" }, { ex: 3600 });
      await durableKv().set(profileKey, { freeze_id, body: "PF" }, { ex: 3600 });

      const integrity = "f".repeat(64);
      await durableKv().set(
        deliveryAckKey(job_id),
        {
          v: 1,
          job_id,
          session_id,
          content_integrity: integrity,
          acked_at: "2026-12-01T00:00:00.000Z",
          purge_attempted_at: null,
          purge_completed_at: null,
          purge_pending: true,
        },
        { ex: 3600 },
      );
      await durableKv().set(di2CompletedReportKey(session_id, job_id), { secret: "REPORT" }, { ex: 3600 });

      const store = durableKv() as { del: (...keys: string[]) => Promise<number> };
      const origDel = store.del.bind(store);
      store.del = async (...keys: string[]) => {
        if (keys.some((k) => k === profileKey)) throw new Error("forced profile delete failure");
        return origDel(...keys);
      };

      try {
        const first = await acknowledgeReportDelivery({
          session_id,
          job_id,
          browser_task_credential: credential,
          content_integrity: integrity,
          local_persisted: true,
        });
        assert.equal(first.ok, true);
        if (!first.ok) return;
        assert.equal(first.purged, false);
        assert.equal(first.outcome, "acked_purge_pending");
        assert.equal((await loadDeliveryAck(job_id))?.purge_completed_at, null);
        // Freeze may already be gone; Profile must remain; lease must remain (purging).
        assert.equal(await durableKv().get(freezeKey), null);
        assert.ok(await durableKv().get(profileKey));
        const lease = await durableKv().get<{ drain?: { phase?: string; token?: string } }>(
          freezeAuthorityLeaseKey(session_id, freeze_id),
        );
        assert.ok(lease?.drain);
        assert.equal(lease!.drain!.phase, "purging");
      } finally {
        store.del = origDel;
      }

      const second = await acknowledgeReportDelivery({
        session_id,
        job_id,
        browser_task_credential: credential,
        content_integrity: integrity,
        local_persisted: true,
      });
      assert.equal(second.ok, true);
      if (!second.ok) return;
      assert.equal(second.purged, true);
      assert.ok((await loadDeliveryAck(job_id))?.purge_completed_at);
      assert.equal(await durableKv().get(freezeKey), null);
      assert.equal(await durableKv().get(profileKey), null);
      assert.equal(await durableKv().get(freezeAuthorityLeaseKey(session_id, freeze_id)), null);
    },
  );

  await asyncTest(
    "4. Lua CAS facade: purging window still refuses register reclaim",
    async () => {
      const restore = installEvalOnlyCasFacade();
      try {
        const session_id = "sess_d_r4_lua";
        const freeze_id = "fz_d_r4_lua";
        const job_a = "job_d_r4_lua_a";
        const job_b = "job_d_r4_lua_b";
        await registerAuthorityJobRefs({ job_id: job_a, session_id, freeze_id });
        await durableKv().set(freezeAuthorityKey(session_id, freeze_id), { x: 1 }, { ex: 60 });
        await durableKv().set(profileAuthorityKey(session_id, freeze_id), { x: 1 }, { ex: 60 });
        await ensureReportLifecycleStarted({ job_id: job_a, session_id });

        let code: string | null = null;
        __setAuthorityLifecycleHookForTests({
          beforeFreezeAuthorityDelete: async () => {
            try {
              await registerAuthorityJobRefs({ job_id: job_b, session_id, freeze_id });
            } catch (e) {
              if (e instanceof AuthorityRefError) code = e.code;
            }
          },
        });
        try {
          const purged = await purgeReportPersonalContent({
            job_id: job_a,
            session_id,
            freeze_id,
            reason: "ack",
          });
          assert.equal(code, "AUTH_REF_DRAIN_PURGING");
          assert.equal(purged.authority.freeze_purged, true);
        } finally {
          __setAuthorityLifecycleHookForTests(null);
        }
      } finally {
        restore();
      }
    },
  );

  console.log("Unit D-R4 authority purging fence tests complete");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
