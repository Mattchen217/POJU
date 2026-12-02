/**
 * Request-scoped Q&A turn timing (non-sensitive).
 * Never records user text, birth data, chart bodies, or secrets.
 *
 * Frame lives in AsyncLocalStorage. The ALS *instance* may sit on globalThis
 * so Next.js duplicate module graphs share one store — never a shared Frame.
 * Production: no shared-global Frame fallback (timing no-ops if ALS missing).
 *
 * No static `node:*` imports — reachable from graphs that webpack may treat
 * as client-adjacent; ALS is loaded via getBuiltinModule / hidden require.
 */

export type TurnTimingMark = {
  name: string;
  at_ms: number;
  elapsed_ms: number;
};

export type TurnTimingSummary = {
  /** Server-generated short correlation id — never raw session / client_turn_id. */
  correlation_id: string;
  /** @deprecated use correlation_id — kept for callers that still read turn_id. */
  turn_id: string;
  total_ms: number;
  marks: TurnTimingMark[];
  spans: Record<string, number>;
};

type Frame = {
  correlation_id: string;
  t0: number;
  marks: TurnTimingMark[];
  open: Map<string, number>;
  spans: Record<string, number>;
};

/** ALS store holds a mutable slot so finish can clear without touching other requests. */
type TimingSlot = {
  frame: Frame | null;
};

type TimingStore = {
  kind: "als" | "disabled";
  run: <T>(slot: TimingSlot, fn: () => T) => T;
  getStore: () => TimingSlot | undefined;
};

const GLOBAL_KEY = "__poju_turn_timing_als_store_v1__" as const;

type AlsCtor = new <T>() => {
  run: <R>(store: T, callback: (...args: unknown[]) => R, ...args: unknown[]) => R;
  getStore: () => T | undefined;
};

function isProductionQaRuntime(): boolean {
  if (typeof window !== "undefined") return false;
  return (
    process.env.VERCEL === "1" ||
    process.env.VERCEL_ENV === "production" ||
    process.env.VERCEL_ENV === "preview" ||
    process.env.NODE_ENV === "production"
  );
}

function loadAsyncLocalStorageCtor(): AlsCtor | null {
  if (typeof window !== "undefined") return null;

  const proc = process as NodeJS.Process & {
    getBuiltinModule?: (id: string) => unknown;
  };
  if (typeof proc.getBuiltinModule === "function") {
    try {
      const asyncHooks = proc.getBuiltinModule("async_hooks") as {
        AsyncLocalStorage?: AlsCtor;
      };
      if (asyncHooks?.AsyncLocalStorage) return asyncHooks.AsyncLocalStorage;
    } catch {
      /* try require */
    }
  }

  try {
    const nodeRequire = (0, eval)("require") as NodeRequire;
    const { AsyncLocalStorage } = nodeRequire("async_hooks") as {
      AsyncLocalStorage: AlsCtor;
    };
    return AsyncLocalStorage;
  } catch {
    return null;
  }
}

function createDisabledStore(reason: string): TimingStore {
  if (isProductionQaRuntime()) {
    console.warn(
      JSON.stringify({
        event: "poju_turn_timing_disabled",
        reason,
        note: "AsyncLocalStorage unavailable; timing disabled (no shared-frame fallback)",
      }),
    );
  }
  return {
    kind: "disabled",
    run: (_slot, fn) => fn(),
    getStore: () => undefined,
  };
}

function createTimingStore(): TimingStore {
  if (typeof window !== "undefined") {
    return createDisabledStore("browser");
  }

  const AlsClass = loadAsyncLocalStorageCtor();
  if (!AlsClass) {
    return createDisabledStore("als_unavailable");
  }

  const als = new AlsClass<TimingSlot>();
  return {
    kind: "als",
    run: (slot, fn) => als.run(slot, fn),
    getStore: () => als.getStore(),
  };
}

function getSharedStore(): TimingStore {
  const g = globalThis as typeof globalThis & {
    [GLOBAL_KEY]?: TimingStore;
  };
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = createTimingStore();
  }
  return g[GLOBAL_KEY];
}

export function getTurnTimingBackendKind(): TimingStore["kind"] {
  return getSharedStore().kind;
}

