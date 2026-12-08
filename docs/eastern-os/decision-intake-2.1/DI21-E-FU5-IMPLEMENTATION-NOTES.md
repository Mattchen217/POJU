# DI21-E-FU5 · Implementation Notes

| Field | Value |
|---|---|
| **Unit** | DI21-E-FU5 authoritative PASS debit proof + household shared-pool recovery authz |
| **Start HEAD** | `c72ac26b5260f20f9ddcee19c99d72a3c288ccff` |
| **Implementation HEAD** | `34fc4a2c56fb4059087a49c8239a59a66c7d8ed1` |
| **Docs receipt** | `ab4262a1ff0851799465191c0ff1dacf469849af` |
| **Receipt / Final Tip** | _(this docs tip-lock commit on main; ≠ Implementation HEAD)_ |
| **Parent** | `c72ac26b5260f20f9ddcee19c99d72a3c288ccff` |
| **Normative** | Independent review FU4 NEEDS FU5 · P1-B1/B2 |

---

## 1. Scope (hard)

**In scope**

- P1-B1: When unlock enforce path runs, `admin_unconfigured` must not create receipts or unlock; only `consumed` / `already_consumed` count as authoritative debits (503 `debit_service_unavailable`).
- P1-B2: Household peers cannot recover from a partner's personal `pass_usage`. Peer recovery requires `via:household` receipt (with household_id) or durable `pass_usage.debit_pool=household_shared` for that household. Migration stamps shared-pool vs personal in Postgres.

**Out of scope / unchanged**

- Session server-mint (FU4 P1-A); FU3 body/quota; DI21-D; Retry CAS; models/Provider/High/routing/`sw.js`; PFA IndexedDB-only

---

## 2. Behavior shipped

1. `isAuthoritativePassDebit` / unlock route fail-closed on soft ok.
2. `consumePassSmart` exposes `debitPool` + `householdId`; receipt via=household only for shared pool.
3. `verifyPivotPassDebitForRecovery` removes generic peer usage fallback; adds `household_shared` ledger check.
4. Migration `20261208_pass_usage_debit_pool.sql` adds `debit_pool` + `household_id` and updates consume RPCs.

---

## 3. Regression

| Suite | Result |
|---|---|
| `test-di21-e-fu5-debit-proof-authz` | PASS (11/11) |
| `test-di21-e-fu4-session-mint-debit-recovery` | PASS (18/18) |
| `test-di21-e-fu3-session-stamp-body-ratelimit` | PASS (18/18) |
| `test-di21-e-fu2-auth-sse-seq-ratelimit` | PASS (15/15) |
| `test-di21-e-fu1-auth-pending-attempt` | PASS (18/18) |
| `test-di21-e-personal-feature-ui-store` | PASS (7/7) |
| `test-m1-production-adaptive-question-loop` | **189 PASS / 0 FAIL** |
| `tsc --noEmit` | PASS |
| Production build | PASS |

**Explicit:** not live Supabase/Upstash E2E; household shared proof covered via injectable ledger hooks + migration source.
