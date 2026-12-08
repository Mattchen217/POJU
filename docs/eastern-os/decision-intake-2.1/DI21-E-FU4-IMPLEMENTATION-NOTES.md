# DI21-E-FU4 · Implementation Notes

| Field | Value |
|---|---|
| **Unit** | DI21-E-FU4 server-mint Session capability + PASS debit-proven unlock recovery |
| **Start HEAD** | `5d6e9057c93fec82920d198b6fa383ca6b15683b` |
| **Implementation HEAD** | `774114a37888b78272d4ea63d476f28a3351a27b` |
| **Docs receipt** | `aae3a0c500d2e4cb9b40037063be4b7ce770c812` |
| **Receipt / Final Tip** | _(this docs tip-lock commit on main; ≠ Implementation HEAD)_ |
| **Parent** | `5d6e9057c93fec82920d198b6fa383ca6b15683b` |
| **Normative** | Independent review FU3 NEEDS FU4 · P1-A/B |

---

## 1. Scope (hard)

**In scope**

- P1-A: Server always mints Session bearer IDs; client-proposed UUIDs (including predictable UUID-shaped strings) are never adopted as capabilities. Ordinary `createPOJUSession` omits client id and adopts the server-returned id. Joint uses `mintServerSessionCapabilityId` + `prebound_server_mint` reservation. Browsers without `crypto.randomUUID` no longer fail because of legacy `id_<time>_…` fallbacks on Session create.
- P1-B: `recover_unlock_stamp` requires durable PASS debit proof (`pivot:unlock:debit:{ref}` receipt and/or `pass_usage`); household via-receipt allows authorized seat members only. Client boolean alone cannot unlock.

**Out of scope / unchanged**

- DI21-D redesign; Retry Session CAS; models / Provider / High / routing / `public/sw.js`
- PFA local IndexedDB persistence; FU3 body limit + atomic quota (kept)

---

## 2. Behavior shipped

1. `initializeAuthoritativeSession` ignores `session_id`; mints via `crypto.randomUUID` only.
2. `/api/poju/session` init never passes client `session_id`.
3. Joint accept pre-mints + binds authoritative record before hydrate override fetch.
4. After successful Pivot `consumePassSmart`, `recordPivotUnlockDebitReceipt` is written; `recoverPivotUnlockStamp` verifies before stamp.

---

## 3. Regression

| Suite | Kind | Result |
|---|---|---|
| `test-di21-e-fu4-session-mint-debit-recovery` | function + MemoryKv + source | PASS (18/18) |
| `test-di21-e-fu3-session-stamp-body-ratelimit` | function + MemoryKv | PASS (18/18) |
| `test-di21-e-fu2-auth-sse-seq-ratelimit` | mocked + fake-indexeddb + MemoryKv | PASS (15/15) |
| `test-di21-e-fu1-auth-pending-attempt` | mocked + fake-indexeddb | PASS (18/18) |
| `test-di21-e-personal-feature-ui-store` | fake-indexeddb / static | PASS (7/7) |
| `test-m1-production-adaptive-question-loop` | mocked + static | **189 PASS / 0 FAIL** |
| `tsc --noEmit` | static | PASS |
| Production build | build | PASS |

**Explicit:** not live Luna / Upstash multi-region / Supabase pass_usage E2E. Debit proof covered via MemoryKv receipts + injectable `passUsageExistsFn` / household stubs.
