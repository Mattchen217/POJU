/**
 * Unit D-R9 — register entry fail-closed on mismatched / corrupt partial markers.
 *
 *   pnpm test:unit-d-r9-partial-marker-gate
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

installIntakeR6TestGlobals("dev_unit_d_r9");
if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
  process.env.POJU_AUTHORITY_SIGNING_SECRET = "unit-d-r9-partial-marker-gate-test-secret";
}

const asyncTest = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`PASS ${name}`);
};

async function main() {
  console.log("Unit D-R9 partial marker gate tests starting");

  await asyncTest(
    "1. Marker B freeze_id ≠ request → register fails; B unchanged",
    async () => {
      const job_id = "job_d_r9_fz_mismatch";
      const session_id = "sess_d_r9_fz_mismatch";
      const request_freeze = "fz_d_r9_request";
      await ensureReportLifecycleStarted({ job_id, session_id });
      const life = await loadReportLifecycle(job_id);
      assert.ok(life);

      const markerB = {
        job_id,
        freeze_id: "fz_d_r9_other",
        at: "2026-12-01T10:00:00.000Z",
        reason: "other-freeze-partial",
        token: "token-B-fz",
      };
      await durableKv().set(
        reportLifecycleKey(job_id),
        { ...life!, authority_register_partial: markerB },
        { ex: 3600 },
      );

      await assert.rejects(
        () => registerAuthorityJobRefs({ job_id, session_id, freeze_id: request_freeze }),
        (e: unknown) =>
          e instanceof AuthorityRefError && e.code === "AUTH_REF_PARTIAL_MARKER_MISMATCH",
      );

      const after = await loadReportLifecycle(job_id);
      assert.deepEqual(after?.authority_register_partial, markerB);
    },
  );

  await asyncTest(
    "2. Marker job_id ≠ request → register fails; marker unchanged",
    async () => {
      const job_id = "job_d_r9_job_mismatch";
      const session_id = "sess_d_r9_job_mismatch";
      const freeze_id = "fz_d_r9_job_mismatch";
      await ensureReportLifecycleStarted({ job_id, session_id });
      const life = await loadReportLifecycle(job_id);
      assert.ok(life);

      const marker = {
        job_id: "job_d_r9_someone_else",
        freeze_id,
        at: "2026-12-01T11:00:00.000Z",
        reason: "wrong-job",
        token: "token-wrong-job",
      };
      await durableKv().set(
        reportLifecycleKey(job_id),
        { ...life!, authority_register_partial: marker },
        { ex: 3600 },
      );

      await assert.rejects(
        () => registerAuthorityJobRefs({ job_id, session_id, freeze_id }),
        (e: unknown) =>
          e instanceof AuthorityRefError && e.code === "AUTH_REF_PARTIAL_MARKER_MISMATCH",
      );
      assert.deepEqual((await loadReportLifecycle(job_id))?.authority_register_partial, marker);
    },
  );

  await asyncTest("3. Marker missing token → register fails (corrupt)", async () => {
    const job_id = "job_d_r9_no_token";
    const session_id = "sess_d_r9_no_token";
    const freeze_id = "fz_d_r9_no_token";
    await ensureReportLifecycleStarted({ job_id, session_id });
    const life = await loadReportLifecycle(job_id);
    assert.ok(life);

    const broken = {
      job_id,
      freeze_id,
      at: "2026-12-01T12:00:00.000Z",
      reason: "no-token",
      // token intentionally absent
    };
    await durableKv().set(
      reportLifecycleKey(job_id),
      { ...life!, authority_register_partial: broken },
      { ex: 3600 },
    );

    // D-R12: nested partial is part of outer schema — corrupt marker ⇒ lifecycle corrupt.
    await assert.rejects(
      () => registerAuthorityJobRefs({ job_id, session_id, freeze_id }),
      (e: unknown) =>
        e instanceof AuthorityRefError && e.code === "AUTH_REF_LIFECYCLE_CORRUPT",
    );
    assert.equal(await loadReportLifecycle(job_id), null);
    const raw = (await durableKv().get(reportLifecycleKey(job_id))) as {
      authority_register_partial?: { reason?: string };
    };
    assert.equal(raw?.authority_register_partial?.reason, "no-token");
  });

  await asyncTest(
    "4. Matching marker still recovers; D-R8 clear identity preserved",
    async () => {
      const job_id = "job_d_r9_match_ok";
      const session_id = "sess_d_r9_match_ok";
      const freeze_id = "fz_d_r9_match_ok";
      await ensureReportLifecycleStarted({ job_id, session_id });
      const life = await loadReportLifecycle(job_id);
      assert.ok(life);

      const marker = {
        job_id,
        freeze_id,
        at: "2026-12-01T13:00:00.000Z",
        reason: "match-ok",
        token: "token-match-ok",
      };
      await durableKv().set(
        reportLifecycleKey(job_id),
        { ...life!, authority_register_partial: marker },
        { ex: 3600 },
      );

      await registerAuthorityJobRefs({ job_id, session_id, freeze_id });
      assert.equal((await loadReportLifecycle(job_id))?.authority_register_partial ?? null, null);

      // Already cleared: clear(A) is idempotent success.
      await clearAuthorityRegisterPartial(job_id, marker);

      // Re-plant B then clear with A must SUPERSEDED (D-R8 regression).
      const markerB = { ...marker, token: "token-B-reg", reason: "B", at: "2026-12-01T13:00:01.000Z" };
      await durableKv().set(
        reportLifecycleKey(job_id),
        {
          ...(await loadReportLifecycle(job_id))!,
          authority_register_partial: markerB,
        },
        { ex: 3600 },
      );
      await assert.rejects(
        () => clearAuthorityRegisterPartial(job_id, marker),
        (e: unknown) =>
          e instanceof AuthorityRefError && e.code === "AUTH_REF_PARTIAL_CLEAR_SUPERSEDED",
      );
      assert.equal((await loadReportLifecycle(job_id))?.authority_register_partial?.token, "token-B-reg");

      // Register against different freeze while B outstanding must also fail closed.
      await assert.rejects(
        () => registerAuthorityJobRefs({ job_id, session_id, freeze_id: "fz_other_request" }),
        (e: unknown) =>
          e instanceof AuthorityRefError && e.code === "AUTH_REF_PARTIAL_MARKER_MISMATCH",
      );
      assert.equal((await loadReportLifecycle(job_id))?.authority_register_partial?.token, "token-B-reg");
    },
  );

  console.log("Unit D-R9 partial marker gate tests complete");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
