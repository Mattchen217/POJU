/**
 * M2.4-R2-FU3 — pending answer resolution and deterministic clarification.
 * Scheduling state only. Never a second Decision Context or fact source.
 * Clarification questions are generated deterministically (no new LLM call).
 * Each clarification turn resolves exactly one pending item by stable item_id.
 */

import type { POJUSessionState } from "@/lib/poju/types";
import type {
  AdaptiveQuestionPlan,
  AnswerEvent,
  AnswerSourceRecord,
  ModelAnswerDraft,
  FinalReviewCPendingBind,
  PendingAnswerResolution,
  PendingRejectedItem,
  ProposedWrite,
  UnresolvedAnswerItem,
  UnresolvedAnswerReason,
} from "./types";
import {
  answerEventFromModelDraft,
  isValidConstraintMetadata,
  locateSourceQuote,
  unresolvedItemId,
} from "./answer-interpretation";

export { unresolvedItemId };

export const ROLE_BINDING_UNRESOLVED_REASONS: readonly UnresolvedAnswerReason[] = [
  "unlocated_role_code",
  "unauthorized_role_code",
  "illegal_role_code",
] as const;

export const CONTINUABLE_UNRESOLVED_REASONS: readonly UnresolvedAnswerReason[] = [
  "unlocated_role_code",
  "unauthorized_role_code",
  "illegal_role_code",
  "unclear_certainty",
  "estimated_constraint_not_persistable",
  "definition_patch_not_persistable",
] as const;

const ROLE_CODE_RE = /^v1\/dir\/([^/]+)\/role\/([^/]+)$/;

const UNCLEAR_RE =
  /^(不确定|不知道|不清楚|不了解|没印象|无法确定|没法确定|说不清|暂时不确定|目前无法确定|unsure|no\s*idea|i\s*don'?t\s*know)([!。！?\s]|$)/i;
const REFUSED_RE =
  /^(不想说|不愿回答|不想回答|跳过|拒绝澄清|不想澄清|暂时不处理|拒绝处理|skip|decline|prefer\s*not|no\s*comment)([!。！?\s]|$)/i;

export function isRoleBindingReason(reason: UnresolvedAnswerReason): boolean {
  return (ROLE_BINDING_UNRESOLVED_REASONS as readonly string[]).includes(reason);
}

export function isContinuableUnresolvedReason(
  reason: UnresolvedAnswerReason,
): boolean {
  return (CONTINUABLE_UNRESOLVED_REASONS as readonly string[]).includes(reason);
}

export function roleBindingUnresolvedItems(
  items: UnresolvedAnswerItem[] | undefined | null,
): UnresolvedAnswerItem[] {
  if (!items || items.length === 0) return [];
  return items.filter((item) => isRoleBindingReason(item.reason));
}

export function continuableUnresolvedItems(
  items: UnresolvedAnswerItem[] | undefined | null,
): UnresolvedAnswerItem[] {
  if (!items || items.length === 0) return [];
  return items.filter((item) => isContinuableUnresolvedReason(item.reason));
}

export function ensureUnresolvedItemId(
  item: UnresolvedAnswerItem,
  index: number,
): UnresolvedAnswerItem {
  if (item.item_id && item.item_id.trim()) return item;
  return {
    ...item,
    item_id: unresolvedItemId(item.source_turn_id, index),
  };
}

export function normalizePendingItems(
  items: UnresolvedAnswerItem[] | undefined | null,
): UnresolvedAnswerItem[] {
  return (items ?? []).map((item, index) => ensureUnresolvedItemId(item, index));
}

export function nextResolvingItem(
  pending: PendingAnswerResolution,
): UnresolvedAnswerItem | null {
  const items = normalizePendingItems(pending.unresolved_items);
  if (pending.resolving_item_id) {
    const hit = items.find((item) => item.item_id === pending.resolving_item_id);
    if (hit) return hit;
  }
  return items[0] ?? null;
}

export type RoleChoiceParse =
  | { ok: true; role_code: string }
  | { ok: false; reason: "unclear" | "refused" | "unauthorized" };

export type CertaintyChoiceParse =
  | { ok: true; certainty: "explicit" | "estimated" | "unclear" }
  | { ok: false; reason: "unclear" | "refused" };

export type ConstraintConfirmParse =
  | { ok: true; confirmed: boolean; still_uncertain: boolean }
  | { ok: false; reason: "unclear" | "refused" };

export type DefinitionPatchChoiceParse =
  | { ok: true; as_fact: boolean }
  | { ok: false; reason: "unclear" | "refused" };

export type AuthorizedRoleOption = {
  index: number;
  role_code: string;
  role: string;
  dir_id: string;
  need: string;
  aliases: string[];
};

export function isActivePendingAnswerResolution(
  pending: PendingAnswerResolution | null | undefined,
): boolean {
  if (!pending) return false;
  if (pending.status !== "pending") return false;
  return normalizePendingItems(pending.unresolved_items).length > 0;
}

export function asTerminalRejectedPending(
  pending: PendingAnswerResolution,
): PendingAnswerResolution {
  return {
    ...pending,
    status: "rejected",
    unresolved_items: [],
    clarification_plan: null,
    clarification_plan_id: null,
    resolving_item_id: null,
  };
}

export function isPendingClarificationPlan(
  plan: AdaptiveQuestionPlan | null | undefined,
): boolean {
  if (!plan) return false;
  return (
    String(plan.ask_now_reason ?? "").includes("pending_answer_resolution") ||
    String(plan.scoring_path ?? "").includes("pending_answer_resolution") ||
    /(?:^|_)clarify(?:_|$)/.test(plan.plan_id) ||
    plan.plan_id.startsWith("qp_role_clarify") ||
    plan.plan_id.startsWith("qp_certainty_clarify") ||
    plan.plan_id.startsWith("qp_constraint_clarify") ||
    plan.plan_id.startsWith("qp_defpatch_clarify")
  );
}

export function authorizedRoleOptions(
  session: POJUSessionState,
  codes: string[],
): AuthorizedRoleOption[] {
  const dc = session.decision_context;
  const out: AuthorizedRoleOption[] = [];
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i]!;
    const m = ROLE_CODE_RE.exec(code);
    if (!m) continue;
    const dir_id = m[1]!;
    const role = m[2]!;
    const need =
      dc?.dirs.find((d) => d.dir_id === dir_id)?.need?.trim() || dir_id;
    const aliases: string[] = [];
    if (isWorkRelatedOption(role, dir_id, need)) aliases.push("工作角色");
    out.push({ index: i + 1, role_code: code, role, dir_id, need, aliases });
  }
  return out;
}

/**
 * @deprecated H5-R2 — production Pending Answer semantics are Primary-owned.
 * Kept only for historical test / export compatibility. Do not call from
 * production clarification paths.
 */
export function isClarificationRefusal(statement: string): boolean {
  const t = statement.trim();
  if (!t) return false;
  if (REFUSED_RE.test(t) || t === "跳过" || t === "不想澄清" || t === "拒绝澄清") {
    return true;
  }
  return false;
}

const CLAUSE_SPLIT_RE = /而是|但是|不过|可是|但|,|，|。|;|；|！|!|？|\?/;

const NEGATION_CUES_RE =
  /不能确认|无法确认|不可以|不能写入|不可写入|不要写入|不确认|不认为|不觉得|不认可|不确定|不明确|不选|不是|并不|并非|没有|不对|排除|否定|未必/;

const UNCERTAINTY_CUES_RE =
  /目前无法确定|暂时无法确定|无法确定|没法确定|不确定|不明确|不清楚|不知道|说不清|暂时不确定|unsure|no\s*idea|i\s*don'?t\s*know/i;

