/**
 * Request-scoped sink + Luna Pro turn flag for production Q&A.
 * Set by executeAuthoritativeChatTurn; consumed by Responses transport + DI2 models.
 *
 * No static `node:*` imports — adaptive-turn reaches this module from client-bundled
 * ops pages. Server installs real AsyncLocalStorage via process.getBuiltinModule
 * (or hidden require). Production refuses the unsafe sync-global fallback.
 *
 * Store lives on globalThis so Next.js duplicate module instances share one ALS.
 */

export type QaReasoningSummaryDelta = {
  call_id: string;
  phase_name: string;
  delta: string;
  item_id?: string | null;
  summary_index?: number | null;
  /** append = stream chunk; replace = sealed absolute fragment text. */
  mode?: "append" | "replace";
  request_id?: string | null;
};

export type QaReasoningSummaryCallMeta = {
  call_id: string;
  phase_name: string;
  request_id?: string | null;
  status?: "started" | "completed" | "failed";
};

export type QaModelCallLifecycle = {
  call_id: string;
  phase_name: string;
  request_id?: string | null;
  status: "started" | "completed" | "failed";
};

export type QaWaitStatusSinkEvent = {
  stage: string;
  text: string;
  request_id?: string | null;
  call_id?: string | null;
  phase_name?: string | null;
};

export type QaReasoningSummarySink = {
  onDelta: (event: QaReasoningSummaryDelta) => void;
  onDone?: (event: QaReasoningSummaryCallMeta) => void;
  /** Clear incomplete summary before a same-call regenerate / provider retry. */
  onReset?: (event: QaReasoningSummaryCallMeta) => void;
  /** Real model-call lifecycle (not invented UI stages). */
  onModelCall?: (event: QaModelCallLifecycle) => void;
  /**
   * First Responses `output_text.delta` for this call — real final-output start.
   * Never invent when the provider only returns a completed blob with no deltas.
   */
  onModelOutputStarted?: (event: QaReasoningSummaryCallMeta) => void;
  /** Layer-1 backend execution status (real phase only). */
  onWaitStatus?: (event: QaWaitStatusSinkEvent) => void;
};

type Frame = {
  sink: QaReasoningSummarySink;
  active: boolean;
};

type FrameStore = {
  kind: "als" | "async_safe_fallback" | "browser_noop";
  run: <T>(frame: Frame, fn: () => T) => T;
  getStore: () => Frame | undefined;
};

const GLOBAL_KEY = "__poju_qa_gpt_luna_als_store_v2__" as const;

type AlsCtor = new <T>() => {
  run: <R>(store: T, callback: (...args: unknown[]) => R, ...args: unknown[]) => R;
  getStore: () => T | undefined;
};

/**
 * Protected runtime (Vercel / production Node). Independent of any legacy-chat
 * env switch — production fail-closed cannot be disabled by env.
 */
function isProductionQaRuntime(): boolean {
  if (typeof window !== "undefined") return false;
  return (
    process.env.VERCEL === "1" ||
    process.env.VERCEL_ENV === "production" ||
    process.env.VERCEL_ENV === "preview" ||
    process.env.NODE_ENV === "production"
  );
}

/**
 * Legacy Chat Completions is local-dev only.
 * Never honored under Vercel, Vercel preview/production, or NODE_ENV=production.
 */
function isLegacyChatAllowedForLocalDev(): boolean {
  if (process.env.POJU_QA_ALLOW_LEGACY_CHAT !== "1") return false;
  if (isProductionQaRuntime()) return false;
  return true;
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
      /* try require path */
    }
  }

  try {
    // Hide from webpack static analysis so client bundles do not resolve node builtins.
    const nodeRequire = (0, eval)("require") as NodeRequire;
    const { AsyncLocalStorage } = nodeRequire("async_hooks") as {
      AsyncLocalStorage: AlsCtor;
    };
    return AsyncLocalStorage;
  } catch {
    return null;
  }
}

function isPromiseLike(value: unknown): value is Promise<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

/** Dev/test only — keeps frame until Promise settles; not concurrent-safe. */
function createAsyncSafeFallbackStore(): FrameStore {
  let current: Frame | undefined;
  return {
    kind: "async_safe_fallback",
    run: (frame, fn) => {
      const prev = current;
      current = frame;
      try {
        const result = fn();
        if (isPromiseLike(result)) {
          return result.finally(() => {
            current = prev;
          }) as ReturnType<typeof fn>;
        }
        current = prev;
        return result;
      } catch (error) {
        current = prev;
        throw error;
      }
    },
    getStore: () => current,
  };
}

