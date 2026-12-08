# DI21-E-FU3 · Implementation Notes

| Field | Value |
|---|---|
| **Unit** | DI21-E-FU3 high-entropy session capability + PASS stamp recovery + streaming body limit + atomic INCR+TTL quota |
| **Start HEAD** | `1cf2aa1c97b153a661fce56168d55fdef8ea4a65` |
| **Implementation HEAD** | `853d5f4257101b535b82efd89cdb7dc42da25ac0` |
| **Docs receipt** | `e5d225805625dbdeaf5c0bf6d61a453f577cc973` |
| **Receipt / Final Tip** | _(this docs tip-lock commit on main; ≠ Implementation HEAD)_ |
| **Parent** | `1cf2aa1c97b153a661fce56168d55fdef8ea4a65` |
| **Normative** | Independent review FU2 NEEDS FU3 · P1-A/B/C/D |

---

## 1. Scope (hard)

**In scope**

- P1-A: Session bearer capability must be high-entropy UUID (server mint or accept only UUID-shaped IDs); reject arbitrary ≥8-char client strings
- P1-B: `/api/passes/unlock` must verify durable shell stamp success; `recover_unlock_stamp` for PASS-already-consumed recovery; never `ok:true` after stamp failure
- P1-C: Read request body with real byte cap (Content-Length fast reject + streaming accumulate); no full `req.text()` then reject
- P1-D: Atomic INCR+TTL (`incrWithExpire` / Redis Lua); multi-key life+session+ip consume so IP deny does not burn other quotas

**Out of scope / unchanged**

- DI21-D Primary/CAS lifecycle redesign; FU2 SSE identity + attempt_seq (kept)
- Models / Provider / High / routing / endpoints / `public/sw.js`
- Cloud persistence of PFA bodies (KV counters only); Retry API still no Session CAS

---

## 2. Behavior shipped

1. `isHighEntropySessionCapabilityId` + `initializeAuthoritativeSession` reject weak proposed IDs; mint server UUID when omitted; refuse weak `safeRandomUUID` fallback as bearer credential.
2. `ensurePivotUnlockStamp` verifies `unlock_status === "unlocked"`; unlock route fails closed with `unlock_stamp_failed` + `stamp_recovery` / `pass_already_consumed`; recovery action stamps without re-debit.
3. `readRequestBodyWithByteLimit` + `handlePersonalFeatureRetryPost` enforce byte cap before authorize.
4. `MemoryKv.incrWithExpire` + Redis `PFA_RETRY_INCR_EXPIRE_LUA`; `consumePersonalFeatureRetryQuota` peeks all dims then bumps atomically (MemoryKv `runAtomic` / `PFA_RETRY_CONSUME_QUOTA_LUA`).

---

## 3. Regression

| Suite | Kind | Result |
|---|---|---|
| `test-di21-e-fu3-session-stamp-body-ratelimit` | function + MemoryKv + route source | PASS (19/19) |
| `test-di21-e-fu2-auth-sse-seq-ratelimit` | mocked + fake-indexeddb + MemoryKv | PASS (15/15) |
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

**Explicit:** not live Luna E2E. Rate-limit / quota atomicity proven on MemoryKv (+ Lua script shipped for Upstash); not a live multi-region Upstash proof.
