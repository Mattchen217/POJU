/**
 * Turn timing — ALS concurrency isolation + lifecycle shape (mock only).
 *
 *   pnpm test:turn-timing-als-isolation
 *
 * No live OpenRouter.
 */
import assert from "node:assert/strict";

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

function deferred<T = void>() {
  let resolve!: (v: T | PromiseLike<T>) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function sleep(ms: number) {
  await new Promise<void>((r) => setTimeout(r, ms));
}

async function main() {
  console.log("\n=== Turn timing ALS isolation + lifecycle ===\n");

  const {
    runWithTurnTiming,
    beginTurnTiming,
    markTurnTiming,
    beginTurnSpan,
    endTurnSpan,
    noteTurnSpan,
    noteTurnSpanFirst,
    bumpTurnSpanCount,
    finishTurnTiming,
    getTurnTimingBackendKind,
  } = await import("@/lib/poju/perf/turn-timing");

  await check("backend is ALS (not shared-frame fallback)", () => {
    assert.equal(getTurnTimingBackendKind(), "als");
  });

  await check("outside runWithTurnTiming, begin/finish are no-ops", () => {
    beginTurnTiming("should-not-install-global");
    markTurnTiming("x");
    beginTurnSpan("y");
    endTurnSpan("y");
    const summary = finishTurnTiming({ log: false });
    assert.equal(summary, null);
  });

  await check("correlation_id is server-generated (not session/client id)", () => {
    const summary = runWithTurnTiming(() => {
      beginTurnTiming("session_raw_or_client_turn_id");
      markTurnTiming("m1");
      return finishTurnTiming({ log: false });
    });
    assert.ok(summary);
    assert.match(summary!.correlation_id, /^tt-/);
    assert.notEqual(summary!.correlation_id, "session_raw_or_client_turn_id");
    assert.equal(summary!.turn_id, summary!.correlation_id);
  });

  await check("concurrent A/B: frames and spans never cross", async () => {
    const aReady = deferred();
    const bStarted = deferred();
    const aMayFinish = deferred();
    const bMayFinish = deferred();

    const runA = runWithTurnTiming(async () => {
      beginTurnTiming();
      markTurnTiming("a_mark");
      beginTurnSpan("span_a");
      await sleep(5);
      endTurnSpan("span_a");
      noteTurnSpan("only_a", 11);
      aReady.resolve();
      await bStarted.promise;
      // Interleave: B is mid-flight while A still holds its frame.
      markTurnTiming("a_after_b_started");
      beginTurnSpan("span_a2");
      await sleep(8);
      endTurnSpan("span_a2");
      aMayFinish.resolve();
      await bMayFinish.promise;
      return finishTurnTiming({ log: false });
    });

    const runB = runWithTurnTiming(async () => {
      await aReady.promise;
      beginTurnTiming();
      markTurnTiming("b_mark");
      beginTurnSpan("span_b");
      bStarted.resolve();
      await sleep(12);
      endTurnSpan("span_b");
      noteTurnSpan("only_b", 22);
      markTurnTiming("b_before_finish");
      bMayFinish.resolve();
      await aMayFinish.promise;
      return finishTurnTiming({ log: false });
    });

    const [summaryA, summaryB] = await Promise.all([runA, runB]);
    assert.ok(summaryA);
    assert.ok(summaryB);
    assert.notEqual(summaryA!.correlation_id, summaryB!.correlation_id);

    const aMarks = summaryA!.marks.map((m) => m.name);
    const bMarks = summaryB!.marks.map((m) => m.name);
    assert.ok(aMarks.includes("a_mark"));
    assert.ok(aMarks.includes("a_after_b_started"));
    assert.ok(!aMarks.some((n) => n.startsWith("b_")));
    assert.ok(bMarks.includes("b_mark"));
    assert.ok(bMarks.includes("b_before_finish"));
    assert.ok(!bMarks.some((n) => n.startsWith("a_")));

    assert.ok(summaryA!.spans.span_a != null);
    assert.ok(summaryA!.spans.span_a2 != null);
    assert.equal(summaryA!.spans.only_a, 11);
    assert.equal(summaryA!.spans.span_b, undefined);
    assert.equal(summaryA!.spans.only_b, undefined);

    assert.ok(summaryB!.spans.span_b != null);
    assert.equal(summaryB!.spans.only_b, 22);
    assert.equal(summaryB!.spans.span_a, undefined);
    assert.equal(summaryB!.spans.only_a, undefined);
  });

  await check("A finish does not clear B's live frame", async () => {
    const bHasFrame = deferred<string>();
    const aFinished = deferred();

    const runA = runWithTurnTiming(async () => {
      beginTurnTiming();
      markTurnTiming("a_only");
      await sleep(3);
      const done = finishTurnTiming({ log: false });
      aFinished.resolve();
      return done;
    });

    const runB = runWithTurnTiming(async () => {
      beginTurnTiming();
      markTurnTiming("b_live");
      beginTurnSpan("b_span");
      await aFinished.promise;
      // After A finished, B must still be able to close its own span.
      endTurnSpan("b_span");
      noteTurnSpan("b_note", 7);
      const summary = finishTurnTiming({ log: false });
      bHasFrame.resolve(summary?.correlation_id ?? "");
      return summary;
    });

    const [summaryA, summaryB] = await Promise.all([runA, runB]);
    assert.ok(summaryA);
    assert.ok(summaryB);
    assert.notEqual(summaryA!.correlation_id, summaryB!.correlation_id);
    assert.equal(summaryB!.spans.b_note, 7);
    assert.ok(summaryB!.spans.b_span != null);
    assert.ok(summaryB!.marks.every((m) => m.name.startsWith("b_")));
    assert.ok(summaryA!.marks.every((m) => m.name.startsWith("a_")));
    assert.equal(await bHasFrame.promise, summaryB!.correlation_id);
  });

  await check("lifecycle shape: load → handle → luna → cas → total", () => {
    const summary = runWithTurnTiming(() => {
      beginTurnTiming();
      beginTurnSpan("authoritative_session_load");
      // simulate work
      endTurnSpan("authoritative_session_load");
      markTurnTiming("authority_session_loaded");

      beginTurnSpan("handle_user_message");
      bumpTurnSpanCount("understanding_luna_attempts");
      beginTurnSpan("understanding_luna");
      noteTurnSpanFirst("understanding_luna_ttfe_ms", 40);
      noteTurnSpanFirst("understanding_luna_ttft_ms", 55);
      endTurnSpan("understanding_luna");
      endTurnSpan("handle_user_message");

      beginTurnSpan("authoritative_session_cas");
      endTurnSpan("authoritative_session_cas");
      markTurnTiming("turn_committed");
      return finishTurnTiming({ log: false });
    });
    assert.ok(summary);
    assert.ok(summary!.total_ms >= 0);
    assert.ok(summary!.spans.authoritative_session_load != null);
    assert.ok(summary!.spans.handle_user_message != null);
    assert.ok(summary!.spans.understanding_luna != null);
    assert.ok(summary!.spans.authoritative_session_cas != null);
    assert.equal(summary!.spans.understanding_luna_ttfe_ms, 40);
    assert.equal(summary!.spans.understanding_luna_ttft_ms, 55);
    assert.equal(summary!.spans.understanding_luna_attempts, 1);
    // Unmeasured metrics must be absent (not zero-filled).
    assert.equal(summary!.spans.answer_interpretation_luna, undefined);
    assert.equal(summary!.spans.luna_pro_ttfe_ms, undefined);
    assert.equal(summary!.spans.bazi_local_rebuild, undefined);
    assert.equal(summary!.spans.ziwei_fact_pack, undefined);
  });

  await check("phase TTFE/TTFT: first-wins within phase; phases do not overwrite", () => {
    const summary = runWithTurnTiming(() => {
      beginTurnTiming();
      // Answer interpretation first attempt
      bumpTurnSpanCount("answer_interpretation_luna_attempts");
      noteTurnSpanFirst("answer_interpretation_luna_ttfe_ms", 100);
      noteTurnSpanFirst("answer_interpretation_luna_ttft_ms", 120);
      // Understanding first attempt
      bumpTurnSpanCount("understanding_luna_attempts");
      noteTurnSpanFirst("understanding_luna_ttfe_ms", 200);
      noteTurnSpanFirst("understanding_luna_ttft_ms", 220);
      // Understanding JSON retry — must keep first TTFE/TTFT, bump attempts
      bumpTurnSpanCount("understanding_luna_attempts");
      noteTurnSpanFirst("understanding_luna_ttfe_ms", 999);
      noteTurnSpanFirst("understanding_luna_ttft_ms", 999);
      return finishTurnTiming({ log: false });
    });
    assert.ok(summary);
    assert.equal(summary!.spans.answer_interpretation_luna_ttfe_ms, 100);
    assert.equal(summary!.spans.answer_interpretation_luna_ttft_ms, 120);
    assert.equal(summary!.spans.answer_interpretation_luna_attempts, 1);
    assert.equal(summary!.spans.understanding_luna_ttfe_ms, 200);
    assert.equal(summary!.spans.understanding_luna_ttft_ms, 220);
    assert.equal(summary!.spans.understanding_luna_attempts, 2);
  });

  await check("production log serialization keeps attempts keys (no _ms suffix)", () => {
    const logged: unknown[] = [];
    const originalInfo = console.info;
    console.info = (...args: unknown[]) => {
      logged.push(args[0]);
    };
    try {
      runWithTurnTiming(() => {
        beginTurnTiming();
        beginTurnSpan("understanding_luna");
        bumpTurnSpanCount("understanding_luna_attempts");
        noteTurnSpanFirst("understanding_luna_ttfe_ms", 41);
        noteTurnSpanFirst("understanding_luna_ttft_ms", 52);
        endTurnSpan("understanding_luna");
        beginTurnSpan("answer_interpretation_luna");
        bumpTurnSpanCount("answer_interpretation_luna_attempts");
        noteTurnSpanFirst("answer_interpretation_luna_ttfe_ms", 61);
        noteTurnSpanFirst("answer_interpretation_luna_ttft_ms", 72);
        endTurnSpan("answer_interpretation_luna");
        finishTurnTiming({ log: true });
      });
    } finally {
      console.info = originalInfo;
    }

    assert.equal(logged.length, 1);
    const payload = JSON.parse(String(logged[0])) as {
      event: string;
      spans: Record<string, number>;
    };
    assert.equal(payload.event, "poju_turn_timing");
    const spans = payload.spans;
    assert.equal(spans.understanding_luna_ttfe_ms, 41);
    assert.equal(spans.understanding_luna_ttft_ms, 52);
    assert.equal(spans.understanding_luna_attempts, 1);
    assert.equal(spans.answer_interpretation_luna_ttfe_ms, 61);
    assert.equal(spans.answer_interpretation_luna_ttft_ms, 72);
    assert.equal(spans.answer_interpretation_luna_attempts, 1);
    assert.equal(spans.understanding_luna_attempts_ms, undefined);
    assert.equal(spans.answer_interpretation_luna_attempts_ms, undefined);
    assert.equal(spans.luna_pro_ttfe_ms, undefined);
    assert.equal(spans.luna_pro_ttft_ms, undefined);
    // Duration spans still get `_ms` when internal key lacked it.
    assert.ok(spans.understanding_luna_ms != null);
    assert.ok(spans.answer_interpretation_luna_ms != null);
  });

  await check("lifecycle: handle throw still finishes cleanly", () => {
    let summary = null as ReturnType<typeof finishTurnTiming>;
    try {
      runWithTurnTiming(() => {
        beginTurnTiming();
        beginTurnSpan("authoritative_session_load");
        endTurnSpan("authoritative_session_load");
        beginTurnSpan("handle_user_message");
        try {
          throw new Error("handle boom");
        } finally {
          endTurnSpan("handle_user_message");
        }
      });
    } catch (e) {
      assert.equal((e as Error).message, "handle boom");
    }
    // Outer chat wrapper finishes in finally; simulate that here.
    summary = runWithTurnTiming(() => {
      beginTurnTiming();
      beginTurnSpan("handle_user_message");
      try {
        throw new Error("handle boom");
      } catch {
        endTurnSpan("handle_user_message");
        markTurnTiming("aborted_after_handle");
        return finishTurnTiming({ log: false });
      }
    });
    assert.ok(summary);
    assert.ok(summary!.spans.handle_user_message != null);
    assert.ok(summary!.marks.some((m) => m.name === "aborted_after_handle"));
  });

  await check("lifecycle: CAS failure records cas span + cas_failed mark", () => {
    const summary = runWithTurnTiming(() => {
      beginTurnTiming();
      beginTurnSpan("handle_user_message");
      endTurnSpan("handle_user_message");
      beginTurnSpan("authoritative_session_cas");
      try {
        throw new Error("cas failed");
      } catch {
        endTurnSpan("authoritative_session_cas");
        markTurnTiming("cas_failed");
        return finishTurnTiming({ log: false });
      }
    });
    assert.ok(summary);
    assert.ok(summary!.spans.authoritative_session_cas != null);
    assert.ok(summary!.marks.some((m) => m.name === "cas_failed"));
  });

  await check("lifecycle: cancel path closes timing without throw from timer", () => {
    const summary = runWithTurnTiming(() => {
      beginTurnTiming();
      beginTurnSpan("handle_user_message");
      endTurnSpan("handle_user_message");
      markTurnTiming("aborted_before_cas");
      return finishTurnTiming({ log: false });
    });
    assert.ok(summary);
    assert.ok(summary!.marks.some((m) => m.name === "aborted_before_cas"));
  });

  await check("lifecycle: idempotent return still has load span", () => {
    const summary = runWithTurnTiming(() => {
      beginTurnTiming();
      beginTurnSpan("authoritative_session_load");
      endTurnSpan("authoritative_session_load");
      markTurnTiming("idempotent_return");
      return finishTurnTiming({ log: false });
    });
    assert.ok(summary);
    assert.ok(summary!.spans.authoritative_session_load != null);
    assert.ok(summary!.marks.some((m) => m.name === "idempotent_return"));
    assert.equal(summary!.spans.handle_user_message, undefined);
    assert.equal(summary!.spans.authoritative_session_cas, undefined);
  });

  await check("incomplete prompt omits profile_id", async () => {
    const { buildPersonalProfileContext, personalProfileContextForPrompt } = await import(
      "@/lib/poju/decision-intake/personal-profile-context"
    );
    const ctx = buildPersonalProfileContext(
      {
        session_id: "s_incomplete",
        birth_submitted_in_session: true,
        matrix_payload: null,
        messages: [],
      } as never,
      new Date().toISOString(),
    );
    const prompt = personalProfileContextForPrompt(ctx);
    assert.equal(prompt.personalization_incomplete, true);
    assert.equal(prompt.status, "none");
    assert.equal(Object.prototype.hasOwnProperty.call(prompt, "profile_id"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(prompt, "structured"), false);
  });

  console.log(`\n=== Result: ${passed} passed, ${failed} failed ===\n`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
