/**
 * M2.4-R2 — scheduling/control metadata for unresolved model aspects,
 * goal_change confirmation, and insight_mismatch clarification.
 *
 * This is not a second Decision Context or fact store and never widens
 * authorized DIRs or confirmation authority. A goal_change is applied only
 * after explicit user confirmation, through the formal Blueprint update entry
 * (goal-change-blueprint-update.ts); this module never mutates Blueprint.
 * Items from several source turns queue here; none is silently dropped.
 */

import type { POJUSessionState } from "@/lib/poju/types";
import { sha256Hex } from "@/lib/sha256";
import { LONG_ANSWER_ASPECT_TEXT } from "./answer-interpretation";
import type {
  AdaptiveQuestionPlan,
  AnswerEvent,
  IntakeControlItem,
  PendingIntakeControl,
} from "./types";

/** Max length for IntakeControlItem.item_id (shared Goal / Topic). */
export const INTAKE_CONTROL_ITEM_ID_MAX_LEN = 100;

/** Uncertain follow-up replies allowed per control item before it closes. */
export const CONTROL_ITEM_MAX_UNCERTAIN_ATTEMPTS = 2;

const POLARITY_BLOCK_RE =
  /并非|并不|不能|不可|不要|拒绝|反对|否定|排除|[不没未无非]/;
const UNCERTAIN_RE =
  /目前无法确定|暂时无法确定|无法确定|没法确定|不确定|不明确|不清楚|不知道|说不清|暂时不确定|再想想|还没想好|unsure|maybe|perhaps/i;
const GOAL_CONFIRM_RE =
  /确认更换|确认修改|确认改|同意更换|同意修改|可以更换|更换决策目标|改决策目标|yes|confirm/i;
const GOAL_DECLINE_RE =
  /保持原来|维持原|不改|不要改|拒绝更换|不用改|仍用原来|还是原来|不更换/;

export type GoalChangeChoice = "confirm" | "decline" | "uncertain";

export function isActivePendingIntakeControl(
  control: PendingIntakeControl | null | undefined,
): boolean {
  if (!control || control.status !== "pending") return false;
  return control.items.some(
    (item) => item.status === "pending" || item.status === "uncertain",
  );
}

export function withPendingIntakeControl(
  session: POJUSessionState,
  control: PendingIntakeControl | null,
): POJUSessionState {
  return { ...session, pending_intake_control: control };
}

export function nextPendingControlItem(
  control: PendingIntakeControl,
): IntakeControlItem | null {
  if (control.resolving_item_id) {
    const current = control.items.find(
      (item) =>
        item.item_id === control.resolving_item_id &&
        (item.status === "pending" || item.status === "uncertain"),
    );
    if (current) return current;
  }
  return (
    control.items.find(
      (item) => item.status === "pending" || item.status === "uncertain",
    ) ?? null
  );
}

export function originalDecisionTargetOf(
  session: POJUSessionState,
): string | null {
  return (
    session.decision_context?.definition?.decision_question ??
    session.decision_blueprint?.decision_question ??
    session.original_question ??
    null
  );
}

/**
 * @deprecated H5-R1 — not used on the production Goal Change confirm path.
 * Formal confirm/decline authorization uses Primary `pending_control_resolution`
 * + `authorizePendingControlResolution`. Do not reintroduce as Apply authority.
 */
export function parseGoalChangeConfirmation(statement: string): GoalChangeChoice {
  const t = statement.trim();
  if (!t) return "uncertain";
  const numbered = /^([1-9]\d*)(?:[.、.)）]|\s|$)/.exec(t);
  if (numbered) {
    const rest = t.slice(numbered[0].length).trim();
    const n = Number(numbered[1]);
    if (rest && UNCERTAIN_RE.test(rest)) return "uncertain";
    if (n === 1 && rest && POLARITY_BLOCK_RE.test(rest)) return "uncertain";
    if (n === 1 && (!rest || !POLARITY_BLOCK_RE.test(rest))) return "confirm";
    if (n === 2) return "decline";
  }
  if (UNCERTAIN_RE.test(t)) return "uncertain";
  if (GOAL_DECLINE_RE.test(t)) return "decline";
  if (POLARITY_BLOCK_RE.test(t)) return "uncertain";
  if (GOAL_CONFIRM_RE.test(t) || /^(确认|是的|是|同意)$/u.test(t)) {
    return "confirm";
  }
  return "uncertain";
}

/**
 * Positive topic-accept phrases. English tokens are word-bounded; Chinese
 * accept is matched only after decline/negation spans are stripped
 * (so 不同意 ≠ 同意, 不要接受 ≠ 接受).
 */
const TOPIC_ACCEPT_RE =
  /接受(?:这个|另一个)?建议|接受(?:这个|另一个)?主题(?:范围)?|确认调整主题|确认主题范围|同意调整主题(?:范围)?|同意(?:新的)?主题(?:范围)?|\byes\b|\bconfirm(?:ed|ing)?\b|\baccept(?:ed|ing)?\b/i;
