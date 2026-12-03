/**
 * Single-active live reasoning summary state (UI + mock tests).
 *
 * Display rules (product):
 * - Layer-1 wait_status sets a single-line status immediately.
 * - Filtered reasoning_summary deltas replace that line when usable.
 * - Deltas for the same item_id + summary_index append into one fragment.
 * - A new summary_index replaces the displayed fragment (no history stack).
 * - Only the active call_id may update the display; late events from older calls
 *   are ignored for UI (still recorded in diagnostic cache).
 * - text.done / part.done seals are de-duplicated per fragment key.
 * - No fabricated carousel — empty displayText means still on prior wait line / blank.
 */

import { filterReasoningSummaryForUi } from "@/lib/poju/qa-gpt-luna/wait-status";

export type LiveModelCallStatus = "started" | "completed" | "failed";

export type LiveSummaryFragment = {
  item_id: string;
  summary_index: number;
  text: string;
  sealed: boolean;
};

export type LiveCallCache = {
  call_id: string;
  phase_name: string;
  request_id: string | null;
  status: LiveModelCallStatus;
  fragments: Map<string, LiveSummaryFragment>;
  /** Fragment keys in arrival order (diagnostics). */
  fragment_order: string[];
};

export type LiveReasoningSummaryState = {
  request_id: string | null;
  active_call_id: string | null;
  active_phase_name: string | null;
  active_fragment_key: string | null;
  /** Null → UI shows fixed waiting caption; never invent copy here. */
  display_text: string | null;
  /** Session UI locale for summary filter (zh drops Latin-only meta crumbs). */
  ui_locale: string | null;
  /** Real backend phases that have started (in order). */
  phases_started: string[];
  call_status: LiveModelCallStatus | "idle";
  /** Full per-call cache for tests/diagnostics — not shown in UI. */
  calls: Map<string, LiveCallCache>;
};

export type LiveSummaryEvent =
  | {
      type: "model_call_started";
      request_id?: string | null;
      call_id: string;
      phase_name: string;
    }
  | {
      type: "model_call_completed";
      request_id?: string | null;
      call_id: string;
      phase_name: string;
    }
  | {
      type: "model_call_failed";
      request_id?: string | null;
      call_id: string;
      phase_name: string;
    }
  | {
      type: "summary_delta";
      request_id?: string | null;
      call_id: string;
      phase_name: string;
      delta: string;
      item_id?: string | null;
      summary_index?: number | null;
      /** replace = seal/absolute text for this fragment; append = stream delta. */
      mode?: "append" | "replace";
    }
  | {
      type: "summary_done";
      request_id?: string | null;
      call_id: string;
      phase_name: string;
    }
  | {
      type: "summary_reset";
      request_id?: string | null;
      call_id: string;
      phase_name: string;
    }
  | {
      type: "wait_status";
      request_id?: string | null;
      call_id?: string | null;
      phase_name?: string | null;
      stage: string;
      text: string;
      locale?: string | null;
    }
  | {
      type: "set_ui_locale";
      locale: string | null;
    }
  | { type: "turn_reset" }
  | { type: "turn_complete" };

export function createLiveReasoningSummaryState(
  ui_locale?: string | null,
): LiveReasoningSummaryState {
  return {
    request_id: null,
    active_call_id: null,
    active_phase_name: null,
    active_fragment_key: null,
    display_text: null,
    ui_locale: ui_locale ?? null,
    phases_started: [],
    call_status: "idle",
    calls: new Map(),
  };
}

export function fragmentKey(
  item_id: string | null | undefined,
  summary_index: number | null | undefined,
): string {
  const id = typeof item_id === "string" && item_id.trim() ? item_id.trim() : "_";
  const idx =
    typeof summary_index === "number" && Number.isFinite(summary_index)
      ? summary_index
      : 0;
  return `${id}:${idx}`;
}

function ensureCall(
  state: LiveReasoningSummaryState,
  call_id: string,
  phase_name: string,
  request_id: string | null | undefined,
): LiveCallCache {
  let call = state.calls.get(call_id);
  if (!call) {
    call = {
      call_id,
      phase_name,
      request_id: request_id ?? state.request_id,
      status: "started",
      fragments: new Map(),
      fragment_order: [],
    };
    state.calls.set(call_id, call);
  } else if (phase_name && call.phase_name !== phase_name) {
    call.phase_name = phase_name;
  }
  if (request_id) call.request_id = request_id;
  return call;
}

