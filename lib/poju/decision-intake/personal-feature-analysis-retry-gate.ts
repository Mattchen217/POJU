/**
 * DI21-E-FU1/FU2 — server-side authorization + durable atomic rate limits for PFA retry.
 *
 * Security model: `session_id` is a bearer capability (unpredictable UUID). This gate
 * proves the server record exists, is unlocked on the durable shell, and matches
 * revision — it is not a login-account ownership check. Client `unlock_status` is
 * never sufficient alone. `assistantMessageBelongsToSession` is a client-payload
 * consistency check only (privacy shell has empty messages).
 *
 * Does not persist PFA artifacts to cloud Session. Does not charge PASS again.
 */
import type { NextResponse } from "next/server";
import { NextResponse as NextResp } from "next/server";
import { durableKv } from "@/lib/kv/client";
import { MemoryKv } from "@/lib/kv/memory-kv";
import {
  assertRecordAllowsIntake,
  httpStatusForAuthorityError,
  requireAuthoritativeSession,
  SessionAuthorityError,
} from "@/lib/poju/session-authority/lifecycle";
import type { ServerSessionRecord } from "@/lib/poju/session-authority/types";
import type { POJUSessionState } from "@/lib/poju/types";
import { stripPersonalFeatureAnalysisFromSession } from "@/lib/poju/decision-intake/personal-feature-analysis-local-store";
import {
  generateQaPersonalFeatureAnalysis,
  type QaPersonalFeatureArtifact,
  type QaPersonalFeatureLunaCaller,
  type QaPersonalFeatureResult,
} from "@/lib/poju/decision-intake/qa-personal-feature-analysis";
import { artifactToPersonalFeatureSseEvents } from "@/lib/poju/decision-intake/personal-feature-analysis-bridge";

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export const PFA_RETRY_MAX_BODY_BYTES = 512_000;
export const PFA_RETRY_SESSION_WINDOW_SEC = 60 * 60;
export const PFA_RETRY_SESSION_MAX = 8;
export const PFA_RETRY_IP_WINDOW_SEC = 60 * 60;
export const PFA_RETRY_IP_MAX = 40;
export const PFA_RETRY_SESSION_LIFETIME_MAX = 25;
export const PFA_RETRY_LIFETIME_TTL_SEC = 60 * 60 * 24 * 30;

export type PersonalFeatureRetryGateFailure = {
  ok: false;
  status: number;
  reason: string;
  retryAfterSec?: number;
};

export type PersonalFeatureRetryAuthorized = {
  ok: true;
  session_id: string;
  assistant_message_id: string;
  locale: string;
  source_turn_id: string | null;
  attempt_id: string | null;
  attempt_started_at: string | null;
  attempt_seq: number | null;
  session: POJUSessionState;
  record: ServerSessionRecord;
};

/**
 * Shared durable counter store.
 * Prefer incrWithExpire / eval Lua so INCR+TTL cannot leave orphan keys.
 */
export type PersonalFeatureRetryRateLimitStore = {
  incrWithExpire?: (key: string, windowSec: number) => Promise<number>;
  incr?: (key: string) => Promise<number>;
  expire?: (key: string, seconds: number) => Promise<number>;
  get?: <T = unknown>(key: string) => Promise<T | null>;
  eval?: (script: string, keys: string[], args: string[]) => Promise<unknown>;
  runAtomic?: MemoryKv["runAtomic"];
  del?: (...keys: string[]) => Promise<number>;
};

/** Redis Lua: INCR + ensure TTL in one round-trip (repairs missing TTL). */
export const PFA_RETRY_INCR_EXPIRE_LUA = `
local n = redis.call("INCR", KEYS[1])
local ttl = redis.call("TTL", KEYS[1])
if ttl < 0 then
  redis.call("EXPIRE", KEYS[1], tonumber(ARGV[1]))
end
return n
`;

/**
 * Redis Lua: peek all three quota keys; bump all only when every dimension allows.
 * Avoids burning session/lifetime when IP (or another dim) is already exhausted.
 * KEYS = life, session, ip
 * ARGV = lifeMax, sessionMax, ipMax, lifeTtl, sessionTtl, ipTtl
 */