const TOPIC_KEEP_RE =
  /保持当前主题|维持当前主题|不调整主题|拒绝主题|保持主题范围|不接受|keep\s+(?:the\s+)?current(?:\s+topic)?(?:\s+scope)?|keep\s+(?:the\s+)?(?:current\s+)?scope/i;
/**
 * Chinese explicit refuse / keep-current (checked before bare 同意/接受).
 * Refusal prefixes that embed accept stems (拒绝接受… / 不能接受… / 无法接受…)
 * must be listed as complete bounded spans so strip removes them before
 * positive-accept matching — never unbounded across a later independent accept.
 */
const TOPIC_ZH_DECLINE_RE =
  /不同意(?:调整(?:主题(?:范围)?)?)?|不接受(?:这个|另一个)?(?:建议|主题(?:范围)?)?|不愿意接受(?:这个|另一个)?(?:建议|主题(?:范围)?)?|拒绝接受(?:这个|另一个)?(?:建议|主题(?:范围)?)?|拒绝调整主题(?:范围)?|不能接受(?:这个|另一个)?(?:建议|主题(?:范围)?)?|无法接受(?:这个|另一个)?(?:建议|主题(?:范围)?)?|拒绝(?:这个)?建议|拒绝主题|不调整主题|保持当前主题范围|维持当前主题/;
/**
 * Chinese negation scoped over accept / agree / confirm objects.
 * Bounded: optional intensifier + negator + optional short bridge + accept-object.
 * Never 不.*接受 — that would swallow a later independent positive clause.
 * Longer negators first (不愿意 / 不能够 / 不应该 / 不认为应该).
 */
const TOPIC_ZH_NEGATED_ACCEPT_RE =
  /(?:千万|请)?(?:不要|别|不必|不需要|无需|无须|不会|没有|未曾|不太|不能够|不能|不可以|无法|并不|不愿意|不愿|不肯|不赞成|不赞同|不认可|不支持|不想|不打算|不准备|不应该|不应|不该|不乐意|不喜欢|不认为(?:应该)?|尚未|未能|不曾|还没)(?:轻易|直接|再|去)?(?:同意调整主题(?:范围)?|同意(?:新的)?主题(?:范围)?|同意|确认调整主题|确认主题范围|确认|接受(?:这个|另一个)?(?:建议|主题(?:范围)?)|接受)/;
/**
 * English negation that scopes over accept/confirm → explicit decline
 * ("I do not accept"), not an independent polarity token.
 */
const TOPIC_NEGATED_ACCEPT_RE =
  /(?:do\s+not|don'?t|does\s+not|doesn'?t|did\s+not|didn'?t|will\s+not|won'?t|would\s+not|wouldn'?t|cannot|can'?t|should\s+not|shouldn'?t|must\s+not|mustn'?t|never|not)\s+(?:\w+\s+){0,4}(?:accept|confirm)/i;
/**
 * Independent "no" / 「不」 answer token (not the "no" inside don't / do not,
 * and not the 不 inside 不同意 which TOPIC_ZH_DECLINE_RE already covers).
 * Anchored at start or after punctuation.
 */
const TOPIC_BARE_NO_RE = /(?:^|\s*[,，.。;；:：]\s*)no\b/i;
const TOPIC_ZH_BARE_BU_RE = /(?:^|[,，.。;；:：]\s*)不(?=[,，.。;；:：\s]|$)/;
const TOPIC_UNCERTAIN_EXTRA_RE = /\bnot\s+sure\b|\bunsure\b/i;

type TopicPolaritySignals = {
  uncertain: boolean;
  /** Bare positive accept/confirm after stripping decline spans. */
  positive_accept: boolean;
  /** Keep-current / refuse / negated-accept / independent no/不. */
  decline: boolean;
};

function isTopicAcceptPhrase(text: string): boolean {
  return (
    TOPIC_ACCEPT_RE.test(text) || /^(确认|是的|是|同意|接受)$/u.test(text)
  );
}

/** Strip every match. Keep source regexes non-global so .test() is lastIndex-safe. */
function stripAllMatches(text: string, re: RegExp): string {
  const flags = re.flags.includes("g") ? re.flags : `${re.flags}g`;
  return text.replace(new RegExp(re.source, flags), " ");
}

