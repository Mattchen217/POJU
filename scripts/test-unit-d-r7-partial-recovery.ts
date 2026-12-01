/**
 * Unit D-R7 — safe register-partial recovery + confirmed marker clear.
 *
 *   pnpm test:unit-d-r7-partial-recovery
 */
import assert from "node:assert/strict";

import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { durableKv } from "../lib/kv/client";
import {
  AuthorityRefError,
  clearAuthorityRegisterPartial,
  ensureReportLifecycleStarted,
  freezeAuthorityLeaseKey,
  loadReportLifecycle,
  recoverFreezeRegisterPartialHolders,
  registerAuthorityJobRefs,
  reportLifecycleKey,
  rollbackFreezeRegister,
} from "../lib/poju/decision-intake/report-data-lifecycle";

installIntakeR6TestGlobals("dev_unit_d_r7");
if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
  process.env.POJU_AUTHORITY_SIGNING_SECRET = "unit-d-r7-partial-recovery-test-secret";
}

const asyncTest = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`PASS ${name}`);
};

async function main() {
  console.log("Unit D-R7 partial recovery tests starting");

  await asyncTest(
    "1. Partial recovery with shared holders removes only current job (never deletes lease)",
    async () => {
      const session_id = "sess_d_r7_shared";
      const freeze_id = "fz_d_r7_shared";
      const job_a = "job_d_r7_shared_a";
      const job_b = "job_d_r7_shared_b";

      await registerAuthorityJobRefs({ job_id: job_a, session_id, freeze_id });
      // Plant job_b as an extra Freeze holder without Session (simulates half-register).
      const fKey = freezeAuthorityLeaseKey(session_id, freeze_id);
      const prior = await durableKv().get<{
        v: 2;
        session_id: string;
        freeze_id: string;
        holders: string[];
        drain: null;
      }>(fKey);
      assert.ok(prior);
      await durableKv().set(
        fKey,
        { ...prior!, holders: [job_a, job_b], drain: null },
        { ex: 3600 },
      );

      await ensureReportLifecycleStarted({ job_id: job_b, session_id });
      const lifeKey = reportLifecycleKey(job_b);
      const life = await loadReportLifecycle(job_b);
      assert.ok(life);
      const markerA = {
        job_id: job_b,
        freeze_id,
        at: new Date().toISOString(),
        reason: "test-half-register",
        token: "token-a-d-r7",
      };
      await durableKv().set(
        lifeKey,
        {
          ...life!,
          authority_register_partial: markerA,
        },
        { ex: 3600 },
      );

      // Recovery step only (before continuing to a fresh register).
      const rb = await recoverFreezeRegisterPartialHolders({
        job_id: job_b,
        session_id,
        freeze_id,
      });
      assert.equal(rb.ok, true);
      const afterRecover = await durableKv().get<{ holders?: string[]; drain?: unknown }>(fKey);
      assert.ok(afterRecover, "shared freeze lease must not be deleted");
      assert.deepEqual(afterRecover!.holders, [job_a]);
      assert.equal(afterRecover!.drain, null);

      await clearAuthorityRegisterPartial(job_b, markerA);
      assert.equal((await loadReportLifecycle(job_b))?.authority_register_partial ?? null, null);

      // Re-plant half-register marker + holder, then exercise full registerAuthorityJobRefs path.
      await durableKv().set(
        fKey,
        { ...afterRecover!, holders: [job_a, job_b], drain: null },
        { ex: 3600 },
      );
      const life2 = await loadReportLifecycle(job_b);
      await durableKv().set(
        lifeKey,
        {
          ...life2!,
          authority_register_partial: {
            job_id: job_b,
            freeze_id,
            at: new Date().toISOString(),
            reason: "test-half-register-2",
            token: "token-b-d-r7",
          },
        },
        { ex: 3600 },
      );
      await registerAuthorityJobRefs({ job_id: job_b, session_id, freeze_id });
      const afterReg = await durableKv().get<{ holders?: string[] }>(fKey);
      assert.ok(afterReg?.holders?.includes(job_a), "job_a must survive register recovery");
      assert.ok(afterReg?.holders?.includes(job_b));
      assert.equal((await loadReportLifecycle(job_b))?.authority_register_partial ?? null, null);
    },
  );

  await asyncTest(
    "2. recoverFreezeRegisterPartialHolders never wipes sibling holders",
    async () => {
      const session_id = "sess_d_r7_recover_api";
      const freeze_id = "fz_d_r7_recover_api";
      await durableKv().set(
        freezeAuthorityLeaseKey(session_id, freeze_id),
        {
          v: 2,
          session_id,
          freeze_id,
          holders: ["job_keep", "job_drop"],
          drain: null,
        },
        { ex: 60 },
      );
      const rb = await recoverFreezeRegisterPartialHolders({
        job_id: "job_drop",
        session_id,
        freeze_id,
      });
      assert.equal(rb.ok, true);
      const lease = await durableKv().get<{ holders?: string[] }>(
        freezeAuthorityLeaseKey(session_id, freeze_id),
      );
      assert.deepEqual(lease?.holders, ["job_keep"]);
    },
  );

  await asyncTest(
    "3. rollbackFreezeRegister with prior=null refuses wholesale delete of shared lease",
    async () => {
      const session_id = "sess_d_r7_rb_shared";
      const freeze_id = "fz_d_r7_rb_shared";
      const shared = {
        v: 2 as const,
        session_id,
        freeze_id,
        holders: ["job_a", "job_b"],
        drain: null,
      };
      await durableKv().set(freezeAuthorityLeaseKey(session_id, freeze_id), shared, { ex: 60 });
      const rb = await rollbackFreezeRegister({
        job_id: "job_b",
        session_id,
        freeze_id,
        written: shared,
        priorRaw: null,
        prior: null,
      });
      assert.equal(rb.ok, true);
      if (rb.ok) assert.equal(rb.outcome, "removed");
      const lease = await durableKv().get<{ holders?: string[] }>(
        freezeAuthorityLeaseKey(session_id, freeze_id),
      );
      assert.ok(lease);
      assert.deepEqual(lease!.holders, ["job_a"]);
    },
  );

  await asyncTest(
    "4. clearAuthorityRegisterPartial CAS exhaustion fail-closes (blocks register)",
    async () => {
      const job_id = "job_d_r7_clear_fail";
      const freeze_id = "fz_d_r7_clear_fail";
      const session_id = "sess_d_r7_clear_fail";
      await ensureReportLifecycleStarted({ job_id, session_id });
      const life = await loadReportLifecycle(job_id);
      assert.ok(life);
      const expected = {
        job_id,
        freeze_id,
        at: new Date().toISOString(),
        reason: "force-clear-fail",
        token: "token-clear-fail",
      };
      await durableKv().set(
        reportLifecycleKey(job_id),
        {
          ...life!,
          authority_register_partial: expected,
        },
        { ex: 3600 },
      );

      const store = durableKv() as {
        compareAndSetExact: (...args: unknown[]) => Promise<boolean>;
      };
      const orig = store.compareAndSetExact.bind(store);
      store.compareAndSetExact = async (key: unknown, ...rest: unknown[]) => {
        if (String(key) === reportLifecycleKey(job_id)) return false;
        return orig(key, ...rest);
      };
      try {
        await assert.rejects(
          () => clearAuthorityRegisterPartial(job_id, expected),
          (e: unknown) =>
            e instanceof AuthorityRefError && e.code === "AUTH_REF_PARTIAL_CLEAR_CONFLICT",
        );
        await assert.rejects(
          () => registerAuthorityJobRefs({ job_id, session_id, freeze_id }),
          (e: unknown) =>
            e instanceof AuthorityRefError && e.code === "AUTH_REF_PARTIAL_CLEAR_CONFLICT",
        );
        // Marker must still be present.
        const still = await loadReportLifecycle(job_id);
        assert.ok(still?.authority_register_partial);
      } finally {
        store.compareAndSetExact = orig;
      }
    },
  );

  await asyncTest("5. clearAuthorityRegisterPartial missing lifecycle fail-closes", async () => {
    await assert.rejects(
      () =>
        clearAuthorityRegisterPartial("job_d_r7_clear_missing", {
          job_id: "job_d_r7_clear_missing",
          freeze_id: "fz_x",
          at: "2026-01-01T00:00:00.000Z",
          reason: "x",
          token: "t",
        }),
      (e: unknown) =>
        e instanceof AuthorityRefError && e.code === "AUTH_REF_PARTIAL_CLEAR_MISSING",
    );
  });

  console.log("Unit D-R7 partial recovery tests complete");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