export const PFA_RETRY_CONSUME_QUOTA_LUA = `
local function cnt(k)
  local v = redis.call("GET", k)
  if not v then return 0 end
  return tonumber(v) or 0
end
local life = cnt(KEYS[1])
local sess = cnt(KEYS[2])
local ip = cnt(KEYS[3])
local lifeMax = tonumber(ARGV[1])
local sessMax = tonumber(ARGV[2])
local ipMax = tonumber(ARGV[3])
if life >= lifeMax then return {"deny", "life", life, sess, ip} end
if sess >= sessMax then return {"deny", "session", life, sess, ip} end
if ip >= ipMax then return {"deny", "ip", life, sess, ip} end
local function bump(k, ttl)
  local n = redis.call("INCR", k)
  local t = redis.call("TTL", k)
  if t < 0 then redis.call("EXPIRE", k, tonumber(ttl)) end
  return n
end
local ln = bump(KEYS[1], ARGV[4])
local sn = bump(KEYS[2], ARGV[5])
local inn = bump(KEYS[3], ARGV[6])
return {"ok", "ok", ln, sn, inn}
`;

let testRateLimitStore: PersonalFeatureRetryRateLimitStore | null = null;

/** @internal — inject shared store for multi-instance concurrency tests. */
export function __testOnlySetPersonalFeatureRetryRateLimitStore(
  store: PersonalFeatureRetryRateLimitStore | null,
): void {
  testRateLimitStore = store;
}

/** @internal */
export function __testOnlyResetPersonalFeatureRetryRateLimits(): void {
  testRateLimitStore = null;
}

function resolveRateLimitStore(): PersonalFeatureRetryRateLimitStore {
  if (testRateLimitStore) return testRateLimitStore;
  return durableKv() as PersonalFeatureRetryRateLimitStore;
}

async function incrWithTtlAtomic(
  store: PersonalFeatureRetryRateLimitStore,
  key: string,
  windowSec: number,
): Promise<number> {
  if (typeof store.incrWithExpire === "function") {
    return store.incrWithExpire(key, windowSec);
  }
  if (typeof store.eval === "function") {
    const raw = await store.eval(PFA_RETRY_INCR_EXPIRE_LUA, [key], [
      String(windowSec),
    ]);
    const n = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(n)) {
      throw new Error("incr_expire_lua_invalid_result");
    }
    return Math.trunc(n);
  }
  throw new Error("rate_limit_store_missing_atomic_incr_expire");
}

function peekCount(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    return Number.parseInt(value.trim(), 10);
  }
  return 0;
}

/**
 * Atomic INCR + TTL. Fail closed on store errors (no process-local fallback).
 * Never leaves a permanent counter without TTL when the atomic path succeeds.
 */
export async function durableAtomicRateBump(input: {
  store?: PersonalFeatureRetryRateLimitStore;
  key: string;
  max: number;
  windowSec: number;
}): Promise<
  | { ok: true; count: number }
  | { ok: false; reason: "rate_limited"; retryAfterSec: number }
  | { ok: false; reason: "rate_limit_unavailable" }
> {
  const store = input.store ?? resolveRateLimitStore();
  try {
    const count = await incrWithTtlAtomic(store, input.key, input.windowSec);
    if (count > input.max) {
      return {
        ok: false,
        reason: "rate_limited",
        retryAfterSec: input.windowSec,
      };
    }
    return { ok: true, count };
  } catch {
    return { ok: false, reason: "rate_limit_unavailable" };
  }
}

type QuotaConsumeResult =
  | { ok: true }
  | {
      ok: false;
      reason: "retry_limit_exceeded" | "rate_limited" | "rate_limit_unavailable";
      retryAfterSec?: number;
    };

function denyFromDimension(
  dim: string,
): Extract<QuotaConsumeResult, { ok: false }> {
  if (dim === "life") {
    return {
      ok: false,
      reason: "retry_limit_exceeded",
      retryAfterSec: PFA_RETRY_LIFETIME_TTL_SEC,
    };
  }
  return {
    ok: false,
    reason: "rate_limited",
    retryAfterSec:
      dim === "session" ? PFA_RETRY_SESSION_WINDOW_SEC : PFA_RETRY_IP_WINDOW_SEC,
  };
}

/**
 * Consume life+session+ip only when all three are under max (atomic when possible).
 */
