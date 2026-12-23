/**
 * DI21 R3-A / R3-B1 synthetic light-interview fixtures.
 * scripts/** only. Never import from production modules.
 *
 * Date-only clock, in-memory persist, and simulated interview outputs.
 * Reuses safe helpers from di21-primary-synthetic-projection without modifying it.
 * Does not read real sessions, logs, secrets, or chart databases.
 */

import type { POJUMessage, POJUSessionState } from "../../lib/poju/types";
import type { UnderstandingState } from "../../lib/poju/decision-intake/types";
import type { PrimaryQaTestHook } from "../../lib/poju/decision-intake/primary-qa-model";
import {
  canAcceptExistingAnswer,
  createLightInterviewDeliveryPolicyHook,
  inspectLightInterviewDeliveryReadiness,
  lightInterviewNeedAllowedByCurrentGaps,
} from "../../lib/poju/decision-intake/light-interview-delivery-readiness";
import {
  applyLightInterviewOpeningVolunteeredEvidence,
  attachVolunteeredBindingsToAnswerSource,
  compactLightInterviewCatalogRoleMapping,
  mergeLightInterviewVolunteeredWrites,
  parseLightInterviewVolunteeredEvidence,
  projectLightInterviewGroundedWrites,
  validateLightInterviewD1Correction,
  volunteeredWritesAllowedForOrdinaryTurn,
  type LightInterviewVolunteeredEvidenceItem,
} from "../../lib/poju/decision-intake/light-interview-evidence";
import { decideOrdinaryFormalAskAuthorization } from "../../lib/poju/decision-intake/report-need-primary-contract";
import {
  REPORT_INFORMATION_NEEDS,
  REPORT_INFORMATION_NEEDS_VERSION,
  reportInformationNeedById,
} from "../../lib/poju/decision-intake/report-information-needs.v1";
import type { ReportNeedAssessmentStatus } from "../../lib/poju/decision-intake/report-need-primary-contract";
import {
  adaptLightInterviewOutput,
  buildLightInterviewRequest,
  parseLightInterviewOutput,
  type LightInterviewRequest,
} from "../../lib/poju/decision-intake/light-interview";
import {
  adaptLightSpecialInterviewOutput,
  applyLightSpecialOpeningAcceptProtection,
  applyLightSpecialOpeningDiscard,
  buildLightSpecialInterviewRequest,
  buildLightSpecialOpeningSeedCopy,
  decideLightSpecialOpeningCommit,
  emptyLightSpecialOpeningStash,
  inspectLightSpecialOpeningEligibility,
  inspectLightSpecialOpeningResumeRecord,
  isPendingControlContext,
  lightSpecialOpeningRejectedTurnCannotSeed,
  reconstructConsecutiveRejectedOpeningTurnIds,
  parseLightSpecialInterviewOutput,
  recordLightSpecialOpeningReject,
  restoreLightSpecialOpeningAuthoritativeMessages,
  restoreLightSpecialOpeningStash,
  serializeLightSpecialOpeningStash,
  type LightSpecialBindingSnapshot,
  type LightSpecialInterviewRequest,
  type LightSpecialOpeningStash,
} from "../../lib/poju/decision-intake/light-interview-special";
import {
  DI21_CONSTRAINT_ROLE,
  DI21_NEED_CONSTRAINTS,
  DI21_PFA_SENTINEL,
  DI21_S2_COMPLEX_FIRST_STATEMENT,
  DI21_STRUCTURAL_REJECT_NEED,
  DI21_SYNTH_NOW,
  DI21_SYNTH_NOW_R1,
  DI21_SYNTH_NOW_R2,
  appendUserAuthoredMessage,
  attachAuthorizedOrdinarySend,
  buildAnswerSession,
  buildPendingAnswerSession,
  buildPendingControlSession,
  captureFirstTurn,
  captureOrdinaryAnswer,
  enableDi21DateClock,
  fakeLunaResult,
  firstTurnSession,
  markBlockingDirsKnown,
  memoryDcPersist,
  padToUtf16,
  parseCapturedUser,
  restoreDi21DateClock,
  setDi21DateClock,
  type CapturedPrimaryRound,
  type SyntheticAskMode,
} from "./di21-primary-synthetic-projection";

export {
  DI21_CONSTRAINT_ROLE,
  DI21_NEED_CONSTRAINTS,
  DI21_PFA_SENTINEL,
  DI21_S2_COMPLEX_FIRST_STATEMENT,
  DI21_STRUCTURAL_REJECT_NEED,
  DI21_SYNTH_NOW,
  DI21_SYNTH_NOW_R1,
  DI21_SYNTH_NOW_R2,
  appendUserAuthoredMessage,
  attachAuthorizedOrdinarySend,
  buildAnswerSession,
  buildPendingAnswerSession,
  buildPendingControlSession,
  captureFirstTurn,
  captureOrdinaryAnswer,
  enableDi21DateClock,
  firstTurnSession,
  markBlockingDirsKnown,
  memoryDcPersist,
  padToUtf16,
  restoreDi21DateClock,
  setDi21DateClock,
};

export const MARCUS_PUBLIC_FIRST = [
  "I'm 35 years old and currently live in Chicago. I've been working at the same established software company for about six years, where I currently manage product operations.",
  "",
  "Recently, I received a job offer from a technology startup in Austin, Texas. The new position is Head of Product Operations, with a higher salary and broader responsibilities. However, accepting it would mean relocating and leaving a relatively stable job.",
  "",
  "My current manager has mentioned that I may have an opportunity to become a Director sometime in the first half of 2027, but nothing has been formally confirmed.",
  "",
  "I'm torn between staying where I am and taking the new opportunity. I want to make a decision that supports my long-term career development, but I don't want to take an unnecessary risk just because a new opportunity looks attractive.",
  "",
  "I don't know whether I should accept the offer or stay at my current company. I want to understand which path is more suitable for my actual circumstances and what I should investigate before making this decision.",
].join("\n");

export const ZH_SHORT_FIRST = "我该不该换现在这份工作？";

export const MARCUS_RICH_FIRST = [
  MARCUS_PUBLIC_FIRST,
  "",
  "My hard constraint is that I cannot accept a move that leaves my household without a workable income plan.",
  "If this choice goes badly, I could lose stable income and the possible Director path.",
  "The written offer expires in three weeks.",
  "Management growth matters more than a short-term salary increase.",
  "I can compare the written offer terms against my current role this week.",
  "My household would be directly affected by a relocation to Austin.",
].join("\n");

export const MARCUS_IRRELEVANT_FIRST = [
  MARCUS_PUBLIC_FIRST,
  "",
  "Unrelated personal note: my favorite color is green and I keep a ceramic mug on my desk.",
].join("\n");

export const RELOCATION_PUBLIC_FIRST =
  "Should I move from Chicago to Denver this summer? My Chicago lease ends in August, and a Denver apartment is available, but I have not decided whether relocating is the right choice for my household.";

export const COMPLEX_PUBLIC_FIRST = [
  "Should I leave my current job, take a partner buy-in at a Denver clinic, and also move my household this summer?",
  "If the buy-in fails I would lose my savings and cannot reverse the clinic contract.",
  "My household cannot absorb a move that leaves us without a workable income plan.",
  "I have not decided among staying, taking the clinic partnership, or relocating without the partnership.",
].join(" ");

export const MULTI_OPTION_PUBLIC_FIRST =
  "I need to decide between two available options. I can remain in my current Chicago position. I can also accept the written Denver offer. I want to choose the better long-term career path.";

export const D1_MULTI_OPTION_OPENING_VOLUNTEERED_CLAIMS: Array<{
  role: string;
  quote: string;
}> = [
  { role: "option", quote: "I can remain in my current Chicago position." },
  { role: "option", quote: "I can also accept the written Denver offer." },
];

export const MARCUS_ROUND2_SYNTHETIC =
  "The written offer expires in three weeks, and I have not yet confirmed the relocation package.";

export const DI21_NEED_ON_TABLE = "need:dc:DIR-OPT-ON-TABLE";
export const DI21_NEED_OPTION_CONFLICT = "need:dc:05c-option-conflict";
export const DI21_OPTION_ROLE = "v1/dir/DIR-OPT-ON-TABLE/role/option";
export const DI21_NEED_AUTH_OPTION_FACT_ID = "fact_r3a_opt_estimate";
export const DI21_NEED_AUTH_OPTION_QUESTION =
  "Which options are actually available right now?";
export const DI21_NEED_AUTH_CONFLICT_QUESTION =
  "Do any of the current options conflict with each other?";
export const CONSEC_R1_FORMAL_QUESTION = "目前真正可以选择的方案有哪些？";
export const CONSEC_R2_OPTION_ANSWER = "我手里有一份可以接受的新工作邀约。";
export const CONSEC_R2_UNAUTHORIZED_CONSTRAINT =
  "硬限制是当前审查窗口，不能拖过这个月。";
export const UNKNOWN_WHOLE_QUESTION_ANSWER = "I don't know.";
export const DECLINED_WHOLE_QUESTION_ANSWER = "I'd rather not say.";

export const LIGHT_LOCALES = ["en", "zh", "es", "fr", "de"] as const;

export const LUNA_PRO_HIGH_BODY = {
  model: "openai/gpt-6-luna-pro",
  max_output_tokens: 20_000,
  temperature: 0.2,
  json_mode: true,
  reasoning: { effort: "high" as const, summary: "auto" as const },
};

export type LightAskMode = SyntheticAskMode | "illegal_never" | "illegal_inactive";

export type LightCapturedRound = {
  label: string;
  chain: "legacy" | "light";
  init_only: boolean;
  locale: string;
  statement: string;
  instructions: string;
  user: Record<string, unknown>;
  request: LightInterviewRequest | null;
  light_output: unknown;
  adapted: unknown;
  messages: Array<{ role: string; content: string }>;
  synthetic_content: string;
  request_body: Record<string, unknown> | null;
  call_count: number;
  parse_ok: boolean | null;
  authorization_result: string | null;
  turn_result: string | null;
  persist_error: string | null;
  answer_event: unknown;
  constructor_error: string | null;
  session: POJUSessionState | null;
  plan: CapturedPrimaryRound["plan"];
  answer_source: CapturedPrimaryRound["answer_source"];
  authorized_question: string | null;
  selected_need_id: string | null;
  eligible_need_count: number;
  response_text: string | null;
  suggested_replies: unknown;
  business: CapturedPrimaryRound["business"];
  ask_error?: string | null;
  formal_ask_audit?: {
    stage: string | null;
    reason: string | null;
    status: string | null;
    selected_need_id: string | null;
  } | null;
};

export type LightModelInjectFn = (input: {
  request: LightInterviewRequest;
  statement: string;
  locale: string;
}) => unknown;

export type LightModelInject = unknown | LightModelInjectFn;

export type LegacyModelInjectFn = (input: {
  user: Record<string, unknown>;
  statement: string;
  locale: string;
  previousAssessment: Array<{
    need_id: string;
    status: string;
    rationale: string;
  }>;
}) => Record<string, unknown>;

export type LegacyModelInject = unknown | LegacyModelInjectFn;

export type IndependentLocatedChange = {
  kind: "reality_fact" | "constraint";
  source_quote: string;
  source_start?: number;
  source_end?: number;
  role_code_hint: string | null;
  certainty: "explicit" | "estimated" | "unclear";
  text: string;
  constraint_category?: string;
  rigidity?: string;
};

export type IndependentInterviewSemantics = {
  classification: string;
  protectionKind: string;
  selectQuestion: boolean;
  preferredNeedId?: string | null;
  selectedNeedId?: string | null;
  formalQuestion?: string | null;
  changes: IndependentLocatedChange[];
  unresolved_aspects: string[];
  evidence_summary: string;
};

export type SharedInterviewIntent = {
  initOnly: boolean;
  locale: string;
  statement: string;
  askMode: LightAskMode;
  preferredNeedId?: string | null;
  useSecondEligible?: boolean;
  extractConstraint?: boolean;
  extractOption?: boolean;
  classification?: string;
  protectionKind?: string;
  formalQuestion?: string | null;
  selectedNeedId?: string | null;
};

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function jsonUtf8(value: unknown): number {
  return utf8Bytes(JSON.stringify(value));
}

export function measureLogicalFixed(input: {
  instructions: string;
  user: unknown;
  history: unknown;
  current_message: unknown;
}): {
  instructions_utf8: number;
  user_utf8: number;
  history_utf8: number;
  current_message_utf8: number;
  logical_utf8: number;
  fixed_utf8: number;
} {
  const instructions_utf8 = utf8Bytes(input.instructions);
  const userJson = JSON.stringify(input.user);
  const user_utf8 = utf8Bytes(userJson);
  const history_utf8 = jsonUtf8(input.history ?? null);
  const current_message_utf8 = jsonUtf8(input.current_message ?? null);
  const logical_utf8 = instructions_utf8 + user_utf8;
  return {
    instructions_utf8,
    user_utf8,
    history_utf8,
    current_message_utf8,
    logical_utf8,
    fixed_utf8: logical_utf8 - history_utf8 - current_message_utf8,
  };
}

export async function buildMeasuredResponsesBody(input: {
  messages: Array<{ role: string; content: string }>;
  sessionId: string;
}): Promise<Record<string, unknown>> {
  const { buildOpenRouterResponsesBody } = await import(
    "../../lib/llm/openrouter-responses"
  );
  const { openRouterLunaProProviderExtras } = await import(
    "../../lib/llm/poju-luna-pro/provider-routing"
  );
  return buildOpenRouterResponsesBody({
    model: LUNA_PRO_HIGH_BODY.model,
    messages: input.messages.map((row) => ({
      role: row.role as "system" | "user" | "assistant",
      content: row.content,
    })),
    max_output_tokens: LUNA_PRO_HIGH_BODY.max_output_tokens,
    temperature: LUNA_PRO_HIGH_BODY.temperature,
    json_mode: LUNA_PRO_HIGH_BODY.json_mode,
    reasoning: LUNA_PRO_HIGH_BODY.reasoning,
    provider: openRouterLunaProProviderExtras(),
    session_id: input.sessionId,
  });
}

export function cloneAndAssertSameSeed<T>(seed: T): { left: T; right: T } {
  const left = cloneJson(seed);
  const right = cloneJson(seed);
  if (JSON.stringify(left) !== JSON.stringify(right)) {
    throw new Error("seed_clone_mismatch");
  }
  return { left, right };
}

function localeCopy(locale: string): {
  understanding: string;
  reply: string;
  replies: Array<{ label: string; value: string }>;
  formal: string;
} {
  if (locale.startsWith("zh")) {
    return {
      understanding: "用户正在比较留下与接受新机会，仍缺少对硬约束的直接说明。",
      reply: "我先确认眼下不能突破的限制，再比较剩下的真实选项。",
      replies: [
        { label: "时间", value: "硬限制是当前审查窗口" },
        { label: "资金", value: "我不能接受超过三个月没有收入" },
        { label: "家庭", value: "家庭照护责任是硬约束" },
      ],
      formal: "眼下有哪些硬性约束绝对不能突破？",
    };
  }
  if (locale.startsWith("es")) {
    return {
      understanding: "La persona compara quedarse y aceptar la nueva oferta, y aún faltan límites duros.",
      reply: "Primero confirmo los límites que no se pueden mover y luego comparo las opciones reales.",
      replies: [
        { label: "Tiempo", value: "El límite duro es la ventana de revisión" },
        { label: "Dinero", value: "No puedo aceptar más de tres meses sin ingresos" },
        { label: "Familia", value: "La responsabilidad familiar es un límite duro" },
      ],
      formal: "¿Qué límites duros no se pueden mover ahora?",
    };
  }
  if (locale.startsWith("fr")) {
    return {
      understanding: "La personne compare rester et accepter la nouvelle offre, et les limites dures manquent encore.",
      reply: "Je confirme d'abord les limites qui ne peuvent pas bouger, puis je compare les options restantes.",
      replies: [
        { label: "Temps", value: "La limite dure est la fenetre de revue" },
        { label: "Argent", value: "Je ne peux pas accepter plus de trois mois sans revenu" },
        { label: "Famille", value: "La responsabilite familiale est une limite dure" },
      ],
      formal: "Quelles limites dures ne peuvent pas bouger maintenant ?",
    };
  }
  if (locale.startsWith("de")) {
    return {
      understanding: "Die Person vergleicht Bleiben und das neue Angebot; harte Grenzen fehlen noch.",
      reply: "Zuerst klaere ich die Grenzen, die sich nicht bewegen duerfen, dann die verbleibenden Optionen.",
      replies: [
        { label: "Zeit", value: "Die harte Grenze ist das aktuelle Prueffenster" },
        { label: "Geld", value: "Ich kann nicht mehr als drei Monate ohne Einkommen akzeptieren" },
        { label: "Familie", value: "Familienverantwortung ist eine harte Grenze" },
      ],
      formal: "Welche harten Grenzen duerfen sich jetzt nicht bewegen?",
    };
  }
  return {
    understanding:
      "The user is comparing staying and taking the new offer, and hard constraints are still unstated.",
    reply: "I will first pin the constraints that cannot move, then compare the remaining real options.",
    replies: [
      { label: "Time", value: "The hard limit is the time window" },
      { label: "Money", value: "I cannot accept more than three months without income" },
      { label: "Family", value: "Family responsibility is a hard constraint" },
    ],
    formal: "Which hard constraints cannot move right now?",
  };
}