function classifyTopicPolarity(text: string): TopicPolaritySignals {
  const uncertain =
    UNCERTAIN_RE.test(text) || TOPIC_UNCERTAIN_EXTRA_RE.test(text);
  const zhDecline = TOPIC_ZH_DECLINE_RE.test(text);
  const zhNegatedAccept = TOPIC_ZH_NEGATED_ACCEPT_RE.test(text);
  const zhBareBu = TOPIC_ZH_BARE_BU_RE.test(text);
  const enNegatedAccept = TOPIC_NEGATED_ACCEPT_RE.test(text);
  const keepOrRefuse =
    TOPIC_KEEP_RE.test(text) || GOAL_DECLINE_RE.test(text);
  const bareNo = TOPIC_BARE_NO_RE.test(text);
  const decline =
    zhDecline ||
    zhNegatedAccept ||
    zhBareBu ||
    enNegatedAccept ||
    keepOrRefuse ||
    bareNo;

  // Strip ALL decline / negation spans before positive accept so:
  // - "I do not accept" / 不要接受 / 不同意… are not also positive_accept
  // - "不要接受建议，但接受主题范围" keeps residual accept → contradiction
  // - multiple negative clauses do not leave a later negator’s accept stem
  const remainder = stripAllMatches(
    stripAllMatches(
      stripAllMatches(
        stripAllMatches(
          stripAllMatches(
            stripAllMatches(text, TOPIC_NEGATED_ACCEPT_RE),
            TOPIC_ZH_NEGATED_ACCEPT_RE,
          ),
          TOPIC_ZH_DECLINE_RE,
        ),
        TOPIC_KEEP_RE,
      ),
      TOPIC_BARE_NO_RE,
    ),
    TOPIC_ZH_BARE_BU_RE,
  );
  const positive_accept = isTopicAcceptPhrase(remainder);
  return { uncertain, positive_accept, decline };
}

/**
 * Resolve polarity classes. Accept+decline together = contradiction → uncertain.
 * Numbered 1/2 must agree with free-text polarity or the result is uncertain.
 */
function resolveTopicPolarityChoice(
  signals: TopicPolaritySignals,
  numbered: 1 | 2 | null,
  restEmpty: boolean,
): GoalChangeChoice {
  if (signals.uncertain) return "uncertain";
  // Independent accept + independent decline/no → contradiction.
  if (signals.positive_accept && signals.decline) return "uncertain";

  if (numbered === 1) {
    if (restEmpty) return "confirm";
    if (signals.decline && !signals.positive_accept) return "uncertain";
    if (signals.positive_accept && !signals.decline) return "confirm";
    return "uncertain";
  }
  if (numbered === 2) {
    if (restEmpty) return "decline";
    if (signals.positive_accept && !signals.decline) return "uncertain";
    if (signals.decline && !signals.positive_accept) return "decline";
    return "uncertain";
  }

  if (signals.decline && !signals.positive_accept) return "decline";
  if (signals.positive_accept && !signals.decline) return "confirm";
  return "uncertain";
}

/**
 * @deprecated H5-R1 — not used on the production Topic Reassessment confirm path.
 * Formal confirm/decline authorization uses Primary `pending_control_resolution`
 * + `authorizePendingControlResolution`. Do not reintroduce as Apply authority.
 * Retained only for legacy unit references; must not gate Blueprint mutation.
 */
export function parseTopicReassessmentConfirmation(
  statement: string,
): GoalChangeChoice {
  const t = statement.trim();
  if (!t) return "uncertain";

  const numbered = /^([1-9]\d*)(?:[.、.)）]|\s|$)/.exec(t);
  if (numbered) {
    const rest = t.slice(numbered[0].length).trim();
    const n = Number(numbered[1]);
    if (n !== 1 && n !== 2) return "uncertain";
    const signals = classifyTopicPolarity(rest || t);
    // Bare "1" / "2": classify the digit alone as empty rest.
    if (!rest) {
      return resolveTopicPolarityChoice(
        { uncertain: false, positive_accept: false, decline: false },
        n as 1 | 2,
        true,
      );
    }
    return resolveTopicPolarityChoice(signals, n as 1 | 2, false);
  }

  return resolveTopicPolarityChoice(classifyTopicPolarity(t), null, false);
}

/**
 * @deprecated H5-R3 — clarification uncertainty is Primary answer_interpretation.
 * Do not call from production adaptive turns. Retained for legacy tests.
 */
export function isControlClarificationUncertain(statement: string): boolean {
  const t = statement.trim();
  if (!t || t.length < 2) return true;
  return (
    /^(不知道|不清楚|不了解|没印象|不确定)$/u.test(t) || UNCERTAIN_RE.test(t)
  );
}

export function hasResolvedProposedDecisionTarget(
  item: IntakeControlItem,
): boolean {
  return Boolean(item.proposed_decision_target?.trim());
}