export async function consumePersonalFeatureRetryQuota(input: {
  session_id: string;
  ip: string;
  store?: PersonalFeatureRetryRateLimitStore;
}): Promise<QuotaConsumeResult> {
  const store = input.store ?? resolveRateLimitStore();
  const lifeKey = `pfa:retry:life:${input.session_id}`;
  const sessionKey = `pfa:retry:session:${input.session_id}`;
  const ipKey = `pfa:retry:ip:${input.ip || "unknown"}`;

  try {
    if (store instanceof MemoryKv || typeof store.runAtomic === "function") {
      const runAtomic = (store as MemoryKv).runAtomic.bind(store);
      const result = runAtomic((ops) => {
        const life = peekCount(ops.getJson(lifeKey));
        const sess = peekCount(ops.getJson(sessionKey));
        const ip = peekCount(ops.getJson(ipKey));
        if (life >= PFA_RETRY_SESSION_LIFETIME_MAX) {
          return { ok: false as const, dim: "life" };
        }
        if (sess >= PFA_RETRY_SESSION_MAX) {
          return { ok: false as const, dim: "session" };
        }
        if (ip >= PFA_RETRY_IP_MAX) {
          return { ok: false as const, dim: "ip" };
        }
        ops.incrWithExpire(lifeKey, PFA_RETRY_LIFETIME_TTL_SEC);
        ops.incrWithExpire(sessionKey, PFA_RETRY_SESSION_WINDOW_SEC);
        ops.incrWithExpire(ipKey, PFA_RETRY_IP_WINDOW_SEC);
        return { ok: true as const };
      });
      if (!result.ok) return denyFromDimension(result.dim);
      return { ok: true };
    }

    if (typeof store.eval === "function") {
      const raw = await store.eval(
        PFA_RETRY_CONSUME_QUOTA_LUA,
        [lifeKey, sessionKey, ipKey],
        [
          String(PFA_RETRY_SESSION_LIFETIME_MAX),
          String(PFA_RETRY_SESSION_MAX),
          String(PFA_RETRY_IP_MAX),
          String(PFA_RETRY_LIFETIME_TTL_SEC),
          String(PFA_RETRY_SESSION_WINDOW_SEC),
          String(PFA_RETRY_IP_WINDOW_SEC),
        ],
      );
      const row = Array.isArray(raw) ? raw : null;
      const status = row && typeof row[0] === "string" ? row[0] : null;
      if (status === "ok") return { ok: true };
      if (status === "deny") {
        const dim = typeof row?.[1] === "string" ? row[1] : "ip";
        return denyFromDimension(dim);
      }
      throw new Error("consume_quota_lua_invalid_result");
    }

    throw new Error("rate_limit_store_missing_atomic_quota");
  } catch {
    return { ok: false, reason: "rate_limit_unavailable" };
  }
}

/**
 * Read body with a real byte cap before buffering the whole request.
 * Uses Content-Length fast-path, then streams req.body until the limit.
 */
export async function readRequestBodyWithByteLimit(
  req: Request,
  maxBytes: number,
): Promise<
  | { ok: true; text: string; bytes: number }
  | { ok: false; reason: "body_too_large" | "body_read_failed" }
> {
  const clRaw = req.headers.get("content-length");
  if (clRaw) {
    const cl = Number(clRaw);
    if (Number.isFinite(cl) && cl > maxBytes) {
      return { ok: false, reason: "body_too_large" };
    }
  }
  if (!req.body) {
    return { ok: true, text: "", bytes: 0 };
  }
  try {
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        return { ok: false, reason: "body_too_large" };
      }
      chunks.push(value);
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return {
      ok: true,
      text: new TextDecoder("utf-8").decode(merged),
      bytes: total,
    };
  } catch {
    return { ok: false, reason: "body_read_failed" };
  }
}

/**
 * Origin / Sec-Fetch-Site gate for browser mutating calls.
 * Allows same-origin browsers; rejects cross-site. Non-browser tests may
 * send matching Origin/Host or omit Origin with sec-fetch-site=none.
 */