function createFrameStore(): FrameStore {
  if (typeof window !== "undefined") {
    return {
      kind: "browser_noop",
      run: (_frame, fn) => fn(),
      getStore: () => undefined,
    };
  }

  const AlsClass = loadAsyncLocalStorageCtor();
  if (AlsClass) {
    const als = new AlsClass<Frame>();
    return {
      kind: "als",
      run: (frame, fn) => als.run(frame, fn),
      getStore: () => als.getStore(),
    };
  }

  if (isProductionQaRuntime()) {
    throw new Error(
      "qa_luna_als_unavailable: AsyncLocalStorage required for production Q&A (no sync-global fallback)",
    );
  }

  console.warn(
    "[qa-gpt-luna] AsyncLocalStorage unavailable; using async-safe single-flight fallback (dev/test only)",
  );
  return createAsyncSafeFallbackStore();
}

function getSharedStore(): FrameStore {
  const g = globalThis as typeof globalThis & {
    [GLOBAL_KEY]?: FrameStore;
  };
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = createFrameStore();
  }
  return g[GLOBAL_KEY];
}

export function getQaGptLunaAlsBackendKind(): FrameStore["kind"] {
  return getSharedStore().kind;
}

export class QaGptLunaContextError extends Error {
  readonly code = "qa_luna_context_inactive" as const;
  constructor(context: string) {
    super(
      `qa_luna_context_inactive: ${context} requires GPT-6 Luna Pro ALS (DeepSeek Chat Completions fallback forbidden)`,
    );
    this.name = "QaGptLunaContextError";
  }
}

export function runWithQaReasoningSummarySink<T>(
  sink: QaReasoningSummarySink,
  fn: () => T | Promise<T>,
): Promise<T> {
  const store = getSharedStore();
  // Enter ALS with an explicit Promise so async continuations keep the frame
  // (summary sink). Model routing for DI2 no longer depends on this flag.
  return store.run({ sink, active: true }, () => Promise.resolve().then(() => fn()));
}

export function isQaGptLunaTurnActive(): boolean {
  return getSharedStore().getStore()?.active === true;
}

/**
 * Production Q&A model paths must call this before any LLM transport.
 * Throws instead of silently falling back to DeepSeek / OPENROUTER_MODEL.
 * POJU_QA_ALLOW_LEGACY_CHAT cannot bypass protected (Vercel/production) runtimes.
 */
export function requireQaGptLunaTurnActive(context: string): void {
  if (isQaGptLunaTurnActive()) return;
  if (typeof window !== "undefined") {
    throw new QaGptLunaContextError(`${context} (browser)`);
  }
  if (isLegacyChatAllowedForLocalDev()) return;
  if (isProductionQaRuntime() || process.env.POJU_QA_LUNA_REQUIRE === "1") {
    throw new QaGptLunaContextError(context);
  }
}

/** True when inactive Luna must not use Chat Completions DeepSeek. */
export function shouldFailClosedWithoutLuna(): boolean {
  if (isQaGptLunaTurnActive()) return false;
  if (typeof window !== "undefined") return true;
  if (isLegacyChatAllowedForLocalDev()) return false;
  return isProductionQaRuntime() || process.env.POJU_QA_LUNA_REQUIRE === "1";
}

export function emitQaReasoningSummaryDelta(event: QaReasoningSummaryDelta): void {
  const frame = getSharedStore().getStore();
  if (!frame?.active) return;
  const delta = event.delta;
  if (!delta) return;
  frame.sink.onDelta(event);
}

export function emitQaReasoningSummaryDone(event: QaReasoningSummaryCallMeta): void {
  getSharedStore().getStore()?.sink.onDone?.(event);
}

export function emitQaReasoningSummaryReset(event: QaReasoningSummaryCallMeta): void {
  getSharedStore().getStore()?.sink.onReset?.(event);
}

export function emitQaModelCallLifecycle(event: QaModelCallLifecycle): void {
  getSharedStore().getStore()?.sink.onModelCall?.(event);
}

export function emitQaModelOutputStarted(event: QaReasoningSummaryCallMeta): void {
  getSharedStore().getStore()?.sink.onModelOutputStarted?.(event);
}

export function emitQaWaitStatus(event: QaWaitStatusSinkEvent): void {
  const text = event.text?.trim();
  if (!text) return;
  getSharedStore().getStore()?.sink.onWaitStatus?.(event);
}

/** Test-only: reset global store so suites can re-install ALS. */
export function __resetQaGptLunaAlsForTests(): void {
  const g = globalThis as typeof globalThis & {
    [GLOBAL_KEY]?: FrameStore;
  };
  delete g[GLOBAL_KEY];
}
