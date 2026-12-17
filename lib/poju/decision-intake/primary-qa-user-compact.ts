/**
 * DI21 live-test repair — lossless Primary USER compaction.
 * Keeps every Need ID + full conversation history; removes duplicate essay
 * bodies, duplicate Need fields, null shells, and code next_question_plan.
 */

const ESSAY_REF = { ref: "current_user_message.text" } as const;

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

function compactReportCoverage(coverage: unknown): unknown {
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
  // Keep page/unit missing signals without the full per-item Need re-listing.
  const missing_unit_reasons = reasons.filter((r) => r.startsWith("missing:"));
  return {
    missing_required_count: rc.missing_required_count ?? 0,
    optional_missing_count: rc.optional_missing_count ?? 0,
    delivery_ready: rc.delivery_ready ?? false,
    blocking_need_ids,
    missing_unit_reasons,
  };
}

/**
 * Compact Primary USER object after profile strip / pending attach.
 * Does not drop Need IDs or truncate conversation_history.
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
  const essay =
    (typeof currentMsg?.text === "string" && currentMsg.text) ||
    (typeof out.initial_decision_question === "string"
      ? out.initial_decision_question
      : "") ||
    "";

  if (
    essay &&
    isSameText(out.decision_question_current, out.initial_decision_question)
  ) {
    delete out.decision_question_current;
  }

  // Blueprint / DC / AIC / US: replace exact essay copies with a pointer.
  if (essay.length >= 80) {
    if (out.decision_blueprint) {
      out.decision_blueprint = replaceEssayWithRef(out.decision_blueprint, essay);
    }
    if (out.decision_context) {
      out.decision_context = replaceEssayWithRef(out.decision_context, essay);
    }
    if (out.answer_interpretation_context) {
      out.answer_interpretation_context = replaceEssayWithRef(
        out.answer_interpretation_context,
        essay,
      );
    }
    if (out.initial_decision_question === essay) {
      // Keep one canonical copy on current_user_message; initial can ref it
      // when identical (first turn).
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
    if (essay.length >= 80) {
      out.understanding_state = replaceEssayWithRef(us, essay) as Record<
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
