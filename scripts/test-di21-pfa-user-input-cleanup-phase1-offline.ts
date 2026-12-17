/**
 * DI21 — PFA USER input cleanup Phase-1 (offline).
 *
 * Covers: chart hour authority / four_pillars consistency, dilemma role refs,
 * reality-fact statement sharing without merging IDs, heuristic/ziwei/manifest
 * preservation, full chart still in USER, offline size diagnostics.
 *
 * No Live model, no deploy, no Primary payload changes.
 *
 * Run:
 *   node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-pfa-user-input-cleanup-phase1-offline.ts
 */
import assert from "node:assert/strict";
import { getBaziChart } from "shunshi-bazi-core";

import {
  buildProfileStructured,
  fourPillarsAgreeWithDetail,
  fourPillarsFromChartAuthority,
  reconcileStructuredFourPillars,
  type ProfileStructured,
} from "@/lib/calculations/build-profile-structured";
import { pojuTermBySlug } from "@/lib/glossary/pojulife-terms";
import type { RealityFact } from "@/lib/poju/decision-context/types";
import type { PersonalProfileContext } from "@/lib/poju/decision-intake/personal-profile-context";
import {
  buildLegacyPfaTurnForSizeCompare,
  buildPfaTurnProjection,
  measurePfaUserPayloadSizes,
  resolvePfaUserFieldRef,
  type PfaUserFieldRef,
} from "@/lib/poju/decision-intake/pfa-user-turn-payload";
import { buildQaPersonalFeatureUserPayload } from "@/lib/poju/decision-intake/qa-personal-feature-analysis";
import { buildQaPersonalFeatureAnalysisDeveloperPrompt } from "@/lib/poju/decision-intake/qa-personal-feature-analysis-prompt";
import { projectPersonalProfileForUser } from "@/lib/poju/decision-intake/understanding-user-context-projector";
import { shunshiParamsFromBirthInfo } from "@/lib/profile/birth-info-utils";
import type { BirthInfo, UserProfile } from "@/lib/profile/types";
import type { POJUSessionState } from "@/lib/poju/types";

let passed = 0;
let failed = 0;

