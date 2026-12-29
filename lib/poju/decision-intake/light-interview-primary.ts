/**
 * DI21 R3-E1 — reusable light Primary call adapter.
 *
 * Builds the verified D1 light-interview request, invokes one explicit
 * PrimaryQaLunaCaller, then parses and adapts onto the existing Primary
 * contract. Does not import scripts, fixtures, or test hooks. Does not
 * default to a real model call and does not fall back to the heavy Primary
 * request constructor.
 */

import type { POJUSessionState } from "@/lib/poju/types";
import {
  mapQaMaxOutputTokens,
  QA_LUNA_MAX_OUTPUT_TOKENS,
} from "@/lib/poju/qa-gpt-luna/call-json";
import {
  buildModelInterpretationContext,
} from "./answer-interpretation-model";
import { inspectLightInterviewDeliveryReadiness } from "./light-interview-delivery-readiness";
import {
  applyLightInterviewOpeningVolunteeredEvidence,
  compactLightInterviewCatalogRoleMapping,
  type LightInterviewVolunteeredEvidenceItem,
} from "./light-interview-evidence";
import {
  adaptLightSpecialInterviewOutput,
  buildLightSpecialInterviewRequest,
  lightSpecialRequestJson,
  parseLightSpecialInterviewOutput,
  type LightSpecialBindingSnapshot,
  type LightSpecialCorrectionBinding,
  type LightSpecialFlowMode,
  type LightSpecialInterviewOutput,
  type LightSpecialInterviewRequest,
} from "./light-interview-special";
import {
  emptyPrimaryProfileStub,
  parsePrimaryQaModelOutput,
  PRIMARY_QA_CALL_TYPE,
  PRIMARY_QA_TIMEOUT_MS,
  primaryTransportFailurePartial,
  type PrimaryQaCallMeta,
  type PrimaryQaLunaCaller,
  type PrimaryQaResult,
} from "./primary-qa-model";
import {
  computeMustAsk,
} from "./report-need-primary-contract";
import { REPORT_INFORMATION_NEEDS } from "./report-information-needs.v1";
import type { UnderstandingState } from "./types";

export type LightInterviewPrimaryTurnInput = {
  session: POJUSessionState;
  understanding: UnderstandingState;
  user_statement: string;
  source_turn_id: string | null;
  locale: string;
  init_only: boolean;
  now: string;
  signal?: AbortSignal;
  lunaCaller: PrimaryQaLunaCaller;
};

export type LightInterviewPrimaryByproducts = {
  clarification?: {
    aspect: string;
    suggestions: Extract<PrimaryQaResult, {ok:true}>["output"]["response"]["suggested_replies"];
  };
  continuation?: {need_id: string; question: string; reason: string};
  alternative?: Pick<Extract<PrimaryQaResult, { ok: true }>["output"], "investigation_path" | "response">;
  flow: LightSpecialFlowMode | null;
  request: LightSpecialInterviewRequest | null;
  instructions: string | null;
  user_json: string | null;
  binding: LightSpecialBindingSnapshot | null;
  light_output: LightSpecialInterviewOutput | null;
  volunteered_evidence: LightInterviewVolunteeredEvidenceItem[];
  correction: LightSpecialCorrectionBinding | null;
  caller_invoke_count: number;
};

export type LightInterviewPrimaryTurnResult = PrimaryQaResult &
  LightInterviewPrimaryByproducts;

