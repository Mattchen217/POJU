/**
 * DI21-D — Request-scoped bridge for parallel Personal Feature Analysis.
 *
 * Installed by the chat SSE stream; kicked off from adaptive-turn when Primary
 * generation starts. Analysis never gates Primary `complete` / CAS.
 *
 * Artifacts are ephemeral SSE payloads only — never written into Session CAS.
 */

import type { POJUSessionState } from "@/lib/poju/types";
import {
  generateQaPersonalFeatureAnalysis,
  type QaPersonalFeatureArtifact,
  type QaPersonalFeatureLunaCaller,
  type QaPersonalFeatureResult,
} from "./qa-personal-feature-analysis";

type AlsCtor = new <T>() => {
  getStore: () => T | undefined;
  run: <R>(store: T, fn: () => R) => R;
};

export type PersonalFeatureAnalysisSseEventType =
  | "personal_analysis_pending"
  | "personal_analysis_completed"
  | "personal_analysis_none"
  | "personal_analysis_failed"
  | "personal_analysis_interrupted";

export type PersonalFeatureAnalysisSseEvent = {
  type: PersonalFeatureAnalysisSseEventType;
  source_turn_id: string | null;
  analysis_id: string | null;
  attempt_id: string | null;
  /** ISO mint time for this attempt — client ordering authority (not arrival time). */
  attempt_started_at: string | null;
  /** Monotonic sequence within the request/attempt mint (1 for primary Task B). */
  attempt_seq: number | null;
  assistant_message_id: string | null;
  status: QaPersonalFeatureArtifact["status"] | "pending" | "interrupted";
  /** Present for completed available artifacts — display only; not Session authority. */
  artifact?: QaPersonalFeatureArtifact | null;
  reason?: string | null;
};

export type PersonalFeatureAnalysisBridge = {
  beginParallel: (input: {
    session: POJUSessionState;
    source_turn_id?: string | null;
    source_question_id?: string | null;
    user_statement?: string;
    current_question?: string | null;
    locale?: string;
    /** Primary/request abort — cancels analysis only until Primary complete detaches. */
    signal?: AbortSignal;
    testLunaCaller?: QaPersonalFeatureLunaCaller;
  }) => void;
  /** Bind the CAS-committed assistant message after Primary success. */
  attachAssistantMessageId: (messageId: string | null) => void;
  /** Primary/CAS failed — drop Task B attachment (do not emit as that turn's bubble). */
  abandon: (reason: string) => void;
  /** After SSE `complete`, await Task B and map to SSE events. */
  drainForSse: () => Promise<PersonalFeatureAnalysisSseEvent[]>;
  /** True when beginParallel was called this request. */
  started: () => boolean;
  /** Fields for the initial pending SSE (attempt_id minted at beginParallel). */
  getPendingSseFields: () => {
    source_turn_id: string | null;
    attempt_id: string | null;
    attempt_started_at: string | null;
    attempt_seq: number | null;
    assistant_message_id: string | null;
    analysis_id: string | null;
  };
};

type BridgeState = {
  started: boolean;
  abandoned: boolean;
  source_turn_id: string | null;
  attempt_id: string | null;
  attempt_started_at: string | null;
  attempt_seq: number | null;
  analysis_id: string | null;
  assistant_message_id: string | null;
  detached_from_request_abort: boolean;
  analysisAbort: AbortController;
  requestSignal: AbortSignal | null;
  requestAbortHandler: (() => void) | null;
  promise: Promise<QaPersonalFeatureResult | null> | null;
};

function loadAsyncLocalStorageCtor(): AlsCtor | null {
  try {
    const processRef = globalThis as {
      process?: { getBuiltinModule?: (name: string) => unknown };
    };
    const builtin = processRef.process?.getBuiltinModule?.("async_hooks") as
      | { AsyncLocalStorage?: AlsCtor }
      | undefined;
    if (builtin?.AsyncLocalStorage) return builtin.AsyncLocalStorage;
  } catch {
    /* fall through */
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const nodeRequire = require as NodeRequire;
    const { AsyncLocalStorage } = nodeRequire("async_hooks") as {
      AsyncLocalStorage: AlsCtor;
    };
    return AsyncLocalStorage;
  } catch {
    return null;
  }
}

