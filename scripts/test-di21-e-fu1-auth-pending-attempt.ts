/**
 * DI21-E-FU1 — Retry API authorization, pending lifecycle, atomic attempt ordering.
 *
 *   pnpm exec tsx scripts/test-di21-e-fu1-auth-pending-attempt.ts
 *
 * fake-indexeddb / mocked Route handler — not live Luna E2E.
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { __resetPojuDbForTests, ensurePojuDbReady } from "../lib/db/poju-db";
import {
  __testOnlyClearPersonalFeatureLocalStore,
  beginLocalPersonalFeatureRetryAttempt,
  convertOrphanPendingPersonalFeatureToInterrupted,
  indexPersonalFeatureLocalByMessage,
  listPersonalFeatureLocalBySession,
  personalFeatureLocalRecordId,
  upsertFromSsePersonalAnalysisEvent,
  upsertPersonalFeatureLocalRecord,
  type PersonalFeatureLocalRecord,
} from "../lib/poju/decision-intake/personal-feature-analysis-local-store";
import {
  __testOnlyResetPersonalFeatureRetryRateLimits,
  assertPersonalFeatureRetryOrigin,
  handlePersonalFeatureRetryPost,
  PFA_RETRY_SESSION_LIFETIME_MAX,
  authorizePersonalFeatureRetry,
} from "../lib/poju/decision-intake/personal-feature-analysis-retry-gate";
import { SessionAuthorityError } from "../lib/poju/session-authority/lifecycle";
import type { ServerSessionRecord } from "../lib/poju/session-authority/types";
import type { POJUSessionState } from "../lib/poju/types";
import { createPersonalFeatureAnalysisBridge } from "../lib/poju/decision-intake/personal-feature-analysis-bridge";

installIntakeR6TestGlobals("dev_di21_e_fu1");

let passed = 0;
let failed = 0;

async function check(label: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (e) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    console.error(e);
  }
}

function baseSession(overrides?: Partial<POJUSessionState>): POJUSessionState {
  return {
    session_id: "sess_fu1_1",
    session_revision: 3,
    unlock_status: "unlocked",
    messages: [
      {
        role: "user",
        content: "q",
        timestamp: "t0",
        client_id: "u1",
      },
      {
        role: "assistant",
        content: "a",
        timestamp: "t1",
        client_id: "msg_fu1",
      },
    ],
    ...overrides,
  } as POJUSessionState;
}

function fakeRecord(sessionId: string, revision = 3): ServerSessionRecord {
  return {
    v: 1,
    session_id: sessionId,
    session_generation: 1,
    revision,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    expires_at: "2099-01-01T00:00:00.000Z",
    lifecycle_status: "active",
    snapshot_hash: "hash",
    session_snapshot: {
      session_id: sessionId,
      unlock_status: "unlocked",
      messages: [],
    } as POJUSessionState,
    last_committed_turn_id: null,
    dc_ledger_head_hash: null,
    dc_ledger_commit_version: null,
    latest_freeze_receipt_id: null,
    latest_freeze_id: null,
    content_policy: "local_private",
  };
}

function makeReq(body: unknown, headers?: Record<string, string>): Request {
  return new Request("http://localhost:3000/api/poju/personal-feature-analysis", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "localhost:3000",
      origin: "http://localhost:3000",
      ...(headers ?? {}),
    },
    body: JSON.stringify(body),
  });
}

async function main() {
  console.log("DI21-E-FU1 auth / pending / attempt ordering\n");

  await check("origin mismatch rejects before model", () => {
    const gate = assertPersonalFeatureRetryOrigin(
      new Request("http://localhost:3000/api/poju/personal-feature-analysis", {
        method: "POST",
        headers: {
          host: "localhost:3000",
          origin: "https://evil.example",
        },
      }),
    );
    assert.equal(gate.ok, false);
    if (!gate.ok) assert.equal(gate.reason, "origin_mismatch");
  });

  await check("unauthenticated / unknown session → 404/403, model calls = 0", async () => {
    __testOnlyResetPersonalFeatureRetryRateLimits();
    let modelCalls = 0;
    const res = await handlePersonalFeatureRetryPost(
      makeReq({
        session_id: "missing_sess",
        expected_revision: 1,
        session: baseSession({ session_id: "missing_sess" }),
        assistant_message_id: "msg_fu1",
      }),
      {
        authorize: (input) =>
          authorizePersonalFeatureRetry({
            ...input,
            requireAuthoritativeSessionFn: async () => {
              throw new SessionAuthorityError(
                "session_not_found",
                "missing",
                { session_id: "missing_sess", recoverable: false },
              );
            },
          }),
        generate: async () => {
          modelCalls += 1;
          throw new Error("should_not_run");
        },
      },
    );
    assert.equal(res.status, 404);
    assert.equal(modelCalls, 0);
    const json = (await res.json()) as { ok: boolean; reason: string };
    assert.equal(json.ok, false);
    assert.equal(json.reason, "session_not_found");
  });

  await check("foreign / mismatched session_id → reject, model calls = 0", async () => {
    __testOnlyResetPersonalFeatureRetryRateLimits();
    let modelCalls = 0;
    const res = await handlePersonalFeatureRetryPost(
      makeReq({
        session_id: "sess_a",
        expected_revision: 3,
        session: baseSession({ session_id: "sess_b" }),
        assistant_message_id: "msg_fu1",
      }),
      {
        authorize: (input) =>
          authorizePersonalFeatureRetry({
            ...input,
            requireAuthoritativeSessionFn: async () => fakeRecord("sess_a"),
            assertRecordAllowsIntakeFn: async () => "active",
          }),
        generate: async () => {
          modelCalls += 1;
          throw new Error("should_not_run");
        },
      },
    );
    assert.equal(res.status, 403);
    assert.equal(modelCalls, 0);
  });

  await check("illegal assistant_message_id / session combo → reject", async () => {
    __testOnlyResetPersonalFeatureRetryRateLimits();
    let modelCalls = 0;
    const res = await handlePersonalFeatureRetryPost(
      makeReq({
        session_id: "sess_fu1_1",
        expected_revision: 3,
        session: baseSession(),
        assistant_message_id: "not_in_messages",
      }),
      {
        authorize: (input) =>
          authorizePersonalFeatureRetry({
            ...input,
            requireAuthoritativeSessionFn: async () => fakeRecord("sess_fu1_1"),
            assertRecordAllowsIntakeFn: async () => "active",
          }),
        generate: async () => {
          modelCalls += 1;
          throw new Error("should_not_run");
        },
      },
    );
    assert.equal(res.status, 403);
    assert.equal(modelCalls, 0);
    const json = (await res.json()) as { reason: string };
    assert.equal(json.reason, "assistant_message_not_in_session");
  });

  await check("retry limit exceeded → reject, model calls = 0", async () => {
    __testOnlyResetPersonalFeatureRetryRateLimits();
    let modelCalls = 0;
    const deps = {
      authorize: (
        input: Parameters<typeof authorizePersonalFeatureRetry>[0],
      ) =>
        authorizePersonalFeatureRetry({
          ...input,
          requireAuthoritativeSessionFn: async () => fakeRecord("sess_fu1_1"),
          assertRecordAllowsIntakeFn: async () => "active",
          assertRateLimitFn: async () => ({
            ok: false as const,
            status: 429,
            reason: "retry_limit_exceeded",
            retryAfterSec: 60,
          }),
        }),
      generate: async () => {
        modelCalls += 1;
        throw new Error("should_not_run");
      },
    };
    const res = await handlePersonalFeatureRetryPost(
      makeReq({
        session_id: "sess_fu1_1",
        expected_revision: 3,
        session: baseSession(),
        assistant_message_id: "msg_fu1",
      }),
      deps,
    );
    assert.equal(res.status, 429);
    assert.equal(modelCalls, 0);
    void PFA_RETRY_SESSION_LIFETIME_MAX;
  });

  await check("authorized retry returns artifact and session_cas_written=false", async () => {
    __testOnlyResetPersonalFeatureRetryRateLimits();
    let modelCalls = 0;
    const res = await handlePersonalFeatureRetryPost(
      makeReq({
        session_id: "sess_fu1_1",
        expected_revision: 3,
        session: baseSession(),
        assistant_message_id: "msg_fu1",
        attempt_id: "attempt_retry_1",
        attempt_started_at: "2026-01-02T00:00:00.000Z",
        attempt_seq: 2,
      }),
      {
        authorize: (input) =>
          authorizePersonalFeatureRetry({
            ...input,
            requireAuthoritativeSessionFn: async () => fakeRecord("sess_fu1_1"),
            assertRecordAllowsIntakeFn: async () => "active",
            assertRateLimitFn: async () => ({ ok: true as const }),
          }),
        generate: async (genInput) => {
          modelCalls += 1;
          assert.equal(genInput.attempt_id, "attempt_retry_1");
          return {
            artifact: {
              analysis_id: "pfa_1",
              attempt_id: "attempt_retry_1",
              session_id: "sess_fu1_1",
              source_turn_id: null,
              status: "available",
              plain_analysis: "plain",
              basis_text: "basis",
              basis_text_marked: "basis",
              source_fields: [],
              profile_hash: null,
              schema_version: "di21-c-qa-personal-feature-v1",
              locale: "en",
              reason: null,
            },
          } as Awaited<
            ReturnType<
              typeof import("../lib/poju/decision-intake/qa-personal-feature-analysis").generateQaPersonalFeatureAnalysis
            >
          >;
        },
      },
    );
    assert.equal(res.status, 200);
    assert.equal(modelCalls, 1);
    const json = (await res.json()) as {
      ok: boolean;
      session_cas_written: boolean;
      analysis_id: string;
    };
    assert.equal(json.ok, true);
    assert.equal(json.session_cas_written, false);
    assert.equal(json.analysis_id, "pfa_1");
  });

  await check("bridge pending fields expose minted attempt_id before analysis_id", () => {
    const bridge = createPersonalFeatureAnalysisBridge();
    bridge.beginParallel({
      session: baseSession(),
      source_turn_id: "turn_x",
      locale: "en",
      testLunaCaller: async () => ({
        content: JSON.stringify({
          status: "none",
          plain_analysis: "",
          basis_text: "",
          reason: "no_signal",
        }),
      }),
    });
    const fields = bridge.getPendingSseFields();
    assert.ok(fields.attempt_id);
    assert.ok(fields.attempt_started_at);
    assert.equal(fields.attempt_seq, 1);
    assert.equal(fields.analysis_id, null);
  });

  await check("real pending SSE (null analysis_id) persists IndexedDB pending", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    await __testOnlyClearPersonalFeatureLocalStore();
    const rec = await upsertFromSsePersonalAnalysisEvent({
      session_id: "sess_fu1_1",
      type: "personal_analysis_pending",
      source_turn_id: "turn_1",
      analysis_id: null,
      attempt_id: "attempt_pending_1",
      attempt_started_at: "2026-01-01T00:00:00.000Z",
      attempt_seq: 1,
      assistant_message_id: "msg_fu1",
      status: "pending",
      artifact: null,
      reason: null,
    });
    assert.ok(rec);
    assert.equal(rec!.status, "pending");
    assert.equal(rec!.analysis_id, "");
    assert.equal(rec!.attempt_id, "attempt_pending_1");
    const rows = await listPersonalFeatureLocalBySession("sess_fu1_1");
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.status, "pending");
  });

  await check("pending → available conversion on same attempt", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    await upsertFromSsePersonalAnalysisEvent({
      session_id: "sess_fu1_1",
      type: "personal_analysis_pending",
      source_turn_id: "turn_1",
      analysis_id: null,
      attempt_id: "attempt_a",
      attempt_started_at: "2026-01-01T00:00:00.000Z",
      attempt_seq: 1,
      assistant_message_id: "msg_fu1",
      status: "pending",
    });
    await upsertFromSsePersonalAnalysisEvent({
      session_id: "sess_fu1_1",
      type: "personal_analysis_completed",
      source_turn_id: "turn_1",
      analysis_id: "pfa_done",
      attempt_id: "attempt_a",
      attempt_started_at: "2026-01-01T00:00:00.000Z",
      attempt_seq: 1,
      assistant_message_id: "msg_fu1",
      status: "available",
      artifact: {
        analysis_id: "pfa_done",
        attempt_id: "attempt_a",
        session_id: "sess_fu1_1",
        source_turn_id: "turn_1",
        status: "available",
        plain_analysis: "done",
        basis_text: "b",
        basis_text_marked: "b",
        source_fields: [],
        profile_hash: null,
        schema_version: "di21-c-qa-personal-feature-v1",
        locale: "en",
        reason: null,
      },
    });
    const index = indexPersonalFeatureLocalByMessage(
      await listPersonalFeatureLocalBySession("sess_fu1_1"),
    );
    assert.equal(index.msg_fu1?.status, "available");
    assert.equal(index.msg_fu1?.analysis_id, "pfa_done");
    assert.equal(index.msg_fu1?.plain_analysis, "done");
  });

  await check("pending → failed conversion", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    await upsertFromSsePersonalAnalysisEvent({
      session_id: "sess_fu1_1",
      type: "personal_analysis_pending",
      source_turn_id: null,
      analysis_id: null,
      attempt_id: "attempt_f",
      attempt_started_at: "2026-01-01T00:00:00.000Z",
      attempt_seq: 1,
      assistant_message_id: "msg_fu1",
      status: "pending",
    });
    await upsertFromSsePersonalAnalysisEvent({
      session_id: "sess_fu1_1",
      type: "personal_analysis_failed",
      source_turn_id: null,
      analysis_id: null,
      attempt_id: "attempt_f",
      attempt_started_at: "2026-01-01T00:00:00.000Z",
      attempt_seq: 1,
      assistant_message_id: "msg_fu1",
      status: "failed",
      reason: "boom",
    });
    const cur = indexPersonalFeatureLocalByMessage(
      await listPersonalFeatureLocalBySession("sess_fu1_1"),
    ).msg_fu1;
    assert.equal(cur?.status, "failed");
    assert.equal(cur?.reason, "boom");
  });

  await check("orphan pending → interrupted; live ids preserved", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    await upsertFromSsePersonalAnalysisEvent({
      session_id: "sess_fu1_1",
      type: "personal_analysis_pending",
      source_turn_id: null,
      analysis_id: null,
      attempt_id: "attempt_live",
      attempt_started_at: "2026-01-01T00:00:00.000Z",
      attempt_seq: 1,
      assistant_message_id: "msg_live",
      status: "pending",
    });
    await upsertFromSsePersonalAnalysisEvent({
      session_id: "sess_fu1_1",
      type: "personal_analysis_pending",
      source_turn_id: null,
      analysis_id: null,
      attempt_id: "attempt_orphan",
      attempt_started_at: "2026-01-01T00:00:00.000Z",
      attempt_seq: 1,
      assistant_message_id: "msg_orphan",
      status: "pending",
    });
    const n = await convertOrphanPendingPersonalFeatureToInterrupted("sess_fu1_1", {
      liveAssistantMessageIds: new Set(["msg_live"]),
    });
    assert.equal(n, 1);
    const rows = await listPersonalFeatureLocalBySession("sess_fu1_1");
    const byMsg = indexPersonalFeatureLocalByMessage(rows);
    assert.equal(byMsg.msg_live?.status, "pending");
    assert.equal(byMsg.msg_orphan?.status, "interrupted");
  });

  await check("same attempt concurrent pending vs available → available wins", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    const id = personalFeatureLocalRecordId({
      session_id: "sess_fu1_1",
      assistant_message_id: "msg_race",
      attempt_id: "attempt_race",
    });
    const pending: PersonalFeatureLocalRecord = {
      id,
      owner_key: "guest:dev_di21_e_fu1",
      session_id: "sess_fu1_1",
      assistant_message_id: "msg_race",
      analysis_id: "",
      attempt_id: "attempt_race",
      attempt_started_at: "2026-01-01T00:00:00.000Z",
      attempt_seq: 1,
      source_turn_id: null,
      status: "pending",
      plain_analysis: "",
      basis_text: "",
      basis_text_marked: "",
      source_fields: [],
      profile_hash: null,
      schema_version: null,
      locale: "en",
      reason: null,
      updated_at: "2026-01-01T00:00:01.000Z",
    };
    const available: PersonalFeatureLocalRecord = {
      ...pending,
      analysis_id: "pfa_race",
      status: "available",
      plain_analysis: "won",
      updated_at: "2026-01-01T00:00:02.000Z",
    };
    await Promise.all([
      upsertPersonalFeatureLocalRecord(pending),
      upsertPersonalFeatureLocalRecord(available),
      upsertPersonalFeatureLocalRecord({
        ...pending,
        updated_at: "2026-01-01T00:00:03.000Z",
      }),
    ]);
    const cur = indexPersonalFeatureLocalByMessage(
      await listPersonalFeatureLocalBySession("sess_fu1_1"),
    ).msg_race;
    assert.equal(cur?.status, "available");
    assert.equal(cur?.plain_analysis, "won");
  });

  await check("completed then delayed failed same attempt cannot roll back", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    const base = {
      id: personalFeatureLocalRecordId({
        session_id: "sess_fu1_1",
        assistant_message_id: "msg_rb",
        attempt_id: "attempt_rb",
      }),
      owner_key: "guest:dev_di21_e_fu1",
      session_id: "sess_fu1_1",
      assistant_message_id: "msg_rb",
      analysis_id: "pfa_rb",
      attempt_id: "attempt_rb",
      attempt_started_at: "2026-01-01T00:00:00.000Z",
      attempt_seq: 1,
      source_turn_id: null,
      plain_analysis: "ok",
      basis_text: "",
      basis_text_marked: "",
      source_fields: [] as string[],
      profile_hash: null,
      schema_version: null,
      locale: "en",
      reason: null,
    };
    assert.equal(
      await upsertPersonalFeatureLocalRecord({
        ...base,
        status: "available",
        updated_at: "2026-01-01T00:00:01.000Z",
      }),
      "written",
    );
    assert.equal(
      await upsertPersonalFeatureLocalRecord({
        ...base,
        status: "failed",
        reason: "late",
        updated_at: "2026-01-01T00:00:09.000Z",
      }),
      "skipped",
    );
    const cur = indexPersonalFeatureLocalByMessage(
      await listPersonalFeatureLocalBySession("sess_fu1_1"),
    ).msg_rb;
    assert.equal(cur?.status, "available");
  });

  await check("newer attempt B wins even if older A arrives later", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    await upsertFromSsePersonalAnalysisEvent({
      session_id: "sess_fu1_1",
      type: "personal_analysis_completed",
      source_turn_id: null,
      analysis_id: "pfa_b",
      attempt_id: "attempt_b",
      attempt_started_at: "2026-01-01T00:00:10.000Z",
      attempt_seq: 2,
      assistant_message_id: "msg_ord",
      status: "available",
      artifact: {
        analysis_id: "pfa_b",
        attempt_id: "attempt_b",
        session_id: "sess_fu1_1",
        source_turn_id: null,
        status: "available",
        plain_analysis: "B",
        basis_text: "",
        basis_text_marked: "",
        source_fields: [],
        profile_hash: null,
        schema_version: "di21-c-qa-personal-feature-v1",
        locale: "en",
        reason: null,
      },
    });
    // Late A (seq 1) with later updated_at must not become current.
    await upsertFromSsePersonalAnalysisEvent({
      session_id: "sess_fu1_1",
      type: "personal_analysis_completed",
      source_turn_id: null,
      analysis_id: "pfa_a",
      attempt_id: "attempt_a",
      attempt_started_at: "2026-01-01T00:00:01.000Z",
      attempt_seq: 1,
      assistant_message_id: "msg_ord",
      status: "available",
      artifact: {
        analysis_id: "pfa_a",
        attempt_id: "attempt_a",
        session_id: "sess_fu1_1",
        source_turn_id: null,
        status: "available",
        plain_analysis: "A_LATE",
        basis_text: "",
        basis_text_marked: "",
        source_fields: [],
        profile_hash: null,
        schema_version: "di21-c-qa-personal-feature-v1",
        locale: "en",
        reason: null,
      },
    });
    const cur = indexPersonalFeatureLocalByMessage(
      await listPersonalFeatureLocalBySession("sess_fu1_1"),
    ).msg_ord;
    assert.equal(cur?.attempt_id, "attempt_b");
    assert.equal(cur?.plain_analysis, "B");
  });

  await check("retry beginLocal bumps seq and becomes current pending", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    await upsertFromSsePersonalAnalysisEvent({
      session_id: "sess_fu1_1",
      type: "personal_analysis_failed",
      source_turn_id: null,
      analysis_id: "old",
      attempt_id: "attempt_old",
      attempt_started_at: "2026-01-01T00:00:00.000Z",
      attempt_seq: 1,
      assistant_message_id: "msg_retry",
      status: "failed",
      reason: "x",
    });
    const pending = await beginLocalPersonalFeatureRetryAttempt({
      session_id: "sess_fu1_1",
      assistant_message_id: "msg_retry",
      prior: indexPersonalFeatureLocalByMessage(
        await listPersonalFeatureLocalBySession("sess_fu1_1"),
      ).msg_retry!,
    });
    assert.equal(pending.attempt_seq, 2);
    assert.equal(pending.status, "pending");
    const cur = indexPersonalFeatureLocalByMessage(
      await listPersonalFeatureLocalBySession("sess_fu1_1"),
    ).msg_retry;
    assert.equal(cur?.attempt_id, pending.attempt_id);
    assert.equal(cur?.status, "pending");
  });

  await check("POJUChatUI followUps path still wires Corner (static)", () => {
    const src = readFileSync(
      join(process.cwd(), "components/poju/POJUChatUI.tsx"),
      "utf8",
    );
    assert.match(src, /PersonalFeatureAnalysisCorner/);
    assert.match(src, /messageFollowUps/);
    assert.match(src, /beginLocalPersonalFeatureRetryAttempt/);
    assert.match(src, /liveAssistantMessageIds/);
  });

  await check("stream pending emit uses getPendingSseFields (static)", () => {
    const src = readFileSync(
      join(process.cwd(), "lib/poju/poju-chat-stream.ts"),
      "utf8",
    );
    assert.match(src, /getPendingSseFields/);
    assert.doesNotMatch(src, /attempt_id:\s*null,\s*\n\s*assistant_message_id: assistantMessageId,\s*\n\s*status: "pending"/);
  });

  await check("route uses handlePersonalFeatureRetryPost gate (static)", () => {
    const src = readFileSync(
      join(process.cwd(), "app/api/poju/personal-feature-analysis/route.ts"),
      "utf8",
    );
    assert.match(src, /handlePersonalFeatureRetryPost/);
    assert.doesNotMatch(src, /generateQaPersonalFeatureAnalysis\(\{/);
  });

  console.log(`\nDI21-E-FU1 done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
