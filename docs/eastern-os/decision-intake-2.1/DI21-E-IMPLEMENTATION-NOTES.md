# DI21-E · Implementation Notes

| Field | Value |
|---|---|
| **Unit** | DI21-E MessageBubble UI + IndexedDB binding + outbound strip / rehydrate |
| **Start HEAD** | `fb4d5bc0e7b2c76221951997642cad44e5fe5321` |
| **Implementation HEAD** | `cdd736b9c2d2e2331eb0b46866523877420a8844` |
| **Docs receipt** | `cbe6e12613006cb10fd640e7346d2ef56432d6a5` |
| **Receipt / Final Tip** | _(this docs tip-lock commit on main; ≠ Implementation HEAD)_ |
| **Parent** | `fb4d5bc0e7b2c76221951997642cad44e5fe5321` |
| **Normative** | `UI-AND-PRIVACY-CONTRACT.md` · `PERSONAL-FEATURE-ANALYSIS.md` · `ACCEPTANCE-CRITERIA.md` F1–F21 |

---

## 1. Scope (hard)

**In scope**

- MessageBubble / chat corner UI states: pending / available(view+expand) / none / unavailable / failed / interrupted
- Local IndexedDB side store keyed by `session_id` + `assistant_message_id` + `analysis_id`
- Outbound chat `buildRequestBody` strips analysis bodies/meta (F12/F20)
- Re-merge local analysis after authoritative Session snapshots (F19)
- Refresh: completed restore; orphan pending → interrupted (F11/F18)
- Remove live PPI from `DecisionUnderstandingPanel`
- Retry-only API (no Primary, no Session CAS write of artifact)

**Out of scope / unchanged**

- DI21-D SSE dual lifecycle, Primary unlock timing, Session CAS authority
- Models / Provider / High / routing / endpoints retune
- `public/sw.js`
- Cloud persistence of analysis bodies

---

## 2. Behavior shipped

1. Dexie v14 table `personal_feature_analysis_local`.
2. SSE `onPersonalAnalysisEvent` → upsert local store → UI index by assistant message id.
3. `PersonalFeatureAnalysisCorner` in chat follow-ups + `MessageBubble` prop surface.
4. `stripPersonalFeatureAnalysisFromSession` in chat-client outbound body.
5. Understanding projection forces `show_personal_pattern: false`.
6. `POST /api/poju/personal-feature-analysis` for message-scoped retry.

---

## 3. Regression

| Suite | Kind | Result |
|---|---|---|
| `tsc --noEmit` | static | PASS |
| `test-di21-e-personal-feature-ui-store` | fake-indexeddb / static | PASS (7/7) |
| `test-di21-d-fu4-profile-first-write-race` | fake-indexeddb | PASS (5/5) |
| `test-di21-d-fu1-lifecycle-isolation` | mocked / static | PASS (8/8) |
| `test-di21-d-parallel-sse-lifecycle` | mocked / static | PASS (6/6) |
| `test-di21-c-personal-feature-analysis` | mocked / static | PASS (9/9) |
| `test-di21-b-adaptive-turn-integration` | mocked Primary | PASS (14/14) |
| `test-m1-production-adaptive-question-loop` | mocked Primary + static | **189 PASS / 0 FAIL** |
| Production build | build | PASS (exit 0) |

**Explicit:** none of the above are live OpenRouter / Luna production E2E. · DI21-D boundaries preserved.
