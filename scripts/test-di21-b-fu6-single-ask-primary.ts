/**
 * DI21-B-FU6 — Primary single-ask constraint (before / after / both).
 *
 *   pnpm exec tsx scripts/test-di21-b-fu6-single-ask-primary.ts
 *
 * Mocked / static only — not live Luna E2E.
 */
import assert from "node:assert/strict";
import { primaryReplyHasSecondInvestigationQuestion } from "../lib/poju/decision-intake/question-generation";
import { resolveAuthorizedAskBubble } from "../lib/poju/decision-intake/resolve-authorized-ask-bubble";
import type { AdaptiveQuestionPlan } from "../lib/poju/decision-intake/types";

const NOW = "2026-12-07T15:10:00.000Z";

let passed = 0;
let failed = 0;

async function check(label: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (e) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    console.error(e);
  }
}

function plan(text: string): AdaptiveQuestionPlan {
  return {
    plan_id: "plan_live",
    candidate_id: "cq_live",
    direction_id: "dir_main",
    ddr_ids: ["ddr_1"],
    dir_ids: ["DIR-OPT-ON-TABLE"],
    fact_role_codes: ["v1/dir/DIR-OPT-ON-TABLE/role/option"],
    missing_info: "options",
    decision_value: "high",
    ask_now_reason: "gap",
    expected_info: "有哪些真实可选方案",
    depth: 1,
    budget_cost: 1,
    remaining_hard_budget: 8,
    gate_class: "P0",
    scope_boundary: "collecting",
    rationale: "test",
    question_text: text,
    built_at: NOW,
    scoring_path: "test",
  };
}

async function main() {
  console.log("DI21-B-FU6 single-ask Primary (mocked / static)");

  const liveAsk =
    "关于「要不要接受新 offer？」——有哪些真实可选方案（不要只重复决策目标）？";

  await check("helper: second ZH？ before plan ask → true", () => {
    const reply = `顺便问一下，你目前的年薪是多少？\n\n${liveAsk}`;
    assert.equal(primaryReplyHasSecondInvestigationQuestion(reply, liveAsk), true);
  });

  await check("helper: second EN? before plan ask → true", () => {
    const reply = `Quick side question: what is your current base salary?\n\n${liveAsk}`;
    assert.equal(primaryReplyHasSecondInvestigationQuestion(reply, liveAsk), true);
  });

  await check("helper: second ZH？ after plan ask → true", () => {
    const reply = `${liveAsk}\n\n另外，你对年薪底线还有哪些硬性要求？`;
    assert.equal(primaryReplyHasSecondInvestigationQuestion(reply, liveAsk), true);
  });

  await check("helper: second EN? after plan ask → true", () => {
    const reply = `${liveAsk}\n\nAlso, what hard salary floor do you need?`;
    assert.equal(primaryReplyHasSecondInvestigationQuestion(reply, liveAsk), true);
  });

  await check("helper: second questions both before and after → true", () => {
    const reply =
      `先确认一件事：你现在还在职吗？\n\n${liveAsk}\n\n然后，搬家成本谁承担？`;
    assert.equal(primaryReplyHasSecondInvestigationQuestion(reply, liveAsk), true);
  });

  await check("helper: non-question elaboration only → false", () => {
    const reply =
      `${liveAsk}\n\n（补充：请尽量列出现有 offer / 内部调岗 / 观望）`;
    assert.equal(primaryReplyHasSecondInvestigationQuestion(reply, liveAsk), false);
  });

  await check("helper: duplicated plan ask embed → true (fail closed)", () => {
    const reply = `${liveAsk}\n\n重申一遍：${liveAsk}`;
    assert.equal(primaryReplyHasSecondInvestigationQuestion(reply, liveAsk), true);
  });

  await check("bubble: ZH？ before plan ask → keep only plan ask", () => {
    const primary = `顺便问一下，你目前的年薪是多少？\n\n${liveAsk}`;
    const bubble = resolveAuthorizedAskBubble({
      plan: plan(liveAsk),
      authorized_question: liveAsk,
      model_response_text: primary,
    });
    assert.equal(bubble.kind, "ask");
    if (bubble.kind === "ask") {
      assert.equal(bubble.text, liveAsk);
      assert.equal(bubble.text.includes("年薪"), false);
      assert.equal(bubble.text.includes("顺便"), false);
    }
  });

  await check("bubble: EN? before plan ask → keep only plan ask", () => {
    const primary = `Side ask: what is your current base salary?\n\n${liveAsk}`;
    const bubble = resolveAuthorizedAskBubble({
      plan: plan(liveAsk),
      authorized_question: liveAsk,
      model_response_text: primary,
    });
    assert.equal(bubble.kind, "ask");
    if (bubble.kind === "ask") {
      assert.equal(bubble.text, liveAsk);
      assert.equal(bubble.text.includes("salary"), false);
    }
  });

  await check("bubble: questions before and after → keep only plan ask", () => {
    const primary =
      `你现在还在职吗？\n\n${liveAsk}\n\n搬家成本谁承担？`;
    const bubble = resolveAuthorizedAskBubble({
      plan: plan(liveAsk),
      authorized_question: liveAsk,
      model_response_text: primary,
    });
    assert.equal(bubble.kind, "ask");
    if (bubble.kind === "ask") {
      assert.equal(bubble.text, liveAsk);
      assert.equal(bubble.text.includes("在职"), false);
      assert.equal(bubble.text.includes("搬家"), false);
    }
  });

  await check("bubble: DI21-G ask helper returns plan ask only (natural reply composed elsewhere)", () => {
    const primary =
      `${liveAsk}\n\n（补充：请尽量列出现有 offer / 内部调岗 / 观望）`;
    const bubble = resolveAuthorizedAskBubble({
      plan: plan(liveAsk),
      authorized_question: liveAsk,
      model_response_text: primary,
    });
    assert.equal(bubble.kind, "ask");
    if (bubble.kind === "ask") {
      // Ask authorization no longer embeds Primary elaboration into the ask text.
      assert.equal(bubble.text, liveAsk);
      assert.equal(bubble.text.includes("补充"), false);
    }
  });

  console.log(`\nDI21-B-FU6 single-ask Primary done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
