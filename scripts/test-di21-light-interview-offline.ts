/**
 * DI21 R3-A lightweight interview — offline acceptance.
 *
 *   node --require ./scripts/fixtures/register-server-only.cjs --import tsx scripts/test-di21-light-interview-offline.ts
 *
 * Synthetic fixtures only. Isolated integration of the new input constructor
 * with the existing Primary parser / AnswerEvent / authorization chain via
 * primaryQaModel. Legacy volume baseline is captured through primaryQaLunaCaller.
 * No Live / Luna / OpenRouter. Does not declare final product PASS.
 */

import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import dns from "node:dns";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { join } from "node:path";
import type { ReportNeedAssessmentItem } from "../lib/poju/decision-intake/report-need-primary-contract";

const OFFLINE_BLOCK = "di21_light_interview_offline_network_blocked";

function denyNetwork(): never {
  throw new Error(OFFLINE_BLOCK);
}

function installOfflineNetworkGuard(): void {
  const g = globalThis as typeof globalThis & {
    fetch?: typeof fetch;
    XMLHttpRequest?: unknown;
  };
  g.fetch = denyNetwork as typeof fetch;
  if ("XMLHttpRequest" in g) {
    g.XMLHttpRequest = denyNetwork;
  }
  const proto = net.Socket.prototype as net.Socket & {
    connect: (...args: unknown[]) => unknown;
  };
  proto.connect = denyNetwork as typeof proto.connect;
  (net as unknown as { connect: typeof denyNetwork }).connect = denyNetwork;
  (tls as unknown as { connect: typeof denyNetwork }).connect = denyNetwork;
  (http as unknown as { request: typeof denyNetwork; get: typeof denyNetwork }).request =
    denyNetwork;
  (http as unknown as { get: typeof denyNetwork }).get = denyNetwork;
  (https as unknown as { request: typeof denyNetwork; get: typeof denyNetwork }).request =
    denyNetwork;
  (https as unknown as { get: typeof denyNetwork }).get = denyNetwork;
  (dns as unknown as { lookup: typeof denyNetwork; resolve: typeof denyNetwork }).lookup =
    denyNetwork;
  (dns as unknown as { resolve: typeof denyNetwork }).resolve = denyNetwork;
}

installOfflineNetworkGuard();

let passed = 0;
let failed = 0;

