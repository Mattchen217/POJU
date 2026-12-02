/**
 * Production final-delivery opt-in for Luna Pro Responses transport.
 * Ops LAB does not enter this ALS → keeps Chat Completions unchanged.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import type { PojuReasoningMode } from "@/lib/llm/poju-luna-pro/reasoning-policy";

type Frame = {
  active: boolean;
  mode: PojuReasoningMode;
};

const als = new AsyncLocalStorage<Frame>();

export function runWithLunaProDeliveryTransport<T>(
  fn: () => T | Promise<T>,
  opts?: { mode?: PojuReasoningMode },
): Promise<T> {
  return Promise.resolve(
    als.run({ active: true, mode: opts?.mode ?? "production" }, fn),
  );
}

export function isLunaProDeliveryTransportActive(): boolean {
  return als.getStore()?.active === true;
}

export function getLunaProDeliveryMode(): PojuReasoningMode {
  return als.getStore()?.mode ?? "production";
}
