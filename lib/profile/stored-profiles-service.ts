/**
 * Multi-person BaZi profiles on device (POJU v5 Step B).
 */
import { safeRandomUUID } from "@/lib/client/safe-crypto";
import { assertBaseAnalysisDeliveryGate } from "@/lib/base-analysis/assert-delivery-gate";
import {
  buildCoreJudgmentsFromStructured,
  isCoreJudgments,
  type CoreJudgments,
} from "@/lib/base-analysis/core-judgments";
import { encryptJson, decryptJson } from "@/lib/crypto";
import { sha256Hex } from "@/lib/sha256";
import { buildMetaphysicsPackFromProfile, calculateProfile } from "@/lib/calculations";
import { getUserProfile } from "@/lib/profile/active-profile";
import { getPojuDb } from "@/lib/db/poju-db";
import type {
  StoredProfileBaseAnalysis,
  StoredProfileData,
  StoredProfileMatrixList,
  StoredProfileRecord,
} from "@/lib/db/poju-db";
import { getPojuDeviceId } from "@/lib/poju/client-device-id";
import {
  generateDisplayName,
  normalizeStoredBirthInfo,
} from "@/lib/profile/birth-info-utils";
import { birthInfoToStoredRecord, tstMetaFromProfile } from "@/lib/profile/stored-birth-info";
import type { BirthInfo, BirthLocation, UserProfile } from "@/lib/profile/types";
import { validateBirthLocationRequired } from "@/lib/profile/validate-birth-location";
import { isRowOwnedBy, resolveLocalOwnerKey } from "@/lib/storage/local-owner";

const STORED_PROFILES_SECRET = "pojulife_v4_stored_profiles";

function assertBrowser(): void {
  if (typeof window === "undefined") {
    throw new Error("stored_profiles API is browser-only");
  }
}

/** Canonical birth_info hash — same algorithm as StoredProfileRecord.birth_info_hash. */
export async function computeStoredBirthInfoHash(
  birth: BirthInfo | StoredProfileData["birth_info"],
): Promise<string> {
  return hashBirthInfo(birth as BirthInfo);
}

async function hashBirthInfo(birth: BirthInfo): Promise<string> {
  const loc = birth.birth_location;
  const locPart =
    loc && !loc.use_defaults
      ? `${loc.longitude}-${loc.latitude ?? 0}-${loc.name}`
      : `default-${birth.timezone}`;
  const canonical = `${birth.year}-${birth.month}-${birth.day}-${birth.hour_period}-${birth.gender}-${birth.timezone}-${locPart}`;
  return sha256Hex(new TextEncoder().encode(canonical));
}

export type StoredProfileProductUsage = {
  poju: number;
  match: number;
  atmos: number;
  syncro: number;
  glyph: number;
};

export type ProfileUsageProduct = keyof StoredProfileProductUsage;

export function emptyProductUsage(): StoredProfileProductUsage {
  return { poju: 0, match: 0, atmos: 0, syncro: 0, glyph: 0 };
}

export function normalizeProductUsage(
  raw: Partial<StoredProfileProductUsage> | null | undefined,
): StoredProfileProductUsage {
  return {
    poju: raw?.poju ?? 0,
    match: raw?.match ?? 0,
    atmos: raw?.atmos ?? 0,
    syncro: raw?.syncro ?? 0,
    glyph: raw?.glyph ?? 0,
  };
}

export interface StoredProfileSummary {
  profile_id: string;
  display_name: string;
  birth_date: string;
  hour_period: BirthInfo["hour_period"];
  /** Clock hour 0–23 when stored; used for workspace card display. */
  hour?: number;
  /** Clock minute 0–59 when stored. */
  minute?: number;
  gender: "M" | "F";
  timezone: string;
  relationship: import("@/lib/db/poju-db").StoredProfileRelationship;
  has_base_analysis: boolean;
  used_true_solar_time?: boolean;
  birth_location_name?: string;
  birth_location_use_defaults?: boolean;
  used_in_products: StoredProfileProductUsage;
  last_used_at: string;
  created_at: string;
}

const MIN_BASE_ANALYSIS_CHARS = 80;

/** Whether encrypted payload contains a usable base analysis (not just the index flag). */
export function storedBaseAnalysisPresent(ba: StoredProfileBaseAnalysis | undefined): boolean {
  if (!ba) return false;
  const display = ba.display_text?.trim();
  if (display && display.length >= MIN_BASE_ANALYSIS_CHARS) return true;
  const raw = ba.raw_text?.trim();
  if (raw && raw.length >= MIN_BASE_ANALYSIS_CHARS) return true;
  const content = ba.content;
  if (typeof content === "string" && content.trim().length >= MIN_BASE_ANALYSIS_CHARS) return true;
  if (content !== undefined && content !== null && typeof content !== "string") return true;
  return false;
}