const HEDGE_CUES_RE =
  /我不确定是不是|不确定是不是|是不是|可能|也许|大概|好像|似乎|不一定|不好说|不太确定/;

function isWorkRelatedOption(role: string, dir_id: string, need: string): boolean {
  return /工作|在职|status_quo|STATUS-QUO/i.test(`${role} ${dir_id} ${need}`);
}

function splitClauses(text: string): string[] {
  const parts = text
    .split(CLAUSE_SPLIT_RE)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return parts.length > 0 ? parts : [text.trim()].filter(Boolean);
}

function standaloneNumber(statement: string): number | null {
  const t = statement.trim();
  const numbered = /^([1-9]\d*)(?:[.、.)）]|\s|$)/.exec(t);
  if (!numbered) return null;
  const rest = t.slice(numbered[0].length).trim();
  if (rest && (NEGATION_CUES_RE.test(rest) || UNCERTAINTY_CUES_RE.test(rest) || HEDGE_CUES_RE.test(rest))) {
    return null;
  }
  return Number(numbered[1]);
}

function hasExplicitCertaintyNegation(t: string): boolean {
  return (
    /不明确/.test(t) ||
    /不认为.{0,16}明确/.test(t) ||
    /不觉得.{0,16}明确/.test(t) ||
    /不是明确/.test(t) ||
    /并非明确/.test(t) ||
    /并不明确/.test(t) ||
    /算不上明确/.test(t) ||
    /不算明确/.test(t)
  );
}

function hasUncertaintyExpression(t: string): boolean {
  return UNCERTAINTY_CUES_RE.test(t) || hasExplicitCertaintyNegation(t);
}

function hasEstimateExpression(t: string): boolean {
  return /(个人估计|仍然只是估计|仍然是估计|只是估计|还是估计|estimated|user_estimate)/i.test(
    t,
  );
}

function estimateNegated(t: string): boolean {
  return /不是.{0,8}估计|不认为.{0,10}估计|并非.{0,8}估计/.test(t);
}

function hasExplicitCertaintyAffirm(t: string): boolean {
  // Never treat a bare 明确 as affirmation — 不明确 would otherwise match.
  return /(明确事实|明确陈述|明确约束|这是明确|explicit|user_asserted)/i.test(t);
}

function writeActionPolarityBlocked(statement: string): boolean {
  // Shared conservative polarity gate for definition-patch and
  // constraint-confirmation write decisions.
  //
  // Inspects the complete user response, not a fixed list of complete
  // negative sentences. Broad negation / refusal / opposition markers
  // (including the particles 不/没/未/无/非 and compounds such as
  // 并非/并不/不能/不可/不要, plus 拒绝/反对/否定/排除) block an
  // affirmative write. Unknown negative verbs such as 不赞同 are
  // caught by the particle 不; this is not a verb whitelist.
  //
  // Whole-response scan in relation to the proposed write action: a
  // later affirmative substring does not withdraw an earlier marker.
  // Mixed or uncertain polarity fails closed. False negatives on
  // complicated legitimate positives are accepted; numbered
  // clarification choices remain the unambiguous affirmative path.
  return /并非|并不|不能|不可|不要|拒绝|反对|否定|排除|[不没未无非]/.test(
    statement,
  );
}

function hasConstraintConfirmAffirm(t: string): boolean {
  if (/^(确认|是的|yes)$/i.test(t.trim())) return true;
  return /(确认这是明确约束|确认为明确|改为明确|可以写入|确认这是明确)/.test(t);
}

function optionMentioned(fragment: string, option: AuthorizedRoleOption): boolean {
  if (!fragment) return false;
  if (fragment === option.role_code || fragment.includes(option.role_code)) return true;
  if (option.role && (fragment === option.role || fragment.includes(option.role))) {
    return true;
  }
  if (fragment.includes(option.dir_id)) return true;
  if (option.need.length >= 4 && fragment.includes(option.need)) return true;
  return option.aliases.some((alias) => alias.length > 0 && fragment.includes(alias));
}

/**
 * @deprecated H5-R2 — production Pending Answer semantics are Primary-owned.
 * Kept only for historical test / export compatibility.
 */
export function parseClarificationRoleChoice(
  statement: string,
  options: AuthorizedRoleOption[],
): RoleChoiceParse {
  const t = statement.trim();
  if (!t) return { ok: false, reason: "unclear" };
  if (isClarificationRefusal(t)) return { ok: false, reason: "refused" };
  if (
    hasUncertaintyExpression(t) ||
    HEDGE_CUES_RE.test(t) ||
    t === "不确定" ||
    t === "不知道" ||
    t === "不清楚"
  ) {
    return { ok: false, reason: "unclear" };
  }

  const numbered = standaloneNumber(t);
  if (numbered != null) {
    const hit = options.find((o) => o.index === numbered);
    if (hit) return { ok: true, role_code: hit.role_code };
  }

  const exactCodes = options.filter(
    (o) => t === o.role_code || t.includes(o.role_code),
  );
  if (exactCodes.length === 1 && !NEGATION_CUES_RE.test(t)) {
    return { ok: true, role_code: exactCodes[0]!.role_code };
  }
  if (exactCodes.length > 1) return { ok: false, reason: "unclear" };

  const affirmed = new Set<string>();
  const negated = new Set<string>();
  for (const clause of splitClauses(t)) {
    const mentioned = options.filter((o) => optionMentioned(clause, o));
    if (NEGATION_CUES_RE.test(clause)) {
      for (const option of mentioned) negated.add(option.role_code);
      continue;
    }
    for (const option of mentioned) affirmed.add(option.role_code);
  }
  for (const code of [...affirmed]) {
    if (negated.has(code)) affirmed.delete(code);
  }
  if (affirmed.size === 1) {
    const code = [...affirmed][0]!;
    if (options.some((option) => option.role_code === code)) {
      return { ok: true, role_code: code };
    }
    return { ok: false, reason: "unauthorized" };
  }
  return { ok: false, reason: "unclear" };
}

/**
 * @deprecated H5-R2 — production Pending Answer semantics are Primary-owned.
 * Kept only for historical test / export compatibility.
 */
export function parseCertaintyChoice(statement: string): CertaintyChoiceParse {
  const t = statement.trim();
  if (!t) return { ok: false, reason: "unclear" };
  if (isClarificationRefusal(t)) return { ok: false, reason: "refused" };

  const numbered = standaloneNumber(t);
  if (numbered === 1) return { ok: true, certainty: "explicit" };
  if (numbered === 2) return { ok: true, certainty: "estimated" };
  if (numbered === 3) return { ok: true, certainty: "unclear" };

  if (hasUncertaintyExpression(t)) {
    return { ok: true, certainty: "unclear" };
  }
  if (hasEstimateExpression(t) && !estimateNegated(t)) {
    return { ok: true, certainty: "estimated" };
  }
  if (hasExplicitCertaintyAffirm(t) && !hasExplicitCertaintyNegation(t)) {
    return { ok: true, certainty: "explicit" };
  }
  return { ok: false, reason: "unclear" };
}

/**
 * @deprecated H5-R2 — production Pending Answer semantics are Primary-owned.
 * Kept only for historical test / export compatibility.
 */