const controlCopy = {
  en: {
    goal: "What new decision would you like to focus on?",
    switch: "Which decision should guide the remaining questions?",
    adopt: "Switch to the proposed decision",
    keep: "Keep the current decision",
    scope: "Should the remaining questions cover these topics?",
    accept: "Accept the proposed scope",
    retain: "Keep the current scope",
    mismatch: "What would you change about this interpretation?",
    shorter: "This answer is too long to record in full. Could you send the key point in a shorter message?",
    detail: "One more detail would help with the comparison.",
    clarify: "Could you say more about this point?",
  },
  es: {
    goal: "¿En qué nueva decisión quieres centrarte?",
    switch: "¿Qué decisión debe guiar las siguientes preguntas?",
    adopt: "Cambiar a la decisión propuesta",
    keep: "Mantener la decisión actual",
    scope: "¿Quieres que las siguientes preguntas aborden estos temas?",
    accept: "Aceptar el alcance propuesto",
    retain: "Mantener el alcance actual",
    mismatch: "¿Qué cambiarías de esta interpretación?",
    shorter: "La respuesta es demasiado larga para registrarla completa. ¿Puedes resumir lo esencial?",
    detail: "Un detalle más ayudaría a comparar las opciones.",
    clarify: "¿Puedes ampliar este punto?",
  },
  fr: {
    goal: "Sur quelle nouvelle décision souhaitez-vous vous concentrer ?",
    switch: "Quelle décision doit guider les prochaines questions ?",
    adopt: "Passer à la décision proposée",
    keep: "Conserver la décision actuelle",
    scope: "Souhaitez-vous aborder ces sujets dans les prochaines questions ?",
    accept: "Accepter le périmètre proposé",
    retain: "Conserver le périmètre actuel",
    mismatch: "Que changeriez-vous dans cette interprétation ?",
    shorter: "La réponse est trop longue pour être enregistrée en entier. Pouvez-vous résumer le point essentiel ?",
    detail: "Une précision aiderait à comparer les options.",
    clarify: "Pouvez-vous préciser ce point ?",
  },
  de: {
    goal: "Um welche neue Entscheidung soll es gehen?",
    switch: "Welche Entscheidung soll für die nächsten Fragen maßgeblich sein?",
    adopt: "Zur vorgeschlagenen Entscheidung wechseln",
    keep: "Bei der bisherigen Entscheidung bleiben",
    scope: "Sollen die nächsten Fragen diese Themen behandeln?",
    accept: "Vorgeschlagenen Umfang übernehmen",
    retain: "Bisherigen Umfang beibehalten",
    mismatch: "Was würden Sie an dieser Einschätzung ändern?",
    shorter: "Die Antwort ist zu lang, um sie vollständig zu speichern. Können Sie den Kernpunkt kurz zusammenfassen?",
    detail: "Ein weiteres Detail würde den Vergleich erleichtern.",
    clarify: "Können Sie diesen Punkt näher erläutern?",
  },
};

function questionTextForItem(
  item: IntakeControlItem,
  originalTarget: string | null,
  locale: string,
): string {
  const lang = locale.toLowerCase().split(/[-_]/)[0];
  if (lang !== "zh") {
    const copy = controlCopy[lang === "es" || lang === "fr" || lang === "de" ? lang : "en"];
    if (item.kind === "goal_change") {
      if (!hasResolvedProposedDecisionTarget(item)) return copy.goal;
      return [
        copy.switch,
        "1. " + copy.adopt + " — " + item.proposed_decision_target!.trim(),
        "2. " + copy.keep + (originalTarget ? " — " + originalTarget : ""),
      ].join("\n\n");
    }
    if (item.kind === "topic_reassessment") {
      return [copy.scope, item.topic_reassessment_binding?.validated_topic_codes?.join(", "),
        "1. " + copy.accept, "2. " + copy.retain].filter(Boolean).join("\n\n");
    }
    if (item.kind === "insight_mismatch") return item.text + "\n\n" + copy.mismatch;
    if (item.text === LONG_ANSWER_ASPECT_TEXT) return copy.shorter;
    const aspect = item.text.trim();
    if (!aspect || /[\u3400-\u9fff]/u.test(aspect)) return copy.clarify;
    return /[?？؟]$/u.test(aspect)
      ? copy.detail + "\n\n" + aspect
      : aspect + "\n\n" + copy.clarify;
  }
  if (item.kind === "goal_change") {
    const current = originalTarget?.trim() || "（当前目标未单独记录）";
    if (!hasResolvedProposedDecisionTarget(item)) {
      return [
        "你提出要更换决策目标，但还没有给出可核对的新目标原文。",
        "",
        `当前决策目标仍是：「${current}」`,
        "",
        "请直接重述你建议的新决策目标，使用你自己的原话，不要用转述或推断。",
        "",
        "在明确新目标之前，系统不会询问是否确认更换，也不会修改调查蓝图或决策定义。",
      ].join("\n");
    }
    const proposed = item.proposed_decision_target!.trim();
    return [
      "你提出将决策目标改为以下内容：",
      "",
      `「${proposed}」`,
      "",
      `当前决策目标仍是：「${current}」`,
      "",
      "是否确认更换当前决策目标？确认后会按新目标更新调查蓝图（旧版本保留在历史记录中），并重新规划接下来的问题；不确认则保持原目标不变。",
      "",
      "1. 确认更换决策目标",
      "2. 保持原来的决策目标",
    ].join("\n");
  }
  if (item.kind === "topic_reassessment") {
    const codes =
      item.topic_reassessment_binding?.validated_topic_codes?.join("、") ||
      "（未记录）";
    return [
      "系统识别到当前决策主题可能已经变化，建议将正式调查主题调整为：",
      "",
      `「${codes}」`,
      "",
      "在你确认之前，正式调查蓝图与调查范围不会改变。",
      "确认后会按新主题集合重建正式调查范围；拒绝则保持当前主题范围。",
      "",
      "1. 接受建议的主题范围",
      "2. 保持当前主题范围",
    ].join("\n");
  }
  if (item.kind === "insight_mismatch") {
    return [
      "你提到当前理解或分析与你的实际情况不一致：",
      "",
      `「${item.text}」`,
      "",
      "请具体说明哪些地方不一致，或补充需要纠正的内容。在澄清之前，系统不会把模型推断写成事实，也不会自动修改调查蓝图。",
    ].join("\n");
  }
  if (item.text === LONG_ANSWER_ASPECT_TEXT) {
    return `${LONG_ANSWER_ASPECT_TEXT}。这次的回答尚未写入决策上下文。`;
  }
  return `为了更准确地比较，还需要了解一点。\n\n${item.text}`;
}

