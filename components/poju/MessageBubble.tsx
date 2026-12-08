"use client";

import { memo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { POJUAction, POJUMessage, ToolName } from "@/lib/poju/types";
import { RichReadingText } from "@/components/cross-product/RichReadingText";
import { RefundOfferAction } from "@/components/poju/RefundOfferAction";
import { AssistantMessageActions } from "@/components/poju/AssistantMessageActions";
import { MainDeliveryView } from "@/components/poju/MainDeliveryView";
import {
  FixedEasternOsWelcome,
  MatrixNarrativeReply,
} from "@/components/poju/MatrixNarrativeReply";
import { PersonalFeatureAnalysisCorner } from "@/components/poju/PersonalFeatureAnalysisCorner";
import { PojuEnergyMatrix } from "@/components/poju/PojuEnergyMatrix";
import { ToolSuggestionCard } from "@/components/poju/ToolSuggestionCard";
import type { PersonalFeatureLocalRecord } from "@/lib/poju/decision-intake/personal-feature-analysis-local-store";
import "@/styles/poju-energy-matrix.css";
import "@/styles/reading-typography.css";

export interface MessageBubbleProps {
  message: POJUMessage;
  hideWelcomePanel?: boolean;
  actions?: POJUAction[];
  actionPlanArchiveId?: string | null;
  onActionUpdate?: (actionId: string, status: POJUAction["status"], feedback?: string) => void;
  onEdit?: () => void;
  editDisabled?: boolean;
  editLabel?: string;
  sessionId?: string;
  cycleId?: string;
  toolSuggestionResponse?: "accepted" | "declined" | null;
  onToolResponse?: (tool: ToolName, action: "accepted" | "declined") => void;
  /** DI21-E — local Personal Feature Analysis for this assistant message. */
  personalFeature?: PersonalFeatureLocalRecord | null;
  onPersonalFeatureRetry?: () => void;
  personalFeatureRetryBusy?: boolean;
}

export const MessageBubble = memo(function MessageBubble({
  message,
  hideWelcomePanel = false,
  actions,
  actionPlanArchiveId,
  onActionUpdate,
  onEdit,
  editDisabled = false,
  editLabel,
  sessionId,
  cycleId,
  toolSuggestionResponse = null,
  onToolResponse,
  personalFeature = null,
  onPersonalFeatureRetry,
  personalFeatureRetryBusy = false,
}: MessageBubbleProps) {
  const locale = useLocale();
  const tReport = useTranslations("base_analysis_view");
  const isUser = message.role === "user";
  const isWelcomePanel = isAssistantWelcomeMessage(message);
  if (isWelcomePanel && hideWelcomePanel) return null;
  if (
    message.role === "assistant" &&
    message.meta?.kind === "welcome" &&
    message.meta.matrix_welcome &&
    message.meta.matrix_payload
  ) {
    return <MatrixNarrativeReply payload={message.meta.matrix_payload} locale={locale} />;
  }
  if (message.role === "assistant" && message.meta?.kind === "energy_matrix" && message.meta.matrix_payload) {
    return (
      <div className="pchat__msg pchat__msg--ai">
        <PojuEnergyMatrix payload={message.meta.matrix_payload} locale={locale} compact />
      </div>
    );
  }
  if (message.role === "assistant" && message.meta?.kind === "paywall") {
    return null;
  }
  if (message.role === "assistant" && message.meta?.kind === "joint_pass_gate") {
    return null;
  }
  if (message.role === "assistant" && message.meta?.kind === "report") {
    return (
      <div className="pchat__msg pchat__msg--ai">
        <div className="pchat__report">
          <div className="pchat__report-k">{tReport("title")}</div>
          <RichReadingText
            text={message.meta.report_text ?? message.content}
            locale={locale}
          />
        </div>
      </div>
    );
  }
  if (isWelcomePanel) {
    return <FixedEasternOsWelcome locale={locale} />;
  }

  if (message.role === "assistant" && message.meta?.contains_delivery) {
    return (
      <div className="pchat__msg pchat__msg--ai">
        <MainDeliveryView
          fullText={message.content}
          actions={actions ?? []}
          archiveId={actionPlanArchiveId}
          onActionUpdate={onActionUpdate}
          companionReady
        />
      </div>
    );
  }

  if (isUser) {
    return (
      <div className="pchat__msg pchat__msg--user">
        <div className="pchat__user-row">
          <div className="pchat__bubble">{renderPlainContent(message.content)}</div>
          <span className="pchat__user-accent" aria-hidden />
        </div>
        {onEdit && !message.is_rejected ? (
          <button type="button" onClick={onEdit} disabled={editDisabled} className="pchat__msg-edit">
            {editLabel ?? "Edit"}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="pchat__msg pchat__msg--ai">
      <RichReadingText text={message.content} locale={locale} />
      {personalFeature ? (
        <PersonalFeatureAnalysisCorner
          record={personalFeature}
          locale={locale}
          onRetry={onPersonalFeatureRetry}
          retryBusy={personalFeatureRetryBusy}
        />
      ) : null}
      {message.meta?.suggest_refund && sessionId ? (
        <RefundOfferAction sessionId={sessionId} variant="message" />
      ) : null}
      {message.meta?.tool_suggestion && sessionId && cycleId && onToolResponse ? (
        <ToolSuggestionCard
          suggestion={message.meta.tool_suggestion}
          sessionId={sessionId}
          cycleId={cycleId}
          suggestionMessageId={message.meta.tool_suggestion_message_id ?? message.timestamp}
          initialResponse={toolSuggestionResponse}
          onResponse={(action) => onToolResponse(message.meta!.tool_suggestion!.tool, action)}
        />
      ) : null}
      <AssistantMessageActions content={message.content} locale={locale} />
    </div>
  );
}, messageBubblePropsEqual);

function messageBubblePropsEqual(prev: MessageBubbleProps, next: MessageBubbleProps): boolean {
  return (
    prev.message.timestamp === next.message.timestamp &&
    prev.message.role === next.message.role &&
    prev.message.content === next.message.content &&
    prev.message.is_rejected === next.message.is_rejected &&
    prev.hideWelcomePanel === next.hideWelcomePanel &&
    prev.editDisabled === next.editDisabled &&
    prev.editLabel === next.editLabel &&
    prev.sessionId === next.sessionId &&
    prev.cycleId === next.cycleId &&
    prev.toolSuggestionResponse === next.toolSuggestionResponse &&
    prev.actionPlanArchiveId === next.actionPlanArchiveId &&
    prev.actions === next.actions &&
    prev.message.meta?.contains_delivery === next.message.meta?.contains_delivery &&
    prev.message.meta?.suggest_refund === next.message.meta?.suggest_refund &&
    prev.message.meta?.kind === next.message.meta?.kind &&
    prev.message.meta?.tool_suggestion === next.message.meta?.tool_suggestion &&
    prev.personalFeature?.id === next.personalFeature?.id &&
    prev.personalFeature?.status === next.personalFeature?.status &&
    prev.personalFeature?.updated_at === next.personalFeature?.updated_at &&
    prev.personalFeatureRetryBusy === next.personalFeatureRetryBusy
  );
}

function isAssistantWelcomeMessage(message: POJUMessage): boolean {
  if (message.role !== "assistant") return false;
  const text = message.content.toLowerCase();
  return text.includes("this is a focused space for one question") || text.includes("这里只围绕你今天带来的那一个核心问题");
}

function renderPlainContent(content: string) {
  const normalized = content.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  return lines.map((line, idx) => <p key={idx}>{line || "\u00a0"}</p>);
}
