/**
 * DI21-E — local IndexedDB side store for per-turn Personal Feature Analysis.
 * Never uploaded to cloud Session / Redis / DB / Inngest.
 */
import { ensurePojuDbReady, getPojuDb } from "@/lib/db/poju-db";
import type { QaPersonalFeatureArtifact } from "@/lib/poju/decision-intake/qa-personal-feature-analysis";
import type { POJUMessage, POJUSessionState } from "@/lib/poju/types";
import { resolveLocalOwnerKey } from "@/lib/storage/local-owner";

export type PersonalFeatureUiStatus =
  | "pending"
  | "available"
  | "none"
  | "unavailable"
  | "failed"
  | "interrupted";

export type PersonalFeatureLocalRecord = {
  /** Composite primary key: session_id|assistant_message_id|analysis_id */
  id: string;
  owner_key: string;
  session_id: string;
  assistant_message_id: string;
  analysis_id: string;
  attempt_id: string;
  source_turn_id: string | null;
  status: PersonalFeatureUiStatus;
  plain_analysis: string;
  basis_text: string;
  basis_text_marked: string;
  source_fields: string[];
  profile_hash: string | null;
  schema_version: string | null;
  locale: string;
  reason: string | null;
  updated_at: string;
};

export const PERSONAL_FEATURE_META_KEYS = [
  "personal_feature_analysis",
  "personal_feature_analysis_id",
  "personal_feature_status",
  "plain_analysis",
  "basis_text",
  "basis_text_marked",
] as const;

export function personalFeatureLocalRecordId(input: {
  session_id: string;
  assistant_message_id: string;
  analysis_id: string;
}): string {
  return `${input.session_id}|${input.assistant_message_id}|${input.analysis_id}`;
}

export function isTerminalPersonalFeatureStatus(
  status: PersonalFeatureUiStatus,
): boolean {
  return (
    status === "available" ||
    status === "none" ||
    status === "unavailable" ||
    status === "failed" ||
    status === "interrupted"
  );
}

export function isCompletedPersonalFeatureStatus(
  status: PersonalFeatureUiStatus,
): boolean {
  return status === "available" || status === "none";
}

/** Prefer newest attempt; never let pending overwrite completed. */
export function shouldAcceptPersonalFeatureLocalWrite(input: {
  incoming: Pick<PersonalFeatureLocalRecord, "status" | "attempt_id" | "updated_at">;
  existing: Pick<PersonalFeatureLocalRecord, "status" | "attempt_id" | "updated_at"> | null;
}): boolean {
  if (!input.existing) return true;
  if (
    isCompletedPersonalFeatureStatus(input.existing.status) &&
    input.incoming.status === "pending"
  ) {
    return false;
  }
  if (
    isCompletedPersonalFeatureStatus(input.existing.status) &&
    !isCompletedPersonalFeatureStatus(input.incoming.status) &&
    input.existing.attempt_id !== input.incoming.attempt_id
  ) {
    // Older racing failed/interrupted must not clobber completed.
    if (input.incoming.updated_at < input.existing.updated_at) return false;
  }
  return true;
}

export function recordFromArtifact(input: {
  artifact: QaPersonalFeatureArtifact;
  assistant_message_id: string;
  owner_key: string;
  status?: PersonalFeatureUiStatus;
}): PersonalFeatureLocalRecord {
  const status = (input.status ?? input.artifact.status) as PersonalFeatureUiStatus;
  return {
    id: personalFeatureLocalRecordId({
      session_id: input.artifact.session_id,
      assistant_message_id: input.assistant_message_id,
      analysis_id: input.artifact.analysis_id,
    }),
    owner_key: input.owner_key,
    session_id: input.artifact.session_id,
    assistant_message_id: input.assistant_message_id,
    analysis_id: input.artifact.analysis_id,
    attempt_id: input.artifact.attempt_id,
    source_turn_id: input.artifact.source_turn_id,
    status,
    plain_analysis: input.artifact.plain_analysis ?? "",
    basis_text: input.artifact.basis_text ?? "",
    basis_text_marked: input.artifact.basis_text_marked ?? "",
    source_fields: Array.isArray(input.artifact.source_fields)
      ? input.artifact.source_fields
      : [],
    profile_hash: input.artifact.profile_hash,
    schema_version: input.artifact.schema_version,
    locale: input.artifact.locale,
    reason: input.artifact.reason,
    updated_at: new Date().toISOString(),
  };
}

