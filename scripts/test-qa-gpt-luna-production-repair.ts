/**
 * Production Q&A repair — ALS / fail-closed / understanding / PASS hold.
 *
 *   pnpm test:qa-gpt-luna-production-repair
 *
 * No live OpenRouter.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

let passed = 0;
let failed = 0;

async function check(label: string, fn: () => void | Promise<void>) {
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

const root = process.cwd();

function read(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

async function main() {
  console.log("\n=== Q&A GPT-6 Luna production repair ===\n");

  await check("ALS backend is native AsyncLocalStorage", async () => {
    const {
      __resetQaGptLunaAlsForTests,
      getQaGptLunaAlsBackendKind,
    } = await import("@/lib/poju/qa-gpt-luna/reasoning-summary-als");
    __resetQaGptLunaAlsForTests();
    assert.equal(getQaGptLunaAlsBackendKind(), "als");
  });

  await check("ALS preserves context across await + nested promises", async () => {
    const {
      __resetQaGptLunaAlsForTests,
      isQaGptLunaTurnActive,
      runWithQaReasoningSummarySink,
    } = await import("@/lib/poju/qa-gpt-luna/reasoning-summary-als");
    __resetQaGptLunaAlsForTests();
    assert.equal(isQaGptLunaTurnActive(), false);
    const seen: boolean[] = [];
    await runWithQaReasoningSummarySink({ onDelta: () => undefined }, async () => {
      seen.push(isQaGptLunaTurnActive());
      await Promise.resolve();
      seen.push(isQaGptLunaTurnActive());
      await new Promise<void>((r) => setTimeout(r, 5));
      seen.push(isQaGptLunaTurnActive());
    });
    assert.deepEqual(seen, [true, true, true]);
    assert.equal(isQaGptLunaTurnActive(), false);
  });

  await check("ALS isolates concurrent A/B turns", async () => {
    const {
      __resetQaGptLunaAlsForTests,
      isQaGptLunaTurnActive,
      runWithQaReasoningSummarySink,
    } = await import("@/lib/poju/qa-gpt-luna/reasoning-summary-als");
    __resetQaGptLunaAlsForTests();
    const order: string[] = [];
    const a = runWithQaReasoningSummarySink({ onDelta: () => undefined }, async () => {
      order.push(`a-enter:${isQaGptLunaTurnActive()}`);
      await new Promise<void>((r) => setTimeout(r, 20));
      order.push(`a-mid:${isQaGptLunaTurnActive()}`);
      return "a";
    });
    const b = runWithQaReasoningSummarySink({ onDelta: () => undefined }, async () => {
      order.push(`b-enter:${isQaGptLunaTurnActive()}`);
      await new Promise<void>((r) => setTimeout(r, 5));
      order.push(`b-mid:${isQaGptLunaTurnActive()}`);
      return "b";
    });
    const [ra, rb] = await Promise.all([a, b]);
    assert.equal(ra, "a");
    assert.equal(rb, "b");
    assert.ok(order.every((x) => x.endsWith(":true")));
    assert.equal(isQaGptLunaTurnActive(), false);
  });

  await check("requireQaGptLunaTurnActive fail-closed under VERCEL", async () => {
    const {
      __resetQaGptLunaAlsForTests,
      requireQaGptLunaTurnActive,
      QaGptLunaContextError,
    } = await import("@/lib/poju/qa-gpt-luna/reasoning-summary-als");
    __resetQaGptLunaAlsForTests();
    const prevVercel = process.env.VERCEL;
    const prevAllow = process.env.POJU_QA_ALLOW_LEGACY_CHAT;
    process.env.VERCEL = "1";
    delete process.env.POJU_QA_ALLOW_LEGACY_CHAT;
    try {
      assert.throws(
        () => requireQaGptLunaTurnActive("unit_test_fail_closed"),
        (err: unknown) => err instanceof QaGptLunaContextError,
      );
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
      if (prevAllow === undefined) delete process.env.POJU_QA_ALLOW_LEGACY_CHAT;
      else process.env.POJU_QA_ALLOW_LEGACY_CHAT = prevAllow;
    }
  });

  async function withEnv(
    patch: Record<string, string | undefined>,
    fn: () => void | Promise<void>,
  ) {
    const keys = Object.keys(patch);
    const prev: Record<string, string | undefined> = {};
    for (const key of keys) {
      prev[key] = process.env[key];
      const next = patch[key];
      if (next === undefined) delete process.env[key];
      else process.env[key] = next;
    }
    try {
      await fn();
    } finally {
      for (const key of keys) {
        const v = prev[key];
        if (v === undefined) delete process.env[key];
        else process.env[key] = v;
      }
    }
  }

  await check("legacy switch cannot bypass fail-closed when VERCEL=1", async () => {
    const {
      __resetQaGptLunaAlsForTests,
      requireQaGptLunaTurnActive,
      shouldFailClosedWithoutLuna,
      QaGptLunaContextError,
    } = await import("@/lib/poju/qa-gpt-luna/reasoning-summary-als");
    __resetQaGptLunaAlsForTests();
    await withEnv(
      {
        VERCEL: "1",
        VERCEL_ENV: undefined,
        NODE_ENV: "development",
        POJU_QA_ALLOW_LEGACY_CHAT: "1",
        POJU_QA_LUNA_REQUIRE: undefined,
      },
      () => {
        assert.equal(shouldFailClosedWithoutLuna(), true);
        assert.throws(
          () => requireQaGptLunaTurnActive("bypass_vercel"),
          (err: unknown) => err instanceof QaGptLunaContextError,
        );
      },
    );
  });

  await check("legacy switch cannot bypass when VERCEL_ENV=production", async () => {
    const {
      __resetQaGptLunaAlsForTests,
      requireQaGptLunaTurnActive,
      shouldFailClosedWithoutLuna,
      QaGptLunaContextError,
    } = await import("@/lib/poju/qa-gpt-luna/reasoning-summary-als");
    __resetQaGptLunaAlsForTests();
    await withEnv(
      {
        VERCEL: undefined,
        VERCEL_ENV: "production",
        NODE_ENV: "development",
        POJU_QA_ALLOW_LEGACY_CHAT: "1",
        POJU_QA_LUNA_REQUIRE: undefined,
      },
      () => {
        assert.equal(shouldFailClosedWithoutLuna(), true);
        assert.throws(
          () => requireQaGptLunaTurnActive("bypass_vercel_env_production"),
          (err: unknown) => err instanceof QaGptLunaContextError,
        );
      },
    );
  });

  await check("legacy switch cannot bypass when VERCEL_ENV=preview", async () => {
    const {
      __resetQaGptLunaAlsForTests,
      requireQaGptLunaTurnActive,
      shouldFailClosedWithoutLuna,
      QaGptLunaContextError,
    } = await import("@/lib/poju/qa-gpt-luna/reasoning-summary-als");
    __resetQaGptLunaAlsForTests();
    await withEnv(
      {
        VERCEL: undefined,
        VERCEL_ENV: "preview",
        NODE_ENV: "development",
        POJU_QA_ALLOW_LEGACY_CHAT: "1",
        POJU_QA_LUNA_REQUIRE: undefined,
      },
      () => {
        assert.equal(shouldFailClosedWithoutLuna(), true);
        assert.throws(
          () => requireQaGptLunaTurnActive("bypass_vercel_env_preview"),
          (err: unknown) => err instanceof QaGptLunaContextError,
        );
      },
    );
  });

  await check("legacy switch cannot bypass when NODE_ENV=production", async () => {
    const {
      __resetQaGptLunaAlsForTests,
      requireQaGptLunaTurnActive,
      shouldFailClosedWithoutLuna,
      QaGptLunaContextError,
    } = await import("@/lib/poju/qa-gpt-luna/reasoning-summary-als");
    __resetQaGptLunaAlsForTests();
    await withEnv(
      {
        VERCEL: undefined,
        VERCEL_ENV: undefined,
        NODE_ENV: "production",
        POJU_QA_ALLOW_LEGACY_CHAT: "1",
        POJU_QA_LUNA_REQUIRE: undefined,
      },
      () => {
        assert.equal(shouldFailClosedWithoutLuna(), true);
        assert.throws(
          () => requireQaGptLunaTurnActive("bypass_node_env_production"),
          (err: unknown) => err instanceof QaGptLunaContextError,
        );
      },
    );
  });

  await check("local development may allow legacy with POJU_QA_ALLOW_LEGACY_CHAT=1", async () => {
    const {
      __resetQaGptLunaAlsForTests,
      requireQaGptLunaTurnActive,
      shouldFailClosedWithoutLuna,
    } = await import("@/lib/poju/qa-gpt-luna/reasoning-summary-als");
    __resetQaGptLunaAlsForTests();
    await withEnv(
      {
        VERCEL: undefined,
        VERCEL_ENV: undefined,
        NODE_ENV: "development",
        POJU_QA_ALLOW_LEGACY_CHAT: "1",
        POJU_QA_LUNA_REQUIRE: undefined,
      },
      () => {
        assert.equal(shouldFailClosedWithoutLuna(), false);
        assert.doesNotThrow(() =>
          requireQaGptLunaTurnActive("local_legacy_allowed"),
        );
      },
    );
  });

  await check("callQaGptLunaJson blocks non-Luna model slug", async () => {
    const src = read("lib/poju/qa-gpt-luna/call-json.ts");
    assert.match(src, /qa_luna_model_blocked/);
    assert.match(src, /openai\/gpt-6-luna-pro/);
    assert.match(src, /qa_luna_route_decision/);
  });

  await check("understanding / answer always Luna; transport fail-closed before DeepSeek", async () => {
    const understanding = read("lib/poju/decision-intake/understanding-response-model.ts");
    const answer = read("lib/poju/decision-intake/answer-interpretation-model.ts");
    const transport = read("lib/poju/shared/transport.ts");
    assert.match(understanding, /callQaGptLunaJson/);
    assert.doesNotMatch(understanding, /openRouterChatCompletion/);
    assert.match(answer, /callQaGptLunaJson/);
    assert.doesNotMatch(answer, /openRouterChatCompletion/);
    assert.match(transport, /shouldFailClosedWithoutLuna/);
    assert.match(transport, /requireQaGptLunaTurnActive/);
  });

  await check("conflictsScore does not inflate percent with empty conflict list", async () => {
    const { computeReadinessProgress } = await import(
      "@/lib/poju/decision-intake/understanding-state"
    );
    const progress = computeReadinessProgress({
      dc: {
        context_id: "c2",
        version: 1,
        status: "draft",
        content_hash: "h",
        updated_at: new Date().toISOString(),
        definition: { decision_question: "要不要换工作" },
        dirs: [
          {
            dir_id: "DIR-STATUS-QUO",
            need: "当前工作与生活基线",
            why: "x",
            required_fact_roles: ["status_quo"],
            current_state: "unknown",
            partial_satisfaction: false,
            agenda_item_ids: [],
            id_lifecycle: "active",
          },
        ],
        reality_facts: [
          {
            fact_id: "fact_u1",
            statement: "每天都像在消耗自己",
            status: "unverified",
            verification_level: "user_asserted",
            source_stage: "collecting",
            source_turn_id: "t2",
            fact_roles: ["status_quo"],
            related_dir_ids: ["DIR-STATUS-QUO"],
            updated_at: new Date().toISOString(),
          },
        ],
        constraints: [],
        conflicts: [],
        hypotheses: [],
      } as never,
      blueprint: {
        blueprint_version: 1,
        decision_question: "要不要换工作",
        dir_ids: ["DIR-STATUS-QUO"],
        directions: [
          {
            direction_id: "d1",
            label: "status",
            priority: "P0",
            dir_ids: ["DIR-STATUS-QUO"],
            needed_info: "baseline",
          },
        ],
      } as never,
      sufficiency: {
        verdict: "insufficient",
        canStop: false,
        reasons: [],
      } as never,
    });
    // Must not award fake conflict credit → classic false ~18%.
    assert.ok(
      progress.percent < 10,
      `expected low percent without conflict credit, got ${progress.percent}`,
    );
  });

  await check("ALS has no sync finally fallback that clears before await", async () => {
    const src = read("lib/poju/qa-gpt-luna/reasoning-summary-als.ts");
    assert.match(src, /async_safe_fallback/);
    assert.match(src, /qa_luna_als_unavailable/);
    assert.match(src, /getBuiltinModule/);
    assert.match(src, /__poju_qa_gpt_luna_als_store_v2__/);
    assert.match(src, /isLegacyChatAllowedForLocalDev/);
    // Production runtime body must not mention the legacy env switch.
    const prodFn = src.match(
      /function isProductionQaRuntime\(\): boolean \{[\s\S]*?\n\}/,
    );
    assert.ok(prodFn, "isProductionQaRuntime function missing");
    assert.doesNotMatch(prodFn[0], /POJU_QA_ALLOW_LEGACY_CHAT/);
    // The dangerous pattern: finally { current = prev } right after return fn() without Promise.finally
    assert.doesNotMatch(
      src,
      /try \{\s*return fn\(\);\s*\} finally \{\s*current = prev;\s*\}/,
    );
  });

  await check("PASS success hold uses passGateSuccessHoldMs", async () => {
    const ui = read("components/poju/POJUChatUI.tsx");
    const modal = read("components/poju/PivotFirstPassGateModal.tsx");
    assert.match(ui, /passGateSuccessHoldMs/);
    assert.match(ui, /realSpend/);
    assert.match(modal, /return 1500/);
  });

  await check("readiness: decision_question alone → 0% / not started", async () => {
    const { computeReadinessProgress } = await import(
      "@/lib/poju/decision-intake/understanding-state"
    );
    const progress = computeReadinessProgress({
      dc: {
        context_id: "c1",
        version: 1,
        status: "draft",
        content_hash: "h",
        updated_at: new Date().toISOString(),
        definition: { decision_question: "要不要换工作" },
        dirs: [
          {
            dir_id: "DIR-OPT-ON-TABLE",
            need: "有哪些真实可选方案",
            why: "x",
            required_fact_roles: ["option"],
            current_state: "unknown",
            partial_satisfaction: false,
            agenda_item_ids: [],
            id_lifecycle: "active",
          },
        ],
        reality_facts: [
          {
            fact_id: "fact_dq_c1",
            statement: "要不要换工作",
            status: "unverified",
            verification_level: "user_asserted",
            source_stage: "opening",
            source_turn_id: "t1",
            fact_roles: ["decision_question"],
            related_dir_ids: ["DIR-DEF-QUESTION"],
            updated_at: new Date().toISOString(),
          },
        ],
        constraints: [],
        conflicts: [],
        hypotheses: [],
      } as never,
      blueprint: {
        blueprint_version: 1,
        decision_question: "要不要换工作",
        dir_ids: ["DIR-OPT-ON-TABLE"],
        directions: [
          {
            direction_id: "d1",
            label: "options",
            priority: "P0",
            dir_ids: ["DIR-OPT-ON-TABLE"],
            needed_info: "options",
          },
        ],
      } as never,
      sufficiency: {
        verdict: "insufficient",
        canStop: false,
        reasons: [],
      } as never,
    });
    assert.equal(progress.percent, 0);
    assert.equal(progress.complete, false);
  });

  await check("UI projects decision intent into already_understood", async () => {
    const { projectDecisionUnderstandingBox } = await import(
      "@/lib/poju/decision-intake/ui-projection"
    );
    const box = projectDecisionUnderstandingBox({
      session_id: "s1",
      original_question: "我想看看自己现在是不是应该换工作，最近真的有点迷茫。",
      locked_output_locale: "zh",
      messages: [],
      decision_context: {
        context_id: "c1",
        version: 1,
        status: "draft",
        content_hash: "h",
        updated_at: new Date().toISOString(),
        definition: {
          decision_question: "现在是不是应该换工作",
        },
        dirs: [],
        reality_facts: [
          {
            fact_id: "fact_open_considering_job_change_c1",
            statement: "正在判断现在是否应该换工作",
            status: "unverified",
            verification_level: "user_asserted",
            source_stage: "opening",
            source_turn_id: "t1",
            fact_roles: ["decision_question"],
            related_dir_ids: ["DIR-DEF-QUESTION"],
            updated_at: new Date().toISOString(),
          },
          {
            fact_id: "fact_open_subjective_confusion_c1",
            statement: "最近感到迷茫",
            status: "unverified",
            verification_level: "user_asserted",
            source_stage: "opening",
            source_turn_id: "t1",
            fact_roles: ["status_quo"],
            related_dir_ids: ["DIR-STATUS-QUO"],
            updated_at: new Date().toISOString(),
          },
        ],
        constraints: [],
        conflicts: [],
        hypotheses: [],
      },
      decision_understanding: {
        readiness_progress: {
          percent: 18,
          complete: false,
          basis: "ddr_dir_gate",
          components: {
            ddr: 0,
            p0_dir: 0,
            p1_dir: 0,
            constraints: 0,
            conflicts: 100,
            sufficiency: 0,
          },
        },
        need_to_understand: {
          items: [
            {
              kind: "dir_based",
              dir_id: "DIR-OPT-ON-TABLE",
              ddr_ids: ["DDR1"],
              direction_id: "d1",
              priority: "P0",
              why: "x",
              missing_content: "missing_roles:option,stakes; 有哪些真实可选方案",
              may_affect_p5_ranking: true,
              gap_type: "unknown",
              must_continue: true,
              need_id: "need:dc:DIR-OPT-ON-TABLE",
            },
            {
              kind: "dir_based",
              dir_id: "DIR-OPT-ON-TABLE",
              ddr_ids: ["DDR1"],
              direction_id: "d1",
              priority: "P0",
              why: "x",
              missing_content: "option · stakes · 有哪些真实可选方案",
              may_affect_p5_ranking: true,
              gap_type: "unknown",
              must_continue: true,
              need_id: "need:dc:DIR-OPT-ON-TABLE",
            },
          ],
        },
        understood: { items: [] },
        current_understanding: { summary: "用户在考虑换工作" },
        personal_pattern_insight: { status: "none", insights: [] },
        readiness: { verdict: "continue", can_ask: true, reasons: [] },
        budget: {
          session_asked_count: 0,
          hard_budget_limit: 12,
          remaining_hard_budget: 12,
        },
      },
    } as never);

    assert.ok(
      box.already_understood.some((i) => i.label.includes("换工作")),
      `expected job-change intent, got ${JSON.stringify(box.already_understood)}`,
    );
    assert.ok(
      box.already_understood.some((i) => i.label.includes("迷茫")),
      `expected confusion claim, got ${JSON.stringify(box.already_understood)}`,
    );
    // Fake 18% without substantive facts must not surface.
    assert.equal(box.progress_percent, null);
    assert.equal(box.still_need.length, 1);
    assert.ok(!/\boption\b/i.test(box.still_need.join(" ")));
    assert.ok(!/\bstakes\b/i.test(box.still_need.join(" ")));
    assert.match(box.still_need[0] ?? "", /可选方案|真实可选/);
  });

  await check("opening claim specs match career confusion first ask", async () => {
    const { matchOpeningClaims } = await import(
      "@/lib/poju/decision-intake/opening-asserted-facts"
    );
    const hits = matchOpeningClaims(
      "你好，我想看看自己现在是不是应该换工作，最近真的有点迷茫。",
    );
    const keys = hits.map((h) => h.claim_key);
    assert.ok(keys.includes("considering_job_change"));
    assert.ok(keys.includes("subjective_confusion"));
  });

  await check("response_text prompt forbids full formal question echo", async () => {
    const src = read("lib/poju/decision-intake/understanding-response-model.ts");
    assert.match(src, /禁止在 response_text 里写出完整正式问题/);
    assert.match(src, /split\(question_text\)/);
  });

  await check("SSE reasoning summary chain still present", async () => {
    const stream = read("lib/poju/poju-chat-stream.ts");
    const client = read("lib/poju/session-authority/chat-client.ts");
    assert.match(stream, /reasoning_summary_delta/);
    assert.match(client, /reasoning_summary_delta/);
    assert.match(client, /stream=1/);
  });

  await check("public/sw.js unchanged (sha256 guard)", async () => {
    const buf = readFileSync(join(root, "public/sw.js"));
    const hash = createHash("sha256").update(buf).digest("hex").toUpperCase();
    assert.equal(
      hash,
      "CA33D7DEB77ED8CDA09A029585EE6670A5054C08F05630405BEDFF3EAD13844B",
    );
  });

  console.log(`\n=== Result: ${passed} passed, ${failed} failed ===\n`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
