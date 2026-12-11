/**
 * Test-only adapter: produce a ModelAnswerDraft from the deterministic
 * classifier so existing handleUserMessage / adaptive-turn regressions do
 * not call OpenRouter. Production never imports this module.
 */
import {
  activeTargets,
  classifyAnswer,
  locateSourceQuote,
  writesFor,
} from "../../lib/poju/decision-intake/answer-interpretation";
import type { AdaptiveTurnTestHooks } from "../../lib/poju/decision-intake/adaptive-turn";
import type { AnswerInterpretationModelHook } from "../../lib/poju/decision-intake/answer-interpretation-model";
import {
  emptyPrimaryProfileStub,
  type PrimaryQaTestHook,
} from "../../lib/poju/decision-intake/primary-qa-model";
import type {
  DecisionUnderstandingModelOutput,
  UnderstandingModelTestHook,
} from "../../lib/poju/decision-intake/understanding-response-model";
import type { HandleInput } from "../../lib/poju/agent";
import type { ModelAnswerDraft } from "../../lib/poju/decision-intake/types";
import type { POJUSessionState } from "../../lib/poju/types";
import { bindClarificationCasApi } from "../../lib/poju/decision-intake/clarification-cas-bridge";
import {
  releaseClarificationClaimCas,
  reserveClarificationClaimCas,
} from "../../lib/poju/decision-intake/clarification-claim-cas";
import {
  authorizedRoleOptions,
  isActivePendingAnswerResolution,
  isCannotDetermineSelection,
  isClarificationRefusal,
  isRoleBindingReason,
  nextResolvingItem,
  parseCertaintyChoice,
  parseClarificationRoleChoice,
  parseConstraintConfirmChoice,
  parseDefinitionPatchChoice,
} from "../../lib/poju/decision-intake/pending-answer-resolution";
import type { PendingAnswerResolutionJudgment } from "../../lib/poju/decision-intake/pending-answer-resolution-primary";
import type { PendingAnswerResolution } from "../../lib/poju/decision-intake/types";
import {
  parseGoalChangeConfirmation,
  parseTopicReassessmentConfirmation,
} from "../../lib/poju/decision-intake/pending-intake-control";
import {
  resolveAwaitingConfirmationControl,
  type PendingControlResolution,
} from "../../lib/poju/decision-intake/pending-control-resolution";

// handleUserMessage tests skip executeAuthoritativeChatTurn — bind CAS here.
bindClarificationCasApi({
  reserveClarificationClaimCas,
  releaseClarificationClaimCas,
});

/** Quote the deterministic clause when it locates in the answer, else the whole answer. */
function completeClauseQuote(statement: string, candidate: string): string {
  return locateSourceQuote(candidate, statement).ok ? candidate : statement.trim();
}

export function deterministicModelAnswerDraft(input: {
  session: POJUSessionState;
  statement: string;
}): ModelAnswerDraft {
  const targets = activeTargets(input.session);
  const { cls, notes } = classifyAnswer({
    session: input.session,
    statement: input.statement,
    target: targets,
  });
  const writes = writesFor(cls, input.statement, targets, notes);
  const extracted_items: ModelAnswerDraft["extracted_items"] = [];
  const seen = new Set<string>();
  for (const write of writes) {
    if (
      write.kind !== "reality_fact" &&
      write.kind !== "constraint" &&
      write.kind !== "definition_patch"
    ) {
      continue;
    }
    // Prefer the constraint item; conversion re-adds the companion fact.
    if (write.kind === "reality_fact") {
      const hasConstraintTwin = writes.some(
        (other) => other.kind === "constraint" && other.statement === write.statement,
      );
      if (hasConstraintTwin) continue;
    }
    const quote = completeClauseQuote(input.statement, write.statement);
    const key = `${write.kind}:${quote}`;
    if (seen.has(key)) continue;
    seen.add(key);
    extracted_items.push({
      text: quote,
      semantic_kind: write.kind,
      role_hint: null,
      certainty:
        write.verification_level === "user_estimate"
          ? "estimated"
          : write.status === "unknown" || write.status === "declined"
            ? "unclear"
            : "explicit",
      source_quote: quote,
      constraint_category: write.kind === "constraint" ? "financial" : null,
      rigidity: write.kind === "constraint" ? "hard" : null,
      constraint_metadata_issue: null,
    });
  }
  return {
    classification: cls,
    extracted_items,
    unresolved_aspects: [],
    explanation: notes.join("; "),
    // Deterministic fixture never invents a goal target; scripted Primary/hooks must set this.
    goal_change_target_quote: null,
  };
}

