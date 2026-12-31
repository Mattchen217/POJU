/**
 * Layer-1 wait status for Q&A turns.
 * Every stage must map to a real backend phase — never time-based carousel.
 *
 * User-visible wait body is driven by the fixed wait-copy library carousel
 * (see wait-copy-library.ts). Layer-1 SSE stages remain for diagnostics /
 * lifecycle; they must not invent fake progress.
 *
 * Event semantics (strict):
 * - message_received: invoke accepted the user message
 * - building_context: backend started assembling Understanding context
 * - model_submitted: model call started (request submitted to provider)
 * - model_output_started: first real Responses `output_text.delta` arrived
 *
 * Reasoning-summary deltas are NOT a Layer-1 stage and must not interrupt
 * the fixed wait-copy carousel in the user-visible wait panel.
 */

import { waitCopyAnalyzingTitle } from "@/lib/poju/qa-gpt-luna/wait-copy-library";

export const QA_WAIT_STAGES = [
  "message_received",
  "building_context",
  "model_submitted",
  "model_output_started",
] as const;

export type QaWaitStage = (typeof QA_WAIT_STAGES)[number];

export type QaWaitStatusEvent = {
  stage: QaWaitStage;
  /** User-visible single-line status (already localized). */
  text: string;
  request_id?: string | null;
  call_id?: string | null;
  phase_name?: string | null;
};

