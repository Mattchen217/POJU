/**
 * Deterministic wait-copy group selection from real turn signals.
 * Prefer DI2 / DC / AQE session fields; regex only as weak fallback.
 * No second model call. No randomness.
 *
 * Important: pending semantic_kind describes the *clarification target type*,
 * not the user's intent. Do not map reality_fact → correct_information or
 * constraint → add_constraint solely from pending type.
 */

import { classifyIntakeInput } from "@/lib/poju/decision-intake/intake-protection";
import { isActivePendingAnswerResolution } from "@/lib/poju/decision-intake/pending-answer-resolution";
import {
  isActivePendingIntakeControl,
  nextPendingControlItem,
} from "@/lib/poju/decision-intake/pending-intake-control";
import type { POJUSessionState } from "@/lib/poju/types";
import type {
  WaitCopyGroupId,
  WaitCopySelectInput,
} from "@/lib/poju/qa-gpt-luna/wait-copy-types";

/** Explicit correction intent — zh/en/es/fr (not pending data type). */
const CORRECTION_RE =
  /纠正|更正|搞错|说错|不对[，,]?\s*应|其实是|更准确|correction|correct(?:ed|ing)?|i meant|actually(?:\s+it)?\s+is|corrijo|me equivoqu|en realidad(?:\s+es)?|corriger|je me suis tromp|en fait(?:\s+c['']est)?/i;

/** Strong contradiction language only — bare “不确定” is too weak without DI2 conflict. */
const CONFLICT_RE =
  /互相矛盾|存在矛盾|前后矛盾|自相矛盾|信息冲突|contradict|inconsisten|conflicto|contradicci[oó]n|contradictoire/i;

const GOAL_RE =
  /改主意|改变目标|换方向|换个方向|不是这个目标|重新定目标|change(?:d)?\s+(?:my\s+)?(?:mind|goal|direction)|different\s+(?:goal|direction)|new\s+goal|cambiar(?:\s+de)?\s+(?:idea|objetivo|direcci[oó]n)|changer\s+d[''](?:avis|objectif)|nouvelle?\s+direction/i;

/**
 * Confirm / decline of an already-pending goal_change ask (zh/en/es/fr).
 * Must cover polarity + agreement that still contains GOAL_RE stems
 * (e.g. "Sí, vamos a cambiar de objetivo", "Oui, prenons la nouvelle direction").
 */
const GOAL_CONFIRM_OR_DECLINE_RE =
  /确认更换|确认修改|确认改|同意更换|同意修改|可以更换|更换决策目标|改决策目标|保持原来|维持原|不改|不要改|拒绝更换|不用改|仍用原来|还是原来|不更换|\byes\b|\bno\b|confirm(?:ed|ing)?|keep\s+(?:the\s+)?(?:original|same|new)|don'?t\s+change|let'?s\s+change|\bs[ií]\b|de acuerdo|confirmo|vamos a cambiar|acepto(?:\s+el\s+cambio)?|mantener(?:\s+el)?(?:\s+objetivo)?(?:\s+original)?|no\s+cambiar|qued(?:é|e)monos con|\boui\b|\bnon\b|d['']accord|je confirme|confirmons|prenons(?:\s+la)?\s+nouvelle|changeons|gardons|garder(?:\s+l[''](?:objectif|ancienne))|ne\s+pas\s+changer/i;

const CONSTRAINT_RE =
  /限制条件|新增限制|但是必须|只能在|不能超过|预算有限|截止日期|deadline|budget\s+cap|constraint|must\s+(?:also|only)|only\s+if|hard\s+limit|restricci[oó]n(?:es)?\s+(?:nuev|clave|importante)|presupuesto\s+limit|plazo\s+(?:fijo|l[ií]mite)|contrainte(?:s)?\s+(?:suppl[eé]ment|nouvelle|importante)|d[eé]lai\s+imp[eé]ratif/i;

