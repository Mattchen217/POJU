/**
 * DI21 R3-D1-FIX2 — light-interview evidence projection and volunteered binding.
 *
 * Helpers for the D1 candidate path only. Production default
 * interpretation still writes the full raw statement. This module never
 * invents locators, never falls back to the whole utterance, and never
 * grants model-proposed write authority.
 */

import { reaggregateDirsIntake } from "@/lib/poju/decision-context/dir-aggregator-intake";
import { buildRealityFact } from "@/lib/poju/decision-context/fact-combination";
import type { Constraint, RealityFact } from "@/lib/poju/decision-context/types";
import type { POJUSessionState } from "@/lib/poju/types";
import {
  FACT_STATEMENT_MAX_CHARS,
  correctablePriorAnswers,
  locateSourceQuote,
  type CorrectablePriorAnswer,
} from "./answer-interpretation";
import { resolveDdrIdsForDir } from "./blueprint";
import { evaluatePrimaryNeedStructuralEligibility } from "./report-need-primary-contract";
import {
  REPORT_INFORMATION_NEEDS,
  reportInformationNeedById,
} from "./report-information-needs.v1";
import { refreshDecisionUnderstanding } from "./understanding-state";
import type {
  AnswerEvent,
  AnswerSourceRecord,
  AnswerVolunteeredBinding,
  ProposedWrite,
  ProposedWriteProvenance,
  UnresolvedAnswerItem,
} from "./types";

const ROLE_CODE_RE = /^v1\/dir\/([^/]+)\/role\/([^/]+)$/;
const CONSTRAINT_CATEGORIES = new Set([
  "time",
  "financial",
  "responsibility",
  "reversibility",
  "exit_cost",
  "unacceptable_outcome",
]);
const VOLUNTEERED_OPEN_CLASSIFICATIONS = new Set(["clear_answer", "supplement"]);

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

export type LightInterviewVolunteeredParseResult =
  | { ok: true; items: LightInterviewVolunteeredEvidenceItem[] }
  | { ok: false; status: "invalid" | "rejected" | "unsupported"; reason: string };

export type AuthorizedVolunteeredEvidence = {
  item: LightInterviewVolunteeredEvidenceItem;
  need_id: string;
  dir_id: string;
  role_code: string;
  ddr_ids: string[];
  extracted_index: number;
  start: number;
  end: number;
  quote: string;
};

export type GroundedFragment = {
  start: number;
  end: number;
  quote: string;
};

export type LightInterviewGroundedProjection = {
  event: AnswerEvent;
  rejected: Array<{
    kind: ProposedWrite["kind"];
    role: string;
    dir_id: string;
    reason: string;
  }>;
};

function rangesOverlap(
  leftStart: number,
  leftEnd: number,
  rightStart: number,
  rightEnd: number,
): boolean {
  return leftStart < rightEnd && rightStart < leftEnd;
}

function fragmentKey(fragment: GroundedFragment): string {
  return `${fragment.start}:${fragment.end}:${fragment.quote}`;
}

function locatorFromProvenance(
  row: ProposedWriteProvenance,
  rawUserStatement: string,
  sourceTurnId: string,
): GroundedFragment | { reason: string } {
  if (row.source_turn_id !== sourceTurnId) return { reason: "source_turn_id_mismatch" };
  if (row.statement_basis !== "raw_user_statement") {
    return { reason: "statement_basis_not_raw_user_statement" };
  }
  if (row.located_start == null || row.located_end == null || row.source_quote == null) {
    return { reason: "missing_locator" };
  }
  const start = row.located_start;
  const end = row.located_end;
  if (!Number.isInteger(start) || !Number.isInteger(end)) {
    return { reason: "locator_not_integer" };
  }
  if (start < 0 || end > rawUserStatement.length || start >= end) {
    return { reason: "locator_out_of_range" };
  }
  const slice = rawUserStatement.slice(start, end);
  if (slice !== row.source_quote) return { reason: "locator_quote_mismatch" };
  if (slice.length === 0) return { reason: "empty_fragment" };
  if (slice.length > FACT_STATEMENT_MAX_CHARS) {
    return { reason: "fragment_exceeds_fact_limit" };
  }
  return { start, end, quote: slice };
}

function unresolvedRanges(
  items: readonly UnresolvedAnswerItem[],
  rawUserStatement: string,
): Array<{ start: number; end: number }> | { reason: string } {
  const ranges: Array<{ start: number; end: number }> = [];
  for (const item of items) {
    if (item.located_start == null || item.located_end == null) {
      if (item.source_quote) return { reason: "unresolved_missing_locator" };
      continue;
    }
    if (
      !Number.isInteger(item.located_start) ||
      !Number.isInteger(item.located_end) ||
      item.located_start < 0 ||
      item.located_end > rawUserStatement.length ||
      item.located_start >= item.located_end
    ) {
      return { reason: "unresolved_locator_invalid" };
    }
    const slice = rawUserStatement.slice(item.located_start, item.located_end);
    if (item.source_quote && slice !== item.source_quote) {
      return { reason: "unresolved_locator_quote_mismatch" };
    }
    ranges.push({ start: item.located_start, end: item.located_end });
  }
  return ranges;
}

function fragmentMixesUnauthorizedContent(
  fragment: GroundedFragment,
  blocked: ReadonlyArray<{ start: number; end: number }>,
): boolean {
  return blocked.some((range) =>
    rangesOverlap(fragment.start, fragment.end, range.start, range.end),
  );
}

/**
 * Project D1 candidate writes onto authorized, exactly located user fragments.
 * ASR.raw_user_statement and AnswerEvent.raw_text stay the full utterance.
 * Fact/Constraint.statement becomes the located fragment, never model text.
 */
export function projectLightInterviewGroundedWrites(
  event: AnswerEvent,
  rawUserStatement?: string,
): AnswerEvent {
  return projectLightInterviewGroundedWritesDetailed(event, rawUserStatement).event;
}

