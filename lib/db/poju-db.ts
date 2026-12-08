import Dexie, { type EntityTable } from "dexie";
import type { EncryptedPayload } from "@/lib/crypto";
import type { UserProfile } from "@/lib/profile/types";

export type EncryptedRecord = {
  id: string;
  payload: EncryptedPayload;
  createdAt: number;
  updatedAt: number;
};

export type UsageRecord = {
  id: string;
  dayKey: string;
  product: "glyph" | "syncro_ar" | "poju";
  count: number;
  updatedAt: number;
};

/** POJU v4.0 Part1 — IndexedDB row (plaintext index fields + encrypted blob). */
export interface POJUSessionRecord {
  session_id: string;
  device_id: string;
  /** Auth partition: `user:<id>` | `guest:<deviceId>`. */
  owner_key?: string;
  encrypted_data: string;
  iv: string;
  /** Phase 3 S1 — CAS mirror; must equal decrypted blob.session_revision. */
  session_revision?: number;
  /** Phase 3 S1 — CAS mirror; must equal decrypted blob.dc_write_revision. */
  dc_write_revision?: number;
  status: "active" | "paused" | "resolved" | "archived";
  original_question: string;
  created_at: Date;
  last_interaction_at: Date;
  expires_at: Date;
  payment_id: string;
  payment_processor: "dodopayments" | "stripe";
  renewals: Array<{
    extended_at: Date;
    reason: string;
    payment_id?: string;
  }>;
  tokens_used: number;
  turn_count: number;
  current_state_hint:
    | "opening"
    | "greeting"
    | "collecting_context"
    | "awaiting_profile"
    | "awaiting_understanding_confirm"
    | "awaiting_confirmation"
    | "analyzing"
    | "delivered"
    | "tracking";
  main_delivery_done: boolean;
  main_delivery_at?: Date;
  /** Tool linking — index for active cycle (optional until session blob migrated). */
  active_cycle_id?: string;
}

/** Snapshot row when a v4 POJU session is archived (Step 15). */
export interface POJUSessionArchiveRecord {
  session_id: string;
  device_id: string;
  owner_key?: string;
  encrypted_data: string;
  iv: string;
  archived_at: Date;
  original_question: string;
  user_marked_resolved: boolean;
  satisfaction_rating?: number;
}

/** POJU_v4.0_Agent_Implementation_Part1 — Step 1: multi-person BaZi rows (plaintext index + encrypted blob). */
export type StoredProfileRelationship =
  | "self"
  | "spouse"
  | "child"
  | "parent"
  | "sibling"
  | "friend"
  | "other";

export interface StoredProfileRecord {
  profile_id: string;
  device_id: string;
  owner_key?: string;
  display_name: string;
  birth_info_hash: string;
  relationship: StoredProfileRelationship;
  /** AES-GCM ciphertext (base64), same convention as `pojuSessionRecords.encrypted_data`. */
  encrypted_data: string;
  iv: string;
  created_at: Date;
  last_used_at: Date;
  used_in_products: {
    poju: number;
    glyph: number;
    syncro: number;
    match: number;
    atmos: number;
  };
  has_base_analysis: boolean;
  base_analysis_at?: Date;
}

/** v5 birth + optional true solar time metadata. Legacy rows normalized on read. */
export interface StoredProfileBirthInfo {
  year: number;
  month: number;
  day: number;
  hour_period?: import("@/lib/profile/types").HourPeriod;
  /** @deprecated v4 legacy */
  hour?: number;
  minute?: number;
  gender: "M" | "F" | "X";
  timezone: string;
  birth_location?: import("@/lib/profile/types").BirthLocation;
  tst_meta?: import("@/lib/profile/types").TstMeta;
  /** @deprecated flat legacy — prefer birth_location */
  longitude?: number;
  latitude?: number;
  location_name?: string;
}

/** Product-agnostic Energy Matrix list blocks (fixed per birth chart). */
export interface StoredProfileMatrixList {
  elemental_breakdown: { caption: string };
  structural_dynamics: { resonance: string; tension: string; reading: string };
  annual_transit_2026: { title: string; description: string };
  generated_at: string;
  locale: string;
  /** POJU onboarding copy — persisted after one-time matrix narrative LLM. */
  poju_onboarding?: {
    archetype_intro: string;
    core_conflict: string;
    call_to_action: string;
  };
}

