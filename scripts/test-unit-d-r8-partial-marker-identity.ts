/**
 * Unit D-R8 — identity-bound partial marker clear (never wipe superseding marker B).
 *
 *   pnpm test:unit-d-r8-partial-marker-identity
 */
import assert from "node:assert/strict";

import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { durableKv } from "../lib/kv/client";
import {
  AuthorityRefError,
  clearAuthorityRegisterPartial,
  ensureReportLifecycleStarted,
  loadReportLifecycle,
  registerAuthorityJobRefs,
  reportLifecycleKey,
} from "../lib/poju/decision-intake/report-data-lifecycle";

installIntakeR6TestGlobals("dev_unit_d_r8");
if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
  process.env.POJU_AUTHORITY_SIGNING_SECRET = "unit-d-r8-partial-marker-identity-test-secret";
}

const asyncTest = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`PASS ${name}`);
};

async function main() {
  console.log("Unit D-R8 partial marker identity tests starting");

  await asyncTest(
    "1. Clearing marker A must not wipe concurrent superseding marker B",
    async () => {
      const job_id = "job_d_r8_supercede";
      const freeze_id = "fz_d_r8_supercede";
      const session_id = "sess_d_r8_supercede";
      await ensureReportLifecycleStarted({ job_id, session_id });
      const life = await loadReportLifecycle(job_id);
      assert.ok(life);

      const markerA = {
        job_id,
        freeze_id,
        at: "2026-12-01T00:00:00.000Z",
        reason: "marker-A",
        token: "token-A",
      };
      const markerB = {
        job_id,
        freeze_id: "fz_d_r8_other",
        at: "2026-12-01T00:00:01.000Z",
        reason: "marker-B",
        token: "token-B",
      };

      await durableKv().set(
        reportLifecycleKey(job_id),
        { ...life!, authority_register_partial: markerA },
        { ex: 3600 },
      );

      const store = durableKv() as {
        compareAndSetExact: (
          key: string,
          expected: string | null,
          next: unknown,
          opts?: { ex?: number },
        ) => Promise<boolean>;
      };
      const orig = store.compareAndSetExact.bind(store);
      let injected = false;
      store.compareAndSetExact = async (key, expected, next, opts) => {
        if (key === reportLifecycleKey(job_id) && !injected) {
          injected = true;
          // Inject marker B before the clear CAS lands (simulate concurrent new failure).
          await orig(
            key,
            expected,
            { ...(await loadReportLifecycle(job_id))!, authority_register_partial: markerB },
            opts,
          );
          return false; // force clear(A) to re-read
        }
        return orig(key, expected, next, opts);
      };

      try {
        await assert.rejects(
          () => clearAuthorityRegisterPartial(job_id, markerA),
          (e: unknown) =>
            e instanceof AuthorityRefError && e.code === "AUTH_REF_PARTIAL_CLEAR_SUPERSEDED",
        );
        const after = await loadReportLifecycle(job_id);
        assert.equal(after?.authority_register_partial?.token, "token-B");
        assert.equal(after?.authority_register_partial?.reason, "marker-B");
      } finally {
        store.compareAndSetExact = orig;
      }

      // Subsequent register must fail closed until B is recovered/cleared properly —
      // here we leave B in place and ensure register sees it and does not silently drop it.
      // Plant no freeze holders so recovery is already_clean, then clear must target B.
      await assert.rejects(
        () => clearAuthorityRegisterPartial(job_id, markerA),
        (e: unknown) =>
          e instanceof AuthorityRefError && e.code === "AUTH_REF_PARTIAL_CLEAR_SUPERSEDED",
      );
      assert.equal((await loadReportLifecycle(job_id))?.authority_register_partial?.token, "token-B");

      // Clearing with B's identity succeeds.
      await clearAuthorityRegisterPartial(job_id, markerB);
      assert.equal((await loadReportLifecycle(job_id))?.authority_register_partial ?? null, null);
    },
  );

  await asyncTest(
    "2. Readback window: newer marker after CAS clear of A keeps B and fail-closes",
    async () => {
      const job_id = "job_d_r8_readback";
      const freeze_id = "fz_d_r8_readback";
      const session_id = "sess_d_r8_readback";
      await ensureReportLifecycleStarted({ job_id, session_id });
      const life = await loadReportLifecycle(job_id);
      assert.ok(life);

      const markerA = {
        job_id,
        freeze_id,
        at: "2026-12-01T01:00:00.000Z",
        reason: "A",
        token: "tok-A-rb",
      };
      const markerB = {
        job_id,
        freeze_id,
        at: "2026-12-01T01:00:02.000Z",
        reason: "B",
        token: "tok-B-rb",
      };

      await durableKv().set(
        reportLifecycleKey(job_id),
        { ...life!, authority_register_partial: markerA },
        { ex: 3600 },
      );

      const store = durableKv() as {
        get: (key: string) => Promise<unknown>;
        compareAndSetExact: (
          key: string,
          expected: string | null,
          next: unknown,
          opts?: { ex?: number },
        ) => Promise<boolean>;
      };
      const origGet = store.get.bind(store);
      const origCas = store.compareAndSetExact.bind(store);
      let clearSucceeded = false;
      let readbackCount = 0;

      store.compareAndSetExact = async (key, expected, next, opts) => {
        const ok = await origCas(key, expected, next, opts);
        if (ok && key === reportLifecycleKey(job_id)) {
          clearSucceeded = true;
          // Immediately plant B after successful clear of A (before readback).
          await durableKv().set(
            key,
            { ...(await loadReportLifecycle(job_id))!, authority_register_partial: markerB },
            { ex: 3600 },
          );
        }
        return ok;
      };

      // Count post-clear loads via get on lifecycle — optional; primary assert is SUPERSEDED.
      store.get = async (key: string) => {
        const v = await origGet(key);
        if (clearSucceeded && key === reportLifecycleKey(job_id)) readbackCount += 1;
        return v;
      };

      try {
        await assert.rejects(
          () => clearAuthorityRegisterPartial(job_id, markerA),
          (e: unknown) =>
            e instanceof AuthorityRefError && e.code === "AUTH_REF_PARTIAL_CLEAR_SUPERSEDED",
        );
        assert.equal((await loadReportLifecycle(job_id))?.authority_register_partial?.token, "tok-B-rb");
        assert.ok(readbackCount >= 1 || clearSucceeded);
      } finally {
        store.compareAndSetExact = origCas;
        store.get = origGet;
      }

      // Register with B present must recover/clear B (identity from life read), not silently proceed past.
      // No freeze lease → recovery already_clean, then clear B succeeds inside register.
      await registerAuthorityJobRefs({ job_id, session_id, freeze_id });
      assert.equal((await loadReportLifecycle(job_id))?.authority_register_partial ?? null, null);
    },
  );

  console.log("Unit D-R8 partial marker identity tests complete");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