const AlsClass = loadAsyncLocalStorageCtor();
const bridgeAls = AlsClass ? new AlsClass<PersonalFeatureAnalysisBridge>() : null;
let syncFallback: PersonalFeatureAnalysisBridge | null = null;

export function runWithPersonalFeatureAnalysisBridge<T>(
  bridge: PersonalFeatureAnalysisBridge,
  fn: () => T,
): T {
  if (bridgeAls) return bridgeAls.run(bridge, fn);
  const prev = syncFallback;
  syncFallback = bridge;
  try {
    return fn();
  } finally {
    syncFallback = prev;
  }
}

/** Async-safe wrapper — keeps sync fallback installed across awaits (tests). */
export async function runWithPersonalFeatureAnalysisBridgeAsync<T>(
  bridge: PersonalFeatureAnalysisBridge,
  fn: () => Promise<T>,
): Promise<T> {
  if (bridgeAls) return bridgeAls.run(bridge, fn);
  const prev = syncFallback;
  syncFallback = bridge;
  try {
    return await fn();
  } finally {
    syncFallback = prev;
  }
}

export function getPersonalFeatureAnalysisBridge(): PersonalFeatureAnalysisBridge | null {
  return bridgeAls?.getStore() ?? syncFallback;
}

export function artifactToPersonalFeatureSseEvents(input: {
  artifact: QaPersonalFeatureArtifact;
  assistant_message_id: string | null;
}): PersonalFeatureAnalysisSseEvent[] {
  const { artifact, assistant_message_id } = input;
  const base = {
    source_turn_id: artifact.source_turn_id,
    analysis_id: artifact.analysis_id,
    attempt_id: artifact.attempt_id,
    attempt_started_at: null as string | null,
    attempt_seq: null as number | null,
    assistant_message_id,
  };
  if (artifact.status === "available") {
    return [
      {
        type: "personal_analysis_completed",
        ...base,
        status: "available",
        artifact,
        reason: null,
      },
    ];
  }
  if (artifact.status === "none" || artifact.status === "unavailable") {
    return [
      {
        type: "personal_analysis_none",
        ...base,
        status: artifact.status,
        artifact,
        reason: artifact.reason,
      },
    ];
  }
  if (artifact.status === "interrupted") {
    return [
      {
        type: "personal_analysis_interrupted",
        ...base,
        status: "interrupted",
        artifact,
        reason: artifact.reason,
      },
    ];
  }
  return [
    {
      type: "personal_analysis_failed",
      ...base,
      status: "failed",
      artifact,
      reason: artifact.reason,
    },
  ];
}

function detachRequestAbort(state: BridgeState): void {
  state.detached_from_request_abort = true;
  if (state.requestSignal && state.requestAbortHandler) {
    state.requestSignal.removeEventListener("abort", state.requestAbortHandler);
  }
  state.requestAbortHandler = null;
  state.requestSignal = null;
}

/**
 * Create a bridge instance for one SSE / authoritative chat request.
 */
