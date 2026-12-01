/**
 * Unit B-R2 — final-delivery user APIs accept task credential from Header only.
 *
 *   pnpm test:unit-b-r2-header-only-credential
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
  FINAL_DELIVERY_TASK_CREDENTIAL_HEADER,
  credentialFromFinalDeliveryRequest,
  taskCredentialHeaders,
} from "../lib/poju/final-delivery-task-credential-header";
import { GET as statusGet } from "../app/api/poju/final-delivery/status/route";
import { POST as cancelPost } from "../app/api/poju/final-delivery/cancel/route";
import { createXhighJob } from "../lib/poju/xhigh-job-store";

installIntakeR6TestGlobals("dev_unit_b_r2");
if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
  process.env.POJU_AUTHORITY_SIGNING_SECRET = "unit-b-r2-credential-test-secret";
}

const asyncTest = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`PASS ${name}`);
};

async function seedFinalDeliveryJob(session_id: string) {
  return createXhighJob({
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
}

async function main() {
  console.log("Unit B-R2 header-only credential tests starting");
  await __resetPojuDbForTests();

  await asyncTest("1. Helper ignores query and body; only Header counts", async () => {
    const cred = generateBrowserTaskCredential();
    const headers = new Headers(taskCredentialHeaders(cred));
    assert.equal(
      credentialFromFinalDeliveryRequest({
        headers,
        searchParams: new URLSearchParams(`browser_task_credential=${generateBrowserTaskCredential()}`),
        body: { browser_task_credential: generateBrowserTaskCredential() },
      }),
      cred,
    );
    assert.equal(
      credentialFromFinalDeliveryRequest({
        searchParams: new URLSearchParams(`browser_task_credential=${cred}`),
        body: { browser_task_credential: cred },
      }),
      "",
    );
    assert.equal(FINAL_DELIVERY_TASK_CREDENTIAL_HEADER, "X-POJU-Task-Credential");
  });

  await asyncTest("2. Status: query-only credential refused; Header accepted", async () => {
    const session_id = "sess_b_r2_status";
    const job = await seedFinalDeliveryJob(session_id);
    const cred = generateBrowserTaskCredential();
    await bindBrowserTaskCredential({ job_id: job.job_id, session_id, credential: cred });

    const queryOnly = await statusGet(
      new NextRequest(
        `http://localhost/api/poju/final-delivery/status?job_id=${job.job_id}&browser_task_credential=${encodeURIComponent(cred)}`,
      ),
    );
    assert.equal(queryOnly.status, 401);
    const queryBody = (await queryOnly.json()) as { code?: string; full_text?: string; error?: string };
    assert.equal(queryBody.code, "TASK_CREDENTIAL_REQUIRED");
    assert.equal(queryBody.full_text, undefined);
    assert.ok(!JSON.stringify(queryBody).includes(cred));

    const headerOk = await statusGet(
      new NextRequest(`http://localhost/api/poju/final-delivery/status?job_id=${job.job_id}`, {
        headers: taskCredentialHeaders(cred),
      }),
    );
    assert.ok(headerOk.status === 200 || headerOk.status === 404 || headerOk.status === 409 || headerOk.ok);
    const okBody = (await headerOk.json()) as { code?: string };
    assert.notEqual(okBody.code, "TASK_CREDENTIAL_REQUIRED");
    assert.notEqual(okBody.code, "TASK_CREDENTIAL_MISMATCH");

    const wrongHeader = await statusGet(
      new NextRequest(`http://localhost/api/poju/final-delivery/status?job_id=${job.job_id}`, {
        headers: taskCredentialHeaders(generateBrowserTaskCredential()),
      }),
    );
    assert.equal(wrongHeader.status, 403);

    const queryPlusMissingHeader = await statusGet(
      new NextRequest(
        `http://localhost/api/poju/final-delivery/status?job_id=${job.job_id}&browser_task_credential=${encodeURIComponent(cred)}`,
        { headers: {} },
      ),
    );
    assert.equal(queryPlusMissingHeader.status, 401);
  });

  await asyncTest("3. Cancel: body credential ignored; Header required", async () => {
    const session_id = "sess_b_r2_cancel";
    const job = await seedFinalDeliveryJob(session_id);
    const cred = generateBrowserTaskCredential();
    await bindBrowserTaskCredential({ job_id: job.job_id, session_id, credential: cred });

    const bodyOnly = await cancelPost(
      new Request("http://localhost/api/poju/final-delivery/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          job_id: job.job_id,
          session_id,
          browser_task_credential: cred,
        }),
      }),
    );
    assert.equal(bodyOnly.status, 401);

    const allowed = await cancelPost(
      new Request("http://localhost/api/poju/final-delivery/cancel", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...taskCredentialHeaders(cred),
        },
        body: JSON.stringify({ job_id: job.job_id, session_id }),
      }),
    );
    assert.ok(allowed.status === 200 || allowed.status === 404);
    const body = (await allowed.json()) as { code?: string };
    assert.notEqual(body.code, "TASK_CREDENTIAL_REQUIRED");
  });

  await asyncTest("4. Client URL builders never embed credential", async () => {
    const src = await import("node:fs").then((fs) =>
      fs.readFileSync("lib/poju/poll-final-delivery-job.ts", "utf8"),
    );
    assert.match(src, /taskCredentialHeaders/);
    assert.doesNotMatch(
      src,
      /status\?job_id=.*browser_task_credential/,
    );
    assert.match(src, /X-POJU-Task-Credential|taskCredentialHeaders/);
  });

  console.log("Unit B-R2 header-only credential tests complete");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
