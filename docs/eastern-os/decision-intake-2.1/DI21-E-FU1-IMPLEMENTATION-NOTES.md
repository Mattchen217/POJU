# DI21-E-FU1 · Implementation Notes

| Field | Value |
|---|---|
| **Unit** | DI21-E-FU1 Retry API auth + pending lifecycle + atomic attempt ordering |
| **Start HEAD** | `49d14becb32efd47cf1c366d5bd7436f99ffeb2d` |
| **Implementation HEAD** | `1d0f6ab143856fc2e25a5eea51d94d30e409fb18` |
| **Docs receipt** | `6229fe1960240ee23136ec0764c08b7d4051c6f3` |
| **Receipt / Final Tip** | _(this docs tip-lock commit on main; ≠ Implementation HEAD)_ |
| **Parent** | `49d14becb32efd47cf1c366d5bd7436f99ffeb2d` |
| **Normative** | Independent review NEEDS FU1 · `UI-AND-PRIVACY-CONTRACT.md` · P1-A/B/C |

---

## 1. Scope (hard)

**In scope**

- P1-A: Retry Route Handler authorization (Session Authority + Origin + rate/lifetime limits) before Luna
- P1-B: `personal_analysis_pending` carries server-minted `attempt_id`; local store persists pending without `analysis_id`
- P1-C: IndexedDB rw-transaction upsert; attempt_seq / attempt_started_at ordering; UI shows current attempt

**Out of scope / unchanged**

- DI21-D SSE dual lifecycle / Primary unlock / Session CAS
- Models / Provider / High / routing / endpoints
- `public/sw.js`
- Cloud persistence of PFA artifacts

---

## 2. Behavior shipped

1. `personal-feature-analysis-retry-gate.ts` — Origin, body size, `requireAuthoritativeSession`, intake allow, assistant message membership, unlock soft-check, session/IP/lifetime rate limits; then generate; `session_cas_written: false`.
2. Bridge + `poju-chat-stream` pending SSE includes `attempt_id` / `attempt_started_at` / `attempt_seq` (analysis_id may be null).
3. Local store PK = `session|assistant|attempt_id`; atomic tx compare/put; index by attempt_seq.
4. Orphan pending → interrupted skips live Task B / retry message ids.
5. Retry UI mints new attempt via `beginLocalPersonalFeatureRetryAttempt` before POST.

---

## 3. Regression

| Suite | Kind | Result |
|---|---|---|
| `test-di21-e-fu1-auth-pending-attempt` | mocked route + fake-indexeddb / static | PASS (18/18) |
| `test-di21-e-personal-feature-ui-store` | fake-indexeddb / static | PASS (7/7) |
| `test-di21-d-fu4-profile-first-write-race` | fake-indexeddb | PASS (5/5) |
| `test-di21-d-fu1-lifecycle-isolation` | mocked / static | PASS (8/8) |
| `test-di21-d-parallel-sse-lifecycle` | mocked / static | PASS (6/6) |
| `test-di21-c-personal-feature-analysis` | mocked / static | PASS (9/9) |
| `test-di21-b-adaptive-turn-integration` | mocked Primary | PASS (14/14) |
| `test-m1-production-adaptive-question-loop` | mocked Primary + static | **189 PASS / 0 FAIL** |
| `tsc --noEmit` | static | PASS |
| Production build | build | PASS (exit 0) |

**Explicit:** none of the above are live OpenRouter / Luna production E2E. · DI21-D boundaries preserved.
