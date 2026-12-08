/**
 * Backfill stored_profiles.base_analysis from POJU session report messages.
 * POJU chat persists the report on the session; Glyph/Syncro read stored_profiles.
 *
 * DI21-D-FU4 — first-write is profile_id-scoped (not session_id):
 * in-page queue covers check→save; IndexedDB has_base_analysis CAS covers multi-tab.
 */
import { buildStreamLocalDataFromProfile } from "@/lib/base-analysis/build-stream-local-data";
import { getPojuDb } from "@/lib/db/poju-db";
import { loadPOJUSession } from "@/lib/poju/session-manager";
import type { POJUSessionState } from "@/lib/poju/types";
import {
  getStoredProfile,
  profileHasBaseAnalysis,
  trySaveBaseAnalysisFromStreamFirstWrite,
} from "@/lib/profile/stored-profiles-service";
import { resolveLocalOwnerKey } from "@/lib/storage/local-owner";

function reportTextFromSession(session: POJUSessionState): Array<{ profileId: string; text: string }> {
  const out: Array<{ profileId: string; text: string }> = [];
  const fallbackProfileId = session.selected_stored_profile_id?.trim() ?? "";

  for (const m of session.messages) {
    if (m.meta?.kind !== "report") continue;
    const profileId = (m.meta.report_profile_id ?? fallbackProfileId).trim();
    const text = (m.meta.report_text ?? m.content).trim();
    if (!profileId || text.length < 80) continue;
    out.push({ profileId, text });
  }

  return out;
}

/** Per-profile_id serial queue — all backfill entry points must share this. */
const profileBackfillQueues = new Map<string, Promise<unknown>>();

export function enqueueProfileBackfill<T>(
  profileId: string,
  task: () => Promise<T>,
): Promise<T> {
  const key = profileId.trim();
  const prev = profileBackfillQueues.get(key) ?? Promise.resolve();
  const next = prev.then(task, task);
  profileBackfillQueues.set(
    key,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

/** @internal Test hook — pause after empty check, before first-write save. */
let profileBackfillTestHook: {
  beforeSave?: (input: { profile_id: string }) => Promise<void>;
} | null = null;

export function __testOnlySetProfileBackfillHook(
  hook: {
    beforeSave?: (input: { profile_id: string }) => Promise<void>;
  } | null,
): void {
  profileBackfillTestHook = hook;
}

/** Write a POJU chat report into stored_profiles when the profile row is missing analysis. */
export async function backfillBaseAnalysisFromReportText(input: {
  profile_id: string;
  display_text: string;
  locale?: string;
}): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const profileId = input.profile_id.trim();
  const displayText = input.display_text.trim();
  if (!profileId || displayText.length < 80) return false;

  return enqueueProfileBackfill(profileId, async () => {
    if (await profileHasBaseAnalysis(profileId)) return false;

    await profileBackfillTestHook?.beforeSave?.({ profile_id: profileId });

    // Re-check after pause / after earlier queue task — first-write must still hold.
    if (await profileHasBaseAnalysis(profileId)) return false;

    const data = await getStoredProfile(profileId);
    if (!data?.user_profile) return false;

    const local = buildStreamLocalDataFromProfile(data.user_profile, {
      output_language: input.locale?.startsWith("zh") ? "zh" : "en",
    });

    const written = await trySaveBaseAnalysisFromStreamFirstWrite({
      profile_id: profileId,
      display_text: displayText,
      structured: local.structured,
      meta: {
        source: "poju_report_backfill",
        // Provenance for first-write races (Layer-1 keeps this even if narrative gate fails).
        report_fingerprint: displayText.slice(0, 48),
      },
      locale: input.locale ?? "en",
      generated_at: new Date().toISOString(),
    });

    if (written) {
      console.info("[sync-poju-base-analysis] backfilled profile", profileId);
    }
    return written;
  });
}

/** Scan current-owner POJU sessions and sync any report messages into stored_profiles. */
export async function syncPojuReportMessagesToStoredProfiles(): Promise<number> {
  if (typeof window === "undefined") return 0;

  const ownerKey = await resolveLocalOwnerKey();
  const rows = await getPojuDb().pojuSessionRecords.where("owner_key").equals(ownerKey).toArray();
  let synced = 0;

  for (const row of rows) {
    const session = await loadPOJUSession(row.session_id);
    if (!session) continue;

    for (const { profileId, text } of reportTextFromSession(session)) {
      try {
        const ok = await backfillBaseAnalysisFromReportText({
          profile_id: profileId,
          display_text: text,
          locale: session.matrix_payload?.display?.narrative_locale,
        });
        if (ok) synced += 1;
      } catch (e) {
        console.warn("[sync-poju-base-analysis] backfill failed:", profileId, e);
      }
    }
  }

  return synced;
}

/** Sync report messages from a single POJU session (call after save). */
export async function syncPojuSessionReportsToStoredProfiles(session: POJUSessionState): Promise<void> {
  for (const { profileId, text } of reportTextFromSession(session)) {
    try {
      await backfillBaseAnalysisFromReportText({
        profile_id: profileId,
        display_text: text,
        locale: session.matrix_payload?.display?.narrative_locale,
      });
    } catch (e) {
      console.warn("[sync-poju-base-analysis] session backfill failed:", profileId, e);
    }
  }
}