function pickEligibleNeedId(
  request: LightInterviewRequest,
  preferred?: string | null,
): string | null {
  const eligible = request.inquiry.catalog.filter(
    (row) => row.formal_selection_eligible,
  );
  if (preferred) {
    const hit = eligible.find((row) => row.need_id === preferred);
    if (hit) return hit.need_id;
  }
  return eligible[0]?.need_id ?? null;
}

function secondEligibleNeedId(
  request: LightInterviewRequest,
  first: string | null,
): string | null {
  return (
    request.inquiry.catalog.find(
      (row) => row.formal_selection_eligible && row.need_id !== first,
    )?.need_id ?? null
  );
}

export function syntheticLightOutput(input: {
  request: LightInterviewRequest;
  statement: string;
  locale: string;
  askMode?: LightAskMode;
  preferredNeedId?: string | null;
  useSecondEligible?: boolean;
  extractConstraint?: boolean;
  extractOption?: boolean;
  extractQuote?: string | null;
  classification?: string;
  protectionKind?: string;
  formalQuestion?: string | null;
  selectedNeedId?: string | null;
  unresolvedAspects?: string[];
  changes?: Array<Record<string, unknown>>;
  extractCertainty?: string;
}): Record<string, unknown> {
  const copy = localeCopy(input.locale);
  const askMode = input.askMode ?? "auto";
  let selected: string | null = input.selectedNeedId ?? null;
  if (!selected && input.request.inquiry.can_ask) {
    if (askMode === "must_ask_miss" || askMode === "no_ask") {
      selected = null;
    } else if (askMode === "structural_reject") {
      selected = DI21_STRUCTURAL_REJECT_NEED;
    } else if (askMode === "illegal_never") {
      selected = "need:local:02a-profile-relevant";
    } else if (askMode === "ask" || (askMode === "auto" && input.request.inquiry.must_ask)) {
      const first = pickEligibleNeedId(input.request, input.preferredNeedId);
      selected = input.useSecondEligible
        ? secondEligibleNeedId(input.request, first) ?? first
        : first;
    } else if (askMode === "auto") {
      selected = pickEligibleNeedId(input.request, input.preferredNeedId ?? DI21_NEED_CONSTRAINTS);
    }
  }

  const classification = input.classification ?? "clear_answer";
  const invalidTurn =
    classification === "off_topic" || classification === "invalid_input";
  if (invalidTurn) selected = null;
  const extractQuote =
    typeof input.extractQuote === "string" && input.extractQuote
      ? input.extractQuote
      : input.statement.trim();
  const certainty = input.extractCertainty ?? "explicit";
  const extract = invalidTurn
    ? []
    : input.changes ??
    (input.extractOption && input.statement.trim()
      ? [
          {
            kind: "reality_fact",
            source_quote: extractQuote,
            role_code_hint: DI21_OPTION_ROLE,
            certainty,
            text: extractQuote,
          },
        ]
      : input.extractConstraint && input.statement.trim()
        ? [
            {
              kind: "constraint",
              source_quote: extractQuote,
              role_code_hint: DI21_CONSTRAINT_ROLE,
              certainty,
              text: extractQuote,
              constraint_category: "financial",
              rigidity: "hard",
            },
          ]
        : []);

  return {
    answer: input.request.init_only
      ? null
      : {
          classification,
          changes: extract,
          ...(invalidTurn
            ? { unresolved_aspects: [] }
            : input.unresolvedAspects
              ? { unresolved_aspects: [...input.unresolvedAspects] }
              : {}),
        },
    understanding: copy.understanding,
    next: selected
      ? {
          need_id: selected,
          question: input.formalQuestion ?? copy.formal,
          reason: "synthetic selected need remains material",
        }
      : null,
    reply: copy.reply,
    suggestions: copy.replies,
    intake_protection: input.request.init_only
      ? null
      : {
          kind: input.protectionKind ?? protectionFromClassification(classification),
          evidence_summary: "synthetic protection judgment from this turn",
        },
    need_opinions:
      selected && !invalidTurn
        ? [
            {
              need_id: selected,
              status: "relevant_now",
              rationale: "synthetic selected need remains material",
            },
          ]
        : [],
  };
}

function protectionFromClassification(classification: string): string {
  if (classification === "unknown") return "valid_unknown";
  if (classification === "declined") return "valid_declined";
  if (classification === "off_topic") return "invalid_off_topic";
  if (classification === "invalid_input") return "invalid_unusable";
  if (classification === "estimate") return "valid_uncertain";
  if (classification === "vague_answer") return "valid_uncertain";
  return "valid_answer";
}

export function quoteOffsetsAgainstTrimmed(
  statement: string,
  quote: string,
): { source_start: number; source_end: number } {
  const trimmed = statement.trim();
  const start = trimmed.indexOf(quote);
  if (start < 0) throw new Error("quote_not_in_trimmed_statement");
  return { source_start: start, source_end: start + quote.length };
}

function locatedChangeForLight(
  change: IndependentLocatedChange,
): Record<string, unknown> {
  const row: Record<string, unknown> = {
    kind: change.kind,
    source_quote: change.source_quote,
    role_code_hint: change.role_code_hint,
    certainty: change.certainty,
    text: change.text,
  };
  if (change.constraint_category) row.constraint_category = change.constraint_category;
  if (change.rigidity) row.rigidity = change.rigidity;
  if (typeof change.source_start === "number") row.source_start = change.source_start;
  if (typeof change.source_end === "number") row.source_end = change.source_end;
  return row;
}

function locatedChangeForLegacy(
  change: IndependentLocatedChange,
): Record<string, unknown> {
  const row: Record<string, unknown> = {
    text: change.text,
    semantic_kind: change.kind,
    role_code_hint: change.role_code_hint,
    role_hint: null,
    certainty: change.certainty,
    source_quote: change.source_quote,
  };
  if (change.constraint_category) row.constraint_category = change.constraint_category;
  if (change.rigidity) row.rigidity = change.rigidity;
  if (typeof change.source_start === "number") row.source_start = change.source_start;
  if (typeof change.source_end === "number") row.source_end = change.source_end;
  return row;
}

function resolveIndependentNeedId(input: {
  selectQuestion: boolean;
  selectedNeedId?: string | null;
  preferredNeedId?: string | null;
  lightRequest?: LightInterviewRequest;
  legacyUser?: Record<string, unknown>;
}): string | null {
  if (!input.selectQuestion) return null;
  if (input.selectedNeedId) return input.selectedNeedId;
  if (input.lightRequest) {
    return pickEligibleNeedId(input.lightRequest, input.preferredNeedId);
  }
  if (input.legacyUser) {
    return pickLegacyEligibleNeedId(input.legacyUser, input.preferredNeedId);
  }
  return null;
}

export function encodeLightInterviewSemantics(input: {
  request: LightInterviewRequest;
  locale: string;
  semantics: IndependentInterviewSemantics;
}): Record<string, unknown> {
  const copy = localeCopy(input.locale);
  const invalidTurn =
    input.semantics.classification === "off_topic" ||
    input.semantics.classification === "invalid_input";
  const selected = invalidTurn
    ? null
    : resolveIndependentNeedId({
        selectQuestion:
          input.semantics.selectQuestion && input.request.inquiry.can_ask,
        selectedNeedId: input.semantics.selectedNeedId,
        preferredNeedId: input.semantics.preferredNeedId,
        lightRequest: input.request,
      });
  const changes = invalidTurn
    ? []
    : input.semantics.changes.map((row) => locatedChangeForLight(row));
  const unresolved = invalidTurn ? [] : [...input.semantics.unresolved_aspects];
  return {
    answer: input.request.init_only
      ? null
      : {
          classification: input.semantics.classification,
          changes,
          unresolved_aspects: unresolved,
        },
    understanding: copy.understanding,
    next: selected
      ? {
          need_id: selected,
          question: input.semantics.formalQuestion ?? copy.formal,
          reason: "synthetic selected need remains material",
        }
      : null,
    reply: copy.reply,
    suggestions: copy.replies,
    intake_protection: input.request.init_only
      ? null
      : {
          kind: input.semantics.protectionKind,
          evidence_summary: input.semantics.evidence_summary,
        },
    need_opinions:
      selected && !invalidTurn
        ? [
            {
              need_id: selected,
              status: "relevant_now",
              rationale: "synthetic selected need remains material",
            },
          ]
        : [],
  };
}

export function encodeLegacyInterviewSemantics(input: {
  initOnly: boolean;
  user: Record<string, unknown>;
  locale: string;
  semantics: IndependentInterviewSemantics;
  previousAssessment?: Array<{
    need_id: string;
    status: string;
    rationale: string;
  }> | null;
}): Record<string, unknown> {
  const copy = localeCopy(input.locale);
  const invalidTurn =
    input.semantics.classification === "off_topic" ||
    input.semantics.classification === "invalid_input";
  const turnControl =
    input.user.turn_control &&
    typeof input.user.turn_control === "object" &&
    !Array.isArray(input.user.turn_control)
      ? (input.user.turn_control as { can_ask?: unknown })
      : { can_ask: true };
  const selected = invalidTurn
    ? null
    : resolveIndependentNeedId({
        selectQuestion:
          input.semantics.selectQuestion && turnControl.can_ask !== false,
        selectedNeedId: input.semantics.selectedNeedId,
        preferredNeedId: input.semantics.preferredNeedId,
        legacyUser: input.user,
      });
  const extracted = invalidTurn
    ? []
    : input.semantics.changes.map((row) => locatedChangeForLegacy(row));
  const unresolved = invalidTurn ? [] : [...input.semantics.unresolved_aspects];
  return {
    answer_interpretation: input.initOnly
      ? null
      : {
          classification: input.semantics.classification,
          extracted_items: extracted,
          unresolved_aspects: unresolved,
          explanation: copy.understanding,
          goal_change_target_quote: null,
        },
    understanding: {
      current_understanding_narrative: copy.understanding,
      understood_labels: [],
      need_to_understand: [],
    },
    report_need_assessment: (() => {
      const rows = [...(input.previousAssessment ?? [])].filter(
        (row) => row.need_id !== selected,
      );
      if (selected) {
        rows.push({
          need_id: selected,
          status: "relevant_now",
          rationale: "synthetic selected need remains material",
        });
      }
      return rows;
    })(),
    investigation_path: {
      current_focus: selected ?? "",
      selected_need_id: selected,
      formal_question: selected
        ? input.semantics.formalQuestion ?? copy.formal
        : null,
      selection_reason: selected
        ? "synthetic selected need remains material"
        : "synthetic_no_selection",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      next_focus_hints: [],
      topic_hypothesis: null,
    },
    question_preferences: [],
    response: {
      response_text: copy.reply,
      suggested_replies: copy.replies,
    },
    pending_control_resolution: null,
    pending_answer_resolution: null,
    intake_protection_resolution: input.initOnly
      ? null
      : {
          kind: input.semantics.protectionKind,
          evidence_summary: input.semantics.evidence_summary,
        },
    conflict_clarification_resolution: null,
  };
}

export function createLightPrimaryHook(input: {
  sourceTurnId: string;
  askMode?: LightAskMode;
  preferredNeedId?: string | null;
  useSecondEligible?: boolean;
  extractConstraint?: boolean;
  extractOption?: boolean;
  extractQuote?: string | null;
  classification?: string;
  protectionKind?: string;
  formalQuestion?: string | null;
  selectedNeedId?: string | null;
  unresolvedAspects?: string[];
  changes?: Array<Record<string, unknown>>;
  extractCertainty?: string;
  injectOutput?: LightModelInject;
  capture?: {
    request: LightInterviewRequest | null;
    instructions: string;
    light_output: unknown;
    adapted: unknown;
    call_count: number;
    build_error: string | null;
  };
}): PrimaryQaTestHook {
  return (hookInput) => {
    if (input.capture) input.capture.call_count += 1;
    const built = buildLightInterviewRequest({
      session: hookInput.session,
      understanding: hookInput.understanding,
      locale: hookInput.locale,
      init_only: hookInput.init_only,
      current_message: {
        id: input.sourceTurnId,
        text: hookInput.user_statement,
      },
    });
    if (!built.ok) {
      if (input.capture) {
        input.capture.build_error = `${built.status}:${built.reason}`;
      }
      throw new Error(`light_interview_${built.status}:${built.reason}`);
    }
    const light_output =
      input.injectOutput === undefined
        ? syntheticLightOutput({
            request: built.request,
            statement: hookInput.user_statement,
            locale: hookInput.locale,
            askMode: input.askMode,
            preferredNeedId: input.preferredNeedId,
            useSecondEligible: input.useSecondEligible,
            extractConstraint: input.extractConstraint,
            extractOption: input.extractOption,
            extractQuote: input.extractQuote,
            classification: input.classification,
            protectionKind: input.protectionKind,
            formalQuestion: input.formalQuestion,
            selectedNeedId: input.selectedNeedId,
            unresolvedAspects: input.unresolvedAspects,
            changes: input.changes,
            extractCertainty: input.extractCertainty,
          })
        : typeof input.injectOutput === "function"
          ? (input.injectOutput as LightModelInjectFn)({
              request: built.request,
              statement: hookInput.user_statement,
              locale: hookInput.locale,
            })
          : input.injectOutput;
    const parsed = parseLightInterviewOutput(
      light_output,
      built.request,
      hookInput.session,
    );
    if (!parsed.ok) {
      if (input.capture) {
        input.capture.build_error = `${parsed.status}:${parsed.reason}`;
        input.capture.request = built.request;
        input.capture.instructions = built.instructions;
        input.capture.light_output = light_output;
      }
      throw new Error(`light_interview_${parsed.status}:${parsed.reason}`);
    }
    const adapted = adaptLightInterviewOutput({
      parsed: parsed.output,
      request: built.request,
      session: hookInput.session,
      understanding: hookInput.understanding,
    });
    if (!adapted.ok) {
      throw new Error(`light_interview_${adapted.status}:${adapted.reason}`);
    }
    if (input.capture) {
      input.capture.request = built.request;
      input.capture.instructions = built.instructions;
      input.capture.light_output = light_output;
      input.capture.adapted = adapted.primary;
      input.capture.build_error = null;
    }
    return adapted.primary;
  };
}

function businessFromSession(
  session: POJUSessionState | null,
  plan: CapturedPrimaryRound["plan"],
): CapturedPrimaryRound["business"] {
  if (!session) return null;
  const dc = session.decision_context;
  const understanding = session.decision_understanding;
  const lastSent = understanding?.last_sent_question ?? null;
  return {
    fact_ids: (dc?.reality_facts ?? []).map((f) => f.fact_id),
    constraint_ids: (dc?.constraints ?? []).map((c) => c.constraint_id),
    fact_sources: (dc?.reality_facts ?? []).map((f) => ({
      fact_id: f.fact_id,
      source_turn_id: f.source_turn_id,
    })),
    facts: (dc?.reality_facts ?? []).map((f) => cloneJson(f) as unknown as Record<string, unknown>),
    constraints: (dc?.constraints ?? []).map(
      (c) => cloneJson(c) as unknown as Record<string, unknown>,
    ),
    investigation_selected_need_id:
      understanding?.investigation_path?.selected_need_id ?? null,
    investigation_formal_question:
      understanding?.investigation_path?.formal_question ?? null,
    investigation_path: cloneJson(understanding?.investigation_path ?? null),
    last_sent_plan_id: lastSent?.plan_id ?? null,
    last_sent_need_ids: [...(lastSent?.need_ids ?? [])],
    last_sent_dir_ids: [...(lastSent?.dir_ids ?? [])],
    last_sent_ddr_ids: [...(lastSent?.ddr_ids ?? [])],
    last_sent_role_codes: [...(lastSent?.fact_role_codes ?? [])],
    last_sent_question_text: lastSent?.question_text ?? null,
    next_plan_need_ids: [...(plan?.need_ids ?? [])],
    next_plan_dir_ids: [...(plan?.dir_ids ?? [])],
    next_plan_ddr_ids: [...(plan?.ddr_ids ?? [])],
    next_plan_role_codes: [...(plan?.fact_role_codes ?? [])],
    next_plan_question_text: plan?.question_text ?? null,
    response_text: null,
    suggested_replies: null,
    readiness_verdict: understanding?.readiness?.verdict ?? null,
    can_ask: understanding?.readiness?.can_ask ?? null,
    report_coverage: cloneJson(understanding?.report_coverage ?? null),
    current_intake_layer: understanding?.current_intake_layer ?? null,
    dc_version: dc?.version ?? null,
    blueprint_version: session.decision_blueprint?.blueprint_version ?? null,
    asked_count: understanding?.budget?.session_asked_count ?? null,
  };
}

function answerSourceForTurn(session: POJUSessionState, turnId: string) {
  return (
    (session.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === turnId,
    ) ?? null
  );
}

function eligibleCount(request: LightInterviewRequest | null): number {
  return request?.inquiry.catalog.filter((row) => row.formal_selection_eligible)
    .length ?? 0;
}