async function reconcileBaseAnalysisFlag(profileId: string, present: boolean): Promise<void> {
  if (!present) return;
  const db = getPojuDb();
  const record = await db.stored_profiles.get(profileId);
  if (!record || record.has_base_analysis) return;
  await db.stored_profiles.update(profileId, {
    has_base_analysis: true,
    base_analysis_at: record.base_analysis_at ?? new Date(),
  });
}

export async function listStoredProfiles(): Promise<StoredProfileSummary[]> {
  if (typeof window === "undefined") return [];

  const ownerKey = await resolveLocalOwnerKey();
  const db = getPojuDb();
  const records = await db.stored_profiles.where("owner_key").equals(ownerKey).sortBy("last_used_at");
  records.reverse();

  const summaries: StoredProfileSummary[] = [];

  for (const record of records) {
    try {
      const data = await decryptJson<StoredProfileData>(STORED_PROFILES_SECRET, {
        iv: record.iv,
        cipher: record.encrypted_data,
      });
      const b = normalizeStoredBirthInfo(data.birth_info as unknown as Record<string, unknown>);
      const loc = b.birth_location;
      const layer1Present = storedLayer1Present(data.base_analysis);
      if (layer1Present && !record.has_base_analysis) {
        void reconcileBaseAnalysisFlag(record.profile_id, true);
      }
      summaries.push({
        profile_id: record.profile_id,
        display_name: record.display_name,
        birth_date: `${b.year}-${String(b.month).padStart(2, "0")}-${String(b.day).padStart(2, "0")}`,
        hour_period: b.hour_period,
        hour: typeof b.hour === "number" ? b.hour : undefined,
        minute: typeof b.minute === "number" ? b.minute : undefined,
        gender: b.gender,
        timezone: b.timezone,
        relationship: record.relationship,
        has_base_analysis: record.has_base_analysis || layer1Present,
        used_true_solar_time:
          data.user_profile?.used_true_solar_time ??
          data.base_analysis?.used_true_solar_time ??
          (loc ? !loc.use_defaults : undefined),
        birth_location_name: loc?.name,
        birth_location_use_defaults: loc?.use_defaults,
        used_in_products: normalizeProductUsage(record.used_in_products),
        last_used_at: record.last_used_at.toISOString(),
        created_at: record.created_at.toISOString(),
      });
    } catch {
      console.warn("[stored-profiles] Failed to decrypt:", record.profile_id);
    }
  }

  return summaries;
}

/**
 * Session prep (POJU / Glyph / Syncro / Match): shared multi-profile list.
 * If v5 `stored_profiles` is empty but legacy `userProfiles` exists, import once.
 */
export async function listStoredProfilesForSessionPrep(): Promise<StoredProfileSummary[]> {
  const { syncPojuReportMessagesToStoredProfiles } = await import(
    "@/lib/profile/sync-poju-base-analysis"
  );
  await syncPojuReportMessagesToStoredProfiles();

  let list = (await listStoredProfiles()).filter((p) => p.has_base_analysis);
  if (list.length > 0) return list;

  const legacy = await getUserProfile();
  if (!legacy?.birth?.year) return list;

  try {
    await importCalculatedProfileAsStored({ profile: legacy });
    list = (await listStoredProfiles()).filter((p) => p.has_base_analysis);
  } catch (e) {
    console.warn("[stored-profiles] Legacy profile import failed:", e);
  }
  return list;
}

