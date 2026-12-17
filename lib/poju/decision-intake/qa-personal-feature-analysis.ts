/**
 * DI21-C — Independent per-turn Personal Feature Analysis service.
 *
 * Display artifact only. No DC / Understanding / Blueprint / Readiness writes.
 * Term marking is deterministic SSOT code — never runEvidenceSoftGenerate.
 * Parallel start / SSE / bubble UI / IndexedDB are DI21-D/E — out of scope here.
 *
 * Normative: docs/eastern-os/decision-intake-2.1/PERSONAL-FEATURE-ANALYSIS.md
 */

import { OPENROUTER_DEFAULT_TIMEOUT_MS } from "@/lib/llm/openrouter-shared";
import {
  bareMingliWordInPlain,
  encodeAndPolishDeliveryEvidence,
  encodeTermMarker,
  listUnresolvedWordSlots,
  maskMarkersForAudit,
  normalizeTermMarkerIds,
  rewriteMarkersWithSsotSoft,
} from "@/lib/llm/sanitize/term-marking";
import { glossOf, termOf } from "@/lib/glossary/pojulife-terms";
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
import { isVernacularPersonalInsightText } from "./understanding-response-model";
import { projectPersonalProfileForUser } from "./understanding-user-context-projector";

export {
  buildQaPersonalFeatureAnalysisDeveloperPrompt,
  QA_PERSONAL_FEATURE_ANALYSIS_CALL_TYPE,
  QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT,
  QA_PERSONAL_FEATURE_ANALYSIS_PHASE,
} from "./qa-personal-feature-analysis-prompt";

/** Heavenly stems / earthly branches — chart identifiers for PFA basis only. */
const STEM_SLUG: Readonly<Record<string, string>> = {
  甲: "stem_jia",
  乙: "stem_yi",
  丙: "stem_bing",
  丁: "stem_ding",
  戊: "stem_wu",
  己: "stem_ji",
  庚: "stem_geng",
  辛: "stem_xin",
  壬: "stem_ren",
  癸: "stem_gui",
};
const BRANCH_SLUG: Readonly<Record<string, string>> = {
  子: "branch_zi",
  丑: "branch_chou",
  寅: "branch_yin",
  卯: "branch_mao",
  辰: "branch_chen",
  巳: "branch_si",
  午: "branch_wu",
  未: "branch_wei",
  申: "branch_shen",
  酉: "branch_you",
  戌: "branch_xu",
  亥: "branch_hai",
};

/**
 * Mark isolated single-char stems/branches when not abutting other Han.
 * Safe for mixed EN/ZH basis ("丙 day master"); never global prose replace.
 */
function markIsolatedStemBranchChars(text: string, locale: string): string {
  const loc = toGlossaryLocale(locale);
  const markOne = (han: string, slug: string, input: string): string => {
    const soft = termOf(slug, loc);
    if (!soft) return input;
    const plain = glossOf(slug, loc) || soft;
    const marker = encodeTermMarker(slug, soft, plain);
    const re = new RegExp(
      `(?<![\\u4e00-\\u9fff])${han}(?![\\u4e00-\\u9fff])`,
      "g",
    );
    return input.replace(re, marker);
  };
  let out = text;
  for (const [han, slug] of Object.entries(STEM_SLUG)) {
    out = markOne(han, slug, out);
  }
  for (const [han, slug] of Object.entries(BRANCH_SLUG)) {
    out = markOne(han, slug, out);
  }
  return out;
}

/**
 * Compose 财官同现 from existing atomic SSOT terms + natural co-presence phrasing.
 * Not a new glossary entry — uses class_cai_xing + class_guan_xing only.
 * Scoped to PFA basis-text marking.
 */
export function composeCaiGuanAppearTogetherMarked(locale: string): string | null {
  const loc = toGlossaryLocale(locale);
  const caiSoft = termOf("class_cai_xing", loc);
  const guanSoft = termOf("class_guan_xing", loc);
  if (!caiSoft || !guanSoft) return null;
  // Soft slot = display label (termOf). Omit gloss so encode keeps soft visible;
  // prepareTextForGlossaryRender / GlossaryText still resolve from slug.
  const cai = encodeTermMarker("class_cai_xing", caiSoft);
  const guan = encodeTermMarker("class_guan_xing", guanSoft);
  switch (loc) {
    case "zh":
      return `${cai}与${guan}同现`;
    case "es":
      return `${cai} y ${guan} aparecen juntos`;
    case "fr":
      return `${cai} et ${guan} apparaissent ensemble`;
    case "de":
      return `${cai} und ${guan} erscheinen gemeinsam`;
    default:
      return `${cai} and ${guan} appear together`;
  }
}

