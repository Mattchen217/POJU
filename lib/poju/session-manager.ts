import { decryptJson, encryptJson } from "@/lib/crypto";
import { getPojuDb } from "@/lib/db/poju-db";
import { ARCHIVE_UPDATED_EVENT } from "@/lib/archive/runtime-archive";
import { getPojuDeviceId } from "@/lib/poju/client-device-id";
import {
  POJU_SESSION_CORE_TABLES,
  syncSessionCyclesToDb,
  syncSessionCyclesToDbWithDb,
} from "@/lib/poju/cycle-db-sync";
import { createNewCycle, ensureSessionCycles } from "@/lib/poju/cycle-manager";
import { resolveSessionHasProfile } from "@/lib/poju/session-profile";
import { syncPojuSessionVaultArchive } from "@/lib/archive/poju-session-vault";
import { syncPojuSessionReportsToStoredProfiles } from "@/lib/profile/sync-poju-base-analysis";
import { countUserTurns } from "@/lib/poju/summary-readiness";
import { isRowOwnedBy, resolveLocalOwnerKey } from "@/lib/storage/local-owner";
import type { POJUSessionState, PojuV4StateHint } from "@/lib/poju/types";
import type { POJUAgentState } from "@/lib/poju/agent-state";
import type { DecisionContext } from "@/lib/poju/decision-context";
import {
  casWritePOJUSessionFromCandidate,
  createPOJUSessionRecordIfAbsent,
  enqueueLocalAuthorityMirrorWrite,
  mutatePOJUSession,
  resolveRevisionMirror,
  writeLocalAuthorityMirror,
  SessionCasError,
  SESSION_CREATE_EXISTS,
} from "@/lib/poju/session-mutation";
import {
  applyControlPlaneToWorking,
  applyDcToWorking,
  beginPersistTransaction,
  commitPersistTransaction,
  extractDcSessionSlice,
  hydratePersistIdempotencyFromKeys,
  restoreDecisionContextAuthority,
  type CommitPersistResult,
  type ControlPlaneSlice,
  type PersistTransaction,
} from "@/lib/poju/decision-context/persist";
import {
  cloneFormalControlPlane,
  mergeControlPlanePatch,
  mirrorControlPlanePhaseToAgentV2Patch,
  type Phase3ControlPlane,
} from "@/lib/poju/decision-context/control-plane";

const SESSION_SECRET = "pojulife_v4_poju_session"; // legacy encryptJson arg; not a security boundary (local plaintext phase)
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function notifySessionListUpdated(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(ARCHIVE_UPDATED_EVENT));
}

function isLikelyStoredProfileId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id.trim());
}

function deepCloneSession(state: POJUSessionState): POJUSessionState {
  return JSON.parse(JSON.stringify(state)) as POJUSessionState;
}

/**
 * Apply restore authority: persisted DC wins; agent_v2 buffers never overwrite DC.
 * Also hydrates durable idempotency keys into the process registry.
 */
export function applyDecisionContextRestore(state: POJUSessionState): POJUSessionState {
  const restored = restoreDecisionContextAuthority({
    session_id: state.session_id,
    persisted_dc: state.decision_context,
    persisted_versions: state.decision_context_versions,
    persisted_idempotency_keys: state.decision_context_idempotency_keys,
    agent_v2_buffers: state.agent_v2
      ? {
          core_dilemma: state.agent_v2.core_dilemma,
          desired_direction: state.agent_v2.desired_direction,
          breakthrough_core: state.agent_v2.breakthrough_core,
          context_collected: state.context_collected,
        }
      : state.context_collected
        ? { context_collected: state.context_collected }
        : undefined,
  });

  return {
    ...state,
    decision_context: restored.decision_context,
    decision_context_versions: restored.decision_context_versions,
    decision_context_idempotency_keys: restored.decision_context_idempotency_keys,
  };
}

