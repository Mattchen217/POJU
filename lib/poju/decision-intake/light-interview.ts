/**
 * DI21 R3-A — lightweight Primary interview core.
 *
 * Pure functions only. Builds a compact interview request from the live
 * session / understanding, validates the compact model output, and adapts
 * that output onto the existing Primary parser contract.
 *
 * Does not call models, fetch, storage, or production routes.
 * Does not copy the legacy Primary USER / developer protocol.
 * Production barrels and routes must not import this module.
 */

import type {
  Constraint,
  DecisionContext,
  RealityFact,
} from "@/lib/poju/decision-context/types";
import type { POJUSessionState } from "@/lib/poju/types";
import {
  MODEL_ANSWER_CLASSIFICATIONS,
  MODEL_CERTAINTIES,
  MODEL_CONSTRAINT_CATEGORIES,
  MODEL_CONSTRAINT_RIGIDITIES,
  MODEL_SEMANTIC_KINDS,
  MAX_ASPECT_TEXT_LENGTH,
  MAX_SOURCE_QUOTE_LENGTH,
  MAX_UNRESOLVED_ASPECTS,
  type ModelAnswerClassification,
  type ModelCertainty,
  type ModelSemanticKind,
} from "./answer-interpretation-model";
import { locateSourceQuote } from "./answer-interpretation";
import { parseLightInterviewVolunteeredEvidence } from "./light-interview-evidence";
import { resolveAwaitingConflictClarificationTarget } from "./conflict-clarification-primary";
import {
  resolveMessageProvenance,
  shouldOmitHistoryContentForPrimary,
} from "./conversation-provenance";
import {
  INTAKE_PROTECTION_RESOLUTION_KINDS,
  parseIntakeProtectionResolution,
  sessionRequiresIntakeProtectionResolution,
  type IntakeProtectionResolutionKind,
} from "./intake-protection-primary";
import { isActivePendingAnswerResolution } from "./pending-answer-resolution";
import { isActivePendingIntakeControl } from "./pending-intake-control";
import {
  REPORT_INFORMATION_NEEDS,
  reportInformationNeedById,
} from "./report-information-needs.v1";
import {
  REPORT_NEED_ASSESSMENT_STATUSES,
  buildEvidenceAnchorContext,
  carryForwardDerivedJudgments,
  computeMustAsk,
  evaluatePrimaryNeedStructuralEligibility,
  parseStrictAlreadySufficientAnchorList,
  validateAlreadySufficientAnchors,
  type ReportNeedAssessmentItem,
  type ReportNeedAssessmentStatus,
} from "./report-need-primary-contract";
import type { UnderstandingState } from "./types";
import { projectConversationHistory } from "./understanding-user-context-projector";

export const LIGHT_INTERVIEW_CORE_VERSION = "di21_r3a_light_interview_v1" as const;

export type LightTextRef =
  | string
  | { ref: "current_message.text" }
  | { ref: `history.${number}.text` };

export type LightInterviewHistoryTurn = {
  id: string | null;
  role: "user" | "assistant";
  text: string;
  source: string;
};

export type LightInterviewEvidenceItem = {
  id: string;
  source_turn_id: string | null;
  status: string;
  roles: string[];
  text_or_ref: LightTextRef;
  kind: "reality_fact" | "constraint";
  verification_level: string;
  user_confirmed: boolean;
  corrects_ids: string[];
  conflict_ids: string[];
  related_dir_ids: string[];
  constraint_category?: string;
  rigidity?: string;
};

export type LightNeedCatalogItem = {
  need_id: string;
  meaning: string;
  open: boolean;
  formal_selection_eligible: boolean;
  /** Compact SSOT role mapping; added on the D1 candidate request only. */
  fact_role_refs?: Array<{ dir_id: string; fact_role: string }>;
};

export type LightInterviewRequest = {
  language: string;
  init_only: boolean;
  current_message: {
    id: string | null;
    text: string;
  };
  history: LightInterviewHistoryTurn[];
  decision: {
    question: string | null;
    desired_outcome: string | null;
    options: Array<{ id: string; text_or_ref: LightTextRef; source_turn_id: string | null }>;
    constraints: Array<{
      id: string;
      text_or_ref: LightTextRef;
      source_turn_id: string | null;
      status: string;
      category: string;
      rigidity: string;
    }>;
  };
  evidence: LightInterviewEvidenceItem[];
  last_question: {
    matches_option?: true;
    plan_id: string;
    text: string;
    need_ids: string[];
    dir_ids: string[];
    role_codes: string[];
  } | null;
  inquiry: {
    can_ask: boolean;
    must_ask: boolean;
    active_directions: string[];
    material_gaps: string[];
    catalog: LightNeedCatalogItem[];
  };
};

export type LightInterviewChange = {
  kind: ModelSemanticKind;
  source_quote: string;
  role_code_hint: string | null;
  certainty: ModelCertainty;
  text?: string;
  constraint_category?: string;
  rigidity?: string;
  source_start?: number | null;
  source_end?: number | null;
};

export type LightInterviewOutput = {
  answer: {
    classification: ModelAnswerClassification;
    changes: LightInterviewChange[];
    unresolved_aspects?: string[];
  } | null;
  understanding: string;
  next: {
    need_id: string;
    question: string;
    reason: string;
  } | null;
  reply: string;
  suggestions: Array<{ label: string; value: string }>;
  intake_protection: {
    kind: IntakeProtectionResolutionKind;
    evidence_summary: string;
  } | null;
  need_opinions: Array<{
    need_id: string;
    status: ReportNeedAssessmentItem["status"];
    rationale: string;
    condition?: string;
    evidence_anchors?: string[];
  }>;
  volunteered_evidence?: LightInterviewVolunteeredEvidenceItem[];
};

export type LightInterviewVolunteeredEvidenceItem = {
  need_id: string;
  role_code: string;
  kind: "reality_fact" | "constraint";
  source_quote: string;
  source_start: number;
  source_end: number;
  certainty: "explicit" | "estimated";
  constraint_category?: string;
  rigidity?: "hard" | "soft";
};

export type LightInterviewFailure = {
  ok: false;
  status: "unsupported" | "rejected" | "invalid";
  reason: string;
};

export type LightInterviewBuildResult =
  | { ok: true; request: LightInterviewRequest; instructions: string }
  | LightInterviewFailure;

export type LightInterviewParseResult =
  | { ok: true; output: LightInterviewOutput }
  | LightInterviewFailure;

export type LightInterviewAdaptResult =
  | { ok: true; primary: Record<string, unknown> }
  | LightInterviewFailure;

export type LightInterviewParseCompat = {
  /** Server-side salvage only. This shape cannot carry a question or choices. */
  answer_only?: boolean;
  dedicated_session: "reject" | "allow";
  special_classifications: "reject" | "allow";
};

const B1_PARSE_COMPAT: LightInterviewParseCompat = {
  dedicated_session: "reject",
  special_classifications: "reject",
};