export async function createStoredProfile(input: {
  birth_info: BirthInfo;
}): Promise<{ profile_id: string; is_duplicate: boolean }> {
  assertBrowser();

  const birth_info = input.birth_info;
  validateBirthLocationRequired(birth_info);
  const deviceId = getPojuDeviceId();
  const ownerKey = await resolveLocalOwnerKey();
  const db = getPojuDb();
  const hash = await hashBirthInfo(birth_info);
  const display_name = generateDisplayName(birth_info);

  const existing = await db.stored_profiles
    .where("birth_info_hash")
    .equals(hash)
    .filter((r) => isRowOwnedBy(r, ownerKey))
    .first();

  if (existing) {
    await db.stored_profiles.update(existing.profile_id, { last_used_at: new Date() });
    return { profile_id: existing.profile_id, is_duplicate: true };
  }

  const userProfile = await calculateProfile(birth_info);
  const storedBirth = birthInfoToStoredRecord({
    ...birth_info,
    tst_meta: userProfile.tst_meta ?? birth_info.tst_meta,
    birth_location: userProfile.birth.birth_location ?? birth_info.birth_location,
  });

  const payload: StoredProfileData = {
    birth_info: storedBirth,
    user_profile: userProfile,
  };

  console.log("[createStoredProfile] writing birth_location:", {
    profile_id: "(new)",
    birth_info: storedBirth.birth_location,
    user_profile: userProfile.birth.birth_location,
  });

  const enc = await encryptJson(STORED_PROFILES_SECRET, payload);
  const profileId = safeRandomUUID();
  const now = new Date();

  await db.stored_profiles.put({
    profile_id: profileId,
    device_id: deviceId,
    owner_key: ownerKey,
    display_name,
    birth_info_hash: hash,
    relationship: "self",
    encrypted_data: enc.cipher,
    iv: enc.iv,
    created_at: now,
    last_used_at: now,
    used_in_products: emptyProductUsage(),
    has_base_analysis: false,
  });

  return { profile_id: profileId, is_duplicate: false };
}

/** Build stored birth_info from calculated profile (v5). */
export function storedBirthInfoFromUserProfile(profile: UserProfile): BirthInfo {
  return profile.birth;
}

/** Save an already-calculated profile without re-running shunshi. */
export async function importCalculatedProfileAsStored(input: {
  profile: UserProfile;
  timezone?: string;
}): Promise<{ profile_id: string; is_duplicate: boolean }> {
  assertBrowser();
  let birth_info = input.profile.birth;
  if (input.timezone && birth_info.timezone !== input.timezone) {
    birth_info = { ...birth_info, timezone: input.timezone };
  }
  return createStoredProfile({ birth_info });
}

export async function getStoredProfile(profileId: string): Promise<StoredProfileData | null> {
  if (typeof window === "undefined") return null;
  const db = getPojuDb();
  const ownerKey = await resolveLocalOwnerKey();
  const record = await db.stored_profiles.get(profileId);
  if (!record || !isRowOwnedBy(record, ownerKey)) return null;
  try {
    const data = await decryptJson<StoredProfileData>(STORED_PROFILES_SECRET, {
      iv: record.iv,
      cipher: record.encrypted_data,
    });
    const birth = normalizeStoredBirthInfo(data.birth_info as unknown as Record<string, unknown>);
    return {
      ...data,
      birth_info: birth as unknown as StoredProfileData["birth_info"],
      user_profile: { ...data.user_profile, birth },
    };
  } catch (e) {
    console.error("[stored-profiles] Decrypt failed:", e);
    return null;
  }
}


export type StoredProfileWithRecord = {
  record: StoredProfileRecord;
  data: StoredProfileData;
};

/**
 * Production CFP reader entry — outer IndexedDB Record + decrypted data together.
 * Never strips birth_info_hash; required for provenance compare.
 */
export async function getStoredProfileWithRecord(
  profileId: string,
): Promise<StoredProfileWithRecord | null> {
  if (typeof window === "undefined") return null;
  const db = getPojuDb();
  const ownerKey = await resolveLocalOwnerKey();
  const record = await db.stored_profiles.get(profileId);
  if (!record || !isRowOwnedBy(record, ownerKey)) return null;
  try {
    const data = await decryptJson<StoredProfileData>(STORED_PROFILES_SECRET, {
      iv: record.iv,
      cipher: record.encrypted_data,
    });
    const birth = normalizeStoredBirthInfo(data.birth_info as unknown as Record<string, unknown>);
    return {
      record,
      data: {
        ...data,
        birth_info: birth as unknown as StoredProfileData["birth_info"],
        user_profile: { ...data.user_profile, birth },
      },
    };
  } catch (e) {
    console.error("[stored-profiles] Decrypt failed:", e);
    return null;
  }
}

export async function getStoredProfileRecord(profileId: string): Promise<StoredProfileRecord | null> {
  if (typeof window === "undefined") return null;
  const ownerKey = await resolveLocalOwnerKey();
  const record = (await getPojuDb().stored_profiles.get(profileId)) ?? null;
  if (!record || !isRowOwnedBy(record, ownerKey)) return null;
  return record;
}

export function stripMetaSectionForStorage(content: string): string {
  const idx = content.lastIndexOf("---META---");
  return idx === -1 ? content : content.slice(0, idx).trim();
}

