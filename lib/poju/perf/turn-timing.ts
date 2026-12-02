/**
 * Low-sensitivity turn timing for Q&A performance audits.
 * Never records user text, birth data, chart bodies, or secrets.
 */

export type TurnTimingMark = {
  name: string;
  at_ms: number;
  elapsed_ms: number;
};

export type TurnTimingSummary = {
  turn_id: string;
  total_ms: number;
  marks: TurnTimingMark[];
  spans: Record<string, number>;
};

type Frame = {
  turn_id: string;
  t0: number;
  marks: TurnTimingMark[];
  open: Map<string, number>;
  spans: Record<string, number>;
};

const GLOBAL_KEY = "__poju_turn_timing_v1__" as const;

function now(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function getFrame(): Frame | null {
  const g = globalThis as typeof globalThis & { [GLOBAL_KEY]?: Frame | null };
  return g[GLOBAL_KEY] ?? null;
}

function setFrame(frame: Frame | null): void {
  const g = globalThis as typeof globalThis & { [GLOBAL_KEY]?: Frame | null };
  g[GLOBAL_KEY] = frame;
}

export function beginTurnTiming(turn_id: string): void {
  setFrame({
    turn_id: turn_id.slice(0, 80) || "turn",
    t0: now(),
    marks: [],
    open: new Map(),
    spans: {},
  });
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

/** Record an already-measured duration (e.g. provider TTFE). */
export function noteTurnSpan(name: string, ms: number): void {
  const frame = getFrame();
  if (!frame) return;
  frame.spans[name.slice(0, 80)] = Math.max(0, Math.round(ms));
}

export function finishTurnTiming(extra?: {
  log?: boolean;
}): TurnTimingSummary | null {
  const frame = getFrame();
  if (!frame) return null;
  const total_ms = Math.round(now() - frame.t0);
  const summary: TurnTimingSummary = {
    turn_id: frame.turn_id,
    total_ms,
    marks: frame.marks,
    spans: { ...frame.spans },
  };
  setFrame(null);
  if (extra?.log !== false) {
    console.info(
      JSON.stringify({
        event: "poju_turn_timing",
        turn_id: summary.turn_id,
        total_ms: summary.total_ms,
        spans: summary.spans,
        // marks kept short — names only + at_ms
        marks: summary.marks.map((m) => ({ n: m.name, at: m.at_ms })),
      }),
    );
  }
  return summary;
}