/** Merge DC persist slice + optional agent_v2 control patch into a full session. */
export function mergeDcPersistSliceIntoSession(
  base: POJUSessionState,
  slice: {
    decision_context?: DecisionContext | null;
    decision_context_versions?: DecisionContext[];
    decision_context_idempotency_keys?: string[];
    control_plane?: Phase3ControlPlane | ControlPlaneSlice | unknown;
  },
): POJUSessionState {
  const next = deepCloneSession(base);
  next.decision_context = slice.decision_context;
  if (slice.decision_context_versions !== undefined) {
    next.decision_context_versions = slice.decision_context_versions;
  }
  if (slice.decision_context_idempotency_keys !== undefined) {
    next.decision_context_idempotency_keys = slice.decision_context_idempotency_keys;
  }

  // Formal CP authority (Contract §10). Never restore CP from agent_v2.
  // Accept full formal plane or whitelist patch merged onto existing / defaults.
  if (slice.control_plane !== undefined) {
    const formal = mergeControlPlanePatch(next.control_plane, slice.control_plane);
    next.control_plane = formal;
    const mirror = mirrorControlPlanePhaseToAgentV2Patch(formal);
    const prev = next.agent_v2;
    if (prev) {
      next.agent_v2 = {
        ...prev,
        current_phase: mirror.current_phase,
        investigation_agenda: mirror.investigation_agenda,
      };
    } else {
      next.agent_v2 = {
        current_phase: mirror.current_phase,
        investigation_agenda: mirror.investigation_agenda,
      } as POJUAgentState;
    }
  }

  return next;
}