const CLASS_SET = new Set<string>(MODEL_ANSWER_CLASSIFICATIONS);
const KIND_SET = new Set<string>(MODEL_SEMANTIC_KINDS);
const CERT_SET = new Set<string>(MODEL_CERTAINTIES);
const CAT_SET = new Set<string>(MODEL_CONSTRAINT_CATEGORIES);
const RIG_SET = new Set<string>(MODEL_CONSTRAINT_RIGIDITIES);
const OPINION_STATUS_SET = new Set<string>(REPORT_NEED_ASSESSMENT_STATUSES);
const INVALID_CLASSIFICATIONS = new Set<string>(["off_topic", "invalid_input"]);
const SKIP_REQUIRED_CLASSIFICATION = "clear_answer";
const ASK_BLOCKING_OPINION = new Set<ReportNeedAssessmentStatus>([
  "not_relevant",
  "already_sufficient",
  "relevant_later",
]);
const OPTION_BLOCKING_STATUSES = new Set<string>([
  "unknown",
  "declined",
  "not_applicable",
]);
const UNSUPPORTED_CLASSIFICATIONS = new Set<string>([
  "correction",
  "contradiction",
  "goal_change",
]);
export const LIGHT_INTERVIEW_UNSUPPORTED_REASONS = [
  "pending_control",
  "pending_answer",
  "conflict_clarification",
  "goal_change",
  "topic_change",
  "correction",
  "withdrawal",
  "contradiction",
  "long_write",
] as const;
export type LightInterviewUnsupportedReason =
  (typeof LIGHT_INTERVIEW_UNSUPPORTED_REASONS)[number];
const UNSUPPORTED_REASON_SET = new Set<string>(LIGHT_INTERVIEW_UNSUPPORTED_REASONS);
const ORDINARY_OUTPUT_KEYS = [
  "answer",
  "understanding",
  "next",
  "reply",
  "suggestions",
  "intake_protection",
  "need_opinions",
  "changes",
] as const;

const PLACEHOLDER_UNDERSTANDING = new Set([
  "n/a",
  "na",
  "none",
  "placeholder",
  "todo",
  "tbd",
  "understanding",
  "synthetic",
]);

export function isLightInterviewPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return isLightInterviewPlainObject(value);
}

export function lightInterviewFail(
  status: LightInterviewFailure["status"],
  reason: string,
): LightInterviewFailure {
  return { ok: false, status, reason };
}

function fail(
  status: LightInterviewFailure["status"],
  reason: string,
): LightInterviewFailure {
  return lightInterviewFail(status, reason);
}

