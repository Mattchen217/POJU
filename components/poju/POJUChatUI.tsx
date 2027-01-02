"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { hasCompleteReview, reviewCopy } from "@/lib/poju/decision-intake/interview-review-display";
import { flushSync } from "react-dom";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { writeStoredUiLocale } from "@/lib/i18n/ui-locale-preference";
import {
  buildChatLocaleSwitchHref,
  clearPendingLangSwitch,
  readPendingLangSwitch,
  writePendingLangSwitch,
} from "@/lib/poju/pending-lang-switch";
import { writeLastPojuWorkspaceSessionId } from "@/lib/poju/workspace-last-session";
import {
  filterVisibleChatMessages,
  sessionToPojuChatMessages,
} from "@/lib/poju/chat-transcript-messages";
import { yieldToBrowserPaint } from "@/lib/utils/yield-to-paint";
import PojuChat from "@/components/poju/PojuChat";
import { RichReadingText } from "@/components/cross-product/RichReadingText";
import { AssistantMessageActions } from "@/components/poju/AssistantMessageActions";
import { QuietGpuGuard } from "@/components/spline/QuietGpuGuard";
import { PassPurchaseModal } from "@/components/account/PassPurchaseModal";
import {
  PivotFirstPassGateModal,
  passGateMinSpinMs,
  passGateSuccessHoldMs,
  type PivotFirstPassGatePhase,
} from "@/components/poju/PivotFirstPassGateModal";
import {
  PASS_AUTO_UNLOCKED_EVENT,
  dispatchPassSpendToast,
  type PassAutoUnlockedDetail,
} from "@/lib/passes/pass-client-events";
import {
  clearPendingPaywallUnlockIfMatch,
  takeCompletedPaywallUnlockIfMatch,
} from "@/lib/passes/pending-paywall-unlock";
import { passUsageTopicFromQuestion } from "@/lib/passes/pass-usage-label";
import { unlockWithPass } from "@/lib/passes/unlock-with-pass";
import { useAppDialog } from "@/components/ui/app-dialog";
import { OffTopicAction } from "@/components/poju/OffTopicAction";
import { RefundOfferAction } from "@/components/poju/RefundOfferAction";
import {
  TERMINATE_REFUND_WIPE_MS,
} from "@/lib/poju/question-status";
import { deletePojuSessionHistory } from "@/lib/archive/poju-session-vault";
import {
  resolveActivityForSend,
  willRunDegradedDelivery,
  type PojuActivity,
} from "@/lib/poju/activity";
import {analysisLineage,claimReload,suppressReload,failedIntakePair,ownsIntakeHistory,rewindIntake,reusableAnalysis} from "@/lib/poju/session-authority/interview-retry";
import {checkpointForTurn,hasCheckpoint,mirrorVerifiedCheckpoint,previewReviewAction,recoverCheckpoint} from "@/lib/poju/session-authority/preview-checkpoint";
import { getPojuDb } from "@/lib/db/poju-db";
import {
  createPOJUSession,
  loadPOJUSession,
  savePOJUSession,
  savePOJUSessionLocalMirror,
  confirmSessionAfterCorePersist,
  mirrorAuthoritativeSessionLocally,
} from "@/lib/poju/session-manager";
import { hydratePersistIdempotencyFromKeys } from "@/lib/poju/decision-context/persist";
import { confirmTopicApplicabilityEvalFromUiClick } from "@/lib/poju/decision-context/topic-applicability-write";
import { notifyPivotDeliveryVaultItem } from "@/lib/workspace/notify-pivot-delivery-vault";
import { resolveLocalOwnerKey } from "@/lib/storage/local-owner";
import { clearPendingStoredProfileId, readPendingStoredProfileId } from "@/lib/poju/pending-stored-profile";
import { runDegradedDeliveryPipeline } from "@/lib/poju/agent-orchestrator";
import { handleUserActionUpdate, tryHandleRuleRejection } from "@/lib/poju/phase-router";
import {
  submitAuthoritativeChatTurn,
  isRecoverableSessionAuthorityCode,
  shouldApplyAuthoritativeSessionAfterSseDrain,
} from "@/lib/poju/session-authority/chat-client";
import { readingLeaseMs, upsertPersonalFeatureLocalRecord } from "@/lib/poju/decision-intake/personal-feature-analysis-local-store";
import { DilemmaReader } from "./DilemmaReader";
import { PersonalFeatureAnalysisCorner } from "@/components/poju/PersonalFeatureAnalysisCorner";
import type { PersonalFeatureLocalRecord } from "@/lib/poju/decision-intake/personal-feature-analysis-local-store";
import {
  applyPersonalFeatureSseEventToLocalStore,
  loadPersonalFeatureUiIndexForSession,
  remergePersonalFeatureUiAfterAuthoritativeSession,
} from "@/lib/poju/decision-intake/use-personal-feature-analysis-ui";
import { loadSessionProfileBundle } from "@/lib/poju/session-profile";
import {
  ClientSessionAuthorityError,
  restoreAuthoritativeSessionFromClient,
} from "@/lib/poju/session-authority/client";
import {
  buildDyadCompatSummary,
  dyadCollectedPatch,
  dyadContinuationUserMessage,
  dyadSkipPatch,
  dyadGateChipsLocked,
  matchDyadGateAction,
} from "@/lib/poju/dyad-compat";
import { buildDyadMatrixPack } from "@/lib/poju/dyad-matrix-pack";
import { createStoredProfile, getStoredProfile } from "@/lib/profile/stored-profiles-service";
import { PartnerBirthModal } from "@/components/poju/PartnerBirthModal";
import type { BirthInfo } from "@/lib/profile/types";
import {
  resolvePivotSessionLang,
} from "@/lib/poju/session-lang";
import {
  classifyLanguageSwitchRequest,
  parseAppLocale,
  type AppLocale,
} from "@/lib/prompts/language-directive";
import { applyUnderstandingGateSupplement, handleRetryOpeningUnderstanding } from "@/lib/poju/phases/opening/control";
import {
  agendaInlineToPollResult,
  applySegment2PollSuccess,
  createSegment2AgendaJob,
  createSegment2XhighJob,
  enqueueSegment2AgendaAutoRetry,
  isAgendaInlineComplete,
  enqueueSegment2ReportAutoRetry,
  finalizeSegment2AgendaBridgeFailure,
  finalizeSegment2AgendaBridgeSuccess,
  finalizeSegment2JobFailure,
  finalizeSynthesisJobFailure,
  finalizeSynthesisJobSuccess,
  segment2PollLooksLikeAgendaBridge,
  startSegment2AfterGateConfirm,
  startSegment2AgendaRegenerate,
  startSegment2Regenerate,
  startSynthesisAfterGateConfirm,
  segment2AgendaPreparingHint,
  segment2RegenerateButtonLabel,
  SHOW_SEGMENT2_TEST_REGENERATE,
  SEGMENT2_INPUT_LOCK_HARD_MS,
  clearPendingSegment2Job,
  withPendingSegment2Job,
} from "@/lib/poju/phases/segment2";
import {
  understandingGateConfirmButtonLabel,
  understandingGateSupplementButtonLabel,
} from "@/lib/poju/understanding-gate-reply";
import {
  dedupeWelcomeMessages,
  ensureWelcomePinnedFirst,
  hasFixedWelcomeMessage,
  hasMatrixWelcomeMessage,
  isWelcomeHeroMessage,
  seedFixedWelcomeMessages,
  seedMatrixWelcomeMessage,
} from "@/lib/poju/chat-bootstrap";
import { AgendaProgressPanel } from "@/components/poju/AgendaProgressPanel";
import { DecisionUnderstandingPanel } from "@/components/poju/DecisionUnderstandingPanel";
import { findLatestDecisionUnderstandingOwnerId } from "@/lib/poju/decision-intake/ui-projection";
import {
  createLiveReasoningSummaryState,
  phaseNameToUiLabel,
  reduceLiveReasoningSummary,
  type LiveSummaryEvent,
} from "@/lib/poju/qa-gpt-luna/live-reasoning-summary-state";
import { chatMilestone } from "@/lib/poju/qa-gpt-luna/wait-status";
import { INTAKE_CONTINUE_TOKEN, intakeProtectionBannerMessage } from "@/lib/poju/decision-intake/intake-protection";
import { RegenerateAnalysisAction } from "@/components/poju/RegenerateAnalysisAction";
import { RegenerateQuestionAction } from "@/components/poju/RegenerateQuestionAction";
import { RegenerateDeliveryAction } from "@/components/poju/RegenerateDeliveryAction";
import {
  applyDeliveryConfirmationSupplement,
  canStartDeliveryRegenerate,
  startDeliveryRegenerate,
} from "@/lib/poju/phases/delivery/control";
import {
  continueDecisionReportForSession,
  currentDi2FreezeId,
  DecisionReportClientError,
  di2ReportNeedsAutoStart,
  di2ReportShouldResume,
  isDecisionIntakeV2Session,
  runDecisionReportForSession,
  type DecisionReportProgress,
} from "@/lib/poju/decision-intake/decision-report-client";
import {
  deliveryConfirmButtonLabel,
  deliverySupplementButtonLabel,
} from "@/lib/poju/delivery-confirm-reply";
import { RegenerateOpeningAction } from "@/components/poju/RegenerateOpeningAction";
import {
  Segment2AnalysisPreparing,
  segment2ReportPreparingLabel,
  segment2ReportPreparingStep,
} from "@/components/poju/Segment2AnalysisPreparing";
import {
  SynthesisPreparing,
} from "@/components/poju/SynthesisPreparing";
import { pivotChatCopy } from "@/lib/poju/pivot-chat-copy";
import { getLastUserMessageContent } from "@/lib/poju/context-helpers";
import { resolveSessionHasProfile } from "@/lib/poju/session-profile";
import { InfraBusyRetryAction } from "@/components/poju/InfraBusyRetryAction";
import { getPojuServiceBusyMessage, isPojuFailurePlaceholderMessage } from "@/lib/llm/poju-service-busy-message";
import {
  acceptForAttachKind,
  attachmentClientErrorMessage,
  fileToComposerAttachment,
  isLikelyMobileClient,
  type ComposerAttachmentLocal,
} from "@/lib/poju/attachments/client";
import type { PojuChatAttachment } from "@/lib/poju/attachments/types";
import { waitForLayer1 } from "@/lib/profile/stored-profiles-service";
import { markPOJUV4SessionResolved } from "@/lib/poju/v4-lifecycle";
import {
  DEFAULT_NEW_SESSION_TITLE,
  formatSessionListDateTime,
  isDefaultNewSessionTitle,
  resolveSessionListTopic,
  topicFromFirstUserMessage,
} from "@/lib/poju/session-list-label";
import { getActiveCycle, recordUserResponse } from "@/lib/poju/cycle-manager";
import { findPendingToolInjection } from "@/lib/poju/find-pending-tool-injection";
import { getToolSuggestionResponseState } from "@/lib/poju/tool-suggestion";
import type { POJUSessionState, POJUAction, POJUMessage, ToolName } from "@/lib/poju/types";
import { clearDyadGateUi, consumeReplyOptionsOnSession } from "@/lib/poju/reply-options";
import { deriveActiveComposerOptions } from "@/lib/poju/composer-options";
import { safeRandomUUID } from "@/lib/client/safe-crypto";
import { computeSituationContextFingerprint } from "@/lib/poju/situation-context-fingerprint";
import { getCachedSituationAnalysis, requestSituationAnalysis } from "@/lib/llm/deepseek/situation-analysis";
import {
  cancelFinalDeliveryJob,
  continueInterruptedFinalDeliveryForSession,
  isFinalDeliveryInterruptedError,
  isUsableFinalDeliveryJobId,
  resumeFinalDeliveryJobForSession,
  runFinalDeliveryForSession,
} from "@/lib/llm/pro/final-delivery";
import { rewindSessionToUserMessage } from "@/lib/poju/session-rewind";
import { speechRecognitionLang, useSpeechInput } from "@/lib/poju/use-speech-input";
import { SessionExpiryDialog } from "@/components/poju/SessionExpiryDialog";
import {
  isSessionExpired,
  setExpiryReminderSnoozed,
  shouldShowExpiryWarning,
} from "@/lib/poju/expiry-reminder";
import {
  FixedEasternOsWelcome,
  MatrixNarrativeReply,
} from "@/components/poju/MatrixNarrativeReply";
import { PojuEnergyMatrix } from "@/components/poju/PojuEnergyMatrix";
import { PojuPaywallInline } from "@/components/poju/PojuPaywallInline";
import { requestJointPassRetry } from "@/lib/poju/joint-client-events";
import { requestDeliveryAutoOpen } from "@/lib/workspace/doc-vault-types";
import { PojuReportChatCard } from "@/components/poju/PojuReportChatCard";
import { PojuStateDebugPanel } from "@/components/poju/PojuStateDebugPanel";
import { LLMCallDebugPanel } from "@/components/poju/LLMCallDebugPanel";
import { StateMachineDebugPanel } from "@/components/poju/StateMachineDebugPanel";
import { buildDevStateLedger } from "@/lib/poju/dev-state-ledger";
import { useLlmDebugEnabled } from "@/lib/poju/use-llm-debug-enabled";
import { PojuAgendaCard } from "@/components/poju/PojuAgendaCard";
import { useWorkspacePojuPrepareOptional } from "@/components/workspace/WorkspacePojuPrepareContext";
import {
  hasDialogueReplyForPendingQuestion,
  hasUnlockReportMessage,
  prepareUnlockReleaseSession,
} from "@/lib/poju/finalize-unlock-bazi-session";
import {
  createPaywallMessage,
  dedupePreviewMatrixMessages,
  hasPaywallMessage,
  hasPreviewMatrixMessage,
  isEnergyMatrixMessage,
  isPreviewSession,
  adoptServerRevisionForChatRetry,
  markReleasePendingQuestion,
  POJU_RELEASE_PENDING_QUESTION_FLAG,
  preserveClientUnlockStatus,
  readReleasePendingGen,
  withOptimisticUserTurn,
} from "@/lib/poju/preview-unlock";
import {
  getUnlockReportMessage,
  getUnlockReportText,
  getInitialUnlockReportUiState,
  isPendingUnlockQuestionRelease,
  reportPreviewForCard,
} from "@/lib/poju/unlock-report-gate";
import {
  markPojuChatIntroSeen,
  pojuChatInitialScrollPosition,
} from "@/lib/poju/chat-intro-scroll";
import { redirectToPojuSessionPayment } from "@/lib/poju/start-poju-session-payment";
import "@/styles/topic-drift.css";
import "@/styles/poju-energy-matrix.css";

interface Props {
  session: POJUSessionState;
  onSessionUpdate: (s: POJUSessionState) => void;
  locale: string;
  /**
   * `workspace-opening` ? avatar welcome + original PojuChat composer only
   * (no chat shell / sidebar / debug panel).
   */
  layout?: "full" | "workspace-opening";
}

type SessionListRow = {
  session_id: string;
  original_question: string;
  status: "active" | "paused" | "resolved" | "archived";
  created_at: Date;
  last_interaction_at: Date;
};

type ComposerAttachment = ComposerAttachmentLocal;

type TurnErrorRestore = {
  rollbackSession: POJUSessionState;
  typed: string;
  attachment: ComposerAttachment | null;
};

const PROVIDER_QUEUE_SILENT_RETRY_MS = 5000;
/** Silent auto-retries before showing the user-facing infra retry button. */
const MAX_SILENT_INFRA_RETRIES = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function buildOptimisticUserMessage(content: string): POJUMessage {
  return {
    role: "user",
    content,
    timestamp: new Date().toISOString(),
    client_id: safeRandomUUID(),
  };
}

function noDecisionDetailsAddedNotice(sessionLang: string): string {
  return (
    (
      {
        zh: "本轮未记录新的决策信息。",
        es: "No se añadieron detalles de la decisión en este turno.",
        fr: "Aucun détail de décision n'a été ajouté pour ce tour.",
        de: "In diesem Zug wurden keine Entscheidungsdetails hinzugefügt.",
      } as Record<string, string>
    )[sessionLang.split("-")[0] ?? ""] ?? "No decision details were added this turn."
  );
}

