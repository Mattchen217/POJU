import { buildMatrixPayloadFromProfile, type PojuMatrixPayload } from "@/lib/poju/build-matrix-payload";
import { createInitialAgentState } from "@/lib/poju/agent-state";
import { resolveSessionHasProfile, withSessionProfileFlags } from "@/lib/poju/session-profile";
import type { POJUMessage, POJUSessionState } from "@/lib/poju/types";
import { getStoredProfile } from "@/lib/profile/stored-profiles-service";

export function getUnlockStatus(session: POJUSessionState): "preview" | "unlocked" {
  if (session.unlock_status === "unlocked") return "unlocked";
  if (session.unlock_status === "preview") return "preview";
  if (session.agent_v2?.has_base_analysis) return "unlocked";
  if (resolveSessionHasProfile(session)) return "preview";
  return "unlocked";
}

export function isPreviewSession(session: POJUSessionState): boolean {
  return getUnlockStatus(session) === "preview";
}

/**
 * Pass unlock is local-first. Server snapshots often stay `preview` until the
 * unlocked flag is carried into a CAS commit — never let a restore/adopt wipe
 * a paid unlock back to the Pass gate.
 */
export function preserveClientUnlockStatus(
  previous: POJUSessionState | null | undefined,
  next: POJUSessionState,
): POJUSessionState {
  if (!previous || previous.unlock_status !== "unlocked") return next;
  if (next.unlock_status === "unlocked") return next;
  return {
    ...next,
    unlock_status: "unlocked",
    unlock_via: previous.unlock_via ?? next.unlock_via,
  };
}

/**
 * Resync a chat turn after `session_revision_conflict`.
 *
 * Unit A stores only a privacy shell on the server (`selected_stored_profile_id`
 * is null). Replacing the in-memory turn with that shell drops the profile
 * binding while the retry still sends the profile payload, and the server
 * rejects the turn before the model runs. Keep the in-memory session and
 * adopt only the server revision (and expiry).
 */
export function adoptServerRevisionForChatRetry(
  inMemory: POJUSessionState,
  serverRevision: number,
  restoredExpiresAt?: string | null,
): POJUSessionState {
  const revision =
    typeof serverRevision === "number" && Number.isFinite(serverRevision) && serverRevision >= 0
      ? serverRevision
      : 0;
  const expires =
    typeof restoredExpiresAt === "string" && restoredExpiresAt.trim().length > 0
      ? restoredExpiresAt
      : inMemory.expires_at;
  return {
    ...inMemory,
    session_revision: revision,
    expires_at: expires,
  };
}

/** Ensure the in-flight user bubble stays visible while authority retries. */
export function withOptimisticUserTurn(
  session: POJUSessionState,
  userMessage: string,
  clientTurnId: string,
): POJUSessionState {
  const content = userMessage.trim();
  if (!content) return session;
  const already = session.messages.some(
    (m) =>
      m.role === "user" &&
      !m.is_rejected &&
      (m.client_id === clientTurnId || m.content.trim() === content),
  );
  if (already) return session;
  return {
    ...session,
    messages: [
      ...session.messages,
      {
        role: "user" as const,
        content,
        timestamp: new Date().toISOString(),
        client_id: clientTurnId,
      },
    ],
  };
}

export const ENERGY_MATRIX_MESSAGE_CLIENT_ID = "poju-energy-matrix-preview";

/** Assistant bubble that carries the cosmic energy matrix (incl. legacy rows with payload only). */
export function isEnergyMatrixMessage(m: POJUMessage): boolean {
  if (m.meta?.kind === "energy_matrix") return true;
  if (m.meta?.kind === "report" || m.meta?.kind === "paywall" || m.meta?.kind === "welcome") {
    return false;
  }
  return m.role === "assistant" && Boolean(m.meta?.matrix_payload);
}

export function hasPreviewMatrixMessage(session: POJUSessionState): boolean {
  return session.messages.some((m) => isEnergyMatrixMessage(m));
}

/** Keep at most one energy_matrix bubble — by kind or matrix_payload. */
export function dedupePreviewMatrixMessages(session: POJUSessionState): POJUSessionState {
  const indices = session.messages
    .map((m, i) => (isEnergyMatrixMessage(m) ? i : -1))
    .filter((i) => i >= 0);
  if (indices.length <= 1) return session;
  const keepIdx = indices[0]!;
  const keepPayload =
    session.messages[keepIdx]?.meta?.matrix_payload ?? session.matrix_payload ?? undefined;
  return {
    ...session,
    matrix_payload: keepPayload ?? session.matrix_payload,
    messages: session.messages.filter((m, i) => !isEnergyMatrixMessage(m) || i === keepIdx),
  };
}

export function hasPaywallMessage(session: POJUSessionState): boolean {
  return session.messages.some((m) => m.meta?.kind === "paywall");
}

