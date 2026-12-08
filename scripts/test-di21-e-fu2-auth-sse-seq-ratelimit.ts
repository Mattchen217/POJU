/**
 * DI21-E-FU2 — server unlock auth, SSE terminal identity, atomic attempt_seq, durable rate limits.
 *
 *   pnpm exec tsx scripts/test-di21-e-fu2-auth-sse-seq-ratelimit.ts
 *
 * Kind: mocked authorize deps + fake-indexeddb + MemoryKv concurrency / static SSE reader.
 * Not live Luna E2E.
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { __resetPojuDbForTests, ensurePojuDbReady } from "../lib/db/poju-db";
import { MemoryKv } from "../lib/kv/memory-kv";
import {
  beginLocalPersonalFeatureRetryAttempt,
  indexPersonalFeatureLocalByMessage,
  listPersonalFeatureLocalBySession,
  upsertFromSsePersonalAnalysisEvent,
  __testOnlyClearPersonalFeatureLocalStore,
} from "../lib/poju/decision-intake/personal-feature-analysis-local-store";
import {
  __testOnlySetPersonalFeatureRetryRateLimitStore,
  assertPersonalFeatureRetryRateLimit,
  authorizePersonalFeatureRetry,
  durableAtomicRateBump,
  handlePersonalFeatureRetryPost,
  PFA_RETRY_IP_MAX,
  PFA_RETRY_SESSION_LIFETIME_MAX,
  PFA_RETRY_SESSION_MAX,
} from "../lib/poju/decision-intake/personal-feature-analysis-retry-gate";
import { SessionAuthorityError } from "../lib/poju/session-authority/lifecycle";
import type { ServerSessionRecord } from "../lib/poju/session-authority/types";
import type { POJUSessionState } from "../lib/poju/types";
import { readSseAuthoritativeChat } from "../lib/poju/session-authority/chat-client";

installIntakeR6TestGlobals("dev_di21_e_fu2");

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
    session_id: "sess_fu2_1",
    session_revision: 3,
    unlock_status: "unlocked",
    messages: [
      { role: "user", content: "q", timestamp: "t0", client_id: "u1" },
      { role: "assistant", content: "a", timestamp: "t1", client_id: "msg_fu2" },
    ],
    ...overrides,
  } as POJUSessionState;
}

function fakeRecord(
  sessionId: string,
  opts?: { revision?: number; unlock?: "preview" | "unlocked" },
): ServerSessionRecord {
  return {
    v: 1,
    session_id: sessionId,
    session_generation: 1,
    revision: opts?.revision ?? 3,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    expires_at: "2099-01-01T00:00:00.000Z",
    lifecycle_status: "active",
    snapshot_hash: "hash",
    session_snapshot: {
      session_id: sessionId,
      unlock_status: opts?.unlock ?? "unlocked",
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

function makeReq(body: unknown): Request {
  return new Request("http://localhost:3000/api/poju/personal-feature-analysis", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "localhost:3000",
      origin: "http://localhost:3000",
      "x-real-ip": "203.0.113.10",
    },
    body: JSON.stringify(body),
  });
}

function sseStream(events: Record<string, unknown>[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const chunks = events.map((e) => encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (i < chunks.length) {
        controller.enqueue(chunks[i++]!);
      } else {
        controller.close();
      }
    },
  });
}

async function main() {
  console.log("DI21-E-FU2 auth / SSE identity / attempt_seq / rate-limit\n");

  // ——— P1-A ———
  await check("server preview + client unlocked → reject, model=0", async () => {
    let modelCalls = 0;
    const res = await handlePersonalFeatureRetryPost(
      makeReq({
        session_id: "sess_fu2_1",
        expected_revision: 3,
        session: baseSession({ unlock_status: "unlocked" }),
        assistant_message_id: "msg_fu2",
      }),
      {
        authorize: (input) =>
          authorizePersonalFeatureRetry({
            ...input,
            requireAuthoritativeSessionFn: async () =>
              fakeRecord("sess_fu2_1", { unlock: "preview" }),
            assertRecordAllowsIntakeFn: async () => "active",
            assertRateLimitFn: async () => ({ ok: true as const }),
          }),
        generate: async () => {
          modelCalls += 1;
          throw new Error("no");
        },
      },
    );
    assert.equal(res.status, 403);
    assert.equal(modelCalls, 0);
    const json = (await res.json()) as { reason: string };
    assert.equal(json.reason, "retry_requires_unlock");
  });

  await check("server unlocked + client unlocked → allow", async () => {
    let modelCalls = 0;
    const res = await handlePersonalFeatureRetryPost(
      makeReq({
        session_id: "sess_fu2_1",
        expected_revision: 3,
        session: baseSession({ unlock_status: "unlocked" }),
        assistant_message_id: "msg_fu2",
        attempt_id: "att_ok",
      }),
      {
        authorize: (input) =>
          authorizePersonalFeatureRetry({
            ...input,
            requireAuthoritativeSessionFn: async () =>
              fakeRecord("sess_fu2_1", { unlock: "unlocked" }),
            assertRecordAllowsIntakeFn: async () => "active",
            assertRateLimitFn: async () => ({ ok: true as const }),
          }),
        generate: async () => {
          modelCalls += 1;
          return {
            artifact: {
              analysis_id: "pfa_ok",
              attempt_id: "att_ok",
              session_id: "sess_fu2_1",
              source_turn_id: null,
              status: "available",
              plain_analysis: "p",
              basis_text: "b",
              basis_text_marked: "b",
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
  });

  await check("server unlocked + client preview → still allow (server authority)", async () => {
    let modelCalls = 0;
    const res = await handlePersonalFeatureRetryPost(
      makeReq({
        session_id: "sess_fu2_1",
        expected_revision: 3,
        session: baseSession({ unlock_status: "preview" }),
        assistant_message_id: "msg_fu2",
        attempt_id: "att_srv",
      }),
      {
        authorize: (input) =>
          authorizePersonalFeatureRetry({
            ...input,
            requireAuthoritativeSessionFn: async () =>
              fakeRecord("sess_fu2_1", { unlock: "unlocked" }),
            assertRecordAllowsIntakeFn: async () => "active",
            assertRateLimitFn: async () => ({ ok: true as const }),
          }),
        generate: async () => {
          modelCalls += 1;
          return {
            artifact: {
              analysis_id: "pfa_srv",
              attempt_id: "att_srv",
              session_id: "sess_fu2_1",
              source_turn_id: null,
              status: "none",
              plain_analysis: "",
              basis_text: "",
              basis_text_marked: "",
              source_fields: [],
              profile_hash: null,
              schema_version: "di21-c-qa-personal-feature-v1",
              locale: "en",
              reason: "none",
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
  });

  await check("missing expected_revision → reject, model=0", async () => {
    let modelCalls = 0;
    const body = {
      session_id: "sess_fu2_1",
      session: { ...baseSession(), session_revision: undefined },
      assistant_message_id: "msg_fu2",
    };
    const res = await handlePersonalFeatureRetryPost(makeReq(body), {
      authorize: (input) =>
        authorizePersonalFeatureRetry({
          ...input,
          requireAuthoritativeSessionFn: async () => fakeRecord("sess_fu2_1"),
          assertRecordAllowsIntakeFn: async () => "active",
        }),
      generate: async () => {
        modelCalls += 1;
        throw new Error("no");
      },
    });
    assert.equal(res.status, 400);
    assert.equal(modelCalls, 0);
    const json = (await res.json()) as { reason: string };
    assert.equal(json.reason, "expected_revision_required");
  });

  await check("stale expected_revision → reject, model=0", async () => {
    let modelCalls = 0;
    const res = await handlePersonalFeatureRetryPost(
      makeReq({
        session_id: "sess_fu2_1",
        expected_revision: 1,
        session: baseSession({ session_revision: 1 }),
        assistant_message_id: "msg_fu2",
      }),
      {
        authorize: (input) =>
          authorizePersonalFeatureRetry({
            ...input,
            requireAuthoritativeSessionFn: async () =>
              fakeRecord("sess_fu2_1", { revision: 9, unlock: "unlocked" }),
            assertRecordAllowsIntakeFn: async (_r, expected) => {
              if (expected !== 9) {
                throw new SessionAuthorityError(
                  "session_revision_conflict",
                  "stale",
                  {
                    session_id: "sess_fu2_1",
                    current_revision: 9,
                    expected_revision: expected ?? undefined,
                    recoverable: true,
                  },
                );
              }
              return "active";
            },
          }),
        generate: async () => {
          modelCalls += 1;
          throw new Error("no");
        },
      },
    );
    assert.equal(modelCalls, 0);
    assert.ok(res.status === 409 || res.status === 403);
    const json = (await res.json()) as { reason: string };
    assert.equal(json.reason, "session_revision_conflict");
  });

  function completePayload() {
    return {
      type: "complete",
      response: "hi",
      authoritative_session: baseSession(),
      session_authority: {
        authority: "server",
        session_id: "sess_fu2_1",
        session_generation: 1,
        revision: 3,
        created_at: "t",
        updated_at: "t",
        expires_at: "2099",
        lifecycle_status: "active",
        snapshot_hash: "h",
        session: baseSession(),
        dc_ledger_head_hash: null,
        dc_ledger_commit_version: null,
        latest_freeze_receipt_id: null,
        latest_freeze_id: null,
      },
      session_revision: 3,
    };
  }

  // ——— P1-B ———
  await check("complete→pending→clean close → interrupted with same identity", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    await __testOnlyClearPersonalFeatureLocalStore();
    const events: Array<Record<string, unknown>> = [];
    const response = new Response(
      sseStream([
        completePayload(),
        {
          type: "personal_analysis_pending",
          source_turn_id: "turn_p",
          analysis_id: null,
          attempt_id: "attempt_sse_1",
          attempt_started_at: "2026-01-01T00:00:00.000Z",
          attempt_seq: 1,
          assistant_message_id: "msg_fu2",
          status: "pending",
        },
      ]),
      { headers: { "Content-Type": "text/event-stream" } },
    );
    await readSseAuthoritativeChat(response, {
      session: baseSession(),
      user_message: "q",
      client_turn_id: "turn_p",
      expected_revision: 3,
      locale: "en",
      onPersonalAnalysisEvent: (ev) => {
        events.push(ev as unknown as Record<string, unknown>);
        void upsertFromSsePersonalAnalysisEvent({
          session_id: "sess_fu2_1",
          type: ev.type,
          source_turn_id: ev.source_turn_id,
          analysis_id: ev.analysis_id,
          attempt_id: ev.attempt_id,
          attempt_started_at: ev.attempt_started_at ?? null,
          attempt_seq: ev.attempt_seq ?? null,
          assistant_message_id: ev.assistant_message_id,
          status: ev.status,
          reason: ev.reason ?? null,
        });
      },
    });
    await new Promise((r) => setTimeout(r, 80));
    const terminal = events.find((e) => e.type === "personal_analysis_interrupted");
    assert.ok(terminal);
    assert.equal(terminal!.attempt_id, "attempt_sse_1");
    assert.equal(terminal!.assistant_message_id, "msg_fu2");
    assert.equal(terminal!.attempt_seq, 1);
    const cur = indexPersonalFeatureLocalByMessage(
      await listPersonalFeatureLocalBySession("sess_fu2_1"),
    ).msg_fu2;
    assert.equal(cur?.status, "interrupted");
    assert.equal(cur?.attempt_id, "attempt_sse_1");
  });

  await check("complete→pending→error → failed with same identity", async () => {
    const events: Array<Record<string, unknown>> = [];
    const response = new Response(
      sseStream([
        completePayload(),
        {
          type: "personal_analysis_pending",
          source_turn_id: "turn_e",
          analysis_id: null,
          attempt_id: "attempt_err",
          attempt_started_at: "2026-01-01T00:00:00.000Z",
          attempt_seq: 1,
          assistant_message_id: "msg_err",
          status: "pending",
        },
        { type: "error", message: "boom_after_primary" },
      ]),
      { headers: { "Content-Type": "text/event-stream" } },
    );
    await readSseAuthoritativeChat(response, {
      session: baseSession(),
      user_message: "q",
      client_turn_id: "turn_e",
      expected_revision: 3,
      locale: "en",
      onPersonalAnalysisEvent: (ev) => {
        events.push(ev as unknown as Record<string, unknown>);
      },
    });
    const failed = events.find((e) => e.type === "personal_analysis_failed");
    assert.ok(failed);
    assert.equal(failed!.attempt_id, "attempt_err");
    assert.equal(failed!.assistant_message_id, "msg_err");
  });

  // ——— P1-C ———
  await check("concurrent beginLocal allocate distinct monotonic seq", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    await __testOnlyClearPersonalFeatureLocalStore();
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        beginLocalPersonalFeatureRetryAttempt({
          session_id: "sess_fu2_1",
          assistant_message_id: "msg_race",
        }),
      ),
    );
    const seqs = results.map((r) => r.attempt_seq).sort((a, b) => a - b);
    assert.deepEqual(seqs, [1, 2, 3, 4, 5, 6, 7, 8]);
    const ids = new Set(results.map((r) => r.attempt_id));
    assert.equal(ids.size, 8);
    const cur = indexPersonalFeatureLocalByMessage(
      await listPersonalFeatureLocalBySession("sess_fu2_1"),
    ).msg_race;
    assert.equal(cur?.attempt_seq, 8);
  });

  await check("different messages isolate attempt_seq", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    const a = await beginLocalPersonalFeatureRetryAttempt({
      session_id: "sess_fu2_1",
      assistant_message_id: "msg_a",
    });
    const b = await beginLocalPersonalFeatureRetryAttempt({
      session_id: "sess_fu2_1",
      assistant_message_id: "msg_b",
    });
    assert.equal(a.attempt_seq, 1);
    assert.equal(b.attempt_seq, 1);
  });

  // ——— P1-D ———
  await check("atomic incr session cap: concurrent cannot exceed hourly max", async () => {
    const store = new MemoryKv();
    __testOnlySetPersonalFeatureRetryRateLimitStore(store);
    const sid = `sess_cap_${Date.now()}`;
    const outcomes = await Promise.all(
      Array.from({ length: PFA_RETRY_SESSION_MAX + 12 }, () =>
        assertPersonalFeatureRetryRateLimit({
          session_id: sid,
          ip: `ip_unique_${Math.random()}`,
          store,
        }),
      ),
    );
    const allowed = outcomes.filter((o) => o.ok).length;
    const denied = outcomes.filter((o) => !o.ok).length;
    assert.equal(allowed, PFA_RETRY_SESSION_MAX);
    assert.ok(denied >= 12);
    __testOnlySetPersonalFeatureRetryRateLimitStore(null);
  });

  await check("atomic incr IP cap: concurrent cannot exceed IP max", async () => {
    const store = new MemoryKv();
    const ip = "198.51.100.7";
    const outcomes = await Promise.all(
      Array.from({ length: PFA_RETRY_IP_MAX + 5 }, (_, i) =>
        assertPersonalFeatureRetryRateLimit({
          session_id: `sess_ip_${i}`,
          ip,
          store,
        }),
      ),
    );
    const allowed = outcomes.filter((o) => o.ok).length;
    assert.equal(allowed, PFA_RETRY_IP_MAX);
  });

  await check("lifetime cap then reject; shared store survives 'reload'", async () => {
    const shared = new MemoryKv();
    const sid = "sess_life_1";
    const lifeKey = `pfa:retry:life:${sid}`;
    // Pre-fill lifetime near cap via shared durable store (session window is lower).
    for (let i = 0; i < PFA_RETRY_SESSION_LIFETIME_MAX - 1; i += 1) {
      const r = await durableAtomicRateBump({
        store: shared,
        key: lifeKey,
        max: PFA_RETRY_SESSION_LIFETIME_MAX,
        windowSec: 60 * 60 * 24 * 30,
      });
      assert.equal(r.ok, true);
    }
    const last = await assertPersonalFeatureRetryRateLimit({
      session_id: sid,
      ip: "life_ip_last",
      store: shared,
    });
    assert.equal(last.ok, true);
    // Simulate cold start / other instance: same durable store, lifetime exhausted.
    const blocked = await assertPersonalFeatureRetryRateLimit({
      session_id: sid,
      ip: "life_ip_new",
      store: shared,
    });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.reason, "retry_limit_exceeded");
  });

  await check("two logical instances share same MemoryKv ceiling", async () => {
    const shared = new MemoryKv();
    const sid = "sess_shared_inst";
    const half = Math.ceil(PFA_RETRY_SESSION_MAX / 2);
    await Promise.all(
      Array.from({ length: half }, () =>
        assertPersonalFeatureRetryRateLimit({
          session_id: sid,
          ip: `a_${Math.random()}`,
          store: shared,
        }),
      ),
    );
    await Promise.all(
      Array.from({ length: half }, () =>
        assertPersonalFeatureRetryRateLimit({
          session_id: sid,
          ip: `b_${Math.random()}`,
          store: shared,
        }),
      ),
    );
    const over = await assertPersonalFeatureRetryRateLimit({
      session_id: sid,
      ip: "c_over",
      store: shared,
    });
    // May already be at/over cap depending on half*2 vs MAX
    const bump = await durableAtomicRateBump({
      store: shared,
      key: `pfa:retry:session:${sid}`,
      max: PFA_RETRY_SESSION_MAX,
      windowSec: 3600,
    });
    assert.equal(bump.ok, false);
    void over;
  });

  await check("KV outage / missing incr → fail closed (503)", async () => {
    const broken = {
      incr: async () => {
        throw new Error("kv_down");
      },
      expire: async () => 0,
    };
    const r = await assertPersonalFeatureRetryRateLimit({
      session_id: "sess_broken",
      ip: "1.2.3.4",
      store: broken,
    });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.status, 503);
      assert.equal(r.reason, "rate_limit_unavailable");
    }
  });

  await check("threshold last allow then reject", async () => {
    const store = new MemoryKv();
    const key = "pfa:test:thresh";
    for (let i = 1; i <= 3; i += 1) {
      const r = await durableAtomicRateBump({
        store,
        key,
        max: 3,
        windowSec: 60,
      });
      assert.equal(r.ok, true);
      if (r.ok) assert.equal(r.count, i);
    }
    const over = await durableAtomicRateBump({
      store,
      key,
      max: 3,
      windowSec: 60,
    });
    assert.equal(over.ok, false);
  });

  console.log(`\nDI21-E-FU2 done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
