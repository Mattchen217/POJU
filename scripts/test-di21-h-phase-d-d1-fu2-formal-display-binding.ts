/**
 * DI21-H Phase D D1-FU2 — formal display ↔ last_sent binding chain.
 *
 * Covers finalizer metadata recompute (no stale plan_id inheritance),
 * agent displayedAskPlanId pass-through branches, and finalizer→projection.
 *
 *   node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-h-phase-d-d1-fu2-formal-display-binding.ts
 *
 * Offline only — no Live / Luna / OpenRouter.
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import {
  finalizeCollectingAssistantMessage,
  resolveAuthorizedAskPlanIdForStamp,
} from "../lib/poju/decision-intake/collecting-assistant-finalize";
import {
  projectDecisionUnderstandingBox,
  projectFormalQuestionSent,
} from "../lib/poju/decision-intake/ui-projection";
import { provenanceForKind } from "../lib/poju/decision-intake/conversation-provenance";
import { createInitialAgentState } from "../lib/poju/agent-state";
import { createDefaultControlPlane } from "../lib/poju/decision-context/control-plane";
import { ensureDecisionBlueprint } from "../lib/poju/decision-intake/blueprint";
import {
  buildUnderstandingState,
  refreshDecisionUnderstanding,
} from "../lib/poju/decision-intake/understanding-state";
import { bindClarificationCasApi } from "../lib/poju/decision-intake/clarification-cas-bridge";
import {
  releaseClarificationClaimCas,
  reserveClarificationClaimCas,
} from "../lib/poju/decision-intake/clarification-claim-cas";
import type { CollectingDcTurnResult } from "../lib/poju/collecting-dc-turn";
import type { DecisionContext } from "../lib/poju/decision-context/types";
import type { POJUSessionState } from "../lib/poju/types";
import type {
  AdaptiveQuestionPlan,
  FormalAskAudit,
  PendingAnswerResolution,
  PrimaryPartialSubstatus,
  UnderstandingState,
} from "../lib/poju/decision-intake/types";
import { testSessionState } from "./fixtures/intake-r6-session";
import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";

installIntakeR6TestGlobals("dev_d1_fu2_fu1_binding");
bindClarificationCasApi({
  reserveClarificationClaimCas,
  releaseClarificationClaimCas,
});

let passed = 0;
let failed = 0;
const pendingChecks: Array<{
  label: string;
  fn: () => void | Promise<void>;
}> = [];

function check(label: string, fn: () => void | Promise<void>) {
  pendingChecks.push({ label, fn });
}

function baseSession(messages: POJUSessionState["messages"]): POJUSessionState {
  return {
    session_id: "s_fu2",
    original_question: "两项目择一",
    locked_output_locale: "en",
    messages,
    decision_understanding: {
      understanding_id: "u",
      session_id: "s_fu2",
      context_id: "c",
      context_version: 1,
      blueprint_version: 1,
      built_at: "2026-12-17T12:00:00.000Z",
      current_understanding: {
        summary: "s",
        decision_question: "两项目择一",
        confirmed_briefs: [],
        unconfirmed_briefs: [],
        analysis_briefs: [],
        conflict_briefs: [],
        confidence: "low",
      },
      understood: { items: [] },
      need_to_understand: { items: [] },
      answered_pending_confirmation: { items: [] },
      personal_pattern_insight: { status: "none", insights: [] },
      next_question_plan: null,
      readiness: { verdict: "continue", can_ask: true, reasons: [] },
      budget: {
        soft_budget_limit: 6,
        hard_budget_limit: 10,
        session_asked_count: 1,
        review_cycle: 1,
        cycle_base_asked: 0,
        remaining_hard_budget: 9,
        depth_by_dir: {},
      },
      last_sent_question: null,
    } as UnderstandingState,
  } as unknown as POJUSessionState;
}

function assistantWithStaleMeta(content: string): POJUSessionState["messages"][number] {
  return {
    role: "assistant",
    content,
    timestamp: "2026-12-17T12:01:00.000Z",
    client_id: "a_fu2",
    meta: {
      di2_authorized_ask_plan_id: "plan_stale_old",
      m1_authorized_question: true,
      di2_authorized_ask_displayed: true,
      conversation_provenance: provenanceForKind("assistant_formal_question"),
    },
  };
}

console.log("D1-FU2 resolveAuthorizedAskPlanIdForStamp");
check("rejects null/empty/whitespace; preserves raw non-empty id", () => {
  assert.equal(resolveAuthorizedAskPlanIdForStamp(null), null);
  assert.equal(resolveAuthorizedAskPlanIdForStamp(undefined), null);
  assert.equal(resolveAuthorizedAskPlanIdForStamp(""), null);
  assert.equal(resolveAuthorizedAskPlanIdForStamp("   "), null);
  assert.equal(resolveAuthorizedAskPlanIdForStamp("plan_x"), "plan_x");
  // Do not rewrite — keep original bytes when valid.
  assert.equal(resolveAuthorizedAskPlanIdForStamp("plan_x "), "plan_x ");
});

console.log("D1-FU2 finalizer A–F");
check("A authorized + valid plan id overwrites stale plan id", () => {
  const session = baseSession([assistantWithStaleMeta("formal Q")]);
  const out = finalizeCollectingAssistantMessage({
    session,
    session_id: session.session_id,
    authorized_ask_displayed: true,
    authorized_ask_plan_id: "plan_this_turn",
    natural_reply_displayed: false,
  });
  const meta = out.messages[out.messages.length - 1]!.meta!;
  assert.equal(meta.di2_authorized_ask_plan_id, "plan_this_turn");
  assert.notEqual(meta.di2_authorized_ask_plan_id, "plan_stale_old");
  assert.equal(meta.m1_authorized_question, true);
  assert.equal(meta.di2_authorized_ask_displayed, true);
  assert.equal(meta.conversation_provenance?.kind, "assistant_formal_question");
});

check("B authorized + plan id null clears stale plan and does not stamp m1", () => {
  const session = baseSession([assistantWithStaleMeta("formal Q")]);
  const out = finalizeCollectingAssistantMessage({
    session,
    session_id: session.session_id,
    authorized_ask_displayed: true,
    authorized_ask_plan_id: null,
    natural_reply_displayed: false,
  });
  const meta = out.messages[out.messages.length - 1]!.meta!;
  assert.equal(meta.di2_authorized_ask_plan_id, undefined);
  assert.equal(meta.m1_authorized_question, undefined);
  assert.equal(meta.di2_authorized_ask_displayed, true);
  assert.equal(meta.conversation_provenance?.kind, "assistant_formal_question");
});

check("C authorized + omitted plan id clears stale plan and does not stamp m1", () => {
  const session = baseSession([assistantWithStaleMeta("formal Q")]);
  const out = finalizeCollectingAssistantMessage({
    session,
    session_id: session.session_id,
    authorized_ask_displayed: true,
    natural_reply_displayed: false,
  });
  const meta = out.messages[out.messages.length - 1]!.meta!;
  assert.equal(meta.di2_authorized_ask_plan_id, undefined);
  assert.equal(meta.m1_authorized_question, undefined);
  assert.equal(meta.di2_authorized_ask_displayed, true);
  assert.equal(meta.conversation_provenance?.kind, "assistant_formal_question");
});

check("D authorized + empty/whitespace plan id clears association keys", () => {
  for (const bad of ["", "   ", "\t"]) {
    const session = baseSession([assistantWithStaleMeta("formal Q")]);
    const out = finalizeCollectingAssistantMessage({
      session,
      session_id: session.session_id,
      authorized_ask_displayed: true,
      authorized_ask_plan_id: bad,
      natural_reply_displayed: false,
    });
    const meta = out.messages[out.messages.length - 1]!.meta!;
    assert.equal(meta.di2_authorized_ask_plan_id, undefined, JSON.stringify(bad));
    assert.equal(meta.m1_authorized_question, undefined, JSON.stringify(bad));
    assert.equal(meta.di2_authorized_ask_displayed, true, JSON.stringify(bad));
    assert.equal(
      meta.conversation_provenance?.kind,
      "assistant_formal_question",
      JSON.stringify(bad),
    );
  }
});

check("E unauthorized clears stale plan id and m1", () => {
  const session = baseSession([assistantWithStaleMeta("status shell")]);
  const out = finalizeCollectingAssistantMessage({
    session,
    session_id: session.session_id,
    authorized_ask_displayed: false,
    authorized_ask_plan_id: "plan_should_ignore",
    natural_reply_displayed: false,
  });
  const meta = out.messages[out.messages.length - 1]!.meta!;
  assert.equal(meta.di2_authorized_ask_plan_id, undefined);
  assert.equal(meta.m1_authorized_question, undefined);
  assert.equal(meta.di2_authorized_ask_displayed, false);
  assert.notEqual(meta.conversation_provenance?.kind, "assistant_formal_question");
});

check("F natural-only does not keep stale association metadata", () => {
  const session = baseSession([assistantWithStaleMeta("Natural reply only.")]);
  const out = finalizeCollectingAssistantMessage({
    session,
    session_id: session.session_id,
    authorized_ask_displayed: false,
    natural_reply_displayed: true,
  });
  const meta = out.messages[out.messages.length - 1]!.meta!;
  assert.equal(meta.di2_authorized_ask_plan_id, undefined);
  assert.equal(meta.m1_authorized_question, undefined);
  assert.equal(meta.di2_authorized_ask_displayed, false);
  assert.equal(meta.di2_natural_reply_displayed, true);
  assert.equal(meta.conversation_provenance?.kind, "assistant_natural_response");
  // Projection must not treat this as a formal question.
  const withUser: POJUSessionState = {
    ...out,
    messages: [
      {
        role: "user",
        content: "hi",
        timestamp: "2026-12-17T12:00:00.000Z",
        client_id: "u_nat",
      },
      out.messages[out.messages.length - 1]!,
    ],
    decision_understanding: {
      ...(out.decision_understanding as UnderstandingState),
      last_sent_question: {
        question_text: "Stale formal",
        plan_id: "plan_stale_old",
        direction_id: "d",
        dir_ids: ["DIR-DEF-OUTCOME"],
        ddr_ids: [],
        need_ids: ["need:dc:DIR-DEF-OUTCOME"],
        turn_id: "u_nat",
      },
    },
  };
  const box = projectDecisionUnderstandingBox(withUser);
  assert.equal(box.formal_question_sent, null);
  assert.equal(box.current_question, null);
  assert.equal(box.current_focus_label, null);
});

console.log("D1-FU2 finalizer → projection e2e");
check("stale meta + authorized without plan id → projection null", () => {
  const session = baseSession([
    {
      role: "user",
      content: "user",
      timestamp: "2026-12-17T12:00:00.000Z",
      client_id: "u_e2e",
    },
    assistantWithStaleMeta("Displayed shell"),
  ]);
  const finalized = finalizeCollectingAssistantMessage({
    session,
    session_id: session.session_id,
    authorized_ask_displayed: true,
    authorized_ask_plan_id: null,
    natural_reply_displayed: false,
  });
  const last = finalized.messages[finalized.messages.length - 1]!;
  assert.equal(last.meta?.di2_authorized_ask_plan_id, undefined);
  assert.equal(last.meta?.m1_authorized_question, undefined);

  const forProject: POJUSessionState = {
    ...finalized,
    decision_understanding: {
      ...(finalized.decision_understanding as UnderstandingState),
      last_sent_question: {
        question_text: "Old last sent must not project",
        plan_id: "plan_stale_old",
        direction_id: "d",
        dir_ids: ["DIR-DEF-OUTCOME"],
        ddr_ids: [],
        need_ids: ["need:dc:DIR-DEF-OUTCOME"],
        turn_id: "u_e2e",
      },
      need_to_understand: {
        items: [
          {
            kind: "dir_based",
            dir_id: "DIR-DEF-OUTCOME",
            need_id: "need:dc:DIR-DEF-OUTCOME",
            ddr_ids: [],
            direction_id: "d",
            priority: "P0",
            why: "x",
            missing_content: "Alpha domain marker for outcomes",
            may_affect_p5_ranking: true,
            gap_type: "unknown",
            must_continue: true,
          },
        ],
      },
    } as UnderstandingState,
  };
  const box = projectDecisionUnderstandingBox(forProject);
  assert.equal(box.formal_question_sent, null);
  assert.equal(box.current_question, null);
  assert.equal(box.current_focus_label, null);
  assert.equal(projectFormalQuestionSent(forProject), null);
});

check("bound plan id after finalizer projects exact last_sent text", () => {
  const exact = "Exact bound formal question text";
  const session = baseSession([
    {
      role: "user",
      content: "user",
      timestamp: "2026-12-17T12:00:00.000Z",
      client_id: "u_bound",
    },
    assistantWithStaleMeta(exact),
  ]);
  const finalized = finalizeCollectingAssistantMessage({
    session,
    session_id: session.session_id,
    authorized_ask_displayed: true,
    authorized_ask_plan_id: "plan_bound_now",
    natural_reply_displayed: false,
  });
  assert.equal(
    finalized.messages[finalized.messages.length - 1]!.meta
      ?.di2_authorized_ask_plan_id,
    "plan_bound_now",
  );
  const forProject: POJUSessionState = {
    ...finalized,
    decision_understanding: {
      ...(finalized.decision_understanding as UnderstandingState),
      last_sent_question: {
        question_text: exact,
        plan_id: "plan_bound_now",
        direction_id: "d",
        dir_ids: ["DIR-DEF-OUTCOME"],
        ddr_ids: [],
        need_ids: ["need:dc:DIR-DEF-OUTCOME"],
        turn_id: "u_bound",
      },
      need_to_understand: {
        items: [
          {
            kind: "dir_based",
            dir_id: "DIR-DEF-OUTCOME",
            need_id: "need:dc:DIR-DEF-OUTCOME",
            ddr_ids: [],
            direction_id: "d",
            priority: "P0",
            why: "x",
            missing_content: "Alpha domain marker for outcomes",
            may_affect_p5_ranking: true,
            gap_type: "unknown",
            must_continue: true,
          },
        ],
      },
      next_question_plan: {
        plan_id: "plan_bound_now",
        question_text: exact,
        direction_id: "d",
        dir_ids: ["DIR-DEF-OUTCOME"],
        need_ids: ["need:dc:DIR-DEF-OUTCOME"],
        missing_info: "Alpha domain marker for outcomes",
      },
    } as UnderstandingState,
  };
  const box = projectDecisionUnderstandingBox(forProject);
  assert.equal(box.formal_question_sent, exact);
  assert.equal(box.current_question, exact);
  assert.match(box.current_focus_label ?? "", /Alpha/);
});

check("legacy m1 path still works only with matching turn_id", () => {
  const exact = "Legacy exact question";
  const ok: POJUSessionState = {
    ...baseSession([
      {
        role: "user",
        content: "user",
        timestamp: "2026-12-17T12:00:00.000Z",
        client_id: "u_legacy",
      },
      {
        role: "assistant",
        content: exact,
        timestamp: "2026-12-17T12:01:00.000Z",
        client_id: "a_legacy",
        meta: {
          m1_authorized_question: true,
          conversation_provenance: provenanceForKind("assistant_formal_question"),
        },
      },
    ]),
    decision_understanding: {
      ...(baseSession([]).decision_understanding as UnderstandingState),
      last_sent_question: {
        question_text: exact,
        plan_id: "plan_legacy",
        direction_id: "d",
        dir_ids: ["DIR-DEF-OUTCOME"],
        ddr_ids: [],
        need_ids: ["need:dc:DIR-DEF-OUTCOME"],
        turn_id: "u_legacy",
      },
      next_question_plan: {
        plan_id: "plan_legacy",
        question_text: exact,
        direction_id: "d",
        dir_ids: ["DIR-DEF-OUTCOME"],
        need_ids: ["need:dc:DIR-DEF-OUTCOME"],
        missing_info: "Alpha domain marker for outcomes",
      },
      need_to_understand: {
        items: [
          {
            kind: "dir_based",
            dir_id: "DIR-DEF-OUTCOME",
            need_id: "need:dc:DIR-DEF-OUTCOME",
            ddr_ids: [],
            direction_id: "d",
            priority: "P0",
            why: "x",
            missing_content: "Alpha domain marker for outcomes",
            may_affect_p5_ranking: true,
            gap_type: "unknown",
            must_continue: true,
          },
        ],
      },
    } as UnderstandingState,
  };
  assert.equal(projectDecisionUnderstandingBox(ok).formal_question_sent, exact);

  const bad = {
    ...ok,
    messages: [
      ok.messages[0],
      ok.messages[1],
    ],
    decision_understanding: {
      ...ok.decision_understanding!,
      last_sent_question: {
        ...ok.decision_understanding!.last_sent_question!,
        turn_id: "u_other_turn",
      },
    },
  } as POJUSessionState;
  assert.equal(projectDecisionUnderstandingBox(bad).formal_question_sent, null);
});

const PENDING_PARTIAL: PrimaryPartialSubstatus = {
  model: "model_success",
  natural_response: "validated",
  understanding: "validated",
  question_preferences: "valid",
  post_dc_candidate_validation: "passed",
  formal_ask: "pending_send",
};

const PENDING_AUDIT: FormalAskAudit = {
  selected_need_id: "need:dc:DIR-DEF-OUTCOME",
  formal_question_present: true,
  stage: "scope_budget",
  status: "pending",
  reason: null,
  assessment_status: "relevant_now",
  dc_context_version: 1,
  blueprint_version: 1,
};

function assertAuthorizedWithoutAssociationKeys(
  meta: NonNullable<POJUSessionState["messages"][number]["meta"]>,
  label: string,
) {
  assert.equal(meta.di2_authorized_ask_displayed, true, label);
  assert.equal(meta.conversation_provenance?.kind, "assistant_formal_question", label);
  assert.equal(meta.di2_primary_partial?.formal_ask, "authorized", label);
  assert.equal(meta.di2_formal_ask_audit?.status, "sent", label);
  assert.equal(meta.di2_formal_ask_audit?.stage, "sent", label);
  assert.equal(meta.m1_authorized_question, undefined, label);
  assert.equal(meta.di2_authorized_ask_plan_id, undefined, label);
}

console.log("D1-FU2-FU1 finalizer authorization vs plan-id binding");
check("FU1-A authorized + null plan id keeps display facts, no association keys", () => {
  const session = baseSession([assistantWithStaleMeta("formal Q")]);
  const out = finalizeCollectingAssistantMessage({
    session,
    session_id: session.session_id,
    authorized_ask_displayed: true,
    authorized_ask_plan_id: null,
    natural_reply_displayed: false,
    primary_partial: PENDING_PARTIAL,
    formal_ask_audit: PENDING_AUDIT,
    mark_audit_sent: true,
  });
  assertAuthorizedWithoutAssociationKeys(
    out.messages[out.messages.length - 1]!.meta!,
    "FU1-A",
  );
});

check("FU1-B authorized + omitted plan id keeps display facts, no association keys", () => {
  const session = baseSession([assistantWithStaleMeta("formal Q")]);
  const out = finalizeCollectingAssistantMessage({
    session,
    session_id: session.session_id,
    authorized_ask_displayed: true,
    natural_reply_displayed: false,
    primary_partial: PENDING_PARTIAL,
    formal_ask_audit: PENDING_AUDIT,
    mark_audit_sent: true,
  });
  assertAuthorizedWithoutAssociationKeys(
    out.messages[out.messages.length - 1]!.meta!,
    "FU1-B",
  );
});

check("FU1-C authorized + empty/whitespace plan id keeps display, no association keys", () => {
  for (const bad of ["", " ", "\t"]) {
    const session = baseSession([assistantWithStaleMeta("formal Q")]);
    const out = finalizeCollectingAssistantMessage({
      session,
      session_id: session.session_id,
      authorized_ask_displayed: true,
      authorized_ask_plan_id: bad,
      natural_reply_displayed: false,
      primary_partial: PENDING_PARTIAL,
      formal_ask_audit: PENDING_AUDIT,
      mark_audit_sent: true,
    });
    assertAuthorizedWithoutAssociationKeys(
      out.messages[out.messages.length - 1]!.meta!,
      `FU1-C ${JSON.stringify(bad)}`,
    );
  }
});

check("FU1-D unauthorized clears association, rejects pending_send, no audit promote", () => {
  const session = baseSession([assistantWithStaleMeta("status shell")]);
  const out = finalizeCollectingAssistantMessage({
    session,
    session_id: session.session_id,
    authorized_ask_displayed: false,
    authorized_ask_plan_id: "plan_should_ignore",
    natural_reply_displayed: false,
    primary_partial: PENDING_PARTIAL,
    formal_ask_audit: PENDING_AUDIT,
    mark_audit_sent: true,
  });
  const meta = out.messages[out.messages.length - 1]!.meta!;
  assert.equal(meta.di2_authorized_ask_displayed, false);
  assert.notEqual(meta.conversation_provenance?.kind, "assistant_formal_question");
  assert.equal(meta.di2_primary_partial?.formal_ask, "rejected");
  assert.equal(meta.di2_formal_ask_audit?.status, "pending");
  assert.equal(meta.di2_authorized_ask_plan_id, undefined);
  assert.equal(meta.m1_authorized_question, undefined);
});

check("FU1-E authorized without plan id → projection fail-closed, display facts remain", () => {
  const session = baseSession([
    {
      role: "user",
      content: "user",
      timestamp: "2026-12-17T12:00:00.000Z",
      client_id: "u_fu1_e",
    },
    assistantWithStaleMeta("Displayed shell"),
  ]);
  const finalized = finalizeCollectingAssistantMessage({
    session,
    session_id: session.session_id,
    authorized_ask_displayed: true,
    authorized_ask_plan_id: null,
    natural_reply_displayed: false,
    primary_partial: PENDING_PARTIAL,
    formal_ask_audit: PENDING_AUDIT,
    mark_audit_sent: true,
  });
  const last = finalized.messages[finalized.messages.length - 1]!;
  assertAuthorizedWithoutAssociationKeys(last.meta!, "FU1-E meta");
  const forProject: POJUSessionState = {
    ...finalized,
    decision_understanding: {
      ...(finalized.decision_understanding as UnderstandingState),
      last_sent_question: {
        question_text: "Old last sent must not project",
        plan_id: "plan_stale_old",
        direction_id: "d",
        dir_ids: ["DIR-DEF-OUTCOME"],
        ddr_ids: [],
        need_ids: ["need:dc:DIR-DEF-OUTCOME"],
        turn_id: "u_fu1_e",
      },
      need_to_understand: {
        items: [
          {
            kind: "dir_based",
            dir_id: "DIR-DEF-OUTCOME",
            need_id: "need:dc:DIR-DEF-OUTCOME",
            ddr_ids: [],
            direction_id: "d",
            priority: "P0",
            why: "x",
            missing_content: "Alpha domain marker for outcomes",
            may_affect_p5_ranking: true,
            gap_type: "unknown",
            must_continue: true,
          },
        ],
      },
    } as UnderstandingState,
  };
  const box = projectDecisionUnderstandingBox(forProject);
  assert.equal(box.formal_question_sent, null);
  assert.equal(box.current_question, null);
  assert.equal(box.current_focus_label, null);
});

check("FU1-F valid plan id overwrite; projection only on exact last_sent match", () => {
  const exact = "Exact bound formal question text";
  const session = baseSession([
    {
      role: "user",
      content: "user",
      timestamp: "2026-12-17T12:00:00.000Z",
      client_id: "u_fu1_f",
    },
    assistantWithStaleMeta(exact),
  ]);
  const finalized = finalizeCollectingAssistantMessage({
    session,
    session_id: session.session_id,
    authorized_ask_displayed: true,
    authorized_ask_plan_id: "plan_this_turn",
    natural_reply_displayed: false,
    primary_partial: PENDING_PARTIAL,
    formal_ask_audit: PENDING_AUDIT,
    mark_audit_sent: true,
  });
  const last = finalized.messages[finalized.messages.length - 1]!;
  assert.equal(last.meta?.di2_authorized_ask_plan_id, "plan_this_turn");
  assert.equal(last.meta?.m1_authorized_question, true);
  assert.equal(last.meta?.di2_authorized_ask_displayed, true);

  const matched: POJUSessionState = {
    ...finalized,
    decision_understanding: {
      ...(finalized.decision_understanding as UnderstandingState),
      last_sent_question: {
        question_text: exact,
        plan_id: "plan_this_turn",
        direction_id: "d",
        dir_ids: ["DIR-DEF-OUTCOME"],
        ddr_ids: [],
        need_ids: ["need:dc:DIR-DEF-OUTCOME"],
        turn_id: "u_fu1_f",
      },
    } as UnderstandingState,
  };
  assert.equal(projectDecisionUnderstandingBox(matched).formal_question_sent, exact);

  const mismatched: POJUSessionState = {
    ...matched,
    decision_understanding: {
      ...matched.decision_understanding!,
      last_sent_question: {
        ...matched.decision_understanding!.last_sent_question!,
        plan_id: "plan_other",
        question_text: "Other stored question",
      },
    },
  };
  assert.equal(
    projectDecisionUnderstandingBox(mismatched).formal_question_sent,
    null,
  );
});

const NOW = "2026-12-21T12:00:00.000Z";
const LIVE_EXPIRY = "2099-01-01T00:00:00.000Z";
const ASK_ORDINARY =
  "What does staying look like for you right now — and what feels most costly about it?";
const ASK_CLARIFY = "Which role does this map to — option or constraint?";

function dir(input: {
  dir_id: string;
  need: string;
  roles: string[];
  state: "unknown" | "known";
}) {
  return {
    dir_id: input.dir_id,
    need: input.need,
    current_state: input.state,
    required_fact_roles: input.roles,
    related_ddr_ids: [] as string[],
    id_lifecycle: "active" as const,
    may_affect_p5_ranking: true,
  };
}

function draftDc(): DecisionContext {
  return {
    context_id: "ctx_fu2_fu1",
    version: 3,
    status: "draft",
    content_hash: "h_fu2_fu1",
    created_at: NOW,
    updated_at: NOW,
    reality_facts: [],
    constraints: [],
    hypotheses: [],
    conflicts: [],
    dirs: [
      dir({
        dir_id: "DIR-STATUS-QUO",
        need: "Status quo cost",
        roles: ["status_quo"],
        state: "unknown",
      }),
      dir({
        dir_id: "DIR-OPT-ON-TABLE",
        need: "Options on the table",
        roles: ["option"],
        state: "unknown",
      }),
    ],
    definition: {
      concrete_event: null,
      stakes: null,
      desired_outcome: "Find a sustainable next step",
      decision_question: "Should I leave my job?",
      goal_priorities: [],
      unacceptable_outcomes: [],
    },
  } as DecisionContext;
}

function ordinaryPlan(
  blueprintDirectionId: string,
  planId: string,
  question: string,
): AdaptiveQuestionPlan {
  return {
    plan_id: planId,
    candidate_id: "cq_fu2_fu1",
    direction_id: blueprintDirectionId,
    ddr_ids: ["DDR-TEST"],
    dir_ids: ["DIR-STATUS-QUO"],
    fact_role_codes: ["v1/dir/DIR-STATUS-QUO/role/status_quo"],
    missing_info: "primary_selected_need",
    decision_value: "decision_critical",
    ask_now_reason: "gap",
    expected_info: "status quo cost",
    depth: 1,
    budget_cost: 1,
    remaining_hard_budget: 14,
    gate_class: "P0",
    scope_boundary: "test",
    rationale: "fu2-fu1",
    question_text: question,
    built_at: NOW,
    // Primary-owned ordinary formal asks skip DIR/role stem matching and
    // only require non-empty question_text (same production validation path).
    scoring_path: "primary_selected_need",
    need_ids: ["need:dc:DIR-STATUS-QUO"],
  };
}

function agentBaseSession(sessionId: string): POJUSessionState {
  const agent = createInitialAgentState({
    original_question: "Should I leave my job?",
  });
  agent.current_phase = "collecting_context";
  const withBp = ensureDecisionBlueprint(
    testSessionState(sessionId, NOW, {
      original_question: "Should I leave my job?",
      has_profile: true,
      agent_v2: agent,
      control_plane: createDefaultControlPlane("collecting_context"),
      decision_context: draftDc(),
      locked_output_locale: "en",
      expires_at: LIVE_EXPIRY,
    }),
    { now: NOW },
  );
  const understanding = buildUnderstandingState({
    session: withBp.session,
    blueprint: withBp.session.decision_blueprint!,
    now: NOW,
  });
  return refreshDecisionUnderstanding(
    {
      ...withBp.session,
      decision_understanding: {
        ...understanding,
        current_intake_layer: "report_details",
        readiness: {
          ...understanding.readiness,
          can_ask: true,
          verdict: "continue",
        },
        budget: {
          soft_budget_limit: 12,
          hard_budget_limit: 15,
          session_asked_count: 1,
          review_cycle: 0,
          cycle_base_asked: 0,
          remaining_hard_budget: 14,
          depth_by_dir: {},
        },
      },
    },
    { now: NOW },
  );
}

async function runCollectingTurn(input: {
  session: POJUSessionState;
  override: CollectingDcTurnResult;
  userMessage?: string;
}): Promise<POJUSessionState> {
  const { handleUserMessage } = await import("../lib/poju/agent");
  return handleUserMessage({
    session: input.session,
    userMessage: input.userMessage ?? "staying costs energy day to day",
    locale: "en",
    __testOnlyCollectingDcTurn: {
      ...input.override,
      session: { ...input.override.session, expires_at: LIVE_EXPIRY },
    },
    __testOnlyCollectingFinalizeSign: (_sid, content) =>
      ({
        v: 1,
        alg: "hmac-sha256",
        sig: `fu2fu1_${content.length}`,
      }) as import("../lib/poju/types").AssistantHistoryAttestation,
    server_invoke: {
      base_analysis: null,
      skip_delivery_pipeline: true,
    },
  });
}

function lastAssistant(session: POJUSessionState) {
  const msg = [...session.messages].reverse().find((m) => m.role === "assistant");
  assert.ok(msg, "assistant message required");
  return msg!;
}

function assertAuthorizedDisplayBranch(input: {
  out: POJUSessionState;
  plan: AdaptiveQuestionPlan;
  bodyIncludes: string;
  bodyExact?: string;
  lastSentPlanId?: string;
  lastSentQuestion?: string;
  lastSentTurnId?: string;
}) {
  const asst = lastAssistant(input.out);
  if (input.bodyExact != null) {
    assert.equal(asst.content, input.bodyExact);
  } else {
    assert.equal(asst.content.includes(input.bodyIncludes), true);
  }
  assert.equal(asst.meta?.di2_authorized_ask_displayed, true);
  assert.equal(asst.meta?.di2_authorized_ask_plan_id, input.plan.plan_id);
  assert.equal(asst.meta?.m1_authorized_question, true);
  assert.equal(asst.meta?.conversation_provenance?.kind, "assistant_formal_question");
  assert.equal(asst.meta?.di2_primary_partial?.formal_ask, "authorized");
  const sentId = input.lastSentPlanId ?? input.plan.plan_id;
  const sentText = input.lastSentQuestion ?? input.plan.question_text;
  assert.equal(input.out.decision_understanding?.last_sent_question?.plan_id, sentId);
  assert.equal(
    input.out.decision_understanding?.last_sent_question?.question_text,
    sentText,
  );
  if (input.lastSentTurnId != null) {
    assert.equal(
      input.out.decision_understanding?.last_sent_question?.turn_id,
      input.lastSentTurnId,
    );
  }
  const box = projectDecisionUnderstandingBox(input.out);
  assert.equal(box.formal_question_sent, sentText);
  assert.equal(box.current_question, sentText);
}

console.log("D1-FU2-FU1 agent runtime branches (handleUserMessage)");

check("ordinary attach stamps displayed plan id and projects exact question", async () => {
  const base = agentBaseSession("s_fu2fu1_ordinary");
  const plan = ordinaryPlan(
    base.decision_blueprint!.directions[0]!.direction_id,
    "qp_fu2fu1_ordinary",
    ASK_ORDINARY,
  );
  const understanding = {
    ...base.decision_understanding!,
    last_sent_question: null,
    next_question_plan: plan,
  };
  const session = {
    ...base,
    adaptive_ask_plan: plan,
    decision_understanding: understanding,
  };
  const out = await runCollectingTurn({
    session,
    override: {
      session,
      outcome: "planned",
      ask_planned: true,
      authorized_question: plan.question_text,
      plan,
      understanding,
      answer_event: null,
      primary_partial: PENDING_PARTIAL,
      formal_ask_audit: {
        ...PENDING_AUDIT,
        selected_need_id: plan.need_ids?.[0] ?? null,
        blueprint_version: base.decision_blueprint!.blueprint_version,
      },
    },
  });
  assertAuthorizedDisplayBranch({
    out,
    plan,
    bodyIncludes: ASK_ORDINARY,
  });
});

check("idempotent same-plan re-present keeps last_sent and binds same plan id", async () => {
  const base = agentBaseSession("s_fu2fu1_idem");
  const plan = ordinaryPlan(
    base.decision_blueprint!.directions[0]!.direction_id,
    "qp_fu2fu1_idem",
    ASK_ORDINARY,
  );
  const lastSent = {
    question_text: plan.question_text,
    plan_id: plan.plan_id,
    direction_id: plan.direction_id,
    dir_ids: [...plan.dir_ids],
    ddr_ids: [...plan.ddr_ids],
    need_ids: [...(plan.need_ids ?? [])],
    fact_role_codes: [...plan.fact_role_codes],
    turn_id: "turn_prev_idem",
    conflict_clarification: null,
  };
  const understanding = {
    ...base.decision_understanding!,
    last_sent_question: lastSent,
    next_question_plan: plan,
    readiness: {
      ...base.decision_understanding!.readiness,
      can_ask: true,
      verdict: "continue" as const,
    },
  };
  const session = {
    ...base,
    adaptive_ask_plan: plan,
    decision_understanding: understanding,
  };
  const beforeAsked = understanding.budget.session_asked_count;
  const out = await runCollectingTurn({
    session,
    override: {
      session,
      outcome: "planned",
      ask_planned: true,
      authorized_question: plan.question_text,
      plan,
      understanding,
      answer_event: null,
    },
  });
  assertAuthorizedDisplayBranch({
    out,
    plan,
    bodyIncludes: ASK_ORDINARY,
    bodyExact: plan.question_text.trim(),
    lastSentTurnId: "turn_prev_idem",
  });
  assert.equal(
    out.decision_understanding?.budget.session_asked_count,
    beforeAsked,
  );
});

check("plan_already_sent re-present binds the already-sent plan id", async () => {
  bindClarificationCasApi({
    reserveClarificationClaimCas: async (input) => ({
      ok: true,
      session: input.session,
      reservation: { plan_id: input.plan_id, claimed_at: NOW },
    }),
    releaseClarificationClaimCas,
  });
  try {
    const base = agentBaseSession("s_fu2fu1_already_sent");
    const plan: AdaptiveQuestionPlan = {
      ...ordinaryPlan(
        base.decision_blueprint!.directions[0]!.direction_id,
        "qp_role_clarify_fu2fu1",
        ASK_CLARIFY,
      ),
      collection_mode: "clarification",
      scoring_path: "pending_answer_resolution",
      ask_now_reason: "pending_answer_resolution",
      need_ids: [],
    };
    const lastSent = {
      question_text: plan.question_text,
      plan_id: plan.plan_id,
      direction_id: plan.direction_id,
      dir_ids: [...plan.dir_ids],
      ddr_ids: [...plan.ddr_ids],
      need_ids: [] as string[],
      fact_role_codes: [...plan.fact_role_codes],
      turn_id: "turn_prev_already",
      conflict_clarification: null,
    };
    const pending: PendingAnswerResolution = {
      status: "pending",
      source_turn_id: "turn_pending_already",
      original_statement: "something unclear",
      original_classification: "vague_answer",
      unresolved_items: [
        {
          item_id: "uai_already",
          source_turn_id: "turn_pending_already",
          text: "something unclear",
          semantic_kind: "reality_fact",
          certainty: "unclear",
          reason: "role_ambiguous",
          sent_question_id: plan.plan_id,
          authorized_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
          authorized_dir_ids: ["DIR-OPT-ON-TABLE"],
          source_statement: "something unclear",
          source_quote: "something unclear",
          attempts: 0,
        },
      ],
      rejected_items: [],
      authorized_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
      authorized_dir_ids: ["DIR-OPT-ON-TABLE"],
      sent_question_id: plan.plan_id,
      clarification_plan: plan,
      clarification_plan_id: plan.plan_id,
      resolving_item_id: "uai_already",
      source_turn_ids: ["turn_pending_already"],
    };
    const understanding = {
      ...base.decision_understanding!,
      last_sent_question: lastSent,
      next_question_plan: plan,
      readiness: {
        ...base.decision_understanding!.readiness,
        can_ask: false,
        verdict: "continue" as const,
      },
    };
    const session = {
      ...base,
      adaptive_ask_plan: plan,
      pending_answer_resolution: pending,
      decision_understanding: understanding,
    };
    const out = await runCollectingTurn({
      session,
      override: {
        session,
        outcome: "planned",
        ask_planned: true,
        authorized_question: plan.question_text,
        plan,
        understanding,
        answer_event: null,
      },
    });
    assertAuthorizedDisplayBranch({
      out,
      plan,
      bodyIncludes: ASK_CLARIFY,
      bodyExact: plan.question_text.trim(),
    });
    const asst = lastAssistant(out);
    assert.equal(asst.meta?.di2_authorized_ask_displayed, true);
  } finally {
    bindClarificationCasApi({
      reserveClarificationClaimCas,
      releaseClarificationClaimCas,
    });
  }
});

check("keepClarificationAsk CAS fail still displays clarification plan id", async () => {
  bindClarificationCasApi({
    reserveClarificationClaimCas: async (input) => ({
      ok: false,
      session: input.session,
      block_reason: "clarification_claim_held",
    }),
    releaseClarificationClaimCas,
  });
  try {
    const base = agentBaseSession("s_fu2fu1_keep_clar");
    const plan: AdaptiveQuestionPlan = {
      ...ordinaryPlan(
        base.decision_blueprint!.directions[0]!.direction_id,
        "qp_role_clarify_keep",
        ASK_CLARIFY,
      ),
      collection_mode: "clarification",
      scoring_path: "pending_answer_resolution",
      ask_now_reason: "pending_answer_resolution",
      need_ids: [],
    };
    const pending: PendingAnswerResolution = {
      status: "pending",
      source_turn_id: "turn_pending_keep",
      original_statement: "something unclear",
      original_classification: "vague_answer",
      unresolved_items: [
        {
          item_id: "uai_keep",
          source_turn_id: "turn_pending_keep",
          text: "something unclear",
          semantic_kind: "reality_fact",
          certainty: "unclear",
          reason: "role_ambiguous",
          sent_question_id: plan.plan_id,
          authorized_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
          authorized_dir_ids: ["DIR-OPT-ON-TABLE"],
          source_statement: "something unclear",
          source_quote: "something unclear",
          attempts: 0,
        },
      ],
      rejected_items: [],
      authorized_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
      authorized_dir_ids: ["DIR-OPT-ON-TABLE"],
      sent_question_id: plan.plan_id,
      clarification_plan: plan,
      clarification_plan_id: plan.plan_id,
      resolving_item_id: "uai_keep",
      source_turn_ids: ["turn_pending_keep"],
    };
    const understanding = {
      ...base.decision_understanding!,
      last_sent_question: null,
      next_question_plan: plan,
    };
    const session = {
      ...base,
      adaptive_ask_plan: plan,
      pending_answer_resolution: pending,
      decision_understanding: understanding,
    };
    const out = await runCollectingTurn({
      session,
      override: {
        session,
        outcome: "planned",
        ask_planned: true,
        authorized_question: plan.question_text,
        plan,
        understanding,
        answer_event: null,
      },
    });
    assertAuthorizedDisplayBranch({
      out,
      plan,
      bodyIncludes: ASK_CLARIFY,
    });
    const asst = lastAssistant(out);
    assert.equal(asst.content.includes(plan.question_text.trim()), true);
  } finally {
    bindClarificationCasApi({
      reserveClarificationClaimCas,
      releaseClarificationClaimCas,
    });
  }
});

check("guard reject does not display a formal ask or rewrite last_sent", async () => {
  const base = agentBaseSession("s_fu2fu1_guard");
  const plan = ordinaryPlan(
    base.decision_blueprint!.directions[0]!.direction_id,
    "qp_fu2fu1_guard",
    ASK_ORDINARY,
  );
  const priorSent = {
    question_text: "Prior formal question still on record",
    plan_id: "qp_prior_other",
    direction_id: plan.direction_id,
    dir_ids: [...plan.dir_ids],
    ddr_ids: [...plan.ddr_ids],
    need_ids: [...(plan.need_ids ?? [])],
    fact_role_codes: [...plan.fact_role_codes],
    turn_id: "turn_prior",
    conflict_clarification: null,
  };
  const understanding = {
    ...base.decision_understanding!,
    last_sent_question: priorSent,
    next_question_plan: plan,
    budget: {
      ...base.decision_understanding!.budget,
      session_asked_count: 15,
      hard_budget_limit: 15,
      remaining_hard_budget: 0,
    },
  };
  const session = {
    ...base,
    adaptive_ask_plan: plan,
    decision_understanding: understanding,
  };
  const out = await runCollectingTurn({
    session,
    override: {
      session,
      outcome: "planned",
      ask_planned: true,
      authorized_question: plan.question_text,
      plan,
      understanding,
      model_response_text: "Before we weigh leaving, I want the current cost.",
      answer_event: null,
      primary_partial: PENDING_PARTIAL,
      formal_ask_audit: PENDING_AUDIT,
    },
  });
  const asst = lastAssistant(out);
  assert.equal(asst.meta?.di2_authorized_ask_displayed, false);
  assert.equal(asst.meta?.di2_authorized_ask_plan_id, undefined);
  assert.equal(asst.meta?.m1_authorized_question, undefined);
  assert.notEqual(asst.meta?.conversation_provenance?.kind, "assistant_formal_question");
  assert.equal(
    out.decision_understanding?.last_sent_question?.plan_id,
    "qp_prior_other",
  );
  const box = projectDecisionUnderstandingBox(out);
  assert.equal(box.formal_question_sent, null);
  assert.equal(box.current_question, null);
  assert.equal(box.current_focus_label, null);
});

check("authorized display without proven plan id fail-closes association only", () => {
  // Agent ordinary/clarification paths always stamp the displayed plan's plan_id.
  // Empty/missing plan_id is not a production handleUserMessage path, so this
  // association fail-closed case is executed through the same production
  // finalizer + projection chain Agent uses, with authorized display kept true.
  const session = baseSession([
    {
      role: "user",
      content: "user",
      timestamp: "2026-12-21T12:00:00.000Z",
      client_id: "u_fu1_runtime_unbind",
    },
    assistantWithStaleMeta(ASK_ORDINARY),
  ]);
  const finalized = finalizeCollectingAssistantMessage({
    session,
    session_id: session.session_id,
    authorized_ask_displayed: true,
    authorized_ask_plan_id: null,
    natural_reply_displayed: false,
    primary_partial: PENDING_PARTIAL,
    formal_ask_audit: PENDING_AUDIT,
    mark_audit_sent: true,
  });
  const last = finalized.messages[finalized.messages.length - 1]!;
  assert.equal(last.content, ASK_ORDINARY);
  assertAuthorizedWithoutAssociationKeys(last.meta!, "runtime-unbind");
  const forProject: POJUSessionState = {
    ...finalized,
    decision_understanding: {
      ...(finalized.decision_understanding as UnderstandingState),
      last_sent_question: {
        question_text: ASK_ORDINARY,
        plan_id: "qp_fu2fu1_ordinary",
        direction_id: "d",
        dir_ids: ["DIR-STATUS-QUO"],
        ddr_ids: [],
        need_ids: ["need:dc:DIR-STATUS-QUO"],
        turn_id: "u_fu1_runtime_unbind",
      },
    } as UnderstandingState,
  };
  const box = projectDecisionUnderstandingBox(forProject);
  assert.equal(box.formal_question_sent, null);
  assert.equal(box.current_question, null);
  assert.equal(box.current_focus_label, null);
});

check("agent finalize call keeps authorized display independent of plan id", () => {
  const fs = require("node:fs") as typeof import("node:fs");
  const path = require("node:path") as typeof import("node:path");
  const agentSrc = fs.readFileSync(
    path.join(process.cwd(), "lib/poju/agent.ts"),
    "utf8",
  );
  assert.match(agentSrc, /authorized_ask_displayed:\s*authorizedAskDisplayed,/);
  assert.match(agentSrc, /authorized_ask_plan_id:\s*finalizePlanId/);
  assert.match(agentSrc, /mark_audit_sent:\s*authorizedAskDisplayed,/);
  assert.doesNotMatch(
    agentSrc,
    /authorized_ask_displayed:\s*authorizedAskDisplayed\s*&&\s*finalizePlanId/,
  );
  assert.doesNotMatch(
    agentSrc,
    /mark_audit_sent:\s*Boolean\(\s*authorizedAskDisplayed\s*&&\s*finalizePlanId\s*\)/,
  );
});

async function main() {
  for (const { label, fn } of pendingChecks) {
    try {
      await fn();
      passed += 1;
      console.log(`  PASS  ${label}`);
    } catch (e) {
      failed += 1;
      console.error(`  FAIL  ${label}`);
      console.error(e);
    }
  }
  console.log(
    `\nD1-FU2 formal-display-binding done: ${passed} passed, ${failed} failed`,
  );
  if (failed > 0) process.exit(1);
}

void main();

