import type { LightSpecialInterviewRequest } from "./light-interview-special";
import type { PrimaryQaModelOutput } from "./primary-qa-model";
import type { AnswerEvent } from "./types";

// The model owns the semantics and presentation of a turn. This module
// separates proposals by authority. It never selects a role from user text,
// adds to the last question's permissions, or creates a fact or question.
type Row = Record<string, unknown>;
const row = (x: unknown): x is Row => !!x && typeof x === "object" && !Array.isArray(x);

export function separateTurnEvidence(turn: Row, request: LightSpecialInterviewRequest) {
  const answer = turn.answer;
  const sent = request.last_question;
  if (!sent || !row(answer) || !Array.isArray(answer.changes) || turn.correction ||
      !["clear_answer","partial_answer","supplement"].includes(String(answer.classification))) return;

  const volunteered = Array.isArray(turn.volunteered_evidence) ? [...turn.volunteered_evidence] : [];
  const direct: unknown[] = [];
  for (const change of answer.changes) {
    if (!row(change)) { direct.push(change); continue; }
    const hint = typeof change.role_code_hint === "string" ? change.role_code_hint.trim() : "";
    if (sent.role_codes.includes(hint) || (!hint && sent.role_codes.length === 1)) {
      // A verbatim choice is authenticated against the actual sent plan,
      // including all three choices. For a clear direct answer only, discard
      // nonexistent extra quotes; repeated or conflicting spans still go
      // through the normal ambiguity/locator checks. Never extract from the
      // choice label, or use this shortcut for edits or free input.
      if (sent.matches_option && answer.classification === "clear_answer" &&
          (!answer.unresolved_aspects || Array.isArray(answer.unresolved_aspects) && !answer.unresolved_aspects.length) && typeof change.source_quote === "string" &&
          change.source_quote.trim() && !request.current_message.text.includes(change.source_quote.trim()) &&
          answer.changes.some(other=>row(other) && other.role_code_hint===hint &&
            typeof other.source_quote==="string" && !!other.source_quote.trim() &&
            request.current_message.text.includes(other.source_quote.trim()))) continue;
      direct.push(change);
      continue;
    }
    // Other directions must have a unique catalog binding. Prefer the canonical
    // DIR need over aliases of the same role. The volunteer writer still
    // verifies eligibility, source, existing identities and conflict rules.
    const matches = request.inquiry.catalog.flatMap(need => (need.fact_role_refs ?? [])
      .filter(ref => hint === ref.fact_role || hint === "v1/dir/"+ref.dir_id+"/role/"+ref.fact_role)
      .map(ref => ({id:need.need_id, code:"v1/dir/"+ref.dir_id+"/role/"+ref.fact_role, dir:ref.dir_id})));
    if (new Set(matches.map(m=>m.code)).size !== 1) continue;
    const canonical = matches.find(m=>m.id==="need:dc:"+m.dir) ?? (matches.length===1 ? matches[0] : undefined);
    if (!canonical) continue;
    if (sent.role_codes.includes(canonical.code)) {
      direct.push({...change, role_code_hint:canonical.code});
    } else if (change.kind === "reality_fact" || change.kind === "constraint") {
      volunteered.push({...change, need_id:canonical.id, role_code:canonical.code});
    }
  }
  turn.volunteered_evidence = volunteered;
  answer.changes = direct;
}

// Never ask users to debug a model's role, locator or persistence metadata.
// Keep the rejections on the ASR; only the model's actual unresolved aspects
// can open conversational clarification. Estimate/unknowns never gain certainty.
export function mayBindAdditionalEvidence(event: AnswerEvent) {
  return ["clear_answer","partial_answer","supplement"].includes(event.classification) &&
    event.unresolved_items.length === 0;
}

export function modelProposal(
  primary: PrimaryQaModelOutput,
  gaps: readonly string[],
  alternative?: Pick<PrimaryQaModelOutput,"investigation_path"|"response">,
) {
  // Both pairs came from this same call. Never swap a question without its choices.
  const selected = primary.investigation_path.selected_need_id;
  if (selected && !gaps.includes(selected) && alternative &&
      gaps.includes(alternative.investigation_path.selected_need_id ?? "")) {
    return {...primary,...alternative};
  }
  return primary;
}
