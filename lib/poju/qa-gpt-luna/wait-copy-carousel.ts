/**
 * Fixed wait-copy carousel controller.
 * Plays one script once (60s), then holds the last line until stop().
 * Never loops. Never invents progress. call_id / turn_id isolated.
 */

import type { WaitCopyLine } from "@/lib/poju/qa-gpt-luna/wait-copy-types";
import { QA_WAIT_COPY_TOTAL_MS } from "@/lib/poju/qa-gpt-luna/wait-copy-types";

export type WaitCopyCarouselHandle = {
  turn_id: string;
  call_id: string | null;
  group_id: string;
  stop: () => void;
  setCallId: (call_id: string) => void;
  isActive: () => boolean;
  /** Index of the line currently displayed (0-based). */
  currentIndex: () => number;
};

export type ScheduleWaitCopyCarouselInput = {
  turn_id: string;
  group_id: string;
  lines: WaitCopyLine[];
  onLine: (text: string, index: number) => void;
  /** Test seam — defaults to window.setTimeout / clearTimeout. */
  setTimeoutFn?: (fn: () => void, ms: number) => number | ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (id: number | ReturnType<typeof setTimeout>) => void;
};

/**
 * Pure helper: which line should show at elapsed ms (clamped to last after 60s).
 */
export function waitCopyLineAtElapsed(
  lines: WaitCopyLine[],
  elapsed_ms: number,
): { index: number; text: string; held_after_total: boolean } {
  if (!lines.length) {
    return { index: 0, text: "", held_after_total: true };
  }
  if (elapsed_ms >= QA_WAIT_COPY_TOTAL_MS) {
    const last = lines.length - 1;
    return { index: last, text: lines[last]!.text, held_after_total: true };
  }
  let acc = 0;
  for (let i = 0; i < lines.length; i++) {
    const next = acc + lines[i]!.duration_ms;
    if (elapsed_ms < next) {
      return { index: i, text: lines[i]!.text, held_after_total: false };
    }
    acc = next;
  }
  const last = lines.length - 1;
  return { index: last, text: lines[last]!.text, held_after_total: true };
}

export function totalWaitCopyDurationMs(lines: WaitCopyLine[]): number {
  return lines.reduce((sum, line) => sum + line.duration_ms, 0);
}

/**
 * Start a one-shot carousel. First line fires immediately.
 * Subsequent lines fire after cumulative prior durations.
 * After the last transition, no further timers — last line holds.
 */
export function scheduleWaitCopyCarousel(
  input: ScheduleWaitCopyCarouselInput,
): WaitCopyCarouselHandle {
  const lines = input.lines;
  if (!lines.length) {
    throw new Error("wait_copy_carousel_empty");
  }
  const setT =
    input.setTimeoutFn ??
    ((fn, ms) =>
      (typeof window !== "undefined" ? window.setTimeout : setTimeout)(fn, ms));
  const clearT =
    input.clearTimeoutFn ??
    ((id) =>
      (typeof window !== "undefined" ? window.clearTimeout : clearTimeout)(
        id as number,
      ));

  let stopped = false;
  let index = 0;
  const timers: Array<number | ReturnType<typeof setTimeout>> = [];

  const handle: WaitCopyCarouselHandle = {
    turn_id: input.turn_id,
    call_id: null,
    group_id: input.group_id,
    stop() {
      if (stopped) return;
      stopped = true;
      for (const id of timers) clearT(id);
      timers.length = 0;
    },
    setCallId(next) {
      if (stopped) return;
      const trimmed = next.trim();
      if (!trimmed) return;
      // Bind once — same call_id keeps the script; do not reselect.
      if (handle.call_id && handle.call_id !== trimmed) return;
      handle.call_id = trimmed;
    },
    isActive: () => !stopped,
    currentIndex: () => index,
  };

  // Emit first line after handle exists so callers can assign the ref first
  // when they capture the return value before awaiting anything async.
  // Callers that check ref inside onLine must tolerate null→this-turn.
  input.onLine(lines[0]!.text, 0);

  let acc = 0;
  for (let i = 1; i < lines.length; i++) {
    acc += lines[i - 1]!.duration_ms;
    const nextIndex = i;
    const id = setT(() => {
      if (stopped) return;
      index = nextIndex;
      input.onLine(lines[nextIndex]!.text, nextIndex);
    }, acc);
    timers.push(id);
  }

  return handle;
}