export async function captureLightFirstTurn(input: {
  label: string;
  statement: string;
  locale: string;
  sessionId: string;
  sourceTurnId: string;
  askMode?: LightAskMode;
  preferredNeedId?: string | null;
  useSecondEligible?: boolean;
  now?: string;
  session?: POJUSessionState;
}): Promise<LightCapturedRound> {
  const { bootstrapFreshSessionMainLoop, __setM1rPersistForTests } = await import(
    "../../lib/poju/decision-intake/fresh-session-bootstrap"
  );
  const capture = {
    request: null as LightInterviewRequest | null,
    instructions: "",
    light_output: null as unknown,
    adapted: null as unknown,
    call_count: 0,
    build_error: null as string | null,
  };
  let constructorError: string | null = null;
  let session: POJUSessionState | null = null;
  let plan: CapturedPrimaryRound["plan"] = null;
  let authorization: string | null = null;
  let turnResult: string | null = null;
  let persistError: string | null = null;
  let answerEvent: unknown = null;
  let authorizedQuestion: string | null = null;
  let answerSource: CapturedPrimaryRound["answer_source"] = null;
  let responseText: string | null = null;
  let suggestedReplies: unknown = null;
  __setM1rPersistForTests(memoryDcPersist);
  try {
    const start =
      input.session ??
      firstTurnSession({
        sessionId: input.sessionId,
        statement: input.statement,
        sourceTurnId: input.sourceTurnId,
        locale: input.locale,
      });
    const turn = await bootstrapFreshSessionMainLoop({
      session: start,
      statement: input.statement,
      source_turn_id: input.sourceTurnId,
      now: input.now ?? DI21_SYNTH_NOW,
      locale: input.locale,
      test_hooks: {
        dcCollectPersist: memoryDcPersist,
        primaryQaModel: createLightPrimaryHook({
          sourceTurnId: input.sourceTurnId,
          askMode: input.askMode ?? "auto",
          preferredNeedId: input.preferredNeedId,
          useSecondEligible: input.useSecondEligible,
          capture,
        }),
      },
    });
    session = turn.session;
    plan = turn.plan ?? null;
    answerSource = answerSourceForTurn(turn.session, input.sourceTurnId);
    turnResult = turn.outcome;
    persistError = turn.persist_error ?? null;
    answerEvent = turn.answer_event ?? null;
    authorizedQuestion = turn.authorized_question;
    responseText = turn.model_response_text ?? null;
    suggestedReplies = turn.suggested_replies ?? null;
    authorization = turn.authorized_question
      ? "authorized"
      : turn.outcome === "ask_authorization_rejected"
        ? `rejected:${turn.ask_error ?? "unknown"}`
        : turn.outcome === "ready_no_question"
          ? "legal_no_ask"
          : turn.ask_error ?? turn.outcome;
    if (!capture.request && !capture.build_error) {
      constructorError =
        turn.bootstrap_error ?? turn.persist_error ?? "missing_light_request";
    }
    if (capture.build_error) constructorError = capture.build_error;
  } catch (err) {
    constructorError = err instanceof Error ? err.message : "light_first_threw";
  } finally {
    __setM1rPersistForTests(null);
  }

  return {
    label: input.label,
    chain: "light",
    init_only: true,
    locale: input.locale,
    statement: input.statement,
    instructions: capture.instructions,
    user: (capture.request ?? {}) as unknown as Record<string, unknown>,
    request: capture.request,
    light_output: capture.light_output,
    adapted: capture.adapted,
    messages: capture.request
      ? [
          { role: "system", content: capture.instructions },
          { role: "user", content: JSON.stringify(capture.request) },
        ]
      : [],
    synthetic_content: capture.light_output
      ? JSON.stringify(capture.light_output)
      : "",
    request_body: null,
    call_count: capture.call_count,
    parse_ok: Boolean(capture.adapted) && !constructorError,
    authorization_result: authorization,
    turn_result: turnResult,
    persist_error: persistError,
    answer_event: answerEvent,
    constructor_error: constructorError,
    session,
    plan,
    answer_source: answerSource,
    authorized_question: authorizedQuestion,
    selected_need_id:
      capture.request && capture.light_output && typeof capture.light_output === "object"
        ? ((capture.light_output as { next?: { need_id?: string } | null }).next
            ?.need_id ?? null)
        : null,
    eligible_need_count: eligibleCount(capture.request),
    response_text: responseText,
    suggested_replies: suggestedReplies,
    business: businessFromSession(session, plan),
  };
}

export async function captureLightOrdinary(input: {
  label: string;
  session: POJUSessionState;
  statement: string;
  sourceTurnId: string;
  locale: string;
  askMode?: LightAskMode;
  preferredNeedId?: string | null;
  extractConstraint?: boolean;
  extractOption?: boolean;
  extractQuote?: string | null;
  classification?: string;
  protectionKind?: string;
  formalQuestion?: string | null;
  selectedNeedId?: string | null;
  unresolvedAspects?: string[];
  changes?: Array<Record<string, unknown>>;
  extractCertainty?: string;
  injectOutput?: LightModelInject;
  appendMessage?: boolean;
  now?: string;
}): Promise<LightCapturedRound> {
  const { runAdaptiveQuestionTurn } = await import(
    "../../lib/poju/decision-intake/adaptive-turn"
  );
  const capture = {
    request: null as LightInterviewRequest | null,
    instructions: "",
    light_output: null as unknown,
    adapted: null as unknown,
    call_count: 0,
    build_error: null as string | null,
  };
  let constructorError: string | null = null;
  let session: POJUSessionState | null = null;
  let plan: CapturedPrimaryRound["plan"] = null;
  let authorization: string | null = null;
  let turnResult: string | null = null;
  let persistError: string | null = null;
  let answerEvent: unknown = null;
  let authorizedQuestion: string | null = null;
  let answerSource: CapturedPrimaryRound["answer_source"] = null;
  let responseText: string | null = null;
  let suggestedReplies: unknown = null;
  try {
    const inbound =
      input.appendMessage === false
        ? input.session
        : appendUserAuthoredMessage(input.session, {
            statement: input.statement,
            sourceTurnId: input.sourceTurnId,
            timestamp: input.now ?? DI21_SYNTH_NOW,
          });
    const turn = await runAdaptiveQuestionTurn({
      session: inbound,
      statement: input.statement,
      source_turn_id: input.sourceTurnId,
      now: input.now ?? DI21_SYNTH_NOW,
      locale: input.locale,
      test_hooks: {
        dcCollectPersist: memoryDcPersist,
        pendingBindPersist: memoryDcPersist,
        intakeControlPersist: memoryDcPersist,
        conflictClarifyPersist: memoryDcPersist,
        primaryQaModel: createLightPrimaryHook({
          sourceTurnId: input.sourceTurnId,
          askMode: input.askMode ?? "auto",
          preferredNeedId: input.preferredNeedId,
          extractConstraint: input.extractConstraint,
          extractOption: input.extractOption,
          extractQuote: input.extractQuote,
          classification: input.classification,
          protectionKind: input.protectionKind,
          formalQuestion: input.formalQuestion,
          selectedNeedId: input.selectedNeedId,
          unresolvedAspects: input.unresolvedAspects,
          changes: input.changes,
          extractCertainty: input.extractCertainty,
          injectOutput: input.injectOutput,
          capture,
        }),
      },
    });
    session = turn.session;
    plan = turn.plan ?? null;
    answerSource = answerSourceForTurn(turn.session, input.sourceTurnId);
    turnResult = turn.outcome;
    persistError = turn.persist_error ?? null;
    answerEvent = turn.answer_event ?? null;
    authorizedQuestion = turn.authorized_question;
    responseText = turn.model_response_text ?? null;
    suggestedReplies = turn.suggested_replies ?? null;
    authorization = turn.authorized_question
      ? "authorized"
      : turn.outcome === "ask_authorization_rejected"
        ? `rejected:${turn.ask_error ?? "unknown"}`
        : turn.outcome === "ready_no_question"
          ? "legal_no_ask"
          : turn.ask_error ?? turn.outcome;
    if (!capture.request && !capture.build_error) {
      constructorError = turn.persist_error ?? "missing_light_request";
    }
    if (capture.build_error) constructorError = capture.build_error;
  } catch (err) {
    constructorError = err instanceof Error ? err.message : "light_ordinary_threw";
  }

  return {
    label: input.label,
    chain: "light",
    init_only: false,
    locale: input.locale,
    statement: input.statement,
    instructions: capture.instructions,
    user: (capture.request ?? {}) as unknown as Record<string, unknown>,
    request: capture.request,
    light_output: capture.light_output,
    adapted: capture.adapted,
    messages: capture.request
      ? [
          { role: "system", content: capture.instructions },
          { role: "user", content: JSON.stringify(capture.request) },
        ]
      : [],
    synthetic_content: capture.light_output
      ? JSON.stringify(capture.light_output)
      : "",
    request_body: null,
    call_count: capture.call_count,
    parse_ok: Boolean(capture.adapted) && !constructorError,
    authorization_result: authorization,
    turn_result: turnResult,
    persist_error: persistError,
    answer_event: answerEvent,
    constructor_error: constructorError,
    session,
    plan,
    answer_source: answerSource,
    authorized_question: authorizedQuestion,
    selected_need_id:
      capture.light_output && typeof capture.light_output === "object"
        ? ((capture.light_output as { next?: { need_id?: string } | null }).next
            ?.need_id ?? null)
        : null,
    eligible_need_count: eligibleCount(capture.request),
    response_text: responseText,
    suggested_replies: suggestedReplies,
    business: businessFromSession(session, plan),
  };
}

function pickLegacyEligibleNeedId(
  user: Record<string, unknown>,
  preferred?: string | null,
): string | null {
  const block = user.report_information_needs;
  if (!block || typeof block !== "object" || Array.isArray(block)) return null;
  const needs = (block as { needs?: unknown }).needs;
  if (!Array.isArray(needs)) return null;
  const wanted = preferred ?? DI21_NEED_CONSTRAINTS;
  const preferredHit = needs.find(
    (row) =>
      row &&
      typeof row === "object" &&
      (row as { need_id?: unknown }).need_id === wanted &&
      (row as { formal_selection_eligible?: unknown }).formal_selection_eligible ===
        true,
  );
  if (
    preferredHit &&
    typeof (preferredHit as { need_id?: unknown }).need_id === "string"
  ) {
    return (preferredHit as { need_id: string }).need_id;
  }
  for (const row of needs) {
    if (
      row &&
      typeof row === "object" &&
      (row as { formal_selection_eligible?: unknown }).formal_selection_eligible ===
        true &&
      typeof (row as { need_id?: unknown }).need_id === "string"
    ) {
      return (row as { need_id: string }).need_id;
    }
  }
  return null;
}

function parseSyntheticJson(content: string): unknown {
  if (!content) return null;
  try {
    return JSON.parse(content) as unknown;
  } catch {
    return null;
  }
}

export async function pickSharedFormalNeedId(input: {
  session: POJUSessionState;
  statement: string;
  sourceTurnId: string;
  locale: string;
  now?: string;
}): Promise<string | null> {
  const inbound = appendUserAuthoredMessage(input.session, {
    statement: input.statement,
    sourceTurnId: input.sourceTurnId,
    timestamp: input.now ?? DI21_SYNTH_NOW,
  });
  const understanding = await buildUnderstandingFromSession(inbound);
  const built = buildLightInterviewRequest({
    session: inbound,
    understanding,
    locale: input.locale,
    init_only: false,
    current_message: { id: input.sourceTurnId, text: input.statement },
  });
  if (!built.ok) return null;
  return pickEligibleNeedId(built.request, DI21_NEED_CONSTRAINTS);
}

export function syntheticLegacyPrimaryOutput(input: {
  initOnly: boolean;
  user: Record<string, unknown>;
  statement: string;
  locale: string;
  askMode?: LightAskMode;
  preferredNeedId?: string | null;
  useSecondEligible?: boolean;
  extractConstraint?: boolean;
  extractOption?: boolean;
  classification?: string;
  protectionKind?: string;
  formalQuestion?: string | null;
  selectedNeedId?: string | null;
  unresolvedAspects?: string[];
  previousAssessment?: Array<{
    need_id: string;
    status: string;
    rationale: string;
  }> | null;
}): Record<string, unknown> {
  const copy = localeCopy(input.locale);
  const askMode = input.askMode ?? "auto";
  const turnControl =
    input.user.turn_control &&
    typeof input.user.turn_control === "object" &&
    !Array.isArray(input.user.turn_control)
      ? (input.user.turn_control as { can_ask?: unknown; must_ask?: unknown })
      : { can_ask: true, must_ask: false };
  let selected: string | null = input.selectedNeedId ?? null;
  if (!selected && turnControl.can_ask !== false) {
    if (askMode === "must_ask_miss" || askMode === "no_ask") {
      selected = null;
    } else if (askMode === "structural_reject") {
      selected = DI21_STRUCTURAL_REJECT_NEED;
    } else if (askMode === "illegal_never") {
      selected = "need:local:02a-profile-relevant";
    } else if (askMode === "ask" || (askMode === "auto" && turnControl.must_ask === true)) {
      const first = pickLegacyEligibleNeedId(input.user, input.preferredNeedId);
      if (input.useSecondEligible) {
        const block = input.user.report_information_needs as { needs?: unknown[] };
        const second = (block.needs ?? []).find(
          (row) =>
            row &&
            typeof row === "object" &&
            (row as { formal_selection_eligible?: unknown }).formal_selection_eligible ===
              true &&
            (row as { need_id?: unknown }).need_id !== first,
        ) as { need_id?: string } | undefined;
        selected = second?.need_id ?? first;
      } else {
        selected = first;
      }
    } else if (askMode === "auto") {
      selected = pickLegacyEligibleNeedId(
        input.user,
        input.preferredNeedId ?? DI21_NEED_CONSTRAINTS,
      );
    }
  }
  const classification = input.classification ?? "clear_answer";
  const extracted =
    input.extractOption && input.statement.trim()
      ? [
          {
            text: input.statement.trim().slice(0, 500),
            semantic_kind: "reality_fact",
            role_code_hint: DI21_OPTION_ROLE,
            role_hint: null,
            certainty: "explicit",
            source_quote: input.statement.trim(),
          },
        ]
      : input.extractConstraint && input.statement.trim()
        ? [
            {
              text: input.statement.trim().slice(0, 500),
              semantic_kind: "constraint",
              role_code_hint: DI21_CONSTRAINT_ROLE,
              role_hint: null,
              certainty: "explicit",
              source_quote: input.statement.trim(),
              constraint_category: "financial",
              rigidity: "hard",
            },
          ]
        : [];
  return {
    answer_interpretation: input.initOnly
      ? null
      : {
          classification,
          extracted_items: extracted,
          unresolved_aspects: [...(input.unresolvedAspects ?? [])],
          explanation: copy.understanding,
          goal_change_target_quote: null,
        },
    understanding: {
      current_understanding_narrative: copy.understanding,
      understood_labels: [],
      need_to_understand: [],
    },
    report_need_assessment: (() => {
      const rows = [...(input.previousAssessment ?? [])].filter(
        (row) => row.need_id !== selected,
      );
      if (selected) {
        rows.push({
          need_id: selected,
          status: "relevant_now",
          rationale: "synthetic selected need remains material",
        });
      }
      return rows;
    })(),
    investigation_path: {
      current_focus: selected ?? "",
      selected_need_id: selected,
      formal_question: selected ? input.formalQuestion ?? copy.formal : null,
      selection_reason: selected
        ? "synthetic selected need remains material"
        : "synthetic_no_selection",
      deferred_need_ids: [],
      not_relevant_need_ids: [],
      already_sufficient_need_ids: [],
      insufficient_evidence_need_ids: [],
      topic_reassessment_required: false,
      next_focus_hints: [],
      topic_hypothesis: null,
    },
    question_preferences: [],
    response: {
      response_text: copy.reply,
      suggested_replies: copy.replies,
    },
    pending_control_resolution: null,
    pending_answer_resolution: null,
    intake_protection_resolution: input.initOnly
      ? null
      : {
          kind: input.protectionKind ?? protectionFromClassification(classification),
          evidence_summary: "synthetic protection judgment from this turn",
        },
    conflict_clarification_resolution: null,
  };
}

