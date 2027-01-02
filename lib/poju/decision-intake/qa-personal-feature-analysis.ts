/**
 * DI21-C — Independent per-turn Personal Feature Analysis service.
 *
 * Display artifact only. No DC / Understanding / Blueprint / Readiness writes.
 * Phase-1: basis uses structured term_id segments + SSOT render — never
 * Chinese free-text scan/replace as the main path; never runEvidenceSoftGenerate.
 *
 * Normative: docs/eastern-os/decision-intake-2.1/PERSONAL-FEATURE-ANALYSIS.md
 */

import { getCurrentLiunian } from "@/lib/calculations/liunian";
import { OPENROUTER_DEFAULT_TIMEOUT_MS } from "@/lib/llm/openrouter-shared";
import {
  bareMingliWordInPlain,
  encodeTermMarker,
} from "@/lib/llm/sanitize/term-marking";
import { termOf } from "@/lib/glossary/pojulife-terms";
import { toGlossaryLocale } from "@/lib/glossary/term-glossary";
import {
  callQaGptLunaJson,
  mapQaMaxOutputTokens,
  QA_LUNA_MAX_OUTPUT_TOKENS,
  type QaGptLunaJsonCallInput,
  type QaGptLunaJsonCallResult,
} from "@/lib/poju/qa-gpt-luna/call-json";
import { tryParseJsonObject } from "@/lib/poju/shared/json-tools";
import type { POJUSessionState } from "@/lib/poju/types";
import {
  allLocalChartSourceFieldsExist,
  buildPersonalProfileContext,
  hasUsableLocalChartModule,
  type PersonalProfileContext,
} from "./personal-profile-context";
import {
  buildQaPersonalFeatureAnalysisDeveloperPrompt,
  QA_PERSONAL_FEATURE_ANALYSIS_CALL_TYPE,
  QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT,
  QA_PERSONAL_FEATURE_ANALYSIS_PHASE,
} from "./qa-personal-feature-analysis-prompt";
import {
  containsHanIdeograph,
  isSourceFieldAllowedForTerm,
  type PfaAllowedTerm,
  withConsultationYearTerms,
} from "./pfa-semantic-projection";
import { isVernacularPersonalInsightText } from "./understanding-response-model";
import { buildPfaTurnProjection } from "./pfa-user-turn-payload";
import { projectPersonalProfileForUser } from "./understanding-user-context-projector";

export {
  buildPfaTurnProjection,
  measurePfaUserPayloadSizes,
} from "./pfa-user-turn-payload";

export {
  buildQaPersonalFeatureAnalysisDeveloperPrompt,
  QA_PERSONAL_FEATURE_ANALYSIS_CALL_TYPE,
  QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT,
  QA_PERSONAL_FEATURE_ANALYSIS_PHASE,
} from "./qa-personal-feature-analysis-prompt";

export const QA_PERSONAL_FEATURE_ANALYSIS_TIMEOUT_MS = OPENROUTER_DEFAULT_TIMEOUT_MS;
export const QA_PERSONAL_FEATURE_ANALYSIS_SCHEMA_VERSION =
  "di21-c-qa-personal-feature-v2" as const;

/** Model-owned statuses only. */
export type QaPersonalFeatureModelStatus = "available" | "none";

/** Full artifact statuses including code-owned. */
export type QaPersonalFeatureStatus =
  | QaPersonalFeatureModelStatus
  | "unavailable"
  | "failed"
  | "interrupted";

export type QaPersonalFeatureBasisTextSegment = {
  type: "text";
  text: string;
};

export type QaPersonalFeatureBasisTermSegment = {
  type: "term";
  term_id: string;
  source_fields: string[];
};

export type QaPersonalFeatureBasisSegment =
  | QaPersonalFeatureBasisTextSegment
  | QaPersonalFeatureBasisTermSegment;

const chapters=["pattern","tension","timing","checks"] as const;
export type DilemmaBook = {version:number; question:string; date:string; evidence:string[]};
export type QaPersonalFeatureModelOutput = {
  chapterSizes?: number[];
  status: QaPersonalFeatureModelStatus;
  plain_analysis: string;
  basis_segments: QaPersonalFeatureBasisSegment[];
  source_fields: string[];
  analysis_notes: string[];
};

