/**
 * Unit D-R2 — ACK purged semantics + atomic shared Authority refs.
 *
 *   pnpm test:unit-d-r2-ack-authority-refs
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { __resetPojuDbForTests } from "../lib/db/poju-db";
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
import { persistAndAckCompletedReport } from "../lib/poju/decision-intake/delivery-ack-client";
import { persistCredentialAfterStart } from "../lib/poju/decision-intake/browser-task-credential-client";
import { di2CompletedReportKey } from "../lib/poju/decision-intake/decision-report-store";
import {
  AuthorityRefError,
  ensureReportLifecycleStarted,
  purgeReportPersonalContent,
  registerAuthorityJobRefs,
  releaseAuthorityJobRefs,
} from "../lib/poju/decision-intake/report-data-lifecycle";
import { freezeAuthorityKey } from "../lib/poju/decision-authority/server/freeze-authority";
import { profileAuthorityKey } from "../lib/poju/decision-authority/server/profile-authority";

installIntakeR6TestGlobals("dev_unit_d_r2");
if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
  process.env.POJU_AUTHORITY_SIGNING_SECRET = "unit-d-r2-ack-authority-test-secret";
}

const asyncTest = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`PASS ${name}`);
};

async function main() {
  console.log("Unit D-R2 ACK + authority ref tests starting");
  await __resetPojuDbForTests();

  await asyncTest("1. Client distinguishes ok:false / purged:false / purged:true", async () => {
    const clientPath = path.join(process.cwd(), "lib/poju/decision-intake/decision-report-client.ts");
    const src = readFileSync(clientPath, "utf8");
    assert.match(src, /ack\.purged !== true/);
    assert.match(src, /ACK_PURGE_PENDING/);
    assert.match(src, /pending_decision_report_job_id: polled_job_id/);
    assert.match(src, /ackCompletedReportDelivery/);
    assert.match(src, /persistAndAckCompletedReport/);

    const session_id = "sess_d_r2_client";
    const job_id = "job_d_r2_client";
    const credential = generateBrowserTaskCredential();
    await bindBrowserTaskCredential({ job_id, session_id, credential });
    await persistCredentialAfterStart({ session_id, job_id, credential });

    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        ({
          ok: false,
          status: 503,
          json: async () => ({ ok: false, code: "ACK_FAILED", error: "down" }),
        }) as Response) as typeof fetch;
      const failed = await persistAndAckCompletedReport({
        session_id,
        job_id,
        report_job_id: "rj",
        committed_at: "2026-12-01T00:00:00.000Z",
        full_text: "body",
      });
      assert.equal(failed.ok, false);
      if (!failed.ok) assert.equal(failed.local_persisted, true);

      globalThis.fetch = (async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({ ok: true, outcome: "acked_purge_pending", purged: false }),
        }) as Response) as typeof fetch;
      const pending = await persistAndAckCompletedReport({
        session_id,
        job_id,
        report_job_id: "rj",
        committed_at: "2026-12-01T00:00:00.000Z",
        full_text: "body",
      });
      assert.equal(pending.ok, true);
      if (pending.ok) assert.equal(pending.purged, false);

      globalThis.fetch = (async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({ ok: true, outcome: "acked", purged: true }),
        }) as Response) as typeof fetch;
      const done = await persistAndAckCompletedReport({
        session_id,
        job_id,
        report_job_id: "rj",
        committed_at: "2026-12-01T00:00:00.000Z",
        full_text: "body",
      });
      assert.equal(done.ok, true);
      if (done.ok) assert.equal(done.purged, true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await asyncTest("2. Server purge failure does not set purge_completed_at; retry continues", async () => {
    const session_id = "sess_d_r2_purge";
    const job_id = "job_d_r2_purge";
    const credential = generateBrowserTaskCredential();
    await bindBrowserTaskCredential({ job_id, session_id, credential });
    const integrity = "d".repeat(64);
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
    await durableKv().set(reportKey, { secret: "BODY" }, { ex: 3600 });

    const store = durableKv() as { del: (...keys: string[]) => Promise<number> };
    const origDel = store.del.bind(store);
    store.del = async (...keys: string[]) => {
      if (keys.some((k) => k === reportKey)) throw new Error("deny");
      return origDel(...keys);
    };
    try {
      const ack = await acknowledgeReportDelivery({
        session_id,
        job_id,
        browser_task_credential: credential,
        content_integrity: integrity,
        local_persisted: true,
      });
      assert.equal(ack.ok, true);
      if (!ack.ok) return;
      assert.equal(ack.purged, false);
      assert.equal(ack.outcome, "acked_purge_pending");
      assert.equal((await loadDeliveryAck(job_id))?.purge_completed_at, null);
    } finally {
      store.del = origDel;
    }

    const again = await acknowledgeReportDelivery({
      session_id,
      job_id,
      browser_task_credential: credential,
      content_integrity: integrity,
      local_persisted: true,
    });
    assert.equal(again.ok, true);
    if (!again.ok) return;
    assert.equal(again.purged, true);
    assert.ok((await loadDeliveryAck(job_id))?.purge_completed_at);
  });

  await asyncTest("3. Concurrent register keeps both job refs (CAS)", async () => {
    const session_id = "sess_d_r2_cas_reg";
    const freeze_id = "fz_cas_reg";
    await Promise.all([
      registerAuthorityJobRefs({ job_id: "job_a", session_id, freeze_id }),
      registerAuthorityJobRefs({ job_id: "job_b", session_id, freeze_id }),
      registerAuthorityJobRefs({ job_id: "job_c", session_id, freeze_id }),
    ]);
    // Duplicate register is idempotent.
    await registerAuthorityJobRefs({ job_id: "job_a", session_id, freeze_id });

    const releasedA = await releaseAuthorityJobRefs({ job_id: "job_a", session_id, freeze_id });
    assert.equal(releasedA.ok, true);
    if (!releasedA.ok) return;
    assert.equal(releasedA.freeze_remaining, 2);

    await durableKv().set(freezeAuthorityKey(session_id, freeze_id), { keep: true }, { ex: 60 });
    await durableKv().set(profileAuthorityKey(session_id, freeze_id), { keep: true }, { ex: 60 });
    await ensureReportLifecycleStarted({ job_id: "job_b", session_id });
    const purgeB = await purgeReportPersonalContent({
      job_id: "job_b",
      session_id,
      freeze_id,
      reason: "ack",
    });
    assert.equal(purgeB.ok, true);
    assert.equal(purgeB.authority.shared_freeze_retained, true);
    assert.ok(await durableKv().get(freezeAuthorityKey(session_id, freeze_id)));

    await ensureReportLifecycleStarted({ job_id: "job_c", session_id });
    const purgeC = await purgeReportPersonalContent({
      job_id: "job_c",
      session_id,
      freeze_id,
      reason: "ack",
    });
    assert.equal(purgeC.ok, true);
    assert.equal(purgeC.authority.shared_freeze_retained, false);
    assert.equal(await durableKv().get(freezeAuthorityKey(session_id, freeze_id)), null);
  });

  await asyncTest("4. Concurrent release is idempotent; missing/corrupt refs fail closed", async () => {
    const session_id = "sess_d_r2_cas_rel";
    const freeze_id = "fz_cas_rel";
    await registerAuthorityJobRefs({ job_id: "job_x", session_id, freeze_id });
    await registerAuthorityJobRefs({ job_id: "job_y", session_id, freeze_id });

    const [r1, r2] = await Promise.all([
      releaseAuthorityJobRefs({ job_id: "job_x", session_id, freeze_id }),
      releaseAuthorityJobRefs({ job_id: "job_x", session_id, freeze_id }),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);

    const missing = await releaseAuthorityJobRefs({
      job_id: "job_ghost",
      session_id: "sess_missing_refs",
      freeze_id: "fz_missing",
    });
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.equal(missing.code, "AUTH_REF_MISSING");

    const corruptKey = `poju-di2:auth-ref:${session_id}:fz_corrupt`;
    await durableKv().set(corruptKey, { broken: true }, { ex: 60 });
    await assert.rejects(
      () => registerAuthorityJobRefs({ job_id: "job_z", session_id, freeze_id: "fz_corrupt" }),
      (e: unknown) => e instanceof AuthorityRefError && e.code === "AUTH_REF_CORRUPT",
    );

    // TTL purge must not delete shared Authority when refs cannot be proven empty.
    await durableKv().set(freezeAuthorityKey(session_id, "fz_missing"), { x: 1 }, { ex: 60 });
    const ttl = await purgeReportPersonalContent({
      job_id: "job_ttl",
      session_id,
      freeze_id: "fz_missing",
      reason: "ttl",
    });
    assert.equal(ttl.ok, false);
    assert.ok(await durableKv().get(freezeAuthorityKey(session_id, "fz_missing")));
  });

  await asyncTest("5. Register-before-executable: bind with freeze_id registers refs", async () => {
    const session_id = "sess_d_r2_bind";
    const freeze_id = "fz_bind";
    const job_id = "job_d_r2_bind";
    const credential = generateBrowserTaskCredential();
    const bound = await bindBrowserTaskCredential({
      job_id,
      session_id,
      credential,
      freeze_id,
    });
    assert.equal(bound.ok, true, JSON.stringify(bound));

    const release = await releaseAuthorityJobRefs({ job_id, session_id, freeze_id });
    assert.equal(release.ok, true);
    if (!release.ok) return;
    assert.equal(release.freeze_remaining, 0);
  });

  await asyncTest("6. Concurrent register while release does not drop the new job", async () => {
    const session_id = "sess_d_r2_race";
    const freeze_id = "fz_race";
    await registerAuthorityJobRefs({ job_id: "job_old", session_id, freeze_id });

    await Promise.all([
      releaseAuthorityJobRefs({ job_id: "job_old", session_id, freeze_id }),
      registerAuthorityJobRefs({ job_id: "job_new", session_id, freeze_id }),
    ]);

    // job_new must still be present (or both operations completed safely).
    const secondRelease = await releaseAuthorityJobRefs({
      job_id: "job_new",
      session_id,
      freeze_id,
    });
    // If register won after release deleted the key, release of job_new may see MISSING
    // only when register never landed — that would be a bug. Require success.
    assert.equal(secondRelease.ok, true, JSON.stringify(secondRelease));
  });

  console.log("Unit D-R2 ACK + authority ref tests complete");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
