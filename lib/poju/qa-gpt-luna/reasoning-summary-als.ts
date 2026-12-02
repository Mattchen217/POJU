/**
 * Request-scoped sink for GPT-6 Luna reasoning_summary_text deltas.
 * Set by the authoritative chat SSE entry; consumed by the Q&A Responses transport.
 *
 * No static `node:*` imports — adaptive-turn reaches this module from client-bundled
 * ops pages (delivery-lab/di2). Server uses AsyncLocalStorage via hidden require.
 */

export type QaReasoningSummaryDelta = {
  call_id: string;
  phase_name: string;
  delta: string;
};

export type QaReasoningSummaryCallMeta = {
  call_id: string;
  phase_name: string;
};

export type QaReasoningSummarySink = {
  onDelta: (event: QaReasoningSummaryDelta) => void;
  onDone?: (event: QaReasoningSummaryCallMeta) => void;
  /** Clear incomplete summary before a same-call regenerate / provider retry. */
  onReset?: (event: QaReasoningSummaryCallMeta) => void;
};

type Frame = {
  sink: QaReasoningSummarySink;
  active: boolean;
};

type FrameStore = {
  run: <T>(frame: Frame, fn: () => T) => T;
  getStore: () => Frame | undefined;
};

function createFrameStore(): FrameStore {
  if (typeof window !== "undefined") {
    return {
      run: (_frame, fn) => fn(),
      getStore: () => undefined,
    };
  }

  try {
    // Hide from webpack static analysis so client bundles do not resolve node builtins.
    const nodeRequire = (0, eval)("require") as NodeRequire;
    const { AsyncLocalStorage } = nodeRequire("async_hooks") as typeof import("async_hooks");
    const als = new AsyncLocalStorage<Frame>();
    return {
      run: (frame, fn) => als.run(frame, fn),
      getStore: () => als.getStore(),
    };
  } catch {
    // Fallback: single-flight only (dev/test without async_hooks).
    let current: Frame | undefined;
    return {
      run: (frame, fn) => {
        const prev = current;
        current = frame;
        try {
          return fn();
        } finally {
          current = prev;
        }
      },
      getStore: () => current,
    };
  }
}

const store = createFrameStore();

export function runWithQaReasoningSummarySink<T>(
  sink: QaReasoningSummarySink,
  fn: () => T | Promise<T>,
): Promise<T> {
  return Promise.resolve(store.run({ sink, active: true }, fn));
}

export function isQaGptLunaTurnActive(): boolean {
  return store.getStore()?.active === true;
}

export function emitQaReasoningSummaryDelta(event: QaReasoningSummaryDelta): void {
  const frame = store.getStore();
  if (!frame?.active) return;
  const delta = event.delta;
  if (!delta) return;
  frame.sink.onDelta(event);
}

export function emitQaReasoningSummaryDone(event: QaReasoningSummaryCallMeta): void {
  store.getStore()?.sink.onDone?.(event);
}

export function emitQaReasoningSummaryReset(event: QaReasoningSummaryCallMeta): void {
  store.getStore()?.sink.onReset?.(event);
}
