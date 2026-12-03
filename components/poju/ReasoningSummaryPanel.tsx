"use client";

/**
 * Display-only GPT-6 Luna reasoning_summary_text.
 * Never shows fallback fake steps or raw chain-of-thought.
 *
 * Live mode stays visible for the whole model wait:
 * empty text → request-state caption only (not invented analysis).
 */

type Props = {
  /** Accumulated model summary (empty = waiting caption in live mode). */
  text?: string | null;
  /** Live streaming vs completed (collapsible). */
  mode?: "live" | "completed";
  locale?: string;
  className?: string;
  /**
   * When true and live text is empty, show a real request-state line.
   * Defaults true for live mode so the wait is never blank.
   */
  showWaitingState?: boolean;
  /**
   * Optional label for a real backend model-call phase that has already started.
   * Never used as fake summary body.
   */
  phaseLabel?: string | null;
};

function titleFor(locale?: string): string {
  const lang = (locale ?? "en").toLowerCase();
  if (lang.startsWith("zh")) return "模型工作摘要";
  if (lang.startsWith("ja")) return "モデル作業サマリー";
  if (lang.startsWith("ko")) return "모델 작업 요약";
  return "Model work summary";
}

function waitingCaption(locale?: string): string {
  const lang = (locale ?? "en").toLowerCase();
  if (lang.startsWith("zh")) return "正在分析你提供的信息……";
  if (lang.startsWith("ja")) return "提供された情報を分析しています…";
  if (lang.startsWith("ko")) return "제공하신 정보를 분석하는 중…";
  return "Analyzing the information you shared…";
}

function emptyCompletedCaption(locale?: string): string {
  const lang = (locale ?? "en").toLowerCase();
  if (lang.startsWith("zh")) return "本次未提供分析摘要";
  if (lang.startsWith("ja")) return "今回の分析サマリーはありません";
  if (lang.startsWith("ko")) return "이번 분석 요약이 제공되지 않았습니다";
  return "No analysis summary was provided for this turn";
}

export function ReasoningSummaryPanel({
  text,
  mode = "completed",
  locale,
  className = "",
  showWaitingState = true,
  phaseLabel = null,
}: Props) {
  const body = text?.trim() ?? "";
  const title = titleFor(locale);
  const phase = phaseLabel?.trim() || "";

  if (mode === "live") {
    if (!body && !showWaitingState) return null;
    return (
      <div
        className={`poju-reasoning-summary poju-reasoning-summary--live ${className}`.trim()}
        role="status"
        aria-live="polite"
        data-state={body ? "streaming" : "waiting"}
        data-phase={phase || undefined}
      >
        <div className="poju-reasoning-summary__title">
          {title}
          {phase ? (
            <span className="poju-reasoning-summary__phase"> · {phase}</span>
          ) : null}
        </div>
        <p className="poju-reasoning-summary__body">
          {body || waitingCaption(locale)}
        </p>
      </div>
    );
  }

  if (!body) {
    // Completed with no summary — optional quiet note, not a fabricated summary.
    if (!showWaitingState) return null;
    return (
      <details
        className={`poju-reasoning-summary poju-reasoning-summary--done ${className}`.trim()}
        data-state="empty"
      >
        <summary className="poju-reasoning-summary__summary">
          <span className="poju-reasoning-summary__title">{title}</span>
        </summary>
        <p className="poju-reasoning-summary__body">{emptyCompletedCaption(locale)}</p>
      </details>
    );
  }

  return (
    <details
      className={`poju-reasoning-summary poju-reasoning-summary--done ${className}`.trim()}
      data-state="ready"
    >
      <summary className="poju-reasoning-summary__summary">
        <span className="poju-reasoning-summary__title">{title}</span>
      </summary>
      <p className="poju-reasoning-summary__body">{body}</p>
    </details>
  );
}