export const deterministicAnswerModelHook: AnswerInterpretationModelHook = (input) =>
  deterministicModelAnswerDraft({
    session: input.session,
    statement: input.statement,
  });

/**
 * TEST-ONLY: map Goal/Topic confirm NL → structured pending_control_resolution
 * via the deprecated H5-R1 parsers. Production never imports this.
 */
export function synthesizePendingControlResolutionForTests(input: {
  session: POJUSessionState;
  statement: string;
}): PendingControlResolution | null {
  const awaiting = resolveAwaitingConfirmationControl(input.session);
  if (!awaiting) return null;
  // resolveAwaitingConfirmationControl already requires a resolved goal target.
  const choice =
    awaiting.kind === "goal_change"
      ? parseGoalChangeConfirmation(input.statement)
      : parseTopicReassessmentConfirmation(input.statement);
  if (choice === "confirm") {
    return {
      control_id: awaiting.item_id,
      control_kind: awaiting.kind,
      resolution: "accept",
      intent_certainty: "explicit",
      evidence_summary: "test_bridge_synthesized_control_accept",
    };
  }
  if (choice === "decline") {
    return {
      control_id: awaiting.item_id,
      control_kind: awaiting.kind,
      resolution: "decline",
      intent_certainty: "explicit",
      evidence_summary: "test_bridge_synthesized_control_decline",
    };
  }
  return {
    control_id: awaiting.item_id,
    control_kind: awaiting.kind,
    resolution: "uncertain",
    intent_certainty: "ambiguous",
    evidence_summary: "test_bridge_synthesized_control_uncertain",
  };
}

/**
 * TEST-ONLY: map clarification NL → structured pending_answer_resolution via the
 * deprecated parsers. Production never imports this; H5-R2 production uses Primary.
 */
export function synthesizePendingAnswerResolutionForTests(input: {
  session: POJUSessionState;
  statement: string;
}): PendingAnswerResolutionJudgment | null {
  const pending = input.session.pending_answer_resolution;
  if (!isActivePendingAnswerResolution(pending)) return null;
  const item = nextResolvingItem(pending as PendingAnswerResolution);
  if (!item) return null;

  const base = {
    item_id: item.item_id,
    source_turn_id: item.source_turn_id,
    evidence_summary: "test_bridge_synthesized_from_legacy_parser",
  };

  if (isClarificationRefusal(input.statement)) {
    return { ...base, resolution: "refuse", role_code: null };
  }

  if (isRoleBindingReason(item.reason)) {
    if (isCannotDetermineSelection(input.statement)) {
      return { ...base, resolution: "cannot_determine", role_code: null };
    }
    const options = authorizedRoleOptions(
      input.session,
      item.authorized_role_codes,
    );
    const parsed = parseClarificationRoleChoice(input.statement, options);
    if (!parsed.ok) {
      if (parsed.reason === "refused") {
        return { ...base, resolution: "refuse", role_code: null };
      }
      return { ...base, resolution: "unclear", role_code: null };
    }
    return {
      ...base,
      resolution: "select_role",
      role_code: parsed.role_code,
    };
  }

  if (item.reason === "unclear_certainty") {
    // Option "3 / 目前无法确定" is cannot_determine; free-form hedges stay unclear.
    if (isCannotDetermineSelection(input.statement)) {
      return { ...base, resolution: "cannot_determine", role_code: null };
    }
    const parsed = parseCertaintyChoice(input.statement);
    if (!parsed.ok) {
      if (parsed.reason === "refused") {
        return { ...base, resolution: "refuse", role_code: null };
      }
      return { ...base, resolution: "unclear", role_code: null };
    }
    if (parsed.certainty === "unclear") {
      return { ...base, resolution: "unclear", role_code: null };
    }
    return {
      ...base,
      resolution: parsed.certainty === "explicit" ? "explicit" : "estimated",
      role_code: null,
    };
  }

  if (item.reason === "estimated_constraint_not_persistable") {
    const parsed = parseConstraintConfirmChoice(input.statement);
    if (!parsed.ok) {
      if (parsed.reason === "refused") {
        return { ...base, resolution: "refuse", role_code: null };
      }
      return { ...base, resolution: "unclear", role_code: null };
    }
    if (parsed.confirmed) {
      return { ...base, resolution: "confirm_constraint", role_code: null };
    }
    if (parsed.still_uncertain) {
      return { ...base, resolution: "still_uncertain", role_code: null };
    }
    return { ...base, resolution: "keep_estimate", role_code: null };
  }

  if (item.reason === "definition_patch_not_persistable") {
    const parsed = parseDefinitionPatchChoice(input.statement);
    if (!parsed.ok) {
      if (parsed.reason === "refused") {
        return { ...base, resolution: "refuse", role_code: null };
      }
      return { ...base, resolution: "unclear", role_code: null };
    }
    return { ...base, resolution: "definition_as_fact", role_code: null };
  }

  return { ...base, resolution: "unclear", role_code: null };
}