export function parseConstraintConfirmChoice(
  statement: string,
): ConstraintConfirmParse {
  const t = statement.trim();
  if (!t) return { ok: false, reason: "unclear" };
  if (isClarificationRefusal(t)) return { ok: false, reason: "refused" };

  const numbered = standaloneNumber(t);
  if (numbered === 1) return { ok: true, confirmed: true, still_uncertain: false };
  if (numbered === 2) return { ok: true, confirmed: false, still_uncertain: false };
  if (numbered === 3) return { ok: true, confirmed: false, still_uncertain: true };

  // Preserve existing uncertainty and estimate handling.
  if (hasUncertaintyExpression(t)) {
    return { ok: true, confirmed: false, still_uncertain: true };
  }
  if (hasEstimateExpression(t) && !estimateNegated(t)) {
    return { ok: true, confirmed: false, still_uncertain: false };
  }
  // Shared polarity gate before any affirmative write decision.
  // A bare affirmative substring cannot override a governing negative
  // or opposition marker; mixed polarity fails closed.
  if (writeActionPolarityBlocked(t)) {
    return { ok: false, reason: "unclear" };
  }
  if (hasConstraintConfirmAffirm(t)) {
    return { ok: true, confirmed: true, still_uncertain: false };
  }
  return { ok: false, reason: "unclear" };
}

function hasDefinitionPatchAffirmativeAction(t: string): boolean {
  return /(作为明确事实|改为事实|当作事实|记录为事实|作为事实)/i.test(t);
}

/**
 * @deprecated H5-R2 — production Pending Answer semantics are Primary-owned.
 * Kept only for historical test / export compatibility.
 */
export function parseDefinitionPatchChoice(
  statement: string,
): DefinitionPatchChoiceParse {
  const t = statement.trim();
  if (!t) return { ok: false, reason: "unclear" };
  if (isClarificationRefusal(t) || /暂时不处理|先不处理/.test(t)) {
    return { ok: false, reason: "refused" };
  }
  const numbered = standaloneNumber(t);
  if (numbered === 1) return { ok: true, as_fact: true };
  if (numbered === 2) return { ok: false, reason: "refused" };

  // Refusal, uncertainty, and conflicting polarity are evaluated
  // before affirmation. Numbered choices above remain authoritative.
  if (hasUncertaintyExpression(t) || HEDGE_CUES_RE.test(t)) {
    return { ok: false, reason: "unclear" };
  }

  // Shared polarity gate: any negation / refusal / opposition marker
  // in the full response blocks an as_fact write, including unknown
  // verbs such as 不赞同 and mixed sentences that also contain an
  // affirmative keyword.
  if (writeActionPolarityBlocked(t)) {
    return { ok: false, reason: "unclear" };
  }
  if (hasDefinitionPatchAffirmativeAction(t)) {
    return { ok: true, as_fact: true };
  }
  return { ok: false, reason: "unclear" };
}

function itemPreview(item: UnresolvedAnswerItem): string {
  return `「${item.text}」`;
}

export function buildRoleClarificationQuestionText(
  pending: PendingAnswerResolution,
  options: AuthorizedRoleOption[],
  item?: UnresolvedAnswerItem | null,
): string | null {
  if (options.length === 0) return null;
  const target = item ?? nextResolvingItem(pending);
  if (!target || !isRoleBindingReason(target.reason)) return null;
  const roleLines = options
    .map((o) => {
      const alias = o.aliases.includes("工作角色") ? "（工作角色）" : "";
      return `${o.index}. ${o.role}${alias} — ${o.need}（${o.dir_id}）`;
    })
    .join("\n");
  return [
    "刚才这条回答还不能对应到当前已授权的调查角色，因此尚未写入决策上下文。请明确下面的信息属于哪一项（请回复编号或角色名称）：",
    "",
    "待澄清信息：",
    itemPreview(target),
    "",
    "可选角色（仅限当前已授权范围，不可扩大）：",
    roleLines,
    "",
    "如果暂时无法确定，请直接回复「不确定」。如果拒绝处理这条信息，请回复「拒绝澄清」。",
  ].join("\n");
}

const CANNOT_DETERMINE_OPTION = "目前无法确定";

/**
 * @deprecated H5-R2 — production Pending Answer semantics are Primary-owned.
 * Kept only for historical test / export compatibility.
 * The user picked option 3 of the certainty clarification ("cannot determine").
 * Only the option itself counts; free-form hedges stay unclear and are retried.
 */
export function isCannotDetermineSelection(statement: string): boolean {
  const t = statement.trim().replace(/[。.!！\s]+$/u, "");
  if (t === "3" || t === CANNOT_DETERMINE_OPTION) return true;
  const numbered = /^3\s*[.、.)）]?\s*(.*)$/u.exec(t);
  return Boolean(numbered && (numbered[1] === "" || numbered[1] === CANNOT_DETERMINE_OPTION));
}

export function buildCertaintyClarificationQuestionText(
  item: UnresolvedAnswerItem,
): string {
  return [
    "刚才这条回答已经提取到，但还不能判断它是明确陈述、个人估计，还是目前无法确定，因此尚未写入决策上下文。",
    "",
    "待澄清信息：",
    itemPreview(item),
    "",
    "请明确选择其中一项（请回复编号或原文）：",
    "1. 明确事实",
    "2. 个人估计",
    `3. ${CANNOT_DETERMINE_OPTION}`,
    "",
    "如果拒绝处理这条信息，请直接回复「拒绝澄清」。",
  ].join("\n");
}

export function buildConstraintConfirmQuestionText(
  item: UnresolvedAnswerItem,
): string {
  return [
    "刚才这条约束目前只是估计，系统不能把它伪装成明确断言后写入决策上下文。",
    "",
    "待澄清信息：",
    itemPreview(item),
    "",
    "请明确选择其中一项（请回复编号或原文）：",
    "1. 确认这是明确约束（可以按明确陈述写入）",
    "2. 仍然只是估计",
    "3. 目前无法确定",
    "",
    "如果拒绝处理这条信息，请直接回复「拒绝澄清」。",
  ].join("\n");
}

export function buildDefinitionPatchQuestionText(
  item: UnresolvedAnswerItem,
): string {
  return [
    "刚才提取到一条定义修订，但当前决策上下文写入器还不能合法保存定义修订，因此尚未写入。",
    "",
    "待澄清信息：",
    itemPreview(item),
    "",
    "请明确选择其中一项（请回复编号或原文）：",
    "1. 改为作为明确事实记录",
    "2. 暂时不处理",
    "",
    "如果拒绝处理这条信息，请直接回复「拒绝澄清」。",
  ].join("\n");
}

