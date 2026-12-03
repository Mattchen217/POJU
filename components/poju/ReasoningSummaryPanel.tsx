"use client";

/**
 * Single-line live work status for Q&A waits.
 * Title stays stable ("正在分析"); body shows only the latest valid status.
 * Never shows raw chain-of-thought, JSON, or multi-paragraph history.
 */

import { useEffect, useState } from "react";
import { liveAnalyzingTitle } from "@/lib/poju/qa-gpt-luna/wait-status";

type Props = {
  /** Latest single-line status (wait_status or filtered summary). */
  text?: string | null;
  mode?: "live" | "completed";
  locale?: string;
  className?: string;
  showWaitingState?: boolean;
  /** Kept for data attrs / diagnostics — not painted as a yellow live title. */
  phaseLabel?: string | null;
  showInlineSpinner?: boolean;
  /** Live wait started_at (ms) for honest elapsed seconds — never a fake %. */
  waitStartedAtMs?: number | null;
};

function waitingFallback(locale?: string): string {
  const lang = (locale ?? "en").toLowerCase();
  if (lang.startsWith("zh")) return "正在整理你这次提出的问题……";
  if (lang.startsWith("ja")) return "今回の質問を整理しています…";
  if (lang.startsWith("ko")) return "이번 질문을 정리하는 중…";
  return "Organizing the question you just shared…";
}

function emptyCompletedCaption(locale?: string): string {
  const lang = (locale ?? "en").toLowerCase();
  if (lang.startsWith("zh")) return "本次未提供分析摘要";
  if (lang.startsWith("ja")) return "今回の分析サマリーはありません";
  if (lang.startsWith("ko")) return "이번 분석 요약이 제공되지 않았습니다";
  return "No analysis summary was provided for this turn";
}

function formatElapsed(ms: number, locale?: string): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const zh = (locale ?? "en").toLowerCase().startsWith("zh");
  if (sec < 60) return zh ? `${sec}s` : `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return zh ? `${m}分${s}秒` : `${m}m ${s}s`;
}

export function ReasoningSummaryPanel({
  text,
  mode = "completed",
  locale,
  className = "",
  showWaitingState = true,
  phaseLabel = null,
  showInlineSpinner = true,
  waitStartedAtMs = null,
}: Props) {
  const body = text?.trim() ?? "";
  const title = liveAnalyzingTitle(locale);
  const completedTitle = (() => {
    const lang = (locale ?? "en").toLowerCase();
    if (lang.startsWith("zh")) return "模型工作摘要";
    if (lang.startsWith("ja")) return "モデル作業サマリー";
    if (lang.startsWith("ko")) return "모델 작업 요약";
    return "Model work summary";
  })();
  const phase = phaseLabel?.trim() || "";
  const [elapsedLabel, setElapsedLabel] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== "live" || !waitStartedAtMs) {
      setElapsedLabel(null);
      return;
    }
    const tick = () => {
      setElapsedLabel(formatElapsed(Date.now() - waitStartedAtMs, locale));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [mode, waitStartedAtMs, locale]);

  if (mode === "live") {
    const line = body || (showWaitingState ? waitingFallback(locale) : "");
    if (!line) return null;
    return (
      <div
        className={`poju-reasoning-summary poju-reasoning-summary--live ${className}`.trim()}
        role="status"
        aria-live="polite"
        data-state={body ? "streaming" : "waiting"}
        data-phase={phase || undefined}
      >
        <div className="poju-reasoning-summary__live-head">
          <span className="poju-reasoning-summary__live-title">{title}</span>
          {elapsedLabel ? (
            <span className="poju-reasoning-summary__elapsed" data-testid="reasoning-summary-elapsed">
              {elapsedLabel}
            </span>
          ) : null}
        </div>
        <div
          className="poju-reasoning-summary__wait-row"
          data-testid="reasoning-summary-waiting"
        >
          <p
            key={line}
            className="poju-reasoning-summary__waiting"
            data-testid="reasoning-summary-live-body"
            title={line}
          >
            {line}
          </p>
          {showInlineSpinner ? (
            <span
              className="poju-reasoning-summary__spin"
              aria-hidden
              data-testid="reasoning-summary-spin"
            />
          ) : null}
        </div>
      </div>
    );
  }

  if (!body) {
    if (!showWaitingState) return null;
    return (
      <details
        className={`poju-reasoning-summary poju-reasoning-summary--done ${className}`.trim()}
        data-state="empty"
      >
        <summary className="poju-reasoning-summary__summary">
          <span className="poju-reasoning-summary__title">{completedTitle}</span>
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
        <span className="poju-reasoning-summary__title">{completedTitle}</span>
      </summary>
      <p className="poju-reasoning-summary__body">{body}</p>
    </details>
  );
}