/**
 * TEST-ONLY H5-R3 bridge. Production never imports this.
 * Default intake kind is a substantive answer so offline regressions are not
 * fail-closed. When a topic_hypothesis is present, stakeholder_relevance is
 * uncertain unless the hook already set it. Does not invent a high-confidence topic.
 */
function synthesizeH5R3PrimaryFixtureFields<T extends Record<string, unknown>>(raw: T): T {
  const intake_protection_resolution =
    raw.intake_protection_resolution == null
      ? {
          kind: "valid_answer",
          evidence_summary: "test_bridge_default_valid_answer",
        }
      : raw.intake_protection_resolution;
  const conflict_clarification_resolution =
    Object.prototype.hasOwnProperty.call(raw, "conflict_clarification_resolution")
      ? raw.conflict_clarification_resolution
      : null;
  const path = raw.investigation_path;
  if (!path || typeof path !== "object" || Array.isArray(path)) {
    return {
      ...raw,
      intake_protection_resolution,
      conflict_clarification_resolution,
    };
  }
  const pathRecord = { ...(path as Record<string, unknown>) };
  const topic = pathRecord.topic_hypothesis;
  if (topic && typeof topic === "object" && !Array.isArray(topic)) {
    const topicRecord = topic as Record<string, unknown>;
    if (topicRecord.stakeholder_relevance == null) {
      pathRecord.topic_hypothesis = {
        ...topicRecord,
        stakeholder_relevance: "uncertain",
      };
    }
  }
  return {
    ...raw,
    intake_protection_resolution,
    conflict_clarification_resolution,
    investigation_path: pathRecord,
  };
}

/**
 * Deterministic Understanding hook for offline regressions.
 * Picks a legal candidate (prefer code plan / rank hint) and authors NL —
 * does not call OpenRouter. Production never imports this module.
 */