export function POJUChatUI({ session, onSessionUpdate, locale, layout = "full" }: Props) {
  const t = useTranslations("poju.chat");
  const tActivity = useTranslations("poju.activity");
  const tBrand = useTranslations("poju.branding");
  const tEscalation = useTranslations("poju.unqualified_escalation");
  const tJoint = useTranslations("joint_flow");
  const dialog = useAppDialog();
  const workspacePrepare = useWorkspacePojuPrepareOptional();
  const [input, setInput] = useState("");
  /** After confirm-gate "supplement": guide free-text entry until next send. */
  const [gateSupplementPrompt, setGateSupplementPrompt] = useState(false);
  const [sending, setSending] = useState(false);
  /** DI21-E — local Personal Feature Analysis index by assistant message id. */
  const [personalFeatureByMessageId, setPersonalFeatureByMessageId] = useState<
    Record<string, PersonalFeatureLocalRecord>
  >({});
  const [awaitingReading,setAwaitingReading]=useState<string|null>(null);
  const [analysisLoaded,setAnalysisLoaded]=useState<string|null>(null);
  const [personalFeatureRetryBusyId, setPersonalFeatureRetryBusyId] = useState<string | null>(
    null,
  );
  const livePersonalFeatureMessageIdsRef = useRef<Set<string>>(new Set());
  const [partnerBirthOpen, setPartnerBirthOpen] = useState(false);
  const [partnerBirthBusy, setPartnerBirthBusy] = useState(false);
  const [expiryDialogOpen, setExpiryDialogOpen] = useState(false);
  const [escalationWipeRemainingMs, setEscalationWipeRemainingMs] = useState<number | null>(null);
  const escalationPingSentRef = useRef<string | null>(null);
  const [expiryPaymentBusy, setExpiryPaymentBusy] = useState(false);
  const [ending, setEnding] = useState(false);
  const [sessionRows, setSessionRows] = useState<SessionListRow[]>([]);
  const [composerAttachment, setComposerAttachment] = useState<ComposerAttachment | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);
  const [situationFp, setSituationFp] = useState<string | null>(null);
  const [situationBusy, setSituationBusy] = useState(false);
  const [situationError, setSituationError] = useState<string | null>(null);
  const [situationNotice, setSituationNotice] = useState<string | null>(null);
  const [finalBusy, setFinalBusy] = useState(false);
  const [finalError, setFinalError] = useState<string | null>(null);
  const [pipelineBusy, setPipelineBusy] = useState(false);
  const [slotActivity, setSlotActivity] = useState<PojuActivity | null>(null);
  const [slotActivityFading, setSlotActivityFading] = useState(false);
  const [thinkingLiveLine, setThinkingLiveLine] = useState<string | null>(null);
  /** Live GPT-6 Luna reasoning_summary_text (not delivery progress copy). */
  const [liveReasoningSummary, setLiveReasoningSummary] = useState<string | null>(null);
  const chatWaitActiveRef = useRef(false);
  /** Captured before gateSupplementPrompt is cleared on send. */
  const gateSupplementAtSendRef = useRef(false);
  /** Active real model-call phase label (not invented stage copy). */
  const [liveModelPhaseLabel, setLiveModelPhaseLabel] = useState<string | null>(null);
  /**
   * Completed per-message summaries intentionally unused for this product surface:
   * live panel ends when the reply appears; no collapsed history under the bubble.
   */
  const [messageReasoningSummaries] = useState<Record<string, string>>({});
  const liveSummaryStateRef = useRef(createLiveReasoningSummaryState());
  /** Stages 1?3: typewriter the latest assistant bubble after wait dismisses. */
  const [typewritingMessageId, setTypewritingMessageId] = useState<string | null>(null);
  /** Segment-2 Call B: trailing spinner so Call A report stays visible. */
  const [pendingActivityPlacement, setPendingActivityPlacement] = useState<"overlay" | "trailing">(
    "overlay",
  );
  /** Progressive delivery markdown from segment:ready (overwritten by full_text on complete). */
  const [streamedDeliveryMarkdown, setStreamedDeliveryMarkdown] = useState<string | null>(null);
  /** Phase-4 ritual: center shelf wait ? progressive papers. */
  const [deliveryRitual, setDeliveryRitual] = useState<"idle" | "shelf">("idle");
  const [deliveryWaitingNext, setDeliveryWaitingNext] = useState(false);
  /** Soft pause ? keep streamed markdown; user Continue resumes same job. */
  const [deliveryInterruptedJobId, setDeliveryInterruptedJobId] = useState<string | null>(null);
  const [deliveryInterruptReason, setDeliveryInterruptReason] = useState<string | null>(null);
  const [deliveryContinueBusy, setDeliveryContinueBusy] = useState(false);
  /** Client status-poll blip ? server job may still be running. */
  const [deliveryNetworkIssue, setDeliveryNetworkIssue] = useState(false);
  const streamedDeliveryMarkdownRef = useRef<string | null>(null);
  streamedDeliveryMarkdownRef.current = streamedDeliveryMarkdown;
  /** True while Continue / final / send owns the status poll — blocks competing resume polls. */
  const deliveryLivePollOwnedRef = useRef(false);

  /** Dismiss stale pause UI when a live poll tick shows the job is advancing again. */
  const clearDeliveryInterruptIfJobLive = useCallback((jobStatus?: string | null) => {
    const s = (jobStatus ?? "").trim();
    if (s === "running" || s === "pending") {
      setDeliveryInterruptedJobId(null);
      setDeliveryInterruptReason(null);
    }
  }, []);

  /** Keep already-rendered pages and arm Continue ? never blank the book on Phase-4 fail. */
  const applyDeliveryInterruptedPause = useCallback(
    (jobId: string, markdown?: string | null, reason?: string | null) => {
      const id = jobId.trim();
      if (!id) return;
      // Competing poll lost the race: an owned live poll is still writing pages.
      // Do not stamp the pause overlay over in-flight progress; that poll will
      // surface a real interrupt if/when it actually ends.
      if (deliveryLivePollOwnedRef.current) {
        const md = (markdown ?? streamedDeliveryMarkdownRef.current ?? "").trim();
        if (md) setStreamedDeliveryMarkdown(md);
        return;
      }
      const md = (markdown ?? streamedDeliveryMarkdownRef.current ?? "").trim();
      setDeliveryRitual("shelf");
      setDeliveryNetworkIssue(false);
      setDeliveryWaitingNext(false);
      if (md) setStreamedDeliveryMarkdown(md);
      setDeliveryInterruptedJobId(id);
      setDeliveryInterruptReason((reason ?? "").trim() || null);
      const withPending: POJUSessionState = {
        ...sessionRef.current,
        pending_delivery_job_id: id,
      };
      onSessionUpdate(withPending);
      void savePOJUSession(withPending).catch(() => undefined);
    },
    [onSessionUpdate],
  );

  const shelfActive =
    deliveryRitual === "shelf" ||
    Boolean(streamedDeliveryMarkdown?.trim()) ||
    Boolean(deliveryInterruptedJobId) ||
    Boolean(session.main_delivery_done);
  // pending_delivery_job_id alone still does not force shelf during live chat
  // (avoids empty book if a stale marker lingers). Explicit deliveryRitual / pages do.

  /** Center is the delivery book page ? chat transcript is hidden. */
  const deliveryPageActive = false; // SoT16: center = chat only; deliverables via vault popup

  const deliveryFullText = useMemo(() => {
    const streamed = streamedDeliveryMarkdown?.trim() || "";
    if (streamed) return streamed;
    const fromMain = session.main_delivery?.full_text?.trim() || "";
    if (fromMain) return fromMain;
    for (let i = session.messages.length - 1; i >= 0; i--) {
      const m = session.messages[i];
      if (m.meta?.contains_delivery && m.content?.trim()) {
        return m.content.trim();
      }
    }
    return "";
  }, [streamedDeliveryMarkdown, session.main_delivery?.full_text, session.messages]);

  // SoT16 path C: push live stream into vault iframe; auto-open popup (center stays chat).
  useEffect(() => {
    const setLive = workspacePrepare?.setLiveDelivery;
    if (!setLive) return;
    if (!shelfActive) {
      setLive(null);
      return;
    }
    setLive({
      sessionId: session.session_id,
      fullText: deliveryFullText,
      complete:
        Boolean(session.main_delivery_done) &&
        !deliveryInterruptedJobId &&
        !session.pending_delivery_job_id?.trim(),
      interrupted: Boolean(deliveryInterruptedJobId),
      interruptReason: deliveryInterruptReason,
      interruptAction: /job_(time|continue)_budget/i.test(deliveryInterruptReason ?? "")
        ? "regenerate"
        : "continue",
      interruptBusy: deliveryContinueBusy || sending || finalBusy,
      networkIssue: deliveryNetworkIssue,
      originalQuestion: session.original_question,
      profileId:
        session.agent_v2?.selected_profile_id ??
        session.selected_stored_profile_id ??
        null,
    });
  }, [
    workspacePrepare?.setLiveDelivery,
    shelfActive,
    session.session_id,
    deliveryFullText,
    session.main_delivery_done,
    session.pending_delivery_job_id,
    session.original_question,
    session.agent_v2?.selected_profile_id,
    session.selected_stored_profile_id,
    deliveryInterruptedJobId,
    deliveryInterruptReason,
    deliveryContinueBusy,
    sending,
    finalBusy,
    deliveryNetworkIssue,
  ]);

  useEffect(() => {
    if (!shelfActive) return;
    // Auto-open for live generation / interrupt only — cold open of a finished
    // report stays vault-rail (center remains chat).
    const live =
      Boolean(streamedDeliveryMarkdown?.trim()) ||
      Boolean(deliveryInterruptedJobId) ||
      Boolean(session.pending_delivery_job_id?.trim()) ||
      (deliveryRitual === "shelf" && !session.main_delivery_done);
    if (!live && session.main_delivery_done) return;
    requestDeliveryAutoOpen(session.session_id);
  }, [
    shelfActive,
    session.session_id,
    session.main_delivery_done,
    session.pending_delivery_job_id,
    streamedDeliveryMarkdown,
    deliveryInterruptedJobId,
    deliveryRitual,
  ]);


  /** Session switch: enter delivery page if this session already has a book; else restore chat. */
  useEffect(() => {
    setStreamedDeliveryMarkdown(null);
    setDeliveryInterruptedJobId(null);
      setDeliveryInterruptReason(null);
    setDeliveryNetworkIssue(false);
    setDeliveryWaitingNext(false);
    if (session.main_delivery_done || session.pending_delivery_job_id?.trim()) {
      setDeliveryRitual("shelf");
    } else if (
      session.pending_synthesis_job_id?.trim() ||
      session.agent_v2?.synthesis_status === "pending"
    ) {
      setDeliveryRitual("shelf");
    } else {
      setDeliveryRitual("idle");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on session switch
  }, [session.session_id]);

  useEffect(() => {
    if (!shelfActive) return;
    const onOffline = () => setDeliveryNetworkIssue(true);
    const onOnline = () => setDeliveryNetworkIssue(false);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setDeliveryNetworkIssue(true);
    }
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [shelfActive]);

  const onDeliveryNetworkIssue = useCallback((offline: boolean) => {
    setDeliveryNetworkIssue(offline);
  }, []);

  const [segment2JobId, setSegment2JobId] = useState<string | null>(null);
  /** ??? pending job ? also hydrated from session.pending_synthesis_job_id. */
  const [synthesisJobId, setSynthesisJobId] = useState<string | null>(null);
  /** report = Call A; agenda = Call B. */
  const [segment2Stage, setSegment2Stage] = useState<"report" | "agenda" | null>(null);
  /** Sync ref so async Call B poll completion never sees a stale stage. */
  const segment2StageRef = useRef<"report" | "agenda" | null>(null);
  const setSegment2StageBoth = useCallback((stage: "report" | "agenda" | null) => {
    segment2StageRef.current = stage;
    setSegment2Stage(stage);
  }, []);
  /** Stays true from A start until B success/fail or hard timer ? never permanently lock. */
  const [segment2PipelineLock, setSegment2PipelineLock] = useState(false);
  const segment2LockTimerRef = useRef<number | null>(null);

  // Resume synthesis poll after remount when status is still pending.
  useEffect(() => {
    const pending = session.pending_synthesis_job_id?.trim() || "";
    if (pending && session.agent_v2?.synthesis_status === "pending") {
      setSynthesisJobId(pending);
      setDeliveryRitual("shelf");
    }
  }, [session.pending_synthesis_job_id, session.agent_v2?.synthesis_status]);

  /** Dedupes Segment-2 remount resume for the same pending job. */
  const segment2ResumeKeyRef = useRef<string | null>(null);

  const [debugStateLedger, setDebugStateLedger] = useState<unknown>(null);
  const [generationStopped, setGenerationStopped] = useState(false);
  const [showOffTopicAction, setShowOffTopicAction] = useState(false);
  const [driftReason, setDriftReason] = useState("");
  const [editDialog, setEditDialog] = useState<{ messageId: string; content: string } | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);
  /**
   * Local paint-first user bubble ? shown before session write / Pass / LLM.
   * Avoids flushSync(onSessionUpdate) which rebuilds matrix messageSlots and freezes send.
   */
  const [paintPendingUser, setPaintPendingUser] = useState<{
    id: string;
    content: string;
  } | null>(null);
  const [passBuyOpen, setPassBuyOpen] = useState(false);
  /** Joint insufficient-PASS gold link — buy only; restart is a separate link. */
  const [jointPassBuyOpen, setJointPassBuyOpen] = useState(false);
  const [passGateOpen, setPassGateOpen] = useState(false);
  const [passGatePhase, setPassGatePhase] = useState<PivotFirstPassGatePhase>("working");
  const [unlockReportModalOpen, setUnlockReportModalOpen] = useState(
    () => getInitialUnlockReportUiState(session).modalOpen,
  );
  const [unlockReportGateDismissed, setUnlockReportGateDismissed] = useState(
    () => getInitialUnlockReportUiState(session).gateDismissed,
  );
  const openingInitRef = useRef(false);
  const releasePendingInitRef = useRef<string | null>(null);
  /** Resume LLM turn once after website locale auto-switch. */
  const langSwitchResumeRef = useRef<string | null>(null);
  const toolResumeInitRef = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const documentFileRef = useRef<HTMLInputElement | null>(null);
  const pdfFileRef = useRef<HTMLInputElement | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  // Phase 2 C1: hydrate durable DC idempotency keys on session identity change.
  // Restore authority is applied inside loadPOJUSession / applyDecisionContextRestore —
  // do not rebuild DC from agent_v2 buffers here.
  useEffect(() => {
    hydratePersistIdempotencyFromKeys(session.session_id, session.decision_context_idempotency_keys);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- identity + durable keys only
  }, [session.session_id, session.decision_context_idempotency_keys]);



  useEffect(() => {
    if (!paintPendingUser) return;
    const hit = session.messages.some(
      (m) =>
        m.role === "user" &&
        !m.is_rejected &&
        (m.client_id === paintPendingUser.id ||
          m.content.trim() === paintPendingUser.content.trim()),
    );
    if (hit) setPaintPendingUser(null);
  }, [session.messages, paintPendingUser]);

  const syncDebugStateLedger = useCallback((s: POJUSessionState) => {
    if (process.env.NODE_ENV !== "development") return;
    setDebugStateLedger(buildDevStateLedger(s));
  }, []);

  useEffect(() => {
    syncDebugStateLedger(session);
  }, [session.session_id, session.agent_v2, syncDebugStateLedger]);

  /** Resume / reconcile Phase 4 delivery after leave/reopen ? hydrate KV into local session. */
  const deliveryResumeRef = useRef<string | null>(null);
  /** Aborts in-flight Phase-4 status poll (Stop / force regenerate). */
  const deliveryAbortRef = useRef<AbortController | null>(null);
  const [deliveryStopBusy, setDeliveryStopBusy] = useState(false);
  useEffect(() => {
    const sid = session.session_id;
    const pendingId = session.pending_delivery_job_id?.trim() || "";
    const hasDelivery =
      session.main_delivery_done ||
      session.messages.some((m) => m.meta?.contains_delivery);
    const phase = session.agent_v2?.current_phase;
    // Skip early-phase noise: opening/collecting should not hit resume_latest every mount.
    // Still probe when a job is pending, a book exists, or we're near/after delivery
    // (recovers hard-STOP wipes that cleared pending_delivery_job_id).
    const phaseNeedsReconcile =
      phase === "awaiting_confirmation" ||
      phase === "delivered" ||
      phase === "tracking";
    // DI2 sessions own their report via /api/poju/decision-report; only a legacy job
    // explicitly pending on this session is reconciled here.
    const shouldProbe = isDecisionIntakeV2Session(session)
      ? Boolean(pendingId)
      : Boolean(pendingId) || hasDelivery || phaseNeedsReconcile;
    const resumeKey = `${sid}:${pendingId || "reconcile-or-probe"}:${shouldProbe ? "go" : "skip"}`;
    // Live Continue / final / send already owns the status poll. Starting a second
    // poll races: one path paints INTERRUPTED while the other keeps writing pages.
    if (
      deliveryLivePollOwnedRef.current ||
      deliveryContinueBusy ||
      finalBusy ||
      (sending && Boolean(pendingId))
    ) {
      deliveryResumeRef.current = null;
      return;
    }
    if (deliveryResumeRef.current === resumeKey) return;
    deliveryResumeRef.current = resumeKey;
    if (!shouldProbe) return;

    const showBusy = Boolean(pendingId);
    let cancelled = false;
    const resumeAbort = new AbortController();
    deliveryAbortRef.current = resumeAbort;
    void (async () => {
      try {
        if (showBusy) {
          setDeliveryRitual("shelf");
          setSlotActivity("delivering");
          setThinkingLiveLine(null);
        }
        const next = await resumeFinalDeliveryJobForSession(
          sessionRef.current,
          locale,
          pendingId || null,
          {
            signal: resumeAbort.signal,
            onStreamProgress: (hint, md, meta) => {
              if (cancelled) return;
              clearDeliveryInterruptIfJobLive(meta?.job_status);
              if (hint) setThinkingLiveLine(hint);
              setDeliveryWaitingNext(Boolean(meta?.waiting_next));
              if (md.trim()) {
                setStreamedDeliveryMarkdown(md);
              }
            },
          },
        );
        if (cancelled || !next) {
          if (showBusy && !cancelled) {
            setSlotActivity(null);
            setThinkingLiveLine(null);
          }
          return;
        }
        const prev = sessionRef.current;
        const textChanged =
          (next.main_delivery?.full_text ?? "").trim() !==
          (prev.main_delivery?.full_text ?? "").trim();
        const pendingChanged = next.pending_delivery_job_id !== prev.pending_delivery_job_id;
        if (!textChanged && !pendingChanged && next.main_delivery_done === prev.main_delivery_done) {
          if (showBusy) {
            setSlotActivity(null);
            setThinkingLiveLine(null);
          }
          return;
        }
        onSessionUpdate(next);
        syncDebugStateLedger(next);
        await savePOJUSession(next);
        setSlotActivity(null);
        setThinkingLiveLine(null);
        if (textChanged) scrollChatToBottom("smooth");
      } catch (e) {
        console.warn("[poju] delivery resume failed:", e);
        if (cancelled) return;
        if (isFinalDeliveryInterruptedError(e)) {
          applyDeliveryInterruptedPause(e.job_id, e.streamed_markdown, e.message);
          setSlotActivity(null);
          setThinkingLiveLine(null);
          return;
        }
        // Partial book on screen ? never clear pending or wipe pages on resume miss.
        const keepJob =
          sessionRef.current.pending_delivery_job_id?.trim() ||
          (streamedDeliveryMarkdownRef.current?.trim() ? "keep" : "");
        if (keepJob && keepJob !== "keep") {
          applyDeliveryInterruptedPause(keepJob);
          setSlotActivity(null);
          setThinkingLiveLine(null);
          return;
        }
        const cleared: POJUSessionState = {
          ...sessionRef.current,
          pending_delivery_job_id: null,
        };
        onSessionUpdate(cleared);
        await savePOJUSession(cleared).catch(() => undefined);
        setSlotActivity(null);
        setThinkingLiveLine(null);
      }
    })();
    return () => {
      cancelled = true;
      resumeAbort.abort();
      if (deliveryAbortRef.current === resumeAbort) deliveryAbortRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional resume gate
  }, [
    session.session_id,
    session.pending_delivery_job_id,
    session.main_delivery_done,
    session.agent_v2?.current_phase,
    deliveryContinueBusy,
    finalBusy,
    sending,
  ]);

  /** M3 — Decision Intake 2.0: Freeze → Personal Analysis → eight-page report. */
  const di2BusyRef = useRef(false);
  const di2AbortRef = useRef<AbortController | null>(null);
  const di2AutoKeyRef = useRef<string | null>(null);
  const [di2Busy, setDi2Busy] = useState(false);
  const [di2Failure, setDi2Failure] = useState<{ code: string; message: string; retryable: boolean } | null>(
    null,
  );

  function di2ProgressLine(p: DecisionReportProgress): string {
    const zh = locale.startsWith("zh");
    if (p.phase === "starting") return zh ? "正在提交冻结版本，准备个人分析…" : "Submitting the frozen context…";
    if (p.phase === "analysis") return zh ? "正在生成个人分析…" : "Building your personal analysis…";
    if (p.phase === "assembling") return zh ? "正在校验并装订八页报告…" : "Checking and assembling the report…";
    if (p.phase === "pages") {
      return zh
        ? `个人分析已完成 · 报告页 ${p.pages_completed}/${p.pages_total}`
        : `Personal analysis ready · pages ${p.pages_completed}/${p.pages_total}`;
    }
    return "";
  }

  async function runDi2Report(mode: "start" | "resume" | "continue" | "regenerate") {
    if (di2BusyRef.current) return;
    if (mode === "regenerate" || mode === "continue") {
      if (sending || turnInFlightRef.current) return;
    }
    di2BusyRef.current = true;
    setDi2Busy(true);
    setDi2Failure(null);
    di2AbortRef.current?.abort();
    const ac = new AbortController();
    di2AbortRef.current = ac;
    setDeliveryRitual("shelf");
    setSlotActivity("delivering");
    setThinkingLiveLine(null);
    if (mode === "regenerate") setStreamedDeliveryMarkdown(null);
    const persist = async (next: POJUSessionState) => {
      if (ac.signal.aborted) return;
      // Device storage first: the UI never shows a state that a reload would lose.
      await savePOJUSession(next);
      if (ac.signal.aborted) return;
      sessionRef.current = next;
      onSessionUpdate(next);
    };
    const onProgress = (p: DecisionReportProgress) => {
      if (ac.signal.aborted) return;
      const line = di2ProgressLine(p);
      if (line) setThinkingLiveLine(line);
      if (p.partial_markdown.trim()) setStreamedDeliveryMarkdown(p.partial_markdown);
    };
    try {
      const base = sessionRef.current;
      const lang = processLocale(base);
      const next =
        mode === "continue"
          ? await continueDecisionReportForSession(base, lang, { signal: ac.signal, onProgress, persist })
          : await runDecisionReportForSession(base, lang, {
              signal: ac.signal,
              onProgress,
              persist,
              regenerate: mode === "regenerate",
            });
      if (ac.signal.aborted) return;
      setStreamedDeliveryMarkdown(null);
      setDeliveryRitual("shelf");
      onSessionUpdate(next);
      syncDebugStateLedger(next);
      scrollChatToBottom("smooth");
    } catch (e) {
      if (ac.signal.aborted) return;
      console.warn("[poju] decision report failed:", e);
      const err =
        e instanceof DecisionReportClientError
          ? { code: e.code, message: e.message, retryable: e.retryable }
          : { code: "REPORT_ERROR", message: e instanceof Error ? e.message : String(e), retryable: true };
      setDi2Failure(err);
      if (!streamedDeliveryMarkdownRef.current?.trim()) setDeliveryRitual("idle");
      if (err.code === "pass_required" || err.code === "pass_login_required") {
        await dialog.alert(
          locale.startsWith("zh") ? "需要可用的 Pass 才能生成正式报告。" : "A Pass is required to generate the report.",
        );
      }
    } finally {
      if (di2AbortRef.current === ac) di2AbortRef.current = null;
      di2BusyRef.current = false;
      setDi2Busy(false);
      setSlotActivity(null);
      setThinkingLiveLine(null);
    }
  }

  // Auto-start after Freeze; resume an unfinished job on mount / reopen.
  useEffect(() => {
    if (!isDecisionIntakeV2Session(session) || sending || di2BusyRef.current || di2Failure) return;
    const freezeId = currentDi2FreezeId(session);
    if (!freezeId) return;
    const mode = di2ReportShouldResume(session)
      ? "resume"
      : di2ReportNeedsAutoStart(session)
        ? "start"
        : null;
    if (!mode) return;
    const key = `${session.session_id}:${freezeId}:${mode}:${session.pending_decision_report_job_id ?? ""}`;
    if (di2AutoKeyRef.current === key) return;
    di2AutoKeyRef.current = key;
    void runDi2Report(mode);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runDi2Report reads sessionRef
  }, [
    session.session_id,
    session.decision_context?.status,
    session.decision_context?.version,
    session.pending_decision_report_job_id,
    session.decision_blueprint,
    sending,
    di2Failure,
  ]);

  useEffect(
    () => () => {
      di2AbortRef.current?.abort();
    },
    [session.session_id],
  );

  const sendAbortRef = useRef<AbortController | null>(null);
  const sendGenerationRef = useRef(0);
  const turnInFlightRef = useRef(false);
  /** Synchronous dedupe ? blocks same-tick double runUserTurn before turnInFlightRef is visible. */
  const activeTurnKeyRef = useRef<string | null>(null);
  /** Silent provider-queue / soft-infra retries per user send turn (then show retry button). */
  const silentRetryCountRef = useRef(0);
  const pendingSilentRetryRef = useRef<{
    rollbackSession: POJUSessionState;
    userMessage: string;
    errorRestore: TurnErrorRestore;
  } | null>(null);
  const infraRetryContextRef = useRef<(TurnErrorRestore & { userMessage: string }) | null>(null);
  const awaitingActivityDismissRef = useRef(false);
  const skipActivityRenderReadyRef = useRef(false);
  const router = useRouter();
  const showStateDebug = useLlmDebugEnabled();
  const {
    active: voiceActive,
    supported: voiceSupported,
    start: startVoiceInput,
    stop: stopVoiceInput,
    toggle: toggleVoiceInput,
  } = useSpeechInput(input, setInput, {
    lang: speechRecognitionLang(locale),
    onUnsupported: () => void dialog.alert(t("dialog_speech_unsupported")),
    onPermissionDenied: () => void dialog.alert(t("dialog_speech_denied")),
  });

  const getActivityLines = useCallback(
    (key: PojuActivity): string[] => {
      const raw = tActivity.raw(key);
      return Array.isArray(raw) ? (raw as string[]) : [];
    },
    [tActivity],
  );

  const clearSlotActivityWithFade = useCallback(() => {
    if (!slotActivity || slotActivityFading) return;
    setSlotActivityFading(true);
    window.setTimeout(() => {
      setSlotActivity(null);
      setSlotActivityFading(false);
      setThinkingLiveLine(null);
    }, 220);
  }, [slotActivity, slotActivityFading]);

  /** Drop spinner and open bubble + typewriter in the same paint ? no morph. */
  const revealReplyFromActivity = useCallback((
    activity: PojuActivity | null,
    opts?: { messages?: POJUSessionState["messages"] },
  ) => {
    awaitingActivityDismissRef.current = false;
    skipActivityRenderReadyRef.current = true;
    const shouldTypewriter =
      activity === "understanding" ||
      activity === "collecting" ||
      activity === "summarizing" ||
      activity === "deep_reckoning";
    if (shouldTypewriter) {
      const msgs = opts?.messages ?? sessionRef.current.messages;
      const last = msgs[msgs.length - 1];
      if (last?.role === "assistant" && last.content.trim()) {
        setTypewritingMessageId(last.client_id ?? last.timestamp);
      }
    }
    setSlotActivity(null);
    setSlotActivityFading(false);
    setThinkingLiveLine(null);
  }, []);

  const handleActivityRenderReady = useCallback(() => {
    if (skipActivityRenderReadyRef.current) return;
    if (!awaitingActivityDismissRef.current) return;
    revealReplyFromActivity(slotActivity);
  }, [revealReplyFromActivity, slotActivity]);

  /**
   * Q&A wait: spinner only (no fake “正在分析…” captions).
   * Delivery / deep_reckoning keep rotating activity lines.
   */
  const pendingActivityLines = useMemo(() => {
    if (!slotActivity) return null;
    if (
      slotActivity === "understanding" ||
      slotActivity === "collecting" ||
      slotActivity === "summarizing" ||
      slotActivity === "tracking"
    ) {
      return [];
    }
    return getActivityLines(slotActivity);
  }, [slotActivity, getActivityLines]);

  const endChatWait = useCallback(() => {
    chatWaitActiveRef.current = false;
    setLiveReasoningSummary(null);
  }, []);

  const publishLiveSummaryState = useCallback(() => {
    const s = liveSummaryStateRef.current;
    // Transport milestones own the visible body; keep SSE/reducer for diagnostics only.
    if (!chatWaitActiveRef.current) {
      setLiveReasoningSummary(s.display_text);
    }
    setLiveModelPhaseLabel(
      phaseNameToUiLabel(s.active_phase_name, locale) ?? null,
    );
  }, [locale]);

  const applyLiveSummaryEvent = useCallback(
    (event: LiveSummaryEvent) => {
      liveSummaryStateRef.current = reduceLiveReasoningSummary(
        liveSummaryStateRef.current,
        event,
      );
      publishLiveSummaryState();
    },
    [publishLiveSummaryState],
  );

  /**
   * Reset SSE/reducer diagnostics only.
   * Preserve the current wait line — runUserTurn starts it before profile load, then calls this right before submit.
   */
  const resetReasoningSummaryStream = useCallback(() => {
    liveSummaryStateRef.current = createLiveReasoningSummaryState(locale);
    if (!chatWaitActiveRef.current) {
      setLiveReasoningSummary(null);
    }
    setLiveModelPhaseLabel(null);
  }, [locale]);

  const reasoningSummaryStreamHandlers = useMemo(
    () => ({
      onModelCallLifecycle: (event: {
        call_id: string;
        phase_name: string;
        request_id?: string | null;
        status: "started" | "completed" | "failed";
      }) => {
        applyLiveSummaryEvent({
          type:
            event.status === "started"
              ? "model_call_started"
              : event.status === "completed"
                ? "model_call_completed"
                : "model_call_failed",
          call_id: event.call_id,
          phase_name: event.phase_name,
          request_id: event.request_id,
        });
      },
      onReasoningSummaryDelta: (event: {
        call_id: string;
        phase_name: string;
        delta: string;
        request_id?: string | null;
        item_id?: string | null;
        summary_index?: number | null;
        mode?: "append" | "replace";
      }) => {
        // Keep reducer/diagnostics, but never let summary interrupt fixed wait copy.
        applyLiveSummaryEvent({
          type: "summary_delta",
          call_id: event.call_id || event.phase_name || "call",
          phase_name: event.phase_name,
          request_id: event.request_id,
          delta: event.delta,
          item_id: event.item_id,
          summary_index: event.summary_index,
          mode: event.mode ?? "append",
        });
      },
      onReasoningSummaryDone: (event: {
        call_id: string;
        phase_name: string;
        request_id?: string | null;
      }) => {
        applyLiveSummaryEvent({
          type: "summary_done",
          call_id: event.call_id,
          phase_name: event.phase_name,
          request_id: event.request_id,
        });
      },
      onReasoningSummaryReset: (event: {
        call_id: string;
        phase_name: string;
        request_id?: string | null;
      }) => {
        applyLiveSummaryEvent({
          type: "summary_reset",
          call_id: event.call_id || event.phase_name || "call",
          phase_name: event.phase_name,
          request_id: event.request_id,
        });
      },
      onWaitStatus: (event: {
        stage: string;
        text: string;
        request_id?: string | null;
        call_id?: string | null;
        phase_name?: string | null;
      }) => {
        applyLiveSummaryEvent({
          type: "wait_status",
          stage: event.stage,
          text: event.text,
          request_id: event.request_id,
          call_id: event.call_id,
          phase_name: event.phase_name,
          locale,
        });
      },
    }),
    [applyLiveSummaryEvent, locale, endChatWait],
  );

  /** End live panel with the reply — do not re-attach collapsed summary history. */
  const attachCompletedReasoningSummary = useCallback(
    (_assistantMessageId: string | undefined) => {
      endChatWait();
      applyLiveSummaryEvent({ type: "turn_complete" });
      setLiveReasoningSummary(null);
    },
    [applyLiveSummaryEvent, endChatWait],
  );

  const scrollChatToBottom = useCallback((_behavior: ScrollBehavior = "smooth") => {
    /* PojuChat scrolls internally */
  }, []);

  const displaySession = useMemo(
    () => dedupeWelcomeMessages(dedupePreviewMatrixMessages(session)),
    [session],
  );

  const di2SessionActive = isDecisionIntakeV2Session(displaySession);
  // Same SSOT as PojuChat props — see sessionToPojuChatMessages / filterVisibleChatMessages.
  const visibleMessages = useMemo(
    () => filterVisibleChatMessages(session),
    [session],
  );
  const paywallOpen = isPreviewSession(session) && hasPaywallMessage(session);
  const initialScrollPosition = useMemo(
    () => pojuChatInitialScrollPosition(session.session_id),
    [session.session_id],
  );
  const unlockReportMessage = useMemo(() => getUnlockReportMessage(session), [session.messages]);
  const unlockReportText = useMemo(() => getUnlockReportText(unlockReportMessage), [unlockReportMessage]);
  const unlockReportProfileId =
    unlockReportMessage?.meta?.report_profile_id ??
    session.agent_v2?.selected_profile_id ??
    session.selected_stored_profile_id ??
    undefined;
  const unlockReportGatePending =
    Boolean(unlockReportMessage) &&
    isPendingUnlockQuestionRelease(session.session_id) &&
    !unlockReportGateDismissed;
  const unlockReportGateBlocking = unlockReportGatePending;
  const hasUserMessage =
    visibleMessages.some((m) => m.role === "user") || Boolean(paintPendingUser);
  const expired = isSessionExpired(session.expires_at);
  const previewComposerBlocked = isPreviewSession(session) && hasPaywallMessage(session);
  /** Joint: no free chat / model until PASS charged (preview shell + welcome only). */
  const jointAwaitingPass =
    Boolean(session.joint_decision) && session.unlock_status === "preview";
  const understandingGatePending =
    session.agent_v2?.current_phase === "awaiting_understanding_confirm";
  const deliveryConfirmPending =
    session.agent_v2?.current_phase === "awaiting_confirmation" &&
    !session.agent_v2?.stall_offer_pending;
  /** Stage-1/3 gates: confirm chip only; free-text revise stays unlocked (type in the box). */
  const confirmationGateOpen = understandingGatePending || deliveryConfirmPending;
  /** Pivot process copy (gates / delivery confirm) ? follows locked session language, not website UI. */
  /** Output language ≡ website UI locale (single SSOT). */
  const sessionLang = resolvePivotSessionLang(session, locale);
  const reviewText = reviewCopy(sessionLang).label;
  const handoffDone = reviewText("done");
  const processLocale = useCallback(
    (s?: POJUSessionState) => resolvePivotSessionLang(s ?? sessionRef.current, locale),
    [locale],
  );
  const escalationLocked = Boolean(session.agent_v2?.escalation_locked_at);
  const intakeProtection = session.intake_protection;
  const intakeLockedUntil = intakeProtection?.lockout_until ? Date.parse(intakeProtection.lockout_until) : 0;
  const intakeCooldownActive =
    intakeProtection?.status === "locked" && Number.isFinite(intakeLockedUntil) && intakeLockedUntil > Date.now();
  const intakeSessionBlocked =
    intakeProtection?.status === "terminated" ||
    intakeProtection?.status === "expired" ||
    intakeCooldownActive;
  const intakeContinueReady =
    intakeProtection?.status === "locked" && Number.isFinite(intakeLockedUntil) && intakeLockedUntil <= Date.now();
  const initialPage = useRef(session);
  const [retryReady,setRetryReady]=useState<{id:string; rev:number; assistant:string} | null>(null);
  const [checkingRetry,setCheckingRetry]=useState<string|null>(null);
  const retryAssistantId=retryReady?.id===session.session_id &&
    retryReady.rev===session.session_revision &&
    retryReady.assistant===failedIntakePair(session)?.assistantId ? retryReady.assistant : null;

  function retryFailedTurn(s: POJUSessionState, assistant:string) {
    const current=sessionRef.current;
    if(turnInFlightRef.current || current.session_id!==s.session_id ||
        (current.session_revision??0)>(s.session_revision??0) || s.unlock_status!=="unlocked" ||
        isSessionExpired(s.expires_at) || intakeSessionBlocked || sending) return;
    const pair=failedIntakePair(s);
    const clean=rewindIntake(s);
    if(!clean || pair?.assistantId!==assistant) return;
    setRetryReady(null);
    setCheckingRetry(s.session_id);
    sessionRef.current=clean;
    onSessionUpdate(clean);
    // Bypass send/new-session, Pass and infra resubmission. Keep the original turn id.
    void runUserTurn(clean,pair.text,undefined,assistant);
  }
  const recoveredPreview = useRef<string | null>(null);
  const [previewDone,setPreviewDone]=useState<string|null>(null);
  useEffect(()=>{
    if(sending || recoveredPreview.current===session.session_id) return;
    let active=true;
    void recoverCheckpoint(session).then(async result=>{
      if(!active || turnInFlightRef.current) return;
      if(!result) return;
      if(result.schema) {setPreviewDone(session.session_id);return;}
      const signed=result.session;
      const fresh=signed && result.retryInFlight ? rewindIntake(signed) : signed;
      if(fresh && (fresh.session_revision??0)>=(session.session_revision??0) &&
          (fresh.session_revision!==session.session_revision ||
          fresh.messages.at(-1)?.client_id!==session.messages.at(-1)?.client_id)) {
        if(!result.retryInFlight) await mirrorVerifiedCheckpoint(fresh,mirrorAuthoritativeSessionLocally);
        if(!active || turnInFlightRef.current || sessionRef.current.session_id!==fresh.session_id) return;
        onSessionUpdate(fresh);
      }
      if(!fresh || sessionRef.current.session_id!==fresh.session_id ||
          (sessionRef.current.session_revision??0)>(fresh.session_revision??0)) return;
      recoveredPreview.current=session.session_id;
      setCheckingRetry(result.retryInFlight ? session.session_id : null);
      const pair=failedIntakePair(fresh);
      if(pair && result.retryAssistant===pair.assistantId) {
        setRetryReady({id:fresh.session_id,rev:fresh.session_revision!,assistant:pair.assistantId});
        // A receipt recovered from a pending journal entry only gets restored.
        // Never turn later state changes or a remount into another paid attempt.
        if(claimReload(initialPage.current,fresh,
            (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type==="reload",
            result.wasPending))
          retryFailedTurn(fresh,pair.assistantId);
      } else setRetryReady(null);
    }).catch(()=>{
      // No receipt is not an invitation to send the same input again.
      if(active && !turnInFlightRef.current && hasCheckpoint(session.session_id) &&
          failedIntakePair(session)) setCheckingRetry(session.session_id);
    });
    return ()=>{active=false;};
  },[session,sending,onSessionUpdate]);
  const [localGate, setLocalGate] = useState<{
    id:string; revision:number; assistant:string; action:Record<string, unknown> | null;
    status:"ready"|"busy"|"done"|"failed";
  } | null>(null);
  const currentBubble = session.messages.at(-1);
  const localCurrent = localGate && localGate.id === session.session_id &&
    localGate.revision === session.session_revision && currentBubble?.role === "assistant" &&
    localGate.assistant === currentBubble.client_id ? localGate : null;
  useEffect(() => {
    if (sending ||
        !currentBubble?.client_id || currentBubble.role !== "assistant" ||
        !session.decision_context || session.decision_understanding?.last_sent_question ||
        localCurrent || session.session_revision == null) return;
    let active = true;
    const identity = {id:session.session_id, revision:session.session_revision, assistant:currentBubble.client_id};
    void previewReviewAction(session).then(result => {
      if (active && result.ok && result.schema) setPreviewDone(session.session_id);
      if (active && result.ok && result.action) setLocalGate({...identity,action:result.action,status:"ready"});
    }).catch(() => {});
    return () => { active = false; };
  }, [session, currentBubble, sending, localCurrent]);

  const [openReading,setOpenReading]=useState<PersonalFeatureLocalRecord|null>(null);
  const topicId=session.dilemma_analysis?.assistant;
  const activeReading=topicId && personalFeatureByMessageId[topicId];
  const topic=session.dilemma_analysis;
  const visibleBook=openReading && topic && openReading.session_id===session.session_id &&
    openReading.assistant_message_id===topic.assistant && openReading.source_turn_id===topic.source &&
    openReading.book?.version===topic.version && openReading.book.question===topic.question ? openReading : null;
  const issuedAt=topicId ? session.messages.find(m=>m.client_id===topicId)?.timestamp : undefined;
  const [expiredLease,setExpiredLease]=useState<string>();
  // A remount is not evidence that the server stopped. Observe the local
  // attempt (including other tabs), never start another request on restore.
  const leaseKey=topicId+":"+(activeReading ? activeReading.attempt_id : issuedAt);
  const restoring=!!topicId && analysisLoaded===session.session_id &&
    !personalFeatureRetryBusyId && awaitingReading!==topicId &&
    (!activeReading || activeReading.status==="pending") && expiredLease!==leaseKey;
  useEffect(()=>{
    if(!restoring || !topicId || !topic) return;
    let cancelled=false;
    let timer:ReturnType<typeof setTimeout>;
    const sid=session.session_id;
    const check=async()=>{
      const index=await remergePersonalFeatureUiAfterAuthoritativeSession({session_id:sid});
      if(cancelled || sessionRef.current.session_id!==sid) return;
      const found=index[topicId];
      if(found && found.source_turn_id!==topic.source) {setExpiredLease(leaseKey);return;}
      if(found && found.status!=="pending"){
        setPersonalFeatureByMessageId(prev=>({...prev,[topicId]:found}));
        if(found.status==="available" && found.book?.version===topic.version && found.book.question===topic.question)
          setOpenReading(found);
        return;
      }
      const left=readingLeaseMs(found?.updated_at ?? issuedAt);
      if(left>0){
        timer=setTimeout(()=>void check().catch(fail),Math.min(5000,left));
        return;
      }
      if(found){
        await upsertPersonalFeatureLocalRecord({...found,status:"interrupted",reason:"sse_or_page_lifecycle_lost",updated_at:new Date().toISOString()});
        const after=await remergePersonalFeatureUiAfterAuthoritativeSession({session_id:sid});
        if(!cancelled) setPersonalFeatureByMessageId(after);
      }
      if(!cancelled) setExpiredLease(leaseKey);
    };
    const fail=()=>{if(!cancelled) setExpiredLease(leaseKey)};
    void check().catch(fail);
    return ()=>{cancelled=true;clearTimeout(timer)};
  },[restoring,topicId,topic?.version,topic?.source,topic?.question,session.session_id,issuedAt,leaseKey]);
  const writing=!!topicId && (awaitingReading===topicId || personalFeatureRetryBusyId===topicId ||
    (restoring && (activeReading || readingLeaseMs(issuedAt)>0)));
  const [dismissedWait,setDismissedWait]=useState<string>();
  const waitKey=String(topicId)+":"+String(activeReading && activeReading.attempt_id);
  useEffect(()=>{
    if (!writing) {setDismissedWait(undefined);return;}
    const timer=setTimeout(()=>setDismissedWait(waitKey),300000);
    return ()=>clearTimeout(timer);
  },[writing,waitKey]);
  const writingLock=!!writing && dismissedWait!==waitKey;
  const composerLocked =
    writingLock || !!visibleBook ||
    checkingRetry===session.session_id || !!retryAssistantId ||
    previewDone===session.session_id || localCurrent?.status === "busy" || localCurrent?.status === "done" ||
    expired ||
    previewComposerBlocked ||
    jointAwaitingPass ||
    unlockBusy ||
    segment2PipelineLock ||
    Boolean(segment2JobId) ||
    Boolean(synthesisJobId) ||
    session.agent_v2?.synthesis_status === "pending" ||
    escalationLocked ||
    intakeSessionBlocked;

  /** Phase-4 delivery and after: no more chat ? hide bottom composer. */
  const di2ReportSurfaceActive =
    isDecisionIntakeV2Session(session) &&
    (di2Busy ||
      Boolean(session.pending_decision_report_job_id?.trim()) ||
      Boolean(session.main_delivery_done) ||
      Boolean(currentDi2FreezeId(session)));
  const hideComposer =
    shelfActive ||
    Boolean(session.pending_delivery_job_id?.trim()) ||
    Boolean(session.main_delivery_done) ||
    Boolean(synthesisJobId) ||
    session.agent_v2?.synthesis_status === "pending" ||
    di2ReportSurfaceActive;

  useEffect(() => {
    if (composerLocked || hideComposer) stopVoiceInput();
  }, [composerLocked, hideComposer, stopVoiceInput]);

  // gateSupplementPrompt cleared on send; stage-1/3 gates use revise placeholder while open.

  // terminate_refund lock: ping ops + 30s local wipe (session_id only ? Never Stored).
  useEffect(() => {
    const lockedAt = session.agent_v2?.escalation_locked_at;
    if (!lockedAt || session.agent_v2?.escalation_lock_reason !== "unqualified_l4") {
      setEscalationWipeRemainingMs(null);
      return;
    }

    const sessionId = session.session_id;
    if (escalationPingSentRef.current !== sessionId) {
      escalationPingSentRef.current = sessionId;
      void fetch("/api/ops/refund-session-ping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, source: "terminate_refund" }),
      }).catch(() => {
        /* fire-and-forget */
      });
    }

    const metaWipe = [...session.messages]
      .reverse()
      .find((m) => typeof m.meta?.wipe_after_ms === "number")?.meta?.wipe_after_ms;
    const wipeMs =
      typeof metaWipe === "number" && metaWipe > 0 ? metaWipe : TERMINATE_REFUND_WIPE_MS;
    const start = Date.parse(lockedAt);
    const deadline = (Number.isFinite(start) ? start : Date.now()) + wipeMs;
    let wiped = false;

    const wipe = async () => {
      if (wiped) return;
      wiped = true;
      try {
        await deletePojuSessionHistory(sessionId);
      } catch (e) {
        console.error("[escalation-wipe]", e instanceof Error ? e.message : e);
      }
      // Ops orphan route is outside [locale] ? use absolute path, not i18n router.
      window.location.assign(`/ops/refund-check?session_id=${encodeURIComponent(sessionId)}`);
    };

    const tick = () => {
      const left = Math.max(0, deadline - Date.now());
      setEscalationWipeRemainingMs(left);
      if (left <= 0) void wipe();
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [
    session.agent_v2?.escalation_locked_at,
    session.agent_v2?.escalation_lock_reason,
    session.messages,
    session.session_id,
  ]);

  const openUnlockReportModal = useCallback(() => setUnlockReportModalOpen(true), []);

  useEffect(() => {
    if (!unlockReportMessage) {
      setUnlockReportModalOpen(false);
      return;
    }
    if (!isPendingUnlockQuestionRelease(session.session_id)) {
      setUnlockReportGateDismissed(true);
      setUnlockReportModalOpen(false);
      return;
    }
    setUnlockReportGateDismissed(false);
    setUnlockReportModalOpen(true);
  }, [session.session_id, unlockReportMessage]);

  useEffect(() => {
    if (initialScrollPosition === "top") {
      markPojuChatIntroSeen(session.session_id);
    }
  }, [session.session_id, initialScrollPosition]);

  useEffect(() => {
    if (expired) {
      setExpiryDialogOpen(true);
      return;
    }
    setExpiryDialogOpen(shouldShowExpiryWarning(session.session_id, session.expires_at));
  }, [session.session_id, session.expires_at, expired]);

  useEffect(() => {
    scrollChatToBottom("smooth");
  }, [session.messages, scrollChatToBottom]);

  useEffect(() => {
    if (sending) scrollChatToBottom("auto");
  }, [sending, scrollChatToBottom]);

  useEffect(() => {
    let cancelled = false;
    async function loadRows() {
      const ownerKey = await resolveLocalOwnerKey();
      const rows = await getPojuDb()
        .pojuSessionRecords.where("owner_key")
        .equals(ownerKey)
        .and((r) => r.device_id === session.device_id)
        .toArray();
      if (cancelled) return;
      rows.sort((a, b) => b.last_interaction_at.getTime() - a.last_interaction_at.getTime());
      setSessionRows(
        rows.map((r) => ({
          session_id: r.session_id,
          original_question: r.original_question,
          status: r.status,
          created_at: r.created_at,
          last_interaction_at: r.last_interaction_at,
        })),
      );
    }
    void loadRows();
    return () => {
      cancelled = true;
    };
  }, [session.device_id, session.session_id, session.last_interaction_at, session.original_question]);

  useEffect(() => {
    let cancelled = false;
    void computeSituationContextFingerprint({
      session_id: session.session_id,
      original_question: session.original_question,
      agent_v2: session.agent_v2,
      context_collected: session.context_collected,
    }).then((fp) => {
      if (!cancelled) setSituationFp(fp);
    });
    return () => {
      cancelled = true;
    };
  }, [session.session_id, session.original_question, session.agent_v2, session.context_collected]);

  useEffect(() => {
    if (openingInitRef.current) return;
    if (!resolveSessionHasProfile(session)) return;
    if (session.matrix_payload) return;
    if (hasUnlockReportMessage(session)) return;
    if (hasFixedWelcomeMessage(session)) return;
    if (sending || pipelineBusy) return;

    openingInitRef.current = true;
    const seeded = seedFixedWelcomeMessages(session, locale);
    if (seeded !== session) {
      onSessionUpdate(seeded);
      void savePOJUSessionLocalMirror(seeded);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per profile-less session
  }, [session.session_id, session.messages, session.matrix_payload]);

  useEffect(() => {
    let next = dedupePreviewMatrixMessages(session);
    next = dedupeWelcomeMessages(next);
    if (
      resolveSessionHasProfile(next) &&
      next.matrix_payload &&
      !hasMatrixWelcomeMessage(next)
    ) {
      next = seedMatrixWelcomeMessage(next, locale);
    }
    next = ensureWelcomePinnedFirst(dedupeWelcomeMessages(next));
    if (next !== session) {
      onSessionUpdate(next);
      void savePOJUSessionLocalMirror(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dedupe / migrate welcome when messages change
  }, [session.session_id, session.messages, session.matrix_payload, locale]);

  // DI21-E / FU1 — restore local analysis; orphan pending → interrupted (F11/F18).
  // Live Task B / retry message ids are not converted to interrupted on remount.
  useEffect(() => {
    let cancelled = false;
    const sid = session.session_id;
    void (async () => {
      try {
        const index = await loadPersonalFeatureUiIndexForSession(sid, {
          liveAssistantMessageIds: new Set([...livePersonalFeatureMessageIdsRef.current,...(topicId?[topicId]:[])]),
        });
        if (cancelled) return;
        setPersonalFeatureByMessageId(index);
        setAnalysisLoaded(sid);
      } catch (e) {
        console.warn("[di21-e] load personal feature local store failed", e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session.session_id]);

  // In-range language request → website locale switched → resume turn in new locale.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (sending || pipelineBusy) return;
    const pending = readPendingLangSwitch();
    if (!pending || pending.sessionId !== session.session_id) return;
    if (parseAppLocale(locale) !== pending.targetLocale) return;
    const resumeKey = `${pending.sessionId}::${pending.targetLocale}::${pending.message}`;
    if (langSwitchResumeRef.current === resumeKey) return;
    langSwitchResumeRef.current = resumeKey;
    clearPendingLangSwitch();

    const live = sessionRef.current;
    void (async () => {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
      await runUserTurn(live, pending.message, {
        rollbackSession: live,
        typed: pending.message,
        attachment: (pending.attachment as ComposerAttachment | null) ?? null,
      });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per locale-switch resume
  }, [session.session_id, locale, sending, pipelineBusy]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const flag = sessionStorage.getItem(POJU_RELEASE_PENDING_QUESTION_FLAG);
    if (flag !== session.session_id) return;
    const gen = readReleasePendingGen() ?? session.session_id;
    if (releasePendingInitRef.current === gen) return;
    if (sending || pipelineBusy) return;

    const workspaceParallel =
      layout === "workspace-opening" && session.unlock_status === "unlocked";
    if (!workspaceParallel) {
      if (session.unlock_status !== "unlocked") return;
    }

    const pending = session.pending_question?.trim() || session.original_question?.trim();
    if (!pending) return;

    // Pre-Pass may already paint an optimistic user bubble ? only skip when
    // a real dialogue reply already followed (avoids double runUserTurn).
    const alreadySent = hasDialogueReplyForPendingQuestion(session, pending);
    if (alreadySent) {
      releasePendingInitRef.current = gen;
      sessionStorage.removeItem(POJU_RELEASE_PENDING_QUESTION_FLAG);
      return;
    }

    releasePendingInitRef.current = gen;
    sessionStorage.removeItem(POJU_RELEASE_PENDING_QUESTION_FLAG);

    const cleared = prepareUnlockReleaseSession(sessionRef.current, pending);
    void (async () => {
      // Joint + solo: paint question + thinking immediately. PASS tip is a parallel
      // 3s overlay (already dispatched) — never gate the model send on that timer.
      onSessionUpdate(cleared);
      await savePOJUSessionLocalMirror(cleared);
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
      void runUserTurn(cleared, pending);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per unlock return
  }, [
    session.session_id,
    session.messages,
    session.unlock_status,
    session.pending_question,
    sending,
    pipelineBusy,
    unlockReportGateDismissed,
    layout,
    onSessionUpdate,
  ]);

  useEffect(() => {
    if (toolResumeInitRef.current === session.session_id) return;
    if (!hasUserMessage) return;
    if (sending || pipelineBusy) return;
    if (!findPendingToolInjection(session)) return;

    toolResumeInitRef.current = session.session_id;
    const resumeMsg = processLocale().startsWith("zh")
      ? "?????????????"
      : "I'm back from the tool ? let's continue.";
    void runUserTurn(sessionRef.current, resumeMsg);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per session when tool result pending
  }, [session.session_id, hasUserMessage, sending, pipelineBusy, processLocale]);

  function handleStopGeneration() {
    if(checkingRetry===session.session_id) recoveredPreview.current=null;
    sendGenerationRef.current += 1;
    sendAbortRef.current?.abort();
    sendAbortRef.current = null;
    turnInFlightRef.current = false;
    activeTurnKeyRef.current = null;
    setSending(false);
    setSlotActivity(null);
    setSlotActivityFading(false);
    setThinkingLiveLine(null);
    awaitingActivityDismissRef.current = false;
    skipActivityRenderReadyRef.current = false;
    setGenerationStopped(true);
  }

  async function handleEditUserMessage(messageId: string, currentContent: string) {
    if (sending || pipelineBusy) return;
    setEditDialog({ messageId, content: currentContent });
  }

  async function confirmEditUserMessage(newContent: string) {
    if (!editDialog) return;
    const { messageId, content: currentContent } = editDialog;
    setEditDialog(null);

    if (!newContent || newContent === currentContent.trim()) return;

    const fullIndex = sessionRef.current.messages.findIndex(
      (m) => m.timestamp === messageId && m.role === "user",
    );
    if (fullIndex < 0) return;

    handleStopGeneration();

    const rewound = rewindSessionToUserMessage(sessionRef.current, fullIndex, newContent);
    const rejected = tryHandleRuleRejection(rewound, newContent, processLocale(rewound));
    const nextSession = rejected ?? rewound;

    onSessionUpdate(nextSession);
    await savePOJUSession(nextSession);

    if (rejected) return;

    await runUserTurn(rewound, newContent);
  }

  async function persistInfraBusyTurn(
    errorRestore: TurnErrorRestore,
    userMessage: string,
  ): Promise<void> {
    const busyMessage: POJUMessage = {
      role: "assistant",
      content: getPojuServiceBusyMessage(processLocale()),
      timestamp: new Date().toISOString(),
      client_id: safeRandomUUID(),
      meta: { kind: "infra_busy" },
    };
    const userEcho = buildOptimisticUserMessage(userMessage);
    const nextSession: POJUSessionState = {
      ...errorRestore.rollbackSession,
      messages: [...errorRestore.rollbackSession.messages, userEcho, busyMessage],
    };
    infraRetryContextRef.current = { ...errorRestore, userMessage };
    onSessionUpdate(nextSession);
    await savePOJUSession(nextSession);
  }


  async function runUserTurn(
    baseSession: POJUSessionState,
    userMessage: string,
    errorRestore?: TurnErrorRestore,
    retryAssistant?:string,
  ) {
    if (turnInFlightRef.current) return;

    const turnKey = `${baseSession.session_id}::${userMessage.trim()}`;
    if (activeTurnKeyRef.current === turnKey) return;

    turnInFlightRef.current = true;
    activeTurnKeyRef.current = turnKey;
    suppressReload(baseSession.session_id);

    const liveMsgs = sessionRef.current.messages;
    const lastUserMsg = [...liveMsgs].reverse().find((m) => m.role === "user" && !m.is_rejected);
    const lastMsg = liveMsgs[liveMsgs.length - 1];
    const alreadyAnswered =
      lastUserMsg?.content.trim() === userMessage.trim() &&
      lastMsg?.role === "assistant" &&
      !isPojuFailurePlaceholderMessage(lastMsg.content);
    if (alreadyAnswered) {
      turnInFlightRef.current = false;
      activeTurnKeyRef.current = null;
      return;
    }

    const gen = ++sendGenerationRef.current;
    const ac = new AbortController();
    sendAbortRef.current = ac;
    setSending(true);
    setSlotActivity(resolveActivityForSend(baseSession));
    setThinkingLiveLine(null);
    setPendingActivityPlacement("trailing");
    setTypewritingMessageId(null);
    setGenerationStopped(false);
    chatWaitActiveRef.current = true;
    setLiveReasoningSummary(chatMilestone("preparing",locale));
    scrollChatToBottom("smooth");
    // Paint avatar + spinner before the network call so the row is never delayed.
    await yieldToBrowserPaint();
    if (ac.signal.aborted || gen !== sendGenerationRef.current) {
      if (gen === sendGenerationRef.current) endChatWait();
      turnInFlightRef.current = false;
      if (activeTurnKeyRef.current === turnKey) activeTurnKeyRef.current = null;
      if (sendAbortRef.current === ac) sendAbortRef.current = null;
      if (gen === sendGenerationRef.current) setSending(false);
      return;
    }

    try {
      const attachWire: PojuChatAttachment | null = errorRestore?.attachment?.data_url
        ? {
            name: errorRestore.attachment.name,
            kind: errorRestore.attachment.kind,
            mime: errorRestore.attachment.mime,
            data_url: errorRestore.attachment.data_url,
          }
        : null;
      const lastUser = [...baseSession.messages]
        .reverse()
        .find((m) => m.role === "user" && !m.is_rejected);
      const clientTurnId =
        (typeof lastUser?.client_id === "string" && lastUser.client_id.trim()) ||
        safeRandomUUID();
      const expectedRevision =
        errorRestore?.rollbackSession.session_revision ??
        baseSession.session_revision ??
        0;
      // Local-first PWA: load IndexedDB personal analysis for the server model path.
      // Lifecycle / DC / Freeze / CAS remain server-authoritative.
      const profileBundle = await loadSessionProfileBundle(baseSession);
      const chatLocale = processLocale(baseSession);
      let journalTurn = false;
      let primaryAssistant: string | undefined;
      let analysisAttempt: string | undefined;
      let readingDeadline: ReturnType<typeof setTimeout> | undefined;
      let analysisWrites = Promise.resolve();
      const onPersonalAnalysisEvent = (event: {
        type: string;
        source_turn_id: string | null;
        analysis_id: string | null;
        attempt_id: string | null;
        attempt_started_at?: string | null;
        attempt_seq?: number | null;
        assistant_message_id: string | null;
        status: string;
        artifact?: unknown;
        reason?: string | null;
      }) => {
        const mid = event.assistant_message_id?.trim();
        if (journalTurn) {
          if (!mid || mid !== primaryAssistant || event.source_turn_id !== clientTurnId ||
              !event.attempt_id || baseSession.session_id !== sessionRef.current.session_id) return;
          if (event.type === "personal_analysis_pending" && !analysisAttempt) {
            analysisAttempt = event.attempt_id;
          }
          if (event.attempt_id !== analysisAttempt) return;
          const artifact = event.artifact as {session_id?:string; source_turn_id?:string; attempt_id?:string} | null;
          if (artifact && (artifact.session_id !== baseSession.session_id ||
              artifact.source_turn_id !== clientTurnId || artifact.attempt_id !== analysisAttempt)) return;
        }
        if (mid && event.type === "personal_analysis_pending") {
          livePersonalFeatureMessageIdsRef.current.add(mid);
        }
        if (
          mid &&
          (event.type === "personal_analysis_completed" ||
            event.type === "personal_analysis_none" ||
            event.type === "personal_analysis_failed" ||
            event.type === "personal_analysis_interrupted")
        ) {
          livePersonalFeatureMessageIdsRef.current.delete(mid);
        }
        analysisWrites = analysisWrites.then(() => applyPersonalFeatureSseEventToLocalStore({
          session_id: baseSession.session_id,
          type: event.type,
          source_turn_id: event.source_turn_id,
          analysis_id: event.analysis_id,
          attempt_id: event.attempt_id,
          attempt_started_at: event.attempt_started_at ?? null,
          attempt_seq: event.attempt_seq ?? null,
          assistant_message_id: event.assistant_message_id,
          status: event.status,
          artifact: event.artifact,
          reason: event.reason,
        }))
          .then((index) => {
            if (!journalTurn) {
              if (gen === sendGenerationRef.current) setPersonalFeatureByMessageId(index);
              return;
            }
            if (!mid || sessionRef.current.session_id !== baseSession.session_id) return;
            const record = index[mid];
            if (record?.attempt_id !== analysisAttempt || record?.source_turn_id !== clientTurnId) return;
            setPersonalFeatureByMessageId(prev => ({ ...prev, [mid]: record }));
            const topic=sessionRef.current.dilemma_analysis;
            if (topic?.assistant===mid && topic.source===record.source_turn_id &&
                record.status==="available" && record.book?.version===topic.version)
              setOpenReading(record);
          })
          .catch(() => undefined);
      };
      const chatTurnInput = {
        retryAssistant,
        onCheckpointQuota: async () => {
          const current = () => !ac.signal.aborted && gen===sendGenerationRef.current &&
            sessionRef.current.session_id===baseSession.session_id;
          if (!current()) return false;
          const retry = await dialog.confirm(chatLocale.startsWith("zh")
            ? "浏览器空间不足，本轮尚未提交。请保持页面打开，腾出设备空间，不要清除此站点的数据。确定仅重试保存，不会再次调用模型。取消将放弃本次未保存的回复。"
            : "Browser storage is full. This turn is not committed yet. Keep this tab open and free device space without clearing this site’s data. OK retries saving only, without another model call. Cancel discards the unsaved reply.");
          if (!current()) return false;
          if (!retry) {
            awaitingActivityDismissRef.current = false;
            setPaintPendingUser(null);
            if (errorRestore) {
              onSessionUpdate(errorRestore.rollbackSession);
              setInput(errorRestore.typed);
              setComposerAttachment(errorRestore.attachment);
            }
          }
          return retry;
        },
        user_message: userMessage,
        client_turn_id: clientTurnId,
        locale: chatLocale,
        signal: ac.signal,
        attachment: attachWire,
        profile: profileBundle.profile,
        base_analysis: profileBundle.base_analysis,
        claimed_stored_profile_id: profileBundle.resolved_profile_id,
        onPersonalAnalysisEvent,
        releaseOnPrimary: true,
        onAnalysisSettled: () => {
          clearTimeout(readingDeadline);
          const id=primaryAssistant;
          if (id) void analysisWrites.finally(()=>setAwaitingReading(old=>old===id ? null : old));
        },
        onWaitStatus: ({stage}: {stage:string}) => {
          if (ac.signal.aborted || gen !== sendGenerationRef.current ||
              sessionRef.current.session_id !== baseSession.session_id || !chatWaitActiveRef.current) return;
          const line = chatMilestone(stage,locale);
          if (line) setLiveReasoningSummary(line);
        },
      } as const;
      resetReasoningSummaryStream();
      let authoritative;
      const onPrimaryComplete = (
        success: Awaited<ReturnType<typeof submitAuthoritativeChatTurn>>,
      ) => {
        // DI21-D Lifecycle A: unlock compose on SSE complete — do not wait for analysis.
        // DI21-D-FU1: never apply a stale turn's Primary snapshot after gen advanced.
        if (ac.signal.aborted) return;
        if (gen !== sendGenerationRef.current) return;
        // The first checkpoint is created by acceptCandidate, not at send.
        journalTurn = hasCheckpoint(success.session.session_id);
        const earlySession = preserveClientUnlockStatus(baseSession, success.session);
        if (journalTurn) {
          if (sessionRef.current.session_id !== earlySession.session_id) return;
          const assistant = earlySession.messages.at(-1);
          primaryAssistant = assistant?.role === "assistant"
            ? assistant.client_id ?? assistant.timestamp : undefined;
          if (primaryAssistant && earlySession.dilemma_analysis?.assistant===primaryAssistant) {
            setAwaitingReading(primaryAssistant);
            // Only the auxiliary stream remains after the primary receipt.
            readingDeadline=setTimeout(()=>ac.abort(),300000);
          }
          // The old reader now owns only its analysis. A later Stop must
          // only target the current, not-yet-committed primary.
          if (sendAbortRef.current === ac) sendAbortRef.current = null;
          turnInFlightRef.current = false;
          activeTurnKeyRef.current = null;
          endChatWait();
          awaitingActivityDismissRef.current = false;
          skipActivityRenderReadyRef.current = true;
          flushSync(() => {
            if(failedIntakePair(earlySession)) recoveredPreview.current=null;
            setRetryReady(null);
            setCheckingRetry(null);
            sessionRef.current = earlySession;
            onSessionUpdate(earlySession);
            setSending(false);
            setSlotActivity(null);
            setSlotActivityFading(false);
            setThinkingLiveLine(null);
            setLiveReasoningSummary(null);
            setTypewritingMessageId(null);
          });
          return;
        }
        onSessionUpdate(earlySession);
        const activityForReveal = resolveActivityForSend(baseSession);
        if (!willRunDegradedDelivery(earlySession)) {
          revealReplyFromActivity(activityForReveal, {
            messages: earlySession.messages,
          });
        }
        turnInFlightRef.current = false;
        if (activeTurnKeyRef.current === turnKey) activeTurnKeyRef.current = null;
        setSending(false);
        endChatWait();
        if (!awaitingActivityDismissRef.current) {
          setSlotActivity(null);
          setSlotActivityFading(false);
          setThinkingLiveLine(null);
        }
        void mirrorAuthoritativeSessionLocally(earlySession).catch(() => undefined);
      };
      try {
        authoritative = await submitAuthoritativeChatTurn({
          session: baseSession,
          expected_revision: expectedRevision,
          ...chatTurnInput,
          onPrimaryComplete,
        });
      } catch (authErr) {
        if(retryAssistant) throw authErr;
        if (
          !(authErr instanceof ClientSessionAuthorityError) ||
          !isRecoverableSessionAuthorityCode(authErr.body.code, {
            recoverable: authErr.body.recoverable,
          })
        ) {
          throw authErr;
        }

        // Keep the optimistic user bubble + Pass unlock visible during retry.
        flushSync(() => {
          setPaintPendingUser({ id: clientTurnId, content: userMessage });
        });

        if (authErr.body.code === "server_persistence_unavailable") {
          // Redis Lua script timeout — same revision, do not wipe the transcript.
          await sleep(150);
          if (ac.signal.aborted || gen !== sendGenerationRef.current) return;
          resetReasoningSummaryStream();
          authoritative = await submitAuthoritativeChatTurn({
            session: baseSession,
            expected_revision: expectedRevision,
            ...chatTurnInput,
            onPrimaryComplete,
          });
        } else {
          // Local welcome/unlock saves used to CAS-bump session_revision while the
          // server stayed at 0 → "stale session revision: client N, server 0".
          // Resync to server revision and retry the same turn once.
          const serverRevHint =
            typeof authErr.body.current_revision === "number" &&
            Number.isFinite(authErr.body.current_revision)
              ? authErr.body.current_revision
              : null;
          // Load the in-memory turn, not IndexedDB. A privacy shell (or an
          // older local row) has no profile binding; the payload was loaded
          // from this turn and must be retried with that same binding.
          const restored = await restoreAuthoritativeSessionFromClient({
            sessionId: baseSession.session_id,
            loadLocal: async () => baseSession,
            saveLocal: async (s) => {
              await mirrorAuthoritativeSessionLocally(s);
            },
          });
          const restoredRevision =
            typeof restored.revision === "number" && Number.isFinite(restored.revision)
              ? restored.revision
              : null;
          const retryRevision = serverRevHint ?? restoredRevision ?? 0;
          const retrySession = withOptimisticUserTurn(
            preserveClientUnlockStatus(
              baseSession,
              adoptServerRevisionForChatRetry(
                baseSession,
                retryRevision,
                restored.session?.expires_at ?? restored.expires_at,
              ),
            ),
            userMessage,
            clientTurnId,
          );
          onSessionUpdate(retrySession);
          await savePOJUSessionLocalMirror(retrySession).catch(() => undefined);
          resetReasoningSummaryStream();
          authoritative = await submitAuthoritativeChatTurn({
            session: retrySession,
            expected_revision: retryRevision,
            ...chatTurnInput,
            onPrimaryComplete,
          });
        }
      }
      // DI21-D-FU1: after Task B drain, never re-apply this turn's authoritative
      // session once gen advanced (N+1 owns the live Session). Primary Session
      // commit already happened in onPrimaryComplete for this generation.
      if (
        !shouldApplyAuthoritativeSessionAfterSseDrain({
          aborted: ac.signal.aborted,
          turnGeneration: gen,
          currentGeneration: sendGenerationRef.current,
        })
      ) {
        return;
      }

      // Mirror only the CAS-committed snapshot — never mutate fields locally first.
      // Keep Pass unlock if the server snapshot still says preview.
      // Same generation only: safe to re-apply this turn's authoritative.session
      // (includes soft-infra / degraded paths that need the drained payload).
      let toPersist = preserveClientUnlockStatus(baseSession, authoritative.session);
      setSessionRows((prev) =>
        prev.map((x) =>
          x.session_id === toPersist.session_id
            ? { ...x, original_question: toPersist.original_question }
            : x,
        ),
      );

      const lastAssistantPreview = [...toPersist.messages]
        .reverse()
        .find((m) => m.role === "assistant" && !m.is_rejected);
      const softInfraFailure =
        !journalTurn && Boolean(errorRestore) &&
        Boolean(lastAssistantPreview) &&
        (lastAssistantPreview?.meta?.kind === "infra_busy" ||
          lastAssistantPreview?.meta?.kind === "generation_empty" ||
          lastAssistantPreview?.meta?.kind === "generation_incomplete" ||
          lastAssistantPreview?.meta?.understanding_generation_failed === true ||
          (typeof lastAssistantPreview?.content === "string" &&
            isPojuFailurePlaceholderMessage(lastAssistantPreview.content)));

      if (softInfraFailure && errorRestore && silentRetryCountRef.current < MAX_SILENT_INFRA_RETRIES) {
        silentRetryCountRef.current += 1;
        console.warn(
          `[poju] soft infra failure ? silent retry ${silentRetryCountRef.current}/${MAX_SILENT_INFRA_RETRIES}`,
        );
        // Keep the optimistic user bubble; drop the failure placeholder until retries exhaust.
        onSessionUpdate({
          ...errorRestore.rollbackSession,
          messages: [
            ...errorRestore.rollbackSession.messages,
            buildOptimisticUserMessage(userMessage),
          ],
        });
        pendingSilentRetryRef.current = {
          rollbackSession: errorRestore.rollbackSession,
          userMessage,
          errorRestore,
        };
        return;
      }

      if (softInfraFailure && errorRestore) {
        infraRetryContextRef.current = { ...errorRestore, userMessage };
      }

      const activityForReveal = resolveActivityForSend(baseSession);
      if (!primaryAssistant) onSessionUpdate(toPersist);
      const runDegraded = willRunDegradedDelivery(toPersist);
      if (runDegraded) {
        skipActivityRenderReadyRef.current = true;
      } else {
        // Reply is ready: bubble + stream immediately; drop the spinner row.
        if (!primaryAssistant) revealReplyFromActivity(activityForReveal, { messages: toPersist.messages });
      }
      syncDebugStateLedger(toPersist);
      // Adopt the committed server snapshot into the local mirror (exact revisions).
      toPersist = journalTurn
        ? await mirrorVerifiedCheckpoint(toPersist,mirrorAuthoritativeSessionLocally)
        : await mirrorAuthoritativeSessionLocally(toPersist);
      if (gen !== sendGenerationRef.current || sessionRef.current.session_id !== toPersist.session_id) return;
      onSessionUpdate(toPersist);
      // DI21-E F19 — authoritative snapshot must not wipe local analysis; re-merge index.
      void remergePersonalFeatureUiAfterAuthoritativeSession({
        session_id: toPersist.session_id,
      })
        .then((index) => {
          if (gen !== sendGenerationRef.current) return;
          setPersonalFeatureByMessageId(index);
        })
        .catch(() => undefined);
      if (toPersist.main_delivery_done && !baseSession.main_delivery_done) {
        setSituationNotice(t("final_delivery_done"));
        notifyPivotDeliveryVaultItem(toPersist.session_id);
      }

      const lastAssistant = [...toPersist.messages]
        .reverse()
        .find((m) => m.role === "assistant" && !m.is_rejected);
      attachCompletedReasoningSummary(
        lastAssistant?.client_id ?? lastAssistant?.timestamp,
      );
      if (lastAssistant?.meta?.should_show_new_session_button) {
        setShowOffTopicAction(true);
        setDriftReason(lastAssistant.meta.drift_reason ?? "");
      } else {
        setShowOffTopicAction(false);
        setDriftReason("");
      }
      if (runDegraded) {
        setPipelineBusy(true);
        setSlotActivity("degraded_delivering");
        try {
          let finalSession = await runDegradedDeliveryPipeline(
            toPersist,
            processLocale(toPersist),
          );
          if (finalSession.main_delivery_done && !finalSession.action_plan_archive_id) {
            const { trySaveDeliveryActionsToArchive } = await import("@/lib/archive/archive-service");
            finalSession = await trySaveDeliveryActionsToArchive(
              finalSession,
              processLocale(finalSession),
            );
          }
          onSessionUpdate(finalSession);
          revealReplyFromActivity("degraded_delivering", { messages: finalSession.messages });
          syncDebugStateLedger(finalSession);
          await savePOJUSession(finalSession);
          if (finalSession.main_delivery_done) {
            notifyPivotDeliveryVaultItem(finalSession.session_id);
          }
          setSituationNotice(
            processLocale(finalSession).startsWith("zh")
              ? "?????????"
              : "Directional analysis is ready.",
          );
        } catch (e) {
          console.warn("[poju] Degraded delivery failed:", e);
          setSituationError(e instanceof Error ? e.message : String(e));
          setSlotActivity(null);
          setSlotActivityFading(false);
          setThinkingLiveLine(null);
          awaitingActivityDismissRef.current = false;
        } finally {
          setPipelineBusy(false);
        }
      }
    } catch (err) {
      if (gen === sendGenerationRef.current) endChatWait();
      if (!retryAssistant && err instanceof Error && err.name === "AbortError") return;
      if (retryAssistant || (err instanceof Error && err.message==="preview_reload_required")) {
        // A signed pending/newer turn takes precedence over any optimistic local echo.
        // Let the recovery effect verify its receipt; do not resubmit the user's text.
        if(gen!==sendGenerationRef.current || sessionRef.current.session_id!==baseSession.session_id) return;
        recoveredPreview.current=null;
        awaitingActivityDismissRef.current=false;
        setPaintPendingUser(null);
        if(errorRestore) {
          onSessionUpdate(errorRestore.rollbackSession);
          setInput(errorRestore.typed);
          setComposerAttachment(errorRestore.attachment);
        }
        await dialog.alert(processLocale(baseSession).startsWith("zh")
          ? "需要核对最新的保存记录。请勿重发，关闭提示后会尝试恢复。如果仍未显示，请保留本站数据，用同一账号刷新此页。"
          : "We need to verify the latest saved turn. Please don’t resend it. We’ll try to restore it when you close this message. If it’s still missing, keep this site’s data and refresh here with the same account.");
        return;
      }
      console.error("[poju] Send failed:", err);
      awaitingActivityDismissRef.current = false;
      skipActivityRenderReadyRef.current = false;
      setSlotActivity(null);
      setSlotActivityFading(false);
      setThinkingLiveLine(null);
      setLiveReasoningSummary(null);
      const isProviderQueue =
        err instanceof Error &&
        (err.name === "OpenRouterProviderQueueError" ||
          err.message === "openrouter_provider_queue");

      if (isProviderQueue && errorRestore) {
        if (silentRetryCountRef.current < MAX_SILENT_INFRA_RETRIES) {
          silentRetryCountRef.current += 1;
          console.warn(
            `[poju] provider queue ? silent retry ${silentRetryCountRef.current}/${MAX_SILENT_INFRA_RETRIES}`,
          );
          // Keep optimistic user visible across silent retries.
          flushSync(() => {
            setPaintPendingUser({
              id:
                [...sessionRef.current.messages]
                  .reverse()
                  .find((m) => m.role === "user" && m.content.trim() === userMessage.trim())
                  ?.client_id ?? safeRandomUUID(),
              content: userMessage,
            });
          });
          pendingSilentRetryRef.current = {
            rollbackSession: errorRestore.rollbackSession,
            userMessage,
            errorRestore,
          };
          return;
        }
        await persistInfraBusyTurn(errorRestore, userMessage);
        return;
      }

      // Connection / authority failures: keep the user bubble in the transcript.
      // Rolling back made the send look like it never happened until a later reply.
      if (errorRestore) {
        setPaintPendingUser(null);
        const kept = withOptimisticUserTurn(
          preserveClientUnlockStatus(
            sessionRef.current,
            errorRestore.rollbackSession,
          ),
          userMessage,
          [...sessionRef.current.messages]
            .reverse()
            .find((m) => m.role === "user" && m.content.trim() === userMessage.trim())
            ?.client_id ??
            safeRandomUUID(),
        );
        onSessionUpdate(kept);
        await savePOJUSessionLocalMirror(kept).catch(() => undefined);
      }

      const authorityCode =
        err instanceof ClientSessionAuthorityError
          ? err.body.code
          : err instanceof Error && typeof (err as Error & { code?: string }).code === "string"
            ? (err as Error & { code?: string }).code
            : null;
      console.error("[poju] Send failed detail:", {
        name: err instanceof Error ? err.name : typeof err,
        message: err instanceof Error ? err.message : String(err),
        authorityCode,
      });
      await dialog.alert(
        isProviderQueue ? t("dialog_provider_queue") : t("dialog_connection_error"),
      );
    } finally {
      const pendingSilent = pendingSilentRetryRef.current;
      if (pendingSilent) {
        pendingSilentRetryRef.current = null;
        void (async () => {
          await sleep(PROVIDER_QUEUE_SILENT_RETRY_MS);
          if (sendGenerationRef.current !== gen) return;
          const withUser: POJUSessionState = {
            ...pendingSilent.rollbackSession,
            messages: [
              ...pendingSilent.rollbackSession.messages,
              buildOptimisticUserMessage(pendingSilent.userMessage),
            ],
          };
          onSessionUpdate(withUser);
          await runUserTurn(
            withUser,
            pendingSilent.userMessage,
            pendingSilent.errorRestore,
          );
        })();
      }
      if (sendAbortRef.current === ac) sendAbortRef.current = null;
      if (gen === sendGenerationRef.current) {
        // Still the live turn — clear flight/sending for this generation.
        turnInFlightRef.current = false;
        if (activeTurnKeyRef.current === turnKey) activeTurnKeyRef.current = null;
        setSending(false);
        if (!awaitingActivityDismissRef.current) {
          setSlotActivity(null);
          setSlotActivityFading(false);
          setThinkingLiveLine(null);
        }
        // A silent retry starts its own wait state.
        if (!pendingSilent) {
          endChatWait();
        }
      } else {
        // Stale Lifecycle B drain after N+1 started — do not clear N+1 flight flags.
        if (activeTurnKeyRef.current === turnKey) activeTurnKeyRef.current = null;
      }
    }
  }

  async function handleDeliveryRegenerateClick() {
    if (sending || turnInFlightRef.current || segment2JobId || segment2PipelineLock) return;
    const baseSession = sessionRef.current;
    if (!canStartDeliveryRegenerate(baseSession, { ignorePending: true })) {
      return;
    }

    deliveryAbortRef.current?.abort();
    const ac = new AbortController();
    deliveryAbortRef.current = ac;
    deliveryLivePollOwnedRef.current = true;

    turnInFlightRef.current = true;
    const gen = ++sendGenerationRef.current;
    setSending(true);
    setSlotActivity("delivering");
    setThinkingLiveLine(null);
    setGenerationStopped(false);
    awaitingActivityDismissRef.current = true;

    try {
      setStreamedDeliveryMarkdown(null);


      setDeliveryRitual("shelf");
      setDeliveryInterruptedJobId(null);
      setDeliveryInterruptReason(null);
      setDeliveryNetworkIssue(false);
      setSlotActivity(null);
      setSlotActivityFading(false);
      setThinkingLiveLine(null);
      awaitingActivityDismissRef.current = false;
      const next = await startDeliveryRegenerate({
        session: baseSession,
        locale: processLocale(baseSession),
        force: true,
        signal: ac.signal,
        onAwaitingPersisted: (awaiting) => {
          onSessionUpdate(awaiting);
          syncDebugStateLedger(awaiting);
        },
        onStreamProgress: (hint, md, meta) => {
          if (gen !== sendGenerationRef.current) return;
          clearDeliveryInterruptIfJobLive(meta?.job_status);
          if (hint) setThinkingLiveLine(hint);
          setDeliveryWaitingNext(Boolean(meta?.waiting_next));
          if (md.trim()) {
            setStreamedDeliveryMarkdown(md);
            scrollChatToBottom("smooth");
          }
        },
        onNetworkIssue: onDeliveryNetworkIssue,
      });
      if (gen !== sendGenerationRef.current) return;
      setStreamedDeliveryMarkdown(null);
      setDeliveryRitual("shelf");
      setDeliveryWaitingNext(false);
      setDeliveryNetworkIssue(false);

      onSessionUpdate(next);
      syncDebugStateLedger(next);
      await savePOJUSession(next);
      skipActivityRenderReadyRef.current = false;
      scrollChatToBottom("smooth");
    } catch (err) {
      console.error("[poju] delivery regenerate failed:", err);
      setDeliveryWaitingNext(false);
      const cancelMsg = err instanceof Error ? err.message : String(err ?? "");
      if (cancelMsg === "DELIVERY_USER_CANCELLED" || ac.signal.aborted) {
        setDeliveryRitual("idle");
        setDeliveryNetworkIssue(false);
        setStreamedDeliveryMarkdown(null);
        setDeliveryInterruptedJobId(null);
        setDeliveryInterruptReason(null);
        return;
      }
      deliveryLivePollOwnedRef.current = false;
      if (isFinalDeliveryInterruptedError(err)) {
        applyDeliveryInterruptedPause(err.job_id, err.streamed_markdown, err.message);
        return;
      }
      // Keep any pages already on the shelf; arm Continue instead of restarting from page 1.
      const pendingId =
        sessionRef.current.pending_delivery_job_id?.trim() ||
        streamedDeliveryMarkdownRef.current?.trim();
      if (pendingId && sessionRef.current.pending_delivery_job_id?.trim()) {
        applyDeliveryInterruptedPause(
          sessionRef.current.pending_delivery_job_id,
          streamedDeliveryMarkdownRef.current,
        );
        return;
      }
      if (streamedDeliveryMarkdownRef.current?.trim()) {
        setDeliveryRitual("shelf");
        setDeliveryNetworkIssue(false);
        await dialog.alert(
          locale.startsWith("zh")
            ? "????????????????????????????????"
            : "Delivery paused. Pages already written are kept ? tap Continue to resume.",
        );
        return;
      }
      setDeliveryRitual("idle");
      setDeliveryNetworkIssue(false);
      setStreamedDeliveryMarkdown(null);
      setDeliveryInterruptedJobId(null);
      setDeliveryInterruptReason(null);
      // Clear stuck awaiting marker so the retry button stays available.
      const cleared: POJUSessionState = {
        ...sessionRef.current,
        pending_delivery_job_id: null,
      };
      onSessionUpdate(cleared);
      await savePOJUSession(cleared).catch(() => undefined);
      const detail = err instanceof Error ? err.message.trim() : String(err ?? "");
      // Prefer server STOP reason over generic "connection error" (job often failed mid-stage).
      const looksLikeDeliveryStop =
        detail.startsWith("STOP at ") ||
        detail.includes("delivery_") ||
        detail.includes("[stage=") ||
        detail.includes("final delivery");
      await dialog.alert(
        looksLikeDeliveryStop && detail
          ? detail.slice(0, 400)
          : detail && !/failed to fetch|networkerror|load failed/i.test(detail)
            ? detail.slice(0, 400)
            : t("dialog_connection_error"),
      );
    } finally {
      if (deliveryAbortRef.current === ac) deliveryAbortRef.current = null;
      deliveryLivePollOwnedRef.current = false;
      turnInFlightRef.current = false;
      if (gen === sendGenerationRef.current) {
        setSending(false);
        awaitingActivityDismissRef.current = false;
        setSlotActivity(null);
        setSlotActivityFading(false);
        setThinkingLiveLine(null);
      }
    }
  }

  async function handleStopDelivery() {
    if (deliveryStopBusy) return;
    const pendingRaw = sessionRef.current.pending_delivery_job_id?.trim() || "";
    const jobId = isUsableFinalDeliveryJobId(pendingRaw)
      ? pendingRaw
      : deliveryInterruptedJobId?.trim() || "";

    setDeliveryStopBusy(true);
    try {
      deliveryAbortRef.current?.abort();
      deliveryAbortRef.current = null;
      deliveryLivePollOwnedRef.current = false;
      sendGenerationRef.current += 1;
      turnInFlightRef.current = false;
      setSending(false);
      setFinalBusy(false);
      setDeliveryContinueBusy(false);
      setSlotActivity(null);
      setSlotActivityFading(false);
      setThinkingLiveLine(null);
      awaitingActivityDismissRef.current = false;
      setDeliveryWaitingNext(false);
      setDeliveryNetworkIssue(false);
      setDeliveryInterruptedJobId(null);
      setDeliveryInterruptReason(null);
      setDeliveryRitual("idle");
      setStreamedDeliveryMarkdown(null);

      if (jobId) {
        await cancelFinalDeliveryJob({
          job_id: jobId,
          session_id: sessionRef.current.session_id,
        });
      }

      const cleared: POJUSessionState = {
        ...sessionRef.current,
        pending_delivery_job_id: null,
      };
      onSessionUpdate(cleared);
      await savePOJUSession(cleared).catch(() => undefined);
      syncDebugStateLedger(cleared);
    } finally {
      setDeliveryStopBusy(false);
    }
  }

  const onInfraBusyRetry = useCallback(() => {
    const ctx = infraRetryContextRef.current;
    if (!ctx || turnInFlightRef.current || sending) return;
    silentRetryCountRef.current = 0;
    const withUser: POJUSessionState = {
      ...ctx.rollbackSession,
      messages: [...ctx.rollbackSession.messages, buildOptimisticUserMessage(ctx.userMessage)],
    };
    onSessionUpdate(withUser);
    void runUserTurn(withUser, ctx.userMessage, {
      rollbackSession: ctx.rollbackSession,
      typed: ctx.typed,
      attachment: ctx.attachment,
    });
  }, [sending, onSessionUpdate]);

  async function applyPreviewUnlock(via: "payment" | "code", baseOverride?: POJUSessionState) {
    const base = baseOverride ?? sessionRef.current;
    const profileId = base.selected_stored_profile_id?.trim();

    const pendingQ = base.pending_question?.trim();
    // Always clear paywall once Pass was spent ? never leave the gate up.
    const unlocked: POJUSessionState = {
      ...base,
      unlock_status: "unlocked",
      unlock_via: via,
      original_question: pendingQ || base.original_question,
      messages: base.messages.filter((m) => m.meta?.kind !== "paywall"),
    };
    onSessionUpdate(unlocked);
    await savePOJUSessionLocalMirror(unlocked);

    if (!profileId) {
      console.warn("[poju] preview unlock: Pass spent but no stored profile ? paywall cleared");
      return;
    }

    if (layout === "workspace-opening" && workspacePrepare) {
      markReleasePendingQuestion(base.session_id);
      workspacePrepare.startUnlockRitual();
      return;
    }

    router.push(`/poju/session/${base.session_id}/preparing?unlock=1`);
  }

  async function handlePreviewUnlock(via: "payment" | "code") {
    if (unlockBusy) return;
    setUnlockBusy(true);
    try {
      await applyPreviewUnlock(via);
    } catch (e) {
      console.error("[poju] preview unlock failed:", e);
      await dialog.alert(t("dialog_connection_error"));
    } finally {
      setUnlockBusy(false);
    }
  }

  /** Post-purchase auto-spend: always finish UI unlock (Pass already deducted). */
  useEffect(() => {
    const onAuto = (ev: Event) => {
      const detail = (ev as CustomEvent<PassAutoUnlockedDetail>).detail;
      if (!detail || detail.product !== "pivot") return;
      if (detail.refId !== session.session_id) return;
      setPassBuyOpen(false);
      setPassGateOpen(false);
      setFinalError(null);
      const cur = sessionRef.current;
      if (cur.unlock_status === "unlocked" && !hasPaywallMessage(cur)) return;
      void handlePreviewUnlock("payment");
    };
    window.addEventListener(PASS_AUTO_UNLOCKED_EVENT, onAuto);
    return () => window.removeEventListener(PASS_AUTO_UNLOCKED_EVENT, onAuto);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- session id + paywall gate only
  }, [session.session_id]);

  /** Late mount after checkout: sticky completed unlock (event may have already fired). */
  useEffect(() => {
    const completed = takeCompletedPaywallUnlockIfMatch({
      product: "pivot",
      refId: session.session_id,
      description: passUsageTopicFromQuestion(
        session.pending_question ?? session.original_question,
      ),
    });
    if (!completed) return;
    setPassBuyOpen(false);
    setPassGateOpen(false);
    setFinalError(null);
    const cur = sessionRef.current;
    if (cur.unlock_status === "unlocked" && !hasPaywallMessage(cur)) return;
    void handlePreviewUnlock("payment");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.session_id]);

  async function handlePojuSend(text: string) {
    if (composerLocked && !expired) return;
    if (expired) return;
    stopVoiceInput();
    const typed = text.trim();
    if ((!typed && !composerAttachment) || sending) return;
    // Capture before clear — wait-copy selection needs the supplement cue.
    gateSupplementAtSendRef.current = gateSupplementPrompt;
    setGateSupplementPrompt(false);
    silentRetryCountRef.current = 0;
    const attachNote = buildAttachmentNote(composerAttachment);
    const userMessage = typed || attachNote;
    const baseSession = consumeReplyOptionsOnSession(sessionRef.current);

    const rejected = tryHandleRuleRejection(baseSession, userMessage, processLocale(baseSession));
    if (rejected) {
      setInput("");
      setComposerAttachment(null);
      onSessionUpdate(rejected);
      await savePOJUSession(rejected);
      return;
    }

    const savedComposerAttachment = composerAttachment;
    const uiLocale = parseAppLocale(locale);
    const langSwitch = classifyLanguageSwitchRequest(userMessage);

    // Out-of-range language: notice only — keep website language, skip LLM.
    if (langSwitch.kind === "unsupported") {
      const nowIso = new Date().toISOString();
      const clientId = safeRandomUUID();
      flushSync(() => {
        setInput("");
        setComposerAttachment(null);
        setPaintPendingUser({ id: clientId, content: userMessage });
      });
      await yieldToBrowserPaint();
      const notice: POJUMessage = {
        role: "assistant",
        content: pivotChatCopy(uiLocale).unsupported_language_notice,
        timestamp: new Date().toISOString(),
        client_id: safeRandomUUID(),
        meta: { kind: "unsupported_language_notice" },
      };
      const withNotice: POJUSessionState = {
        ...baseSession,
        messages: [
          ...baseSession.messages,
          {
            role: "user",
            content: userMessage,
            timestamp: nowIso,
            client_id: clientId,
          },
          notice,
        ],
        locked_output_locale: uiLocale,
        last_interaction_at: notice.timestamp,
      };
      onSessionUpdate(withNotice);
      await savePOJUSession(withNotice);
      scrollChatToBottom("smooth");
      return;
    }

    // In-range language: stay on this chat URL, hard-refresh into the new locale, resume turn.
    // Never soft-nav through workspace idle home — same pattern as the language switcher.
    if (langSwitch.kind === "supported" && langSwitch.locale !== uiLocale) {
      const nowIso = new Date().toISOString();
      const clientId = safeRandomUUID();
      const sid = baseSession.session_id;
      setInput("");
      setComposerAttachment(null);
      const withUser: POJUSessionState = {
        ...baseSession,
        messages: [
          ...baseSession.messages,
          {
            role: "user",
            content: userMessage,
            timestamp: nowIso,
            client_id: clientId,
            meta: savedComposerAttachment
              ? {
                  attachment_preview: {
                    name: savedComposerAttachment.name,
                    kind: savedComposerAttachment.kind,
                    mime: savedComposerAttachment.mime,
                    data_url:
                      savedComposerAttachment.kind === "image"
                        ? savedComposerAttachment.data_url
                        : undefined,
                  },
                }
              : undefined,
          },
        ],
        locked_output_locale: langSwitch.locale,
      };
      writePendingLangSwitch({
        sessionId: sid,
        message: userMessage,
        targetLocale: langSwitch.locale,
        attachment: savedComposerAttachment
          ? {
              name: savedComposerAttachment.name,
              kind: savedComposerAttachment.kind,
              mime: savedComposerAttachment.mime,
              data_url: savedComposerAttachment.data_url,
            }
          : null,
      });
      writeStoredUiLocale(langSwitch.locale);
      writeLastPojuWorkspaceSessionId(sid);
      onSessionUpdate(withUser);
      // Persist before reload so hydrate opens the same chat with the user turn intact.
      await savePOJUSession(withUser).catch(() => undefined);
      window.location.assign(buildChatLocaleSwitchHref(langSwitch.locale, sid));
      return;
    }

    if (isPreviewSession(baseSession)) {
      const topic = topicFromFirstUserMessage(userMessage);
      const nowIso = new Date().toISOString();
      const clientId = safeRandomUUID();
      // Paint-first: local bubble only (cheap). Do NOT flushSync(session) ?
      // that rebuilds energy-matrix messageSlots and freezes the send click.
      flushSync(() => {
        setInput("");
        setComposerAttachment(null);
        setPaintPendingUser({ id: clientId, content: userMessage });
      });
      await yieldToBrowserPaint();

      const optimisticUser: POJUMessage = {
        role: "user",
        content: userMessage,
        timestamp: nowIso,
        client_id: clientId,
        meta: savedComposerAttachment
          ? {
              attachment_preview: {
                name: savedComposerAttachment.name,
                kind: savedComposerAttachment.kind,
                mime: savedComposerAttachment.mime,
                data_url:
                  savedComposerAttachment.kind === "image"
                    ? savedComposerAttachment.data_url
                    : undefined,
              },
            }
          : undefined,
      };
      const withPending: POJUSessionState = {
        ...baseSession,
        pending_question: userMessage,
        original_question:
          isDefaultNewSessionTitle(baseSession.original_question) && topic
            ? topic
            : baseSession.original_question,
        messages: [...baseSession.messages, optimisticUser],
        locked_output_locale: parseAppLocale(locale),
      };
      // Session write after paint — keep authority revision (no local CAS bump).
      onSessionUpdate(withPending);
      void savePOJUSessionLocalMirror(withPending).catch(() => undefined);
      if (isDefaultNewSessionTitle(baseSession.original_question) && topic) {
        setSessionRows((prev) =>
          prev.map((x) =>
            x.session_id === baseSession.session_id ? { ...x, original_question: topic } : x,
          ),
        );
      }

      // Has Pass ? gate modal unlock. No Pass ? same gate ? buy/subscribe.
      setPassGatePhase("working");
      setPassGateOpen(true);
      setUnlockBusy(true);
      const gateStartedAt = Date.now();
      try {
        const spend = await unlockWithPass({
          product: "pivot",
          refId: baseSession.session_id,
          description: passUsageTopicFromQuestion(userMessage),
        });
        const spinLeft = passGateMinSpinMs() - (Date.now() - gateStartedAt);
        if (spinLeft > 0) {
          await new Promise<void>((r) => window.setTimeout(r, spinLeft));
        }

        if (spend.ok) {
          // Soft unlock (enforce off / no admin) must not pretend a Pass was spent.
          const softUnlock =
            spend.reason === "enforce_off" || spend.reason === "admin_unconfigured";
          const realSpend =
            !spend.already_entitled && !softUnlock;
          if (realSpend) {
            dispatchPassSpendToast({ amount: 1, locale: processLocale(withPending) });
          }
          // Real spend: hold success copy long enough to read. Soft/already-entitled: no fake deduct.
          flushSync(() => {
            if (realSpend) setPassGatePhase("success");
            setSlotActivity(resolveActivityForSend(withPending));
            setSlotActivityFading(false);
            setThinkingLiveLine(null);
            setPendingActivityPlacement("trailing");
          });
          await yieldToBrowserPaint();
          if (realSpend) {
            await new Promise<void>((r) =>
              window.setTimeout(r, passGateSuccessHoldMs()),
            );
          }
          setPassGateOpen(false);
          await applyPreviewUnlock("payment", withPending);
          return;
        }

        if (spend.error === "insufficient_balance") {
          setPassGatePhase("need_pass");
        } else {
          setPassGateOpen(false);
        }

        const messages = [...withPending.messages];
        if (!hasPaywallMessage(withPending)) {
          messages.push(createPaywallMessage());
        }
        const withPaywall: POJUSessionState = { ...withPending, messages };
        onSessionUpdate(withPaywall);
        await savePOJUSessionLocalMirror(withPaywall);
      } catch (e) {
        console.error("[poju] preview pass check failed:", e);
        setPassGateOpen(false);
        const messages = [...withPending.messages];
        if (!hasPaywallMessage(withPending)) {
          messages.push(createPaywallMessage());
        }
        const withPaywall: POJUSessionState = { ...withPending, messages };
        onSessionUpdate(withPaywall);
        await savePOJUSessionLocalMirror(withPaywall);
      } finally {
        setUnlockBusy(false);
      }
      return;
    }

    const nowIso = new Date().toISOString();
    const clientId = safeRandomUUID();
    // Paint-first local bubble before heavy session+LLM path.
    flushSync(() => {
      setInput("");
      setComposerAttachment(null);
      setPaintPendingUser({ id: clientId, content: userMessage });
    });
    await yieldToBrowserPaint();

    const optimisticUser: POJUMessage = {
      role: "user",
      content: userMessage,
      timestamp: nowIso,
      client_id: clientId,
      meta: savedComposerAttachment
        ? {
            attachment_preview: {
              name: savedComposerAttachment.name,
              kind: savedComposerAttachment.kind,
              mime: savedComposerAttachment.mime,
              data_url:
                savedComposerAttachment.kind === "image"
                  ? savedComposerAttachment.data_url
                  : undefined,
            },
          }
        : undefined,
    };
    const withUser: POJUSessionState = {
      ...baseSession,
      messages: [...baseSession.messages, optimisticUser],
      locked_output_locale: parseAppLocale(locale),
    };
    // Optimistic paint only — do not bump local session_revision before the
    // server-authoritative CAS commit returns.
    onSessionUpdate(withUser);

    await runUserTurn(withUser, userMessage, {
      rollbackSession: baseSession,
      typed,
      attachment: savedComposerAttachment,
    });
  }

  async function handleRenameSession(targetSessionId: string, newTitle: string) {
    const value = newTitle.trim();
    if (!value) return;

    // Rename commits only through Session CAS (savePOJUSession / confirm wrapper)
    // so plaintext index + encrypted blob stay consistent — no direct Core/Dexie blob write.
    const state = await loadPOJUSession(targetSessionId);
    if (!state) return;
    // loadPOJUSession already applied DC restore authority.
    const next = { ...state, original_question: value };
    if (targetSessionId === sessionRef.current.session_id) {
      // C1: confirm UI memory only after unified CAS core persist succeeds.
      await confirmSessionAfterCorePersist(next, onSessionUpdate);
    } else {
      // Phase 3 S1 — no direct Core/Dexie blob write; same CAS path via savePOJUSession.
      await savePOJUSession(next);
    }
    setSessionRows((prev) =>
      prev.map((x) => (x.session_id === targetSessionId ? { ...x, original_question: value } : x)),
    );
  }

  async function handleDeleteSession(targetSessionId: string) {
    await getPojuDb().pojuSessionRecords.delete(targetSessionId);
    setSessionRows((prev) => prev.filter((x) => x.session_id !== targetSessionId));
    if (targetSessionId === sessionRef.current.session_id) {
      router.push("/poju");
    }
  }

  const agentPhase = session.agent_v2?.current_phase;
  const attachmentsUnlocked =
    Boolean(session.agent_v2?.attachments_unlocked) ||
    Boolean(agentPhase && agentPhase !== "opening");

  async function ingestComposerFiles(files: File[]) {
    if (!attachmentsUnlocked) {
      await dialog.alert(attachmentClientErrorMessage("attach_locked", locale));
      return;
    }
    const file = files[0];
    if (!file) return;
    try {
      const att = await fileToComposerAttachment(file);
      setComposerAttachment(att);
    } catch (e) {
      const code = e instanceof Error ? e.message : "unsupported_type";
      await dialog.alert(attachmentClientErrorMessage(code, locale));
    }
  }

  function handleAttachPick(kind: "image" | "document" | "pdf") {
    if (!attachmentsUnlocked) {
      void dialog.alert(attachmentClientErrorMessage("attach_locked", locale));
      return;
    }
    const mobile = isLikelyMobileClient();
    const inputEl =
      kind === "image" ? fileRef.current : kind === "document" ? documentFileRef.current : pdfFileRef.current;
    if (inputEl) {
      inputEl.accept = acceptForAttachKind(kind, mobile);
      inputEl.click();
    }
  }

  async function handleCreateNewSession() {
    if (creatingSession) return;
    setCreatingSession(true);
    try {
      const returnUrl = typeof window !== "undefined" ? `${window.location.origin}/${locale}/poju/payment-success` : `/${locale}/poju/payment-success`;
      const payRes = await fetch("/api/payments/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ product: "poju", locale, return_url: returnUrl }),
      });
      const payData = (await payRes.json().catch(() => ({}))) as { order_id?: string };
      const orderId = payData.order_id ?? `mockpoju_${Date.now()}`;
      const pendingProfile = readPendingStoredProfileId();
      const newSessionId = await createPOJUSession({
        payment_id: orderId,
        original_question: DEFAULT_NEW_SESSION_TITLE,
        selected_stored_profile_id: pendingProfile,
      });
      clearPendingStoredProfileId();
      router.push(`/poju/session/${newSessionId}`);
    } catch (err) {
      console.error("[poju] create session failed", err);
      await dialog.alert(t("dialog_create_session_error"));
    } finally {
      setCreatingSession(false);
    }
  }

  /** Segment2 only: wait for ?? Layer1 (existing deep_reckoning UI covers the wait). */
  async function waitLayer1ForSegment2(profileId: string): Promise<boolean> {
    try {
      const ok = await waitForLayer1(profileId, { timeoutMs: 300_000 });
      if (!ok) return false;
      const cur = sessionRef.current;
      if (cur.agent_v2) {
        const withAnalysis = {
          ...cur,
          agent_v2: { ...cur.agent_v2, has_base_analysis: true, selected_profile_id: profileId },
        };
        onSessionUpdate(withAnalysis);
        await savePOJUSession(withAnalysis);
      }
      return true;
    } catch (e) {
      console.warn("[poju] Layer1 not ready for segment2:", e);
      return false;
    }
  }

  function agentPhaseKey(): string {
    const phase = session.agent_v2?.current_phase;
    if (!phase) return "agent_phase_opening";
    const map: Record<string, string> = {
      opening: "agent_phase_opening",
      greeting: "agent_phase_opening",
      awaiting_profile: "agent_phase_collecting",
      collecting_context: "agent_phase_collecting",
      awaiting_understanding_confirm: "agent_phase_confirm",
      awaiting_confirmation: "agent_phase_confirm",
      delivered: "agent_phase_delivered",
      tracking: "agent_phase_tracking",
    };
    return map[phase] ?? "agent_phase_collecting";
  }

  async function handleDeliveryConfirmGateClick(action: "confirmed" | "wants_to_add") {
    if (sending || turnInFlightRef.current || segment2JobId || synthesisJobId || pipelineBusy) return;
    const baseSession = sessionRef.current;
    if (baseSession.agent_v2?.current_phase !== "awaiting_confirmation") return;

    if (action === "wants_to_add") {
      const next = applyDeliveryConfirmationSupplement(baseSession, sessionLang);
      onSessionUpdate(next);
      syncDebugStateLedger(next);
      await savePOJUSession(next);
      setGateSupplementPrompt(true);
      scrollChatToBottom("smooth");
      return;
    }

    const userLabel = deliveryConfirmButtonLabel(sessionLang);
    const withUser: POJUSessionState = {
      ...baseSession,
      messages: [...baseSession.messages, buildOptimisticUserMessage(userLabel)],
    };
    onSessionUpdate(withUser);
    setInput("");
    setGateSupplementPrompt(false);
    scrollChatToBottom("smooth");

    turnInFlightRef.current = true;
    const gen = ++sendGenerationRef.current;
    setSending(true);
    setSlotActivity("delivering");
    setThinkingLiveLine(null);
    setGenerationStopped(false);
    awaitingActivityDismissRef.current = true;

    try {
      setStreamedDeliveryMarkdown(null);
      setDeliveryWaitingNext(false);
      // Phase 4: open delivery book template immediately ? synthesis/delivery fill pages behind it.
      setDeliveryRitual("shelf");
      setDeliveryInterruptedJobId(null);
      setDeliveryInterruptReason(null);
      setDeliveryNetworkIssue(false);

      const started = await startSynthesisAfterGateConfirm({
        session: withUser,
        locale: processLocale(withUser),
        userAlreadyAppended: true,
        onStreamProgress: (hint, md, meta) => {
          if (gen !== sendGenerationRef.current) return;
          if (hint) setThinkingLiveLine(hint);
          setDeliveryWaitingNext(Boolean(meta?.waiting_next));
          if (md.trim()) {
            setStreamedDeliveryMarkdown(md);
            scrollChatToBottom("smooth");
          }
        },
        onNetworkIssue: onDeliveryNetworkIssue,
      });
      if (gen !== sendGenerationRef.current) return;

      onSessionUpdate(started.session);
      syncDebugStateLedger(started.session);
      await savePOJUSession(started.session);

      if (started.already_complete) {
        setSynthesisJobId(null);
        setStreamedDeliveryMarkdown(null);
        setDeliveryRitual("shelf");
        setDeliveryWaitingNext(false);
        setDeliveryNetworkIssue(false);
        if (started.session.main_delivery_done) {
          setSituationNotice(t("final_delivery_done"));
          notifyPivotDeliveryVaultItem(started.session.session_id);
        }
        setSending(false);
        setSlotActivity(null);
        setSlotActivityFading(false);
        setThinkingLiveLine(null);
        awaitingActivityDismissRef.current = false;
        scrollChatToBottom("smooth");
        return;
      }

      if (!started.job_id) {
        setDeliveryRitual("idle");
        setSending(false);
        setSlotActivity(null);
        setSlotActivityFading(false);
        setThinkingLiveLine(null);
        awaitingActivityDismissRef.current = false;
        return;
      }

      console.info("[synthesis] job created (ui)", { job_id: started.job_id });
      setSynthesisJobId(started.job_id);
      setThinkingLiveLine(null);
      // Keep sending/activity until SynthesisPreparing onComplete/onError.
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn("[poju] delivery confirm gate ? synthesis failed:", e);
      if (gen !== sendGenerationRef.current) return;
      setDeliveryWaitingNext(false);
      const afterSynth: POJUSessionState | undefined =
        e &&
        typeof e === "object" &&
        "session_after_synthesis" in e &&
        (e as { session_after_synthesis?: POJUSessionState }).session_after_synthesis
          ? (e as { session_after_synthesis: POJUSessionState }).session_after_synthesis
          : undefined;
      if (afterSynth) {
        onSessionUpdate(afterSynth);
        syncDebugStateLedger(afterSynth);
        await savePOJUSession(afterSynth).catch(() => undefined);
      }
      if (isFinalDeliveryInterruptedError(e)) {
        applyDeliveryInterruptedPause(e.job_id, e.streamed_markdown, e.message);
        setSlotActivity(null);
        setSlotActivityFading(false);
        setThinkingLiveLine(null);
        awaitingActivityDismissRef.current = false;
        setSending(false);
        return;
      }
      const pendingAfter =
        afterSynth?.pending_delivery_job_id?.trim() ||
        sessionRef.current.pending_delivery_job_id?.trim() ||
        "";
      if (pendingAfter && (e as { streamed_markdown?: string }).streamed_markdown?.trim()) {
        applyDeliveryInterruptedPause(
          pendingAfter,
          (e as { streamed_markdown?: string }).streamed_markdown,
        );
        setSlotActivity(null);
        setSlotActivityFading(false);
        setThinkingLiveLine(null);
        awaitingActivityDismissRef.current = false;
        setSending(false);
        return;
      }
      if (pendingAfter && streamedDeliveryMarkdownRef.current?.trim()) {
        applyDeliveryInterruptedPause(pendingAfter, streamedDeliveryMarkdownRef.current);
        setSlotActivity(null);
        setSlotActivityFading(false);
        setThinkingLiveLine(null);
        awaitingActivityDismissRef.current = false;
        setSending(false);
        return;
      }
      setDeliveryRitual("idle");
      setDeliveryNetworkIssue(false);
      setStreamedDeliveryMarkdown(null);
      setDeliveryInterruptedJobId(null);
      setDeliveryInterruptReason(null);
      setSynthesisJobId(null);
      if (!afterSynth) {
        onSessionUpdate(baseSession);
        await savePOJUSession(baseSession).catch(() => undefined);
      }
      await dialog.alert(
        msg === "PASS_REQUIRED" || msg === "PASS_LOGIN_REQUIRED"
          ? pivotChatCopy(processLocale(baseSession)).pass_required_for_deliverable
          : pivotChatCopy(processLocale(baseSession)).summary_or_deliverable_failed,
      );
      setSlotActivity(null);
      setSlotActivityFading(false);
      setThinkingLiveLine(null);
      setStreamedDeliveryMarkdown(null);
      awaitingActivityDismissRef.current = false;
      setSending(false);
    } finally {
      turnInFlightRef.current = false;
    }
  }

  async function adoptInlineAgenda(
    created: Awaited<ReturnType<typeof createSegment2AgendaJob>>,
    sessionForRef?: POJUSessionState,
  ): Promise<boolean> {
    if (!isAgendaInlineComplete(created)) return false;
    if (sessionForRef) sessionRef.current = sessionForRef;
    setSegment2StageBoth("agenda");
    await handleSegment2JobComplete(agendaInlineToPollResult(created));
    return true;
  }

  async function adoptInlineAgendaRetry(
    retried: Awaited<ReturnType<typeof enqueueSegment2AgendaAutoRetry>>,
  ): Promise<boolean> {
    if (!retried.ok || !("already_complete" in retried) || !retried.already_complete) return false;
    sessionRef.current = retried.session;
    setSegment2StageBoth("agenda");
    await handleSegment2JobComplete(agendaInlineToPollResult(retried.inline));
    return true;
  }


  /**
   * S9-R1 production entry — topic N/A confirm chip.
   * Appends bound user turn + CAS-writes topic_applicability_evals.
   * Decline/skip chips must not call this.
   */
  async function handleTopicApplicabilityConfirmClick(offer: {
    rule_id: string;
    control_id: string;
    target_dir_id: string;
    confirm_label: string;
  }) {
    if (sending || turnInFlightRef.current) return;
    const baseSession = sessionRef.current;
    const turnId = safeRandomUUID();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    try {
      const result = await confirmTopicApplicabilityEvalFromUiClick(
        baseSession.session_id,
        {
          operation_id: "topic_na_confirm_" + turnId,
          eval_id: "te_" + turnId,
          rule_id: offer.rule_id,
          control_id: offer.control_id,
          confirmation_turn_id: turnId,
          confirmation_content: offer.confirm_label,
          expires_at: expiresAt,
          not_applicable: true,
        },
      );
      const next = result.state;
      onSessionUpdate(next);
      syncDebugStateLedger(next);
      await savePOJUSession(next);
    } catch (e) {
      console.warn("[poju] topic applicability confirm failed:", e);
    }
  }

  async function handleUnderstandingGateClick(action: "confirmed" | "wants_to_add") {
    if (sending || turnInFlightRef.current || segment2JobId) return;
    const baseSession = sessionRef.current;
    if (baseSession.agent_v2?.current_phase !== "awaiting_understanding_confirm") return;

    if (action === "wants_to_add") {
      const next = applyUnderstandingGateSupplement(baseSession);
      onSessionUpdate(next);
      syncDebugStateLedger(next);
      await savePOJUSession(next);
      setGateSupplementPrompt(true);
      return;
    }

    const userLabel = understandingGateConfirmButtonLabel(sessionLang);
    const withUser: POJUSessionState = {
      ...baseSession,
      messages: [...baseSession.messages, buildOptimisticUserMessage(userLabel)],
    };
    onSessionUpdate(withUser);
    setInput("");
    setGateSupplementPrompt(false);
    scrollChatToBottom("smooth");

    turnInFlightRef.current = true;
    const gen = ++sendGenerationRef.current;
    setSending(true);
    setSlotActivity("deep_reckoning");
    setThinkingLiveLine(null);
    setPendingActivityPlacement("trailing");
    setGenerationStopped(false);
    awaitingActivityDismissRef.current = true;
    skipActivityRenderReadyRef.current = true;

    try {
      const profileId = baseSession.selected_stored_profile_id?.trim();
      if (profileId && resolveSessionHasProfile(baseSession)) {
        const ready = await waitLayer1ForSegment2(profileId);
        if (!ready) {
          onSessionUpdate(baseSession);
          console.warn("[poju] Layer1 not ready for segment2 ? silent return");
          return;
        }
      }

      const started = await startSegment2AfterGateConfirm({
        session: withUser,
        locale: processLocale(withUser),
        userAlreadyAppended: true,
      });
      if (gen !== sendGenerationRef.current) return;

      onSessionUpdate(started.session);
      syncDebugStateLedger(started.session);
      await savePOJUSession(started.session);

      if (started.already_complete || !started.job_id) {
        const core = started.session.agent_v2?.breakthrough_core;
        if (started.already_complete && core && !started.session.agent_v2?.agenda_generated) {
          armSegment2PipelineLock();
          setSegment2StageBoth("agenda");
          setThinkingLiveLine(segment2AgendaPreparingHint(locale));
          const created = await createSegment2AgendaJob({
            session: started.session,
            locale: processLocale(started.session),
            breakthrough_core: core,
          });
          if (await adoptInlineAgenda(created, started.session)) return;
          if (!created.ok) {
            const retried = await enqueueSegment2AgendaAutoRetry({
              session: started.session,
              locale: processLocale(started.session),
              error: created.error,
            });
            if (await adoptInlineAgendaRetry(retried)) return;
            if (retried.ok && "job_id" in retried) {
              onSessionUpdate(retried.session);
              await savePOJUSession(retried.session);
              setSegment2JobId(retried.job_id);
              return;
            }
            const failed = finalizeSegment2AgendaBridgeFailure({
              session: retried.session,
              locale: processLocale(retried.session),
              error: ("error" in retried ? retried.error : undefined) || created.error,
            });
            unlockSegment2Pipeline();
            onSessionUpdate(failed);
            await savePOJUSession(failed);
            setSending(false);
            return;
          }
          await persistPendingSegment2Job(created.job_id, "agenda");
          setSegment2JobId(created.job_id);
          return;
        }
        setSending(false);
        revealReplyFromActivity("deep_reckoning", { messages: started.session.messages });
        return;
      }

      // Fix 5 ? only poll this create's job_id (never reuse a stale id).
      armSegment2PipelineLock();
      setSegment2StageBoth("report");
      setSegment2JobId(null);
      console.info("[segment2] job created (ui)", { job_id: started.job_id });
      // started.session already carries pending_segment2_* from control.
      setSegment2JobId(started.job_id);
      setThinkingLiveLine(segment2ReportPreparingLabel(locale));
      // Keep sending/activity until prepare onComplete/onError.
    } catch (err) {
      console.error("[poju] understanding gate confirm failed:", err);
      onSessionUpdate(baseSession);
      await dialog.alert(t("dialog_connection_error"));
      setSending(false);
      setSlotActivity(null);
      setSlotActivityFading(false);
      setThinkingLiveLine(null);
    } finally {
      turnInFlightRef.current = false;
    }
  }

  function clearSegment2LockTimer() {
    if (segment2LockTimerRef.current != null) {
      window.clearTimeout(segment2LockTimerRef.current);
      segment2LockTimerRef.current = null;
    }
  }

  function unlockSegment2Pipeline() {
    clearSegment2LockTimer();
    setSegment2PipelineLock(false);
    setSegment2JobId(null);
    setSegment2StageBoth(null);
  }

  function armSegment2PipelineLock() {
    clearSegment2LockTimer();
    setSegment2PipelineLock(true);
    segment2LockTimerRef.current = window.setTimeout(() => {
      console.warn("[segment2] hard unlock timer fired");
      setSegment2PipelineLock(false);
      setSegment2JobId(null);
      setSegment2StageBoth(null);
    }, SEGMENT2_INPUT_LOCK_HARD_MS);
  }

  async function persistPendingSegment2Job(job_id: string, stage: "report" | "agenda") {
    const next = withPendingSegment2Job(sessionRef.current, job_id, stage);
    onSessionUpdate(next);
    await savePOJUSession(next);
  }

  /**
   * DI2 sessions must never carry legacy Segment-2 resume markers or spine bubbles.
   * A prior remount probe could have injected "### 你卡在哪里" into IndexedDB — strip on load.
   */
  const di2Segment2PurgeRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isDecisionIntakeV2Session(session)) return;
    if (hasCheckpoint(session.session_id) || di2Segment2PurgeRef.current === session.session_id) return;
    const pollutedMsgs = session.messages.some(
      (m) =>
        m.meta?.segment2_analysis ||
        m.meta?.segment2_bridge_question ||
        m.meta?.segment2_agenda_bridge_failed,
    );
    const pendingSeg = Boolean(session.pending_segment2_job_id?.trim());
    if (!pollutedMsgs && !pendingSeg) {
      di2Segment2PurgeRef.current = session.session_id;
      return;
    }
    di2Segment2PurgeRef.current = session.session_id;
    const cleanedMsgs = session.messages.filter(
      (m) =>
        !m.meta?.segment2_analysis &&
        !m.meta?.segment2_bridge_question &&
        !m.meta?.segment2_agenda_bridge_failed,
    );
    const next = clearPendingSegment2Job({
      ...session,
      messages: cleanedMsgs,
    });
    onSessionUpdate(next);
    void savePOJUSession(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot purge per session id
  }, [session.session_id, session.pending_segment2_job_id, session.messages]);

  /** Resume Segment-2 Call A/B poll after refresh / reopen (job id in local IndexedDB session). */
  useEffect(() => {
    // DI2 owns collecting via Adaptive Question — never resume legacy Segment-2 here.
    if (isDecisionIntakeV2Session(session) || ownsIntakeHistory(session) || hasCheckpoint(session.session_id)) return;
    const pending = session.pending_segment2_job_id?.trim() || "";
    const stage = session.pending_segment2_stage;
    if (!pending || (stage !== "report" && stage !== "agenda")) return;
    const key = `${session.session_id}:${pending}:${stage}`;
    if (segment2ResumeKeyRef.current === key) return;
    if (segment2JobId === pending && segment2StageRef.current === stage) {
      segment2ResumeKeyRef.current = key;
      return;
    }
    segment2ResumeKeyRef.current = key;
    console.info("[segment2] resume pending job after remount", { job_id: pending, stage });
    armSegment2PipelineLock();
    setSegment2StageBoth(stage);
    setSegment2JobId(pending);
    setSending(true);
    setSlotActivity("deep_reckoning");
    setSlotActivityFading(false);
    setPendingActivityPlacement("trailing");
    awaitingActivityDismissRef.current = true;
    skipActivityRenderReadyRef.current = true;
    // Wait chrome follows website UI locale (not locked session/output language).
    setThinkingLiveLine(
      stage === "agenda"
        ? segment2AgendaPreparingHint(locale)
        : segment2ReportPreparingLabel(locale),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- remount from persisted pending only
  }, [session.session_id, session.pending_segment2_job_id, session.pending_segment2_stage]);

  /**
   * Soft KV probe when pending id was lost (older builds / crashed before save)
   * but session still looks mid Call A/B. create POST resumes latest running job.
   */
  const segment2KvProbeRef = useRef(false);
  useEffect(() => {
    if (segment2KvProbeRef.current) return;
    if (segment2JobId) return;
    if (session.pending_segment2_job_id?.trim()) return;
    // DI2 collecting_context is healthy without breakthrough_core — do not treat as stuck Call A.
    if (isDecisionIntakeV2Session(session) || ownsIntakeHistory(session) || hasCheckpoint(session.session_id)) return;
    const agent = session.agent_v2;
    if (!agent || agent.current_phase !== "collecting_context") return;

    const hasAnalysis = session.messages.some(
      (m) => m.role === "assistant" && m.meta?.segment2_analysis,
    );
    const hasBridge = session.messages.some(
      (m) =>
        m.role === "assistant" &&
        (m.meta?.segment2_bridge_question || m.meta?.segment2_agenda_bridge_failed),
    );
    const stuckA =
      !agent.breakthrough_core && !agent.core_generation_failed && !hasAnalysis;
    const stuckB =
      Boolean(agent.breakthrough_core) &&
      !agent.agenda_generated &&
      hasAnalysis &&
      !hasBridge;
    if (!stuckA && !stuckB) return;
    segment2KvProbeRef.current = true;

    void (async () => {
      try {
        if (stuckA) {
          const q =
            agent.original_question?.trim() ||
            session.original_question?.trim() ||
            "";
          if (!q) return;
          console.info("[segment2] KV probe Call A (no pending id)", {
            session_id: session.session_id,
          });
          const created = await createSegment2XhighJob({
            session,
            locale: sessionLang,
            agent_v2: agent,
            original_question: q,
          });
          if (!created.ok || !created.job_id) return;
          if ("already_complete" in created && created.already_complete) {
            armSegment2PipelineLock();
            setSegment2StageBoth("report");
            setSending(true);
            setSlotActivity("deep_reckoning");
            await handleSegment2JobComplete({
              ok: true,
              job_id: created.job_id,
              breakthrough_core: created.breakthrough_core,
              investigation_agenda: created.investigation_agenda,
              model: created.model,
              tokens_used: created.tokens_used,
              llm_debug: created.llm_debug,
            });
            return;
          }
          const pending = withPendingSegment2Job(session, created.job_id, "report");
          onSessionUpdate(pending);
          await savePOJUSession(pending);
          armSegment2PipelineLock();
          setSegment2StageBoth("report");
          setSegment2JobId(created.job_id);
          setSending(true);
          setSlotActivity("deep_reckoning");
          setThinkingLiveLine(segment2ReportPreparingLabel(locale));
          return;
        }

        const core = agent.breakthrough_core;
        if (!core) return;
        console.info("[segment2] KV probe Call B (no pending id)", {
          session_id: session.session_id,
        });
        const created = await createSegment2AgendaJob({
          session,
          locale: sessionLang,
          breakthrough_core: core,
        });
        if (await adoptInlineAgenda(created, session)) return;
        if (!created.ok) return;
        await persistPendingSegment2Job(created.job_id, "agenda");
        armSegment2PipelineLock();
        setSegment2StageBoth("agenda");
        setSegment2JobId(created.job_id);
        setSending(true);
        setSlotActivity("deep_reckoning");
        setThinkingLiveLine(segment2AgendaPreparingHint(locale));
      } catch (e) {
        console.warn("[segment2] KV probe failed", e);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot stuck recovery
  }, [session.session_id, session.pending_segment2_job_id, segment2JobId]);

  async function handleSegment2JobComplete(
    result: Parameters<typeof applySegment2PollSuccess>[2],
  ) {
    const base = sessionRef.current;
    const lang = processLocale(base);
    // Prefer job id + ref + result shape ? stale stage alone used to treat Call B as Call A.
    const stage = segment2StageRef.current;
    const looksLikeB = segment2PollLooksLikeAgendaBridge(result);
    const sessionHasCore = Boolean(base.agent_v2?.breakthrough_core);
    const jobIsAgenda = result.job_id.startsWith("s2b_");
    const treatAsAgenda =
      stage === "agenda" ||
      jobIsAgenda ||
      (looksLikeB && sessionHasCore && stage !== "report");

    console.info("[segment2] job complete (ui)", {
      stage,
      treatAsAgenda,
      jobIsAgenda,
      looksLikeB,
      agenda_len: result.investigation_agenda?.length ?? 0,
      has_first_question: Boolean(
        result.first_question?.trim() || result.breakthrough_core?.first_question?.trim(),
      ),
      has_core: Boolean(result.breakthrough_core),
      agenda_generated: Boolean(base.agent_v2?.agenda_generated),
    });

    // Call B complete (or duplicate complete after success ? finalize is idempotent)
    if (treatAsAgenda) {
      let next = await finalizeSegment2AgendaBridgeSuccess({
        session: base,
        locale: lang,
        investigation_agenda: result.investigation_agenda ?? [],
        first_question:
          result.first_question ??
          result.breakthrough_core?.first_question ??
          "",
        options: result.options,
        model: result.model,
        tokens_used: result.tokens_used,
        llm_debug: result.llm_debug,
      });
      try {
        const { persistDcLifecycleChange } = await import(
          "@/lib/poju/decision-context/production-dc-lifecycle"
        );
        if (next.decision_context) {
          const p = await persistDcLifecycleChange(
            base,
            next,
            `dc_call_b:${base.session_id}:agenda_${result.investigation_agenda?.length ?? 0}`,
          );
          next = p.session;
        }
      } catch (e) {
        console.warn("[segment2] Call B DC persist failed (non-fatal)", e);
      }
      unlockSegment2Pipeline();
      skipActivityRenderReadyRef.current = false;
      // Arm typewriter before session paint ? await would flash full text first.
      const agendaMsg = [...next.messages].reverse().find(
        (m) => m.role === "assistant" && m.meta?.segment2_bridge_question,
      );
      if (agendaMsg?.content.trim() && next.messages.length > base.messages.length) {
        setTypewritingMessageId(agendaMsg.client_id ?? agendaMsg.timestamp);
      }
      onSessionUpdate(next);
      syncDebugStateLedger(next);
      setSending(false);
      setPendingActivityPlacement("trailing");
      setSlotActivity(null);
      setSlotActivityFading(false);
      setThinkingLiveLine(null);
      awaitingActivityDismissRef.current = false;
      // Do not scroll ? user may still be reading Call A; agenda lands below quietly.
      await savePOJUSession(next);
      return;
    }

    // Call A complete ? render report, typewriter it, keep lock, start Call B (trailing spinner)
    if (!result.breakthrough_core) {
      console.warn("[segment2] Call A complete missing breakthrough_core", { stage, looksLikeB });
      await handleSegment2JobError("Call A completed without breakthrough_core", "completed_without_core");
      return;
    }
    let next = applySegment2PollSuccess(base, lang, result);
    try {
      const { persistDcLifecycleChange } = await import(
        "@/lib/poju/decision-context/production-dc-lifecycle"
      );
      if (next.decision_context && result.breakthrough_core) {
        const p = await persistDcLifecycleChange(
          base,
          next,
          `dc_call_a:${base.session_id}:report`,
        );
        next = p.session;
      }
    } catch (e) {
      console.warn("[segment2] Call A DC persist failed (non-fatal)", e);
    }
    const reportMsg = [...next.messages].reverse().find((m) => m.role === "assistant");
    // Arm typewriter in the same paint as the bubble ? never full-text then retype.
    if (reportMsg?.content.trim()) {
      setTypewritingMessageId(reportMsg.client_id ?? reportMsg.timestamp);
    }
    onSessionUpdate(next);
    syncDebugStateLedger(next);
    scrollChatToBottom("smooth");
    await savePOJUSession(next);

    const core = next.agent_v2?.breakthrough_core;
    if (!core) {
      unlockSegment2Pipeline();
      skipActivityRenderReadyRef.current = false;
      setSending(false);
      setPendingActivityPlacement("trailing");
      clearSlotActivityWithFade();
      return;
    }

    setSegment2StageBoth("agenda");
    setPendingActivityPlacement("trailing");
    setSlotActivity("deep_reckoning");
    setSlotActivityFading(false);
    setThinkingLiveLine(segment2AgendaPreparingHint(locale));
    setSegment2JobId(null); // remount preparing on new id

    const created = await createSegment2AgendaJob({
      session: next,
      locale: processLocale(next),
      breakthrough_core: core,
    });
    if (await adoptInlineAgenda(created, next)) return;
    if (!created.ok) {
      const retried = await enqueueSegment2AgendaAutoRetry({
        session: next,
        locale: processLocale(next),
        error: created.error,
      });
      if (await adoptInlineAgendaRetry(retried)) return;
      if (retried.ok && "job_id" in retried) {
        onSessionUpdate(retried.session);
        syncDebugStateLedger(retried.session);
        await savePOJUSession(retried.session);
        setSegment2JobId(retried.job_id);
        return;
      }
      const failed = finalizeSegment2AgendaBridgeFailure({
        session: retried.session,
        locale: processLocale(retried.session),
        error: ("error" in retried ? retried.error : undefined) || created.error,
      });
      unlockSegment2Pipeline();
      skipActivityRenderReadyRef.current = false;
      onSessionUpdate(failed);
      syncDebugStateLedger(failed);
      await savePOJUSession(failed);
      setSending(false);
      setPendingActivityPlacement("trailing");
      setSlotActivity(null);
      setThinkingLiveLine(null);
      awaitingActivityDismissRef.current = false;
      return;
    }

    await persistPendingSegment2Job(created.job_id, "agenda");
    setSegment2JobId(created.job_id);
    // stay locked + sending until B finishes
  }

  async function handleSegment2JobError(error: string, reason?: string) {
    const stage = segment2StageRef.current;
    const jobId = segment2JobId;
    const treatAsAgenda =
      stage === "agenda" || Boolean(jobId?.startsWith("s2b_"));
    console.warn("[poju] segment2 job failed:", error, reason, { stage, jobId, treatAsAgenda });
    const base = sessionRef.current;
    const lang = processLocale(base);

    if (treatAsAgenda) {
      // Silent new 270s Call B invoke — user regenerate button only after budget spent.
      const retried = await enqueueSegment2AgendaAutoRetry({
        session: base,
        locale: lang,
        error,
      });
      if (await adoptInlineAgendaRetry(retried)) return;
      if (retried.ok && "job_id" in retried) {
        onSessionUpdate(retried.session);
        syncDebugStateLedger(retried.session);
        await savePOJUSession(retried.session);
        armSegment2PipelineLock();
        setSegment2StageBoth("agenda");
        setPendingActivityPlacement("trailing");
        setSlotActivity("deep_reckoning");
        setSlotActivityFading(false);
        setThinkingLiveLine(segment2AgendaPreparingHint(locale));
        setSending(true);
        setSegment2JobId(null);
        setSegment2JobId(retried.job_id);
        return;
      }

      const next = finalizeSegment2AgendaBridgeFailure({
        session: retried.session,
        locale: lang,
        error: ("error" in retried ? retried.error : undefined) || error,
      });
      unlockSegment2Pipeline();
      skipActivityRenderReadyRef.current = false;
      onSessionUpdate(next);
      syncDebugStateLedger(next);
      await savePOJUSession(next);
      setSending(false);
      setPendingActivityPlacement("trailing");
      setSlotActivity(null);
      setSlotActivityFading(false);
      setThinkingLiveLine(null);
      awaitingActivityDismissRef.current = false;
      return;
    }

    // Call A supply fail — silent new 270s invoke before painting failure bubble.
    const retriedA = await enqueueSegment2ReportAutoRetry({
      session: base,
      locale: lang,
      error,
    });
    if (retriedA.ok) {
      onSessionUpdate(retriedA.session);
      syncDebugStateLedger(retriedA.session);
      await savePOJUSession(retriedA.session);
      armSegment2PipelineLock();
      setSegment2StageBoth("report");
      setPendingActivityPlacement("trailing");
      setSlotActivity("deep_reckoning");
      setSlotActivityFading(false);
      setThinkingLiveLine(pivotChatCopy(locale).segment2_supply_retry);
      setSending(true);
      setSegment2JobId(null);
      setSegment2JobId(retriedA.job_id);
      return;
    }

    const next = finalizeSegment2JobFailure({
      session: retriedA.session,
      locale: lang,
      error: retriedA.error || error,
      reason,
    });
    unlockSegment2Pipeline();
    skipActivityRenderReadyRef.current = false;
    onSessionUpdate(next);
    syncDebugStateLedger(next);
    await savePOJUSession(next);
    setSending(false);
    setPendingActivityPlacement("trailing");
    setSlotActivity(null);
    setSlotActivityFading(false);
    setThinkingLiveLine(null);
    awaitingActivityDismissRef.current = false;
  }

  async function handleSynthesisJobComplete(result: {
    primary_path: import("@/lib/poju/agent-state").ModernActionFrame;
    backup_path: import("@/lib/poju/agent-state").ModernActionFrame;
    action_plan?: { primary?: string; backup?: string };
    model?: string;
    tokens_used?: number;
    llm_debug?: import("@/lib/llm/llm-debug").LLMCallDebug;
  }) {
    const base = sessionRef.current;
    const lang = processLocale(base);
    const gen = ++sendGenerationRef.current;
    console.info("[synthesis] job complete (ui) ? writeback + delivery", {
      job_id: synthesisJobId,
      has_primary: Boolean(result.primary_path?.direction),
      has_backup: Boolean(result.backup_path?.direction),
    });
    setSynthesisJobId(null);
    setStreamedDeliveryMarkdown(null);
    setDeliveryWaitingNext(false);
    // Phase-4: open the book template immediately (waiting skeletons). Synthesis is
    // already done ? keeping chat felt like "not wired" while the model wrote pages.
    setDeliveryRitual("shelf");
    setDeliveryInterruptedJobId(null);
      setDeliveryInterruptReason(null);
    setDeliveryNetworkIssue(false);
    setSlotActivity("delivering");
    setThinkingLiveLine(
      lang.startsWith("zh")
        ? "???????????"
        : "Generating your full breakthrough plan?",
    );
    awaitingActivityDismissRef.current = true;
    deliveryLivePollOwnedRef.current = true;

    try {
      const next = await finalizeSynthesisJobSuccess({
        session: base,
        locale: lang,
        primary_path: result.primary_path,
        backup_path: result.backup_path,
        action_plan: result.action_plan,
        model: result.model,
        tokens_used: result.tokens_used,
        llm_debug: result.llm_debug,
        onStreamProgress: (hint, md, meta) => {
          if (gen !== sendGenerationRef.current) return;
          clearDeliveryInterruptIfJobLive(meta?.job_status);
          if (hint) setThinkingLiveLine(hint);
          setDeliveryWaitingNext(Boolean(meta?.waiting_next));
          // Keep shelf open for empty ? progressive fill (already opened above).
          setDeliveryRitual("shelf");
          if (md.trim()) {
            setStreamedDeliveryMarkdown(md);
            scrollChatToBottom("smooth");
          }
          void meta?.preface_ready;
        },
        onNetworkIssue: onDeliveryNetworkIssue,
      });
      if (gen !== sendGenerationRef.current) return;
      setDeliveryRitual("shelf");
      setDeliveryWaitingNext(false);
      setDeliveryNetworkIssue(false);
      // Keep streamed md until session main_delivery is applied (avoids blank flash).
      onSessionUpdate(next);
      syncDebugStateLedger(next);
      await savePOJUSession(next);
      if (next.main_delivery?.full_text?.trim()) {
        setStreamedDeliveryMarkdown(null);
      }
      if (next.main_delivery_done) {
        setSituationNotice(t("final_delivery_done"));
        notifyPivotDeliveryVaultItem(next.session_id);
      }
      scrollChatToBottom("smooth");
    } catch (e) {
      console.warn("[poju] synthesis?delivery failed:", e);
      if (gen !== sendGenerationRef.current) return;
      setDeliveryWaitingNext(false);
      const afterSynth: POJUSessionState | undefined =
        e &&
        typeof e === "object" &&
        "session_after_synthesis" in e &&
        (e as { session_after_synthesis?: POJUSessionState }).session_after_synthesis
          ? (e as { session_after_synthesis: POJUSessionState }).session_after_synthesis
          : undefined;
      if (afterSynth) {
        onSessionUpdate(afterSynth);
        syncDebugStateLedger(afterSynth);
        await savePOJUSession(afterSynth).catch(() => undefined);
      }
      deliveryLivePollOwnedRef.current = false;
      if (isFinalDeliveryInterruptedError(e)) {
        applyDeliveryInterruptedPause(e.job_id, e.streamed_markdown, e.message);
        return;
      }
      const pendingSynth =
        afterSynth?.pending_delivery_job_id?.trim() ||
        sessionRef.current.pending_delivery_job_id?.trim() ||
        "";
      if (pendingSynth && streamedDeliveryMarkdownRef.current?.trim()) {
        applyDeliveryInterruptedPause(pendingSynth, streamedDeliveryMarkdownRef.current);
        return;
      }
      if (streamedDeliveryMarkdownRef.current?.trim()) {
        // Pages already visible ? keep the book; do not send user to full regenerate.
        setDeliveryRitual("shelf");
        setDeliveryNetworkIssue(false);
        return;
      }
      setDeliveryRitual("idle");
      setDeliveryNetworkIssue(false);
      setStreamedDeliveryMarkdown(null);
      setDeliveryInterruptedJobId(null);
      setDeliveryInterruptReason(null);
      if (!afterSynth) {
        const recovered = await finalizeSynthesisJobSuccess({
          session: sessionRef.current,
          locale: lang,
          primary_path: result.primary_path,
          backup_path: result.backup_path,
          action_plan: result.action_plan,
          model: result.model,
          tokens_used: result.tokens_used,
          llm_debug: result.llm_debug,
          start_delivery: false,
        });
        onSessionUpdate(recovered);
        await savePOJUSession(recovered).catch(() => undefined);
      }
      const detail = e instanceof Error ? e.message.trim() : String(e ?? "");
      const stopHint =
        detail.startsWith("STOP at ") || detail.includes("[stage=")
          ? `\n\n(${detail.slice(0, 220)})`
          : "";
      await dialog.alert(
        `${pivotChatCopy(lang).summary_done_deliverable_failed}${stopHint}`,
      );
    } finally {
      deliveryLivePollOwnedRef.current = false;
      if (gen === sendGenerationRef.current) {
        setSending(false);
        setPendingActivityPlacement("trailing");
        setSlotActivity(null);
        setSlotActivityFading(false);
        setThinkingLiveLine(null);
        awaitingActivityDismissRef.current = false;
      }
    }
  }

  async function handleSynthesisJobError(error: string, reason?: string) {
    console.warn("[poju] synthesis job failed:", error, reason, { jobId: synthesisJobId });
    const base = sessionRef.current;
    const lang = processLocale(base);
    const next = finalizeSynthesisJobFailure({
      session: base,
      locale: lang,
      error,
      reason,
    });
    setSynthesisJobId(null);
    onSessionUpdate(next);
    syncDebugStateLedger(next);
    await savePOJUSession(next);
    setSending(false);
    setPendingActivityPlacement("trailing");
    setSlotActivity(null);
    setSlotActivityFading(false);
    setThinkingLiveLine(null);
    awaitingActivityDismissRef.current = false;
  }

  async function handleRegenerateQuestionClick() {
    if (sending || turnInFlightRef.current || segment2JobId || segment2PipelineLock) return;
    const baseSession = sessionRef.current;
    if (!baseSession.agent_v2?.breakthrough_core) return;

    turnInFlightRef.current = true;
    setSending(true);
    setSlotActivity("deep_reckoning");
    setPendingActivityPlacement("trailing");
    skipActivityRenderReadyRef.current = true;
    setThinkingLiveLine(segment2AgendaPreparingHint(locale));
    try {
      const started = await startSegment2AgendaRegenerate({
        session: baseSession,
        locale: processLocale(baseSession),
      });
      onSessionUpdate(started.session);
      await savePOJUSession(started.session);
      if (!started.job_id) {
        setSending(false);
        skipActivityRenderReadyRef.current = false;
        setPendingActivityPlacement("trailing");
        setSlotActivity(null);
        setThinkingLiveLine(null);
        return;
      }
      armSegment2PipelineLock();
      setSegment2StageBoth("agenda");
      setSegment2JobId(started.job_id);
    } catch (err) {
      console.error("[poju] regenerate question failed:", err);
      unlockSegment2Pipeline();
      skipActivityRenderReadyRef.current = false;
      setSending(false);
      setPendingActivityPlacement("trailing");
      setSlotActivity(null);
      setThinkingLiveLine(null);
    } finally {
      turnInFlightRef.current = false;
    }
  }

  async function handleRegenerateAnalysisClick() {
    if (sending || turnInFlightRef.current || segment2JobId) return;
    const baseSession = sessionRef.current;
    if (baseSession.agent_v2?.current_phase !== "collecting_context") return;

    const userLabel = segment2RegenerateButtonLabel(processLocale(baseSession));
    const withUser: POJUSessionState = {
      ...baseSession,
      messages: [...baseSession.messages, buildOptimisticUserMessage(userLabel)],
    };
    onSessionUpdate(withUser);
    scrollChatToBottom("smooth");

    turnInFlightRef.current = true;
    const gen = ++sendGenerationRef.current;
    setSending(true);
    setSlotActivity("deep_reckoning");
    setThinkingLiveLine(null);
    setPendingActivityPlacement("trailing");
    setGenerationStopped(false);
    awaitingActivityDismissRef.current = true;
    skipActivityRenderReadyRef.current = true;

    try {
      const profileId = baseSession.selected_stored_profile_id?.trim();
      if (profileId && resolveSessionHasProfile(baseSession)) {
        const ready = await waitLayer1ForSegment2(profileId);
        if (!ready) {
          onSessionUpdate(baseSession);
          console.warn("[poju] Layer1 not ready for segment2 ? silent return");
          return;
        }
      }


      const started = await startSegment2Regenerate({
        session: withUser,
        locale: processLocale(withUser),
        userAlreadyAppended: true,
      });
      if (gen !== sendGenerationRef.current) return;

      onSessionUpdate(started.session);
      syncDebugStateLedger(started.session);
      await savePOJUSession(started.session);

      if (started.already_complete || !started.job_id) {
        const core = started.session.agent_v2?.breakthrough_core;
        if (started.already_complete && core && !started.session.agent_v2?.agenda_generated) {
          armSegment2PipelineLock();
          setSegment2StageBoth("agenda");
          setThinkingLiveLine(segment2AgendaPreparingHint(locale));
          const created = await createSegment2AgendaJob({
            session: started.session,
            locale: processLocale(started.session),
            breakthrough_core: core,
          });
          if (await adoptInlineAgenda(created, started.session)) return;
          if (!created.ok) {
            const retried = await enqueueSegment2AgendaAutoRetry({
              session: started.session,
              locale: processLocale(started.session),
              error: created.error,
            });
            if (await adoptInlineAgendaRetry(retried)) return;
            if (retried.ok && "job_id" in retried) {
              onSessionUpdate(retried.session);
              await savePOJUSession(retried.session);
              setSegment2JobId(retried.job_id);
              return;
            }
            const failed = finalizeSegment2AgendaBridgeFailure({
              session: retried.session,
              locale: processLocale(retried.session),
              error: ("error" in retried ? retried.error : undefined) || created.error,
            });
            unlockSegment2Pipeline();
            onSessionUpdate(failed);
            await savePOJUSession(failed);
            setSending(false);
            return;
          }
          await persistPendingSegment2Job(created.job_id, "agenda");
          setSegment2JobId(created.job_id);
          return;
        }
        skipActivityRenderReadyRef.current = false;
        setSending(false);
        return;
      }

      armSegment2PipelineLock();
      setSegment2StageBoth("report");
      setSegment2JobId(null);
      console.info("[segment2] job created (ui regenerate)", { job_id: started.job_id });
      setSegment2JobId(started.job_id);
      setThinkingLiveLine(segment2ReportPreparingLabel(locale));
    } catch (err) {
      console.error("[poju] segment-2 regenerate failed:", err);
      onSessionUpdate(baseSession);
      await dialog.alert(t("dialog_connection_error"));
      setSending(false);
    } finally {
      turnInFlightRef.current = false;
    }
  }

  async function handleRetryOpeningUnderstandingClick() {
    if (sending || turnInFlightRef.current) return;
    const baseSession = sessionRef.current;

    turnInFlightRef.current = true;
    const gen = ++sendGenerationRef.current;
    setSending(true);
    setSlotActivity("understanding");
    setThinkingLiveLine(null);
    setPendingActivityPlacement("trailing");
    setGenerationStopped(false);
    skipActivityRenderReadyRef.current = true;

    try {
      await yieldToBrowserPaint();
      if (gen !== sendGenerationRef.current) return;
      const updatedSession = await handleRetryOpeningUnderstanding({
        session: baseSession,
        locale: processLocale(baseSession),
      });
      if (gen !== sendGenerationRef.current) return;
      onSessionUpdate(updatedSession);
      revealReplyFromActivity("understanding", { messages: updatedSession.messages });
      syncDebugStateLedger(updatedSession);
      await savePOJUSession(updatedSession);
    } catch (err) {
      console.error("[poju] opening understanding retry failed:", err);
      await dialog.alert(t("dialog_connection_error"));
      setSlotActivity(null);
      setSlotActivityFading(false);
      setThinkingLiveLine(null);
      awaitingActivityDismissRef.current = false;
    } finally {
      turnInFlightRef.current = false;
      if (gen === sendGenerationRef.current) {
        setSending(false);
      }
    }
  }

  async function handleToolResponse(tool: ToolName, action: "accepted" | "declined") {
    const s = sessionRef.current;
    const next = recordUserResponse(s, tool, action);
    onSessionUpdate(next);
    await savePOJUSession(next);
  }

  async function handleActionUpdate(actionId: string, status: POJUAction["status"], feedback?: string) {
    const s = sessionRef.current;
    try {
      const finalSession = await handleUserActionUpdate({
        session: s,
        action_id: actionId,
        status,
        feedback,
        locale: processLocale(s),
      });
      onSessionUpdate(finalSession);
      await savePOJUSession(finalSession);
    } catch (err) {
      console.error("[poju] Action follow-up failed:", err);
    }
  }

  async function handleExtendSessionPayment(snooze: boolean) {
    setExpiryPaymentBusy(true);
    try {
      const ok = await redirectToPojuSessionPayment({
        action: "extend",
        sessionId: sessionRef.current.session_id,
        locale,
        snoozeReminder: snooze,
      });
      if (!ok) {
        await dialog.alert(t("dialog_payment_redirect_failed"));
        setExpiryPaymentBusy(false);
      }
    } catch {
      await dialog.alert(t("dialog_payment_redirect_failed"));
      setExpiryPaymentBusy(false);
    }
  }

  function handleExpiryDismiss({ snooze }: { snooze: boolean }) {
    if (snooze) setExpiryReminderSnoozed(sessionRef.current.session_id);
    setExpiryDialogOpen(false);
  }

  async function handleSituationAnalysis(force: boolean) {
    setSituationError(null);
    setSituationNotice(null);
    setFinalError(null);
    setSituationBusy(true);
    try {
      const out = await requestSituationAnalysis(sessionRef.current, processLocale(), { force });
      onSessionUpdate(out.session);
      await savePOJUSession(out.session);
      setSituationNotice(out.cache_hit ? t("situation_analysis_cache_hit") : t("situation_analysis_new"));
    } catch (e) {
      setSituationError(e instanceof Error ? e.message : String(e));
    } finally {
      setSituationBusy(false);
    }
  }

  async function handleFinalDelivery() {
    setFinalError(null);
    setSituationError(null);
    setFinalBusy(true);
    deliveryLivePollOwnedRef.current = true;
    deliveryAbortRef.current?.abort();
    const ac = new AbortController();
    deliveryAbortRef.current = ac;
    try {
      setStreamedDeliveryMarkdown(null);


      setDeliveryRitual("shelf");
      setDeliveryInterruptedJobId(null);
      setDeliveryInterruptReason(null);
      setDeliveryNetworkIssue(false);
      setSlotActivity(null);
      setSlotActivityFading(false);
      setThinkingLiveLine(null);
      let next = await runFinalDeliveryForSession(sessionRef.current, processLocale(), {
        signal: ac.signal,
        onStreamProgress: (hint, md, meta) => {
          clearDeliveryInterruptIfJobLive(meta?.job_status);
          if (hint) setThinkingLiveLine(hint);
          setDeliveryWaitingNext(Boolean(meta?.waiting_next));
          if (md.trim()) {
            setStreamedDeliveryMarkdown(md);
            scrollChatToBottom("smooth");
          }
        },
        onNetworkIssue: onDeliveryNetworkIssue,
      });
      setStreamedDeliveryMarkdown(null);
      setDeliveryRitual("shelf");
      setDeliveryWaitingNext(false);
      setDeliveryNetworkIssue(false);

      const { trySaveDeliveryActionsToArchive } = await import("@/lib/archive/archive-service");
      next = await trySaveDeliveryActionsToArchive(next, processLocale(next));
      onSessionUpdate(next);
      await savePOJUSession(next);
      setSituationNotice(t("final_delivery_done"));
    } catch (e) {
      setDeliveryWaitingNext(false);
      const msg = e instanceof Error ? e.message : String(e);
      if (msg === "DELIVERY_USER_CANCELLED" || ac.signal.aborted) {
        setDeliveryRitual("idle");
        setDeliveryNetworkIssue(false);
        setStreamedDeliveryMarkdown(null);
        setDeliveryInterruptedJobId(null);
        setDeliveryInterruptReason(null);
        return;
      }
      deliveryLivePollOwnedRef.current = false;
      if (isFinalDeliveryInterruptedError(e)) {
        applyDeliveryInterruptedPause(e.job_id, e.streamed_markdown, e.message);
        return;
      }
      const pendingFinal = sessionRef.current.pending_delivery_job_id?.trim() || "";
      if (pendingFinal && streamedDeliveryMarkdownRef.current?.trim()) {
        applyDeliveryInterruptedPause(pendingFinal, streamedDeliveryMarkdownRef.current);
        return;
      }
      setDeliveryRitual("idle");
      setDeliveryNetworkIssue(false);
      setStreamedDeliveryMarkdown(null);
      setDeliveryInterruptedJobId(null);
      setDeliveryInterruptReason(null);
      if (msg === "PASS_REQUIRED" || msg === "PASS_LOGIN_REQUIRED") {
        setFinalError(pivotChatCopy(processLocale()).pass_required_for_deliverable);
        setPassBuyOpen(true);
      } else {
        setFinalError(msg);
      }
    } finally {
      if (deliveryAbortRef.current === ac) deliveryAbortRef.current = null;
      deliveryLivePollOwnedRef.current = false;
      setFinalBusy(false);
    }
  }

  async function handleContinueInterruptedDelivery() {
    if (deliveryContinueBusy || !deliveryInterruptedJobId) return;
    const jobId = deliveryInterruptedJobId;
    setDeliveryContinueBusy(true);
    deliveryLivePollOwnedRef.current = true;
    setDeliveryInterruptedJobId(null);
      setDeliveryInterruptReason(null);
    setDeliveryWaitingNext(true);
    setDeliveryRitual("shelf");
    setDeliveryNetworkIssue(false);
    setThinkingLiveLine(t("delivery_interrupted_continuing"));
    setSending(true);
    const gen = ++sendGenerationRef.current;
    deliveryAbortRef.current?.abort();
    const ac = new AbortController();
    deliveryAbortRef.current = ac;
    try {
      const next = await continueInterruptedFinalDeliveryForSession(sessionRef.current, processLocale(), {
        job_id: jobId,
        signal: ac.signal,
        onStreamProgress: (hint, md, meta) => {
          if (gen !== sendGenerationRef.current) return;
          clearDeliveryInterruptIfJobLive(meta?.job_status);
          if (hint) setThinkingLiveLine(hint);
          setDeliveryWaitingNext(Boolean(meta?.waiting_next));
          if (md.trim()) {

            setStreamedDeliveryMarkdown(md);
            scrollChatToBottom("smooth");
          }
        },
        onNetworkIssue: onDeliveryNetworkIssue,
      });
      if (gen !== sendGenerationRef.current) return;
      setStreamedDeliveryMarkdown(null);
      setDeliveryRitual("shelf");
      setDeliveryWaitingNext(false);
      setDeliveryInterruptedJobId(null);
      setDeliveryInterruptReason(null);
      setDeliveryNetworkIssue(false);
      onSessionUpdate(next);
      syncDebugStateLedger(next);
      await savePOJUSession(next);
      if (next.main_delivery_done) {
        setSituationNotice(t("final_delivery_done"));
        notifyPivotDeliveryVaultItem(next.session_id);
      }
      scrollChatToBottom("smooth");
    } catch (e) {
      if (gen !== sendGenerationRef.current) return;
      setDeliveryWaitingNext(false);
      const msg = e instanceof Error ? e.message : String(e);
      if (msg === "DELIVERY_USER_CANCELLED" || ac.signal.aborted) {
        setDeliveryRitual("idle");
        setDeliveryNetworkIssue(false);
        setStreamedDeliveryMarkdown(null);
        setDeliveryInterruptedJobId(null);
        setDeliveryInterruptReason(null);
        return;
      }
      // Release ownership before stamping pause so applyDeliveryInterruptedPause runs.
      deliveryLivePollOwnedRef.current = false;
      if (isFinalDeliveryInterruptedError(e)) {
        applyDeliveryInterruptedPause(e.job_id, e.streamed_markdown, e.message);
        return;
      }
      setDeliveryInterruptedJobId(jobId);
      setDeliveryRitual("shelf");
      await dialog.alert(
        e instanceof Error && e.message.trim()
          ? e.message.slice(0, 400)
          : t("dialog_connection_error"),
      );
    } finally {
      if (deliveryAbortRef.current === ac) deliveryAbortRef.current = null;
      deliveryLivePollOwnedRef.current = false;
      if (gen === sendGenerationRef.current) {
        setSending(false);
        setDeliveryContinueBusy(false);
        setThinkingLiveLine(null);
      }
    }
  }

  async function handleEndSession() {
    if (!(await dialog.confirm(t("end_confirm")))) return;
    const sid = sessionRef.current.session_id;
    setEnding(true);
    try {
      await markPOJUV4SessionResolved(sid);
      router.push("/poju");
    } finally {
      setEnding(false);
    }
  }

  const newSessionLabel = t("session_list_new");

  const pojuSessions = sessionRows.map((row) => {
    const isCurrent = row.session_id === session.session_id;
    const firstUserMessage = isCurrent
      ? session.messages.find((m) => m.role === "user" && !m.is_rejected)?.content
      : undefined;
    return {
      id: row.session_id,
      title: resolveSessionListTopic(
        {
          original_question: isCurrent ? session.original_question : row.original_question,
          pending_question: isCurrent ? session.pending_question : undefined,
          first_user_message: firstUserMessage,
        },
        newSessionLabel,
      ),
      updatedAt: row.last_interaction_at.toISOString(),
      meta: formatSessionListDateTime(row.created_at, locale),
    };
  });

  const prepareShelfOpenRequest = workspacePrepare?.deliveryShelfOpenRequest ?? 0;

  const deliveryShelfNode = useMemo(() => {
    // SoT16: center = chat only; decision report opens via vault auto-open + liveDelivery.
    return null;
  }, []);

  const lastRenderedAssistant = [...visibleMessages]
    .reverse()
    .find(
      (m) =>
        m.role === "assistant" &&
        !m.is_rejected &&
        !isEnergyMatrixMessage(m) &&
        !isWelcomeHeroMessage(m),
    );
  const currentCorrectionWarningRendered =
    lastRenderedAssistant?.meta?.m1_outcome === "intake_warned";
  const showIntakeBanner = Boolean(
    intakeProtection &&
      (intakeSessionBlocked ||
        intakeContinueReady ||
        (intakeProtection.status === "warned" && !currentCorrectionWarningRendered)),
  );
  const showUnderstandingDock = !di2ReportSurfaceActive;
  // Fixed welcome stays in scrollHeader; Decision Understanding is per user turn
  // (messageAfterUser) so transcript order is welcome → user → box → assistant.
  const scrollHeaderNode = (
    <div
      className={
        hasUserMessage
          ? "pchat__welcome-pin pchat__welcome-pin--compact"
          : "pchat__welcome-pin"
      }
    >
      {session.matrix_payload ? (
        <MatrixNarrativeReply payload={session.matrix_payload} locale={locale} />
      ) : (
        <FixedEasternOsWelcome locale={locale} />
      )}
    </div>
  );
  const reviewActive = !sending && !!localCurrent && hasCompleteReview(session) && previewDone !== session.session_id;
  const reviewControls = reviewActive && localCurrent ? (
    <div className="flex flex-col items-center gap-1 px-2 pb-2" aria-live="polite">
      {localCurrent.status === "ready" && localCurrent.action ? (
          <button type="button" disabled={composerLocked} className="mt-1 rounded-full bg-emerald-900 px-5 py-3 text-white"
            onClick={async () => {
              if (turnInFlightRef.current || !localCurrent.action || sessionRef.current.session_revision !== localCurrent.revision) return;
              turnInFlightRef.current = true;
              setLocalGate({...localCurrent,status:"busy"});
              try {
                const result = await previewReviewAction(session,localCurrent.action);
                if(result.ok && result.schema) setPreviewDone(session.session_id);
                setLocalGate({...localCurrent,action:null,status:result.ok && result.schema ? "done" : "failed"});
              } catch {
                setLocalGate({...localCurrent,action:null,status:"failed"});
              } finally { turnInFlightRef.current = false; }
            }}>{reviewText("confirm")}</button>
      ) : null}
      <small role="status">{localCurrent.status === "done" ? handoffDone :
        reviewText(localCurrent.status === "ready" ? "test" : localCurrent.status)}</small>
    </div>
  ) : null;
  const composerTopNode =
    showIntakeBanner && intakeProtection ? (
      <div className="px-1 py-2 text-xs text-muted-foreground">
        {intakeProtectionBannerMessage(intakeProtection, sessionLang, {
          allow_continue: intakeContinueReady,
          original_question:
            session.decision_understanding?.last_sent_question?.question_text ??
            session.adaptive_ask_plan?.question_text ??
            session.pending_question ??
            null,
        })}
        {intakeContinueReady ? (
          <button
            type="button"
            className="ml-2 rounded border border-border px-2 py-0.5 text-foreground"
            onClick={() => void runUserTurn(session, INTAKE_CONTINUE_TOKEN)}
          >
            {sessionLang.startsWith("zh") ? "\u7ee7\u7eed" : "Continue"}
          </button>
        ) : null}
      </div>
    ) : undefined;

  useEffect(() => {
    const setControls = workspacePrepare?.setDeliveryRailControls;
    if (!setControls) return;
    if (isDecisionIntakeV2Session(session)) {
      // DI2: Regenerate = new execution generation for the same Freeze (old report kept).
      const canDi2 =
        Boolean(currentDi2FreezeId(session)) &&
        !di2Busy &&
        (session.main_delivery_done || Boolean(di2Failure));
      setControls({
        regenerateBusy: di2Busy || sending,
        stopBusy: false,
        canRegenerate: canDi2,
        canStop: false,
        onRegenerate: () => {
          void runDi2Report("regenerate");
        },
        onStop: () => undefined,
      });
      return () => {
        setControls(null);
      };
    }
    const canRegenerate = canStartDeliveryRegenerate(session, { ignorePending: true });
    const pending = Boolean(session.pending_delivery_job_id?.trim());
    const canStop =
      pending ||
      Boolean(deliveryInterruptedJobId) ||
      finalBusy ||
      deliveryContinueBusy ||
      (sending && (deliveryRitual === "shelf" || Boolean(streamedDeliveryMarkdown)));
    setControls({
      regenerateBusy: sending || finalBusy,
      stopBusy: deliveryStopBusy,
      canRegenerate,
      canStop,
      onRegenerate: () => {
        void handleDeliveryRegenerateClick();
      },
      onStop: () => {
        void handleStopDelivery();
      },
    });
    return () => {
      setControls(null);
    };
    // Handlers close over sessionRef / stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    workspacePrepare?.setDeliveryRailControls,
    session.session_id,
    session.main_delivery_done,
    session.pending_delivery_job_id,
    session.agent_v2?.breakthrough_core,
    session.agent_v2?.current_phase,
    session.agent_v2?.delivery_mode,
    session.unlock_status,
    sending,
    finalBusy,
    deliveryContinueBusy,
    deliveryStopBusy,
    deliveryInterruptedJobId,
    deliveryRitual,
    streamedDeliveryMarkdown,
    session.decision_blueprint,
    session.decision_context?.status,
    di2Busy,
    di2Failure,
  ]);

  const handlePersonalFeatureRetry = useCallback(
    async (messageId: string, prior: PersonalFeatureLocalRecord | null) => {
      const chain=analysisLineage(session,messageId);
      if (session.dilemma_assistants && session.dilemma_analysis?.assistant!==messageId) return;
      if (personalFeatureRetryBusyId || (!prior && !chain && session.dilemma_analysis?.assistant!==messageId) ||
          livePersonalFeatureMessageIdsRef.current.has(messageId) ||
          chain?.ids.some(id=>livePersonalFeatureMessageIdsRef.current.has(id))) return;
      const source=session.dilemma_analysis?.assistant===messageId ? session.dilemma_analysis.source : chain?.source ?? prior?.source_turn_id ?? null;
      setPersonalFeatureRetryBusyId(messageId);
      livePersonalFeatureMessageIdsRef.current.add(messageId);
      let pendingAttempt: PersonalFeatureLocalRecord | null = null;
      try {
        const {
          beginLocalPersonalFeatureRetryAttempt,
          stripPersonalFeatureAnalysisFromSession,
        } = await import(
          "@/lib/poju/decision-intake/personal-feature-analysis-local-store"
        );
        // FU1: mint a new current attempt (seq++) and persist pending before Luna returns.
        pendingAttempt = await beginLocalPersonalFeatureRetryAttempt({
          session_id: session.session_id,
          assistant_message_id: messageId,
          source_turn_id: source,
          locale: processLocale(session),
          prior,
          retryLineage:chain?.ids ?? [messageId],
        });
        setPersonalFeatureByMessageId((prev) => ({
          ...prev,
          [messageId]: pendingAttempt!,
        }));
        const res = await fetch("/api/poju/personal-feature-analysis", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          signal: AbortSignal.timeout(300000),
          body: JSON.stringify({
            ...(hasCheckpoint(session.session_id) ? {
              preview_ticket:await checkpointForTurn(session.session_id,session.session_revision??0),
              session:{session_id:session.session_id},
            } : {session:stripPersonalFeatureAnalysisFromSession(session)}),
            session_id: session.session_id,
            expected_revision: session.session_revision ?? null,
            assistant_message_id: messageId,
            source_turn_id: source,
            attempt_id: pendingAttempt.attempt_id,
            attempt_started_at: pendingAttempt.attempt_started_at,
            attempt_seq: pendingAttempt.attempt_seq,
            locale: processLocale(session),
          }),
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          type?: string;
          status?: string;
          analysis_id?: string;
          attempt_id?: string;
          attempt_started_at?: string;
          attempt_seq?: number;
          artifact?: unknown;
          reason?: string | null;
        } | null;
        const index = await applyPersonalFeatureSseEventToLocalStore({
          session_id: session.session_id,
          type:
            typeof data?.type === "string"
              ? data.type
              : res.ok
                ? "personal_analysis_completed"
                : "personal_analysis_failed",
          source_turn_id: source,
          analysis_id:
            (typeof data?.analysis_id === "string" && data.analysis_id) || null,
          attempt_id: pendingAttempt.attempt_id,
          attempt_started_at: pendingAttempt.attempt_started_at,
          attempt_seq: pendingAttempt.attempt_seq,
          assistant_message_id: messageId,
          status:
            (typeof data?.status === "string" && data.status) ||
            (res.ok ? "available" : "failed"),
          artifact: data?.artifact,
          reason: data?.reason ?? (res.ok ? null : "retry_failed"),
        });
        if(sessionRef.current.session_id===session.session_id) {
          setPersonalFeatureByMessageId(index);
          const record=index[messageId],topic=sessionRef.current.dilemma_analysis;
          if (topic?.assistant===messageId && record?.attempt_id===pendingAttempt.attempt_id &&
              record.status==="available" && record.book?.version===topic.version)
            setOpenReading(record);
        }
      } catch (e) {
        console.warn("[di21-e] personal feature retry failed", e);
        if (!pendingAttempt) {
          // No local reservation means no request and no failure event.
          const latest=await loadPersonalFeatureUiIndexForSession(session.session_id,{
            liveAssistantMessageIds:new Set([...livePersonalFeatureMessageIdsRef.current,...(chain?.ids??[])]),
          }).catch(()=>null);
          if(latest && sessionRef.current.session_id===session.session_id)
            setPersonalFeatureByMessageId(latest);
          return;
        }
        const failTarget = pendingAttempt;
        const index = await applyPersonalFeatureSseEventToLocalStore({
          session_id: session.session_id,
          type: "personal_analysis_failed",
          source_turn_id: source,
          analysis_id: failTarget.analysis_id || null,
          attempt_id: failTarget.attempt_id,
          attempt_started_at: failTarget.attempt_started_at,
          attempt_seq: failTarget.attempt_seq,
          assistant_message_id: messageId,
          status: "failed",
          reason: e instanceof Error ? e.message : "retry_failed",
        });
        if(sessionRef.current.session_id===session.session_id) setPersonalFeatureByMessageId(index);
      } finally {
        livePersonalFeatureMessageIdsRef.current.delete(messageId);
        setPersonalFeatureRetryBusyId((cur) => (cur === messageId ? null : cur));
      }
    },
    [personalFeatureRetryBusyId, session],
  );

  const pojuMessages = useMemo(
    () =>
      sessionToPojuChatMessages({
        session,
        deliveryPageActive,
        paintPendingUser,
      }),
    [session, deliveryPageActive, paintPendingUser],
  );

  const { messageSlots, bareMessageSlotIds, messageFooters, messageFollowUps, messageFollowUpActionsText, messageAfterUser } =
    useMemo(() => {
      // Delivery page: no chat message slots (centerSlot owns the UI).
      if (deliveryPageActive) {
        return {
          messageSlots: {} as Record<string, ReactNode>,
          bareMessageSlotIds: new Set<string>(),
          messageFooters: {} as Record<string, ReactNode>,
          messageFollowUps: {} as Record<string, ReactNode>,
          messageFollowUpActionsText: {} as Record<string, string>,
          messageAfterUser: {} as Record<string, ReactNode>,
        };
      }
      const slots: Record<string, ReactNode> = {};
      const bareIds = new Set<string>();
      const footers: Record<string, ReactNode> = {};
      const followUps: Record<string, ReactNode> = {};
      const followUpActions: Record<string, string> = {};
      const afterUser: Record<string, ReactNode> = {};
      const lastAssistantMid = [...visibleMessages]
        .reverse()
        .find((m) => m.role === "assistant" && !m.is_rejected);
      const lastAssistantKey = lastAssistantMid
        ? (lastAssistantMid.client_id ?? lastAssistantMid.timestamp)
        : null;
      const lastUserMid = [...visibleMessages]
        .reverse()
        .find((m) => m.role === "user" && !m.is_rejected);
      const lastUserKey = lastUserMid
        ? (lastUserMid.client_id ?? lastUserMid.timestamp)
        : paintPendingUser?.id ?? null;

      for (const m of visibleMessages) {
        const mid = m.client_id ?? m.timestamp;
      // energy_matrix → vault modal only (not center transcript)
      if (isEnergyMatrixMessage(m)) continue;
      // Welcome = fixed Eastern OS hero (centered copy), never an AI chat bubble.
      if (isWelcomeHeroMessage(m)) {
        bareIds.add(mid);
        const payload = m.meta?.matrix_payload ?? session.matrix_payload;
        slots[mid] = payload ? (
          <MatrixNarrativeReply payload={payload} locale={locale} />
        ) : (
          <FixedEasternOsWelcome locale={locale} />
        );
      }
      const di2Session = isDecisionIntakeV2Session(session);
      if (m.meta?.contains_delivery) {
        // SoT16: book is vault-popup only; keep regenerate affordance on the message.
        followUps[mid] = (
          <>
            {followUps[mid]}
            <RegenerateDeliveryAction
              busy={di2Session ? di2Busy || sending : sending}
              onRegenerate={() =>
                void (di2Session ? runDi2Report("regenerate") : handleDeliveryRegenerateClick())
              }
            />
          </>
        );
      }
      // DI2 report failed / interrupted: Continue from checkpoints (or restart for this Freeze).
      if (
        di2Session &&
        di2Failure &&
        !di2Busy &&
        m.role === "assistant" &&
        !m.is_rejected &&
        mid === lastAssistantKey &&
        !m.meta?.contains_delivery
      ) {
        followUps[mid] = (
          <>
            {followUps[mid]}
            <RegenerateDeliveryAction
              busy={sending}
              mode="retry"
              onRegenerate={() =>
                void runDi2Report(
                  session.pending_decision_report_job_id && di2Failure.retryable
                    ? "continue"
                    : session.main_delivery_done ||
                        (session.freeze_bound_report_jobs ?? []).some(
                          (j) => j.source === "decision_intake_v2",
                        )
                      ? "regenerate"
                      : "start",
                )
              }
            />
          </>
        );
      }
      // Failed first delivery / regenerate that stripped the book: no delivery bubble hosts the button.
      if (
        m.role === "assistant" &&
        !m.is_rejected &&
        mid === lastAssistantKey &&
        !m.meta?.contains_delivery &&
        canStartDeliveryRegenerate(session)
      ) {
        followUps[mid] = (
          <>
            {followUps[mid]}
            <RegenerateDeliveryAction
              busy={sending}
              mode="retry"
              onRegenerate={() => void handleDeliveryRegenerateClick()}
            />
          </>
        );
      }
      if (m.meta?.kind === "report") {
        bareIds.add(mid);
        slots[mid] = (
          <PojuReportChatCard
            excerpt={reportPreviewForCard(getUnlockReportText(m))}
            onOpen={openUnlockReportModal}
          />
        );
      }
      if (m.meta?.kind === "joint_pass_gate") {
        bareIds.add(mid);
        slots[mid] = (
          <div className="joint-pass-gate" role="status">
            <p className="joint-pass-gate__copy">
              {tJoint.rich("blocked_insufficient", {
                buy: (chunks) => (
                  <button
                    type="button"
                    className="joint-pass-gate__link"
                    onClick={() => setJointPassBuyOpen(true)}
                  >
                    {chunks}
                  </button>
                ),
                retry: (chunks) => (
                  <button
                    type="button"
                    className="joint-pass-gate__link"
                    onClick={() => requestJointPassRetry()}
                  >
                    {chunks}
                  </button>
                ),
              })}
            </p>
          </div>
        );
      }
      if (m.meta?.suggest_refund && m.role === "assistant") {
        followUps[mid] = (
          <RefundOfferAction sessionId={session.session_id} variant="message" />
        );
      }
      if (
        (m.meta?.kind === "infra_busy" ||
          m.meta?.kind === "generation_empty" ||
          m.meta?.kind === "generation_incomplete") &&
        m.role === "assistant"
      ) {
        followUps[mid] = (
          <InfraBusyRetryAction onRetry={onInfraBusyRetry} disabled={sending} />
        );
      }
      const looksLikeSegment2Delivery =
        m.meta?.segment2_analysis === true ||
        (Array.isArray(m.meta?.investigation_agenda) &&
          (m.meta?.investigation_agenda.length ?? 0) > 0 &&
          session.agent_v2?.breakthrough_core != null);
      if (
        m.role === "assistant" &&
        !m.is_rejected &&
        mid === lastAssistantKey &&
        !ownsIntakeHistory(session) && !hasCheckpoint(session.session_id) &&
        m.meta?.segment2_agenda_bridge_failed
      ) {
        followUps[mid] = (
          <>
            {followUps[mid]}
            <RegenerateQuestionAction busy={sending} onRegenerate={() => void handleRegenerateQuestionClick()} />
          </>
        );
      }
      if (
        m.role === "assistant" &&
        !m.is_rejected &&
        mid === lastAssistantKey &&
        !ownsIntakeHistory(session) && !hasCheckpoint(session.session_id) &&
        (m.meta?.core_generation_failed ||
          (SHOW_SEGMENT2_TEST_REGENERATE && looksLikeSegment2Delivery))
      ) {
        followUps[mid] = (
          <>
            {followUps[mid]}
            <RegenerateAnalysisAction busy={sending} onRegenerate={() => void handleRegenerateAnalysisClick()} />
          </>
        );
      }
      if (
        !hasCheckpoint(session.session_id) && m.meta?.understanding_generation_failed &&
        m.role === "assistant" &&
        !m.is_rejected &&
        mid === lastAssistantKey
      ) {
        followUps[mid] = (
          <>
            {followUps[mid]}
            <RegenerateOpeningAction busy={sending} onRetry={() => void handleRetryOpeningUnderstandingClick()} />
          </>
        );
      }
      if (m.role === "assistant" && !m.is_rejected) {
        const currentReading=session.dilemma_analysis?.assistant===mid;
        const pfa = reusableAnalysis(session,mid,personalFeatureByMessageId);
        if (pfa) {
          followUps[mid] = (
            <>
              {followUps[mid]}
              <PersonalFeatureAnalysisCorner
                dilemma={currentReading || session.dilemma_assistants?.includes(mid)}
                record={pfa}
                locale={locale}
                retryBusy={personalFeatureRetryBusyId === mid}
                onRetry={
                  ((!session.dilemma_assistants && !session.dilemma_analysis) || currentReading) && awaitingReading!==mid &&
                    (pfa.status === "failed" || pfa.status === "interrupted")
                    ? () => void handlePersonalFeatureRetry(mid, pfa)
                    : undefined
                }
              />
            </>
          );
        }
        if(
          !pfa &&
          awaitingReading!==mid && (!currentReading || !restoring) && analysisLoaded===session.session_id &&
          (currentReading || (!session.dilemma_assistants && !session.dilemma_analysis && analysisLineage(session,mid))) &&
          m.meta?.m1_outcome !== "intake_warned"
        ) {
          followUps[mid]=<>
            {followUps[mid]}
            <button type="button" className="pchat__pfa-corner__retry"
              disabled={!!personalFeatureRetryBusyId}
              onClick={()=>void handlePersonalFeatureRetry(mid,null)}>
              {currentReading ? ({
                zh:"请求本次困境分析",fr:"Demander l’analyse du dilemme",es:"Solicitar análisis del dilema",
                de:"Analyse des Dilemmas anfordern",
              } as Record<string,string>)[sessionLang.split("-")[0]] ?? "Request dilemma analysis" : ({
                zh:"本地未找到个人分析，点击重新请求",
                es:"No hay análisis personal local. Solicitar análisis",
                fr:"Aucune analyse personnelle locale. Demander une analyse",
                de:"Keine lokale persönliche Analyse. Analyse anfordern",
              } as Record<string,string>)[sessionLang.split("-")[0]] ??
                "No personal analysis saved locally. Request analysis"}
            </button>
          </>;
        }
        if(!sending && retryAssistantId===mid && !expired && !intakeSessionBlocked) {
          followUps[mid]=<>
            {followUps[mid]}
            <button type="button" className="my-3 rounded-full bg-emerald-900 px-5 py-3 text-white"
              onClick={()=>retryFailedTurn(session,mid)}>
              {({zh:"重试本轮",es:"Reintentar este turno",fr:"Réessayer ce tour",de:"Erneut versuchen"} as Record<string,string>)[sessionLang.split("-")[0]] ?? "Retry this turn"}
            </button>
          </>;
        }
        if (
          m.meta?.m1_outcome === "intake_warned" &&
          !bareIds.has(mid) &&
          !slots[mid]
        ) {
          // Non-bare slot: HEAD renderAssistantBody paints this inside .pchat__ai
          // and skips default RichReadingText/actions, so both are restated exactly.
          slots[mid] = (
            <>
              <RichReadingText
                text={m.content}
                locale={locale}
                dualLayer
                className="pchat__reading-body"
              />
              <AssistantMessageActions content={m.content} locale={locale} />
              <span
                className="block w-full text-right leading-snug text-muted-foreground"
                style={{ fontSize: 12, lineHeight: 1.35, marginTop: "0.35rem" }}
              >
                {noDecisionDetailsAddedNotice(sessionLang)}
              </span>
            </>
          );
        }
        const below: ReactNode[] = [];
        if (showStateDebug && m.meta?.llm_debug) {
          footers[mid] = (
            <LLMCallDebugPanel key="llm-debug" debug={m.meta.llm_debug} locale={locale} />
          );
        } else if (
          showStateDebug &&
          mid === lastAssistantKey &&
          !bareIds.has(mid) &&
          !m.meta?.contains_delivery &&
          (m.meta?.llm_model || m.meta?.tokens_used)
        ) {
          footers[mid] = (
            <div key="llm-debug-missing" className="poju-llm-debug poju-llm-debug--empty">
              {locale.startsWith("zh")
                ? "??? LLM ?????API ??? llm_debug?"
                : "No LLM debug data on this turn (API did not return llm_debug)"}
            </div>
          );
        }
        if (showStateDebug && m.meta?.state_snapshot) {
          below.push(
            <PojuStateDebugPanel key="state-debug" snapshot={m.meta.state_snapshot} locale={locale} />,
          );
        }
        if (m.meta?.investigation_agenda && m.meta.investigation_agenda.length > 0) {
          // Prefer live agent agenda so covered/partial status updates; meta is a first-reveal snapshot.
          const live = session.agent_v2?.investigation_agenda;
          const items =
            Array.isArray(live) && live.length > 0 ? live : m.meta.investigation_agenda;
          below.push(
            <PojuAgendaCard key="agenda" items={items} locale={sessionLang} />,
          );
        }
        if (below.length > 0) {
          followUps[mid] = followUps[mid] ? (
            <>
              {followUps[mid]}
              {below}
            </>
          ) : (
            <>{below}</>
          );
        }
      }
      // Decision Understanding: single latest stamped box only.
      // Never live-project old session understanding onto a pending/new user turn.
    }

    if (showUnderstandingDock) {
      const ownerId = findLatestDecisionUnderstandingOwnerId(
        visibleMessages.map((m) => ({
          id: m.client_id ?? m.timestamp,
          client_id: m.client_id,
          timestamp: m.timestamp,
          role: m.role,
          is_rejected: m.is_rejected,
          meta: m.meta as
            | { decision_understanding_box?: import("@/lib/poju/decision-intake/ui-projection").DecisionUnderstandingBoxView }
            | undefined,
        })),
      );
      if (ownerId) {
        const ownerMsg = visibleMessages.find(
          (m) =>
            m.role === "user" &&
            !m.is_rejected &&
            (m.client_id === ownerId || m.timestamp === ownerId || (m.client_id ?? m.timestamp) === ownerId),
        );
        const snap = ownerMsg?.meta?.decision_understanding_box;
        if (snap && ownerMsg) {
          const ownerKey = ownerMsg.client_id ?? ownerMsg.timestamp;
          afterUser[ownerKey] = (
            <DecisionUnderstandingPanel
              key={`du:latest:${ownerKey}`}
              box={snap}
              locale={sessionLang}
            />
          );
        }
      } else if (
        !paintPendingUser &&
        lastUserKey &&
        !session.decision_understanding &&
        session.agent_v2
      ) {
        // Legacy agenda fallback only when no Understanding state exists yet.
        afterUser[lastUserKey] = (
          <AgendaProgressPanel
            key={`ag:${lastUserKey}`}
            agent={session.agent_v2}
            locale={sessionLang}
          />
        );
      }
    }

    if(previewDone===session.session_id && lastAssistantKey) {
      followUps[lastAssistantKey] = <small role="status">{handoffDone}</small>;
    }
    return {
      messageSlots: slots,
      bareMessageSlotIds: bareIds,
      messageFooters: footers,
      messageFollowUps: followUps,
      messageFollowUpActionsText: followUpActions,
      messageAfterUser: afterUser,
    };
  }, [
    shelfActive,
    deliveryPageActive,
    visibleMessages,
    localCurrent,
    previewDone,
    handoffDone,
    composerLocked,
    locale,
    session.session_id,
    session.actions,
    session.action_plan_archive_id,
    session.main_delivery_done,
    session.pending_delivery_job_id,
    session.unlock_status,
    sessionLang,
    openUnlockReportModal,
    getActivityLines,
    showStateDebug,
    session.agent_v2,
    session.original_question,
    session.selected_stored_profile_id,
    sending,
    onInfraBusyRetry,
    prepareShelfOpenRequest,
    tJoint,
    session.decision_blueprint,
    session.decision_understanding,
    session.pending_decision_report_job_id,
    session.freeze_bound_report_jobs,
    di2Busy,
    di2Failure,
    showUnderstandingDock,
    paintPendingUser,
    personalFeatureByMessageId,
    analysisLoaded,
    restoring,
    awaitingReading,
    session.dilemma_analysis,
    session.dilemma_assistants,
    retryAssistantId,
    expired,
    intakeSessionBlocked,
    personalFeatureRetryBusyId,
    handlePersonalFeatureRetry,
  ]);

  const activeComposerOptions = useMemo(() => {
    if (reviewActive) return undefined;
    return deriveActiveComposerOptions({
      visibleMessages,
      composerLocked,
      sending,
      understandingGatePending,
      deliveryConfirmPending,
      understandingGateLabel: understandingGateConfirmButtonLabel(sessionLang),
      deliveryConfirmLabel: deliveryConfirmButtonLabel(sessionLang),
      dyadGateLocked: dyadGateChipsLocked(session.dyad_offer_status),
      dyadGateMatch: (o) => matchDyadGateAction(o, sessionLang) != null,
      isWelcomeHeroMessage: (m) =>
        isWelcomeHeroMessage(m as Parameters<typeof isWelcomeHeroMessage>[0]),
    });
  }, [
    reviewActive,
    visibleMessages,
    understandingGatePending,
    deliveryConfirmPending,
    composerLocked,
    sending,
    sessionLang,
    session.dyad_offer_status,
  ]);

  /** Close dyad UI and paint avatar+spinner before any await (same as normal send). */
  async function beginDyadContinueBusy(base: POJUSessionState) {
    setPartnerBirthOpen(false);
    setPartnerBirthBusy(false);
    setSending(true);
    setSlotActivity(resolveActivityForSend(base));
    setSlotActivityFading(false);
    setThinkingLiveLine(null);
    setPendingActivityPlacement("trailing");
    setTypewritingMessageId(null);
    scrollChatToBottom("smooth");
    await yieldToBrowserPaint();
  }

  function endDyadContinueBusy() {
    setSending(false);
    setPartnerBirthBusy(false);
    setSlotActivity(null);
    setSlotActivityFading(false);
    setThinkingLiveLine(null);
  }

  async function continueAfterDyadGate(nextSession: POJUSessionState) {
    const content = dyadContinuationUserMessage(nextSession.dyad_offer_status);
    const clientTurnId = safeRandomUUID();
    const withUser: POJUSessionState = {
      ...nextSession,
      messages: [
        ...nextSession.messages,
        {
          role: "user",
          content,
          timestamp: new Date().toISOString(),
          client_id: clientTurnId,
        },
      ],
    };
    onSessionUpdate(withUser);
    const profileBundle = await loadSessionProfileBundle(withUser);
    resetReasoningSummaryStream();
    const continued = await submitAuthoritativeChatTurn({
      session: withUser,
      user_message: content,
      client_turn_id: clientTurnId,
      expected_revision: nextSession.session_revision ?? 0,
      locale: sessionLang,
      profile: profileBundle.profile,
      base_analysis: profileBundle.base_analysis,
      claimed_stored_profile_id: profileBundle.resolved_profile_id,
      ...reasoningSummaryStreamHandlers,
    });
    const mirrored = await mirrorAuthoritativeSessionLocally(continued.session);
    const lastAssistant = [...mirrored.messages]
      .reverse()
      .find((m) => m.role === "assistant" && !m.is_rejected);
    attachCompletedReasoningSummary(
      lastAssistant?.client_id ?? lastAssistant?.timestamp,
    );
    onSessionUpdate(mirrored);
  }

  async function handleDyadSkip() {
    if (sending || partnerBirthBusy) return;
    try {
      await beginDyadContinueBusy(session);
      const next = clearDyadGateUi({
        ...session,
        ...dyadSkipPatch(),
      });
      await continueAfterDyadGate(next);
    } catch (e) {
      console.error("[dyad] skip failed", e);
      await dialog.alert(
        sessionLang.startsWith("zh")
          ? "跳过失败，请重试。"
          : "Skip failed — please try again.",
      );
    } finally {
      endDyadContinueBusy();
    }
  }

  async function handlePartnerBirthSubmit(info: BirthInfo) {
    if (partnerBirthBusy || sending) return;
    try {
      // Paint chat busy first — profile create can take seconds with no modal feedback.
      await beginDyadContinueBusy(session);
      setPartnerBirthBusy(true);
      const selfId = session.selected_stored_profile_id?.trim() ?? "";
      const self = selfId ? await getStoredProfile(selfId) : null;
      if (!self?.user_profile) {
        throw new Error("dyad_self_profile_missing");
      }
      const created = await createStoredProfile({ birth_info: info });
      const partner = await getStoredProfile(created.profile_id);
      if (!partner?.user_profile) {
        throw new Error("dyad_partner_profile_missing");
      }
      const profileA = { user_profile: self.user_profile, base_analysis: self.base_analysis };
      const profileB = {
        user_profile: partner.user_profile,
        base_analysis: partner.base_analysis,
      };
      const summary = buildDyadCompatSummary({ profileA, profileB });
      const matrix_pack = buildDyadMatrixPack({ profileA, profileB });
      const next = clearDyadGateUi({
        ...session,
        ...dyadCollectedPatch({
          partner_profile_id: created.profile_id,
          summary,
          matrix_pack,
        }),
      });
      setPartnerBirthBusy(false);
      await continueAfterDyadGate(next);
    } catch (e) {
      console.error("[dyad] collect partner birth failed", e);
      const msg =
        e instanceof Error && e.message === "dyad_self_profile_missing"
          ? sessionLang.startsWith("zh")
            ? "请先完成本人八字档案，再补充对方信息。"
            : "Finish your own birth profile before adding theirs."
          : sessionLang.startsWith("zh")
            ? "对方信息保存失败，请重试或先选「暂时不输入」。"
            : "Could not save their details. Retry or skip for now.";
      await dialog.alert(msg);
    } finally {
      endDyadContinueBusy();
    }
  }

  function handleComposerOptionPick(opt: string) {
    if (writingLock || visibleBook) return;
    const dyadAction = matchDyadGateAction(opt, sessionLang);
    if (dyadAction === "skip_partner_bazi") {
      void handleDyadSkip();
      return;
    }
    if (dyadAction === "collect_partner_bazi") {
      const selfId = session.selected_stored_profile_id?.trim() ?? "";
      if (!selfId) {
        void dialog.alert(
          sessionLang.startsWith("zh")
            ? "请先完成本人八字档案，再补充对方信息；也可以先选「暂时不输入」。"
            : "Finish your own birth profile first, or skip for now.",
        );
        return;
      }
      setPartnerBirthOpen(true);
      return;
    }
    // S9-R1 — topic applicability N/A confirm chip (production CAS writer).
    {
      const offerMsg = [...session.messages].reverse().find(
        (m) => m.role === "assistant" && m.meta?.topic_applicability_offer,
      );
      const offer = offerMsg?.meta?.topic_applicability_offer;
      if (offer) {
        if (opt === offer.confirm_label) {
          void handleTopicApplicabilityConfirmClick(offer);
          return;
        }
        if (offer.decline_label && opt === offer.decline_label) {
          // Explicit decline/skip — must NOT mint N/A authority.
          void handlePojuSend(opt);
          return;
        }
      }
    }

    if (session.agent_v2?.current_phase === "awaiting_understanding_confirm") {
      const confirm = understandingGateConfirmButtonLabel(sessionLang);
      if (opt === confirm) {
        void handleUnderstandingGateClick("confirmed");
        return;
      }
      // Legacy「补充并修正」chip: treat as free-text revise cue (unlock path already open).
      const supplement = understandingGateSupplementButtonLabel(sessionLang);
      if (opt === supplement) {
        setGateSupplementPrompt(true);
        return;
      }
    }
    if (
      isDecisionIntakeV2Session(session) &&
      session.agent_v2?.current_phase === "awaiting_confirmation" &&
      !session.agent_v2?.stall_offer_pending
    ) {
      const confirm = deliveryConfirmButtonLabel(sessionLang);
      if (opt === confirm) {
        // Official confirm chip must enter confirm-and-freeze, not the legacy synthesis path.
        void handlePojuSend(opt);
        return;
      }
      const supplement = deliverySupplementButtonLabel(sessionLang);
      if (opt === supplement) {
        setGateSupplementPrompt(true);
        return;
      }
    }
    if (
      session.agent_v2?.current_phase === "awaiting_confirmation" &&
      !session.agent_v2?.stall_offer_pending
    ) {
      const confirm = deliveryConfirmButtonLabel(sessionLang);
      if (opt === confirm) {
        void handleDeliveryConfirmGateClick("confirmed");
        return;
      }
      const supplement = deliverySupplementButtonLabel(sessionLang);
      if (opt === supplement) {
        setGateSupplementPrompt(true);
        return;
      }
    }
    void handlePojuSend(opt);
  }

  const streaming = sending;
  const workspaceOpening = layout === "workspace-opening";

  return (
    <>
      <QuietGpuGuard reason="poju-chat" />
      {visibleBook ? <DilemmaReader record={visibleBook} locale={sessionLang} close={()=>setOpenReading(null)}/> :
        writingLock ? <DilemmaReader record={null} locale={sessionLang}/> : null}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void ingestComposerFiles([f]);
          e.target.value = "";
        }}
      />
      <input
        ref={documentFileRef}
        type="file"
        accept=".txt,.md,.json,text/plain,text/markdown,application/json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void ingestComposerFiles([f]);
          e.target.value = "";
        }}
      />
      <input
        ref={pdfFileRef}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void ingestComposerFiles([f]);
          e.target.value = "";
        }}
      />
      <div
        className={workspaceOpening ? "workspace-poju-opening" : "poju-chat-shell"}
        style={deliveryRitual === "shelf" ? { position: "relative" } : undefined}
      >
        <div
          className={
            workspaceOpening ? "workspace-poju-opening__stage" : "poju-chat-shell__main"
          }
        >
      {session.joint_decision ? (
        <div
          role="status"
          style={{
            margin: "0 0 8px",
            padding: "10px 12px",
            borderRadius: 8,
            border: "1px solid rgba(196,165,116,0.35)",
            background: "rgba(196,165,116,0.08)",
            color: "#e8eaed",
            fontSize: 13,
            lineHeight: 1.45,
          }}
        >
          <p style={{ margin: "0 0 4px", color: "#c4a574", fontWeight: 600 }}>
            {locale.startsWith("zh") ? "共同决策 · 共同问题（只读）" : "Joint decision · shared question (read-only)"}
          </p>
          <p style={{ margin: 0, color: "#cbd5e1" }}>
            {session.original_question?.trim() || "—"}
          </p>
          <p style={{ margin: "6px 0 0", color: "#94a3b8", fontSize: 12 }}>
            {locale.startsWith("zh")
              ? "可澄清你本人的期望；对方看不到本会话与报告。"
              : "You can clarify your own expectations. Your partner cannot see this chat or report."}
          </p>
        </div>
      ) : null}
      {escalationLocked && escalationWipeRemainingMs != null ? (
        <div
          role="status"
          aria-live="polite"
          style={{
            margin: "0 0 8px",
            padding: "10px 12px",
            borderRadius: 8,
            border: "1px solid rgba(255,255,255,0.08)",
            background: "#101417",
            color: "#e8eaed",
            fontSize: 13,
            lineHeight: 1.45,
          }}
        >
          <p style={{ margin: "0 0 4px", color: "#f2ca50" }}>
            {tEscalation("countdown", {
              minutes: String(Math.floor(escalationWipeRemainingMs / 60000)).padStart(2, "0"),
              seconds: String(Math.floor((escalationWipeRemainingMs % 60000) / 1000)).padStart(
                2,
                "0",
              ),
            })}
          </p>
          <p style={{ margin: 0, color: "#a1a5aa" }}>{tEscalation("locked_hint")}</p>
        </div>
      ) : null}
      {synthesisJobId ? (
        <SynthesisPreparing
          key={synthesisJobId}
          job_id={synthesisJobId}
          locale={locale}
          onProgress={() => {
            setThinkingLiveLine(null);
          }}
          onComplete={(result) => void handleSynthesisJobComplete(result)}
          onError={(error, reason) => void handleSynthesisJobError(error, reason)}
        />
      ) : null}
      {!sending && checkingRetry===session.session_id && (
        <p role="status" className="px-4 py-2 text-sm">
          {({
            zh:"正在核对本轮结果。请勿重发，稍后刷新以恢复已保存的回复。",
            es:"El resultado está pendiente. No lo reenvíes. Actualiza más tarde para recuperar la respuesta guardada.",
            fr:"Résultat en attente. Ne renvoyez pas le message. Actualisez plus tard pour récupérer la réponse enregistrée.",
            de:"Ergebnis noch offen. Nicht erneut senden. Später aktualisieren, um die gespeicherte Antwort abzurufen.",
          } as Record<string,string>)[sessionLang.split("-")[0]] ??
            "This turn is still unverified. Please don’t resend it. Refresh later to recover the saved reply."}
        </p>
      )}
      <PojuChat
        chrome={workspaceOpening ? "workspace" : "full"}
        sessions={pojuSessions}
        currentSessionId={session.session_id}
        messages={pojuMessages}
        isStreaming={streaming}
        pendingActivityLines={pendingActivityLines}
        pendingActivityFading={slotActivityFading}
        pendingActivityPlacement={pendingActivityPlacement}
        thinkingLiveLine={thinkingLiveLine}
        liveReasoningSummary={liveReasoningSummary}
        liveModelPhaseLabel={liveModelPhaseLabel}
        messageReasoningSummaries={messageReasoningSummaries}
        thinkingLocale={locale}
        typewritingMessageId={typewritingMessageId}
        onTypewriterDone={() => setTypewritingMessageId(null)}
        composerDisabled={composerLocked}
        composerInputDisabled={false}
        hideComposer={hideComposer}
        scrollHeader={deliveryPageActive ? undefined : scrollHeaderNode}
        composerTop={reviewControls ?? composerTopNode}
        centerSlot={deliveryShelfNode}
        messageSlots={messageSlots}
        bareMessageSlotIds={bareMessageSlotIds}
        messageFooters={messageFooters}
        messageFollowUps={messageFollowUps}
        messageFollowUpActionsText={messageFollowUpActionsText}
        messageAfterUser={messageAfterUser}
        paywallOverlay={
          paywallOpen ? (
            <PojuPaywallInline
              sessionId={session.session_id}
              locale={locale}
              pendingQuestion={session.pending_question ?? session.original_question}
              busy={unlockBusy}
              workspaceSurface={workspaceOpening}
              onUnlocked={(via) => void handlePreviewUnlock(via)}
            />
          ) : undefined
        }
        initialScrollPosition={initialScrollPosition}
        onActivityRenderReady={handleActivityRenderReady}
        inputPlaceholder={
          reviewActive ? reviewText("hint") : confirmationGateOpen || gateSupplementPrompt
            ? t("input_placeholder_gate_revise")
            : activeComposerOptions
              ? t("input_placeholder_with_options")
              : sending ||
                  composerLocked ||
                  Boolean(segment2JobId) ||
                  segment2PipelineLock
                ? ""
                : t("input_placeholder")
        }
        composerOptions={activeComposerOptions}
        onComposerOptionPick={handleComposerOptionPick}
        composerOptionsAllowEdit={
          (activeComposerOptions?.length ?? 0) >= 3 &&
          !activeComposerOptions?.some((o) => matchDyadGateAction(o, sessionLang))
        }
        composerOptionsLabel={
          understandingGatePending
            ? t("understanding_gate_group_label")
            : deliveryConfirmPending
              ? t("delivery_confirm_group_label")
              : activeComposerOptions?.some((o) => matchDyadGateAction(o, sessionLang))
                ? t("reply_options_group_label")
                : t("reply_options_group_label")
        }
        composerOptionEditLabel={t("reply_option_edit_label")}
        composerText={input}
        onComposerTextChange={setInput}
        composerHasAttachment={composerAttachment !== null}
        composerAttachmentPreview={
          composerAttachment
            ? {
                name: composerAttachment.name,
                kind: composerAttachment.kind,
                previewUrl: composerAttachment.previewUrl,
              }
            : null
        }
        onClearAttachment={() => setComposerAttachment(null)}
        onSend={(text) => void handlePojuSend(text)}
        onNewSession={() => void handleCreateNewSession()}
        onSelectSession={(id) => router.push(`/poju/session/${id}`)}
        onRenameSession={(id, title) => void handleRenameSession(id, title)}
        onDeleteSession={(id) => void handleDeleteSession(id)}
        renameLabel={t("session_menu_rename")}
        deleteLabel={t("session_menu_delete")}
        sessionMenuLabel={t("session_menu_label")}
        sessionDialogLabels={{
          renameTitle: t("dialog_rename_placeholder"),
          renameMessage: t("dialog_rename_session"),
          deleteTitle: t("session_menu_delete"),
          deleteMessage: t("dialog_delete_session_confirm"),
          cancel: t("dialog_cancel"),
          ok: t("dialog_ok"),
        }}
        onAttachPick={handleAttachPick}
        onAttachFiles={(files) => void ingestComposerFiles(files)}
        attachEnabled={attachmentsUnlocked}
        attachLockedHint={attachmentClientErrorMessage("attach_locked", locale)}
        attachMenuLabel={t("attach_menu_label")}
        attachMenuLabels={{
          document: t("attach_menu_document"),
          image: t("attach_menu_image"),
          pdf: t("attach_menu_pdf"),
        }}
        contextMenuLabels={{
          cut: t("ctx_cut"),
          copy: t("ctx_copy"),
          paste: t("ctx_paste"),
          selectAll: t("ctx_select_all"),
        }}
        onVoice={voiceSupported ? toggleVoiceInput : undefined}
        onVoiceStart={voiceSupported ? startVoiceInput : undefined}
        onVoiceStop={voiceSupported ? stopVoiceInput : undefined}
        voiceActive={voiceActive}
        voiceSupported={voiceSupported}
        voiceStartLabel={t("voice_input_start")}
        voiceStopLabel={t("voice_input_stop")}
        voiceHoldLabel={t("voice_input_hold")}
        voiceReleaseLabel={t("voice_input_release")}
        voiceListeningPlaceholder={t("voice_input_empty_hint")}
        voiceLangTip={t("voice_input_lang_only")}
        onStop={handleStopGeneration}
        newSessionDisabled={creatingSession}
        onEditMessage={(id, content) => void handleEditUserMessage(id, content)}
        editDisabled={streaming}
        editLabel={t("edit_message")}
        onClose={workspaceOpening ? undefined : () => router.push("/poju")}
        brandName={t("sidebar_brand_name")}
        brandTooltip={tBrand("navbar_tooltip")}
        sessionsLabel={t("sidebar_sessions_label")}
        newSessionLabel={t("session_picker.new_poju")}
        inlineNotice={
          showOffTopicAction ? (
            <OffTopicAction
              driftReason={driftReason}
              onStartNewSession={() => router.push("/poju")}
              onContinueCurrent={() => {
                setShowOffTopicAction(false);
                setDriftReason("");
              }}
            />
          ) : segment2JobId ? (
            <Segment2AnalysisPreparing
              key={segment2JobId}
              job_id={segment2JobId}
              locale={locale}
              onProgress={(snapshot) => {
                if (segment2Stage === "agenda") return;
                const label = segment2ReportPreparingLabel(locale);
                const step = segment2ReportPreparingStep(locale, snapshot.current_stage);
                setThinkingLiveLine(`${label}\n${step}`);
              }}
              onComplete={(result) => void handleSegment2JobComplete(result)}
              onError={(error, reason) => void handleSegment2JobError(error, reason)}
            />
          ) : null
        }
        editDialog={
          editDialog
            ? {
                title: t("edit_message_title"),
                description: t("edit_message_prompt"),
                defaultValue: editDialog.content,
                confirmLabel: "OK",
                cancelLabel: "Cancel",
                onConfirm: (value) => void confirmEditUserMessage(value),
                onCancel: () => setEditDialog(null),
              }
            : null
        }
      />
        </div>
        {!workspaceOpening && showStateDebug ? (
          <StateMachineDebugPanel ledger={debugStateLedger} />
        ) : null}
      </div>

      <SessionExpiryDialog
        sessionId={session.session_id}
        expiresAt={session.expires_at}
        open={expiryDialogOpen}
        mode={expired ? "expired" : "warning"}
        paymentBusy={expiryPaymentBusy}
        onDismiss={handleExpiryDismiss}
        onExtend={({ snooze }) => void handleExtendSessionPayment(snooze)}
      />

      <PivotFirstPassGateModal
        open={passGateOpen}
        phase={passGatePhase}
        locale={processLocale(session)}
        sessionId={session.session_id}
        sessionTopic={session.pending_question ?? session.original_question}
        onCloseNeedPass={() => setPassGateOpen(false)}
        onUnlockedAfterPurchase={async () => {
          setPassGateOpen(false);
          setPassBuyOpen(false);
          await handlePreviewUnlock("payment");
        }}
      />

      <PassPurchaseModal
        open={passBuyOpen}
        onClose={() => {
          clearPendingPaywallUnlockIfMatch({
            product: "pivot",
            refId: session.session_id,
          });
          setPassBuyOpen(false);
        }}
        reason="insufficient"
        unlockAfterPurchase={{
          product: "pivot",
          refId: session.session_id,
          description: passUsageTopicFromQuestion(
            session.pending_question ?? session.original_question,
          ),
        }}
      />
      <PassPurchaseModal
        open={jointPassBuyOpen}
        onClose={() => setJointPassBuyOpen(false)}
        reason="insufficient"
        variant="full"
      />
      <PartnerBirthModal
        open={partnerBirthOpen}
        locale={sessionLang}
        busy={partnerBirthBusy}
        onSubmit={(info) => void handlePartnerBirthSubmit(info)}
        onCancel={() => {
          if (!partnerBirthBusy) setPartnerBirthOpen(false);
        }}
      />
    </>
  );
}

function buildAttachmentNote(attachment: ComposerAttachment | null): string {
  if (!attachment) return "";
  if (attachment.kind === "image") return `[Image attached: ${attachment.name}]`;
  if (attachment.kind === "pdf") return `[PDF attached: ${attachment.name}]`;
  return `[Document attached: ${attachment.name}]`;
}