export function storedMatrixListPresent(data: StoredProfileData | null | undefined): boolean {
  const ml = data?.matrix_list;
  if (!ml) return false;
  return Boolean(
    ml.elemental_breakdown?.caption?.trim() &&
      ml.structural_dynamics?.resonance?.trim() &&
      ml.annual_transit_2026?.title?.trim(),
  );
}

export async function saveMatrixList(
  profileId: string,
  matrixList: StoredProfileMatrixList,
): Promise<void> {
  assertBrowser();
  const db = getPojuDb();
  const record = await db.stored_profiles.get(profileId);
  if (!record) throw new Error("profile not found");

  const data = await decryptJson<StoredProfileData>(STORED_PROFILES_SECRET, {
    iv: record.iv,
    cipher: record.encrypted_data,
  });

  data.matrix_list = matrixList;

  const enc = await encryptJson(STORED_PROFILES_SECRET, data);
  await db.stored_profiles.update(profileId, {
    encrypted_data: enc.cipher,
    iv: enc.iv,
    last_used_at: new Date(),
  });

  console.log("[saveMatrixList] saved matrix_list", profileId);
}

export async function saveCoreJudgmentsForProfile(input: {
  profile_id: string;
  structured: import("@/lib/calculations/build-profile-structured").ProfileStructured;
  locale: string;
  generated_at?: string;
  /** Prefer LLM-expanded judgments from server; refs already code-filled. */
  core_judgments?: CoreJudgments;
}): Promise<void> {
  assertBrowser();
  const db = getPojuDb();
  const record = await db.stored_profiles.get(input.profile_id);
  if (!record) throw new Error("profile not found");

  const data = await decryptJson<StoredProfileData>(STORED_PROFILES_SECRET, {
    iv: record.iv,
    cipher: record.encrypted_data,
  });

  const core_judgments =
    input.core_judgments ??
    buildCoreJudgmentsFromStructured(input.structured, input.locale || "zh");
  const generated_at = input.generated_at ?? new Date().toISOString();
  const prev = data.base_analysis;

  let metaphysics_pack = prev?.metaphysics_pack;
  let element_scores_raw = prev?.element_scores_raw ?? null;
  try {
    const { buildMetaphysicsPackFromProfileWithRaw } = await import(
      "@/lib/calculations/metaphysics-pack"
    );
    const built = buildMetaphysicsPackFromProfileWithRaw(data.user_profile);
    metaphysics_pack = built.pack;
    element_scores_raw = built.element_scores_raw;
    console.log("[saveCoreJudgmentsForProfile] metaphysics_pack ready", {
      profile_id: input.profile_id,
      yong: metaphysics_pack.yong_shen.primary_yong_shen,
      preferred_dirs: metaphysics_pack.directions.preferred,
      hours: metaphysics_pack.favorable_hours.length,
      noble_instances: metaphysics_pack.noble.instances.length,
      scores_source: metaphysics_pack.element_scores_source,
      dashboard: metaphysics_pack.dashboard,
    });
  } catch (err) {
    console.error(
      "[saveCoreJudgmentsForProfile] metaphysics_pack failed (Layer1 continues)",
      err instanceof Error ? err.name : "unknown",
    );
  }

  data.base_analysis = {
    generated_at: prev?.generated_at ?? generated_at,
    model: prev?.model ?? "v5_structured_judgments_display",
    tokens_used: prev?.tokens_used ?? 0,
    structured: input.structured,
    metaphysics_pack,
    element_scores_raw,
    core_judgments,
    display_text: prev?.display_text,
    content: prev?.content ?? prev?.display_text ?? "",
    used_true_solar_time: prev?.used_true_solar_time ?? data.user_profile.used_true_solar_time,
    tst_meta: prev?.tst_meta,
    stream_meta: prev?.stream_meta,
    locale: input.locale,
    computation_version: "v5_structured_judgments_display",
  };

  const enc = await encryptJson(STORED_PROFILES_SECRET, data);
  await db.stored_profiles.update(input.profile_id, {
    encrypted_data: enc.cipher,
    iv: enc.iv,
    last_used_at: new Date(),
    has_base_analysis: true,
    base_analysis_at: record.base_analysis_at ?? new Date(),
  });
  console.log("[saveCoreJudgmentsForProfile] Layer-1 judgments saved (no narrative gate)", input.profile_id);
  dispatchBaseLayer1Ready(input.profile_id);
}