function refreshDisplay(state: LiveReasoningSummaryState): void {
  const callId = state.active_call_id;
  if (!callId) {
    state.active_fragment_key = null;
    return;
  }
  const call = state.calls.get(callId);
  if (!call) {
    state.active_fragment_key = null;
    return;
  }
  const key = state.active_fragment_key;
  if (!key) return;
  const frag = call.fragments.get(key);
  const text = frag?.text?.trim() ?? "";
  const filtered = filterReasoningSummaryForUi(text, state.ui_locale);
  // Keep prior wait_status / last good line when filter rejects or is unsure.
  if (filtered) state.display_text = filtered;
}

/**
 * Apply one event. Returns a new state object (Maps are copied shallowly per call
 * that mutates). Pure enough for unit tests.
 */
export function reduceLiveReasoningSummary(
  prev: LiveReasoningSummaryState,
  event: LiveSummaryEvent,
): LiveReasoningSummaryState {
  const state: LiveReasoningSummaryState = {
    ...prev,
    phases_started: [...prev.phases_started],
    calls: new Map(prev.calls),
  };

  switch (event.type) {
    case "turn_reset": {
      return createLiveReasoningSummaryState(prev.ui_locale);
    }
    case "set_ui_locale": {
      state.ui_locale = event.locale;
      return state;
    }
    case "turn_complete": {
      state.active_call_id = null;
      state.active_phase_name = null;
      state.active_fragment_key = null;
      state.display_text = null;
      state.call_status = "idle";
      return state;
    }
    case "model_call_started": {
      const call_id = event.call_id.trim();
      if (!call_id) return prev;
      if (event.request_id) state.request_id = event.request_id;
      const call = ensureCall(
        state,
        call_id,
        event.phase_name,
        event.request_id ?? state.request_id,
      );
      // Clone call entry so we don't mutate the previous Map value in place.
      const nextCall: LiveCallCache = {
        ...call,
        status: "started",
        fragments: new Map(call.fragments),
        fragment_order: [...call.fragment_order],
      };
      // Fresh call → clear fragments for this call_id (regenerate / new invoke).
      nextCall.fragments = new Map();
      nextCall.fragment_order = [];
      state.calls.set(call_id, nextCall);
      state.active_call_id = call_id;
      state.active_phase_name = event.phase_name;
      state.active_fragment_key = null;
      // New call: drop prior call's summary. Layer-1 wait_status re-seeds immediately.
      state.display_text = null;
      state.call_status = "started";
      if (!state.phases_started.includes(event.phase_name)) {
        state.phases_started.push(event.phase_name);
      }
      return state;
    }
    case "wait_status": {
      const text = event.text.trim();
      if (!text) return prev;
      if (event.request_id) state.request_id = event.request_id;
      if (event.call_id?.trim()) {
        state.active_call_id = event.call_id.trim();
      }
      if (event.phase_name?.trim()) {
        state.active_phase_name = event.phase_name.trim();
      }
      if (typeof event.locale === "string" && event.locale.trim()) {
        state.ui_locale = event.locale.trim();
      }
      // model_output_started is a real backend stage, but must not clobber a
      // filtered reasoning-summary line the user already sees as work content.
      if (
        event.stage === "model_output_started" &&
        state.active_fragment_key &&
        state.display_text
      ) {
        if (state.call_status === "idle") state.call_status = "started";
        return state;
      }
      state.display_text = text.length > 72 ? `${text.slice(0, 71)}…` : text;
      if (state.call_status === "idle") state.call_status = "started";
      return state;
    }
    case "model_call_completed":
    case "model_call_failed": {
      const call_id = event.call_id.trim();
      if (!call_id) return prev;
      const existing = state.calls.get(call_id);
      if (existing) {
        state.calls.set(call_id, {
          ...existing,
          fragments: new Map(existing.fragments),
          fragment_order: [...existing.fragment_order],
          status: event.type === "model_call_completed" ? "completed" : "failed",
          phase_name: event.phase_name || existing.phase_name,
        });
      } else {
        ensureCall(state, call_id, event.phase_name, event.request_id);
        const c = state.calls.get(call_id)!;
        state.calls.set(call_id, {
          ...c,
          status: event.type === "model_call_completed" ? "completed" : "failed",
        });
      }
      if (state.active_call_id === call_id) {
        state.call_status =
          event.type === "model_call_completed" ? "completed" : "failed";
      }
      return state;
    }
    case "summary_reset": {
      const call_id = event.call_id.trim();
      if (!call_id) return prev;
      const existing = state.calls.get(call_id);
      if (existing) {
        state.calls.set(call_id, {
          ...existing,
          fragments: new Map(),
          fragment_order: [],
          status: "started",
          phase_name: event.phase_name || existing.phase_name,
        });
      }
      if (state.active_call_id === call_id) {
        state.active_fragment_key = null;
        // Preserve Layer-1 wait copy across provider retries.
        state.active_phase_name = event.phase_name || state.active_phase_name;
        state.call_status = "started";
      }
      return state;
    }
    case "summary_done": {
      // Call-level summary stream finished — keep latest fragment visible until
      // the next call starts or the turn completes. Do not invent text.
      if (state.active_call_id === event.call_id.trim()) {
        state.call_status =
          state.call_status === "failed" ? "failed" : "completed";
      }
      return state;
    }
    case "summary_delta": {
      const call_id = event.call_id.trim();
      if (!call_id || !event.delta) return prev;

      // Always record into diagnostic cache.
      const call = ensureCall(
        state,
        call_id,
        event.phase_name,
        event.request_id ?? state.request_id,
      );
      const nextCall: LiveCallCache = {
        ...call,
        fragments: new Map(call.fragments),
        fragment_order: [...call.fragment_order],
      };
      const key = fragmentKey(event.item_id, event.summary_index);
      const mode = event.mode ?? "append";
      const prevFrag = nextCall.fragments.get(key);
      if (mode === "replace") {
        if (prevFrag?.sealed && prevFrag.text === event.delta) {
          // text.done + part.done same fragment → no-op
          state.calls.set(call_id, nextCall);
          return state;
        }
        if (!prevFrag) nextCall.fragment_order.push(key);
        nextCall.fragments.set(key, {
          item_id:
            typeof event.item_id === "string" && event.item_id.trim()
              ? event.item_id.trim()
              : "_",
          summary_index:
            typeof event.summary_index === "number" &&
            Number.isFinite(event.summary_index)
              ? event.summary_index
              : 0,
          text: event.delta,
          sealed: true,
        });
      } else {
        if (prevFrag?.sealed) {
          // Late append after seal — ignore to avoid duplication.
          state.calls.set(call_id, nextCall);
          return state;
        }
        if (!prevFrag) nextCall.fragment_order.push(key);
        nextCall.fragments.set(key, {
          item_id:
            typeof event.item_id === "string" && event.item_id.trim()
              ? event.item_id.trim()
              : "_",
          summary_index:
            typeof event.summary_index === "number" &&
            Number.isFinite(event.summary_index)
              ? event.summary_index
              : 0,
          text: (prevFrag?.text ?? "") + event.delta,
          sealed: false,
        });
      }
      state.calls.set(call_id, nextCall);

      // UI update only for the active call.
      if (state.active_call_id && state.active_call_id !== call_id) {
        return state;
      }
      // If no active call yet, adopt this call (delta arrived before started — rare).
      if (!state.active_call_id) {
        state.active_call_id = call_id;
        state.active_phase_name = event.phase_name;
        state.call_status = "started";
        if (!state.phases_started.includes(event.phase_name)) {
          state.phases_started.push(event.phase_name);
        }
      }
      state.active_fragment_key = key;
      state.active_phase_name = event.phase_name || state.active_phase_name;
      refreshDisplay(state);
      return state;
    }
    default:
      return prev;
  }
}

/** Map real backend phase_name → short UI label (never used as fake summary body). */
export function phaseNameToUiLabel(
  phase_name: string | null | undefined,
  locale?: string,
): string | null {
  if (!phase_name) return null;
  const zh = (locale ?? "en").toLowerCase().startsWith("zh");
  const p = phase_name.toLowerCase();
  if (p.includes("answer interpretation") || p.includes("interpretation")) {
    return zh ? "回答解析" : "Answer interpretation";
  }
  if (p.includes("understanding")) {
    return zh ? "决策理解" : "Decision understanding";
  }
  return phase_name;
}

/** Join all cached fragments for diagnostics — must NOT drive the live UI. */
export function diagnosticJoinedSummaries(state: LiveReasoningSummaryState): string {
  const parts: string[] = [];
  for (const call of state.calls.values()) {
    for (const key of call.fragment_order) {
      const frag = call.fragments.get(key);
      if (frag?.text.trim()) parts.push(frag.text.trim());
    }
  }
  return parts.join("\n\n");
}
