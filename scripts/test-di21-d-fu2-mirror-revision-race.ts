/**
 * DI21-D-FU2 — local authority mirror revision race (real persist path).
 *
 *   pnpm exec tsx scripts/test-di21-d-fu2-mirror-revision-race.ts
 *
 * Covers IndexedDB/local mirror monotonicity under delayed N vs N+1 writes.
 * Mocked / static IndexedDB — not live Luna E2E. DI21-E not started.
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { __resetPojuDbForTests, ensurePojuDbReady } from "../lib/db/poju-db";
import {
  createPOJUSession,
  loadPOJUSession,
  mirrorAuthoritativeSessionLocally,
  shouldAcceptLocalAuthorityMirrorRevision,
  __testOnlySetLocalAuthorityMirrorHook,
} from "../lib/poju/session-manager";
import { shouldApplyAuthoritativeSessionAfterSseDrain } from "../lib/poju/session-authority/chat-client";
import type { POJUSessionState } from "../lib/poju/types";

installIntakeR6TestGlobals("dev_di21_d_fu2_mirror");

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

async function main() {
  console.log("DI21-D-FU2 mirror revision race (fake-indexeddb)\n");

  await check("revision helper: older must not accept", () => {
    assert.equal(
      shouldAcceptLocalAuthorityMirrorRevision({
        incomingRevision: 1,
        existingRevision: 2,
      }),
      false,
    );
    assert.equal(
      shouldAcceptLocalAuthorityMirrorRevision({
        incomingRevision: 2,
        existingRevision: 2,
      }),
      true,
    );
    assert.equal(
      shouldAcceptLocalAuthorityMirrorRevision({
        incomingRevision: 3,
        existingRevision: 2,
      }),
      true,
    );
  });

  await check("Primary unlock gate still independent of mirror await", () => {
    // Unlock decision is sync generation gate — must not require mirror completion.
    assert.equal(
      shouldApplyAuthoritativeSessionAfterSseDrain({
        aborted: false,
        turnGeneration: 1,
        currentGeneration: 1,
      }),
      true,
    );
  });

  await check("delayed N mirror cannot overwrite later N+1 revision", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    const sid = await createPOJUSession({
      payment_id: "pay_di21_d_fu2_a",
      original_question: "base",
    });
    const base = (await loadPOJUSession(sid))!;
    assert.ok(base);

    let releaseN!: () => void;
    const nGate = new Promise<void>((r) => {
      releaseN = r;
    });
    let nEntered = false;

    __testOnlySetLocalAuthorityMirrorHook({
      beforePersist: async ({ session_revision }) => {
        if (session_revision === 1) {
          nEntered = true;
          await nGate;
        }
      },
    });

    const nWrite = mirrorAuthoritativeSessionLocally(
      withRevision(base, 1, "turn-N-rev-1"),
    );
    // Allow N to reach beforePersist gate inside the queue.
    for (let i = 0; i < 20 && !nEntered; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(nEntered, true);

    // N+1 enqueues behind N (same session_id) with higher revision.
    const n1Write = mirrorAuthoritativeSessionLocally(
      withRevision(base, 2, "turn-N+1-rev-2"),
    );

    // Unlock simulation: N+1 is allowed to start without awaiting N mirror.
    // Release N so its older write runs first in the queue, then N+1.
    releaseN();
    await Promise.all([nWrite, n1Write]);

    const final = (await loadPOJUSession(sid))!;
    assert.equal(final.session_revision, 2);
    assert.equal(final.original_question, "turn-N+1-rev-2");

    __testOnlySetLocalAuthorityMirrorHook(null);
  });

  await check("stale N write after N+1 already persisted is skipped", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    const sid = await createPOJUSession({
      payment_id: "pay_di21_d_fu2_b",
      original_question: "base",
    });
    const base = (await loadPOJUSession(sid))!;

    await mirrorAuthoritativeSessionLocally(withRevision(base, 5, "already-rev-5"));
    const mid = (await loadPOJUSession(sid))!;
    assert.equal(mid.session_revision, 5);

    // Late N (rev 4) must not clobber.
    await mirrorAuthoritativeSessionLocally(withRevision(base, 4, "stale-rev-4"));
    const final = (await loadPOJUSession(sid))!;
    assert.equal(final.session_revision, 5);
    assert.equal(final.original_question, "already-rev-5");
  });

  await check("same session continuous writes stay revision-monotonic", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    const sid = await createPOJUSession({
      payment_id: "pay_di21_d_fu2_c",
      original_question: "base",
    });
    const base = (await loadPOJUSession(sid))!;
    await mirrorAuthoritativeSessionLocally(withRevision(base, 1, "r1"));
    await mirrorAuthoritativeSessionLocally(withRevision(base, 2, "r2"));
    await mirrorAuthoritativeSessionLocally(withRevision(base, 3, "r3"));
    await mirrorAuthoritativeSessionLocally(withRevision(base, 2, "r2-stale"));
    const final = (await loadPOJUSession(sid))!;
    assert.equal(final.session_revision, 3);
    assert.equal(final.original_question, "r3");
  });

  await check("different session_ids do not serialize each other", async () => {
    await __resetPojuDbForTests();
    await ensurePojuDbReady();
    const sidA = await createPOJUSession({
      payment_id: "pay_di21_d_fu2_d_a",
      original_question: "a",
    });
    const sidB = await createPOJUSession({
      payment_id: "pay_di21_d_fu2_d_b",
      original_question: "b",
    });
    const a = (await loadPOJUSession(sidA))!;
    const b = (await loadPOJUSession(sidB))!;

    let releaseA!: () => void;
    const aGate = new Promise<void>((r) => {
      releaseA = r;
    });
    let bFinishedEarly = false;

    __testOnlySetLocalAuthorityMirrorHook({
      beforePersist: async ({ session_id, session_revision }) => {
        if (session_id === sidA && session_revision === 1) {
          await aGate;
        }
        if (session_id === sidB && session_revision === 1) {
          bFinishedEarly = true;
        }
      },
    });

    const writeA = mirrorAuthoritativeSessionLocally(withRevision(a, 1, "a-1"));
    // Give A a moment to block.
    await new Promise((r) => setTimeout(r, 10));
    const writeB = mirrorAuthoritativeSessionLocally(withRevision(b, 1, "b-1"));
    await writeB;
    assert.equal(bFinishedEarly, true);
    releaseA();
    await writeA;

    const finalA = (await loadPOJUSession(sidA))!;
    const finalB = (await loadPOJUSession(sidB))!;
    assert.equal(finalA.original_question, "a-1");
    assert.equal(finalB.original_question, "b-1");

    __testOnlySetLocalAuthorityMirrorHook(null);
  });

  await check("stale finally gate still refuses Session apply after gen advance", () => {
    assert.equal(
      shouldApplyAuthoritativeSessionAfterSseDrain({
        aborted: false,
        turnGeneration: 1,
        currentGeneration: 2,
      }),
      false,
    );
  });

  console.log(`\nDI21-D-FU2 done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