export type SaveBaseAnalysisFromStreamInput = {
  profile_id: string;
  display_text: string;
  structured: import("@/lib/calculations/build-profile-structured").ProfileStructured;
  meta?: Record<string, unknown>;
  locale: string;
  generated_at: string;
  /** @deprecated legacy — defaults to display_text */
  content?: string;
  /** Server-expanded Layer-1 (refs code-filled). */
  core_judgments?: CoreJudgments;
};

/** @internal Test hook — pause after encrypt, before first-write IndexedDB claim. */
let firstWriteBaseAnalysisTestHook: {
  beforeClaimWrite?: (input: { profile_id: string }) => Promise<void>;
} | null = null;

export function __testOnlySetFirstWriteBaseAnalysisHook(
  hook: {
    beforeClaimWrite?: (input: { profile_id: string }) => Promise<void>;
  } | null,
): void {
  firstWriteBaseAnalysisTestHook = hook;
}

/**
 * DI21-D-FU4 — claim Layer-1 first-write under an IndexedDB rw transaction.
 * Uses plaintext `has_base_analysis` as the atomic gate (multi-tab safe).
 * Returns false when another writer already claimed the profile.
 */
async function tryClaimAndSaveCoreJudgmentsForProfile(input: {
  profile_id: string;
  structured: import("@/lib/calculations/build-profile-structured").ProfileStructured;
  locale: string;
  generated_at?: string;
  core_judgments?: CoreJudgments;
  /** Optional provenance retained on Layer-1 even if narrative gate fails later. */
  stream_meta?: Record<string, unknown>;
}): Promise<boolean> {
  assertBrowser();
  const db = getPojuDb();
  const record = await db.stored_profiles.get(input.profile_id);
  if (!record) throw new Error("profile not found");

  // Optimistic reject before encrypt work.
  if (record.has_base_analysis) return false;

  const data = await decryptJson<StoredProfileData>(STORED_PROFILES_SECRET, {
    iv: record.iv,
    cipher: record.encrypted_data,
  });
  if (storedLayer1Present(data.base_analysis)) {
    // Flag lag — repair index without overwriting blob.
    await db.stored_profiles.update(input.profile_id, {
      has_base_analysis: true,
      base_analysis_at: record.base_analysis_at ?? new Date(),
    });
    return false;
  }

  const core_judgments =
    input.core_judgments ??
    buildCoreJudgmentsFromStructured(input.structured, input.locale || "zh");
  const generated_at = input.generated_at ?? new Date().toISOString();
  const prev = data.base_analysis;

  let metaphysics_pack = prev?.metaphysics_pack;
  let element_scores_raw = prev?.element_scores_raw ?? null;
  try {
    const { buildMetaphysicsPackFromProfileWithRaw } = await import(
      "@/lib/calculations/metaphysics-pack"
    );
    const built = buildMetaphysicsPackFromProfileWithRaw(data.user_profile);
    metaphysics_pack = built.pack;
    element_scores_raw = built.element_scores_raw;
  } catch (err) {
    console.error(
      "[tryClaimAndSaveCoreJudgmentsForProfile] metaphysics_pack failed (Layer1 continues)",
      err instanceof Error ? err.name : "unknown",
    );
  }

  data.base_analysis = {
    generated_at: prev?.generated_at ?? generated_at,
    model: prev?.model ?? "v5_structured_judgments_display",
    tokens_used: prev?.tokens_used ?? 0,
    structured: input.structured,
    metaphysics_pack,
    element_scores_raw,
    core_judgments,
    display_text: prev?.display_text,
    content: prev?.content ?? prev?.display_text ?? "",
    used_true_solar_time: prev?.used_true_solar_time ?? data.user_profile.used_true_solar_time,
    tst_meta: prev?.tst_meta,
    stream_meta: input.stream_meta ?? prev?.stream_meta,
    locale: input.locale,
    computation_version: "v5_structured_judgments_display",
  };

  const enc = await encryptJson(STORED_PROFILES_SECRET, data);

  await firstWriteBaseAnalysisTestHook?.beforeClaimWrite?.({
    profile_id: input.profile_id,
  });

  let claimed = false;
  const claim = async () => {
    const latest = await db.stored_profiles.get(input.profile_id);
    if (!latest) throw new Error("profile not found");
    // Atomic first-write gate — do not decrypt inside the tx (crypto is non-IDB).
    if (latest.has_base_analysis) {
      claimed = false;
      return;
    }
    await db.stored_profiles.update(input.profile_id, {
      encrypted_data: enc.cipher,
      iv: enc.iv,
      last_used_at: new Date(),
      has_base_analysis: true,
      base_analysis_at: latest.base_analysis_at ?? new Date(),
    });
    claimed = true;
  };

  if (typeof db.transaction === "function") {
    await db.transaction("rw", db.stored_profiles, claim);
  } else {
    await claim();
  }

  if (claimed) {
    console.log(
      "[tryClaimAndSaveCoreJudgmentsForProfile] Layer-1 first-write claimed",
      input.profile_id,
    );
    dispatchBaseLayer1Ready(input.profile_id);
  }
  return claimed;
}