export function createPersonalFeatureAnalysisBridge(): PersonalFeatureAnalysisBridge {
  const state: BridgeState = {
    started: false,
    abandoned: false,
    source_turn_id: null,
    attempt_id: null,
    attempt_started_at: null,
    attempt_seq: null,
    analysis_id: null,
    assistant_message_id: null,
    detached_from_request_abort: false,
    analysisAbort: new AbortController(),
    requestSignal: null,
    requestAbortHandler: null,
    promise: null,
  };

  return {
    started: () => state.started,
    getPendingSseFields: () => ({
      source_turn_id: state.source_turn_id,
      attempt_id: state.attempt_id,
      attempt_started_at: state.attempt_started_at,
      attempt_seq: state.attempt_seq,
      assistant_message_id: state.assistant_message_id,
      analysis_id: state.analysis_id,
    }),
    beginParallel: (input) => {
      if (state.started || state.abandoned) return;
      state.started = true;
      state.source_turn_id = input.source_turn_id?.trim() || null;
      const attempt_started_at = new Date().toISOString();
      const attempt_id = `attempt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      state.attempt_id = attempt_id;
      state.attempt_started_at = attempt_started_at;
      state.attempt_seq = 1;

      const requestSignal = input.signal ?? null;
      state.requestSignal = requestSignal;
      if (requestSignal) {
        const onAbort = () => {
          if (state.detached_from_request_abort) return;
          if (!state.analysisAbort.signal.aborted) {
            state.analysisAbort.abort();
          }
        };
        state.requestAbortHandler = onAbort;
        if (requestSignal.aborted) onAbort();
        else requestSignal.addEventListener("abort", onAbort, { once: true });
      }

      // Fire-and-forget: runs concurrent with Primary generation.
      state.promise = (async () => {
        try {
          const result = await generateQaPersonalFeatureAnalysis({
            session: input.session,
            source_turn_id: state.source_turn_id,
            source_question_id: input.source_question_id,
            attempt_id,
            user_statement: input.user_statement,
            current_question: input.current_question,
            locale: input.locale,
            signal: state.analysisAbort.signal,
            testLunaCaller: input.testLunaCaller,
          });
          state.analysis_id = result.artifact.analysis_id;
          return result;
        } catch (e) {
          if (
            (e instanceof Error && e.name === "AbortError") ||
            state.analysisAbort.signal.aborted
          ) {
            return null;
          }
          throw e;
        }
      })();
    },
    attachAssistantMessageId: (messageId) => {
      state.assistant_message_id = messageId?.trim() || null;
      // Primary succeeded — next-turn send abort must not kill this analysis.
      detachRequestAbort(state);
    },
    abandon: (reason) => {
      void reason;
      state.abandoned = true;
      detachRequestAbort(state);
      if (!state.analysisAbort.signal.aborted) {
        state.analysisAbort.abort();
      }
    },
    drainForSse: async () => {
      if (!state.started) return [];
      if (state.abandoned) return [];
      detachRequestAbort(state);

      if (!state.promise) return [];
      let result: QaPersonalFeatureResult | null;
      try {
        result = await state.promise;
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        return [
          {
            type: "personal_analysis_failed",
            source_turn_id: state.source_turn_id,
            analysis_id: state.analysis_id,
            attempt_id: state.attempt_id,
            attempt_started_at: state.attempt_started_at,
            attempt_seq: state.attempt_seq,
            assistant_message_id: state.assistant_message_id,
            status: "failed",
            artifact: null,
            reason,
          },
        ];
      }
      if (state.abandoned) return [];
      if (!result) {
        return [
          {
            type: "personal_analysis_interrupted",
            source_turn_id: state.source_turn_id,
            analysis_id: state.analysis_id,
            attempt_id: state.attempt_id,
            attempt_started_at: state.attempt_started_at,
            attempt_seq: state.attempt_seq,
            assistant_message_id: state.assistant_message_id,
            status: "interrupted",
            artifact: null,
            reason: "analysis_aborted_or_lost",
          },
        ];
      }
      const events = artifactToPersonalFeatureSseEvents({
        artifact: result.artifact,
        assistant_message_id: state.assistant_message_id,
      });
      return events.map((ev) => ({
        ...ev,
        attempt_started_at: state.attempt_started_at,
        attempt_seq: state.attempt_seq,
      }));
    },
  };
}

/** Kick parallel analysis when a Primary generation is about to start. */
export function kickPersonalFeatureAnalysisParallel(input: {
  session: POJUSessionState;
  source_turn_id?: string | null;
  source_question_id?: string | null;
  user_statement?: string;
  current_question?: string | null;
  locale?: string;
  signal?: AbortSignal;
  /** Intake-control Primary paths pass false — do not start Task B. */
  eligible?: boolean;
  /** Request-scoped lowest-layer PFA substitute; production omits. */
  testLunaCaller?: QaPersonalFeatureLunaCaller;
}): void {
  if (input.eligible === false) return;
  const bridge = getPersonalFeatureAnalysisBridge();
  if (!bridge) return;
  bridge.beginParallel({
    session: input.session,
    source_turn_id: input.source_turn_id,
    source_question_id: input.source_question_id,
    user_statement: input.user_statement,
    current_question: input.current_question,
    locale: input.locale,
    signal: input.signal,
    testLunaCaller: input.testLunaCaller,
  });
}