export async function createPOJUSession(input: {
  payment_id: string;
  original_question: string;
  /** When set, Step 8 can load Step 7 `base_analysis` from this `stored_profiles` row. */
  selected_stored_profile_id?: string | null;
  /** Joint decision: use server-issued pivot session id so pass_ref stays aligned. */
  session_id?: string | null;
}): Promise<string> {
  const db = getPojuDb();
  const deviceId = getPojuDeviceId();
  const ownerKey = await resolveLocalOwnerKey();
  const now = new Date();
  /**
   * DI21-E-FU4 — only adopt a pre-existing *server-issued* id (e.g. Joint).
   * Ordinary creates omit this and adopt the id returned by server init.
   * Never treat client safeRandomUUID() / legacy fallbacks as bearer capabilities.
   */
  const serverIssuedOverride =
    typeof input.session_id === "string" && input.session_id.trim().length >= 8
      ? input.session_id.trim()
      : null;
  // Placeholder until server mint / fetch; never persisted as a client-chosen capability.
  let sessionId = serverIssuedOverride ?? "pending_server_mint";
  const expiresAt = new Date(now.getTime() + THIRTY_DAYS_MS);

  const storedId =
    typeof input.selected_stored_profile_id === "string" && isLikelyStoredProfileId(input.selected_stored_profile_id)
      ? input.selected_stored_profile_id.trim()
      : null;

  const firstCycle = createNewCycle({
    original_question: input.original_question,
    cycle_index: 1,
  });

  let sessionState: POJUSessionState = {
    session_id: sessionId,
    device_id: deviceId,
    original_question: input.original_question.trim(),
    cycles: [firstCycle],
    active_cycle_id: firstCycle.cycle_id,
    shared_context: {},
    messages: [],
    context_collected: {},
    has_profile: Boolean(storedId),
    birth_submitted_in_session: false,
    profile_skipped: false,
    selected_stored_profile_id: storedId,
    dyad_offer_status: "none",
    partner_profile_id: null,
    partner_bazi: undefined,
    dyad_compat_summary: null,
    pivot_chart_path: null,
    charts_locked_at: null,
    dyad_matrix_pack: null,
    actions: [],
    main_delivery_done: false,
    main_delivery: null,
    tokens_used: 0,
    abuse_metrics: {
      long_input_count: 0,
      jailbreak_attempts: 0,
      duplicate_attempts: 0,
    },
    created_at: now.toISOString(),
    last_interaction_at: now.toISOString(),
    expires_at: expiresAt.toISOString(),
    unlock_status: "preview",
    generation_task_contexts: [],
    generation_registry: [],
    generation_operation_bindings: [],
    confirmation_events: [],
    opening_anchors: [],
    opening_confirm_history: [],
  };

  // Phase 3 S1 W1 — create-if-absent; dual revision init 0; never overwrite.
  sessionState.session_revision = 0;
  sessionState.dc_write_revision = 0;

  // M9: a new Session must first obtain the server-authoritative record.
  // Node / tests initialize in-process (no HTTP). The real browser fetches
  // /api/poju/session. webpackIgnore keeps the server store out of the client bundle.
  const isNodeRuntime = typeof process !== "undefined" && Boolean(process.versions?.node);
  const isBrowserDocument = typeof document !== "undefined";
  if (isNodeRuntime && !isBrowserDocument) {
    // Client pages import this module; webpackIgnore keeps lifecycle →
    // ledger-store → node:crypto out of the browser graph. Production browser
    // create uses the branch below (HTTP /api/poju/session). Node/tests use
    // this in-process path; do not remove webpackIgnore without a server-only
    // split or the marketing archive page build pulls node:crypto.
    const {
      initializeAuthoritativeSession,
      requireAuthoritativeSession,
      toAuthoritativeEnvelope,
    } = await import(
      /* webpackIgnore: true */
      "@/lib/poju/session-authority/lifecycle"
    );
    // FU4: Joint override = fetch server-issued record; ordinary create = server mint.
    const record = serverIssuedOverride
      ? await requireAuthoritativeSession(serverIssuedOverride)
      : await initializeAuthoritativeSession({
          original_question: input.original_question.trim(),
          device_id: deviceId,
          selected_stored_profile_id: storedId,
        });
    const envelope = toAuthoritativeEnvelope(record);
    sessionState = {
      ...sessionState,
      ...envelope.session,
      session_id: envelope.session_id,
      // Keep local cycle bootstrap; durable shell is privacy-redacted.
      cycles: sessionState.cycles,
      active_cycle_id: sessionState.active_cycle_id,
      original_question:
        sessionState.original_question || envelope.session.original_question,
      device_id: sessionState.device_id || envelope.session.device_id,
      selected_stored_profile_id:
        sessionState.selected_stored_profile_id ??
        envelope.session.selected_stored_profile_id,
      has_profile: sessionState.has_profile,
    };
    sessionId = envelope.session_id;
    sessionState.session_revision = envelope.revision;
    sessionState.expires_at = envelope.expires_at;
  } else if (typeof window !== "undefined") {
    const {
      initializeServerSessionFromClient,
      fetchAuthoritativeSessionFromClient,
    } = await import("@/lib/poju/session-authority/client");
    const envelope = serverIssuedOverride
      ? await fetchAuthoritativeSessionFromClient(serverIssuedOverride)
      : await initializeServerSessionFromClient({
          // Omit client id — server mints bearer capability.
          session_id: null,
          original_question: input.original_question.trim(),
          device_id: deviceId,
          selected_stored_profile_id: storedId,
        });
    sessionState = {
      ...sessionState,
      ...envelope.session,
      session_id: envelope.session_id,
      cycles: sessionState.cycles,
      active_cycle_id: sessionState.active_cycle_id,
      original_question:
        sessionState.original_question || envelope.session.original_question,
      device_id: sessionState.device_id || envelope.session.device_id,
      selected_stored_profile_id:
        sessionState.selected_stored_profile_id ??
        envelope.session.selected_stored_profile_id,
      has_profile: sessionState.has_profile,
    };
    sessionId = envelope.session_id;
    sessionState.session_revision = envelope.revision;
    sessionState.expires_at = envelope.expires_at;
  }
  const { created } = await createPOJUSessionRecordIfAbsent({
    session_id: sessionId,
    device_id: deviceId,
    owner_key: ownerKey,
    state: sessionState,
    payment_id: input.payment_id,
    payment_processor: "dodopayments",
    status: "active",
    current_state_hint: "opening",
  });
  if (!created) {
    throw new SessionCasError(
      SESSION_CREATE_EXISTS,
      `createPOJUSession refused overwrite of existing session_id=${sessionId}`,
    );
  }

  await syncSessionCyclesToDb(sessionState);

  // Vault archive uses browser IndexedDB — skip on server invoke.
  if (typeof window !== "undefined") {
    try {
      await syncPojuSessionVaultArchive(sessionState);
    } catch (e) {
      console.error("[poju] Initial archive vault sync failed:", e);
      notifySessionListUpdated();
    }
  }

  return sessionId;
}