async function writeBaseAnalysisNarrativeFromStream(
  input: SaveBaseAnalysisFromStreamInput,
  normalizedDisplay: string,
  fromMeta: CoreJudgments | undefined,
): Promise<void> {
  assertBaseAnalysisDeliveryGate(normalizedDisplay, input.locale, input.structured);

  const db = getPojuDb();
  const record = await db.stored_profiles.get(input.profile_id);
  if (!record) throw new Error("profile not found");

  const data = await decryptJson<StoredProfileData>(STORED_PROFILES_SECRET, {
    iv: record.iv,
    cipher: record.encrypted_data,
  });

  const displayText = normalizedDisplay;
  const tst_meta = tstMetaFromProfile(
    normalizeStoredBirthInfo(data.birth_info as unknown as Record<string, unknown>),
    data.user_profile,
  );
  const used_true_solar_time = data.user_profile.used_true_solar_time ?? false;

  // Preserve birth_location — only update base_analysis (+ tst_meta on birth_info).
  const preservedBirthLocation =
    data.user_profile.birth?.birth_location ?? data.birth_info.birth_location;

  const core_judgments =
    fromMeta ??
    data.base_analysis?.core_judgments ??
    buildCoreJudgmentsFromStructured(input.structured, input.locale || "zh");

  data.base_analysis = {
    generated_at: input.generated_at,
    model: "v5_structured_judgments_display",
    tokens_used: 0,
    structured: input.structured,
    core_judgments,
    display_text: displayText,
    content: input.content?.trim() || displayText,
    used_true_solar_time,
    tst_meta,
    stream_meta: input.meta,
    locale: input.locale,
    computation_version: "v5_structured_judgments_display",
  };

  if (tst_meta && data.birth_info) {
    data.birth_info.tst_meta = tst_meta;
  }

  if (preservedBirthLocation) {
    data.birth_info.birth_location = preservedBirthLocation;
    data.user_profile.birth = {
      ...data.user_profile.birth,
      birth_location: preservedBirthLocation,
    };
  }

  console.log("[saveBaseAnalysisFromStream] preserving birth_location:", preservedBirthLocation);

  const enc = await encryptJson(STORED_PROFILES_SECRET, data);
  await db.stored_profiles.update(input.profile_id, {
    encrypted_data: enc.cipher,
    iv: enc.iv,
    has_base_analysis: true,
    base_analysis_at: new Date(),
    last_used_at: new Date(),
  });

  console.log("[saveBaseAnalysisFromStream] saved profile", input.profile_id);
}

export async function saveBaseAnalysisFromStream(
  input: SaveBaseAnalysisFromStreamInput,
): Promise<void> {
  assertBrowser();
  const normalizedDisplay = stripMetaSectionForStorage(input.display_text.trim());

  const fromMeta =
    input.core_judgments ??
    (input.meta && isCoreJudgments(input.meta.core_judgments)
      ? input.meta.core_judgments
      : undefined);

  // Layer 1 first — never blocked by narrative compliance (products keep working).
  await saveCoreJudgmentsForProfile({
    profile_id: input.profile_id,
    structured: input.structured,
    locale: input.locale,
    generated_at: input.generated_at,
    core_judgments: fromMeta,
  });

  await writeBaseAnalysisNarrativeFromStream(input, normalizedDisplay, fromMeta);
}

/**
 * DI21-D-FU4 — POJU report backfill first-write path.
 * Claims Layer-1 atomically; losers return false without overwriting.
 * Layer-1 remains saved even if the narrative gate later fails.
 */
