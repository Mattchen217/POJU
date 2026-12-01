/**
 * Unit D-R5 — independent Freeze/Session purge stages + register integrity.
 *
 *   pnpm test:unit-d-r5-authority-stages
 */
import assert from "node:assert/strict";

import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { durableKv } from "../lib/kv/client";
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
  loadReportLifecycle,
  purgeReportPersonalContent,
  registerAuthorityJobRefs,
  sessionAuthorityLeaseKey,
} from "../lib/poju/decision-intake/report-data-lifecycle";
import { freezeAuthorityKey } from "../lib/poju/decision-authority/server/freeze-authority";
import { profileAuthorityKey } from "../lib/poju/decision-authority/server/profile-authority";
import { dcLedgerHeadKey } from "../lib/poju/decision-authority/server/ledger-store";

installIntakeR6TestGlobals("dev_unit_d_r5");
if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
  process.env.POJU_AUTHORITY_SIGNING_SECRET = "unit-d-r5-authority-stages-test-secret";
}

const asyncTest = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`PASS ${name}`);
};

async function main() {
  console.log("Unit D-R5 authority stage recovery tests starting");

  await asyncTest(
    "1. Freeze+Profile ok, Ledger fail → ACK retry resumes Session without AUTH_REF_MISSING",
    async () => {
      const session_id = "sess_d_r5_ledger";
      const job_id = "job_d_r5_ledger";
      const freeze_id = "fz_d_r5_ledger";
      const credential = generateBrowserTaskCredential();
      await bindBrowserTaskCredential({ job_id, session_id, credential, freeze_id });
      const { confirmReportLifecycleCompleted } = await import(
        "../lib/poju/decision-intake/report-data-lifecycle"
      );
      await confirmReportLifecycleCompleted({ job_id, session_id, freeze_id });

      const freezeKey = freezeAuthorityKey(session_id, freeze_id);
      const profileKey = profileAuthorityKey(session_id, freeze_id);
      const ledgerHead = dcLedgerHeadKey(session_id);
      await durableKv().set(freezeKey, { freeze_id, body: "FZ" }, { ex: 3600 });
      await durableKv().set(profileKey, { freeze_id, body: "PF" }, { ex: 3600 });
      await durableKv().set(ledgerHead, { commit_version: 1 }, { ex: 3600 });

      const integrity = "a".repeat(64);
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
        if (keys.some((k) => k === ledgerHead)) throw new Error("forced ledger head delete failure");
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

        // Freeze side finished; Session still pending.
        assert.equal(await durableKv().get(freezeKey), null);
        assert.equal(await durableKv().get(profileKey), null);
        assert.equal(await durableKv().get(freezeAuthorityLeaseKey(session_id, freeze_id)), null);
        assert.ok(await durableKv().get(ledgerHead));
        assert.ok(await durableKv().get(sessionAuthorityLeaseKey(session_id)));

        const life = await loadReportLifecycle(job_id);
        assert.equal(life?.authority_purge?.freeze, "purged");
        assert.notEqual(life?.authority_purge?.session, "purged");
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
      assert.equal(await durableKv().get(ledgerHead), null);
      assert.equal(await durableKv().get(sessionAuthorityLeaseKey(session_id)), null);
      const life2 = await loadReportLifecycle(job_id);
      assert.equal(life2?.authority_purge?.freeze, "purged");
      assert.equal(life2?.authority_purge?.session, "purged");
    },
  );

  await asyncTest(
    "2. Freeze register succeeds, Session purging → AUTH_REF_DRAIN_PURGING + Freeze rolled back",
    async () => {
      const session_id = "sess_d_r5_rollback";
      const freeze_id = "fz_d_r5_rollback";
      const job_a = "job_d_r5_rollback_a";
      const job_b = "job_d_r5_rollback_b";
      // Job A owns session drain in purging.
      await registerAuthorityJobRefs({ job_id: job_a, session_id, freeze_id });
      await durableKv().set(freezeAuthorityKey(session_id, freeze_id), { x: 1 }, { ex: 60 });
      await durableKv().set(profileAuthorityKey(session_id, freeze_id), { x: 1 }, { ex: 60 });
      await ensureReportLifecycleStarted({ job_id: job_a, session_id });

      let sawPurging = false;
      __setAuthorityLifecycleHookForTests({
        beforeSessionAuthorityDelete: async () => {
          sawPurging = true;
          await assert.rejects(
            () => registerAuthorityJobRefs({ job_id: job_b, session_id, freeze_id: "fz_b_new" }),
            (e: unknown) => e instanceof AuthorityRefError && e.code === "AUTH_REF_DRAIN_PURGING",
          );
          // Freeze lease for fz_b_new must not retain job_b after failed Session register.
          const lease = await durableKv().get<{ holders?: string[] }>(
            freezeAuthorityLeaseKey(session_id, "fz_b_new"),
          );
          assert.equal(lease == null || !lease.holders?.includes(job_b), true);
        },
      });

      try {
        await purgeReportPersonalContent({
          job_id: job_a,
          session_id,
          freeze_id,
          reason: "ack",
        });
        assert.equal(sawPurging, true);
      } finally {
        __setAuthorityLifecycleHookForTests(null);
      }
    },
  );

  await asyncTest(
    "3. Missing Freeze lease without purged stage still fail-closes (not silent success)",
    async () => {
      const ttl = await purgeReportPersonalContent({
        job_id: "job_d_r5_missing",
        session_id: "sess_d_r5_missing",
        freeze_id: "fz_never_registered",
        reason: "ttl",
      });
      assert.equal(ttl.ok, false);
      assert.ok(ttl.failed_keys.some((k) => k.includes("auth-ref")));
    },
  );

  console.log("Unit D-R5 authority stage recovery tests complete");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
