/**
 * Unit D-R10 — register fail-closed when outer lifecycle is corrupt
 * (wrong `v` / job_id), even if a partial marker sits inside the raw blob.
 *
 *   pnpm test:unit-d-r10-lifecycle-probe
 */
import assert from "node:assert/strict";

import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { durableKv } from "../lib/kv/client";
import {
  AuthorityRefError,
  ensureReportLifecycleStarted,
  freezeAuthorityLeaseKey,
  inspectReportLifecycle,
  loadReportLifecycle,
  registerAuthorityJobRefs,
  reportLifecycleKey,
  sessionAuthorityLeaseKey,
} from "../lib/poju/decision-intake/report-data-lifecycle";

installIntakeR6TestGlobals("dev_unit_d_r10");
if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
  process.env.POJU_AUTHORITY_SIGNING_SECRET = "unit-d-r10-lifecycle-probe-test-secret";
}

const asyncTest = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`PASS ${name}`);
};

async function main() {
  console.log("Unit D-R10 lifecycle probe tests starting");

  await asyncTest(
    "1. Outer v wrong + partial marker → register refuses; raw+leases untouched",
    async () => {
      const job_id = "job_d_r10_v_mismatch";
      const session_id = "sess_d_r10_v_mismatch";
      const freeze_id = "fz_d_r10_v_mismatch";
      const fKey = freezeAuthorityLeaseKey(session_id, freeze_id);
      const sKey = sessionAuthorityLeaseKey(session_id);

      const marker = {
        job_id,
        freeze_id,
        at: "2026-12-01T14:00:00.000Z",
        reason: "inside-corrupt-outer-v",
        token: "token-r10-v",
      };
      const corruptOuter = {
        v: 99,
        job_id,
        session_id,
        state: "active",
        authority_register_partial: marker,
      };
      await durableKv().set(reportLifecycleKey(job_id), corruptOuter, { ex: 3600 });

      // Pre-plant a Freeze lease snapshot — refuse must not mutate it.
      const priorFreeze = {
        v: 2,
        session_id,
        freeze_id,
        holders: ["other_holder"],
        drain: null,
      };
      await durableKv().set(fKey, priorFreeze, { ex: 3600 });
      assert.equal(await durableKv().get(sKey), null);

      const probe = await inspectReportLifecycle(job_id);
      assert.equal(probe.status, "corrupt");
      if (probe.status === "corrupt") assert.equal(probe.reason, "version_mismatch");
      assert.equal(await loadReportLifecycle(job_id), null);

      await assert.rejects(
        () => registerAuthorityJobRefs({ job_id, session_id, freeze_id }),
        (e: unknown) =>
          e instanceof AuthorityRefError && e.code === "AUTH_REF_LIFECYCLE_CORRUPT",
      );

      assert.deepEqual(await durableKv().get(reportLifecycleKey(job_id)), corruptOuter);
      assert.deepEqual(await durableKv().get(fKey), priorFreeze);
      assert.equal(await durableKv().get(sKey), null);
    },
  );

  await asyncTest(
    "2. Outer job_id mismatch + partial marker → register refuses; raw unchanged",
    async () => {
      const job_id = "job_d_r10_job_mismatch";
      const session_id = "sess_d_r10_job_mismatch";
      const freeze_id = "fz_d_r10_job_mismatch";
      const fKey = freezeAuthorityLeaseKey(session_id, freeze_id);
      const sKey = sessionAuthorityLeaseKey(session_id);

      const marker = {
        job_id: "job_d_r10_embedded",
        freeze_id,
        at: "2026-12-01T14:30:00.000Z",
        reason: "inside-corrupt-outer-job",
        token: "token-r10-job",
      };
      const corruptOuter = {
        v: 1,
        job_id: "job_d_r10_WRONG_OUTER",
        session_id,
        state: "active",
        authority_register_partial: marker,
      };
      await durableKv().set(reportLifecycleKey(job_id), corruptOuter, { ex: 3600 });

      const probe = await inspectReportLifecycle(job_id);
      assert.equal(probe.status, "corrupt");
      if (probe.status === "corrupt") assert.equal(probe.reason, "job_id_mismatch");

      await assert.rejects(
        () => registerAuthorityJobRefs({ job_id, session_id, freeze_id }),
        (e: unknown) =>
          e instanceof AuthorityRefError && e.code === "AUTH_REF_LIFECYCLE_CORRUPT",
      );

      assert.deepEqual(await durableKv().get(reportLifecycleKey(job_id)), corruptOuter);
      assert.equal(await durableKv().get(fKey), null);
      assert.equal(await durableKv().get(sKey), null);
    },
  );

  await asyncTest(
    "3. Non-object lifecycle blob → register refuses; raw untouched",
    async () => {
      const job_id = "job_d_r10_shape";
      const session_id = "sess_d_r10_shape";
      const freeze_id = "fz_d_r10_shape";
      await durableKv().set(reportLifecycleKey(job_id), "not-an-object", { ex: 3600 });

      const probe = await inspectReportLifecycle(job_id);
      assert.equal(probe.status, "corrupt");
      if (probe.status === "corrupt") assert.equal(probe.reason, "invalid_shape");

      await assert.rejects(
        () => registerAuthorityJobRefs({ job_id, session_id, freeze_id }),
        (e: unknown) =>
          e instanceof AuthorityRefError && e.code === "AUTH_REF_LIFECYCLE_CORRUPT",
      );
      assert.equal(await durableKv().get(reportLifecycleKey(job_id)), "not-an-object");
      assert.equal(await durableKv().get(freezeAuthorityLeaseKey(session_id, freeze_id)), null);
      assert.equal(await durableKv().get(sessionAuthorityLeaseKey(session_id)), null);
    },
  );

  await asyncTest(
    "4. Absent lifecycle still allows register (not conflated with corrupt)",
    async () => {
      const job_id = "job_d_r10_absent_ok";
      const session_id = "sess_d_r10_absent_ok";
      const freeze_id = "fz_d_r10_absent_ok";
      assert.equal((await inspectReportLifecycle(job_id)).status, "absent");
      await registerAuthorityJobRefs({ job_id, session_id, freeze_id });
      assert.ok(await durableKv().get(freezeAuthorityLeaseKey(session_id, freeze_id)));
      assert.ok(await durableKv().get(sessionAuthorityLeaseKey(session_id)));
    },
  );

  await asyncTest(
    "5. Valid lifecycle + matching marker still recovers (D-R9 path intact)",
    async () => {
      const job_id = "job_d_r10_match_ok";
      const session_id = "sess_d_r10_match_ok";
      const freeze_id = "fz_d_r10_match_ok";
      await ensureReportLifecycleStarted({ job_id, session_id });
      const life = await loadReportLifecycle(job_id);
      assert.ok(life);
      assert.equal((await inspectReportLifecycle(job_id)).status, "ok");

      const marker = {
        job_id,
        freeze_id,
        at: "2026-12-01T15:00:00.000Z",
        reason: "r10-match",
        token: "token-r10-match",
      };
      await durableKv().set(
        reportLifecycleKey(job_id),
        { ...life!, authority_register_partial: marker },
        { ex: 3600 },
      );

      await registerAuthorityJobRefs({ job_id, session_id, freeze_id });
      assert.equal((await loadReportLifecycle(job_id))?.authority_register_partial ?? null, null);
      assert.ok(await durableKv().get(freezeAuthorityLeaseKey(session_id, freeze_id)));
    },
  );

  console.log("Unit D-R10 lifecycle probe tests complete");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
