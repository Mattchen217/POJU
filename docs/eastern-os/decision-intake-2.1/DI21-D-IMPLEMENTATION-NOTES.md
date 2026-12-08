# DI21-D · Implementation Notes

| Field | Value |
|---|---|
| **Unit** | DI21-D Parallel start + dual SSE lifecycle + **DI21-D-FU1..FU4** |
| **Start HEAD** | `8677ca55ff3befac60035b0706a3eab950678ba0` |
| **Implementation HEAD** | `b0a3982702bd0e9669b0bf320e6013716721c074` |
| **Receipt / Final Tip** | `f14cc2ce810c7ad396da6396bcd752c0976d2e8e` |
| **FU1 Start HEAD** | `f14cc2ce810c7ad396da6396bcd752c0976d2e8e` |
| **FU1 Implementation HEAD** | `5a36e87479cf0c8b82d9e3dd9a23daf8d88c9a49` |
| **FU1 Receipt / Final Tip** | `280d26706a84c1b1cea523544c6a8cab40b540cc` |
| **FU2 Start HEAD** | `280d26706a84c1b1cea523544c6a8cab40b540cc` |
| **FU2 Implementation HEAD** | `001d0d052faa946ebe62ffd002a40d7afe32b3ce` |
| **FU2 Receipt / Final Tip** | `878956192dc36b70bffe8e56c04c98e29c7a090e` |
| **FU3 Start HEAD** | `878956192dc36b70bffe8e56c04c98e29c7a090e` |
| **FU3 Implementation HEAD** | `1ccf5fa40cd87d1565f1c83508f55c179a81f6f4` |
| **FU3 Receipt / Final Tip** | `1ded6ecca6a0ea2a745c8c11506a930357f4286b` |
| **FU4 Start HEAD** | `1ded6ecca6a0ea2a745c8c11506a930357f4286b` |
| **FU4 Implementation HEAD** | `4f4314d5c27278b320d44828c7ce3c64f4ba1708` |
| **FU4 Receipt / Final Tip** | _(this docs receipt commit; ≠ Implementation HEAD)_ |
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

---

## 6. DI21-D-FU3 — Close stale post-commit Archive side-effect race

| Field | Value |
|---|---|
| Start HEAD | `878956192dc36b70bffe8e56c04c98e29c7a090e` |
| Implementation HEAD | `1ccf5fa40cd87d1565f1c83508f55c179a81f6f4` |
| Receipt / Final Tip | `1ded6ecca6a0ea2a745c8c11506a930357f4286b` |
| Parent | `878956192dc36b70bffe8e56c04c98e29c7a090e` |
| Compare | `87895619..1ded6ecc` = **+2 / 0** |

### Fixes

1. **P1** — `mirrorAuthoritativeSessionLocally` enqueues the **full** mirror + post-commit side-effect lifecycle per `session_id`. Queue releases only after Vault Archive / profile sync finish, so a stale Archive upsert cannot land after a newer revision.
2. `writeLocalAuthorityMirror(..., { alreadyQueued: true })` avoids nested enqueue deadlock inside that lifecycle.
3. `syncPojuSessionVaultArchive` stores plaintext `session_revision` on the Archive row and refuses puts when `incoming < existing` (defense in depth if a put escapes the queue). Encrypted vault payload also carries `session_revision`.
4. Profile first-write concurrency was **not** closed in FU3 (see FU4).
5. Primary/UI unlock still fires on `onPrimaryComplete` without awaiting IndexedDB / Archive / Profile side effects. Different `session_id` queues stay independent.

### Files

- `lib/poju/session-mutation.ts`
- `lib/poju/session-manager.ts`
- `lib/archive/poju-session-vault.ts`
- `lib/db/poju-db.ts` (optional `ArchiveRecord.session_revision` only)
- `scripts/test-di21-d-fu3-archive-side-effect-race.ts`

### Regression (FU3)

