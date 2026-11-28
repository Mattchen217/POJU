/**
 * Unit C-R1 — lifecycle bookkeeping fail-closed.
 *
 *   pnpm test:unit-c-r1-lifecycle-fail-closed
 */
import assert from "node:assert/strict";

import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { durableKv, KV_TTL } from "../lib/kv/client";
import {
  bindBrowserTaskCredential,
  generateBrowserTaskCredential,
  loadBrowserTaskCredentialRecord,
} from "../lib/poju/decision-intake/browser-task-credential";
import {
  REPORT_BATCH2_INNGEST_EVENT_FIELDS,
  REPORT_COMPLETED_UNACKED_TTL_SECONDS,
  REPORT_JOB_ABSOLUTE_TTL_SECONDS,
  REPORT_LIFECYCLE_PLATFORM_LIMITS,
  ReportLifecycleError,
  confirmReportLifecycleCompleted,
  ensureReportLifecycleStarted,
  loadReportLifecycle,
  markReportLifecycleCompleted,
  reportLifecycleKey,
} from "../lib/poju/decision-intake/report-data-lifecycle";
import {
  DecisionReportStoreError,
  commitCompletedReport,
  di2CompletedReportKey,
  loadCompletedReport,
  type CompletedReportDraft,
} from "../lib/poju/decision-intake/decision-report-store";
import { DECISION_PAGE_IDS } from "../lib/llm/pro/delivery/page-feed-matrix";
import type {
  ReportBatch2ApplicabilityEventData,
  ReportBatch2GenerateEventData,
  ReportBatch2OrchestrateEventData,
  ReportBatch2RecoverEventData,
  ReportBatch2RepairEventData,
} from "../lib/llm/pro/delivery/decision-report-v2/batch2/types";
import type { ReportUpstreamOutputFingerprints } from "../lib/llm/pro/delivery/decision-report-v2/orchestration/types";
import { AUTHORITY_RETENTION_SECONDS } from "../lib/poju/decision-authority/server/ledger-store";

installIntakeR6TestGlobals("dev_unit_c_r1");
if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
  process.env.POJU_AUTHORITY_SIGNING_SECRET = "unit-c-r1-lifecycle-test-secret";
}

const asyncTest = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`PASS ${name}`);
};

type KvStore = {
  get: (key: string) => Promise<unknown>;
};

function patchLifecycleReadsNull(enabled: () => boolean): () => void {
  const store = durableKv() as KvStore;
  const origGet = store.get.bind(store);
  store.get = async (key: string) => {
    if (enabled() && String(key).includes(":lifecycle:")) return null;
    return origGet(key);
  };
  return () => {
    store.get = origGet;
  };
}

function minimalCompletedDraft(session_id: string, job_id: string): CompletedReportDraft {
  const freeze_id = "fz_c_r1";
  const context_hash = "ch_c_r1";
  const analysis_id = "an_c_r1";
  const report_job_id = "rj_c_r1";
  const report_schema_version = "rs_c_r1";
  const analysis_schema_version = "as_c_r1";
  const profile_hash = "ph_c_r1";
  const now = "2026-11-28T00:00:00.000Z";
  const pages = DECISION_PAGE_IDS.map((page_id) => ({
    page_id,
    status: "completed" as const,
    applicability: page_id === "03" ? ("not_applicable" as const) : ("applies" as const),
    content_markdown: page_id === "03" ? "" : `page ${page_id} body`,
    structured: page_id === "03" ? null : { ok: true },
    job_id,
    execution_generation: 1,
    freeze_id,
    context_hash,
    report_schema_version,
    analysis_id,
    attempts: 1,
    generated_at: now,
    error: null,
  }));
  return {
    job_id,
    session_id,
    execution_generation: 1,
    report_job_id,
    freeze_id,
    context_id: "ctx_c_r1",
    context_version: 1,
    context_hash,
    profile_id: "pf_c_r1",
    profile_hash,
    freeze_receipt_id: "fr_c_r1",
    profile_receipt_id: "pr_c_r1",
    report_schema_version,
    analysis_schema_version,
    analysis_id,
    result: {
      kind: "decision_intake_report",
      report_job_id,
      analysis_id,
      freeze_id,
      context_hash,
      report_schema_version,
      execution_generation: 1,
      page_ids: [...DECISION_PAGE_IDS],
      full_text: "SECRET FULL TEXT C-R1",
      model: "test",
      tokens_used: 1,
      completed_at: now,
    },
    analysis: {
      analysis_id,
      idempotency_key: "idem_c_r1",
      session_id,
      freeze_id,
      context_id: "ctx_c_r1",
      context_version: 1,
      context_hash,
      profile_id: "pf_c_r1",
      profile_hash,
      analysis_schema_version,
      status: "unavailable",
      attempts: 0,
      generated_at: null,
      updated_at: now,
      analysis_result: null,
      error: null,
      retryable: false,
    },
    pages,
    committed_at: now,
  };
}

