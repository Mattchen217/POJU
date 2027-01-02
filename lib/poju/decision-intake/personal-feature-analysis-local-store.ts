/**
 * DI21-E / FU1 — local IndexedDB side store for per-turn Personal Feature Analysis.
 * Never uploaded to cloud Session / Redis / DB / Inngest.
 *
 * Record identity = session_id + assistant_message_id + attempt_id (one row per attempt).
 * UI selects the current attempt by attempt_seq / attempt_started_at (not arrival time).
 */
import { ensurePojuDbReady, getPojuDb } from "@/lib/db/poju-db";
import {
  provenanceForKind,
  resolveMessageProvenance,
} from "@/lib/poju/decision-intake/conversation-provenance";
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
  book?: QaPersonalFeatureArtifact["book"];
  /** Composite primary key: session_id|assistant_message_id|attempt_id */
  id: string;
  owner_key: string;
  session_id: string;
  assistant_message_id: string;
  /** Empty string while pending before analysis_id exists. */
  analysis_id: string;
  attempt_id: string;
  /** Server/client mint time for this attempt — ordering authority. */
  attempt_started_at: string;
  /** Monotonic per assistant message; higher wins for UI. */
  attempt_seq: number;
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
  attempt_id: string;
}): string {
  return `${input.session_id}|${input.assistant_message_id}|${input.attempt_id}`;
}

export function isTerminalPersonalFeatureStatus(
  status: PersonalFeatureUiStatus,
): boolean {
  return status !== "pending";
}

export function isCompletedPersonalFeatureStatus(
  status: PersonalFeatureUiStatus,
): boolean {
  return status === "available" || status === "none";
}

export function isSuccessPersonalFeatureStatus(
  status: PersonalFeatureUiStatus,
): boolean {
  return status === "available" || status === "none";
}

/**
 * Same-attempt state machine. Cross-attempt rows are separate ids;
 * UI picks current attempt via attempt_seq — not this helper.
 */
export function shouldAcceptPersonalFeatureLocalWrite(input: {
  incoming: Pick<
    PersonalFeatureLocalRecord,
    "status" | "attempt_id" | "attempt_seq" | "attempt_started_at" | "updated_at"
  >;
  existing: Pick<
    PersonalFeatureLocalRecord,
    "status" | "attempt_id" | "attempt_seq" | "attempt_started_at" | "updated_at"
  > | null;
}): boolean {
  if (!input.existing) return true;
  // Defense: id should already match attempt; if not, reject clobber.
  if (input.existing.attempt_id !== input.incoming.attempt_id) return false;

  const existingTerminal = isTerminalPersonalFeatureStatus(input.existing.status);
  const incomingPending = input.incoming.status === "pending";

  if (existingTerminal && incomingPending) return false;
  if (
    isSuccessPersonalFeatureStatus(input.existing.status) &&
    !isSuccessPersonalFeatureStatus(input.incoming.status)
  ) {
    return false;
  }
  if (
    existingTerminal &&
    isTerminalPersonalFeatureStatus(input.incoming.status) &&
    !isSuccessPersonalFeatureStatus(input.incoming.status) &&
    isSuccessPersonalFeatureStatus(input.existing.status) === false &&
    input.existing.status !== input.incoming.status
  ) {
    // failed/interrupted stay; do not flip between failure terminals via late race.
    if (
      (input.existing.status === "failed" ||
        input.existing.status === "interrupted" ||
        input.existing.status === "unavailable") &&
      (input.incoming.status === "failed" ||
        input.incoming.status === "interrupted" ||
        input.incoming.status === "unavailable") &&
      input.existing.status !== input.incoming.status
    ) {
      return false;
    }
  }
  return true;
}

/** Compare attempts for UI currency — seq first, then started_at. */
export function comparePersonalFeatureAttemptCurrency(
  a: Pick<PersonalFeatureLocalRecord, "attempt_seq" | "attempt_started_at">,
  b: Pick<PersonalFeatureLocalRecord, "attempt_seq" | "attempt_started_at">,
): number {
  if (a.attempt_seq !== b.attempt_seq) return a.attempt_seq - b.attempt_seq;
  return a.attempt_started_at.localeCompare(b.attempt_started_at);
}

export function nextPersonalFeatureAttemptSeq(
  rowsForMessage: PersonalFeatureLocalRecord[],
): number {
  let max = 0;
  for (const row of rowsForMessage) {
    if (row.attempt_seq > max) max = row.attempt_seq;
  }
  return max + 1;
}

