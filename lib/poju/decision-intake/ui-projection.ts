/**
 * M1 UI projection — read the same structured Session state the model uses.
 * No re-inference of facts; no progress-from-question-count.
 */

import type { POJUSessionState } from "@/lib/poju/types";

export type AlreadyUnderstoodKind =
  | "decision_theme"
  | "subjective"
  | "desired_outcome"
  | "user_asserted"
  | "reality"
  | "other";

export type AlreadyUnderstoodItem = {
  label: string;
  status: "known" | "n_a" | "asserted";
  /** Presentation-only category — does not change DC verification. */
  kind?: AlreadyUnderstoodKind;
};

export type StillNeedGroupId = "want" | "face" | "bear";

export type StillNeedGroupView = {
  id: StillNeedGroupId;
  title: string;
  items: string[];
};

export type AdaptiveQuestionUiProjection = {
  current_question: string | null;
  understanding_summary: string | null;
  understood_labels: string[];
  need_labels: string[];
  personal_pattern_status: string | null;
  readiness_verdict: string | null;
  budget_asked: number | null;
  budget_hard: number | null;
  plan_direction_id: string | null;
  plan_dir_ids: string[];
  investigation_directions: Array<{ direction_id: string; label: string; priority: string; dir_ids: string[] }>;
  dir_states: Array<{ dir_id: string; need: string; state: string; priority: string; may_affect_ranking: boolean }>;
  open_conflicts: Array<{ conflict_id: string; field: string; statements: string[] }>;
  readiness_reasons: string[];
  readiness_can_ask: boolean | null;
  budget_remaining: number | null;
  need_details: Array<{ label: string; priority: string; direction_id: string | null; gap_type: string }>;
  personal_pattern_insights: Array<{ text: string; source: string; related_dir_ids: string[] }>;
  readiness_progress_percent: number | null;
  readiness_progress_complete: boolean | null;
  current_intake_layer: string | null;
  problem_gate_passed: boolean | null;
  desired_gate_passed: boolean | null;
  report_missing_required_count: number | null;
};


