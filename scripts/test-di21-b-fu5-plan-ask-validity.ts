/**
 * DI21-B-FU5 — plan ask self-validity, fail-closed bubble, single-ask Primary.
 *
 *   pnpm exec tsx scripts/test-di21-b-fu5-plan-ask-validity.ts
 *
 * Mocked / static only — not live Luna E2E.
 */
import assert from "node:assert/strict";
import { assertPlanQuestionTextValid } from "../lib/poju/decision-intake/question-generation";
import {
  M1_ASK_FAIL_CLOSED_BUBBLE,
  renderAuthorizedAskAssistantBubble,
  resolveAuthorizedAskBubble,
} from "../lib/poju/decision-intake/resolve-authorized-ask-bubble";
import type { AdaptiveQuestionPlan } from "../lib/poju/decision-intake/types";

const NOW = "2026-12-07T15:00:00.000Z";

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

function plan(text: string, patch: Partial<AdaptiveQuestionPlan> = {}): AdaptiveQuestionPlan {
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
    ...patch,
  };
}

async function main() {
  console.log("DI21-B-FU5 plan ask validity (mocked / static)");

  const liveAsk =
    "关于「要不要接受新 offer？」——有哪些真实可选方案（不要只重复决策目标）？";
  const weatherAsk =
    "今天天气看起来不错，要不要下午出去散步顺便喝杯咖啡聊聊天？";
  const unrelatedAuth = "请告诉我你最喜欢的电影是什么，为什么喜欢它？";
  const primaryLeftover =
    "Primary残留：资金、时间方面有哪些具体硬限制？请详细说明。";

  await check("assertPlanQuestionTextValid: anchored Chinese ask passes", () => {
    const v = assertPlanQuestionTextValid(plan(liveAsk));
    assert.equal(v.ok, true);
    if (v.ok) assert.equal(v.text, liveAsk);
  });

  await check(
    "assertPlanQuestionTextValid: non-empty >16 unrelated ask fails (no self planHit)",
    () => {
      assert.ok(weatherAsk.trim().length > 16);
      const v = assertPlanQuestionTextValid(
        plan(weatherAsk, {
          expected_info: "有哪些真实可选方案",
          dir_ids: ["DIR-OPT-ON-TABLE"],
        }),
      );
      assert.equal(v.ok, false);
      if (!v.ok) assert.equal(v.reason, "plan_question_target_mismatch");
    },
  );

  await check(
    "resolveAuthorizedAskBubble: unrelated non-empty plan → fail_closed",
    () => {
      const bubble = resolveAuthorizedAskBubble({
        plan: plan(weatherAsk),
        authorized_question: unrelatedAuth,
        model_response_text: primaryLeftover,
      });
      assert.equal(bubble.kind, "fail_closed");
      if (bubble.kind === "fail_closed") {
        assert.equal(bubble.reason, "plan_question_target_mismatch");
      }
    },
  );

  await check(
    "agent-facing render: invalid plan shows system fail-closed, not 理解确认 / auth / Primary",
    () => {
      const bubble = resolveAuthorizedAskBubble({
        plan: plan(weatherAsk),
        authorized_question: unrelatedAuth,
        model_response_text: primaryLeftover,
      });
      const rendered = renderAuthorizedAskAssistantBubble({ bubble });
      assert.equal(rendered.kind, "fail_closed");
      assert.equal(rendered.content, M1_ASK_FAIL_CLOSED_BUBBLE);
      assert.ok(rendered.content.startsWith("【系统】"));
      assert.equal(rendered.content.includes("【理解确认】"), false);
      assert.equal(rendered.content.includes(unrelatedAuth), false);
      assert.equal(rendered.content.includes(primaryLeftover), false);
      assert.equal(rendered.content.includes(weatherAsk), false);
    },
  );

  await check(
    "Primary embeds plan ask + second investigation question → keep only plan ask",
    () => {
      const primary =
        `${liveAsk}\n\n另外，你对年薪底线还有哪些硬性要求？`;
      const bubble = resolveAuthorizedAskBubble({
        plan: plan(liveAsk),
        authorized_question: liveAsk,
        model_response_text: primary,
      });
      assert.equal(bubble.kind, "ask");
      if (bubble.kind === "ask") {
        assert.equal(bubble.text, liveAsk);
        assert.equal(bubble.text.includes("年薪底线"), false);
        assert.equal(bubble.text.includes("另外"), false);
      }
    },
  );

  await check(
    "Primary embeds plan ask + non-question elaboration → may keep Primary wording",
    () => {
      const primary =
        `${liveAsk}\n\n（补充：请尽量列出现有 offer / 内部调岗 / 观望）`;
      const bubble = resolveAuthorizedAskBubble({
        plan: plan(liveAsk),
        authorized_question: liveAsk,
        model_response_text: primary,
      });
      assert.equal(bubble.kind, "ask");
      if (bubble.kind === "ask") {
        assert.equal(bubble.text, primary);
        assert.ok(bubble.text.includes(liveAsk));
      }
    },
  );

  await check("empty plan still fail-closed", () => {
    const bubble = resolveAuthorizedAskBubble({
      plan: plan(""),
      authorized_question: unrelatedAuth,
    });
    assert.equal(bubble.kind, "fail_closed");
    const rendered = renderAuthorizedAskAssistantBubble({ bubble });
    assert.equal(rendered.content, M1_ASK_FAIL_CLOSED_BUBBLE);
  });

  console.log(`\nDI21-B-FU5 plan ask validity done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
