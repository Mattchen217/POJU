/** Backoff delays after each failed attempt (ms): 1s → 3s → 6s → 5s (~15s total). */
export const OPENROUTER_RETRY_DELAYS_MS = [1000, 3000, 6000, 5000] as const;

export const OPENROUTER_MAX_ATTEMPTS = OPENROUTER_RETRY_DELAYS_MS.length + 1;

/** Cap Retry-After so a huge/hostile header cannot stall the job wall. */
export const OPENROUTER_RETRY_AFTER_CAP_MS = 30_000;

/** Floor when Retry-After is present but tiny. */
export const OPENROUTER_RETRY_AFTER_FLOOR_MS = 500;

/**
 * Same-slug / same-params invisible resends when the model returns billed empty content
 * (reasoning only) or an empty HTTP body. Never mark slug dead / never switch candidates.
 */
export const MAX_EMPTY_CONTENT_RESEND = 3;

export const OPENROUTER_EMPTY_RESPONSE = "openrouter_empty_response";
export const OPENROUTER_EMPTY_AFTER_RESEND = "openrouter_empty_after_resend";

/** True for empty-body / empty-content (slug is fine — do not degrade candidates). */
export function isEmptyResponseError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.message === OPENROUTER_EMPTY_RESPONSE ||
    error.message === OPENROUTER_EMPTY_AFTER_RESEND
  );
}

/** HTTP statuses that are always transport-retryable (supplier / edge blips). */
export function isRetryableOpenRouterHttpStatus(status: number): boolean {
  return (
    status === 408 || // request timeout
    status === 413 || // some providers (e.g. StreamLake) use 413 for token rate limit
    status === 425 || // too early
    status === 429 || // rate limit
    status === 502 ||
    status === 503 ||
    status === 504 ||
    status >= 500
  );
}

export function parseOpenRouterErrorStatus(message: string): number | null {
  const match = message.match(/^openrouter_(?:http|stream)_(\d{3}):/);
  if (!match) return null;
  const status = Number(match[1]);
  return Number.isFinite(status) ? status : null;
}


/**
 * Parse Retry-After header: delta-seconds or HTTP-date → ms.
 * Returns null when missing/unparseable.
 */
export function parseRetryAfterMs(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const t = String(raw).trim();
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) {
    const sec = Number(t);
    if (!Number.isFinite(sec) || sec < 0) return null;
    return Math.round(sec * 1000);
  }
  const when = Date.parse(t);
  if (!Number.isFinite(when)) return null;
  const delta = when - Date.now();
  return delta > 0 ? delta : 0;
}

/** Best-effort Retry-After from a fetch Response headers object. */
export function retryAfterMsFromHeaders(headers: Headers | null | undefined): number | null {
  if (!headers || typeof headers.get !== "function") return null;
  return parseRetryAfterMs(headers.get("retry-after"));
}

/**
 * OpenRouter HTTP/stream failure that preserves status + Retry-After for backoff.
 * Message keeps `openrouter_(http|stream)_NNN:` so existing parsers still work.
 */
export class OpenRouterHttpError extends Error {
  readonly status: number;
  readonly kind: "http" | "stream";
  readonly retryAfterMs: number | null;
  readonly body: string;

