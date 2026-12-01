/**
 * Unit D-R6 — atomic authority_purge CAS + explicit Freeze rollback results.
 *
 *   pnpm test:unit-d-r6-authority-stage-cas
 */
import assert from "node:assert/strict";

import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { durableKv } from "../lib/kv/client";
import {
  AuthorityRefError,
  ReportLifecycleError,
  ensureReportLifecycleStarted,
  freezeAuthorityLeaseKey,
  loadReportLifecycle,
  patchLifecycleAuthorityPurge,
  purgeReportPersonalContent,
  registerAuthorityJobRefs,
  rollbackFreezeRegister,
  reportLifecycleKey,
} from "../lib/poju/decision-intake/report-data-lifecycle";
import { freezeAuthorityKey } from "../lib/poju/decision-authority/server/freeze-authority";
import { profileAuthorityKey } from "../lib/poju/decision-authority/server/profile-authority";

installIntakeR6TestGlobals("dev_unit_d_r6");
if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
  process.env.POJU_AUTHORITY_SIGNING_SECRET = "unit-d-r6-authority-stage-cas-test-secret";
}

const asyncTest = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`PASS ${name}`);
};

async function main() {
  console.log("Unit D-R6 authority stage CAS tests starting");

  await asyncTest("1. Missing lifecycle refuses authority_purge patch (fail closed)", async () => {
    await assert.rejects(
      () => patchLifecycleAuthorityPurge("job_d_r6_missing_life", { freeze: "purged" }),
      (e: unknown) =>
        e instanceof ReportLifecycleError && e.code === "LIFECYCLE_MISSING",
    );
  });

  await asyncTest(
    "2. Missing lifecycle forbids Freeze lease completion after Authority delete",
    async () => {
      const session_id = "sess_d_r6_no_life";
      const freeze_id = "fz_d_r6_no_life";
      const job_id = "job_d_r6_no_life";
      // Register refs but NEVER start lifecycle — patch must fail before lease delete.
      await registerAuthorityJobRefs({ job_id, session_id, freeze_id });
      await durableKv().set(freezeAuthorityKey(session_id, freeze_id), { x: 1 }, { ex: 60 });
      await durableKv().set(profileAuthorityKey(session_id, freeze_id), { x: 1 }, { ex: 60 });

      const purged = await purgeReportPersonalContent({
        job_id,
        session_id,
        freeze_id,
        reason: "ack",
      });
      assert.equal(purged.ok, false);
      assert.ok(
        purged.failed_keys.some((k) => k === reportLifecycleKey(job_id)),
        `expected lifecycle failure, got ${JSON.stringify(purged.failed_keys)}`,
      );
      // Without a pre-existing lifecycle, stages cannot be confirmed — lease must remain
      // and durable stage must not claim freeze purged.
      const lease = await durableKv().get(freezeAuthorityLeaseKey(session_id, freeze_id));
      assert.ok(lease, "freeze lease deleted without durable lifecycle purged stage");
      const life = await loadReportLifecycle(job_id);
      assert.notEqual(life?.authority_purge?.freeze, "purged");
    },
  );

  await asyncTest(
    "3. Concurrent ACK patches for Freeze/Session both end purged (CAS merge)",
    async () => {
      const job_id = "job_d_r6_concurrent";
      await ensureReportLifecycleStarted({ job_id, session_id: "sess_d_r6_concurrent" });
      await patchLifecycleAuthorityPurge(job_id, { freeze: "released", session: "released" });

      const [a, b] = await Promise.all([
        patchLifecycleAuthorityPurge(job_id, { freeze: "purged" }),
        patchLifecycleAuthorityPurge(job_id, { session: "purged" }),
      ]);
      assert.equal(a.freeze === "purged" || b.freeze === "purged", true);
      assert.equal(a.session === "purged" || b.session === "purged", true);

      const final = await normalizeFromLife(job_id);
      assert.equal(final.freeze, "purged");
      assert.equal(final.session, "purged");
    },
  );

  await asyncTest("4. CAS conflict retries re-read and merge stages", async () => {
    const job_id = "job_d_r6_cas_retry";
    await ensureReportLifecycleStarted({ job_id, session_id: "sess_d_r6_cas_retry" });
    await patchLifecycleAuthorityPurge(job_id, { freeze: "released", session: "released" });

    const store = durableKv() as {
      compareAndSetExact: (
        key: string,
        expected: string | null,
        next: unknown,
        opts?: { ex?: number },
      ) => Promise<boolean>;
    };
    const orig = store.compareAndSetExact.bind(store);
    let fails = 0;
    store.compareAndSetExact = async (key, expected, next, opts) => {
      if (key === reportLifecycleKey(job_id) && fails < 2) {
        fails += 1;
        // Interleave a concurrent Session advance before this CAS.
        await orig(
          key,
          expected,
          {
            ...(await loadReportLifecycle(job_id))!,
            authority_purge: {
              freeze: "released",
              session: "purged",
            },
          },
          opts,
        );
        return false;
      }
      return orig(key, expected, next, opts);
    };

    try {
      const out = await patchLifecycleAuthorityPurge(job_id, { freeze: "purged" });
      assert.equal(out.freeze, "purged");
      assert.equal(out.session, "purged");
      assert.ok(fails >= 1);
    } finally {
      store.compareAndSetExact = orig;
    }
  });

  await asyncTest("5. Freeze rollback CAS exhaustion returns explicit conflict", async () => {
    const session_id = "sess_d_r6_rb_conflict";
    const freeze_id = "fz_d_r6_rb_conflict";
    const job_id = "job_d_r6_rb_conflict";
    await registerAuthorityJobRefs({ job_id, session_id, freeze_id });
    const raw = await durableKv().get(freezeAuthorityLeaseKey(session_id, freeze_id));
    assert.ok(raw);

    const store = durableKv() as {
      compareAndSetExact: (...args: unknown[]) => Promise<boolean>;
      compareAndDeleteExact?: (...args: unknown[]) => Promise<boolean>;
    };
    const origSet = store.compareAndSetExact.bind(store);
    const origDel = store.compareAndDeleteExact?.bind(store);
    store.compareAndSetExact = async () => false;
    if (store.compareAndDeleteExact) {
      store.compareAndDeleteExact = async () => false;
    }
    try {
      const rb = await rollbackFreezeRegister({
        job_id,
        session_id,
        freeze_id,
        written: raw as never,
        priorRaw: null,
        prior: null,
      });
      assert.equal(rb.ok, false);
      if (!rb.ok) assert.equal(rb.code, "AUTH_REF_ROLLBACK_CONFLICT");
    } finally {
      store.compareAndSetExact = origSet;
      if (origDel && store.compareAndDeleteExact) store.compareAndDeleteExact = origDel;
    }
  });

  await asyncTest("6. Corrupt Freeze lease during rollback is fail-closed", async () => {
    const session_id = "sess_d_r6_rb_corrupt";
    const freeze_id = "fz_d_r6_rb_corrupt";
    const job_id = "job_d_r6_rb_corrupt";
    await durableKv().set(freezeAuthorityLeaseKey(session_id, freeze_id), { broken: true }, { ex: 60 });
    const rb = await rollbackFreezeRegister({
      job_id,
      session_id,
      freeze_id,
      written: {
        v: 2,
        session_id,
        freeze_id,
        holders: [job_id],
        drain: null,
      },
      priorRaw: null,
      prior: null,
    });
    assert.equal(rb.ok, false);
    if (!rb.ok) assert.equal(rb.code, "AUTH_REF_ROLLBACK_CORRUPT");
  });

  await asyncTest(
    "7. Session register fail + rollback conflict persists partial marker",
    async () => {
      const session_id = "sess_d_r6_partial";
      const freeze_id = "fz_d_r6_partial";
      const job_a = "job_d_r6_partial_a";
      const job_b = "job_d_r6_partial_b";
      await ensureReportLifecycleStarted({ job_id: job_b, session_id });
      await registerAuthorityJobRefs({ job_id: job_a, session_id, freeze_id });
      // Put session into purging via job_a purge path pieces: release+begin manually through purge.
      await durableKv().set(freezeAuthorityKey(session_id, freeze_id), { x: 1 }, { ex: 60 });
      await durableKv().set(profileAuthorityKey(session_id, freeze_id), { x: 1 }, { ex: 60 });
      await ensureReportLifecycleStarted({ job_id: job_a, session_id });

      const { __setAuthorityLifecycleHookForTests } = await import(
        "../lib/poju/decision-intake/report-data-lifecycle"
      );

      const store = durableKv() as {
        compareAndSetExact: (...args: unknown[]) => Promise<boolean>;
        compareAndDeleteExact?: (...args: unknown[]) => Promise<boolean>;
      };
      const origSet = store.compareAndSetExact.bind(store);
      const origDel = store.compareAndDeleteExact?.bind(store);

      __setAuthorityLifecycleHookForTests({
        beforeSessionAuthorityDelete: async () => {
          // Allow Freeze register for fz_new, then force rollback CAS to fail.
          let freezeWriteDone = false;
          store.compareAndSetExact = async (key: unknown, ...rest: unknown[]) => {
            const k = String(key);
            if (k.includes("auth-ref") && k.includes("fz_new")) {
              if (!freezeWriteDone) {
                freezeWriteDone = true;
                return origSet(key, ...rest);
              }
              return false; // rollback CAS fails
            }
            return origSet(key, ...rest);
          };
          if (store.compareAndDeleteExact) {
            store.compareAndDeleteExact = async (key: unknown, ...rest: unknown[]) => {
              if (String(key).includes("fz_new")) return false;
              return origDel ? origDel(key, ...rest) : false;
            };
          }
          await assert.rejects(
            () => registerAuthorityJobRefs({ job_id: job_b, session_id, freeze_id: "fz_new" }),
            (e: unknown) =>
              e instanceof AuthorityRefError &&
              (e.code === "AUTH_REF_ROLLBACK_CONFLICT" || e.code === "AUTH_REF_ROLLBACK_UNMARKED"),
          );
          const life = await loadReportLifecycle(job_b);
          assert.ok(life?.authority_register_partial);
          assert.equal(life!.authority_register_partial!.job_id, job_b);
          assert.equal(life!.authority_register_partial!.freeze_id, "fz_new");
        },
      });

      try {
        await purgeReportPersonalContent({
          job_id: job_a,
          session_id,
          freeze_id,
          reason: "ack",
        });
      } finally {
        __setAuthorityLifecycleHookForTests(null);
        store.compareAndSetExact = origSet;
        if (origDel && store.compareAndDeleteExact) store.compareAndDeleteExact = origDel;
      }
    },
  );

  console.log("Unit D-R6 authority stage CAS tests complete");
}

async function normalizeFromLife(job_id: string) {
  const life = await loadReportLifecycle(job_id);
  assert.ok(life?.authority_purge);
  return life!.authority_purge!;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