export type QaPersonalFeatureArtifact = {
  book?: DilemmaBook;
  analysis_id: string;
  schema_version: typeof QA_PERSONAL_FEATURE_ANALYSIS_SCHEMA_VERSION;
  source_turn_id: string | null;
  source_question_id: string | null;
  attempt_id: string;
  session_id: string;
  status: QaPersonalFeatureStatus;
  plain_analysis: string;
  /** Code-composed target-language basis (compat / plain fallback). */
  basis_text: string;
  /** Deterministic SSOT-marked basis for Glossary / RichReading render. */
  basis_text_marked: string;
  /** Structured segments when status=available (schema v2). */
  basis_segments?: QaPersonalFeatureBasisSegment[];
  source_fields: string[];
  analysis_notes: string[];
  profile_hash: string | null;
  calculation_schema_version: string | null;
  locale: string;
  reason: string | null;
  created_at: string;
};

export type QaPersonalFeatureCallMeta = {
  source: "openrouter" | "test_hook" | "code";
  provider: string | null;
  model: string | null;
  latency_ms: number;
  attempt_count: 1;
  model_invoked: boolean;
  emit_summary: false;
  call_type: typeof QA_PERSONAL_FEATURE_ANALYSIS_CALL_TYPE;
};

export type QaPersonalFeatureResult = {
  artifact: QaPersonalFeatureArtifact;
  call_meta: QaPersonalFeatureCallMeta;
  session_unchanged: POJUSessionState;
};

export type QaPersonalFeatureLunaCaller = (
  input: QaGptLunaJsonCallInput,
) => Promise<QaGptLunaJsonCallResult>;

export type GenerateQaPersonalFeatureAnalysisInput = {
  session: POJUSessionState;
  source_turn_id?: string | null;
  source_question_id?: string | null;
  attempt_id?: string | null;
  user_statement?: string;
  current_question?: string | null;
  locale?: string;
  now?: string;
  signal?: AbortSignal;
  testLunaCaller?: QaPersonalFeatureLunaCaller;
  __testOnlyProfile?: PersonalProfileContext;
};