export async function trySaveBaseAnalysisFromStreamFirstWrite(
  input: SaveBaseAnalysisFromStreamInput,
): Promise<boolean> {
  assertBrowser();
  const normalizedDisplay = stripMetaSectionForStorage(input.display_text.trim());

  const fromMeta =
    input.core_judgments ??
    (input.meta && isCoreJudgments(input.meta.core_judgments)
      ? input.meta.core_judgments
      : undefined);

  const claimed = await tryClaimAndSaveCoreJudgmentsForProfile({
    profile_id: input.profile_id,
    structured: input.structured,
    locale: input.locale,
    generated_at: input.generated_at,
    core_judgments: fromMeta,
    stream_meta: input.meta,
  });
  if (!claimed) return false;

  // Winner only — narrative may throw; Layer-1 claim already durable (req 6).
  try {
    await writeBaseAnalysisNarrativeFromStream(input, normalizedDisplay, fromMeta);
  } catch (e) {
    console.warn(
      "[trySaveBaseAnalysisFromStreamFirstWrite] narrative gate/write failed; Layer-1 kept",
      input.profile_id,
      e instanceof Error ? e.message : e,
    );
  }
  return true;
}

export async function saveBaseAnalysis(
  profileId: string,
  baseAnalysis: unknown,
  meta: {
    model: string;
    tokens_used: number;
    raw_text?: string;
    used_true_solar_time?: boolean;
    tst_meta?: import("@/lib/profile/types").TstMeta;
  },
): Promise<void> {
  assertBrowser();
  const db = getPojuDb();
  const record = await db.stored_profiles.get(profileId);
  if (!record) throw new Error("Profile not found");

  const data = await decryptJson<StoredProfileData>(STORED_PROFILES_SECRET, {
    iv: record.iv,
    cipher: record.encrypted_data,
  });

  const tst_meta =
    meta.tst_meta ??
    tstMetaFromProfile(
      normalizeStoredBirthInfo(data.birth_info as unknown as Record<string, unknown>),
      data.user_profile,
    );
  const used_true_solar_time =
    meta.used_true_solar_time ?? data.user_profile.used_true_solar_time ?? false;

  data.base_analysis = {
    generated_at: new Date().toISOString(),
    model: meta.model,
    tokens_used: meta.tokens_used,
    content: baseAnalysis,
    raw_text: meta.raw_text?.trim() || undefined,
    used_true_solar_time,
    tst_meta,
  };

  if (tst_meta && data.birth_info) {
    data.birth_info.tst_meta = tst_meta;
  }

  const enc = await encryptJson(STORED_PROFILES_SECRET, data);
  await db.stored_profiles.update(profileId, {
    encrypted_data: enc.cipher,
    iv: enc.iv,
    has_base_analysis: true,
    base_analysis_at: new Date(),
    last_used_at: new Date(),
  });
}

/**
 * Recalculate chart with new birth location and clear cached base_analysis (Step 4/5 upgrade).
 */
export async function upgradeStoredProfileLocation(
  profileId: string,
  birthLocation: BirthLocation,
): Promise<UserProfile> {
  assertBrowser();
  const db = getPojuDb();
  const record = await db.stored_profiles.get(profileId);
  if (!record) throw new Error("Profile not found");

  const data = await decryptJson<StoredProfileData>(STORED_PROFILES_SECRET, {
    iv: record.iv,
    cipher: record.encrypted_data,
  });

  const birth = normalizeStoredBirthInfo(data.birth_info as unknown as Record<string, unknown>);
  const updatedBirth: BirthInfo = {
    ...birth,
    birth_location: birthLocation,
  };

  const userProfile = await calculateProfile(updatedBirth);
  const storedBirth = birthInfoToStoredRecord({
    ...updatedBirth,
    tst_meta: userProfile.tst_meta,
    birth_location: userProfile.birth.birth_location ?? birthLocation,
  });

  data.birth_info = storedBirth;
  data.user_profile = userProfile;
  delete data.base_analysis;
  delete data.matrix_list;

  const enc = await encryptJson(STORED_PROFILES_SECRET, data);
  await db.stored_profiles.update(profileId, {
    encrypted_data: enc.cipher,
    iv: enc.iv,
    has_base_analysis: false,
    base_analysis_at: undefined,
    last_used_at: new Date(),
  });

  return userProfile;
}

/** Dispatched after saveCoreJudgmentsForProfile following 真算. */
export const BASE_LAYER1_READY_EVENT = "poju:base-layer1-ready";

export function dispatchBaseLayer1Ready(profileId: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(BASE_LAYER1_READY_EVENT, { detail: { profile_id: profileId } }),
  );
}

/** Layer-1 ready: structured present (真算后即可；不要求 display_text). */
export function storedLayer1Present(ba: StoredProfileBaseAnalysis | undefined): boolean {
  if (!ba) return false;
  return Boolean(ba.structured && typeof ba.structured === "object");
}

/** Whether IndexedDB has Layer-1 (structured) for segment2 / breakthrough. */
export async function profileHasLayer1(profileId: string): Promise<boolean> {
  assertBrowser();
  const data = await getStoredProfile(profileId);
  return storedLayer1Present(data?.base_analysis);
}

