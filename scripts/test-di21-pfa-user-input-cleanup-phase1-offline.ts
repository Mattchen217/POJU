/**
 * DI21 — PFA USER input cleanup Phase-1 / FU1+FU2 (offline).
 *
 * FU1: real asserts, full-text share key, ref contract, pillar boundaries.
 * FU2: share only when JSON net savings > 0; exact byte diagnostics; no
 * silent RealityFact 12-cap; four_pillars_authority on USER.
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
  resolveFourPillarsAuthoritySource,
  type ProfileStructured,
} from "@/lib/calculations/build-profile-structured";
import { getLifeStage, getLifeStageI18nKey } from "@/lib/calculations/chang-sheng";
import { pojuTermBySlug } from "@/lib/glossary/pojulife-terms";
import type { RealityFact } from "@/lib/poju/decision-context/types";
import type { PersonalProfileContext } from "@/lib/poju/decision-intake/personal-profile-context";
import {
  buildInlinedRealityBackgroundForSizeCompare,
  buildLegacyPfaTurnForSizeCompare,
  buildPfaTurnProjection,
  collectPfaUserRefs,
  measurePfaUserPayloadSizes,
  measureStatementShareGroupNetSavings,
  PFA_REALITY_STATEMENT_MODEL_SLICE,
  resolvePfaUserFieldRef,
  type PfaRealityBackgroundReadonly,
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
  chartPillars: { year: string; month: string; day: string; hour: string };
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
  const chartPillars = {
    year: String(pillars?.年柱?.干支 ?? ""),
    month: String(pillars?.月柱?.干支 ?? ""),
    day: String(pillars?.日柱?.干支 ?? ""),
    hour: String(pillars?.时柱?.干支 ?? ""),
  };
  assert.ok(chartPillars.hour.length >= 2, "chart must yield hour ganzhi");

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
    bazi: {
      yearPillar: chartPillars.year,
      monthPillar: chartPillars.month,
      dayPillar: chartPillars.day,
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
  return {
    profile,
    chart,
    chartHourGanzhi: chartPillars.hour,
    chartPillars,
  };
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
        life_stage: "bazi.life_stage.diwang",
        life_stage_han: "帝旺",
        stars: [],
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

function assertBgPresent(
  bg: PfaRealityBackgroundReadonly,
): asserts bg is Extract<PfaRealityBackgroundReadonly, { present: true }> {
  assert.equal(bg.present, true);
}

console.log("\n=== PFA USER input cleanup Phase-1 FU1+FU2 (offline) ===\n");

// --- Pillar authority ---

check("P1. chart 柱位详细 is hour authority; stale profile.bazi ignored", () => {
  const { profile, chart, chartHourGanzhi, chartPillars } =
    buildLiveChartProfile();
  assert.notEqual(profile.bazi.hourPillar, chartHourGanzhi);
  assert.equal(
    resolveFourPillarsAuthoritySource({ chart, pillars_detail: undefined }),
    "chart_zhuwei_detail",
  );
  const fromAuth = fourPillarsFromChartAuthority({
    pillars_detail: undefined,
    chart,
    profile,
  });
  assert.deepEqual(fromAuth, chartPillars);
  const structured = buildProfileStructured({ profile, chart });
  assert.equal(
    resolveFourPillarsAuthoritySource({
      pillars_detail: structured.pillars_detail,
      chart,
    }),
    "pillars_detail",
  );
  assert.deepEqual(structured.four_pillars, chartPillars);
  assert.ok(fourPillarsAgreeWithDetail(structured));
  assert.notEqual(structured.four_pillars.hour, "壬辰");
});

check("P2. four_pillars conflict must fail agree-check until reconcile", () => {
  const conflicted = fixtureStructuredConflict();
  assert.equal(conflicted.four_pillars.hour, "壬辰");
  assert.equal(conflicted.pillars_detail?.hour.ganzhi, "癸巳");
  assert.equal(fourPillarsAgreeWithDetail(conflicted), false);
  const fixed = reconcileStructuredFourPillars(conflicted);
  assert.equal(fixed.four_pillars.hour, "癸巳");
  assert.ok(fourPillarsAgreeWithDetail(fixed));
});

check("P3. projector reconciles stale four_pillars; semantic stays aligned", () => {
  const conflicted = fixtureStructuredConflict();
  const projected = projectPersonalProfileForUser(
    makeProfileContext(conflicted),
    "en",
  );
  assert.equal(projected.structured?.four_pillars.hour, "癸巳");
  assert.equal(projected.structured?.pillars_detail?.hour.ganzhi, "癸巳");
  const hourSem = projected.semantic_interpretation?.pillars?.find(
    (p) => p.pillar === "hour",
  );
  assert.ok(hourSem);
  assert.equal(pojuTermBySlug(hourSem!.stem_term_id!).traditional, "癸");
  assert.equal(pojuTermBySlug(hourSem!.branch_term_id!).traditional, "巳");
});

check("P4. partial chart pillars must not mix with profile.bazi", () => {
  const { profile, chart, chartPillars } = buildLiveChartProfile();
  const partial = structuredClone(chart) as ReturnType<typeof getBaziChart>;
  // Drop hour pillar only — incomplete 柱位详细 must fall back entirely.
  if (partial.八字?.柱位详细) {
    delete (partial.八字.柱位详细 as Record<string, unknown>).时柱;
  }
  assert.equal(
    resolveFourPillarsAuthoritySource({
      chart: partial,
      pillars_detail: undefined,
    }),
    "profile_bazi_fallback",
  );
  const pillars = fourPillarsFromChartAuthority({
    pillars_detail: undefined,
    chart: partial,
    profile,
  });
  // All four from profile.bazi (including intentional stale hour), not a hybrid
  // of chart year/month/day + profile hour.
  assert.deepEqual(pillars, {
    year: profile.bazi.yearPillar,
    month: profile.bazi.monthPillar,
    day: profile.bazi.dayPillar,
    hour: profile.bazi.hourPillar,
  });
  assert.equal(pillars.hour, "壬辰");
  assert.notEqual(pillars.year, "");
  // Prove we did not silently keep chart hour while falling back.
  assert.notEqual(pillars.hour, chartPillars.hour);
});

check("P5. no chart / no detail → explicit profile_bazi_fallback + unavailable detail", () => {
  const profile: UserProfile = {
    id: "fallback_only",
    birth: birthFixture(),
    bazi: {
      yearPillar: "甲子",
      monthPillar: "乙丑",
      dayPillar: "丙寅",
      hourPillar: "丁卯",
    },
    diagnosis: {
      dayMaster: "丙",
      favorableElements: [],
      challengingElements: [],
      patternSummary: "",
    },
    createdAt: 1,
    updatedAt: 1,
    source: "shunshi",
    used_true_solar_time: false,
  };
  assert.equal(
    resolveFourPillarsAuthoritySource({
      pillars_detail: undefined,
      chart: undefined,
    }),
    "profile_bazi_fallback",
  );
  const structured = buildProfileStructured({ profile, chart: undefined });
  assert.equal(structured.data_availability.pillars_detail, false);
  assert.deepEqual(structured.four_pillars, {
    year: "甲子",
    month: "乙丑",
    day: "丙寅",
    hour: "丁卯",
  });
  assert.equal(structured.pillars_detail, undefined);
});

// --- Dilemma + Fact sharing ---

check("D1. dilemma: full goal + utterance; current_question refs when exact dup", () => {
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

check("F1. identical full statement + different fact_id: share body, keep metadata", () => {
  const full =
    "Family depends on my current paycheck for rent and school fees. ".repeat(4);
  assert.ok(full.length > PFA_REALITY_STATEMENT_MODEL_SLICE);
  const facts = [
    makeFact({
      fact_id: "fact_alpha",
      statement: full,
      status: "confirmed",
      verification_level: "user_asserted",
      source_stage: "collecting",
      source_turn_id: "turn_1",
      user_confirmed: true,
      fact_roles: ["constraint"],
    }),
    makeFact({
      fact_id: "fact_beta",
      statement: full,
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
  const turn = buildPfaTurnProjection({
    session: makeSession({ goal: DILEMMA, facts }),
    formal_decision_goal: DILEMMA,
    current_question: "q",
    user_utterance: "u",
    source_turn_id: "t",
    attempt_id: "a",
    intake_stage: "collecting",
  });
  const bg = turn.reality_background_readonly;
  assertBgPresent(bg);
  const sharedRef = {
    ref: "turn.reality_background_readonly.statement_bodies.fact_alpha",
  };
  assert.deepEqual(bg.reality_fact_summaries[0]!.statement, sharedRef);
  assert.deepEqual(bg.reality_fact_summaries[1]!.statement, sharedRef);
  assert.equal(
    bg.statement_bodies.fact_alpha,
    full.slice(0, PFA_REALITY_STATEMENT_MODEL_SLICE),
  );
  assert.equal(bg.reality_fact_summaries[0]!.status, "confirmed");
  assert.equal(bg.reality_fact_summaries[1]!.status, "unverified");
  assert.equal(bg.reality_fact_summaries[1]!.verification_level, "user_estimate");
  assert.deepEqual(bg.reality_fact_summaries[1]!.corrects_fact_ids, ["fact_old"]);
});

check("F2. same 160-prefix, different full text: must NOT share", () => {
  const prefix = "X".repeat(PFA_REALITY_STATEMENT_MODEL_SLICE);
  const a = `${prefix}TAIL_A_UNIQUE`;
  const b = `${prefix}TAIL_B_DIFFERENT`;
  assert.equal(a.slice(0, 160), b.slice(0, 160));
  assert.notEqual(a, b);
  const turn = buildPfaTurnProjection({
    session: makeSession({
      goal: DILEMMA,
      facts: [
        makeFact({ fact_id: "fact_a", statement: a }),
        makeFact({ fact_id: "fact_b", statement: b }),
      ],
    }),
    formal_decision_goal: DILEMMA,
    current_question: "q",
    user_utterance: "u",
    source_turn_id: "t",
    attempt_id: "a",
    intake_stage: "collecting",
  });
  const bg = turn.reality_background_readonly;
  assertBgPresent(bg);
  assert.deepEqual(bg.statement_bodies, {});
  assert.equal(
    bg.reality_fact_summaries[0]!.statement,
    prefix,
  );
  assert.equal(
    bg.reality_fact_summaries[1]!.statement,
    prefix,
  );
  // Same model slice text, but independent inline copies — not refs.
  assert.equal(typeof bg.reality_fact_summaries[0]!.statement, "string");
  assert.equal(typeof bg.reality_fact_summaries[1]!.statement, "string");
});

check("F3. distinct statements stay inline; empty statement stays empty", () => {
  const turn = buildPfaTurnProjection({
    session: makeSession({
      goal: DILEMMA,
      facts: [
        makeFact({ fact_id: "f1", statement: "short one" }),
        makeFact({ fact_id: "f2", statement: "short two" }),
        makeFact({ fact_id: "f_empty", statement: "" }),
      ],
    }),
    formal_decision_goal: DILEMMA,
    current_question: "q",
    user_utterance: "u",
    source_turn_id: "t",
    attempt_id: "a",
    intake_stage: "collecting",
  });
  const bg = turn.reality_background_readonly;
  assertBgPresent(bg);
  assert.deepEqual(bg.statement_bodies, {});
  assert.equal(bg.reality_fact_summaries[0]!.statement, "short one");
  assert.equal(bg.reality_fact_summaries[1]!.statement, "short two");
  assert.equal(bg.reality_fact_summaries[2]!.statement, "");
  assert.equal(bg.reality_fact_summaries[2]!.fact_id, "f_empty");
});

check("F4. multiple shared groups of different lengths", () => {
  const longA = `GROUP_A_${"a".repeat(200)}`;
  const longB = `GROUP_B_${"b".repeat(200)}`;
  const sliceA = longA.slice(0, PFA_REALITY_STATEMENT_MODEL_SLICE);
  const sliceB = longB.slice(0, PFA_REALITY_STATEMENT_MODEL_SLICE);
  assert.ok(
    measureStatementShareGroupNetSavings({
      ownerFactId: "a1",
      modelSlice: sliceA,
      factCount: 2,
      plannedBodies: {},
    }) > 0,
  );
  assert.ok(
    measureStatementShareGroupNetSavings({
      ownerFactId: "b1",
      modelSlice: sliceB,
      factCount: 2,
      plannedBodies: { a1: sliceA },
    }) > 0,
  );
  const turn = buildPfaTurnProjection({
    session: makeSession({
      goal: DILEMMA,
      facts: [
        makeFact({ fact_id: "a1", statement: longA }),
        makeFact({ fact_id: "a2", statement: longA }),
        makeFact({ fact_id: "b1", statement: longB }),
        makeFact({ fact_id: "b2", statement: longB }),
        makeFact({ fact_id: "solo", statement: "unique" }),
      ],
    }),
    formal_decision_goal: DILEMMA,
    current_question: "q",
    user_utterance: "u",
    source_turn_id: "t",
    attempt_id: "a",
    intake_stage: "collecting",
  });
  const bg = turn.reality_background_readonly;
  assertBgPresent(bg);
  assert.equal(bg.statement_bodies.a1, sliceA);
  assert.equal(bg.statement_bodies.b1, sliceB);
  assert.equal(Object.keys(bg.statement_bodies).sort().join(","), "a1,b1");
  assert.deepEqual(bg.reality_fact_summaries[4]!.statement, "unique");
});

check("F5. fact_id with dots resolves via statement_bodies prefix", () => {
  const text = "D".repeat(PFA_REALITY_STATEMENT_MODEL_SLICE);
  const id = "fact.with.dots";
  // Dotted owner lengthens the ref path — need ≥3 copies for positive net.
  assert.ok(
    measureStatementShareGroupNetSavings({
      ownerFactId: id,
      modelSlice: text,
      factCount: 3,
      plannedBodies: {},
    }) > 0,
  );
  const turn = buildPfaTurnProjection({
    session: makeSession({
      goal: DILEMMA,
      facts: [
        makeFact({ fact_id: id, statement: text }),
        makeFact({ fact_id: "fact.other", statement: text }),
        makeFact({ fact_id: "fact.third", statement: text }),
      ],
    }),
    formal_decision_goal: DILEMMA,
    current_question: "q",
    user_utterance: "u",
    source_turn_id: "t",
    attempt_id: "a",
    intake_stage: "collecting",
  });
  const userObject = {
    language: "en",
    turn,
    personal_profile: {},
  };
  const bg = turn.reality_background_readonly;
  assertBgPresent(bg);
  const ref = (bg.reality_fact_summaries[0]!.statement as PfaUserFieldRef).ref;
  assert.equal(
    ref,
    `turn.reality_background_readonly.statement_bodies.${id}`,
  );
  assert.equal(resolvePfaUserFieldRef(userObject, ref), text);
  assert.equal(
    resolvePfaUserFieldRef(userObject, (bg.reality_fact_summaries[2]!.statement as PfaUserFieldRef).ref),
    text,
  );
});

// --- Full USER ref contract ---

check("R1. buildQaPersonalFeatureUserPayload: all refs resolve; no dangling", () => {
  const full =
    "Shared reality statement that is long enough to matter for slice. ".repeat(
      3,
    );
  const facts = [
    makeFact({
      fact_id: "fact_alpha",
      statement: full,
      status: "confirmed",
      verification_level: "user_asserted",
    }),
    makeFact({
      fact_id: "fact_beta",
      statement: full,
      status: "unverified",
      verification_level: "user_estimate",
      source_turn_id: "t2",
      user_confirmed: false,
      related_dir_ids: ["dir_x"],
    }),
  ];
  const structured = reconcileStructuredFourPillars(fixtureStructuredConflict());
  const payload = buildQaPersonalFeatureUserPayload({
    locale: "en",
    profile: makeProfileContext(structured),
    session: makeSession({ goal: DILEMMA, facts }),
    user_statement: DILEMMA,
    current_question: DILEMMA,
    source_turn_id: "t1",
    attempt_id: "a1",
  });
  const refs = collectPfaUserRefs(payload.user_object);
  assert.ok(refs.includes("turn.formal_decision_goal"));
  assert.ok(
    refs.includes(
      "turn.reality_background_readonly.statement_bodies.fact_alpha",
    ),
  );
  for (const ref of refs) {
    const resolved = resolvePfaUserFieldRef(payload.user_object, ref);
    assert.equal(typeof resolved, "string", `dangling or non-string: ${ref}`);
    assert.ok((resolved as string).length > 0, `empty resolve: ${ref}`);
  }
  assert.equal(
    resolvePfaUserFieldRef(payload.user_object, "turn.formal_decision_goal"),
    DILEMMA,
  );
  assert.equal(
    resolvePfaUserFieldRef(
      payload.user_object,
      "turn.reality_background_readonly.statement_bodies.fact_alpha",
    ),
    full.slice(0, PFA_REALITY_STATEMENT_MODEL_SLICE),
  );
  assert.equal(
    resolvePfaUserFieldRef(
      payload.user_object,
      "turn.reality_background_readonly.statement_bodies.missing_fact",
    ),
    null,
  );

  const turn = payload.user_object.turn as Record<string, unknown>;
  const bg = turn.reality_background_readonly as PfaRealityBackgroundReadonly;
  assertBgPresent(bg);
  assert.equal(bg.reality_fact_summaries[0]!.fact_id, "fact_alpha");
  assert.equal(bg.reality_fact_summaries[1]!.fact_id, "fact_beta");
  assert.equal(bg.reality_fact_summaries[0]!.status, "confirmed");
  assert.equal(bg.reality_fact_summaries[1]!.status, "unverified");
  assert.deepEqual(bg.reality_fact_summaries[1]!.related_dir_ids, ["dir_x"]);
});

check("R2. developer prompt ref contract matches USER shape keys", () => {
  const prompt = buildQaPersonalFeatureAnalysisDeveloperPrompt("en");
  assert.match(prompt, /turn\.formal_decision_goal/);
  assert.match(prompt, /statement_bodies/);
  assert.match(prompt, /原始 statement 全文/);
  assert.match(prompt, /不得编造/);
  assert.match(prompt, /160/);
  assert.match(prompt, /allowed_term_manifest/);
});

// --- Profile layers (real asserts) ---

check("L1. heuristic pattern_authority + pattern.unresolved expected false", () => {
  const structured = reconcileStructuredFourPillars(fixtureStructuredConflict());
  const projected = projectPersonalProfileForUser(
    makeProfileContext(structured),
    "en",
  );
  assert.equal(projected.structured?.pattern_authority, "heuristic");
  assert.equal(projected.structured?.pattern_structure?.id, "caiguan_shuangxian");
  const pattern = projected.semantic_interpretation?.pattern;
  assert.ok(pattern);
  assert.equal(pattern!.pattern_id, "caiguan_shuangxian");
  assert.deepEqual(pattern!.concepts, ["class_cai_xing", "class_guan_xing"]);
  assert.equal(pattern!.relation, "co_presence");
  assert.equal(pattern!.qualification, "tendency");
  assert.equal(pattern!.unresolved, false);
  assert.equal(pattern!.unresolved_reason, undefined);
});

check("L2. ziwei closed_set_only + unresolved true", () => {
  const structured = reconcileStructuredFourPillars(fixtureStructuredConflict());
  const projected = projectPersonalProfileForUser(
    makeProfileContext(structured, "紫微闭集原文示例·未结构化"),
    "en",
  );
  assert.equal(projected.ziwei_closed_set, "紫微闭集原文示例·未结构化");
  assert.equal(projected.semantic_interpretation?.ziwei?.status, "closed_set_only");
  assert.equal(projected.semantic_interpretation?.ziwei?.unresolved, true);
  assert.equal(
    projected.semantic_interpretation?.ziwei?.unresolved_reason,
    "ziwei_closed_set_without_structured_fields",
  );
});

check("L3. allowed_term_manifest has term_id, names, definitions, source_fields", () => {
  const structured = reconcileStructuredFourPillars(fixtureStructuredConflict());
  const projected = projectPersonalProfileForUser(
    makeProfileContext(structured),
    "en",
  );
  const manifest = projected.allowed_term_manifest;
  assert.ok(Array.isArray(manifest));
  assert.ok(manifest!.length >= 3);
  const dayMaster = manifest!.find((t) => t.term_id === "day_master");
  assert.ok(dayMaster, "day_master must be in manifest");
  assert.equal(typeof dayMaster!.localized_name, "string");
  assert.ok(dayMaster!.localized_name.length > 0);
  assert.equal(typeof dayMaster!.localized_definition, "string");
  assert.ok(dayMaster!.localized_definition.length > 0);
  assert.ok(Array.isArray(dayMaster!.source_fields));
  assert.ok(
    dayMaster!.source_fields.some((f) =>
      f.startsWith("structured.pillars_detail"),
    ),
  );
  const stemGui = manifest!.find((t) => t.term_id === "stem_gui");
  assert.ok(stemGui, "hour stem 癸 → stem_gui must be listed");
  assert.ok(
    stemGui!.source_fields.includes("structured.pillars_detail.hour.stem"),
  );
});

check("L4. full chart enters USER; no relevant_traits", () => {
  const structured = reconcileStructuredFourPillars(fixtureStructuredConflict());
  const payload = buildQaPersonalFeatureUserPayload({
    locale: "en",
    profile: makeProfileContext(structured, "紫微闭集"),
    session: makeSession({ goal: DILEMMA, facts: [] }),
    user_statement: DILEMMA,
    current_question: DILEMMA,
    source_turn_id: "t1",
    attempt_id: "a1",
  });
  const pp = payload.user_object.personal_profile as Record<string, unknown>;
  assert.equal(
    (pp.structured as ProfileStructured).four_pillars.hour,
    "癸巳",
  );
  assert.equal(
    (pp.structured as ProfileStructured).pillars_detail?.hour.ganzhi,
    "癸巳",
  );
  assert.ok(Array.isArray(pp.allowed_term_manifest));
  assert.ok((pp.allowed_term_manifest as unknown[]).length > 0);
  assert.equal("relevant_traits" in pp, false);
  assert.match(payload.text, /癸巳/);
  assert.match(payload.text, /allowed_term_manifest/);
  assert.match(payload.text, /semantic_interpretation/);
});

check("L5. live enrichment life_stage/stars match pillars_detail hour", () => {
  const { profile, chart } = buildLiveChartProfile();
  const structured = buildProfileStructured({ profile, chart });
  assert.ok(structured.bazi_enrichment);
  assert.ok(structured.pillars_detail);
  const hourDetail = structured.pillars_detail!.hour;
  const hourEnrich = structured.bazi_enrichment!.pillars.hour;
  // Life stage is day-master × pillar branch (not the pillar's own stem).
  const dayMasterStem = structured.pillars_detail!.day.stem;
  const expectedStage = getLifeStageI18nKey(dayMasterStem, hourDetail.branch);
  const expectedHan = getLifeStage(dayMasterStem, hourDetail.branch);
  assert.equal(hourDetail.life_stage, expectedStage);
  assert.equal(hourDetail.life_stage_han, expectedHan);
  assert.equal(hourEnrich.life_stage, hourDetail.life_stage ?? "");
  assert.deepEqual(hourEnrich.stars, hourDetail.stars ?? []);
  assert.equal("stem" in hourEnrich, false);
  assert.equal("branch" in hourEnrich, false);

  const projected = projectPersonalProfileForUser(
    makeProfileContext(structured),
    "en",
  );
  assert.equal(
    projected.structured?.bazi_enrichment?.pillars.hour.life_stage,
    hourEnrich.life_stage,
  );
  assert.deepEqual(
    projected.structured?.bazi_enrichment?.pillars.hour.stars,
    hourEnrich.stars,
  );
});

// --- Size diagnostics ---

check("S1. size report: dilemma gross vs net; exact reality_bg JSON delta", () => {
  const longA = `AAA_${"a".repeat(200)}`;
  const longB = `BBB_${"b".repeat(200)}`;
  const facts = [
    makeFact({ fact_id: "a1", statement: longA }),
    makeFact({ fact_id: "a2", statement: longA }),
    makeFact({ fact_id: "b1", statement: longB }),
    makeFact({ fact_id: "b2", statement: longB }),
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

  assert.equal(after.dilemma_duplicate_text_bytes, Buffer.byteLength(DILEMMA, "utf8"));
  assert.ok(after.dilemma_duplicate_net_savings_bytes > 0);
  assert.ok(
    after.dilemma_duplicate_net_savings_bytes <
      after.dilemma_duplicate_text_bytes,
  );

  const turn = payload.user_object.turn as Record<string, unknown>;
  const bg = turn.reality_background_readonly as PfaRealityBackgroundReadonly;
  assertBgPresent(bg);
  const expectedBgDelta =
    Buffer.byteLength(
      JSON.stringify(buildInlinedRealityBackgroundForSizeCompare(bg)),
      "utf8",
    ) - Buffer.byteLength(JSON.stringify(bg), "utf8");
  assert.equal(after.shared_statement_body_savings_bytes, expectedBgDelta);
  assert.ok(after.shared_statement_body_savings_bytes > 0);
  assert.ok(after.total_bytes < before.total_bytes);

  // Per-group nets must match measureStatementShareGroupNetSavings replay.
  const planned: Record<string, string> = {};
  for (const owner of Object.keys(bg.statement_bodies).sort((a, b) => {
    const ia = bg.reality_fact_summaries.findIndex((r) => r.fact_id === a);
    const ib = bg.reality_fact_summaries.findIndex((r) => r.fact_id === b);
    return ia - ib;
  })) {
    const count = bg.reality_fact_summaries.filter(
      (r) =>
        typeof r.statement === "object" &&
        r.statement.ref.endsWith(`.${owner}`),
    ).length;
    const net = measureStatementShareGroupNetSavings({
      ownerFactId: owner,
      modelSlice: bg.statement_bodies[owner]!,
      factCount: count,
      plannedBodies: planned,
    });
    planned[owner] = bg.statement_bodies[owner]!;
    assert.equal(after.shared_statement_body_group_savings_bytes[owner], net);
    assert.ok(net > 0, `group ${owner} must have positive net`);
  }

  console.log(
    `    bytes legacy=${before.total_bytes} compact=${after.total_bytes} ` +
      `dilemma_text=${after.dilemma_duplicate_text_bytes} ` +
      `dilemma_net=${after.dilemma_duplicate_net_savings_bytes} ` +
      `fact_net=${after.shared_statement_body_savings_bytes} ` +
      `groups=${JSON.stringify(after.shared_statement_body_group_savings_bytes)}`,
  );
  console.log(
    `    (chars/bytes only — not Provider tokens) layers=${JSON.stringify(after.personal_profile_layer_chars)}`,
  );
});

// --- FU2 ---

check("FU2-1. identical tiny statements must NOT share (negative net)", () => {
  const turn = buildPfaTurnProjection({
    session: makeSession({
      goal: DILEMMA,
      facts: [
        makeFact({ fact_id: "s1", statement: "A" }),
        makeFact({ fact_id: "s2", statement: "A" }),
      ],
    }),
    formal_decision_goal: DILEMMA,
    current_question: "q",
    user_utterance: "u",
    source_turn_id: "t",
    attempt_id: "a",
    intake_stage: "collecting",
  });
  const bg = turn.reality_background_readonly;
  assertBgPresent(bg);
  assert.deepEqual(bg.statement_bodies, {});
  assert.equal(bg.reality_fact_summaries[0]!.statement, "A");
  assert.equal(bg.reality_fact_summaries[1]!.statement, "A");
  const net = measureStatementShareGroupNetSavings({
    ownerFactId: "s1",
    modelSlice: "A",
    factCount: 2,
    plannedBodies: {},
  });
  assert.ok(net <= 0);
});

check("FU2-2. long identical statements share only when net > 0", () => {
  const text = "Z".repeat(PFA_REALITY_STATEMENT_MODEL_SLICE);
  const net = measureStatementShareGroupNetSavings({
    ownerFactId: "l1",
    modelSlice: text,
    factCount: 2,
    plannedBodies: {},
  });
  assert.ok(net > 0);
  const turn = buildPfaTurnProjection({
    session: makeSession({
      goal: DILEMMA,
      facts: [
        makeFact({ fact_id: "l1", statement: text }),
        makeFact({ fact_id: "l2", statement: text }),
      ],
    }),
    formal_decision_goal: DILEMMA,
    current_question: "q",
    user_utterance: "u",
    source_turn_id: "t",
    attempt_id: "a",
    intake_stage: "collecting",
  });
  const bg = turn.reality_background_readonly;
  assertBgPresent(bg);
  assert.equal(bg.statement_bodies.l1, text);
  assert.equal(typeof bg.reality_fact_summaries[0]!.statement, "object");
});

check("FU2-3. very long fact_id can block sharing despite identical text", () => {
  const text = "shared mid-length body text enough?";
  const longId = `fact_${"x".repeat(120)}`;
  const net = measureStatementShareGroupNetSavings({
    ownerFactId: longId,
    modelSlice: text,
    factCount: 2,
    plannedBodies: {},
  });
  assert.ok(net <= 0, `expected non-positive net, got ${net}`);
  const turn = buildPfaTurnProjection({
    session: makeSession({
      goal: DILEMMA,
      facts: [
        makeFact({ fact_id: longId, statement: text }),
        makeFact({ fact_id: "other", statement: text }),
      ],
    }),
    formal_decision_goal: DILEMMA,
    current_question: "q",
    user_utterance: "u",
    source_turn_id: "t",
    attempt_id: "a",
    intake_stage: "collecting",
  });
  const bg = turn.reality_background_readonly;
  assertBgPresent(bg);
  assert.deepEqual(bg.statement_bodies, {});
  assert.equal(bg.reality_fact_summaries[0]!.statement, text);
  assert.equal(bg.reality_fact_summaries[1]!.statement, text);
});

check("FU2-4. mixed groups: short stays inline, long may share independently", () => {
  const tiny = "ok";
  const long = "L".repeat(PFA_REALITY_STATEMENT_MODEL_SLICE);
  const turn = buildPfaTurnProjection({
    session: makeSession({
      goal: DILEMMA,
      facts: [
        makeFact({ fact_id: "t1", statement: tiny }),
        makeFact({ fact_id: "t2", statement: tiny }),
        makeFact({ fact_id: "L1", statement: long }),
        makeFact({ fact_id: "L2", statement: long }),
      ],
    }),
    formal_decision_goal: DILEMMA,
    current_question: "q",
    user_utterance: "u",
    source_turn_id: "t",
    attempt_id: "a",
    intake_stage: "collecting",
  });
  const bg = turn.reality_background_readonly;
  assertBgPresent(bg);
  assert.equal(bg.statement_bodies.t1, undefined);
  assert.equal(typeof bg.reality_fact_summaries[0]!.statement, "string");
  assert.equal(bg.statement_bodies.L1, long);
  assert.equal(typeof bg.reality_fact_summaries[2]!.statement, "object");
});

check("FU2-5. 13 RealityFacts all included — no silent 12-cap", () => {
  const facts = Array.from({ length: 13 }, (_, i) =>
    makeFact({
      fact_id: `fact_${i + 1}`,
      statement: `statement number ${i + 1} unique`,
      status: i % 2 === 0 ? "confirmed" : "unverified",
      source_turn_id: `turn_${i + 1}`,
    }),
  );
  const payload = buildQaPersonalFeatureUserPayload({
    locale: "en",
    profile: makeProfileContext(
      reconcileStructuredFourPillars(fixtureStructuredConflict()),
    ),
    session: makeSession({ goal: DILEMMA, facts }),
    user_statement: DILEMMA,
    current_question: "q",
    source_turn_id: "t1",
    attempt_id: "a1",
  });
  const bg = (payload.user_object.turn as Record<string, unknown>)
    .reality_background_readonly as PfaRealityBackgroundReadonly;
  assertBgPresent(bg);
  assert.equal(bg.reality_fact_count, 13);
  assert.equal(bg.reality_fact_included_count, 13);
  assert.equal(bg.reality_fact_omitted_count, 0);
  assert.equal(bg.reality_fact_summaries.length, 13);
  assert.equal(bg.reality_fact_summaries[12]!.fact_id, "fact_13");
  assert.equal(bg.reality_fact_summaries[12]!.statement, "statement number 13 unique");
  assert.equal(bg.reality_fact_summaries[12]!.source_turn_id, "turn_13");
  for (let i = 0; i < 13; i++) {
    assert.equal(bg.reality_fact_summaries[i]!.fact_id, `fact_${i + 1}`);
  }
});

check("FU2-6. four_pillars_authority on USER: complete / partial / none", () => {
  const { profile, chart } = buildLiveChartProfile();
  const complete = buildProfileStructured({ profile, chart });
  assert.equal(complete.four_pillars_authority, "pillars_detail");
  const completePayload = buildQaPersonalFeatureUserPayload({
    locale: "en",
    profile: makeProfileContext(complete),
    session: makeSession({ goal: DILEMMA, facts: [] }),
    user_statement: "u",
    current_question: "q",
    source_turn_id: "t",
    attempt_id: "a",
  });
  const completeStructured = (
    completePayload.user_object.personal_profile as { structured: ProfileStructured }
  ).structured;
  assert.equal(completeStructured.four_pillars_authority, "pillars_detail");
  assert.equal(completeStructured.data_availability.pillars_detail, true);

  const partialChart = structuredClone(chart) as typeof chart;
  if (partialChart.八字?.柱位详细) {
    delete (partialChart.八字.柱位详细 as Record<string, unknown>).时柱;
  }
  assert.equal(
    resolveFourPillarsAuthoritySource({
      chart: partialChart,
      pillars_detail: undefined,
    }),
    "profile_bazi_fallback",
  );
  const partialBuilt = buildProfileStructured({
    profile,
    chart: partialChart,
  });
  assert.equal(partialBuilt.four_pillars_authority, "profile_bazi_fallback");
  assert.equal(partialBuilt.data_availability.pillars_detail, false);
  const partialPayload = buildQaPersonalFeatureUserPayload({
    locale: "en",
    profile: makeProfileContext(partialBuilt),
    session: makeSession({ goal: DILEMMA, facts: [] }),
    user_statement: "u",
    current_question: "q",
    source_turn_id: "t",
    attempt_id: "a",
  });
  assert.equal(
    (
      partialPayload.user_object.personal_profile as {
        structured: ProfileStructured;
      }
    ).structured.four_pillars_authority,
    "profile_bazi_fallback",
  );

  const noneBuilt = buildProfileStructured({
    profile,
    chart: undefined,
  });
  assert.equal(noneBuilt.four_pillars_authority, "profile_bazi_fallback");
  const nonePayload = buildQaPersonalFeatureUserPayload({
    locale: "en",
    profile: makeProfileContext(noneBuilt),
    session: makeSession({ goal: DILEMMA, facts: [] }),
    user_statement: "u",
    current_question: "q",
    source_turn_id: "t",
    attempt_id: "a",
  });
  assert.equal(
    (
      nonePayload.user_object.personal_profile as {
        structured: ProfileStructured;
      }
    ).structured.four_pillars_authority,
    "profile_bazi_fallback",
  );

  // chart_zhuwei_detail path via same resolver (no pillars_detail object, complete chart).
  assert.equal(
    resolveFourPillarsAuthoritySource({
      chart,
      pillars_detail: undefined,
    }),
    "chart_zhuwei_detail",
  );
  const stamped: ProfileStructured = {
    ...noneBuilt,
    four_pillars: fourPillarsFromChartAuthority({
      pillars_detail: undefined,
      chart,
      profile,
    }),
    four_pillars_authority: "chart_zhuwei_detail",
    pillars_detail: undefined,
    data_availability: {
      ...noneBuilt.data_availability,
      pillars_detail: false,
    },
  };
  const projected = projectPersonalProfileForUser(
    makeProfileContext(stamped),
    "en",
  );
  assert.equal(projected.structured?.four_pillars_authority, "chart_zhuwei_detail");
  assert.equal(projected.structured?.data_availability.pillars_detail, false);
  const chartAuthPayload = buildQaPersonalFeatureUserPayload({
    locale: "en",
    profile: makeProfileContext(stamped),
    session: makeSession({ goal: DILEMMA, facts: [] }),
    user_statement: "u",
    current_question: "q",
    source_turn_id: "t",
    attempt_id: "a",
  });
  assert.equal(
    (
      chartAuthPayload.user_object.personal_profile as {
        structured: ProfileStructured;
      }
    ).structured.four_pillars_authority,
    "chart_zhuwei_detail",
  );
});

check("FU2-7. prompt documents fallback authority and no silent fact omit", () => {
  const prompt = buildQaPersonalFeatureAnalysisDeveloperPrompt("en");
  assert.match(prompt, /profile_bazi_fallback/);
  assert.match(prompt, /four_pillars_authority/);
  assert.match(prompt, /reality_fact_included_count/);
  assert.match(prompt, /净节省/);
});

console.log(`\n=== Result: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