export function assertPersonalFeatureRetryOrigin(
  req: Request,
): { ok: true } | PersonalFeatureRetryGateFailure {
  const host = req.headers.get("host")?.trim() || "";
  const origin = req.headers.get("origin")?.trim() || "";
  const site = (req.headers.get("sec-fetch-site") || "").toLowerCase();

  if (origin) {
    try {
      const o = new URL(origin);
      if (host && o.host === host) return { ok: true };
      const appUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "";
      if (appUrl) {
        const allowed = new URL(appUrl);
        if (o.host === allowed.host) return { ok: true };
      }
    } catch {
      /* fall through */
    }
    return { ok: false, status: 403, reason: "origin_mismatch" };
  }

  if (site === "same-origin" || site === "none" || site === "") {
    return { ok: true };
  }
  return { ok: false, status: 403, reason: "origin_mismatch" };
}

export async function assertPersonalFeatureRetryRateLimit(input: {
  session_id: string;
  ip: string;
  nowMs?: number;
  store?: PersonalFeatureRetryRateLimitStore;
}): Promise<{ ok: true } | PersonalFeatureRetryGateFailure> {
  void input.nowMs;
  const consumed = await consumePersonalFeatureRetryQuota({
    session_id: input.session_id,
    ip: input.ip,
    store: input.store,
  });
  if (consumed.ok) return { ok: true };
  if (consumed.reason === "rate_limit_unavailable") {
    return { ok: false, status: 503, reason: "rate_limit_unavailable" };
  }
  if (consumed.reason === "retry_limit_exceeded") {
    return {
      ok: false,
      status: 429,
      reason: "retry_limit_exceeded",
      retryAfterSec: consumed.retryAfterSec,
    };
  }
  return {
    ok: false,
    status: 429,
    reason: "rate_limited",
    retryAfterSec: consumed.retryAfterSec,
  };
}

/**
 * Prefer platform-trusted IP headers. Do not trust raw multi-hop XFF unless
 * the request shows Vercel edge markers.
 */
export function clientIpFromRequest(req: Request): string {
  const vercelFwd = req.headers
    .get("x-vercel-forwarded-for")
    ?.split(",")[0]
    ?.trim();
  if (vercelFwd) return vercelFwd;
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  if (
    req.headers.get("x-vercel-id") ||
    req.headers.get("x-vercel-deployment-url")
  ) {
    const xf = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (xf) return xf;
  }
  return "unknown";
}

/**
 * Client-payload consistency only — privacy shell messages are empty.
 * Not a server-side message ownership proof.
 */
function assistantMessageBelongsToSession(
  session: POJUSessionState,
  assistantMessageId: string,
): boolean {
  const messages = Array.isArray(session.messages) ? session.messages : [];
  return messages.some((m) => {
    if (m.role !== "assistant" || m.is_rejected) return false;
    const mid = m.client_id?.trim() || m.timestamp?.trim() || "";
    return mid === assistantMessageId;
  });
}

export type AuthorizePersonalFeatureRetryInput = {
  req: Request;
  bodyText: string;
  requireAuthoritativeSessionFn?: typeof requireAuthoritativeSession;
  assertRecordAllowsIntakeFn?: typeof assertRecordAllowsIntake;
  assertOriginFn?: typeof assertPersonalFeatureRetryOrigin;
  assertRateLimitFn?: typeof assertPersonalFeatureRetryRateLimit;
  nowMs?: number;
};

/**
 * Authorize retry BEFORE any Luna call. Never treats client Session as server authority.
 */