export interface StoredProfileBaseAnalysis {
  generated_at: string;
  model: string;
  content: unknown;
  /** Layer 2 — LLM 用户向叙事（绝不可注入下游产品提示词） */
  display_text?: string;
  /** Layer 1 — 压缩中立判断（四产品共用；展开 structured，不改判） */
  core_judgments?: import("@/lib/base-analysis/core-judgments").CoreJudgments;
  /** 代码计算的术语 JSON（四柱/大运/喜忌等） */
  structured?: import("@/lib/calculations/build-profile-structured").ProfileStructured;
  /**
   * Layer-1 玄学实操料（方位/择时/色彩/行业属性/贵人方位 + 五行归一仪表盘）。
   * Deterministic — no LLM. Consumed by Phase-4 delivery P1/P6.
   */
  metaphysics_pack?: import("@/lib/calculations/metaphysics-pack").MetaphysicsPack;
  /**
   * Raw chart 五行分值 (金木水火土.分值) — persisted so delivery can rebuild
   * dashboard scores even when metaphysics_pack was saved with empty source.
   */
  element_scores_raw?: import("@/lib/calculations/metaphysics-pack").WuXingScoreRaw | null;
  /** Full model output (for viewer when JSON is large or parse used fallback). */
  raw_text?: string;
  tokens_used: number;
  /** True when chart used user-provided birth coordinates. */
  used_true_solar_time?: boolean;
  tst_meta?: import("@/lib/profile/types").TstMeta;
  /** Parsed from stream `---META---` block (v3 streaming). */
  stream_meta?: Record<string, unknown>;
  locale?: string;
  computation_version?: string;
}

export interface StoredProfileData {
  birth_info: StoredProfileBirthInfo;
  user_profile: UserProfile;
  base_analysis?: StoredProfileBaseAnalysis;
  /** Cached matrix list blocks — product-agnostic, keyed to birth chart. */
  matrix_list?: StoredProfileMatrixList;
}

/** POJU 改进 3 — encrypted action-plan vault rows. */
export interface ArchiveRecord {
  archive_id: string;
  device_id: string;
  owner_key?: string;
  type: "poju_session" | "poju_action_recommendations" | "glyph_reading" | "syncro_task" | "match_session";
  session_id?: string;
  profile_id?: string;
  title: string;
  encrypted_data: string;
  iv: string;
  created_at: Date;
  product: "poju" | "glyph" | "syncro" | "match" | "atmos";
  /**
   * DI21-D-FU3 — plaintext monotonicity index for poju_session vault rows.
   * Optional for legacy rows (treated as 0). Not indexed; no Dexie version bump.
   */
  session_revision?: number;
}

/** Match v5 — encrypted match report row (plaintext index + encrypted blob). */
export interface MatchSessionRecord {
  match_id: string;
  device_id: string;
  owner_key?: string;
  a_profile_id: string;
  b_profile_id: string;
  encrypted_data: string;
  iv: string;
  created_at: Date;
}

/** Syncro v5 — encrypted 24h session row (plaintext index + encrypted blob). */
export interface SyncroSessionRecord {
  session_id: string;
  device_id: string;
  owner_key?: string;
  profile_id: string;
  encrypted_data: string;
  iv: string;
  created_at: Date;
  expires_at: Date;
}

/** Tool linking — cycle index row (Step 1). */
export interface POJUCycleRecord {
  cycle_id: string;
  session_id: string;
  device_id: string;
  owner_key?: string;
  cycle_index: number;
  is_active: boolean;
  is_delivered: boolean;
  started_at: Date;
  delivery_completed_at?: Date;
}

/** Tool linking — tool suggestion index row (Step 1). */
export interface POJUToolSuggestionRecord {
  suggestion_id: string;
  session_id: string;
  cycle_id: string;
  owner_key?: string;
  tool: "glyph" | "syncro" | "match";
  user_action: "accepted" | "declined" | "pending";
  suggested_at: Date;
  tool_completed_at?: Date;
}

/** Syncro v5 — per-owner product usage (first free + paid sessions). */
export interface DeviceUsageRecord {
  /** `${owner_key}__${product}` (legacy: `${device_id}__${product}`) */
  id: string;
  device_id: string;
  owner_key?: string;
  product: "glyph" | "syncro" | "match";
  free_used: boolean;
  free_used_at?: Date;
  paid_count: number;
  last_used_at: Date;
  total_cost_usd: number;
}

/** Encrypted phased v2 intermediates (Never Stored server-side). */
export type BaseAnalysisV2CheckpointRecord = {
  profile_id: string;
  cipher: string;
  iv: string;
  updated_at: number;
};

