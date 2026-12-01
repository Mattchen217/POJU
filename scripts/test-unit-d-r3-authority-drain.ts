/**
 * Unit D-R3 — Authority lease drain fence (release vs register race + delete-failure recovery).
 *
 *   pnpm test:unit-d-r3-authority-drain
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
  __setAuthorityLifecycleHookForTests,
  completeFreezeDrain,
  ensureReportLifecycleStarted,
  freezeAuthorityLeaseKey,
  freezeDrainStillOwned,
  purgeReportPersonalContent,
  registerAuthorityJobRefs,
  releaseAuthorityJobRefs,
  sessionAuthorityLeaseKey,
} from "../lib/poju/decision-intake/report-data-lifecycle";
import { freezeAuthorityKey } from "../lib/poju/decision-authority/server/freeze-authority";
import { profileAuthorityKey } from "../lib/poju/decision-authority/server/profile-authority";

installIntakeR6TestGlobals("dev_unit_d_r3");
if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
  process.env.POJU_AUTHORITY_SIGNING_SECRET = "unit-d-r3-authority-drain-test-secret";
}

const asyncTest = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`PASS ${name}`);
};

/**
 * Minimal Redis-eval adapter over MemoryKv semantics — proves the Lua CAS branch
 * (used when compareAndSetExact is absent) matches the MemoryKv path.
 */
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
  console.log("Unit D-R3 authority drain fence tests starting");

  await asyncTest(
    "1. Interleaving: A drain claimed → B registers → A must not delete B's Authority",
    async () => {
      const session_id = "sess_d_r3_race";
      const freeze_id = "fz_d_r3_race";
      await registerAuthorityJobRefs({ job_id: "job_a", session_id, freeze_id });
      await durableKv().set(
        freezeAuthorityKey(session_id, freeze_id),
        { freeze_id, secret: "A_THEN_B" },
        { ex: 3600 },
      );
      await durableKv().set(
        profileAuthorityKey(session_id, freeze_id),
        { freeze_id, secret: "PF" },
        { ex: 3600 },
      );
      await ensureReportLifecycleStarted({ job_id: "job_a", session_id });

      __setAuthorityLifecycleHookForTests({
        afterFreezeDrainClaimed: async () => {
          // Deterministic interleave: B registers after A's drain claim and before begin/delete.
          await registerAuthorityJobRefs({ job_id: "job_b", session_id, freeze_id });
        },
      });

      try {
        const purged = await purgeReportPersonalContent({
          job_id: "job_a",
          session_id,
          freeze_id,
          reason: "ack",
        });
        // Content keys for job_a are gone; Freeze/Profile must remain for job_b.
        assert.equal(await durableKv().get(freezeAuthorityKey(session_id, freeze_id)) != null, true);
        assert.equal(await durableKv().get(profileAuthorityKey(session_id, freeze_id)) != null, true);
        assert.equal(purged.authority.shared_freeze_retained, true);
        assert.equal(purged.authority.freeze_purged, false);

        const lease = await durableKv().get<{ holders?: string[]; drain?: unknown }>(
          freezeAuthorityLeaseKey(session_id, freeze_id),
        );
        assert.ok(lease);
        assert.deepEqual(lease!.holders, ["job_b"]);
        assert.equal(lease!.drain, null);
      } finally {
        __setAuthorityLifecycleHookForTests(null);
      }

      // job_b can still release/drain normally as last holder.
      await ensureReportLifecycleStarted({ job_id: "job_b", session_id });
      const last = await purgeReportPersonalContent({
        job_id: "job_b",
        session_id,
        freeze_id,
        reason: "ack",
      });
      assert.equal(last.ok, true);
      assert.equal(await durableKv().get(freezeAuthorityKey(session_id, freeze_id)), null);
    },
  );

  await asyncTest(
    "2. Authority delete failure leaves drain; ACK retry completes cleanup (not AUTH_REF_MISSING)",
    async () => {
      const session_id = "sess_d_r3_retry";
      const job_id = "job_d_r3_retry";
      const freeze_id = "fz_d_r3_retry";
      const credential = generateBrowserTaskCredential();
      await bindBrowserTaskCredential({ job_id, session_id, credential, freeze_id });
      const { confirmReportLifecycleCompleted } = await import(
        "../lib/poju/decision-intake/report-data-lifecycle"
      );
      await confirmReportLifecycleCompleted({ job_id, session_id, freeze_id });
      await durableKv().set(
        freezeAuthorityKey(session_id, freeze_id),
        { freeze_id, body: "KEEP_UNTIL_RETRY" },
        { ex: 3600 },
      );
      await durableKv().set(
        profileAuthorityKey(session_id, freeze_id),
        { freeze_id, body: "PF" },
        { ex: 3600 },
      );

      const integrity = "e".repeat(64);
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

      const reportKey = di2CompletedReportKey(session_id, job_id);
      await durableKv().set(reportKey, { secret: "REPORT" }, { ex: 3600 });

      const store = durableKv() as { del: (...keys: string[]) => Promise<number> };
      const origDel = store.del.bind(store);
      const freezeKey = freezeAuthorityKey(session_id, freeze_id);
      store.del = async (...keys: string[]) => {
        if (keys.some((k) => k === freezeKey)) throw new Error("forced freeze delete failure");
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
        assert.ok(await durableKv().get(freezeKey));
        // Drain fence must still exist (not missing).
        assert.equal(
          await freezeDrainStillOwned({
            session_id,
            freeze_id,
            drain_token:
              (
                await durableKv().get<{ drain?: { token: string } }>(
                  freezeAuthorityLeaseKey(session_id, freeze_id),
                )
              )?.drain?.token ?? "",
          }),
          true,
        );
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
      assert.equal(await durableKv().get(freezeAuthorityLeaseKey(session_id, freeze_id)), null);
    },
  );

  await asyncTest("3. Redis Lua CAS facade: register/release/drain/reclaim semantics", async () => {
    const restore = installEvalOnlyCasFacade();
    try {
      const session_id = "sess_d_r3_lua";
      const freeze_id = "fz_d_r3_lua";
      await registerAuthorityJobRefs({ job_id: "job_1", session_id, freeze_id });
      await registerAuthorityJobRefs({ job_id: "job_2", session_id, freeze_id });
      const rel1 = await releaseAuthorityJobRefs({ job_id: "job_1", session_id, freeze_id });
      assert.equal(rel1.ok, true);
      if (!rel1.ok) return;
      assert.equal(rel1.freeze_remaining, 1);
      assert.equal(rel1.freeze_drain_token, null);

      await durableKv().set(freezeAuthorityKey(session_id, freeze_id), { x: 1 }, { ex: 60 });
      await ensureReportLifecycleStarted({ job_id: "job_2", session_id });

      let bRegistered = false;
      __setAuthorityLifecycleHookForTests({
        afterFreezeDrainClaimed: async () => {
          await registerAuthorityJobRefs({ job_id: "job_3", session_id, freeze_id });
          bRegistered = true;
        },
      });
      try {
        const purged = await purgeReportPersonalContent({
          job_id: "job_2",
          session_id,
          freeze_id,
          reason: "ack",
        });
        assert.equal(bRegistered, true);
        assert.ok(await durableKv().get(freezeAuthorityKey(session_id, freeze_id)));
        assert.equal(purged.authority.freeze_purged, false);
        const lease = await durableKv().get<{ holders?: string[] }>(
          freezeAuthorityLeaseKey(session_id, freeze_id),
        );
        assert.deepEqual(lease?.holders, ["job_3"]);
      } finally {
        __setAuthorityLifecycleHookForTests(null);
      }
    } finally {
      restore();
    }
  });

  await asyncTest("4. completeFreezeDrain is a no-op when reclaimed", async () => {
    const session_id = "sess_d_r3_complete";
    const freeze_id = "fz_d_r3_complete";
    await registerAuthorityJobRefs({ job_id: "job_old", session_id, freeze_id });
    const rel = await releaseAuthorityJobRefs({ job_id: "job_old", session_id, freeze_id });
    assert.equal(rel.ok, true);
    if (!rel.ok || !rel.freeze_drain_token) throw new Error("expected drain token");
    await registerAuthorityJobRefs({ job_id: "job_new", session_id, freeze_id });
    const done = await completeFreezeDrain({
      session_id,
      freeze_id,
      drain_token: rel.freeze_drain_token,
    });
    assert.equal(done, "reclaimed");
    assert.ok(await durableKv().get(freezeAuthorityLeaseKey(session_id, freeze_id)));
    assert.ok(await durableKv().get(sessionAuthorityLeaseKey(session_id)));
  });

  console.log("Unit D-R3 authority drain fence tests complete");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