export const deterministicUnderstandingModelHook: UnderstandingModelTestHook = (
  input,
) => {
  const pick =
    (input.plan?.candidate_id &&
    input.legal_candidate_ids.includes(input.plan.candidate_id)
      ? input.plan.candidate_id
      : null) ??
    input.legal_candidate_ids[0] ??
    null;
  const question =
    (pick && pick === input.plan?.candidate_id
      ? input.plan?.question_text
      : null) ||
    (pick
      ? `为推进当前决策理解，请补充与「${pick}」相关的关键信息。`
      : null);
  const layer = input.understanding.current_intake_layer ?? "problem_understanding";
  const out: DecisionUnderstandingModelOutput = {
    current_understanding_narrative:
      input.understanding.current_understanding.summary?.length >= 12 &&
      !/^Decision:\s*/i.test(input.understanding.current_understanding.summary) &&
      !/Open needs:\s*\d+/i.test(input.understanding.current_understanding.summary)
        ? input.understanding.current_understanding.summary
        : "我正在结合你的处境整理决策理解，并只追问对报告判断真正有影响的信息。",
    understood_labels: [],
    need_to_understand: [
      {
        label: question || "确认当前理解是否足够进入下一层",
        priority: "P0",
        necessity: "required",
        why_it_matters: "支撑当前调查层次推进",
        related_dir_ids: input.plan?.dir_ids?.slice(0, 3) ?? [],
      },
    ],
    personal_pattern_insight: { status: "none", insights: [] },
    problem_understanding_assessment: {
      statement: "deterministic_hook",
      supporting_fact_ids: [],
      unresolved_ambiguities: [],
      sufficient_proposal: layer !== "problem_understanding",
    },
    desired_outcome_assessment: {
      statement: "deterministic_hook",
      supporting_fact_ids: [],
      unresolved_ambiguities: [],
      sufficient_proposal:
        layer === "report_details" || layer === "final_understanding_review",
    },
    report_coverage_assessment: {
      missing_required_sections: [],
      notes: "deterministic_hook",
    },
    current_intake_layer: layer,
    next_question: {
      selected_candidate_id: pick,
      question_text: question,
      rationale: "deterministic_understanding_hook",
    },
    suggested_replies: [
      { label: "可以补充", value: "我可以补充更多细节" },
      { label: "暂时不确定", value: "我暂时不确定，先记为未知" },
      { label: "先确认理解", value: "目前理解基本准确，我们可以继续" },
    ],
    // Keep response_text === question so M1 regressions that assert
    // assistant content == plan.question_text still hold offline.
    response_text: question
      ? question
      : "【理解确认】当前关键信息已足够。请确认以上理解是否正确；确认后进入下一阶段。",
  };
  return out;
};

/**
 * DI2.1 ordinary path: one Primary Q&A hook (joint interpretation + understanding).
 * Legacy interpret / understanding hooks remain for conflict/pending special paths.
 */
