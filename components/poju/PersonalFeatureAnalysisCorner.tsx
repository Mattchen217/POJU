"use client";

/**
 * DI21-E — MessageBubble corner UI for per-turn Personal Feature Analysis.
 * Default chat body unchanged; expand only after explicit click.
 */
import { useState } from "react";
import { useTranslations } from "next-intl";
import { RichReadingText } from "@/components/cross-product/RichReadingText";
import type { PersonalFeatureLocalRecord } from "@/lib/poju/decision-intake/personal-feature-analysis-local-store";

export type PersonalFeatureAnalysisCornerProps = {
  record: PersonalFeatureLocalRecord;
  locale: string;
  onRetry?: () => void;
  retryBusy?: boolean;
};

export function PersonalFeatureAnalysisCorner({
  record,
  locale,
  onRetry,
  retryBusy = false,
}: PersonalFeatureAnalysisCornerProps) {
  const t = useTranslations("poju.chat.personal_feature_analysis");
  const [expanded, setExpanded] = useState(false);
  const status = record.status;

  if (status === "unavailable" || status === "none") {
    return null;
  }

  if (status === "pending") {
    return (
      <div className="pchat__pfa-corner pchat__pfa-corner--pending" aria-live="polite">
        <span className="pchat__pfa-corner__pending-label">{t("pending")}</span>
        <span className="pchat__pfa-corner__ellipsis" aria-hidden>
          <span />
          <span />
          <span />
        </span>
      </div>
    );
  }

  if (status === "failed" || status === "interrupted") {
    return (
      <div className="pchat__pfa-corner pchat__pfa-corner--failed">
        <span className="pchat__pfa-corner__fail-label">
          {status === "interrupted" ? t("interrupted") : t("failed")}
        </span>
        {onRetry ? (
          <button
            type="button"
            className="pchat__pfa-corner__retry"
            disabled={retryBusy}
            onClick={() => onRetry()}
          >
            {retryBusy ? t("retrying") : t("retry")}
          </button>
        ) : null}
      </div>
    );
  }

  // available
  if (!expanded) {
    return (
      <div className="pchat__pfa-corner pchat__pfa-corner--ready">
        <button
          type="button"
          className="pchat__pfa-corner__view"
          onClick={() => setExpanded(true)}
        >
          {t("view")}
        </button>
      </div>
    );
  }

  return (
    <div className="pchat__pfa-corner pchat__pfa-corner--expanded">
      <button
        type="button"
        className="pchat__pfa-corner__collapse"
        onClick={() => setExpanded(false)}
      >
        {t("title")}
      </button>
      <div className="pchat__pfa-corner__body">
        <div className="pchat__pfa-corner__plain">{record.plain_analysis}</div>
        {record.basis_text_marked.trim() || record.basis_text.trim() ? (
          <div className="pchat__pfa-corner__basis">
            <div className="pchat__pfa-corner__basis-label">{t("basis_label")}</div>
            <RichReadingText
              text={record.basis_text_marked.trim() || record.basis_text}
              locale={locale}
              layer="evidence"
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