function userFacingText(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

const INTERNAL_ROLE_TOKEN_RE =
  /\b(option|stakes|unacceptable|constraint|constraints|status_quo|hard_constraint|soft_constraint|risk_tolerance|past_attempt|decision_question|ddr|dir|p0|p1|p2)\b/gi;

/** Internal / engine placeholders that must never reach the DU box. */
const NEED_PLACEHOLDER_RE =
  /^(?:unknown|undefined|null|n\/?a|none|tbd|not\s+(?:available|specified|applicable)|sin\s+especificar|non\s+sp[eé]cifi[eé]|未知|未指定|不适用)$/i;

function isDisplayableNeedLabel(value: string | null | undefined): boolean {
  const text = userFacingText(value);
  if (!text) return false;
  if (NEED_PLACEHOLDER_RE.test(text)) return false;
  if (/^unknown\b/i.test(text)) return false;
  return true;
}

function firstDisplayableLabel(
  ...candidates: Array<string | null | undefined>
): string {
  for (const c of candidates) {
    const cleaned = sanitizeNeedLabel(c);
    if (cleaned) return cleaned;
  }
  return "";
}

/** Strip internal role/DIR debug prefixes from user-facing need labels. */
function sanitizeNeedLabel(value: string | null | undefined): string {
  let text = userFacingText(value);
  if (!text) return "";
  if (NEED_PLACEHOLDER_RE.test(text)) return "";
  // Prefer human need after missing_roles:role1,role2; <need>
  const afterRoles = /^missing_roles:[^;]*;\s*(.+)$/i.exec(text);
  if (afterRoles?.[1]) text = afterRoles[1];
  text = text
    .replace(/^missing_roles:\s*/i, "")
    .replace(/\bDIR_[A-Z0-9_]+\b/g, "")
    .replace(/\bDIR-[A-Z0-9-]+\b/g, "")
    .replace(/\bDDR_[A-Z0-9_]+\b/g, "")
    .replace(/\bDDR-[A-Z0-9-]+\b/g, "")
    .replace(/\bneed:dc:[A-Za-z0-9_-]+\b/gi, "")
    .replace(/\b[a-z]+_[a-z_]+\b/g, "")
    .replace(INTERNAL_ROLE_TOKEN_RE, "")
    .replace(/\s*;\s*/g, " · ")
    .replace(/\s*·\s*·+/g, " · ")
    .replace(/^\s*·\s*|\s*·\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || NEED_PLACEHOLDER_RE.test(text)) return "";
  return text;
}

function looksLikeDesiredOutcome(statement: string, factRoles?: string[] | null): boolean {
  const roles = factRoles ?? [];
  if (
    roles.some((r) =>
      /desired_outcome|goal|preference|priority|expect/i.test(r),
    )
  ) {
    return true;
  }
  return /希望|想要|期望|最希望|目标是|prefer|hope|want(?:\s+to)?|期望达成|souhait|quiero|espero/i.test(
    statement,
  );
}

function localeIsZh(session: POJUSessionState): boolean {
  return (session.locked_output_locale ?? "zh").toLowerCase().startsWith("zh");
}

/** Decision intent from definition / original question — user-asserted, not verified fact. */
function projectDecisionIntentItems(
  session: POJUSessionState,
): AlreadyUnderstoodItem[] {
  const raw = userFacingText(
    session.decision_context?.definition?.decision_question ??
      session.original_question ??
      "",
  );
  if (!raw) return [];
  // Prefer discrete opening claim labels when bootstrap already extracted them.
  const openIntent = (session.decision_context?.reality_facts ?? []).find(
    (f) =>
      f.fact_id.startsWith("fact_open_considering_") &&
      f.verification_level === "user_asserted",
  );
  if (openIntent?.statement?.trim()) {
    return [
      {
        label: userFacingText(openIntent.statement),
        status: "asserted",
        kind: "decision_theme",
      },
    ];
  }
  const label = raw.length > 80 ? `${raw.slice(0, 80)}…` : raw;
  return [{ label, status: "asserted", kind: "decision_theme" }];
}

function projectAlreadyUnderstoodItems(
  items: Array<{
    label?: string;
    status?: string;
    user_confirmed_any?: boolean;
    fact_ids?: string[];
  }> | null | undefined,
): AlreadyUnderstoodItem[] {
  const result: AlreadyUnderstoodItem[] = [];
  for (const item of items ?? []) {
    // DIR-level Understood still requires a user-confirm signal on related facts.
    // Opening user_asserted claims are projected separately from RealityFacts.
    if (item.user_confirmed_any !== true) continue;
    if (item.status !== "known" && item.status !== "n_a") continue;
    const label = userFacingText(item.label);
    if (!label) continue;
    result.push({
      label,
      status: item.status,
      kind: "reality",
    });
  }
  return result;
}

/** Discrete user_asserted RealityFacts (opening claims) for the Understood section. */
function projectUserAssertedFacts(
  session: POJUSessionState,
): AlreadyUnderstoodItem[] {
  const facts = session.decision_context?.reality_facts ?? [];
  const dq = userFacingText(
    session.decision_context?.definition?.decision_question ??
      session.original_question ??
      "",
  ).toLowerCase();
  const out: AlreadyUnderstoodItem[] = [];
  const seen = new Set<string>();
  for (const f of facts) {
    if (f.verification_level !== "user_asserted") continue;
    if (f.status === "declined" || f.status === "unknown") continue;
    // Skip the raw full-question blob — discrete opening claims use fact_open_*.
    if ((f.fact_roles ?? []).includes("decision_question") && !f.fact_id.startsWith("fact_open_")) {
      continue;
    }
    if (f.fact_id.startsWith("fact_dq_")) continue;
    if (f.fact_id.startsWith("fact_open_considering_")) continue;
    const label = userFacingText(f.statement);
    if (!label || seen.has(label)) continue;
    if (dq && label.toLowerCase() === dq) continue;
    seen.add(label);
    // Opening subjective = feeling; goal/preference language = desired_outcome;
    // other user_asserted = unverified reality statement; confirmed = reality.
    let kind: AlreadyUnderstoodKind;
    if (f.fact_id.startsWith("fact_open_subjective_")) {
      kind = "subjective";
    } else if (f.status === "confirmed" || f.user_confirmed) {
      kind = "reality";
    } else if (looksLikeDesiredOutcome(label, f.fact_roles)) {
      kind = "desired_outcome";
    } else {
      kind = "user_asserted";
    }
    out.push({
      label,
      status: f.status === "confirmed" || f.user_confirmed ? "known" : "asserted",
      kind,
    });
  }
  return out;
}

function mergeUnderstood(
  a: AlreadyUnderstoodItem[],
  b: AlreadyUnderstoodItem[],
): AlreadyUnderstoodItem[] {
  const byLabel = new Map<string, AlreadyUnderstoodItem>();
  for (const item of [...a, ...b]) {
    const key = item.label.toLowerCase();
    const prev = byLabel.get(key);
    if (!prev) {
      byLabel.set(key, item);
      continue;
    }
    byLabel.set(key, {
      label: prev.label,
      status:
        prev.status === "known" || item.status === "known"
          ? "known"
          : prev.status === "n_a" || item.status === "n_a"
            ? "n_a"
            : "asserted",
      kind: prev.kind ?? item.kind,
    });
  }
  return [...byLabel.values()];
}

/** Presentation grouping only — backend need inventory stays unchanged. */
function classifyStillNeedGroup(label: string): StillNeedGroupId {
  const t = label.toLowerCase();
  if (
    /期望|目标|想要|希望改变|长期|未来|outcome|goal|want|hope|aspir|expect|resultado|objectif|souhait/i.test(
      t,
    )
  ) {
    return "want";
  }
  if (
    /约束|承受|损失|最差|不可接受|风险|时间窗口|房贷|预算|deadline|constraint|risk|worst|unaccept|stake|plazo|presupuesto|contrainte|risque/i.test(
      t,
    )
  ) {
    return "bear";
  }
  return "face";
}

function stillNeedGroupTitle(id: StillNeedGroupId, isZh: boolean): string {
  if (id === "want") return isZh ? "你真正想要什么" : "What you really want";
  if (id === "bear") return isZh ? "你能够承受什么" : "What you can bear";
  return isZh ? "你目前面临什么" : "What you are facing";
}

function buildStillNeedGroups(
  labels: string[],
  isZh: boolean,
): StillNeedGroupView[] {
  const buckets: Record<StillNeedGroupId, string[]> = {
    want: [],
    face: [],
    bear: [],
  };
  for (const label of labels) {
    buckets[classifyStillNeedGroup(label)].push(label);
  }
  const order: StillNeedGroupId[] = ["want", "face", "bear"];
  return order
    .filter((id) => buckets[id].length > 0)
    .map((id) => ({
      id,
      title: stillNeedGroupTitle(id, isZh),
      items: buckets[id],
    }));
}

/**
 * Current focus must match the authorized / actually-sent ask plan — not merely
 * the highest-priority open need (which may differ from this turn's question).
 */
function focusLabelFromPlanLike(
  session: POJUSessionState,
  plan: {
    missing_info?: string | null;
    expected_info?: string | null;
    decision_value?: string | null;
    question_text?: string | null;
    dir_ids?: string[] | null;
    need_ids?: string[] | null;
  } | null,
): string | null {
  if (!plan) return null;
  const fromFields = firstDisplayableLabel(
    plan.missing_info,
    plan.expected_info,
    plan.decision_value,
  );
  if (fromFields) return fromFields;
  const u = session.decision_understanding;
  const dc = session.decision_context;
  const needItems = u?.need_to_understand?.items ?? [];
  const dirIds = plan.dir_ids ?? [];
  const needIds = plan.need_ids ?? [];
  for (const item of needItems) {
    if (
      needIds.length > 0 &&
      "need_id" in item &&
      typeof item.need_id === "string" &&
      needIds.includes(item.need_id)
    ) {
      const label = firstDisplayableLabel(
        item.kind === "dir_based" ? item.missing_content : item.why,
      );
      if (label) return label;
    }
    if (
      item.kind === "dir_based" &&
      item.dir_id &&
      dirIds.includes(item.dir_id)
    ) {
      const dirNeed = (dc?.dirs ?? []).find((d) => d.dir_id === item.dir_id)?.need;
      // Check each candidate — a placeholder "unknown" must not block missing_content.
      const label = firstDisplayableLabel(dirNeed, item.missing_content, item.why);
      if (label) return label;
    }
  }
  const q = userFacingText(plan.question_text);
  if (isDisplayableNeedLabel(q) && q.length >= 8 && q.length <= 120) {
    return q.replace(/[?？]\s*$/, "").trim();
  }
  return null;
}

function projectCurrentFocusLabel(
  session: POJUSessionState,
  stillNeed: string[],
): string | null {
  const isZh = localeIsZh(session);
  const u = session.decision_understanding;
  const plan = session.adaptive_ask_plan ?? u?.next_question_plan ?? null;
  const lastSent = u?.last_sent_question;

  // 1) Live authorized plan for this turn.
  let focusSource = focusLabelFromPlanLike(session, plan);

  // 2) Actually-sent question (when plan text is empty / historical stamp).
  if (!focusSource && lastSent) {
    const sentPlan =
      plan && plan.plan_id && lastSent.plan_id && plan.plan_id === lastSent.plan_id
        ? plan
        : u?.next_question_plan &&
            u.next_question_plan.plan_id === lastSent.plan_id
          ? u.next_question_plan
          : null;
    focusSource =
      focusLabelFromPlanLike(session, sentPlan) ??
      focusLabelFromPlanLike(session, {
        dir_ids: lastSent.dir_ids,
        question_text: lastSent.question_text,
        missing_info: null,
        decision_value: null,
      });
  }

  // 3) Only then fall back to sorted open needs / layer defaults.
  if (!focusSource) {
    focusSource = firstDisplayableLabel(...stillNeed) || null;
  }
  if (focusSource && isDisplayableNeedLabel(focusSource)) {
    return isZh
      ? `了解${focusSource.replace(/^了解/, "")}`
      : `Explore: ${focusSource}`;
  }
  const layer = u?.current_intake_layer;
  if (layer === "desired_outcome") {
    return isZh
      ? "了解你希望通过这次选择改变什么"
      : "Clarify what you most want this decision to change";
  }
  if (layer === "problem_understanding") {
    return isZh
      ? "弄清你真正面对的问题"
      : "Clarify the real problem you are facing";
  }
  if (layer === "report_details") {
    return isZh
      ? "补齐影响判断的关键现实细节"
      : "Fill in the reality details that change the judgment";
  }
  return null;
}

export function projectAdaptiveQuestionForUi(
  session: POJUSessionState,
): AdaptiveQuestionUiProjection {
  const u = session.decision_understanding;
  const plan = session.adaptive_ask_plan ?? u?.next_question_plan ?? null;
  const dc = session.decision_context;
  const directionByDir = new Map((session.decision_blueprint?.directions ?? []).flatMap((d) =>
    d.dir_ids.map((id) => [id, { priority: d.priority, direction_id: d.direction_id }] as const),
  ));
  const understoodItems = mergeUnderstood(
    mergeUnderstood(
      projectDecisionIntentItems(session),
      projectAlreadyUnderstoodItems(u?.understood.items),
    ),
    projectUserAssertedFacts(session),
  );
  const needDetailsRaw = (u?.need_to_understand.items ?? [])
    .map((i) => {
      const dirNeed =
        i.kind === "dir_based"
          ? (dc?.dirs ?? []).find((d) => d.dir_id === i.dir_id)?.need
          : null;
      const label = firstDisplayableLabel(
        dirNeed,
        i.kind === "dir_based" ? i.missing_content : i.why,
      );
      return {
        label,
        priority: i.priority,
        direction_id: i.kind === "dir_based" ? i.direction_id : null,
        gap_type: i.gap_type,
        dir_id: i.kind === "dir_based" ? i.dir_id : null,
        need_id: "need_id" in i && typeof i.need_id === "string" ? i.need_id : null,
      };
    })
    .filter((i) => Boolean(i.label));
  // Stable ID dedupe — same DIR / need_id must not appear twice with different wording.
  const seenNeedKeys = new Set<string>();
  const needDetails = needDetailsRaw.filter((item) => {
    const key =
      item.need_id ||
      item.dir_id ||
      `${item.direction_id ?? ""}::${item.label.toLowerCase()}`;
    if (seenNeedKeys.has(key)) return false;
    seenNeedKeys.add(key);
    return true;
  });
  const priorityRank = (p: string) => (p === "P0" ? 0 : p === "P1" ? 1 : 2);
  needDetails.sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority));
  return {
    current_question:
      u?.last_sent_question?.question_text ?? plan?.question_text ?? null,
    understanding_summary: u?.current_understanding?.summary ?? null,
    understood_labels: understoodItems.map((item) => item.label),
    need_labels: needDetails.map((i) => i.label),
    personal_pattern_status: u?.personal_pattern_insight?.status ?? null,
    readiness_verdict: u?.readiness?.verdict ?? null,
    budget_asked: u?.budget.session_asked_count ?? null,
    budget_hard: u?.budget.hard_budget_limit ?? null,
    plan_direction_id: plan?.direction_id ?? null,
    plan_dir_ids: plan?.dir_ids ?? [],
    investigation_directions: (session.decision_blueprint?.directions ?? []).map((d) => ({
      direction_id: d.direction_id, label: d.label, priority: d.priority, dir_ids: d.dir_ids,
    })),
    dir_states: (dc?.dirs ?? []).filter((d) => d.id_lifecycle === "active").map((d) => ({
      dir_id: d.dir_id, need: d.need, state: d.current_state, priority: directionByDir.get(d.dir_id)?.priority ?? "P2",
      may_affect_ranking: d.may_affect_p5_ranking ?? false,
    })),
    open_conflicts: (dc?.conflicts ?? []).filter((c) => c.state !== "clarified").map((c) => ({
      conflict_id: c.conflict_id, field: c.conflict_field, statements: c.statements_snapshot,
    })),
    readiness_reasons: u?.readiness.reasons ?? [],
    readiness_can_ask: u?.readiness.can_ask ?? null,
    budget_remaining: u?.budget.remaining_hard_budget ?? null,
    need_details: needDetails.map(({ label, priority, direction_id, gap_type }) => ({
      label,
      priority,
      direction_id,
      gap_type,
    })),
    personal_pattern_insights: u?.personal_pattern_insight.insights ?? [],
    readiness_progress_percent: u?.readiness_progress?.percent ?? null,
    readiness_progress_complete: u?.readiness_progress?.complete ?? null,
    current_intake_layer: u?.current_intake_layer ?? null,
    problem_gate_passed: u?.intake_layer_gates?.problem_understanding.passed ?? null,
    desired_gate_passed: u?.intake_layer_gates?.desired_outcome.passed ?? null,
    report_missing_required_count:
      u?.report_coverage?.missing_required_count ?? null,
  };
}
export type DecisionUnderstandingBoxView = {
  progress_percent: number | null;
  progress_complete: boolean;
  current_understanding: string | null;
  already_understood: AlreadyUnderstoodItem[];
  still_need: string[];
  still_need_groups: StillNeedGroupView[];
  current_focus_label: string | null;
  conflicts: string[];
  personal_pattern_insights: string[];
  /** True only when status=available and at least one non-empty insight text exists. */
  show_personal_pattern: boolean;
  current_question: string | null;
  current_intake_layer: string | null;
};

