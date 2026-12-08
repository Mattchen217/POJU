/**
 * DI21-E-FU1 — server-side authorization + rate limits for PFA retry.
 * Does not persist artifacts to cloud Session. Does not charge PASS again.
 */
import type { NextResponse } from "next/server";
import { NextResponse as NextResp } from "next/server";
import { kv } from "@/lib/kv/client";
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

export const PFA_RETRY_MAX_BODY_BYTES = 512_000;
export const PFA_RETRY_SESSION_WINDOW_SEC = 60 * 60;
export const PFA_RETRY_SESSION_MAX = 8;
export const PFA_RETRY_IP_WINDOW_SEC = 60 * 60;
export const PFA_RETRY_IP_MAX = 40;
export const PFA_RETRY_SESSION_LIFETIME_MAX = 25;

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

type MemoryCounter = { count: number; resetAt: number };

const memoryCounters = new Map<string, MemoryCounter>();

/** @internal */
export function __testOnlyResetPersonalFeatureRetryRateLimits(): void {
  memoryCounters.clear();
}

function memoryBump(
  key: string,
  max: number,
  windowSec: number,
  nowMs: number,
): { ok: true; count: number } | { ok: false; retryAfterSec: number } {
  const row = memoryCounters.get(key);
  if (!row || row.resetAt <= nowMs) {
    memoryCounters.set(key, { count: 1, resetAt: nowMs + windowSec * 1000 });
    return { ok: true, count: 1 };
  }
  if (row.count >= max) {
    return {
      ok: false,
      retryAfterSec: Math.max(1, Math.ceil((row.resetAt - nowMs) / 1000)),
    };
  }
  row.count += 1;
  return { ok: true, count: row.count };
}

async function kvBump(
  key: string,
  max: number,
  windowSec: number,
): Promise<{ ok: true; count: number } | { ok: false; retryAfterSec: number } | null> {
  try {
    const count = (await kv.get<number>(key)) ?? 0;
    if (count >= max) {
      return { ok: false, retryAfterSec: windowSec };
    }
    await kv.set(key, count + 1, { ex: windowSec });
    return { ok: true, count: count + 1 };
  } catch {
    return null;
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
}): Promise<{ ok: true } | PersonalFeatureRetryGateFailure> {
  const nowMs = input.nowMs ?? Date.now();
  const sessionKey = `pfa:retry:session:${input.session_id}`;
  const ipKey = `pfa:retry:ip:${input.ip || "unknown"}`;
  const lifeKey = `pfa:retry:life:${input.session_id}`;

  const lifeMem = memoryBump(
    `mem:${lifeKey}`,
    PFA_RETRY_SESSION_LIFETIME_MAX,
    60 * 60 * 24 * 30,
    nowMs,
  );
  if (!lifeMem.ok) {
    return {
      ok: false,
      status: 429,
      reason: "retry_limit_exceeded",
      retryAfterSec: lifeMem.retryAfterSec,
    };
  }

  const sessionKv = await kvBump(
    sessionKey,
    PFA_RETRY_SESSION_MAX,
    PFA_RETRY_SESSION_WINDOW_SEC,
  );
  const sessionRes =
    sessionKv ??
    memoryBump(
      `mem:${sessionKey}`,
      PFA_RETRY_SESSION_MAX,
      PFA_RETRY_SESSION_WINDOW_SEC,
      nowMs,
    );
  if (!sessionRes.ok) {
    return {
      ok: false,
      status: 429,
      reason: "rate_limited",
      retryAfterSec: sessionRes.retryAfterSec,
    };
  }

  const ipKv = await kvBump(ipKey, PFA_RETRY_IP_MAX, PFA_RETRY_IP_WINDOW_SEC);
  const ipRes =
    ipKv ??
    memoryBump(`mem:${ipKey}`, PFA_RETRY_IP_MAX, PFA_RETRY_IP_WINDOW_SEC, nowMs);
  if (!ipRes.ok) {
    return {
      ok: false,
      status: 429,
      reason: "rate_limited",
      retryAfterSec: ipRes.retryAfterSec,
    };
  }

  return { ok: true };
}

function clientIpFromRequest(req: Request): string {
  const xf = req.headers.get("x-forwarded-for");
  if (xf) {
    const first = xf.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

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

  if (input.bodyText.length > PFA_RETRY_MAX_BODY_BYTES) {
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

  const expectedRevision =
    typeof body.expected_revision === "number" &&
    Number.isFinite(body.expected_revision)
      ? Math.trunc(body.expected_revision)
      : typeof (sessionRaw as { session_revision?: unknown }).session_revision ===
          "number"
        ? Math.trunc(
            (sessionRaw as { session_revision: number }).session_revision,
          )
        : null;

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

  const session = stripPersonalFeatureAnalysisFromSession(
    sessionRaw as POJUSessionState,
  );
  if (session.session_id.trim() !== sessionIdRaw) {
    return { ok: false, status: 403, reason: "session_mismatch" };
  }

  if (!assistantMessageBelongsToSession(session, assistantMessageId)) {
    return { ok: false, status: 403, reason: "assistant_message_not_in_session" };
  }

  const serverUnlocked = record.session_snapshot.unlock_status === "unlocked";
  const clientUnlocked = session.unlock_status === "unlocked";
  if (!serverUnlocked && !clientUnlocked) {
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
  const bodyText = await req.text();
  const authorize = deps.authorize ?? authorizePersonalFeatureRetry;
  const gate = await authorize({ req, bodyText });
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