function ssotNeedIdSet(): Set<string> {
  return new Set(REPORT_INFORMATION_NEEDS.map((row) => row.need_id));
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isAbortError(error: unknown, signal: AbortSignal | undefined): boolean {
  if (signal?.aborted) return true;
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String((error as { name?: unknown }).name) : "";
  const message =
    "message" in error ? String((error as { message?: unknown }).message) : "";
  return name === "AbortError" || /abort/i.test(message);
}

function applyD1CatalogAndReadiness(input: {
  request: LightSpecialInterviewRequest;
  session: POJUSessionState;
  now: string;
  init_only: boolean;
  source_turn_id: string | null;
}): Promise<void> {
  input.request.inquiry.catalog = input.request.inquiry.catalog.map((row) => ({
    ...row,
    fact_role_refs: compactLightInterviewCatalogRoleMapping(row.need_id),
  }));
  return inspectLightInterviewDeliveryReadiness({
    session: input.session,
    now: input.now,
    persist_ok: true,
    answered_source_turn_id: input.init_only ? null : input.source_turn_id,
  }).then((inspected) => {
    if (
      inspected.disposition === "continue_collecting" &&
      inspected.can_send_another_ordinary_question
    ) {
      input.request.inquiry.can_ask = true;
      input.request.inquiry.material_gaps = [...inspected.material_gap_need_ids];
      input.request.inquiry.must_ask = inspected.material_gap_need_ids.length > 0;
      return;
    }
    if (
      inspected.disposition === "ready_for_review" ||
      inspected.disposition === "blocked" ||
      (inspected.disposition === "continue_collecting" &&
        !inspected.can_send_another_ordinary_question)
    ) {
      input.request.inquiry.can_ask = false;
      input.request.inquiry.must_ask = false;
      input.request.inquiry.material_gaps = [];
    }
  });
}

function emptyByproducts(): LightInterviewPrimaryByproducts {
  return {
    flow: null,
    request: null,
    instructions: null,
    user_json: null,
    binding: null,
    light_output: null,
    volunteered_evidence: [],
    correction: null,
    caller_invoke_count: 0,
  };
}

function parseCallerJson(content: string): unknown {
  const trimmed = content.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
}

/**
 * Real light Primary turn. Request construction happens before the caller.
 * The caller is required; there is no default model invoke and no retry.
 */
export async function generateLightInterviewPrimaryTurn(
  input: LightInterviewPrimaryTurnInput,
): Promise<LightInterviewPrimaryTurnResult> {
  const startedAt = Date.now();
  const locale =
    input.locale?.trim() || input.session.locked_output_locale || "zh";
  const init_only = Boolean(input.init_only);
  const user_statement = input.user_statement ?? "";
  const profile = emptyPrimaryProfileStub();
  const answer_interpretation_context = buildModelInterpretationContext({
    session: input.session,
    statement: user_statement.trim() || "(init_only)",
    locale,
  });
  const byproducts = emptyByproducts();

  const fail = (
    reason: string,
    detail?: string,
    extras?: Partial<LightInterviewPrimaryByproducts>,
  ): LightInterviewPrimaryTurnResult => ({
    ok: false,
    reason,
    detail,
    primary_partial: primaryTransportFailurePartial(),
    profile,
    call_meta: {
      source: "openrouter",
      provider: null,
      model: null,
      latency_ms: Date.now() - startedAt,
      attempt_count: 1,
      model_status: "model_failed",
    },
    answer_interpretation_context,
    ...byproducts,
    ...extras,
    volunteered_evidence: [],
    correction: null,
  });

  if (typeof input.lunaCaller !== "function") {
    return fail("luna_caller_required");
  }
  if (!input.now?.trim()) {
    return fail("now_required");
  }
  if (input.signal?.aborted) {
    return fail("aborted");
  }

  const built = buildLightSpecialInterviewRequest({
    session: input.session,
    understanding: input.understanding,
    locale,
    init_only,
    current_message: {
      id: input.source_turn_id,
      text: user_statement,
    },
    d1_volunteered_correction: true,
  });
  if (!built.ok) {
    return fail(`light_special_${built.status}`, built.reason);
  }

  try {
    await applyD1CatalogAndReadiness({
      request: built.request,
      session: input.session,
      now: input.now,
      init_only,
      source_turn_id: input.source_turn_id,
    });
  } catch (error) {
    return fail(
      "delivery_readiness_failed",
      error instanceof Error ? error.message : String(error),
      {
        flow: built.flow,
        request: cloneJson(built.request),
        instructions: built.instructions,
        binding: cloneJson(built.binding),
      },
    );
  }

  const request = cloneJson(built.request);
  const binding = cloneJson(built.binding);
  let instructions = built.instructions;
  // Advisory only. The dedicated request keeps next=null and an empty catalog.
  // Do not mutate the pending session or use this forecast as authority.
  const pending = input.session.pending_answer_resolution;
  let forecast: readonly string[] = [];
  const control=input.session.pending_intake_control;
  const resolvingAspect=built.flow==="pending_control" && !!control &&
    control.items.some(i=>i.item_id===control.resolving_item_id && i.kind==="unresolved_aspect");
  if (resolvingAspect || (built.flow === "pending_answer" && pending && !pending.final_review_c_bind &&
      pending.unresolved_items.length === 1)) {
    const projected = await inspectLightInterviewDeliveryReadiness({
      session:resolvingAspect ? {...input.session,pending_intake_control:null} : {...input.session, pending_answer_resolution:null},
      persist_ok:true, now:input.now, answered_source_turn_id:input.source_turn_id,
    });
    forecast = projected.material_gap_need_ids.filter(id =>
      !(resolvingAspect ? request.last_question?.dir_ids : pending?.authorized_dir_ids)?.some(dir => id === "need:dc:" + dir));
    if (forecast.length) {
      instructions += "\nOnly if this reply resolves the single pending item, prepare a conditional proposal in an extra root key continuation:{need_id,question,reason}. Use one different still-needed direction from " +
        JSON.stringify(forecast) +
        ". Keep next null. Give the three suggestions as complete, distinct first-person answers to that proposed question. Give a short natural acknowledgment in reply, preserving uncertainty, without a question. Never present the proposal yourself. If unresolved, omit continuation.";
    }
  }
  const last = request.last_question;
  let priorChoices:string[]|undefined;
  if (built.flow === "ordinary" && last) {
    const messages = input.session.messages;
    const current = messages.at(-1);
    const prior = current?.role === "user" ? messages.at(-2) : current;
    if (prior?.role === "assistant" && !prior.is_rejected &&
        prior.meta?.di2_authorized_ask_displayed === true &&
        prior.meta.di2_authorized_ask_plan_id === last.plan_id &&
        prior.content.includes(last.text) && prior.options?.length === 3) {
      priorChoices=prior.options;
      if(prior.options.includes(request.current_message.text)) last.matches_option = true;
    }
  }
  const user_json = lightSpecialRequestJson(request);
  byproducts.flow = built.flow;
  byproducts.request = request;
  byproducts.instructions = instructions;
  byproducts.user_json = user_json;
  byproducts.binding = binding;

  if (input.signal?.aborted) {
    return fail("aborted");
  }

  let lunaContent = "";
  let call_meta: PrimaryQaCallMeta = {
    source: "openrouter",
    provider: null,
    model: null,
    latency_ms: Date.now() - startedAt,
    attempt_count: 1,
    model_status: "model_failed",
  };
  try {
    byproducts.caller_invoke_count = 1;
    const luna = await input.lunaCaller({
      messages: [
        { role: "system", content: instructions },
        { role: "user", content: user_json },
      ],
      max_output_tokens: mapQaMaxOutputTokens(
        QA_LUNA_MAX_OUTPUT_TOKENS,
        QA_LUNA_MAX_OUTPUT_TOKENS,
      ),
      temperature: 0.2,
      session_id: input.session.session_id,
      preferred_provider: input.session.locked_provider ?? null,
      timeout_ms: PRIMARY_QA_TIMEOUT_MS,
      signal: input.signal,
      call_type: PRIMARY_QA_CALL_TYPE,
      phase_name: "Decision Intake Primary Q&A",
    });
    call_meta = {
      source: "openrouter",
      provider: luna.provider ?? null,
      model: luna.model ?? null,
      latency_ms: Date.now() - startedAt,
      attempt_count: 1,
      model_status: "model_failed",
    };
    lunaContent = luna.content ?? "";
  } catch (error) {
    if (isAbortError(error, input.signal)) {
      return fail(
        "aborted",
        error instanceof Error ? error.message : String(error),
      );
    }
    return fail(
      "luna_caller_failed",
      error instanceof Error ? error.message : String(error),
    );
  }

  if (input.signal?.aborted) {
    return fail("aborted");
  }

  const raw = parseCallerJson(lunaContent);
  if (raw == null) {
    return fail("invalid_json");
  }

  // Keep optional presentation proposals separate from the evidence-bearing turn.
  const envelope = (built.flow === "opening" || built.flow === "ordinary" || built.flow === "pending_answer" || resolvingAspect) && typeof raw === "object" && !Array.isArray(raw)
    ? { ...raw } as Record<string, unknown> : null;
  const alternative = built.flow === "ordinary" || built.flow === "opening" ? envelope?.alternative : null;
  let clarification = built.flow === "ordinary" ? envelope?.clarification : null;
  if (built.flow === "ordinary" && envelope) delete envelope.clarification;
  const continuation = envelope?.continuation;
  if (envelope && (built.flow === "pending_answer" || resolvingAspect)) delete envelope.continuation;
  else if (envelope) delete envelope.alternative;
  let parsed = parseLightSpecialInterviewOutput(
    envelope ?? raw,
    request,
    input.session,
    binding,
    input.understanding,
    true,
  );
  // An unlocatable proposal conveys no write authority. Route the input
  // through normal unresolved-aspect control, never an empty clear answer.
  if (!parsed.ok && (parsed.reason==="change_source_quote_unlocated" ||
      parsed.reason==="vague_answer_missing_unresolved_or_unclear") &&
      built.flow==="ordinary" && envelope && last && priorChoices) {
    const a=envelope.answer as Record<string,unknown>|null;
    const protection=envelope.intake_protection as Record<string,unknown>|null;
    if (a && typeof a.classification==="string" &&
        ["partial_answer","clear_answer","supplement","estimate","contradiction","vague_answer"].includes(a.classification) &&
        (protection?.kind==="valid_answer" || protection?.kind==="valid_uncertain") &&
        !envelope.correction) {
      const aspects=a.unresolved_aspects;
      const proposed=clarification as {aspect?:unknown;suggestions?:unknown}|undefined;
      const specific=Array.isArray(aspects) && typeof aspects[0]==="string" &&
        proposed?.aspect===aspects[0] && Array.isArray(proposed?.suggestions) && proposed.suggestions.length===3;
      // The only fallback choices we can safely pair are the ones actually
      // sent with this exact question. Never borrow the next gap's choices.
      if (!specific) clarification={aspect:last.text,suggestions:priorChoices.map((value,i)=>({label:String(i+1),value}))};
      envelope.next=null;
      envelope.suggestions=(clarification as {suggestions:unknown}).suggestions;
      envelope.answer={classification:"vague_answer",changes:[],unresolved_aspects:specific?aspects:[last.text]};
      envelope.intake_protection={...protection,kind:"valid_uncertain"};
      envelope.need_opinions=[];
      delete envelope.volunteered_evidence;
      parsed=parseLightSpecialInterviewOutput(envelope,request,input.session,binding,input.understanding,true);
    }
  }
  if (!parsed.ok) {
    return fail(`light_special_${parsed.status}`, parsed.reason);
  }

  // Keep the complete model-authored context as a fallback if the lead
  // duplicates the question slot. Never extract sentences or invent answers.
  const turn = parsed.output;
  if ((built.flow === "opening" || built.flow === "ordinary") && turn.next &&
      /[?？؟]/u.test(turn.reply) && !/[?？؟]/u.test(turn.understanding)) {
    turn.reply = turn.understanding;
  }
  byproducts.light_output = cloneJson(parsed.output);

  const adapted = adaptLightSpecialInterviewOutput({
    parsed: parsed.output,
    request,
    session: input.session,
    understanding: input.understanding,
    binding,
    d1VolunteeredCorrection: true,
  });
  if (!adapted.ok) {
    return fail(`light_special_${adapted.status}`, adapted.reason);
  }

  const readinessCanAsk = input.understanding.readiness.can_ask !== false;
  const unresolved_conflict = Boolean(
    input.session.decision_context?.conflicts?.some(
      (row) => row.state === "open" || row.state === "unresolved_in_final",
    ),
  );
  const mustAsk = computeMustAsk({
    can_ask: readinessCanAsk,
    understanding: input.understanding,
    unresolved_conflict,
    blueprint: input.session.decision_blueprint,
    dc: input.session.decision_context,
  });
  const validationOptions = {
    legalCandidateIds: new Set<string>(),
    readinessCanAsk,
    mustAsk,
    ssotNeedIds: ssotNeedIdSet(),
    candidateNeedIds: new Map<string, readonly string[]>(),
    session: input.session,
    codeLayer: input.understanding.current_intake_layer ?? null,
    init_only,
  };
  const validated = parsePrimaryQaModelOutput(adapted.primary, validationOptions);
  if (!validated.ok) {
    return {
      ok: false,
      reason: validated.reason,
      detail: validated.detail,
      ...(validated.salvage_response_text
        ? { salvage_response_text: validated.salvage_response_text }
        : {}),
      ...(validated.salvage_suggested_replies?.length === 3
        ? { salvage_suggested_replies: validated.salvage_suggested_replies }
        : {}),
      primary_partial: validated.primary_partial,
      ...(validated.failure_audit ? { failure_audit: validated.failure_audit } : {}),
      profile,
      call_meta,
      answer_interpretation_context,
      ...byproducts,
      volunteered_evidence: [],
      correction: null,
    };
  }

  if (envelope && alternative && typeof alternative === "object" && !Array.isArray(alternative) &&
      turn.next && request.inquiry.material_gaps.includes(turn.next.need_id) &&
      ((built.flow === "opening" && turn.opening?.disposition === "usable" && turn.volunteered_evidence?.length) ||
       (turn.answer && ["clear_answer", "partial_answer", "supplement", "estimate"].includes(turn.answer.classification) &&
        !turn.answer.unresolved_aspects?.length && !turn.correction && turn.intake_protection?.kind !== "valid_skip"))) {
    const alt = alternative as Record<string, unknown>;
    const parsedAlt = parseLightSpecialInterviewOutput(
      { ...envelope, next: alt.next, suggestions: alt.suggestions },
      request, input.session, binding, input.understanding, true,
    );
    if (parsedAlt.ok && parsedAlt.output.next &&
        parsedAlt.output.next.need_id !== turn.next.need_id &&
        parsedAlt.output.next.question.trim() !== turn.next.question.trim() &&
        request.inquiry.material_gaps.includes(parsedAlt.output.next.need_id)) {
      const proposal = adaptLightSpecialInterviewOutput({
        parsed: { ...turn, next: parsedAlt.output.next, suggestions: parsedAlt.output.suggestions },
        request, session: input.session, understanding: input.understanding, binding,
        d1VolunteeredCorrection: true,
      });
      const checked = proposal.ok && parsePrimaryQaModelOutput(proposal.primary, validationOptions);
      if (checked && checked.ok && checked.output.response.suggested_replies.length === 3) {
        if (built.flow === "opening") {
          // Forecast only. Bootstrap still applies the original evidence, then
          // rechecks the chosen proposal and commits through the normal gates.
          const source = input.source_turn_id;
          const selected = turn.next.need_id;
          if (source && parsedAlt.output.opening_direct_choices &&
              turn.volunteered_evidence?.some(item => item.need_id === selected)) {
            const projected = applyLightInterviewOpeningVolunteeredEvidence({
              session: cloneJson(input.session), statement: user_statement, source_turn_id: source,
              now: input.now, items: turn.volunteered_evidence,
            });
            const after = await inspectLightInterviewDeliveryReadiness({
              session: projected.session, now: input.now, persist_ok: true,
            });
            if (after.can_send_another_ordinary_question &&
                projected.accepted.some(row => row.need_id === selected) &&
                !after.material_gap_need_ids.includes(turn.next.need_id) &&
                after.material_gap_need_ids.includes(parsedAlt.output.next.need_id) &&
                !user_statement.includes(parsedAlt.output.next.question) &&
                !parsedAlt.output.suggestions.some(item => user_statement.includes(item.value))) {
              byproducts.light_output = cloneJson({
                ...turn, next: parsedAlt.output.next, suggestions: parsedAlt.output.suggestions,
              });
              validated.output.investigation_path = checked.output.investigation_path;
              validated.output.response = checked.output.response;
            }
          }
        } else {
          byproducts.alternative = {
            investigation_path: checked.output.investigation_path,
            response: checked.output.response,
          };
        }
      }
    }
  }

  if (clarification && typeof clarification === "object" && !Array.isArray(clarification) && envelope) {
    const {aspect,suggestions} = clarification as Record<string, unknown>;
    if (typeof aspect === "string" && turn.answer?.unresolved_aspects?.includes(aspect)) {
      const candidate = parseLightSpecialInterviewOutput(
        {...envelope,suggestions}, request,input.session,binding,input.understanding,true,
      );
      if (candidate.ok) {
        const checked = parsePrimaryQaModelOutput({
          ...adapted.primary,
          response:{response_text:turn.reply,suggested_replies:candidate.output.suggestions},
        },validationOptions);
        if (checked.ok && checked.output.response.suggested_replies.length === 3) {
          byproducts.clarification = {aspect,suggestions:checked.output.response.suggested_replies};
        }
      }
    }
  }
  if (forecast.length && continuation && typeof continuation === "object" &&
      !Array.isArray(continuation) && validated.output.response.suggested_replies.length === 3 &&
      !/[?？؟]/u.test(validated.output.response.response_text)) {
    const {need_id,question,reason} = continuation as Record<string,unknown>;
    if (typeof need_id === "string" && forecast.includes(need_id) &&
        typeof question === "string" && question.trim() && question.length <= 500 &&
        typeof reason === "string" && reason.trim() && reason.length <= 500) {
      byproducts.continuation = {need_id,question,reason};
    }
  }
  byproducts.volunteered_evidence = cloneJson(
    parsed.output.volunteered_evidence ?? [],
  );
  byproducts.correction = parsed.output.correction
    ? cloneJson(parsed.output.correction)
    : null;

  return {
    ok: true,
    output: validated.output,
    ...(validated.preference_error
      ? { preference_error: validated.preference_error }
      : {}),
    profile,
    call_meta: { ...call_meta, model_status: "model_success" },
    answer_interpretation_context,
    ...byproducts,
  };
}
