/**
 * DI21-C — Personal Feature Analysis service + term mark (mocked / static).
 *
 *   pnpm exec tsx scripts/test-di21-c-personal-feature-analysis.ts
 *
 * Not live Luna E2E. Does not cover DI21-D parallel/SSE or DI21-E UI/IndexedDB.
 */
import assert from "node:assert/strict";
import { testSessionState } from "./fixtures/intake-r6-session";
import type { ProfileStructured } from "@/lib/calculations/build-profile-structured";
import type { PersonalProfileContext } from "@/lib/poju/decision-intake/personal-profile-context";
import {
  generateQaPersonalFeatureAnalysis,
  markQaPersonalFeatureBasisText,
  parseQaPersonalFeatureModelOutput,
  validateQaPersonalFeatureModelOutput,
  QA_PERSONAL_FEATURE_ANALYSIS_CALL_TYPE,
  type QaPersonalFeatureLunaCaller,
} from "@/lib/poju/decision-intake/qa-personal-feature-analysis";
import type { QaGptLunaJsonCallInput } from "@/lib/poju/qa-gpt-luna/call-json";

const NOW = "2026-12-07T18:00:00.000Z";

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

function structuredFixture(): ProfileStructured {
  return {
    day_master: "壬",
    pattern: "伤官生财",
    yong_shen: "金",
    xi_shen: ["水"],
    ji_shen: ["火"],
    strength: "strong",
    four_pillars: {
      year: "甲子",
      month: "丙寅",
      day: "壬午",
      hour: "庚戌",
    },
    da_yun: [],
    data_availability: {
      pillars_detail: false,
      da_yun: false,
      bazi_enrichment: false,
    },
  };
}

function profileFixture(): PersonalProfileContext {
  const structured = structuredFixture();
  return {
    profile_id: "pf_di21c",
    profile_hash: "hash_di21c_test",
    calculated_at: NOW,
    data_availability: { bazi: "available", ziwei: "available" },
    structured,
    ziwei_closed_set: "命宫：紫微\n官禄宫：天府",
    field_coverage: {
      four_pillars: true,
      pillars_detail: false,
      day_master: true,
      strength: true,
      pattern: true,
      yong_xi_ji: true,
      da_yun: false,
      bazi_enrichment: false,
      ziwei_closed_set: true,
    },
    personalization_incomplete: false,
    qa_binding: {
      profile_id: "pf_di21c",
      profile_version: "poju-qa-profile-v1",
      profile_hash: "hash_di21c_test",
      source: "matrix_payload",
      calculated_at: NOW,
      bazi_engine: "shunshi-bazi-core",
      ziwei_engine: "iztro",
      data_availability: { bazi: "available", ziwei: "available" },
      birth_present: true,
      bazi_day_master: "壬",
      ziwei_closed_set: "命宫：紫微\n官禄宫：天府",
    },
  };
}

function mockLuna(content: string): QaPersonalFeatureLunaCaller {
  return async (input: QaGptLunaJsonCallInput) => {
    assert.equal(input.emit_summary, false);
    assert.equal(input.call_type, QA_PERSONAL_FEATURE_ANALYSIS_CALL_TYPE);
    assert.equal(input.profile, "complex_chart_interpretation");
    const user = input.messages.find((m) => m.role === "user")?.content ?? "";
    assert.match(user, /"structured"/);
    assert.match(user, /"ziwei_closed_set"/);
    assert.doesNotMatch(user, /"relevant_traits"/);
    return {
      content,
      tokens_used: 1,
      provider: "test",
      model: "openai/gpt-6-luna-pro",
      finish_reason: "stop",
    };
  };
}