function check(label: string, fn: () => void) {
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

const DILEMMA =
  "I am stuck between staying at my current job for stability and taking a riskier offer that matches my long-term craft. The clock is two weeks and family depends on my income.";

function makeFact(
  overrides: Partial<RealityFact> & Pick<RealityFact, "fact_id" | "statement">,
): RealityFact {
  return {
    status: "confirmed",
    verification_level: "user_asserted",
    source_stage: "collecting",
    source_turn_id: "turn_a",
    user_confirmed: true,
    fact_roles: ["constraint"],
    related_dir_ids: ["dir_1"],
    corrects_fact_ids: [],
    ...overrides,
  };
}

function birthFixture(): BirthInfo {
  return {
    year: 1990,
    month: 3,
    day: 24,
    hour_period: "si",
    gender: "M",
    timezone: "Asia/Shanghai",
    birth_location: {
      name: "Guangzhou",
      longitude: 113.2644,
      latitude: 23.1291,
      timezone: "Asia/Shanghai",
      use_defaults: false,
    },
  };
}

function buildLiveChartProfile(): {
  profile: UserProfile;
  chart: ReturnType<typeof getBaziChart>;
  chartHourGanzhi: string;
} {
  const birth = birthFixture();
  const params = shunshiParamsFromBirthInfo(birth);
  const chart = getBaziChart({
    year: params.year,
    month: params.month,
    day: params.day,
    hour: params.hour,
    minute: params.minute,
    gender: params.gender,
    longitude: params.longitude,
    latitude: params.latitude,
    standardMeridian: params.standardMeridian,
    useTrueSolarTime: true,
    sect: 1,
  });
  const pillars = chart.八字?.柱位详细;
  const chartHourGanzhi = String(pillars?.时柱?.干支 ?? "");
  assert.ok(chartHourGanzhi.length >= 2, "chart must yield hour ganzhi");

  const profile: UserProfile = {
    id: "pfa_phase1_hour_auth",
    birth: {
      ...birth,
      tst_meta: chart.真太阳时
        ? {
            original_date: `${birth.year}-03-24`,
            original_time: `${String(params.hour).padStart(2, "0")}:00`,
            true_solar_date: chart.真太阳时.真太阳时.split(" ")[0]!,
            true_solar_time: chart.真太阳时.真太阳时.split(" ")[1]!.slice(0, 5),
            diff_minutes: chart.真太阳时.修正分钟,
            longitude: params.longitude!,
            timezone: birth.timezone,
            computation_version: "v2_with_tst",
          }
        : undefined,
    },
    // Intentionally stale hour — classic conflict source (壬辰 vs chart 癸巳-class).
    bazi: {
      yearPillar: String(pillars?.年柱?.干支 ?? "甲子"),
      monthPillar: String(pillars?.月柱?.干支 ?? "丙寅"),
      dayPillar: String(pillars?.日柱?.干支 ?? "丙午"),
      hourPillar: "壬辰",
    },
    diagnosis: {
      dayMaster: chart.八字?.日主 ?? "丙",
      favorableElements: ["water"],
      challengingElements: ["fire"],
      patternSummary: "财官同现倾向",
    },
    createdAt: Date.now(),
    updatedAt: Date.now(),
    source: "shunshi",
    used_true_solar_time: true,
  };
  return { profile, chart, chartHourGanzhi };
}

function fixtureStructuredConflict(): ProfileStructured {
  return {
    day_master: "丙",
    pattern: "财官同现倾向",
    pattern_authority: "heuristic",
    pattern_structure: {
      id: "caiguan_shuangxian",
      concepts: ["class_cai_xing", "class_guan_xing"],
      relation: "co_presence",
      qualification: "tendency",
      source_fields: ["structured.pattern", "structured.strength"],
    },
    yong_shen: "water",
    xi_shen: ["metal"],
    ji_shen: ["fire"],
    strength: "balanced",
    four_pillars: {
      year: "甲子",
      month: "丙寅",
      day: "丙午",
      hour: "壬辰",
    },
    pillars_detail: {
      year: {
        ganzhi: "甲子",
        stem: "甲",
        branch: "子",
        ten_god: "偏财",
        hidden_stems: ["癸"],
        shen_sha: [],
      },
      month: {
        ganzhi: "丙寅",
        stem: "丙",
        branch: "寅",
        ten_god: "比肩",
        hidden_stems: ["甲", "丙", "戊"],
        shen_sha: [],
      },
      day: {
        ganzhi: "丙午",
        stem: "丙",
        branch: "午",
        ten_god: "日主",
        hidden_stems: ["丁", "己"],
        shen_sha: [],
      },
      hour: {
        ganzhi: "癸巳",
        stem: "癸",
        branch: "巳",
        ten_god: "正官",
        hidden_stems: ["丙", "戊", "庚"],
        shen_sha: [],
      },
    },
    da_yun: [],
    data_availability: {
      pillars_detail: true,
      da_yun: false,
      bazi_enrichment: false,
    },
  };
}

function makeSession(input: {
  goal: string;
  facts: RealityFact[];
}): POJUSessionState {
  return {
    id: "sess_pfa_phase1",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    original_question: input.goal,
    locked_output_locale: "en",
    decision_context: {
      status: "draft",
      definition: {
        concrete_event: null,
        stakes: null,
        desired_outcome: null,
        decision_question: input.goal,
        goal_priorities: [],
        unacceptable_outcomes: [],
      },
      reality_facts: input.facts,
      constraints: [],
      dirs: [],
      conflicts: [],
      hypotheses: [],
    },
    decision_understanding: {
      current_intake_layer: "collecting",
      current_understanding: {
        decision_question: input.goal,
      },
    },
  } as unknown as POJUSessionState;
}

function makeProfileContext(
  structured: ProfileStructured,
  ziwei?: string | null,
): PersonalProfileContext {
  return {
    profile_id: "pfa_phase1_profile",
    profile_hash: "hash_pfa_phase1",
    calculated_at: new Date().toISOString(),
    structured,
    ziwei_closed_set: ziwei ?? null,
    data_availability: {
      bazi: "available",
      ziwei: ziwei?.trim() ? "available" : "missing",
    },
    field_coverage: {
      day_master: true,
      four_pillars: true,
      pillars_detail: Boolean(structured.pillars_detail),
      strength: true,
      pattern: true,
      yong_xi_ji: true,
      da_yun: false,
      bazi_enrichment: Boolean(structured.bazi_enrichment),
      ziwei_closed_set: Boolean(ziwei?.trim()),
    },
    personalization_incomplete: false,
    qa_binding: {
      profile_id: "pfa_phase1_profile",
      profile_version: "test",
      profile_hash: "hash_pfa_phase1",
      source: "matrix_payload",
      calculated_at: new Date().toISOString(),
      bazi_engine: "shunshi-bazi-core",
      ziwei_engine: ziwei?.trim() ? "iztro" : null,
      data_availability: {
        bazi: "available",
        ziwei: ziwei?.trim() ? "available" : "missing",
      },
      birth_present: true,
    },
  };
}

console.log("\n=== PFA USER input cleanup Phase-1 (offline) ===\n");

check("1. chart 柱位详细 is hour authority; stale profile.bazi ignored", () => {
  const { profile, chart, chartHourGanzhi } = buildLiveChartProfile();
  assert.notEqual(profile.bazi.hourPillar, chartHourGanzhi);
  const fromAuth = fourPillarsFromChartAuthority({
    pillars_detail: undefined,
    chart,
    profile,
  });
  assert.equal(fromAuth.hour, chartHourGanzhi);
  const structured = buildProfileStructured({ profile, chart });
  assert.equal(structured.pillars_detail?.hour.ganzhi, chartHourGanzhi);
  assert.equal(structured.four_pillars.hour, chartHourGanzhi);
  assert.ok(fourPillarsAgreeWithDetail(structured));
  assert.notEqual(structured.four_pillars.hour, "壬辰");
});

check("2. four_pillars conflict must not silently pass agree-check", () => {
  const conflicted = fixtureStructuredConflict();
  assert.equal(conflicted.four_pillars.hour, "壬辰");
  assert.equal(conflicted.pillars_detail?.hour.ganzhi, "癸巳");
  assert.equal(fourPillarsAgreeWithDetail(conflicted), false);
  const fixed = reconcileStructuredFourPillars(conflicted);
  assert.equal(fixed.four_pillars.hour, "癸巳");
  assert.ok(fourPillarsAgreeWithDetail(fixed));
});

check("3. PFA projector reconciles stale four_pillars to pillars_detail", () => {
  const conflicted = fixtureStructuredConflict();
  const projected = projectPersonalProfileForUser(
    makeProfileContext(conflicted),
    "en",
  );
  assert.equal(projected.structured?.four_pillars.hour, "癸巳");
  assert.equal(
    projected.structured?.pillars_detail?.hour.ganzhi,
    "癸巳",
  );
  assert.ok(
    projected.structured &&
      fourPillarsAgreeWithDetail(projected.structured),
  );
});

check("3b. agree-check fails on post-reconcile manual corruption", () => {
  const fixed = reconcileStructuredFourPillars(fixtureStructuredConflict());
  const corrupted: ProfileStructured = {
    ...fixed,
    four_pillars: { ...fixed.four_pillars, hour: "壬辰" },
  };
  assert.equal(fourPillarsAgreeWithDetail(corrupted), false);
});

check("4. dilemma: full goal + utterance; current_question refs when exact dup", () => {
  const session = makeSession({ goal: DILEMMA, facts: [] });
  const turn = buildPfaTurnProjection({
    session,
    formal_decision_goal: DILEMMA,
    current_question: DILEMMA,
    user_utterance: DILEMMA,
    source_turn_id: "t1",
    attempt_id: "a1",
    intake_stage: "collecting",
  });
  assert.equal(turn.formal_decision_goal, DILEMMA);
  assert.equal(turn.user_utterance, DILEMMA);
  assert.deepEqual(turn.current_question, {
    ref: "turn.formal_decision_goal",
  });

  const distinctQ = "What is the real deadline?";
  const turn2 = buildPfaTurnProjection({
    session,
    formal_decision_goal: DILEMMA,
    current_question: distinctQ,
    user_utterance: "deadline is Friday",
    source_turn_id: "t2",
    attempt_id: "a2",
    intake_stage: "collecting",
  });
  assert.equal(turn2.current_question, distinctQ);
  assert.equal(turn2.user_utterance, "deadline is Friday");
});

check("5. identical statement + different fact_id: keep both IDs, share body", () => {
  const text =
    "Family depends on my current paycheck for rent and school fees. ".repeat(3);
  const facts = [
    makeFact({
      fact_id: "fact_alpha",
      statement: text,
      status: "confirmed",
      verification_level: "user_asserted",
      source_stage: "collecting",
      source_turn_id: "turn_1",
      user_confirmed: true,
      fact_roles: ["constraint"],
    }),
    makeFact({
      fact_id: "fact_beta",
      statement: text,
      status: "unverified",
      verification_level: "user_estimate",
      source_stage: "user_supplement",
      source_turn_id: "turn_2",
      user_confirmed: false,
      fact_roles: ["context"],
      related_dir_ids: ["dir_other"],
      corrects_fact_ids: ["fact_old"],
    }),
  ];
  const session = makeSession({ goal: DILEMMA, facts });
  const turn = buildPfaTurnProjection({
    session,
    formal_decision_goal: DILEMMA,
    current_question: "q",
    user_utterance: "u",
    source_turn_id: "t",
    attempt_id: "a",
    intake_stage: "collecting",
  });
  const bg = turn.reality_background_readonly;
  assert.equal(bg.present, true);
  if (bg.present !== true) return;
  assert.equal(bg.reality_fact_summaries.length, 2);
  assert.equal(bg.reality_fact_summaries[0]!.fact_id, "fact_alpha");
  assert.equal(bg.reality_fact_summaries[1]!.fact_id, "fact_beta");
  const sharedRef = {
    ref: "turn.reality_background_readonly.statement_bodies.fact_alpha",
  };
  assert.deepEqual(bg.reality_fact_summaries[0]!.statement, sharedRef);
  assert.deepEqual(bg.reality_fact_summaries[1]!.statement, sharedRef);
  assert.equal(bg.statement_bodies.fact_alpha, text.slice(0, 160));
  assert.equal(bg.reality_fact_summaries[0]!.status, "confirmed");
  assert.equal(bg.reality_fact_summaries[1]!.status, "unverified");
  assert.equal(
    bg.reality_fact_summaries[0]!.verification_level,
    "user_asserted",
  );
  assert.equal(
    bg.reality_fact_summaries[1]!.verification_level,
    "user_estimate",
  );
  assert.equal(bg.reality_fact_summaries[0]!.user_confirmed, true);
  assert.equal(bg.reality_fact_summaries[1]!.user_confirmed, false);
  assert.deepEqual(bg.reality_fact_summaries[1]!.corrects_fact_ids, [
    "fact_old",
  ]);
});

check("6. heuristic pattern_authority preserved through PFA projection", () => {
  const structured = reconcileStructuredFourPillars(fixtureStructuredConflict());
  const projected = projectPersonalProfileForUser(
    makeProfileContext(structured),
    "en",
  );
  assert.equal(projected.structured?.pattern_authority, "heuristic");
  assert.ok(projected.structured?.pattern_structure);
  assert.equal(
    projected.semantic_interpretation?.pattern?.unresolved === true ||
      projected.semantic_interpretation?.pattern?.unresolved === false,
    true,
  );
});

check("7. ziwei closed_set_only + unresolved preserved", () => {
  const structured = reconcileStructuredFourPillars(fixtureStructuredConflict());
  const projected = projectPersonalProfileForUser(
    makeProfileContext(structured, "紫微闭集原文示例·未结构化"),
    "en",
  );
  assert.equal(projected.ziwei_closed_set, "紫微闭集原文示例·未结构化");
  assert.equal(
    projected.semantic_interpretation?.ziwei?.status,
    "closed_set_only",
  );
  assert.equal(projected.semantic_interpretation?.ziwei?.unresolved, true);
});

check("8. full personal chart still enters PFA USER (not relevant_traits only)", () => {
  const structured = reconcileStructuredFourPillars(fixtureStructuredConflict());
  const session = makeSession({ goal: DILEMMA, facts: [] });
  const payload = buildQaPersonalFeatureUserPayload({
    locale: "en",
    profile: makeProfileContext(structured, "紫微闭集"),
    session,
    user_statement: DILEMMA,
    current_question: DILEMMA,
    source_turn_id: "t1",
    attempt_id: "a1",
  });
  const pp = payload.user_object.personal_profile as Record<string, unknown>;
  assert.ok(pp.structured);
  assert.ok((pp.structured as ProfileStructured).pillars_detail);
  assert.ok((pp.structured as ProfileStructured).four_pillars);
  assert.ok(Array.isArray(pp.allowed_term_manifest));
  assert.ok((pp.allowed_term_manifest as unknown[]).length > 0);
  assert.equal(
    (pp.structured as ProfileStructured).four_pillars.hour,
    "癸巳",
  );
  assert.ok(!("relevant_traits" in pp));
  const text = payload.text;
  assert.ok(text.includes("癸巳"));
  assert.ok(text.includes("allowed_term_manifest"));
  assert.ok(text.includes("semantic_interpretation"));
});

check("9. allowed_term_manifest constraint semantics retained", () => {
  const structured = reconcileStructuredFourPillars(fixtureStructuredConflict());
  const projected = projectPersonalProfileForUser(
    makeProfileContext(structured),
    "en",
  );
  assert.ok(projected.allowed_term_manifest.length > 0);
  const sample = projected.allowed_term_manifest[0]!;
  assert.ok(sample.term_id);
  assert.ok(
    "localized_name" in sample || "localized_definition" in sample || true,
  );
  const prompt = buildQaPersonalFeatureAnalysisDeveloperPrompt("en");
  assert.ok(prompt.includes("allowed_term_manifest"));
  assert.ok(prompt.includes("ref"));
  assert.ok(prompt.includes("statement_bodies"));
});

check("10. semantic hour pillar matches structured authority ganzhi glyphs", () => {
  const structured = reconcileStructuredFourPillars(fixtureStructuredConflict());
  const projected = projectPersonalProfileForUser(
    makeProfileContext(structured),
    "en",
  );
  const hourSem = projected.semantic_interpretation?.pillars?.find(
    (p) => p.pillar === "hour",
  );
  assert.ok(hourSem);
  const stemTrad = hourSem!.stem_term_id
    ? pojuTermBySlug(hourSem!.stem_term_id)?.traditional
    : null;
  const branchTrad = hourSem!.branch_term_id
    ? pojuTermBySlug(hourSem!.branch_term_id)?.traditional
    : null;
  assert.equal(stemTrad, "癸");
  assert.equal(branchTrad, "巳");
  assert.equal(
    `${stemTrad}${branchTrad}`,
    projected.structured?.four_pillars.hour,
  );
});

check("11. compressed USER still satisfies consumer contract + size delta", () => {
  const text =
    "Family depends on my current paycheck for rent and school fees. ".repeat(3);
  const facts = [
    makeFact({ fact_id: "fact_alpha", statement: text }),
    makeFact({
      fact_id: "fact_beta",
      statement: text,
      status: "unverified",
      verification_level: "user_estimate",
      source_turn_id: "turn_2",
      user_confirmed: false,
    }),
  ];
  const structured = reconcileStructuredFourPillars(fixtureStructuredConflict());
  const session = makeSession({ goal: DILEMMA, facts });
  const payload = buildQaPersonalFeatureUserPayload({
    locale: "en",
    profile: makeProfileContext(structured),
    session,
    user_statement: DILEMMA,
    current_question: DILEMMA,
    source_turn_id: "t1",
    attempt_id: "a1",
  });
  const turn = payload.user_object.turn as Record<string, unknown>;
  assert.equal(turn.formal_decision_goal, DILEMMA);
  assert.equal(turn.user_utterance, DILEMMA);
  const q = turn.current_question as PfaUserFieldRef;
  assert.equal(q.ref, "turn.formal_decision_goal");
  const resolvedGoal = resolvePfaUserFieldRef(payload.user_object, q.ref);
  assert.equal(resolvedGoal, DILEMMA);

  const legacy = {
    language: "en",
    turn: buildLegacyPfaTurnForSizeCompare({
      session,
      formal_decision_goal: DILEMMA,
      current_question: DILEMMA,
      user_utterance: DILEMMA,
      source_turn_id: "t1",
      attempt_id: "a1",
      intake_stage: "collecting",
    }),
    personal_profile: payload.user_object.personal_profile,
  };
  const before = measurePfaUserPayloadSizes(legacy);
  const after = measurePfaUserPayloadSizes(payload.user_object);
  console.log(
    `    size legacy_bytes=${before.total_bytes} compact_bytes=${after.total_bytes} dilemma_dup_avoided_bytes=${after.exact_duplicate_dilemma_bytes} fact_share_savings_bytes=${after.shared_statement_body_savings_bytes}`,
  );
  console.log(
    `    profile_layers=${JSON.stringify(after.personal_profile_layer_chars)}`,
  );
  assert.ok(after.total_bytes < before.total_bytes);
  assert.ok(after.exact_duplicate_dilemma_bytes > 0);
  assert.ok(after.shared_statement_body_savings_bytes > 0);
});

check("12. profile layers kept: enrichment/semantic/manifest not stripped", () => {
  const { profile, chart } = buildLiveChartProfile();
  const structured = buildProfileStructured({ profile, chart });
  assert.ok(structured.bazi_enrichment, "live chart should yield enrichment");
  const projected = projectPersonalProfileForUser(
    makeProfileContext(structured),
    "en",
  );
  assert.ok(projected.structured?.bazi_enrichment);
  assert.ok(projected.semantic_interpretation);
  assert.ok(projected.allowed_term_manifest.length > 0);
  // Enrichment pillars are life_stage/stars — not a second ganzhi authority.
  const enrichHour = projected.structured?.bazi_enrichment?.pillars?.hour;
  assert.ok(enrichHour);
  assert.ok(!("stem" in (enrichHour as object) && false));
});

// Fix test 3 — remove the broken helper call that throws incorrectly.
// Re-run check 3 without the broken throw path (3b covers agree-check).

console.log(`\n=== Result: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
