# DI21-E-FU2 · Implementation Notes

| Field | Value |
|---|---|
| **Unit** | DI21-E-FU2 server unlock auth + SSE terminal identity + atomic attempt_seq + durable rate limits |
| **Start HEAD** | `bdffe81ba5261572a1f3d89db016d7b1f98ec62a` |
| **Implementation HEAD** | `c76391afa6ecef2f110037d8bd72e81123ee7235` |
| **Docs receipt** | `f035d417b1803e9bf90d6c9a2044a0a3fad87425` |
| **Receipt / Final Tip** | _(this docs tip-lock commit on main; ≠ Implementation HEAD)_ |
| **Parent** | `bdffe81ba5261572a1f3d89db016d7b1f98ec62a` |
| **Normative** | Independent review NEEDS FU2 · P1-A/B/C/D |

---

## 1. Scope (hard)

**In scope**

- P1-A: Server-shell unlock only; required `expected_revision`; Pass unlock stamps durable shell; session_id = bearer capability (documented)
- P1-B: SSE reader retains last pending identity; synthesized terminals reuse it
- P1-C: `beginLocalPersonalFeatureRetryAttempt` assigns seq inside one IndexedDB rw transaction
- P1-D: Atomic durable INCR rate limits (session/IP/lifetime); KV failure fail-closed; trusted IP headers

**Out of scope / unchanged**

- DI21-D Primary/CAS lifecycle redesign
- Models / Provider / High / routing / endpoints / `public/sw.js`
- Cloud persistence of PFA bodies (KV counters only)

---

## 2. Behavior shipped

1. `authorizePersonalFeatureRetry` rejects when durable shell is not `unlocked` even if client claims unlocked.
2. `markAuthoritativeSessionUnlocked` from `/api/passes/unlock` (pivot) syncs entitlement to shell.
3. `readSseAuthoritativeChat` stores pending identity; error/abort/close terminals carry attempt/message ids.
4. Multi-tab retry seq allocation is transactional.
5. `durableAtomicRateBump` via `durableKv().incr` + expire; no process-memory fail-open.

---

## 3. Regression

| Suite | Kind | Result |
|---|---|---|
| `test-di21-e-fu2-auth-sse-seq-ratelimit` | mocked + fake-indexeddb + MemoryKv concurrency | PASS (15/15) |
| `test-di21-e-fu1-auth-pending-attempt` | mocked + fake-indexeddb | PASS (18/18) |
| `test-di21-e-personal-feature-ui-store` | fake-indexeddb / static | PASS (7/7) |
| `test-di21-d-fu4-profile-first-write-race` | fake-indexeddb | PASS (5/5) |
| `test-di21-d-fu1-lifecycle-isolation` | mocked SSE | PASS (8/8) |
| `test-di21-d-parallel-sse-lifecycle` | mocked | PASS (6/6) |
| `test-di21-c-personal-feature-analysis` | mocked | PASS (9/9) |
| `test-di21-b-adaptive-turn-integration` | mocked Primary | PASS (14/14) |
| `test-m1-production-adaptive-question-loop` | mocked + static | **189 PASS / 0 FAIL** |
| `tsc --noEmit` | static | PASS |
| Production build | build | PASS |

**Explicit:** not live Luna E2E. Rate-limit concurrency uses shared `MemoryKv` (atomic incr) as durable-store stand-in — not a live Upstash multi-region proof.
