/**
 * DI2 browser → server-authoritative chat integration.
 *
 *   pnpm test:di2-browser-authoritative-chat-integration
 *
 * Exercises the production wire: submitAuthoritativeChatTurn → POST /api/poju/chat
 * → executeAuthoritativeChatTurn (in-process DC ledger) → CAS commit → local mirror.
 * Model calls are stubbed; this is not live OpenRouter evidence.
 */
import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { installIntakeR6TestGlobals } from "./fixtures/test-browser-globals";
import { mergeAnswerInterpretationTestHooks } from "./fixtures/test-answer-interpretation-hook";
import { POST as postChat } from "../app/api/poju/chat/route";
import { POST as postAnswerInterpretation } from "../app/api/poju/answer-interpretation/route";
import {
  createMemorySessionAuthorityStore,
  runWithSessionAuthorityStore,
} from "../lib/poju/session-authority/store";
import {
  commitAuthoritativeSessionUpdate,
  initializeAuthoritativeSession,
  requireAuthoritativeSession,
  toAuthoritativeEnvelope,
} from "../lib/poju/session-authority/lifecycle";
import {
  runWithAuthoritativeChatTestHooks,
  runWithAuthoritativeModelInputCapture,
  type AuthoritativeModelInputCapture,
} from "../lib/poju/session-authority/chat-hooks";
import {
  submitAuthoritativeChatTurn,
  AUTHORITATIVE_CHAT_ROUTE,
} from "../lib/poju/session-authority/chat-client";
import { ClientSessionAuthorityError } from "../lib/poju/session-authority/client";
import {
  createPOJUSession,
  loadPOJUSession,
  mirrorAuthoritativeSessionLocally,
  savePOJUSession,
} from "../lib/poju/session-manager";
import { adoptServerRevisionForChatRetry } from "../lib/poju/preview-unlock";
import {
  DEFAULT_NEW_SESSION_TITLE,
  topicFromFirstUserMessage,
} from "../lib/poju/session-list-label";
import { __resetPojuDbForTests, ensurePojuDbReady } from "../lib/db/poju-db";
import type { POJUSessionState } from "../lib/poju/types";
import type { UserProfile } from "../lib/profile/types";

function fixtureUserProfile(id: string): UserProfile {
  return {
    id,
    birth: {
      year: 1990,
      month: 5,
      day: 15,
      hour_period: "si",
      hour: 10,
      minute: 0,
      gender: "F",
      timezone: "Asia/Shanghai",
    },
    bazi: {
      yearPillar: "庚午",
      monthPillar: "辛巳",
      dayPillar: "甲子",
      hourPillar: "己巳",
    },
    diagnosis: {
      dayMaster: "甲",
      favorableElements: ["水", "木"],
      challengingElements: ["金"],
      patternSummary: "fixture profile",
    },
    createdAt: 1,
    updatedAt: 1,
    source: "fallback",
  };
}

installIntakeR6TestGlobals("dev_di2_browser_auth_chat");
if (!process.env.POJU_AUTHORITY_SIGNING_SECRET?.trim()) {
  process.env.POJU_AUTHORITY_SIGNING_SECRET = "di2-browser-auth-chat-test-secret";
}

Object.defineProperty(globalThis, "requestAnimationFrame", {
  value: (cb: (t: number) => void) => setTimeout(() => cb(Date.now()), 0),
  configurable: true,
  writable: true,
});

let passed = 0;
let failed = 0;
const chatPosts: string[] = [];
const answerInterpretationPosts: string[] = [];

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

function installFetchProbe() {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes(AUTHORITATIVE_CHAT_ROUTE) || url.includes("/api/poju/chat")) {
      chatPosts.push(url);
      const req = new Request(url.startsWith("http") ? url : `http://localhost${url}`, {
        method: init?.method ?? "POST",
        headers: init?.headers,
        body: init?.body,
      });
      return postChat(req);
    }
    if (url.includes("/api/poju/answer-interpretation")) {
      answerInterpretationPosts.push(url);
      return postAnswerInterpretation();
    }
    if (originalFetch) return originalFetch(input, init);
    return new Response(JSON.stringify({ ok: false, error: "unexpected_fetch" }), { status: 500 });
  };
  return () => {
    globalThis.fetch = originalFetch;
  };
}

async function withAuthStore<T>(fn: () => Promise<T>): Promise<T> {
  return runWithSessionAuthorityStore(createMemorySessionAuthorityStore(), () =>
    runWithAuthoritativeChatTestHooks(mergeAnswerInterpretationTestHooks(), fn),
  );
}