function markCaiGuanCoPresenceCompositional(
  text: string,
  locale: string,
): string {
  const composed = composeCaiGuanAppearTogetherMarked(locale);
  if (!composed) return text;
  return text.replace(/财官同现倾向|财官同现/g, composed);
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

export const QA_PERSONAL_FEATURE_ANALYSIS_TIMEOUT_MS = OPENROUTER_DEFAULT_TIMEOUT_MS;
export const QA_PERSONAL_FEATURE_ANALYSIS_SCHEMA_VERSION =
  "di21-c-qa-personal-feature-v1" as const;

/** Model-owned statuses only. */
export type QaPersonalFeatureModelStatus = "available" | "none";

/** Full artifact statuses including code-owned. */
export type QaPersonalFeatureStatus =
  | QaPersonalFeatureModelStatus
  | "unavailable"
  | "failed"
  | "interrupted";

export type QaPersonalFeatureModelOutput = {
  status: QaPersonalFeatureModelStatus;
  plain_analysis: string;
  basis_text: string;
  source_fields: string[];
  analysis_notes: string[];
};

export type QaPersonalFeatureArtifact = {
  analysis_id: string;
  schema_version: typeof QA_PERSONAL_FEATURE_ANALYSIS_SCHEMA_VERSION;
  source_turn_id: string | null;
  source_question_id: string | null;
  attempt_id: string;
  session_id: string;
  status: QaPersonalFeatureStatus;
  plain_analysis: string;
  /** Raw model basis (may include traditional terms). */
  basis_text: string;
  /** Deterministic SSOT-marked basis for Glossary / RichReading render. */
  basis_text_marked: string;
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
  /**
   * Read-only reference to the input session (same object identity).
   * The service must not mutate decision-authority fields on it; callers
   * must not treat this as a cloned snapshot.
   */
  session_unchanged: POJUSessionState;
};

export type QaPersonalFeatureLunaCaller = (
  input: QaGptLunaJsonCallInput,
) => Promise<QaGptLunaJsonCallResult>;

export type GenerateQaPersonalFeatureAnalysisInput = {
  session: POJUSessionState;
  source_turn_id?: string | null;
  source_question_id?: string | null;
  /** Explicit retry allocates a fresh attempt_id (caller supplies or code mints). */
  attempt_id?: string | null;
  user_statement?: string;
  current_question?: string | null;
  locale?: string;
  now?: string;
  signal?: AbortSignal;
  /** @internal Test-only Luna substitute after real USER build. */
  testLunaCaller?: QaPersonalFeatureLunaCaller;
  /** @internal Inject chart profile (skips bind/rebuild) for unit tests. */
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

export type MarkQaPersonalFeatureBasisResult =
  | { ok: true; marked: string }
  | { ok: false; reason: string };

/**
 * DI2-aligned post-mark fail-closed gates (same bar as polishBasis):
 * - unresolved ⟦w:⟧ / ⟦词:⟧ slots must not ship to UI
 * - residual traditional source terms outside valid markers must not ship
 *
 * Valid markers are masked before residual audit so their traditional
 * surfaces do not falsely trip the bare-term gate.
 */
export function validateMarkedPfaBasisText(
  marked: string,
): { ok: true } | { ok: false; reason: string } {
  const unresolved = listUnresolvedWordSlots(marked);
  if (unresolved.length > 0) {
    return {
      ok: false,
      reason: `unresolved_term_slot:basis_text:${unresolved[0]}`,
    };
  }
  // All locales: Chinese source terms retained for marking must not survive
  // unmarked into user-facing evidence (same inventory as DI2 bare audit).
  const bare = bareMingliWordInPlain(maskMarkersForAudit(marked));
  if (bare) {
    return { ok: false, reason: `bare_term:basis_text:${bare}` };
  }
  return { ok: true };
}

/**
 * Deterministic evidence-style mark for basis_text.
 *
 * Aligns with DI2 eight-page `encodeAndPolishDeliveryEvidence` (same traditional
 * → slug → SSOT soft path). Never calls runEvidenceSoftGenerate / locale-polish LLM.
 *
 * PFA-only pre/post steps (kept intentionally):
 * - `markCaiGuanCoPresenceCompositional` before shared polish
 * - paragraph-preserving wrapper (DI2 helper collapses newlines; PFA evidence
 *   needs cross-paragraph repeat interactivity)
 * - `markIsolatedStemBranchChars` for mixed-language bare stems (e.g. 「丙 day master」)
 *
 * Fail-closed after polish (DI2 polishBasis parity): unresolved word slots or
 * residual unmarked traditional terms → `{ ok: false }` (no available artifact).
 */
export function markQaPersonalFeatureBasisText(
  basisText: string,
  locale: string,
): MarkQaPersonalFeatureBasisResult {
  const raw = basisText.trim();
  if (!raw) return { ok: true, marked: "" };
  const withCaiGuan = markCaiGuanCoPresenceCompositional(raw, locale);
  // Preserve paragraph breaks: encodeAndPolishDeliveryEvidence collapses \n.
  const parts = withCaiGuan.split(/(\n\n+)/);
  const out: string[] = [];
  for (const part of parts) {
    if (/^\n\n+$/.test(part) || !part.trim()) {
      out.push(part);
      continue;
    }
    let marked = encodeAndPolishDeliveryEvidence(part, locale);
    marked = markIsolatedStemBranchChars(marked, locale);
    // Normalize any markers added by the isolated-stem pass (idempotent otherwise).
    marked = rewriteMarkersWithSsotSoft(
      normalizeTermMarkerIds(marked, locale),
      locale,
    );
    const gate = validateMarkedPfaBasisText(marked);
    if (!gate.ok) return gate;
    out.push(marked);
  }
  const joined = out.join("").trim();
  const finalGate = validateMarkedPfaBasisText(joined);
  if (!finalGate.ok) return finalGate;
  return { ok: true, marked: joined };
}

export function parseQaPersonalFeatureModelOutput(
  raw: string,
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
  return {
    ok: true,
    output: {
      status: statusRaw,
      plain_analysis: asString(root.plain_analysis, 4000),
      basis_text: asString(root.basis_text, 6000),
      source_fields: asStringArray(root.source_fields, 16, 120),
      analysis_notes: asStringArray(root.analysis_notes, 8, 240),
    },
  };
}

export function validateQaPersonalFeatureModelOutput(input: {
  output: QaPersonalFeatureModelOutput;
  profile: Pick<PersonalProfileContext, "structured" | "ziwei_closed_set">;
}):
  | { ok: true; output: QaPersonalFeatureModelOutput }
  | { ok: false; reason: string; detail?: string } {
  const { output, profile } = input;
  if (output.status === "none") {
    return { ok: true, output };
  }
  if (!output.plain_analysis.trim()) {
    return { ok: false, reason: "available_missing_plain" };
  }
  if (!output.basis_text.trim()) {
    return { ok: false, reason: "available_missing_basis" };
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
  if (!allLocalChartSourceFieldsExist(profile, output.source_fields)) {
    return { ok: false, reason: "invented_source_fields" };
  }
  return { ok: true, output };
}

function resolveLocale(session: POJUSessionState, locale?: string): string {
  return (
    locale?.trim() ||
    session.locked_output_locale ||
    "zh"
  );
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

function readOnlyRealityBackground(session: POJUSessionState): Record<string, unknown> {
  const dc = session.decision_context;
  if (!dc) return { present: false };
  return {
    present: true,
    reality_fact_count: Array.isArray(dc.reality_facts) ? dc.reality_facts.length : 0,
    constraint_count: Array.isArray(dc.constraints) ? dc.constraints.length : 0,
    // Titles / short labels only — analysis must not mutate these stores.
    reality_fact_summaries: (dc.reality_facts ?? [])
      .slice(0, 12)
      .map((f) => ({
        fact_id: f.fact_id,
        statement: String(f.statement ?? "").slice(0, 160),
      })),
  };
}

export function buildQaPersonalFeatureUserPayload(input: {
  locale: string;
  profile: PersonalProfileContext;
  session: POJUSessionState;
  user_statement: string;
  current_question: string;
  source_turn_id: string | null;
  attempt_id: string;
}): { text: string; personal_profile: ReturnType<typeof projectPersonalProfileForUser> } {
  const personal_profile = projectPersonalProfileForUser(input.profile);
  const userObject = {
    language: input.locale,
    turn: {
      source_turn_id: input.source_turn_id,
      attempt_id: input.attempt_id,
      formal_decision_goal: resolveDecisionGoal(input.session),
      intake_stage: resolveIntakeStage(input.session),
      current_question: input.current_question,
      user_utterance: input.user_statement,
      reality_background_readonly: readOnlyRealityBackground(input.session),
    },
    personal_profile,
  };
  return { text: JSON.stringify(userObject), personal_profile };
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
  plain_analysis?: string;
  basis_text?: string;
  basis_text_marked?: string;
  source_fields?: string[];
  analysis_notes?: string[];
}): QaPersonalFeatureArtifact {
  return {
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

  // Shallow freeze of decision-authority surfaces for write-boundary assertion.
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

  // Hard: full chart modules present in USER — never slim relevant_traits-only.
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
          content: buildQaPersonalFeatureAnalysisDeveloperPrompt(locale),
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
      // Isolate analysis reasoning from Primary chat live summary (A12).
      emit_summary: false,
      profile: "complex_chart_interpretation",
      mode: "production",
    });

    const parsed = parseQaPersonalFeatureModelOutput(luna.content ?? "");
    if (!parsed.ok) {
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
      profile,
    });
    if (!validated.ok) {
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

    const markResult = markQaPersonalFeatureBasisText(out.basis_text, locale);
    if (!markResult.ok) {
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
          reason: markResult.reason,
          // Keep raw model basis for debug; do not ship marked unresolved text.
          plain_analysis: out.plain_analysis,
          basis_text: out.basis_text,
          basis_text_marked: "",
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
        plain_analysis: out.plain_analysis,
        basis_text: out.basis_text,
        basis_text_marked: markResult.marked,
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
