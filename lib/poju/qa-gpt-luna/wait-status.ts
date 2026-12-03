/**
 * Layer-1 wait status for Q&A turns.
 * Every stage must map to a real backend phase — never time-based carousel.
 */

export const QA_WAIT_STAGES = [
  "message_received",
  "building_context",
  "model_submitted",
  "model_responding",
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
    case "model_responding":
      return zh
        ? "正在形成本轮分析结果……"
        : "Forming this turn’s analysis…";
    default:
      return zh ? "正在分析……" : "Analyzing…";
  }
}

/**
 * Safety filter for model reasoning_summary before UI.
 * Returns null when the chunk is empty, technical, or unrelated boilerplate.
 */
export function filterReasoningSummaryForUi(
  text: string | null | undefined,
): string | null {
  const raw = (text ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return null;
  // Allow short CJK progress crumbs ("正在…") while still dropping empty noise.
  if ([...raw].length < 2) return null;

  const lower = raw.toLowerCase();
  if (/^[\{\[]/.test(raw)) return null;
  const banned = [
    "avoiding jargon",
    "json",
    "schema",
    "prompt",
    "tool_call",
    "function_call",
    "system prompt",
    "response_format",
    "candidate_id",
    "dir_id",
    "ddr",
    "realityfact",
    "openrouter",
    "max_tokens",
    "reasoning_effort",
    "⟦t:",
    "⟦w:",
  ];
  if (banned.some((b) => lower.includes(b))) return null;

  // Prefer the latest sentence-ish unit for single-line display.
  const parts = raw
    .split(/(?<=[。！？.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const line = (parts[parts.length - 1] ?? raw).trim();
  if ([...line].length < 2) return null;
  const max = 72;
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export function liveAnalyzingTitle(locale?: string): string {
  const lang = (locale ?? "en").toLowerCase();
  if (lang.startsWith("zh")) return "正在分析";
  if (lang.startsWith("ja")) return "分析中";
  if (lang.startsWith("ko")) return "분석 중";
  return "Analyzing";
}