/**
 * Poll until Layer-1 is on the profile (or timeout).
 * Used before segment2 while the existing deep_reckoning wait UI is already showing.
 */
export async function waitForLayer1(
  profileId: string,
  opts?: { timeoutMs?: number; intervalMs?: number; signal?: AbortSignal },
): Promise<boolean> {
  assertBrowser();
  const timeoutMs = opts?.timeoutMs ?? 300_000;
  const intervalMs = opts?.intervalMs ?? 800;
  const deadline = Date.now() + timeoutMs;

  if (await profileHasLayer1(profileId)) return true;

  return await new Promise<boolean>((resolve) => {
    const onAbort = () => {
      cleanup();
      resolve(false);
    };
    const cleanup = () => {
      window.clearInterval(timer);
      opts?.signal?.removeEventListener("abort", onAbort);
      window.removeEventListener(BASE_LAYER1_READY_EVENT, onReady);
    };
    const onReady = (ev: Event) => {
      const detail = (ev as CustomEvent<{ profile_id?: string }>).detail;
      if (detail?.profile_id && detail.profile_id !== profileId) return;
      void profileHasLayer1(profileId).then((ok) => {
        if (!ok) return;
        cleanup();
        resolve(true);
      });
    };
    const tick = () => {
      if (opts?.signal?.aborted) {
        cleanup();
        resolve(false);
        return;
      }
      void profileHasLayer1(profileId).then((ok) => {
        if (ok) {
          cleanup();
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          cleanup();
          resolve(false);
        }
      });
    };
    const timer = window.setInterval(tick, intervalMs);
    opts?.signal?.addEventListener("abort", onAbort);
    window.addEventListener(BASE_LAYER1_READY_EVENT, onReady);
    tick();
  });
}

/** Whether IndexedDB has Layer-1 natal facts (structured). Narrative report is not required. */
export async function profileHasBaseAnalysis(profileId: string): Promise<boolean> {
  assertBrowser();
  const data = await getStoredProfile(profileId);
  if (storedLayer1Present(data?.base_analysis)) {
    void reconcileBaseAnalysisFlag(profileId, true);
    return true;
  }
  return false;
}

/**
 * Remove a profile that was created for analysis but never got a successful base_analysis.
 * Only deletes when it matches the session "pending" marker (new birth this flow).
 */
export async function discardIncompletePendingProfile(profileId: string): Promise<boolean> {
  assertBrowser();
  const { getPendingBaseAnalysisProfileId, clearPendingBaseAnalysisProfile } = await import(
    "@/lib/profile/pending-base-analysis"
  );
  if (getPendingBaseAnalysisProfileId() !== profileId) return false;
  if (await profileHasBaseAnalysis(profileId)) {
    clearPendingBaseAnalysisProfile();
    return false;
  }
  await deleteStoredProfile(profileId);
  clearPendingBaseAnalysisProfile();
  return true;
}

export async function recordProfileUsage(
  profileId: string,
  product: ProfileUsageProduct,
): Promise<void> {
  if (typeof window === "undefined") return;
  const db = getPojuDb();
  const record = await db.stored_profiles.get(profileId);
  if (!record) return;
  const updated = normalizeProductUsage(record.used_in_products);
  updated[product] += 1;
  await db.stored_profiles.update(profileId, {
    used_in_products: updated,
    last_used_at: new Date(),
  });
}

export async function deleteStoredProfile(profileId: string): Promise<void> {
  assertBrowser();
  const ownerKey = await resolveLocalOwnerKey();
  const record = await getPojuDb().stored_profiles.get(profileId);
  if (!record || !isRowOwnedBy(record, ownerKey)) return;
  await getPojuDb().stored_profiles.delete(profileId);
}

const DISPLAY_NAME_MAX_LEN = 48;

/** Rename the card title only (IndexedDB `display_name`); birth data unchanged. */
export async function renameStoredProfile(profileId: string, displayName: string): Promise<void> {
  assertBrowser();
  const trimmed = displayName.trim().slice(0, DISPLAY_NAME_MAX_LEN);
  if (!trimmed) throw new Error("display name required");
  const ownerKey = await resolveLocalOwnerKey();
  const db = getPojuDb();
  const record = await db.stored_profiles.get(profileId);
  if (!record || !isRowOwnedBy(record, ownerKey)) throw new Error("Profile not found");
  await db.stored_profiles.update(profileId, { display_name: trimmed });
}