async function check(label: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${label}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${label}`);
    if (err instanceof Error) console.error(err.message);
    else console.error("non_error_failure");
  }
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function main() {
  const { installIntakeR6TestGlobals } = await import("./fixtures/test-browser-globals");
  installIntakeR6TestGlobals("dev_r3a_light");
  const {
    releaseClarificationClaimCas,
    reserveClarificationClaimCas,
  } = await import("../lib/poju/decision-intake/clarification-claim-cas");
  const { bindClarificationCasApi } = await import(
    "../lib/poju/decision-intake/clarification-cas-bridge"
  );
  bindClarificationCasApi({
    reserveClarificationClaimCas,
    releaseClarificationClaimCas,
  });

  const fixture = await import("./fixtures/di21-light-interview");
  const light = await import("../lib/poju/decision-intake/light-interview");
  const {
    REPORT_INFORMATION_NEEDS,
    reportInformationNeedById,
  } = await import("../lib/poju/decision-intake/report-information-needs.v1");
  const {
    evaluatePrimaryNeedStructuralEligibility,
    resolvePrimarySelectedNeed,
    decideOrdinaryFormalAskAuthorization,
  } = await import("../lib/poju/decision-intake/report-need-primary-contract");
  const {
    computeReportSectionCoverage,
    needActivelyBlocking,
    resolveReportNeed,
  } = await import("../lib/poju/decision-intake/report-section-coverage");
  const { parsePrimaryQaModelOutput } = await import(
    "../lib/poju/decision-intake/primary-qa-model"
  );

  console.log("DI21 light interview R3-A (offline)\n");
  console.log(
    "NOTE  isolated integration: new light input + old Primary business chain via primaryQaModel",
  );
  console.log(
    "NOTE  legacy volume baseline captured via primaryQaLunaCaller; no live model calls\n",
  );

  await fixture.enableDi21DateClock(fixture.DI21_SYNTH_NOW);

  const volumeRows: Array<Record<string, unknown>> = [];
  const derivedDiffs: Array<Record<string, unknown>> = [];

  const neverNeeds = REPORT_INFORMATION_NEEDS.filter((n) => n.ask_policy === "never");
  const askableNeeds = REPORT_INFORMATION_NEEDS.filter(
    (n) => n.ask_policy === "ask_if_material",
  );
  const blockingNeeds = REPORT_INFORMATION_NEEDS.filter(
    (n) => n.readiness_effect === "block_when_missing",
  );

  await check("ssot_baseline_counts_are_dynamic_not_hardcoded_logic", () => {
    assert.equal(REPORT_INFORMATION_NEEDS.length, 51);
    assert.equal(neverNeeds.length, 27);
    assert.equal(askableNeeds.length, 24);
    assert.equal(blockingNeeds.length, 5);
  });

  await check("production_barrel_does_not_import_light_interview", () => {
    const indexText = readFileSync(
      join(process.cwd(), "lib/poju/decision-intake/index.ts"),
      "utf8",
    );
    assert.equal(indexText.includes("light-interview"), false);
  });

  function assertNoHeavyPayload(request: Record<string, unknown>) {
    const json = JSON.stringify(request);
    assert.equal("report_information_needs" in request, false);
    assert.equal("understanding_state" in request, false);
    assert.equal("decision_blueprint" in request, false);
    assert.equal("decision_context" in request, false);
    assert.equal(json.includes("\"needs\":[{"), false);
    assert.equal(json.includes("PRIMARY_AGENT_WORK_PROTOCOL_H5_R1"), false);
    assert.equal(json.includes(fixture.DI21_PFA_SENTINEL), false);
  }

  function assertHistoryPreserved(
    request: { history: Array<{ text: string }>; current_message: { text: string } },
    expectedTexts: string[],
  ) {
    for (const text of expectedTexts) {
      const inCurrent = request.current_message.text === text;
      const inHistory = request.history.some((row) => row.text === text);
      assert.equal(inCurrent || inHistory, true, `missing_original_text:${text.slice(0, 40)}`);
    }
    assert.equal(
      request.history.some((row) => row.text === request.current_message.text),
      false,
      "current_message_repeated_in_history",
    );
  }

  function page07Active(session: {
    decision_blueprint?: { page_07_emit?: boolean } | null;
    decision_context?: { dirs?: Array<{ id_lifecycle: string; dir_id: string }> } | null;
  }): boolean {
    if (session.decision_blueprint?.page_07_emit) return true;
    return (session.decision_context?.dirs ?? []).some(
      (d) =>
        d.id_lifecycle === "active" &&
        (d.dir_id.startsWith("DIR-REL-") ||
          d.dir_id.startsWith("DIR-JOB-") ||
          d.dir_id.startsWith("DIR-BIZ-") ||
          d.dir_id.startsWith("DIR-LOCALE-") ||
          d.dir_id.startsWith("DIR-EDU-") ||
          d.dir_id.startsWith("DIR-STAKEHOLDERS")),
    );
  }

  function needResolutions(session: {
    decision_context?: import("../lib/poju/decision-context/types").DecisionContext | null;
    decision_blueprint?: import("../lib/poju/decision-intake/types").DecisionBlueprint | null;
    decision_understanding?: import("../lib/poju/decision-intake/types").UnderstandingState | null;
  }) {
    const dc = session.decision_context;
    if (!dc) return [];
    const page07 = page07Active(session);
    return REPORT_INFORMATION_NEEDS.map((need) => ({
      need_id: need.need_id,
      resolution: resolveReportNeed(
        need,
        dc,
        session.decision_blueprint,
        page07,
        session.decision_understanding?.report_need_assessment ?? null,
      ),
      blocking: needActivelyBlocking(
        need,
        resolveReportNeed(
          need,
          dc,
          session.decision_blueprint,
          page07,
          session.decision_understanding?.report_need_assessment ?? null,
        ),
        page07,
      ),
    }));
  }

  async function attachBodies(
    legacy: Awaited<ReturnType<typeof fixture.captureLegacyFirstTurn>>,
    lightRound: Awaited<ReturnType<typeof fixture.captureLightFirstTurn>>,
    sessionId: string,
  ) {
    legacy.request_body = await fixture.buildMeasuredResponsesBody({
      messages: legacy.messages,
      sessionId,
    });
    lightRound.request_body = await fixture.buildMeasuredResponsesBody({
      messages: lightRound.messages,
      sessionId,
    });
  }

  function recordVolume(input: {
    scene: string;
    legacy: Awaited<ReturnType<typeof fixture.captureLegacyFirstTurn>>;
    lightRound: Awaited<ReturnType<typeof fixture.captureLightFirstTurn>>;
  }) {
    const legacyParts = fixture.legacyHistoryAndCurrent(input.legacy.user);
    const lightHistory = input.lightRound.request?.history ?? [];
    const lightCurrent = input.lightRound.request?.current_message ?? null;
    const legacyMeasure = fixture.measureLogicalFixed({
      instructions: input.legacy.instructions,
      user: input.legacy.user,
      history: legacyParts.history,
      current_message: legacyParts.current_message,
    });
    const lightMeasure = fixture.measureLogicalFixed({
      instructions: input.lightRound.instructions,
      user: input.lightRound.user,
      history: lightHistory,
      current_message: lightCurrent,
    });
    const reduction =
      legacyMeasure.fixed_utf8 === 0
        ? 0
        : ((legacyMeasure.fixed_utf8 - lightMeasure.fixed_utf8) /
            legacyMeasure.fixed_utf8) *
          100;
    const row = {
      scene: input.scene,
      legacy_instructions_utf8: legacyMeasure.instructions_utf8,
      light_instructions_utf8: lightMeasure.instructions_utf8,
      legacy_user_utf8: legacyMeasure.user_utf8,
      light_user_utf8: lightMeasure.user_utf8,
      legacy_history_utf8: legacyMeasure.history_utf8,
      light_history_utf8: lightMeasure.history_utf8,
      legacy_fixed_utf8: legacyMeasure.fixed_utf8,
      light_fixed_utf8: lightMeasure.fixed_utf8,
      fixed_reduction_percent: Number(reduction.toFixed(2)),
      legacy_request_body_utf8: fixture.utf8Bytes(
        JSON.stringify(input.legacy.request_body ?? {}),
      ),
      light_request_body_utf8: fixture.utf8Bytes(
        JSON.stringify(input.lightRound.request_body ?? {}),
      ),
      legacy_synthetic_output_utf8: fixture.utf8Bytes(input.legacy.synthetic_content),
      light_synthetic_output_utf8: fixture.utf8Bytes(
        input.lightRound.synthetic_content,
      ),
      model_substitute_count: input.lightRound.call_count,
      eligible_need_count: input.lightRound.eligible_need_count,
      authorization_result: input.lightRound.authorization_result,
      legacy_logical_utf8: legacyMeasure.logical_utf8,
      light_logical_utf8: lightMeasure.logical_utf8,
    };
    volumeRows.push(row);
    return row;
  }

  function assertSameSeed(
    left: unknown,
    right: unknown,
    label: string,
  ) {
    assert.equal(JSON.stringify(left), JSON.stringify(right), `${label}_seed_mismatch`);
  }

  const marcusSeed = fixture.firstTurnSession({
    sessionId: "sess_r3a_marcus",
    statement: fixture.MARCUS_PUBLIC_FIRST,
    sourceTurnId: "turn_marcus_r1",
    locale: "en",
  });
  const marcusClones = fixture.cloneAndAssertSameSeed(marcusSeed);
  assertSameSeed(marcusClones.left, marcusClones.right, "marcus");

  const marcusLegacy = await fixture.captureLegacyFirstTurn({
    label: "marcus_legacy",
    statement: fixture.MARCUS_PUBLIC_FIRST,
    locale: "en",
    sessionId: "sess_r3a_marcus",
    sourceTurnId: "turn_marcus_r1",
    session: marcusClones.left,
  });
  const marcusLight = await fixture.captureLightFirstTurn({
    label: "marcus_light",
    statement: fixture.MARCUS_PUBLIC_FIRST,
    locale: "en",
    sessionId: "sess_r3a_marcus",
    sourceTurnId: "turn_marcus_r1",
    session: marcusClones.right,
  });
  await attachBodies(marcusLegacy, marcusLight, "sess_r3a_marcus");

  await check("marcus_english_first_keeps_public_text_and_separates_offer_from_unconfirmed_promotion", () => {
    assert.equal(marcusLight.constructor_error, null, String(marcusLight.constructor_error));
    assert.ok(marcusLight.request);
    assert.equal(marcusLight.request.current_message.text, fixture.MARCUS_PUBLIC_FIRST);
    assert.equal(
      marcusLight.request.current_message.text.includes(
        "I received a job offer from a technology startup in Austin, Texas",
      ),
      true,
    );
    assert.equal(
      marcusLight.request.current_message.text.includes(
        "nothing has been formally confirmed",
      ),
      true,
    );
    assert.equal(marcusLight.request.init_only, true);
    assertNoHeavyPayload(marcusLight.user);
    const blob = JSON.stringify({
      request: marcusLight.request,
      output: marcusLight.light_output,
      session: marcusLight.session?.decision_context ?? null,
    });
    assert.equal(blob.includes("hidden"), false);
    const facts = marcusLight.session?.decision_context?.reality_facts ?? [];
    const offerFacts = facts.filter((f) => /job offer/i.test(f.statement));
    const promoFacts = facts.filter((f) => /Director|2027/i.test(f.statement));
    if (offerFacts.length && promoFacts.length) {
      assert.notEqual(offerFacts[0]?.fact_id, promoFacts[0]?.fact_id);
    }
  });

  await check("marcus_two_legal_autonomous_need_choices", async () => {
    const first = await fixture.captureLightFirstTurn({
      label: "marcus_choice_a",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3a_marcus_a",
      sourceTurnId: "turn_marcus_a",
      askMode: "ask",
    });
    const second = await fixture.captureLightFirstTurn({
      label: "marcus_choice_b",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3a_marcus_b",
      sourceTurnId: "turn_marcus_b",
      askMode: "ask",
      useSecondEligible: true,
    });
    assert.equal(first.constructor_error, null, String(first.constructor_error));
    assert.equal(second.constructor_error, null, String(second.constructor_error));
    assert.ok(first.selected_need_id);
    assert.ok(second.selected_need_id);
    assert.ok(first.eligible_need_count >= 2);
    assert.notEqual(first.selected_need_id, second.selected_need_id);
  });

  const zhSeed = fixture.firstTurnSession({
    sessionId: "sess_r3a_zh_short",
    statement: fixture.ZH_SHORT_FIRST,
    sourceTurnId: "turn_zh_short",
    locale: "zh",
  });
  const zhClones = fixture.cloneAndAssertSameSeed(zhSeed);
  assertSameSeed(zhClones.left, zhClones.right, "zh_short");
  const zhLegacy = await fixture.captureLegacyFirstTurn({
    label: "zh_short_legacy",
    statement: fixture.ZH_SHORT_FIRST,
    locale: "zh",
    sessionId: "sess_r3a_zh_short",
    sourceTurnId: "turn_zh_short",
    session: zhClones.left,
    askMode: "ask",
  });
  const zhLight = await fixture.captureLightFirstTurn({
    label: "zh_short_light",
    statement: fixture.ZH_SHORT_FIRST,
    locale: "zh",
    sessionId: "sess_r3a_zh_short",
    sourceTurnId: "turn_zh_short",
    session: zhClones.right,
    askMode: "ask",
  });
  await attachBodies(zhLegacy, zhLight, "sess_r3a_zh_short");

  await check("zh_short_first_selects_investigable_direction", () => {
    assert.equal(zhLight.constructor_error, null, String(zhLight.constructor_error));
    assert.ok(zhLight.request);
    assert.equal(zhLight.request.current_message.text, fixture.ZH_SHORT_FIRST);
    assert.ok(zhLight.eligible_need_count > 5);
    assert.ok(zhLight.selected_need_id);
    const row = zhLight.request.inquiry.catalog.find(
      (item) => item.need_id === zhLight.selected_need_id,
    );
    assert.equal(row?.formal_selection_eligible, true);
  });

  const s2Seed = fixture.firstTurnSession({
    sessionId: "sess_r3a_s2",
    statement: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
    sourceTurnId: "turn_s2",
    locale: "zh",
  });
  const s2Clones = fixture.cloneAndAssertSameSeed(s2Seed);
  assertSameSeed(s2Clones.left, s2Clones.right, "s2");
  const s2Legacy = await fixture.captureLegacyFirstTurn({
    label: "s2_legacy",
    statement: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
    locale: "zh",
    sessionId: "sess_r3a_s2",
    sourceTurnId: "turn_s2",
    session: s2Clones.left,
  });
  const s2Light = await fixture.captureLightFirstTurn({
    label: "s2_light",
    statement: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
    locale: "zh",
    sessionId: "sess_r3a_s2",
    sourceTurnId: "turn_s2",
    session: s2Clones.right,
  });
  await attachBodies(s2Legacy, s2Light, "sess_r3a_s2");

  await check("zh_complex_s2_keeps_goals_and_constraints_in_original_text", () => {
    assert.equal(s2Light.constructor_error, null, String(s2Light.constructor_error));
    assert.ok(s2Light.request);
    assert.equal(
      s2Light.request.current_message.text,
      fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
    );
    assert.equal(s2Light.request.current_message.text.includes("房贷"), true);
    assert.equal(s2Light.request.current_message.text.includes("伴侣暂时无法换城市"), true);
    assert.equal(s2Light.request.current_message.text.includes("风险更低"), true);
    assertNoHeavyPayload(s2Light.user);
  });

  await check("volume_first_and_ordinary_fixed_reduction_at_least_60", async () => {
    const marcusRow = recordVolume({
      scene: "marcus_en_first",
      legacy: marcusLegacy,
      lightRound: marcusLight,
    });
    const zhRow = recordVolume({
      scene: "zh_short_first",
      legacy: zhLegacy,
      lightRound: zhLight,
    });
    const s2Row = recordVolume({
      scene: "zh_s2_first",
      legacy: s2Legacy,
      lightRound: s2Light,
    });
    assert.equal(marcusLegacy.constructor_error, null, String(marcusLegacy.constructor_error));
    assert.equal(zhLegacy.constructor_error, null, String(zhLegacy.constructor_error));
    assert.equal(s2Legacy.constructor_error, null, String(s2Legacy.constructor_error));
    const sameSource = [
      { scene: "marcus_en_first", legacy: marcusLegacy, lightRound: marcusLight, sessionId: "sess_r3a_marcus", turnId: "turn_marcus_r1" },
      { scene: "zh_short_first", legacy: zhLegacy, lightRound: zhLight, sessionId: "sess_r3a_zh_short", turnId: "turn_zh_short" },
      { scene: "zh_s2_first", legacy: s2Legacy, lightRound: s2Light, sessionId: "sess_r3a_s2", turnId: "turn_s2" },
    ];
    for (const row of [marcusRow, zhRow, s2Row]) {
      assert.ok(
        Number(row.fixed_reduction_percent) >= 60,
        `${row.scene}_fixed_reduction:${row.fixed_reduction_percent}`,
      );
      assert.equal(row.model_substitute_count, 1);
      assert.ok(Number(row.legacy_synthetic_output_utf8) > 0, `${row.scene}_legacy_output`);
      assert.ok(Number(row.light_synthetic_output_utf8) > 0, `${row.scene}_light_output`);
      assert.ok(Number(row.legacy_request_body_utf8) > 0, `${row.scene}_legacy_body`);
      assert.ok(Number(row.light_request_body_utf8) > 0, `${row.scene}_light_body`);
    }
    for (const item of sameSource) {
      assert.equal(item.legacy.session?.session_id, item.sessionId);
      assert.equal(item.lightRound.session?.session_id, item.sessionId);
      assert.equal(item.legacy.statement, item.lightRound.statement);
      assert.equal(item.legacy.request_body?.session_id, item.sessionId);
      assert.equal(item.lightRound.request_body?.session_id, item.sessionId);
      assert.equal(item.legacy.request_body?.model, fixture.LUNA_PRO_HIGH_BODY.model);
      assert.equal(item.lightRound.request_body?.model, fixture.LUNA_PRO_HIGH_BODY.model);
      assert.notEqual(item.legacy.synthetic_content, item.lightRound.synthetic_content);
      const legacyCurrent = fixture.legacyHistoryAndCurrent(item.legacy.user)
        .current_message as { text?: string } | null;
      assert.equal(legacyCurrent?.text, item.legacy.statement);
      assert.equal(item.lightRound.request?.current_message.text, item.lightRound.statement);
      assert.equal(item.lightRound.request?.current_message.id, item.turnId);
    }
  });

  await check("eligible_need_set_matches_formal_authorization_set", () => {
    assert.ok(zhLight.request);
    assert.ok(zhLight.session);
    const catalogEligible = zhLight.request.inquiry.catalog
      .filter((row) => row.formal_selection_eligible)
      .map((row) => row.need_id)
      .sort();
    const codeEligible = REPORT_INFORMATION_NEEDS.filter((need) =>
      evaluatePrimaryNeedStructuralEligibility({
        need_id: need.need_id,
        blueprint: zhLight.session?.decision_blueprint,
        dc: zhLight.session?.decision_context,
      }).eligible,
    )
      .map((need) => need.need_id)
      .sort();
    assert.deepEqual(catalogEligible, codeEligible);
    for (const needId of catalogEligible) {
      const resolved = resolvePrimarySelectedNeed({
        selected_need_id: needId,
        assessment: [],
        blueprint: zhLight.session?.decision_blueprint,
        dc: zhLight.session?.decision_context,
      });
      assert.equal(resolved.ok, true, needId);
    }
    const neverInCatalog = zhLight.request.inquiry.catalog.filter((row) =>
      neverNeeds.some((need) => need.need_id === row.need_id),
    );
    assert.equal(neverInCatalog.length, 0);
    assert.ok(catalogEligible.length > 5);
  });

  await check("text_ref_restore_roundtrip", () => {
    assert.ok(marcusLight.request);
    const restoredCurrent = light.restoreLightInterviewText(marcusLight.request, {
      ref: "current_message.text",
    });
    assert.equal(restoredCurrent, fixture.MARCUS_PUBLIC_FIRST);
    for (const item of marcusLight.request.evidence) {
      const restored = light.restoreLightInterviewText(
        marcusLight.request,
        item.text_or_ref,
      );
      assert.equal(typeof restored, "string");
      assert.ok((restored ?? "").length > 0);
    }
  });

  const ordinaryBase = await fixture.buildAnswerSession({
    sessionId: "sess_r3a_ordinary",
    locale: "zh",
    originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
    lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
  });
  const ordinaryClones = fixture.cloneAndAssertSameSeed(ordinaryBase);
  assertSameSeed(ordinaryClones.left, ordinaryClones.right, "ordinary");
  const ordinaryStatement = "硬限制是当前审查窗口，不能拖过这个月。";

  const ordinaryLegacy = await fixture.captureLegacyOrdinary({
    label: "ordinary_legacy",
    session: ordinaryClones.left,
    statement: ordinaryStatement,
    sourceTurnId: "turn_ordinary",
    locale: "zh",
    askMode: "ask",
    extractConstraint: true,
  });
  const ordinaryLight = await fixture.captureLightOrdinary({
    label: "ordinary_light",
    session: ordinaryClones.right,
    statement: ordinaryStatement,
    sourceTurnId: "turn_ordinary",
    locale: "zh",
    askMode: "ask",
    extractConstraint: true,
  });
  await attachBodies(ordinaryLegacy, ordinaryLight, "sess_r3a_ordinary");

  await check("ordinary_collecting_writes_constraint_and_can_ask", () => {
    assert.equal(ordinaryLight.constructor_error, null, String(ordinaryLight.constructor_error));
    assert.equal(ordinaryLight.call_count, 1);
    assert.ok(ordinaryLight.request);
    assert.equal(ordinaryLight.request.current_message.text, ordinaryStatement);
    assert.ok((ordinaryLight.session?.decision_context?.constraints ?? []).length >= 1);
    const written = (ordinaryLight.session?.decision_context?.constraints ?? []).find(
      (row) => row.source_turn_id === "turn_ordinary",
    );
    assert.ok(written);
    assert.equal(written?.user_confirmed, false);
    assert.ok((written?.statement.length ?? 0) <= 500);
  });

  await check("ordinary_volume_reduction", () => {
    const row = recordVolume({
      scene: "zh_ordinary_collecting",
      legacy: ordinaryLegacy,
      lightRound: ordinaryLight,
    });
    assert.equal(ordinaryLegacy.constructor_error, null, String(ordinaryLegacy.constructor_error));
    assert.ok(Number(row.fixed_reduction_percent) >= 60, `ordinary_fixed_reduction:${row.fixed_reduction_percent}`);
    assert.equal(ordinaryLight.call_count, 1);
    assert.ok(Number(row.legacy_synthetic_output_utf8) > 0);
    assert.ok(Number(row.light_synthetic_output_utf8) > 0);
    assert.ok(Number(row.legacy_request_body_utf8) > 0);
    assert.ok(Number(row.light_request_body_utf8) > 0);
    assert.equal(ordinaryLegacy.session?.session_id, "sess_r3a_ordinary");
    assert.equal(ordinaryLight.session?.session_id, "sess_r3a_ordinary");
    assert.equal(ordinaryLegacy.request_body?.session_id, "sess_r3a_ordinary");
    assert.equal(ordinaryLight.request_body?.session_id, "sess_r3a_ordinary");
    assert.notEqual(ordinaryLegacy.synthetic_content, ordinaryLight.synthetic_content);
    const ordinaryCurrent = fixture.legacyHistoryAndCurrent(ordinaryLegacy.user)
      .current_message as { text?: string } | null;
    assert.equal(ordinaryCurrent?.text, ordinaryStatement);
    assert.equal(ordinaryLight.request?.current_message.text, ordinaryStatement);
    assert.equal(ordinaryLight.request?.current_message.id, "turn_ordinary");
  });

  await check("consecutive_two_rounds_identity_loop", async () => {
    await fixture.setDi21DateClock(fixture.DI21_SYNTH_NOW_R1);
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3a_consec",
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const r1 = await fixture.captureLightOrdinary({
      label: "consec_r1",
      session: start,
      statement: "硬限制是当前审查窗口。",
      sourceTurnId: "turn_consec_r1",
      locale: "zh",
      askMode: "ask",
      extractConstraint: true,
      preferredNeedId: fixture.DI21_NEED_ON_TABLE,
      selectedNeedId: fixture.DI21_NEED_ON_TABLE,
      formalQuestion: fixture.CONSEC_R1_FORMAL_QUESTION,
      now: fixture.DI21_SYNTH_NOW_R1,
    });
    assert.equal(r1.constructor_error, null, String(r1.constructor_error));
    assert.equal(r1.authorization_result, "authorized");
    assert.ok(r1.session && r1.plan);
    assert.equal(r1.plan.question_text, fixture.CONSEC_R1_FORMAL_QUESTION);
    assert.deepEqual(r1.plan.need_ids ?? [], [fixture.DI21_NEED_ON_TABLE]);
    assert.equal((r1.plan.fact_role_codes ?? []).includes(fixture.DI21_OPTION_ROLE), true);
    const attached = await fixture.attachAuthorizedOrdinarySend({
      session: r1.session,
      plan: r1.plan,
      turnId: "turn_consec_r1",
      assistantTurnId: "asst_consec_r1",
      locale: "zh",
      now: fixture.DI21_SYNTH_NOW_R1,
    });
    assert.equal(attached.attached, true, attached.block_reason);
    const attachedPlanId =
      attached.session.decision_understanding?.last_sent_question?.plan_id ?? null;
    assert.equal(attachedPlanId, r1.plan.plan_id);
    await fixture.setDi21DateClock(fixture.DI21_SYNTH_NOW_R2);
    const r2 = await fixture.captureLightOrdinary({
      label: "consec_r2",
      session: attached.session,
      statement: fixture.CONSEC_R2_OPTION_ANSWER,
      sourceTurnId: "turn_consec_r2",
      locale: "zh",
      askMode: "ask",
      extractOption: true,
      now: fixture.DI21_SYNTH_NOW_R2,
    });
    assert.equal(r2.constructor_error, null, String(r2.constructor_error));
    assert.ok(r2.request?.last_question);
    assert.equal(r2.request.last_question.plan_id, attachedPlanId);
    assert.deepEqual(r2.request.last_question.need_ids, r1.plan.need_ids ?? []);
    assert.deepEqual(r2.request.last_question.dir_ids, r1.plan.dir_ids);
    assert.deepEqual(r2.request.last_question.role_codes, r1.plan.fact_role_codes ?? []);
    assert.equal(r2.request.last_question.text, r1.plan.question_text);
    assert.ok(r2.answer_source);
    assert.equal(r2.answer_source.sent_question_id, attachedPlanId);
    assert.deepEqual(
      r2.answer_source.authorized_need_ids ?? [],
      r1.plan.need_ids ?? [],
    );
    assert.equal(
      (r2.answer_source.authorized_role_codes ?? []).includes(fixture.DI21_OPTION_ROLE),
      true,
    );
    assert.equal(
      (r2.answer_source.authorized_dir_ids ?? []).includes("DIR-OPT-ON-TABLE"),
      true,
    );
    assert.equal(r2.answer_source.raw_user_statement, fixture.CONSEC_R2_OPTION_ANSWER);
    const written = (r2.session?.decision_context?.reality_facts ?? []).find(
      (row) => row.source_turn_id === "turn_consec_r2",
    );
    assert.ok(written);
    assert.equal(written?.statement, fixture.CONSEC_R2_OPTION_ANSWER);
    assert.equal((written?.fact_roles ?? []).includes("option"), true);
    assert.equal((written?.related_dir_ids ?? []).includes("DIR-OPT-ON-TABLE"), true);
    assert.equal(written?.source_turn_id, "turn_consec_r2");
    assert.equal(written?.user_confirmed, false);
    const lightChanges = (
      r2.light_output as { answer?: { changes?: Array<{ source_quote?: string }> } } | null
    )?.answer?.changes;
    assert.equal(lightChanges?.[0]?.source_quote, fixture.CONSEC_R2_OPTION_ANSWER);
    const optionWrite = (r2.answer_source.interpretation?.writes ?? []).find(
      (row) => row.fact_role === "option" && row.dir_id === "DIR-OPT-ON-TABLE",
    );
    assert.ok(optionWrite);
    assert.equal(
      optionWrite?.locators.some(
        (row) => row.source_quote === fixture.CONSEC_R2_OPTION_ANSWER,
      ),
      true,
    );
    const tampered = cloneJson(r2.request.last_question);
    tampered.need_ids = ["need:dc:DIR-DEF-QUESTION"];
    tampered.plan_id = "qp_tampered";
    assert.notEqual(tampered.plan_id, r2.answer_source.sent_question_id);
    assert.notDeepEqual(tampered.need_ids, r2.answer_source.authorized_need_ids ?? []);

    const unauthorized = await fixture.captureLightOrdinary({
      label: "consec_r2_unauthorized_constraint",
      session: fixture.cloneSession(attached.session),
      statement: fixture.CONSEC_R2_UNAUTHORIZED_CONSTRAINT,
      sourceTurnId: "turn_consec_r2_unauth",
      locale: "zh",
      askMode: "ask",
      extractConstraint: true,
      now: fixture.DI21_SYNTH_NOW_R2,
    });
    assert.equal(
      unauthorized.constructor_error,
      null,
      String(unauthorized.constructor_error),
    );
    const unauthSource = unauthorized.answer_source;
    const rejectionReasons = [
      ...(unauthSource?.interpretation?.rejections ?? []).map((row) => row.reason),
      ...(unauthSource?.interpretation?.unresolved ?? []).map((row) => row.reason),
    ];
    assert.equal(rejectionReasons.includes("unauthorized_role_code"), true);
    assert.equal(
      (unauthorized.session?.decision_context?.constraints ?? []).some(
        (row) => row.source_turn_id === "turn_consec_r2_unauth",
      ),
      false,
    );
    assert.equal(
      (unauthorized.session?.decision_context?.reality_facts ?? []).some(
        (row) =>
          row.source_turn_id === "turn_consec_r2_unauth" &&
          (row.fact_roles ?? []).includes("hard_constraint"),
      ),
      false,
    );
    await fixture.setDi21DateClock(fixture.DI21_SYNTH_NOW);
  });

  await check("same_text_different_facts_keep_independent_ids", async () => {
    const shared = "The review window is still open.";
    const session = await fixture.buildAnswerSession({
      sessionId: "sess_r3a_same_text",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
      facts: [
        {
          fact_id: "fact_same_a",
          statement: shared,
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_same_a",
          user_confirmed: false,
          fact_roles: ["status_quo"],
          related_dir_ids: ["DIR-STATUS-QUO"],
        },
        {
          fact_id: "fact_same_b",
          statement: shared,
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_same_b",
          user_confirmed: false,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
        },
      ],
    });
    const understanding = await fixture.buildUnderstandingFromSession(session);
    const built = light.buildLightInterviewRequest({
      session,
      understanding,
      locale: "en",
      init_only: false,
      current_message: { id: "turn_now", text: "Please continue." },
    });
    assert.equal(built.ok, true);
    if (!built.ok) return;
    const a = built.request.evidence.find((row) => row.id === "fact_same_a");
    const b = built.request.evidence.find((row) => row.id === "fact_same_b");
    assert.ok(a && b);
    assert.notEqual(a.id, b.id);
    assert.deepEqual(a.roles, ["status_quo"]);
    assert.deepEqual(b.roles, ["option"]);
    assert.equal(a.source_turn_id, "turn_same_a");
    assert.equal(b.source_turn_id, "turn_same_b");
    assert.equal(
      light.restoreLightInterviewText(built.request, a.text_or_ref),
      shared,
    );
    assert.equal(
      light.restoreLightInterviewText(built.request, b.text_or_ref),
      shared,
    );
  });

  async function assertWholeQuestionBoundary(input: {
    label: string;
    classification: "unknown" | "declined";
    protectionKind: "valid_unknown" | "valid_declined";
    statement: string;
    sessionId: string;
    sourceTurnId: string;
  }) {
    const start = await fixture.buildAnswerSession({
      sessionId: input.sessionId,
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
      facts: [
        {
          fact_id: "fact_r3a_status",
          statement: "I currently manage product operations.",
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_r3a_status",
          user_confirmed: false,
          fact_roles: ["status_quo"],
          related_dir_ids: ["DIR-STATUS-QUO"],
        },
      ],
      constraints: [],
    });
    const beforeFacts = cloneJson(start.decision_context?.reality_facts ?? []);
    const beforeConstraints = cloneJson(start.decision_context?.constraints ?? []);
    const authorizedRoles =
      start.decision_understanding?.last_sent_question?.fact_role_codes ?? [];
    const authorizedDirs =
      start.decision_understanding?.last_sent_question?.dir_ids ?? [];
    const round = await fixture.captureLightOrdinary({
      label: input.label,
      session: start,
      statement: input.statement,
      sourceTurnId: input.sourceTurnId,
      locale: "en",
      askMode: "ask",
      classification: input.classification,
      protectionKind: input.protectionKind,
    });
    assert.equal(round.constructor_error, null, String(round.constructor_error));
    const afterFacts = round.session?.decision_context?.reality_facts ?? [];
    const afterConstraints = round.session?.decision_context?.constraints ?? [];
    for (const oldFact of beforeFacts) {
      const kept = afterFacts.find((row) => row.fact_id === oldFact.fact_id);
      assert.ok(kept, `${input.label}_old_fact_missing:${oldFact.fact_id}`);
      assert.deepEqual(kept, oldFact);
    }
    assert.equal(afterConstraints.length, beforeConstraints.length);
    assert.deepEqual(afterConstraints, beforeConstraints);
    const beforeIds = new Set(beforeFacts.map((row) => row.fact_id));
    const added = afterFacts.filter((row) => !beforeIds.has(row.fact_id));
    assert.ok(added.length >= 1, `${input.label}_missing_status_marker`);
    const addedIds = added.map((row) => row.fact_id);
    assert.equal(new Set(addedIds).size, addedIds.length);
    for (const fact of added) {
      assert.equal(fact.source_turn_id, input.sourceTurnId);
      assert.equal(fact.status, input.classification);
      assert.equal(fact.verification_level, "none");
      assert.equal(fact.user_confirmed, false);
      assert.equal(fact.statement, input.statement);
      for (const role of fact.fact_roles ?? []) {
        assert.equal(
          authorizedRoles.some((code) => code.endsWith(`/role/${role}`)),
          true,
          `${input.label}_role:${role}`,
        );
      }
      for (const dirId of fact.related_dir_ids ?? []) {
        assert.equal(authorizedDirs.includes(dirId), true, `${input.label}_dir:${dirId}`);
      }
    }
    const changes = (
      round.light_output as { answer?: { classification?: string; changes?: unknown[] } } | null
    )?.answer;
    assert.equal(changes?.classification, input.classification);
    assert.deepEqual(changes?.changes ?? null, []);
    assert.equal(
      added.some(
        (fact) => fact.status === "unverified" || fact.status === "confirmed",
      ),
      false,
    );
    const assessments =
      round.session?.decision_understanding?.report_need_assessment?.items ?? [];
    assert.equal(
      assessments.some((row) => row.status === "already_sufficient"),
      false,
    );
    assert.equal(
      (
        round.session?.decision_understanding?.investigation_path
          ?.already_sufficient_need_ids ?? []
      ).length,
      0,
    );
    assert.ok(round.session?.decision_context);
    const page07 = page07Active(round.session!);
    const coverage = computeReportSectionCoverage({
      dc: round.session!.decision_context!,
      blueprint: round.session!.decision_blueprint,
      now: fixture.DI21_SYNTH_NOW,
      model_report_need_assessment:
        round.session!.decision_understanding?.report_need_assessment ?? null,
    });
    const constraintNeed = reportInformationNeedById(fixture.DI21_NEED_CONSTRAINTS);
    assert.ok(constraintNeed);
    const constraintResolution = resolveReportNeed(
      constraintNeed!,
      round.session!.decision_context!,
      round.session!.decision_blueprint,
      page07,
      round.session!.decision_understanding?.report_need_assessment ?? null,
    );
    assert.equal(constraintResolution, "boundary_unknown_declined");
    assert.equal(
      needActivelyBlocking(constraintNeed!, constraintResolution, page07),
      constraintNeed!.missing_behavior === "keep_blocking_after_boundary",
    );
    for (const need of REPORT_INFORMATION_NEEDS) {
      const resolution = resolveReportNeed(
        need,
        round.session!.decision_context!,
        round.session!.decision_blueprint,
        page07,
        round.session!.decision_understanding?.report_need_assessment ?? null,
      );
      const blocking = needActivelyBlocking(need, resolution, page07);
      if (resolution === "boundary_unknown_declined") {
        assert.equal(
          blocking,
          need.missing_behavior === "keep_blocking_after_boundary",
          `${need.need_id}_boundary_blocking`,
        );
      }
      const covered = coverage.items.filter((item) =>
        (item.need_ids ?? []).includes(need.need_id),
      );
      for (const item of covered) {
        if (item.resolution === "boundary_unknown_declined") {
          assert.equal(
            needActivelyBlocking(need, "boundary_unknown_declined", page07),
            need.missing_behavior === "keep_blocking_after_boundary",
          );
        }
      }
    }
  }

  await check("unknown_writes_authorized_boundary_markers_without_known_facts", async () => {
    await assertWholeQuestionBoundary({
      label: "unknown",
      classification: "unknown",
      protectionKind: "valid_unknown",
      statement: fixture.UNKNOWN_WHOLE_QUESTION_ANSWER,
      sessionId: "sess_r3a_unknown",
      sourceTurnId: "turn_unknown",
    });
  });

  await check("declined_writes_authorized_boundary_markers_without_known_facts", async () => {
    await assertWholeQuestionBoundary({
      label: "declined",
      classification: "declined",
      protectionKind: "valid_declined",
      statement: fixture.DECLINED_WHOLE_QUESTION_ANSWER,
      sessionId: "sess_r3a_declined",
      sourceTurnId: "turn_declined",
    });
  });

  await check("illegal_need_never_inactive_structural_rejected", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3a_illegal",
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const neverRound = await fixture.captureLightOrdinary({
      label: "illegal_never",
      session: fixture.cloneSession(start),
      statement: "硬限制是当前审查窗口。",
      sourceTurnId: "turn_illegal_never",
      locale: "zh",
      askMode: "illegal_never",
    });
    assert.ok(neverRound.constructor_error);
    assert.match(String(neverRound.constructor_error), /need_ask_policy_blocks|illegal|rejected/);
    const structural = await fixture.captureLightOrdinary({
      label: "illegal_structural",
      session: fixture.cloneSession(start),
      statement: "硬限制是当前审查窗口。",
      sourceTurnId: "turn_illegal_structural",
      locale: "zh",
      askMode: "structural_reject",
    });
    assert.ok(structural.constructor_error);
    const inactiveNeed = REPORT_INFORMATION_NEEDS.find((need) => {
      const elig = evaluatePrimaryNeedStructuralEligibility({
        need_id: need.need_id,
        blueprint: start.decision_blueprint,
        dc: start.decision_context,
      });
      return need.applicability === "page_07_topic_active" && !elig.eligible;
    });
    assert.ok(inactiveNeed);
    const understanding = await fixture.buildUnderstandingFromSession(start);
    const built = light.buildLightInterviewRequest({
      session: start,
      understanding,
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_inactive", text: "硬限制是当前审查窗口。" },
    });
    assert.equal(built.ok, true);
    if (!built.ok || !inactiveNeed) return;
    const parsed = light.parseLightInterviewOutput(
      {
        ...fixture.syntheticLightOutput({
          request: built.request,
          statement: "硬限制是当前审查窗口。",
          locale: "zh",
          askMode: "no_ask",
        }),
        next: {
          need_id: inactiveNeed.need_id,
          question: "眼下有哪些硬性约束绝对不能突破？",
          reason: "inactive need should be rejected",
        },
      },
      built.request,
      start,
    );
    assert.equal(parsed.ok, false);
  });

  await check("permission_must_ask_miss_forbidden_ask_and_legal_no_ask", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3a_perm",
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const miss = await fixture.captureLightOrdinary({
      label: "must_ask_miss",
      session: fixture.cloneSession(start),
      statement: "硬限制是当前审查窗口。",
      sourceTurnId: "turn_must_miss",
      locale: "zh",
      askMode: "must_ask_miss",
    });
    assert.equal(miss.authorized_question, null);
    const blocked = fixture.markBlockingDirsKnown(fixture.cloneSession(start));
    const noAsk = await fixture.captureLightOrdinary({
      label: "legal_no_ask",
      session: blocked,
      statement: "这些我都已经说清楚了。",
      sourceTurnId: "turn_legal_no_ask",
      locale: "zh",
      askMode: "no_ask",
    });
    if (noAsk.request && noAsk.request.inquiry.can_ask === false) {
      const forbidden = light.parseLightInterviewOutput(
        {
          ...fixture.syntheticLightOutput({
            request: noAsk.request,
            statement: "这些我都已经说清楚了。",
            locale: "zh",
            askMode: "no_ask",
          }),
          next: {
            need_id: fixture.DI21_NEED_CONSTRAINTS,
            question: "眼下有哪些硬性约束绝对不能突破？",
            reason: "should be rejected when asking is closed",
          },
        },
        noAsk.request,
        noAsk.session ?? blocked,
      );
      assert.equal(forbidden.ok, false);
    }
    if (noAsk.request?.inquiry.must_ask === false && noAsk.request.inquiry.can_ask) {
      assert.equal(noAsk.authorized_question, null);
    }
  });

  await check("length_500_501_2000_keep_original_and_follow_write_contract", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3a_len",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
    });
    const shortQuote = "constraint-window-";
    for (const length of [500, 501, 2000]) {
      const statement = fixture.padToUtf16(length, "constraint-window-");
      const sourceTurnId = `turn_len_write_${length}`;
      const understanding = await fixture.buildUnderstandingFromSession(start);
      const inbound = fixture.appendUserAuthoredMessage(start, {
        statement,
        sourceTurnId: `turn_len_${length}`,
      });
      const built = light.buildLightInterviewRequest({
        session: inbound,
        understanding,
        locale: "en",
        init_only: false,
        current_message: { id: `turn_len_${length}`, text: statement },
      });
      assert.equal(built.ok, true, `len_${length}_build`);
      if (!built.ok) throw new Error(`len_${length}_build_failed`);
      assert.equal(built.request.current_message.text, statement);
      assert.equal(built.request.current_message.text.length, length);
      const round = await fixture.captureLightOrdinary({
        label: `len_${length}`,
        session: fixture.cloneSession(start),
        statement,
        sourceTurnId,
        locale: "en",
        askMode: "ask",
        extractConstraint: true,
        extractQuote: length === 500 ? statement : shortQuote,
      });
      assert.equal(round.constructor_error, null, String(round.constructor_error));
      assert.ok(round.request);
      assert.equal(round.request.current_message.text, statement);
      assert.equal(round.request.current_message.text.length, length);
      const changes = (
        round.light_output as {
          answer?: { changes?: Array<{ source_quote?: string }> };
        } | null
      )?.answer?.changes;
      assert.ok(Array.isArray(changes) && changes.length >= 1, `len_${length}_extract_attempt`);
      assert.equal(
        changes[0]?.source_quote,
        length === 500 ? statement : shortQuote,
      );
      const userMessage = (round.session?.messages ?? []).find(
        (row) => row.client_id === sourceTurnId,
      );
      assert.equal(userMessage?.content, statement);
      const writtenConstraints = (
        round.session?.decision_context?.constraints ?? []
      ).filter((row) => row.source_turn_id === sourceTurnId);
      const writtenFacts = (
        round.session?.decision_context?.reality_facts ?? []
      ).filter((row) => row.source_turn_id === sourceTurnId);
      if (length === 500) {
        assert.equal(writtenConstraints.length >= 1, true);
        assert.equal(writtenConstraints[0]?.statement, statement);
        assert.equal(writtenConstraints[0]?.statement.length, 500);
      } else {
        assert.equal(writtenConstraints.length, 0);
        assert.equal(
          writtenFacts.some((row) => row.statement.length <= 500 && row.statement !== statement),
          false,
        );
        assert.equal(
          writtenFacts.some((row) => row.statement === statement.slice(0, 500)),
          false,
        );
        const rejectionReasons = [
          ...(round.answer_source?.interpretation?.rejections ?? []).map(
            (row) => row.reason,
          ),
          ...(round.answer_source?.interpretation?.unresolved ?? []).map(
            (row) => row.reason,
          ),
        ];
        assert.equal(
          rejectionReasons.includes("source_statement_exceeds_fact_limit"),
          true,
          `len_${length}_write_rejected:${rejectionReasons.join(",")}`,
        );
      }
    }
  });

  await check("five_locales_share_structure_without_keyword_direction_choice", async () => {
    const keys = [
      "language",
      "init_only",
      "current_message",
      "history",
      "decision",
      "evidence",
      "last_question",
      "inquiry",
    ];
    const catalogs: string[][] = [];
    for (const locale of fixture.LIGHT_LOCALES) {
      const statement = fixture.MARCUS_PUBLIC_FIRST;
      const round = await fixture.captureLightFirstTurn({
        label: `locale_${locale}`,
        statement,
        locale,
        sessionId: `sess_r3a_locale_${locale}`,
        sourceTurnId: `turn_locale_${locale}`,
        askMode: "ask",
      });
      assert.equal(round.constructor_error, null, `${locale}:${round.constructor_error}`);
      assert.ok(round.request);
      assert.deepEqual(Object.keys(round.request), keys);
      catalogs.push(
        round.request.inquiry.catalog.map((row) => row.need_id),
      );
      assert.equal(
        JSON.stringify(round.request).includes("keyword"),
        false,
      );
    }
    for (let i = 1; i < catalogs.length; i += 1) {
      assert.deepEqual(catalogs[i], catalogs[0]);
    }
  });

  await check("dedicated_flows_return_unsupported_and_do_not_write_ordinary_facts", async () => {
    const base = await fixture.buildAnswerSession({
      sessionId: "sess_r3a_dedicated",
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const pendingControl = await fixture.buildPendingControlSession(base);
    const pendingAnswer = await fixture.buildPendingAnswerSession(base);
    const controlUnderstanding = await fixture.buildUnderstandingFromSession(pendingControl);
    const controlBuilt = light.buildLightInterviewRequest({
      session: pendingControl,
      understanding: controlUnderstanding,
      locale: "zh",
      init_only: false,
      current_message: {
        id: "turn_pending_control",
        text: "我想把调查重点改到搬家这件事上。",
      },
    });
    assert.equal(controlBuilt.ok, false);
    if (!controlBuilt.ok) {
      assert.equal(controlBuilt.status, "unsupported");
      assert.equal(controlBuilt.reason, "pending_control");
    }
    const answerUnderstanding = await fixture.buildUnderstandingFromSession(pendingAnswer);
    const answerBuilt = light.buildLightInterviewRequest({
      session: pendingAnswer,
      understanding: answerUnderstanding,
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_pending_answer", text: "我目前仍在职。" },
    });
    assert.equal(answerBuilt.ok, false);
    if (!answerBuilt.ok) {
      assert.equal(answerBuilt.status, "unsupported");
      assert.equal(answerBuilt.reason, "pending_answer");
    }
    const before = {
      facts: pendingControl.decision_context?.reality_facts.length ?? 0,
      constraints: pendingControl.decision_context?.constraints.length ?? 0,
    };
    const controlRound = await fixture.captureLightOrdinary({
      label: "pending_control",
      session: pendingControl,
      statement: "我想把调查重点改到搬家这件事上。",
      sourceTurnId: "turn_pending_control",
      locale: "zh",
    });
    if (controlRound.constructor_error) {
      assert.match(
        String(controlRound.constructor_error),
        /unsupported:pending_control|missing_light_request/,
      );
    }
    assert.equal(
      controlRound.session?.decision_context?.reality_facts.length ?? before.facts,
      before.facts,
    );
    const answerRound = await fixture.captureLightOrdinary({
      label: "pending_answer",
      session: pendingAnswer,
      statement: "我目前仍在职。",
      sourceTurnId: "turn_pending_answer",
      locale: "zh",
    });
    if (answerRound.constructor_error) {
      assert.match(
        String(answerRound.constructor_error),
        /unsupported:pending_answer|missing_light_request/,
      );
    }

    const understanding = await fixture.buildUnderstandingFromSession(base);
    const correctionBuilt = light.buildLightInterviewRequest({
      session: fixture.appendUserAuthoredMessage(base, {
        statement: "刚才说错了。",
        sourceTurnId: "turn_correction",
      }),
      understanding,
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_correction", text: "刚才说错了。" },
    });
    assert.equal(correctionBuilt.ok, true);
    if (!correctionBuilt.ok) return;
    const awaitingTarget = fixture.withAwaitingTargetControl(fixture.cloneSession(base));
    const awaitingUnderstanding = await fixture.buildUnderstandingFromSession(awaitingTarget);
    const awaitingBuilt = light.buildLightInterviewRequest({
      session: awaitingTarget,
      understanding: awaitingUnderstanding,
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_awaiting_target", text: "新目标还没写清楚。" },
    });
    assert.equal(awaitingBuilt.ok, false);
    if (!awaitingBuilt.ok) {
      assert.equal(awaitingBuilt.status, "unsupported");
      assert.equal(awaitingBuilt.reason, "pending_control");
    }
    const clarification = fixture.withOrdinaryClarificationControl(fixture.cloneSession(base));
    const clarificationUnderstanding = await fixture.buildUnderstandingFromSession(clarification);
    const clarificationBuilt = light.buildLightInterviewRequest({
      session: clarification,
      understanding: clarificationUnderstanding,
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_ordinary_clarification", text: "我还需要再确认一下。" },
    });
    assert.equal(clarificationBuilt.ok, false);
    if (!clarificationBuilt.ok) {
      assert.equal(clarificationBuilt.status, "unsupported");
      assert.equal(clarificationBuilt.reason, "pending_control");
    }
    const conflictSession = fixture.withConflictClarification(
      fixture.cloneSession(base),
      "conflict_r3a",
      ["fact_conflict_a", "fact_conflict_b"],
    );
    const conflictUnderstanding = await fixture.buildUnderstandingFromSession(conflictSession);
    const conflictBuilt = light.buildLightInterviewRequest({
      session: conflictSession,
      understanding: conflictUnderstanding,
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_conflict", text: "以第一句为准。" },
    });
    assert.equal(conflictBuilt.ok, false);
    if (!conflictBuilt.ok) {
      assert.equal(conflictBuilt.status, "unsupported");
      assert.equal(conflictBuilt.reason, "conflict_clarification");
    }
    const coexist = fixture.withCoexistingDedicatedFlows(fixture.cloneSession(base));
    const coexistUnderstanding = await fixture.buildUnderstandingFromSession(coexist);
    const coexistBuilt = light.buildLightInterviewRequest({
      session: coexist,
      understanding: coexistUnderstanding,
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_coexist", text: "这些都先停在专用流程。" },
    });
    assert.equal(coexistBuilt.ok, false);
    if (!coexistBuilt.ok) assert.equal(coexistBuilt.status, "unsupported");

    const ordinaryUnderstanding = await fixture.buildUnderstandingFromSession(base);
    const ordinaryBuilt = light.buildLightInterviewRequest({
      session: base,
      understanding: ordinaryUnderstanding,
      locale: "zh",
      init_only: false,
      current_message: { id: "turn_dedicated_parse", text: "硬限制是当前审查窗口。" },
    });
    assert.equal(ordinaryBuilt.ok, true);
    if (!ordinaryBuilt.ok) throw new Error("ordinary_built_required");
    const ordinaryOutput = fixture.syntheticLightOutput({
      request: ordinaryBuilt.request,
      statement: "硬限制是当前审查窗口。",
      locale: "zh",
      askMode: "no_ask",
    });
    for (const dedicated of [pendingControl, pendingAnswer, awaitingTarget, clarification, conflictSession, coexist]) {
      const parsedDedicated = light.parseLightInterviewOutput(
        ordinaryOutput,
        ordinaryBuilt.request,
        dedicated,
      );
      assert.equal(parsedDedicated.ok, false);
      if (!parsedDedicated.ok) assert.equal(parsedDedicated.status, "unsupported");
      const adaptedDedicated = light.adaptLightInterviewOutput({
        parsed: {
          answer: { classification: "clear_answer", changes: [] },
          understanding: "用户正在回答当前问题，专用流程仍未关闭。",
          next: null,
          reply: "这一轮不能按普通访谈继续。",
          suggestions: [
            { label: "A", value: "value-a-unique" },
            { label: "B", value: "value-b-unique" },
            { label: "C", value: "value-c-unique" },
          ],
          intake_protection: {
            kind: "valid_answer",
            evidence_summary: "dedicated flow still active",
          },
          need_opinions: [],
        },
        request: ordinaryBuilt.request,
        session: dedicated,
        understanding: ordinaryUnderstanding,
      });
      assert.equal(adaptedDedicated.ok, false);
      if (!adaptedDedicated.ok) assert.equal(adaptedDedicated.status, "unsupported");
    }

    const correction = light.parseLightInterviewOutput(
      {
        answer: { classification: "correction", changes: [] },
        understanding: "用户正在纠正先前陈述，但本阶段无法可靠绑定纠正目标。",
        next: null,
        reply: "我先停在这里，不会把这次纠正写成普通回答。",
        suggestions: [
          { label: "A", value: "value-a-unique" },
          { label: "B", value: "value-b-unique" },
          { label: "C", value: "value-c-unique" },
        ],
        intake_protection: {
          kind: "valid_correction",
          evidence_summary: "correction requested",
        },
        need_opinions: [],
      },
      correctionBuilt.request,
      base,
    );
    assert.equal(correction.ok, false);
    if (!correction.ok) assert.equal(correction.status, "unsupported");
  });

  await check("pfa_sentinel_and_chart_body_stay_out_of_light_request", async () => {
    const start = fixture.withPfaSentinel(
      fixture.firstTurnSession({
        sessionId: "sess_r3a_pfa",
        statement: fixture.MARCUS_PUBLIC_FIRST,
        sourceTurnId: "turn_pfa",
        locale: "en",
      }),
    );
    const withIntro = fixture.withLocalProfileIntroduction(start);
    const round = await fixture.captureLightFirstTurn({
      label: "pfa_sentinel",
      statement: fixture.MARCUS_PUBLIC_FIRST,
      locale: "en",
      sessionId: "sess_r3a_pfa",
      sourceTurnId: "turn_pfa",
      session: withIntro,
    });
    assert.equal(round.constructor_error, null, String(round.constructor_error));
    assert.ok(round.request);
    const json = JSON.stringify(round.request);
    assert.equal(json.includes(fixture.DI21_PFA_SENTINEL), false);
    assert.equal(json.includes("personal_profile"), false);
    assert.equal(json.includes("ziwei"), false);
    const pfaRow = round.request.history.find((row) => row.id === "pfa_sentinel_r3a");
    if (pfaRow) {
      assert.equal(pfaRow.text, "");
      assert.equal(pfaRow.source, "pfa_display_only");
    }
    const intro = round.request.history.find(
      (row) => row.id === "local_profile_intro_r3a",
    );
    assert.ok(intro);
    assert.equal(intro.source, "local_profile_introduction");
  });

  await check("legacy_vs_light_report_need_and_coverage_item_compare", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3a_compare",
      locale: "zh",
      originalQuestion: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
      lastQuestion: "眼下有哪些硬性约束绝对不能突破？",
    });
    const clones = fixture.cloneAndAssertSameSeed(start);
    assertSameSeed(clones.left, clones.right, "compare");
    const statement = "硬限制是当前审查窗口。";
    const sharedNeedId = await fixture.pickSharedFormalNeedId({
      session: clones.left,
      statement,
      sourceTurnId: "turn_compare",
      locale: "zh",
    });
    assert.ok(sharedNeedId);
    const legacyRound = await fixture.captureLegacyOrdinary({
      label: "compare_legacy",
      session: clones.left,
      statement,
      sourceTurnId: "turn_compare",
      locale: "zh",
      askMode: "ask",
      extractConstraint: true,
      preferredNeedId: sharedNeedId,
      selectedNeedId: sharedNeedId,
    });
    const lightRound = await fixture.captureLightOrdinary({
      label: "compare_light",
      session: clones.right,
      statement,
      sourceTurnId: "turn_compare",
      locale: "zh",
      askMode: "ask",
      extractConstraint: true,
      preferredNeedId: sharedNeedId,
      selectedNeedId: sharedNeedId,
    });
    assert.equal(legacyRound.constructor_error, null, String(legacyRound.constructor_error));
    assert.equal(lightRound.constructor_error, null, String(lightRound.constructor_error));
    assert.ok(legacyRound.session?.decision_context);
    assert.ok(lightRound.session?.decision_context);
    assert.notEqual(legacyRound.synthetic_content, lightRound.synthetic_content);
    assert.equal(legacyRound.authorization_result, lightRound.authorization_result);
    assert.equal(legacyRound.authorized_question, lightRound.authorized_question);
    assert.equal(legacyRound.selected_need_id, lightRound.selected_need_id);
    assert.equal(
      legacyRound.plan?.question_text ?? null,
      lightRound.plan?.question_text ?? null,
    );
    assert.deepEqual(legacyRound.plan?.need_ids ?? [], lightRound.plan?.need_ids ?? []);
    assert.deepEqual(
      legacyRound.plan?.fact_role_codes ?? [],
      lightRound.plan?.fact_role_codes ?? [],
    );
    assert.equal(legacyRound.response_text, lightRound.response_text);
    assert.deepEqual(legacyRound.suggested_replies, lightRound.suggested_replies);
    assert.equal(
      Array.isArray(legacyRound.suggested_replies)
        ? legacyRound.suggested_replies.length
        : 0,
      3,
    );
    const factProjection = (
      session: NonNullable<typeof legacyRound.session>,
    ) => ({
      facts: (session.decision_context?.reality_facts ?? []).map((fact) => ({
        fact_id: fact.fact_id,
        statement: fact.statement,
        status: fact.status,
        verification_level: fact.verification_level,
        user_confirmed: fact.user_confirmed,
        source_turn_id: fact.source_turn_id,
        roles: fact.fact_roles ?? [],
        related_dir_ids: fact.related_dir_ids ?? [],
      })),
      constraints: (session.decision_context?.constraints ?? []).map((row) => ({
        constraint_id: row.constraint_id,
        statement: row.statement,
        status: row.status,
        verification_level: row.verification_level,
        user_confirmed: row.user_confirmed,
        source_turn_id: row.source_turn_id,
        related_dir_ids: row.related_dir_ids ?? [],
      })),
    });
    assert.deepEqual(
      factProjection(lightRound.session!),
      factProjection(legacyRound.session!),
    );
    assert.equal(
      legacyRound.session!.decision_understanding?.budget.session_asked_count,
      lightRound.session!.decision_understanding?.budget.session_asked_count,
    );
    assert.deepEqual(
      cloneJson(legacyRound.session!.decision_understanding?.budget ?? null),
      cloneJson(lightRound.session!.decision_understanding?.budget ?? null),
    );
    const leftNeeds = needResolutions(legacyRound.session!);
    const rightNeeds = needResolutions(lightRound.session!);
    assert.equal(leftNeeds.length, 51);
    assert.equal(rightNeeds.length, 51);
    assert.deepEqual(rightNeeds, leftNeeds);
    const leftCoverage = computeReportSectionCoverage({
      dc: legacyRound.session!.decision_context!,
      blueprint: legacyRound.session!.decision_blueprint,
      now: fixture.DI21_SYNTH_NOW,
      model_report_need_assessment:
        legacyRound.session!.decision_understanding?.report_need_assessment ?? null,
    });
    const rightCoverage = computeReportSectionCoverage({
      dc: lightRound.session!.decision_context!,
      blueprint: lightRound.session!.decision_blueprint,
      now: fixture.DI21_SYNTH_NOW,
      model_report_need_assessment:
        lightRound.session!.decision_understanding?.report_need_assessment ?? null,
    });
    assert.deepEqual(
      {
        items: rightCoverage.items,
        missing_required_count: rightCoverage.missing_required_count,
        optional_missing_count: rightCoverage.optional_missing_count,
        delivery_ready: rightCoverage.delivery_ready,
        reasons: rightCoverage.reasons,
      },
      {
        items: leftCoverage.items,
        missing_required_count: leftCoverage.missing_required_count,
        optional_missing_count: leftCoverage.optional_missing_count,
        delivery_ready: leftCoverage.delivery_ready,
        reasons: leftCoverage.reasons,
      },
    );
    assert.deepEqual(
      cloneJson(legacyRound.session!.decision_understanding?.readiness ?? null),
      cloneJson(lightRound.session!.decision_understanding?.readiness ?? null),
    );
    assert.equal(
      legacyRound.session!.decision_understanding?.current_intake_layer ?? null,
      lightRound.session!.decision_understanding?.current_intake_layer ?? null,
    );
    const sourceProjection = (
      source: typeof legacyRound.answer_source,
    ) =>
      source
        ? {
            source_turn_id: source.source_turn_id,
            raw_user_statement: source.raw_user_statement,
            sent_question_id: source.sent_question_id,
            sent_question_text: source.sent_question_text,
            authorized_need_ids: source.authorized_need_ids ?? [],
            authorized_dir_ids: source.authorized_dir_ids ?? [],
            authorized_role_codes: source.authorized_role_codes ?? [],
            classification: source.interpretation?.classification ?? null,
            writes: (source.interpretation?.writes ?? []).map((row) => ({
              kind: row.kind,
              status: row.status,
              verification_level: row.verification_level,
              fact_role: row.fact_role,
              dir_id: row.dir_id,
              source_quotes: row.locators.map((locator) => locator.source_quote),
            })),
          }
        : null;
    assert.deepEqual(
      sourceProjection(lightRound.answer_source),
      sourceProjection(legacyRound.answer_source),
    );
  });

  await check("adapter_output_accepted_by_original_parser", () => {
    assert.ok(ordinaryLight.adapted);
    assert.ok(ordinaryLight.session);
    const parsed = parsePrimaryQaModelOutput(ordinaryLight.adapted, {
      legalCandidateIds: new Set(),
      readinessCanAsk: ordinaryLight.session.decision_understanding?.readiness.can_ask !== false,
      mustAsk: ordinaryLight.request?.inquiry.must_ask === true,
      ssotNeedIds: new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id)),
      candidateNeedIds: new Map(),
      session: ordinaryLight.session,
      codeLayer: ordinaryLight.session.decision_understanding?.current_intake_layer ?? null,
      init_only: false,
    });
    assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.reason);
  });

  await check("current_intake_layer_budget_and_coverage_state_preserved", () => {
    assert.ok(ordinaryLight.session?.decision_understanding);
    const u = ordinaryLight.session.decision_understanding;
    assert.ok(u.current_intake_layer);
    assert.equal(typeof u.budget.session_asked_count, "number");
    assert.ok(u.readiness);
    assert.ok(u.report_coverage);
    assert.ok(Array.isArray(u.need_to_understand.items));
  });

  await check("prompt_exposes_machine_enums_without_full_need_matrix", () => {
    assert.ok(ordinaryLight.instructions);
    assert.equal(ordinaryLight.instructions.includes("clear_answer"), true);
    assert.equal(ordinaryLight.instructions.includes("reality_fact"), true);
    assert.equal(ordinaryLight.instructions.includes("valid_answer"), true);
    assert.equal(ordinaryLight.instructions.includes("already_sufficient"), true);
    assert.equal(ordinaryLight.instructions.includes("unsupported"), true);
    assert.equal(
      ordinaryLight.instructions.includes("PRIMARY_AGENT_WORK_PROTOCOL_H5_R1"),
      false,
    );
    assert.equal(ordinaryLight.instructions.includes("\"needs\":[{"), false);
  });

  await check("constraint_roles_are_empty_and_keep_related_dirs", () => {
    assert.ok(ordinaryLight.request);
    const constraints = ordinaryLight.request.evidence.filter(
      (row) => row.kind === "constraint",
    );
    assert.ok(constraints.length >= 1);
    for (const row of constraints) {
      assert.deepEqual(row.roles, []);
      assert.ok(Array.isArray(row.related_dir_ids));
    }
    const seeded = constraints.find((row) => row.id === "c_r2b_share");
    assert.ok(seeded);
    assert.deepEqual(seeded.related_dir_ids, ["DIR-OPT-CONSTRAINTS"]);
  });

  await check("same_text_cross_turn_binds_by_source_id", async () => {
    const shared = "The review window is still open.";
    const session = await fixture.buildAnswerSession({
      sessionId: "sess_r3a_same_text_turns",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
      history: [
        {
          role: "user",
          content: shared,
          timestamp: fixture.DI21_SYNTH_NOW,
          client_id: "turn_same_a",
        },
        {
          role: "user",
          content: shared,
          timestamp: fixture.DI21_SYNTH_NOW,
          client_id: "turn_same_b",
        },
        {
          role: "assistant",
          content: "Which hard constraints cannot move right now?",
          timestamp: fixture.DI21_SYNTH_NOW,
          client_id: "a_ask",
        },
      ],
      facts: [
        {
          fact_id: "fact_same_turn_a",
          statement: shared,
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_same_a",
          user_confirmed: false,
          fact_roles: ["status_quo"],
          related_dir_ids: ["DIR-STATUS-QUO"],
        },
        {
          fact_id: "fact_same_turn_b",
          statement: shared,
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_same_b",
          user_confirmed: false,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
        },
      ],
    });
    const understanding = await fixture.buildUnderstandingFromSession(session);
    const built = light.buildLightInterviewRequest({
      session,
      understanding,
      locale: "en",
      init_only: false,
      current_message: { id: "turn_now", text: "Please continue." },
    });
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error("same_text_build_failed");
    const a = built.request.evidence.find((row) => row.id === "fact_same_turn_a");
    const b = built.request.evidence.find((row) => row.id === "fact_same_turn_b");
    assert.ok(a && b);
    assert.equal(a.source_turn_id, "turn_same_a");
    assert.equal(b.source_turn_id, "turn_same_b");
    assert.notDeepEqual(a.text_or_ref, b.text_or_ref);
    assert.equal(light.restoreLightInterviewText(built.request, a.text_or_ref), shared);
    assert.equal(light.restoreLightInterviewText(built.request, b.text_or_ref), shared);
    const option = built.request.decision.options.find(
      (row) => row.id === "fact_same_turn_b",
    );
    assert.ok(option);
    assert.equal(option.source_turn_id, "turn_same_b");
  });

  await check("unknown_and_corrected_options_stay_out_of_current_options", async () => {
    const session = await fixture.buildAnswerSession({
      sessionId: "sess_r3a_option_markers",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which options are actually on the table?",
      facts: [
        {
          fact_id: "fact_opt_unknown",
          statement: "I don't know.",
          status: "unknown",
          verification_level: "none",
          source_stage: "collecting",
          source_turn_id: "turn_opt_unknown",
          user_confirmed: false,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
        },
        {
          fact_id: "fact_opt_declined",
          statement: "I'd rather not say.",
          status: "declined",
          verification_level: "none",
          source_stage: "collecting",
          source_turn_id: "turn_opt_declined",
          user_confirmed: false,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
        },
        {
          fact_id: "fact_opt_na",
          statement: "No option applies.",
          status: "not_applicable",
          verification_level: "none",
          source_stage: "collecting",
          source_turn_id: "turn_opt_na",
          user_confirmed: false,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
        },
        {
          fact_id: "fact_opt_old",
          statement: "Stay at the current company.",
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_opt_old",
          user_confirmed: false,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
        },
        {
          fact_id: "fact_opt_new",
          statement: "Take the Austin offer.",
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_opt_new",
          user_confirmed: false,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
          corrects_fact_ids: ["fact_opt_old"],
        },
      ],
    });
    const understanding = await fixture.buildUnderstandingFromSession(session);
    const built = light.buildLightInterviewRequest({
      session,
      understanding,
      locale: "en",
      init_only: false,
      current_message: { id: "turn_now", text: "Please continue." },
    });
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error("option_marker_build_failed");
    const evidenceIds = built.request.evidence.map((row) => row.id);
    assert.equal(evidenceIds.includes("fact_opt_unknown"), true);
    assert.equal(evidenceIds.includes("fact_opt_declined"), true);
    assert.equal(evidenceIds.includes("fact_opt_na"), true);
    assert.equal(evidenceIds.includes("fact_opt_old"), true);
    assert.equal(evidenceIds.includes("fact_opt_new"), true);
    const optionIds = built.request.decision.options.map((row) => row.id);
    assert.equal(optionIds.includes("fact_opt_unknown"), false);
    assert.equal(optionIds.includes("fact_opt_declined"), false);
    assert.equal(optionIds.includes("fact_opt_na"), false);
    assert.equal(optionIds.includes("fact_opt_old"), false);
    assert.equal(optionIds.includes("fact_opt_new"), true);
  });

  await check("need_opinion_authorization_counterexamples_and_positives", async () => {
    const start = await fixture.buildNeedAuthorizationSession({
      sessionId: "sess_r3a_need_auth",
      locale: "en",
    });
    const understanding = await fixture.buildUnderstandingFromSession(start);
    const statement = "Staying and the Austin offer are both still under consideration.";
    const built = light.buildLightInterviewRequest({
      session: start,
      understanding,
      locale: "en",
      init_only: false,
      current_message: {
        id: "turn_need_auth",
        text: statement,
      },
    });
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error("need_auth_build_failed");
    const selectedNeed = fixture.DI21_NEED_ON_TABLE;
    const otherNeed = fixture.DI21_NEED_OPTION_CONFLICT;
    const anchorId = fixture.DI21_NEED_AUTH_OPTION_FACT_ID;
    const selectedRow = built.request.inquiry.catalog.find(
      (row) => row.need_id === selectedNeed,
    );
    const otherRow = built.request.inquiry.catalog.find(
      (row) => row.need_id === otherNeed,
    );
    assert.equal(selectedRow?.formal_selection_eligible, true);
    assert.equal(otherRow?.formal_selection_eligible, true);
    assert.equal(built.request.inquiry.can_ask, true);
    const selectedEligibility = evaluatePrimaryNeedStructuralEligibility({
      need_id: selectedNeed,
      blueprint: start.decision_blueprint,
      dc: start.decision_context,
    });
    assert.equal(selectedEligibility.eligible, true, selectedNeed);
    const optionFact = (start.decision_context?.reality_facts ?? []).find(
      (row) => row.fact_id === anchorId,
    );
    assert.ok(optionFact);
    assert.equal((optionFact?.fact_roles ?? []).includes("option"), true);
    assert.equal((optionFact?.related_dir_ids ?? []).includes("DIR-OPT-ON-TABLE"), true);
    const baseOutput = fixture.syntheticLightOutput({
      request: built.request,
      statement,
      locale: "en",
      askMode: "ask",
      selectedNeedId: selectedNeed,
      preferredNeedId: selectedNeed,
      formalQuestion: fixture.DI21_NEED_AUTH_OPTION_QUESTION,
    });
    const otherQuestionOutput = fixture.syntheticLightOutput({
      request: built.request,
      statement,
      locale: "en",
      askMode: "ask",
      selectedNeedId: otherNeed,
      preferredNeedId: otherNeed,
      formalQuestion: fixture.DI21_NEED_AUTH_CONFLICT_QUESTION,
    });
    const conflict = light.parseLightInterviewOutput(
      {
        ...baseOutput,
        need_opinions: [
          {
            need_id: selectedNeed,
            status: "already_sufficient",
            rationale: "claimed sufficient while still selecting the same need",
            evidence_anchors: [anchorId],
          },
        ],
      },
      built.request,
      start,
    );
    assert.equal(conflict.ok, false);
    if (!conflict.ok) {
      assert.match(conflict.reason, /selected_need_status_blocks_ask:already_sufficient/);
    }
    const duplicate = light.parseLightInterviewOutput(
      {
        ...baseOutput,
        need_opinions: [
          {
            need_id: selectedNeed,
            status: "relevant_now",
            rationale: "first copy",
          },
          {
            need_id: selectedNeed,
            status: "relevant_now",
            rationale: "second copy",
          },
        ],
      },
      built.request,
      start,
    );
    assert.equal(duplicate.ok, false);
    if (!duplicate.ok) assert.match(duplicate.reason, /duplicate_need_opinion/);
    const outside = light.parseLightInterviewOutput(
      {
        ...baseOutput,
        need_opinions: [
          {
            need_id: "need:local:02a-profile-relevant",
            status: "relevant_now",
            rationale: "ssot need outside the light catalog",
          },
        ],
      },
      built.request,
      start,
    );
    assert.equal(outside.ok, false);
    if (!outside.ok) assert.match(outside.reason, /need_opinion_outside_catalog/);
    const illegalAnchor = light.parseLightInterviewOutput(
      {
        ...otherQuestionOutput,
        need_opinions: [
          {
            need_id: selectedNeed,
            status: "already_sufficient",
            rationale: "whitespace anchors must fail closed",
            evidence_anchors: [` ${anchorId}`],
          },
        ],
      },
      built.request,
      start,
    );
    assert.equal(illegalAnchor.ok, false);
    if (!illegalAnchor.ok) {
      assert.match(illegalAnchor.reason, /already_sufficient_anchor_invalid_string/);
    }
    const unknownMarkerSession = fixture.cloneSession(start);
    unknownMarkerSession.decision_context = {
      ...unknownMarkerSession.decision_context!,
      reality_facts: [
        ...(unknownMarkerSession.decision_context?.reality_facts ?? []),
        {
          fact_id: "fact_unknown_option",
          statement: "I don't know.",
          status: "unknown",
          verification_level: "none",
          source_stage: "collecting",
          source_turn_id: "turn_unknown_option",
          user_confirmed: false,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
        },
      ],
    };
    const unknownMarker = light.parseLightInterviewOutput(
      {
        ...otherQuestionOutput,
        need_opinions: [
          {
            need_id: selectedNeed,
            status: "already_sufficient",
            rationale: "unknown marker cannot prove sufficiency",
            evidence_anchors: ["fact_unknown_option"],
          },
        ],
      },
      built.request,
      unknownMarkerSession,
    );
    assert.equal(unknownMarker.ok, false);
    if (!unknownMarker.ok) {
      assert.match(unknownMarker.reason, /already_sufficient_unverified_marker/);
    }
    const conditionalMissing = light.parseLightInterviewOutput(
      {
        ...otherQuestionOutput,
        need_opinions: [
          {
            need_id: selectedNeed,
            status: "conditional",
            rationale: "conditional without a condition must fail",
          },
        ],
      },
      built.request,
      start,
    );
    assert.equal(conditionalMissing.ok, false);
    const conditionalOk = light.parseLightInterviewOutput(
      {
        ...otherQuestionOutput,
        need_opinions: [
          {
            need_id: selectedNeed,
            status: "conditional",
            rationale: "ask only if the written offer remains open",
            condition: "the written offer is still open",
          },
        ],
      },
      built.request,
      start,
    );
    assert.equal(conditionalOk.ok, true, conditionalOk.ok ? "" : conditionalOk.reason);
    if (!conditionalOk.ok) throw new Error("conditional_parse_failed");
    const conditionalAdapted = light.adaptLightInterviewOutput({
      parsed: conditionalOk.output,
      request: built.request,
      session: start,
      understanding,
    });
    assert.equal(
      conditionalAdapted.ok,
      true,
      conditionalAdapted.ok ? "" : conditionalAdapted.reason,
    );
    if (!conditionalAdapted.ok) throw new Error("conditional_adapt_failed");
    const conditionalItem = (
      conditionalAdapted.primary.report_need_assessment as Array<{
        need_id: string;
        status: string;
        condition?: string;
      }>
    ).find((row) => row.need_id === selectedNeed);
    assert.equal(conditionalItem?.status, "conditional");
    assert.equal(conditionalItem?.condition, "the written offer is still open");
    const originalConditional = parsePrimaryQaModelOutput(conditionalAdapted.primary, {
      legalCandidateIds: new Set(),
      readinessCanAsk: true,
      mustAsk: built.request.inquiry.must_ask === true,
      ssotNeedIds: new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id)),
      candidateNeedIds: new Map(),
      session: start,
      codeLayer: start.decision_understanding?.current_intake_layer ?? null,
      init_only: false,
    });
    assert.equal(
      originalConditional.ok,
      true,
      originalConditional.ok ? "" : originalConditional.reason,
    );
    const conditionalAuthorized = decideOrdinaryFormalAskAuthorization({
      selected_need_id: otherNeed,
      formal_question: fixture.DI21_NEED_AUTH_CONFLICT_QUESTION,
      must_ask: built.request.inquiry.must_ask === true,
      assessment: conditionalAdapted.primary
        .report_need_assessment as ReportNeedAssessmentItem[],
      blueprint: start.decision_blueprint,
      dc: start.decision_context,
    });
    assert.equal(
      conditionalAuthorized.authorize,
      true,
      conditionalAuthorized.authorize ? "" : conditionalAuthorized.reason,
    );

    const validAnchor = light.parseLightInterviewOutput(
      {
        ...otherQuestionOutput,
        need_opinions: [
          {
            need_id: selectedNeed,
            status: "already_sufficient",
            rationale: "current option estimate still supports this need",
            evidence_anchors: [anchorId],
          },
        ],
      },
      built.request,
      start,
    );
    assert.equal(validAnchor.ok, true, validAnchor.ok ? "" : validAnchor.reason);
    if (!validAnchor.ok) throw new Error("valid_anchor_parse_failed");
    const validAdapted = light.adaptLightInterviewOutput({
      parsed: validAnchor.output,
      request: built.request,
      session: start,
      understanding,
    });
    assert.equal(validAdapted.ok, true, validAdapted.ok ? "" : validAdapted.reason);
    if (!validAdapted.ok) throw new Error("valid_anchor_adapt_failed");
    const originalValid = parsePrimaryQaModelOutput(validAdapted.primary, {
      legalCandidateIds: new Set(),
      readinessCanAsk: true,
      mustAsk: built.request.inquiry.must_ask === true,
      ssotNeedIds: new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id)),
      candidateNeedIds: new Map(),
      session: start,
      codeLayer: start.decision_understanding?.current_intake_layer ?? null,
      init_only: false,
    });
    assert.equal(originalValid.ok, true, originalValid.ok ? "" : originalValid.reason);
    const validAuthorized = decideOrdinaryFormalAskAuthorization({
      selected_need_id: otherNeed,
      formal_question: fixture.DI21_NEED_AUTH_CONFLICT_QUESTION,
      must_ask: built.request.inquiry.must_ask === true,
      assessment: validAdapted.primary
        .report_need_assessment as ReportNeedAssessmentItem[],
      blueprint: start.decision_blueprint,
      dc: start.decision_context,
    });
    assert.equal(
      validAuthorized.authorize,
      true,
      validAuthorized.authorize ? "" : validAuthorized.reason,
    );

    const stamped = fixture.stampCurrentNeedJudgment(
      start,
      [
        {
          need_id: selectedNeed,
          status: "already_sufficient",
          rationale: "version-valid blocking judgment",
          evidence_anchors: [anchorId],
        },
      ],
      { already_sufficient_need_ids: [selectedNeed] },
    );
    const stampedUnderstanding = await fixture.buildUnderstandingFromSession(stamped);
    const stampedBuilt = light.buildLightInterviewRequest({
      session: stamped,
      understanding: stampedUnderstanding,
      locale: "en",
      init_only: false,
      current_message: {
        id: "turn_carried_block",
        text: statement,
      },
    });
    assert.equal(stampedBuilt.ok, true);
    if (!stampedBuilt.ok) throw new Error("stamped_build_failed");
    const noReassessOutput = {
      ...fixture.syntheticLightOutput({
        request: stampedBuilt.request,
        statement,
        locale: "en",
        askMode: "ask",
        selectedNeedId: selectedNeed,
        preferredNeedId: selectedNeed,
        formalQuestion: fixture.DI21_NEED_AUTH_OPTION_QUESTION,
      }),
      need_opinions: [],
    };
    const noReassessParsed = light.parseLightInterviewOutput(
      noReassessOutput,
      stampedBuilt.request,
      stamped,
    );
    assert.equal(noReassessParsed.ok, true, noReassessParsed.ok ? "" : noReassessParsed.reason);
    if (!noReassessParsed.ok) throw new Error("no_reassess_parse_failed");
    const noReassessAdapted = light.adaptLightInterviewOutput({
      parsed: noReassessParsed.output,
      request: stampedBuilt.request,
      session: stamped,
      understanding: stampedUnderstanding,
    });
    assert.equal(noReassessAdapted.ok, true, noReassessAdapted.ok ? "" : noReassessAdapted.reason);
    if (!noReassessAdapted.ok) throw new Error("no_reassess_adapt_failed");
    const carriedItems = (
      noReassessAdapted.primary.report_need_assessment as Array<{
        need_id: string;
        status: string;
      }>
    ).find((row) => row.need_id === selectedNeed);
    assert.equal(carriedItems?.status, "already_sufficient");
    const carriedPath = noReassessAdapted.primary.investigation_path as {
      already_sufficient_need_ids?: string[];
      selected_need_id?: string | null;
    };
    assert.equal(
      (carriedPath.already_sufficient_need_ids ?? []).includes(selectedNeed),
      true,
    );
    const originalBlocked = parsePrimaryQaModelOutput(noReassessAdapted.primary, {
      legalCandidateIds: new Set(),
      readinessCanAsk: true,
      mustAsk: stampedBuilt.request.inquiry.must_ask === true,
      ssotNeedIds: new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id)),
      candidateNeedIds: new Map(),
      session: stamped,
      codeLayer: stamped.decision_understanding?.current_intake_layer ?? null,
      init_only: false,
    });
    assert.equal(originalBlocked.ok, false);
    if (!originalBlocked.ok) {
      assert.match(
        originalBlocked.reason,
        /selected_need_status_blocks_ask|selected_need_in_contradictory_path_list/,
      );
    }

    const expired = fixture.bumpDecisionContextVersion(stamped);
    const expiredUnderstanding = stampedUnderstanding;
    const expiredBuilt = light.buildLightInterviewRequest({
      session: expired,
      understanding: expiredUnderstanding,
      locale: "en",
      init_only: false,
      current_message: {
        id: "turn_expired",
        text: statement,
      },
    });
    assert.equal(expiredBuilt.ok, true);
    if (!expiredBuilt.ok) throw new Error("expired_build_failed");
    const expiredParsed = light.parseLightInterviewOutput(
      {
        ...fixture.syntheticLightOutput({
          request: expiredBuilt.request,
          statement,
          locale: "en",
          askMode: "ask",
          selectedNeedId: selectedNeed,
          preferredNeedId: selectedNeed,
          formalQuestion: fixture.DI21_NEED_AUTH_OPTION_QUESTION,
        }),
        need_opinions: [],
      },
      expiredBuilt.request,
      expired,
    );
    assert.equal(expiredParsed.ok, true, expiredParsed.ok ? "" : expiredParsed.reason);
    if (!expiredParsed.ok) throw new Error("expired_parse_failed");
    const expiredAdapted = light.adaptLightInterviewOutput({
      parsed: expiredParsed.output,
      request: expiredBuilt.request,
      session: expired,
      understanding: expiredUnderstanding,
    });
    assert.equal(expiredAdapted.ok, true, expiredAdapted.ok ? "" : expiredAdapted.reason);
    if (!expiredAdapted.ok) throw new Error("expired_adapt_failed");
    const expiredItem = (
      expiredAdapted.primary.report_need_assessment as Array<{
        need_id: string;
        status: string;
      }>
    ).find((row) => row.need_id === selectedNeed);
    assert.equal(expiredItem, undefined);
    const originalExpired = parsePrimaryQaModelOutput(expiredAdapted.primary, {
      legalCandidateIds: new Set(),
      readinessCanAsk: true,
      mustAsk: expiredBuilt.request.inquiry.must_ask === true,
      ssotNeedIds: new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id)),
      candidateNeedIds: new Map(),
      session: expired,
      codeLayer: expired.decision_understanding?.current_intake_layer ?? null,
      init_only: false,
    });
    assert.equal(originalExpired.ok, true, originalExpired.ok ? "" : originalExpired.reason);
    const expiredAuthorized = decideOrdinaryFormalAskAuthorization({
      selected_need_id: selectedNeed,
      formal_question: fixture.DI21_NEED_AUTH_OPTION_QUESTION,
      must_ask: expiredBuilt.request.inquiry.must_ask === true,
      assessment: expiredAdapted.primary
        .report_need_assessment as ReportNeedAssessmentItem[],
      blueprint: expired.decision_blueprint,
      dc: expired.decision_context,
    });
    assert.equal(
      expiredAuthorized.authorize,
      true,
      expiredAuthorized.authorize ? "" : expiredAuthorized.reason,
    );

    const reassessParsed = light.parseLightInterviewOutput(
      {
        ...fixture.syntheticLightOutput({
          request: stampedBuilt.request,
          statement,
          locale: "en",
          askMode: "ask",
          selectedNeedId: selectedNeed,
          preferredNeedId: selectedNeed,
          formalQuestion: fixture.DI21_NEED_AUTH_OPTION_QUESTION,
        }),
        need_opinions: [
          {
            need_id: selectedNeed,
            status: "relevant_now",
            rationale: "new evidence reopens this previously sufficient need",
          },
        ],
      },
      stampedBuilt.request,
      stamped,
    );
    assert.equal(reassessParsed.ok, true, reassessParsed.ok ? "" : reassessParsed.reason);
    if (!reassessParsed.ok) throw new Error("reassess_parse_failed");
    const reassessAdapted = light.adaptLightInterviewOutput({
      parsed: reassessParsed.output,
      request: stampedBuilt.request,
      session: stamped,
      understanding: stampedUnderstanding,
    });
    assert.equal(reassessAdapted.ok, true, reassessAdapted.ok ? "" : reassessAdapted.reason);
    if (!reassessAdapted.ok) throw new Error("reassess_adapt_failed");
    const reassessItem = (
      reassessAdapted.primary.report_need_assessment as Array<{
        need_id: string;
        status: string;
      }>
    ).find((row) => row.need_id === selectedNeed);
    assert.equal(reassessItem?.status, "relevant_now");
    const originalReassess = parsePrimaryQaModelOutput(reassessAdapted.primary, {
      legalCandidateIds: new Set(),
      readinessCanAsk: true,
      mustAsk: stampedBuilt.request.inquiry.must_ask === true,
      ssotNeedIds: new Set(REPORT_INFORMATION_NEEDS.map((n) => n.need_id)),
      candidateNeedIds: new Map(),
      session: stamped,
      codeLayer: stamped.decision_understanding?.current_intake_layer ?? null,
      init_only: false,
    });
    assert.equal(originalReassess.ok, true, originalReassess.ok ? "" : originalReassess.reason);
    const authorized = decideOrdinaryFormalAskAuthorization({
      selected_need_id: selectedNeed,
      formal_question: fixture.DI21_NEED_AUTH_OPTION_QUESTION,
      must_ask: stampedBuilt.request.inquiry.must_ask === true,
      assessment: reassessAdapted.primary
        .report_need_assessment as ReportNeedAssessmentItem[],
      blueprint: stamped.decision_blueprint,
      dc: stamped.decision_context,
    });
    assert.equal(authorized.authorize, true, authorized.authorize ? "" : authorized.reason);
  });

  await check("corrected_facts_cannot_prove_already_sufficient", async () => {
    const start = await fixture.buildNeedAuthorizationSession({
      sessionId: "sess_r3a_corrected_anchor",
      locale: "en",
    });
    const correctedSession = fixture.cloneSession(start);
    const oldFactId = "fact_r3a_opt_old";
    const newFactId = "fact_r3a_opt_new";
    correctedSession.decision_context = {
      ...correctedSession.decision_context!,
      reality_facts: [
        ...(correctedSession.decision_context?.reality_facts ?? []),
        {
          fact_id: oldFactId,
          statement: "Stay at the current company.",
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_r3a_opt_old",
          user_confirmed: false,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
        },
        {
          fact_id: newFactId,
          statement: "Take the Austin offer.",
          status: "unverified",
          verification_level: "user_asserted",
          source_stage: "collecting",
          source_turn_id: "turn_r3a_opt_new",
          user_confirmed: false,
          fact_roles: ["option"],
          related_dir_ids: ["DIR-OPT-ON-TABLE"],
          corrects_fact_ids: [oldFactId],
        },
      ],
    };
    const understanding = await fixture.buildUnderstandingFromSession(correctedSession);
    const statement = "Staying and the Austin offer are both still under consideration.";
    const built = light.buildLightInterviewRequest({
      session: correctedSession,
      understanding,
      locale: "en",
      init_only: false,
      current_message: {
        id: "turn_corrected_anchor",
        text: statement,
      },
    });
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error("corrected_anchor_build_failed");
    assert.equal(built.request.inquiry.can_ask, true);
    assert.equal(built.request.inquiry.must_ask, false);
    const keptOld = (correctedSession.decision_context?.reality_facts ?? []).find(
      (row) => row.fact_id === oldFactId,
    );
    const keptNew = (correctedSession.decision_context?.reality_facts ?? []).find(
      (row) => row.fact_id === newFactId,
    );
    assert.ok(keptOld);
    assert.ok(keptNew);
    assert.deepEqual(keptNew?.corrects_fact_ids ?? [], [oldFactId]);
    assert.equal(
      built.request.evidence.some((row) => row.id === oldFactId),
      true,
    );
    assert.equal(
      built.request.evidence.some((row) => row.id === newFactId),
      true,
    );
    const selectedNeed = fixture.DI21_NEED_ON_TABLE;
    const noAskOutput = fixture.syntheticLightOutput({
      request: built.request,
      statement,
      locale: "en",
      askMode: "no_ask",
    });
    assert.equal(noAskOutput.next, null);
    const oldAnchor = light.parseLightInterviewOutput(
      {
        ...noAskOutput,
        need_opinions: [
          {
            need_id: selectedNeed,
            status: "already_sufficient",
            rationale: "corrected historical option cannot prove sufficiency",
            evidence_anchors: [oldFactId],
          },
        ],
      },
      built.request,
      correctedSession,
    );
    assert.equal(oldAnchor.ok, false);
    if (!oldAnchor.ok) {
      assert.equal(oldAnchor.status, "rejected");
      assert.match(oldAnchor.reason, /already_sufficient_corrected_fact:fact_r3a_opt_old/);
    }
    const newAnchor = light.parseLightInterviewOutput(
      {
        ...noAskOutput,
        need_opinions: [
          {
            need_id: selectedNeed,
            status: "already_sufficient",
            rationale: "current correcting option still supports this need",
            evidence_anchors: [newFactId],
          },
        ],
      },
      built.request,
      correctedSession,
    );
    assert.equal(newAnchor.ok, true, newAnchor.ok ? "" : newAnchor.reason);
    if (!newAnchor.ok) throw new Error("new_anchor_parse_failed");
    assert.deepEqual(
      newAnchor.output.need_opinions.find((row) => row.need_id === selectedNeed)
        ?.evidence_anchors ?? [],
      [newFactId],
    );
    const mixedAnchors = light.parseLightInterviewOutput(
      {
        ...noAskOutput,
        need_opinions: [
          {
            need_id: selectedNeed,
            status: "already_sufficient",
            rationale: "mixed historical and current anchors must fail closed",
            evidence_anchors: [oldFactId, newFactId],
          },
        ],
      },
      built.request,
      correctedSession,
    );
    assert.equal(mixedAnchors.ok, false);
    if (!mixedAnchors.ok) {
      assert.equal(mixedAnchors.status, "rejected");
      assert.match(mixedAnchors.reason, /already_sufficient_corrected_fact:fact_r3a_opt_old/);
    }
  });

  await check("unsupported_output_contract_legal_illegal_and_mixed", async () => {
    const start = await fixture.buildAnswerSession({
      sessionId: "sess_r3a_unsupported_contract",
      locale: "en",
      originalQuestion: "Should I stay or take the offer?",
      lastQuestion: "Which hard constraints cannot move right now?",
    });
    const understanding = await fixture.buildUnderstandingFromSession(start);
    const statement = "I need to correct what I said earlier.";
    const built = light.buildLightInterviewRequest({
      session: start,
      understanding,
      locale: "en",
      init_only: false,
      current_message: { id: "turn_unsupported_contract", text: statement },
    });
    assert.equal(built.ok, true);
    if (!built.ok) throw new Error("unsupported_contract_build_failed");
    assert.equal(built.instructions.includes("unsupported"), true);
    assert.equal(
      built.instructions.includes('{"unsupported":{"reason":"..."}}'),
      true,
    );
    for (const reason of light.LIGHT_INTERVIEW_UNSUPPORTED_REASONS) {
      assert.equal(built.instructions.includes(reason), true, reason);
    }
    const legal = light.parseLightInterviewOutput(
      { unsupported: { reason: "correction" } },
      built.request,
      start,
    );
    assert.equal(legal.ok, false);
    if (!legal.ok) {
      assert.equal(legal.status, "unsupported");
      assert.equal(legal.reason, "correction");
    }
    const legalString = light.parseLightInterviewOutput(
      JSON.stringify({ unsupported: { reason: "withdrawal" } }),
      built.request,
      start,
    );
    assert.equal(legalString.ok, false);
    if (!legalString.ok) {
      assert.equal(legalString.status, "unsupported");
      assert.equal(legalString.reason, "withdrawal");
    }
    const illegalReason = light.parseLightInterviewOutput(
      { unsupported: { reason: "ordinary_answer" } },
      built.request,
      start,
    );
    assert.equal(illegalReason.ok, false);
    if (!illegalReason.ok) {
      assert.equal(illegalReason.status, "invalid");
      assert.equal(illegalReason.reason, "unsupported_reason_invalid");
    }
    const mixedAnswer = light.parseLightInterviewOutput(
      {
        unsupported: { reason: "correction" },
        answer: { classification: "clear_answer", changes: [] },
      },
      built.request,
      start,
    );
    assert.equal(mixedAnswer.ok, false);
    if (!mixedAnswer.ok) {
      assert.equal(mixedAnswer.status, "invalid");
      assert.equal(mixedAnswer.reason, "unsupported_mixed_structure");
    }
    const mixedChanges = light.parseLightInterviewOutput(
      {
        unsupported: { reason: "correction" },
        changes: [
          {
            kind: "reality_fact",
            source_quote: statement,
            role_code_hint: null,
            certainty: "explicit",
          },
        ],
      },
      built.request,
      start,
    );
    assert.equal(mixedChanges.ok, false);
    if (!mixedChanges.ok) {
      assert.equal(mixedChanges.status, "invalid");
      assert.equal(mixedChanges.reason, "unsupported_mixed_structure");
    }
    const pendingControl = await fixture.buildPendingControlSession(start);
    const ordinaryOutput = fixture.syntheticLightOutput({
      request: built.request,
      statement,
      locale: "en",
      askMode: "no_ask",
    });
    const isolatedOrdinary = light.parseLightInterviewOutput(
      ordinaryOutput,
      built.request,
      pendingControl,
    );
    assert.equal(isolatedOrdinary.ok, false);
    if (!isolatedOrdinary.ok) {
      assert.equal(isolatedOrdinary.status, "unsupported");
      assert.equal(isolatedOrdinary.reason, "pending_control");
    }
    const isolatedUnsupported = light.parseLightInterviewOutput(
      { unsupported: { reason: "correction" } },
      built.request,
      pendingControl,
    );
    assert.equal(isolatedUnsupported.ok, false);
    if (!isolatedUnsupported.ok) {
      assert.equal(isolatedUnsupported.status, "unsupported");
      assert.equal(isolatedUnsupported.reason, "pending_control");
    }
  });

  await fixture.restoreDi21DateClock();

  console.log("\nVOLUME_TABLE");
  console.log(JSON.stringify(volumeRows, null, 2));
  console.log("\nDERIVED_DIFFS");
  console.log(JSON.stringify(derivedDiffs, null, 2));
  console.log(`\n${passed} passed, ${failed} failed`);
  console.log(
    "LIMITS  long-answer writes still follow the existing 500-char fact statement contract; dedicated confirmation flows remain unsupported in this phase; synthetic outputs do not prove model naturalness.",
  );
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