export class PojuDb extends Dexie {
  userProfiles!: EntityTable<EncryptedRecord, "id">;
  glyphHistory!: EntityTable<EncryptedRecord, "id">;
  syncroCache!: EntityTable<EncryptedRecord, "id">;
  pojuSessions!: EntityTable<EncryptedRecord, "id">;
  usage!: EntityTable<UsageRecord, "id">;
  /** v4.0 POJU agent sessions (Part1 Step 1). */
  pojuSessionRecords!: EntityTable<POJUSessionRecord, "session_id">;
  pojuSessionArchive!: EntityTable<POJUSessionArchiveRecord, "session_id">;
  stored_profiles!: EntityTable<StoredProfileRecord, "profile_id">;
  archive!: EntityTable<ArchiveRecord, "archive_id">;
  device_usage!: EntityTable<DeviceUsageRecord, "id">;
  syncro_sessions!: EntityTable<SyncroSessionRecord, "session_id">;
  match_sessions!: EntityTable<MatchSessionRecord, "match_id">;
  poju_cycles!: EntityTable<POJUCycleRecord, "cycle_id">;
  poju_tool_suggestions!: EntityTable<POJUToolSuggestionRecord, "suggestion_id">;
  /** v2 base-analysis phased intermediates (encrypted JSON blob). */
  base_analysis_v2_checkpoints!: EntityTable<BaseAnalysisV2CheckpointRecord, "profile_id">;
  /**
   * Unit B — originating-browser raw report task credentials.
   * Server stores only HMAC verifier material; never mirrored to cloud Session.
   */
  report_task_credentials!: EntityTable<
    import("@/lib/poju/decision-intake/browser-task-credential-client").ReportTaskCredentialRow,
    "id"
  >;
  /** Unit D — locally verified completed report bodies (ACK prerequisite). */
  local_delivery_reports!: EntityTable<
    import("@/lib/poju/decision-intake/delivery-ack-client").LocalDeliveryReportRow,
    "id"
  >;
  /**
   * DI21-E / FU1 — local Personal Feature Analysis side store (Never Stored server-side).
   * Keyed by session_id + assistant_message_id + attempt_id (one row per attempt).
   */
  personal_feature_analysis_local!: EntityTable<
    import("@/lib/poju/decision-intake/personal-feature-analysis-local-store").PersonalFeatureLocalRecord,
    "id"
  >;

