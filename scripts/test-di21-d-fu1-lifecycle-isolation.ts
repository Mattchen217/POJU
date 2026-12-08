/**
 * DI21-D-FU1 — dual-lifecycle concurrency + SSE failure isolation.
 *
 * Exercises real `readSseAuthoritativeChat` / Session apply gate — not fixed arrays.
 *
 *   pnpm exec tsx scripts/test-di21-d-fu1-lifecycle-isolation.ts
 *
 * Mocked / static only — not live Luna E2E. DI21-E not started.
 */
import assert from "node:assert/strict";
import type { POJUSessionState } from "@/lib/poju/types";
import {
  readSseAuthoritativeChat,
  shouldApplyAuthoritativeSessionAfterSseDrain,
  type AuthoritativeChatClientInput,
  type AuthoritativeChatClientSuccess,
} from "@/lib/poju/session-authority/chat-client";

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

function sseFrame(payload: Record<string, unknown>): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function streamFromFrames(
  frames: string[],
  opts?: { throwAfterFrame?: number; error?: Error },
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (
        typeof opts?.throwAfterFrame === "number" &&
        i === opts.throwAfterFrame
      ) {
        controller.error(opts.error ?? new Error("network_drop"));
        return;
      }
      if (i >= frames.length) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(frames[i]!));
      i += 1;
    },
  });
}

function completePayload(sessionId: string, revision: number): Record<string, unknown> {
  const session = {
    session_id: sessionId,
    device_id: "dev",
    original_question: "q",
    messages: [
      {
        role: "assistant",
        content: `reply-${revision}`,
        timestamp: "2026-12-08T01:00:00.000Z",
        client_id: `asst_${revision}`,
      },
    ],
    context_collected: {},
    has_profile: false,
    profile_skipped: false,
    actions: [],
    main_delivery_done: false,
    main_delivery: null,
    tokens_used: 0,
    abuse_metrics: {
      long_input_count: 0,
      jailbreak_attempts: 0,
      duplicate_attempts: 0,
    },
    created_at: "2026-12-08T01:00:00.000Z",
    last_interaction_at: "2026-12-08T01:00:00.000Z",
    expires_at: "2027-12-08T01:00:00.000Z",
    session_revision: revision,
  } satisfies Partial<POJUSessionState>;
  return {
    type: "complete",
    response: `reply-${revision}`,
    authoritative_session: session,
    session_authority: {
      authority: "server",
      session_id: sessionId,
      revision,
      session,
    },
    session_revision: revision,
    turn_idempotent: false,
  };
}

function baseInput(
  patch: Partial<AuthoritativeChatClientInput> = {},
): AuthoritativeChatClientInput {
  return {
    session: {
      session_id: "s_fu1",
      device_id: "dev",
      original_question: "q",
      messages: [],
      context_collected: {},
      has_profile: false,
      profile_skipped: false,
      actions: [],
      main_delivery_done: false,
      main_delivery: null,
      tokens_used: 0,
      abuse_metrics: {
        long_input_count: 0,
        jailbreak_attempts: 0,
        duplicate_attempts: 0,
      },
      created_at: "2026-12-08T01:00:00.000Z",
      last_interaction_at: "2026-12-08T01:00:00.000Z",
      expires_at: "2027-12-08T01:00:00.000Z",
    } as POJUSessionState,
    user_message: "hi",
    client_turn_id: "turn_1",
    expected_revision: 0,
    locale: "zh",
    ...patch,
  };
}