export const deterministicPrimaryQaModelHook: PrimaryQaTestHook = async (input) => {
  const answer_interpretation = deterministicModelAnswerDraft({
    session: input.session,
    statement: input.user_statement,
  });
  /**
   * Primary runs pre-write. For offline M1 stability: propose only the
   * currently-sent candidate (when legal). After this turn's AnswerEvent write
   * that candidate is typically answered → post-DC revalidation drops it →
   * continueEnrich keeps the post-write code Gate plan (exact M1 wording /
   * conflict bind). init_only has no current answer target — use understanding
   * hook pick among legal candidates.
   */
  const currentCand =
    !input.init_only
      ? input.plan?.candidate_id ??
        input.understanding.next_question_plan?.candidate_id ??
        null
      : null;
  const understandingOut = deterministicUnderstandingModelHook({
    session: input.session,
    understanding: input.understanding,
    plan: input.plan,
    legal_candidate_ids: input.legal_candidate_ids,
    legal_candidates: input.legal_candidates,
    profile: emptyPrimaryProfileStub(),
    locale: input.locale,
    init_only: input.init_only,
    user_statement: input.user_statement,
  });
  const prefs: Array<{
    candidate_id: string;
    question_text: string;
    rationale: string;
  }> = [];
  if (
    currentCand &&
    input.legal_candidate_ids.includes(currentCand) &&
    input.plan?.question_text?.trim()
  ) {
    prefs.push({
      candidate_id: currentCand,
      question_text: input.plan.question_text.trim(),
      rationale: "deterministic_primary_current_sent",
    });
  } else if (
    understandingOut.next_question.selected_candidate_id &&
    understandingOut.next_question.question_text
  ) {
    prefs.push({
      candidate_id: understandingOut.next_question.selected_candidate_id,
      question_text: understandingOut.next_question.question_text,
      rationale: understandingOut.next_question.rationale || "deterministic_primary",
    });
  } else if (input.legal_candidate_ids[0]) {
    prefs.push({
      candidate_id: input.legal_candidate_ids[0],
      question_text: `为推进当前决策理解，请补充与「${input.legal_candidate_ids[0]}」相关的关键信息。`,
      rationale: "deterministic_primary_fallback",
    });
  }
  return synthesizeH5R3PrimaryFixtureFields({
    answer_interpretation,
    understanding: {
      current_understanding_narrative:
        understandingOut.current_understanding_narrative,
      understood_labels: understandingOut.understood_labels,
      need_to_understand: understandingOut.need_to_understand,
      problem_understanding_assessment:
        understandingOut.problem_understanding_assessment,
      desired_outcome_assessment: understandingOut.desired_outcome_assessment,
      report_coverage_assessment: understandingOut.report_coverage_assessment,
      current_intake_layer: understandingOut.current_intake_layer,
    },
    question_preferences: prefs,
    response: {
      // Keep response aligned with top pref. When that pref dies post-write,
      // enrich replaces response_text with the code Gate plan wording.
      response_text: prefs[0]?.question_text || understandingOut.response_text,
      suggested_replies: understandingOut.suggested_replies,
    },
    pending_control_resolution: synthesizePendingControlResolutionForTests({
      session: input.session,
      statement: input.user_statement,
    }),
    pending_answer_resolution: synthesizePendingAnswerResolutionForTests({
      session: input.session,
      statement: input.user_statement,
    }),
  });
};

/**
 * Bridge a legacy interpretAnswerModel override into PrimaryQaTestHook so
 * DI21-B special/ordinary paths still receive the test's custom draft.
 */
