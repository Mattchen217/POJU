"use client";

/**
 * Display-only GPT-6 Luna reasoning_summary_text.
 * Never shows fallback fake steps or raw chain-of-thought.
 */

type Props = {
  /** Accumulated model summary (empty = spinner / nothing). */
  text?: string | null;
  /** Live streaming vs completed (collapsible). */
  mode?: "live" | "completed";
  locale?: string;
  className?: string;
};

function titleFor(locale?: string): string {
  const lang = (locale ?? "en").toLowerCase();
  if (lang.startsWith("zh")) return "模型推理摘要";
  if (lang.startsWith("ja")) return "モデル推論サマリー";
  if (lang.startsWith("ko")) return "모델 추론 요약";
  return "Model reasoning summary";
}

export function ReasoningSummaryPanel({
  text,
  mode = "completed",
  locale,
  className = "",
}: Props) {
  const body = text?.trim() ?? "";
  const title = titleFor(locale);

  if (mode === "live") {
    if (!body) return null;
    return (
      <div
        className={`poju-reasoning-summary poju-reasoning-summary--live ${className}`.trim()}
        role="status"
        aria-live="polite"
      >
        <div className="poju-reasoning-summary__title">{title}</div>
        <p className="poju-reasoning-summary__body">{body}</p>
      </div>
    );
  }

  if (!body) return null;

  return (
    <details
      className={`poju-reasoning-summary poju-reasoning-summary--done ${className}`.trim()}
    >
      <summary className="poju-reasoning-summary__summary">
        <span className="poju-reasoning-summary__title">{title}</span>
      </summary>
      <p className="poju-reasoning-summary__body">{body}</p>
    </details>
  );
}