function now(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function newCorrelationId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") {
    return `tt-${c.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  }
  return `tt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function getSlot(): TimingSlot | null {
  return getSharedStore().getStore() ?? null;
}

function getFrame(): Frame | null {
  return getSlot()?.frame ?? null;
}

/**
 * Establish request-scoped timing context. Must wrap the authoritative turn.
 * Safe to nest: inner run gets its own slot (outer frame untouched).
 */
export function runWithTurnTiming<T>(fn: () => T): T {
  const store = getSharedStore();
  return store.run({ frame: null }, fn);
}

/**
 * Start / reset the Frame inside the current ALS slot.
 * `legacyTurnId` is ignored for logs (kept for call-site compatibility).
 * Outside `runWithTurnTiming`, this is a no-op (never installs a shared Frame).
 */
export function beginTurnTiming(_legacyTurnId?: string): void {
  const slot = getSlot();
  if (!slot) return;
  slot.frame = {
    correlation_id: newCorrelationId(),
    t0: now(),
    marks: [],
    open: new Map(),
    spans: {},
  };
}

export function markTurnTiming(name: string): void {
  const frame = getFrame();
  if (!frame) return;
  const at = now();
  frame.marks.push({
    name: name.slice(0, 80),
    at_ms: Math.round(at - frame.t0),
    elapsed_ms: Math.round(at - frame.t0),
  });
}

export function beginTurnSpan(name: string): void {
  const frame = getFrame();
  if (!frame) return;
  frame.open.set(name.slice(0, 80), now());
}

export function endTurnSpan(name: string): void {
  const frame = getFrame();
  if (!frame) return;
  const key = name.slice(0, 80);
  const start = frame.open.get(key);
  if (start == null) return;
  frame.open.delete(key);
  const ms = Math.max(0, Math.round(now() - start));
  frame.spans[key] = (frame.spans[key] ?? 0) + ms;
}

/** Record an already-measured duration (e.g. provider TTFE). Overwrites. */
export function noteTurnSpan(name: string, ms: number): void {
  const frame = getFrame();
  if (!frame) return;
  if (!Number.isFinite(ms) || ms < 0) return;
  frame.spans[name.slice(0, 80)] = Math.max(0, Math.round(ms));
}

/**
 * Record duration only if absent — keeps first-attempt TTFE/TTFT when a phase
 * retries (e.g. understanding JSON regenerate). Later attempts do not overwrite.
 */
export function noteTurnSpanFirst(name: string, ms: number): void {
  const frame = getFrame();
  if (!frame) return;
  if (!Number.isFinite(ms) || ms < 0) return;
  const key = name.slice(0, 80);
  if (frame.spans[key] != null) return;
  frame.spans[key] = Math.max(0, Math.round(ms));
}

/** Increment a counter span (e.g. per-phase Luna attempt count). */
export function bumpTurnSpanCount(name: string, by = 1): void {
  const frame = getFrame();
  if (!frame) return;
  if (!Number.isFinite(by) || by === 0) return;
  const key = name.slice(0, 80);
  frame.spans[key] = Math.max(0, Math.round((frame.spans[key] ?? 0) + by));
}

/**
 * Map internal span keys → production log keys.
 * - Already `*_ms` → keep
 * - `*_attempts` counters → keep (never append `_ms`)
 * - other duration spans → append `_ms`
 * Omit non-finite values.
 */
function spansForLog(spans: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(spans)) {
    if (!Number.isFinite(value)) continue;
    const logKey =
      key.endsWith("_ms") || key.endsWith("_attempts") ? key : `${key}_ms`;
    out[logKey] = value;
  }
  return out;
}

/**
 * Close timing for this request slot only. Never clears another request's Frame.
 * Timing failures must not throw into business control flow.
 */
export function finishTurnTiming(extra?: {
  log?: boolean;
}): TurnTimingSummary | null {
  try {
    const slot = getSlot();
    const frame = slot?.frame ?? null;
    if (!frame) return null;
    if (slot) slot.frame = null;
    const total_ms = Math.round(now() - frame.t0);
    const summary: TurnTimingSummary = {
      correlation_id: frame.correlation_id,
      turn_id: frame.correlation_id,
      total_ms,
      marks: frame.marks,
      spans: { ...frame.spans },
    };
    if (extra?.log !== false) {
      console.info(
        JSON.stringify({
          event: "poju_turn_timing",
          correlation_id: summary.correlation_id,
          total_server_turn_ms: summary.total_ms,
          spans: spansForLog(summary.spans),
          marks: summary.marks.map((m) => ({ n: m.name, at: m.at_ms })),
        }),
      );
    }
    return summary;
  } catch (error) {
    console.warn(
      "[poju_turn_timing] finish failed",
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}
