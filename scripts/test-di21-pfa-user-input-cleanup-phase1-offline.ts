/**
 * DI21 — PFA USER input cleanup Phase-1 / FU1–FU4 (offline).
 *
 * FU1: real asserts, full-text share key, ref contract, pillar boundaries.
 * FU2/FU3: full-object share gating; omit empty statement_bodies; production
 * four_pillars_authority = pillars_detail | profile_bazi_fallback only.
 * FU4: dilemma field exact dedupe (current_question + user_utterance) with
 * net-positive JSON gate; per-field size diagnostics.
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
  buildInlinedDilemmaTurnForSizeCompare,
  buildInlinedRealityBackgroundForSizeCompare,
  buildLegacyPfaTurnForSizeCompare,
  buildPfaTurnProjection,
  collectPfaUserRefs,
  decidePfaStatementSharing,
  measureDilemmaFieldRefNetSavings,
  measurePfaUserPayloadSizes,
  PFA_FORMAL_DECISION_GOAL_REF,
  PFA_REALITY_STATEMENT_MODEL_SLICE,
  replayGroupSavingsFromBackground,
  serializePfaRealityBackgroundReadonly,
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

console.log("\n=== PFA USER input cleanup Phase-1 FU1–FU4 (offline) ===\n");

// --- Pillar authority ---

check("P1. chart 柱位详细 is hour authority; stale profile.bazi ignored", () => {
  const { profile, chart, chartHourGanzhi, chartPillars } =
    buildLiveChartProfile();
  assert.notEqual(profile.bazi.hourPillar, chartHourGanzhi);
  // Without pillars_detail, production authority is explicit fallback (not a
  // separate chart_zhuwei_detail label — unreachable on buildProfileStructured).
  assert.equal(
    resolveFourPillarsAuthoritySource({ chart, pillars_detail: undefined }),
    "profile_bazi_fallback",
  );
  const fromAuth = fourPillarsFromChartAuthority({
    pillars_detail: undefined,
    chart,
    profile,
  });
  assert.deepEqual(fromAuth, {
    year: profile.bazi.yearPillar,
    month: profile.bazi.monthPillar,
    day: profile.bazi.dayPillar,
    hour: profile.bazi.hourPillar,
  });
  const structured = buildProfileStructured({ profile, chart });
  assert.equal(
    resolveFourPillarsAuthoritySource({
      pillars_detail: structured.pillars_detail,
      chart,
    }),
    "pillars_detail",
  );
  assert.equal(structured.four_pillars_authority, "pillars_detail");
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

check("D1. dilemma: exact dup + net>0 → question and utterance both ref goal", () => {
  assert.ok(measureDilemmaFieldRefNetSavings(DILEMMA) > 0);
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
  const goalRef: PfaUserFieldRef = { ref: PFA_FORMAL_DECISION_GOAL_REF };
  assert.equal(turn.formal_decision_goal, DILEMMA);
  assert.deepEqual(turn.current_question, goalRef);
  assert.deepEqual(turn.user_utterance, goalRef);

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
    // Third copy: full-object gate needs enough copies to offset statement_bodies key.
    makeFact({
      fact_id: "fact_gamma",
      statement: full,
      status: "confirmed",
      verification_level: "user_asserted",
    }),
  ];
  assert.ok(
    decidePfaStatementSharing({ facts, constraint_count: 0 }).total_savings_bytes >
      0,
  );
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
  assert.deepEqual(bg.reality_fact_summaries[2]!.statement, sharedRef);
  assert.equal(
    bg.statement_bodies?.fact_alpha,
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
  assert.equal(bg.statement_bodies, undefined);
  assert.equal(
    bg.reality_fact_summaries[0]!.statement,
    prefix,
  );
  assert.equal(
    bg.reality_fact_summaries[1]!.statement,
    prefix,
  );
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
  assert.equal(bg.statement_bodies, undefined);
  assert.equal("statement_bodies" in bg, false);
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
  const facts = [
    makeFact({ fact_id: "a1", statement: longA }),
    makeFact({ fact_id: "a2", statement: longA }),
    makeFact({ fact_id: "b1", statement: longB }),
    makeFact({ fact_id: "b2", statement: longB }),
    makeFact({ fact_id: "solo", statement: "unique" }),
  ];
  const decision = decidePfaStatementSharing({
    facts,
    constraint_count: 0,
  });
  assert.ok(decision.total_savings_bytes > 0);
  assert.equal(
    Object.values(decision.group_savings_bytes).reduce((a, b) => a + b, 0),
    decision.total_savings_bytes,
  );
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
  assert.ok(bg.statement_bodies);
  assert.equal(bg.statement_bodies!.a1, sliceA);
  assert.equal(bg.statement_bodies!.b1, sliceB);
  assert.equal(Object.keys(bg.statement_bodies!).sort().join(","), "a1,b1");
  assert.deepEqual(bg.reality_fact_summaries[4]!.statement, "unique");
});

check("F5. fact_id with dots resolves via statement_bodies prefix", () => {
  const text = "D".repeat(PFA_REALITY_STATEMENT_MODEL_SLICE);
  const id = "fact.with.dots";
  const facts = [
    makeFact({ fact_id: id, statement: text }),
    makeFact({ fact_id: "fact.other", statement: text }),
    makeFact({ fact_id: "fact.third", statement: text }),
  ];
  assert.ok(
    decidePfaStatementSharing({ facts, constraint_count: 0 }).total_savings_bytes >
      0,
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
    makeFact({
      fact_id: "fact_gamma",
      statement: full,
      status: "confirmed",
      verification_level: "user_asserted",
    }),
  ];
  assert.ok(
    decidePfaStatementSharing({ facts, constraint_count: 0 }).total_savings_bytes >
      0,
  );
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
  assert.match(prompt, /user_utterance/);
  assert.match(prompt, /canonical source/);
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

  const dilemmaBytes = Buffer.byteLength(DILEMMA, "utf8");
  assert.equal(after.dilemma_duplicate_text_bytes, dilemmaBytes * 2);
  assert.equal(after.dilemma_current_question.uses_ref, true);
  assert.equal(after.dilemma_user_utterance.uses_ref, true);
  assert.equal(after.dilemma_current_question.text_bytes, dilemmaBytes);
  assert.equal(after.dilemma_user_utterance.text_bytes, dilemmaBytes);
  assert.ok(after.dilemma_current_question.net_savings_bytes > 0);
  assert.ok(after.dilemma_user_utterance.net_savings_bytes > 0);
  assert.equal(
    after.dilemma_duplicate_net_savings_bytes,
    after.dilemma_current_question.net_savings_bytes +
      after.dilemma_user_utterance.net_savings_bytes,
  );
  assert.equal(
    after.dilemma_duplicate_net_savings_bytes,
    after.dilemma_turn_net_savings_bytes,
  );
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
    ) - Buffer.byteLength(serializePfaRealityBackgroundReadonly(bg), "utf8");
  assert.equal(after.shared_statement_body_savings_bytes, expectedBgDelta);
  assert.ok(after.shared_statement_body_savings_bytes > 0);
  assert.ok(after.total_bytes < before.total_bytes);

  const replay = replayGroupSavingsFromBackground(bg);
  assert.deepEqual(after.shared_statement_body_group_savings_bytes, replay);
  const groupSum = Object.values(replay).reduce((a, b) => a + b, 0);
  assert.equal(groupSum, after.shared_statement_body_savings_bytes);
  for (const [owner, net] of Object.entries(replay)) {
    assert.ok(net > 0, `group ${owner} must have positive incremental net`);
  }

  console.log(
    `    bytes legacy=${before.total_bytes} compact=${after.total_bytes} ` +
      `dilemma_text=${after.dilemma_duplicate_text_bytes} ` +
      `dilemma_net=${after.dilemma_duplicate_net_savings_bytes} ` +
      `q_net=${after.dilemma_current_question.net_savings_bytes} ` +
      `u_net=${after.dilemma_user_utterance.net_savings_bytes} ` +
      `fact_net=${after.shared_statement_body_savings_bytes} ` +
      `groups=${JSON.stringify(after.shared_statement_body_group_savings_bytes)}`,
  );
});

// --- FU2/FU3 ---

check("FU3-1. short duplicates: omit statement_bodies; bg bytes not larger", () => {
  const facts = [
    makeFact({ fact_id: "s1", statement: "A" }),
    makeFact({ fact_id: "s2", statement: "A" }),
  ];
  const decision = decidePfaStatementSharing({ facts, constraint_count: 0 });
  assert.equal(decision.total_savings_bytes, 0);
  assert.equal(decision.background.statement_bodies, undefined);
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
  assert.equal("statement_bodies" in bg, false);
  const json = serializePfaRealityBackgroundReadonly(bg);
  assert.equal(json.includes("statement_bodies"), false);
  const inlined = buildInlinedRealityBackgroundForSizeCompare(bg);
  assert.equal(
    Buffer.byteLength(json, "utf8"),
    Buffer.byteLength(JSON.stringify(inlined), "utf8"),
  );
  const measured = measurePfaUserPayloadSizes({
    language: "en",
    turn,
    personal_profile: {},
  });
  assert.equal(measured.shared_statement_body_savings_bytes, 0);
  assert.deepEqual(measured.shared_statement_body_group_savings_bytes, {});
});

check("FU3-2. no duplicates: omit statement_bodies", () => {
  const turn = buildPfaTurnProjection({
    session: makeSession({
      goal: DILEMMA,
      facts: [makeFact({ fact_id: "only", statement: "unique text" })],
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
  assert.equal("statement_bodies" in bg, false);
});

check("FU3-3. long share + group sum equals full-object delta", () => {
  const text = "Z".repeat(PFA_REALITY_STATEMENT_MODEL_SLICE);
  const facts = [
    makeFact({ fact_id: "l1", statement: text }),
    makeFact({ fact_id: "l2", statement: text }),
  ];
  const decision = decidePfaStatementSharing({ facts, constraint_count: 0 });
  assert.ok(decision.total_savings_bytes > 0);
  assert.ok(decision.background.statement_bodies?.l1);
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
  const delta =
    Buffer.byteLength(
      JSON.stringify(buildInlinedRealityBackgroundForSizeCompare(bg)),
      "utf8",
    ) - Buffer.byteLength(serializePfaRealityBackgroundReadonly(bg), "utf8");
  const groups = replayGroupSavingsFromBackground(bg);
  assert.equal(
    Object.values(groups).reduce((a, b) => a + b, 0),
    delta,
  );
});

check("FU3-4. long fact_id blocks share; JSON escapes/non-ASCII still exact", () => {
  const text = 'quote " and slash \\ and 中文';
  const longId = `fact_${"x".repeat(120)}`;
  const facts = [
    makeFact({ fact_id: longId, statement: text }),
    makeFact({ fact_id: "other", statement: text }),
  ];
  const decision = decidePfaStatementSharing({ facts, constraint_count: 0 });
  assert.equal(decision.total_savings_bytes, 0);
  assert.equal(decision.background.statement_bodies, undefined);
  assert.equal(
    Buffer.byteLength(
      serializePfaRealityBackgroundReadonly(decision.background),
      "utf8",
    ),
    Buffer.byteLength(
      JSON.stringify(
        buildInlinedRealityBackgroundForSizeCompare(decision.background),
      ),
      "utf8",
    ),
  );

  // Short ids + long escaped body: must share; group sum === full-object delta.
  const longBody = `${text}${"Y".repeat(140)}`;
  const escaped = [
    makeFact({ fact_id: "e1", statement: longBody }),
    makeFact({ fact_id: "e2", statement: longBody }),
    makeFact({ fact_id: "e3", statement: longBody }),
  ];
  const d2 = decidePfaStatementSharing({ facts: escaped, constraint_count: 0 });
  assert.ok(d2.total_savings_bytes > 0);
  assert.ok(d2.background.statement_bodies?.e1);
  const sum = Object.values(d2.group_savings_bytes).reduce((a, b) => a + b, 0);
  assert.equal(sum, d2.total_savings_bytes);
  const bg = d2.background;
  const delta =
    Buffer.byteLength(
      JSON.stringify(buildInlinedRealityBackgroundForSizeCompare(bg)),
      "utf8",
    ) - Buffer.byteLength(serializePfaRealityBackgroundReadonly(bg), "utf8");
  assert.equal(delta, d2.total_savings_bytes);
});

check("FU3-5. mixed short+long: short omitted from bodies; long may share", () => {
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
  assert.equal(bg.statement_bodies?.t1, undefined);
  assert.equal(typeof bg.reality_fact_summaries[0]!.statement, "string");
  assert.equal(bg.statement_bodies?.L1, long);
  assert.equal(typeof bg.reality_fact_summaries[2]!.statement, "object");
  const groups = replayGroupSavingsFromBackground(bg);
  assert.equal("t1" in groups, false);
  assert.ok(groups.L1 > 0);
  assert.equal(
    Object.values(groups).reduce((a, b) => a + b, 0),
    Buffer.byteLength(
      JSON.stringify(buildInlinedRealityBackgroundForSizeCompare(bg)),
      "utf8",
    ) - Buffer.byteLength(serializePfaRealityBackgroundReadonly(bg), "utf8"),
  );
});

check("FU3-6. 13 RealityFacts full metadata preserved", () => {
  const facts = Array.from({ length: 13 }, (_, i) =>
    makeFact({
      fact_id: `fact_${i + 1}`,
      statement: `statement number ${i + 1} unique`,
      status: i % 2 === 0 ? "confirmed" : "unverified",
      verification_level: i % 3 === 0 ? "user_asserted" : "user_estimate",
      source_stage: i % 2 === 0 ? "collecting" : "user_supplement",
      source_turn_id: `turn_${i + 1}`,
      user_confirmed: i % 2 === 0,
      fact_roles: [`role_${i + 1}`],
      related_dir_ids: [`dir_${i + 1}`],
      corrects_fact_ids: i === 12 ? ["fact_1"] : [],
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
  for (let i = 0; i < 13; i++) {
    const row = bg.reality_fact_summaries[i]!;
    const src = facts[i]!;
    assert.equal(row.fact_id, src.fact_id);
    assert.equal(row.status, src.status);
    assert.equal(row.verification_level, src.verification_level);
    assert.equal(row.source_stage, src.source_stage);
    assert.equal(row.source_turn_id, src.source_turn_id);
    assert.equal(row.user_confirmed, src.user_confirmed);
    assert.deepEqual(row.fact_roles, src.fact_roles);
    assert.deepEqual(row.related_dir_ids, src.related_dir_ids);
    assert.deepEqual(row.corrects_fact_ids, src.corrects_fact_ids);
    assert.equal(row.statement, src.statement);
  }
});

check("FU3-7. production four_pillars_authority: detail vs fallback only", () => {
  const { profile, chart } = buildLiveChartProfile();
  const complete = buildProfileStructured({ profile, chart });
  assert.equal(complete.four_pillars_authority, "pillars_detail");
  assert.equal(
    resolveFourPillarsAuthoritySource({
      chart,
      pillars_detail: undefined,
    }),
    "profile_bazi_fallback",
  );

  const partialChart = structuredClone(chart) as typeof chart;
  if (partialChart.八字?.柱位详细) {
    delete (partialChart.八字.柱位详细 as Record<string, unknown>).时柱;
  }
  const partialBuilt = buildProfileStructured({
    profile,
    chart: partialChart,
  });
  assert.equal(partialBuilt.four_pillars_authority, "profile_bazi_fallback");
  assert.equal(partialBuilt.data_availability.pillars_detail, false);

  const noneBuilt = buildProfileStructured({ profile, chart: undefined });
  assert.equal(noneBuilt.four_pillars_authority, "profile_bazi_fallback");

  for (const structured of [complete, partialBuilt, noneBuilt]) {
    const payload = buildQaPersonalFeatureUserPayload({
      locale: "en",
      profile: makeProfileContext(structured),
      session: makeSession({ goal: DILEMMA, facts: [] }),
      user_statement: "u",
      current_question: "q",
      source_turn_id: "t",
      attempt_id: "a",
    });
    const auth = (
      payload.user_object.personal_profile as {
        structured: ProfileStructured;
      }
    ).structured.four_pillars_authority;
    assert.ok(
      auth === "pillars_detail" || auth === "profile_bazi_fallback",
      `unexpected authority ${auth}`,
    );
  }

  // Evidence: complete chart always yields pillars_detail via extract, never a
  // third production authority label.
  assert.ok(complete.pillars_detail);
  assert.equal(complete.four_pillars_authority, "pillars_detail");
});

check("FU3-8. prompt: fallback + omit empty bodies + two authority values", () => {
  const prompt = buildQaPersonalFeatureAnalysisDeveloperPrompt("en");
  assert.match(prompt, /profile_bazi_fallback/);
  assert.match(prompt, /four_pillars_authority/);
  assert.match(prompt, /pillars_detail/);
  assert.equal(prompt.includes("chart_zhuwei_detail"), false);
  assert.match(prompt, /省略/);
  assert.match(prompt, /reality_fact_included_count/);
});

// --- FU4 dilemma exact dedupe ---

const GOAL_REF: PfaUserFieldRef = { ref: PFA_FORMAL_DECISION_GOAL_REF };

check("FU4-1. three identical long fields: q+u ref; body once; turn net equals sum", () => {
  assert.ok(measureDilemmaFieldRefNetSavings(DILEMMA) > 0);
  const structured = reconcileStructuredFourPillars(fixtureStructuredConflict());
  const payload = buildQaPersonalFeatureUserPayload({
    locale: "en",
    profile: makeProfileContext(structured),
    session: makeSession({ goal: DILEMMA, facts: [] }),
    user_statement: DILEMMA,
    current_question: DILEMMA,
    source_turn_id: "t1",
    attempt_id: "a1",
  });
  const turn = payload.user_object.turn as Record<string, unknown>;
  assert.equal(turn.formal_decision_goal, DILEMMA);
  assert.deepEqual(turn.current_question, GOAL_REF);
  assert.deepEqual(turn.user_utterance, GOAL_REF);
  const turnJson = JSON.stringify(turn);
  const needle = "I am stuck between staying at my current job";
  assert.equal(
    (turnJson.match(new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || [])
      .length,
    1,
    "dilemma body must serialize once",
  );
  const refs = collectPfaUserRefs(payload.user_object);
  assert.equal(
    refs.filter((r) => r === PFA_FORMAL_DECISION_GOAL_REF).length,
    2,
  );
  for (const ref of refs) {
    assert.equal(
      resolvePfaUserFieldRef(payload.user_object, ref),
      DILEMMA,
    );
  }
  const sizes = measurePfaUserPayloadSizes(payload.user_object);
  assert.equal(sizes.dilemma_current_question.uses_ref, true);
  assert.equal(sizes.dilemma_user_utterance.uses_ref, true);
  assert.equal(
    sizes.dilemma_duplicate_net_savings_bytes,
    sizes.dilemma_turn_net_savings_bytes,
  );
  const expectedTurnNet =
    Buffer.byteLength(
      JSON.stringify(buildInlinedDilemmaTurnForSizeCompare(turn)),
      "utf8",
    ) - Buffer.byteLength(JSON.stringify(turn), "utf8");
  assert.equal(sizes.dilemma_turn_net_savings_bytes, expectedTurnNet);
  console.log(
    `    FU4-1 turn compact example keys q/u=ref; ` +
      `q_net=${sizes.dilemma_current_question.net_savings_bytes} ` +
      `u_net=${sizes.dilemma_user_utterance.net_savings_bytes} ` +
      `sum=${sizes.dilemma_duplicate_net_savings_bytes}`,
  );
});

check("FU4-2. only utterance matches goal → only utterance refs", () => {
  const q = "What is the real deadline?";
  const turn = buildPfaTurnProjection({
    session: makeSession({ goal: DILEMMA, facts: [] }),
    formal_decision_goal: DILEMMA,
    current_question: q,
    user_utterance: DILEMMA,
    source_turn_id: "t",
    attempt_id: "a",
    intake_stage: "collecting",
  });
  assert.equal(turn.current_question, q);
  assert.deepEqual(turn.user_utterance, GOAL_REF);
  const sizes = measurePfaUserPayloadSizes({ language: "en", turn });
  assert.equal(sizes.dilemma_current_question.uses_ref, false);
  assert.equal(sizes.dilemma_user_utterance.uses_ref, true);
  assert.equal(
    sizes.dilemma_duplicate_net_savings_bytes,
    sizes.dilemma_user_utterance.net_savings_bytes,
  );
  assert.equal(
    sizes.dilemma_duplicate_net_savings_bytes,
    sizes.dilemma_turn_net_savings_bytes,
  );
});

check("FU4-3. only current_question matches goal → only question refs", () => {
  const u = "deadline is Friday and I am unsure";
  const turn = buildPfaTurnProjection({
    session: makeSession({ goal: DILEMMA, facts: [] }),
    formal_decision_goal: DILEMMA,
    current_question: DILEMMA,
    user_utterance: u,
    source_turn_id: "t",
    attempt_id: "a",
    intake_stage: "collecting",
  });
  assert.deepEqual(turn.current_question, GOAL_REF);
  assert.equal(turn.user_utterance, u);
  const sizes = measurePfaUserPayloadSizes({ language: "en", turn });
  assert.equal(sizes.dilemma_current_question.uses_ref, true);
  assert.equal(sizes.dilemma_user_utterance.uses_ref, false);
  assert.equal(
    sizes.dilemma_duplicate_net_savings_bytes,
    sizes.dilemma_current_question.net_savings_bytes,
  );
  assert.equal(
    sizes.dilemma_duplicate_net_savings_bytes,
    sizes.dilemma_turn_net_savings_bytes,
  );
});

check("FU4-4. short identical strings stay inline (ref would grow bytes)", () => {
  const short = "q";
  assert.ok(measureDilemmaFieldRefNetSavings(short) < 0);
  const turn = buildPfaTurnProjection({
    session: makeSession({ goal: short, facts: [] }),
    formal_decision_goal: short,
    current_question: short,
    user_utterance: short,
    source_turn_id: "t",
    attempt_id: "a",
    intake_stage: "collecting",
  });
  assert.equal(turn.formal_decision_goal, short);
  assert.equal(turn.current_question, short);
  assert.equal(turn.user_utterance, short);
  const sizes = measurePfaUserPayloadSizes({ language: "en", turn });
  assert.equal(sizes.dilemma_current_question.uses_ref, false);
  assert.equal(sizes.dilemma_user_utterance.uses_ref, false);
  assert.equal(sizes.dilemma_duplicate_net_savings_bytes, 0);
  assert.equal(sizes.dilemma_turn_net_savings_bytes, 0);
  assert.equal(sizes.dilemma_duplicate_text_bytes, Buffer.byteLength(short, "utf8") * 2);
});

check("FU4-5. prefix-same but not exact: no ref", () => {
  const prefix = DILEMMA.slice(0, 40);
  const turn = buildPfaTurnProjection({
    session: makeSession({ goal: DILEMMA, facts: [] }),
    formal_decision_goal: DILEMMA,
    current_question: prefix,
    user_utterance: `${DILEMMA}!`,
    source_turn_id: "t",
    attempt_id: "a",
    intake_stage: "collecting",
  });
  assert.equal(turn.current_question, prefix);
  assert.equal(turn.user_utterance, `${DILEMMA}!`);
});

check("FU4-6. prompt documents utterance ref + independent roles", () => {
  const prompt = buildQaPersonalFeatureAnalysisDeveloperPrompt("en");
  assert.match(prompt, /user_utterance/);
  assert.match(prompt, /canonical source/);
  assert.match(prompt, /不共享业务角色|语义角色始终独立/);
  assert.match(prompt, /不得把三者视为同一个业务字段/);
  assert.match(prompt, /净节省严格为正/);
});

console.log(`\n=== Result: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
