/**
 * DI21-D-FU3 — stale post-commit Archive side-effect race (real persist path).
 *
 *   pnpm exec tsx scripts/test-di21-d-fu3-archive-side-effect-race.ts
 *
 * Covers full mirrorAuthoritativeSessionLocally() lifecycle: per-session queue
 * spans mirror write + Vault Archive side effects, and Archive put refuses
 * older session_revision. Mocked / static IndexedDB — not live Luna E2E.
 * DI21-E not started.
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
  mirrorAuthoritativeSessionLocally,
  __testOnlySetLocalAuthorityMirrorHook,
} from "../lib/poju/session-manager";
import { shouldApplyAuthoritativeSessionAfterSseDrain } from "../lib/poju/session-authority/chat-client";
import type { POJUSessionState } from "../lib/poju/types";

installIntakeR6TestGlobals("dev_di21_d_fu3_archive");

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

async function readVaultMarker(sessionId: string): Promise<{
  revision: number;
  original_question: string;
}> {
  const row = await findPojuVaultRecordForSessionForTests(sessionId);
  assert.ok(row, `vault row missing for ${sessionId}`);
  const data = await loadPojuSessionVault(row.archive_id);
  assert.ok(data, `vault decrypt failed for ${row.archive_id}`);
  return {
    revision:
      typeof row.session_revision === "number" && Number.isFinite(row.session_revision)
        ? row.session_revision
        : typeof data.session_revision === "number" && Number.isFinite(data.session_revision)
          ? data.session_revision
          : 0,
    original_question: data.original_question,
  };
}

async function main() {
  console.log("DI21-D-FU3 archive side-effect race (fake-indexeddb)\n");

  await check(
    "N archive pause + N+1 mirror: Session and Vault stay at N+1 after N resumes",
    async () => {
      await __resetPojuDbForTests();
      await ensurePojuDbReady();
      const sid = await createPOJUSession({
        payment_id: "pay_di21_d_fu3_a",
        original_question: "base",
      });
      const base = (await loadPOJUSession(sid))!;

      let releaseNArchive!: () => void;
      const nArchiveGate = new Promise<void>((r) => {
        releaseNArchive = r;
      });
      let nArchiveEntered = false;
      let n1PersistEntered = false;

      __testOnlySetVaultArchiveHook({
        beforePut: async ({ session_revision }) => {
          if (session_revision === 1) {
            nArchiveEntered = true;
            await nArchiveGate;
          }
        },
      });
      __testOnlySetLocalAuthorityMirrorHook({
        beforePersist: async ({ session_revision }) => {
          if (session_revision === 2) {
            n1PersistEntered = true;
          }
        },
      });

      const nWrite = mirrorAuthoritativeSessionLocally(
        withRevision(base, 1, "turn-N-rev-1"),
      );

      for (let i = 0; i < 40 && !nArchiveEntered; i += 1) {
        await new Promise((r) => setTimeout(r, 5));
      }
      assert.equal(nArchiveEntered, true, "N must reach Archive beforePut");
      assert.equal(
        n1PersistEntered,
        false,
        "N+1 must not start persist while N Archive still holds the queue",
      );

      // Primary/UI unlock is independent of the local mirror/Archive queue.
      assert.equal(
        shouldApplyAuthoritativeSessionAfterSseDrain({
          aborted: false,
          turnGeneration: 2,
          currentGeneration: 2,
        }),
        true,
      );

      const n1Write = mirrorAuthoritativeSessionLocally(
        withRevision(base, 2, "turn-N+1-rev-2"),
      );

      // Give N+1 a moment — it must remain queued behind N's Archive.
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(n1PersistEntered, false);

      releaseNArchive();
      await Promise.all([nWrite, n1Write]);

      const finalSession = (await loadPOJUSession(sid))!;
      assert.equal(finalSession.session_revision, 2);
      assert.equal(finalSession.original_question, "turn-N+1-rev-2");

      const vault = await readVaultMarker(sid);
      assert.equal(vault.revision, 2);
      assert.equal(vault.original_question, "turn-N+1-rev-2");

      __testOnlySetVaultArchiveHook(null);
      __testOnlySetLocalAuthorityMirrorHook(null);
    },
  );

  await check(
    "Archive CAS rejects stale revision put after newer Archive already landed",
    async () => {
      await __resetPojuDbForTests();
      await ensurePojuDbReady();
      const sid = await createPOJUSession({
        payment_id: "pay_di21_d_fu3_b",
        original_question: "base",
      });
      const base = (await loadPOJUSession(sid))!;

      // Seed newer Archive first (simulates N+1 completing while N encrypt delayed).
      await syncPojuSessionVaultArchive(withRevision(base, 2, "vault-rev-2"));
      const mid = await readVaultMarker(sid);
      assert.equal(mid.revision, 2);
      assert.equal(mid.original_question, "vault-rev-2");

      // Late N Archive upsert must not regress content.
      await syncPojuSessionVaultArchive(withRevision(base, 1, "vault-rev-1-stale"));
      const final = await readVaultMarker(sid);
      assert.equal(final.revision, 2);
      assert.equal(final.original_question, "vault-rev-2");
    },
  );

  await check(
    "stale full mirror after N+1 does not regress Session or Vault",
    async () => {
      await __resetPojuDbForTests();
      await ensurePojuDbReady();
      const sid = await createPOJUSession({
        payment_id: "pay_di21_d_fu3_c",
        original_question: "base",
      });
      const base = (await loadPOJUSession(sid))!;

      await mirrorAuthoritativeSessionLocally(withRevision(base, 5, "already-rev-5"));
      await mirrorAuthoritativeSessionLocally(withRevision(base, 4, "stale-rev-4"));

      const finalSession = (await loadPOJUSession(sid))!;
      assert.equal(finalSession.session_revision, 5);
      assert.equal(finalSession.original_question, "already-rev-5");

      const vault = await readVaultMarker(sid);
      assert.equal(vault.revision, 5);
      assert.equal(vault.original_question, "already-rev-5");
    },
  );

  await check(
    "different session_ids still run Archive side effects independently",
    async () => {
      await __resetPojuDbForTests();
      await ensurePojuDbReady();
      const sidA = await createPOJUSession({
        payment_id: "pay_di21_d_fu3_d_a",
        original_question: "a",
      });
      const sidB = await createPOJUSession({
        payment_id: "pay_di21_d_fu3_d_b",
        original_question: "b",
      });
      const a = (await loadPOJUSession(sidA))!;
      const b = (await loadPOJUSession(sidB))!;

      let releaseA!: () => void;
      const aGate = new Promise<void>((r) => {
        releaseA = r;
      });
      let bArchiveDone = false;

      __testOnlySetVaultArchiveHook({
        beforePut: async ({ session_id }) => {
          if (session_id === sidA) {
            await aGate;
          }
          if (session_id === sidB) {
            bArchiveDone = true;
          }
        },
      });

      const writeA = mirrorAuthoritativeSessionLocally(withRevision(a, 1, "a-1"));
      await new Promise((r) => setTimeout(r, 10));
      const writeB = mirrorAuthoritativeSessionLocally(withRevision(b, 1, "b-1"));
      await writeB;
      assert.equal(bArchiveDone, true);
      releaseA();
      await writeA;

      const vaultA = await readVaultMarker(sidA);
      const vaultB = await readVaultMarker(sidB);
      assert.equal(vaultA.original_question, "a-1");
      assert.equal(vaultB.original_question, "b-1");

      __testOnlySetVaultArchiveHook(null);
    },
  );

  console.log(`\nDI21-D-FU3 done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