function asTrimmed(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

function hasUserCollectionDuty(need: (typeof REPORT_INFORMATION_NEEDS)[number]): boolean {
  return need.source_kind === "decision_context" && need.ask_policy === "ask_if_material";
}

function needIsOpen(
  need: (typeof REPORT_INFORMATION_NEEDS)[number],
  dc: DecisionContext | null | undefined,
): boolean {
  if (!dc) return true;
  if (need.dir_ids.length === 0) return true;
  return need.dir_ids.some((dirId) => {
    const dir = dc.dirs.find((row) => row.dir_id === dirId);
    if (!dir) return true;
    if (dir.id_lifecycle === "deprecated") return false;
    return dir.current_state !== "known" && dir.current_state !== "n_a";
  });
}

function provenDefinitionField(
  dc: DecisionContext | null | undefined,
  field: "decision_question" | "desired_outcome",
): string | null {
  const value = dc?.definition?.[field];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function bindTextRefBySourceId(
  text: string,
  sourceTurnId: string | null,
  currentMessageId: string | null,
  currentText: string,
  history: readonly LightInterviewHistoryTurn[],
): LightTextRef {
  if (!text || !sourceTurnId) return text;
  const historyHits: number[] = [];
  for (let i = 0; i < history.length; i += 1) {
    const row = history[i];
    if (row?.id === sourceTurnId && row.text === text) historyHits.push(i);
  }
  const currentHit =
    Boolean(currentMessageId) &&
    currentMessageId === sourceTurnId &&
    currentText === text;
  if (currentHit && historyHits.length === 0) {
    return { ref: "current_message.text" };
  }
  if (!currentHit && historyHits.length === 1) {
    return { ref: `history.${historyHits[0]!}.text` };
  }
  return text;
}

function conflictIdsForFact(
  dc: DecisionContext | null | undefined,
  factId: string,
): string[] {
  const ids: string[] = [];
  for (const conflict of dc?.conflicts ?? []) {
    if ((conflict.fact_ids ?? []).includes(factId) && conflict.conflict_id) {
      ids.push(conflict.conflict_id);
    }
  }
  return ids;
}

function locateQuote(quote: string, statement: string): boolean {
  if (!quote) return false;
  return statement.includes(quote);
}

export function lightInterviewPublicClassificationGuidance(): string {
  return "Do not decide semantic class from keyword lists, character frequency, or language-specific patterns. Unrelated to the current decision: classification off_topic and intake_protection invalid_off_topic. Noise that cannot form an answer: invalid_input and invalid_unusable. Explicit not-knowing: unknown and valid_unknown. Explicit refusal to share: declined and valid_declined. A request to skip for now: classification clear_answer and intake_protection valid_skip; no changes, unresolved_aspects, or already_sufficient judgments. Skip may still select another eligible next question. Related but vague: vague_answer and valid_uncertain; changes may only be unclear items, and at least one locatable unclear item or unresolved_aspects is required. Harvestable mixed content uses partial_answer or supplement, not vague_answer. Estimates keep estimate identity: classification estimate or certainty estimated. Partial or supplementary answers keep reliable located items and unresolved aspects separate.";
}

export function lightInterviewPublicOutputStructureLines(serverLocatesQuotes = false, conversational = false, allowReview = false): string[] {
  const classifications = MODEL_ANSWER_CLASSIFICATIONS.join(",");
  const kinds = MODEL_SEMANTIC_KINDS.join(",");
  const certainties = MODEL_CERTAINTIES.join(",");
  const categories = MODEL_CONSTRAINT_CATEGORIES.join(",");
  const rigidities = MODEL_CONSTRAINT_RIGIDITIES.join(",");
  const protections = INTAKE_PROTECTION_RESOLUTION_KINDS.join(",");
  const opinionStatuses = REPORT_NEED_ASSESSMENT_STATUSES.join(",");
  return [
    `Return only one JSON object with keys: answer, understanding, next, ${conversational ? "acknowledgment" : "reply"}, suggestions, intake_protection, need_opinions, and optional volunteered_evidence.`,
    allowReview
      ? "Separate current user evidence from what remains to ask. Choose exactly one next direction or request review when the decision and desired outcome are clear and the applicable requirements are met."
      : "Identify what the user has already made clear in this message, including information offered without being asked. Choose one useful remaining question. Do not ask again for information supplied in the same response.",
    `volunteered_evidence, if present, is an array of {need_id, role_code, kind, source_quote, ${serverLocatesQuotes ? "" : "source_start, source_end, "}certainty} and may also include constraint_category and rigidity. It records explicit current-message evidence that was not the formal question answer. Each quote must copy the current message exactly. ${serverLocatesQuotes ? "Use one unique verbatim span, no offsets. Copy need_id and its fact_role from inquiry.catalog.fact_role_refs for role_code. kind: reality_fact or constraint. certainty: explicit or estimated ONLY. Omit unclear, hypothetical and unconfirmed claims from evidence; preserve uncertainty in understanding. For constraints include constraint_category and rigidity; never estimate constraints. A concern alone is not a ranking. Do not claim a need is answered while asking about that missing detail." : "Offsets index the trimmed current_message.text as UTF-16 units, left-closed and right-open."} Do not invent need_id, role_code, fact_id, confirmation, or write authority. Omit the field or use [] when nothing extra is explicit.`,
    `answer is null on the first turn. Later answer is {classification, changes, unresolved_aspects?}. classification must be one of: ${classifications}. changes is an array; each item is {kind, source_quote, role_code_hint, certainty} and may also include text, constraint_category, rigidity. kind must be one of: ${kinds}. certainty must be one of: ${certainties}. constraint_category must be one of: ${categories}. rigidity must be one of: ${rigidities}. ${serverLocatesQuotes ? "Copy unique verbatim quotes from the current message, extending them for context if repeated. Omit offsets." : "source_start and source_end stay optional for a single located item. When changes and unresolved_aspects are both non-empty, every change must include paired integer source_start and source_end. Those offsets index the trimmed current_message.text as UTF-16 units, left-closed and right-open. Do not guess, search-fill, or fuzzy-complete missing offsets."} unresolved_aspects, if present, is an array of short clarification notes; omit it or use [] when nothing is unresolved. Unresolved notes explain what still needs clarification. They are not facts, confirmation, or write authority. If a fact cannot be quoted from the current message, put the aspect in unresolved_aspects and do not invent a quote.`,
    `understanding must be a real summary of the current conversation, not a fixed placeholder. next is either null or one object { need_id, question, reason }. For off_topic or invalid_input answers use suggestions:[] because the existing question and choices are redisplayed. Otherwise suggestions must be exactly three { label, ${conversational ? "complete_answer" : "value"} } items consistent with the current question.${allowReview ? " For a complete answer requesting review with no question or clarification, use next:null and suggestions:[] instead." : ""}`,
    `intake_protection is null on the first turn. Later it is {kind, evidence_summary} and kind must be one of: ${protections}. Do not default it to valid_answer. Invalid kinds must match the classification. Invalid replies must set next=null, changes=[], unresolved_aspects=[], and need_opinions=[], and must not carry fact changes, unresolved aspects, or sufficiency judgments.`,
    `need_opinions is an array of {need_id, status, rationale}. status must be one of: ${opinionStatuses}. Include condition when status is conditional. Include evidence_anchors (current uncorrected fact ids) when status is already_sufficient. need_id must be from inquiry.catalog. Use [] unless needed. No duplicates. Do not mark every need sufficient or irrelevant.`,
  ];
}

export function buildLightInterviewInstructions(language: string): string {
  const unsupportedReasons = LIGHT_INTERVIEW_UNSUPPORTED_REASONS.join(",");
  return [
    "You help the user clarify the decision they face, the result they want, and the information still needed for a reliable judgment.",
    "Read the complete effective conversation and understand what is new this turn. Do not repeat questions about information that is already clear. Distinguish user statements, estimates, unconfirmed items, and unknowns.",
    "Independently decide the next most useful thing to learn. Investigate only when it may affect the decision judgment, practical feasibility, or an important report conclusion. When a question is needed, focus on one main information gap, ask naturally in the user's language, and give three short selectable answer directions.",
    "Prefer filling currently missing information that actually affects the report. Do not re-ask a fact the user already stated clearly and that is only waiting for final confirmation.",
    "First consider this turn's answer and any volunteered evidence already in the conversation. Ask a next question only when a real remaining report gap still exists after that information. Do not ask a catalog need that is structurally eligible but is not a current remaining gap.",
    "Do not make the user's final decision. Do not generate a report. Do not analyze a birth chart. Do not treat prior assistant guesses as user facts. Do not display internal rules, fields, or investigation workflow.",
    "Quotes used as evidence must be copied from the current user message. Keep facts and constraints as separate identities. Do not invent goals, options, or facts from keyword lists.",
    "When a formal question is needed, choose one real need_id from inquiry.catalog where formal_selection_eligible is true. Never ask about catalog rows that are not eligible. Do not ask when inquiry.can_ask is false. When inquiry.must_ask is true, a formal question is required. Protection state outranks must_ask: an invalid reply must not invent a new formal question.",
    "Read the whole conversation and judge this turn by meaning. Short wording, spelling mistakes, hesitation, or mixed languages are not invalid by themselves. If the user still gives substantial decision information, understand the valid content first.",
    `${lightInterviewPublicClassificationGuidance()} Correction, withdrawal, goal change, or contradiction must return unsupported, not an ordinary answer.`,
    ...lightInterviewPublicOutputStructureLines(),
    `If the turn is a pending control, pending answer, conflict clarification, goal or topic change that needs formal confirmation, or a correction / withdrawal / long write that cannot be bound, return only {"unsupported":{"reason":"..."}} where reason is one of: ${unsupportedReasons}. Do not mix unsupported with ordinary answer, understanding, next, reply, suggestions, intake_protection, need_opinions, or changes fields.`,
    `Reply language follows the user. Session language hint: ${language}.`,
  ].join("\n");
}

export function detectLightInterviewUnsupportedSession(
  session: POJUSessionState,
): LightInterviewFailure | null {
  if (isActivePendingIntakeControl(session.pending_intake_control)) {
    return fail("unsupported", "pending_control");
  }
  if (isActivePendingAnswerResolution(session.pending_answer_resolution)) {
    return fail("unsupported", "pending_answer");
  }
  if (resolveAwaitingConflictClarificationTarget(session)) {
    return fail("unsupported", "conflict_clarification");
  }
  return null;
}

function detectUnsupportedSession(
  session: POJUSessionState,
): LightInterviewFailure | null {
  return detectLightInterviewUnsupportedSession(session);
}

export function projectLightInterviewHistory(
  session: POJUSessionState,
  currentMessageId: string | null,
): LightInterviewHistoryTurn[] {
  return projectConversationHistory(session, currentMessageId).map((row) => ({
    id: row.turn_id,
    role: row.role,
    text: shouldOmitHistoryContentForPrimary(row.provenance) ? "" : row.content,
    source: row.provenance.kind,
  }));
}

function projectHistory(
  session: POJUSessionState,
  currentMessageId: string | null,
): LightInterviewHistoryTurn[] {
  return projectLightInterviewHistory(session, currentMessageId);
}

export function projectLightInterviewEvidence(
  dc: DecisionContext | null | undefined,
  currentMessageId: string | null,
  currentText: string,
  history: readonly LightInterviewHistoryTurn[],
):
  | { ok: true; evidence: LightInterviewEvidenceItem[] }
  | LightInterviewFailure {
  return projectEvidence(dc, currentMessageId, currentText, history);
}

function projectEvidence(
  dc: DecisionContext | null | undefined,
  currentMessageId: string | null,
  currentText: string,
  history: readonly LightInterviewHistoryTurn[],
):
  | { ok: true; evidence: LightInterviewEvidenceItem[] }
  | LightInterviewFailure {
  const evidence: LightInterviewEvidenceItem[] = [];
  for (const fact of dc?.reality_facts ?? []) {
    if (!fact?.fact_id || typeof fact.statement !== "string") {
      return fail("unsupported", "fact_identity_unprojectable");
    }
    evidence.push(projectFact(fact, dc, currentMessageId, currentText, history));
  }
  for (const constraint of dc?.constraints ?? []) {
    if (!constraint?.constraint_id || typeof constraint.statement !== "string") {
      return fail("unsupported", "constraint_identity_unprojectable");
    }
    evidence.push(
      projectConstraint(constraint, currentMessageId, currentText, history),
    );
  }
  return { ok: true, evidence };
}

function projectFact(
  fact: RealityFact,
  dc: DecisionContext | null | undefined,
  currentMessageId: string | null,
  currentText: string,
  history: readonly LightInterviewHistoryTurn[],
): LightInterviewEvidenceItem {
  return {
    id: fact.fact_id,
    source_turn_id: fact.source_turn_id ?? null,
    status: fact.status,
    roles: [...(fact.fact_roles ?? [])],
    text_or_ref: bindTextRefBySourceId(
      fact.statement,
      fact.source_turn_id ?? null,
      currentMessageId,
      currentText,
      history,
    ),
    kind: "reality_fact",
    verification_level: fact.verification_level,
    user_confirmed: fact.user_confirmed === true,
    corrects_ids: [...(fact.corrects_fact_ids ?? [])],
    conflict_ids: conflictIdsForFact(dc, fact.fact_id),
    related_dir_ids: [...(fact.related_dir_ids ?? [])],
  };
}

function projectConstraint(
  constraint: Constraint,
  currentMessageId: string | null,
  currentText: string,
  history: readonly LightInterviewHistoryTurn[],
): LightInterviewEvidenceItem {
  return {
    id: constraint.constraint_id,
    source_turn_id: constraint.source_turn_id ?? null,
    status: constraint.status,
    roles: [],
    text_or_ref: bindTextRefBySourceId(
      constraint.statement,
      constraint.source_turn_id ?? null,
      currentMessageId,
      currentText,
      history,
    ),
    kind: "constraint",
    verification_level: constraint.verification_level,
    user_confirmed: constraint.user_confirmed === true,
    corrects_ids: [],
    conflict_ids: [],
    related_dir_ids: [...(constraint.related_dir_ids ?? [])],
    constraint_category: constraint.category,
    rigidity: constraint.rigidity,
  };
}

export function lightInterviewFactHasBeenCorrected(
  dc: DecisionContext | null | undefined,
  factId: string,
): boolean {
  return factHasBeenCorrected(dc, factId);
}

function factHasBeenCorrected(
  dc: DecisionContext | null | undefined,
  factId: string,
): boolean {
  return (dc?.reality_facts ?? []).some((row) =>
    (row.corrects_fact_ids ?? []).includes(factId),
  );
}

function factIsCurrentSelectableOption(
  fact: RealityFact,
  dc: DecisionContext | null | undefined,
): boolean {
  const roles = fact.fact_roles ?? [];
  const dirs = fact.related_dir_ids ?? [];
  if (!roles.includes("option") && !dirs.includes("DIR-OPT-ON-TABLE")) {
    return false;
  }
  if (OPTION_BLOCKING_STATUSES.has(fact.status)) return false;
  if (factHasBeenCorrected(dc, fact.fact_id)) return false;
  return true;
}

function projectOptions(
  dc: DecisionContext | null | undefined,
  currentMessageId: string | null,
  currentText: string,
  history: readonly LightInterviewHistoryTurn[],
): Array<{ id: string; text_or_ref: LightTextRef; source_turn_id: string | null }> {
  const options: Array<{
    id: string;
    text_or_ref: LightTextRef;
    source_turn_id: string | null;
  }> = [];
  for (const fact of dc?.reality_facts ?? []) {
    if (!factIsCurrentSelectableOption(fact, dc)) continue;
    options.push({
      id: fact.fact_id,
      text_or_ref: bindTextRefBySourceId(
        fact.statement,
        fact.source_turn_id ?? null,
        currentMessageId,
        currentText,
        history,
      ),
      source_turn_id: fact.source_turn_id ?? null,
    });
  }
  return options;
}

function markerCannotProveSufficiency(fact: RealityFact | undefined): boolean {
  if (!fact) return true;
  if (OPTION_BLOCKING_STATUSES.has(fact.status)) return true;
  return fact.verification_level === "none";
}

function buildNeedCatalog(
  session: POJUSessionState,
): {
  catalog: LightNeedCatalogItem[];
  active_directions: string[];
  material_gaps: string[];
} {
  const dc = session.decision_context;
  const catalog: LightNeedCatalogItem[] = [];
  const directions = new Set<string>();
  const gaps: string[] = [];
  for (const need of REPORT_INFORMATION_NEEDS) {
    if (!hasUserCollectionDuty(need)) continue;
    const structural = evaluatePrimaryNeedStructuralEligibility({
      need_id: need.need_id,
      blueprint: session.decision_blueprint,
      dc,
    });
    const open = needIsOpen(need, dc);
    if (!open && !structural.eligible) continue;
    catalog.push({
      need_id: need.need_id,
      meaning: need.description_zh,
      open,
      formal_selection_eligible: structural.eligible,
    });
    if (structural.eligible) {
      for (const dirId of need.dir_ids) directions.add(dirId);
      if (open) gaps.push(need.need_id);
    }
  }
  return {
    catalog,
    active_directions: [...directions],
    material_gaps: gaps,
  };
}

export function restoreLightInterviewText(
  request: LightInterviewRequest,
  value: LightTextRef,
): string | null {
  if (typeof value === "string") return value;
  if (!isPlainObject(value) || typeof value.ref !== "string") return null;
  if (value.ref === "current_message.text") return request.current_message.text;
  const match = /^history\.(\d+)\.text$/.exec(value.ref);
  if (!match) return null;
  const index = Number(match[1]);
  return request.history[index]?.text ?? null;
}

export function buildLightInterviewBaseRequest(input: {
  session: POJUSessionState;
  understanding: UnderstandingState;
  locale: string;
  init_only: boolean;
  current_message: { id: string | null; text: string };
}): LightInterviewBuildResult {
  const language =
    input.locale.trim() ||
    input.session.locked_output_locale ||
    "zh";
  const currentText = input.current_message.text;
  const history = projectHistory(input.session, input.current_message.id);
  const projected = projectEvidence(
    input.session.decision_context,
    input.current_message.id,
    currentText,
    history,
  );
  if (!projected.ok) return projected;

  const last = input.understanding.last_sent_question;
  const last_question = last
    ? {
        plan_id: last.plan_id,
        text: last.question_text,
        need_ids: [...(last.need_ids ?? [])],
        dir_ids: [...(last.dir_ids ?? [])],
        role_codes: [...(last.fact_role_codes ?? [])],
      }
    : null;

  const can_ask = input.understanding.readiness.can_ask !== false;
  const unresolved_conflict = Boolean(
    input.session.decision_context?.conflicts?.some(
      (c) => c.state === "open" || c.state === "unresolved_in_final",
    ),
  );
  const must_ask = computeMustAsk({
    can_ask,
    understanding: input.understanding,
    unresolved_conflict,
    blueprint: input.session.decision_blueprint,
    dc: input.session.decision_context,
  });
  const needs = buildNeedCatalog(input.session);
  const dc = input.session.decision_context;

  const request: LightInterviewRequest = {
    language,
    init_only: input.init_only,
    current_message: {
      id: input.current_message.id,
      text: currentText,
    },
    history,
    decision: {
      question: provenDefinitionField(dc, "decision_question"),
      desired_outcome: provenDefinitionField(dc, "desired_outcome"),
      options: projectOptions(
        dc,
        input.current_message.id,
        currentText,
        history,
      ),
      constraints: (dc?.constraints ?? []).map((constraint) => ({
        id: constraint.constraint_id,
        text_or_ref: bindTextRefBySourceId(
          constraint.statement,
          constraint.source_turn_id ?? null,
          input.current_message.id,
          currentText,
          history,
        ),
        source_turn_id: constraint.source_turn_id ?? null,
        status: constraint.status,
        category: constraint.category,
        rigidity: constraint.rigidity,
      })),
    },
    evidence: projected.evidence,
    last_question,
    inquiry: {
      can_ask,
      must_ask,
      active_directions: needs.active_directions,
      material_gaps: needs.material_gaps,
      catalog: needs.catalog,
    },
  };

  return {
    ok: true,
    request,
    instructions: buildLightInterviewInstructions(language),
  };
}

export function buildLightInterviewRequest(input: {
  session: POJUSessionState;
  understanding: UnderstandingState;
  locale: string;
  init_only: boolean;
  current_message: { id: string | null; text: string };
}): LightInterviewBuildResult {
  const unsupported = detectUnsupportedSession(input.session);
  if (unsupported) return unsupported;
  return buildLightInterviewBaseRequest(input);
}

export function parseLightInterviewSuggestions(
  raw: unknown,
): Array<{ label: string; value: string }> | null {
  return parseSuggestions(raw);
}

function parseSuggestions(
  raw: unknown,
): Array<{ label: string; value: string }> | null {
  if (!Array.isArray(raw) || raw.length !== 3) return null;
  const out: Array<{ label: string; value: string }> = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isPlainObject(item)) return null;
    const label = asTrimmed(item.label, 80);
    const value = asTrimmed(item.value, 500);
    if (!label || !value) return null;
    const key = value.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
    out.push({ label, value });
  }
  return out;
}