export function projectLightInterviewGroundedWritesDetailed(
  event: AnswerEvent,
  rawUserStatement?: string,
): LightInterviewGroundedProjection {
  const raw = (rawUserStatement ?? event.raw_text).trim();
  const sourceTurnId = event.client_turn_id;
  const rejected: LightInterviewGroundedProjection["rejected"] = [];
  const notes = [...event.notes];
  const keepBoundary =
    event.classification === "unknown" || event.classification === "declined";
  if (keepBoundary) {
    return { event, rejected };
  }

  const blocked = unresolvedRanges(event.unresolved_items, raw);
  if ("reason" in blocked) {
    notes.push(`light_interview_grounded_reject:${blocked.reason}`);
    return {
      event: {
        ...event,
        proposed_writes: event.proposed_writes.filter(
          (row) => row.status === "unknown" || row.status === "declined",
        ),
        notes: notes.slice(0, 40),
      },
      rejected: event.proposed_writes
        .filter((row) => row.status !== "unknown" && row.status !== "declined")
        .map((row) => ({
          kind: row.kind,
          role: row.fact_roles[0] ?? "",
          dir_id: row.related_dir_ids[0] ?? "",
          reason: blocked.reason,
        })),
    };
  }

  const nextWrites: ProposedWrite[] = [];
  const acceptedFragments: GroundedFragment[] = [];

  for (const write of event.proposed_writes) {
    if (write.status === "unknown" || write.status === "declined") {
      nextWrites.push(write);
      continue;
    }
    if (write.kind !== "reality_fact" && write.kind !== "constraint") {
      nextWrites.push(write);
      continue;
    }
    const provenances = write.provenance ?? [];
    if (provenances.length === 0) {
      const reason = "missing_provenance";
      rejected.push({
        kind: write.kind,
        role: write.fact_roles[0] ?? "",
        dir_id: write.related_dir_ids[0] ?? "",
        reason,
      });
      notes.push(`light_interview_grounded_reject:${reason}`);
      continue;
    }

    const fragments: GroundedFragment[] = [];
    const seen = new Set<string>();
    let locateFailed: string | null = null;
    for (const row of provenances) {
      const located = locatorFromProvenance(row, raw, sourceTurnId);
      if ("reason" in located) {
        locateFailed = located.reason;
        break;
      }
      const key = fragmentKey(located);
      if (seen.has(key)) continue;
      seen.add(key);
      fragments.push(located);
    }
    if (locateFailed || fragments.length === 0) {
      const reason = locateFailed ?? "no_safe_fragment";
      rejected.push({
        kind: write.kind,
        role: write.fact_roles[0] ?? "",
        dir_id: write.related_dir_ids[0] ?? "",
        reason,
      });
      notes.push(`light_interview_grounded_reject:${reason}`);
      continue;
    }

    let unsafe: string | null = null;
    for (let i = 0; i < fragments.length; i += 1) {
      const fragment = fragments[i]!;
      if (fragment.quote === raw && (blocked.length > 0 || raw !== fragment.quote)) {
        unsafe = "fragment_falls_back_to_full_utterance";
        break;
      }
      if (fragment.quote === raw && event.unresolved_items.length > 0) {
        unsafe = "fragment_falls_back_to_full_utterance";
        break;
      }
      if (fragmentMixesUnauthorizedContent(fragment, blocked)) {
        unsafe = "fragment_mixes_unauthorized_or_unresolved";
        break;
      }
      for (let j = i + 1; j < fragments.length; j += 1) {
        const other = fragments[j]!;
        if (rangesOverlap(fragment.start, fragment.end, other.start, other.end)) {
          unsafe = "same_role_fragments_overlap";
          break;
        }
      }
      if (unsafe) break;
      for (const prior of acceptedFragments) {
        if (
          rangesOverlap(fragment.start, fragment.end, prior.start, prior.end) &&
          fragment.quote !== prior.quote
        ) {
          unsafe = "cross_role_fragment_overlap";
          break;
        }
      }
      if (unsafe) break;
    }
    if (unsafe) {
      rejected.push({
        kind: write.kind,
        role: write.fact_roles[0] ?? "",
        dir_id: write.related_dir_ids[0] ?? "",
        reason: unsafe,
      });
      notes.push(`light_interview_grounded_reject:${unsafe}`);
      continue;
    }

    for (const fragment of fragments) {
      const matching = provenances.filter(
        (row) =>
          row.located_start === fragment.start &&
          row.located_end === fragment.end &&
          row.source_quote === fragment.quote,
      );
      nextWrites.push({
        ...write,
        statement: fragment.quote,
        provenance: matching.length > 0 ? matching : write.provenance,
      });
      acceptedFragments.push(fragment);
    }
  }

  return {
    event: {
      ...event,
      raw_text: event.raw_text,
      proposed_writes: nextWrites,
      notes: notes.slice(0, 40),
    },
    rejected,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function bareRole(roleCode: string): string {
  const match = ROLE_CODE_RE.exec(roleCode.trim());
  return match?.[2] ?? roleCode.trim();
}

function fullRoleCode(dirId: string, role: string): string {
  return `v1/dir/${dirId}/role/${role}`;
}

function currentFactsForRole(
  session: POJUSessionState,
  dirId: string,
  role: string,
): RealityFact[] {
  return (session.decision_context?.reality_facts ?? []).filter(
    (row) =>
      (row.related_dir_ids ?? []).includes(dirId) &&
      (row.fact_roles ?? []).includes(role) &&
      row.status !== "unknown" &&
      row.status !== "declined",
  );
}

function currentConstraintsForDir(
  session: POJUSessionState,
  dirId: string,
): Constraint[] {
  return (session.decision_context?.constraints ?? []).filter(
    (row) =>
      (row.related_dir_ids ?? []).includes(dirId) &&
      row.status !== "unknown" &&
      row.status !== "declined",
  );
}

export function parseLightInterviewVolunteeredEvidence(
  raw: unknown,
  currentText: string,
): LightInterviewVolunteeredParseResult {
  if (!Array.isArray(raw)) {
    return { ok: false, status: "invalid", reason: "volunteered_evidence_not_array" };
  }
  const statement = currentText.trim();
  const items: LightInterviewVolunteeredEvidenceItem[] = [];
  for (const row of raw) {
    if (!isPlainObject(row)) {
      return { ok: false, status: "invalid", reason: "volunteered_evidence_item_invalid" };
    }
    const need_id = typeof row.need_id === "string" ? row.need_id.trim() : "";
    const role_code = typeof row.role_code === "string" ? row.role_code.trim() : "";
    const kind = typeof row.kind === "string" ? row.kind.trim() : "";
    const source_quote = typeof row.source_quote === "string" ? row.source_quote : "";
    const certainty = typeof row.certainty === "string" ? row.certainty.trim() : "";
    if (!need_id || !role_code || !source_quote) {
      return { ok: false, status: "invalid", reason: "volunteered_evidence_incomplete" };
    }
    if (kind !== "reality_fact" && kind !== "constraint") {
      return { ok: false, status: "invalid", reason: "volunteered_evidence_kind_invalid" };
    }
    if (certainty !== "explicit" && certainty !== "estimated") {
      return { ok: false, status: "invalid", reason: "volunteered_evidence_certainty_invalid" };
    }
    if (!Number.isInteger(row.source_start) || !Number.isInteger(row.source_end)) {
      return { ok: false, status: "invalid", reason: "volunteered_evidence_locator_required" };
    }
    const located = locateSourceQuote(source_quote, statement, {
      source_start: row.source_start as number,
      source_end: row.source_end as number,
    });
    if (!located.ok) {
      return {
        ok: false,
        status: "invalid",
        reason: `volunteered_evidence_locator_${located.reason}`,
      };
    }
    if (located.text.length > FACT_STATEMENT_MAX_CHARS) {
      return { ok: false, status: "unsupported", reason: "volunteered_evidence_exceeds_fact_limit" };
    }
    const item: LightInterviewVolunteeredEvidenceItem = {
      need_id,
      role_code,
      kind,
      source_quote: located.text,
      source_start: located.start,
      source_end: located.end,
      certainty,
    };
    if (kind === "constraint") {
      const category =
        typeof row.constraint_category === "string" ? row.constraint_category.trim() : "";
      const rigidity = typeof row.rigidity === "string" ? row.rigidity.trim() : "";
      if (!CONSTRAINT_CATEGORIES.has(category) || (rigidity !== "hard" && rigidity !== "soft")) {
        return { ok: false, status: "invalid", reason: "volunteered_evidence_constraint_incomplete" };
      }
      item.constraint_category = category;
      item.rigidity = rigidity as "hard" | "soft";
    }
    items.push(item);
  }
  return { ok: true, items };
}

export type LightInterviewVolunteeredBindingCheck =
  | { ok: true }
  | { ok: false; reason: string };

function uniqueRealUserMessage(
  session: POJUSessionState,
  sourceTurnId: string,
): { ok: true; content: string } | { ok: false; reason: string } {
  const matches = (session.messages ?? []).filter(
    (row) => row.role === "user" && row.client_id === sourceTurnId,
  );
  if (matches.length === 0) return { ok: false, reason: "user_message_missing" };
  if (matches.length !== 1) return { ok: false, reason: "user_message_not_unique" };
  const message = matches[0]!;
  if (message.is_rejected === true) return { ok: false, reason: "opening_or_source_rejected" };
  const content = message.content.trim();
  if (!content) return { ok: false, reason: "user_message_empty" };
  return { ok: true, content };
}

function uniqueAnswerSource(
  session: POJUSessionState,
  sourceTurnId: string,
):
  | { ok: true; record: AnswerSourceRecord }
  | { ok: false; reason: string } {
  const matches = (session.intake_answer_sources ?? []).filter(
    (row) => row.source_turn_id === sourceTurnId,
  );
  if (matches.length === 0) return { ok: false, reason: "asr_missing" };
  if (matches.length !== 1) return { ok: false, reason: "asr_not_unique" };
  return { ok: true, record: matches[0]! };
}

function volunteeredBindingsEqual(
  left: readonly AnswerVolunteeredBinding[],
  right: readonly AnswerVolunteeredBinding[],
): boolean {
  if (left.length !== right.length) return false;
  return left.every((row, index) => {
    const other = right[index]!;
    return (
      row.origin === other.origin &&
      row.need_id === other.need_id &&
      row.dir_id === other.dir_id &&
      row.role_code === other.role_code &&
      row.source_turn_id === other.source_turn_id &&
      row.source_start === other.source_start &&
      row.source_end === other.source_end &&
      row.source_quote === other.source_quote &&
      row.extracted_index === other.extracted_index &&
      row.ddr_ids.length === other.ddr_ids.length &&
      row.ddr_ids.every((id, ddrIndex) => id === other.ddr_ids[ddrIndex])
    );
  });
}

/**
 * Shared D1 volunteered-evidence proof. Used by writes, confirmability, and
 * historical correction. Ordinary B2 authorization is not rewritten here.
 */
export function validateLightInterviewVolunteeredBinding(input: {
  session: POJUSessionState;
  binding: AnswerVolunteeredBinding;
  fact?: RealityFact | null;
  constraint?: Constraint | null;
  rejected_opening_turn_ids?: readonly string[];
}): LightInterviewVolunteeredBindingCheck {
  const sourceTurnId = input.binding.source_turn_id.trim();
  if (!sourceTurnId) return { ok: false, reason: "source_turn_id_missing" };
  const user = uniqueRealUserMessage(input.session, sourceTurnId);
  if (!user.ok) return user;
  const asr = uniqueAnswerSource(input.session, sourceTurnId);
  if (!asr.ok) return asr;
  const record = asr.record;
  if (record.raw_user_statement.trim() !== user.content) {
    return { ok: false, reason: "asr_raw_mismatch" };
  }
  if (input.binding.origin === "opening") {
    if (record.turn_kind !== "opening") return { ok: false, reason: "opening_turn_kind_mismatch" };
    if (
      record.sent_question_id.trim() !== "" ||
      record.sent_question_text.trim() !== "" ||
      record.authorized_role_codes.length > 0
    ) {
      return { ok: false, reason: "opening_authorization_forged" };
    }
    const rejected = new Set(
      (input.rejected_opening_turn_ids ?? []).map((id) => id.trim()).filter(Boolean),
    );
    if (rejected.has(sourceTurnId)) {
      return { ok: false, reason: "opening_source_rejected" };
    }
  } else if (input.binding.origin === "ordinary_volunteered") {
    if (record.turn_kind !== "ordinary_answer") {
      return { ok: false, reason: "ordinary_turn_kind_mismatch" };
    }
  } else {
    return { ok: false, reason: "volunteered_origin_invalid" };
  }
  const need = reportInformationNeedById(input.binding.need_id);
  if (!need) return { ok: false, reason: "need_not_in_ssot" };
  if (need.source_kind !== "decision_context") {
    return { ok: false, reason: "need_source_kind_not_decision_context" };
  }
  if (need.ask_policy !== "ask_if_material") {
    return { ok: false, reason: "need_ask_policy_not_ask_if_material" };
  }
  const requestedRole = bareRole(input.binding.role_code);
  const mapping = need.fact_role_refs.find((row) => row.fact_role === requestedRole);
  if (!mapping) return { ok: false, reason: "need_dir_role_mapping_mismatch" };
  if (mapping.dir_id !== input.binding.dir_id) {
    return { ok: false, reason: "need_dir_role_mapping_mismatch" };
  }
  if (!need.dir_ids.includes(mapping.dir_id)) {
    return { ok: false, reason: "need_dir_role_mapping_mismatch" };
  }
  const expectedDdr = resolveDdrIdsForDir(mapping.dir_id, input.session.decision_blueprint);
  if (
    expectedDdr.length !== input.binding.ddr_ids.length ||
    expectedDdr.some((id, index) => id !== input.binding.ddr_ids[index])
  ) {
    return { ok: false, reason: "ddr_mismatch" };
  }
  const start = input.binding.source_start;
  const end = input.binding.source_end;
  if (!Number.isInteger(start) || !Number.isInteger(end)) {
    return { ok: false, reason: "locator_not_integer" };
  }
  const raw = record.raw_user_statement;
  if (start < 0 || end > raw.length || start >= end) {
    return { ok: false, reason: "locator_out_of_range" };
  }
  if (raw.slice(start, end) !== input.binding.source_quote) {
    return { ok: false, reason: "locator_quote_mismatch" };
  }
  const matchingBindings = (record.volunteered_bindings ?? []).filter(
    (row) =>
      row.origin === input.binding.origin &&
      row.need_id === input.binding.need_id &&
      row.dir_id === input.binding.dir_id &&
      row.role_code === requestedRole &&
      row.source_turn_id === sourceTurnId &&
      row.source_start === start &&
      row.source_end === end &&
      row.source_quote === input.binding.source_quote,
  );
  if ((record.volunteered_bindings ?? []).length > 0 && matchingBindings.length !== 1) {
    return { ok: false, reason: "binding_not_unique" };
  }
  if (input.fact) {
    if (input.fact.source_turn_id !== sourceTurnId) {
      return { ok: false, reason: "fact_source_mismatch" };
    }
    if (input.fact.statement !== input.binding.source_quote) {
      return { ok: false, reason: "fact_statement_mismatch" };
    }
    if (!(input.fact.related_dir_ids ?? []).includes(input.binding.dir_id)) {
      return { ok: false, reason: "fact_dir_mismatch" };
    }
    if (!(input.fact.fact_roles ?? []).includes(requestedRole)) {
      return { ok: false, reason: "fact_role_mismatch" };
    }
    const uniqueFacts = (input.session.decision_context?.reality_facts ?? []).filter(
      (row) =>
        row.source_turn_id === sourceTurnId &&
        row.statement === input.binding.source_quote &&
        (row.related_dir_ids ?? []).includes(input.binding.dir_id) &&
        (row.fact_roles ?? []).includes(requestedRole),
    );
    if (uniqueFacts.length !== 1 || uniqueFacts[0]?.fact_id !== input.fact.fact_id) {
      return { ok: false, reason: "fact_identity_not_unique" };
    }
  }
  if (input.constraint) {
    if (input.constraint.source_turn_id !== sourceTurnId) {
      return { ok: false, reason: "constraint_source_mismatch" };
    }
    if (input.constraint.statement !== input.binding.source_quote) {
      return { ok: false, reason: "constraint_statement_mismatch" };
    }
    if (!(input.constraint.related_dir_ids ?? []).includes(input.binding.dir_id)) {
      return { ok: false, reason: "constraint_dir_mismatch" };
    }
    const uniqueConstraints = (input.session.decision_context?.constraints ?? []).filter(
      (row) =>
        row.source_turn_id === sourceTurnId &&
        row.statement === input.binding.source_quote &&
        (row.related_dir_ids ?? []).includes(input.binding.dir_id),
    );
    if (
      uniqueConstraints.length !== 1 ||
      uniqueConstraints[0]?.constraint_id !== input.constraint.constraint_id
    ) {
      return { ok: false, reason: "constraint_identity_not_unique" };
    }
  }
  return { ok: true };
}

export function isGenuineOpeningDecisionQuestionSeed(
  session: POJUSessionState,
  fact: RealityFact,
): boolean {
  const dc = session.decision_context;
  if (!dc) return false;
  if (fact.fact_id !== `fact_dq_${dc.context_id}`) return false;
  if (fact.source_stage !== "opening") return false;
  const roles = fact.fact_roles ?? [];
  const dirs = fact.related_dir_ids ?? [];
  if (roles.length !== 1 || roles[0] !== "decision_question") return false;
  if (dirs.length !== 1 || dirs[0] !== "DIR-DEF-QUESTION") return false;
  const source = fact.source_turn_id?.trim() ?? "";
  if (!source) return false;
  const user = uniqueRealUserMessage(session, source);
  if (!user.ok) return false;
  const acceptedOpening =
    session.original_question?.trim() ||
    dc.definition.decision_question?.trim() ||
    "";
  if (!acceptedOpening) return false;
  if (user.content !== acceptedOpening && user.content.slice(0, 500) !== acceptedOpening.slice(0, 500)) {
    return false;
  }
  const openingSources = (session.intake_answer_sources ?? []).filter(
    (row) => row.turn_kind === "opening",
  );
  if (openingSources.length > 1) return false;
  const record = (session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === source,
  );
  if (record && record.turn_kind !== "opening") return false;
  if (openingSources.length === 1 && openingSources[0]!.source_turn_id !== source) {
    return false;
  }
  if (record && record.raw_user_statement.trim() !== user.content) return false;
  const expected = (
    dc.definition.decision_question?.trim() ||
    session.original_question?.trim() ||
    user.content
  ).slice(0, 500);
  return fact.statement === expected;
}

function factHasBeenCorrectedInSession(
  session: POJUSessionState,
  factId: string,
): boolean {
  return (session.decision_context?.reality_facts ?? []).some((row) =>
    (row.corrects_fact_ids ?? []).includes(factId),
  );
}

function bareCorrectionRole(role: string): string {
  const match = ROLE_CODE_RE.exec(role);
  return match?.[2] ?? role;
}

function factHasCorrectionRole(fact: RealityFact, dirId: string, role: string): boolean {
  const bare = bareCorrectionRole(role);
  const roles = fact.fact_roles ?? [];
  return (
    (fact.related_dir_ids ?? []).includes(dirId) &&
    (roles.includes(bare) || roles.includes(fullRoleCode(dirId, bare)))
  );
}

function d1HistoricalFactHasEffectiveEvidence(input: {
  session: POJUSessionState;
  fact: RealityFact;
  dir_id: string;
  role: string;
  seen: Set<string>;
}): boolean {
  const binding = findValidatedVolunteeredBinding({
    session: input.session,
    source_turn_id: input.fact.source_turn_id ?? "",
    dir_id: input.dir_id,
    role: bareCorrectionRole(input.role),
    statement: input.fact.statement,
    fact: input.fact,
  });
  if (binding) return true;
  const source = (input.session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === input.fact.source_turn_id,
  );
  if (
    source?.authorized_role_codes.includes(
      fullRoleCode(input.dir_id, bareCorrectionRole(input.role)),
    )
  ) {
    return true;
  }
  return validateLightInterviewD1CorrectionInheritance({
    session: input.session,
    fact: input.fact,
    dir_id: input.dir_id,
    role: input.role,
    seen: input.seen,
  }).ok;
}

/**
 * D1-only proof that a correction replacement may inherit the historical
 * target's evidence qualification. Default B2/C callers never use this.
 */
export function validateLightInterviewD1CorrectionInheritance(input: {
  session: POJUSessionState;
  fact: RealityFact;
  dir_id: string;
  role: string;
  seen?: Set<string>;
}): { ok: true; target_fact_id: string } | { ok: false; reason: string } {
  const seen = input.seen ?? new Set<string>();
  const role = bareCorrectionRole(input.role);
  if (seen.has(input.fact.fact_id)) {
    return { ok: false, reason: "correction_inheritance_cycle" };
  }
  seen.add(input.fact.fact_id);
  const currentMatches = (input.session.decision_context?.reality_facts ?? []).filter(
    (row) => row.fact_id === input.fact.fact_id,
  );
  if (currentMatches.length !== 1) {
    return { ok: false, reason: "correction_fact_not_unique" };
  }
  const corrects = input.fact.corrects_fact_ids ?? [];
  if (corrects.length !== 1) {
    return { ok: false, reason: "correction_target_not_unique" };
  }
  const targetId = corrects[0]!.trim();
  if (!targetId || targetId === input.fact.fact_id) {
    return { ok: false, reason: "correction_target_not_independent" };
  }
  if (seen.has(targetId)) {
    return { ok: false, reason: "correction_inheritance_cycle" };
  }
  if (!factHasCorrectionRole(input.fact, input.dir_id, role)) {
    return { ok: false, reason: "correction_role_mismatch" };
  }
  const correctors = (input.session.decision_context?.reality_facts ?? []).filter((row) =>
    (row.corrects_fact_ids ?? []).includes(targetId),
  );
  if (correctors.length !== 1 || correctors[0]!.fact_id !== input.fact.fact_id) {
    return { ok: false, reason: "correction_target_not_unique" };
  }
  const sourceTurnId = input.fact.source_turn_id?.trim() ?? "";
  if (!sourceTurnId) return { ok: false, reason: "source_turn_id_missing" };
  const user = uniqueRealUserMessage(input.session, sourceTurnId);
  if (!user.ok) return user;
  const asr = uniqueAnswerSource(input.session, sourceTurnId);
  if (!asr.ok) return asr;
  if (asr.record.raw_user_statement.trim() !== user.content) {
    return { ok: false, reason: "asr_raw_mismatch" };
  }
  if (asr.record.interpretation?.classification !== "correction") {
    return { ok: false, reason: "classification_not_correction" };
  }
  const writes = (asr.record.interpretation.writes ?? []).filter(
    (write) =>
      write.kind === "reality_fact" &&
      write.dir_id === input.dir_id &&
      bareCorrectionRole(write.fact_role) === role &&
      write.verification_level === input.fact.verification_level &&
      write.corrects_fact_ids.length === 1 &&
      write.corrects_fact_ids[0] === targetId,
  );
  if (writes.length !== 1) {
    return { ok: false, reason: "correction_audit_write_mismatch" };
  }
  const write = writes[0]!;
  const locators = write.locators.filter(
    (locator) =>
      locator.source_turn_id === sourceTurnId &&
      locator.statement_basis === "raw_user_statement" &&
      locator.source_quote === input.fact.statement &&
      Number.isInteger(locator.located_start) &&
      Number.isInteger(locator.located_end),
  );
  if (locators.length !== 1) {
    return { ok: false, reason: "correction_locator_mismatch" };
  }
  const locator = locators[0]!;
  const start = locator.located_start!;
  const end = locator.located_end!;
  const raw = asr.record.raw_user_statement;
  if (
    start < 0 ||
    end > raw.length ||
    start >= end ||
    raw.slice(start, end) !== input.fact.statement
  ) {
    return { ok: false, reason: "correction_locator_mismatch" };
  }
  const target = (input.session.decision_context?.reality_facts ?? []).find(
    (row) => row.fact_id === targetId,
  );
  if (!target) return { ok: false, reason: "correction_target_missing" };
  if (target.fact_id === input.fact.fact_id) {
    return { ok: false, reason: "correction_target_not_independent" };
  }
  if (!factHasCorrectionRole(target, input.dir_id, role)) {
    return { ok: false, reason: "correction_role_mismatch" };
  }
  if (
    !d1HistoricalFactHasEffectiveEvidence({
      session: input.session,
      fact: target,
      dir_id: input.dir_id,
      role: input.role,
      seen,
    })
  ) {
    return { ok: false, reason: "correction_historical_evidence_invalid" };
  }
  return { ok: true, target_fact_id: targetId };
}

export function volunteeredFactLooksLikeD1Evidence(
  session: POJUSessionState,
  fact: RealityFact,
): boolean {
  const source = fact.source_turn_id?.trim() ?? "";
  if (!source) return false;
  const record = (session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === source,
  );
  if ((record?.volunteered_bindings ?? []).some((binding) => binding.source_quote === fact.statement)) {
    return true;
  }
  // Only the real bootstrap seed may skip D1 validation. Bound volunteered
  // evidence is already caught above and still runs the full validator.
  if (isGenuineOpeningDecisionQuestionSeed(session, fact)) {
    return false;
  }
  const inheritedDir = (fact.related_dir_ids ?? [])[0] ?? "";
  const inheritedRole = (fact.fact_roles ?? [])[0] ?? "";
  if (
    (fact.corrects_fact_ids ?? []).length > 0 &&
    inheritedDir &&
    inheritedRole &&
    validateLightInterviewD1CorrectionInheritance({
      session,
      fact,
      dir_id: inheritedDir,
      role: inheritedRole,
    }).ok
  ) {
    return false;
  }
  if ((fact.corrects_fact_ids ?? []).length > 0) {
    return true;
  }
  if (fact.source_stage === "opening") {
    return true;
  }
  // Missing ASR must not degrade a known volunteered source into an ordinary
  // confirmable fact. Without the source record, authorization cannot be proven.
  if (!record) return true;
  const authorized = record.authorized_role_codes.some((code) =>
    (fact.fact_roles ?? []).some(
      (role) => code === `v1/dir/${(fact.related_dir_ids ?? [])[0] ?? ""}/role/${role}` || code.endsWith(`/role/${role}`),
    ),
  );
  return !authorized;
}

export function volunteeredConstraintLooksLikeD1Evidence(
  session: POJUSessionState,
  constraint: Constraint,
): boolean {
  const source = constraint.source_turn_id?.trim() ?? "";
  if (!source) return false;
  const record = (session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === source,
  );
  if (
    (record?.volunteered_bindings ?? []).some(
      (binding) => binding.source_quote === constraint.statement,
    )
  ) {
    return true;
  }
  if (constraint.source_stage === "opening") return true;
  if (!record) return true;
  return record.authorized_role_codes.length === 0
    ? true
    : !(record.authorized_role_codes.some((code) => code.includes("constraint")));
}

export function findValidatedVolunteeredBinding(input: {
  session: POJUSessionState;
  source_turn_id: string;
  dir_id: string;
  role: string;
  statement: string;
  fact?: RealityFact | null;
  constraint?: Constraint | null;
  rejected_opening_turn_ids?: readonly string[];
}): AnswerVolunteeredBinding | null {
  const record = (input.session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === input.source_turn_id,
  );
  const matches = (record?.volunteered_bindings ?? []).filter(
    (binding) =>
      binding.source_turn_id === input.source_turn_id &&
      binding.dir_id === input.dir_id &&
      (binding.role_code === input.role ||
        binding.role_code === `v1/dir/${input.dir_id}/role/${input.role}`) &&
      binding.source_quote === input.statement,
  );
  if (matches.length !== 1) return null;
  const checked = validateLightInterviewVolunteeredBinding({
    session: input.session,
    binding: matches[0]!,
    fact: input.fact,
    constraint: input.constraint,
    rejected_opening_turn_ids: input.rejected_opening_turn_ids,
  });
  return checked.ok ? matches[0]! : null;
}

/**
 * D1-only historical correction identity. Includes legally sourced facts
 * even after they have been corrected, so a later parser can reject a
 * superseded target. Default B2 continues to use correctablePriorAnswers.
 */
export function d1CorrectablePriorAnswers(
  session: POJUSessionState,
  sourceTurnId: string,
): CorrectablePriorAnswer[] {
  const out = new Map<string, CorrectablePriorAnswer>();
  for (const row of correctablePriorAnswers(session, sourceTurnId)) {
    out.set(row.role_code, {
      role_code: row.role_code,
      fact_ids: [...row.fact_ids],
      statement: row.statement,
    });
  }
  for (const fact of session.decision_context?.reality_facts ?? []) {
    if (fact.source_turn_id === sourceTurnId) continue;
    if (fact.status !== "unverified" && fact.status !== "confirmed") continue;
    for (const dirId of fact.related_dir_ids ?? []) {
      for (const role of fact.fact_roles ?? []) {
        const inherited = validateLightInterviewD1CorrectionInheritance({
          session,
          fact,
          dir_id: dirId,
          role,
        });
        if (inherited.ok) {
          const code = fullRoleCode(dirId, role);
          const entry = out.get(code) ?? { role_code: code, fact_ids: [], statement: "" };
          if (!entry.fact_ids.includes(fact.fact_id)) entry.fact_ids.push(fact.fact_id);
          entry.statement = fact.statement.slice(0, 300);
          out.set(code, entry);
          continue;
        }
        if (!volunteeredFactLooksLikeD1Evidence(session, fact)) continue;
        const binding = findValidatedVolunteeredBinding({
          session,
          source_turn_id: fact.source_turn_id ?? "",
          dir_id: dirId,
          role,
          statement: fact.statement,
          fact,
        });
        if (!binding) continue;
        const code = fullRoleCode(dirId, role);
        const entry = out.get(code) ?? { role_code: code, fact_ids: [], statement: "" };
        if (!entry.fact_ids.includes(fact.fact_id)) entry.fact_ids.push(fact.fact_id);
        entry.statement = fact.statement.slice(0, 300);
        out.set(code, entry);
      }
    }
  }
  return [...out.values()];
}

export function d1CorrectableFactIds(
  session: POJUSessionState,
  sourceTurnId: string,
  dirId: string,
  role: string,
): string[] {
  const code = fullRoleCode(dirId, role);
  const prior = d1CorrectablePriorAnswers(session, sourceTurnId).find(
    (row) => row.role_code === code,
  );
  return (prior?.fact_ids ?? []).filter(
    (factId) => !factHasBeenCorrectedInSession(session, factId),
  );
}

export type LightInterviewD1CorrectionValidation =
  | {
      ok: true;
      target_fact_id: string;
      role_code: string;
      dir_id: string;
      role: string;
    }
  | { ok: false; reason: string };

/**
 * Request-scoped D1 correction proof. Revalidates the live session binding,
 * unique uncorrected target, full DIR/role, and source. Default B2 callers
 * never invoke this helper.
 */
export function validateLightInterviewD1Correction(input: {
  session: POJUSessionState;
  source_turn_id: string;
  classification: string;
  role_code_hint: string | null;
  target_fact_id?: string | null;
}): LightInterviewD1CorrectionValidation {
  if (input.classification !== "correction") {
    return { ok: false, reason: "classification_not_correction" };
  }
  const hint = input.role_code_hint?.trim() ?? "";
  const match = ROLE_CODE_RE.exec(hint);
  if (!match) return { ok: false, reason: "correction_role_illegal" };
  const parsedTarget = input.target_fact_id?.trim() ?? "";
  if (!parsedTarget) return { ok: false, reason: "correction_target_missing" };
  const dirId = match[1]!;
  const role = match[2]!;
  const parsedFact = (input.session.decision_context?.reality_facts ?? []).find(
    (row) => row.fact_id === parsedTarget,
  );
  if (!parsedFact) return { ok: false, reason: "correction_target_missing" };
  if (
    (input.session.decision_context?.reality_facts ?? []).some((row) =>
      (row.corrects_fact_ids ?? []).includes(parsedTarget),
    )
  ) {
    return { ok: false, reason: "correction_target_superseded" };
  }
  const ids = d1CorrectableFactIds(input.session, input.source_turn_id, dirId, role).filter(
    (factId) =>
      !(input.session.decision_context?.reality_facts ?? []).some((row) =>
        (row.corrects_fact_ids ?? []).includes(factId),
      ),
  );
  if (ids.length > 1) return { ok: false, reason: "correction_multiple_targets" };
  if (ids.length !== 1) return { ok: false, reason: "correction_target_not_unique" };
  if (ids[0] !== parsedTarget) return { ok: false, reason: "correction_target_mismatch" };
  const targetId = parsedTarget;
  const fact = parsedFact;
  if (!fact) return { ok: false, reason: "correction_target_missing" };
  if (
    !(fact.related_dir_ids ?? []).includes(dirId) ||
    !(fact.fact_roles ?? []).includes(role)
  ) {
    return { ok: false, reason: "correction_role_mismatch" };
  }
  if (fact.source_turn_id === input.source_turn_id) {
    return { ok: false, reason: "correction_target_not_independent" };
  }
  const inherited = validateLightInterviewD1CorrectionInheritance({
    session: input.session,
    fact,
    dir_id: dirId,
    role,
  });
  if (inherited.ok) {
    return {
      ok: true,
      target_fact_id: targetId,
      role_code: hint,
      dir_id: dirId,
      role,
    };
  }
  if (volunteeredFactLooksLikeD1Evidence(input.session, fact)) {
    const binding = findValidatedVolunteeredBinding({
      session: input.session,
      source_turn_id: fact.source_turn_id ?? "",
      dir_id: dirId,
      role,
      statement: fact.statement,
      fact,
    });
    if (!binding) return { ok: false, reason: "correction_binding_invalid" };
  } else {
    const source = (input.session.intake_answer_sources ?? []).find(
      (row) => row.source_turn_id === fact.source_turn_id,
    );
    if (!source?.authorized_role_codes.includes(hint)) {
      return { ok: false, reason: "correction_role_not_historically_authorized" };
    }
  }
  return {
    ok: true,
    target_fact_id: targetId,
    role_code: hint,
    dir_id: dirId,
    role,
  };
}

export function authorizeLightInterviewVolunteeredEvidence(input: {
  session: POJUSessionState;
  raw: string;
  source_turn_id: string;
  items: readonly LightInterviewVolunteeredEvidenceItem[];
  ordinary_writes?: readonly ProposedWrite[];
}): {
  accepted: AuthorizedVolunteeredEvidence[];
  rejected: Array<{ need_id: string; role_code: string; reason: string }>;
} {
  const raw = input.raw.trim();
  const accepted: AuthorizedVolunteeredEvidence[] = [];
  const rejected: Array<{ need_id: string; role_code: string; reason: string }> = [];
  const usedQuotes = new Map<string, string>();
  for (const write of input.ordinary_writes ?? []) {
    for (const locator of write.provenance ?? []) {
      if (locator.source_quote) {
        usedQuotes.set(locator.source_quote, write.fact_roles[0] ?? "");
      }
    }
    if (write.statement) {
      usedQuotes.set(write.statement, write.fact_roles[0] ?? "");
    }
  }
  input.items.forEach((item, extracted_index) => {
    const fail = (reason: string) => {
      rejected.push({ need_id: item.need_id, role_code: item.role_code, reason });
    };
    const need = reportInformationNeedById(item.need_id);
    if (!need) {
      fail("need_not_in_ssot");
      return;
    }
    if (need.source_kind !== "decision_context") {
      fail("need_source_kind_not_decision_context");
      return;
    }
    if (need.ask_policy !== "ask_if_material") {
      fail("need_ask_policy_not_ask_if_material");
      return;
    }
    const structural = evaluatePrimaryNeedStructuralEligibility({
      need_id: need.need_id,
      blueprint: input.session.decision_blueprint,
      dc: input.session.decision_context,
    });
    if (!structural.eligible) {
      fail(`need_not_structurally_eligible:${structural.reason}`);
      return;
    }
    const requestedRole = bareRole(item.role_code);
    const mapping = need.fact_role_refs.find((row) => row.fact_role === requestedRole);
    if (!mapping) {
      fail("need_dir_role_mapping_mismatch");
      return;
    }
    const full = ROLE_CODE_RE.exec(item.role_code);
    if (full && (full[1] !== mapping.dir_id || full[2] !== mapping.fact_role)) {
      fail("need_dir_role_mapping_mismatch");
      return;
    }
    if (!need.dir_ids.includes(mapping.dir_id)) {
      fail("need_dir_role_mapping_mismatch");
      return;
    }
    const blueprintDirs = new Set(input.session.decision_blueprint?.dir_ids ?? []);
    const dcDirs = new Set((input.session.decision_context?.dirs ?? []).map((row) => row.dir_id));
    if (blueprintDirs.size > 0 && !blueprintDirs.has(mapping.dir_id) && !dcDirs.has(mapping.dir_id)) {
      fail("dir_outside_blueprint");
      return;
    }
    if (!dcDirs.has(mapping.dir_id)) {
      fail("dir_outside_current_dc");
      return;
    }
    if (input.session.session_id && input.source_turn_id.trim() === "") {
      fail("source_turn_id_missing");
      return;
    }
    const user = uniqueRealUserMessage(input.session, input.source_turn_id);
    if (!user.ok) {
      fail(user.reason);
      return;
    }
    if (user.content !== raw.trim()) {
      fail("asr_raw_mismatch");
      return;
    }
    const asr = uniqueAnswerSource(input.session, input.source_turn_id);
    if (!asr.ok && asr.reason !== "asr_missing") {
      fail(asr.reason);
      return;
    }
    if (asr.ok && asr.record.raw_user_statement.trim() !== raw.trim()) {
      fail("asr_raw_mismatch");
      return;
    }
    if (
      asr.ok &&
      asr.record.turn_kind === "opening" &&
      (asr.record.authorized_role_codes.length > 0 ||
        asr.record.sent_question_id.trim() !== "")
    ) {
      fail("opening_authorization_forged");
      return;
    }
    const located = locateSourceQuote(item.source_quote, raw, {
      source_start: item.source_start,
      source_end: item.source_end,
    });
    if (!located.ok) {
      fail(`locator_${located.reason}`);
      return;
    }
    if (raw.slice(located.start, located.end) !== located.text) {
      fail("locator_quote_mismatch");
      return;
    }
    const priorQuoteRole = usedQuotes.get(located.text);
    if (priorQuoteRole && priorQuoteRole !== requestedRole && priorQuoteRole !== mapping.fact_role) {
      fail("same_fragment_cannot_cover_multiple_roles");
      return;
    }
    if (priorQuoteRole && (priorQuoteRole === requestedRole || priorQuoteRole === mapping.fact_role)) {
      return;
    }
    if (
      (input.ordinary_writes ?? []).some(
        (write) =>
          (write.fact_roles ?? []).some(
            (role) => role === requestedRole || role === mapping.fact_role,
          ) &&
          (write.statement === located.text ||
            (write.provenance ?? []).some((row) => row.source_quote === located.text)),
      )
    ) {
      return;
    }
    if (
      accepted.some(
        (row) =>
          row.quote === located.text &&
          row.role_code !== mapping.fact_role,
      )
    ) {
      fail("same_fragment_cannot_cover_multiple_roles");
      return;
    }
    if (
      accepted.some(
        (row) =>
          row.role_code === mapping.fact_role &&
          row.dir_id === mapping.dir_id &&
          row.start === located.start &&
          row.end === located.end,
      )
    ) {
      return;
    }
    if (item.kind === "constraint" && item.certainty === "estimated") {
      fail("estimated_constraint_not_persistable");
      return;
    }
    if (item.kind === "reality_fact") {
      const existing = currentFactsForRole(input.session, mapping.dir_id, mapping.fact_role);
      if (existing.some((row) => row.statement === located.text)) {
        return;
      }
      if (existing.some((row) => row.statement !== located.text)) {
        fail("same_role_inconsistent_statement");
        return;
      }
    } else {
      const existing = currentConstraintsForDir(input.session, mapping.dir_id);
      if (existing.some((row) => row.statement === located.text)) {
        return;
      }
      if (existing.some((row) => row.statement !== located.text)) {
        fail("same_role_inconsistent_statement");
        return;
      }
    }
    usedQuotes.set(located.text, mapping.fact_role);
    accepted.push({
      item,
      need_id: need.need_id,
      dir_id: mapping.dir_id,
      role_code: mapping.fact_role,
      ddr_ids: resolveDdrIdsForDir(mapping.dir_id, input.session.decision_blueprint),
      extracted_index,
      start: located.start,
      end: located.end,
      quote: located.text,
    });
  });
  return { accepted, rejected };
}

function volunteeredBindings(
  origin: AnswerVolunteeredBinding["origin"],
  sourceTurnId: string,
  accepted: readonly AuthorizedVolunteeredEvidence[],
): AnswerVolunteeredBinding[] {
  return accepted.map((row) => ({
    origin,
    need_id: row.need_id,
    dir_id: row.dir_id,
    role_code: row.role_code,
    ddr_ids: [...row.ddr_ids],
    source_turn_id: sourceTurnId,
    source_start: row.start,
    source_end: row.end,
    source_quote: row.quote,
    extracted_index: row.extracted_index,
  }));
}

function volunteeredWrite(
  row: AuthorizedVolunteeredEvidence,
  sourceTurnId: string,
): ProposedWrite {
  const write: ProposedWrite = {
    kind: row.item.kind,
    statement: row.quote,
    status: "unverified",
    verification_level: row.item.certainty === "estimated" ? "user_estimate" : "user_asserted",
    fact_roles: [row.role_code],
    related_dir_ids: [row.dir_id],
    provenance: [
      {
        source_turn_id: sourceTurnId,
        statement_basis: "raw_user_statement",
        extracted_index: row.extracted_index,
        extracted_text: row.quote,
        source_quote: row.quote,
        located_start: row.start,
        located_end: row.end,
        model_source_start: row.start,
        model_source_end: row.end,
      },
    ],
  };
  if (row.item.kind === "constraint") {
    write.constraint_category = row.item.constraint_category as ProposedWrite["constraint_category"];
    write.rigidity = row.item.rigidity;
  }
  return write;
}

export function volunteeredWritesAllowedForOrdinaryTurn(input: {
  classification: string;
  unresolved_count: number;
  dedicated_active: boolean;
}): boolean {
  if (input.dedicated_active) return false;
  if (input.unresolved_count > 0) return false;
  return VOLUNTEERED_OPEN_CLASSIFICATIONS.has(input.classification);
}

export function mergeLightInterviewVolunteeredWrites(input: {
  event: AnswerEvent;
  session: POJUSessionState;
  source_turn_id: string;
  items: readonly LightInterviewVolunteeredEvidenceItem[];
}): {
  event: AnswerEvent;
  bindings: AnswerVolunteeredBinding[];
  rejected: Array<{ need_id: string; role_code: string; reason: string }>;
  ok: boolean;
  reason: string | null;
} {
  const asr = uniqueAnswerSource(input.session, input.source_turn_id);
  if (!asr.ok) {
    return {
      event: input.event,
      bindings: [],
      rejected: input.items.map((item) => ({
        need_id: item.need_id,
        role_code: item.role_code,
        reason: asr.reason,
      })),
      ok: false,
      reason: asr.reason,
    };
  }
  if ((asr.record.volunteered_bindings ?? []).length > 0) {
    return {
      event: input.event,
      bindings: [],
      rejected: input.items.map((item) => ({
        need_id: item.need_id,
        role_code: item.role_code,
        reason: "volunteered_bindings_already_present",
      })),
      ok: false,
      reason: "volunteered_bindings_already_present",
    };
  }
  const authorized = authorizeLightInterviewVolunteeredEvidence({
    session: input.session,
    raw: input.event.raw_text,
    source_turn_id: input.source_turn_id,
    items: input.items,
    ordinary_writes: input.event.proposed_writes,
  });
  const writes = authorized.accepted.map((row) =>
    volunteeredWrite(row, input.source_turn_id),
  );
  const notes = [
    ...input.event.notes,
    ...authorized.rejected.map((row) => `light_interview_volunteered_reject:${row.reason}`),
  ];
  return {
    event: {
      ...input.event,
      proposed_writes: [...input.event.proposed_writes, ...writes],
      notes: notes.slice(0, 40),
    },
    bindings: volunteeredBindings(
      "ordinary_volunteered",
      input.source_turn_id,
      authorized.accepted,
    ),
    rejected: authorized.rejected,
    ok: true,
    reason: null,
  };
}

export function attachVolunteeredBindingsToAnswerSource(
  session: POJUSessionState,
  sourceTurnId: string,
  bindings: readonly AnswerVolunteeredBinding[],
): { session: POJUSessionState; ok: boolean; reason: string | null } {
  if (bindings.length === 0) {
    return { session, ok: true, reason: null };
  }
  const records = session.intake_answer_sources ?? [];
  const index = records.findIndex((row) => row.source_turn_id === sourceTurnId);
  if (index < 0) {
    return { session, ok: false, reason: "asr_missing" };
  }
  const current = records[index]!;
  if (current.volunteered_bindings && current.volunteered_bindings.length > 0) {
    if (volunteeredBindingsEqual(current.volunteered_bindings, bindings)) {
      return { session, ok: true, reason: null };
    }
    return { session, ok: false, reason: "volunteered_bindings_inconsistent" };
  }
  const next = records.slice();
  next[index] = { ...current, volunteered_bindings: [...bindings] };
  return {
    session: { ...session, intake_answer_sources: next },
    ok: true,
    reason: null,
  };
}

function recordOpeningAnswerSource(input: {
  session: POJUSessionState;
  source_turn_id: string;
  statement: string;
  now: string;
  bindings: readonly AnswerVolunteeredBinding[];
}): POJUSessionState {
  const existing = (input.session.intake_answer_sources ?? []).find(
    (row) => row.source_turn_id === input.source_turn_id,
  );
  if (existing) {
    const attached = attachVolunteeredBindingsToAnswerSource(
      input.session,
      input.source_turn_id,
      input.bindings,
    );
    return attached.ok ? attached.session : input.session;
  }
  const record: AnswerSourceRecord = {
    source_turn_id: input.source_turn_id,
    raw_user_statement: input.statement.trim(),
    sent_question_id: "",
    sent_question_text: "",
    authorized_need_ids: [],
    authorized_dir_ids: [],
    authorized_ddr_ids: [],
    authorized_role_codes: [],
    turn_kind: "opening",
    volunteered_bindings: [...input.bindings],
    received_at: input.now,
  };
  return {
    ...input.session,
    intake_answer_sources: [...(input.session.intake_answer_sources ?? []), record],
  };
}

export function applyLightInterviewOpeningVolunteeredEvidence(input: {
  session: POJUSessionState;
  statement: string;
  source_turn_id: string;
  now: string;
  items: readonly LightInterviewVolunteeredEvidenceItem[];
}): {
  session: POJUSessionState;
  accepted: AuthorizedVolunteeredEvidence[];
  rejected: Array<{ need_id: string; role_code: string; reason: string }>;
} {
  const dc = input.session.decision_context;
  if (!dc || input.items.length === 0) {
    return { session: input.session, accepted: [], rejected: [] };
  }
  const authorized = authorizeLightInterviewVolunteeredEvidence({
    session: input.session,
    raw: input.statement,
    source_turn_id: input.source_turn_id,
    items: input.items,
  });
  if (authorized.accepted.length === 0) {
    return {
      session: input.session,
      accepted: [],
      rejected: authorized.rejected,
    };
  }
  const reality_facts = [...(dc.reality_facts ?? [])];
  const constraints = [...(dc.constraints ?? [])];
  const existingFactIds = new Set(reality_facts.map((row) => row.fact_id));
  const existingConstraintIds = new Set(constraints.map((row) => row.constraint_id));
  authorized.accepted.forEach((row, index) => {
    if (row.item.kind === "reality_fact") {
      let factId = `fact_vol_open_${input.source_turn_id}_${index}`.slice(0, 80);
      if (existingFactIds.has(factId)) factId = `${factId}_${index}`;
      existingFactIds.add(factId);
      reality_facts.push(
        buildRealityFact({
          fact_id: factId,
          statement: row.quote,
          status: "unverified",
          verification_level:
            row.item.certainty === "estimated" ? "user_estimate" : "user_asserted",
          source_stage: "opening",
          source_turn_id: input.source_turn_id,
          has_user_confirm_event: false,
          fact_roles: [row.role_code],
          related_dir_ids: [row.dir_id],
          updated_at: input.now,
        }),
      );
      return;
    }
    let constraintId = `cst_vol_open_${input.source_turn_id}_${index}`.slice(0, 80);
    if (existingConstraintIds.has(constraintId)) constraintId = `${constraintId}_${index}`;
    existingConstraintIds.add(constraintId);
    constraints.push({
      constraint_id: constraintId,
      statement: row.quote,
      category: row.item.constraint_category as Constraint["category"],
      status: "unverified",
      verification_level: "user_asserted",
      source_stage: "opening",
      source_turn_id: input.source_turn_id,
      rigidity: row.item.rigidity ?? "hard",
      user_confirmed: false,
      updated_at: input.now,
      related_dir_ids: [row.dir_id],
    });
  });
  const dirs = reaggregateDirsIntake(
    dc.dirs,
    reality_facts,
    dc.conflicts ?? [],
    constraints,
    dc.explicit_na_evidence ?? [],
  );
  const bindings = volunteeredBindings("opening", input.source_turn_id, authorized.accepted);
  let next: POJUSessionState = {
    ...input.session,
    decision_context: {
      ...dc,
      reality_facts,
      constraints,
      dirs,
      updated_at: input.now,
      version: (dc.version ?? 1) + 1,
    },
  };
  next = recordOpeningAnswerSource({
    session: next,
    source_turn_id: input.source_turn_id,
    statement: input.statement,
    now: input.now,
    bindings,
  });
  const recorded = uniqueAnswerSource(next, input.source_turn_id);
  if (!recorded.ok || !volunteeredBindingsEqual(recorded.record.volunteered_bindings ?? [], bindings)) {
    return {
      session: input.session,
      accepted: [],
      rejected: [
        ...authorized.rejected,
        ...authorized.accepted.map((row) => ({
          need_id: row.need_id,
          role_code: row.role_code,
          reason: recorded.ok ? "volunteered_bindings_inconsistent" : recorded.reason,
        })),
      ],
    };
  }
  for (const row of authorized.accepted) {
    const fact =
      row.item.kind === "reality_fact"
        ? (next.decision_context?.reality_facts ?? []).find(
            (item) =>
              item.source_turn_id === input.source_turn_id &&
              item.statement === row.quote &&
              (item.fact_roles ?? []).includes(row.role_code) &&
              (item.related_dir_ids ?? []).includes(row.dir_id),
          ) ?? null
        : null;
    const constraint =
      row.item.kind === "constraint"
        ? (next.decision_context?.constraints ?? []).find(
            (item) =>
              item.source_turn_id === input.source_turn_id &&
              item.statement === row.quote &&
              (item.related_dir_ids ?? []).includes(row.dir_id),
          ) ?? null
        : null;
    const binding = bindings.find(
      (item) =>
        item.need_id === row.need_id &&
        item.role_code === row.role_code &&
        item.source_quote === row.quote,
    );
    const checked = binding
      ? validateLightInterviewVolunteeredBinding({
          session: next,
          binding,
          fact,
          constraint,
        })
      : { ok: false as const, reason: "binding_missing" };
    if (!checked.ok) {
      return {
        session: input.session,
        accepted: [],
        rejected: [
          ...authorized.rejected,
          { need_id: row.need_id, role_code: row.role_code, reason: checked.reason },
        ],
      };
    }
  }
  next = refreshDecisionUnderstanding(next, { now: input.now });
  return {
    session: next,
    accepted: authorized.accepted,
    rejected: authorized.rejected,
  };
}

export function compactLightInterviewCatalogRoleMapping(
  needId: string,
): Array<{ dir_id: string; fact_role: string }> {
  const need = REPORT_INFORMATION_NEEDS.find((row) => row.need_id === needId);
  return (need?.fact_role_refs ?? []).map((row) => ({
    dir_id: row.dir_id,
    fact_role: row.fact_role,
  }));
}

export function lightInterviewNeedCoveredByVolunteeredRoles(
  needId: string,
  roles: ReadonlySet<string>,
): boolean {
  const need = reportInformationNeedById(needId);
  const required = need?.fact_role_refs ?? [];
  return required.length > 0 && required.every((row) => roles.has(row.fact_role));
}
