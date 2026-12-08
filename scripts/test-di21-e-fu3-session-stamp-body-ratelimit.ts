/**
 * DI21-E-FU3 — high-entropy session capability, PASS stamp recovery,
 * streaming body byte limit, atomic INCR+TTL / multi-key quota.
 *
 *   pnpm exec tsx scripts/test-di21-e-fu3-session-stamp-body-ratelimit.ts
 *
 * Kind: function/route-level + MemoryKv. Not live Luna / Upstash multi-region E2E.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryKv } from "../lib/kv/memory-kv";
import {
  PFA_RETRY_IP_MAX,
  PFA_RETRY_MAX_BODY_BYTES,
  PFA_RETRY_SESSION_MAX,
  assertPersonalFeatureRetryRateLimit,
  durableAtomicRateBump,
  handlePersonalFeatureRetryPost,
  readRequestBodyWithByteLimit,
  __testOnlySetPersonalFeatureRetryRateLimitStore,
} from "../lib/poju/decision-intake/personal-feature-analysis-retry-gate";
import {
  SessionAuthorityError,
  ensurePivotUnlockStamp,
  initializeAuthoritativeSession,
  isHighEntropySessionCapabilityId,
  markAuthoritativeSessionUnlocked,
  readAuthoritativeSession,
} from "../lib/poju/session-authority/lifecycle";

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

function rootRead(...parts: string[]): string {
  return readFileSync(join(process.cwd(), ...parts), "utf8");
}

async function main() {
  console.log("DI21-E-FU3 session entropy / stamp / body / atomic rate\n");

  // ——— P1-A ———
  await check("isHighEntropySessionCapabilityId accepts UUID v4", () => {
    assert.equal(
      isHighEntropySessionCapabilityId("550e8400-e29b-41d4-a716-446655440000"),
      true,
    );
    assert.equal(
      isHighEntropySessionCapabilityId("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"),
      true,
    );
  });

  await check("rejects low-entropy ≥8 client strings", () => {
    assert.equal(isHighEntropySessionCapabilityId("shortid1"), false);
    assert.equal(isHighEntropySessionCapabilityId("session_abc_def_01"), false);
    assert.equal(
      isHighEntropySessionCapabilityId("id_m1abc_xyzrandom"),
      false,
    );
    assert.equal(isHighEntropySessionCapabilityId("not-a-uuid-at-all!!"), false);
  });

  await check("initializeAuthoritativeSession rejects weak proposed id", async () => {
    await assert.rejects(
      () =>
        initializeAuthoritativeSession({
          session_id: "weak_sess_01",
          original_question: "q",
        }),
      (e: unknown) =>
        e instanceof SessionAuthorityError &&
        e.code === "invalid_session_request",
    );
  });

  await check("initializeAuthoritativeSession mints UUID when omitted", async () => {
    const record = await initializeAuthoritativeSession({
      original_question: "mint me",
    });
    assert.equal(isHighEntropySessionCapabilityId(record.session_id), true);
    assert.equal(record.session_snapshot.unlock_status, "preview");
  });

  await check("initializeAuthoritativeSession accepts high-entropy UUID", async () => {
    const id = crypto.randomUUID();
    const record = await initializeAuthoritativeSession({
      session_id: id,
      original_question: "uuid ok",
    });
    assert.equal(record.session_id, id);
  });

  // ——— P1-B ———
  await check("ensurePivotUnlockStamp sets unlocked on durable shell", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "stamp",
    });
    assert.equal(created.session_snapshot.unlock_status, "preview");
    const stamp = await ensurePivotUnlockStamp(created.session_id);
    assert.equal(stamp.ok, true);
    if (stamp.ok) {
      assert.equal(stamp.record.session_snapshot.unlock_status, "unlocked");
    }
    const again = await readAuthoritativeSession(created.session_id);
    assert.equal(again?.session_snapshot.unlock_status, "unlocked");
  });

  await check("ensurePivotUnlockStamp idempotent when already unlocked", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "stamp2",
    });
    const first = await ensurePivotUnlockStamp(created.session_id);
    assert.equal(first.ok, true);
    const second = await ensurePivotUnlockStamp(created.session_id);
    assert.equal(second.ok, true);
  });

  await check("ensurePivotUnlockStamp fails closed for missing session", async () => {
    const stamp = await ensurePivotUnlockStamp(crypto.randomUUID());
    assert.equal(stamp.ok, false);
    if (!stamp.ok) assert.equal(stamp.reason, "session_not_found");
  });

  await check("unlock route requires stamp success / recover path (source)", () => {
    const src = rootRead("app", "api", "passes", "unlock", "route.ts");
    assert.match(src, /ensurePivotUnlockStamp/);
    assert.match(src, /recover_unlock_stamp/);
    assert.match(src, /unlock_stamp_failed/);
    assert.match(src, /pass_already_consumed:\s*true/);
    assert.match(src, /stamp_recovery:\s*true/);
    // Must not swallow stamp failure into ok:true after consume
    assert.ok(!/markAuthoritativeSessionUnlocked[\s\S]*catch[\s\S]*ok:\s*true/.test(src));
  });

  await check("markAuthoritativeSessionUnlocked returns unlocked record", async () => {
    const created = await initializeAuthoritativeSession({
      original_question: "mark",
    });
    const marked = await markAuthoritativeSessionUnlocked(created.session_id, {
      unlock_via: "payment",
    });
    assert.ok(marked);
    assert.equal(marked!.session_snapshot.unlock_status, "unlocked");
  });

  // ——— P1-C ———
  await check("Content-Length over limit rejected before body read", async () => {
    const req = new Request("http://localhost:3000/api/x", {
      method: "POST",
      headers: {
        "content-length": String(PFA_RETRY_MAX_BODY_BYTES + 50),
        "content-type": "application/json",
      },
      body: "{}",
    });
    // Fetch may recompute Content-Length from body — call helper with stub.
    const stub = {
      headers: {
        get(name: string) {
          if (name.toLowerCase() === "content-length") {
            return String(PFA_RETRY_MAX_BODY_BYTES + 50);
          }
          return null;
        },
      },
      body: {
        getReader() {
          throw new Error("must_not_read_body");
        },
      },
    } as unknown as Request;
    const r = await readRequestBodyWithByteLimit(stub, PFA_RETRY_MAX_BODY_BYTES);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, "body_too_large");
    void req;
  });

  await check("streaming body stops once byte cap exceeded", async () => {
    const chunk = new Uint8Array(32 * 1024);
    chunk.fill(0x61);
    let sent = 0;
    const target = PFA_RETRY_MAX_BODY_BYTES + 2048;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= target) {
          controller.close();
          return;
        }
        const n = Math.min(chunk.byteLength, target - sent);
        controller.enqueue(chunk.subarray(0, n));
        sent += n;
      },
    });
    const req = new Request("http://localhost:3000/api/x", {
      method: "POST",
      // Node undici requires duplex for stream bodies
      // @ts-expect-error duplex is valid for streaming Request in Node
      duplex: "half",
      headers: { "content-type": "application/octet-stream" },
      body,
    });
    const r = await readRequestBodyWithByteLimit(req, PFA_RETRY_MAX_BODY_BYTES);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.reason, "body_too_large");
  });

  await check("handlePersonalFeatureRetryPost returns 413 on oversize CL", async () => {
    const stubReq = {
      headers: {
        get(name: string) {
          const n = name.toLowerCase();
          if (n === "content-length") return String(PFA_RETRY_MAX_BODY_BYTES + 1);
          if (n === "host") return "localhost:3000";
          if (n === "origin") return "http://localhost:3000";
          return null;
        },
      },
      body: {
        getReader() {
          throw new Error("body_must_not_be_read");
        },
      },
    } as unknown as Request;
    const res = await handlePersonalFeatureRetryPost(stubReq, {
      authorize: async () => {
        throw new Error("authorize_must_not_run");
      },
      generate: async () => {
        throw new Error("generate_must_not_run");
      },
    });
    assert.equal(res.status, 413);
    const json = (await res.json()) as { reason?: string };
    assert.equal(json.reason, "body_too_large");
  });

  // ——— P1-D ———
  await check("incrWithExpire always leaves TTL (repair path)", async () => {
    const store = new MemoryKv();
    // Simulate orphan: incr without expire (legacy path)
    await store.incr("orphan_key");
    const hitBefore = await store.get<number>("orphan_key");
    assert.equal(hitBefore, 1);
    // Force missing TTL by rewriting without ex via set without opts... set null expires
    await store.set("orphan_key", 1);
    const n = await store.incrWithExpire("orphan_key", 60);
    assert.equal(n, 2);
    // expire remaining should be positive — MemoryKv has no TTL get; re-incr preserves
    const n2 = await store.incrWithExpire("orphan_key", 60);
    assert.equal(n2, 3);
    // After window, key should expire if TTL set — advance via expire 1 then wait? use short ttl
    await store.del("orphan_key");
    await store.set("orphan_key", 5); // no TTL
    await store.incrWithExpire("orphan_key", 1);
    await new Promise((r) => setTimeout(r, 1100));
    const gone = await store.get("orphan_key");
    assert.equal(gone, null);
  });

  await check("durableAtomicRateBump uses atomic incrWithExpire", async () => {
    const store = new MemoryKv();
    const r1 = await durableAtomicRateBump({
      store,
      key: "pfa:fu3:bump",
      max: 2,
      windowSec: 30,
    });
    assert.equal(r1.ok, true);
    const r2 = await durableAtomicRateBump({
      store,
      key: "pfa:fu3:bump",
      max: 2,
      windowSec: 30,
    });
    assert.equal(r2.ok, true);
    const r3 = await durableAtomicRateBump({
      store,
      key: "pfa:fu3:bump",
      max: 2,
      windowSec: 30,
    });
    assert.equal(r3.ok, false);
  });

  await check("IP already at max does not consume session/lifetime", async () => {
    const store = new MemoryKv();
    __testOnlySetPersonalFeatureRetryRateLimitStore(store);
    const ip = "203.0.113.99";
    // Exhaust IP with distinct sessions
    for (let i = 0; i < PFA_RETRY_IP_MAX; i += 1) {
      const r = await assertPersonalFeatureRetryRateLimit({
        session_id: crypto.randomUUID(),
        ip,
        store,
      });
      assert.equal(r.ok, true);
    }
    const victim = crypto.randomUUID();
    const blocked = await assertPersonalFeatureRetryRateLimit({
      session_id: victim,
      ip,
      store,
    });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.reason, "rate_limited");
    assert.equal(await store.get(`pfa:retry:life:${victim}`), null);
    assert.equal(await store.get(`pfa:retry:session:${victim}`), null);
    __testOnlySetPersonalFeatureRetryRateLimitStore(null);
  });

  await check("session already at max does not consume further life for that deny", async () => {
    const store = new MemoryKv();
    const sid = crypto.randomUUID();
    for (let i = 0; i < PFA_RETRY_SESSION_MAX; i += 1) {
      const r = await assertPersonalFeatureRetryRateLimit({
        session_id: sid,
        ip: `ip_${i}_${Math.random()}`,
        store,
      });
      assert.equal(r.ok, true);
    }
    const lifeAfterAllow = await store.get<number>(`pfa:retry:life:${sid}`);
    assert.equal(lifeAfterAllow, PFA_RETRY_SESSION_MAX);
    const denied = await assertPersonalFeatureRetryRateLimit({
      session_id: sid,
      ip: "ip_deny_extra",
      store,
    });
    assert.equal(denied.ok, false);
    const lifeAfterDeny = await store.get<number>(`pfa:retry:life:${sid}`);
    assert.equal(lifeAfterDeny, PFA_RETRY_SESSION_MAX);
  });

  await check("missing atomic quota API → fail closed 503", async () => {
    const broken = {
      incr: async () => 1,
      expire: async () => 0,
    };
    const r = await assertPersonalFeatureRetryRateLimit({
      session_id: crypto.randomUUID(),
      ip: "1.1.1.1",
      store: broken,
    });
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.equal(r.status, 503);
      assert.equal(r.reason, "rate_limit_unavailable");
    }
  });

  await check("session route maps invalid_session_request (source)", () => {
    const src = rootRead("app", "api", "poju", "session", "route.ts");
    assert.match(src, /initializeAuthoritativeSession/);
    assert.match(src, /SessionAuthorityError/);
    assert.match(src, /httpStatusForAuthorityError/);
  });

  console.log(`\nDI21-E-FU3 done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