export async function authorizePersonalFeatureRetry(
  input: AuthorizePersonalFeatureRetryInput,
): Promise<PersonalFeatureRetryAuthorized | PersonalFeatureRetryGateFailure> {
  const assertOrigin = input.assertOriginFn ?? assertPersonalFeatureRetryOrigin;
  const originGate = assertOrigin(input.req);
  if (!originGate.ok) return originGate;

  // Belt-and-suspenders after streaming read; use UTF-8 bytes, not string.length.
  if (utf8ByteLength(input.bodyText) > PFA_RETRY_MAX_BODY_BYTES) {
    return { ok: false, status: 413, reason: "body_too_large" };
  }

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(input.bodyText) as Record<string, unknown>;
  } catch {
    return { ok: false, status: 400, reason: "invalid_json" };
  }

  const sessionIdRaw =
    (typeof body.session_id === "string" && body.session_id.trim()) ||
    (body.session &&
    typeof body.session === "object" &&
    !Array.isArray(body.session) &&
    typeof (body.session as { session_id?: unknown }).session_id === "string"
      ? String((body.session as { session_id: string }).session_id).trim()
      : "");
  if (!sessionIdRaw) {
    return { ok: false, status: 400, reason: "session_id_required" };
  }

  const assistantMessageId =
    typeof body.assistant_message_id === "string"
      ? body.assistant_message_id.trim()
      : "";
  if (!assistantMessageId || assistantMessageId.length > 200) {
    return { ok: false, status: 400, reason: "assistant_message_id_required" };
  }

  const sessionRaw = body.session;
  if (!sessionRaw || typeof sessionRaw !== "object" || Array.isArray(sessionRaw)) {
    return { ok: false, status: 400, reason: "session_required" };
  }

  const requireSession =
    input.requireAuthoritativeSessionFn ?? requireAuthoritativeSession;
  const assertIntake = input.assertRecordAllowsIntakeFn ?? assertRecordAllowsIntake;

  let record: ServerSessionRecord;
  try {
    record = await requireSession(sessionIdRaw);
  } catch (e) {
    if (e instanceof SessionAuthorityError) {
      // Chat authority maps unknown sessions to 409; retry treats missing as 404.
      const status =
        e.code === "session_not_found" ? 404 : httpStatusForAuthorityError(e);
      return {
        ok: false,
        status,
        reason: e.code,
      };
    }
    return { ok: false, status: 503, reason: "session_authority_unavailable" };
  }

  if (record.session_id !== sessionIdRaw) {
    return { ok: false, status: 403, reason: "session_mismatch" };
  }

  // FU2: expected_revision is required — never skip revision compare via null.
  const expectedRevisionRaw =
    typeof body.expected_revision === "number" &&
    Number.isFinite(body.expected_revision)
      ? Math.trunc(body.expected_revision)
      : typeof (sessionRaw as { session_revision?: unknown }).session_revision ===
            "number" &&
          Number.isFinite(
            (sessionRaw as { session_revision: number }).session_revision,
          )
        ? Math.trunc(
            (sessionRaw as { session_revision: number }).session_revision,
          )
        : null;
  if (
    expectedRevisionRaw == null ||
    !Number.isInteger(expectedRevisionRaw) ||
    expectedRevisionRaw < 0
  ) {
    return { ok: false, status: 400, reason: "expected_revision_required" };
  }
  const expectedRevision = expectedRevisionRaw;

  try {
    await assertIntake(record, expectedRevision, input.nowMs ?? Date.now());
  } catch (e) {
    if (e instanceof SessionAuthorityError) {
      const status =
        e.code === "session_revision_conflict"
          ? httpStatusForAuthorityError(e)
          : e.code === "session_not_found"
            ? 404
            : 403;
      return {
        ok: false,
        status,
        reason: e.code,
      };
    }
    return { ok: false, status: 403, reason: "session_not_allowed" };
  }

  let session: POJUSessionState;
  if (!record.interview_preview) {
    const legacy=sessionRaw as POJUSessionState;
    if (legacy.dilemma_analysis) return {ok:false,status:403,reason:"analysis_version_mismatch"};
    if (typeof legacy.session_id!=="string" || !Array.isArray(legacy.messages))
      return {ok:false,status:400,reason:"session_required"};
    session=stripPersonalFeatureAnalysisFromSession(legacy);
  } else {
    try {
      const {verifiedDilemmaRetry}=await import("../session-authority/local-interview");
      session=await verifiedDilemmaRetry(input.req,String(body.preview_ticket??""),sessionIdRaw,
        assistantMessageId,String(body.source_turn_id??""));
    } catch {return {ok:false,status:403,reason:"analysis_version_mismatch"};}
  }
  if (session.session_id.trim() !== sessionIdRaw) {
    return { ok: false, status: 403, reason: "session_mismatch" };
  }

  // Consistency check on client payload only — not server message ownership.
  if (!assistantMessageBelongsToSession(session, assistantMessageId)) {
    return { ok: false, status: 403, reason: "assistant_message_not_in_session" };
  }

  // FU2: durable shell unlock only — client unlock_status cannot authorize alone.
  const serverUnlocked = record.session_snapshot.unlock_status === "unlocked";
  if (!serverUnlocked) {
    return { ok: false, status: 403, reason: "retry_requires_unlock" };
  }

  const assertRate = input.assertRateLimitFn ?? assertPersonalFeatureRetryRateLimit;
  const rate = await assertRate({
    session_id: sessionIdRaw,
    ip: clientIpFromRequest(input.req),
    nowMs: input.nowMs,
  });
  if (!rate.ok) return rate;

  const locale =
    typeof body.locale === "string" && body.locale.trim()
      ? body.locale.trim()
      : "en";
  const sourceTurnId =
    typeof body.source_turn_id === "string" ? body.source_turn_id : null;
  const attemptId =
    typeof body.attempt_id === "string" && body.attempt_id.trim()
      ? body.attempt_id.trim()
      : null;
  const attemptStartedAt =
    typeof body.attempt_started_at === "string" && body.attempt_started_at.trim()
      ? body.attempt_started_at.trim()
      : null;
  const attemptSeq =
    typeof body.attempt_seq === "number" && Number.isFinite(body.attempt_seq)
      ? Math.trunc(body.attempt_seq)
      : null;

  return {
    ok: true,
    session_id: sessionIdRaw,
    assistant_message_id: assistantMessageId,
    locale,
    source_turn_id: sourceTurnId,
    attempt_id: attemptId,
    attempt_started_at: attemptStartedAt,
    attempt_seq: attemptSeq,
    session,
    record,
  };
}