const answerCopy = {
  en: {
    role: "Which part of the previous question does this refer to?",
    certainty: "How certain is this detail?",
    fact: "A definite fact",
    constraint: "How firm is this constraint?",
    limit: "A definite limit",
    estimate: "My estimate",
    unsure: "I can’t tell yet",
    record: "Should I record this as a fact instead of changing the decision?",
    add: "Record it as a fact",
    omit: "Leave it out",
    skip: "You can also say you’re unsure or prefer not to answer.",
  },
  es: {
    role: "¿A qué parte de la pregunta anterior se refiere?",
    certainty: "¿Qué grado de certeza tienes sobre este dato?",
    fact: "Un hecho cierto",
    constraint: "¿Hasta qué punto es firme este límite?",
    limit: "Un límite firme",
    estimate: "Mi estimación",
    unsure: "Aún no lo sé",
    record: "¿Quieres registrar esto como un hecho sin cambiar la decisión?",
    add: "Registrarlo como un hecho",
    omit: "No incluirlo",
    skip: "También puedes indicar que tienes dudas o que prefieres no responder.",
  },
  fr: {
    role: "À quelle partie de la question précédente cela se rapporte-t-il ?",
    certainty: "Quel est votre degré de certitude sur ce point ?",
    fact: "Un fait certain",
    constraint: "Dans quelle mesure cette limite est-elle ferme ?",
    limit: "Une limite ferme",
    estimate: "Mon estimation",
    unsure: "Je ne sais pas encore",
    record: "Souhaitez-vous enregistrer ce fait sans changer la décision ?",
    add: "Enregistrer ce fait",
    omit: "Ne pas l’inclure",
    skip: "Vous pouvez aussi indiquer que vous hésitez ou préférez ne pas répondre.",
  },
  de: {
    role: "Auf welchen Teil der vorherigen Frage bezieht sich die Aussage?",
    certainty: "Wie sicher ist diese Angabe?",
    fact: "Eine sichere Tatsache",
    constraint: "Wie verbindlich ist diese Grenze?",
    limit: "Eine feste Grenze",
    estimate: "Meine Einschätzung",
    unsure: "Das weiß ich noch nicht",
    record: "Soll ich dies als Tatsache festhalten, ohne die Entscheidung zu ändern?",
    add: "Als Tatsache festhalten",
    omit: "Weglassen",
    skip: "Sie können auch sagen, dass Sie unsicher sind oder nicht antworten möchten.",
  },
};

// Closed clarification protocol. These are certainty/consent controls, not
// proposed facts. Only the existing Primary judgment can resolve the item.
function closedClarification(session: POJUSessionState, item: UnresolvedAnswerItem) {
  const lang = (session.locked_output_locale ?? "en").toLowerCase().split(/[-_]/)[0];
  const copy = lang === "zh" ? {
    certainty:"这条信息有多确定？", fact:"这是确定的事实", constraint:"这项限制确定了吗？",
    limit:"这是确定的限制", estimate:"这只是我的估计", unsure:"目前还无法确定",
  } : answerCopy[lang === "es" || lang === "fr" || lang === "de" ? lang : "en"];
  const format = (question: string, options: string[], resolutions: string[]) => ({
    question: "“" + item.text + "”\n\n" + question, options, resolutions,
  });
  switch (item.reason) {
    case "unclear_certainty":
      return format(copy.certainty,[copy.fact,copy.estimate,copy.unsure],["explicit","estimated","cannot_determine"]);
    case "estimated_constraint_not_persistable":
      return format(copy.constraint,[copy.limit,copy.estimate,copy.unsure],["confirm_constraint","keep_estimate","still_uncertain"]);
    default: return null;
  }
}

export function sentAnswerControls(session: POJUSessionState, planId: string) {
  const pending = session.pending_answer_resolution;
  const sent = session.decision_understanding?.last_sent_question;
  if (!pending || pending.status !== "pending" || pending.clarification_plan_id !== planId ||
      pending.clarification_plan?.plan_id !== planId || sent?.plan_id !== planId) return null;
  const item = nextResolvingItem(pending);
  if (!item || item.item_id !== pending.resolving_item_id || planIdForItem(pending,item) !== planId) return null;
  const controls = closedClarification(session,item);
  return controls && controls.question === sent.question_text &&
    controls.question === pending.clarification_plan.question_text ? controls : null;
}

export function clarificationQuestionTextForItem(input: {
  session: POJUSessionState;
  pending: PendingAnswerResolution;
  item: UnresolvedAnswerItem;
}): string | null {
  const item = input.item;
  const lang = (input.session.locked_output_locale ?? "en").toLowerCase().split(/[-_]/)[0];
  const copy = lang === "zh" ? null : answerCopy[lang === "es" || lang === "fr" || lang === "de" ? lang : "en"];
  const format = (question: string, choices: string[]) =>
    ["“" + item.text + "”", question, choices.map((v, i) => (i + 1) + ". " + v).join("\n"), copy?.skip].join("\n\n");
  const closed = closedClarification(input.session, item);
  if (closed) return closed.question;
  if (copy && item.reason === "definition_patch_not_persistable") {
    return format(copy.record, [copy.add, copy.omit]);
  }
  if (isRoleBindingReason(item.reason)) {
    const codes =
      item.authorized_role_codes.length > 0
        ? item.authorized_role_codes
        : [];
    const options = authorizedRoleOptions(input.session, codes);
    if (copy && options.length) {
      return ["“" + item.text + "”", copy.role, copy.skip].join("\n\n");
    }
    return buildRoleClarificationQuestionText(input.pending, options, item);
  }
  if (item.reason === "definition_patch_not_persistable") {
    return buildDefinitionPatchQuestionText(item);
  }
  return null;
}

function planPrefixForReason(reason: UnresolvedAnswerReason): string {
  if (isRoleBindingReason(reason)) return "qp_role_clarify";
  if (reason === "unclear_certainty") return "qp_certainty_clarify";
  if (reason === "estimated_constraint_not_persistable") return "qp_constraint_clarify";
  if (reason === "definition_patch_not_persistable") return "qp_defpatch_clarify";
  return "qp_clarify";
}

function candidatePrefixForReason(reason: UnresolvedAnswerReason): string {
  return planPrefixForReason(reason).replace(/^qp_/, "cq_");
}

function planIdForItem(pending: PendingAnswerResolution, item: UnresolvedAnswerItem): string {
  return `${planPrefixForReason(item.reason)}_${pending.source_turn_id}_${item.item_id}`.slice(0, 120);
}

/**
 * Deterministic clarification plan for the current resolving item.
 * Reuses a previously generated plan for the same item_id so replay does
 * not recount budget. A different remaining item gets a new plan_id.
 */
export function buildClarificationPlan(input: {
  session: POJUSessionState;
  pending: PendingAnswerResolution;
  now: string;
  item?: UnresolvedAnswerItem | null;
}): AdaptiveQuestionPlan | null {
  const item = input.item ?? nextResolvingItem(input.pending);
  if (!item) return null;
  const expectedId = planIdForItem(input.pending, item);
  if (
    input.pending.clarification_plan &&
    input.pending.clarification_plan.plan_id === expectedId
  ) {
    return input.pending.clarification_plan;
  }
  const last = input.session.decision_understanding?.last_sent_question;
  const dirIds =
    item.authorized_dir_ids && item.authorized_dir_ids.length > 0
      ? [...item.authorized_dir_ids]
      : input.pending.authorized_dir_ids.length > 0
        ? [...input.pending.authorized_dir_ids]
        : last
          ? [...last.dir_ids]
          : [];
  const ddrIds =
    item.authorized_ddr_ids && item.authorized_ddr_ids.length > 0
      ? [...item.authorized_ddr_ids]
      : last
        ? [...last.ddr_ids]
        : [];
  if (dirIds.length === 0 && ddrIds.length === 0) {
    return null;
  }
  const question_text = clarificationQuestionTextForItem({
    session: input.session,
    pending: input.pending,
    item,
  });
  if (!question_text) return null;

  const priorPlan =
    (input.pending.clarification_plan &&
    input.pending.clarification_plan.plan_id === last?.plan_id
      ? input.pending.clarification_plan
      : null) ??
    (input.session.adaptive_ask_plan &&
    input.session.adaptive_ask_plan.plan_id === last?.plan_id
      ? input.session.adaptive_ask_plan
      : null) ??
    (input.session.decision_understanding?.next_question_plan &&
    input.session.decision_understanding.next_question_plan.plan_id === last?.plan_id
      ? input.session.decision_understanding.next_question_plan
      : null);

  const codes =
    item.authorized_role_codes.length > 0
      ? [...item.authorized_role_codes]
      : [...input.pending.authorized_role_codes];
  const budget = input.session.decision_understanding?.budget;
  const dirId = dirIds[0] ?? "";
  const depth = dirId ? (budget?.depth_by_dir[dirId] ?? 0) + 1 : priorPlan?.depth ?? 1;

  return {
    plan_id: expectedId,
    candidate_id: `${candidatePrefixForReason(item.reason)}_${input.pending.source_turn_id}_${item.item_id}`.slice(0, 120),
    direction_id: last?.direction_id ?? priorPlan?.direction_id ?? "",
    ddr_ids: ddrIds,
    dir_ids: dirIds,
    fact_role_codes: [...codes],
    missing_info: item.reason,
    decision_value: priorPlan?.decision_value ?? "supporting",
    ask_now_reason: `pending_answer_resolution_${item.reason}`,
    expected_info: "请针对当前这条未决信息给出明确澄清",
    depth,
    budget_cost: 1,
    remaining_hard_budget: budget?.remaining_hard_budget ?? priorPlan?.remaining_hard_budget ?? 0,
    gate_class: priorPlan?.gate_class ?? "P0",
    scope_boundary:
      priorPlan?.scope_boundary ??
      "Only currently authorized roles and DIRs of the actually-sent question; no Blueprint expansion",
    rationale: `Deterministic clarification for unresolved ${item.reason}`,
    question_text,
    built_at: input.now,
    scoring_path: `pending_answer_resolution→deterministic_${item.reason}`,
    conflict_clarification: null,
    collection_mode: "clarification",
  };
}

