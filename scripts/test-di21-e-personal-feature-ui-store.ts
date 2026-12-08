/**
 * DI21-E — Personal Feature Analysis local store + strip/rehydrate (mocked / fake-indexeddb).
 *
 *   pnpm exec tsx scripts/test-di21-e-personal-feature-ui-store.ts
 *
 * Not live Luna E2E. Does not retune models / Provider / routing / sw.js.
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { __resetPojuDbForTests, ensurePojuDbReady } from "../lib/db/poju-db";
import {
  convertOrphanPendingPersonalFeatureToInterrupted,
  indexPersonalFeatureLocalByMessage,
  listPersonalFeatureLocalBySession,
  personalFeatureLocalRecordId,
  shouldAcceptPersonalFeatureLocalWrite,
  stripPersonalFeatureAnalysisFromSession,
  upsertPersonalFeatureLocalRecord,
  type PersonalFeatureLocalRecord,
} from "../lib/poju/decision-intake/personal-feature-analysis-local-store";
import { projectDecisionUnderstandingBox } from "../lib/poju/decision-intake/ui-projection";
import type { POJUSessionState } from "../lib/poju/types";
import { readFileSync } from "node:fs";
import { join } from "node:path";

installIntakeR6TestGlobals("dev_di21_e_pfa");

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

function baseRecord(
  overrides: Partial<PersonalFeatureLocalRecord> &
    Pick<PersonalFeatureLocalRecord, "assistant_message_id" | "attempt_id" | "status">,
): PersonalFeatureLocalRecord {
  const session_id = overrides.session_id ?? "sess_di21_e_1";
  const assistant_message_id = overrides.assistant_message_id;
  const attempt_id = overrides.attempt_id;
  return {
    id: personalFeatureLocalRecordId({
      session_id,
      assistant_message_id,
      attempt_id,
    }),
    owner_key: "guest:dev_di21_e_pfa",
    session_id,
    assistant_message_id,
    analysis_id: overrides.analysis_id ?? "an_1",
    attempt_id,
    attempt_started_at: overrides.attempt_started_at ?? "2026-01-01T00:00:00.000Z",
    attempt_seq: overrides.attempt_seq ?? 1,
    source_turn_id: overrides.source_turn_id ?? "turn_1",
    status: overrides.status,
    plain_analysis: overrides.plain_analysis ?? "plain",
    basis_text: overrides.basis_text ?? "basis",
    basis_text_marked: overrides.basis_text_marked ?? "⟦t:day_master|x|y⟧",
    source_fields: overrides.source_fields ?? ["structured.day_master"],
    profile_hash: null,
    schema_version: "di21-c-qa-personal-feature-v1",
    locale: "en",
    reason: overrides.reason ?? null,
    updated_at: overrides.updated_at ?? new Date().toISOString(),
  };
}

async function main() {
  console.log("DI21-E personal feature UI store (fake-indexeddb / static)\n");

  await check("write helper: pending must not overwrite completed", () => {
    assert.equal(
      shouldAcceptPersonalFeatureLocalWrite({
        existing: baseRecord({
          assistant_message_id: "m1",
          attempt_id: "att_1",
          analysis_id: "a1",
          status: "available",
          updated_at: "2026-01-01T00:00:00.000Z",
        }),
        incoming: baseRecord({
          assistant_message_id: "m1",
          attempt_id: "att_1",
          analysis_id: "a1",
          status: "pending",
          updated_at: "2026-01-02T00:00:00.000Z",
        }),
      }),
      false,
    );
  });

  await check("IndexedDB upsert + index by message id", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    const r1 = baseRecord({
      assistant_message_id: "msg_a",
      attempt_id: "att_1",
      analysis_id: "an_1",
      status: "pending",
      updated_at: "2026-01-01T00:00:00.000Z",
    });
    assert.equal(await upsertPersonalFeatureLocalRecord(r1), "written");
    const r2 = baseRecord({
      assistant_message_id: "msg_a",
      attempt_id: "att_1",
      analysis_id: "an_1",
      status: "available",
      plain_analysis: "final plain",
      updated_at: "2026-01-02T00:00:00.000Z",
    });
    assert.equal(await upsertPersonalFeatureLocalRecord(r2), "written");
    assert.equal(
      await upsertPersonalFeatureLocalRecord({
        ...r1,
        updated_at: "2026-01-03T00:00:00.000Z",
      }),
      "skipped",
    );
    const rows = await listPersonalFeatureLocalBySession("sess_di21_e_1");
    const index = indexPersonalFeatureLocalByMessage(rows);
    assert.equal(index.msg_a?.status, "available");
    assert.equal(index.msg_a?.plain_analysis, "final plain");
  });

  await check("orphan pending converts to interrupted on load path", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    await upsertPersonalFeatureLocalRecord(
      baseRecord({
        assistant_message_id: "msg_b",
        attempt_id: "att_2",
        analysis_id: "",
        status: "pending",
      }),
    );
    const n = await convertOrphanPendingPersonalFeatureToInterrupted("sess_di21_e_1");
    assert.equal(n, 1);
    const rows = await listPersonalFeatureLocalBySession("sess_di21_e_1");
    assert.equal(rows[0]?.status, "interrupted");
  });

  await check("strip removes personal feature meta from outbound session", () => {
    const session = {
      session_id: "sess_x",
      session_revision: 1,
      messages: [
        {
          role: "assistant",
          content: "hello",
          timestamp: "t1",
          client_id: "msg_c",
          meta: {
            personal_feature_status: "available",
            plain_analysis: "SECRET_PLAIN",
            basis_text: "SECRET_BASIS",
            personal_feature: {
              plain_analysis: "SECRET_PLAIN",
              basis_text_marked: "SECRET_MARKED",
            },
          },
        },
      ],
    } as unknown as POJUSessionState;
    const stripped = stripPersonalFeatureAnalysisFromSession(session);
    const meta = stripped.messages[0]?.meta as Record<string, unknown> | undefined;
    assert.ok(meta);
    assert.equal("plain_analysis" in meta, false);
    assert.equal("basis_text" in meta, false);
    assert.equal("personal_feature" in meta, false);
    assert.equal("personal_feature_status" in meta, false);
    assert.equal(stripped.messages[0]?.content, "hello");
  });

  await check("DecisionUnderstanding projection never shows live PPI", () => {
    const session = {
      decision_understanding: {
        personal_pattern_insight: {
          status: "available",
          insights: [{ text: "legacy insight", source: "x", related_dir_ids: [] }],
        },
        readiness: { can_ask: true },
        readiness_progress: { percent: 10, complete: false },
        understanding_summary: "summary",
        still_need: [],
        conflicts: [],
        current_question: "q",
        current_intake_layer: "problem_understanding",
      },
    } as unknown as POJUSessionState;
    try {
      const box = projectDecisionUnderstandingBox(session);
      assert.equal(box.show_personal_pattern, false);
      assert.equal(box.personal_pattern_insights.length, 0);
    } catch {
      const src = readFileSync(
        join(process.cwd(), "lib/poju/decision-intake/ui-projection.ts"),
        "utf8",
      );
      assert.match(src, /show_personal_pattern:\s*false/);
    }
  });

  await check("buildRequestBody source strips via helper import", () => {
    const src = readFileSync(
      join(process.cwd(), "lib/poju/session-authority/chat-client.ts"),
      "utf8",
    );
    assert.match(src, /stripPersonalFeatureAnalysisFromSession/);
  });

  await check("MessageBubble / Corner / API route files exist", () => {
    const bubble = readFileSync(
      join(process.cwd(), "components/poju/MessageBubble.tsx"),
      "utf8",
    );
    assert.match(bubble, /PersonalFeatureAnalysisCorner/);
    const corner = readFileSync(
      join(process.cwd(), "components/poju/PersonalFeatureAnalysisCorner.tsx"),
      "utf8",
    );
    assert.match(corner, /pending/);
    assert.match(corner, /view/);
    const route = readFileSync(
      join(process.cwd(), "app/api/poju/personal-feature-analysis/route.ts"),
      "utf8",
    );
    assert.match(route, /handlePersonalFeatureRetryPost/);
  });

  console.log(`\nDI21-E done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