export type HandlePersonalFeatureRetryDeps = {
  authorize?: typeof authorizePersonalFeatureRetry;
  generate?: (
    input: Parameters<typeof generateQaPersonalFeatureAnalysis>[0],
  ) => Promise<QaPersonalFeatureResult>;
  testLunaCaller?: QaPersonalFeatureLunaCaller;
};

/**
 * Full retry handler used by the Route and by FU1 route tests (mockable).
 */
export async function handlePersonalFeatureRetryPost(
  req: Request,
  deps: HandlePersonalFeatureRetryDeps = {},
): Promise<NextResponse> {
  const bodyRead = await readRequestBodyWithByteLimit(
    req,
    PFA_RETRY_MAX_BODY_BYTES,
  );
  if (!bodyRead.ok) {
    const status = bodyRead.reason === "body_too_large" ? 413 : 400;
    return NextResp.json(
      { ok: false, reason: bodyRead.reason },
      { status },
    );
  }
  const authorize = deps.authorize ?? authorizePersonalFeatureRetry;
  const gate = await authorize({ req, bodyText: bodyRead.text });
  if (!gate.ok) {
    const headers: Record<string, string> = {};
    if (typeof gate.retryAfterSec === "number") {
      headers["Retry-After"] = String(gate.retryAfterSec);
    }
    return NextResp.json(
      { ok: false, reason: gate.reason },
      { status: gate.status, headers },
    );
  }

  const generate = deps.generate ?? generateQaPersonalFeatureAnalysis;
  try {
    const result = await generate({
      session: gate.session,
      source_turn_id: gate.source_turn_id,
      current_question:gate.session.dilemma_analysis?.question,
      user_statement:gate.session.messages.find(m=>m.role==="user"&&m.client_id===gate.source_turn_id)?.content,
      attempt_id: gate.attempt_id,
      locale: gate.locale,
      testLunaCaller: deps.testLunaCaller,
    });
    const events = artifactToPersonalFeatureSseEvents({
      artifact: result.artifact,
      assistant_message_id: gate.assistant_message_id,
    });
    const terminal = events[events.length - 1]!;
    return NextResp.json({
      ok: true,
      type: terminal.type,
      status: terminal.status,
      analysis_id: terminal.analysis_id,
      attempt_id: terminal.attempt_id,
      attempt_started_at: gate.attempt_started_at,
      attempt_seq: gate.attempt_seq,
      source_turn_id: terminal.source_turn_id,
      assistant_message_id: gate.assistant_message_id,
      artifact: (terminal.artifact ?? result.artifact) as QaPersonalFeatureArtifact,
      reason: terminal.reason ?? null,
      // Explicit: no Session CAS write performed by this route.
      session_cas_written: false,
    });
  } catch (e) {
    return NextResp.json(
      {
        ok: false,
        type: "personal_analysis_failed",
        status: "failed",
        analysis_id: null,
        attempt_id: gate.attempt_id,
        assistant_message_id: gate.assistant_message_id,
        reason: e instanceof Error ? e.message : "retry_failed",
        session_cas_written: false,
      },
      { status: 500 },
    );
  }
}
