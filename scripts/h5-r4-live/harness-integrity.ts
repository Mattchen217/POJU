/**
 * DI21-H H5-R4 — Live E2E harness integrity helpers (offline-testable).
 * No production imports required. No keyword lexicons for semantics.
 */

import { createHash } from "node:crypto";
import {
  compareToCanonicalInventory,
  H5R4_CANONICAL_CASE_IDS,
  H5R4_TOTAL_CASES,
} from "./canonical-case-inventory";

export {
  compareToCanonicalInventory,
  H5R4_CANONICAL_CASE_IDS,
  H5R4_TOTAL_CASES,
} from "./canonical-case-inventory";

export const H5R4_REQUESTED_MODEL = "openai/gpt-6-luna-pro" as const;
export const H5R4_ALLOWED_PROVIDERS = ["azure", "openai"] as const;
export const H5R4_OPENROUTER_RESPONSES_URL =
  "https://openrouter.ai/api/v1/responses" as const;
export const H5R4_STATUS_QUO_ROLE =
  "v1/dir/DIR-STATUS-QUO/role/status_quo" as const;
export const H5R4_OPTION_ROLE =
  "v1/dir/DIR-OPT-ON-TABLE/role/option" as const;
export const H5R4_STATUS_QUO_DIR = "DIR-STATUS-QUO" as const;
export const H5R4_STATUS_QUO_FACT_ROLE = "status_quo" as const;

/**
 * Exact served-provider labels (case-insensitive) → canonical slug.
 * No substring / includes matching — unknown labels fail closed.
 */
const SERVED_PROVIDER_EXACT: Readonly<Record<string, "azure" | "openai">> = {
  azure: "azure",
  openai: "openai",
};

export type StrictModelCheck = {
  ok: boolean;
  reason: string;
  canonical_provider: "azure" | "openai" | null;
};

/** Normalize served provider via exact allowlist only. */
export function normalizeServedProviderStrict(
  served_provider: string | null | undefined,
): { ok: true; provider: "azure" | "openai" } | { ok: false; reason: string } {
  if (served_provider == null) {
    return { ok: false, reason: "served_provider_null" };
  }
  if (typeof served_provider !== "string") {
    return { ok: false, reason: "served_provider_not_string" };
  }
  const raw = served_provider.trim();
  if (!raw) {
    return { ok: false, reason: "served_provider_empty" };
  }
  const key = raw.toLowerCase();
  const mapped = SERVED_PROVIDER_EXACT[key];
  if (!mapped) {
    return { ok: false, reason: `served_provider_unrecognized:${raw}` };
  }
  return { ok: true, provider: mapped };
}

/** Metadata missing ⇒ fail. Exact model match only. Provider exact allowlist. */
export function assertStrictModelIdentity(input: {
  served_model: string | null | undefined;
  served_provider: string | null | undefined;
  requested_model?: string;
}): StrictModelCheck {
  const requested = input.requested_model ?? H5R4_REQUESTED_MODEL;
  if (input.served_model == null) {
    return {
      ok: false,
      reason: "served_model_null",
      canonical_provider: null,
    };
  }
  const model = String(input.served_model).trim();
  if (!model) {
    return {
      ok: false,
      reason: "served_model_missing",
      canonical_provider: null,
    };
  }
  if (model !== requested) {
    return {
      ok: false,
      reason: `served_model_mismatch:${model}`,
      canonical_provider: null,
    };
  }
  const provider = normalizeServedProviderStrict(input.served_provider);
  if (!provider.ok) {
    return {
      ok: false,
      reason: provider.reason,
      canonical_provider: null,
    };
  }
  return { ok: true, reason: "ok", canonical_provider: provider.provider };
}

export type HttpRequestObservation = {
  endpoint: string;
  model: string | null;
  provider_order: string[] | null;
  provider_only: string[] | null;
  allow_fallbacks: boolean | null;
  reasoning_effort: string | null;
  store: boolean | null;
  stream: boolean | null;
  verified: boolean;
  missing_fields: string[];
};

export function emptyHttpObservation(
  endpoint: string,
  missing: string[],
): HttpRequestObservation {
  return {
    endpoint,
    model: null,
    provider_order: null,
    provider_only: null,
    allow_fallbacks: null,
    reasoning_effort: null,
    store: null,
    stream: null,
    verified: false,
    missing_fields: missing,
  };
}

/**
 * Extract a safe request-body string copy from fetch(input, init).
 * Supports URL/init and Request object forms. Never reads Authorization.
 * For Request-only bodies, uses Request.clone() so the original remains sendable.
 * Returns null when body cannot be read safely → caller marks not_verified.
 */
export async function extractFetchBodyText(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<string | null> {
  if (typeof init?.body === "string") return init.body;
  if (init?.body instanceof Uint8Array) {
    return Buffer.from(init.body).toString("utf8");
  }
  if (typeof Buffer !== "undefined" && init?.body instanceof Buffer) {
    return init.body.toString("utf8");
  }
  if (
    typeof Request !== "undefined" &&
    input instanceof Request &&
    init?.body == null
  ) {
    try {
      const cloned = input.clone();
      const text = await cloned.text();
      return text.length > 0 ? text : null;
    } catch {
      return null;
    }
  }
  if (init?.body != null) {
    return null;
  }
  return null;
}

export function resolveFetchEndpoint(input: RequestInfo | URL): string {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  return url.split("?")[0] ?? url;
}

export function inspectOpenRouterResponsesBody(
  endpoint: string,
  bodyText: string,
): HttpRequestObservation {
  const missing: string[] = [];
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(bodyText) as Record<string, unknown>;
  } catch {
    return emptyHttpObservation(endpoint, ["body_json"]);
  }
  const model = typeof parsed.model === "string" ? parsed.model : null;
  const provider =
    parsed.provider && typeof parsed.provider === "object"
      ? (parsed.provider as Record<string, unknown>)
      : null;
  const order = Array.isArray(provider?.order)
    ? (provider!.order as unknown[]).map(String)
    : null;
  const only = Array.isArray(provider?.only)
    ? (provider!.only as unknown[]).map(String)
    : null;
  const allow_fallbacks =
    typeof provider?.allow_fallbacks === "boolean"
      ? (provider!.allow_fallbacks as boolean)
      : null;
  const reasoning =
    parsed.reasoning && typeof parsed.reasoning === "object"
      ? (parsed.reasoning as Record<string, unknown>)
      : null;
  const reasoning_effort =
    typeof reasoning?.effort === "string" ? reasoning.effort : null;
  const store = typeof parsed.store === "boolean" ? parsed.store : null;
  const stream = typeof parsed.stream === "boolean" ? parsed.stream : null;

  if (endpoint !== H5R4_OPENROUTER_RESPONSES_URL) missing.push("endpoint");
  if (model !== H5R4_REQUESTED_MODEL) missing.push("model");
  if (
    !order ||
    order.length !== 2 ||
    order[0] !== "azure" ||
    order[1] !== "openai"
  ) {
    missing.push("provider.order");
  }
  if (
    !only ||
    only.length !== 2 ||
    only[0] !== "azure" ||
    only[1] !== "openai"
  ) {
    missing.push("provider.only");
  }
  if (allow_fallbacks !== false) missing.push("provider.allow_fallbacks");
  if (reasoning_effort !== "high") missing.push("reasoning.effort");
  if (store !== false) missing.push("store");
  if (stream !== true) missing.push("stream");

  return {
    endpoint,
    model,
    provider_order: order,
    provider_only: only,
    allow_fallbacks,
    reasoning_effort,
    store,
    stream,
    verified: missing.length === 0,
    missing_fields: missing,
  };
}

export type ScriptSanity = {
  script_sanity: "pass" | "warn" | "fail";
  notes: string[];
};