export async function captureLegacyFirstTurn(input: {
  label: string;
  statement: string;
  locale: string;
  sessionId: string;
  sourceTurnId: string;
  session: POJUSessionState;
  askMode?: LightAskMode;
  preferredNeedId?: string | null;
  now?: string;
}): Promise<LightCapturedRound> {
  const { bootstrapFreshSessionMainLoop, __setM1rPersistForTests } = await import(
    "../../lib/poju/decision-intake/fresh-session-bootstrap"
  );
  let capturedUser = "";
  let capturedDeveloper = "";
  let capturedMessages: Array<{ role: string; content: string }> = [];
  let syntheticContent = "";
  let callCount = 0;
  let constructorError: string | null = null;
  let session: POJUSessionState | null = null;
  let plan: CapturedPrimaryRound["plan"] = null;
  let authorization: string | null = null;
  let turnResult: string | null = null;
  let persistError: string | null = null;
  let answerEvent: unknown = null;
  let authorizedQuestion: string | null = null;
  let answerSource: CapturedPrimaryRound["answer_source"] = null;
  let responseText: string | null = null;
  let suggestedReplies: unknown = null;
  let selectedNeedId: string | null = null;
  __setM1rPersistForTests(memoryDcPersist);
  try {
    const turn = await bootstrapFreshSessionMainLoop({
      session: input.session,
      statement: input.statement,
      source_turn_id: input.sourceTurnId,
      now: input.now ?? DI21_SYNTH_NOW,
      locale: input.locale,
      test_hooks: {
        dcCollectPersist: memoryDcPersist,
        primaryQaLunaCaller: async ({ messages }) => {
          callCount += 1;
          const typed = messages as Array<{ role: string; content: string }>;
          capturedMessages = typed.map((row) => ({
            role: row.role,
            content: row.content,
          }));
          capturedDeveloper =
            typed.find((row) => row.role === "system")?.content ?? "";
          capturedUser = typed.find((row) => row.role === "user")?.content ?? "";
          const user = capturedUser ? parseCapturedUser(capturedUser) : {};
          const stub = syntheticLegacyPrimaryOutput({
            initOnly: true,
            user,
            statement: input.statement,
            locale: input.locale,
            askMode: input.askMode ?? "auto",
            preferredNeedId: input.preferredNeedId,
            previousAssessment: (
              input.session.decision_understanding?.report_need_assessment?.items ??
              []
            ).map((row) => ({
              need_id: row.need_id,
              status: row.status,
              rationale: row.rationale,
            })),
          });
          selectedNeedId =
            stub.investigation_path &&
            typeof stub.investigation_path === "object" &&
            typeof (stub.investigation_path as { selected_need_id?: unknown })
              .selected_need_id === "string"
              ? ((stub.investigation_path as { selected_need_id: string })
                  .selected_need_id)
              : null;
          const result = fakeLunaResult(stub);
          syntheticContent = result.content;
          return result;
        },
      },
    });
    session = turn.session;
    plan = turn.plan ?? null;
    answerSource = answerSourceForTurn(turn.session, input.sourceTurnId);
    turnResult = turn.outcome;
    persistError = turn.persist_error ?? null;
    answerEvent = turn.answer_event ?? null;
    authorizedQuestion = turn.authorized_question;
    responseText = turn.model_response_text ?? null;
    suggestedReplies = turn.suggested_replies ?? null;
    authorization = turn.authorized_question
      ? "authorized"
      : turn.outcome === "ask_authorization_rejected"
        ? `rejected:${turn.ask_error ?? "unknown"}`
        : turn.outcome === "ready_no_question"
          ? "legal_no_ask"
          : turn.ask_error ?? turn.outcome;
    if (!capturedUser) {
      constructorError =
        turn.bootstrap_error ?? turn.persist_error ?? "missing_captured_user";
    }
  } catch (err) {
    constructorError = err instanceof Error ? err.message : "legacy_first_threw";
  } finally {
    __setM1rPersistForTests(null);
  }
  const user = capturedUser ? parseCapturedUser(capturedUser) : {};
  return {
    label: input.label,
    chain: "legacy",
    init_only: true,
    locale: input.locale,
    statement: input.statement,
    instructions: capturedDeveloper,
    user,
    request: null,
    light_output: null,
    adapted: parseSyntheticJson(syntheticContent),
    messages: capturedMessages,
    synthetic_content: syntheticContent,
    request_body: null,
    call_count: callCount,
    parse_ok: Boolean(syntheticContent) && !constructorError,
    authorization_result: authorization,
    turn_result: turnResult,
    persist_error: persistError,
    answer_event: answerEvent,
    constructor_error: constructorError,
    session,
    plan,
    answer_source: answerSource,
    authorized_question: authorizedQuestion,
    selected_need_id: selectedNeedId,
    eligible_need_count: 0,
    response_text: responseText,
    suggested_replies: suggestedReplies,
    business: businessFromSession(session, plan),
  };
}

export async function captureLegacyOrdinary(input: {
  label: string;
  session: POJUSessionState;
  statement: string;
  sourceTurnId: string;
  locale: string;
  askMode?: LightAskMode;
  preferredNeedId?: string | null;
  extractConstraint?: boolean;
  extractOption?: boolean;
  classification?: string;
  protectionKind?: string;
  formalQuestion?: string | null;
  selectedNeedId?: string | null;
  unresolvedAspects?: string[];
  injectLegacyOutput?: LegacyModelInject;
  appendMessage?: boolean;
  now?: string;
}): Promise<LightCapturedRound> {
  const { runAdaptiveQuestionTurn } = await import(
    "../../lib/poju/decision-intake/adaptive-turn"
  );
  let capturedUser = "";
  let capturedDeveloper = "";
  let capturedMessages: Array<{ role: string; content: string }> = [];
  let syntheticContent = "";
  let callCount = 0;
  let constructorError: string | null = null;
  let session: POJUSessionState | null = null;
  let plan: CapturedPrimaryRound["plan"] = null;
  let authorization: string | null = null;
  let turnResult: string | null = null;
  let persistError: string | null = null;
  let answerEvent: unknown = null;
  let authorizedQuestion: string | null = null;
  let answerSource: CapturedPrimaryRound["answer_source"] = null;
  let responseText: string | null = null;
  let suggestedReplies: unknown = null;
  let selectedNeedId: string | null = null;
  try {
    const inbound =
      input.appendMessage === false
        ? input.session
        : appendUserAuthoredMessage(input.session, {
            statement: input.statement,
            sourceTurnId: input.sourceTurnId,
            timestamp: input.now ?? DI21_SYNTH_NOW,
          });
    const turn = await runAdaptiveQuestionTurn({
      session: inbound,
      statement: input.statement,
      source_turn_id: input.sourceTurnId,
      now: input.now ?? DI21_SYNTH_NOW,
      locale: input.locale,
      test_hooks: {
        dcCollectPersist: memoryDcPersist,
        pendingBindPersist: memoryDcPersist,
        intakeControlPersist: memoryDcPersist,
        conflictClarifyPersist: memoryDcPersist,
        primaryQaLunaCaller: async ({ messages }) => {
          callCount += 1;
          const typed = messages as Array<{ role: string; content: string }>;
          capturedMessages = typed.map((row) => ({
            role: row.role,
            content: row.content,
          }));
          capturedDeveloper =
            typed.find((row) => row.role === "system")?.content ?? "";
          capturedUser = typed.find((row) => row.role === "user")?.content ?? "";
          const user = capturedUser ? parseCapturedUser(capturedUser) : {};
          const previousAssessment = (
            inbound.decision_understanding?.report_need_assessment?.items ?? []
          ).map((row) => ({
            need_id: row.need_id,
            status: row.status,
            rationale: row.rationale,
          }));
          const stub =
            typeof input.injectLegacyOutput === "function"
              ? (input.injectLegacyOutput as LegacyModelInjectFn)({
                  user,
                  statement: input.statement,
                  locale: input.locale,
                  previousAssessment,
                })
              : input.injectLegacyOutput &&
                  typeof input.injectLegacyOutput === "object" &&
                  !Array.isArray(input.injectLegacyOutput)
                ? (input.injectLegacyOutput as Record<string, unknown>)
                : syntheticLegacyPrimaryOutput({
                    initOnly: false,
                    user,
                    statement: input.statement,
                    locale: input.locale,
                    askMode: input.askMode ?? "auto",
                    preferredNeedId: input.preferredNeedId,
                    extractConstraint: input.extractConstraint,
                    extractOption: input.extractOption,
                    classification: input.classification,
                    protectionKind: input.protectionKind,
                    formalQuestion: input.formalQuestion,
                    selectedNeedId: input.selectedNeedId,
                    unresolvedAspects: input.unresolvedAspects,
                    previousAssessment,
                  });
          selectedNeedId =
            stub.investigation_path &&
            typeof stub.investigation_path === "object" &&
            typeof (stub.investigation_path as { selected_need_id?: unknown })
              .selected_need_id === "string"
              ? ((stub.investigation_path as { selected_need_id: string })
                  .selected_need_id)
              : null;
          const result = fakeLunaResult(stub);
          syntheticContent = result.content;
          return result;
        },
      },
    });
    session = turn.session;
    plan = turn.plan ?? null;
    answerSource = answerSourceForTurn(turn.session, input.sourceTurnId);
    turnResult = turn.outcome;
    persistError = turn.persist_error ?? null;
    answerEvent = turn.answer_event ?? null;
    authorizedQuestion = turn.authorized_question;
    responseText = turn.model_response_text ?? null;
    suggestedReplies = turn.suggested_replies ?? null;
    authorization = turn.authorized_question
      ? "authorized"
      : turn.outcome === "ask_authorization_rejected"
        ? `rejected:${turn.ask_error ?? "unknown"}`
        : turn.outcome === "ready_no_question"
          ? "legal_no_ask"
          : turn.ask_error ?? turn.outcome;
    if (!capturedUser) {
      constructorError = turn.persist_error ?? "missing_captured_user";
    }
  } catch (err) {
    constructorError = err instanceof Error ? err.message : "legacy_ordinary_threw";
  }
  const user = capturedUser ? parseCapturedUser(capturedUser) : {};
  return {
    label: input.label,
    chain: "legacy",
    init_only: false,
    locale: input.locale,
    statement: input.statement,
    instructions: capturedDeveloper,
    user,
    request: null,
    light_output: null,
    adapted: parseSyntheticJson(syntheticContent),
    messages: capturedMessages,
    synthetic_content: syntheticContent,
    request_body: null,
    call_count: callCount,
    parse_ok: Boolean(syntheticContent) && !constructorError,
    authorization_result: authorization,
    turn_result: turnResult,
    persist_error: persistError,
    answer_event: answerEvent,
    constructor_error: constructorError,
    session,
    plan,
    answer_source: answerSource,
    authorized_question: authorizedQuestion,
    selected_need_id: selectedNeedId,
    eligible_need_count: 0,
    response_text: responseText,
    suggested_replies: suggestedReplies,
    business: businessFromSession(session, plan),
  };
}

export function legacyHistoryAndCurrent(user: Record<string, unknown>): {
  history: unknown;
  current_message: unknown;
} {
  return {
    history: user.conversation_history ?? [],
    current_message: user.current_user_message ?? null,
  };
}

export function withPfaSentinel(session: POJUSessionState): POJUSessionState {
  const messages: POJUMessage[] = [
    ...(session.messages ?? []),
    {
      role: "assistant",
      content: DI21_PFA_SENTINEL,
      timestamp: DI21_SYNTH_NOW,
      client_id: "pfa_sentinel_r3a",
      meta: {
        personal_feature: true,
        conversation_provenance: {
          kind: "pfa_display_only",
          fact_authority: "non_user",
        },
      },
    },
  ];
  return { ...session, messages };
}

export function withLocalProfileIntroduction(
  session: POJUSessionState,
): POJUSessionState {
  const intro: POJUMessage = {
    role: "assistant",
    content: "Local profile introduction stays under the existing history policy.",
    timestamp: DI21_SYNTH_NOW,
    client_id: "local_profile_intro_r3a",
    meta: {
      matrix_welcome: true,
    },
  };
  return { ...session, messages: [intro, ...(session.messages ?? [])] };
}

export async function buildUnderstandingFromSession(
  session: POJUSessionState,
): Promise<UnderstandingState> {
  if (session.decision_understanding) return session.decision_understanding;
  const { refreshDecisionUnderstanding } = await import(
    "../../lib/poju/decision-intake/understanding-state"
  );
  const refreshed = refreshDecisionUnderstanding(session, { now: DI21_SYNTH_NOW });
  if (!refreshed.decision_understanding) {
    throw new Error("understanding_refresh_failed");
  }
  return refreshed.decision_understanding;
}

export function cloneSession(session: POJUSessionState): POJUSessionState {
  return cloneJson(session);
}

export function stampCurrentNeedJudgment(
  session: POJUSessionState,
  items: Array<{
    need_id: string;
    status: string;
    rationale: string;
    condition?: string;
    evidence_anchors?: string[];
  }>,
  path?: {
    already_sufficient_need_ids?: string[];
    not_relevant_need_ids?: string[];
    deferred_need_ids?: string[];
  },
): POJUSessionState {
  const next = cloneJson(session);
  const dc = next.decision_context;
  const understanding = next.decision_understanding;
  if (!dc || !understanding) {
    throw new Error("stamp_need_judgment_requires_dc_and_understanding");
  }
  const blueprintVersion = next.decision_blueprint?.blueprint_version ?? -1;
  understanding.report_need_assessment = {
    report_information_needs_version: REPORT_INFORMATION_NEEDS_VERSION,
    context_id: dc.context_id,
    context_version: dc.version,
    blueprint_version: blueprintVersion,
    assessed_at: DI21_SYNTH_NOW,
    items: items.map((row) => ({
      need_id: row.need_id,
      status: row.status as ReportNeedAssessmentStatus,
      rationale: row.rationale,
      ...(row.condition ? { condition: row.condition } : {}),
      ...(row.evidence_anchors ? { evidence_anchors: [...row.evidence_anchors] } : {}),
    })),
  };
  const previousPath = understanding.investigation_path;
  understanding.investigation_path = {
    current_focus: previousPath?.current_focus ?? "",
    selected_need_id: previousPath?.selected_need_id ?? null,
    formal_question: previousPath?.formal_question ?? null,
    selection_reason: previousPath?.selection_reason ?? "",
    deferred_need_ids: [...(path?.deferred_need_ids ?? previousPath?.deferred_need_ids ?? [])],
    not_relevant_need_ids: [
      ...(path?.not_relevant_need_ids ?? previousPath?.not_relevant_need_ids ?? []),
    ],
    already_sufficient_need_ids: [
      ...(path?.already_sufficient_need_ids ??
        previousPath?.already_sufficient_need_ids ??
        []),
    ],
    insufficient_evidence_need_ids: [
      ...(previousPath?.insufficient_evidence_need_ids ?? []),
    ],
    topic_reassessment_required: previousPath?.topic_reassessment_required ?? false,
    next_focus_hints: [...(previousPath?.next_focus_hints ?? [])],
    topic_hypothesis: previousPath?.topic_hypothesis ?? null,
    topic_reassessment_proposal: previousPath?.topic_reassessment_proposal ?? null,
    report_information_needs_version: REPORT_INFORMATION_NEEDS_VERSION,
    context_id: dc.context_id,
    context_version: dc.version,
    blueprint_version: blueprintVersion,
    assessed_at: DI21_SYNTH_NOW,
  };
  next.decision_understanding = understanding;
  return next;
}

export function bumpDecisionContextVersion(
  session: POJUSessionState,
): POJUSessionState {
  const next = cloneJson(session);
  if (!next.decision_context) throw new Error("bump_requires_dc");
  next.decision_context = {
    ...next.decision_context,
    version: next.decision_context.version + 1,
  };
  return next;
}

function lastSentIds(session: POJUSessionState): {
  plan_id: string;
  role_codes: string[];
  dir_ids: string[];
} {
  const last = session.decision_understanding?.last_sent_question;
  if (!last) throw new Error("dedicated_flow_requires_last_sent");
  return {
    plan_id: last.plan_id,
    role_codes: [...(last.fact_role_codes ?? [])],
    dir_ids: [...last.dir_ids],
  };
}

export function withAwaitingTargetControl(
  session: POJUSessionState,
): POJUSessionState {
  const next = cloneJson(session);
  const sent = lastSentIds(next);
  next.pending_intake_control = {
    status: "pending",
    source_turn_id: "turn_awaiting_target",
    original_statement: "我想换一个决策目标。",
    original_classification: "goal_change",
    items: [
      {
        item_id: "turn_awaiting_target#goal_change",
        kind: "goal_change",
        source_turn_id: "turn_awaiting_target",
        text: "我想换一个决策目标。",
        sent_question_id: sent.plan_id,
        authorized_role_codes: sent.role_codes,
        authorized_dir_ids: sent.dir_ids,
        status: "pending",
        source_statement: "我想换一个决策目标。",
        attempts: 0,
      },
    ],
    clarification_plan: null,
    clarification_plan_id: null,
    resolving_item_id: "turn_awaiting_target#goal_change",
  };
  return next;
}

export function withOrdinaryClarificationControl(
  session: POJUSessionState,
): POJUSessionState {
  const next = cloneJson(session);
  const sent = lastSentIds(next);
  next.pending_intake_control = {
    status: "pending",
    source_turn_id: "turn_ordinary_clarification",
    original_statement: "这件事我还需要再想一想。",
    original_classification: "vague_answer",
    items: [
      {
        item_id: "turn_ordinary_clarification#unresolved_aspect",
        kind: "unresolved_aspect",
        source_turn_id: "turn_ordinary_clarification",
        text: "这件事我还需要再想一想。",
        sent_question_id: sent.plan_id,
        authorized_role_codes: sent.role_codes,
        authorized_dir_ids: sent.dir_ids,
        status: "pending",
        source_statement: "这件事我还需要再想一想。",
        attempts: 0,
      },
    ],
    clarification_plan: null,
    clarification_plan_id: null,
    resolving_item_id: "turn_ordinary_clarification#unresolved_aspect",
  };
  return next;
}

export function withConflictClarification(
  session: POJUSessionState,
  conflictId: string,
  factIds: [string, string],
): POJUSessionState {
  const next = cloneJson(session);
  const understanding = next.decision_understanding;
  if (!understanding?.last_sent_question) {
    throw new Error("conflict_requires_last_sent");
  }
  understanding.last_sent_question = {
    ...understanding.last_sent_question,
    conflict_clarification: {
      conflict_id: conflictId,
      fact_ids: [...factIds],
    },
  };
  next.decision_understanding = understanding;
  return next;
}

export function withCoexistingDedicatedFlows(
  session: POJUSessionState,
): POJUSessionState {
  const next = withConflictClarification(
    withOrdinaryClarificationControl(session),
    "conflict_coexist",
    ["fact_coexist_a", "fact_coexist_b"],
  );
  const sent = lastSentIds(next);
  next.pending_answer_resolution = {
    status: "pending",
    source_turn_id: "turn_coexist_pending",
    original_statement: "我目前仍在职，也可能先看看其他选项。",
    original_classification: "vague_answer",
    unresolved_items: [
      {
        item_id: "turn_coexist_pending#0",
        source_turn_id: "turn_coexist_pending",
        text: "我目前仍在职，也可能先看看其他选项。",
        semantic_kind: "reality_fact",
        certainty: "unclear",
        reason: "unclear_certainty",
        sent_question_id: sent.plan_id,
        authorized_role_codes: sent.role_codes,
        authorized_dir_ids: sent.dir_ids,
        authorized_ddr_ids: [],
        source_statement: "我目前仍在职，也可能先看看其他选项。",
        source_quote: "我目前仍在职",
        attempts: 0,
      },
    ],
    rejected_items: [],
    authorized_role_codes: sent.role_codes,
    authorized_dir_ids: sent.dir_ids,
    sent_question_id: sent.plan_id,
    clarification_plan: null,
    clarification_plan_id: null,
    resolving_item_id: "turn_coexist_pending#0",
    source_turn_ids: ["turn_coexist_pending"],
  };
  return next;
}

