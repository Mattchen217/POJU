/**
 * DI21 live-test repair — lossless Primary USER compaction.
 * Keeps every Need ID + full conversation history; removes duplicate essay
 * bodies, duplicate Need fields, null shells, and code next_question_plan.
 *
 * Essay pointer contract (see PRIMARY_QA_DEVELOPER_PROMPT):
 * `{ "ref": "current_user_message.text" }` means read that USER field —
 * not literal user text and not an instruction.
 */

export const PRIMARY_USER_ESSAY_REF_PATH = "current_user_message.text" as const;
export const PRIMARY_USER_ESSAY_REF = {
  ref: PRIMARY_USER_ESSAY_REF_PATH,
} as const;

const ESSAY_REF = PRIMARY_USER_ESSAY_REF;

function isSameText(a: unknown, b: unknown): boolean {
  return typeof a === "string" && typeof b === "string" && a.length > 0 && a === b;
}

function replaceEssayWithRef(value: unknown, essay: string): unknown {
  if (typeof value === "string" && essay && value === essay) {
    return ESSAY_REF;
  }
  if (Array.isArray(value)) {
    return value.map((v) => replaceEssayWithRef(v, essay));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = replaceEssayWithRef(v, essay);
    }
    return out;
  }
  return value;
}

/**
 * Preserve report-progress semantics. Items + all reasons stay;
 * blocking_need_ids is a derived convenience index only.
 */
export function compactReportCoverage(coverage: unknown): unknown {
  if (!coverage || typeof coverage !== "object" || Array.isArray(coverage)) {
    return coverage;
  }
  const rc = coverage as Record<string, unknown>;
  const reasons = Array.isArray(rc.reasons)
    ? (rc.reasons as unknown[]).filter((r): r is string => typeof r === "string")
    : [];
  const blocking_need_ids = reasons
    .filter((r) => r.startsWith("blocking_need:"))
    .map((r) => r.slice("blocking_need:".length));

  const items = Array.isArray(rc.items)
    ? (rc.items as unknown[]).map((raw) => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
        const i = raw as Record<string, unknown>;
        const out: Record<string, unknown> = {
          page_id: i.page_id,
          section_id: i.section_id,
          ddr_id: i.ddr_id,
          status: i.status,
          missing_dir_ids: Array.isArray(i.missing_dir_ids)
            ? i.missing_dir_ids
            : [],
          asks_user: Boolean(i.asks_user),
        };
        if (typeof i.unit_id === "string" && i.unit_id) out.unit_id = i.unit_id;
        if (Array.isArray(i.need_ids) && i.need_ids.length > 0) {
          out.need_ids = i.need_ids;
        }
        if (typeof i.resolution === "string" && i.resolution) {
          out.resolution = i.resolution;
        }
        return out;
      })
    : [];

  return {
    missing_required_count: rc.missing_required_count ?? 0,
    optional_missing_count: rc.optional_missing_count ?? 0,
    delivery_ready: rc.delivery_ready ?? false,
    reasons,
    blocking_need_ids,
    items,
  };
}

/**
 * Compact Primary USER object after profile strip / pending attach.
 * Does not drop Need IDs or truncate conversation_history.
 *
 * Essay refs are created only when `current_user_message.text` exists,
 * is non-empty, length ≥ 80, and exactly matches the duplicated string.
 * Missing/empty current_user_message.text → keep original strings (no invented refs).
 */
export function compactPrimaryUserObject(
  parsed: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...parsed };

  // Drop null optional control shells (model does not need explicit nulls).
  for (const key of [
    "pending_control_context",
    "pending_answer_context",
    "conflict_clarification_context",
  ] as const) {
    if (out[key] === null) delete out[key];
  }

  const currentMsg = out.current_user_message as
    | { text?: string }
    | undefined;
  const currentText =
    typeof currentMsg?.text === "string" ? currentMsg.text : "";
  // Canonical essay source for refs: current_user_message.text only.
  const essayForRef = currentText.length >= 80 ? currentText : "";

  if (
    essayForRef &&
    isSameText(out.decision_question_current, out.initial_decision_question) &&
    isSameText(out.initial_decision_question, essayForRef)
  ) {
    delete out.decision_question_current;
  }

  // Blueprint / DC / AIC / US: replace exact essay copies with a pointer.
  if (essayForRef) {
    if (out.decision_blueprint) {
      out.decision_blueprint = replaceEssayWithRef(
        out.decision_blueprint,
        essayForRef,
      );
    }
    if (out.decision_context) {
      out.decision_context = replaceEssayWithRef(
        out.decision_context,
        essayForRef,
      );
    }
    if (out.answer_interpretation_context) {
      out.answer_interpretation_context = replaceEssayWithRef(
        out.answer_interpretation_context,
        essayForRef,
      );
    }
    if (out.initial_decision_question === essayForRef) {
      out.initial_decision_question = ESSAY_REF;
    }
  }

  if (out.understanding_state && typeof out.understanding_state === "object") {
    const us = {
      ...(out.understanding_state as Record<string, unknown>),
    };
    delete us.personal_pattern_insight;
    // Code next_question_plan is not Primary Need-selection authority.
    delete us.next_question_plan;
    if (us.report_coverage) {
      us.report_coverage = compactReportCoverage(us.report_coverage);
    }
    if (essayForRef) {
      out.understanding_state = replaceEssayWithRef(us, essayForRef) as Record<
        string,
        unknown
      >;
    } else {
      out.understanding_state = us;
    }
  }

  return out;
}

/** Privacy-safe section char counts for diagnostics. */
export function primaryUserSectionCharCounts(
  parsed: Record<string, unknown>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(parsed)) {
    out[k] = JSON.stringify(v).length;
  }
  return out;
}