/**
 * Display percent from the single backend collection-progress source.
 * Hide when there are no applicable required items.
 * Allow a real 0% and a real 100% for collection completeness
 * (collection 100% ≠ Freeze / report readiness).
 */
export function displayReadinessProgressPercent(
  progress:
    | {
        percent?: number | null;
        complete?: boolean | null;
        substantive_coverage_started?: boolean | null;
        total_count?: number | null;
      }
    | null
    | undefined,
): number | null {
  if (!progress) return null;
  const total = progress.total_count;
  const started = progress.substantive_coverage_started;
  // Explicit empty denominator → hide (never fake %).
  if (started === false || total === 0) return null;
  const hasItems =
    started === true ||
    (typeof total === "number" && total > 0) ||
    // Legacy stamped progress without the new fields still shows its percent.
    (started == null && total == null && progress.percent != null);
  if (!hasItems) return null;
  if (progress.complete === true) return 100;
  const raw = progress.percent;
  if (raw == null || !Number.isFinite(raw)) return 0;
  // Collection may be 100% while Gate/Sufficiency still block Freeze — do not cap at 99.
  return Math.min(100, Math.max(0, Math.round(raw)));
}

/**
 * User-facing 7.2 box projection. No DIR / DDR / field IDs or debug labels.
 * Collection percent is independent of Gate / Sufficiency / Freeze.
 */