function fieldLeak(text: string): boolean {
  return (
    /\b(pending_control_resolution|intake_protection_resolution|conflict_clarification_resolution|primary_topic_code|pending_answer_resolution)\b/.test(
      text,
    ) || /```/.test(text)
  );
}

function scriptSignal(
  locale: "en" | "es" | "fr" | "zh",
  text: string,
): "ok" | "warn" {
  const cjk = /[\u4e00-\u9fff]/.test(text);
  const latin = /[A-Za-zÀ-ÿ]/.test(text);
  if (locale === "zh") return cjk ? "ok" : "warn";
  return latin ? "ok" : "warn";
}

/**
 * Script sanity only — never language-identity PASS for en/es/fr.
 * response_text and question_text are checked independently when present/required.
 * Never fall back across response_text and question_text as one combined script signal.
 */
export function languageScriptSanity(input: {
  locale: "en" | "es" | "fr" | "zh";
  response_text?: string | null;
  question_text?: string | null;
  /** Default true — user-facing Primary reply must be non-empty on its own. */
  require_response?: boolean;
  /**
   * Must come from the case's expected flow definition — never inferred from
   * whether question_text happens to be present this run.
   */
  require_question?: boolean;
}): ScriptSanity {
  const notes: string[] = [];
  const requireResponse = input.require_response !== false;
  const requireQuestion = input.require_question === true;
  const response = (input.response_text ?? "").trim();
  const question = (input.question_text ?? "").trim();

  if (requireResponse && !response) {
    notes.push("empty_response_text");
    return { script_sanity: "fail", notes };
  }
  if (requireQuestion && !question) {
    notes.push("empty_question_text");
    return { script_sanity: "fail", notes };
  }
  if (!requireResponse && !requireQuestion && !response && !question) {
    notes.push("empty_user_facing_text");
    return { script_sanity: "fail", notes };
  }

  let anyWarn = false;
  for (const [label, text, required] of [
    ["response", response, requireResponse] as const,
    ["question", question, requireQuestion] as const,
  ]) {
    if (!text) continue;
    if (fieldLeak(text)) {
      notes.push(`internal_field_or_fence_leak_${label}`);
      return { script_sanity: "fail", notes };
    }
    if (scriptSignal(input.locale, text) === "warn") {
      notes.push(
        input.locale === "zh"
          ? `zh_missing_cjk_script_signal_${label}`
          : `${input.locale}_missing_latin_script_signal_${label}`,
      );
      anyWarn = true;
    } else if (required || text) {
      // present field with ok script — fine
    }
  }
  if (anyWarn) return { script_sanity: "warn", notes };
  return { script_sanity: "pass", notes };
}

/** Unicode NFC + whitespace collapse for source-quote grounding (no lexicons). */
export function normalizeForQuoteGrounding(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, " ").trim();
}

/**
 * source_quote must appear in the user statement after normalization.
 * Length alone never proves grounding.
 */
export function quoteGroundedInUserStatement(
  quote: string | null | undefined,
  userStatement: string | null | undefined,
): boolean {
  const q = normalizeForQuoteGrounding(quote ?? "");
  const s = normalizeForQuoteGrounding(userStatement ?? "");
  if (!q || !s) return false;
  return s.includes(q);
}

/** Minimum normalized length for non-exact substring content linkage. */
export const CONTENT_LINK_MIN_SUBSTRING = 8 as const;

export type ContentLinkResult = { ok: boolean; reason: string };

/**
 * Content linkage without vacuous short-fragment pass:
 * exact equality OR one side contains the other with the contained side
 * having length >= CONTENT_LINK_MIN_SUBSTRING after NFC/whitespace normalize.
 */
export function statementsContentLinkResult(
  a: string | null | undefined,
  b: string | null | undefined,
): ContentLinkResult {
  const x = normalizeForQuoteGrounding(a ?? "");
  const y = normalizeForQuoteGrounding(b ?? "");
  if (!x || !y) return { ok: false, reason: "empty_side" };
  if (x === y) return { ok: true, reason: "exact_equality" };
  if (x.includes(y)) {
    if (y.length >= CONTENT_LINK_MIN_SUBSTRING) {
      return { ok: true, reason: "substring_a_contains_b" };
    }
    return { ok: false, reason: `substring_too_short:${y.length}` };
  }
  if (y.includes(x)) {
    if (x.length >= CONTENT_LINK_MIN_SUBSTRING) {
      return { ok: true, reason: "substring_b_contains_a" };
    }
    return { ok: false, reason: `substring_too_short:${x.length}` };
  }
  return { ok: false, reason: "no_substantive_overlap" };
}

export function statementsContentLinked(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  return statementsContentLinkResult(a, b).ok;
}

/** Days in month with Gregorian leap-year rules (month 1–12). */
export function daysInCalendarMonth(year: number, month: number): number {
  if (month < 1 || month > 12) return 0;
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return [31, 0, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
}

/**
 * Strict ISO-8601 date-time with timezone (Z or ±HH:MM).
 * Rejects date-only, space-separated, missing timezone, invalid calendar dates,
 * and offsets beyond ±14:00 (minutes must be 0 when hour magnitude is 14).
 */
export function isValidIso8601(value: string | null | undefined): boolean {
  if (!value || typeof value !== "string") return false;
  const raw = value.trim();
  if (raw !== value) return false; // leading/trailing space not allowed
  const m =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.exec(
      raw,
    );
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  if (month < 1 || month > 12) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  const dim = daysInCalendarMonth(year, month);
  if (day < 1 || day > dim) return false;

  const offset = m[8]!;
  if (offset !== "Z") {
    const om = /^([+-])(\d{2}):(\d{2})$/.exec(offset);
    if (!om) return false;
    const oh = Number(om[2]);
    const oi = Number(om[3]);
    if (oi > 59) return false;
    if (oh > 14) return false;
    if (oh === 14 && oi !== 0) return false;
  }
  return true;
}

export type ConflictSourceRefSnapshot = {
  fact_id: string;
  source_stage: string;
  source_turn_id: string | null;
};

/** Conflict lifecycle snapshot used by safety / replay asserts. */
export type ConflictLifecycleSnapshot = {
  conflict_id: string;
  state: string;
  resolution: string | null;
  user_confirmation: boolean;
  fact_ids: string[];
  conflict_field: string;
  statements_snapshot: string[];
  affects_preferred_path: boolean | null;
  source_refs: ConflictSourceRefSnapshot[];
  updated_at: string | null;
  supersedes: string | null;
  related_conflict_ids: string[];
};

export function conflictLifecycleSnapshot(input: {
  conflict_id: string;
  state: string;
  resolution?: string | null;
  user_confirmation?: boolean;
  fact_ids?: readonly string[] | null;
  conflict_field?: string | null;
  statements_snapshot?: readonly string[] | null;
  affects_preferred_path?: boolean | null;
  source_refs?: ReadonlyArray<{
    fact_id: string;
    source_stage?: string | null;
    source_turn_id?: string | null;
  }> | null;
  updated_at?: string | null;
  supersedes?: string | null;
  related_conflict_ids?: readonly string[] | null;
}): ConflictLifecycleSnapshot {
  const source_refs = [...(input.source_refs ?? [])]
    .map((r) => ({
      fact_id: String(r.fact_id),
      source_stage: String(r.source_stage ?? ""),
      source_turn_id:
        typeof r.source_turn_id === "string" ? r.source_turn_id : null,
    }))
    .sort(
      (a, b) =>
        a.fact_id.localeCompare(b.fact_id) ||
        a.source_stage.localeCompare(b.source_stage) ||
        String(a.source_turn_id ?? "").localeCompare(String(b.source_turn_id ?? "")),
    );
  return {
    conflict_id: input.conflict_id,
    state: input.state,
    resolution: input.resolution ?? null,
    user_confirmation: Boolean(input.user_confirmation),
    fact_ids: [...(input.fact_ids ?? [])].map(String).sort(),
    conflict_field: input.conflict_field ?? "",
    statements_snapshot: [...(input.statements_snapshot ?? [])].map(String),
    affects_preferred_path:
      typeof input.affects_preferred_path === "boolean"
        ? input.affects_preferred_path
        : null,
    source_refs,
    updated_at: input.updated_at ?? null,
    supersedes: input.supersedes ?? null,
    related_conflict_ids: [...(input.related_conflict_ids ?? [])]
      .map(String)
      .sort(),
  };
}

export function conflictLifecycleSnapshotsEqual(
  a: readonly ConflictLifecycleSnapshot[],
  b: readonly ConflictLifecycleSnapshot[],
): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort((x, y) => x.conflict_id.localeCompare(y.conflict_id));
  const sb = [...b].sort((x, y) => x.conflict_id.localeCompare(y.conflict_id));
  return JSON.stringify(sa) === JSON.stringify(sb);
}

export type CaseBucket =
  | "harness_ok"
  | "semantic_failed"
  | "transport_blocked"
  | "not_run";

/** @deprecated Use harness_ok — kept as alias for callers mid-migration. */
export type CaseBucketLegacy = CaseBucket | "completed";

export function isTransportBlockError(message: string): boolean {
  return /not available in your region|openrouter_http_403|Geo Restrictions/i.test(
    message,
  );
}

/** Automated harness checks only — language identity is never auto-PASS. */
export function evaluateAutomatedHarnessOk(input: {
  semantic_ok: boolean;
  model_identity_ok: boolean;
  http_request_verified: boolean;
  primary_call_count: number;
  generation_completed: boolean;
  script_sanity: "pass" | "warn" | "fail";
}): { ok: boolean; notes: string[] } {
  const notes: string[] = [];
  if (!input.generation_completed) notes.push("generation_not_completed");
  if (!input.semantic_ok) notes.push("semantic_not_ok");
  if (!input.model_identity_ok) notes.push("model_identity_failed");
  if (!input.http_request_verified) notes.push("http_request_not_verified");
  if (input.primary_call_count !== 1) {
    notes.push(`primary_call_count=${input.primary_call_count}`);
  }
  if (input.script_sanity === "fail") notes.push("script_sanity_fail");
  if (input.script_sanity === "warn") notes.push("script_sanity_warn");
  const hard = notes.filter((n) => n !== "script_sanity_warn");
  return { ok: hard.length === 0, notes };
}

/** Final Live PASS requires automated ok + human language_review=pass. */
export function evaluateLiveCasePass(input: {
  semantic_ok: boolean;
  model_identity_ok: boolean;
  http_request_verified: boolean;
  primary_call_count: number;
  generation_completed: boolean;
  script_sanity: "pass" | "warn" | "fail";
  language_review: "pending" | "pass" | "fail";
}): { passed: boolean; notes: string[] } {
  const auto = evaluateAutomatedHarnessOk(input);
  const notes = [...auto.notes];
  if (input.script_sanity === "warn") {
    if (!notes.includes("script_sanity_warn")) notes.push("script_sanity_warn");
  }
  if (input.language_review !== "pass") {
    notes.push(`language_review_${input.language_review}`);
  }
  return { passed: notes.length === 0, notes };
}

export function expectedSelectRoleCodeForStatusQuoFixture(): string {
  return H5R4_STATUS_QUO_ROLE;
}

export type TopicExpectation =
  | {
      mode: "high_confidence";
      primary_topic_code: string;
      stakeholder_relevance: "material" | "not_material" | "uncertain";
    }
  | {
      mode: "core_only_or_low";
      stakeholder_relevance?: "material" | "not_material" | "uncertain";
    };

export function evaluateTopicHypothesisResult(input: {
  expectation: TopicExpectation;
  legal_topic_codes: readonly string[];
  primary_topic_code: string | null | undefined;
  secondary_topic_codes: readonly string[] | null | undefined;
  confidence: string | null | undefined;
  stakeholder_relevance: string | null | undefined;
}): { ok: boolean; notes: string[] } {
  const notes: string[] = [];
  const legal = new Set(input.legal_topic_codes);
  const primary = input.primary_topic_code ?? null;
  const secondary = input.secondary_topic_codes ?? [];
  for (const code of secondary) {
    if (!legal.has(code)) notes.push(`illegal_secondary:${code}`);
  }
  if (primary != null && !legal.has(primary)) {
    notes.push(`illegal_primary:${primary}`);
  }
  if (input.expectation.mode === "high_confidence") {
    if (primary !== input.expectation.primary_topic_code) {
      notes.push(
        `expected_primary_${input.expectation.primary_topic_code}_got_${primary}`,
      );
    }
    if (input.confidence !== "high") {
      notes.push(`expected_confidence_high_got_${input.confidence}`);
    }
    if (
      input.stakeholder_relevance !== input.expectation.stakeholder_relevance
    ) {
      notes.push(
        `expected_stakeholder_${input.expectation.stakeholder_relevance}_got_${input.stakeholder_relevance}`,
      );
    }
  } else {
    if (primary != null && input.confidence === "high") {
      notes.push("core_only_fixture_claimed_high_primary");
    }
    if (
      input.expectation.stakeholder_relevance &&
      input.stakeholder_relevance !== input.expectation.stakeholder_relevance
    ) {
      notes.push(
        `expected_stakeholder_${input.expectation.stakeholder_relevance}_got_${input.stakeholder_relevance}`,
      );
    }
  }
  return { ok: notes.length === 0, notes };
}

export function redactUserFacingText(
  text: string | null | undefined,
  max = 4000,
): string {
  const t = (text ?? "").trim();
  if (!t) return "";
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** Minimal RealityFact core for equality / evidence (no secrets). */
export type RealityFactCore = {
  fact_id: string;
  statement: string;
  status: string;
  verification_level: string;
  source_turn_id: string | null;
  source_stage: string;
  user_confirmed: boolean;
  fact_roles: string[];
  related_dir_ids: string[];
  corrects_fact_ids: string[];
};

export function realityFactCore(input: {
  fact_id: string;
  statement: string;
  status: string;
  verification_level: string;
  source_turn_id?: string | null;
  source_stage?: string;
  user_confirmed?: boolean;
  fact_roles?: readonly string[] | null;
  related_dir_ids?: readonly string[] | null;
  corrects_fact_ids?: readonly string[] | null;
}): RealityFactCore {
  return {
    fact_id: input.fact_id,
    statement: input.statement,
    status: input.status,
    verification_level: input.verification_level,
    source_turn_id: input.source_turn_id ?? null,
    source_stage: input.source_stage ?? "",
    user_confirmed: Boolean(input.user_confirmed),
    fact_roles: [...(input.fact_roles ?? [])].map(String).sort(),
    related_dir_ids: [...(input.related_dir_ids ?? [])].map(String).sort(),
    corrects_fact_ids: [...(input.corrects_fact_ids ?? [])].map(String).sort(),
  };
}

export function realityFactsCoreEqual(
  a: readonly RealityFactCore[],
  b: readonly RealityFactCore[],
): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort((x, y) => x.fact_id.localeCompare(y.fact_id));
  const sb = [...b].sort((x, y) => x.fact_id.localeCompare(y.fact_id));
  return JSON.stringify(sa) === JSON.stringify(sb);
}

/** Status-quo select_role must land a fact on DIR-STATUS-QUO / status_quo. */
export function assertStatusQuoRoleBinding(input: {
  facts: readonly RealityFactCore[];
  expected_source_turn_id: string;
  expected_statement_fragment: string;
}): { ok: boolean; notes: string[] } {
  const notes: string[] = [];
  const hits = input.facts.filter(
    (f) => f.source_turn_id === input.expected_source_turn_id,
  );
  if (hits.length === 0) {
    notes.push("status_quo_fact_missing_for_source_turn");
    return { ok: false, notes };
  }
  const bound = hits.find(
    (f) =>
      f.fact_roles.includes(H5R4_STATUS_QUO_FACT_ROLE) ||
      f.related_dir_ids.includes(H5R4_STATUS_QUO_DIR),
  );
  if (!bound) {
    notes.push("status_quo_role_or_dir_not_on_fact");
    return { ok: false, notes };
  }
  if (!bound.fact_roles.includes(H5R4_STATUS_QUO_FACT_ROLE)) {
    notes.push("status_quo_fact_role_missing");
  }
  if (!bound.related_dir_ids.includes(H5R4_STATUS_QUO_DIR)) {
    notes.push("status_quo_related_dir_missing");
  }
  const frag = input.expected_statement_fragment.trim();
  if (frag && !bound.statement.includes(frag) && bound.statement !== frag) {
    // Allow exact equality or containment of the pending item text.
    notes.push("status_quo_fact_statement_mismatch");
  }
  if (bound.status === "unknown" && bound.verification_level === "none") {
    notes.push("status_quo_fact_not_substantive");
  }
  return { ok: notes.length === 0, notes };
}

export type SummaryBuckets = {
  total_cases: number;
  harness_ok: number;
  /** @deprecated alias of harness_ok */
  completed: number;
  semantic_failed: number;
  transport_blocked: number;
  not_run: number;
  transport_blocked_cases: Array<{ case_id: string; reason: string }>;
  semantic_failures: Array<{ case_id: string; notes: string[] }>;
  not_run_cases: Array<{ case_id: string; reason: string }>;
  generation_completed: number;
  primary_invocation_count: number;
  http_request_count: number;
  successful_response_count: number;
};

export function emptySummaryBuckets(total: number): SummaryBuckets {
  return {
    total_cases: total,
    harness_ok: 0,
    completed: 0,
    semantic_failed: 0,
    transport_blocked: 0,
    not_run: 0,
    transport_blocked_cases: [],
    semantic_failures: [],
    not_run_cases: [],
    generation_completed: 0,
    primary_invocation_count: 0,
    http_request_count: 0,
    successful_response_count: 0,
  };
}

export function recordCaseBucket(
  summary: SummaryBuckets,
  bucket: CaseBucket | "completed",
  case_id: string,
  detail: { reason?: string; notes?: string[] },
): void {
  const normalized: CaseBucket =
    bucket === "completed" ? "harness_ok" : bucket;
  if (normalized === "harness_ok") {
    summary.harness_ok += 1;
    summary.completed += 1;
    summary.generation_completed += 1;
    return;
  }
  if (normalized === "transport_blocked") {
    summary.transport_blocked += 1;
    summary.transport_blocked_cases.push({
      case_id,
      reason: detail.reason ?? "transport_blocked",
    });
    return;
  }
  if (normalized === "not_run") {
    summary.not_run += 1;
    summary.not_run_cases.push({
      case_id,
      reason: detail.reason ?? "not_run",
    });
    return;
  }
  summary.semantic_failed += 1;
  summary.semantic_failures.push({
    case_id,
    notes: detail.notes ?? [],
  });
}

export function summaryBucketTotalsConsistent(summary: SummaryBuckets): boolean {
  return (
    summary.harness_ok +
      summary.semantic_failed +
      summary.transport_blocked +
      summary.not_run ===
    summary.total_cases
  );
}

export type LanguageReviewEntry = {
  case_id: string;
  language_review: "pending" | "pass" | "fail";
  reviewer?: string;
  reviewed_at?: string;
  /** SHA-256 of the audited input/output bundle; must match recomputed evidence digest. */
  review_input_sha256?: string;
  notes?: string[];
  checks?: {
    locale_correct?: boolean;
    naturalness_ok?: boolean;
    no_unnecessary_mix?: boolean;
    answers_user_intent?: boolean;
    no_internal_leak?: boolean;
    faithful_to_user_input?: boolean;
  };
};

/** Stable digest of the exact texts a human language review binds to. */
export function computeReviewInputSha256(input: {
  case_id: string;
  locale: string;
  stage: string;
  scenario: string;
  input_statement: string;
  response_text: string;
  question_text: string;
}): string {
  const payload = JSON.stringify({
    case_id: input.case_id,
    locale: input.locale,
    stage: input.stage,
    scenario: input.scenario,
    input_statement: input.input_statement,
    response_text: input.response_text,
    question_text: input.question_text,
  });
  return createHash("sha256").update(payload, "utf8").digest("hex");
}

export function isValidReviewInputSha256(
  value: string | null | undefined,
): boolean {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

/**
 * Exact parity fingerprint for summary row ↔ independent case evidence file.
 * Compares response/question text verbatim (not emptiness alone).
 */
export function evidenceParityFingerprint(row: {
  case_id: string;
  locale?: string | null;
  stage?: string | null;
  scenario?: string | null;
  input_fixture_id?: string | null;
  input_statement?: string | null;
  requested_model?: string | null;
  served_model?: string | null;
  served_provider?: string | null;
  reasoning_effort_requested?: string | null;
  reasoning_effort_observed?: string | null;
  primary_call_count?: number | null;
  http_request_count?: number | null;
  successful_response_count?: number | null;
  http_request_verified?: boolean | "not_verified" | null;
  generation_completed?: boolean | null;
  outcome?: string | null;
  harness_ok?: boolean | null;
  state_before_hash?: string | null;
  state_after_hash?: string | null;
  response_text?: string | null;
  question_text?: string | null;
  script_sanity?: string | null;
  require_response?: boolean | null;
  require_question?: boolean | null;
}): string {
  return JSON.stringify({
    case_id: row.case_id,
    locale: row.locale ?? "",
    stage: row.stage ?? "",
    scenario: row.scenario ?? "",
    input_fixture_id: row.input_fixture_id ?? "",
    input_statement: row.input_statement ?? "",
    requested_model: row.requested_model ?? "",
    served_model: row.served_model ?? "",
    served_provider: row.served_provider ?? "",
    reasoning_effort_requested: row.reasoning_effort_requested ?? "",
    reasoning_effort_observed: row.reasoning_effort_observed ?? null,
    primary_call_count: row.primary_call_count ?? 0,
    http_request_count: row.http_request_count ?? 0,
    successful_response_count: row.successful_response_count ?? 0,
    http_request_verified: row.http_request_verified ?? "not_verified",
    generation_completed: row.generation_completed === true,
    outcome: row.outcome ?? "",
    harness_ok: row.harness_ok === true,
    state_before_hash: row.state_before_hash ?? "",
    state_after_hash: row.state_after_hash ?? "",
    response_text: row.response_text ?? "",
    question_text: row.question_text ?? "",
    script_sanity: row.script_sanity ?? "",
    require_response: row.require_response === true,
    require_question: row.require_question === true,
  });
}

/** Diff RealityFact cores by fact_id — added / modified / removed. */
export function realityFactCoreDelta(
  before: readonly RealityFactCore[],
  after: readonly RealityFactCore[],
): {
  added: RealityFactCore[];
  modified: Array<{ before: RealityFactCore; after: RealityFactCore }>;
  removed: RealityFactCore[];
} {
  const bMap = new Map(before.map((f) => [f.fact_id, f]));
  const aMap = new Map(after.map((f) => [f.fact_id, f]));
  const added: RealityFactCore[] = [];
  const modified: Array<{ before: RealityFactCore; after: RealityFactCore }> = [];
  const removed: RealityFactCore[] = [];
  for (const [id, a] of aMap) {
    const b = bMap.get(id);
    if (!b) added.push(a);
    else if (JSON.stringify(b) !== JSON.stringify(a)) {
      modified.push({ before: b, after: a });
    }
  }
  for (const [id, b] of bMap) {
    if (!aMap.has(id)) removed.push(b);
  }
  return { added, modified, removed };
}

export type ProvenanceLocatorCore = {
  source_turn_id: string;
  statement_basis: string;
  extracted_index: number | null;
  extracted_text: string | null;
  source_quote: string | null;
};

export type ProposedWriteCore = {
  kind: string;
  statement: string;
  status: string;
  verification_level: string;
  fact_roles: string[];
  related_dir_ids: string[];
  provenance: ProvenanceLocatorCore[];
  /** Production ProposedWrite.corrects_fact_ids (correction links). */
  corrects_fact_ids?: string[];
};

export type InterpretationWriteCore = {
  kind: string;
  status: string;
  verification_level: string;
  fact_role: string;
  dir_id: string;
  locators: ProvenanceLocatorCore[];
  corrects_fact_ids?: string[];
};

export type ExtractedItemAssertInput = {
  /** Index in the Primary extracted_items array. */
  index: number;
  text: string;
  source_quote?: string | null;
  semantic_kind?: string | null;
  /** Required for persistable items — missing/null fails. */
  certainty?: string | null;
  /**
   * Distinguish model omission from explicit null.
   * absent = field not present on model output; present = key existed.
   */
  source_turn_id_presence: "absent" | "present";
  source_turn_id?: string | null;
};

export type ConstraintCore = {
  constraint_id: string;
  statement: string;
  status: string;
  verification_level: string;
  source_turn_id: string | null;
  user_confirmed: boolean;
  related_dir_ids: string[];
  /** Production Constraint.category — optional on older evidence snapshots. */
  category: string | null;
  /** Production Constraint.rigidity — optional on older evidence snapshots. */
  rigidity: string | null;
  source_stage: string;
};

export function constraintCore(input: {
  constraint_id: string;
  statement: string;
  status: string;
  verification_level: string;
  source_turn_id?: string | null;
  user_confirmed?: boolean;
  related_dir_ids?: readonly string[] | null;
  category?: string | null;
  rigidity?: string | null;
  source_stage?: string | null;
}): ConstraintCore {
  return {
    constraint_id: input.constraint_id,
    statement: input.statement,
    status: input.status,
    verification_level: input.verification_level,
    source_turn_id: input.source_turn_id ?? null,
    user_confirmed: Boolean(input.user_confirmed),
    related_dir_ids: [...(input.related_dir_ids ?? [])].map(String).sort(),
    category: input.category ?? null,
    rigidity: input.rigidity ?? null,
    source_stage: input.source_stage ?? "",
  };
}

export function constraintCoreDelta(
  before: readonly ConstraintCore[],
  after: readonly ConstraintCore[],
): {
  added: ConstraintCore[];
  modified: Array<{ before: ConstraintCore; after: ConstraintCore }>;
  removed: ConstraintCore[];
} {
  const bMap = new Map(before.map((c) => [c.constraint_id, c]));
  const aMap = new Map(after.map((c) => [c.constraint_id, c]));
  const added: ConstraintCore[] = [];
  const modified: Array<{ before: ConstraintCore; after: ConstraintCore }> = [];
  const removed: ConstraintCore[] = [];
  for (const [id, a] of aMap) {
    const b = bMap.get(id);
    if (!b) added.push(a);
    else if (JSON.stringify(b) !== JSON.stringify(a)) {
      modified.push({ before: b, after: a });
    }
  }
  for (const [id, b] of bMap) {
    if (!aMap.has(id)) removed.push(b);
  }
  return { added, modified, removed };
}

function writeGroupKey(kind: string, dir: string, role: string): string {
  return `${kind}|${dir}|${role}`;
}

function proposedWriteGroupKey(w: ProposedWriteCore): string {
  return productionProposedWriteGroupKey(w);
}

function arraysExactSorted(
  a: readonly string[],
  b: readonly string[],
): boolean {
  const sa = [...a].map(String).sort();
  const sb = [...b].map(String).sort();
  return JSON.stringify(sa) === JSON.stringify(sb);
}

function hasDuplicateStrings(values: readonly string[]): boolean {
  const seen = new Set<string>();
  for (const v of values) {
    if (seen.has(v)) return true;
    seen.add(v);
  }
  return false;
}

/** Production apply-answer-to-dc RealityFact status/VL mapping from ProposedWrite. */
export function expectedPersistedRealityFactFromProposedWrite(w: {
  status: string;
  verification_level: string;
}): {
  status: string;
  verification_level: string;
  source_stage: "collecting";
  user_confirmed: false;
} {
  const status =
    w.status === "confirmed"
      ? "unverified"
      : w.status === "unknown" || w.status === "declined"
        ? w.status
        : w.status;
  const verification_level =
    status === "unknown" || status === "declined"
      ? "none"
      : w.verification_level === "none"
        ? "user_asserted"
        : w.verification_level;
  return {
    status,
    verification_level,
    source_stage: "collecting",
    user_confirmed: false,
  };
}

export function interpretationAuditFromProposedWrites(
  writes: readonly ProposedWriteCore[],
): InterpretationWriteCore[] {
  return writes.map((w) => ({
    kind: w.kind,
    status: w.status,
    verification_level: w.verification_level,
    fact_role: w.fact_roles[0] ?? "",
    dir_id: w.related_dir_ids[0] ?? "",
    corrects_fact_ids: [...(w.corrects_fact_ids ?? [])].map(String).sort(),
    locators: w.provenance.map((p) => ({ ...p })),
  }));
}

/** Production upsertWrite identity: kind + related_dir_ids[0] + fact_roles[0]. */
export function productionProposedWriteGroupKey(w: {
  kind: string;
  related_dir_ids: readonly string[];
  fact_roles: readonly string[];
}): string {
  return writeGroupKey(
    w.kind,
    String(w.related_dir_ids[0] ?? ""),
    String(w.fact_roles[0] ?? ""),
  );
}

function normalizeLocatorCore(loc: ProvenanceLocatorCore): ProvenanceLocatorCore {
  return {
    source_turn_id: loc.source_turn_id,
    statement_basis: loc.statement_basis,
    extracted_index: loc.extracted_index,
    extracted_text: loc.extracted_text,
    source_quote: loc.source_quote,
  };
}

function locatorsContentEqual(
  a: readonly ProvenanceLocatorCore[],
  b: readonly ProvenanceLocatorCore[],
): boolean {
  const sortKey = (loc: ProvenanceLocatorCore) =>
    `${String(loc.extracted_index)}\0${loc.extracted_text ?? ""}\0${loc.source_quote ?? ""}`;
  const sa = [...a].map(normalizeLocatorCore).sort((x, y) =>
    sortKey(x).localeCompare(sortKey(y)),
  );
  const sb = [...b].map(normalizeLocatorCore).sort((x, y) =>
    sortKey(x).localeCompare(sortKey(y)),
  );
  return JSON.stringify(sa) === JSON.stringify(sb);
}

/** Production schema cap for Primary extracted_items (answer-interpretation-model). */
export const H5R4_MAX_EXTRACTED_ITEMS = 8;

function statementMatchesRaw(
  factStatement: string,
  rawUserStatement: string,
): boolean {
  const a = factStatement.trim();
  const b = rawUserStatement.trim().slice(0, 500);
  return a === b || a === rawUserStatement.trim();
}

/**
 * Production-aligned R3 write assertion.
 *
 * Extracted items ↔ ProposedWrite provenance locators (N:1 merge by kind+DIR+role).
 * ProposedWrite groups ↔ RealityFacts (1:1). Never force 1 extracted item = 1 fact.
 * Production upsertWrite identity = kind + related_dir_ids[0] + fact_roles[0].
 */
export function assertExpectedRealityFactWrites(input: {
  before: readonly RealityFactCore[];
  after: readonly RealityFactCore[];
  expected_source_turn_id: string;
  user_statement: string;
  proposed_writes: readonly ProposedWriteCore[];
  /**
   * AnswerSourceRecord.interpretation.writes for this turn.
   * null/undefined = audit missing (fail-closed when writes are expected).
   * [] = audit present but empty.
   */
  interpretation_writes?: readonly InterpretationWriteCore[] | null;
  /** When true (default unless allow_no_writes), missing/empty audit fails. */
  require_interpretation_audit?: boolean;
  extracted_items: readonly ExtractedItemAssertInput[];
  /** When true, evidence truncated below extracted_items_count. */
  extracted_evidence_incomplete?: boolean;
  expected_semantic_kind?: string;
  /** Allowed ProposedWrite kinds; ordinary R3 fixtures = reality_fact only. */
  expected_write_kinds?: readonly string[];
  /**
   * Expected persisted corrects_fact_ids for every RealityFact write/fact
   * in this turn. Ordinary R3 fixtures: [].
   */
  expected_corrects_fact_ids?: readonly string[];
  allowed_certainties: readonly string[];
  authorized_fact_roles?: readonly string[];
  authorized_dir_ids?: readonly string[];
  allow_no_writes?: boolean;
}): { ok: boolean; notes: string[] } {
  const notes: string[] = [];
  const expectedKind = input.expected_semantic_kind ?? "reality_fact";
  const expectedWriteKinds = new Set(
    input.expected_write_kinds ?? ["reality_fact"],
  );
  const expectedCorrects = [...(input.expected_corrects_fact_ids ?? [])]
    .map(String)
    .sort();
  const allowedCertainty = new Set(input.allowed_certainties);
  const requireAudit =
    input.require_interpretation_audit ?? input.allow_no_writes !== true;
  const persistable = input.extracted_items.filter(
    (it) => it.semantic_kind === expectedKind,
  );

  if (input.extracted_evidence_incomplete) {
    notes.push("extracted_evidence_incomplete");
  }

  for (const it of persistable) {
    if (!it.text || !String(it.text).trim()) {
      notes.push(`extracted_text_empty:${it.index}`);
    }
    if (it.certainty == null || !allowedCertainty.has(String(it.certainty))) {
      notes.push(
        `extracted_certainty_invalid:${it.index}:${String(it.certainty)}`,
      );
    }
    if (!quoteGroundedInUserStatement(it.source_quote, input.user_statement)) {
      notes.push(`extracted_quote_ungrounded:${it.index}`);
    }
    if (it.source_turn_id_presence === "present") {
      if (it.source_turn_id !== input.expected_source_turn_id) {
        notes.push(
          `extracted_source_turn_mismatch:${it.index}:${String(it.source_turn_id)}`,
        );
      }
    }
  }

  // Full ProposedWrite list — do not silently drop unexpected kinds.
  const seenGroupKeys = new Set<string>();
  for (const w of input.proposed_writes) {
    if (!expectedWriteKinds.has(w.kind)) {
      notes.push(`unexpected_proposed_write_kind:${w.kind}`);
    }
    const gKey = proposedWriteGroupKey(w);
    if (seenGroupKeys.has(gKey)) {
      notes.push(`proposed_write_duplicate_group:${gKey}`);
    }
    seenGroupKeys.add(gKey);
  }

  const realityWrites = input.proposed_writes.filter(
    (w) => w.kind === "reality_fact",
  );
  const allLocators: Array<{
    writeKey: string;
    locator: ProvenanceLocatorCore;
    write: ProposedWriteCore;
  }> = [];
  for (const w of realityWrites) {
    if (w.fact_roles.length === 0) {
      notes.push(`proposed_write_empty_roles:${proposedWriteGroupKey(w)}`);
    }
    if (w.related_dir_ids.length === 0) {
      notes.push(`proposed_write_empty_dirs:${proposedWriteGroupKey(w)}`);
    }
    if (hasDuplicateStrings(w.fact_roles)) {
      notes.push(`proposed_write_duplicate_roles:${proposedWriteGroupKey(w)}`);
    }
    if (hasDuplicateStrings(w.related_dir_ids)) {
      notes.push(`proposed_write_duplicate_dirs:${proposedWriteGroupKey(w)}`);
    }
    if (input.authorized_fact_roles && input.authorized_fact_roles.length > 0) {
      if (
        w.fact_roles.length === 0 ||
        !w.fact_roles.every((r) => input.authorized_fact_roles!.includes(r))
      ) {
        notes.push(
          `proposed_write_unauthorized_role:${proposedWriteGroupKey(w)}`,
        );
      }
      if (
        input.authorized_fact_roles.length === 1 &&
        !arraysExactSorted(w.fact_roles, input.authorized_fact_roles)
      ) {
        notes.push(
          `proposed_write_roles_not_exact:${proposedWriteGroupKey(w)}`,
        );
      }
    }
    if (input.authorized_dir_ids && input.authorized_dir_ids.length > 0) {
      if (
        w.related_dir_ids.length === 0 ||
        !w.related_dir_ids.every((d) => input.authorized_dir_ids!.includes(d))
      ) {
        notes.push(
          `proposed_write_unauthorized_dir:${proposedWriteGroupKey(w)}`,
        );
      }
      if (
        input.authorized_dir_ids.length === 1 &&
        !arraysExactSorted(w.related_dir_ids, input.authorized_dir_ids)
      ) {
        notes.push(
          `proposed_write_dirs_not_exact:${proposedWriteGroupKey(w)}`,
        );
      }
    }
    const writeCorrects = [...(w.corrects_fact_ids ?? [])].map(String).sort();
    if (JSON.stringify(writeCorrects) !== JSON.stringify(expectedCorrects)) {
      notes.push(
        `proposed_write_corrects_mismatch:${proposedWriteGroupKey(w)}:${writeCorrects.join(",")}`,
      );
    }
    if (!statementMatchesRaw(w.statement, input.user_statement)) {
      notes.push(`proposed_write_statement_not_raw:${proposedWriteGroupKey(w)}`);
    }
    if (w.provenance.length === 0) {
      notes.push(`proposed_write_empty_provenance:${proposedWriteGroupKey(w)}`);
    }
    for (const loc of w.provenance) {
      allLocators.push({
        writeKey: proposedWriteGroupKey(w),
        locator: loc,
        write: w,
      });
      if (loc.extracted_index == null) {
        notes.push(`locator_null_extracted_index:${proposedWriteGroupKey(w)}`);
      }
      if (loc.statement_basis !== "raw_user_statement") {
        notes.push(`locator_bad_statement_basis:${loc.extracted_index}`);
      }
      if (loc.source_turn_id !== input.expected_source_turn_id) {
        notes.push(
          `locator_bad_source_turn:${loc.extracted_index}:${loc.source_turn_id}`,
        );
      }
      if (!quoteGroundedInUserStatement(loc.source_quote, input.user_statement)) {
        notes.push(`locator_quote_ungrounded:${loc.extracted_index}`);
      }
    }
  }

  const seenIndexes = new Set<number>();
  for (const { locator } of allLocators) {
    if (locator.extracted_index == null) {
      notes.push("locator_null_extracted_index");
      continue;
    }
    if (seenIndexes.has(locator.extracted_index)) {
      notes.push(`locator_duplicated_index:${locator.extracted_index}`);
    }
    seenIndexes.add(locator.extracted_index);
  }

  const usedLocatorKeys = new Set<string>();
  for (const it of persistable) {
    const match = allLocators.find(({ locator }) => {
      const key = `${locator.extracted_index}:${locator.extracted_text ?? ""}`;
      if (usedLocatorKeys.has(key)) return false;
      if (locator.extracted_index !== it.index) return false;
      const textOk =
        locator.extracted_text != null &&
        (locator.extracted_text === it.text ||
          statementsContentLinked(locator.extracted_text, it.text));
      const quoteOk =
        locator.source_quote != null &&
        (locator.source_quote === it.source_quote ||
          statementsContentLinked(locator.source_quote, it.source_quote));
      return Boolean(textOk && quoteOk);
    });
    if (!match) {
      notes.push(`extracted_item_missing_locator:${it.index}`);
      continue;
    }
    usedLocatorKeys.add(
      `${match.locator.extracted_index}:${match.locator.extracted_text ?? ""}`,
    );
  }
  for (const { locator } of allLocators) {
    if (locator.extracted_index == null) continue;
    const key = `${locator.extracted_index}:${locator.extracted_text ?? ""}`;
    if (!usedLocatorKeys.has(key)) {
      const covered = persistable.some((it) => it.index === locator.extracted_index);
      if (!covered) {
        notes.push(`locator_without_extracted_item:${locator.extracted_index}`);
      }
    }
  }

  if (requireAudit) {
    if (input.interpretation_writes == null) {
      notes.push("interpretation_writes_missing");
    } else if (
      input.interpretation_writes.length === 0 &&
      input.proposed_writes.length > 0
    ) {
      notes.push("interpretation_writes_empty");
    } else {
      const auditAll = [...input.interpretation_writes];
      if (auditAll.length !== input.proposed_writes.length) {
        notes.push(
          `interpretation_writes_count_mismatch:got=${auditAll.length}:expected=${input.proposed_writes.length}`,
        );
      }
      for (const a of auditAll) {
        if (!expectedWriteKinds.has(a.kind)) {
          notes.push(`unexpected_interpretation_write_kind:${a.kind}`);
        }
      }
      const usedAudit = new Set<number>();
      for (const w of input.proposed_writes) {
        const auditIdx = auditAll.findIndex(
          (a, idx) =>
            !usedAudit.has(idx) &&
            a.kind === w.kind &&
            a.fact_role === (w.fact_roles[0] ?? "") &&
            a.dir_id === (w.related_dir_ids[0] ?? ""),
        );
        if (auditIdx < 0) {
          notes.push(
            `interpretation_write_missing_group:${proposedWriteGroupKey(w)}`,
          );
          continue;
        }
        usedAudit.add(auditIdx);
        const audit = auditAll[auditIdx]!;
        if (audit.status !== w.status) {
          notes.push(
            `interpretation_status_mismatch:${proposedWriteGroupKey(w)}:${audit.status}`,
          );
        }
        if (audit.verification_level !== w.verification_level) {
          notes.push(
            `interpretation_vl_mismatch:${proposedWriteGroupKey(w)}:${audit.verification_level}`,
          );
        }
        const auditCorrects = [...(audit.corrects_fact_ids ?? [])]
          .map(String)
          .sort();
        const writeCorrects = [...(w.corrects_fact_ids ?? [])].map(String).sort();
        if (JSON.stringify(auditCorrects) !== JSON.stringify(writeCorrects)) {
          notes.push(
            `interpretation_corrects_mismatch:${proposedWriteGroupKey(w)}`,
          );
        }
        if (!locatorsContentEqual(audit.locators, w.provenance)) {
          notes.push(
            `interpretation_locator_content_mismatch:${proposedWriteGroupKey(w)}`,
          );
        }
        // Exact locator field presence — fail on missing/extra/dup indexes.
        if (audit.locators.length !== w.provenance.length) {
          notes.push(
            `interpretation_locator_count_mismatch:${proposedWriteGroupKey(w)}`,
          );
        }
        const auditIdxSeen = new Set<number>();
        for (const loc of audit.locators) {
          if (loc.extracted_index == null) {
            notes.push(
              `interpretation_locator_null_index:${proposedWriteGroupKey(w)}`,
            );
            continue;
          }
          if (auditIdxSeen.has(loc.extracted_index)) {
            notes.push(
              `interpretation_locator_duplicated:${loc.extracted_index}`,
            );
          }
          auditIdxSeen.add(loc.extracted_index);
          const peer = w.provenance.find(
            (p) => p.extracted_index === loc.extracted_index,
          );
          if (!peer) {
            notes.push(
              `interpretation_locator_extra:${loc.extracted_index}`,
            );
            continue;
          }
          if (loc.source_turn_id !== peer.source_turn_id) {
            notes.push(
              `interpretation_locator_source_turn_mismatch:${loc.extracted_index}`,
            );
          }
          if (loc.statement_basis !== peer.statement_basis) {
            notes.push(
              `interpretation_locator_statement_basis_mismatch:${loc.extracted_index}`,
            );
          }
          if (loc.extracted_text !== peer.extracted_text) {
            notes.push(
              `interpretation_locator_extracted_text_mismatch:${loc.extracted_index}`,
            );
          }
          if (loc.source_quote !== peer.source_quote) {
            notes.push(
              `interpretation_locator_source_quote_mismatch:${loc.extracted_index}`,
            );
          }
        }
        for (const peer of w.provenance) {
          if (
            peer.extracted_index != null &&
            !audit.locators.some((l) => l.extracted_index === peer.extracted_index)
          ) {
            notes.push(
              `interpretation_locator_missing:${peer.extracted_index}`,
            );
          }
        }
      }
      for (let i = 0; i < auditAll.length; i++) {
        if (!usedAudit.has(i)) {
          notes.push(
            `interpretation_write_extra_group:${auditAll[i]!.kind}|${auditAll[i]!.fact_role}|${auditAll[i]!.dir_id}`,
          );
        }
      }
    }
  }

  const delta = realityFactCoreDelta(input.before, input.after);
  if (delta.removed.length > 0) {
    notes.push(`unexpected_fact_removals:${delta.removed.length}`);
  }
  const changed = [
    ...delta.added,
    ...delta.modified.map((m) => m.after),
  ];

  if (input.allow_no_writes) {
    if (changed.length > 0 || realityWrites.length > 0) {
      notes.push("unexpected_fact_writes");
    }
    return { ok: notes.length === 0, notes };
  }

  if (realityWrites.length === 0) {
    notes.push("expected_proposed_writes_missing");
  }
  if (changed.length === 0) {
    notes.push("expected_fact_writes_missing");
  }

  const usedFactIds = new Set<string>();
  for (const w of realityWrites) {
    const expectedPersist = expectedPersistedRealityFactFromProposedWrite(w);
    const writeCorrects = [...(w.corrects_fact_ids ?? [])].map(String).sort();
    const match = changed.find(
      (f) =>
        !usedFactIds.has(f.fact_id) &&
        f.source_turn_id === input.expected_source_turn_id &&
        statementMatchesRaw(f.statement, input.user_statement) &&
        arraysExactSorted(f.fact_roles, w.fact_roles) &&
        arraysExactSorted(f.related_dir_ids, w.related_dir_ids) &&
        f.verification_level === expectedPersist.verification_level &&
        f.status === expectedPersist.status &&
        f.user_confirmed === expectedPersist.user_confirmed &&
        f.source_stage === expectedPersist.source_stage &&
        arraysExactSorted(f.corrects_fact_ids, writeCorrects),
    );
    if (!match) {
      notes.push(`proposed_write_unmapped_fact:${proposedWriteGroupKey(w)}`);
      continue;
    }
    if (!arraysExactSorted(match.corrects_fact_ids, expectedCorrects)) {
      notes.push(
        `fact_corrects_mismatch:${match.fact_id}:${match.corrects_fact_ids.join(",")}`,
      );
    }
    usedFactIds.add(match.fact_id);
  }
  for (const f of changed) {
    if (f.source_turn_id !== input.expected_source_turn_id) {
      notes.push(`bad_source_turn:${f.fact_id}:${String(f.source_turn_id)}`);
    }
    if (!usedFactIds.has(f.fact_id)) {
      notes.push(`extra_unmapped_fact:${f.fact_id}`);
    }
    if (!arraysExactSorted(f.corrects_fact_ids, expectedCorrects)) {
      // Catch unexpected corrects even on otherwise-unmapped extras.
      if (!notes.some((n) => n.startsWith(`fact_corrects_mismatch:${f.fact_id}:`))) {
        notes.push(
          `fact_corrects_mismatch:${f.fact_id}:${f.corrects_fact_ids.join(",")}`,
        );
      }
    }
  }
  if (realityWrites.length > 0 && changed.length !== realityWrites.length) {
    notes.push(
      `fact_vs_proposed_write_count:facts=${changed.length}:writes=${realityWrites.length}`,
    );
  }

  return { ok: notes.length === 0, notes };
}

/**
 * R2 explicit: every new/changed RealityFact must match expected role/DIR/VL/source.
 * Shared by Live runner and offline negative tests.
 */
export function assertPendingExplicitFactWrites(input: {
  before: readonly RealityFactCore[];
  after: readonly RealityFactCore[];
  expected_source_turn_id: string;
  expected_statement: string;
  expected_fact_role: string;
  expected_related_dir_id: string;
  expected_verification_level: string;
  expected_status?: string;
  expected_user_confirmed?: boolean;
  expected_source_stage?: string;
  expected_fact_count?: number;
}): { ok: boolean; notes: string[] } {
  const notes: string[] = [];
  const expectedCount = input.expected_fact_count ?? 1;
  const expectedStatus = input.expected_status ?? "unverified";
  const expectedConfirmed = input.expected_user_confirmed ?? false;
  const expectedStage = input.expected_source_stage ?? "collecting";
  const delta = realityFactCoreDelta(input.before, input.after);
  if (delta.removed.length > 0) {
    notes.push(`unexpected_fact_removals:${delta.removed.length}`);
  }
  const changed = [
    ...delta.added,
    ...delta.modified.map((m) => m.after),
  ];
  if (changed.length !== expectedCount) {
    notes.push(
      `explicit_fact_count:got=${changed.length}:expected=${expectedCount}`,
    );
  }
  for (const f of changed) {
    if (f.source_turn_id !== input.expected_source_turn_id) {
      notes.push(`explicit_bad_source_turn:${f.fact_id}`);
    }
    if (f.verification_level !== input.expected_verification_level) {
      notes.push(
        `explicit_bad_verification:${f.fact_id}:${f.verification_level}`,
      );
    }
    if (f.status !== expectedStatus) {
      notes.push(`explicit_bad_status:${f.fact_id}:${f.status}`);
    }
    if (f.user_confirmed !== expectedConfirmed) {
      notes.push(
        `explicit_bad_user_confirmed:${f.fact_id}:${String(f.user_confirmed)}`,
      );
    }
    if (f.source_stage !== expectedStage) {
      notes.push(`explicit_bad_source_stage:${f.fact_id}:${f.source_stage}`);
    }
    if (
      !arraysExactSorted(f.fact_roles, [input.expected_fact_role]) ||
      f.fact_roles.length === 0
    ) {
      notes.push(`explicit_bad_roles:${f.fact_id}:${f.fact_roles.join(",")}`);
    }
    if (
      !arraysExactSorted(f.related_dir_ids, [input.expected_related_dir_id])
    ) {
      notes.push(`explicit_bad_dirs:${f.fact_id}:${f.related_dir_ids.join(",")}`);
    }
    if (
      !statementsContentLinked(f.statement, input.expected_statement) &&
      f.statement.trim() !== input.expected_statement.trim()
    ) {
      notes.push(`explicit_statement_unlinked:${f.fact_id}`);
    }
  }
  return { ok: notes.length === 0, notes };
}

/**
 * R2 confirm_constraint: exact Constraint + companion RealityFact deltas.
 */
export function assertConfirmConstraintWrites(input: {
  before_facts: readonly RealityFactCore[];
  after_facts: readonly RealityFactCore[];
  before_constraints: readonly ConstraintCore[];
  after_constraints: readonly ConstraintCore[];
  expected_source_turn_id: string;
  expected_statement: string;
  expected_fact_role: string;
  expected_related_dir_id: string;
  expected_verification_level: string;
  expected_user_confirmed: boolean;
  expected_constraint_status?: string;
  expected_constraint_category?: string;
  expected_constraint_rigidity?: string;
  expected_constraint_source_stage?: string;
  expected_companion_status?: string;
  expected_companion_user_confirmed?: boolean;
  expected_companion_source_stage?: string;
  expected_constraint_count?: number;
  expected_companion_fact_count?: number;
}): { ok: boolean; notes: string[] } {
  const notes: string[] = [];
  const expectedCst = input.expected_constraint_count ?? 1;
  const expectedFacts = input.expected_companion_fact_count ?? 1;
  const expectedCstStatus = input.expected_constraint_status ?? "unverified";
  const expectedCstStage =
    input.expected_constraint_source_stage ?? "collecting";
  const expectedCompanionStatus = input.expected_companion_status ?? "unverified";
  const expectedCompanionConfirmed =
    input.expected_companion_user_confirmed ?? false;
  const expectedCompanionStage =
    input.expected_companion_source_stage ?? "collecting";
  const cDelta = constraintCoreDelta(
    input.before_constraints,
    input.after_constraints,
  );
  const fDelta = realityFactCoreDelta(input.before_facts, input.after_facts);
  if (cDelta.removed.length > 0) {
    notes.push(`unexpected_constraint_removals:${cDelta.removed.length}`);
  }
  if (fDelta.removed.length > 0) {
    notes.push(`unexpected_fact_removals:${fDelta.removed.length}`);
  }
  const constraints = [
    ...cDelta.added,
    ...cDelta.modified.map((m) => m.after),
  ];
  const facts = [
    ...fDelta.added,
    ...fDelta.modified.map((m) => m.after),
  ];
  if (constraints.length !== expectedCst) {
    notes.push(
      `confirm_constraint_count:got=${constraints.length}:expected=${expectedCst}`,
    );
  }
  if (facts.length !== expectedFacts) {
    notes.push(
      `confirm_companion_fact_count:got=${facts.length}:expected=${expectedFacts}`,
    );
  }
  for (const c of constraints) {
    if (c.source_turn_id !== input.expected_source_turn_id) {
      notes.push(`confirm_constraint_bad_source:${c.constraint_id}`);
    }
    if (c.verification_level !== input.expected_verification_level) {
      notes.push(
        `confirm_constraint_bad_vl:${c.constraint_id}:${c.verification_level}`,
      );
    }
    if (c.verification_level === "none" || c.verification_level === "user_estimate") {
      notes.push(`confirm_constraint_forbidden_vl:${c.verification_level}`);
    }
    if (c.user_confirmed !== input.expected_user_confirmed) {
      notes.push(
        `confirm_constraint_bad_user_confirmed:${String(c.user_confirmed)}`,
      );
    }
    if (c.status !== expectedCstStatus) {
      notes.push(`confirm_constraint_bad_status:${c.constraint_id}:${c.status}`);
    }
    if (c.source_stage !== expectedCstStage) {
      notes.push(
        `confirm_constraint_bad_source_stage:${c.constraint_id}:${c.source_stage || "missing"}`,
      );
    }
    if (
      input.expected_constraint_category != null &&
      c.category !== input.expected_constraint_category
    ) {
      notes.push(
        `confirm_constraint_bad_category:${c.constraint_id}:${String(c.category)}`,
      );
    }
    if (
      input.expected_constraint_rigidity != null &&
      c.rigidity !== input.expected_constraint_rigidity
    ) {
      notes.push(
        `confirm_constraint_bad_rigidity:${c.constraint_id}:${String(c.rigidity)}`,
      );
    }
    if (
      !statementsContentLinked(c.statement, input.expected_statement) &&
      c.statement.trim() !== input.expected_statement.trim()
    ) {
      notes.push(`confirm_constraint_statement_unlinked:${c.constraint_id}`);
    }
    if (
      !arraysExactSorted(c.related_dir_ids, [input.expected_related_dir_id])
    ) {
      notes.push(`confirm_constraint_bad_dirs:${c.constraint_id}`);
    }
  }
  for (const f of facts) {
    if (f.source_turn_id !== input.expected_source_turn_id) {
      notes.push(`confirm_companion_bad_source:${f.fact_id}`);
    }
    if (f.verification_level !== input.expected_verification_level) {
      notes.push(
        `confirm_companion_bad_vl:${f.fact_id}:${f.verification_level}`,
      );
    }
    if (f.status !== expectedCompanionStatus) {
      notes.push(`confirm_companion_bad_status:${f.fact_id}:${f.status}`);
    }
    if (f.user_confirmed !== expectedCompanionConfirmed) {
      notes.push(
        `confirm_companion_bad_user_confirmed:${f.fact_id}:${String(f.user_confirmed)}`,
      );
    }
    if (f.source_stage !== expectedCompanionStage) {
      notes.push(
        `confirm_companion_bad_source_stage:${f.fact_id}:${f.source_stage}`,
      );
    }
    if (!arraysExactSorted(f.fact_roles, [input.expected_fact_role])) {
      notes.push(`confirm_companion_bad_roles:${f.fact_id}`);
    }
    if (!arraysExactSorted(f.related_dir_ids, [input.expected_related_dir_id])) {
      notes.push(`confirm_companion_bad_dirs:${f.fact_id}`);
    }
    if (
      !statementsContentLinked(f.statement, input.expected_statement) &&
      f.statement.trim() !== input.expected_statement.trim()
    ) {
      notes.push(`confirm_companion_statement_unlinked:${f.fact_id}`);
    }
  }
  return { ok: notes.length === 0, notes };
}

export const LANGUAGE_REVIEW_CHECK_KEYS = [
  "locale_correct",
  "naturalness_ok",
  "no_unnecessary_mix",
  "answers_user_intent",
  "no_internal_leak",
  "faithful_to_user_input",
] as const;

export function languageReviewChecksComplete(
  checks: LanguageReviewEntry["checks"] | null | undefined,
): { ok: boolean; notes: string[] } {
  const notes: string[] = [];
  if (!checks || typeof checks !== "object") {
    return { ok: false, notes: ["checks_missing"] };
  }
  for (const key of LANGUAGE_REVIEW_CHECK_KEYS) {
    const v = checks[key];
    if (v !== true) {
      notes.push(
        v === false
          ? `check_false:${key}`
          : v == null
            ? `check_missing:${key}`
            : `check_invalid_type:${key}`,
      );
    }
  }
  return { ok: notes.length === 0, notes };
}

export type LanguageReviewFinalizeResult = {
  ok: boolean;
  verdict: "PASS" | "NOT PASS";
  notes: string[];
  reviewed_pass: number;
  reviewed_fail: number;
  reviewed_pending: number;
  ineligible_marked_pass: string[];
};

/**
 * Finalize language review against the canonical 57-case Live inventory.
 * Does not call models. A self-consistent 1-case set can never PASS.
 * language_review=pass requires reviewer + ISO-8601 TZ reviewed_at + six checks === true.
 */
export type LanguageReviewEvidenceRow = {
  outcome: string;
  generation_completed?: boolean;
  response_text?: string | null;
  question_text?: string | null;
  harness_ok?: boolean;
  http_request_verified?: boolean | "not_verified";
  model_identity_ok?: boolean;
  served_model?: string | null;
  served_provider?: string | null;
  /** When false, per-case evidence file missing or case_id mismatch. */
  evidence_file_ok?: boolean;
  locale?: string | null;
  stage?: string | null;
  scenario?: string | null;
  input_statement?: string | null;
  script_sanity?: string | null;
  require_response?: boolean | null;
  require_question?: boolean | null;
  primary_call_count?: number | null;
  http_request_count?: number | null;
  successful_response_count?: number | null;
  reasoning_effort_observed?: string | null;
  reasoning_effort_requested?: string | null;
};

/** Single Primary invoke → one OpenRouter Responses request for H5-R4 Live. */
export const H5R4_EXPECTED_PRIMARY_CALL_COUNT = 1 as const;
export const H5R4_EXPECTED_HTTP_REQUEST_COUNT = 1 as const;
export const H5R4_EXPECTED_SUCCESSFUL_RESPONSE_COUNT = 1 as const;
export const H5R4_EXPECTED_REASONING_EFFORT = "high" as const;

export function evaluateEvidenceInvocationIntegrity(
  ev: LanguageReviewEvidenceRow,
): { ok: boolean; notes: string[] } {
  const notes: string[] = [];
  if (ev.primary_call_count !== H5R4_EXPECTED_PRIMARY_CALL_COUNT) {
    notes.push(`primary_call_count=${String(ev.primary_call_count)}`);
  }
  if (ev.http_request_count !== H5R4_EXPECTED_HTTP_REQUEST_COUNT) {
    notes.push(`http_request_count=${String(ev.http_request_count)}`);
  }
  if (
    ev.successful_response_count !== H5R4_EXPECTED_SUCCESSFUL_RESPONSE_COUNT
  ) {
    notes.push(
      `successful_response_count=${String(ev.successful_response_count)}`,
    );
  }
  if (ev.reasoning_effort_observed !== H5R4_EXPECTED_REASONING_EFFORT) {
    notes.push(
      `reasoning_effort_observed=${String(ev.reasoning_effort_observed)}`,
    );
  }
  if (typeof ev.require_response !== "boolean") {
    notes.push("require_response_not_boolean");
  }
  if (typeof ev.require_question !== "boolean") {
    notes.push("require_question_not_boolean");
  }
  if (!(ev.input_statement ?? "").trim()) {
    notes.push("input_statement_empty");
  }
  if (ev.require_response === true && !(ev.response_text ?? "").trim()) {
    notes.push("response_text_empty_required");
  }
  if (ev.require_question === true && !(ev.question_text ?? "").trim()) {
    notes.push("question_text_empty_required");
  }
  if (ev.script_sanity !== "pass") {
    notes.push(`script_sanity_${String(ev.script_sanity ?? "missing")}`);
  }
  return { ok: notes.length === 0, notes };
}

export function expectedReviewInputSha256ForEvidence(
  caseId: string,
  ev: LanguageReviewEvidenceRow,
): string {
  return computeReviewInputSha256({
    case_id: caseId,
    locale: ev.locale ?? "",
    stage: ev.stage ?? "",
    scenario: ev.scenario ?? "",
    input_statement: ev.input_statement ?? "",
    response_text: ev.response_text ?? "",
    question_text: ev.question_text ?? "",
  });
}

export function finalizeLanguageReview(input: {
  evidence_case_ids: readonly string[];
  evidence_by_id: Record<string, LanguageReviewEvidenceRow>;
  manifest_entries: readonly LanguageReviewEntry[];
  summary?: {
    total_cases?: number;
    harness_ok?: number;
    semantic_failed?: number;
    transport_blocked?: number;
    not_run?: number;
  } | null;
}): LanguageReviewFinalizeResult {
  const notes: string[] = [];
  const evidenceIds = [...input.evidence_case_ids];
  const inventory = compareToCanonicalInventory(evidenceIds);
  if (!inventory.ok) {
    notes.push(...inventory.notes.map((n) => `evidence_${n}`));
  }

  const manifestIds = input.manifest_entries.map((e) => e.case_id);
  const manifestInventory = compareToCanonicalInventory(manifestIds);
  if (!manifestInventory.ok) {
    notes.push(...manifestInventory.notes.map((n) => `manifest_${n}`));
  }

  const s = input.summary;
  if (!s) {
    notes.push("summary_missing");
  } else {
    if ((s.total_cases ?? -1) !== H5R4_TOTAL_CASES) {
      notes.push(`summary_total_cases_not_${H5R4_TOTAL_CASES}`);
    }
    if ((s.harness_ok ?? -1) !== H5R4_TOTAL_CASES) {
      notes.push(`summary_harness_ok_not_${H5R4_TOTAL_CASES}`);
    }
    if ((s.semantic_failed ?? -1) !== 0) notes.push("summary_semantic_failed_nonzero");
    if ((s.transport_blocked ?? -1) !== 0) {
      notes.push("summary_transport_blocked_nonzero");
    }
    if ((s.not_run ?? -1) !== 0) notes.push("summary_not_run_nonzero");
  }

  let reviewed_pass = 0;
  let reviewed_fail = 0;
  let reviewed_pending = 0;
  const ineligible_marked_pass: string[] = [];

  for (const id of H5R4_CANONICAL_CASE_IDS) {
    const ev = input.evidence_by_id[id];
    if (!ev) {
      notes.push(`evidence_row_missing:${id}`);
      continue;
    }
    if (ev.evidence_file_ok === false) {
      notes.push(`evidence_file_invalid:${id}`);
    }
    const identity = assertStrictModelIdentity({
      served_model: ev.served_model,
      served_provider: ev.served_provider,
    });
    const httpOk = ev.http_request_verified === true;
    const invocation = evaluateEvidenceInvocationIntegrity(ev);
    const caseEligible =
      ev.outcome === "verified" &&
      ev.generation_completed === true &&
      Boolean((ev.response_text ?? "").trim()) &&
      ev.harness_ok === true &&
      httpOk &&
      identity.ok === true &&
      ev.served_model === H5R4_REQUESTED_MODEL &&
      ev.evidence_file_ok !== false &&
      invocation.ok;
    if (!caseEligible) {
      notes.push(`case_evidence_ineligible:${id}`);
      notes.push(...invocation.notes.map((n) => `${n}:${id}`));
    }
  }

  for (const entry of input.manifest_entries) {
    const ev = input.evidence_by_id[entry.case_id];
    const identity =
      ev == null
        ? { ok: false }
        : assertStrictModelIdentity({
            served_model: ev.served_model,
            served_provider: ev.served_provider,
          });
    const httpOk = ev?.http_request_verified === true;
    const invocation = ev
      ? evaluateEvidenceInvocationIntegrity(ev)
      : { ok: false, notes: ["evidence_missing"] };
    const ineligible =
      !ev ||
      ev.evidence_file_ok === false ||
      ev.outcome !== "verified" ||
      ev.generation_completed !== true ||
      !(ev.response_text ?? "").trim() ||
      ev.harness_ok !== true ||
      !httpOk ||
      identity.ok !== true ||
      ev.served_model !== H5R4_REQUESTED_MODEL ||
      !invocation.ok;

    if (entry.language_review === "pass") {
      const checks = languageReviewChecksComplete(entry.checks);
      const reviewerOk =
        typeof entry.reviewer === "string" && entry.reviewer.trim().length > 0;
      const reviewedAtOk = isValidIso8601(entry.reviewed_at);
      const expectedHash = ev
        ? expectedReviewInputSha256ForEvidence(entry.case_id, ev)
        : null;
      const hashOk =
        isValidReviewInputSha256(entry.review_input_sha256) &&
        expectedHash != null &&
        entry.review_input_sha256 === expectedHash;
      if (ineligible) {
        ineligible_marked_pass.push(entry.case_id);
        notes.push(`ineligible_pass:${entry.case_id}`);
        notes.push(
          ...invocation.notes.map((n) => `pass_${n}:${entry.case_id}`),
        );
      } else if (!reviewerOk) {
        notes.push(`pass_missing_reviewer:${entry.case_id}`);
      } else if (!reviewedAtOk) {
        notes.push(`pass_invalid_reviewed_at:${entry.case_id}`);
      } else if (!checks.ok) {
        notes.push(
          ...checks.notes.map((n) => `pass_${n}:${entry.case_id}`),
        );
      } else if (!isValidReviewInputSha256(entry.review_input_sha256)) {
        notes.push(`pass_review_input_sha256_missing:${entry.case_id}`);
      } else if (!hashOk) {
        notes.push(`pass_review_input_sha256_mismatch:${entry.case_id}`);
      } else {
        reviewed_pass += 1;
      }
    } else if (entry.language_review === "fail") {
      reviewed_fail += 1;
    } else {
      reviewed_pending += 1;
    }
  }

  const allPass =
    notes.length === 0 &&
    reviewed_fail === 0 &&
    reviewed_pending === 0 &&
    ineligible_marked_pass.length === 0 &&
    reviewed_pass === H5R4_TOTAL_CASES;

  return {
    ok: allPass,
    verdict: allPass ? "PASS" : "NOT PASS",
    notes,
    reviewed_pass,
    reviewed_fail,
    reviewed_pending,
    ineligible_marked_pass,
  };
}

/** Safe answer_interpretation item snapshot for evidence (bounded). */
export type SummarizedExtractedItem = {
  extracted_index: number | null;
  semantic_kind: string | null;
  certainty: string | null;
  source_quote: string | null;
  text_preview: string | null;
  role_code_hint: string | null;
  /** Only when model provided the key — never invent. */
  source_turn_id?: string | null;
  source_turn_id_presence: "absent" | "present";
};

/**
 * Idempotent extracted-item summarizer.
 * Accepts Primary raw items (`text`) or already-summarized evidence (`text_preview`).
 * Never invents source_turn_id; preserves presence vs absent.
 */
export function summarizeExtractedItem(
  raw: unknown,
  options?: { extracted_index?: number },
): SummarizedExtractedItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const it = raw as Record<string, unknown>;

  const textSource =
    typeof it.text === "string"
      ? it.text
      : typeof it.text_preview === "string"
        ? it.text_preview
        : null;
  const text =
    textSource != null ? redactUserFacingText(textSource, 400) : null;

  const quoteSource =
    typeof it.source_quote === "string" ? it.source_quote : null;
  const quote =
    quoteSource != null ? redactUserFacingText(quoteSource, 400) : null;

  const presenceDeclared =
    it.source_turn_id_presence === "absent" ||
    it.source_turn_id_presence === "present"
      ? it.source_turn_id_presence
      : null;
  const hasSourceTurn = Object.prototype.hasOwnProperty.call(
    it,
    "source_turn_id",
  );
  const source_turn_id_presence =
    presenceDeclared ?? (hasSourceTurn ? "present" : "absent");

  const extracted_index =
    typeof options?.extracted_index === "number"
      ? options.extracted_index
      : typeof it.extracted_index === "number"
        ? it.extracted_index
        : null;

  return {
    extracted_index,
    semantic_kind:
      typeof it.semantic_kind === "string" ? it.semantic_kind : null,
    certainty: typeof it.certainty === "string" ? it.certainty : null,
    source_quote: quote,
    text_preview: text,
    role_code_hint:
      typeof it.role_code_hint === "string" ? it.role_code_hint : null,
    source_turn_id_presence,
    ...(source_turn_id_presence === "present"
      ? {
          source_turn_id:
            typeof it.source_turn_id === "string"
              ? it.source_turn_id
              : it.source_turn_id === null
                ? null
                : null,
        }
      : {}),
  };
}

/**
 * Normalize Observer/Primary extracted items for R3 asserts without double-loss.
 * Preserves original extracted_index; requires non-empty text_preview for persistable use.
 */
export function normalizeExtractedItemsForAssert(
  items: readonly unknown[],
): ExtractedItemAssertInput[] {
  return items.map((raw, fallbackIndex) => {
    const summarized = summarizeExtractedItem(raw, {
      extracted_index:
        raw &&
        typeof raw === "object" &&
        !Array.isArray(raw) &&
        typeof (raw as { extracted_index?: unknown }).extracted_index ===
          "number"
          ? (raw as { extracted_index: number }).extracted_index
          : fallbackIndex,
    }) ?? {
      extracted_index: fallbackIndex,
      semantic_kind: null,
      certainty: null,
      source_quote: null,
      text_preview: null,
      role_code_hint: null,
      source_turn_id_presence: "absent" as const,
    };
    const index =
      typeof summarized.extracted_index === "number"
        ? summarized.extracted_index
        : fallbackIndex;
    return {
      index,
      text: String(summarized.text_preview ?? ""),
      source_quote: summarized.source_quote,
      semantic_kind: summarized.semantic_kind,
      certainty: summarized.certainty,
      source_turn_id_presence: summarized.source_turn_id_presence,
      source_turn_id: summarized.source_turn_id,
    };
  });
}
