/**
 * Unit D-R12 — Report Lifecycle contract closure (schema, identity, KV, preservation).
 *
 *   pnpm test:unit-d-r12-lifecycle-contract
 */
import assert from "node:assert/strict";

import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { durableKv } from "../lib/kv/client";
import {
  AuthorityRefError,
  clearAuthorityRegisterPartial,
  ensureReportLifecycleStarted,
  freezeAuthorityLeaseKey,
  inspectReportLifecycle,
  isLifecycleIsoTimestamp,
  loadReportLifecycle,
  markReportLifecycleCompleted,
  registerAuthorityJobRefs,
  reportLifecycleKey,
  sessionAuthorityLeaseKey,
} from "../lib/poju/decision-intake/report-data-lifecycle";

installIntakeR6TestGlobals("dev_unit_d_r12");
if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
  process.env.POJU_AUTHORITY_SIGNING_SECRET = "unit-d-r12-lifecycle-contract-test-secret";
}

const asyncTest = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`PASS ${name}`);
};

function validLife(job_id: string, session_id: string, extra: Record<string, unknown> = {}) {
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
    ...extra,
  };
}

async function assertRefuseUnchanged(
  job_id: string,
  session_id: string,
  freeze_id: string,
  raw: unknown,
  code: string,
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
  const beforeLife = await durableKv().get(lifeKey);
  const beforeFreeze = await durableKv().get(fKey);
  const beforeSession = await durableKv().get(sKey);

  await assert.rejects(
    () => registerAuthorityJobRefs({ job_id, session_id, freeze_id }),
    (e: unknown) => e instanceof AuthorityRefError && e.code === code,
  );

  assert.deepEqual(await durableKv().get(lifeKey), beforeLife);
  assert.deepEqual(await durableKv().get(fKey), beforeFreeze);
  assert.deepEqual(await durableKv().get(sKey), beforeSession);
}