async function main() {
console.log("DI21-C personal feature analysis (mocked / static)\n");

await check("parse rejects model-emitted code-owned status", () => {
  const r = parseQaPersonalFeatureModelOutput(
    JSON.stringify({ status: "unavailable", plain_analysis: "", basis_text: "", source_fields: [] }),
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.reason, "model_emitted_code_owned_status");
});

await check("validate rejects invented source_fields", () => {
  const r = validateQaPersonalFeatureModelOutput({
    profile: profileFixture(),
    output: {
      status: "available",
      plain_analysis: "你做选择时更怕把退路一次烧光。",
      basis_text: "日主壬水偏旺，需看承托。",
      source_fields: ["structured.invented_field_xyz"],
      analysis_notes: [],
    },
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.reason, "invented_source_fields");
});

await check("validate rejects classical jargon in plain_analysis", () => {
  const r = validateQaPersonalFeatureModelOutput({
    profile: profileFixture(),
    output: {
      status: "available",
      plain_analysis: "你日主偏旺，伤官透干会急着表态。",
      basis_text: "日主壬水偏旺。",
      source_fields: ["structured.day_master"],
      analysis_notes: [],
    },
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.reason, "plain_has_classical_jargon");
});

await check("markQaPersonalFeatureBasisText marks traditional terms without soft LLM", () => {
  const mark = markQaPersonalFeatureBasisText(
    "日主壬水偏旺，与伤官形成表达张力。",
    "zh",
  );
  assert.equal(mark.ok, true);
  if (!mark.ok) return;
  assert.ok(mark.marked.includes("⟦t:"), `expected markers, got: ${mark.marked}`);
  assert.ok(!mark.marked.includes("runEvidenceSoftGenerate"));
});

await check("no usable chart → unavailable and zero Luna invoke", async () => {
  const session = testSessionState("s_di21c_none", NOW, {
    original_question: "要不要换工作",
    expires_at: "2027-12-07T18:00:00.000Z",
  });
  let invokes = 0;
  const result = await generateQaPersonalFeatureAnalysis({
    session,
    source_turn_id: "turn_1",
    user_statement: "我在犹豫要不要换工作",
    now: NOW,
    testLunaCaller: async () => {
      invokes += 1;
      throw new Error("should_not_invoke");
    },
  });
  assert.equal(result.artifact.status, "unavailable");
  assert.equal(result.call_meta.model_invoked, false);
  assert.equal(invokes, 0);
  assert.equal(result.call_meta.emit_summary, false);
  assert.strictEqual(result.session_unchanged, session);
});

await check("available path: one invoke, marked basis, no decision write", async () => {
  const session = testSessionState("s_di21c_ok", NOW, {
    original_question: "要不要换工作",
    expires_at: "2027-12-07T18:00:00.000Z",
    locked_output_locale: "zh",
  });
  const before = JSON.stringify({
    dc: session.decision_context ?? null,
    us: session.decision_understanding ?? null,
    bp: session.decision_blueprint ?? null,
  });
  let invokes = 0;
  const result = await generateQaPersonalFeatureAnalysis({
    session,
    source_turn_id: "turn_ok",
    attempt_id: "attempt_ok_1",
    user_statement: "我更怕把退路一次烧光",
    current_question: "要不要换工作",
    now: NOW,
    __testOnlyProfile: profileFixture(),
    testLunaCaller: async (input) => {
      invokes += 1;
      return mockLuna(
        JSON.stringify({
          status: "available",
          plain_analysis:
            "你做选择时更怕把退路一次烧光，所以会先把安全垫垫厚再动。",
          basis_text: "日主壬水偏旺，表达欲与资源安全感互相拉扯。",
          source_fields: ["structured.day_master", "structured.strength"],
          analysis_notes: [],
        }),
      )(input);
    },
  });
  assert.equal(invokes, 1);
  assert.equal(result.artifact.status, "available");
  assert.equal(
    result.artifact.plain_analysis,
    "你做选择时更怕把退路一次烧光，所以会先把安全垫垫厚再动。",
  );
  assert.ok(result.artifact.basis_text_marked.includes("⟦t:"));
  assert.equal(result.artifact.attempt_id, "attempt_ok_1");
  assert.equal(result.call_meta.model_invoked, true);
  assert.equal(result.call_meta.emit_summary, false);
  assert.equal(
    JSON.stringify({
      dc: session.decision_context ?? null,
      us: session.decision_understanding ?? null,
      bp: session.decision_blueprint ?? null,
    }),
    before,
  );
});

await check("P3: raw basis_text unchanged; marked soft-ready; one invoke", async () => {
  const RAW_BASIS =
    "日主庚金得令，用神壬水制化，与伤官形成表达张力。";
  const PLAIN =
    "你做选择时更怕把退路一次烧光，所以会先把安全垫垫厚再动。";
  const session = testSessionState("s_di21c_p3_raw", NOW, {
    original_question: "要不要换工作",
    expires_at: "2027-12-07T18:00:00.000Z",
    locked_output_locale: "zh",
  });
  let invokes = 0;
  const result = await generateQaPersonalFeatureAnalysis({
    session,
    source_turn_id: "turn_p3_raw",
    attempt_id: "attempt_p3_raw",
    user_statement: "我更怕把退路一次烧光",
    current_question: "要不要换工作",
    now: NOW,
    __testOnlyProfile: profileFixture(),
    testLunaCaller: async (input) => {
      invokes += 1;
      return mockLuna(
        JSON.stringify({
          status: "available",
          plain_analysis: PLAIN,
          basis_text: RAW_BASIS,
          source_fields: ["structured.day_master", "structured.strength"],
          analysis_notes: [],
        }),
      )(input);
    },
  });
  assert.equal(invokes, 1);
  assert.equal(result.artifact.status, "available");
  assert.equal(result.artifact.basis_text, RAW_BASIS);
  assert.equal(result.artifact.plain_analysis, PLAIN);
  assert.ok(result.artifact.basis_text.includes("日主"));
  assert.ok(result.artifact.basis_text.includes("庚金"));
  assert.ok(result.artifact.basis_text.includes("用神"));
  assert.match(result.artifact.basis_text_marked, /⟦t:day_master\|/);
  assert.match(result.artifact.basis_text_marked, /⟦t:stem_geng\|/);
  assert.match(result.artifact.basis_text_marked, /⟦t:yong_shen\|/);
  assert.match(result.artifact.basis_text_marked, /⟦t:stem_ren\|/);
});

await check("P3-FU1: unresolved ⟦w:⟧ slot → failed artifact; raw basis kept; session untouched", async () => {
  const RAW =
    "日主偏旺，另有⟦w:完全假造词xyz⟧未映射。";
  const PLAIN =
    "你做选择时更怕把退路一次烧光，所以会先把安全垫垫厚再动。";
  const session = testSessionState("s_di21c_p3_fu1_w", NOW, {
    original_question: "要不要换工作",
    expires_at: "2027-12-07T18:00:00.000Z",
    locked_output_locale: "zh",
  });
  const before = JSON.stringify({
    dc: session.decision_context ?? null,
    us: session.decision_understanding ?? null,
    bp: session.decision_blueprint ?? null,
  });
  let invokes = 0;
  const result = await generateQaPersonalFeatureAnalysis({
    session,
    source_turn_id: "turn_fu1_w",
    attempt_id: "attempt_fu1_w",
    user_statement: "我更怕把退路一次烧光",
    current_question: "要不要换工作",
    now: NOW,
    __testOnlyProfile: profileFixture(),
    testLunaCaller: async (input) => {
      invokes += 1;
      return mockLuna(
        JSON.stringify({
          status: "available",
          plain_analysis: PLAIN,
          basis_text: RAW,
          source_fields: ["structured.day_master", "structured.strength"],
          analysis_notes: [],
        }),
      )(input);
    },
  });
  assert.equal(invokes, 1);
  assert.equal(result.artifact.status, "failed");
  assert.match(String(result.artifact.reason ?? ""), /unresolved_term_slot/);
  assert.equal(result.artifact.basis_text, RAW);
  assert.equal(result.artifact.basis_text_marked, "");
  assert.equal(result.artifact.plain_analysis, PLAIN);
  assert.equal(
    JSON.stringify({
      dc: session.decision_context ?? null,
      us: session.decision_understanding ?? null,
      bp: session.decision_blueprint ?? null,
    }),
    before,
  );
});

await check("model none → status none (no fake available body)", async () => {
  const session = testSessionState("s_di21c_model_none", NOW, {
    original_question: "要不要换工作",
    expires_at: "2027-12-07T18:00:00.000Z",
  });
  const result = await generateQaPersonalFeatureAnalysis({
    session,
    source_turn_id: "turn_none",
    now: NOW,
    __testOnlyProfile: profileFixture(),
    testLunaCaller: mockLuna(
      JSON.stringify({
        status: "none",
        plain_analysis: "",
        basis_text: "",
        source_fields: [],
        analysis_notes: ["insufficient relevance"],
      }),
    ),
  });
  assert.equal(result.artifact.status, "none");
  assert.equal(result.artifact.plain_analysis, "");
  assert.equal(result.call_meta.model_invoked, true);
});

await check("per-turn independence: distinct analysis_id / attempt_id", async () => {
  const session = testSessionState("s_di21c_indep", NOW, {
    original_question: "要不要换工作",
    expires_at: "2027-12-07T18:00:00.000Z",
  });
  const luna = mockLuna(
    JSON.stringify({
      status: "available",
      plain_analysis: "这一轮你更在意节奏，而不是一次赌赢。",
      basis_text: "日主壬水偏旺。",
      source_fields: ["structured.day_master"],
      analysis_notes: [],
    }),
  );
  const a = await generateQaPersonalFeatureAnalysis({
    session,
    source_turn_id: "turn_a",
    attempt_id: "attempt_a",
    now: NOW,
    __testOnlyProfile: profileFixture(),
    testLunaCaller: luna,
  });
  const b = await generateQaPersonalFeatureAnalysis({
    session,
    source_turn_id: "turn_b",
    attempt_id: "attempt_b",
    now: NOW,
    __testOnlyProfile: profileFixture(),
    testLunaCaller: luna,
  });
  assert.notEqual(a.artifact.analysis_id, b.artifact.analysis_id);
  assert.equal(a.artifact.source_turn_id, "turn_a");
  assert.equal(b.artifact.source_turn_id, "turn_b");
  assert.equal(a.artifact.attempt_id, "attempt_a");
  assert.equal(b.artifact.attempt_id, "attempt_b");
});

await check("invented source_fields from model → failed artifact", async () => {
  const session = testSessionState("s_di21c_invented", NOW, {
    original_question: "要不要换工作",
    expires_at: "2027-12-07T18:00:00.000Z",
  });
  const result = await generateQaPersonalFeatureAnalysis({
    session,
    source_turn_id: "turn_bad",
    now: NOW,
    __testOnlyProfile: profileFixture(),
    testLunaCaller: mockLuna(
      JSON.stringify({
        status: "available",
        plain_analysis: "你更在意把选择拆成可回撤的一步。",
        basis_text: "编造字段。",
        source_fields: ["structured.not_a_real_path"],
        analysis_notes: [],
      }),
    ),
  });
  assert.equal(result.artifact.status, "failed");
  assert.equal(result.artifact.reason, "invented_source_fields");
});

console.log(`\nDI21-C done: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