export async function loadPOJUSession(sessionId: string): Promise<POJUSessionState | null> {
  const db = getPojuDb();
  const ownerKey = await resolveLocalOwnerKey();
  const row = await db.pojuSessionRecords.get(sessionId);
  if (!row || !isRowOwnedBy(row, ownerKey)) return null;
  let raw: POJUSessionState;
  try {
    raw = await decryptJson<POJUSessionState>(SESSION_SECRET, {
      iv: row.iv,
      cipher: row.encrypted_data,
    });
  } catch {
    // Pure decrypt/crypto failures may still look like "not found".
    return null;
  }
  // Phase 3 S1.1 / GI-04 — after decrypt, enforce row/blob revision mirror.
  // Mismatch / one-sided / illegal type → throw SessionCasError(REVISION_MIRROR_MISMATCH).
  // Must NOT return silent null (Contract §3.4 / §7.5 step 3 on read).
  resolveRevisionMirror(row, raw);
  const withCycles = ensureSessionCycles(raw);
  // Phase 3 S2 — hydrate Generation arrays (Contract §3.2 defaults).
  if (!Array.isArray(withCycles.generation_task_contexts)) withCycles.generation_task_contexts = [];
  if (!Array.isArray(withCycles.generation_registry)) withCycles.generation_registry = [];
  if (!Array.isArray(withCycles.generation_operation_bindings)) {
    withCycles.generation_operation_bindings = [];
  }
  // Phase 3 S3 — hydrate Confirmation / Opening Anchor stores (Contract §11–§12).
  if (!Array.isArray(withCycles.confirmation_events)) withCycles.confirmation_events = [];
  if (!Array.isArray(withCycles.opening_anchors)) withCycles.opening_anchors = [];
  if (!Array.isArray(withCycles.opening_confirm_history)) {
    withCycles.opening_confirm_history = [];
  }
  if (withCycles.control_plane !== undefined && withCycles.control_plane !== null) {
    withCycles.control_plane = cloneFormalControlPlane(withCycles.control_plane);
  }

  // Phase 2 C1 restore: DC is authority; hydrate durable idempotency keys.
  // Formal CP is NOT restored from agent_v2 (Contract §10.1).
  return applyDecisionContextRestore(withCycles);
}

/**
 * C1 core persist: encrypted session blob + cycle index only.
 * Archive / profile sync are intentionally NOT here (post-commit side effects).
 */
export async function savePOJUSessionCore(
  state: POJUSessionState,
  opts?: { dc_ledger_idempotency_key?: string },
): Promise<void> {
  // Phase 3 S1 W2 — thin wrapper over unified CAS (Contract §7.4–7.5).
  // Prefer mutatePOJUSession for concurrent-safe patches; this bridge keeps
  // legacy whole-state callers on the single encrypted_data write path.
  await casWritePOJUSessionFromCandidate(state, {
    bump_dc: "auto",
    ...(opts?.dc_ledger_idempotency_key
      ? { dc_ledger_idempotency_key: opts.dc_ledger_idempotency_key }
      : {}),
  });
}

/**
 * Post-commit side effects. Failures must NOT roll back an already-committed
 * core session blob (C1 / v1.3 Archive·Profile rule).
 */
export async function runPOJUSessionPostCommitSideEffects(state: POJUSessionState): Promise<void> {
  // Vault archive uses browser IndexedDB — skip on server invoke.
  if (typeof window !== "undefined") {
    try {
      await syncPojuSessionVaultArchive(state);
    } catch (e) {
      console.error("[poju] Archive vault sync failed:", e);
      notifySessionListUpdated();
    }
  }

  try {
    await syncPojuSessionReportsToStoredProfiles(state);
  } catch (e) {
    console.error("[poju] base analysis profile sync failed:", e);
  }
}

/**
 * Full save = core commit then post-commit side effects.
 * Side-effect failures do not throw (core already committed).
 */
export async function savePOJUSession(state: POJUSessionState): Promise<void> {
  await savePOJUSessionCore(state);
  await runPOJUSessionPostCommitSideEffects(state);
}