/** @deprecated Use buildClarificationPlan. Kept for existing role-clarification call sites. */
export function buildRoleClarificationPlan(input: {
  session: POJUSessionState;
  pending: PendingAnswerResolution;
  now: string;
}): AdaptiveQuestionPlan | null {
  return buildClarificationPlan(input);
}

export function pendingFromAnswerEvent(input: {
  session: POJUSessionState;
  event: AnswerEvent;
  statement: string;
  now: string;
}): PendingAnswerResolution | null {
  const items = normalizePendingItems(
    continuableUnresolvedItems(eventUnresolved(input.event)),
  );
  if (items.length === 0) return null;
  const last = input.session.decision_understanding?.last_sent_question;
  const authorized =
    items[0]?.authorized_role_codes.length
      ? [...items[0]!.authorized_role_codes]
      : [...(last?.fact_role_codes ?? [])];
  const authorizedDirs = last ? [...last.dir_ids] : [];
  const sent_question_id = last?.plan_id ?? items[0]?.sent_question_id ?? "";
  const resolving = items[0]!;
  const seed: PendingAnswerResolution = {
    status: "pending",
    source_turn_id: input.event.client_turn_id,
    original_statement: input.statement.slice(0, 2000),
    original_classification: input.event.classification,
    unresolved_items: items,
    rejected_items: [],
    authorized_role_codes: authorized,
    authorized_dir_ids: authorizedDirs,
    sent_question_id,
    clarification_plan: null,
    clarification_plan_id: null,
    resolving_item_id: resolving.item_id,
    source_turn_ids: [input.event.client_turn_id],
  };
  const plan = buildClarificationPlan({
    session: input.session,
    pending: seed,
    now: input.now,
    item: resolving,
  });
  if (!plan) return { ...seed };
  return {
    ...seed,
    clarification_plan: plan,
    clarification_plan_id: plan.plan_id,
  };
}

function eventUnresolved(event: AnswerEvent): UnresolvedAnswerItem[] {
  return event.unresolved_items ?? [];
}

export function pendingSourceTurnIds(pending: PendingAnswerResolution): string[] {
  const ids = new Set<string>([pending.source_turn_id, ...(pending.source_turn_ids ?? [])]);
  for (const item of pending.unresolved_items ?? []) ids.add(item.source_turn_id);
  for (const item of pending.rejected_items ?? []) ids.add(item.source_turn_id);
  return [...ids].filter(Boolean);
}

/**
 * Queue new continuable unresolved items onto the pending task. Items from a
 * different source turn are appended (never dropped); each item keeps its own
 * source statement and authorization. A terminal record is replaced.
 */
export function mergePendingResolution(
  existing: PendingAnswerResolution | null | undefined,
  incoming: PendingAnswerResolution,
): PendingAnswerResolution {
  if (!existing || !isActivePendingAnswerResolution(existing)) {
    return incoming;
  }
  if (existing.source_turn_id !== incoming.source_turn_id) {
    const existingItems = normalizePendingItems(existing.unresolved_items);
    const seen = new Set(existingItems.map((i) => i.item_id));
    const appended = normalizePendingItems(incoming.unresolved_items).filter(
      (item) => !seen.has(item.item_id),
    );
    return {
      ...existing,
      status: "pending",
      unresolved_items: [...existingItems, ...appended],
      source_turn_ids: [
        ...new Set([...pendingSourceTurnIds(existing), incoming.source_turn_id]),
      ],
    };
  }
  const existingItems = normalizePendingItems(existing.unresolved_items);
  const seen = new Set(existingItems.map((i) => i.item_id));
  const mergedItems = [...existingItems];
  for (const item of normalizePendingItems(incoming.unresolved_items)) {
    if (!seen.has(item.item_id)) {
      seen.add(item.item_id);
      mergedItems.push(item);
    }
  }
  const resolving =
    (existing.resolving_item_id &&
      mergedItems.find((i) => i.item_id === existing.resolving_item_id)) ||
    mergedItems[0] ||
    null;
  return {
    ...existing,
    status: mergedItems.length === 0 && (existing.rejected_items ?? []).length > 0 ? "rejected" : "pending",
    unresolved_items: mergedItems,
    rejected_items: [...(existing.rejected_items ?? [])],
    authorized_dir_ids:
      existing.authorized_dir_ids.length > 0
        ? existing.authorized_dir_ids
        : incoming.authorized_dir_ids,
    resolving_item_id: resolving?.item_id ?? existing.resolving_item_id,
    clarification_plan:
      mergedItems.length === 0
        ? null
        : existing.clarification_plan ?? incoming.clarification_plan,
    clarification_plan_id:
      mergedItems.length === 0
        ? null
        : existing.clarification_plan_id ?? incoming.clarification_plan_id,
  };
}

export function withPendingAnswerResolution(
  session: POJUSessionState,
  pending: PendingAnswerResolution | null,
): POJUSessionState {
  return { ...session, pending_answer_resolution: pending };
}

export function pendingWithRemainingItems(input: {
  session: POJUSessionState;
  pending: PendingAnswerResolution;
  remaining: UnresolvedAnswerItem[];
  rejected_items?: PendingRejectedItem[];
  now: string;
}): PendingAnswerResolution {
  const remaining = normalizePendingItems(input.remaining);
  const rejected = input.rejected_items ?? input.pending.rejected_items ?? [];
  const status: PendingAnswerResolution["status"] =
    remaining.length === 0 && rejected.length > 0 ? "rejected" : "pending";
  const resolving = remaining[0] ?? null;
  const seed: PendingAnswerResolution = {
    ...input.pending,
    status,
    unresolved_items: remaining,
    rejected_items: rejected,
    resolving_item_id: resolving?.item_id ?? null,
    clarification_plan: null,
    clarification_plan_id: null,
  };
  if (!resolving) {
    // Terminal state: never restore a resendable old clarification_plan
    // merely because unresolved_items is empty.
    return {
      ...seed,
      status: rejected.length > 0 ? "rejected" : seed.status,
      clarification_plan: null,
      clarification_plan_id: null,
      resolving_item_id: null,
    };
  }
  const plan = buildClarificationPlan({
    session: input.session,
    pending: seed,
    now: input.now,
    item: resolving,
  });
  return plan
    ? { ...seed, clarification_plan: plan, clarification_plan_id: plan.plan_id }
    : seed;
}

