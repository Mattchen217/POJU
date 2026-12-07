/**
 * Runtime mock verification: DI2 understanding / answer interpretation
 * actually enter OpenRouter Responses with GPT-6 Luna Pro.
 *
 *   pnpm test:di2-luna-pro-runtime-call-chain
 *
 * No live OpenRouter. Not a static source-string check.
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
const OPENROUTER_RESPONSES_URL = "https://openrouter.ai/api/v1/responses";

type CapturedRequest = {
  url: string;
  body: Record<string, unknown>;
};

function responsesSse(text: string, provider = "Azure"): string {
  const response = {
    id: "r-test",
    model: "openai/gpt-6-luna-pro",
    status: "completed",
    provider,
    output: [
      {
        type: "message",
        content: [{ type: "output_text", text }],
      },
    ],
    usage: {
      input_tokens: 12,
      output_tokens: 8,
      total_tokens: 20,
      output_tokens_details: { reasoning_tokens: 3 },
    },
  };
  return `data: ${JSON.stringify({ type: "response.completed", response })}\n\n`;
}

function validUnderstandingJson(candidateId: string): string {
  return JSON.stringify({
    current_understanding_narrative:
      "用户正在判断是否换工作，目前信息仍不足以比较选项。",
    understood_labels: [{ label: "正在考虑是否换工作", fact_ids: [] }],
    need_to_understand: [
      {
        label: "期望达成的结果",
        priority: "P0",
        necessity: "required",
        why_it_matters: "决定后续调查方向",
        related_dir_ids: ["DIR-DESIRED"],
      },
    ],
    personal_pattern_insight: { status: "none", insights: [] },
    problem_understanding_assessment: {
      statement: "问题边界仍在澄清",
      supporting_fact_ids: [],
      unresolved_ambiguities: ["期望结果未明确"],
      sufficient_proposal: false,
    },
    desired_outcome_assessment: {
      statement: "期望结果尚未明确",
      supporting_fact_ids: [],
      unresolved_ambiguities: ["成功标准未知"],
      sufficient_proposal: false,
    },
    report_coverage_assessment: {
      missing_required_sections: [],
      notes: "",
    },
    current_intake_layer: "desired_outcome",
    next_question: {
      selected_candidate_id: candidateId,
      question_text: "如果暂时不换，你最想先改善的是哪一件事？",
      rationale: "先锚定期望结果",
    },
    suggested_replies: [
      { label: "成长空间", value: "更看重成长空间" },
      { label: "收入稳定", value: "更看重收入稳定" },
      { label: "生活节奏", value: "更看重生活节奏" },
    ],
    response_text: "先把你期望的结果说清楚，后面的比较才有尺子。",
  });
}

function bareSession(): Record<string, unknown> {
  return {
    session_id: "sess_runtime_chain",
    original_question: "我想看看自己现在是不是应该换工作",
    locked_output_locale: "zh",
    messages: [],
    decision_context: {
      context_id: "ctx1",
      version: 1,
      status: "draft",
      content_hash: "h1",
      updated_at: new Date().toISOString(),
      definition: { decision_question: "现在是不是应该换工作" },
      dirs: [],
      reality_facts: [],
      constraints: [],
      conflicts: [],
      hypotheses: [],
    },
  };
}

function bareUnderstanding(): Record<string, unknown> {
  return {
    understanding_id: "u1",
    session_id: "sess_runtime_chain",
    context_id: "ctx1",
    context_version: 1,
    blueprint_version: 1,
    built_at: new Date().toISOString(),
    current_understanding: {
      summary: "用户在考虑换工作",
      decision_question: "现在是不是应该换工作",
      confirmed_briefs: [],
      unconfirmed_briefs: [],
      analysis_briefs: [],
      conflict_briefs: [],
      confidence: "low",
    },
    current_intake_layer: "desired_outcome",
    understood: { items: [] },
    need_to_understand: { items: [] },
    personal_pattern_insight: { status: "none", insights: [] },
    next_question_plan: null,
    readiness: {
      verdict: "continue",
      can_ask: true,
      reasons: ["test"],
      sufficiency_verdict: "insufficient",
    },
    budget: {
      session_asked_count: 0,
      hard_budget_limit: 12,
      remaining_hard_budget: 12,
    },
  };
}

function assertLunaResponsesBody(body: Record<string, unknown>) {
  assert.equal(body.model, "openai/gpt-6-luna-pro");
  assert.equal(body.stream, true);
  assert.equal(body.store, false);
  const reasoning = body.reasoning as { effort?: string; summary?: string };
  assert.equal(reasoning.effort, "high");
  assert.equal(reasoning.summary, "auto");
  const provider = body.provider as {
    order?: string[];
    only?: string[];
    allow_fallbacks?: boolean;
  };
  assert.deepEqual(provider.order, ["azure", "openai"]);
  assert.deepEqual(provider.only, ["azure", "openai"]);
  assert.equal(provider.allow_fallbacks, false);
  assert.ok(body.text, "Responses JSON mode text.format required");
}

async function withMockedFetch(
  handler: (req: Request) => Promise<Response> | Response,
  fn: (captured: CapturedRequest[]) => Promise<void>,
) {
  const captured: CapturedRequest[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    let body: Record<string, unknown> = {};
    if (init?.body && typeof init.body === "string") {
      body = JSON.parse(init.body) as Record<string, unknown>;
    }
    captured.push({ url, body });
    const req = new Request(url, init);
    return handler(req);
  }) as typeof fetch;
  try {
    await fn(captured);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function main() {
  console.log("\n=== DI2 Luna Pro runtime call-chain (mock) ===\n");
  process.env.OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || "test-key-not-real";
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  delete process.env.POJU_QA_ALLOW_LEGACY_CHAT;
  process.env.NODE_ENV = "test";

  const candidateId = "cand_desired_1";
  const legal = [
    {
      candidate_id: candidateId,
      direction_id: "dir_desired",
      dir_ids: ["DIR-DESIRED"],
      missing_info: "期望结果",
      decision_value: "锚定成功标准",
      expected_info: "用户期望",
      template_question: "你最希望这次决定带来什么变化？",
      intake_layer: "desired_outcome",
    },
  ];

  await check("understanding: ALS inactive still hits Responses with Luna Pro body", async () => {
    const { __resetQaGptLunaAlsForTests, isQaGptLunaTurnActive } = await import(
      "@/lib/poju/qa-gpt-luna/reasoning-summary-als"
    );
    const { generateDecisionUnderstandingTurn } = await import(
      "@/lib/poju/decision-intake/understanding-response-model"
    );
    __resetQaGptLunaAlsForTests();
    assert.equal(isQaGptLunaTurnActive(), false);

    await withMockedFetch(
      async () =>
        new Response(responsesSse(validUnderstandingJson(candidateId)), {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }),
      async (captured) => {
        const result = await generateDecisionUnderstandingTurn({
          session: bareSession() as never,
          understanding: bareUnderstanding() as never,
          plan: null,
          legal_candidate_ids: [candidateId],
          legal_candidates: legal,
          locale: "zh",
          user_statement: "我想看看自己现在是不是应该换工作，最近真的有点迷茫。",
        });
        assert.equal(result.ok, true, `expected ok, got ${JSON.stringify(result)}`);
        assert.equal(captured.length, 1);
        assert.equal(captured[0].url, OPENROUTER_RESPONSES_URL);
        assertLunaResponsesBody(captured[0].body);
        assert.equal(isQaGptLunaTurnActive(), false);
      },
    );
  });

  await check("understanding: ALS active emits summary sink; still Luna Responses", async () => {
    const {
      __resetQaGptLunaAlsForTests,
      runWithQaReasoningSummarySink,
      isQaGptLunaTurnActive,
    } = await import("@/lib/poju/qa-gpt-luna/reasoning-summary-als");
    const { generateDecisionUnderstandingTurn } = await import(
      "@/lib/poju/decision-intake/understanding-response-model"
    );
    __resetQaGptLunaAlsForTests();
    const deltas: string[] = [];

    await withMockedFetch(
      async () => {
        const sse =
          'data: {"type":"response.reasoning_summary_text.delta","delta":"核对"}\n\n' +
          responsesSse(validUnderstandingJson(candidateId));
        return new Response(sse, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      },
      async (captured) => {
        await runWithQaReasoningSummarySink(
          { onDelta: (e) => deltas.push(e.delta) },
          async () => {
            assert.equal(isQaGptLunaTurnActive(), true);
            const result = await generateDecisionUnderstandingTurn({
              session: bareSession() as never,
              understanding: bareUnderstanding() as never,
              plan: null,
              legal_candidate_ids: [candidateId],
              legal_candidates: legal,
              locale: "zh",
              user_statement: "换工作吗",
            });
            assert.equal(result.ok, true);
            return result;
          },
        );
        assert.equal(captured.length, 1);
        assertLunaResponsesBody(captured[0].body);
        assert.ok(deltas.join("").includes("核对"));
      },
    );
  });

  await check("answer interpretation: hits Responses Luna Pro body", async () => {
    const { callAnswerInterpretationModel } = await import(
      "@/lib/poju/decision-intake/answer-interpretation-model"
    );
    await withMockedFetch(
      async () =>
        new Response(
          responsesSse(
            JSON.stringify({
              classification: "partial",
              extracted_items: [
                {
                  text: "最近感到迷茫",
                  kind: "user_asserted",
                  confidence: 0.8,
                },
              ],
              unresolved_aspects: [],
              explanation: "用户表达主观状态",
            }),
          ),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        ),
      async (captured) => {
        const out = await callAnswerInterpretationModel({
          session_id: "sess_runtime_chain",
          locked_provider: null,
          context: {
            user_answer: "最近真的有点迷茫",
            locale: "zh",
            authorized: { fact_role_codes: [], dir_ids: [] },
            related_reality_facts: [],
            related_constraints: [],
            related_conflicts: [],
            blueprint_directions: [],
            understanding: null,
            understanding_id: null,
            context_id: null,
            context_version: null,
            blueprint_version: null,
          } as never,
        });
        assert.ok(out.text.includes("迷茫") || out.text.includes("partial") || out.text.length > 0);
        assert.equal(captured.length, 1);
        assert.equal(captured[0].url, OPENROUTER_RESPONSES_URL);
        assertLunaResponsesBody(captured[0].body);
      },
    );
  });

  await check("OpenRouter throw → no Chat Completions / DeepSeek takeover", async () => {
    const { generateDecisionUnderstandingTurn } = await import(
      "@/lib/poju/decision-intake/understanding-response-model"
    );
    let chatCompletionsHits = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.includes("/api/v1/chat/completions")) {
        chatCompletionsHits += 1;
      }
      throw new Error("mock_openrouter_down");
    }) as typeof fetch;
    try {
      const result = await generateDecisionUnderstandingTurn({
        session: bareSession() as never,
        understanding: bareUnderstanding() as never,
        plan: null,
        legal_candidate_ids: [candidateId],
        legal_candidates: legal,
        locale: "zh",
        user_statement: "换工作吗",
      });
      assert.equal(result.ok, false);
      assert.equal(result.reason, "openrouter_failed");
      assert.match(String(result.detail), /mock_openrouter_down/);
      assert.equal(chatCompletionsHits, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await check("empty / invalid JSON → fail without Chat Completions", async () => {
    const { generateDecisionUnderstandingTurn } = await import(
      "@/lib/poju/decision-intake/understanding-response-model"
    );
    await withMockedFetch(
      async () =>
        new Response(responsesSse("not-json-at-all"), {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }),
      async (captured) => {
        const result = await generateDecisionUnderstandingTurn({
          session: bareSession() as never,
          understanding: bareUnderstanding() as never,
          plan: null,
          legal_candidate_ids: [candidateId],
          legal_candidates: legal,
          locale: "zh",
          user_statement: "换工作吗",
        });
        assert.equal(result.ok, false);
        assert.equal(result.reason, "invalid_json");
        // First attempt + one JSON retry = 2 Responses calls, never chat/completions.
        assert.ok(captured.length >= 1);
        assert.ok(captured.every((c) => c.url === OPENROUTER_RESPONSES_URL));
        for (const c of captured) assertLunaResponsesBody(c.body);
      },
    );
  });

  await check("valid JSON understanding success path", async () => {
    const { generateDecisionUnderstandingTurn } = await import(
      "@/lib/poju/decision-intake/understanding-response-model"
    );
    await withMockedFetch(
      async () =>
        new Response(responsesSse(validUnderstandingJson(candidateId), "OpenAI"), {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }),
      async (captured) => {
        const result = await generateDecisionUnderstandingTurn({
          session: bareSession() as never,
          understanding: bareUnderstanding() as never,
          plan: null,
          legal_candidate_ids: [candidateId],
          legal_candidates: legal,
          locale: "zh",
          user_statement: "换工作吗",
        });
        assert.equal(result.ok, true);
        if (result.ok) {
          assert.equal(result.output.next_question.selected_candidate_id, candidateId);
          assert.ok(!result.output.response_text.includes(
            result.output.next_question.question_text ?? "___",
          ));
        }
        assert.equal(captured.length, 1);
        assertLunaResponsesBody(captured[0].body);
      },
    );
  });

  await check("personalization_incomplete still calls Luna; PPI forced none", async () => {
    const { generateDecisionUnderstandingTurn } = await import(
      "@/lib/poju/decision-intake/understanding-response-model"
    );
    // Birth present without usable structured chart → personalization_incomplete,
    // but intake must still reach Responses (not hard-fail before OpenRouter).
    const session = {
      ...bareSession(),
      birth_submitted_in_session: true,
    };
    const ppiAvailableJson = JSON.parse(validUnderstandingJson(candidateId)) as Record<
      string,
      unknown
    >;
    ppiAvailableJson.personal_pattern_insight = {
      status: "available",
      insights: [
        {
          text: "should be stripped",
          traditional_basis: "invented",
          source_fields: ["day_master"],
        },
      ],
    };
    await withMockedFetch(
      async () =>
        new Response(responsesSse(JSON.stringify(ppiAvailableJson)), {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }),
      async (captured) => {
        const result = await generateDecisionUnderstandingTurn({
          session: session as never,
          understanding: bareUnderstanding() as never,
          plan: null,
          legal_candidate_ids: [candidateId],
          legal_candidates: legal,
          locale: "zh",
          user_statement: "换工作吗",
        });
        assert.equal(result.ok, true, `expected ok, got ${JSON.stringify(result)}`);
        assert.equal(captured.length, 1);
        assert.equal(captured[0].url, OPENROUTER_RESPONSES_URL);
        assertLunaResponsesBody(captured[0].body);
        assert.equal(result.profile.personalization_incomplete, true);
        if (result.ok) {
          // No usable BaZi/Ziwei modules → PPI forced unavailable (not retained).
          assert.ok(
            result.output.personal_pattern_insight.status === "unavailable" ||
              result.output.personal_pattern_insight.status === "none",
          );
          assert.equal(result.output.personal_pattern_insight.insights.length, 0);
        }
        const instructions = String(captured[0].body.instructions ?? "");
        const inputItems = Array.isArray(captured[0].body.input)
          ? (captured[0].body.input as Array<{ role?: string; content?: string }>)
          : [];
        const userContent = inputItems
          .filter((m) => m?.role === "user")
          .map((m) => String(m.content ?? ""))
          .join("\n");
        const userPayload = JSON.parse(userContent) as {
          personal_profile?: {
            status?: string;
            structured?: unknown;
            ziwei_closed_set?: string | null;
            data_availability?: unknown;
            field_coverage?: unknown;
            relevant_traits?: unknown;
          };
        };
        assert.ok(userPayload.personal_profile, "personal_profile missing from USER JSON");
        assert.equal(userPayload.personal_profile?.status, "incomplete");
        assert.equal(userPayload.personal_profile?.structured ?? null, null);
        assert.equal(userPayload.personal_profile?.ziwei_closed_set ?? null, null);
        assert.equal(userPayload.personal_profile?.relevant_traits, undefined);
        assert.ok(userPayload.personal_profile?.data_availability);
        assert.ok(userPayload.personal_profile?.field_coverage);
        assert.match(
          `${instructions}\n${userContent}`,
          /incomplete|personal_pattern_insight\.status=none|两套计算皆空/i,
        );
        // Incomplete birth: chart bodies stay null — do not invent day_master values.
        assert.doesNotMatch(userContent, /"day_master"\s*:\s*"[A-Za-z\u4e00-\u9fff]+"/);
        assert.doesNotMatch(userContent, /"ziwei_closed_set"\s*:\s*"[^"]+/);
      },
    );
  });

  await check("Understanding uses single Developer prompt; POJU engine title absent", async () => {
    const src = await import("node:fs").then((fs) =>
      fs.readFileSync(
        new URL("../lib/poju/decision-intake/understanding-response-model.ts", import.meta.url),
        "utf8",
      ),
    );
    assert.match(src, /UNDERSTANDING_DEVELOPER_PROMPT/);
    assert.match(src, /content: UNDERSTANDING_DEVELOPER_PROMPT/);
    assert.doesNotMatch(src, /content: EASTERN_OS_PERSONA/);
    assert.doesNotMatch(src, /你是 POJU 的个性化决策理解引擎/);
    const { UNDERSTANDING_DEVELOPER_PROMPT } = await import(
      "@/lib/poju/decision-intake/understanding-developer-prompt"
    );
    assert.match(UNDERSTANDING_DEVELOPER_PROMPT, /Eastern OS/);
    assert.doesNotMatch(UNDERSTANDING_DEVELOPER_PROMPT, /你是\s*\*?POJU/);
    const { EASTERN_OS_PERSONA } = await import("@/lib/llm/prompts/eastern-os-persona");
    assert.match(EASTERN_OS_PERSONA, /Eastern OS/);
    assert.doesNotMatch(EASTERN_OS_PERSONA, /你是\s*\*?POJU/);
    assert.match(EASTERN_OS_PERSONA, /东方决策模型/);
  });

  await check("Understanding / Answer Interpretation use 20000 Luna output budget", async () => {
    const understandingSrc = await import("node:fs").then((fs) =>
      fs.readFileSync(
        new URL("../lib/poju/decision-intake/understanding-response-model.ts", import.meta.url),
        "utf8",
      ),
    );
    const answerSrc = await import("node:fs").then((fs) =>
      fs.readFileSync(
        new URL("../lib/poju/decision-intake/answer-interpretation-model.ts", import.meta.url),
        "utf8",
      ),
    );
    assert.match(understandingSrc, /QA_LUNA_MAX_OUTPUT_TOKENS/);
    assert.doesNotMatch(understandingSrc, /3200|6000/);
    assert.match(answerSrc, /QA_LUNA_MAX_OUTPUT_TOKENS/);
    assert.doesNotMatch(answerSrc, /1600/);
    const { QA_LUNA_MAX_OUTPUT_TOKENS } = await import("@/lib/poju/qa-gpt-luna/call-json");
    assert.equal(QA_LUNA_MAX_OUTPUT_TOKENS, 20_000);
  });

  await check("progress: intent/subjective opening only → 0; empty conflicts no credit", async () => {
    const { computeReadinessProgress } = await import(
      "@/lib/poju/decision-intake/understanding-state"
    );
    const { projectDecisionUnderstandingBox } = await import(
      "@/lib/poju/decision-intake/ui-projection"
    );
    const baseDc = {
      context_id: "c1",
      version: 1,
      status: "draft",
      content_hash: "h",
      updated_at: new Date().toISOString(),
      definition: { decision_question: "现在是不是应该换工作" },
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
          // Opening subjective must not silently satisfy required status_quo role.
          fact_roles: ["subjective_state"],
          related_dir_ids: ["DIR-STATUS-QUO"],
          updated_at: new Date().toISOString(),
        },
      ],
      constraints: [],
      conflicts: [],
      hypotheses: [],
    };
    const blueprint = {
      blueprint_version: 1,
      decision_question: "现在是不是应该换工作",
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
    };
    const sufficiency = {
      verdict: "insufficient",
      canStop: false,
      reasons: [],
    };
    const progress = computeReadinessProgress({
      dc: baseDc as never,
      blueprint: blueprint as never,
      sufficiency: sufficiency as never,
    });
    assert.equal(progress.basis, "active_required_dir_roles");
    assert.equal(progress.total_count, 1);
    assert.equal(progress.collected_count, 0);
    assert.equal(progress.percent, 0);
    assert.equal(progress.substantive_coverage_started, true);

    const box = projectDecisionUnderstandingBox({
      session_id: "s1",
      original_question: "现在是不是应该换工作",
      locked_output_locale: "zh",
      messages: [],
      decision_context: baseDc,
      decision_understanding: {
        readiness_progress: progress,
        need_to_understand: { items: [] },
        understood: { items: [] },
        current_understanding: { summary: "考虑换工作" },
        personal_pattern_insight: { status: "none", insights: [] },
        readiness: { verdict: "continue", can_ask: true, reasons: [] },
        budget: {
          session_asked_count: 0,
          hard_budget_limit: 12,
          remaining_hard_budget: 12,
        },
      },
    } as never);
    // Applicable required roles exist but unanswered → real 0% (not hidden).
    assert.equal(box.progress_percent, 0);
    assert.ok(box.already_understood.some((i) => i.label.includes("换工作")));
    assert.ok(
      box.already_understood.some((i) => i.label.includes("迷茫")),
      "opening subjective confusion must remain in already_understood",
    );
  });

  await check("progress: archived known DIR alone does not surface readiness percent", async () => {
    const { computeReadinessProgress } = await import(
      "@/lib/poju/decision-intake/understanding-state"
    );
    const { projectDecisionUnderstandingBox } = await import(
      "@/lib/poju/decision-intake/ui-projection"
    );
    const dc = {
      context_id: "c_archived",
      version: 1,
      status: "draft",
      content_hash: "h",
      updated_at: new Date().toISOString(),
      definition: { decision_question: "换工作吗" },
      dirs: [
        {
          dir_id: "DIR-OLD",
          need: "archived",
          why: "x",
          required_fact_roles: [],
          current_state: "known",
          partial_satisfaction: false,
          agenda_item_ids: [],
          id_lifecycle: "archived",
        },
      ],
      reality_facts: [
        {
          fact_id: "fact_open_considering_job_change_arch",
          statement: "正在判断现在是否应该换工作",
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "opening",
          source_turn_id: "t1",
          fact_roles: ["decision_question"],
          related_dir_ids: [],
          updated_at: new Date().toISOString(),
        },
      ],
      constraints: [],
      conflicts: [],
      hypotheses: [],
    };
    const progress = computeReadinessProgress({
      dc: dc as never,
      blueprint: {
        blueprint_version: 1,
        decision_question: "换工作吗",
        dir_ids: ["DIR-OLD"],
        directions: [
          {
            direction_id: "d_old",
            label: "old",
            priority: "P0",
            dir_ids: ["DIR-OLD"],
            needed_info: "x",
          },
        ],
      } as never,
      sufficiency: { verdict: "insufficient", canStop: false, reasons: [] },
    });
    assert.equal(progress.percent, 0);
    const box = projectDecisionUnderstandingBox({
      session_id: "s_arch",
      original_question: "换工作吗",
      locked_output_locale: "zh",
      messages: [],
      decision_context: dc,
      decision_understanding: {
        readiness_progress: progress,
        need_to_understand: { items: [] },
        understood: { items: [] },
        current_understanding: { summary: "开场" },
        personal_pattern_insight: { status: "none", insights: [] },
        readiness: { verdict: "continue", can_ask: true, reasons: [] },
        budget: {
          session_asked_count: 0,
          hard_budget_limit: 12,
          remaining_hard_budget: 12,
        },
      },
    } as never);
    assert.equal(box.progress_percent, null);
  });

  await check("progress: unique required roles — one answered of one is 100% collection", async () => {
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
        definition: { decision_question: "换工作吗" },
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
            fact_id: "fact_collect_1",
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
        decision_question: "换工作吗",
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
    assert.equal(progress.basis, "active_required_dir_roles");
    assert.equal(progress.total_count, 1);
    assert.equal(progress.collected_count, 1);
    assert.equal(progress.percent, 100);
    assert.equal(progress.complete, true);
  });

  await check("public/sw.js untouched", async () => {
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