export function parseLightInterviewUnresolvedAspects(
  raw: unknown,
): string[] | LightInterviewFailure {
  return parseUnresolvedAspects(raw);
}

function parseUnresolvedAspects(
  raw: unknown,
): string[] | LightInterviewFailure {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    return fail("invalid", "unresolved_aspects_not_array");
  }
  if (raw.length > MAX_UNRESOLVED_ASPECTS) {
    return fail("invalid", "unresolved_aspects_over_limit");
  }
  const aspects: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      return fail("invalid", "unresolved_aspect_not_string");
    }
    const text = item.trim();
    if (!text) return fail("invalid", "unresolved_aspect_empty");
    if (text.length > MAX_ASPECT_TEXT_LENGTH) {
      return fail("invalid", "unresolved_aspect_too_long");
    }
    aspects.push(text);
  }
  return aspects;
}

export function parseLightInterviewChanges(
  raw: unknown,
  currentText: string,
  requireOffsets: boolean,
): LightInterviewChange[] | LightInterviewFailure {
  return parseChanges(raw, currentText, requireOffsets);
}

function parseChanges(
  raw: unknown,
  currentText: string,
  requireOffsets: boolean,
): LightInterviewChange[] | LightInterviewFailure {
  if (!Array.isArray(raw)) {
    return fail("invalid", "changes_not_array");
  }
  const statement = currentText.trim();
  const changes: LightInterviewChange[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) return fail("invalid", "change_not_object");
    const kind = asTrimmed(item.kind, 40);
    if (!KIND_SET.has(kind)) return fail("invalid", "invalid_change_kind");
    const source_quote =
      typeof item.source_quote === "string" ? item.source_quote : "";
    if (!source_quote) return fail("invalid", "change_source_quote_missing");
    if (source_quote.length > MAX_SOURCE_QUOTE_LENGTH) {
      return fail("unsupported", "long_answer_write_unbindable");
    }
    if (!locateQuote(source_quote, statement)) {
      return fail("invalid", "change_source_quote_unlocated");
    }
    const hasStart = Object.prototype.hasOwnProperty.call(item, "source_start");
    const hasEnd = Object.prototype.hasOwnProperty.call(item, "source_end");
    const startIsInt = Number.isInteger(item.source_start);
    const endIsInt = Number.isInteger(item.source_end);
    if (requireOffsets) {
      if (!hasStart || !hasEnd || !startIsInt || !endIsInt) {
        return fail("invalid", "mixed_answer_locator_required");
      }
    } else if (hasStart || hasEnd) {
      if (!hasStart || !hasEnd) {
        return fail("invalid", "change_source_offset_incomplete");
      }
      if (!startIsInt || !endIsInt) {
        return fail("invalid", "change_source_offset_invalid");
      }
    }
    if (hasStart || hasEnd) {
      const located = locateSourceQuote(source_quote, statement, {
        source_start: item.source_start as number,
        source_end: item.source_end as number,
      });
      if (!located.ok) {
        return fail("invalid", `change_source_locator_${located.reason}`);
      }
    }
    const certainty = asTrimmed(item.certainty, 20);
    if (!CERT_SET.has(certainty)) return fail("invalid", "invalid_certainty");
    const role =
      item.role_code_hint == null
        ? null
        : typeof item.role_code_hint === "string"
          ? item.role_code_hint.trim() || null
          : null;
    if (item.role_code_hint != null && typeof item.role_code_hint !== "string") {
      return fail("invalid", "invalid_role_code_hint");
    }
    const change: LightInterviewChange = {
      kind: kind as ModelSemanticKind,
      source_quote,
      role_code_hint: role,
      certainty: certainty as ModelCertainty,
    };
    if (typeof item.text === "string" && item.text.trim()) {
      change.text = item.text;
    }
    if (kind === "constraint") {
      if (
        typeof item.constraint_category === "string" &&
        CAT_SET.has(item.constraint_category)
      ) {
        change.constraint_category = item.constraint_category;
      }
      if (typeof item.rigidity === "string" && RIG_SET.has(item.rigidity)) {
        change.rigidity = item.rigidity;
      }
    }
    if (typeof item.source_start === "number") change.source_start = item.source_start;
    if (typeof item.source_end === "number") change.source_end = item.source_end;
    changes.push(change);
  }
  return changes;
}