  constructor(
    kind: "http" | "stream",
    status: number,
    body: string,
    options?: { retryAfterMs?: number | null; cause?: unknown },
  ) {
    const snippet = body.slice(0, 900);
    super(
      `openrouter_${kind}_${status}: ${snippet}`,
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = "OpenRouterHttpError";
    this.status = status;
    this.kind = kind;
    this.body = body;
    this.retryAfterMs =
      options?.retryAfterMs != null && Number.isFinite(options.retryAfterMs)
        ? Math.max(0, options.retryAfterMs)
        : null;
  }
}

export function getRetryAfterMsFromError(error: unknown): number | null {
  if (error instanceof OpenRouterHttpError && error.retryAfterMs != null) {
    return error.retryAfterMs;
  }
  if (error instanceof Error) {
    const tagged = error as Error & { retryAfterMs?: unknown };
    if (typeof tagged.retryAfterMs === "number" && Number.isFinite(tagged.retryAfterMs)) {
      return Math.max(0, tagged.retryAfterMs);
    }
  }
  return null;
}

/**
 * Backoff before the next attempt (attemptIndex 0 = after first failure).
 * Prefer Retry-After when present (clamped); else schedule; 429/503 get a mild bump.
 */
export function computeOpenRouterBackoffMs(attemptIndex: number, error?: unknown): number {
  const scheduled =
    OPENROUTER_RETRY_DELAYS_MS[
      Math.min(Math.max(0, attemptIndex), OPENROUTER_RETRY_DELAYS_MS.length - 1)
    ] ?? 6000;

  const retryAfter = getRetryAfterMsFromError(error);
  if (retryAfter != null) {
    const clamped = Math.min(
      OPENROUTER_RETRY_AFTER_CAP_MS,
      Math.max(OPENROUTER_RETRY_AFTER_FLOOR_MS, retryAfter),
    );
    return Math.max(scheduled, clamped);
  }

  const status =
    error instanceof OpenRouterHttpError
      ? error.status
      : error instanceof Error
        ? parseOpenRouterErrorStatus(error.message)
        : null;
  if (status === 429 || status === 503) {
    return Math.min(OPENROUTER_RETRY_AFTER_CAP_MS, Math.round(scheduled * 1.5));
  }
  return scheduled;
}

function openRouterErrorBody(error: Error): string {
  const sep = error.message.indexOf(": ");
  return (sep >= 0 ? error.message.slice(sep + 2) : error.message).toLowerCase();
}

function errorText(error: Error): string {
  const parts = [error.name, error.message];
  const cause = (error as Error & { cause?: unknown }).cause;
  if (cause instanceof Error) {
    parts.push(cause.name, cause.message);
    const code = (cause as Error & { code?: unknown }).code;
    if (typeof code === "string") parts.push(code);
  }
  const code = (error as Error & { code?: unknown }).code;
  if (typeof code === "string") parts.push(code);
  return parts.join(" ").toLowerCase();
}

/** Client/auth failures — retrying the same request will not help. */
export function isNonRetryableOpenRouterError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "AbortError" || /aborterror/i.test(error.message)) return true;
  if (error.message === "missing_openrouter_api_key") return true;

  const status =
    error instanceof OpenRouterHttpError
      ? error.status
      : parseOpenRouterErrorStatus(error.message);
  if (status === 401 || status === 402 || status === 403) return true;

  const msg = openRouterErrorBody(error);
  return (
    msg.includes("invalid api key") ||
    msg.includes("user not found") ||
    msg.includes("insufficient credits") ||
    msg.includes("context_length_exceeded") ||
    msg.includes("context length") ||
    msg.includes("maximum context length") ||
    msg.includes("is not a valid model") ||
    msg.includes("model not found") ||
    msg.includes("invalid_model") ||
    msg.includes("string_too_long") ||
    msg.includes("payload too large") ||
    msg.includes("moderation") ||
    msg.includes("content policy")
  );
}

/**
 * Hard filter: OpenRouter removed every endpoint because of provider.order /
 * ignore / allow_fallbacks:false — not a temporary supplier blip.
 * Callers should advance to the next model slug (same-slug retry cannot help).
 */
export function isProviderRoutingFiltered404(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (isNonRetryableOpenRouterError(error)) return false;
  const status =
    error instanceof OpenRouterHttpError
      ? error.status
      : parseOpenRouterErrorStatus(error.message);
  if (status !== 404) return false;
  const msg = openRouterErrorBody(error);
  return (
    msg.includes("removed during routing") ||
    msg.includes("filtered by provider") ||
    msg.includes("no allowed providers")
  );
}

/** Streamlake / provider endpoint temporarily unavailable — same slug+provider retry. */
export function isTransientNoEndpoints404(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (isNonRetryableOpenRouterError(error)) return false;
  if (isProviderRoutingFiltered404(error)) return false;
  const status =
    error instanceof OpenRouterHttpError
      ? error.status
      : parseOpenRouterErrorStatus(error.message);
  if (status !== 404) return false;
  const msg = openRouterErrorBody(error);
  return (
    msg.includes("no endpoints") ||
    msg.includes("no endpoint found") ||
    msg.includes("provider unavailable") ||
    msg.includes("temporarily unavailable")
  );
}