export function createEnergyMatrixMessage(payload: PojuMatrixPayload, _locale: string): POJUMessage {
  return {
    role: "assistant",
    content: "",
    client_id: ENERGY_MATRIX_MESSAGE_CLIENT_ID,
    timestamp: new Date().toISOString(),
    meta: {
      kind: "energy_matrix",
      matrix_payload: payload,
    },
  };
}

/** Idempotent: one matrix bubble per session (update payload if already present). */
export function upsertEnergyMatrixMessage(
  messages: POJUMessage[],
  payload: PojuMatrixPayload,
  locale: string,
): POJUMessage[] {
  const matrixIdx = messages.findIndex((m) => isEnergyMatrixMessage(m));
  const fresh = createEnergyMatrixMessage(payload, locale);
  if (matrixIdx < 0) {
    return [...messages, fresh];
  }
  const existing = messages[matrixIdx]!;
  return messages.map((m, i) =>
    i === matrixIdx
      ? {
          ...fresh,
          timestamp: existing.timestamp,
          client_id: existing.client_id ?? fresh.client_id,
          meta: { ...fresh.meta, matrix_payload: payload },
        }
      : m,
  );
}

export function createPaywallMessage(): POJUMessage {
  return {
    role: "assistant",
    content: "",
    timestamp: new Date().toISOString(),
    meta: { kind: "paywall" },
  };
}

/** Joint: PASS tip under welcome + retry CTA (no LLM). */
export function createJointPassGateMessage(content: string): POJUMessage {
  return {
    role: "assistant",
    content,
    timestamp: new Date().toISOString(),
    client_id: `joint-pass-gate-${Date.now()}`,
    meta: { kind: "joint_pass_gate" },
  };
}

export function createReportMessage(input: {
  reportText: string;
  profileId: string;
}): POJUMessage {
  return {
    role: "assistant",
    content: input.reportText,
    timestamp: new Date().toISOString(),
    meta: {
      kind: "report",
      report_text: input.reportText,
      report_profile_id: input.profileId,
    },
  };
}

/** Bind profile + preview fields on session (prepare → chat path). */
export async function bindPreviewProfileToSession(
  session: POJUSessionState,
  profileId: string,
  locale = "en",
): Promise<POJUSessionState> {
  const stored = await getStoredProfile(profileId);
  if (!stored?.user_profile) {
    throw new Error("Profile not found");
  }

  const matrix_payload = buildMatrixPayloadFromProfile(profileId, stored.user_profile, {
    display_name: stored.user_profile.birth.birth_location?.name,
    locale,
  });

  const agentBase =
    session.agent_v2 ??
    createInitialAgentState({
      original_question: session.original_question,
      selected_profile_id: profileId,
    });

  return withSessionProfileFlags(
    {
      ...session,
      selected_stored_profile_id: profileId,
      profile_skipped: false,
      unlock_status: "preview",
      matrix_payload,
      agent_v2: {
        ...agentBase,
        selected_profile_id: profileId,
        profile_skipped: false,
        has_base_analysis: false,
        current_phase: "opening",
      },
    },
    { selected_stored_profile_id: profileId },
  );
}

export const POJU_PENDING_UNLOCK_SESSION_KEY = "poju_pending_unlock_session_id";
/** Unlock payment originated from workspace `/app` — return there after pay. */
export const POJU_UNLOCK_SURFACE_KEY = "poju_unlock_surface";
export const POJU_UNLOCK_SURFACE_WORKSPACE = "workspace";
/** After Stripe return to `/app`, resume center unlock ritual for this session. */
export const POJU_WORKSPACE_UNLOCK_RITUAL_KEY = "poju_workspace_unlock_ritual";
/** @deprecated Unlock now routes through `/preparing?unlock=1` instead of in-chat overlay. */
export const POJU_RUN_UNLOCK_FLAG = "poju_run_unlock";
/** After unlock bazi prep, chat auto-sends the intercepted user question. */
export const POJU_RELEASE_PENDING_QUESTION_FLAG = "poju_release_pending_question";
/** Bumps so a new joint PASS tip can re-trigger release even for the same session_id. */
export const POJU_RELEASE_PENDING_GEN_KEY = "poju_release_pending_gen";

export function markReleasePendingQuestion(sessionId: string): void {
  if (typeof window === "undefined") return;
  const id = sessionId.trim();
  if (!id) return;
  try {
    sessionStorage.setItem(POJU_RELEASE_PENDING_QUESTION_FLAG, id);
    sessionStorage.setItem(POJU_RELEASE_PENDING_GEN_KEY, `${id}::${Date.now()}`);
  } catch {
    /* private mode */
  }
}

export function readReleasePendingGen(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return sessionStorage.getItem(POJU_RELEASE_PENDING_GEN_KEY);
  } catch {
    return null;
  }
}

export function needsUnlockBaziPreparation(session: POJUSessionState): boolean {
  if (session.unlock_status !== "unlocked") return false;
  if (session.messages.some((m) => m.meta?.kind === "report")) return false;
  return Boolean(session.pending_question?.trim() || session.original_question?.trim());
}
