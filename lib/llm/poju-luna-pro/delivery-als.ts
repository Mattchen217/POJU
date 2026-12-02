/**
 * Production final-delivery opt-in for Luna Pro Responses transport.
 * Ops LAB does not enter this ALS → keeps Chat Completions unchanged.
 *
 * No static `node:*` imports (hidden require) so accidental client graphs
 * do not fail webpack on async_hooks.
 */

import type { PojuReasoningMode } from "@/lib/llm/poju-luna-pro/reasoning-policy";

type Frame = {
  active: boolean;
  mode: PojuReasoningMode;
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
    const nodeRequire = (0, eval)("require") as NodeRequire;
    const { AsyncLocalStorage } = nodeRequire("async_hooks") as typeof import("async_hooks");
    const als = new AsyncLocalStorage<Frame>();
    return {
      run: (frame, fn) => als.run(frame, fn),
      getStore: () => als.getStore(),
    };
  } catch {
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

export function runWithLunaProDeliveryTransport<T>(
  fn: () => T | Promise<T>,
  opts?: { mode?: PojuReasoningMode },
): Promise<T> {
  return Promise.resolve(
    store.run({ active: true, mode: opts?.mode ?? "production" }, fn),
  );
}

export function isLunaProDeliveryTransportActive(): boolean {
  return store.getStore()?.active === true;
}

export function getLunaProDeliveryMode(): PojuReasoningMode {
  return store.getStore()?.mode ?? "production";
}