export function controlSourceTurnIds(control: PendingIntakeControl): string[] {
  const ids = new Set<string>([control.source_turn_id, ...(control.source_turn_ids ?? [])]);
  for (const item of control.items) {
    ids.add(item.source_turn_id);
    if (item.target_source_turn_id) ids.add(item.target_source_turn_id);
    if (item.last_revise_turn_id) ids.add(item.last_revise_turn_id);
  }
  return [...ids].filter(Boolean);
}

/** Record a handled turn on an active control so duplicate submits replay without Primary. */
export function withControlSourceTurn(
  control: PendingIntakeControl,
  turnId: string,
): PendingIntakeControl {
  const t = turnId.trim();
  if (!t) return control;
  if (controlSourceTurnIds(control).includes(t)) return control;
  const existing = control.source_turn_ids ?? [];
  return {
    ...control,
    source_turn_ids: [...existing, t],
  };
}

/**
 * H5-R1-FU3: shared Goal/Topic revised proposal identity.
 * Revision suffix is never truncated; long origins use a stable hash so lineages
 * do not collide after prefix truncation.
 */
export function mintRevisedProposalItemId(input: {
  proposal_origin_item_id: string;
  proposal_revision: number;
}): string {
  const rev = Math.max(1, Math.floor(Number(input.proposal_revision) || 1));
  const suffix = `_r${rev}`;
  const maxBody = INTAKE_CONTROL_ITEM_ID_MAX_LEN - suffix.length;
  const sanitized = String(input.proposal_origin_item_id ?? "")
    .replace(/[^A-Za-z0-9_#:-]/g, "_")
    .replace(/_r\d+$/u, "");
  const origin = sanitized.length > 0 ? sanitized : "proposal";
  if (origin.length <= maxBody) {
    return `${origin}${suffix}`;
  }
  const digest = sha256Hex(new TextEncoder().encode(origin)).slice(0, 10);
  const prefixBudget = maxBody - 1 - digest.length;
  const prefix = origin.slice(0, Math.max(1, prefixBudget));
  return `${prefix}_${digest}${suffix}`;
}

/** Synthetic Primary-generated turn ids must never count as user provenance. */
export function isSyntheticPrimarySourceTurnId(turnId: string): boolean {
  return /^primary_/i.test(String(turnId ?? "").trim());
}

/**
 * H5-R1-FU4: Topic proposals require attributable raw user provenance
 * (original source_* or a successful last_revise_*). Model text / item.text
 * never qualifies.
 */
export function hasAttributableTopicProposalProvenance(
  item: IntakeControlItem,
): boolean {
  if (item.kind !== "topic_reassessment") return true;
  const reviseTurn = item.last_revise_turn_id?.trim() ?? "";
  const reviseStmt = item.last_revise_statement?.trim() ?? "";
  if (
    reviseTurn &&
    reviseStmt &&
    !isSyntheticPrimarySourceTurnId(reviseTurn)
  ) {
    return true;
  }
  const turn = item.source_turn_id?.trim() ?? "";
  const stmt = item.source_statement?.trim() ?? "";
  return Boolean(turn && stmt && !isSyntheticPrimarySourceTurnId(turn));
}

/**
 * Provenance of the proposal that would actually be Applied (latest target /
 * revise when present; otherwise the original raw proposal).
 */
export function appliedProposalProvenance(item: IntakeControlItem): {
  proposal_source_turn_id: string;
  proposal_statement: string;
} {
  if (item.kind === "goal_change") {
    const turn = item.target_source_turn_id?.trim();
    const stmt = item.target_source_statement?.trim();
    if (turn && stmt) {
      return {
        proposal_source_turn_id: turn,
        proposal_statement: stmt.slice(0, 2000),
      };
    }
    return {
      proposal_source_turn_id: item.source_turn_id,
      proposal_statement: (item.source_statement ?? item.text).slice(0, 2000),
    };
  }

  // Topic: never substitute model text / control prompt for raw user statement.
  const reviseTurn = item.last_revise_turn_id?.trim() ?? "";
  const reviseStmt = item.last_revise_statement?.trim() ?? "";
  if (
    reviseTurn &&
    reviseStmt &&
    !isSyntheticPrimarySourceTurnId(reviseTurn)
  ) {
    return {
      proposal_source_turn_id: reviseTurn,
      proposal_statement: reviseStmt.slice(0, 2000),
    };
  }
  const turn = item.source_turn_id?.trim() ?? "";
  const stmt = item.source_statement?.trim() ?? "";
  if (turn && stmt && !isSyntheticPrimarySourceTurnId(turn)) {
    return {
      proposal_source_turn_id: turn,
      proposal_statement: stmt.slice(0, 2000),
    };
  }
  return {
    proposal_source_turn_id: turn,
    proposal_statement: "",
  };
}

/**
 * H5-R1-FU2/FU3: revise in-flight goal proposal identity + provenance.
 * Never Applies Blueprint; mints a new item_id so prior accepts cannot authorize.
 */
export function reviseGoalChangePending(input: {
  control: PendingIntakeControl;
  item: IntakeControlItem;
  proposed_decision_target: string;
  revise_turn_id: string;
  revise_statement: string;
}): { control: PendingIntakeControl; item: IntakeControlItem } {
  const nextRevision = (input.item.proposal_revision ?? 1) + 1;
  const origin = input.item.proposal_origin_item_id ?? input.item.item_id;
  const updatedItem: IntakeControlItem = {
    ...input.item,
    item_id: mintRevisedProposalItemId({
      proposal_origin_item_id: origin,
      proposal_revision: nextRevision,
    }),
    proposal_origin_item_id: origin,
    proposal_revision: nextRevision,
    last_revise_turn_id: input.revise_turn_id,
    last_revise_statement: input.revise_statement.slice(0, 2000),
    // Preserve original proposal turn; revise provenance is last_revise_*.
    source_turn_id: input.item.source_turn_id,
    proposed_decision_target: input.proposed_decision_target,
    target_source_turn_id: input.revise_turn_id,
    target_source_statement: input.revise_statement.slice(0, 2000),
    status: "pending",
    attempts: 0,
  };
  const items = input.control.items.map((row) =>
    row.item_id === input.item.item_id ? updatedItem : row,
  );
  const control = withControlSourceTurn(
    {
      ...input.control,
      items,
      clarification_plan: null,
      clarification_plan_id: null,
      resolving_item_id: updatedItem.item_id,
      status: "pending",
    },
    input.revise_turn_id,
  );
  return { control, item: updatedItem };
}

/**
 * Record one uncertain follow-up for a control item. Below the bound it stays
 * "uncertain" (same plan re-presented); at the bound it becomes the terminal
 * "closed_uncertain" and is never asked again.
 */
export function recordUncertainControlAttempt(
  control: PendingIntakeControl,
  item: IntakeControlItem,
): { control: PendingIntakeControl; terminal: boolean } {
  const attempts = (item.attempts ?? 0) + 1;
  const terminal = attempts >= CONTROL_ITEM_MAX_UNCERTAIN_ATTEMPTS;
  const items = control.items.map((row) =>
    row.item_id === item.item_id
      ? { ...row, attempts, status: terminal ? ("closed_uncertain" as const) : ("uncertain" as const) }
      : row,
  );
  return { control: { ...control, items }, terminal };
}

function planIdForItem(control: PendingIntakeControl, item: IntakeControlItem): string {
  const stage =
    item.kind === "goal_change" && !hasResolvedProposedDecisionTarget(item)
      ? "goal_change_restate"
      : item.kind;
  return `qp_intake_control_${stage}_${control.source_turn_id}_${item.item_id}`.slice(
    0,
    120,
  );
}

export function buildIntakeControlPlan(input: {
  session: POJUSessionState;
  control: PendingIntakeControl;
  now: string;
  item?: IntakeControlItem | null;
}): AdaptiveQuestionPlan | null {
  const item = input.item ?? nextPendingControlItem(input.control);
  if (!item) return null;
  const expectedId = planIdForItem(input.control, item);
  if (
    input.control.clarification_plan &&
    input.control.clarification_plan.plan_id === expectedId
  ) {
    return input.control.clarification_plan;
  }
  const last = input.session.decision_understanding?.last_sent_question;
  const sibling = input.control.items.find(
    (other) =>
      other.source_turn_id === item.source_turn_id &&
      (other.authorized_dir_ids?.length ?? 0) > 0,
  );
  const dirIds =
    (item.authorized_dir_ids?.length ?? 0) > 0
      ? [...(item.authorized_dir_ids ?? [])]
      : sibling
        ? [...(sibling.authorized_dir_ids ?? [])]
        : last
          ? [...last.dir_ids]
          : [];
  const ddrIds = last ? [...last.ddr_ids] : [];
  if (dirIds.length === 0 && ddrIds.length === 0) {
    return null;
  }
  const codes =
    (item.authorized_role_codes?.length ?? 0) > 0
      ? [...(item.authorized_role_codes ?? [])]
      : last?.fact_role_codes
        ? [...last.fact_role_codes]
        : [];
  const budget = input.session.decision_understanding?.budget;
  return {
    plan_id: expectedId,
    candidate_id: `cq_intake_control_${item.kind}_${input.control.source_turn_id}_${item.item_id}`.slice(
      0,
      120,
    ),
    direction_id: last?.direction_id ?? "",
    ddr_ids: ddrIds,
    dir_ids: dirIds,
    fact_role_codes: [...codes],
    missing_info: item.kind,
    decision_value: "supporting",
    ask_now_reason:
      item.kind === "goal_change" && !hasResolvedProposedDecisionTarget(item)
        ? "pending_intake_control_goal_change_restate"
        : `pending_intake_control_${item.kind}`,
    expected_info:
      item.kind === "goal_change"
        ? hasResolvedProposedDecisionTarget(item)
          ? "请确认是否更换决策目标"
          : "请重述建议的新决策目标"
        : item.kind === "topic_reassessment"
          ? "请确认是否调整正式调查主题范围"
          : "请澄清当前未决项",
    depth: 0,
    // Confirming the user's own target/topic change is not an investigation question.
    budget_cost:
      item.kind === "goal_change" || item.kind === "topic_reassessment" ? 0 : 1,
    remaining_hard_budget: budget?.remaining_hard_budget ?? 0,
    gate_class: "P0",
    scope_boundary:
      "Only currently authorized roles and DIRs of the actually-sent question; no Blueprint expansion",
    rationale: `Deterministic intake-control follow-up for ${item.kind}`,
    question_text: questionTextForItem(
      item,
      input.control.original_decision_target ?? originalDecisionTargetOf(input.session),
      input.session.locked_output_locale ?? "en",
    ),
    built_at: input.now,
    scoring_path: `pending_intake_control→deterministic_${item.kind}`,
    conflict_clarification: null,
    collection_mode: "clarification",
  };
}

export function isIntakeControlPlan(plan: AdaptiveQuestionPlan | null | undefined): boolean {
  if (!plan) return false;
  return (
    String(plan.ask_now_reason ?? "").includes("pending_intake_control") ||
    String(plan.scoring_path ?? "").includes("pending_intake_control")
  );
}

export function controlFromAnswerEvent(input: {
  session: POJUSessionState;
  event: AnswerEvent;
  statement: string;
  now: string;
}): PendingIntakeControl | null {
  const items = (input.event.control_items ?? []).filter(
    (item) => item.text.trim().length > 0,
  );
  if (items.length === 0) return null;
  const original_decision_target = originalDecisionTargetOf(input.session);
  const resolving = items[0]!;
  const seed: PendingIntakeControl = {
    status: "pending",
    source_turn_id: input.event.client_turn_id,
    original_statement: input.statement.slice(0, 2000),
    original_classification: input.event.classification,
    items: items.map((item) => ({ ...item, status: "pending" })),
    clarification_plan: null,
    clarification_plan_id: null,
    resolving_item_id: resolving.item_id,
    entered_controlled_blueprint_update: false,
    original_decision_target,
    last_resolved_turn_id: null,
  };
  const plan = buildIntakeControlPlan({
    session: input.session,
    control: seed,
    now: input.now,
    item: resolving,
  });
  if (!plan) return seed;
  return {
    ...seed,
    clarification_plan: plan,
    clarification_plan_id: plan.plan_id,
  };
}

const aspectKey = (text: string) => text.replace(/[\s「」『』"“”'‘’。，,.!！?？]/gu, "");

export function mergeIntakeControl(
  existing: PendingIntakeControl | null | undefined,
  incomingRaw: PendingIntakeControl,
): PendingIntakeControl {
  // An aspect already queued or handled in this control is never queued again.
  const knownAspects = new Set(
    (existing?.items ?? [])
      .filter((item) => item.kind === "unresolved_aspect")
      .map((item) => aspectKey(item.text)),
  );
  const incomingItems = incomingRaw.items.filter((item) => {
    if (item.kind !== "unresolved_aspect") return true;
    const key = aspectKey(item.text);
    if (knownAspects.has(key)) return false;
    knownAspects.add(key);
    return true;
  });
  const incoming: PendingIntakeControl =
    incomingItems.length === incomingRaw.items.length
      ? incomingRaw
      : { ...incomingRaw, items: incomingItems };
  if (!existing || !isActivePendingIntakeControl(existing)) {
    if (!existing) return incoming;
    if (incoming.items.length === 0) return existing;
    const incomingIds = new Set(incoming.items.map((item) => item.item_id));
    const handled = existing.items.filter(
      (item) =>
        item.status !== "pending" && item.status !== "uncertain" && !incomingIds.has(item.item_id),
    );
    return {
      ...incoming,
      items: [...handled, ...incoming.items],
      ...(existing.resolution_records?.length
        ? { resolution_records: [...existing.resolution_records] }
        : {}),
    };
  }
  if (existing.source_turn_id !== incoming.source_turn_id) {
    // Queue behind the active item; never drop a later turn's control items.
    const seen = new Set(existing.items.map((item) => item.item_id));
    return {
      ...existing,
      status: "pending",
      items: [...existing.items, ...incoming.items.filter((item) => !seen.has(item.item_id))],
      source_turn_ids: [
        ...new Set([...controlSourceTurnIds(existing), incoming.source_turn_id]),
      ],
    };
  }
  const seen = new Set(existing.items.map((item) => item.item_id));
  const items = [...existing.items];
  for (const item of incoming.items) {
    if (!seen.has(item.item_id)) {
      seen.add(item.item_id);
      items.push(item);
    }
  }
  const resolving =
    (existing.resolving_item_id &&
      items.find(
        (item) =>
          item.item_id === existing.resolving_item_id &&
          (item.status === "pending" || item.status === "uncertain"),
      )) ||
    items.find((item) => item.status === "pending" || item.status === "uncertain") ||
    null;
  return {
    ...existing,
    items,
    resolving_item_id: resolving?.item_id ?? existing.resolving_item_id,
    clarification_plan: existing.clarification_plan ?? incoming.clarification_plan,
    clarification_plan_id:
      existing.clarification_plan_id ?? incoming.clarification_plan_id,
    status: resolving ? "pending" : existing.status,
  };
}

export function attachIntakeControlFromEvent(
  session: POJUSessionState,
  event: AnswerEvent,
  statement: string,
  now: string,
): POJUSessionState {
  const incoming = controlFromAnswerEvent({ session, event, statement, now });
  if (!incoming) return session;
  const existing = session.pending_intake_control;
  const merged = mergeIntakeControl(existing, incoming);
  const resolving = nextPendingControlItem(merged);
  const plan =
    (merged.clarification_plan &&
    resolving &&
    merged.resolving_item_id === resolving.item_id
      ? merged.clarification_plan
      : null) ??
    buildIntakeControlPlan({ session, control: merged, now, item: resolving });
  const control: PendingIntakeControl = plan
    ? {
        ...merged,
        clarification_plan: plan,
        clarification_plan_id: plan.plan_id,
        resolving_item_id: resolving?.item_id ?? merged.resolving_item_id,
      }
    : merged;
  return withPendingIntakeControl(session, control);
}

export function updateControlItemStatus(
  control: PendingIntakeControl,
  itemId: string,
  status: IntakeControlItem["status"],
  extras?: Partial<PendingIntakeControl>,
): PendingIntakeControl {
  const items = control.items.map((item) =>
    item.item_id === itemId ? { ...item, status } : item,
  );
  const next = {
    ...control,
    ...extras,
    items,
  };
  const resolving = nextPendingControlItem(next);
  const stillPending = Boolean(resolving);
  return {
    ...next,
    status: stillPending ? "pending" : "resolved",
    resolving_item_id: resolving?.item_id ?? null,
    clarification_plan: stillPending ? next.clarification_plan : null,
    clarification_plan_id: stillPending ? next.clarification_plan_id : null,
  };
}

export function controlWithPlan(
  session: POJUSessionState,
  control: PendingIntakeControl,
  now: string,
  item?: IntakeControlItem | null,
): PendingIntakeControl {
  const resolving = item ?? nextPendingControlItem(control);
  if (!resolving) {
    return {
      ...control,
      status: "resolved",
      clarification_plan: null,
      clarification_plan_id: null,
      resolving_item_id: null,
    };
  }
  const plan = buildIntakeControlPlan({
    session,
    control,
    now,
    item: resolving,
  });
  return {
    ...control,
    status: "pending",
    resolving_item_id: resolving.item_id,
    clarification_plan: plan,
    clarification_plan_id: plan?.plan_id ?? null,
  };
}