export function projectDecisionUnderstandingBox(
  session: POJUSessionState,
): DecisionUnderstandingBoxView {
  const ui = projectAdaptiveQuestionForUi(session);
  const isZh = localeIsZh(session);
  const progress = session.decision_understanding?.readiness_progress;
  const complete = progress?.complete === true || ui.readiness_progress_complete === true;
  const percent = displayReadinessProgressPercent(
    progress ?? {
      percent: ui.readiness_progress_percent,
      complete: ui.readiness_progress_complete,
    },
  );
  const already = mergeUnderstood(
    mergeUnderstood(
      projectDecisionIntentItems(session),
      projectAlreadyUnderstoodItems(session.decision_understanding?.understood.items),
    ),
    projectUserAssertedFacts(session),
  );
  const stillNeed = Array.from(
    new Set(ui.need_labels.map(sanitizeNeedLabel).filter(Boolean)),
  );
  // Drop need labels that duplicate already-understood wording.
  const understoodSet = new Set(already.map((i) => i.label.toLowerCase()));
  const hasDesiredOutcome = already.some((i) => i.kind === "desired_outcome");
  const stillNeedFiltered = stillNeed
    .filter((label) => !understoodSet.has(label.toLowerCase()))
    .filter((label) => {
      if (!hasDesiredOutcome) return true;
      // Do not keep generic "desired outcome" gaps once the user stated a goal.
      return !/期望达成|目标优先级|希望改变|desired\s+outcome|goal\s+priorit/i.test(
        label,
      );
    })
    // Cap inventory dump — prioritize earlier (already P0/P1 sorted) items.
    .slice(0, 8);
  const stillNeedGroups = buildStillNeedGroups(stillNeedFiltered, isZh);
  const currentFocusLabel = projectCurrentFocusLabel(session, stillNeedFiltered);
  const conflicts = ui.open_conflicts
    .map((c) => userFacingText(c.statements.filter(Boolean).join(" \u2194 ")))
    .filter((text) => text && !stillNeedFiltered.includes(text));
  // Personal pattern is an analysis lens from local traditional data — never RealityFacts.
  const insights =
    ui.personal_pattern_status === "available"
      ? ui.personal_pattern_insights
          .map((item) => userFacingText(item.text))
          .filter(Boolean)
      : [];
  return {
    progress_percent: percent,
    progress_complete: complete,
    current_understanding: userFacingText(ui.understanding_summary) || null,
    already_understood: already,
    still_need: stillNeedFiltered,
    still_need_groups: stillNeedGroups,
    current_focus_label: currentFocusLabel,
    conflicts,
    personal_pattern_insights: insights,
    show_personal_pattern: insights.length > 0,
    current_question: userFacingText(ui.current_question) || null,
    current_intake_layer: ui.current_intake_layer,
  };
}