/**
 * Persist a server-committed authoritative Session into the local mirror.
 * Exact revisions are kept (no local CAS bump / no ledger re-append).
 *
 * DI21-D-FU3: the per-session queue covers mirror write AND post-commit side
 * effects (Vault Archive / profile sync). Queue releases only after side
 * effects finish, so a stale Archive upsert cannot land after a newer
 * revision's Archive. Callers must not nest another enqueue for the same
 * session_id inside this lifecycle (`writeLocalAuthorityMirror` uses
 * `alreadyQueued: true`). Primary/UI unlock still fires without awaiting this.
 */
export async function mirrorAuthoritativeSessionLocally(
  state: POJUSessionState,
): Promise<POJUSessionState> {
  const sessionId = state.session_id;
  return enqueueLocalAuthorityMirrorWrite(sessionId, async () => {
    const mirrored = await writeLocalAuthorityMirror(state, { alreadyQueued: true });
    // DI21-D-FU2: stale-revision skips must not run post-commit side effects
    // (would re-apply older turn effects after a newer mirror won).
    if (mirrored.written) {
      await runPOJUSessionPostCommitSideEffects(mirrored.state);
    }
    return mirrored.state;
  });
}

/**
 * Local UI / preview writes (welcome, unlock flags, pending question paint).
 * Keeps the exact authority `session_revision` — does NOT CAS-bump.
 * Bumping here desyncs IndexedDB from the server (client N, server 0) and
 * makes the first `/api/poju/chat` fail with session_revision_conflict.
 */
export async function savePOJUSessionLocalMirror(state: POJUSessionState): Promise<void> {
  const session_revision =
    typeof state.session_revision === "number" && Number.isFinite(state.session_revision)
      ? state.session_revision
      : 0;
  const dc_write_revision =
    typeof state.dc_write_revision === "number" && Number.isFinite(state.dc_write_revision)
      ? state.dc_write_revision
      : 0;
  await writeLocalAuthorityMirror({
    ...state,
    session_revision,
    dc_write_revision,
  });
}

export {
  shouldAcceptLocalAuthorityMirrorRevision,
  enqueueLocalAuthorityMirrorWrite,
  __testOnlySetLocalAuthorityMirrorHook,
} from "@/lib/poju/session-mutation";

export interface CommitDecisionContextChangeInput {
  session: POJUSessionState;
  idempotency_key: string;
  /** Mutate DC (+ optional versions) on the working transaction. */
  apply: (tx: PersistTransaction) => void;
  /** Extra control-plane fields merged after `apply` (phase etc.). */
  control_plane_patch?: ControlPlaneSlice;
  require_control_plane?: boolean;
  now?: string;
  /**
   * Injected core writer for tests. Defaults to savePOJUSessionCore.
   * Must persist the full session (including DC fields + durable keys).
   */
  writeCore?: (state: POJUSessionState) => Promise<void>;
  /**
   * Injected post-commit side effects. Defaults to runPOJUSessionPostCommitSideEffects.
   * Failures here must not mark the DC op as rolled back.
   */
  afterCommit?: (state: POJUSessionState) => Promise<void>;
}

export interface CommitDecisionContextChangeResult {
  session: POJUSessionState;
  committed: boolean;
  rolled_back: boolean;
  idempotent_skip: boolean;
  error?: string;
  /** Underlying DC slice commit result (when a tx was opened). */
  slice?: CommitPersistResult;
}

/**
 * Phase 2 C1 entry: snapshot → DC/control working copy → core blob+cycle persist
 * → adopt memory only on success → post-commit side effects (non-rolling-back).
 *
 * Does NOT wire Opening / Gate / CallA / CallB / Collecting product paths.
 */