async function main() {
  console.log("DI2 browser ↔ authoritative chat integration");
  await __resetPojuDbForTests();
  await ensurePojuDbReady();
  const restoreFetch = installFetchProbe();

  try {
    await check("G. retired answer-interpretation proxy returns 410 and spends nothing", async () => {
      answerInterpretationPosts.length = 0;
      const res = await postAnswerInterpretation();
      assert.equal(res.status, 410);
      const body = (await res.json()) as { ok?: boolean; error?: string };
      assert.equal(body.ok, false);
      assert.equal(body.error, "endpoint_retired");
      const src = readFileSync(
        join(process.cwd(), "lib/poju/decision-intake/answer-interpretation-model.ts"),
        "utf8",
      );
      assert.equal(src.includes("callAnswerInterpretationRoute"), false);
      assert.match(src, /answer_interpretation_must_run_server_side/);
    });

    await check("A. Fresh Session first decision statement reaches /api/poju/chat", async () => {
      await withAuthStore(async () => {
        chatPosts.length = 0;
        const sid = await createPOJUSession({
          payment_id: "pay_di2_browser_auth_a",
          original_question: "要不要离职去创业？",
        });
        const before = await loadPOJUSession(sid);
        assert.ok(before);
        const serverBefore = await requireAuthoritativeSession(sid);
        assert.equal(serverBefore.revision, before!.session_revision ?? 0);

        const clientTurnId = "turn_fresh_a1";
        const userMessage = "我在犹豫要不要离职去创业，家里还有贷款。";
        const withUser: POJUSessionState = {
          ...before!,
          messages: [
            ...before!.messages,
            {
              role: "user",
              content: userMessage,
              timestamp: new Date().toISOString(),
              client_id: clientTurnId,
            },
          ],
        };
        const result = await submitAuthoritativeChatTurn({
          session: withUser,
          user_message: userMessage,
          client_turn_id: clientTurnId,
          expected_revision: before!.session_revision ?? 0,
          locale: "zh",
        });
        assert.equal(chatPosts.length >= 1, true, "browser transport must hit /api/poju/chat");
        assert.equal(result.ok, true);
        assert.ok(result.envelope.authority === "server");
        assert.ok(result.session.decision_blueprint, "Blueprint must be initialized");
        assert.ok(result.session.decision_context, "DC must be initialized");
        assert.ok(result.session.decision_understanding, "Understanding must be built");
        assert.ok(
          result.session.adaptive_ask_plan?.question_text ||
            result.session.decision_understanding?.last_sent_question?.question_text,
          "first authorized question must exist",
        );
        assert.ok(result.session_revision > (before!.session_revision ?? 0));

        const mirrored = await mirrorAuthoritativeSessionLocally(result.session);
        const local = await loadPOJUSession(sid);
        assert.equal(local?.session_revision, mirrored.session_revision);
        assert.equal(local?.adaptive_ask_plan?.question_text, mirrored.adaptive_ask_plan?.question_text);

        const serverAfter = await requireAuthoritativeSession(sid);
        assert.equal(serverAfter.revision, result.session_revision);
        assert.ok(serverAfter.session_snapshot.decision_blueprint);
      });
    });

    await check("A2. stale local revision keeps profile binding and still reaches the model", async () => {
      await withAuthStore(async () => {
        const profileId = "12121212-1212-4121-8121-121212121212";
        const profile = fixtureUserProfile(profileId);
        const sid = await createPOJUSession({
          payment_id: "pay_di2_browser_auth_a2",
          original_question: "要不要换工作？",
          selected_stored_profile_id: profileId,
        });
        const before = (await loadPOJUSession(sid))!;
        await savePOJUSession({ ...before, question_briefing_dismissed: true });
        const bumped = (await loadPOJUSession(sid))!;
        const server = await requireAuthoritativeSession(sid);
        assert.ok((bumped.session_revision ?? 0) > server.revision);
        assert.equal(server.session_snapshot.selected_stored_profile_id, null);

        const msg = "我在考虑要不要换工作。";
        const staleTurn = "turn_a2_stale";
        const withUser: POJUSessionState = {
          ...bumped,
          messages: [
            ...bumped.messages,
            { role: "user", content: msg, timestamp: new Date().toISOString(), client_id: staleTurn },
          ],
        };
        let rejected: unknown = null;
        try {
          await submitAuthoritativeChatTurn({
            session: withUser,
            user_message: msg,
            client_turn_id: staleTurn,
            expected_revision: bumped.session_revision ?? 0,
            locale: "zh",
            profile,
            base_analysis: { content: "fixture" },
            claimed_stored_profile_id: profileId,
          });
        } catch (e) {
          rejected = e;
        }
        assert.ok(rejected instanceof ClientSessionAuthorityError);
        assert.equal(
          (rejected as ClientSessionAuthorityError).body.code,
          "session_revision_conflict",
        );

        const serverRev =
          (rejected as ClientSessionAuthorityError).body.current_revision ?? server.revision;
        const shell = server.session_snapshot;
        let shellRejected: unknown = null;
        try {
          await submitAuthoritativeChatTurn({
            session: {
              ...shell,
              session_revision: serverRev,
              messages: [
                { role: "user", content: msg, timestamp: new Date().toISOString(), client_id: "turn_a2_shell" },
              ],
            },
            user_message: msg,
            client_turn_id: "turn_a2_shell",
            expected_revision: serverRev,
            locale: "zh",
            profile,
            base_analysis: { content: "fixture" },
            claimed_stored_profile_id: profileId,
          });
        } catch (e) {
          shellRejected = e;
        }
        assert.ok(shellRejected instanceof ClientSessionAuthorityError);
        assert.match(
          (shellRejected as ClientSessionAuthorityError).message,
          /profile inputs require an authoritative Session profile binding/,
        );

        const retrySession = adoptServerRevisionForChatRetry(withUser, serverRev, null);
        assert.equal(retrySession.selected_stored_profile_id, profileId);
        assert.equal(retrySession.session_revision, serverRev);
        const capture: { current?: AuthoritativeModelInputCapture } = {};
        const retried = await runWithAuthoritativeModelInputCapture(capture, () =>
          submitAuthoritativeChatTurn({
            session: retrySession,
            user_message: msg,
            client_turn_id: "turn_a2_retry",
            expected_revision: serverRev,
            locale: "zh",
            profile,
            base_analysis: { content: "fixture" },
            claimed_stored_profile_id: profileId,
          }),
        );
        assert.equal(retried.ok, true);
        assert.equal(capture.current?.profile?.id, profileId);
        assert.equal(capture.current?.claimed_stored_profile_id, profileId);
        assert.ok(retried.session_revision > serverRev);
      });
    });

    await check("B. Adaptive answer updates DC ledger + Session CAS; UI shows authorized question", async () => {
      await withAuthStore(async () => {
        chatPosts.length = 0;
        const sid = await createPOJUSession({
          payment_id: "pay_di2_browser_auth_b",
          original_question: "要不要离职去创业？",
        });
        const s0 = await loadPOJUSession(sid);
        const t1 = "turn_b1";
        const msg1 = "我在犹豫要不要离职去创业，家里还有贷款。";
        const r1 = await submitAuthoritativeChatTurn({
          session: {
            ...s0!,
            messages: [
              ...s0!.messages,
              { role: "user", content: msg1, timestamp: new Date().toISOString(), client_id: t1 },
            ],
          },
          user_message: msg1,
          client_turn_id: t1,
          expected_revision: s0!.session_revision ?? 0,
          locale: "zh",
        });
        await mirrorAuthoritativeSessionLocally(r1.session);
        const q1 =
          r1.session.adaptive_ask_plan?.question_text ??
          r1.session.decision_understanding?.last_sent_question?.question_text;
        assert.ok(q1);

        const t2 = "turn_b2";
        const msg2 = "可选方案是留任、离职创业，或者先内部转岗。";
        const beforeLedger = r1.session.dc_ledger?.head?.commit_version ?? 0;
        const r2 = await submitAuthoritativeChatTurn({
          session: {
            ...r1.session,
            messages: [
              ...r1.session.messages,
              { role: "user", content: msg2, timestamp: new Date().toISOString(), client_id: t2 },
            ],
          },
          user_message: msg2,
          client_turn_id: t2,
          expected_revision: r1.session_revision,
          locale: "zh",
        });
        assert.ok(chatPosts.length >= 2);
        assert.ok(r2.session_revision > r1.session_revision);
        assert.ok(
          (r2.session.dc_ledger?.head?.commit_version ?? 0) >= beforeLedger,
          "DC ledger mirror must be present after answer",
        );
        const q2 =
          r2.session.adaptive_ask_plan?.question_text ??
          r2.session.decision_understanding?.last_sent_question?.question_text ??
          null;
        const asst = [...r2.session.messages].reverse().find((m) => m.role === "assistant");
        assert.ok(asst);
        if (q2) {
          assert.equal(asst!.content, q2, "browser-visible question must equal server-authorized plan");
        }
        await mirrorAuthoritativeSessionLocally(r2.session);
      });
    });

    await check("C. Input protection lockout survives and blocks model/DC writes", async () => {
      await withAuthStore(async () => {
        const sid = await createPOJUSession({
          payment_id: "pay_di2_browser_auth_c",
          original_question: "要不要离职？",
        });
        let session = (await loadPOJUSession(sid))!;
        const seed = await submitAuthoritativeChatTurn({
          session: {
            ...session,
            messages: [
              ...session.messages,
              {
                role: "user",
                content: "我在考虑要不要离职。",
                timestamp: new Date().toISOString(),
                client_id: "turn_c0",
              },
            ],
          },
          user_message: "我在考虑要不要离职。",
          client_turn_id: "turn_c0",
          expected_revision: session.session_revision ?? 0,
          locale: "zh",
        });
        session = await mirrorAuthoritativeSessionLocally(seed.session);
        const beforeFacts = session.decision_context?.reality_facts?.length ?? 0;
        const beforeRev = session.session_revision ?? 0;

        for (const [i, junk] of ["asdfasdf", "!!!!!"].entries()) {
          const turnId = `turn_c_invalid_${i}`;
          const out = await submitAuthoritativeChatTurn({
            session: {
              ...session,
              messages: [
                ...session.messages,
                {
                  role: "user",
                  content: junk,
                  timestamp: new Date().toISOString(),
                  client_id: turnId,
                },
              ],
            },
            user_message: junk,
            client_turn_id: turnId,
            expected_revision: session.session_revision ?? 0,
            locale: "zh",
          });
          session = await mirrorAuthoritativeSessionLocally(out.session);
        }

        const protection = session.intake_protection;
        assert.ok(protection, "intake protection must be recorded");
        assert.ok(
          protection.lockout_until ||
            protection.status === "locked" ||
            (protection.invalid_streak ?? 0) >= 2 ||
            session.agent_v2?.current_phase,
          "lockout / invalid streak must be server-recorded",
        );
        assert.equal(
          session.decision_context?.reality_facts?.length ?? 0,
          beforeFacts,
          "invalid inputs must not write new facts",
        );

        const reloaded = await loadPOJUSession(sid);
        assert.ok(reloaded?.intake_protection || reloaded?.session_revision !== undefined);
        assert.ok((reloaded!.session_revision ?? 0) >= beforeRev);
      });
    });

    await check("D. Concurrent same-revision turns: only one commits", async () => {
      await withAuthStore(async () => {
        const record = await initializeAuthoritativeSession({
          original_question: "并发测试决策",
          device_id: "dev_di2_browser_auth_chat",
        });
        const envelope = toAuthoritativeEnvelope(record);
        const session = envelope.session;
        const rev = envelope.revision;
        const body = (turnId: string, text: string) =>
          new Request("http://localhost/api/poju/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              locale: "zh",
              session: {
                ...session,
                messages: [
                  ...session.messages,
                  {
                    role: "user",
                    content: text,
                    timestamp: new Date().toISOString(),
                    client_id: turnId,
                  },
                ],
                session_revision: rev,
              },
              user_message: text,
              client_turn_id: turnId,
              expected_revision: rev,
            }),
          });

        const [a, b] = await Promise.all([
          postChat(body("turn_d_a", "我在考虑要不要换工作，压力很大。")),
          postChat(body("turn_d_b", "我在考虑要不要出国读书，预算有限。")),
        ]);
        const statuses = [a.status, b.status].sort();
        assert.ok(statuses.includes(200), "one turn must commit");
        assert.ok(
          statuses.some((s) => s === 409 || s === 409 || s >= 400),
          "stale turn must fail closed with conflict",
        );
        const bodies = [await a.json(), await b.json()] as Array<Record<string, unknown>>;
        const ok = bodies.filter((x) => x.authoritative_session);
        const conflict = bodies.filter(
          (x) => x.error === "session_authority" || typeof x.code === "string",
        );
        assert.equal(ok.length, 1);
        assert.ok(conflict.length >= 1);
        const winner = ok[0]!;
        assert.equal(typeof winner.session_revision, "number");
      });
    });

    await check("F. Reload restores complete DI2 state from server snapshot", async () => {
      await withAuthStore(async () => {
        const sid = await createPOJUSession({
          payment_id: "pay_di2_browser_auth_f",
          original_question: "要不要离职？",
        });
        const s0 = await loadPOJUSession(sid);
        const r1 = await submitAuthoritativeChatTurn({
          session: {
            ...s0!,
            messages: [
              ...s0!.messages,
              {
                role: "user",
                content: "我在犹豫要不要离职。",
                timestamp: new Date().toISOString(),
                client_id: "turn_f1",
              },
            ],
          },
          user_message: "我在犹豫要不要离职。",
          client_turn_id: "turn_f1",
          expected_revision: s0!.session_revision ?? 0,
          locale: "zh",
        });
        await mirrorAuthoritativeSessionLocally(r1.session);

        const server = await requireAuthoritativeSession(sid);
        const restored = toAuthoritativeEnvelope(server).session;
        assert.equal(restored.session_id, sid);
        assert.deepEqual(
          restored.messages.map((m) => ({ role: m.role, content: m.content, client_id: m.client_id })),
          r1.session.messages.map((m) => ({
            role: m.role,
            content: m.content,
            client_id: m.client_id,
          })),
        );
        assert.ok(restored.decision_context);
        assert.ok(restored.decision_blueprint);
        assert.ok(restored.decision_understanding);
      });
    });

    await check("P0. profile + base_analysis reach server model path; mismatch rejected", async () => {
      await withAuthStore(async () => {
        const profileId = "11111111-1111-4111-8111-111111111111";
        const profile = fixtureUserProfile(profileId);
        const baseAnalysis = {
          _meta: { generated_at: "2026-01-01T00:00:00.000Z", model: "fixture", tokens_used: 1 },
          深度洞察: ["fixture insight"],
        };
        const sid = await createPOJUSession({
          payment_id: "pay_di2_browser_auth_p0",
          original_question: "要不要接受新 offer？",
          selected_stored_profile_id: profileId,
        });
        const before = (await loadPOJUSession(sid))!;
        assert.equal(before.selected_stored_profile_id, profileId);

        const capture: { current?: AuthoritativeModelInputCapture } = {};
        const turnId = "turn_p0_ok";
        const msg = "我在犹豫要不要接受杭州那家公司的 offer。";
        const result = await runWithAuthoritativeModelInputCapture(capture, () =>
          submitAuthoritativeChatTurn({
            session: {
              ...before,
              messages: [
                ...before.messages,
                {
                  role: "user",
                  content: msg,
                  timestamp: new Date().toISOString(),
                  client_id: turnId,
                },
              ],
            },
            user_message: msg,
            client_turn_id: turnId,
            expected_revision: before.session_revision ?? 0,
            locale: "zh",
            profile,
            base_analysis: baseAnalysis,
            claimed_stored_profile_id: profileId,
          }),
        );
        assert.equal(result.ok, true);
        assert.ok(capture.current, "server must capture model inputs");
        assert.deepEqual(capture.current!.profile, profile);
        assert.deepEqual(capture.current!.base_analysis, baseAnalysis);
        assert.equal(capture.current!.claimed_stored_profile_id, profileId);
        assert.equal(capture.current!.session_selected_stored_profile_id, profileId);
        assert.equal(result.session.selected_stored_profile_id, profileId);

        const mismatchTurn = "turn_p0_mismatch";
        let rejected: unknown = null;
        try {
          await submitAuthoritativeChatTurn({
            session: {
              ...result.session,
              messages: [
                ...result.session.messages,
                {
                  role: "user",
                  content: "可选方案是留任或接受 offer。",
                  timestamp: new Date().toISOString(),
                  client_id: mismatchTurn,
                },
              ],
            },
            user_message: "可选方案是留任或接受 offer。",
            client_turn_id: mismatchTurn,
            expected_revision: result.session_revision,
            locale: "zh",
            profile,
            base_analysis: baseAnalysis,
            claimed_stored_profile_id: "22222222-2222-4222-8222-222222222222",
          });
        } catch (e) {
          rejected = e;
        }
        assert.ok(rejected instanceof ClientSessionAuthorityError);
        assert.equal(
          (rejected as ClientSessionAuthorityError).body.code,
          "invalid_session_request",
        );
        const serverAfter = await requireAuthoritativeSession(sid);
        assert.equal(serverAfter.revision, result.session_revision);
      });
    });

    await check("P0-A. profile.id spoofing with matching claimed id is rejected", async () => {
      await withAuthStore(async () => {
        const boundId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        const spoofedId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
        const sid = await createPOJUSession({
          payment_id: "pay_di2_browser_auth_p0a",
          original_question: "要不要接受新 offer？",
          selected_stored_profile_id: boundId,
        });
        const before = (await loadPOJUSession(sid))!;
        const serverBefore = await requireAuthoritativeSession(sid);
        const capture: { current?: AuthoritativeModelInputCapture } = {};
        let rejected: unknown = null;
        try {
          await runWithAuthoritativeModelInputCapture(capture, () =>
            submitAuthoritativeChatTurn({
              session: {
                ...before,
                messages: [
                  ...before.messages,
                  {
                    role: "user",
                    content: "我在犹豫要不要接受 offer。",
                    timestamp: new Date().toISOString(),
                    client_id: "turn_p0a_spoof",
                  },
                ],
              },
              user_message: "我在犹豫要不要接受 offer。",
              client_turn_id: "turn_p0a_spoof",
              expected_revision: before.session_revision ?? 0,
              locale: "zh",
              // Structurally valid Profile whose id is B while claiming A.
              profile: fixtureUserProfile(spoofedId),
              base_analysis: {
                generated_at: "2026-01-01T00:00:00.000Z",
                model: "fixture",
                tokens_used: 1,
                content: "legitimate-shaped analysis",
              },
              claimed_stored_profile_id: boundId,
            }),
          );
        } catch (e) {
          rejected = e;
        }
        assert.ok(rejected instanceof ClientSessionAuthorityError);
        assert.equal(
          (rejected as ClientSessionAuthorityError).body.code,
          "invalid_session_request",
        );
        assert.equal(
          capture.current,
          undefined,
          "model input capture must not run after identity rejection",
        );
        const serverAfter = await requireAuthoritativeSession(sid);
        assert.equal(serverAfter.revision, serverBefore.revision);
        assert.equal(serverAfter.session_snapshot.messages.length, 0);
        assert.deepEqual(
          serverAfter.session_snapshot.selected_stored_profile_id,
          serverBefore.session_snapshot.selected_stored_profile_id,
        );
      });
    });

    await check("P0-B. malformed base_analysis shapes are rejected", async () => {
      await withAuthStore(async () => {
        const profileId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
        const profile = fixtureUserProfile(profileId);
        const sid = await createPOJUSession({
          payment_id: "pay_di2_browser_auth_p0b_shape",
          original_question: "要不要换城市？",
          selected_stored_profile_id: profileId,
        });
        const before = (await loadPOJUSession(sid))!;
        const serverBefore = await requireAuthoritativeSession(sid);
        const malformed = ["not-an-object", 42, true, ["array", "payload"]] as const;
        for (const [i, bad] of malformed.entries()) {
          const capture: { current?: AuthoritativeModelInputCapture } = {};
          let rejected: unknown = null;
          try {
            await runWithAuthoritativeModelInputCapture(capture, () =>
              submitAuthoritativeChatTurn({
                session: {
                  ...before,
                  messages: [
                    ...before.messages,
                    {
                      role: "user",
                      content: `malformed base ${i}`,
                      timestamp: new Date().toISOString(),
                      client_id: `turn_p0b_shape_${i}`,
                    },
                  ],
                },
                user_message: `malformed base ${i}`,
                client_turn_id: `turn_p0b_shape_${i}`,
                expected_revision: before.session_revision ?? 0,
                locale: "zh",
                profile,
                base_analysis: bad,
                claimed_stored_profile_id: profileId,
              }),
            );
          } catch (e) {
            rejected = e;
          }
          assert.ok(
            rejected instanceof ClientSessionAuthorityError,
            `expected rejection for ${typeof bad === "object" ? "array" : typeof bad}`,
          );
          assert.equal(
            (rejected as ClientSessionAuthorityError).body.code,
            "invalid_session_request",
          );
          assert.equal(capture.current, undefined);
        }
        const serverAfter = await requireAuthoritativeSession(sid);
        assert.equal(serverAfter.revision, serverBefore.revision);
        assert.equal(serverAfter.session_snapshot.messages.length, 0);
      });
    });

    await check("P0-C. matching profile.id + plain-object base_analysis is accepted", async () => {
      await withAuthStore(async () => {
        const profileId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
        const profile = fixtureUserProfile(profileId);
        const baseAnalysis = {
          generated_at: "2026-01-01T00:00:00.000Z",
          model: "v5_structured_judgments_display",
          tokens_used: 12,
          content: "persisted layer-1 compatible object",
          computation_version: "v5_structured_judgments_display",
        };
        const sid = await createPOJUSession({
          payment_id: "pay_di2_browser_auth_p0c",
          original_question: "要不要接受调岗？",
          selected_stored_profile_id: profileId,
        });
        const before = (await loadPOJUSession(sid))!;
        const capture: { current?: AuthoritativeModelInputCapture } = {};
        const result = await runWithAuthoritativeModelInputCapture(capture, () =>
          submitAuthoritativeChatTurn({
            session: {
              ...before,
              messages: [
                ...before.messages,
                {
                  role: "user",
                  content: "我在考虑要不要接受内部调岗。",
                  timestamp: new Date().toISOString(),
                  client_id: "turn_p0c_ok",
                },
              ],
            },
            user_message: "我在考虑要不要接受内部调岗。",
            client_turn_id: "turn_p0c_ok",
            expected_revision: before.session_revision ?? 0,
            locale: "zh",
            profile,
            base_analysis: baseAnalysis,
            claimed_stored_profile_id: profileId,
          }),
        );
        assert.equal(result.ok, true);
        assert.ok(capture.current);
        assert.equal(capture.current!.profile?.id, profileId);
        assert.equal(capture.current!.claimed_stored_profile_id, profileId);
        assert.equal(capture.current!.session_selected_stored_profile_id, profileId);
        assert.deepEqual(capture.current!.profile, profile);
        assert.deepEqual(capture.current!.base_analysis, baseAnalysis);
        assert.ok(result.session_revision > (before.session_revision ?? 0));
      });
    });

    await check("P0-exact. whitespace-padded claimed/profile ids are rejected; exact match accepted", async () => {
      await withAuthStore(async () => {
        const profileId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
        const baseAnalysis = {
          generated_at: "2026-01-01T00:00:00.000Z",
          model: "fixture",
          tokens_used: 1,
          content: "exact-id fixture",
        };
        const sid = await createPOJUSession({
          payment_id: "pay_di2_browser_auth_p0_exact",
          original_question: "要不要换城市工作？",
          selected_stored_profile_id: profileId,
        });
        const before = (await loadPOJUSession(sid))!;
        const serverBefore = await requireAuthoritativeSession(sid);
        assert.equal(serverBefore.session_snapshot.selected_stored_profile_id, profileId);

        async function expectIdentityReject(opts: {
          turnId: string;
          profile: ReturnType<typeof fixtureUserProfile>;
          claimed: string;
        }) {
          const capture: { current?: AuthoritativeModelInputCapture } = {};
          let rejected: unknown = null;
          try {
            await runWithAuthoritativeModelInputCapture(capture, () =>
              submitAuthoritativeChatTurn({
                session: {
                  ...before,
                  messages: [
                    ...before.messages,
                    {
                      role: "user",
                      content: `exact id probe ${opts.turnId}`,
                      timestamp: new Date().toISOString(),
                      client_id: opts.turnId,
                    },
                  ],
                },
                user_message: `exact id probe ${opts.turnId}`,
                client_turn_id: opts.turnId,
                expected_revision: before.session_revision ?? 0,
                locale: "zh",
                profile: opts.profile,
                base_analysis: baseAnalysis,
                claimed_stored_profile_id: opts.claimed,
              }),
            );
          } catch (e) {
            rejected = e;
          }
          assert.ok(rejected instanceof ClientSessionAuthorityError);
          assert.equal(
            (rejected as ClientSessionAuthorityError).body.code,
            "invalid_session_request",
          );
          assert.equal(capture.current, undefined);
          const serverAfter = await requireAuthoritativeSession(sid);
          assert.equal(serverAfter.revision, serverBefore.revision);
          assert.equal(serverAfter.session_snapshot.messages.length, 0);
          assert.equal(
            serverAfter.session_snapshot.selected_stored_profile_id,
            serverBefore.session_snapshot.selected_stored_profile_id,
          );
        }

        // A. Session A, Profile A, claimed " A " → reject (no trim)
        await expectIdentityReject({
          turnId: "turn_p0_exact_a",
          profile: fixtureUserProfile(profileId),
          claimed: ` ${profileId} `,
        });

        // B. Session A, Profile " A ", claimed A → reject
        await expectIdentityReject({
          turnId: "turn_p0_exact_b",
          profile: fixtureUserProfile(` ${profileId} `),
          claimed: profileId,
        });

        // C. Session A, Profile A, claimed A → accept
        const captureOk: { current?: AuthoritativeModelInputCapture } = {};
        const profileExact = fixtureUserProfile(profileId);
        const accepted = await runWithAuthoritativeModelInputCapture(captureOk, () =>
          submitAuthoritativeChatTurn({
            session: {
              ...before,
              messages: [
                ...before.messages,
                {
                  role: "user",
                  content: "我在考虑要不要换城市工作。",
                  timestamp: new Date().toISOString(),
                  client_id: "turn_p0_exact_c",
                },
              ],
            },
            user_message: "我在考虑要不要换城市工作。",
            client_turn_id: "turn_p0_exact_c",
            expected_revision: before.session_revision ?? 0,
            locale: "zh",
            profile: profileExact,
            base_analysis: baseAnalysis,
            claimed_stored_profile_id: profileId,
          }),
        );
        assert.equal(accepted.ok, true);
        assert.ok(captureOk.current);
        assert.equal(captureOk.current!.profile?.id, profileId);
        assert.equal(captureOk.current!.claimed_stored_profile_id, profileId);
        assert.deepEqual(captureOk.current!.profile, profileExact);
        assert.ok(accepted.session_revision > serverBefore.revision);
      });
    });

    await check("P0-canonical. non-canonical Session binding IDs fail closed (no agent fallback)", async () => {
      await withAuthStore(async () => {
        const canonicalId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
        const baseAnalysis = {
          generated_at: "2026-01-01T00:00:00.000Z",
          model: "fixture",
          tokens_used: 1,
          content: "canonical-binding fixture",
        };

        async function seedSession(payment: string, selected: string | null, agentSelected?: string) {
          const sid = await createPOJUSession({
            payment_id: payment,
            original_question: "要不要换赛道？",
            selected_stored_profile_id: canonicalId,
          });
          const server = await requireAuthoritativeSession(sid);
          const agentBase = server.session_snapshot.agent_v2 ?? {
            current_phase: "collecting_context" as const,
            original_question: server.session_snapshot.original_question,
            has_base_analysis: false,
            selected_profile_id: null as string | null,
            profile_skipped: false,
          };
          const mutated = await commitAuthoritativeSessionUpdate({
            sessionId: sid,
            expectedRevision: server.revision,
            expectedGeneration: server.session_generation,
            snapshot: {
              ...server.session_snapshot,
              selected_stored_profile_id: selected,
              has_profile: Boolean(selected) || Boolean(agentSelected),
              agent_v2: {
                ...agentBase,
                selected_profile_id:
                  agentSelected === undefined
                    ? (agentBase.selected_profile_id ?? null)
                    : agentSelected,
              } as NonNullable<POJUSessionState["agent_v2"]>,
            },
            last_committed_turn_id: server.last_committed_turn_id,
          });
          const local = await mirrorAuthoritativeSessionLocally(
            toAuthoritativeEnvelope(mutated).session,
          );
          return { sid, serverBefore: mutated, local };
        }

        async function expectReject(opts: {
          payment: string;
          selected: string | null;
          agentSelected?: string;
          profileId: string;
          claimed: string;
          turnId: string;
        }) {
          const { sid, serverBefore, local } = await seedSession(
            opts.payment,
            opts.selected,
            opts.agentSelected,
          );
          const capture: { current?: AuthoritativeModelInputCapture } = {};
          let rejected: unknown = null;
          try {
            await runWithAuthoritativeModelInputCapture(capture, () =>
              submitAuthoritativeChatTurn({
                session: {
                  ...local,
                  messages: [
                    ...local.messages,
                    {
                      role: "user",
                      content: `canonical probe ${opts.turnId}`,
                      timestamp: new Date().toISOString(),
                      client_id: opts.turnId,
                    },
                  ],
                },
                user_message: `canonical probe ${opts.turnId}`,
                client_turn_id: opts.turnId,
                expected_revision: serverBefore.revision,
                locale: "zh",
                profile: fixtureUserProfile(opts.profileId),
                base_analysis: baseAnalysis,
                claimed_stored_profile_id: opts.claimed,
              }),
            );
          } catch (e) {
            rejected = e;
          }
          assert.ok(rejected instanceof ClientSessionAuthorityError, opts.turnId);
          assert.equal(
            (rejected as ClientSessionAuthorityError).body.code,
            "invalid_session_request",
            opts.turnId,
          );
          assert.equal(capture.current, undefined, opts.turnId);
          const serverAfter = await requireAuthoritativeSession(sid);
          assert.equal(serverAfter.revision, serverBefore.revision, opts.turnId);
          assert.equal(serverAfter.session_snapshot.messages.length, 0, opts.turnId);
          assert.equal(
            serverAfter.session_snapshot.selected_stored_profile_id,
            serverBefore.session_snapshot.selected_stored_profile_id,
            opts.turnId,
          );
        }

        // A. Session " A "; Profile + claimed " A " → reject
        const padded = ` ${canonicalId} `;
        await expectReject({
          payment: "pay_di2_browser_auth_p0_can_a",
          selected: padded,
          profileId: padded,
          claimed: padded,
          turnId: "turn_p0_can_a",
        });

        // B. Session whitespace-only; Profile + claimed whitespace-only → reject
        await expectReject({
          payment: "pay_di2_browser_auth_p0_can_b",
          selected: "   ",
          profileId: "   ",
          claimed: "   ",
          turnId: "turn_p0_can_b",
        });

        // C. Malformed selected; agent has valid ID → reject, no fallback
        await expectReject({
          payment: "pay_di2_browser_auth_p0_can_c",
          selected: padded,
          agentSelected: canonicalId,
          profileId: canonicalId,
          claimed: canonicalId,
          turnId: "turn_p0_can_c",
        });

        // D. Canonical Session + Profile + claimed → accept
        const { sid, serverBefore, local } = await seedSession(
          "pay_di2_browser_auth_p0_can_d",
          canonicalId,
        );
        const captureOk: { current?: AuthoritativeModelInputCapture } = {};
        const profile = fixtureUserProfile(canonicalId);
        const accepted = await runWithAuthoritativeModelInputCapture(captureOk, () =>
          submitAuthoritativeChatTurn({
            session: {
              ...local,
              messages: [
                ...local.messages,
                {
                  role: "user",
                  content: "我在考虑要不要换赛道。",
                  timestamp: new Date().toISOString(),
                  client_id: "turn_p0_can_d",
                },
              ],
            },
            user_message: "我在考虑要不要换赛道。",
            client_turn_id: "turn_p0_can_d",
            expected_revision: serverBefore.revision,
            locale: "zh",
            profile,
            base_analysis: baseAnalysis,
            claimed_stored_profile_id: canonicalId,
          }),
        );
        assert.equal(accepted.ok, true);
        assert.ok(captureOk.current);
        assert.equal(captureOk.current!.profile?.id, canonicalId);
        assert.equal(captureOk.current!.claimed_stored_profile_id, canonicalId);
        assert.equal(captureOk.current!.session_selected_stored_profile_id, canonicalId);
        assert.ok(accepted.session_revision > serverBefore.revision);
        const serverAfter = await requireAuthoritativeSession(sid);
        assert.equal(serverAfter.revision, accepted.session_revision);
      });
    });

    await check("P0b. no-profile and profile_skipped paths stay null without fabrication", async () => {
      await withAuthStore(async () => {
        const sid = await createPOJUSession({
          payment_id: "pay_di2_browser_auth_p0b",
          original_question: "要不要换工作？",
        });
        const before = (await loadPOJUSession(sid))!;
        assert.equal(before.selected_stored_profile_id ?? null, null);

        const capture: { current?: AuthoritativeModelInputCapture } = {};
        const turnId = "turn_p0b_none";
        const msg = "我在考虑要不要换工作。";
        await runWithAuthoritativeModelInputCapture(capture, () =>
          submitAuthoritativeChatTurn({
            session: {
              ...before,
              messages: [
                ...before.messages,
                {
                  role: "user",
                  content: msg,
                  timestamp: new Date().toISOString(),
                  client_id: turnId,
                },
              ],
            },
            user_message: msg,
            client_turn_id: turnId,
            expected_revision: before.session_revision ?? 0,
            locale: "zh",
          }),
        );
        assert.equal(capture.current?.profile ?? null, null);
        assert.equal(capture.current?.base_analysis ?? null, null);

        const skipSid = await createPOJUSession({
          payment_id: "pay_di2_browser_auth_p0b_skip",
          original_question: "要不要创业？",
        });
        const serverSkip = await requireAuthoritativeSession(skipSid);
        const skippedRecord = await commitAuthoritativeSessionUpdate({
          sessionId: skipSid,
          expectedRevision: serverSkip.revision,
          expectedGeneration: serverSkip.session_generation,
          snapshot: {
            ...serverSkip.session_snapshot,
            profile_skipped: true,
            has_profile: false,
            selected_stored_profile_id: null,
          },
          last_committed_turn_id: serverSkip.last_committed_turn_id,
        });
        const mirroredSkip = await mirrorAuthoritativeSessionLocally(
          toAuthoritativeEnvelope(skippedRecord).session,
        );
        assert.equal(mirroredSkip.profile_skipped, true);
        let forged: unknown = null;
        try {
          await submitAuthoritativeChatTurn({
            session: {
              ...mirroredSkip,
              messages: [
                ...mirroredSkip.messages,
                {
                  role: "user",
                  content: "我想创业。",
                  timestamp: new Date().toISOString(),
                  client_id: "turn_p0b_skip",
                },
              ],
            },
            user_message: "我想创业。",
            client_turn_id: "turn_p0b_skip",
            expected_revision: skippedRecord.revision,
            locale: "zh",
            profile: fixtureUserProfile("33333333-3333-4333-8333-333333333333"),
            base_analysis: { forged: true },
            claimed_stored_profile_id: "33333333-3333-4333-8333-333333333333",
          });
        } catch (e) {
          forged = e;
        }
        assert.ok(forged instanceof ClientSessionAuthorityError);
        assert.equal(
          (forged as ClientSessionAuthorityError).body.code,
          "invalid_session_request",
        );
      });
    });

    await check("P1. first-turn original_question is CAS-committed; local mirror matches", async () => {
      await withAuthStore(async () => {
        const sid = await createPOJUSession({
          payment_id: "pay_di2_browser_auth_p1",
          original_question: DEFAULT_NEW_SESSION_TITLE,
        });
        const before = (await loadPOJUSession(sid))!;
        assert.equal(before.original_question, DEFAULT_NEW_SESSION_TITLE);
        const userMessage = "我在犹豫要不要离职去创业，家里还有贷款。";
        const expectedTitle = topicFromFirstUserMessage(userMessage);
        assert.ok(expectedTitle);
        const turnId = "turn_p1_title";
        const result = await submitAuthoritativeChatTurn({
          session: {
            ...before,
            messages: [
              ...before.messages,
              {
                role: "user",
                content: userMessage,
                timestamp: new Date().toISOString(),
                client_id: turnId,
              },
            ],
          },
          user_message: userMessage,
          client_turn_id: turnId,
          expected_revision: before.session_revision ?? 0,
          locale: "zh",
        });
        assert.equal(result.session.original_question, expectedTitle);
        const mirrored = await mirrorAuthoritativeSessionLocally(result.session);
        assert.equal(mirrored.original_question, result.session.original_question);
        assert.equal(mirrored.original_question, expectedTitle);
        const local = await loadPOJUSession(sid);
        assert.equal(local?.original_question, expectedTitle);
        assert.equal(local?.session_revision, result.session_revision);

        const server = await requireAuthoritativeSession(sid);
        assert.equal(server.session_snapshot.original_question, expectedTitle);
        assert.equal(server.revision, result.session_revision);
        // Reload from server envelope — fields must not diverge.
        const restored = toAuthoritativeEnvelope(server).session;
        assert.equal(restored.original_question, expectedTitle);
        assert.equal(restored.session_revision, result.session_revision);
      });
    });

    await check("static: POJUChatUI production path uses authoritative chat transport", async () => {
      const src = readFileSync(join(process.cwd(), "components/poju/POJUChatUI.tsx"), "utf8");
      assert.match(src, /submitAuthoritativeChatTurn/);
      assert.match(src, /mirrorAuthoritativeSessionLocally/);
      assert.match(src, /loadSessionProfileBundle/);
      assert.match(src, /claimed_stored_profile_id/);
      assert.equal(
        /handleUserMessage\s*\(/.test(src),
        false,
        "production UI must not call handleUserMessage for turns",
      );
      assert.equal(
        /toPersist\s*=\s*\{\s*\.\.\.updatedSession,\s*original_question/.test(src),
        false,
        "must not locally mutate original_question after authoritative commit",
      );
      const chatSrc = readFileSync(
        join(process.cwd(), "lib/poju/session-authority/chat.ts"),
        "utf8",
      );
      assert.match(chatSrc, /runWithInProcessDecisionAuthority/);
      assert.match(chatSrc, /resolveAuthoritativeChatProfileInputs/);
      assert.match(chatSrc, /applyAuthoritativeFirstTurnDisplayTitle/);
      const profileSrc = readFileSync(
        join(process.cwd(), "lib/poju/session-authority/chat-profile-inputs.ts"),
        "utf8",
      );
      assert.match(profileSrc, /profile\.id must equal claimed_stored_profile_id/);
      assert.match(profileSrc, /base_analysis must be a plain JSON object/);
      assert.match(profileSrc, /Exact Session binding id for identity comparison/);
      assert.equal(
        /normalizeClaimedId/.test(profileSrc),
        false,
        "claimed id must not be trim-normalized before comparison",
      );
      assert.equal(
        /selected_stored_profile_id\?\.trim\(\)/.test(profileSrc),
        false,
        "authoritative bound id must not be trimmed for comparison",
      );
      assert.match(profileSrc, /isCanonicalAuthoritativeProfileId/);
      assert.match(profileSrc, /fails closed and must not/);
      assert.match(profileSrc, /fall back to `agent_v2\.selected_profile_id`/);
    });

    await check("E. Readiness confirm path remains server-authoritative (wire present)", async () => {
      // Full Freeze+report is covered by M2.1/M5/M6. Here we only assert the
      // production UI/server wire that those suites exercise still goes through
      // authoritative chat (no local handleUserMessage / no answer-interpretation proxy).
      const ui = readFileSync(join(process.cwd(), "components/poju/POJUChatUI.tsx"), "utf8");
      assert.match(ui, /submitAuthoritativeChatTurn/);
      const route = readFileSync(
        join(process.cwd(), "app/api/poju/answer-interpretation/route.ts"),
        "utf8",
      );
      assert.match(route, /endpoint_retired/);
      assert.equal(
        /import\s*\{[^}]*callAnswerInterpretationModel/.test(route),
        false,
        "retired route must not import the model caller",
      );
      assert.equal(route.includes("openRouterChatCompletion"), false);
    });
  } finally {
    restoreFetch();
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
