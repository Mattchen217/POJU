/**
 * Decision Intake 2.0 — Mainline M1/M2 public surface.
 */

export * from "./types";
export {
  interpretUserAnswer,
  activeTargets,
  classifyAnswer,
  writesFor,
  answerEventFromModelDraft,
  isValidConstraintMetadata,
  ANSWER_INTERPRETATION_VERSION,
  MODEL_ANSWER_INTERPRETER_VERSION,
} from "./answer-interpretation";
export {
  interpretAnswerWithModel,
  parseAndValidateModelAnswerDraft,
  buildModelInterpretationContext,
  interpretationContextMatchesSession,
  sessionInterpretationVersions,
  ANSWER_INTERPRETATION_MODEL_TIMEOUT_MS,
  MODEL_ANSWER_INTERPRETER_VERSION as MODEL_ANSWER_INTERPRETER_VERSION_MODEL,
} from "./answer-interpretation-model";
export { applyAnswerEventToSessionDc } from "./apply-answer-to-dc";
export {
  ensureDecisionBlueprint,
  activateNextBlueprintPriorityBand,
  directionIdForDir,
  blueprintAllowsDir,
  blueprintAllowsDdr,
  buildCatalogBlueprintScope,
  resolveDdrIdsForDir,
  gateClassForDirFromCatalog,
  mergeCatalogDirsIntoDc,
  seedDirFromDefinition,
} from "./blueprint";
export {
  classifyDecisionTopic,
  coreOnlyTopicClassifyResult,
  topicScopeFromValidatedHypothesis,
  buildTopicClassificationContextPayload,
  filterCatalogLegalIds,
} from "./topic-classify";
export {
  buildUnderstandingState,
  refreshDecisionUnderstanding,
  evaluatePersonalPatternInsight,
  defaultBudget,
} from "./understanding-state";
export {
  validateScopeDepthBudget,
  bumpBudgetAfterAsk,
  DEFAULT_SOFT_BUDGET,
  DEFAULT_HARD_BUDGET,
  DEFAULT_DEPTH_CAP,
} from "./scope-budget";
export {
  generateQuestionText,
  buildAdaptiveQuestionPlan,
  assertQuestionMatchesPlan,
} from "./question-generation";
export {
  runAdaptiveQuestionTurn,
  attachAuthorizedAssistantQuestion,
  guardAndAttachAuthorizedQuestion,
  confirmAuthorizedQuestionSend,
  finalizeClarificationClaimsForDurableCommit,
  releaseAuthorizedQuestionClaim,
  tryCatalogFallbackForOpenBlocking,
  buildLegalCandidatesForUnderstanding,
  type AttachAuthorizedQuestionResult,
} from "./adaptive-turn";
export {
  preparePlannableIntakeCandidates,
  buildCatalogFallbackCanonicalForDir,
  validateCatalogFallbackPlanForInput,
  rankedCandidateFromCatalogFallbackCanonical,
  authorizeCatalogFallbackAskFromCurrentState,
  isCatalogFallbackCandidateId,
} from "./plannable-intake-candidates";
export {
  reserveClarificationClaimCas,
  releaseClarificationClaimCas,
  runWithClarificationClaimRequestScope,
  listClarificationClaimReservationsThisRequest,
  listClarificationClaimsReservedThisRequest,
  clearClarificationClaimsReservedThisRequest,
  isDefiniteClarificationReleaseFailure,
  type ClarificationClaimReservation,
  type ReserveClarificationClaimCasInput,
  type ReserveClarificationClaimCasResult,
  type ReleaseClarificationClaimCasInput,
  type ReleaseClarificationClaimCasResult,
} from "./clarification-claim-cas";
export {
  bootstrapFreshSessionMainLoop,
  M1R_STARTER_DIRS,
  __setM1rPersistForTests,
} from "./fresh-session-bootstrap";
export {
  projectAdaptiveQuestionForUi,
  projectDecisionUnderstandingBox,
  displayReadinessProgressPercent,
  stampDecisionUnderstandingBoxOnLastUser,
  findLatestDecisionUnderstandingBox,
  findLatestDecisionUnderstandingOwnerId,
} from "./ui-projection";
export {
  reportMappingForDir,
  candidateHasReportPurpose,
  formatReportPurposeForPrompt,
  INVESTIGATION_REPORT_MAP,
} from "./investigation-report-map";
export {
  evaluateProblemUnderstandingGate,
  evaluateDesiredOutcomeGate,
  buildIntakeLayerGateSnapshot,
} from "./intake-layer-gates";
export { computeReportSectionCoverage } from "./report-section-coverage";
export {
  GLOBAL_CORE_SPENT_CEILING,
  CLARIFICATION_ALLOWANCE,
  isMaterialDcWrite,
  bumpCoreAfterMaterialWrite,
  repairCoreLedgerFromDc,
  migrateSessionBudget,
  claimClarification,
  confirmClarification,
  releaseClarification,
  reconcileClarificationClaims,
  canAskOrdinary,
  ensureComplexityBand,
  classifyCollectionMode,
} from "./budget-ledger";
export { seedOpeningAssertedFacts, matchOpeningClaims } from "./opening-asserted-facts";
export {
  applyIntakeProtection,
  classifyIntakeInput,
  isGibberish,
  isUnusableNoise,
  INTAKE_CONTINUE_TOKEN,
  INTAKE_LOCKOUT_COOLDOWN_MS,
  INTAKE_LOCKOUT_LIMIT,
  INTAKE_SESSION_RETENTION_MS,
} from "./intake-protection";
export {
  INTAKE_PROTECTION_RESOLUTION_KINDS,
  authorizeOrFailIntakeProtection,
  buildIntakeProtectionContextPayload,
  mapIntakeProtectionKindToInputKind,
  parseIntakeProtectionResolution,
  sessionRequiresIntakeProtectionResolution,
  type IntakeProtectionAuthResult,
  type IntakeProtectionContextPayload,
  type IntakeProtectionResolution,
  type IntakeProtectionResolutionKind,
} from "./intake-protection-primary";
export {
  bindPersonalAnalysisProfile,
  evaluateQaPersonalPatternInsight,
  qaPpiChartFingerprint,
  QA_PERSONAL_PROFILE_VERSION,
} from "./personal-analysis-profile";
export {
  buildPersonalProfileContext,
  ensureMatrixPayloadOnSession,
  personalProfileContextForPrompt,
  computePersonalProfileFieldCoverage,
  hasUsableLocalChartModule,
  localChartSourceFieldExists,
  allLocalChartSourceFieldsExist,
  resolveQaPpiProfileHash,
  resolveEffectiveQaChartModules,
  resolveStableQaZiweiAsOf,
} from "./personal-profile-context";
export {
  generateDecisionUnderstandingTurn,
  applyUnderstandingModelToState,
  normalizeSuggestedReplies,
  isVernacularPersonalInsightText,
  priorPpiStillValid,
  UNDERSTANDING_RESPONSE_MODEL_VERSION,
  UNDERSTANDING_DEVELOPER_PROMPT,
  UNDERSTANDING_TASK_PROMPT,
} from "./understanding-response-model";
export {
  generatePrimaryQaTurn,
  parsePrimaryQaModelOutput,
  primaryOutputToUnderstandingModelOutput,
  pickPreferenceAfterDcUpdate,
  PRIMARY_QA_CALL_TYPE,
} from "./primary-qa-model";
export {
  PRIMARY_QA_DEVELOPER_PROMPT,
  PRIMARY_AGENT_WORK_PROTOCOL_MARKER,
  buildPrimaryQaDeveloperPrompt,
} from "./primary-qa-developer-prompt";
export {
  authorizePendingControlResolution,
  buildPendingControlContextPayload,
  parsePendingControlResolution,
  resolveAwaitingConfirmationControl,
  PENDING_CONTROL_RESOLUTIONS,
  PENDING_CONTROL_INTENT_CERTAINTIES,
  type PendingControlResolution,
  type PendingControlContextPayload,
  type PendingControlResolutionKind,
  type PendingControlResolutionValue,
  type PendingControlIntentCertainty,
  type PendingControlAuthOutcome,
} from "./pending-control-resolution";
export {
  CATALOG_TOPIC_PACK_CODES,
  validateTopicHypothesis,
  topicPackDirUnion,
  evaluateTopicReassessmentProposal,
  attachTopicHypothesisToPathFields,
  formalBlueprintTopicPackCodes,
  blueprintPackTopicCodes,
  isCatalogTopicPackCode,
  type CatalogTopicPackCode,
  type ValidatedTopicHypothesis,
  type TopicReassessmentProposal,
  type TopicHypothesisConfidence,
  type TopicHypothesisStatus,
  type StakeholderRelevance,
  STAKEHOLDER_RELEVANCE_VALUES,
  normalizeStakeholderRelevance,
  type FormalBlueprintTopicPacksResult,
} from "./topic-hypothesis";
export {
  getEffectiveTopicReassessmentFromPath,
  queueTopicReassessmentControl,
  rejectTopicReassessment,
  reviseTopicReassessmentPending,
  applyConfirmedTopicReassessment,
  topicReassessmentPersistKey,
  type TopicReassessmentApplyResult,
  type TopicReassessmentBinding,
} from "./topic-reassessment-blueprint-update";
export {
  INTAKE_CONTROL_ITEM_ID_MAX_LEN,
  appliedProposalProvenance,
  hasAttributableTopicProposalProvenance,
  isSyntheticPrimarySourceTurnId,
  mintRevisedProposalItemId,
  reviseGoalChangePending,
  withControlSourceTurn,
  controlSourceTurnIds,
} from "./pending-intake-control";
export {
  generateQaPersonalFeatureAnalysis,
  parseQaPersonalFeatureModelOutput,
  validateQaPersonalFeatureModelOutput,
  composeBasisFromSegments,
  buildQaPersonalFeatureUserPayload,
  buildPfaTurnProjection,
  measurePfaUserPayloadSizes,
  QA_PERSONAL_FEATURE_ANALYSIS_CALL_TYPE,
  QA_PERSONAL_FEATURE_ANALYSIS_SCHEMA_VERSION,
  QA_PERSONAL_FEATURE_ANALYSIS_TIMEOUT_MS,
} from "./qa-personal-feature-analysis";
export {
  buildInlinedDilemmaTurnForSizeCompare,
  buildInlinedRealityBackgroundForSizeCompare,
  buildLegacyPfaTurnForSizeCompare,
  buildPfaRealityBackgroundReadonly,
  collectPfaUserRefs,
  decidePfaStatementSharing,
  maybeRefFormalDecisionGoal,
  measureDilemmaFieldRefNetSavings,
  measureStatementShareGroupNetSavings,
  PFA_FORMAL_DECISION_GOAL_REF,
  PFA_REALITY_STATEMENT_MODEL_SLICE,
  replayGroupSavingsFromBackground,
  serializePfaRealityBackgroundReadonly,
  resolvePfaUserFieldRef,
} from "./pfa-user-turn-payload";
export {
  buildPfaSemanticProjection,
  containsHanIdeograph,
  elementSlugExact,
  isSourceFieldAllowedForTerm,
  stemSlugFromSsot,
  branchSlugFromSsot,
  tenGodSlugFromSsot,
} from "./pfa-semantic-projection";
export {
  buildQaPersonalFeatureAnalysisDeveloperPrompt,
  QA_PERSONAL_FEATURE_ANALYSIS_DEVELOPER_PROMPT,
  QA_PERSONAL_FEATURE_ANALYSIS_PHASE,
} from "./qa-personal-feature-analysis-prompt";
export {
  createPersonalFeatureAnalysisBridge,
  runWithPersonalFeatureAnalysisBridge,
  runWithPersonalFeatureAnalysisBridgeAsync,
  kickPersonalFeatureAnalysisParallel,
  artifactToPersonalFeatureSseEvents,
  getPersonalFeatureAnalysisBridge,
} from "./personal-feature-analysis-bridge";
export type {
  PersonalFeatureAnalysisBridge,
  PersonalFeatureAnalysisSseEvent,
} from "./personal-feature-analysis-bridge";
export {
  computeReadinessProgress,
  computeInformationCollectionProgress,
} from "./understanding-state";
export {
  confirmUnderstandingAndFreeze,
  isFinalUnderstandingConfirmText,
  isFinalUnderstandingAddMoreText,
  sessionReadyForFinalConfirm,
} from "./confirm-and-freeze";
export {
  M22_REPORT_SCHEMA_VERSION,
  M22_SNAPSHOT_SCHEMA_VERSION,
  freezeIdFromBinding,
  buildReportIdempotencyKey,
  loadAuthoritativeFreeze,
  verifyFrozenSnapshot,
  createFrozenReportSnapshot,
  deepFreezeValue,
  reportBindingFromSnapshot,
  defaultGeneratePage,
  assertCompleteEightPageReport,
  generateEightPageReport,
  createOrGetReportJob,
  requestFreezeBoundEightPageReport,
  retryFreezeBoundEightPageReport,
  getCompletedFreezeBoundReport,
  prepareFreezeBoundFinalDelivery,
  completeFreezeBoundReportFromDeliveryPages,
  releaseFreezeBoundReportClaim,
  failFreezeBoundReportJob,
  __resetFreezeBoundReportInFlightForTests,
  __createClaimOpsForTests,
  FreezeBoundReportError,
} from "./freeze-bound-report";
export type {
  FreezeBoundReportJobStatus,
  ReportBinding,
  FrozenReportSnapshot,
  FreezeBoundReportPage,
  FreezeBoundReportJob,
  EightPageReport,
  FreezeBoundReportDeps,
  FreezeBoundReportResult,
  FreezeReportClaimOps,
} from "./freeze-bound-report";