export async function commitDecisionContextChange(
  input: CommitDecisionContextChangeInput,
): Promise<CommitDecisionContextChangeResult> {
  const memorySnapshot = deepCloneSession(input.session);
  hydratePersistIdempotencyFromKeys(
    input.session.session_id,
    input.session.decision_context_idempotency_keys,
  );

  const slice = extractDcSessionSlice(input.session);
  const tx = beginPersistTransaction(slice, {
    idempotency_key: input.idempotency_key,
    now: input.now,
  });

  if (!tx) {
    return {
      session: memorySnapshot,
      committed: false,
      rolled_back: false,
      idempotent_skip: true,
      error: "idempotent_skip",
    };
  }

  try {
    input.apply(tx);
    if (input.control_plane_patch) {
      applyControlPlaneToWorking(tx, input.control_plane_patch);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      session: memorySnapshot,
      committed: false,
      rolled_back: true,
      idempotent_skip: false,
      error: message,
    };
  }

  let workingFull: POJUSessionState = memorySnapshot;

  const writeCore =
    input.writeCore ??
    ((s: POJUSessionState) =>
      savePOJUSessionCore(s, { dc_ledger_idempotency_key: input.idempotency_key }));
  const sliceResult = await commitPersistTransaction(
    tx,
    async (committedSlice) => {
      workingFull = mergeDcPersistSliceIntoSession(memorySnapshot, committedSlice);
      workingFull.last_interaction_at = input.now ?? new Date().toISOString();
      await writeCore(workingFull);
    },
    { require_control_plane: input.require_control_plane },
  );

  if (!sliceResult.committed) {
    return {
      session: memorySnapshot,
      committed: false,
      rolled_back: sliceResult.rolled_back,
      idempotent_skip: sliceResult.error === "idempotent_skip",
      error: sliceResult.error,
      slice: sliceResult,
    };
  }

  // Core succeeded — run post-commit side effects without rolling back memory.
  const afterCommit = input.afterCommit ?? runPOJUSessionPostCommitSideEffects;
  try {
    await afterCommit(workingFull);
  } catch (e) {
    console.error("[poju] DC post-commit side effects failed (core kept):", e);
  }

  return {
    session: workingFull,
    committed: true,
    rolled_back: false,
    idempotent_skip: false,
    slice: sliceResult,
  };
}

/**
 * Helper for UI: core persist first, then confirm memory, then side effects.
 * Use for non-DC session updates that must not leave half-applied UI on IDB failure.
 */
export async function confirmSessionAfterCorePersist(
  state: POJUSessionState,
  adopt: (next: POJUSessionState) => void,
  opts?: {
    writeCore?: (s: POJUSessionState) => Promise<void>;
    afterCommit?: (s: POJUSessionState) => Promise<void>;
  },
): Promise<void> {
  const writeCore = opts?.writeCore ?? savePOJUSessionCore;
  await writeCore(state);
  adopt(state);
  const afterCommit = opts?.afterCommit ?? runPOJUSessionPostCommitSideEffects;
  void afterCommit(state).catch((e) => {
    console.error("[poju] post-commit side effects failed (core kept):", e);
  });
}

export async function getActivePOJUSessionsByDevice(deviceId: string) {
  const db = getPojuDb();
  const ownerKey = await resolveLocalOwnerKey();
  return db.pojuSessionRecords
    .where("owner_key")
    .equals(ownerKey)
    .and((s) => s.status === "active" && s.device_id === deviceId)
    .toArray();
}

function getCurrentStateHint(state: POJUSessionState): PojuV4StateHint {
  if (state.main_delivery_done) return "tracking";
  const phase = state.agent_v2?.current_phase;
  if (phase === "awaiting_confirmation") return "analyzing";
  if (phase === "awaiting_understanding_confirm") return "opening";
  if (phase === "opening") return "opening";
  if (state.messages.length === 0) return "opening";
  if (resolveSessionHasProfile(state)) return "collecting_context";
  return "collecting_context";
}

/**
 * Extend active session by 30 days after a paid renewal.
 *
 * Phase 3 C1 — unified Session CAS write: blob expires_at / last_interaction_at
 * and row renewals share one Dexie update inside casWritePOJUSession (via
 * mutatePOJUSession.append_renewal). Not a second write authority.
 *
 * Failure modes (honest atomicity claim):
 * - Encrypt fail before txn → neither blob nor renewals change.
 * - Mid-txn abort (e.g. cycle index) → Dexie rolls back blob + renewals together.
 * - Legacy split residue: same payment_id is idempotent; missing renewals with
 *   already-extended blob still appends renewals (mutate no-op gate).
 */