| Suite | Kind | Result |
|---|---|---|
| `tsc --noEmit` | static | PASS |
| `test-di21-d-fu3-archive-side-effect-race` | fake-indexeddb full mirror path | PASS (4/4) |
| `test-di21-d-fu2-mirror-revision-race` | fake-indexeddb persist path | PASS (7/7) |
| `test-di21-d-fu1-lifecycle-isolation` | mocked SSE reader + gate | PASS (8/8) |
| `test-di21-d-parallel-sse-lifecycle` | mocked / static | PASS (6/6) |
| `test-di21-c-personal-feature-analysis` | mocked / static | PASS (9/9) |
| `test-di21-b-adaptive-turn-integration` | mocked Primary | PASS (14/14) |
| `test-m1-production-adaptive-question-loop` | mocked Primary + static | **189 PASS / 0 FAIL** |
| Production build | build | PASS (exit 0) |

**Explicit:** none of the above are live OpenRouter / Luna production E2E. · DI21-E **not started**. · `public/sw.js` / models / Provider / High / routing / endpoints **unchanged**.

---

## 7. DI21-D-FU4 — Profile backfill first-write concurrency

| Field | Value |
|---|---|
| Start HEAD | `1ded6ecca6a0ea2a745c8c11506a930357f4286b` |
| Implementation HEAD | `4f4314d5c27278b320d44828c7ce3c64f4ba1708` |
| Receipt / Final Tip | _(this docs receipt commit; ≠ Implementation HEAD)_ |
| Parent | `1ded6ecca6a0ea2a745c8c11506a930357f4286b` |
| Compare | `1ded6ecc..` Tip = **+2 / 0** (implementation + this receipt) |

### Fixes

1. **P1** — Profile backfill is keyed by `profile_id` (not `session_id`). `enqueueProfileBackfill` wraps check→save for every entry (`backfillBaseAnalysisFromReportText`, therefore `syncPojuSessionReportsToStoredProfiles` + `syncPojuReportMessagesToStoredProfiles`).
2. `trySaveBaseAnalysisFromStreamFirstWrite` claims Layer-1 under an IndexedDB `rw` transaction on plaintext `has_base_analysis` (multi-tab CAS). Losers return `false` without overwrite.
3. Layer-1 claim is kept if the narrative delivery gate fails later (Layer-1 priority preserved).
4. Archive TOCTOU: stale `beforePut` after newer put cannot regress (real concurrent window test).
5. Primary unlock / FU1–FU3 protections unchanged. Different profiles remain independent. No cloud persistence of personal analysis.

### Files

- `lib/profile/sync-poju-base-analysis.ts`
- `lib/profile/stored-profiles-service.ts`
- `scripts/test-di21-d-fu4-profile-first-write-race.ts`

### Regression (FU4)

| Suite | Kind | Result |
|---|---|---|
| `tsc --noEmit` | static | PASS |
| `test-di21-d-fu4-profile-first-write-race` | fake-indexeddb Profile + Archive TOCTOU | PASS (5/5) |
| `test-di21-d-fu3-archive-side-effect-race` | fake-indexeddb | PASS (4/4) |
| `test-di21-d-fu2-mirror-revision-race` | fake-indexeddb | PASS (7/7) |
| `test-di21-d-fu1-lifecycle-isolation` | mocked / static | PASS (8/8) |
| `test-di21-d-parallel-sse-lifecycle` | mocked / static | PASS (6/6) |
| `test-di21-c-personal-feature-analysis` | mocked / static | PASS (9/9) |
| `test-di21-b-adaptive-turn-integration` | mocked Primary | PASS (14/14) |
| `test-m1-production-adaptive-question-loop` | mocked Primary + static | **189 PASS / 0 FAIL** |
| Production build | build | PASS (exit 0) |

**Explicit:** none of the above are live OpenRouter / Luna production E2E. · DI21-E **not started**. · `public/sw.js` / models / Provider / High / routing / endpoints **unchanged**.