export function rejectPendingItem(input: {
  session: POJUSessionState;
  pending: PendingAnswerResolution;
  item: UnresolvedAnswerItem;
  rejected_at_turn_id: string;
  rejected_statement: string;
  now: string;
  terminal_reason?: PendingRejectedItem["terminal_reason"];
}): PendingAnswerResolution {
  const rejectedItem: PendingRejectedItem = {
    item_id: input.item.item_id,
    source_turn_id: input.item.source_turn_id,
    text: input.item.text,
    semantic_kind: input.item.semantic_kind,
    certainty: input.item.certainty,
    reason: input.item.reason,
    rejected_at_turn_id: input.rejected_at_turn_id,
    rejected_statement: input.rejected_statement.slice(0, 2000),
    terminal_reason: input.terminal_reason ?? "refused",
  };
  const remaining = normalizePendingItems(input.pending.unresolved_items).filter(
    (item) => item.item_id !== input.item.item_id,
  );
  return pendingWithRemainingItems({
    session: input.session,
    pending: input.pending,
    remaining,
    rejected_items: [...(input.pending.rejected_items ?? []), rejectedItem],
    now: input.now,
  });
}

/** Unclear clarification replies allowed per item before it becomes terminal. */
export const PENDING_ITEM_MAX_UNCLEAR_ATTEMPTS = 2;

/**
 * Record one unclear clarification reply. Below the bound the item stays
 * pending with a counted attempt (same plan re-presented, no new budget);
 * at the bound it becomes a terminal rejected item so it is never asked again.
 */
export function recordUnclearPendingAttempt(input: {
  session: POJUSessionState;
  pending: PendingAnswerResolution;
  item: UnresolvedAnswerItem;
  turn_id: string;
  statement: string;
  now: string;
}): { pending: PendingAnswerResolution; terminal: boolean } {
  const attempts = (input.item.attempts ?? 0) + 1;
  if (attempts >= PENDING_ITEM_MAX_UNCLEAR_ATTEMPTS) {
    return {
      pending: rejectPendingItem({
        session: input.session,
        pending: input.pending,
        item: input.item,
        rejected_at_turn_id: input.turn_id,
        rejected_statement: input.statement,
        now: input.now,
        terminal_reason: "unclear_after_retries",
      }),
      terminal: true,
    };
  }
  return {
    pending: {
      ...input.pending,
      unresolved_items: normalizePendingItems(input.pending.unresolved_items).map((item) =>
        item.item_id === input.item.item_id ? { ...item, attempts } : item,
      ),
    },
    terminal: false,
  };
}

export type PendingBindChoice =
  | { type: "role"; role_code: string }
  | { type: "certainty"; certainty: "explicit" | "estimated" | "unclear" }
  | { type: "constraint_confirm"; confirmed: boolean; still_uncertain: boolean }
  | { type: "definition_as_fact" }
  /** User selected "cannot determine": recorded as unknown, never as a fact. */
  | { type: "cannot_determine" };

/**
 * Convert exactly one pending item into an AnswerEvent after a user choice.
 * Other pending items are not included and must remain on the pending record.
 */
export function answerEventFromPendingBind(input: {
  session: POJUSessionState;
  pending: PendingAnswerResolution;
  item: UnresolvedAnswerItem;
  choice: PendingBindChoice;
}): AnswerEvent {
  const item = input.item;
  let semantic_kind = item.semantic_kind;
  let certainty: "explicit" | "estimated" | "unclear" = item.certainty;
  let role_code_hint: string | null = item.raw_role_code_hint ?? null;

  if (input.choice.type === "role") {
    role_code_hint = input.choice.role_code;
  } else if (input.choice.type === "certainty") {
    certainty = input.choice.certainty;
  } else if (input.choice.type === "constraint_confirm") {
    // An estimate is never persisted as a Constraint; kept as a user_estimate fact.
    semantic_kind =
      input.choice.confirmed || input.choice.still_uncertain ? "constraint" : "reality_fact";
    certainty = input.choice.confirmed
      ? "explicit"
      : input.choice.still_uncertain
        ? "unclear"
        : "estimated";
  } else if (input.choice.type === "definition_as_fact") {
    semantic_kind = "reality_fact";
    certainty = "explicit";
  }

  if (!role_code_hint && item.authorized_role_codes.length === 1) {
    role_code_hint = item.authorized_role_codes[0]!;
  }

  // The user's clarification decides certainty: an explicit bind is never
  // re-labelled as an estimate by the original turn's classification.
  const original = input.pending.original_classification;
  const classification: ModelAnswerDraft["classification"] =
    input.choice.type === "cannot_determine"
      ? "unknown"
      : certainty === "estimated"
      ? "estimate"
      : original === "invalid_input" ||
          original === "estimate" ||
          original === "unknown" ||
          original === "declined"
        ? "clear_answer"
        : (original as ModelAnswerDraft["classification"]);

  // The bind persists the raw answer of the item's own source turn, never the
  // extraction text; the quote only locates the item inside it.
  // H5-R5-R1: Constraint category/rigidity come from the pending item's stored
  // Primary judgment — never re-inferred from the statement.
  const sourceStatement = pendingItemSourceStatement(input.pending, item, input.session);
  const constraint_category =
    semantic_kind === "constraint" ? (item.constraint_category ?? null) : null;
  const rigidity = semantic_kind === "constraint" ? (item.rigidity ?? null) : null;
  const metaOk =
    semantic_kind !== "constraint" ||
    isValidConstraintMetadata({ constraint_category, rigidity });
  const cBind = inspectFinalReviewPendingBind({
    session: input.session,
    pending: input.pending,
    item,
    sourceStatement,
  });
  const draft: ModelAnswerDraft = {
    classification,
    extracted_items: [
      {
        text: item.text,
        semantic_kind,
        role_hint: null,
        role_code_hint,
        certainty,
        source_quote: item.source_quote ?? item.text,
        constraint_category,
        rigidity,
        constraint_metadata_issue:
          semantic_kind === "constraint" && !metaOk
            ? constraint_category == null
              ? "missing_category"
              : rigidity == null
                ? "missing_rigidity"
                : "invalid_category"
            : null,
        ...(cBind.identified && cBind.ok
          ? {
              source_start: cBind.located_start,
              source_end: cBind.located_end,
            }
          : {}),
      },
    ],
    unresolved_aspects: [],
    explanation: `pending_answer_resolution_bind:${item.item_id}`,
    goal_change_target_quote: null,
  };
  const event = answerEventFromModelDraft({
    session: input.session,
    statement: sourceStatement,
    source_turn_id: item.source_turn_id,
    draft,
  });
  // Preserve the original item_id on any follow-up unresolved result.
  if (event.unresolved_items.length > 0) {
    event.unresolved_items = event.unresolved_items.map((u) => ({
      ...u,
      item_id: item.item_id,
      source_turn_id: item.source_turn_id,
      authorized_dir_ids: item.authorized_dir_ids ?? u.authorized_dir_ids,
      authorized_ddr_ids: item.authorized_ddr_ids ?? u.authorized_ddr_ids,
      attempts: item.attempts ?? 0,
      authorized_role_codes:
        u.authorized_role_codes.length > 0
          ? u.authorized_role_codes
          : [...item.authorized_role_codes],
      sent_question_id: u.sent_question_id || item.sent_question_id,
      // Keep Primary metadata across follow-up unresolved (never re-guess).
      ...(item.semantic_kind === "constraint" || semantic_kind === "constraint"
        ? {
            constraint_category: u.constraint_category ?? item.constraint_category ?? null,
            rigidity: u.rigidity ?? item.rigidity ?? null,
          }
        : {}),
    }));
  }
  if (!cBind.identified) return event;
  if (!cBind.ok) return failClosedFinalReviewPendingBind(event, cBind.reason);
  return projectFinalReviewPendingBindFragments({
    event,
    item,
    sourceStatement,
    located_start: cBind.located_start,
    located_end: cBind.located_end,
    source_quote: cBind.source_quote,
    extracted_index: cBind.extracted_index,
    allowed_role_codes: cBind.allowed_role_codes,
    allowed_dir_ids: cBind.allowed_dir_ids,
    allowed_pairs: cBind.allowed_pairs,
  });
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  if (leftSet.size !== rightSet.size) return false;
  return [...leftSet].every((value) => rightSet.has(value));
}

