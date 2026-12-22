/**
 * DI21 R3-A synthetic light-interview fixtures.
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
  adaptLightInterviewOutput,
  buildLightInterviewRequest,
  parseLightInterviewOutput,
  resolveLightInterviewCurrentMessageId,
  type LightInterviewRequest,
} from "../../lib/poju/decision-intake/light-interview";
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

export const MARCUS_ROUND2_SYNTHETIC =
  "The written offer expires in three weeks, and I have not yet confirmed the relocation package.";

export const DI21_NEED_ON_TABLE = "need:dc:DIR-OPT-ON-TABLE";
export const DI21_OPTION_ROLE = "v1/dir/DIR-OPT-ON-TABLE/role/option";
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
  request_body_utf8: number;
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
    request_body_utf8: utf8Bytes(
      JSON.stringify({
        instructions: input.instructions,
        user: input.user,
      }),
    ),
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
  classification?: string;
  protectionKind?: string;
  formalQuestion?: string | null;
  selectedNeedId?: string | null;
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
  const extract =
    input.extractOption && input.statement.trim()
      ? [
          {
            kind: "reality_fact",
            source_quote: input.statement.trim(),
            role_code_hint: DI21_OPTION_ROLE,
            certainty: "explicit",
            text: input.statement.trim().slice(0, 500),
          },
        ]
      : input.extractConstraint && input.statement.trim()
        ? [
            {
              kind: "constraint",
              source_quote: input.statement.trim(),
              role_code_hint: DI21_CONSTRAINT_ROLE,
              certainty: "explicit",
              text: input.statement.trim().slice(0, 500),
              constraint_category: "financial",
              rigidity: "hard",
            },
          ]
        : [];

  return {
    answer: input.request.init_only
      ? null
      : {
          classification,
          changes: extract,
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
    need_opinions: selected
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
  return "valid_answer";
}

export function createLightPrimaryHook(input: {
  askMode?: LightAskMode;
  preferredNeedId?: string | null;
  useSecondEligible?: boolean;
  extractConstraint?: boolean;
  extractOption?: boolean;
  classification?: string;
  protectionKind?: string;
  formalQuestion?: string | null;
  selectedNeedId?: string | null;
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
    const currentId = resolveLightInterviewCurrentMessageId(
      hookInput.session,
      hookInput.user_statement,
    );
    const built = buildLightInterviewRequest({
      session: hookInput.session,
      understanding: hookInput.understanding,
      locale: hookInput.locale,
      init_only: hookInput.init_only,
      current_message: {
        id: currentId,
        text: hookInput.user_statement,
      },
    });
    if (!built.ok) {
      if (input.capture) {
        input.capture.build_error = `${built.status}:${built.reason}`;
      }
      throw new Error(`light_interview_${built.status}:${built.reason}`);
    }
    const light_output = syntheticLightOutput({
      request: built.request,
      statement: hookInput.user_statement,
      locale: hookInput.locale,
      askMode: input.askMode,
      preferredNeedId: input.preferredNeedId,
      useSecondEligible: input.useSecondEligible,
      extractConstraint: input.extractConstraint,
      extractOption: input.extractOption,
      classification: input.classification,
      protectionKind: input.protectionKind,
      formalQuestion: input.formalQuestion,
      selectedNeedId: input.selectedNeedId,
    });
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
  classification?: string;
  protectionKind?: string;
  formalQuestion?: string | null;
  selectedNeedId?: string | null;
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
  let authorizedQuestion: string | null = null;
  let answerSource: CapturedPrimaryRound["answer_source"] = null;
  let responseText: string | null = null;
  let suggestedReplies: unknown = null;
  try {
    const inbound = appendUserAuthoredMessage(input.session, {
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
          askMode: input.askMode ?? "auto",
          preferredNeedId: input.preferredNeedId,
          extractConstraint: input.extractConstraint,
          extractOption: input.extractOption,
          classification: input.classification,
          protectionKind: input.protectionKind,
          formalQuestion: input.formalQuestion,
          selectedNeedId: input.selectedNeedId,
          capture,
        }),
      },
    });
    session = turn.session;
    plan = turn.plan ?? null;
    answerSource = answerSourceForTurn(turn.session, input.sourceTurnId);
    turnResult = turn.outcome;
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
          unresolved_aspects: [],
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
  let authorizedQuestion: string | null = null;
  let answerSource: CapturedPrimaryRound["answer_source"] = null;
  let responseText: string | null = null;
  let suggestedReplies: unknown = null;
  let selectedNeedId: string | null = null;
  try {
    const inbound = appendUserAuthoredMessage(input.session, {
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
          const stub = syntheticLegacyPrimaryOutput({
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
            previousAssessment: (
              inbound.decision_understanding?.report_need_assessment?.items ?? []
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

export { parseCapturedUser, fakeLunaResult };
