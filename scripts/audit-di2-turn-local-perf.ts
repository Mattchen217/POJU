/**
 * Local CPU performance audit for DI2 personalization paths.
 * Mock-only for model layer; measures local BaZi/Ziwei/profile rebuild costs.
 *
 *   pnpm audit:di2-turn-local-perf
 *
 * No live OpenRouter.
 */
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

function ms(fn: () => void, rounds = 5): { avg: number; min: number; max: number; samples: number[] } {
  const samples: number[] = [];
  // warmup
  fn();
  for (let i = 0; i < rounds; i += 1) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  const sum = samples.reduce((a, b) => a + b, 0);
  return {
    avg: Math.round((sum / samples.length) * 10) / 10,
    min: Math.round(Math.min(...samples) * 10) / 10,
    max: Math.round(Math.max(...samples) * 10) / 10,
    samples: samples.map((s) => Math.round(s * 10) / 10),
  };
}

function buildAuditUserProfile() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getBaziChart } = require("shunshi-bazi-core") as typeof import("shunshi-bazi-core");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { shunshiParamsFromBirthInfo } =
    require("@/lib/profile/birth-info-utils") as typeof import("@/lib/profile/birth-info-utils");

  const birth = {
    year: 1990,
    month: 5,
    day: 15,
    hour: 10,
    minute: 0,
    gender: "M" as const,
    timezone: "Asia/Shanghai",
    city: "Shanghai",
    longitude: 121.47,
    latitude: 31.23,
  };
  const params = shunshiParamsFromBirthInfo(birth as never);
  const chart = getBaziChart({
    year: params.year,
    month: params.month,
    day: params.day,
    hour: params.hour,
    minute: params.minute,
    gender: params.gender,
    latitude: params.latitude,
    longitude: params.longitude,
    standardMeridian: params.standardMeridian,
    useTrueSolarTime: true,
    sect: 1,
  });
  const pillars = chart.八字?.柱位详细;
  return {
    id: "prof_perf",
    birth: { ...birth, minute: 0 },
    bazi: {
      yearPillar: pillars?.年柱?.干支 ?? "?",
      monthPillar: pillars?.月柱?.干支 ?? "?",
      dayPillar: pillars?.日柱?.干支 ?? "?",
      hourPillar: pillars?.时柱?.干支 ?? "?",
    },
    diagnosis: {
      dayMaster: chart.八字?.日主 ?? "?",
      favorableElements: [String(chart.八字?.五行分值?.日主五行 ?? "unknown")],
      challengingElements: [],
      patternSummary: `日主 ${chart.八字?.日主}`,
    },
    createdAt: Date.now(),
    updatedAt: Date.now(),
    source: "shunshi" as const,
    used_true_solar_time: params.usedTrueSolarTime,
  };
}

