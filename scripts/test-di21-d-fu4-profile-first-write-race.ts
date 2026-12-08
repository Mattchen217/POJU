/**
 * DI21-D-FU4 — Profile first-write concurrency + Archive TOCTOU (fake-indexeddb).
 *
 *   pnpm exec tsx scripts/test-di21-d-fu4-profile-first-write-race.ts
 *
 * Mocked / static IndexedDB — not live Luna E2E. DI21-E not started.
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import {
  __testOnlySetVaultArchiveHook,
  findPojuVaultRecordForSessionForTests,
  loadPojuSessionVault,
  syncPojuSessionVaultArchive,
} from "../lib/archive/poju-session-vault";
import { __resetPojuDbForTests, ensurePojuDbReady } from "../lib/db/poju-db";
import {
  createPOJUSession,
  loadPOJUSession,
} from "../lib/poju/session-manager";
import type { POJUSessionState } from "../lib/poju/types";
import {
  backfillBaseAnalysisFromReportText,
  __testOnlySetProfileBackfillHook,
} from "../lib/profile/sync-poju-base-analysis";
import {
  createStoredProfile,
  getStoredProfile,
  profileHasBaseAnalysis,
  trySaveBaseAnalysisFromStreamFirstWrite,
  __testOnlySetFirstWriteBaseAnalysisHook,
} from "../lib/profile/stored-profiles-service";
import { buildStreamLocalDataFromProfile } from "../lib/base-analysis/build-stream-local-data";

installIntakeR6TestGlobals("dev_di21_d_fu4_profile");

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

function reportText(marker: string): string {
  // ≥80 chars for backfill gate; unique fingerprint for first-write asserts.
  return (
    `${marker} · POJU report backfill body for first-write race coverage. ` +
    `This paragraph stays long enough for the local sync threshold and keeps a stable marker.`
  );
}

async function createEmptyProfile(tag: string): Promise<string> {
  // Distinct birth days so createStoredProfile does not collapse to duplicates.
  const day = 10 + (tag.charCodeAt(0) % 17);
  const created = await createStoredProfile({
    birth_info: {
      year: 1990,
      month: 5,
      day,
      hour_period: "wu",
      gender: "female",
      timezone: "Asia/Shanghai",
      birth_location: {
        name: "Shanghai",
        longitude: 121.47,
        latitude: 31.23,
        timezone: "Asia/Shanghai",
      },
    },
  });
  assert.equal(created.is_duplicate, false);
  assert.equal(await profileHasBaseAnalysis(created.profile_id), false);
  return created.profile_id;
}

function withRevision(
  session: POJUSessionState,
  revision: number,
  marker: string,
): POJUSessionState {
  return {
    ...session,
    session_revision: revision,
    original_question: marker,
    last_interaction_at: new Date().toISOString(),
  };
}

async function main() {
  console.log("DI21-D-FU4 profile first-write + archive TOCTOU (fake-indexeddb)\n");

  await check(
    "concurrent backfill same profile_id: only one first-write wins",
    async () => {
      await __resetPojuDbForTests();
      await ensurePojuDbReady();
      const profileId = await createEmptyProfile("A");

      let releaseA!: () => void;
      const aGate = new Promise<void>((r) => {
        releaseA = r;
      });
      let aEntered = false;
      let bStartedAfterA = false;

      __testOnlySetProfileBackfillHook({
        beforeSave: async ({ profile_id }) => {
          if (profile_id !== profileId) return;
          if (!aEntered) {
            aEntered = true;
            await aGate;
            return;
          }
          bStartedAfterA = true;
        },
      });

      const textA = reportText("SESSION-A-WINNER");
      const textB = reportText("SESSION-B-LOSER");

      const pA = backfillBaseAnalysisFromReportText({
        profile_id: profileId,
        display_text: textA,
        locale: "en",
      });
      for (let i = 0; i < 40 && !aEntered; i += 1) {
        await new Promise((r) => setTimeout(r, 5));
      }
      assert.equal(aEntered, true);

      const pB = backfillBaseAnalysisFromReportText({
        profile_id: profileId,
        display_text: textB,
        locale: "en",
      });

      await new Promise((r) => setTimeout(r, 15));
      assert.equal(bStartedAfterA, false, "profile queue must hold B until A finishes");

      releaseA();
      const [okA, okB] = await Promise.all([pA, pB]);
      assert.equal(okA, true);
      assert.equal(okB, false);

      const data = await getStoredProfile(profileId);
      assert.ok(data?.base_analysis);
      const fp = (data.base_analysis?.stream_meta as { report_fingerprint?: string } | undefined)
        ?.report_fingerprint;
      assert.equal(fp, textA.slice(0, 48));
      assert.notEqual(fp, textB.slice(0, 48));

      __testOnlySetProfileBackfillHook(null);
    },
  );

  await check(
    "IDB first-write CAS: stale claim after newer claim cannot overwrite",
    async () => {
      await __resetPojuDbForTests();
      await ensurePojuDbReady();
      const profileId = await createEmptyProfile("B");
      const profile = (await getStoredProfile(profileId))!;
      const local = buildStreamLocalDataFromProfile(profile.user_profile!, {
        output_language: "en",
      });

      let releaseStale!: () => void;
      const staleGate = new Promise<void>((r) => {
        releaseStale = r;
      });
      let staleAtClaim = false;

      __testOnlySetFirstWriteBaseAnalysisHook({
        beforeClaimWrite: async () => {
          if (!staleAtClaim) {
            staleAtClaim = true;
            await staleGate;
          }
        },
      });

      const staleText = reportText("STALE-FIRST-WRITE");
      const freshText = reportText("FRESH-FIRST-WRITE");

      const stalePromise = trySaveBaseAnalysisFromStreamFirstWrite({
        profile_id: profileId,
        display_text: staleText,
        structured: local.structured,
        meta: { source: "poju_report_backfill", report_fingerprint: staleText.slice(0, 48) },
        locale: "en",
        generated_at: new Date().toISOString(),
      });

      for (let i = 0; i < 40 && !staleAtClaim; i += 1) {
        await new Promise((r) => setTimeout(r, 5));
      }
      assert.equal(staleAtClaim, true);

      // Fresh writer completes while stale is paused after encrypt / before CAS put.
      __testOnlySetFirstWriteBaseAnalysisHook(null);
      const freshOk = await trySaveBaseAnalysisFromStreamFirstWrite({
        profile_id: profileId,
        display_text: freshText,
        structured: local.structured,
        meta: { source: "poju_report_backfill", report_fingerprint: freshText.slice(0, 48) },
        locale: "en",
        generated_at: new Date().toISOString(),
      });
      assert.equal(freshOk, true);

      releaseStale();
      const staleOk = await stalePromise;
      assert.equal(staleOk, false);

      const data = await getStoredProfile(profileId);
      const fp = (data?.base_analysis?.stream_meta as { report_fingerprint?: string } | undefined)
        ?.report_fingerprint;
      assert.equal(fp, freshText.slice(0, 48));

      __testOnlySetFirstWriteBaseAnalysisHook(null);
    },
  );

  await check("existing base analysis: later backfill is skipped", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    const profileId = await createEmptyProfile("C");
    const first = reportText("ALREADY-WRITTEN");
    const second = reportText("MUST-NOT-OVERWRITE");

    assert.equal(
      await backfillBaseAnalysisFromReportText({
        profile_id: profileId,
        display_text: first,
        locale: "en",
      }),
      true,
    );
    assert.equal(await profileHasBaseAnalysis(profileId), true);

    assert.equal(
      await backfillBaseAnalysisFromReportText({
        profile_id: profileId,
        display_text: second,
        locale: "en",
      }),
      false,
    );

    const data = await getStoredProfile(profileId);
    const fp = (data?.base_analysis?.stream_meta as { report_fingerprint?: string } | undefined)
      ?.report_fingerprint;
    assert.equal(fp, first.slice(0, 48));
  });

  await check("different profile_ids backfill independently", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    const profileA = await createEmptyProfile("D");
    const profileB = await createEmptyProfile("E");

    let releaseA!: () => void;
    const aGate = new Promise<void>((r) => {
      releaseA = r;
    });
    let bFinishedEarly = false;

    __testOnlySetProfileBackfillHook({
      beforeSave: async ({ profile_id }) => {
        if (profile_id === profileA) await aGate;
        if (profile_id === profileB) bFinishedEarly = true;
      },
    });

    const textA = reportText("PROFILE-A");
    const textB = reportText("PROFILE-B");
    const pA = backfillBaseAnalysisFromReportText({
      profile_id: profileA,
      display_text: textA,
      locale: "en",
    });
    await new Promise((r) => setTimeout(r, 10));
    const pB = backfillBaseAnalysisFromReportText({
      profile_id: profileB,
      display_text: textB,
      locale: "en",
    });
    await pB;
    assert.equal(bFinishedEarly, true);
    releaseA();
    await pA;

    const dataA = await getStoredProfile(profileA);
    const dataB = await getStoredProfile(profileB);
    assert.equal(
      (dataA?.base_analysis?.stream_meta as { report_fingerprint?: string })?.report_fingerprint,
      textA.slice(0, 48),
    );
    assert.equal(
      (dataB?.base_analysis?.stream_meta as { report_fingerprint?: string })?.report_fingerprint,
      textB.slice(0, 48),
    );

    __testOnlySetProfileBackfillHook(null);
  });

  await check(
    "Archive CAS TOCTOU: stale beforePut after newer put cannot regress",
    async () => {
      await __resetPojuDbForTests();
      await ensurePojuDbReady();
      const sid = await createPOJUSession({
        payment_id: "pay_di21_d_fu4_archive",
        original_question: "base",
      });
      const base = (await loadPOJUSession(sid))!;

      let releaseStale!: () => void;
      const staleGate = new Promise<void>((r) => {
        releaseStale = r;
      });
      let staleEntered = false;

      __testOnlySetVaultArchiveHook({
        beforePut: async ({ session_revision }) => {
          if (session_revision === 1) {
            staleEntered = true;
            await staleGate;
          }
        },
      });

      const staleSync = syncPojuSessionVaultArchive(
        withRevision(base, 1, "archive-stale-rev-1"),
      );
      for (let i = 0; i < 40 && !staleEntered; i += 1) {
        await new Promise((r) => setTimeout(r, 5));
      }
      assert.equal(staleEntered, true);

      await syncPojuSessionVaultArchive(withRevision(base, 2, "archive-fresh-rev-2"));
      const midRow = await findPojuVaultRecordForSessionForTests(sid);
      assert.equal(midRow?.session_revision, 2);

      releaseStale();
      await staleSync;

      const finalRow = await findPojuVaultRecordForSessionForTests(sid);
      assert.ok(finalRow);
      assert.equal(finalRow.session_revision, 2);
      const vault = await loadPojuSessionVault(finalRow.archive_id);
      assert.equal(vault?.original_question, "archive-fresh-rev-2");
      assert.equal(vault?.session_revision, 2);

      __testOnlySetVaultArchiveHook(null);
    },
  );

  console.log(`\nDI21-D-FU4 done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