export async function buildNeedAuthorizationSession(input: {
  sessionId: string;
  locale: string;
}): Promise<POJUSessionState> {
  const session = await buildAnswerSession({
    sessionId: input.sessionId,
    locale: input.locale,
    originalQuestion: "Should I stay or take the offer?",
    lastQuestion: "Which hard constraints cannot move right now?",
  });
  const dc = session.decision_context;
  if (!dc) throw new Error("need_auth_session_missing_dc");
  return {
    ...session,
    decision_context: {
      ...dc,
      reality_facts: [
        ...dc.reality_facts,
        {
          fact_id: DI21_NEED_AUTH_OPTION_FACT_ID,
          statement:
            "Staying at the current company and taking the Austin offer are both still being considered.",
          status: "unverified",
          verification_level: "user_estimate",
          source_stage: "collecting",
          source_turn_id: "turn_r3a_opt_estimate",
          user_confirmed: false,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
        },
      ],
    },
  };
}

export type LightSpecialCapturedRound = LightCapturedRound & {
  special_request: LightSpecialInterviewRequest | null;
  binding: LightSpecialBindingSnapshot | null;
  flow: string | null;
  opening_decision: string | null;
  persist_keys: string[];
  opening_stash: LightSpecialOpeningStash | null;
};

export {
  emptyLightSpecialOpeningStash,
  inspectLightSpecialOpeningResumeRecord,
  restoreLightSpecialOpeningStash,
  serializeLightSpecialOpeningStash,
};
export type { LightSpecialOpeningStash };

export type LightSpecialModelInjectFn = (input: {
  request: LightSpecialInterviewRequest;
  statement: string;
  locale: string;
  flow: string;
}) => unknown;

export type LightSpecialModelInject = unknown | LightSpecialModelInjectFn;

function localeSpecialCopy(locale: string): {
  understanding: string;
  reply: string;
  replies: Array<{ label: string; value: string }>;
} {
  const copy = localeCopy(locale);
  return {
    understanding: copy.understanding,
    reply: copy.reply,
    replies: copy.replies,
  };
}

export function syntheticLightSpecialOutput(input: {
  request: LightSpecialInterviewRequest;
  statement: string;
  locale: string;
  flow?: string;
  classification?: string;
  protectionKind?: string;
  changes?: Array<Record<string, unknown>>;
  unresolvedAspects?: string[];
  next?: Record<string, unknown> | null;
  pending_answer_resolution?: Record<string, unknown> | null;
  pending_control_resolution?: Record<string, unknown> | null;
  conflict_clarification_resolution?: Record<string, unknown> | null;
  goal_change_target_quote?: string | null;
  correction?: { target_fact_id: string; role_code: string } | null;
  opening?: { disposition: "usable" | "off_topic" | "unusable"; evidence_summary: string } | null;
  askMode?: LightAskMode;
  preferredNeedId?: string | null;
  selectedNeedId?: string | null;
  formalQuestion?: string | null;
}): Record<string, unknown> {
  const copy = localeSpecialCopy(input.locale);
  const flow = input.flow ?? (input.request.init_only ? "opening" : input.request.special?.mode ?? "ordinary");
  const dedicated = Boolean(input.request.special);
  const classification = input.classification ?? "clear_answer";
  const invalidTurn = classification === "off_topic" || classification === "invalid_input";
  const ordinary = syntheticLightOutput({
    request: input.request,
    statement: input.statement,
    locale: input.locale,
    askMode: dedicated || invalidTurn ? "no_ask" : input.askMode ?? "auto",
    preferredNeedId: input.preferredNeedId,
    selectedNeedId: input.selectedNeedId,
    formalQuestion: input.formalQuestion,
    classification,
    protectionKind: input.protectionKind,
    changes:
      dedicated &&
      !(
        input.request.special?.mode === "pending_control" &&
        input.request.special.context &&
        isPendingControlContext(input.request.special.context) &&
        input.request.special.context.phase === "clarification"
      )
        ? []
        : input.changes,
    unresolvedAspects: input.unresolvedAspects,
  });
  if (dedicated || classification === "goal_change" || classification === "correction") {
    ordinary.next = null;
    ordinary.need_opinions = [];
    if (
      !(
        input.request.special?.mode === "pending_control" &&
        input.request.special.context &&
        isPendingControlContext(input.request.special.context) &&
        input.request.special.context.phase === "clarification"
      )
    ) {
      if (ordinary.answer && typeof ordinary.answer === "object") {
        (ordinary.answer as { changes: unknown[] }).changes = invalidTurn
          ? []
          : input.changes ?? [];
      }
    }
  }
  if (flow === "opening") {
    ordinary.answer = null;
    ordinary.intake_protection = null;
    ordinary.opening = input.opening ?? {
      disposition: "usable",
      evidence_summary: "opening is a usable decision question",
    };
  }
  if (input.pending_answer_resolution !== undefined) {
    ordinary.pending_answer_resolution = input.pending_answer_resolution;
  }
  if (input.pending_control_resolution !== undefined) {
    ordinary.pending_control_resolution = input.pending_control_resolution;
  }
  if (input.conflict_clarification_resolution !== undefined) {
    ordinary.conflict_clarification_resolution = input.conflict_clarification_resolution;
  }
  if (input.goal_change_target_quote !== undefined) {
    ordinary.goal_change_target_quote = input.goal_change_target_quote;
  }
  if (input.correction) ordinary.correction = input.correction;
  ordinary.understanding = copy.understanding;
  ordinary.reply = copy.reply;
  ordinary.suggestions = copy.replies;
  return ordinary;
}

export function createIsolatedMemoryPersist(): {
  persist: (
    previous: POJUSessionState,
    next: POJUSessionState,
    idempotency_key: string,
  ) => Promise<{ session: POJUSessionState; committed: boolean; error?: string }>;
  keys: string[];
  sessions: POJUSessionState[];
  failNext: boolean;
} {
  const state = {
    persist: memoryDcPersist as (
      previous: POJUSessionState,
      next: POJUSessionState,
      idempotency_key: string,
    ) => Promise<{ session: POJUSessionState; committed: boolean; error?: string }>,
    keys: [] as string[],
    sessions: [] as POJUSessionState[],
    failNext: false,
  };
  state.persist = async (previous, next, key) => {
    if (state.failNext) {
      state.failNext = false;
      return { session: previous, committed: false, error: "persist_failed" };
    }
    state.keys.push(key);
    const committed = await memoryDcPersist(previous, next, key);
    state.sessions.push(cloneJson(committed.session));
    return committed;
  };
  return state;
}

export type D1ParsedCorrectionHolder = {
  target_fact_id: string | null;
  role_code: string | null;
};

export function createLightInterviewD1CandidateHook(
  correctionHolder?: D1ParsedCorrectionHolder,
) {
  return {
    canAcceptExistingAnswer,
    projectGroundedWrites: projectLightInterviewGroundedWrites,
    volunteeredWritesAllowed: volunteeredWritesAllowedForOrdinaryTurn,
    mergeVolunteeredWrites: mergeLightInterviewVolunteeredWrites,
    attachVolunteeredBindings: attachVolunteeredBindingsToAnswerSource,
    parsedCorrectionTarget: () =>
      correctionHolder?.target_fact_id && correctionHolder.role_code
        ? {
            target_fact_id: correctionHolder.target_fact_id,
            role_code: correctionHolder.role_code,
          }
        : null,
    needAllowedByCurrentGaps: lightInterviewNeedAllowedByCurrentGaps,
    validateD1Correction: (
      input: Parameters<typeof validateLightInterviewD1Correction>[0],
    ) =>
      validateLightInterviewD1Correction({
        ...input,
        target_fact_id:
          input.target_fact_id ?? correctionHolder?.target_fact_id ?? null,
        role_code_hint: input.role_code_hint ?? correctionHolder?.role_code ?? null,
      }),
  };
}

export function createLightSpecialPrimaryHook(input: {
  sourceTurnId: string;
  injectOutput?: LightSpecialModelInject;
  outputPatch?: Record<string, unknown>;
  now?: string;
  deliveryReadiness?: boolean;
  volunteeredHolder?: { items: LightInterviewVolunteeredEvidenceItem[] };
  correctionHolder?: D1ParsedCorrectionHolder;
  capture?: {
    request: LightSpecialInterviewRequest | null;
    binding: LightSpecialBindingSnapshot | null;
    flow: string | null;
    instructions: string;
    light_output: unknown;
    adapted: unknown;
    call_count: number;
    build_error: string | null;
  };
}): PrimaryQaTestHook {
  return async (hookInput) => {
    if (input.capture) input.capture.call_count += 1;
    const built = buildLightSpecialInterviewRequest({
      session: hookInput.session,
      understanding: hookInput.understanding,
      locale: hookInput.locale,
      init_only: hookInput.init_only,
      current_message: {
        id: input.sourceTurnId,
        text: hookInput.user_statement,
      },
      d1_volunteered_correction: input.deliveryReadiness === true,
    });
    if (built.ok && input.deliveryReadiness) {
      built.request.inquiry.catalog = built.request.inquiry.catalog.map((row) => ({
        ...row,
        fact_role_refs: compactLightInterviewCatalogRoleMapping(row.need_id),
      }));
    }
    if (built.ok && input.deliveryReadiness) {
      const inspected = await inspectLightInterviewDeliveryReadiness({
        session: hookInput.session,
        now: input.now ?? DI21_SYNTH_NOW,
        persist_ok: true,
        answered_source_turn_id: hookInput.init_only ? null : input.sourceTurnId,
      });
      if (
        inspected.disposition === "continue_collecting" &&
        inspected.can_send_another_ordinary_question
      ) {
        built.request.inquiry.can_ask = true;
        built.request.inquiry.material_gaps = [...inspected.material_gap_need_ids];
        built.request.inquiry.must_ask = inspected.material_gap_need_ids.length > 0;
      } else if (
        inspected.disposition === "ready_for_review" ||
        inspected.disposition === "blocked" ||
        (inspected.disposition === "continue_collecting" &&
          !inspected.can_send_another_ordinary_question)
      ) {
        built.request.inquiry.can_ask = false;
        built.request.inquiry.must_ask = false;
        built.request.inquiry.material_gaps = [];
      }
    }
    if (!built.ok) {
      if (input.capture) {
        input.capture.build_error = `${built.status}:${built.reason}`;
      }
      throw new Error(`light_special_${built.status}:${built.reason}`);
    }
    const light_output =
      input.injectOutput === undefined
        ? {
            ...syntheticLightSpecialOutput({
              request: built.request,
              statement: hookInput.user_statement,
              locale: hookInput.locale,
              flow: built.flow,
            }),
            ...(input.outputPatch ?? {}),
          }
        : typeof input.injectOutput === "function"
          ? (input.injectOutput as LightSpecialModelInjectFn)({
              request: built.request,
              statement: hookInput.user_statement,
              locale: hookInput.locale,
              flow: built.flow,
            })
          : input.injectOutput;
    const parsed = parseLightSpecialInterviewOutput(
      light_output,
      built.request,
      hookInput.session,
      built.binding,
      hookInput.understanding,
      input.deliveryReadiness === true,
    );
    if (!parsed.ok) {
      if (input.capture) {
        input.capture.build_error = `${parsed.status}:${parsed.reason}`;
        input.capture.request = built.request;
        input.capture.binding = built.binding;
        input.capture.flow = built.flow;
        input.capture.instructions = built.instructions;
        input.capture.light_output = light_output;
      }
      throw new Error(`light_special_${parsed.status}:${parsed.reason}`);
    }
    if (input.volunteeredHolder) {
      input.volunteeredHolder.items = [...(parsed.output.volunteered_evidence ?? [])];
    }
    if (input.correctionHolder) {
      input.correctionHolder.target_fact_id = parsed.output.correction?.target_fact_id ?? null;
      input.correctionHolder.role_code = parsed.output.correction?.role_code ?? null;
    }
    const adapted = adaptLightSpecialInterviewOutput({
      parsed: parsed.output,
      request: built.request,
      session: hookInput.session,
      understanding: hookInput.understanding,
      binding: built.binding,
      d1VolunteeredCorrection: input.deliveryReadiness === true,
    });
    if (!adapted.ok) {
      throw new Error(`light_special_${adapted.status}:${adapted.reason}`);
    }
    if (input.capture) {
      input.capture.request = built.request;
      input.capture.binding = built.binding;
      input.capture.flow = built.flow;
      input.capture.instructions = built.instructions;
      input.capture.light_output = light_output;
      input.capture.adapted = adapted.primary;
      input.capture.build_error = null;
    }
    return adapted.primary;
  };
}

export async function attachLightSpecialAuthorizedSend(input: {
  round: {
    session: POJUSessionState | null;
    plan: CapturedPrimaryRound["plan"];
    authorized_question: string | null;
    response_text?: string | null;
    suggested_replies?: unknown;
  };
  turnId: string;
  assistantTurnId: string;
  locale: string;
  now?: string;
}): Promise<{
  session: POJUSessionState;
  attached: true;
  asked_count_before: number;
  asked_count_after: number;
}> {
  const session = input.round.session;
  const plan = input.round.plan;
  const authorizedQuestion = input.round.authorized_question;
  if (!session || !plan || !authorizedQuestion) {
    throw new Error("attach_missing_round_session_plan_or_authorized_question");
  }
  if (authorizedQuestion !== plan.question_text) {
    throw new Error("attach_authorized_question_mismatch_plan");
  }
  const askedBefore =
    session.decision_understanding?.budget.session_asked_count ?? 0;
  const assistantBefore = (session.messages ?? []).filter(
    (row) => row.role === "assistant",
  ).length;
  const attached = await attachAuthorizedOrdinarySend({
    session,
    plan,
    turnId: input.turnId,
    assistantTurnId: input.assistantTurnId,
    locale: input.locale,
    model_response_text: input.round.response_text,
    suggested_replies: input.round.suggested_replies,
    now: input.now,
  });
  if (!attached.attached) {
    throw new Error(`attach_guard_rejected:${attached.block_reason ?? "unknown"}`);
  }
  const lastSent = attached.session.decision_understanding?.last_sent_question;
  if (!lastSent) {
    throw new Error("attach_missing_last_sent_question");
  }
  if (lastSent.plan_id !== plan.plan_id) {
    throw new Error("attach_last_sent_plan_id_mismatch");
  }
  if (JSON.stringify(lastSent.need_ids ?? []) !== JSON.stringify(plan.need_ids ?? [])) {
    throw new Error("attach_last_sent_need_ids_mismatch_plan");
  }
  if (JSON.stringify(lastSent.dir_ids) !== JSON.stringify(plan.dir_ids)) {
    throw new Error("attach_last_sent_dir_ids_mismatch_plan");
  }
  if (JSON.stringify(lastSent.ddr_ids) !== JSON.stringify(plan.ddr_ids)) {
    throw new Error("attach_last_sent_ddr_ids_mismatch_plan");
  }
  if (
    JSON.stringify(lastSent.fact_role_codes ?? []) !==
    JSON.stringify(plan.fact_role_codes ?? [])
  ) {
    throw new Error("attach_last_sent_role_codes_mismatch_plan");
  }
  const assistantAfter = (attached.session.messages ?? []).filter(
    (row) => row.role === "assistant" && row.client_id === input.assistantTurnId,
  );
  if (assistantAfter.length !== 1) {
    throw new Error("attach_assistant_message_missing");
  }
  if (
    (attached.session.messages ?? []).filter((row) => row.role === "assistant")
      .length !==
    assistantBefore + 1
  ) {
    throw new Error("attach_assistant_message_count_mismatch");
  }
  if (attached.asked_count_before !== askedBefore) {
    throw new Error("attach_budget_before_mismatch");
  }
  if (attached.asked_count_after < attached.asked_count_before) {
    throw new Error("attach_budget_regressed");
  }
  return {
    session: attached.session,
    attached: true,
    asked_count_before: attached.asked_count_before,
    asked_count_after: attached.asked_count_after,
  };
}

