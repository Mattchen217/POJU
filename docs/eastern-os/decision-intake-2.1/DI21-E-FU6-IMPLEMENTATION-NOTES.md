# DI21-E-FU6 · Implementation Notes

| Field | Value |
|---|---|
| **Unit** | DI21-E-FU6 household_id-bound recovery receipts + idempotent debit household binding |
| **Start HEAD** | `1d45b3d36930a434f1a534a376f9ead83e4ca70b` |
| **Implementation HEAD** | `de1e072a859ed453000edd8820e1b7429afc9a1f` |
| **Docs receipt** | `af09659b314a286ed408a33d4bf6ca0d901e50f6` |
| **Receipt / Final Tip** | _(this docs tip-lock commit on main; ≠ Implementation HEAD)_ |
| **Parent** | `1d45b3d36930a434f1a534a376f9ead83e4ca70b` |
| **Normative** | Independent review FU5 NEEDS FU6 · P1-B2a/B2b |

---

## 1. Scope (hard)

**In scope**

- P1-B2a: `via:household` peer recovery requires non-empty `household_id` exact match; legacy FU4 receipts without it cannot authorize peers (payer still can). `recordPivotUnlockDebitReceipt` never persists peer-capable household receipts without `household_id`.
- P1-B2b: `consume_household_pass` already_consumed returns `pass_source=household` only when existing `debit_pool=household_shared` AND `household_id = target_household_id`. Foreign-household shared priors become non-shared already_consumed; unlock must not mint an H2 peer receipt. `consumePassSmart` uses RPC `debit_household_id`, not merely the caller's current household id.

**Out of scope / unchanged**

- FU4 Session mint; FU5 admin_unconfigured gate; FU3 body/quota; DI21-D; Retry CAS; models/Provider/High/routing/`sw.js`; PFA IndexedDB-only

---

## 2. Behavior shipped

1. Receipt verify requires `household_id` for peers.
2. Migration `20261208_pass_usage_household_idempotency_bind.sql` returns `debit_household_id` and binds idempotency.
3. Unlock writes `via:household` only when `debitPool=household_shared` and `householdId` present.

---

## 3. Regression

| Suite | Result |
|---|---|
| `test-di21-e-fu6-household-bound-recovery` | PASS (11/11) |
| `test-di21-e-fu5-debit-proof-authz` | PASS (11/11) |
| `test-di21-e-fu4-session-mint-debit-recovery` | PASS (18/18) |
| `test-di21-e-fu3-session-stamp-body-ratelimit` | PASS (18/18) |
| `test-di21-e-fu2-auth-sse-seq-ratelimit` | PASS (15/15) |
| `test-di21-e-fu1-auth-pending-attempt` | PASS (18/18) |
| `test-di21-e-personal-feature-ui-store` | PASS (7/7) |
| `test-m1-production-adaptive-question-loop` | **189 PASS / 0 FAIL** |
| `tsc --noEmit` | PASS |
| Production build | PASS |

**Explicit:** source + MemoryKv/injected hooks. Migration execution on production Supabase is separate ops evidence (not proven by these scripts).