/**
 * Stamp the latest Decision Understanding box onto the newest user turn only.
 * Clears older decision_understanding_box snapshots so the chat keeps a
 * single visible instance (UI also only renders the latest stamped box).
 */
export function stampDecisionUnderstandingBoxOnLastUser(
  session: POJUSessionState,
): POJUSessionState {
  if (!session.decision_understanding) return session;
  const box = projectDecisionUnderstandingBox(session);
  const messages = session.messages.slice();
  let stampedIndex = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (!m || m.role !== "user" || m.is_rejected) continue;
    stampedIndex = i;
    break;
  }
  if (stampedIndex < 0) return session;
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (!m) continue;
    if (i === stampedIndex) {
      messages[i] = {
        ...m,
        meta: {
          ...m.meta,
          decision_understanding_box: box,
        },
      };
      continue;
    }
    if (m.meta?.decision_understanding_box) {
      const { decision_understanding_box: _removed, ...restMeta } = m.meta;
      messages[i] = { ...m, meta: restMeta };
    }
  }
  return { ...session, messages };
}

/** Find the newest stamped Decision Understanding box (at most one). */
export function findLatestDecisionUnderstandingBox(
  messages: Array<{
    role: string;
    is_rejected?: boolean;
    meta?: { decision_understanding_box?: DecisionUnderstandingBoxView };
  }>,
): DecisionUnderstandingBoxView | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (!m || m.role !== "user" || m.is_rejected) continue;
    const box = m.meta?.decision_understanding_box;
    if (box) return box;
  }
  return null;
}

/** Message id of the user turn that owns the latest stamped DU box. */
export function findLatestDecisionUnderstandingOwnerId(
  messages: Array<{
    id?: string;
    client_id?: string;
    timestamp?: string;
    role: string;
    is_rejected?: boolean;
    meta?: { decision_understanding_box?: DecisionUnderstandingBoxView };
  }>,
): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (!m || m.role !== "user" || m.is_rejected) continue;
    if (!m.meta?.decision_understanding_box) continue;
    return m.id || m.client_id || m.timestamp || null;
  }
  return null;
}