function catalogById(
  request: LightInterviewRequest,
): Map<string, LightNeedCatalogItem> {
  const map = new Map<string, LightNeedCatalogItem>();
  for (const row of request.inquiry.catalog) map.set(row.need_id, row);
  return map;
}

function parseUnsupportedOutput(
  value: Record<string, unknown>,
): LightInterviewFailure | null {
  if (!("unsupported" in value)) return null;
  const rootKeys = Object.keys(value);
  if (rootKeys.length !== 1 || rootKeys[0] !== "unsupported") {
    return fail("invalid", "unsupported_mixed_structure");
  }
  if (ORDINARY_OUTPUT_KEYS.some((key) => key in value)) {
    return fail("invalid", "unsupported_mixed_structure");
  }
  if (!isPlainObject(value.unsupported)) {
    return fail("invalid", "unsupported_not_object");
  }
  const innerKeys = Object.keys(value.unsupported);
  if (innerKeys.length !== 1 || innerKeys[0] !== "reason") {
    return fail("invalid", "unsupported_shape_invalid");
  }
  const reason = value.unsupported.reason;
  if (typeof reason !== "string" || !UNSUPPORTED_REASON_SET.has(reason)) {
    return fail("invalid", "unsupported_reason_invalid");
  }
  return fail("unsupported", reason as LightInterviewUnsupportedReason);
}

