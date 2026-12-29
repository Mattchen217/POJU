/**
 * M1 UI projection — read the same structured Session state the model uses.
 * No re-inference of facts; no progress-from-question-count.
 */

import type { POJUMessage, POJUSessionState } from "@/lib/poju/types";
import { resolveMessageProvenance } from "./conversation-provenance";
import {
  resolveUiCollectionCluster,
  type ReportCollectionCluster,
} from "./report-need-ui-collection-cluster";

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

/** Need inventory row preserved through UI projection (identity + SSOT cluster). */
export type NeedDetailUiProjection = {
  label: string;
  priority: string;
  direction_id: string | null;
  gap_type: string;
  need_id: string | null;
  dir_id: string | null;
  collection_cluster: ReportCollectionCluster | null;
};

export type AdaptiveQuestionUiProjection = {
  /**
   * Alias of formal_question_sent — only a current-turn authorized formal ask.
   * Never falls back to unsent plan text.
   */
  current_question: string | null;
  /** Exact last_sent_question.question_text when current-turn formal ask is proven. */
  formal_question_sent: string | null;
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
  need_details: NeedDetailUiProjection[];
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

// Only localize the catalog inventory, never quotes or model-authored questions.
const areaLabels: Record<string, readonly string[]> = {
  "DIR-DEF-QUESTION": ["The decision to make","Decisión que tomar","Décision à prendre","Anstehende Entscheidung"],
  "DIR-DEF-OUTCOME": ["Desired outcome","Resultado deseado","Résultat souhaité","Gewünschtes Ergebnis"],
  "DIR-DEF-STAKES": ["What you could lose","Qué podrías perder","Ce que vous pourriez perdre","Was auf dem Spiel steht"],
  "DIR-DEF-PRIORITIES": ["Your priorities","Tus prioridades","Vos priorités","Deine Prioritäten"],
  "DIR-DEF-UNACCEPTABLE": ["Unacceptable outcomes","Resultados inaceptables","Résultats inacceptables","Inakzeptable Ergebnisse"],
  "DIR-OPT-ON-TABLE": ["Available options","Opciones disponibles","Options possibles","Verfügbare Möglichkeiten"],
  "DIR-STATUS-QUO": ["Your current situation","Situación actual","Situation actuelle","Aktuelle Situation"],
  "DIR-OPT-CONSTRAINTS": ["Limits on time, money and responsibilities","Límites de tiempo, dinero y obligaciones","Limites de temps, de budget et de disponibilité","Grenzen bei Zeit, Geld und Verpflichtungen"],
  "DIR-OPT-IRREV": ["What would be hard to reverse","Qué sería difícil de revertir","Ce qui serait difficile à annuler","Schwer umkehrbare Folgen"],
  "DIR-PAST-ATTEMPTS": ["Past attempts and lessons","Intentos anteriores y aprendizajes","Essais passés et enseignements","Bisherige Versuche und Erkenntnisse"],
  "DIR-TIMING-WINDOW": ["Decision deadline","Plazo para decidir","Délai de décision","Entscheidungsfrist"],
  "DIR-RISK-TOLERANCE": ["Worst outcome you could tolerate","Peor resultado tolerable","Pire résultat acceptable","Schlimmster tragbarer Ausgang"],
  "DIR-EXIT-CRITERIA": ["When to stop or change course","Cuándo parar o cambiar de rumbo","Quand arrêter ou changer de cap","Wann ein Wechsel oder Ausstieg nötig ist"],
  "DIR-VALIDATION-CAPACITY": ["What you can check at low cost","Qué puedes comprobar a bajo coste","Ce que vous pouvez vérifier à peu de frais","Was sich günstig prüfen lässt"],
  "DIR-STAKEHOLDERS": ["People affected","Personas afectadas","Personnes concernées","Betroffene Personen"],
  "DIR-REL-DYNAMICS": ["Relationship dynamics","Dinámica de las relaciones","Dynamique des relations","Beziehungsdynamik"],
  "DIR-JOB-OFFER": ["Job offer details","Detalles de la oferta laboral","Détails de l’offre d’emploi","Details zum Stellenangebot"],
  "DIR-BIZ-MODEL": ["Business model","Modelo de negocio","Modèle économique","Geschäftsmodell"],
  "DIR-LOCALE-MOVE": ["Relocation details","Detalles de la mudanza","Détails du déménagement","Umzugsdetails"],
  "DIR-EDU-PATH": ["Education options","Opciones educativas","Parcours possibles","Bildungswege"],
};

function localizedArea(id: string | null | undefined, locale?: string | null): string {
  const index = ["en", "es", "fr", "de"].indexOf(locale?.toLowerCase().split("-")[0] ?? "");
  return areaLabels[id ?? ""]?.[Math.max(0, index)] ?? "";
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
  const replaced = new Set(facts.flatMap(f => f.corrects_fact_ids ?? []));
  for (const f of facts) {
    if (replaced.has(f.fact_id)) continue;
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
  // Constraints have their own collection. Display only actual user assertions.
  for (const c of session.decision_context?.constraints ?? []) {
    if (c.verification_level !== "user_asserted" ||
        (c.status !== "confirmed" && c.status !== "unverified")) continue;
    const label = userFacingText(c.statement);
    if (!label || seen.has(label)) continue;
    seen.add(label);
    const confirmed = c.status === "confirmed" || c.user_confirmed;
    out.push({ label, status: confirmed ? "known" : "asserted",
      kind: confirmed ? "reality" : "user_asserted" });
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

/** Map SSOT collection_cluster → UI group. Never infer from label wording. */
function stillNeedGroupFromCluster(
  cluster: ReportCollectionCluster | null | undefined,
): StillNeedGroupId {
  if (cluster === "desired_outcome") return "want";
  if (cluster === "constraints_and_resources" || cluster === "risk_and_exit") {
    return "bear";
  }
  // problem / options / experience / validation / topic_specific / none / unmatched
  return "face";
}

function stillNeedGroupTitle(id: StillNeedGroupId, locale?: string | null): string {
  const lang = (locale ?? "zh").toLowerCase().split("-")[0];
  if (lang === "es") return {want:"Tus objetivos", face:"Tu situación", bear:"Tus límites"}[id];
  if (lang === "fr") return {want:"Vos objectifs", face:"Votre situation", bear:"Vos limites"}[id];
  if (lang === "de") return {want:"Deine Ziele", face:"Deine Situation", bear:"Deine Grenzen"}[id];
  const isZh = lang === "zh";
  if (id === "want") return isZh ? "你真正想要什么" : "What you really want";
  if (id === "bear") return isZh ? "你能够承受什么" : "What you can bear";
  return isZh ? "你目前面临什么" : "What you are facing";
}

/** Presentation grouping only — backend need inventory stays unchanged. */
function buildStillNeedGroups(
  items: Array<{ label: string; collection_cluster: ReportCollectionCluster | null }>,
  locale?: string | null,
): StillNeedGroupView[] {
  const buckets: Record<StillNeedGroupId, string[]> = {
    want: [],
    face: [],
    bear: [],
  };
  for (const item of items) {
    buckets[stillNeedGroupFromCluster(item.collection_cluster)].push(item.label);
  }
  const order: StillNeedGroupId[] = ["want", "face", "bear"];
  return order
    .filter((id) => buckets[id].length > 0)
    .map((id) => ({
      id,
      title: stillNeedGroupTitle(id, locale),
      items: buckets[id],
    }));
}

/**
 * Latest non-rejected user turn index. Formal-ask proof is scoped after this.
 */
function findLatestNonRejectedUserIndex(
  messages: POJUSessionState["messages"] | undefined,
): number {
  if (!messages?.length) return -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m && m.role === "user" && !m.is_rejected) return i;
  }
  return -1;
}

function hasAuthorizedAskDisplayMarker(
  meta: POJUMessage["meta"] | undefined,
): boolean {
  return meta?.di2_authorized_ask_displayed === true || meta?.m1_authorized_question === true;
}

type LastSentQuestionRecord = {
  question_text: string;
  plan_id: string;
  direction_id: string;
  dir_ids: string[];
  ddr_ids: string[];
  need_ids?: string[];
  fact_role_codes?: string[];
  turn_id: string;
  conflict_clarification?: unknown;
};

function isValidLastSentRecord(
  last: unknown,
): last is LastSentQuestionRecord {
  if (!last || typeof last !== "object") return false;
  const rec = last as Record<string, unknown>;
  if (typeof rec.plan_id !== "string" || rec.plan_id.length === 0) return false;
  if (typeof rec.question_text !== "string" || rec.question_text.length === 0) {
    return false;
  }
  return true;
}

/**
 * Bind a current-turn formal Assistant display to the exact last_sent_question.
 * Prefer explicit di2_authorized_ask_plan_id === last_sent.plan_id.
 * Legacy m1_authorized_question (no plan meta): turn_id === latest user client_id.
 * Never infer from question wording. Fail closed when association is unproven.
 */
function assistantAssociatesWithLastSent(input: {
  assistant: POJUMessage;
  lastSent: LastSentQuestionRecord;
  latestUser: POJUMessage;
}): boolean {
  const meta = input.assistant.meta;
  const metaPlanId = meta?.di2_authorized_ask_plan_id;
  if (typeof metaPlanId === "string" && metaPlanId.length > 0) {
    return metaPlanId === input.lastSent.plan_id;
  }
  // Legacy display rows without plan-id metadata.
  if (meta?.m1_authorized_question === true) {
    const turnId = input.lastSent.turn_id;
    const userClientId = input.latestUser.client_id;
    return (
      typeof turnId === "string" &&
      turnId.length > 0 &&
      typeof userClientId === "string" &&
      userClientId.length > 0 &&
      turnId === userClientId
    );
  }
  return false;
}

/**
 * Current-turn formal Assistant that is bound to a valid last_sent_question.
 * Marker + assistant_formal_question provenance + explicit sent-record association.
 */
export function findCurrentTurnBoundLastSentQuestion(
  session: POJUSessionState,
): LastSentQuestionRecord | null {
  const last = session.decision_understanding?.last_sent_question;
  if (!isValidLastSentRecord(last)) return null;
  const messages = session.messages;
  const userIdx = findLatestNonRejectedUserIndex(messages);
  if (userIdx < 0 || !messages) return null;
  const latestUser = messages[userIdx];
  if (!latestUser) return null;
  for (let i = userIdx + 1; i < messages.length; i += 1) {
    const m = messages[i];
    if (!m || m.role !== "assistant" || m.is_rejected) continue;
    if (!hasAuthorizedAskDisplayMarker(m.meta)) continue;
    if (resolveMessageProvenance(m).kind !== "assistant_formal_question") continue;
    if (
      !assistantAssociatesWithLastSent({
        assistant: m,
        lastSent: last,
        latestUser,
      })
    ) {
      continue;
    }
    return last;
  }
  return null;
}

/**
 * True only when a current-turn Assistant formal display is bound to the
 * exact last_sent_question record (plan_id meta or legacy turn_id).
 */
export function hasCurrentTurnAuthorizedFormalQuestion(
  session: POJUSessionState,
): boolean {
  return findCurrentTurnBoundLastSentQuestion(session) != null;
}

/**
 * Exact last_sent_question.question_text when current-turn formal ask is proven
 * and bound to that record. No plan / layer / open-Need fallback.
 * Preserve string bytes (no trim/rewrite).
 */
export function projectFormalQuestionSent(
  session: POJUSessionState,
): string | null {
  return findCurrentTurnBoundLastSentQuestion(session)?.question_text ?? null;
}

/**
 * Focus domain for the actually-sent formal question — Need/DIR association only.
 * Never strip punctuation from the question text; never use unsent plans or layer defaults.
 */
function focusLabelFromSentAssociation(
  session: POJUSessionState,
  plan: {
    missing_info?: string | null;
    expected_info?: string | null;
    decision_value?: string | null;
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
      const label = firstDisplayableLabel(dirNeed, item.missing_content, item.why);
      if (label) return label;
    }
  }
  // Also resolve labels from DC DIR need text when inventory row is absent.
  for (const dirId of dirIds) {
    const dirNeed = (dc?.dirs ?? []).find((d) => d.dir_id === dirId)?.need;
    const label = firstDisplayableLabel(dirNeed);
    if (label) return label;
  }
  return null;
}

function matchingSentPlan(
  session: POJUSessionState,
  planId: string,
): {
  missing_info?: string | null;
  expected_info?: string | null;
  decision_value?: string | null;
  dir_ids?: string[] | null;
  need_ids?: string[] | null;
  plan_id?: string;
} | null {
  const u = session.decision_understanding;
  const live = session.adaptive_ask_plan;
  if (live?.plan_id && live.plan_id === planId) return live;
  const next = u?.next_question_plan;
  if (next?.plan_id && next.plan_id === planId) return next;
  return null;
}

function projectCurrentFocusLabel(session: POJUSessionState): string | null {
  const formal = projectFormalQuestionSent(session);
  if (!formal) return null;
  const isZh = localeIsZh(session);
  const lastSent = session.decision_understanding?.last_sent_question;
  if (!lastSent) return null;

  const sentPlan = matchingSentPlan(session, lastSent.plan_id);
  const focusSource =
    focusLabelFromSentAssociation(session, sentPlan) ??
    focusLabelFromSentAssociation(session, {
      dir_ids: lastSent.dir_ids,
      need_ids: lastSent.need_ids ?? [],
      missing_info: null,
      expected_info: null,
      decision_value: null,
    });

  if (!isZh && session.locked_output_locale !== "en") return formal;
  if (!isZh && focusSource && /[\u3400-\u9fff]/u.test(focusSource)) return formal;
  if (focusSource && isDisplayableNeedLabel(focusSource)) {
    return isZh
      ? `了解${focusSource.replace(/^了解/, "")}`
      : `Explore: ${focusSource}`;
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
  const needDetailsRaw: NeedDetailUiProjection[] = (u?.need_to_understand.items ?? [])
    .map((i) => {
      const dirNeed =
        i.kind === "dir_based"
          ? (dc?.dirs ?? []).find((d) => d.dir_id === i.dir_id)?.need
          : null;
      const label = firstDisplayableLabel(
        dirNeed,
        i.kind === "dir_based" ? i.missing_content : i.why,
      );
      const need_id =
        "need_id" in i && typeof i.need_id === "string" ? i.need_id : null;
      const dir_id = i.kind === "dir_based" ? i.dir_id : null;
      return {
        label,
        priority: i.priority,
        direction_id: i.kind === "dir_based" ? i.direction_id : null,
        gap_type: i.gap_type,
        dir_id,
        need_id,
        collection_cluster: resolveUiCollectionCluster({ need_id, dir_id }),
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
  const formal_question_sent = projectFormalQuestionSent(session);
  return {
    current_question: formal_question_sent,
    formal_question_sent,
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
    need_details: needDetails,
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
  /** Alias of formal_question_sent (compat). */
  current_question: string | null;
  /** Exact authorized formal question for this turn, or null. */
  formal_question_sent: string | null;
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
  // Drop need rows that duplicate already-understood wording; keep identity + cluster.
  const understoodSet = new Set(already.map((i) => i.label.toLowerCase()));
  const hasDesiredOutcome = already.some((i) => i.kind === "desired_outcome");
  const seenLabels = new Set<string>();
  const stillNeedDetailsFiltered = ui.need_details
    .map((item) => {
      const raw = sanitizeNeedLabel(item.label);
      const label = !isZh && /[\u3400-\u9fff]/u.test(raw)
        ? localizedArea(item.dir_id, session.locked_output_locale) : raw;
      if (!label) return null;
      return { ...item, label };
    })
    .filter((item): item is NeedDetailUiProjection => {
      if (!item) return false;
      const key = item.label.toLowerCase();
      if (seenLabels.has(key)) return false;
      if (understoodSet.has(key)) return false;
      if (hasDesiredOutcome && item.dir_id === "DIR-DEF-OUTCOME") return false;
      seenLabels.add(key);
      return true;
    })
    // Cap inventory dump — prioritize earlier (already P0/P1 sorted) items.
    .slice(0, 8);
  const stillNeedFiltered = stillNeedDetailsFiltered.map((i) => i.label);
  const stillNeedGroups = buildStillNeedGroups(stillNeedDetailsFiltered, session.locked_output_locale);
  const formalQuestionSent = ui.formal_question_sent;
  const currentFocusLabel = projectCurrentFocusLabel(session);
  const conflicts = ui.open_conflicts
    .map((c) => userFacingText(c.statements.filter(Boolean).join(" \u2194 ")))
    .filter((text) => text && !stillNeedFiltered.includes(text));
  // DI21-E — live PPI / personal_pattern must not drive DecisionUnderstandingPanel.
  // Per-turn Personal Feature Analysis lives on MessageBubble corner + local side store.
  return {
    progress_percent: percent,
    progress_complete: complete,
    current_understanding: userFacingText(ui.understanding_summary) || null,
    already_understood: already,
    still_need: stillNeedFiltered,
    still_need_groups: stillNeedGroups,
    current_focus_label: currentFocusLabel,
    conflicts,
    personal_pattern_insights: [],
    show_personal_pattern: false,
    current_question: formalQuestionSent,
    formal_question_sent: formalQuestionSent,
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
  failedAttempt = false,
): POJUSessionState {
  if (!session.decision_understanding && !failedAttempt) return session;
  // A failed attempt adds no coverage and sends no new formal question.
  const previous = failedAttempt ? findLatestDecisionUnderstandingBox(session.messages) : null;
  const snapshot: DecisionUnderstandingBoxView = previous ?? (session.decision_understanding
    ? projectDecisionUnderstandingBox(session)
    : {
        progress_percent: 0, progress_complete: false,
        current_understanding: null, already_understood: [],
        still_need: [], still_need_groups: [], conflicts: [],
        personal_pattern_insights: [], show_personal_pattern: false,
        current_intake_layer: "problem_understanding",
        current_focus_label: null, current_question: null, formal_question_sent: null,
      });
  const box = failedAttempt
    ? {
        ...snapshot,
        progress_percent: snapshot.progress_percent ?? (session.decision_context ? null : 0),
        current_focus_label: null, current_question: null, formal_question_sent: null,
      }
    : snapshot;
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