function newId(prefix: string): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") {
    return `${prefix}_${c.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function asString(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  const t = v.trim();
  return t.length > max ? t.slice(0, max) : t;
}

function asStringArray(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    if (out.length >= maxItems) break;
    const s = asString(item, maxLen);
    if (s) out.push(s);
  }
  return out;
}

function normalizeLocale(locale: string): string {
  return toGlossaryLocale(locale);
}

function isNonZhLocale(locale: string): boolean {
  return normalizeLocale(locale) !== "zh";
}

function parseBasisSegments(
  raw: unknown,
):
  | { ok: true; segments: QaPersonalFeatureBasisSegment[] }
  | { ok: false; reason: string; detail?: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, reason: "basis_segments_not_array" };
  }
  const segments: QaPersonalFeatureBasisSegment[] = [];
  for (let i = 0; i < raw.length && segments.length < 64; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, reason: "basis_segment_invalid", detail: `index_${i}` };
    }
    const row = item as Record<string, unknown>;
    const type = asString(row.type, 16).toLowerCase();
    if (type === "text") {
      const text = asString(row.text, 2000);
      if (!text) {
        return { ok: false, reason: "basis_text_segment_empty", detail: `index_${i}` };
      }
      segments.push({ type: "text", text });
      continue;
    }
    if (type === "term") {
      const term_id = asString(row.term_id, 80);
      const source_fields = asStringArray(row.source_fields, 8, 120);
      if (!term_id) {
        return { ok: false, reason: "basis_term_missing_id", detail: `index_${i}` };
      }
      if (!source_fields.length) {
        return {
          ok: false,
          reason: "basis_term_missing_source_fields",
          detail: term_id,
        };
      }
      segments.push({ type: "term", term_id, source_fields });
      continue;
    }
    return { ok: false, reason: "basis_segment_unknown_type", detail: type || `index_${i}` };
  }
  return { ok: true, segments };
}

/** Soft-visible surface for offline render checks (markers → soft labels). */
export function visibleSoftLabelsFromMarkedBasis(text: string): string {
  return text
    .replace(
      /⟦t:[a-zA-Z0-9_:]+\|((?:\\.|[^|\\])*?)(?:\|(?:\\.|[^|\\])*?)?⟧/g,
      (_m, soft: string) => soft.replace(/\\(.)/g, "$1"),
    )
    .replace(/⟦|⟧/g, "");
}

/**
 * Compose marked + plain basis from validated segments using SSOT only.
 * Does not scan Chinese free text for traditional terms.
 */
export function composeBasisFromSegments(input: {
  segments: QaPersonalFeatureBasisSegment[];
  locale: string;
  allowed: ReadonlyMap<string, PfaAllowedTerm>;
}):
  | { ok: true; basis_text: string; basis_text_marked: string }
  | { ok: false; reason: string; detail?: string } {
  const loc = normalizeLocale(input.locale);
  const plainParts: string[] = [];
  const markedParts: string[] = [];

  for (const seg of input.segments) {
    if (seg.type === "text") {
      plainParts.push(seg.text);
      markedParts.push(seg.text);
      continue;
    }
    const allowed = input.allowed.get(seg.term_id);
    if (!allowed) {
      return { ok: false, reason: "term_not_in_manifest", detail: seg.term_id };
    }
    const soft = termOf(seg.term_id, loc) || allowed.localized_name;
    if (!soft) {
      return { ok: false, reason: "term_missing_ssot_name", detail: seg.term_id };
    }
    // Soft slot = display label (termOf). Omit gloss so encode keeps soft visible;
    // GlossaryText / RichReadingText still resolve tooltip from slug via glossOf.
    plainParts.push(soft);
    markedParts.push(encodeTermMarker(seg.term_id, soft));
  }

  return {
    ok: true,
    basis_text: plainParts.join(""),
    basis_text_marked: markedParts.join(""),
  };
}

export function parseQaPersonalFeatureModelOutput(
  raw: string, dilemma=false,
):
  | { ok: true; output: QaPersonalFeatureModelOutput }
  | { ok: false; reason: string; detail?: string } {
  const parsed = tryParseJsonObject(
    raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ""),
  );
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, reason: "invalid_json" };
  }
  const root = parsed as Record<string, unknown>;
  const statusRaw = asString(root.status, 32).toLowerCase();
  if (statusRaw === "unavailable" || statusRaw === "failed" || statusRaw === "interrupted") {
    return {
      ok: false,
      reason: "model_emitted_code_owned_status",
      detail: statusRaw,
    };
  }
  if (statusRaw !== "available" && statusRaw !== "none") {
    return { ok: false, reason: "invalid_status", detail: statusRaw || "(empty)" };
  }

  const chapterSizes:number[]=[];
  if (dilemma && statusRaw==="available") {
    const reading=root.reading as Record<string,unknown>|undefined;
    const parts=chapters.map(key=>reading?.[key])
      .map(x=>typeof x==="string"? x.trim().replace(/\s*\n+\s*/gu,"\n").replace(/[^\S\n]+/gu," "):"");
    if (parts.some(x=>!x) || new Set(parts).size!==4 || parts.join("\n\n").length>4000)
      return {ok:false,reason:"incomplete_dilemma_reading"};
    const grouped=root.chapter_basis as Record<string,unknown>|undefined;
    const segments:QaPersonalFeatureBasisSegment[]=[];
    for (const key of chapters) {
      const rows=grouped?.[key];
      if (!Array.isArray(rows) || !rows.length || rows.length+segments.length>64)
        return {ok:false,reason:"invalid_chapter_basis"};
      const parsed=parseBasisSegments(rows);
      if (!parsed.ok) return parsed;
      if (!parsed.segments.some(s=>s.type==="text") ||
          ((key==="pattern" || key==="tension") && !parsed.segments.some(s=>s.type==="term")))
        return {ok:false,reason:"missing_chapter_grounding"};
      chapterSizes.push(parsed.segments.length);
      segments.push(...parsed.segments);
    }
    root.basis_segments=segments;
    root.plain_analysis=parts.join("\n\n");
  }
  // Legacy free-text basis_text without segments is rejected on main path.
  if (statusRaw === "available" && root.basis_segments == null && root.basis_text != null) {
    return { ok: false, reason: "legacy_basis_text_rejected" };
  }

  const segmentsParsed = parseBasisSegments(root.basis_segments ?? []);
  if (!segmentsParsed.ok) {
    if (statusRaw === "none" && root.basis_segments == null) {
      return {
        ok: true,
        output: {
          status: "none",
          plain_analysis: asString(root.plain_analysis, 4000),
          basis_segments: [],
          source_fields: asStringArray(root.source_fields, 16, 120),
          analysis_notes: asStringArray(root.analysis_notes, 8, 240),
        },
      };
    }
    return segmentsParsed;
  }

  return {
    ok: true,
    output: {
      status: statusRaw,
      plain_analysis: asString(root.plain_analysis, 4000),
      ...(chapterSizes.length ? {chapterSizes} : {}),
      basis_segments: segmentsParsed.segments,
      source_fields: asStringArray(root.source_fields, 16, 120),
      analysis_notes: asStringArray(root.analysis_notes, 8, 240),
    },
  };
}

export function validateQaPersonalFeatureModelOutput(input: {
  output: QaPersonalFeatureModelOutput;
  profile: Pick<PersonalProfileContext, "structured" | "ziwei_closed_set">;
  locale: string;
  allowed_term_manifest: readonly PfaAllowedTerm[];
}):
  | { ok: true; output: QaPersonalFeatureModelOutput }
  | { ok: false; reason: string; detail?: string } {
  const { output, profile, locale, allowed_term_manifest } = input;
  if (output.status === "none") {
    return { ok: true, output };
  }
  if (!output.plain_analysis.trim()) {
    return { ok: false, reason: "available_missing_plain" };
  }
  if (!output.basis_segments.length) {
    return { ok: false, reason: "available_missing_basis_segments" };
  }
  if (!output.source_fields.length) {
    return { ok: false, reason: "available_missing_source_fields" };
  }
  if (!isVernacularPersonalInsightText(output.plain_analysis)) {
    return { ok: false, reason: "plain_has_classical_jargon" };
  }
  const bare = bareMingliWordInPlain(output.plain_analysis);
  if (bare) {
    return { ok: false, reason: "plain_bare_mingli", detail: bare };
  }
  if (isNonZhLocale(locale) && containsHanIdeograph(output.plain_analysis)) {
    return { ok: false, reason: "plain_contains_han", detail: "non_zh_locale" };
  }
  for (const note of output.analysis_notes) {
    if (isNonZhLocale(locale) && containsHanIdeograph(note)) {
      return { ok: false, reason: "notes_contain_han", detail: "non_zh_locale" };
    }
  }

  const allowed = new Map(
    allowed_term_manifest.map((t) => [t.term_id, t] as const),
  );
  const termSourceUnion = new Set<string>();
  let termSegmentCount = 0;

  for (const seg of output.basis_segments) {
    if (seg.type === "text") {
      if (isNonZhLocale(locale) && containsHanIdeograph(seg.text)) {
        return { ok: false, reason: "basis_text_contains_han", detail: "non_zh_locale" };
      }
      if (bareMingliWordInPlain(seg.text)) {
        return {
          ok: false,
          reason: "basis_text_bare_mingli",
          detail: bareMingliWordInPlain(seg.text) ?? undefined,
        };
      }
      continue;
    }
    termSegmentCount += 1;
    const allowedTerm = allowed.get(seg.term_id);
    if (!allowedTerm) {
      return { ok: false, reason: "term_not_in_manifest", detail: seg.term_id };
    }
    if (!seg.source_fields.length) {
      return {
        ok: false,
        reason: "basis_term_missing_source_fields",
        detail: seg.term_id,
      };
    }
    // Every cited source must be allowed for this term (exact or child of registered).
    for (const field of seg.source_fields) {
      if (!isSourceFieldAllowedForTerm(field, allowedTerm.source_fields)) {
        return {
          ok: false,
          reason: "term_source_not_allowed",
          detail: `${seg.term_id}:${field}`,
        };
      }
      if (!allLocalChartSourceFieldsExist(profile, [field])) {
        return {
          ok: false,
          reason: "invented_source_fields",
          detail: field,
        };
      }
      termSourceUnion.add(field);
    }
  }

  if (termSegmentCount === 0) {
    return { ok: false, reason: "available_missing_term_segments" };
  }

  // Root source_fields must exactly match the validated term-segment provenance set.
  const rootSet = new Set(output.source_fields);
  if (rootSet.size !== termSourceUnion.size) {
    return { ok: false, reason: "root_source_fields_mismatch" };
  }
  for (const f of rootSet) {
    if (!termSourceUnion.has(f)) {
      return {
        ok: false,
        reason: "root_source_fields_unrelated",
        detail: f,
      };
    }
  }
  if (!allLocalChartSourceFieldsExist(profile, output.source_fields)) {
    return { ok: false, reason: "invented_source_fields" };
  }
  return { ok: true, output };
}

function resolveLocale(session: POJUSessionState, locale?: string): string {
  return locale?.trim() || session.locked_output_locale || "zh";
}

function resolveDecisionGoal(session: POJUSessionState): string {
  const fromDc =
    session.decision_context?.definition?.decision_question?.trim() || "";
  if (fromDc) return fromDc;
  return (
    session.decision_understanding?.current_understanding?.decision_question?.trim() ||
    session.original_question?.trim() ||
    ""
  );
}

function resolveIntakeStage(session: POJUSessionState): string | null {
  return session.decision_understanding?.current_intake_layer ?? null;
}

export function buildQaPersonalFeatureUserPayload(input: {
  locale: string;
  profile: PersonalProfileContext;
  session: POJUSessionState;
  user_statement: string;
  current_question: string;
  source_turn_id: string | null;
  attempt_id: string;
}): {
  text: string;
  personal_profile: ReturnType<typeof projectPersonalProfileForUser>;
  user_object: Record<string, unknown>;
} {
  const personal_profile = projectPersonalProfileForUser(
    input.profile,
    input.locale,
  );
  const topic=input.session.dilemma_analysis;
  // A replacement starts at the user's proposal, not the confirmation
  // alone. A later manual retry must not import subsequent answers or the
  // superseded decision's facts. This projection never changes the real DC.
  const history=input.session.messages;
  const first=topic?.proposal ? history.findIndex(m=>m.role==="user" && m.client_id===topic.proposal) : 0;
  const last=topic ? history.findIndex(m=>m.role==="user" && m.client_id===topic.source) : history.length-1;
  const statements=topic && first>=0 && last>=first
    ? history.slice(first,last+1).filter(m=>m.role==="user" && !m.is_rejected)
    : [];
  const sources=new Set(statements.map(m=>m.client_id).filter(Boolean));
  const dc=input.session.decision_context;
  const context=topic && dc ? {...input.session,decision_context:{...dc,
    reality_facts:dc.reality_facts.filter(f=>f.source_turn_id && sources.has(f.source_turn_id)),
    constraints:dc.constraints.filter(c=>c.source_turn_id && sources.has(c.source_turn_id)),
  }} : input.session;
  const turn = buildPfaTurnProjection({
    session: context,
    formal_decision_goal: topic?.question ?? resolveDecisionGoal(input.session),
    current_question: input.current_question,
    user_utterance: input.user_statement,
    source_turn_id: input.source_turn_id,
    attempt_id: input.attempt_id,
    intake_stage: resolveIntakeStage(input.session),
  });
  const consultation=history.find(m=>m.role==="assistant" && m.client_id===topic?.assistant)?.timestamp;
  const date=consultation ? new Date(consultation) : null;
  // Use the same Li Chun calendar as the local engine, pinned to the original UTC day on retry.
  const annual=topic && date && Number.isFinite(date.getTime())
    ? getCurrentLiunian(new Date(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate(),12)) : null;
  if (annual && personal_profile.structured) {
    // Only the local, per-request projection receives the computed cycle.
    Object.assign(personal_profile.structured, {consultation_year: annual});
    personal_profile.allowed_term_manifest=withConsultationYearTerms(
      personal_profile.allowed_term_manifest??[], annual, input.locale);
  }
  const user_object = {
    language: input.locale,
    ...(topic ? {dilemma:{version:topic.version,question:topic.question,grounding:topic.quote,
      consultation_at:consultation ?? null, annual_cycle:annual,
      statements:statements.filter(m=>m.client_id!==topic.source &&
        (m.client_id===topic.proposal || input.session.intake_answer_sources?.some(row=>row.source_turn_id===m.client_id &&
          (row.turn_kind==="opening" || row.interpretation?.writes?.length)))).map(m=>m.content)}} : {}),
    turn,
    personal_profile,
  };
  return {
    text: JSON.stringify(user_object),
    personal_profile,
    user_object: user_object as unknown as Record<string, unknown>,
  };
}

function baseArtifact(input: {
  session: POJUSessionState;
  source_turn_id: string | null;
  source_question_id: string | null;
  attempt_id: string;
  locale: string;
  profile_hash: string | null;
  calculation_schema_version: string | null;
  now: string;
  status: QaPersonalFeatureStatus;
  reason: string | null;
  book?: DilemmaBook;
  plain_analysis?: string;
  basis_text?: string;
  basis_text_marked?: string;
  basis_segments?: QaPersonalFeatureBasisSegment[];
  source_fields?: string[];
  analysis_notes?: string[];
}): QaPersonalFeatureArtifact {
  return {
    ...(input.book ? {book:input.book} : {}),
    analysis_id: newId("pfa"),
    schema_version: QA_PERSONAL_FEATURE_ANALYSIS_SCHEMA_VERSION,
    source_turn_id: input.source_turn_id,
    source_question_id: input.source_question_id,
    attempt_id: input.attempt_id,
    session_id: input.session.session_id,
    status: input.status,
    plain_analysis: input.plain_analysis ?? "",
    basis_text: input.basis_text ?? "",
    basis_text_marked: input.basis_text_marked ?? "",
    ...(input.basis_segments ? { basis_segments: input.basis_segments } : {}),
    source_fields: input.source_fields ?? [],
    analysis_notes: input.analysis_notes ?? [],
    profile_hash: input.profile_hash,
    calculation_schema_version: input.calculation_schema_version,
    locale: input.locale,
    reason: input.reason,
    created_at: input.now,
  };
}

/**
 * Run one Personal Feature Analysis generation for a turn (or explicit retry).
 * Does not mutate session decision state. Exactly 0 or 1 Luna generation invokes.
 */
export async function generateQaPersonalFeatureAnalysis(
  input: GenerateQaPersonalFeatureAnalysisInput,
): Promise<QaPersonalFeatureResult> {
  const startedAt = Date.now();
  const now = input.now?.trim() || new Date().toISOString();
  const locale = resolveLocale(input.session, input.locale);
  const source_turn_id = input.source_turn_id?.trim() || null;
  const source_question_id = input.source_question_id?.trim() || null;
  const attempt_id = input.attempt_id?.trim() || newId("attempt");
  const user_statement = (input.user_statement ?? "").trim();
  const current_question =
    (input.current_question ?? "").trim() ||
    resolveDecisionGoal(input.session);

  const sessionSnapshot = input.session;
  const beforeDc = sessionSnapshot.decision_context;
  const beforeUs = sessionSnapshot.decision_understanding;
  const beforeBp = sessionSnapshot.decision_blueprint;

  const finish = (
    artifact: QaPersonalFeatureArtifact,
    meta: Omit<QaPersonalFeatureCallMeta, "emit_summary" | "call_type">,
  ): QaPersonalFeatureResult => {
    if (
      sessionSnapshot.decision_context !== beforeDc ||
      sessionSnapshot.decision_understanding !== beforeUs ||
      sessionSnapshot.decision_blueprint !== beforeBp
    ) {
      throw new Error("qa_personal_feature_analysis_mutated_decision_state");
    }
    return {
      artifact,
      call_meta: {
        ...meta,
        emit_summary: false,
        call_type: QA_PERSONAL_FEATURE_ANALYSIS_CALL_TYPE,
      },
      session_unchanged: sessionSnapshot,
    };
  };

  const profile =
    input.__testOnlyProfile ??
    buildPersonalProfileContext(input.session, now);

  const profile_hash = profile.profile_hash;
  const calculation_schema_version =
    profile.qa_binding?.profile_version ?? null;

  if (!hasUsableLocalChartModule(profile)) {
    return finish(
      baseArtifact({
        session: input.session,
        source_turn_id,
        source_question_id,
        attempt_id,
        locale,
        profile_hash,
        calculation_schema_version,
        now,
        status: "unavailable",
        reason: "no_usable_local_chart",
      }),
      {
        source: "code",
        provider: null,
        model: null,
        latency_ms: Date.now() - startedAt,
        attempt_count: 1,
        model_invoked: false,
      },
    );
  }

  const payload = buildQaPersonalFeatureUserPayload({
    locale,
    profile,
    session: input.session,
    user_statement,
    current_question,
    source_turn_id,
    attempt_id,
  });

  if (
    !/"structured"\s*:/.test(payload.text) &&
    !/"ziwei_closed_set"\s*:/.test(payload.text)
  ) {
    return finish(
      baseArtifact({
        session: input.session,
        source_turn_id,
        source_question_id,
        attempt_id,
        locale,
        profile_hash,
        calculation_schema_version,
        now,
        status: "failed",
        reason: "chart_modules_missing_from_user_payload",
      }),
      {
        source: "code",
        provider: null,
        model: null,
        latency_ms: Date.now() - startedAt,
        attempt_count: 1,
        model_invoked: false,
      },
    );
  }
  if (/"relevant_traits"\s*:/.test(payload.text)) {
    return finish(
      baseArtifact({
        session: input.session,
        source_turn_id,
        source_question_id,
        attempt_id,
        locale,
        profile_hash,
        calculation_schema_version,
        now,
        status: "failed",
        reason: "forbidden_relevant_traits_in_analysis_payload",
      }),
      {
        source: "code",
        provider: null,
        model: null,
        latency_ms: Date.now() - startedAt,
        attempt_count: 1,
        model_invoked: false,
      },
    );
  }
  if (
    !/"semantic_interpretation"\s*:/.test(payload.text) ||
    !/"allowed_term_manifest"\s*:/.test(payload.text)
  ) {
    return finish(
      baseArtifact({
        session: input.session,
        source_turn_id,
        source_question_id,
        attempt_id,
        locale,
        profile_hash,
        calculation_schema_version,
        now,
        status: "failed",
        reason: "semantic_projection_missing_from_user_payload",
      }),
      {
        source: "code",
        provider: null,
        model: null,
        latency_ms: Date.now() - startedAt,
        attempt_count: 1,
        model_invoked: false,
      },
    );
  }

  const isRealBrowser =
    typeof window !== "undefined" &&
    typeof (globalThis as { process?: { versions?: { node?: string } } }).process
      ?.versions?.node !== "string";
  if (isRealBrowser && !input.testLunaCaller) {
    return finish(
      baseArtifact({
        session: input.session,
        source_turn_id,
        source_question_id,
        attempt_id,
        locale,
        profile_hash,
        calculation_schema_version,
        now,
        status: "failed",
        reason: "must_run_server_side",
      }),
      {
        source: "code",
        provider: null,
        model: null,
        latency_ms: Date.now() - startedAt,
        attempt_count: 1,
        model_invoked: false,
      },
    );
  }

  try {
    const lunaCaller = input.testLunaCaller ?? callQaGptLunaJson;
    const luna = await lunaCaller({
      messages: [
        {
          role: "system",
          content: buildQaPersonalFeatureAnalysisDeveloperPrompt(locale,!!input.session.dilemma_analysis),
        },
        { role: "user", content: payload.text },
      ],
      max_output_tokens: mapQaMaxOutputTokens(
        QA_LUNA_MAX_OUTPUT_TOKENS,
        QA_LUNA_MAX_OUTPUT_TOKENS,
      ),
      temperature: 0.2,
      session_id: input.session.session_id,
      preferred_provider: input.session.locked_provider ?? null,
      timeout_ms: QA_PERSONAL_FEATURE_ANALYSIS_TIMEOUT_MS,
      signal: input.signal,
      call_type: QA_PERSONAL_FEATURE_ANALYSIS_CALL_TYPE,
      phase_name: QA_PERSONAL_FEATURE_ANALYSIS_PHASE,
      emit_summary: false,
      profile: "complex_chart_interpretation",
      mode: "production",
    });

    const parsed = parseQaPersonalFeatureModelOutput(luna.content ?? "",!!input.session.dilemma_analysis);
    if (!parsed.ok) {
      console.warn("[qa-pfa] rejected", "parse", parsed.reason);
      return finish(
        baseArtifact({
          session: input.session,
          source_turn_id,
          source_question_id,
          attempt_id,
          locale,
          profile_hash,
          calculation_schema_version,
          now,
          status: "failed",
          reason: parsed.reason,
        }),
        {
          source: input.testLunaCaller ? "test_hook" : "openrouter",
          provider: luna.provider ?? null,
          model: luna.model ?? null,
          latency_ms: Date.now() - startedAt,
          attempt_count: 1,
          model_invoked: true,
        },
      );
    }

    const validated = validateQaPersonalFeatureModelOutput({
      output: parsed.output,
      profile: input.session.dilemma_analysis ? payload.personal_profile : profile,
      locale,
      allowed_term_manifest: payload.personal_profile.allowed_term_manifest ?? [],
    });
    if (!validated.ok) {
      console.warn("[qa-pfa] rejected", "validation", validated.reason);
      return finish(
        baseArtifact({
          session: input.session,
          source_turn_id,
          source_question_id,
          attempt_id,
          locale,
          profile_hash,
          calculation_schema_version,
          now,
          status: "failed",
          reason: validated.reason,
        }),
        {
          source: input.testLunaCaller ? "test_hook" : "openrouter",
          provider: luna.provider ?? null,
          model: luna.model ?? null,
          latency_ms: Date.now() - startedAt,
          attempt_count: 1,
          model_invoked: true,
        },
      );
    }

    const out = validated.output;
    if (out.status === "none") {
      return finish(
        baseArtifact({
          session: input.session,
          source_turn_id,
          source_question_id,
          attempt_id,
          locale,
          profile_hash,
          calculation_schema_version,
          now,
          status: "none",
          reason: "model_none",
          analysis_notes: out.analysis_notes,
        }),
        {
          source: input.testLunaCaller ? "test_hook" : "openrouter",
          provider: luna.provider ?? null,
          model: luna.model ?? null,
          latency_ms: Date.now() - startedAt,
          attempt_count: 1,
          model_invoked: true,
        },
      );
    }

    const allowedMap = new Map(
      (payload.personal_profile.allowed_term_manifest ?? []).map(
        (t) => [t.term_id, t] as const,
      ),
    );
    const composed = composeBasisFromSegments({
      segments: out.basis_segments,
      locale,
      allowed: allowedMap,
    });
    if (!composed.ok) {
      console.warn("[qa-pfa] rejected", "composition", composed.reason);
      return finish(
        baseArtifact({
          session: input.session,
          source_turn_id,
          source_question_id,
          attempt_id,
          locale,
          profile_hash,
          calculation_schema_version,
          now,
          status: "failed",
          reason: composed.reason,
          plain_analysis: out.plain_analysis,
          basis_segments: out.basis_segments,
          source_fields: out.source_fields,
          analysis_notes: out.analysis_notes,
        }),
        {
          source: input.testLunaCaller ? "test_hook" : "openrouter",
          provider: luna.provider ?? null,
          model: luna.model ?? null,
          latency_ms: Date.now() - startedAt,
          attempt_count: 1,
          model_invoked: true,
        },
      );
    }

    // Fail-closed: composed marked basis must not reintroduce bare traditional.
    const bareMarked = bareMingliWordInPlain(
      composed.basis_text_marked.replace(/⟦t:[^⟧]+⟧/g, " "),
    );
    if (bareMarked) {
      console.warn("[qa-pfa] rejected", "final_basis", "bare_term");
      return finish(
        baseArtifact({
          session: input.session,
          source_turn_id,
          source_question_id,
          attempt_id,
          locale,
          profile_hash,
          calculation_schema_version,
          now,
          status: "failed",
          reason: `bare_term:basis_text:${bareMarked}`,
          plain_analysis: out.plain_analysis,
          basis_segments: out.basis_segments,
          source_fields: out.source_fields,
          analysis_notes: out.analysis_notes,
        }),
        {
          source: input.testLunaCaller ? "test_hook" : "openrouter",
          provider: luna.provider ?? null,
          model: luna.model ?? null,
          latency_ms: Date.now() - startedAt,
          attempt_count: 1,
          model_invoked: true,
        },
      );
    }

    return finish(
      baseArtifact({
        session: input.session,
        source_turn_id,
        source_question_id,
        attempt_id,
        locale,
        profile_hash,
        calculation_schema_version,
        now,
        status: "available",
        reason: null,
        ...(input.session.dilemma_analysis && out.chapterSizes ? {
          book:{version:input.session.dilemma_analysis.version,question:input.session.dilemma_analysis.question,
            date:input.session.messages.find(m=>m.client_id===input.session.dilemma_analysis?.assistant)?.timestamp ?? "",
            evidence:out.chapterSizes.map((length,i,sizes)=>{
              const start=sizes.slice(0,i).reduce((sum,n)=>sum+n,0);
              const page=composeBasisFromSegments({segments:out.basis_segments.slice(start,start+length),locale,allowed:allowedMap});
              if (!page.ok) throw new Error("invalid_chapter_basis");
              return page.basis_text_marked;
            })}
        } : {}),
        plain_analysis: out.plain_analysis,
        basis_text: composed.basis_text,
        basis_text_marked: composed.basis_text_marked,
        basis_segments: out.basis_segments,
        source_fields: out.source_fields,
        analysis_notes: out.analysis_notes,
      }),
      {
        source: input.testLunaCaller ? "test_hook" : "openrouter",
        provider: luna.provider ?? null,
        model: luna.model ?? null,
        latency_ms: Date.now() - startedAt,
        attempt_count: 1,
        model_invoked: true,
      },
    );
  } catch (e) {
    console.warn("[qa-pfa] generation or processing exception");
    return finish(
      baseArtifact({
        session: input.session,
        source_turn_id,
        source_question_id,
        attempt_id,
        locale,
        profile_hash,
        calculation_schema_version,
        now,
        status: "failed",
        reason: e instanceof Error ? e.message : String(e),
      }),
      {
        source: input.testLunaCaller ? "test_hook" : "openrouter",
        provider: null,
        model: null,
        latency_ms: Date.now() - startedAt,
        attempt_count: 1,
        model_invoked: true,
      },
    );
  }
}