export async function captureLightSpecialOrdinary(input: {
  label: string;
  session: POJUSessionState;
  statement: string;
  sourceTurnId: string;
  locale: string;
  injectOutput?: LightSpecialModelInject;
  outputPatch?: Record<string, unknown>;
  appendMessage?: boolean;
  now?: string;
  persist?: (
    previous: POJUSessionState,
    next: POJUSessionState,
    idempotency_key: string,
  ) => Promise<{ session: POJUSessionState; committed: boolean; error?: string }>;
  deliveryReadiness?: boolean;
}): Promise<LightSpecialCapturedRound> {
  const { runAdaptiveQuestionTurn } = await import(
    "../../lib/poju/decision-intake/adaptive-turn"
  );
  const capture = {
    request: null as LightSpecialInterviewRequest | null,
    binding: null as LightSpecialBindingSnapshot | null,
    flow: null as string | null,
    instructions: "",
    light_output: null as unknown,
    adapted: null as unknown,
    call_count: 0,
    build_error: null as string | null,
  };
  const volunteeredHolder = { items: [] as LightInterviewVolunteeredEvidenceItem[] };
  const correctionHolder: D1ParsedCorrectionHolder = {
    target_fact_id: null,
    role_code: null,
  };
  let constructorError: string | null = null;
  let session: POJUSessionState | null = null;
  let plan: CapturedPrimaryRound["plan"] = null;
  let authorization: string | null = null;
  let turnResult: string | null = null;
  let persistError: string | null = null;
  let answerEvent: unknown = null;
  let authorizedQuestion: string | null = null;
  let answerSource: CapturedPrimaryRound["answer_source"] = null;
  let responseText: string | null = null;
  let suggestedReplies: unknown = null;
  let askError: string | null = null;
  let formalAskAudit: LightCapturedRound["formal_ask_audit"] = null;
  const persist = input.persist ?? memoryDcPersist;
  try {
    const inbound =
      input.appendMessage === false
        ? input.session
        : appendUserAuthoredMessage(input.session, {
            statement: input.statement,
            sourceTurnId: input.sourceTurnId,
            timestamp: input.now ?? DI21_SYNTH_NOW,
          });
    const turn = await runAdaptiveQuestionTurn({
      session: inbound,
      statement: input.statement,
      source_turn_id: input.sourceTurnId,
      now: input.now ?? DI21_SYNTH_NOW,
      locale: input.locale,
      test_hooks: {
        dcCollectPersist: persist,
        pendingBindPersist: persist,
        intakeControlPersist: persist,
        conflictClarifyPersist: persist,
        primaryQaModel: createLightSpecialPrimaryHook({
          sourceTurnId: input.sourceTurnId,
          injectOutput: input.injectOutput,
          outputPatch: input.outputPatch,
          now: input.now ?? DI21_SYNTH_NOW,
          deliveryReadiness: input.deliveryReadiness === true,
          volunteeredHolder,
          correctionHolder,
          capture,
        }),
        ...(input.deliveryReadiness === true
          ? {
              lightInterviewDeliveryPolicy: createLightInterviewDeliveryPolicyHook(),
              lightInterviewVolunteeredEvidence: () => volunteeredHolder.items,
              lightInterviewD1Candidate: createLightInterviewD1CandidateHook(correctionHolder),
            }
          : {}),
      },
    });
    session = turn.session;
    plan = turn.plan ?? null;
    answerSource = answerSourceForTurn(turn.session, input.sourceTurnId);
    turnResult = turn.outcome;
    persistError = turn.persist_error ?? null;
    answerEvent = turn.answer_event ?? null;
    authorizedQuestion = turn.authorized_question;
    responseText = turn.model_response_text ?? null;
    suggestedReplies = turn.suggested_replies ?? null;
    askError = turn.ask_error ?? null;
    formalAskAudit = turn.formal_ask_audit
      ? {
          stage: turn.formal_ask_audit.stage ?? null,
          reason: turn.formal_ask_audit.reason ?? null,
          status: turn.formal_ask_audit.status ?? null,
          selected_need_id: turn.formal_ask_audit.selected_need_id ?? null,
        }
      : null;
    authorization = turn.authorized_question
      ? "authorized"
      : turn.outcome === "ask_authorization_rejected"
        ? `rejected:${turn.ask_error ?? "unknown"}`
        : turn.outcome === "ready_no_question"
          ? "legal_no_ask"
          : turn.ask_error ?? turn.outcome;
    if (!capture.request && !capture.build_error) {
      constructorError = turn.persist_error ?? "missing_light_special_request";
    }
    if (capture.build_error) constructorError = capture.build_error;
  } catch (err) {
    constructorError = err instanceof Error ? err.message : "light_special_ordinary_threw";
  }

  return {
    label: input.label,
    chain: "light",
    init_only: false,
    locale: input.locale,
    statement: input.statement,
    instructions: capture.instructions,
    user: (capture.request ?? {}) as unknown as Record<string, unknown>,
    request: capture.request,
    special_request: capture.request,
    binding: capture.binding,
    flow: capture.flow,
    opening_decision: null,
    persist_keys: [],
    opening_stash: null,
    light_output: capture.light_output,
    adapted: capture.adapted,
    messages: capture.request
      ? [
          { role: "system", content: capture.instructions },
          { role: "user", content: JSON.stringify(capture.request) },
        ]
      : [],
    synthetic_content: capture.light_output ? JSON.stringify(capture.light_output) : "",
    request_body: null,
    call_count: capture.call_count,
    parse_ok: Boolean(capture.adapted) && !constructorError,
    authorization_result: authorization,
    turn_result: turnResult,
    persist_error: persistError,
    answer_event: answerEvent,
    constructor_error: constructorError,
    session,
    plan,
    answer_source: answerSource,
    authorized_question: authorizedQuestion,
    selected_need_id: plan?.need_ids?.[0] ?? formalAskAudit?.selected_need_id ?? null,
    eligible_need_count:
      capture.request?.inquiry.catalog.filter((row) => row.formal_selection_eligible).length ?? 0,
    response_text: responseText,
    suggested_replies: suggestedReplies,
    business: businessFromSession(session, plan),
    ask_error: askError,
    formal_ask_audit: formalAskAudit,
  };
}

export async function captureLightSpecialOpening(input: {
  label: string;
  statement: string;
  locale: string;
  sessionId: string;
  sourceTurnId: string;
  now?: string;
  session?: POJUSessionState;
  injectOutput?: LightSpecialModelInject;
  outputPatch?: Record<string, unknown>;
  openingStash?: unknown;
  seedPersistFail?: boolean;
  volunteeredPersistFail?: boolean;
  deliveryReadiness?: boolean;
}): Promise<LightSpecialCapturedRound> {
  const { bootstrapFreshSessionMainLoop, __setM1rPersistForTests } = await import(
    "../../lib/poju/decision-intake/fresh-session-bootstrap"
  );
  const { parsePrimaryQaModelOutput } = await import(
    "../../lib/poju/decision-intake/primary-qa-model"
  );
  const { REPORT_INFORMATION_NEEDS } = await import(
    "../../lib/poju/decision-intake/report-information-needs.v1"
  );
  const start =
    input.session ??
    firstTurnSession({
      sessionId: input.sessionId,
      statement: input.statement,
      sourceTurnId: input.sourceTurnId,
      locale: input.locale,
    });
  const inbound = cloneJson(start);
  const now = input.now ?? DI21_SYNTH_NOW;
  const stashProvided = Object.prototype.hasOwnProperty.call(input, "openingStash");
  const resume = inspectLightSpecialOpeningResumeRecord({
    session: inbound,
    stash: input.openingStash,
    stash_provided: stashProvided,
  });
  const preblock = inspectLightSpecialOpeningEligibility({
    session: inbound,
    source_turn_id: input.sourceTurnId,
    now,
  });
  const isolated = createIsolatedMemoryPersist();
  if (input.seedPersistFail) isolated.failNext = true;
  const capture = {
    request: null as LightSpecialInterviewRequest | null,
    binding: null as LightSpecialBindingSnapshot | null,
    flow: null as string | null,
    instructions: "",
    light_output: null as unknown,
    adapted: null as unknown,
    call_count: 0,
    build_error: null as string | null,
  };
  const emptyStash = emptyLightSpecialOpeningStash(inbound.session_id);
  if (preblock) {
    return {
      label: input.label,
      chain: "light",
      init_only: true,
      locale: input.locale,
      statement: input.statement,
      instructions: "",
      user: {},
      request: null,
      special_request: null,
      binding: null,
      flow: "opening",
      opening_decision: `${preblock.action}:${preblock.reason}`,
      persist_keys: [],
      opening_stash: resume.ok ? resume.stash : emptyStash,
      light_output: null,
      adapted: null,
      messages: [],
      synthetic_content: "",
      request_body: null,
      call_count: 0,
      parse_ok: false,
      authorization_result: null,
      turn_result: preblock.reason,
      persist_error: preblock.reason,
      answer_event: null,
      constructor_error: null,
      session: inbound,
      plan: null,
      answer_source: null,
      authorized_question: null,
      selected_need_id: null,
      eligible_need_count: 0,
      response_text: null,
      suggested_replies: null,
      business: businessFromSession(inbound, null),
    };
  }

  if (!resume.ok) {
    return {
      label: input.label,
      chain: "light",
      init_only: true,
      locale: input.locale,
      statement: input.statement,
      instructions: "",
      user: {},
      request: null,
      special_request: null,
      binding: null,
      flow: "opening",
      opening_decision: `reject:${resume.reason}`,
      persist_keys: [],
      opening_stash: emptyStash,
      light_output: null,
      adapted: null,
      messages: [],
      synthetic_content: "",
      request_body: null,
      call_count: 0,
      parse_ok: false,
      authorization_result: null,
      turn_result: resume.reason,
      persist_error: resume.reason,
      answer_event: null,
      constructor_error: resume.reason,
      session: inbound,
      plan: null,
      answer_source: null,
      authorized_question: null,
      selected_need_id: null,
      eligible_need_count: 0,
      response_text: null,
      suggested_replies: null,
      business: businessFromSession(inbound, null),
    };
  }

  const stash = resume.stash;
  const reconstructed = reconstructConsecutiveRejectedOpeningTurnIds(inbound);
  if (!reconstructed.ok) {
    return {
      label: input.label,
      chain: "light",
      init_only: true,
      locale: input.locale,
      statement: input.statement,
      instructions: "",
      user: {},
      request: null,
      special_request: null,
      binding: null,
      flow: "opening",
      opening_decision: "reject:opening_rejected_record_unproven",
      persist_keys: [],
      opening_stash: emptyStash,
      light_output: null,
      adapted: null,
      messages: [],
      synthetic_content: "",
      request_body: null,
      call_count: 0,
      parse_ok: false,
      authorization_result: null,
      turn_result: "opening_rejected_record_unproven",
      persist_error: "opening_rejected_record_unproven",
      answer_event: null,
      constructor_error: "opening_rejected_record_unproven",
      session: inbound,
      plan: null,
      answer_source: null,
      authorized_question: null,
      selected_need_id: null,
      eligible_need_count: 0,
      response_text: null,
      suggested_replies: null,
      business: businessFromSession(inbound, null),
    };
  }
  const rejectedTurnIds = reconstructed.ids;
  if (
    lightSpecialOpeningRejectedTurnCannotSeed({
      source_turn_id: input.sourceTurnId,
      rejected_turn_ids: rejectedTurnIds,
    })
  ) {
    return {
      label: input.label,
      chain: "light",
      init_only: true,
      locale: input.locale,
      statement: input.statement,
      instructions: "",
      user: {},
      request: null,
      special_request: null,
      binding: null,
      flow: "opening",
      opening_decision: "reject:opening_rejected_turn_cannot_seed",
      persist_keys: [],
      opening_stash: stash,
      light_output: null,
      adapted: null,
      messages: [],
      synthetic_content: "",
      request_body: null,
      call_count: 0,
      parse_ok: false,
      authorization_result: null,
      turn_result: "opening_rejected_turn_cannot_seed",
      persist_error: "opening_rejected_turn_cannot_seed",
      answer_event: null,
      constructor_error: "opening_rejected_turn_cannot_seed",
      session: inbound,
      plan: null,
      answer_source: null,
      authorized_question: null,
      selected_need_id: null,
      eligible_need_count: 0,
      response_text: null,
      suggested_replies: null,
      business: businessFromSession(inbound, null),
    };
  }

  let constructorError: string | null = null;
  let candidate: POJUSessionState | null = null;
  let plan: CapturedPrimaryRound["plan"] = null;
  let turnResult: string | null = null;
  let persistError: string | null = null;
  let authorizedQuestion: string | null = null;
  let responseText: string | null = null;
  let suggestedReplies: unknown = null;
  let bootstrapped = false;
  __setM1rPersistForTests(isolated.persist);
  try {
    const seed = buildLightSpecialOpeningSeedCopy({
      inbound,
      statement: input.statement,
      source_turn_id: input.sourceTurnId,
      rejected_turn_ids: rejectedTurnIds,
    });
    const turn = await bootstrapFreshSessionMainLoop({
      session: cloneJson(seed),
      statement: input.statement,
      source_turn_id: input.sourceTurnId,
      now,
      locale: input.locale,
      test_hooks: {
        dcCollectPersist: isolated.persist,
        primaryQaModel: createLightSpecialPrimaryHook({
          sourceTurnId: input.sourceTurnId,
          injectOutput: input.injectOutput,
          outputPatch: input.outputPatch,
          now,
          deliveryReadiness: input.deliveryReadiness === true,
          volunteeredHolder: { items: [] },
          capture,
        }),
        ...(input.deliveryReadiness === true
          ? {
              lightInterviewDeliveryPolicy: createLightInterviewDeliveryPolicyHook(),
              lightInterviewD1Candidate: createLightInterviewD1CandidateHook(),
            }
          : {}),
      },
    });
    candidate = turn.session;
    plan = turn.plan ?? null;
    turnResult = turn.outcome;
    persistError = turn.persist_error ?? turn.bootstrap_error ?? null;
    authorizedQuestion = turn.authorized_question;
    responseText = turn.model_response_text ?? null;
    suggestedReplies = turn.suggested_replies ?? null;
    bootstrapped = turn.bootstrapped === true;
    if (capture.build_error) constructorError = capture.build_error;
    if (turn.bootstrap_error) constructorError = constructorError ?? turn.bootstrap_error;
  } catch (err) {
    constructorError = err instanceof Error ? err.message : "light_special_opening_threw";
  } finally {
    __setM1rPersistForTests(null);
  }

  let primaryParseOk = false;
  if (capture.adapted && candidate) {
    const parsedPrimary = parsePrimaryQaModelOutput(capture.adapted, {
      session: candidate,
      legalCandidateIds: new Set<string>(),
      readinessCanAsk: true,
      mustAsk: capture.request?.inquiry.must_ask === true,
      ssotNeedIds: new Set(REPORT_INFORMATION_NEEDS.map((row) => row.need_id)),
      candidateNeedIds: new Map(),
      codeLayer: null,
      init_only: true,
    });
    primaryParseOk = parsedPrimary.ok === true;
  }
  const persistOk =
    constructorError == null &&
    persistError == null &&
    bootstrapped === true &&
    isolated.keys.length > 0;
  const businessOk =
    Boolean(candidate?.decision_context) &&
    Boolean(candidate?.decision_blueprint) &&
    Boolean(candidate?.decision_understanding) &&
    (turnResult === "planned" || turnResult === "ready_no_question");
  const formalRequired = capture.request?.inquiry.must_ask === true;
  const authorizedPlanOk =
    Boolean(plan) &&
    Boolean(authorizedQuestion) &&
    authorizedQuestion === plan?.question_text;
  const decision = decideLightSpecialOpeningCommit({
    session: inbound,
    source_turn_id: input.sourceTurnId,
    now,
    model_output: capture.light_output,
    bootstrap_ok: bootstrapped === true,
    primary_parse_ok: primaryParseOk === true,
    persist_ok: persistOk === true,
    business_ok: businessOk === true,
    formal_question_required: formalRequired === true,
    authorized_plan_ok: authorizedPlanOk === true,
  });

  let nextStash = stash;
  let authoritative = inbound;
  let openingVolunteeredFailed = false;
  if (decision.action === "accept" && candidate) {
    if (input.deliveryReadiness === true) {
      const light =
        capture.light_output && typeof capture.light_output === "object"
          ? (capture.light_output as { volunteered_evidence?: unknown; opening?: { disposition?: string } })
          : null;
      const openingUsable = light?.opening?.disposition === "usable" || light?.opening == null;
      if (openingUsable && light?.volunteered_evidence != null) {
        const parsedVolunteered = parseLightInterviewVolunteeredEvidence(
          light.volunteered_evidence,
          input.statement,
        );
        if (parsedVolunteered.ok && parsedVolunteered.items.length > 0) {
          const applied = applyLightInterviewOpeningVolunteeredEvidence({
            session: candidate,
            statement: input.statement,
            source_turn_id: input.sourceTurnId,
            now,
            items: parsedVolunteered.items,
          });
          if (input.volunteeredPersistFail) isolated.failNext = true;
          const persisted = await isolated.persist(
            candidate,
            applied.session,
            `opening_volunteered:${input.sourceTurnId}`,
          );
          if (!persisted.committed) {
            openingVolunteeredFailed = true;
            persistError = persistError ?? persisted.error ?? "opening_volunteered_persist_failed";
            constructorError =
              constructorError ?? "opening_volunteered_persist_failed";
            candidate = null;
            plan = null;
            authorizedQuestion = null;
          } else {
            candidate = persisted.session;
            if (plan) {
              const inspected = await inspectLightInterviewDeliveryReadiness({
                session: candidate,
                now,
                persist_ok: true,
              });
              const selected = plan.need_ids?.[0] ?? null;
              const coveredRoles = new Set(
                applied.accepted
                  .filter((row) => row.item.certainty === "explicit")
                  .map((row) => row.role_code),
              );
              const stillOpen =
                selected != null &&
                inspected.material_gap_need_ids.includes(selected) &&
                inspected.can_send_another_ordinary_question &&
                !d1NeedCoveredByRoles(selected, coveredRoles);
              const adaptedAssessment =
                capture.adapted &&
                typeof capture.adapted === "object" &&
                Array.isArray(
                  (capture.adapted as { report_need_assessment?: unknown }).report_need_assessment,
                )
                  ? ((capture.adapted as { report_need_assessment: Array<{ need_id: string; status: string }> })
                      .report_need_assessment)
                  : [];
              const assessment =
                adaptedAssessment.length > 0
                  ? adaptedAssessment
                  : (candidate.decision_understanding?.report_need_assessment?.items ?? []);
              const authorized = selected
                ? decideOrdinaryFormalAskAuthorization({
                    selected_need_id: selected,
                    formal_question: plan.question_text,
                    must_ask: inspected.material_gap_need_ids.length > 0,
                    assessment:
                      assessment as Parameters<
                        typeof decideOrdinaryFormalAskAuthorization
                      >[0]["assessment"],
                    blueprint: candidate.decision_blueprint,
                    dc: candidate.decision_context,
                  })
                : { authorize: false as const };
              if (!stillOpen || !authorized.authorize) {
                const selectedStatus =
                  selected == null
                    ? null
                    : ((assessment as Array<{ need_id?: string; status?: string }>).find(
                        (row) => row.need_id === selected,
                      )?.status ?? null);
                const userSourcePresent = (candidate.messages ?? []).some(
                  (row) =>
                    row.role === "user" &&
                    row.client_id === input.sourceTurnId &&
                    row.content.trim().length > 0,
                );
                const asrPresent = (candidate.intake_answer_sources ?? []).some(
                  (row) => row.source_turn_id === input.sourceTurnId,
                );
                const diagnostic = {
                  selected,
                  accepted_roles: [...coveredRoles],
                  material_gap_need_ids: inspected.material_gap_need_ids,
                  can_send_another_ordinary_question:
                    inspected.can_send_another_ordinary_question,
                  assessment_selected_status: selectedStatus,
                  user_source_present: userSourcePresent,
                  asr_present: asrPresent,
                  authorize: authorized.authorize,
                  authorize_reason:
                    authorized.authorize === false && "reason" in authorized
                      ? authorized.reason
                      : authorized.authorize === false
                        ? "selected_missing"
                        : null,
                  dc_version: candidate.decision_context?.version ?? null,
                  blueprint_version:
                    candidate.decision_blueprint?.blueprint_version ?? null,
                  report_information_needs_version: REPORT_INFORMATION_NEEDS_VERSION,
                  inspect_disposition: inspected.disposition,
                  inspect_blocked_reason: inspected.blocked_reason ?? null,
                  selected_in_gaps:
                    selected != null &&
                    inspected.material_gap_need_ids.includes(selected),
                  selected_covered_by_accepted_roles:
                    selected != null && d1NeedCoveredByRoles(selected, coveredRoles),
                };
                openingVolunteeredFailed = true;
                constructorError =
                  constructorError ??
                  `opening_pending_plan_revalidation_failed:${JSON.stringify(diagnostic)}`;
                persistError = persistError ?? "opening_pending_plan_revalidation_failed";
                candidate = null;
                plan = null;
                authorizedQuestion = null;
              }
            }
          }
        }
      }
    }
    if (!openingVolunteeredFailed && candidate) {
      authoritative = applyLightSpecialOpeningAcceptProtection({
        session: restoreLightSpecialOpeningAuthoritativeMessages({
          candidate,
          inbound,
        }),
        source_turn_id: input.sourceTurnId,
        now,
      });
    } else {
      nextStash = recordLightSpecialOpeningReject(
        stash,
        inbound.session_id,
        input.sourceTurnId,
      );
      authoritative = applyLightSpecialOpeningDiscard({
        inbound,
        source_turn_id: input.sourceTurnId,
        now,
        protection_kind: "invalid_unusable",
        discarded_statement: input.statement,
      });
      candidate = null;
      plan = null;
      authorizedQuestion = null;
    }
  } else if (decision.action === "discard") {
    nextStash = recordLightSpecialOpeningReject(
      stash,
      inbound.session_id,
      input.sourceTurnId,
    );
    authoritative = applyLightSpecialOpeningDiscard({
      inbound,
      source_turn_id: input.sourceTurnId,
      now,
      protection_kind: decision.protection_kind,
      discarded_statement: input.statement,
    });
    candidate = null;
    plan = null;
    authorizedQuestion = null;
  } else {
    candidate = null;
    plan = null;
    authorizedQuestion = null;
  }

  return {
    label: input.label,
    chain: "light",
    init_only: true,
    locale: input.locale,
    statement: input.statement,
    instructions: capture.instructions,
    user: (capture.request ?? {}) as unknown as Record<string, unknown>,
    request: capture.request,
    special_request: capture.request,
    binding: capture.binding,
    flow: capture.flow,
    opening_decision: openingVolunteeredFailed
      ? `reject:${constructorError ?? "opening_volunteered_failed"}`
      : `${decision.action}:${decision.reason}`,
    persist_keys: isolated.keys,
    opening_stash: nextStash,
    light_output: capture.light_output,
    adapted:
      decision.action === "accept" && !openingVolunteeredFailed ? capture.adapted : null,
    messages: capture.request
      ? [
          { role: "system", content: capture.instructions },
          { role: "user", content: JSON.stringify(capture.request) },
        ]
      : [],
    synthetic_content: capture.light_output ? JSON.stringify(capture.light_output) : "",
    request_body: null,
    call_count: capture.call_count,
    parse_ok:
      decision.action === "accept" &&
      !openingVolunteeredFailed &&
      Boolean(capture.adapted) &&
      !constructorError,
    authorization_result: authorizedQuestion ? "authorized" : turnResult,
    turn_result:
      decision.action === "accept" && !openingVolunteeredFailed
        ? turnResult
        : openingVolunteeredFailed
          ? constructorError ?? "opening_volunteered_failed"
          : decision.reason,
    persist_error: persistError,
    answer_event: null,
    constructor_error: constructorError,
    session: authoritative,
    plan,
    answer_source: null,
    authorized_question: authorizedQuestion,
    selected_need_id: plan?.need_ids?.[0] ?? null,
    eligible_need_count: capture.request?.inquiry.catalog.filter((row) => row.formal_selection_eligible).length ?? 0,
    response_text:
      decision.action === "accept" && !openingVolunteeredFailed ? responseText : null,
    suggested_replies:
      decision.action === "accept" && !openingVolunteeredFailed ? suggestedReplies : null,
    business: businessFromSession(authoritative, plan),
  };
}

