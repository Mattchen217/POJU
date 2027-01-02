"use client";

/**
 * DI21-E — MessageBubble corner UI for per-turn Personal Feature Analysis.
 * Default chat body unchanged; expand only after explicit click.
 */
import { DilemmaReader,bookWords } from "./DilemmaReader";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { RichReadingText } from "@/components/cross-product/RichReadingText";
import type { PersonalFeatureLocalRecord } from "@/lib/poju/decision-intake/personal-feature-analysis-local-store";

export type PersonalFeatureAnalysisCornerProps = {
  dilemma?: boolean;
  record: PersonalFeatureLocalRecord;
  locale: string;
  onRetry?: () => void;
  retryBusy?: boolean;
};

export function PersonalFeatureAnalysisCorner({
  record,
  dilemma,
  locale,
  onRetry,
  retryBusy = false,
}: PersonalFeatureAnalysisCornerProps) {
  const t = useTranslations("poju.chat.personal_feature_analysis");
  const [expanded, setExpanded] = useState(false);
  const status = record.status;
  const i=["zh","en","es","fr","de"].indexOf(locale.toLowerCase().split("-")[0]);
  const words=[
    ["初步困境分析","正在分析本次困境","困境分析未完成","长期倾向","内在拉扯","当前阶段","值得核实的现实信息"],
    ["Initial dilemma analysis","Analyzing your dilemma","Dilemma analysis incomplete","Underlying needs","Competing needs","Timing and context","What to verify"],
    ["Análisis inicial del dilema","Analizando tu dilema","Análisis incompleto","Necesidades","Tensiones","Momento actual","Qué verificar"],
    ["Première analyse du dilemme","Analyse en cours","Analyse incomplète","Besoins profonds","Tensions","Période actuelle","Points à vérifier"],
    ["Erste Analyse des Dilemmas","Analyse läuft","Analyse unvollständig","Bedürfnisse","Spannungen","Aktuelle Phase","Offene Punkte"],
  ][i<0?1:i]!;

  if (status === "unavailable" || status === "none") {
    if (!dilemma) return null;
    const explanation=[
      "现有命盘依据不足以支持对这次困境的可靠解读。你可以继续问答。",
      "There isn’t enough chart evidence for a reliable reading of this dilemma. You can continue the conversation.",
      "No hay datos suficientes en la carta para interpretar este dilema con rigor. Puedes continuar la conversación.",
      "Les éléments du thème ne suffisent pas pour interpréter ce dilemme de façon fiable. Vous pouvez poursuivre la discussion.",
      "Für eine verlässliche Deutung dieses Dilemmas fehlen ausreichende Anhaltspunkte im Horoskop. Du kannst das Gespräch fortsetzen.",
    ][i<0?1:i];
    return <div className="pchat__pfa-corner" role="status">{explanation}</div>;
  }

  if (status === "pending") {
    return (
      <div className="pchat__pfa-corner pchat__pfa-corner--pending" aria-live="polite">
        <span className="pchat__pfa-corner__pending-label">{dilemma ? words[1] : t("pending")}</span>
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
          {dilemma ? words[2] : status === "interrupted" ? t("interrupted") : t("failed")}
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
  if (dilemma && status==="available") return <div className="pchat__pfa-corner pchat__pfa-corner--ready">
    <button type="button" className="pchat__pfa-corner__view" onClick={()=>setExpanded(true)}>{bookWords(locale)[10]}</button>
    {expanded && <DilemmaReader record={record} locale={locale} close={()=>setExpanded(false)}/>}
  </div>;
  if (!expanded) {
    return (
      <div className="pchat__pfa-corner pchat__pfa-corner--ready">
        <button
          type="button"
          className="pchat__pfa-corner__view"
          onClick={() => setExpanded(true)}
        >
          {dilemma ? words[0] : t("view")}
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
        {dilemma ? words[0] : t("title")}
      </button>
      <div className="pchat__pfa-corner__body">
        <div className="pchat__pfa-corner__plain">{dilemma ? record.plain_analysis.split("\n\n").map((s,j)=>
          <p key={j}><strong>{words[j+3]}</strong><br/>{s}</p>) : record.plain_analysis}</div>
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
