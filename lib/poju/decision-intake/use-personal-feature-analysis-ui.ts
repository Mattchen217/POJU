/**
 * DI21-E / FU1 — client helpers for Personal Feature Analysis UI state.
 * Kept free of React imports so unit tests can exercise merge/strip without JSX.
 */
import type { PersonalFeatureLocalRecord } from "@/lib/poju/decision-intake/personal-feature-analysis-local-store";
import {
  convertOrphanPendingPersonalFeatureToInterrupted,
  indexPersonalFeatureLocalByMessage,
  listPersonalFeatureLocalBySession,
  upsertFromSsePersonalAnalysisEvent,
} from "@/lib/poju/decision-intake/personal-feature-analysis-local-store";

export async function loadPersonalFeatureUiIndexForSession(
  sessionId: string,
  opts?: { liveAssistantMessageIds?: ReadonlySet<string> | null },
): Promise<Record<string, PersonalFeatureLocalRecord>> {
  await convertOrphanPendingPersonalFeatureToInterrupted(sessionId, {
    liveAssistantMessageIds: opts?.liveAssistantMessageIds ?? null,
  });
  const rows = await listPersonalFeatureLocalBySession(sessionId);
  return indexPersonalFeatureLocalByMessage(rows);
}

export async function applyPersonalFeatureSseEventToLocalStore(input: {
  session_id: string;
  type: string;
  source_turn_id: string | null;
  analysis_id: string | null;
  attempt_id: string | null;
  attempt_started_at?: string | null;
  attempt_seq?: number | null;
  assistant_message_id: string | null;
  status: string;
  artifact?: unknown;
  reason?: string | null;
}): Promise<Record<string, PersonalFeatureLocalRecord>> {
  await upsertFromSsePersonalAnalysisEvent(input);
  const rows = await listPersonalFeatureLocalBySession(input.session_id);
  return indexPersonalFeatureLocalByMessage(rows);
}

/**
 * After authoritative Session apply: keep local analysis index (F19).
 * Returns the same index (cloud snapshot never owns these rows).
 */
export async function remergePersonalFeatureUiAfterAuthoritativeSession(input: {
  session_id: string;
}): Promise<Record<string, PersonalFeatureLocalRecord>> {
  const rows = await listPersonalFeatureLocalBySession(input.session_id);
  return indexPersonalFeatureLocalByMessage(rows);
}