export function primaryQaHookFromInterpret(
  interpretHook: AnswerInterpretationModelHook,
  understandingHook: UnderstandingModelTestHook = deterministicUnderstandingModelHook,
): PrimaryQaTestHook {
  return async (input) => {
    const draftOrRaw = await interpretHook({
      session: input.session,
      statement: input.user_statement,
      source_turn_id: "",
      locale: input.locale,
      context: input.answer_interpretation_context,
    });
    // Preserve fail-closed: never heal a custom interpret hook's non-draft /
    // raw-string / incomplete payload into a silent deterministic success.
    if (typeof draftOrRaw === "string") {
      return draftOrRaw as unknown as Awaited<ReturnType<PrimaryQaTestHook>>;
    }
    if (
      !draftOrRaw ||
      typeof draftOrRaw !== "object" ||
      Array.isArray(draftOrRaw) ||
      !("classification" in (draftOrRaw as object))
    ) {
      return draftOrRaw as unknown as Awaited<ReturnType<PrimaryQaTestHook>>;
    }
    const answer_interpretation = draftOrRaw as ModelAnswerDraft;
    const understandingOut = await understandingHook({
      session: input.session,
      understanding: input.understanding,
      plan: input.plan,
      legal_candidate_ids: input.legal_candidate_ids,
      legal_candidates: input.legal_candidates,
      profile: emptyPrimaryProfileStub(),
      locale: input.locale,
      init_only: input.init_only,
      user_statement: input.user_statement,
    });
    // Ordered prefs: selected first, then remaining legal ids (Primary-era).
    // Post-write revalidation drops answered / illegal survivors.
    const prefs: Array<{
      candidate_id: string;
      question_text: string;
      rationale: string;
    }> = [];
    const selectedId = understandingOut.next_question.selected_candidate_id?.trim() || null;
    const selectedText = understandingOut.next_question.question_text?.trim() || null;
    if (selectedId && selectedText && input.legal_candidate_ids.includes(selectedId)) {
      prefs.push({
        candidate_id: selectedId,
        question_text: selectedText,
        rationale:
          understandingOut.next_question.rationale || "bridged_primary_from_interpret",
      });
    }
    for (const id of input.legal_candidate_ids) {
      if (!id || prefs.some((p) => p.candidate_id === id)) continue;
      const fromPayload = input.legal_candidates.find((c) => c.candidate_id === id);
      prefs.push({
        candidate_id: id,
        question_text:
          (fromPayload && "template_question" in fromPayload
            ? String(
                (fromPayload as { template_question?: string }).template_question ?? "",
              ).trim()
            : "") ||
          (input.plan?.candidate_id === id ? input.plan.question_text.trim() : "") ||
          `为推进当前决策理解，请补充与「${id}」相关的关键信息。`,
        rationale: "bridged_primary_legal_tail",
      });
    }
    // Ordinary non-init: prefer "current sent dies post-write" so Gate plan
    // wording / conflict bind win after revalidation (M1 Primary-era).
    if (!input.init_only) {
      const currentCand =
        input.plan?.candidate_id ??
        input.understanding.next_question_plan?.candidate_id ??
        null;
      if (
        currentCand &&
        input.legal_candidate_ids.includes(currentCand) &&
        input.plan?.question_text?.trim()
      ) {
        const rest = prefs.filter((p) => p.candidate_id !== currentCand);
        prefs.length = 0;
        prefs.push({
          candidate_id: currentCand,
          question_text: input.plan.question_text.trim(),
          rationale: "bridged_primary_current_sent",
        });
        prefs.push(...rest);
      }
    }
    return synthesizeH5R3PrimaryFixtureFields({
      answer_interpretation,
      understanding: {
        current_understanding_narrative:
          understandingOut.current_understanding_narrative,
        understood_labels: understandingOut.understood_labels,
        need_to_understand: understandingOut.need_to_understand,
        problem_understanding_assessment:
          understandingOut.problem_understanding_assessment,
        desired_outcome_assessment: understandingOut.desired_outcome_assessment,
        report_coverage_assessment: understandingOut.report_coverage_assessment,
        current_intake_layer: understandingOut.current_intake_layer,
      },
      question_preferences: prefs,
      response: {
        response_text:
          prefs[0]?.question_text || understandingOut.response_text,
        suggested_replies: understandingOut.suggested_replies,
      },
      pending_control_resolution: synthesizePendingControlResolutionForTests({
        session: input.session,
        statement: input.user_statement,
      }),
      pending_answer_resolution: synthesizePendingAnswerResolutionForTests({
        session: input.session,
        statement: input.user_statement,
      }),
    });
  };
}

export function mergeAnswerInterpretationTestHooks(
  hooks?: AdaptiveTurnTestHooks,
): AdaptiveTurnTestHooks {
  const interpretAnswerModel =
    hooks?.interpretAnswerModel ?? deterministicAnswerModelHook;
  const understandingResponseModel =
    hooks?.understandingResponseModel ?? deterministicUnderstandingModelHook;
  // Prefer explicit primaryQaModel; otherwise bridge interpret overrides into Primary
  // so DI21-B production path still sees per-test answer_interpretation drafts.
  const primaryQaModel =
    hooks?.primaryQaModel ??
    (hooks?.interpretAnswerModel
      ? primaryQaHookFromInterpret(interpretAnswerModel, understandingResponseModel)
      : deterministicPrimaryQaModelHook);
  return {
    ...hooks,
    interpretAnswerModel,
    understandingResponseModel,
    primaryQaModel,
  };
}

export function withDeterministicAnswerModelHook<
  T extends { test_hooks?: AdaptiveTurnTestHooks },
>(input: T): T {
  return {
    ...input,
    test_hooks: mergeAnswerInterpretationTestHooks(input.test_hooks),
  };
}

export function withDeterministicHandleHooks<T extends HandleInput>(input: T): T {
  return {
    ...input,
    __testOnlyM1Hooks: mergeAnswerInterpretationTestHooks(input.__testOnlyM1Hooks),
  };
}