export async function upsertPersonalFeatureLocalRecord(
  record: PersonalFeatureLocalRecord,
): Promise<"written" | "skipped"> {
  if (typeof window === "undefined") return "skipped";
  const db = await ensurePojuDbReady();
  const existing = await db.personal_feature_analysis_local.get(record.id);
  if (
    !shouldAcceptPersonalFeatureLocalWrite({
      incoming: record,
      existing: existing ?? null,
    })
  ) {
    return "skipped";
  }
  await db.personal_feature_analysis_local.put(record);
  return "written";
}

export async function listPersonalFeatureLocalBySession(
  sessionId: string,
): Promise<PersonalFeatureLocalRecord[]> {
  if (typeof window === "undefined") return [];
  const ownerKey = await resolveLocalOwnerKey();
  const db = await ensurePojuDbReady();
  const rows = await db.personal_feature_analysis_local
    .where("session_id")
    .equals(sessionId)
    .toArray();
  return rows.filter((r) => r.owner_key === ownerKey);
}

export async function getLatestPersonalFeatureLocalForMessage(input: {
  session_id: string;
  assistant_message_id: string;
}): Promise<PersonalFeatureLocalRecord | null> {
  const rows = await listPersonalFeatureLocalBySession(input.session_id);
  const matches = rows.filter(
    (r) => r.assistant_message_id === input.assistant_message_id,
  );
  if (matches.length === 0) return null;
  matches.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return matches[0] ?? null;
}

/**
 * On refresh / remount: pending with no live SSE task → interrupted.
 */
export async function convertOrphanPendingPersonalFeatureToInterrupted(
  sessionId: string,
): Promise<number> {
  const rows = await listPersonalFeatureLocalBySession(sessionId);
  let n = 0;
  for (const row of rows) {
    if (row.status !== "pending") continue;
    const next: PersonalFeatureLocalRecord = {
      ...row,
      status: "interrupted",
      reason: row.reason ?? "sse_or_page_lifecycle_lost",
      updated_at: new Date().toISOString(),
    };
    await upsertPersonalFeatureLocalRecord(next);
    n += 1;
  }
  return n;
}

/** Index latest record per assistant_message_id for UI. */
export function indexPersonalFeatureLocalByMessage(
  rows: PersonalFeatureLocalRecord[],
): Record<string, PersonalFeatureLocalRecord> {
  const out: Record<string, PersonalFeatureLocalRecord> = {};
  const sorted = [...rows].sort((a, b) => a.updated_at.localeCompare(b.updated_at));
  for (const row of sorted) {
    out[row.assistant_message_id] = row;
  }
  return out;
}

/**
 * Strip analysis bodies / meta from messages before outbound chat posts (F12/F20).
 */
export function stripPersonalFeatureAnalysisFromMessages(
  messages: POJUMessage[],
): POJUMessage[] {
  return messages.map((m) => {
    if (!m.meta) return m;
    const meta = { ...m.meta } as Record<string, unknown>;
    let touched = false;
    for (const key of PERSONAL_FEATURE_META_KEYS) {
      if (key in meta) {
        delete meta[key];
        touched = true;
      }
    }
    // Nested convenience blob
    if (meta.personal_feature && typeof meta.personal_feature === "object") {
      delete meta.personal_feature;
      touched = true;
    }
    if (!touched) return m;
    return { ...m, meta: meta as POJUMessage["meta"] };
  });
}