export async function extendPOJUV4Session(
  sessionId: string,
  paymentId: string,
  /**
   * Test-only injects forwarded to mutatePOJUSession (P3-136/137).
   * Production callers omit this.
   */
  opts?: {
    encrypt?: typeof encryptJson;
    cycleSync?: typeof syncSessionCyclesToDbWithDb;
  },
): Promise<POJUSessionState | null> {
  const db = getPojuDb();
  const ownerKey = await resolveLocalOwnerKey();
  const row = await db.pojuSessionRecords.get(sessionId);
  const state = await loadPOJUSession(sessionId);
  if (!row || !state || row.status !== "active") return null;
  if (!isRowOwnedBy(row, ownerKey)) return null;
  if (getPojuDeviceId() !== state.device_id) return null;
  if (!paymentId.trim()) return null;

  const payId = paymentId.trim();
  // True idempotent: same payment_id already recorded → return current session
  // (do not re-bump expires). Recoverable path still runs when renewals were lost.
  if ((row.renewals ?? []).some((r) => r.payment_id === payId)) {
    return state;
  }

  const now = new Date();
  const exp = new Date(now.getTime() + THIRTY_DAYS_MS);
  const nowIso = now.toISOString();
  const expIso = exp.toISOString();

  const result = await mutatePOJUSession(
    sessionId,
    {
      operation_id: `extend_paid_${payId}`,
      kind: "session_patch",
      bump_dc: false,
      append_renewal: {
        extended_at: now,
        reason: "paid_extension",
        payment_id: payId,
      },
      apply: (latest) => ({
        ...latest,
        expires_at: expIso,
        last_interaction_at: nowIso,
      }),
    },
    {
      ...(opts?.encrypt ? { encrypt: opts.encrypt } : {}),
      ...(opts?.cycleSync ? { cycleSync: opts.cycleSync } : {}),
    },
  );

  // Post-commit side effects (archive/profile) — same rule as savePOJUSession:
  // failures must not roll back the already-committed core CAS write.
  await runPOJUSessionPostCommitSideEffects(result.state);
  return result.state;
}

export async function listPOJUV4SessionRowsForDevice(deviceId: string) {
  const db = getPojuDb();
  const ownerKey = await resolveLocalOwnerKey();
  return db.pojuSessionRecords
    .where("owner_key")
    .equals(ownerKey)
    .and((s) => s.device_id === deviceId)
    .toArray();
}

export async function getPOJUSessionRecord(sessionId: string) {
  if (typeof window === "undefined") return undefined;
  const ownerKey = await resolveLocalOwnerKey();
  const row = await getPojuDb().pojuSessionRecords.get(sessionId);
  if (!row || !isRowOwnedBy(row, ownerKey)) return undefined;
  return row;
}

/** Remove unused session row from this device (e.g. after refund). */
export async function deletePOJUSession(sessionId: string): Promise<void> {
  if (typeof window === "undefined") return;
  const db = getPojuDb();
  const ownerKey = await resolveLocalOwnerKey();
  const row = await db.pojuSessionRecords.get(sessionId);
  if (!row) return;
  if (!isRowOwnedBy(row, ownerKey)) return;
  if (getPojuDeviceId() !== row.device_id) return;
  await db.pojuSessionRecords.delete(sessionId);
}


export async function restoreAuthoritativePOJUSession(
  sessionId: string,
): Promise<import("@/lib/poju/session-authority/mirror").AuthoritativeMirrorResult> {
  const { restoreAuthoritativeSessionFromClient } = await import(
    "@/lib/poju/session-authority/client"
  );
  return restoreAuthoritativeSessionFromClient({
    sessionId,
    loadLocal: loadPOJUSession,
    // Exact server revision. savePOJUSession would CAS-bump the local mirror
    // (client N, server 0) and the next chat turn 409s before the model runs.
    saveLocal: savePOJUSessionLocalMirror,
  });
}

// Re-export apply helpers so Call sites can use one module for DC session commits.
export { applyDcToWorking, applyControlPlaneToWorking };

// Phase 3 S1 — unified Session CAS / Mutation API
export {
  mutatePOJUSession,
  casWritePOJUSession,
  applyMessageAppend,
  SessionCasError,
  REVISION_MIRROR_MISMATCH,
  SESSION_CAS_CONFLICT,
  MESSAGE_CLIENT_ID_CONFLICT,
} from "@/lib/poju/session-mutation";