/**
 * Provider/edge blips wrapped as HTTP 400 by OpenRouter.
 * Includes StreamLake `UnaccessibleUser`, gRPC Unavailable, overloaded upstream, etc.
 * Excludes clear client malformed-request 400s.
 */
export function isTransientProviderHttp400(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (isNonRetryableOpenRouterError(error)) return false;
  const status =
    error instanceof OpenRouterHttpError
      ? error.status
      : parseOpenRouterErrorStatus(error.message);
  if (status !== 400) return false;
  const msg = openRouterErrorBody(error);

  // OpenRouter wraps many upstream failures as 400 + this phrase.
  if (msg.includes("provider returned error")) return true;

  return (
    msg.includes("unaccessibleuser") ||
    msg.includes("unaccessible user") ||
    msg.includes("inaccessibleuser") ||
    msg.includes("unavailable") ||
    msg.includes("overloaded") ||
    msg.includes("capacity") ||
    msg.includes("try again") ||
    msg.includes("temporarily") ||
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("connection reset") ||
    msg.includes("connection refused") ||
    msg.includes("econnreset") ||
    msg.includes("upstream") ||
    msg.includes("rpc error") ||
    msg.includes("code = unavailable") ||
    msg.includes("internal error") ||
    msg.includes("server error") ||
    msg.includes("bad gateway") ||
    msg.includes("gateway timeout")
  );
}

/** DNS / TCP / fetch jitter outside HTTP status codes. */
export function isTransientNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (isNonRetryableOpenRouterError(error)) return false;
  if (error.name === "TypeError") return true; // undici/fetch network failures often land here
  if (error.name === "ConnectTimeoutError" || error.name === "HeadersTimeoutError") return true;
  if (error.name === "TimeoutError") return true;

  const text = errorText(error);
  return (
    text.includes("fetch failed") ||
    text.includes("network") ||
    text.includes("socket") ||
    text.includes("econnreset") ||
    text.includes("econnrefused") ||
    text.includes("etimedout") ||
    text.includes("eai_again") ||
    text.includes("enotfound") ||
    text.includes("und_err") ||
    text.includes("other side closed") ||
    text.includes("socket hang up") ||
    text.includes("client network socket disconnected")
  );
}

export function isLlmTimeoutError(error: unknown): boolean {
  return error instanceof Error && error.message === "llm_timeout";
}

export class OpenRouterProviderQueueError extends Error {
  constructor(message = "openrouter_provider_queue", options?: ErrorOptions) {
    super(message, options);
    this.name = "OpenRouterProviderQueueError";
  }
}

export function isRetryableOpenRouterError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (isNonRetryableOpenRouterError(error)) return false;
  if (isTransientNoEndpoints404(error)) return true;
  if (isTransientProviderHttp400(error)) return true;
  if (isTransientNetworkError(error)) return true;
  if (isLlmTimeoutError(error)) return true;
  const status =
    error instanceof OpenRouterHttpError
      ? error.status
      : parseOpenRouterErrorStatus(error.message);
  if (status != null) return isRetryableOpenRouterHttpStatus(status);
  return false;
}

/**
 * Fast capacity/queue errors that may escalate to `openrouter_provider_queue`.
 * NEVER includes `llm_timeout` — a long stream abort must stay llm_timeout (not mislabeled queue).
 */
export function isProviderQueueClassError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (isLlmTimeoutError(error)) return false;
  if (isNonRetryableOpenRouterError(error)) return false;
  if (error instanceof OpenRouterProviderQueueError) return true;
  if (error.message === "openrouter_provider_queue") return true;
  if (isTransientNoEndpoints404(error)) return true;
  if (isTransientProviderHttp400(error)) return true;
  if (isTransientNetworkError(error)) return true;
  const status =
    error instanceof OpenRouterHttpError
      ? error.status
      : parseOpenRouterErrorStatus(error.message);
  if (status != null) return isRetryableOpenRouterHttpStatus(status);
  return false;
}

