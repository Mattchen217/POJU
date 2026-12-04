/**
 * Deterministic wait-copy group selection from real turn signals.
 * No second model call. No randomness.
 */

import type {
  WaitCopyGroupId,
  WaitCopySelectInput,
} from "@/lib/poju/qa-gpt-luna/wait-copy-types";

const CORRECT_RE =
  /纠正|更正|搞错|说错|不对[，,]?\s*应|其实是|更准确|correction|correct(?:ed|ing)?|i meant|actually(?:\s+it)?\s+is|corrijo|me equivoqu|en realidad(?:\s+es)?|corriger|je me suis tromp|en fait(?:\s+c['']est)?/i;

const CONFLICT_RE =
  /矛盾|冲突|互相矛盾|不清楚|不确定|说不清|前后不一|contradict|conflict|unclear|inconsisten|不确定|contradic|conflicto|no (?:est[aá]|queda) claro|incierto|contradictoire|conflit|pas clair|incertain/i;

const GOAL_RE =
  /改主意|改变目标|换方向|换个方向|不是这个目标|重新定目标|change(?:d)?\s+(?:my\s+)?(?:mind|goal|direction)|different\s+(?:goal|direction)|new\s+goal|cambiar(?:\s+de)?\s+(?:idea|objetivo|direcci[oó]n)|changer\s+d[''](?:avis|objectif)|nouvelle?\s+direction/i;

const CONSTRAINT_RE =
  /限制条件|新增限制|但是必须|只能在|不能超过|预算有限|截止日期|deadline|budget\s+cap|constraint|must\s+(?:also|only)|only\s+if|hard\s+limit|restricci[oó]n(?:es)?\s+(?:nuev|clave|importante)|presupuesto\s+limit|plazo\s+(?:fijo|l[ií]mite)|contrainte(?:s)?\s+(?:suppl[eé]ment|nouvelle|importante)|d[eé]lai\s+imp[eé]ratif/i;

const CHALLENGE_RE =
  /不同意|质疑|反驳|你说得不对|我不认同|重新评估|disagree|you(?:'re| are)\s+wrong|reconsider|challenge|not\s+convinced|no estoy de acuerdo|reconsiderar|cuestiono|pas d['']accord|reconsid[eé]rer|conteste/i;

const COMPARE_RE =
  /比较|对比|哪个更好|两(?:个|种)选项|方案对比|compare|which\s+(?:is\s+)?better|option\s*[ab]|versus|\bvs\.?\b|comparar|cu[aá]l(?:\s+es)?\s+mejor|comparer|quelle\s+option|lequel/i;

const EXPAND_RE =
  /解释一下|展开说说|为什么这么说|详细说明|再讲讲|explain|elaborate|why\s+did\s+you|tell\s+me\s+more|explica|desarrolla|por\s+qu[eé]\s+dijiste|expliquer|d[eé]velopper|pourquoi\s+as-tu/i;

/**
 * Deep synthesis is for accumulated multi-turn context — not mere turn count.
 * Prefer intake layer + accumulated DC/understanding volume.
 */
function isDeepSynthesisContext(input: WaitCopySelectInput): boolean {
  const layer = (input.intake_layer ?? "").toLowerCase();
  if (
    layer === "report_details" ||
    layer === "final_understanding_review"
  ) {
    return true;
  }
  const facts = input.reality_fact_count ?? 0;
  const understood = input.understood_item_count ?? 0;
  // Substantial accumulated local decision context — not turn-number alone.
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

  if (CORRECT_RE.test(msg)) return "correct_information";
  if (CONFLICT_RE.test(msg)) return "information_conflict";
  if (GOAL_RE.test(msg)) return "change_goal";
  if (CONSTRAINT_RE.test(msg)) return "add_constraint";
  if (CHALLENGE_RE.test(msg)) return "challenge_previous_analysis";
  if (COMPARE_RE.test(msg)) return "compare_options";
  if (isDeepSynthesisContext(input)) return "deep_synthesis";
  if (input.answering_clarification) return "clarification_answer";
  if (input.picked_suggested_option) return "choice_selection";
  if (EXPAND_RE.test(msg)) return "expand_previous_analysis";
  return "free_input";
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
      // Explicit question mark in last sentence-ish unit, or offered options
      // that accompany an investigative question.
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
