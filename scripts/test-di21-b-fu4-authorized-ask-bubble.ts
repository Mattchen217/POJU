/**
 * DI21-B-FU4 — agent ask-bubble presentation SSOT (updated DI21-G).
 *
 * `resolveAuthorizedAskBubble` validates only the formal ask.
 * Natural Primary reply composition is covered by DI21-G compose tests.
 *
 *   pnpm exec tsx scripts/test-di21-b-fu4-authorized-ask-bubble.ts
 *
 * Mocked / static only — not live Luna E2E.
 */
import assert from "node:assert/strict";
import {
  composeCollectingAssistantContent,
  resolveAuthorizedAskBubble,
} from "../lib/poju/decision-intake/resolve-authorized-ask-bubble";
import type { AdaptiveQuestionPlan } from "../lib/poju/decision-intake/types";

const NOW = "2026-12-07T14:00:00.000Z";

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
  console.log("DI21-B-FU4 authorized ask bubble (mocked / static)");

  const liveAsk = "关于「要不要接受新 offer？」——有哪些真实可选方案？";
  const otherCandidateAsk =
    "关于「要不要接受新 offer？」——资金、时间方面有哪些硬限制？";
  const unrelated = "今天天气怎么样，要不要出去散步？";
  const live = plan(liveAsk);

  await check("authorized_question matches plan → show validated plan ask", () => {
    const bubble = resolveAuthorizedAskBubble({
      plan: live,
      authorized_question: liveAsk,
    });
    assert.equal(bubble.kind, "ask");
    if (bubble.kind === "ask") {
      assert.equal(bubble.text, liveAsk);
      assert.equal(bubble.text.includes("硬限制"), false);
    }
  });

  await check("authorized_question is another candidate ask → must not show it", () => {
    const bubble = resolveAuthorizedAskBubble({
      plan: live,
      authorized_question: otherCandidateAsk,
    });
    assert.equal(bubble.kind, "ask");
    if (bubble.kind === "ask") {
      assert.equal(bubble.text, liveAsk);
      assert.equal(bubble.text.includes("硬限制"), false);
      assert.notEqual(bubble.text, otherCandidateAsk);
    }
  });

  await check("authorized_question unrelated → fall back to plan text", () => {
    const bubble = resolveAuthorizedAskBubble({
      plan: live,
      authorized_question: unrelated,
    });
    assert.equal(bubble.kind, "ask");
    if (bubble.kind === "ask") {
      assert.equal(bubble.text, liveAsk);
      assert.equal(bubble.text.includes("散步"), false);
    }
  });

  await check("Primary model_response_text mismatches plan → ask helper still returns plan ask only", () => {
    const bubble = resolveAuthorizedAskBubble({
      plan: live,
      authorized_question: liveAsk,
      model_response_text: otherCandidateAsk,
    });
    assert.equal(bubble.kind, "ask");
    if (bubble.kind === "ask") {
      assert.equal(bubble.text, liveAsk);
      assert.notEqual(bubble.text, otherCandidateAsk);
    }
  });

  await check("DI21-G: Primary natural reply not required to embed plan ask", () => {
    const natural =
      "你提到收入稳定和工作适配都重要，这里真正需要先厘清的是可选路径本身。";
    const bubble = resolveAuthorizedAskBubble({
      plan: live,
      authorized_question: liveAsk,
      model_response_text: natural,
    });
    assert.equal(bubble.kind, "ask");
    if (bubble.kind === "ask") {
      assert.equal(bubble.text, liveAsk);
      assert.equal(bubble.text.includes(natural), false);
    }
    const composed = composeCollectingAssistantContent({
      model_response_text: natural,
      ask_bubble: bubble,
    });
    assert.equal(composed.natural_reply_displayed, true);
    assert.equal(composed.authorized_ask_displayed, true);
    assert.ok(composed.content.includes(natural));
    assert.ok(composed.content.includes(liveAsk));
    assert.equal(composed.content.includes(natural + liveAsk), false);
  });

  await check("empty plan question_text → fail-closed, no ask bubble", () => {
    const bubble = resolveAuthorizedAskBubble({
      plan: plan(""),
      authorized_question: unrelated,
      model_response_text: otherCandidateAsk,
    });
    assert.equal(bubble.kind, "fail_closed");
    if (bubble.kind === "fail_closed") {
      assert.equal(bubble.reason, "empty_plan_question");
    }
  });

  await check("readiness-stop path must not be fed Primary leftovers via this helper when plan empty", () => {
    const bubble = resolveAuthorizedAskBubble({
      plan: plan("   "),
      model_response_text: "【理解确认】不该走到这里的 Primary 问句残留",
    });
    assert.equal(bubble.kind, "fail_closed");
  });

  console.log(`\nDI21-B-FU4 authorized ask bubble done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