export function stripPersonalFeatureAnalysisFromSession(
  session: POJUSessionState,
): POJUSessionState {
  return {
    ...session,
    messages: stripPersonalFeatureAnalysisFromMessages(session.messages),
  };
}

/**
 * Optional UI convenience mirror on message meta — must always be stripped outbound.
 */
export function attachPersonalFeatureMetaToMessage(
  message: POJUMessage,
  record: PersonalFeatureLocalRecord,
): POJUMessage {
  return {
    ...message,
    meta: {
      ...message.meta,
      personal_feature_analysis_id: record.analysis_id,
      personal_feature_status: record.status,
      personal_feature: {
        analysis_id: record.analysis_id,
        attempt_id: record.attempt_id,
        status: record.status,
        plain_analysis: record.plain_analysis,
        basis_text: record.basis_text,
        basis_text_marked: record.basis_text_marked,
        reason: record.reason,
      },
    },
  };
}

export function rehydrateSessionMessagesWithPersonalFeatureLocal(
  session: POJUSessionState,
  byMessageId: Record<string, PersonalFeatureLocalRecord>,
): POJUSessionState {
  return {
    ...session,
    messages: session.messages.map((m) => {
      const mid = m.client_id?.trim() || m.timestamp;
      const rec = byMessageId[mid];
      if (!rec || m.role !== "assistant") return m;
      return attachPersonalFeatureMetaToMessage(m, rec);
    }),
  };
}

export function parseArtifactFromUnknown(
  value: unknown,
): QaPersonalFeatureArtifact | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const a = value as Record<string, unknown>;
  if (typeof a.analysis_id !== "string" || typeof a.status !== "string") return null;
  return value as QaPersonalFeatureArtifact;
}

export async function upsertFromSsePersonalAnalysisEvent(input: {
  session_id: string;
  type: string;
  source_turn_id: string | null;
  analysis_id: string | null;
  attempt_id: string | null;
  assistant_message_id: string | null;
  status: string;
  artifact?: unknown;
  reason?: string | null;
}): Promise<PersonalFeatureLocalRecord | null> {
  if (typeof window === "undefined") return null;
  const assistantId = input.assistant_message_id?.trim();
  const analysisId = input.analysis_id?.trim();
  if (!assistantId || !analysisId) return null;

  const ownerKey = await resolveLocalOwnerKey();
  const artifact = parseArtifactFromUnknown(input.artifact);
  const status = (input.status || "failed") as PersonalFeatureUiStatus;

  const record: PersonalFeatureLocalRecord = artifact
    ? recordFromArtifact({
        artifact: { ...artifact, session_id: input.session_id },
        assistant_message_id: assistantId,
        owner_key: ownerKey,
        status,
      })
    : {
        id: personalFeatureLocalRecordId({
          session_id: input.session_id,
          assistant_message_id: assistantId,
          analysis_id: analysisId,
        }),
        owner_key: ownerKey,
        session_id: input.session_id,
        assistant_message_id: assistantId,
        analysis_id: analysisId,
        attempt_id: input.attempt_id?.trim() || "unknown",
        source_turn_id: input.source_turn_id,
        status,
        plain_analysis: "",
        basis_text: "",
        basis_text_marked: "",
        source_fields: [],
        profile_hash: null,
        schema_version: null,
        locale: "en",
        reason: input.reason ?? null,
        updated_at: new Date().toISOString(),
      };

  if (input.type === "personal_analysis_pending") {
    record.status = "pending";
  }

  await upsertPersonalFeatureLocalRecord(record);
  return record;
}

/** @internal — clear table between tests. */
export async function __testOnlyClearPersonalFeatureLocalStore(): Promise<void> {
  const db = getPojuDb();
  if (typeof db.personal_feature_analysis_local?.clear === "function") {
    await db.personal_feature_analysis_local.clear();
  }
}