export type D1SemanticAnswer = {
  statement: string;
  quote: string;
  kind: "reality_fact" | "constraint";
  certainty?: "explicit" | "estimated" | "unclear";
  classification?: string;
};

const D1_ROLE_ANSWERS: Record<string, D1SemanticAnswer> = {
  decision_question: {
    statement:
      "I need to decide whether to accept the Austin startup offer or stay at my current company.",
    quote: "accept the Austin startup offer or stay at my current company",
    kind: "reality_fact",
  },
  desired_outcome: {
    statement:
      "I want a path that supports long-term career development without taking an unnecessary risk.",
    quote: "supports long-term career development without taking an unnecessary risk",
    kind: "reality_fact",
  },
  option: {
    statement:
      "The real options are staying in my current product operations role or taking the Head of Product Operations offer in Austin.",
    quote: "staying in my current product operations role or taking the Head of Product Operations offer",
    kind: "reality_fact",
  },
  status_quo: {
    statement:
      "I currently manage product operations in Chicago at the same established software company.",
    quote: "manage product operations in Chicago",
    kind: "reality_fact",
  },
  hard_constraint: {
    statement: "I cannot accept a move that leaves my household without a workable income plan.",
    quote: "cannot accept a move that leaves my household without a workable income plan",
    kind: "constraint",
  },
  irreversibility: {
    statement:
      "Leaving my current company would give up the possible Director path in the first half of 2027.",
    quote: "give up the possible Director path in the first half of 2027",
    kind: "reality_fact",
  },
  past_attempt: {
    statement: "I have not yet tested either path with a written comparison of responsibilities.",
    quote: "not yet tested either path with a written comparison of responsibilities",
    kind: "reality_fact",
  },
  stakes: {
    statement:
      "A wrong choice could cost stable income and career development opportunities.",
    quote: "cost stable income and career development opportunities",
    kind: "reality_fact",
  },
  timing_window: {
    statement: "I already received a written decision deadline.",
    quote: "written decision deadline",
    kind: "reality_fact",
  },
  unacceptable: {
    statement: "I cannot accept relocating without real decision authority.",
    quote: "relocating without real decision authority",
    kind: "reality_fact",
  },
  risk_tolerance: {
    statement:
      "I can accept limited risk, but I cannot withstand a long interruption of income.",
    quote: "cannot withstand a long interruption of income",
    kind: "reality_fact",
  },
  goal_priority: {
    statement: "Management growth matters more than a short-term salary increase.",
    quote: "Management growth matters more than a short-term salary increase",
    kind: "reality_fact",
  },
  exit_criterion: {
    statement:
      "If I cannot obtain actual management authority within the agreed period, I will reassess this path.",
    quote: "cannot obtain actual management authority within the agreed period",
    kind: "reality_fact",
  },
  validation_capacity: {
    statement: "I can compare the written offer terms against my current role this week.",
    quote: "compare the written offer terms against my current role this week",
    kind: "reality_fact",
  },
  stakeholder: {
    statement: "My household would be directly affected by a relocation to Austin.",
    quote: "household would be directly affected by a relocation to Austin",
    kind: "reality_fact",
  },
  job_offer: {
    statement:
      "The Austin offer is Head of Product Operations with a higher salary and broader responsibilities.",
    quote: "Head of Product Operations with a higher salary and broader responsibilities",
    kind: "reality_fact",
  },
};

export function bareLightInterviewRole(roleCode: string): string {
  const match = /^v1\/dir\/[^/]+\/role\/(.+)$/.exec(roleCode);
  return match?.[1] ?? roleCode;
}

export function d1SemanticAnswerForRole(
  roleCode: string,
  override?: Partial<D1SemanticAnswer>,
): D1SemanticAnswer {
  const role = bareLightInterviewRole(roleCode);
  const base = D1_ROLE_ANSWERS[role] ?? {
    statement: `The current decision detail for ${role} is already specific to this offer choice.`,
    quote: `specific to this offer choice`,
    kind: role.includes("constraint") ? "constraint" : "reality_fact",
  };
  return { ...base, ...override };
}

export function d1PreferredNeedId(request: LightInterviewRequest): string | null {
  return d1SelectNextNeedAfterTurn({
    request,
    authorizedNeedIds: request.last_question?.need_ids ?? [],
    authorizedRoleCodes: request.last_question?.role_codes ?? [],
    classification: "clear_answer",
    changes: [],
  }).selected_need_id;
}

export function d1NeedRoleCodes(needId: string): string[] {
  const need = reportInformationNeedById(needId);
  return (need?.fact_role_refs ?? []).map((row) => row.fact_role);
}

export function d1NeedDirIds(needId: string): string[] {
  return [...(reportInformationNeedById(needId)?.dir_ids ?? [])];
}

function d1BareRoles(roleCodes: readonly string[]): string[] {
  return roleCodes.map((role) => bareLightInterviewRole(role));
}

export function d1ExplicitAuthorizedRoles(input: {
  authorizedRoleCodes: readonly string[];
  classification: string;
  changes: ReadonlyArray<Record<string, unknown>>;
}): string[] {
  if (input.classification !== "clear_answer" && input.classification !== "supplement") {
    return [];
  }
  const authorizedRoles = new Set(d1BareRoles(input.authorizedRoleCodes));
  const explicitRoles = new Set<string>();
  for (const change of input.changes) {
    const certainty = typeof change.certainty === "string" ? change.certainty : "";
    const hint = typeof change.role_code_hint === "string" ? change.role_code_hint : "";
    if (certainty !== "explicit" || !hint) continue;
    const bare = bareLightInterviewRole(hint);
    if (authorizedRoles.size > 0 && !authorizedRoles.has(bare)) continue;
    explicitRoles.add(bare);
  }
  return [...explicitRoles];
}

export function d1NeedCoveredByRoles(
  needId: string,
  roles: ReadonlySet<string> | readonly string[],
): boolean {
  const covered = Array.isArray(roles) ? new Set(roles) : roles;
  const needRoles = d1NeedRoleCodes(needId);
  return needRoles.length > 0 && needRoles.every((role) => covered.has(role));
}

export function d1ExpectedResolvedNeedIds(input: {
  authorizedNeedIds: readonly string[];
  authorizedRoleCodes: readonly string[];
  classification: string;
  changes: ReadonlyArray<Record<string, unknown>>;
}): string[] {
  const explicitRoles = new Set(d1ExplicitAuthorizedRoles(input));
  if (explicitRoles.size === 0) return [];
  const resolved: string[] = [];
  for (const needId of input.authorizedNeedIds) {
    if (d1NeedCoveredByRoles(needId, explicitRoles)) resolved.push(needId);
  }
  for (const need of REPORT_INFORMATION_NEEDS) {
    if (d1NeedCoveredByRoles(need.need_id, explicitRoles)) resolved.push(need.need_id);
  }
  return [...new Set(resolved)];
}

export function d1SelectCorrectionContinueNeed(input: {
  request: LightInterviewRequest;
  correctedRoleCode: string;
}): {
  selected_need_id: string | null;
  remaining_gap_need_ids: string[];
} {
  const eligible = new Set(
    input.request.inquiry.catalog
      .filter((row) => row.formal_selection_eligible)
      .map((row) => row.need_id),
  );
  const correctedRole = bareLightInterviewRole(input.correctedRoleCode);
  const remaining = (input.request.inquiry.material_gaps ?? []).filter((needId) => {
    if (!eligible.has(needId)) return false;
    if (!input.request.inquiry.can_ask) return false;
    return !d1NeedCoveredByRoles(needId, new Set([correctedRole]));
  });
  return {
    selected_need_id: remaining[0] ?? null,
    remaining_gap_need_ids: remaining,
  };
}

export function d1SelectNextNeedAfterTurn(input: {
  request: LightInterviewRequest;
  authorizedNeedIds: readonly string[];
  authorizedRoleCodes: readonly string[];
  classification: string;
  changes: ReadonlyArray<Record<string, unknown>>;
  volunteeredEvidence?: ReadonlyArray<Record<string, unknown>>;
  forceRepeatAnsweredNeed?: boolean;
}): {
  selected_need_id: string | null;
  resolved_need_ids: string[];
  remaining_gap_need_ids: string[];
  ask_mode: "ask" | "no_ask";
} {
  const eligible = new Set(
    input.request.inquiry.catalog
      .filter((row) => row.formal_selection_eligible)
      .map((row) => row.need_id),
  );
  const resolved = d1ExpectedResolvedNeedIds(input);
  const resolvedRoles = new Set(d1ExplicitAuthorizedRoles(input));
  for (const row of input.volunteeredEvidence ?? []) {
    if (row.certainty !== "explicit") continue;
    const role = typeof row.role_code === "string" ? bareLightInterviewRole(row.role_code) : "";
    if (role) resolvedRoles.add(role);
  }
  const remaining = input.request.inquiry.material_gaps.filter((needId) => {
    if (!eligible.has(needId)) return false;
    if (input.forceRepeatAnsweredNeed) return true;
    if (resolved.includes(needId)) return false;
    return !d1NeedCoveredByRoles(needId, resolvedRoles);
  });
  if (input.forceRepeatAnsweredNeed) {
    const repeated = input.authorizedNeedIds.find((needId) => eligible.has(needId)) ??
      input.authorizedNeedIds[0] ??
      null;
    return {
      selected_need_id: repeated,
      resolved_need_ids: resolved,
      remaining_gap_need_ids: remaining,
      ask_mode: repeated ? "ask" : "no_ask",
    };
  }
  const followUpSameNeed =
    (input.classification === "vague_answer" ||
      input.changes.some((row) => row.certainty === "estimated")) &&
    input.authorizedNeedIds.some((needId) => eligible.has(needId));
  if (followUpSameNeed) {
    const same = input.authorizedNeedIds.find((needId) => eligible.has(needId)) ?? null;
    return {
      selected_need_id: same,
      resolved_need_ids: resolved,
      remaining_gap_need_ids: remaining,
      ask_mode: same ? "ask" : "no_ask",
    };
  }
  if (!input.request.inquiry.can_ask || remaining.length === 0) {
    return {
      selected_need_id: null,
      resolved_need_ids: resolved,
      remaining_gap_need_ids: remaining,
      ask_mode: "no_ask",
    };
  }
  return {
    selected_need_id: remaining[0] ?? null,
    resolved_need_ids: resolved,
    remaining_gap_need_ids: remaining,
    ask_mode: remaining[0] ? "ask" : "no_ask",
  };
}

const D1_NEED_QUESTIONS: Record<
  string,
  { question: string; suggestions: Array<{ label: string; value: string }> }