  constructor() {
    super("pojulife_v4");
    this.version(1).stores({
      userProfiles: "id, updatedAt",
      glyphHistory: "id, updatedAt",
      syncroCache: "id, updatedAt",
      pojuSessions: "id, updatedAt",
      usage: "id, dayKey, product, updatedAt",
    });
    this.version(2).stores({
      userProfiles: "id, updatedAt",
      glyphHistory: "id, updatedAt",
      syncroCache: "id, updatedAt",
      pojuSessions: "id, updatedAt",
      usage: "id, dayKey, product, updatedAt",
      pojuSessionRecords: "session_id, device_id, status, expires_at, last_interaction_at",
    });
    this.version(3).stores({
      userProfiles: "id, updatedAt",
      glyphHistory: "id, updatedAt",
      syncroCache: "id, updatedAt",
      pojuSessions: "id, updatedAt",
      usage: "id, dayKey, product, updatedAt",
      pojuSessionRecords: "session_id, device_id, status, expires_at, last_interaction_at",
      pojuSessionArchive: "session_id, device_id, archived_at",
    });
    this.version(4).stores({
      userProfiles: "id, updatedAt",
      glyphHistory: "id, updatedAt",
      syncroCache: "id, updatedAt",
      pojuSessions: "id, updatedAt",
      usage: "id, dayKey, product, updatedAt",
      pojuSessionRecords: "session_id, device_id, status, expires_at, last_interaction_at",
      pojuSessionArchive: "session_id, device_id, archived_at",
      stored_profiles: "profile_id, device_id, birth_info_hash, last_used_at, has_base_analysis",
    });
    this.version(5).stores({
      userProfiles: "id, updatedAt",
      glyphHistory: "id, updatedAt",
      syncroCache: "id, updatedAt",
      pojuSessions: "id, updatedAt",
      usage: "id, dayKey, product, updatedAt",
      pojuSessionRecords: "session_id, device_id, status, expires_at, last_interaction_at",
      pojuSessionArchive: "session_id, device_id, archived_at",
      stored_profiles: "profile_id, device_id, birth_info_hash, last_used_at, has_base_analysis",
      archive: "archive_id, device_id, type, session_id, created_at, product",
    });
    this.version(6).stores({
      userProfiles: "id, updatedAt",
      glyphHistory: "id, updatedAt",
      syncroCache: "id, updatedAt",
      pojuSessions: "id, updatedAt",
      usage: "id, dayKey, product, updatedAt",
      pojuSessionRecords: "session_id, device_id, status, expires_at, last_interaction_at",
      pojuSessionArchive: "session_id, device_id, archived_at",
      stored_profiles: "profile_id, device_id, birth_info_hash, last_used_at, has_base_analysis",
      archive: "archive_id, device_id, type, session_id, created_at, product",
      device_usage: "id, device_id, product, last_used_at",
    });
    this.version(7).stores({
      userProfiles: "id, updatedAt",
      glyphHistory: "id, updatedAt",
      syncroCache: "id, updatedAt",
      pojuSessions: "id, updatedAt",
      usage: "id, dayKey, product, updatedAt",
      pojuSessionRecords: "session_id, device_id, status, expires_at, last_interaction_at",
      pojuSessionArchive: "session_id, device_id, archived_at",
      stored_profiles: "profile_id, device_id, birth_info_hash, last_used_at, has_base_analysis",
      archive: "archive_id, device_id, type, session_id, created_at, product",
      device_usage: "id, device_id, product, last_used_at",
      syncro_sessions: "session_id, device_id, profile_id, created_at, expires_at",
    });
    this.version(8).stores({
      userProfiles: "id, updatedAt",
      glyphHistory: "id, updatedAt",
      syncroCache: "id, updatedAt",
      pojuSessions: "id, updatedAt",
      usage: "id, dayKey, product, updatedAt",
      pojuSessionRecords: "session_id, device_id, status, expires_at, last_interaction_at",
      pojuSessionArchive: "session_id, device_id, archived_at",
      stored_profiles: "profile_id, device_id, birth_info_hash, last_used_at, has_base_analysis",
      archive: "archive_id, device_id, type, session_id, created_at, product",
      device_usage: "id, device_id, product, last_used_at",
      syncro_sessions: "session_id, device_id, profile_id, created_at, expires_at",
      match_sessions: "match_id, device_id, a_profile_id, b_profile_id, created_at",
    });
    this.version(9).stores({
      userProfiles: "id, updatedAt",
      glyphHistory: "id, updatedAt",
      syncroCache: "id, updatedAt",
      pojuSessions: "id, updatedAt",
      usage: "id, dayKey, product, updatedAt",
      pojuSessionRecords:
        "session_id, device_id, status, expires_at, last_interaction_at, active_cycle_id",
      pojuSessionArchive: "session_id, device_id, archived_at",
      stored_profiles: "profile_id, device_id, birth_info_hash, last_used_at, has_base_analysis",
      archive: "archive_id, device_id, type, session_id, created_at, product",
      device_usage: "id, device_id, product, last_used_at",
      syncro_sessions: "session_id, device_id, profile_id, created_at, expires_at",
      match_sessions: "match_id, device_id, a_profile_id, b_profile_id, created_at",
      poju_cycles:
        "cycle_id, session_id, device_id, cycle_index, is_active, is_delivered, started_at, delivery_completed_at",
      poju_tool_suggestions:
        "suggestion_id, session_id, cycle_id, tool, user_action, suggested_at, tool_completed_at",
    });
    this.version(10).stores({
      userProfiles: "id, updatedAt",
      glyphHistory: "id, updatedAt",
      syncroCache: "id, updatedAt",
      pojuSessions: "id, updatedAt",
      usage: "id, dayKey, product, updatedAt",
      pojuSessionRecords:
        "session_id, device_id, status, expires_at, last_interaction_at, active_cycle_id",
      pojuSessionArchive: "session_id, device_id, archived_at",
      stored_profiles: "profile_id, device_id, birth_info_hash, last_used_at, has_base_analysis",
      archive: "archive_id, device_id, type, session_id, created_at, product",
      device_usage: "id, device_id, product, last_used_at",
      syncro_sessions: "session_id, device_id, profile_id, created_at, expires_at",
      match_sessions: "match_id, device_id, a_profile_id, b_profile_id, created_at",
      poju_cycles:
        "cycle_id, session_id, device_id, cycle_index, is_active, is_delivered, started_at, delivery_completed_at",
      poju_tool_suggestions:
        "suggestion_id, session_id, cycle_id, tool, user_action, suggested_at, tool_completed_at",
      base_analysis_v2_checkpoints: "profile_id, updated_at",
    });
    // v11 — account-scoped local partitions (`owner_key`). Legacy rows stamped on first open.
    this.version(11).stores({
      userProfiles: "id, updatedAt",
      glyphHistory: "id, updatedAt",
      syncroCache: "id, updatedAt",
      pojuSessions: "id, updatedAt",
      usage: "id, dayKey, product, updatedAt",
      pojuSessionRecords:
        "session_id, owner_key, device_id, status, expires_at, last_interaction_at, active_cycle_id, [owner_key+status]",
      pojuSessionArchive: "session_id, owner_key, device_id, archived_at",
      stored_profiles:
        "profile_id, owner_key, device_id, birth_info_hash, last_used_at, has_base_analysis",
      archive: "archive_id, owner_key, device_id, type, session_id, created_at, product",
      device_usage: "id, owner_key, device_id, product, last_used_at",
      syncro_sessions: "session_id, owner_key, device_id, profile_id, created_at, expires_at",
      match_sessions: "match_id, owner_key, device_id, a_profile_id, b_profile_id, created_at",
      poju_cycles:
        "cycle_id, session_id, owner_key, device_id, cycle_index, is_active, is_delivered, started_at, delivery_completed_at",
      poju_tool_suggestions:
        "suggestion_id, session_id, cycle_id, owner_key, tool, user_action, suggested_at, tool_completed_at",
      base_analysis_v2_checkpoints: "profile_id, updated_at",
    });
    // v12 — Unit B browser-exclusive report task credentials (raw secret, local only).
    this.version(12).stores({
      userProfiles: "id, updatedAt",
      glyphHistory: "id, updatedAt",
      syncroCache: "id, updatedAt",
      pojuSessions: "id, updatedAt",
      usage: "id, dayKey, product, updatedAt",
      pojuSessionRecords:
        "session_id, owner_key, device_id, status, expires_at, last_interaction_at, active_cycle_id, [owner_key+status]",
      pojuSessionArchive: "session_id, owner_key, device_id, archived_at",
      stored_profiles:
        "profile_id, owner_key, device_id, birth_info_hash, last_used_at, has_base_analysis",
      archive: "archive_id, owner_key, device_id, type, session_id, created_at, product",
      device_usage: "id, owner_key, device_id, product, last_used_at",
      syncro_sessions: "session_id, owner_key, device_id, profile_id, created_at, expires_at",
      match_sessions: "match_id, owner_key, device_id, a_profile_id, b_profile_id, created_at",
      poju_cycles:
        "cycle_id, session_id, owner_key, device_id, cycle_index, is_active, is_delivered, started_at, delivery_completed_at",
      poju_tool_suggestions:
        "suggestion_id, session_id, cycle_id, owner_key, tool, user_action, suggested_at, tool_completed_at",
      base_analysis_v2_checkpoints: "profile_id, updated_at",
      report_task_credentials: "id, session_id, job_id, updated_at",
    });
    // v13 — Unit D local delivery report bodies (ACK only after verified persist).
    this.version(13).stores({
      userProfiles: "id, updatedAt",
      glyphHistory: "id, updatedAt",
      syncroCache: "id, updatedAt",
      pojuSessions: "id, updatedAt",
      usage: "id, dayKey, product, updatedAt",
      pojuSessionRecords:
        "session_id, owner_key, device_id, status, expires_at, last_interaction_at, active_cycle_id, [owner_key+status]",
      pojuSessionArchive: "session_id, owner_key, device_id, archived_at",
      stored_profiles:
        "profile_id, owner_key, device_id, birth_info_hash, last_used_at, has_base_analysis",
      archive: "archive_id, owner_key, device_id, type, session_id, created_at, product",
      device_usage: "id, owner_key, device_id, product, last_used_at",
      syncro_sessions: "session_id, owner_key, device_id, profile_id, created_at, expires_at",
      match_sessions: "match_id, owner_key, device_id, a_profile_id, b_profile_id, created_at",
      poju_cycles:
        "cycle_id, session_id, owner_key, device_id, cycle_index, is_active, is_delivered, started_at, delivery_completed_at",
      poju_tool_suggestions:
        "suggestion_id, session_id, cycle_id, owner_key, tool, user_action, suggested_at, tool_completed_at",
      base_analysis_v2_checkpoints: "profile_id, updated_at",
      report_task_credentials: "id, session_id, job_id, updated_at",
      local_delivery_reports: "id, session_id, job_id, verified_at, created_at",
    });
    // v14 — DI21-E local Personal Feature Analysis side store (browser-only).
    this.version(14).stores({
      userProfiles: "id, updatedAt",
      glyphHistory: "id, updatedAt",
      syncroCache: "id, updatedAt",
      pojuSessions: "id, updatedAt",
      usage: "id, dayKey, product, updatedAt",
      pojuSessionRecords:
        "session_id, owner_key, device_id, status, expires_at, last_interaction_at, active_cycle_id, [owner_key+status]",
      pojuSessionArchive: "session_id, owner_key, device_id, archived_at",
      stored_profiles:
        "profile_id, owner_key, device_id, birth_info_hash, last_used_at, has_base_analysis",
      archive: "archive_id, owner_key, device_id, type, session_id, created_at, product",
      device_usage: "id, owner_key, device_id, product, last_used_at",
      syncro_sessions: "session_id, owner_key, device_id, profile_id, created_at, expires_at",
      match_sessions: "match_id, owner_key, device_id, a_profile_id, b_profile_id, created_at",
      poju_cycles:
        "cycle_id, session_id, owner_key, device_id, cycle_index, is_active, is_delivered, started_at, delivery_completed_at",
      poju_tool_suggestions:
        "suggestion_id, session_id, cycle_id, owner_key, tool, user_action, suggested_at, tool_completed_at",
      base_analysis_v2_checkpoints: "profile_id, updated_at",
      report_task_credentials: "id, session_id, job_id, updated_at",
      local_delivery_reports: "id, session_id, job_id, verified_at, created_at",
      personal_feature_analysis_local:
        "id, owner_key, session_id, assistant_message_id, analysis_id, status, updated_at, [session_id+assistant_message_id]",
    });
    // v15 — DI21-E-FU1 attempt-keyed rows (attempt_id / attempt_seq / attempt_started_at).
    this.version(15).stores({
      userProfiles: "id, updatedAt",
      glyphHistory: "id, updatedAt",
      syncroCache: "id, updatedAt",
      pojuSessions: "id, updatedAt",
      usage: "id, dayKey, product, updatedAt",
      pojuSessionRecords:
        "session_id, owner_key, device_id, status, expires_at, last_interaction_at, active_cycle_id, [owner_key+status]",
      pojuSessionArchive: "session_id, owner_key, device_id, archived_at",
      stored_profiles:
        "profile_id, owner_key, device_id, birth_info_hash, last_used_at, has_base_analysis",
      archive: "archive_id, owner_key, device_id, type, session_id, created_at, product",
      device_usage: "id, owner_key, device_id, product, last_used_at",
      syncro_sessions: "session_id, owner_key, device_id, profile_id, created_at, expires_at",
      match_sessions: "match_id, owner_key, device_id, a_profile_id, b_profile_id, created_at",
      poju_cycles:
        "cycle_id, session_id, owner_key, device_id, cycle_index, is_active, is_delivered, started_at, delivery_completed_at",
      poju_tool_suggestions:
        "suggestion_id, session_id, cycle_id, owner_key, tool, user_action, suggested_at, tool_completed_at",
      base_analysis_v2_checkpoints: "profile_id, updated_at",
      report_task_credentials: "id, session_id, job_id, updated_at",
      local_delivery_reports: "id, session_id, job_id, verified_at, created_at",
      personal_feature_analysis_local:
        "id, owner_key, session_id, assistant_message_id, analysis_id, attempt_id, attempt_seq, attempt_started_at, status, updated_at, [session_id+assistant_message_id], [session_id+assistant_message_id+attempt_id]",
    });
  }
}

let singleton: PojuDb | null = null;

export function getPojuDb(): PojuDb {
  if (!singleton) singleton = new PojuDb();
  return singleton;
}

/** Wait for Dexie open — avoids empty archive list on first PWA paint / locale remount. */
export async function ensurePojuDbReady(): Promise<PojuDb> {
  const db = getPojuDb();
  if (!db.isOpen()) {
    await db.open();
  }
  return db;
}

/** Test-only: close + drop the Dexie singleton so IDB suites start clean. */
export async function __resetPojuDbForTests(): Promise<void> {
  if (singleton) {
    try {
      singleton.close();
    } catch {
      /* ignore */
    }
    singleton = null;
  }
  await Dexie.delete("pojulife_v4");
}
