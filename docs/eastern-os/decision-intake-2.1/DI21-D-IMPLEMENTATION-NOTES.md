# DI21-D · Implementation Notes

| Field | Value |
|---|---|
| **Unit** | DI21-D Parallel start + dual SSE lifecycle |
| **Start HEAD** | `8677ca55ff3befac60035b0706a3eab950678ba0` |
| **Implementation HEAD** | `b0a3982702bd0e9669b0bf320e6013716721c074` |
| **Receipt / Final Tip** | _(this docs receipt commit; ≠ Implementation HEAD)_ |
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