async function main() {
  console.log("\n=== DI2 local turn performance audit (no live OpenRouter) ===\n");

  const { buildPersonalProfileContext, ensureMatrixPayloadOnSession, personalProfileContextForPrompt } =
    await import("@/lib/poju/decision-intake/personal-profile-context");
  const { runWithTurnTiming, beginTurnTiming, finishTurnTiming } = await import(
    "@/lib/poju/perf/turn-timing"
  );

  const incompleteSession = {
    session_id: "perf_incomplete",
    original_question: "换工作吗",
    locked_output_locale: "zh",
    birth_submitted_in_session: true,
    messages: [],
    decision_context: null,
    matrix_payload: null,
  } as never;

  const userProfile = buildAuditUserProfile();

  // Incomplete: birth flag only, no matrix — profile context should stay cheap.
  const incomplete = ms(() => {
    runWithTurnTiming(() => {
      beginTurnTiming();
      buildPersonalProfileContext(incompleteSession, new Date().toISOString());
      finishTurnTiming({ log: false });
    });
  }, 8);

  // Ensure matrix rebuild from birth (BaZi local) — hot path when matrix missing.
  const ensureMatrix = ms(() => {
    runWithTurnTiming(() => {
      beginTurnTiming();
      ensureMatrixPayloadOnSession(
        {
          session_id: "perf_matrix",
          locked_output_locale: "zh",
          messages: [],
          matrix_payload: null,
        } as never,
        userProfile as never,
        "zh",
      );
      finishTurnTiming({ log: false });
    });
  }, 5);

  // After matrix exists: buildPersonalProfileContext may still compute Ziwei closed set.
  const withMatrix = ensureMatrixPayloadOnSession(
    {
      session_id: "perf_ready",
      locked_output_locale: "zh",
      messages: [],
      selected_stored_profile_id: "prof_perf",
      matrix_payload: null,
    } as never,
    userProfile as never,
    "zh",
  );
  const matrixReady = Boolean(withMatrix.matrix_payload?.structured?.day_master?.trim());
  assert.ok(matrixReady, "matrix rebuild failed — audit fixture profile incomplete");

  const readyCtx = ms(() => {
    runWithTurnTiming(() => {
      beginTurnTiming();
      buildPersonalProfileContext(withMatrix as never, new Date().toISOString());
      finishTurnTiming({ log: false });
    });
  }, 5);
  const readyCtxSecond = ms(() => {
    runWithTurnTiming(() => {
      beginTurnTiming();
      buildPersonalProfileContext(withMatrix as never, new Date().toISOString());
      finishTurnTiming({ log: false });
    });
  }, 5);

  // After bind result is written onto session, Ziwei should not recompute.
  const { bindPersonalAnalysisProfile } = await import(
    "@/lib/poju/decision-intake/personal-analysis-profile"
  );
  const boundOnce = bindPersonalAnalysisProfile(withMatrix as never, new Date().toISOString());
  assert.ok(boundOnce.personal_analysis_profile?.ziwei_closed_set?.trim());
  const readyCtxBoundPersisted = ms(() => {
    runWithTurnTiming(() => {
      beginTurnTiming();
      buildPersonalProfileContext(boundOnce as never, new Date().toISOString());
      finishTurnTiming({ log: false });
    });
  }, 5);

  const ctx = buildPersonalProfileContext(withMatrix as never, new Date().toISOString());
  const promptReady = personalProfileContextForPrompt(ctx);
  assert.equal(promptReady.personalization_incomplete, false);
  assert.ok(promptReady.structured);

  const incompleteCtx = buildPersonalProfileContext(incompleteSession, new Date().toISOString());
  const promptIncomplete = personalProfileContextForPrompt(incompleteCtx);
  assert.equal(promptIncomplete.personalization_incomplete, true);
  assert.equal(promptIncomplete.structured, null);
  assert.equal(promptIncomplete.ziwei_closed_set, null);

  const report = {
    measured_at: new Date().toISOString(),
    unit: "ms",
    matrix_rebuild_succeeded: matrixReady,
    scenarios: {
      incomplete_birth_flag_only_buildPersonalProfileContext: incomplete,
      ensureMatrixPayloadOnSession_from_birth: ensureMatrix,
      buildPersonalProfileContext_with_matrix_first: readyCtx,
      buildPersonalProfileContext_with_matrix_repeat_unbound: readyCtxSecond,
      buildPersonalProfileContext_after_binding_persisted: readyCtxBoundPersisted,
    },
    notes: [
      "Model TTFT/TTFE not measured here — requires live OpenRouter (user-authorized).",
      "ensureMatrixPayloadOnSession rebuilds BaZi when matrix.structured missing.",
      "buildPersonalProfileContext calls bindPersonalAnalysisProfile; if session.personal_analysis_profile is absent, Ziwei fact-pack recomputes every turn (~90ms local).",
      "Persisting personal_analysis_profile onto the session collapses subsequent builds to ~1ms.",
    ],
  };

  console.log(JSON.stringify(report, null, 2));
  console.log("\n=== audit done ===\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
