/**
 * DI21 Primary joint-pilot offline preflight (R2-C).
 *
 *   node --require ./scripts/fixtures/register-server-only.cjs --import tsx scripts/test-di21-primary-joint-pilot-preflight-offline.ts
 *
 * Permanently offline. Builds A/B/C request candidates through the existing
 * pure request constructor. No transport, no live API client, no secrets,
 * no network, no replay, no production logging, no env-based live switch.
 */

import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import dns from "node:dns";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { join } from "node:path";

const OFFLINE_BLOCK = "di21_primary_joint_pilot_preflight_offline_network_blocked";
const PREFLIGHT_VERSION = "di21.primary.joint.pilot.preflight.r2c.v1";
const JOINT_PILOT_V3_READING_NOTE =
  "`need_row_table` 表示全部原始 Need。每行按 fields 顺序映射至对应字段，保留所有值与顺序，区分 null、false 和空数组。完整阅读全部 Need 后自主选择调查路径。只有 formal_selection_eligible 为 true 的项可以进入正式选择，user_ask_eligible 不能替代正式结构资格。无需输出还原后的完整表格。";

const PLAIN_COMPAT_FIELDS = [
  "problem_understanding_assessment",
  "desired_outcome_assessment",
  "report_coverage_assessment",
  "current_intake_layer",
] as const;