async function main() {
  console.log("DI21-D-FU1 lifecycle isolation (mocked / static)\n");

  await check("gate: gen advanced → refuse Session apply after drain", () => {
    assert.equal(
      shouldApplyAuthoritativeSessionAfterSseDrain({
        aborted: false,
        turnGeneration: 1,
        currentGeneration: 2,
      }),
      false,
    );
  });

  await check("gate: same gen → allow Session apply", () => {
    assert.equal(
      shouldApplyAuthoritativeSessionAfterSseDrain({
        aborted: false,
        turnGeneration: 3,
        currentGeneration: 3,
      }),
      true,
    );
  });

  await check("gate: aborted → refuse Session apply", () => {
    assert.equal(
      shouldApplyAuthoritativeSessionAfterSseDrain({
        aborted: true,
        turnGeneration: 1,
        currentGeneration: 1,
      }),
      false,
    );
  });

  await check("N delayed drain after N+1 gen: gate blocks overwrite", () => {
    // Simulates: N primaryUnlocked, N+1 started (gen 2), N drain returns.
    const nGen = 1;
    const liveGen = 2;
    const wouldOverwrite = shouldApplyAuthoritativeSessionAfterSseDrain({
      aborted: false,
      turnGeneration: nGen,
      currentGeneration: liveGen,
    });
    assert.equal(wouldOverwrite, false);
  });

  await check("Primary complete then reader network error → Primary success", async () => {
    const analysisEvents: string[] = [];
    let primaryCb: AuthoritativeChatClientSuccess | null = null;
    const body = streamFromFrames(
      [
        sseFrame(completePayload("s_fu1", 1)),
        sseFrame({
          type: "personal_analysis_pending",
          source_turn_id: "turn_1",
          status: "pending",
        }),
      ],
      { throwAfterFrame: 2, error: new Error("socket_reset") },
    );
    // throwAfterFrame: after 2 frames pulled, next pull errors.
    // Frame 0 complete, frame 1 pending, then error on third pull.
    const body2 = streamFromFrames(
      [
        sseFrame(completePayload("s_fu1", 1)),
        sseFrame({
          type: "personal_analysis_pending",
          source_turn_id: "turn_1",
          attempt_id: "attempt_fu1_1",
          attempt_started_at: "2026-01-01T00:00:00.000Z",
          attempt_seq: 1,
          assistant_message_id: "asst_1",
          status: "pending",
        }),
      ],
      { throwAfterFrame: 2, error: new Error("socket_reset") },
    );
    void body;
    const response = new Response(body2, {
      headers: { "Content-Type": "text/event-stream" },
    });
    const result = await readSseAuthoritativeChat(
      response,
      baseInput({
        onPrimaryComplete: (s) => {
          primaryCb = s;
        },
        onPersonalAnalysisEvent: (e) => {
          analysisEvents.push(e.type);
        },
      }),
    );
    assert.equal(result.ok, true);
    assert.equal(result.session_revision, 1);
    assert.ok(primaryCb);
    assert.equal(primaryCb!.session_revision, 1);
    assert.ok(
      analysisEvents.includes("personal_analysis_failed") ||
        analysisEvents.includes("personal_analysis_interrupted"),
    );
  });

  await check("Primary complete then AbortSignal → Primary success + interrupted", async () => {
    const analysisEvents: string[] = [];
    const ac = new AbortController();
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
        const encoder = new TextEncoder();
        controller.enqueue(encoder.encode(sseFrame(completePayload("s_fu1", 2))));
        controller.enqueue(
          encoder.encode(
            sseFrame({
              type: "personal_analysis_pending",
              source_turn_id: "turn_2",
              attempt_id: "attempt_fu1_2",
              attempt_started_at: "2026-01-01T00:00:00.000Z",
              attempt_seq: 1,
              assistant_message_id: "asst_2",
              status: "pending",
            }),
          ),
        );
      },
    });
    const response = new Response(body, {
      headers: { "Content-Type": "text/event-stream" },
    });
    const result = await readSseAuthoritativeChat(
      response,
      baseInput({
        signal: ac.signal,
        onPersonalAnalysisEvent: (e) => {
          analysisEvents.push(e.type);
          // Abort only after pending identity is observed (FU2 requires it for terminal).
          if (e.type === "personal_analysis_pending") {
            ac.abort();
            streamController?.error(
              Object.assign(new Error("aborted"), { name: "AbortError" }),
            );
          }
        },
      }),
    );
    assert.equal(result.ok, true);
    assert.equal(result.session_revision, 2);
    assert.ok(analysisEvents.includes("personal_analysis_interrupted"));
  });

  await check("reader error before Primary complete → still fails", async () => {
    const body = streamFromFrames([], {
      throwAfterFrame: 0,
      error: new Error("connect_reset_before_complete"),
    });
    const response = new Response(body, {
      headers: { "Content-Type": "text/event-stream" },
    });
    await assert.rejects(
      () => readSseAuthoritativeChat(response, baseInput()),
      /connect_reset_before_complete/,
    );
  });

  await check("normal analysis complete path keeps turn binding", async () => {
    const analysisEvents: Array<Record<string, unknown>> = [];
    const frames = [
      sseFrame(completePayload("s_fu1", 5)),
      sseFrame({
        type: "personal_analysis_pending",
        source_turn_id: "turn_5",
        attempt_id: "attempt_5",
        attempt_started_at: "2026-01-01T00:00:00.000Z",
        attempt_seq: 1,
        assistant_message_id: "asst_5",
        status: "pending",
      }),
      sseFrame({
        type: "personal_analysis_completed",
        source_turn_id: "turn_5",
        analysis_id: "pfa_5",
        attempt_id: "attempt_5",
        attempt_started_at: "2026-01-01T00:00:00.000Z",
        attempt_seq: 1,
        assistant_message_id: "asst_5",
        status: "available",
        artifact: { analysis_id: "pfa_5", source_turn_id: "turn_5" },
      }),
    ];
    const response = new Response(streamFromFrames(frames), {
      headers: { "Content-Type": "text/event-stream" },
    });
    const result = await readSseAuthoritativeChat(
      response,
      baseInput({
        onPersonalAnalysisEvent: (e) => {
          analysisEvents.push({ ...e });
        },
      }),
    );
    assert.equal(result.ok, true);
    assert.equal(result.session_revision, 5);
    const completed = analysisEvents.find(
      (e) => e.type === "personal_analysis_completed",
    );
    assert.ok(completed);
    assert.equal(completed!.source_turn_id, "turn_5");
    assert.equal(completed!.assistant_message_id, "asst_5");
    assert.equal(completed!.analysis_id, "pfa_5");
  });

  console.log(`\nDI21-D-FU1 done: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
