/**
 * Request-scoped sink for GPT-6 Luna reasoning_summary_text deltas.
 * Set by the authoritative chat SSE entry; consumed by the Q&A Responses transport.
 */

import { AsyncLocalStorage } from "node:async_hooks";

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

const als = new AsyncLocalStorage<Frame>();

export function runWithQaReasoningSummarySink<T>(
  sink: QaReasoningSummarySink,
  fn: () => T | Promise<T>,
): Promise<T> {
  return Promise.resolve(als.run({ sink, active: true }, fn));
}

export function isQaGptLunaTurnActive(): boolean {
  return als.getStore()?.active === true;
}

export function emitQaReasoningSummaryDelta(event: QaReasoningSummaryDelta): void {
  const frame = als.getStore();
  if (!frame?.active) return;
  const delta = event.delta;
  if (!delta) return;
  frame.sink.onDelta(event);
}

export function emitQaReasoningSummaryDone(event: QaReasoningSummaryCallMeta): void {
  als.getStore()?.sink.onDone?.(event);
}

export function emitQaReasoningSummaryReset(event: QaReasoningSummaryCallMeta): void {
  als.getStore()?.sink.onReset?.(event);
}