const INDEPENDENT_NEED_FIELDS = [
  "need_id",
  "served_by_units",
  "collection_cluster",
  "description_zh",
  "why_it_matters_zh",
  "source_kind",
  "necessity",
  "decision_materiality",
  "ask_policy",
  "applicability",
  "readiness_effect",
  "missing_behavior",
  "sufficient_when_zh",
  "dir_ids",
  "related_ddr_ids",
  "fact_role_refs",
  "code_applicability_active",
  "user_ask_eligible",
  "formal_selection_eligible",
  "formal_selection_block_reason",
  "fact_summary",
] as const;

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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function sha256Text(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

function sameKeyList(actual: string[], expected: readonly string[]): boolean {
  if (actual.length !== expected.length) return false;
  return actual.every((key, i) => key === expected[i]);
}

function expandV3Independently(
  candidate: Record<string, unknown>,
): Record<string, unknown> {
  const clone = cloneJson(candidate);
  const needsBlock = clone.report_information_needs;
  if (!isPlainObject(needsBlock) || !Object.prototype.hasOwnProperty.call(needsBlock, "need_row_table")) {
    return clone;
  }
  if (Object.prototype.hasOwnProperty.call(needsBlock, "needs")) {
    throw new Error("v3_mixed_structure");
  }
  const table = needsBlock.need_row_table;
  if (!isPlainObject(table) || !Array.isArray(table.fields) || !Array.isArray(table.rows)) {
    throw new Error("v3_table_shape");
  }
  if (!sameKeyList(table.fields as string[], INDEPENDENT_NEED_FIELDS)) {
    throw new Error("v3_field_contract");
  }
  const fields = table.fields as string[];
  const needs = table.rows.map((row, rowIndex) => {
    if (!Array.isArray(row) || row.length !== fields.length) {
      throw new Error(`v3_row_length_${rowIndex}`);
    }
    const obj: Record<string, unknown> = {};
    for (let i = 0; i < fields.length; i += 1) {
      obj[fields[i]!] = row[i];
    }
    return obj;
  });
  clone.report_information_needs = {
    report_information_needs_version: needsBlock.report_information_needs_version,
    needs,
  };
  return clone;
}

function codeLayerPresent(user: Record<string, unknown>): boolean {
  const turnControl = user.turn_control;
  return (
    isPlainObject(turnControl) &&
    typeof turnControl.current_intake_layer === "string" &&
    turnControl.current_intake_layer.length > 0
  );
}

function authorizationSlice(user: Record<string, unknown>): Record<string, unknown> {
  const aic = isPlainObject(user.answer_interpretation_context)
    ? user.answer_interpretation_context
    : {};
  return {
    turn_control: user.turn_control ?? null,
    current_user_message: user.current_user_message ?? null,
    last_sent_question: aic.last_sent_question ?? null,
    authorized: aic.authorized ?? null,
  };
}

function buildCDeveloperPrompt(productionPrompt: string, allowOmitLayer: boolean): string {
  let next = productionPrompt;
  const assessmentLine =
    "- assessment 字段仅为提议；不能单凭 sufficient_proposal 推进调查层。";
  if (!next.includes(assessmentLine)) {
    throw new Error("c_prompt_missing_assessment_requirement");
  }
  next = next.replace(`${assessmentLine}\n`, "");

  const schemaBlock = [
    '    "problem_understanding_assessment": {',
    '      "statement":"string","supporting_fact_ids":["fact_id"],',
    '      "unresolved_ambiguities":["string"],"sufficient_proposal": false',
    "    },",
    '    "desired_outcome_assessment": {',
    '      "statement":"string","supporting_fact_ids":["fact_id"],',
    '      "unresolved_ambiguities":["string"],"sufficient_proposal": false',
    "    },",
    '    "report_coverage_assessment": {',
    '      "missing_required_sections":["01:A"],"notes":"string"',
    "    },",
    '    "current_intake_layer": "problem_understanding|desired_outcome|report_details|final_understanding_review|null"',
  ].join("\n");
  if (!next.includes(schemaBlock)) {
    throw new Error("c_prompt_missing_plain_schema_block");
  }
  if (!allowOmitLayer) {
    throw new Error("c_layer_omit_requires_code_authority_layer");
  }
  next = next.replace(`${schemaBlock}\n`, "");
  next = next.replace(
    '      "why_it_matters":"string","related_dir_ids":["dir_id"]\n    }],\n  },',
    '      "why_it_matters":"string","related_dir_ids":["dir_id"]\n    }]\n  },',
  );
  for (const field of PLAIN_COMPAT_FIELDS) {
    if (next.includes(`"${field}"`)) {
      throw new Error(`c_prompt_still_contains_${field}`);
    }
  }
  if (!next.includes("current_understanding_narrative")) {
    throw new Error("c_prompt_lost_understanding_task");
  }
  if (!next.includes("report_need_assessment")) {
    throw new Error("c_prompt_lost_report_need_assessment");
  }
  if (!next.includes("investigation_path")) {
    throw new Error("c_prompt_lost_investigation_path");
  }
  for (const list of [
    "deferred_need_ids",
    "not_relevant_need_ids",
    "already_sufficient_need_ids",
    "insufficient_evidence_need_ids",
  ]) {
    if (!next.includes(list)) {
      throw new Error(`c_prompt_lost_${list}`);
    }
  }
  if (!next.includes("## C · 正式提问")) {
    throw new Error("c_prompt_lost_ask_rules");
  }
  if (!next.includes("intake_protection_resolution")) {
    throw new Error("c_prompt_lost_protection");
  }
  if (
    !next.includes(
      '      "why_it_matters":"string","related_dir_ids":["dir_id"]\n    }]\n  },\n  "report_need_assessment"',
    )
  ) {
    throw new Error("c_prompt_json_example_comma_not_repaired");
  }
  return next;
}

function sourceHasNoLiveCapability(): void {
  const rel = "scripts/test-di21-primary-joint-pilot-preflight-offline.ts";
  const text = readFileSync(join(process.cwd(), rel), "utf8");
  const forbidden = [
    "process" + ".env",
    "OPENROUTER" + "_API",
    "callQaGptLuna" + "Json",
    "openrouter" + ".ai",
    "LIVE" + "_PILOT",
    "ALLOW" + "_LIVE",
  ];
  for (const token of forbidden) {
    if (text.includes(token)) {
      throw new Error(`preflight_source_contains_${token}`);
    }
  }
}

type GroupName = "A" | "B" | "C";

type PreflightRow = {
  scene_id: string;
  version: string;
  group: GroupName;
  request_sha256: string;
  request_utf8: number;
  user_utf8: number;
  instructions_utf8: number;
  ssot_ok: boolean;
  authorization_unchanged: boolean;
  reversible: boolean;
  instruction_whitelist_ok: boolean;
  request_utf8_delta_vs_a: number;
  user_utf8_delta_vs_a: number;
  instructions_utf8_delta_vs_a: number;
  offline_result: "ok" | "blocked";
};

async function main() {
  const { installIntakeR6TestGlobals } = await import("./fixtures/test-browser-globals");
  installIntakeR6TestGlobals("dev_r2c_preflight");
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

  const fixture = await import("./fixtures/di21-primary-synthetic-projection");
  const projection = await import(
    "../lib/poju/decision-intake/primary-qa-lossless-projection"
  );
  const { buildPrimaryQaDeveloperPrompt } = await import(
    "../lib/poju/decision-intake/primary-qa-developer-prompt"
  );
  const {
    REPORT_INFORMATION_NEEDS,
    REPORT_INFORMATION_NEEDS_VERSION,
  } = await import("../lib/poju/decision-intake/report-information-needs.v1");

  console.log("DI21 Primary joint-pilot offline preflight\n");

  const rows: PreflightRow[] = [];

  await check("source remains permanently offline", () => {
    sourceHasNoLiveCapability();
  });

  const scenes: Array<{
    scene_id: string;
    developerPrompt: string;
    user: Record<string, unknown>;
  }> = [];

  await check("capture two consecutive synthetic ordinary rounds", async () => {
    const session = await fixture.buildAnswerSession({
      sessionId: "sess_r2c_preflight",
      locale: "zh",
      originalQuestion: "我是否应该现在换工作？",
      lastQuestion: "有哪些硬性约束绝对不能突破？",
    });
    const consecutive = await fixture.captureConsecutiveOrdinaryRounds({
      session,
      locale: "zh",
      round1Statement: "现金储备只够三个月，这是硬约束。",
      round1TurnId: "turn_r2c_preflight_r1",
      round2Statement: "家庭照护也不能中断，这也是硬约束。",
      round2TurnId: "turn_r2c_preflight_r2",
      assistantTurnId: "a_r2c_preflight_ask",
      extractConstraint: true,
      askMode: "ask",
    });
    assert.equal(consecutive.attached, true);
    assert.equal(consecutive.round1.constructor_captured, true);
    assert.equal(consecutive.round2.constructor_captured, true);
    assert.deepEqual(
      consecutive.round2.answer_source?.authorized_need_ids,
      consecutive.round1.plan?.need_ids,
    );
    scenes.push({
      scene_id: "zh_ordinary_consecutive_r1",
      developerPrompt: consecutive.round1.developerPrompt,
      user: consecutive.round1.user,
    });
    scenes.push({
      scene_id: "zh_ordinary_consecutive_r2",
      developerPrompt: consecutive.round2.developerPrompt,
      user: consecutive.round2.user,
    });
  });

  await check("capture S2 complex first turn via bootstrapFreshSessionMainLoop", async () => {
    await fixture.enableDi21DateClock(fixture.DI21_SYNTH_NOW_R1);
    try {
      fixture.assertDi21DateClock(fixture.DI21_SYNTH_NOW_R1);
      const session = fixture.firstTurnSession({
        sessionId: "sess_r2c_s2_complex_first",
        statement: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
        sourceTurnId: "turn_r2c_s2_complex_first",
        locale: "zh",
      });
      assert.equal(
        session.decision_context == null,
        true,
        "S2 must start without draft DC",
      );
      const captured = await fixture.captureFirstTurn({
        label: "zh_s2_complex_first",
        statement: fixture.DI21_S2_COMPLEX_FIRST_STATEMENT,
        locale: "zh",
        sessionId: "sess_r2c_s2_complex_first",
        sourceTurnId: "turn_r2c_s2_complex_first",
        now: fixture.DI21_SYNTH_NOW_R1,
      });
      assert.equal(
        captured.constructor_captured,
        true,
        captured.constructor_error ?? "S2 constructor_captured",
      );
      assert.equal(captured.call_count, 1, "S2 primaryQaLunaCaller count");
      assert.equal(captured.init_only, true);
      assert.equal(captured.user.init_only, true);
      assert.equal(captured.parse_ok, true, "S2 parse_ok");
      assert.equal(captured.developerPrompt.length > 0, true, "S2 developer prompt captured");
      assert.equal(
        captured.developerPrompt,
        buildPrimaryQaDeveloperPrompt("zh"),
        "S2 developer prompt is production zh",
      );
      const current = captured.user.current_user_message as
        | { text?: string; id?: string }
        | undefined;
      assert.equal(current?.text, fixture.DI21_S2_COMPLEX_FIRST_STATEMENT);
      assert.equal(current?.id, "turn_r2c_s2_complex_first");
      const needsBlock = captured.user.report_information_needs;
      assert.equal(isPlainObject(needsBlock), true, "S2 needs block");
      const needs =
        needsBlock && isPlainObject(needsBlock) && Array.isArray(needsBlock.needs)
          ? needsBlock.needs
          : [];
      assert.equal(needs.length, 51, "S2 51 Need rows");
      assert.equal(needs.length, REPORT_INFORMATION_NEEDS.length);
      assert.deepEqual(
        needs.map((row) => (isPlainObject(row) ? row.need_id : null)),
        REPORT_INFORMATION_NEEDS.map((row) => row.need_id),
      );
      for (const row of needs) {
        assert.equal(isPlainObject(row), true);
        assert.equal(
          Object.prototype.hasOwnProperty.call(row, "user_ask_eligible"),
          true,
          "S2 need user_ask_eligible",
        );
        assert.equal(
          Object.prototype.hasOwnProperty.call(row, "formal_selection_eligible"),
          true,
          "S2 need formal_selection_eligible",
        );
      }
      const turnControl = captured.user.turn_control;
      assert.equal(isPlainObject(turnControl), true, "S2 turn_control");
      assert.equal(
        isPlainObject(turnControl) &&
          Object.prototype.hasOwnProperty.call(turnControl, "current_intake_layer"),
        true,
        "S2 turn_control.current_intake_layer field present",
      );
      assert.equal(
        isPlainObject(turnControl) &&
          Object.prototype.hasOwnProperty.call(turnControl, "must_ask") &&
          Object.prototype.hasOwnProperty.call(turnControl, "can_ask"),
        true,
        "S2 permission fields present",
      );
      scenes.push({
        scene_id: "zh_s2_complex_first",
        developerPrompt: captured.developerPrompt,
        user: captured.user,
      });
    } finally {
      await fixture.restoreDi21DateClock();
    }
  });

  await check("A/B/C candidates keep SSOT, authorization, reverse, whitelist", () => {
    assert.equal(scenes.length, 3);
    assert.equal(scenes[0]?.scene_id, "zh_ordinary_consecutive_r1");
    assert.equal(scenes[1]?.scene_id, "zh_ordinary_consecutive_r2");
    assert.equal(scenes[2]?.scene_id, "zh_s2_complex_first");
    const productionZh = buildPrimaryQaDeveloperPrompt("zh");
    for (const scene of scenes) {
      assert.equal(scene.developerPrompt, productionZh, `${scene.scene_id} production prompt`);
      const allowOmitLayer = codeLayerPresent(scene.user);
      if (scene.scene_id !== "zh_s2_complex_first") {
        assert.equal(allowOmitLayer, true, `${scene.scene_id} code authority layer`);
      }

      const aBody = projection.buildOfflinePrimaryResponsesBody({
        developerPrompt: scene.developerPrompt,
        user: scene.user,
        readingNote: null,
      });
      const v3 = projection.buildPrimaryLosslessCandidate(scene.user, "v3_only");
      assert.equal(v3.hits.v3_need_rows, 51, `${scene.scene_id} v3 hits`);
      const bUser = v3.user;
      const bPrompt = `${scene.developerPrompt}\n${JOINT_PILOT_V3_READING_NOTE}`;
      const bBody = projection.buildOfflinePrimaryResponsesBody({
        developerPrompt: scene.developerPrompt,
        user: bUser,
        readingNote: JOINT_PILOT_V3_READING_NOTE,
      });

      const groups: Array<{
        group: GroupName;
        user: Record<string, unknown>;
        body: Record<string, unknown>;
        prompt: string;
      }> = [
        {
          group: "A",
          user: scene.user,
          body: aBody,
          prompt: scene.developerPrompt,
        },
        {
          group: "B",
          user: bUser,
          body: bBody,
          prompt: bPrompt,
        },
      ];
      let cPromptBase = "";
      if (allowOmitLayer) {
        cPromptBase = buildCDeveloperPrompt(scene.developerPrompt, allowOmitLayer);
        const cBody = projection.buildOfflinePrimaryResponsesBody({
          developerPrompt: cPromptBase,
          user: bUser,
          readingNote: JOINT_PILOT_V3_READING_NOTE,
        });
        groups.push({
          group: "C",
          user: bUser,
          body: cBody,
          prompt: `${cPromptBase}\n${JOINT_PILOT_V3_READING_NOTE}`,
        });
      }

      const baselineAuth = authorizationSlice(scene.user);
      const aRequestUtf8 = utf8Bytes(JSON.stringify(aBody));
      const aUserUtf8 = utf8Bytes(JSON.stringify(scene.user));
      const aInstructionsUtf8 = utf8Bytes(
        typeof aBody.instructions === "string" ? aBody.instructions : "",
      );
      for (const group of groups) {
        const expanded =
          group.group === "A" ? cloneJson(group.user) : expandV3Independently(group.user);
        const needs = isPlainObject(expanded.report_information_needs)
          ? expanded.report_information_needs
          : null;
        const needRows =
          needs && Array.isArray(needs.needs) ? needs.needs : [];
        const ssotOk =
          needs?.report_information_needs_version === REPORT_INFORMATION_NEEDS_VERSION &&
          needRows.length === REPORT_INFORMATION_NEEDS.length &&
          needRows.every(
            (row, i) =>
              isPlainObject(row) && row.need_id === REPORT_INFORMATION_NEEDS[i]?.need_id,
          );
        const reversible =
          group.group === "A" ||
          JSON.stringify(expanded) === JSON.stringify(scene.user);
        const authorizationUnchanged =
          JSON.stringify(authorizationSlice(expanded)) === JSON.stringify(baselineAuth);
        let instructionOk = false;
        if (group.group === "A") {
          instructionOk =
            group.prompt === scene.developerPrompt &&
            !group.prompt.includes("need_row_table") &&
            PLAIN_COMPAT_FIELDS.every((field) => group.prompt.includes(`"${field}"`));
        } else if (group.group === "B") {
          instructionOk =
            group.prompt === `${scene.developerPrompt}\n${JOINT_PILOT_V3_READING_NOTE}` &&
            PLAIN_COMPAT_FIELDS.every((field) => group.prompt.includes(`"${field}"`));
        } else {
          instructionOk =
            group.prompt === `${cPromptBase}\n${JOINT_PILOT_V3_READING_NOTE}` &&
            PLAIN_COMPAT_FIELDS.every((field) => !cPromptBase.includes(`"${field}"`)) &&
            cPromptBase.includes("report_need_assessment") &&
            cPromptBase.includes("## B · 理解更新");
        }
        const instructions =
          typeof group.body.instructions === "string" ? group.body.instructions : "";
        const bodyJson = JSON.stringify(group.body);
        const offlineOk =
          ssotOk && reversible && authorizationUnchanged && instructionOk;
        rows.push({
          scene_id: scene.scene_id,
          version: PREFLIGHT_VERSION,
          group: group.group,
          request_sha256: sha256Text(bodyJson),
          request_utf8: utf8Bytes(bodyJson),
          user_utf8: utf8Bytes(JSON.stringify(group.user)),
          instructions_utf8: utf8Bytes(instructions),
          ssot_ok: ssotOk,
          authorization_unchanged: authorizationUnchanged,
          reversible,
          instruction_whitelist_ok: instructionOk,
          request_utf8_delta_vs_a: utf8Bytes(bodyJson) - aRequestUtf8,
          user_utf8_delta_vs_a: utf8Bytes(JSON.stringify(group.user)) - aUserUtf8,
          instructions_utf8_delta_vs_a: utf8Bytes(instructions) - aInstructionsUtf8,
          offline_result: offlineOk ? "ok" : "blocked",
        });
        if (!offlineOk) {
          throw new Error(
            `${scene.scene_id}:${group.group} offline preflight blocked`,
          );
        }
      }

      const aInstr =
        typeof aBody.instructions === "string" ? aBody.instructions : "";
      const bInstr =
        typeof bBody.instructions === "string" ? bBody.instructions : "";
      assert.equal(aInstr, scene.developerPrompt);
      assert.equal(bInstr, `${scene.developerPrompt}\n${JOINT_PILOT_V3_READING_NOTE}`);
      if (!allowOmitLayer) {
        rows.push({
          scene_id: scene.scene_id,
          version: PREFLIGHT_VERSION,
          group: "C",
          request_sha256: "",
          request_utf8: 0,
          user_utf8: 0,
          instructions_utf8: 0,
          ssot_ok: false,
          authorization_unchanged: false,
          reversible: false,
          instruction_whitelist_ok: false,
          request_utf8_delta_vs_a: 0,
          user_utf8_delta_vs_a: 0,
          instructions_utf8_delta_vs_a: 0,
          offline_result: "blocked",
        });
        throw new Error(
          `${scene.scene_id} C blocked: empty code authority layer; layer was not invented`,
        );
      }
      const cGroup = groups[2];
      assert.ok(cGroup, `${scene.scene_id} C group`);
      const cInstr =
        typeof cGroup!.body.instructions === "string" ? cGroup!.body.instructions : "";
      assert.equal(cInstr, `${cPromptBase}\n${JOINT_PILOT_V3_READING_NOTE}`);
      assert.equal(JSON.stringify(bUser), JSON.stringify(cGroup!.user));
    }
  });

  await check("fetch remains blocked", async () => {
    let blocked = false;
    try {
      await fetch("https://example.invalid/r2c-preflight");
    } catch (err) {
      blocked = err instanceof Error && err.message === OFFLINE_BLOCK;
    }
    assert.equal(blocked, true);
  });

  console.log("JOINT_PILOT_PREFLIGHT_TABLE");
  console.log(JSON.stringify(rows));
  console.log(
    "JOINT_PILOT_ABC_DIFF",
    JSON.stringify({
      a_to_b: [
        "USER.report_information_needs.needs -> need_row_table",
        "instructions += joint-pilot V3 reading note",
      ],
      b_to_c: [
        "omit understanding.problem_understanding_assessment",
        "omit understanding.desired_outcome_assessment",
        "omit understanding.report_coverage_assessment",
        "omit understanding.current_intake_layer when code layer exists",
        "remove corresponding assessment-only requirement",
        "repair JSON example commas after need_to_understand",
      ],
      retained: [
        "report_need_assessment",
        "investigation_path",
        "deferred_need_ids",
        "not_relevant_need_ids",
        "already_sufficient_need_ids",
        "insufficient_evidence_need_ids",
        "ask rules",
        "protection duties",
        "history",
        "user-facing expression contract",
      ],
    }),
  );

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "preflight_main_failed");
  process.exit(1);
});