export function lightInterviewExpectedProtectionKinds(
  classification: string,
  protectionKind: IntakeProtectionResolutionKind,
  allowSpecialClassifications: boolean,
): boolean {
  if (allowSpecialClassifications) {
    if (classification === "correction") {
      return protectionKind === "valid_correction";
    }
    if (classification === "contradiction" || classification === "goal_change") {
      return protectionKind === "valid_answer" || protectionKind === "valid_uncertain";
    }
  }
  return expectedProtectionKinds(classification, protectionKind);
}

function expectedProtectionKinds(
  classification: string,
  protectionKind: IntakeProtectionResolutionKind,
): boolean {
  if (protectionKind === "valid_skip") {
    return classification === SKIP_REQUIRED_CLASSIFICATION;
  }
  if (classification === "off_topic") return protectionKind === "invalid_off_topic";
  if (classification === "invalid_input") return protectionKind === "invalid_unusable";
  if (classification === "unknown") return protectionKind === "valid_unknown";
  if (classification === "declined") return protectionKind === "valid_declined";
  if (classification === "vague_answer") return protectionKind === "valid_uncertain";
  if (classification === "estimate") {
    return protectionKind === "valid_uncertain" || protectionKind === "valid_answer";
  }
  if (
    classification === "clear_answer" ||
    classification === "partial_answer" ||
    classification === "supplement" ||
    classification === "insight_mismatch"
  ) {
    return protectionKind === "valid_answer" || protectionKind === "valid_uncertain";
  }
  return false;
}

export function validateLightInterviewOrdinaryTurnConsistency(input: {
  answer: NonNullable<LightInterviewOutput["answer"]>;
  intake_protection: LightInterviewOutput["intake_protection"];
  need_opinions: LightInterviewOutput["need_opinions"];
  next: LightInterviewOutput["next"];
  allowSpecialClassifications?: boolean;
}): LightInterviewFailure | null {
  return validateOrdinaryTurnConsistency({
    ...input,
    allowSpecialClassifications: input.allowSpecialClassifications === true,
  });
}

function validateOrdinaryTurnConsistency(input: {
  answer: NonNullable<LightInterviewOutput["answer"]>;
  intake_protection: LightInterviewOutput["intake_protection"];
  need_opinions: LightInterviewOutput["need_opinions"];
  next: LightInterviewOutput["next"];
  allowSpecialClassifications?: boolean;
}): LightInterviewFailure | null {
  const classification = input.answer.classification;
  const protection = input.intake_protection;
  if (!protection) return fail("invalid", "intake_protection_required");
  if (
    !lightInterviewExpectedProtectionKinds(
      classification,
      protection.kind,
      input.allowSpecialClassifications === true,
    )
  ) {
    return fail("invalid", "protection_classification_conflict");
  }
  const unresolved = input.answer.unresolved_aspects ?? [];
  if (INVALID_CLASSIFICATIONS.has(classification)) {
    if (input.answer.changes.length > 0) {
      return fail("invalid", "invalid_input_carries_changes");
    }
    if (unresolved.length > 0) {
      return fail("invalid", "invalid_input_carries_unresolved_aspects");
    }
    if (input.next != null) {
      return fail("invalid", "invalid_input_carries_next");
    }
    if (input.need_opinions.length > 0) {
      return fail("invalid", "invalid_input_carries_need_opinions");
    }
  }
  if (classification === "unknown" || classification === "declined") {
    if (input.answer.changes.length > 0) {
      return fail("invalid", "boundary_answer_carries_changes");
    }
    if (input.need_opinions.some((row) => row.status === "already_sufficient")) {
      return fail("invalid", "boundary_answer_carries_sufficiency");
    }
  }
  if (protection.kind === "valid_skip") {
    if (classification !== SKIP_REQUIRED_CLASSIFICATION) {
      return fail("invalid", "protection_classification_conflict");
    }
    if (input.answer.changes.length > 0) {
      return fail("invalid", "skip_carries_changes");
    }
    if (unresolved.length > 0) {
      return fail("invalid", "skip_carries_unresolved_aspects");
    }
    if (input.need_opinions.some((row) => row.status === "already_sufficient")) {
      return fail("invalid", "skip_carries_sufficiency");
    }
  }
  if (classification === "vague_answer") {
    if (input.answer.changes.some((row) => row.certainty !== "unclear")) {
      return fail("invalid", "vague_answer_carries_harvestable_item");
    }
    const hasUnclear = input.answer.changes.some((row) => row.certainty === "unclear");
    if (unresolved.length === 0 && !hasUnclear) {
      return fail("invalid", "vague_answer_missing_unresolved_or_unclear");
    }
  }
  return null;
}

