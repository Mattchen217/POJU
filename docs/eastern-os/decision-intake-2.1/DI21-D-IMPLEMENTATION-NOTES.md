# DI21-D · Implementation Notes

| Field | Value |
|---|---|
| **Unit** | DI21-D Parallel start + dual SSE lifecycle + **DI21-D-FU1..FU2** |
| **Start HEAD** | `8677ca55ff3befac60035b0706a3eab950678ba0` |
| **Implementation HEAD** | `b0a3982702bd0e9669b0bf320e6013716721c074` |
| **Receipt / Final Tip** | `f14cc2ce810c7ad396da6396bcd752c0976d2e8e` |
| **FU1 Start HEAD** | `f14cc2ce810c7ad396da6396bcd752c0976d2e8e` |
| **FU1 Implementation HEAD** | `5a36e87479cf0c8b82d9e3dd9a23daf8d88c9a49` |
| **FU1 Receipt / Final Tip** | `280d26706a84c1b1cea523544c6a8cab40b540cc` |
| **FU2 Start HEAD** | `280d26706a84c1b1cea523544c6a8cab40b540cc` |
| **FU2 Implementation HEAD** | `001d0d052faa946ebe62ffd002a40d7afe32b3ce` |
| **FU2 Receipt / Final Tip** | _(this docs receipt commit; ≠ Implementation HEAD)_ |
| **Parent** | `8677ca55ff3befac60035b0706a3eab950678ba0` |
| **Normative** | `TURN-ORCHESTRATION.md` §1/§5 · `UI-AND-PRIVACY-CONTRACT.md` §6 · `ACCEPTANCE-CRITERIA.md` A2–A4/A12–A14/F10/F13–F18 |

---

## 1. Scope (hard)

**In scope**

- Parallel kick of Personal Feature Analysis when ordinary / `init_only` Primary starts
- SSE `complete` immediately after Primary + CAS (Lifecycle A)
- Continue stream for `personal_analysis_*` events (Lifecycle B)
- Client `onPrimaryComplete` ≠ reader-done; analysis errors after complete do not fail Primary
- Detach analysis from request abort after Primary success (turn N+1 must not kill turn N analysis)
- No cloud Session / Redis / DB / Inngest persistence of analysis bodies

**Also included (C review follow-up)**

- Clarify `session_unchanged` is the input session reference (read-only), not a clone

**Out of scope**

- DI21-E: MessageBubble corner UI, IndexedDB side store, outbound history strip / rehydrate
- Model / Provider / High / routing / endpoint retune
- `public/sw.js`

---

## 2. Behavior shipped

1. `kickPersonalFeatureAnalysisParallel` from adaptive-turn ordinary + init_only Primary sites (intake-control Primary: `eligible: false`).
2. Chat stream installs request-scoped bridge; after CAS success emits `complete`, then drains Task B events.
3. Primary/CAS abort or throw → `abandon` Task B (no attach to missing assistant reply).
4. `submitAuthoritativeChatTurn` / `readSseAuthoritativeChat`: fire `onPrimaryComplete` on `complete`; keep reading analysis; post-complete errors → analysis failed/interrupted callbacks only.
5. `POJUChatUI` unlocks compose on `onPrimaryComplete` (F10/F13) without waiting for stream close.
6. Analysis artifacts remain SSE-only display payloads — not CAS Session fields.

---

## 3. Regression (DI21-D)

| Suite | Kind | Result |
|---|---|---|
| `tsc --noEmit` | static | PASS |
| `test-di21-d-parallel-sse-lifecycle` | mocked / static | PASS (6/6) |
| `test-di21-c-personal-feature-analysis` | mocked / static | PASS (9/9) |
| `test-di21-b-adaptive-turn-integration` | mocked Primary | PASS (14/14) |
| `test-m1-production-adaptive-question-loop` | mocked Primary + static | **189 PASS / 0 FAIL** |
| Production build | build | PASS (exit 0) |

**Explicit:** none of the above are live OpenRouter / Luna production E2E. · DI21-E **not started**.

---

## 4. DI21-D-FU1 — Concurrent Session overwrite + SSE reader isolation

| Field | Value |
|---|---|
| Start HEAD | `f14cc2ce810c7ad396da6396bcd752c0976d2e8e` |
| Implementation HEAD | `5a36e87479cf0c8b82d9e3dd9a23daf8d88c9a49` |
| Receipt / Final Tip | `280d26706a84c1b1cea523544c6a8cab40b540cc` |
| Parent | `f14cc2ce810c7ad396da6396bcd752c0976d2e8e` |

### Fixes

1. **P1-A** — After Task B drain, Session apply is gated by `shouldApplyAuthoritativeSessionAfterSseDrain` (aborted / gen mismatch → no overwrite). Stale turn `finally` no longer clears N+1 `turnInFlight` / sending. `onPrimaryComplete` also refuses gen-advanced snapshots.
2. **P1-B** — `readSseAuthoritativeChat`: `reader.read()` / loop errors after `primarySuccess` convert to analysis failed/interrupted and **return** Primary success (no outer reject / Session rollback).

### Regression (FU1)

| Suite | Kind | Result |
|---|---|---|
| `tsc --noEmit` | static | PASS |
| `test-di21-d-fu1-lifecycle-isolation` | mocked SSE reader + gate | PASS (8/8) |
| `test-di21-d-parallel-sse-lifecycle` | mocked / static | PASS (6/6) |
| `test-di21-c-personal-feature-analysis` | mocked / static | PASS (9/9) |
| `test-di21-b-adaptive-turn-integration` | mocked Primary | PASS (14/14) |
| `test-m1-production-adaptive-question-loop` | mocked Primary + static | **189 PASS / 0 FAIL** |
| Production build | build | PASS (exit 0) |

**Explicit:** none of the above are live OpenRouter / Luna production E2E. · DI21-E **not started**.

---

## 5. DI21-D-FU2 — Async local mirror revision race after Primary unlock

| Field | Value |
|---|---|
| Start HEAD | `280d26706a84c1b1cea523544c6a8cab40b540cc` |
| Implementation HEAD | `001d0d052faa946ebe62ffd002a40d7afe32b3ce` |
| Receipt / Final Tip | _(this docs receipt commit; ≠ Implementation HEAD)_ |
| Parent | `280d26706a84c1b1cea523544c6a8cab40b540cc` |

### Fixes

1. **P1** — `writeLocalAuthorityMirror` uses a per-`session_id` serial queue and rejects writes when `incoming session_revision < existing` (IndexedDB transaction + memory path). Stale N mirrors cannot overwrite N+1.
2. Skipped mirrors do not run post-commit side effects.
3. Primary unlock remains immediate — does not await IndexedDB.

### Regression (FU2)

| Suite | Kind | Result |
|---|---|---|
| `tsc --noEmit` | static | PASS |
| `test-di21-d-fu2-mirror-revision-race` | fake-indexeddb persist path | PASS (7/7) |
| `test-di21-d-fu1-lifecycle-isolation` | mocked SSE reader + gate | PASS (8/8) |
| `test-di21-d-parallel-sse-lifecycle` | mocked / static | PASS (6/6) |
| `test-di21-c-personal-feature-analysis` | mocked / static | PASS (9/9) |
| `test-di21-b-adaptive-turn-integration` | mocked Primary | PASS (14/14) |
| `test-m1-production-adaptive-question-loop` | mocked Primary + static | **189 PASS / 0 FAIL** |
| Production build | build | PASS (exit 0) |

**Explicit:** none of the above are live OpenRouter / Luna production E2E. · DI21-E **not started**.