async function main() {
  console.log("Unit C-R1 lifecycle fail-closed tests starting");

  await asyncTest("1. ensureReportLifecycleStarted requires durable read-back", async () => {
    const job_id = "job_c_r1_start";
    const session_id = "sess_c_r1_start";
    let block = true;
    const restore = patchLifecycleReadsNull(() => block);
    try {
      await assert.rejects(
        () => ensureReportLifecycleStarted({ job_id, session_id }),
        (e: unknown) => e instanceof ReportLifecycleError && e.code === "LIFECYCLE_START_UNCONFIRMED",
      );
    } finally {
      restore();
    }
    block = false;
    const ok = await ensureReportLifecycleStarted({ job_id, session_id });
    assert.equal(ok.state, "running");
    assert.ok(await loadReportLifecycle(job_id));
  });

  await asyncTest("2. bindBrowserTaskCredential fails closed when lifecycle unconfirmed", async () => {
    const job_id = "job_c_r1_bind";
    const session_id = "sess_c_r1_bind";
    const credential = generateBrowserTaskCredential();
    let block = true;
    const restore = patchLifecycleReadsNull(() => block);
    try {
      const denied = await bindBrowserTaskCredential({ job_id, session_id, credential });
      assert.equal(denied.ok, false);
      if (!denied.ok) assert.equal(denied.code, "TASK_LIFECYCLE_UNCONFIRMED");
    } finally {
      restore();
    }
    // Credential verifier may already exist from the failed attempt; same job/credential recovers.
    block = false;
    const ok = await bindBrowserTaskCredential({ job_id, session_id, credential });
    assert.equal(ok.ok, true);
    assert.ok(await loadBrowserTaskCredentialRecord(job_id));
    assert.ok(await loadReportLifecycle(job_id));
  });

  await asyncTest("3. markReportLifecycleCompleted fails closed; confirm recovers same job_id", async () => {
    const job_id = "job_c_r1_complete";
    const session_id = "sess_c_r1_complete";
    await assert.rejects(
      () => markReportLifecycleCompleted({ job_id }),
      (e: unknown) => e instanceof ReportLifecycleError && e.code === "LIFECYCLE_MISSING",
    );

    await ensureReportLifecycleStarted({ job_id, session_id, now: "2026-11-01T00:00:00.000Z" });
    let block = true;
    const restore = patchLifecycleReadsNull(() => block);
    try {
      await assert.rejects(
        () => markReportLifecycleCompleted({ job_id, now: "2026-11-02T00:00:00.000Z" }),
        (e: unknown) =>
          e instanceof ReportLifecycleError &&
          (e.code === "LIFECYCLE_COMPLETE_UNCONFIRMED" || e.code === "LIFECYCLE_MISSING"),
      );
    } finally {
      restore();
    }

    block = false;
    const healed = await confirmReportLifecycleCompleted({
      job_id,
      session_id,
      now: "2026-11-02T00:00:00.000Z",
    });
    assert.equal(healed.state, "completed_unacked");
    assert.equal(healed.job_id, job_id);
    assert.ok(healed.content_expires_at);
  });

  await asyncTest(
    "4. commitCompletedReport keeps report when lifecycle fails; retry reuses job_id",
    async () => {
      const session_id = "sess_c_r1_commit";
      const job_id = "job_c_r1_commit";
      const draft = minimalCompletedDraft(session_id, job_id);
      let block = true;
      const restore = patchLifecycleReadsNull(() => block);
      try {
        await assert.rejects(
          () => commitCompletedReport(draft),
          (e: unknown) =>
            e instanceof DecisionReportStoreError && e.code === "REPORT_LIFECYCLE_UNCONFIRMED",
        );
      } finally {
        restore();
      }
      const kept = await loadCompletedReport(session_id, job_id);
      assert.ok(kept, "durable report must remain after lifecycle failure");
      assert.equal(kept!.result.full_text, "SECRET FULL TEXT C-R1");
      const midLife = await loadReportLifecycle(job_id);
      // ensure may have written a running row before read-back failed; never claim completed_unacked.
      assert.ok(!midLife || midLife.state !== "completed_unacked");

      block = false;
      const again = await commitCompletedReport(draft);
      assert.equal(again.outcome, "existing");
      assert.equal(again.record.job_id, job_id);
      const life = await loadReportLifecycle(job_id);
      assert.ok(life);
      assert.equal(life!.state, "completed_unacked");
    },
  );

  await asyncTest("5. TTL inventory + Inngest identity-only event field contract", async () => {
    assert.equal(REPORT_JOB_ABSOLUTE_TTL_SECONDS, 60 * 60 * 24 * 14);
    assert.equal(REPORT_COMPLETED_UNACKED_TTL_SECONDS, 60 * 60 * 24 * 7);
    assert.equal(KV_TTL.REPORT_BATCH2_JOB, 60 * 60 * 2);
    assert.equal(KV_TTL.POJU_XHIGH_JOB, 60 * 60 * 2);
    assert.equal(AUTHORITY_RETENTION_SECONDS, KV_TTL.DECISION_AUTHORITY_RETENTION);
    assert.equal(AUTHORITY_RETENTION_SECONDS, REPORT_COMPLETED_UNACKED_TTL_SECONDS);
    assert.match(REPORT_LIFECYCLE_PLATFORM_LIMITS.inngest_step_output_retention, /NOT by application KV TTL/i);

    // Compile-time shapes + runtime key inventory (no private body fields).
    const orchestrateKeys = [...REPORT_BATCH2_INNGEST_EVENT_FIELDS.orchestrate];
    const sampleOrchestrate = {
      report_id: "r",
      generation_id: "g",
      locale: "zh",
    } satisfies ReportBatch2OrchestrateEventData;
    for (const k of Object.keys(sampleOrchestrate)) assert.ok(orchestrateKeys.includes(k as never));

    const generateKeys = [...REPORT_BATCH2_INNGEST_EVENT_FIELDS.generate];
    const sampleGenerate = {
      report_id: "r",
      generation_id: "g",
      page_id: "01",
      locale: "zh",
      input_fingerprint: "fp",
      upstream_output_fingerprints: {} as ReportUpstreamOutputFingerprints,
    } satisfies ReportBatch2GenerateEventData;
    for (const k of Object.keys(sampleGenerate)) assert.ok(generateKeys.includes(k as never));

    void 0 as ReportBatch2RepairEventData;
    void 0 as ReportBatch2ApplicabilityEventData;
    void 0 as ReportBatch2RecoverEventData;

    for (const forbidden of REPORT_BATCH2_INNGEST_EVENT_FIELDS.forbidden_personal_content_fields) {
      assert.equal(orchestrateKeys.includes(forbidden as never), false);
      assert.equal(generateKeys.includes(forbidden as never), false);
    }

    assert.ok(reportLifecycleKey("x").includes("lifecycle"));
    assert.ok(di2CompletedReportKey("s", "j").includes("report"));
  });

  console.log("Unit C-R1 lifecycle fail-closed tests complete");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