> = {
  "need:dc:DIR-DEF-QUESTION": {
    question: "Which decision are you actually trying to make between staying and taking the Austin offer?",
    suggestions: [
      { label: "Stay or leave", value: "I need to decide whether to stay or take the Austin offer." },
      { label: "Role scope", value: "I need to decide whether the new role is worth the move." },
      { label: "Timing", value: "I need to decide before the written offer deadline." },
    ],
  },
  "need:dc:DIR-DEF-OUTCOME": {
    question: "What result do you most want this decision to produce?",
    suggestions: [
      { label: "Career growth", value: "I want long-term career development without unnecessary risk." },
      { label: "Stability", value: "I want to keep a stable path while I grow." },
      { label: "Authority", value: "I want a role with real decision authority." },
    ],
  },
  "need:dc:DIR-DEF-STAKES": {
    question: "If this choice goes badly, what would you actually lose?",
    suggestions: [
      { label: "Income", value: "A wrong choice could cost stable income and career development opportunities." },
      { label: "Stability", value: "I could lose the stable role I already have." },
      { label: "Growth", value: "I could lose the chance to grow into management." },
    ],
  },
  "need:dc:DIR-DEF-PRIORITIES": {
    question: "Which goal matters more right now: management growth or a short-term pay increase?",
    suggestions: [
      { label: "Growth first", value: "Management growth matters more than a short-term salary increase." },
      { label: "Pay first", value: "A short-term salary increase matters more right now." },
      { label: "Balance", value: "I need both growth and pay to stay acceptable." },
    ],
  },
  "need:dc:DIR-DEF-UNACCEPTABLE": {
    question: "What outcome would be unacceptable if you relocated?",
    suggestions: [
      { label: "No authority", value: "I cannot accept relocating without real decision authority." },
      { label: "Income break", value: "I cannot accept a long interruption of income." },
      { label: "No growth", value: "I cannot accept a move that blocks management growth." },
    ],
  },
  "need:dc:DIR-OPT-ON-TABLE": {
    question: "Which real options are actually on the table right now?",
    suggestions: [
      { label: "Stay", value: "One option is staying in my current product operations role." },
      { label: "Austin offer", value: "The other option is the Head of Product Operations offer in Austin." },
      { label: "Both", value: "The real options are staying or taking the Austin offer." },
    ],
  },
  "need:dc:DIR-STATUS-QUO": {
    question: "What is your current work baseline if you stay?",
    suggestions: [
      { label: "Current role", value: "I currently manage product operations in Chicago." },
      { label: "Tenure", value: "I have been at the same company for about six years." },
      { label: "Possible promotion", value: "A Director path may appear in the first half of 2027." },
    ],
  },
  "need:dc:DIR-OPT-CONSTRAINTS": {
    question: "Which hard constraint cannot move for this choice?",
    suggestions: [
      { label: "Household income", value: "I cannot accept a move that leaves my household without a workable income plan." },
      { label: "Relocation", value: "Relocation itself is a hard constraint for my household." },
      { label: "Notice", value: "I cannot leave before the current review window ends." },
    ],
  },
  "need:dc:DIR-OPT-IRREV": {
    question: "What would become hard to reverse if you left the current company?",
    suggestions: [
      { label: "Director path", value: "Leaving would give up the possible Director path in the first half of 2027." },
      { label: "Tenure", value: "Leaving would give up six years of internal standing." },
      { label: "Return cost", value: "Returning later would be costly if the startup role fails." },
    ],
  },
  "need:dc:DIR-PAST-ATTEMPTS": {
    question: "What have you already tried in order to compare these two paths?",
    suggestions: [
      { label: "No comparison yet", value: "I have not yet tested either path with a written comparison of responsibilities." },
      { label: "Talked internally", value: "I have only discussed the possible Director path informally." },
      { label: "Read the offer", value: "I have read the written offer but not tested the new role." },
    ],
  },
  "need:dc:DIR-TIMING-WINDOW": {
    question: "What written deadline or timing window governs this decision?",
    suggestions: [
      { label: "Written deadline", value: "I already received a written decision deadline." },
      { label: "Offer expiry", value: "The written offer expires on a stated date." },
      { label: "No date yet", value: "I do not yet have a written deadline." },
    ],
  },
  "need:dc:DIR-RISK-TOLERANCE": {
    question: "How much downside can you actually tolerate if the new path fails?",
    suggestions: [
      { label: "Limited risk", value: "I can accept limited risk, but I cannot withstand a long interruption of income." },
      { label: "Low tolerance", value: "I cannot tolerate a long income interruption." },
      { label: "Some runway", value: "I can tolerate a short disruption if income recovers." },
    ],
  },
  "need:dc:DIR-EXIT-CRITERIA": {
    question: "What condition would make you reassess or leave this path?",
    suggestions: [
      { label: "No authority", value: "If I cannot obtain actual management authority within the agreed period, I will reassess this path." },
      { label: "Income break", value: "If income is interrupted longer than agreed, I will reassess." },
      { label: "Role shrinks", value: "If the role loses real decision authority, I will reassess." },
    ],
  },
  "need:dc:DIR-VALIDATION-CAPACITY": {
    question: "What can you check at low cost before locking this choice?",
    suggestions: [
      { label: "Compare terms", value: "I can compare the written offer terms against my current role this week." },
      { label: "Ask scope", value: "I can ask for the written decision scope of the new role." },
      { label: "Talk to household", value: "I can confirm the household income constraint this week." },
    ],
  },
  "need:dc:DIR-STAKEHOLDERS": {
    question: "Who would be directly affected by this choice?",
    suggestions: [
      { label: "Household", value: "My household would be directly affected by a relocation to Austin." },
      { label: "Current team", value: "My current team would be affected if I leave." },
      { label: "Both", value: "Both my household and current team would be affected." },
    ],
  },
  "need:dc:DIR-JOB-OFFER": {
    question: "What are the actual conditions of the Austin offer?",
    suggestions: [
      { label: "Role", value: "The Austin offer is Head of Product Operations with a higher salary and broader responsibilities." },
      { label: "Relocation", value: "Accepting the offer would mean relocating to Austin." },
      { label: "Scope", value: "The offer mentions broader responsibilities but not yet written authority." },
    ],
  },
  "need:dc:05c-option-conflict": {
    question: DI21_NEED_AUTH_CONFLICT_QUESTION,
    suggestions: [
      { label: "Location conflict", value: "Staying in Chicago conflicts with relocating for the Austin offer." },
      { label: "Timing conflict", value: "The offer timing conflicts with the possible Director path next year." },
      { label: "No conflict", value: "The two options do not currently conflict with each other." },
    ],
  },
  "need:dc:04b-user-experience": {
    question: "What have you already experienced while weighing these two paths?",
    suggestions: [
      { label: "No trial yet", value: "I have not yet tested either path in practice." },
      { label: "Offer review", value: "I have only reviewed the written Austin offer so far." },
      { label: "Internal talk", value: "I have only discussed the possible Director path informally." },
    ],
  },
  "need:dc:06c-execution-experience": {
    question: "What execution difficulty have you already run into on this decision?",
    suggestions: [
      { label: "No comparison", value: "I have not yet compared the written responsibilities of the two paths." },
      { label: "Unclear scope", value: "I still do not have a written decision scope for the new role." },
      { label: "Household open", value: "I have not yet confirmed the household income constraint." },
    ],
  },
  "need:dc:DIR-REL-DYNAMICS": {
    question: "What working relationship detail would change this stay-or-leave choice?",
    suggestions: [
      { label: "Manager path", value: "My current manager mentioned a possible Director path that is not confirmed." },
      { label: "Team impact", value: "Leaving would change my current team's operating coverage." },
      { label: "No extra detail", value: "I do not have another relationship constraint beyond the job choice itself." },
    ],
  },
  "need:dc:07b-observed-interaction": {
    question: "What interaction have you actually observed that affects this choice?",
    suggestions: [
      { label: "Manager mention", value: "My manager mentioned a possible Director opportunity without a formal confirmation." },
      { label: "Offer process", value: "The Austin startup has already sent a written offer process." },
      { label: "No other signal", value: "I have not observed another interaction that changes the choice." },
    ],
  },
  "need:dc:DIR-BIZ-MODEL": {
    question: "What business-model condition of the Austin startup would change this choice?",
    suggestions: [
      { label: "Startup risk", value: "The Austin role is at a technology startup rather than my current established company." },
      { label: "Unknown model", value: "I do not yet know the startup's business-model durability." },
      { label: "Salary tradeoff", value: "The higher salary is the main business-side difference I currently know." },
    ],
  },
  "need:dc:DIR-LOCALE-MOVE": {
    question: "What relocation condition would change whether you can take the Austin role?",
    suggestions: [
      { label: "Must relocate", value: "Accepting the offer would mean relocating from Chicago to Austin." },
      { label: "Household move", value: "A move would affect my household as well as my current job." },
      { label: "Stay local", value: "Staying would keep me in my current Chicago role." },
    ],
  },
  "need:dc:DIR-EDU-PATH": {
    question: "What learning or credential condition would change this choice?",
    suggestions: [
      { label: "No new credential", value: "Neither path currently requires a new credential from me." },
      { label: "Role scope", value: "The new role mentions broader responsibilities without a stated credential requirement." },
      { label: "Unknown", value: "I do not yet know whether either path requires additional training." },
    ],
  },
};

export function d1QuestionCopyForNeed(needId: string): {
  question: string;
  suggestions: Array<{ label: string; value: string }>;
} {
  return (
    D1_NEED_QUESTIONS[needId] ?? {
      question: "What still-missing detail would change this decision?",
      suggestions: [
        { label: "Known", value: "I can state that missing detail now." },
        { label: "Partial", value: "I only know part of that detail." },
        { label: "Unknown", value: "I do not know that detail yet." },
      ],
    }
  );
}

export const D1_OPENING_VOLUNTEERED_CLAIMS: Array<{
  role: string;
  quote: string;
}> = [
  { role: "desired_outcome", quote: "supports my long-term career development" },
  { role: "option", quote: "torn between staying where I am and taking the new opportunity" },
  { role: "status_quo", quote: "currently manage product operations" },
  {
    role: "job_offer",
    quote: "Head of Product Operations, with a higher salary and broader responsibilities",
  },
  { role: "irreversibility", quote: "leaving a relatively stable job" },
];

export const D1_RICH_OPENING_VOLUNTEERED_CLAIMS: Array<{
  role: string;
  quote: string;
  kind?: "reality_fact" | "constraint";
}> = [
  ...D1_OPENING_VOLUNTEERED_CLAIMS,
  {
    role: "hard_constraint",
    quote: "cannot accept a move that leaves my household without a workable income plan",
    kind: "constraint",
  },
  {
    role: "stakes",
    quote: "lose stable income and the possible Director path",
  },
  { role: "timing_window", quote: "written offer expires in three weeks" },
  {
    role: "goal_priority",
    quote: "Management growth matters more than a short-term salary increase",
  },
  {
    role: "validation_capacity",
    quote: "compare the written offer terms against my current role this week",
  },
  {
    role: "stakeholder",
    quote: "household would be directly affected by a relocation to Austin",
  },
];

export const D1_RICH_LAST_GAP_CLAIMS = D1_RICH_OPENING_VOLUNTEERED_CLAIMS.filter(
  (row) => row.role !== "validation_capacity",
);

export const D1_COMPLEX_OPENING_VOLUNTEERED_CLAIMS: Array<{
  role: string;
  quote: string;
  kind?: "reality_fact" | "constraint";
}> = [
  {
    role: "option",
    quote: "staying, taking the clinic partnership, or relocating",
  },
  {
    role: "stakes",
    quote: "lose my savings",
  },
  {
    role: "irreversibility",
    quote: "cannot reverse the clinic contract",
  },
  {
    role: "hard_constraint",
    quote: "cannot absorb a move that leaves us without a workable income plan",
    kind: "constraint",
  },
];

export function d1OpeningVolunteeredEvidence(input: {
  request: LightInterviewRequest;
  statement: string;
  claims?: ReadonlyArray<{
    role: string;
    quote: string;
    kind?: "reality_fact" | "constraint";
  }>;
}): LightInterviewVolunteeredEvidenceItem[] {
  const items: LightInterviewVolunteeredEvidenceItem[] = [];
  const claimedQuotes = new Set<string>();
  for (const claim of input.claims ?? D1_OPENING_VOLUNTEERED_CLAIMS) {
    if (!input.statement.includes(claim.quote) || claimedQuotes.has(claim.quote)) continue;
    const catalog = input.request.inquiry.catalog.find((row) => {
      if (!row.formal_selection_eligible) return false;
      const refs = row.fact_role_refs ?? compactLightInterviewCatalogRoleMapping(row.need_id);
      return refs.some((ref) => ref.fact_role === claim.role);
    });
    if (!catalog) continue;
    const offsets = quoteOffsetsAgainstTrimmed(input.statement, claim.quote);
    items.push({
      need_id: catalog.need_id,
      role_code: claim.role,
      kind: claim.kind ?? (claim.role.includes("constraint") ? "constraint" : "reality_fact"),
      source_quote: claim.quote,
      source_start: offsets.source_start,
      source_end: offsets.source_end,
      certainty: "explicit",
      ...(claim.kind === "constraint" || claim.role.includes("constraint")
        ? { constraint_category: "responsibility", rigidity: "hard" as const }
        : {}),
    });
    claimedQuotes.add(claim.quote);
  }
  return items;
}

export function d1PickOpeningNeedId(
  request: LightInterviewRequest,
  coveredRoles: ReadonlySet<string> = new Set(),
): string | null {
  const eligible = new Set(
    request.inquiry.catalog
      .filter((row) => row.formal_selection_eligible)
      .map((row) => row.need_id),
  );
  const remaining = request.inquiry.material_gaps.filter((needId) => {
    if (!eligible.has(needId)) return false;
    return !d1NeedCoveredByRoles(needId, coveredRoles);
  });
  return (
    remaining[0] ??
    request.inquiry.catalog.find((row) => row.formal_selection_eligible)?.need_id ??
    null
  );
}

export function d1LocatedChangesForRole(input: {
  statement: string;
  roleCode: string;
  answer: D1SemanticAnswer;
}): Array<Record<string, unknown>> {
  const offsets = quoteOffsetsAgainstTrimmed(input.statement, input.answer.quote);
  const role = input.roleCode;
  if (input.answer.kind === "constraint" || bareLightInterviewRole(role).includes("constraint")) {
    return [
      {
        kind: "constraint",
        source_quote: input.answer.quote,
        source_start: offsets.source_start,
        source_end: offsets.source_end,
        role_code_hint: role,
        certainty: input.answer.certainty ?? "explicit",
        text: input.answer.quote,
        constraint_category: "responsibility",
        rigidity: "hard",
      },
    ];
  }
  return [
    {
      kind: "reality_fact",
      source_quote: input.answer.quote,
      source_start: offsets.source_start,
      source_end: offsets.source_end,
      role_code_hint: role,
      certainty: input.answer.certainty ?? "explicit",
      text: input.answer.quote,
    },
  ];
}

export function d1BuildOpeningSyntheticTurn(input: {
  request: LightInterviewRequest;
  statement: string;
  locale: string;
  volunteeredOpening?: boolean;
  claims?: ReadonlyArray<{
    role: string;
    quote: string;
    kind?: "reality_fact" | "constraint";
  }>;
  questionOverride?: string | null;
}): Record<string, unknown> {
  const volunteered = input.volunteeredOpening
    ? d1OpeningVolunteeredEvidence({
        request: input.request,
        statement: input.statement,
        claims: input.claims,
      })
    : [];
  const coveredRoles = new Set(
    volunteered
      .filter((row) => row.certainty === "explicit")
      .map((row) => bareLightInterviewRole(row.role_code)),
  );
  const selectedNeedId = input.request.inquiry.can_ask
    ? d1PickOpeningNeedId(input.request, coveredRoles)
    : null;
  const copy = selectedNeedId ? d1QuestionCopyForNeed(selectedNeedId) : null;
  const output = syntheticLightSpecialOutput({
    request: input.request,
    statement: input.statement,
    locale: input.locale,
    askMode: selectedNeedId ? "ask" : "no_ask",
    preferredNeedId: selectedNeedId,
    selectedNeedId,
    formalQuestion: input.questionOverride?.trim() || copy?.question || null,
    changes: [],
  });
  if (volunteered.length > 0) output.volunteered_evidence = volunteered;
  if (copy) {
    output.suggestions = copy.suggestions;
    if (output.next && typeof output.next === "object") {
      (output.next as { question?: string }).question =
        input.questionOverride?.trim() || copy.question;
    }
  }
  return output;
}

export function d1AsciiJson(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (ch) => {
    return `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`;
  });
}

export function d1BuildOrdinarySyntheticTurn(input: {
  request: LightInterviewRequest;
  statement: string;
  locale: string;
  classification: string;
  protectionKind?: string;
  changes: Array<Record<string, unknown>>;
  authorizedNeedIds: readonly string[];
  authorizedRoleCodes: readonly string[];
  forceRepeatAnsweredNeed?: boolean;
  unresolvedAspects?: string[];
  volunteeredEvidence?: Array<Record<string, unknown>>;
}): Record<string, unknown> {
  const selection = d1SelectNextNeedAfterTurn({
    request: input.request,
    authorizedNeedIds: input.authorizedNeedIds,
    authorizedRoleCodes: input.authorizedRoleCodes,
    classification: input.classification,
    changes: input.changes,
    volunteeredEvidence: input.volunteeredEvidence,
    forceRepeatAnsweredNeed: input.forceRepeatAnsweredNeed,
  });
  const copy = selection.selected_need_id
    ? d1QuestionCopyForNeed(selection.selected_need_id)
    : null;
  const output = syntheticLightSpecialOutput({
    request: input.request,
    statement: input.statement,
    locale: input.locale,
    classification: input.classification,
    protectionKind: input.protectionKind,
    askMode: selection.ask_mode,
    preferredNeedId: selection.selected_need_id,
    selectedNeedId: selection.selected_need_id,
    formalQuestion: copy?.question ?? null,
    changes: input.changes,
    unresolvedAspects: input.unresolvedAspects,
  });
  if (input.volunteeredEvidence && input.volunteeredEvidence.length > 0) {
    output.volunteered_evidence = input.volunteeredEvidence;
  }
  if (copy) {
    output.suggestions = copy.suggestions;
    if (output.next && typeof output.next === "object") {
      (output.next as { question?: string }).question = copy.question;
    }
  }
  return output;
}

export { parseCapturedUser, fakeLunaResult };