async function main() {
  console.log("Unit D-R12 lifecycle contract tests starting");

  // ── A. Schema ──────────────────────────────────────────────
  await asyncTest("A1. Missing each required field → invalid_shape / refuse", async () => {
    const required = [
      "v",
      "job_id",
      "session_id",
      "state",
      "created_at",
      "completed_at",
      "acked_at",
      "absolute_expires_at",
      "content_expires_at",
      "last_purge_at",
      "pass_charge_ref",
    ] as const;
    for (const field of required) {
      const job_id = `job_d_r12_miss_${field}`;
      const session_id = `sess_d_r12_miss_${field}`;
      const freeze_id = `fz_d_r12_miss_${field}`;
      const raw = { ...validLife(job_id, session_id) } as Record<string, unknown>;
      delete raw[field];
      const probe = await (async () => {
        await durableKv().set(reportLifecycleKey(job_id), raw, { ex: 3600 });
        return inspectReportLifecycle(job_id);
      })();
      assert.equal(probe.status, "corrupt", `missing ${field}`);
      if (field === "v") {
        assert.equal(probe.status === "corrupt" && probe.reason, "version_mismatch");
      } else if (field === "job_id") {
        assert.equal(probe.status === "corrupt" && probe.reason, "job_id_mismatch");
      } else {
        assert.equal(probe.status === "corrupt" && probe.reason, "invalid_shape");
      }
      await assertRefuseUnchanged(job_id, session_id, freeze_id, raw, "AUTH_REF_LIFECYCLE_CORRUPT");
    }
  });

  await asyncTest("A2. Required field type errors → corrupt", async () => {
    const job_id = "job_d_r12_type_err";
    const session_id = "sess_d_r12_type_err";
    const cases: Array<Record<string, unknown>> = [
      { ...validLife(job_id, session_id), session_id: 123 },
      { ...validLife(job_id, session_id), state: 1 },
      { ...validLife(job_id, session_id), created_at: 99 },
      { ...validLife(job_id, session_id), absolute_expires_at: true },
      { ...validLife(job_id, session_id), completed_at: 0 },
      { ...validLife(job_id, session_id), pass_charge_ref: 42 },
    ];
    for (let i = 0; i < cases.length; i += 1) {
      const raw = cases[i]!;
      await durableKv().set(reportLifecycleKey(`${job_id}_${i}`), raw, { ex: 3600 });
      // rewrite job_id inside raw to match key
      const jid = `${job_id}_${i}`;
      const shaped = { ...raw, job_id: jid };
      await assertRefuseUnchanged(
        jid,
        `${session_id}_${i}`,
        `fz_${i}`,
        shaped,
        "AUTH_REF_LIFECYCLE_CORRUPT",
      );
    }
  });

  await asyncTest("A3. Illegal state / empty session / empty pass_charge_ref", async () => {
    await assertRefuseUnchanged(
      "job_d_r12_bad_state",
      "sess_d_r12_bad_state",
      "fz_d_r12_bad_state",
      { ...validLife("job_d_r12_bad_state", "sess_d_r12_bad_state"), state: "active" },
      "AUTH_REF_LIFECYCLE_CORRUPT",
    );
    await assertRefuseUnchanged(
      "job_d_r12_empty_sess",
      "sess_d_r12_empty_sess",
      "fz_d_r12_empty_sess",
      { ...validLife("job_d_r12_empty_sess", "x"), session_id: "   " },
      "AUTH_REF_LIFECYCLE_CORRUPT",
    );
    await assertRefuseUnchanged(
      "job_d_r12_empty_pass",
      "sess_d_r12_empty_pass",
      "fz_d_r12_empty_pass",
      { ...validLife("job_d_r12_empty_pass", "sess_d_r12_empty_pass"), pass_charge_ref: "" },
      "AUTH_REF_LIFECYCLE_CORRUPT",
    );
  });

  await asyncTest("A4. Invalid job_id / freeze_id / authority_purge / partial", async () => {
    await assertRefuseUnchanged(
      "job_d_r12_wrong_job",
      "sess_d_r12_wrong_job",
      "fz_d_r12_wrong_job",
      { ...validLife("OTHER", "sess_d_r12_wrong_job") },
      "AUTH_REF_LIFECYCLE_CORRUPT",
    );
    await assertRefuseUnchanged(
      "job_d_r12_bad_fz",
      "sess_d_r12_bad_fz",
      "fz_d_r12_bad_fz",
      { ...validLife("job_d_r12_bad_fz", "sess_d_r12_bad_fz"), freeze_id: "" },
      "AUTH_REF_LIFECYCLE_CORRUPT",
    );
    await assertRefuseUnchanged(
      "job_d_r12_purge_miss",
      "sess_d_r12_purge_miss",
      "fz_d_r12_purge_miss",
      {
        ...validLife("job_d_r12_purge_miss", "sess_d_r12_purge_miss"),
        authority_purge: { freeze: "registered" },
      },
      "AUTH_REF_LIFECYCLE_CORRUPT",
    );
    await assertRefuseUnchanged(
      "job_d_r12_purge_bad",
      "sess_d_r12_purge_bad",
      "fz_d_r12_purge_bad",
      {
        ...validLife("job_d_r12_purge_bad", "sess_d_r12_purge_bad"),
        authority_purge: { freeze: "registered", session: "wat" },
      },
      "AUTH_REF_LIFECYCLE_CORRUPT",
    );
    await assertRefuseUnchanged(
      "job_d_r12_partial_tok",
      "sess_d_r12_partial_tok",
      "fz_d_r12_partial_tok",
      {
        ...validLife("job_d_r12_partial_tok", "sess_d_r12_partial_tok"),
        authority_register_partial: {
          job_id: "job_d_r12_partial_tok",
          freeze_id: "fz_d_r12_partial_tok",
          at: "2026-12-01T16:00:00.000Z",
          reason: "x",
        },
      },
      "AUTH_REF_LIFECYCLE_CORRUPT",
    );
    await assertRefuseUnchanged(
      "job_d_r12_partial_at",
      "sess_d_r12_partial_at",
      "fz_d_r12_partial_at",
      {
        ...validLife("job_d_r12_partial_at", "sess_d_r12_partial_at"),
        authority_register_partial: {
          job_id: "job_d_r12_partial_at",
          freeze_id: "fz_d_r12_partial_at",
          at: "not-a-date",
          reason: "x",
          token: "t",
        },
      },
      "AUTH_REF_LIFECYCLE_CORRUPT",
    );
  });

  await asyncTest("A5. Illegal dates / overflow on every time field", async () => {
    const fields = [
      "created_at",
      "absolute_expires_at",
      "completed_at",
      "acked_at",
      "content_expires_at",
      "last_purge_at",
    ] as const;
    for (const field of fields) {
      const job_id = `job_d_r12_badtime_${field}`;
      const session_id = `sess_d_r12_badtime_${field}`;
      const freeze_id = `fz_d_r12_badtime_${field}`;
      const overflow = { ...validLife(job_id, session_id), [field]: "2026-02-31T00:00:00.000Z" };
      const garbage = { ...validLife(job_id, session_id), [field]: "yesterday" };
      assert.equal(isLifecycleIsoTimestamp("2026-02-31T00:00:00.000Z"), false);
      assert.equal(isLifecycleIsoTimestamp("yesterday"), false);
      assert.equal(isLifecycleIsoTimestamp("2026-12-01T16:00:00.000Z"), true);
      await assertRefuseUnchanged(job_id, session_id, freeze_id, overflow, "AUTH_REF_LIFECYCLE_CORRUPT");
      await assertRefuseUnchanged(
        `${job_id}_g`,
        `${session_id}_g`,
        `${freeze_id}_g`,
        { ...garbage, job_id: `${job_id}_g`, session_id: `${session_id}_g` },
        "AUTH_REF_LIFECYCLE_CORRUPT",
      );
    }
  });

  await asyncTest("A6. Nullable time fields: null and valid ISO both ok", async () => {
    const job_id = "job_d_r12_nullable_ok";
    const session_id = "sess_d_r12_nullable_ok";
    const withNulls = validLife(job_id, session_id);
    await durableKv().set(reportLifecycleKey(job_id), withNulls, { ex: 3600 });
    assert.equal((await inspectReportLifecycle(job_id)).status, "ok");

    const withTimes = validLife(`${job_id}_t`, `${session_id}_t`, {
      completed_at: "2026-12-01T17:00:00.000Z",
      acked_at: "2026-12-01T17:01:00.000Z",
      content_expires_at: "2026-12-08T17:00:00.000Z",
      last_purge_at: "2026-12-01T17:02:00.000Z",
      pass_charge_ref: "pass_ref_1",
    });
    await durableKv().set(reportLifecycleKey(`${job_id}_t`), withTimes, { ex: 3600 });
    assert.equal((await inspectReportLifecycle(`${job_id}_t`)).status, "ok");
  });

  // ── B. Identity ────────────────────────────────────────────
  await asyncTest("B1. Matching session allows register", async () => {
    const job_id = "job_d_r12_sess_ok";
    const session_id = "sess_d_r12_sess_ok";
    const freeze_id = "fz_d_r12_sess_ok";
    await ensureReportLifecycleStarted({ job_id, session_id });
    await registerAuthorityJobRefs({ job_id, session_id, freeze_id });
    assert.ok(await durableKv().get(freezeAuthorityLeaseKey(session_id, freeze_id)));
  });

  await asyncTest("B2. Session mismatch refuses; raw+leases unchanged", async () => {
    const job_id = "job_d_r12_sess_bad";
    const session_id = "sess_d_r12_sess_bad";
    const freeze_id = "fz_d_r12_sess_bad";
    const raw = validLife(job_id, "sess_OTHER");
    await assertRefuseUnchanged(
      job_id,
      session_id,
      freeze_id,
      raw,
      "AUTH_REF_LIFECYCLE_SESSION_MISMATCH",
    );
  });

  await asyncTest("B3. Matching bound freeze allows register", async () => {
    const job_id = "job_d_r12_fz_ok";
    const session_id = "sess_d_r12_fz_ok";
    const freeze_id = "fz_d_r12_fz_ok";
    await durableKv().set(
      reportLifecycleKey(job_id),
      validLife(job_id, session_id, { freeze_id }),
      { ex: 3600 },
    );
    await registerAuthorityJobRefs({ job_id, session_id, freeze_id });
    assert.ok(await durableKv().get(freezeAuthorityLeaseKey(session_id, freeze_id)));
  });

  await asyncTest("B4. Bound freeze mismatch refuses; unchanged", async () => {
    const job_id = "job_d_r12_fz_bad";
    const session_id = "sess_d_r12_fz_bad";
    const freeze_id = "fz_d_r12_fz_bad";
    const raw = validLife(job_id, session_id, { freeze_id: "fz_BOUND_OTHER" });
    await assertRefuseUnchanged(
      job_id,
      session_id,
      freeze_id,
      raw,
      "AUTH_REF_LIFECYCLE_FREEZE_MISMATCH",
    );
  });

  await asyncTest("B5. freeze_id absent/null keeps compatible register", async () => {
    const job_id = "job_d_r12_fz_null";
    const session_id = "sess_d_r12_fz_null";
    const freeze_id = "fz_d_r12_fz_null";
    await durableKv().set(
      reportLifecycleKey(job_id),
      validLife(job_id, session_id, { freeze_id: null }),
      { ex: 3600 },
    );
    await registerAuthorityJobRefs({ job_id, session_id, freeze_id });
    assert.ok(await durableKv().get(freezeAuthorityLeaseKey(session_id, freeze_id)));

    const job2 = "job_d_r12_fz_absent";
    await durableKv().set(reportLifecycleKey(job2), validLife(job2, session_id), { ex: 3600 });
    await registerAuthorityJobRefs({
      job_id: job2,
      session_id,
      freeze_id: "fz_d_r12_fz_absent",
    });
  });

  await asyncTest("B6. Absent lifecycle still registers", async () => {
    const job_id = "job_d_r12_absent";
    const session_id = "sess_d_r12_absent";
    const freeze_id = "fz_d_r12_absent";
    assert.equal((await inspectReportLifecycle(job_id)).status, "absent");
    await registerAuthorityJobRefs({ job_id, session_id, freeze_id });
    assert.ok(await durableKv().get(freezeAuthorityLeaseKey(session_id, freeze_id)));
  });

  await asyncTest("B7. Partial marker match / mismatch / identity clear", async () => {
    const job_id = "job_d_r12_partial_id";
    const session_id = "sess_d_r12_partial_id";
    const freeze_id = "fz_d_r12_partial_id";
    await ensureReportLifecycleStarted({ job_id, session_id });
    const life = await loadReportLifecycle(job_id);
    assert.ok(life);
    const markerB = {
      job_id,
      freeze_id: "fz_other_partial",
      at: "2026-12-01T18:00:00.000Z",
      reason: "other",
      token: "tok-B",
    };
    await durableKv().set(
      reportLifecycleKey(job_id),
      { ...life!, authority_register_partial: markerB },
      { ex: 3600 },
    );
    await assert.rejects(
      () => registerAuthorityJobRefs({ job_id, session_id, freeze_id }),
      (e: unknown) =>
        e instanceof AuthorityRefError && e.code === "AUTH_REF_PARTIAL_MARKER_MISMATCH",
    );
    assert.deepEqual((await loadReportLifecycle(job_id))?.authority_register_partial, markerB);

    const markerA = {
      job_id,
      freeze_id,
      at: "2026-12-01T18:00:01.000Z",
      reason: "match",
      token: "tok-A",
    };
    await durableKv().set(
      reportLifecycleKey(job_id),
      { ...(await loadReportLifecycle(job_id))!, authority_register_partial: markerA },
      { ex: 3600 },
    );
    await registerAuthorityJobRefs({ job_id, session_id, freeze_id });
    assert.equal((await loadReportLifecycle(job_id))?.authority_register_partial ?? null, null);

    await durableKv().set(
      reportLifecycleKey(job_id),
      {
        ...(await loadReportLifecycle(job_id))!,
        authority_register_partial: { ...markerA, token: "tok-B2", reason: "B2" },
      },
      { ex: 3600 },
    );
    await assert.rejects(
      () => clearAuthorityRegisterPartial(job_id, markerA),
      (e: unknown) =>
        e instanceof AuthorityRefError && e.code === "AUTH_REF_PARTIAL_CLEAR_SUPERSEDED",
    );
  });

  // ── C covered by assertRefuseUnchanged throughout ─────────
  await asyncTest("C1. Corrupt refuses without clearing partial or sibling leases", async () => {
    const job_id = "job_d_r12_c_partial";
    const session_id = "sess_d_r12_c_partial";
    const freeze_id = "fz_d_r12_c_partial";
    const marker = {
      job_id,
      freeze_id,
      at: "2026-12-01T19:00:00.000Z",
      reason: "keep",
      token: "keep-tok",
    };
    // Outer corrupt via bad state but still embeds a well-formed-looking partial blob
    // (state illegal ⇒ corrupt before nested re-check).
    const raw = {
      ...validLife(job_id, session_id),
      state: "nope",
      authority_register_partial: marker,
    };
    await assertRefuseUnchanged(job_id, session_id, freeze_id, raw, "AUTH_REF_LIFECYCLE_CORRUPT");
    const still = (await durableKv().get(reportLifecycleKey(job_id))) as typeof raw;
    assert.deepEqual(still.authority_register_partial, marker);
  });

  // ── D. KV semantics ────────────────────────────────────────
  await asyncTest("D1. Absent / null / valid / expired exists semantics", async () => {
    const store = durableKv() as {
      exists: (...keys: string[]) => Promise<number>;
      set: (k: string, v: unknown, o?: { ex?: number }) => Promise<unknown>;
      get: (k: string) => Promise<unknown>;
    };
    const absentKey = reportLifecycleKey("job_d_r12_kv_absent");
    assert.equal(await store.exists(absentKey), 0);
    assert.equal((await inspectReportLifecycle("job_d_r12_kv_absent")).status, "absent");

    const nullKey = reportLifecycleKey("job_d_r12_kv_null");
    await store.set(nullKey, null, { ex: 3600 });
    assert.equal(await store.exists(nullKey), 1);
    assert.equal(await store.get(nullKey), null);
    assert.equal((await inspectReportLifecycle("job_d_r12_kv_null")).status, "corrupt");

    const okKey = reportLifecycleKey("job_d_r12_kv_ok");
    await store.set(okKey, validLife("job_d_r12_kv_ok", "sess_d_r12_kv_ok"), { ex: 3600 });
    assert.equal(await store.exists(okKey), 1);
    assert.equal((await inspectReportLifecycle("job_d_r12_kv_ok")).status, "ok");

    const expKey = reportLifecycleKey("job_d_r12_kv_exp");
    await store.set(expKey, validLife("job_d_r12_kv_exp", "sess_d_r12_kv_exp"), { ex: 1 });
    await new Promise((r) => setTimeout(r, 1100));
    assert.equal(await store.exists(expKey), 0);
    assert.equal((await inspectReportLifecycle("job_d_r12_kv_exp")).status, "absent");
  });

  await asyncTest("D2. exists unavailable → register KV unavailable (fail-closed)", async () => {
    const job_id = "job_d_r12_kv_no_exists";
    const session_id = "sess_d_r12_kv_no_exists";
    const freeze_id = "fz_d_r12_kv_no_exists";
    const lifeKey = reportLifecycleKey(job_id);
    const fKey = freezeAuthorityLeaseKey(session_id, freeze_id);
    const sKey = sessionAuthorityLeaseKey(session_id);
    const raw = validLife(job_id, session_id);
    await durableKv().set(lifeKey, raw, { ex: 3600 });
    const priorFreeze = {
      v: 2,
      session_id,
      freeze_id,
      holders: ["prior_holder"],
      drain: null,
    };
    await durableKv().set(fKey, priorFreeze, { ex: 3600 });

    const store = durableKv() as {
      exists: (...keys: string[]) => Promise<number>;
    };
    const orig = store.exists.bind(store);
    // Shadow prototype exists — instance override makes typeof !== "function".
    Object.defineProperty(store, "exists", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      await assert.rejects(
        () => registerAuthorityJobRefs({ job_id, session_id, freeze_id }),
        (e: unknown) =>
          e instanceof AuthorityRefError && e.code === "AUTH_REF_LIFECYCLE_KV_UNAVAILABLE",
      );
      assert.deepEqual(await durableKv().get(lifeKey), raw);
      assert.deepEqual(await durableKv().get(fKey), priorFreeze);
      assert.equal(await durableKv().get(sKey), null);
    } finally {
      Object.defineProperty(store, "exists", {
        value: orig,
        configurable: true,
        writable: true,
      });
    }
  });

  // ── E. Preservation ────────────────────────────────────────
  await asyncTest("E1. Unknown fields survive load + lifecycle update", async () => {
    const job_id = "job_d_r12_unknown";
    const session_id = "sess_d_r12_unknown";
    const raw = validLife(job_id, session_id, {
      future_extension: { nest: true, n: 7 },
      another_flag: "keep-me",
    });
    await durableKv().set(reportLifecycleKey(job_id), raw, { ex: 3600 });
    const loaded = await loadReportLifecycle(job_id);
    assert.ok(loaded);
    assert.deepEqual((loaded as { future_extension?: unknown }).future_extension, {
      nest: true,
      n: 7,
    });
    assert.equal((loaded as { another_flag?: string }).another_flag, "keep-me");

    await markReportLifecycleCompleted({ job_id });
    const after = (await durableKv().get(reportLifecycleKey(job_id))) as Record<string, unknown>;
    assert.equal(after.state, "completed_unacked");
    assert.deepEqual(after.future_extension, { nest: true, n: 7 });
    assert.equal(after.another_flag, "keep-me");
  });

  console.log("Unit D-R12 lifecycle contract tests complete");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
