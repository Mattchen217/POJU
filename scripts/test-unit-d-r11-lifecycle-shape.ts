/**
 * Unit D-R11 — lifecycle probe: full required-field shape + absent vs stored null.
 *
 *   pnpm test:unit-d-r11-lifecycle-shape
 */
import assert from "node:assert/strict";

import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { durableKv } from "../lib/kv/client";
import {
  AuthorityRefError,
  freezeAuthorityLeaseKey,
  inspectReportLifecycle,
  registerAuthorityJobRefs,
  reportLifecycleKey,
  sessionAuthorityLeaseKey,
} from "../lib/poju/decision-intake/report-data-lifecycle";

installIntakeR6TestGlobals("dev_unit_d_r11");
if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
  process.env.POJU_AUTHORITY_SIGNING_SECRET = "unit-d-r11-lifecycle-shape-test-secret";
}

const asyncTest = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`PASS ${name}`);
};

function baseSkeleton(job_id: string, session_id: string) {
  return {
    v: 1 as const,
    job_id,
    session_id,
    state: "running",
    created_at: "2026-12-01T16:00:00.000Z",
    completed_at: null,
    acked_at: null,
    absolute_expires_at: "2026-12-15T16:00:00.000Z",
    content_expires_at: null,
    last_purge_at: null,
    pass_charge_ref: null,
  };
}

async function assertRegisterRefusesCorrupt(
  job_id: string,
  session_id: string,
  freeze_id: string,
  raw: unknown,
) {
  const lifeKey = reportLifecycleKey(job_id);
  const fKey = freezeAuthorityLeaseKey(session_id, freeze_id);
  const sKey = sessionAuthorityLeaseKey(session_id);
  await durableKv().set(lifeKey, raw, { ex: 3600 });

  const priorFreeze = {
    v: 2,
    session_id,
    freeze_id,
    holders: ["prior_holder"],
    drain: null,
  };
  await durableKv().set(fKey, priorFreeze, { ex: 3600 });
  assert.equal(await durableKv().get(sKey), null);

  const probe = await inspectReportLifecycle(job_id);
  assert.equal(probe.status, "corrupt");

  await assert.rejects(
    () => registerAuthorityJobRefs({ job_id, session_id, freeze_id }),
    (e: unknown) => e instanceof AuthorityRefError && e.code === "AUTH_REF_LIFECYCLE_CORRUPT",
  );

  assert.deepEqual(await durableKv().get(lifeKey), raw);
  assert.deepEqual(await durableKv().get(fKey), priorFreeze);
  assert.equal(await durableKv().get(sKey), null);
}

async function main() {
  console.log("Unit D-R11 lifecycle shape tests starting");

  await asyncTest("1. Missing session_id → corrupt; leases untouched", async () => {
    const job_id = "job_d_r11_no_session";
    const session_id = "sess_d_r11_no_session";
    const freeze_id = "fz_d_r11_no_session";
    const raw = { ...baseSkeleton(job_id, session_id) } as Record<string, unknown>;
    delete raw.session_id;
    await assertRegisterRefusesCorrupt(job_id, session_id, freeze_id, raw);
  });

  await asyncTest("2. Illegal state → corrupt; leases untouched", async () => {
    const job_id = "job_d_r11_bad_state";
    const session_id = "sess_d_r11_bad_state";
    const freeze_id = "fz_d_r11_bad_state";
    const raw = { ...baseSkeleton(job_id, session_id), state: "active" };
    await assertRegisterRefusesCorrupt(job_id, session_id, freeze_id, raw);
  });

  await asyncTest("3. Missing absolute_expires_at → corrupt; leases untouched", async () => {
    const job_id = "job_d_r11_no_abs_exp";
    const session_id = "sess_d_r11_no_abs_exp";
    const freeze_id = "fz_d_r11_no_abs_exp";
    const raw = { ...baseSkeleton(job_id, session_id) } as Record<string, unknown>;
    delete raw.absolute_expires_at;
    await assertRegisterRefusesCorrupt(job_id, session_id, freeze_id, raw);
  });

  await asyncTest("4. Missing created_at → corrupt; leases untouched", async () => {
    const job_id = "job_d_r11_no_created";
    const session_id = "sess_d_r11_no_created";
    const freeze_id = "fz_d_r11_no_created";
    const raw = { ...baseSkeleton(job_id, session_id) } as Record<string, unknown>;
    delete raw.created_at;
    await assertRegisterRefusesCorrupt(job_id, session_id, freeze_id, raw);
  });

  await asyncTest(
    "5. Explicit stored null ≠ absent → corrupt; leases untouched",
    async () => {
      const job_id = "job_d_r11_null_value";
      const session_id = "sess_d_r11_null_value";
      const freeze_id = "fz_d_r11_null_value";
      const lifeKey = reportLifecycleKey(job_id);
      const fKey = freezeAuthorityLeaseKey(session_id, freeze_id);
      const sKey = sessionAuthorityLeaseKey(session_id);

      await durableKv().set(lifeKey, null, { ex: 3600 });
      const store = durableKv() as { exists: (...keys: string[]) => Promise<number> };
      assert.equal(await store.exists(lifeKey), 1, "key must exist despite null value");
      assert.equal(await durableKv().get(lifeKey), null);

      const priorFreeze = {
        v: 2,
        session_id,
        freeze_id,
        holders: ["prior_holder"],
        drain: null,
      };
      await durableKv().set(fKey, priorFreeze, { ex: 3600 });

      const probe = await inspectReportLifecycle(job_id);
      assert.equal(probe.status, "corrupt");
      if (probe.status === "corrupt") assert.equal(probe.reason, "invalid_shape");

      await assert.rejects(
        () => registerAuthorityJobRefs({ job_id, session_id, freeze_id }),
        (e: unknown) =>
          e instanceof AuthorityRefError && e.code === "AUTH_REF_LIFECYCLE_CORRUPT",
      );

      assert.equal(await durableKv().get(lifeKey), null);
      assert.equal(await store.exists(lifeKey), 1);
      assert.deepEqual(await durableKv().get(fKey), priorFreeze);
      assert.equal(await durableKv().get(sKey), null);
    },
  );

  await asyncTest("6. Truly absent key still allows register", async () => {
    const job_id = "job_d_r11_absent_ok";
    const session_id = "sess_d_r11_absent_ok";
    const freeze_id = "fz_d_r11_absent_ok";
    const lifeKey = reportLifecycleKey(job_id);
    const store = durableKv() as { exists: (...keys: string[]) => Promise<number> };
    assert.equal(await store.exists(lifeKey), 0);
    assert.equal((await inspectReportLifecycle(job_id)).status, "absent");
    await registerAuthorityJobRefs({ job_id, session_id, freeze_id });
    assert.ok(await durableKv().get(freezeAuthorityLeaseKey(session_id, freeze_id)));
    assert.ok(await durableKv().get(sessionAuthorityLeaseKey(session_id)));
  });

  await asyncTest("7. Full valid shape still inspects ok", async () => {
    const job_id = "job_d_r11_full_ok";
    const session_id = "sess_d_r11_full_ok";
    const raw = baseSkeleton(job_id, session_id);
    await durableKv().set(reportLifecycleKey(job_id), raw, { ex: 3600 });
    const probe = await inspectReportLifecycle(job_id);
    assert.equal(probe.status, "ok");
    if (probe.status === "ok") {
      assert.equal(probe.record.session_id, session_id);
      assert.equal(probe.record.state, "running");
    }
  });

  console.log("Unit D-R11 lifecycle shape tests complete");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