/** Soft topic hint from the user statement — never a fixed carousel script. */
function topicHint(userText: string | null | undefined, locale: string): string {
  const raw = (userText ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  const zh = locale.toLowerCase().startsWith("zh");
  const slice = raw.length > 18 ? `${raw.slice(0, 18)}…` : raw;
  // Prefer topic family over raw quote when obvious.
  if (/换工作|离职|跳槽|工作|career|job|resign/i.test(raw)) {
    return zh ? "这次的工作选择" : "this career decision";
  }
  if (/创业|生意|business|startup/i.test(raw)) {
    return zh ? "这次的创业/事业决定" : "this business decision";
  }
  if (/关系|婚姻|分手|恋爱|relationship|partner/i.test(raw)) {
    return zh ? "这次的关系决定" : "this relationship decision";
  }
  if (/家庭|父母|孩子|family/i.test(raw)) {
    return zh ? "这次的家庭决定" : "this family decision";
  }
  return zh ? `「${slice}」` : `"${slice}"`;
}

export function buildQaWaitStatusText(input: {
  stage: QaWaitStage;
  locale?: string;
  user_statement?: string | null;
}): string {
  const locale = input.locale ?? "zh";
  const zh = locale.toLowerCase().startsWith("zh");
  const topic = topicHint(input.user_statement, locale);

  switch (input.stage) {
    case "message_received":
      if (topic) {
        return zh
          ? `正在整理你这次提出的问题——${topic}……`
          : `Organizing what you just asked about ${topic}…`;
      }
      return zh
        ? "正在整理你这次提出的问题……"
        : "Organizing the question you just shared…";
    case "building_context":
      return zh
        ? "正在梳理这次问题涉及的现实条件……"
        : "Gathering the real-world conditions around this decision…";
    case "model_submitted":
      return zh
        ? "正在分析你提供的信息……"
        : "Analyzing the information you provided…";
    case "model_output_started":
      // Real first output_text.delta only — not reasoning-summary arrival.
      return zh
        ? "正在整理本轮回复……"
        : "Assembling this turn’s reply…";
    default:
      return zh ? "正在分析……" : "Analyzing…";
  }
}

function countScriptClasses(text: string): {
  cjk: number;
  latin: number;
  other: number;
} {
  let cjk = 0;
  let latin = 0;
  let other = 0;
  for (const ch of text) {
    if (/[\u3400-\u9fff\uf900-\ufaff]/.test(ch)) cjk += 1;
    else if (/[A-Za-z]/.test(ch)) latin += 1;
    else if (/\s|[0-9.,;:!?'"()\-—…、，。！？：；]/.test(ch)) continue;
    else other += 1;
  }
  return { cjk, latin, other };
}

/**
 * Safety filter for model reasoning_summary before UI.
 * Returns null when the chunk is empty, technical, meta-reflective,
 * locale-mismatched, or otherwise unsuitable for ordinary users.
 *
 * When unsure → drop (keep last Layer-1 wait_status line).
 * Never treat reasoning summary as a public interface for hidden reasoning.
 */
export function filterReasoningSummaryForUi(
  text: string | null | undefined,
  locale?: string | null,
): string | null {
  const raw = (text ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return null;
  // Allow short CJK progress crumbs ("正在…") while still dropping empty noise.
  if ([...raw].length < 2) return null;

  const lower = raw.toLowerCase();
  if (/^[\{\[]/.test(raw)) return null;

  // Internal / engineering / schema talk — category drops, not a growing phrase table.
  const internalCategory =
    /\bjson\b|\bschema\b|\bprompt\b|system prompt|tool_call|function_call|response_format|candidate_id|\bdir_id\b|\bddr\b|realityfact|openrouter|max_tokens|reasoning_effort|⟦t:|⟦w:|glossar|closed.?set|ziwei|八字原盘|紫微闭集|术语闭集|字段|payload|response_text|suggested_replies/i;
  if (internalCategory.test(raw)) return null;

  // Model self-talk / meta-instruction — not user-facing work content.
  const metaReflection =
    /\bi should\b|\bi need to\b|\bi'm going to\b|\bi will\b|\blet me\b|\bthe user\b|\bmy response\b|\bavoid(?:ing)?\b.{0,40}\b(?:jargon|terminology|traditional)\b|\blooking at the (?:prompt|schema|json|instructions)\b|\bchecking the (?:schema|format|json)\b|避免使用传统|避免行话|我需要先|我应该先|让我先|用户说的是|按照提示词|按 schema|按 JSON/i;
  if (metaReflection.test(raw)) return null;

  const lang = (locale ?? "").toLowerCase();
  const preferZh = !lang || lang.startsWith("zh");
  const { cjk, latin } = countScriptClasses(raw);
  const letters = cjk + latin;

  // Locale consistency: zh sessions must not show Latin-only model self-summary.
  if (preferZh && letters > 0 && cjk === 0 && latin >= 8) {
    return null;
  }
  // en sessions: drop CJK-only crumbs (rare) that are unrelated to EN UI.
  if (lang.startsWith("en") && letters > 0 && latin === 0 && cjk >= 4) {
    return null;
  }

  // Prefer the latest sentence-ish unit for single-line display.
  const parts = raw
    .split(/(?<=[。！？.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const line = (parts[parts.length - 1] ?? raw).trim();
  if ([...line].length < 2) return null;

  // Re-check the chosen line (accumulated fragment may end on a bad sentence).
  if (internalCategory.test(line) || metaReflection.test(line)) return null;
  const lineScripts = countScriptClasses(line);
  const lineLetters = lineScripts.cjk + lineScripts.latin;
  if (
    preferZh &&
    lineLetters > 0 &&
    lineScripts.cjk === 0 &&
    lineScripts.latin >= 8
  ) {
    return null;
  }

  const max = 72;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

// Public progress uses only transport/receipt milestones, never transcript
// text, provider reasoning or elapsed-time guesses.
const turnCopy = {
  preparing: ["Preparing your message…","正在准备消息…","Preparando tu mensaje…","Préparation du message…","Nachricht wird vorbereitet…"],
  message_received: ["Message received. Waiting for analysis…","已收到消息，等待分析…","Mensaje recibido. Esperando el análisis…","Message reçu. En attente de l’analyse…","Nachricht erhalten. Analyse steht aus…"],
  model_submitted: ["Analysis requested. Waiting for a response…","已请求分析，等待 Eastern OS 响应…","Análisis solicitado. Esperando respuesta…","Analyse demandée. En attente de réponse…","Analyse angefordert. Warte auf Antwort…"],
  model_active: ["Eastern OS is working…","Eastern OS 正在分析…","Eastern OS está trabajando…","Eastern OS est en cours de traitement…","Eastern OS arbeitet…"],
  model_output_started: ["Eastern OS is writing its response…","Eastern OS 正在生成回复…","Eastern OS está generando su respuesta…","Eastern OS rédige sa réponse…","Eastern OS erstellt die Antwort…"],
  saving: ["Saving this turn…","正在保存本轮对话…","Guardando este turno…","Enregistrement de cet échange…","Dieser Austausch wird gespeichert…"],
  saved: ["Saved","已保存","Guardado","Enregistré","Gespeichert"],
} as const;

export function chatMilestone(stage: string, locale: string): string {
  if (!Object.prototype.hasOwnProperty.call(turnCopy, stage)) return "";
  const index = ["en","zh","es","fr","de"].indexOf(locale.toLowerCase().split(/[-_]/)[0]);
  return turnCopy[stage as keyof typeof turnCopy][Math.max(0,index)];
}

export function liveAnalyzingTitle(locale?: string): string {
  return waitCopyAnalyzingTitle(locale);
}