export function mintPersonalFeatureAttemptId(): string {
  const c = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (c && typeof c.randomUUID === "function") {
    return `attempt_${c.randomUUID()}`;
  }
  return `attempt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function recordFromArtifact(input: {
  artifact: QaPersonalFeatureArtifact;
  assistant_message_id: string;
  owner_key: string;
  status?: PersonalFeatureUiStatus;
  attempt_started_at?: string;
  attempt_seq?: number;
}): PersonalFeatureLocalRecord {
  const status = (input.status ?? input.artifact.status) as PersonalFeatureUiStatus;
  const attempt_id = input.artifact.attempt_id;
  return {
    id: personalFeatureLocalRecordId({
      session_id: input.artifact.session_id,
      assistant_message_id: input.assistant_message_id,
      attempt_id,
    }),
    owner_key: input.owner_key,
    session_id: input.artifact.session_id,
    assistant_message_id: input.assistant_message_id,
    analysis_id: input.artifact.analysis_id,
    attempt_id,
    attempt_started_at:
      input.attempt_started_at ??
      new Date().toISOString(),
    attempt_seq: input.attempt_seq ?? 1,
    source_turn_id: input.artifact.source_turn_id,
    status,
    ...(status==="available" && input.artifact.book ? {book:input.artifact.book} : {}),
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

/**
 * Atomic read/compare/put inside one IndexedDB rw transaction (same attempt id).
 */
export async function upsertPersonalFeatureLocalRecord(
  record: PersonalFeatureLocalRecord,
): Promise<"written" | "skipped"> {
  if (typeof window === "undefined") return "skipped";
  const db = await ensurePojuDbReady();
  const result = await db.transaction(
    "rw",
    db.personal_feature_analysis_local,
    async () => {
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
      return "written" as const;
    },
  );
  if (result==="written" && record.status==="available") {
    window.dispatchEvent(new Event("pojulife:doc-vault-updated"));
  }
  return result==="written" ? "written" : "skipped";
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
  return rows
    .filter((r) => r.owner_key === ownerKey)
    .map(normalizePersonalFeatureLocalRecord);
}

function normalizePersonalFeatureLocalRecord(
  row: PersonalFeatureLocalRecord,
): PersonalFeatureLocalRecord {
  return {
    ...row,
    analysis_id: typeof row.analysis_id === "string" ? row.analysis_id : "",
    attempt_started_at:
      typeof row.attempt_started_at === "string" && row.attempt_started_at
        ? row.attempt_started_at
        : row.updated_at,
    attempt_seq:
      typeof row.attempt_seq === "number" && Number.isFinite(row.attempt_seq)
        ? row.attempt_seq
        : 1,
  };
}

export function pickCurrentPersonalFeatureLocalForMessage(
  rows: PersonalFeatureLocalRecord[],
  assistantMessageId: string,
): PersonalFeatureLocalRecord | null {
  const matches = rows.filter(
    (r) => r.assistant_message_id === assistantMessageId,
  );
  if (matches.length === 0) return null;
  matches.sort((a, b) => comparePersonalFeatureAttemptCurrency(a, b));
  return matches[matches.length - 1] ?? null;
}

export async function getLatestPersonalFeatureLocalForMessage(input: {
  session_id: string;
  assistant_message_id: string;
}): Promise<PersonalFeatureLocalRecord | null> {
  const rows = await listPersonalFeatureLocalBySession(input.session_id);
  return pickCurrentPersonalFeatureLocalForMessage(
    rows,
    input.assistant_message_id,
  );
}

/**
 * On refresh / remount: pending with no live SSE/retry task → interrupted.
 * Live message ids (current page Task B / retry) are preserved as pending.
 */
export function readingLeaseMs(start?:string,now=Date.now()) {
  const age=now-Date.parse(start??"");
  return Number.isFinite(age) && age>=-30000 ? Math.min(300000,Math.max(0,300000-age)) : 0;
}

export async function convertOrphanPendingPersonalFeatureToInterrupted(
  sessionId: string,
  opts?: { liveAssistantMessageIds?: ReadonlySet<string> | null },
): Promise<number> {
  const live = opts?.liveAssistantMessageIds ?? null;
  const rows = await listPersonalFeatureLocalBySession(sessionId);
  let n = 0;
  for (const row of rows) {
    if (row.status !== "pending") continue;
    if (live && live.has(row.assistant_message_id)) continue;
    const next: PersonalFeatureLocalRecord = {
      ...row,
      status: "interrupted",
      reason: row.reason ?? "sse_or_page_lifecycle_lost",
      updated_at: new Date().toISOString(),
    };
    const result = await upsertPersonalFeatureLocalRecord(next);
    if (result === "written") n += 1;
  }
  return n;
}

/** Index current attempt per assistant_message_id for UI. */
export function indexPersonalFeatureLocalByMessage(
  rows: PersonalFeatureLocalRecord[],
): Record<string, PersonalFeatureLocalRecord> {
  const out: Record<string, PersonalFeatureLocalRecord> = {};
  const byMessage = new Map<string, PersonalFeatureLocalRecord[]>();
  for (const row of rows) {
    const list = byMessage.get(row.assistant_message_id) ?? [];
    list.push(row);
    byMessage.set(row.assistant_message_id, list);
  }
  for (const [mid, list] of byMessage) {
    const current = pickCurrentPersonalFeatureLocalForMessage(list, mid);
    if (current) out[mid] = current;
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
  // H2-R2: PFA is a local display sidecar — never rewrite a recognized
  // conversation_provenance kind. Only classify when the message has none.
  const resolved = resolveMessageProvenance(message);
  const hasConversationContent = Boolean(String(message.content ?? "").trim());
  // Preserve every recognized existing kind (including system/report/intro).
  // Untagged empty → pfa_display_only; untagged non-empty → legacy_unknown.
  let conversation_provenance = provenanceForKind(resolved.kind);
  if (resolved.kind === "legacy_unknown" && !hasConversationContent) {
    conversation_provenance = provenanceForKind("pfa_display_only");
  }
  return {
    ...message,
    meta: {
      ...message.meta,
      conversation_provenance,
      personal_feature_analysis_id: record.analysis_id,
      personal_feature_status: record.status,
      personal_feature: {
        analysis_id: record.analysis_id,
        attempt_id: record.attempt_id,
        attempt_seq: record.attempt_seq,
        attempt_started_at: record.attempt_started_at,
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
  attempt_started_at?: string | null;
  attempt_seq?: number | null;
  assistant_message_id: string | null;
  status: string;
  artifact?: unknown;
  reason?: string | null;
}): Promise<PersonalFeatureLocalRecord | null> {
  if (typeof window === "undefined") return null;
  const assistantId = input.assistant_message_id?.trim();
  const attemptId = input.attempt_id?.trim();
  if (!assistantId || !attemptId) return null;

  const ownerKey = await resolveLocalOwnerKey();
  const existingRows = await listPersonalFeatureLocalBySession(input.session_id);
  const sameMessage = existingRows.filter(
    (r) => r.assistant_message_id === assistantId,
  );
  const sameAttempt = sameMessage.find((r) => r.attempt_id === attemptId);

  const attempt_started_at =
    (typeof input.attempt_started_at === "string" &&
      input.attempt_started_at.trim()) ||
    sameAttempt?.attempt_started_at ||
    new Date().toISOString();
  const attempt_seq =
    typeof input.attempt_seq === "number" && Number.isFinite(input.attempt_seq)
      ? Math.trunc(input.attempt_seq)
      : sameAttempt?.attempt_seq ?? nextPersonalFeatureAttemptSeq(sameMessage);

  const artifact = parseArtifactFromUnknown(input.artifact);
  let status = (input.status || "failed") as PersonalFeatureUiStatus;
  if (input.type === "personal_analysis_pending") status = "pending";
  if (input.type === "personal_analysis_interrupted") status = "interrupted";
  if (input.type === "personal_analysis_failed") status = "failed";
  if (input.type === "personal_analysis_completed") status = "available";
  if (input.type === "personal_analysis_none") {
    status =
      artifact?.status === "unavailable" || input.status === "unavailable"
        ? "unavailable"
        : "none";
  }

  const analysisId =
    (artifact?.analysis_id || input.analysis_id || sameAttempt?.analysis_id || "").trim();

  const record: PersonalFeatureLocalRecord = artifact
    ? {
        ...recordFromArtifact({
          artifact: { ...artifact, session_id: input.session_id },
          assistant_message_id: assistantId,
          owner_key: ownerKey,
          status,
          attempt_started_at,
          attempt_seq,
        }),
      }
    : {
        id: personalFeatureLocalRecordId({
          session_id: input.session_id,
          assistant_message_id: assistantId,
          attempt_id: attemptId,
        }),
        owner_key: ownerKey,
        session_id: input.session_id,
        assistant_message_id: assistantId,
        analysis_id: analysisId,
        attempt_id: attemptId,
        attempt_started_at,
        attempt_seq,
        source_turn_id: input.source_turn_id,
        status,
        plain_analysis: sameAttempt?.plain_analysis ?? "",
        basis_text: sameAttempt?.basis_text ?? "",
        basis_text_marked: sameAttempt?.basis_text_marked ?? "",
        source_fields: sameAttempt?.source_fields ?? [],
        profile_hash: sameAttempt?.profile_hash ?? null,
        schema_version: sameAttempt?.schema_version ?? null,
        locale: sameAttempt?.locale ?? "en",
        reason: input.reason ?? null,
        updated_at: new Date().toISOString(),
      };

  if (input.type === "personal_analysis_pending") {
    record.status = "pending";
    // Pending must not invent analysis_id.
    if (!analysisId) record.analysis_id = "";
  }

  await upsertPersonalFeatureLocalRecord(record);
  return record;
}

/**
 * Allocate a new local retry attempt (pending) before calling the Retry API.
 * DI21-E-FU2: read existing rows + assign next attempt_seq + put inside ONE rw tx
 * so concurrent tabs cannot mint the same seq.
 */
export async function beginLocalPersonalFeatureRetryAttempt(input: {
  session_id: string;
  assistant_message_id: string;
  source_turn_id?: string | null;
  locale?: string;
  prior?: PersonalFeatureLocalRecord | null;
  retryLineage?: string[];
}): Promise<PersonalFeatureLocalRecord> {
  if (typeof window === "undefined") {
    throw new Error("beginLocalPersonalFeatureRetryAttempt requires browser IndexedDB");
  }
  const ownerKey = await resolveLocalOwnerKey();
  const db = await ensurePojuDbReady();
  return await db.transaction(
    "rw",
    db.personal_feature_analysis_local,
    async () => {
      const rows = await db.personal_feature_analysis_local
        .where("[session_id+assistant_message_id]")
        .equals([input.session_id, input.assistant_message_id])
        .toArray();
      const sameMessage = rows
        .filter((r) => r.owner_key === ownerKey)
        .map(normalizePersonalFeatureLocalRecord);
      if (input.retryLineage) {
        // Re-read inside this write transaction so another tab or a late
        // completion wins over a stale Retry button.
        let latest:PersonalFeatureLocalRecord | undefined;
        for (const id of input.retryLineage) {
          const candidates = id===input.assistant_message_id ? sameMessage :
            (await db.personal_feature_analysis_local.where("[session_id+assistant_message_id]")
              .equals([input.session_id,id]).toArray())
              .filter(r=>r.owner_key===ownerKey).map(normalizePersonalFeatureLocalRecord);
          const current=pickCurrentPersonalFeatureLocalForMessage(candidates,id);
          if (!current) continue;
          if (current.source_turn_id!==input.source_turn_id ||
              current.status==="pending" || current.status==="available")
            throw new Error("analysis_attempt_changed");
          latest ??= current;
        }
        if (latest?.attempt_id!==input.prior?.attempt_id ||
            latest?.assistant_message_id!==input.prior?.assistant_message_id ||
            (latest && latest.status!=="failed" && latest.status!=="interrupted"))
          throw new Error("analysis_attempt_changed");
      }
      const attempt_id = mintPersonalFeatureAttemptId();
      const attempt_started_at = new Date().toISOString();
      const attempt_seq = nextPersonalFeatureAttemptSeq(sameMessage);
      const record: PersonalFeatureLocalRecord = {
        id: personalFeatureLocalRecordId({
          session_id: input.session_id,
          assistant_message_id: input.assistant_message_id,
          attempt_id,
        }),
        owner_key: ownerKey,
        session_id: input.session_id,
        assistant_message_id: input.assistant_message_id,
        analysis_id: "",
        attempt_id,
        attempt_started_at,
        attempt_seq,
        source_turn_id:
          input.source_turn_id ?? input.prior?.source_turn_id ?? null,
        status: "pending",
        plain_analysis: "",
        basis_text: "",
        basis_text_marked: "",
        source_fields: [],
        profile_hash: null,
        schema_version: null,
        locale: input.locale ?? input.prior?.locale ?? "en",
        reason: null,
        updated_at: attempt_started_at,
      };
      await db.personal_feature_analysis_local.put(record);
      return record;
    },
  );
}

/** @internal — clear table between tests. */
export async function __testOnlyClearPersonalFeatureLocalStore(): Promise<void> {
  const db = getPojuDb();
  if (typeof db.personal_feature_analysis_local?.clear === "function") {
    await db.personal_feature_analysis_local.clear();
  }
}