export function parseLightInterviewOutput(
  raw: unknown,
  request: LightInterviewRequest,
  session: POJUSessionState,
  compat: LightInterviewParseCompat = B1_PARSE_COMPAT,
): LightInterviewParseResult {
  if (compat.dedicated_session !== "allow") {
    const unsupported = detectUnsupportedSession(session);
    if (unsupported) return unsupported;
  }

  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return fail("invalid", "invalid_json");
    }
  }
  if (!isPlainObject(value)) return fail("invalid", "root_not_object");

  const unsupportedOutput = parseUnsupportedOutput(value);
  if (unsupportedOutput) return unsupportedOutput;

  if (request.init_only) {
    if (value.answer != null) return fail("invalid", "init_only_answer_must_be_null");
  } else if (!isPlainObject(value.answer)) {
    return fail("invalid", "answer_required");
  }

  let answer: LightInterviewOutput["answer"] = null;
  if (!request.init_only && isPlainObject(value.answer)) {
    const classification = asTrimmed(value.answer.classification, 40);
    if (!CLASS_SET.has(classification)) {
      return fail("invalid", "invalid_classification");
    }
    if (
      UNSUPPORTED_CLASSIFICATIONS.has(classification) &&
      compat.special_classifications !== "allow"
    ) {
      return fail("unsupported", `classification_${classification}`);
    }
    const unresolved = parseUnresolvedAspects(value.answer.unresolved_aspects);
    if (!Array.isArray(unresolved)) return unresolved;
    const mixed =
      Array.isArray(value.answer.changes) &&
      value.answer.changes.length > 0 &&
      unresolved.length > 0;
    const changes = parseChanges(
      value.answer.changes,
      request.current_message.text,
      mixed,
    );
    if (!Array.isArray(changes)) return changes;
    answer = {
      classification: classification as ModelAnswerClassification,
      changes,
      unresolved_aspects: unresolved,
    };
  }

  const understanding = asTrimmed(value.understanding, 2000);
  if (understanding.length < 12) return fail("invalid", "empty_understanding");
  if (PLACEHOLDER_UNDERSTANDING.has(understanding.toLowerCase())) {
    return fail("invalid", "placeholder_understanding");
  }
  if (/^Decision:\s*/i.test(understanding) || /Open needs:\s*\d+/i.test(understanding)) {
    return fail("invalid", "stats_summary_forbidden");
  }

  let next: LightInterviewOutput["next"] = null;
  if (value.next != null) {
    if (!isPlainObject(value.next)) return fail("invalid", "next_not_object");
    const need_id = asTrimmed(value.next.need_id, 120);
    const question =
      typeof value.next.question === "string" ? value.next.question : "";
    const reason = asTrimmed(value.next.reason, 400);
    if (!need_id || !question || !reason) {
      return fail("invalid", "next_incomplete");
    }
    if (!request.inquiry.can_ask) {
      return fail("rejected", "formal_ask_when_can_ask_false");
    }
    const ssot = reportInformationNeedById(need_id);
    if (!ssot) return fail("rejected", `illegal_need_id:${need_id}`);
    if (ssot.ask_policy === "never") {
      return fail("rejected", `need_ask_policy_blocks:${need_id}`);
    }
    const catalog = catalogById(request).get(need_id);
    if (!catalog || catalog.formal_selection_eligible !== true) {
      return fail("rejected", `need_not_formal_selection_eligible:${need_id}`);
    }
    next = { need_id, question, reason };
  }

  const reply = typeof value.reply === "string" ? value.reply.trim() : "";
  if (reply.length < 8) return fail("invalid", "empty_reply");
  // Invalid input cannot authorize a question or supply replacement choices.
  // The classification, protection pair and no-write checks still run below.
  const reask = answer != null && INVALID_CLASSIFICATIONS.has(answer.classification);
  const suggestions = reask || (compat.answer_only && !request.init_only && value.next === null &&
    Array.isArray(value.suggestions) && value.suggestions.length === 0)
    ? [] : parseSuggestions(value.suggestions);
  if (!suggestions) return fail("invalid", "suggestions_invalid");

  const protectionRequired = sessionRequiresIntakeProtectionResolution(
    session,
    request.init_only,
  );
  let intake_protection: LightInterviewOutput["intake_protection"] = null;
  if (value.intake_protection == null) {
    if (protectionRequired) {
      return fail("invalid", "intake_protection_required");
    }
  } else {
    const protectionParsed = parseIntakeProtectionResolution(value.intake_protection);
    if (!protectionParsed.ok || !protectionParsed.value) {
      return fail(
        "invalid",
        protectionParsed.ok
          ? "intake_protection_invalid"
          : protectionParsed.reason,
      );
    }
    intake_protection = protectionParsed.value;
  }

  const catalogIds = catalogById(request);
  const need_opinions: LightInterviewOutput["need_opinions"] = [];
  const seenOpinionIds = new Set<string>();
  if (value.need_opinions != null) {
    if (!Array.isArray(value.need_opinions)) {
      return fail("invalid", "need_opinions_not_array");
    }
    for (const row of value.need_opinions) {
      if (!isPlainObject(row)) return fail("invalid", "need_opinion_not_object");
      const need_id = asTrimmed(row.need_id, 120);
      const status = asTrimmed(row.status, 40);
      const rationale = asTrimmed(row.rationale, 400);
      if (!need_id || !OPINION_STATUS_SET.has(status) || !rationale) {
        return fail("invalid", "need_opinion_incomplete");
      }
      if (!reportInformationNeedById(need_id)) {
        return fail("rejected", `illegal_need_id:${need_id}`);
      }
      if (!catalogIds.has(need_id)) {
        return fail("rejected", `need_opinion_outside_catalog:${need_id}`);
      }
      if (seenOpinionIds.has(need_id)) {
        return fail("rejected", `duplicate_need_opinion:${need_id}`);
      }
      seenOpinionIds.add(need_id);
      const opinion: LightInterviewOutput["need_opinions"][number] = {
        need_id,
        status: status as ReportNeedAssessmentItem["status"],
        rationale,
      };
      if (status === "conditional") {
        const condition =
          typeof row.condition === "string" ? row.condition.trim() : "";
        if (!condition) {
          return fail("invalid", `conditional_missing_condition:${need_id}`);
        }
        opinion.condition = condition;
      } else if (typeof row.condition === "string" && row.condition.trim()) {
        opinion.condition = row.condition.trim();
      }
      if (status === "already_sufficient") {
        const strictList = parseStrictAlreadySufficientAnchorList(
          row.evidence_anchors,
        );
        if (!strictList.ok) {
          return fail("rejected", `${strictList.reason}:${need_id}`);
        }
        const need = reportInformationNeedById(need_id);
        if (!need) return fail("rejected", `illegal_need_id:${need_id}`);
        const validated = validateAlreadySufficientAnchors({
          need,
          anchors: strictList.anchors,
          evidence: buildEvidenceAnchorContext(session.decision_context),
        });
        if (!validated.ok) {
          return fail("rejected", `${validated.reason}:${need_id}`);
        }
        for (const anchorId of validated.anchors) {
          const fact = (session.decision_context?.reality_facts ?? []).find(
            (item) => item.fact_id === anchorId,
          );
          if (markerCannotProveSufficiency(fact)) {
            return fail(
              "rejected",
              `already_sufficient_unverified_marker:${anchorId}`,
            );
          }
          if (factHasBeenCorrected(session.decision_context, anchorId)) {
            return fail(
              "rejected",
              `already_sufficient_corrected_fact:${anchorId}`,
            );
          }
        }
        opinion.evidence_anchors = [...validated.anchors];
      } else if (row.evidence_anchors != null) {
        if (!Array.isArray(row.evidence_anchors)) {
          return fail("invalid", "need_opinion_anchors_not_array");
        }
        const anchors: string[] = [];
        for (const item of row.evidence_anchors) {
          if (typeof item !== "string" || item.length === 0 || item.trim() !== item) {
            return fail("invalid", "need_opinion_anchor_invalid");
          }
          anchors.push(item);
        }
        if (anchors.length) opinion.evidence_anchors = anchors;
      }
      need_opinions.push(opinion);
    }
  }

  if (next) {
    const selectedOpinion = need_opinions.find((row) => row.need_id === next.need_id);
    if (selectedOpinion && ASK_BLOCKING_OPINION.has(selectedOpinion.status)) {
      return fail(
        "rejected",
        `selected_need_status_blocks_ask:${selectedOpinion.status}`,
      );
    }
  }

  if (!request.init_only && answer) {
    const consistency = validateOrdinaryTurnConsistency({
      answer,
      intake_protection,
      need_opinions,
      next,
      allowSpecialClassifications: compat.special_classifications === "allow",
    });
    if (consistency) return consistency;
  }

  let volunteered_evidence: LightInterviewVolunteeredEvidenceItem[] | undefined;
  if (value.volunteered_evidence != null) {
    const parsedVolunteered = parseLightInterviewVolunteeredEvidence(
      value.volunteered_evidence,
      request.current_message.text,
    );
    if (!parsedVolunteered.ok) {
      return fail(parsedVolunteered.status, parsedVolunteered.reason);
    }
    volunteered_evidence = parsedVolunteered.items;
  }

  return {
    ok: true,
    output: {
      answer,
      understanding,
      next,
      reply,
      suggestions,
      intake_protection,
      need_opinions,
      ...(volunteered_evidence ? { volunteered_evidence } : {}),
    },
  };
}

