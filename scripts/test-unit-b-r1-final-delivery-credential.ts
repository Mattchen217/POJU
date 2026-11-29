/**
 * Unit B-R1 — legacy final-delivery user APIs require browser task credential.
 *
 *   pnpm test:unit-b-r1-final-delivery-credential
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";

import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { __resetPojuDbForTests } from "../lib/db/poju-db";
import {
  bindBrowserTaskCredential,
  generateBrowserTaskCredential,
} from "../lib/poju/decision-intake/browser-task-credential";
import {
  PENDING_REPORT_JOB_ID,
  loadReportTaskCredential,
  persistCredentialAfterStart,
  resolveCredentialForReportStart,
} from "../lib/poju/decision-intake/browser-task-credential-client";
import { GET as statusGet } from "../app/api/poju/final-delivery/status/route";
import { POST as cancelPost } from "../app/api/poju/final-delivery/cancel/route";
import { createXhighJob } from "../lib/poju/xhigh-job-store";

installIntakeR6TestGlobals("dev_unit_b_r1");
if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
  process.env.POJU_AUTHORITY_SIGNING_SECRET = "unit-b-r1-credential-test-secret";
}

const asyncTest = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`PASS ${name}`);
};

async function seedFinalDeliveryJob(session_id: string) {
  const job = await createXhighJob({
    phase: "final_delivery",
    session_id,
    locale: "zh",
    job_input: {
      kind: "final_delivery",
      session_id,
      locale: "zh",
      agent_v2: {
        current_phase: "delivered",
        original_question: "q",
        context_collected: {},
      } as never,
      breakthrough_core: null,
      covered_agenda: [],
      base_analysis: null,
      delivery_mode: "full",
    },
  });
  return job;
}

async function main() {
  console.log("Unit B-R1 final-delivery credential tests starting");
  await __resetPojuDbForTests();

  await asyncTest("1. Pending credential is IndexedDB-durable before start network", async () => {
    const session_id = "sess_b_r1_pending";
    const cred = await resolveCredentialForReportStart({ session_id });
    const pending = await loadReportTaskCredential(session_id, PENDING_REPORT_JOB_ID);
    assert.equal(pending, cred);
    await persistCredentialAfterStart({
      session_id,
      job_id: "job_b_r1_assoc",
      credential: cred,
    });
    assert.equal(await loadReportTaskCredential(session_id, "job_b_r1_assoc"), cred);
    assert.equal(await loadReportTaskCredential(session_id, PENDING_REPORT_JOB_ID), null);
  });

  await asyncTest("2. Status without credential refuses before content", async () => {
    const session_id = "sess_b_r1_status";
    const job = await seedFinalDeliveryJob(session_id);
    const cred = generateBrowserTaskCredential();
    await bindBrowserTaskCredential({
      job_id: job.job_id,
      session_id,
      credential: cred,
    });

    const missing = await statusGet(
      new NextRequest(`http://localhost/api/poju/final-delivery/status?job_id=${job.job_id}`),
    );
    assert.equal(missing.status, 401);
    const missingBody = (await missing.json()) as { code?: string; full_text?: string };
    assert.equal(missingBody.code, "TASK_CREDENTIAL_REQUIRED");
    assert.equal(missingBody.full_text, undefined);

    // B-R2: query credential is ignored (treated as missing), not accepted.
    const queryOnly = await statusGet(
      new NextRequest(
        `http://localhost/api/poju/final-delivery/status?job_id=${job.job_id}&browser_task_credential=${encodeURIComponent(cred)}`,
      ),
    );
    assert.equal(queryOnly.status, 401);
    const queryBody = (await queryOnly.json()) as { code?: string; full_text?: string };
    assert.equal(queryBody.code, "TASK_CREDENTIAL_REQUIRED");
    assert.equal(queryBody.full_text, undefined);

    const { taskCredentialHeaders } = await import("../lib/poju/final-delivery-task-access");
    const ok = await statusGet(
      new NextRequest(`http://localhost/api/poju/final-delivery/status?job_id=${job.job_id}`, {
        headers: taskCredentialHeaders(cred),
      }),
    );
    assert.ok(ok.status === 200 || ok.status === 404 || ok.status === 409 || ok.ok);
    const okBody = (await ok.json()) as { code?: string; job_id?: string };
    assert.notEqual(okBody.code, "TASK_CREDENTIAL_REQUIRED");
    assert.notEqual(okBody.code, "TASK_CREDENTIAL_MISMATCH");
  });

  await asyncTest("3. Cancel without credential refuses", async () => {
    const session_id = "sess_b_r1_cancel";
    const job = await seedFinalDeliveryJob(session_id);
    const cred = generateBrowserTaskCredential();
    await bindBrowserTaskCredential({ job_id: job.job_id, session_id, credential: cred });

    const denied = await cancelPost(
      new Request("http://localhost/api/poju/final-delivery/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_id: job.job_id, session_id }),
      }),
    );
    assert.equal(denied.status, 401);

    const { taskCredentialHeaders } = await import("../lib/poju/final-delivery-task-access");
    const allowed = await cancelPost(
      new Request("http://localhost/api/poju/final-delivery/cancel", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...taskCredentialHeaders(cred),
        },
        body: JSON.stringify({
          job_id: job.job_id,
          session_id,
        }),
      }),
    );
    assert.ok(allowed.status === 200 || allowed.status === 404);
    const body = (await allowed.json()) as { code?: string };
    assert.notEqual(body.code, "TASK_CREDENTIAL_REQUIRED");
  });

  console.log("Unit B-R1 final-delivery credential tests complete");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