export type OpenRouterDegradeDecision =
  | { action: "retry"; wait_ms: number }
  | { action: "fallback_model"; reason: string }
  | { action: "throw_queue"; reason: string }
  | { action: "throw"; error: unknown };

/**
 * Classifier: same-slug retry (with backoff) then throw_queue / permanent throw.
 * Does not invent infinite retries. attemptIndex is 0-based on the current slug.
 *
 * Max lock (no model switch on queue): provider queue / busy / no-endpoints capacity
 * NEVER returns `fallback_model` / never advances slug — even when hasNextCandidate.
 * OpenRouter `allow_fallbacks:false` only blocks other *providers*, not our slug list,
 * so this classifier must fail closed itself for queue class. Candidate pool may still
 * exist for env override / true model-not-found (handled outside this classifier).
 * `fallback_model` remains in the union for API stability but is unused for queue.
 */
export function decideOpenRouterDegrade(input: {
  error: unknown;
  attemptIndex: number;
  maxAttempts: number;
  /** Kept for call-site compatibility; ignored for queue class (never advances slug). */
  hasNextCandidate: boolean;
}): OpenRouterDegradeDecision {
  const { error, attemptIndex, maxAttempts } = input;

  if (!(error instanceof Error)) {
    return { action: "throw", error };
  }
  if (isEmptyResponseError(error) || isLlmTimeoutError(error) || isNonRetryableOpenRouterError(error)) {
    return { action: "throw", error };
  }

  const canRetrySame =
    attemptIndex < maxAttempts - 1 && isRetryableOpenRouterError(error);
  if (canRetrySame) {
    return {
      action: "retry",
      wait_ms: computeOpenRouterBackoffMs(attemptIndex, error),
    };
  }

  if (isProviderQueueClassError(error)) {
    // Same-slug retries exhausted → throw_queue. Do NOT fallback_model /
    // try next slug for queue/busy, even when another candidate exists.
    return {
      action: "throw_queue",
      reason: isTransientNoEndpoints404(error)
        ? "no_endpoints_exhausted_same_slug"
        : "queue_exhausted_same_slug",
    };
  }

  return { action: "throw", error };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error("AbortError");
      err.name = "AbortError";
      reject(err);
      return;
    }
    const timer = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error("AbortError");
      err.name = "AbortError";
      reject(err);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export type OpenRouterRetryInfo = {
  attempt: number;
  wait_ms: number;
  error: unknown;
};

/**
 * Retry OpenRouter calls on supplier/network blips we cannot control:
 * 408/429/5xx, transient 404 endpoints, provider-wrapped 400, fetch/DNS/TCP jitter, timeouts.
 * Does not retry auth/credits/moderation/invalid-model/context-length/user abort.
 * Respects Retry-After when present (clamped). After backoff retries, throws
 * {@link OpenRouterProviderQueueError} for queue-class exhaustion.
 */
export async function withOpenRouterExponentialBackoff<T>(
  fn: () => Promise<T>,
  options?: {
    onRetry?: (info: OpenRouterRetryInfo) => void | Promise<void>;
    signal?: AbortSignal;
  },
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt < OPENROUTER_MAX_ATTEMPTS; attempt++) {
    if (options?.signal?.aborted) {
      const err = new Error("AbortError");
      err.name = "AbortError";
      throw err;
    }

    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const canRetry =
        attempt < OPENROUTER_RETRY_DELAYS_MS.length && isRetryableOpenRouterError(error);
      if (!canRetry) {
        if (
          attempt >= OPENROUTER_RETRY_DELAYS_MS.length &&
          isProviderQueueClassError(error)
        ) {
          throw new OpenRouterProviderQueueError(undefined, { cause: error });
        }
        throw error;
      }

      const wait_ms = computeOpenRouterBackoffMs(attempt, error);
      await options?.onRetry?.({ attempt: attempt + 1, wait_ms, error });
      await sleep(wait_ms, options?.signal);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