const CHALLENGE_RE =
  /不同意|质疑|反驳|你说得不对|我不认同|重新评估|disagree|you(?:'re| are)\s+wrong|reconsider|challenge|not\s+convinced|no estoy de acuerdo|reconsiderar|cuestiono|pas d['']accord|reconsid[eé]rer|conteste/i;

const COMPARE_RE =
  /比较|对比|哪个更好|两(?:个|种)选项|方案对比|compare|which\s+(?:is\s+)?better|option\s*[ab]|versus|\bvs\.?\b|comparar|cu[aá]l(?:\s+es)?\s+mejor|comparer|quelle\s+option|lequel/i;

const EXPAND_RE =
  /解释一下|展开说说|为什么这么说|详细说明|再讲讲|explain|elaborate|why\s+did\s+you|tell\s+me\s+more|explica|desarrolla|por\s+qu[eé]\s+dijiste|expliquer|d[eé]velopper|pourquoi\s+as-tu/i;

function hasDir(ids: string[] | undefined, dirId: string): boolean {
  return Array.isArray(ids) && ids.includes(dirId);
}

function isCorrectionIntent(msg: string): boolean {
  if (CORRECTION_RE.test(msg)) return true;
  return classifyIntakeInput(msg) === "valid_correction";
}

/** True when the user is answering a pending goal_change confirm/decline ask. */
function isGoalChangeConfirmOrDeclineReply(msg: string): boolean {
  const trimmed = msg.trim();
  if (!trimmed) return false;
  if (GOAL_CONFIRM_OR_DECLINE_RE.test(trimmed)) return true;
  // Leading polarity alone is enough while the system already posed the confirm.
  return /^(?:确认|同意|保持|不要|拒绝|是的?|好的?|yes|no|s[ií]|oui|non)\b/i.test(
    trimmed,
  );
}

/**
 * Fresh goal-change intent (F), not a reply to an already-open confirm ask.
 * Pending goal_change + confirm/decline (any locale) → not F → falls to B.
 */
function isFreshGoalChangeIntent(
  input: WaitCopySelectInput,
  msg: string,
): boolean {
  if (!GOAL_RE.test(msg)) return false;
  if (
    input.pending_intake_control_kind === "goal_change" &&
    isGoalChangeConfirmOrDeclineReply(msg)
  ) {
    return false;
  }
  return true;
}

function isDeepSynthesisContext(input: WaitCopySelectInput): boolean {
  const verdict = (input.readiness_verdict ?? "").toLowerCase();
  if (verdict === "ready_for_final_confirm") return true;
  const layer = (input.intake_layer ?? "").toLowerCase();
  if (layer === "final_understanding_review") return true;
  if (layer === "report_details") {
    const facts = input.reality_fact_count ?? 0;
    const understood = input.understood_item_count ?? 0;
    return facts >= 6 || understood >= 5 || facts + understood >= 8;
  }
  const facts = input.reality_fact_count ?? 0;
  const understood = input.understood_item_count ?? 0;
  return facts >= 8 || understood >= 6 || facts + understood >= 10;
}

/**
 * Priority table from product instruction (lower number = higher priority).
 */
export function selectWaitCopyGroup(
  input: WaitCopySelectInput,
): WaitCopyGroupId {
  if (input.is_first_decision_turn) return "initial";

  const msg = input.user_message ?? "";

  // 2 E — user is correcting prior information (intent), not merely answering a reality_fact clarify
  if (isCorrectionIntent(msg)) return "correct_information";

  // 3 H — information conflict (DI2 conflict target first)
  if (input.conflict_clarification || CONFLICT_RE.test(msg)) {
    return "information_conflict";
  }

  // 4 F — propose / restate a new decision goal.
  // Pending goal_change confirm/decline replies (zh/en/es/fr) are B, not F.
  if (isFreshGoalChangeIntent(input, msg)) {
    return "change_goal";
  }

  // 5 D — user adds a constraint (intent). Pending constraint clarify ≠ add_constraint.
  if (CONSTRAINT_RE.test(msg)) return "add_constraint";

  // 6 I — challenge previous analysis
  if (
    input.pending_intake_control_kind === "insight_mismatch" ||
    CHALLENGE_RE.test(msg)
  ) {
    return "challenge_previous_analysis";
  }

  // 7 G — explicit compare language always wins; DIR-OPT-ON-TABLE is a weak
  // fallback only (must not cover chip pick A or clarification answer B).
  if (COMPARE_RE.test(msg)) return "compare_options";
  if (
    hasDir(input.last_sent_dir_ids, "DIR-OPT-ON-TABLE") &&
    !input.pending_answer_resolution &&
    !input.pending_intake_control &&
    !input.clarification_collection_mode &&
    !input.answering_clarification &&
    !input.picked_suggested_option
  ) {
    return "compare_options";
  }

  // 8 K — deep synthesis from real readiness / layer + volume
  if (isDeepSynthesisContext(input)) return "deep_synthesis";

  // 9 B — answering clarification / unresolved aspect / pending goal/topic confirm
  if (
    input.pending_intake_control_kind === "unresolved_aspect" ||
    input.pending_intake_control_kind === "goal_change" ||
    input.pending_intake_control_kind === "topic_reassessment" ||
    input.pending_answer_resolution ||
    input.clarification_collection_mode ||
    input.answering_clarification
  ) {
    return "clarification_answer";
  }

  // 10 A — 3-choose-1 chip
  if (input.picked_suggested_option) return "choice_selection";

  // 11 J — expand previous analysis
  if (EXPAND_RE.test(msg)) return "expand_previous_analysis";

  // 12 C — free supplement (including gate-supplement cue)
  return "free_input";
}

/** Build select input from the live session + send-time UI flags. */
export function buildWaitCopySelectInput(input: {
  session: POJUSessionState;
  user_message: string;
  picked_suggested_option: boolean;
  answering_clarification: boolean;
  gate_supplement?: boolean;
}): WaitCopySelectInput {
  const session = input.session;
  const understanding = session.decision_understanding;
  const lastSent = understanding?.last_sent_question ?? null;
  const pendingAnswer = session.pending_answer_resolution;
  const pendingControl = session.pending_intake_control;
  const answerActive = isActivePendingAnswerResolution(pendingAnswer);
  const controlActive = isActivePendingIntakeControl(pendingControl);
  const controlItem =
    controlActive && pendingControl
      ? nextPendingControlItem(pendingControl)
      : null;
  const answerItem =
    answerActive && pendingAnswer
      ? pendingAnswer.unresolved_items.find(
          (item) => item.item_id === pendingAnswer.resolving_item_id,
        ) ?? pendingAnswer.unresolved_items[0]
      : null;
  const plan =
    session.adaptive_ask_plan ?? understanding?.next_question_plan ?? null;
  const userTurns = countSubstantiveUserTurns(session.messages);

  return {
    is_first_decision_turn: isFirstDecisionTurn(userTurns),
    user_message: input.user_message,
    picked_suggested_option: input.picked_suggested_option,
    answering_clarification: input.answering_clarification,
    gate_supplement: Boolean(input.gate_supplement),
    intake_layer: understanding?.current_intake_layer ?? null,
    readiness_verdict: understanding?.readiness?.verdict ?? null,
    reality_fact_count: session.decision_context?.reality_facts?.length ?? 0,
    understood_item_count: understanding?.understood?.items?.length ?? 0,
    pending_answer_resolution: answerActive,
    pending_answer_semantic_kind: answerItem?.semantic_kind ?? null,
    pending_intake_control: controlActive,
    pending_intake_control_kind: controlItem?.kind ?? null,
    conflict_clarification: Boolean(lastSent?.conflict_clarification),
    last_sent_dir_ids: lastSent?.dir_ids ?? [],
    clarification_collection_mode: plan?.collection_mode === "clarification",
  };
}

/** Count substantive prior user turns (excluding rejected / system fillers). */
export function countSubstantiveUserTurns(
  messages: Array<{ role: string; content?: string; is_rejected?: boolean }>,
): number {
  let n = 0;
  for (const m of messages) {
    if (m.role !== "user" || m.is_rejected) continue;
    const c = (m.content ?? "").trim();
    if (!c || c === "__OPENING__" || c.startsWith("[SYSTEM:")) continue;
    n += 1;
  }
  return n;
}

export function isFirstDecisionTurn(userTurnCountIncludingCurrent: number): boolean {
  return userTurnCountIncludingCurrent <= 1;
}

/**
 * Last non-rejected assistant message looks like it posed a clarification /
 * next question the user is answering.
 */
export function assistantPosedClarification(
  messages: Array<{
    role: string;
    content?: string;
    is_rejected?: boolean;
    options?: unknown;
    meta?: { offered_options?: unknown; kind?: string };
  }>,
): boolean {
  let i = messages.length - 1;
  while (i >= 0 && messages[i]?.role === "user") i -= 1;
  while (i >= 0) {
    const m = messages[i];
    if (m.role === "assistant" && !m.is_rejected) {
      const content = (m.content ?? "").trim();
      if (!content) return false;
      if (/[?？]\s*$/.test(content) || /[?？]/.test(content.slice(-80))) {
        return true;
      }
      const opts = Array.isArray(m.options)
        ? m.options
        : Array.isArray(m.meta?.offered_options)
          ? m.meta.offered_options
          : [];
      return opts.length >= 2;
    }
    i -= 1;
  }
  return false;
}