function failClosedFinalReviewPendingBind(event: AnswerEvent, reason: string): AnswerEvent {
  return {
    ...event,
    proposed_writes: [],
    notes: [...event.notes, `c_pending_bind_rejected:${reason}`].slice(0, 40),
  };
}

function legalFinalReviewUpdateBinding(
  session: POJUSessionState,
  record: AnswerSourceRecord,
): boolean {
  const binding = record.final_review_update;
  if (!binding) return false;
  if (record.turn_kind !== "final_review_update") return false;
  if (record.sent_question_id !== "" || record.sent_question_text !== "") return false;
  if (binding.operation !== "supplement" && binding.operation !== "correction") return false;
  const roleBindings = binding.role_bindings ?? [];
  if (roleBindings.length === 0) return false;
  const codes = roleBindings.map((row) => row.role_code);
  const dirs = roleBindings.map((row) => row.dir_id);
  if (!sameStringSet(record.authorized_role_codes, [...new Set(codes)])) return false;
  if (!sameStringSet(record.authorized_dir_ids, [...new Set(dirs)])) return false;
  if (!session.decision_context || !session.decision_blueprint) return false;
  return roleBindings.every((row) => {
    const match = ROLE_CODE_RE.exec(row.role_code);
    return Boolean(match && row.dir_id === match[1]);
  });
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function cPendingMarkerMatches(
  marker: FinalReviewCPendingBind,
  record: AnswerSourceRecord,
): boolean {
  if (marker.source_turn_id !== record.source_turn_id) return false;
  if (marker.raw_user_statement !== record.raw_user_statement) return false;
  const binding = record.final_review_update;
  if (!binding) return false;
  if (!marker.final_review_update) return false;
  if (marker.review_id !== binding.review_id) return false;
  if (marker.context_id !== binding.context_id) return false;
  if (marker.context_version !== binding.context_version) return false;
  if (!sameJson(marker.final_review_update, binding)) return false;
  const expected = marker.role_bindings.map((row) => `${row.dir_id}::${row.role_code}`).sort();
  const actual = (binding.role_bindings ?? [])
    .map((row) => `${row.dir_id}::${row.role_code}`)
    .sort();
  return sameJsonPairList(expected, actual);
}

function sameJsonPairList(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function pairedAuthorityHolds(input: {
  roleCodes: readonly string[];
  dirIds: readonly string[];
  roleBindings: ReadonlyArray<{ role_code: string; dir_id: string }>;
}): boolean {
  if (input.roleCodes.length === 0 || input.dirIds.length === 0) return false;
  if (input.roleBindings.length === 0) return false;
  const bindingPairs = new Set(
    input.roleBindings.map((row) => `${row.dir_id}::${row.role_code}`),
  );
  return input.roleCodes.every((code) => {
    const match = ROLE_CODE_RE.exec(code);
    if (!match) return false;
    const dirId = match[1]!;
    return input.dirIds.includes(dirId) && bindingPairs.has(`${dirId}::${code}`);
  });
}

function inspectFinalReviewPendingBind(input: {
  session: POJUSessionState;
  pending: PendingAnswerResolution;
  item: UnresolvedAnswerItem;
  sourceStatement: string;
}):
  | { identified: false }
  | { identified: true; ok: false; reason: string }
  | {
      identified: true;
      ok: true;
      located_start: number;
      located_end: number;
      source_quote: string;
      extracted_index: number;
      allowed_role_codes: string[];
      allowed_dir_ids: string[];
      allowed_pairs: Array<{ role_code: string; dir_id: string }>;
    } {
  const marker = input.pending.final_review_c_bind ?? null;
  const records = (input.session.intake_answer_sources ?? []).filter(
    (row) => row.source_turn_id === input.item.source_turn_id,
  );
  const dedicated = records.filter(
    (row) => row.turn_kind === "final_review_update" || Boolean(row.final_review_update),
  );
  if (!marker && dedicated.length === 0) return { identified: false };
  if (dedicated.length === 0) {
    return { identified: true, ok: false, reason: "c_source_missing" };
  }
  if (records.length !== 1 || dedicated.length !== 1) {
    return { identified: true, ok: false, reason: "c_source_not_unique" };
  }
  const record = dedicated[0]!;
  if (!legalFinalReviewUpdateBinding(input.session, record)) {
    return { identified: true, ok: false, reason: "c_source_binding_illegal" };
  }
  if (marker && !cPendingMarkerMatches(marker, record)) {
    return { identified: true, ok: false, reason: "c_source_marker_mismatch" };
  }
  const pendingItem = input.pending.unresolved_items.find(
    (row) => row.item_id === input.item.item_id,
  );
  if (!pendingItem) {
    return { identified: true, ok: false, reason: "pending_item_missing" };
  }
  if (
    input.pending.resolving_item_id &&
    input.pending.resolving_item_id !== input.item.item_id
  ) {
    return { identified: true, ok: false, reason: "pending_resolving_mismatch" };
  }
  if (pendingItem.source_turn_id !== input.item.source_turn_id) {
    return { identified: true, ok: false, reason: "pending_source_mismatch" };
  }
  if (record.raw_user_statement !== input.sourceStatement) {
    return { identified: true, ok: false, reason: "c_source_statement_mismatch" };
  }
  if (
    !(record.interpretation?.unresolved ?? []).some(
      (row) => row.item_id === input.item.item_id,
    )
  ) {
    return { identified: true, ok: false, reason: "c_interpretation_item_missing" };
  }
  const lastSent = input.session.decision_understanding?.last_sent_question ?? null;
  if (!lastSent) {
    return { identified: true, ok: false, reason: "clarification_not_sent" };
  }
  if (
    !input.pending.clarification_plan_id ||
    lastSent.plan_id !== input.pending.clarification_plan_id
  ) {
    return { identified: true, ok: false, reason: "clarification_plan_mismatch" };
  }
  const itemRoles = [...(input.item.authorized_role_codes ?? [])];
  const itemDirs = [...(input.item.authorized_dir_ids ?? [])];
  const asrRoles = [...(record.authorized_role_codes ?? [])];
  const asrDirs = [...(record.authorized_dir_ids ?? [])];
  const sentRoles = [...(lastSent.fact_role_codes ?? [])];
  const sentDirs = [...(lastSent.dir_ids ?? [])];
  if (
    itemRoles.length === 0 ||
    itemDirs.length === 0 ||
    !sameStringSet(itemRoles, asrRoles) ||
    !sameStringSet(itemDirs, asrDirs) ||
    !sameStringSet(itemRoles, sentRoles) ||
    !sameStringSet(itemDirs, sentDirs)
  ) {
    return { identified: true, ok: false, reason: "c_authorization_inconsistent" };
  }
  const roleBindings = record.final_review_update?.role_bindings ?? [];
  if (
    !pairedAuthorityHolds({ roleCodes: itemRoles, dirIds: itemDirs, roleBindings }) ||
    !pairedAuthorityHolds({ roleCodes: asrRoles, dirIds: asrDirs, roleBindings }) ||
    !pairedAuthorityHolds({ roleCodes: sentRoles, dirIds: sentDirs, roleBindings })
  ) {
    return { identified: true, ok: false, reason: "c_dir_role_pair_mismatch" };
  }
  const extracted = /^(.+)#(\d+)$/.exec(input.item.item_id);
  if (!extracted || extracted[1] !== input.item.source_turn_id) {
    return { identified: true, ok: false, reason: "c_item_identity_conflict" };
  }
  const extractedIndex = Number(extracted[2]);
  if (!Number.isInteger(extractedIndex) || extractedIndex < 0) {
    return { identified: true, ok: false, reason: "c_item_identity_conflict" };
  }
  const quote = input.item.source_quote ?? null;
  const start = input.item.located_start;
  const end = input.item.located_end;
  if (
    typeof quote !== "string" ||
    quote.length === 0 ||
    start == null ||
    end == null ||
    !Number.isInteger(start) ||
    !Number.isInteger(end)
  ) {
    return { identified: true, ok: false, reason: "c_fragment_location_missing" };
  }
  const located = locateSourceQuote(quote, input.sourceStatement, {
    source_start: start,
    source_end: end,
  });
  if (!located.ok) {
    return { identified: true, ok: false, reason: `c_fragment_${located.reason}` };
  }
  if (input.sourceStatement.slice(start, end) !== quote) {
    return { identified: true, ok: false, reason: "c_fragment_slice_mismatch" };
  }
  if (located.start !== start || located.end !== end || located.text !== quote) {
    return { identified: true, ok: false, reason: "c_fragment_locate_mismatch" };
  }
  const allowedRoleCodes = itemRoles.filter(
    (code) => asrRoles.includes(code) && sentRoles.includes(code),
  );
  const allowedDirIds = itemDirs.filter(
    (dirId) => asrDirs.includes(dirId) && sentDirs.includes(dirId),
  );
  const allowedPairs = roleBindings.filter(
    (row) =>
      allowedRoleCodes.includes(row.role_code) && allowedDirIds.includes(row.dir_id),
  );
  if (allowedRoleCodes.length === 0 || allowedDirIds.length === 0 || allowedPairs.length === 0) {
    return { identified: true, ok: false, reason: "c_authorization_intersection_empty" };
  }
  return {
    identified: true,
    ok: true,
    located_start: start,
    located_end: end,
    source_quote: quote,
    extracted_index: extractedIndex,
    allowed_role_codes: allowedRoleCodes,
    allowed_dir_ids: allowedDirIds,
    allowed_pairs: allowedPairs.map((row) => ({
      role_code: row.role_code,
      dir_id: row.dir_id,
    })),
  };
}

function projectFinalReviewPendingBindFragments(input: {
  event: AnswerEvent;
  item: UnresolvedAnswerItem;
  sourceStatement: string;
  located_start: number;
  located_end: number;
  source_quote: string;
  extracted_index: number;
  allowed_role_codes: string[];
  allowed_dir_ids: string[];
  allowed_pairs: Array<{ role_code: string; dir_id: string }>;
}): AnswerEvent {
  if (input.event.raw_text !== input.sourceStatement.slice(0, 2000)) {
    return failClosedFinalReviewPendingBind(input.event, "c_raw_text_mismatch");
  }
  const legalWrites = input.event.proposed_writes.filter(
    (row) => row.kind === "reality_fact" || row.kind === "constraint",
  );
  if (legalWrites.length === 0) {
    return failClosedFinalReviewPendingBind(input.event, "c_bind_zero_writes");
  }
  const projected: ProposedWrite[] = [];
  for (const write of input.event.proposed_writes) {
    if (write.kind !== "reality_fact" && write.kind !== "constraint") {
      projected.push(write);
      continue;
    }
    const provenances = write.provenance ?? [];
    if (provenances.length === 0) {
      return failClosedFinalReviewPendingBind(input.event, "c_provenance_missing");
    }
    for (const row of provenances) {
      if (row.statement_basis !== "raw_user_statement") {
        return failClosedFinalReviewPendingBind(input.event, "c_provenance_basis_mismatch");
      }
      if (row.source_turn_id !== input.item.source_turn_id) {
        return failClosedFinalReviewPendingBind(input.event, "c_provenance_source_mismatch");
      }
      if (row.source_quote !== input.source_quote) {
        return failClosedFinalReviewPendingBind(input.event, "c_provenance_quote_mismatch");
      }
      if (
        row.located_start !== input.located_start ||
        row.located_end !== input.located_end
      ) {
        return failClosedFinalReviewPendingBind(input.event, "c_provenance_location_mismatch");
      }
      if (
        input.sourceStatement.slice(input.located_start, input.located_end) !==
        input.source_quote
      ) {
        return failClosedFinalReviewPendingBind(input.event, "c_fragment_slice_mismatch");
      }
    }
    if (
      !write.fact_roles.every((role) =>
        write.related_dir_ids.some((dirId) =>
          input.allowed_pairs.some(
            (pair) =>
              pair.dir_id === dirId &&
              (pair.role_code === role || pair.role_code.endsWith(`/role/${role}`)),
          ),
        ),
      ) ||
      !write.related_dir_ids.every((dirId) =>
        write.fact_roles.some((role) =>
          input.allowed_pairs.some(
            (pair) =>
              pair.dir_id === dirId &&
              (pair.role_code === role || pair.role_code.endsWith(`/role/${role}`)),
          ),
        ),
      )
    ) {
      return failClosedFinalReviewPendingBind(input.event, "c_write_role_outside_intersection");
    }
    projected.push({
      ...write,
      statement: input.source_quote,
      provenance: provenances.map((row) => ({
        ...row,
        extracted_index: input.extracted_index,
        source_quote: input.source_quote,
        located_start: input.located_start,
        located_end: input.located_end,
      })),
    });
  }
  if (
    projected.some(
      (write) =>
        (write.kind === "reality_fact" || write.kind === "constraint") &&
        write.statement !== input.source_quote,
    )
  ) {
    return failClosedFinalReviewPendingBind(input.event, "c_fragment_not_unique");
  }
  return {
    ...input.event,
    proposed_writes: projected,
  };
}

/**
 * Raw answer of the item's source turn. Never falls back to extraction text:
 * an item whose source cannot be found yields "" and fails grounding.
 */
export function pendingItemSourceStatement(
  pending: PendingAnswerResolution,
  item: UnresolvedAnswerItem,
  session?: POJUSessionState,
): string {
  if (item.source_statement && item.source_statement.trim()) return item.source_statement;
  const record = (session?.intake_answer_sources ?? []).find(
    (r) => r.source_turn_id === item.source_turn_id,
  );
  if (record) return record.raw_user_statement;
  if (item.source_turn_id === pending.source_turn_id && pending.original_statement.trim()) {
    return pending.original_statement;
  }
  return "";
}

export function persistKeyForPendingBind(
  sessionId: string,
  sourceTurnId: string,
  itemId: string,
): string {
  return `dc_collect:${sessionId}:${sourceTurnId}:resolve:${itemId}`;
}
