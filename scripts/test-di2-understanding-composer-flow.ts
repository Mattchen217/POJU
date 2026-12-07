import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { deliveryConfirmButtonLabel } from "../lib/poju/delivery-confirm-reply";
import { understandingGateConfirmButtonLabel } from "../lib/poju/understanding-gate-reply";
import {
  isDi2FinalUnderstandingSupplementTurn,
  isFinalUnderstandingConfirmText,
  isOfficialFinalConfirmLabel,
  sessionEligibleForFinalConfirm,
  sessionReadyForFinalConfirm,
} from "../lib/poju/decision-intake/confirm-and-freeze";
import {
  projectDecisionUnderstandingBox,
  stampDecisionUnderstandingBoxOnLastUser,
} from "../lib/poju/decision-intake/ui-projection";
import type { AlreadyUnderstoodItem } from "../lib/poju/decision-intake/ui-projection";
import type { POJUSessionState } from "../lib/poju/types";
import type { DecisionContext } from "../lib/poju/decision-context/types";
import type { DecisionBlueprint, UnderstandingState } from "../lib/poju/decision-intake/types";
import { DecisionUnderstandingPanel } from "../components/poju/DecisionUnderstandingPanel";

const t = (name: string, fn: () => void) => {
  fn();
  console.log(`PASS ${name}`);
};

let passed = 0;
const wrap = (name: string, fn: () => void) => {
  t(name, fn);
  passed += 1;
};

function read(path: string): string {
  return readFileSync(path, "utf8");
}

function itemLabels(items: AlreadyUnderstoodItem[]): string[] {
  return items.map((item) => item.label);
}