function carryAssessmentItems(
  session: POJUSessionState,
  understanding: UnderstandingState,
): ReportNeedAssessmentItem[] {
  const dc = session.decision_context;
  if (!dc) return [];
  const carried = carryForwardDerivedJudgments({
    previous: understanding,
    context_id: dc.context_id,
    context_version: dc.version,
    blueprint_version: session.decision_blueprint?.blueprint_version ?? -1,
  });
  return [...(carried.report_need_assessment?.items ?? [])];
}

function upsertAssessment(
  items: ReportNeedAssessmentItem[],
  next: ReportNeedAssessmentItem,
): ReportNeedAssessmentItem[] {
  const out = items.filter((row) => row.need_id !== next.need_id);
  out.push(next);
  return out;
}

export function adaptLightInterviewOutput(input: {
  parsed: LightInterviewOutput;
  request: LightInterviewRequest;
  session: POJUSessionState;
  understanding: UnderstandingState;
  allow_dedicated_session?: boolean;
}): LightInterviewAdaptResult {
  if (input.allow_dedicated_session !== true) {
    const unsupported = detectUnsupportedSession(input.session);
    if (unsupported) return unsupported;
  }

  let assessment = carryAssessmentItems(input.session, input.understanding);
  for (const opinion of input.parsed.need_opinions) {
    const item: ReportNeedAssessmentItem = {
      need_id: opinion.need_id,
      status: opinion.status,
      rationale: opinion.rationale,
    };
    if (opinion.condition) item.condition = opinion.condition;
    if (opinion.evidence_anchors?.length) {
      item.evidence_anchors = [...opinion.evidence_anchors];
    }
    assessment = upsertAssessment(assessment, item);
  }
  if (input.parsed.next) {
    const selectedOpinion = input.parsed.need_opinions.find(
      (row) => row.need_id === input.parsed.next?.need_id,
    );
    if (selectedOpinion && ASK_BLOCKING_OPINION.has(selectedOpinion.status)) {
      return fail(
        "rejected",
        `selected_need_status_blocks_ask:${selectedOpinion.status}`,
      );
    }
  }

  const carried = input.session.decision_context
    ? carryForwardDerivedJudgments({
        previous: input.understanding,
        context_id: input.session.decision_context.context_id,
        context_version: input.session.decision_context.version,
        blueprint_version: input.session.decision_blueprint?.blueprint_version ?? -1,
      })
    : {};
  const previousPath = carried.investigation_path;
  const selected = input.parsed.next?.need_id ?? null;
  const deferred = [...(previousPath?.deferred_need_ids ?? [])];
  const notRelevant = [...(previousPath?.not_relevant_need_ids ?? [])];
  const alreadySufficient = [...(previousPath?.already_sufficient_need_ids ?? [])];
  const insufficient = [...(previousPath?.insufficient_evidence_need_ids ?? [])];
  const dropNeed = (ids: string[], needId: string) => {
    const index = ids.indexOf(needId);
    if (index >= 0) ids.splice(index, 1);
  };
  for (const opinion of input.parsed.need_opinions) {
    dropNeed(deferred, opinion.need_id);
    dropNeed(notRelevant, opinion.need_id);
    dropNeed(alreadySufficient, opinion.need_id);
    dropNeed(insufficient, opinion.need_id);
    if (opinion.status === "relevant_later") deferred.push(opinion.need_id);
    if (opinion.status === "not_relevant") notRelevant.push(opinion.need_id);
    if (opinion.status === "already_sufficient") {
      alreadySufficient.push(opinion.need_id);
    }
    if (opinion.status === "insufficient_evidence") {
      insufficient.push(opinion.need_id);
    }
  }

  const extracted_items = (input.parsed.answer?.changes ?? []).map((change) => ({
    text: (change.text ?? change.source_quote).trim(),
    semantic_kind: change.kind,
    role_hint: null,
    role_code_hint: change.role_code_hint,
    certainty: change.certainty,
    source_quote: change.source_quote,
    source_start: change.source_start ?? null,
    source_end: change.source_end ?? null,
    constraint_category: change.constraint_category ?? null,
    rigidity: change.rigidity ?? null,
  }));

  const primary: Record<string, unknown> = {
    answer_interpretation: input.request.init_only
      ? null
      : input.parsed.answer
        ? {
            classification: input.parsed.answer.classification,
            extracted_items,
            unresolved_aspects: [...(input.parsed.answer.unresolved_aspects ?? [])],
            explanation: input.parsed.understanding,
            goal_change_target_quote: null,
          }
        : null,
    understanding: {
      current_understanding_narrative: input.parsed.understanding,
      understood_labels: [],
      need_to_understand: [],
    },
    report_need_assessment: assessment,
    investigation_path: {
      current_focus: previousPath?.current_focus ?? "",
      selected_need_id: selected,
      formal_question: input.parsed.next?.question ?? null,
      selection_reason: input.parsed.next?.reason ?? "",
      deferred_need_ids: deferred,
      not_relevant_need_ids: notRelevant,
      already_sufficient_need_ids: alreadySufficient,
      insufficient_evidence_need_ids: insufficient,
      topic_reassessment_required: false,
      next_focus_hints: [],
      topic_hypothesis: null,
    },
    question_preferences: [],
    response: {
      response_text: input.parsed.reply,
      suggested_replies: input.parsed.suggestions,
    },
    pending_control_resolution: null,
    pending_answer_resolution: null,
    intake_protection_resolution: input.request.init_only
      ? null
      : input.parsed.intake_protection,
    conflict_clarification_resolution: null,
  };

  return { ok: true, primary };
}

export function resolveLightInterviewCurrentMessageId(
  session: POJUSessionState,
  sourceTurnId: string,
): string | null {
  if (!sourceTurnId) return null;
  const messages = session.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message || message.role !== "user") continue;
    if (message.client_id === sourceTurnId) return sourceTurnId;
  }
  return null;
}

export function lightInterviewHistoryContainsText(
  request: LightInterviewRequest,
  text: string,
): boolean {
  if (!text) return false;
  if (request.current_message.text.includes(text)) return true;
  return request.history.some((row) => row.text.includes(text));
}

export function lightInterviewRequestJson(request: LightInterviewRequest): string {
  return JSON.stringify(request);
}

/** Provenance helper kept for tests that stamp synthetic history rows. */
export function lightInterviewSourceForMessage(
  session: POJUSessionState,
  clientId: string,
): string | null {
  const message = (session.messages ?? []).find((row) => row.client_id === clientId);
  if (!message) return null;
  return resolveMessageProvenance(message).kind;
}

/**
 * Explicit B2 offline entry. B1 callers keep `buildLightInterviewRequest` /
 * `parseLightInterviewOutput` / `adaptLightInterviewOutput`. Dedicated flows
 * stay unsupported on those B1 exports.
 */
export async function loadLightInterviewSpecialOfflineEntry(): Promise<
  typeof import("./light-interview-special")
> {
  return import("./light-interview-special");
}