function listItemsAfterHeading(markup: string, heading: string): string[] {
  const headingIdx = markup.indexOf(heading);
  assert.ok(headingIdx >= 0, `missing heading: ${heading}`);
  const ulStart = markup.indexOf("<ul>", headingIdx);
  const ulEnd = markup.indexOf("</ul>", ulStart);
  assert.ok(ulStart >= 0 && ulEnd > ulStart, `missing list after heading: ${heading}`);
  const ul = markup.slice(ulStart, ulEnd);
  return [...ul.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map((match) => match[1]);
}

function baseBlueprint(): DecisionBlueprint {
  return {
    blueprint_id: "bp_test",
    schema_version: "1",
    decision_type: "career",
    directions: [
      { direction_id: "dir_primary", label: "Timing", priority: "P0", dir_ids: ["DIR_TIME"], required_for_stop: true },
    ],
    question_budget: { soft: 6, hard: 10 },
    created_at: "2026-11-18T12:00:00.000Z",
  } as DecisionBlueprint;
}

function readyUnderstanding(overrides: Partial<UnderstandingState> = {}): UnderstandingState {
  return {
    current_understanding: {
      summary: "The user is weighing a job change against a family move.",
      confirmed_briefs: ["Has a written offer"],
      unconfirmed_briefs: [],
      analysis_briefs: [],
      fingerprint: "fp1",
    },
    understood: {
      items: [
        { dir_id: "DIR_TIME", label: "Has a written offer", fact_ids: ["f1"], status: "known", user_confirmed_any: true },
      ],
    },
    need_to_understand: {
      items: [
        {
          kind: "dir_based",
          missing_content: "The latest date a decision must be made",
          why: "deadline still open",
          priority: "P0",
          direction_id: "dir_primary",
          dir_ids: ["DIR_TIME"],
          gap_type: "unknown",
        },
      ],
    },
    personal_pattern_insight: { status: "none", insights: [] },
    readiness: {
      verdict: "ready_for_final_confirm",
      can_ask: false,
      reasons: ["sufficiency gate passed"],
    },
    readiness_progress: {
      percent: 91,
      complete: false,
      basis: "active_required_dir_roles",
      substantive_coverage_started: true,
      total_count: 11,
      collected_count: 10,
    },
    budget: {
      soft_budget_limit: 6,
      hard_budget_limit: 10,
      session_asked_count: 4,
      review_cycle: 1,
      cycle_base_asked: 0,
      remaining_hard_budget: 6,
      depth_by_dir: {},
    },
    last_sent_question: { question_text: "What is the latest date you must decide?", plan_id: "plan_1" },
    next_question_plan: null,
    ...overrides,
  } as UnderstandingState;
}

function readySession(overrides: Partial<POJUSessionState> = {}): POJUSessionState {
  return {
    session_id: "sess_di2_box",
    decision_blueprint: baseBlueprint(),
    decision_context: {
      context_id: "dc_1",
      version: 3,
      status: "draft",
      content_hash: "hash",
      reality_facts: [
        { fact_id: "f1", text: "Has a written offer", status: "confirmed", user_confirmed: true },
        { fact_id: "f2", text: "Might relocate", status: "unverified" },
        { fact_id: "f3", text: "Would not say the salary", status: "declined" },
      ],
      dirs: [{ dir_id: "DIR_TIME", need: "Decision deadline", current_state: "unknown", id_lifecycle: "active" }],
      conflicts: [
        { conflict_id: "c1", conflict_field: "move_date", state: "open", statements_snapshot: ["Wants to move in May", "Lease ends in August"] },
      ],
    } as DecisionContext,
    decision_understanding: readyUnderstanding(),
    agent_v2: { current_phase: "awaiting_confirmation", stall_offer_pending: false },
    ...overrides,
  } as POJUSessionState;
}

function main() {
  const chat = read("components/poju/PojuChat.tsx");
  const ui = read("components/poju/POJUChatUI.tsx");
  const panel = read("components/poju/DecisionUnderstandingPanel.tsx");
  const css = read("components/poju/poju-chat.css");

  wrap("A/layout: scrollHeader hosts welcome; Understanding is per user turn; composerTop stays short", () => {
    assert.match(chat, /scrollHeader\?: ReactNode/);
    assert.match(chat, /composerTop\?: ReactNode/);
    assert.match(chat, /messageAfterUser\?: Record<string, ReactNode>/);
    assert.match(chat, /pchat__scroll-header/);
    assert.match(chat, /pchat__understanding-dock/);
    const inputbar = chat.slice(chat.indexOf("pchat__inputbar"));
    const top = inputbar.indexOf("pchat__composer-top");
    const unit = inputbar.indexOf("pchat__composer-unit");
    assert.ok(top >= 0 && unit > top, "composer-top must be rendered before composer-unit inside the input bar");
    assert.doesNotMatch(inputbar.slice(unit, unit + 800), /composerTop/);
    assert.match(css, /\.pchat__composer-top\s*\{/);
    assert.match(css, /\.pchat__scroll-header\s*\{/);
    assert.match(css, /\.pchat__understanding-dock\s*\{/);
  });

  wrap("A/layout: Understanding is under each user turn, not crowding suggested replies", () => {
    assert.match(ui, /scrollHeader=\{deliveryPageActive \? undefined : scrollHeaderNode\}/);
    assert.match(ui, /messageAfterUser=\{messageAfterUser\}/);
    assert.match(ui, /findLatestDecisionUnderstandingOwnerId/);
    assert.match(ui, /DecisionUnderstandingPanel/);
    assert.doesNotMatch(ui, /du-live/);
    assert.doesNotMatch(
      ui.slice(ui.indexOf("const scrollHeaderNode"), ui.indexOf("const scrollHeaderNode") + 900),
      /DecisionUnderstandingPanel/,
    );
    assert.doesNotMatch(
      ui.slice(ui.indexOf("const composerTopNode"), ui.indexOf("const composerTopNode") + 900),
      /DecisionUnderstandingPanel/,
    );
    assert.match(ui, /composerTop=\{composerTopNode\}/);
  });

  wrap("A/layout: three quick replies stay inside the composer unit, not in the Understanding box", () => {
    const unitStart = chat.indexOf("pchat__composer-unit");
    const unitBlock = chat.slice(unitStart, unitStart + 1600);
    assert.match(unitBlock, /pchat__composer-options/);
    assert.match(unitBlock, /<PojuReplyOptions/);
    assert.doesNotMatch(panel, /PojuReplyOptions|UnderstandingGateActions|composerOptions|activeComposerOptions/);
    assert.match(ui, /composerOptions=\{activeComposerOptions\}/);
    assert.match(ui, /withoutDyad\.length >= 2 \? withoutDyad\.slice\(0, 3\)/);
  });

  wrap("B/7.2: panel order and no internal IDs or debug fields", () => {
    const titleIdx = panel.indexOf('isZh ? "\\u51b3\\u7b56\\u7406\\u89e3" : "DECISION UNDERSTANDING"') >= 0
      ? panel.indexOf('isZh ? "\\u51b3\\u7b56\\u7406\\u89e3" : "DECISION UNDERSTANDING"')
      : panel.indexOf("DECISION UNDERSTANDING");
    assert.ok(titleIdx >= 0, "title must be DECISION UNDERSTANDING / Chinese equivalent");
    const currentIdx = panel.indexOf("Current understanding");
    const alreadyIdx = panel.indexOf("Decision information already clear");
    const needIdx = panel.indexOf("Still need to understand");
    assert.ok(titleIdx < currentIdx && currentIdx < alreadyIdx && alreadyIdx < needIdx);
    assert.match(
      panel,
      /Decision information collection|\\u51b3\\u7b56\\u4fe1\\u606f\\u6536\\u96c6\\u8fdb\\u5ea6/,
    );
    assert.match(panel, /Personal trait analysis|\\u4e2a\\u4eba\\u7279\\u5f81\\u5206\\u6790/);
    assert.match(panel, /show_personal_pattern/);
    assert.match(panel, /Current question lives in the chat bubble/);
    assert.match(panel, /projectDecisionUnderstandingBox/);
    assert.match(panel, /Show details|Hide details|\\u5c55\\u5f00\\u8be6\\u60c5|\\u6536\\u8d77\\u8be6\\u60c5/);
    assert.match(panel, /defaultExpanded = false/);
    assert.doesNotMatch(panel, /dir_id|direction_id|ddr_id|readiness_verdict|budget_asked|readiness_can_ask|investigation_directions|personal_pattern_status/);
  });

  wrap("C/data: confirmed facts only; unknown/declined/unverified stay out of already understood", () => {
    const box = projectDecisionUnderstandingBox(readySession());
    assert.deepEqual(box.already_understood, [
      { label: "Has a written offer", status: "known", kind: "reality" },
    ]);
    assert.ok(box.still_need.some((item) => item.includes("latest date")));
    assert.ok(box.still_need_groups.length > 0);
    assert.ok(box.current_focus_label);
    assert.ok(box.conflicts.some((item) => item.includes("May") && item.includes("August")));
    assert.equal(box.progress_percent, 91);
    assert.equal(box.progress_complete, false);
    assert.equal(box.show_personal_pattern, false);
    assert.equal(box.current_question, "What is the latest date you must decide?");
    const leaked = JSON.stringify(box);
    assert.doesNotMatch(leaked, /DIR_TIME|dir_primary|bp_test|move_date|c1|f2|f3/);
  });

  wrap("C/focus: authorized plan beats higher-priority open need", () => {
    const box = projectDecisionUnderstandingBox(
      readySession({
        adaptive_ask_plan: {
          plan_id: "plan_career",
          candidate_id: "cand_career",
          direction_id: "dir_career",
          ddr_ids: [],
          dir_ids: ["DIR_CAREER"],
          fact_role_codes: [],
          missing_info: "What career growth you hope for",
          decision_value: "career expectation",
          ask_now_reason: "clarifying desired outcome",
          expected_info: "growth hope",
          depth: 1,
          budget_cost: 1,
          remaining_hard_budget: 5,
          gate_class: "P1",
          scope_boundary: "career",
          rationale: "ask growth hope now",
          question_text: "What kind of growth do you hope work can give you?",
          built_at: "2026-11-18T12:00:00.000Z",
          scoring_path: "test",
        },
        decision_understanding: readyUnderstanding({
          need_to_understand: {
            items: [
              {
                kind: "dir_based",
                missing_content: "Current job income to verify",
                why: "income unknown",
                priority: "P0",
                direction_id: "dir_income",
                dir_ids: ["DIR_INCOME"],
                gap_type: "unknown",
              },
              {
                kind: "dir_based",
                missing_content: "What career growth you hope for",
                why: "growth hope",
                priority: "P1",
                direction_id: "dir_career",
                dir_ids: ["DIR_CAREER"],
                gap_type: "unknown",
              },
            ],
          },
          next_question_plan: null,
          last_sent_question: {
            question_text: "What kind of growth do you hope work can give you?",
            plan_id: "plan_career",
            direction_id: "dir_career",
            dir_ids: ["DIR_CAREER"],
            ddr_ids: [],
            turn_id: "t_career",
          },
        }),
        decision_context: {
          context_id: "dc_1",
          version: 3,
          status: "draft",
          content_hash: "hash",
          reality_facts: [],
          dirs: [
            { dir_id: "DIR_INCOME", need: "Current job income to verify", current_state: "unknown", id_lifecycle: "active" },
            { dir_id: "DIR_CAREER", need: "What career growth you hope for", current_state: "unknown", id_lifecycle: "active" },
          ],
          conflicts: [],
        } as DecisionContext,
      }),
    );
    assert.match(box.current_focus_label ?? "", /career growth|growth you hope/i);
    assert.doesNotMatch(box.current_focus_label ?? "", /income/i);
    assert.ok(box.still_need[0]?.includes("income") || box.still_need.some((i) => /income/i.test(i)));
  });

  wrap("C/kind: unverified user reality statements are user_asserted, not subjective", () => {
    const box = projectDecisionUnderstandingBox(
      readySession({
        decision_context: {
          context_id: "dc_1",
          version: 3,
          status: "draft",
          content_hash: "hash",
          reality_facts: [
            {
              fact_id: "fact_open_subjective_1",
              statement: "Recently feeling lost",
              status: "unverified",
              verification_level: "user_asserted",
              user_confirmed: false,
            },
            {
              fact_id: "fact_user_goal_1",
              statement: "I most hope income or overall compensation improves",
              status: "unverified",
              verification_level: "user_asserted",
              user_confirmed: false,
            },
            {
              fact_id: "fact_user_salary_1",
              statement: "Monthly salary is about 8000 USD",
              status: "unverified",
              verification_level: "user_asserted",
              user_confirmed: false,
            },
            {
              fact_id: "fact_user_tenure_1",
              statement: "Worked at the current company for five years",
              status: "unverified",
              verification_level: "user_asserted",
              user_confirmed: false,
            },
          ],
          dirs: [],
          conflicts: [],
        } as DecisionContext,
        decision_understanding: readyUnderstanding({
          understood: { items: [] },
          need_to_understand: { items: [] },
          readiness_progress: { percent: 0, complete: false, weights_version: "1" },
        }),
      }),
    );
    const byLabel = new Map(box.already_understood.map((i) => [i.label, i]));
    assert.equal(byLabel.get("Recently feeling lost")?.kind, "subjective");
    assert.equal(
      byLabel.get("I most hope income or overall compensation improves")?.kind,
      "desired_outcome",
    );
    assert.equal(byLabel.get("Monthly salary is about 8000 USD")?.kind, "user_asserted");
    assert.equal(byLabel.get("Worked at the current company for five years")?.kind, "user_asserted");
  });

  wrap("C/focus: placeholder unknown never surfaces as current focus", () => {
    const box = projectDecisionUnderstandingBox(
      readySession({
        adaptive_ask_plan: {
          plan_id: "plan_opts",
          candidate_id: "cand_opts",
          direction_id: "dir_opts",
          ddr_ids: [],
          dir_ids: ["DIR_OPTS"],
          fact_role_codes: [],
          missing_info: "unknown",
          decision_value: "unknown",
          expected_info: "Which real options you currently have",
          ask_now_reason: "options",
          depth: 1,
          budget_cost: 1,
          remaining_hard_budget: 5,
          gate_class: "P1",
          scope_boundary: "options",
          rationale: "ask options",
          question_text: "What real options do you currently have on the table?",
          built_at: "2026-11-18T12:00:00.000Z",
          scoring_path: "test",
        },
        decision_understanding: readyUnderstanding({
          need_to_understand: {
            items: [
              {
                kind: "dir_based",
                missing_content: "Which real options you currently have",
                why: "options unknown",
                priority: "P1",
                direction_id: "dir_opts",
                dir_ids: ["DIR_OPTS"],
                gap_type: "unknown",
              },
            ],
          },
        }),
        decision_context: {
          context_id: "dc_1",
          version: 3,
          status: "draft",
          content_hash: "hash",
          reality_facts: [],
          dirs: [
            {
              dir_id: "DIR_OPTS",
              need: "unknown",
              current_state: "unknown",
              id_lifecycle: "active",
            },
          ],
          conflicts: [],
        } as DecisionContext,
      }),
    );
    assert.ok(box.current_focus_label);
    assert.doesNotMatch(box.current_focus_label ?? "", /unknown/i);
    assert.match(box.current_focus_label ?? "", /options|选择|现实/i);
  });

  wrap("C/stamp: only one decision_understanding_box remains after restamp", () => {
    const base = readySession();
    const withOld = {
      ...base,
      messages: [
        {
          role: "user",
          content: "first",
          timestamp: "2026-11-18T12:00:00.000Z",
          client_id: "u1",
          meta: {
            decision_understanding_box: projectDecisionUnderstandingBox(base),
          },
        },
        {
          role: "assistant",
          content: "ok",
          timestamp: "2026-11-18T12:01:00.000Z",
          client_id: "a1",
        },
        {
          role: "user",
          content: "second",
          timestamp: "2026-11-18T12:02:00.000Z",
          client_id: "u2",
        },
      ],
    } as POJUSessionState;
    const stamped = stampDecisionUnderstandingBoxOnLastUser(withOld);
    const boxes = stamped.messages.filter(
      (m) => m.role === "user" && m.meta?.decision_understanding_box,
    );
    assert.equal(boxes.length, 1);
    assert.equal(boxes[0]?.client_id, "u2");
  });

  wrap("C/data: collection progress may show 100% without Gate; personal insights show only when available", () => {
    const collectedNotReady = projectDecisionUnderstandingBox(
      readySession({
        decision_understanding: readyUnderstanding({
          readiness_progress: {
            percent: 100,
            complete: true,
            basis: "active_required_dir_roles",
            substantive_coverage_started: true,
            total_count: 2,
            collected_count: 2,
          },
        }),
      }),
    );
    // Collection 100% is allowed even when readiness Gate elsewhere is not passed.
    assert.equal(collectedNotReady.progress_percent, 100);
    const complete = projectDecisionUnderstandingBox(
      readySession({
        decision_understanding: readyUnderstanding({
          readiness_progress: {
            percent: 100,
            complete: true,
            basis: "active_required_dir_roles",
            substantive_coverage_started: true,
            total_count: 1,
            collected_count: 1,
          },
        }),
      }),
    );
    assert.equal(complete.progress_percent, 100);
    const withInsight = projectDecisionUnderstandingBox(
      readySession({
        decision_understanding: readyUnderstanding({
          personal_pattern_insight: {
            status: "available",
            insights: [{ text: "A helpful career pattern", source: "bazi_dir_primary", related_dir_ids: ["DIR_TIME"] }],
          },
        } as Partial<UnderstandingState>),
      }),
    );
    assert.equal(withInsight.show_personal_pattern, true);
    assert.deepEqual(withInsight.personal_pattern_insights, ["A helpful career pattern"]);
    // Source / internal ids stay out of the user-facing box strings.
    assert.doesNotMatch(JSON.stringify(withInsight.personal_pattern_insights), /bazi_dir_primary/);
    const noneInsight = projectDecisionUnderstandingBox(
      readySession({
        decision_understanding: readyUnderstanding({
          personal_pattern_insight: { status: "none", insights: [] },
        } as Partial<UnderstandingState>),
      }),
    );
    assert.equal(noneInsight.show_personal_pattern, false);
    assert.deepEqual(noneInsight.personal_pattern_insights, []);
    const unavailableInsight = projectDecisionUnderstandingBox(
      readySession({
        decision_understanding: readyUnderstanding({
          personal_pattern_insight: {
            status: "unavailable",
            insights: [{ text: "Should not render", source: "x", related_dir_ids: [] }],
          },
        } as Partial<UnderstandingState>),
      }),
    );
    assert.equal(unavailableInsight.show_personal_pattern, false);
    assert.deepEqual(unavailableInsight.personal_pattern_insights, []);
  });

  wrap("D/confirm: official in-input confirm labels enter the existing Freeze path", () => {
    for (const locale of ["zh", "en", "es", "fr"]) {
      const label = deliveryConfirmButtonLabel(locale);
      assert.equal(isOfficialFinalConfirmLabel(label), true, label);
      assert.equal(isFinalUnderstandingConfirmText(label), true, label);
      assert.equal(sessionEligibleForFinalConfirm(readySession(), label), true, label);
      assert.equal(isDi2FinalUnderstandingSupplementTurn(readySession(), label), false, label);
    }
    assert.equal(isFinalUnderstandingConfirmText("\u786e\u8ba4"), true);
    assert.equal(isOfficialFinalConfirmLabel(understandingGateConfirmButtonLabel("zh")), true);
  });

  wrap("E/supplement: non-confirm text at the readiness gate returns to Adaptive Question, keeping DC", () => {
    const session = readySession();
    const facts = session.decision_context?.reality_facts?.map((f) => f.fact_id);
    assert.equal(isDi2FinalUnderstandingSupplementTurn(session, "\u6211\u4e0b\u5468\u8981\u642c\u5bb6\uff0c\u8fd9\u70b9\u4e4b\u524d\u6ca1\u8bf4\u6e05\u695a\u3002"), true);
    assert.equal(isDi2FinalUnderstandingSupplementTurn(session, "\u8865\u5145\u4e00\u70b9"), true);
    assert.equal(sessionReadyForFinalConfirm(session), true);
    assert.deepEqual(session.decision_context?.reality_facts?.map((f) => f.fact_id), facts);
    assert.equal(isDi2FinalUnderstandingSupplementTurn(readySession({ decision_blueprint: undefined }), "need to add a deadline"), false);
    assert.equal(
      isDi2FinalUnderstandingSupplementTurn(
        readySession({
          decision_understanding: readyUnderstanding({
            readiness: { verdict: "continue", can_ask: true, reasons: [] },
          }),
        }),
        "need to add a deadline",
      ),
      false,
    );
  });

  wrap("F/UI: DI2 confirm chip is not routed to legacy synthesis; report surface hides Q&A", () => {
    const marker = "Official confirm chip must enter confirm-and-freeze";
    const pickStart = ui.indexOf(marker);
    assert.ok(pickStart >= 0, "DI2 confirm routing comment missing");
    const pick = ui.slice(pickStart - 400, pickStart + 500);
    assert.match(pick, /isDecisionIntakeV2Session\(session\)/);
    assert.match(pick, /void handlePojuSend\(opt\)/);
    assert.doesNotMatch(pick, /void handleDeliveryConfirmGateClick\("confirmed"\)/);
    assert.match(ui, /di2ReportSurfaceActive/);
    assert.match(ui, /pending_decision_report_job_id/);
    assert.match(ui, /showUnderstandingDock = Boolean\(session\.agent_v2\) && !di2ReportSurfaceActive/);
    assert.match(ui, /findLatestDecisionUnderstandingOwnerId/);
    assert.match(ui, /Never live-project old session understanding/);
    assert.match(ui, /<AgendaProgressPanel/);
  });

  wrap("G/report chain: confirm-and-freeze auto-starts the existing Freeze-bound report client", () => {
    assert.match(ui, /runDecisionReportForSession/);
    assert.match(ui, /di2ReportNeedsAutoStart/);
    assert.match(ui, /di2ReportShouldResume/);
    assert.match(ui, /currentDi2FreezeId/);
    const client = read("lib/poju/decision-intake/decision-report-client.ts");
    assert.match(client, /dc\.status !== "final"/);
    assert.match(client, /pending_decision_report_job_id/);
    assert.match(client, /freeze_bound_report_jobs/);
    assert.match(client, /reused/);
  });

  function sessionWithUnderstoodItems(items: UnderstandingState["understood"]["items"]) {
    return readySession({
      decision_understanding: readyUnderstanding({
        understood: { items },
        personal_pattern_insight: {
          status: "available",
          insights: [{ text: "A helpful career pattern", source: "bazi_dir_primary", related_dir_ids: ["DIR_TIME"] }],
        },
      } as Partial<UnderstandingState>),
    });
  }

  wrap("H/filter: known + user_confirmed_any true keeps status known and enters already_understood", () => {
    const box = projectDecisionUnderstandingBox(
      sessionWithUnderstoodItems([
        { dir_id: "DIR_TIME", label: "Has a written offer", fact_ids: ["f1"], status: "known", user_confirmed_any: true },
      ]),
    );
    assert.deepEqual(box.already_understood, [
      { label: "Has a written offer", status: "known", kind: "reality" },
    ]);
  });

  wrap("H/filter: known + user_confirmed_any false must not enter already_understood", () => {
    const box = projectDecisionUnderstandingBox(
      sessionWithUnderstoodItems([
        { dir_id: "DIR_INFERRED", label: "Model inferred the team is unstable", fact_ids: ["f2"], status: "known", user_confirmed_any: false },
      ]),
    );
    assert.deepEqual(box.already_understood, []);
    assert.ok(!itemLabels(box.already_understood).includes("Model inferred the team is unstable"));
  });

  wrap("H/filter: n_a + user_confirmed_any true keeps status n_a and is not rewritten as a fact", () => {
    const box = projectDecisionUnderstandingBox(
      sessionWithUnderstoodItems([
        { dir_id: "DIR_VISA", label: "Visa requirement", fact_ids: ["f_na"], status: "n_a", user_confirmed_any: true },
      ]),
    );
    assert.deepEqual(box.already_understood, [
      { label: "Visa requirement", status: "n_a", kind: "reality" },
    ]);
    assert.equal(box.already_understood[0]?.status, "n_a");
    assert.ok(!itemLabels(box.already_understood).includes("Has a written offer"));
    assert.ok(!itemLabels(box.already_understood).includes("Might relocate"));
    assert.ok(!box.already_understood.some((item) => /confirmed fact/i.test(item.label)));
    const facts = sessionWithUnderstoodItems([
      { dir_id: "DIR_VISA", label: "Visa requirement", fact_ids: ["f_na"], status: "n_a", user_confirmed_any: true },
    ]).decision_context?.reality_facts?.map((fact) => fact.text) ?? [];
    assert.ok(!facts.includes("Visa requirement"));
  });

  wrap("H/filter: n_a + user_confirmed_any false must not enter already_understood", () => {
    const box = projectDecisionUnderstandingBox(
      sessionWithUnderstoodItems([
        { dir_id: "DIR_VISA", label: "Visa requirement", fact_ids: [], status: "n_a", user_confirmed_any: false },
      ]),
    );
    assert.deepEqual(box.already_understood, []);
    assert.ok(!itemLabels(box.already_understood).includes("Visa requirement"));
  });

  wrap("H/filter: unknown or other illegal status is excluded", () => {
    const box = projectDecisionUnderstandingBox(
      sessionWithUnderstoodItems([
        { dir_id: "DIR_UNK", label: "Covered without a legal status", fact_ids: ["f1"], status: "unknown" as "known", user_confirmed_any: true },
        { dir_id: "DIR_EMPTY", label: "Empty illegal status", fact_ids: ["f1"], status: "" as "known", user_confirmed_any: true },
        { dir_id: "DIR_OTHER", label: "Hypothetical conflict status", fact_ids: ["f1"], status: "conflict" as "n_a", user_confirmed_any: true },
        { dir_id: "DIR_TIME", label: "Has a written offer", fact_ids: ["f1"], status: "known", user_confirmed_any: true },
      ]),
    );
    assert.deepEqual(box.already_understood, [
      { label: "Has a written offer", status: "known", kind: "reality" },
    ]);
    assert.ok(!itemLabels(box.already_understood).includes("Covered without a legal status"));
    assert.ok(!itemLabels(box.already_understood).includes("Empty illegal status"));
    assert.ok(!itemLabels(box.already_understood).includes("Hypothetical conflict status"));
  });

  wrap("H/filter: empty cleaned labels are omitted even when otherwise eligible", () => {
    const box = projectDecisionUnderstandingBox(
      sessionWithUnderstoodItems([
        { dir_id: "DIR_BLANK", label: " \n  \t ", fact_ids: ["f1"], status: "known", user_confirmed_any: true },
        { dir_id: "DIR_TIME", label: "Has a written offer", fact_ids: ["f1"], status: "known", user_confirmed_any: true },
      ]),
    );
    assert.deepEqual(box.already_understood, [
      { label: "Has a written offer", status: "known", kind: "reality" },
    ]);
  });

  wrap("H/filter: mixed items keep one-to-one label and status correspondence", () => {
    const box = projectDecisionUnderstandingBox(
      sessionWithUnderstoodItems([
        { dir_id: "DIR_TIME", label: "Has a written offer", fact_ids: ["f1"], status: "known", user_confirmed_any: true },
        { dir_id: "DIR_INFERRED", label: "Model inferred the team is unstable", fact_ids: ["f2"], status: "known", user_confirmed_any: false },
        { dir_id: "DIR_VISA", label: "Visa requirement", fact_ids: ["f_na"], status: "n_a", user_confirmed_any: true },
        { dir_id: "DIR_SKIP", label: "Covered but unconfirmed skip", fact_ids: [], status: "n_a", user_confirmed_any: false },
        { dir_id: "DIR_BLANK", label: "   \n\t  ", fact_ids: ["f1"], status: "known", user_confirmed_any: true },
        { dir_id: "DIR_UNK", label: "Illegal unknown status", fact_ids: ["f1"], status: "unknown" as "known", user_confirmed_any: true },
      ]),
    );
    assert.deepEqual(box.already_understood, [
      { label: "Has a written offer", status: "known", kind: "reality" },
      { label: "Visa requirement", status: "n_a", kind: "reality" },
    ]);
    assert.equal(box.already_understood[0]?.label, "Has a written offer");
    assert.equal(box.already_understood[0]?.status, "known");
    assert.equal(box.already_understood[1]?.label, "Visa requirement");
    assert.equal(box.already_understood[1]?.status, "n_a");
    assert.ok(!itemLabels(box.already_understood).includes("Model inferred the team is unstable"));
    assert.ok(!itemLabels(box.already_understood).includes("Covered but unconfirmed skip"));
    assert.ok(!itemLabels(box.already_understood).includes("Illegal unknown status"));
    assert.ok(!box.already_understood.some((item) => item.label.trim() === ""));
  });

  wrap("H/filter: still_need, conflicts, progress, insight, and current question are preserved", () => {
    const box = projectDecisionUnderstandingBox(
      sessionWithUnderstoodItems([
        { dir_id: "DIR_INFERRED", label: "Model inferred the team is unstable", fact_ids: ["f2"], status: "known", user_confirmed_any: false },
        { dir_id: "DIR_TIME", label: "Has a written offer", fact_ids: ["f1"], status: "known", user_confirmed_any: true },
        { dir_id: "DIR_VISA", label: "Visa requirement", fact_ids: ["f_na"], status: "n_a", user_confirmed_any: true },
      ]),
    );
    assert.deepEqual(box.already_understood, [
      { label: "Has a written offer", status: "known", kind: "reality" },
      { label: "Visa requirement", status: "n_a", kind: "reality" },
    ]);
    assert.ok(box.still_need.some((item) => item.includes("latest date")));
    assert.ok(box.conflicts.some((item) => item.includes("May") && item.includes("August")));
    assert.equal(box.progress_percent, 91);
    assert.equal(box.progress_complete, false);
    assert.equal(box.show_personal_pattern, true);
    assert.deepEqual(box.personal_pattern_insights, ["A helpful career pattern"]);
    assert.equal(box.current_question, "What is the latest date you must decide?");
  });

  wrap("H/render: panel shows personal trait analysis when insights available", () => {
    const base = sessionWithUnderstoodItems([
      { dir_id: "DIR_TIME", label: "Has a written offer", fact_ids: ["f1"], status: "known", user_confirmed_any: true },
    ]);
    const session = {
      ...base,
      messages: [
        {
          role: "user",
          content: "Considering a job change",
          timestamp: "2026-11-18T12:00:00.000Z",
          client_id: "u_insight",
        },
      ],
    } as POJUSessionState;
    const stamped = stampDecisionUnderstandingBoxOnLastUser(session);
    const snap = stamped.messages.find((m) => m.client_id === "u_insight")?.meta
      ?.decision_understanding_box as
      | ReturnType<typeof projectDecisionUnderstandingBox>
      | undefined;
    assert.equal(snap?.show_personal_pattern, true);
    assert.deepEqual(snap?.personal_pattern_insights, ["A helpful career pattern"]);
    const zhMarkup = renderToStaticMarkup(
      createElement(DecisionUnderstandingPanel, {
        box: snap,
        locale: "zh",
        defaultExpanded: true,
      }),
    );
    assert.match(zhMarkup, /个人特征分析/);
    assert.match(zhMarkup, /A helpful career pattern/);
    assert.match(zhMarkup, /不等同于已确认的现实事实/);
    // Insights must not be projected into RealityFacts by the DU box path.
    assert.doesNotMatch(
      JSON.stringify(stamped.decision_context?.reality_facts ?? []),
      /A helpful career pattern|bazi_dir_primary/,
    );
    const noneSession = readySession({
      decision_understanding: readyUnderstanding({
        personal_pattern_insight: { status: "none", insights: [] },
      } as Partial<UnderstandingState>),
    });
    const noneMarkup = renderToStaticMarkup(
      createElement(DecisionUnderstandingPanel, {
        session: noneSession,
        locale: "zh",
        defaultExpanded: true,
      }),
    );
    assert.doesNotMatch(noneMarkup, /个人特征分析/);
  });

  wrap("H/render: panel shows not-applicable marker for n_a only, not for known", () => {
    const session = sessionWithUnderstoodItems([
      { dir_id: "DIR_TIME", label: "Has a written offer", fact_ids: ["f1"], status: "known", user_confirmed_any: true },
      { dir_id: "DIR_VISA", label: "Visa requirement", fact_ids: ["f_na"], status: "n_a", user_confirmed_any: true },
    ]);
    const zhMarkup = renderToStaticMarkup(
      createElement(DecisionUnderstandingPanel, {
        session,
        locale: "zh",
        defaultExpanded: true,
      }),
    );
    const enMarkup = renderToStaticMarkup(
      createElement(DecisionUnderstandingPanel, {
        session,
        locale: "en",
        defaultExpanded: true,
      }),
    );
    const collapsedMarkup = renderToStaticMarkup(
      createElement(DecisionUnderstandingPanel, { session, locale: "en" }),
    );
    assert.match(collapsedMarkup, /Show details/);
    assert.doesNotMatch(collapsedMarkup, /Personal trait analysis/);
    assert.doesNotMatch(collapsedMarkup, /Decision information already clear|Already understood/);
    assert.match(collapsedMarkup, /Decision information collection/);
    const zhNa = "\u5df2\u786e\u8ba4\u4e0d\u9002\u7528";
    const zhAlready = "\u5df2\u7ecf\u660e\u786e\u7684\u51b3\u7b56\u4fe1\u606f";
    const zhItems = listItemsAfterHeading(zhMarkup, zhAlready);
    const enItems = listItemsAfterHeading(enMarkup, "Decision information already clear");
    assert.equal(zhItems.length, 2, zhMarkup);
    assert.match(zhItems[0] ?? "", /Has a written offer/);
    assert.doesNotMatch(zhItems[0] ?? "", new RegExp(`${zhNa}|Not applicable`));
    assert.match(zhItems[1] ?? "", /Visa requirement/);
    assert.match(zhItems[1] ?? "", new RegExp(zhNa));
    assert.doesNotMatch(zhItems[1] ?? "", /Not applicable/);
    assert.equal(enItems.length, 2, enMarkup);
    assert.match(enItems[0] ?? "", /Has a written offer/);
    assert.doesNotMatch(enItems[0] ?? "", /Not applicable|\u5df2\u786e\u8ba4\u4e0d\u9002\u7528/);
    assert.match(enItems[1] ?? "", /Visa requirement/);
    assert.match(enItems[1] ?? "", /Not applicable/);
    assert.doesNotMatch(enItems[1] ?? "", new RegExp(zhNa));
    assert.match(zhMarkup, /The latest date a decision must be made/);
    assert.match(zhMarkup, /Wants to move in May/);
    assert.match(zhMarkup, /个人特征分析/);
    assert.match(zhMarkup, /A helpful career pattern/);
    // Current question lives in the chat bubble / composer replies, not the Understanding box.
    assert.doesNotMatch(zhMarkup, /What is the latest date you must decide\?/);
    assert.match(enMarkup, /Still need to understand/);
    assert.match(enMarkup, /Personal trait analysis/);
    assert.match(enMarkup, /A helpful career pattern/);
    assert.match(enMarkup, /Decision information already clear/);
  });

  console.log(`Passed ${passed} checks`);
}

main();
